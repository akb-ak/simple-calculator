/**
 * "Beat my score" challenges between friends (Trello So4): challenge a friend
 * to the same 10 cards, played asynchronously (never live, never chat — just
 * a structured record of two scores), then compare. New top-level Firestore
 * collection `challenges/{id}`, because a challenge is a genuinely two-party
 * shared record with no simpler per-owner equivalent (unlike the friend
 * streaks in social.js, which deliberately avoided one).
 *
 *  challenges/{id} — { fromUid, toUid, users:[fromUid,toUid].sort(),
 *                       subjectId, topicId?, cardKeys, status,
 *                       fromScore, toScore, createdAt, updatedAt }
 *
 * `cardKeys` has no per-account meaning: a flashcard's own Firestore id is
 * private to the account that owns it, so it can't name "the same card" for
 * the other side of a challenge. Instead this reuses the fingerprint
 * cardReports.js already built for exactly this cross-account identity
 * problem — a library deck id plus the normalised question text — since
 * library cards are the only ones copied verbatim into every importing
 * student's own flashcards (see DataContext's importLibraryDeck). A
 * user-made card has no such twin on the other side, so it can never be
 * part of a challenge.
 */
import {
  collection, doc, addDoc, deleteDoc, getDoc, onSnapshot, query, where,
  updateDoc, serverTimestamp,
} from 'firebase/firestore';
import { db } from '../firebase.js';
import { frontKey } from './cardReports.js';

export const CHALLENGE_CARD_COUNT = 10;
// Same floor as BossRound's own "is this even worth playing" check.
export const CHALLENGE_MIN_CARDS = 4;

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * The stable, cross-account identity of a card: null for a user-made card
 * (no libraryItemId), which can therefore never appear in a challenge.
 */
export const challengeCardKey = (card) =>
  card?.libraryItemId ? `${card.libraryItemId}::${frontKey(card.front)}` : null;

/** This account's library-sourced cards for a subject — the only pool a
 * challenge can be built from (see module comment). */
export function challengeableCards(flashcards, subjectId) {
  return (flashcards || []).filter((c) => c.subjectId === subjectId && !!c.libraryItemId);
}

/** Up to `count` cards for `subjectId`, shuffled — the set a NEW challenge
 * pins as `cardKeys` via challengeCardKey(). */
export function pickChallengeCards(flashcards, subjectId, count = CHALLENGE_CARD_COUNT) {
  return shuffle(challengeableCards(flashcards, subjectId)).slice(0, count);
}

/**
 * Resolve a challenge's `cardKeys` back to THIS account's own flashcard
 * objects, in the key order the challenge was created with. A key with no
 * match on this side (the subject was never added here, or the library
 * content has since changed) is simply dropped — callers decide what to do
 * with a shortfall rather than this throwing, same spirit as the mutual
 * streak reading an absent friend field as "no streak" rather than an error.
 */
export function resolveChallengeCards(flashcards, cardKeys) {
  const byKey = new Map();
  for (const c of flashcards || []) {
    const k = challengeCardKey(c);
    if (k && !byKey.has(k)) byKey.set(k, c);
  }
  return (cardKeys || []).map((k) => byKey.get(k)).filter(Boolean);
}

/**
 * 'won' | 'lost' | 'tied' | 'pending' from one side's score against the
 * other's. Call with (fromScore, toScore) for the challenger's own result, or
 * swap the two arguments for the recipient's — same two numbers, the other
 * point of view.
 *
 * myTotal/otherTotal are optional and only matter when they differ: the
 * library can change between a challenge's creation and either side playing
 * it (cardKeys resolves to fewer cards on one side), so two raw scores out
 * of different totals aren't comparable — compare percentage instead. Omit
 * them, or pass equal totals, and this is exactly the old raw-score compare.
 */
export function challengeResult(myScore, otherScore, myTotal, otherTotal) {
  if (myScore == null || otherScore == null) return 'pending';
  if (myTotal && otherTotal && myTotal !== otherTotal) {
    const myPct = myScore / myTotal;
    const otherPct = otherScore / otherTotal;
    if (myPct > otherPct) return 'won';
    if (myPct < otherPct) return 'lost';
    return 'tied';
  }
  if (myScore > otherScore) return 'won';
  if (myScore < otherScore) return 'lost';
  return 'tied';
}

/**
 * The one "message" a challenge ever shows: a structured sentence built only
 * from the two scores and the two names already on screen elsewhere (never
 * free text — Trello So4's whole reason to exist). Safe to call at any point
 * in the challenge's life, including before either side has played.
 *
 * myTotal/otherTotal default to the shared `total` (the usual case, both
 * sides played the same card count) but can be passed separately so a
 * shortfall on one side — see challengeResult — shows up as "7/8" rather
 * than silently being compared as if it were out of the same 10.
 */
export function describeChallengeResult({
  myName, myScore, otherName, otherScore, total, myTotal = total, otherTotal = total,
}) {
  const me = myName || 'You';
  const them = otherName || 'They';
  if (myScore == null && otherScore == null) return 'Neither of you has played yet.';
  if (myScore == null) return `${them} scored ${otherScore}/${otherTotal} — your turn.`;
  if (otherScore == null) return `You scored ${myScore}/${myTotal} — waiting on ${them}.`;
  const result = challengeResult(myScore, otherScore, myTotal, otherTotal);
  const verdict = result === 'won' ? 'you won!' : result === 'lost' ? 'you lost.' : "it's a tie!";
  return `You: ${myScore}/${myTotal}, ${them}: ${otherScore}/${otherTotal} — ${verdict}`;
}

/**
 * Open a challenge. Only the challenger can create one (and only as
 * themselves — see firestore.rules), naming any other uid as the recipient;
 * no pre-approval is needed to open one, same as a friend request. Scores
 * start unset; the recipient has to accept before either side can submit one
 * (see submitChallengeScore) — a deliberate, simple three-step lifecycle
 * (create / accept / submit), not something either side can shortcut.
 */
export function createChallenge(fromUid, toUid, subjectId, cardKeys, topicId) {
  if (!fromUid || !toUid || fromUid === toUid) throw new Error('Pick a friend to challenge.');
  if (!subjectId) throw new Error('Pick a subject to challenge them on.');
  if (!Array.isArray(cardKeys) || cardKeys.length === 0) {
    throw new Error("You don't have enough cards in that subject yet to challenge with.");
  }
  const payload = {
    fromUid, toUid, users: [fromUid, toUid].sort(),
    subjectId, cardKeys: cardKeys.slice(0, CHALLENGE_CARD_COUNT),
    status: 'pending', fromScore: null, toScore: null,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  };
  if (topicId) payload.topicId = topicId;
  return addDoc(collection(db, 'challenges'), payload);
}

/** The recipient accepts a pending challenge, opening it up for either side
 * to play. Mirrors friendships' acceptRequest. */
export const acceptChallenge = (id) =>
  updateDoc(doc(db, `challenges/${id}`), { status: 'accepted', updatedAt: serverTimestamp() });

/** Decline a pending challenge, or clear away a finished one. Mirrors
 * friendships' removeFriendship — either side can always do this. */
export const removeChallenge = (id) => deleteDoc(doc(db, `challenges/${id}`));

/**
 * Submit MY score for a challenge I'm part of. Reads the doc first (rather
 * than trusting a passed-in copy) so this can't be tricked into writing the
 * wrong field, or writing one twice, by stale local state. Throws a
 * human-readable message on anything that shouldn't be possible from the UI,
 * the same pattern sendEncouragement() uses for its own throttle errors.
 *
 * `total` is how many cards I actually resolved and played (see
 * resolveChallengeCards) — usually cardKeys.length, but can be fewer if the
 * library changed since the challenge was created. Stored alongside the
 * score (fromTotal/toTotal) so a shortfall shows up instead of being
 * compared as if everyone played the same count (see describeChallengeResult).
 * Optional, and retried without it on a permission error: firestore.rules
 * has to allow the new field before this can write it, and that's a manual
 * deploy (see ROUTINE.md), so an older ruleset must not break scoring.
 */
export async function submitChallengeScore(challengeId, uid, score, total) {
  const ref = doc(db, `challenges/${challengeId}`);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error('This challenge no longer exists.');
  const data = snap.data();
  const isFrom = uid === data.fromUid;
  const isTo = uid === data.toUid;
  if (!isFrom && !isTo) throw new Error("You're not part of this challenge.");
  if (data.status !== 'accepted') throw new Error('This challenge has not been accepted yet.');
  const field = isFrom ? 'fromScore' : 'toScore';
  if (data[field] != null) throw new Error("You've already submitted a score for this challenge.");
  const otherScore = isFrom ? data.toScore : data.fromScore;
  const status = otherScore != null ? 'completed' : 'accepted';
  const base = { [field]: score, status, updatedAt: serverTimestamp() };
  if (total == null) return updateDoc(ref, base);
  try {
    await updateDoc(ref, { ...base, [isFrom ? 'fromTotal' : 'toTotal']: total });
  } catch (e) {
    if (e?.code !== 'permission-denied') throw e;
    await updateDoc(ref, base);
  }
}

/**
 * Live-subscribe to every challenge involving `uid`, same `users`
 * array-contains shape as watchFriendships. No warm-cache seeding here —
 * unlike friendships/profiles, nothing else on this page mounts the same
 * listener a moment later, so there's no second-mount pause to paper over.
 */
export function watchChallenges(uid, cb) {
  if (!uid) return () => {};
  const q = query(collection(db, 'challenges'), where('users', 'array-contains', uid));
  return onSnapshot(q, (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))), () => cb([]));
}
