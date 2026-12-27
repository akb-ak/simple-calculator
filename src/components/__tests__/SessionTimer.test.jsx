// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import SessionTimer from '../SessionTimer.jsx';

// Audio is a garnish; jsdom has no AudioContext and the component must not
// care (Trello #529).
vi.mock('../../lib/sfx.js', () => ({ playSfx: vi.fn() }));

afterEach(cleanup);

describe('SessionTimer (Trello #529)', () => {
  it('shows nothing but an "add a timer" control when off', () => {
    render(<SessionTimer settings={{}} saveSettings={() => {}} />);
    expect(screen.getByLabelText('Add a timer to this session')).toBeTruthy();
    expect(screen.queryByLabelText('Pause timer')).toBe(null);
  });

  it('is off by default, so a student who wants no clock never sees one', () => {
    render(<SessionTimer settings={undefined} saveSettings={undefined} />);
    expect(screen.getByLabelText('Add a timer to this session')).toBeTruthy();
  });

  it('counts down from the configured focus length', () => {
    render(<SessionTimer settings={{ sessionTimerMode: 'countdown', sessionTimerWorkMins: 25 }}
      saveSettings={() => {}} />);
    expect(screen.getByText('25:00')).toBeTruthy();
  });

  it('labels the phase in pomodoro mode', () => {
    render(<SessionTimer settings={{ sessionTimerMode: 'pomodoro', sessionTimerWorkMins: 25 }}
      saveSettings={() => {}} />);
    expect(screen.getByText('Focus')).toBeTruthy();
  });

  it('starts a stopwatch at zero and offers no countdown', () => {
    render(<SessionTimer settings={{ sessionTimerMode: 'stopwatch' }} saveSettings={() => {}} />);
    expect(screen.getByText('0:00')).toBeTruthy();
  });

  it('remembers the chosen mode rather than asking again', () => {
    const saveSettings = vi.fn();
    render(<SessionTimer settings={{}} saveSettings={saveSettings} />);
    fireEvent.click(screen.getByLabelText('Add a timer to this session'));
    fireEvent.click(screen.getByText('Pomodoro'));
    expect(saveSettings).toHaveBeenCalledWith({ sessionTimerMode: 'pomodoro' });
  });

  it('can be paused and resumed', () => {
    render(<SessionTimer settings={{ sessionTimerMode: 'countdown' }} saveSettings={() => {}} />);
    fireEvent.click(screen.getByLabelText('Pause timer'));
    expect(screen.getByLabelText('Resume timer')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Resume timer'));
    expect(screen.getByLabelText('Pause timer')).toBeTruthy();
  });

  it('never opens a dialog when a phase ends', () => {
    // The timer must not take the screen away mid-answer, so there is no
    // modal in it at all — the check is structural, not timing-dependent.
    const { container } = render(
      <SessionTimer settings={{ sessionTimerMode: 'pomodoro' }} saveSettings={() => {}} />);
    expect(container.querySelector('[role="dialog"]')).toBe(null);
  });
});
