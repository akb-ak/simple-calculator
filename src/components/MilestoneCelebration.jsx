import { useEffect, useState } from 'react';
import { Dialog, Box, Typography, Button, Stack } from '@mui/material';
import { useTheme, alpha } from '@mui/material/styles';
import EmojiEventsIcon from '@mui/icons-material/EmojiEvents';
import StyleIcon from '@mui/icons-material/Style';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import * as motion from 'motion/react-client';
import { confettiScore } from '../lib/confetti.js';
import { playSfx } from '../lib/sfx.js';
import { FONT_MONO } from '../theme.js';
import { nextMilestone } from '../lib/milestones.js';

const SEEN_KEY = (uid) => `revize_milestones_seen_${uid}`;
const TYPE_ICON = { cards: StyleIcon, topics: EmojiEventsIcon, grade: TrendingUpIcon };
const TYPE_SUB = {
  cards: 'Secured by actually recalling them, not just opening the deck.',
  topics: 'A topic counts once you can reliably recall it, not once you have seen it.',
  grade: 'An estimate, same as the predicted grade on your subject page — but a real one.',
};

/**
 * Celebrates cards secured, topics mastered and predicted-grade gains (plan
 * M5) — reward tied to what was actually learnt, matching XP's own design
 * (src/lib/xp.js) rather than session count or time spent. Same
 * once-per-crossing, localStorage-backed pattern as LevelUpCelebration.jsx.
 */
export default function MilestoneCelebration({ flashcardSessions, topics, subjects, attempts, userId }) {
  const theme = useTheme();
  const [shown, setShown] = useState(null); // the milestone being celebrated

  useEffect(() => {
    if (!userId) return;
    let seen = null;
    try { seen = JSON.parse(localStorage.getItem(SEEN_KEY(userId)) || 'null'); } catch { /* storage off, or corrupt */ }

    const { milestone, nextSeen } = nextMilestone({ flashcardSessions, topics, subjects, attempts }, seen || {});

    // First run on an existing account records where they are without
    // throwing a party for progress made before this existed — same guard
    // as LevelUpCelebration's own.
    if (!seen) {
      try { localStorage.setItem(SEEN_KEY(userId), JSON.stringify(nextSeen)); } catch { /* storage off */ }
      return;
    }
    if (milestone) {
      setShown(milestone);
      playSfx('complete');
      confettiScore(1);
      try { localStorage.setItem(SEEN_KEY(userId), JSON.stringify(nextSeen)); } catch { /* storage off */ }
    }
  }, [flashcardSessions, topics, subjects, attempts, userId]);

  const close = () => setShown(null);
  const accent = theme.palette.primary.main;
  const Icon = shown ? TYPE_ICON[shown.type] : EmojiEventsIcon;

  return (
    <Dialog open={!!shown} onClose={close} maxWidth="xs" fullWidth
      PaperProps={{ sx: { textAlign: 'center', overflow: 'visible', border: `2px solid ${accent}` } }}>
      <Box sx={{ px: 4, py: 4.5 }}>
        <Typography sx={{
          fontFamily: FONT_MONO, fontSize: '0.68rem', letterSpacing: '0.18em',
          color: 'text.secondary', mb: 2,
        }}>
          {'//'} MILESTONE
        </Typography>

        <Box component={motion.div}
          initial={{ scale: 0.4, rotate: -8, opacity: 0 }}
          animate={{ scale: 1, rotate: 0, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 300, damping: 14 }}
          sx={{
            width: 128, height: 128, mx: 'auto', display: 'grid', placeItems: 'center',
            border: `3px solid ${accent}`, bgcolor: alpha(accent, 0.12),
            boxShadow: `6px 6px 0 0 ${accent}`,
          }}>
          <Icon sx={{ fontSize: 64, color: accent }} />
        </Box>

        <Stack component={motion.div}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.22, duration: 0.3 }}
          spacing={0.5} sx={{ mt: 3 }}>
          <Typography variant="h5" sx={{ fontWeight: 800 }}>{shown?.label}</Typography>
          <Typography color="text.secondary" variant="body2">
            {shown ? TYPE_SUB[shown.type] : ''}
          </Typography>
        </Stack>

        <Button variant="contained" size="large" fullWidth onClick={close} sx={{ mt: 3, fontWeight: 700 }}>
          Back to it
        </Button>
      </Box>
    </Dialog>
  );
}
