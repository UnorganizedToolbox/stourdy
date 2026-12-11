import Anthropic from '@anthropic-ai/sdk';
import type { ReportBody, WeeklySummary } from './summary';
import { validateRewrite, assembleBody, type Rewrite } from './validate';

// 週次の学習分析の文章を Claude Haiku で整える。判断は summary.ts で済ませてあり、ここでは言い換えだけをさせる。
// 自由な文章は受け取らない。所見・助言の1つずつを言い換えさせ(key ごとに1文)、本文はコードが組み立てる
// (assembleBody)。見出しは規則で決める。検査は validate.ts。
// 戻り値: 'ok' は検査に通った文章、'unavailable' は規則の文を使うべきとき(キー未設定・拒否・検査に3回とも通らない・
// 再試行しても直らない API エラー)、'deferred' は時間切れ・一時的なエラーで、保存せずに次の実行に回すべきとき。

export const REPORT_MODEL = 'claude-haiku-5-5';
const MAX_ATTEMPTS = 3;
// 1回の呼び出しの上限。期限が近いときはさらに短くする。
const PER_CALL_TIMEOUT_MS = 60_000;
// 期限までこれより短いときは呼び出さない
const MIN_CALL_MS = 15_000;

const SYSTEM_PROMPT = `あなたは、高校生向け学習アプリの「週次の学習分析」の文章を書く係です。
入力は、アプリが集計した1週間の数値と、アプリが規則で決めた所見(findings)と助言(advice)の JSON です。
所見と助言の1つずつを、生徒本人が読む自然な日本語の1〜2文に言い換えてください。

守ること:
- items には、findings と advice のすべての key を1回ずつ、入力と同じ key で入れる。増やさない、減らさない、まとめない。
- 各 text は、その key の元の文と同じ事実だけを言う。ほかの所見の内容や、入力にない事実・助言を足さない。
- 増えた/減った、上がった/下がった、達成した/足りなかった、の向きを変えない。
- 数は算用数字で書き、その key の元の文に出てくる数だけを使う。計算し直さない。漢数字で数を書かない。
- です・ます調。落ち着いた、具体的な文にする。大げさにほめない。責めない。人柄や才能に触れない。
- 結果を約束しない(「必ず」「絶対」「合格できます」などを使わない)。予測は参考値であることを残す。
- 自分が AI であることや、文章を作った仕組みに触れない。生徒の名前は書かない(入力にも含まれていない)。
- 各 text は120文字以内。`;

const SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: { key: { type: 'string' }, text: { type: 'string' } },
        required: ['key', 'text'],
        additionalProperties: false,
      },
    },
  },
  required: ['items'],
  additionalProperties: false,
} as const;

export type LlmOutcome =
  | { status: 'ok'; body: ReportBody; model: string; usage: { input_tokens: number; output_tokens: number; attempts: number } }
  | { status: 'unavailable' }
  | { status: 'deferred'; reason: string };

export function llmAvailable(): boolean {
  return !!process.env.ANTHROPIC_API_KEY;
}

// 一時的で、時間を置けば通る見込みのあるエラー
function isTransient(e: unknown): boolean {
  return e instanceof Anthropic.APIConnectionError // 接続の失敗・タイムアウト
    || e instanceof Anthropic.RateLimitError
    || e instanceof Anthropic.InternalServerError; // 500 以上(混雑の 529 を含む)
}

export async function writeReportWithLlm(summary: WeeklySummary, opts: { deadlineMs?: number } = {}): Promise<LlmOutcome> {
  if (!llmAvailable()) return { status: 'unavailable' };
  const client = new Anthropic();
  let lastErrors: string[] = [];
  let inputTokens = 0;
  let outputTokens = 0;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const remaining = opts.deadlineMs === undefined ? Infinity : opts.deadlineMs - Date.now();
    if (remaining < MIN_CALL_MS) return { status: 'deferred', reason: 'deadline' };
    const note = lastErrors.length > 0
      ? `\n\n前回の出力は次の理由で使えませんでした。直して書いてください:\n- ${lastErrors.slice(0, 8).join('\n- ')}`
      : '';
    try {
      const response = await client.messages.create(
        {
          model: REPORT_MODEL,
          max_tokens: 8000,
          system: SYSTEM_PROMPT,
          messages: [{ role: 'user', content: `${JSON.stringify(summary)}${note}` }],
          output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
        },
        // 期限を越えて待たない。SDK 内の再試行はせず、一時的なエラーは次の実行に回す
        { timeout: Math.min(PER_CALL_TIMEOUT_MS, remaining), maxRetries: 0 },
      );
      inputTokens += response.usage.input_tokens;
      outputTokens += response.usage.output_tokens;

      if (response.stop_reason === 'refusal') {
        console.error('weekly report: request was declined', response.stop_details);
        return { status: 'unavailable' };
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
      const errors = validateRewrite(parsed, summary);
      if (errors.length === 0) {
        return {
          status: 'ok',
          body: assembleBody(parsed as Rewrite, summary),
          model: REPORT_MODEL,
          usage: { input_tokens: inputTokens, output_tokens: outputTokens, attempts: attempt },
        };
      }
      lastErrors = errors;
    } catch (e) {
      if (isTransient(e)) {
        console.error('weekly report: transient API error, deferring', e instanceof Error ? e.message : e);
        return { status: 'deferred', reason: 'transient' };
      }
      if (e instanceof Anthropic.APIError) {
        console.error(`weekly report: API error ${e.status}`, e.message);
      } else {
        console.error('weekly report: unexpected error', e);
      }
      return { status: 'unavailable' };
    }
  }
  console.error('weekly report: output failed validation', lastErrors);
  return { status: 'unavailable' };
}
