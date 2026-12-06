// テストの記録(定期試験・模試など)の型・検査・集計。

export type ExamCategory = 'regular' | 'mock' | 'kyotsu' | 'other';

export const EXAM_CATEGORY_LABEL: Record<ExamCategory, string> = {
  regular: '定期試験',
  mock: '模試',
  kyotsu: '共通テスト',
  other: 'その他',
};

export interface ExamRecord {
  id: string;
  student_id: string;
  title: string;
  category: ExamCategory;
  subject: string;
  score: number;
  max_score: number;
  average_score: number | null;
  taken_on: string; // YYYY-MM-DD
  note: string | null;
}

export interface ExamRecordInput {
  title: string;
  category: ExamCategory;
  subject: string;
  score: number;
  maxScore: number;
  averageScore: number | null;
  takenOn: string;
  note: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// 入力の検査。問題がなければ null、あれば利用者に見せる文を返す。
export function validateExamRecordInput(input: ExamRecordInput): string | null {
  if (!input.title.trim() || input.title.trim().length > 100) return 'テスト名は1〜100文字で入力してください';
  if (!(input.category in EXAM_CATEGORY_LABEL)) return '種類が正しくありません';
  if (!input.subject.trim() || input.subject.trim().length > 50) return '科目は1〜50文字で入力してください';
  if (!Number.isFinite(input.maxScore) || input.maxScore <= 0) return '満点は0より大きい数で入力してください';
  if (!Number.isFinite(input.score) || input.score < 0) return '点数は0以上の数で入力してください';
  if (input.score > input.maxScore) return '点数が満点を超えています';
  if (input.averageScore !== null) {
    if (!Number.isFinite(input.averageScore) || input.averageScore < 0) return '平均点は0以上の数で入力してください';
    if (input.averageScore > input.maxScore) return '平均点が満点を超えています';
  }
  if (!DATE_RE.test(input.takenOn) || Number.isNaN(new Date(`${input.takenOn}T00:00:00Z`).getTime())) return '受けた日を入力してください';
  if (input.note.length > 500) return 'メモは500文字以内にしてください';
  return null;
}

// 満点に対する割合(0〜100)
export function percentOf(r: Pick<ExamRecord, 'score' | 'max_score'>): number {
  return (r.score / r.max_score) * 100;
}

export interface SubjectTrend {
  subject: string;
  points: { date: string; percent: number; title: string }[]; // 古い順
  latestPercent: number;
  change: number | null; // 直前の記録からの差(ポイント)。記録が1件なら null
}

// 科目ごとの推移(満点に対する割合)。記録の多い科目から並べる。
export function subjectTrends(records: ExamRecord[]): SubjectTrend[] {
  const bySubject = new Map<string, ExamRecord[]>();
  for (const r of records) {
    const key = r.subject.trim();
    bySubject.set(key, [...(bySubject.get(key) ?? []), r]);
  }
  return [...bySubject.entries()]
    .map(([subject, list]) => {
      const sorted = [...list].sort((a, b) => (a.taken_on < b.taken_on ? -1 : a.taken_on > b.taken_on ? 1 : 0));
      const points = sorted.map(r => ({ date: r.taken_on, percent: percentOf(r), title: r.title }));
      const last = points[points.length - 1];
      const prev = points[points.length - 2];
      return { subject, points, latestPercent: last.percent, change: prev ? last.percent - prev.percent : null };
    })
    .sort((a, b) => b.points.length - a.points.length || a.subject.localeCompare(b.subject, 'ja'));
}
