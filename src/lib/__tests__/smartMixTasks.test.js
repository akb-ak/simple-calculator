import { describe, it, expect } from 'vitest';
import { buildSmartMix } from '../smartMix.js';

const maths = { id: 'm', name: 'Mathematics' };

function taskStep(tasks, today = '2026-09-14') {
  const { steps } = buildSmartMix({ subjects: [maths], tasks, targetMinutes: 60, today });
  return steps.find((s) => s.type === 'task');
}

describe('buildSmartMix task steps (Trello #511)', () => {
  it('defaults to a nominal 10 minutes when no estimate is given', () => {
    const step = taskStep([{ id: 'k1', subjectId: 'm', title: 'Essay', dueDate: '2026-09-15' }]);
    expect(step.minutes).toBe(10);
  });

  it('splits a given estimate evenly across the window it is open for', () => {
    // 90 minutes fits the usual 3-day window (TASK_WINDOW_DAYS), so the slice
    // is the same on every day it's shown: 90 / (3 + 1), due in 2 days.
    const step = taskStep([{
      id: 'k1', subjectId: 'm', title: 'Coursework', dueDate: '2026-09-16', estimatedMinutes: 90,
    }]);
    expect(step.minutes).toBe(23);
  });

  it('shows the same slice, not the full estimate, on the day it is due', () => {
    // Same task and estimate as above, just due today: the window is picked
    // from the estimate alone, so the slice must not spike up on the due day
    // (Trello #518 — that was the bug: the old formula showed all 90 here).
    const step = taskStep([{
      id: 'k1', subjectId: 'm', title: 'Coursework', dueDate: '2026-09-14', estimatedMinutes: 90,
    }]);
    expect(step.minutes).toBe(23);
  });

  it('opens earlier than the usual 3-day window when the estimate would not fit, and never exceeds the daily cap', () => {
    // 200 minutes needs more than 3 days to stay under the 40-minute daily
    // cap, so it should already be showing 4 days out even though plain
    // tasks aren't — and every one of those days must show the same,
    // capped slice: 200 / (4 + 1) = 40.
    const { steps } = buildSmartMix({
      subjects: [maths], targetMinutes: 60, today: '2026-09-14',
      tasks: [{ id: 'k1', subjectId: 'm', title: 'Big project', dueDate: '2026-09-18', estimatedMinutes: 200 }],
    });
    const step = steps.find((s) => s.type === 'task');
    expect(step).toBeTruthy();
    expect(step.minutes).toBe(40);

    // Confirm the cap holds on every day the task is shown, due day included.
    for (const dueInDays of [4, 3, 2, 1, 0]) {
      const dueDate = `2026-09-${String(14 + dueInDays).padStart(2, '0')}`;
      const onDay = taskStep([{
        id: 'k1', subjectId: 'm', title: 'Big project', dueDate, estimatedMinutes: 200,
      }]);
      expect(onDay.minutes).toBeLessThanOrEqual(40);
    }
  });
});
