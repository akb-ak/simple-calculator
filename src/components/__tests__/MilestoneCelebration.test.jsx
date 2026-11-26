// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import MilestoneCelebration from '../MilestoneCelebration.jsx';

vi.mock('../../lib/confetti.js', () => ({ confettiScore: vi.fn() }));
vi.mock('../../lib/sfx.js', () => ({ playSfx: vi.fn() }));

const SEEN_KEY = 'revize_milestones_seen_u1';

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('MilestoneCelebration (plan M5)', () => {
  it('celebrates nothing on a first run, and records the starting point silently', () => {
    render(<MilestoneCelebration flashcardSessions={[{ got: 600 }]} topics={[]} subjects={[]} attempts={[]} userId="u1" />);
    expect(screen.queryByText(/cards secured/)).toBeNull();
    expect(JSON.parse(localStorage.getItem(SEEN_KEY)).cardsThreshold).toBe(500);
  });

  it('celebrates a newly crossed cards-secured threshold on a later render', () => {
    localStorage.setItem(SEEN_KEY, JSON.stringify({ cardsThreshold: 500, topicsThreshold: 0, grades: {} }));
    render(<MilestoneCelebration flashcardSessions={[{ got: 1200 }]} topics={[]} subjects={[]} attempts={[]} userId="u1" />);
    expect(screen.getByText('1000 cards secured')).toBeTruthy();
  });

  it('does not re-celebrate a threshold already acknowledged', () => {
    localStorage.setItem(SEEN_KEY, JSON.stringify({ cardsThreshold: 1000, topicsThreshold: 0, grades: {} }));
    render(<MilestoneCelebration flashcardSessions={[{ got: 1200 }]} topics={[]} subjects={[]} attempts={[]} userId="u1" />);
    expect(screen.queryByText(/cards secured/)).toBeNull();
  });

  it('does nothing without a signed-in user (no userId)', () => {
    render(<MilestoneCelebration flashcardSessions={[{ got: 1200 }]} topics={[]} subjects={[]} attempts={[]} />);
    expect(localStorage.getItem(SEEN_KEY)).toBeNull();
  });
});
