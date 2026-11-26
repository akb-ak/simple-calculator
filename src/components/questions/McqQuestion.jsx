import { Box, Typography, Stack, Chip, RadioGroup, FormControlLabel, Radio } from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CancelIcon from '@mui/icons-material/Cancel';

/** Recreated tick-box multiple choice. One choice per part. */
export default function McqQuestion({ question, responses, setResponse, disabled, result }) {
  return (
    <Stack spacing={2.5}>
      {question.parts.map((p) => {
        const chosen = responses[p.part] ?? '';
        const correct = (p.answer?.raw || '').trim().charAt(0);
        const partResult = result?.parts?.find((r) => r.part === p.part);
        // Options come from the part; fall back to bare letters when the text
        // wasn't parseable (the snapshot shows the printed options). CCEA MCQs
        // are A–D; extend if the correct answer is a later letter.
        const letters = ['A', 'B', 'C', 'D'];
        if (/^[E-G]$/.test(correct)) {
          for (let c = 'E'.charCodeAt(0); c <= correct.charCodeAt(0); c++) {
            letters.push(String.fromCharCode(c));
          }
        }
        const opts = p.options?.length
          ? p.options
          : letters.map((l) => ({ label: l, text: '' }));

        return (
          <Box key={p.part}>
            <Typography sx={{ mb: 0.5 }}>
              <b>({p.part})</b> {p.stem}
            </Typography>
            <RadioGroup value={chosen} onChange={(e) => setResponse(p.part, e.target.value)}>
              {opts.map((o) => {
                const isCorrect = result && o.label === correct;
                const isWrongPick = result && chosen === o.label && o.label !== correct;
                return (
                  <FormControlLabel
                    key={o.label} value={o.label} disabled={disabled}
                    sx={{
                      m: 0, mb: 0.5, px: 1, borderRadius: 2,
                      bgcolor: isCorrect ? 'success.light' : isWrongPick ? 'error.light' : 'transparent',
                    }}
                    control={<Radio size="small" />}
                    label={
                      <Stack direction="row" spacing={1} alignItems="center">
                        <b>{o.label}</b>
                        <span>{o.text}</span>
                        {isCorrect && <CheckCircleIcon color="success" fontSize="small" />}
                        {isWrongPick && <CancelIcon color="error" fontSize="small" />}
                      </Stack>
                    }
                  />
                );
              })}
            </RadioGroup>
            {partResult && (
              <Typography variant="caption" sx={{ ml: 1 }}>
                Correct answer: <b>{correct}</b>
              </Typography>
            )}
          </Box>
        );
      })}
    </Stack>
  );
}
