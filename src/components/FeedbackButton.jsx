import { useEffect, useRef, useState } from 'react';
import {
  Box, Button, Dialog, DialogActions, DialogContent, DialogTitle,
  IconButton, TextField, Tooltip, Typography, Alert,
} from '@mui/material';
import FeedbackIcon from '@mui/icons-material/Feedback';
import { piPost } from '../lib/piClient.js';
import { useLocation } from 'react-router-dom';
import { feedbackPromptDue, markFeedbackPromptSeen } from '../lib/feedbackPrompt.js';

function collectDebugInfo(pathname) {
  const pageText = (() => {
    try { return document.body.innerText.slice(0, 8000); } catch { return '(unavailable)'; }
  })();
  const errors = (() => {
    try { return window.__feedbackErrors || []; } catch { return []; }
  })();
  return {
    url: window.location.href,
    pathname,
    userAgent: navigator.userAgent,
    screen: `${screen.width}x${screen.height} (device) / ${window.innerWidth}x${window.innerHeight} (viewport)`,
    timestamp: new Date().toISOString(),
    pageText,
    recentErrors: errors.slice(-20),
  };
}

// Capture JS errors globally so they can be included in feedback.
if (!window.__feedbackErrors) {
  window.__feedbackErrors = [];
  const _origError = console.error.bind(console);
  console.error = (...args) => {
    window.__feedbackErrors.push({ t: Date.now(), msg: args.map(String).join(' ').slice(0, 500) });
    if (window.__feedbackErrors.length > 100) window.__feedbackErrors.shift();
    _origError(...args);
  };
  window.addEventListener('error', (e) => {
    window.__feedbackErrors.push({ t: Date.now(), msg: `${e.message} @ ${e.filename}:${e.lineno}` });
  });
  window.addEventListener('unhandledrejection', (e) => {
    window.__feedbackErrors.push({ t: Date.now(), msg: `Unhandled: ${String(e.reason)}` });
  });
}

/**
 * The form itself, shared by the toolbar button and the weekly prompt so the
 * two can't drift apart. `invited` only changes the copy: when the app opened
 * this uninvited it has to say why it interrupted, and offer a way out that
 * reads like a real option rather than a cancelled action.
 */
function FeedbackDialog({ open, onClose, invited = false }) {
  const [text, setText] = useState('');
  const [phase, setPhase] = useState('idle'); // idle | sending | done | error
  const [errMsg, setErrMsg] = useState('');
  const { pathname } = useLocation();

  const handleClose = () => { onClose(); setText(''); setPhase('idle'); setErrMsg(''); };

  const submit = async () => {
    if (!text.trim()) return;
    setPhase('sending');
    setErrMsg('');
    const debug = collectDebugInfo(pathname);
    // `prompted` lets the inbox tell a volunteered bug report from an answer to
    // the weekly nudge — the two deserve different reading, and different
    // weight when the same suggestion turns up twice.
    const payload = { text: text.trim(), page: pathname, prompted: invited, debug };
    try {
      await piPost('/feedback', payload);
      setPhase('done');
    } catch (e) {
      // The raw exception is whatever the Pi connection actually threw, not
      // something a student can act on — and if the Pi being down is the very
      // thing they're trying to report, this message is all they see.
      console.error('Feedback submit failed:', e);
      setErrMsg('Could not send, check your connection and try again.');
      setPhase('error');
    }
  };

  return (
    <Dialog open={open} onClose={handleClose} fullWidth maxWidth="xs">
      <DialogTitle sx={{ fontWeight: 800 }}>
        {invited ? 'What would make RevizeNAI better?' : 'Share feedback'}
      </DialogTitle>
      <DialogContent>
        {phase === 'done' ? (
          <Alert severity="success" sx={{ mt: 1 }}>Thanks, we&apos;ll take a look!</Alert>
        ) : (
          <Box sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              {invited
                ? 'We ask this about once a week. Anything missing, anything broken, anything that annoys you, it goes straight to the two people who build this.'
                : 'Bug report, feature request, or general thought, anything goes.'}
            </Typography>
            {phase === 'error' && (
              <Alert severity="error" sx={{ mb: 1.5 }}>{errMsg}</Alert>
            )}
            <TextField
              multiline rows={4} fullWidth autoFocus
              placeholder={invited ? 'I wish it could…' : "What's on your mind?"}
              value={text}
              onChange={(e) => setText(e.target.value)}
              disabled={phase === 'sending'}
            />
            <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, display: 'block' }}>
              Page: {pathname}
            </Typography>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose}>
          {phase === 'done' ? 'Close' : invited ? 'Nothing right now' : 'Cancel'}
        </Button>
        {phase !== 'done' && (
          <Button variant="contained" disabled={!text.trim() || phase === 'sending'} onClick={submit}>
            {phase === 'sending' ? 'Sending…' : 'Send'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

export default function FeedbackButton({ sx }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tooltip title="Send feedback">
        <IconButton size="small" aria-label="Send feedback" onClick={() => setOpen(true)} sx={{ ...sx }}>
          <FeedbackIcon sx={{ fontSize: 16 }} />
        </IconButton>
      </Tooltip>
      <FeedbackDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

// Long enough for the app to paint so the dialog opens over the real UI rather
// than a blank shell — a dialog on a blank page reads as a broken load.
const PROMPT_DELAY_MS = 2500;

// Routes where someone is mid-task. Interrupting a timed mock or a run of
// questions to ask for product suggestions is worse than not asking at all, and
// the ask isn't marked seen in that case — it just waits for a calmer arrival.
const BUSY_ROUTES = ['/session', '/mock', '/practice'];

/**
 * The weekly suggestions prompt. Mounted once by the layout on every device —
 * unlike the toolbar button, which is desktop-only — so phone users get asked
 * too. Renders nothing until it fires.
 */
export function WeeklyFeedbackPrompt() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  // Read at fire time, not mount time: the two seconds in between are enough to
  // start a session from HQ.
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  useEffect(() => {
    if (!feedbackPromptDue()) return undefined;
    const t = setTimeout(() => {
      if (BUSY_ROUTES.some((r) => pathRef.current.startsWith(r))) return;
      markFeedbackPromptSeen();
      setOpen(true);
    }, PROMPT_DELAY_MS);
    return () => clearTimeout(t);
  }, []);

  return <FeedbackDialog open={open} onClose={() => setOpen(false)} invited />;
}
