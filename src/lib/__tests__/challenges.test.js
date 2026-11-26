import { describe, it, expect, vi } from 'vitest';

// challenges.js sets up Firestore collection refs at module scope — mock
// firebase.js the same way social.test.js does so importing the module
// doesn't need a real config.
vi.mock('../../firebase.js', () => ({ auth: {}, db: {}, googleProvider: {} }));

const {
  challengeCardKey, challengeableCards, pickChallengeCards, resolveChallengeCards,
  challengeResult, describeChallengeResult, CHALLENGE_CARD_COUNT,
} = await import('../challenges.js');

const libCard = (over) => ({
  id: 'local-id', subjectId: 'bio', libraryItemId: 'deck-1', front: 'What is osmosis?', back: 'Diffusion of water', ...over,
});

describe('challengeCardKey', () => {
  it('is null for a user-made card (no libraryItemId)', () => {
    expect(challengeCardKey({ subjectId: 'bio', front: 'x', back: 'y' })).toBeNull();
  });

  it('is the same key for two different accounts\' copies of the same library card', () => {
    const mine = libCard({ id: 'my-id' });
    const theirs = libCard({ id: 'their-id' });
    expect(challengeCardKey(mine)).toBe(challengeCardKey(theirs));
  });

  it('ignores whitespace/case differences in the front text, same as frontKey', () => {
    const a = libCard({ front: 'What is   osmosis?' });
    const b = libCard({ front: 'what is osmosis?' });
    expect(challengeCardKey(a)).toBe(challengeCardKey(b));
  });

  it('differs between two different library decks even with identical text', () => {
    const a = libCard({ libraryItemId: 'deck-1' });
    const b = libCard({ libraryItemId: 'deck-2' });
    expect(challengeCardKey(a)).not.toBe(challengeCardKey(b));
  });
});

describe('challengeableCards / pickChallengeCards', () => {
  const flashcards = [
    libCard({ id: '1', subjectId: 'bio' }),
    libCard({ id: '2', subjectId: 'bio', front: 'card 2' }),
    { id: '3', subjectId: 'bio', front: 'user made', back: 'x' }, // no libraryItemId
    libCard({ id: '4', subjectId: 'chem', front: 'card 4' }),
  ];

  it('only counts library cards for the given subject', () => {
    expect(challengeableCards(flashcards, 'bio').map((c) => c.id)).toEqual(['1', '2']);
  });

  it('picks at most `count`, never more than are available', () => {
    expect(pickChallengeCards(flashcards, 'bio', 10)).toHaveLength(2);
    expect(pickChallengeCards(flashcards, 'nope', 10)).toHaveLength(0);
  });

  it('defaults to the fixed challenge card count', () => {
    const many = Array.from({ length: 15 }, (_, i) => libCard({ id: String(i), front: `card ${i}` }));
    expect(pickChallengeCards(many, 'bio')).toHaveLength(CHALLENGE_CARD_COUNT);
  });
});

describe('resolveChallengeCards', () => {
  it('maps cardKeys back to this account\'s own matching flashcards, in key order', () => {
    const a = libCard({ id: 'mine-a', libraryItemId: 'd1', front: 'A' });
    const b = libCard({ id: 'mine-b', libraryItemId: 'd2', front: 'B' });
    const keys = [challengeCardKey(b), challengeCardKey(a)];
    expect(resolveChallengeCards([a, b], keys).map((c) => c.id)).toEqual(['mine-b', 'mine-a']);
  });

  it('drops a key with no match on this side rather than throwing', () => {
    const a = libCard({ id: 'mine-a', libraryItemId: 'd1', front: 'A' });
    const missingKey = 'some-other-deck::some other question';
    expect(resolveChallengeCards([a], [missingKey, challengeCardKey(a)])).toEqual([a]);
  });

  it('handles empty input', () => {
    expect(resolveChallengeCards([], [])).toEqual([]);
    expect(resolveChallengeCards(undefined, undefined)).toEqual([]);
  });
});

describe('challengeResult', () => {
  it('is "pending" until both scores are in', () => {
    expect(challengeResult(null, null)).toBe('pending');
    expect(challengeResult(5, null)).toBe('pending');
    expect(challengeResult(null, 5)).toBe('pending');
  });

  it('is "won" when my score is higher', () => {
    expect(challengeResult(8, 6)).toBe('won');
  });

  it('is "lost" when my score is lower', () => {
    expect(challengeResult(6, 8)).toBe('lost');
  });

  it('is "tied" on equal scores', () => {
    expect(challengeResult(7, 7)).toBe('tied');
  });

  it('is symmetric: swapping the two arguments gives the other side\'s result', () => {
    expect(challengeResult(8, 6)).toBe('won');
    expect(challengeResult(6, 8)).toBe('lost');
  });

  it('compares raw scores when totals are equal or omitted (unchanged behaviour)', () => {
    expect(challengeResult(7, 6, 10, 10)).toBe('won');
    expect(challengeResult(7, 8)).toBe('lost');
  });

  it('compares percentage, not raw score, when totals differ', () => {
    // 7/8 (87.5%) beats 8/10 (80%) even though the raw score is lower.
    expect(challengeResult(7, 8, 8, 10)).toBe('won');
    expect(challengeResult(8, 7, 10, 8)).toBe('lost');
  });

  it('is tied on equal percentage even with different totals', () => {
    expect(challengeResult(4, 8, 8, 16)).toBe('tied');
  });
});

describe('describeChallengeResult', () => {
  it('builds the structured "You: X/N, Them: Y/N — verdict" sentence once both have played', () => {
    expect(describeChallengeResult({
      myName: 'You', myScore: 8, otherName: 'Aoife', otherScore: 6, total: 10,
    })).toBe('You: 8/10, Aoife: 6/10 — you won!');
  });

  it('says it is a tie when scores are equal', () => {
    expect(describeChallengeResult({
      myName: 'You', myScore: 5, otherName: 'Aoife', otherScore: 5, total: 10,
    })).toBe("You: 5/10, Aoife: 5/10 — it's a tie!");
  });

  it('prompts me to play when only the other side has a score', () => {
    expect(describeChallengeResult({
      myName: 'You', myScore: null, otherName: 'Aoife', otherScore: 6, total: 10,
    })).toBe('Aoife scored 6/10 — your turn.');
  });

  it('says it is waiting on the other side when only I have played', () => {
    expect(describeChallengeResult({
      myName: 'You', myScore: 8, otherName: 'Aoife', otherScore: null, total: 10,
    })).toBe('You scored 8/10 — waiting on Aoife.');
  });

  it('says neither has played when both scores are unset', () => {
    expect(describeChallengeResult({ myName: 'You', myScore: null, otherName: 'Aoife', otherScore: null, total: 10 }))
      .toBe('Neither of you has played yet.');
  });

  it('shows each side\'s own total when they differ, rather than one shared total', () => {
    expect(describeChallengeResult({
      myName: 'You', myScore: 7, otherName: 'Aoife', otherScore: 8, myTotal: 8, otherTotal: 10,
    })).toBe('You: 7/8, Aoife: 8/10 — you won!');
  });
});
