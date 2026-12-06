import Anthropic from '@anthropic-ai/sdk';
import type { ReportBody, WeeklySummary } from './summary';
import { validateReportBody } from './validate';

// 週次の学習分析の文章を Claude Haiku で整える。判断は summary.ts で済ませてあり、ここでは言い換えだけをさせる。
// ANTHROPIC_API_KEY が未設定、拒否、検査に3回とも通らない、API エラーのときは null を返し、呼び出し側が規則の文を使う。

export const REPORT_MODEL = 'claude-haiku-5-5';
const MAX_ATTEMPTS = 3;

const SYSTEM_PROMPT = `あなたは、高校生向け学習アプリの「週次の学習分析」の文章を書く係です。
入力は、アプリが集計した1週間の数値と、アプリが規則で決めた所見(findings)と助言(advice)の JSON です。
これを、生徒本人が読む短い日本語の文章に整えてください。

守ること:
- 入力にない事実・数値・助言を加えない。数値は入力に出てくるものだけを使う。計算し直さない。
- 所見はすべて拾う必要はないが、concern(気になる点)の所見は省かない。
- 各段落(paragraphs)と各助言(advice)の evidence には、その文が基づく所見・助言の key を入れる。
- 助言は入力の advice を言い換えたものに限り、新しい助言を作らない。
- です・ます調。落ち着いた、具体的な文にする。大げさにほめない。責めない。人柄や才能に触れない。
- 結果を約束しない(「必ず」「絶対」「合格できます」などを使わない)。予測は参考値であることを残す。
- 自分が AI であることや、文章を作った仕組みに触れない。生徒の名前は書かない(入力にも含まれていない)。
- 長さ: headline は40文字以内。paragraphs は2〜4個、各120文字以内。advice は1〜3個、各80文字以内。`;

const SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string' },
    paragraphs: {
      type: 'array',
      items: {
        type: 'object',
        properties: { text: { type: 'string' }, evidence: { type: 'array', items: { type: 'string' } } },
        required: ['text', 'evidence'],
        additionalProperties: false,
      },
    },
    advice: {
      type: 'array',
      items: {
        type: 'object',
        properties: { text: { type: 'string' }, evidence: { type: 'array', items: { type: 'string' } } },
        required: ['text', 'evidence'],
        additionalProperties: false,
      },
    },
  },
  required: ['headline', 'paragraphs', 'advice'],
  additionalProperties: false,
} as const;

export interface LlmResult {
  body: ReportBody;
  model: string;
  usage: { input_tokens: number; output_tokens: number; attempts: number };
}

export function llmAvailable(): boolean {
  return !!process.env.ANTHROPIC_API_KEY;
}

export async function writeReportWithLlm(summary: WeeklySummary): Promise<LlmResult | null> {
  if (!llmAvailable()) return null;
  const client = new Anthropic();
  let lastErrors: string[] = [];
  let inputTokens = 0;
  let outputTokens = 0;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const note = lastErrors.length > 0
      ? `\n\n前回の出力は次の理由で使えませんでした。直して書いてください:\n- ${lastErrors.slice(0, 8).join('\n- ')}`
      : '';
    try {
      const response = await client.messages.create({
        model: REPORT_MODEL,
        max_tokens: 8000,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: `${JSON.stringify(summary)}${note}` }],
        output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      });
      inputTokens += response.usage.input_tokens;
      outputTokens += response.usage.output_tokens;

      if (response.stop_reason === 'refusal') {
        console.error('weekly report: request was declined', response.stop_details);
        return null;
      }
      if (response.stop_reason === 'max_tokens') {
        lastErrors = ['出力が長すぎて途中で切れました。短くしてください'];
        continue;
      }
      const text = response.content.find(b => b.type === 'text');
      if (!text || text.type !== 'text') {
        lastErrors = ['文章の出力がありませんでした'];
        continue;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(text.text);
      } catch {
        lastErrors = ['JSON として読めませんでした'];
        continue;
      }
      const errors = validateReportBody(parsed, summary);
      if (errors.length === 0) {
        return { body: parsed as ReportBody, model: REPORT_MODEL, usage: { input_tokens: inputTokens, output_tokens: outputTokens, attempts: attempt } };
      }
      lastErrors = errors;
    } catch (e) {
      if (e instanceof Anthropic.APIError) {
        console.error(`weekly report: API error ${e.status}`, e.message);
      } else {
        console.error('weekly report: unexpected error', e);
      }
      return null;
    }
  }
  console.error('weekly report: output failed validation', lastErrors);
  return null;
}
