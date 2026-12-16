import { useState } from 'react';
import { useNavigate, Link as RouterLink } from 'react-router-dom';
import {
  Box, Card, CardContent, Typography, Stack, Slider, Switch, FormControlLabel,
  Divider, Button, ToggleButtonGroup, ToggleButton, Chip, Alert,
  Accordion, AccordionSummary, AccordionDetails,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, CircularProgress,
  Tooltip, Link as MuiLink,
} from '@mui/material';
import DeleteForeverIcon from '@mui/icons-material/DeleteForever';
import LightModeIcon from '@mui/icons-material/LightMode';
import DarkModeIcon from '@mui/icons-material/DarkMode';
import SettingsBrightnessIcon from '@mui/icons-material/SettingsBrightness';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import MenuBookIcon from '@mui/icons-material/MenuBook';
import AdminPanelSettingsIcon from '@mui/icons-material/AdminPanelSettings';
import { useData } from '../contexts/DataContext.jsx';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useColorMode } from '../contexts/ColorModeContext.jsx';
import { requestNotificationPermission, notificationsSupported } from '../lib/reminders.js';
import { subscribeToPush, unsubscribeFromPush } from '../lib/push.js';
import { ACCENT_PRESETS } from '../theme.js';
import { getAiConfig, testAI, AI_UNAVAILABLE_MESSAGE } from '../lib/ai.js';
import { isAdmin } from '../lib/library.js';
import { GRANTED, DENIED, setConsent } from '../lib/consent.js';
import { analyticsAllowed } from '../lib/analytics.js';
import { playSfx, setSfxEnabled } from '../lib/sfx.js';
import { buildExport, downloadExport } from '../lib/exportData.js';
import DownloadIcon from '@mui/icons-material/Download';
import SubjectManager from '../components/SubjectManager.jsx';

// Sunday-first to match dayjs's .day() (0=Sunday..6=Saturday), which is the
// convention computeStreak's restDays option expects (M7). Timetable.jsx's
// own DAYS array is Monday-first instead, for the school week it renders.
const REST_DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Read-only status for smart marking. The key is the owner's, set on the Pi
// only (pi-daemon/server.py's _ai_key) — there's deliberately no field for
// end users to enter a key here.
function SmartMarkingSettings() {
  const { configured } = getAiConfig();
  const [status, setStatus] = useState(null);
  const [testing, setTesting] = useState(false);

  const runTest = async () => {
    setTesting(true); setStatus(null);
    try { await testAI(); setStatus({ type: 'success', text: 'Connected, smart marking is working.' }); }
    catch (e) {
      // e.message is a raw provider/network error, not something a student
      // can act on.
      console.warn('[settings] AI connection test failed:', e?.message);
      setStatus({ type: 'error', text: 'Could not connect, check your connection and try again.' });
    }
    finally { setTesting(false); }
  };

  return (
    <Card sx={{ mb: 2 }}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
          <AutoAwesomeIcon fontSize="small" color="primary" />
          <Typography variant="subtitle1" sx={{ flex: 1 }}>Smart marking</Typography>
          <Chip size="small" color={configured ? 'success' : 'default'}
            label={configured ? 'Available' : 'Not configured'} />
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Open-ended answers (e.g. “Say in French how you celebrate your birthday”) and any answer the
          algorithm finds ambiguous are marked by a smart examiner against the mark scheme.
          {configured ? ' Active.' : ` ${AI_UNAVAILABLE_MESSAGE}`}
        </Typography>
        <Stack spacing={1.5}>
          <Box>
            <Button variant="outlined" onClick={runTest} disabled={!configured || testing}>
              {testing ? 'Testing…' : 'Test connection'}
            </Button>
          </Box>
          {status && <Alert severity={status.type}>{status.text}</Alert>}
        </Stack>
      </CardContent>
    </Card>
  );
}

// Take your work with you. Sits directly above the delete card on purpose: the
// moment someone is thinking about deleting everything is exactly when they
// should be offered a copy of it first.
function ExportMyData() {
  const data = useData();
  const { user } = useAuth();
  const [done, setDone] = useState(null);
  const [err, setErr] = useState(null);

  const run = () => {
    setErr(null);
    try {
      setDone(downloadExport(buildExport(data, user)));
    } catch (e) {
      // Raw error here is always a build/download failure, never one meant
      // for a student to read (same known-messages pattern as SpecChecklist.jsx,
      // UsernameCard.jsx, UploadToCardsDialog.jsx).
      console.warn('[settings] export failed:', e?.message);
      setErr('Could not build the export, check your connection and try again.');
    }
  };

  return (
    <Card sx={{ mt: 2 }}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
          <DownloadIcon fontSize="small" color="primary" />
          <Typography variant="subtitle1">Download my data</Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Everything you have made here, subjects, topics, flashcards, notes, past-paper
          attempts, stats and settings, as one plain JSON file you can keep. It opens in any
          text editor, and it is worth having a copy: the app runs on a single small server.
        </Typography>
        <Button variant="outlined" startIcon={<DownloadIcon />} onClick={run}>
          Download everything
        </Button>
        {done && <Alert severity="success" sx={{ mt: 2 }} onClose={() => setDone(null)}>Saved as {done}.</Alert>}
        {err && <Alert severity="error" sx={{ mt: 2 }} onClose={() => setErr(null)}>{err}</Alert>}
      </CardContent>
    </Card>
  );
}

// Danger zone: irreversible full-account data wipe. Requires typing DELETE,
// spells out exactly what goes, then signs the user out (next login re-onboards).
function DeleteAccountData() {
  const { deleteAllUserData } = useData();
  const { logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const close = () => { if (!busy) { setOpen(false); setConfirm(''); setError(null); } };

  const run = async () => {
    setBusy(true); setError(null);
    try {
      await deleteAllUserData();
      await logout(); // tears down the session; app returns to the login screen
    } catch (e) {
      // This is the highest-stakes flow in the app — a raw technical string
      // on a destructive, hard-to-undo action tells a student nothing about
      // whether it's safe to try again (Trello #247, Trello #179's pattern).
      console.warn('[settings] deleteAllUserData failed:', e?.message);
      setError('Something went wrong. Check your connection and try again, or let us know through Feedback if it keeps happening.');
      setBusy(false);
    }
  };

  return (
    <Card sx={{ mt: 2, border: '1px solid', borderColor: 'error.main' }}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
          <DeleteForeverIcon color="error" />
          <Typography variant="subtitle1" color="error">Delete all my data</Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Permanently removes your subjects, topics, revision schedule, flashcards,
          past-paper attempts, notes, stats, streak and friends, everything tied to
          your account. This cannot be undone. You’ll be signed out and start fresh
          (onboarding) next time you log in.
        </Typography>
        <Button color="error" variant="outlined" startIcon={<DeleteForeverIcon />}
          onClick={() => setOpen(true)}>
          Delete all my data
        </Button>
      </CardContent>

      <Dialog open={open} onClose={close} fullWidth maxWidth="xs">
        <DialogTitle color="error">Delete everything?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2 }}>
            This permanently deletes all your data and signs you out. There is no way
            to recover it. Type <strong>DELETE</strong> to confirm.
          </Typography>
          <TextField fullWidth size="small" autoFocus value={confirm}
            onChange={(e) => setConfirm(e.target.value)} placeholder="DELETE" disabled={busy} />
          {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={close} disabled={busy}>Cancel</Button>
          <Button color="error" variant="contained" disabled={confirm !== 'DELETE' || busy}
            startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <DeleteForeverIcon />}
            onClick={run}>
            {busy ? 'Deleting…' : 'Delete everything'}
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
}

// Opt-in daily study reminder via Web Notifications. Toggling on requests
// browser permission; if the user blocks it, the toggle stays off with a hint.
//
// Two mechanisms ride on this one toggle: useStudyReminder (lib/reminders.js)
// fires a local notification while the app happens to be open in a tab, and —
// where the browser supports it — a real push subscription (lib/push.js) lets
// the Pi wake the student's device at their chosen hour even with the app
// fully closed (plan M4). A browser that can't do push (no service worker
// support, or the Pi has no VAPID key configured) silently falls back to the
// local-only behaviour this toggle already had.
function StudyReminderSetting({ settings, saveSettings }) {
  const [hint, setHint] = useState(null);
  const supported = notificationsSupported();

  const onToggle = async (checked) => {
    if (!checked) {
      await unsubscribeFromPush(saveSettings);
      saveSettings({ notifyEnabled: false });
      setHint(null);
      return;
    }
    const res = await requestNotificationPermission();
    if (res === 'granted') {
      saveSettings({ notifyEnabled: true });
      setHint(null);
      // Best effort: a student on a browser/Pi without push support just
      // keeps the local-only reminder they already had.
      await subscribeToPush(saveSettings);
    } else if (res === 'denied') {
      setHint('Notifications are blocked in your browser settings, unblock them for this site, then try again.');
    } else {
      setHint('This browser can’t show notifications.');
    }
  };

  const fmtHour = (h) => `${((h + 11) % 12) + 1}${h < 12 ? 'am' : 'pm'}`;

  return (
    <Box>
      <FormControlLabel
        control={<Switch checked={!!settings.notifyEnabled} disabled={!supported}
          onChange={(e) => onToggle(e.target.checked)} />}
        label="Send a daily reminder if I haven’t studied yet" />
      {settings.notifyEnabled && (
        <Box sx={{ pl: 1.5, pb: 1 }}>
          <Typography variant="body2" color="text.secondary">
            Remind me after <b>{fmtHour(settings.notifyHour ?? 18)}</b>
          </Typography>
          <Slider value={settings.notifyHour ?? 18} min={8} max={22} step={1} marks
            valueLabelDisplay="auto" valueLabelFormat={fmtHour}
            onChange={(_, v) => saveSettings({ notifyHour: v })} sx={{ maxWidth: 320 }} />
        </Box>
      )}
      {hint && <Alert severity="info" sx={{ mb: 1 }}>{hint}</Alert>}
    </Box>
  );
}

export default function Settings() {
  const { settings, saveSettings } = useData();
  const { logout, user } = useAuth();
  const { preference, setPreference, accentColor, setAccentColor } = useColorMode();
  const nav = useNavigate();

  return (
    <Box>
      {/* Subjects — the only place to manage subjects after onboarding */}
      <Accordion disableGutters sx={{ mb: 2, borderRadius: 3, '&:before': { display: 'none' },
        border: '1px solid', borderColor: 'divider' }}>
        <AccordionSummary expandIcon={<ExpandMoreIcon />} sx={{ py: 1 }}>
          <Stack direction="row" alignItems="center" spacing={1}>
            <MenuBookIcon color="primary" />
            <Box>
              <Typography variant="subtitle1">Edit subjects</Typography>
              <Typography variant="caption" color="text.secondary">Add, remove and set exam dates &amp; topics</Typography>
            </Box>
          </Stack>
        </AccordionSummary>
        <AccordionDetails>
          <SubjectManager />
        </AccordionDetails>
      </Accordion>

      <Card sx={{ mb: 2 }}>
        <CardContent>
          <Typography variant="subtitle1" sx={{ mb: 1.5 }}>Appearance</Typography>
          <ToggleButtonGroup exclusive fullWidth value={preference}
            onChange={(_, v) => v && setPreference(v)}>
            <ToggleButton value="light"><LightModeIcon sx={{ mr: 1 }} fontSize="small" /> Light</ToggleButton>
            <ToggleButton value="dark"><DarkModeIcon sx={{ mr: 1 }} fontSize="small" /> Dark</ToggleButton>
            <ToggleButton value="system"><SettingsBrightnessIcon sx={{ mr: 1 }} fontSize="small" /> System</ToggleButton>
          </ToggleButtonGroup>

          <Box sx={{ mt: 2 }}>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
              Accent colour
            </Typography>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {ACCENT_PRESETS.map(({ value, label, swatch }) => (
                <Tooltip key={value} title={label}>
                  <Box
                    onClick={() => setAccentColor(value)}
                    sx={{
                      width: 34, height: 34, borderRadius: 1, bgcolor: swatch,
                      cursor: 'pointer', flexShrink: 0,
                      border: '2px solid',
                      borderColor: accentColor === value ? 'text.primary' : 'transparent',
                      boxShadow: accentColor === value ? '3px 3px 0 0 currentColor' : 'none',
                      transition: 'transform 0.12s, box-shadow 0.12s',
                      '&:hover': { transform: 'translate(-1px,-1px)' },
                    }}
                  />
                </Tooltip>
              ))}
            </Stack>
          </Box>
        </CardContent>
      </Card>

      <SmartMarkingSettings />

      <Card>
        <CardContent>
          <Typography variant="subtitle1" sx={{ mb: 2 }}>Daily revision</Typography>

          <Typography variant="body2">Max topics per day: <b>{settings.maxPerDay}</b></Typography>
          <Slider value={settings.maxPerDay} min={1} max={30} step={1} valueLabelDisplay="auto"
            onChange={(_, v) => saveSettings({ maxPerDay: v })} sx={{ mb: 2 }} />

          <FormControlLabel
            control={<Switch checked={settings.includeWeekends}
              onChange={(e) => saveSettings({ includeWeekends: e.target.checked })} />}
            label="Schedule revision on weekends" />

          <FormControlLabel
            control={<Switch checked={settings.streakReminder ?? true}
              onChange={(e) => saveSettings({ streakReminder: e.target.checked })} />}
            label={`Show "Don't lose your streak!" reminder on the home page`} />

          <Typography variant="body2" sx={{ mt: 2 }}>Rest days</Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
            Pick the days you never study — they protect your streak without counting as a study day.
            The day of an exam you've added is covered automatically, nothing to set up.
          </Typography>
          <ToggleButtonGroup value={settings.restDays || []} fullWidth size="small" sx={{ mb: 2 }}
            onChange={(_, v) => saveSettings({ restDays: v })}>
            {REST_DAY_LABELS.map((label, weekday) => (
              <ToggleButton key={weekday} value={weekday}>{label}</ToggleButton>
            ))}
          </ToggleButtonGroup>

          <FormControlLabel
            control={<Switch checked={settings.soundEffects !== false}
              onChange={(e) => {
                saveSettings({ soundEffects: e.target.checked });
                // Play the confirmation from inside the click, so the browser
                // counts it as a user gesture and actually lets it through.
                if (e.target.checked) { setSfxEnabled(true); playSfx('correct'); }
              }} />}
            label="Sound effects while studying" />

          {/* Anonymous usage analytics (src/lib/analytics.js). OFF until it is
              agreed to (Trello #507) — the per-visit code is storage on the
              device under UK PECR, and most of these users are children. The
              switch has to drive consent as well as the setting, or someone
              who declined the banner could never turn it back on here. */}
          <FormControlLabel
            control={<Switch checked={analyticsAllowed(settings)}
              onChange={(e) => {
                setConsent(e.target.checked ? GRANTED : DENIED);
                saveSettings({ analyticsOptOut: !e.target.checked });
              }} />}
            label="Share anonymous usage data to help improve the app" />
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', ml: 6, mt: -0.5, mb: 1 }}>
            Which pages are opened and which buttons are pressed, linked to a random code for each
            visit, never to your account. Nothing you type is recorded.{' '}
            <MuiLink component={RouterLink} to="/privacy">Privacy notice</MuiLink>
          </Typography>

          <StudyReminderSetting settings={settings} saveSettings={saveSettings} />

          <Divider sx={{ my: 2 }} />

          <Typography variant="body2">Practice questions per subject each day: <b>{settings.questionsPerSession}</b></Typography>
          <Slider value={settings.questionsPerSession} min={3} max={25} step={1} valueLabelDisplay="auto"
            onChange={(_, v) => saveSettings({ questionsPerSession: v })} sx={{ mb: 2 }} />

          <Typography variant="body2">Suggested break between subjects: <b>{settings.breakMinutes} min</b></Typography>
          <Slider value={settings.breakMinutes} min={0} max={30} step={1} valueLabelDisplay="auto"
            onChange={(_, v) => saveSettings({ breakMinutes: v })} sx={{ mb: 2 }} />

          <Divider sx={{ my: 2 }} />

          <Typography variant="body2">Default difficulty for new topics: <b>{settings.defaultDifficulty}</b></Typography>
          <Slider value={settings.defaultDifficulty} min={1} max={5} step={1} marks valueLabelDisplay="auto"
            onChange={(_, v) => saveSettings({ defaultDifficulty: v })} />
        </CardContent>
      </Card>

      {isAdmin(user) && (
        <Card sx={{ mt: 2 }}>
          <CardContent>
            <Stack direction="row" alignItems="center" justifyContent="space-between">
              <Stack direction="row" alignItems="center" spacing={1}>
                <AdminPanelSettingsIcon color="action" />
                <Typography variant="subtitle1">Content admin</Typography>
              </Stack>
              <Button variant="outlined" onClick={() => nav('/admin')}>Open admin</Button>
            </Stack>
          </CardContent>
        </Card>
      )}

      <Card sx={{ mt: 2 }}>
        <CardContent>
          <Typography variant="subtitle1" sx={{ mb: 1 }}>Account</Typography>
          <Stack direction="row" alignItems="center" justifyContent="space-between">
            <Typography variant="body2" color="text.secondary">{user?.email}</Typography>
            <Button color="error" onClick={logout}>Sign out</Button>
          </Stack>
        </CardContent>
      </Card>

      <ExportMyData />
      <DeleteAccountData />

      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2, textAlign: 'center' }}>
        Changes save instantly and sync to all your devices.
      </Typography>
    </Box>
  );
}
