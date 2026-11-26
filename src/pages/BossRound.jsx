import { useMemo, useState } from 'react';
import { Box, Typography, Stack, Button, Chip } from '@mui/material';
import MilitaryTechIcon from '@mui/icons-material/MilitaryTech';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useData } from '../contexts/DataContext.jsx';
import { cardApplies } from '../lib/topicCards.js';
import { canPlayBossRound, pickBossRoundCards, recordBossRound, scoreToBeat, thisWeekRecord } from '../lib/bossRound.js';
import { EmptyState } from '../components/common.jsx';
import FlashcardStudy from '../components/FlashcardStudy.jsx';

// A synthetic "subject" for the runner: this round mixes every subject, so
// there's no single real one to show in the header or tighten scheduling
// against (daysToSubjectExam reads its own fields and finds none — safe).
const BOSS_SUBJECT = { id: 'boss-round', name: 'Boss Round' };

export default function BossRound() {
  const { user } = useAuth();
  const { subjects, flashcards } = useData();
  const [playing, setPlaying] = useState(false);
  const [justPlayed, setJustPlayed] = useState(null); // { got, total } | null

  const eligible = useMemo(() => {
    const byId = Object.fromEntries(subjects.map((s) => [s.id, s]));
    return flashcards.filter((c) => cardApplies(c, byId[c.subjectId]));
  }, [subjects, flashcards]);

  const canPlay = canPlayBossRound(eligible);
  const deck = useMemo(() => (canPlay ? pickBossRoundCards(eligible) : []), [canPlay, eligible]);
  const toBeat = scoreToBeat(user?.uid);
  const already = thisWeekRecord(user?.uid);

  if (playing) {
    return (
      <FlashcardStudy mode="quiz" cards={deck} subject={BOSS_SUBJECT} userId={user?.uid}
        onExit={() => setPlaying(false)}
        onComplete={({ got, total }) => {
          recordBossRound(user?.uid, got, total);
          setJustPlayed({ got, total });
          setPlaying(false);
        }} />
    );
  }

  if (!canPlay) {
    return (
      <EmptyState icon={<MilitaryTechIcon />} title="No boss round yet"
        subtitle="Review a few cards this week across any subject and your Boss Round unlocks — a mixed quiz across everything you studied, with a score to beat next week." />
    );
  }

  const result = justPlayed || already;

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
        <MilitaryTechIcon sx={{ color: '#FFD23F' }} />
        <Typography variant="h6" sx={{ fontWeight: 800 }}>Boss Round</Typography>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        A mixed quiz across everything you've reviewed this week, across every subject.
        Interleaved recall of the whole week, not just one sitting.
      </Typography>

      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
        <Chip label={`${deck.length} card${deck.length === 1 ? '' : 's'} this week`} variant="outlined" />
        {toBeat && (
          <Chip color="warning" variant="outlined"
            label={`Beat last week: ${toBeat.got}/${toBeat.total}`} />
        )}
        {result && (
          <Chip color={result.got >= (toBeat?.got ?? 0) ? 'success' : 'default'}
            label={`This week: ${result.got}/${result.total}`} />
        )}
      </Stack>

      <Button variant="contained" size="large" startIcon={<MilitaryTechIcon />} onClick={() => { setJustPlayed(null); setPlaying(true); }}>
        {already ? 'Play again' : 'Start the Boss Round'}
      </Button>
    </Box>
  );
}
