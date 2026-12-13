import Link from "next/link";
import LoadErrorNotice from "../../../components/LoadErrorNotice";
import { fetchAllResult } from "@/lib/fetchAll";
import { ClipboardCheck } from "lucide-react";
import type { createClient } from "@/utils/supabase/server";
import { formatJstDateTime } from "@/lib/formatDate";
import type { SubmissionState } from "@/lib/assignmentStatus";
import {
  assignmentTargetsStudent,
  summarizeAssignmentResults,
  templateAccuracies,
  overallAccuracy,
  type AssignmentTargetInfo,
  type StudentAttempt,
} from "@/lib/studentResults";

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

function isPast(iso: string | null): boolean {
  return !!iso && new Date(iso).getTime() < Date.now();
}

type AssignmentRow = AssignmentTargetInfo & {
  id: string;
  created_at: string;
  problem_decks: { title: string } | null;
};

// 生徒詳細の「課題の成績」。配信ごとの状態・最高点と、問題ごとの正答率を出す。
// 教師には RLS で自分の団体の配信だけが返る(管理者の配信は、挑戦があれば名前を伏せて出す)。
export default async function AssignmentResultsCard({
  supabase,
  student,
}: {
  supabase: Awaited<ReturnType<typeof createClient>>;
  student: { id: string; organization_id: string | null; created_at: string };
}) {
  const [{ data: assignments, error: assignmentsError }, { data: attempts, error: attemptsError }] = await Promise.all([
    fetchAllResult((from, to) => supabase
      .from('problem_assignments')
      .select('id, organization_id, target_type, target_student_ids, target_organization_ids, delivery_mode, due_at, created_at, problem_decks:deck_id (title)')
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, to)),
    fetchAllResult((from, to) => supabase
      .from('problem_attempts')
      .select('id, assignment_id, status, score, started_at, submitted_at, questions, sub_results')
      .eq('student_id', student.id)
      .order('id')
      .range(from, to)),
  ]);

  const assignmentRows = (assignments || []) as unknown as AssignmentRow[];
  const attemptRows = (attempts || []) as StudentAttempt[];
  const targeted = assignmentRows.filter(a => assignmentTargetsStudent(a, student));
  const byId = new Map(assignmentRows.map(a => [a.id, a]));
  const rows = summarizeAssignmentResults(targeted.map(a => a.id), attemptRows)
    .sort((x, y) => {
      const ax = byId.get(x.assignmentId)?.created_at ?? '';
      const ay = byId.get(y.assignmentId)?.created_at ?? '';
      return ax < ay ? 1 : ax > ay ? -1 : 0;
    });

  const accuracies = templateAccuracies(attemptRows);
  const overall = overallAccuracy(attemptRows);
  const templateIds = accuracies.map(a => a.templateId);
  const { data: templates } = templateIds.length > 0
    ? await supabase.from('problem_templates').select('id, title').in('id', templateIds)
    : { data: [] as { id: string; title: string }[] };
  const titleOf = new Map((templates || []).map(t => [t.id, t.title]));

  const overdue = rows.filter(r => {
    const a = byId.get(r.assignmentId);
    return a?.delivery_mode === 'deadline' && isPast(a.due_at) && (r.state === 'not_started' || r.state === 'in_progress');
  }).length;

  return (
    <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm flex flex-col gap-5">
      <h3 className="font-bold text-lg text-slate-800 dark:text-white flex items-center gap-2">
        <ClipboardCheck className="w-5 h-5 text-brand-500" />
        課題の成績
      </h3>
      {(assignmentsError || attemptsError) && <LoadErrorNotice what="課題の成績" />}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: '配信された課題', value: `${rows.length}件` },
          { label: '提出', value: `${rows.filter(r => r.state === 'graded' || r.state === 'submitted').length}件` },
          { label: '締切を過ぎて未提出', value: `${overdue}件` },
          { label: '正答率(採点済み全体)', value: overall === null ? '—' : `${Math.round(overall)}%` },
        ].map(c => (
          <div key={c.label} className="rounded-xl border border-slate-100 dark:border-slate-800 p-3">
            <p className="text-[10px] font-bold text-slate-400">{c.label}</p>
            <p className="text-lg font-black text-slate-800 dark:text-white">{c.value}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        <div className="lg:col-span-3">
          <p className="text-xs font-bold text-slate-500 mb-2">課題ごと</p>
          {rows.length === 0 ? (
            <p className="text-sm text-slate-400">配信された課題はありません。</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[360px] overflow-y-auto pr-1">
              {rows.map(r => {
                const a = byId.get(r.assignmentId);
                const title = a ? (a.problem_decks?.title || '(タイトル未設定)') : '(管理者が配信した課題)';
                return (
                  <div key={r.assignmentId} className="flex items-center justify-between py-2 gap-3">
                    <div className="min-w-0">
                      {a ? (
                        <Link href={`/admin/assignments/${r.assignmentId}`} className="text-sm font-bold text-slate-700 dark:text-slate-200 hover:text-brand-600 truncate block">{title}</Link>
                      ) : (
                        <p className="text-sm font-bold text-slate-500 truncate">{title}</p>
                      )}
                      <p className="text-[10px] text-slate-400">
                        {a?.due_at ? `締切 ${formatJstDateTime(a.due_at)}` : a?.delivery_mode === 'permanent' ? '常設' : '締切なし'}
                        {r.lastSubmittedAt && ` ・ 提出 ${formatJstDateTime(r.lastSubmittedAt)}`}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {r.attemptCount > 0 && <span className="text-[10px] text-slate-400">{r.attemptCount}回</span>}
                      <span className="text-sm font-bold text-slate-600 dark:text-slate-300 w-12 text-right">{r.bestScore === null ? '' : `${Math.round(r.bestScore)}点`}</span>
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold w-14 text-center ${STATE_STYLE[r.state]}`}>{STATE_LABEL[r.state]}</span>
                      {r.latestAttemptId ? (
                        <Link href={`/admin/attempts/${r.latestAttemptId}`} className="text-[10px] font-bold text-brand-600 hover:underline w-12 text-right">解答 →</Link>
                      ) : <span className="w-12" />}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-2">
          <p className="text-xs font-bold text-slate-500 mb-2">問題ごとの正答率(低い順)</p>
          {accuracies.length === 0 ? (
            <p className="text-sm text-slate-400">採点済みの解答がまだありません。</p>
          ) : (
            <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
              {accuracies.map(t => (
                <div key={t.templateId}>
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-300 truncate mr-2">{titleOf.get(t.templateId) ?? '(閲覧できない問題)'}</span>
                    <span className="text-slate-500 shrink-0"><span className="font-bold text-slate-700 dark:text-slate-200">{Math.round(t.accuracy)}%</span> ・ {t.attempts}回</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 mt-1 overflow-hidden">
                    <div className="h-full rounded-full bg-[#257de0] dark:bg-[#338ced]" style={{ width: `${Math.max(2, t.accuracy)}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
