import { Box, Typography, Link, Divider } from '@mui/material';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { safeHref } from './sanitizeHtml.js';

/**
 * Lightweight, dependency-light Markdown + LaTeX renderer for the Notes section.
 * Supports headings, bold, italic, inline code, fenced code blocks, blockquotes,
 * ordered/unordered lists, horizontal rules, links, inline and display LaTeX maths
 * via KaTeX. Deliberately small — enough for rich study notes.
 *
 * NOTE: the tokenizer is written with a backtick constant + manual scanning
 * rather than regex literals, because esbuild's JSX lexer mishandles backticks
 * inside regular-expression literals.
 */

const BT = String.fromCharCode(96); // backtick
const FENCE = BT + BT + BT;

function MathSpan({ tex, display }) {
  let html;
  try {
    html = katex.renderToString(tex, { displayMode: display, throwOnError: false, output: 'html' });
  } catch {
    // The fallback goes through dangerouslySetInnerHTML too, so the source has
    // to be escaped — it is note text the student typed.
    html = '<code>' + String(tex).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</code>';
  }
  return (
    <Box component={display ? 'div' : 'span'}
      sx={{ overflowX: display ? 'auto' : 'visible', my: display ? 1 : 0 }}
      dangerouslySetInnerHTML={{ __html: html }} />
  );
}

const codeInlineSx = {
  px: 0.5, py: 0.1, borderRadius: 1, fontSize: '0.86em',
  bgcolor: 'action.hover', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
};

// Manual inline tokenizer → array of React nodes. Avoids regex backtick issues.
function renderInline(text, keyBase = 'i') {
  const nodes = [];
  let buf = '';
  let k = 0;
  const flush = () => { if (buf) { nodes.push(buf); buf = ''; } };
  const push = (node) => { flush(); nodes.push(node); };
  const linkRe = /^\[([^\]]+)\]\(([^)\s]+)\)/;

  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const key = `${keyBase}-${k++}`;
    const two = text.slice(i, i + 2);

    if (c === BT) {
      const end = text.indexOf(BT, i + 1);
      if (end > i) { push(<Box key={key} component="code" sx={codeInlineSx}>{text.slice(i + 1, end)}</Box>); i = end + 1; continue; }
    } else if (two === '$$') {
      const end = text.indexOf('$$', i + 2);
      if (end > i) { push(<MathSpan key={key} tex={text.slice(i + 2, end)} display />); i = end + 2; continue; }
    } else if (c === '$') {
      const end = text.indexOf('$', i + 1);
      if (end > i && !text.slice(i + 1, end).includes('\n')) { push(<MathSpan key={key} tex={text.slice(i + 1, end)} />); i = end + 1; continue; }
    } else if (two === '**') {
      const end = text.indexOf('**', i + 2);
      if (end > i) { push(<strong key={key}>{renderInline(text.slice(i + 2, end), key)}</strong>); i = end + 2; continue; }
    } else if (c === '*' || c === '_') {
      const end = text.indexOf(c, i + 1);
      if (end > i && !text.slice(i + 1, end).includes('\n')) { push(<em key={key}>{renderInline(text.slice(i + 1, end), key)}</em>); i = end + 1; continue; }
    } else if (c === '[') {
      const m = text.slice(i).match(linkRe);
      if (m) {
        // A markdown link is user-authored text: escaping the href is not
        // enough, since javascript: survives escaping and runs on click.
        const href = safeHref(m[2]);
        push(href
          ? <Link key={key} href={href} target="_blank" rel="noopener noreferrer">{m[1]}</Link>
          : <span key={key}>{m[1]}</span>);
        i += m[0].length; continue;
      }
    }
    buf += c;
    i += 1;
  }
  flush();
  return nodes;
}

const HEADING_VARIANT = { 1: 'h4', 2: 'h5', 3: 'h6', 4: 'subtitle1', 5: 'subtitle2', 6: 'subtitle2' };

const isBlockStart = (line) =>
  line.startsWith(FENCE) || /^#{1,6}\s/.test(line) || /^\s*>/.test(line)
  || /^\s*([-*+]|\d+\.)\s/.test(line) || /^\$\$\s*$/.test(line);

export default function Markdown({ source = '' }) {
  const lines = String(source).replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.startsWith(FENCE)) {
      const bufc = [];
      i++;
      while (i < lines.length && !lines[i].startsWith(FENCE)) { bufc.push(lines[i]); i++; }
      i++;
      blocks.push(
        <Box key={key++} component="pre" sx={{
          p: 1.5, borderRadius: 2, bgcolor: 'action.hover', overflowX: 'auto',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '0.85rem', my: 1,
        }}>{bufc.join('\n')}</Box>
      );
      continue;
    }

    // Display math block $$ ... $$ spanning lines
    if (/^\$\$\s*$/.test(line)) {
      const bufm = [];
      i++;
      while (i < lines.length && !/^\$\$\s*$/.test(lines[i])) { bufm.push(lines[i]); i++; }
      i++;
      blocks.push(<MathSpan key={key++} tex={bufm.join('\n')} display />);
      continue;
    }

    if (/^\s*$/.test(line)) { i++; continue; }

    if (/^\s*([-*_])\1\1+\s*$/.test(line)) { blocks.push(<Divider key={key++} sx={{ my: 2 }} />); i++; continue; }

    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      blocks.push(
        <Typography key={key++} variant={HEADING_VARIANT[h[1].length]} sx={{ mt: 2, mb: 0.5, fontWeight: 700 }}>
          {renderInline(h[2], `h${key}`)}
        </Typography>
      );
      i++; continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const bufq = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) { bufq.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
      blocks.push(
        <Box key={key++} sx={{ borderLeft: '3px solid', borderColor: 'primary.main', pl: 1.5, my: 1, color: 'text.secondary' }}>
          {bufq.map((b, bi) => <Typography key={bi} variant="body2">{renderInline(b, `q${key}-${bi}`)}</Typography>)}
        </Box>
      );
      continue;
    }

    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items = [];
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*+]|\d+\.)\s+/, ''));
        i++;
      }
      blocks.push(
        <Box key={key++} component={ordered ? 'ol' : 'ul'} sx={{ pl: 3, my: 0.5 }}>
          {items.map((it, ii) => (
            <Typography key={ii} component="li" variant="body2" sx={{ mb: 0.25 }}>
              {renderInline(it, `l${key}-${ii}`)}
            </Typography>
          ))}
        </Box>
      );
      continue;
    }

    // Paragraph
    const para = [line];
    i++;
    while (i < lines.length && !/^\s*$/.test(lines[i]) && !isBlockStart(lines[i])) { para.push(lines[i]); i++; }
    blocks.push(
      <Typography key={key++} variant="body1" sx={{ my: 0.75, lineHeight: 1.7 }}>
        {para.map((p, pi) => (
          <Box component="span" key={pi}>
            {renderInline(p, `p${key}-${pi}`)}
            {pi < para.length - 1 && <br />}
          </Box>
        ))}
      </Typography>
    );
  }

  return <Box sx={{ '& .katex': { fontSize: '1.05em' } }}>{blocks}</Box>;
}

// ── HTML helpers for the WYSIWYG rich editor ──────────────────────────────────

const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s) => escHtml(s).replace(/"/g, '&quot;');

/** Render LaTeX to a self-contained, non-editable inline/block span (keeps the
 *  source tex in data-tex so it survives a round-trip through the editor). */
export function mathHtml(tex, display = false) {
  let rendered;
  try { rendered = katex.renderToString(tex, { displayMode: display, throwOnError: false, output: 'html' }); }
  catch { rendered = escHtml(tex); }
  const cls = display ? 'rev-math rev-math-block' : 'rev-math';
  return `<span class="${cls}" data-tex="${escAttr(tex)}" contenteditable="false">${rendered}</span>`;
}

// Inline markdown → HTML string (used only to migrate legacy markdown notes).
function inlineToHtml(text) {
  let out = '';
  let i = 0;
  const linkRe = /^\[([^\]]+)\]\(([^)\s]+)\)/;
  while (i < text.length) {
    const c = text[i];
    const two = text.slice(i, i + 2);
    if (c === BT) {
      const end = text.indexOf(BT, i + 1);
      if (end > i) { out += '<code>' + escHtml(text.slice(i + 1, end)) + '</code>'; i = end + 1; continue; }
    } else if (two === '$$') {
      const end = text.indexOf('$$', i + 2);
      if (end > i) { out += mathHtml(text.slice(i + 2, end), true); i = end + 2; continue; }
    } else if (c === '$') {
      const end = text.indexOf('$', i + 1);
      if (end > i && !text.slice(i + 1, end).includes('\n')) { out += mathHtml(text.slice(i + 1, end)); i = end + 1; continue; }
    } else if (two === '**') {
      const end = text.indexOf('**', i + 2);
      if (end > i) { out += '<strong>' + inlineToHtml(text.slice(i + 2, end)) + '</strong>'; i = end + 2; continue; }
    } else if (c === '*' || c === '_') {
      const end = text.indexOf(c, i + 1);
      if (end > i && !text.slice(i + 1, end).includes('\n')) { out += '<em>' + inlineToHtml(text.slice(i + 1, end)) + '</em>'; i = end + 1; continue; }
    } else if (c === '[') {
      const m = text.slice(i).match(linkRe);
      if (m) {
        const href = safeHref(m[2]);
        out += href
          ? '<a href="' + escAttr(href) + '" target="_blank" rel="noopener noreferrer">' + escHtml(m[1]) + '</a>'
          : escHtml(m[1]);
        i += m[0].length; continue;
      }
    }
    out += escHtml(c);
    i += 1;
  }
  return out;
}

/** Convert a legacy markdown note body to the HTML the rich editor stores. */
export function markdownToHtml(source = '') {
  const lines = String(source).replace(/\r\n/g, '\n').split('\n');
  const html = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith(FENCE)) {
      const buf = [];
      i++;
      while (i < lines.length && !lines[i].startsWith(FENCE)) { buf.push(lines[i]); i++; }
      i++;
      html.push('<pre>' + escHtml(buf.join('\n')) + '</pre>');
      continue;
    }
    if (/^\$\$\s*$/.test(line)) {
      const buf = [];
      i++;
      while (i < lines.length && !/^\$\$\s*$/.test(lines[i])) { buf.push(lines[i]); i++; }
      i++;
      html.push('<p>' + mathHtml(buf.join('\n'), true) + '</p>');
      continue;
    }
    if (/^\s*$/.test(line)) { i++; continue; }
    if (/^\s*([-*_])\1\1+\s*$/.test(line)) { html.push('<hr>'); i++; continue; }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { html.push(`<h${h[1].length}>` + inlineToHtml(h[2]) + `</h${h[1].length}>`); i++; continue; }
    if (/^\s*>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
      html.push('<blockquote>' + buf.map(inlineToHtml).join('<br>') + '</blockquote>');
      continue;
    }
    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items = [];
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*+]|\d+\.)\s+/, '')); i++;
      }
      const tag = ordered ? 'ol' : 'ul';
      html.push(`<${tag}>` + items.map((it) => '<li>' + inlineToHtml(it) + '</li>').join('') + `</${tag}>`);
      continue;
    }
    const para = [line];
    i++;
    while (i < lines.length && !/^\s*$/.test(lines[i]) && !isBlockStart(lines[i])) { para.push(lines[i]); i++; }
    html.push('<p>' + para.map(inlineToHtml).join('<br>') + '</p>');
  }
  return html.join('\n');
}

const looksLikeHtml = (s) => /<(p|div|h[1-6]|ul|ol|li|br|pre|blockquote|strong|em|span|b|i)[\s/>]/i.test(s);

/** Normalise a stored note body to HTML for the editor (migrates old markdown). */
export function noteBodyToHtml(body = '') {
  if (!body) return '';
  return looksLikeHtml(body) ? body : markdownToHtml(body);
}

/** Plain text from the editor's HTML, used when generating flashcards. Math
 *  elements contribute their source LaTeX rather than rendered glyphs. */
export function htmlToPlain(html = '') {
  if (typeof document === 'undefined') return String(html).replace(/<[^>]+>/g, ' ');
  const div = document.createElement('div');
  div.innerHTML = html;
  div.querySelectorAll('[data-tex]').forEach((el) => { el.textContent = ` ${el.getAttribute('data-tex')} `; });
  div.querySelectorAll('br').forEach((el) => el.replaceWith('\n'));
  div.querySelectorAll('p,div,h1,h2,h3,h4,h5,h6,li,blockquote,pre').forEach((el) => el.append('\n'));
  return (div.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
}

/** Strip markdown/LaTeX to plain text — used when feeding notes into flashcard generation. */
export function markdownToPlain(source = '') {
  const codeFence = new RegExp(FENCE + '[\\s\\S]*?' + FENCE, 'g');
  const inlineCode = new RegExp(BT + '([^' + BT + ']+)' + BT, 'g');
  return String(source)
    .replace(codeFence, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\$[^$\n]+\$/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*([-*+]|\d+\.)\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(inlineCode, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
}
