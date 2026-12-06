import { describe, it, expect } from 'vitest';
import { validateExamRecordInput, subjectTrends, percentOf, type ExamRecord, type ExamRecordInput } from './examRecords';

const input = (over: Partial<ExamRecordInput> = {}): ExamRecordInput => ({
  title: '2学期中間', category: 'regular', subject: '数学', score: 70, maxScore: 100, averageScore: 60, takenOn: '2026-10-10', note: '', ...over,
});

describe('validateExamRecordInput', () => {
  it('accepts a normal record', () => {
    expect(validateExamRecordInput(input())).toBeNull();
    expect(validateExamRecordInput(input({ averageScore: null }))).toBeNull();
  });

  it('rejects inconsistent numbers and missing fields', () => {
    expect(validateExamRecordInput(input({ score: 120 }))).toMatch('満点を超え');
    expect(validateExamRecordInput(input({ maxScore: 0 }))).toMatch('満点');
    expect(validateExamRecordInput(input({ score: -1 }))).toMatch('点数');
    expect(validateExamRecordInput(input({ averageScore: 101 }))).toMatch('平均点');
    expect(validateExamRecordInput(input({ title: ' ' }))).toMatch('テスト名');
    expect(validateExamRecordInput(input({ subject: '' }))).toMatch('科目');
    expect(validateExamRecordInput(input({ takenOn: '2026/10/10' }))).toMatch('受けた日');
    expect(validateExamRecordInput(input({ category: 'x' as never }))).toMatch('種類');
    expect(validateExamRecordInput(input({ score: Number.NaN }))).toMatch('点数');
  });
});

const rec = (over: Partial<ExamRecord>): ExamRecord => ({
  id: 'r', student_id: 's', title: 't', category: 'regular', subject: '数学', score: 50, max_score: 100, average_score: null, taken_on: '2026-01-01', note: null, ...over,
});

describe('subjectTrends', () => {
  it('orders points by date and computes the change from the previous record', () => {
    const t = subjectTrends([
      rec({ taken_on: '2026-07-01', score: 80 }),
      rec({ taken_on: '2026-05-01', score: 30, max_score: 50 }),
      rec({ subject: '英語', taken_on: '2026-06-01', score: 40 }),
    ]);
    expect(t[0].subject).toBe('数学');
    expect(t[0].points.map(p => p.percent)).toEqual([60, 80]);
    expect(t[0].change).toBe(20);
    expect(t[1]).toMatchObject({ subject: '英語', latestPercent: 40, change: null });
  });

  it('percentOf scales by the max score', () => {
    expect(percentOf({ score: 30, max_score: 50 })).toBe(60);
  });
});
