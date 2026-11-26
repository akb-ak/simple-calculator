import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Card, CardContent, Typography, Stack, Button, Chip, ToggleButtonGroup,
  ToggleButton, LinearProgress, Divider, Alert, alpha,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import ScienceIcon from '@mui/icons-material/Science';
import TimerIcon from '@mui/icons-material/Timer';
import FlagIcon from '@mui/icons-material/Flag';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import { useData } from '../contexts/DataContext.jsx';
import { rankByMarks } from '../lib/marksEngine.js';
import { generateMockPaper, aiConfigured, AI_UNAVAILABLE_MESSAGE } from '../lib/ai.js';
import { gradeFromPercent, gradeBands } from '../lib/predict.js';
import QuestionRunner from '../components/questions/QuestionRunner.jsx';
import SessionReview from '../components/SessionReview.jsx';
import { EmptyState } from '../components/common.jsx';
import { xpForMarks } from '../lib/xp.js';

const SIZES = [
  { marks: 40, label: 'Short', mins: 50 },
  { marks: 60, label: 'Standard', mins: 75 },
  { marks: 80, label: 'Full', mins: 100 },
];

const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.max(0, s % 60)).padStart(2, '0')}`;

// Keyed by an end timestamp rather than a seconds count, so the time a tab
// spent reloaded (or just backgrounded) is deducted like any other elapsed
// time, instead of the countdown picking back up from whatever it read last
// (Trello #365) — a sat exam shouldn't silently refund the clock.
const SAVE_KEY = 'mockstudio:inProgress';

function loadSavedMock() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SAVE_KEY) || 'null');
    return saved && Array.isArray(saved.paper) && saved.paper.length ? saved : null;
  } catch { return null; }
}

function clearSavedMock() {
  try { sessionStorage.removeItem(SAVE_KEY); } catch { /* storage unavailable, nothing to clear */ }
}

export default function MockStudio() {
  const nav = useNavigate();
  const theme = useTheme();
  const { subjects, topics, attempts, recordAttempt } = useData();

  // A mock is AUTHORED from the subject's topic list — unlike Crystal ball it
  // never reads the imported paper bank, so the precondition here is topics,
  // not past papers. Gating on the wrong one is what made this look broken.
  const topicSubjectIds = useMemo(() => {
    const ids = new Set();
    topics.forEach((t) => { if (!t.archived && t.subjectId) ids.add(t.subjectId); });
    return ids;
  }, [topics]);
  const withTopics = useMemo(
    () => subjects.filter((s) => topicSubjectIds.has(s.id)), [subjects, topicSubjectIds]);

  const [restored] = useState(loadSavedMock);

  const [phase, setPhase] = useState(restored ? 'sit' : 'setup'); // setup | generating | sit | result
  const [subjectId, setSubjectId] = useState(
    restored?.subjectId || withTopics[0]?.id || subjects[0]?.id || null);
  const [size, setSize] = useState(restored?.size || SIZES[1]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState(null);

  const [paper, setPaper] = useState(restored?.paper || []);     // generated questions
  const [qIndex, setQIndex] = useState(restored?.qIndex || 0);
  const [acc, setAcc] = useState(restored?.acc || { awarded: 0, total: 0 });
  const [qResults, setQResults] = useState(restored?.qResults || []);
  const [secondsLeft, setSecondsLeft] = useState(
    () => (restored?.endAt ? Math.max(0, Math.round((restored.endAt - Date.now()) / 1000)) : 0));
  const startedAt = useRef(Date.now());
  const endAt = useRef(restored?.endAt || null);

  const subject = useMemo(() => subjects.find((s) => s.id === subjectId) || null, [subjects, subjectId]);
  const selectedHasTopics = !!subjectId && topicSubjectIds.has(subjectId);

  // Countdown while sitting — reads the clock against endAt, so a delay
  // (a slow tick, a backgrounded tab) can't let the display run ahead of it.
  useEffect(() => {
    if (phase !== 'sit') return;
    const tick = () => setSecondsLeft(endAt.current ? Math.max(0, Math.round((endAt.current - Date.now()) / 1000)) : 0);
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [phase]);

  // Persist the in-progress mock so a reload resumes it with the clock still
  // running, instead of either losing the paper or refunding the time used.
  useEffect(() => {
    if (phase !== 'sit') { clearSavedMock(); return; }
    try {
      sessionStorage.setItem(SAVE_KEY, JSON.stringify({
        subjectId, size, paper, qIndex, acc, qResults, endAt: endAt.current,
      }));
    } catch { /* private mode / quota exceeded — best effort only */ }
  }, [phase, subjectId, size, paper, qIndex, acc, qResults]);

  useEffect(() => { if (phase === 'sit') window.scrollTo({ top: 0, behavior: 'smooth' }); }, [qIndex, phase]);

  // Subjects and topics load async, so the initial pick above can run against an
  // empty list. Once topics land, move off a subject that can't build a mock.
  useEffect(() => {
    if (!withTopics.length) return;
    if (!subjectId || !topicSubjectIds.has(subjectId)) setSubjectId(withTopics[0].id);
  }, [withTopics, topicSubjectIds, subjectId]);

  if (!subjects.length) {
    return (
      <EmptyState icon="🧪" title="No subjects yet"
        subtitle="Add a CCEA subject first, then the Mock Exam Studio can build you a paper tuned to your weak spots."
        action={<Button variant="contained" onClick={() => nav('/you')}>Add subjects</Button>} />
    );
  }

  if (!withTopics.length) {
    return (
      <EmptyState icon="🧪" title="No topics to build a mock from"
        subtitle="The Mock Exam Studio writes an original paper from a subject's topic list, it doesn't need past papers. Open a subject and add or generate its topics, then come back."
        action={<Button variant="contained" onClick={() => nav('/subjects')}>Open my subjects</Button>} />
    );
  }

  // Pick the highest-leverage topics for this subject (Marks Engine), falling back
  // to weakest-recall when nothing ranks (e.g. all exams already sat).
  const targetTopics = () => {
    const subjTopics = topics.filter((t) => t.subjectId === subjectId && !t.archived);
    const ranked = rankByMarks({ topics: subjTopics, subjects, attempts, limit: 10 });
    if (ranked.length) return ranked.map((r) => ({ name: r.topic.name, unit: r.topic.unit }));
    return [...subjTopics]
      .sort((a, b) => (a.perfAvg ?? 3) - (b.perfAvg ?? 3))
      .slice(0, 10)
      .map((t) => ({ name: t.name, unit: t.unit }));
  };

  const generate = async () => {
    setError(null);
    if (!aiConfigured()) { setError(AI_UNAVAILABLE_MESSAGE); return; }
    const tops = targetTopics();
    if (!tops.length) {
      setError(`${subject?.name || 'This subject'} has no topics to build a mock from yet, open it and add or generate its topics first.`);
      return;
    }
    setPhase('generating'); setStatus('Planning your paper…');
    try {
      const qs = await generateMockPaper({
        subject: subject.course || subject.name, level: subject.level, tier: subject.tier,
        topics: tops, targetMarks: size.marks, onStatus: setStatus,
      });
      const ts = Date.now();
      const prepared = qs.map((q, i) => ({
        ...q,
        id: `mock_${ts}_${i}`,
        subjectId,
        level: subject.level,
        paperId: `mock_${ts}`,
        paperLabel: `Mock exam · ${subject.name}`,
      }));
      setPaper(prepared);
      setQIndex(0); setAcc({ awarded: 0, total: 0 }); setQResults([]);
      const totalMarks = prepared.reduce((a, q) => a + (q.marks || 0), 0);
      const seconds = Math.max(size.mins, Math.round(totalMarks * 1.2)) * 60;
      endAt.current = Date.now() + seconds * 1000;
      setSecondsLeft(seconds);
      startedAt.current = Date.now();
      setPhase('sit');
    } catch (e) {
      // e.message is whatever the network/AI call actually threw — not
      // something a student can act on (Trello #247, Trello #179's pattern).
      console.warn('[mock] generateMockPaper failed:', e?.message);
      setError('Could not build the mock, check your connection and try again.');
      setPhase('setup');
    }
  };

  const onComplete = async (awarded, total) => {
    const q = paper[qIndex];
    const mins = Math.max(0, Math.round((Date.now() - startedAt.current) / 60000));
    try { await recordAttempt(q, awarded, total, mins); } catch { /* offline, keep going */ }
    setAcc((a) => ({ awarded: a.awarded + awarded, total: a.total + total }));
    setQResults((rs) => [...rs, { n: q.n, title: q.title || '', unit: q.unit || null, topic: q.topic || null, awarded, total }]);
    startedAt.current = Date.now();
    if (qIndex + 1 < paper.length) setQIndex(qIndex + 1);
    else setPhase('result');
  };

  // ── SETUP ──────────────────────────────────────────────────────────────────
  if (phase === 'setup') {
    return (
      <Box>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
          <ScienceIcon color="primary" />
          <Typography variant="h6" sx={{ fontWeight: 800 }}>Mock Exam Studio</Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          An original, real-format CCEA paper built from your weakest spec areas, sat under a timer
          and graded to an estimated boundary. Not a real CCEA paper, a tuned practice mock.
        </Typography>

        <Card sx={{ mb: 2 }}>
          <CardContent>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>Subject</Typography>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
              {subjects.map((s) => (
                <Chip key={s.id} label={s.name} onClick={() => setSubjectId(s.id)}
                  color={s.id === subjectId ? 'primary' : 'default'}
                  variant={s.id === subjectId ? 'filled' : 'outlined'}
                  sx={topicSubjectIds.has(s.id) ? undefined : { opacity: 0.5 }} />
              ))}
            </Stack>
            {!selectedHasTopics && (
              <Alert severity="info" sx={{ mb: 2 }}>
                {subject?.name} has no topics yet, so there's nothing to build a paper from.
                Open it and add or generate its topics first, a mock is written from your
                topic list, not from past papers.
                <Box sx={{ mt: 1 }}>
                  <Button size="small" variant="outlined"
                    onClick={() => nav(`/subject/${subjectId}`)}>Open {subject?.name}</Button>
                </Box>
              </Alert>
            )}

            <Typography variant="subtitle2" sx={{ mb: 1 }}>Paper length</Typography>
            <ToggleButtonGroup exclusive fullWidth value={size.marks}
              onChange={(_, v) => v && setSize(SIZES.find((x) => x.marks === v))} sx={{ mb: 1 }}>
              {SIZES.map((s) => (
                <ToggleButton key={s.marks} value={s.marks} sx={{ flexDirection: 'column', py: 1 }}>
                  <Typography sx={{ fontWeight: 800 }}>{s.marks}</Typography>
                  <Typography variant="caption" color="text.secondary">{s.label} · ~{s.mins}m</Typography>
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </CardContent>
        </Card>

        {error && <Alert severity="warning" sx={{ mb: 2 }}>{error}</Alert>}

        {/* Not gated on aiConfigured(): the key is loaded async into a module
            variable that doesn't trigger a re-render, so a render-time read can
            be stale. generate() checks it at click time instead. */}
        <Button fullWidth size="large" variant="contained" startIcon={<AutoAwesomeIcon />}
          disabled={!subjectId || !selectedHasTopics} onClick={generate}>
          Build my mock paper
        </Button>
      </Box>
    );
  }

  // ── GENERATING ───────────────────────────────────────────────────────────────
  if (phase === 'generating') {
    return (
      <Box sx={{ textAlign: 'center', py: 6 }}>
        <AutoAwesomeIcon color="primary" sx={{ fontSize: 48, mb: 1 }} />
        <Typography variant="h6" sx={{ fontWeight: 700, mb: 1 }}>Building your paper…</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>{status}</Typography>
        <Box sx={{ maxWidth: 360, mx: 'auto' }}><LinearProgress /></Box>
      </Box>
    );
  }

  // ── SIT ──────────────────────────────────────────────────────────────────────
  if (phase === 'sit' && paper[qIndex]) {
    const q = paper[qIndex];
    const timeUp = secondsLeft === 0;
    return (
      <Box>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
          <Chip label={`${subject?.name} mock`} color="primary" sx={{ maxWidth: { xs: 140, sm: 220 } }} />
          <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
            {qIndex + 1}/{paper.length}
          </Typography>
          <Box sx={{ flex: 1 }}>
            <LinearProgress variant="determinate" value={(qIndex / paper.length) * 100} sx={{ borderRadius: 9 }} />
          </Box>
          <Chip size="small" icon={<TimerIcon sx={{ fontSize: '16px !important' }} />}
            label={timeUp ? 'TIME UP' : mmss(secondsLeft)}
            color={timeUp ? 'error' : secondsLeft < 300 ? 'warning' : 'default'}
            variant={timeUp ? 'filled' : 'outlined'} sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }} />
          <Button size="small" color="inherit" startIcon={<FlagIcon />} onClick={() => setPhase('result')}>
            Submit
          </Button>
        </Stack>
        {timeUp && <Alert severity="warning" sx={{ mb: 1.5 }}>Time’s up, finish this question and submit.</Alert>}
        <QuestionRunner key={q.id} question={q} index={qIndex} count={paper.length}
          subjectName={subject?.name} onComplete={onComplete} />
      </Box>
    );
  }

  // ── RESULT ───────────────────────────────────────────────────────────────────
  const pct = acc.total ? Math.round((acc.awarded / acc.total) * 100) : 0;
  const grade = gradeFromPercent(subject?.level, pct);
  const bands = gradeBands(subject?.level);
  const colour = pct >= 70 ? 'success' : pct >= 50 ? 'warning' : 'error';

  return (
    <Box sx={{ textAlign: 'center', py: 2 }}>
      <Typography variant="overline" color="text.secondary">{subject?.name} · mock exam</Typography>
      <Typography variant="h6" sx={{ fontWeight: 700 }}>Paper submitted</Typography>

      <Stack direction="row" spacing={3} justifyContent="center" alignItems="center" sx={{ my: 2 }}>
        <Box>
          <Typography variant="h2" sx={{ fontWeight: 800, lineHeight: 1 }} color={`${colour}.main`}>
            {pct}<Typography component="span" variant="h5" color="text.secondary">%</Typography>
          </Typography>
          <Typography variant="caption" color="text.secondary">{acc.awarded}/{acc.total} marks</Typography>
        </Box>
        <Box sx={{
          px: 2.5, py: 1.5, borderRadius: 2, border: '2px solid',
          borderColor: `${colour}.main`, bgcolor: (t) => alpha(t.palette[colour].main, 0.08),
        }}>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>EST. GRADE</Typography>
          <Typography variant="h3" sx={{ fontWeight: 800, lineHeight: 1 }} color={`${colour}.main`}>{grade}</Typography>
        </Box>
      </Stack>

      {/* Grade-boundary strip */}
      <Stack direction="row" spacing={0.5} justifyContent="center" flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
        {bands.filter(([, g]) => g !== 'U').map(([min, g]) => (
          <Chip key={g} size="small" label={`${g} ${min}%`}
            color={g === grade ? colour : 'default'}
            variant={g === grade ? 'filled' : 'outlined'}
            sx={{ fontWeight: g === grade ? 700 : 400 }} />
        ))}
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
        Estimated CCEA boundaries, they shift yearly, so treat this as a guide.
      </Typography>

      {acc.awarded > 0 && (
        <Chip color="primary" variant="outlined" sx={{ fontWeight: 800, mb: 2 }}
          label={`+${xpForMarks(acc.awarded).toLocaleString()} XP`} />
      )}

      {qResults.length >= 2 && (
        <Box sx={{ maxWidth: 540, mx: 'auto', mt: 1 }}>
          <SessionReview results={qResults} subjectName={subject?.course || subject?.name}
            subjectIds={[subjectId]} paperLabel={`Mock exam · ${subject?.name}`} />
        </Box>
      )}

      <Divider sx={{ my: 3 }} />
      <Stack direction="row" spacing={1} justifyContent="center">
        <Button variant="outlined" onClick={() => { setPhase('setup'); setPaper([]); }}>
          New mock
        </Button>
        <Button variant="contained" onClick={() => nav('/')}>Done</Button>
      </Stack>
    </Box>
  );
}
