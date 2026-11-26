// Diagnostic: dump raw extracted lines + scrape() result for a paper/MS pair.
//   node scraper/diag.mjs "<paper.pdf>" "<ms.pdf>" <subject> <outPrefix>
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
  await doc.destroy();
  return pages;
}

const [paperPath, msPath, subject, prefix] = process.argv.slice(2);
const paperPages = await extract(paperPath);
const msPages = await extract(msPath);

// Dump raw lines, page by page, for both docs.
function dumpLines(pages, label) {
  const out = [];
  pages.forEach((p, i) => {
    out.push(`\n===== ${label} PAGE ${i + 1} (${p.lines.length} lines) =====`);
    p.lines.forEach((l) => out.push(l));
  });
  return out.join('\n');
}
fs.writeFileSync(`scraper/${prefix}_paper_lines.txt`, dumpLines(paperPages, 'PAPER'));
fs.writeFileSync(`scraper/${prefix}_ms_lines.txt`, dumpLines(msPages, 'MS'));

const out = scrape({ paperPages, msPages, subject: subject || 'Unknown', level: 'GCSE', tier: null });
fs.writeFileSync(`scraper/${prefix}_result.json`, JSON.stringify(out, null, 2));

console.log(`\n==== ${subject} ====`);
console.log(`format=${out.meta.format || 'objective/text'} questions=${out.questions.length} totalMarks=${out.meta.totalMarks}`);
console.log(`meta: unit=${JSON.stringify(out.meta.unit)} year=${out.meta.year} code=${out.meta.paperCode}`);
for (const q of out.questions) {
  const ans = (q.parts[0]?.answer?.raw || '').slice(0, 40).replace(/\n/g, ' ');
  console.log(` Q${String(q.n).padStart(2)} ${(q.type||'').padEnd(11)} parts=${q.parts.length} marks=${String(q.marks).padStart(3)} img=${q.needsImage?'Y':' '} | ${(q.title||q.context||'').slice(0,42).replace(/\n/g,' ')} | ans=${JSON.stringify(ans)}`);
}
