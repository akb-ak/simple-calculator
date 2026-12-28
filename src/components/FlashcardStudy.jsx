import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Button, IconButton, Chip,
  MenuItem, TextField, Dialog, DialogTitle, DialogContent, DialogActions, LinearProgress,
  FormGroup, FormControlLabel, Checkbox, Paper, Menu,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import ReplayIcon from '@mui/icons-material/Replay';
import CheckIcon from '@mui/icons-material/Check';
import StyleIcon from '@mui/icons-material/Style';
import QuizIcon from '@mui/icons-material/Quiz';
import CompareArrowsIcon from '@mui/icons-material/CompareArrows';
import KeyboardIcon from '@mui/icons-material/Keyboard';
import PsychologyIcon from '@mui/icons-material/Psychology';
import StarIcon from '@mui/icons-material/Star';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import OutlinedFlagIcon from '@mui/icons-material/OutlinedFlag';
import FlagIcon from '@mui/icons-material/Flag';
import TimerIcon from '@mui/icons-material/Timer';
import TrendingDownIcon from '@mui/icons-material/TrendingDown';
import { useData } from '../contexts/DataContext.jsx';
import MathText from './MathText.jsx';
import MiniLeaderboard from './MiniLeaderboard.jsx';
import { TierChip, BUTTON_RESET } from './common.jsx';
import { sparkBurst, confettiScore } from '../lib/confetti.js';
import useActivityTimer from '../lib/useActivityTimer.js';
import { groupForMatching } from '../lib/matchBatches.js';
import { pickDistractors } from '../lib/distractors.js';
import { saveProgress, clearProgress } from '../lib/flashcardProgress.js';
import { xpForCards } from '../lib/xp.js';
import { gradeAnswer, writePromptFor } from '../lib/answerCheck.js';
import { playSfx } from '../lib/sfx.js';
import { gradeCard, reviewLogger } from '../lib/reviewLogClient.js';
import { daysToSubjectExam } from '../lib/cardSchedule.js';
import { Rating } from 'ts-fsrs';
import { REPORT_REASONS } from '../lib/cardReports.js';

// "+N XP earned" pill for a finished session.
function XpChip({ mode, got }) {
  const earned = xpForCards(mode, got);
  if (earned <= 0) return null;
  return <Chip color="primary" variant="outlined" sx={{ fontWeight: 800, mt: 1 }} label={`+${earned.toLocaleString()} XP`} />;
}

// An mcq card carries its own curated distractors (C5) — plausible wrong
// answers the generator wrote, rather than whatever other cards happen to be
// in the deck. Anything else (including a malformed mcq card) falls back to
// the original random-pick, so this is a strict improvement, never a break.
//
// Exported (Trello So4): the challenge quiz runner (ChallengeQuiz.jsx) reuses
// this exact option-generation logic rather than duplicating it — it is NOT
// a rewrite of quiz mode, just the same "which buttons show" rule applied to
// a fixed card list outside QuizView. Nothing here changed otherwise.
export function optionsFor(card, pool) {
  if (card.type === 'mcq' && Array.isArray(card.options) && card.options.length >= 2
      && card.options.includes(card.back)) {
    return shuffle(card.options);
  }
  // Was shuffle(pool).slice(0, 3) — three random backs, which is why the
  // right answer was obvious: a card picked at random is usually about a
  // different topic, so the only option *about* the question is the answer
  // (Trello #523). pickDistractors matches topic, length and vocabulary, and
  // refuses near-duplicates so a correct student is never marked wrong.
  const distractors = pickDistractors(card, pool);
  // A deck too small or too repetitive to yield plausible wrong answers falls
  // back to the old behaviour rather than showing a two-option "quiz".
  if (distractors.length < 3) {
    const filler = shuffle(pool.filter((c) => c.id !== card.id)).map((c) => c.back)
      .filter((b) => b && b !== card.back && !distractors.includes(b));
    distractors.push(...filler.slice(0, 3 - distractors.length));
  }
  return shuffle([card.back, ...distractors]);
}

export function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Natural sort that handles spec-numbered labels like "1.2 Cells" or "Unit 1".
// Splits on digit groups so "1.10" sorts after "1.9", not before.
function naturalCmp(a, b) {
  const split = (s) => String(s).split(/(\d+)/).map((p) => (/^\d+$/.test(p) ? Number(p) : p.toLowerCase()));
  const pa = split(a), pb = split(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '', y = pb[i] ?? '';
    if (x < y) return -1;
    if (x > y) return 1;
  }
  return 0;
}

// ── mode picker ──────────────────────────────────────────────────────────────
function StudyModePicker({ title, cards, onPick, onClose }) {
  const [unitFilter, setUnitFilter] = useState('all');
  const [topicFilter, setTopicFilter] = useState(null);
  const [starredOnly, setStarredOnly] = useState(false);
  const starredCount = useMemo(() => cards.filter((c) => c.starred).length, [cards]);

  const units = useMemo(() => {
    const s = new Set(cards.map((c) => c.unit || 'General'));
    return Array.from(s).sort(naturalCmp);
  }, [cards]);

  const topicsInUnit = useMemo(() => {
    const base = unitFilter === 'all' ? cards : cards.filter((c) => (c.unit || 'General') === unitFilter);
    const s = new Set(base.map((c) => c.topic || 'General'));
    return Array.from(s).sort(naturalCmp);
  }, [cards, unitFilter]);

  const changeUnit = (u) => { setUnitFilter(u); setTopicFilter(null); };
  const activeTopics = topicFilter ?? new Set(topicsInUnit);

  const filtered = useMemo(() => {
    let base = unitFilter === 'all' ? cards : cards.filter((c) => (c.unit || 'General') === unitFilter);
    if (topicFilter !== null) base = base.filter((c) => topicFilter.has(c.topic || 'General'));
    // Starred is the "ones I keep getting wrong" deck — the highest-value
    // subset there is, so it filters everything else rather than being a mode.
    if (starredOnly) base = base.filter((c) => c.starred);
    return base;
  }, [cards, unitFilter, topicFilter, starredOnly]);

  const toggleTopic = (t) => {
    const next = new Set(activeTopics);
    if (next.has(t)) next.delete(t); else next.add(t);
    setTopicFilter(next.size === topicsInUnit.length ? null : next);
  };
  const allChecked = topicFilter === null;
  const toggleAll = () => setTopicFilter(allChecked ? new Set() : null);
  const canStart = (n) => filtered.length >= n;

  // Write mode can only use cards with a short side to type (see
  // writePromptFor), so it counts its own eligible subset rather than the
  // selection total — otherwise the tile offers a mode that starts empty.
  const writable = useMemo(() => filtered.filter(writePromptFor), [filtered]);

  // Worked examples (plan C6) only exist for subjects the deck writer has
  // actually written step-by-step solutions for — unlike Write, the tile is
  // left off the list entirely rather than shown disabled, since almost no
  // deck has any of these yet and a permanently-greyed-out option on every
  // other subject would just be clutter.
  const worked = useMemo(
    () => filtered.filter((c) => c.type === 'worked' && Array.isArray(c.steps) && c.steps.length >= 2),
    [filtered]);

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{title}, choose what to study</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {units.length > 1 && (
            <TextField select label="Unit" value={unitFilter} onChange={(e) => changeUnit(e.target.value)} size="small">
              <MenuItem value="all">All units ({cards.length} cards)</MenuItem>
              {units.map((u) => {
                const n = cards.filter((c) => (c.unit || 'General') === u).length;
                return <MenuItem key={u} value={u}>{u} ({n} cards)</MenuItem>;
              })}
            </TextField>
          )}

          {topicsInUnit.length > 1 && (
            <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5 }}>
              <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 0.5 }}>
                <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                  Topics
                </Typography>
                <Button size="small" onClick={toggleAll} sx={{ minWidth: 0, fontSize: '0.7rem' }}>
                  {allChecked ? 'Deselect all' : 'Select all'}
                </Button>
              </Stack>
              <FormGroup>
                {topicsInUnit.map((t) => {
                  const count = cards.filter((c) =>
                    (unitFilter === 'all' || (c.unit || 'General') === unitFilter) &&
                    (c.topic || 'General') === t
                  ).length;
                  return (
                    <FormControlLabel key={t} control={
                      <Checkbox size="small" checked={activeTopics.has(t)} onChange={() => toggleTopic(t)} />
                    } label={<Typography variant="body2">{t} <Typography component="span" variant="caption" color="text.secondary">({count})</Typography></Typography>} />
                  );
                })}
              </FormGroup>
            </Box>
          )}

          {starredCount > 0 && (
            <FormControlLabel
              control={<Checkbox size="small" checked={starredOnly}
                onChange={(e) => setStarredOnly(e.target.checked)} />}
              label={<Typography variant="body2">Only starred cards ({starredCount})</Typography>} />
          )}

          <Typography variant="body2" color={filtered.length === 0 ? 'error' : 'text.secondary'}>
            {filtered.length} card{filtered.length !== 1 ? 's' : ''} selected
          </Typography>

          <Stack spacing={1}>
            {[
              { mode: 'learn', icon: <PsychologyIcon color="error" />, label: 'Learn', desc: 'Adaptive, recognise it, then type it, until every card is learnt', min: 4 },
              { mode: 'flashcard', icon: <StyleIcon color="primary" />, label: 'Flashcards', desc: 'Flip cards, rate yourself Got it / Again', min: 1 },
              { mode: 'quiz', icon: <QuizIcon color="secondary" />, label: 'Quiz', desc: '4-option multiple choice, pick the right answer', min: 4 },
              { mode: 'write', icon: <KeyboardIcon color="warning" />, label: 'Write', desc: 'Type the answer from memory, no options to pick from', min: 1, pool: writable },
              { mode: 'match', icon: <CompareArrowsIcon color="success" />, label: 'Match', desc: 'Click a term then its definition, clear the board', min: 4 },
              ...(worked.length ? [{ mode: 'worked', icon: <TrendingDownIcon color="info" />, label: 'Worked examples', desc: 'Full solution, then the same problem with steps fading out', min: 1, pool: worked }] : []),
            ].map(({ mode, icon, label, desc, min, pool }) => {
              const deck = pool || filtered;
              const ok = deck.length >= min;
              const short = pool && !ok
                ? ' (no cards here have a short enough answer to type)'
                : (!ok ? ` (need ${min}+ cards)` : '');
              return (
                <Card key={mode} variant="outlined"
                  sx={{ cursor: ok ? 'pointer' : 'default', opacity: ok ? 1 : 0.45,
                    '&:hover': ok ? { bgcolor: 'action.hover' } : {} }}
                  onClick={() => ok && onPick(mode, deck)}>
                  <CardContent sx={{ display: 'flex', gap: 2, alignItems: 'center', py: '12px !important' }}>
                    {icon}
                    <Box>
                      <Typography fontWeight={600}>{label}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {desc}{short}
                        {pool && ok && deck.length < filtered.length ? ` (${deck.length} of ${filtered.length} cards)` : ''}
                      </Typography>
                    </Box>
                  </CardContent>
                </Card>
              );
            })}
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
      </DialogActions>
    </Dialog>
  );
}

// ── shared study header ───────────────────────────────────────────────────────
// Exported alongside optionsFor/shuffle (Trello So4) so ChallengeQuiz.jsx's
// one-pass runner looks and feels like this quiz mode without copying it.
export function StudyHeader({ label, current, total, onExit }) {
  return (
    <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
      <IconButton aria-label="Exit study session" onClick={onExit}><CloseIcon /></IconButton>
      <Chip label={label} color="primary" size="small" sx={{ maxWidth: { xs: 140, sm: 220 } }} />
      <Typography variant="body2" color="text.secondary">{current}/{total}</Typography>
      <Box sx={{ flex: 1 }}>
        <LinearProgress variant="determinate" value={(current / total) * 100} sx={{ borderRadius: 9 }} />
      </Box>
    </Stack>
  );
}

// Faint "1"/"2"/"3"/"4" badge in front of an option — the visible half of
// useChoiceKeys above; without it the shortcut exists but nobody finds it.
function OptionKey({ n }) {
  return (
    <Box component="kbd" sx={{
      opacity: 0.5, fontSize: '0.7rem', border: '1px solid', borderColor: 'divider',
      borderRadius: '4px', px: '5px', py: '1px', mr: 1.25, flexShrink: 0,
    }}>{n}</Box>
  );
}

const FLIP_MS = 500;

// Card text shrinks as it gets longer — from an h6-ish size down to a readable
// floor — and then scrolls inside the card instead of spilling over the grade
// buttons. Keeps even a wall-of-text card usable without a layout blow-out.
export function cardTextSx(text) {
  const n = (text || '').length;
  if (n <= 140) return { fontSize: '1.15rem', lineHeight: 1.5 };
  if (n <= 320) return { fontSize: '1.02rem', lineHeight: 1.5 };
  if (n <= 600) return { fontSize: '0.92rem', lineHeight: 1.45 };
  return { fontSize: '0.84rem', lineHeight: 1.4 };
}

/**
 * Strips the front term from the displayed definition text so the correct
 * answer can't be trivially identified by spotting which option contains the
 * term being tested. E.g. front "Mitosis", back "Mitosis is cell division…"
 * → displayed as "cell division…". The underlying value used for comparison
 * is unchanged — only the rendered text is masked.
 */
export function maskTerm(back, front) {
  if (!back || !front) return back;
  const esc = front.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const stripped = back
    .replace(new RegExp(`^${esc}[\\s]*(?:(?:is|are|was|were|refers?\\s+to|means?)\\s)?[–—:,\\s]*`, 'i'), '')
    .trim();
  return stripped || back;
}

/**
 * A cloze card's answer side, shown as the completed sentence rather than
 * the bare filler word alone — "the blank was X" tells a student far less
 * than seeing X back in the sentence it belongs to (plan C5's whole reason
 * to write cloze cards). Falls back to the front and `front` carries the
 * blank marker, which qa_decks.py's cloze check already guarantees.
 */
function ClozeAnswer({ front, back }) {
  const idx = front.search(/_{3,}/);
  if (idx < 0) return <MathText>{back}</MathText>;
  const before = front.slice(0, idx);
  const after = front.slice(idx).replace(/^_{3,}/, '');
  return (
    <>
      <MathText>{before}</MathText>
      <Box component="span" sx={{
        fontWeight: 800, color: 'success.main',
        textDecoration: 'underline', textDecorationThickness: '2px', mx: '0.2em',
      }}>
        <MathText>{back}</MathText>
      </Box>
      <MathText>{after}</MathText>
    </>
  );
}

/** ms → m:ss, for the match clock. */
function fmtClock(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// How long a "Correct!" sits on screen before the next question comes up. Long
// enough to register, short enough that nobody reaches for the button first.
// Only right answers auto-advance — a wrong one has an answer to read.
const CORRECT_DWELL_MS = 1000;

/**
 * Run `fn` once, `delay` after `active` becomes true; cancel if it goes false
 * again first (which is what happens when the student hits Next themselves).
 */
export function useAutoAdvance(active, fn, delay = CORRECT_DWELL_MS) {
  const latest = useRef(fn);
  useEffect(() => { latest.current = fn; });
  useEffect(() => {
    if (!active) return undefined;
    const t = setTimeout(() => latest.current(), delay);
    return () => clearTimeout(t);
  }, [active, delay]);
}

/**
 * Number-key answering for a multiple-choice step (Trello #523's "many are
 * terrible to use" beyond the quiz-is-obvious half already fixed): 1-4 picks
 * that option, Enter moves on once the answer's showing. FlashcardView
 * already had arrow-key grading; quiz and learn's choose step had no keyboard
 * path at all, so anyone past the recognise stage had to reach for the mouse.
 *
 * Takes refs rather than the functions directly so this doesn't have to be
 * re-registered, and doesn't go stale, every render — same trick as
 * useAutoAdvance above, just for two callbacks instead of one.
 */
export function useChoiceKeys({ active, answered, optionCount, onPick, onAdvance }) {
  const pickRef = useRef(onPick);
  const advanceRef = useRef(onAdvance);
  useEffect(() => { pickRef.current = onPick; advanceRef.current = onAdvance; });
  useEffect(() => {
    if (!active) return undefined;
    const onKey = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (!answered) {
        const idx = Number(e.key) - 1;
        if (idx >= 0 && idx < optionCount) { e.preventDefault(); pickRef.current(idx); }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        advanceRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, answered, optionCount]);
}

// A lapsed ("Again") card comes back this many cards later in the same session,
// so you re-see what you didn't know — proper within-session spaced practice.
const REQUEUE_GAP = 2;

// Confidence levels a student can rate themselves before a flip reveals the
// answer (plan L3). Keys are what gets logged; labels are what's shown.
const CONFIDENCE_LABELS = { guess: 'Guessing', think: 'Think so', sure: 'Sure' };

/**
 * When a guided session is driving the deck, `onDone` turns the completion
 * screen's primary button into "Next step" — the run keeps moving without the
 * student having to find their way back to wherever they came from.
 */
function DoneActions({ onDone, onExit, onRestart, restartLabel = 'Study again' }) {
  return (
    <Stack direction="row" spacing={1} justifyContent="center" sx={{ mt: 3 }}>
      {onDone ? (
        <>
          {onRestart && <Button variant="outlined" onClick={onRestart}>{restartLabel}</Button>}
          <Button variant="contained" onClick={onDone}>Next step →</Button>
        </>
      ) : (
        <>
          <Button variant="outlined" onClick={onExit}>Back</Button>
          {onRestart && <Button variant="contained" onClick={onRestart}>{restartLabel}</Button>}
        </>
      )}
    </Stack>
  );
}

function FlashcardView({ subject, cards, userId, resumeFrom, onExit, onDone, readMinutes }) {
  const { updateFlashcard, recordFlashcardSession } = useData();
  const allCards = useMemo(() => Object.fromEntries(cards.map((c) => [c.id, c])), [cards]);

  const initialDeck = useMemo(() => {
    if (resumeFrom?.remainingIds?.length) {
      return resumeFrom.remainingIds.map((id) => allCards[id]).filter(Boolean);
    }
    return [...cards].sort((a, b) => (a.box || 1) - (b.box || 1) || (a.lastSeen || 0) - (b.lastSeen || 0));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Distinct cards is the real goal; lapses re-queue a duplicate but don't change it.
  const total = useMemo(
    () => resumeFrom?.totalCards || new Set(initialDeck.map((c) => c.id)).size,
    []); // eslint-disable-line react-hooks/exhaustive-deps

  // The queue is mutable: "Again" splices the card back in a few places ahead.
  const [queue, setQueue] = useState(initialDeck);
  const [i, setI] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [stats, setStats] = useState(resumeFrom?.stats || { got: 0, again: 0 });
  const [gotIds, setGotIds] = useState(() => new Set());
  const [displayCard, setDisplayCard] = useState(initialDeck[0]);
  // Confidence rating (plan L3), given before the flip reveals the answer.
  // Optional — tapping the card itself still flips it unrated, same as
  // before this existed, so this never gets in the way of just studying.
  const [confidence, setConfidence] = useState(null);
  // Local mirror of the starred flag: the deck holds card objects captured when
  // the session started, so without this the star wouldn't visibly toggle.
  const [starredIds, setStarredIds] = useState(
    () => new Set(initialDeck.filter((c) => c.starred).map((c) => c.id)));
  const timerRef = useRef(null);

  // Report a wrong or broken library card (plan C4). Reported cards drop out
  // of this student's decks at once, and out of everyone's after three reports.
  const { reportCard } = useData();
  const [reportMenu, setReportMenu] = useState(null); // { anchor, card }
  const [reportedIds, setReportedIds] = useState(() => new Set());
  const sendReport = async (reason) => {
    const target = reportMenu?.card;
    setReportMenu(null);
    if (!target) return;
    setReportedIds((s) => new Set(s).add(target.id));
    try { await reportCard(target, reason); } catch { /* best effort; the flag stays shown */ }
  };
  // Send any buffered review log when the session closes (plan S5).
  useEffect(() => () => { reviewLogger.flush(); }, []);

  const toggleStar = (c) => {
    const on = !starredIds.has(c.id);
    setStarredIds((prev) => {
      const next = new Set(prev);
      on ? next.add(c.id) : next.delete(c.id);
      return next;
    });
    updateFlashcard(c.id, { starred: on });
  };

  useEffect(() => { setDisplayCard(queue[i]); setConfidence(null); }, [queue, i]);

  const persist = useCallback((nextQueue, nextI, nextStats, gotCount) => {
    const remaining = nextQueue.slice(nextI);
    if (remaining.length > 0 && gotCount < total) {
      saveProgress(userId, subject?.id, { mode: 'flashcard', remainingIds: remaining.map((c) => c.id), stats: nextStats, totalCards: total });
    } else clearProgress(userId, subject?.id);
  }, [userId, subject?.id, total]);

  const grade = useCallback((good, rating = null) => {
    const card = queue[i];
    if (!card) return;
    gradeCard(updateFlashcard, card, good, 'flashcard',
      { daysToExam: daysToSubjectExam(subject), confidence, rating });

    let nextQueue = queue;
    const nextGot = new Set(gotIds);
    if (good) {
      nextGot.add(card.id);
      sparkBurst();
      playSfx('correct');
    } else {
      playSfx('wrong');
      // Re-queue the lapsed card so it comes back round ~REQUEUE_GAP cards later.
      nextQueue = [...queue];
      const insertAt = Math.min(i + 1 + REQUEUE_GAP, nextQueue.length);
      nextQueue.splice(insertAt, 0, card);
    }
    const nextStats = { got: stats.got + (good ? 1 : 0), again: stats.again + (good ? 0 : 1) };
    setStats(nextStats);
    setGotIds(nextGot);
    if (nextQueue !== queue) setQueue(nextQueue);
    setFlipped(false);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      const nextI = i + 1;
      setI(nextI);
      persist(nextQueue, nextI, nextStats, nextGot.size);
    }, FLIP_MS);
  }, [queue, i, stats, gotIds, updateFlashcard, persist, confidence]);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  useEffect(() => {
    const onKey = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if ((e.key === ' ' && !e.ctrlKey && !e.metaKey) || e.key === 'Enter') { e.preventDefault(); setFlipped((f) => !f); }
      else if ((e.key === 'ArrowRight' || e.key === 'l') && flipped) { e.preventDefault(); grade(true); }
      else if ((e.key === 'ArrowLeft' || e.key === 'j') && flipped) { e.preventDefault(); grade(false); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [flipped, grade]);

  const restart = () => {
    clearTimeout(timerRef.current);
    setQueue(initialDeck); setI(0); setFlipped(false);
    setStats({ got: 0, again: 0 }); setGotIds(new Set());
  };

  // displayCard is synced by an effect, so it trails queue/i by one render.
  // Falling back to queue[i] matters on restart: `restart` empties gotIds, so
  // `done` flips false in the very same render while displayCard is still the
  // undefined left over from running off the end of the finished deck. Reading
  // .unit off that undefined blanked the whole app.
  const card = displayCard ?? queue[i];
  // Done when every distinct card has been gotten (lapsed cards keep returning).
  const done = total > 0 && gotIds.size >= total;

  useEffect(() => {
    if (done) {
      clearProgress(userId, subject?.id);
      playSfx('complete', { perfect: stats.again === 0 });
      confettiScore(stats.got / Math.max(1, total));
      recordFlashcardSession({ subjectId: subject?.id, mode: 'flashcard', got: gotIds.size, total, minutes: readMinutes?.() });
    }
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

  if (done) return (
    <Box sx={{ textAlign: 'center', py: 5 }}>
      <Typography variant="h2">{stats.again === 0 ? '🏆' : stats.got / (stats.got + stats.again) >= 0.6 ? '🎉' : '📖'}</Typography>
      <Typography variant="h5" sx={{ mt: 1 }}>Deck complete!</Typography>
      <Typography color="text.secondary" sx={{ mt: 1 }}>
        {total} card{total !== 1 ? 's' : ''} mastered · {stats.again} lapse{stats.again !== 1 ? 's' : ''} re-tried
      </Typography>
      <Box><XpChip mode="flashcard" got={total} /></Box>
      <DoneActions onDone={onDone} onExit={onExit} onRestart={restart} />
      <Box sx={{ maxWidth: 480, mx: 'auto' }}><MiniLeaderboard sx={{ mt: 3 }} /></Box>
    </Box>
  );

  // No card to show and not "done" — an empty deck (total is 0, so `done` can
  // never become true) or a transient mid-reset render. Bail out rather than
  // dereference undefined below.
  if (!card) return (
    <Box sx={{ textAlign: 'center', py: 5 }}>
      <Typography variant="h6" sx={{ fontWeight: 700 }}>No cards to study</Typography>
      <Typography color="text.secondary" sx={{ mt: 1 }}>
        This deck is empty, add some cards to it and come back.
      </Typography>
      <DoneActions onDone={onDone} onExit={onExit} onRestart={null} />
    </Box>
  );

  return (
    <Box>
      <StudyHeader label={subject?.name} current={Math.min(gotIds.size + 1, total)} total={total} onExit={onExit} />
      {/* A real <button> here used to nest the report/star IconButtons inside
          it — invalid HTML (a button can't contain a button) that leaves
          screen readers and switch control inconsistent about reaching the
          inner controls. role="button" gets the same semantics and click
          behaviour without the nesting; Space/Enter still flip via the
          window keydown handler below, which isn't scoped to this element. */}
      <Box component="div" role="button" tabIndex={0} aria-label={flipped ? 'Show question' : 'Show answer'}
        onClick={() => setFlipped((f) => !f)}
        sx={{ ...BUTTON_RESET, display: 'block', width: '100%', perspective: '1400px', mb: 2 }}>
        <Box sx={{
          position: 'relative', transformStyle: 'preserve-3d', transition: 'transform .5s',
          transform: flipped ? 'rotateY(180deg)' : 'none',
          height: { xs: 340, sm: 380 },
        }}>
          {[false, true].map((isBack) => (
            <Card key={String(isBack)} elevation={0}
              sx={{
                position: 'absolute', inset: 0,
                backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden',
                transform: isBack ? 'rotateY(180deg)' : 'none',
                display: 'flex', flexDirection: 'column',
                border: '1px solid', borderColor: 'divider',
                // The back used to be `primary.light`, which in dark mode is a
                // 16%-alpha tint, so the card was see-through, and the mirrored
                // front text showed through it (Trello #202). Now the tint sits
                // over an opaque paper base: same colour, nothing behind it.
                bgcolor: 'background.paper',
                backgroundImage: isBack
                  ? (t) => `linear-gradient(${t.palette.primary.light}, ${t.palette.primary.light})`
                  : 'none',
                // Belt and braces: backface-visibility is unreliable in Safari
                // and on some GPUs, so the face that is turned away is also
                // hidden outright. The switch waits half the .5s flip, landing
                // when the card is edge-on and neither face can be seen anyway.
                visibility: isBack === flipped ? 'visible' : 'hidden',
                transition: 'visibility 0s linear .25s',
              }}>
              <CardContent sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', textAlign: 'center', p: 4, pb: '16px !important' }}>
                <Stack direction="row" spacing={1} justifyContent="center" alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 2, flexShrink: 0 }}>
                  <Chip size="small" variant="outlined" label={card.unit || card.topic} />
                  {card.topic !== card.unit && card.unit && <Chip size="small" label={card.topic} />}
                  <TierChip tier={card.tier} />
                  {isBack && confidence && (
                    <Chip size="small" color="info" variant="outlined" label={CONFIDENCE_LABELS[confidence]} />
                  )}
                  {/* Starring is how you build the "the ones I keep getting
                      wrong" deck — the picker can then study only those. */}
                  {card.libraryItemId && (
                    reportedIds.has(card.id)
                      ? <FlagIcon fontSize="small" titleAccess="Reported, thanks" sx={{ color: 'error.main', opacity: 0.8 }} />
                      : (
                        <IconButton size="small" title="Report a problem with this card"
                          aria-label="Report a problem with this card"
                          onClick={(e) => { e.stopPropagation(); setReportMenu({ anchor: e.currentTarget, card }); }}>
                          <OutlinedFlagIcon fontSize="small" sx={{ opacity: 0.45 }} />
                        </IconButton>
                      )
                  )}
                  <IconButton size="small" title={starredIds.has(card.id) ? 'Starred' : 'Star this card'}
                    aria-label={starredIds.has(card.id) ? 'Starred' : 'Star this card'}
                    onClick={(e) => { e.stopPropagation(); toggleStar(card); }}>
                    {starredIds.has(card.id)
                      ? <StarIcon fontSize="small" sx={{ color: 'warning.main' }} />
                      : <StarBorderIcon fontSize="small" sx={{ opacity: 0.45 }} />}
                  </IconButton>
                </Stack>
                <Typography variant="overline" color="text.secondary" sx={{ flexShrink: 0 }}>{isBack ? 'Answer' : 'Recall'}</Typography>
                <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', justifyContent: 'center', py: 1 }}>
                  <Typography component="div" sx={{ fontWeight: 500, ...cardTextSx(isBack ? card.back : card.front) }}>
                    {isBack && card.type === 'cloze'
                      ? <ClozeAnswer front={card.front} back={card.back} />
                      : <MathText>{isBack ? card.back : card.front}</MathText>}
                  </Typography>
                </Box>
                {!isBack && (
                  <Box sx={{ mt: 2, flexShrink: 0 }}>
                    {/* Confidence (plan L3), given before the flip reveals the
                        answer — hypercorrection makes a confident wrong answer
                        the one most likely to actually stick once corrected,
                        but only if the student committed to "sure" first.
                        Purely optional: tapping the card still flips it
                        unrated, exactly as before this existed. */}
                    <Stack direction="row" spacing={0.75} justifyContent="center" sx={{ mb: 1 }}>
                      {Object.entries(CONFIDENCE_LABELS).map(([level, label]) => (
                        <Chip key={level} size="small" clickable label={label}
                          onClick={(e) => { e.stopPropagation(); setConfidence(level); setFlipped(true); }} />
                      ))}
                    </Stack>
                    <Typography variant="caption" color="text.secondary" display="block" textAlign="center">
                      Tap to flip · <kbd style={{ opacity: 0.6, fontSize: '0.7rem' }}>Space</kbd>
                    </Typography>
                  </Box>
                )}
                {isBack && <Typography variant="caption" color="text.secondary" sx={{ mt: 2, flexShrink: 0 }}><kbd style={{ opacity: 0.6, fontSize: '0.7rem' }}>←</kbd> Again &nbsp;·&nbsp; Got it <kbd style={{ opacity: 0.6, fontSize: '0.7rem' }}>→</kbd></Typography>}
              </CardContent>
            </Card>
          ))}
        </Box>
      </Box>
      <Stack direction="row" spacing={1}>
        <Button fullWidth size="large" variant="outlined" color="error" startIcon={<ReplayIcon />}
          disabled={!flipped} onClick={() => grade(false)}>Again</Button>
        <Button fullWidth size="large" variant="contained" color="success" startIcon={<CheckIcon />}
          disabled={!flipped} onClick={() => grade(true)}>Got it</Button>
      </Stack>
      {/* Optional finer rating on top of Got it (plan S1's deferred Hard/Easy
          half) — secondary row, smaller, so it doesn't compete with the two
          buttons above for thumb space on a phone. */}
      <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
        <Button fullWidth size="small" variant="text" color="inherit" sx={{ opacity: 0.7 }}
          disabled={!flipped} onClick={() => grade(true, Rating.Hard)}>That was hard</Button>
        <Button fullWidth size="small" variant="text" color="inherit" sx={{ opacity: 0.7 }}
          disabled={!flipped} onClick={() => grade(true, Rating.Easy)}>That was easy</Button>
      </Stack>
      <Menu anchorEl={reportMenu?.anchor} open={!!reportMenu} onClose={() => setReportMenu(null)}
        onClick={(e) => e.stopPropagation()}>
        <MenuItem disabled dense sx={{ opacity: '1 !important', fontWeight: 700 }}>What's wrong with this card?</MenuItem>
        {REPORT_REASONS.map((r) => (
          <MenuItem key={r.id} dense onClick={() => sendReport(r.id)}>{r.label}</MenuItem>
        ))}
      </Menu>
      {!flipped && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textAlign: 'center', mt: 1 }}>
          Flip the card to grade yourself
        </Typography>
      )}
    </Box>
  );
}

function QuizView({ subject, cards, userId, resumeFrom, onExit, onDone, onComplete, readMinutes }) {
  const { updateFlashcard, recordFlashcardSession } = useData();
  const allCards = useMemo(() => Object.fromEntries(cards.map((c) => [c.id, c])), [cards]);

  const initialDeck = useMemo(() => {
    if (resumeFrom?.remainingIds?.length) return resumeFrom.remainingIds.map((id) => allCards[id]).filter(Boolean);
    return shuffle(cards);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Distinct cards is the real goal; a miss re-queues a duplicate but doesn't change it.
  const total = useMemo(
    () => resumeFrom?.totalCards || new Set(initialDeck.map((c) => c.id)).size,
    []); // eslint-disable-line react-hooks/exhaustive-deps

  // The queue is mutable: a miss splices the card back in a few places ahead,
  // same as FlashcardView, so a wrong answer gets retested this same sitting
  // instead of only being shown its correct answer once.
  const [queue, setQueue] = useState(initialDeck);
  const [i, setI] = useState(0);
  const [chosen, setChosen] = useState(null);
  const [stats, setStats] = useState(resumeFrom?.stats || { got: 0, again: 0 });
  const [gotIds, setGotIds] = useState(() => new Set());
  // Confidence rating (plan L3), given before an option is picked — quiz has
  // no separate "reveal" step of its own, so picking an option is the reveal.
  const [confidence, setConfidence] = useState(null);
  const card = queue[i];
  const done = total > 0 && gotIds.size >= total;

  useEffect(() => { setConfidence(null); }, [i]);

  const options = useMemo(() => (card ? optionsFor(card, cards) : []), [card, cards]);

  const persist = useCallback((nextQueue, nextI, nextStats, gotCount) => {
    const remaining = nextQueue.slice(nextI);
    if (remaining.length > 0 && gotCount < total) {
      saveProgress(userId, subject?.id, { mode: 'quiz', remainingIds: remaining.map((c) => c.id), stats: nextStats, totalCards: total });
    } else clearProgress(userId, subject?.id);
  }, [userId, subject?.id, total]);

  const pick = (opt) => {
    if (chosen !== null) return;
    const correct = opt === card.back;
    setChosen(opt);
    gradeCard(updateFlashcard, card, correct, 'quiz', { daysToExam: daysToSubjectExam(subject), confidence });

    let nextQueue = queue;
    const nextGot = new Set(gotIds);
    if (correct) {
      nextGot.add(card.id);
      sparkBurst();
    } else {
      // Re-queue the missed card so it comes back round ~REQUEUE_GAP cards later.
      nextQueue = [...queue];
      const insertAt = Math.min(i + 1 + REQUEUE_GAP, nextQueue.length);
      nextQueue.splice(insertAt, 0, card);
    }
    playSfx(correct ? 'correct' : 'wrong');
    const nextStats = { got: stats.got + (correct ? 1 : 0), again: stats.again + (correct ? 0 : 1) };
    setStats(nextStats);
    setGotIds(nextGot);
    if (nextQueue !== queue) setQueue(nextQueue);
  };

  const next = () => {
    const nextI = i + 1;
    setChosen(null);
    setI(nextI);
    persist(queue, nextI, stats, gotIds.size);
  };

  // Right answers move on by themselves after a beat; Next still works for
  // anyone faster than the timer (Trello #168).
  useAutoAdvance(chosen !== null && chosen === card?.back, next);
  // 1-4 to pick an option, Enter to move on — quiz had no keyboard path at
  // all before this (Trello #523).
  useChoiceKeys({
    active: !done && !!card, answered: chosen !== null, optionCount: options.length,
    onPick: (idx) => pick(options[idx]), onAdvance: next,
  });

  useEffect(() => {
    if (done) {
      clearProgress(userId, subject?.id);
      playSfx('complete', { perfect: stats.again === 0 });
      confettiScore(stats.got / Math.max(1, total));
      recordFlashcardSession({ subjectId: subject?.id, mode: 'quiz', got: total, total, minutes: readMinutes?.() });
      // Lets a caller (the weekly Boss Round, plan L6) know the real score —
      // the session log above always credits `total` once every card's been
      // got right eventually, which isn't the same as how many were missed
      // along the way.
      onComplete?.({ got: stats.got, total });
    }
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

  const restart = () => {
    setQueue(initialDeck); setI(0); setChosen(null);
    setStats({ got: 0, again: 0 }); setGotIds(new Set());
  };

  if (done) return (
    <Box sx={{ textAlign: 'center', py: 5 }}>
      <Typography variant="h2">{stats.again === 0 ? '🏆' : stats.got / (stats.got + stats.again) >= 0.6 ? '🎉' : '📖'}</Typography>
      <Typography variant="h5" sx={{ mt: 1 }}>Quiz complete</Typography>
      <Typography color="text.secondary" sx={{ mt: 1 }}>
        {total} card{total !== 1 ? 's' : ''} correct · {stats.again} retried
      </Typography>
      <Box><XpChip mode="quiz" got={total} /></Box>
      <DoneActions onDone={onDone} onExit={onExit} restartLabel="Try again" onRestart={restart} />
      <Box sx={{ maxWidth: 480, mx: 'auto' }}><MiniLeaderboard sx={{ mt: 3 }} /></Box>
    </Box>
  );

  // No card to show and not "done" — an empty deck.
  if (!card) return (
    <Box sx={{ textAlign: 'center', py: 5 }}>
      <Typography variant="h6" sx={{ fontWeight: 700 }}>No cards to study</Typography>
      <Typography color="text.secondary" sx={{ mt: 1 }}>
        This deck is empty, add some cards to it and come back.
      </Typography>
      <DoneActions onDone={onDone} onExit={onExit} onRestart={null} />
    </Box>
  );

  return (
    <Box>
      <StudyHeader label={subject?.name} current={Math.min(gotIds.size + 1, total)} total={total} onExit={onExit} />
      <Card elevation={0} sx={{ border: '1px solid', borderColor: 'divider', mb: 2 }}>
        <CardContent sx={{ textAlign: 'center', p: 4 }}>
          <Stack direction="row" spacing={1} justifyContent="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
            <Chip size="small" variant="outlined" label={card.unit || card.topic} />
            <TierChip tier={card.tier} />
          </Stack>
          <Typography variant="overline" color="text.secondary">What is the answer?</Typography>
          <Box sx={{ mt: 1, maxHeight: { xs: 220, sm: 260 }, overflowY: 'auto' }}>
            <Typography component="div" sx={{ fontWeight: 500, ...cardTextSx(card.front) }}>
              <MathText>{card.front}</MathText>
            </Typography>
          </Box>
        </CardContent>
      </Card>
      {chosen === null && (
        // Confidence (plan L3), given before an option is picked — purely
        // optional, same as flip mode: picking an option still grades the
        // card unrated if this is skipped.
        <Stack direction="row" spacing={0.75} justifyContent="center" sx={{ mb: 1.5 }}>
          {Object.entries(CONFIDENCE_LABELS).map(([level, label]) => (
            <Chip key={level} size="small" clickable
              color={confidence === level ? 'info' : 'default'}
              variant={confidence === level ? 'filled' : 'outlined'}
              label={label} onClick={() => setConfidence(level)} />
          ))}
        </Stack>
      )}
      <Stack spacing={1} sx={{ mb: 2 }}>
        {options.map((opt, idx) => {
          const isCorrect = opt === card.back;
          const isPicked = chosen === opt;
          const revealed = chosen !== null && (isCorrect || isPicked);
          const color = revealed ? (isCorrect ? 'success' : 'error') : 'primary';
          return (
            <Button key={opt} fullWidth variant={revealed ? 'contained' : 'outlined'}
              color={color} onClick={() => pick(opt)}
              sx={{ justifyContent: 'flex-start', textTransform: 'none', textAlign: 'left', py: 1.5, px: 2 }}>
              <OptionKey n={idx + 1} /><MathText>{maskTerm(opt, card.front)}</MathText>
            </Button>
          );
        })}
      </Stack>
      {chosen !== null && confidence && (
        <Stack direction="row" justifyContent="center" sx={{ mb: 1 }}>
          <Chip size="small" color="info" variant="outlined" label={CONFIDENCE_LABELS[confidence]} />
        </Stack>
      )}
      {chosen !== null ? (
        <Box sx={{ textAlign: 'center' }}>
          <Typography variant="body2" component="div" color={chosen === card.back ? 'success.main' : 'error.main'} sx={{ mb: 1 }}>
            {chosen === card.back ? 'Correct!' : <><span>Correct answer: </span><MathText>{maskTerm(card.back, card.front)}</MathText></>}
          </Typography>
          {chosen !== card.back && card.explanation && (
            <Typography variant="body2" component="div" color="text.secondary" sx={{ mb: 1.5 }}>
              <MathText>{card.explanation}</MathText>
            </Typography>
          )}
          <Button variant="contained" onClick={next}>{i + 1 < queue.length ? 'Next' : 'Finish'}</Button>
        </Box>
      ) : (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textAlign: 'center' }}>
          Press 1-{options.length} to answer
        </Typography>
      )}
    </Box>
  );
}

/**
 * Write — typed recall. The mode Quizlet is built around and the one we were
 * missing: quiz and match both test *recognition*, and recognising an answer
 * you could never have produced is exactly the illusion of competence that
 * sinks people in an exam.
 *
 * Grading is deliberately forgiving (see lib/answerCheck.js) and a near miss is
 * offered back as "count it" rather than marked wrong — the student marks their
 * own paper, as they would at home.
 */
function WriteView({ subject, cards, userId, resumeFrom, onExit, onDone, readMinutes }) {
  const { updateFlashcard, recordFlashcardSession } = useData();
  const allCards = useMemo(() => Object.fromEntries(cards.map((c) => [c.id, c])), [cards]);

  const initialDeck = useMemo(() => {
    const pool = resumeFrom?.remainingIds?.length
      ? resumeFrom.remainingIds.map((id) => allCards[id]).filter(Boolean)
      : shuffle(cards);
    return pool.filter(writePromptFor);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Distinct cards is the real goal; a miss re-queues a duplicate but doesn't change it.
  const total = useMemo(
    () => resumeFrom?.totalCards || new Set(initialDeck.map((c) => c.id)).size,
    []); // eslint-disable-line react-hooks/exhaustive-deps

  // The queue is mutable: a miss splices the card back in a few places ahead,
  // same as FlashcardView, so a wrong answer gets retested this same sitting
  // instead of only being shown its correct answer once.
  const [queue, setQueue] = useState(initialDeck);
  const [i, setI] = useState(0);
  const [typed, setTyped] = useState('');
  const [verdict, setVerdict] = useState(null); // 'correct' | 'almost' | 'wrong'
  const [stats, setStats] = useState(resumeFrom?.stats || { got: 0, again: 0 });
  const [gotIds, setGotIds] = useState(() => new Set());
  // Confidence rating (plan L3), given before Check/Don't know reveals the answer.
  const [confidence, setConfidence] = useState(null);
  const card = queue[i];
  const done = total > 0 && gotIds.size >= total;
  const q = card ? writePromptFor(card) : null;

  useEffect(() => { setConfidence(null); }, [i]);

  const persist = useCallback((nextQueue, nextI, nextStats, gotCount) => {
    const remaining = nextQueue.slice(nextI);
    if (remaining.length > 0 && gotCount < total) {
      saveProgress(userId, subject?.id, { mode: 'write', remainingIds: remaining.map((c) => c.id), stats: nextStats, totalCards: total });
    } else clearProgress(userId, subject?.id);
  }, [userId, subject?.id, total]);

  // Credit the card and bank the score. Split out so "count it" on a near miss
  // takes the same path as getting it right first time. A miss re-queues the
  // card a couple of places ahead rather than moving on for good.
  const award = (right) => {
    gradeCard(updateFlashcard, card, right, 'write', { daysToExam: daysToSubjectExam(subject), confidence });

    let nextQueue = queue;
    const nextGot = new Set(gotIds);
    if (right) {
      nextGot.add(card.id);
      sparkBurst();
    } else {
      nextQueue = [...queue];
      const insertAt = Math.min(i + 1 + REQUEUE_GAP, nextQueue.length);
      nextQueue.splice(insertAt, 0, card);
    }
    playSfx(right ? 'correct' : 'wrong');
    const nextStats = { got: stats.got + (right ? 1 : 0), again: stats.again + (right ? 0 : 1) };
    setStats(nextStats);
    setGotIds(nextGot);
    if (nextQueue !== queue) setQueue(nextQueue);
  };

  const submit = () => {
    if (verdict !== null || !typed.trim()) return;
    const v = gradeAnswer(typed, q.answer);
    setVerdict(v);
    // An "almost" stays uncredited until the student decides — awarding it
    // silently would inflate the score, refusing it would punish a typo.
    if (v !== 'almost') award(v === 'correct');
  };

  const countIt = () => { award(true); setVerdict('correct'); };
  const next = () => {
    const nextI = i + 1;
    setTyped(''); setVerdict(null); setI(nextI);
    persist(queue, nextI, stats, gotIds.size);
  };

  useAutoAdvance(verdict === 'correct', next);

  // The field stays mounted between cards, so focus would otherwise be left on
  // the Next button and typing would go nowhere.
  const inputRef = useRef(null);
  useEffect(() => { if (verdict === null) inputRef.current?.focus(); }, [i, verdict]);

  useEffect(() => {
    if (done) {
      clearProgress(userId, subject?.id);
      playSfx('complete', { perfect: stats.again === 0 });
      confettiScore(stats.got / Math.max(1, total));
      recordFlashcardSession({ subjectId: subject?.id, mode: 'write', got: total, total, minutes: readMinutes?.() });
    }
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

  const restart = () => {
    setQueue(initialDeck); setI(0); setTyped(''); setVerdict(null);
    setStats({ got: 0, again: 0 }); setGotIds(new Set());
  };

  // Every card was filtered out as untypeable — say so rather than showing an
  // empty session the student can't act on.
  if (initialDeck.length === 0) return (
    <Box sx={{ textAlign: 'center', py: 5 }}>
      <Typography variant="h5">Nothing to write here</Typography>
      <Typography color="text.secondary" sx={{ mt: 1 }}>
        These cards all have long answers on both sides, so there is nothing short enough to type.
      </Typography>
      <DoneActions onDone={onDone} onExit={onExit} onRestart={null} />
    </Box>
  );

  if (done) return (
    <Box sx={{ textAlign: 'center', py: 5 }}>
      <Typography variant="h2">{stats.again === 0 ? '🏆' : stats.got / (stats.got + stats.again) >= 0.6 ? '🎉' : '📖'}</Typography>
      <Typography variant="h5" sx={{ mt: 1 }}>Write complete</Typography>
      <Typography color="text.secondary" sx={{ mt: 1 }}>
        {total} card{total !== 1 ? 's' : ''} from memory · {stats.again} retried
      </Typography>
      <Box><XpChip mode="write" got={total} /></Box>
      <DoneActions onDone={onDone} onExit={onExit} restartLabel="Try again" onRestart={restart} />
      <Box sx={{ maxWidth: 480, mx: 'auto' }}><MiniLeaderboard sx={{ mt: 3 }} /></Box>
    </Box>
  );

  const feedback = {
    correct: { color: 'success.main', text: 'Correct!' },
    almost: { color: 'warning.main', text: 'Almost, close enough?' },
    wrong: { color: 'error.main', text: 'Not quite.' },
  }[verdict] || null;

  return (
    <Box>
      <StudyHeader label={subject?.name} current={Math.min(gotIds.size + 1, total)} total={total} onExit={onExit} />
      <Card elevation={0} sx={{ border: '1px solid', borderColor: 'divider', mb: 2 }}>
        <CardContent sx={{ textAlign: 'center', p: 4 }}>
          <Stack direction="row" spacing={1} justifyContent="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
            <Chip size="small" variant="outlined" label={card.unit || card.topic} />
            <TierChip tier={card.tier} />
          </Stack>
          <Typography variant="overline" color="text.secondary">
            {q.flipped ? 'Which term is this?' : 'Type the answer'}
          </Typography>
          <Box sx={{ mt: 1, maxHeight: { xs: 220, sm: 260 }, overflowY: 'auto' }}>
            <Typography component="div" sx={{ fontWeight: 500, ...cardTextSx(q.prompt) }}>
              <MathText>{q.prompt}</MathText>
            </Typography>
          </Box>
        </CardContent>
      </Card>

      <TextField fullWidth autoFocus inputRef={inputRef} value={typed} disabled={verdict !== null}
        placeholder="Your answer"
        onChange={(e) => setTyped(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (verdict === null) submit(); else next(); } }}
        inputProps={{ autoComplete: 'off', autoCorrect: 'off', autoCapitalize: 'off', spellCheck: false }}
        sx={{ mb: 2 }} />

      {verdict === null ? (
        <>
          {/* Confidence (plan L3), given before Check/Don't know reveals the
              answer — purely optional, same as flip mode. */}
          <Stack direction="row" spacing={0.75} justifyContent="center" sx={{ mb: 1.5 }}>
            {Object.entries(CONFIDENCE_LABELS).map(([level, label]) => (
              <Chip key={level} size="small" clickable
                color={confidence === level ? 'info' : 'default'}
                variant={confidence === level ? 'filled' : 'outlined'}
                label={label} onClick={() => setConfidence(level)} />
            ))}
          </Stack>
          <Stack direction="row" spacing={1} justifyContent="center">
            <Button onClick={() => { setVerdict('wrong'); award(false); }}>Don&apos;t know</Button>
            <Button variant="contained" disabled={!typed.trim()} onClick={submit}>Check</Button>
          </Stack>
        </>
      ) : (
        <Box sx={{ textAlign: 'center' }}>
          <Typography variant="body2" color={feedback.color} sx={{ mb: 0.5, fontWeight: 600 }}>
            {feedback.text}
          </Typography>
          {verdict !== 'correct' && (
            <Typography variant="body2" component="div" color="text.secondary" sx={{ mb: 1.5 }}>
              <span>Answer: </span><MathText>{q.answer}</MathText>
            </Typography>
          )}
          {verdict !== 'correct' && card.explanation && (
            <Typography variant="body2" component="div" color="text.secondary" sx={{ mb: 1.5 }}>
              <MathText>{card.explanation}</MathText>
            </Typography>
          )}
          <Stack direction="row" spacing={1} justifyContent="center">
            {verdict === 'almost' && (
              <Button variant="outlined" color="success" startIcon={<CheckIcon />} onClick={countIt}>
                Count it
              </Button>
            )}
            {verdict === 'almost' && (
              <Button color="inherit" onClick={() => { setVerdict('wrong'); award(false); }}>No, I was wrong</Button>
            )}
            <Button variant="contained" onClick={next}>{i + 1 < queue.length ? 'Next' : 'Finish'}</Button>
          </Stack>
        </Box>
      )}
    </Box>
  );
}

/**
 * Learn — the adaptive round Quizlet is actually built around, and the thing a
 * one-pass quiz can't do: it does not end until every card has been got right,
 * and it raises the bar as you go. A card is recognised first (multiple choice)
 * and only counts as learnt once it has been *produced* from memory (typed).
 * Get one wrong and it drops back to the start of that ladder and returns later
 * in the round — which is retrieval practice with expanding intervals, the
 * single best-evidenced way to actually retain this stuff.
 *
 * Cards with no typeable side top out at the recognition step rather than being
 * excluded, so a deck of long definitions still works, just at a lower bar.
 */
function LearnView({ subject, cards, userId, resumeFrom, onExit, onDone, readMinutes }) {
  const { updateFlashcard, recordFlashcardSession } = useData();

  const deck = useMemo(() => shuffle(cards), []); // eslint-disable-line react-hooks/exhaustive-deps
  const total = deck.length;

  // Steps to master a card: 1 if it can only ever be recognised, else 2.
  const goalFor = useCallback((c) => (writePromptFor(c) ? 2 : 1), []);

  // id → steps cleared so far. Wrong answers knock it back down.
  const [progress, setProgress] = useState(() => Object.fromEntries(deck.map((c) => [c.id, 0])));
  // Cards still to ask this pass, as a rolling queue.
  const [queue, setQueue] = useState(() => deck.map((c) => c.id));
  const [typed, setTyped] = useState('');
  const [chosen, setChosen] = useState(null);
  const [verdict, setVerdict] = useState(null);
  const [misses, setMisses] = useState(0);

  const byId = useMemo(() => Object.fromEntries(deck.map((c) => [c.id, c])), [deck]);
  const card = queue.length ? byId[queue[0]] : null;
  const learnt = deck.filter((c) => (progress[c.id] || 0) >= goalFor(c)).length;
  const done = queue.length === 0;

  const q = card ? writePromptFor(card) : null;

  // Which way the CURRENT question is being asked — recognition first,
  // production second. This has to be state, not derived from `progress`:
  // answering bumps the progress immediately, so deriving it swapped the
  // multiple-choice options for a (disabled) text box the instant you answered,
  // while the feedback for the question you'd just done was still on screen.
  // The step is fixed when a question is put up and only changes on advance.
  const [step, setStep] = useState('choose'); // first card is always unseen

  /** How the card at the head of `queue` should be asked next. */
  const stepFor = useCallback((id, prog) => {
    const c = byId[id];
    return c && (prog[id] || 0) > 0 && writePromptFor(c) ? 'write' : 'choose';
  }, [byId]);

  const options = useMemo(() => (card ? optionsFor(card, deck) : []), [card, step, deck]);

  // Where the card goes next, decided on answering but not applied until the
  // student moves on — rotating the queue immediately would swap the prompt
  // out from under the feedback they are still reading.
  const [pendingRight, setPendingRight] = useState(null);

  /**
   * Bank the outcome. Right: one step further, and off the queue if that
   * finished it. Wrong: back to zero, and requeued a few cards later so it
   * comes round again rather than being re-asked immediately.
   */
  const settle = (right) => {
    const id = card.id;
    const nextLevel = right ? (progress[id] || 0) + 1 : 0;
    setProgress((p) => ({ ...p, [id]: nextLevel }));
    gradeCard(updateFlashcard, card, right, 'learn', { daysToExam: daysToSubjectExam(subject) });
    if (right) sparkBurst(); else setMisses((m) => m + 1);
    playSfx(right ? 'correct' : 'wrong');
    setPendingRight({ right, id, cleared: right && nextLevel >= goalFor(card) });
  };

  const advance = () => {
    // Built outside setQueue so the next head is known here — the step for the
    // incoming question is decided in the same go.
    let nextQueue = queue;
    if (pendingRight) {
      const { id, cleared } = pendingRight;
      const rest = queue.slice(1);
      const at = Math.min(REQUEUE_GAP, rest.length);
      nextQueue = cleared ? rest : [...rest.slice(0, at), id, ...rest.slice(at)];
      setQueue(nextQueue);
      setPendingRight(null);
    }
    setStep(nextQueue.length ? stepFor(nextQueue[0], progress) : 'choose');
    setChosen(null); setTyped(''); setVerdict(null);
  };

  // A right answer moves itself on after a beat; Next is still there for
  // anyone quicker than the timer (Trello #168).
  useAutoAdvance(verdict === 'correct', advance);
  // Belt and braces: `step` is state, so never dereference `q` on the strength
  // of it alone — a card with no typeable side falls back to recognition.
  const asWrite = step === 'write' && !!q;
  // 1-4 to pick an option, Enter to move on — only while this card is being
  // asked by recognition; the write step already has its own keyboard path
  // through the text field below (Trello #523).
  useChoiceKeys({
    active: !done && !!card && !asWrite, answered: verdict !== null, optionCount: options.length,
    onPick: (idx) => pick(options[idx]), onAdvance: advance,
  });

  // Keep the caret in the answer box: the field stays mounted between cards, so
  // without this focus is left on whatever button was last clicked and typing
  // goes nowhere.
  const inputRef = useRef(null);
  useEffect(() => {
    if (step === 'write' && verdict === null) inputRef.current?.focus();
  }, [step, verdict, queue]);

  const pick = (opt) => {
    if (chosen !== null) return;
    setChosen(opt);
    setVerdict(opt === card.back ? 'correct' : 'wrong');
    settle(opt === card.back);
  };

  const submit = () => {
    if (verdict !== null || !typed.trim()) return;
    const v = gradeAnswer(typed, q.answer);
    setVerdict(v);
    if (v !== 'almost') settle(v === 'correct');
  };

  const countIt = () => { setVerdict('correct'); settle(true); };

  useEffect(() => {
    if (done && total > 0) {
      playSfx('complete', { perfect: misses === 0 });
      confettiScore(total / Math.max(1, total + misses));
      recordFlashcardSession({ subjectId: subject?.id, mode: 'learn', got: total, total, minutes: readMinutes?.() });
    }
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

  if (done) return (
    <Box sx={{ textAlign: 'center', py: 5 }}>
      <Typography variant="h2">🧠</Typography>
      <Typography variant="h5" sx={{ mt: 1 }}>All {total} learnt</Typography>
      <Typography color="text.secondary" sx={{ mt: 1 }}>
        {misses === 0 ? 'Straight through, no slips.' : `${misses} slip${misses === 1 ? '' : 's'} along the way, each one came back until you had it.`}
      </Typography>
      <Box><XpChip mode="learn" got={total} /></Box>
      <DoneActions onDone={onDone} onExit={onExit} onRestart={null} />
      <Box sx={{ maxWidth: 480, mx: 'auto' }}><MiniLeaderboard sx={{ mt: 3 }} /></Box>
    </Box>
  );

  return (
    <Box>
      <StudyHeader label={subject?.name} current={learnt} total={total} onExit={onExit} />
      <Typography sx={{ fontSize: '0.72rem', color: 'text.secondary', textAlign: 'center', mb: 1 }}>
        {learnt} of {total} learnt · {queue.length} still in the round
      </Typography>

      <Card elevation={0} sx={{ border: '1px solid', borderColor: 'divider', mb: 2 }}>
        <CardContent sx={{ textAlign: 'center', p: 4 }}>
          <Stack direction="row" spacing={1} justifyContent="center" flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
            <Chip size="small" variant="outlined" label={card.unit || card.topic} />
            <TierChip tier={card.tier} />
            <Chip size="small" color={asWrite ? 'warning' : 'default'} variant="outlined"
              label={asWrite ? 'From memory' : 'Recognise'} />
          </Stack>
          <Box sx={{ mt: 1, maxHeight: { xs: 220, sm: 260 }, overflowY: 'auto' }}>
            <Typography component="div" sx={{ fontWeight: 500, ...cardTextSx(asWrite ? q.prompt : card.front) }}>
              <MathText>{asWrite ? q.prompt : card.front}</MathText>
            </Typography>
          </Box>
        </CardContent>
      </Card>

      {!asWrite ? (
        <Stack spacing={1} sx={{ mb: 2 }}>
          {options.map((opt, idx) => {
            const isCorrect = opt === card.back;
            const revealed = chosen !== null && (isCorrect || chosen === opt);
            return (
              <Button key={opt} fullWidth variant={revealed ? 'contained' : 'outlined'}
                color={revealed ? (isCorrect ? 'success' : 'error') : 'primary'}
                onClick={() => pick(opt)}
                sx={{ justifyContent: 'flex-start', textTransform: 'none', textAlign: 'left', py: 1.5, px: 2 }}>
                <OptionKey n={idx + 1} /><MathText>{maskTerm(opt, card.front)}</MathText>
              </Button>
            );
          })}
          {verdict === null && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textAlign: 'center' }}>
              Press 1-{options.length} to answer
            </Typography>
          )}
        </Stack>
      ) : (
        <TextField fullWidth autoFocus inputRef={inputRef} value={typed} disabled={verdict !== null}
          placeholder="Type the answer"
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (verdict === null) submit(); else advance(); } }}
          inputProps={{ autoComplete: 'off', autoCorrect: 'off', autoCapitalize: 'off', spellCheck: false }}
          sx={{ mb: 2 }} />
      )}

      {verdict === null ? (
        asWrite && (
          <Stack direction="row" spacing={1} justifyContent="center">
            <Button onClick={() => { setVerdict('wrong'); settle(false); }}>Don&apos;t know</Button>
            <Button variant="contained" disabled={!typed.trim()} onClick={submit}>Check</Button>
          </Stack>
        )
      ) : (
        <Box sx={{ textAlign: 'center' }}>
          <Typography variant="body2" sx={{ mb: 0.5, fontWeight: 600 }}
            color={verdict === 'correct' ? 'success.main' : verdict === 'almost' ? 'warning.main' : 'error.main'}>
            {verdict === 'correct' ? 'Correct!' : verdict === 'almost' ? 'Almost, close enough?' : 'Not quite, it will come back round.'}
          </Typography>
          {verdict !== 'correct' && (
            <Typography variant="body2" component="div" color="text.secondary" sx={{ mb: 1.5 }}>
              <span>Answer: </span><MathText>{asWrite ? q.answer : maskTerm(card.back, card.front)}</MathText>
            </Typography>
          )}
          {verdict !== 'correct' && card.explanation && (
            <Typography variant="body2" component="div" color="text.secondary" sx={{ mb: 1.5 }}>
              <MathText>{card.explanation}</MathText>
            </Typography>
          )}
          <Stack direction="row" spacing={1} justifyContent="center">
            {verdict === 'almost' && (
              <>
                <Button variant="outlined" color="success" startIcon={<CheckIcon />} onClick={countIt}>Count it</Button>
                <Button color="inherit" onClick={() => { setVerdict('wrong'); settle(false); }}>No, I was wrong</Button>
              </>
            )}
            {verdict !== 'almost' && <Button variant="contained" onClick={advance}>Next</Button>}
          </Stack>
        </Box>
      )}
    </Box>
  );
}

function MatchView({ subject, cards, userId, resumeFrom, onExit, onDone, readMinutes }) {
  const { updateFlashcard, recordFlashcardSession } = useData();
  const allCards = useMemo(() => Object.fromEntries(cards.map((c) => [c.id, c])), [cards]);
  const BATCH = 8;
  const [batchStart, setBatchStart] = useState(0);
  const [score, setScore] = useState(resumeFrom?.score || 0);

  const deck = useMemo(() => {
    if (resumeFrom?.remainingIds?.length) return resumeFrom.remainingIds.map((id) => allCards[id]).filter(Boolean);
    // Group so a round holds related cards (Trello #523). A random batch of
    // eight is eight different topics, and each definition is then the only
    // one sharing vocabulary with its term — matching on keywords alone
    // solved 65% of pairs without understanding any of them; grouped, 48%.
    return groupForMatching(shuffle(cards), BATCH, shuffle);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const totalCards = resumeFrom ? (resumeFrom.totalCards || deck.length) : deck.length;
  const batch = useMemo(() => deck.slice(batchStart, batchStart + BATCH), [deck, batchStart]);
  const terms = useMemo(() => batch.map((c) => ({ id: c.id, text: c.front })), [batch]);
  const defs = useMemo(() => shuffle(batch.map((c) => ({ id: c.id, text: c.back }))), [batch]);

  const [selectedTerm, setSelectedTerm] = useState(null);
  const [matched, setMatched] = useState(new Set());
  const [wrong, setWrong] = useState(new Set());
  const [slips, setSlips] = useState(0); // wrong pairings, for the perfect-run check
  const [roundDone, setRoundDone] = useState(false);

  // A clock and a number to beat is what turns matching from a warm-up into
  // something people replay. Best time is per subject and per deck size, so a
  // 40-card deck isn't compared against an 8-card one.
  const startedAt = useRef(Date.now());
  const [elapsed, setElapsed] = useState(0);
  const [best, setBest] = useState(null);
  const [beatBest, setBeatBest] = useState(false);
  const bestKey = `revizenai:matchBest:${subject?.id || 'none'}:${cards.length}`;

  useEffect(() => {
    try { const v = localStorage.getItem(bestKey); if (v) setBest(Number(v)); } catch { /* storage off */ }
  }, [bestKey]);

  const pickDef = (defId) => {
    if (!selectedTerm || matched.has(defId)) return;
    if (defId === selectedTerm) {
      const next = new Set([...matched, defId]);
      setMatched(next);
      setSelectedTerm(null);
      setWrong(new Set());
      const mc = batch.find((c) => c.id === defId);
      if (mc) gradeCard(updateFlashcard, mc, true, 'match', { daysToExam: daysToSubjectExam(subject) });
      const newScore = score + 1;
      setScore(newScore);
      sparkBurst();
      playSfx('match');
      if (next.size === batch.length) setRoundDone(true);
      const remaining = deck.slice(batchStart + BATCH);
      if (remaining.length > 0) saveProgress(userId, subject?.id, { mode: 'match', remainingIds: remaining.map((c) => c.id), score: newScore, totalCards });
    } else {
      setWrong(new Set([selectedTerm, defId]));
      setSlips((n) => n + 1);
      playSfx('wrong');
      setTimeout(() => setWrong(new Set()), 700);
      setSelectedTerm(null);
    }
  };

  const nextBatch = () => {
    setBatchStart((s) => s + BATCH);
    setMatched(new Set()); setWrong(new Set()); setSelectedTerm(null); setRoundDone(false);
  };

  const isAllDone = roundDone && batchStart + BATCH >= deck.length;

  // Tick only while the board is live — no point re-rendering the result screen.
  useEffect(() => {
    if (isAllDone) return undefined;
    const t = setInterval(() => setElapsed(Date.now() - startedAt.current), 250);
    return () => clearInterval(t);
  }, [isAllDone]);

  useEffect(() => {
    if (isAllDone) {
      const secs = Math.round((Date.now() - startedAt.current) / 1000);
      setElapsed(secs * 1000);
      if (best === null || secs < best) {
        setBeatBest(best !== null);
        setBest(secs);
        try { localStorage.setItem(bestKey, String(secs)); } catch { /* storage off */ }
      }
      clearProgress(userId, subject?.id);
      playSfx('complete', { perfect: slips === 0 });
      confettiScore(1);
      recordFlashcardSession({ subjectId: subject?.id, mode: 'match', got: totalCards, total: totalCards, minutes: readMinutes?.() });
    }
  }, [isAllDone]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Box>
      <StudyHeader label={subject?.name} current={Math.min(totalCards - deck.length + batchStart + batch.length, totalCards)} total={totalCards} onExit={onExit} />
      {!isAllDone && (
        <Stack direction="row" spacing={0.5} alignItems="center" justifyContent="center" sx={{ mb: 1 }}>
          <TimerIcon fontSize="small" sx={{ opacity: 0.5 }} />
          <Typography variant="body2" sx={{ fontWeight: 700 }}>{fmtClock(elapsed)}</Typography>
          {best !== null && (
            <Typography variant="caption" color="text.secondary">&nbsp;· best {fmtClock(best * 1000)}</Typography>
          )}
        </Stack>
      )}
      {isAllDone ? (
        <Box sx={{ textAlign: 'center', py: 5 }}>
          <Typography variant="h2">✅</Typography>
          <Typography variant="h5" sx={{ mt: 1 }}>All matched!</Typography>
          <Typography color="text.secondary" sx={{ mt: 1 }}>{totalCards} / {totalCards} matched</Typography>
          <Typography sx={{ mt: 0.5, fontWeight: 700 }}>
            {fmtClock(elapsed)}{beatBest ? ', new best!' : ''}
          </Typography>
          {best !== null && !beatBest && (
            <Typography variant="caption" color="text.secondary">Best {fmtClock(best * 1000)}</Typography>
          )}
          <Box><XpChip mode="match" got={totalCards} /></Box>
          <DoneActions onDone={onDone} onExit={onExit} onRestart={null} />
          <Box sx={{ maxWidth: 480, mx: 'auto', textAlign: 'left' }}><MiniLeaderboard sx={{ mt: 3 }} /></Box>
        </Box>
      ) : roundDone ? (
        <Box sx={{ textAlign: 'center', py: 4 }}>
          <Typography variant="h5">Round done!</Typography>
          <Button variant="contained" sx={{ mt: 2 }} onClick={nextBatch}>
            {(() => {
              // isAllDone gates this branch, so there is always at least one
              // left — but the last round is often a single card.
              const n = Math.min(BATCH, deck.length - batchStart - BATCH);
              return `Next ${n} card${n === 1 ? '' : 's'}`;
            })()}
          </Button>
        </Box>
      ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
          <Box>
            <Typography variant="overline" color="text.secondary" sx={{ mb: 0.5, display: 'block' }}>Terms</Typography>
            <Stack spacing={0.75}>
              {terms.map((t) => {
                const isDone = matched.has(t.id);
                const sel = selectedTerm === t.id;
                const err = wrong.has(t.id);
                return (
                  <Paper key={t.id} variant="outlined" onClick={() => !isDone && setSelectedTerm(sel ? null : t.id)}
                    sx={{
                      p: 1.5, cursor: isDone ? 'default' : 'pointer', minHeight: 56, display: 'flex', alignItems: 'center',
                      bgcolor: isDone ? 'success.light' : sel ? 'primary.light' : err ? 'error.light' : 'background.paper',
                      borderColor: sel ? 'primary.main' : err ? 'error.main' : isDone ? 'success.main' : 'divider',
                      transition: 'background-color 0.2s', opacity: isDone ? 0.5 : 1,
                    }}>
                    <Typography variant="body2" component="div" sx={{ fontWeight: sel ? 600 : 400 }}><MathText>{t.text}</MathText></Typography>
                  </Paper>
                );
              })}
            </Stack>
          </Box>
          <Box>
            <Typography variant="overline" color="text.secondary" sx={{ mb: 0.5, display: 'block' }}>Definitions</Typography>
            <Stack spacing={0.75}>
              {defs.map((d) => {
                const isDone = matched.has(d.id);
                const err = wrong.has(d.id);
                return (
                  <Paper key={d.id} variant="outlined" onClick={() => !isDone && pickDef(d.id)}
                    sx={{
                      p: 1.5, cursor: isDone ? 'default' : 'pointer', minHeight: 56, display: 'flex', alignItems: 'center',
                      bgcolor: isDone ? 'success.light' : err ? 'error.light' : selectedTerm ? 'action.hover' : 'background.paper',
                      borderColor: err ? 'error.main' : isDone ? 'success.main' : 'divider',
                      transition: 'background-color 0.2s', opacity: isDone ? 0.5 : 1,
                    }}>
                    <Typography variant="body2" component="div"><MathText>{d.text}</MathText></Typography>
                  </Paper>
                );
              })}
            </Stack>
          </Box>
        </Box>
      )}
      {!roundDone && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textAlign: 'center', mt: 2 }}>
          Click a term, then click its matching definition
        </Typography>
      )}
    </Box>
  );
}

/**
 * Worked examples with faded steps (plan C6): a `type: 'worked'` card's
 * `steps` are a full worked solution. The first time through, nothing is
 * hidden — it's a read-through, not a test. From then on, `card.fadeLevel`
 * (persisted like a Leitner box, but on its own axis) hides that many steps
 * from the end; getting through a round with no peeking fades one more step
 * next time, peeking even once un-fades one, so the support always matches
 * how independent the student actually is on this problem.
 *
 * Deliberately not auto-graded: a multi-step maths/physics working has no
 * single string to compare against, so the student judges their own step the
 * way WriteView's "Don't know" / FlashcardView's self-grade already do —
 * "I had it" is just "I didn't need to click Show".
 */
function WorkedView({ subject, cards, userId, resumeFrom, onExit, onDone, readMinutes }) {
  const { updateFlashcard, recordFlashcardSession } = useData();
  const allCards = useMemo(() => Object.fromEntries(cards.map((c) => [c.id, c])), [cards]);

  const initialDeck = useMemo(() => (
    resumeFrom?.remainingIds?.length
      ? resumeFrom.remainingIds.map((id) => allCards[id]).filter(Boolean)
      : shuffle(cards)
  ), []); // eslint-disable-line react-hooks/exhaustive-deps
  const total = useMemo(() => resumeFrom?.totalCards || initialDeck.length, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [i, setI] = useState(0);
  const [revealed, setRevealed] = useState(() => new Set());
  const [checked, setChecked] = useState(false);
  const [stats, setStats] = useState(resumeFrom?.stats || { got: 0, again: 0 });
  const card = initialDeck[i];
  const done = i >= initialDeck.length;
  const steps = card?.steps || [];
  const fadeLevel = Math.min(Math.max(card?.fadeLevel || 0, 0), steps.length);
  const hiddenFrom = steps.length - fadeLevel;

  const persist = useCallback((nextI, nextStats) => {
    const remaining = initialDeck.slice(nextI);
    if (remaining.length > 0) {
      saveProgress(userId, subject?.id, { mode: 'worked', remainingIds: remaining.map((c) => c.id), stats: nextStats, totalCards: total });
    } else clearProgress(userId, subject?.id);
  }, [initialDeck, userId, subject?.id, total]);

  useEffect(() => {
    if (done) {
      clearProgress(userId, subject?.id);
      playSfx('complete', { perfect: stats.again === 0 });
      confettiScore(stats.got / Math.max(1, total));
      recordFlashcardSession({ subjectId: subject?.id, mode: 'worked', got: stats.got, total, minutes: readMinutes?.() });
    }
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = () => {
    // Nothing was hidden (fadeLevel 0, the first read-through) — that's not a
    // test to fail, so it always moves straight to fading one step next time.
    const hadHidden = hiddenFrom < steps.length;
    const success = !hadHidden || revealed.size === 0;
    const nextFade = success ? Math.min(fadeLevel + 1, steps.length) : Math.max(fadeLevel - 1, 0);
    updateFlashcard(card.id, { fadeLevel: nextFade });
    gradeCard(updateFlashcard, card, success, 'worked', { daysToExam: daysToSubjectExam(subject) });
    playSfx(success ? 'correct' : 'wrong');
    if (success) sparkBurst();
    const nextStats = { got: stats.got + (success ? 1 : 0), again: stats.again + (success ? 0 : 1) };
    setStats(nextStats);
    setChecked(false);
    setRevealed(new Set());
    const nextI = i + 1;
    setI(nextI);
    persist(nextI, nextStats);
  };

  const restart = () => {
    setI(0); setChecked(false); setRevealed(new Set());
    setStats({ got: 0, again: 0 });
  };

  if (done) return (
    <Box sx={{ textAlign: 'center', py: 5 }}>
      <Typography variant="h2">{stats.again === 0 ? '🏆' : stats.got / Math.max(1, total) >= 0.6 ? '🎉' : '📖'}</Typography>
      <Typography variant="h5" sx={{ mt: 1 }}>Worked examples complete</Typography>
      <Typography color="text.secondary" sx={{ mt: 1 }}>
        {stats.got} of {total} solved without a peek
      </Typography>
      <Box><XpChip mode="worked" got={stats.got} /></Box>
      <DoneActions onDone={onDone} onExit={onExit} onRestart={restart} />
    </Box>
  );

  if (!card) return (
    <Box sx={{ textAlign: 'center', py: 5 }}>
      <Typography variant="h6" sx={{ fontWeight: 700 }}>No worked examples here</Typography>
      <Typography color="text.secondary" sx={{ mt: 1 }}>
        This deck has no step-by-step worked examples yet.
      </Typography>
      <DoneActions onDone={onDone} onExit={onExit} onRestart={null} />
    </Box>
  );

  return (
    <Box>
      <StudyHeader label={subject?.name} current={i + 1} total={total} onExit={onExit} />
      <Card elevation={0} sx={{ border: '1px solid', borderColor: 'divider', mb: 2 }}>
        <CardContent sx={{ p: 3 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
            <Chip size="small" variant="outlined" label={card.unit || card.topic} />
            <TierChip tier={card.tier} />
          </Stack>
          <Typography variant="overline" color="text.secondary">Worked example</Typography>
          <Typography component="div" sx={{ fontWeight: 500, mb: 1 }}><MathText>{card.front}</MathText></Typography>
        </CardContent>
      </Card>

      <Stack spacing={1} sx={{ mb: 2 }}>
        {steps.map((step, idx) => {
          const hidden = idx >= hiddenFrom && !revealed.has(idx);
          return (
            <Paper key={idx} variant="outlined" sx={{ p: 1.5 }}>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                Step {idx + 1}
              </Typography>
              {hidden ? (
                <Button size="small" variant="outlined" onClick={() => setRevealed((s) => new Set(s).add(idx))}>
                  Show this step
                </Button>
              ) : (
                <Typography component="div"><MathText>{step}</MathText></Typography>
              )}
            </Paper>
          );
        })}
      </Stack>

      {!checked ? (
        <Button fullWidth variant="contained" onClick={() => setChecked(true)}>
          {hiddenFrom < steps.length ? "I've worked it through" : 'Next'}
        </Button>
      ) : (
        <Box sx={{ textAlign: 'center' }}>
          <Typography variant="body2" sx={{ mb: 1, fontWeight: 600 }}
            color={hiddenFrom >= steps.length ? 'text.secondary' : revealed.size === 0 ? 'success.main' : 'warning.main'}>
            {hiddenFrom >= steps.length
              ? 'First pass — next time a step or two will be hidden.'
              : revealed.size === 0
                ? 'No peeking needed — more will fade next time.'
                : `Peeked at ${revealed.size} step${revealed.size === 1 ? '' : 's'} — a bit more support next time.`}
          </Typography>
          <Typography variant="body2" component="div" color="text.secondary" sx={{ mb: 1 }}>
            <span>Answer: </span><MathText>{card.back}</MathText>
          </Typography>
          {card.explanation && (
            <Typography variant="body2" component="div" color="text.secondary" sx={{ mb: 1.5 }}>
              <MathText>{card.explanation}</MathText>
            </Typography>
          )}
          <Button variant="contained" onClick={finish}>{i + 1 < initialDeck.length ? 'Next' : 'Finish'}</Button>
        </Box>
      )}
    </Box>
  );
}

/**
 * Self-contained study experience: shows a mode picker over `cards`, then runs
 * the chosen mode. `label` titles the picker; `subject` carries name/tier/id
 * for the cards (used for tier filtering + session logging). Calls onExit when
 * the user backs out from the picker.
 *
 * Pass `mode` to skip the picker entirely and run those exact cards — that is
 * how the guided session drops a student straight into a deck the planner
 * already chose. `onDone` (guided only) fires from the completion screen.
 */
export default function FlashcardStudy({ subject, label, cards, userId, mode, onExit, onDone, onComplete }) {
  const forced = mode ? { mode, cards } : null;
  const [session, setSession] = useState(forced);
  // Attended time for whichever mode is running (Trello #530). Declared here,
  // above the early return, because hooks cannot be conditional — and one
  // timer for all six modes beats six that can drift apart.
  const readMinutes = useActivityTimer(!!session);

  if (!session) {
    return (
      <StudyModePicker
        title={label || subject?.name || 'Cards'}
        cards={cards}
        onClose={onExit}
        onPick={(picked, pickedCards) => { clearProgress(userId, subject?.id); setSession({ mode: picked, cards: pickedCards }); }}
      />
    );
  }

  const props = {
    subject, cards: session.cards, userId, resumeFrom: null, onDone, onComplete,
    // How long the student actually attended, for the session log and for the
    // rating dialog's "time spent" (Trello #530). One timer here rather than
    // six, so every mode measures the same way and a mode added later gets it
    // by taking the same props.
    readMinutes,
    // A forced mode has no picker to fall back to, so closing the runner has to
    // exit the whole thing rather than land on a screen that isn't there.
    onExit: forced ? onExit : () => setSession(null),
  };
  if (session.mode === 'quiz') return <QuizView {...props} />;
  if (session.mode === 'learn') return <LearnView {...props} />;
  if (session.mode === 'write') return <WriteView {...props} />;
  if (session.mode === 'match') return <MatchView {...props} />;
  if (session.mode === 'worked') return <WorkedView {...props} />;
  return <FlashcardView {...props} />;
}
