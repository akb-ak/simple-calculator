import { describe, it, expect } from 'vitest';
import { frontKey, cardKeySet, cardInSet } from '../cardReports.js';

describe('card reports (plan C4)', () => {
  it('normalises question text the same way the Pi does', () => {
    // pi-daemon/server.py: ' '.join(front.split()).lower()
    expect(frontKey('  What IS\n a   force? ')).toBe('what is a force?');
  });

  it('matches a library card by deck and question text', () => {
    const set = cardKeySet([{ libraryItemId: 'lib1', frontKey: 'what is a force?' }]);
    expect(cardInSet({ libraryItemId: 'lib1', front: 'What is a force?' }, set)).toBe(true);
    expect(cardInSet({ libraryItemId: 'lib2', front: 'What is a force?' }, set)).toBe(false);
  });

  it('never matches a student’s own card, which has no library deck', () => {
    const set = cardKeySet([{ libraryItemId: 'undefined', frontKey: 'x' }]);
    expect(cardInSet({ front: 'x' }, set)).toBe(false);
  });
});
