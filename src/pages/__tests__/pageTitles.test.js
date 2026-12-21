import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Trello #512. The audit found 3 of 16 pages using the shared h4 title block
// and the rest split three ways. This asserts the convention on the pages that
// have one, so the next page added copies it instead of inventing a fourth
// variant — the exact drift #498 is about.
//
// The exceptions are listed, not ignored, so a page leaving the convention has
// to be a decision someone wrote down rather than an oversight.
const read = (f) => readFileSync(join(process.cwd(), 'src/pages', f), 'utf8');

const TITLED = ['Timetable.jsx', 'Friends.jsx', 'Stats.jsx', 'CalendarView.jsx', 'Legal.jsx'];

describe('page titles (Trello #512)', () => {
  it.each(TITLED)('%s uses the shared h4 title block', (file) => {
    const s = read(file);
    // mb: 0.5 when a subtitle follows, mb: 3 when the title stands alone.
    // The subtitle is optional (Trello #526 removed the ones that only
    // restated the title); the title block itself is the convention.
    expect(s).toMatch(/variant="h4" sx=\{\{ fontWeight: 800, mb: (0\.5|3), fontSize: \{ xs: '1\.75rem', sm: '2\.125rem' \} \}\}/);
  });

  it.each(TITLED)('%s does not also carry an h6 page heading', (file) => {
    // The old Friends/Practice pattern: a small h6 + caption masquerading as a
    // page title. Section-level h6 inside a Card is fine; a bare one directly
    // under the page's root Box is what this is catching.
    const s = read(file);
    expect(s).not.toMatch(/\n {6}<Typography variant="h6">/);
  });

  it('documents the pages that deliberately have no page title', () => {
    // Today: a bespoke uppercase hero, kept as the landing tab's own identity.
    // Subjects: SectionHeader acts as its title.
    // You: the profile card carries the student's own name.
    // Settings: renders inside You, so a second page title would be wrong.
    // Admin: staff-only, outside the student-facing design language.
    // Practice: only ever renders embedded (/practice redirects), so its
    //   title block is unreachable.
    const noTitle = ['Today.jsx', 'Subjects.jsx', 'You.jsx', 'Settings.jsx', 'Admin.jsx'];
    for (const f of noTitle) {
      expect(read(f)).not.toMatch(/variant="h4" sx=\{\{ fontWeight: 800, mb: (0\.5|3), fontSize/);
    }
  });
});
