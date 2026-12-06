import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadCompletedWorkSegments } from '@/lib/pomodoroAnalyticsLoader';
import { loadKyotsuProgress } from '@/lib/kyotsuLoader';
import { assignmentTargetsStudent, type AssignmentTargetInfo } from '@/lib/studentResults';
import {
  buildWeeklySummary,
  ruleBasedBody,
  jstMidnightISO,
  addDays,
  type AttemptInput,
  type ExamInput,
  type WeeklyInputs,
} from './summary';
import { writeReportWithLlm } from './llm';

// 週次の学習分析を作って weekly_reports に保存する。service_role のクライアント(RLS を通らない)で呼ぶこと。
// 呼び出し元: 毎週の cron(/api/cron/weekly-reports)と、管理者の「今すぐ作る」。

interface StudentRow {
  id: string;
  organization_id: string | null;
  created_at: string;
  goal_accuracy: number | null;
  goal_weekly_minutes: number | null;
  target_title: string | null;
  target_date: string | null;
}

export interface GenerateOptions {
  weekStart: string; // 対象の週の月曜(JST)
  studentIds?: string[];
  organizationId?: string;
  // true: 固定された団体の生徒も作り直し、入力が同じでも作り直す(管理者の手動実行)
  force?: boolean;
  // この時刻(ms)を過ぎたら新しい生徒に取りかからない
  deadlineMs?: number;
}

export interface GenerateResult {
  generated: number;
  llm: number;
  ruleBased: number;
  skipped: number;
  failed: number;
  remaining: number;
}

export async function generateWeeklyReports(admin: SupabaseClient, opts: GenerateOptions): Promise<GenerateResult> {
  const result: GenerateResult = { generated: 0, llm: 0, ruleBased: 0, skipped: 0, failed: 0, remaining: 0 };
  const weekStartISO = jstMidnightISO(opts.weekStart);
  const weekEndISO = jstMidnightISO(addDays(opts.weekStart, 7));
  const prevWeekStartISO = jstMidnightISO(addDays(opts.weekStart, -7));
  const weekStartMs = Date.parse(weekStartISO);

  let query = admin
    .from('profiles')
    .select('id, organization_id, created_at, goal_accuracy, goal_weekly_minutes, target_title, target_date')
    .eq('role', 'student')
    .eq('status', 'active')
    .eq('ai_report_enabled', true);
  if (opts.studentIds) query = query.in('id', opts.studentIds);
  if (opts.organizationId) query = query.eq('organization_id', opts.organizationId);
  const { data: studentRows, error: studentError } = await query;
  if (studentError) throw new Error(`生徒の取得に失敗しました: ${studentError.message}`);

  // 固定(ai_report_frozen)された団体の生徒は、分析が1件でもあれば作り直さない(テスト用の団体で、
  // 一度作った分析を見本として固定するため)。まだ1件もない生徒は作る。
  let students = (studentRows || []) as StudentRow[];
  if (!opts.force) {
    const { data: frozen } = await admin.from('organizations').select('id').eq('ai_report_frozen', true);
    const frozenIds = new Set((frozen || []).map(o => o.id as string));
    const frozenStudents = students.filter(s => s.organization_id && frozenIds.has(s.organization_id)).map(s => s.id);
    if (frozenStudents.length > 0) {
      const { data: haveReports } = await admin.from('weekly_reports').select('student_id').in('student_id', frozenStudents);
      const done = new Set((haveReports || []).map(r => r.student_id as string));
      const before = students.length;
      students = students.filter(s => !done.has(s.id));
      result.skipped += before - students.length;
    }
  }

  // この週に締切があった課題(全員分をまとめて取り、生徒ごとに対象かどうかを判定する)
  const { data: dueRows } = await admin
    .from('problem_assignments')
    .select('id, organization_id, target_type, target_student_ids, target_organization_ids, delivery_mode, due_at')
    .eq('delivery_mode', 'deadline')
    .gte('due_at', weekStartISO)
    .lt('due_at', weekEndISO);
  const dueAssignments = (dueRows || []) as (AssignmentTargetInfo & { id: string })[];

  for (const [index, student] of students.entries()) {
    if (opts.deadlineMs && Date.now() > opts.deadlineMs) {
      result.remaining = students.length - index;
      break;
    }
    try {
      const outcome = await generateOne(admin, student, { ...opts, weekStartISO, weekEndISO, prevWeekStartISO, weekStartMs, dueAssignments });
      if (outcome === 'skipped') result.skipped++;
      else {
        result.generated++;
        if (outcome === 'llm') result.llm++;
        else result.ruleBased++;
      }
    } catch (e) {
      console.error(`weekly report: failed for student ${student.id}`, e);
      result.failed++;
    }
  }
  return result;
}

async function generateOne(
  admin: SupabaseClient,
  student: StudentRow,
  ctx: GenerateOptions & {
    weekStartISO: string;
    weekEndISO: string;
    prevWeekStartISO: string;
    weekStartMs: number;
    dueAssignments: (AssignmentTargetInfo & { id: string })[];
  },
): Promise<'llm' | 'rule' | 'skipped'> {
  const weekEndDate = addDays(ctx.weekStart, 7);
  const due = ctx.dueAssignments.filter(a => assignmentTargetsStudent(a, student));

  const [work, { data: attemptRows }, { data: examRows }, { data: dueAttempts }, kyotsu] = await Promise.all([
    // 型は SSR 用クライアントだが、問い合わせの形は同じ
    loadCompletedWorkSegments(admin as never, student.id, { sinceISO: ctx.prevWeekStartISO, untilISO: ctx.weekEndISO }),
    admin
      .from('problem_attempts')
      .select('score, submitted_at, questions, sub_results')
      .eq('student_id', student.id)
      .eq('status', 'graded')
      .gte('submitted_at', ctx.prevWeekStartISO)
      .lt('submitted_at', ctx.weekEndISO),
    admin
      .from('exam_records')
      .select('category, subject, score, max_score, taken_on')
      .eq('student_id', student.id)
      .lt('taken_on', weekEndDate),
    due.length > 0
      ? admin
        .from('problem_attempts')
        .select('assignment_id, submitted_at')
        .eq('student_id', student.id)
        .in('assignment_id', due.map(a => a.id))
        .in('status', ['submitted', 'graded'])
      : Promise.resolve({ data: [] as { assignment_id: string; submitted_at: string | null }[] }),
    loadKyotsuProgress(admin, student.id, student.target_date, weekEndDate),
  ]);

  const attempts = (attemptRows || []).map(a => ({
    submittedAt: a.submitted_at as string,
    score: a.score === null ? null : Number(a.score),
    questions: a.questions as AttemptInput['questions'],
    subResults: a.sub_results as AttemptInput['subResults'],
  }));
  const templateIds = [...new Set(attempts.flatMap(a => (a.questions ?? []).map(q => q.templateId)))];
  const { data: templates } = templateIds.length > 0
    ? await admin.from('problem_templates').select('id, title').in('id', templateIds)
    : { data: [] as { id: string; title: string }[] };

  const submittedOnTime = new Set(
    (dueAttempts || [])
      .filter(a => {
        const d = due.find(x => x.id === a.assignment_id);
        return a.submitted_at && d?.due_at && Date.parse(a.submitted_at) <= Date.parse(d.due_at);
      })
      .map(a => a.assignment_id),
  );

  const inputs: WeeklyInputs = {
    weekStart: ctx.weekStart,
    thisWeekWork: work.filter(w => w.completedAt >= ctx.weekStartMs),
    prevWeekWork: work.filter(w => w.completedAt < ctx.weekStartMs),
    thisWeekAttempts: attempts.filter(a => Date.parse(a.submittedAt) >= ctx.weekStartMs),
    prevWeekAttempts: attempts.filter(a => Date.parse(a.submittedAt) < ctx.weekStartMs),
    templateTitles: Object.fromEntries((templates || []).map(t => [t.id as string, t.title as string])),
    exams: (examRows || []).map(e => ({
      category: e.category as ExamInput['category'],
      subject: e.subject as string,
      score: Number(e.score),
      maxScore: Number(e.max_score),
      takenOn: e.taken_on as string,
    })),
    dueThisWeek: due.length,
    missedThisWeek: due.filter(a => !submittedOnTime.has(a.id)).length,
    goals: {
      accuracy: student.goal_accuracy === null ? null : Number(student.goal_accuracy),
      weeklyMinutes: student.goal_weekly_minutes,
      targetTitle: student.target_title,
      targetDate: student.target_date,
    },
    kyotsu: kyotsu.predictedAtTarget === null ? null : { predictedAtTarget: kyotsu.predictedAtTarget, targetDate: kyotsu.targetDate },
  };

  const summary = buildWeeklySummary(inputs);
  const inputHash = createHash('sha256').update(JSON.stringify(summary)).digest('hex');

  if (!ctx.force) {
    const { data: existing } = await admin
      .from('weekly_reports')
      .select('input_hash')
      .eq('student_id', student.id)
      .eq('week_start', ctx.weekStart)
      .maybeSingle();
    if (existing?.input_hash === inputHash) return 'skipped';
  }

  const llm = await writeReportWithLlm(summary);
  const row = {
    student_id: student.id,
    week_start: ctx.weekStart,
    summary,
    body: llm?.body ?? ruleBasedBody(summary),
    model: llm?.model ?? 'rule-based',
    input_hash: inputHash,
    usage: llm?.usage ?? null,
    created_at: new Date().toISOString(),
  };
  const { error } = await admin.from('weekly_reports').upsert(row, { onConflict: 'student_id,week_start' });
  if (error) throw new Error(`保存に失敗しました: ${error.message}`);
  return llm ? 'llm' : 'rule';
}
