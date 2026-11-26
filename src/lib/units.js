/**
 * Unit-tag parsing — shared by topic seeding, migrations, and the scheduler so
 * GCSE *and* A-level topics get a consistent `unit` tag that the spaced-repetition
 * scheduler can line up against a subject's per-unit exam dates.
 *
 * Recognised forms (first match wins):
 *   CCEA A-level   "AS 1: Molecules and Cells"      → "AS 1"
 *                  "A2 1 Physiology…"  / "Unit A2 2" → "A2 1" / "A2 2"
 *   CCEA GCSE      "Unit 1: Cell Biology"           → "Unit 1"
 *                  "Unit 1.3 Nervous System"        → "Unit 1"
 *   Spec deck      "1.3 Rates of Reaction"          → "Unit 1"
 *
 * Returns null when no unit can be derived (e.g. a bare topic like "Alkanes"),
 * which is fine — such topics fall back to the subject-level exam date.
 */
export function parentUnit(name) {
  if (!name) return null;
  const s = String(name).trim();

  // A-level AS/A2 units, tolerant of an interposed "Unit":
  //   "AS 1: …", "A2 1 …", "Unit AS 1", "AS Unit 1", "A2 Unit 2"
  let m = s.match(/\b(AS|A2)\s*(?:unit\s*)?(\d+)/i);
  if (m) return `${m[1].toUpperCase()} ${m[2]}`;

  // GCSE "Unit 1" / "Unit 1.3"
  m = s.match(/^Unit\s+(\d+)/i);
  if (m) return `Unit ${m[1]}`;

  // Spec-style "1.3 Topic" → parent "Unit 1"
  m = s.match(/^(\d+)\.\d+/);
  if (m) return `Unit ${m[1]}`;

  return null;
}

/**
 * True when a topic's `unit` tag belongs to the given subject unit name,
 * tolerant of the "AS 1" vs "AS 1: Molecules and Cells" prefix mismatch.
 */
export function unitMatches(unitTag, unitName) {
  if (!unitTag || !unitName) return false;
  return unitName.toLowerCase().startsWith(unitTag.toLowerCase());
}

/**
 * Sort key for a unit name/tag. AS is sat in year 1 and A2 in year 2, so AS units
 * must always order before A2 (a plain alphabetical sort gets this WRONG, since
 * '2' < 'S' puts "A2 1" before "AS 1"). GCSE "Unit N" orders by number.
 * Returns [phaseRank, number] — lower sorts first.
 */
export function unitSortKey(name) {
  const s = String(name || '');
  let m = s.match(/\b(AS|A2)\s*(?:unit\s*)?(\d+)/i);
  if (m) return [m[1].toUpperCase() === 'AS' ? 0 : 1, parseInt(m[2], 10)];
  m = s.match(/^Unit\s+(\d+)/i) || s.match(/^(\d+)/);
  if (m) return [0, parseInt(m[1], 10)];
  return [9, 9999]; // unknown / "General" → last
}

/** Comparator: AS before A2, then by unit number. Use to sort units everywhere. */
export function compareUnits(a, b) {
  const ka = unitSortKey(a), kb = unitSortKey(b);
  return ka[0] - kb[0] || ka[1] - kb[1] || String(a).localeCompare(String(b));
}

/**
 * Display label for a topic. Topics seeded from library-deck titles keep the full
 * "Unit A2 1: <Unit Name> - <topic>" string, which redundantly repeats the unit
 * (already shown as the group header / unit tag). Strip that prefix for display —
 * the stored name is left untouched so flashcard↔topic matching still works.
 */
export function cleanTopicLabel(name) {
  if (!name) return name;
  const stripped = String(name)
    .replace(/^\s*Unit\s+(?:AS|A2)?\s*\d+\s*:[^-–]*[-–]\s*/i, '')
    .trim();
  return stripped || String(name);
}

/**
 * Split a library deck title into the unit and topic it actually describes.
 *
 * Library cards carry only { front, back } — all the structure lives in the
 * deck title, and the import used to stamp the WHOLE title into both `unit`
 * and `topic` on every card. That is what made the flashcard screens look
 * disorganised: every card in a deck shared one enormous label, units never
 * matched the subject's real units, and nothing could be grouped by unit.
 *
 * Titles come in two shapes:
 *   ccea-spec  "Business Studies - Unit AS 2: Growing the Business - Sampling techniques"
 *   factfile   "Factfile Unit 1 - Digital Data, Fact File 02_ Representing Images"
 *
 * Split on " - " only. En-dashes are NOT separators — they appear inside unit
 * names ("AS Unit 1 – An Introduction to the Gospel of Luke"), so splitting on
 * them would tear the unit in half.
 */
export function parseDeckTitle(title, subjectName) {
  let t = String(title || '').trim();
  if (!t) return { unit: null, topic: '' };

  if (subjectName) {
    // Plain prefix strip rather than a built regex — the subject name can
    // contain characters that would need escaping (e.g. "Science: Double Award").
    const sn = String(subjectName);
    if (t.toLowerCase().startsWith(sn.toLowerCase())) {
      t = t.slice(sn.length).replace(/^\s*[-–:]\s*/, "");
    }
  }
  // Strip a level prefix, but NOT when it is part of the unit itself:
  // "AS Unit 1 - ..." and "A2 1: ..." must keep their AS/A2 or parentUnit()
  // can no longer tell which unit they are.
  t = t.replace(/^(?:GCSE|A-?Level|AS\s+Level|A2|AS)\s+(?!(?:Unit\s*)?\d)/i, '');
  t = t.replace(/^fact\s*file[_:\s-]*/i, '');

  const parts = t.split(/\s+-\s+/).map((p) => p.trim()).filter(Boolean);

  let unit = null;
  const rest = [];
  for (const p of parts) {
    const u = parentUnit(p);
    if (u && !unit) { unit = u; continue; } // this segment names the unit
    rest.push(p);
  }
  // Unit embedded in a single-segment title, then factfile shorthand ("U3.2.3").
  if (!unit) unit = parentUnit(t);
  if (!unit) {
    // Factfile shorthand: "U3.2.3 Quality Control" -> Unit 3.
    const m = t.match(/U?(\d+)\.\d+/i);
    if (m) unit = `Unit ${m[1]}`;
  }

  // The last remaining segment is the leaf topic — the most specific thing the
  // deck is actually about. Earlier segments are broader context already
  // captured by `unit`.
  const topic = cleanTopicLabel(rest.length ? rest[rest.length - 1] : t)
    .replace(/fact\s*file\s*\d*[_:\s-]*/gi, '')
    .replace(/^[_\s\-:.,]+|[_\s\-:.,]+$/g, '')
    .trim();

  return { unit, topic: topic || t };
}
