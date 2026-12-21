import { describe, it, expect } from 'vitest';
import { pickDistractors, plausibility, overlap, tokens } from '../distractors.js';

// A deck shaped like a real one: a few cards on the asked topic, and a lot of
// cards from elsewhere in the subject that are short and unrelated — which is
// exactly what the old random picker kept surfacing (Trello #523).
const BIOLOGY = [
  { id: 'a', topic: 'Transport in cells', front: 'Define osmosis',
    back: 'The net movement of water molecules from a dilute solution to a concentrated solution through a partially permeable membrane' },
  { id: 'b', topic: 'Transport in cells', front: 'Define diffusion',
    back: 'The net movement of particles from an area of high concentration to an area of low concentration down a concentration gradient' },
  { id: 'c', topic: 'Transport in cells', front: 'Define active transport',
    back: 'The movement of particles against a concentration gradient using energy released during respiration' },
  { id: 'd', topic: 'Transport in cells', front: 'What is a partially permeable membrane?',
    back: 'A membrane that allows small molecules through but not larger solute molecules' },
  { id: 'e', topic: 'Ecology', front: 'Name the gas plants take in', back: 'Carbon dioxide' },
  { id: 'f', topic: 'Ecology', front: 'How many chambers in the heart?', back: 'Four' },
  { id: 'g', topic: 'Ecology', front: 'Where is bile made?', back: 'The liver' },
];

const card = BIOLOGY[0];
const pool = BIOLOGY;

describe('pickDistractors (Trello #523)', () => {
  it('does not hand back the one-word answers that made the right one obvious', () => {
    // The whole bug: against "Carbon dioxide" / "Four" / "The liver", a
    // 130-character definition is identifiable without reading the question.
    const got = pickDistractors(card, pool, { rand: () => 0 });
    expect(got).toHaveLength(3);
    for (const d of got) {
      expect(d.length).toBeGreaterThan(40);
    }
    expect(got).not.toContain('Four');
    expect(got).not.toContain('The liver');
  });

  it('prefers answers that echo the question over unrelated ones', () => {
    // Not a topic rule: weighting topic directly measured worse (see the
    // module comment). Question overlap selects same-topic cards anyway,
    // because cards on one topic share vocabulary.
    const got = pickDistractors(card, pool, { rand: () => 0 });
    const related = BIOLOGY.filter((c) => c.topic === 'Transport in cells' && c.id !== 'a')
      .map((c) => c.back);
    for (const d of got) expect(related).toContain(d);
  });

  it('never offers the correct answer as a wrong one', () => {
    for (let i = 0; i < 25; i += 1) {
      expect(pickDistractors(card, pool)).not.toContain(card.back);
    }
  });

  it('never offers the same wrong answer twice', () => {
    // A duplicated option is a free elimination: the student knows a repeated
    // answer cannot be the single correct one.
    const dupes = [card, { id: 'x', back: 'Same text', topic: 'T' }, { id: 'y', back: 'Same text', topic: 'T' }];
    for (let i = 0; i < 25; i += 1) {
      const got = pickDistractors(card, dupes);
      expect(new Set(got).size).toBe(got.length);
    }
  });

  it('refuses a near-duplicate of the answer, so a student who knows it is not marked wrong', () => {
    const nearly = {
      id: 'z', topic: 'Transport in cells',
      // Same claim, trivially reworded — arguably also correct.
      back: 'The net movement of water molecules through a partially permeable membrane from a dilute to a concentrated solution',
    };
    for (let i = 0; i < 25; i += 1) {
      expect(pickDistractors(card, [...pool, nearly])).not.toContain(nearly.back);
    }
  });

  it('varies the options between sittings, so the option set cannot be memorised', () => {
    const seen = new Set();
    for (let i = 0; i < 40; i += 1) seen.add(pickDistractors(card, pool).join('|'));
    expect(seen.size).toBeGreaterThan(1);
  });

  it('returns what it can rather than throwing on a thin or empty pool', () => {
    expect(pickDistractors(card, [])).toEqual([]);
    expect(pickDistractors(card, [card])).toEqual([]);
    expect(pickDistractors(card, undefined)).toEqual([]);
    expect(pickDistractors(card, [BIOLOGY[1]])).toHaveLength(1);
  });
});

describe('plausibility', () => {
  it('disqualifies the answer itself, in any casing', () => {
    expect(plausibility('Four', 'four', 'How many?')).toBe(-1);
  });

  it('scores an answer that echoes the question above one that does not', () => {
    // The measured giveaway: the correct answer is normally the only option
    // sharing vocabulary with the question. A good distractor shares it too.
    const good = plausibility(BIOLOGY[1].back, card.back, card.front);
    const bad = plausibility('Four', card.back, card.front);
    expect(good).toBeGreaterThan(bad);
  });

  it('handles empty and missing input without throwing', () => {
    expect(plausibility('', 'x', 'q')).toBe(-1);
    expect(plausibility(null, undefined, undefined)).toBe(-1);
  });
});

describe('tokens / overlap', () => {
  it('drops stop words so overlap reflects content, not grammar', () => {
    expect(tokens('The movement of the particles')).toEqual(new Set(['movement', 'particles']));
  });

  it('is 0 for nothing shared and 1 for identical content', () => {
    expect(overlap(tokens('alpha beta'), tokens('gamma delta'))).toBe(0);
    expect(overlap(tokens('alpha beta'), tokens('beta alpha'))).toBe(1);
    expect(overlap(new Set(), new Set())).toBe(0);
  });
});
