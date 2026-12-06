'use client'

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { NotebookPen, Pencil, Trash2 } from 'lucide-react';
import { EXAM_CATEGORY_LABEL, subjectTrends, percentOf, type ExamCategory, type ExamRecord } from '@/lib/examRecords';
import ScoreLineChart from '../components/ScoreLineChart';
import { saveExamRecord, deleteExamRecord } from './actions';

interface FormState {
  id?: string;
  title: string;
  category: ExamCategory;
  subject: string;
  score: string;
  maxScore: string;
  averageScore: string;
  takenOn: string;
  note: string;
}

const today = () => new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
const emptyForm = (): FormState => ({ title: '', category: 'regular', subject: '', score: '', maxScore: '100', averageScore: '', takenOn: today(), note: '' });

// テストの記録の入力・一覧・科目ごとの推移。生徒本人の /records と、教師・管理者の生徒詳細で使う
// (studentId を渡すと、その生徒の記録として保存する)。
export default function ExamRecordsPanel({ records, studentId }: { records: ExamRecord[]; studentId?: string }) {
  const router = useRouter();
  const [form, setForm] = useState<FormState>(emptyForm);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const trends = subjectTrends(records);
  const sorted = [...records].sort((a, b) => (a.taken_on < b.taken_on ? 1 : a.taken_on > b.taken_on ? -1 : 0));
  const subjects = [...new Set(records.map(r => r.subject))];

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm(f => ({ ...f, [key]: value }));

  const handleSave = () => {
    setError(null);
    startTransition(async () => {
      const result = await saveExamRecord({
        id: form.id,
        studentId,
        title: form.title,
        category: form.category,
        subject: form.subject,
        score: Number(form.score),
        maxScore: Number(form.maxScore),
        averageScore: form.averageScore.trim() === '' ? null : Number(form.averageScore),
        takenOn: form.takenOn,
        note: form.note,
      });
      if (result.ok) {
        setForm(emptyForm());
        setShowForm(false);
        router.refresh();
      } else {
        setError(result.error);
      }
    });
  };

  const handleEdit = (r: ExamRecord) => {
    setForm({
      id: r.id,
      title: r.title,
      category: r.category,
      subject: r.subject,
      score: String(r.score),
      maxScore: String(r.max_score),
      averageScore: r.average_score === null ? '' : String(r.average_score),
      takenOn: r.taken_on,
      note: r.note ?? '',
    });
    setError(null);
    setShowForm(true);
  };

  const handleDelete = (r: ExamRecord) => {
    if (!confirm(`「${r.title} ${r.subject}」の記録を削除しますか？`)) return;
    startTransition(async () => {
      const result = await deleteExamRecord(r.id, studentId);
      if (result.ok) router.refresh();
      else setError(result.error);
    });
  };

  const inputClass = "w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900 outline-none focus:ring-2 focus:ring-brand-500";

  return (
    <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm flex flex-col gap-5">
      <div className="flex items-center justify-between">
        <h3 className="font-bold text-lg text-slate-800 dark:text-white flex items-center gap-2">
          <NotebookPen className="w-5 h-5 text-brand-500" />
          テストの記録
        </h3>
        {!showForm && (
          <button
            onClick={() => { setForm(emptyForm()); setError(null); setShowForm(true); }}
            className="px-4 py-1.5 bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold rounded-lg transition-colors"
          >
            記録を追加
          </button>
        )}
      </div>

      {showForm && (
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/40 flex flex-col gap-3">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="col-span-2">
              <label className="text-xs font-bold text-slate-500 block mb-1">テスト名</label>
              <input value={form.title} onChange={e => set('title', e.target.value)} placeholder="例: 2学期中間考査" maxLength={100} className={inputClass} />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-500 block mb-1">種類</label>
              <select value={form.category} onChange={e => set('category', e.target.value as ExamCategory)} className={inputClass}>
                {(Object.keys(EXAM_CATEGORY_LABEL) as ExamCategory[]).map(c => <option key={c} value={c}>{EXAM_CATEGORY_LABEL[c]}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs font-bold text-slate-500 block mb-1">受けた日</label>
              <input type="date" value={form.takenOn} onChange={e => set('takenOn', e.target.value)} className={inputClass} />
            </div>
            <div className="col-span-2 md:col-span-1">
              <label className="text-xs font-bold text-slate-500 block mb-1">科目</label>
              <input value={form.subject} onChange={e => set('subject', e.target.value)} placeholder="例: 数学" maxLength={50} list="exam-subjects" className={inputClass} />
              <datalist id="exam-subjects">
                {subjects.map(s => <option key={s} value={s} />)}
              </datalist>
            </div>
            <div>
              <label className="text-xs font-bold text-slate-500 block mb-1">点数</label>
              <input type="number" min={0} step="any" value={form.score} onChange={e => set('score', e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-500 block mb-1">満点</label>
              <input type="number" min={1} step="any" value={form.maxScore} onChange={e => set('maxScore', e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-500 block mb-1">平均点(任意)</label>
              <input type="number" min={0} step="any" value={form.averageScore} onChange={e => set('averageScore', e.target.value)} className={inputClass} />
            </div>
            <div className="col-span-2 md:col-span-4">
              <label className="text-xs font-bold text-slate-500 block mb-1">メモ(任意)</label>
              <input value={form.note} onChange={e => set('note', e.target.value)} maxLength={500} placeholder="例: 計算ミスが多かった" className={inputClass} />
            </div>
          </div>
          {error && <p className="text-rose-500 text-xs font-bold">{error}</p>}
          <div className="flex justify-end gap-2">
            <button onClick={() => { setShowForm(false); setError(null); }} disabled={isPending} className="px-4 py-1.5 text-xs font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg">
              やめる
            </button>
            <button onClick={handleSave} disabled={isPending || !form.title || !form.subject || form.score === ''} className="px-4 py-1.5 bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold rounded-lg disabled:opacity-50">
              {isPending ? '保存中...' : form.id ? '更新する' : '保存する'}
            </button>
          </div>
        </div>
      )}
      {!showForm && error && <p className="text-rose-500 text-xs font-bold">{error}</p>}

      {records.length === 0 ? (
        <p className="text-sm text-slate-400 py-6 text-center">まだ記録がありません。定期試験や模試の点数を記録すると、科目ごとの推移が見られます。</p>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {trends.map(t => (
              <div key={t.subject} className="rounded-xl border border-slate-100 dark:border-slate-800 p-4">
                <div className="flex items-baseline justify-between mb-1">
                  <p className="text-sm font-bold text-slate-700 dark:text-slate-200">{t.subject}</p>
                  <p className="text-xs text-slate-500">
                    最新 <span className="font-bold text-slate-700 dark:text-slate-200">{Math.round(t.latestPercent)}%</span>
                    {t.change !== null && <span className="ml-1">(前回から {t.change >= 0 ? '+' : ''}{Math.round(t.change)})</span>}
                  </p>
                </div>
                {t.points.length >= 2 ? (
                  <ScoreLineChart
                    ariaLabel={`${t.subject}の得点率の推移`}
                    points={t.points.map(p => ({ date: p.date, value: p.percent, label: p.title }))}
                  />
                ) : (
                  <p className="text-[10px] text-slate-400">記録が2回以上になると推移のグラフが出ます。</p>
                )}
              </div>
            ))}
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {sorted.map(r => (
              <div key={r.id} className="flex items-center justify-between py-2.5 gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-700 dark:text-slate-200 truncate">
                    {r.title} <span className="font-normal text-slate-500">{r.subject}</span>
                  </p>
                  <p className="text-[10px] text-slate-400">
                    {r.taken_on} ・ {EXAM_CATEGORY_LABEL[r.category]}
                    {r.average_score !== null && ` ・ 平均 ${r.average_score}`}
                    {r.note && ` ・ ${r.note}`}
                  </p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-sm font-black text-slate-800 dark:text-white">
                    {r.score}<span className="text-[10px] text-slate-400 font-normal"> / {r.max_score}</span>
                  </span>
                  <span className="text-[10px] text-slate-400 w-9 text-right">{Math.round(percentOf(r))}%</span>
                  <button onClick={() => handleEdit(r)} disabled={isPending} className="text-slate-400 hover:text-brand-600" aria-label="編集">
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button onClick={() => handleDelete(r)} disabled={isPending} className="text-slate-400 hover:text-rose-600" aria-label="削除">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
