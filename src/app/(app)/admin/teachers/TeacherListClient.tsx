'use client'

import { useState, useTransition } from 'react';
import { UserCog } from 'lucide-react';
import { setMemberOrganization, setMemberStatus, demoteToStudent, deleteTeacher } from '../actions';

export interface TeacherRow {
  id: string;
  name: string;
  email: string | null;
  status: string;
  organizationId: string | null;
  createdAt: string;
  studentCount: number;
}

type Organization = { id: string; name: string };

function TeacherItem({ teacher, organizations }: { teacher: TeacherRow; organizations: Organization[] }) {
  const [orgId, setOrgId] = useState(teacher.organizationId ?? '');
  const [status, setStatus] = useState(teacher.status);
  const [removed, setRemoved] = useState<null | 'demoted' | 'deleted'>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const run = (fn: () => Promise<void>, done: string) => {
    setMessage(null);
    startTransition(async () => {
      try {
        await fn();
        setMessage(done);
      } catch (e) {
        setMessage(e instanceof Error ? e.message : '操作に失敗しました');
      }
    });
  };

  if (removed) {
    return (
      <div className="px-6 py-4 text-xs text-slate-400">
        {teacher.name} を{removed === 'demoted' ? '生徒に戻しました(生徒一覧に移りました)' : '削除しました'}。
      </div>
    );
  }

  const orgChanged = orgId !== (teacher.organizationId ?? '');

  return (
    <div className="px-6 py-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <p className="font-bold text-sm text-slate-800 dark:text-slate-100 truncate">{teacher.name}</p>
          {status === 'disabled' && (
            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400">停止中</span>
          )}
          {status === 'pending' && (
            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">承認待ち</span>
          )}
        </div>
        <p className="text-[10px] text-slate-400 truncate">
          {teacher.email ?? 'メール未登録'} ・ 登録 {teacher.createdAt} ・ 団体の生徒 {teacher.studentCount}人
        </p>
        {message && <p className="text-[10px] font-bold text-brand-600 mt-1">{message}</p>}
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <select
          value={orgId}
          onChange={e => setOrgId(e.target.value)}
          disabled={isPending}
          className="px-2 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900 outline-none"
        >
          <option value="">団体なし</option>
          {organizations.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        {orgChanged && (
          <button
            onClick={() => run(() => setMemberOrganization(teacher.id, orgId || null), '所属団体を変更しました')}
            disabled={isPending}
            className="text-xs font-bold px-3 py-1.5 rounded-lg bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-50"
          >
            団体を変更
          </button>
        )}
        <button
          onClick={() => {
            const next = status === 'disabled' ? 'active' : 'disabled';
            if (next === 'disabled' && !confirm(`${teacher.name} を無効化しますか？次回ログイン時から使えなくなります。`)) return;
            run(async () => { await setMemberStatus(teacher.id, next); setStatus(next); }, next === 'disabled' ? '無効化しました' : '有効化しました');
          }}
          disabled={isPending}
          className={`text-xs font-bold px-3 py-1.5 rounded-lg disabled:opacity-50 ${
            status === 'disabled'
              ? 'text-emerald-600 bg-emerald-50 dark:bg-emerald-900/20'
              : 'text-rose-600 bg-rose-50 dark:bg-rose-900/20'
          }`}
        >
          {status === 'disabled' ? '有効化' : '無効化'}
        </button>
        <button
          onClick={() => {
            if (!confirm(`${teacher.name} を生徒に戻しますか？作った問題・デッキ・配信は団体に残ります。`)) return;
            run(async () => { await demoteToStudent(teacher.id); setRemoved('demoted'); }, '');
          }}
          disabled={isPending}
          className="text-xs font-bold px-3 py-1.5 rounded-lg text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 disabled:opacity-50"
        >
          生徒に戻す
        </button>
        <button
          onClick={() => {
            const typed = prompt(`${teacher.name} のアカウントを完全に削除します。問題・デッキ・配信は作成者が空欄になって残り、管理者への問い合わせの履歴は消えます。元に戻せません。\n続行するには「削除」と入力してください。`);
            if (typed !== '削除') return;
            run(async () => { await deleteTeacher(teacher.id); setRemoved('deleted'); }, '');
          }}
          disabled={isPending}
          className="text-xs font-bold px-3 py-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-900/20 disabled:opacity-50"
        >
          削除
        </button>
      </div>
    </div>
  );
}

export default function TeacherListClient({ teachers, organizations }: { teachers: TeacherRow[]; organizations: Organization[] }) {
  const [filterOrg, setFilterOrg] = useState('');
  const shown = filterOrg ? teachers.filter(t => (t.organizationId ?? 'none') === filterOrg) : teachers;

  return (
    <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm">
      <div className="flex items-center justify-between px-6 pt-6 pb-4">
        <h3 className="font-bold text-lg text-slate-800 dark:text-white flex items-center gap-2">
          <UserCog className="w-5 h-5 text-brand-500" />
          教師一覧 <span className="text-xs text-slate-400 font-mono">{teachers.length}</span>
        </h3>
        <select
          value={filterOrg}
          onChange={e => setFilterOrg(e.target.value)}
          className="px-2 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900 outline-none"
        >
          <option value="">すべての団体</option>
          {organizations.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          <option value="none">団体なし</option>
        </select>
      </div>
      <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
        {shown.length === 0 ? (
          <p className="text-sm text-slate-400 px-6 py-10 text-center">教師がいません。</p>
        ) : (
          shown.map(t => <TeacherItem key={t.id} teacher={t} organizations={organizations} />)
        )}
      </div>
    </div>
  );
}
