import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Button, Chip, Divider, IconButton,
  Collapse, Alert, alpha, LinearProgress,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CancelIcon from '@mui/icons-material/Cancel';
import RemoveCircleIcon from '@mui/icons-material/RemoveCircle';
import CircularProgress from '@mui/material/CircularProgress';
import { markQuestion } from '../../lib/marking.js';
import { markWithAI, aiConfigured } from '../../lib/ai.js';
import { sparkBurst, confettiScore } from '../../lib/confetti.js';
import TextQuestion from './TextQuestion.jsx';
import McqQuestion from './McqQuestion.jsx';
import MatchingQuestion from './MatchingQuestion.jsx';
import WordbankQuestion from './WordbankQuestion.jsx';
import WorkingQuestion from './WorkingQuestion.jsx';
import MathText from '../MathText.jsx';
import ContextText from '../ContextText.jsx';
import { isScienceSubject } from '../AccentKeyboard.jsx';

const RENDERERS = {
  translation: TextQuestion,
  gapfill: TextQuestion,
  short_answer: TextQuestion,
  mcq: McqQuestion,
  matching: MatchingQuestion,
  wordbank: WordbankQuestion,
  working: WorkingQuestion,
};

// Per-part result row: shows awarded/total, colour, and AI explanation
function PartFeedbackRow({ part, questionPart }) {
  const theme = useTheme();
  const awarded = part.awarded ?? 0;
  const max = part.marks ?? questionPart?.marks ?? 1;
  const full = awarded >= max;
  const zero = awarded === 0;
  const color = full ? 'success' : zero ? 'error' : 'warning';
  const Icon = full ? CheckCircleIcon : zero ? CancelIcon : RemoveCircleIcon;
  const bgColor = full
    ? alpha(theme.palette.success.main, 0.07)
    : zero
    ? alpha(theme.palette.error.main, 0.07)
    : alpha(theme.palette.warning.main, 0.07);

  const credited = part.credited || [];
  const missed = part.missed || [];
  if (!part.explanation && !credited.length && !missed.length) return null;

  return (
    <Box sx={{
      display: 'flex', gap: 1.5, p: 1.5, borderRadius: 2,
      bgcolor: bgColor,
      border: `1px solid ${alpha(theme.palette[color].main, 0.18)}`,
    }}>
      <Icon color={color} sx={{ fontSize: 20, mt: 0.15, flexShrink: 0 }} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
          <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5 }}>
            Part ({part.part})
          </Typography>
          <Chip size="small" label={`${awarded} / ${max}`} color={color} variant="outlined"
            sx={{ height: 18, fontSize: '0.7rem', fontWeight: 700 }} />
        </Stack>
        {part.explanation && (
          <Typography variant="body2" sx={{ lineHeight: 1.55 }}>
            {part.explanation}
          </Typography>
        )}
        {/* Point-by-point mark-scheme grounding (#9): exactly which MS points
            were credited vs lost. */}
        {(credited.length > 0 || missed.length > 0) && (
          <Stack spacing={0.4} sx={{ mt: 0.75 }}>
            {credited.map((c, i) => (
              <Stack key={`c${i}`} direction="row" spacing={0.75} alignItems="flex-start">
                <CheckCircleIcon sx={{ fontSize: 15, mt: 0.2, color: 'success.main', flexShrink: 0 }} />
                <Typography variant="caption" sx={{ lineHeight: 1.4 }}>{c}</Typography>
              </Stack>
            ))}
            {missed.map((c, i) => (
              <Stack key={`m${i}`} direction="row" spacing={0.75} alignItems="flex-start">
                <CancelIcon sx={{ fontSize: 15, mt: 0.2, color: 'error.main', flexShrink: 0 }} />
                <Typography variant="caption" color="text.secondary"
                  sx={{ lineHeight: 1.4, textDecoration: 'none' }}>{c}</Typography>
              </Stack>
            ))}
          </Stack>
        )}
      </Box>
    </Box>
  );
}

// Objective question types are checked by exact letter/option compare (instant,
// unambiguous). Everything else is written work, marked by the AI examiner.
const OBJECTIVE = new Set(['mcq', 'matching', 'wordbank']);

export default function QuestionRunner({ question, index, count, subjectName, onComplete, nextLabel }) {
  const [responses, setResponses] = useState({});
  const [result, setResult] = useState(null);
  const [aiParts, setAiParts] = useState(null); // per-part explanations from AI
  const [override, setOverride] = useState(0);
  const [showScheme, setShowScheme] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [note, setNote] = useState(null);
  const resultRef = useRef(null);

  useEffect(() => {
    setResponses({}); setResult(null); setAiParts(null);
    setOverride(0); setShowScheme(false); setNote(null);
  }, [question.id]);

  useEffect(() => {
    if (result && resultRef.current) {
      resultRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [result]);

  const Renderer = RENDERERS[question.type] || TextQuestion;
  const isMaths = question.type === 'working';
  const isScience = isScienceSubject(subjectName || '');
  const isObjective = OBJECTIVE.has(question.type);
  const isAI = !isObjective; // all written answers go to the AI examiner
  const setResponse = (part, val) => setResponses((r) => ({ ...r, [part]: val }));

  const total = useMemo(
    () => question.parts.reduce((s, p) => s + (p.marks || 1), 0), [question]);

  const finishWith = (r, ai, noteText, parts = null) => {
    setResult({ ...r, ai: !!ai });
    setOverride(r.awarded);
    setShowScheme(true);
    setNote(noteText || null);
    if (parts) setAiParts(parts);
    const pct = r.awarded / Math.max(1, total);
    if (pct >= 1) confettiScore(1);
    else if (r.awarded > 0) sparkBurst();
  };

  const check = async () => {
    // Science subjects require exact key-term presence rather than fuzzy matching —
    // biological/chemical terminology must be spelled correctly to earn a mark.
    const detMode = isScience ? 'presence' : 'fuzzy';
    const det = markQuestion(question, responses, detMode);

    // Objective (MCQ / matching / word-bank): instant exact letter compare.
    if (isObjective) { finishWith(det, false, null); return; }

    // Written work → AI examiner.
    if (!aiConfigured()) {
      finishWith(det, false, 'The examiner isn\'t set up, read the mark scheme and set your own mark.');
      return;
    }
    setAiBusy(true); setNote(null);
    try {
      const r = await markWithAI({ subject: subjectName, level: question.level, question, responses });
      const aiByPart = Object.fromEntries(r.parts.map((p) => [p.part, p]));
      const mergedParts = det.parts.map((dp) =>
        dp.part in aiByPart ? { ...dp, awarded: aiByPart[dp.part].awarded } : dp
      );
      const awarded = mergedParts.reduce((s, p) => s + (p.awarded || 0), 0);
      finishWith({ ...det, parts: mergedParts, awarded }, true, r.feedback || null, r.parts);
    } catch (e) {
      // The raw error (a provider timeout, a 429, a network blip) isn't
      // something a student can act on (Trello #247, Trello #179's pattern).
      console.warn('[question] markWithAI failed:', e?.message);
      finishWith(det, false, 'Examiner unavailable right now. Read the mark scheme and set your own mark.');
    } finally { setAiBusy(false); }
  };

  const adjust = (d) => setOverride((v) => Math.max(0, Math.min(total, v + d)));

  const pct = Math.round(((index) / Math.max(1, count)) * 100);

  return (
    <>
    <Card>
      <CardContent>
        {/* Progress bar */}
        <LinearProgress variant="determinate" value={pct}
          sx={{ mb: 1.5, borderRadius: 9, height: 5,
            bgcolor: (t) => alpha(t.palette.primary.main, 0.12) }} />

        {/* Header */}
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
          <Typography variant="caption" color="text.secondary">
            Question {index + 1} of {count} · <b>{question.paperLabel || question.title}</b>
          </Typography>
          <Chip size="small" label={`${total} mark${total > 1 ? 's' : ''}`}
            sx={{ fontWeight: 700 }} />
        </Stack>

        {question.title && (
          <Typography variant="h6" sx={{ mb: 1, fontWeight: 700, lineHeight: 1.3 }}>
            Q{question.n}. {question.title}
          </Typography>
        )}

        {question.imageUrl && (
          <Box sx={{ mb: 2, borderRadius: 2, overflow: 'hidden',
            border: '1px solid', borderColor: 'divider',
            // Full-question snapshots get a scrollable window so the answer box
            // stays reachable without scrolling the whole page.
            ...(question.imageIsFull && { maxHeight: '52vh', overflowY: 'auto' }),
            bgcolor: question.imageIsFull ? '#fff' : 'background.paper',
            boxShadow: (t) => `0 2px 8px ${alpha(t.palette.common.black, 0.08)}`,
          }}>
            <img
              src={question.imageUrl}
              alt={question.imageIsFull
                ? `Question ${question.n} as printed in the paper`
                : `Diagram for question ${question.n}`}
              style={question.imageIsFull
                ? { width: '100%', display: 'block' }
                : { width: '100%', display: 'block', maxHeight: 520, objectFit: 'contain' }}
            />
          </Box>
        )}

        {/* The snapshot already shows the passage/instruction as printed —
            repeating the (lossier) parsed text under it just adds noise. */}
        {!question.imageIsFull && question.context && (
          <Box sx={{
            mb: 2, p: 1.5, borderRadius: 2,
            borderLeft: '3px solid',
            borderColor: 'primary.main',
            bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'dark' ? 0.1 : 0.05),
          }}>
            <ContextText useMath={isMaths || isScience}>{question.context}</ContextText>
          </Box>
        )}
        {!question.imageIsFull && question.instruction && (
          <Typography variant="body2" color="text.primary"
            sx={{ mb: 2, fontWeight: 600, fontStyle: 'italic',
              pl: 1, borderLeft: '2px solid', borderColor: 'text.disabled' }}>
            {question.instruction}
          </Typography>
        )}

        <Renderer question={question} responses={responses} setResponse={setResponse}
          disabled={!!result} result={result} subjectName={subjectName} />

        <Divider sx={{ my: 2 }} />

        {!result ? (
          <Button fullWidth size="large" variant="contained" onClick={check} disabled={aiBusy}
            startIcon={aiBusy ? <CircularProgress size={18} color="inherit" />
              : isAI ? <AutoAwesomeIcon /> : null}>
            {aiBusy ? 'Marking…' : isAI ? 'Mark my answer' : 'Check answer'}
          </Button>
        ) : (
          <Box>
            {/* Score header */}
            <Box ref={resultRef} sx={{
              mb: 2, p: 1.5, borderRadius: 2,
              bgcolor: (t) => alpha(
                override === total ? t.palette.success.main
                  : override > 0 ? t.palette.warning.main
                  : t.palette.error.main,
                t.palette.mode === 'dark' ? 0.12 : 0.08,
              ),
              border: '1px solid',
              borderColor: override === total ? 'success.light' : override > 0 ? 'warning.light' : 'error.light',
            }}>
              <Stack direction="row" alignItems="center" spacing={2}>
                <Typography variant="h3" sx={{ fontWeight: 800, lineHeight: 1 }}
                  color={override === total ? 'success.main' : override > 0 ? 'warning.main' : 'error.main'}>
                  {override}
                  <Typography component="span" variant="h5" color="text.secondary" sx={{ fontWeight: 400 }}> / {total}</Typography>
                </Typography>
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {override === total ? '🎉 Full marks!' : override > 0 ? 'Partial credit' : 'No marks awarded'}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {result.ai ? '✍️ AI examiner mark' : 'Auto-checked'}, adjust if needed
                  </Typography>
                </Box>
              </Stack>
            </Box>

            {/* AI per-part explanations */}
            {aiParts && aiParts.some((p) => p.explanation) && (
              <Box sx={{ mb: 2 }}>
                <Stack direction="row" alignItems="center" spacing={0.75} sx={{ mb: 1 }}>
                  <AutoAwesomeIcon sx={{ fontSize: 16, color: 'primary.main' }} />
                  <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: 'primary.main' }}>
                    Examiner Feedback
                  </Typography>
                </Stack>
                <Stack spacing={0.75}>
                  {aiParts.map((p) => (
                    <PartFeedbackRow key={p.part} part={p}
                      questionPart={question.parts.find((qp) => qp.part === p.part)} />
                  ))}
                </Stack>
                {note && (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 1, pl: 0.5, fontStyle: 'italic' }}>
                    {note}
                  </Typography>
                )}
              </Box>
            )}

            {/* Non-AI warning notes */}
            {!aiParts && note && (
              <Alert severity={result.ai ? 'info' : 'warning'}
                icon={result.ai ? <AutoAwesomeIcon /> : undefined} sx={{ mb: 2 }}>
                {note}
              </Alert>
            )}

            {/* Deterministic point breakdown (plan L4): no AI examiner this
                time (not set up, or the call failed), but the auto-marker
                still knows which mark-scheme points matched — better than
                leaving just a bare score with nothing to show why. */}
            {!aiParts && isAI && result.parts?.some((p) => (p.credited?.length || p.missed?.length)) && (
              <Box sx={{ mb: 2 }}>
                <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: 'text.secondary', display: 'block', mb: 1 }}>
                  Auto-marked breakdown
                </Typography>
                <Stack spacing={0.75}>
                  {result.parts.map((p) => (
                    <PartFeedbackRow key={p.part} part={p}
                      questionPart={question.parts.find((qp) => qp.part === p.part)} />
                  ))}
                </Stack>
              </Box>
            )}

            {/* Manual mark adjust */}
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
              <Typography variant="body2" color="text.secondary">Adjust mark:</Typography>
              <IconButton size="small" aria-label="Lower the mark by one" onClick={() => adjust(-1)}><RemoveIcon /></IconButton>
              <Chip label={override} variant="outlined" />
              <IconButton size="small" aria-label="Raise the mark by one" onClick={() => adjust(1)}><AddIcon /></IconButton>
              <Button size="small" sx={{ ml: 'auto' }} onClick={() => setShowScheme((s) => !s)}>
                {showScheme ? 'Hide' : 'Show'} mark scheme
              </Button>
            </Stack>

            {/* Mark scheme */}
            <Collapse in={showScheme}>
              <Box sx={{
                mb: 2, p: 2, borderRadius: 2,
                bgcolor: (t) => alpha(t.palette.info.main, t.palette.mode === 'dark' ? 0.1 : 0.06),
                border: '1px solid',
                borderColor: (t) => alpha(t.palette.info.main, 0.2),
              }}>
                <Stack direction="row" alignItems="center" spacing={0.75} sx={{ mb: 1.25 }}>
                  <Typography variant="overline" sx={{ color: 'info.main', lineHeight: 1 }}>
                    {question.solution && !isMaths ? 'Mark scheme / guidance' : 'Mark scheme'}
                  </Typography>
                </Stack>
                {question.msImageUrl ? (
                  <Box sx={{ borderRadius: 1, overflow: 'hidden', bgcolor: '#fff',
                    maxHeight: '55vh' }}>
                    <img src={question.msImageUrl}
                      alt={`Mark scheme for question ${question.n}`}
                      style={{ width: '100%', display: 'block' }} />
                  </Box>
                ) : isMaths ? (
                  question.solution
                    ? <MathText sx={{ fontSize: '0.95rem' }}>{question.solution}</MathText>
                    : <Typography variant="body2" sx={{ fontFamily: 'monospace' }}>{question.parts[0]?.answer?.raw || 'No answer'}</Typography>
                ) : question.solution ? (
                  <Typography variant="body2" sx={{ whiteSpace: 'pre-line', lineHeight: 1.7 }}>{question.solution}</Typography>
                ) : (
                  <Stack spacing={0.75}>
                    {question.parts.map((p) => (
                      <Stack key={p.part} direction="row" spacing={1} alignItems="flex-start">
                        {p.part && (
                          <Chip size="small" label={`(${p.part})`} variant="outlined"
                            sx={{ height: 20, fontSize: '0.7rem', fontWeight: 700, flexShrink: 0, mt: 0.1 }} />
                        )}
                        <Typography variant="body2" sx={{ flex: 1, lineHeight: 1.6 }}>
                          {p.answer?.raw || 'No answer'}
                          <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 0.75 }}>
                            [{p.marks} mark{p.marks !== 1 ? 's' : ''}]
                          </Typography>
                        </Typography>
                      </Stack>
                    ))}
                  </Stack>
                )}
              </Box>
            </Collapse>

            <Button fullWidth size="large" variant="contained"
              onClick={() => onComplete(override, total)}>
              {nextLabel || (index + 1 < count ? 'Next question →' : 'Finish subject')}
            </Button>
          </Box>
        )}
      </CardContent>
    </Card>
  </>
  );
}
