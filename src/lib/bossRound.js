/**
 * Weekly 'boss round' (plan L6): a mixed quiz across everything reviewed
 * this week, with last week's score to beat — interleaved, cumulative
 * retrieval dressed as a game, reinforcing the whole week rather than one
 * session.
 *
 * Purely local (like MatchView's own best-time, lib/flashcardProgress.js's
 * pattern): this is a fun side quest, not a record worth a Pi round trip.
 */
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const MAX_CARDS = 25;
const MIN_CARDS = 4; // QuizView's own floor for a playable round

const storageKey = (uid) => `revizenai:bossRound:${uid || 'anon'}`;

/** A week identifier that changes every 7 days from a fixed epoch. Not
 * calendar-week-aligned — just stable and comparable week to week. */
export function weekKey(now = Date.now()) {
  return String(Math.floor(now / WEEK_MS));
}

/** Cards actually reviewed in the last 7 days — the pool a boss round draws from. */
export function cardsThisWeek(flashcards, now = Date.now()) {
  const cutoff = now - WEEK_MS;
  return flashcards.filter((c) => c.lastSeen && c.lastSeen >= cutoff);
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Up to MAX_CARDS of this week's reviewed cards, shuffled across subjects. */
export function pickBossRoundCards(flashcards, now = Date.now()) {
  return shuffle(cardsThisWeek(flashcards, now)).slice(0, MAX_CARDS);
}

export const canPlayBossRound = (flashcards, now = Date.now()) =>
  cardsThisWeek(flashcards, now).length >= MIN_CARDS;

function loadHistory(uid) {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(uid)));
    return Array.isArray(raw?.history) ? raw.history : [];
  } catch { return []; }
}

function saveHistory(uid, history) {
  try { localStorage.setItem(storageKey(uid), JSON.stringify({ history: history.slice(-2) })); }
  catch { /* storage off (private window, quota) — the round still plays, just isn't remembered */ }
}

/** The most recent record from a week other than the current one — the
 * score this week's round is actually trying to beat. saveHistory appends
 * (oldest first), so a plain .find() returned the OLDER of the two stored
 * weeks whenever neither matched the current week — .findLast reads from
 * the recent end instead. */
export function scoreToBeat(uid, now = Date.now()) {
  const wk = weekKey(now);
  return loadHistory(uid).findLast((h) => h.weekKey !== wk) || null;
}

/** This week's own record, if the round has already been played. */
export function thisWeekRecord(uid, now = Date.now()) {
  const wk = weekKey(now);
  return loadHistory(uid).find((h) => h.weekKey === wk) || null;
}

/** Record a completed round. Replaying the same week overwrites that week's
 * own attempt rather than stacking up duplicates — last week's score (the
 * one being beaten) is untouched either way. */
export function recordBossRound(uid, got, total, now = Date.now()) {
  const wk = weekKey(now);
  const history = loadHistory(uid).filter((h) => h.weekKey !== wk);
  history.push({ weekKey: wk, got, total });
  saveHistory(uid, history);
}
