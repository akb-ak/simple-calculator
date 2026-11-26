import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Card, CardContent, Typography, Stack, Chip, LinearProgress, Alert, alpha, Button,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import AutoGraphIcon from '@mui/icons-material/AutoGraph';
import { useData } from '../contexts/DataContext.jsx';
import { predictPaper } from '../lib/crystalBall.js';
import { cleanTopicLabel } from '../lib/units.js';
import { EmptyState } from '../components/common.jsx';

const CONFIDENCE_NOTE = {
  high: 'Strong signal, several years of papers to go on.',
  medium: 'Moderate signal, a few papers analysed.',
  low: 'Early signal, import more past papers to sharpen this.',
};

export default function CrystalBall() {
  const nav = useNavigate();
  const theme = useTheme();
  const { subjects, questions, topics } = useData();

  // Subjects that actually have an imported paper bank.
  const withPapers = useMemo(() => {
    const ids = new Set(questions.map((q) => q.subjectId));
    return subjects.filter((s) => ids.has(s.id));
  }, [subjects, questions]);

  const [subjectId, setSubjectId] = useState(withPapers[0]?.id || null);
  const subject = subjects.find((s) => s.id === subjectId) || null;

  const pred = useMemo(
    () => predictPaper({ questions, topics, subjectId }),
    [questions, topics, subjectId]);

  if (!withPapers.length) {
    return (
      <EmptyState icon={<AutoGraphIcon />} title="No past papers yet"
        subtitle="The predictor studies the past papers you've imported to spot which topics are due to come up. Add a few papers to a subject first."
        action={<Button variant="contained" onClick={() => nav('/practice')}>Add a past paper</Button>} />
    );
  }

  const likelihoodColour = (n) => (n >= 66 ? 'error' : n >= 40 ? 'warning' : 'info');

  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
        <AutoGraphIcon color="primary" />
        <Typography variant="h6" sx={{ fontWeight: 800 }}>Crystal Ball</Typography>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Which topics are <b>due to come up</b>, from the pattern of your imported CCEA past papers,
        cross-referenced with where you're weak. A probabilistic guide, not a guarantee.
      </Typography>

      {/* Subject selector */}
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
        {withPapers.map((s) => (
          <Chip key={s.id} label={s.name} onClick={() => setSubjectId(s.id)}
            color={s.id === subjectId ? 'primary' : 'default'}
            variant={s.id === subjectId ? 'filled' : 'outlined'} />
        ))}
      </Stack>

      {/* Coverage line */}
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
        Based on {pred.totalQuestions} question{pred.totalQuestions !== 1 ? 's' : ''}
        {pred.years.length ? ` across ${pred.years[0]}–${pred.years[pred.years.length - 1]}` : ''}
        {' · '}{CONFIDENCE_NOTE[pred.confidence] || ''}
      </Typography>

      {!pred.rows.length ? (
        <Alert severity="info">
          Not enough tagged questions for {subject?.name} yet, import more papers to build a prediction.
        </Alert>
      ) : (
        <Stack spacing={1}>
          {pred.rows.slice(0, 12).map((r, i) => {
            const colour = likelihoodColour(r.likelihood);
            const dueBack = r.gap >= 2;
            return (
              <Card key={r.topic} variant="outlined"
                sx={{ borderLeft: `5px solid ${theme.palette[colour].main}` }}>
                <CardContent sx={{ py: '12px !important' }}>
                  <Stack direction="row" alignItems="center" spacing={1.5}>
                    <Typography sx={{ fontWeight: 800, color: `${colour}.main`, minWidth: 26, textAlign: 'center' }}>
                      {i + 1}
                    </Typography>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 600 }} noWrap>{cleanTopicLabel(r.topic)}</Typography>
                      <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                        Appeared {r.appearances}× {r.years.length ? `(${r.years.join(', ')})` : ''}
                        {r.topType ? ` · usually ${r.topType.replace('_', ' ')}` : ''}
                      </Typography>
                      <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
                        {dueBack && <Chip size="small" color="error" variant="outlined"
                          label={`Not seen since ${r.lastSeen}, due back`} />}
                        {r.weakness != null && r.weakness >= 0.55 && (
                          <Chip size="small" color="warning" variant="outlined" label="You're weak here" />)}
                      </Stack>
                    </Box>
                    <Box sx={{ textAlign: 'right', flexShrink: 0, minWidth: 64 }}>
                      <Typography sx={{ fontWeight: 800, fontSize: '1.25rem', lineHeight: 1, color: `${colour}.main` }}>
                        {r.likelihood}%
                      </Typography>
                      <Typography variant="caption" color="text.secondary">likely</Typography>
                    </Box>
                  </Stack>
                  <LinearProgress variant="determinate" value={r.likelihood} color={colour}
                    sx={{ mt: 1, height: 5, borderRadius: 9, bgcolor: (t) => alpha(t.palette[colour].main, 0.14) }} />
                </CardContent>
              </Card>
            );
          })}
        </Stack>
      )}

      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
        Estimated from historical frequency + how long since each topic last appeared. CCEA examiners
        don't follow a fixed rota, treat this as a steer on what to prioritise, not a syllabus to gamble on.
      </Typography>
    </Box>
  );
}
