import { useState } from 'react';
import { Box, Typography, Stack, Chip, Paper } from '@mui/material';

/**
 * Word-bank gap-fill. Each gap takes one bank word.
 * Works two ways so it's fine on desktop AND touch:
 *   - DRAG a chip onto a gap (HTML5 drag-and-drop)
 *   - TAP a chip to select it, then TAP a gap to drop it in
 * Tap a filled gap to send the word back to the bank.
 */
export default function WordbankQuestion({ question, responses, setResponse, disabled, result }) {
  const [selected, setSelected] = useState(null);
  const bank = question.wordbank || [];
  const wordFor = (label) => bank.find((b) => b.label === label)?.word || label;

  const usedLetters = new Set(question.parts.map((p) => responses[p.part]).filter(Boolean));

  const assign = (part, letter) => {
    if (disabled || !letter) return;
    // If this letter is already in another gap, clear that gap first.
    question.parts.forEach((p) => { if (responses[p.part] === letter) setResponse(p.part, ''); });
    setResponse(part, letter);
    setSelected(null);
  };

  const onGapClick = (part) => {
    if (disabled) return;
    if (responses[part]) setResponse(part, '');     // clear -> back to bank
    else if (selected) assign(part, selected);
  };

  const Gap = ({ part }) => {
    const letter = responses[part];
    const correct = (question.parts.find((p) => p.part === part)?.answer?.raw || '').trim().charAt(0);
    const marked = !!result;
    const ok = marked && letter === correct;
    return (
      <Box component="span"
        onClick={() => onGapClick(part)}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); assign(part, e.dataTransfer.getData('text/plain')); }}
        sx={{
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          minWidth: 96, height: 34, mx: 0.5, px: 1, verticalAlign: 'middle',
          borderRadius: 2, cursor: disabled ? 'default' : 'pointer',
          border: '2px dashed', borderColor: letter ? 'primary.main' : 'grey.400',
          bgcolor: marked ? (ok ? 'success.light' : 'error.light')
            : letter ? 'primary.light' : 'transparent',
          fontWeight: 600,
        }}>
        {letter ? wordFor(letter) : (selected ? 'tap to place' : '____')}
        {marked && !ok && (
          <Typography component="span" variant="caption" sx={{ ml: 0.5 }}>
            (→ {correct} {wordFor(correct)})
          </Typography>
        )}
      </Box>
    );
  };

  return (
    <Stack spacing={2.5}>
      {/* Bank */}
      <Paper variant="outlined" sx={{ p: 1.5, bgcolor: 'action.hover' }}>
        <Typography variant="overline" color="text.secondary">Word bank</Typography>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
          {bank.map((b) => {
            const used = usedLetters.has(b.label);
            return (
              <Chip
                key={b.label}
                label={`${b.label} · ${b.word}`}
                color={selected === b.label ? 'primary' : 'default'}
                variant={used ? 'outlined' : 'filled'}
                draggable={!disabled && !used}
                onDragStart={(e) => e.dataTransfer.setData('text/plain', b.label)}
                onClick={() => !disabled && !used && setSelected(selected === b.label ? null : b.label)}
                sx={{ opacity: used ? 0.35 : 1, cursor: used ? 'default' : 'grab' }}
              />
            );
          })}
        </Stack>
      </Paper>

      {/* Sentences with gaps */}
      <Stack spacing={1.5}>
        {question.parts.map((p) => {
          const segs = (p.stem || '____').split(/\s*_{2,}\s*/);
          return (
            <Typography key={p.part} component="div" sx={{ lineHeight: 2.6 }}>
              <b>({p.part})</b>{' '}
              {segs.map((seg, i) => (
                <span key={i}>
                  {seg}
                  {i < segs.length - 1 && <Gap part={p.part} />}
                </span>
              ))}
            </Typography>
          );
        })}
      </Stack>
    </Stack>
  );
}
