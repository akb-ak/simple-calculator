// @vitest-environment jsdom
/**
 * Maths card rendering (Trello #197). Several of these strings are written as
 * ordinary JS literals on purpose: '\frac' in a JS string IS a form-feed plus
 * "rac", which is exactly how a card arrives when the model forgets to escape
 * its backslashes inside JSON.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import MathText from '../MathText.jsx';

afterEach(cleanup);

const renderMath = (s) => render(<MathText>{s}</MathText>).container;
const hasKatex = (c) => !!c.querySelector('.katex');

describe('MathText', () => {
  it('renders bare LaTeX that arrived with no delimiters', () => {
    const c = renderMath(String.raw`Half is \frac{1}{2} of it`);
    expect(hasKatex(c)).toBe(true);
    expect(c.textContent).not.toContain(String.raw`\frac`);
  });

  it('repairs \\frac mangled into a form-feed by JSON', () => {
    const c = renderMath('Half is \frac{1}{2}'); // form-feed + "rac"
    expect(hasKatex(c)).toBe(true);
    expect(c.textContent).not.toContain('\f');
  });

  it('repairs \\times mangled into a tab by JSON', () => {
    const c = renderMath('3 \times 4'); // tab + "imes"
    expect(hasKatex(c)).toBe(true);
    expect(c.textContent).not.toContain('imes');
  });

  it('repairs an over-escaped \\\\frac', () => {
    const c = renderMath(String.raw`\\frac{1}{2}`);
    expect(hasKatex(c)).toBe(true);
  });

  it('still renders delimited LaTeX', () => {
    expect(hasKatex(renderMath(String.raw`Area is \(\pi r^{2}\)`))).toBe(true);
  });

  it('does not treat money as maths', () => {
    const c = renderMath('It costs $5 and $10 to run');
    expect(hasKatex(c)).toBe(false);
    expect(c.textContent).toBe('It costs $5 and $10 to run');
  });

  it('leaves maths module codes alone rather than subscripting them', () => {
    const c = renderMath('Module C3 builds on S1 and P2');
    expect(hasKatex(c)).toBe(false);
    expect(c.textContent).toBe('Module C3 builds on S1 and P2');
  });

  it('leaves a lone element-plus-number that is not a molecule alone', () => {
    expect(hasKatex(renderMath('Vitamin B12'))).toBe(false);
  });

  it('still subscripts real chemical formulae', () => {
    expect(hasKatex(renderMath('CO2 and H2O'))).toBe(true);
    expect(hasKatex(renderMath('Oxygen is O2'))).toBe(true);
  });

  it('leaves plain prose exactly as written', () => {
    const c = renderMath('The cell has a nucleus.');
    expect(hasKatex(c)).toBe(false);
    expect(c.textContent).toBe('The cell has a nucleus.');
  });

  it('falls back to text, not a red error, when a guess will not parse', () => {
    const c = renderMath(String.raw`see \notarealcommand{ here`);
    expect(c.querySelector('.katex-error')).toBe(null);
  });

  it('falls back to text, not a red error, when delimited maths will not parse', () => {
    const c = renderMath(String.raw`Solve \(\frac{1}{2\) for x`);
    expect(c.querySelector('.katex-error')).toBe(null);
  });

  it('renders a cloze blank (3+ underscores) as a line, not literal underscores', () => {
    const c = renderMath('The process of ___ converts glucose into energy');
    expect(c.textContent).not.toContain('___');
    expect(c.textContent).toContain('The process of');
    expect(c.textContent).toContain('converts glucose into energy');
  });

  it('leaves a short underscore run (e.g. a chemical formula subscript) untouched', () => {
    const c = renderMath('CO_2');
    expect(hasKatex(c)).toBe(true);
  });
});
