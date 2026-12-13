export const dynamic = "force-dynamic";

import { createClient } from "@/utils/supabase/server";
import { redirect } from "next/navigation";
import GamePortalClient from "./GamePortalClient";
import { loadEffectiveRules } from "@/lib/rulesLoader";
import { jstDateStr, weekStartOf } from "@/lib/formatDate";
import { loadPomodoroCounts } from "@/lib/gamification/progress";

export default async function GamePortalPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  // 日次は日本時間の0時、週次は日本時間の月曜0時で区切る(サーバーは UTC なので明示する)
  const todayStr = jstDateStr();
  const startOfWeekStr = weekStartOf(todayStr);

  // 以下はすべてuser.idだけに依存し互いに独立しているため並列に取得する
  const [
    { data: profile },
    { data: achievements },
    pomodoroCounts,
    { data: rewardedData },
  ] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', user.id).single(),
    supabase.from('student_achievements').select('achievement_id').eq('student_id', user.id),
    // 完了数(全期間・今日・今週)。報酬の評価(engine.ts)と同じ数え方
    loadPomodoroCounts(supabase, user.id, todayStr, startOfWeekStr),
    // Get rewarded missions
    supabase.from('student_activity_logs').select('metadata, activity_date')
      .eq('student_id', user.id).eq('activity_type', 'MISSION_REWARDED').gte('activity_date', startOfWeekStr),
  ]);

  const effectiveRules = await loadEffectiveRules(supabase, user.id);
  if (effectiveRules.disable_gamification) {
    redirect('/');
  }

  const unlockedIds = achievements?.map(a => a.achievement_id) || [];

  const rewardedToday = rewardedData?.filter(r => r.activity_date === todayStr).map(r => r.metadata?.mission_id) || [];
  const rewardedThisWeek = rewardedData?.map(r => r.metadata?.mission_id) || [];

  const activityStats = {
    ...pomodoroCounts,
    rewardedToday,
    rewardedThisWeek
  };


  return <GamePortalClient profile={profile} unlockedIds={unlockedIds} activityStats={activityStats} />;
}
