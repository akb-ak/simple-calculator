import { Box, Typography, Stack, Chip, ToggleButton, ToggleButtonGroup, Card, CardContent } from '@mui/material';

/** Matching: assign a letter from a shared pool to each prompt. */
export default function MatchingQuestion({ question, responses, setResponse, disabled, result }) {
  const labels = question.optionLabels?.length
    ? question.optionLabels
    : [...new Set((question.parts || []).map((p) => (p.answer?.raw || '').trim().charAt(0)))].filter(Boolean).sort();

  return (
    <Stack spacing={2}>
      {question.options?.length > 0 && (
        <Card variant="outlined" sx={{ bgcolor: 'action.hover' }}>
          <CardContent sx={{ py: 1.5 }}>
            <Typography variant="overline" color="text.secondary">Options</Typography>
            <Stack spacing={0.5} sx={{ mt: 0.5 }}>
              {question.options.map((o) => (
                <Typography key={o.label} variant="body2">
                  <b>{o.label}</b> &nbsp;{o.text}
                </Typography>
              ))}
            </Stack>
          </CardContent>
        </Card>
      )}

      {question.parts.map((p) => {
        const chosen = responses[p.part] ?? '';
        const correct = (p.answer?.raw || '').trim().charAt(0);
        const marked = !!result;
        const ok = marked && chosen === correct;
        return (
          <Box key={p.part}>
            <Typography sx={{ mb: 0.5 }}>
              <b>({p.part})</b> {p.stem || `Item ${p.part}`}
            </Typography>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <ToggleButtonGroup
                exclusive size="small" value={chosen} disabled={disabled}
                onChange={(_, v) => v && setResponse(p.part, v)}
              >
                {labels.map((l) => (
                  <ToggleButton key={l} value={l}
                    sx={marked ? {
                      ...(l === correct && { bgcolor: 'success.light !important' }),
                      ...(l === chosen && l !== correct && { bgcolor: 'error.light !important' }),
                    } : undefined}>
                    {l}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
              {marked && (
                <Chip size="small" color={ok ? 'success' : 'error'}
                  label={ok ? 'Correct' : `Answer: ${correct}`} />
              )}
            </Stack>
          </Box>
        );
      })}
    </Stack>
  );
}
