import { useRef, useState } from 'react';
import { Button, CircularProgress, Typography, Box } from '@mui/material';
import PhotoCameraIcon from '@mui/icons-material/PhotoCamera';
import { aiVisionConfigured, ocrImageToText } from '../lib/ai.js';

/**
 * Photograph a handwritten answer / working and OCR it into the answer box
 * (Roadmap #12). Pairs with the diagram-question image already rendered in
 * QuestionRunner, so a diagram/working question can be answered with a photo.
 *
 * Only renders when the active provider offers a free vision model — otherwise
 * there's nothing to OCR with, so the button would just error.
 *
 * @param {(text:string)=>void} onText  called with the transcribed text
 */
export default function PhotoAnswerButton({ onText, disabled, label = 'Photo of working' }) {
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  if (!aiVisionConfigured()) return null;

  const pick = () => { setErr(null); fileRef.current?.click(); };

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-picking the same file
    if (!file) return;
    if (!file.type.startsWith('image/')) { setErr('Please choose an image.'); return; }
    setBusy(true); setErr(null);
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(new Error('Could not read the image.'));
        r.readAsDataURL(file);
      });
      const text = await ocrImageToText(dataUrl);
      if (text && text.trim()) onText(text.trim());
      else setErr('No text was found in that photo.');
    } catch (e2) {
      setErr(e2.message || 'Could not read that photo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box component="span">
      <input ref={fileRef} type="file" accept="image/*" capture="environment" aria-hidden="true"
        style={{ display: 'none' }} onChange={onFile} />
      <Button size="small" startIcon={busy ? <CircularProgress size={14} /> : <PhotoCameraIcon />}
        onClick={pick} disabled={disabled || busy} sx={{ mt: 0.5, textTransform: 'none' }}>
        {busy ? 'Reading photo…' : label}
      </Button>
      {err && (
        <Typography variant="caption" color="error" sx={{ display: 'block', mt: 0.25 }}>
          {err}
        </Typography>
      )}
    </Box>
  );
}
