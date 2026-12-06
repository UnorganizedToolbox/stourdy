import Link from "next/link";
import { Sparkles } from "lucide-react";
import type { WeeklyReportRow } from "@/lib/weeklyReport/types";

const md = (d: string) => {
  const [, m, day] = d.split('-');
  return `${Number(m)}/${Number(day)}`;
};

// 週次の学習分析の表示。compact はダッシュボード用(見出しと助言だけ)。
export default function WeeklyReportCard({
  report,
  enabled = true,
  compact = false,
  emptyNote,
}: {
  report: WeeklyReportRow | null;
  enabled?: boolean;
  compact?: boolean;
  emptyNote?: string;
}) {
  if (!report) {
    return (
      <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm">
        <h3 className="font-bold text-sm text-slate-800 dark:text-white flex items-center gap-2 mb-2">
          <Sparkles className="w-4 h-4 text-brand-500" />
          週次の学習分析
        </h3>
        <p className="text-xs text-slate-500">
          {!enabled
            ? '週次の学習分析は止めています(設定の「AI設定」で切り替えられます)。'
            : emptyNote ?? 'まだ分析はありません。毎週月曜の朝に、前の週の学習をまとめた分析ができます。'}
        </p>
      </div>
    );
  }

  const { summary, body } = report;
  const week = `${md(summary.week.start)}〜${md(summary.week.end)}`;

  if (compact) {
    return (
      <div className="flex flex-col gap-3">
        <div>
          <p className="text-[10px] text-slate-400">{week}の週</p>
          <p className="text-sm font-bold text-slate-700 dark:text-slate-200">{body.headline}</p>
        </div>
        <ul className="space-y-1.5">
          {body.advice.map((a, i) => (
            <li key={i} className="text-xs text-slate-600 dark:text-slate-300 flex gap-2">
              <span className="text-brand-600 font-bold shrink-0">{i + 1}.</span>
              <span>{a.text}</span>
            </li>
          ))}
        </ul>
        <Link href="/progress" className="text-[10px] font-bold text-brand-600 hover:underline self-start">分析をくわしく見る →</Link>
      </div>
    );
  }

  return (
    <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-sm text-slate-800 dark:text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-brand-500" />
            週次の学習分析
            <span className="text-[10px] font-normal text-slate-400">{week}</span>
          </h3>
          <p className="text-base font-bold text-slate-800 dark:text-white mt-2">{body.headline}</p>
        </div>
      </div>

      <div className="space-y-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
        {body.paragraphs.map((p, i) => <p key={i}>{p.text}</p>)}
      </div>

      {body.advice.length > 0 && (
        <div className="rounded-xl border border-slate-100 dark:border-slate-800 p-4">
          <p className="text-xs font-bold text-slate-500 mb-2">次の週にやること</p>
          <ol className="space-y-1.5">
            {body.advice.map((a, i) => (
              <li key={i} className="text-sm text-slate-700 dark:text-slate-200 flex gap-2">
                <span className="text-brand-600 font-bold shrink-0">{i + 1}.</span>
                <span>{a.text}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      <details>
        <summary className="text-[10px] text-slate-400 cursor-pointer select-none">集計した数値と所見</summary>
        <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
          {[
            ['学習時間', `${summary.study.minutes}分(前の週 ${summary.study.prevMinutes}分)`],
            ['回数・日数', `${summary.study.sessions}回・${summary.study.days}日`],
            ['課題の正答率', summary.assignments.accuracy === null ? '—' : `${summary.assignments.accuracy}%`],
            ['締切の課題', summary.assignments.dueThisWeek === 0 ? '—' : `${summary.assignments.dueThisWeek - summary.assignments.missedThisWeek} / ${summary.assignments.dueThisWeek}件 提出`],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-2">
              <p className="text-slate-400">{k}</p>
              <p className="font-bold text-slate-700 dark:text-slate-200">{v}</p>
            </div>
          ))}
        </div>
        <ul className="mt-2 space-y-1 text-[11px] text-slate-500 list-disc pl-4">
          {summary.findings.map(f => <li key={f.key}>{f.text}</li>)}
        </ul>
        <p className="text-[10px] text-slate-400 mt-2">
          数値の集計と所見・助言はアプリの規則で決めています。
          {report.model === 'rule-based' ? '文章も規則で作りました。' : '文章は、それを Claude(Anthropic)で読みやすく整えたものです。'}
        </p>
      </details>
    </div>
  );
}
