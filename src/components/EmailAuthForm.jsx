import { useState } from 'react';
import {
  Box, Stack, TextField, Button, Alert, Link as MuiLink, InputAdornment, IconButton,
  Typography, CircularProgress,
} from '@mui/material';
import VisibilityIcon from '@mui/icons-material/Visibility';
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff';
import { useAuth } from '../contexts/AuthContext.jsx';
import { authMessage, MIN_PASSWORD } from '../lib/authErrors.js';

const TITLES = { signin: 'Sign in with email', signup: 'Create an account', reset: 'Reset your password' };
const SUBMIT = { signin: 'Sign in', signup: 'Create account', reset: 'Send reset link' };

// Shown whether or not an account exists: saying otherwise would tell anyone
// which emails are registered.
const RESET_SENT =
  "If there's an account for that email, a reset link is on its way. Check your spam folder too, school email sometimes filters it.";

// The ONLY reset error that must stay hidden is "no such account": showing it
// would tell anyone which emails are registered. Everything else is a real
// failure (service off, quota, network, bad address) and must be shown.
// Masking those too is what made a failed send look like a sent one.
const RESET_HIDDEN = new Set(['auth/user-not-found']);

/**
 * Email + password sign-in, sign-up and reset. Every action is a Firebase call
 * (see AuthContext); this component only collects input and explains errors.
 */
export default function EmailAuthForm({ initialMode = 'signin' }) {
  const { emailSignIn, emailSignUp, resetPassword } = useAuth();
  const [mode, setMode] = useState(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const switchTo = (m) => { setMode(m); setError(null); setNotice(null); setPassword(''); };

  const submit = async (e) => {
    e.preventDefault();
    setError(null); setNotice(null);

    if (mode === 'signup' && !name.trim()) { setError("Add your name, it's what your friends see."); return; }
    // Only new passwords are held to the length rule. Sign-in never is, so an
    // older, shorter password still works.
    if (mode === 'signup' && password.length < MIN_PASSWORD) {
      setError(`Use at least ${MIN_PASSWORD} characters for your password.`);
      return;
    }

    setBusy(true);
    try {
      if (mode === 'signin') await emailSignIn(email.trim(), password);
      else if (mode === 'signup') await emailSignUp(name.trim(), email.trim(), password);
      else {
        await resetPassword(email.trim());
        setNotice(RESET_SENT);
      }
    } catch (err) {
      if (mode === 'reset' && RESET_HIDDEN.has(err?.code)) setNotice(RESET_SENT);
      else setError(authMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box component="form" onSubmit={submit} noValidate
      sx={{ border: '2px solid', borderColor: 'divider', borderRadius: 1.5, p: { xs: 2, sm: 2.5 }, bgcolor: 'background.paper' }}>
      <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1.5 }}>{TITLES[mode]}</Typography>
      <Stack spacing={1.5}>
        {mode === 'signup' && (
          <TextField id="auth-name" label="Your name" size="small" autoComplete="name"
            value={name} onChange={(e) => setName(e.target.value)} inputProps={{ maxLength: 60 }} />
        )}

        <TextField id="auth-email" label="Email" type="email" size="small" autoComplete="email"
          value={email} onChange={(e) => setEmail(e.target.value)} />

        {mode !== 'reset' && (
          <TextField id="auth-password" label="Password" size="small"
            type={showPw ? 'text' : 'password'}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            value={password} onChange={(e) => setPassword(e.target.value)}
            helperText={mode === 'signup' ? `At least ${MIN_PASSWORD} characters` : ' '}
            InputProps={{
              endAdornment: (
                <InputAdornment position="end">
                  <IconButton size="small" edge="end" onClick={() => setShowPw((s) => !s)}
                    aria-label={showPw ? 'Hide password' : 'Show password'}>
                    {showPw ? <VisibilityOffIcon fontSize="small" /> : <VisibilityIcon fontSize="small" />}
                  </IconButton>
                </InputAdornment>
              ),
            }} />
        )}

        {error && <Alert severity="error">{error}</Alert>}
        {notice && <Alert severity="success">{notice}</Alert>}

        <Button type="submit" variant="contained" disabled={busy}
          startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}>
          {SUBMIT[mode]}
        </Button>

        <Stack direction="row" justifyContent="space-between" flexWrap="wrap" useFlexGap spacing={1}>
          {mode === 'signin' && (
            <>
              <MuiLink component="button" type="button" variant="body2" onClick={() => switchTo('reset')}>
                Forgot password?
              </MuiLink>
              <MuiLink component="button" type="button" variant="body2" onClick={() => switchTo('signup')}>
                New here? Create an account
              </MuiLink>
            </>
          )}
          {mode === 'signup' && (
            <MuiLink component="button" type="button" variant="body2" onClick={() => switchTo('signin')}>
              Already have an account? Sign in
            </MuiLink>
          )}
          {mode === 'reset' && (
            <MuiLink component="button" type="button" variant="body2" onClick={() => switchTo('signin')}>
              Back to sign in
            </MuiLink>
          )}
        </Stack>
      </Stack>
    </Box>
  );
}
