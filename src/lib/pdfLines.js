/**
 * Reconstruct text ROWS (and LINES) from raw PDF.js text-content items.
 *
 * Beyond plain line reconstruction this is **maths-aware**:
 *   - SUPERSCRIPTS (exponents) are detected by their smaller font + raised
 *     baseline and emitted with a caret, e.g. m⁶ -> "m^6", 14² -> "14^2".
 *   - NUMERIC FRACTIONS stacked vertically (numerator over denominator at the
 *     same x) are collapsed inline, e.g. ⁵⁄₈ -> "5/8", 44⁄132 -> "44/132".
 * Each row also keeps its glyph cells (with x) so column-based parsers (e.g. the
 * maths mark-scheme reader) can split body / mark-code / available-marks columns.
 * Pure + deterministic so it can be unit-tested in Node.
 */

const isDigits = (s) => /^[0-9]{1,4}$/.test(s);

// Collapse vertically-stacked numeric fractions into single "n/d" glyphs.
function combineFractions(glyphs) {
  const used = new Set();
  const fractions = [];
  for (let i = 0; i < glyphs.length; i++) {
    if (used.has(i)) continue;
    const a = glyphs[i];
    if (!isDigits(a.str)) continue;
    for (let j = 0; j < glyphs.length; j++) {
      if (j === i || used.has(j)) continue;
      const b = glyphs[j];
      if (!isDigits(b.str)) continue;
      const dy = a.y - b.y;            // a sits above b
      if (Math.abs(a.x - b.x) < 2.5 && dy > 6 && dy < 18) {
        used.add(i); used.add(j);
        fractions.push({
          str: `${a.str}/${b.str}`, x: a.x, y: (a.y + b.y) / 2,
          w: Math.max(a.w, b.w), h: a.h, fs: a.fs,
        });
        break;
      }
    }
  }
  return glyphs.filter((_, i) => !used.has(i)).concat(fractions);
}

// Join a set of glyph cells into a string, inserting spaces at real gaps and
// caret-prefixing superscript runs.
export function joinCells(cells) {
  const sorted = cells.slice().sort((a, b) => a.x - b.x);
  const rowFs = Math.max(1, ...sorted.map((c) => c.fs));
  const baseY = (() => {
    const big = sorted.filter((c) => c.fs >= rowFs * 0.9).map((c) => c.y).sort((a, b) => a - b);
    return big.length ? big[Math.floor(big.length / 2)] : 0;
  })();
  let text = '', prevEnd = null, inSup = false;
  for (const c of sorted) {
    const sup = c.fs < rowFs * 0.8 && (c.y - baseY) > rowFs * 0.15;
    if (prevEnd !== null) {
      const gap = c.x - prevEnd;
      if (gap > Math.max(1.2, rowFs * 0.25) && !text.endsWith(' ')) text += ' ';
    }
    if (sup) { if (!inSup) { text += '^'; inSup = true; } text += c.str; }
    else { inSup = false; text += c.str; }
    prevEnd = c.x + (c.w || c.fs * 0.5 * c.str.length);
  }
  return text.replace(/\s+/g, ' ').trim();
}

export function itemsToRows(items) {
  let glyphs = items
    .filter((it) => it.str !== undefined && it.str !== '')
    .map((it) => ({
      str: it.str,
      x: it.transform[4],
      y: it.transform[5],
      w: it.width || 0,
      h: it.height || Math.abs(it.transform[3]) || 8,
      fs: Math.abs(it.transform[0]) || it.height || 8,
    }));
  if (!glyphs.length) return [];

  // Drop faux-bold double-strikes: an identical glyph drawn at ~the same spot.
  glyphs = glyphs.filter((g, i) => !glyphs.slice(0, i).some(
    (o) => o.str === g.str && Math.abs(o.x - g.x) < 2 && Math.abs(o.y - g.y) < 2));

  glyphs = combineFractions(glyphs);

  // Cluster into rows by baseline; superscripts (small, ~4px raised) fold into
  // the nearest baseline row, while real lines (≥14px apart) stay separate.
  glyphs.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  const TOL = 5;
  for (const g of glyphs) {
    let row = rows.find((r) => Math.abs(r.baseY - g.y) <= TOL);
    if (!row) { row = { baseY: g.y, maxFs: g.fs, cells: [] }; rows.push(row); }
    row.cells.push({ str: g.str, x: g.x, w: g.w, fs: g.fs, y: g.y });
    if (g.fs > row.maxFs) { row.maxFs = g.fs; row.baseY = g.y; }
  }

  const out = rows.map((r) => ({
    y: r.baseY,
    items: r.cells,
    text: joinCells(r.cells),
  })).filter((r) => r.text.length);

  out.sort((a, b) => b.y - a.y);
  return out;
}

export function itemsToLines(items) {
  return itemsToRows(items).map((r) => r.text);
}
