'use client'
import { useState, useEffect } from 'react';
import { createClient } from '@/utils/supabase/client';
import { ShieldAlert } from 'lucide-react';
import { loadQuestionsEnabled } from '@/lib/systemSettings';
import { setQuestionsEnabled as saveQuestionsEnabled } from '../actions';

// 質問の受付を全体で許可/停止する(管理者のみ表示)。設定は system_settings 表にある。
export default function SystemConfigToggle() {
  const [questionsEnabled, setQuestionsEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadQuestionsEnabled(createClient()).then((enabled) => {
      if (enabled === null) setError('受付状況を読み込めませんでした');
      else setQuestionsEnabled(enabled);
      setLoading(false);
    });
  }, []);

  const toggleConfig = async () => {
    setLoading(true);
    setError(null);
    const newValue = !questionsEnabled;
    try {
      await saveQuestionsEnabled(newValue);
      setQuestionsEnabled(newValue);
    } catch (e) {
      setError(e instanceof Error ? e.message : '切り替えに失敗しました');
    }
    setLoading(false);
  };

  if (loading) return <div className="text-sm text-slate-500">読み込み中...</div>;

  return (
    <div className="flex flex-col gap-1">
      <button
        onClick={toggleConfig}
        className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold transition-all shadow-sm ${
          questionsEnabled
            ? 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
            : 'bg-rose-100 dark:bg-rose-900/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-400'
        }`}
      >
        <ShieldAlert className="w-4 h-4" />
        {questionsEnabled ? '質問受付：許可 (稼働中)' : '質問受付：停止中'}
      </button>
      {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
    </div>
  );
}
