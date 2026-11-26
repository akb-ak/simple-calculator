import { describe, it, expect } from 'vitest';
import { buildExport } from '../exportData.js';

const DATA = {
  subjects: [{ id: 's1', name: 'Biology' }],
  topics: [{ id: 't1', name: 'Osmosis' }, { id: 't2', name: 'Cells' }],
  flashcards: [{ id: 'c1', front: 'a', back: 'b' }],
  notes: [{ id: 'n1', title: 'Note' }],
  reviews: [{ id: 'r1' }],
  attempts: [{ id: 'a1' }],
  settings: { dailyGoalMinutes: 25 },
};

describe('buildExport', () => {
  it('carries every collection through', () => {
    const out = buildExport(DATA, { displayName: 'A', email: 'a@b.com' });
    expect(out.subjects).toHaveLength(1);
    expect(out.topics).toHaveLength(2);
    expect(out.flashcards).toHaveLength(1);
    expect(out.settings.dailyGoalMinutes).toBe(25);
  });

  it('stamps a format and version so a future importer knows what it has', () => {
    const out = buildExport(DATA);
    expect(out.format).toBe('revizenai-export');
    expect(out.version).toBe(1);
    expect(out.exportedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('summarises counts so the file is readable without parsing it all', () => {
    expect(buildExport(DATA).counts).toMatchObject({ subjects: 1, topics: 2, flashcards: 1 });
  });

  it('handles a signed-out or empty account without throwing', () => {
    const out = buildExport({}, null);
    expect(out.account).toBe(null);
    expect(out.subjects).toEqual([]);
    expect(out.counts.topics).toBe(0);
  });

  it('is serialisable — the whole point is that it becomes a file', () => {
    expect(() => JSON.stringify(buildExport(DATA))).not.toThrow();
  });
});
