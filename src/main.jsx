import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { LocalizationProvider } from '@mui/x-date-pickers';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import App from './App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { MotionConfig } from 'motion/react';
import { reloadForNewBuild } from './lib/staleBuild.js';

// Enables dayjs().fromNow() ("3 days ago") used in Practice paper stats.
dayjs.extend(relativeTime);
import { ColorModeProvider } from './contexts/ColorModeContext.jsx';
import { AuthProvider } from './contexts/AuthContext.jsx';
import { DataProvider } from './contexts/DataContext.jsx';
import { GuidedSessionProvider } from './contexts/GuidedSessionContext.jsx';

// Vite fires this when a lazily-loaded page's file 404s, which after a
// deploy means this tab is running the previous build. Reloading once gets
// the new one, before the student ever sees a broken screen.
window.addEventListener('vite:preloadError', (e) => {
  e.preventDefault();
  reloadForNewBuild();
});

// HashRouter is used so the app works identically on Firebase Hosting and
// GitHub Pages (no server-side rewrite needed for deep links).
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
    {/* reducedMotion="user" makes EVERY motion component in the app respect the
        OS "reduce motion" setting without each one having to check. Vestibular
        disorders and motion sickness are common enough in a school-age audience
        that animation has to be opt-out, and nothing here honoured it before. */}
    <MotionConfig reducedMotion="user">
    <ColorModeProvider>
      <LocalizationProvider dateAdapter={AdapterDayjs}>
        <HashRouter>
          <AuthProvider>
            <DataProvider>
              <GuidedSessionProvider>
                <App />
              </GuidedSessionProvider>
            </DataProvider>
          </AuthProvider>
        </HashRouter>
      </LocalizationProvider>
    </ColorModeProvider>
    </MotionConfig>
    </ErrorBoundary>
  </React.StrictMode>
);
