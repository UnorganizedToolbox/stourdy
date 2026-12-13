import { describe, it, expect } from 'vitest';
import { fetchAll, fetchAllResult, chunk } from './fetchAll';

// サーバーが1回に返す行数を、こちらの頼んだ数(1000)より少なく制限していても、空のページが返るまで取り続けること
function fakeTable(total: number, serverMaxRows: number) {
  const rows = Array.from({ length: total }, (_, i) => ({ id: i }));
  const calls: [number, number][] = [];
  const page = async (from: number, to: number) => {
    calls.push([from, to]);
    return { data: rows.slice(from, Math.min(to + 1, from + serverMaxRows)), error: null };
  };
  return { page, calls };
}

describe('fetchAll', () => {
  it('collects every row past the first page', async () => {
    const { page } = fakeTable(2500, 1000);
    const out = await fetchAll(page, 'テスト');
    expect(out.length).toBe(2500);
    expect(out[2499]).toEqual({ id: 2499 });
  });

  it('does not skip rows when the server returns fewer rows than requested', async () => {
    const { page } = fakeTable(1500, 400);
    const out = await fetchAll(page, 'テスト');
    expect(out.map(r => r.id)).toEqual(Array.from({ length: 1500 }, (_, i) => i));
  });

  it('stops after an empty page', async () => {
    const { page, calls } = fakeTable(0, 1000);
    expect(await fetchAll(page, 'テスト')).toEqual([]);
    expect(calls.length).toBe(1);
  });

  it('throws instead of returning a partial list when a page fails', async () => {
    let n = 0;
    const page = async () => (n++ === 0
      ? { data: Array.from({ length: 1000 }, (_, i) => ({ id: i })), error: null }
      : { data: null, error: { message: 'timeout' } });
    await expect(fetchAll(page, '生徒')).rejects.toThrow('生徒の取得に失敗しました: timeout');
  });
});

describe('chunk', () => {
  it('決まった大きさで分け、端数は最後に入れる', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('空なら空', () => {
    expect(chunk([], 200)).toEqual([]);
  });
});

describe('fetchAllResult', () => {
  it('失敗したら data を null にして error を返す(例外にしない)', async () => {
    const page = async () => ({ data: null, error: { message: 'timeout' } });
    expect(await fetchAllResult(page)).toEqual({ data: null, error: { message: 'timeout' } });
  });

  it('成功したら全ページを1つにまとめる', async () => {
    const rows = Array.from({ length: 2500 }, (_, i) => i);
    const page = async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null });
    const { data, error } = await fetchAllResult(page);
    expect(error).toBeNull();
    expect(data).toHaveLength(2500);
    expect(data?.[2499]).toBe(2499);
  });
});
