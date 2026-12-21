import { useEffect, useMemo, useState } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Box, Card, CardContent, Typography, Stack, Button, Chip, Tabs, Tab, IconButton, Checkbox,
  alpha, Divider, Collapse, TextField, Dialog, DialogTitle, DialogContent, DialogActions,
  Alert, Select, MenuItem,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ChecklistIcon from '@mui/icons-material/Checklist';
import CheckIcon from '@mui/icons-material/Check';
import StyleIcon from '@mui/icons-material/Style';
import QuizIcon from '@mui/icons-material/Quiz';
import MenuBookIcon from '@mui/icons-material/MenuBook';
import AddIcon from '@mui/icons-material/Add';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import DeleteSweepIcon from '@mui/icons-material/DeleteSweep';
import EditIcon from '@mui/icons-material/Edit';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import IosShareIcon from '@mui/icons-material/IosShare';
import OutlinedFlagIcon from '@mui/icons-material/OutlinedFlag';
import dayjs from 'dayjs';
import ShareDeckDialog from '../components/ShareDeckDialog.jsx';
import { sharedWithMe, reportSharedDeck, cardsToImport, SHARE_REPORT_REASONS } from '../lib/sharedDecks.js';
import { activeTopics, isSkipped, filterCardsByTopic, skippedTopicNames } from '../lib/topicSelection.js';
import { useData } from '../contexts/DataContext.jsx';
import { useAuth } from '../contexts/AuthContext.jsx';
import { daysBetween, fmtNice } from '../lib/dates.js';
import { cleanTopicLabel } from '../lib/units.js';
import { stageAllows, subjectStage, countHeldBack } from '../lib/stage.js';
import { BUTTON_RESET, DifficultyChip, EmptyState, OverdueChip, SectionHeader, TierChip } from '../components/common.jsx';
import FlashcardStudy from '../components/FlashcardStudy.jsx';
import { cardApplies } from '../lib/topicCards.js';
import { studyQueue, NEW_CARDS_PER_SESSION } from '../lib/cardSchedule.js';
import UploadToCardsDialog from '../components/UploadToCardsDialog.jsx';
import Practice from './Practice.jsx';
import { CountUp } from '../components/motion.jsx';

const CCEA_FALLBACK = 'https://ccea.org.uk/about/past-papers-mark-schemes';

// ?tab=… deep links, so a link elsewhere in the app can open the right section.
// Previously only "papers" was understood and every other value silently landed
// on Revise, which is why "study these cards" links opened the topic list.
const TAB_PARAM = { revise: 0, cards: 1, papers: 2 };

function naturalCmp(a, b) {
  const split = (s) => String(s).split(/(\d+)/).map((p) => (/^\d+$/.test(p) ? Number(p) : p.toLowerCase()));
  const pa = split(a), pb = split(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '', y = pb[i] ?? '';
    if (x < y) return -1; if (x > y) return 1;
  }
  return 0;
}

// Small stat tile in the hub header.
function Stat({ value, label, colour, onClick }) {
  return (
    // Only a real button when it actually does something — an unclickable tile
    // in the tab order is noise for a keyboard user (Trello #180).
    <Box {...(onClick ? { component: 'button', type: 'button', onClick } : {})} sx={{
      flex: 1, textAlign: 'center', py: 1.25, borderRadius: 2.5,
      ...(onClick
        ? { appearance: 'none', px: 0, font: 'inherit', cursor: 'pointer' }
        : { cursor: 'default' }),
      bgcolor: alpha(colour, 0.11), border: `1.5px solid ${alpha(colour, 0.25)}`,
      transition: 'background-color 0.12s, transform 0.12s',
      ...(onClick ? {
        '&:hover': { bgcolor: alpha(colour, 0.18), transform: 'translateY(-1px)' },
        // Presses in. Suppressed for anyone who asked their OS for less motion.
        '&:active': { transform: 'scale(0.96)' },
        '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:hover': { transform: 'none' }, '&:active': { transform: 'none' } },
      } : {}),
    }}>
      <Typography component="span" display="block" variant="h5" sx={{ fontWeight: 800, lineHeight: 1, color: colour }}>
        {typeof value === 'number' ? <CountUp value={value} /> : value}
      </Typography>
      <Typography component="span" display="block" variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>{label}</Typography>
    </Box>
  );
}

export default function SubjectHub() {
  const { id } = useParams();
  const nav = useNavigate();
  const [searchParams] = useSearchParams();
  const theme = useTheme();
  const { user } = useAuth();
  const {
    subjects, topics, flashcards, questions, reviews,
    addTopic, updateTopic, deleteFlashcard, updateFlashcard, addFlashcards,
  } = useData();

  const subject = subjects.find((s) => s.id === id);
  const [tab, setTab] = useState(TAB_PARAM[searchParams.get('tab')] ?? 0);
  // false | 'all' | 'due' — which deck the fullscreen study run is using.
  const [studying, setStudying] = useState(false);
  // "Choose topics" mode (Trello #524). A separate mode rather than a checkbox
  // on every row: the row is already a button that opens the topic, and a
  // checkbox inside a button is invalid and unusable with a keyboard.
  const [choosing, setChoosing] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);

  // Decks friends have shared (plan So5) — used to live on their own page
  // (/shared-decks), reachable only from a mobile tile; folded into each
  // subject's own Cards tab instead (Trello #479), filtered to the ones that
  // actually match this subject, since that's the only place importing one
  // makes sense.
  const [sharedDecks, setSharedDecks] = useState(null); // null = loading
  const [sharedError, setSharedError] = useState(null);
  const [sharedDone, setSharedDone] = useState({}); // deckId -> 'imported' | 'reported'
  const [reportingShared, setReportingShared] = useState(null); // deck awaiting a report reason
  useEffect(() => {
    let alive = true;
    sharedWithMe().then((d) => { if (alive) setSharedDecks(d); })
      .catch((e) => { if (alive) setSharedError(e?.message || 'Could not load shared decks.'); });
    return () => { alive = false; };
  }, []);

  // ── derived data (hooks must run before any early return) ───────────────────
  const cards = useMemo(
    () => flashcards.filter((c) => c.subjectId === id && cardApplies(c, subject)),
    [flashcards, id, subject]);

  // Topics follow the same AS/A2 rule as the cards do. They didn't, so a
  // first-year A-level student saw "14 topics · 6 cards": thirteen A2 topics
  // listed, with every one of their cards hidden underneath.
  const allSubjectTopics = useMemo(
    () => topics.filter((t) => t.subjectId === id).sort((a, b) => naturalCmp(a.name, b.name)),
    [topics, id]);
  const subjectTopics = useMemo(
    () => allSubjectTopics.filter((t) => stageAllows(t.unit || t.name, subject)),
    [allSubjectTopics, subject]);
  // Trello #524: how much of the subject is actually in the plan.
  const activeCount = useMemo(() => activeTopics(subjectTopics).length, [subjectTopics]);
  const skippedCount = subjectTopics.length - activeCount;

  // What the student revises, as opposed to what they own. Cards from a
  // skipped topic drop out of study and out of "due" (Trello #524), but NOT
  // out of the Cards tab — a student who unticks a topic has not deleted
  // anything, and cards silently disappearing from their own library is the
  // kind of thing that reads as data loss.
  const studyCards = useMemo(
    () => filterCardsByTopic(cards, skippedTopicNames(subjectTopics, id)),
    [cards, subjectTopics, id]);

  // The cards the schedule says are ready: everything whose due date has come
  // round, then new cards up to the daily cap (plan S1, S4). This is the
  // number that should drive a student's day, so it gets its own stat and its
  // own button rather than being buried inside the deck.
  const dueCards = useMemo(() => studyQueue(studyCards), [studyCards]);
  // What the AS/A2 filter is holding back, so the numbers can explain themselves.
  const heldBack = useMemo(() => ({
    topics: allSubjectTopics.length - subjectTopics.length,
    cards: countHeldBack(flashcards.filter((c) => c.subjectId === id), subject),
  }), [allSubjectTopics, subjectTopics, flashcards, id, subject]);

  const paperCount = useMemo(() => {
    const s = new Set();
    for (const q of questions) if (q.subjectId === id) s.add(q.paperId || 'unknown');
    return s.size;
  }, [questions, id]);

  const dueTodayIds = useMemo(() => {
    const today = dayjs().format('YYYY-MM-DD');
    const done = new Set(reviews.filter((r) => r.date === today).map((r) => r.topicId));
    return new Set(subjectTopics
      .filter((t) => !done.has(t.id) && (!t.nextReview || t.nextReview <= today))
      .map((t) => t.id));
  }, [subjectTopics, reviews]);

  // Spec coverage (plan C7): "cards for 84% of your spec" makes the content
  // gap visible instead of a silent "14 cards" that could mean anything.
  // Lives on the curriculum doc rather than the subject, so it stays current
  // with the library without a migration every time more decks ship.
  const [specCoverage, setSpecCoverage] = useState(null);
  useEffect(() => {
    let alive = true;
    setSpecCoverage(null);
    if (subject) {
      import('../lib/curriculum.js').then(({ getCurriculum }) => getCurriculum(subject))
        .then((cur) => { if (alive) setSpecCoverage(typeof cur?.specCoverage === 'number' ? cur.specCoverage : null); })
        .catch(() => {});
    }
    return () => { alive = false; };
  }, [subject?.id, subject?.name, subject?.level]);

  if (!subject) {
    return <EmptyState icon="🤔" title="Subject not found"
      subtitle="It may have been removed. Head back home to pick another."
      action={<Button variant="contained" onClick={() => nav('/')}>Back home</Button>} />;
  }

  const colour = subject.colour || theme.palette.primary.main;
  const examDays = subject.examDate ? daysBetween(dayjs(), subject.examDate) : null;

  // Only decks that actually match this subject (name + level) — the same
  // loose match the library's own auto-import uses — and not already reported
  // away this session.
  const sharedForSubject = (sharedDecks || []).filter((d) =>
    d.level === subject.level && (subject.course || subject.name) === d.subject
    && sharedDone[d.id] !== 'reported');

  const importShared = async (deck) => {
    try {
      await addFlashcards(id, cardsToImport(deck));
      setSharedDone((prev) => ({ ...prev, [deck.id]: 'imported' }));
    } catch (e) {
      setSharedError(e?.message || 'Could not import this deck.');
    }
  };

  const reportShared = async (deck, reason) => {
    try {
      await reportSharedDeck(deck.id, reason);
      setSharedDone((prev) => ({ ...prev, [deck.id]: 'reported' }));
      setReportingShared(null);
    } catch (e) {
      setSharedError(e?.message || 'Could not send that report.');
    }
  };

  // Fullscreen card study takes over the hub.
  if (studying) {
    const deck = studying === 'due' ? dueCards : studyCards;
    return (
      <FlashcardStudy subject={subject}
        label={studying === 'due' ? `${subject.name} · due now` : subject.name}
        cards={deck} userId={user?.uid} onExit={() => setStudying(false)} />
    );
  }

  const TABS = [
    { label: 'Revise', icon: <MenuBookIcon fontSize="small" /> },
    { label: 'Cards', icon: <StyleIcon fontSize="small" /> },
    { label: 'Papers', icon: <QuizIcon fontSize="small" /> },
  ];

  const openTopic = async (t) => nav(`/topic/${t.id}`);

  return (
    <Box>
      {/* One back convention across detail pages (Trello #514): a labelled
          button above the header, as TopicHub already does in both its
          states. An icon-only arrow reads as ambiguous next to a title — and
          these pages opt out of Layout's own back arrow (OWN_BACK_NAV), so
          this is the only way back that is actually on screen. */}
      <Button size="small" startIcon={<ArrowBackIcon />} onClick={() => nav('/subjects')} sx={{ mb: 1 }}>
        Subjects
      </Button>

      {/* Header */}
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography variant="h6" sx={{ fontWeight: 800 }} noWrap>{subject.name}</Typography>
            <Chip size="small" label={subject.level} />
            <TierChip tier={subject.tier} />
          </Stack>
          {subject.examDate && (
            <Typography variant="caption" color={examDays != null && examDays <= 14 ? 'error.main' : 'text.secondary'}>
              Exam {fmtNice(subject.examDate)}{examDays != null && examDays >= 0 ? ` · ${examDays} days` : ''}
            </Typography>
          )}
        </Box>
      </Stack>

      {/* At-a-glance stats */}
      <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
        <Stat value={subjectTopics.length} label="topics" colour={colour}
          onClick={() => setTab(0)} />
        <Stat value={cards.length} label="cards" colour={colour} onClick={() => setTab(1)} />
        <Stat value={dueCards.length} label="due"
          colour={dueCards.length ? theme.palette.error.main : colour}
          onClick={() => setTab(1)} />
        <Stat value={paperCount} label="papers" colour={colour} onClick={() => setTab(2)} />
      </Stack>

      {specCoverage != null && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2, mt: -1 }}>
          You have cards for {Math.round(specCoverage * 100)}% of the CCEA spec for {subject.name}.
        </Typography>
      )}

      {/* Never silently short-change them: say what's held back and why. */}
      {(heldBack.topics > 0 || heldBack.cards > 0) && subjectStage(subject) === 'AS' && (
        <Typography variant="caption" color="text.secondary"
          sx={{ display: 'block', mb: 2, mt: -1 }}>
          Second-year (A2) material is hidden while you&apos;re on AS:{' '}
          {heldBack.topics > 0 && `${heldBack.topics} topic${heldBack.topics === 1 ? '' : 's'}`}
          {heldBack.topics > 0 && heldBack.cards > 0 && ' and '}
          {heldBack.cards > 0 && `${heldBack.cards} card${heldBack.cards === 1 ? '' : 's'}`}
          {'. '}
          <Button size="small" sx={{ p: 0, minWidth: 0, verticalAlign: 'baseline', textTransform: 'none' }}
            onClick={() => nav('/you')}>
            Studying A2 already?
          </Button>
        </Typography>
      )}

      {/* Section tabs */}
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="fullWidth"
        sx={{ mb: 2, minHeight: 44, '& .MuiTab-root': { minHeight: 44, textTransform: 'none', fontWeight: 600 } }}>
        {TABS.map((t) => <Tab key={t.label} icon={t.icon} iconPosition="start" label={t.label} />)}
      </Tabs>

      {/* ── Revise ── */}
      {tab === 0 && (
        <Box>
          {dueTodayIds.size > 0 && (
            <Card sx={{ mb: 1.5, bgcolor: alpha(colour, 0.06), border: `1px solid ${alpha(colour, 0.2)}` }}>
              <CardContent sx={{ py: '12px !important', display: 'flex', alignItems: 'center', gap: 1.5 }}>
                <Typography variant="body2" sx={{ flex: 1 }}>
                  <b>{dueTodayIds.size}</b> topic{dueTodayIds.size !== 1 ? 's' : ''} due for review today.
                </Typography>
                <Button size="small" variant="contained"
                  onClick={() => openTopic(subjectTopics.find((t) => dueTodayIds.has(t.id)))}>
                  Start
                </Button>
              </CardContent>
            </Card>
          )}
          {subjectTopics.length > 0 && (
            <Stack direction="row" alignItems="center" justifyContent="space-between"
              sx={{ mb: 1 }} flexWrap="wrap" useFlexGap>
              <Typography variant="caption" color="text.secondary">
                {choosing
                  ? 'Untick anything you have not been taught yet, or an option your class does not sit.'
                  : skippedCount > 0
                    ? `${activeCount} of ${subjectTopics.length} topics in your plan`
                    : ''}
              </Typography>
              <Button size="small" variant={choosing ? 'contained' : 'text'}
                startIcon={choosing ? <CheckIcon /> : <ChecklistIcon />}
                onClick={() => setChoosing((c) => !c)}>
                {choosing ? 'Done' : 'Choose topics'}
              </Button>
            </Stack>
          )}
          {subjectTopics.length === 0 ? (
            <EmptyState icon="📓" title="No topics yet"
              subtitle="Add a topic to start a spaced-repetition revision plan for this subject."
              action={<Button variant="contained" startIcon={<AddIcon />}
                onClick={() => addTopic({ subjectId: id, name: `${subject.name}, general revision` })}>
                Add a topic
              </Button>} />
          ) : (
            <Stack spacing={0.75}>
              {subjectTopics.map((t) => {
                const due = dueTodayIds.has(t.id);
                const skipped = isSkipped(t);
                return (
                  <Card key={t.id} variant="outlined" component="button" type="button" sx={{
                    ...BUTTON_RESET, display: 'block', width: '100%',
                    borderColor: due && !skipped ? alpha(colour, 0.4) : 'divider',
                    // Skipped topics stay visible and legible, just clearly out
                    // of the plan — hiding them would leave no way back.
                    opacity: skipped && !choosing ? 0.55 : 1,
                  }}
                    aria-pressed={choosing ? !skipped : undefined}
                    onClick={() => (choosing
                      ? updateTopic(t.id, { skipped: !skipped })
                      : openTopic(t))}>
                    <CardContent sx={{ py: 1.25, '&:last-child': { pb: 1.25 }, display: 'flex', alignItems: 'center', gap: 1 }}>
                      {choosing && (
                        <Checkbox checked={!skipped} tabIndex={-1} disableRipple size="small"
                          sx={{ p: 0.5, pointerEvents: 'none' }} />
                      )}
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        {/* Library topics carry the full "Unit A2 2: Applied
                            Mathematics - Mechanics" string; the topic page and the
                            session already show the clean half (Trello #209). */}
                        <Typography variant="body2" sx={{ fontWeight: 500 }} noWrap title={t.name}>
                          {cleanTopicLabel(t.name)}
                        </Typography>
                        <Stack direction="row" spacing={0.75} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
                          <DifficultyChip value={t.difficulty} />
                          {skipped
                            ? <Chip size="small" variant="outlined" label="Not studying" />
                            : due
                              ? <Chip size="small" color="warning" label="Due today" />
                              : <Chip size="small" variant="outlined" label={`Next ${fmtNice(t.nextReview)}`} />}
                          {!skipped && <OverdueChip days={t._overdueDays} />}
                        </Stack>
                      </Box>
                      {!choosing && <ChevronRightIcon fontSize="small" sx={{ color: 'text.secondary' }} />}
                    </CardContent>
                  </Card>
                );
              })}
            </Stack>
          )}
        </Box>
      )}

      {/* ── Cards ── */}
      {tab === 1 && (
        <Box>
          <Stack direction="row" spacing={1} sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
            {/* What's due leads, because that's the whole point of a
                schedule. "All cards" stays for a student who wants a
                straight run through the deck before a test. */}
            {dueCards.length > 0 && (
              <Button variant="contained" color="error" startIcon={<StyleIcon />}
                onClick={() => setStudying('due')}>
                Review {dueCards.length} due
              </Button>
            )}
            {dueCards.length >= NEW_CARDS_PER_SESSION && (
              <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>
                New cards are introduced {NEW_CARDS_PER_SESSION} at a time, so the
                pile coming back next week stays something you can finish.
              </Typography>
            )}
            <Button variant={dueCards.length > 0 ? 'outlined' : 'contained'} startIcon={<StyleIcon />}
              disabled={cards.length === 0} onClick={() => setStudying('all')}>
              Study all {cards.length} cards
            </Button>
            <Button variant="outlined" startIcon={<UploadFileIcon />}
              onClick={() => setUploadOpen(true)}>
              Upload PDF / image
            </Button>
          </Stack>

          {sharedError && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setSharedError(null)}>{sharedError}</Alert>}

          {/* Decks friends have shared (plan So5) that match this subject —
              its own section so it's clearly not part of the library or the
              student's own decks below (Trello #479/#480). */}
          {sharedForSubject.length > 0 && (
            <Box sx={{ mb: 2 }}>
              <SectionHeader>Shared with you</SectionHeader>
              <Stack spacing={1.5}>
                {sharedForSubject.map((deck) => {
                  const already = sharedDone[deck.id] === 'imported';
                  return (
                    <Card key={deck.id} variant="outlined">
                      <CardContent>
                        <Stack direction="row" alignItems="flex-start" spacing={1}>
                          <Box sx={{ flex: 1, minWidth: 0 }}>
                            <Typography sx={{ fontWeight: 700 }}>{deck.topic}</Typography>
                            <Typography variant="body2" color="text.secondary">
                              {deck.cards.length} card{deck.cards.length === 1 ? '' : 's'}
                              {' · shared by '}{deck.ownerName || 'a friend'}
                            </Typography>
                          </Box>
                          <Chip size="small" icon={<IosShareIcon fontSize="small" />} label="Shared" />
                        </Stack>
                        <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                          <Button size="small" variant={already ? 'outlined' : 'contained'} disabled={already}
                            onClick={() => importShared(deck)}>
                            {already ? 'Imported' : 'Import'}
                          </Button>
                          <Button size="small" color="inherit" startIcon={<OutlinedFlagIcon fontSize="small" />}
                            onClick={() => setReportingShared(deck)}>
                            Report
                          </Button>
                        </Stack>
                      </CardContent>
                    </Card>
                  );
                })}
              </Stack>
            </Box>
          )}

          {cards.length === 0 ? (
            <EmptyState icon="🃏" title="No flashcards yet"
              subtitle="Upload a PDF or image to turn it into cards, or they'll appear automatically when published for this subject." />
          ) : (
            <CardsByUnit cards={cards} colour={colour} onDelete={deleteFlashcard} onUpdate={updateFlashcard} subject={subject} />
          )}
          <UploadToCardsDialog open={uploadOpen} onClose={() => setUploadOpen(false)} subject={subject} />
          {reportingShared && (
            <SharedDeckReportDialog deck={reportingShared} onClose={() => setReportingShared(null)} onReport={reportShared} />
          )}
        </Box>
      )}

      {/* ── Papers ── (embeds the scoped Practice experience) */}
      {tab === 2 && (
        <Box>
          <Practice subjectId={id} embedded />
          <Divider sx={{ my: 2 }} />
          <Button fullWidth variant="text" endIcon={<OpenInNewIcon />}
            component="a" href={subject.papersUrl ? subject.papersUrl + '/past-papers-mark-schemes' : CCEA_FALLBACK} target="_blank" rel="noopener">
            Get more {subject.name} papers from CCEA
          </Button>
        </Box>
      )}

    </Box>
  );
}

// Inline edit dialog for user-created cards.
function EditCardDialog({ card, onSave, onClose }) {
  const [front, setFront] = useState(card.front);
  const [back, setBack] = useState(card.back);
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Edit card</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label="Front (question)" multiline minRows={2} fullWidth
            value={front} onChange={(e) => setFront(e.target.value)} />
          <TextField label="Back (answer)" multiline minRows={3} fullWidth
            value={back} onChange={(e) => setBack(e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!front.trim() || !back.trim()}
          onClick={() => onSave(front.trim(), back.trim())}>
          Save
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// Report reason picker for a deck a friend shared (plan So5) — moved in from
// the old standalone Shared decks page (Trello #479).
function SharedDeckReportDialog({ deck, onClose, onReport }) {
  const [reason, setReason] = useState(SHARE_REPORT_REASONS[0].id);
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Report &ldquo;{deck.topic}&rdquo;</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          An admin will review it. Three reports hide a deck from everyone until that happens.
        </Typography>
        <Select fullWidth size="small" value={reason} onChange={(e) => setReason(e.target.value)}>
          {SHARE_REPORT_REASONS.map((r) => <MenuItem key={r.id} value={r.id}>{r.label}</MenuItem>)}
        </Select>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" color="error" onClick={() => onReport(deck, reason)}>Report</Button>
      </DialogActions>
    </Dialog>
  );
}

// Flashcards grouped by unit → topic, expandable to list individual cards with delete/edit.
function CardsByUnit({ cards, colour, onDelete, onUpdate, subject }) {
  const [expanded, setExpanded] = useState(new Set());
  const [pendingDelete, setPendingDelete] = useState(null); // card id awaiting confirm
  const [pendingDeckDelete, setPendingDeckDelete] = useState(null); // unit name awaiting deck delete
  const [editCard, setEditCard] = useState(null); // card object being edited
  const [sharingUnit, setSharingUnit] = useState(null); // unit object awaiting the share dialog

  const units = useMemo(() => {
    const m = new Map();
    for (const c of cards) {
      const u = c.unit || 'General';
      if (!m.has(u)) m.set(u, []);
      m.get(u).push(c);
    }
    return [...m.entries()]
      .sort((a, b) => naturalCmp(a[0], b[0]))
      .map(([u, unitCards]) => ({
        unit: u,
        cards: unitCards.sort((a, b) => naturalCmp(a.topic || 'General', b.topic || 'General')),
        // A unit is "user-created" if ALL its cards lack libraryItemId (came from an upload or an imported shared deck)
        userCreated: unitCards.every((c) => !c.libraryItemId),
      }));
  }, [cards]);

  const toggle = (unit) => setExpanded((prev) => {
    const next = new Set(prev);
    next.has(unit) ? next.delete(unit) : next.add(unit);
    return next;
  });

  const confirmDelete = async (id) => {
    await onDelete(id);
    setPendingDelete(null);
  };

  const confirmDeckDelete = async (unitName) => {
    const targets = cards.filter((c) => (c.unit || 'General') === unitName);
    await Promise.all(targets.map((c) => onDelete(c.id)));
    setPendingDeckDelete(null);
  };

  const saveEdit = async (front, back) => {
    await onUpdate(editCard.id, { front, back });
    setEditCard(null);
  };

  // Premade (from the library) and the student's own (upload/shared-then-
  // imported) are visually separated rather than interleaved by name
  // (Trello #480) — same per-unit card either way, just grouped.
  const premadeUnits = units.filter((u) => !u.userCreated);
  const customUnits = units.filter((u) => u.userCreated);

  const renderUnit = (u) => (
          // One container for a list row across the app (Trello #514): an
          // outlined Card, like the topic and deck rows above. This was a Box
          // with a hand-written border, which is how it ended up on a
          // different radius from the rows directly above it.
          <Card key={u.unit} variant="outlined" sx={{ overflow: 'hidden' }}>
            <Stack direction="row" alignItems="center" spacing={1} sx={{ p: 1.5, cursor: 'pointer' }}
              onClick={() => toggle(u.unit)}>
              <CheckCircleIcon sx={{ fontSize: 16, color: colour }} />
              <Typography variant="body2" sx={{ fontWeight: 700, flex: 1 }}>{u.unit}</Typography>
              <Chip size="small" label={`${u.cards.length} cards`} />
              {u.userCreated && (
                pendingDeckDelete === u.unit ? (
                  <Stack direction="row" spacing={0.5} onClick={(e) => e.stopPropagation()}>
                    <Button size="small" color="error" variant="contained"
                      sx={{ minWidth: 0, px: 1, py: 0.25, fontSize: '0.7rem' }}
                      onClick={() => confirmDeckDelete(u.unit)}>Delete deck</Button>
                    <Button size="small" sx={{ minWidth: 0, px: 1, py: 0.25, fontSize: '0.7rem' }}
                      onClick={() => setPendingDeckDelete(null)}>Cancel</Button>
                  </Stack>
                ) : (
                  <>
                    <IconButton size="small"
                      sx={{ opacity: 0.35, '&:hover': { opacity: 1, color: 'primary.main' } }}
                      title="Share with friends" aria-label="Share with friends"
                      onClick={(e) => { e.stopPropagation(); setSharingUnit(u); }}>
                      <IosShareIcon fontSize="small" />
                    </IconButton>
                    <IconButton size="small"
                      sx={{ opacity: 0.35, '&:hover': { opacity: 1, color: 'error.main' } }}
                      title="Delete whole deck" aria-label="Delete whole deck"
                      onClick={(e) => { e.stopPropagation(); setPendingDeckDelete(u.unit); }}>
                      <DeleteSweepIcon fontSize="small" />
                    </IconButton>
                  </>
                )
              )}
              {expanded.has(u.unit) ? <ExpandLessIcon fontSize="small" sx={{ color: 'text.secondary' }} /> : <ExpandMoreIcon fontSize="small" sx={{ color: 'text.secondary' }} />}
            </Stack>
            <Collapse in={expanded.has(u.unit)}>
              <Stack spacing={0} sx={{ borderTop: '1px solid', borderColor: 'divider' }}>
                {u.cards.map((c) => {
                  const isUserCard = !c.libraryItemId;
                  return (
                    <Box key={c.id} sx={{
                      px: 1.5, py: 1, display: 'flex', alignItems: 'flex-start', gap: 1,
                      borderBottom: '1px solid', borderColor: 'divider',
                      '&:last-child': { borderBottom: 'none' },
                      bgcolor: pendingDelete === c.id ? 'error.light' : 'transparent',
                      transition: 'background-color 0.15s',
                    }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 500 }}>{c.front}</Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>{c.back}</Typography>
                        {c.topic && c.topic !== u.unit && (
                          <Chip size="small" variant="outlined" label={c.topic} sx={{ mt: 0.5, fontSize: '0.65rem', height: 18 }} />
                        )}
                      </Box>
                      <Stack direction="row" spacing={0} sx={{ flexShrink: 0 }}>
                        {isUserCard && pendingDelete !== c.id && (
                          <IconButton size="small"
                            sx={{ opacity: 0.4, '&:hover': { opacity: 1, color: 'primary.main' } }}
                            title="Edit card" aria-label="Edit card"
                            onClick={() => setEditCard(c)}>
                            <EditIcon fontSize="small" />
                          </IconButton>
                        )}
                        {/* Premade spec cards aren't the student's to delete —
                            they re-import themselves from the library, so a
                            delete only leaves the deck wrong until the next
                            sync (Trello #164). Whole-deck delete was already
                            gated the same way. */}
                        {!isUserCard ? (
                          <IconButton size="small" disabled
                            title="Premade card, part of the CCEA deck, so it can't be deleted"
                            aria-label="Premade card, part of the CCEA deck, so it can't be deleted">
                            <LockOutlinedIcon fontSize="small" sx={{ opacity: 0.35 }} />
                          </IconButton>
                        ) : pendingDelete === c.id ? (
                          <Stack direction="row" spacing={0.5} alignItems="center">
                            <Button size="small" color="error" variant="contained"
                              sx={{ minWidth: 0, px: 1, py: 0.25, fontSize: '0.7rem' }}
                              onClick={() => confirmDelete(c.id)}>Delete</Button>
                            <Button size="small" sx={{ minWidth: 0, px: 1, py: 0.25, fontSize: '0.7rem' }}
                              onClick={() => setPendingDelete(null)}>Cancel</Button>
                          </Stack>
                        ) : (
                          <IconButton size="small"
                            sx={{ opacity: 0.4, '&:hover': { opacity: 1, color: 'error.main' } }}
                            title="Delete card" aria-label="Delete card"
                            onClick={() => setPendingDelete(c.id)}>
                            <DeleteOutlineIcon fontSize="small" />
                          </IconButton>
                        )}
                      </Stack>
                    </Box>
                  );
                })}
              </Stack>
            </Collapse>
          </Card>
  );

  return (
    <>
      {premadeUnits.length > 0 && (
        <Box sx={{ mb: customUnits.length > 0 ? 2 : 0 }}>
          <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 1 }}>Premade</Typography>
          <Stack spacing={1}>{premadeUnits.map(renderUnit)}</Stack>
        </Box>
      )}
      {customUnits.length > 0 && (
        <Box>
          <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 1 }}>My decks</Typography>
          <Stack spacing={1}>{customUnits.map(renderUnit)}</Stack>
        </Box>
      )}

      {editCard && (
        <EditCardDialog card={editCard} onClose={() => setEditCard(null)} onSave={saveEdit} />
      )}
      <ShareDeckDialog open={!!sharingUnit} onClose={() => setSharingUnit(null)}
        subject={subject} unit={sharingUnit} />
    </>
  );
}
