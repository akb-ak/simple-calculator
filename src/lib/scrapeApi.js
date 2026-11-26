/**
 * Client-side API for the eGuide flashcard scraper.
 *
 * Architecture: admin panel writes a job doc to /scrapeJobs; the Raspberry Pi
 * daemon listens to that collection via Firestore and does the heavy lifting.
 * No Cloud Functions needed.
 *
 * Past-paper scraping used to live here too. It was removed deliberately:
 * exam papers are CCEA's copyright, so papers only enter the app when a
 * student imports their own from the Practice page.
 */
import {
  collection,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  addDoc,
  deleteDoc,
  getDocs,
  serverTimestamp,
} from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { db } from '../firebase.js';

// ──────────────────────────────────────────────────────────────────────────────
// eGuide flashcard scraper
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Queue a new eGuide scrape job.
 * The Pi daemon will crawl CCEA support pages, download eGuide PDFs,
 * generate flashcards with AI, and write decks to /library.
 */
export async function startEguideScrape({ force = false, subjects = [] } = {}) {
  const user = getAuth().currentUser;
  const ref = await addDoc(collection(db, 'scrapeJobs'), {
    status: 'queued',
    type: 'eguides',
    force,
    subjects,
    createdBy: user?.email ?? 'unknown',
    createdAt: serverTimestamp(),
    startedAt: null,
    finishedAt: null,
    stats: { phase: 'queued', ok: 0, skip: 0, error: 0 },
    log: [],
  });
  return { jobId: ref.id };
}

/** Delete all eGuide scrape job docs (clears the job history list). */
export async function clearEguideJobs() {
  const q = query(collection(db, 'scrapeJobs'), where('type', '==', 'eguides'));
  const snap = await getDocs(q);
  await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
}

/** Subscribe to the 5 most recent eGuide jobs. Returns unsubscribe fn. */
export function subscribeEguideJobs(onUpdate) {
  const q = query(
    collection(db, 'scrapeJobs'),
    where('type', '==', 'eguides'),
    orderBy('createdAt', 'desc'),
    limit(5),
  );
  return onSnapshot(q, (snap) => {
    onUpdate(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  });
}

/**
 * Subscribe to /library decks written by a specific eGuide job.
 * Requires a Firestore composite index on (source ASC, jobId ASC).
 */
export function subscribeEguideDecks(jobId, onUpdate) {
  const q = query(
    collection(db, 'library'),
    where('source', '==', 'factfile'),
    where('jobId', '==', jobId),
  );
  return onSnapshot(q, (snap) => {
    onUpdate(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  });
}

