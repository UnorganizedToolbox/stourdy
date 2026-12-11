import { describe, it, expect } from 'vitest';
import { buildWeeklySummary, ruleBasedBody, previousWeekStart, jstMidnightISO, type WeeklyInputs } from './summary';
import { validateRewrite, assembleBody, type Rewrite } from './validate';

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

describe('validateRewrite / assembleBody', () => {
  // 学習30分(目標120分に足りない)、前の週100分から減少、締切の課題を1件出していない、目標日あり
  const summary = buildWeeklySummary(base({
    thisWeekWork: [work('2026-12-01', 30)],
    prevWeekWork: [work('2026-11-24', 50), work('2026-11-25', 50)],
    dueThisWeek: 2, missedThisWeek: 1,
    goals: { accuracy: null, weeklyMinutes: 120, targetTitle: '共通テスト(数学)', targetDate: '2027-01-17' },
  }));
  // 元の文をそのまま使った言い換え(必ず通るはずのもの)
  const identity = (): Rewrite => ({
    items: [...summary.findings, ...summary.advice].map(x => ({ key: x.key, text: x.text })),
  });
  const replace = (key: string, text: string): Rewrite => ({
    items: identity().items.map(i => (i.key === key ? { key, text } : i)),
  });

  it('has the findings this test relies on', () => {
    const keys = summary.findings.map(f => f.key);
    expect(keys).toEqual(expect.arrayContaining(['study_down', 'goal_minutes_gap', 'missed_deadline', 'target_days']));
  });

  it('accepts the original sentences and a faithful paraphrase', () => {
    expect(validateRewrite(identity(), summary)).toEqual([]);
    expect(validateRewrite(replace('study_down', '学習時間は前の週の100分から70分減っています。'), summary)).toEqual([]);
  });

  it('rejects a rewrite that drops a concern', () => {
    const r: Rewrite = { items: identity().items.filter(i => i.key !== 'missed_deadline') };
    expect(validateRewrite(r, summary)).toContain('missed_deadline: 言い換えがありません');
  });

  it('rejects unknown and duplicated keys', () => {
    const r = identity();
    r.items.push({ key: 'made_up', text: '新しい話題です。' }, { key: 'study_total', text: 'もう一度言います。' });
    const errors = validateRewrite(r, summary);
    expect(errors.some(e => e.includes('made_up'))).toBe(true);
    expect(errors).toContain('study_total: 2回以上出ています');
  });

  it('rejects numbers that are not in the sentence being rewritten, including small and full-width ones', () => {
    // 30 は集計にある数だが、締切の文の数ではない
    expect(validateRewrite(replace('missed_deadline', '課題30件のうち1件が未提出でした。'), summary).some(e => e.includes('元の文にない数 30'))).toBe(true);
    expect(validateRewrite(replace('missed_deadline', '課題2件のうち3件が未提出でした。'), summary).some(e => e.includes('元の文にない数 3'))).toBe(true);
    expect(validateRewrite(replace('missed_deadline', '課題２件のうち３件が未提出でした。'), summary).some(e => e.includes('元の文にない数 3'))).toBe(true);
  });

  it('rejects numbers written in kanji', () => {
    expect(validateRewrite(replace('missed_deadline', '課題2件のうち三件が未提出でした。'), summary).some(e => e.includes('算用数字'))).toBe(true);
  });

  it('rejects a rewrite that reverses the direction, even with the right key', () => {
    expect(validateRewrite(replace('study_down', '前の週(100分)より70分増えました。'), summary).some(e => e.includes('向きが逆'))).toBe(true);
    expect(validateRewrite(replace('goal_minutes_gap', '週の自習時間の目標(120分)を達成しました。'), summary).some(e => e.includes('向きが逆'))).toBe(true);
    expect(validateRewrite(replace('missed_deadline', '締切があった課題2件は、すべて提出できました。'), summary).some(e => e.includes('向きが逆'))).toBe(true);
  });

  it('rejects banned phrases and rewrites that grow far beyond the original', () => {
    expect(validateRewrite(replace('target_days', '共通テスト(数学)まであと41日です。必ず間に合います。'), summary).some(e => e.includes('必ず'))).toBe(true);
    const long = '共通テスト(数学)まであと41日です。' + 'ここからは計画的に学習を進めていきましょう。'.repeat(3);
    expect(validateRewrite(replace('target_days', long), summary).some(e => e.includes('文字を超えています'))).toBe(true);
  });

  it('assembles the body in summary order with a rule-based headline', () => {
    const body = assembleBody(replace('study_down', '前の週より70分減りました。'), summary);
    expect(body.headline).toBe(ruleBasedBody(summary).headline);
    expect(body.paragraphs.map(p => p.evidence[0])).toEqual(summary.findings.map(f => f.key));
    expect(body.advice.map(a => a.evidence[0])).toEqual(summary.advice.map(a => a.key));
    expect(body.paragraphs.find(p => p.evidence[0] === 'study_down')?.text).toBe('前の週より70分減りました。');
  });
});
