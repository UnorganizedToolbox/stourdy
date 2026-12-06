export const dynamic = "force-dynamic";
import { createClient } from "@/utils/supabase/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Check, X } from "lucide-react";
import { renderProblem } from "@/lib/cbt/render";
import { renderTypstToSvg } from "@/lib/typst";
import { formatJstDateTime } from "@/lib/formatDate";
import type { TemplateKind, SubQuestionDef, PairItem } from "@/lib/cbt/types";
import type { QuestionInstance, SubResultRow } from "../../../assignments/actions";

interface TemplateRow {
  id: string;
  title: string;
  kind: TemplateKind;
  problem_template: string;
  sub_questions: SubQuestionDef[];
  pairs: PairItem[];
}

const STATUS_LABEL: Record<string, string> = { in_progress: '解答中', submitted: '採点待ち', graded: '採点済み' };

// 教師・管理者が生徒の解答を1回分見る画面。問題文・生徒の答え・正答・小問ごとの正誤を並べる。
// RLS で、教師には自分の団体の生徒の挑戦だけが返る。
export default async function AttemptDetailPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  const [{ data: viewer }, { data: attempt }] = await Promise.all([
    supabase.from('profiles').select('role').eq('id', user?.id).single(),
    supabase
      .from('problem_attempts')
      .select('id, assignment_id, student_id, attempt_number, questions, submitted_work, submitted_answers, sub_results, status, score, started_at, submitted_at')
      .eq('id', id)
      .single(),
  ]);
  if (viewer?.role !== 'admin' && viewer?.role !== 'teacher') redirect('/');

  if (!attempt) {
    return (
      <div className="p-8 text-center text-slate-500">
        解答が見つかりませんでした。<br />
        <Link href="/admin" className="text-brand-600 hover:underline mt-4 inline-block">戻る</Link>
      </div>
    );
  }

  const questions = (attempt.questions as QuestionInstance[]) ?? [];
  const [{ data: student }, { data: assignment }, { data: siblings }, { data: templateRows }] = await Promise.all([
    supabase.from('profiles').select('id, name, student_id').eq('id', attempt.student_id).single(),
    supabase.from('problem_assignments').select('id, problem_decks:deck_id (title)').eq('id', attempt.assignment_id).maybeSingle(),
    supabase
      .from('problem_attempts')
      .select('id, attempt_number, status, score')
      .eq('assignment_id', attempt.assignment_id)
      .eq('student_id', attempt.student_id)
      .order('attempt_number', { ascending: true }),
    supabase
      .from('problem_templates')
      .select('id, title, kind, problem_template, sub_questions, pairs')
      .in('id', [...new Set(questions.map(q => q.templateId))]),
  ]);

  const templateById = new Map(((templateRows || []) as TemplateRow[]).map(t => [t.id, t]));
  const submittedAnswers = (attempt.submitted_answers as string[][] | null) ?? [];
  const subResultsAll = attempt.sub_results as SubResultRow[][] | null;
  const deckTitle = (assignment?.problem_decks as unknown as { title: string } | null)?.title ?? '(管理者が配信した課題)';

  const views = questions.map((q, qi) => {
    const template = templateById.get(q.templateId);
    if (!template) return { title: '(閲覧できない問題)', svg: null, error: 'この問題のテンプレートを閲覧する権限がないか、削除されています', subs: [] };
    try {
      const { problemText, subAnswers } = renderProblem(
        { kind: template.kind, problem_template: template.problem_template, subQuestions: template.sub_questions, pairs: template.pairs },
        q.resolvedVariables,
      );
      const result = renderTypstToSvg(`#set page(width: auto, height: auto, margin: 0.6em)\n#set text(size: 16pt)\n\n${problemText}\n`);
      return {
        title: template.title,
        svg: result.ok ? `data:image/svg+xml;base64,${Buffer.from(result.svg).toString('base64')}` : null,
        error: result.ok ? null : result.error,
        subs: subAnswers.map((sa, si) => ({
          label: sa.label,
          points: sa.points,
          correctAnswer: sa.answerTexts[0] ?? '',
          submitted: submittedAnswers[qi]?.[si] ?? '',
          result: subResultsAll?.[qi]?.[si] ?? null,
        })),
      };
    } catch (e) {
      return { title: template.title, svg: null, error: e instanceof Error ? e.message : String(e), subs: [] };
    }
  });

  return (
    <section className="flex-1 flex flex-col gap-6 max-w-[800px] mx-auto w-full px-6 pt-2 pb-6">
      <div className="flex items-center gap-4 mb-2">
        <Link href={`/admin/student/${attempt.student_id}`} className="w-10 h-10 shrink-0 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-brand-600 hover:border-brand-300 transition-all shadow-sm">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div className="min-w-0">
          <h2 className="text-2xl font-black font-title text-slate-800 dark:text-white truncate">{deckTitle}</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {student?.name ?? '(不明な生徒)'} の解答 ・ {attempt.attempt_number}回目 ・ {STATUS_LABEL[attempt.status] ?? attempt.status}
            {attempt.score !== null && ` ・ ${Math.round(attempt.score as number)}点`}
          </p>
          <p className="text-[10px] text-slate-400">
            開始 {formatJstDateTime(attempt.started_at)}{attempt.submitted_at && ` ・ 提出 ${formatJstDateTime(attempt.submitted_at)}`}
          </p>
        </div>
      </div>

      {(siblings?.length ?? 0) > 1 && (
        <div className="flex flex-wrap gap-2">
          {siblings!.map(s => (
            <Link
              key={s.id}
              href={`/admin/attempts/${s.id}`}
              className={`px-3 py-1 rounded-lg text-xs font-bold border ${
                s.id === attempt.id
                  ? 'bg-brand-600 border-brand-600 text-white'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-brand-300'
              }`}
            >
              {s.attempt_number}回目{s.score !== null ? ` ${Math.round(s.score as number)}点` : ''}
            </Link>
          ))}
        </div>
      )}

      {views.map((v, qi) => (
        <div key={qi} className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm flex flex-col gap-4">
          <p className="text-xs font-bold text-slate-500">問{qi + 1} ・ {v.title}</p>
          {v.svg ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={v.svg} alt={`問${qi + 1}の問題文`} className="max-w-full h-auto bg-white rounded-lg p-2" />
          ) : (
            <p className="text-xs text-rose-500">{v.error}</p>
          )}
          {v.subs.length > 0 && (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-[10px] text-slate-400 text-left border-b border-slate-100 dark:border-slate-800">
                  <th className="py-1 font-semibold">小問</th>
                  <th className="py-1 font-semibold">生徒の答え</th>
                  <th className="py-1 font-semibold">正答</th>
                  <th className="py-1 font-semibold text-right">得点</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {v.subs.map((s, si) => (
                  <tr key={si}>
                    <td className="py-2 text-slate-500 text-xs">{s.label || `(${si + 1})`}</td>
                    <td className="py-2 font-mono">
                      <span className="inline-flex items-center gap-1">
                        {s.result && (s.result.correct
                          ? <Check className="w-3.5 h-3.5 text-brand-600" aria-label="正解" />
                          : <X className="w-3.5 h-3.5 text-rose-500" aria-label="不正解" />)}
                        {s.submitted || <span className="text-slate-300">(未回答)</span>}
                      </span>
                    </td>
                    <td className="py-2 font-mono text-slate-500">{s.correctAnswer}</td>
                    <td className="py-2 text-right text-xs text-slate-500">
                      {s.result ? `${s.result.earnedPoints} / ${s.points}` : `— / ${s.points}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}

      {attempt.submitted_work && (
        <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm">
          <p className="text-xs font-bold text-slate-500 mb-2">途中式・メモ</p>
          <p className="text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap">{attempt.submitted_work}</p>
        </div>
      )}
    </section>
  );
}
