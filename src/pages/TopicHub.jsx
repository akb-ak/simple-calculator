import { useEffect, useMemo, useState } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Box, Card, CardContent, Typography, Stack, Button, Chip, IconButton, alpha,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import StyleIcon from '@mui/icons-material/Style';
import NoteAltIcon from '@mui/icons-material/NoteAlt';
import AddIcon from '@mui/icons-material/Add';
import TimerIcon from '@mui/icons-material/Timer';
import { useData } from '../contexts/DataContext.jsx';
import { useAuth } from '../contexts/AuthContext.jsx';
import { DifficultyChip, TierChip, OverdueChip, EmptyState, BUTTON_RESET } from '../components/common.jsx';
import { fmtNice } from '../lib/dates.js';
import { daysBetween } from '../lib/dates.js';
import { cleanTopicLabel } from '../lib/units.js';
import { cardsForTopic } from '../lib/topicCards.js';
import ReviewDialog from '../components/ReviewDialog.jsx';
import FlashcardStudy from '../components/FlashcardStudy.jsx';
import SpecChecklist from '../components/SpecChecklist.jsx';
import PomodoroTimer from '../components/PomodoroTimer.jsx';
import dayjs from 'dayjs';

export default function TopicHub() {
  const { id } = useParams();
  const nav = useNavigate();
  const [searchParams] = useSearchParams();
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';
  const {
    topics, subjects, flashcards, notes, recordReview, addNote, updateTopic,
  } = useData();
  const { user } = useAuth();

  const [review, setReview] = useState(false);
  const [studying, setStudying] = useState(false);
  const [pomodoro, setPomodoro] = useState(false);
  const [pomodoroMins, setPomodoroMins] = useState(null);

  // Auto-open Pomodoro if navigated from Today with ?pomodoro=1
  useEffect(() => {
    if (searchParams.get('pomodoro') === '1') {
      setPomodoroMins(null);
      setPomodoro(true);
    }
  }, [id, searchParams]); // set when pomodoro completes

  // Auto-start flashcard study if navigated with ?flash=1 (e.g. from Today's due list)
  useEffect(() => {
    if (searchParams.get('flash') === '1') {
      setStudying(true);
    }
  }, [id, searchParams]);

  const topic = topics.find((t) => t.id === id) || null;
  const subject = subjects.find((s) => s.id === topic?.subjectId) || null;
  const colour = subject?.colour || theme.palette.primary.main;

  const { cards: topicCards, scope, scopeLabel } = useMemo(
    () => cardsForTopic(flashcards, topic, subject), [flashcards, topic, subject]);

  const topicNotes = useMemo(() => {
    if (!topic) return [];
    return notes.filter((n) => n.subjectId === topic.subjectId
      && (!n.topic || String(n.topic).toLowerCase() === topic.name.toLowerCase()));
  }, [notes, topic]);

  if (!topic) {
    return (
      <Box>
        <Button size="small" startIcon={<ArrowBackIcon />} onClick={() => nav('/')} sx={{ mb: 1 }}>Home</Button>
        <EmptyState icon="🔍" title="Topic not found" subtitle="It may have been removed." />
      </Box>
    );
  }

  if (studying) {
    return (
      <FlashcardStudy
        subject={subject}
        label={scope === 'topic' ? topic.name : scopeLabel}
        cards={topicCards}
        userId={user?.uid}
        onExit={() => setStudying(false)}
      />
    );
  }

  if (pomodoro) {
    return (
      <PomodoroTimer
        topic={topic}
        subject={subject}
        onExit={() => setPomodoro(false)}
        onComplete={(mins) => {
          setPomodoro(false);
          setPomodoroMins(mins);
          setReview(true);
        }}
      />
    );
  }

  const overdue = topic.nextReview ? Math.max(0, -daysBetween(topic.nextReview, dayjs().startOf('day'))) : 0;

  const newNote = async () => {
    const ref = await addNote({ title: topic.name, body: '', subjectId: topic.subjectId, topic: topic.name });
    nav(`/note/${ref.id}`);
  };

  return (
    <Box>
      <Button size="small" startIcon={<ArrowBackIcon />} onClick={() => nav(-1)} sx={{ mb: 1 }}>Back</Button>

      {/* Topic header */}
      <Card sx={{ mb: 2, border: 'none',
        background: isDark ? alpha(colour, 0.22) : alpha(colour, 0.10) }}>
        <CardContent>
          <Typography variant="caption" color="text.secondary">
            {subject?.name}{subject?.level ? ` · ${subject.level}` : ''}
          </Typography>
          <Typography variant="h5" sx={{ fontWeight: 800, lineHeight: 1.15, mb: 1 }}>{cleanTopicLabel(topic.name)}</Typography>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <DifficultyChip value={topic.difficulty} />
            <TierChip tier={topic.tier || subject?.tier} />
            {topic.unit && <Chip size="small" label={topic.unit} sx={{ fontWeight: 700 }} />}
            <OverdueChip days={overdue} />
            <Chip size="small" variant="outlined" label={`Next: ${fmtNice(topic.nextReview)}`} />
          </Stack>
          <Button variant="contained" startIcon={<CheckCircleIcon />} sx={{ mt: 2 }}
            onClick={() => setReview(true)}>
            Mark as revised
          </Button>
        </CardContent>
      </Card>

      {/* Revision options */}
      <Stack spacing={1.25} sx={{ mb: 2 }}>
        <Card sx={{ borderLeft: `4px solid ${theme.palette.primary.main}` }}>
          <CardContent>
            <Stack direction="row" alignItems="center" spacing={1.5}>
              <StyleIcon color="primary" />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontWeight: 700 }}>Flashcards</Typography>
                <Typography variant="caption" color="text.secondary">
                  {topicCards.length} card{topicCards.length !== 1 ? 's' : ''}
                  {scope === 'topic' ? ' for this topic'
                    : scope === 'unit' ? ` · none tagged to this topic, showing all of ${scopeLabel}`
                    : ` · none tagged to this topic, showing all ${scopeLabel}`}
                </Typography>
              </Box>
              <Button variant={topicCards.length ? 'contained' : 'outlined'} startIcon={<StyleIcon />}
                disabled={!topicCards.length} onClick={() => setStudying(true)}>
                Study
              </Button>
            </Stack>
            {!topicCards.length && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                No cards yet. Make some from a note below, or from a spec in the Library.
              </Typography>
            )}
          </CardContent>
        </Card>

        <Card sx={{ borderLeft: `4px solid ${theme.palette.secondary.main}` }}>
          <CardContent>
            <Stack direction="row" alignItems="center" spacing={1.5}>
              <TimerIcon color="secondary" />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontWeight: 700 }}>Own revision</Typography>
                <Typography variant="caption" color="text.secondary">
                  Study your own way, Pomodoro timer handles breaks &amp; marks this done when finished
                </Typography>
              </Box>
              <Button variant="outlined" color="secondary" startIcon={<TimerIcon />}
                onClick={() => { setPomodoroMins(null); setPomodoro(true); }}>
                Start timer
              </Button>
            </Stack>
          </CardContent>
        </Card>
      </Stack>

      {/* CCEA spec-statement checklist (#19) */}
      <Box sx={{ mb: 2 }}>
        <SpecChecklist topic={topic} subject={subject}
          onUpdate={(specStatements) => updateTopic(topic.id, { specStatements })} />
      </Box>

      {/* Notes for this topic */}
      <Card>
        <CardContent>
          <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: topicNotes.length ? 1.5 : 0 }}>
            <NoteAltIcon color="success" />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontWeight: 700 }}>Notes</Typography>
              <Typography variant="caption" color="text.secondary">
                {topicNotes.length} note{topicNotes.length !== 1 ? 's' : ''}
              </Typography>
            </Box>
            <Button startIcon={<AddIcon />} onClick={newNote}>New note</Button>
          </Stack>
          <Stack spacing={1}>
            {topicNotes.map((n) => (
              <Card key={n.id} variant="outlined" component="button" type="button"
                sx={{ ...BUTTON_RESET, display: 'block', width: '100%' }}
                onClick={() => nav(`/note/${n.id}`)}>
                <CardContent sx={{ py: 1.25, '&:last-child': { pb: 1.25 } }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>{n.title || 'Untitled note'}</Typography>
                </CardContent>
              </Card>
            ))}
          </Stack>
        </CardContent>
      </Card>

      <ReviewDialog open={review} topic={topic}
        prefillMinutes={pomodoroMins}
        onClose={() => { setReview(false); setPomodoroMins(null); }}
        onSubmit={async (rating, minutes) => {
          await recordReview(topic, rating, minutes);
          setReview(false); setPomodoroMins(null);
        }} />
    </Box>
  );
}
