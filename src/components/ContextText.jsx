import { Box, Typography } from '@mui/material';
import MathText from './MathText.jsx';

/**
 * Renders a question's context/passage with lightweight formatting:
 *
 *  • Blank lines         → visible paragraph gap
 *  • Bullet lines        → indented bullet (-, •, –, *, or "N. " prefix)
 *  • Heading lines       → bold; detected as short lines (≤40 chars) that
 *                          start with a capital letter and carry no trailing
 *                          sentence punctuation — covers named-speaker labels
 *                          (Eleanor, Carmen…) and short section titles
 *  • Everything else     → normal body-2 text; consecutive non-blank non-heading
 *                          lines flow together (PDF line-wrap artefacts collapse)
 *
 * Pass `useMath` for maths/science subjects so chemical formulae are subscripted.
 */

const BULLET_RE = /^([\-•–·*]|\d{1,2}\.)\s+(.*)$/;

function isHeadingLine(line) {
  const t = line.trim();
  if (!t || t.length > 40) return false;
  // Must start with an uppercase letter (inc. accented)
  if (!/^[A-ZÁÉÍÓÚÀÂÇÈÊËÎÏÔÛÙÑÜÄÖ]/.test(t)) return false;
  // Must NOT end with sentence punctuation (then it's a real sentence, not a label)
  if (/[.,:;?!…]$/.test(t)) return false;
  // At most 4 words (names / short titles — not full sentences)
  if (t.split(/\s+/).length > 4) return false;
  return true;
}

function TextNode({ children, useMath }) {
  return useMath
    ? <MathText sx={{ fontSize: '0.875rem' }}>{children}</MathText>
    : <>{children}</>;
}

export default function ContextText({ children, useMath = false, sx }) {
  const raw = String(children ?? '');
  const lines = raw.split('\n');

  // Group lines into logical blocks: blank | heading | bullet | paragraph-run
  const blocks = [];
  let para = [];

  const flushPara = () => {
    if (para.length) {
      blocks.push({ type: 'para', text: para.join(' ') });
      para = [];
    }
  };

  for (const raw of lines) {
    const line = raw.trimEnd();

    if (!line.trim()) {
      flushPara();
      blocks.push({ type: 'blank' });
      continue;
    }

    const bm = line.trim().match(BULLET_RE);
    if (bm) {
      flushPara();
      blocks.push({ type: 'bullet', text: bm[2].trim() });
      continue;
    }

    if (isHeadingLine(line)) {
      flushPara();
      blocks.push({ type: 'heading', text: line.trim() });
      continue;
    }

    // Regular text — accumulate into the current paragraph run. PDF line breaks
    // are word boundaries, so lines join with a SPACE (via para.join(' ')). The
    // only exception is an explicit hyphenated word split across two lines
    // ("informa-" + "tion"), which rejoins without the hyphen.
    const cur = line.trim();
    const last = para[para.length - 1] ?? '';
    if (last && /[A-Za-zÀ-ÿ]-$/.test(last) && /^[a-zà-ÿ]/.test(cur)) {
      para[para.length - 1] = last.replace(/-$/, '') + cur;
    } else {
      para.push(cur);
    }
  }
  flushPara();

  return (
    <Box sx={sx}>
      {blocks.map((b, i) => {
        if (b.type === 'blank') {
          return <Box key={i} sx={{ height: 8 }} />;
        }
        if (b.type === 'heading') {
          return (
            <Typography key={i} variant="body2"
              sx={{ fontWeight: 700, mt: i > 0 ? 1 : 0, mb: 0.25, lineHeight: 1.4 }}>
              <TextNode useMath={useMath}>{b.text}</TextNode>
            </Typography>
          );
        }
        if (b.type === 'bullet') {
          return (
            <Box key={i} sx={{ display: 'flex', gap: 0.75, pl: 0.5, mt: 0.25 }}>
              <Typography variant="body2" sx={{ userSelect: 'none', mt: '1px', flexShrink: 0 }}>•</Typography>
              <Typography variant="body2" sx={{ lineHeight: 1.55 }}>
                <TextNode useMath={useMath}>{b.text}</TextNode>
              </Typography>
            </Box>
          );
        }
        // para
        return (
          <Typography key={i} variant="body2" sx={{ lineHeight: 1.6, mt: i > 0 ? 0.25 : 0 }}>
            <TextNode useMath={useMath}>{b.text}</TextNode>
          </Typography>
        );
      })}
    </Box>
  );
}
