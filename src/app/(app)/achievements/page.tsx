export const dynamic = "force-dynamic";

import { createClient } from "@/utils/supabase/server";
import { redirect } from "next/navigation";
import AchievementsClient from "./AchievementsClient";
import { jstDateStr, weekStartOf } from "@/lib/formatDate";
import { loadPomodoroCounts } from "@/lib/gamification/progress";

export default async function AchievementsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .single();

  if (profile?.role === 'admin' || profile?.role === 'teacher') {
    redirect('/admin');
  }

  const todayStr = jstDateStr();
  const [{ data: achievements }, pomodoroCounts] = await Promise.all([
    supabase
      .from('student_achievements')
      .select('achievement_id')
      .eq('student_id', user.id),
    loadPomodoroCounts(supabase, user.id, todayStr, weekStartOf(todayStr)),
  ]);

  const unlockedIds = achievements?.map(a => a.achievement_id) || [];
  const stats = {
    ...pomodoroCounts,
    totalStudyMinutes: profile?.total_study_minutes || 0,
    loginStreakDays: profile?.current_streak_days || 0,
  };

  return <AchievementsClient unlockedIds={unlockedIds} stats={stats} />;
}
