import { useRef } from 'react';
import { Box, TextField, Typography, Stack, Chip, Button } from '@mui/material';
import MathText from '../MathText.jsx';
import PhotoAnswerButton from '../PhotoAnswerButton.jsx';

/**
 * Maths "working" question. The student types their final answer (and any
 * working). A symbol palette lets them enter full maths notation — powers,
 * fractions, roots, π, °, ± etc. — and a live preview shows it formatted, so
 * they can always express exactly the answer they achieved. Auto-marked in
 * 'exact' mode (which understands ^ powers and a/b fractions); overridable.
 */
const PALETTE = [
  { label: 'x²', t: '^2' },
  { label: 'x³', t: '^3' },
  { label: 'xⁿ', t: '^' },
  { label: 'a/b', t: '/' },
  { label: '√', t: '√' },
  { label: 'π', t: 'π' },
  { label: '°', t: '°' },
  { label: '±', t: '±' },
  { label: '×', t: '×' },
  { label: '÷', t: '÷' },
  { label: '≤', t: '≤' },
  { label: '≥', t: '≥' },
  { label: '( )', t: '()', caret: 1 },
];

export default function WorkingQuestion({ question, responses, setResponse, disabled, result }) {
  const part = question.parts[0] || { part: '', marks: question.marks };
  const val = responses[part.part] ?? '';
  const partResult = result?.parts?.[0];
  const inputRef = useRef();

  const insert = ({ t, caret }) => {
    const el = inputRef.current;
    const start = el?.selectionStart ?? val.length;
    const end = el?.selectionEnd ?? val.length;
    const next = val.slice(0, start) + t + val.slice(end);
    setResponse(part.part, next);
    const pos = start + (caret ?? t.length);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(pos, pos); });
  };

  return (
    <Stack spacing={1}>
      <Stack direction="row" spacing={1} alignItems="center">
        <Typography variant="body2" color="text.secondary">Your answer</Typography>
        <Chip size="small" variant="outlined" label={`${question.marks} mark${question.marks > 1 ? 's' : ''}`} />
      </Stack>

      {!disabled && (
        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
          {PALETTE.map((p) => (
            <Button key={p.label} size="small" variant="outlined" onClick={() => insert(p)}
              sx={{ minWidth: 40, px: 1, py: 0.25, borderRadius: 2 }}>
              {p.label}
            </Button>
          ))}
        </Stack>
      )}

      <TextField
        inputRef={inputRef}
        fullWidth multiline minRows={2} disabled={disabled}
        placeholder="Type your final answer, use ^ for powers (x^2) and / for fractions (5/8)…"
        value={val} onChange={(e) => setResponse(part.part, e.target.value)}
        onFocus={(e) => e.target.scrollIntoView({ behavior: 'smooth', block: 'end' })}
      />

      {!disabled && (
        <PhotoAnswerButton disabled={disabled} label="Photo of working"
          onText={(text) => {
            const cur = responses[part.part] ?? '';
            setResponse(part.part, cur ? `${cur} ${text}` : text);
          }} />
      )}

      {val.trim() && (
        <Box sx={{ px: 1.5, py: 1, borderRadius: 2, bgcolor: 'action.hover' }}>
          <Typography variant="caption" color="text.secondary">Preview</Typography>
          <MathText sx={{ fontSize: '1.1rem' }}>{val}</MathText>
        </Box>
      )}

      {partResult && (
        <Typography variant="caption"
          color={partResult.awarded === partResult.total ? 'success.main'
            : partResult.awarded > 0 ? 'warning.main' : 'error.main'}>
          {partResult.awarded === partResult.total ? 'Looks correct'
            : 'Check against the mark scheme below and set your mark'}
        </Typography>
      )}
    </Stack>
  );
}
