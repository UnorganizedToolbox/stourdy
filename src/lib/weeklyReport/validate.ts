import type { ReportBody, WeeklySummary } from './summary';

// LLM が返した文章を、集計(summary)と照らして検査する。問題があれば理由の一覧を返す(空なら合格)。
// - 形と長さ
// - 根拠(evidence)が summary の所見・助言のキーであること
// - 11 以上の数が、summary に出てくる数であること(数を作り出していないこと)
// - 断定・保証・人格への言及などの、使わない言い回しがないこと

const BANNED = [
  '必ず', '絶対', '保証', '確実に', '間違いなく', '合格できます', '合格します', '合格確実',
  '才能', 'センスがない', '頭が悪い', '怠け', 'サボ', 'ダメ', '最悪',
  'AI', '人工知能', 'Claude', 'モデル',
];

const LIMITS = { headline: 60, paragraph: 200, advice: 160, paragraphs: 6, adviceItems: 4 };

function collectNumbers(value: unknown, out: Set<number>) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    out.add(Math.round(value));
    out.add(Math.abs(Math.round(value)));
  } else if (typeof value === 'string') {
    for (const m of value.matchAll(/\d+(?:\.\d+)?/g)) {
      const n = Number(m[0]);
      out.add(n);
      out.add(Math.round(n));
    }
  } else if (Array.isArray(value)) {
    value.forEach(v => collectNumbers(v, out));
  } else if (value && typeof value === 'object') {
    Object.values(value).forEach(v => collectNumbers(v, out));
  }
}

export function allowedNumbers(summary: WeeklySummary): Set<number> {
  const out = new Set<number>();
  collectNumbers(summary, out);
  return out;
}

export function validateReportBody(body: unknown, summary: WeeklySummary): string[] {
  const errors: string[] = [];
  if (!body || typeof body !== 'object') return ['出力がオブジェクトではありません'];
  const b = body as Partial<ReportBody>;
  if (typeof b.headline !== 'string' || b.headline.trim() === '') errors.push('headline がありません');
  if (!Array.isArray(b.paragraphs) || b.paragraphs.length === 0) errors.push('paragraphs がありません');
  if (!Array.isArray(b.advice)) errors.push('advice がありません');
  if (errors.length > 0) return errors;

  const findingKeys = new Set(summary.findings.map(f => f.key));
  const adviceKeys = new Set(summary.advice.map(a => a.key));
  const numbers = allowedNumbers(summary);

  const checkText = (where: string, text: string, max: number) => {
    if (text.trim() === '') errors.push(`${where}: 空です`);
    if (text.length > max) errors.push(`${where}: ${max}文字を超えています`);
    for (const w of BANNED) if (text.includes(w)) errors.push(`${where}: 使わない言い回し「${w}」があります`);
    for (const m of text.matchAll(/\d+(?:\.\d+)?/g)) {
      const n = Number(m[0]);
      if (n > 10 && !numbers.has(n)) errors.push(`${where}: 集計にない数 ${m[0]} があります`);
    }
  };

  checkText('headline', b.headline!, LIMITS.headline);
  if (b.paragraphs!.length > LIMITS.paragraphs) errors.push(`paragraphs が${LIMITS.paragraphs}個を超えています`);
  b.paragraphs!.forEach((p, i) => {
    if (!p || typeof p.text !== 'string' || !Array.isArray(p.evidence)) { errors.push(`paragraphs[${i}]: 形が違います`); return; }
    checkText(`paragraphs[${i}]`, p.text, LIMITS.paragraph);
    if (p.evidence.length === 0) errors.push(`paragraphs[${i}]: 根拠がありません`);
    for (const k of p.evidence) if (!findingKeys.has(k)) errors.push(`paragraphs[${i}]: 根拠のキー ${k} は所見にありません`);
  });
  if (b.advice!.length > LIMITS.adviceItems) errors.push(`advice が${LIMITS.adviceItems}個を超えています`);
  if (summary.advice.length > 0 && b.advice!.length === 0) errors.push('advice が空です');
  b.advice!.forEach((a, i) => {
    if (!a || typeof a.text !== 'string' || !Array.isArray(a.evidence)) { errors.push(`advice[${i}]: 形が違います`); return; }
    checkText(`advice[${i}]`, a.text, LIMITS.advice);
    if (a.evidence.length === 0) errors.push(`advice[${i}]: 根拠がありません`);
    for (const k of a.evidence) if (!adviceKeys.has(k) && !findingKeys.has(k)) errors.push(`advice[${i}]: 根拠のキー ${k} は所見・助言にありません`);
  });
  // 助言は summary の助言に基づくこと(新しい助言を作らない)
  if (summary.advice.length > 0 && !b.advice!.some(a => a.evidence?.some(k => adviceKeys.has(k)))) {
    errors.push('advice が集計の助言のどれにも基づいていません');
  }
  return errors;
}
