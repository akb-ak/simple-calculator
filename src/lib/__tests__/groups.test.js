import { describe, it, expect, vi } from 'vitest';

// groups.js sets up Firestore collection refs at module scope — mock
// firebase.js the same way social.test.js/blocks.test.js do so importing
// the module doesn't need a real config. The guard clauses under test all
// return/reject before ever touching `db`.
vi.mock('../../firebase.js', () => ({ auth: {}, db: {}, googleProvider: {} }));

const {
  validateGroupName, leaveGroup, watchMyGroups, cachedGroups, joinGroupByCode,
  GROUP_NAME_MAX,
} = await import('../groups.js');

describe('validateGroupName', () => {
  it('rejects an empty or whitespace-only name', () => {
    expect(validateGroupName('')).toBeTruthy();
    expect(validateGroupName('   ')).toBeTruthy();
  });

  it('rejects a name over the length cap', () => {
    expect(validateGroupName('x'.repeat(GROUP_NAME_MAX + 1))).toBeTruthy();
  });

  it('accepts a normal name', () => {
    expect(validateGroupName('Mrs Burke\'s 5B')).toBeNull();
  });
});

describe('leaveGroup guard', () => {
  it('no-ops without touching Firestore when either id is missing', async () => {
    await expect(leaveGroup(null, 'group1')).resolves.toBeUndefined();
    await expect(leaveGroup('me', null)).resolves.toBeUndefined();
  });
});

describe('joinGroupByCode guard', () => {
  it('rejects an empty code before touching Firestore', async () => {
    await expect(joinGroupByCode('me', '')).rejects.toThrow();
    await expect(joinGroupByCode('me', '   ')).rejects.toThrow();
  });
});

describe('watchMyGroups / cachedGroups', () => {
  it('watchMyGroups is a no-op subscription with no uid', () => {
    const cb = vi.fn();
    const unsub = watchMyGroups(null, cb);
    expect(cb).not.toHaveBeenCalled();
    expect(() => unsub()).not.toThrow();
  });

  it('cachedGroups is undefined for a uid never watched this session', () => {
    expect(cachedGroups('never-seen-uid')).toBeUndefined();
  });

  it('cachedGroups is undefined for a missing uid', () => {
    expect(cachedGroups(null)).toBeUndefined();
  });
});
