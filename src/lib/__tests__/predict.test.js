import { describe, it, expect } from 'vitest';
import {
  gradeFromPercent, nextBandUp, projectWithMastery, gradeDial, predictGrades,
} from '../predict.js';

const SUBJECT = { id: 's1', name: 'Biology', level: 'A-level' };

/** `n` topics for the subject, all sitting at the given recall (1..5). */
const topics = (n, perfAvg, reps = 3) =>
  Array.from({ length: n }, (_, i) => ({
    id: `t${i}`, subjectId: 's1', name: `Topic ${i}`, perfAvg, reps,
  }));

describe('gradeFromPercent', () => {
  it('maps to the approximate CCEA bands and clamps out-of-range input', () => {
    expect(gradeFromPercent('A-level', 95)).toBe('A*');
    expect(gradeFromPercent('A-level', 75)).toBe('B');
    expect(gradeFromPercent('A-level', 5)).toBe('U');
    expect(gradeFromPercent('A-level', 300)).toBe('A*');
    expect(gradeFromPercent('A-level', -20)).toBe('U');
  });
});

describe('nextBandUp', () => {
  it('finds the next rung, not the current one', () => {
    expect(nextBandUp('A-level', 72)).toEqual({ grade: 'A', min: 80 });
    expect(nextBandUp('A-level', 0)).toEqual({ grade: 'E', min: 40 });
  });

  it('returns null at the top of the table', () => {
    expect(nextBandUp('A-level', 96)).toBe(null);
  });

  it('uses the GCSE table for a GCSE subject', () => {
    expect(nextBandUp('GCSE', 71).grade).toBe('8');
  });
});

describe('projectWithMastery', () => {
  it('raises the score when the chosen topics are mastered', () => {
    const ts = topics(6, 2);
    const out = projectWithMastery({ subject: SUBJECT, topics: ts, attempts: [], focusIds: ['t0', 't1', 't2'] });
    expect(out.gain).toBeGreaterThan(0);
    expect(out.projected.score).toBeGreaterThan(out.current.score);
  });

  it('changes nothing when no topics are chosen', () => {
    const ts = topics(6, 3);
    const out = projectWithMastery({ subject: SUBJECT, topics: ts, attempts: [], focusIds: [] });
    expect(out.gain).toBe(0);
  });

  it('returns null for a subject with no evidence at all', () => {
    const ts = topics(3, 3, 0); // never studied
    expect(projectWithMastery({ subject: SUBJECT, topics: ts, attempts: [] })).toBe(null);
  });
});

describe('gradeDial', () => {
  it('names the shortest route to the next grade', () => {
    const ts = topics(8, 3);
    const dial = gradeDial({ subject: SUBJECT, topics: ts, attempts: [], candidates: ts });
    expect(dial.reachable).toBe(true);
    expect(dial.route.length).toBeGreaterThan(0);
    // Shortest means it stopped as soon as the grade moved.
    expect(dial.route.length).toBeLessThanOrEqual(8);
    expect(dial.target.grade).not.toBe(dial.current.grade);
  });

  it('is honest when topic mastery alone cannot get there', () => {
    // One weak topic in a big subject: mastering it moves almost nothing.
    const ts = topics(40, 1);
    const dial = gradeDial({ subject: SUBJECT, topics: ts, attempts: [], candidates: ts.slice(0, 1), maxTopics: 1 });
    expect(dial.reachable).toBe(false);
    expect(dial.pointsNeeded).toBeGreaterThan(0);
  });

  it('reports no target once the top band is reached', () => {
    const ts = topics(10, 5);
    const attempts = Array.from({ length: 12 }, (_, i) => ({
      subjectId: 's1', awarded: 10, total: 10, date: `2026-01-${String(i + 1).padStart(2, '0')}`,
    }));
    const dial = gradeDial({ subject: SUBJECT, topics: ts, attempts, candidates: ts });
    expect(dial.target).toBe(null);
    expect(dial.reachable).toBe(false);
  });

  it('ignores candidate topics belonging to another subject', () => {
    const ts = topics(6, 2);
    const foreign = [{ id: 'x1', subjectId: 'other', perfAvg: 1, reps: 1 }];
    const dial = gradeDial({ subject: SUBJECT, topics: ts, attempts: [], candidates: foreign });
    expect(dial.route).toEqual([]);
  });

  it('returns null when there is nothing to predict from', () => {
    expect(gradeDial({ subject: SUBJECT, topics: [], attempts: [], candidates: [] })).toBe(null);
  });
});

describe('predictGrades', () => {
  it('skips a subject with no evidence rather than inventing a grade', () => {
    expect(predictGrades({ subjects: [SUBJECT], topics: topics(4, 3, 0), attempts: [] })).toEqual([]);
  });

  it('leans on real exam marks over recall when both exist', () => {
    const ts = topics(10, 5); // perfect recall
    const weakAttempts = Array.from({ length: 10 }, () => ({ subjectId: 's1', awarded: 2, total: 10, date: '2026-01-01' }));
    const [row] = predictGrades({ subjects: [SUBJECT], topics: ts, attempts: weakAttempts });
    // Recall alone would say 100; the marks drag it well down.
    expect(row.score).toBeLessThan(60);
  });
});
