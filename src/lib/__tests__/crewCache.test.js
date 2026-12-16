// @vitest-environment jsdom
/**
 * Trello #493: the crew caches survive a reload, so the board paints from the
 * last known value instead of waiting on two serial long-polled listens.
 *
 * These assert the privacy conditions as hard as the caching, because the
 * payload is other students' names, photos and scores sitting on what may be a
 * shared school machine.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../firebase.js', () => ({ auth: {}, db: {}, googleProvider: {} }));

const {
  primeCrewCache, clearCrewCache, cachedFriendships, cachedProfile,
} = await import('../social.js');

const KEY = 'revizenai.crew.v1';
const ME = 'me-uid';

/** What the module writes: exercised through the public surface where possible. */
function seedDisk({ uid = ME, at = Date.now(), friendships = [], profiles = [] } = {}) {
  localStorage.setItem(KEY, JSON.stringify({ uid, at, friendships, profiles }));
}

beforeEach(() => {
  localStorage.clear();
  clearCrewCache();
});

describe('primeCrewCache', () => {
  it('restores a previous session so a reload paints immediately', () => {
    seedDisk({
      friendships: [[ME, [{ id: 'p1', users: [ME, 'friend'], status: 'accepted' }]]],
      profiles: [['friend', { name: 'Sam', weeklyXp: 120 }]],
    });
    primeCrewCache(ME);
    expect(cachedFriendships(ME)).toHaveLength(1);
    expect(cachedProfile('friend')).toEqual({ name: 'Sam', weeklyXp: 120 });
  });

  it('refuses a payload belonging to a different account', () => {
    // A shared machine: the last pupil's crew must not appear for the next one.
    seedDisk({ uid: 'someone-else', profiles: [['x', { name: 'Theirs' }]] });
    primeCrewCache(ME);
    expect(cachedProfile('x')).toBeUndefined();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('discards a payload older than a week rather than showing stale scores', () => {
    seedDisk({ at: Date.now() - 8 * 24 * 60 * 60 * 1000, profiles: [['x', { name: 'Old' }]] });
    primeCrewCache(ME);
    expect(cachedProfile('x')).toBeUndefined();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('survives corrupt storage instead of throwing', () => {
    localStorage.setItem(KEY, 'not json');
    expect(() => primeCrewCache(ME)).not.toThrow();
    expect(cachedProfile('x')).toBeUndefined();
  });

  it('is a no-op when re-primed for the same uid, so it does not wipe live data', () => {
    seedDisk({ profiles: [['friend', { name: 'Sam' }]] });
    primeCrewCache(ME);
    primeCrewCache(ME);
    expect(cachedProfile('friend')).toEqual({ name: 'Sam' });
  });

  it('drops the previous account when a different uid signs in', () => {
    seedDisk({ profiles: [['friend', { name: 'Sam' }]] });
    primeCrewCache(ME);
    expect(cachedProfile('friend')).toEqual({ name: 'Sam' });
    primeCrewCache('other-uid');
    expect(cachedProfile('friend')).toBeUndefined();
  });
});

describe('clearCrewCache', () => {
  it('wipes memory and disk, so sign-out leaves nothing behind', () => {
    seedDisk({ profiles: [['friend', { name: 'Sam' }]] });
    primeCrewCache(ME);
    clearCrewCache();
    expect(cachedProfile('friend')).toBeUndefined();
    expect(cachedFriendships(ME)).toBeUndefined();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('does not throw when storage is unavailable', () => {
    const spy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(() => clearCrewCache()).not.toThrow();
    spy.mockRestore();
  });
});
