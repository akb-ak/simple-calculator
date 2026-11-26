// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { startAnalytics, stopAnalytics } from '../analyticsClient.js';

/**
 * The first 90 days of usage data recorded almost no page-to-page moves: the
 * listener watched 'hashchange', but React Router navigates with pushState,
 * which fires nothing. This is the regression test for that.
 */
describe('analyticsClient route tracking', () => {
  afterEach(() => stopAnalytics({ discard: true }));

  it('notices a navigation made the way the router makes it', () => {
    const seen = [];
    window.addEventListener('rv:locationchange', () => seen.push(window.location.hash));
    startAnalytics();

    history.pushState({}, '', '#/practice');
    history.replaceState({}, '', '#/subjects');

    expect(seen).toEqual(['#/practice', '#/subjects']);
  });

  it('leaves history working normally', () => {
    startAnalytics();
    const before = window.location.pathname;
    history.pushState({ a: 1 }, '', '#/stats');
    expect(window.location.hash).toBe('#/stats');
    expect(window.location.pathname).toBe(before);
    expect(history.state).toEqual({ a: 1 });
  });
});
