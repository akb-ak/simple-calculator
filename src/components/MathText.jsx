import { Box } from '@mui/material';
import katex from 'katex';
import 'katex/dist/katex.min.css';

/**
 * Renders extracted maths/science notation faithfully using KaTeX for the math
 * tokens, while leaving prose as ordinary text (so sentences are never mangled
 * into math italics). Handles the notation the scraper/AI emit:
 *   - \(...\), \[...\], $...$, $$...$$   → KaTeX (delimited LaTeX)
 *   - "\frac{1}{2}", "2\pi r"             → KaTeX (bare LaTeX, no delimiters)
 *   - "a/b"            → a proper \frac (stacked fraction)
 *   - "x^2" / "x^{n}"  → superscript power (base kept with its exponent)
 *   - "CO_2" / "H_2O"  → subscript (chemical formulae)
 *   - "√x" / "√(...)"  → radical
 *   - unicode ×, ÷, ±, ≤, ≥, °, π, √, →, ≈ pass straight through
 * Chemical formulae (CO2, H2O, C6H12O6…) are auto-subscripted before rendering.
 * Each math token is rendered with KaTeX in isolation, so a malformed token
 * degrades to its literal text rather than a red error.
 */

// ── repairs for how cards actually arrive (Trello #197) ──────────────────────
// The card prompts never told the model to escape backslashes inside its JSON,
// and JSON quietly turns the backslash of a LaTeX command into a control
// character: "\frac" lands as form-feed + "rac", "\times" as tab + "imes",
// "\beta" as backspace + "eta". Nothing throws, because \f \t \b \r \n are all
// legal JSON escapes, so the card just renders as garbage. Cards already stored
// that way are repaired here; new ones are prevented in the prompts.
//
// Each entry: the control character, the letter JSON consumed, and the command
// remainders that can follow it. Longest first so "ightarrow" beats "ho".
const CONTROL_REPAIRS = [
  ['\f', 'f', ['orall', 'rac']],
  ['\t', 't', ['riangle', 'heta', 'imes', 'ext', 'an', 'au', 'o']],
  ['\b', 'b', ['inom', 'egin', 'igg', 'eta', 'ar', 'ig']],
  ['\r', 'r', ['ightarrow', 'angle', 'ho']],
  // A real newline is common, so only commands no line would start with.
  ['\n', 'n', ['abla', 'eq']],
];

function repairJsonEscapes(s) {
  let out = s;
  for (const [ch, letter, rests] of CONTROL_REPAIRS) {
    if (!out.includes(ch)) continue;
    out = out.replace(new RegExp(`${ch}(${rests.join('|')})(?![A-Za-z])`, 'g'), `\\${letter}$1`);
  }
  // The opposite failure: an over-escaped "\\frac" or "\\(" survives into storage.
  return out.replace(/\\\\(?=[A-Za-z()[\]])/g, '\\');
}

function expandMarkers(s) {
  return s
    .replace(/\^\{([^}]+)\}/g, '^$1')
    .replace(/_\{([^}]+)\}/g, '_$1');
}

// ── chemical formula auto-subscripting ───────────────────────────────────────
const ELEMENTS = new Set([
  'H', 'He', 'Li', 'Be', 'B', 'C', 'N', 'O', 'F', 'Ne', 'Na', 'Mg', 'Al', 'Si', 'P', 'S', 'Cl', 'Ar',
  'K', 'Ca', 'Ti', 'Cr', 'Mn', 'Fe', 'Co', 'Ni', 'Cu', 'Zn', 'Br', 'Ag', 'Sn', 'I', 'Ba', 'Au', 'Hg', 'Pb',
]);
// Single-element molecules genuinely written with a count.
const MOLECULES = new Set(['H2', 'N2', 'O2', 'O3', 'F2', 'Cl2', 'Br2', 'I2', 'P4', 'S8']);

/**
 * Is this token a chemical formula? The old check only looked at the first
 * letter, so any capital-then-digit token got subscripted — which in a maths
 * card means module codes and labels: "C3" became C₃, "S1" became S₁. A token
 * now has to parse entirely as element symbols with counts, and one lone
 * element only counts when it is a real molecule (O2, Cl2).
 */
function isFormula(token) {
  if (!/[A-Za-z]\d/.test(token)) return false;      // needs a count somewhere
  if (/^[A-Z]\d{4}$/.test(token)) return false;      // "A2021"
  const parts = token.match(/[A-Z][a-z]?\d*/g);
  if (!parts || parts.join('') !== token) return false;
  if (!parts.every((p) => ELEMENTS.has(p.replace(/\d+$/, '')))) return false;
  return parts.length > 1 || MOLECULES.has(token);
}

function chemSubScript(s) {
  return s.replace(/\b([A-Z][a-zA-Z0-9]{1,18})\b/g, (token) =>
    (isFormula(token) ? token.replace(/([A-Za-z])(\d+)/g, '$1_$2') : token));
}

/**
 * One KaTeX fragment. Always throwOnError so a malformed token — whether a
 * bare-LaTeX guess found in prose or delimited math straight from a card —
 * falls back to its literal text instead of KaTeX's own red error box; with
 * throwOnError left at its default (false), KaTeX renders that error box
 * itself without throwing, so the catch below never got a chance to run.
 */
function KaTeXSpan({ tex, fallback, display = false }) {
  let html = null;
  try {
    html = katex.renderToString(tex, {
      throwOnError: true, output: 'html', strict: false, displayMode: display,
    });
  } catch { /* malformed input, fall back to text */ }
  if (!html) return <>{fallback}</>;
  return display
    ? <Box component="div" sx={{ overflow: 'auto', my: 0.5 }} dangerouslySetInnerHTML={{ __html: html }} />
    : <Box component="span" dangerouslySetInnerHTML={{ __html: html }} />;
}

// Tokenise a line into prose + math fragments. The base character of a power /
// subscript is captured WITH the script so KaTeX renders "x^{2}" not a bare "²".
const TOKEN_RE =
  /(\d+)\/(\d+)|([A-Za-z0-9)\]])\^([A-Za-z0-9+\-.]+)|([A-Za-z0-9)\]])_([A-Za-z0-9+\-.]+)|√\s*\(([^)]+)\)|√\s*([A-Za-z0-9.]+)/g;

function renderInline(s, keyBase) {
  const prep = chemSubScript(expandMarkers(s));
  const nodes = [];
  let last = 0, m, k = 0;
  while ((m = TOKEN_RE.exec(prep))) {
    if (m.index > last) nodes.push(prep.slice(last, m.index));
    if (m[1] !== undefined) {
      nodes.push(<KaTeXSpan key={`${keyBase}-${k++}`} tex={`\\frac{${m[1]}}{${m[2]}}`} fallback={`${m[1]}/${m[2]}`} />);
    } else if (m[3] !== undefined) {
      nodes.push(<KaTeXSpan key={`${keyBase}-${k++}`} tex={`${m[3]}^{${m[4]}}`} fallback={`${m[3]}^${m[4]}`} />);
    } else if (m[5] !== undefined) {
      nodes.push(<KaTeXSpan key={`${keyBase}-${k++}`} tex={`${m[5]}_{${m[6]}}`} fallback={`${m[5]}_${m[6]}`} />);
    } else {
      const arg = m[7] !== undefined ? m[7] : m[8];
      nodes.push(<KaTeXSpan key={`${keyBase}-${k++}`} tex={`\\sqrt{${arg}}`} fallback={`√${arg}`} />);
    }
    last = TOKEN_RE.lastIndex;
  }
  if (last < prep.length) nodes.push(prep.slice(last));
  return nodes;
}

// A LaTeX command with no delimiters round it: "\frac{1}{2}", "2\pi r",
// "\sqrt{b^2-4ac}". Takes the command's brace groups (one level of nesting
// covers what cards contain) and any scripts hanging off it.
const BRACE = String.raw`\{(?:[^{}]|\{[^{}]*\})*\}`;
const BARE_LATEX_RE = new RegExp(
  String.raw`[A-Za-z0-9.]*\\[a-zA-Z]+(?:\s*(?:${BRACE}|\[[^\]]*\])|[_^](?:${BRACE}|[A-Za-z0-9]))*`,
  'g',
);

function renderLine(line, keyBase, counter) {
  const nodes = [];
  let last = 0, m;
  BARE_LATEX_RE.lastIndex = 0;
  while ((m = BARE_LATEX_RE.exec(line))) {
    if (m.index > last) nodes.push(...renderInline(line.slice(last, m.index), `${keyBase}-i${counter.k++}`));
    nodes.push(<KaTeXSpan key={`${keyBase}-b${counter.k++}`} tex={m[0]} fallback={m[0]} />);
    last = BARE_LATEX_RE.lastIndex;
  }
  if (last < line.length) nodes.push(...renderInline(line.slice(last), `${keyBase}-i${counter.k++}`));
  return nodes;
}

function renderProse(text, keyBase, counter) {
  const nodes = [];
  text.split('\n').forEach((ln, li) => {
    if (li > 0) nodes.push(<br key={`${keyBase}-br${counter.k++}`} />);
    nodes.push(...renderLine(ln, keyBase, counter));
  });
  return nodes;
}

// Delimited LaTeX takes priority over everything else. The single-$ form
// follows pandoc's rule: the opening $ must have no space after it, the closing
// $ none before it and no digit after it. Without that, "costs $5 and $10" in a
// Business card rendered "5 and" as maths.
const LATEX_DELIM_RE = /\\\[(.+?)\\\]|\\\((.+?)\\\)|\$\$(.+?)\$\$|\$(?=\S)([^$\n]*?\S)\$(?!\d)/gs;

function renderWithLatex(text, keyBase) {
  const nodes = [];
  const counter = { k: 0 };
  let last = 0, m;
  LATEX_DELIM_RE.lastIndex = 0;
  while ((m = LATEX_DELIM_RE.exec(text))) {
    if (m.index > last) nodes.push(...renderProse(text.slice(last, m.index), `${keyBase}-p`, counter));
    const tex = m[1] ?? m[2] ?? m[3] ?? m[4];
    const display = m[1] !== undefined || m[3] !== undefined;
    nodes.push(<KaTeXSpan key={`${keyBase}-k${counter.k++}`} tex={tex} display={display} fallback={m[0]} />);
    last = LATEX_DELIM_RE.lastIndex;
  }
  if (last < text.length) nodes.push(...renderProse(text.slice(last), `${keyBase}-t`, counter));
  return nodes;
}

// A cloze card's blank (Trello C5/qa_decks.py's own check: 3+ underscores —
// "use ___"). Rendered as a short rule rather than literal underscores, so a
// fill-in-the-blank card reads as one instead of looking like a typo.
const BLANK_RE = /_{3,}/g;

function renderBlanks(text, keyBase) {
  const parts = text.split(BLANK_RE);
  if (parts.length === 1) return renderWithLatex(text, keyBase);
  const nodes = [];
  parts.forEach((part, idx) => {
    if (idx > 0) {
      nodes.push(
        <Box key={`${keyBase}-blank${idx}`} component="span" sx={{
          display: 'inline-block', minWidth: '3em', height: '1px',
          borderBottom: '2px solid currentColor', opacity: 0.55,
          mx: '0.25em', verticalAlign: 'baseline',
        }} />,
      );
    }
    nodes.push(...renderWithLatex(part, `${keyBase}-s${idx}`));
  });
  return nodes;
}

export default function MathText({ children, sx, ...props }) {
  const text = repairJsonEscapes(String(children ?? ''));
  return (
    <Box component="span" sx={{ whiteSpace: 'pre-wrap', '& .katex': { fontSize: '1.05em' }, ...sx }} {...props}>
      {renderBlanks(text, 'root')}
    </Box>
  );
}
