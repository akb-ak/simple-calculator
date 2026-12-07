import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Button, TextField, Chip,
  Alert, IconButton, Dialog, DialogTitle, DialogContent, DialogActions, Divider,
  CircularProgress, Link, alpha,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import DescriptionIcon from '@mui/icons-material/Description';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import SwapVertIcon from '@mui/icons-material/SwapVert';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/Edit';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import RocketLaunchIcon from '@mui/icons-material/RocketLaunch';
import { useData } from '../contexts/DataContext.jsx';
import { EmptyState, ConfirmDialog, BUTTON_RESET } from './common.jsx';
import { scrapeFromPdfs, sniffPdfType } from '../lib/pdfExtract.js';
import { FONT_MONO } from '../theme.js';

const TYPE_COLOURS = {
  matching: 'info', mcq: 'secondary', wordbank: 'primary',
  translation: 'success', gapfill: 'warning', short_answer: 'default', working: 'error',
};

const CCEA_FALLBACK = 'https://ccea.org.uk/about/past-papers-mark-schemes';
const MAX_MB = 20;

function QuestionEditor({ open, q, onClose, onSave }) {
  const [draft, setDraft] = useState(q);
  useEffect(() => { setDraft(q); }, [q]);
  if (!draft) return null;
  const setPart = (i, patch) => setDraft((d) => ({
    ...d, parts: d.parts.map((p, idx) => idx === i ? { ...p, ...patch } : p),
  }));
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Edit Q{draft.n}, {draft.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label="Instruction" value={draft.instruction || ''} multiline
            onChange={(e) => setDraft({ ...draft, instruction: e.target.value })} />
          <TextField label="Context / passage" value={draft.context || ''} multiline minRows={2}
            onChange={(e) => setDraft({ ...draft, context: e.target.value })} />
          <Divider>Parts</Divider>
          {draft.parts.map((p, i) => (
            <Card key={p.part} variant="outlined">
              <CardContent sx={{ py: 1.5 }}>
                <Typography variant="caption" color="text.secondary">Part ({p.part}) · {p.marks} mark(s)</Typography>
                <TextField fullWidth size="small" label="Stem" sx={{ my: 1 }} value={p.stem || ''}
                  onChange={(e) => setPart(i, { stem: e.target.value })} />
                {(draft.type === 'mcq') && (p.options || []).map((o, oi) => (
                  <TextField key={oi} fullWidth size="small" sx={{ mb: 1 }}
                    label={`Option ${o.label}`} value={o.text || ''}
                    onChange={(e) => setPart(i, {
                      options: p.options.map((x, idx) => idx === oi ? { ...x, text: e.target.value } : x),
                    })} />
                ))}
                <TextField size="small" label="Correct answer (mark scheme)" value={p.answer?.raw || ''}
                  onChange={(e) => setPart(i, {
                    answer: { ...p.answer, raw: e.target.value,
                      points: [{ marks: p.marks || 1, accept: [e.target.value] }] },
                  })} />
              </CardContent>
            </Card>
          ))}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={() => { onSave(draft); onClose(); }}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

// One filled slot row: QP or MS with the chosen file.
function SlotRow({ icon, label, file, onClear }) {
  return (
    <Stack direction="row" alignItems="center" spacing={1.25} sx={{
      px: 1.5, py: 1, border: '2px solid', borderColor: file ? 'success.main' : 'divider',
      borderRadius: 1.5, bgcolor: 'background.paper',
    }}>
      {icon}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontFamily: FONT_MONO, fontSize: '0.6rem', letterSpacing: '0.12em', color: 'text.secondary', textTransform: 'uppercase' }}>
          {label}
        </Typography>
        <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
          {file ? file.name : 'Waiting for file…'}
        </Typography>
      </Box>
      {file
        ? <IconButton size="small" aria-label="Clear selected file" onClick={onClear}><DeleteOutlineIcon fontSize="small" /></IconButton>
        : <CircularProgress size={14} sx={{ opacity: 0.35 }} variant="determinate" value={100} />}
    </Stack>
  );
}

/**
 * Paper importer — lives on the subject page, so the subject is already known
 * (no "attach to subject" step). One drop zone takes both PDFs; what each file
 * IS gets read from its cover page, so filenames don't matter. One button
 * parses + adds the questions in a single step.
 */
export default function PaperImporter({ subjectId }) {
  const theme = useTheme();
  const edge = theme.custom?.edge || theme.palette.divider;
  const { subjects, questions, importQuestionBank, deletePaper, updateQuestion } = useData();
  const inputRef = useRef();
  const [files, setFiles] = useState({ paper: null, ms: null });
  const [sniffing, setSniffing] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const [msg, setMsg] = useState(null);
  const [editing, setEditing] = useState(null);
  const [deletePp, setDeletePp] = useState(null); // paper pending deletion

  const subject = subjects.find((s) => s.id === subjectId);

  const papers = useMemo(() => {
    const m = {};
    for (const q of questions.filter((x) => x.subjectId === subjectId)) {
      const k = q.paperId || 'unknown';
      (m[k] = m[k] || { paperId: k, label: q.paperLabel, items: [] }).items.push(q);
    }
    return Object.values(m);
  }, [questions, subjectId]);

  if (!subject) {
    return <EmptyState icon="▦" title="Open a subject first"
      subtitle="Papers are uploaded from inside a subject page, so they file themselves automatically." />;
  }

  // ── file intake: sniff each PDF's cover page and route it ────────────────
  const addFiles = async (fileList) => {
    const all = [...fileList].filter((f) => /\.pdf$/i.test(f.name));
    if (!all.length) return;
    setSniffing(true); setMsg(null);
    const notes = [];
    const pdfs = all.filter((f) => {
      if (f.size > MAX_MB * 1024 * 1024) {
        notes.push(`Skipped “${f.name}”, it's over the ${MAX_MB}MB limit (a phone-camera scan is often too big — try a lower-resolution scan or fewer pages).`);
        return false;
      }
      return true;
    });
    const next = { ...files };
    for (const f of pdfs) {
      try {
        const { isMs, nonStandard } = await sniffPdfType(f);
        if (nonStandard) {
          notes.push(`Skipped “${f.name}”, only standard English-medium papers work (no MV / Irish-medium).`);
          continue;
        }
        if (isMs) next.ms = f;
        else next.paper = f;
      } catch {
        // Couldn't read it at all — drop it into the first empty slot.
        if (!next.paper) next.paper = f; else next.ms = f;
      }
    }
    setFiles(next);
    setSniffing(false);
    if (notes.length) setMsg({ type: 'warning', text: notes.join(' ') });
  };

  const swap = () => setFiles((f) => ({ paper: f.ms, ms: f.paper }));

  // ── one-click: parse AND import ──────────────────────────────────────────
  const buildAndImport = async () => {
    if (!files.paper || !files.ms) return;
    setBusy(true); setMsg(null);
    try {
      setStatus('Reading PDFs…');
      const result = await scrapeFromPdfs(files.paper, files.ms, {
        subject: subject.name, level: subject.level, tier: subject.tier, subjectMode: 'ai',
      }, setStatus);
      setStatus(`Adding ${result.questions.length} questions…`);
      const r = await importQuestionBank(subjectId, { ...result, meta: { ...result.meta, subjectMode: 'ai' } }, subject.name);
      setMsg({
        type: 'success',
        text: `Done, ${r.count} question${r.count !== 1 ? 's' : ''} added to ${subject.name}. They're ready to practise now.`,
      });
      setFiles({ paper: null, ms: null });
    } catch (e) {
      // e.message is whatever the PDF-scrape/AI question-bank pipeline actually
      // threw (a worker timeout, a malformed PDF, a provider error string) —
      // not something a student can act on (same pattern as MockStudio.jsx).
      console.warn('[paper-import] buildAndImport failed:', e?.message);
      setMsg({ type: 'error', text: 'Could not import that paper. Check the files and try again.' });
    } finally { setBusy(false); setStatus(null); }
  };

  const bothIn = files.paper && files.ms;
  const oneIn = files.paper || files.ms;

  return (
    <Box>
      <Card>
        <CardContent>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
            <Typography variant="subtitle1" sx={{ flex: 1 }}>Add a past paper</Typography>
            <Chip size="small" label={`${subject.name} · ${subject.level}${subject.tier ? ` · ${subject.tier}` : ''}`} />
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Drop in the question paper and its mark scheme, everything else is automatic.
            Files are read on your device and never leave your browser.
          </Typography>

          {/* Step 1 — get the PDFs */}
          <Button fullWidth variant="outlined" endIcon={<OpenInNewIcon />}
            component={Link} href={subject?.papersUrl || CCEA_FALLBACK}
            target="_blank" rel="noopener" sx={{ mb: 1.5 }}>
            1 · Get {subject.name} papers from CCEA
          </Button>

          {/* Step 2 — drop zone */}
          {/* `hidden` already removes this from the accessibility tree in a
              real browser; aria-hidden just says so explicitly, since the
              visible drop zone below is the actual control. */}
          <input ref={inputRef} type="file" accept="application/pdf" hidden multiple aria-hidden="true"
            onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
          <Box component="button" type="button" aria-label="Drop or choose the paper and mark scheme PDFs"
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setDragOver(false); addFiles(e.dataTransfer.files); }}
            sx={{
              ...BUTTON_RESET, display: 'block', width: '100%',
              p: oneIn ? 2 : 4, textAlign: 'center', mb: 1.5,
              border: `2px dashed ${dragOver ? theme.palette.primary.main : edge}`,
              borderRadius: 1.5,
              bgcolor: dragOver ? alpha(theme.palette.primary.main, 0.06) : 'transparent',
              transition: 'border-color .12s, background-color .12s',
            }}>
            <UploadFileIcon sx={{ fontSize: 30, color: dragOver ? 'primary.main' : 'text.disabled', mb: 0.5 }} />
            <Typography variant="body2" sx={{ fontWeight: 700 }}>
              2 · Drop both PDFs here (or click)
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Select the paper and mark scheme together, each file is identified
              by reading it, so names like “p2ms.pdf” are fine.
            </Typography>
            {sniffing && <CircularProgress size={18} sx={{ display: 'block', mx: 'auto', mt: 1 }} />}
          </Box>

          {/* Slots */}
          {oneIn && (
            <Stack spacing={1} sx={{ mb: 1.5 }}>
              <SlotRow icon={<DescriptionIcon sx={{ color: files.paper ? 'success.main' : 'text.disabled' }} />}
                label="Question paper" file={files.paper}
                onClear={() => setFiles((f) => ({ ...f, paper: null }))} />
              <Stack direction="row" justifyContent="center">
                <Button size="small" startIcon={<SwapVertIcon />} onClick={swap} sx={{ py: 0 }}>
                  Swap
                </Button>
              </Stack>
              <SlotRow icon={<FactCheckIcon sx={{ color: files.ms ? 'success.main' : 'text.disabled' }} />}
                label="Mark scheme" file={files.ms}
                onClear={() => setFiles((f) => ({ ...f, ms: null }))} />
            </Stack>
          )}

          {/* Step 3 — the only button */}
          <Button fullWidth size="large" variant="contained" disabled={!bothIn || busy}
            onClick={buildAndImport}
            startIcon={busy ? <CircularProgress size={18} color="inherit" /> : <RocketLaunchIcon />}>
            {busy ? (status || 'Working…') : '3 · Build my question bank'}
          </Button>

          {msg && <Alert severity={msg.type} sx={{ mt: 1.5 }} onClose={() => setMsg(null)}>{msg.text}</Alert>}
        </CardContent>
      </Card>

      {/* Imported papers for this subject */}
      {papers.length > 0 && (
        <Card sx={{ mt: 2 }}>
          <CardContent>
            <Typography variant="subtitle1" sx={{ mb: 1.5 }}>Your {subject.name} papers</Typography>
            <Stack spacing={1.5}>
              {papers.map((pp) => (
                <Box key={pp.paperId}>
                  <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
                    <Typography variant="subtitle2" sx={{ flex: 1 }}>
                      {pp.label || pp.paperId} · {pp.items.length} questions
                    </Typography>
                    <IconButton size="small"
                      aria-label={`Delete ${pp.label || 'paper'}`}
                      onClick={() => setDeletePp(pp)}>
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  </Stack>
                  <Stack spacing={0.5}>
                    {pp.items.sort((a, b) => a.n - b.n).map((q) => (
                      <Card key={q.id} variant="outlined">
                        <CardContent sx={{ py: 1, display: 'flex', alignItems: 'center', gap: 1 }}>
                          <Chip size="small" color={TYPE_COLOURS[q.type] || 'default'} label={q.type} />
                          <Typography variant="body2" sx={{ flex: 1 }} noWrap>{q.n}. {q.title}</Typography>
                          <Typography variant="caption" color="text.secondary">{q.marks}m</Typography>
                          <IconButton size="small" aria-label="Edit question" onClick={() => setEditing(q)}>
                            <EditIcon fontSize="small" />
                          </IconButton>
                        </CardContent>
                      </Card>
                    ))}
                  </Stack>
                </Box>
              ))}
            </Stack>
          </CardContent>
        </Card>
      )}

      <QuestionEditor open={!!editing} q={editing} onClose={() => setEditing(null)}
        onSave={(d) => updateQuestion(d.id, { instruction: d.instruction, context: d.context, parts: d.parts, markMode: d.markMode ?? null })} />

      <ConfirmDialog open={!!deletePp}
        title={`Delete ${deletePp?.label || deletePp?.paperId || 'this paper'}?`}
        body={deletePp ? `All ${deletePp.items.length} questions from this paper are removed, along with your attempts at them.` : ''}
        onConfirm={() => deletePaper(subjectId, deletePp.paperId)}
        onClose={() => setDeletePp(null)} />
    </Box>
  );
}
