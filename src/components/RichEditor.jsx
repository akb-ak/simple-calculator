import { useRef, useState, useEffect } from 'react';
import { Box, IconButton, Tooltip, Divider, Stack } from '@mui/material';
import FormatBoldIcon from '@mui/icons-material/FormatBold';
import FormatItalicIcon from '@mui/icons-material/FormatItalic';
import TitleIcon from '@mui/icons-material/Title';
import FormatListBulletedIcon from '@mui/icons-material/FormatListBulleted';
import FormatListNumberedIcon from '@mui/icons-material/FormatListNumbered';
import FormatQuoteIcon from '@mui/icons-material/FormatQuote';
import CodeIcon from '@mui/icons-material/Code';
import FunctionsIcon from '@mui/icons-material/Functions';
import 'katex/dist/katex.min.css';
import { mathHtml } from '../lib/markdown.jsx';
import AccentKeyboard from './AccentKeyboard.jsx';
import { sanitizeHtml } from '../lib/sanitizeHtml.js';

const LANG_BCP = { french: 'fr', spanish: 'es', german: 'de', irish: 'ga' };

/**
 * A WYSIWYG rich-text editor (contentEditable) — you type and it's formatted, as
 * in a normal text editor, rather than writing raw Markdown beside a preview.
 * Stores HTML. Supports bold/italic, headings, lists, quotes, inline code, inline
 * LaTeX maths (rendered live) and accent insertion.
 * Spell-check is off so mixed-language writing isn't underlined.
 */
export default function RichEditor({ initialHtml = '', onChange, language = null }) {
  const ref = useRef(null);
  const savedRange = useRef(null);
  const [fmt, setFmt] = useState({ bold: false, italic: false, heading: false });

  const updateFmt = () => {
    try {
      setFmt({
        bold: document.queryCommandState('bold'),
        italic: document.queryCommandState('italic'),
        heading: /h[1-6]/i.test(document.queryCommandValue('formatBlock')),
      });
    } catch { /* selection may be outside editor */ }
  };

  // Initialise content once (parent remounts via key when switching notes).
  // Sanitised on the way in as well as on paste, so a note saved before the
  // paste guard existed can't still be carrying a payload.
  useEffect(() => { if (ref.current) ref.current.innerHTML = sanitizeHtml(initialHtml || ''); }, []); // eslint-disable-line

  const emit = () => onChange?.(ref.current.innerHTML);

  // contenteditable keeps the source markup of whatever you paste — tags,
  // event handlers and all. Take the HTML, strip it to the allowlist, and
  // insert that instead of the browser's default.
  const onPaste = (e) => {
    const html = e.clipboardData?.getData('text/html');
    if (!html) return; // plain text needs no help
    e.preventDefault();
    document.execCommand('insertHTML', false, sanitizeHtml(html));
    emit();
  };

  const saveSel = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount && ref.current.contains(sel.anchorNode)) {
      savedRange.current = sel.getRangeAt(0).cloneRange();
    }
  };
  const restoreSel = () => {
    const sel = window.getSelection();
    if (savedRange.current) { sel.removeAllRanges(); sel.addRange(savedRange.current); }
  };

  const exec = (cmd, val = null) => {
    ref.current.focus();
    restoreSel();
    document.execCommand(cmd, false, val);
    saveSel();
    emit();
    updateFmt();
  };
  const insertHtml = (html) => {
    ref.current.focus();
    restoreSel();
    document.execCommand('insertHTML', false, html);
    saveSel();
    emit();
    updateFmt();
  };

  const toggleHeading = () => {
    // Cycle the current block between H2 and normal paragraph.
    const block = document.queryCommandValue('formatBlock');
    exec('formatBlock', /h2/i.test(block) ? 'P' : 'H2');
  };
  const insertCode = () => {
    const sel = window.getSelection();
    const text = sel && !sel.isCollapsed ? sel.toString() : 'code';
    insertHtml('<code>' + text.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</code>&nbsp;');
  };
  const insertMath = () => {
    saveSel();
    const tex = window.prompt('Enter LaTeX maths (e.g. \\frac{1}{2} or x^2):');
    if (tex && tex.trim()) insertHtml(mathHtml(tex.trim(), false) + '&nbsp;');
  };
  const insertAccent = (ch) => exec('insertText', ch);

  const Btn = ({ title, onClick, children, active }) => (
    <Tooltip title={title}>
      <IconButton size="small" onMouseDown={(e) => e.preventDefault()} onClick={onClick} aria-label={title}
        sx={active ? { color: 'primary.main', bgcolor: 'action.selected', borderRadius: 1 } : {}}>
        {children}
      </IconButton>
    </Tooltip>
  );

  return (
    <Box>
      <Stack direction="row" spacing={0.25} alignItems="center" flexWrap="wrap" useFlexGap
        sx={{ mb: 1, p: 0.5, borderRadius: 2, bgcolor: 'action.hover' }}>
        <Btn title="Bold" active={fmt.bold} onClick={() => exec('bold')}><FormatBoldIcon fontSize="small" /></Btn>
        <Btn title="Italic" active={fmt.italic} onClick={() => exec('italic')}><FormatItalicIcon fontSize="small" /></Btn>
        <Btn title="Heading" active={fmt.heading} onClick={toggleHeading}><TitleIcon fontSize="small" /></Btn>
        <Divider orientation="vertical" flexItem sx={{ mx: 0.5 }} />
        <Btn title="Bulleted list" onClick={() => exec('insertUnorderedList')}><FormatListBulletedIcon fontSize="small" /></Btn>
        <Btn title="Numbered list" onClick={() => exec('insertOrderedList')}><FormatListNumberedIcon fontSize="small" /></Btn>
        <Btn title="Quote" onClick={() => exec('formatBlock', 'BLOCKQUOTE')}><FormatQuoteIcon fontSize="small" /></Btn>
        <Btn title="Inline code" onClick={insertCode}><CodeIcon fontSize="small" /></Btn>
        <Btn title="Maths (LaTeX)" onClick={insertMath}><FunctionsIcon fontSize="small" /></Btn>
      </Stack>

      {language && (
        <Box sx={{ mb: 1 }}><AccentKeyboard language={language} onInsert={insertAccent} /></Box>
      )}

      <Box
        ref={ref}
        contentEditable
        suppressContentEditableWarning
        spellCheck={false}
        lang={language ? LANG_BCP[language] : undefined}
        onPaste={onPaste}
        onInput={() => { emit(); updateFmt(); }}
        onKeyUp={() => { saveSel(); updateFmt(); }}
        onMouseUp={() => { saveSel(); updateFmt(); }}
        data-placeholder="Start writing…"
        sx={{
          minHeight: 360, p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider',
          bgcolor: 'background.paper', outline: 'none', lineHeight: 1.7, fontSize: '1rem',
          '&:focus': { borderColor: 'primary.main' },
          '&:empty:before': { content: 'attr(data-placeholder)', color: 'text.disabled' },
          '& h1, & h2': { fontWeight: 700, mt: 1.5, mb: 0.5 },
          '& h2': { fontSize: '1.3rem' },
          '& ul, & ol': { pl: 3, my: 0.5 },
          '& blockquote': { borderLeft: '3px solid', borderColor: 'primary.main', pl: 1.5, ml: 0, color: 'text.secondary' },
          '& code': { px: 0.5, borderRadius: 1, bgcolor: 'action.selected', fontFamily: 'ui-monospace, monospace', fontSize: '0.88em' },
          '& a': { color: 'primary.main' },
          '& .rev-math': { display: 'inline-block', mx: 0.25 },
          '& .rev-math-block': { display: 'block', textAlign: 'center', my: 1 },
          '& .katex': { fontSize: '1.05em' },
        }}
      />
    </Box>
  );
}
