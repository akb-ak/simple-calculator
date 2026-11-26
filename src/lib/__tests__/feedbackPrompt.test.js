// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  PROMPT_INTERVAL_MS, feedbackPromptDue, markFeedbackPromptSeen,
} from '../feedbackPrompt.js';

const T0 = 1_700_000_000_000;

describe('feedbackPromptDue', () => {
  beforeEach(() => localStorage.clear());

  it('does not prompt on a first-ever visit, and seeds the clock instead', () => {
    expect(feedbackPromptDue(T0)).toBe(false);
    // Seeded, so the next check a moment later is measured from T0 rather than
    // starting the whole thing over.
    expect(feedbackPromptDue(T0 + 1000)).toBe(false);
  });

  it('stays quiet for a week, then asks', () => {
    feedbackPromptDue(T0);
    expect(feedbackPromptDue(T0 + PROMPT_INTERVAL_MS - 1)).toBe(false);
    expect(feedbackPromptDue(T0 + PROMPT_INTERVAL_MS)).toBe(true);
  });

  it('restarts the week when marked seen', () => {
    markFeedbackPromptSeen(T0);
    expect(feedbackPromptDue(T0 + PROMPT_INTERVAL_MS - 1)).toBe(false);
    markFeedbackPromptSeen(T0 + PROMPT_INTERVAL_MS - 1);
    expect(feedbackPromptDue(T0 + PROMPT_INTERVAL_MS)).toBe(false);
  });

  it('treats a stored time in the future as due rather than parking for weeks', () => {
    markFeedbackPromptSeen(T0 + PROMPT_INTERVAL_MS);
    expect(feedbackPromptDue(T0)).toBe(true);
  });

  it('ignores junk in storage without blowing up', () => {
    localStorage.setItem('revizenai.feedbackPromptAt', 'not-a-number');
    // Unreadable is the same as never seen: seed and stay quiet.
    expect(feedbackPromptDue(T0)).toBe(false);
    expect(feedbackPromptDue(T0 + PROMPT_INTERVAL_MS)).toBe(true);
  });
});
