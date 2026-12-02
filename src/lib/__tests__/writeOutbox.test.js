// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

// piClient starts Firebase on import, so it is mocked rather than loaded.
const piPut = vi.fn();
const piPost = vi.fn();
vi.mock('../piClient.js', () => ({
  piPut: (...a) => piPut(...a),
  piPost: (...a) => piPost(...a),
}));

const {
  enqueueWrite, readOutbox, outboxSize, clearOutbox, flushOutbox, sendOrQueue,
} = await import('../writeOutbox.js');

/** The shape piClient.js throws: status 0 for "never reached the Pi". */
function piError(status) {
  const e = new Error(`Pi API PUT /x → ${status}`);
  e.status = status;
  e.retryable = status === 0 || status >= 500 || status === 408 || status === 429;
  return e;
}

beforeEach(() => {
  clearOutbox();
  piPut.mockReset();
  piPost.mockReset();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('sendOrQueue', () => {
  it('sends straight through when the Pi answers, queuing nothing', async () => {
    piPut.mockResolvedValue({});
    expect(await sendOrQueue('PUT', '/flashcards/a', { due: 1 })).toBe(true);
    expect(piPut).toHaveBeenCalledWith('/flashcards/a', { due: 1 });
    expect(outboxSize()).toBe(0);
  });

  it('keeps the write when the Pi is unreachable, and does not throw', async () => {
    piPut.mockRejectedValue(piError(0));
    await expect(sendOrQueue('PUT', '/flashcards/a', { due: 1 })).resolves.toBe(false);
    expect(readOutbox()).toEqual([
      expect.objectContaining({ method: 'PUT', path: '/flashcards/a', body: { due: 1 } }),
    ]);
  });

  it('does not queue a write the Pi refused outright', async () => {
    // A 403 would retry forever: the card is gone, or is not this user's.
    piPut.mockRejectedValue(piError(403));
    await sendOrQueue('PUT', '/flashcards/a', { due: 1 });
    expect(outboxSize()).toBe(0);
  });

  it('queues a 5xx, because the Pi itself failed rather than the request', async () => {
    piPut.mockRejectedValue(piError(530));
    await sendOrQueue('PUT', '/flashcards/a', { due: 1 });
    expect(outboxSize()).toBe(1);
  });
});

describe('enqueueWrite', () => {
  it('merges repeated PUTs to one path instead of stacking stale schedules', async () => {
    enqueueWrite('PUT', '/flashcards/a', { due: 1, reps: 1 });
    enqueueWrite('PUT', '/flashcards/a', { due: 2, reps: 2 });
    const out = readOutbox();
    expect(out).toHaveLength(1);
    expect(out[0].body).toEqual({ due: 2, reps: 2 });
  });

  it('keeps writes to different paths separate', () => {
    enqueueWrite('PUT', '/flashcards/a', { due: 1 });
    enqueueWrite('PUT', '/flashcards/b', { due: 1 });
    expect(outboxSize()).toBe(2);
  });

  it('does not merge POSTs, which are not idempotent', () => {
    enqueueWrite('POST', '/review-log/batch', { entries: [1] });
    enqueueWrite('POST', '/review-log/batch', { entries: [2] });
    expect(outboxSize()).toBe(2);
  });
});

describe('flushOutbox', () => {
  it('sends everything once the Pi is back and empties the queue', async () => {
    enqueueWrite('PUT', '/flashcards/a', { due: 1 });
    enqueueWrite('PUT', '/flashcards/b', { due: 2 });
    piPut.mockResolvedValue({});
    const r = await flushOutbox();
    expect(r).toEqual({ sent: 2, left: 0 });
    expect(outboxSize()).toBe(0);
  });

  it('stops at the first unreachable write rather than burning timeouts', async () => {
    enqueueWrite('PUT', '/flashcards/a', { due: 1 });
    enqueueWrite('PUT', '/flashcards/b', { due: 2 });
    piPut.mockRejectedValue(piError(0));
    const r = await flushOutbox();
    expect(r.sent).toBe(0);
    expect(piPut).toHaveBeenCalledTimes(1);   // not both
    expect(outboxSize()).toBe(2);             // nothing dropped
  });

  it('drops a write the Pi permanently refuses and carries on', async () => {
    enqueueWrite('PUT', '/flashcards/gone', { due: 1 });
    enqueueWrite('PUT', '/flashcards/ok', { due: 2 });
    piPut.mockRejectedValueOnce(piError(404)).mockResolvedValueOnce({});
    const r = await flushOutbox();
    expect(r).toEqual({ sent: 1, left: 0 });
  });

  it('is a no-op on an empty queue', async () => {
    expect(await flushOutbox()).toEqual({ sent: 0, left: 0 });
    expect(piPut).not.toHaveBeenCalled();
  });

  it('survives corrupt storage instead of throwing', async () => {
    localStorage.setItem('revizenai.outbox.v1', 'not json');
    expect(readOutbox()).toEqual([]);
    expect(await flushOutbox()).toEqual({ sent: 0, left: 0 });
  });
});
