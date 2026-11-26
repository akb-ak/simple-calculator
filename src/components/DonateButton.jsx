import { useEffect, useState } from 'react';
import {
  Box, Button, Dialog, DialogActions, DialogContent, DialogTitle,
  IconButton, Stack, Tooltip, Typography, alpha,
} from '@mui/material';
import FavoriteIcon from '@mui/icons-material/Favorite';
import { useData } from '../contexts/DataContext.jsx';
import {
  SUGGESTED_GBP, consumeDonationReturn, donateConfigured, openDonatePage,
} from '../lib/donate.js';

/**
 * Makes the button impossible to miss in a row of seven identical outlined
 * icons: filled heart in the app's red, a tinted plate behind it, and a ring
 * that breathes outward every few seconds.
 *
 * The ring is a box-shadow rather than a transform so it can't nudge the
 * neighbouring controls, and the whole animation sits behind a
 * prefers-reduced-motion guard — this component is outside the root
 * MotionConfig's reach because it's CSS, not a motion element, so the check has
 * to be explicit here.
 */
const attentionSx = (t) => ({
  color: t.palette.error.main,
  borderColor: alpha(t.palette.error.main, 0.6),
  bgcolor: alpha(t.palette.error.main, 0.1),
  '&:hover': { bgcolor: alpha(t.palette.error.main, 0.2) },
  '@keyframes donatePulse': {
    '0%':        { boxShadow: `0 0 0 0 ${alpha(t.palette.error.main, 0.5)}` },
    '65%, 100%': { boxShadow: `0 0 0 7px ${alpha(t.palette.error.main, 0)}` },
  },
  '@media (prefers-reduced-motion: no-preference)': {
    animation: 'donatePulse 3.2s ease-out infinite',
  },
});

/**
 * Permanent top-bar donate button.
 *
 * Deliberately has no prompt of its own any more (Trello #185) — it does not
 * open itself, ever. Being loud is the whole strategy: a button someone chooses
 * to press converts better than a dialog they've learned to dismiss, and the
 * app's one weekly interruption is spent asking for suggestions instead.
 *
 * Renders nothing at all when VITE_DONATE_URL is unset, so the app doesn't ship
 * a donate button that leads nowhere.
 */
export default function DonateButton({ sx }) {
  const { settings, saveSettings } = useData();
  const [open, setOpen] = useState(false);
  // Ko-fi can't redirect back to us, so after sending someone off to the hosted
  // page the dialog stays open on a confirm step rather than assuming payment.
  const [awaitingConfirm, setAwaitingConfirm] = useState(false);
  const hasDonated = !!settings?.hasDonated;

  const recordDonation = () => {
    setOpen(false);
    setAwaitingConfirm(false);
    if (!hasDonated) {
      saveSettings({ hasDonated: true, donatedAt: new Date().toISOString() }).catch(() => {});
    }
  };

  // Supports a ?donated=1 return. Nothing triggers this on Ko-fi's free tier
  // today, but it costs nothing and means a redirect can be wired up later.
  useEffect(() => {
    if (consumeDonationReturn()) recordDonation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!donateConfigured()) return null;

  const close = () => { setOpen(false); setAwaitingConfirm(false); };

  const goToKofi = () => {
    openDonatePage();
    setAwaitingConfirm(true);
  };

  const title = hasDonated
    ? 'Thanks for supporting RevizeNAI'
    : awaitingConfirm ? 'Ko-fi is open in a new tab' : 'Keep RevizeNAI free';

  return (
    <>
      <Tooltip title={hasDonated ? 'You already chipped in, thank you' : 'Keep RevizeNAI free, chip in'}>
        <IconButton
          size="small"
          aria-label={hasDonated ? 'Donate again' : 'Support RevizeNAI'}
          onClick={() => setOpen(true)}
          sx={[sx, ...(hasDonated ? [] : [attentionSx])]}>
          <FavoriteIcon sx={{ fontSize: 16, ...(hasDonated && { color: 'error.main' }) }} />
        </IconButton>
      </Tooltip>

      <Dialog open={open} onClose={close} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>{title}</DialogTitle>
        <DialogContent>
          {hasDonated ? (
            <Typography variant="body2" color="text.secondary">
              You&rsquo;ve already chipped in, that&rsquo;s genuinely appreciated, and this
              prompt won&rsquo;t bother you again. If you&rsquo;d like to give again you still can.
            </Typography>
          ) : awaitingConfirm ? (
            <Typography variant="body2" color="text.secondary">
              Once you&rsquo;re done on Ko-fi, let us know below and we&rsquo;ll stop asking.
              If the tab didn&rsquo;t open, your browser may have blocked the pop-up.
            </Typography>
          ) : (
            <Stack spacing={1.5}>
              <Typography variant="body2" color="text.secondary">
                RevizeNAI is free and has no ads. It&rsquo;s built and paid for by two people,
                and the AI marking, past-paper storage and server all cost real money to run.
              </Typography>
              <Typography variant="body2" color="text.secondary">
                If it&rsquo;s helped your revision, even the price of a coffee (about
                £{SUGGESTED_GBP}) helps keep it running. Donations are handled entirely by
                Ko-fi, this app never sees your card details.
              </Typography>
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={close} color="inherit">
            {awaitingConfirm ? 'Not yet' : hasDonated ? 'Close' : 'Not right now'}
          </Button>
          <Box sx={{ flex: 1 }} />
          {awaitingConfirm ? (
            <Button variant="contained" onClick={recordDonation} startIcon={<FavoriteIcon />}>
              I&rsquo;ve donated
            </Button>
          ) : (
            <Button variant="contained" onClick={goToKofi} startIcon={<FavoriteIcon />}>
              {hasDonated ? 'Give again' : 'Chip in'}
            </Button>
          )}
        </DialogActions>
      </Dialog>
    </>
  );
}
