import { useCallback, useEffect, useState } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Button, Chip, Alert,
} from '@mui/material';
import OutlinedFlagIcon from '@mui/icons-material/OutlinedFlag';
import RefreshIcon from '@mui/icons-material/Refresh';
import dayjs from 'dayjs';
import { piGet, piPost } from '../lib/piClient.js';
import { SHARE_REPORT_REASONS } from '../lib/sharedDecks.js';

const REASON_LABEL = Object.fromEntries(SHARE_REPORT_REASONS.map((r) => [r.id, r.label]));
const HIDE_AT = 3; // matches SHARED_DECK_HIDE_AT in pi-daemon/server.py

/**
 * Student-shared decks (plan So5) that other students have reported, most
 * reported first. Three reports from different students hide a shared deck
 * for everyone; here it's either confirmed (stays hidden for good) or
 * dismissed (visible again, and the open-report count starts over).
 */
export default function SharedDeckReportsQueue() {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true); setErr(null);
    try {
      setRows(await piGet('/admin/shared-deck-reports'));
    } catch (e) {
      // An older Pi without the route 404s: say so rather than look empty.
      setErr(/404/.test(e?.message || '') ? 'The Pi needs updating before reports can be shown.' : (e?.message || 'Could not load reports.'));
      setRows([]);
    } finally { setBusy(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const resolve = async (r, action) => {
    try {
      await piPost('/admin/shared-deck-reports/resolve', { sharedDeckId: r.shared_deck_id, action });
      setRows((prev) => prev.filter((x) => x.shared_deck_id !== r.shared_deck_id));
    } catch (e) {
      setErr(e?.message || 'Could not update the report.');
    }
  };

  const open = rows || [];

  return (
    <Card sx={{ mt: 2 }}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
          <OutlinedFlagIcon fontSize="small" color="warning" />
          <Typography variant="subtitle1" sx={{ flex: 1 }}>
            Reported shared decks{open.length ? ` (${open.length})` : ''}
          </Typography>
          <Button size="small" startIcon={<RefreshIcon />} onClick={load} disabled={busy}>Refresh</Button>
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
          Student-shared decks (So5) other students flagged. {HIDE_AT} reports hide a deck for everyone
          until it's reviewed here. Confirm keeps it hidden; dismiss puts it back.
        </Typography>

        {err && <Alert severity="warning" sx={{ mb: 1.5 }}>{err}</Alert>}
        {rows && !open.length && !err && (
          <Typography variant="caption" color="text.secondary">No open reports.</Typography>
        )}

        <Stack spacing={1.25}>
          {open.map((r) => (
            <Box key={r.shared_deck_id}
              sx={{ p: 1.25, border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mb: 0.75 }}>
                <Chip size="small" color={r.open_reports >= HIDE_AT ? 'error' : 'warning'}
                  label={`${r.open_reports} report${r.open_reports === 1 ? '' : 's'}${r.hidden ? ', hidden' : ''}`} />
                {String(r.reasons || '').split(',').filter(Boolean).map((reason) => (
                  <Chip key={reason} size="small" variant="outlined" label={REASON_LABEL[reason] || reason} />
                ))}
                <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>
                  {r.last_at ? dayjs(r.last_at).format('D MMM') : ''}
                </Typography>
              </Stack>
              <Typography component="div" variant="body2" sx={{ fontWeight: 600 }}>
                {r.subject} · {r.topic}
              </Typography>
              <Typography component="div" variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                Shared by {r.owner_name || 'a student'}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1, overflowWrap: 'anywhere' }}>
                Shared deck {r.shared_deck_id}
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
