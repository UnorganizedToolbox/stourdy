// 配信1件ぶんの、生徒ごとの提出状況をまとめる(教師・管理者の提出状況画面用)。

export type SubmissionState = 'not_started' | 'in_progress' | 'submitted' | 'graded';

export interface AttemptRow {
  student_id: string;
  status: 'in_progress' | 'submitted' | 'graded';
  score: number | null;
  started_at: string;
  submitted_at: string | null;
}

export interface StudentSubmission {
  studentId: string;
  state: SubmissionState;
  attemptCount: number;
  bestScore: number | null; // 採点済みの挑戦の最高点(0〜100)。採点済みが無ければ null
  lastActivityAt: string | null; // 最後に提出した日時。提出が無ければ最後に始めた日時
}

export interface SubmissionSummary {
  rows: StudentSubmission[];
  counts: Record<SubmissionState, number>;
  averageBestScore: number | null;
}

// 状態は「一番進んだ挑戦」で決める: 採点済みが1回でもあれば採点済み、なければ提出済み(採点待ち)、
// なければ解答中、挑戦が無ければ未着手。
export function submissionStateOf(attempts: Pick<AttemptRow, 'status'>[]): SubmissionState {
  if (attempts.some(a => a.status === 'graded')) return 'graded';
  if (attempts.some(a => a.status === 'submitted')) return 'submitted';
  return attempts.length > 0 ? 'in_progress' : 'not_started';
}

export function summarizeSubmissions(studentIds: string[], attempts: AttemptRow[]): SubmissionSummary {
  const byStudent = new Map<string, AttemptRow[]>();
  for (const a of attempts) {
    const list = byStudent.get(a.student_id) ?? [];
    list.push(a);
    byStudent.set(a.student_id, list);
  }

  // 対象の生徒に加えて、対象から外れた後も挑戦が残っている生徒も出す
  const ids = [...new Set([...studentIds, ...byStudent.keys()])];
  const counts: Record<SubmissionState, number> = { not_started: 0, in_progress: 0, submitted: 0, graded: 0 };

  const rows = ids.map((studentId): StudentSubmission => {
    const list = byStudent.get(studentId) ?? [];
    const graded = list.filter(a => a.status === 'graded');
    const state = submissionStateOf(list);
    counts[state]++;

    const scores = graded.map(a => a.score).filter((s): s is number => typeof s === 'number');
    const submittedTimes = list.map(a => a.submitted_at).filter((t): t is string => !!t);
    const lastActivityAt = submittedTimes.length > 0
      ? submittedTimes.reduce((a, b) => (a > b ? a : b))
      : list.length > 0 ? list.map(a => a.started_at).reduce((a, b) => (a > b ? a : b)) : null;

    return {
      studentId,
      state,
      attemptCount: list.length,
      bestScore: scores.length > 0 ? Math.max(...scores) : null,
      lastActivityAt,
    };
  });

  const bests = rows.map(r => r.bestScore).filter((s): s is number => s !== null);
  return {
    rows,
    counts,
    averageBestScore: bests.length > 0 ? bests.reduce((a, b) => a + b, 0) / bests.length : null,
  };
}
