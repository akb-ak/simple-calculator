import { describe, it, expect } from 'vitest';
import { deckEvidence, attachCardEvidence, topicWeakness, MIN_EVIDENCE_CARDS } from '../cardEvidence.js';
import { priorityScore, priorityReasons } from '../scheduler.js';

const DAY = 86_400_000;
const NOW = new Date('2026-09-20T12:00:00Z').getTime();

/** A card last reviewed `ago` days back, next due in `dueIn` days. */
const card = (id, { subjectId = 's1', topic = 'Osmosis', stability = 10, ago = 1, dueIn = 5 } = {}) => ({
  id,
  subjectId,
  topic,
  lastSeen: NOW - ago * DAY,
  fsrs: {
    due: new Date(NOW + dueIn * DAY).toISOString(),
    stability,
    last_review: new Date(NOW - ago * DAY).toISOString(),
  },
});

describe('deckEvidence', () => {
  it('counts what is owed: due cards and cards never opened', () => {
    const ev = deckEvidence([
      card('a', { dueIn: -2 }),
      card('b', { dueIn: 4 }),
      { id: 'c', subjectId: 's1', topic: 'Osmosis' }, // never studied
    ], NOW);
    expect(ev).toMatchObject({ total: 3, seen: 2, unseen: 1, due: 2 });
  });

  it('holds off on a verdict until enough cards have been studied', () => {
    expect(deckEvidence([card('a'), card('b')], NOW).recall).toBeNull();
    const enough = Array.from({ length: MIN_EVIDENCE_CARDS }, (_, i) => card(`c${i}`));
    expect(deckEvidence(enough, NOW).recall).toBeGreaterThan(0);
  });

  it('rates a deck the student keeps forgetting below one they know', () => {
    const deck = (stability) => Array.from({ length: 4 }, (_, i) => card(`c${i}`, { stability, ago: 6 }));
    expect(deckEvidence(deck(2), NOW).recall).toBeLessThan(deckEvidence(deck(60), NOW).recall);
  });

  it('copes with an empty deck', () => {
    expect(deckEvidence([], NOW)).toMatchObject({ total: 0, due: 0, recall: null });
  });
});

describe('topicWeakness', () => {
  it('believes the cards over the student once there is evidence', () => {
    // Says "I'm fine" (perfAvg 5) but is failing the cards.
    const kidding = { perfAvg: 5, _cards: { recall: 0.2, due: 4 } };
    expect(topicWeakness(kidding)).toBeGreaterThan(2.5);
    // And the other way: harsh on themselves, cards say it's solid.
    expect(topicWeakness({ perfAvg: 1, _cards: { recall: 0.95, due: 0 } })).toBeLessThan(1);
  });

  it('falls back to the self-rating when a topic has no card evidence', () => {
    expect(topicWeakness({ perfAvg: 2 })).toBe(3);
    expect(topicWeakness({ perfAvg: 4, _cards: { recall: null, due: 0 } })).toBe(1);
    expect(topicWeakness({})).toBe(2);
  });
});

describe('attachCardEvidence', () => {
  const topics = [
    { id: 't1', subjectId: 's1', name: 'Osmosis' },
    { id: 't2', subjectId: 's1', name: 'Enzymes' },
    { id: 't3', subjectId: 's9', name: 'Orphan' },
  ];

  it('gives each topic its own cards, and leaves topics without any alone', () => {
    const cards = [
      card('a', { topic: 'Osmosis', dueIn: -1 }),
      card('b', { topic: 'Osmosis' }),
      card('c', { topic: 'Enzymes' }),
    ];
    const [osmosis, enzymes, orphan] = attachCardEvidence(topics, cards, [], NOW);
    expect(osmosis._cards).toMatchObject({ total: 2, due: 1 });
    expect(enzymes._cards).toMatchObject({ total: 1 });
    expect(orphan._cards).toBeUndefined();
  });

  it('returns the topics untouched when there are no cards at all', () => {
    expect(attachCardEvidence(topics, [], [], NOW)).toBe(topics);
  });
});

describe('the day is ordered by evidence (plan S2)', () => {
  const base = { id: 't', subjectId: 's1', difficulty: 3, nextReview: '2026-09-20' };
  const today = new Date('2026-09-20T12:00:00Z');

  it('puts a topic the cards say is failing above one they say is solid', () => {
    const failing = { ...base, perfAvg: 5, _cards: { recall: 0.3, due: 6 } };
    const solid = { ...base, perfAvg: 5, _cards: { recall: 0.95, due: 0 } };
    expect(priorityScore(failing, today)).toBeGreaterThan(priorityScore(solid, today));
  });

  it('still says why: the card backlog shows up as a reason', () => {
    const labels = priorityReasons({ ...base, _cards: { recall: 0.4, due: 3 } }, today)
      .map((r) => r.label);
    expect(labels).toContain('3 cards due');
    expect(labels).toContain('Weak');
    expect(priorityReasons({ ...base, _cards: { recall: 0.4, due: 1 } }, today)
      .map((r) => r.label)).toContain('1 card due');
  });

  it('leaves topics without cards scoring exactly as they did before', () => {
    // The self-rating path is unchanged, which is most topics today.
    expect(priorityScore({ ...base, perfAvg: 2 }, today))
      .toBe(priorityScore({ ...base, perfAvg: 2, _cards: { recall: null, due: 0 } }, today));
  });
});
