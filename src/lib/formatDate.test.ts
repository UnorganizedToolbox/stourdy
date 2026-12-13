import { describe, it, expect } from 'vitest';
import { formatJstDate, formatJstTime, formatJstDateTime, startOfJstDayISO, jstDateStr, weekStartOf, daysBetween, jstDatetimeLocalValue, jstDatetimeLocalToISO } from './formatDate';

// 2026-10-11、/timerと/adminで再現したReactハイドレーションエラー(#418)への対応。
// サーバー側のデフォルトロケール(実行環境依存)とブラウザのデフォルトロケールの不一致を
// 避けるため、常にja-JP/Asia/Tokyoを明示する。ここではその固定された出力を検証する
// (実行環境のロケール設定に左右されず、どのマシンで実行しても同じ結果になることが重要)。

describe('formatJstDate', () => {
  it('formats as ja-JP date (YYYY/M/D) regardless of the input timezone', () => {
    // 2026-01-01T15:00:00Z = 2026-01-02 00:00 JST
    expect(formatJstDate('2026-01-01T15:00:00Z')).toBe('2026/1/2');
  });

  it('accepts a Date object and a timestamp number, not just an ISO string', () => {
    const iso = '2026-10-11T18:00:00Z'; // 2026-10-12 03:00 JST(UTC では前日)
    expect(formatJstDate(new Date(iso))).toBe('2026/10/12');
    expect(formatJstDate(new Date(iso).getTime())).toBe('2026/10/12');
  });
});

describe('formatJstTime', () => {
  it('formats as ja-JP time in JST, converting from UTC correctly', () => {
    // 2026-10-11T03:00:00Z = 2026-10-11 12:00:00 JST
    expect(formatJstTime('2026-10-11T03:00:00Z')).toBe('12:00:00');
  });
});

describe('formatJstDateTime', () => {
  it('combines the JST date and time in one ja-JP formatted string', () => {
    const result = formatJstDateTime('2026-10-11T03:00:00Z');
    expect(result).toContain('2026/10/11');
    expect(result).toContain('12:00:00');
  });
});

describe('startOfJstDayISO', () => {
  it('日本時間の朝9時前(UTCでは前日)でも、日本時間の当日0時を返す', () => {
    expect(startOfJstDayISO(new Date('2026-11-28T08:59:00+09:00'))).toBe('2026-11-27T15:00:00.000Z');
  });
  it('日本時間の9時以降も同じ日の0時を返す', () => {
    expect(startOfJstDayISO(new Date('2026-11-28T23:59:59+09:00'))).toBe('2026-11-27T15:00:00.000Z');
  });
  it('日本時間の0時ちょうどはその日の0時', () => {
    expect(startOfJstDayISO(new Date('2026-11-28T00:00:00+09:00'))).toBe('2026-11-27T15:00:00.000Z');
  });
  it('UTC で書いた時刻でも日本時間の日付で区切る(サーバーは UTC で動く)', () => {
    // 2026-11-27T14:59:59Z = 2026-11-27 23:59:59 JST、2026-11-27T15:00:00Z = 2026-11-28 00:00 JST
    expect(startOfJstDayISO(new Date('2026-11-27T14:59:59Z'))).toBe('2026-11-26T15:00:00.000Z');
    expect(startOfJstDayISO(new Date('2026-11-27T15:00:00Z'))).toBe('2026-11-27T15:00:00.000Z');
  });
});

describe('jstDateStr', () => {
  it('returns the JST calendar date, not the UTC one, in the early morning', () => {
    // 2026-12-10T23:30:00Z = 2026-12-11 08:30 JST
    expect(jstDateStr('2026-12-10T23:30:00Z')).toBe('2026-12-11');
    // 2026-12-11T14:59:59Z = 2026-12-11 23:59:59 JST
    expect(jstDateStr('2026-12-11T14:59:59Z')).toBe('2026-12-11');
    expect(jstDateStr('2026-12-11T15:00:00Z')).toBe('2026-12-12');
  });
});

describe('weekStartOf', () => {
  it('returns the Monday of the week (weeks start on Monday)', () => {
    expect(weekStartOf('2026-12-07')).toBe('2026-12-07'); // 月曜
    expect(weekStartOf('2026-12-11')).toBe('2026-12-07'); // 金曜
    expect(weekStartOf('2026-12-13')).toBe('2026-12-07'); // 日曜は前の月曜から
    expect(weekStartOf('2027-01-01')).toBe('2026-12-28'); // 年をまたぐ
  });
});

describe('daysBetween', () => {
  it('counts calendar days', () => {
    expect(daysBetween('2026-12-11', '2026-12-11')).toBe(0);
    expect(daysBetween('2026-12-11', '2026-12-12')).toBe(1);
    expect(daysBetween('2026-12-11', '2027-01-17')).toBe(37);
    expect(daysBetween('2026-12-12', '2026-12-11')).toBe(-1);
  });
});

describe('jstDatetimeLocalValue', () => {
  it('formats the instant as JST for a datetime-local input', () => {
    // 2026-12-11T14:59:00Z = 2026-12-11 23:59 JST
    expect(jstDatetimeLocalValue('2026-12-11T14:59:00Z')).toBe('2026-12-11T23:59');
    expect(jstDatetimeLocalValue('2026-12-11T15:00:00.000Z')).toBe('2026-12-12T00:00');
  });
});

describe('jstDatetimeLocalToISO', () => {
  it('reads the input value as JST and round-trips with jstDatetimeLocalValue', () => {
    expect(jstDatetimeLocalToISO('2026-12-11T23:59')).toBe('2026-12-11T14:59:00.000Z');
    expect(jstDatetimeLocalValue(jstDatetimeLocalToISO('2027-01-17T09:30'))).toBe('2027-01-17T09:30');
  });
});
