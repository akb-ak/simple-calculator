/**
 * Make model output with raw LaTeX safe to JSON.parse (Trello #197).
 *
 * Its own module, not part of ai.js, so it can be tested without loading
 * Firebase: ai.js initialises Firebase Auth on import, which throws in CI
 * where there is no API key.
 *
 * Models routinely forget to double the backslashes in LaTeX inside JSON. Two
 * failures follow, both silent: "\frac" / "\times" parse without error into
 * control characters, and "\sqrt" / "\pi" / "\cdot" are invalid escapes, so the
 * parse throws and the salvage path quietly DROPS that card. Doubling a lone
 * backslash that isn't a real JSON escape, or that starts one of those
 * commands, fixes both. Already-doubled pairs are consumed first and left
 * alone, and genuine escapes (\" \n é) are untouched.
 */

// LaTeX commands whose first letter is also a JSON escape: unescaped, "\frac"
// parses as form-feed + "rac" and "\times" as tab + "imes", silently.
const LATEX_WORDS = 'frac|forall|times|theta|text|tan|tau|triangle|to|beta|bar|binom|begin|bigg|big|rightarrow|rangle|rho|neq|nabla|nu';
const LATEX_ESCAPE_RE = new RegExp(
  String.raw`\\\\|\\(?=(?:${LATEX_WORDS})(?![A-Za-z]))|\\(?!["\\/bfnrtu])`, 'g');

export function escapeLatexForJson(t) {
  return String(t).replace(LATEX_ESCAPE_RE, (m) => (m.length === 2 ? m : '\\\\'));
}
