import { describe, it, expect } from 'vitest';
import { unitStage, subjectStage, stageAllows, countHeldBack } from '../stage.js';

const alevel = (units, extra = {}) => ({ id: 's1', level: 'A-level', units, ...extra });

describe('unitStage', () => {
  it('reads AS and A2 out of the shapes units actually come in', () => {
    expect(unitStage('AS 1')).toBe('AS');
    expect(unitStage('AS 1: Molecules and Cells')).toBe('AS');
    expect(unitStage('Unit A2 2')).toBe('A2');
    expect(unitStage('A2 Unit 1 Physiology')).toBe('A2');
  });

  it('is null for anything without an A-level stage', () => {
    expect(unitStage('Unit 1')).toBe(null);
    expect(unitStage('Alkanes')).toBe(null);
    expect(unitStage('')).toBe(null);
    expect(unitStage(undefined)).toBe(null);
  });
});

describe('subjectStage', () => {
  it('leaves GCSE alone', () => {
    expect(subjectStage({ level: 'GCSE', units: [{ name: 'Unit 1' }] })).toBe('all');
  });

  it('is AS for a student who has only dated AS units', () => {
    expect(subjectStage(alevel([
      { name: 'AS 1', examDate: '2027-05-20' },
      { name: 'AS 2' }, { name: 'A2 1' }, { name: 'A2 2' },
    ]))).toBe('AS');
  });

  it('is AS when nothing is dated at all — the safe default for a new subject', () => {
    expect(subjectStage(alevel([{ name: 'AS 1' }, { name: 'A2 1' }]))).toBe('AS');
  });

  it('flips to A2 as soon as an A2 unit is dated', () => {
    expect(subjectStage(alevel([
      { name: 'AS 1', examComplete: true },
      { name: 'A2 1', examDate: '2028-05-20' },
    ]))).toBe('A2');
  });

  it('flips to A2 once every AS unit has been sat', () => {
    expect(subjectStage(alevel([
      { name: 'AS 1', examComplete: true },
      { name: 'AS 2', examComplete: true },
      { name: 'A2 1' },
    ]))).toBe('A2');
  });

  it('does not flip while only SOME AS units are sat', () => {
    expect(subjectStage(alevel([
      { name: 'AS 1', examComplete: true },
      { name: 'AS 2' },
      { name: 'A2 1' },
    ]))).toBe('AS');
  });

  it('lets an explicit stage override the derivation either way', () => {
    const asShaped = [{ name: 'AS 1' }, { name: 'A2 1' }];
    expect(subjectStage(alevel(asShaped, { stage: 'A2' }))).toBe('A2');
    expect(subjectStage(alevel([{ name: 'A2 1', examDate: '2028-01-01' }], { stage: 'AS' }))).toBe('AS');
  });

  it('has nothing to gate on when units carry no AS/A2 tags', () => {
    expect(subjectStage(alevel([{ name: 'Paper 1' }, { name: 'Coursework' }]))).toBe('all');
    expect(subjectStage(alevel([]))).toBe('all');
    expect(subjectStage(null)).toBe('all');
  });
});

describe('stageAllows', () => {
  const asStudent = alevel([{ name: 'AS 1', examDate: '2027-05-20' }, { name: 'A2 1' }]);
  const a2Student = alevel([{ name: 'AS 1', examComplete: true }, { name: 'A2 1', examDate: '2028-05-20' }]);

  it('hides A2 content from an AS student', () => {
    expect(stageAllows('A2 1', asStudent)).toBe(false);
    expect(stageAllows('Unit A2 2: Physiology', asStudent)).toBe(false);
  });

  it('keeps AS content for an AS student', () => {
    expect(stageAllows('AS 1', asStudent)).toBe(true);
  });

  it('shows an A2 student everything — A2 papers are synoptic', () => {
    expect(stageAllows('A2 1', a2Student)).toBe(true);
    expect(stageAllows('AS 1', a2Student)).toBe(true);
  });

  it('never hides untagged content, which could belong to either year', () => {
    expect(stageAllows('Alkanes', asStudent)).toBe(true);
    expect(stageAllows(null, asStudent)).toBe(true);
    expect(stageAllows('', asStudent)).toBe(true);
  });

  it('leaves GCSE entirely alone', () => {
    expect(stageAllows('A2 1', { level: 'GCSE', units: [{ name: 'Unit 1' }] })).toBe(true);
  });
});

describe('countHeldBack', () => {
  const asStudent = alevel([{ name: 'AS 1', examDate: '2027-05-20' }, { name: 'A2 1' }]);

  it('counts what an AS student is not being shown', () => {
    const cards = [{ unit: 'AS 1' }, { unit: 'A2 1' }, { unit: 'A2 2' }, { unit: null }];
    expect(countHeldBack(cards, asStudent)).toBe(2);
  });

  it('counts nothing once the student is on A2', () => {
    const a2 = alevel([{ name: 'A2 1', examDate: '2028-05-20' }]);
    expect(countHeldBack([{ unit: 'A2 1' }], a2)).toBe(0);
  });
});

// ── the wiring, not just the rule ────────────────────────────────────────────
// The pure function above is easy to get right and useless if nothing calls it.
// These drive the two paths a student actually sees content through.
describe('stage gating is actually wired in', () => {
  const subject = {
    id: 's1', name: 'Biology', level: 'A-level',
    units: [{ name: 'AS 1', examDate: '2027-05-20' }, { name: 'AS 2' }, { name: 'A2 1' }],
  };

  it('keeps A2 flashcards out of every card path', async () => {
    const { cardApplies, cardsForSubject } = await import('../topicCards.js');
    const cards = [
      { id: 'c1', subjectId: 's1', unit: 'AS 1', front: 'a', back: 'b' },
      { id: 'c2', subjectId: 's1', unit: 'A2 1', front: 'c', back: 'd' },
      { id: 'c3', subjectId: 's1', topic: 'Unit A2 2: Physiology', front: 'e', back: 'f' },
    ];
    expect(cardApplies(cards[0], subject)).toBe(true);
    expect(cardApplies(cards[1], subject)).toBe(false);
    expect(cardApplies(cards[2], subject)).toBe(false);
    expect(cardsForSubject(cards, subject).map((c) => c.id)).toEqual(['c1']);
  });

  it('keeps A2 topics out of the daily queue', async () => {
    const { buildTodayQueue } = await import('../scheduler.js');
    const topics = [
      { id: 't1', subjectId: 's1', name: 'Enzymes', unit: 'AS 1', nextReview: '2020-01-01' },
      { id: 't2', subjectId: 's1', name: 'Kidneys', unit: 'A2 1', nextReview: '2020-01-01' },
    ];
    const { queue } = buildTodayQueue(topics, { maxPerDay: 20 }, [subject]);
    expect(queue.map((t) => t.id)).toEqual(['t1']);
  });

  it('lets the A2 topic through once the student reaches A2', async () => {
    const { buildTodayQueue } = await import('../scheduler.js');
    // AS deliberately NOT marked sat here: an already-sat unit is dropped by a
    // separate rule, which would hide why the A2 topic appeared.
    const onA2 = { ...subject, units: [
      { name: 'AS 1', examDate: '2027-05-20' },
      { name: 'A2 1', examDate: '2028-05-20' },
    ] };
    const topics = [
      { id: 't1', subjectId: 's1', name: 'Enzymes', unit: 'AS 1', nextReview: '2020-01-01' },
      { id: 't2', subjectId: 's1', name: 'Kidneys', unit: 'A2 1', nextReview: '2020-01-01' },
    ];
    const { queue } = buildTodayQueue(topics, { maxPerDay: 20 }, [onA2]);
    expect(queue.map((t) => t.id).sort()).toEqual(['t1', 't2']);
  });

  it('still drops a unit whose exam has been sat, stage aside', async () => {
    const { buildTodayQueue } = await import('../scheduler.js');
    const satAS = { ...subject, units: [
      { name: 'AS 1', examComplete: true },
      { name: 'A2 1', examDate: '2028-05-20' },
    ] };
    const topics = [
      { id: 't1', subjectId: 's1', name: 'Enzymes', unit: 'AS 1', nextReview: '2020-01-01' },
      { id: 't2', subjectId: 's1', name: 'Kidneys', unit: 'A2 1', nextReview: '2020-01-01' },
    ];
    const { queue } = buildTodayQueue(topics, { maxPerDay: 20 }, [satAS]);
    expect(queue.map((t) => t.id)).toEqual(['t2']);
  });

  it('leaves a GCSE student completely untouched', async () => {
    const { buildTodayQueue } = await import('../scheduler.js');
    const gcse = { id: 's2', level: 'GCSE', units: [{ name: 'Unit 1' }, { name: 'Unit 2' }] };
    const topics = [
      { id: 'g1', subjectId: 's2', name: 'Cells', unit: 'Unit 1', nextReview: '2020-01-01' },
      { id: 'g2', subjectId: 's2', name: 'Waves', unit: 'Unit 2', nextReview: '2020-01-01' },
    ];
    const { queue } = buildTodayQueue(topics, { maxPerDay: 20 }, [gcse]);
    expect(queue).toHaveLength(2);
  });
});
