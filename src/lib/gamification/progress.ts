import type { SupabaseClient } from '@supabase/supabase-js';
import type { AchievementDef } from './achievements';

// 実績・ミッションの進み具合。報酬を付ける評価(engine.ts)と、ゲーム画面・実績画面の表示が
// 同じ数え方になるよう、ここにまとめる(以前は3か所で別々に数えていて、画面の表示と実際の
// 付与が食い違っていた)。数える元は student_activity_logs の POMODORO_COMPLETED のまま。

export interface AchievementStats {
  totalStudyMinutes: number;
  loginStreakDays: number;
  totalPomodoros: number;
  dailyPomodoros: number; // 日本時間の今日
  weeklyPomodoros: number; // 日本時間の月曜から
}

export function achievementProgress(id: string, stats: AchievementStats): number {
  switch (id) {
    case 'TOTAL_STUDY_INFINITE': return stats.totalStudyMinutes / 60; // 時間
    case 'LOGIN_STREAK_INFINITE':
    case 'LOGIN_STREAK_7': return stats.loginStreakDays;
    case 'TOTAL_TASKS_INFINITE': return stats.totalPomodoros;
    case 'DAILY_1_POMO': return stats.dailyPomodoros;
    case 'WEEKLY_7_POMO': return stats.weeklyPomodoros;
    default: return 0; // まだ数える仕組みのない実績
  }
}

// 段階のある(無限の)実績の、達成済みの段階の数と次の段階の目標値
export function infiniteTiers(def: Pick<AchievementDef, 'infiniteStep' | 'maxProgress'>, progress: number): { completedTiers: number; nextTarget: number } {
  const step = def.infiniteStep || def.maxProgress;
  const completedTiers = step > 0 ? Math.floor(progress / step) : 0;
  return { completedTiers, nextTarget: (completedTiers + 1) * step };
}

// 段階のある実績の、記録済み(報酬を受け取った)段階の数。id は `${baseId}_tier_${n}`
export function unlockedTierCount(baseId: string, unlockedIds: string[]): number {
  const prefix = `${baseId}_tier_`;
  return unlockedIds.filter(id => id.startsWith(prefix)).length;
}

// 完了したポモドーロの数(全期間・今日・今週)。件数だけを数えるので、行数の上限(1000)に当たらない。
// 取得に失敗したら例外(空として続けると、評価では報酬を付け直し、表示では0になる)。
export async function loadPomodoroCounts(
  supabase: SupabaseClient,
  userId: string,
  todayStr: string,
  weekStartStr: string,
): Promise<Pick<AchievementStats, 'totalPomodoros' | 'dailyPomodoros' | 'weeklyPomodoros'>> {
  const base = () => supabase
    .from('student_activity_logs')
    .select('id', { count: 'exact', head: true })
    .eq('student_id', userId)
    .eq('activity_type', 'POMODORO_COMPLETED');
  const [total, daily, weekly] = await Promise.all([
    base(),
    base().eq('activity_date', todayStr),
    base().gte('activity_date', weekStartStr),
  ]);
  const failed = [total, daily, weekly].find(r => r.error);
  if (failed?.error) throw new Error(`ポモドーロの記録の取得に失敗しました: ${failed.error.message}`);
  return {
    totalPomodoros: total.count ?? 0,
    dailyPomodoros: daily.count ?? 0,
    weeklyPomodoros: weekly.count ?? 0,
  };
}
