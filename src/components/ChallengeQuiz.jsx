import { useEffect, useMemo, useState } from 'react';
import { Box, Card, CardContent, Typography, Stack, Button, Chip } from '@mui/material';
import MathText from './MathText.jsx';
import { TierChip } from './common.jsx';
import {
  optionsFor, shuffle, maskTerm, cardTextSx, StudyHeader, useAutoAdvance,
} from './FlashcardStudy.jsx';
import { playSfx } from '../lib/sfx.js';
import { sparkBurst, confettiScore } from '../lib/confetti.js';

/**
 * One-pass MCQ runner for a "beat my score" challenge (Trello So4): the same
 * question card and options look as FlashcardStudy's quiz mode, built from
 * the exact same `optionsFor` curated-distractor logic (exported from there
 * for this reuse, not copied).
 *
 * Deliberately NOT FlashcardStudy's own QuizView, though: that mode re-queues
 * a missed card until it's finally answered right, so a finished quiz always
 * scores total/total by construction — there would be nothing for a friend
 * to beat. A challenge needs one comparable number, so each of the fixed
 * cards is shown exactly once and the score is how many of those single
 * attempts were right.
 *
 * Also deliberately doesn't touch flashcard scheduling (updateFlashcard) or
 * XP — this is a side comparison game played on a snapshot of cards, not a
 * spaced-repetition session, same as BossRound is for its own weekly mix
 * (which does reuse real QuizView, because it isn't comparing two people).
 */
export default function ChallengeQuiz({ cards, onExit, onComplete }) {
  const total = cards.length;
  const deck = useMemo(() => shuffle(cards), [cards]); // eslint-disable-line react-hooks/exhaustive-deps
  const [i, setI] = useState(0);
  const [chosen, setChosen] = useState(null);
  const [got, setGot] = useState(0);
  const card = deck[i];
  const done = i >= total;

  const options = useMemo(() => (card ? optionsFor(card, deck) : []), [card, deck]);

  const next = () => { setChosen(null); setI((v) => v + 1); };

  const pick = (opt) => {
    if (chosen !== null) return;
    const correct = opt === card.back;
    setChosen(opt);
    if (correct) { setGot((g) => g + 1); sparkBurst(); }
    playSfx(correct ? 'correct' : 'wrong');
  };

  // Right answers move on by themselves, same as quiz mode; a wrong one has
  // an answer worth reading, so only a correct pick auto-advances.
  useAutoAdvance(chosen !== null && chosen === card?.back, next);

  useEffect(() => {
    if (done) {
      playSfx('complete', { perfect: got === total });
      confettiScore(total > 0 ? got / total : 0);
      onComplete?.({ got, total });
    }
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

  if (total === 0) {
    return (
      <Box sx={{ textAlign: 'center', py: 5 }}>
        <Typography variant="h6" sx={{ fontWeight: 700 }}>No cards to play</Typography>
        <Typography color="text.secondary" sx={{ mt: 1 }}>
          You don&apos;t have matching cards for this challenge yet.
        </Typography>
        <Button variant="contained" sx={{ mt: 2 }} onClick={onExit}>Close</Button>
      </Box>
    );
  }

  if (done) {
    return (
      <Box sx={{ textAlign: 'center', py: 5 }}>
        <Typography variant="h2">{got === total ? '🏆' : got / total >= 0.6 ? '🎉' : '📖'}</Typography>
        <Typography variant="h5" sx={{ mt: 1 }}>Challenge played!</Typography>
        <Typography color="text.secondary" sx={{ mt: 1 }}>
          {got} / {total} correct
        </Typography>
        <Button variant="contained" sx={{ mt: 2 }} onClick={onExit}>Done</Button>
      </Box>
    );
  }

  return (
    <Box>
      <StudyHeader label="Challenge" current={i + 1} total={total} onExit={onExit} />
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
      <Stack spacing={1} sx={{ mb: 2 }}>
        {options.map((opt) => {
          const isCorrect = opt === card.back;
          const isPicked = chosen === opt;
          const revealed = chosen !== null && (isCorrect || isPicked);
          const color = revealed ? (isCorrect ? 'success' : 'error') : 'primary';
          return (
            <Button key={opt} fullWidth variant={revealed ? 'contained' : 'outlined'}
              color={color} onClick={() => pick(opt)}
              sx={{ justifyContent: 'flex-start', textTransform: 'none', textAlign: 'left', py: 1.5, px: 2 }}>
              <MathText>{maskTerm(opt, card.front)}</MathText>
            </Button>
          );
        })}
      </Stack>
      {chosen !== null && (
        <Box sx={{ textAlign: 'center' }}>
          <Typography variant="body2" color={chosen === card.back ? 'success.main' : 'error.main'} sx={{ mb: 1 }}>
            {chosen === card.back ? 'Correct!' : <><span>Correct answer: </span><MathText>{maskTerm(card.back, card.front)}</MathText></>}
          </Typography>
          {chosen !== card.back && <Button onClick={next}>{i + 1 < total ? 'Next' : 'Finish'}</Button>}
        </Box>
      )}
    </Box>
  );
}
