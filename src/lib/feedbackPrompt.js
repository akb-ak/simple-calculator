/**
 * The once-a-week "got a suggestion?" prompt.
 *
 * This is what replaced the daily donation pop-up (Trello #185). The app only
 * gets to interrupt someone so many times before they stop reading the dialog
 * at all, so that budget is spent on the ask that gives something back — the
 * donate button is made loud instead (see `components/DonateButton.jsx`).
 *
 * localStorage rather than sessionStorage or a settings field: it has to
 * outlive the tab (or every new tab re-prompts), and it is per-device noise
 * control rather than user data worth syncing to the Pi.
 */

const KEY = 'revizenai.feedbackPromptAt';

/** Timestamps, not calendar days — "once a week" shouldn't shift with midnight. */
export const PROMPT_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

function read() {
  try {
    const n = Number(localStorage.getItem(KEY));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch { return null; }
}

function write(ts) {
  try { localStorage.setItem(KEY, String(ts)); } catch { /* private mode, prompt again next time */ }
}

/**
 * Whether the weekly ask is due.
 *
 * A first-ever visit does NOT prompt — it seeds the clock, so the first ask
 * lands after a week of real use. Someone who opened the app five minutes ago
 * has no suggestions to give, and asking them anyway is how a dialog teaches
 * people to dismiss it unread.
 */
export function feedbackPromptDue(now = Date.now()) {
  const last = read();
  if (last === null) { write(now); return false; }
  // A stored time in the future means the clock moved backwards (travel, a
  // manual set). Left alone that parks the prompt for weeks, so treat it as due
  // and let the answer re-seed a sane timestamp.
  if (last > now) return true;
  return now - last >= PROMPT_INTERVAL_MS;
}

/**
 * Restart the week. Called when the prompt opens rather than when it is
 * answered — a dismissed ask is still an ask, and re-asking tomorrow because
 * they said nothing is exactly the behaviour this replaced.
 */
export function markFeedbackPromptSeen(now = Date.now()) { write(now); }
