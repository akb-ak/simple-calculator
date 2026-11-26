import { useEffect, useMemo, useState } from 'react';
import {
  Box, Stack, Typography, Button, Dialog, DialogTitle, DialogContent, DialogActions,
  Checkbox, FormControlLabel, FormGroup, Alert, LinearProgress,
} from '@mui/material';
import StyleIcon from '@mui/icons-material/Style';
import { useData } from '../contexts/DataContext.jsx';
import { aiConfigured, generateFlashcardsFromNotes, AI_UNAVAILABLE_MESSAGE } from '../lib/ai.js';
import { htmlToPlain } from '../lib/markdown.jsx';

/**
 * Make flashcards from a subject's OWN notes. Replaces the old spec-PDF
 * GenerateDialog on the SubjectHub Cards tab: students no longer upload specs
 * (admin-published decks arrive automatically) — instead they turn their own
 * notes into cards. Lists the subject's notes, generates from the selected ones,
 * and files cards via addFlashcards (which dedups across runs).
 */
export default function NotesToCardsDialog({ open, onClose, subject }) {
  const { notes, addFlashcards } = useData();
  const subjectNotes = useMemo(
    () => notes.filter((n) => n.subjectId === subject?.id), [notes, subject]);

  const [picked, setPicked] = useState(() => new Set());
  const [state, setState] = useState(null); // { busy|done|error, status }

  // Default to all the subject's notes selected whenever the dialog opens.
  useEffect(() => {
    if (open) { setPicked(new Set(subjectNotes.map((n) => n.id))); setState(null); }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id) => setPicked((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const run = async () => {
    const chosen = subjectNotes.filter((n) => picked.has(n.id));
    if (!chosen.length) { setState({ error: 'Pick at least one note.' }); return; }

    setState({ busy: true, status: 'Reading your notes…' });
    try {
      // Generate per note rather than concatenating them into one blob, so each
      // note's own topic (when it has one — e.g. notes added from a topic page)
      // tags its cards correctly for the coverage heatmap instead of every card
      // in the batch collapsing onto the first note's title or a bare 'Notes'.
      const allCards = [];
      let tooShort = 0;
      for (let i = 0; i < chosen.length; i++) {
        const n = chosen[i];
        const text = `${n.title || ''}\n${htmlToPlain(n.body || '')}`;
        if (text.trim().length < 40) { tooShort += 1; continue; }
        const cards = await generateFlashcardsFromNotes({
          subject: subject?.name, level: subject?.level, text,
          topic: n.topic || n.title || 'Notes',
          onProgress: ({ cards: found }) =>
            setState({ busy: true, status: `${n.title || 'Note'} (${i + 1}/${chosen.length}), found ${found} cards…` }),
        });
        allCards.push(...cards);
      }
      if (!allCards.length) {
        setState({ error: tooShort === chosen.length
          ? 'These notes are too short to make cards from.'
          : 'No cards could be generated from these notes.' });
        return;
      }
      const { count } = await addFlashcards(subject.id, allCards);
      setState({ done: count
        ? `Added ${count} flashcard${count !== 1 ? 's' : ''} to ${subject?.name}! 🎉`
        : 'No new cards, these facts are already in your deck.' });
    } catch (e) {
      // Keep the raw detail in the console — a fetch/network error string
      // means nothing to a student (Trello #247, same pattern as Friends.jsx's
      // addFriend, Trello #179).
      console.warn('[notes] generateFlashcardsFromNotes failed:', e?.message);
      setState({ error: "Couldn't generate cards, check your connection and try again." });
    }
  };

  return (
    <Dialog open={open} onClose={state?.busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Make cards from your notes</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {!aiConfigured() && (
            <Alert severity="warning">{AI_UNAVAILABLE_MESSAGE}</Alert>
          )}

          {subjectNotes.length === 0 ? (
            <Alert severity="info">
              You haven’t written any notes for {subject?.name} yet. Add notes in the Notes tab, then turn them into cards here.
            </Alert>
          ) : (
            <>
              <Typography variant="body2" color="text.secondary">
                Choose which notes to turn into flashcards. Every fact becomes a card, filed under this subject.
              </Typography>
              <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1, maxHeight: 240, overflowY: 'auto' }}>
                <FormGroup>
                  {subjectNotes.map((n) => (
                    <FormControlLabel key={n.id} control={
                      <Checkbox size="small" checked={picked.has(n.id)} onChange={() => toggle(n.id)} disabled={state?.busy} />
                    } label={<Typography variant="body2">{n.title || 'Untitled note'}</Typography>} />
                  ))}
                </FormGroup>
              </Box>
            </>
          )}

          {state?.busy && (
            <Box>
              <LinearProgress sx={{ borderRadius: 9, mb: 0.5 }} />
              <Typography variant="caption" color="text.secondary">{state.status}</Typography>
            </Box>
          )}
          {state?.done && <Alert severity="success" onClose={() => setState(null)}>{state.done}</Alert>}
          {state?.error && <Alert severity="warning" onClose={() => setState(null)}>{state.error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={state?.busy}>Close</Button>
        {!state?.done && (
          <Button variant="contained" startIcon={<StyleIcon />} onClick={run}
            disabled={!aiConfigured() || state?.busy || subjectNotes.length === 0}>
            Generate
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
