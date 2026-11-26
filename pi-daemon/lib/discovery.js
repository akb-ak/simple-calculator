/**
 * discovery.js — CCEA past-paper discovery via BBC Bitesize.
 *
 * Exact port of ccea_scraper.py:
 *   1. Load the BBC Bitesize CCEA index page
 *   2. Follow every /bitesize/topics/<id>/articles/<id> subject link
 *   3. On each subject page, collect all ccea.org.uk PDF links
 *   4. Parse each URL for metadata, classify QP vs MS, pair them up
 *
 * The BBC Bitesize article URL is kept as `referer` on each pair so the
 * processor can pass the correct Referer header when downloading PDFs
 * (CCEA checks this to block hotlinking).
 */

import { chromium } from 'playwright';

const INDEX_URL = 'https://www.bbc.co.uk/bitesize/articles/znktwsg';
const BBC_BASE  = 'https://www.bbc.co.uk';
const CCEA_BASE = 'https://ccea.org.uk';
const PAGE_DELAY = 1200; // ms between navigations

// ──────────────────────────────────────────────────────────────────────────────
// URL parsing helpers  (port of ccea_scraper.py parse_pdf_url)
// ──────────────────────────────────────────────────────────────────────────────

function parsePdfUrl(pdfUrl) {
  const decoded = decodeURIComponent(pdfUrl).replace(/\\/g, '/');
  const parts   = decoded.split('/');

  // ── level ────────────────────────────────────────────────────────────────
  let level = 'Unknown';
  let levelIdx = -1;
  for (let i = 0; i < parts.length; i++) {
    const pl = parts[i].toLowerCase();
    if (['gcse', 'gce', 'as', 'a-level', 'a_level'].includes(pl)) {
      level = pl === 'gcse' ? 'GCSE'
            : pl === 'gce'  ? 'GCE'
            : pl === 'as'   ? 'AS_level'
            : 'A_level';
      levelIdx = i;
      // Narrow GCE → AS / A2 from rest of path
      const rest = parts.slice(i).join('/').toLowerCase();
      if (/\bas[\s_-]?\d|\bas unit|\bunit as\d/.test(rest)) level = 'AS_level';
      else if (/\ba2[\s_-]?\d|\ba2 unit|\bunit a2\d/.test(rest)) level = 'A_level';
      break;
    }
  }

  // ── subject (folder after level segment) ─────────────────────────────────
  let subject = 'Unknown_Subject';
  if (levelIdx >= 0 && levelIdx + 1 < parts.length) {
    let raw = parts[levelIdx + 1];
    // Strip leading "GCSE " / "GCE " etc.
    for (const pfx of ['gcse ', 'gce ', 'as ', 'a-level ', 'a level ']) {
      if (raw.toLowerCase().startsWith(pfx)) raw = raw.slice(pfx.length);
    }
    // Strip trailing "(2017)"
    raw = raw.replace(/\s*\(\d{4}\)\s*$/, '').trim();
    subject = sanitize(raw);
  }

  // ── year ─────────────────────────────────────────────────────────────────
  let year = 'Unknown';
  let m = decoded.match(/\b(20\d{2})[-–](Summer|Winter|Spring|Autumn)\b/i);
  if (m) year = m[1];
  else {
    m = decoded.match(/\b(?:Summer|Winter|Spring|Autumn)(20\d{2})\b/i);
    if (m) year = m[1];
  }

  // ── unit (from filename) ─────────────────────────────────────────────────
  const filename = parts[parts.length - 1];
  const unit = extractUnit(filename);

  // ── is spec? ─────────────────────────────────────────────────────────────
  const lower = decoded.toLowerCase();
  const isSpec    = ['specification', 'syllabus', '/spec/', '/specs/', 'subject-guide']
                      .some((k) => lower.includes(k));
  const isSupport = level === 'Unknown' || subject === 'Unknown_Subject';

  // ── is mark scheme? ──────────────────────────────────────────────────────
  const isMs = /mark[\s_-]?scheme|markscheme/i.test(filename);

  return { level, subject, year, unit, isSpec, isSupport, isMs, filename };
}

function sanitize(name) {
  return name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^[_.]+|[_.]+$/g, '')
    || 'unknown';
}

function extractUnit(text) {
  const t = text.toLowerCase();
  // GCE: AS1, AS2, A21, A22
  let m = t.match(/\b(as\s*\d+|a2\s*\d+)\b/);
  if (m) return 'Unit_' + m[1].replace(/\s/g, '').toUpperCase();
  // Generic: Unit 1, Paper 2, Component 3
  m = t.match(/\b(unit|paper|module|component)\s*([a-z]?\d+[a-z]?)\b/);
  if (m) return `Unit_${m[2].toUpperCase()}`;
  return 'General';
}

// ──────────────────────────────────────────────────────────────────────────────
// Page scraping helpers
// ──────────────────────────────────────────────────────────────────────────────

async function safeGoto(page, url, retries = 3) {
  for (let i = 0; i < retries; i++) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25_000 });
      return true;
    } catch {
      if (i < retries - 1) await new Promise((r) => setTimeout(r, 2000));
    }
  }
  return false;
}

/** Load BBC Bitesize index and return [{url, name}] for each subject article */
async function collectSubjectUrls(page, log) {
  log(`[discovery] Loading BBC Bitesize index: ${INDEX_URL}`);
  if (!await safeGoto(page, INDEX_URL)) {
    log('[discovery] ERROR: Failed to load BBC Bitesize index');
    return [];
  }
  await new Promise((r) => setTimeout(r, PAGE_DELAY));

  const anchors = await page.$$eval('a[href]', (els) => els.map((el) => ({
    href: el.getAttribute('href') || '',
    text: (el.innerText || '').replace(/\s+/g, ' ').trim(),
  })));

  const seen = new Set();
  const results = [];
  for (const { href, text } of anchors) {
    if (!/\/bitesize\/topics\/[^/]+\/articles\//.test(href)) continue;
    const full = href.startsWith('http') ? href : BBC_BASE + href;
    const clean = full.split('#')[0];
    if (!seen.has(clean)) {
      seen.add(clean);
      results.push({ url: clean, name: text });
    }
  }
  log(`[discovery] Found ${results.length} subject article links`);
  return results;
}

/** Load a BBC Bitesize article page and return all ccea.org.uk PDF hrefs */
async function collectCceaPdfs(page, articleUrl) {
  if (!await safeGoto(page, articleUrl)) return [];
  await new Promise((r) => setTimeout(r, PAGE_DELAY));

  const hrefs = await page.$$eval('a[href]', (els) => els.map((el) => el.getAttribute('href') || ''));
  const seen = new Set();
  const results = [];
  for (const href of hrefs) {
    const full = href.startsWith('http') ? href : CCEA_BASE + href;
    if (full.includes('ccea.org.uk') && full.toLowerCase().endsWith('.pdf') && !seen.has(full)) {
      seen.add(full);
      results.push(full);
    }
  }
  return results;
}

// ──────────────────────────────────────────────────────────────────────────────
// Main export
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Discover all CCEA past-paper pairs via BBC Bitesize.
 *
 * @param {string[]|null} subjectFilter  optional name substrings to restrict
 * @param {function}       log
 * @returns {Promise<Array<{
 *   level, subject, year, unit,
 *   qpUrl, msUrl,
 *   referer   ← BBC Bitesize article URL (use as Referer when downloading)
 * }>>}
 */
export async function discoverPapers(subjectFilter, log = console.log) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  });
  // Block images/fonts to speed up scraping
  await context.route('**/*.{png,jpg,jpeg,gif,svg,woff,woff2,ttf,otf,ico}', (r) => r.abort());
  const page = await context.newPage();

  // ── 1. Get subject article URLs from BBC Bitesize index ──────────────────
  let subjects = await collectSubjectUrls(page, log);
  if (!subjects.length) {
    await browser.close();
    return [];
  }

  if (subjectFilter?.length) {
    subjects = subjects.filter((s) =>
      subjectFilter.some((f) => s.name.toLowerCase().includes(f.toLowerCase())),
    );
    log(`[discovery] Filtered to ${subjects.length} subjects matching [${subjectFilter.join(', ')}]`);
  }

  // ── 2. Collect PDF URLs from each subject article ────────────────────────
  // Map: pairKey → { qpUrl, msUrl, meta, referer }
  const pairMap = new Map();

  for (let i = 0; i < subjects.length; i++) {
    const { url: articleUrl, name: subjectName } = subjects[i];
    log(`[discovery] [${i + 1}/${subjects.length}] ${subjectName}`);

    const pdfUrls = await collectCceaPdfs(page, articleUrl);
    log(`[discovery]   ${pdfUrls.length} PDF links found`);

    for (const pdfUrl of pdfUrls) {
      const meta = parsePdfUrl(pdfUrl);
      if (meta.isSupport || meta.isSpec) continue; // skip specs and support docs

      // Stable pairing key
      const key = `${meta.level}|${meta.subject}|${meta.year}|${meta.unit}`;

      if (!pairMap.has(key)) {
        pairMap.set(key, { meta, referer: articleUrl, qpUrl: null, msUrl: null });
      }
      const entry = pairMap.get(key);
      if (meta.isMs) entry.msUrl = pdfUrl;
      else           entry.qpUrl = pdfUrl;
    }
  }

  await browser.close();

  // ── 3. Build final pairs list (must have at least a QP) ──────────────────
  const pairs = [];
  for (const [, entry] of pairMap) {
    if (!entry.qpUrl) continue;
    const { meta, referer, qpUrl, msUrl } = entry;
    pairs.push({
      level:   meta.level,
      subject: meta.subject,
      year:    meta.year,
      unit:    meta.unit,
      qpUrl,
      msUrl:   msUrl ?? null,
      referer,
    });
  }

  log(`[discovery] Done — ${pairs.length} paper pairs total`);
  return pairs;
}
