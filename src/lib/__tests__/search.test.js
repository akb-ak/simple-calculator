import { describe, it, expect } from 'vitest';
import { searchAll, scoreField, norm } from '../search.js';

const DATA = {
  subjects: [
    { id: 's1', name: 'Biology', level: 'A-level' },
    { id: 's2', name: 'Chemistry', level: 'GCSE' },
  ],
  topics: [
    { id: 't1', subjectId: 's1', name: 'Osmosis', unit: 'AS 1' },
    { id: 't2', subjectId: 's1', name: 'Plant cells', unit: 'AS 1' },
    { id: 't3', subjectId: 's2', name: 'Old topic', archived: true },
  ],
  notes: [
    { id: 'n1', subjectId: 's1', title: 'Osmosis', body: '<p>Water moves down a gradient</p>' },
    { id: 'n2', subjectId: 's1', title: 'Revision plan', body: '<p>Do osmosis on Tuesday</p>' },
  ],
  flashcards: [
    { id: 'c1', subjectId: 's1', topic: 'Cells', front: 'Powerhouse of the cell', back: 'Mitochondria' },
  ],
  questions: [
    { id: 'q1', subjectId: 's1', paperId: 'bio-2023', paperLabel: 'Biology AS1 2023' },
    { id: 'q2', subjectId: 's1', paperId: 'bio-2023', paperLabel: 'Biology AS1 2023' },
  ],
  tasks: [
    { id: 'k1', subjectId: 's1', title: 'Osmosis worksheet' },
    { id: 'k2', subjectId: 's1', title: 'Done already', complete: true },
  ],
};

const titles = (rows) => rows.map((r) => r.title);

describe('norm', () => {
  it('ignores case, accents and punctuation', () => {
    expect(norm('Café — Notes!')).toBe('cafe notes');
  });
});

describe('scoreField', () => {
  it('ranks whole-field above prefix above word-start above anywhere', () => {
    const exact = scoreField('osmosis', 'osmosis');
    const prefix = scoreField('osmosis in plants', 'osmosis');
    const word = scoreField('plant osmosis stuff', 'osmosis');
    const anywhere = scoreField('reosmosising', 'osmosis');
    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(word);
    expect(word).toBeGreaterThan(anywhere);
    expect(anywhere).toBeGreaterThan(0);
  });

  it('scores a miss as zero', () => {
    expect(scoreField('mitochondria', 'osmosis')).toBe(0);
    expect(scoreField('', 'osmosis')).toBe(0);
  });
});

describe('searchAll', () => {
  it('ignores a query too short to be meaningful', () => {
    expect(searchAll(DATA, 'o')).toEqual([]);
    expect(searchAll(DATA, '')).toEqual([]);
  });

  it('finds across every kind of thing', () => {
    const kinds = new Set(searchAll(DATA, 'osmosis').map((r) => r.type));
    expect(kinds.has('topic')).toBe(true);
    expect(kinds.has('note')).toBe(true);
    expect(kinds.has('task')).toBe(true);
  });

  it('puts the topic above a note that merely mentions the word', () => {
    const found = titles(searchAll(DATA, 'osmosis'));
    expect(found.indexOf('Osmosis')).toBeLessThan(found.indexOf('Revision plan'));
  });

  it('searches inside note bodies without matching the HTML', () => {
    expect(titles(searchAll(DATA, 'gradient'))).toContain('Osmosis');
    // "p" as a tag name must not make every note a hit.
    expect(searchAll(DATA, 'span')).toEqual([]);
  });

  it('searches the back of a flashcard, not just the front', () => {
    const row = searchAll(DATA, 'mitochondria')[0];
    expect(row.type).toBe('card');
    expect(row.route).toContain('/subject/s1');
  });

  it('leaves out archived topics and completed homework', () => {
    expect(searchAll(DATA, 'old topic')).toEqual([]);
    expect(titles(searchAll(DATA, 'done already'))).toEqual([]);
  });

  it('lists a paper once however many questions it has', () => {
    const papers = searchAll(DATA, 'AS1 2023').filter((r) => r.type === 'paper');
    expect(papers).toHaveLength(1);
  });

  it('ranks a subject above a card when both match equally well', () => {
    const found = searchAll(DATA, 'biology');
    expect(found[0].type).toBe('subject');
  });

  it('gives every result somewhere to go', () => {
    for (const r of searchAll(DATA, 'osmosis')) expect(r.route).toMatch(/^\//);
  });

  it('honours the limit', () => {
    expect(searchAll(DATA, 'o', { limit: 2 }).length).toBeLessThanOrEqual(2);
    expect(searchAll(DATA, 'os', { limit: 2 }).length).toBeLessThanOrEqual(2);
  });

  it('copes with missing collections', () => {
    expect(() => searchAll({}, 'anything')).not.toThrow();
    expect(searchAll({}, 'anything')).toEqual([]);
  });
});
