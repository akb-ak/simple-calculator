/**
 * Central content library (top-level `library` collection): past papers, mark
 * schemes (parsed into question banks) and specifications, published once by the
 * admin and loaded by any student — so end users select ready-made content
 * instead of uploading their own PDFs every time.
 */
import {
  collection, doc, addDoc, deleteDoc, getDocs, query, orderBy, serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase.js';
import { deleteAccountSocial } from './social.js';

export const ADMIN_EMAILS = new Set([
  'a.kavanaghbrown1@gmail.com',
  'cilliankeers45@gmail.com',
]);
/** @deprecated use ADMIN_EMAILS — kept for any external references */
export const ADMIN_EMAIL = 'a.kavanaghbrown1@gmail.com';
// Verified email required: with email sign-up open, an address alone proves
// nothing. UI only; the real checks are in firestore.rules and on the Pi.
export const isAdmin = (user) =>
  user?.emailVerified === true && ADMIN_EMAILS.has((user?.email || '').toLowerCase());

// Firestore caps a document at ~1 MB. Guard so a giant paper/spec fails clearly.
const MAX_BYTES = 950_000;
function assertSize(obj) {
  const bytes = new Blob([JSON.stringify(obj)]).size;
  if (bytes > MAX_BYTES) {
    throw new Error(`Content too large to publish (${Math.round(bytes / 1024)} KB > 928 KB). Split it into smaller papers.`);
  }
}

// Reject if a write hasn't been acknowledged by the backend in time, so the UI
// shows an actionable error rather than an endless spinner when the Firestore
// Write channel is being blocked by an extension/proxy.
function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Build a short fingerprint for a library paper used to detect duplicates.
 * Two papers are considered the same if they share subject + level + tier +
 * year + unitNo (falling back to unit string). Deck dedup is not done here.
 */
function paperFingerprint(item) {
  const unitKey = (item.unitNo != null ? String(item.unitNo) : (item.unit || '')).toLowerCase().replace(/\s+/g, '');
  return [
    item.kind || 'paper',
    (item.subjectName || '').toLowerCase(),
    (item.subSubject || '').toLowerCase(),
    (item.level || '').toLowerCase(),
    (item.tier || '').toLowerCase(),
    String(item.year || ''),
    unitKey,
  ].join('|');
}

/**
 * Publish a library item, skipping if an identical paper already exists.
 * Returns { skipped: true } when a duplicate is detected, otherwise the
 * Firestore DocumentReference of the newly-created document.
 */
export async function publishLibraryItem(item, { existingItems = null } = {}) {
  // Dedup: only check for past-paper kind (deck replacement is a separate flow).
  if (item.kind === 'paper' && existingItems && existingItems.length) {
    const fp = paperFingerprint(item);
    const dupe = existingItems.find((ex) => ex.kind === 'paper' && paperFingerprint(ex) === fp);
    if (dupe) return { skipped: true, existingId: dupe.id };
  }
  assertSize(item);
  return withTimeout(
    addDoc(collection(db, 'library'), { ...item, createdAt: serverTimestamp() }),
    20_000,
    'Publishing timed out, the write never reached Firestore. This is almost always an ad blocker or privacy/VPN extension blocking firestore.googleapis.com. Disable it for this site (or try a normal Chrome window without extensions) and republish.',
  );
}

export const deleteLibraryItem = (id) => deleteDoc(doc(db, `library/${id}`));

const DA_SCIENCES = ['Biology', 'Chemistry', 'Physics'];

// Anything mentioning "double award" (any spacing/case) is DA content.
const mentionsDA = (s) => /double\s*award/i.test(s || '');

// Pull the science (Biology/Chemistry/Physics) out of any label or field:
// 'Biology', 'Biology (Double Award)', 'Biology (GCSE Double Award Science)', etc.
function scienceOf(...candidates) {
  for (const c of candidates) {
    if (!c) continue;
    for (const sci of DA_SCIENCES) {
      if (new RegExp(`\\b${sci}\\b`, 'i').test(c)) return sci;
    }
  }
  return null;
}

/**
 * Does a published library item belong to one of the student's subjects?
 *
 * Normal subjects match on catalogue name + level (+ tier compatibility).
 *
 * Double Award is special: the app stores a DA student's subject as one doc per
 * science ({ course:'Science: Double Award', subSubject:'Biology', name:'Biology
 * (Double Award)' }), while published DA content has historically been tagged a
 * few different ways (subjectName 'Science: Double Award' + subSubject 'Biology',
 * OR subjectName 'Biology (GCSE Double Award Science)' with no subSubject, etc.).
 * So for DA we match purely on the SCIENCE, sniffed from whichever field carries
 * it — making old and new published data both visible.
 *
 * Drives both the auto-import pipeline and the Library display.
 */
export function libraryMatchesSubject(item, subject) {
  if (!item || !subject) return false;
  if (item.level !== subject.level) return false;

  // A tier-specific item only reaches a student on that tier; an untiered item
  // (tier null) reaches everyone studying the subject. Applies to all subjects.
  if (item.tier && subject.tier && item.tier !== subject.tier) return false;

  const subjCourse = subject.course || subject.name || '';
  const itemSubj = item.subjectName || '';

  const subjectIsDA = mentionsDA(subjCourse) || mentionsDA(subject.name) || !!scienceOf(subject.subSubject);
  const itemIsDA = mentionsDA(itemSubj) || mentionsDA(item.title) || !!item.subSubject;

  // ── Double Award ──
  if (subjectIsDA && itemIsDA) {
    const studentSci = scienceOf(subject.subSubject, subject.name, subjCourse);
    const itemSci = scienceOf(item.subSubject, item.subjectName, item.title);
    // Whole-spec content with no identifiable science reaches every DA science
    // the student takes; otherwise the science must line up.
    if (itemSci && studentSci) return itemSci === studentSci;
    return true;
  }
  // One side DA and the other not → never cross-deliver (single-award Biology is
  // a different qualification from Biology within Double Award).
  if (subjectIsDA || itemIsDA) return false;

  // ── Normal subjects ──
  if (itemSubj !== subjCourse) return false;
  if ((item.subSubject || null) !== (subject.subSubject || null)) return false;
  return true;
}

const USER_SUBCOLLECTIONS = [
  'subjects', 'topics', 'reviews', 'questions', 'attempts',
  'sessions', 'flashcards', 'flashcardSessions', 'notes',
];

/**
 * Wipe all Firestore data for any user (admin only — Firestore rules enforce this).
 * Deletes every per-user subcollection, the settings doc, and the social presence.
 * Does NOT delete the Firebase Auth account itself.
 */
export async function adminDeleteUserData(targetUid) {
  if (!targetUid) throw new Error('No user selected.');
  const base = `users/${targetUid}`;
  for (const col of USER_SUBCOLLECTIONS) {
    const snap = await getDocs(collection(db, `${base}/${col}`));
    for (let i = 0; i < snap.docs.length; i += 400) {
      const batch = writeBatch(db);
      snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  }
  await deleteDoc(doc(db, `${base}/meta/settings`)).catch(() => {});
  await deleteAccountSocial(targetUid);
}

export async function getLibraryItems() {
  // Don't orderBy createdAt — factfile decks use `publishedAt` and Firestore
  // silently excludes documents that are missing the ordered field.
  const snap = await getDocs(collection(db, 'library'));
  const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  return items.sort((a, b) => {
    const ta = a.createdAt?.seconds ?? a.publishedAt?.seconds ?? 0;
    const tb = b.createdAt?.seconds ?? b.publishedAt?.seconds ?? 0;
    return tb - ta;
  });
}
