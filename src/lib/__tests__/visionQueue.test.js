import { describe, it, expect } from 'vitest';
import {
  createRateLimiter, chunk, createModelPicker, runPool, formatDuration,
  FAILOVER_STATUSES, isModelRefusal, shouldFailover,
} from '../visionQueue.js';

/** A clock that only moves when the code under test sleeps. */
function fakeClock() {
  let t = 0;
  return {
    now: () => t,
    sleep: (ms) => { t += ms; return Promise.resolve(); },
    get time() { return t; },
  };
}

describe('createRateLimiter', () => {
  it('lets requests through up to the limit without waiting', async () => {
    const c = fakeClock();
    const lim = createRateLimiter({ perMinute: 3, now: c.now, sleep: c.sleep });
    await lim.acquire(); await lim.acquire(); await lim.acquire();
    expect(c.time).toBe(0);
  });

  it('holds the next request until the window frees up', async () => {
    const c = fakeClock();
    const lim = createRateLimiter({ perMinute: 2, now: c.now, sleep: c.sleep });
    await lim.acquire(); await lim.acquire();
    await lim.acquire();
    expect(c.time).toBeGreaterThanOrEqual(60_000);
  });

  it('never lets two concurrent workers take the same slot', async () => {
    const c = fakeClock();
    const lim = createRateLimiter({ perMinute: 2, now: c.now, sleep: c.sleep });
    const starts = [];
    await Promise.all([1, 2, 3, 4].map(async () => { await lim.acquire(); starts.push(c.time); }));
    // Two in the first window, two in the next: never three inside 60s.
    expect(starts.filter((t) => t < 60_000)).toHaveLength(2);
  });
});

describe('chunk', () => {
  it('groups pages, leaving a short last group', () => {
    expect(chunk([1, 2, 3, 4, 5, 6, 7], 3)).toEqual([[1, 2, 3], [4, 5, 6], [7]]);
    expect(chunk([], 3)).toEqual([]);
  });
});

describe('createModelPicker', () => {
  const models = ['a', 'b', 'c'];

  it('tries the model that last worked first', () => {
    const p = createModelPicker(models);
    p.win('c');
    expect(p.order()).toEqual(['c', 'a', 'b']);
  });

  it('drops a model that is no longer free or no longer exists', () => {
    const p = createModelPicker(models);
    p.fail('a', 402);
    p.fail('b', 404);
    expect(p.order()).toEqual(['c']);
    expect(p.dead()).toEqual(['a', 'b']);
  });

  it('keeps a model after a one-off failure like a rate limit', () => {
    const p = createModelPicker(models);
    p.fail('a', 429);
    p.fail('a', 400);
    expect(p.order()).toEqual(['a', 'b', 'c']);
  });

  it('stops preferring a winner that starts failing', () => {
    const p = createModelPicker(models);
    p.win('b');
    p.fail('b', 503);
    expect(p.order()[0]).toBe('a');
  });
});

describe('FAILOVER_STATUSES', () => {
  it('fails over on "not free any more" instead of skipping the page', () => {
    expect(FAILOVER_STATUSES.has(402)).toBe(true);
  });

  it('fails over when one model is too slow to answer at all', () => {
    expect(FAILOVER_STATUSES.has(0)).toBe(true);    // no readable response (CORS-masked 524)
    expect(FAILOVER_STATUSES.has(504)).toBe(true);  // the Pi's own timeout
    expect(FAILOVER_STATUSES.has(524)).toBe(true);  // Cloudflare's
  });

  it('never fails over on an auth problem, which no other model fixes', () => {
    expect(FAILOVER_STATUSES.has(401)).toBe(false);
    expect(FAILOVER_STATUSES.has(403)).toBe(false);
  });
});

describe('runPool', () => {
  it('caps how many run at once and keeps results in order', async () => {
    let inFlight = 0;
    let peak = 0;
    const out = await runPool([1, 2, 3, 4, 5, 6], async (x) => {
      inFlight += 1; peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return x * 10;
    }, 2);
    expect(peak).toBe(2);
    expect(out).toEqual([10, 20, 30, 40, 50, 60]);
  });

  it('copes with fewer items than lanes, and with none', async () => {
    expect(await runPool([7], async (x) => x, 4)).toEqual([7]);
    expect(await runPool([], async (x) => x, 4)).toEqual([]);
  });
});

describe('formatDuration', () => {
  it('reads like a person would say it', () => {
    expect(formatDuration(38_000)).toBe('38s');
    expect(formatDuration(112_000)).toBe('1m 52s');
    expect(formatDuration(-5)).toBe('0s');
  });
});

describe('isModelRefusal / shouldFailover', () => {
  it('treats a model refusing as failover, not an auth failure', () => {
    // OpenRouter, September 2026: a model on the FREE list that plain API
    // calls can't use. It used to stop the whole feature.
    const e = { status: 403, message: 'HTTP 403 {"error":{"message":"thinkingmachines/inkling:free is only available on agentic harnesses."}}' };
    expect(isModelRefusal(e)).toBe(true);
    expect(shouldFailover(e)).toBe(true);
  });

  it('still stops on a real credentials failure', () => {
    const e = { status: 403, message: 'HTTP 403 Forbidden: invalid API key' };
    expect(isModelRefusal(e)).toBe(false);
    expect(shouldFailover(e)).toBe(false);
    expect(shouldFailover({ status: 401, message: 'Unauthorized' })).toBe(false);
  });

  it('drops a refusing model for the rest of the run', () => {
    const p = createModelPicker(['a', 'b']);
    p.fail('a', 403, { status: 403, message: 'a is only available on agentic harnesses' });
    expect(p.order()).toEqual(['b']);
  });
});
