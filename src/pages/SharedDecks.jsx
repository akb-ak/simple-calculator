import { useEffect, useMemo, useState } from 'react';
import {
  Box, Typography, Stack, Card, CardContent, Button, Chip, Alert,
  Dialog, DialogTitle, DialogContent, DialogActions, MenuItem, Select,
} from '@mui/material';
import IosShareIcon from '@mui/icons-material/IosShare';
import OutlinedFlagIcon from '@mui/icons-material/OutlinedFlag';
import { useData } from '../contexts/DataContext.jsx';
import { EmptyState } from '../components/common.jsx';
import {
  sharedWithMe, reportSharedDeck, cardsToImport, SHARE_REPORT_REASONS,
} from '../lib/sharedDecks.js';

/**
 * Decks friends have shared with the signed-in student (plan So5). Sharing
 * itself happens from a subject's Cards tab (ShareDeckDialog); this is the
 * other side — see what's been shared, import a copy into a matching
 * subject, or report one.
 */
export default function SharedDecks() {
  const { subjects, addFlashcards } = useData();
  const [decks, setDecks] = useState(null); // null = loading
  const [error, setError] = useState(null);
  const [importing, setImporting] = useState(null); // deck awaiting a subject pick
  const [reporting, setReporting] = useState(null); // deck awaiting a report reason
  const [done, setDone] = useState({}); // deckId -> 'imported' | 'reported'

  useEffect(() => {
    let alive = true;
    sharedWithMe().then((d) => { if (alive) setDecks(d); })
      .catch((e) => { if (alive) setError(e?.message || 'Could not load shared decks.'); });
    return () => { alive = false; };
  }, []);

  // A deck can only be imported into a subject the student actually studies,
  // matched the same loose way library auto-import does: name + level.
  const matchingSubjects = (deck) => subjects.filter(
    (s) => s.level === deck.level && (s.course || s.name) === deck.subject);

  const runImport = async (deck, subjectId) => {
    try {
      await addFlashcards(subjectId, cardsToImport(deck));
      setDone((prev) => ({ ...prev, [deck.id]: 'imported' }));
      setImporting(null);
    } catch (e) {
      setError(e?.message || 'Could not import this deck.');
    }
  };

  const runReport = async (deck, reason) => {
    try {
      await reportSharedDeck(deck.id, reason);
      setDone((prev) => ({ ...prev, [deck.id]: 'reported' }));
      setReporting(null);
    } catch (e) {
      setError(e?.message || 'Could not send that report.');
    }
  };

  const visible = useMemo(() => (decks || []).filter((d) => done[d.id] !== 'reported'), [decks, done]);

  return (
    <Box>
      <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>Shared decks</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Flashcard decks your friends have shared with you. Importing copies the cards into one of
        your own subjects — editing them afterwards doesn&apos;t affect your friend&apos;s original.
      </Typography>

      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>{error}</Alert>}

      {decks === null ? null : !visible.length ? (
        <EmptyState icon={<IosShareIcon />} title="Nothing shared with you yet"
          subtitle="When a friend shares one of their own decks, it'll show up here." />
      ) : (
        <Stack spacing={1.5}>
          {visible.map((deck) => {
            const already = done[deck.id] === 'imported';
            const candidates = matchingSubjects(deck);
            return (
              <Card key={deck.id} variant="outlined">
                <CardContent>
                  <Stack direction="row" alignItems="flex-start" spacing={1}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 700 }}>{deck.topic}</Typography>
                      <Typography variant="body2" color="text.secondary">
                        {deck.subject} ({deck.level}) · {deck.cards.length} card{deck.cards.length === 1 ? '' : 's'}
                        {' · shared by '}{deck.ownerName || 'a friend'}
                      </Typography>
                    </Box>
                    <Chip size="small" icon={<IosShareIcon fontSize="small" />} label="Shared" />
                  </Stack>
                  <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                    <Button size="small" variant={already ? 'outlined' : 'contained'} disabled={already}
                      onClick={() => setImporting(deck)}>
                      {already ? 'Imported' : 'Import'}
                    </Button>
                    <Button size="small" color="inherit" startIcon={<OutlinedFlagIcon fontSize="small" />}
                      onClick={() => setReporting(deck)}>
                      Report
                    </Button>
                  </Stack>
                  {importing?.id === deck.id && !candidates.length && (
                    <Alert severity="info" sx={{ mt: 1.5 }}>
                      You don&apos;t have {deck.subject} ({deck.level}) added as a subject yet, so
                      there&apos;s nowhere to import this deck to.
                    </Alert>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </Stack>
      )}

      {importing && matchingSubjects(importing).length > 0 && (
        <ImportDialog deck={importing} subjects={matchingSubjects(importing)}
          onClose={() => setImporting(null)} onImport={runImport} />
      )}
      {reporting && (
        <ReportDialog deck={reporting} onClose={() => setReporting(null)} onReport={runReport} />
      )}
    </Box>
  );
}

function ImportDialog({ deck, subjects, onClose, onImport }) {
  const [subjectId, setSubjectId] = useState(subjects[0]?.id || '');
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Import &ldquo;{deck.topic}&rdquo;</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Which of your subjects should these {deck.cards.length} cards go into?
        </Typography>
        <Select fullWidth size="small" value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
          {subjects.map((s) => <MenuItem key={s.id} value={s.id}>{s.name}</MenuItem>)}
        </Select>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={() => onImport(deck, subjectId)}>Import</Button>
      </DialogActions>
    </Dialog>
  );
}

function ReportDialog({ deck, onClose, onReport }) {
  const [reason, setReason] = useState(SHARE_REPORT_REASONS[0].id);
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Report &ldquo;{deck.topic}&rdquo;</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          An admin will review it. Three reports hide a deck from everyone until that happens.
        </Typography>
        <Select fullWidth size="small" value={reason} onChange={(e) => setReason(e.target.value)}>
          {SHARE_REPORT_REASONS.map((r) => <MenuItem key={r.id} value={r.id}>{r.label}</MenuItem>)}
        </Select>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" color="error" onClick={() => onReport(deck, reason)}>Report</Button>
      </DialogActions>
    </Dialog>
  );
}
