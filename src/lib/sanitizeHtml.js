/**
 * HTML sanitising for note bodies.
 *
 * Notes are stored as HTML and put back on screen with innerHTML, which makes
 * them the app's one persistent script-injection surface. Three ways in:
 * pasting from another page (contenteditable keeps the source markup, tags and
 * event handlers included), AI-generated note content, and imported material.
 * Anything stored once runs every time that note is opened.
 *
 * Written as an allowlist rather than a blocklist. A blocklist of "dangerous"
 * tags is a losing game — anything not explicitly permitted here is dropped.
 *
 * This is not a replacement for a real sanitiser on a multi-tenant surface;
 * notes are per-user and never rendered to anyone else, so the job here is to
 * stop a student's own notes from being turned against them.
 */

// Formatting the editor can produce, plus what pasted prose reasonably needs.
const ALLOWED_TAGS = new Set([
  'P', 'DIV', 'SPAN', 'BR', 'HR',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'B', 'STRONG', 'I', 'EM', 'U', 'S', 'SUB', 'SUP', 'MARK',
  'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'CODE',
  'A', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD',
]);

// Anything not here is dropped — which covers every on* handler in one go,
// including ones that don't exist yet.
const ALLOWED_ATTRS = new Set(['href', 'title', 'colspan', 'rowspan', 'data-tex']);

// Content is discarded along with these, rather than being unwrapped: the text
// inside a <script> or <style> is code, not prose.
const DROP_WITH_CONTENT = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'NOSCRIPT', 'TEMPLATE']);

const SAFE_SCHEMES = ['http:', 'https:', 'mailto:'];

/**
 * A link target we're willing to render. Escaping quotes is not enough on its
 * own — `javascript:alert(1)` survives escaping and still runs on click — so
 * the scheme itself has to be checked.
 * @returns {string|null} the href to use, or null to drop the link
 */
export function safeHref(raw) {
  const url = String(raw ?? '').trim();
  if (!url) return null;
  // Relative, anchor and protocol-relative links carry no scheme to abuse.
  if (/^[#/]/.test(url) && !url.startsWith('//')) return url;
  // Strip control characters first: "java\tscript:" is parsed as a scheme by
  // browsers but slips a naive prefix check.
  const flat = [...url].filter((ch) => ch.charCodeAt(0) > 32).join('');
  const colon = flat.indexOf(':');
  if (colon === -1) return url; // no scheme at all, treat as relative
  const scheme = flat.slice(0, colon + 1).toLowerCase();
  return SAFE_SCHEMES.includes(scheme) ? url : null;
}

/**
 * Strip anything not on the allowlist from an HTML string.
 * Disallowed elements are unwrapped (their text survives) unless they're in
 * DROP_WITH_CONTENT, so sanitising a note never silently empties it.
 */
export function sanitizeHtml(html) {
  const input = String(html ?? '');
  if (!input) return '';
  // No DOM (SSR, tests, a worker): fall back to plain text rather than
  // returning markup nothing has checked.
  if (typeof document === 'undefined') return input.replace(/<[^>]*>/g, '');

  // <template> parses markup without running it or loading any resource —
  // an <img src=x onerror=...> in here never fires.
  const tpl = document.createElement('template');
  tpl.innerHTML = input;

  const walk = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 3) continue;               // text is always fine
      if (child.nodeType !== 1) { child.remove(); continue; } // comments, CDATA
      const tag = child.tagName.toUpperCase();

      if (DROP_WITH_CONTENT.has(tag)) { child.remove(); continue; }

      if (!ALLOWED_TAGS.has(tag)) {
        walk(child);
        child.replaceWith(...child.childNodes); // unwrap, keep the words
        continue;
      }

      for (const attr of [...child.attributes]) {
        const name = attr.name.toLowerCase();
        if (!ALLOWED_ATTRS.has(name)) { child.removeAttribute(attr.name); continue; }
        if (name === 'href') {
          const safe = safeHref(attr.value);
          if (safe === null) child.removeAttribute('href');
          else child.setAttribute('href', safe);
        }
      }
      // A link that survived opens away from the app, and must not hand the
      // opener a window reference.
      if (tag === 'A' && child.hasAttribute('href')) {
        child.setAttribute('rel', 'noopener noreferrer');
        child.setAttribute('target', '_blank');
      }
      walk(child);
    }
  };

  walk(tpl.content);
  return tpl.innerHTML;
}
