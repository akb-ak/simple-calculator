import { useMemo, useRef, useState } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Button, IconButton, Chip,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem,
  ToggleButtonGroup, ToggleButton, FormControlLabel, Switch, alpha,
  CircularProgress, Alert,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import PhotoCameraIcon from '@mui/icons-material/PhotoCamera';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import { useTheme } from '@mui/material/styles';
import dayjs from 'dayjs';
import { useData } from '../contexts/DataContext.jsx';
import { ConfirmDialog, EmptyState, SectionHeader } from '../components/common.jsx';
import { fmt, fmtNice } from '../lib/dates.js';
import { ASSESSMENT_LABELS } from '../lib/scheduler.js';
import { OTHER, subjectFields, entrySubjectName } from '../lib/timetableSubject.js';
import TaskList from '../components/TaskList.jsx';
import { aiVisionConfigured, extractTimetableFromImage } from '../lib/ai.js';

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

// Best-effort match of an OCR'd class name to one of the student's own
// subjects — exact first, then either name containing the other (so "Maths"
// matches "Mathematics" and vice versa). No match means it's a real timetable
// entry RevizeNAI doesn't revise (Games, Form), same as picking "Another
// subject…" by hand.
function matchSubject(name, subjects) {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return null;
  return subjects.find((s) => s.name.toLowerCase() === n)
    || subjects.find((s) => s.name.toLowerCase().includes(n) || n.includes(s.name.toLowerCase()))
    || null;
}

function dayIndex(name) {
  const i = DAYS.findIndex((d) => d.toLowerCase() === String(name || '').trim().toLowerCase());
  return i >= 0 && i <= 4 ? i : 0;
}

const isHHMM = (v) => /^\d{2}:\d{2}$/.test(v || '');

// ── Photo import dialog ──────────────────────────────────────────────────────
// Trello #497: photograph a printed or school-portal timetable instead of
// typing every lesson by hand. The model's read is never trusted silently —
// every row lands in an editable review list, same as PaperImporter does for
// scraped questions, before a single addLesson() call happens.
function PhotoImportDialog({ open, onClose, subjects, twoWeek, onImport }) {
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [rows, setRows] = useState(null); // null = nothing read yet

  const close = () => { setBusy(false); setErr(null); setRows(null); onClose(); };
  const pick = () => { setErr(null); fileRef.current?.click(); };

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-picking the same file
    if (!file) return;
    if (!file.type.startsWith('image/')) { setErr('Please choose an image.'); return; }
    setBusy(true); setErr(null);
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(new Error('Could not read the image.'));
        r.readAsDataURL(file);
      });
      const found = await extractTimetableFromImage(dataUrl);
      const mapped = found.map((r) => {
        const match = matchSubject(r.subject, subjects);
        return {
          day: dayIndex(r.day),
          startTime: isHHMM(r.startTime) ? r.startTime : '09:00',
          endTime: isHHMM(r.endTime) ? r.endTime : '10:00',
          subjectId: match ? match.id : OTHER,
          custom: match ? '' : String(r.subject || '').trim(),
          room: r.room ? String(r.room).trim() : '',
          week: twoWeek && (r.week === 'A' || r.week === 'B') ? r.week : 'Both',
        };
      });
      if (!mapped.length) setErr('No lessons were found in that photo.');
      else setRows(mapped);
    } catch (e2) {
      setErr(e2.message || 'Could not read that photo.');
    } finally {
      setBusy(false);
    }
  };

  const updateRow = (i, patch) => setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const removeRow = (i) => setRows((prev) => prev.filter((_, idx) => idx !== i));

  const confirm = () => {
    onImport(rows.map((r) => ({
      ...subjectFields(r.subjectId, r.custom.trim() || 'Lesson'),
      day: r.day, week: r.week, startTime: r.startTime, endTime: r.endTime,
      room: r.room.trim() || null,
    })));
    close();
  };

  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="sm" scroll="paper">
      <DialogTitle>Import timetable from a photo</DialogTitle>
      <DialogContent dividers>
        {!rows ? (
          <Stack spacing={1.5} alignItems="flex-start">
            <Typography variant="body2" color="text.secondary">
              Take or choose a photo of your printed or school-portal timetable. You'll get to
              check and fix every lesson before anything is added — it's read by AI and can get a
              day, time or subject wrong.
            </Typography>
            <input ref={fileRef} type="file" accept="image/*" capture="environment" aria-hidden="true"
              style={{ display: 'none' }} onChange={onFile} />
            <Button variant="contained"
              startIcon={busy ? <CircularProgress size={14} color="inherit" /> : <PhotoCameraIcon />}
              onClick={pick} disabled={busy}>
              {busy ? 'Reading photo…' : 'Choose photo'}
            </Button>
            {err && <Alert severity="error" sx={{ width: '100%' }}>{err}</Alert>}
          </Stack>
        ) : (
          <Stack spacing={1.5}>
            <Typography variant="body2" color="text.secondary">
              Found {rows.length} lesson{rows.length === 1 ? '' : 's'}. Check each one and remove
              anything that isn't a real lesson.
            </Typography>
            {rows.map((r, i) => (
              <Stack key={i} spacing={1} sx={{ p: 1.25, border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <TextField select size="small" label="Day" value={r.day} sx={{ minWidth: 130 }}
                    onChange={(e) => updateRow(i, { day: Number(e.target.value) })}>
                    {SCHOOL_DAYS.map((d) => <MenuItem key={d} value={d}>{DAYS[d]}</MenuItem>)}
                  </TextField>
                  <Box sx={{ flex: 1 }} />
                  <IconButton size="small" aria-label="Remove this lesson" onClick={() => removeRow(i)}>
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </Stack>
                <SubjectField subjects={subjects} subjectId={r.subjectId} custom={r.custom}
                  onSubjectId={(v) => updateRow(i, { subjectId: v })} onCustom={(v) => updateRow(i, { custom: v })} />
                <Stack direction="row" spacing={1.5}>
                  <TextField label="Starts" type="time" size="small" fullWidth InputLabelProps={{ shrink: true }}
                    value={r.startTime} onChange={(e) => updateRow(i, { startTime: e.target.value })} />
                  <TextField label="Ends" type="time" size="small" fullWidth InputLabelProps={{ shrink: true }}
                    value={r.endTime} onChange={(e) => updateRow(i, { endTime: e.target.value })} />
                </Stack>
                <TextField label="Room (optional)" size="small" fullWidth
                  value={r.room} onChange={(e) => updateRow(i, { room: e.target.value })} />
              </Stack>
            ))}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>Cancel</Button>
        {rows && (
          <Button variant="contained" disabled={!rows.length} onClick={confirm}>
            Add {rows.length} lesson{rows.length === 1 ? '' : 's'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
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
  const [importOpen, setImportOpen] = useState(false);
  // The delete icon sits permanently visible on touch (Trello #527/#526) with
  // no hover to catch an accidental tap, so a one-tap delete here is a real
  // data-loss risk on mobile — the same shape of problem the Crew page's
  // Remove Friend already got a confirm/secondary-menu fix for (`4338ad9`).
  const [deleteLessonTarget, setDeleteLessonTarget] = useState(null); // { id, name }

  // Sequential so each addLesson's setLessons update lands before the next
  // one reads the previous state, rather than racing a dozen POSTs at once.
  const importLessons = async (rows) => {
    for (const row of rows) await addLesson(row); // eslint-disable-line no-await-in-loop
  };

  const subjectById = useMemo(
    () => Object.fromEntries(subjects.map((s) => [s.id, s])), [subjects]);

  // Lessons for the week being viewed. 'Both' always shows; A/B only in their week.
  // DAYS is Monday-first; dayjs().day() is Sunday-first. Weekends land
  // outside SCHOOL_DAYS and simply highlight nothing, which is correct.
  const todayIdx = dayjs().day() - 1;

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
      <Typography variant="h4" sx={{ fontWeight: 800, mb: 3, fontSize: { xs: '1.75rem', sm: '2.125rem' } }}>School</Typography>


      {/* ── Timetable ── */}
      <SectionHeader action={(
        <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
          {aiVisionConfigured() && (
            <Button size="small" startIcon={<PhotoCameraIcon fontSize="small" />} onClick={() => setImportOpen(true)}>
              Import from photo
            </Button>
          )}
          <FormControlLabel
            control={<Switch size="small" checked={twoWeek}
              onChange={(e) => saveSettings({ twoWeekTimetable: e.target.checked })} />}
            label={<Typography variant="caption" color="text.secondary">Two-week (A/B)</Typography>} />
        </Stack>
      )}>Timetable</SectionHeader>

      {twoWeek && (
        <ToggleButtonGroup exclusive fullWidth size="small" value={activeWeek} sx={{ mb: 2 }}
          onChange={(_, v) => v && setActiveWeek(v)}>
          <ToggleButton value="A">Week A</ToggleButton>
          <ToggleButton value="B">Week B</ToggleButton>
        </ToggleButtonGroup>
      )}

      {/* A timetable is a grid, so on a screen wide enough it is drawn as one
          (Trello #527). Five stacked cards meant scrolling to answer "what do
          I have on Thursday?", which is the one question this page exists to
          answer. Below md it stacks, because five columns on a phone is four
          too many. */}
      <Box sx={{ display: 'grid', gap: 1.5, mb: 4,
        gridTemplateColumns: { xs: '1fr', md: 'repeat(5, minmax(0, 1fr))' } }}>
        {SCHOOL_DAYS.map((d) => (
          <Card key={d} variant="outlined" sx={{
            // Today is the column the student actually needs; on a Tuesday
            // every other day is reference material.
            ...(d === todayIdx && {
              borderColor: 'primary.main',
              bgcolor: (t) => alpha(t.palette.primary.main, 0.04),
            }),
          }}>
            <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
              <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: byDay[d].length ? 1 : 0 }}>
                <Typography variant="subtitle2"
                  sx={{ color: d === todayIdx ? 'primary.main' : 'inherit' }}>
                  {DAYS[d]}
                </Typography>
                <IconButton size="small" aria-label={`Add a lesson on ${DAYS[d]}`}
                  onClick={() => setLessonFor(d)}><AddIcon fontSize="small" /></IconButton>
              </Stack>

              {byDay[d].length === 0 ? (
                <Typography variant="caption" color="text.disabled">—</Typography>
              ) : (
                <Stack spacing={0.75}>
                  {byDay[d].map((l) => {
                    const subj = subjectById[l.subjectId];
                    const colour = subj?.colour || theme.palette.primary.main;
                    return (
                      // One delete icon per lesson meant ~30 of them on screen
                      // at once, all competing with the thing you came to read
                      // (Trello #527/#526). It now appears on hover, and stays
                      // permanently visible on touch, where there is no hover.
                      <Box key={l.id}
                        sx={{ borderLeft: `3px solid ${colour}`, pl: 1.25, pr: 0.5, py: 0.5,
                          bgcolor: alpha(colour, 0.06), borderRadius: 1.5,
                          display: 'flex', alignItems: 'center', gap: 0.75,
                          '& .lesson-del': {
                            opacity: { xs: 1, md: 0 },
                            transition: 'opacity .12s',
                          },
                          '&:hover .lesson-del, &:focus-within .lesson-del': { opacity: 1 },
                        }}>
                        <Typography variant="caption" sx={{ fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                          {l.startTime}
                        </Typography>
                        <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap
                          title={entrySubjectName(l, subjectById)}>
                          {entrySubjectName(l, subjectById)}
                        </Typography>
                        {l.room && <Typography variant="caption" color="text.secondary" noWrap>{l.room}</Typography>}
                        {twoWeek && l.week !== 'Both' && <Chip size="small" label={l.week} />}
                        <IconButton className="lesson-del" size="small" aria-label={`Delete ${entrySubjectName(l, subjectById)} lesson`}
                          onClick={() => setDeleteLessonTarget({ id: l.id, name: entrySubjectName(l, subjectById) })} sx={{ flexShrink: 0 }}>
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      </Box>
                    );
                  })}
                </Stack>
              )}
            </CardContent>
          </Card>
        ))}
      </Box>

      {/* ── Homework & coursework ──────────────────────────────────────────
          The Today plan links its homework step here ("Open School"), and
          Home's LATER list hides anything already a step in today's plan
          (Trello #510) — so this is the one place every open task is always
          listed, whether or not today's plan happened to pick it up. */}
      <SectionHeader>Homework &amp; coursework</SectionHeader>
      <Box sx={{ mb: 4 }}>
        <TaskList />
      </Box>

      {/* ── Assessments ── */}
      <SectionHeader action={
        <Button size="small" startIcon={<AddIcon />} onClick={() => setAssessOpen(true)}>Add</Button>
      }>Coming up</SectionHeader>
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
      <PhotoImportDialog open={importOpen} subjects={subjects} twoWeek={twoWeek}
        onImport={importLessons} onClose={() => setImportOpen(false)} />

      <ConfirmDialog open={!!deleteLessonTarget}
        title={`Delete ${deleteLessonTarget?.name || 'this lesson'}?`}
        onConfirm={() => deleteLesson(deleteLessonTarget.id)}
        onClose={() => setDeleteLessonTarget(null)} />
    </Box>
  );
}
