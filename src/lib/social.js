/**
 * Friends + leaderboard data layer (top-level Firestore collections, shared
 * across users — distinct from the per-user `users/{uid}` subtree).
 *
 *  publicProfiles/{uid}  — sharable stats card. World-readable to signed-in
 *                          users, writable only by its owner.
 *  friendships/{pairId}  — one doc per relationship. pairId is the two uids
 *                          sorted + joined, so a pair is unique and either side
 *                          can find it. { users:[a,b], status, requestedBy, ts }.
 */
import dayjs from 'dayjs';
import {
  collection, doc, getDoc, getDocs, onSnapshot, query, where, setDoc, updateDoc,
  deleteDoc, serverTimestamp, limit, addDoc, orderBy, runTransaction, documentId,
} from 'firebase/firestore';
import { db } from '../firebase.js';

export const pairId = (a, b) => [a, b].sort().join('__');

// ── Friend streaks (Trello So3) ─────────────────────────────────────────────
// A shared streak between two friends, grown when BOTH studied on the same
// day. A first pass sketched a new `friendStreaks/{pairId}` collection that
// both clients would write to (a race-safe counter transaction, plus rules
// deciding which of two uids may touch a doc neither owns outright) — needless
// risk for a safeguarding-sensitive feature that surfaces one student's
// activity to another. This does it with no new collection and no shared
// writes: each side already exposes its own `recentStudyDays` on the public
// profile doc it already owns (see upsertProfile below), and either friend's
// client intersects the two lists on demand.
//
// The cost of "no shared, permanent state": each side only ever stores this
// many trailing days, so a mutual streak can never be computed higher than
// this window even if the two friends have genuinely kept it going longer.
export const RECENT_STUDY_DAYS_WINDOW = 21;

/**
 * Longest trailing run of calendar days present in BOTH day-lists, ending
 * today or yesterday (so a fresh morning before either side has studied
 * doesn't read as a broken streak, same reasoning as computeStreak() in
 * stats.js). Deliberately much simpler than computeStreak(): there is no
 * freeze bank, no rest days and no repair, because there's no permanent
 * state here to protect — both inputs are rolling windows recomputed fresh
 * on every read, so a gap just ends the run, it never needs bridging.
 *
 * TRADE-OFF: both arrays only ever hold the last RECENT_STUDY_DAYS_WINDOW
 * days (that's all `recentStudyDays` stores), so the result is capped at
 * that window even when the real mutual streak runs longer. That's the
 * price of this design having nothing durable to read it back from — not
 * a bug.
 */
export function computeFriendStreak(myStudyDays, friendRecentStudyDays) {
  const mine = new Set(myStudyDays || []);
  const theirs = new Set(friendRecentStudyDays || []);
  const key = (d) => d.format('YYYY-MM-DD');
  const both = (d) => mine.has(key(d)) && theirs.has(key(d));

  const today = dayjs().startOf('day');
  let cursor = both(today) ? today : today.subtract(1, 'day');
  if (!both(cursor)) return 0;

  let streak = 0;
  while (both(cursor)) { streak += 1; cursor = cursor.subtract(1, 'day'); }
  return streak;
}

// ── In-memory caches (Trello #178) ───────────────────────────────────────────
// There's no Firestore offline persistence (see firebase.js) and long-polling
// makes every cold listen a visible pause. The crew leaderboard is rendered in
// two places — the HQ page and the Crew page — that each set up their own
// listeners, so hopping between them re-fetched everything from scratch. These
// caches let the second mount paint instantly from the last known value while
// the live listener refreshes underneath. Both are keyed by uid, so a second
// account signing in on the same tab never reads the first one's rows.
const friendshipsCache = new Map(); // uid -> [{ id, ...data }]
const profileCache = new Map();     // uid -> data | null

// ── Surviving a reload (Trello #493) ─────────────────────────────────────────
// The maps above only help a second mount in the same session. Every page load
// starts cold, and on a phone the tab is evicted constantly, so in practice
// almost every visit paid the full cost: forced long-polling (firebase.js)
// makes each listen a POST round trip, and the crew's listeners are serial —
// watchProfiles cannot start until watchFriendships has returned the uids it
// needs. Two round trips before the board can paint anything.
//
// Persisting lets a reload paint the last known board immediately AND open the
// profiles listener in parallel with the friendships one, because the friend
// uids are already known. Both listeners still run; this only changes what is
// on screen while they do.
//
// This writes other students' names, photos and scores to disk, which on a
// shared school machine is a real consideration — so it is namespaced by the
// signed-in uid, and clearCrewCache() runs on sign-out (AuthContext). Nothing
// is kept for an account that is not currently signed in.
const CACHE_KEY = 'revizenai.crew.v1';
const CACHE_MAX_PROFILES = 300;   // a cap, so a big crew cannot fill storage
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
let cacheOwner = null;            // uid the persisted cache belongs to

function persist() {
  if (!cacheOwner) return;
  try {
    const profiles = [...profileCache.entries()].slice(-CACHE_MAX_PROFILES);
    localStorage.setItem(CACHE_KEY, JSON.stringify({
      uid: cacheOwner,
      at: Date.now(),
      friendships: [...friendshipsCache.entries()],
      profiles,
    }));
  } catch { /* quota, or a private window: the in-memory caches still work */ }
}

/**
 * Seed the caches from disk for `uid`. Called once the user is known.
 * A payload belonging to anyone else, or older than CACHE_MAX_AGE_MS, is
 * discarded rather than shown.
 */
export function primeCrewCache(uid) {
  if (!uid || cacheOwner === uid) return;
  // Clear memory only. clearCrewCache() also removes the stored payload, which
  // would wipe the very thing this is about to read; a payload belonging to
  // someone else is deleted below, after the uid has been checked.
  friendshipsCache.clear();
  profileCache.clear();
  cacheOwner = uid;
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (!data || data.uid !== uid || Date.now() - (data.at || 0) > CACHE_MAX_AGE_MS) {
      localStorage.removeItem(CACHE_KEY);
      return;
    }
    for (const [k, v] of data.friendships || []) friendshipsCache.set(k, v);
    for (const [k, v] of data.profiles || []) profileCache.set(k, v);
  } catch {
    try { localStorage.removeItem(CACHE_KEY); } catch { /* nothing to remove */ }
  }
}

/** Forget everything, in memory and on disk. Runs on sign-out. */
export function clearCrewCache() {
  friendshipsCache.clear();
  profileCache.clear();
  cacheOwner = null;
  try { localStorage.removeItem(CACHE_KEY); } catch { /* nothing to remove */ }
}

/** Last known friendships for `uid`, or undefined if never fetched this session. */
export const cachedFriendships = (uid) =>
  (uid && friendshipsCache.has(uid) ? friendshipsCache.get(uid) : undefined);

/** Last known profile for `uid` (may be null), or undefined if never fetched. */
export const cachedProfile = (uid) =>
  (uid && profileCache.has(uid) ? profileCache.get(uid) : undefined);

// ── Usernames (Trello #134) ──────────────────────────────────────────────────
// Firestore cannot enforce uniqueness on a field, so the username IS a document
// id in its own collection: usernames/{lowercased}. Claiming is a transaction
// that creates the new doc and deletes the old one, and the rules only allow a
// create when the doc does not already exist — so two people racing for the same
// name cannot both win.
//
// Friendships are keyed by uid pairs, so renaming never touches them.
export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;
export const RENAME_COOLDOWN_DAYS = 7;

// Names that would let someone impersonate the app or its staff.
const RESERVED = new Set([
  'admin', 'administrator', 'support', 'help', 'staff', 'team', 'mod',
  'moderator', 'revizenai', 'revize', 'ccea', 'system', 'root', 'official',
  'null', 'undefined', 'me', 'you',
]);

/**
 * Validate a candidate username. Returns null when fine, else a reason string.
 * Kept deliberately narrow — [a-z0-9_] avoids homoglyph impersonation.
 */
export function validateUsername(name) {
  const n = String(name || '').trim();
  if (n.length < USERNAME_MIN) return `At least ${USERNAME_MIN} characters.`;
  if (n.length > USERNAME_MAX) return `At most ${USERNAME_MAX} characters.`;
  if (!/^[A-Za-z0-9_]+$/.test(n)) return 'Letters, numbers and underscores only.';
  if (/^_|_$/.test(n)) return 'Cannot start or end with an underscore.';
  if (RESERVED.has(n.toLowerCase())) return 'That name is reserved.';
  return null;
}

/** True if nobody currently holds this name. */
export async function isUsernameAvailable(name) {
  const key = String(name || '').trim().toLowerCase();
  if (!key) return false;
  const snap = await getDoc(doc(db, 'usernames', key));
  return !snap.exists();
}

/** ms until the user may rename again, or 0 if they can rename now. */
export function renameCooldownRemaining(profile) {
  const changed = profile?.handleChangedAt;
  if (!changed) return 0;
  const ms = (changed.toMillis ? changed.toMillis() : new Date(changed).getTime());
  const until = ms + RENAME_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
  return Math.max(0, until - Date.now());
}

/**
 * Claim `name` for `uid`, releasing any name they already hold.
 * Throws with a human-readable message when the name is taken or invalid.
 */
export async function claimUsername(uid, name, currentHandle) {
  const problem = validateUsername(name);
  if (problem) throw new Error(problem);

  const display = String(name).trim();
  const key = display.toLowerCase();
  const prev = String(currentHandle || '').trim().toLowerCase();
  if (key === prev) return display; // no-op rename

  await runTransaction(db, async (tx) => {
    const ref = doc(db, 'usernames', key);
    const existing = await tx.get(ref);
    if (existing.exists()) {
      if (existing.data().uid === uid) return; // already ours
      throw new Error('That username is already taken.');
    }
    tx.set(ref, { uid, createdAt: serverTimestamp() });
    // Release the old name so it returns to the pool.
    if (prev && /^[a-z0-9_]+$/.test(prev)) tx.delete(doc(db, 'usernames', prev));
    tx.set(doc(db, `publicProfiles/${uid}`), {
      uid, handle: key, displayHandle: display, handleChangedAt: serverTimestamp(),
    }, { merge: true });
  });
  return display;
}

/**
 * Create/refresh the signed-in user's public profile card.
 * NOTE: `handle` is owned by claimUsername() and is deliberately not writable
 * here — the periodic stats refresh would otherwise overwrite a claimed
 * username with the email local part on every sign-in.
 */
export function upsertProfile(uid, data) {
  const { handle, displayHandle, handleChangedAt, ...safe } = data || {};
  if (!uid) return Promise.resolve();
  return setDoc(doc(db, `publicProfiles/${uid}`), {
    uid, ...safe, updatedAt: serverTimestamp(),
  }, { merge: true }).catch((e) => {
    // The only caller swallows this, and the rules now pin the document's
    // shape — so a rejected write would silently freeze the leaderboard with no
    // sign anything was wrong. Say so rather than failing invisibly.
    console.warn('[profile] publicProfiles write rejected:', e?.code || e?.message);
    throw e;
  });
}

/**
 * Look up a user by their claimed username. Resolves through the authoritative
 * `usernames/{key}` doc (the only place a valid username→uid mapping lives),
 * then reads that user's public profile.
 *
 * Deliberately NOT a query on `publicProfiles.handle`: that field is a stale
 * denormalised copy, and profiles created before the username system still
 * carry an *email* there — so querying it let someone be found by typing a raw
 * email address, which is exactly what usernames replaced (Trello #134).
 * Anything that isn't a syntactically valid username can't match a real user,
 * so it short-circuits without a read.
 *
 * Returns the profile data (always including `uid`), or `{ uid }` if the name
 * is claimed but the profile card hasn't been written yet, or null if nobody
 * holds that name.
 */
export async function findProfileByHandle(handle) {
  const key = String(handle || '').trim().toLowerCase().replace(/^@/, '');
  if (!key || !/^[a-z0-9_]+$/.test(key)) return null;
  const nameSnap = await getDoc(doc(db, 'usernames', key));
  if (!nameSnap.exists()) return null;
  const { uid } = nameSnap.data();
  if (!uid) return null;
  const profSnap = await getDoc(doc(db, `publicProfiles/${uid}`));
  return profSnap.exists() ? { uid, ...profSnap.data() } : { uid };
}

export function sendRequest(me, otherUid) {
  const id = pairId(me, otherUid);
  return setDoc(doc(db, `friendships/${id}`), {
    users: [me, otherUid].sort(),
    status: 'pending',
    requestedBy: me,
    ts: serverTimestamp(),
  });
}

export const acceptRequest = (id) => updateDoc(doc(db, `friendships/${id}`), { status: 'accepted', ts: serverTimestamp() });
export const removeFriendship = (id) => deleteDoc(doc(db, `friendships/${id}`));

/**
 * Live-subscribe to every friendship involving `uid`. cb receives
 * [{ id, ...data }], synchronously first with the cached rows when there are
 * any, so a remount renders the board immediately instead of blank.
 */
export function watchFriendships(uid, cb) {
  if (!uid) return () => {};
  const warm = friendshipsCache.get(uid);
  if (warm) cb(warm);
  const q = query(collection(db, 'friendships'), where('users', 'array-contains', uid));
  return onSnapshot(q, (snap) => {
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    friendshipsCache.set(uid, rows);
    persist();
    cb(rows);
  }, () => cb(friendshipsCache.get(uid) || []));
}

/**
 * Remove the user from the social graph: deletes their public profile card and
 * every friendship doc they're part of. Used by "Delete all my data".
 */
export async function deleteAccountSocial(uid) {
  if (!uid) return;
  friendshipsCache.delete(uid);
  profileCache.delete(uid);
  await deleteDoc(doc(db, `publicProfiles/${uid}`)).catch(() => {});
  const snap = await getDocs(query(collection(db, 'friendships'), where('users', 'array-contains', uid)));
  await Promise.all(snap.docs.map((d) => deleteDoc(d.ref).catch(() => {})));
}

// ── Encouragements ───────────────────────────────────────────────────────────

export const ENCOURAGEMENTS = [
  '🔥 Keep that streak alive!',
  "💪 You've got this!",
  '📚 Great work, keep it up!',
  "🏆 You're smashing it!",
  "⚡ Stay focused, exam season won't know what hit it!",
  '🎯 One topic at a time, you\'re doing great!',
  '😤 Don\'t give up now!',
  '🌟 Proud of your consistency!',
];

// Anti-spam throttle. Deliberately client-side and therefore BYPASSABLE by
// anyone willing to open devtools — it exists to stop ordinary spamming (a bored
// student mashing the button at a friend), not a determined attacker. The parts
// that actually matter for safety are enforced in firestore.rules instead: the
// document shape, the phrase length, and `fromUid == request.auth.uid` so an
// encouragement cannot be forged to look like it came from someone else.
// Real server-side rate limiting would need a counter document plus rules that
// read it, or the Pi API — see the crew card before extending this.
const SEND_GAP_MS = 30_000;      // minimum gap between any two sends
const PER_FRIEND_LIMIT = 3;      // per recipient within the window below
const PER_FRIEND_WINDOW_MS = 60 * 60 * 1000;
const COOLDOWN_MS = 10 * 60 * 1000;

const sendLog = { last: 0, byFriend: new Map(), cooldownUntil: 0 };

/** ms remaining before another send is allowed, or 0 when clear to send. */
export function encouragementCooldown(toUid) {
  const now = Date.now();
  if (now < sendLog.cooldownUntil) return sendLog.cooldownUntil - now;
  const sinceLast = now - sendLog.last;
  if (sinceLast < SEND_GAP_MS) return SEND_GAP_MS - sinceLast;
  const recent = (sendLog.byFriend.get(toUid) || []).filter((t) => now - t < PER_FRIEND_WINDOW_MS);
  if (recent.length >= PER_FRIEND_LIMIT) return PER_FRIEND_WINDOW_MS - (now - recent[0]);
  return 0;
}

/**
 * Send a pre-set encouragement phrase to a friend's inbox.
 * Throws when throttled so the caller can surface the wait rather than
 * silently dropping it.
 */
export function sendEncouragement(fromUid, fromName, toUid, phrase) {
  const wait = encouragementCooldown(toUid);
  if (wait > 0) {
    const err = new Error(`Hold on, you can send another in ${Math.ceil(wait / 1000)}s.`);
    err.code = 'throttled';
    err.waitMs = wait;
    throw err;
  }
  // Only the curated phrases are sendable; rules cap the length regardless.
  if (!ENCOURAGEMENTS.includes(phrase)) throw new Error('Unknown encouragement');

  const now = Date.now();
  sendLog.last = now;
  const hist = (sendLog.byFriend.get(toUid) || []).filter((t) => now - t < PER_FRIEND_WINDOW_MS);
  hist.push(now);
  sendLog.byFriend.set(toUid, hist);
  // Kept hammering several friends after hitting the per-friend cap -> cool off.
  const spread = [...sendLog.byFriend.values()]
    .filter((h) => h.filter((t) => now - t < PER_FRIEND_WINDOW_MS).length >= PER_FRIEND_LIMIT).length;
  if (spread >= 3) sendLog.cooldownUntil = now + COOLDOWN_MS;

  return addDoc(collection(db, `users/${toUid}/encouragements`), {
    fromUid, fromName, phrase, ts: serverTimestamp(), read: false,
  });
}

/** Live-subscribe to encouragements for a user (most recent first, last 20). */
export function watchEncouragements(uid, cb) {
  if (!uid) return () => {};
  return onSnapshot(
    query(collection(db, `users/${uid}/encouragements`), orderBy('ts', 'desc'), limit(20)),
    (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    () => cb([]),
  );
}

/** Fetch every public profile — admin use only to populate the user picker. */
export async function getAllPublicProfiles() {
  const snap = await getDocs(collection(db, 'publicProfiles'));
  return snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
}

/**
 * Live-subscribe to several public profiles at once (Trello #268 — Crew was
 * slow to load for students with a big friend list, because the page opened
 * one `onSnapshot(doc(...))` listener per friend: a cold long-poll listen is
 * a visible pause on its own (see the module comment above), and N of them
 * land as N separate state updates and board re-sorts right as the page
 * mounts. Firestore's `in` filter takes up to 30 values, so this batches the
 * crew into that many listeners instead of one per friend. Calls `cb` with
 * the merged `{ uid: data|null }` map, seeded synchronously from whatever's
 * already cached so a remount still paints instantly.
 */
export function watchProfiles(uids, cb) {
  const list = [...new Set(uids)].filter(Boolean);
  if (!list.length) return () => {};

  const merged = {};
  for (const uid of list) if (profileCache.has(uid)) merged[uid] = profileCache.get(uid);
  if (Object.keys(merged).length) cb({ ...merged });

  const chunks = [];
  for (let i = 0; i < list.length; i += 30) chunks.push(list.slice(i, i + 30));

  const unsubs = chunks.map((chunk) => {
    const q = query(collection(db, 'publicProfiles'), where(documentId(), 'in', chunk));
    return onSnapshot(q, (snap) => {
      const found = new Set();
      for (const d of snap.docs) {
        found.add(d.id);
        merged[d.id] = d.data();
        profileCache.set(d.id, d.data());
      }
      for (const uid of chunk) if (!found.has(uid)) { merged[uid] = null; profileCache.set(uid, null); }
      persist();
      cb({ ...merged });
    }, () => {});
  });
  return () => unsubs.forEach((u) => u());
}

/**
 * Live-subscribe to a single public profile. Like watchFriendships, a cached
 * value is handed back synchronously so a remount doesn't blank the row.
 */
export function watchProfile(uid, cb) {
  if (!uid) return () => {};
  if (profileCache.has(uid)) cb(profileCache.get(uid));
  return onSnapshot(doc(db, `publicProfiles/${uid}`), (d) => {
    const data = d.exists() ? d.data() : null;
    profileCache.set(uid, data);
    persist();
    cb(data);
  }, () => cb(profileCache.has(uid) ? profileCache.get(uid) : null));
}
