// @vitest-environment jsdom
/**
 * Trello #500. The restraint is the point: a permission prompt a child taps
 * Block on cannot be re-asked from inside the page, so the rules about when
 * NOT to offer matter more than the offer itself.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  shouldOfferReminders, notifyPromptSeen, markNotifyPromptSeen, resetNotifyPrompt,
} from '../notifyPrompt.js';

const base = { supported: true, permission: 'default', studiedDays: 3, seen: false };

beforeEach(() => { resetNotifyPrompt(); });

describe('shouldOfferReminders', () => {
  it('offers once the student has actually studied', () => {
    expect(shouldOfferReminders(base)).toBe(true);
  });

  it('stays quiet before they have studied at all', () => {
    // Asking a stranger on first load is what browsers added permanent
    // blocking to defend against.
    expect(shouldOfferReminders({ ...base, studiedDays: 0 })).toBe(false);
  });

  it('never asks twice', () => {
    expect(shouldOfferReminders({ ...base, seen: true })).toBe(false);
  });

  it('stays quiet when the browser has already been asked', () => {
    expect(shouldOfferReminders({ ...base, permission: 'granted' })).toBe(false);
    // denied cannot be undone from the page, so an offer would be a dead end
    expect(shouldOfferReminders({ ...base, permission: 'denied' })).toBe(false);
  });

  it('stays quiet where notifications cannot work', () => {
    expect(shouldOfferReminders({ ...base, supported: false })).toBe(false);
  });
});

describe('the seen flag', () => {
  it('round-trips', () => {
    expect(notifyPromptSeen()).toBe(false);
    markNotifyPromptSeen();
    expect(notifyPromptSeen()).toBe(true);
  });

  it('defaults to seen when storage cannot be read, so it stays quiet', () => {
    // A private window must not turn into a prompt on every single load.
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() { throw new Error('blocked'); },
    });
    expect(notifyPromptSeen()).toBe(true);
    if (original) Object.defineProperty(window, 'localStorage', original);
  });
});
