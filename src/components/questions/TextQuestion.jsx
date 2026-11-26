import { useRef } from 'react';
import { Box, TextField, Typography, Stack, Chip } from '@mui/material';
import MathText from '../MathText.jsx';
import AccentKeyboard, { languageFromSubject, isScienceSubject, ScientificKeyboard } from '../AccentKeyboard.jsx';
import PhotoAnswerButton from '../PhotoAnswerButton.jsx';

const LANG_CODE = { french: 'fr', spanish: 'es', german: 'de', irish: 'ga' };

/**
 * Renders translation / gap-fill / short-answer parts.
 *  - gapfill: the FIRST blank (____) becomes the input; any further blanks in the
 *    same sentence render as static underscores (so two boxes never mirror).
 *  - translation/short_answer: source/question shown, answer typed below.
 * For language subjects an accent keyboard sits directly ABOVE each input and
 * inserts à/é/ñ/ü… (with a Shift toggle for uppercase) into that box. Native
 * browser spellcheck is disabled on those inputs so foreign words aren't
 * underlined in red.
 */
export default function TextQuestion({ question, responses, setResponse, disabled, result, subjectName }) {
  const isInline = question.type === 'gapfill';
  const language = languageFromSubject(subjectName);
  const isScience = isScienceSubject(subjectName);
  const inputs = useRef({}); // part -> input element

  // Spellcheck-suppressing props applied to every answer box for a language subject.
  const langInputProps = language
    ? { spellCheck: false, autoCorrect: 'off', autoCapitalize: 'off', lang: LANG_CODE[language] || undefined }
    : { spellCheck: false };

  const insertAccent = (part) => (ch) => {
    const el = inputs.current[part];
    if (!el || disabled) return;
    const cur = responses[part] ?? '';
    const start = el.selectionStart ?? cur.length;
    const end = el.selectionEnd ?? cur.length;
    setResponse(part, cur.slice(0, start) + ch + cur.slice(end));
    requestAnimationFrame(() => { el.focus(); const p = start + ch.length; el.setSelectionRange(p, p); });
  };

  const Blank = () => (
    <Box component="span" sx={{ display: 'inline-block', borderBottom: '1px solid', width: 56, mx: 0.5 }} />
  );

  return (
    <Stack spacing={2.5}>
      {question.parts.map((p) => {
        const val = responses[p.part] ?? '';
        const partResult = result?.parts?.find((r) => r.part === p.part);
        const clean = (p.stem || '').replace(/\s*_{2,}\s*/g, ' ____ ').trim();
        const segs = clean.split('____');

        return (
          <Box key={p.part}>
            <Stack direction="row" spacing={1} alignItems="baseline" sx={{ mb: 0.5 }}>
              {p.part && <Typography variant="body2" color="text.secondary">({p.part})</Typography>}
              <Chip size="small" variant="outlined" label={`${p.marks} mark${p.marks > 1 ? 's' : ''}`} />
            </Stack>

            {/* Per-input accent keyboard (language subjects only). */}
            {language && !disabled && (
              <Box sx={{ mb: 0.75 }}>
                <AccentKeyboard language={language} onInsert={insertAccent(p.part)} />
              </Box>
            )}

            {/* Scientific keyboard — subscripts, superscripts, and symbols for science subjects. */}
            {isScience && !language && !disabled && (
              <Box sx={{ mb: 0.75 }}>
                <ScientificKeyboard onInsert={insertAccent(p.part)} />
              </Box>
            )}

            {isInline && segs.length > 1 ? (
              <Typography component="div" sx={{ lineHeight: 2.6 }}>
                {segs.map((seg, idx) => (
                  <span key={idx}>
                    {seg}
                    {idx < segs.length - 1 && (idx === 0 ? (
                      <TextField variant="standard" size="small" disabled={disabled}
                        value={val}
                        inputRef={(el) => { if (el) inputs.current[p.part] = el; }}
                        inputProps={langInputProps}
                        onChange={(e) => setResponse(p.part, e.target.value)}
                        onFocus={(e) => e.target.scrollIntoView({ behavior: 'smooth', block: 'end' })}
                        sx={{ mx: 0.5, minWidth: 150, verticalAlign: 'middle' }} />
                    ) : <Blank />)}
                  </span>
                ))}
              </Typography>
            ) : (
              <>
                {question.type === 'translation' && !question.imageIsFull && (
                  <Typography sx={{ fontStyle: 'italic', mb: 1 }}>{clean.replace(/_+/g, '').trim()}</Typography>
                )}
                {question.type === 'short_answer' && !question.imageIsFull && clean.replace(/_+/g, '').trim() && (
                  isScience
                    ? <MathText sx={{ mb: 1, display: 'block' }}>{clean.replace(/_+/g, '').trim()}</MathText>
                    : <Typography sx={{ mb: 1 }}>{clean.replace(/_+/g, '').trim()}</Typography>
                )}
                <TextField
                  fullWidth multiline
                  minRows={p.marks >= 10 ? 8 : p.marks >= 4 ? 4 : 2}
                  placeholder="Type your answer…" disabled={disabled}
                  value={val}
                  inputRef={(el) => { if (el) inputs.current[p.part] = el; }}
                  inputProps={langInputProps}
                  onChange={(e) => setResponse(p.part, e.target.value)}
                  onFocus={(e) => e.target.scrollIntoView({ behavior: 'smooth', block: 'end' })}
                />
              </>
            )}

            {!disabled && (
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
                <PhotoAnswerButton disabled={disabled} label="Photo of answer"
                  onText={(text) => {
                    const cur = responses[p.part] ?? '';
                    setResponse(p.part, cur ? `${cur} ${text}` : text);
                  }} />
              </Stack>
            )}

            {partResult && (
              <Typography variant="caption"
                color={partResult.awarded === partResult.total ? 'success.main'
                  : partResult.awarded > 0 ? 'warning.main' : 'error.main'}
                sx={{ display: 'block', mt: 0.5 }}>
                {partResult.awarded}/{partResult.total} ·
                accepts: {partResult.perPoint.map((pp) => pp.accept.join(' / ')).join('  |  ')}
              </Typography>
            )}
          </Box>
        );
      })}
    </Stack>
  );
}
