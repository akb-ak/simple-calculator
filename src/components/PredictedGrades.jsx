import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Card, CardContent, Typography, Stack, Tooltip, Chip, alpha } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import TrendingDownIcon from '@mui/icons-material/TrendingDown';
import TrendingFlatIcon from '@mui/icons-material/TrendingFlat';
import { useData } from '../contexts/DataContext.jsx';
import { predictGrades, gradeDial } from '../lib/predict.js';
import { rankByMarks } from '../lib/marksEngine.js';
import { cleanTopicLabel } from '../lib/units.js';
import { SectionHeader } from './common.jsx';

const TREND_ICON = { up: TrendingUpIcon, down: TrendingDownIcon, flat: TrendingFlatIcon };
const TREND_TONE = { up: 'success', down: 'error', flat: 'text' };

// Grade colour: strong → green, mid → amber, weak → red.
function gradeTone(score, theme) {
  if (score >= 70) return theme.palette.success.main;
  if (score >= 50) return theme.palette.warning.main;
  return theme.palette.error.main;
}

/**
 * Predicted-grade dashboard card — clearly labelled as an estimate. (Roadmap #20.)
 */
export default function PredictedGrades() {
  const theme = useTheme();
  const nav = useNavigate();
  const { subjects, topics, attempts } = useData();
  const rows = useMemo(
    () => predictGrades({ subjects, topics, attempts }), [subjects, topics, attempts]);

  // The grade dial (roadmap #21): the predicted grade said where you were
  // tracking and stopped there, which is the unhelpful half of the sentence.
  // This adds the other half — what the next grade needs and which topics get
  // you there — ranked by the Marks Engine so the route is the highest-leverage
  // one, not just the first few alphabetically.
  const dials = useMemo(() => {
    const ranked = rankByMarks({ topics, subjects, attempts });
    const out = {};
    for (const s of subjects) {
      const d = gradeDial({ subject: s, topics, attempts, candidates: ranked });
      if (d) out[s.id] = d;
    }
    return out;
  }, [subjects, topics, attempts]);

  if (!rows.length) return null;

  return (
    <Card sx={{ mt: 1.5 }}>
      <CardContent>
        <SectionHeader>Predicted grades</SectionHeader>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
          A rough estimate from your practice accuracy + topic recall. Not a guarantee, it moves as you revise.
        </Typography>
        <Stack spacing={1}>
          {rows.map((r) => {
            const tone = gradeTone(r.score, theme);
            const TrendIcon = TREND_ICON[r.trend];
            const dial = dials[r.subjectId];
            const trendTone = r.trend === 'flat'
              ? theme.palette.text.disabled
              : theme.palette[TREND_TONE[r.trend]]?.main || theme.palette.text.disabled;
            return (
              <Box key={r.subjectId} sx={{
                px: 1.25, py: 1,
                border: `1.5px solid ${alpha(tone, 0.3)}`, borderRadius: 1.5,
                bgcolor: alpha(tone, 0.05),
              }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                <Box sx={{
                  minWidth: 38, height: 38, px: 0.5, borderRadius: 1, bgcolor: tone,
                  color: '#fff', display: 'grid', placeItems: 'center',
                  fontWeight: 800, fontSize: '1.05rem',
                }}>
                  {r.grade}
                </Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 600 }} noWrap>{r.name}</Typography>
                  <Typography variant="caption" color="text.secondary" noWrap>
                    {r.basis || 'limited data'} · {r.confidence} confidence
                  </Typography>
                </Box>
                <Tooltip title={`Trend: ${r.trend}`}>
                  <TrendIcon sx={{ fontSize: 20, color: trendTone }} />
                </Tooltip>
                </Box>

                {/* The route to the next grade. Only shown when there is a real
                    one — a vague "revise more" under every subject would be
                    noise, and claiming an unreachable grade would be a lie. */}
                {dial?.reachable && (
                  <Box sx={{ mt: 1, pt: 1, borderTop: `1px solid ${alpha(tone, 0.25)}` }}>
                    <Typography variant="caption" sx={{ fontWeight: 700, display: 'block' }}>
                      {dial.target.grade} is {Math.max(1, dial.target.min - r.score)} point
                      {dial.target.min - r.score === 1 ? '' : 's'} away,
                      {' '}{dial.route.length} topic{dial.route.length === 1 ? '' : 's'} covers it:
                    </Typography>
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
                      {dial.route.map((t) => (
                        <Chip key={t.id} size="small" variant="outlined" clickable
                          label={cleanTopicLabel(t.name)}
                          onClick={() => nav(`/topic/${t.id}`)}
                          sx={{ fontSize: '0.68rem', height: 22 }} />
                      ))}
                    </Stack>
                  </Box>
                )}
                {dial && !dial.reachable && dial.target && (
                  <Typography variant="caption" color="text.secondary"
                    sx={{ mt: 1, pt: 1, display: 'block', borderTop: `1px solid ${alpha(tone, 0.25)}` }}>
                    {dial.target.grade} is {dial.pointsNeeded} points away, further than topic
                    revision alone will carry you. Past papers move this number fastest.
                  </Typography>
                )}
              </Box>
            );
          })}
        </Stack>
      </CardContent>
    </Card>
  );
}
