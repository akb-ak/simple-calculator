import { useMemo, useState } from 'react';
import * as motion from 'motion/react-client';
import { AnimatePresence } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Typography, Stack, Button, IconButton, alpha,
  ToggleButtonGroup, ToggleButton, Tooltip,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CloseIcon from '@mui/icons-material/Close';
import PsychologyIcon from '@mui/icons-material/Psychology';
import StyleIcon from '@mui/icons-material/Style';
import DescriptionIcon from '@mui/icons-material/Description';
import AssignmentIcon from '@mui/icons-material/Assignment';
import MilitaryTechIcon from '@mui/icons-material/MilitaryTech';
import dayjs from 'dayjs';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useData } from '../contexts/DataContext.jsx';
import { useGuidedSession } from '../contexts/GuidedSessionContext.jsx';
import { useTodayPlan, SESSION_LENGTHS } from '../lib/todayPlan.js';
import { daysBetween, fmtNice } from '../lib/dates.js';
import { minutesOn, cardsOn, MIN_CARDS_FOR_STUDY_DAY } from '../lib/stats.js';
import { cardApplies } from '../lib/topicCards.js';
import { canPlayBossRound, pickBossRoundCards, recordBossRound, scoreToBeat, thisWeekRecord } from '../lib/bossRound.js';
import { EmptyState, BUTTON_RESET } from '../components/common.jsx';
import ReviewDialog from '../components/ReviewDialog.jsx';
import MiniLeaderboard from '../components/MiniLeaderboard.jsx';
import TaskList from '../components/TaskList.jsx';
import FlashcardStudy from '../components/FlashcardStudy.jsx';
import ReminderOffer from '../components/ReminderOffer.jsx';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import { FONT_MONO } from '../theme.js';

const examRank = (d) => (d ? daysBetween(dayjs(), d) : 99999);

const STEP_ICONS = {
  review: PsychologyIcon, flashcards: StyleIcon,
  question: DescriptionIcon, task: AssignmentIcon,
};
const STEP_TONE = {
  review: 'primary', flashcards: 'secondary', question: 'info', task: 'warning',
};

// Mono section label: // LIKE THIS ────────
function ConsoleHeader({ children, action }) {
  return (
    <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 1.25, mt: 2.5 }}>
      <Typography sx={{
        fontFamily: FONT_MONO, fontWeight: 700, fontSize: '0.72rem',
        letterSpacing: '0.16em', color: 'primary.main', whiteSpace: 'nowrap',
      }}>
        {'//'} {children}
      </Typography>
      <Box sx={{ flex: 1, height: 2, bgcolor: 'divider' }} />
      {action}
    </Stack>
  );
}

export default function Today() {
  const nav = useNavigate();
  const theme = useTheme();
  const edge = theme.custom?.edge || theme.palette.divider;
  const { user } = useAuth();
  // `topics` is only for the "already did this, just log it" tick — the plan
  // itself comes from useTodayPlan, never from re-deriving anything here.
  const {
    topics, subjects, flashcards, settings, saveSettings, recordReview, streak, studiedToday, flashcardSessions,
    reviews, attempts, frozenDays, freezesLeft, repairedDays,
  } = useData();
  const { start: startSession } = useGuidedSession();
  const [active, setActive] = useState(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  // The Boss Round runs here now rather than on a page of its own
  // (Trello #485). #482 put the teaser on Today but kept /boss-round for the
  // actual game, which left a whole route whose only job was to host a quiz
  // Today had already decided to show.
  const [bossPlaying, setBossPlaying] = useState(false);
  const [bossJustPlayed, setBossJustPlayed] = useState(null);
  // Snapped to an offered length so the toggle always shows a selection, even
  // when the saved daily goal is some other number.
  const [target, setTarget] = useState(() => {
    const goal = settings.dailyGoalMinutes || 25;
    return SESSION_LENGTHS.reduce((a, b) => (Math.abs(b - goal) < Math.abs(a - goal) ? b : a));
  });

  // Picking a session length is the only post-onboarding way to set the daily
  // goal, so make it stick — next visit and every other device open at the
  // length the student actually uses instead of the onboarding default.
  const pickTarget = (v) => {
    setTarget(v);
    if (v !== settings.dailyGoalMinutes) saveSettings({ dailyGoalMinutes: v });
  };

  // THE plan — the same steps "Start today" runs, because it is the same
  // object. What's listed below is literally what pressing the button does.
  const { steps, estMinutes, pending, total } = useTodayPlan(target);

  const begin = (index = 0) => {
    if (!steps.length) return;
    startSession(steps, index);
    nav('/session');
  };

  // Homework already scheduled as a step shouldn't repeat under LATER below.
  const plannedTaskIds = useMemo(
    () => new Set(steps.filter((s) => s.taskId).map((s) => s.taskId)), [steps]);

  // Boss Round teaser (Trello #482) — the full game still lives on its own
  // page (/boss-round, same as a topic or a past paper), but it earns a spot
  // on Today too rather than only being reachable through More.
  const bossEligible = useMemo(() => {
    const byId = Object.fromEntries(subjects.map((s) => [s.id, s]));
    return flashcards.filter((c) => cardApplies(c, byId[c.subjectId]));
  }, [subjects, flashcards]);
  const bossCanPlay = canPlayBossRound(bossEligible);
  const bossDeck = useMemo(
    () => (bossCanPlay ? pickBossRoundCards(bossEligible) : []), [bossCanPlay, bossEligible]);
  const bossDeckSize = bossDeck.length;
  const bossToBeat = scoreToBeat(user?.uid);
  const bossThisWeek = thisWeekRecord(user?.uid);

  const examItems = useMemo(() => {
    const items = [];
    for (const s of subjects) {
      if (s.units?.length) {
        for (const u of s.units) {
          if (u.examDate && daysBetween(dayjs(), u.examDate) >= 0) {
            items.push({ key: `${s.id}-${u.id}`, label: s.name, sublabel: u.name, examDate: u.examDate, colour: s.colour, subjectId: s.id });
          }
        }
      } else if (s.examDate && daysBetween(dayjs(), s.examDate) >= 0) {
        items.push({ key: s.id, label: s.name, sublabel: null, examDate: s.examDate, colour: s.colour, subjectId: s.id });
      }
    }
    return items.sort((a, b) => examRank(a.examDate) - examRank(b.examDate));
  }, [subjects]);

  const handleSubmit = async (rating, minutes) => {
    await recordReview(active, rating, minutes);
    setActive(null);
  };

  const showStreakBanner = settings.streakReminder && streak > 0 && !studiedToday && !bannerDismissed;
  const cardsToday = useMemo(() => cardsOn(undefined, flashcardSessions || []), [flashcardSessions]);

  // Progress against today's goal. The goal is the session length the student
  // actually picks (pickTarget writes it), so the bar measures them against
  // their own commitment rather than a number we invented.
  const goalMinutes = settings.dailyGoalMinutes || target || 25;
  const minutesToday = useMemo(
    () => minutesOn(dayjs().format('YYYY-MM-DD'), reviews, attempts), [reviews, attempts]);
  const goalPct = Math.min(100, Math.round((minutesToday / Math.max(1, goalMinutes)) * 100));
  const goalMet = minutesToday >= goalMinutes;
  const frozeYesterday = (frozenDays || []).includes(dayjs().subtract(1, 'day').format('YYYY-MM-DD'));
  const repairedYesterday = (repairedDays || []).includes(dayjs().subtract(1, 'day').format('YYYY-MM-DD'));

  // A synthetic subject for the runner: this round mixes every subject, so
  // there is no single real one to head it or tighten scheduling against.
  if (bossPlaying) {
    return (
      <FlashcardStudy mode="quiz" cards={bossDeck} userId={user?.uid}
        subject={{ id: 'boss-round', name: 'Boss Round' }}
        onExit={() => setBossPlaying(false)}
        onComplete={({ got, total }) => {
          recordBossRound(user?.uid, got, total);
          setBossJustPlayed({ got, total });
          setBossPlaying(false);
        }} />
    );
  }

  return (
    <Box>
      {/* ── console date line ──────────────────────────────────────────── */}
      <Typography sx={{ fontFamily: FONT_MONO, fontSize: '0.7rem', letterSpacing: '0.16em', color: 'text.secondary', mb: 0.5 }}>
        {dayjs().format('ddd DD MMM YYYY').toUpperCase()} · SESSION ACTIVE
      </Typography>
      {/* Offers real reminders once they have actually studied (Trello #500).
          Renders nothing until then, and nothing ever again once answered. */}
      <ReminderOffer studiedDays={streak} saveSettings={saveSettings} />

      {/* "What's the move?" asked a question the page immediately answers for
          you — the plan below IS the move. This states it instead, and lands on
          the half of the name that means Northern Ireland (Trello #191). */}
      <Typography sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '-0.02em', fontSize: { xs: '1.75rem', sm: '2.1rem' }, lineHeight: 1, mb: 2 }}>
        {pending.length === 0 && total > 0
          ? <>Queue <Box component="span" sx={{ color: 'success.main' }}>cleared.</Box></>
          : <>Let&apos;s revize <Box component="span" sx={{ color: 'primary.main' }}>NAI!</Box></>}
      </Typography>

      {/* One-tap launcher. It runs the list printed below — same steps, same
          order, same object — so there is no preview dialog to disagree with. */}
      {subjects.length > 0 && (
        <Button fullWidth variant="contained" size="large" startIcon={<PlayArrowIcon />}
          disabled={!steps.length} onClick={() => begin(0)}
          sx={{ mb: 2, py: 1.25, fontWeight: 700, letterSpacing: '0.02em' }}>
          {steps.length ? `Start today · ${steps.length} step${steps.length === 1 ? '' : 's'} · ${estMinutes} min` : 'Nothing to do right now'}
        </Button>
      )}

      {/* Today's goal — a visible, closeable ring is the whole reason a daily
          target changes behaviour: an abstract "25 minutes" in settings does
          nothing, a bar at 18/25 gets finished. */}
      {subjects.length > 0 && (
        <Box sx={{
          display: 'flex', alignItems: 'center', gap: 1.5, mb: 2, px: 1.75, py: 1,
          border: `2px solid ${goalMet ? theme.palette.success.main : edge}`, borderRadius: 1.5,
          bgcolor: goalMet ? alpha(theme.palette.success.main, 0.08) : 'background.paper',
        }}>
          <Typography sx={{
            fontFamily: FONT_MONO, fontWeight: 700, fontSize: '0.62rem',
            letterSpacing: '0.1em', color: goalMet ? 'success.main' : 'text.secondary',
            whiteSpace: 'nowrap',
          }}>
            {goalMet ? 'GOAL MET' : "TODAY'S GOAL"}
          </Typography>
          <Box sx={{ flex: 1, height: 8, borderRadius: 4, bgcolor: alpha(theme.palette.text.primary, 0.09), overflow: 'hidden' }}>
            <Box component={motion.div}
              initial={{ width: 0 }}
              animate={{ width: `${goalPct}%` }}
              transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
              sx={{ height: '100%', bgcolor: goalMet ? 'success.main' : 'primary.main' }} />
          </Box>
          <Typography sx={{ fontFamily: FONT_MONO, fontWeight: 700, fontSize: '0.68rem', whiteSpace: 'nowrap', color: goalMet ? 'success.main' : 'text.secondary' }}>
            {minutesToday}/{goalMinutes}m
          </Typography>
        </Box>
      )}

      {/* A used freeze is announced, never silent — the point is that the
          student knows the safety net exists and that it has a limit. */}
      {frozeYesterday && (
        <Box sx={{
          display: 'flex', alignItems: 'center', gap: 1.5, mb: 2, px: 1.75, py: 1,
          border: `2px solid ${theme.palette.info.main}`, borderRadius: 1.5,
          bgcolor: alpha(theme.palette.info.main, 0.08),
        }}>
          <Typography sx={{ fontFamily: FONT_MONO, fontWeight: 700, fontSize: '0.74rem', color: 'info.main', letterSpacing: '0.04em' }}>
            ❄ STREAK FREEZE USED, yesterday covered, {streak}-day streak intact.
            {freezesLeft > 0 ? ` ${freezesLeft} left.` : ' None left, next miss resets it.'}
          </Typography>
        </Box>
      )}

      {/* A repaired day used no freeze at all (M3) — today's double session
          covered yesterday's miss, so it gets its own message rather than
          being folded into the freeze one above. */}
      {repairedYesterday && (
        <Box sx={{
          display: 'flex', alignItems: 'center', gap: 1.5, mb: 2, px: 1.75, py: 1,
          border: `2px solid ${theme.palette.success.main}`, borderRadius: 1.5,
          bgcolor: alpha(theme.palette.success.main, 0.08),
        }}>
          <Typography sx={{ fontFamily: FONT_MONO, fontWeight: 700, fontSize: '0.74rem', color: 'success.main', letterSpacing: '0.04em' }}>
            💪 STREAK REPAIRED, yesterday&apos;s double session covered it, {streak}-day streak intact.
          </Typography>
        </Box>
      )}

      {/* streak-at-risk strip */}
      {showStreakBanner && (
        <Box sx={{
          display: 'flex', alignItems: 'center', gap: 1.5, mb: 2, px: 1.75, py: 1,
          border: `2px solid ${theme.palette.warning.main}`, borderRadius: 1.5,
          bgcolor: alpha(theme.palette.warning.main, 0.08),
        }}>
          <Typography sx={{ fontFamily: FONT_MONO, fontWeight: 700, fontSize: '0.74rem', color: 'warning.main', flex: 1, letterSpacing: '0.04em' }}>
            ⚠ STREAK AT RISK, {streak} day{streak === 1 ? '' : 's'} on the line.
            {/* A few cards don't count yet (M2), so say how close they are. */}
            {cardsToday > 0
              ? ` ${cardsToday}/${MIN_CARDS_FOR_STUDY_DAY} cards today, ${MIN_CARDS_FOR_STUDY_DAY - cardsToday} more, one topic or one exam question saves it.`
              : ` ${MIN_CARDS_FOR_STUDY_DAY} cards, one topic or one exam question saves it.`}
          </Typography>
          <IconButton size="small" onClick={() => setBannerDismissed(true)} aria-label="Dismiss">
            <CloseIcon sx={{ fontSize: 16 }} />
          </IconButton>
        </Box>
      )}

      {/* The exam-dates nudge used to live here as a strip. It moved into the
          notification centre in the top bar (Trello #132) so every actionable
          thing has one home rather than being scattered across pages. */}

      {/* ── the plan ──────────────────────────────────────────────────────
          Not a menu of things you could do — the exact running order of the
          session the button above starts. Tap any row to start from there. */}
      <ConsoleHeader action={
        <ToggleButtonGroup exclusive size="small" value={target}
          aria-label="Session length" onChange={(_, v) => v && pickTarget(v)}
          sx={{ '& .MuiToggleButton-root': { py: 0.15, px: 1, fontSize: '0.68rem', fontFamily: FONT_MONO, fontWeight: 700 } }}>
          {SESSION_LENGTHS.map((m) => <ToggleButton key={m} value={m}>{m}m</ToggleButton>)}
        </ToggleButtonGroup>
      }>TODAY</ConsoleHeader>

      {steps.length > 0 ? (
        <Stack spacing={1} sx={{ position: 'relative' }}>
          {/* popLayout: a plain (sync) AnimatePresence keeps an exiting step
              mounted in normal flow while the next render's steps are already
              in, so for one frame BOTH lists occupy the Stack at once and the
              "01/02" index label restarts mid-page (Trello #235). popLayout
              takes exiting items out of flow (absolute) so only the current
              steps ever sit in the layout, however often the plan reshuffles.
              That absolute positioning is relative to the nearest positioned
              ancestor, which without this was several elements further up the
              page — so the exiting step floated to the wrong spot and sat on
              top of the new list instead of disappearing from it (Trello
              #252, still happening a day after the popLayout fix landed). */}
          <AnimatePresence initial={false} mode="popLayout">
          {steps.map((s, i) => {
            const Icon = STEP_ICONS[s.type] || PsychologyIcon;
            const tone = theme.palette[STEP_TONE[s.type]]?.main || theme.palette.primary.main;
            const topic = s.topicId ? topics.find((t) => t.id === s.topicId) : null;
            return (
              // `layout` keeps the remaining rows sliding smoothly up as steps
              // are ticked off, instead of the list snapping. Stagger is capped
              // so a long plan doesn't take a second to appear.
              <Box component={motion.div} key={s.id}
                layout
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, x: -12, transition: { duration: 0.15 } }}
                transition={{ duration: 0.22, delay: Math.min(i, 6) * 0.035, ease: [0.22, 1, 0.36, 1] }}
                whileHover={{ x: -2, y: -2 }}
                sx={{
                display: 'flex', alignItems: 'center', gap: 1.5, px: 1.75, py: 1.25,
                border: `2px solid ${edge}`, borderRadius: 1.5, bgcolor: 'background.paper',
                borderLeft: `6px solid ${tone}`,
                '&:hover': { boxShadow: `4px 4px 0 0 ${edge}` },
              }}>
                <Typography sx={{ fontFamily: FONT_MONO, fontWeight: 700, fontSize: '0.72rem', color: 'text.secondary' }}>
                  {String(i + 1).padStart(2, '0')}
                </Typography>
                <Icon sx={{ fontSize: 18, color: tone, flexShrink: 0 }} />
                <Box component="button" type="button" aria-label={`Begin this plan step: ${s.title}`}
                  onClick={() => begin(i)}
                  sx={{ ...BUTTON_RESET, display: 'block', flex: 1, minWidth: 0, textAlign: 'left' }}>
                  <Typography sx={{ fontFamily: FONT_MONO, fontSize: '0.62rem', letterSpacing: '0.1em', color: 'text.secondary', textTransform: 'uppercase' }} noWrap>
                    {s.sub || s.type}
                  </Typography>
                  <Typography sx={{ fontWeight: 600 }} noWrap>{s.title}</Typography>
                  {s.reasons?.length > 0 && (
                    <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
                      {s.reasons.map((r) => (
                        <Box key={r.label} sx={{
                          fontFamily: FONT_MONO, fontSize: '0.56rem', fontWeight: 700,
                          letterSpacing: '0.06em', textTransform: 'uppercase',
                          px: 0.6, py: 0.1, borderRadius: 0.75,
                          color: theme.palette[r.tone]?.main || theme.palette.text.secondary,
                          border: `1.5px solid ${alpha(theme.palette[r.tone]?.main || theme.palette.text.secondary, 0.5)}`,
                        }}>
                          {r.label}
                        </Box>
                      ))}
                    </Stack>
                  )}
                </Box>
                <Typography sx={{ fontFamily: FONT_MONO, fontSize: '0.68rem', color: 'text.secondary' }}>
                  {s.minutes}m
                </Typography>
                {topic && (
                  <Tooltip title="Already done, just log it">
                    <IconButton color="primary" aria-label="Already done, just log it" onClick={() => setActive(topic)}>
                      <CheckCircleIcon />
                    </IconButton>
                  </Tooltip>
                )}
                <Tooltip title="Start from here">
                  <IconButton color="primary" aria-label="Start from here" onClick={() => begin(i)}>
                    <PlayArrowIcon />
                  </IconButton>
                </Tooltip>
              </Box>
            );
          })}
          </AnimatePresence>
          <Typography sx={{ fontFamily: FONT_MONO, fontSize: '0.62rem', color: 'text.secondary', textAlign: 'right' }}>
            ≈ {estMinutes} MIN TOTAL
          </Typography>
        </Stack>
      ) : (
        <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
          {total > 0 ? 'Queue cleared for today, nice work.' : 'Nothing due today.'}
        </Typography>
      )}

      {/* ── homework / coursework ──────────────────────────────────────────
          Anything due within three days is already a step in the plan above;
          this is the rest of the backlog, not a second copy of it. */}
      <ConsoleHeader action={
        <Button size="small" variant="outlined" onClick={() => nav('/timetable')} sx={{ py: 0.2 }}>
          School
        </Button>
      }>LATER</ConsoleHeader>
      <TaskList limit={4} exclude={plannedTaskIds} />

      {/* ── T-minus exam rail ──────────────────────────────────────────── */}
      {examItems.length > 0 && (
        <>
          <ConsoleHeader action={
            <Button size="small" variant="outlined" onClick={() => nav('/calendar')} sx={{ py: 0.2 }}>
              Planner
            </Button>
          }>COUNTDOWN</ConsoleHeader>
          <Box sx={{ display: 'flex', gap: 1.25, overflowX: 'auto', pb: 0.5 }}>
            {examItems.map((item) => {
              const d = daysBetween(dayjs(), item.examDate);
              const urgent = d <= 14;
              // "T-0 DAYS" is the one card that matters most and the one that
              // read worst — the day of the exam it should say so. "T-1 DAYS"
              // was the same hardcoded plural as Trello #186.
              const unit = d === 0 ? 'TODAY' : d === 1 ? 'DAY' : 'DAYS';
              return (
                <Box key={item.key} onClick={() => nav(`/subject/${item.subjectId}`)} sx={{
                  minWidth: 152, flexShrink: 0, cursor: 'pointer', p: 1.75,
                  display: 'flex', flexDirection: 'column',
                  border: `2px solid ${urgent ? theme.palette.error.main : edge}`,
                  borderRadius: 1.5, bgcolor: 'background.paper',
                  transition: 'transform .1s, box-shadow .1s',
                  '&:hover': { transform: 'translate(-2px,-2px)', boxShadow: `4px 4px 0 0 ${urgent ? theme.palette.error.main : edge}` },
                }}>
                  <Typography sx={{ fontFamily: FONT_MONO, fontWeight: 800, fontSize: '1.65rem', lineHeight: 1, color: urgent ? 'error.main' : 'text.primary' }}>
                    T-{d}
                  </Typography>
                  <Typography sx={{
                    fontFamily: FONT_MONO, fontSize: '0.6rem', letterSpacing: '0.12em', mb: 1,
                    color: d === 0 ? 'error.main' : 'text.secondary',
                    fontWeight: d === 0 ? 700 : 400,
                  }}>
                    {unit}
                  </Typography>
                  {/* Two lines rather than a hard truncation: "Digital
                      Technology" and "Moving Image Arts" were both cut to
                      nothing legible at the old width. The rail is a flex row,
                      so the cards match the tallest and the grid still lines
                      up. */}
                  <Typography variant="body2" sx={{
                    fontWeight: 700, lineHeight: 1.25,
                    display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                  }}>
                    {item.label}
                  </Typography>
                  {item.sublabel && (
                    <Typography variant="caption" color="text.secondary" noWrap display="block">{item.sublabel}</Typography>
                  )}
                  <Typography sx={{ fontFamily: FONT_MONO, fontSize: '0.62rem', color: 'text.secondary', mt: 'auto', pt: 0.5 }}>
                    {fmtNice(item.examDate)}
                  </Typography>
                </Box>
              );
            })}
          </Box>
        </>
      )}

      {/* ── crew standings ─────────────────────────────────────────────── */}
      <ConsoleHeader>CREW</ConsoleHeader>
      <MiniLeaderboard />

      {/* ── boss round ────────────────────────────────────────────────────
          Surfaced here by #482 and now played here too (#485): the quiz runs
          in place, so there is no separate page left to navigate to. */}
      {bossCanPlay && (
        <>
          <ConsoleHeader action={
            <Button size="small" variant="outlined" onClick={() => { setBossJustPlayed(null); setBossPlaying(true); }} sx={{ py: 0.2 }}>
              {bossThisWeek ? 'Play again' : 'Play'}
            </Button>
          }>BOSS ROUND</ConsoleHeader>
          <Box component="button" type="button" onClick={() => { setBossJustPlayed(null); setBossPlaying(true); }} sx={{
            ...BUTTON_RESET, display: 'flex', alignItems: 'center', gap: 1.5, width: '100%',
            px: 1.75, py: 1.25, border: `2px solid ${edge}`, borderRadius: 1.5,
            bgcolor: 'background.paper', textAlign: 'left',
            '&:hover': { boxShadow: `4px 4px 0 0 ${edge}` },
          }}>
            <MilitaryTechIcon sx={{ color: '#FFD23F', flexShrink: 0 }} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontWeight: 600 }}>
                A mixed quiz across everything you&apos;ve reviewed this week
              </Typography>
              <Stack direction="row" spacing={0.75} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
                <Typography variant="caption" color="text.secondary">
                  {bossDeckSize} card{bossDeckSize === 1 ? '' : 's'} this week
                </Typography>
                {bossToBeat && (
                  <Typography variant="caption" color="warning.main" sx={{ fontWeight: 700 }}>
                    · Beat last week: {bossToBeat.got}/{bossToBeat.total}
                  </Typography>
                )}
                {(bossJustPlayed || bossThisWeek) && (
                  <Typography variant="caption" color="success.main" sx={{ fontWeight: 700 }}>
                    · This week: {(bossJustPlayed || bossThisWeek).got}/{(bossJustPlayed || bossThisWeek).total}
                  </Typography>
                )}
              </Stack>
            </Box>
          </Box>
        </>
      )}

      {/* ── no-subjects nudge (Practice lives inside each subject's own
          Papers tab now, Trello #483, so there's nothing to link to until a
          subject exists) ─────────────────────────────────────────────────── */}
      {subjects.length === 0 && (
        <EmptyState icon="▦" title="No subjects loaded"
          subtitle="Add your CCEA subjects, revision, cards and papers all live in one place per subject."
          action={<Button variant="contained" onClick={() => nav('/you')}>Add subjects</Button>} />
      )}

      <ReviewDialog open={!!active} topic={active}
        onClose={() => setActive(null)} onSubmit={handleSubmit} />
    </Box>
  );
}
