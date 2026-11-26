/**
 * Extract reconstructed page rows/lines from a PDF buffer using pdfjs-dist.
 * Runs in Node.js — no canvas/DOM needed (text extraction only).
 */
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { itemsToRows } from './pdfLines.js';

pdfjs.GlobalWorkerOptions.workerSrc = '';

/**
 * @param {Buffer|Uint8Array} buf  raw PDF bytes
 * @returns {Promise<Array<{rows, lines}>>}  one entry per page
 */
export async function extractPdfPages(buf) {
  const data = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const doc = await pdfjs.getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
    standardFontDataUrl: null,
  }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent({ includeMarkedContent: false });
    const rows = itemsToRows(tc.items);
    pages.push({ rows, lines: rows.map((r) => r.text) });
    page.cleanup();
  }
  await doc.destroy();
  return pages;
}
