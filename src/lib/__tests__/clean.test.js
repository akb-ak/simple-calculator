import { describe, it, expect } from 'vitest';
import { cleanPaperLabel, cleanQuestion } from '../clean.js';

describe('cleanPaperLabel (Trello #209)', () => {
  it('drops parts that were missing when the paper was imported', () => {
    expect(cleanPaperLabel('Economics None 2024')).toBe('Economics 2024');
    expect(cleanPaperLabel('Biology undefined null')).toBe('Biology');
  });

  it('leaves a good label alone', () => {
    expect(cleanPaperLabel('Biology AS1 2023')).toBe('Biology AS1 2023');
    expect(cleanPaperLabel(undefined)).toBeUndefined();
  });

  it('is applied when questions are cleaned for display', () => {
    expect(cleanQuestion({ paperLabel: 'Economics None 2024', parts: [] }).paperLabel).toBe('Economics 2024');
  });
});
