import { describe, it, expect } from 'vitest';
import dayjs from 'dayjs';
import {
  computeStats, computeStreak, minutesOn, flashcardStudyDays, cardsOn, examPauseDates,
  FREEZE_MAX, FREEZE_START, MIN_CARDS_FOR_STUDY_DAY,
} from '../stats.js';

// Dates relative to today, so the tests don't rot.
const ago = (n) => dayjs().startOf('day').subtract(n, 'day').format('YYYY-MM-DD');
/** Study days at the given offsets: run(0, 5) = today back through 4 days ago. */
const run = (from, count) => Array.from({ length: count }, (_, i) => ago(from + i));

describe('computeStreak', () => {
  it('counts consecutive days ending today', () => {
    const r = computeStreak(run(0, 5));
    expect(r.streak).toBe(5);
    expect(r.studiedToday).toBe(true);
    expect(r.frozenDays).toEqual([]);
  });

  it('does not reset first thing in the morning', () => {
    const r = computeStreak(run(1, 4));
    expect(r.streak).toBe(4);
    expect(r.studiedToday).toBe(false);
  });

  it('merges date arrays from several activity sources', () => {
    expect(computeStreak([ago(0)], [ago(1)], [ago(2)]).streak).toBe(3);
  });

  it('is zero with no history', () => {
    expect(computeStreak([]).streak).toBe(0);
    expect(computeStreak().streak).toBe(0);
  });

  it('covers a missed day even on a brand-new streak (M1: two freezes to start)', () => {
    // today, gap, then three days: used to reset to 1, nothing earned yet.
    const r = computeStreak([ago(0), ...run(2, 3)]);
    expect(r.streak).toBe(4);
    expect(r.frozenDays).toEqual([ago(1)]);
    expect(r.freezesLeft).toBe(FREEZE_START - 1);
  });

  it('saves a long streak from a single missed day', () => {
    // A 40-day run, yesterday missed, studied today.
    const r = computeStreak([ago(0), ...run(2, 40)]);
    expect(r.streak).toBe(41);
    expect(r.frozenDays).toEqual([ago(1)]);
  });

  it('does not count the frozen day itself towards the streak', () => {
    const r = computeStreak([ago(0), ...run(2, 40)]);
    expect(r.streak).toBe(1 + 40);
  });

  it('earns freezes back, so well-spaced misses in a long streak are all covered', () => {
    // Three single-day misses, each after 20 study days: a freeze is back by then.
    const days = [ago(0), ...run(2, 20), ...run(23, 20), ...run(44, 20)];
    const r = computeStreak(days);
    expect(r.frozenDays).toEqual([ago(1), ago(22), ago(43)]);
    expect(r.streak).toBe(1 + 20 + 20 + 20);
  });

  it('cannot cover more misses than it holds', () => {
    // Misses on three of the last six days, with no time to earn any back.
    const r = computeStreak([ago(0), ago(2), ago(4), ago(6)]);
    expect(r.streak).toBe(3); // today, 2 and 4 days ago: the third miss ends it
    expect(r.freezesLeft).toBe(0);
  });

  it('will not bridge a gap longer than the freezes allow', () => {
    // Three days missed in a row is beyond any streak's cover.
    const r = computeStreak([ago(0), ...run(4, 60)]);
    expect(r.streak).toBe(1);
    expect(r.frozenDays).toEqual([]);
  });

  it('does not reward studying every other day', () => {
    const alternate = Array.from({ length: 30 }, (_, i) => ago(i * 2));
    expect(computeStreak(alternate).streak).toBeLessThanOrEqual(FREEZE_START + 1);
  });

  it('keeps a streak alive this morning when yesterday was missed but a freeze covers it', () => {
    const r = computeStreak(run(2, 5)); // not today, not yesterday
    expect(r.streak).toBe(5);
    expect(r.frozenDays).toEqual([ago(1)]);
    expect(r.freezesLeft).toBe(FREEZE_START - 1);
  });

  it('is over once more days are missed than any student can hold', () => {
    expect(computeStreak(run(FREEZE_MAX + 2, 30)).streak).toBe(0);
  });

  it('reports the freezes still in hand, refilling one per week studied', () => {
    expect(computeStreak(run(0, 1)).freezesLeft).toBe(FREEZE_START);
    expect(computeStreak(run(0, 30)).freezesLeft).toBe(FREEZE_MAX);
    // One used yesterday, and not yet a week of study since to earn it back.
    expect(computeStreak([ago(0), ...run(2, 40)]).freezesLeft).toBe(FREEZE_MAX - 1);
    // Used 8 study days ago: a week of study has refilled it.
    expect(computeStreak([...run(0, 8), ...run(9, 10)]).freezesLeft).toBe(FREEZE_MAX);
  });

  describe('streak repair (M3)', () => {
    // Both starting freezes spent early (ago(7), ago(4)) with no week of
    // study in between to earn one back, so by ago(1) the bank is at zero —
    // exactly the case a double session at ago(0) is meant to bridge.
    const days = [ago(0), ...run(2, 2), ...run(5, 2), ...run(8, 30)];

    it('bridges a single missed day the freeze bank cannot cover, with a double session the next day', () => {
      const r = computeStreak(days, { doubleDays: [ago(0)] });
      expect(r.streak).toBe(1 + 2 + 2 + 30); // uninterrupted, as if ago(1) were never missed
      expect(r.repairedDays).toEqual([ago(1)]);
      expect(r.frozenDays).toEqual([ago(4), ago(7)]); // the two it COULD afford, unaffected
      expect(r.freezesLeft).toBe(1); // the week completes on day 35 (today), refilling one
    });

    it('does not bridge a gap the freeze bank cannot cover without a double the very next day', () => {
      // A double two days later, not the day study resumed, doesn't count.
      const r = computeStreak(days, { doubleDays: [ago(-1)] });
      expect(r.repairedDays).toEqual([]);
      expect(r.streak).toBeLessThan(1 + 2 + 2 + 30); // ago(1) breaks the streak after all
    });

    it('does not bridge a two-day gap even with a double session right after', () => {
      // Only one freeze available (held=1 going in) against a two-day gap:
      // repair only ever covers a single missed day, never a longer one.
      const twoAfter = [ago(0), ...run(3, 30)]; // ago(1) and ago(2) both missed
      const withoutRepair = computeStreak(twoAfter);
      const withDouble = computeStreak(twoAfter, { doubleDays: [ago(0)] });
      expect(withDouble.streak).toBe(withoutRepair.streak);
      expect(withDouble.repairedDays).toEqual([]);
    });
  });

  describe('rest days (M7)', () => {
    const weekdayOf = (n) => dayjs().startOf('day').subtract(n, 'day').day();

    it('bridges a single missed day for free: no freeze spent, not in frozenDays, no inflation', () => {
      // ago(1) is a chosen rest day and was never studied.
      const r = computeStreak([ago(0), ago(2)], { restDays: [weekdayOf(1)] });
      expect(r.streak).toBe(2); // just the two real study days, the rest day doesn't add a third
      expect(r.frozenDays).toEqual([]);
      expect(r.freezesLeft).toBe(FREEZE_START); // nothing spent
    });

    it('bridges several consecutive rest days in one go, unlike freeze-bridging which caps at FREEZE_MAX', () => {
      // ago(1), ago(2), ago(3) are all chosen rest days — a 3-day gap, longer
      // than FREEZE_MAX (2), that freezes alone could never cover.
      const restDays = [weekdayOf(1), weekdayOf(2), weekdayOf(3)];
      const r = computeStreak([ago(0), ago(4)], { restDays });
      expect(r.streak).toBe(2);
      expect(r.frozenDays).toEqual([]);
      expect(r.freezesLeft).toBe(FREEZE_START);
    });

    it('never produces a nonzero streak from rest days alone, with no real study anywhere', () => {
      // Same invariant as an all-frozen history: exemption, not inflation.
      const r = computeStreak([], { restDays: [0, 1, 2, 3, 4, 5, 6] });
      expect(r.streak).toBe(0);
    });

    it('does not let a rest day widen a neighbouring real miss into a free bridge', () => {
      // ago(1) is a rest day, but ago(2) is a genuine missed day (not a rest
      // day, not studied) sitting right next to it — it must still cost a
      // freeze exactly as it would with no rest days configured at all.
      const restDays = [weekdayOf(1)];
      const withRest = computeStreak([ago(0), ago(3)], { restDays });
      const withoutRest = computeStreak([ago(0), ago(1), ago(3)]); // ago(1) studied for real instead
      expect(withRest.streak).toBe(2);
      expect(withRest.frozenDays).toEqual([ago(2)]); // the real miss still costs a freeze
      expect(withRest.freezesLeft).toBe(FREEZE_START - 1);
      expect(withoutRest.streak).toBe(3); // sanity check: studying ago(1) for real would have made it 3
    });
  });

  describe('exam-date pause (M7, the automatic half)', () => {
    it('exempts a specific exam date exactly like a rest day: no freeze spent, no inflation', () => {
      const r = computeStreak([ago(0), ago(2)], { examDates: [ago(1)] });
      expect(r.streak).toBe(2);
      expect(r.frozenDays).toEqual([]);
      expect(r.freezesLeft).toBe(FREEZE_START);
    });

    it('does not widen a neighbouring real miss that is not an exam date', () => {
      const withExam = computeStreak([ago(0), ago(3)], { examDates: [ago(1)] });
      expect(withExam.streak).toBe(2);
      expect(withExam.frozenDays).toEqual([ago(2)]); // the real miss still costs a freeze
    });

    it('combines with restDays rather than overriding it', () => {
      const weekdayOf = (n) => dayjs().startOf('day').subtract(n, 'day').day();
      const r = computeStreak([ago(0), ago(3)], { restDays: [weekdayOf(1)], examDates: [ago(2)] });
      expect(r.streak).toBe(2);
      expect(r.frozenDays).toEqual([]);
    });
  });
});

describe('examPauseDates', () => {
  it('collects a subject\'s own exam date and every unit\'s exam date, deduped', () => {
    const subjects = [
      { id: 'bio', examDate: '2026-06-01', units: [{ examDate: '2026-06-01' }, { examDate: '2026-06-15' }] },
      { id: 'chem', examDate: '2026-06-10' },
      { id: 'no-exam' },
    ];
    expect(examPauseDates(subjects).sort()).toEqual(['2026-06-01', '2026-06-10', '2026-06-15']);
  });

  it('handles no subjects', () => {
    expect(examPauseDates([])).toEqual([]);
    expect(examPauseDates()).toEqual([]);
  });
});

describe('flashcard study days (M2)', () => {
  const sess = (date, total) => ({ date, total });

  it('counts a day only once enough cards are reviewed across its sessions', () => {
    const days = flashcardStudyDays([
      sess(ago(0), 4), sess(ago(0), MIN_CARDS_FOR_STUDY_DAY - 4), // adds up
      sess(ago(1), MIN_CARDS_FOR_STUDY_DAY - 1),                  // just short
    ]);
    expect(days).toEqual([ago(0)]);
  });

  it('reports progress towards the minimum for today', () => {
    expect(cardsOn(undefined, [sess(ago(0), 3), sess(ago(0), 2), sess(ago(1), 50)])).toBe(5);
  });
});

describe('minutesOn', () => {
  it('adds review and attempt minutes for the day', () => {
    const reviews = [{ date: ago(0), minutes: 20 }, { date: ago(1), minutes: 99 }];
    const attempts = [{ date: ago(0), minutes: 5 }];
    expect(minutesOn(ago(0), reviews, attempts)).toBe(25);
  });

  it('defaults to today and copes with missing minutes', () => {
    expect(minutesOn(undefined, [{ date: ago(0) }], [])).toBe(0);
    expect(minutesOn(ago(3), [], [])).toBe(0);
  });
});

describe('computeXp with an admin grant', () => {
  it('adds bonus XP on top of what was earned, and ignores junk', async () => {
    const { computeXp } = await import('../xp.js');
    const earned = computeXp({ attempts: [{ awarded: 3 }] });
    expect(computeXp({ attempts: [{ awarded: 3 }], bonus: 100000 })).toBe(earned + 100000);
    expect(computeXp({ bonus: undefined })).toBe(0);
    expect(computeXp({ bonus: -50 })).toBe(0);
    expect(computeXp({ bonus: 'abc' })).toBe(0);
  });
});

describe('subjects, weakest first — deleted subjects (Trello #499)', () => {
  const SUBJECTS = [{ id: 's1', name: 'Biology' }];

  it('drops a subject the student has since deleted, instead of showing "Unknown"', () => {
    const reviews = [
      { subjectId: 's1', rating: 4, minutes: 10, date: '2026-12-01' },
      // s2 was deleted; its reviews still carry the id
      { subjectId: 's2', rating: 2, minutes: 10, date: '2026-12-01' },
    ];
    const { subjectStats } = computeStats(reviews, [], SUBJECTS, []);
    expect(subjectStats.map((s) => s.name)).toEqual(['Biology']);
    expect(subjectStats.some((s) => s.name === 'Unknown')).toBe(false);
  });

  it('drops a review whose subject and topic are both gone', () => {
    // falls through to the 'unknown' bucket key in computeStats
    const reviews = [{ rating: 1, minutes: 5, date: '2026-12-01' }];
    const { subjectStats } = computeStats(reviews, [], SUBJECTS, []);
    expect(subjectStats).toEqual([]);
  });

  it('still counts those reviews in the totals — the study did happen', () => {
    const reviews = [
      { subjectId: 's1', rating: 4, minutes: 10, date: '2026-12-01' },
      { subjectId: 'gone', rating: 2, minutes: 30, date: '2026-12-01' },
    ];
    const st = computeStats(reviews, [], SUBJECTS, []);
    expect(st.totalReviews).toBe(2);
    expect(st.totalMinutes).toBe(40);
  });

  it('leaves weakestSubject null rather than Unknown when every subject is gone', () => {
    const reviews = [{ subjectId: 'gone', rating: 2, minutes: 5, date: '2026-12-01' }];
    expect(computeStats(reviews, [], [], []).weakestSubject).toBeNull();
  });
});
