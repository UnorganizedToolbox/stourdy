'use client'

import { useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { createClient } from '@/utils/supabase/client';
import { setAiReportEnabled } from './actions';

// 設定の「AI設定」タブ。週次の学習分析を受け取るかどうかと、何をどこに送るかの説明。
export default function AiSettingsPanel() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    const supabase = createClient();
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase.from('profiles').select('ai_report_enabled').eq('id', user.id).single();
      setEnabled(data?.ai_report_enabled ?? true);
    })();
  }, []);

  const toggle = () => {
    if (enabled === null) return;
    const next = !enabled;
    setMessage(null);
    startTransition(async () => {
      try {
        await setAiReportEnabled(next);
        setEnabled(next);
        setMessage(next ? '週次の学習分析を受け取ります。' : '週次の学習分析を止めました。');
      } catch (e) {
        setMessage(e instanceof Error ? e.message : '保存に失敗しました');
      }
    });
  };

  return (
    <div className="space-y-6 max-w-xl">
      <div className="flex items-center justify-between p-4 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-200 dark:border-slate-700">
        <div className="pr-4">
          <p className="font-bold text-slate-700 dark:text-slate-200">週次の学習分析</p>
          <p className="text-xs text-slate-500">毎週月曜の朝(5時ごろ)に、前の週の学習をまとめた分析を作ります。Progress 画面とダッシュボードに出ます。</p>
        </div>
        <button
          role="switch"
          aria-checked={!!enabled}
          onClick={toggle}
          disabled={enabled === null || isPending}
          className={`relative w-11 h-6 shrink-0 rounded-full transition-colors disabled:opacity-50 ${enabled ? 'bg-brand-500' : 'bg-slate-300 dark:bg-slate-600'}`}
        >
          <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full transition-transform ${enabled ? 'translate-x-5' : ''}`} />
        </button>
      </div>
      {message && <p className="text-xs font-bold text-brand-600">{message}</p>}

      <div className="text-xs text-slate-600 dark:text-slate-300 space-y-3 leading-relaxed">
        <p className="font-bold text-slate-700 dark:text-slate-200">分析に使うもの</p>
        <ul className="list-disc pl-5 space-y-1">
          <li>ポモドーロの記録(学習時間・回数・学習した日・科目)</li>
          <li>課題の結果(正答率・問題ごとの正誤)</li>
          <li>テストの記録</li>
          <li>設定した目標(目標日・正答率・週の自習時間)</li>
        </ul>
        <p>
          数値の集計と、どんな助言を出すかの判断はアプリの中で行います。文章を整えるためだけに、集計した数値を
          Anthropic 社の Claude API に送ります。ニックネーム・メールアドレス・質問の本文などは送りません。
          Anthropic 社の規約では、API に送られたデータは既定で AI の学習に使われません。
        </p>
        <p>
          できた分析は、あなたと、所属する団体の先生、管理者が読めます。止めている間は分析を作らず、データも送りません。
          詳しくは<Link href="/privacy" className="text-brand-600 hover:underline">プライバシーポリシー</Link>をご覧ください。
        </p>
      </div>
    </div>
  );
}
