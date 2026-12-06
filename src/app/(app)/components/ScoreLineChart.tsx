'use client'

import { useMemo, useState } from 'react';

// 点数(0〜100%)の推移を描く小さな折れ線グラフ。実績は実線、予測は同じ色の破線で、
// 目標日があれば縦の細線で示す。ホバー(またはキーボードの左右キー)で日付と値を出し、
// 同じ値は下の表でも読める(色だけに頼らない)。
export interface ChartPoint {
  date: string; // YYYY-MM-DD
  value: number; // 0〜100
  label?: string;
}

const W = 560;
const H = 200;
const PAD = { left: 34, right: 44, top: 14, bottom: 26 };

const dayMs = 24 * 60 * 60 * 1000;
const toMs = (d: string) => new Date(`${d}T00:00:00Z`).getTime();
const fmt = (d: string) => {
  const [, m, day] = d.split('-');
  return `${Number(m)}/${Number(day)}`;
};

export default function ScoreLineChart({
  points,
  prediction = [],
  targetDate,
  targetLabel = '目標日',
  valueSuffix = '%',
  ariaLabel,
}: {
  points: ChartPoint[];
  prediction?: ChartPoint[];
  targetDate?: string | null;
  targetLabel?: string;
  valueSuffix?: string;
  ariaLabel: string;
}) {
  const [active, setActive] = useState<number | null>(null);

  const { xOf, yOf, ticks, slots } = useMemo(() => {
    const all = [...points, ...prediction].map(p => toMs(p.date));
    if (targetDate) all.push(toMs(targetDate));
    let min = Math.min(...all);
    let max = Math.max(...all);
    if (min === max) { min -= 7 * dayMs; max += 7 * dayMs; }
    const xOf = (d: string) => PAD.left + ((toMs(d) - min) / (max - min)) * (W - PAD.left - PAD.right);
    const yOf = (v: number) => PAD.top + (1 - Math.max(0, Math.min(100, v)) / 100) * (H - PAD.top - PAD.bottom);
    // x 方向の目盛りは両端と中央の3つだけ(日付の文字が重ならないように)
    const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const ticks = [min, (min + max) / 2, max].map(ms => iso(Math.round(ms / dayMs) * dayMs));
    // ホバーで選べる位置: 実績の各点と予測の各点(日付順)
    const slots = [
      ...points.map(p => ({ ...p, kind: 'actual' as const })),
      ...prediction.map(p => ({ ...p, kind: 'prediction' as const })),
    ].sort((a, b) => toMs(a.date) - toMs(b.date));
    return { xOf, yOf, ticks, slots };
  }, [points, prediction, targetDate]);

  if (points.length === 0) return null;

  const path = (ps: ChartPoint[]) => ps.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.date).toFixed(1)},${yOf(p.value).toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  const lastPred = prediction[prediction.length - 1];
  const activeSlot = active !== null ? slots[active] : null;

  const nearest = (clientX: number, rect: DOMRect) => {
    const x = ((clientX - rect.left) / rect.width) * W;
    let best = 0;
    slots.forEach((s, i) => { if (Math.abs(xOf(s.date) - x) < Math.abs(xOf(slots[best].date) - x)) best = i; });
    return best;
  };

  return (
    <div className="w-full">
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded"
          role="img"
          aria-label={ariaLabel}
          tabIndex={0}
          onPointerMove={e => setActive(nearest(e.clientX, e.currentTarget.getBoundingClientRect()))}
          onPointerLeave={() => setActive(null)}
          onBlur={() => setActive(null)}
          onKeyDown={e => {
            if (e.key === 'ArrowRight') setActive(a => Math.min(slots.length - 1, (a ?? -1) + 1));
            if (e.key === 'ArrowLeft') setActive(a => Math.max(0, (a ?? slots.length) - 1));
          }}
        >
          {/* 横の補助線(0・50・100%)。細い実線で控えめに */}
          {[0, 50, 100].map(v => (
            <g key={v}>
              <line x1={PAD.left} x2={W - PAD.right} y1={yOf(v)} y2={yOf(v)} className="stroke-slate-200 dark:stroke-slate-700" strokeWidth={1} />
              <text x={PAD.left - 6} y={yOf(v) + 3} textAnchor="end" className="fill-slate-400 text-[10px]">{v}</text>
            </g>
          ))}
          {ticks.map((t, i) => (
            <text key={i} x={xOf(t)} y={H - 8} textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'} className="fill-slate-400 text-[10px]">{fmt(t)}</text>
          ))}

          {targetDate && (
            <g>
              <line x1={xOf(targetDate)} x2={xOf(targetDate)} y1={PAD.top} y2={H - PAD.bottom} className="stroke-slate-400 dark:stroke-slate-500" strokeWidth={1} />
              <text x={xOf(targetDate) - 4} y={PAD.top + 8} textAnchor="end" className="fill-slate-500 dark:fill-slate-400 text-[10px]">{targetLabel}</text>
            </g>
          )}

          {prediction.length > 1 && (
            <path d={path(prediction)} fill="none" className="stroke-[#257de0] dark:stroke-[#338ced]" strokeWidth={2} strokeDasharray="5 4" strokeLinecap="round" strokeLinejoin="round" />
          )}
          {points.length > 1 && (
            <path d={path(points)} fill="none" className="stroke-[#257de0] dark:stroke-[#338ced]" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          )}
          {points.map((p, i) => (
            <circle key={i} cx={xOf(p.date)} cy={yOf(p.value)} r={4} className="fill-[#257de0] dark:fill-[#338ced] stroke-white dark:stroke-[#191919]" strokeWidth={2} />
          ))}

          {/* 末尾の値だけを直接書く */}
          <text x={xOf(last.date) + 7} y={yOf(last.value) + 3} className="fill-slate-700 dark:fill-slate-200 text-[10px] font-bold">
            {Math.round(last.value)}
          </text>
          {lastPred && lastPred.date !== last.date && (
            <text x={xOf(lastPred.date) + 7} y={yOf(lastPred.value) + 3} className="fill-slate-500 dark:fill-slate-400 text-[10px]">
              {Math.round(lastPred.value)}
            </text>
          )}

          {activeSlot && (
            <line x1={xOf(activeSlot.date)} x2={xOf(activeSlot.date)} y1={PAD.top} y2={H - PAD.bottom} className="stroke-slate-300 dark:stroke-slate-600" strokeWidth={1} pointerEvents="none" />
          )}
        </svg>

        {activeSlot && (
          <div
            className="absolute top-0 pointer-events-none px-2 py-1 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm text-[10px] whitespace-nowrap"
            style={{ left: `${(xOf(activeSlot.date) / W) * 100}%`, transform: xOf(activeSlot.date) > W / 2 ? 'translateX(-105%)' : 'translateX(5%)' }}
          >
            <span className="font-bold text-slate-800 dark:text-slate-100 text-xs">{Math.round(activeSlot.value)}{valueSuffix}</span>
            <span className="text-slate-500 ml-1">{activeSlot.date}{activeSlot.kind === 'prediction' ? '(予測)' : ''}</span>
            {activeSlot.label && <span className="block text-slate-500">{activeSlot.label}</span>}
          </div>
        )}
      </div>

      {prediction.length > 0 && (
        <div className="flex items-center gap-4 text-[10px] text-slate-500 mt-1">
          <span className="flex items-center gap-1"><svg width="18" height="6"><line x1="0" x2="18" y1="3" y2="3" className="stroke-[#257de0] dark:stroke-[#338ced]" strokeWidth="2" /></svg>実績</span>
          <span className="flex items-center gap-1"><svg width="18" height="6"><line x1="0" x2="18" y1="3" y2="3" className="stroke-[#257de0] dark:stroke-[#338ced]" strokeWidth="2" strokeDasharray="5 4" /></svg>予測(参考値)</span>
        </div>
      )}

      <details className="mt-1">
        <summary className="text-[10px] text-slate-400 cursor-pointer select-none">表で見る</summary>
        <table className="mt-1 text-[11px] text-slate-600 dark:text-slate-300">
          <tbody>
            {slots.map((s, i) => (
              <tr key={i}>
                <td className="pr-3 font-mono">{s.date}</td>
                <td className="pr-3 font-bold">{Math.round(s.value)}{valueSuffix}</td>
                <td className="text-slate-400">{s.kind === 'prediction' ? '予測' : s.label ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
