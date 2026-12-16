import { useState } from 'react';
import { Box, Button, Stack, Typography, IconButton } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive';
import CloseIcon from '@mui/icons-material/Close';
import { notificationsSupported, requestNotificationPermission } from '../lib/reminders.js';
import { subscribeToPush } from '../lib/push.js';
import { shouldOfferReminders, markNotifyPromptSeen } from '../lib/notifyPrompt.js';

/**
 * Offers real reminders once the student has actually studied (Trello #500).
 *
 * The machinery for this already existed and nothing ever asked, because it
 * lived inside a row in Settings. This asks — once, in context, and never
 * again whether they say yes, say no, or ignore it. See lib/notifyPrompt.js
 * for why it is not simply shown on load.
 */
export default function ReminderOffer({ studiedDays = 0, saveSettings }) {
  const theme = useTheme();
  const edge = theme.custom?.edge || theme.palette.divider;
  const [show, setShow] = useState(() => shouldOfferReminders({
    supported: notificationsSupported(),
    permission: typeof Notification !== 'undefined' ? Notification.permission : 'denied',
    studiedDays,
  }));
  const [busy, setBusy] = useState(false);

  if (!show) return null;

  const dismiss = () => { markNotifyPromptSeen(); setShow(false); };

  const accept = async () => {
    setBusy(true);
    try {
      const res = await requestNotificationPermission();
      // Granted or not, this is the only time we ask. A student who blocked it
      // can still turn it on from Settings once they have unblocked the site.
      if (res === 'granted') await subscribeToPush(saveSettings).catch(() => {});
    } finally {
      markNotifyPromptSeen();
      setShow(false);
      setBusy(false);
    }
  };

  return (
    <Box sx={{
      position: 'relative', mb: 2, p: 1.75,
      border: `2px solid ${edge}`, borderRadius: 1.5, bgcolor: 'background.paper',
    }}>
      <IconButton size="small" onClick={dismiss} aria-label="Not now"
        sx={{ position: 'absolute', top: 4, right: 4, color: 'text.secondary' }}>
        <CloseIcon sx={{ fontSize: 16 }} />
      </IconButton>

      <Stack direction="row" spacing={1.5} alignItems="flex-start">
        <NotificationsActiveIcon sx={{ color: 'primary.main', flexShrink: 0, mt: 0.25 }} />
        <Box sx={{ flex: 1, minWidth: 0, pr: 2 }}>
          <Typography sx={{ fontWeight: 700, mb: 0.25 }}>Want a nudge when it is time to revise?</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            One reminder a day, at a time you pick, even with the app closed. You can change the
            time or turn it off whenever you like in Settings.
          </Typography>
          <Stack direction="row" spacing={1}>
            <Button size="small" variant="contained" disabled={busy} onClick={accept}>
              {busy ? 'Just a sec…' : 'Yes, remind me'}
            </Button>
            <Button size="small" onClick={dismiss}>No thanks</Button>
          </Stack>
        </Box>
      </Stack>
    </Box>
  );
}
