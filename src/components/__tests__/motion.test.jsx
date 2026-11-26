// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act, cleanup } from '@testing-library/react';
import { CountUp } from '../motion.jsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** Drive rAF by hand so the animation is deterministic. */
function withFakeRaf() {
  let now = 0;
  const queue = [];
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => queue.push(cb));
  vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {});
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  return {
    advance(ms) {
      now += ms;
      const due = queue.splice(0, queue.length);
      act(() => { due.forEach((cb) => cb(now)); });
    },
  };
}

describe('CountUp', () => {
  it('paints the real value immediately on mount', () => {
    // Counting up from zero on every mount is what makes a dashboard feel fake,
    // so the first paint is always the true number.
    render(<CountUp value={1234} />);
    expect(screen.getByText('1,234')).toBeTruthy();
  });

  it('rolls towards a changed value rather than jumping', () => {
    const raf = withFakeRaf();
    const { rerender } = render(<CountUp value={100} />);
    rerender(<CountUp value={140} />);

    raf.advance(300); // halfway through the default 600ms
    const midway = Number(document.body.textContent.replace(/,/g, ''));
    expect(midway).toBeGreaterThan(100);
    expect(midway).toBeLessThan(140);

    raf.advance(600);
    expect(document.body.textContent).toBe('140');
  });

  it('snaps a jump too big to be worth watching', () => {
    // A cached-then-loaded number can leap by thousands; scrolling through all
    // of those digits is noise, not feedback.
    withFakeRaf();
    const { rerender } = render(<CountUp value={0} />);
    rerender(<CountUp value={90000} />);
    expect(document.body.textContent).toBe('90,000');
  });

  it('copes with non-numeric input instead of rendering NaN', () => {
    render(<CountUp value={undefined} />);
    expect(screen.getByText('0')).toBeTruthy();
  });
});
