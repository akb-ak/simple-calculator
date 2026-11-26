import { describe, it, expect } from 'vitest';
import { interleaveBySubject, unitExamComplete, nextAssessmentFor, review } from '../scheduler.js';

const mk = (s, p) => ({ subjectId: s, name: `${s}${p}`, _priority: p });

describe('interleaveBySubject', () => {
  it('stops one subject monopolising the queue', () => {
    // The reported bug (#99): 10 maths topics in a row because maths was added
    // first and its topics all score alike.
    const due = [mk('maths', 50), mk('maths', 49), mk('maths', 48),
      mk('physics', 44), mk('chem', 20)];
    const out = interleaveBySubject(due);
    expect(out.slice(0, 3).map((t) => t.subjectId)).toEqual(['maths', 'physics', 'chem']);
  });

  it('still leads with the single most urgent topic', () => {
    const out = interleaveBySubject([mk('maths', 50), mk('physics', 44)]);
    expect(out[0].subjectId).toBe('maths');
  });

  it('loses nothing and duplicates nothing', () => {
    const due = [mk('a', 9), mk('a', 8), mk('b', 7), mk('c', 6), mk('c', 5)];
    const out = interleaveBySubject(due);
    expect(out).toHaveLength(due.length);
    expect(new Set(out.map((t) => t.name)).size).toBe(due.length);
  });

  it('leaves a single-subject list untouched', () => {
    const due = [mk('a', 9), mk('a', 8)];
    expect(interleaveBySubject(due).map((t) => t.name)).toEqual(['a9', 'a8']);
  });

  it('handles an empty list', () => {
    expect(interleaveBySubject([])).toEqual([]);
  });
});

describe('unitExamComplete', () => {
  const subjects = [{ id: 's1', units: [{ name: 'A2 1', examComplete: true }, { name: 'A2 2' }] }];
  it('is true once the unit exam is marked sat', () => {
    expect(unitExamComplete({ subjectId: 's1', unit: 'A2 1' }, subjects)).toBe(true);
  });
  it('is false for units not yet sat', () => {
    expect(unitExamComplete({ subjectId: 's1', unit: 'A2 2' }, subjects)).toBe(false);
  });
  it('is false when the topic has no unit', () => {
    expect(unitExamComplete({ subjectId: 's1' }, subjects)).toBe(false);
  });
});

describe('nextAssessmentFor', () => {
  const today = '2026-09-02';
  const topic = { subjectId: 's1', unit: 'A2 1' };
  it('picks the soonest upcoming assessment', () => {
    const a = nextAssessmentFor(topic, [
      { subjectId: 's1', date: '2026-09-20', kind: 'mock' },
      { subjectId: 's1', date: '2026-09-05', kind: 'class_test' },
    ], today);
    expect(a.date).toBe('2026-09-05');
  });
  it('ignores assessments already sat', () => {
    expect(nextAssessmentFor(topic, [{ subjectId: 's1', date: '2026-01-01' }], today)).toBe(null);
  });
  it('ignores other subjects', () => {
    expect(nextAssessmentFor(topic, [{ subjectId: 'other', date: '2026-09-05' }], today)).toBe(null);
  });
  it('a unit-tagged assessment only covers that unit', () => {
    const as = [{ subjectId: 's1', unit: 'A2 2', date: '2026-09-05' }];
    expect(nextAssessmentFor(topic, as, today)).toBe(null);
  });
});

describe('review() takes card evidence into the interval, not just ordering (plan S2)', () => {
  // Confident self-rating (perfAvg 5) throughout, so any gap below is the
  // cards overriding the student's own judgement, not the rating doing it.
  const base = { difficulty: 3, ease: 2.3, interval: 4, reps: 2, perfAvg: 5 };

  it('shortens the interval when the cards say a topic is weak despite a confident rating', () => {
    const confident = review(base, 5, { today: '2026-09-20' });
    const failing = review({ ...base, _cards: { recall: 0.2, due: 4 } }, 5, { today: '2026-09-20' });
    expect(failing.interval).toBeLessThan(confident.interval);
  });

  it('leaves the interval unchanged when a topic has no card evidence yet', () => {
    const noCards = review(base, 4, { today: '2026-09-20' });
    const tooFewCards = review({ ...base, _cards: { recall: null, due: 0 } }, 4, { today: '2026-09-20' });
    expect(tooFewCards.interval).toBe(noCards.interval);
  });
});
