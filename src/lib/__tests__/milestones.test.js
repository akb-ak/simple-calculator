import { describe, it, expect } from 'vitest';
import { nextMilestone, lifetimeCardsSecured, lifetimeTopicsMastered, gradeBandIndex } from '../milestones.js';

describe('lifetimeCardsSecured', () => {
  it('sums got across every session, with no date window (unlike the weekly recap)', () => {
    expect(lifetimeCardsSecured([{ got: 10 }, { got: 5 }, { got: 0 }])).toBe(15);
  });
});

describe('lifetimeTopicsMastered', () => {
  it('counts only studied, unarchived topics at the mastery bar', () => {
    const topics = [
      { reps: 3, perfAvg: 5 },
      { reps: 1, perfAvg: 4.5 },
      { reps: 2, perfAvg: 4 },
      { reps: 0, perfAvg: 5 },
      { reps: 3, perfAvg: 5, archived: true },
    ];
    expect(lifetimeTopicsMastered(topics)).toBe(2);
  });
});

describe('gradeBandIndex', () => {
  it('ranks A-level grades with A* as the top band', () => {
    expect(gradeBandIndex('A-level', 'A*')).toBe(0);
    expect(gradeBandIndex('A-level', 'B')).toBeGreaterThan(gradeBandIndex('A-level', 'A'));
  });
});

describe('nextMilestone', () => {
  it('is a pure comparison against whatever `seen` it is given — the caller decides what counts as a true first run', () => {
    // seen={} means "nothing recorded as seen yet", which this function reads
    // literally as "previously at 0" and so fires. Suppressing a celebration
    // on a genuinely fresh account (vs an empty seen object mid-session) is
    // MilestoneCelebration.jsx's job, same as LevelUpCelebration's own guard —
    // this layer just compares current to given.
    const { milestone, nextSeen } = nextMilestone({ flashcardSessions: [{ got: 500 }] }, {});
    expect(milestone).toEqual({ type: 'cards', label: '500 cards secured' });
    expect(nextSeen.cardsThreshold).toBe(500);
  });

  it('fires a cards-secured milestone once the total newly crosses a threshold', () => {
    const data = { flashcardSessions: [{ got: 1200 }] }; // crosses from the 500 band into 1000
    const { milestone } = nextMilestone(data, { cardsThreshold: 500 });
    expect(milestone).toEqual({ type: 'cards', label: '1000 cards secured' });
  });

  it('does not re-fire for a total that already crossed its threshold', () => {
    const data = { flashcardSessions: [{ got: 510 }] }; // still only at the 500 band
    const { milestone } = nextMilestone(data, { cardsThreshold: 500 });
    expect(milestone).toBeNull();
  });

  it('fires a topics-mastered milestone the same way', () => {
    const topics = Array.from({ length: 10 }, (_, i) => ({ id: `t${i}`, reps: 1, perfAvg: 5 }));
    const { milestone } = nextMilestone({ topics }, { topicsThreshold: 5 });
    expect(milestone).toEqual({ type: 'topics', label: '10 topics mastered' });
  });

  it('prioritises a predicted-grade gain over a round-number crossing, and only once a prior grade is known', () => {
    const subjects = [{ id: 's1', name: 'Biology', level: 'A-level' }];
    const topics = [{ id: 't1', subjectId: 's1', reps: 3, perfAvg: 5 }];
    const attempts = Array.from({ length: 8 }, (_, i) => ({
      subjectId: 's1', date: `2026-09-${String(i + 1).padStart(2, '0')}`,
      awarded: i < 4 ? 5 : 9, total: 10,
    }));
    const data = { subjects, topics, attempts, flashcardSessions: [{ got: 600 }] };
    // Also past a cards threshold, but the grade gain must win.
    const { milestone } = nextMilestone(data, { cardsThreshold: 500, grades: { s1: 'D' } });
    expect(milestone.type).toBe('grade');
    expect(milestone.label).toMatch(/^Biology up to a predicted/);
  });

  it('does not fire a grade milestone the first time a subject is seen at all', () => {
    const subjects = [{ id: 's1', name: 'Biology', level: 'A-level' }];
    const topics = [{ id: 't1', subjectId: 's1', reps: 3, perfAvg: 5 }];
    const attempts = [{ subjectId: 's1', date: '2026-09-01', awarded: 9, total: 10 }];
    const { milestone } = nextMilestone({ subjects, topics, attempts }, {});
    expect(milestone).toBeNull();
  });
});
