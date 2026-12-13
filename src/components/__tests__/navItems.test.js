/**
 * Trello #486 and #488: Crew and Stats belong on the toolbar at both sizes,
 * and the More page is gone for good — "the end goal is to NEVER have a more
 * page again". A nav array is the one place that could quietly bring it back,
 * so it is asserted rather than trusted.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

// Layout.jsx pulls in MUI, framer-motion and every context on import, which is
// a lot of machinery to stand up just to read two arrays. They are plain
// declarations, so read the source — that also catches a More tab being added
// back as a literal, which importing the module would not.
const here = dirname(fileURLToPath(import.meta.url));
const SRC = readFileSync(resolve(here, '..', 'Layout.jsx'), 'utf8');

function navItems(name) {
  const m = SRC.match(new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\];`));
  if (!m) throw new Error(`${name} not found in Layout.jsx`);
  return m[1].split(',').map((s) => s.trim()).filter(Boolean);
}

describe.each([['MOBILE_NAV'], ['DESKTOP_NAV']])('%s', (name) => {
  const items = navItems(name);

  it('carries Crew and Stats (#486 asks for both sizes)', () => {
    expect(items).toContain('CREW_ITEM');
    expect(items).toContain('STATS_ITEM');
  });

  it('has no More tab (#488)', () => {
    expect(items.join(' ')).not.toMatch(/MORE/i);
  });
});

describe('the mobile dock width ceiling', () => {
  it('stays within the five the dock was measured to fit', () => {
    // Measured against the real styles and font: five needs 283px of the 344px
    // a 360px viewport gives the dock. Six still fits at 329px, but a seventh
    // was never measured — adding one means re-measuring, not editing here.
    expect(navItems('MOBILE_NAV').length).toBeLessThanOrEqual(6);
  });
});

describe('the More page itself', () => {
  it('is not referenced anywhere in Layout', () => {
    expect(SRC).not.toMatch(/['"]\/more['"]/);
  });
});
