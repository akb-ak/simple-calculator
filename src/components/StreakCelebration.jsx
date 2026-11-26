import { useEffect, useState } from 'react';
import { Dialog, Box, Typography, Button, keyframes } from '@mui/material';
import { streakBurst } from '../lib/confetti.js';

const SEEN_KEY = (uid) => `revize_streak_seen_${uid}`;

const pop = keyframes`
  0%   { transform: scale(0.3) rotate(-12deg); opacity: 0; }
  60%  { transform: scale(1.15) rotate(4deg); opacity: 1; }
  100% { transform: scale(1) rotate(0deg); opacity: 1; }
`;
const flicker = keyframes`
  0%, 100% { transform: scale(1) translateY(0); }
  50%      { transform: scale(1.08) translateY(-4px); }
`;

/**
 * Celebrates the study streak when it has grown since the user last saw it.
 * Shown once per increase (per user, tracked in localStorage) — typically right
 * after login when yesterday's study bumped the count, or the moment today's
 * first activity extends it.
 */
export default function StreakCelebration({ streak, userId }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!userId || !streak || streak < 1) return;
    let seen = 0;
    try { seen = Number(localStorage.getItem(SEEN_KEY(userId))) || 0; } catch { /* ignore */ }
    if (streak > seen) {
      setShow(true);
      streakBurst();
      try { localStorage.setItem(SEEN_KEY(userId), String(streak)); } catch { /* ignore */ }
    }
  }, [streak, userId]);

  const close = () => setShow(false);

  return (
    <Dialog open={show} onClose={close} maxWidth="xs"
      PaperProps={{ sx: { borderRadius: 5, textAlign: 'center', p: 1, overflow: 'visible' } }}>
      <Box sx={{ px: 4, py: 4 }}>
        <Box sx={{
          fontSize: 84, lineHeight: 1, animation: `${pop} 0.5s ease-out`,
          '& span': { display: 'inline-block', animation: `${flicker} 1.4s ease-in-out infinite` },
        }}>
          <span>🔥</span>
        </Box>
        <Typography variant="h3" sx={{ fontWeight: 800, mt: 1,
          background: 'linear-gradient(135deg,#FF6D00,#FFC400)',
          WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
          {streak} day{streak !== 1 ? 's' : ''}
        </Typography>
        <Typography variant="h6" sx={{ mt: 0.5 }}>study streak!</Typography>
        <Typography color="text.secondary" sx={{ mt: 1.5, mb: 3 }}>
          {streak >= 7 ? "You're unstoppable, keep the fire burning." : 'Show up again tomorrow to keep it alive.'}
        </Typography>
        <Button variant="contained" size="large" fullWidth onClick={close}
          sx={{ background: 'linear-gradient(135deg,#FF6D00,#FF9100)' }}>
          Let's go
        </Button>
      </Box>
    </Dialog>
  );
}
