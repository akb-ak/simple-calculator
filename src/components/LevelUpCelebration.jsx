import { useEffect, useState } from 'react';
import { Dialog, Box, Typography, Button, Stack } from '@mui/material';
import { useTheme, alpha } from '@mui/material/styles';
import * as motion from 'motion/react-client';
import { confettiScore } from '../lib/confetti.js';
import { playSfx } from '../lib/sfx.js';
import { FONT_MONO } from '../theme.js';

const SEEN_KEY = (uid) => `revize_level_seen_${uid}`;

/**
 * Celebrates a level-up.
 *
 * XP and levels already existed but nothing ever *happened* when you gained
 * one — the number in the top bar quietly changed and that was it. A reward you
 * don't notice isn't a reward, which is most of why the app read as flat.
 *
 * Fires once per level (per user, tracked in localStorage) on the same pattern
 * as StreakCelebration, so a returning student who levelled up mid-session
 * still gets the moment on their next open rather than missing it.
 */
export default function LevelUpCelebration({ level, title, userId }) {
  const theme = useTheme();
  const [shown, setShown] = useState(null); // the level being celebrated

  useEffect(() => {
    if (!userId || !level || level < 2) return; // level 1 is the starting state
    let seen = 0;
    try { seen = Number(localStorage.getItem(SEEN_KEY(userId))) || 0; } catch { /* storage off */ }
    // First run on an existing account records where they are without throwing
    // a party for progress they made before this existed.
    if (!seen) {
      try { localStorage.setItem(SEEN_KEY(userId), String(level)); } catch { /* storage off */ }
      return;
    }
    if (level > seen) {
      setShown(level);
      playSfx('complete');
      confettiScore(1);
      try { localStorage.setItem(SEEN_KEY(userId), String(level)); } catch { /* storage off */ }
    }
  }, [level, userId]);

  const close = () => setShown(null);
  const accent = theme.palette.primary.main;

  return (
    <Dialog open={!!shown} onClose={close} maxWidth="xs" fullWidth
      PaperProps={{ sx: { textAlign: 'center', overflow: 'visible', border: `2px solid ${accent}` } }}>
      <Box sx={{ px: 4, py: 4.5 }}>
        <Typography sx={{
          fontFamily: FONT_MONO, fontSize: '0.68rem', letterSpacing: '0.18em',
          color: 'text.secondary', mb: 2,
        }}>
          {'//'} LEVEL UP
        </Typography>

        {/* The number arrives with a bit of overshoot — it should feel like it
            landed, not faded in. */}
        <Box component={motion.div}
          initial={{ scale: 0.4, rotate: -8, opacity: 0 }}
          animate={{ scale: 1, rotate: 0, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 300, damping: 14 }}
          sx={{
            width: 128, height: 128, mx: 'auto', display: 'grid', placeItems: 'center',
            border: `3px solid ${accent}`, bgcolor: alpha(accent, 0.12),
            boxShadow: `6px 6px 0 0 ${accent}`,
          }}>
          <Typography sx={{ fontWeight: 800, fontSize: '3.6rem', lineHeight: 1, color: accent }}>
            {shown}
          </Typography>
        </Box>

        <Stack component={motion.div}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.22, duration: 0.3 }}
          spacing={0.5} sx={{ mt: 3 }}>
          <Typography variant="h5" sx={{ fontWeight: 800 }}>{title || 'Levelled up'}</Typography>
          <Typography color="text.secondary" variant="body2">
            Earned by marks scored and cards actually learnt, not hours logged.
          </Typography>
        </Stack>

        <Button variant="contained" size="large" fullWidth onClick={close} sx={{ mt: 3, fontWeight: 700 }}>
          Back to it
        </Button>
      </Box>
    </Dialog>
  );
}
