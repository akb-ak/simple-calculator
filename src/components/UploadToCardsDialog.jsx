import { useRef, useState } from 'react';
import {
  Box, Button, Dialog, DialogActions, DialogContent, DialogTitle,
  Typography, LinearProgress, Stack, Alert, Chip,
} from '@mui/material';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import ImageIcon from '@mui/icons-material/Image';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  aiConfigured, aiVisionConfigured, ocrImageToText, generateFlashcardsFromNotes, AI_UNAVAILABLE_MESSAGE,
} from '../lib/ai.js';
import { useData } from '../contexts/DataContext.jsx';
import { BUTTON_RESET } from './common.jsx';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.gif';
const MAX_MB = 20;

async function extractPdfText(file) {
  const buf = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: buf }).promise;
  const parts = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const lineMap = new Map();
    for (const item of content.items) {
      if (!item.str?.trim()) continue;
      const y = Math.round(item.transform[5]);
      if (!lineMap.has(y)) lineMap.set(y, []);
      lineMap.get(y).push(item.str);
    }
    const lines = [...lineMap.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([, words]) => words.join(' '));
    parts.push(lines.join('\n'));
    page.cleanup();
  }
  await pdf.destroy();
  return parts.join('\n\n');
}

async function extractImageText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async (e) => {
      try { resolve(await ocrImageToText(e.target.result)); }
      catch (err) { reject(err); }
    };
    reader.onerror = () => reject(new Error('Could not read image file'));
    reader.readAsDataURL(file);
  });
}

export default function UploadToCardsDialog({ open, onClose, subject }) {
  const { addFlashcards } = useData();
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [phase, setPhase] = useState('idle'); // idle | extracting | generating | done | error
  const [progress, setProgress] = useState({ chunk: 0, total: 0, cards: 0 });
  const [cards, setCards] = useState([]);
  const [error, setError] = useState('');

  const isImage = file && !file.name.toLowerCase().endsWith('.pdf');
  const isPdf = file && file.name.toLowerCase().endsWith('.pdf');

  const reset = () => {
    setFile(null); setPhase('idle'); setProgress({ chunk: 0, total: 0, cards: 0 });
    setCards([]); setError('');
  };

  const handleClose = () => { reset(); onClose(); };

  const handleFile = (f) => {
    if (!f) return;
    if (f.size > MAX_MB * 1024 * 1024) {
      setError(`File too large (max ${MAX_MB} MB)`); return;
    }
    setError('');
    setFile(f);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    handleFile(e.dataTransfer.files?.[0]);
  };

  const generate = async () => {
    if (!file) return;
    setError(''); setPhase('extracting'); setCards([]);

    try {
      let text = '';
      if (isPdf) {
        text = await extractPdfText(file);
      } else {
        if (!aiVisionConfigured()) throw new Error(AI_UNAVAILABLE_MESSAGE);
        text = await extractImageText(file);
      }

      if (!text.trim()) throw new Error('No readable text found in the file.');

      setPhase('generating');
      const generated = await generateFlashcardsFromNotes({
        subject: subject?.name || '',
        level: subject?.level || 'GCSE',
        text,
        topic: file.name.replace(/\.[^.]+$/, ''),
        onProgress: (p) => setProgress(p),
      });

      setCards(generated);
      setPhase('done');
    } catch (e) {
      // Only the messages this function deliberately throws are safe to show
      // as-is; anything else is a raw PDF/network/AI error a student can't
      // act on (Trello #247, Trello #179's pattern).
      const known = [AI_UNAVAILABLE_MESSAGE, 'No readable text found in the file.'];
      if (!known.includes(e.message)) console.warn('[upload] card extraction failed:', e?.message);
      setError(known.includes(e.message) ? e.message : "Couldn't read that file, check it and try again.");
      setPhase('error');
    }
  };

  const save = async () => {
    await addFlashcards(subject.id, cards);
    handleClose();
  };

  const pct = progress.total ? Math.round((progress.chunk / progress.total) * 100) : 0;

  return (
    <Dialog open={open} onClose={phase === 'idle' || phase === 'error' || phase === 'done' ? handleClose : undefined}
      fullWidth maxWidth="sm">
      <DialogTitle>Upload PDF or Image → Flashcards</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          {!aiConfigured() && (
            <Alert severity="warning">No AI key configured, add one in Settings to generate cards.</Alert>
          )}

          {/* Drop zone */}
          {phase === 'idle' && (
            <Box component="button" type="button" aria-label="Drop a file or click to browse"
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
              onClick={() => inputRef.current?.click()}
              sx={{
                ...BUTTON_RESET, display: 'block', width: '100%',
                border: '2px dashed', borderColor: file ? 'primary.main' : 'divider',
                borderRadius: 2, p: 4, textAlign: 'center',
                bgcolor: file ? 'primary.main' + '10' : 'action.hover',
                transition: 'border-color .15s, background-color .15s',
                '&:hover': { borderColor: 'primary.main', bgcolor: 'primary.main' + '18' },
              }}>
              <input ref={inputRef} type="file" accept={ACCEPT} style={{ display: 'none' }} aria-hidden="true"
                onChange={(e) => handleFile(e.target.files?.[0])} />
              {file ? (
                <Stack direction="row" spacing={1} alignItems="center" justifyContent="center">
                  {isPdf ? <PictureAsPdfIcon color="error" /> : <ImageIcon color="primary" />}
                  <Typography variant="body2" fontWeight={600}>{file.name}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    ({(file.size / 1024).toFixed(0)} KB)
                  </Typography>
                </Stack>
              ) : (
                <>
                  <UploadFileIcon sx={{ fontSize: 40, color: 'text.disabled', mb: 1 }} />
                  <Typography variant="body2" fontWeight={600}>Drop a file or click to browse</Typography>
                  <Typography variant="caption" color="text.secondary">PDF, PNG, JPG, WebP · max {MAX_MB} MB</Typography>
                </>
              )}
            </Box>
          )}

          {error && <Alert severity="error">{error}</Alert>}

          {(phase === 'extracting' || phase === 'generating') && (
            <Box>
              <Typography variant="body2" sx={{ mb: 1 }}>
                {phase === 'extracting' ? (isPdf ? 'Extracting text from PDF…' : 'Reading image with AI…') : `Generating flashcards… (${progress.cards} so far)`}
              </Typography>
              <LinearProgress variant={phase === 'generating' && progress.total > 0 ? 'determinate' : 'indeterminate'} value={pct} />
              {phase === 'generating' && progress.total > 1 && (
                <Typography variant="caption" color="text.secondary">
                  Section {progress.chunk} of {progress.total}
                </Typography>
              )}
            </Box>
          )}

          {phase === 'done' && (
            <Alert severity="success" icon={false}>
              <Stack direction="row" spacing={1} alignItems="center">
                <Typography variant="body2" fontWeight={600}>
                  {cards.length} card{cards.length !== 1 ? 's' : ''} ready
                </Typography>
                <Chip size="small" label={`from ${file?.name}`} variant="outlined" />
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, display: 'block' }}>
                Sample: {cards[0]?.front}
              </Typography>
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose}>Cancel</Button>
        {phase === 'idle' && (
          <Button variant="contained" disabled={!file || !aiConfigured()} onClick={generate}>
            Generate cards
          </Button>
        )}
        {phase === 'error' && (
          <Button variant="outlined" onClick={() => { setPhase('idle'); setError(''); }}>
            Try again
          </Button>
        )}
        {phase === 'done' && (
          <Button variant="contained" disabled={cards.length === 0} onClick={save}>
            Add {cards.length} cards
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
