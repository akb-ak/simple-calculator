import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Dialog, Box, TextField, Typography, Stack, Chip, InputAdornment,
} from '@mui/material';
import { useTheme, alpha } from '@mui/material/styles';
import SearchIcon from '@mui/icons-material/Search';
import MenuBookIcon from '@mui/icons-material/MenuBook';
import PsychologyIcon from '@mui/icons-material/Psychology';
import NoteAltIcon from '@mui/icons-material/NoteAlt';
import StyleIcon from '@mui/icons-material/Style';
import DescriptionIcon from '@mui/icons-material/Description';
import AssignmentIcon from '@mui/icons-material/Assignment';
import { useData } from '../contexts/DataContext.jsx';
import { searchAll } from '../lib/search.js';
import { FONT_MONO } from '../theme.js';

const ICON = {
  subject: MenuBookIcon, topic: PsychologyIcon, note: NoteAltIcon,
  card: StyleIcon, paper: DescriptionIcon, task: AssignmentIcon,
};
const LABEL = {
  subject: 'Subject', topic: 'Topic', note: 'Note',
  card: 'Card', paper: 'Paper', task: 'Homework',
};

/**
 * Search everything, from anywhere.
 *
 * Driven by the keyboard for people who live on it and by a plain, labelled
 * button for everyone else — a palette that only opens on Ctrl+K is invisible
 * to most of the people who need it most.
 */
export default function GlobalSearch({ open, onClose }) {
  const theme = useTheme();
  const nav = useNavigate();
  const { subjects, topics, notes, flashcards, questions, tasks } = useData();
  const [q, setQ] = useState('');
  const [cursor, setCursor] = useState(0);
  const listRef = useRef(null);

  const results = useMemo(
    () => searchAll({ subjects, topics, notes, flashcards, questions, tasks }, q),
    [q, subjects, topics, notes, flashcards, questions, tasks]);

  // A fresh query starts at the top; keeping the old cursor would fire the
  // wrong result on Enter.
  useEffect(() => { setCursor(0); }, [q]);
  useEffect(() => { if (open) { setQ(''); setCursor(0); } }, [open]);

  const go = (r) => {
    if (!r) return;
    onClose();
    nav(r.route);
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(c + 1, results.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); go(results[cursor]); }
  };

  // Keep the highlighted row in view when arrowing past the fold.
  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-i="${cursor}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm"
      PaperProps={{ sx: { position: 'fixed', top: { xs: 8, sm: 64 }, m: 0, width: '100%', maxHeight: '70vh' } }}>
      <Box sx={{ p: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
        <TextField
          autoFocus fullWidth size="small" value={q} placeholder="Search subjects, topics, notes, cards…"
          onChange={(e) => setQ(e.target.value)} onKeyDown={onKeyDown}
          inputProps={{ 'aria-label': 'Search everything', spellCheck: false }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
        />
      </Box>

      <Box ref={listRef} sx={{ overflowY: 'auto', p: 1 }}>
        {q.trim().length < 2 && (
          <Typography variant="body2" color="text.secondary" sx={{ p: 2, textAlign: 'center' }}>
            Type at least two letters. Searches your subjects, topics, notes, flashcards,
            past papers and homework.
          </Typography>
        )}

        {q.trim().length >= 2 && results.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ p: 2, textAlign: 'center' }}>
            Nothing matches “{q}”.
          </Typography>
        )}

        <Stack spacing={0.5}>
          {results.map((r, i) => {
            const Icon = ICON[r.type] || PsychologyIcon;
            const active = i === cursor;
            return (
              <Box key={`${r.type}-${r.id}`} data-i={i}
                component="button" type="button"
                onClick={() => go(r)}
                onMouseEnter={() => setCursor(i)}
                sx={{
                  appearance: 'none', font: 'inherit', textAlign: 'left', width: '100%',
                  display: 'flex', alignItems: 'center', gap: 1.25, px: 1.25, py: 1,
                  border: '1px solid', borderColor: active ? 'primary.main' : 'transparent',
                  borderRadius: 1.5, cursor: 'pointer',
                  bgcolor: active ? alpha(theme.palette.primary.main, 0.1) : 'transparent',
                }}>
                <Icon fontSize="small" sx={{ color: 'text.secondary', flexShrink: 0 }} />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>{r.title}</Typography>
                  {r.sub && (
                    <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                      {r.sub}
                    </Typography>
                  )}
                </Box>
                <Chip size="small" variant="outlined" label={LABEL[r.type] || r.type}
                  sx={{ fontSize: '0.62rem', height: 20, flexShrink: 0 }} />
              </Box>
            );
          })}
        </Stack>
      </Box>

      <Box sx={{
        px: 1.5, py: 0.75, borderTop: '1px solid', borderColor: 'divider',
        fontFamily: FONT_MONO, fontSize: '0.62rem', color: 'text.secondary',
        display: { xs: 'none', sm: 'block' },
      }}>
        ↑↓ to move · ENTER to open · ESC to close
      </Box>
    </Dialog>
  );
}
