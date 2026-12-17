import { useEffect, useMemo, useState } from 'react';
import { Box, Card, CardContent, Typography, Stack, LinearProgress, Chip, Grid, alpha } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import LocalFireDepartmentIcon from '@mui/icons-material/LocalFireDepartment';
import InsightsIcon from '@mui/icons-material/Insights';
import { DifficultyFace } from '../components/difficulty.jsx';
import { useData } from '../contexts/DataContext.jsx';
import { computeStats } from '../lib/stats.js';
import { difficultyColour, EmptyState, SectionHeader } from '../components/common.jsx';
import CoverageHeatmap from '../components/CoverageHeatmap.jsx';
import PredictedGrades from '../components/PredictedGrades.jsx';
import WeeklyRecap from '../components/WeeklyRecap.jsx';
import dayjs from 'dayjs';
import { CountUp } from '../components/motion.jsx';

function StatCard({ label, value, icon: Icon, sub, color = 'primary.main' }) {
  const theme = useTheme();
  // Resolve MUI theme tokens like 'warning.main' to hex for alpha()
  const resolvedColor = (() => {
    if (!color.includes('.')) return color;
    const [cat, variant] = color.split('.');
    return theme.palette[cat]?.[variant] || theme.palette.primary.main;
  })();
  return (
    <Card sx={{
      height: '100%',
      bgcolor: alpha(resolvedColor, theme.palette.mode === 'dark' ? 0.1 : 0.07),
      border: `1.5px solid ${alpha(resolvedColor, 0.22)}`,
    }}>
      <CardContent>
        <Typography variant="overline" color="text.secondary">{label}</Typography>
        <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 0.25 }}>
          <Typography variant="h4" sx={{ color, fontWeight: 800, lineHeight: 1.2 }}>
            {typeof value === 'number' ? <CountUp value={value} /> : value}
          </Typography>
          {Icon && <Icon sx={{ color, fontSize: 26 }} />}
        </Stack>
        {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
      </CardContent>
    </Card>
  );
}

export default function Stats() {
  // `streak` comes straight from context rather than computeStats recomputing
  // its own: the canonical one (DataContext's streakInfo) folds in flashcard
  // study days, so a student who studies mostly by flashcard burst saw the
  // header streak stay lit while this page's own count, built only from
  // topic reviews and paper attempts, could read 0 for the same day (Trello
  // #227/#229).
  const { reviews, topics, subjects, attempts, sessions, streak } = useData();
  const s = useMemo(() => computeStats(reviews, topics, subjects, attempts), [reviews, topics, subjects, attempts]);

  const practice = useMemo(() => {
    const total = attempts.reduce((a, x) => a + (x.total || 0), 0);
    const awarded = attempts.reduce((a, x) => a + (x.awarded || 0), 0);
    const minutes = attempts.reduce((a, x) => a + (x.minutes || 0), 0);
    const rated = sessions.filter((x) => x.difficulty);
    const avgDiff = rated.length ? rated.reduce((a, x) => a + x.difficulty, 0) / rated.length : 0;
    return { n: attempts.length, awarded, total, minutes,
      pct: total ? Math.round((awarded / total) * 100) : 0,
      papers: sessions.length, avgDiff };
  }, [attempts, sessions]);

  // Calibration (plan L3): "you were sure and wrong on N cards" is the one
  // number that counters the illusion of knowing, but it only exists once
  // the student has actually rated some cards "sure" — most haven't, since
  // the rating is optional, so this quietly stays null for them.
  const [calibration, setCalibration] = useState(null);
  useEffect(() => {
    let alive = true;
    import('../lib/piClient.js').then(({ piGet }) => piGet('/review-log/stats'))
      .then((r) => { if (alive) setCalibration(r?.calibration7 || null); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  if (reviews.length === 0 && attempts.length === 0) {
    return <EmptyState icon={<InsightsIcon />} title="No stats yet"
      subtitle="Revise on the Today screen or answer questions in Practice, and your progress appears here." />;
  }

  const fmtTime = (m) => { const h = Math.floor(m / 60); const r = Math.round(m % 60); return h ? `${h}h ${r}m` : `${r}m`; };

  // Unified totals across revision (topic reviews) AND exam practice.
  const totalItems = s.totalReviews + practice.n;
  const totalMinutes = s.totalMinutes + practice.minutes;
  const combinedAcc = totalItems
    ? Math.round((s.accuracyPct * s.totalReviews + practice.pct * practice.n) / totalItems)
    : 0;
  const maxBar = Math.max(1, ...s.last14.map((d) => d.minutes));

  return (
    <Box>
      <Typography variant="h4" sx={{ fontWeight: 800, mb: 0.5, fontSize: { xs: '1.75rem', sm: '2.125rem' } }}>Stats</Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        Where your time actually went, and which topics are still weak.
      </Typography>
      <WeeklyRecap />
      <Grid container spacing={1.5}>
        <Grid item xs={6} sm={3}>
          <StatCard label="Streak" value={streak} icon={LocalFireDepartmentIcon}
            sub={streak === 1 ? 'day' : 'days'} color="warning.main" />
        </Grid>
        <Grid item xs={6} sm={3}>
          <StatCard label="Studied" value={totalItems}
            sub={`${s.totalReviews} reviews · ${practice.n} questions`} />
        </Grid>
        <Grid item xs={6} sm={3}>
          <StatCard label="Accuracy" value={`${combinedAcc}%`} sub="topics + papers" color="success.main" />
        </Grid>
        <Grid item xs={6} sm={3}>
          <StatCard label="Time studied" value={fmtTime(totalMinutes)} sub="revision + practice" />
        </Grid>
      </Grid>

      {/* Split of the combined totals so the detail isn't lost */}
      {(s.totalReviews > 0 || practice.n > 0) && (
        <Card sx={{ mt: 1.5 }}>
          <CardContent>
            <SectionHeader>Breakdown</SectionHeader>
            <Grid container spacing={1.5}>
              <Grid item xs={6}>
                <Typography variant="overline" color="text.secondary">Topic revision</Typography>
                <Typography variant="body2">{s.totalReviews} reviews · {fmtTime(s.totalMinutes)}</Typography>
                <Typography variant="body2" color="text.secondary">avg recall {s.avgRating.toFixed(1)}/5</Typography>
              </Grid>
              <Grid item xs={6}>
                <Typography variant="overline" color="text.secondary">Exam practice</Typography>
                <Typography variant="body2">{practice.n} questions · {fmtTime(practice.minutes)}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {practice.pct}% ({practice.awarded}/{practice.total})
                  {practice.papers ? ` · ${practice.papers} session${practice.papers !== 1 ? 's' : ''}` : ''}
                  {practice.avgDiff ? <> · difficulty {practice.avgDiff.toFixed(1)}/5 <DifficultyFace v={practice.avgDiff} /></> : ''}
                </Typography>
              </Grid>
            </Grid>
          </CardContent>
        </Card>
      )}

      {/* 14-day activity */}
      <Card sx={{ mt: 1.5 }}>
        <CardContent>
          <SectionHeader>Activity, last 14 days</SectionHeader>
          <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: 0.75, height: 110 }}>
            {s.last14.map((d) => {
              const isToday = d.date === dayjs().format('YYYY-MM-DD');
              return (
                <Box key={d.date} sx={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.5 }}>
                  <Box title={d.minutes ? `${d.minutes} min` : 'No activity'} sx={{
                    width: '100%', borderRadius: 0,
                    height: `${(d.minutes / maxBar) * 88}px`, minHeight: d.minutes ? 5 : 2,
                    bgcolor: d.minutes ? 'primary.main' : alpha('#808080', 0.15),
                    transition: 'height 0.3s ease',
                  }} />
                  <Typography variant="caption" sx={{
                    fontSize: '0.62rem', lineHeight: 1, fontWeight: isToday ? 800 : 400,
                    color: isToday ? 'primary.main' : 'text.secondary',
                  }}>
                    {dayjs(d.date).format(isToday ? '[today]' : 'D')}
                  </Typography>
                </Box>
              );
            })}
          </Box>
        </CardContent>
      </Card>

      {/* Calibration (plan L3) */}
      {calibration && calibration.sureN > 0 && (
        <Card sx={{ mt: 1.5 }}>
          <CardContent>
            <SectionHeader>Calibration, last 7 days</SectionHeader>
            <Typography variant="body2">
              You were sure and wrong on {calibration.sureWrong} card{calibration.sureWrong === 1 ? '' : 's'} out
              of {calibration.sureN} you rated &quot;sure&quot;.{calibration.sureWrong > 0
                ? ' Worth a second look — a confident miss, once corrected, tends to stick.'
                : ''}
            </Typography>
          </CardContent>
        </Card>
      )}

      {/* Predicted grades */}
      <PredictedGrades />

      {/* Spec coverage heatmap */}
      <CoverageHeatmap />

      {/* Weakest subjects */}
      <Card sx={{ mt: 1.5 }}>
        <CardContent>
          <SectionHeader>Subjects, weakest first</SectionHeader>
          <Stack spacing={1.5}>
            {s.subjectStats.map((sub) => (
              <Box key={sub.subjectId}>
                <Stack direction="row" spacing={1} justifyContent="space-between">
                  <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>{sub.name}</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
                    {sub.avg.toFixed(1)}/5 · {sub.reviews} reviews
                  </Typography>
                </Stack>
                <LinearProgress variant="determinate" value={((sub.avg - 1) / 4) * 100}
                  sx={{ height: 8, borderRadius: 9, mt: 0.5,
                    '& .MuiLinearProgress-bar': { bgcolor: sub.avg < 3 ? 'error.main' : sub.avg < 4 ? 'warning.main' : 'success.main' } }} />
              </Box>
            ))}
          </Stack>
        </CardContent>
      </Card>

      {/* Weakest topics */}
      {s.weakestTopics.length > 0 && (
        <Card sx={{ mt: 1.5 }}>
          <CardContent>
            <SectionHeader>
              Topics needing work
            </SectionHeader>
            <Stack spacing={1}>
              {s.weakestTopics.map((t) => (
                <Stack key={t.id} direction="row" alignItems="center" spacing={1}>
                  <Chip size="small" label={t.perfAvg.toFixed(1)}
                    sx={{ bgcolor: difficultyColour(6 - Math.round(t.perfAvg)), color: '#fff', minWidth: 44 }} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" noWrap>{t.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{t.subject}</Typography>
                  </Box>
                </Stack>
              ))}
            </Stack>
          </CardContent>
        </Card>
      )}
    </Box>
  );
}
