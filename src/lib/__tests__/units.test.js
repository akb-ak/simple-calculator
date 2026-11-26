import { describe, it, expect } from 'vitest';
import { parseDeckTitle, parentUnit } from '../units.js';

describe('parseDeckTitle', () => {
  it('splits Subject - Unit - Topic', () => {
    expect(parseDeckTitle(
      'Business Studies - Unit AS 2: Growing the Business - Sampling techniques',
      'Business Studies',
    )).toEqual({ unit: 'AS 2', topic: 'Sampling techniques' });
  });

  it('does not split on en-dashes inside a unit name', () => {
    // Regression: splitting on – tore "AS Unit 1 – An Introduction…" in half and
    // the level-strip then ate the "AS", yielding "Unit 1" instead of "AS 1".
    const r = parseDeckTitle(
      'Religious Studies - AS Unit 1 – An Introduction to the Gospel of Luke - Key narratives – Infancy and early ministry',
      'Religious Studies',
    );
    expect(r.unit).toBe('AS 1');
    expect(r.topic).toBe('Key narratives – Infancy and early ministry');
  });

  it('keeps A2/AS when it identifies the unit', () => {
    expect(parseDeckTitle('English Literature - Unit A2 1: Shakespearean Genres - Shakespeare Comedy',
      'English Literature').unit).toBe('A2 1');
  });

  it('handles factfile titles', () => {
    expect(parseDeckTitle('Factfile Unit 4 - Error Handling').unit).toBe('Unit 4');
  });

  it('never returns an empty topic', () => {
    for (const t of ['Agriculture Pollution and Farm Waste', 'Factfile_ U3.2.3 Quality Control 1', 'x']) {
      expect(parseDeckTitle(t).topic.length).toBeGreaterThan(0);
    }
  });

  it('survives junk input', () => {
    expect(parseDeckTitle('')).toEqual({ unit: null, topic: '' });
    expect(parseDeckTitle(null)).toEqual({ unit: null, topic: '' });
  });
});

describe('parentUnit', () => {
  it('normalises the forms the catalogue actually uses', () => {
    expect(parentUnit('Unit A2 1: Something')).toBe('A2 1');
    expect(parentUnit('AS Unit 3')).toBe('AS 3');
    expect(parentUnit('Unit 2')).toBe('Unit 2');
    expect(parentUnit('1.3 Bonding')).toBe('Unit 1');
    expect(parentUnit('')).toBe(null);
  });
});
