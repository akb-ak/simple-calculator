/**
 * XP + levelling — a single, honest measure of how much a student has actually
 * LEARNT, so the leaderboard ranks mastery rather than raw time spent.
 *
 * Design (per the brief):
 *  • Past-paper marks are the strongest signal — XP scales with marks *earned*,
 *    not questions merely attempted. Getting 5/6 beats getting 1/6.
 *  • Flashcards reward getting cards RIGHT; quiz (recall) is worth more than a
 *    self-graded flip, and matching (easiest) the least.
 *  • "Learnt stuff" is rewarded via the Leitner box each card sits in. The
 *    marginal XP for pushing a card one box further DIMINISHES — most of the
 *    reward is in the early climb from "new" to "known", and a fully-mastered
 *    card stops paying out. That mirrors how the review burden itself tapers off
 *    as a card is learnt.
 *
 * Everything is a pure function of data we already store (attempts,
 * flashcardSessions, flashcards), so XP is fully retroactive — no migration, no
 * per-event logging, and it can never drift out of sync with the real history.
 */

// ── weights ───────────────────────────────────────────────────────────────────
const PAPER_XP_PER_MARK   = 8; // each mark awarded in a marked attempt
const FLASH_XP_PER_CORRECT = 4; // flip-card judged "got it"
const QUIZ_XP_PER_CORRECT  = 6; // multiple-choice recall (harder → more)
const LEARN_XP_PER_CARD    = 10; // adaptive: recognised AND produced before it counts
const WRITE_XP_PER_CORRECT = 9; // typed from memory (production, not recognition)
const MATCH_XP_PER_PAIR    = 2; // matching pairs (easiest → least)

// Cumulative mastery XP a card is worth for having REACHED a given Leitner box.
// Index = box (1 = brand new, higher = better learnt). Note the diminishing
// steps: 1→2 = +12, 2→3 = +8, 3→4 = +6, 4→5 = +4. Learning pays; grinding a
// card you already know barely moves the needle.
const BOX_MASTERY_XP = [0, 0, 12, 20, 26, 30];

/** Cumulative mastery XP for a card currently in Leitner `box`. */
export function masteryXp(box) {
  const b = Math.max(1, Math.min(BOX_MASTERY_XP.length - 1, Math.round(box || 1)));
  return BOX_MASTERY_XP[b];
}

/**
 * Total lifetime XP from a user's stored history.
 * @param {{attempts?:Array, flashcardSessions?:Array, flashcards?:Array}} data
 * @returns {number} rounded XP
 */
export function computeXp({ attempts = [], flashcardSessions = [], flashcards = [], bonus = 0 } = {}) {
  // Admin grants (pi-daemon/grant_xp.py) arrive as settings.bonusXp.
  let xp = Math.max(0, Number(bonus) || 0);

  // 1 — past-paper marks earned (direct correctness signal).
  for (const a of attempts) xp += (a.awarded || 0) * PAPER_XP_PER_MARK;

  // 2 — flashcard / quiz / match correctness.
  for (const s of flashcardSessions) {
    const got = s.got || 0;
    if (s.mode === 'quiz') xp += got * QUIZ_XP_PER_CORRECT;
    else if (s.mode === 'write') xp += got * WRITE_XP_PER_CORRECT;
    else if (s.mode === 'learn') xp += got * LEARN_XP_PER_CARD;
    else if (s.mode === 'match') xp += got * MATCH_XP_PER_PAIR;
    else xp += got * FLASH_XP_PER_CORRECT;
  }

  // 3 — durable mastery (diminishing per extra review).
  for (const c of flashcards) xp += masteryXp(c.box);

  return Math.round(xp);
}

/**
 * Monday-start date (YYYY-MM-DD, local time) for whichever week `now` falls
 * in — the reset boundary for the weekly league (plan So2). Used both to
 * filter this week's activity and as the stamp a public profile carries, so
 * a leaderboard can tell a genuinely-updated-this-week score from a stale
 * one nobody's refreshed since last week.
 */
export function weekStartDate(now = new Date()) {
  const d = new Date(now);
  const day = (d.getDay() + 6) % 7; // Monday = 0 .. Sunday = 6
  d.setDate(d.getDate() - day);
  d.setHours(0, 0, 0, 0);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * XP earned from activity dated this week only (plan So2) — the weekly
 * league figure, as opposed to computeXp's lifetime total. Deliberately
 * excludes mastery XP (3, above): that's a standing reward for a card's
 * current box, not tied to any date, so it has no "this week" to count.
 * @param {{attempts?:Array, flashcardSessions?:Array}} data
 */
export function computeWeeklyXp({ attempts = [], flashcardSessions = [] } = {}, now = new Date()) {
  const start = weekStartDate(now);
  let xp = 0;
  for (const a of attempts) if (a.date >= start) xp += (a.awarded || 0) * PAPER_XP_PER_MARK;
  for (const s of flashcardSessions) {
    if (s.date < start) continue;
    const got = s.got || 0;
    if (s.mode === 'quiz') xp += got * QUIZ_XP_PER_CORRECT;
    else if (s.mode === 'write') xp += got * WRITE_XP_PER_CORRECT;
    else if (s.mode === 'learn') xp += got * LEARN_XP_PER_CARD;
    else if (s.mode === 'match') xp += got * MATCH_XP_PER_PAIR;
    else xp += got * FLASH_XP_PER_CORRECT;
  }
  return Math.round(xp);
}

/**
 * Flashcards reviewed this week, regardless of right/wrong (plan So1's shared
 * group goal, "300 cards this week" — a volume target, unlike weeklyXp which
 * only rewards correct answers). Mirrors computeWeeklyXp's date filtering.
 */
export function computeWeeklyCards({ flashcardSessions = [] } = {}, now = new Date()) {
  const start = weekStartDate(now);
  return flashcardSessions.reduce((a, s) => a + (s?.date >= start ? (Number(s.total) || 0) : 0), 0);
}

// ── per-session XP (the "activity" portion, for an instant +XP reward) ────────
/** XP earned from marks scored in one past-paper session. */
export const xpForMarks = (marks) => Math.round(Math.max(0, marks || 0) * PAPER_XP_PER_MARK);

/** XP earned from cards got right in one flashcard/quiz/match session. */
export function xpForCards(mode, got) {
  const g = Math.max(0, got || 0);
  if (mode === 'quiz') return g * QUIZ_XP_PER_CORRECT;
  if (mode === 'write') return g * WRITE_XP_PER_CORRECT;
  if (mode === 'learn') return g * LEARN_XP_PER_CARD;
  if (mode === 'match') return g * MATCH_XP_PER_PAIR;
  return g * FLASH_XP_PER_CORRECT;
}

// ── levels ──────────────────────────────────────────────────────────────────
// Triangular curve: the jump from level L to L+1 costs LEVEL_STEP·L XP, so early
// levels come fast and later ones take real work.
const LEVEL_STEP = 60;
const cumForLevel = (L) => (LEVEL_STEP * (L - 1) * L) / 2; // XP needed to REACH level L

const RANKS = [
  [1, 'Rookie'], [5, 'Apprentice'], [10, 'Scholar'], [18, 'Honours'],
  [28, 'Distinction'], [40, 'Mastermind'], [60, 'Legend'],
];

/** Rank title for a level. */
export function rankTitle(level) {
  let title = RANKS[0][1];
  for (const [lvl, name] of RANKS) if (level >= lvl) title = name;
  return title;
}

/**
 * Resolve XP into level + progress.
 * @returns {{level, xp, intoLevel, span, toNext, pct, title}}
 */
export function levelInfo(xp) {
  const x = Math.max(0, Math.round(xp || 0));
  let level = 1;
  while (cumForLevel(level + 1) <= x) level++;
  const base = cumForLevel(level);
  const next = cumForLevel(level + 1);
  const span = next - base;
  const intoLevel = x - base;
  return {
    level, xp: x,
    intoLevel, span, toNext: next - x,
    pct: span ? Math.round((intoLevel / span) * 100) : 0,
    title: rankTitle(level),
  };
}
