// 共通テスト関連の定数と、得点の推移から目標日の得点を見積もる計算。

// 令和9年度 大学入学共通テストの数学(数学①・②)の日。大学入試センターの「令和9年度 受験案内」
// (https://www.dnc.ac.jp/kyotsu/shiken_jouhou/r9/r9_jukenannai.html、A 試験概要の試験時間割)で確認した。
// 本試験は 2027-01-16(土)・17(日) で、数学は2日目。翌年度以降は値を差し替えること。
export const KYOTSU_TEST_TITLE = '共通テスト(数学)';
export const KYOTSU_MATH_DATE = '2027-01-17';

export interface ScorePoint {
  date: string; // YYYY-MM-DD
  score: number; // 0〜100
}

export type FitKind = 'linear' | 'quadratic';

export interface GrowthFit {
  kind: FitKind;
  predict: (date: string) => number; // 0〜100 に丸め込んだ値
}

const DAY = 24 * 60 * 60 * 1000;
const dayNumber = (d: string) => Math.round(new Date(`${d}T00:00:00Z`).getTime() / DAY);
const clamp = (v: number) => Math.max(0, Math.min(100, v));

// 連立一次方程式 A x = b をガウスの消去法(部分ピボット選択)で解く。特異なら null。
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

// 最小二乗法で次数 degree の多項式をあてはめる。x は中心化・正規化してから解く(桁落ちを避けるため)。
function polyFit(xs: number[], ys: number[], degree: number): ((x: number) => number) | null {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const scale = Math.max(1, ...xs.map(x => Math.abs(x - mean)));
  const ts = xs.map(x => (x - mean) / scale);
  const m = degree + 1;
  const A = Array.from({ length: m }, (_, i) => Array.from({ length: m }, (_, j) => ts.reduce((s, t) => s + t ** (i + j), 0)));
  const b = Array.from({ length: m }, (_, i) => ts.reduce((s, t, k) => s + ys[k] * t ** i, 0));
  const coef = solve(A, b);
  if (!coef) return null;
  return (x: number) => {
    const t = (x - mean) / scale;
    return coef.reduce((s, c, i) => s + c * t ** i, 0);
  };
}

// 得点の推移に曲線をあてはめる。
// - 異なる日の記録が2つ: 直線(二次式は3点ないと決まらない)
// - 3つ以上: 二次式(テイラー展開の2次までの近似にあたる)
// - 1つ以下: 見積もらない
// 予測は記録の範囲の外への外挿なので、0〜100 に丸め込んだうえで参考値として扱うこと。
export function fitGrowth(points: ScorePoint[]): GrowthFit | null {
  const byDay = new Map<number, number[]>();
  for (const p of points) {
    const d = dayNumber(p.date);
    byDay.set(d, [...(byDay.get(d) ?? []), p.score]);
  }
  if (byDay.size < 2) return null;
  const xs = [...byDay.keys()];
  const ys = xs.map(x => {
    const v = byDay.get(x)!;
    return v.reduce((a, b) => a + b, 0) / v.length;
  });
  const kind: FitKind = byDay.size >= 3 ? 'quadratic' : 'linear';
  const f = polyFit(xs, ys, kind === 'quadratic' ? 2 : 1);
  if (!f) return null;
  return { kind, predict: (date: string) => clamp(f(dayNumber(date))) };
}

// 最後の記録の日から目標日までの予測線(両端を含めて steps+1 点)。目標日が最後の記録以前なら空。
export function predictionSeries(points: ScorePoint[], fit: GrowthFit, targetDate: string, steps = 8): ScorePoint[] {
  const lastDay = Math.max(...points.map(p => dayNumber(p.date)));
  const targetDay = dayNumber(targetDate);
  if (targetDay <= lastDay) return [];
  return Array.from({ length: steps + 1 }, (_, i) => {
    const day = Math.round(lastDay + ((targetDay - lastDay) * i) / steps);
    const date = new Date(day * DAY).toISOString().slice(0, 10);
    return { date, score: fit.predict(date) };
  });
}

// 標本標準偏差(n-1 で割る)。2点未満なら null。
export function sampleStdDev(values: number[]): number | null {
  if (values.length < 2) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / (values.length - 1));
}

// 同じ日の記録を平均して1点にまとめる(グラフ用)。日付順。
export function dailyAverages(points: ScorePoint[]): ScorePoint[] {
  const byDate = new Map<string, number[]>();
  for (const p of points) byDate.set(p.date, [...(byDate.get(p.date) ?? []), p.score]);
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, v]) => ({ date, score: v.reduce((a, b) => a + b, 0) / v.length }));
}
