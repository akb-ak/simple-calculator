import { describe, it, expect, vi } from 'vitest';

// blocks.js sets up Firestore collection refs at module scope — mock
// firebase.js the same way social.test.js/challenges.test.js do so importing
// the module doesn't need a real config. The guard clauses under test all
// return/reject before ever touching `db`, so a real Firestore call would
// only happen here if a guard failed to catch its case.
vi.mock('../../firebase.js', () => ({ auth: {}, db: {}, googleProvider: {} }));

const {
  blockUser, unblockUser, reportUser, cachedBlockedUids, REPORT_USER_REASONS,
} = await import('../blocks.js');

describe('REPORT_USER_REASONS', () => {
  it('is a non-empty list of distinct reasons with a label', () => {
    expect(REPORT_USER_REASONS.length).toBeGreaterThan(0);
    const ids = REPORT_USER_REASONS.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of REPORT_USER_REASONS) {
      expect(typeof r.label).toBe('string');
      expect(r.label.length).toBeGreaterThan(0);
    }
  });
});

describe('blockUser / unblockUser guards', () => {
  it('no-ops without touching Firestore when either uid is missing', async () => {
    await expect(blockUser(null, 'friend')).resolves.toBeUndefined();
    await expect(blockUser('me', null)).resolves.toBeUndefined();
    await expect(unblockUser(null, 'friend')).resolves.toBeUndefined();
    await expect(unblockUser('me', null)).resolves.toBeUndefined();
  });

  it('no-ops when blocking yourself', async () => {
    await expect(blockUser('me', 'me')).resolves.toBeUndefined();
  });
});

describe('reportUser guards', () => {
  it('rejects reporting yourself', async () => {
    await expect(reportUser('me', 'me', 'spam')).rejects.toThrow();
  });

  it('rejects a missing uid', async () => {
    await expect(reportUser('me', null, 'spam')).rejects.toThrow();
    await expect(reportUser(null, 'them', 'spam')).rejects.toThrow();
  });

  it('rejects a reason outside REPORT_USER_REASONS', async () => {
    await expect(reportUser('me', 'them', 'not_a_real_reason')).rejects.toThrow();
  });
});

describe('cachedBlockedUids', () => {
  it('is undefined for a uid never watched this session', () => {
    expect(cachedBlockedUids('never-seen-uid')).toBeUndefined();
  });

  it('is undefined for a missing uid', () => {
    expect(cachedBlockedUids(null)).toBeUndefined();
  });
});
