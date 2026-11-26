import { useCallback, useEffect, useState } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Button, Chip, Alert,
} from '@mui/material';
import PersonOffIcon from '@mui/icons-material/PersonOff';
import RefreshIcon from '@mui/icons-material/Refresh';
import { getOpenUserReports, resolveUserReport, REPORT_USER_REASONS } from '../lib/blocks.js';
import { getAllPublicProfiles } from '../lib/social.js';

const REASON_LABEL = Object.fromEntries(REPORT_USER_REASONS.map((r) => [r.id, r.label]));

/**
 * Students reported for their behaviour (not a card's content — that's
 * CardReportsQueue), most recent first. Confirm is a record only: deciding
 * what, if anything, happens to the reported account is a human call this
 * queue doesn't make for you.
 */
export default function UserReportsQueue() {
  const [rows, setRows] = useState(null);
  const [names, setNames] = useState({});
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true); setErr(null);
    try {
      const [reports, profiles] = await Promise.all([getOpenUserReports(), getAllPublicProfiles()]);
      setRows(reports.sort((a, b) => (b.ts?.toMillis?.() || 0) - (a.ts?.toMillis?.() || 0)));
      setNames(Object.fromEntries(profiles.map((p) => [p.uid, p.name || p.displayHandle || p.uid])));
    } catch (e) {
      setErr(e?.message || 'Could not load reports.');
      setRows([]);
    } finally { setBusy(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const resolve = async (r, action) => {
    try {
      await resolveUserReport(r.id, action);
      setRows((prev) => prev.filter((x) => x.id !== r.id));
    } catch (e) {
      setErr(e?.message || 'Could not update the report.');
    }
  };

  return (
    <Card sx={{ mt: 2 }}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
          <PersonOffIcon fontSize="small" color="warning" />
          <Typography variant="subtitle1" sx={{ flex: 1 }}>
            Reported students{rows?.length ? ` (${rows.length})` : ''}
          </Typography>
          <Button size="small" startIcon={<RefreshIcon />} onClick={load} disabled={busy}>Refresh</Button>
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
          Reports students filed about another student's behaviour. Confirm just clears the queue — any action on the
          reported account is a separate, manual step.
        </Typography>

        {err && <Alert severity="warning" sx={{ mb: 1.5 }}>{err}</Alert>}
        {rows && !rows.length && !err && (
          <Typography variant="caption" color="text.secondary">No open reports.</Typography>
        )}

        <Stack spacing={1.25}>
          {(rows || []).map((r) => (
            <Box key={r.id} sx={{ p: 1.25, border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 0.75 }}>
                <Chip size="small" color="warning" label={REASON_LABEL[r.reason] || r.reason} />
              </Stack>
              <Typography variant="body2">
                <Box component="span" sx={{ fontWeight: 600 }}>{names[r.reportedBy] || r.reportedBy}</Box> reported{' '}
                <Box component="span" sx={{ fontWeight: 600 }}>{names[r.reportedUid] || r.reportedUid}</Box>
              </Typography>
              <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                <Button size="small" variant="contained" color="warning" onClick={() => resolve(r, 'confirm')}>
                  Confirm, clear
                </Button>
                <Button size="small" variant="outlined" onClick={() => resolve(r, 'dismiss')}>Dismiss</Button>
              </Stack>
            </Box>
          ))}
        </Stack>
      </CardContent>
    </Card>
  );
}
