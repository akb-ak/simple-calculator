import { useMemo, useState } from 'react';
import {
  Box, Stack, Typography, IconButton, Checkbox, Chip, Button,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField, MenuItem, alpha,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import dayjs from 'dayjs';
import { useData } from '../contexts/DataContext.jsx';
import { fmt, fmtNice } from '../lib/dates.js';

const TASK_TYPES = [
  { value: 'homework', label: 'Homework' },
  { value: 'coursework', label: 'Coursework' },
  { value: 'reading', label: 'Reading' },
  { value: 'other', label: 'Other' },
];

export function TaskDialog({ open, onClose, onSave, subjects }) {
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [dueDate, setDueDate] = useState(null);
  const [taskType, setTaskType] = useState('homework');
  const [estimatedMinutes, setEstimatedMinutes] = useState('');

  const reset = () => {
    setTitle(''); setSubjectId(''); setDueDate(null); setTaskType('homework'); setEstimatedMinutes('');
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Add task</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ mt: 1 }}>
          <TextField label="What needs doing?" fullWidth autoFocus
            placeholder="e.g. Biology past paper Q4–6"
            value={title} onChange={(e) => setTitle(e.target.value)} />

          <TextField select label="Subject (optional)" value={subjectId} fullWidth
            onChange={(e) => setSubjectId(e.target.value)}>
            <MenuItem value="">No subject</MenuItem>
            {subjects.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
          </TextField>

          <TextField select label="Type" value={taskType} fullWidth
            onChange={(e) => setTaskType(e.target.value)}>
            {TASK_TYPES.map((t) => <MenuItem key={t.value} value={t.value}>{t.label}</MenuItem>)}
          </TextField>

          <DatePicker label="Due" value={dueDate ? dayjs(dueDate) : null}
            onChange={(v) => setDueDate(v ? fmt(v) : null)} />

          <TextField label="How long will it take? (optional)" fullWidth
            type="number" inputProps={{ min: 1, step: 5 }}
            placeholder="e.g. 90"
            helperText="Left blank, the plan just pencils in a few minutes a day. Set it and the plan spreads that total over the days before it's due, instead of guessing."
            value={estimatedMinutes}
            onChange={(e) => setEstimatedMinutes(e.target.value.replace(/[^0-9]/g, ''))} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => { reset(); onClose(); }}>Cancel</Button>
        <Button variant="contained" disabled={!title.trim() || !dueDate} onClick={() => {
          onSave({
            title: title.trim(), subjectId: subjectId || null, dueDate, taskType,
            estimatedMinutes: estimatedMinutes ? Number(estimatedMinutes) : null,
          });
          reset();
          onClose();
        }}>Add</Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * Open homework / coursework, soonest first. Separate from the revision queue:
 * this is work the school has set, not work the scheduler generated.
 * `limit` caps how many show (Home shows a handful, not the full backlog).
 * `exclude` drops tasks that are already a step in today's plan, so Home isn't
 * listing the same essay twice under two different headings.
 */
export default function TaskList({ limit, exclude }) {
  const theme = useTheme();
  const edge = theme.custom?.edge || theme.palette.divider;
  const { tasks, subjects, addTask, updateTask, deleteTask } = useData();
  const [open, setOpen] = useState(false);

  const subjectById = useMemo(
    () => Object.fromEntries(subjects.map((s) => [s.id, s])), [subjects]);

  const remaining = useMemo(
    () => tasks.filter((t) => !t.complete && !exclude?.has(t.id)), [tasks, exclude]);

  const openTasks = useMemo(() => {
    const list = [...remaining]
      .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));
    return limit ? list.slice(0, limit) : list;
  }, [remaining, limit]);

  const totalOpen = remaining.length;
  const today = dayjs().startOf('day');

  return (
    <>
      {openTasks.length === 0 ? (
        // Matches EmptyState's treatment — same 2px dashed edge and faint
        // tint — without its size (Trello #514). The shared component is a
        // full-page block, py: 6 with a 64px icon; this renders inline on
        // Today and the School page, where a tall empty box for "no homework"
        // would dominate pages that are mostly not empty. Same language,
        // different scale, rather than a different language.
        <Stack direction="row" alignItems="center" justifyContent="space-between"
          sx={{
            py: 1.5, px: 2, borderRadius: 1.5,
            border: `2px dashed ${edge}`,
            bgcolor: (t) => alpha(t.palette.text.primary, 0.02),
          }}>
          <Typography variant="body2" color="text.secondary">
            Nothing due, homework and coursework will appear here.
          </Typography>
          <Button size="small" startIcon={<AddIcon />} onClick={() => setOpen(true)}>Add</Button>
        </Stack>
      ) : (
        <Stack spacing={0.75}>
          {openTasks.map((t) => {
            const overdue = t.dueDate && dayjs(t.dueDate).startOf('day').isBefore(today);
            const dueToday = t.dueDate && dayjs(t.dueDate).startOf('day').isSame(today);
            return (
              <Stack key={t.id} direction="row" alignItems="center" spacing={1}
                sx={{ border: '1px solid', borderColor: overdue ? 'error.main' : 'divider',
                  borderRadius: 1.5, px: 1, py: 0.5 }}>
                <Checkbox size="small" checked={false}
                  onChange={() => updateTask(t.id, { complete: true, completedAt: fmt(dayjs()) })} />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" noWrap>{t.title}</Typography>
                  <Typography variant="caption" color={overdue ? 'error.main' : 'text.secondary'}>
                    {subjectById[t.subjectId]?.name ? `${subjectById[t.subjectId].name} · ` : ''}
                    {overdue ? 'Overdue · ' : dueToday ? 'Due today · ' : ''}{fmtNice(t.dueDate)}
                    {t.estimatedMinutes ? ` · ~${t.estimatedMinutes}m` : ''}
                  </Typography>
                </Box>
                <IconButton size="small" aria-label="Delete task" onClick={() => deleteTask(t.id)}>
                  <DeleteOutlineIcon fontSize="small" />
                </IconButton>
              </Stack>
            );
          })}

          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ pt: 0.5 }}>
            {limit && totalOpen > limit
              ? <Chip size="small" variant="outlined" label={`+${totalOpen - limit} more`} />
              : <Box />}
            <Button size="small" startIcon={<AddIcon />} onClick={() => setOpen(true)}>Add task</Button>
          </Stack>
        </Stack>
      )}

      <TaskDialog open={open} subjects={subjects} onSave={addTask} onClose={() => setOpen(false)} />
    </>
  );
}
