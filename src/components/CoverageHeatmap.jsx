import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Card, CardContent, Typography, Stack, Tooltip, ToggleButtonGroup, ToggleButton, alpha } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import dayjs from 'dayjs';
import { useData } from '../contexts/DataContext.jsx';
import { SectionHeader } from './common.jsx';
import { compareUnits, cleanTopicLabel } from '../lib/units.js';

// Recall strength → colour. Never-studied topics are "cold" grey so gaps stand out.
function cellColour(t, theme) {
  if (!t.reps || !t.lastReviewed) return alpha(theme.palette.text.disabled, 0.18);
  const p = t.perfAvg ?? 3; // 1..5
  if (p < 2.5) return theme.palette.error.main;
  if (p < 3.5) return theme.palette.warning.main;
  if (p < 4.3) return '#A8C84B';
  return theme.palette.success.main;
}

function cellState(t) {
  if (!t.reps || !t.lastReviewed) return 'Never studied';
  const stale = dayjs().diff(dayjs(t.lastReviewed), 'day');
  return `Recall ${(t.perfAvg ?? 3).toFixed(1)}/5 · last seen ${stale === 0 ? 'today' : `${stale}d ago`}`;
}

/**
 * Spec-coverage heatmap: per subject, a grid of topics grouped by unit, coloured
 * by recall strength. Grey = never studied, so cold spots are obvious at a glance.
 * Drives the "what haven't I touched?" question. (Roadmap #10.)
 */
export default function CoverageHeatmap() {
  const nav = useNavigate();
  const theme = useTheme();
  const { subjects, topics } = useData();
  const [onlyCold, setOnlyCold] = useState(false);

  const bySubject = useMemo(() => {
    const m = new Map();
    for (const t of topics) {
      if (t.archived) continue;
      if (!m.has(t.subjectId)) m.set(t.subjectId, []);
      m.get(t.subjectId).push(t);
    }
    return m;
  }, [topics]);

  const visibleSubjects = subjects.filter((s) => (bySubject.get(s.id) || []).length);
  if (!visibleSubjects.length) return null;

  const groupByUnit = (list) => {
    const m = new Map();
    for (const t of list) {
      const key = t.unit || '—';
      if (!m.has(key)) m.set(key, []);
      m.get(key).push(t);
    }
    return m;
  };

  return (
    <Card sx={{ mt: 1.5 }}>
      <CardContent>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 0.5 }}>
          <SectionHeader>Spec coverage</SectionHeader>
          <ToggleButtonGroup size="small" exclusive value={onlyCold ? 'cold' : 'all'}
            onChange={(_, v) => { if (v) setOnlyCold(v === 'cold'); }}>
            <ToggleButton value="all" sx={{ py: 0.2, px: 1 }}>All</ToggleButton>
            <ToggleButton value="cold" sx={{ py: 0.2, px: 1 }}>Cold spots</ToggleButton>
          </ToggleButtonGroup>
        </Stack>

        <Stack direction="row" spacing={1.5} sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
          {[
            ['Never studied', alpha(theme.palette.text.disabled, 0.18)],
            ['Weak', theme.palette.error.main],
            ['OK', theme.palette.warning.main],
            ['Strong', theme.palette.success.main],
          ].map(([label, c]) => (
            <Stack key={label} direction="row" spacing={0.5} alignItems="center">
              <Box sx={{ width: 12, height: 12, borderRadius: 0.5, bgcolor: c }} />
              <Typography variant="caption" color="text.secondary">{label}</Typography>
            </Stack>
          ))}
        </Stack>

        <Stack spacing={2}>
          {visibleSubjects.map((s) => {
            let list = bySubject.get(s.id) || [];
            if (onlyCold) list = list.filter((t) => !t.reps || !t.lastReviewed);
            if (!list.length) return null;
            const units = groupByUnit(list);
            const cold = (bySubject.get(s.id) || []).filter((t) => !t.reps || !t.lastReviewed).length;
            const total = (bySubject.get(s.id) || []).length;
            return (
              <Box key={s.id}>
                <Stack direction="row" alignItems="baseline" spacing={1} sx={{ mb: 0.75 }}>
                  <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: s.colour }} />
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>{s.name}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {total - cold}/{total} studied
                  </Typography>
                </Stack>
                {[...units.entries()].sort(([a], [b]) => compareUnits(a, b)).map(([unitName, unitTopics]) => (
                  <Box key={unitName} sx={{ mb: 0.75 }}>
                    {unitName !== '—' && (
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.25 }}>
                        {unitName}
                      </Typography>
                    )}
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                      {unitTopics.map((t) => (
                        <Tooltip key={t.id} arrow title={<><b>{cleanTopicLabel(t.name)}</b><br />{cellState(t)}</>}>
                          {/* A bare coloured square: colour was the only carrier
                              of meaning and the tooltip only fires on hover, so
                              without a label this cell was silent to a screen
                              reader and unreachable by keyboard (Trello #180). */}
                          <Box component="button" type="button"
                            onClick={() => nav(`/topic/${t.id}`)}
                            aria-label={`${cleanTopicLabel(t.name)}, ${cellState(t)}`}
                            sx={{
                              appearance: 'none', p: 0, m: 0, font: 'inherit',
                              width: 20, height: 20, borderRadius: 0.75, cursor: 'pointer',
                              bgcolor: cellColour(t, theme),
                              border: `1px solid ${alpha(theme.palette.text.primary, 0.15)}`,
                              transition: 'transform .1s',
                              '&:hover': { transform: 'scale(1.18)' },
                            }} />
                        </Tooltip>
                      ))}
                    </Box>
                  </Box>
                ))}
              </Box>
            );
          })}
        </Stack>
      </CardContent>
    </Card>
  );
}
