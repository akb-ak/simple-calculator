import { describe, it, expect } from 'vitest';
import {
  isSkipped, activeTopics, skippedTopicNames, filterCardsByTopic,
} from '../topicSelection.js';

const TOPICS = [
  { id: '1', subjectId: 's1', name: 'Cell biology' },
  { id: '2', subjectId: 's1', name: 'Enzymes', skipped: true },
  { id: '3', subjectId: 's1', name: 'Ecology', skipped: false },
  { id: '4', subjectId: 's2', name: 'Macbeth', skipped: true },
];

describe('topic selection (Trello #524)', () => {
  it('treats a topic with no flag as studied, so nothing changes for existing users', () => {
    expect(isSkipped({ id: 'x' })).toBe(false);
    expect(isSkipped(undefined)).toBe(false);
    expect(activeTopics(TOPICS).map((t) => t.id)).toEqual(['1', '3']);
  });

  it('survives missing input', () => {
    expect(activeTopics(undefined)).toEqual([]);
    expect(skippedTopicNames(undefined)).toEqual(new Set());
    expect(filterCardsByTopic(undefined, new Set(['x']))).toEqual([]);
  });

  it('scopes skipped names to the subject asked for', () => {
    // Otherwise unticking "Macbeth" in English would silently pull a topic of
    // the same name out of another subject.
    expect(skippedTopicNames(TOPICS, 's1')).toEqual(new Set(['enzymes']));
    expect(skippedTopicNames(TOPICS, 's2')).toEqual(new Set(['macbeth']));
  });

  it('drops the cards of a skipped topic, matching on name case-insensitively', () => {
    const cards = [
      { id: 'a', topic: 'Cell biology' },
      { id: 'b', topic: 'Enzymes' },
      { id: 'c', topic: 'ENZYMES' },
      { id: 'd', topic: 'Ecology' },
    ];
    expect(filterCardsByTopic(cards, skippedTopicNames(TOPICS, 's1')).map((c) => c.id))
      .toEqual(['a', 'd']);
  });

  it('keeps a card whose topic does not resolve, rather than losing it silently', () => {
    // A naming mismatch between a card and a topic is invisible to the
    // student. Showing a few extra cards is recoverable; cards vanishing from
    // their own deck with no explanation is not.
    const cards = [{ id: 'a', topic: '' }, { id: 'b' }, { id: 'c', topic: 'Something else' }];
    expect(filterCardsByTopic(cards, new Set(['enzymes'])).map((c) => c.id))
      .toEqual(['a', 'b', 'c']);
  });

  it('is a no-op when nothing is skipped, and returns the same list', () => {
    const cards = [{ id: 'a', topic: 'Enzymes' }];
    expect(filterCardsByTopic(cards, new Set())).toBe(cards);
  });
});
