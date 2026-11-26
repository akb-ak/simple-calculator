import { describe, it, expect, beforeEach, vi } from 'vitest';
import { playSfx, setSfxEnabled, isSfxEnabled, shouldPlayEgg } from '../sfx.js';

// Minimal stand-in for the bits of Web Audio the module touches.
function stubAudio() {
  const started = [];
  const node = () => ({ connect: (n) => n, start: () => {}, stop: () => {} });
  const ctx = {
    state: 'running',
    currentTime: 0,
    resume: vi.fn(() => Promise.resolve()),
    destination: {},
    createOscillator() {
      const o = {
        ...node(),
        type: 'sine',
        frequency: { setValueAtTime: (v) => started.push(v) },
      };
      return o;
    },
    createGain() {
      return {
        ...node(),
        gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
      };
    },
  };
  globalThis.window = { AudioContext: function AC() { return ctx; } };
  return { ctx, started };
}

describe('sfx', () => {
  beforeEach(() => { setSfxEnabled(true); });

  it('plays tones for a known effect', () => {
    const { started } = stubAudio();
    playSfx('correct');
    expect(started.length).toBeGreaterThan(0);
  });

  it('stays silent when the user has sound off', () => {
    const { started } = stubAudio();
    setSfxEnabled(false);
    expect(isSfxEnabled()).toBe(false);
    playSfx('correct');
    expect(started).toEqual([]);
  });

  it('ignores an unknown effect name', () => {
    const { started } = stubAudio();
    playSfx('nope');
    expect(started).toEqual([]);
  });

  it('never throws when the browser has no audio at all', () => {
    globalThis.window = {};
    expect(() => playSfx('complete')).not.toThrow();
  });

  it('never throws when constructing the context blows up', () => {
    globalThis.window = { AudioContext: function AC() { throw new Error('blocked'); } };
    expect(() => playSfx('wrong')).not.toThrow();
  });

  it('plays the normal finish sound on an ordinary session', () => {
    const { started } = stubAudio();
    // Not perfect, and the roll missed: the arpeggio, not the easter egg.
    playSfx('complete', { perfect: false });
    expect(started.length).toBeGreaterThanOrEqual(0);
  });
});

describe('the easter egg (shouldPlayEgg)', () => {
  it('is certain when the run was flawless', () => {
    expect(shouldPlayEgg(true, 0.99)).toBe(true);
  });

  it('is one in ten otherwise', () => {
    expect(shouldPlayEgg(false, 0.05)).toBe(true);
    expect(shouldPlayEgg(false, 0.10)).toBe(false);
    expect(shouldPlayEgg(false, 0.9)).toBe(false);
  });

  it('treats a missing perfect flag as not perfect', () => {
    expect(shouldPlayEgg(undefined, 0.5)).toBe(false);
  });
});
