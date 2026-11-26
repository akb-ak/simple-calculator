import { describe, it, expect } from 'vitest';
import { isStaleBuildError, reloadForNewBuild } from '../staleBuild.js';

const fakeStorage = (initial = {}) => {
  const data = { ...initial };
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = v; },
    data,
  };
};

describe('isStaleBuildError', () => {
  it('recognises the browser failing to load a build file', () => {
    // The crash a student actually reported after a deploy.
    expect(isStaleBuildError(new Error(
      'error loading dynamically imported module: https://revizenai.co.uk/assets/Timetable-C0GrbnIz.js'))).toBe(true);
    expect(isStaleBuildError(new Error('Failed to fetch dynamically imported module: /assets/x.js'))).toBe(true);
    expect(isStaleBuildError({ name: 'ChunkLoadError', message: 'Loading chunk 42 failed' })).toBe(true);
    // React.lazy's own error when a chunk it was waiting on never resolved
    // (Trello crash: /practice, Firefox), and Chrome's equivalent wording.
    expect(isStaleBuildError(new TypeError('can\'t access property "default", e._result is undefined'))).toBe(true);
    expect(isStaleBuildError(new TypeError("Cannot read properties of undefined (reading 'default')"))).toBe(true);
  });

  it('leaves real bugs alone', () => {
    expect(isStaleBuildError(new Error('FONT_MONO is not defined'))).toBe(false);
    expect(isStaleBuildError(null)).toBe(false);
  });
});

describe('reloadForNewBuild', () => {
  it('reloads once and remembers that it did', () => {
    const storage = fakeStorage();
    let reloads = 0;
    expect(reloadForNewBuild({ now: 1_000, storage, reload: () => { reloads += 1; } })).toBe(true);
    expect(reloads).toBe(1);
    // A second failure straight after is a broken deploy, not a stale tab:
    // show the error instead of looping.
    expect(reloadForNewBuild({ now: 5_000, storage, reload: () => { reloads += 1; } })).toBe(false);
    expect(reloads).toBe(1);
  });

  it('is willing to try again later', () => {
    const storage = fakeStorage({ rv_stale_reload_at: '1000' });
    let reloads = 0;
    expect(reloadForNewBuild({ now: 1000 + 120_000, storage, reload: () => { reloads += 1; } })).toBe(true);
    expect(reloads).toBe(1);
  });

  it('reports failure rather than throwing when it cannot reload at all', () => {
    // A caller outside a browser (or with reload blocked) must still see the
    // original load error, not "window is not defined" from the recovery.
    const storage = fakeStorage();
    expect(reloadForNewBuild({ storage, reload: () => { throw new Error('no window'); } })).toBe(false);
  });

  it('still reloads when storage is unavailable (private mode)', () => {
    let reloads = 0;
    const storage = { getItem: () => { throw new Error('denied'); }, setItem: () => {} };
    expect(reloadForNewBuild({ storage, reload: () => { reloads += 1; } })).toBe(true);
    expect(reloads).toBe(1);
  });
});
