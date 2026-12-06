// 生徒1人ぶんの課題の成績をまとめる(教師・管理者の生徒詳細画面用)。
import { submissionStateOf, type SubmissionState } from './assignmentStatus';

export interface AssignmentTargetInfo {
  target_type: string;
  organization_id: string | null;
  target_organization_ids: string[] | null;
  target_student_ids: string[] | null;
  delivery_mode: string;
  due_at: string | null;
}

export interface StudentInfo {
  id: string;
  organization_id: string | null;
  created_at: string;
}

// 配信がその生徒に届いているか。DB の assignment_targets_caller() と同じ規則
// (団体あての締切つき配信は、締切より後に登録した生徒には届かない)。
export function assignmentTargetsStudent(a: AssignmentTargetInfo, s: StudentInfo): boolean {
  const deadlineOk = a.delivery_mode !== 'deadline' || !a.due_at
    || new Date(s.created_at).getTime() <= new Date(a.due_at).getTime();
  switch (a.target_type) {
    case 'organization':
      return !!s.organization_id && a.organization_id === s.organization_id && deadlineOk;
    case 'organizations':
      return !!s.organization_id && (a.target_organization_ids ?? []).includes(s.organization_id) && deadlineOk;
    case 'students':
      return (a.target_student_ids ?? []).includes(s.id);
    case 'all':
      return true;
    default:
      return false;
  }
}

export interface StudentAttempt {
  id: string;
  assignment_id: string;
  status: 'in_progress' | 'submitted' | 'graded';
  score: number | null;
  started_at: string;
  submitted_at: string | null;
  questions: { templateId: string }[] | null;
  sub_results: { points: number; earnedPoints: number; correct: boolean }[][] | null;
}

export interface AssignmentResultRow {
  assignmentId: string;
  state: SubmissionState;
  attemptCount: number;
  bestScore: number | null;
  latestAttemptId: string | null; // 提出済みの最新の挑戦(なければ解答中の挑戦)
  lastSubmittedAt: string | null;
}

export function summarizeAssignmentResults(assignmentIds: string[], attempts: StudentAttempt[]): AssignmentResultRow[] {
  const byAssignment = new Map<string, StudentAttempt[]>();
  for (const a of attempts) {
    const list = byAssignment.get(a.assignment_id) ?? [];
    list.push(a);
    byAssignment.set(a.assignment_id, list);
  }
  const ids = [...new Set([...assignmentIds, ...byAssignment.keys()])];
  return ids.map(assignmentId => {
    const list = byAssignment.get(assignmentId) ?? [];
    const scores = list.filter(a => a.status === 'graded' && typeof a.score === 'number').map(a => a.score as number);
    const submitted = list.filter(a => a.submitted_at).sort((x, y) => (x.submitted_at! < y.submitted_at! ? 1 : -1));
    const latest = submitted[0] ?? [...list].sort((x, y) => (x.started_at < y.started_at ? 1 : -1))[0];
    return {
      assignmentId,
      state: submissionStateOf(list),
      attemptCount: list.length,
      bestScore: scores.length > 0 ? Math.max(...scores) : null,
      latestAttemptId: latest?.id ?? null,
      lastSubmittedAt: submitted[0]?.submitted_at ?? null,
    };
  });
}

export interface TemplateAccuracy {
  templateId: string;
  earned: number;
  points: number;
  accuracy: number; // 0〜100
  attempts: number; // その問題を解いた回数
}

// 採点済みの挑戦から、問題(テンプレート)ごとの正答率(獲得点 / 配点)を出す。低い順。
export function templateAccuracies(attempts: StudentAttempt[]): TemplateAccuracy[] {
  const acc = new Map<string, { earned: number; points: number; attempts: number }>();
  for (const a of attempts) {
    if (a.status !== 'graded' || !a.questions || !a.sub_results) continue;
    a.questions.forEach((q, qi) => {
      const subs = a.sub_results?.[qi];
      if (!subs) return;
      const cur = acc.get(q.templateId) ?? { earned: 0, points: 0, attempts: 0 };
      for (const r of subs) {
        cur.points += r.points;
        cur.earned += r.earnedPoints;
      }
      cur.attempts += 1;
      acc.set(q.templateId, cur);
    });
  }
  return [...acc.entries()]
    .filter(([, v]) => v.points > 0)
    .map(([templateId, v]) => ({ templateId, ...v, accuracy: (v.earned / v.points) * 100 }))
    .sort((x, y) => x.accuracy - y.accuracy);
}

// 採点済みの挑戦全体の正答率(獲得点 / 配点)。採点済みがなければ null。
export function overallAccuracy(attempts: StudentAttempt[]): number | null {
  let earned = 0;
  let points = 0;
  for (const a of attempts) {
    if (a.status !== 'graded' || !a.sub_results) continue;
    for (const q of a.sub_results) for (const r of q ?? []) {
      earned += r.earnedPoints;
      points += r.points;
    }
  }
  return points > 0 ? (earned / points) * 100 : null;
}
