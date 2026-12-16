// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { routeOf, controlLabel, viewEvent, analyticsAllowed } from '../analytics.js';

const dom = (html) => {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
};

describe('routeOf', () => {
  it('turns ids into :id and drops the query', () => {
    expect(routeOf('#/subject/ffd5bb75-74f9-4605-89d1-5b77f1d33df1?tab=cards')).toBe('/subject/:id');
    expect(routeOf('')).toBe('/');
    expect(routeOf('#/practice')).toBe('/practice');
  });
});

describe('controlLabel', () => {
  it('names a button by its short text, with numbers blanked', () => {
    const b = dom('<button><span>Study 12 cards</span></button>').querySelector('span');
    expect(controlLabel(b, '/subject/:id')).toBe('Study # cards');
  });

  it('prefers an explicit data-track name, then aria-label', () => {
    expect(controlLabel(dom('<button data-track="start-today" aria-label="x">Go</button>').firstChild, '/')).toBe('start-today');
    expect(controlLabel(dom('<button aria-label="Close">×</button>').firstChild, '/')).toBe('Close');
  });

  it('never records what is typed, or clicks on plain content', () => {
    expect(controlLabel(dom('<input type="text" value="my answer">').firstChild, '/')).toBeNull();
    expect(controlLabel(dom('<textarea>notes</textarea>').firstChild, '/')).toBeNull();
    expect(controlLabel(dom('<p>just text</p>').firstChild, '/')).toBeNull();
  });

  it('never records names on social pages', () => {
    const b = dom('<button>Aoife Murphy</button>').firstChild;
    expect(controlLabel(b, '/friends')).toBe('[social control]');
  });

  it('describes an unnamed icon control by its kind, and hides emails', () => {
    expect(controlLabel(dom('<div role="switch"></div>').firstChild, '/')).toBe('[switch]');
    expect(controlLabel(dom('<button>Email a.b@c.com</button>').firstChild, '/')).toBe('Email [email]');
  });
});

describe('events and consent', () => {
  it('builds a page view with where the student came from', () => {
    expect(viewEvent('v1', '/practice', '/', 0)).toEqual(
      { visit: 'v1', kind: 'view', path: '/practice', from: '/', at: new Date(0).toISOString() });
  });

  it('is off until it has been agreed to (Trello #507 made this opt-in)', () => {
    // This asserted `true` for an unanswered student while analytics was
    // opt-out. The per-visit code is storage on the device under UK PECR, and
    // most of these users are children, so the default had to become no.
    localStorage.removeItem('revizenai.consent.v1');
    expect(analyticsAllowed({}, {})).toBe(false);
  });

  it('is on once agreed, and off again on opt-out or Global Privacy Control', () => {
    localStorage.setItem('revizenai.consent.v1', 'granted');
    expect(analyticsAllowed({}, {})).toBe(true);
    expect(analyticsAllowed({ analyticsOptOut: true }, {})).toBe(false);
    expect(analyticsAllowed({}, { globalPrivacyControl: true })).toBe(false);
    localStorage.removeItem('revizenai.consent.v1');
  });
});
