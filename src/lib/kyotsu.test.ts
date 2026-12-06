import { describe, it, expect } from 'vitest';
import { fitGrowth, predictionSeries, sampleStdDev, dailyAverages } from './kyotsu';

describe('fitGrowth', () => {
  it('returns null with fewer than two distinct days', () => {
    expect(fitGrowth([])).toBeNull();
    expect(fitGrowth([{ date: '2026-10-01', score: 50 }])).toBeNull();
    expect(fitGrowth([{ date: '2026-10-01', score: 50 }, { date: '2026-10-01', score: 70 }])).toBeNull();
  });

  it('uses a straight line through two days', () => {
    const fit = fitGrowth([{ date: '2026-10-01', score: 40 }, { date: '2026-10-11', score: 50 }])!;
    expect(fit.kind).toBe('linear');
    expect(fit.predict('2026-10-21')).toBeCloseTo(60, 6);
  });

  it('recovers an exact parabola from three or more days', () => {
    // y = 30 + 2d - 0.05d^2 (d = 2026-10-01 からの日数)
    const f = (d: number) => 30 + 2 * d - 0.05 * d * d;
    const date = (d: number) => new Date(Date.UTC(2026, 9, 1 + d)).toISOString().slice(0, 10);
    const fit = fitGrowth([0, 5, 10, 20].map(d => ({ date: date(d), score: f(d) })))!;
    expect(fit.kind).toBe('quadratic');
    expect(fit.predict(date(15))).toBeCloseTo(f(15), 6);
  });

  it('averages same-day records before fitting', () => {
    const fit = fitGrowth([
      { date: '2026-10-01', score: 30 }, { date: '2026-10-01', score: 50 },
      { date: '2026-10-11', score: 60 },
    ])!;
    expect(fit.kind).toBe('linear');
    expect(fit.predict('2026-10-01')).toBeCloseTo(40, 6);
  });

  it('clamps extrapolation to 0..100', () => {
    const fit = fitGrowth([{ date: '2026-10-01', score: 50 }, { date: '2026-10-02', score: 90 }])!;
    expect(fit.predict('2026-12-01')).toBe(100);
    expect(fit.predict('2026-08-01')).toBe(0);
  });
});

describe('predictionSeries', () => {
  const pts = [{ date: '2026-10-01', score: 40 }, { date: '2026-10-11', score: 50 }];
  it('runs from the last record to the target date', () => {
    const s = predictionSeries(pts, fitGrowth(pts)!, '2026-10-31', 2);
    expect(s.map(p => p.date)).toEqual(['2026-10-11', '2026-10-21', '2026-10-31']);
    expect(s[2].score).toBeCloseTo(70, 6);
  });
  it('is empty when the target date has passed', () => {
    expect(predictionSeries(pts, fitGrowth(pts)!, '2026-10-05')).toEqual([]);
  });
});

describe('sampleStdDev / dailyAverages', () => {
  it('computes the sample standard deviation', () => {
    expect(sampleStdDev([1])).toBeNull();
    expect(sampleStdDev([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2.138, 3);
  });
  it('merges same-day points in date order', () => {
    expect(dailyAverages([
      { date: '2026-10-02', score: 10 }, { date: '2026-10-01', score: 20 }, { date: '2026-10-02', score: 30 },
    ])).toEqual([{ date: '2026-10-01', score: 20 }, { date: '2026-10-02', score: 20 }]);
  });
});
