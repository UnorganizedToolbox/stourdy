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
  // true: 固定された団体の生徒も、この週の分析がすでにある生徒も作り直す(管理者の手動実行)
  force?: boolean;
  // この時刻(ms)を過ぎたら新しい生徒に取りかからない
  deadlineMs?: number;
  // この時刻(ms)までに LLM の呼び出しを終える(実行時間の上限より前)。過ぎそうなら保存せずに次の実行へ回す
  hardDeadlineMs?: number;
}

export interface GenerateResult {
  generated: number;
  llm: number;
  ruleBased: number;
  skipped: number;
  failed: number;
  // 時間切れ・一時的なエラーで、この実行では作らなかった生徒の数(次の実行で作る)
  remaining: number;
}

const PAGE = 1000;
const IN_CHUNK = 200;

// Supabase は1回の応答の行数に上限がある(既定 1000)。空のページが返るまで取り続ける。
export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, what: string): Promise<T[]> {
  const out: T[] = [];
  // 次の開始位置は、実際に返ってきた行数だけ進める(サーバーの上限が PAGE より小さくても飛ばさない)
  for (;;) {
    const from = out.length;
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(`${what}の取得に失敗しました: ${error.message}`);
    if (!data || data.length === 0) break;
    out.push(...data);
  }
  return out;
}

// 分析がある生徒と、その作成日時(複数あれば最新)。長い id の一覧を .in() に渡すと URL が長くなりすぎるので、分けて問い合わせる。
async function reportTimes(admin: SupabaseClient, studentIds: string[], weekStart?: string): Promise<Map<string, string>> {
  const latest = new Map<string, string>();
  for (let i = 0; i < studentIds.length; i += IN_CHUNK) {
    const chunk = studentIds.slice(i, i + IN_CHUNK);
    const rows = await fetchAll<{ student_id: string; created_at: string }>((from, to) => {
      let q = admin.from('weekly_reports').select('student_id, created_at').in('student_id', chunk);
      if (weekStart) q = q.eq('week_start', weekStart);
      return q.order('student_id').order('week_start').range(from, to);
    }, '分析');
    for (const r of rows) {
      const cur = latest.get(r.student_id);
      if (!cur || r.created_at > cur) latest.set(r.student_id, r.created_at);
    }
  }
  return latest;
}

export async function generateWeeklyReports(admin: SupabaseClient, opts: GenerateOptions): Promise<GenerateResult> {
  const result: GenerateResult = { generated: 0, llm: 0, ruleBased: 0, skipped: 0, failed: 0, remaining: 0 };
  const weekStartISO = jstMidnightISO(opts.weekStart);
  const weekEndISO = jstMidnightISO(addDays(opts.weekStart, 7));
  const prevWeekStartISO = jstMidnightISO(addDays(opts.weekStart, -7));
  const weekStartMs = Date.parse(weekStartISO);

  // 生徒は id の順に全員を取る(上限で後ろの生徒が漏れないように)
  let students = await fetchAll<StudentRow>((from, to) => {
    let q = admin
      .from('profiles')
      .select('id, organization_id, created_at, goal_accuracy, goal_weekly_minutes, target_title, target_date')
      .eq('role', 'student')
      .eq('status', 'active')
      .eq('ai_report_enabled', true);
    if (opts.studentIds) q = q.in('id', opts.studentIds);
    if (opts.organizationId) q = q.eq('organization_id', opts.organizationId);
    return q.order('id').range(from, to);
  }, '生徒');

  const thisWeek = await reportTimes(admin, students.map(s => s.id), opts.weekStart);
  if (!opts.force) {
    // この週の分析がすでにある生徒は作らない。途中で時間切れになった実行の続きを、次の実行が未処理の生徒から進められる。
    // 固定(ai_report_frozen)された団体の生徒は、分析が1件でもあれば作り直さない(テスト用の団体で、
    // 一度作った分析を見本として固定するため)。まだ1件もない生徒は作る。
    const { data: frozen, error: frozenError } = await admin.from('organizations').select('id').eq('ai_report_frozen', true);
    if (frozenError) throw new Error(`団体の取得に失敗しました: ${frozenError.message}`);
    const frozenIds = new Set((frozen || []).map(o => o.id as string));
    const frozenStudents = students.filter(s => s.organization_id && frozenIds.has(s.organization_id)).map(s => s.id);
    const doneFrozen = frozenStudents.length > 0 ? await reportTimes(admin, frozenStudents) : new Map<string, string>();
    const before = students.length;
    students = students.filter(s => !thisWeek.has(s.id) && !doneFrozen.has(s.id));
    result.skipped += before - students.length;
  } else {
    // 作り直しは、この週の分析がない生徒、古い分析の生徒の順に進める。時間切れでもう一度実行したとき、
    // 作り直したばかりの生徒は後ろに回り、続きから進む。
    students.sort((a, b) => (thisWeek.get(a.id) ?? '').localeCompare(thisWeek.get(b.id) ?? ''));
  }

  // この週に締切があった課題(全員分をまとめて取り、生徒ごとに対象かどうかを判定する)
  const { data: dueRows, error: dueError } = await admin
    .from('problem_assignments')
    .select('id, organization_id, target_type, target_student_ids, target_organization_ids, delivery_mode, due_at')
    .eq('delivery_mode', 'deadline')
    .gte('due_at', weekStartISO)
    .lt('due_at', weekEndISO);
  if (dueError) throw new Error(`この週に締切のあった課題の取得に失敗しました: ${dueError.message}`);
  const dueAssignments = (dueRows || []) as (AssignmentTargetInfo & { id: string })[];

  for (const [index, student] of students.entries()) {
    if (opts.deadlineMs && Date.now() > opts.deadlineMs) {
      result.remaining = students.length - index;
      break;
    }
    try {
      const outcome = await generateOne(admin, student, { ...opts, weekStartISO, weekEndISO, prevWeekStartISO, weekStartMs, dueAssignments });
      if (outcome === 'deferred') {
        // 時間切れ・一時的なエラー。保存せず、ここから後ろは次の実行に回す
        result.remaining = students.length - index;
        break;
      } else {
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
): Promise<'llm' | 'rule' | 'deferred'> {
  const weekEndDate = addDays(ctx.weekStart, 7);
  const due = ctx.dueAssignments.filter(a => assignmentTargetsStudent(a, student));

  // どれかの取得に失敗したら、この生徒の分析は作らない(空のデータで「学習ゼロ・未提出」と書いて保存しないため)。
  // 呼び出し側が失敗として数え、次の生徒に進む。
  const [work, attemptRes, examRes, dueRes, kyotsu] = await Promise.all([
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
      : Promise.resolve({ data: [] as { assignment_id: string; submitted_at: string | null }[], error: null }),
    loadKyotsuProgress(admin, student.id, student.target_date, weekEndDate),
  ]);
  if (attemptRes.error) throw new Error(`解答の取得に失敗しました: ${attemptRes.error.message}`);
  if (examRes.error) throw new Error(`テストの記録の取得に失敗しました: ${examRes.error.message}`);
  if (dueRes.error) throw new Error(`締切のあった課題の提出の取得に失敗しました: ${dueRes.error.message}`);
  const attemptRows = attemptRes.data;
  const examRows = examRes.data;
  const dueAttempts = dueRes.data;

  const attempts = (attemptRows || []).map(a => ({
    submittedAt: a.submitted_at as string,
    score: a.score === null ? null : Number(a.score),
    questions: a.questions as AttemptInput['questions'],
    subResults: a.sub_results as AttemptInput['subResults'],
  }));
  const templateIds = [...new Set(attempts.flatMap(a => (a.questions ?? []).map(q => q.templateId)))];
  const { data: templates, error: templatesError } = templateIds.length > 0
    ? await admin.from('problem_templates').select('id, title').in('id', templateIds)
    : { data: [] as { id: string; title: string }[], error: null };
  if (templatesError) throw new Error(`問題の名前の取得に失敗しました: ${templatesError.message}`);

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

  const llm = await writeReportWithLlm(summary, { deadlineMs: ctx.hardDeadlineMs });
  if (llm.status === 'deferred') return 'deferred';
  const row = {
    student_id: student.id,
    week_start: ctx.weekStart,
    summary,
    body: llm.status === 'ok' ? llm.body : ruleBasedBody(summary),
    model: llm.status === 'ok' ? llm.model : 'rule-based',
    input_hash: inputHash,
    usage: llm.status === 'ok' ? llm.usage : null,
    created_at: new Date().toISOString(),
  };
  const { error } = await admin.from('weekly_reports').upsert(row, { onConflict: 'student_id,week_start' });
  if (error) throw new Error(`保存に失敗しました: ${error.message}`);
  return llm.status === 'ok' ? 'llm' : 'rule';
}
