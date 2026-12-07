import { useCallback, useEffect, useState } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Button, Chip, Collapse, Alert, CircularProgress,
} from '@mui/material';
import BugReportIcon from '@mui/icons-material/BugReport';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import RefreshIcon from '@mui/icons-material/Refresh';
import dayjs from 'dayjs';
import { piGet, piDelete } from '../lib/piClient.js';
import { ConfirmDialog } from './common.jsx';
import { FONT_MONO } from '../theme.js';

/**
 * Crash reports from real students, grouped by fault (admin only).
 *
 * The number that matters is `users`, not `hits`: one student in a render loop
 * generates hundreds of reports and looks like a catastrophe, while a fault
 * hitting forty students twice each is the one that actually needs fixing. So
 * the list sorts on people affected and shows both.
 */
export default function ClientErrorLog() {
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const load = useCallback(async () => {
    setBusy(true); setErr(null);
    try {
      const data = await piGet('/client-errors');
      setRows([...data].sort((a, b) => (b.users - a.users) || (b.hits - a.hits)));
    } catch (e) {
      setErr(e?.message || 'Could not load error reports.');
      setRows([]);
    } finally { setBusy(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const clear = async () => {
    try { await piDelete('/client-errors'); await load(); }
    catch (e) { setErr(e?.message || 'Could not clear.'); }
  };

  return (
    <Card sx={{ mt: 2 }}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
          <BugReportIcon fontSize="small" color="error" />
          <Typography variant="subtitle1" sx={{ flex: 1 }}>Crash reports</Typography>
          <Button size="small" startIcon={<RefreshIcon />} onClick={load} disabled={busy}>Refresh</Button>
          {!!rows?.length && (
            <Button size="small" color="error" onClick={() => setConfirmClear(true)}>Clear</Button>
          )}
        </Stack>
        <ConfirmDialog open={confirmClear} title="Clear every stored crash report?"
          body="Do this once a fault is fixed." confirmLabel="Clear"
          onConfirm={clear} onClose={() => setConfirmClear(false)} />

        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
          Grouped by fault and sorted by how many students each one hit, that is the number
          worth acting on, since one student stuck in a render loop can produce hundreds of reports.
        </Typography>

        {err && <Alert severity="warning" sx={{ mb: 1.5 }}>{err}</Alert>}
        {busy && !rows && <CircularProgress size={20} />}
        {rows?.length === 0 && !err && (
          <Typography variant="body2" color="text.secondary">
            Nothing reported. Either it is all working or nobody has hit a fault since the last clear.
          </Typography>
        )}

        <Stack spacing={1}>
          {(rows || []).map((r) => (
            <Box key={r.fingerprint} sx={{
              border: '1px solid', borderColor: 'divider', borderRadius: 1.5, p: 1.25,
            }}>
              <Stack direction="row" alignItems="center" spacing={1}
                sx={{ cursor: 'pointer' }}
                onClick={() => setOpen(open === r.fingerprint ? null : r.fingerprint)}>
                <Chip size="small" color={r.users > 1 ? 'error' : 'default'}
                  label={`${r.users} user${r.users === 1 ? '' : 's'}`} sx={{ fontWeight: 700 }} />
                <Chip size="small" variant="outlined" label={`${r.hits} hit${r.hits === 1 ? '' : 's'}`} />
                {r.trello_card_id
                  ? <Chip size="small" variant="outlined" color="success" label="on Trello" />
                  : <Chip size="small" color="warning" label={r.trello_error ? 'Trello: failed' : 'not on Trello yet'} />}
                <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>
                  {r.sample?.message || r.fingerprint}
                </Typography>
                {open === r.fingerprint ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
              </Stack>

              <Collapse in={open === r.fingerprint}>
                <Stack spacing={0.5} sx={{ mt: 1.25 }}>
                  <Typography variant="caption" color="text.secondary">
                    {r.sample?.route || '?'} · build {r.sample?.build || '?'} ·{' '}
                    {r.sample?.viewport || '?'} · {r.sample?.kind || 'error'}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    first {dayjs(r.first_seen).format('D MMM HH:mm')} ·
                    {' '}last {dayjs(r.last_seen).format('D MMM HH:mm')}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" noWrap title={r.sample?.agent}>
                    {r.sample?.agent || 'unknown browser'}
                  </Typography>
                  {r.trello_error && (
                    <Alert severity="warning" sx={{ py: 0.25 }}>
                      Not reaching Trello: {r.trello_error}
                    </Alert>
                  )}
                  <Box component="pre" sx={{
                    fontFamily: FONT_MONO, fontSize: '0.66rem', whiteSpace: 'pre-wrap',
                    bgcolor: 'action.hover', p: 1, borderRadius: 1, mt: 0.5,
                    maxHeight: 220, overflow: 'auto',
                  }}>
                    {r.sample?.stack || '(no stack)'}
                  </Box>
                </Stack>
              </Collapse>
            </Box>
          ))}
        </Stack>
      </CardContent>
    </Card>
  );
}
