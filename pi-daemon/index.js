/**
 * RevizeNAI Pi Daemon — main entry point
 *
 * Listens to Firestore /scrapeJobs for docs with status:'queued',
 * runs CCEA discovery + question extraction, writes results to /library.
 *
 * Usage:
 *   node index.js
 *
 * Environment (set in .env or systemd service):
 *   GOOGLE_APPLICATION_CREDENTIALS  path to Firebase service account JSON
 *   (or FIREBASE_SERVICE_ACCOUNT_JSON  — raw JSON string, useful for env vars)
 */

import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { discoverPapers } from './lib/discovery.js';
import { processPaper } from './lib/processor.js';
import { readFileSync, existsSync } from 'fs';

// ──────────────────────────────────────────────────────────────────────────────
// Firebase init
// ──────────────────────────────────────────────────────────────────────────────

function initFirebase() {
  let credential;

  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    credential = cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON));
  } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    credential = cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8')));
  } else {
    // Look for serviceAccount.json in the daemon directory
    const local = new URL('./serviceAccount.json', import.meta.url).pathname;
    if (!existsSync(local)) {
      console.error('[daemon] No Firebase credentials found.');
      console.error('  Set GOOGLE_APPLICATION_CREDENTIALS to the path of your service account key,');
      console.error('  or place serviceAccount.json in the pi-daemon directory.');
      process.exit(1);
    }
    credential = cert(JSON.parse(readFileSync(local, 'utf8')));
  }

  initializeApp({ credential });
  return getFirestore();
}

const db = initFirebase();

// ──────────────────────────────────────────────────────────────────────────────
// Job runner
// ──────────────────────────────────────────────────────────────────────────────

async function runJob(jobRef, jobData) {
  const jobId = jobRef.id;
  const logs = [];

  function log(msg) {
    const line = `[${new Date().toISOString()}] ${msg}`;
    console.log(line);
    logs.push(line);
  }

  // Mark as running
  await jobRef.update({ status: 'running', startedAt: FieldValue.serverTimestamp(), log: logs });

  try {
    // ── 1. Discovery ──────────────────────────────────────────────────────────
    log('[job] Starting CCEA discovery...');
    await jobRef.update({ 'stats.phase': 'discovery', log: logs });

    const subjectFilter = jobData.subjects ?? null;
    const papers = await discoverPapers(subjectFilter, log);

    await jobRef.update({
      'stats.discovered': papers.length,
      'stats.phase': 'processing',
      log: logs,
    });
    log(`[job] Discovered ${papers.length} paper pairs — starting processing`);

    // ── 2. Processing ─────────────────────────────────────────────────────────
    let ok = 0, skip = 0, error = 0;

    for (let i = 0; i < papers.length; i++) {
      const paper = papers[i];

      // Check if job was cancelled
      const snap = await jobRef.get();
      if (snap.data()?.status === 'cancelled') {
        log('[job] Job cancelled by admin');
        break;
      }

      const result = await processPaper(paper, db, jobId, log);
      if (result === 'ok')    ok++;
      if (result === 'skip')  skip++;
      if (result === 'error') error++;

      // Update progress every 5 papers (or on last)
      if (i % 5 === 0 || i === papers.length - 1) {
        await jobRef.update({
          'stats.processed': i + 1,
          'stats.ok': ok,
          'stats.skip': skip,
          'stats.error': error,
          log: logs.slice(-200), // keep last 200 log lines in Firestore
        });
      }
    }

    log(`[job] Done! ok=${ok} skip=${skip} error=${error}`);
    await jobRef.update({
      status: 'done',
      finishedAt: FieldValue.serverTimestamp(),
      'stats.ok': ok,
      'stats.skip': skip,
      'stats.error': error,
      log: logs.slice(-200),
    });
  } catch (err) {
    log(`[job] FATAL: ${err.message}\n${err.stack}`);
    await jobRef.update({
      status: 'error',
      finishedAt: FieldValue.serverTimestamp(),
      errorMessage: err.message,
      log: logs.slice(-200),
    });
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Firestore listener — poll for queued jobs
// ──────────────────────────────────────────────────────────────────────────────

let busy = false;

function startListener() {
  console.log('[daemon] Listening for scrape jobs on /scrapeJobs...');

  db.collection('scrapeJobs')
    .where('status', '==', 'queued')
    .onSnapshot(
      async (snap) => {
        if (busy) {
          console.log('[daemon] Already processing a job — will pick up next queued job after current finishes');
          return;
        }
        if (snap.empty) return;

        // Process the oldest queued job first
        const docs = snap.docs.sort((a, b) => {
          const ta = a.data().createdAt?.toMillis?.() ?? 0;
          const tb = b.data().createdAt?.toMillis?.() ?? 0;
          return ta - tb;
        });

        const doc = docs[0];
        console.log(`[daemon] Picked up job ${doc.id}`);
        busy = true;
        try {
          await runJob(doc.ref, doc.data());
        } finally {
          busy = false;
        }
      },
      (err) => {
        console.error('[daemon] Firestore listener error:', err.message);
        // Re-attach after 10s
        setTimeout(startListener, 10_000);
      },
    );
}

// ──────────────────────────────────────────────────────────────────────────────
// Entry
// ──────────────────────────────────────────────────────────────────────────────

console.log('[daemon] RevizeNAI Pi Daemon starting...');
startListener();

// Keep process alive
process.on('SIGINT', () => { console.log('[daemon] SIGINT — shutting down'); process.exit(0); });
process.on('SIGTERM', () => { console.log('[daemon] SIGTERM — shutting down'); process.exit(0); });
