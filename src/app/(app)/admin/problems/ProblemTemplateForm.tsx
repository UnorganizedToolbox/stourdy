'use client'

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { saveTemplate, previewTemplate, deleteTemplate, type TemplateInput } from './actions';
import type { VariableDef, VarType, TemplateKind, SubQuestionDef, PairItem } from '@/lib/cbt/types';
import { Trash2, Plus, RotateCcw } from 'lucide-react';

interface ToolbarSnippet {
  label: string;
  insert: string;
  cursorOffsetFromEnd: number;
}

const TOOLBAR_SNIPPETS: ToolbarSnippet[] = [
  { label: '√', insert: 'sqrt()', cursorOffsetFromEnd: 1 },
  { label: 'π', insert: 'pi', cursorOffsetFromEnd: 0 },
  { label: 'a/b', insert: '()/()', cursorOffsetFromEnd: 4 },
  { label: 'x²', insert: '^2', cursorOffsetFromEnd: 0 },
  { label: 'sin', insert: 'sin()', cursorOffsetFromEnd: 1 },
  { label: '≤', insert: '<=', cursorOffsetFromEnd: 0 },
  { label: '≠', insert: '!=', cursorOffsetFromEnd: 0 },
  { label: 'αβγ', insert: 'alpha', cursorOffsetFromEnd: 0 },
  { label: '{{}}', insert: '{{}}', cursorOffsetFromEnd: 2 },
];

function insertAtCursor(
  textarea: HTMLTextAreaElement | null,
  current: string,
  snippet: ToolbarSnippet,
  setValue: (v: string) => void,
) {
  if (!textarea) {
    setValue(current + snippet.insert);
    return;
  }
  const start = textarea.selectionStart ?? current.length;
  const end = textarea.selectionEnd ?? current.length;
  const next = current.slice(0, start) + snippet.insert + current.slice(end);
  setValue(next);
  const caret = start + snippet.insert.length - snippet.cursorOffsetFromEnd;
  requestAnimationFrame(() => {
    textarea.focus();
    textarea.setSelectionRange(caret, caret);
  });
}

const VAR_TYPE_OPTIONS: { value: VarType; label: string }[] = [
  { value: 'integer', label: '整数' },
  { value: 'real', label: '実数' },
];

const KIND_OPTIONS: { value: TemplateKind; label: string; description: string }[] = [
  { value: 'variable', label: '変数抽選', description: '変数の範囲・制約を定義し、数値をランダムに抽選して出題する通常のCBT問題' },
  { value: 'pair_choice', label: '単問形式(丸暗記)', description: 'question/answerの組を登録し、毎回1組だけランダムに出題する完答型(英単語対応など)' },
];

const EMPTY_VARIABLE: VariableDef = { name: '', type: 'integer', min: '', max: '' };
const EMPTY_SUB_QUESTION: SubQuestionDef = { label: '', points: 1, answerTemplates: [''] };
const EMPTY_PAIR: PairItem = { question: '', answer: '' };

export default function ProblemTemplateForm({
  templateId,
  initialTitle = '',
  initialKind = 'variable',
  initialVariables = [EMPTY_VARIABLE],
  initialConstraints = [],
  initialProblemTemplate = '',
  initialSubQuestions = [EMPTY_SUB_QUESTION],
  initialPairs = [EMPTY_PAIR],
  organizations,
  isAdmin,
  initialOrganizationId,
  readOnly = false,
}: {
  templateId?: string;
  initialTitle?: string;
  initialKind?: TemplateKind;
  initialVariables?: VariableDef[];
  initialConstraints?: string[];
  initialProblemTemplate?: string;
  initialSubQuestions?: SubQuestionDef[];
  initialPairs?: PairItem[];
  organizations: { id: string; name: string }[];
  isAdmin: boolean;
  initialOrganizationId?: string | null;
  // 教師がオフィシャルのテンプレートを開いたとき。中身の確認とプレビューだけできる。
  readOnly?: boolean;
}) {
  const router = useRouter();
  const [title, setTitle] = useState(initialTitle);
  const [kind, setKind] = useState<TemplateKind>(initialKind);
  const [organizationId, setOrganizationId] = useState(initialOrganizationId ?? ''); // 空文字 = オフィシャル
  const [variables, setVariables] = useState<VariableDef[]>(initialVariables);
  const [constraints, setConstraints] = useState<string[]>(initialConstraints);
  const [problemTemplate, setProblemTemplate] = useState(initialProblemTemplate);
  const [subQuestions, setSubQuestions] = useState<SubQuestionDef[]>(initialSubQuestions.length > 0 ? initialSubQuestions : [EMPTY_SUB_QUESTION]);
  const [pairs, setPairs] = useState<PairItem[]>(initialPairs.length > 0 ? initialPairs : [EMPTY_PAIR]);
  const [pairPoints, setPairPoints] = useState<number>(initialSubQuestions[0]?.points ?? 1);

  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveOk, setSaveOk] = useState(false);
  const [isSaving, startSaveTransition] = useTransition();

  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewImgUrl, setPreviewImgUrl] = useState<string | null>(null);
  const [previewValues, setPreviewValues] = useState<Record<string, number> | null>(null);
  const [isPreviewing, startPreviewTransition] = useTransition();

  const [isDeleting, startDeleteTransition] = useTransition();

  const problemTextareaRef = useRef<HTMLTextAreaElement>(null);

  const updateVariable = (idx: number, field: keyof VariableDef, value: string) => {
    setVariables(prev => prev.map((v, i) => (i === idx ? { ...v, [field]: value } : v)));
  };

  const addVariable = () => setVariables(prev => [...prev, { ...EMPTY_VARIABLE }]);
  const removeVariable = (idx: number) => setVariables(prev => prev.filter((_, i) => i !== idx));

  const updateConstraint = (idx: number, value: string) => {
    setConstraints(prev => prev.map((c, i) => (i === idx ? value : c)));
  };
  const addConstraint = () => setConstraints(prev => [...prev, '']);
  const removeConstraint = (idx: number) => setConstraints(prev => prev.filter((_, i) => i !== idx));

  const updateSubQuestion = (idx: number, field: 'label' | 'points', value: string) => {
    setSubQuestions(prev => prev.map((sq, i) => (i === idx ? { ...sq, [field]: field === 'points' ? Number(value) || 0 : value } : sq)));
  };
  const addSubQuestion = () => setSubQuestions(prev => [...prev, { ...EMPTY_SUB_QUESTION }]);
  const removeSubQuestion = (idx: number) => setSubQuestions(prev => prev.filter((_, i) => i !== idx));

  const updateAnswerTemplate = (sqIdx: number, aIdx: number, value: string) => {
    setSubQuestions(prev => prev.map((sq, i) => (i === sqIdx
      ? { ...sq, answerTemplates: sq.answerTemplates.map((a, j) => (j === aIdx ? value : a)) }
      : sq)));
  };
  const addAnswerTemplate = (sqIdx: number) => {
    setSubQuestions(prev => prev.map((sq, i) => (i === sqIdx ? { ...sq, answerTemplates: [...sq.answerTemplates, ''] } : sq)));
  };
  const removeAnswerTemplate = (sqIdx: number, aIdx: number) => {
    setSubQuestions(prev => prev.map((sq, i) => (i === sqIdx ? { ...sq, answerTemplates: sq.answerTemplates.filter((_, j) => j !== aIdx) } : sq)));
  };

  const updatePair = (idx: number, field: keyof PairItem, value: string) => {
    setPairs(prev => prev.map((p, i) => (i === idx ? { ...p, [field]: value } : p)));
  };
  const addPair = () => setPairs(prev => [...prev, { ...EMPTY_PAIR }]);
  const removePair = (idx: number) => setPairs(prev => prev.filter((_, i) => i !== idx));

  const buildInput = (): TemplateInput => ({
    id: templateId,
    organizationId: isAdmin ? organizationId : undefined,
    title,
    kind,
    variables,
    constraints,
    problemTemplate,
    subQuestions: kind === 'variable' ? subQuestions : [{ label: '', points: pairPoints, answerTemplates: [] }],
    pairs,
  });

  // 保存: 保存して一覧に戻る。一時保存: 保存してこの画面に残る(新規なら、作成したものの編集画面に移る)。
  const handleSave = (goToList: boolean) => {
    setSaveError(null);
    setSaveOk(false);
    startSaveTransition(async () => {
      try {
        const result = await saveTemplate(buildInput());
        if (result.ok) {
          if (goToList) {
            router.push('/admin/problems');
          } else {
            setSaveOk(true);
            if (!templateId && result.id) router.replace(`/admin/problems/${result.id}/edit`);
          }
        } else {
          setSaveError(result.error || '保存に失敗しました');
        }
      } catch (e) {
        setSaveError(e instanceof Error ? e.message : '保存に失敗しました');
      }
    });
  };

  const handlePreview = () => {
    setPreviewError(null);
    startPreviewTransition(async () => {
      try {
        const result = await previewTemplate(buildInput());
        if (result.ok) {
          const blob = new Blob([result.svg], { type: 'image/svg+xml' });
          setPreviewImgUrl(URL.createObjectURL(blob));
          setPreviewValues(result.values);
        } else {
          setPreviewImgUrl(null);
          setPreviewValues(null);
          setPreviewError(result.error);
        }
      } catch (e) {
        setPreviewImgUrl(null);
        setPreviewValues(null);
        setPreviewError(e instanceof Error ? e.message : 'プレビューに失敗しました');
      }
    });
  };

  const handleDelete = () => {
    if (!templateId) return;
    if (!confirm('このテンプレートを削除しますか?この操作は取り消せません。')) return;
    startDeleteTransition(async () => {
      try {
        await deleteTemplate(templateId);
      } catch (e) {
        setSaveError(e instanceof Error ? e.message : '削除に失敗しました');
      }
    });
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* 左パネル。閲覧のみのときは入力欄をまとめて無効にする */}
      <fieldset disabled={readOnly} className="flex flex-col gap-6 min-w-0">
        <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm flex flex-col gap-4">
          <div>
            <label className="text-sm font-bold text-slate-700 dark:text-slate-200 block mb-1">タイトル</label>
            <input
              type="text"
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="例: 2次式の展開"
              className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-900 outline-none"
            />
          </div>

          <div>
            <label className="text-sm font-bold text-slate-700 dark:text-slate-200 block mb-2">出題種別</label>
            <div className="flex flex-col gap-2">
              {KIND_OPTIONS.map(opt => (
                <label key={opt.value} className={`flex items-start gap-2 p-2.5 rounded-xl border cursor-pointer transition-colors ${
                  kind === opt.value ? 'border-brand-400 bg-brand-50 dark:bg-brand-900/20' : 'border-slate-200 dark:border-slate-700'
                }`}>
                  <input type="radio" className="mt-1" checked={kind === opt.value} onChange={() => setKind(opt.value)} />
                  <div>
                    <p className="text-sm font-bold text-slate-700 dark:text-slate-200">{opt.label}</p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">{opt.description}</p>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {isAdmin && (
            <div>
              <label className="text-sm font-bold text-slate-700 dark:text-slate-200 block mb-1">団体</label>
              <select
                value={organizationId}
                onChange={e => setOrganizationId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-900 outline-none"
              >
                <option value="">オフィシャル(全団体の教師が使える)</option>
                {organizations.map(o => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))}
              </select>
            </div>
          )}
        </div>

        {kind === 'variable' && (
          <>
            <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm">
              <h3 className="font-bold text-slate-800 dark:text-white mb-1">① 変数と範囲</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">最小値・最大値には数式(他の変数を含む式)や <code>inf</code> / <code>-inf</code> を指定できます。変数名は英字のみ。</p>

              <div className="space-y-2">
                {/* スマホでは2行に折り返す(1行目: 変数名・種類・削除、2行目: 最小値・最大値) */}
                {variables.map((v, idx) => (
                  <div key={idx} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:grid-cols-[3rem_4.5rem_minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 items-center">
                    <input
                      value={v.name}
                      onChange={e => updateVariable(idx, 'name', e.target.value)}
                      placeholder="A"
                      className="w-full min-w-0 px-2 py-1.5 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900 outline-none font-mono"
                    />
                    <select
                      value={v.type}
                      onChange={e => updateVariable(idx, 'type', e.target.value)}
                      className="w-full min-w-0 px-1 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900 outline-none"
                    >
                      {VAR_TYPE_OPTIONS.map(t => (
                        <option key={t.value} value={t.value}>{t.label}</option>
                      ))}
                    </select>
                    <input
                      value={v.min}
                      onChange={e => updateVariable(idx, 'min', e.target.value)}
                      placeholder="最小値"
                      className="order-last sm:order-none w-full min-w-0 px-2 py-1.5 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900 outline-none font-mono"
                    />
                    <input
                      value={v.max}
                      onChange={e => updateVariable(idx, 'max', e.target.value)}
                      placeholder="最大値"
                      className="order-last sm:order-none w-full min-w-0 px-2 py-1.5 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900 outline-none font-mono"
                    />
                    <button onClick={() => removeVariable(idx)} className="p-1.5 text-slate-400 hover:text-rose-500 transition-colors shrink-0">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
              <button onClick={addVariable} className="mt-3 flex items-center gap-1 text-xs font-bold text-brand-600 dark:text-brand-400 bg-brand-50 dark:bg-brand-900/20 px-3 py-1.5 rounded-lg hover:bg-brand-100 dark:hover:bg-brand-900/40 transition-colors">
                <Plus className="w-3.5 h-3.5" /> 変数を追加
              </button>
            </div>

            <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm">
              <h3 className="font-bold text-slate-800 dark:text-white mb-1">② 制約条件</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">四則演算・剰余(<code>%</code>)・累乗(<code>^</code>)を含む比較式。例: <code>A != B</code>、<code>A/B != 1/2</code>、<code>A % 3 == 0</code>、<code>forall(A) A*A != B</code></p>

              <div className="space-y-2">
                {constraints.map((c, idx) => (
                  <div key={idx} className="flex gap-2">
                    <input
                      value={c}
                      onChange={e => updateConstraint(idx, e.target.value)}
                      placeholder="A < B"
                      className="flex-1 px-3 py-1.5 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900 outline-none font-mono"
                    />
                    <button onClick={() => removeConstraint(idx)} className="p-1.5 text-slate-400 hover:text-rose-500 transition-colors">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
              <button onClick={addConstraint} className="mt-3 flex items-center gap-1 text-xs font-bold text-brand-600 dark:text-brand-400 bg-brand-50 dark:bg-brand-900/20 px-3 py-1.5 rounded-lg hover:bg-brand-100 dark:hover:bg-brand-900/40 transition-colors">
                <Plus className="w-3.5 h-3.5" /> 制約を追加
              </button>
            </div>
          </>
        )}

        {kind === 'pair_choice' && (
          <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm">
            <h3 className="font-bold text-slate-800 dark:text-white mb-1">question / answer の組</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">出題のたびにこの中から1組だけランダムに選ばれ、questionが提示されanswerが完答判定の正答になります。</p>

            <div className="space-y-2">
              {pairs.map((p, idx) => (
                <div key={idx} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2">
                  <input
                    value={p.question}
                    onChange={e => updatePair(idx, 'question', e.target.value)}
                    placeholder="今、始めよう"
                    className="w-full min-w-0 px-2 py-1.5 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900 outline-none"
                  />
                  <input
                    value={p.answer}
                    onChange={e => updatePair(idx, 'answer', e.target.value)}
                    placeholder="begin now"
                    className="w-full min-w-0 px-2 py-1.5 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-900 outline-none font-mono"
                  />
                  <button onClick={() => removePair(idx)} className="p-1.5 text-slate-400 hover:text-rose-500 transition-colors shrink-0">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
            <button onClick={addPair} className="mt-3 flex items-center gap-1 text-xs font-bold text-brand-600 dark:text-brand-400 bg-brand-50 dark:bg-brand-900/20 px-3 py-1.5 rounded-lg hover:bg-brand-100 dark:hover:bg-brand-900/40 transition-colors">
              <Plus className="w-3.5 h-3.5" /> 組を追加
            </button>

            <div className="mt-4">
              <label className="text-sm font-bold text-slate-700 dark:text-slate-200 block mb-1">配点</label>
              <input
                type="number"
                min={1}
                value={pairPoints}
                onChange={e => setPairPoints(Number(e.target.value) || 1)}
                className="w-32 px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-900 outline-none"
              />
            </div>
          </div>
        )}
      </fieldset>

      {/* 右パネル */}
      <div className="flex flex-col gap-6">
        <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm">
          <h3 className="font-bold text-slate-800 dark:text-white mb-1">
            {kind === 'variable' ? '③ 問題文エディタ (Typst構文)' : '問題文テンプレート'}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">
            {kind === 'variable'
              ? <><code>{'{{変数名}}'}</code> または <code>{'{{式}}'}</code>(例: <code>{'{{A+B}}'}</code>)で値を埋め込みます。</>
              : <><code>{'{{q}}'}</code> の部分に抽選されたquestionが埋め込まれます(空欄ならquestionをそのまま表示)。例: <code>次の日本語を英語にしなさい: {'{{q}}'}</code></>}
          </p>

          {kind === 'variable' && (
            <div className="flex flex-wrap gap-1.5 mb-2">
              {TOOLBAR_SNIPPETS.map(s => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => insertAtCursor(problemTextareaRef.current, problemTemplate, s, setProblemTemplate)}
                  className="px-2.5 py-1 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-md bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}

          <textarea
            ref={problemTextareaRef}
            value={problemTemplate}
            onChange={e => setProblemTemplate(e.target.value)}
            rows={6}
            spellCheck={false}
            placeholder={kind === 'variable' ? '次の二次式を展開しなさい。\n$ x^2 - {{A+B}} x + {{A*B}} $' : '次の日本語を英語にしなさい: {{q}}'}
            className="w-full px-3 py-2 text-sm font-mono border border-slate-200 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-900 outline-none resize-none"
          />

          {kind === 'variable' && (
            <>
              <div className="flex items-center justify-between mt-4 mb-1">
                <label className="text-sm font-bold text-slate-700 dark:text-slate-200">小問(正答・配点)</label>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">小問を複数追加すると大問になります。それぞれの小問に配点と正答(別解可)を設定してください。</p>

              <div className="space-y-3">
                {subQuestions.map((sq, sqIdx) => (
                  <div key={sqIdx} className="border border-slate-200 dark:border-slate-700 rounded-xl p-3 bg-slate-50 dark:bg-slate-900/50">
                    <div className="flex gap-2 mb-2">
                      <input
                        value={sq.label}
                        onChange={e => updateSubQuestion(sqIdx, 'label', e.target.value)}
                        placeholder="(1) など(単問なら空欄でよい)"
                        className="flex-1 min-w-0 px-2 py-1.5 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 outline-none"
                      />
                      <input
                        type="number"
                        min={1}
                        value={sq.points}
                        onChange={e => updateSubQuestion(sqIdx, 'points', e.target.value)}
                        className="w-20 px-2 py-1.5 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 outline-none"
                        title="配点"
                      />
                      {subQuestions.length > 1 && (
                        <button onClick={() => removeSubQuestion(sqIdx)} className="p-1.5 text-slate-400 hover:text-rose-500 transition-colors shrink-0">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      {sq.answerTemplates.map((a, aIdx) => (
                        <div key={aIdx} className="flex gap-2">
                          <input
                            value={a}
                            onChange={e => updateAnswerTemplate(sqIdx, aIdx, e.target.value)}
                            placeholder="(x - {{A}})(x - {{B}})"
                            className="flex-1 min-w-0 px-2 py-1.5 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 outline-none font-mono"
                          />
                          {sq.answerTemplates.length > 1 && (
                            <button onClick={() => removeAnswerTemplate(sqIdx, aIdx)} className="p-1.5 text-slate-400 hover:text-rose-500 transition-colors shrink-0">
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                    <button onClick={() => addAnswerTemplate(sqIdx)} className="mt-1.5 flex items-center gap-1 text-[11px] font-bold text-brand-600 dark:text-brand-400">
                      <Plus className="w-3 h-3" /> 別解を追加
                    </button>
                  </div>
                ))}
              </div>
              <button onClick={addSubQuestion} className="mt-2 flex items-center gap-1 text-xs font-bold text-brand-600 dark:text-brand-400 bg-brand-50 dark:bg-brand-900/20 px-3 py-1.5 rounded-lg hover:bg-brand-100 dark:hover:bg-brand-900/40 transition-colors">
                <Plus className="w-3.5 h-3.5" /> 小問を追加(大問にする)
              </button>
            </>
          )}
        </div>

        <div className="card-glass bg-white dark:bg-darkbg-secondary border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm flex flex-col gap-3">
          <div className="flex justify-between items-center">
            <h3 className="font-bold text-slate-800 dark:text-white">プレビュー(サンプル生成 × 1)</h3>
            <button
              onClick={handlePreview}
              disabled={isPreviewing}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold border border-brand-300 text-brand-600 dark:text-brand-400 rounded-lg hover:bg-brand-50 dark:hover:bg-brand-900/20 transition-colors disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" /> {isPreviewing ? '生成中...' : '再生成'}
            </button>
          </div>
          <div className="min-h-[160px] bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-4 flex items-center justify-center overflow-auto">
            {previewError ? (
              <pre className="text-xs text-rose-500 whitespace-pre-wrap">{previewError}</pre>
            ) : previewImgUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={previewImgUrl} alt="プレビュー" className="max-w-full bg-white" />
            ) : (
              <p className="text-xs text-slate-400">「再生成」を押すとプレビューが表示されます</p>
            )}
          </div>
          {previewValues && (
            <p className="text-[10px] text-slate-400 font-mono">生成値: {Object.entries(previewValues).map(([k, v]) => `${k}=${v}`).join(', ')}</p>
          )}
        </div>

        {readOnly ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 text-right">オフィシャルのテンプレートは編集できません。デッキへの追加と配信はできます。</p>
        ) : (
        <div className="flex justify-between items-center">
          {templateId ? (
            <button
              onClick={handleDelete}
              disabled={isDeleting}
              className="px-4 py-2 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-900/20 rounded-lg transition-colors disabled:opacity-50"
            >
              {isDeleting ? '削除中...' : 'このテンプレートを削除'}
            </button>
          ) : <span />}

          <div className="flex items-center gap-3">
            {saveError && <span className="text-rose-500 text-xs font-bold max-w-md">{saveError}</span>}
            {saveOk && <span className="text-brand-600 text-xs font-bold">保存しました</span>}
            <button
              onClick={() => handleSave(false)}
              disabled={isSaving}
              className="px-4 py-2.5 border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-bold rounded-xl disabled:opacity-50 transition-colors"
            >
              一時保存
            </button>
            <button
              onClick={() => handleSave(true)}
              disabled={isSaving}
              className="px-6 py-2.5 bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold rounded-xl disabled:opacity-50 transition-colors"
            >
              {isSaving ? '保存中(検証中)...' : '保存する'}
            </button>
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
