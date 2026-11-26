import { describe, it, expect } from 'vitest';
import dayjs from 'dayjs';
import { deriveNotifications } from '../notifications.js';

const TODAY = dayjs('2026-05-01');
const inDays = (n) => TODAY.add(n, 'day').format('YYYY-MM-DD');
const derive = (input) => deriveNotifications({ settings: {}, ...input }, TODAY);
const kinds = (rows, match) => rows.filter((r) => r.dedupeKey.startsWith(match));

describe('deriveNotifications — exam dates', () => {
  it('nudges a subject with no dates anywhere', () => {
    const out = derive({ subjects: [{ id: 's1', name: 'Biology' }] });
    expect(kinds(out, 'exam-dates-missing').length).toBe(1);
  });

  it('nudges a subject whose units are only partly dated (roadmap #1)', () => {
    // The gap this closes: one dated unit made the subject look handled while
    // the other three were scheduled with no exam to aim at.
    const out = derive({
      subjects: [{
        id: 's1',
        name: 'Biology',
        units: [
          { name: 'AS 1', examDate: inDays(20) },
          { name: 'AS 2' },
          { name: 'A2 1' },
        ],
      }],
    });
    const row = kinds(out, 'unit-dates-missing')[0];
    expect(row).toBeTruthy();
    expect(row.title).toContain('2 units still undated');
    // It is not also reported as having no dates at all.
    expect(kinds(out, 'exam-dates-missing').length).toBe(0);
  });

  it('stays quiet when every unit is dated', () => {
    const out = derive({
      subjects: [{
        id: 's1', name: 'Biology',
        units: [{ name: 'AS 1', examDate: inDays(20) }, { name: 'AS 2', examDate: inDays(25) }],
      }],
    });
    expect(kinds(out, 'unit-dates-missing').length).toBe(0);
  });

  it('does not count a finished unit as missing', () => {
    const out = derive({
      subjects: [{
        id: 's1', name: 'Biology',
        units: [{ name: 'AS 1', examDate: inDays(20) }, { name: 'AS 2', examComplete: true }],
      }],
    });
    expect(kinds(out, 'unit-dates-missing').length).toBe(0);
  });

  it('ignores a single-unit subject, which the no-dates nudge already covers', () => {
    const out = derive({ subjects: [{ id: 's1', name: 'Biology', units: [{ name: 'AS 1' }] }] });
    expect(kinds(out, 'unit-dates-missing').length).toBe(0);
  });
});

describe('deriveNotifications — other kinds', () => {
  it('fires an exam milestone on a lead day and not between them', () => {
    const subjects = [{ id: 's1', name: 'Chemistry', examDate: inDays(7) }];
    expect(kinds(derive({ subjects }), 'exam:').length).toBe(1);
    const offLead = [{ id: 's1', name: 'Chemistry', examDate: inDays(9) }];
    expect(kinds(derive({ subjects: offLead }), 'exam:').length).toBe(0);
  });

  it('only nags about a streak that is still savable', () => {
    expect(kinds(derive({ streak: 5, studiedToday: false }), 'streak:').length).toBe(1);
    expect(kinds(derive({ streak: 5, studiedToday: true }), 'streak:').length).toBe(0);
    expect(kinds(derive({ streak: 0, studiedToday: false }), 'streak:').length).toBe(0);
  });

  it('reports overdue homework but not work that is merely due later', () => {
    const tasks = [
      { title: 'Essay', dueDate: inDays(-2) },
      { title: 'Reading', dueDate: inDays(3) },
      { title: 'Done one', dueDate: inDays(-5), complete: true },
    ];
    const row = kinds(derive({ tasks }), 'tasks-overdue')[0];
    expect(row.title).toContain('1 overdue task');
  });
});
