// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';

// push.js imports piClient.js, which imports firebase.js — not under test here,
// and a real Firebase init throws on a fake API key outside the browser.
vi.mock('../../firebase.js', () => ({ auth: {}, db: {}, googleProvider: {} }));

const { pushSupported, urlBase64ToUint8Array } = await import('../push.js');

describe('urlBase64ToUint8Array', () => {
  it('round-trips a urlsafe-base64 VAPID public key into the raw bytes browsers expect', () => {
    // A real 65-byte uncompressed EC point (0x04 || X || Y), urlsafe-base64,
    // no padding — the exact shape generate_vapid_keys.py emits.
    const key = 'BPY2kPOCinPVXGRG6mGRdtuVfIpCc_0cjWYJ--I_ExgLGOmhwUzVS5TOj5uWcOXJCM8x3jJAroXvdWg_7zqjfuY';
    const bytes = urlBase64ToUint8Array(key);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.length).toBe(65);
    expect(bytes[0]).toBe(0x04); // uncompressed point marker
  });

  it('handles a length that needs padding restored', () => {
    // 'a' alone (1 char) is invalid base64, but every real VAPID key is long
    // enough that only 2 or 3 padding chars are ever needed — check both.
    expect(() => urlBase64ToUint8Array('abcd')).not.toThrow(); // 0 padding needed
    expect(() => urlBase64ToUint8Array('abc')).not.toThrow();  // 1 pad
    expect(() => urlBase64ToUint8Array('ab')).not.toThrow();   // 2 pad
  });
});

describe('pushSupported', () => {
  it('is false in an environment with no service worker / push support (jsdom)', () => {
    expect(pushSupported()).toBe(false);
  });
});
