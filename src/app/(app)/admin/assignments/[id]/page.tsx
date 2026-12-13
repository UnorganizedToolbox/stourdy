export const dynamic = "force-dynamic";
import { createClient } from "@/utils/supabase/server";
import LoadErrorNotice from "../../../components/LoadErrorNotice";
import { fetchAllResult } from "@/lib/fetchAll";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Pencil } from "lucide-react";
import { formatJstDateTime } from "@/lib/formatDate";
import { summarizeSubmissions, type AttemptRow, type SubmissionState } from "@/lib/assignmentStatus";

const STATE_LABEL: Record<SubmissionState, string> = {
  not_started: '未着手',
  in_progress: '解答中',
  submitted: '採点待ち',
  graded: '提出済み',
};
const STATE_STYLE: Record<SubmissionState, string> = {
  not_started: 'bg-slate-100 dark:bg-slate-800 text-slate-400',
  in_progress: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
  submitted: 'bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-400',
  graded: 'bg-brand-100 text-brand-700 dark:bg-brand-900/30 dark:text-brand-400',
};

type StudentRow = { id: string; name: string; student_id: string; organizations: { name: string } | null };

// 配信1件の提出状況。教師には RLS で自分の団体の生徒と、その挑戦だけが返る。
export default async function AssignmentStatusPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  const [{ data: profile }, { data: assignment }, { data: attempts, error: attemptsError }] = await Promise.all([
    supabase.from('profiles').select('role').eq('id', user?.id).single(),
    supabase
      .from('problem_assignments')
      .select('id, organization_id, target_type, target_student_ids, target_organization_ids, delivery_mode, due_at, grading_mode, problem_decks:deck_id (title)')
      .eq('id', id)
      .single(),
    fetchAllResult((from, to) => supabase
      .from('problem_attempts')
      .select('id, student_id, status, score, started_at, submitted_at')
      .eq('assignment_id', id)
      .order('id')
      .range(from, to)),
  ]);
  if (profile?.role !== 'admin' && profile?.role !== 'teacher') redirect('/');
  const isAdmin = profile.role === 'admin';

  if (!assignment) {
    return (
      <div className="p-8 text-center text-slate-500">
        配信が見つかりませんでした。<br />
        <Link href="/admin/assignments" className="text-brand-600 hover:underline mt-4 inline-block">戻る</Link>
      </div>
    );
  }

  // 対象の生徒(現在在籍している生徒)
  const studentSelect = 'id, name, student_id, organizations:organization_id (name)';
  let targetQuery = supabase.from('profiles').select(studentSelect).eq('role', 'student').eq('status', 'active');
  const targetType = assignment.target_type as string;
  if (targetType === 'organization') targetQuery = targetQuery.eq('organization_id', assignment.organization_id);
  else if (targetType === 'organizations') targetQuery = targetQuery.in('organization_id', (assignment.target_organization_ids as string[]) || []);
  else if (targetType === 'students') targetQuery = targetQuery.in('id', (assignment.target_student_ids as string[]) || []);
  const { data: targets, error: targetsError } = await fetchAllResult((from, to) => targetQuery.order('name').order('id').range(from, to));

  const attemptRows = (attempts || []) as AttemptRow[];
  const summary = summarizeSubmissions((targets || []).map(t => t.id), attemptRows);

  // 対象から外れた後も挑戦が残っている生徒の名前も引く
  const known = new Map<string, StudentRow>(((targets || []) as unknown as StudentRow[]).map(t => [t.id, t]));
  const missing = summary.rows.map(r => r.studentId).filter(sid => !known.has(sid));
  if (missing.length > 0) {
    const { data: extra } = await supabase.from('profiles').select(studentSelect).in('id', missing);
    for (const e of (extra || []) as unknown as StudentRow[]) known.set(e.id, e);
  }

  // 生徒ごとの、見せる挑戦(提出済みの最新、なければ解答中のもの)
  const latestAttemptByStudent = new Map<string, string>();
  for (const a of [...((attempts || []) as (AttemptRow & { id: string })[])].sort((x, y) => {
    const kx = x.submitted_at ?? '';
    const ky = y.submitted_at ?? '';
    return kx === ky ? (x.started_at < y.started_at ? -1 : 1) : kx < ky ? -1 : 1;
  })) {
    latestAttemptByStudent.set(a.student_id, a.id);
  }

  const title = (assignment.problem_decks as unknown as { title: string } | null)?.title || '(タイトル未設定)';
  const total = summary.rows.length;
  const done = summary.counts.graded + summary.counts.submitted;

  return (
    <section className="flex-1 flex flex-col gap-6 max-w-[900px] mx-auto w-full px-6 pt-2 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-2">
        <div className="flex items-center gap-4 min-w-0">
          <Link href="/admin/assignments" className="w-10 h-10 shrink-0 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-brand-600 hover:border-brand-300 transition-all shadow-sm">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div className="min-w-0">
            <h2 className="text-2xl font-black font-title text-slate-800 dark:text-white truncate">{title}</h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              提出状況{assignment.due_at && `・締切 ${formatJstDateTime(assignment.due_at)}`}
            </p>
          </div>
        </div>
        <Link href={`/admin/assignments/${id}/edit`} className="flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-brand-600 shrink-0">
          <Pencil className="w-3.5 h-3.5" /> 配信設定
        </Link>
      </div>
      {(attemptsError || targetsError) && <LoadErrorNotice what="提出状況" />}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: '対象', value: `${total}人` },
          { label: '提出', value: `${done}人` },
          { label: '未着手', value: `${summary.counts.not_started}人` },
          { label: '最高点の平均', value: summary.averageBestScore === null ? '—' : `${Math.round(summary.averageBestScore)}点` },
        ].map(c => (
          <div key={c.label} className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm">
            <p className="text-[10px] font-bold text-slate-400">{c.label}</p>
            <p className="text-xl font-black text-slate-800 dark:text-white">{c.value}</p>
          </div>
        ))}
      </div>

      <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm divide-y divide-slate-100 dark:divide-slate-800">
        {summary.rows.length === 0 ? (
          <p className="text-sm text-slate-400 px-6 py-12 text-center">対象の生徒がいません。</p>
        ) : (
          summary.rows.map(r => {
            const st = known.get(r.studentId);
            return (
              <div key={r.studentId} className="flex items-center justify-between px-6 py-3 gap-4">
                <div className="min-w-0">
                  <Link href={`/admin/student/${r.studentId}`} className="font-bold text-sm text-slate-700 dark:text-slate-200 hover:text-brand-600 truncate block">{st?.name ?? '(不明な生徒)'}</Link>
                  <p className="text-[10px] text-slate-400">
                    <span className="font-mono">{st?.student_id}</span>
                    {isAdmin && st?.organizations?.name && ` ・ ${st.organizations.name}`}
                    {r.lastActivityAt && ` ・ ${formatJstDateTime(r.lastActivityAt)}`}
                  </p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  {r.attemptCount > 0 && <span className="text-[10px] text-slate-400">{r.attemptCount}回</span>}
                  <span className="text-sm font-bold text-slate-600 dark:text-slate-300 w-12 text-right">
                    {r.bestScore === null ? '' : `${Math.round(r.bestScore)}点`}
                  </span>
                  <span className={`px-2.5 py-1 rounded-lg text-[10px] font-bold w-16 text-center ${STATE_STYLE[r.state]}`}>
                    {STATE_LABEL[r.state]}
                  </span>
                  {latestAttemptByStudent.has(r.studentId) ? (
                    <Link href={`/admin/attempts/${latestAttemptByStudent.get(r.studentId)}`} className="text-[10px] font-bold text-brand-600 hover:underline w-12 text-right">解答 →</Link>
                  ) : <span className="w-12" />}
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
