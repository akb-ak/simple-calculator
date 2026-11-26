import { useCallback, useEffect, useState } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Button, Alert, ToggleButtonGroup, ToggleButton,
  Table, TableBody, TableCell, TableHead, TableRow,
} from '@mui/material';
import InsightsIcon from '@mui/icons-material/Insights';
import RefreshIcon from '@mui/icons-material/Refresh';
import { piGet } from '../lib/piClient.js';
import { FONT_MONO } from '../theme.js';

function Section({ title, hint, head, rows }) {
  return (
    <Box sx={{ mb: 2.5 }}>
      <Typography variant="subtitle2" sx={{ mb: 0.25 }}>{title}</Typography>
      {hint && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.75 }}>{hint}</Typography>}
      <Box sx={{ overflowX: 'auto' }}>
        <Table size="small">
          <TableHead><TableRow>{head.map((h, i) => (
            <TableCell key={h} align={i ? 'right' : 'left'} sx={{ fontWeight: 700 }}>{h}</TableCell>
          ))}</TableRow></TableHead>
          <TableBody>
            {rows.length ? rows.map((r, i) => (
              // eslint-disable-next-line react/no-array-index-key
              <TableRow key={i}>{r.map((cell, j) => (
                <TableCell key={j} align={j ? 'right' : 'left'}
                  sx={j ? undefined : { fontFamily: FONT_MONO, fontSize: '0.75rem', overflowWrap: 'anywhere' }}>{cell}</TableCell>
              ))}</TableRow>
            )) : (
              <TableRow><TableCell colSpan={head.length} sx={{ color: 'text.secondary' }}>No data yet.</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </Box>
    </Box>
  );
}

/**
 * How the site is actually used (admin only): pages, what gets pressed, how
 * people move between pages, and where visits end. Anonymous by design: every
 * figure is per visit, never per student (see src/lib/analytics.js).
 */
export default function UsageAnalytics() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true); setErr(null);
    try {
      setData(await piGet(`/admin/analytics?days=${days}`));
    } catch (e) {
      setErr(/404/.test(e?.message || '') ? 'The Pi needs updating before usage data can be shown.' : (e?.message || 'Could not load usage data.'));
    } finally { setBusy(false); }
  }, [days]);

  useEffect(() => { load(); }, [load]);

  return (
    <Card sx={{ mt: 2 }}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }} flexWrap="wrap" useFlexGap>
          <InsightsIcon fontSize="small" color="primary" />
          <Typography variant="subtitle1" sx={{ flex: 1 }}>How the site is used</Typography>
          <ToggleButtonGroup size="small" exclusive value={days} onChange={(_, v) => v && setDays(v)}>
            {[7, 30, 90].map((d) => <ToggleButton key={d} value={d}>{d}d</ToggleButton>)}
          </ToggleButtonGroup>
          <Button size="small" startIcon={<RefreshIcon />} onClick={load} disabled={busy}>Refresh</Button>
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
          Anonymous: each visit has a random code, never linked to an account, and students can opt out
          in Settings. Kept for 90 days.
        </Typography>

        {err && <Alert severity="warning" sx={{ mb: 1.5 }}>{err}</Alert>}
        {data && (
          <>
            <Typography variant="body2" sx={{ mb: 2 }}>
              <strong>{data.visits.toLocaleString()}</strong> visits in the last {data.days} days ·
              median <strong>{data.medianPagesPerVisit}</strong> pages per visit
            </Typography>
            <Section title="Pages" hint="Most-opened first. Visits = how many separate visits opened it."
              head={['Page', 'Views', 'Visits']}
              rows={data.pages.map((p) => [p.path, p.views, p.visits])} />
            <Section title="What gets pressed" hint="Buttons, tabs and links, by page."
              head={['Page · control', 'Clicks', 'Visits']}
              rows={data.clicks.map((c) => [`${c.path} · ${c.label}`, c.clicks, c.visits])} />
            <Section title="Common journeys" hint="Three pages in a row. Long, repeated journeys to reach something are what to shorten."
              head={['Journey', 'Visits']}
              rows={data.journeys.map((j) => [j.key, j.n])} />
            <Section title="Page to page" head={['From → to', 'Moves']}
              rows={data.moves.map((m) => [`${m.from_path} → ${m.path}`, m.n])} />
            <Section title="Where visits end" hint="A page many visits end on can be a finish line, or a dead end."
              head={['Last page', 'Visits']}
              rows={data.exits.map((x) => [x.key, x.n])} />
          </>
        )}
      </CardContent>
    </Card>
  );
}
