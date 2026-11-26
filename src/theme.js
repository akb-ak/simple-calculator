import { createTheme, alpha } from '@mui/material/styles';

/**
 * RevizeNAI "Console" design system — dark-first neo-brutalism.
 *
 * Sharp corners, 2px hard borders, offset block shadows, electric accents,
 * Space Grotesk display type with JetBrains Mono data labels. Nothing soft,
 * nothing pastel, nothing pill-shaped.
 */

export const ACCENT_PRESETS = [
  { value: 'volt',      label: 'Volt',      swatch: '#C6F432' },
  { value: 'cyan',      label: 'Cyan',      swatch: '#48E5F2' },
  { value: 'magenta',   label: 'Magenta',   swatch: '#FF5CE1' },
  { value: 'tangerine', label: 'Tangerine', swatch: '#FFA62E' },
  { value: 'crimson',   label: 'Crimson',   swatch: '#FF4D5E' },
  { value: 'mint',      label: 'Mint',      swatch: '#4DF2A6' },
];

// Each accent: neon (dark mode main), ink-contrast text on neon, and a deeper
// tone used as light-mode main so contrast holds on paper backgrounds.
const ACCENTS = {
  volt:      { neon: '#C6F432', deep: '#4D7C0F', on: '#101400' },
  cyan:      { neon: '#48E5F2', deep: '#0E7490', on: '#001417' },
  magenta:   { neon: '#FF5CE1', deep: '#A21CAF', on: '#1A0016' },
  tangerine: { neon: '#FFA62E', deep: '#C2410C', on: '#1A0E00' },
  crimson:   { neon: '#FF4D5E', deep: '#BE123C', on: '#1A0004' },
  mint:      { neon: '#4DF2A6', deep: '#047857', on: '#001A0F' },
};

export const FONT_DISPLAY = '"Space Grotesk", "Inter", system-ui, sans-serif';
export const FONT_MONO = '"JetBrains Mono", "Cascadia Code", "Consolas", monospace';

export default function getTheme(mode = 'dark', accentKey = 'volt') {
  const isDark = mode === 'dark';
  const ac = ACCENTS[accentKey] || ACCENTS.volt;

  const ink = '#15161A';      // light-mode text / borders
  const bone = '#EDEAE2';     // light-mode background (warm bone, not white)

  const palette = isDark
    ? {
        mode: 'dark',
        primary:    { main: ac.neon, light: alpha(ac.neon, 0.16), dark: ac.neon, contrastText: ac.on },
        secondary:  { main: '#9BA0AE', light: '#2A2D36' },
        success:    { main: '#4DF2A6', light: '#0E2A1D', dark: '#86F7C4' },
        warning:    { main: '#FFA62E', light: '#2A1D08' },
        error:      { main: '#FF4D5E', light: '#2A0B10' },
        info:       { main: '#48E5F2', light: '#082226' },
        background: { default: '#0B0C0F', paper: '#13151A' },
        text:       { primary: '#F2F3F5', secondary: '#8C92A3', disabled: '#565B68' },
        divider:    '#272A33',
      }
    : {
        mode: 'light',
        primary:    { main: ac.deep, light: alpha(ac.deep, 0.10), dark: ac.deep, contrastText: '#FFFFFF' },
        secondary:  { main: '#4B4F5C', light: '#DEDAD0' },
        success:    { main: '#047857', light: '#D8F3E6' },
        warning:    { main: '#C2410C', light: '#FDEAD7' },
        error:      { main: '#BE123C', light: '#FBE2E8' },
        info:       { main: '#0E7490', light: '#DCF3F7' },
        background: { default: bone, paper: '#FAF8F3' },
        text:       { primary: ink, secondary: '#5A5D68', disabled: '#9A9CA6' },
        divider:    '#C9C5BA',
      };

  // Hard structural border + the signature offset block shadow.
  const edge = isDark ? '#2E323D' : ink;
  const blockShadow = (px = 4, c = edge) => `${px}px ${px}px 0 0 ${c}`;
  const accentShadow = (px = 4) => `${px}px ${px}px 0 0 ${isDark ? alpha(ac.neon, 0.9) : ink}`;

  return createTheme({
    palette,
    shape: { borderRadius: 4 },

    typography: {
      fontFamily: FONT_DISPLAY,
      h1: { fontWeight: 700, letterSpacing: '-0.04em', textTransform: 'uppercase' },
      h2: { fontWeight: 700, letterSpacing: '-0.03em', textTransform: 'uppercase' },
      h3: { fontWeight: 700, letterSpacing: '-0.02em' },
      h4: { fontWeight: 700, letterSpacing: '-0.02em' },
      h5: { fontWeight: 700, letterSpacing: '-0.01em' },
      h6: { fontWeight: 700 },
      subtitle1: { fontWeight: 600 },
      subtitle2: { fontFamily: FONT_MONO, fontWeight: 700, fontSize: '0.78rem', letterSpacing: '0.04em', textTransform: 'uppercase' },
      body1: { lineHeight: 1.6 },
      body2: { lineHeight: 1.55 },
      caption: { letterSpacing: '0.01em' },
      button: { fontFamily: FONT_DISPLAY, textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.07em' },
      overline: { fontFamily: FONT_MONO, letterSpacing: '0.14em', fontWeight: 700, fontSize: '0.66rem' },
    },

    custom: { edge, blockShadow, accentShadow, neon: isDark ? ac.neon : ac.deep, mono: FONT_MONO },

    components: {
      MuiCssBaseline: {
        styleOverrides: {
          '*': { scrollbarWidth: 'thin', scrollbarColor: `${alpha(palette.text.secondary, 0.35)} transparent` },
          '*::-webkit-scrollbar': { width: 8, height: 8 },
          '*::-webkit-scrollbar-track': { background: 'transparent' },
          '*::-webkit-scrollbar-thumb': { background: alpha(palette.text.secondary, 0.35), borderRadius: 0 },
          body: { backgroundColor: palette.background.default },
          '::selection': { background: isDark ? ac.neon : ac.deep, color: isDark ? ac.on : '#fff' },
        },
      },

      // ── Cards: hard frame, no float ─────────────────────────────────────
      MuiCard: {
        defaultProps: { elevation: 0 },
        styleOverrides: {
          root: {
            border: `2px solid ${edge}`,
            borderRadius: 6,
            backgroundImage: 'none',
            boxShadow: 'none',
            transition: 'transform .12s ease, box-shadow .12s ease, border-color .12s ease',
          },
        },
      },
      MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },

      // ── Buttons: squared, loud, physically clicky ───────────────────────
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: {
            borderRadius: 6,
            paddingLeft: 18,
            paddingRight: 18,
            transition: 'transform .1s ease, box-shadow .1s ease, background-color .1s ease',
          },
          contained: {
            border: `2px solid ${edge}`,
            boxShadow: blockShadow(3),
            '&:hover': { boxShadow: blockShadow(5), transform: 'translate(-1px,-1px)' },
            '&:active': { boxShadow: blockShadow(0), transform: 'translate(2px,2px)' },
          },
          outlined: {
            borderWidth: 2,
            borderColor: edge,
            color: palette.text.primary,
            '&:hover': { borderWidth: 2, borderColor: isDark ? ac.neon : ac.deep, backgroundColor: alpha(isDark ? ac.neon : ac.deep, 0.08) },
          },
          sizeLarge: { paddingTop: 12, paddingBottom: 12 },
        },
      },
      MuiIconButton: {
        styleOverrides: { root: { borderRadius: 6 } },
      },

      // ── Chips: square data tags in mono ──────────────────────────────────
      MuiChip: {
        styleOverrides: {
          root: {
            fontFamily: FONT_MONO,
            fontWeight: 600,
            borderRadius: 4,
            letterSpacing: '0.02em',
          },
          outlined: { borderWidth: 1.5, borderColor: alpha(edge, isDark ? 1 : 0.6) },
        },
      },

      // ── Inputs ───────────────────────────────────────────────────────────
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: 6,
            '& .MuiOutlinedInput-notchedOutline': { borderWidth: 2, borderColor: alpha(edge, isDark ? 1 : 0.55) },
            '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: isDark ? alpha(ac.neon, 0.6) : ink },
          },
        },
      },
      MuiInputLabel: { styleOverrides: { root: { fontFamily: FONT_MONO, fontSize: '0.85rem' } } },

      // ── Surfaces ─────────────────────────────────────────────────────────
      MuiAppBar: {
        defaultProps: { elevation: 0, color: 'inherit' },
        styleOverrides: {
          root: {
            borderBottom: `2px solid ${edge}`,
            backgroundColor: alpha(palette.background.default, 0.92),
            backdropFilter: 'blur(10px)',
            backgroundImage: 'none',
          },
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: {
            borderRadius: 8,
            border: `2px solid ${edge}`,
            boxShadow: blockShadow(8),
            backgroundImage: 'none',
          },
        },
      },
      MuiDrawer: {
        styleOverrides: {
          paper: { backgroundImage: 'none', borderRight: `2px solid ${edge}` },
        },
      },

      // ── Misc controls ────────────────────────────────────────────────────
      MuiListItemButton: {
        styleOverrides: {
          root: {
            borderRadius: 6,
            '&.Mui-selected': {
              backgroundColor: alpha(isDark ? ac.neon : ac.deep, 0.14),
              '&:hover': { backgroundColor: alpha(isDark ? ac.neon : ac.deep, 0.18) },
            },
          },
        },
      },
      MuiTooltip: {
        defaultProps: { arrow: false },
        styleOverrides: {
          tooltip: {
            backgroundColor: isDark ? '#F2F3F5' : ink,
            color: isDark ? '#0B0C0F' : '#F2F3F5',
            fontFamily: FONT_MONO,
            fontSize: '0.72rem',
            borderRadius: 4,
            padding: '6px 10px',
          },
        },
      },
      MuiLinearProgress: {
        styleOverrides: {
          root: {
            borderRadius: 0,
            height: 8,
            border: `1.5px solid ${alpha(edge, isDark ? 1 : 0.5)}`,
            backgroundColor: isDark ? '#1A1D24' : alpha(ink, 0.07),
          },
          bar: { borderRadius: 0 },
        },
      },
      MuiAlert: {
        styleOverrides: {
          root: { borderRadius: 6, border: `2px solid currentColor` },
        },
      },
      MuiBottomNavigation: { styleOverrides: { root: { backgroundColor: 'transparent' } } },
      MuiDivider: { styleOverrides: { root: { borderColor: palette.divider } } },
      MuiSkeleton: { styleOverrides: { root: { borderRadius: 4 } } },
      MuiAvatar: { styleOverrides: { root: { border: `2px solid ${edge}`, borderRadius: 6 } } },
      MuiTabs: {
        styleOverrides: {
          indicator: { height: 4, borderRadius: 0 },
        },
      },
      MuiTab: {
        styleOverrides: {
          root: { fontFamily: FONT_MONO, textTransform: 'uppercase', letterSpacing: '0.08em', fontWeight: 700 },
        },
      },
    },
  });
}
