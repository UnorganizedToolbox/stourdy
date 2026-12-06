import { describe, it, expect } from 'vitest';
import { buildWeeklySummary, ruleBasedBody, previousWeekStart, jstMidnightISO, type WeeklyInputs } from './summary';
import { validateReportBody } from './validate';

// 2026-11-30(月)〜12-06(日)の週
const WEEK = '2026-11-30';
const at = (date: string, hour = 12) => Date.parse(`${date}T${String(hour).padStart(2, '0')}:00:00+09:00`);
const work = (date: string, min = 25, subject = '数学') => ({ completedAt: at(date), durationMinutes: min, subject });

const base = (over: Partial<WeeklyInputs> = {}): WeeklyInputs => ({
  weekStart: WEEK,
  thisWeekWork: [],
  prevWeekWork: [],
  thisWeekAttempts: [],
  prevWeekAttempts: [],
  templateTitles: {},
  exams: [],
  dueThisWeek: 0,
  missedThisWeek: 0,
  goals: { accuracy: null, weeklyMinutes: null, targetTitle: null, targetDate: null },
  kyotsu: null,
  ...over,
});

describe('previousWeekStart / jstMidnightISO', () => {
  it('returns the Monday of the previous week in JST', () => {
    // 2026-12-07(月) 05:00 JST = 2026-12-06 20:00 UTC
    expect(previousWeekStart(new Date('2026-12-06T20:00:00Z'))).toBe('2026-11-30');
    // 日曜の夜(JST)でも、その週ではなく前の週
    expect(previousWeekStart(new Date('2026-12-06T14:00:00Z'))).toBe('2026-11-23');
  });
  it('converts a JST date to its UTC midnight', () => {
    expect(jstMidnightISO('2026-11-30')).toBe('2026-11-29T15:00:00.000Z');
  });
});

describe('buildWeeklySummary', () => {
  it('reports no study and suggests starting with one session', () => {
    const s = buildWeeklySummary(base());
    expect(s.week).toEqual({ start: '2026-11-30', end: '2026-12-06' });
    expect(s.findings.map(f => f.key)).toContain('study_none');
    expect(s.advice.map(a => a.key)).toEqual(['start_one']);
  });

  it('counts minutes, sessions and days and compares with the previous week', () => {
    const s = buildWeeklySummary(base({
      thisWeekWork: [work('2026-11-30'), work('2026-11-30'), work('2026-12-01'), work('2026-12-02'), work('2026-12-03'), work('2026-12-05')],
      prevWeekWork: [work('2026-11-24', 50)],
    }));
    expect(s.study).toMatchObject({ minutes: 150, sessions: 6, days: 5, prevMinutes: 50 });
    const keys = s.findings.map(f => f.key);
    expect(keys).toContain('study_up');
    expect(keys).toContain('habit_good');
    expect(s.advice.map(a => a.key)).toEqual(['keep_going']);
  });

  it('turns a missed minutes goal into a number of extra sessions', () => {
    const s = buildWeeklySummary(base({
      thisWeekWork: [work('2026-12-01', 30)],
      goals: { accuracy: null, weeklyMinutes: 120, targetTitle: null, targetDate: null },
    }));
    expect(s.findings.find(f => f.key === 'goal_minutes_gap')?.text).toContain('90分');
    // 90 / 25 = 3.6 → 4回
    expect(s.advice.find(a => a.key === 'add_sessions')?.text).toContain('あと4回');
  });

  it('computes accuracy from sub-results and lists weak templates', () => {
    const attempt = (submittedAt: string, rows: [number, number][][], ids: string[]) => ({
      submittedAt, score: null,
      questions: ids.map(templateId => ({ templateId })),
      subResults: rows.map(q => q.map(([points, earnedPoints]) => ({ points, earnedPoints }))),
    });
    const s = buildWeeklySummary(base({
      thisWeekAttempts: [attempt('2026-12-01T03:00:00Z', [[[10, 10]], [[10, 2]]], ['a', 'b'])],
      prevWeekAttempts: [attempt('2026-11-25T03:00:00Z', [[[10, 3]]], ['a'])],
      templateTitles: { a: '指数法則', b: '対数方程式' },
      goals: { accuracy: 70, weeklyMinutes: null, targetTitle: null, targetDate: null },
    }));
    expect(s.assignments.accuracy).toBe(60);
    expect(s.assignments.prevAccuracy).toBe(30);
    expect(s.assignments.weakTemplates).toEqual([{ title: '対数方程式', accuracy: 20, attempts: 1 }]);
    const keys = s.findings.map(f => f.key);
    expect(keys).toEqual(expect.arrayContaining(['accuracy', 'accuracy_up', 'goal_accuracy_gap', 'weak_templates']));
    expect(s.advice[0].key).toBe('review_weak');
  });

  it('reports exam records of the last weeks with the change from the previous one', () => {
    const s = buildWeeklySummary(base({
      exams: [
        { category: 'regular', subject: '数学', score: 50, maxScore: 100, takenOn: '2026-10-01' },
        { category: 'regular', subject: '数学', score: 72, maxScore: 100, takenOn: '2026-12-02' },
        { category: 'mock', subject: '英語', score: 90, maxScore: 200, takenOn: '2026-12-10' }, // 週の後は含めない
      ],
    }));
    expect(s.exams).toEqual([{ category: '定期試験', subject: '数学', percent: 72, change: 22, takenOn: '2026-12-02' }]);
  });

  it('flags missed deadlines', () => {
    const s = buildWeeklySummary(base({ dueThisWeek: 3, missedThisWeek: 1 }));
    expect(s.findings.find(f => f.key === 'missed_deadline')?.text).toContain('3件のうち、1件');
    expect(s.advice.map(a => a.key)).toContain('submit_missed');
  });

  it('keeps at most three pieces of advice', () => {
    const s = buildWeeklySummary(base({
      thisWeekWork: [work('2026-12-01', 25)],
      goals: { accuracy: null, weeklyMinutes: 300, targetTitle: null, targetDate: null },
      dueThisWeek: 1, missedThisWeek: 1,
      thisWeekAttempts: [{ submittedAt: '2026-12-01T03:00:00Z', score: null, questions: [{ templateId: 'x' }], subResults: [[{ points: 10, earnedPoints: 0 }]] }],
    }));
    expect(s.advice.length).toBe(3);
  });
});

describe('ruleBasedBody / validateReportBody', () => {
  const summary = buildWeeklySummary(base({
    thisWeekWork: [work('2026-12-01', 30)],
    goals: { accuracy: null, weeklyMinutes: 120, targetTitle: '共通テスト(数学)', targetDate: '2027-01-17' },
  }));

  it('accepts the rule-based body', () => {
    expect(validateReportBody(ruleBasedBody(summary), summary)).toEqual([]);
  });

  it('rejects unknown evidence keys, invented numbers and banned phrases', () => {
    const errors = validateReportBody({
      headline: '必ず伸びます',
      paragraphs: [{ text: 'この週は合計45分でした。', evidence: ['made_up'] }],
      advice: [{ text: '頑張りましょう', evidence: ['add_sessions'] }],
    }, summary);
    expect(errors.some(e => e.includes('必ず'))).toBe(true);
    expect(errors.some(e => e.includes('made_up'))).toBe(true);
    expect(errors.some(e => e.includes('45'))).toBe(true);
  });

  it('allows numbers that appear in the summary, including dates', () => {
    const errors = validateReportBody({
      headline: '目標まであと90分',
      paragraphs: [{ text: '合計30分でした。共通テスト(数学)まで、2026年12月7日からあと41日です。', evidence: ['study_total', 'target_days'] }],
      advice: [{ text: '1回25分をあと4回増やしましょう。', evidence: ['add_sessions'] }],
    }, summary);
    expect(errors).toEqual([]);
  });

  it('requires advice to come from the summary advice', () => {
    const errors = validateReportBody({
      headline: 'まとめ',
      paragraphs: [{ text: '合計30分でした。', evidence: ['study_total'] }],
      advice: [{ text: '早く寝ましょう。', evidence: ['study_total'] }],
    }, summary);
    expect(errors).toContain('advice が集計の助言のどれにも基づいていません');
  });
});
