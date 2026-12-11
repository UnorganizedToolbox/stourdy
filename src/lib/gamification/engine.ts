import { createClient } from "@/utils/supabase/server";
import { ACHIEVEMENTS_DICT } from "./achievements";
import { grantExp } from "./grant";
import { jstDateStr, weekStartOf } from "@/lib/formatDate";

// 一意制約に当たった(同時に実行された別の評価が先に記録した)
const UNIQUE_VIOLATION = '23505';

export async function evaluateAchievements(userId: string) {
  const supabase = await createClient();
  
  // 取得に失敗したときに空として続けると、達成済みの実績をもう一度付与してしまうので、例外にする
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('current_streak_days, total_study_minutes')
    .eq('id', userId)
    .single();
  if (profileError || !profile) throw new Error(`プロフィールの取得に失敗しました: ${profileError?.message ?? '見つかりません'}`);

  // 日次は日本時間の0時、週次は日本時間の月曜0時で区切る(サーバーは UTC なので明示する)
  const todayStr = jstDateStr();
  const startOfWeekStr = weekStartOf(todayStr);

  const { data: allLogs, error: logsError } = await supabase
    .from('student_activity_logs')
    .select('activity_type, activity_date, metadata')
    .eq('student_id', userId);
  if (logsError) throw new Error(`活動の記録の取得に失敗しました: ${logsError.message}`);

  const logs = allLogs || [];

  // Grouped stats calculation
  const stats = {
    DAILY: { POMODORO_COUNT: 0 },
    WEEKLY: { POMODORO_COUNT: 0 },
    GENERAL: { 
      POMODORO_COUNT: 0, 
      LOGIN_STREAK: profile.current_streak_days || 0,
      TOTAL_STUDY_HOURS: (profile.total_study_minutes || 0) / 60 
    }
  };

  const rewardedToday: string[] = [];
  const rewardedThisWeek: string[] = [];

  for (const log of logs) {
    const isToday = log.activity_date === todayStr;
    const isThisWeek = log.activity_date >= startOfWeekStr;

    if (log.activity_type === 'POMODORO_COMPLETED') {
      stats.GENERAL.POMODORO_COUNT++;
      if (isThisWeek) stats.WEEKLY.POMODORO_COUNT++;
      if (isToday) stats.DAILY.POMODORO_COUNT++;
    }

    if (log.activity_type === 'MISSION_REWARDED') {
      const mId = log.metadata?.mission_id;
      if (mId) {
        if (isThisWeek) rewardedThisWeek.push(mId);
        if (isToday) rewardedToday.push(mId);
      }
    }
  }

  // Get currently unlocked permanent achievements
  const { data: unlockedData, error: unlockedError } = await supabase
    .from('student_achievements')
    .select('achievement_id')
    .eq('student_id', userId);
  if (unlockedError) throw new Error(`実績の取得に失敗しました: ${unlockedError.message}`);

  const unlockedIds = unlockedData?.map(a => a.achievement_id) || [];
  
  let totalExpGained = 0;
  const newlyUnlocked: any[] = [];
  const newlyRewardedMissions: string[] = [];

  // Helper to resolve progress
  const getProgress = (achieve: any) => {
    switch (achieve.id) {
      case 'TOTAL_STUDY_INFINITE': return stats.GENERAL.TOTAL_STUDY_HOURS;
      case 'LOGIN_STREAK_INFINITE':
      case 'LOGIN_STREAK_7': return stats.GENERAL.LOGIN_STREAK;
      case 'TOTAL_TASKS_INFINITE': return stats.GENERAL.POMODORO_COUNT;
      case 'DAILY_1_POMO': return stats.DAILY.POMODORO_COUNT;
      case 'WEEKLY_7_POMO': return stats.WEEKLY.POMODORO_COUNT;
      case 'WEEKLY_DAILY_5_DAYS': return 0; // Mocked for now
      default: return 0;
    }
  };

  for (const achieve of Object.values(ACHIEVEMENTS_DICT)) {
    const currentProgress = getProgress(achieve);
    
    // Process by Category
    if (achieve.category === 'DAILY') {
      if (currentProgress >= achieve.maxProgress && !rewardedToday.includes(achieve.id)) {
        newlyRewardedMissions.push(achieve.id);
        totalExpGained += achieve.expReward;
      }
    } else if (achieve.category === 'WEEKLY') {
      if (currentProgress >= achieve.maxProgress && !rewardedThisWeek.includes(achieve.id)) {
        newlyRewardedMissions.push(achieve.id);
        totalExpGained += achieve.expReward;
      }
    } else {
      // GENERAL or EVENT (Permanent)
      if (achieve.isInfinite && achieve.infiniteStep) {
        const completedTiers = Math.floor(currentProgress / achieve.infiniteStep);
        for (let i = 1; i <= completedTiers; i++) {
          const tierId = `${achieve.id}_tier_${i}`;
          if (!unlockedIds.includes(tierId)) {
            newlyUnlocked.push({ id: tierId, exp: achieve.expReward });
            totalExpGained += achieve.expReward;
            unlockedIds.push(tierId);
          }
        }
      } else {
        if (currentProgress >= achieve.maxProgress && !unlockedIds.includes(achieve.id)) {
          newlyUnlocked.push({ id: achieve.id, exp: achieve.expReward });
          totalExpGained += achieve.expReward;
          unlockedIds.push(achieve.id);
        }
      }
    }
  }

  if (newlyUnlocked.length === 0 && newlyRewardedMissions.length === 0) return null;

  // 実績は (student_id, achievement_id)、ミッションは (student_id, activity_date, mission_id) に一意制約がある。
  // 同時に評価が走って先に記録された分は、一意制約に当たるので EXP を足さない(二重付与を防ぐ)。
  const results = await Promise.all([
    ...newlyUnlocked.map(u => supabase.from('student_achievements').insert({
      student_id: userId,
      achievement_id: u.id
    }).then(r => ({ error: r.error, exp: u.exp as number }))),
    ...newlyRewardedMissions.map(mId => supabase.from('student_activity_logs').insert({
      student_id: userId,
      activity_type: 'MISSION_REWARDED',
      activity_date: todayStr,
      metadata: { mission_id: mId }
    }).then(r => ({ error: r.error, exp: (ACHIEVEMENTS_DICT[mId]?.expReward ?? 0) as number }))),
  ]);
  const failed = results.find(r => r.error && r.error.code !== UNIQUE_VIOLATION);
  if (failed?.error) throw new Error(`実績の記録に失敗しました: ${failed.error.message}`);
  totalExpGained = results.filter(r => !r.error).reduce((sum, r) => sum + r.exp, 0);

  const levelUp = await grantExp(userId, totalExpGained);

  return {
    achievements: newlyUnlocked,
    missions: newlyRewardedMissions,
    levelUp
  };
}
