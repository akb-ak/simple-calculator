import { describe, it, expect } from 'vitest';
import { computeWeeklyRecap } from '../weeklyRecap.js';

const NOW = new Date('2026-09-20T12:00:00Z');

describe('computeWeeklyRecap', () => {
  it('sums cards secured (got) across this week\'s flashcard sessions, ignoring older ones', () => {
    const flashcardSessions = [
      { date: '2026-09-20', got: 10, total: 12 }, // today
      { date: '2026-09-18', got: 8, total: 10 },  // within the week
      { date: '2026-09-10', got: 99, total: 99 }, // outside the week — must not count
    ];
    const out = computeWeeklyRecap({ flashcardSessions, now: NOW });
    expect(out.cardsSecured).toBe(18);
  });

  it('counts topics at full mastery (perfAvg >= 4.5, reps > 0), excluding archived ones', () => {
    const topics = [
      { id: 'a', reps: 5, perfAvg: 5 },
      { id: 'b', reps: 3, perfAvg: 4.5 },
      { id: 'c', reps: 2, perfAvg: 4 },      // below the bar
      { id: 'd', reps: 0, perfAvg: 5 },      // never studied
      { id: 'e', reps: 5, perfAvg: 5, archived: true },
    ];
    const out = computeWeeklyRecap({ topics, now: NOW });
    expect(out.topicsAtMastery).toBe(2);
  });

  it('picks the first subject trending up as the headline, from predictGrades', () => {
    const subjects = [{ id: 's1', name: 'Biology', level: 'A-level' }];
    const topics = [{ id: 't1', subjectId: 's1', reps: 3, perfAvg: 4 }];
    // 8 attempts, clearly improving (recent half near-perfect, older half poor)
    // so predict.js's own trend math reads 'up'.
    const attempts = [
      { subjectId: 's1', date: '2026-09-01', awarded: 1, total: 10 },
      { subjectId: 's1', date: '2026-09-02', awarded: 1, total: 10 },
      { subjectId: 's1', date: '2026-09-03', awarded: 1, total: 10 },
      { subjectId: 's1', date: '2026-09-04', awarded: 1, total: 10 },
      { subjectId: 's1', date: '2026-09-15', awarded: 9, total: 10 },
      { subjectId: 's1', date: '2026-09-16', awarded: 9, total: 10 },
      { subjectId: 's1', date: '2026-09-17', awarded: 9, total: 10 },
      { subjectId: 's1', date: '2026-09-18', awarded: 9, total: 10 },
    ];
    const out = computeWeeklyRecap({ subjects, topics, attempts, now: NOW });
    expect(out.headlineSubject?.name).toBe('Biology');
    expect(out.headlineSubject?.trend).toBe('up');
  });

  it('returns no headline subject when nothing is trending up', () => {
    const out = computeWeeklyRecap({ subjects: [], topics: [], attempts: [], now: NOW });
    expect(out.headlineSubject).toBeNull();
  });

  it('is all zeros/empty with no data, never throws', () => {
    const out = computeWeeklyRecap({ now: NOW });
    expect(out).toEqual({ cardsSecured: 0, topicsAtMastery: 0, subjects: [], headlineSubject: null });
  });
});
