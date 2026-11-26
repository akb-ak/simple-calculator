import { useEffect, useMemo, useState } from 'react';
import { Box, Card, CardContent, Typography, Stack, Chip, alpha } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import { useData } from '../contexts/DataContext.jsx';
import { computeWeeklyRecap } from '../lib/weeklyRecap.js';

// piClient starts Firebase on import, and this card sits on Stats.jsx, a
// screen every student visits — a static import here would do the same to
// any test that renders Stats without a full Firebase setup (same reasoning
// as reviewLogClient.js's lazy import). Loaded once per mount instead.
function useRecallThisWeek() {
  const [pct, setPct] = useState(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { piGet } = await import('../lib/piClient.js');
        const stats = await piGet('/review-log/stats');
        const { due_n: dueN, due_ok: dueOk } = stats?.last7 || {};
        // The due-card figure, not the all-reviews one: a first sighting says
        // nothing about memory (the endpoint's own doc comment), so a week
        // with only new cards correctly has nothing to report here.
        if (!cancelled && dueN > 0) setPct(Math.round((dueOk / dueN) * 100));
      } catch {
        // No Pi, old Pi without this route, or a network hiccup — recall
        // just doesn't show this week rather than breaking the rest of the card.
      }
    })();
    return () => { cancelled = true; };
  }, []);
  return pct;
}

/**
 * "34 cards secured, 88% recall, Biology up to a predicted B" (plan M6) — a
 * weekly progress line in the terms students actually think about. Shows
 * nothing when there's truly nothing to report, rather than a discouraging
 * "0 cards this week".
 */
export default function WeeklyRecap() {
  const theme = useTheme();
  const { flashcardSessions, subjects, topics, attempts } = useData();
  const recap = useMemo(
    () => computeWeeklyRecap({ flashcardSessions, subjects, topics, attempts }),
    [flashcardSessions, subjects, topics, attempts]);
  const recallPct = useRecallThisWeek();

  const { cardsSecured, topicsAtMastery, headlineSubject } = recap;
  if (!cardsSecured && recallPct == null && !topicsAtMastery && !headlineSubject) return null;

  const parts = [];
  if (cardsSecured > 0) parts.push(`${cardsSecured} card${cardsSecured !== 1 ? 's' : ''} secured`);
  if (recallPct != null) parts.push(`${recallPct}% recall`);
  if (headlineSubject) parts.push(`${headlineSubject.name} up to a predicted ${headlineSubject.grade}`);

  return (
    <Card sx={{ mb: 1.5, bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.12 : 0.06),
      border: `1.5px solid ${alpha(theme.palette.primary.main, 0.22)}` }}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
          <AutoAwesomeIcon color="primary" fontSize="small" />
          <Typography variant="overline" color="text.secondary">This week</Typography>
        </Stack>
        <Typography variant="body1" sx={{ fontWeight: 600 }}>
          {parts.length ? parts.join(', ') : 'Keep going — your recap fills in as you study.'}
        </Typography>
        {topicsAtMastery > 0 && (
          <Box sx={{ mt: 1 }}>
            <Chip size="small" color="success" variant="outlined" icon={<TrendingUpIcon />}
              label={`${topicsAtMastery} topic${topicsAtMastery !== 1 ? 's' : ''} at full mastery`} />
          </Box>
        )}
      </CardContent>
    </Card>
  );
}
