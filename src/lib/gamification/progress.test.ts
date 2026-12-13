import { describe, it, expect } from 'vitest';
import { achievementProgress, infiniteTiers, unlockedTierCount, type AchievementStats } from './progress';

const stats: AchievementStats = {
  totalStudyMinutes: 150,
  loginStreakDays: 4,
  totalPomodoros: 23,
  dailyPomodoros: 2,
  weeklyPomodoros: 9,
};

describe('achievementProgress', () => {
  it('実績ごとに決まった数を返す', () => {
    expect(achievementProgress('TOTAL_STUDY_INFINITE', stats)).toBe(2.5);
    expect(achievementProgress('LOGIN_STREAK_7', stats)).toBe(4);
    expect(achievementProgress('LOGIN_STREAK_INFINITE', stats)).toBe(4);
    expect(achievementProgress('TOTAL_TASKS_INFINITE', stats)).toBe(23);
    expect(achievementProgress('DAILY_1_POMO', stats)).toBe(2);
    expect(achievementProgress('WEEKLY_7_POMO', stats)).toBe(9);
  });

  it('数える仕組みのない実績は0', () => {
    expect(achievementProgress('WEEKLY_DAILY_5_DAYS', stats)).toBe(0);
    expect(achievementProgress('UNKNOWN', stats)).toBe(0);
  });
});

describe('infiniteTiers', () => {
  it('段階の数と次の目標', () => {
    expect(infiniteTiers({ infiniteStep: 10, maxProgress: 10 }, 23)).toEqual({ completedTiers: 2, nextTarget: 30 });
    expect(infiniteTiers({ infiniteStep: 10, maxProgress: 10 }, 0)).toEqual({ completedTiers: 0, nextTarget: 10 });
  });

  it('ちょうど区切りの値はその段階を達成済みとする', () => {
    expect(infiniteTiers({ infiniteStep: 10, maxProgress: 10 }, 20)).toEqual({ completedTiers: 2, nextTarget: 30 });
  });

  it('段階の幅がなければ maxProgress を使う', () => {
    expect(infiniteTiers({ infiniteStep: undefined, maxProgress: 5 }, 12)).toEqual({ completedTiers: 2, nextTarget: 15 });
  });
});

describe('unlockedTierCount', () => {
  it('その実績の段階だけを数える', () => {
    const ids = ['TOTAL_TASKS_INFINITE_tier_1', 'TOTAL_TASKS_INFINITE_tier_2', 'TOTAL_STUDY_INFINITE_tier_1', 'LOGIN_STREAK_7'];
    expect(unlockedTierCount('TOTAL_TASKS_INFINITE', ids)).toBe(2);
    expect(unlockedTierCount('TOTAL_STUDY_INFINITE', ids)).toBe(1);
    expect(unlockedTierCount('LOGIN_STREAK_INFINITE', ids)).toBe(0);
  });
});
