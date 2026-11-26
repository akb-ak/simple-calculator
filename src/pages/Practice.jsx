import { useMemo, useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, Card, CardContent, Typography, Stack, Button, Chip, LinearProgress,
  Divider, Collapse, IconButton, alpha, Dialog, AppBar, Toolbar, Slide,
  DialogTitle, DialogContent, DialogActions, Slider, FormGroup, FormControlLabel, Checkbox,
  Tooltip,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import CloseIcon from '@mui/icons-material/Close';
import CoffeeIcon from '@mui/icons-material/Coffee';
import CelebrationIcon from '@mui/icons-material/Celebration';
import FlagIcon from '@mui/icons-material/Flag';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import ShuffleIcon from '@mui/icons-material/Shuffle';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import DescriptionIcon from '@mui/icons-material/Description';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ExtensionIcon from '@mui/icons-material/Extension';
import { DIFFICULTY, DifficultyFace } from '../components/difficulty.jsx';
import dayjs from 'dayjs';
import { useData } from '../contexts/DataContext.jsx';
import { useAuth } from '../contexts/AuthContext.jsx';
import { daysBetween } from '../lib/dates.js';
import { EmptyState, BUTTON_RESET } from '../components/common.jsx';
import QuestionRunner from '../components/questions/QuestionRunner.jsx';
import SessionReview from '../components/SessionReview.jsx';
import MiniLeaderboard from '../components/MiniLeaderboard.jsx';
import PaperImporter from '../components/PaperImporter.jsx';
import AudioPlayer from '../components/AudioPlayer.jsx';
import { savePaperProgress, loadPaperProgress, clearPaperProgress } from '../lib/practiceProgress.js';
import { xpForMarks } from '../lib/xp.js';
import { stageAllows } from '../lib/stage.js';

const SlideUp = (props) => <Slide direction="up" {...props} />;

// Fullscreen modal that hosts the paper importer. Only opens from a subject
// page, so the subject is already known — no picker inside.
function ImportModal({ open, onClose, subjectId }) {
  return (
    <Dialog fullScreen open={open} onClose={onClose} TransitionComponent={SlideUp}>
      <AppBar position="sticky" color="default" elevation={0} sx={{ borderBottom: '1px solid', borderColor: 'divider' }}>
        <Toolbar>
          <Typography variant="h6" sx={{ flex: 1, fontWeight: 700 }}>Add a past paper</Typography>
          <IconButton edge="end" aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
        </Toolbar>
      </AppBar>
      <Box sx={{ p: { xs: 2, sm: 3 }, maxWidth: 720, mx: 'auto', width: '100%' }}>
        <PaperImporter subjectId={subjectId} />
      </Box>
    </Dialog>
  );
}

// The difficulty scale lives in components/difficulty.jsx: Stats shows the
// same faces, and two hand-kept copies is how they drift apart.

// Extract a 4-digit year from a paper label and detect tier, for sorting.
function paperSortKey(label = '') {
  const m = label.match(/\b(20\d\d)\b/);
  const year = m ? parseInt(m[1], 10) : 0;
  const tier = /higher/i.test(label) ? 0 : /foundation/i.test(label) ? 2 : 1;
  return { year, tier };
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Tailored practice: a random mix of N questions across ALL of a subject's
// papers/years, optionally narrowed to chosen question types.
function MixDialog({ plan, onClose, onStart }) {
  const allQuestions = useMemo(
    () => (plan ? plan.papers.flatMap((p) => p.questions) : []), [plan]);
  const types = useMemo(() => {
    const s = new Set(allQuestions.map((q) => q.type).filter(Boolean));
    return Array.from(s).sort();
  }, [allQuestions]);

  const [chosenTypes, setChosenTypes] = useState(null); // null = all types
  const [n, setN] = useState(10);

  useEffect(() => { if (plan) { setChosenTypes(null); setN(Math.min(10, allQuestions.length || 10)); } }, [plan]); // eslint-disable-line

  if (!plan) return null;

  const active = chosenTypes ?? new Set(types);
  const pool = chosenTypes ? allQuestions.filter((q) => chosenTypes.has(q.type)) : allQuestions;
  const maxN = Math.max(1, pool.length);
  const count = Math.min(n, maxN);

  const toggleType = (t) => {
    const next = new Set(active);
    if (next.has(t)) next.delete(t); else next.add(t);
    setChosenTypes(next.size === types.length ? null : next);
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>{plan.name}, custom mix</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            A random selection drawn across every year of {plan.name} you've got.
          </Typography>

          {types.length > 1 && (
            <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5 }}>
              <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                Question types
              </Typography>
              <FormGroup>
                {types.map((t) => {
                  const c = allQuestions.filter((q) => q.type === t).length;
                  return (
                    <FormControlLabel key={t} control={
                      <Checkbox size="small" checked={active.has(t)} onChange={() => toggleType(t)} />
                    } label={<Typography variant="body2">{t} <Typography component="span" variant="caption" color="text.secondary">({c})</Typography></Typography>} />
                  );
                })}
              </FormGroup>
            </Box>
          )}

          <Box>
            <Typography variant="body2">Number of questions: <b>{count}</b> {pool.length ? `of ${pool.length}` : ''}</Typography>
            <Slider value={count} min={1} max={maxN} step={1} valueLabelDisplay="auto"
              onChange={(_, v) => setN(v)} disabled={pool.length === 0} />
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" startIcon={<ShuffleIcon />} disabled={pool.length === 0}
          onClick={() => onStart(plan, count, chosenTypes ? [...chosenTypes] : null)}>
          Start mix
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ── paper stats helper ────────────────────────────────────────────────────────
function usePaperStats(questions, attempts) {
  return useMemo(() => {
    const m = {};
    for (const a of attempts) {
      if (!a.paperId) continue;
      const key = `${a.subjectId}::${a.paperId}`;
      if (!m[key]) m[key] = { n: 0, sumPct: 0, lastDate: '' };
      m[key].n++;
      m[key].sumPct += a.pct || 0;
      if (a.date > m[key].lastDate) m[key].lastDate = a.date;
    }
    return m;
  }, [attempts]);
}

// Group a subject's papers into units, sorted by unit number then name.
function groupByUnit(papers) {
  const m = new Map();
  for (const p of papers) {
    const key = p.unit || 'Other papers';
    if (!m.has(key)) m.set(key, { name: key, unitNo: p.unitNo, papers: [] });
    const g = m.get(key);
    if (!g.unitNo && p.unitNo) g.unitNo = p.unitNo;
    g.papers.push(p);
  }
  return [...m.values()].sort((a, b) => {
    if (a.name === 'Other papers') return 1;
    if (b.name === 'Other papers') return -1;
    const na = Number(a.unitNo) || 999, nb = Number(b.unitNo) || 999;
    if (na !== nb) return na - nb;
    return a.name.localeCompare(b.name);
  });
}

// ── subject card (overview) ───────────────────────────────────────────────────
function SubjectPracticeCard({ plan, paperStats, paperProgress = {}, onStartSubject, onStartPaper, onMix, onDeletePaper }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [unitFilter, setUnitFilter] = useState(null); // null = show all units
  const [pendingDeletePaper, setPendingDeletePaper] = useState(null);
  const colour = plan.subject?.colour || theme.palette.primary.main;

  const units = useMemo(() => groupByUnit(plan.papers), [plan.papers]);
  const hasUnits = units.length > 1 || (units[0] && units[0].name !== 'Other papers');
  const shownUnits = unitFilter ? units.filter((u) => u.name === unitFilter) : units;

  // One paper row.
  const renderPaper = (paper) => {
    const key = `${plan.subjectId}::${paper.paperId}`;
    const stats = paperStats[key];
    const avgPct = stats?.n ? Math.round(stats.sumPct / stats.n) : null;
    const lastDate = stats?.lastDate;
    const prog = paperProgress[key];
    const doneCount = prog?.doneIds?.length || 0;
    return (
      <Box key={paper.paperId} sx={{
        display: 'flex', alignItems: 'center', gap: 1.5,
        px: 1.5, py: 1, borderRadius: 2,
        bgcolor: prog ? alpha(colour, 0.12) : alpha(colour, 0.06),
        border: `1px solid ${alpha(colour, prog ? 0.3 : 0.15)}`,
      }}>
        <DescriptionIcon sx={{ fontSize: 18, color: colour, flexShrink: 0 }} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
            {paper.label}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {paper.questions.length} question{paper.questions.length !== 1 ? 's' : ''}
            {avgPct !== null && ` · avg ${avgPct}%`}
            {prog
              ? ` · paused ${doneCount}/${paper.questions.length} done`
              : lastDate && ` · last done ${dayjs(lastDate).fromNow?.() || lastDate}`}
          </Typography>
        </Box>
        {pendingDeletePaper === paper.paperId ? (
          <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0 }}>
            <Button size="small" color="error" variant="contained"
              onClick={() => { onDeletePaper(plan.subjectId, paper.paperId); setPendingDeletePaper(null); }}>
              Confirm delete
            </Button>
            <Button size="small" onClick={() => setPendingDeletePaper(null)}>Cancel</Button>
          </Stack>
        ) : prog ? (
          <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0 }}>
            <Button size="small" variant="contained" startIcon={<PlayArrowIcon />}
              onClick={() => onStartPaper(plan.subjectId, plan.subject, paper, true)}>
              Resume
            </Button>
            <Button size="small" color="inherit"
              onClick={() => onStartPaper(plan.subjectId, plan.subject, paper, false)}>
              Restart
            </Button>
            <IconButton size="small" aria-label="Delete paper" sx={{ opacity: 0.45, '&:hover': { opacity: 1, color: 'error.main' } }}
              onClick={() => setPendingDeletePaper(paper.paperId)}>
              <DeleteOutlineIcon fontSize="small" />
            </IconButton>
          </Stack>
        ) : (
          <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0 }}>
            <Button size="small" variant="outlined"
              onClick={() => onStartPaper(plan.subjectId, plan.subject, paper, false)}>
              Practise
            </Button>
            <IconButton size="small" aria-label="Delete paper" sx={{ opacity: 0.45, '&:hover': { opacity: 1, color: 'error.main' } }}
              onClick={() => setPendingDeletePaper(paper.paperId)}>
              <DeleteOutlineIcon fontSize="small" />
            </IconButton>
          </Stack>
        )}
      </Box>
    );
  };

  return (
    <Card sx={{ overflow: 'visible' }}>
      <CardContent sx={{
        borderLeft: `5px solid ${colour}`,
        p: '14px 16px !important',
      }}>
        {/* Subject header row */}
        <Stack direction="row" alignItems="center" gap={1}>
          <Box component="button" type="button" aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${plan.name}`}
            onClick={() => setOpen((v) => !v)}
            sx={{ ...BUTTON_RESET, display: 'block', flex: 1, minWidth: 0, textAlign: 'left' }}>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
              <Typography sx={{ fontWeight: 700, fontSize: '0.95rem' }}>{plan.name}</Typography>
              {plan.doneToday && <Chip size="small" color="success" label="Done today" />}
              {plan.examDate && (
                <Chip size="small" variant="outlined" icon={<DescriptionIcon sx={{ fontSize: '14px !important' }} />}
                  label={`Exam ${dayjs(plan.examDate).format('D MMM')}`} />
              )}
            </Stack>
            <Typography variant="caption" color="text.secondary">
              {plan.papers.length} paper{plan.papers.length !== 1 ? 's' : ''}
              {hasUnits ? ` · ${units.length} unit${units.length !== 1 ? 's' : ''}` : ''}
              {' · '}{plan.total} question{plan.total !== 1 ? 's' : ''}
            </Typography>
          </Box>

          <Button variant="outlined" size="small" startIcon={<ShuffleIcon />}
            onClick={() => onMix(plan)} sx={{ flexShrink: 0 }}>
            Quick mix
          </Button>
          <Button variant="contained" size="small" startIcon={<PlayArrowIcon />}
            onClick={() => onStartSubject(plan.subjectId)} sx={{ flexShrink: 0 }}>
            Revise
          </Button>
          <IconButton size="small" onClick={() => setOpen((v) => !v)} aria-label={open ? 'Collapse' : 'Expand'}>
            {open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
          </IconButton>
        </Stack>

        {/* Papers grouped by unit */}
        <Collapse in={open}>
          <Box sx={{ mt: 1.5 }}>
            {/* Unit filter chips */}
            {hasUnits && units.length > 1 && (
              <Stack direction="row" spacing={0.75} sx={{ mb: 1.5, flexWrap: 'wrap' }} useFlexGap>
                <Chip size="small" label="All units" color={!unitFilter ? 'primary' : 'default'}
                  variant={!unitFilter ? 'filled' : 'outlined'} onClick={() => setUnitFilter(null)} />
                {units.map((u) => (
                  <Chip key={u.name} size="small" label={u.name}
                    color={unitFilter === u.name ? 'primary' : 'default'}
                    variant={unitFilter === u.name ? 'filled' : 'outlined'}
                    onClick={() => setUnitFilter(unitFilter === u.name ? null : u.name)} />
                ))}
              </Stack>
            )}

            {shownUnits.map((u) => (
              <Box key={u.name} sx={{ mb: 1.5 }}>
                {hasUnits && (
                  <Typography variant="caption" sx={{
                    fontWeight: 700, letterSpacing: 0.3, color: 'text.secondary',
                    display: 'block', mb: 0.75, ml: 0.5,
                  }}>
                    {u.name}
                  </Typography>
                )}
                <Stack spacing={0.75}>
                  {u.papers.map(renderPaper)}
                </Stack>
              </Box>
            ))}
          </Box>
        </Collapse>
      </CardContent>
    </Card>
  );
}

// ── main component ────────────────────────────────────────────────────────────
// `subjectId` (optional) scopes the whole page to one subject (or DA group) so
// it can be embedded inside the SubjectHub "Papers" tab. `embedded` hides the
// page-level heading. When unset, behaves as the standalone all-subjects view.
export default function Practice({ subjectId: scopeId = null, embedded = false }) {
  const nav = useNavigate();
  const { subjects, questions, attempts, settings, recordAttempt, recordSession, deletePaper } = useData();
  const { user } = useAuth();
  const userId = user?.uid;
  const [importOpen, setImportOpen] = useState(false);
  const [mixFor, setMixFor] = useState(null);

  const perSession = settings.questionsPerSession || 8;
  const subjectById = useMemo(() => Object.fromEntries(subjects.map((s) => [s.id, s])), [subjects]);
  const paperStats = usePaperStats(questions, attempts);

  // Per-question attempt history
  const qStats = useMemo(() => {
    const m = {}; const today = dayjs().format('YYYY-MM-DD');
    for (const a of attempts) {
      const s = (m[a.questionId] = m[a.questionId] || { n: 0, sumPct: 0, today: 0 });
      s.n++; s.sumPct += a.pct || 0;
      if (a.date === today) s.today++;
    }
    return m;
  }, [attempts]);

  const todayAttemptsBySubject = useMemo(() => {
    const m = {}; const today = dayjs().format('YYYY-MM-DD');
    for (const a of attempts) if (a.date === today) m[a.subjectId] = (m[a.subjectId] || 0) + 1;
    return m;
  }, [attempts]);

  // Build plan with papers grouped inside each subject.
  // Double Award sub-subjects (Biology DA, Chemistry DA, Physics DA) share the
  // same `course` field ('Science: Double Award') — merge them into one plan entry
  // so students see a single "Science: Double Award" card, not three separate ones.
  const plan = useMemo(() => {
    // Step 1: bucket questions by subjectId, dropping papers for a year of the
    // course the student hasn't started. An A2 paper in front of an AS student
    // isn't practice, it's a paper they can't answer yet (Trello #190).
    const bySubject = {};
    for (const q of questions) {
      if (!stageAllows(q.unit || q.topic, subjectById[q.subjectId])) continue;
      (bySubject[q.subjectId] = bySubject[q.subjectId] || []).push(q);
    }

    // Step 2: merge subjects that share a course (DA sub-subjects) into one group.
    // Key = subject.course (e.g. 'Science: Double Award') OR subject.id for normal subjects.
    const groups = {}; // groupKey → { sids, questions, subject (primary), name, examDate, colour }
    for (const [sid, qs] of Object.entries(bySubject)) {
      const subject = subjectById[sid] || null;
      const key = subject?.course || sid;
      if (!groups[key]) {
        groups[key] = {
          sids: [],
          qs: [],
          subject,
          // DA groups show the course name ("Science: Double Award"); others their subject name.
          name: subject?.course || subject?.name
            || qs[0]?.subjectName
            || qs[0]?.paperLabel?.replace(/\s+\d{4}.*$/, '').trim()
            || 'Practice',
          examDate: subject?.examDate || null,
          colour: subject?.colour || null,
        };
      }
      groups[key].sids.push(sid);
      groups[key].qs.push(...qs);
      // Prefer the most urgent exam date across sub-subjects.
      if (subject?.examDate && (!groups[key].examDate || subject.examDate < groups[key].examDate))
        groups[key].examDate = subject.examDate;
    }

    // Step 3: build a plan entry per group.
    return Object.values(groups).map(({ sids, qs, subject, name, examDate, colour }) => {
      // Spaced-rep queue: least-practised questions first, not-done-today first.
      const ordered = [...qs].sort((a, b) => {
        const sa = qStats[a.id] || { n: 0, sumPct: 0, today: 0 };
        const sb = qStats[b.id] || { n: 0, sumPct: 0, today: 0 };
        if (!!sa.today !== !!sb.today) return sa.today - sb.today;
        if (sa.n !== sb.n) return sa.n - sb.n;
        const pa = sa.n ? sa.sumPct / sa.n : 0, pb = sb.n ? sb.sumPct / sb.n : 0;
        return pa - pb;
      });
      const target = Math.min(perSession, ordered.length);
      // Done-today: sum across all sub-subjects in the group.
      const attemptsToday = sids.reduce((s, sid) => s + (todayAttemptsBySubject[sid] || 0), 0);
      const doneToday = attemptsToday >= target;

      // Group questions by paper across all sub-subjects.
      const paperMap = {};
      for (const q of qs) {
        const pid = q.paperId || '__unknown__';
        if (!paperMap[pid]) paperMap[pid] = {
          paperId: pid, label: q.paperLabel || 'Unknown Paper', questions: [],
          unit: q.unit || null, unitNo: q.unitNo || null, audioUrl: q.audioUrl || null,
        };
        // Fill unit from the first question that carries one.
        if (!paperMap[pid].unit && q.unit) { paperMap[pid].unit = q.unit; paperMap[pid].unitNo = q.unitNo || null; }
        if (!paperMap[pid].audioUrl && q.audioUrl) paperMap[pid].audioUrl = q.audioUrl;
        paperMap[pid].questions.push(q);
      }
      // Sort papers: newest year first, then Higher → (unlabelled) → Foundation.
      const papers = Object.values(paperMap)
        .sort((a, b) => {
          const ka = paperSortKey(a.label), kb = paperSortKey(b.label);
          if (kb.year !== ka.year) return kb.year - ka.year;
          if (ka.tier !== kb.tier) return ka.tier - kb.tier;
          return a.label.localeCompare(b.label);
        })
        .map((p) => ({
          ...p,
          questions: [...p.questions].sort((a, b) => (Number(a.n) || 0) - (Number(b.n) || 0)),
        }));

      return {
        subjectId: sids[0],   // primary id used for session routing
        subjectIds: sids,     // all sub-subject ids (for multi-science DA groups)
        subject: subject ? { ...subject, colour: colour || subject.colour, name } : null,
        name,
        examDate,
        queue: ordered.slice(0, target), total: qs.length, doneToday, papers,
      };
    }).sort((a, b) => {
      const da = a.examDate ? daysBetween(dayjs(), a.examDate) : 9999;
      const db = b.examDate ? daysBetween(dayjs(), b.examDate) : 9999;
      return da - db;
    });
  }, [questions, subjectById, qStats, todayAttemptsBySubject, perSession]);

  // ── session machine ────────────────────────────────────────────────────────
  const [phase, setPhase] = useState('overview');
  const [session, setSession] = useState(null);
  const [subPtr, setSubPtr] = useState(0);
  const [qIndex, setQIndex] = useState(0);
  const [summaries, setSummaries] = useState([]);
  const [acc, setAcc] = useState({ awarded: 0, total: 0, attempted: 0 });
  const [qResults, setQResults] = useState([]); // per-question scores, feeds the AI review
  const [quitting, setQuitting] = useState(false);
  const startedAt = useRef(Date.now());

  // Resumable single-paper sessions: persisted progress + current-session tracking.
  const [paperKey, setPaperKey] = useState(null); // { subjectId, paperId, paperLabel, totalQuestions }
  const [paperProgressMap, setPaperProgressMap] = useState({});
  const paperDone = useRef([]); // question IDs marked so far in the active paper session

  useEffect(() => { startedAt.current = Date.now(); }, [qIndex, subPtr]);

  // Jump back to the top each time a new question loads, so the student isn't
  // left scrolled halfway down the previous (often long) question.
  useEffect(() => {
    if (phase === 'study') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [qIndex, subPtr, phase]);

  // Refresh saved paper progress whenever we're on the overview. Validates saved
  // IDs against live questions so a re-imported/deleted paper drops dead state.
  useEffect(() => {
    if (!userId || phase !== 'overview') return;
    const map = {};
    for (const p of plan) {
      for (const paper of p.papers) {
        const prog = loadPaperProgress(userId, p.subjectId, paper.paperId);
        if (!prog) continue;
        const liveIds = new Set(paper.questions.map((q) => q.id));
        const done = (prog.doneIds || []).filter((id) => liveIds.has(id));
        if (done.length === 0 || done.length >= paper.questions.length) {
          clearPaperProgress(userId, p.subjectId, paper.paperId); // finished or nothing left
          continue;
        }
        map[`${p.subjectId}::${paper.paperId}`] = { ...prog, doneIds: done };
      }
    }
    setPaperProgressMap(map);
  }, [userId, plan, phase]);

  // When embedded in a SubjectHub, scope everything to that subject/DA group.
  const visiblePlan = useMemo(
    () => (scopeId ? plan.filter((p) => (p.subjectIds || [p.subjectId]).includes(scopeId)) : plan),
    [plan, scopeId]);

  const pending = visiblePlan.filter((p) => !p.doneToday && p.queue.length);

  // Start spaced-rep session for one subject (or DA group) or all pending.
  const startSubject = (onlySubjectId) => {
    const chosen = onlySubjectId
      ? plan.filter((p) => (p.subjectIds || [p.subjectId]).includes(onlySubjectId) && p.queue.length)
      : pending;
    const subs = chosen.map((p) => ({
      subjectId: p.subjectId, name: p.name, subject: p.subject, queue: p.queue,
    }));
    if (!subs.length) return;
    setPaperKey(null); paperDone.current = [];
    launchSession(subs);
  };

  // Tailored random mix of N questions across all of a subject's papers/years.
  const startMix = (planForMix, n, types) => {
    let pool = planForMix.papers.flatMap((p) => p.questions);
    if (types?.length) pool = pool.filter((q) => types.includes(q.type));
    const queue = shuffle(pool).slice(0, n);
    if (!queue.length) return;
    setMixFor(null);
    setPaperKey(null); paperDone.current = [];
    launchSession([{ subjectId: planForMix.subjectId, name: `${planForMix.name}, mix`, subject: planForMix.subject, queue }]);
  };

  // Start (or resume) a specific paper. When `resume`, skip questions already
  // marked in a saved session and restore the running score.
  const startPaper = (subjectId, subject, paper, resume = false) => {
    const prog = resume ? paperProgressMap[`${subjectId}::${paper.paperId}`] : null;
    if (!resume) clearPaperProgress(userId, subjectId, paper.paperId);
    const doneSet = new Set(prog?.doneIds || []);
    const remaining = paper.questions.filter((q) => !doneSet.has(q.id));
    const queue = remaining.length ? remaining : paper.questions;
    paperDone.current = prog ? [...prog.doneIds] : [];
    setPaperKey({
      subjectId, paperId: paper.paperId, paperLabel: paper.label,
      totalQuestions: paper.questions.length,
    });
    launchSession([{
      subjectId,
      name: `${subject?.name || ''}, ${paper.label}`,
      subject,
      queue,
      audioUrl: paper.audioUrl || null, // listening papers: persistent player
    }], prog?.acc);
  };

  const launchSession = (subs, initialAcc) => {
    setSession({ subs });
    setSubPtr(0); setQIndex(0); setSummaries([]); setQResults([]);
    setAcc(initialAcc || { awarded: 0, total: 0, attempted: 0 });
    setQuitting(false); setPhase('study');
  };

  const activeSub = session?.subs[subPtr];

  const handleComplete = async (awarded, total) => {
    const q = activeSub.queue[qIndex];
    const mins = Math.max(0, Math.round((Date.now() - startedAt.current) / 60000));
    await recordAttempt(q, awarded, total, mins);
    const newAcc = { awarded: acc.awarded + awarded, total: acc.total + total, attempted: acc.attempted + 1 };
    setAcc(newAcc);
    setQResults((rs) => [...rs, {
      n: q.n, title: q.title || '', unit: q.unit || null, topic: q.topic || null,
      awarded, total,
    }]);
    // Persist paper progress after each marked question so the paper is resumable.
    if (paperKey && userId) {
      paperDone.current = [...paperDone.current, q.id];
      savePaperProgress(userId, paperKey.subjectId, paperKey.paperId, {
        paperLabel: paperKey.paperLabel,
        doneIds: paperDone.current,
        acc: newAcc,
        totalQuestions: paperKey.totalQuestions,
      });
    }
    if (qIndex + 1 < activeSub.queue.length) setQIndex(qIndex + 1);
    else { setQuitting(false); setPhase('rate'); }
  };

  const finishNow = () => { setQuitting(true); setPhase('rate'); };

  const commitSubject = async (difficulty) => {
    await recordSession({ subjectId: activeSub.subjectId, ...acc, difficulty, quit: quitting });
    setSummaries((s) => [...s, { name: activeSub.name, ...acc, difficulty }]);
    setAcc({ awarded: 0, total: 0, attempted: 0 });
    // A fully-finished paper clears its saved progress; quitting early keeps it
    // (the last marked question was already persisted) so it can be resumed.
    if (paperKey) {
      if (!quitting) clearPaperProgress(userId, paperKey.subjectId, paperKey.paperId);
      setPaperKey(null);
    }
    if (!quitting && subPtr + 1 < session.subs.length) {
      // A break of 0 min means "don't pause me between subjects" — go straight on.
      setSubPtr(subPtr + 1); setQIndex(0);
      setPhase((settings.breakMinutes ?? 5) > 0 ? 'break' : 'study');
    } else setPhase('done');
  };

  // ── render ─────────────────────────────────────────────────────────────────
  if (visiblePlan.length === 0) {
    return (
      <>
        <EmptyState icon={<ExtensionIcon />} title="No papers here yet"
          subtitle={scopeId
            ? 'Upload a CCEA question paper + mark scheme and practise real exam questions marked by the AI examiner.'
            : 'Open one of your subjects to add a past paper, it builds your question bank automatically.'}
          action={scopeId
            ? <Button variant="contained" startIcon={<UploadFileIcon />}
                onClick={() => setImportOpen(true)}>Add a paper</Button>
            : <Button variant="contained" onClick={() => nav('/subjects')}>Open my subjects</Button>} />
        {scopeId && <ImportModal open={importOpen} onClose={() => setImportOpen(false)} subjectId={scopeId} />}
      </>
    );
  }

  // Overview
  if (phase === 'overview') {
    return (
      <Box>
        {!embedded && (
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.5 }}>
            <Box>
              <Typography variant="h6">Practice</Typography>
              <Typography variant="caption" color="text.secondary">
                Expand a subject to pick a paper, or hit Revise for spaced-repetition priority.
                Add new papers from inside a course page.
              </Typography>
            </Box>
          </Stack>
        )}

        <Stack spacing={1.5} sx={{ mt: embedded ? 0 : 2 }}>
          {visiblePlan.map((p) => (
            <SubjectPracticeCard
              key={p.subjectId}
              plan={p}
              paperStats={paperStats}
              paperProgress={paperProgressMap}
              onStartSubject={startSubject}
              onStartPaper={startPaper}
              onMix={setMixFor}
              onDeletePaper={deletePaper}
            />
          ))}
        </Stack>

        <Button fullWidth size="large" variant="outlined" sx={{ mt: 2 }}
          disabled={pending.length === 0}
          onClick={() => startSubject()}>
          {pending.length === 0
            ? 'All practice done for today'
            : embedded
              ? `Revise this subject (${pending.reduce((s, p) => s + p.queue.length, 0)} questions)`
              : `Smart practice all (${pending.length} subject${pending.length !== 1 ? 's' : ''})`}
        </Button>

        {embedded && (
          <Button fullWidth size="small" startIcon={<UploadFileIcon />} sx={{ mt: 1 }}
            onClick={() => setImportOpen(true)}>Add another paper</Button>
        )}

        {scopeId && <ImportModal open={importOpen} onClose={() => setImportOpen(false)} subjectId={scopeId} />}
        <MixDialog plan={mixFor} onClose={() => setMixFor(null)} onStart={startMix} />
      </Box>
    );
  }

  // Study phase
  if (phase === 'study' && activeSub) {
    const q = activeSub.queue[qIndex];
    return (
      <Box>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
          <Tooltip title="Previous question">
            <IconButton size="small" disabled={qIndex === 0} aria-label="Previous question"
              onClick={() => setQIndex((q) => q - 1)}>
              <ArrowBackIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <Chip label={activeSub.name} color="primary" sx={{ maxWidth: { xs: 140, sm: 220 } }} />
          <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
            {qIndex + 1}/{activeSub.queue.length}
          </Typography>
          <Box sx={{ flex: 1 }}>
            <LinearProgress variant="determinate"
              value={(qIndex / activeSub.queue.length) * 100} sx={{ borderRadius: 9 }} />
          </Box>
          <Button size="small" color="inherit" startIcon={<FlagIcon />}
            disabled={acc.attempted === 0} onClick={finishNow}>
            Finish
          </Button>
        </Stack>
        {/* Listening-paper audio — kept above the keyed QuestionRunner so it
            never remounts (and never stops) as the student changes question. */}
        {activeSub.audioUrl && <AudioPlayer src={activeSub.audioUrl} />}
        <QuestionRunner key={q.id} question={q} index={qIndex} count={activeSub.queue.length}
          subjectName={activeSub.name}
          onComplete={handleComplete} />
      </Box>
    );
  }

  // Rate difficulty
  if (phase === 'rate' && activeSub) {
    const pct = acc.total ? Math.round((acc.awarded / acc.total) * 100) : 0;
    return (
      <Box sx={{ textAlign: 'center', py: 4 }}>
        <Typography variant="overline" color="text.secondary">{activeSub.name}</Typography>
        <Typography variant="h5" sx={{ mt: 0.5 }}>
          {quitting ? 'Finished early, marks kept' : 'Subject complete'}
        </Typography>
        <Typography variant="h2" color="primary" sx={{ my: 1, fontWeight: 700 }}>{pct}%</Typography>
        <Typography color="text.secondary">
          {acc.awarded}/{acc.total} marks · {acc.attempted} question{acc.attempted !== 1 ? 's' : ''} attempted
        </Typography>
        <Divider sx={{ my: 3 }} />
        <Typography sx={{ mb: 2, fontWeight: 500 }}>How difficult was this?</Typography>
        <Stack direction="row" spacing={1} justifyContent="center" flexWrap="wrap" useFlexGap>
          {DIFFICULTY.map((d) => (
            <Button key={d.v} variant="outlined" onClick={() => commitSubject(d.v)}
              sx={{ flexDirection: 'column', minWidth: 72, py: 1 }}>
              <DifficultyFace v={d.v} fontSize={28} />
              <Typography variant="caption">{d.label}</Typography>
            </Button>
          ))}
        </Stack>
        <Button size="small" color="inherit" sx={{ mt: 2 }}
          onClick={() => launchSession(session.subs)}>
          ↩ Try again
        </Button>
      </Box>
    );
  }

  // Break
  if (phase === 'break') {
    const last = summaries[summaries.length - 1];
    const next = session.subs[subPtr];
    return (
      <Box sx={{ textAlign: 'center', py: 4 }}>
        <CoffeeIcon sx={{ fontSize: 64, color: 'primary.main' }} />
        <Typography variant="h5" sx={{ mt: 1 }}>
          Nice work, take a {settings.breakMinutes || 5}-min break
        </Typography>
        {last && (
          <Typography color="text.secondary" sx={{ mt: 1 }}>
            {last.name}: {last.awarded}/{last.total} ({last.total ? Math.round((last.awarded / last.total) * 100) : 0}%) <DifficultyFace v={last.difficulty} />
          </Typography>
        )}
        <Divider sx={{ my: 3 }} />
        <Typography sx={{ mb: 2 }}>Up next: <b>{next?.name}</b></Typography>
        <Stack direction="row" spacing={1} justifyContent="center">
          <Button variant="outlined" onClick={() => setPhase('done')}>Stop for now</Button>
          <Button variant="contained" onClick={() => { setQIndex(0); setPhase('study'); }}>
            Start {next?.name}
          </Button>
        </Stack>
      </Box>
    );
  }

  // Done
  const grand = summaries.reduce(
    (a, s) => ({ awarded: a.awarded + s.awarded, total: a.total + s.total }),
    { awarded: 0, total: 0 },
  );
  return (
    <Box sx={{ textAlign: 'center', py: 4 }}>
      <CelebrationIcon sx={{ fontSize: 64, color: 'success.main' }} />
      <Typography variant="h5" sx={{ mt: 1 }}>Practice complete!</Typography>
      <Typography variant="h3" color="primary" sx={{ my: 1, fontWeight: 700 }}>
        {grand.awarded}<Typography component="span" variant="h5" color="text.secondary"> / {grand.total}</Typography>
      </Typography>
      {grand.awarded > 0 && (
        <Chip color="primary" variant="outlined" sx={{ fontWeight: 800, mb: 1 }}
          label={`+${xpForMarks(grand.awarded).toLocaleString()} XP`} />
      )}
      <Stack spacing={1} sx={{ mt: 2, maxWidth: 400, mx: 'auto', textAlign: 'left' }}>
        {summaries.map((s, i) => (
          <Card key={i}>
            <CardContent sx={{ py: 1.5, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Box>
                <Typography variant="body2" fontWeight={600}>{s.name}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {s.attempted} question{s.attempted !== 1 ? 's' : ''} attempted <DifficultyFace v={s.difficulty} />
                </Typography>
              </Box>
              <Chip
                label={`${s.total ? Math.round((s.awarded / s.total) * 100) : 0}%`}
                color={s.total && s.awarded / s.total >= 0.7 ? 'success' : s.awarded > 0 ? 'warning' : 'error'}
                variant="outlined"
              />
            </CardContent>
          </Card>
        ))}
      </Stack>

      {/* AI examiner review: what to improve + links to matching cards/notes */}
      {qResults.length >= 2 && session?.subs?.length > 0 && (
        <Box sx={{ maxWidth: 540, mx: 'auto' }}>
          <SessionReview
            results={qResults}
            subjectName={session.subs[0]?.subject?.course || session.subs[0]?.subject?.name || session.subs[0]?.name}
            subjectIds={[...new Set(session.subs.map((s) => s.subjectId))]}
            paperLabel={session.subs.length === 1 ? session.subs[0].name : null}
          />
        </Box>
      )}

      {/* The race is part of the win — crew standings straight after the paper */}
      <Box sx={{ maxWidth: 540, mx: 'auto' }}>
        <MiniLeaderboard sx={{ mt: 2 }} />
      </Box>
      <Stack direction="row" spacing={1} justifyContent="center" sx={{ mt: 3 }}>
        <Button variant="outlined" onClick={() => launchSession(session.subs)}>
          Try again
        </Button>
        <Button variant="contained"
          onClick={() => { setSession(null); setPhase('overview'); }}>
          Back to overview
        </Button>
      </Stack>
    </Box>
  );
}
