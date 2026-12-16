import { useEffect, useMemo, useState } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Button, IconButton, Chip,
  Accordion, AccordionSummary, AccordionDetails, Dialog, DialogTitle,
  DialogContent, DialogActions, TextField, Autocomplete, Slider,
  ToggleButtonGroup, ToggleButton, Tooltip, MenuItem, Divider,
  FormControlLabel, Switch,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/Edit';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';

// Exam dates are months away, and the picker opened on a day grid for the
// CURRENT month — so reaching May or June from autumn meant tapping the
// chevron once per month, for every subject and every unit. The 90-day
// analytics caught it as "Next month", 99 clicks across 10 visits, and 34 in a
// single visit to the profile page: somebody setting their exams up and
// walking there a month at a time (Trello #506).
//
// Opening on the month grid makes it one tap for the month and one for the
// day, with the year a tap away in the same header — rather than six chevrons
// each way. Applied to exam dates only; TaskList's due dates are near-term and
// a day grid is right for those.
const EXAM_DATE_VIEWS = { views: ['year', 'month', 'day'], openTo: 'month' };
import dayjs from 'dayjs';
import { useData } from '../contexts/DataContext.jsx';
import { CCEA_SUBJECTS, LEVELS, TIERS, findCatalogSubject, DA_SUBJECT, DA_SCIENCES, isDoubleAward } from '../data/cceaSubjects.js';
import { DifficultyChip, TierChip, EmptyState, ConfirmDialog } from './common.jsx';
import { fmtNice, fmt } from '../lib/dates.js';
import { compareUnits, cleanTopicLabel } from '../lib/units.js';
import { subjectStage, unitStage } from '../lib/stage.js';

const COLOURS = ['#C6F432', '#48E5F2', '#FF5CE1', '#FFA62E', '#FF4D5E', '#4DF2A6', '#8C7BFF', '#F2E14D'];

// ── Add subject dialog ────────────────────────────────────────────────────────
export function SubjectDialog({ open, onClose, onSave }) {
  const [level, setLevel] = useState('GCSE');
  const [name, setName] = useState(null);
  const [tier, setTier] = useState('Higher');
  const [examDate, setExamDate] = useState(null);
  const [daSciences, setDaSciences] = useState(() => new Set(DA_SCIENCES));
  const cat = findCatalogSubject(level, name);
  const da = isDoubleAward(name);

  const reset = () => { setLevel('GCSE'); setName(null); setTier('Higher'); setExamDate(null); setDaSciences(new Set(DA_SCIENCES)); };
  const toggleSci = (sci) => setDaSciences((prev) => {
    const next = new Set(prev);
    if (next.has(sci)) next.delete(sci); else next.add(sci);
    return next;
  });

  const canAdd = !!name && (!da || daSciences.size > 0);

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Add subject</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ mt: 1 }}>
          <ToggleButtonGroup exclusive fullWidth value={level}
            onChange={(_, v) => { if (v) { setLevel(v); setName(null); } }}>
            {LEVELS.map((l) => <ToggleButton key={l} value={l}>{l}</ToggleButton>)}
          </ToggleButtonGroup>

          <Autocomplete
            freeSolo
            options={CCEA_SUBJECTS[level].map((s) => s.name)}
            value={name}
            onChange={(_, v) => setName(v)}
            onInputChange={(_, v) => setName(v)}
            renderInput={(p) => <TextField {...p} label="CCEA subject" placeholder="Start typing…" />}
          />

          {da && (
            <Box>
              <Typography variant="body2" sx={{ mb: 0.5 }}>Which sciences? (each becomes its own subject)</Typography>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {DA_SCIENCES.map((sci) => (
                  <Chip key={sci} label={sci} onClick={() => toggleSci(sci)}
                    color={daSciences.has(sci) ? 'primary' : 'default'}
                    variant={daSciences.has(sci) ? 'filled' : 'outlined'} />
                ))}
              </Stack>
            </Box>
          )}

          {(cat?.tiered || da) && (
            <Box>
              <Typography variant="body2" sx={{ mb: 0.5 }}>Tier</Typography>
              <ToggleButtonGroup exclusive fullWidth value={tier} onChange={(_, v) => v && setTier(v)}>
                {TIERS.map((t) => <ToggleButton key={t} value={t}>{t}</ToggleButton>)}
              </ToggleButtonGroup>
            </Box>
          )}

          <DatePicker {...EXAM_DATE_VIEWS} label="Exam date (or add units below)" value={examDate ? dayjs(examDate) : null}
            minDate={dayjs()} onChange={(v) => setExamDate(v)} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!canAdd}
          onClick={() => {
            onSave({
              name, level,
              tier: (cat?.tiered || da) ? tier : null,
              examDate: examDate ? fmt(examDate) : null,
              colour: COLOURS[Math.floor(Math.random() * COLOURS.length)],
              daSciences: da ? [...daSciences] : null,
            });
            reset(); onClose();
          }}>Add</Button>
      </DialogActions>
    </Dialog>
  );
}

// ── Edit subject dialog (exam date + units) ───────────────────────────────────
function SubjectEditDialog({ open, onClose, subject, onSave }) {
  const [examDate, setExamDate] = useState(null);
  const [units, setUnits] = useState([]);
  const [targetGrade, setTargetGrade] = useState('');
  const [workingGrade, setWorkingGrade] = useState('');
  // '' = work it out from the unit dates; 'AS'/'A2' pin it.
  const [stage, setStage] = useState('');

  useEffect(() => {
    if (open && subject) {
      setExamDate(subject.examDate || null);
      setUnits(subject.units ? [...subject.units].sort((a, b) => compareUnits(a.name, b.name)).map((u) => ({ ...u })) : []);
      setTargetGrade(subject.targetGrade || '');
      setWorkingGrade(subject.workingGrade || '');
      setStage(subject.stage || '');
    }
  }, [open, subject]);

  const isALevel = subject?.level === 'A-level' && units.some((u) => unitStage(u.name));
  const derivedStage = subjectStage({ ...subject, units, stage: '' });

  const setUnit = (idx, patch) =>
    setUnits((prev) => prev.map((u, i) => i === idx ? { ...u, ...patch } : u));

  const addUnit = () =>
    setUnits((prev) => [...prev, { id: `unit-${Date.now()}`, name: `Unit ${prev.length + 1}`, examDate: null }]);

  const removeUnit = (idx) => setUnits((prev) => prev.filter((_, i) => i !== idx));

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Edit {subject?.name}</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ mt: 1 }}>
          {/* Free text rather than a fixed list — CCEA grades vary by level
              (A*–G, 9–1, C*) and students know their own school's wording. */}
          <Stack direction="row" spacing={1.5}>
            <TextField size="small" label="Target grade" placeholder="e.g. A" fullWidth
              value={targetGrade} onChange={(e) => setTargetGrade(e.target.value)} />
            <TextField size="small" label="Working at" placeholder="e.g. C" fullWidth
              value={workingGrade} onChange={(e) => setWorkingGrade(e.target.value)} />
          </Stack>

          {units.length === 0 && (
            <DatePicker {...EXAM_DATE_VIEWS} label="Exam date"
              value={examDate ? dayjs(examDate) : null}
              onChange={(v) => setExamDate(v ? fmt(v) : null)} />
          )}

          {isALevel && (
            <Box>
              <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>Which year are you on?</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                AS hides A2 cards, topics and papers until you get there, so first-year
                revision isn't competing with a paper you sit next year.
              </Typography>
              <ToggleButtonGroup exclusive size="small" value={stage}
                onChange={(_, v) => setStage(v ?? '')} aria-label="Course year">
                <ToggleButton value="">Work it out for me</ToggleButton>
                <ToggleButton value="AS">AS only</ToggleButton>
                <ToggleButton value="A2">AS + A2</ToggleButton>
              </ToggleButtonGroup>
              {!stage && (
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.75 }}>
                  Currently showing <strong>{derivedStage === 'A2' ? 'AS + A2' : 'AS only'}</strong>,
                  {' '}from your unit dates. Date an A2 unit or mark your AS exams sat and A2 unlocks itself.
                </Typography>
              )}
            </Box>
          )}

          {units.length > 0 && (
            <Box>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                Per-unit exam dates, topics assigned to a unit use that unit's date for scheduling.
              </Typography>
              <Stack spacing={1.5}>
                {units.map((u, idx) => (
                  <Box key={u.id} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5 }}>
                    <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
                      <TextField size="small" label="Unit name" value={u.name} sx={{ flex: 1 }}
                        onChange={(e) => setUnit(idx, { name: e.target.value })} />
                      <IconButton size="small" aria-label="Remove unit" onClick={() => removeUnit(idx)}>
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </Stack>
                    <DatePicker {...EXAM_DATE_VIEWS} label="Exam date" slotProps={{ textField: { size: 'small', fullWidth: true,
                        helperText: u.examSource === 'ccea-timetable' ? 'From CCEA timetable, change to override' : undefined } }}
                      value={u.examDate ? dayjs(u.examDate) : null}
                      onChange={(v) => setUnit(idx, { examDate: v ? fmt(v) : null, examSource: null })} />
                    <FormControlLabel
                      sx={{ mt: 0.5 }}
                      control={<Switch size="small" checked={!!u.examComplete}
                        onChange={(e) => setUnit(idx, { examComplete: e.target.checked })} />}
                      label={
                        <Typography variant="caption" color="text.secondary">
                          {u.examComplete ? 'Sat, no longer revised' : 'Mark exam as sat'}
                        </Typography>
                      } />
                  </Box>
                ))}
              </Stack>
            </Box>
          )}

          <Button startIcon={<AddIcon />} size="small" onClick={addUnit}>
            {units.length === 0 ? 'Add units (e.g. Unit 1 / Unit 2)' : 'Add another unit'}
          </Button>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={() => {
          onSave({
            examDate: units.length === 0 ? (examDate || null) : null,
            units: units.length > 0 ? units : [],
            stage: stage || null,
            targetGrade: targetGrade.trim() || null,
            workingGrade: workingGrade.trim() || null,
          });
          onClose();
        }}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

// ── Topic dialog ──────────────────────────────────────────────────────────────
function TopicDialog({ open, onClose, onSave, subject, initial }) {
  const { settings } = useData();
  const [name, setName] = useState('');
  const [difficulty, setDifficulty] = useState(settings.defaultDifficulty);
  const [examDate, setExamDate] = useState(null);
  const [unit, setUnit] = useState('');

  const subjectUnits = subject?.units || [];

  useEffect(() => {
    if (open) {
      setName(initial?.name || '');
      setDifficulty(initial?.difficulty || settings.defaultDifficulty);
      setUnit(initial?.unit || '');
      // Derive initial exam date: from initial topic, then from matching unit, then subject
      const initUnit = initial?.unit || '';
      const matchedUnit = subjectUnits.find((u) => u.name === initUnit);
      setExamDate(initial?.examDate || matchedUnit?.examDate || subject?.examDate || null);
    }
  }, [open]); // eslint-disable-line

  // When unit changes, auto-fill exam date from that unit
  const handleUnitChange = (unitName) => {
    setUnit(unitName);
    const matched = subjectUnits.find((u) => u.name === unitName);
    if (matched?.examDate) setExamDate(matched.examDate);
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>{initial ? 'Edit topic' : `Add topic to ${subject?.name}`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ mt: 1 }}>
          <TextField label="Topic name" value={name} autoFocus
            onChange={(e) => setName(e.target.value)} />

          {subjectUnits.length > 0 ? (
            <TextField select size="small" label="Unit" value={unit}
              onChange={(e) => handleUnitChange(e.target.value)}>
              <MenuItem value="">No unit</MenuItem>
              {subjectUnits.map((u) => (
                <MenuItem key={u.id} value={u.name}>{u.name}{u.examDate ? ` · ${fmtNice(u.examDate)}` : ''}</MenuItem>
              ))}
            </TextField>
          ) : (
            <TextField size="small" label="Unit (optional, e.g. Unit 1)" value={unit}
              onChange={(e) => setUnit(e.target.value)}
              helperText="Used to group topics and filter scheduling by exam date" />
          )}

          <Box>
            <Typography variant="body2">Difficulty: <b>{difficulty}</b></Typography>
            <Slider value={difficulty} min={1} max={5} step={1} marks
              onChange={(_, v) => setDifficulty(v)} />
          </Box>

          <DatePicker {...EXAM_DATE_VIEWS} label={unit ? 'Exam date (auto-filled from unit)' : 'Exam date (overrides subject)'}
            value={examDate ? dayjs(examDate) : null} minDate={dayjs()}
            onChange={(v) => setExamDate(v ? fmt(v) : null)} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!name.trim()}
          onClick={() => { onSave({ name: name.trim(), difficulty, examDate, unit: unit.trim() || null }); onClose(); }}>
          Save
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ── Main subject manager ──────────────────────────────────────────────────────
export default function SubjectManager() {
  const {
    subjects, topics, addSubject, updateSubject, deleteSubject,
    addTopic, updateTopic, deleteTopic, clearAutoTopics, seedTopicsForSubject,
  } = useData();
  const [subjectDlg, setSubjectDlg] = useState(false);
  const [editDlg, setEditDlg] = useState(null);   // subject being edited
  const [topicDlg, setTopicDlg] = useState(null); // { subject, topic? }
  const [deleteSubj, setDeleteSubj] = useState(null); // subject pending deletion

  const topicsBySubject = useMemo(() => {
    const m = {};
    for (const t of topics) (m[t.subjectId] = m[t.subjectId] || []).push(t);
    return m;
  }, [topics]);

  const handleAddSubject = async (data) => {
    const descriptors = isDoubleAward(data.name)
      ? (data.daSciences || []).map((sci) => ({
          name: `${sci} (Double Award)`, level: data.level, tier: data.tier || 'Higher', tiered: true,
          course: DA_SUBJECT, subSubject: sci, examDate: data.examDate, colour: data.colour,
        }))
      : [data];
    for (const d of descriptors) {
      const ref = await addSubject(d);
      seedTopicsForSubject({
        subjectId: ref.id, name: d.name, level: d.level, tier: d.tier, examDate: d.examDate,
      });
    }
  };

  // Group topics by unit (topics with no unit go under null key).
  const groupByUnit = (list) => {
    const m = new Map();
    for (const t of list) {
      const key = t.unit || null;
      if (!m.has(key)) m.set(key, []);
      m.get(key).push(t);
    }
    return m;
  };

  return (
    <Box>
      <Button variant="contained" startIcon={<AddIcon />} sx={{ mb: 2 }}
        onClick={() => setSubjectDlg(true)}>Add subject</Button>

      {subjects.length === 0 && (
        <EmptyState icon="📘" title="No subjects yet"
          subtitle="Add a CCEA GCSE or A-level subject and its topics appear automatically." />
      )}

      <Stack spacing={1.5}>
        {subjects.map((s) => {
          const list = topicsBySubject[s.id] || [];
          const unitGroups = groupByUnit(list);
          const hasUnits = (s.units || []).length > 0;

          return (
            <Accordion key={s.id} disableGutters
              sx={{
                borderRadius: 4, overflow: 'hidden', '&:before': { display: 'none' },
                border: '1px solid', borderColor: 'divider', borderLeft: `6px solid ${s.colour}`,
              }}>
              <AccordionSummary expandIcon={<ExpandMoreIcon />}
                sx={{
                  pl: 4, pr: 2, py: 2, alignItems: 'flex-start',
                  '& .MuiAccordionSummary-content': { my: 0 },
                  '& .MuiAccordionSummary-expandIconWrapper': { mt: 0.5 },
                }}>
                <Box sx={{ flex: 1 }}>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Typography sx={{ fontWeight: 600 }}>{s.name}</Typography>
                    <Chip size="small" label={s.level} />
                    <TierChip tier={s.tier} />
                  </Stack>
                  <Typography variant="caption" color="text.secondary">
                    {list.length} topic{list.length !== 1 ? 's' : ''}
                    {hasUnits
                      ? ` · ${s.units.length} unit${s.units.length !== 1 ? 's' : ''}`
                      : s.examDate ? ` · exam ${fmtNice(s.examDate)}` : ' · no exam date'}
                  </Typography>
                  {hasUnits && (
                    <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
                      {[...s.units].sort((a, b) => compareUnits(a.name, b.name)).map((u) => (
                        <Tooltip key={u.id}
                          title={u.examSource === 'ccea-timetable' ? 'Date from the official CCEA timetable, edit to override' : ''}>
                          <Chip size="small"
                            variant={u.examSource === 'ccea-timetable' ? 'filled' : 'outlined'}
                            color={u.examSource === 'ccea-timetable' ? 'primary' : 'default'}
                            label={`${u.name}${u.examDate ? ` · ${fmtNice(u.examDate)}` : ''}`} />
                        </Tooltip>
                      ))}
                    </Stack>
                  )}
                </Box>
                <Tooltip title="Edit exam dates">
                  <IconButton component="span" aria-label="Edit exam dates" onClick={(e) => { e.stopPropagation(); setEditDlg(s); }}>
                    <EditIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
                <Tooltip title="Delete subject">
                  <IconButton component="span" aria-label="Delete subject" onClick={(e) => {
                    e.stopPropagation();
                    setDeleteSubj(s);
                  }}><DeleteOutlineIcon /></IconButton>
                </Tooltip>
              </AccordionSummary>
              <AccordionDetails>
                <Stack spacing={1}>
                  {list.length === 0 && (
                    <Typography variant="body2" color="text.secondary" sx={{ px: 1 }}>
                      No topics yet, add one below to start revising this subject.
                    </Typography>
                  )}

                  {/* Topics grouped by unit — AS before A2, then by number */}
                  {[...unitGroups.entries()]
                    .sort(([a], [b]) => compareUnits(a, b))
                    .map(([unitName, unitTopics]) => (
                    <Box key={unitName || '__none'}>
                      {unitName && (
                        <Typography variant="overline" color="text.secondary" sx={{ px: 1, display: 'block', mb: 0.5 }}>
                          {unitName}
                        </Typography>
                      )}
                      <Stack spacing={0.75}>
                        {unitTopics.map((t) => (
                          <Card key={t.id} variant="outlined">
                            <CardContent sx={{ py: 1.5, display: 'flex', alignItems: 'center', gap: 1 }}>
                              <Box sx={{ flex: 1, minWidth: 0 }}>
                                <Typography noWrap sx={{ fontWeight: 500 }}>{cleanTopicLabel(t.name)}</Typography>
                                <Stack direction="row" spacing={1} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
                                  <DifficultyChip value={t.difficulty} />
                                  <Chip size="small" variant="outlined"
                                    label={`Next: ${fmtNice(t.nextReview)}`} />
                                </Stack>
                              </Box>
                              <IconButton size="small" aria-label="Edit topic" onClick={() => setTopicDlg({ subject: s, topic: t })}>
                                <EditIcon fontSize="small" />
                              </IconButton>
                              <IconButton size="small" aria-label="Delete topic" onClick={() => deleteTopic(t.id)}>
                                <DeleteOutlineIcon fontSize="small" />
                              </IconButton>
                            </CardContent>
                          </Card>
                        ))}
                      </Stack>
                      {unitName && <Divider sx={{ mt: 1 }} />}
                    </Box>
                  ))}

                  <Button startIcon={<AddIcon />} onClick={() => setTopicDlg({ subject: s })}>
                    Add topic
                  </Button>
                </Stack>
              </AccordionDetails>
            </Accordion>
          );
        })}
      </Stack>

      <SubjectDialog open={subjectDlg} onClose={() => setSubjectDlg(false)} onSave={handleAddSubject} />

      <SubjectEditDialog
        open={!!editDlg}
        subject={editDlg}
        onClose={() => setEditDlg(null)}
        onSave={(patch) => { updateSubject(editDlg.id, patch); setEditDlg(null); }}
      />

      <TopicDialog
        open={!!topicDlg}
        subject={topicDlg?.subject}
        initial={topicDlg?.topic}
        onClose={() => setTopicDlg(null)}
        onSave={async (data) => {
          if (topicDlg.topic) {
            updateTopic(topicDlg.topic.id, data);
          } else {
            const sid = topicDlg.subject.id;
            const hasAuto = (topicsBySubject[sid] || []).some((t) => t.auto);
            if (hasAuto) await clearAutoTopics(sid);
            addTopic({ subjectId: sid, ...data, auto: false });
          }
        }}
      />

      <ConfirmDialog open={!!deleteSubj} title={`Delete ${deleteSubj?.name || 'this subject'}?`}
        body="Its topics, and the revision history attached to them, are deleted too. Flashcards and past papers you imported are kept."
        onConfirm={() => deleteSubject(deleteSubj.id)} onClose={() => setDeleteSubj(null)} />
    </Box>
  );
}
