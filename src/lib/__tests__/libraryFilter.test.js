import { describe, it, expect } from 'vitest';
import { filterLibraryItems } from '../libraryFilter.js';

const items = [
  { id: 1, kind: 'paper', title: 'Chemistry AS1 (2019)', subjectName: 'Chemistry', level: 'A-level' },
  { id: 2, kind: 'deck', title: 'Chemistry - Unit 1 - Atomic structure', subjectName: 'Chemistry', level: 'GCSE' },
  { id: 3, kind: 'paper', title: 'Biology AS1 (2019)', subjectName: 'Biology', level: 'A-level' },
];

describe('filterLibraryItems (Trello #215)', () => {
  it('returns everything for an empty search', () => {
    expect(filterLibraryItems(items, '  ')).toHaveLength(3);
  });

  it('needs every word to match, across fields, ignoring case', () => {
    expect(filterLibraryItems(items, 'chem A-LEVEL paper').map((i) => i.id)).toEqual([1]);
    expect(filterLibraryItems(items, '2019').map((i) => i.id)).toEqual([1, 3]);
    expect(filterLibraryItems(items, 'deck gcse').map((i) => i.id)).toEqual([2]);
  });

  it('matches nothing when a word is absent', () => {
    expect(filterLibraryItems(items, 'chemistry physics')).toEqual([]);
  });
});
