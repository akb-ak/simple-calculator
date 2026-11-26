import { useEffect, useState } from 'react';
import {
  Box, Typography, Stack, Button, ToggleButtonGroup, ToggleButton, Chip,
  LinearProgress, alpha, TextField, Alert,
} from '@mui/material';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import dayjs from 'dayjs';
import { useTheme } from '@mui/material/styles';
import CheckIcon from '@mui/icons-material/Check';
import { useData } from '../contexts/DataContext.jsx';
import { FONT_MONO } from '../theme.js';
import { fmt } from '../lib/dates.js';
import { CCEA_SUBJECTS, LEVELS, findCatalogSubject, DA_SUBJECT, DA_SCIENCES, isDoubleAward } from '../data/cceaSubjects.js';
import { getExamDates, subjectExamDate } from '../lib/examDates.js';

// Expand a chosen catalogue subject into the subject docs to create. Normal
// subjects → one doc. Science: Double Award → one doc per chosen science, each a
// standalone hub tagged with its sub-subject (so library content matches it).
export function expandSubject(name, level, colour, daSciences) {
  const cat = findCatalogSubject(level, name);
  if (isDoubleAward(name)) {
    return [...daSciences].map((sci) => ({
      name: `${sci} (Double Award)`, level, tier: 'Higher', tiered: true,
      course: DA_SUBJECT, subSubject: sci, colour,
    }));
  }
  return [{ name, level, tier: cat?.tiered ? 'Higher' : null, tiered: !!cat?.tiered, colour }];
}

const COLOURS = ['#C6F432', '#48E5F2', '#FF5CE1', '#FFA62E', '#FF4D5E', '#4DF2A6', '#8C7BFF', '#F2E14D'];

/**
 * First-run subject picker. The ONLY place a student chooses subjects (after
 * this it's Settings → Edit subjects). Picks a level, multi-selects subjects,
 * then we create them and seed each one's topics automatically in the
 * background — the student never sees the "auto-added" machinery.
 */
export default function Onboarding({ onDone }) {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';
  const { addSubject, seedTopicsForSubject, saveSettings } = useData();

  const [step, setStep] = useState(1); // 1 = subjects, 2 = dates + goal
  const [level, setLevel] = useState('GCSE');
  const [chosen, setChosen] = useState(() => new Set());
  const [daSciences, setDaSciences] = useState(() => new Set(DA_SCIENCES)); // default: all three
  const [examDates, setExamDates] = useState({}); // subject name → 'YYYY-MM-DD'
  const [goal, setGoal] = useState(25); // daily study-time target (minutes)
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0, label: '' });
  const [error, setError] = useState('');

  // Entering step 2: pre-fill exam dates from the official CCEA timetable for any
  // chosen subject the student hasn't already dated (Roadmap #2).
  const [autofilled, setAutofilled] = useState(false);
  useEffect(() => {
    if (step !== 2) return;
    let cancelled = false;
    getExamDates(level).then((idx) => {
      if (cancelled) return;
      let any = false;
      setExamDates((prev) => {
        const next = { ...prev };
        for (const name of chosen) {
          if (!next[name]) {
            const d = subjectExamDate(idx, name);
            if (d) { next[name] = d; any = true; }
          }
        }
        return next;
      });
      if (any) setAutofilled(true);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [step]); // eslint-disable-line

  const toggle = (name) => setChosen((prev) => {
    const next = new Set(prev);
    if (next.has(name)) next.delete(name); else next.add(name);
    return next;
  });
  const toggleScience = (sci) => setDaSciences((prev) => {
    const next = new Set(prev);
    if (next.has(sci)) next.delete(sci); else next.add(sci);
    return next;
  });

  const finish = async () => {
    // Expand chosen subjects into concrete docs (Double Award → per science).
    // Each expanded doc inherits the exam date set for its chosen catalogue name.
    const descriptors = Array.from(chosen).flatMap((name, i) =>
      expandSubject(name, level, COLOURS[i % COLOURS.length], daSciences)
        .map((d) => ({ ...d, examDate: examDates[name] || null })));
    setBusy(true);
    setError('');
    setProgress({ done: 0, total: descriptors.length, label: '' });
    try {
      for (let i = 0; i < descriptors.length; i++) {
        const d = descriptors[i];
        setProgress({ done: i, total: descriptors.length, label: d.name });
        const ref = await addSubject({ ...d, examDate: d.examDate });
        await seedTopicsForSubject({
          subjectId: ref.id, name: d.name, level, tier: d.tier, examDate: d.examDate,
        });
      }
      await saveSettings({ onboarded: true, dailyGoalMinutes: goal });
      onDone?.();
    } catch (e) {
      // Always a raw Firestore/network error here, never one meant for a
      // student to read (same known-messages pattern as SpecChecklist.jsx,
      // UsernameCard.jsx, UploadToCardsDialog.jsx).
      console.warn('[onboarding] subject setup failed:', e?.message);
      setError('Something went wrong setting up your subjects, check your connection and try again.');
      setBusy(false);
    }
  };

  const daChosen = chosen.has(DA_SUBJECT);
  const canContinue = chosen.size > 0 && (!daChosen || daSciences.size > 0);

  const skip = async () => {
    setError('');
    try {
      await saveSettings({ onboarded: true });
      onDone?.();
    } catch (e) {
      console.warn('[onboarding] skip failed:', e?.message);
      setError("Couldn't skip setup, check your connection and try again.");
    }
  };

  if (busy) {
    return (
      <Box sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', p: 3 }}>
        <Box sx={{ maxWidth: 420, width: '100%', textAlign: 'center' }}>
          <Typography variant="h5" sx={{ fontWeight: 800, mb: 1 }}>Setting up your subjects…</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            Building a topic-by-topic revision plan{progress.label ? ` for ${progress.label}` : ''}.
          </Typography>
          <LinearProgress
            variant={progress.total ? 'determinate' : 'indeterminate'}
            value={progress.total ? (progress.done / progress.total) * 100 : 0}
            sx={{ height: 8, borderRadius: 9 }} />
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            {progress.done}/{progress.total} subjects
          </Typography>
        </Box>
      </Box>
    );
  }

  return (
    <Box sx={{
      minHeight: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center',
      px: 2, py: { xs: 4, sm: 6 },
      background: isDark
        ? `radial-gradient(ellipse at 60% 0%, ${alpha(theme.palette.primary.main, 0.14)} 0%, transparent 60%), ${theme.palette.background.default}`
        : `radial-gradient(ellipse at 60% 0%, ${alpha(theme.palette.primary.main, 0.08)} 0%, transparent 60%), ${theme.palette.background.default}`,
    }}>
      <Box sx={{ maxWidth: 560, width: '100%' }}>
        <Box sx={{
          width: 54, height: 54, borderRadius: 1, mb: 2,
          border: `2px solid ${theme.custom?.edge || theme.palette.divider}`,
          boxShadow: `4px 4px 0 0 ${theme.palette.primary.main}`,
          bgcolor: 'background.paper',
          display: 'grid', placeItems: 'center',
          fontFamily: FONT_MONO, fontWeight: 800, fontSize: 26, lineHeight: 1,
        }}>
          R<Box component="span" sx={{ color: 'primary.main' }}>_</Box>
        </Box>

        <Typography variant="h4" sx={{ fontWeight: 800, mb: 0.5, fontSize: { xs: '1.75rem', sm: '2.125rem' } }}>
          {step === 1 ? 'Welcome to RevizeNAI' : 'Almost there'}
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 3 }}>
          {step === 1
            ? "Pick your level and subjects, we'll build your topic-by-topic revision plan automatically."
            : 'Set your exam dates and a daily goal so your schedule is exam-aware from day one.'}
        </Typography>

        {error && (
          <Alert severity="error" sx={{ mb: 3 }} onClose={() => setError('')}>{error}</Alert>
        )}

        {step === 1 && (<>
        <Typography variant="subtitle2" sx={{ mb: 1 }}>1 · Your level</Typography>
        <ToggleButtonGroup exclusive fullWidth value={level}
          onChange={(_, v) => { if (v) { setLevel(v); setChosen(new Set()); } }} sx={{ mb: 3 }}>
          {LEVELS.map((l) => <ToggleButton key={l} value={l}>{l}</ToggleButton>)}
        </ToggleButtonGroup>

        <Typography variant="subtitle2" sx={{ mb: 1 }}>
          2 · Your subjects {chosen.size > 0 && <Chip size="small" label={`${chosen.size} selected`} sx={{ ml: 0.5 }} />}
        </Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mb: daChosen ? 2 : 4 }}>
          {CCEA_SUBJECTS[level].map((s) => {
            const sel = chosen.has(s.name);
            return (
              <Chip
                key={s.name}
                label={s.name}
                onClick={() => toggle(s.name)}
                color={sel ? 'primary' : 'default'}
                variant={sel ? 'filled' : 'outlined'}
                icon={sel ? <CheckIcon /> : undefined}
                sx={{ py: 2, fontWeight: sel ? 600 : 400 }}
              />
            );
          })}
        </Box>

        {/* Double Award splits into three sciences — pick which to study */}
        {daChosen && (
          <Box sx={{ mb: 4, p: 1.5, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
            <Typography variant="body2" sx={{ mb: 1, fontWeight: 600 }}>
              Double Award sciences, study any of these
            </Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
              {DA_SCIENCES.map((sci) => {
                const sel = daSciences.has(sci);
                return (
                  <Chip key={sci} label={sci} onClick={() => toggleScience(sci)}
                    color={sel ? 'secondary' : 'default'} variant={sel ? 'filled' : 'outlined'}
                    icon={sel ? <CheckIcon /> : undefined} sx={{ py: 2 }} />
                );
              })}
            </Box>
          </Box>
        )}

        </>)}

        {/* Step 2 — exam dates + daily goal */}
        {step === 2 && (<>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>3 · Exam dates (optional)</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {autofilled
              ? 'Pre-filled from the official CCEA timetable where available, adjust any that differ. You can refine per-unit dates later.'
              : 'Add what you know, the scheduler tightens revision as each exam approaches. You can refine per-unit dates later.'}
          </Typography>
          <Stack spacing={1.25} sx={{ mb: 3 }}>
            {Array.from(chosen).map((name) => (
              <Stack key={name} direction="row" spacing={1} alignItems="center">
                <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>{name}</Typography>
                <DatePicker
                  label="Exam date"
                  value={examDates[name] ? dayjs(examDates[name]) : null}
                  minDate={dayjs()}
                  slotProps={{ textField: { size: 'small', sx: { width: { xs: 140, sm: 190 } } } }}
                  onChange={(v) => setExamDates((prev) => ({ ...prev, [name]: v ? fmt(v) : null }))}
                />
              </Stack>
            ))}
          </Stack>

          <Typography variant="subtitle2" sx={{ mb: 1 }}>4 · Daily goal</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            How long do you want to study each day? Your “Start today” smart-mix is built to this.
          </Typography>
          <ToggleButtonGroup exclusive fullWidth value={goal}
            onChange={(_, v) => v && setGoal(v)} sx={{ mb: 4 }}>
            {[15, 25, 45, 60].map((m) => <ToggleButton key={m} value={m}>{m} min</ToggleButton>)}
          </ToggleButtonGroup>
        </>)}

        <Stack direction="row" spacing={1}>
          {step === 1 ? (
            <Button variant="text" color="inherit" onClick={skip}>Skip for now</Button>
          ) : (
            <Button variant="text" color="inherit" onClick={() => setStep(1)}>Back</Button>
          )}
          <Box sx={{ flex: 1 }} />
          {step === 1 ? (
            <Button variant="contained" size="large" disabled={!canContinue} onClick={() => setStep(2)}>
              Continue
            </Button>
          ) : (
            <Button variant="contained" size="large" onClick={finish}>
              Start revising
            </Button>
          )}
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
          You can add or edit subjects and exam dates any time in Settings.
        </Typography>
      </Box>
    </Box>
  );
}
