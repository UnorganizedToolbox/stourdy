import { ruleBasedHeadline, type ReportBody, type WeeklySummary } from './summary';

// LLM の言い換え(所見・助言の key ごとに1文)を、元の文と照らして検査する。問題があれば理由の一覧を返す(空なら合格)。
// 自由な文章は受け取らず、本文は assembleBody で組み立てる。検査するもの:
// - 所見・助言の key がすべて1回ずつあること(気になる点を省けない。新しい話題を足せない)
// - 各文の数(算用数字・全角数字)が、その key の元の文に出てくる数であること。漢数字で数を書いていないこと
// - 増減・達成/不足の向きが、元の文と逆になっていないこと
// - 長さ(元の文から大きく膨らんでいないこと)と、使わない言い回し
// 文の意味そのもの(数を使わずに別の事実を足す、など)までは検査できない。長さの上限で、足せる量を抑えている。

export interface Rewrite {
  items: { key: string; text: string }[];
}

const BANNED = [
  '必ず', '絶対', '保証', '確実に', '間違いなく', '合格できます', '合格します', '合格確実',
  '才能', 'センスがない', '頭が悪い', '怠け', 'サボ', 'ダメ', '最悪',
  'AI', '人工知能', 'Claude', 'モデル',
];

const MAX_TEXT = 120;
// 元の文の長さに対する上限の倍率と、短い文のための下限
const GROWTH = 1.8;
const MIN_ALLOWED = 60;

type Polarity = 'up' | 'down' | 'met' | 'gap';

const TOKENS: Record<Polarity, string[]> = {
  up: ['増え', '増加', '上が', '上昇', '伸び', '向上', '高く', '高ま'],
  down: ['減', '下が', '低下', '落ち', '低く', '下回'],
  met: ['達成しま', '達成でき', '達成して', '達成した', '届いています', '届きました', '届いた', 'クリア', 'すべて提出', '全て提出'],
  gap: ['足り', '届いていな', '届いていません', '届かな', '未達', '及ば', '未提出', 'ませんでした', 'なかった', 'できていな'],
};
const OPPOSITE: Record<Polarity, Polarity> = { up: 'down', down: 'up', met: 'gap', gap: 'met' };

// key ごとの向き。テストの記録(exam_N)は元の文の「上昇」「低下」で決める。
const POLARITY: Record<string, Polarity> = {
  study_up: 'up', accuracy_up: 'up',
  study_down: 'down', accuracy_down: 'down',
  goal_minutes_met: 'met', goal_accuracy_met: 'met', deadline_ok: 'met', habit_good: 'met',
  goal_minutes_gap: 'gap', goal_accuracy_gap: 'gap', missed_deadline: 'gap',
};

function polarityOf(key: string, source: string): Polarity | null {
  if (POLARITY[key]) return POLARITY[key];
  if (key.startsWith('exam_')) {
    if (source.includes('上昇')) return 'up';
    if (source.includes('低下')) return 'down';
  }
  return null;
}

// 全角数字などを半角にそろえる
const normalize = (s: string) => s.normalize('NFKC');

function numbersIn(text: string): number[] {
  return [...normalize(text).matchAll(/\d+(?:\.\d+)?/g)].map(m => Number(m[0]));
}

// 漢数字で書いた数(「三回」「十分」など)。数の検査をすり抜けるので使わせない。
const KANJI_NUMBER = /[〇一二三四五六七八九十百千万]+\s*(?:分|回|日|点|件|ポイント|時間|週|問|割|%|人|個|つ|か月|ヶ月)/;

export function validateRewrite(output: unknown, summary: WeeklySummary): string[] {
  if (!output || typeof output !== 'object' || !Array.isArray((output as Rewrite).items)) {
    return ['items の配列がありません'];
  }
  const items = (output as Rewrite).items;
  const sources = new Map<string, string>();
  for (const f of summary.findings) sources.set(f.key, f.text);
  for (const a of summary.advice) sources.set(a.key, a.text);

  const errors: string[] = [];
  const seen = new Set<string>();
  items.forEach((item, i) => {
    if (!item || typeof item.key !== 'string' || typeof item.text !== 'string') {
      errors.push(`items[${i}]: 形が違います`);
      return;
    }
    const { key, text } = item;
    const source = sources.get(key);
    if (source === undefined) { errors.push(`items[${i}]: key ${key} は所見・助言にありません`); return; }
    if (seen.has(key)) { errors.push(`${key}: 2回以上出ています`); return; }
    seen.add(key);

    const t = normalize(text);
    if (t.trim() === '') errors.push(`${key}: 空です`);
    const limit = Math.min(MAX_TEXT, Math.max(MIN_ALLOWED, Math.ceil(source.length * GROWTH)));
    if (t.length > limit) errors.push(`${key}: ${limit}文字を超えています`);
    for (const w of BANNED) if (t.includes(w)) errors.push(`${key}: 使わない言い回し「${w}」があります`);

    const allowed = new Set(numbersIn(source));
    for (const n of numbersIn(t)) if (!allowed.has(n)) errors.push(`${key}: 元の文にない数 ${n} があります`);
    if (KANJI_NUMBER.test(t)) errors.push(`${key}: 数は算用数字で書いてください`);

    const polarity = polarityOf(key, source);
    if (polarity) {
      const wrong = TOKENS[OPPOSITE[polarity]].find(w => t.includes(w));
      if (wrong) errors.push(`${key}: 元の文と向きが逆の言い回し「${wrong}」があります`);
    }
  });

  for (const key of sources.keys()) if (!seen.has(key)) errors.push(`${key}: 言い換えがありません`);
  return errors;
}

// 検査に通った言い換えから本文を組み立てる。並びと根拠は summary のまま。見出しは規則で決める。
export function assembleBody(rewrite: Rewrite, summary: WeeklySummary): ReportBody {
  const textOf = new Map(rewrite.items.map(i => [i.key, i.text.trim()]));
  return {
    headline: ruleBasedHeadline(summary),
    paragraphs: summary.findings.map(f => ({ text: textOf.get(f.key) ?? f.text, evidence: [f.key] })),
    advice: summary.advice.map(a => ({ text: textOf.get(a.key) ?? a.text, evidence: [a.key] })),
  };
}
