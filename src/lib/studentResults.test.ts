import { describe, it, expect } from 'vitest';
import { assignmentTargetsStudent, summarizeAssignmentResults, templateAccuracies, overallAccuracy, type StudentAttempt } from './studentResults';

const student = { id: 's1', organization_id: 'o1', created_at: '2026-12-01T00:00:00Z' };
const base = { organization_id: null, target_organization_ids: [], target_student_ids: [], delivery_mode: 'no_deadline', due_at: null };

describe('assignmentTargetsStudent', () => {
  it('follows each target type', () => {
    expect(assignmentTargetsStudent({ ...base, target_type: 'all' }, student)).toBe(true);
    expect(assignmentTargetsStudent({ ...base, target_type: 'organization', organization_id: 'o1' }, student)).toBe(true);
    expect(assignmentTargetsStudent({ ...base, target_type: 'organization', organization_id: 'o2' }, student)).toBe(false);
    expect(assignmentTargetsStudent({ ...base, target_type: 'organizations', target_organization_ids: ['o2', 'o1'] }, student)).toBe(true);
    expect(assignmentTargetsStudent({ ...base, target_type: 'organizations', target_organization_ids: ['o2'] }, student)).toBe(false);
    expect(assignmentTargetsStudent({ ...base, target_type: 'students', target_student_ids: ['s1'] }, student)).toBe(true);
    expect(assignmentTargetsStudent({ ...base, target_type: 'students', target_student_ids: ['s2'] }, student)).toBe(false);
  });

  it('hides organization deadline assignments that closed before the student registered', () => {
    const a = { ...base, target_type: 'organization', organization_id: 'o1', delivery_mode: 'deadline' };
    expect(assignmentTargetsStudent({ ...a, due_at: '2026-11-30T00:00:00Z' }, student)).toBe(false);
    expect(assignmentTargetsStudent({ ...a, due_at: '2026-12-02T00:00:00Z' }, student)).toBe(true);
    // 個人あては締切に関係なく届く
    expect(assignmentTargetsStudent({ ...base, target_type: 'students', target_student_ids: ['s1'], delivery_mode: 'deadline', due_at: '2026-11-30T00:00:00Z' }, student)).toBe(true);
  });

  it('does not match organization targets for students without an organization', () => {
    expect(assignmentTargetsStudent({ ...base, target_type: 'organization', organization_id: null }, { ...student, organization_id: null })).toBe(false);
  });
});

const attempt = (over: Partial<StudentAttempt>): StudentAttempt => ({
  id: 'x', assignment_id: 'a1', status: 'graded', score: 50, started_at: '2026-12-01T00:00:00Z', submitted_at: '2026-12-01T00:10:00Z',
  questions: [{ templateId: 't1' }], sub_results: [[{ points: 10, earnedPoints: 5, correct: false }]], ...over,
});

describe('summarizeAssignmentResults', () => {
  it('picks best score, attempt count and the latest submitted attempt', () => {
    const rows = summarizeAssignmentResults(['a1', 'a2'], [
      attempt({ id: 'p1', score: 40, submitted_at: '2026-12-01T00:10:00Z' }),
      attempt({ id: 'p2', score: 90, submitted_at: '2026-12-03T00:10:00Z' }),
      attempt({ id: 'p3', status: 'in_progress', score: null, submitted_at: null, started_at: '2026-12-04T00:00:00Z' }),
    ]);
    expect(rows[0]).toMatchObject({ assignmentId: 'a1', state: 'graded', attemptCount: 3, bestScore: 90, latestAttemptId: 'p2' });
    expect(rows[1]).toMatchObject({ assignmentId: 'a2', state: 'not_started', attemptCount: 0, bestScore: null, latestAttemptId: null });
  });

  it('falls back to the in-progress attempt when nothing is submitted', () => {
    const rows = summarizeAssignmentResults(['a1'], [attempt({ id: 'p9', status: 'in_progress', score: null, submitted_at: null })]);
    expect(rows[0]).toMatchObject({ state: 'in_progress', latestAttemptId: 'p9' });
  });
});

describe('templateAccuracies / overallAccuracy', () => {
  const attempts = [
    attempt({ questions: [{ templateId: 't1' }, { templateId: 't2' }], sub_results: [
      [{ points: 10, earnedPoints: 10, correct: true }],
      [{ points: 5, earnedPoints: 0, correct: false }, { points: 5, earnedPoints: 5, correct: true }],
    ] }),
    attempt({ questions: [{ templateId: 't1' }], sub_results: [[{ points: 10, earnedPoints: 0, correct: false }]] }),
    attempt({ status: 'submitted', sub_results: [[{ points: 10, earnedPoints: 10, correct: true }]] }), // 採点前は数えない
  ];

  it('aggregates earned / points per template, lowest first', () => {
    const t = templateAccuracies(attempts);
    expect(t.map(x => x.templateId)).toEqual(['t1', 't2']);
    expect(t[0]).toMatchObject({ earned: 10, points: 20, accuracy: 50, attempts: 2 });
    expect(t[1]).toMatchObject({ earned: 5, points: 10, accuracy: 50, attempts: 1 });
  });

  it('computes overall accuracy over graded attempts only', () => {
    expect(overallAccuracy(attempts)).toBeCloseTo((10 + 5 + 0) / (10 + 10 + 10) * 100);
    expect(overallAccuracy([])).toBeNull();
  });
});
