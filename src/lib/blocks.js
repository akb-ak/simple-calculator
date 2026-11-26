/**
 * Block + report-a-user primitive (Trello "Add a block/report-a-user
 * primitive", prerequisite for So1 groups and So5 shared decks — both state
 * "block and report on every profile" as their own safeguarding rule, but
 * nothing in the app could do either until this).
 *
 *  users/{uid}/blocks/{blockedUid}  — inside the blocker's own subtree, so
 *                                     the existing users/{userId}/{**} rule
 *                                     already covers read/write; no schema
 *                                     of its own in firestore.rules.
 *  userReports/{id}                 — admin-only queue, { reportedUid,
 *                                     reportedBy, reason, status, ts }.
 */
import {
  collection, doc, setDoc, deleteDoc, getDocs, onSnapshot, query, where,
  serverTimestamp, addDoc, updateDoc,
} from 'firebase/firestore';
import { db } from '../firebase.js';

const blockedCache = new Map(); // uid -> Set(blockedUid)

/** Last known blocked-uid set for `uid`, or undefined if never fetched. */
export const cachedBlockedUids = (uid) =>
  (uid && blockedCache.has(uid) ? blockedCache.get(uid) : undefined);

/** Block `blockedUid`. Does nothing if either uid is missing or they match. */
export function blockUser(me, blockedUid) {
  if (!me || !blockedUid || me === blockedUid) return Promise.resolve();
  return setDoc(doc(db, `users/${me}/blocks/${blockedUid}`), {
    blockedUid, ts: serverTimestamp(),
  });
}

export function unblockUser(me, blockedUid) {
  if (!me || !blockedUid) return Promise.resolve();
  return deleteDoc(doc(db, `users/${me}/blocks/${blockedUid}`));
}

/**
 * Live-subscribe to the signed-in user's own blocked-uid set, synchronously
 * first with any cached value (same pattern as watchFriendships).
 */
export function watchBlockedUids(uid, cb) {
  if (!uid) return () => {};
  const warm = blockedCache.get(uid);
  if (warm) cb(warm);
  return onSnapshot(collection(db, `users/${uid}/blocks`), (snap) => {
    const set = new Set(snap.docs.map((d) => d.id));
    blockedCache.set(uid, set);
    cb(set);
  }, () => cb(blockedCache.get(uid) || new Set()));
}

// Deliberately no free-text field — same affordance as the card-content
// report reasons (lib/cardReports.js's REPORT_REASONS): a picked reason is
// enough for an admin to act on, and it's one fewer place a student could
// type something that shouldn't be there.
export const REPORT_USER_REASONS = [
  { id: 'bullying', label: 'Bullying or harassment' },
  { id: 'inappropriate', label: 'Inappropriate messages' },
  { id: 'impersonation', label: 'Pretending to be someone else' },
  { id: 'spam', label: 'Spam or a fake account' },
  { id: 'other', label: 'Something else' },
];

/** Report `reportedUid` for `reason` (one of REPORT_USER_REASONS' ids). */
export function reportUser(me, reportedUid, reason) {
  if (!me || !reportedUid || me === reportedUid) return Promise.reject(new Error('Invalid report'));
  if (!REPORT_USER_REASONS.some((r) => r.id === reason)) return Promise.reject(new Error('Unknown reason'));
  return addDoc(collection(db, 'userReports'), {
    reportedUid, reportedBy: me, reason, status: 'open', ts: serverTimestamp(),
  });
}

// ── Admin review queue ───────────────────────────────────────────────────────

/** Every open user report, admin use only. */
export async function getOpenUserReports() {
  const snap = await getDocs(query(collection(db, 'userReports'), where('status', '==', 'open')));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export function resolveUserReport(id, action) {
  return updateDoc(doc(db, `userReports/${id}`), {
    status: action === 'confirm' ? 'confirmed' : 'dismissed',
  });
}
