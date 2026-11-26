import { describe, it, expect } from 'vitest';
// Imported from its own module, not ai.js: ai.js starts Firebase Auth on load,
// which throws in CI where there's no API key. That is exactly what failed.
import { escapeLatexForJson } from '../latexJson.js';

// Each input is the RAW text a model sends back, so String.raw keeps the single
// backslashes exactly as they'd arrive over the wire.
const parse = (raw) => JSON.parse(escapeLatexForJson(raw));

describe('escapeLatexForJson', () => {
  it('keeps \\frac from turning into a form-feed', () => {
    expect(parse(String.raw`{"back":"\frac{1}{2}"}`).back).toBe(String.raw`\frac{1}{2}`);
  });

  it('keeps \\times from turning into a tab', () => {
    expect(parse(String.raw`{"back":"3 \times 4"}`).back).toBe(String.raw`3 \times 4`);
  });

  it('rescues cards that used to make the parse throw, and get dropped', () => {
    // \s and \p are not JSON escapes — JSON.parse on the raw text throws.
    const raw = String.raw`{"back":"\sqrt{2} and \pi r^2"}`;
    expect(() => JSON.parse(raw)).toThrow();
    expect(parse(raw).back).toBe(String.raw`\sqrt{2} and \pi r^2`);
  });

  it('leaves correctly doubled backslashes alone', () => {
    expect(parse(String.raw`{"back":"\\frac{1}{2}"}`).back).toBe(String.raw`\frac{1}{2}`);
  });

  it('leaves genuine JSON escapes alone', () => {
    const out = parse(String.raw`{"a":"line one\nline two","b":"say \"hi\"","c":"caf\u00e9"}`);
    expect(out.a).toBe('line one\nline two');
    expect(out.b).toBe('say "hi"');
    expect(out.c).toBe('café');
  });

  it('keeps delimiters intact', () => {
    expect(parse(String.raw`{"back":"\(x^{2}\)"}`).back).toBe(String.raw`\(x^{2}\)`);
  });

  it('is a no-op on output with no backslashes', () => {
    const raw = '[{"front":"What is osmosis?","back":"Water moving across a membrane."}]';
    expect(escapeLatexForJson(raw)).toBe(raw);
  });
});
