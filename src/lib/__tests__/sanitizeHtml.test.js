// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { sanitizeHtml, safeHref } from '../sanitizeHtml.js';

describe('safeHref', () => {
  it('keeps ordinary links', () => {
    expect(safeHref('https://ccea.org.uk')).toBe('https://ccea.org.uk');
    expect(safeHref('mailto:a@b.com')).toBe('mailto:a@b.com');
    expect(safeHref('/subjects')).toBe('/subjects');
    expect(safeHref('#top')).toBe('#top');
  });

  it('drops javascript: however it is dressed up', () => {
    expect(safeHref('javascript:alert(1)')).toBe(null);
    expect(safeHref('JaVaScRiPt:alert(1)')).toBe(null);
    expect(safeHref('  javascript:alert(1)')).toBe(null);
    // Browsers ignore control characters inside a scheme; a prefix check alone
    // would let this through.
    expect(safeHref('java\tscript:alert(1)')).toBe(null);
    expect(safeHref('java\nscript:alert(1)')).toBe(null);
  });

  it('drops data: and other exotic schemes', () => {
    expect(safeHref('data:text/html,<script>alert(1)</script>')).toBe(null);
    expect(safeHref('vbscript:msgbox(1)')).toBe(null);
    expect(safeHref('file:///etc/passwd')).toBe(null);
  });

  it('drops empty hrefs', () => {
    expect(safeHref('')).toBe(null);
    expect(safeHref(null)).toBe(null);
  });
});

describe('sanitizeHtml', () => {
  it('keeps ordinary note formatting', () => {
    const html = '<p>Osmosis is <strong>passive</strong></p><ul><li>water</li></ul>';
    expect(sanitizeHtml(html)).toBe(html);
  });

  it('strips event handlers', () => {
    const out = sanitizeHtml('<p onclick="steal()">hi</p>');
    expect(out).not.toContain('onclick');
    expect(out).toContain('hi');
  });

  it('removes an img payload entirely', () => {
    const out = sanitizeHtml('<img src=x onerror="alert(1)">');
    expect(out).not.toContain('onerror');
    expect(out).not.toContain('<img');
  });

  it('drops scripts and their contents', () => {
    const out = sanitizeHtml('<p>keep</p><script>alert(1)</script>');
    expect(out).toContain('keep');
    expect(out).not.toContain('alert(1)');
  });

  it('drops style blocks, which can be used to exfiltrate', () => {
    expect(sanitizeHtml('<style>body{background:url(//evil)}</style>')).toBe('');
  });

  it('unwraps unknown tags but keeps the words', () => {
    const out = sanitizeHtml('<marquee>revision notes</marquee>');
    expect(out).not.toContain('marquee');
    expect(out).toContain('revision notes');
  });

  it('strips a javascript: link but leaves its text', () => {
    const out = sanitizeHtml('<a href="javascript:alert(1)">click</a>');
    expect(out).not.toContain('javascript');
    expect(out).toContain('click');
  });

  it('hardens links that survive', () => {
    const out = sanitizeHtml('<a href="https://ccea.org.uk">spec</a>');
    expect(out).toContain('rel="noopener noreferrer"');
    expect(out).toContain('target="_blank"');
  });

  it('keeps the maths marker the editor round-trips', () => {
    expect(sanitizeHtml('<span data-tex="x^2">x²</span>')).toContain('data-tex');
  });

  it('handles empty and nested nasties', () => {
    expect(sanitizeHtml('')).toBe('');
    const out = sanitizeHtml('<div><p><b onmouseover="x()">deep</b></p></div>');
    expect(out).not.toContain('onmouseover');
    expect(out).toContain('deep');
  });
});
