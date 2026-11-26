import { useEffect, useMemo, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Typography,
  Box, Slider, ToggleButtonGroup, ToggleButton, Stack, TextField,
} from '@mui/material';
import dayjs from 'dayjs';
import { useData } from '../contexts/DataContext.jsx';
import { review } from '../lib/scheduler.js';
import { attachCardEvidence } from '../lib/cardEvidence.js';
import { fmtNice } from '../lib/dates.js';

const RATINGS = [
  { v: 1, label: 'Blank', emoji: '😵' },
  { v: 2, label: 'Hard', emoji: '😣' },
  { v: 3, label: 'OK', emoji: '😐' },
  { v: 4, label: 'Good', emoji: '🙂' },
  { v: 5, label: 'Easy', emoji: '😎' },
];

/**
 * Captures a performance rating (1–5) + minutes spent, then calls onSubmit.
 * Used when the student marks a topic complete on the Today screen.
 */
export default function ReviewDialog({ open, topic, onClose, onSubmit, prefillMinutes }) {
  const { settings, flashcards, subjects } = useData();
  const [rating, setRating] = useState(3);
  const [minutes, setMinutes] = useState(20);

  useEffect(() => {
    if (open && topic) {
      setRating(3);
      // If a Pomodoro session just finished, use its actual study time
      setMinutes(prefillMinutes != null ? prefillMinutes : (topic.estTime || 20));
    }
  }, [open, topic, prefillMinutes]);

  // Project what this rating does to the schedule, so the consequence of the
  // 1–5 choice is visible before saving (transparency of the SR model).
  // Attach card evidence so the preview matches what recordReview will actually
  // save — some callers (Today) already pass a topic with `_cards`, others
  // (TopicHub, Session) pass the raw topic doc.
  const projection = useMemo(() => {
    if (!topic) return null;
    const [withEvidence] = attachCardEvidence([topic], flashcards, subjects);
    const sr = review(withEvidence, rating, { includeWeekends: settings.includeWeekends });
    const days = dayjs(sr.nextReview).startOf('day').diff(dayjs().startOf('day'), 'day');
    const when = days <= 0 ? 'again today' : days === 1 ? 'tomorrow' : `in ${days} days`;
    return { when, date: fmtNice(sr.nextReview) };
  }, [topic, rating, settings.includeWeekends, flashcards, subjects]);

  if (!topic) return null;

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>How did «{topic.name}» go?</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Rate your recall, be honest. Low scores bring the topic back sooner.
        </Typography>

        <ToggleButtonGroup
          exclusive value={rating}
          onChange={(_, v) => v && setRating(v)}
          fullWidth sx={{ mb: 3 }}
        >
          {RATINGS.map((r) => (
            <ToggleButton key={r.v} value={r.v} sx={{ flexDirection: 'column', py: 1 }}>
              <Box sx={{ fontSize: 22 }}>{r.emoji}</Box>
              <Typography variant="caption">{r.label}</Typography>
            </ToggleButton>
          ))}
        </ToggleButtonGroup>

        {projection && (
          <Box sx={{ mb: 3, px: 1.5, py: 1, border: '1px dashed', borderColor: 'divider', borderRadius: 1.5 }}>
            <Typography variant="caption" color="text.secondary">
              You&apos;ll see this topic <b>{projection.when}</b>, next review {projection.date}.
            </Typography>
          </Box>
        )}

        <Stack spacing={1}>
          <Typography variant="body2">Time spent: <b>{minutes} min</b></Typography>
          <Slider value={minutes} min={1} max={120} step={1}
            onChange={(_, v) => setMinutes(v)} valueLabelDisplay="auto" />
          <TextField
            type="number" size="small" label="Minutes" value={minutes}
            onChange={(e) => setMinutes(Math.max(0, Number(e.target.value) || 0))}
            sx={{ width: 120 }}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={() => onSubmit(rating, minutes)}>
          Save &amp; reschedule
        </Button>
      </DialogActions>
    </Dialog>
  );
}
