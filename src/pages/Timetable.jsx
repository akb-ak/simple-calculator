import { useMemo, useState } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Button, IconButton, Chip,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem,
  ToggleButtonGroup, ToggleButton, FormControlLabel, Switch, alpha,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import { useTheme } from '@mui/material/styles';
import dayjs from 'dayjs';
import { useData } from '../contexts/DataContext.jsx';
import { EmptyState } from '../components/common.jsx';
import { fmt, fmtNice } from '../lib/dates.js';
import { ASSESSMENT_LABELS } from '../lib/scheduler.js';
import { OTHER, subjectFields, entrySubjectName } from '../lib/timetableSubject.js';
import TaskList from '../components/TaskList.jsx';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SCHOOL_DAYS = [0, 1, 2, 3, 4];

const KINDS = [
  { value: 'class_test', label: 'Class test' },
  { value: 'mock', label: 'Mock' },
  { value: 'module', label: 'Module exam' },
  { value: 'final', label: 'Final exam' },
];

// Subjects you study in RevizeNAI, plus anything else you're timetabled for.
// A school week has classes nobody revises here (games, form, an EPQ), and a
// timetable missing them isn't your timetable (Trello #224). Those entries are
// a name only: no revision, no scheduling, they just show up where they belong.
function SubjectField({ subjects, subjectId, custom, onSubjectId, onCustom, label = 'Subject' }) {
  return (
    <>
      <TextField select label={label} value={subjectId} fullWidth
        onChange={(e) => onSubjectId(e.target.value)}>
        {subjects.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
        <MenuItem value={OTHER}>Another subject…</MenuItem>
      </TextField>
      {subjectId === OTHER && (
        <TextField label="Subject name" size="small" fullWidth value={custom}
          // autoFocus alone loses the race: the select puts focus back on
          // itself as its menu closes, so the field has to claim it after.
          inputRef={(el) => el && setTimeout(() => el.focus(), 0)}
          onChange={(e) => onCustom(e.target.value)}
          placeholder="e.g. Games, Form class, EPQ"
          helperText="A class you don't revise in RevizeNAI. It appears here only." />
      )}
    </>
  );
}

// ── Lesson dialog ─────────────────────────────────────────────────────────────
function LessonDialog({ open, onClose, onSave, subjects, day, twoWeek }) {
  const [subjectId, setSubjectId] = useState('');
  const [custom, setCustom] = useState('');
  const [week, setWeek] = useState('Both');
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [room, setRoom] = useState('');

  const reset = () => {
    setSubjectId(''); setCustom(''); setWeek('Both'); setStartTime('09:00'); setEndTime('10:00'); setRoom('');
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Add lesson · {DAYS[day] || ''}</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ mt: 1 }}>
          <SubjectField subjects={subjects} subjectId={subjectId} custom={custom}
            onSubjectId={setSubjectId} onCustom={setCustom} />

          {twoWeek && (
            <Box>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                Which week?
              </Typography>
              <ToggleButtonGroup exclusive fullWidth size="small" value={week}
                onChange={(_, v) => v && setWeek(v)}>
                <ToggleButton value="A">Week A</ToggleButton>
                <ToggleButton value="B">Week B</ToggleButton>
                <ToggleButton value="Both">Both</ToggleButton>
              </ToggleButtonGroup>
            </Box>
          )}

          <Stack direction="row" spacing={1.5}>
            <TextField label="Starts" type="time" size="small" fullWidth
              InputLabelProps={{ shrink: true }}
              value={startTime} onChange={(e) => setStartTime(e.target.value)} />
            <TextField label="Ends" type="time" size="small" fullWidth
              InputLabelProps={{ shrink: true }}
              value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          </Stack>

          <TextField label="Room (optional)" size="small" fullWidth
            value={room} onChange={(e) => setRoom(e.target.value)} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => { reset(); onClose(); }}>Cancel</Button>
        <Button variant="contained"
          disabled={!subjectId || (subjectId === OTHER && !custom.trim())} onClick={() => {
            onSave({ ...subjectFields(subjectId, custom), day, week: twoWeek ? week : 'Both',
              startTime, endTime, room: room.trim() || null });
            reset();
            onClose();
          }}>Add</Button>
      </DialogActions>
    </Dialog>
  );
}

// ── Assessment dialog ─────────────────────────────────────────────────────────
function AssessmentDialog({ open, onClose, onSave, subjects }) {
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [custom, setCustom] = useState('');
  const [unit, setUnit] = useState('');
  const [date, setDate] = useState(null);
  const [kind, setKind] = useState('class_test');

  const units = subjects.find((s) => s.id === subjectId)?.units || [];
  const reset = () => {
    setTitle(''); setSubjectId(''); setCustom(''); setUnit(''); setDate(null); setKind('class_test');
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Add assessment</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ mt: 1 }}>
          <TextField label="What is it?" placeholder="e.g. Cells topic test" fullWidth autoFocus
            value={title} onChange={(e) => setTitle(e.target.value)} />

          <SubjectField subjects={subjects} subjectId={subjectId} custom={custom}
            onSubjectId={(v) => { setSubjectId(v); setUnit(''); }} onCustom={setCustom} />

          <TextField select label="Kind" value={kind} fullWidth
            onChange={(e) => setKind(e.target.value)}>
            {KINDS.map((k) => <MenuItem key={k.value} value={k.value}>{k.label}</MenuItem>)}
          </TextField>

          {units.length > 0 && (
            <TextField select label="Unit (optional)" value={unit} fullWidth
              helperText="Leave blank if it covers the whole subject"
              onChange={(e) => setUnit(e.target.value)}>
              <MenuItem value="">Whole subject</MenuItem>
              {units.map((u) => <MenuItem key={u.id} value={u.name}>{u.name}</MenuItem>)}
            </TextField>
          )}

          <DatePicker label="Date" value={date ? dayjs(date) : null} minDate={dayjs()}
            onChange={(v) => setDate(v ? fmt(v) : null)} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => { reset(); onClose(); }}>Cancel</Button>
        <Button variant="contained"
          disabled={!title.trim() || !subjectId || !date || (subjectId === OTHER && !custom.trim())}
          onClick={() => {
            onSave({ title: title.trim(), ...subjectFields(subjectId, custom),
              unit: unit || null, date, kind });
            reset();
            onClose();
          }}>Add</Button>
      </DialogActions>
    </Dialog>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────
/**
 * The school week: lessons and interim assessments. Distinct from Planner,
 * which forecasts revision — this is what the school itself has fixed.
 */
export default function Timetable() {
  const theme = useTheme();
  const {
    subjects, lessons, assessments, settings, saveSettings,
    addLesson, deleteLesson, addAssessment, deleteAssessment,
  } = useData();

  const twoWeek = !!settings.twoWeekTimetable;
  const [activeWeek, setActiveWeek] = useState('A');
  const [lessonFor, setLessonFor] = useState(null); // day index
  const [assessOpen, setAssessOpen] = useState(false);

  const subjectById = useMemo(
    () => Object.fromEntries(subjects.map((s) => [s.id, s])), [subjects]);

  // Lessons for the week being viewed. 'Both' always shows; A/B only in their week.
  const byDay = useMemo(() => {
    const out = {};
    for (const d of SCHOOL_DAYS) out[d] = [];
    for (const l of lessons) {
      if (twoWeek && l.week !== 'Both' && l.week !== activeWeek) continue;
      if (out[l.day]) out[l.day].push(l);
    }
    for (const d of SCHOOL_DAYS) out[d].sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));
    return out;
  }, [lessons, twoWeek, activeWeek]);

  const upcoming = useMemo(() => {
    const today = dayjs().startOf('day');
    return [...assessments]
      .filter((a) => a.date && !dayjs(a.date).isBefore(today))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [assessments]);

  return (
    <Box sx={{ pb: 10 }}>
      <Typography variant="h4" sx={{ fontWeight: 800, mb: 0.5, fontSize: { xs: '1.75rem', sm: '2.125rem' } }}>School</Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        Your timetable and the tests that are actually coming up.
      </Typography>

      {/* ── Timetable ── */}
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1.5 }}>
        <Typography variant="subtitle2">Timetable</Typography>
        <FormControlLabel
          control={<Switch size="small" checked={twoWeek}
            onChange={(e) => saveSettings({ twoWeekTimetable: e.target.checked })} />}
          label={<Typography variant="caption" color="text.secondary">Two-week (A/B)</Typography>} />
      </Stack>

      {twoWeek && (
        <ToggleButtonGroup exclusive fullWidth size="small" value={activeWeek} sx={{ mb: 2 }}
          onChange={(_, v) => v && setActiveWeek(v)}>
          <ToggleButton value="A">Week A</ToggleButton>
          <ToggleButton value="B">Week B</ToggleButton>
        </ToggleButtonGroup>
      )}

      <Stack spacing={1.5} sx={{ mb: 4 }}>
        {SCHOOL_DAYS.map((d) => (
          <Card key={d} variant="outlined">
            <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
              <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: byDay[d].length ? 1 : 0 }}>
                <Typography variant="subtitle2">{DAYS[d]}</Typography>
                <IconButton size="small" aria-label="Add a lesson" onClick={() => setLessonFor(d)}><AddIcon fontSize="small" /></IconButton>
              </Stack>

              {byDay[d].length === 0 ? (
                <Typography variant="caption" color="text.secondary">
                  No lessons, add whenever you are ready.
                </Typography>
              ) : (
                <Stack spacing={0.75}>
                  {byDay[d].map((l) => {
                    const subj = subjectById[l.subjectId];
                    const colour = subj?.colour || theme.palette.primary.main;
                    return (
                      <Stack key={l.id} direction="row" alignItems="center" spacing={1}
                        flexWrap="wrap" useFlexGap
                        sx={{ borderLeft: `3px solid ${colour}`, pl: 1.25, py: 0.5,
                          bgcolor: alpha(colour, 0.06), borderRadius: 1 }}>
                        <Typography variant="caption" sx={{ fontVariantNumeric: 'tabular-nums', minWidth: 88, flexShrink: 0 }}>
                          {l.startTime}–{l.endTime}
                        </Typography>
                        <Typography variant="body2" sx={{ flex: 1, minWidth: 88 }} noWrap>
                          {entrySubjectName(l, subjectById)}
                        </Typography>
                        {l.room && <Chip size="small" variant="outlined" label={l.room} />}
                        {twoWeek && l.week !== 'Both' && <Chip size="small" label={l.week} />}
                        <IconButton size="small" aria-label="Delete lesson" onClick={() => deleteLesson(l.id)}>
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      </Stack>
                    );
                  })}
                </Stack>
              )}
            </CardContent>
          </Card>
        ))}
      </Stack>

      {/* ── Homework & coursework ──────────────────────────────────────────
          The Today plan links its homework step here ("Open School"), and
          Home's LATER list hides anything already a step in today's plan
          (Trello #510) — so this is the one place every open task is always
          listed, whether or not today's plan happened to pick it up. */}
      <Typography variant="subtitle2" sx={{ mb: 1.5 }}>Homework &amp; coursework</Typography>
      <Box sx={{ mb: 4 }}>
        <TaskList />
      </Box>

      {/* ── Assessments ── */}
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1.5 }}>
        <Typography variant="subtitle2">Coming up</Typography>
        <Button size="small" startIcon={<AddIcon />} onClick={() => setAssessOpen(true)}>Add</Button>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        Class tests and mocks pull their topics forward in your daily queue.
      </Typography>

      {upcoming.length === 0 ? (
        <EmptyState title="Nothing scheduled"
          subtitle="Add class tests, mocks and module exams so revision arrives before them, not after." />
      ) : (
        <Stack spacing={1}>
          {upcoming.map((a) => {
            const days = dayjs(a.date).startOf('day').diff(dayjs().startOf('day'), 'day');
            return (
              <Card key={a.id} variant="outlined">
                <CardContent sx={{ py: 1.25, '&:last-child': { pb: 1.25 } }}>
                  <Stack direction="row" alignItems="center" spacing={1}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" noWrap>{a.title}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {entrySubjectName(a, subjectById)}
                        {a.unit ? ` · ${a.unit}` : ''} · {fmtNice(a.date)}
                      </Typography>
                    </Box>
                    <Chip size="small" label={ASSESSMENT_LABELS[a.kind] || 'Test'} />
                    <Chip size="small" color={days <= 7 ? 'error' : 'default'}
                      variant={days <= 7 ? 'filled' : 'outlined'}
                      label={days === 0 ? 'Today' : `${days}d`} />
                    <IconButton size="small" aria-label="Delete assessment" onClick={() => deleteAssessment(a.id)}>
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  </Stack>
                </CardContent>
              </Card>
            );
          })}
        </Stack>
      )}

      <LessonDialog open={lessonFor !== null} day={lessonFor ?? 0} twoWeek={twoWeek}
        subjects={subjects} onSave={addLesson} onClose={() => setLessonFor(null)} />
      <AssessmentDialog open={assessOpen} subjects={subjects}
        onSave={addAssessment} onClose={() => setAssessOpen(false)} />
    </Box>
  );
}
