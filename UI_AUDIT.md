# RevizeNAI UI Audit — 2026-06-09

## Summary
The app has a solid foundation: good colour system, Inter font, consistent MUI theme, dark mode, and an accent-colour picker. The main issues are weak visual hierarchy across pages, generic section headers, underpowered stat/card treatments, and a few broken UX flows (wrong back-nav targets).

---

## Issues by Impact

### P0 — Critical UX bugs
| # | Page | Issue |
|---|------|-------|
| 1 | SubjectHub | "Back" arrow navigates to `/` (home) instead of `/subjects` |

### P1 — High visual impact
| # | Page | Issue | Fix |
|---|------|-------|-----|
| 2 | All pages | Section headers (`subtitle2`) are visually indistinct from body text — no hierarchy signal | Create `SectionHeader` component with overline + accent treatment |
| 3 | Subjects | Left-border colour bar on subject cards is a dated 2016 pattern; no visual identity for each subject | Coloured initial-letter avatar |
| 4 | Stats | Activity bar chart is only 90px tall and bars are invisible for low values | Taller chart (140px), better label treatment |
| 5 | Stats | `StatCard` has no visual weight — just plain text on white card | Add tinted background based on colour prop |
| 6 | SubjectHub | Stat tiles use `alpha(colour, 0.08)` — barely perceptible in light mode | Bump to `0.12`, add subtle border |
| 7 | Today | Quick-action tiles are small and generic (flat alpha bg, small icon) | Gradient bg, larger icon box |

### P2 — Medium visual polish
| # | Page | Issue | Fix |
|---|------|-------|-----|
| 8 | common | `EmptyState` renders on bare background — floats awkwardly | Wrap in Card with subtle tinted bg |
| 9 | Today | Streak hero CTA ("keep it alive") is only in the h5 text; no direct action button when items are pending | Add inline "Start revising" button to hero |
|10 | theme | Typography scale missing `h1–h3` letter-spacing, `body1` line-height, `subtitle2` weight is too light | Tighten |
|11 | Today | Exam countdown cards are 130px min-width with compressed layout | 150px, better spacing inside |
|12 | TopicHub | Revision option cards are list-like, not action-oriented | Add coloured left border |

### P3 — Minor polish
| # | Issue |
|---|-------|
|13 | Login: `h3` headline uses `fontSize` inline — should be in theme |
|14 | Settings page not audited (embedded in You.jsx) |

---

## Changes Implemented

- [x] `theme.js` — improve typography scale
- [x] `common.jsx` — `SectionHeader` component + improved `EmptyState`
- [x] `Today.jsx` — SectionHeaders, better quick actions, hero CTA
- [x] `Subjects.jsx` — colour avatar replacing left border bar
- [x] `SubjectHub.jsx` — fix back nav, bump stat tile contrast
- [x] `Stats.jsx` — taller chart, tinted StatCards
- [x] `TopicHub.jsx` — coloured left border on option cards
- [x] `Today.jsx` — countdown rail widened to 152px, two-line subject names, and
      the hardcoded "DAYS" fixed ("T-1 DAY", "T-0 TODAY") — item 11
