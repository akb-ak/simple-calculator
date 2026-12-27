import { useCallback, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import {
  Box, Typography, Stack, Button, IconButton, LinearProgress, Tooltip, alpha,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import SkipNextIcon from '@mui/icons-material/SkipNext';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import PsychologyIcon from '@mui/icons-material/Psychology';
import StyleIcon from '@mui/icons-material/Style';
import DescriptionIcon from '@mui/icons-material/Description';
import AssignmentIcon from '@mui/icons-material/Assignment';
import CelebrationIcon from '@mui/icons-material/Celebration';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import dayjs from 'dayjs';
import { useData } from '../contexts/DataContext.jsx';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useGuidedSession } from '../contexts/GuidedSessionContext.jsx';
import { cleanTopicLabel } from '../lib/units.js';
import useActivityTimer from '../lib/useActivityTimer.js';
import { sessionModeFor } from '../lib/studyMode.js';
import { fmt, fmtNice } from '../lib/dates.js';
import FlashcardStudy from '../components/FlashcardStudy.jsx';
import SessionTimer from '../components/SessionTimer.jsx';
import QuestionRunner from '../components/questions/QuestionRunner.jsx';
import ReviewDialog from '../components/ReviewDialog.jsx';
import MiniLeaderboard from '../components/MiniLeaderboard.jsx';
import { FONT_MONO } from '../theme.js';

const ICONS = { review: PsychologyIcon, flashcards: StyleIcon, question: DescriptionIcon, task: AssignmentIcon };
const TONE = { review: 'primary', flashcards: 'secondary', question: 'info', task: 'warning' };

/**
 * THE SMART MIX RUNNER.
 *
 * The smart mix used to be a list of links: it told you to do ten Biology cards
 * and then dropped you on a subject page where you still had to find the Cards
 * tab, press Study, pick a unit, tick topics and choose a mode. That is a tour
 * of the app, not a revision session. Here the plan's decisions are final — the
 * steps arrive carrying their own card ids / question id / topic id (see
 * lib/smartMix.js) and this page just RUNS them, one after another, with no
 * pickers in between. One button on Home, then work.
 *
 * Every step ends in the same place: onDone → the next step, or the summary.
 */
export default function Session() {
  const nav = useNavigate();
  const { settings, saveSettings } = useData();
  const { session, advance, stop } = useGuidedSession();
  const [finished, setFinished] = useState(false);

  const step = session?.steps[session.index];
  const isLast = !!session && session.index === session.steps.length - 1;

  // Advancing past the last step clears the context session, which would bounce
  // us home — so latch "finished" first and show the summary instead.
  const next = useCallback(() => {
    if (isLast) { setFinished(true); stop(); } else advance();
  }, [isLast, advance, stop]);

  const end = useCallback(() => { stop(); nav('/'); }, [stop, nav]);

  if (finished) return <SessionComplete onHome={() => nav('/')} />;
  if (!session || !step) return <Navigate to="/" replace />;

  return (
    <Box>
      <SessionHeader session={session} step={step} onSkip={next} onEnd={end} />
      {/* Optional, off by default, and the choice is remembered (Trello #529).
          Outside StepRunner's key, so changing step doesn't restart the clock
          — a Pomodoro that reset every time you finished a topic would be
          worse than no Pomodoro. */}
      <SessionTimer settings={settings} saveSettings={saveSettings} />
      {/* Keyed by step so every step starts with clean state — a half-flipped
          card or a typed answer must never bleed into the next one. */}
      <StepRunner key={step.id} step={step} onDone={next} />
    </Box>
  );
}

// ── chrome ────────────────────────────────────────────────────────────────────
function SessionHeader({ session, step, onSkip, onEnd }) {
  const theme = useTheme();
  const edge = theme.custom?.edge || theme.palette.divider;
  const Icon = ICONS[step.type] || PsychologyIcon;
  const tone = theme.palette[TONE[step.type]]?.main || theme.palette.primary.main;
  const { steps, index } = session;

  return (
    <Box sx={{ mb: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 1 }}>
        <Icon sx={{ fontSize: 20, color: tone }} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontFamily: FONT_MONO, fontSize: '0.62rem', fontWeight: 700, letterSpacing: '0.14em', color: 'text.secondary' }}>
            STEP {index + 1} / {steps.length}
          </Typography>
          <Typography sx={{ fontWeight: 700 }} noWrap>{step.title}</Typography>
          {step.sub && (
            <Typography variant="caption" color="text.secondary" noWrap display="block">{step.sub}</Typography>
          )}
        </Box>
        <Tooltip title="Skip this step">
          <IconButton size="small" onClick={onSkip} aria-label="Skip this step"
            sx={{ border: `2px solid ${edge}`, borderRadius: 1, color: 'text.secondary' }}>
            <SkipNextIcon sx={{ fontSize: 18 }} />
          </IconButton>
        </Tooltip>
        <Tooltip title="End session">
          <IconButton size="small" onClick={onEnd} aria-label="End session"
            sx={{ border: `2px solid ${edge}`, borderRadius: 1, color: 'text.secondary' }}>
            <CloseIcon sx={{ fontSize: 18 }} />
          </IconButton>
        </Tooltip>
      </Stack>
      <LinearProgress variant="determinate" value={(index / steps.length) * 100} />
    </Box>
  );
}

// Shell for the steps that aren't a full-page runner of their own.
function StepPanel({ tone, children }) {
  const theme = useTheme();
  const colour = theme.palette[tone]?.main || theme.palette.primary.main;
  return (
    <Box sx={{
      p: 2.5, border: `2px solid ${theme.custom?.edge || theme.palette.divider}`,
      borderRadius: 1.5, borderLeft: `6px solid ${colour}`,
      bgcolor: alpha(colour, 0.05),
    }}>
      {children}
    </Box>
  );
}

function MissingStep({ what, onDone }) {
  return (
    <StepPanel tone="warning">
      <Typography sx={{ fontWeight: 700, mb: 0.5 }}>This step is no longer available</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        The {what} it pointed at has been changed or removed since the plan was built.
      </Typography>
      <Button variant="contained" onClick={onDone}>Continue</Button>
    </StepPanel>
  );
}

function SessionComplete({ onHome }) {
  return (
    <Box sx={{ textAlign: 'center', py: 5 }}>
      <CelebrationIcon sx={{ fontSize: 64, color: 'success.main' }} />
      <Typography variant="h5" sx={{ mt: 1, fontWeight: 800 }}>Session complete</Typography>
      <Typography color="text.secondary" sx={{ mt: 1 }}>
        That&apos;s today&apos;s mix done, deadlines, revision and practice all logged.
      </Typography>
      <Button variant="contained" sx={{ mt: 3 }} onClick={onHome}>Back to HQ</Button>
      <Box sx={{ maxWidth: 480, mx: 'auto', textAlign: 'left' }}><MiniLeaderboard sx={{ mt: 4 }} /></Box>
    </Box>
  );
}

// ── step dispatch ─────────────────────────────────────────────────────────────
function StepRunner({ step, onDone }) {
  if (step.type === 'task') return <TaskStep step={step} onDone={onDone} />;
  if (step.type === 'flashcards') return <CardsStep step={step} onDone={onDone} />;
  if (step.type === 'question') return <QuestionStep step={step} onDone={onDone} />;
  return <ReviewStep step={step} onDone={onDone} />;
}

/** Homework/coursework: tick it off here rather than sending them to School. */
function TaskStep({ step, onDone }) {
  const { tasks, subjects, updateTask } = useData();
  const nav = useNavigate();
  const task = tasks.find((t) => t.id === step.taskId);
  if (!task) return <MissingStep what="task" onDone={onDone} />;

  const subject = subjects.find((s) => s.id === task.subjectId);
  const done = async () => {
    await updateTask(task.id, { complete: true, completedAt: fmt(dayjs()) });
    onDone();
  };

  return (
    <StepPanel tone="warning">
      <Typography variant="caption" color="text.secondary" sx={{ fontFamily: FONT_MONO, letterSpacing: '0.1em' }}>
        {(subject?.name || 'HOMEWORK').toUpperCase()} · DUE {fmtNice(task.dueDate)}
      </Typography>
      <Typography variant="h6" sx={{ fontWeight: 700, mt: 0.5, mb: 1.5 }}>{task.title}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
        School set this and will collect it. Do it now, then tick it off, no revision
        makes a missing piece of coursework acceptable.
      </Typography>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        <Button variant="contained" startIcon={<CheckCircleIcon />} onClick={done}>
          Done, next step
        </Button>
        <Button variant="outlined" onClick={onDone}>Not yet, skip</Button>
        <Button size="small" endIcon={<OpenInNewIcon />} onClick={() => nav('/timetable')}>
          Open School
        </Button>
      </Stack>
    </StepPanel>
  );
}

/** Resolve the exact cards a step named, in the order the planner chose. */
function useStepCards(cardIds) {
  const { flashcards } = useData();
  return useMemo(() => {
    if (!cardIds?.length) return [];
    const byId = new Map(flashcards.map((c) => [c.id, c]));
    return cardIds.map((id) => byId.get(id)).filter(Boolean);
  }, [flashcards, cardIds]);
}

/**
 * A flashcard burst — straight into the deck, no picker, no mode menu.
 *
 * The mode is chosen for the deck rather than fixed at "flip and mark
 * yourself" (plan L1): type the answer where the cards allow it, multiple
 * choice where they don't. See lib/studyMode.js.
 */
function CardsStep({ step, onDone }) {
  const { subjects } = useData();
  const { user } = useAuth();
  const cards = useStepCards(step.cardIds);
  const subject = subjects.find((s) => s.id === step.subjectId);
  const mode = useMemo(() => sessionModeFor(cards), [cards]);

  if (!cards.length) return <MissingStep what="deck" onDone={onDone} />;
  return (
    <FlashcardStudy mode={mode} subject={subject} label={subject?.name}
      cards={cards} userId={user?.uid} onExit={onDone} onDone={onDone} />
  );
}

/** One named past-paper question, marked in place. */
function QuestionStep({ step, onDone }) {
  const { questions, subjects, recordAttempt } = useData();
  const startedAt = useRef(Date.now());
  const question = questions.find((q) => q.id === step.questionId);
  const subject = subjects.find((s) => s.id === step.subjectId);

  if (!question) return <MissingStep what="question" onDone={onDone} />;

  // The attempt is logged (it feeds stats, XP and the marks engine); no
  // recordSession, because a one-question step isn't a practice session and
  // would skew the per-session averages on the Stats page.
  const complete = async (awarded, total) => {
    const mins = Math.max(0, Math.round((Date.now() - startedAt.current) / 60000));
    await recordAttempt(question, awarded, total, mins);
    onDone();
  };

  return (
    <QuestionRunner question={question} index={0} count={1}
      subjectName={subject?.name || step.sub} nextLabel="Next step →"
      onComplete={complete} />
  );
}

/**
 * A due spaced-repetition topic. Shows the topic itself first — name, subject,
 * how many cards are lined up — rather than auto-dropping into the flashcard
 * deck the instant the step opens. The student picks "Start reviewing" when
 * ready; drilling still leads straight into the recall rating that reschedules
 * the topic once the deck finishes.
 */
function ReviewStep({ step, onDone }) {
  const nav = useNavigate();
  const { topics, subjects, recordReview } = useData();
  const { user } = useAuth();
  const cards = useStepCards(step.cardIds);

  const topic = topics.find((t) => t.id === step.topicId);
  const subject = subjects.find((s) => s.id === topic?.subjectId);
  const drillMode = useMemo(() => sessionModeFor(cards), [cards]);

  // No cards for this topic: there is nothing to drill, so land straight on
  // the rating panel instead of an empty deck.
  const [phase, setPhase] = useState(cards.length ? 'intro' : 'rate');
  const [rating, setRating] = useState(false);
  // Trello #530: the rating dialog used to default "time spent" to the
  // topic's estTime — an estimate written when the topic was created, not
  // anything the student did. It now offers what the drill actually took.
  const readDrillMinutes = useActivityTimer(phase === 'drill');

  if (!topic) return <MissingStep what="topic" onDone={onDone} />;

  if (phase === 'drill') {
    return (
      <FlashcardStudy mode={drillMode} subject={subject} label={cleanTopicLabel(topic.name)}
        cards={cards} userId={user?.uid}
        onExit={() => setPhase('rate')}
        onDone={() => setPhase('rate')} />
    );
  }

  return (
    <>
      <StepPanel tone="primary">
        <Typography variant="caption" color="text.secondary" sx={{ fontFamily: FONT_MONO, letterSpacing: '0.1em' }}>
          {(subject?.name || 'REVISION').toUpperCase()}
        </Typography>
        <Typography variant="h6" sx={{ fontWeight: 700, mt: 0.5, mb: 1.5 }}>
          {cleanTopicLabel(topic.name)}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
          {phase === 'intro'
            ? `Due for review, ${cards.length} card${cards.length === 1 ? '' : 's'} lined up.`
            : cards.length
              ? 'Rate how that went, an honest low score brings the topic back sooner.'
              : 'No cards for this topic yet. Revise it your own way, then rate your recall so it gets rescheduled.'}
        </Typography>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          {phase === 'intro' ? (
            <Button variant="contained" startIcon={<StyleIcon />} onClick={() => setPhase('drill')}>
              Start reviewing
            </Button>
          ) : (
            <Button variant="contained" startIcon={<CheckCircleIcon />} onClick={() => setRating(true)}>
              Rate &amp; reschedule
            </Button>
          )}
          <Button size="small" endIcon={<OpenInNewIcon />} onClick={() => nav(`/topic/${topic.id}`)}>
            Open topic
          </Button>
        </Stack>
      </StepPanel>

      <ReviewDialog open={rating} topic={topic} onClose={() => setRating(false)}
        prefillMinutes={readDrillMinutes()}
        onSubmit={async (score, minutes) => {
          await recordReview(topic, score, minutes);
          setRating(false);
          onDone();
        }} />
    </>
  );
}
