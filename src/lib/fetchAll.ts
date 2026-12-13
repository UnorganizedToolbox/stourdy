// Supabase(PostgREST)は1回の応答の行数に上限がある(既定 1000)。上限を超えるとエラーにならずに
// 先頭の分だけが返るので、件数が増えうる取得はページに分けて最後まで取る。
// ページの境目で行が重複・欠落しないよう、呼び出し側は一意な並び(最後に id など)を付けること。

type PageResult<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

const PAGE = 1000;

// 失敗したら { data: null, error }。既存の `const { data, error } = await …` の形のまま置き換えられる。
export async function fetchAllResult<T>(
  page: (from: number, to: number) => PageResult<T>,
): Promise<{ data: T[] | null; error: { message: string } | null }> {
  const out: T[] = [];
  // 次の開始位置は、実際に返ってきた行数だけ進める(サーバーの上限が PAGE より小さくても飛ばさない)
  for (;;) {
    const from = out.length;
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) return { data: null, error };
    if (!data || data.length === 0) break;
    out.push(...data);
  }
  return { data: out, error: null };
}

// 失敗したら例外(what は「〇〇の取得に失敗しました」の〇〇)。
export async function fetchAll<T>(page: (from: number, to: number) => PageResult<T>, what: string): Promise<T[]> {
  const { data, error } = await fetchAllResult(page);
  if (error) throw new Error(`${what}の取得に失敗しました: ${error.message}`);
  return data ?? [];
}

// 長い id の一覧を .in() に渡すと URL が長くなりすぎるので、分けて渡すための区切り。
export function chunk<T>(items: T[], size = 200): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
