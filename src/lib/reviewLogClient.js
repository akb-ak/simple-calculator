/**
 * The app's one review logger, wired to the Pi (plan S5). piClient is loaded
 * lazily, on the first send: it starts Firebase on import, and every study
 * component imports this module, so a static import would break their tests.
 */
import { createReviewLogger, reviewEntry } from './reviewLog.js';
import { reviewCard } from './cardSchedule.js';

// A Pi that hasn't been updated yet 404s the route: stop for the session
// rather than retry every 20 seconds. Other failures are retried.
let unsupported = false;
export const reviewLogger = createReviewLogger({
  send: async (entries) => {
    if (unsupported) return;
    try {
      const { piPost } = await import('./piClient.js');
      await piPost('/review-log/batch', { entries });
    } catch (e) {
      if (/→ 404/.test(e?.message || '')) { unsupported = true; return; }
      throw e;
    }
  },
});

// Send what's buffered when the student switches away or closes the tab.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') reviewLogger.flush();
  });
}

/**
 * Grade a card: schedule when it comes back, and log the answer. Every study
 * mode goes through here, so the schedule and the log can't drift apart.
 *
 * `daysToExam` lets the schedule tighten as a subject's exam approaches
 * (plan S3); callers that don't know the date simply don't pass it.
 * `rating` lets a mode offer FSRS's Hard/Easy grades instead of always
 * Good on a correct answer (plan S1's deferred half) — see cardSchedule.js's
 * reviewCard for why this doesn't change the logged `correct` or XP/streaks.
 */
export function gradeCard(updateFlashcard, card, correct, mode,
                          { daysToExam = null, confidence = null, rating = null } = {}) {
  // `confidence` is what the student said before the reveal (plan L3) and is
  // logged, not scheduled on. `rating` is an explicit Hard/Easy where a mode
  // offers one, and only the scheduler uses it. Modes that offer neither pass
  // neither, and behave exactly as before.
  const entry = reviewEntry(card, correct, mode, Date.now(), confidence);
  updateFlashcard(card.id, reviewCard(card, correct, { now: new Date(entry.at), daysToExam, rating }));
  reviewLogger.log(entry);
}
