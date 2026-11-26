import { useEffect, useMemo, useState } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Button, Avatar, Chip, Alert,
  Dialog, DialogTitle, DialogContent, IconButton,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import CheckIcon from '@mui/icons-material/Check';
import SportsScoreIcon from '@mui/icons-material/SportsScore';
import {
  watchChallenges, acceptChallenge, removeChallenge, submitChallengeScore,
  resolveChallengeCards, describeChallengeResult,
} from '../lib/challenges.js';
import ChallengeQuiz from './ChallengeQuiz.jsx';

/**
 * Incoming / outstanding / completed "beat my score" challenges (Trello
 * So4) — self-contained, including the play dialog, so Friends.jsx only has
 * to render this plus its own per-friend "Challenge" button. No chat, no
 * free text anywhere here: every row is built from the two scores and names
 * the page already has (see describeChallengeResult in lib/challenges.js).
 */
export default function ChallengesPanel({ me, myName, profOf, subjects, flashcards }) {
  const [challenges, setChallenges] = useState([]);
  const [playing, setPlaying] = useState(null); // challenge row being played
  const [err, setErr] = useState(null);

  useEffect(() => watchChallenges(me, setChallenges), [me]);

  // Always called (never conditionally on `playing`, which would break the
  // rules of hooks) — resolves to an empty deck when nothing is being played.
  const playingCards = useMemo(
    () => (playing ? resolveChallengeCards(flashcards, playing.cardKeys) : []),
    [flashcards, playing],
  );

  const subjectName = (id) => subjects.find((s) => s.id === id)?.name || 'a subject';

  const incoming = challenges.filter((c) => c.toUid === me && c.status === 'pending');
  const outgoing = challenges.filter((c) => c.fromUid === me && c.status === 'pending');
  const active = challenges.filter((c) => c.status === 'accepted');
  const completed = challenges.filter((c) => c.status === 'completed')
    .sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0));

  const sideOf = (c) => {
    const amFrom = c.fromUid === me;
    const otherUid = amFrom ? c.toUid : c.fromUid;
    return {
      amFrom, otherUid,
      myScore: amFrom ? c.fromScore : c.toScore,
      otherScore: amFrom ? c.toScore : c.fromScore,
      // Fall back to cardKeys.length (every challenge before this ran, and
      // any written under rules that don't yet allow fromTotal/toTotal).
      myTotal: (amFrom ? c.fromTotal : c.toTotal) ?? c.cardKeys.length,
      otherTotal: (amFrom ? c.toTotal : c.fromTotal) ?? c.cardKeys.length,
      otherName: profOf(otherUid).name || 'Student',
    };
  };

  const act = async (fn, msg) => {
    try { await fn(); }
    catch (e) {
      console.warn('[challenges]', msg, e?.code || e?.message);
      setErr("Couldn't do that right now, check your connection and try again.");
    }
  };

  const finishPlaying = async ({ got, total }) => {
    const c = playing;
    setPlaying(null);
    if (!c || total === 0) return; // nothing to submit (no matching cards)
    await act(() => submitChallengeScore(c.id, me, got, total), 'submitChallengeScore failed:');
  };

  if (!incoming.length && !outgoing.length && !active.length && !completed.length) return null;

  return (
    <Card sx={{ mt: 2 }}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
          <SportsScoreIcon color="primary" />
          <Typography variant="subtitle1">Challenges</Typography>
        </Stack>
        {err && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErr(null)}>{err}</Alert>}

        <Stack spacing={1}>
          {incoming.map((c) => {
            const { otherName } = sideOf(c);
            return (
              <Stack key={c.id} direction="row" alignItems="center" spacing={1}>
                <Avatar src={profOf(c.fromUid).photo} sx={{ width: 32, height: 32 }}>{otherName[0]}</Avatar>
                <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }}>
                  <b>{otherName}</b> challenged you to {c.cardKeys.length} {subjectName(c.subjectId)} questions
                </Typography>
                <Button size="small" variant="contained" startIcon={<CheckIcon />}
                  onClick={() => act(() => acceptChallenge(c.id), 'acceptChallenge failed:')}>
                  Accept
                </Button>
                <IconButton size="small" aria-label={`Decline ${otherName}'s challenge`} onClick={() => act(() => removeChallenge(c.id), 'removeChallenge failed:')}>
                  <CloseIcon fontSize="small" />
                </IconButton>
              </Stack>
            );
          })}

          {outgoing.map((c) => {
            const { otherName } = sideOf(c);
            return (
              <Stack key={c.id} direction="row" alignItems="center" spacing={1} sx={{ opacity: 0.7 }}>
                <Avatar src={profOf(c.toUid).photo} sx={{ width: 32, height: 32 }}>{otherName[0]}</Avatar>
                <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }}>
                  Waiting for {otherName} to accept — {c.cardKeys.length} {subjectName(c.subjectId)} questions
                </Typography>
                <Chip size="small" label="Pending" />
                <IconButton size="small" aria-label={`Cancel challenge to ${otherName}`} onClick={() => act(() => removeChallenge(c.id), 'removeChallenge failed:')}>
                  <CloseIcon fontSize="small" />
                </IconButton>
              </Stack>
            );
          })}

          {active.map((c) => {
            const { myScore, otherScore, otherName, myTotal, otherTotal } = sideOf(c);
            return (
              <Stack key={c.id} direction="row" alignItems="center" spacing={1}>
                <Avatar src={profOf(c.fromUid === me ? c.toUid : c.fromUid).photo} sx={{ width: 32, height: 32 }}>{otherName[0]}</Avatar>
                <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }}>
                  {subjectName(c.subjectId)} vs {otherName}
                  {' — '}
                  {describeChallengeResult({ myName, myScore, otherName, otherScore, myTotal, otherTotal })}
                </Typography>
                {myScore == null && (
                  <Button size="small" variant="contained" onClick={() => setPlaying(c)}>Play</Button>
                )}
              </Stack>
            );
          })}

          {completed.map((c) => {
            const { myScore, otherScore, otherName, myTotal, otherTotal } = sideOf(c);
            return (
              <Stack key={c.id} direction="row" alignItems="center" spacing={1} sx={{ opacity: 0.85 }}>
                <Avatar src={profOf(c.fromUid === me ? c.toUid : c.fromUid).photo} sx={{ width: 32, height: 32 }}>{otherName[0]}</Avatar>
                <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }}>
                  {subjectName(c.subjectId)}: {describeChallengeResult({ myName, myScore, otherName, otherScore, myTotal, otherTotal })}
                </Typography>
                <IconButton size="small" aria-label={`Remove challenge with ${otherName}`} onClick={() => act(() => removeChallenge(c.id), 'removeChallenge failed:')}>
                  <CloseIcon fontSize="small" />
                </IconButton>
              </Stack>
            );
          })}
        </Stack>
      </CardContent>

      <Dialog open={!!playing} onClose={() => {}} fullWidth maxWidth="sm">
        <DialogTitle>Challenge{playing ? `: ${subjectName(playing.subjectId)}` : ''}</DialogTitle>
        <DialogContent>
          {playing && (
            <ChallengeQuiz
              cards={playingCards}
              onExit={() => setPlaying(null)}
              onComplete={finishPlaying}
            />
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
