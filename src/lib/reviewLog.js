/**
 * Review logging (docs/REVISION_PLAN.md, S5): one record per flashcard answer,
 * batched to the Pi. It's how we'll know whether the app works (recall on cards
 * seen before) and the history FSRS needs to be fitted to a student later.
 *
 * Pure and dependency-free so it can be tested without Firebase; the wiring to
 * the Pi lives in reviewLogClient.js.
 */
const DAY_MS = 86_400_000;

/** The Leitner step every study mode uses: right moves a card up, wrong resets it. */
export const nextBox = (card, correct) => (correct ? Math.min(5, (card.box || 1) + 1) : 1);

/** One log record for an answer to `card`. `confidence` (plan L3) is the
 * student's own "sure / think so / guessing" rating, given before the answer
 * was revealed — null for every mode that doesn't ask. */
export function reviewEntry(card, correct, mode, now = Date.now(), confidence = null) {
  const last = Number(card.lastSeen) || 0;
  return {
    cardId: card.id,
    subjectId: card.subjectId || null,
    mode,
    correct: !!correct,
    confidence: confidence || null,
    answerMs: null,
    prevBox: card.box || 1,
    newBox: nextBox(card, correct),
    elapsedDays: last ? Math.max(0, (now - last) / DAY_MS) : null,
    at: new Date(now).toISOString(),
  };
}

/**
 * Buffer entries and send them in batches: when the buffer fills, after a
 * quiet spell, or when asked (the tab being hidden). A failed send puts the
 * batch back so it goes with the next one; the buffer is capped so a Pi that's
 * down for a day can't grow it without limit.
 */
export function createReviewLogger({
  send, maxBatch = 25, flushMs = 20_000, maxBuffered = 1000,
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (t) => clearTimeout(t),
}) {
  let buffer = [];
  let timer = null;
  let sending = null;

  async function flush() {
    if (timer) { clearTimer(timer); timer = null; }
    if (sending || !buffer.length) return sending;
    const batch = buffer;
    buffer = [];
    sending = Promise.resolve()
      .then(() => send(batch))
      .catch(() => { buffer = [...batch, ...buffer].slice(-maxBuffered); })
      .finally(() => { sending = null; });
    return sending;
  }

  function log(entry) {
    buffer.push(entry);
    if (buffer.length > maxBuffered) buffer = buffer.slice(-maxBuffered);
    if (buffer.length >= maxBatch) flush();
    else if (!timer) timer = setTimer(flush, flushMs);
  }

  /** Drop everything not yet sent (e.g. the student just opted out). */
  function clear() {
    buffer = [];
    if (timer) { clearTimer(timer); timer = null; }
  }

  return { log, flush, clear, pending: () => buffer.length };
}
