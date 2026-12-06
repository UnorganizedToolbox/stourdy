'use client'

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { generateWeeklyReportNow, setOrganizationAiFrozen } from '../actions';

type Result = Awaited<ReturnType<typeof generateWeeklyReportNow>>;

function describe(r: Result): string {
  const parts = [`${r.generated}件作成`];
  if (r.llm > 0) parts.push(`うち Claude ${r.llm}件`);
  if (r.ruleBased > 0) parts.push(`規則の文 ${r.ruleBased}件`);
  if (r.failed > 0) parts.push(`失敗 ${r.failed}件`);
  if (r.remaining > 0) parts.push(`時間切れで未処理 ${r.remaining}件(もう一度押してください)`);
  if (r.generated === 0 && r.failed === 0) parts.push('(対象の生徒がいないか、分析の受け取りを止めています)');
  return parts.join('、');
}

// 管理者が、前の週の分析を今すぐ作るボタン。生徒詳細と団体管理で使う。
export function GenerateReportButton({ studentId, organizationId, label }: { studentId?: string; organizationId?: string; label: string }) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  return (
    <div className="flex flex-col items-start gap-1">
      <button
        onClick={() => {
          setMessage(null);
          startTransition(async () => {
            try {
              const r = await generateWeeklyReportNow({ studentId, organizationId });
              setMessage(describe(r));
              router.refresh();
            } catch (e) {
              setMessage(e instanceof Error ? e.message : '作成に失敗しました');
            }
          });
        }}
        disabled={isPending}
        className="px-3 py-1.5 text-xs font-bold rounded-lg border border-brand-300 text-brand-700 dark:text-brand-400 hover:bg-brand-50 dark:hover:bg-brand-900/20 disabled:opacity-50"
      >
        {isPending ? '作成中...' : label}
      </button>
      {message && <p className="text-[10px] text-slate-500">{message}</p>}
    </div>
  );
}

// 団体ごとの「分析を固定」の切り替え
export function FreezeToggle({ organizationId, initialFrozen }: { organizationId: string; initialFrozen: boolean }) {
  const router = useRouter();
  const [frozen, setFrozen] = useState(initialFrozen);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  return (
    <label className="flex items-center gap-1.5 text-[11px] text-slate-500 cursor-pointer" title="分析が1件でもある生徒について、毎週の自動作成で作り直さない">
      <input
        type="checkbox"
        checked={frozen}
        disabled={isPending}
        onChange={e => {
          const next = e.target.checked;
          setError(null);
          startTransition(async () => {
            try {
              await setOrganizationAiFrozen(organizationId, next);
              setFrozen(next);
              router.refresh();
            } catch (err) {
              setError(err instanceof Error ? err.message : '更新に失敗しました');
            }
          });
        }}
      />
      分析を固定
      {error && <span className="text-rose-500">{error}</span>}
    </label>
  );
}
