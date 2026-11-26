import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { ThemeProvider, CssBaseline, useMediaQuery } from '@mui/material';
import getTheme from '../theme.js';

const ColorModeContext = createContext(null);
export const useColorMode = () => useContext(ColorModeContext);

// New keys for the Console redesign — old `revise.*` values are ignored so
// every device boots into the new dark-first identity once.
const MODE_KEY   = 'revize.console.mode';
const ACCENT_KEY = 'revize.console.accent';
const DEFAULT_ACCENT = 'volt';

/**
 * Light/dark theming + accent with three mode preferences:
 * 'light', 'dark', 'system'. Dark is the default. Persists to localStorage.
 */
export function ColorModeProvider({ children }) {
  const prefersDark = useMediaQuery('(prefers-color-scheme: dark)');
  const [preference, setPreference] = useState(
    () => localStorage.getItem(MODE_KEY) || 'dark');
  const [accentColor, setAccentColorRaw] = useState(
    () => localStorage.getItem(ACCENT_KEY) || DEFAULT_ACCENT);

  useEffect(() => { localStorage.setItem(MODE_KEY, preference); }, [preference]);

  const setAccentColor = (c) => {
    setAccentColorRaw(c);
    localStorage.setItem(ACCENT_KEY, c);
  };

  const resolved = preference === 'system' ? (prefersDark ? 'dark' : 'light') : preference;
  const theme = useMemo(() => getTheme(resolved, accentColor), [resolved, accentColor]);

  const value = useMemo(() => ({
    preference,
    mode: resolved,
    setPreference,
    toggle: () => setPreference(resolved === 'dark' ? 'light' : 'dark'),
    accentColor,
    setAccentColor,
  }), [preference, resolved, accentColor]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <ColorModeContext.Provider value={value}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    </ColorModeContext.Provider>
  );
}
