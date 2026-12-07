import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Button, TextField, MenuItem,
  Alert, Chip, Divider, IconButton, LinearProgress, CircularProgress, Autocomplete, Link,
  Collapse, alpha,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import DeleteForeverIcon from '@mui/icons-material/DeleteForever';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import MenuBookIcon from '@mui/icons-material/MenuBook';
import { startEguideScrape, subscribeEguideJobs, subscribeEguideDecks,
         clearEguideJobs } from '../lib/scrapeApi.js';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useData } from '../contexts/DataContext.jsx';
import { EmptyState, ConfirmDialog } from '../components/common.jsx';
import { extractPdfText } from '../lib/pdfExtract.js';
import { CCEA_SUBJECTS, LEVELS, TIERS, DA_SCIENCES, isDoubleAward } from '../data/cceaSubjects.js';
import { isAdmin, publishLibraryItem, getLibraryItems, deleteLibraryItem, adminDeleteUserData } from '../lib/library.js';
import { aiConfigured, generateFlashcards, chunkText, loadAiStatus, AI_UNAVAILABLE_MESSAGE } from '../lib/ai.js';
import { getAllPublicProfiles } from '../lib/social.js';
import ClientErrorLog from '../components/ClientErrorLog.jsx';
import CardReportsQueue from '../components/CardReportsQueue.jsx';
import SharedDeckReportsQueue from '../components/SharedDeckReportsQueue.jsx';
import UserReportsQueue from '../components/UserReportsQueue.jsx';
import UsageAnalytics from '../components/UsageAnalytics.jsx';
import { FONT_MONO } from '../theme.js';
import { filterLibraryItems, LIBRARY_LIST_LIMIT } from '../lib/libraryFilter.js';

function friendlyError(e) {
  const code = e?.code || '';
  if (code === 'permission-denied') {
    return 'Permission denied. Deploy the library rules: firebase deploy --only firestore:rules --project studyapp-a5474 (and sign in as the admin account).';
  }
  if (code === 'unavailable' || /timed out|network/i.test(e?.message || '')) {
    return 'Couldn\'t reach Firestore. A privacy/ad-blocker extension or VPN is likely blocking firestore.googleapis.com, disable it for this site.';
  }
  return `${code ? code + ': ' : ''}${e?.message || 'Publish failed.'}`;
}

function FilePick({ label, file, onPick, small }) {
  const ref = useRef();
  return (
    <>
      <input ref={ref} type="file" accept="application/pdf" hidden aria-hidden="true"
        onChange={(e) => e.target.files[0] && onPick(e.target.files[0])} />
      <Button fullWidth size={small ? 'small' : 'medium'}
        variant={file ? 'contained' : 'outlined'} color={file ? 'success' : 'primary'}
        startIcon={<UploadFileIcon />} onClick={() => ref.current?.click()}
        sx={{ justifyContent: 'flex-start', textTransform: 'none' }}>
        <Box sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {file ? file.name : label}
        </Box>
      </Button>
    </>
  );
}

const PROVIDER_LABEL = { openrouter: 'OpenRouter', groq: 'Groq' };

/**
 * Read-only status for the examiner AI key.
 *
 * The key used to be typed in here and written to Firestore doc config/examiner,
 * which firestore.rules made readable by every signed-in student (Trello #127).
 * It now lives only on the Pi in ai_config.json and is never sent to a browser,
 * so there is nothing here to edit — only to confirm.
 */
function ExaminerKeyCard() {
  const [status, setStatus] = useState(null); // null = loading

  useEffect(() => {
    loadAiStatus().then(setStatus).catch(() => setStatus({ configured: false }));
  }, []);

  const ok = status?.configured;

  return (
    <Card sx={{ mt: 2 }}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
          <AutoAwesomeIcon fontSize="small" color="primary" />
          <Typography variant="subtitle2">3 · Examiner AI</Typography>
          {status && (
            <Chip size="small" color={ok ? 'success' : 'default'} variant="outlined"
              label={ok ? `Live · ${PROVIDER_LABEL[status.provider] || status.provider}` : 'Not configured'} />
          )}
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
          Marking, flashcard generation and paper review all run through the Pi, which holds
          the provider key server-side. The browser never receives it.
        </Typography>
        {status && !ok && (
          <Alert severity="warning" sx={{ mt: 1 }}>
            No key on the Pi, AI features are disabled. Add one at{' '}
            <Link href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</Link>,
            then put it in <code>pi-daemon/ai_config.json</code> as
            {' '}<code>{'{ "apiKey": "sk-or-v1-…" }'}</code> and restart
            {' '}<code>revizenai-server</code>.
          </Alert>
        )}
        {ok && !!status.models?.length && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            {status.models.length} model{status.models.length === 1 ? '' : 's'} available
            {status.visionModels?.length ? ` · ${status.visionModels.length} vision` : ''}
          </Typography>
        )}
      </CardContent>
    </Card>
  );
}

function AdminDeleteUserSection() {
  const [profiles, setProfiles] = useState(null); // null = loading
  const [selected, setSelected] = useState(null);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    getAllPublicProfiles()
      .then(setProfiles)
      .catch(() => setProfiles([]));
  }, []);

  const profileLabel = (p) => {
    const name = p.displayName || p.name || '';
    const id = p.email || p.handle || p.uid;
    return name ? `${name}, ${id}` : id;
  };

  const run = async () => {
    if (!selected || confirm !== 'DELETE' || busy) return;
    setBusy(true); setResult(null);
    try {
      await adminDeleteUserData(selected.uid);
      setResult({ type: 'success', text: `All data deleted for ${profileLabel(selected)}.` });
      setSelected(null); setConfirm('');
    } catch (e) {
      setResult({ type: 'error', text: friendlyError(e) });
    } finally { setBusy(false); }
  };

  return (
    <Card sx={{ mt: 2, border: '1px solid', borderColor: 'error.main' }}>
      <CardContent>
        <Typography variant="subtitle2" sx={{ mb: 0.5 }} color="error">4 · Delete a user's account data</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
          Permanently wipes all Firestore data for the chosen account, subjects, topics, flashcards,
          papers, notes, settings and social presence. The Firebase Auth login is <strong>not</strong> deleted.
          Type <strong>DELETE</strong> to confirm.
        </Typography>

        <Autocomplete
          options={profiles || []}
          loading={profiles === null}
          getOptionLabel={profileLabel}
          isOptionEqualToValue={(o, v) => o.uid === v.uid}
          value={selected}
          onChange={(_, v) => { setSelected(v); setConfirm(''); setResult(null); }}
          renderInput={(params) => (
            <TextField {...params} size="small" label="Search users by name / email / handle"
              InputProps={{ ...params.InputProps,
                endAdornment: (<>{profiles === null && <CircularProgress size={16} />}{params.InputProps.endAdornment}</>),
              }} />
          )}
          sx={{ mb: 1.5 }}
        />

        {selected && (
          <TextField fullWidth size="small" label='Type "DELETE" to confirm'
            value={confirm} onChange={(e) => setConfirm(e.target.value)}
            disabled={busy} sx={{ mb: 1.5 }} autoComplete="off" />
        )}

        {result && <Alert severity={result.type} sx={{ mb: 1.5 }} onClose={() => setResult(null)}>{result.text}</Alert>}

        <Button color="error" variant="contained" disabled={!selected || confirm !== 'DELETE' || busy}
          startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <DeleteForeverIcon />}
          onClick={run}>
          {busy ? 'Deleting…' : 'Delete all data for this user'}
        </Button>
      </CardContent>
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// eGuide flashcard scraper section
// ─────────────────────────────────────────────────────────────────────────────

function LogLine({ line }) {
  const theme = useTheme();
  const color = line.includes('✓') || line.includes('OK') ? theme.palette.success.main
    : line.includes('FAIL') || line.includes('FATAL') || line.includes('ERROR') ? theme.palette.error.main
    : line.includes('WARN') ? theme.palette.warning.main
    : line.includes('──') ? theme.palette.primary.main
    : '#c9d1d9';
  return (
    <Box component="div" sx={{ color, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
      {line}
    </Box>
  );
}

function EguideScrapeSection() {
  const [busy, setBusy]             = useState(false);
  const [msg, setMsg]               = useState(null);
  const [jobs, setJobs]             = useState([]);
  const [activeJobId, setActiveJobId] = useState(null);
  const [decks, setDecks]           = useState([]);
  const [expandedDeck, setExpandedDeck] = useState(null);
  const logRef = useRef(null);

  const activeJob = jobs.find((j) => j.id === activeJobId);
  const logs = activeJob?.log || [];

  // Subscribe to eguide jobs
  useEffect(() => {
    const unsub = subscribeEguideJobs((j) => {
      setJobs(j);
      const running = j.find((x) => x.status === 'running');
      if (running && !activeJobId) setActiveJobId(running.id);
    });
    return unsub;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Subscribe to decks for the selected job
  useEffect(() => {
    if (!activeJobId) { setDecks([]); return; }
    const unsub = subscribeEguideDecks(activeJobId, setDecks);
    return unsub;
  }, [activeJobId]);

  // Auto-scroll log to the bottom whenever new lines arrive
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logs.length]);

  // Decks grouped by subject, each sorted by unit/label
  const decksBySubject = useMemo(() => {
    const groups = {};
    for (const d of decks) {
      const k = d.subjectName || 'Unknown';
      (groups[k] = groups[k] || []).push(d);
    }
    return Object.entries(groups)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([subject, ds]) => ({
        subject,
        decks: [...ds].sort((a, b) => (a.title || '').localeCompare(b.title || '')),
        totalCards: ds.reduce((s, d) => s + (d.cardCount || 0), 0),
      }));
  }, [decks]);

  const totalCards = decks.reduce((s, d) => s + (d.cardCount || 0), 0);

  const start = async (force = false) => {
    setBusy(true); setMsg(null);
    try {
      const { jobId } = await startEguideScrape({ force });
      setActiveJobId(jobId);
      setDecks([]);
      setMsg({ type: 'success', text: 'eGuide job queued, the Pi will pick it up within seconds. Close this page whenever and come back later.' });
    } catch (e) {
      setMsg({ type: 'error', text: friendlyError(e) });
    } finally { setBusy(false); }
  };

  return (
    <Card sx={{ mt: 2 }}>
      <CardContent>
        {/* Header */}
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
          <MenuBookIcon fontSize="small" color="secondary" />
          <Typography variant="subtitle2">6 · eGuide flashcard scraper</Typography>
          {activeJob && (
            <Chip size="small"
              label={activeJob.status === 'running' ? 'Running…' : activeJob.status === 'done' ? 'Done' : activeJob.status}
              color={activeJob.status === 'done' ? 'success' : activeJob.status === 'running' ? 'info' : 'default'} />
          )}
          {totalCards > 0 && (
            <Chip size="small" variant="outlined" color="secondary"
              label={`${totalCards.toLocaleString()} cards · ${decks.length} decks`} />
          )}
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
          Crawls every CCEA subject support page, downloads each eGuide PDF, extracts the text,
          and runs AI to generate per-unit flashcard decks published straight to the library.{' '}
          <strong>Close this page whenever, the Pi runs it all in the background.</strong>
        </Typography>

        {/* Job history selector */}
        {jobs.length > 0 && (
          <Stack spacing={0.5} sx={{ mb: 2 }}>
            {jobs.map((j) => (
              <Stack key={j.id} direction="row" alignItems="center" spacing={1}
                sx={{ cursor: 'pointer', px: 1, py: 0.75, borderRadius: 1.5,
                  bgcolor: activeJobId === j.id ? 'action.selected' : 'transparent',
                  border: '1px solid', borderColor: activeJobId === j.id ? 'primary.main' : 'transparent',
                  '&:hover': { bgcolor: 'action.hover' } }}
                onClick={() => setActiveJobId(j.id)}>
                <Chip size="small"
                  label={j.status === 'running' ? 'Running' : j.status === 'done' ? 'Done' : j.status}
                  color={j.status === 'done' ? 'success' : j.status === 'running' ? 'info' : 'default'} />
                <Typography variant="caption" sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}
                  color={j.status === 'error' ? 'error.main' : undefined}>
                  {j.status === 'error' && (j.errorMessage ? `${j.errorMessage} · ` : 'Failed · ')}
                  {j.stats?.ok ?? 0} decks · {j.stats?.error ?? 0} failed
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {j.createdBy?.split('@')[0]}
                </Typography>
              </Stack>
            ))}
          </Stack>
        )}

        {/* Live log terminal */}
        {logs.length > 0 && (
          <Box sx={{ mb: 2 }}>
            <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.75 }}>
              <Typography variant="caption"
                sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: 'text.secondary' }}>
                Live log
              </Typography>
              <Chip size="small" variant="outlined"
                label={`${logs.length} lines · ${activeJob?.stats?.ok ?? 0} done · ${activeJob?.stats?.error ?? 0} err`} />
            </Stack>
            <Box ref={logRef} sx={{
              fontFamily: '"SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace',
              fontSize: '0.7rem', lineHeight: 1.6,
              maxHeight: '42vh', overflowY: 'auto',
              bgcolor: '#0d1117', p: 1.5, borderRadius: 1.5,
              border: '1px solid', borderColor: 'divider',
            }}>
              {logs.map((line, i) => <LogLine key={i} line={line} />)}
            </Box>
          </Box>
        )}

        {/* Generated decks preview */}
        {decksBySubject.length > 0 && (
          <Box sx={{ mb: 2 }}>
            <Typography variant="caption"
              sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5,
                color: 'text.secondary', display: 'block', mb: 1 }}>
              Generated decks, {decksBySubject.length} subjects
            </Typography>
            <Stack spacing={1}>
              {decksBySubject.map(({ subject, decks: subDecks, totalCards: subTotal }) => (
                <Card key={subject} variant="outlined">
                  <CardContent sx={{ py: '10px !important', '&:last-child': { pb: '10px !important' } }}>
                    {/* Subject header */}
                    <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.75 }}>
                      <Typography variant="body2" fontWeight={700} sx={{ flex: 1 }}>{subject}</Typography>
                      <Chip size="small" label={`${subTotal} cards`} color="secondary" variant="outlined" />
                      <Chip size="small" label={`${subDecks.length} deck${subDecks.length !== 1 ? 's' : ''}`} />
                    </Stack>

                    {/* Per-deck rows */}
                    <Stack spacing={0.25}>
                      {subDecks.map((deck) => (
                        <Box key={deck.id}>
                          <Stack direction="row" alignItems="center" spacing={1}
                            sx={{ cursor: 'pointer', px: 0.75, py: 0.5, borderRadius: 1,
                              '&:hover': { bgcolor: 'action.hover' } }}
                            onClick={() => setExpandedDeck(expandedDeck === deck.id ? null : deck.id)}>
                            <Typography variant="caption" sx={{ flex: 1, fontWeight: 500 }} noWrap>
                              {deck.title}
                            </Typography>
                            {deck.tier && <Chip size="small" label={deck.tier} variant="outlined" sx={{ height: 18, fontSize: '0.65rem' }} />}
                            <Chip size="small" label={`${deck.cardCount} cards`} sx={{ height: 18, fontSize: '0.65rem' }} />
                            {expandedDeck === deck.id
                              ? <ExpandLessIcon sx={{ fontSize: 16, color: 'text.secondary', flexShrink: 0 }} />
                              : <ExpandMoreIcon sx={{ fontSize: 16, color: 'text.secondary', flexShrink: 0 }} />}
                          </Stack>

                          <Collapse in={expandedDeck === deck.id}>
                            <Box sx={{ ml: 1, mt: 0.5, mb: 1 }}>
                              {/* Sample cards */}
                              <Stack spacing={0.5}>
                                {(deck.cards || []).slice(0, 6).map((c, ci) => (
                                  <Box key={ci} sx={{
                                    p: 1, borderRadius: 1,
                                    bgcolor: (t) => alpha(t.palette.secondary.main, 0.05),
                                    border: '1px solid', borderColor: 'divider',
                                  }}>
                                    <Typography variant="caption" sx={{ fontWeight: 700, display: 'block', mb: 0.25 }}>
                                      Q: {c.front}
                                    </Typography>
                                    <Typography variant="caption" color="text.secondary">
                                      A: {c.back}
                                    </Typography>
                                  </Box>
                                ))}
                              </Stack>
                              {(deck.cards?.length || 0) > 6 && (
                                <Typography variant="caption" color="text.secondary"
                                  sx={{ display: 'block', mt: 0.5, pl: 0.5 }}>
                                  …and {deck.cards.length - 6} more cards in this deck
                                </Typography>
                              )}
                            </Box>
                          </Collapse>
                        </Box>
                      ))}
                    </Stack>
                  </CardContent>
                </Card>
              ))}
            </Stack>
          </Box>
        )}

        {msg && (
          <Alert severity={msg.type} sx={{ mb: 1.5 }} onClose={() => setMsg(null)}>
            {msg.text}
          </Alert>
        )}

        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <Button variant="contained" color="secondary"
            disabled={busy}
            startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <MenuBookIcon />}
            onClick={() => start(false)}>
            {busy ? 'Queuing…' : 'Scrape eGuides & generate flashcards'}
          </Button>
          <Button variant="outlined" color="secondary"
            disabled={busy}
            onClick={() => start(true)}>
            Force re-scrape all
          </Button>
          {jobs.length > 0 && (
            <Button variant="outlined" color="error" size="small"
              disabled={busy}
              startIcon={<DeleteOutlineIcon />}
              onClick={async () => {
                await clearEguideJobs();
                setJobs([]); setActiveJobId(null); setDecks([]);
              }}>
              Clear jobs
            </Button>
          )}
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          One deck per eGuide PDF (per unit / tier). Decks publish straight to the library and
          auto-deliver to students studying each subject. Requires OpenRouter key in{' '}
          <code>pi-daemon/ai_config.json</code>.
        </Typography>
      </CardContent>
    </Card>
  );
}

export default function Admin() {
  const { user } = useAuth();
  const { deleteLibraryData, nukeAllContent } = useData();
  const [items, setItems] = useState([]);
  const reloadItems = () => getLibraryItems().then(setItems).catch(() => {});
  useEffect(() => { reloadItems(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [nuking, setNuking] = useState(false);
  const [confirmNukeUser, setConfirmNukeUser] = useState(false);
  const [confirmDeleteAllItems, setConfirmDeleteAllItems] = useState(false);
  // Collapsed and searchable: with 16,000+ items the list pushed everything
  // below it off a scrollable page (Trello #215).
  const [libOpen, setLibOpen] = useState(false);
  const [libQuery, setLibQuery] = useState('');
  const libMatches = useMemo(() => filterLibraryItems(items, libQuery), [items, libQuery]);
  const libCounts = useMemo(() => ({
    papers: items.filter((it) => it.kind === 'paper').length,
    decks: items.filter((it) => it.kind !== 'paper').length,
  }), [items]);

  const [meta, setMeta] = useState({ subjectName: '', subSubject: '', level: 'GCSE', tier: '', title: '' });
  const setM = (patch) => setMeta((m) => ({ ...m, ...patch }));
  const da = isDoubleAward(meta.subjectName);

  // Deck (spec → cards)
  const [specFile, setSpecFile] = useState(null);
  const [specText, setSpecText] = useState(null);

  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const [msg, setMsg] = useState(null);

  if (!isAdmin(user)) {
    return <EmptyState icon="🔒" title="Admins only"
      subtitle="This area is for the RevizeNAI content team." />;
  }

  const handleNukeUserData = async () => {
    setNuking(true);
    try {
      await nukeAllContent();
      setMsg({ type: 'success', text: 'Done, all questions and flashcards deleted.' });
    } catch (e) {
      setMsg({ type: 'error', text: friendlyError(e) });
    } finally {
      setNuking(false);
    }
  };

  const metaError = () => {
    if (!meta.subjectName) return 'Choose a subject above first.';
    return null;
  };
  const genSubjectName = () =>
    (da && meta.subSubject) ? `${meta.subSubject} (GCSE Double Award Science)` : meta.subjectName;
  const labelSuffix = () => `${da && meta.subSubject ? ` ${meta.subSubject}` : ''}${meta.tier ? ` ${meta.tier}` : ''}`;

  // ── deck (spec → cards) ──
  const readSpec = async () => {
    if (!specFile) return;
    setBusy(true); setMsg(null); setSpecText(null); setStatus('Reading specification…');
    try {
      const text = await extractPdfText(specFile, (i, n) => setStatus(`Reading… page ${i}/${n}`));
      setSpecText(text);
      setMsg({ type: 'success', where: 'deck', text: `Read ${(text.length / 1000).toFixed(0)}k characters. Generate & publish below.` });
    } catch (e) {
      setMsg({ type: 'error', where: 'deck', text: friendlyError(e) });
    } finally { setBusy(false); setStatus(null); }
  };

  const generateAndPublishDeck = async () => {
    const err = metaError();
    if (err) { setMsg({ type: 'warning', where: 'deck', text: err }); return; }
    if (!specText) { setMsg({ type: 'warning', where: 'deck', text: 'Read a specification PDF first.' }); return; }
    if (!aiConfigured()) { setMsg({ type: 'error', where: 'deck', text: AI_UNAVAILABLE_MESSAGE }); return; }
    setBusy(true); setMsg(null); setStatus('Generating cards…');
    try {
      const chunks = chunkText(specText, 6000);
      const allCards = await generateFlashcards({
        subject: da ? 'GCSE Double Award Science (Biology, Chemistry and Physics)' : genSubjectName(),
        level: meta.level, chunks, splitScience: da,
        onProgress: ({ chunk, total, cards }) => setStatus(`Generating cards… ${chunk}/${total} sections · ${cards} cards`),
      });
      if (!allCards.length) throw new Error('No cards could be generated from this spec.');

      if (da) {
        const byScience = {};
        for (const c of allCards) (byScience[c.subScience || 'Unknown'] = byScience[c.subScience || 'Unknown'] || []).push(c);
        const sciences = Object.keys(byScience).filter((s) => DA_SCIENCES.includes(s));
        if (!sciences.length) throw new Error('Couldn\'t identify Biology/Chemistry/Physics sections in this spec.');
        let total = 0;
        for (let idx = 0; idx < sciences.length; idx++) {
          const sci = sciences[idx];
          setStatus(`Publishing ${sci} (${idx + 1}/${sciences.length})…`);
          await publishLibraryItem({
            kind: 'deck', subjectName: meta.subjectName, subSubject: sci,
            level: meta.level, tier: meta.tier || null,
            title: meta.title.trim() ? `${meta.title.trim()}, ${sci}` : `${meta.subjectName} ${sci}${meta.tier ? ` ${meta.tier}` : ''} cards`,
            cards: byScience[sci], cardCount: byScience[sci].length, createdBy: user.email,
          });
          total += byScience[sci].length;
        }
        setMsg({ type: 'success', where: 'deck', text: `Published ${total} cards across ${sciences.join(', ')}.` });
      } else {
        setStatus(`Publishing ${allCards.length} cards…`);
        await publishLibraryItem({
          kind: 'deck', subjectName: meta.subjectName, subSubject: null,
          level: meta.level, tier: meta.tier || null,
          title: meta.title.trim() || `${meta.subjectName}${labelSuffix()} cards`,
          cards: allCards, cardCount: allCards.length, createdBy: user.email,
        });
        setMsg({ type: 'success', where: 'deck', text: `Published ${allCards.length} cards.` });
      }
      setSpecText(null); setSpecFile(null);
      reloadItems();
    } catch (e) {
      setMsg({ type: 'error', where: 'deck', text: friendlyError(e) });
    } finally { setBusy(false); setStatus(null); }
  };

  const subjectOptions = CCEA_SUBJECTS[meta.level] || [];

  return (
    <Box>
      <Typography variant="h6">Admin · content library</Typography>
      <Typography variant="caption" color="text.secondary">
        Publish once, cards + papers auto-deliver to every student studying that subject. Written answers are marked by the AI examiner.
      </Typography>

      <ClientErrorLog />
      <CardReportsQueue />
      <SharedDeckReportsQueue />
      <UserReportsQueue />
      <UsageAnalytics />

      {/* Danger zone */}
      <Box sx={{ mt: 1.5, mb: 1, p: 1.5, border: '1px solid', borderColor: 'error.main', borderRadius: 2 }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between">
          <Typography variant="caption" color="error">Danger zone, clears all imported questions &amp; flashcards from your account</Typography>
          <Button size="small" color="error" variant="contained" disabled={nuking}
            startIcon={nuking ? <CircularProgress size={14} color="inherit" /> : <DeleteOutlineIcon />}
            onClick={() => setConfirmNukeUser(true)}>
            {nuking ? 'Deleting…' : 'Clear all user data'}
          </Button>
        </Stack>
      </Box>
      <ConfirmDialog open={confirmNukeUser} title="Delete all your imported content?"
        body="All imported questions and flashcards on your account are deleted. This cannot be undone."
        onConfirm={handleNukeUserData} onClose={() => setConfirmNukeUser(false)} />

      {msg && !msg.where && (
        <Alert severity={msg.type} sx={{ mt: 1.5 }} onClose={() => setMsg(null)}>{msg.text}</Alert>
      )}

      {status && (
        <Box sx={{ mt: 2 }}>
          <LinearProgress sx={{ borderRadius: 9, mb: 0.5 }} />
          <Typography variant="caption" color="text.secondary">{status}</Typography>
        </Box>
      )}

      {/* Shared metadata */}
      <Card sx={{ mt: 2 }}>
        <CardContent>
          <Typography variant="subtitle2" sx={{ mb: 1.5 }}>1 · Content details (applies to everything below)</Typography>
          <Stack spacing={1.5}>
            <Stack direction="row" spacing={1.5}>
              <TextField select size="small" label="Level" value={meta.level}
                onChange={(e) => setM({ level: e.target.value, subjectName: '', subSubject: '' })} sx={{ flex: 1 }}>
                {LEVELS.map((l) => <MenuItem key={l} value={l}>{l}</MenuItem>)}
              </TextField>
              <TextField select size="small" label="Subject" value={meta.subjectName}
                onChange={(e) => setM({ subjectName: e.target.value, subSubject: '' })} sx={{ flex: 2 }}>
                {subjectOptions.map((s) => <MenuItem key={s.name} value={s.name}>{s.name}</MenuItem>)}
              </TextField>
            </Stack>
            {da && (
              <TextField select size="small" label="Which science?" value={meta.subSubject}
                onChange={(e) => setM({ subSubject: e.target.value })}
                helperText="Leave blank for specs, they auto-split into the three sciences.">
                <MenuItem value="">For specs: auto-split</MenuItem>
                {DA_SCIENCES.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
              </TextField>
            )}
            <TextField select size="small" label="Tier" value={meta.tier}
              onChange={(e) => setM({ tier: e.target.value })}>
              <MenuItem value="">Both / none</MenuItem>
              {TIERS.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
            </TextField>
          </Stack>
        </CardContent>
      </Card>

      {/* Deck publish — the past-paper uploader was removed from the admin
          panel; students import papers themselves via Practice. */}
      <Card sx={{ mt: 2 }}>
        <CardContent>
          <Typography variant="subtitle2" sx={{ mb: 0.5 }}>2 · Publish a card deck (from a spec)</Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
            The spec is read, cards are generated and tagged with topic numbers, then stored.
            {da && ' Double Award specs auto-split into Biology, Chemistry and Physics.'}
          </Typography>
          <Box sx={{ mb: 1.5 }}><FilePick label="Specification PDF" file={specFile} onPick={setSpecFile} /></Box>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button variant="outlined" onClick={readSpec} disabled={!specFile || busy}>Read</Button>
            <Button variant="contained" startIcon={busy ? <CircularProgress size={16} color="inherit" /> : <AutoAwesomeIcon />}
              onClick={generateAndPublishDeck} disabled={!specText || busy}>Generate &amp; publish deck</Button>
          </Stack>
          {msg?.where === 'deck' && <Alert severity={msg.type} sx={{ mt: 1.5 }} onClose={() => setMsg(null)}>{msg.text}</Alert>}
        </CardContent>
      </Card>

      {/* Published list */}
      <Card sx={{ mt: 2 }}>
        <CardContent>
          <Stack direction="row" alignItems="center" justifyContent="space-between"
            sx={{ mb: libOpen ? 1.5 : 0 }}>
            <Button onClick={() => setLibOpen((o) => !o)} color="inherit" sx={{ textTransform: 'none', px: 0.5 }}
              endIcon={libOpen ? <ExpandLessIcon /> : <ExpandMoreIcon />}>
              <Typography variant="subtitle2" component="span">
                Published ({items.length.toLocaleString()})
                <Typography component="span" variant="caption" color="text.secondary">
                  {' '}· {libCounts.papers.toLocaleString()} papers · {libCounts.decks.toLocaleString()} decks
                </Typography>
              </Typography>
            </Button>
            {libOpen && items.length > 0 && (
              <Button size="small" color="error" variant="outlined"
                startIcon={nuking ? <CircularProgress size={14} color="inherit" /> : <DeleteOutlineIcon />}
                disabled={nuking}
                onClick={() => setConfirmDeleteAllItems(true)}>
                Delete all
              </Button>
            )}
          </Stack>
          <ConfirmDialog open={confirmDeleteAllItems} title={`Delete all ${items.length} published items?`}
            body="This removes them for all users. Your own imported content is unaffected."
            onConfirm={async () => {
              setNuking(true);
              try {
                await Promise.all(items.map((it) => deleteLibraryItem(it.id)));
                setItems([]);
              } catch (e) {
                setMsg({ type: 'error', text: friendlyError(e) });
                reloadItems();
              } finally { setNuking(false); }
            }} onClose={() => setConfirmDeleteAllItems(false)} />
          <Collapse in={libOpen} unmountOnExit>
          <TextField size="small" fullWidth autoFocus value={libQuery} onChange={(e) => setLibQuery(e.target.value)}
            placeholder="Search by title, subject, level, unit, year, paper or deck" sx={{ mb: 1.5 }} />
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
            {libMatches.length > LIBRARY_LIST_LIMIT
              ? `Showing ${LIBRARY_LIST_LIMIT} of ${libMatches.length.toLocaleString()} matches, search to narrow it down.`
              : `${libMatches.length.toLocaleString()} match${libMatches.length === 1 ? '' : 'es'}.`}
          </Typography>
          <Stack spacing={1}>
            {libMatches.slice(0, LIBRARY_LIST_LIMIT).map((it) => (
              <Stack key={it.id} direction="row" alignItems="center" spacing={1}>
                <Chip size="small" label={it.kind === 'paper' ? 'Paper' : 'Deck'}
                  color={it.kind === 'paper' ? 'primary' : 'secondary'} />
                <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>
                  {it.title}
                  <Typography component="span" variant="caption" color="text.secondary">
                    {' '}· {it.subjectName}{it.subSubject ? ` (${it.subSubject})` : ''} {it.level}{it.tier ? ` ${it.tier}` : ''}
                    {it.unit ? ` · ${it.unit}` : ''}
                    {it.kind === 'deck' && it.cardCount != null ? ` · ${it.cardCount} cards` : ''}
                    {it.kind === 'paper' && it.qCount != null ? ` · ${it.qCount} Q` : ''}
                  </Typography>
                </Typography>
                <IconButton size="small" disabled={nuking} aria-label={`Delete ${it.subjectName || 'this item'}`} onClick={async () => {
                  await deleteLibraryData(it.id);
                  await deleteLibraryItem(it.id);
                  setItems((prev) => prev.filter((x) => x.id !== it.id));
                }}><DeleteOutlineIcon fontSize="small" /></IconButton>
              </Stack>
            ))}
            {items.length === 0 && <Typography variant="caption" color="text.secondary">Nothing published yet.</Typography>}
          </Stack>
          </Collapse>
        </CardContent>
      </Card>
      <ExaminerKeyCard />
      <EguideScrapeSection />
      <AdminDeleteUserSection />

      <Divider sx={{ my: 2 }} />
    </Box>
  );
}
