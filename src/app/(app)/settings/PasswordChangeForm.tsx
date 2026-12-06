'use client'

import { useState } from 'react';
import { createClient } from '@/utils/supabase/client';

// 自分のパスワードを変える。管理者が作ったアカウントの初期パスワードを変えるときにも使う。
export default function PasswordChangeForm() {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async () => {
    setMessage(null);
    if (password.length < 8) {
      setMessage({ ok: false, text: 'パスワードは8文字以上にしてください。' });
      return;
    }
    if (password !== confirm) {
      setMessage({ ok: false, text: '確認用のパスワードが一致しません。' });
      return;
    }
    setSaving(true);
    const { error } = await createClient().auth.updateUser({ password });
    setSaving(false);
    if (error) {
      setMessage({ ok: false, text: `変更できませんでした: ${error.message}` });
    } else {
      setPassword('');
      setConfirm('');
      setMessage({ ok: true, text: 'パスワードを変更しました。' });
    }
  };

  const inputClass = "w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white outline-none";

  return (
    <div className="max-w-sm space-y-2">
      <input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="新しいパスワード(8文字以上)" autoComplete="new-password" className={inputClass} />
      <input type="password" value={confirm} onChange={e => setConfirm(e.target.value)} placeholder="確認のためもう一度" autoComplete="new-password" className={inputClass} />
      <div className="flex items-center gap-3">
        <button
          onClick={handleSubmit}
          disabled={saving || !password}
          className="px-4 py-2 bg-slate-800 hover:bg-slate-900 dark:bg-slate-200 dark:hover:bg-white text-white dark:text-slate-900 rounded-lg text-xs font-bold disabled:opacity-50"
        >
          {saving ? '変更中...' : 'パスワードを変更'}
        </button>
        {message && <span className={`text-xs font-bold ${message.ok ? 'text-brand-600' : 'text-rose-500'}`}>{message.text}</span>}
      </div>
    </div>
  );
}
