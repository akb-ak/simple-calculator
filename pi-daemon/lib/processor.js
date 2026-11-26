/**
 * processor.js — downloads a QP+MS PDF pair, extracts questions,
 * and writes them to Firestore under /library/{docId}.
 *
 * Exported: processPaper(paper, db, jobId, log)
 */

import https from 'https';
import http from 'http';
import { extractPdfPages } from './pdfParser.js';
import { scrape } from './scraper.js';
import { FieldValue } from 'firebase-admin/firestore';

// ──────────────────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Download a PDF with the correct Referer header.
 * CCEA checks Referer to block hotlinking — we try the BBC Bitesize article
 * URL first (same as ccea_scraper.py), then a few fallbacks.
 */
function fetchBuffer(url, referer = null) {
  const referers = [
    referer,
    'https://www.bbc.co.uk/',
    'https://ccea.org.uk/',
    null,
  ].filter((r, i, a) => r === null || a.indexOf(r) === i); // deduplicate

  return new Promise((resolve, reject) => {
    let attempt = 0;

    function tryNext() {
      if (attempt >= referers.length) {
        return reject(new Error(`All referers exhausted for ${url}`));
      }
      const ref = referers[attempt++];
      const mod = url.startsWith('https') ? https : http;
      const options = {
        headers: {
          'Accept': 'application/pdf,*/*',
          'Accept-Language': 'en-GB,en;q=0.9',
          ...(ref ? { 'Referer': ref } : {}),
          'User-Agent': 'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        },
      };
      const req = mod.get(url, options, (res) => {
        if (res.statusCode === 403) {
          res.resume();
          return tryNext(); // try next referer
        }
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          return fetchBuffer(res.headers.location, ref).then(resolve).catch(reject);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
      });
      req.on('error', reject);
      req.setTimeout(60_000, () => { req.destroy(); tryNext(); });
    }

    tryNext();
  });
}

/** Stable doc ID so re-runs skip already-processed papers */
function docId(paper) {
  return [paper.level, paper.subject, paper.year, paper.unit]
    .join('_')
    .replace(/[^a-z0-9_]/gi, '-')
    .toLowerCase()
    .slice(0, 100);
}

// ──────────────────────────────────────────────────────────────────────────────
// Main export
// ──────────────────────────────────────────────────────────────────────────────

/**
 * @param {{ subject, level, year, unit, qpUrl, msUrl }} paper
 * @param {import('firebase-admin/firestore').Firestore} db
 * @param {string} jobId   — parent job doc ID (written to each library doc)
 * @param {function} log
 * @returns {Promise<'ok'|'skip'|'error'>}
 */
export async function processPaper(paper, db, jobId, log) {
  const id = docId(paper);
  const ref = db.collection('library').doc(id);

  // Skip if already exists
  const snap = await ref.get();
  if (snap.exists) {
    log(`[proc] SKIP ${id} (already in library)`);
    return 'skip';
  }

  log(`[proc] Processing ${paper.subject} ${paper.year} ${paper.unit}`);

  try {
    // ── Download QP ──────────────────────────────────────────────────────────
    log(`[proc]   GET ${paper.qpUrl}`);
    const qpBuf = await fetchBuffer(paper.qpUrl);
    const qpPages = await extractPdfPages(qpBuf);
    const qpLines = qpPages.map((p) => p.lines);

    // ── Download MS (optional) ───────────────────────────────────────────────
    let msLines = null;
    if (paper.msUrl) {
      log(`[proc]   GET ${paper.msUrl}`);
      const msBuf = await fetchBuffer(paper.msUrl);
      const msPages = await extractPdfPages(msBuf);
      msLines = msPages.map((p) => p.lines);
    }

    // ── Run scraper ──────────────────────────────────────────────────────────
    const result = scrape(qpLines, msLines);

    if (!result.questions?.length) {
      log(`[proc]   WARN no questions extracted for ${id}`);
      return 'error';
    }

    // ── Write to Firestore library ───────────────────────────────────────────
    const doc = {
      id,
      subject: paper.subject,
      level: paper.level,
      year: paper.year,
      unit: paper.unit || null,
      qpUrl: paper.qpUrl,
      msUrl: paper.msUrl || null,
      questions: result.questions,
      meta: result.meta ?? {},
      questionCount: result.questions.length,
      source: 'pi-daemon',
      jobId,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    await ref.set(doc);
    log(`[proc]   OK  ${id} (${result.questions.length} questions)`);
    return 'ok';
  } catch (err) {
    log(`[proc]   ERROR ${id}: ${err.message}`);
    // Write an error marker so we know what failed
    await db.collection('scrapeQueue').doc(id).set({
      jobId,
      paperId: id,
      subject: paper.subject,
      level: paper.level,
      year: paper.year,
      unit: paper.unit,
      qpUrl: paper.qpUrl,
      msUrl: paper.msUrl,
      status: 'error',
      error: err.message,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return 'error';
  }
}
