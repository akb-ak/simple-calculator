// Deliberately narrow: this exists to catch identifiers used but never
// defined or imported. The build doesn't (JS resolves names at runtime), so a
// missing import shipped to students as a crashed page (Trello #214).
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';

export default [
  { ignores: ['dist/**', 'node_modules/**', 'pi-daemon/**', 'scraper/**', 'marketing/**'] },
  {
    files: ['src/**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.node },
    },
    // react-hooks is registered only so the existing eslint-disable comments
    // that name its rules resolve; its rules are not turned on here.
    plugins: { react, 'react-hooks': reactHooks, 'jsx-a11y': jsxA11y },
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    rules: {
      'no-undef': 'error',
      'react/jsx-no-undef': 'error',
      'react/jsx-uses-vars': 'error',
      // An icon-only button (IconButton's children are always an SVG, never
      // text) with no aria-label announces only "button" to a screen reader
      // — three separate audits found this one file at a time (Trello "Add
      // an eslint-plugin-jsx-a11y rule for icon-only buttons instead of
      // fixing aria-labels one file at a time"). Neither option here is the
      // default: this rule's own fallback heuristic treats ANY unknown
      // custom-component child as "might render a label" — true for a real
      // custom component, but it means every @mui/icons-material import
      // (`<CloseIcon />` et al, always capitalised and childless) is
      // silently assumed accessible, which is exactly the pattern this rule
      // exists to catch. Listing every icon individually isn't practical —
      // '*Icon' matches the whole family by MUI's own naming convention
      // instead, so an icon child is checked for a label like anything else
      // rather than given the benefit of the doubt. depth:1 (not the
      // default 2) is paired with that: it's just enough to see a direct
      // text child (so a real `<button>Reload</button>` isn't flagged) while
      // not reaching past the icon into content this app never puts there.
      'jsx-a11y/control-has-associated-label': ['error', {
        controlComponents: ['IconButton', '*Icon'],
        depth: 1,
      }],
    },
  },
  {
    files: ['src/**/__tests__/**', 'src/**/*.test.{js,jsx}'],
    languageOptions: { globals: { ...globals.vitest } },
  },
];
