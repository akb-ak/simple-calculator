import { describe, it, expect } from 'vitest';
import { authMessage, MIN_PASSWORD } from '../authErrors.js';

describe('authMessage', () => {
  it('turns Firebase codes into something a pupil can act on', () => {
    expect(authMessage({ code: 'auth/invalid-email' })).toMatch(/email address/);
    expect(authMessage({ code: 'auth/too-many-requests' })).toMatch(/Wait a few minutes/);
  });

  it('never reveals whether an email has an account', () => {
    // Enumeration protection returns one code for both cases; older projects
    // return two. All three must read exactly the same.
    const a = authMessage({ code: 'auth/invalid-credential' });
    expect(authMessage({ code: 'auth/wrong-password' })).toBe(a);
    expect(authMessage({ code: 'auth/user-not-found' })).toBe(a);
  });

  it('says nothing when the pupil closed the Google window themselves', () => {
    expect(authMessage({ code: 'auth/popup-closed-by-user' })).toBe(null);
    expect(authMessage({ code: 'auth/cancelled-popup-request' })).toBe(null);
  });

  it('points a blocked school Google account at email sign-in', () => {
    expect(authMessage({ code: 'auth/admin-restricted-operation' })).toMatch(/Use email instead/);
  });

  it('falls back to a generic message for anything unexpected', () => {
    expect(authMessage({ code: 'auth/something-new' })).toMatch(/Something went wrong/);
    expect(authMessage(new Error('boom'))).toMatch(/Something went wrong/);
    expect(authMessage(undefined)).toMatch(/Something went wrong/);
  });

  it('accepts a bare code string', () => {
    expect(authMessage('auth/weak-password')).toContain(String(MIN_PASSWORD));
  });
});
