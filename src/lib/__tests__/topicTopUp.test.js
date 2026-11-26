import { describe, it, expect } from 'vitest';
import { curriculumTopicList, planTopicTopUp } from '../topicTopUp.js';

const CUR = {
  units: [
    { name: 'Unit AS 1: Introduction to Object Oriented Development', topics: ['Software', 'Defining Data', 'Objects'] },
    { name: 'Unit AS 2: Event Driven Programming', topics: [{ name: 'Understanding Events' }] },
  ],
};

describe('curriculumTopicList', () => {
  it('gives one entry per topic, tagged with its unit', () => {
    expect(curriculumTopicList(CUR)).toEqual([
      { name: 'Software', unit: 'AS 1' },
      { name: 'Defining Data', unit: 'AS 1' },
      { name: 'Objects', unit: 'AS 1' },
      { name: 'Understanding Events', unit: 'AS 2' },
    ]);
  });

  it('falls back to one topic per unit for a curriculum with no nested topics', () => {
    expect(curriculumTopicList({ units: [{ name: 'Unit 1: Cell Biology' }] }))
      .toEqual([{ name: 'Unit 1: Cell Biology', unit: 'Unit 1' }]);
  });

  it('copes with nothing published', () => {
    expect(curriculumTopicList(null)).toEqual([]);
    expect(curriculumTopicList({ units: [] })).toEqual([]);
  });
});

describe('planTopicTopUp', () => {
  const wanted = curriculumTopicList(CUR);

  it('adds only the topics the student is missing', () => {
    const mine = [{ name: 'Software' }, { name: 'Objects' }];
    expect(planTopicTopUp(wanted, mine).map((t) => t.name))
      .toEqual(['Defining Data', 'Understanding Events']);
  });

  it('does nothing when the student already has them all', () => {
    expect(planTopicTopUp(wanted, wanted)).toEqual([]);
  });

  it('ignores case and spacing when matching', () => {
    const mine = wanted.map((t) => ({ name: `  ${t.name.toUpperCase()}  ` }));
    expect(planTopicTopUp(wanted, mine)).toEqual([]);
  });

  it('leaves a subject seeded from somewhere else alone', () => {
    // Spec-deck seeding numbers its topics; nothing here matches the
    // curriculum, so adding all four would give the student two rival lists.
    const numbered = [{ name: '1.1 Software' }, { name: '1.2 Data types' }];
    expect(planTopicTopUp(wanted, numbered)).toEqual([]);
  });

  it('will not add the same topic twice from a repetitive curriculum', () => {
    const dupes = [{ name: 'Software', unit: 'AS 1' }, { name: 'software', unit: 'AS 1' }];
    expect(planTopicTopUp(dupes, [{ name: 'Software' }])).toEqual([]);
    expect(planTopicTopUp([...dupes, { name: 'New', unit: 'AS 1' }], [{ name: 'Software' }]))
      .toEqual([{ name: 'New', unit: 'AS 1' }]);
  });

  it('does nothing when there is no curriculum to compare against', () => {
    expect(planTopicTopUp([], [{ name: 'Software' }])).toEqual([]);
  });
});
