import type { SupabaseClient } from '@supabase/supabase-js';
import { jstDateStr } from './formatDate';
import { fetchAll, chunk } from './fetchAll';
import { KYOTSU_MATH_DATE, dailyAverages, fitGrowth, predictionSeries, sampleStdDev, type ScorePoint, type FitKind } from './kyotsu';

export interface KyotsuProgress {
  points: ScorePoint[]; // 1回ごとの得点(提出日 JST)
  daily: ScorePoint[]; // 同じ日の平均(グラフ用)
  prediction: ScorePoint[]; // 最後の記録の日から目標日まで。見積もれないときは空
  fitKind: FitKind | null;
  targetDate: string;
  predictedAtTarget: number | null;
  stdDev: number | null;
}

const jstDateOf = (iso: string) => jstDateStr(iso);

// 共通テスト類題のデッキ(problem_decks.exam_category = 'kyotsu')に対する、採点済みの挑戦の得点を集める。
// targetDate が過去・未設定なら共通テストの数学の日まで予測する。
export async function loadKyotsuProgress(
  supabase: SupabaseClient,
  studentId: string,
  targetDate: string | null,
  today: string,
): Promise<KyotsuProgress> {
  const target = targetDate && targetDate > today ? targetDate : KYOTSU_MATH_DATE;
  const empty: KyotsuProgress = { points: [], daily: [], prediction: [], fitKind: null, targetDate: target, predictedAtTarget: null, stdDev: null };

  // 取得に失敗したときに「記録なし」として返すと、週次の分析が誤った内容で保存されるので例外にする
  const attempts = await fetchAll<{ assignment_id: string; score: number | null; submitted_at: string | null }>((from, to) => supabase
    .from('problem_attempts')
    .select('assignment_id, score, submitted_at')
    .eq('student_id', studentId)
    .eq('status', 'graded')
    .not('submitted_at', 'is', null)
    .order('id')
    .range(from, to), '共通テスト類題の得点');
  if (attempts.length === 0) return empty;

  const assignmentIds = [...new Set(attempts.map(a => a.assignment_id))];
  const assignments: { id: string; problem_decks: unknown }[] = [];
  for (const ids of chunk(assignmentIds)) {
    const { data, error } = await supabase
      .from('problem_assignments')
      .select('id, problem_decks:deck_id (exam_category)')
      .in('id', ids);
    if (error) throw new Error(`共通テスト類題の配信の取得に失敗しました: ${error.message}`);
    assignments.push(...(data ?? []));
  }
  const kyotsuIds = new Set(
    assignments
      .filter(a => (a.problem_decks as unknown as { exam_category: string | null } | null)?.exam_category === 'kyotsu')
      .map(a => a.id as string),
  );

  const points = attempts
    .filter(a => kyotsuIds.has(a.assignment_id as string) && a.score !== null)
    .map(a => ({ date: jstDateOf(a.submitted_at as string), score: Number(a.score) }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (points.length === 0) return empty;

  const fit = fitGrowth(points);
  const prediction = fit ? predictionSeries(points, fit, target) : [];
  return {
    points,
    daily: dailyAverages(points),
    prediction,
    fitKind: fit?.kind ?? null,
    targetDate: target,
    predictedAtTarget: prediction.length > 0 ? prediction[prediction.length - 1].score : null,
    stdDev: sampleStdDev(points.map(p => p.score)),
  };
}
