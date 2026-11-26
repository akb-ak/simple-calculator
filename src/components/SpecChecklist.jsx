import { useState } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Button, Checkbox, LinearProgress,
  CircularProgress, Tooltip, alpha,
} from '@mui/material';
import ChecklistRtlIcon from '@mui/icons-material/ChecklistRtl';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import ReplayIcon from '@mui/icons-material/Replay';
import { aiConfigured, generateSpecStatements } from '../lib/ai.js';

/**
 * CCEA spec-statement checklist for a topic (Roadmap #19). Lists the official
 * "students should be able to…" statements this topic is assessed against and
 * lets the student tick off exactly what they've mastered. Mastery is persisted
 * on the topic (`specStatements: [{ text, mastered }]`) via `onUpdate`.
 *
 * CCEA only — statements are grounded in the CCEA specification.
 */
export default function SpecChecklist({ topic, subject, onUpdate }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const statements = topic.specStatements || [];
  const mastered = statements.filter((s) => s.mastered).length;
  const pct = statements.length ? Math.round((100 * mastered) / statements.length) : 0;
  const canGen = aiConfigured();

  const generate = async () => {
    setBusy(true); setErr(null);
    try {
      const list = await generateSpecStatements({
        subject: subject?.course || subject?.name,
        level: subject?.level,
        unit: topic.unit,
        topic: topic.name,
      });
      if (!list.length) throw new Error('No statements returned, try again.');
      // Keep mastered ticks for any statement that survives a regenerate.
      const prior = new Map(statements.map((s) => [s.text.toLowerCase(), s.mastered]));
      await onUpdate(list.map((text) => ({ text, mastered: prior.get(text.toLowerCase()) || false })));
    } catch (e) {
      // Only 'No statements returned, try again.' (thrown above) is meant for
      // a student to read — anything else is a raw AI-call/network error
      // (same known-messages pattern as UsernameCard.jsx, UploadToCardsDialog.jsx).
      const known = e.message === 'No statements returned, try again.';
      if (!known) console.warn('[SpecChecklist] generate failed:', e?.message);
      setErr(known ? e.message : 'Could not generate the checklist, check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const toggle = (idx) =>
    onUpdate(statements.map((s, i) => (i === idx ? { ...s, mastered: !s.mastered } : s)));

  return (
    <Card sx={{ borderLeft: (t) => `4px solid ${t.palette.info.main}` }}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: statements.length ? 1.5 : 0 }}>
          <ChecklistRtlIcon color="info" />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontWeight: 700 }}>Spec checklist</Typography>
            <Typography variant="caption" color="text.secondary">
              {statements.length
                ? `${mastered} / ${statements.length} CCEA spec points mastered`
                : 'Tick off the official CCEA spec statements for this topic'}
            </Typography>
          </Box>
          {statements.length > 0 && (
            <Tooltip title="Regenerate from the CCEA spec">
              <span>
                <Button size="small" startIcon={busy ? <CircularProgress size={14} /> : <ReplayIcon />}
                  disabled={busy || !canGen} onClick={generate}>
                  Redo
                </Button>
              </span>
            </Tooltip>
          )}
        </Stack>

        {statements.length > 0 && (
          <Box sx={{ mb: 1.5 }}>
            <LinearProgress variant="determinate" value={pct}
              sx={{ height: 7, borderRadius: 9, mb: 1.5,
                bgcolor: (t) => alpha(t.palette.info.main, 0.14) }} />
            <Stack spacing={0.25}>
              {statements.map((s, i) => (
                <Stack key={i} direction="row" alignItems="flex-start" spacing={0.5}
                  sx={{ cursor: 'pointer', borderRadius: 1, p: 0.25,
                    '&:hover': { bgcolor: (t) => alpha(t.palette.info.main, 0.06) } }}
                  onClick={() => toggle(i)}>
                  <Checkbox size="small" checked={!!s.mastered} sx={{ p: 0.5, mt: 0.1 }}
                    onClick={(e) => { e.stopPropagation(); toggle(i); }} />
                  <Typography variant="body2"
                    sx={{ lineHeight: 1.5, mt: 0.4,
                      color: s.mastered ? 'text.secondary' : 'text.primary',
                      textDecoration: s.mastered ? 'line-through' : 'none' }}>
                    {s.text}
                  </Typography>
                </Stack>
              ))}
            </Stack>
          </Box>
        )}

        {statements.length === 0 && (
          <Box sx={{ mt: 1.5 }}>
            <Tooltip title={canGen ? '' : 'Set up the AI examiner in Settings first'}>
              <span>
                <Button variant="outlined" color="info"
                  startIcon={busy ? <CircularProgress size={16} /> : <AutoAwesomeIcon />}
                  disabled={busy || !canGen} onClick={generate}>
                  {busy ? 'Reading the spec…' : 'Generate from CCEA spec'}
                </Button>
              </span>
            </Tooltip>
          </Box>
        )}

        {err && (
          <Typography variant="caption" color="error" sx={{ display: 'block', mt: 1 }}>
            {err}
          </Typography>
        )}
      </CardContent>
    </Card>
  );
}
