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

  it('splits a given estimate across the days left before it is due', () => {
    // Due in 2 days, 90 minutes of work: today's slice is 90 / 3.
    const step = taskStep([{
      id: 'k1', subjectId: 'm', title: 'Coursework', dueDate: '2026-09-16', estimatedMinutes: 90,
    }]);
    expect(step.minutes).toBe(30);
  });

  it('shows the full remaining estimate on the day it is due', () => {
    const step = taskStep([{
      id: 'k1', subjectId: 'm', title: 'Coursework', dueDate: '2026-09-14', estimatedMinutes: 90,
    }]);
    expect(step.minutes).toBe(90);
  });

  it('opens earlier than the usual 3-day window when the estimate would not fit', () => {
    // 200 minutes needs more than 3 days to stay under the daily cap, so it
    // should already be showing 4 days out even though plain tasks aren't.
    const step = taskStep([{
      id: 'k1', subjectId: 'm', title: 'Big project', dueDate: '2026-09-18', estimatedMinutes: 200,
    }]);
    expect(step).toBeTruthy();
    expect(step.minutes).toBe(40);
  });
});
