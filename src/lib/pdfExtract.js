import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { itemsToRows } from './pdfLines.js';
import { scrape, paperPageRole } from './scraper.js';
import { aiConfigured, aiVisionConfigured, repairMcqOptions, aiVisionScrapeQuestions } from './ai.js';
import { storageConfigured, uploadQuestionImage } from './storage.js';

// PDF.js runs its parser in a Web Worker; Vite bundles the worker via ?url.
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/**
 * Render one PDF page to a Blob (WebP, falling back to JPEG).
 * @param {import('pdfjs-dist').PDFDocumentProxy} pdfDoc  already-open PDF.js doc
 * @param {number} pageNum  1-indexed page number
 * @param {number} [scale=1.5]  render scale (1.5 ≈ 108 dpi, sharp on retina)
 */
export async function renderPageToBlob(pdfDoc, pageNum, scale = 1.5) {
  const page = await pdfDoc.getPage(pageNum);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport }).promise;
  page.cleanup();
  return new Promise((resolve, reject) => {
    // Try WebP first; Safari <16 doesn't support it so fall back to JPEG.
    canvas.toBlob((blob) => {
      if (blob) return resolve(blob);
      canvas.toBlob((b2) => {
        if (b2) return resolve(b2);
        reject(new Error('Canvas toBlob returned null'));
      }, 'image/jpeg', 0.88);
    }, 'image/webp', 0.85);
  });
}

/**
 * Render one PDF page to a compressed JPEG data URL for inline Firestore storage.
 */
async function renderPageToDataUrl(pdfDoc, pageNum, scale = 0.9, quality = 0.68) {
  const page = await pdfDoc.getPage(pageNum);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport }).promise;
  page.cleanup();
  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * Render a vertical slice of a PDF page to a JPEG data URL.
 *
 * PDF coordinate space: y = 0 at the BOTTOM of the page, increasing upward.
 * Canvas coordinate space: y = 0 at the TOP, increasing downward.
 * Pass yStartPdf > native.height (e.g. 9999) to start from the page top.
 */

// Shared low-level: render one page slice to a canvas element.
async function renderCropCanvas(pdfDoc, pageNum, yStartPdf, yEndPdf, scale) {
  const page = await pdfDoc.getPage(pageNum);
  const native = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale });
  const pw = Math.floor(viewport.width);
  const ph = Math.floor(viewport.height);

  const PAD_TOP = 18; // PDF points above the question-number baseline
  const PAD_BOT = 10; // PDF points below the last content row of this question
  const canTop = Math.max(0, Math.round((native.height - (yStartPdf + PAD_TOP)) * scale));
  const canBot = yEndPdf > 0
    ? Math.min(ph, Math.round((native.height - (yEndPdf - PAD_BOT)) * scale))
    : ph;
  const ch = Math.max(1, canBot - canTop);

  const full = document.createElement('canvas');
  full.width = pw; full.height = ph;
  await page.render({ canvasContext: full.getContext('2d'), viewport }).promise;
  page.cleanup();

  const crop = document.createElement('canvas');
  crop.width = pw; crop.height = ch;
  crop.getContext('2d').drawImage(full, 0, canTop, pw, ch, 0, 0, pw, ch);
  return crop;
}

/**
 * Render a region (possibly spanning multiple pages) to a canvas.
 * region: { pageNum, yStart, yEnd, endPage }
 *   endPage defaults to pageNum (single-page question).
 *   On multi-page questions the render stitches slices top-to-bottom:
 *     pageNum       : from yStart → page bottom
 *     pageNum+1…endPage-1: full pages
 *     endPage       : from page top → yEnd
 */
async function renderRegionCanvas(pdfDoc, region, scale) {
  const { pageNum, yStart, yEnd, endPage = pageNum } = region;

  if (endPage === pageNum) {
    return renderCropCanvas(pdfDoc, pageNum, yStart, yEnd, scale);
  }

  // Multi-page stitch
  const slices = [];
  slices.push(await renderCropCanvas(pdfDoc, pageNum, yStart, 0, scale));
  for (let p = pageNum + 1; p < endPage; p++) {
    slices.push(await renderCropCanvas(pdfDoc, p, 9999, 0, scale));
  }
  slices.push(await renderCropCanvas(pdfDoc, endPage, 9999, yEnd, scale));

  const width = slices[0].width;
  const totalHeight = slices.reduce((s, c) => s + c.height, 0);
  const combined = document.createElement('canvas');
  combined.width = width;
  combined.height = totalHeight;
  const ctx = combined.getContext('2d');
  let y = 0;
  for (const slice of slices) { ctx.drawImage(slice, 0, y); y += slice.height; }
  return combined;
}

async function renderRegionToDataUrl(pdfDoc, region, scale = 1.3, quality = 0.88) {
  const canvas = await renderRegionCanvas(pdfDoc, region, scale);
  return canvas.toDataURL('image/jpeg', quality);
}

async function renderRegionToBlob(pdfDoc, region, scale = 1.7) {
  const canvas = await renderRegionCanvas(pdfDoc, region, scale);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) return resolve(blob);
      canvas.toBlob((b2) => {
        if (b2) return resolve(b2);
        reject(new Error('Canvas toBlob returned null'));
      }, 'image/jpeg', 0.9);
    }, 'image/webp', 0.88);
  });
}

// Keep single-page helpers for callers outside the crop loop (e.g. renderPageToBlob).
async function renderCropToDataUrl(pdfDoc, pageNum, yStartPdf, yEndPdf, scale = 1.3, quality = 0.88) {
  const canvas = await renderCropCanvas(pdfDoc, pageNum, yStartPdf, yEndPdf, scale);
  return canvas.toDataURL('image/jpeg', quality);
}
async function renderCropToBlob(pdfDoc, pageNum, yStartPdf, yEndPdf, scale = 1.7) {
  const canvas = await renderCropCanvas(pdfDoc, pageNum, yStartPdf, yEndPdf, scale);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) return resolve(blob);
      canvas.toBlob((b2) => {
        if (b2) return resolve(b2);
        reject(new Error('Canvas toBlob returned null'));
      }, 'image/jpeg', 0.9);
    }, 'image/webp', 0.88);
  });
}

/**
 * Scan already-extracted pages (from extractPdfLines) to find the y-range of
 * each question number in `nums`. Works for both question papers and mark
 * schemes — the boundary heuristic (left-margin digit matching an expected
 * question number) is the same for both.
 *
 * Returns { [n]: { pageNum, yStart, yEnd, endPage } } where:
 *   pageNum  — 1-indexed page where the question starts
 *   yStart   — PDF y of the question's first row on pageNum
 *   endPage  — 1-indexed page where the question's content ends
 *   yEnd     — PDF y of the last content row on endPage (0 = page bottom)
 * For single-page questions endPage === pageNum.
 * For multi-page questions endPage > pageNum; the render loop stitches the slices.
 *
 * PDF y-coordinates: bottom-left origin, y increases UPWARD.
 * Questions appear top→bottom so yStart > yEnd within a page.
 */
function scanBoundaries(pages, nums) {
  const set = new Set(nums);
  const regions = {};
  let prev = null;    // { n, pi }
  let prevRow = null; // last row seen before the current one on the current page
  let prevPi = -1;

  for (let pi = 0; pi < pages.length; pi++) {
    // Skip cover, blank, and formula pages — their numbered lines (candidate
    // instructions "1. Write your name…", time "1 hour", formula labels "1 …")
    // look identical to question boundaries at the left margin.
    if (paperPageRole(pages[pi]) !== 'content') continue;

    const rows = pages[pi].rows;
    if (!rows?.length) continue;

    if (pi !== prevPi) { prevRow = null; prevPi = pi; }

    for (const row of rows) {
      // Only accept rows that start at the left margin (avoids right-column digits).
      const firstX = row.items?.length ? Math.min(...row.items.map((c) => c.x)) : 0;
      if (firstX > 100) { prevRow = row; continue; }

      const t = (row.text || '')
        .replace(/AVAILABLE\s*MARKS?/g, '')
        .replace(/\s+/g, ' ')
        .trim();

      const m = t.match(/^(\d{1,2})(?:\s|$)/);
      if (!m) { prevRow = row; continue; }
      const n = parseInt(m[1], 10);
      if (!set.has(n) || regions[n]) { prevRow = row; continue; }

      // Close the previous question's region.
      // Use the row immediately before this question number as the bottom boundary
      // so the crop ends at Q(n-1)'s last content line, not Q(n)'s number row.
      // endPage tracks the last page this question reaches — may differ from
      // pageNum when the question spans a page break.
      if (prev) {
        if (pi === prev.pi) {
          // Same page: ends just before this question number
          regions[prev.n].endPage = pi + 1;
          regions[prev.n].yEnd = prevRow ? prevRow.y : row.y;
        } else if (prevRow) {
          // New page, and Q(prev) has content here before Q(n) starts
          regions[prev.n].endPage = pi + 1;
          regions[prev.n].yEnd = prevRow.y;
        } else {
          // Q(n) is the very first text row on this page — Q(prev) has no
          // text rows here, but may have blank-answer space or a diagram above
          // Q(n).  Extend the region to include this page, cropped to just
          // above Q(n)'s baseline so Q(n) itself is excluded.
          // yEnd uses row.y + 20 so renderCropCanvas (PAD_BOT=10) stops ~10pt
          // above Q(n)'s text, safely excluding it from Q(prev)'s image.
          regions[prev.n].endPage = pi + 1;
          regions[prev.n].yEnd = row.y + 20;
        }
      }
      regions[n] = { pageNum: pi + 1, yStart: row.y, yEnd: 0, endPage: pi + 1 };
      prev = { n, pi };
      prevRow = row;
    }
  }
  // Last question keeps yEnd=0, endPage=pageNum → crop runs to page bottom.
  return regions;
}

/**
 * Search `paperPages` for the page that most likely contains the question's
 * diagram/image — used as a fallback when scanBoundaries didn't find the q.
 * Returns a 1-indexed page number, or null if not found.
 */
function findQuestionPage(q, paperPages) {
  if (q.pageNum) return q.pageNum;
  const candidates = [q.title, q.instruction, q.context].filter(Boolean);
  for (const text of candidates) {
    const needle = text.trim().toLowerCase().slice(0, 60);
    if (needle.length < 6) continue;
    for (let i = 0; i < paperPages.length; i++) {
      if (paperPages[i].lines.join(' ').toLowerCase().includes(needle)) return i + 1;
    }
  }
  const qNumStr = String(q.n);
  for (let i = 1; i < paperPages.length; i++) {
    if (paperPages[i].lines.some((l) => {
      const t = l.trim();
      return /^(\d{1,2})\.?\s*$/.test(t) && t.replace(/\D/g, '') === qNumStr;
    })) return i + 1;
  }
  return null;
}

/**
 * Sniff what a CCEA PDF actually is by reading its cover page.
 * @returns {Promise<{isMs:boolean, nonStandard:boolean, text:string}>}
 */
export async function sniffPdfType(file) {
  try {
    const buf = await file.arrayBuffer();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
    const page = await doc.getPage(1);
    const tc = await page.getTextContent();
    const text = tc.items.map((i) => i.str).join(' ');
    await doc.destroy();
    return {
      isMs: /mark\s*scheme/i.test(text),
      nonStandard: /irish[\s-]*medium|modified\s*(visual|language|enlarged)|\bgaeilge\b/i.test(text),
      text,
    };
  } catch {
    const stem = file.name.replace(/\.pdf$/i, '');
    return {
      isMs: /mark[\s_-]*scheme|--mark-?schemes?--|(^|[^a-z])ms([^a-z]|$)|ms$/i.test(stem),
      nonStandard: /\bmv\b|modified|irish[\s_-]*medium|\bgaeilge\b/i.test(stem),
      text: '',
    };
  }
}

/** Extract reconstructed rows (+ lines) per page from a File/Blob/ArrayBuffer. */
export async function extractPdfLines(file, onProgress) {
  const buf = file instanceof ArrayBuffer ? file : await file.arrayBuffer();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    const rows = itemsToRows(tc.items);
    pages.push({ rows, lines: rows.map((r) => r.text) });
    onProgress?.(i, doc.numPages);
  }
  await doc.destroy();
  return pages;
}

/** Extract a single plain-text string from a PDF (used for spec → flashcards). */
export async function extractPdfText(file, onProgress) {
  const pages = await extractPdfLines(file, onProgress);
  return pages.map((p) => p.lines.join('\n')).join('\n\n');
}

/**
 * Full in-browser pipeline: two PDFs in -> question-bank JSON out.
 * @param {File} paperFile      question paper PDF
 * @param {File} markSchemeFile mark scheme PDF
 * @param {object} opts         { subject, level, tier, subjectMode }
 * @param {function} onStatus   progress callback (string)
 */
export async function scrapeFromPdfs(paperFile, markSchemeFile, opts = {}, onStatus) {
  onStatus?.('Reading question paper…');
  const paperPages = await extractPdfLines(paperFile,
    (i, n) => onStatus?.(`Reading question paper… page ${i}/${n}`));

  onStatus?.('Reading mark scheme…');
  const msPages = await extractPdfLines(markSchemeFile,
    (i, n) => onStatus?.(`Reading mark scheme… page ${i}/${n}`));

  onStatus?.('Extracting questions…');
  const result = scrape({ paperPages, msPages, ...opts });

  // ── SPARK vision pass (primary when available) ───────────────────────────
  if (aiVisionConfigured() && opts.subjectMode !== 'exact') {
    try {
      onStatus?.('SPARK vision: rendering pages…');
      const buf = paperFile instanceof ArrayBuffer ? paperFile : await paperFile.arrayBuffer();
      const visionDoc = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
      const pageImages = [];
      try {
        for (let n = 1; n <= visionDoc.numPages; n++) {
          // Cover/blank/formula-sheet pages never carry questions — skip the render
          // and the vision call entirely (same role check the text-scrape path uses).
          if (paperPageRole(paperPages[n - 1]) !== 'content') continue;
          onStatus?.(`SPARK vision: rendering page ${n}/${visionDoc.numPages}…`);
          pageImages.push({ pageNum: n, dataUrl: await renderPageToDataUrl(visionDoc, n, 1.5, 0.72) });
        }
      } finally {
        await visionDoc.destroy();
      }
      const msText = msPages.map((p) => p.lines.join('\n')).join('\n\n');
      const visionQs = await aiVisionScrapeQuestions({
        subject: opts.subject, level: opts.level, tier: opts.tier,
        pageImages, msText, onStatus,
      });
      if (visionQs.length) {
        result.questions = visionQs.map((q) =>
          q.requiresImage ? { ...q, needsImage: true, requiresImage: undefined } : q);
        result.meta.totalMarks = result.questions.reduce((s, q) => s + (q.marks || 0), 0);
        result.meta.spark = 'vision';
      }
    } catch (e) {
      // eslint-disable-next-line no-console
      console.warn('[SPARK] vision pass failed, using deterministic result:', e.message);
    }
  }

  if (!result.questions.length) {
    throw new Error('No questions detected. Check these are the matching paper + mark scheme (correct pair, standard English-medium, not MV/Irish).');
  }

  // ── Crop images for EVERY question from both the QP and the MS ───────────
  // Each question gets:
  //   imageUrl    — cropped region of the question paper page   → shown as the question
  //   msImageUrl  — cropped region of the mark scheme page      → shown in the mark scheme panel
  //   imageIsFull — suppresses duplicate text rendering
  //
  // Boundary scan: find the y-range of each question in both PDFs by looking
  // for left-margin rows that start with the expected question number.
  {
    const nums = result.questions.map((q) => q.n);
    const qpRegions = scanBoundaries(paperPages, nums);
    const msRegions = scanBoundaries(msPages, nums);
    const useR2 = storageConfigured();

    const paperBuf = paperFile instanceof ArrayBuffer ? paperFile : await paperFile.arrayBuffer();
    const msBuf = markSchemeFile instanceof ArrayBuffer ? markSchemeFile : await markSchemeFile.arrayBuffer();
    const qpDoc = await pdfjs.getDocument({ data: new Uint8Array(paperBuf) }).promise;
    const msDoc = await pdfjs.getDocument({ data: new Uint8Array(msBuf) }).promise;

    let done = 0;
    try {
      for (const q of result.questions) {
        onStatus?.(`Rendering images ${++done}/${result.questions.length}…`);

        // ── Question paper crop ──────────────────────────────────────────────
        // Build a region descriptor — fall back to a full-page crop if
        // scanBoundaries didn't find this question's boundary.
        const qpr = qpRegions[q.n];
        const qpFallbackPage = findQuestionPage(q, paperPages);
        const qpRegion = qpr ?? (qpFallbackPage
          ? { pageNum: qpFallbackPage, yStart: 9999, yEnd: 0, endPage: qpFallbackPage }
          : null);

        if (qpRegion) {
          try {
            if (useR2) {
              const blob = await renderRegionToBlob(qpDoc, qpRegion);
              q.imageUrl = await uploadQuestionImage(blob);
            } else {
              q.imageUrl = await renderRegionToDataUrl(qpDoc, qpRegion);
              q.imageIsInline = true;
            }
            q.imageIsFull = true;
            delete q.needsImage;
            // The full question image is the source of truth — radio buttons are
            // redundant at best and wrong at worst (mixed questions like physics Q3
            // have calculation + tick-box + text parts under one MCQ classification).
            // Always downgrade to short_answer so the student types their answer
            // and the AI examiner marks it from what the image shows.
            if (q.type === 'mcq') q.type = 'short_answer';
          } catch (e) {
            // eslint-disable-next-line no-console
            console.warn(`QP crop Q${q.n}:`, e.message);
          }
        }

        // ── Mark scheme crop ─────────────────────────────────────────────────
        const msr = msRegions[q.n];
        if (msr) {
          try {
            if (useR2) {
              const blob = await renderRegionToBlob(msDoc, msr);
              q.msImageUrl = await uploadQuestionImage(blob);
            } else {
              q.msImageUrl = await renderRegionToDataUrl(msDoc, msr);
            }
          } catch (e) {
            // eslint-disable-next-line no-console
            console.warn(`MS crop Q${q.n}:`, e.message);
          }
        }
      }
    } finally {
      await qpDoc.destroy();
      await msDoc.destroy();
    }
  }

  // ── AI repair pass ────────────────────────────────────────────────────────
  if (aiConfigured()) {
    const brokenCount = result.questions.filter(
      // Skip image-served questions — their options are visible in the rendered
      // image and the type has already been fixed to short_answer above.
      // Repairing them would hallucinate lettered options from raw text.
      (q) => q.type === 'mcq' && !q.imageIsFull && q.parts.some((p) => !p.options?.length),
    ).length;
    if (brokenCount > 0) {
      onStatus?.(`Fixing ${brokenCount} MCQ layout${brokenCount !== 1 ? 's' : ''}…`);
      result.questions = await repairMcqOptions(result.questions);
    }
  }

  result.droppedImageCount = result.questions.filter((q) => q.needsImage).length;
  return result;
}
