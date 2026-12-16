// @vitest-environment jsdom
/**
 * Trello #507. The point of these is the DEFAULT: an unanswered student must
 * not be counted. Under UK PECR the per-visit code is storage on their device
 * and needs consent first, and most of these users are children, where the
 * ICO's Children's Code asks for high privacy by default.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  GRANTED, DENIED, readConsent, setConsent, clearConsent,
  shouldAskConsent, analyticsConsented, gpcEnabled,
} from '../consent.js';
import { analyticsAllowed } from '../analytics.js';

const NO_GPC = {};
const GPC = { globalPrivacyControl: true };

beforeEach(() => { localStorage.clear(); });

describe('before anyone has answered', () => {
  it('does not allow analytics', () => {
    expect(readConsent()).toBeNull();
    expect(analyticsConsented({}, NO_GPC)).toBe(false);
  });

  it('is the same through analyticsAllowed, which the client actually calls', () => {
    expect(analyticsAllowed({}, NO_GPC)).toBe(false);
  });

  it('asks', () => {
    expect(shouldAskConsent(NO_GPC)).toBe(true);
  });
});

describe('after answering', () => {
  it('allows analytics on yes', () => {
    setConsent(GRANTED);
    expect(analyticsConsented({}, NO_GPC)).toBe(true);
    expect(analyticsAllowed({}, NO_GPC)).toBe(true);
    expect(shouldAskConsent(NO_GPC)).toBe(false);
  });

  it('does not allow it on no, and does not ask again', () => {
    setConsent(DENIED);
    expect(analyticsConsented({}, NO_GPC)).toBe(false);
    expect(shouldAskConsent(NO_GPC)).toBe(false);
  });

  it('lets the Settings switch withdraw consent later', () => {
    setConsent(GRANTED);
    expect(analyticsConsented({ analyticsOptOut: true }, NO_GPC)).toBe(false);
  });
});

describe('Global Privacy Control', () => {
  it('counts as an answer, so the banner never appears', () => {
    expect(gpcEnabled(GPC)).toBe(true);
    expect(shouldAskConsent(GPC)).toBe(false);
  });

  it('overrides a stored yes rather than being overridden by it', () => {
    setConsent(GRANTED);
    expect(analyticsConsented({}, GPC)).toBe(false);
    expect(analyticsAllowed({}, GPC)).toBe(false);
  });
});

describe('storage edge cases', () => {
  it('ignores a value it did not write', () => {
    localStorage.setItem('revizenai.consent.v1', 'maybe');
    expect(readConsent()).toBeNull();
    expect(analyticsConsented({}, NO_GPC)).toBe(false);
  });

  it('refuses to store a value that is not yes or no', () => {
    setConsent('probably');
    expect(readConsent()).toBeNull();
  });

  it('clears', () => {
    setConsent(GRANTED);
    clearConsent();
    expect(readConsent()).toBeNull();
  });
});
