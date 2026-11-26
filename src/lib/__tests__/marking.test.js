import { describe, it, expect } from 'vitest';
import { markPart, markQuestion } from '../marking.js';

/**
 * Trello L4: a free-text part's result should say which mark-scheme points
 * were credited and which were missed, not just a score — the same shape
 * the AI examiner's feedback uses, so QuestionRunner can show it either way.
 */
describe('markPart credited/missed (plan L4)', () => {
  const part = {
    marks: 2,
    answer: {
      points: [
        { marks: 1, accept: ['mitochondria'] },
        { marks: 1, accept: ['produces ATP', 'releases energy'] },
      ],
    },
  };

  it('credits the point that matched and lists the one that was missed', () => {
    const r = markPart(part, 'the mitochondria is here', 'fuzzy');
    expect(r.awarded).toBe(1);
    expect(r.credited).toEqual(['mitochondria']);
    expect(r.missed).toEqual(['produces ATP']);
  });

  it('credits both when the full answer is given', () => {
    const r = markPart(part, 'mitochondria, produces ATP', 'fuzzy');
    expect(r.awarded).toBe(2);
    expect(r.credited).toEqual(['mitochondria', 'produces ATP']);
    expect(r.missed).toEqual([]);
  });

  it('skips a point from both lists when there is no mark scheme to compare against', () => {
    const openPart = { marks: 1, answer: { points: [{ marks: 1, accept: [] }] } };
    const r = markPart(openPart, 'some answer', 'fuzzy');
    expect(r.credited).toEqual([]);
    expect(r.missed).toEqual([]);
  });

  it('does not add credited/missed to an objective (letter-based) part', () => {
    const mcqPart = { marks: 1, answer: { raw: 'B' } };
    const r = markPart(mcqPart, 'B', 'fuzzy', 'mcq');
    expect(r.credited).toBeUndefined();
    expect(r.missed).toBeUndefined();
  });
});

describe('markQuestion carries credited/missed through per part', () => {
  it('attaches each part\'s breakdown to the question result', () => {
    const question = {
      type: 'short_answer',
      parts: [{ part: 'a', ...part() }],
    };
    function part() {
      return { marks: 1, answer: { points: [{ marks: 1, accept: ['osmosis'] }] } };
    }
    const r = markQuestion(question, { a: 'osmosis' }, 'fuzzy');
    expect(r.parts[0].credited).toEqual(['osmosis']);
  });
});
