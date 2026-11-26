import { useState } from 'react';
import { Alert, Button, Stack } from '@mui/material';
import { useAuth } from '../contexts/AuthContext.jsx';

/**
 * Nudges email sign-ups to confirm their address.
 *
 * Only for email + password accounts (Google has already verified its own).
 * Confirming proves the address belongs to the pupil, which is also what lets
 * an account ever be trusted with anything beyond its own data: admin checks
 * require a verified email. Dismissible for the session rather than a wall,
 * because school email can take a while to deliver.
 */
export default function VerifyEmailBanner() {
  const { user, resendVerification, reloadUser } = useAuth();
  const [hidden, setHidden] = useState(false);
  const [status, setStatus] = useState(null); // text shown after an action
  const [busy, setBusy] = useState(false);

  const isPasswordAccount = user?.providerData?.some((p) => p.providerId === 'password');
  if (!user || !isPasswordAccount || user.emailVerified || hidden) return null;

  const run = async (fn) => {
    setBusy(true);
    try { await fn(); } catch { setStatus("Couldn't do that just now. Try again in a minute."); }
    finally { setBusy(false); }
  };

  const checkAgain = () => run(async () => {
    const verified = await reloadUser();
    if (!verified) setStatus('Not confirmed yet. Open the link in the email, then try again.');
  });

  const resend = () => run(async () => {
    await resendVerification();
    setStatus('Sent again. Check your spam folder too.');
  });

  return (
    <Alert severity="info" sx={{ mb: 2 }} onClose={() => setHidden(true)}>
      We sent a link to <strong>{user.email}</strong> to confirm it is yours.{' '}
      {status || 'Check your spam folder if it is not there.'}
      <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
        <Button size="small" variant="outlined" disabled={busy} onClick={checkAgain}>I have confirmed it</Button>
        <Button size="small" disabled={busy} onClick={resend}>Resend</Button>
      </Stack>
    </Alert>
  );
}
