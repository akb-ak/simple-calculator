import { useMemo, useState } from 'react';
import {
  Box, Card, CardContent, Typography, IconButton, Stack, Chip, Drawer, Divider,
  Button, alpha,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import SchoolIcon from '@mui/icons-material/School';
import AssignmentIcon from '@mui/icons-material/Assignment';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import dayjs from 'dayjs';
import { useData } from '../contexts/DataContext.jsx';
import { forecastByDay, ASSESSMENT_LABELS } from '../lib/scheduler.js';
import { cleanTopicLabel } from '../lib/units.js';
import { fmtNice } from '../lib/dates.js';
import { DifficultyChip, BUTTON_RESET } from '../components/common.jsx';

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const FORECAST_DAYS = 120;

// Small coloured pip in a day cell — how school events announce themselves at a
// glance without the number of them changing the cell's size.
function Pip({ colour }) {
  return <Box sx={{ width: 5, height: 5, borderRadius: '50%', bgcolor: colour, flexShrink: 0 }} />;
}

/**
 * THE PLANNER.
 *
 * Two things were wrong with it. It knew nothing about school — it plotted
 * subject and unit exam dates and literally nothing else, so the class test on
 * Thursday, the mock in a fortnight and the coursework due Friday were all
 * invisible on the one screen whose entire job is "what is coming". And its
 * revision projection showed each topic exactly once, at its next due date, so
 * the month after next was blank: not a forecast, a list of next-due-dates.
 *
 * Now every dated thing the app knows about lands here — final exams, class
 * tests, mocks, module papers, homework and coursework deadlines — and the
 * revision load is chained forward through the spaced-repetition model for the
 * whole window (see forecastByDay).
 */
export default function CalendarView() {
  const theme = useTheme();
  const { topics, subjects, settings, assessments, tasks } = useData();
  const [month, setMonth] = useState(dayjs().startOf('month'));
  const [selected, setSelected] = useState(null);

  const subjectById = useMemo(() => Object.fromEntries(subjects.map((s) => [s.id, s])), [subjects]);

  // Wide window so any month the student pages to is covered. Assessments flow
  // in so the projection compresses ahead of a class test, exactly as the real
  // schedule does.
  const forecast = useMemo(
    () => forecastByDay(topics, dayjs().startOf('day'), FORECAST_DAYS, settings, subjects, assessments),
    [topics, settings, subjects, assessments]);

  const examsByDay = useMemo(() => {
    const m = {};
    for (const s of subjects) {
      if (s.examDate) {
        (m[s.examDate] = m[s.examDate] || []).push({ name: s.name, colour: s.colour });
      } else if (s.units?.length) {
        for (const u of s.units) {
          if (u.examDate) {
            (m[u.examDate] = m[u.examDate] || []).push({ name: `${s.name} – ${u.name}`, colour: s.colour });
          }
        }
      }
    }
    return m;
  }, [subjects]);

  // Class tests, mocks and module papers from the School page.
  const assessByDay = useMemo(() => {
    const m = {};
    for (const a of assessments) {
      if (!a.date) continue;
      (m[a.date] = m[a.date] || []).push({
        ...a,
        label: ASSESSMENT_LABELS[a.kind] || 'Test',
        subject: subjectById[a.subjectId],
      });
    }
    return m;
  }, [assessments, subjectById]);

  // Homework / coursework deadlines. Completed work drops off the planner —
  // a calendar full of things you already handed in hides the ones you haven't.
  const tasksByDay = useMemo(() => {
    const m = {};
    for (const k of tasks) {
      if (!k.dueDate || k.complete) continue;
      (m[k.dueDate] = m[k.dueDate] || []).push({ ...k, subject: subjectById[k.subjectId] });
    }
    return m;
  }, [tasks, subjectById]);

  const cells = useMemo(() => {
    const start = month.startOf('month');
    const pad = (start.day() + 6) % 7; // Mon=0
    const gridStart = start.subtract(pad, 'day');
    return Array.from({ length: 42 }, (_, i) => gridStart.add(i, 'day'));
  }, [month]);

  const maxLoad = Math.max(1, ...Object.values(forecast).map((a) => a.length));

  // Was a hardcoded rgba() of MUI's old default purple, which had nothing to do
  // with this app's palette — the heat map now reads in the actual theme.
  const heat = (n) => (n ? alpha(theme.palette.primary.main, 0.12 + (n / maxLoad) * 0.55) : 'transparent');

  const selKey = selected?.format('YYYY-MM-DD');
  const selRevision = selKey ? forecast[selKey] || [] : [];
  const selExams = selKey ? examsByDay[selKey] || [] : [];
  const selAssess = selKey ? assessByDay[selKey] || [] : [];
  const selTasks = selKey ? tasksByDay[selKey] || [] : [];

  const isPast = selected ? selected.isBefore(dayjs().startOf('day')) : false;

  return (
    <Box>
      <Typography variant="h4" sx={{ fontWeight: 800, mb: 0.5, fontSize: { xs: '1.75rem', sm: '2.125rem' } }}>Planner</Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        Every day you studied, and what is due next.
      </Typography>
      <Card>
        <CardContent>
          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
            <IconButton aria-label="Previous month" onClick={() => setMonth(month.subtract(1, 'month'))}><ChevronLeftIcon /></IconButton>
            <Stack alignItems="center" spacing={0.25}>
              <Typography variant="h6">{month.format('MMMM YYYY')}</Typography>
              {!month.isSame(dayjs(), 'month') && (
                <Button size="small" sx={{ py: 0, minHeight: 0, fontSize: '0.7rem' }}
                  onClick={() => setMonth(dayjs().startOf('month'))}>
                  Back to this month
                </Button>
              )}
            </Stack>
            <IconButton aria-label="Next month" onClick={() => setMonth(month.add(1, 'month'))}><ChevronRightIcon /></IconButton>
          </Stack>

          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 0.5 }}>
            {WEEKDAYS.map((d) => (
              <Typography key={d} variant="caption" align="center" color="text.secondary">{d}</Typography>
            ))}
            {cells.map((d) => {
              const key = d.format('YYYY-MM-DD');
              const load = (forecast[key] || []).length;
              const exams = examsByDay[key] || [];
              const assess = assessByDay[key] || [];
              const due = tasksByDay[key] || [];
              const isThisMonth = d.month() === month.month();
              const isToday = d.isSame(dayjs(), 'day');
              // An exam owns its day outright; everything else is a pip.
              const bg = exams.length
                ? alpha(theme.palette.error.main, 0.28)
                : assess.length
                  ? alpha(theme.palette.warning.main, 0.22)
                  : heat(load);
              return (
                <Box key={key} component="button" type="button" onClick={() => setSelected(d)}
                  sx={{
                    ...BUTTON_RESET,
                    aspectRatio: '1', width: '100%', borderRadius: 2, p: 0.5,
                    bgcolor: bg,
                    border: isToday ? '2px solid' : '1px solid',
                    borderColor: isToday ? 'primary.main' : 'divider',
                    opacity: isThisMonth ? 1 : 0.4,
                    display: 'flex', flexDirection: 'column', alignItems: 'center',
                    justifyContent: 'space-between', overflow: 'hidden',
                    '&:hover': { boxShadow: 2 },
                  }}>
                  <Typography variant="caption" sx={{ fontWeight: isToday ? 700 : 400 }}>
                    {d.date()}
                  </Typography>
                  {exams.length > 0 && <SchoolIcon sx={{ fontSize: 14, color: 'error.main' }} />}
                  {!exams.length && load > 0 && (
                    <Typography variant="caption" sx={{ fontSize: 10, fontWeight: 700, color: 'primary.main' }}>
                      {load}
                    </Typography>
                  )}
                  <Stack direction="row" spacing={0.3} sx={{ minHeight: 5 }}>
                    {assess.length > 0 && <Pip colour={theme.palette.warning.main} />}
                    {due.length > 0 && <Pip colour={theme.palette.info.main} />}
                  </Stack>
                </Box>
              );
            })}
          </Box>

          <Stack direction="row" spacing={2} sx={{ mt: 1.5 }} alignItems="center" flexWrap="wrap" useFlexGap>
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Box sx={{ width: 14, height: 14, borderRadius: 1, bgcolor: heat(maxLoad) }} />
              <Typography variant="caption">Busy day</Typography>
            </Stack>
            <Stack direction="row" spacing={0.5} alignItems="center">
              <SchoolIcon sx={{ fontSize: 14, color: 'error.main' }} />
              <Typography variant="caption">Exam</Typography>
            </Stack>
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Pip colour={theme.palette.warning.main} />
              <Typography variant="caption">Test / mock</Typography>
            </Stack>
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Pip colour={theme.palette.info.main} />
              <Typography variant="caption">Homework due</Typography>
            </Stack>
          </Stack>
        </CardContent>
      </Card>

      <Drawer anchor="bottom" open={!!selected} onClose={() => setSelected(null)}
        PaperProps={{ sx: { borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '70dvh' } }}>
        <Box sx={{ p: 2 }}>
          <Typography variant="h6">{selected?.format('dddd D MMMM')}</Typography>

          {/* Deadlines first — they are the part of the day that isn't optional. */}
          <Stack direction="row" spacing={1} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
            {selExams.map((s, i) => (
              <Chip key={`e${i}`} color="error" icon={<SchoolIcon />} label={`${s.name} exam`} />
            ))}
            {selAssess.map((a) => (
              <Chip key={a.id} color="warning" icon={<FactCheckIcon />}
                label={`${a.subject?.name || 'Subject'} ${a.label.toLowerCase()}${a.unit ? ` · ${a.unit}` : ''}`} />
            ))}
            {selTasks.map((k) => (
              <Chip key={k.id} color="info" variant="outlined" icon={<AssignmentIcon />}
                label={`${k.title}${k.subject?.name ? ` · ${k.subject.name}` : ''}`} />
            ))}
          </Stack>

          <Divider sx={{ my: 1.5 }} />

          {selRevision.length === 0 ? (
            <Typography color="text.secondary">
              {isPast
                ? 'Nothing projected, the planner only forecasts forwards.'
                : 'No revision projected for this day.'}
            </Typography>
          ) : (
            <>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                {selRevision.length} topic{selRevision.length > 1 ? 's' : ''}
                {selRevision.every((r) => r.projected) ? ' projected' : ' scheduled'}
                {' · ≈'}{selRevision.reduce((a, r) => a + (r.estTime || 20), 0)} min
              </Typography>
              <Stack spacing={1}>
                {selRevision.map(({ topic, projected }, i) => (
                  <Card key={`${topic.id}-${i}`} variant="outlined"
                    sx={{ opacity: projected ? 0.72 : 1 }}>
                    <CardContent sx={{ py: 1.5, display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="caption" color="text.secondary">
                          {subjectById[topic.subjectId]?.name}
                          {topic.unit ? ` · ${topic.unit}` : ''}
                          {projected ? ' · projected' : ''}
                        </Typography>
                        <Typography noWrap>{cleanTopicLabel(topic.name)}</Typography>
                        {topic.assessmentDate && (
                          <Typography variant="caption" color="warning.main">
                            {topic.assessmentLabel || 'Test'} {fmtNice(topic.assessmentDate)}
                          </Typography>
                        )}
                      </Box>
                      <DifficultyChip value={topic.difficulty} />
                    </CardContent>
                  </Card>
                ))}
              </Stack>
            </>
          )}
        </Box>
      </Drawer>
    </Box>
  );
}
