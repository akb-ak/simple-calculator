import { useEffect, useState } from 'react';
import {
  Card, CardContent, Stack, Typography, TextField, Button, Alert, Chip,
  InputAdornment, CircularProgress,
} from '@mui/material';
import AlternateEmailIcon from '@mui/icons-material/AlternateEmail';
import { useAuth } from '../contexts/AuthContext.jsx';
import {
  claimUsername, isUsernameAvailable, validateUsername,
  renameCooldownRemaining, watchProfile, RENAME_COOLDOWN_DAYS,
} from '../lib/social.js';

const days = (ms) => Math.ceil(ms / (24 * 60 * 60 * 1000));

/**
 * Claim or change a username. Rendered on Crew.
 *
 * Until a username is claimed this is the only thing on the page that works —
 * adding people is by username now, so there is nothing to do without one.
 */
export default function UsernameCard({ onClaimed }) {
  const { user } = useAuth();
  const [profile, setProfile] = useState(null);
  const [draft, setDraft] = useState('');
  const [checking, setChecking] = useState(false);
  const [free, setFree] = useState(null);   // null = unknown, true/false = checked
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  useEffect(() => (user ? watchProfile(user.uid, setProfile) : undefined), [user]);

  const currentHandle = profile?.displayHandle || null;

  // Tell the parent as soon as we know — otherwise a user who already has a
  // username sees the add-friend box hidden until they rename.
  useEffect(() => { if (currentHandle) onClaimed?.(currentHandle); }, [currentHandle]); // eslint-disable-line
  const cooldown = renameCooldownRemaining(profile);
  const problem = draft.trim() ? validateUsername(draft) : null;

  // Debounced availability check so we aren't hitting Firestore per keystroke.
  useEffect(() => {
    const n = draft.trim();
    if (!n || validateUsername(n)) { setFree(null); return undefined; }
    setChecking(true);
    const t = setTimeout(async () => {
      try { setFree(await isUsernameAvailable(n)); } catch { setFree(null); } finally { setChecking(false); }
    }, 400);
    return () => { clearTimeout(t); setChecking(false); };
  }, [draft]);

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const claimed = await claimUsername(user.uid, draft.trim(), profile?.handle);
      setDraft('');
      setMsg({ type: 'success', text: `You are now @${claimed}.` });
      // Success just confirms the save went through; it doesn't need the
      // student to act on it, so clear it itself rather than sitting there
      // until they notice the close icon (Trello #509).
      setTimeout(() => setMsg((m) => (m?.type === 'success' ? null : m)), 2500);
      onClaimed?.(claimed);
    } catch (e) {
      // claimUsername only ever throws a bad-format message (validateUsername)
      // or 'That username is already taken.' itself — anything else is a raw
      // Firestore/network error a student can't act on (same pattern as
      // UploadToCardsDialog.jsx's known-messages allowlist, Trello #247/#179).
      const known = e.message && (validateUsername(draft.trim()) === e.message || e.message === 'That username is already taken.');
      if (!known) console.warn('[username] claimUsername failed:', e?.message);
      setMsg({ type: 'error', text: known ? e.message : 'Could not claim that username, check your connection and try again.' });
    } finally { setBusy(false); }
  };

  const blocked = !!problem || free === false || busy || checking || (!!currentHandle && cooldown > 0);

  return (
    <Card sx={{ mt: 2, ...(currentHandle ? {} : { borderColor: 'primary.main', borderWidth: 2, borderStyle: 'solid' }) }}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
          <AlternateEmailIcon fontSize="small" color="primary" />
          <Typography variant="subtitle2">
            {currentHandle ? 'Your username' : 'Pick a username'}
          </Typography>
          {currentHandle && <Chip size="small" variant="outlined" label={`@${currentHandle}`} />}
        </Stack>

        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
          {currentHandle
            ? `This is how friends find you. You can change it once every ${RENAME_COOLDOWN_DAYS} days, your friends stay with you when you do.`
            : 'Friends add you by username, so pick one before you start. Letters, numbers and underscores.'}
        </Typography>

        {currentHandle && cooldown > 0 ? (
          <Alert severity="info">
            You can change your username again in {days(cooldown)} day{days(cooldown) === 1 ? '' : 's'}.
          </Alert>
        ) : (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField
              fullWidth size="small" value={draft} disabled={busy}
              label={currentHandle ? 'New username' : 'Username'}
              placeholder="e.g. aoife_k"
              onChange={(e) => setDraft(e.target.value.replace(/\s/g, ''))}
              onKeyDown={(e) => e.key === 'Enter' && !blocked && save()}
              inputProps={{ spellCheck: false, maxLength: 20 }}
              error={!!problem || free === false}
              helperText={problem
                || (free === false ? 'Already taken.' : free === true ? 'Available.' : ' ')}
              InputProps={{ startAdornment: <InputAdornment position="start">@</InputAdornment> }}
            />
            <Button variant="contained" onClick={save} disabled={blocked} sx={{ flexShrink: 0, height: 40 }}
              startIcon={checking || busy ? <CircularProgress size={16} color="inherit" /> : null}>
              {currentHandle ? 'Change' : 'Claim'}
            </Button>
          </Stack>
        )}

        {msg && <Alert severity={msg.type} sx={{ mt: 1.5 }} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      </CardContent>
    </Card>
  );
}
