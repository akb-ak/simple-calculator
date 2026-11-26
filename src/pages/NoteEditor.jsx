import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  Box, Card, CardContent, Typography, Stack, Button, IconButton, TextField,
  MenuItem, Alert, LinearProgress,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import StyleIcon from '@mui/icons-material/Style';
import { useData } from '../contexts/DataContext.jsx';
import { EmptyState, ConfirmDialog } from '../components/common.jsx';
import RichEditor from '../components/RichEditor.jsx';
import { noteBodyToHtml, htmlToPlain } from '../lib/markdown.jsx';
import { languageFromSubject } from '../components/AccentKeyboard.jsx';
import { aiConfigured, generateFlashcardsFromNotes } from '../lib/ai.js';

export default function NoteEditor() {
  const { id } = useParams();
  const nav = useNavigate();
  const { notes, subjects, updateNote, deleteNote, addFlashcards } = useData();

  const [draft, setDraft] = useState({ title: '', body: '', subjectId: null, topic: null });
  const [genState, setGenState] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const saveTimer = useRef(null);

  const subjectById = useMemo(() => Object.fromEntries(subjects.map((s) => [s.id, s])), [subjects]);
  const selected = notes.find((n) => n.id === id) || null;
  const language = languageFromSubject(subjectById[draft.subjectId]?.name);
  const initialHtml = useMemo(() => (selected ? noteBodyToHtml(selected.body || '') : ''), [id]); // eslint-disable-line

  useEffect(() => {
    if (selected) setDraft({
      title: selected.title || '',
      body: noteBodyToHtml(selected.body || ''),
      subjectId: selected.subjectId || null,
      topic: selected.topic || null,
    });
  }, [id]); // eslint-disable-line

  useEffect(() => {
    if (!selected) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { updateNote(id, draft); }, 900);
    return () => clearTimeout(saveTimer.current);
  }, [draft, id]); // eslint-disable-line

  const removeNote = async () => {
    const subjectId = selected?.subjectId;
    await deleteNote(id);
    nav(subjectId ? `/subject/${subjectId}` : '/subjects');
  };

  const makeFlashcards = async () => {
    if (!draft.subjectId) { setGenState({ error: 'Pick a subject for this note first (so the cards are filed correctly).' }); return; }
    const plain = htmlToPlain(draft.body);
    if (plain.length < 40) { setGenState({ error: 'Write a bit more before generating cards.' }); return; }
    setGenState({ busy: true, status: 'Reading your note…' });
    try {
      const subject = subjectById[draft.subjectId];
      const cards = await generateFlashcardsFromNotes({
        subject: subject?.name, level: subject?.level, text: plain,
        topic: draft.topic || draft.title || 'Notes',
        onProgress: ({ cards }) => setGenState({ busy: true, status: `Found ${cards} cards…` }),
      });
      if (!cards.length) { setGenState({ error: 'No cards could be generated from this note.' }); return; }
      const { count } = await addFlashcards(draft.subjectId, cards);
      setGenState({ done: count
        ? `Created ${count} flashcard${count !== 1 ? 's' : ''} in ${subject?.name}.`
        : 'No new cards, these facts are already in your deck.' });
    } catch (e) {
      // A raw fetch/network error string means nothing to a student and isn't
      // anything they can act on — keep the detail in the console (Trello #247,
      // same pattern as Friends.jsx's addFriend, Trello #179).
      console.warn('[note] generateFlashcardsFromNotes failed:', e?.message);
      setGenState({ error: "Couldn't generate cards, check your connection and try again." });
    }
  };

  if (!selected) {
    return (
      <Box>
        <Button size="small" startIcon={<ArrowBackIcon />} onClick={() => nav('/subjects')} sx={{ mb: 1 }}>Subjects</Button>
        <EmptyState icon="📝" title="Note not found" subtitle="It may have been deleted." />
      </Box>
    );
  }

  return (
    // Notes are the one long-form surface here, so they keep a reading measure
    // rather than inheriting the full page width — prose set 1500px wide is
    // genuinely harder to read, whatever it does for the empty space.
    <Box sx={{ maxWidth: 900, mx: 'auto' }}>
      <Button size="small" startIcon={<ArrowBackIcon />} onClick={() => nav(-1)} sx={{ mb: 1 }}>Back</Button>
      <Card>
        <CardContent>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
            <TextField variant="standard" placeholder="Note title" value={draft.title}
              onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
              inputProps={{ spellCheck: false }}
              sx={{ flex: 1, minWidth: 160, '& input': { fontSize: '1.25rem', fontWeight: 700 } }} />
            <TextField select size="small" label="Subject" value={draft.subjectId || ''}
              onChange={(e) => setDraft((d) => ({ ...d, subjectId: e.target.value || null }))}
              sx={{ minWidth: 150 }}>
              <MenuItem value="">No subject</MenuItem>
              {subjects.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
            </TextField>
            <Button size="small" variant="contained" startIcon={<StyleIcon />}
              disabled={!aiConfigured() || genState?.busy} onClick={makeFlashcards}>
              Make flashcards
            </Button>
            <IconButton size="small" aria-label="Delete note" onClick={() => setConfirmDelete(true)}><DeleteOutlineIcon fontSize="small" /></IconButton>
          </Stack>

          {genState?.busy && (
            <Box sx={{ mb: 1 }}><LinearProgress sx={{ borderRadius: 9, mb: 0.5 }} />
              <Typography variant="caption" color="text.secondary">{genState.status}</Typography></Box>
          )}
          {genState?.done && <Alert severity="success" sx={{ mb: 1 }} onClose={() => setGenState(null)}>{genState.done}</Alert>}
          {genState?.error && <Alert severity="warning" sx={{ mb: 1 }} onClose={() => setGenState(null)}>{genState.error}</Alert>}

          <RichEditor
            key={id}
            initialHtml={initialHtml}
            language={language}
            onChange={(html) => setDraft((d) => ({ ...d, body: html }))}
          />
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            Saved automatically. Write freely with formatting, maths and any language, no spell-check underlines.
          </Typography>
        </CardContent>
      </Card>

      <ConfirmDialog open={confirmDelete} title="Delete this note?"
        body="The note and everything in it goes for good. Flashcards you already made from it are kept."
        onConfirm={removeNote} onClose={() => setConfirmDelete(false)} />
    </Box>
  );
}
