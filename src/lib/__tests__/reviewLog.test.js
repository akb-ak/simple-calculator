import { describe, it, expect } from 'vitest';
import { nextBox, reviewEntry, createReviewLogger } from '../reviewLog.js';

describe('nextBox', () => {
  it('moves a right answer up one box, capped at 5, and resets a wrong one', () => {
    expect(nextBox({ box: 2 }, true)).toBe(3);
    expect(nextBox({ box: 5 }, true)).toBe(5);
    expect(nextBox({}, true)).toBe(2);
    expect(nextBox({ box: 4 }, false)).toBe(1);
  });
});

describe('reviewEntry (plan S5)', () => {
  const now = Date.UTC(2026, 8, 20);

  it('records the box change and days since the card was last seen', () => {
    const e = reviewEntry({ id: 'c', subjectId: 's', box: 3, lastSeen: now - 2.5 * 86_400_000 }, false, 'quiz', now);
    expect(e).toMatchObject({ cardId: 'c', subjectId: 's', mode: 'quiz', correct: false, prevBox: 3, newBox: 1 });
    expect(e.elapsedDays).toBeCloseTo(2.5);
    expect(e.at).toBe(new Date(now).toISOString());
  });

  it('has no elapsed time for a card never seen before', () => {
    expect(reviewEntry({ id: 'c' }, true, 'flashcard', now).elapsedDays).toBeNull();
  });
});

describe('createReviewLogger', () => {
  const manualTimer = () => {
    let fn = null;
    return { setTimer: (f) => { fn = f; return 1; }, clearTimer: () => { fn = null; }, fire: () => fn && fn() };
  };

  it('sends a full batch at once, and a partial one when the timer fires', async () => {
    const sent = [];
    const t = manualTimer();
    const log = createReviewLogger({ send: async (b) => { sent.push(b.length); }, maxBatch: 3, ...t });
    log.log(1); log.log(2); log.log(3);
    await log.flush();
    log.log(4);
    expect(sent).toEqual([3]);
    await t.fire();
    expect(sent).toEqual([3, 1]);
  });

  it('keeps a batch that failed to send and sends it with the next', async () => {
    let fail = true;
    const sent = [];
    const log = createReviewLogger({
      send: async (b) => { if (fail) throw new Error('offline'); sent.push(...b); }, ...manualTimer(),
    });
    log.log('a');
    await log.flush();
    expect(log.pending()).toBe(1);
    fail = false;
    log.log('b');
    await log.flush();
    expect(sent).toEqual(['a', 'b']);
  });

  it('never buffers more than its cap', () => {
    const log = createReviewLogger({ send: () => new Promise(() => {}), maxBatch: 10_000, maxBuffered: 5, ...manualTimer() });
    for (let i = 0; i < 20; i++) log.log(i);
    expect(log.pending()).toBe(5);
  });
});
