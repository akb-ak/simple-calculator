import { useCallback, useEffect, useState } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Button, Chip, Alert,
} from '@mui/material';
import OutlinedFlagIcon from '@mui/icons-material/OutlinedFlag';
import RefreshIcon from '@mui/icons-material/Refresh';
import dayjs from 'dayjs';
import { piGet, piPost } from '../lib/piClient.js';
import { REPORT_REASONS } from '../lib/cardReports.js';
import MathText from './MathText.jsx';

const REASON_LABEL = Object.fromEntries(REPORT_REASONS.map((r) => [r.id, r.label]));
const HIDE_AT = 3; // matches CARD_REPORT_HIDE_AT in pi-daemon/server.py

/**
 * Library cards students have reported (docs/REVISION_PLAN.md, C4), most
 * reported first. Three reports from different students hide a card for
 * everyone; here it's either confirmed (stays hidden for good) or dismissed
 * (visible again, and the count starts over).
 */
export default function CardReportsQueue() {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true); setErr(null);
    try {
      setRows(await piGet('/admin/card-reports'));
    } catch (e) {
      // An older Pi without the route 404s: say so rather than look empty.
      setErr(/404/.test(e?.message || '') ? 'The Pi needs updating before reports can be shown.' : (e?.message || 'Could not load reports.'));
      setRows([]);
    } finally { setBusy(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const resolve = async (r, action) => {
    try {
      await piPost('/admin/card-reports/resolve', { libraryItemId: r.library_item_id, frontKey: r.front_key, action });
      setRows((prev) => prev.filter((x) => !(x.library_item_id === r.library_item_id && x.front_key === r.front_key)));
    } catch (e) {
      setErr(e?.message || 'Could not update the report.');
    }
  };

  const open = (rows || []).filter((r) => !r.confirmed);

  return (
    <Card sx={{ mt: 2 }}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
          <OutlinedFlagIcon fontSize="small" color="warning" />
          <Typography variant="subtitle1" sx={{ flex: 1 }}>
            Reported cards{open.length ? ` (${open.length})` : ''}
          </Typography>
          <Button size="small" startIcon={<RefreshIcon />} onClick={load} disabled={busy}>Refresh</Button>
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
          Library cards students flagged as wrong or broken. {HIDE_AT} reports hide a card for everyone
          until it's reviewed here. Confirm keeps it hidden; dismiss puts it back.
        </Typography>

        {err && <Alert severity="warning" sx={{ mb: 1.5 }}>{err}</Alert>}
        {rows && !open.length && !err && (
          <Typography variant="caption" color="text.secondary">No open reports.</Typography>
        )}

        <Stack spacing={1.25}>
          {open.map((r) => (
            <Box key={`${r.library_item_id}|${r.front_key}`}
              sx={{ p: 1.25, border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 0.75 }}>
                <Chip size="small" color={r.open_reports >= HIDE_AT ? 'error' : 'warning'}
                  label={`${r.open_reports} report${r.open_reports === 1 ? '' : 's'}${r.open_reports >= HIDE_AT ? ', hidden' : ''}`} />
                {String(r.reasons || '').split(',').filter(Boolean).map((reason) => (
                  <Chip key={reason} size="small" variant="outlined" label={REASON_LABEL[reason] || reason} />
                ))}
                <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>
                  {r.last_at ? dayjs(r.last_at).format('D MMM') : ''}
                </Typography>
              </Stack>
              <Typography component="div" variant="body2" sx={{ fontWeight: 600 }}><MathText>{r.front}</MathText></Typography>
              <Typography component="div" variant="body2" color="text.secondary" sx={{ mb: 1 }}><MathText>{r.back}</MathText></Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1, overflowWrap: 'anywhere' }}>
                Deck {r.library_item_id}
              </Typography>
              <Stack direction="row" spacing={1}>
                <Button size="small" variant="contained" color="error" onClick={() => resolve(r, 'confirm')}>
                  Confirm, hide for everyone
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
