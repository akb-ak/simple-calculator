// Validates the in-browser JS scraper (src/lib/scraper.js + pdfLines.js) against
// the bundled sample, using the SAME PDF.js text extraction the app uses.
//   node scraper/test_js.mjs "<paper.pdf>" "<markscheme.pdf>"
import fs from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { itemsToRows } from '../src/lib/pdfLines.js';
import { scrape } from '../src/lib/scraper.js';

async function extract(path) {
  const data = new Uint8Array(fs.readFileSync(path));
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    const rows = itemsToRows(tc.items);
    pages.push({ rows, lines: rows.map((r) => r.text) });
  }
  return pages;
}

const [paperPath, msPath, subject, expectQ, expectMarks] = process.argv.slice(2);
const paperPages = await extract(paperPath);
const msPages = await extract(msPath);

const out = scrape({ paperPages, msPages, subject: subject || 'Spanish', level: 'GCSE', tier: 'Higher' });

console.log(`subject=${subject} format=${out.meta.format || 'mcq/text'} questions=${out.questions.length} marks=${out.meta.totalMarks} mode=${out.meta.subjectMode}`);
for (const q of out.questions) {
  console.log(` Q${String(q.n).padStart(2)} ${q.type.padEnd(12)} ${q.parts.length} parts / ${q.marks} marks  ${(q.title || '').slice(0, 30)}  ans=${JSON.stringify((q.parts[0]?.answer?.raw || '').slice(0, 30))}`);
}
const ok = (!expectQ || out.questions.length === Number(expectQ)) &&
           (!expectMarks || out.meta.totalMarks === Number(expectMarks));
console.log(ok ? `\nPASS ✓ (${out.questions.length} questions / ${out.meta.totalMarks} marks)` : '\nFAIL ✗');
fs.writeFileSync('scraper/out_js.json', JSON.stringify(out, null, 2));
