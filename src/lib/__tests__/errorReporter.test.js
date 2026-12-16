// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const posts = [];
vi.mock('../piClient.js', () => ({
  piPost: (path, body) => { posts.push({ path, body }); return Promise.resolve({ ok: true }); },
}));

let mod;
beforeEach(async () => {
  posts.length = 0;
  vi.resetModules();          // module-level dedupe/counters must start clean
  mod = await import('../errorReporter.js');
  mod.startErrorReporting();
});
afterEach(() => { mod.stopErrorReporting(); });

describe('errorReporter', () => {
  it('sends a report with a stack and a fingerprint', () => {
    mod.reportError(new Error('Boom'), 'render-crash');
    expect(posts).toHaveLength(1);
    expect(posts[0].path).toBe('/client-errors');
    expect(posts[0].body.message).toBe('Boom');
    expect(posts[0].body.fingerprint).toContain('Boom');
    expect(posts[0].body.kind).toBe('render-crash');
  });

  it('sends an identical fault only once per session', () => {
    // A component crashing in a render loop would otherwise fire thousands of
    // times a minute and fill the Pi's SD card.
    const boom = () => { const e = new Error('Same'); e.stack = 'Error: Same\n at /src/x.js:1'; return e; };
    mod.reportError(boom());
    mod.reportError(boom());
    mod.reportError(boom());
    expect(posts).toHaveLength(1);
  });

  it('has a hard ceiling even for distinct faults', () => {
    for (let i = 0; i < 50; i++) mod.reportError(new Error(`Distinct ${i}`));
    expect(posts.length).toBeLessThanOrEqual(12);
  });

  it('sends nothing before reporting is started or after it stops', () => {
    mod.stopErrorReporting();
    mod.reportError(new Error('Ignored'));
    expect(posts).toHaveLength(0);
  });

  it('strips record ids out of the route', () => {
    // A route is diagnostic; the id in it is somebody's revision.
    window.location.hash = '#/topic/abcdef123456789';
    mod.reportError(new Error('Routed'));
    expect(posts[0].body.route).toBe('/topic/:id');
  });

  it('never throws, whatever it is handed', () => {
    expect(() => mod.reportError(null)).not.toThrow();
    expect(() => mod.reportError('a bare string')).not.toThrow();
    expect(() => mod.reportError({ nonsense: true })).not.toThrow();
  });

  it('truncates a huge stack rather than posting it whole', () => {
    const e = new Error('Big');
    e.stack = 'x'.repeat(20000);
    mod.reportError(e);
    expect(posts[0].body.stack.length).toBeLessThanOrEqual(4000);
  });
  // Trello #505 — the crash list was filling with conditions the app already
  // recovers from, which is why they were noticed in Admin and queried.
  it('ignores a Pi write that the outbox will retry', () => {
    const e = new Error('Pi API PUT /flashcards/abc -> timed out after 15s');
    e.status = 0;
    e.retryable = true;
    mod.reportError(e, 'unhandled-rejection');
    expect(posts).toHaveLength(0);
  });

  it('ignores a chunk that failed because a deploy landed mid-session', () => {
    mod.reportError(new Error('Failed to fetch dynamically imported module: /assets/TopicHub-x.js'));
    expect(posts).toHaveLength(0);
  });

  it('still reports a real bug the app does not handle', () => {
    const e = new Error('Pi API PUT /flashcards/abc -> 403: forbidden');
    e.status = 403;
    e.retryable = false;          // a 4xx is the request being wrong
    mod.reportError(e, 'unhandled-rejection');
    expect(posts).toHaveLength(1);
  });
});
