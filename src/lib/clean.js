/**
 * Strip CCEA artefacts that leak out of the PDF — barcodes and document codes —
 * from question/answer text. Deliberately conservative so it never eats real
 * numeric answers (years, maths results, marks).
 */
const PATTERNS = [
  /\*[^*\s]{2,}\*/g,                  // barcodes: *24GSH3201*, *GMC82*
  /\b\d{4,6}\.\d{1,2}\b\s*[A-Z]?/g,  // document codes: 15905.07 F, 11948.01
  /\b\d{2}[A-Z]{2,}\d{2,}[A-Z]?\b/g, // barcode text: 24GSH3201, 16GMC8201
];

// Back-matter that leaks onto the last question: cut from here to the end.
const TRAILING = [
  /\buse only\b[\s\S]*$/i,                        // "(For Examiner's) use only Question Number Marks…"
  /Question Number\s+Marks[\s\S]*$/i,
  /Permission to reproduce[\s\S]*$/i,
  /THIS IS THE END OF THE QUESTION PAPER[\s\S]*$/i,
  /Sources?:\s*All images[\s\S]*$/i,
];

// Faux-bold titles get drawn twice → "ABCABC". Halve an exactly-doubled line.
function dedupeDoubled(line) {
  const s = line.trim();
  const n = s.length;
  if (n >= 10 && n % 2 === 0 && s.slice(0, n / 2) === s.slice(n / 2)) return s.slice(0, n / 2);
  return line;
}

export function stripCodes(s) {
  if (s == null) return '';
  let out = String(s);
  for (const p of PATTERNS) out = out.replace(p, ' ');
  for (const p of TRAILING) out = out.replace(p, ' ');
  out = out.split('\n').map(dedupeDoubled).join('\n');
  return out.replace(/[ \t]{2,}/g, ' ').replace(/ *\n */g, '\n').replace(/^[\s]+|[\s]+$/g, '');
}

// Image/diagram-dependent questions can't be answered from text alone (the
// picture/diagram/graph isn't reproduced in-app), so they're excluded — at
// import AND on read. We detect them across English, Spanish, French and German
// because CCEA language papers phrase these in the target language.

// Nouns for a visual the candidate would need to see.
const VISUAL_NOUN =
  '(?:image|images|picture|pictures|photo|photos|photograph|photographs|diagram|diagrams|figure|figures|graph|graphs|chart|charts|drawing|drawings|illustration|illustrations|sketch|sketches|map|maps' +
  // Spanish
  '|imagen|im[aá]genes|foto|fotos|fotograf[ií]as?|dibujos?|diagramas?|gr[aá]ficos?|gr[aá]ficas?|mapas?|ilustraci[oó]n|ilustraciones|esquemas?|figuras?' +
  // French
  '|images?|photos?|photographies?|dessins?|diagrammes?|graphiques?|sch[eé]mas?|cartes?|croquis|illustrations?' +
  // German
  '|bild|bilder|fotos?|abbildung(?:en)?|abb|zeichnung(?:en)?|diagramm(?:e)?|grafik(?:en)?|schaubild(?:er)?|skizzen?|darstellung(?:en)?)';

// Verbs / lead-ins that point the candidate at a visual.
const VISUAL_VERB =
  '(?:look(?:ing)? at|study|studies|examine|refer (?:to|back to)|consider|observe|based on|using|use|shown (?:in|above|below|opposite)|in the|on the|from the|according to|complete|label|annotate|name the parts? of' +
  // Draw / plot / sketch tasks (always need the diagram/graph)
  '|draw|plot|sketch' +
  // Spanish
  '|mira|miren|mirad|observ\\w+|f[ií]jate|f[ií]jense|seg[uú]n|completa|etiqueta|nombra' +
  // French
  '|regarde\\w*|observ\\w+|selon|compl[eè]te|d\\u2019apr[eè]s|d\'apr[eè]s' +
  // German
  '|sieh dir|seht euch|betracht\\w+|schau\\w*|nach (?:der|dem)|beschrifte|erg[aä]nze)';

const VISUAL_DEP = new RegExp(`\\b${VISUAL_VERB}\\b[^.?!¿¡]{0,45}\\b${VISUAL_NOUN}\\b`, 'i');
// "...diagram shows / picture above / imagen muestra / Abbildung zeigt..."
const VISUAL_SHOWS = new RegExp(
  `\\b${VISUAL_NOUN}\\b[^.?!]{0,25}\\b(?:shows?|above|below|opposite|on the right|on the left|muestra|representa|montre|repr[eé]sente|zeigt|oben|unten)\\b`,
  'i');
// "label / complete / annotate the diagram/figure/drawing"
const LABEL_DIAGRAM = new RegExp(
  `\\b(?:label|complete|annotate|name the parts?|etiqueta|completa|nombra|beschrifte|erg[aä]nze|compl[eè]te)\\b[^.?!]{0,30}\\b${VISUAL_NOUN}\\b`,
  'i');

// "from the graph/table/figure/data" — student must read a value off a visual
const FROM_VISUAL_RE = /\b(?:from|using|use|read(?:ing)?|off)\s+(?:the\s+)?(?:graph|table|figure|fig(?:\.|ure)?|chart|data|diagram|information)\b/i;
// "calculate.*using the graph / the graph shows / use the data to" (looser catch-all)
const USE_GRAPH_RE = /\buse\s+(?:the\s+)?(?:graph|data|table|figure|fig(?:\.|ure)?|chart)\b|\b(?:graph|table|figure|fig(?:\.|ure)?|chart)\s+(?:shows?|below|above|opposite)\b/i;
// "complete the table/grid" — filling cells is a visual task
const COMPLETE_TABLE_RE = /\bcomplete\s+(?:the\s+)?(?:table|grid|chart|bar chart)\b/i;
// Reference to a named figure: "Fig. 1", "Figure 2", "Diagram 3"
const NAMED_FIG_RE = /\b(?:fig(?:ure)?\.?\s*\d|diagram\s+\d|table\s+\d)\b/i;

export function isImageQuestion(q) {
  if (!q) return false;
  // Scan instruction, context AND every part stem — image cues often sit in the
  // sub-part wording, not just the shared instruction/passage.
  const t = [
    q.instruction, q.context, q.title,
    ...(q.parts || []).map((p) => p.stem),
  ].filter(Boolean).join('  ');

  if (VISUAL_DEP.test(t)) return true;
  if (VISUAL_SHOWS.test(t)) return true;
  if (LABEL_DIAGRAM.test(t)) return true;
  if (FROM_VISUAL_RE.test(t)) return true;
  if (USE_GRAPH_RE.test(t)) return true;
  if (COMPLETE_TABLE_RE.test(t)) return true;
  if (NAMED_FIG_RE.test(t)) return true;

  // Image-matching: a matching/MCQ question whose options have no readable text
  // (they were pictures) but which references images. Unanswerable in-app.
  const opts = q.parts?.flatMap((p) => p.options || []) || q.options || [];
  const optsHaveText = opts.some((o) => (o.text || '').trim().length > 1);
  if ((q.type === 'matching' || q.type === 'mcq')
      && (q.optionLabels || []).length && !optsHaveText
      && new RegExp(`\\b${VISUAL_NOUN}\\b`, 'i').test(t)) {
    return true;
  }
  return false;
}

/** Clean every displayed field of a question (answers' accept lists are left
 *  untouched so marking is unaffected). */
/**
 * Papers imported before the Pi was fixed have labels built from missing parts,
 * which printed as literal words: "Economics None 2024" (Trello #209).
 */
export function cleanPaperLabel(label) {
  if (typeof label !== 'string') return label;
  return label.split(/\s+/).filter((w) => w && !/^(none|null|undefined|nan)$/i.test(w)).join(' ');
}

export function cleanQuestion(q) {
  if (!q) return q;
  return {
    ...q,
    paperLabel: cleanPaperLabel(q.paperLabel),
    title: stripCodes(q.title),
    instruction: stripCodes(q.instruction),
    context: stripCodes(q.context),
    solution: stripCodes(q.solution),
    parts: (q.parts || []).map((p) => ({
      ...p,
      stem: stripCodes(p.stem),
      options: (p.options || []).map((o) => ({ ...o, text: stripCodes(o.text) })),
      answer: p.answer ? { ...p.answer, raw: stripCodes(p.answer.raw) } : p.answer,
    })),
  };
}
