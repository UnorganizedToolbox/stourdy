import { createClient } from "@/utils/supabase/server";
import { ACHIEVEMENTS_DICT } from "./achievements";
import { grantExp } from "./grant";
import { jstDateStr, weekStartOf } from "@/lib/formatDate";
import { achievementProgress, loadPomodoroCounts, type AchievementStats } from "./progress";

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

  // 以前は全期間の活動の記録を1回で取っていたため、1000行を超えると古い分が欠けて数え間違えた。
  // 完了数は件数だけを数え、ミッションの受け取りは今週の分だけを取る。
  const [counts, { data: rewardedRows, error: rewardedError }] = await Promise.all([
    loadPomodoroCounts(supabase, userId, todayStr, startOfWeekStr),
    supabase
      .from('student_activity_logs')
      .select('activity_date, metadata')
      .eq('student_id', userId)
      .eq('activity_type', 'MISSION_REWARDED')
      .gte('activity_date', startOfWeekStr),
  ]);
  if (rewardedError) throw new Error(`ミッションの記録の取得に失敗しました: ${rewardedError.message}`);

  const stats: AchievementStats = {
    ...counts,
    loginStreakDays: profile.current_streak_days || 0,
    totalStudyMinutes: profile.total_study_minutes || 0,
  };

  const rewardedToday: string[] = [];
  const rewardedThisWeek: string[] = [];
  for (const log of rewardedRows || []) {
    const mId = log.metadata?.mission_id;
    if (!mId) continue;
    rewardedThisWeek.push(mId);
    if (log.activity_date === todayStr) rewardedToday.push(mId);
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

  for (const achieve of Object.values(ACHIEVEMENTS_DICT)) {
    const currentProgress = achievementProgress(achieve.id, stats);
    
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
