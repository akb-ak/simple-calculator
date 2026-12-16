import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  Box, Tooltip, IconButton, Avatar, Typography, useMediaQuery, alpha, Container,
} from '@mui/material';
import { useTheme, keyframes } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import GridViewIcon from '@mui/icons-material/GridView';
import LibraryBooksIcon from '@mui/icons-material/LibraryBooks';
import QueryStatsIcon from '@mui/icons-material/QueryStats';
import Diversity3Icon from '@mui/icons-material/Diversity3';
import SchoolIcon from '@mui/icons-material/School';
import TerminalIcon from '@mui/icons-material/Terminal';
import LocalFireDepartmentIcon from '@mui/icons-material/LocalFireDepartment';
import DarkModeIcon from '@mui/icons-material/DarkMode';
import LightModeIcon from '@mui/icons-material/LightMode';
import CloseIcon from '@mui/icons-material/Close';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useColorMode } from '../contexts/ColorModeContext.jsx';
import { useData } from '../contexts/DataContext.jsx';
import { useGuidedSession } from '../contexts/GuidedSessionContext.jsx';
import { isAdmin } from '../lib/library.js';
import { buildTodayQueue } from '../lib/scheduler.js';
import { useStudyReminder, useOnlineStatus } from '../lib/reminders.js';
import { FONT_MONO } from '../theme.js';
import StreakCelebration from './StreakCelebration.jsx';
import LevelUpCelebration from './LevelUpCelebration.jsx';
import MilestoneCelebration from './MilestoneCelebration.jsx';
import { CountUp, Pulse } from './motion.jsx';
import FeedbackButton, { WeeklyFeedbackPrompt } from './FeedbackButton.jsx';
import { BUTTON_RESET } from './common.jsx';
import NotificationBell from './NotificationBell.jsx';
import GlobalSearch from './GlobalSearch.jsx';
import CookieNotice from './CookieNotice.jsx';
import VerifyEmailBanner from './VerifyEmailBanner.jsx';
import HelpDialog from './HelpDialog.jsx';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import SearchIcon from '@mui/icons-material/Search';
import DonateButton from './DonateButton.jsx';

// Console navigation. The Profile tab was removed — the avatar (top-right) is the
// single way into /you on every layout, so it doesn't need a nav slot too.
const HQ_ITEM       = { to: '/',          label: 'HQ',       icon: <GridViewIcon /> };
const SUBJECTS_ITEM = { to: '/subjects',  label: 'Subjects', icon: <LibraryBooksIcon /> };
const STATS_ITEM    = { to: '/progress',  label: 'Stats',    icon: <QueryStatsIcon /> };
const SCHOOL_ITEM   = { to: '/timetable', label: 'School',   icon: <SchoolIcon /> };
const CREW_ITEM     = { to: '/friends',   label: 'Crew',     icon: <Diversity3Icon /> };
const ADMIN_ITEM    = { to: '/admin',     label: 'Sys',      icon: <TerminalIcon /> };

// Desktop has the width for everything worth a top-level slot — including
// More itself (Trello #475): Groups and Boss round used to live only behind
// the mobile dock's More tile, with no desktop way in at all, so a desktop
// student simply couldn't reach them. More's own page already renders fine
// at any width; it just needed a tab like everything else.
// Stats sits last (Trello #501), matching the dock below. ADMIN_ITEM is
// appended after it for admins, so Sys stays the final item for the handful
// of people who see it at all.
export const DESKTOP_NAV = [
  HQ_ITEM, SUBJECTS_ITEM, SCHOOL_ITEM, CREW_ITEM, STATS_ITEM,
];
// The mobile dock is a fixed, centred bar. Crew and Stats join it here so the
// toolbar matches desktop, which already had both (Trello #486), and More is
// gone (#488) — everything it still held is on the profile page behind the
// avatar, reachable at every size.
//
// That leaves five, the ceiling this comment has always named. Measured
// against the real styles and font rather than assumed: five needs 283px and
// a 360px viewport gives the dock 344px (maxWidth: calc(100vw - 16px)). Six
// would still fit at 329px, but there is no sixth to add.
//
// Practice had a slot until Trello #483 folded it into each subject's own
// Papers tab rather than it staying a destination of its own.
export const MOBILE_NAV = [HQ_ITEM, SUBJECTS_ITEM, SCHOOL_ITEM, CREW_ITEM, STATS_ITEM];

const pageIn = keyframes`
  from { opacity: 0; transform: translateY(10px); }
  to   { opacity: 1; transform: none; }
`;

// The tab title never changed as you moved around, so two open tabs were
// indistinguishable and browser history was a wall of identical entries. HQ
// keeps the full searchable title from index.html — it's the page that actually
// gets indexed; everything else gets its own name (Trello #179).
const BASE_TITLE = 'RevizeNAI, CCEA GCSE & A-level revision, past papers & flashcards';
const STATIC_TITLES = {
  '/session': 'Study session',
  '/subjects': 'Subjects',
  '/progress': 'Progress',
  '/you': 'Profile',
  '/calendar': 'Planner',
  '/timetable': 'School',
  '/friends': 'Crew',
  '/admin': 'Admin',
};

function Wordmark({ onClick }) {
  return (
    <Box component="button" type="button" onClick={onClick} aria-label="RevizeNAI, go to HQ"
      sx={{ ...BUTTON_RESET, display: 'flex', alignItems: 'baseline', userSelect: 'none', mr: 1 }}>
      <Typography component="span" sx={{
        fontFamily: FONT_MONO, fontWeight: 800, fontSize: '1.02rem', letterSpacing: '0.02em',
        color: 'text.primary', lineHeight: 1,
      }}>
        REVIZE
        <Box component="span" sx={{ color: 'primary.main' }}>NAI</Box>
        <Box component="span" aria-hidden="true" sx={{
          color: 'primary.main',
          // CSS animation, so MotionConfig cannot reach it — guard it directly.
          '@media (prefers-reduced-motion: no-preference)': {
            animation: 'blink 1.2s steps(1) infinite',
            '@keyframes blink': { '50%': { opacity: 0 } },
          },
        }}>_</Box>
      </Typography>
    </Box>
  );
}

export default function Layout({ children }) {
  const theme = useTheme();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const { user } = useAuth();
  const { mode, toggle } = useColorMode();
  const { streak, topics, subjects, settings, studiedToday, assessments, level, xp, flashcardSessions, attempts } = useData();
  const { session: guidedSession, stop: stopGuided } = useGuidedSession();
  // Nine tabs plus the wordmark, streak, feedback, theme and avatar need more
  // than 900px. Below this the floating dock takes over, which handles any width.
  const isDesktop = useMediaQuery('(min-width:1150px)');

  const [searchOpen, setSearchOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  // Ctrl/Cmd+K, Ctrl+Space (Trello #231) and "/" the way most reading-heavy
  // sites do it — but "/" never fires while the student is typing into
  // something. The two modifier combos stay live even while typing, same as
  // any other app shortcut (Cmd+Space is Spotlight on a Mac, so that one's
  // Ctrl-only, no metaKey).
  useEffect(() => {
    const onKey = (e) => {
      const typing = /^(INPUT|TEXTAREA)$/.test(e.target?.tagName) || e.target?.isContentEditable;
      if ((e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === ' ' && e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Daily study reminder (opt-in, client-side). Counts due-but-unstudied topics.
  const pendingCount = useMemo(() => {
    const { queue } = buildTodayQueue(topics, settings, subjects, undefined, assessments);
    return queue.length;
  }, [topics, settings, subjects, assessments]);
  useStudyReminder({
    enabled: !!settings.notifyEnabled,
    hour: settings.notifyHour ?? 18,
    pending: pendingCount,
    studiedToday,
  });
  const online = useOnlineStatus();
  const isDark = mode === 'dark';

  // Name the tab after the page you're on. Drill-down routes resolve the real
  // entity, so a bookmarked topic reads "Photosynthesis · RevizeNAI" rather than
  // the same generic string every other tab shows.
  useEffect(() => {
    let name = STATIC_TITLES[pathname];
    if (!name) {
      const [, kind, id] = pathname.split('/');
      if (kind === 'subject') name = subjects.find((s) => s.id === id)?.name;
      else if (kind === 'topic') name = topics.find((t) => t.id === id)?.name;
    }
    document.title = name ? `${name} · RevizeNAI` : BASE_TITLE;
  }, [pathname, subjects, topics]);

  const edge = theme.custom?.edge || theme.palette.divider;
  const items = isAdmin(user) ? [...DESKTOP_NAV, ADMIN_ITEM] : DESKTOP_NAV;

  // Every page gets a way out except the ones with a tab in the nav that's
  // actually on screen — installed as a standalone PWA (e.g. on an iPad) there's
  // no browser chrome back button, so a page reached only by drilling in needs
  // its own exit. This has to follow the visible nav, not always the dock:
  // Stats has a desktop tab but reaches mobile only through More, so it
  // needs the back arrow on mobile and doesn't on desktop.
  // Subject Hub and Topic Hub are exceptions: each already renders its own
  // back link inside the page (Subject Hub's is a permanent "to Subjects"
  // breadcrumb, not history back), so adding this one on top of theirs put
  // two back buttons on screen at once (Trello #232).
  const OWN_BACK_NAV = [/^\/subject\//, /^\/topic\//];
  const showBack = !(isDesktop ? items : MOBILE_NAV).some((n) => n.to === pathname)
    && !OWN_BACK_NAV.some((re) => re.test(pathname));
  const goBack = () => {
    if (window.history.state?.idx > 0) nav(-1);
    else nav('/');
  };

  // ── desktop tab ──────────────────────────────────────────────────────────
  const TabItem = ({ n }) => {
    const active = pathname === n.to;
    return (
      <Box component="button" type="button" onClick={() => nav(n.to)}
        aria-current={active ? 'page' : undefined} sx={{
          ...BUTTON_RESET,
          px: 1.25, height: '100%', display: 'flex', alignItems: 'center', gap: 0.6,
          flexShrink: 0,
          position: 'relative', userSelect: 'none',
          color: active ? 'primary.main' : 'text.secondary',
          transition: 'color .12s',
          '&:hover': { color: 'text.primary' },
          '&::after': {
            content: '""', position: 'absolute', left: 8, right: 8, bottom: -2, height: 4,
            backgroundColor: active ? theme.palette.primary.main : 'transparent',
          },
        }}>
        <Box aria-hidden="true" sx={{ display: 'grid', placeItems: 'center', '& svg': { fontSize: 17 } }}>{n.icon}</Box>
        <Typography component="span" sx={{ fontFamily: FONT_MONO, fontWeight: 700, fontSize: '0.74rem', letterSpacing: '0.1em', textTransform: 'uppercase' }}>
          {n.label}
        </Typography>
      </Box>
    );
  };

  // ── streak counter ───────────────────────────────────────────────────────
  // Carries the level too. Both used to be stat tiles on HQ as well; the tiles
  // were the duplicate, since this bar is on every page and HQ is one of them.
  // Every control on the right of the top bar shares this, so they cannot
  // drift apart again (Trello #494, #496). Before: three icon sizes (20px on
  // Help and Search, 18px on notifications, 16px on the rest) and two padding
  // systems (MUI's size="small" versus the streak counter's own px/py), so the
  // row was visibly ragged in both height and weight.
  //
  // The fixed 32px box is what makes them equal: MUI sizes an IconButton from
  // its icon plus padding, so matching icons alone would still leave the
  // avatar (p: 0) and the streak counter (text, so it sets its own width) out
  // of line. The streak's own flame stays 16px — it sits beside text rather
  // than alone, so it is sized against the label, not the other buttons.
  const topBarControl = {
    height: 32, minWidth: 32, p: 0,
    border: `2px solid ${edge}`, borderRadius: 1, color: 'text.secondary',
    '& svg': { fontSize: 18 },
  };

  const StreakCounter = () => (
    <Tooltip title={[
      streak > 0 ? `${streak}-day streak, keep the chain alive` : 'Study today to start a streak',
      `Level ${level?.level ?? 1} · ${level?.title || 'Rookie'} · ${(xp || 0).toLocaleString()} XP`,
    ].join(' • ')}>
      <Box component="button" type="button" onClick={() => nav('/progress')}
        aria-label={`${streak}-day streak, level ${level?.level ?? 1}, go to Stats`} sx={{
          ...BUTTON_RESET,
          ...topBarControl,
          display: 'flex', alignItems: 'center', gap: 0.5, px: 1,
          border: `2px solid ${streak > 0 ? theme.palette.warning.main : edge}`,
          color: streak > 0 ? 'warning.main' : 'text.secondary',
          fontFamily: FONT_MONO, fontWeight: 800, fontSize: '0.8rem',
          transition: 'transform .1s',
          '&:hover': { transform: 'translate(-1px,-1px)' },
        }}>
        <Pulse active={streak > 0 && studiedToday} sx={{ display: 'flex' }}>
          <LocalFireDepartmentIcon aria-hidden="true" sx={{ fontSize: 16 }} />
        </Pulse>
        <CountUp value={streak} format={(n) => String(n).padStart(2, '0')} />
        <Box component="span" aria-hidden="true" sx={{ width: '1px', alignSelf: 'stretch', bgcolor: 'currentColor', opacity: 0.3, mx: 0.55 }} />
        <Box component="span" sx={{ fontSize: '0.72rem', opacity: 0.85 }}>L{level?.level ?? 1}</Box>
      </Box>
    </Tooltip>
  );

  return (
    <Box sx={{ minHeight: '100dvh', bgcolor: 'background.default', display: 'flex', flexDirection: 'column' }}>
      {/* Off-screen until focused. Without it, tabbing into any page means
          walking the whole nav bar again before reaching the content. */}
      <Box component="a" href="#main" sx={{
        position: 'absolute', left: -9999, top: 0, zIndex: 1400,
        px: 2, py: 1, borderRadius: 1, textDecoration: 'none',
        bgcolor: 'primary.main', color: 'primary.contrastText', fontWeight: 700,
        '&:focus': { left: 8, top: 8 },
      }}>
        Skip to content
      </Box>

      {/* ── command bar ──────────────────────────────────────────────────── */}
      <Box component="header" sx={{
        position: 'sticky', top: 0, zIndex: 1200, height: 54,
        display: 'flex', alignItems: 'center', gap: 1,
        px: { xs: 1.5, sm: 2.5 },
        borderBottom: `2px solid ${edge}`,
        bgcolor: alpha(theme.palette.background.default, 0.94),
        backdropFilter: 'blur(8px)',
      }}>
        <Wordmark onClick={() => nav('/')} />

        {isDesktop && (
          // Scrolls rather than wraps or squashes if a future tab (or a very
          // narrow "desktop") runs the row out of room.
          <Box component="nav" aria-label="Main" sx={{
            display: 'flex', alignSelf: 'stretch', ml: 2, minWidth: 0,
            overflowX: 'auto', scrollbarWidth: 'none',
            '&::-webkit-scrollbar': { display: 'none' },
          }}>
            {items.map((n) => <TabItem key={n.to} n={n} />)}
          </Box>
        )}

        <Box sx={{ flex: 1 }} />

        {/* Search sits before the live-state controls because it is the thing
            people reach for most, and it is a labelled button as well as a
            shortcut — a palette that only opens on Ctrl+K is invisible to most
            of the people who need it most. */}
        {/* Help belongs where someone is stuck — but a phone's top bar was
            already called crowded at six controls (Trello #142), so on mobile it
            goes to the More tab like Feedback did rather than making it eight.
            Search stays everywhere: it is the one people reach for most. */}
        {isDesktop && (
          <Tooltip title="How this works">
            <IconButton size="small" aria-label="Help, how this works"
              onClick={() => setHelpOpen(true)}
              sx={topBarControl}>
              <HelpOutlineIcon />
            </IconButton>
          </Tooltip>
        )}

        <Tooltip title="Search everything (Ctrl+K)">
          <IconButton size="small" aria-label="Search everything"
            onClick={() => setSearchOpen(true)}
            sx={topBarControl}>
            <SearchIcon />
          </IconButton>
        </Tooltip>

        <StreakCounter />

        <DonateButton sx={topBarControl} />

        <NotificationBell sx={topBarControl} />
        {/* Six controls crowd a phone's top bar (Trello #142). Feedback is the
            one you reach for least in the moment — everything else here is
            either live state (streak, notifications) or navigation — so on
            mobile it moves to the More tab instead. */}
        {isDesktop && (
          <FeedbackButton sx={topBarControl} />
        )}

        <Tooltip title={isDark ? 'Light mode' : 'Dark mode'}>
          <IconButton size="small" onClick={toggle}
            aria-label={isDark ? 'Light mode' : 'Dark mode'}
            sx={topBarControl}>
            {isDark ? <LightModeIcon /> : <DarkModeIcon />}
          </IconButton>
        </Tooltip>

        <Tooltip title="Profile">
          <IconButton size="small" onClick={() => nav('/you')} aria-label="Profile"
            sx={{ ...topBarControl, border: 0 }}>
            <Avatar src={user?.photoURL} sx={{ width: 32, height: 32, fontSize: '0.8rem', borderRadius: 1 }}>
              {user?.displayName?.[0] || 'U'}
            </Avatar>
          </IconButton>
        </Tooltip>
      </Box>

      {/* Mounted here, not next to the toolbar button, because that button is
          desktop-only — the ask has to reach phones too (Trello #185). */}
      <WeeklyFeedbackPrompt />

      {/* ── back link — a plain text link under the bar rather than another
          bordered icon squeezed into the already-busy command bar ─────────── */}
      {showBack && (
        <Box sx={{ px: { xs: 1.5, sm: 2.5 }, pt: 1 }}>
          <Box component="button" type="button" onClick={goBack} sx={{
            ...BUTTON_RESET,
            display: 'inline-flex', alignItems: 'center', gap: 0.4,
            color: 'text.secondary', '&:hover': { color: 'text.primary' },
          }}>
            <ArrowBackIcon aria-hidden="true" sx={{ fontSize: 16 }} />
            <Typography component="span" variant="body2" sx={{ fontWeight: 600 }}>Back</Typography>
          </Box>
        </Box>
      )}

      {/* ── offline strip ────────────────────────────────────────────────── */}
      {!online && (
        <Box sx={{
          px: 2, py: 0.6, textAlign: 'center',
          bgcolor: alpha(theme.palette.warning.main, 0.15),
          borderBottom: `2px solid ${theme.palette.warning.main}`,
        }}>
          <Typography sx={{ fontFamily: FONT_MONO, fontSize: '0.68rem', fontWeight: 700, letterSpacing: '0.06em', color: 'warning.main' }}>
            ⚠ OFFLINE, showing your last synced data. Changes may not save until you reconnect.
          </Typography>
        </Box>
      )}

      {/* ── guided "start today" strip — the way back into a running smart mix
          for a student who wandered off to look something up. The run itself
          lives on /session, so the strip is a resume handle, not a controller,
          and it hides while you're already in there. ──────────────────────── */}
      {guidedSession && pathname !== '/session' && (() => {
        const { steps, index } = guidedSession;
        const step = steps[index];
        return (
          <Box sx={{
            display: 'flex', alignItems: 'center', gap: 1, px: 2, py: 0.75,
            bgcolor: alpha(theme.palette.primary.main, 0.08),
            borderBottom: `2px solid ${theme.palette.primary.main}`,
          }}>
            <Box component="button" type="button" onClick={() => nav('/session')}
              sx={{ ...BUTTON_RESET, flex: 1, minWidth: 0, display: 'block' }}>
              <Typography component="span" display="block" sx={{ fontFamily: FONT_MONO, fontSize: '0.62rem', fontWeight: 700, letterSpacing: '0.08em', color: 'primary.main' }}>
                STEP {index + 1}/{steps.length}
              </Typography>
              <Typography component="span" display="block" variant="body2" sx={{ fontWeight: 700 }} noWrap>
                {step.title}{step.sub ? ` · ${step.sub}` : ''}
              </Typography>
            </Box>
            <Tooltip title="Back to your session">
              <IconButton size="small" color="primary" onClick={() => nav('/session')}
                aria-label="Back to your session"
                sx={{ border: `2px solid ${theme.palette.primary.main}`, borderRadius: 1 }}>
                <ArrowForwardIcon sx={{ fontSize: 16 }} />
              </IconButton>
            </Tooltip>
            <Tooltip title="End session">
              <IconButton size="small" onClick={stopGuided} sx={{ color: 'text.secondary' }} aria-label="End session">
                <CloseIcon sx={{ fontSize: 16 }} />
              </IconButton>
            </Tooltip>
          </Box>
        );
      })()}

      {/* ── page ─────────────────────────────────────────────────────────── */}
      {/* "md" (900px) left a third of a 1080p screen empty on either side —
          most of this app is data (plan rows, stat tiles, calendars, heatmaps)
          and all of it wants the width (Trello #192). Long-form prose sets its
          own reading measure instead of inheriting this. */}
      <Container component="main" id="main" maxWidth="xl"
        sx={{ flex: 1, py: 3, px: { xs: 2, sm: 3 }, pb: isDesktop ? 5 : 13 }}>
        <VerifyEmailBanner />
        <Box key={pathname} sx={{
          '@media (prefers-reduced-motion: no-preference)': {
            animation: `${pageIn} .22s ease-out`,
          },
        }}>
          {children}
        </Box>
      </Container>

      {/* ── floating mobile dock ─────────────────────────────────────────── */}
      {!isDesktop && (
        <Box component="nav" aria-label="Main" sx={{
          position: 'fixed', bottom: 14, left: '50%', transform: 'translateX(-50%)',
          zIndex: 1200, display: 'flex', gap: 0.25, px: 0.6, py: 0.6,
          // Five slots is the dock's ceiling and it now uses all five, so it has
          // to be pinned inside the viewport on a 360px phone rather than trusting
          // the labels to stay short.
          maxWidth: 'calc(100vw - 16px)',
          bgcolor: 'background.paper',
          border: `2px solid ${edge}`,
          borderRadius: 2,
          boxShadow: `5px 5px 0 0 ${edge}`,
        }}>
          {MOBILE_NAV.map((n) => {
            const active = pathname === n.to;
            return (
              <Box key={n.to} component="button" type="button" onClick={() => nav(n.to)}
                aria-current={active ? 'page' : undefined} sx={{
                  ...BUTTON_RESET,
                  // Was py: 0.6 / fontSize: 20, measuring ~40-44px tall — above
                  // WCAG's 24px floor but below the 44-48px most mobile
                  // guidelines want for primary navigation. This is the one
                  // nav surface a mostly-phone, mostly-teenage audience uses on
                  // every visit, so closer to that is worth the extra few px,
                  // even at the dock's five-slot width ceiling (horizontal
                  // space, not vertical, was the actual constraint there).
                  px: 1.1, py: 0.85, borderRadius: 1, textAlign: 'center',
                  flex: '0 1 auto', minWidth: 0,
                  color: active ? 'primary.contrastText' : 'text.secondary',
                  bgcolor: active ? 'primary.main' : 'transparent',
                  transition: 'background-color .12s, color .12s',
                }}>
                <Box aria-hidden="true" sx={{ display: 'grid', placeItems: 'center', '& svg': { fontSize: 22 } }}>{n.icon}</Box>
                <Typography component="span" display="block" sx={{ fontFamily: FONT_MONO, fontSize: '0.55rem', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', lineHeight: 1.2 }}>
                  {n.label}
                </Typography>
              </Box>
            );
          })}
        </Box>
      )}

      <CookieNotice />
      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
      <HelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
      <StreakCelebration streak={streak} userId={user?.uid} />
      <LevelUpCelebration level={level?.level} title={level?.title} userId={user?.uid} />
      <MilestoneCelebration flashcardSessions={flashcardSessions} topics={topics} subjects={subjects}
        attempts={attempts} userId={user?.uid} />
    </Box>
  );
}
