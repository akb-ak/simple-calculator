/**
 * Study groups joined by code (plan So1) — a class, or a set of friends,
 * sharing a weekly cards-reviewed goal and seeing who's studied today.
 *
 * Two top-level collections, mirroring patterns social.js already uses:
 *
 *  codes/{code}   — doc id IS the code (like usernames/{name}'s uniqueness
 *                   trick). { groupId }. Never listed/browsed — a group is
 *                   only reachable by someone who already has its code.
 *  groups/{id}    — { name, code, goalCards, createdBy, memberUids, createdAt }.
 *                   Readable only by a current member (like friendships/{pair}
 *                   is readable only by its two uids); joining/leaving may
 *                   only ever add or remove yourself (firestore.rules).
 *
 * A group's own weekly progress is the sum of its members' `weeklyCards`
 * field on their public profile (see DataContext.jsx / lib/xp.js), the same
 * eventually-consistent, client-computed figure the weekly XP league already
 * relies on — there is no third collection recomputing a group total.
 */
import {
  collection, doc, getDoc, onSnapshot, query, where, setDoc, updateDoc,
  serverTimestamp, runTransaction, arrayUnion, arrayRemove,
} from 'firebase/firestore';
import { db } from '../firebase.js';

export const GROUP_NAME_MAX = 40;
export const GROUP_GOAL_MIN = 10;
export const GROUP_GOAL_MAX = 100000;
export const GROUP_GOAL_DEFAULT = 300;
export const GROUP_MAX_MEMBERS = 40;
const CODE_LEN = 6;
// No 0/O or 1/I — a code gets read off one phone and typed into another.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateCode() {
  let out = '';
  for (let i = 0; i < CODE_LEN; i++) {
    out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return out;
}

/** Validate a candidate group name. Returns null when fine, else a reason. */
export function validateGroupName(name) {
  const n = String(name || '').trim();
  if (!n) return 'Give the group a name.';
  if (n.length > GROUP_NAME_MAX) return `At most ${GROUP_NAME_MAX} characters.`;
  return null;
}

/**
 * Create a group owned by `uid`, with a fresh join code. Retries a handful
 * of times on the astronomically unlikely chance a freshly generated code
 * already exists.
 */
export async function createGroup(uid, name, goalCards = GROUP_GOAL_DEFAULT) {
  const problem = validateGroupName(name);
  if (problem) throw new Error(problem);
  const trimmedName = String(name).trim();
  const goal = Math.max(GROUP_GOAL_MIN, Math.min(GROUP_GOAL_MAX, Math.round(Number(goalCards)) || GROUP_GOAL_DEFAULT));

  const groupRef = doc(collection(db, 'groups'));
  let code = null;
  await runTransaction(db, async (tx) => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = generateCode();
      const codeSnap = await tx.get(doc(db, 'codes', candidate)); // eslint-disable-line no-await-in-loop
      if (!codeSnap.exists()) { code = candidate; break; }
    }
    if (!code) throw new Error('Could not generate a free code — try again.');
    tx.set(doc(db, 'codes', code), { groupId: groupRef.id });
    tx.set(groupRef, {
      name: trimmedName, code, goalCards: goal,
      createdBy: uid, memberUids: [uid], createdAt: serverTimestamp(),
    });
  });
  return { id: groupRef.id, code };
}

/** Join the group behind `code`. Throws a message a student can read. */
export async function joinGroupByCode(uid, code) {
  const key = String(code || '').trim().toUpperCase();
  if (!key) throw new Error('Enter a code.');
  const codeSnap = await getDoc(doc(db, 'codes', key));
  if (!codeSnap.exists()) throw new Error("No group found with that code — check it's right.");
  const { groupId } = codeSnap.data();
  const groupSnap = await getDoc(doc(db, 'groups', groupId));
  if (!groupSnap.exists()) throw new Error('That group no longer exists.');
  if ((groupSnap.data().memberUids || []).includes(uid)) return groupId; // already in
  if ((groupSnap.data().memberUids || []).length >= GROUP_MAX_MEMBERS) {
    throw new Error('That group is full.');
  }
  // Proves to firestore.rules' groups/{id} update rule that this caller
  // actually supplied `key` — the security rule itself cannot see it,
  // only that this doc (keyed by the real code) now exists. Must land
  // before the memberUids write below, which checks for it.
  await setDoc(doc(db, 'codes', key, 'joinProofs', uid), { groupId });
  await updateDoc(doc(db, 'groups', groupId), { memberUids: arrayUnion(uid) });
  return groupId;
}

/** Leave a group. The creator leaving does not delete it — it just has no owner left. */
export function leaveGroup(uid, groupId) {
  if (!uid || !groupId) return Promise.resolve();
  return updateDoc(doc(db, 'groups', groupId), { memberUids: arrayRemove(uid) });
}

const groupsCache = new Map(); // uid -> [{ id, ...data }]

/** Last known group list for `uid`, or undefined if never fetched. */
export const cachedGroups = (uid) => (uid && groupsCache.has(uid) ? groupsCache.get(uid) : undefined);

/** Live-subscribe to every group the signed-in user belongs to. */
export function watchMyGroups(uid, cb) {
  if (!uid) return () => {};
  const warm = groupsCache.get(uid);
  if (warm) cb(warm);
  const q = query(collection(db, 'groups'), where('memberUids', 'array-contains', uid));
  return onSnapshot(q, (snap) => {
    const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    groupsCache.set(uid, list);
    cb(list);
  }, () => cb(groupsCache.get(uid) || []));
}
