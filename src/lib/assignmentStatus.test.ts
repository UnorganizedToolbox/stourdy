import { describe, it, expect } from 'vitest';
import { summarizeSubmissions, type AttemptRow } from './assignmentStatus';

const at = (student_id: string, status: AttemptRow['status'], score: number | null, started_at: string, submitted_at: string | null = null): AttemptRow =>
  ({ student_id, status, score, started_at, submitted_at });

describe('summarizeSubmissions', () => {
  it('marks students without attempts as not started', () => {
    const s = summarizeSubmissions(['a', 'b'], []);
    expect(s.rows.map(r => r.state)).toEqual(['not_started', 'not_started']);
    expect(s.counts.not_started).toBe(2);
    expect(s.averageBestScore).toBeNull();
  });

  it('uses the most advanced attempt for the state and the best graded score', () => {
    const s = summarizeSubmissions(['a'], [
      at('a', 'graded', 60, '2026-12-01T00:00:00Z', '2026-12-01T00:10:00Z'),
      at('a', 'graded', 80, '2026-12-02T00:00:00Z', '2026-12-02T00:10:00Z'),
      at('a', 'in_progress', null, '2026-12-03T00:00:00Z'),
    ]);
    expect(s.rows[0]).toMatchObject({ state: 'graded', attemptCount: 3, bestScore: 80, lastActivityAt: '2026-12-02T00:10:00Z' });
  });

  it('distinguishes awaiting grading from in progress', () => {
    const s = summarizeSubmissions(['a', 'b'], [
      at('a', 'submitted', null, '2026-12-01T00:00:00Z', '2026-12-01T00:05:00Z'),
      at('b', 'in_progress', null, '2026-12-01T01:00:00Z'),
    ]);
    expect(s.rows.map(r => r.state)).toEqual(['submitted', 'in_progress']);
    expect(s.rows[1].lastActivityAt).toBe('2026-12-01T01:00:00Z');
    expect(s.counts).toEqual({ not_started: 0, in_progress: 1, submitted: 1, graded: 0 });
  });

  it('includes students who attempted but are no longer targeted', () => {
    const s = summarizeSubmissions(['a'], [at('z', 'graded', 50, '2026-12-01T00:00:00Z', '2026-12-01T00:05:00Z')]);
    expect(s.rows.map(r => r.studentId)).toEqual(['a', 'z']);
  });

  it('averages each student best score', () => {
    const s = summarizeSubmissions(['a', 'b', 'c'], [
      at('a', 'graded', 100, '2026-12-01T00:00:00Z', '2026-12-01T00:05:00Z'),
      at('a', 'graded', 40, '2026-12-01T01:00:00Z', '2026-12-01T01:05:00Z'),
      at('b', 'graded', 50, '2026-12-01T00:00:00Z', '2026-12-01T00:05:00Z'),
    ]);
    expect(s.averageBestScore).toBe(75);
  });
});
