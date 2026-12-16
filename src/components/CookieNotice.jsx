import { useState } from 'react';
import { Box, Button, Stack, Typography, Link as MuiLink } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { useTheme } from '@mui/material/styles';
import { GRANTED, DENIED, setConsent, shouldAskConsent } from '../lib/consent.js';
import { FONT_MONO } from '../theme.js';

/**
 * Asks before the analytics identifier is stored (Trello #507).
 *
 * Deliberately not a "we value your privacy" wall with a buried Reject link.
 * Accept and Decline are the same size, the same weight and next to each
 * other, because under UK PECR refusing has to be as easy as agreeing — and
 * because most of the people reading this are children, who should not have to
 * work out which button is the one that keeps their data.
 *
 * It only blocks a strip at the bottom, never the page: nothing here gates the
 * app, and a student who ignores it entirely simply is not counted.
 */
export default function CookieNotice() {
  const theme = useTheme();
  const edge = theme.custom?.edge || theme.palette.divider;
  const [asking, setAsking] = useState(() => shouldAskConsent());

  if (!asking) return null;

  const answer = (value) => { setConsent(value); setAsking(false); };

  return (
    <Box role="dialog" aria-label="Analytics choice" sx={{
      position: 'fixed', left: 8, right: 8, bottom: 8, zIndex: 1300,
      mx: 'auto', maxWidth: 560,
      p: 1.75, bgcolor: 'background.paper',
      border: `2px solid ${edge}`, borderRadius: 2,
      boxShadow: `5px 5px 0 0 ${edge}`,
    }}>
      <Typography sx={{
        fontFamily: FONT_MONO, fontWeight: 700, fontSize: '0.68rem',
        letterSpacing: '0.16em', color: 'primary.main', mb: 0.75,
      }}>
        {'//'} ONE QUICK THING
      </Typography>

      <Typography variant="body2" sx={{ mb: 1.5 }}>
        Can we count which pages get used? It is a random code for this visit
        only — never your name, never what you type or answer, and never linked
        to your account. Saying no changes nothing about how the app works.{' '}
        <MuiLink component={RouterLink} to="/privacy" underline="hover">Privacy notice</MuiLink>
      </Typography>

      <Stack direction="row" spacing={1}>
        {/* Same size, same weight, same prominence — refusing must be as easy
            as agreeing. */}
        <Button fullWidth variant="outlined" onClick={() => answer(DENIED)}>No thanks</Button>
        <Button fullWidth variant="contained" onClick={() => answer(GRANTED)}>Yes, that is fine</Button>
      </Stack>
    </Box>
  );
}
