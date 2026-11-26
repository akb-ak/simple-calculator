import { useState } from 'react';
import { Stack, Button, ToggleButton, Box } from '@mui/material';
import KeyboardCapslockIcon from '@mui/icons-material/KeyboardCapslock';

// Lowercase accent sets per language. Uppercase variants are derived on demand
// so the "shift" toggle can offer Á/É/Ñ… without duplicating every entry.
const ACCENTS = {
  french: ['à', 'â', 'ç', 'é', 'è', 'ê', 'ë', 'î', 'ï', 'ô', 'û', 'ù', 'œ', '«', '»'],
  spanish: ['á', 'é', 'í', 'ó', 'ú', 'ñ', 'ü', '¿', '¡'],
  german: ['ä', 'ö', 'ü', 'ß'],
  irish: ['á', 'é', 'í', 'ó', 'ú'],
};

// Punctuation that has no meaningful uppercase form — leave untouched when shifted.
const NO_UPPER = new Set(['«', '»', '¿', '¡', 'ß']);

export function languageFromSubject(name = '') {
  const n = name.toLowerCase();
  if (n.includes('french')) return 'french';
  if (n.includes('spanish')) return 'spanish';
  if (n.includes('german')) return 'german';
  if (n.includes('irish')) return 'irish';
  return null;
}

export function isScienceSubject(name = '') {
  const n = name.toLowerCase();
  return n.includes('biology') || n.includes('chemistry') || n.includes('physics') ||
    n.includes('science') || n.includes('double award');
}

// Subscript digits + common science notation symbols.
// Subscript/superscript digits are actual Unicode characters so they paste into
// the text field as-is; the MathText renderer recognises _N / ^N written-out
// notation for display, but these Unicode chars are visually self-explanatory.
const SUB_DIGITS  = ['₀','₁','₂','₃','₄','₅','₆','₇','₈','₉'];
const SUP_DIGITS  = ['⁰','¹','²','³','⁴','⁵','⁶','⁷','⁸','⁹'];
const SCI_SYMBOLS = ['→','⇌','↑','↓','°C','μ','×','÷','≤','≥','≠','∝','Δ','α','β','γ'];

/**
 * A compact toolbar of subscript/superscript digits and common science symbols.
 * Shown for Biology, Chemistry, Physics, and Double Award Science subjects.
 */
export function ScientificKeyboard({ onInsert }) {
  const [mode, setMode] = useState('sub'); // 'sub' | 'sup' | 'sym'
  const chars = mode === 'sub' ? SUB_DIGITS : mode === 'sup' ? SUP_DIGITS : SCI_SYMBOLS;

  const btnStyle = (active) => ({
    minWidth: 30, px: 0.4, py: 0.2, borderRadius: 2, fontSize: '0.85rem',
    ...(active ? {} : {}),
  });

  return (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap alignItems="center">
      {/* Mode toggles */}
      {[['sub','x₂'],['sup','x²'],['sym','→']].map(([m, label]) => (
        <Button key={m} size="small" variant={mode === m ? 'contained' : 'outlined'}
          onMouseDown={(e) => e.preventDefault()} onClick={() => setMode(m)}
          sx={{ ...btnStyle(mode === m), fontFamily: 'monospace', fontSize: '0.78rem' }}>
          {label}
        </Button>
      ))}
      <Box component="span" sx={{ width: 4 }} />
      {chars.map((c) => (
        <Button key={c} size="small" variant="outlined"
          onMouseDown={(e) => e.preventDefault()} onClick={() => onInsert(c)}
          sx={{ ...btnStyle(false), fontFamily: mode !== 'sym' ? 'monospace' : undefined }}>
          {c}
        </Button>
      ))}
    </Stack>
  );
}

/** A row of accented-character buttons for the given language, with a Shift toggle for uppercase. */
export default function AccentKeyboard({ language, onInsert }) {
  const [upper, setUpper] = useState(false);
  const chars = ACCENTS[language];
  if (!chars) return null;

  const display = (c) => (upper && !NO_UPPER.has(c) ? c.toUpperCase() : c);

  return (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap alignItems="center">
      <ToggleButton value="shift" size="small" selected={upper}
        onChange={() => setUpper((v) => !v)} onMouseDown={(e) => e.preventDefault()}
        sx={{ minWidth: 36, px: 0.5, py: 0.25, borderRadius: 2, lineHeight: 1 }}
        aria-label="Toggle uppercase accents">
        <KeyboardCapslockIcon sx={{ fontSize: 18 }} />
      </ToggleButton>
      {chars.map((c) => {
        const ch = display(c);
        return (
          <Button key={c} size="small" variant="outlined" onMouseDown={(e) => e.preventDefault()}
            onClick={() => onInsert(ch)}
            sx={{ minWidth: 36, px: 0.5, py: 0.25, borderRadius: 2, fontSize: '1rem' }}>
            {ch}
          </Button>
        );
      })}
    </Stack>
  );
}
