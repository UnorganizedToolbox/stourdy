import { describe, it, expect } from 'vitest';
import { isWithinActiveWindow } from './achievements';

// 4月1日だけの期間
const aprilFool = { startMonth: 4, startDay: 1, endMonth: 4, endDay: 1 };

describe('isWithinActiveWindow', () => {
  it('日本時間の月日で判定する(UTC では前日の夜でも、日本時間で4月1日なら期間内)', () => {
    // 2027-03-31T15:00:00Z = 2027-04-01 00:00 JST
    expect(isWithinActiveWindow(aprilFool, new Date('2027-03-31T15:00:00Z'))).toBe(true);
    // 2027-03-31T14:59:59Z = 2027-03-31 23:59:59 JST
    expect(isWithinActiveWindow(aprilFool, new Date('2027-03-31T14:59:59Z'))).toBe(false);
  });

  it('日本時間で4月2日になったら期間外', () => {
    // 2027-04-01T15:00:00Z = 2027-04-02 00:00 JST
    expect(isWithinActiveWindow(aprilFool, new Date('2027-04-01T15:00:00Z'))).toBe(false);
  });

  it('複数の月にまたがる期間の端も含む', () => {
    const summer = { startMonth: 7, startDay: 20, endMonth: 8, endDay: 31 };
    expect(isWithinActiveWindow(summer, new Date('2027-07-20T00:00:00+09:00'))).toBe(true);
    expect(isWithinActiveWindow(summer, new Date('2027-08-31T23:59:00+09:00'))).toBe(true);
    expect(isWithinActiveWindow(summer, new Date('2027-09-01T00:00:00+09:00'))).toBe(false);
    expect(isWithinActiveWindow(summer, new Date('2027-07-19T23:59:00+09:00'))).toBe(false);
  });
});
