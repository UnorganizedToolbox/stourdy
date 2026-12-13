import { describe, it, expect } from 'vitest';
import {
  computeDeadlineExp,
  computeNoDeadlineExp,
  computePermanentExp,
  computeStreakDays,
  toJstDateStr,
  DEFAULT_EXP_RATES,
} from './expReward';

describe('computeDeadlineExp', () => {
  // 2026-09-26のCBT締切倍率是正: 素点そのものではなく自己ベストとの上昇分(%)を元にする
  it('scales base EXP by the improvement over the previous best, not the raw score', () => {
    expect(computeDeadlineExp(80, 70, 1.0, 100)).toBeCloseTo(10); // 70→80: 10%上昇 → 10%のEXP
    expect(computeDeadlineExp(100, 0, 1.0, 20)).toBeCloseTo(20);
  });

  it('applies the late-submission multiplier only to the improvement-based EXP', () => {
    // 70→80: 本来10%のEXPが、遅延時(x0.8)は8%になる(CLAUDE.local.mdの例と一致)
    expect(computeDeadlineExp(80, 70, 0.8, 100)).toBeCloseTo(8);
  });

  it('never returns negative EXP when the score regresses, regardless of multiplier', () => {
    expect(computeDeadlineExp(60, 80, 1.0, 20)).toBe(0);
    expect(computeDeadlineExp(60, 80, 0.8, 20)).toBe(0);
  });

  it('gives zero EXP when there is no improvement over the previous best', () => {
    expect(computeDeadlineExp(70, 70, 1.0, 20)).toBe(0);
  });
});

describe('computeNoDeadlineExp', () => {
  // 実装イメージ文書(v4) 8.1.2節の例をそのまま検証する
  it('matches the documented 5-attempt example sequence', () => {
    let best = 0;
    const scores = [50, 49, 51, 62, 50];
    const expected = [50, 0, 1, 11, 0];
    for (let i = 0; i < scores.length; i++) {
      const exp = computeNoDeadlineExp(scores[i], best, 100);
      expect(exp).toBe(expected[i]);
      best = Math.max(best, scores[i]);
    }
  });

  it('never returns a negative value when the score regresses', () => {
    expect(computeNoDeadlineExp(30, 80, 20)).toBe(0);
  });
});

describe('computePermanentExp', () => {
  // 既定値: 基礎5、1日あたり0.5、上限10日。期待値は式を写さず具体的な値で書く
  it('連続3日なら 6.5', () => {
    expect(computePermanentExp(3, DEFAULT_EXP_RATES)).toBe(6.5);
  });

  it('上限(10日)を超えても 10 のまま', () => {
    expect(computePermanentExp(10, DEFAULT_EXP_RATES)).toBe(10);
    expect(computePermanentExp(11, DEFAULT_EXP_RATES)).toBe(10);
    expect(computePermanentExp(100, DEFAULT_EXP_RATES)).toBe(10);
  });

  it('1日目も連続1日分のボーナスが付き 5.5(保存の前に grantExp で整数に丸める)', () => {
    expect(computePermanentExp(1, DEFAULT_EXP_RATES)).toBe(5.5);
  });
});

describe('toJstDateStr', () => {
  it('converts a UTC instant just before JST midnight to the previous day', () => {
    // 2026-09-15 14:59 UTC = 2026-09-15 23:59 JST
    expect(toJstDateStr('2026-09-15T14:59:00Z')).toBe('2026-09-15');
    // 2026-09-15 15:00 UTC = 2026-09-16 00:00 JST
    expect(toJstDateStr('2026-09-15T15:00:00Z')).toBe('2026-09-16');
  });
});

describe('computeStreakDays', () => {
  it('returns 1 when there is no prior history', () => {
    expect(computeStreakDays([], '2026-09-16')).toBe(1);
  });

  it('counts back consecutive days ending yesterday', () => {
    const past = ['2026-09-15', '2026-09-14', '2026-09-13'];
    expect(computeStreakDays(past, '2026-09-16')).toBe(4);
  });

  it('stops counting at the first gap', () => {
    const past = ['2026-09-15', '2026-09-13']; // 09-14が欠けている
    expect(computeStreakDays(past, '2026-09-16')).toBe(2);
  });

  it('ignores a two-day-old date if yesterday is missing', () => {
    const past = ['2026-09-14'];
    expect(computeStreakDays(past, '2026-09-16')).toBe(1);
  });
});
