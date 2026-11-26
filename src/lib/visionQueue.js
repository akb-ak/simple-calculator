/**
 * Scheduling for the SPARK vision pass (Trello #157).
 *
 * Kept out of ai.js on purpose: ai.js starts Firebase on import, which throws
 * in CI where there's no API key, so nothing in there can be unit-tested.
 * Everything here is pure and tested.
 */

/**
 * At most `perMinute` request starts in any rolling window, shared by every
 * worker. The old code slept a flat 1.2s after each page, per worker: that
 * throttled slow runs for no reason and still let fast runs blow straight
 * through the free tier's per-minute cap. `now` and `sleep` are injectable so
 * the tests can run on a fake clock.
 */
export function createRateLimiter({
  perMinute,
  windowMs = 60_000,
  now = () => Date.now(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  const starts = [];
  let chain = Promise.resolve();

  async function take() {
    for (;;) {
      const t = now();
      while (starts.length && t - starts[0] >= windowMs) starts.shift();
      if (starts.length < perMinute) { starts.push(t); return; }
      await sleep(windowMs - (t - starts[0]) + 5);
    }
  }

  // Acquisitions are serialised, so two workers can never both see the same
  // free slot and start at once.
  return { acquire: () => (chain = chain.then(take)) };
}

/** Split into groups of `size`; the last group may be short. */
export function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += Math.max(1, size)) out.push(arr.slice(i, i + Math.max(1, size)));
  return out;
}

// Worth trying the next model rather than giving up on the page. 402 is new:
// it's what a model that has stopped being free returns, and it used to throw
// straight out, which SKIPPED that page's questions instead of failing over.
// 408 is our own client-side timeout. 0 is a request with no readable response
// at all, and 524 is Cloudflare's timeout: both are what one slow model looks
// like from the browser, and the next model may well answer.
export const FAILOVER_STATUSES = new Set([0, 400, 402, 404, 408, 415, 429, 500, 502, 503, 504, 524]);

// A model that says it doesn't exist or isn't free any more won't change its
// mind halfway through a paper, so stop asking it.
const DEAD_STATUSES = new Set([402, 404]);

// Some models on OpenRouter's free list refuse ordinary API calls with a 403:
// "thinkingmachines/inkling:free is only available on agentic harnesses".
// That is the MODEL saying no, not our key being rejected, so it should fail
// over to the next model (and never be asked again) rather than stop the
// feature, which is what a 403 otherwise means.
const MODEL_REFUSED = /only available on|not available (?:on|for|to)|unavailable for|no endpoints found|model not available|requires a paid|is not available/i;

/** True when this error is one model refusing, not our credentials failing. */
export function isModelRefusal(error) {
  if (!error) return false;
  if (DEAD_STATUSES.has(error.status)) return true;
  return error.status === 403 && MODEL_REFUSED.test(String(error.message || ''));
}

/** Should we try the next model? Model refusals included. */
export const shouldFailover = (error) =>
  FAILOVER_STATUSES.has(error?.status) || isModelRefusal(error);

/**
 * Which vision model to try, in what order, for the rest of this run.
 *
 * Sticky: once a model works, later requests try it first instead of walking
 * the list from the top and sleeping after every failure again. Dead: a model
 * that 402s or 404s is dropped for the run.
 */
export function createModelPicker(models) {
  const dead = new Set();
  let winner = null;
  return {
    order() {
      const alive = models.filter((m) => !dead.has(m));
      return winner && alive.includes(winner) ? [winner, ...alive.filter((m) => m !== winner)] : alive;
    },
    win(model) { winner = model; },
    fail(model, status, error) {
      if (DEAD_STATUSES.has(status) || isModelRefusal(error || { status })) dead.add(model);
      if (winner === model) winner = null;
    },
    dead: () => [...dead],
  };
}

/** Run `worker` over `items` with at most `concurrency` in flight. Results keep input order. */
export async function runPool(items, worker, concurrency) {
  const results = new Array(items.length);
  let next = 0;
  async function lane() {
    while (next < items.length) {
      const i = next++;
      results[i] = await worker(items[i], i);
    }
  }
  const lanes = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: lanes }, lane));
  return results;
}

/** "38s", "1m 52s". */
export function formatDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}
