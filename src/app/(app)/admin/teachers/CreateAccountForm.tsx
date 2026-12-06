'use client'

import { useState, useTransition } from 'react';
import { UserPlus, Copy } from 'lucide-react';
import { createAccount } from '../actions';

// 管理者がアカウントを作る。作成後に初期パスワードを1回だけ表示する(この画面を離れると再表示できない)。
export default function CreateAccountForm({ organizations }: { organizations: { id: string; name: string }[] }) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<'student' | 'teacher'>('teacher');
  const [organizationId, setOrganizationId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [isPending, startTransition] = useTransition();

  const handleSubmit = () => {
    setError(null);
    setCreated(null);
    setCopied(false);
    startTransition(async () => {
      const result = await createAccount({ email, name, role, organizationId: organizationId || null });
      if (result.ok) {
        setCreated({ email: result.email, password: result.password });
        setEmail('');
        setName('');
      } else {
        setError(result.error);
      }
    });
  };

  const handleCopy = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(`メールアドレス: ${created.email}\n初期パスワード: ${created.password}`);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const inputClass = "w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900 outline-none focus:ring-2 focus:ring-brand-500";

  return (
    <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm">
      <h3 className="font-bold text-lg text-slate-800 dark:text-white mb-1 flex items-center gap-2">
        <UserPlus className="w-5 h-5 text-brand-500" />
        アカウントを作る
      </h3>
      <p className="text-xs text-slate-500 mb-4">メールの確認と承認を経ずに、すぐ使えるアカウントを作ります。初期パスワードは作成直後に1回だけ表示されます。</p>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <div className="md:col-span-2">
          <label className="text-xs font-bold text-slate-500 block mb-1">メールアドレス</label>
          <input type="email" value={email} onChange={e => setEmail(e.target.value)} className={inputClass} autoComplete="off" />
        </div>
        <div className="md:col-span-2">
          <label className="text-xs font-bold text-slate-500 block mb-1">ニックネーム</label>
          <input type="text" value={name} onChange={e => setName(e.target.value)} maxLength={30} className={inputClass} autoComplete="off" />
        </div>
        <div>
          <label className="text-xs font-bold text-slate-500 block mb-1">役割</label>
          <select value={role} onChange={e => setRole(e.target.value as 'student' | 'teacher')} className={inputClass}>
            <option value="teacher">教師</option>
            <option value="student">生徒</option>
          </select>
        </div>
        <div className="md:col-span-2">
          <label className="text-xs font-bold text-slate-500 block mb-1">団体{role === 'teacher' ? '(必須)' : '(任意)'}</label>
          <select value={organizationId} onChange={e => setOrganizationId(e.target.value)} className={inputClass}>
            <option value="">{role === 'teacher' ? '選んでください' : '団体なし'}</option>
            {organizations.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </div>
        <div className="flex items-end">
          <button
            onClick={handleSubmit}
            disabled={isPending || !email || !name}
            className="w-full px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold rounded-lg disabled:opacity-50 transition-colors"
          >
            {isPending ? '作成中...' : '作成する'}
          </button>
        </div>
      </div>

      {error && <p className="text-rose-500 text-xs font-bold mt-3">{error}</p>}

      {created && (
        <div className="mt-4 p-4 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-700/50">
          <p className="text-xs font-bold text-amber-700 dark:text-amber-400 mb-2">
            作成しました。初期パスワードはこの画面を離れると二度と表示できません。本人に伝え、設定画面の「パスワードの変更」で変えてもらってください。
          </p>
          <div className="font-mono text-sm text-slate-800 dark:text-slate-100 space-y-1">
            <p>メールアドレス: {created.email}</p>
            <p>初期パスワード: <span className="select-all font-bold">{created.password}</span></p>
          </div>
          <button onClick={handleCopy} className="mt-2 flex items-center gap-1 text-xs font-bold text-amber-700 dark:text-amber-400 hover:underline">
            <Copy className="w-3.5 h-3.5" /> {copied ? 'コピーしました' : 'まとめてコピー'}
          </button>
        </div>
      )}
    </div>
  );
}
