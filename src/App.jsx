import { Suspense, useEffect, useState } from 'react';
import { lazyPage } from './lib/lazyPage.js';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { Box, CircularProgress, Typography, Button } from '@mui/material';
import { useAuth } from './contexts/AuthContext.jsx';
import { useData } from './contexts/DataContext.jsx';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import Today from './pages/Today.jsx';
import Subjects from './pages/Subjects.jsx';
import You from './pages/You.jsx';
import More from './pages/More.jsx';

// Split out of the main bundle (roadmap polish): each of these is either
// heavy in its own right - MockStudio and Practice drag in the PDF and
// question machinery, NoteEditor the rich-text editor and KaTeX - or rarely
// the first thing anyone opens. They load on navigation instead of being
// paid for by every student on every first visit.
// Session pulls in the card runner and, through it, KaTeX (258 kB). Keeping it
// eager meant a signed-out visitor downloaded a maths typesetter to look at a
// login page. It loads when a student actually starts studying, which is a
// deliberate tap rather than a page load.
// Named exports, so each gets its own default-shaped wrapper for lazyPage(),
// which retries a failed chunk and recovers from a mid-deploy tab.
const LegalPrivacy = lazyPage(() => import('./pages/Legal.jsx').then((m) => ({ default: m.Privacy })));
const LegalTerms = lazyPage(() => import('./pages/Legal.jsx').then((m) => ({ default: m.Terms })));
const Session = lazyPage(() => import('./pages/Session.jsx'));
const SubjectHub = lazyPage(() => import('./pages/SubjectHub.jsx'));
const TopicHub = lazyPage(() => import('./pages/TopicHub.jsx'));
const Stats = lazyPage(() => import('./pages/Stats.jsx'));
const CalendarView = lazyPage(() => import('./pages/CalendarView.jsx'));
const Timetable = lazyPage(() => import('./pages/Timetable.jsx'));
const Practice = lazyPage(() => import('./pages/Practice.jsx'));
const Friends = lazyPage(() => import('./pages/Friends.jsx'));
const Groups = lazyPage(() => import('./pages/Groups.jsx'));
const SharedDecks = lazyPage(() => import('./pages/SharedDecks.jsx'));
const NoteEditor = lazyPage(() => import('./pages/NoteEditor.jsx'));
const Admin = lazyPage(() => import('./pages/Admin.jsx'));
const MockStudio = lazyPage(() => import('./pages/MockStudio.jsx'));
const CrystalBall = lazyPage(() => import('./pages/CrystalBall.jsx'));
const BossRound = lazyPage(() => import('./pages/BossRound.jsx'));
const Onboarding = lazyPage(() => import('./pages/Onboarding.jsx'));
import AppSkeleton from './components/AppSkeleton.jsx';

/**
 * True only once `active` has been true for `delay` ms.
 *
 * Loading UI that appears instantly makes a fast app look slow: the eye reads
 * "there was a loading screen" as "that took a while", even when the whole
 * thing was 80ms. Below the threshold nothing is shown at all and the app just
 * appears (Trello #170).
 */
function useSlowEnoughToShow(active, delay = 300) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!active) { setShow(false); return undefined; }
    const t = setTimeout(() => setShow(true), delay);
    return () => clearTimeout(t);
  }, [active, delay]);
  return show;
}

// Signed-out / pre-auth: nothing is known yet, so a spinner is honest.
function FullScreenLoader() {
  return (
    <Box sx={{ height: '100dvh', display: 'grid', placeItems: 'center' }}>
      <CircularProgress />
    </Box>
  );
}

// The initial load failed and nothing was cached to fall back on (new device,
// private window, cleared storage) — a signed-in student with real data on
// the Pi, not a new account. Without this they'd land on the same "no
// subjects" screen a genuinely new sign-up sees, and completing Onboarding
// from there writes a duplicate subject once the Pi is reachable again.
function DataLoadErrorScreen({ onRetry }) {
  return (
    <Box sx={{ height: '100dvh', display: 'grid', placeItems: 'center', textAlign: 'center', px: 3 }}>
      <Box sx={{ maxWidth: 360 }}>
        <Typography variant="h6" sx={{ fontWeight: 700, mb: 1 }}>Couldn&apos;t load your data</Typography>
        <Typography color="text.secondary" sx={{ mb: 3 }}>
          We couldn&apos;t reach the server just now. Your subjects and progress are safe — check your connection and try again.
        </Typography>
        <Button variant="contained" onClick={onRetry}>Try again</Button>
      </Box>
    </Box>
  );
}

/** Suspense fallback that stays invisible unless the chunk is genuinely slow. */
function RouteFallback() {
  const show = useSlowEnoughToShow(true, 300);
  return show ? <FullScreenLoader /> : null;
}

export default function App() {
  const { user, loading } = useAuth();
  const { ready, dataLoadError, retryDataLoad, settings, subjects } = useData();

  // Decide once (when data first loads) whether to run the first-run subject
  // picker. Stored in state so it stays put while onboarding creates subjects —
  // otherwise the first inserted subject would flip the gate and unmount the
  // flow mid-seed. Existing accounts (with subjects) are never bounced in.
  // A failed load with zero subjects is never treated as "new account" here —
  // that's a returning student hitting an outage, not a sign-up, and running
  // Onboarding for them would write a duplicate subject once the Pi is back.
  const [showOnboarding, setShowOnboarding] = useState(null);
  useEffect(() => {
    if (ready && showOnboarding === null) {
      setShowOnboarding(!dataLoadError && !settings.onboarded && subjects.length === 0);
    }
  }, [ready, showOnboarding, dataLoadError, settings.onboarded, subjects.length]);

  // Both loading states are gated on actually being slow — a warm cache and a
  // decent connection now go straight to the app with nothing in between.
  const { pathname } = useLocation();
  const isLegalRoute = pathname === '/privacy' || pathname === '/terms';

  const booting = !loading && !!user && (!ready || showOnboarding === null);
  const showSpinner = useSlowEnoughToShow(loading);
  const showSkeleton = useSlowEnoughToShow(booting);

  // Privacy and terms resolve before the auth gate. A parent or a head of
  // year checking whether this is safe for their students will never sign in,
  // and "create an account to read the privacy policy" is not an answer.
  if (isLegalRoute) {
    return (
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/privacy" element={<LegalPrivacy />} />
          <Route path="/terms" element={<LegalTerms />} />
        </Routes>
      </Suspense>
    );
  }

  if (loading) return showSpinner ? <FullScreenLoader /> : null;
  if (!user) return <Login />;
  // Post-auth we know the shape of what is coming, so show that rather than a
  // spinner — but only once the wait is long enough to be worth acknowledging.
  if (booting) return showSkeleton ? <AppSkeleton /> : null;

  // Loaded, but the fetch failed and there was nothing cached to fall back on
  // — tell them, rather than showing the same "no subjects" screen a genuinely
  // new sign-up sees.
  if (dataLoadError && subjects.length === 0) {
    return <DataLoadErrorScreen onRetry={() => { setShowOnboarding(null); retryDataLoad(); }} />;
  }

  if (showOnboarding) {
    return (
      <Suspense fallback={<RouteFallback />}>
        <Onboarding onDone={() => setShowOnboarding(false)} />
      </Suspense>
    );
  }

  return (
    <Layout>
      <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/" element={<Today />} />
        <Route path="/session" element={<Session />} />
        <Route path="/subjects" element={<Subjects />} />
        <Route path="/subject/:id" element={<SubjectHub />} />
        <Route path="/progress" element={<Stats />} />
        <Route path="/you" element={<You />} />
        <Route path="/more" element={<More />} />
        <Route path="/note/:id" element={<NoteEditor />} />
        <Route path="/topic/:id" element={<TopicHub />} />
        <Route path="/calendar" element={<CalendarView />} />
        <Route path="/timetable" element={<Timetable />} />
        <Route path="/mock" element={<MockStudio />} />
        <Route path="/crystal" element={<CrystalBall />} />
        <Route path="/boss-round" element={<BossRound />} />
        <Route path="/friends" element={<Friends />} />
        <Route path="/groups" element={<Groups />} />
        <Route path="/shared-decks" element={<SharedDecks />} />
        <Route path="/admin" element={<Admin />} />
        <Route path="/privacy" element={<LegalPrivacy />} />
        <Route path="/terms" element={<LegalTerms />} />
        {/* Back-compat aliases for old bookmarks/links */}
        <Route path="/practice" element={<Practice />} />
        <Route path="/library" element={<Navigate to="/subjects" replace />} />
        <Route path="/stats" element={<Navigate to="/progress" replace />} />
        <Route path="/settings" element={<Navigate to="/you" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
    </Layout>
  );
}
