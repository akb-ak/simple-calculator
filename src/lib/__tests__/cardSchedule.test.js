import { describe, it, expect } from 'vitest';
import { Rating } from 'ts-fsrs';
import {
  reviewCard, isDue, dueAt, sortForStudy, dueNow, recallProbability, studyQueue,
  targetRetention, toFsrsCard, daysToSubjectExam, RETENTION_NORMAL, RETENTION_EXAM_SOON,
} from '../cardSchedule.js';

const DAY = 86_400_000;
const NOW = new Date('2026-09-20T12:00:00Z');
const days = (card) => (dueAt(card) - NOW.getTime()) / DAY;

describe('reviewCard', () => {
  it('gives a brand-new card a real due date instead of a box with no time attached', () => {
    const out = reviewCard({ id: 'c' }, true, { now: NOW });
    expect(out.fsrs.due).toBeTruthy();
    expect(dueAt(out)).toBeGreaterThan(NOW.getTime());
    expect(out.box).toBe(2);           // the old box still moves, for XP
    expect(out.lastSeen).toBe(NOW.getTime());
  });

  it('pushes a known card further out each time it is remembered', () => {
    let card = { id: 'c' };
    const seen = [];
    for (let i = 0; i < 4; i++) {
      const out = reviewCard(card, true, { now: new Date(NOW.getTime() + i * 3 * DAY) });
      card = { ...card, ...out };
      seen.push(out.fsrs.stability);
    }
    expect(seen[3]).toBeGreaterThan(seen[0]);
    expect(card.box).toBe(5);
  });

  it('brings a forgotten card straight back, and records the lapse', () => {
    const known = { id: 'c', ...reviewCard({ id: 'c' }, true, { now: NOW }) };
    const later = new Date(NOW.getTime() + 10 * DAY);
    const out = reviewCard(known, false, { now: later });
    expect(dueAt(out) - later.getTime()).toBeLessThanOrEqual(DAY);
    expect(out.box).toBe(1);
  });

  it('schedules tighter when the exam is close (plan S3)', () => {
    const card = { id: 'c', ...reviewCard({ id: 'c' }, true, { now: NOW }) };
    const relaxed = reviewCard(card, true, { now: NOW, daysToExam: 200 });
    const urgent = reviewCard(card, true, { now: NOW, daysToExam: 7 });
    expect(days(urgent)).toBeLessThan(days(relaxed));
  });

  it('schedules an Easy-rated card further out than a plain Good one, and Hard closer', () => {
    const card = { id: 'c', ...reviewCard({ id: 'c' }, true, { now: NOW }) };
    const good = reviewCard(card, true, { now: NOW });
    const hard = reviewCard(card, true, { now: NOW, rating: Rating.Hard });
    const easy = reviewCard(card, true, { now: NOW, rating: Rating.Easy });
    expect(days(easy)).toBeGreaterThan(days(good));
    expect(days(hard)).toBeLessThan(days(good));
  });

  it('still fails a card to Again when correct is false, whatever rating is passed', () => {
    const known = { id: 'c', ...reviewCard({ id: 'c' }, true, { now: NOW }) };
    const out = reviewCard(known, false, { now: NOW, rating: Rating.Easy });
    expect(out.box).toBe(1);
    expect(dueAt(out) - NOW.getTime()).toBeLessThanOrEqual(DAY);
  });

  it('box and XP only ever see correct/incorrect, never the finer rating', () => {
    const hard = reviewCard({ id: 'c' }, true, { now: NOW, rating: Rating.Hard });
    const easy = reviewCard({ id: 'c' }, true, { now: NOW, rating: Rating.Easy });
    expect(hard.box).toBe(2);
    expect(easy.box).toBe(2);
  });
});

describe('targetRetention', () => {
  it('asks for more certainty as the exam approaches', () => {
    expect(targetRetention(null)).toBe(RETENTION_NORMAL);
    expect(targetRetention(120)).toBe(RETENTION_NORMAL);
    expect(targetRetention(10)).toBe(RETENTION_EXAM_SOON);
    expect(targetRetention(-3)).toBe(RETENTION_NORMAL); // already sat
  });
});

describe('cards from before this existed', () => {
  it('treats a high Leitner box as a head start, not as new', () => {
    const old = { id: 'c', box: 5, lastSeen: NOW.getTime() - 2 * DAY };
    const f = toFsrsCard(old, NOW);
    expect(f.stability).toBeGreaterThan(0);
    expect(isDue(old, NOW.getTime())).toBe(false); // box 5 seen 2 days ago isn't due
  });

  it('treats a box-1 card as new', () => {
    expect(toFsrsCard({ box: 1, lastSeen: NOW.getTime() }, NOW).stability).toBe(0);
  });
});

describe('sortForStudy', () => {
  it('puts due work first (most overdue leading), then new cards, then the rest', () => {
    const now = NOW.getTime();
    const due = (d, id) => ({ id, box: 3, lastSeen: now - 5 * DAY, fsrs: { due: new Date(now + d * DAY).toISOString(), stability: 5, last_review: new Date(now - 5 * DAY).toISOString() } });
    const cards = [due(3, 'later'), { id: 'new' }, due(-1, 'overdue1'), due(-9, 'overdue9')];
    expect(sortForStudy(cards, now).map((c) => c.id)).toEqual(['overdue9', 'overdue1', 'new', 'later']);
  });

  it('offers the shakiest first when nothing is due', () => {
    const now = NOW.getTime();
    const card = (id, stability) => ({ id, fsrs: { due: new Date(now + 2 * DAY).toISOString(), stability, last_review: new Date(now - 1 * DAY).toISOString() } });
    const [first] = sortForStudy([card('solid', 40), card('shaky', 3)], now);
    expect(first.id).toBe('shaky');
    expect(recallProbability(card('shaky', 3), now)).toBeLessThan(recallProbability(card('solid', 40), now));
  });
});

describe('dueNow', () => {
  it('counts never-studied cards as ready, and leaves future ones out', () => {
    const now = NOW.getTime();
    const ready = { id: 'ready', fsrs: { due: new Date(now - DAY).toISOString() } };
    const later = { id: 'later', fsrs: { due: new Date(now + DAY).toISOString() } };
    expect(dueNow([ready, later, { id: 'new' }], now).map((c) => c.id)).toEqual(['ready', 'new']);
  });
});

describe('daysToSubjectExam', () => {
  const now = new Date('2026-09-20T12:00:00Z').getTime();

  it('uses the soonest exam still ahead, from the subject or any of its units', () => {
    const subject = { examDate: '2026-11-01', units: [{ examDate: '2026-10-05' }, { examDate: '2027-06-01' }] };
    expect(daysToSubjectExam(subject, now)).toBeCloseTo(15.5, 0);
  });

  it('ignores exams already sat, and copes with nothing dated', () => {
    expect(daysToSubjectExam({ units: [{ examDate: '2026-01-01' }] }, now)).toBeNull();
    expect(daysToSubjectExam({}, now)).toBeNull();
    expect(daysToSubjectExam(undefined, now)).toBeNull();
  });
});

describe('studyQueue', () => {
  const now = NOW.getTime();
  const reviewDue = (id, overdueDays) => ({
    id,
    lastSeen: now - 30 * DAY,
    fsrs: {
      due: new Date(now - overdueDays * DAY).toISOString(),
      stability: 5,
      last_review: new Date(now - 30 * DAY).toISOString(),
    },
  });

  it('caps how many new cards a student meets at once, but never caps reviews', () => {
    const cards = [
      ...Array.from({ length: 30 }, (_, i) => reviewDue(`r${i}`, i + 1)),
      ...Array.from({ length: 200 }, (_, i) => ({ id: `n${i}` })),
    ];
    const queue = studyQueue(cards, { now, newLimit: 20 });
    expect(queue).toHaveLength(50);
    expect(queue.filter((c) => c.id.startsWith('r'))).toHaveLength(30);
    expect(queue.filter((c) => c.id.startsWith('n'))).toHaveLength(20);
  });

  it('puts the reviews first, most overdue leading', () => {
    const queue = studyQueue([{ id: 'new' }, reviewDue('a', 1), reviewDue('b', 12)], { now });
    expect(queue.map((c) => c.id)).toEqual(['b', 'a', 'new']);
  });

  it('leaves out cards that are not due yet', () => {
    const later = { id: 'later', lastSeen: now, fsrs: { due: new Date(now + 3 * DAY).toISOString() } };
    expect(studyQueue([later, reviewDue('a', 2)], { now }).map((c) => c.id)).toEqual(['a']);
  });
});
