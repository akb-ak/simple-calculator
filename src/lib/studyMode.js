/**
 * Which study mode a planned session step should run (plan L1).
 *
 * Today's steps ran `flashcard`: flip the card over, decide for yourself
 * whether you knew it. That is the weakest thing the app can do with a minute
 * of a student's time. Recognising an answer you could not have produced is
 * the illusion of competence, and self-marking bakes it in — the student who
 * thinks "yeah, near enough" is the student who loses the mark in June.
 *
 * So a planned step now makes them produce or pick an answer:
 *
 *   write  — type it from memory. The strongest, and the default whenever
 *            enough of the deck has a short side worth typing.
 *   quiz   — four-option multiple choice, for decks of long definitions that
 *            can't sensibly be typed. Needs four cards to build distractors.
 *   flip   — the fallback for a deck too small or too wordy for either. Still
 *            better than nothing, and it's two or three cards.
 *
 * The mode picker students open themselves is untouched: choosing to flip
 * through a deck is a legitimate thing to want. This is only about what the
 * app picks when it's the one choosing.
 */
import { writePromptFor } from './answerCheck.js';

/** Quiz needs three wrong answers to offer alongside the right one. */
const MIN_FOR_QUIZ = 4;

export function sessionModeFor(cards = []) {
  if (cards.length < 2) return 'flashcard';

  // Every card, not most of them: the typed round quietly skips cards it can't
  // build a prompt for, and these cards were picked because they're due. A
  // deck of nine typeable cards and one essay answer goes to quiz, where all
  // ten get asked, rather than to write, where one silently doesn't.
  if (cards.every(writePromptFor)) return 'write';
  if (cards.length >= MIN_FOR_QUIZ) return 'quiz';
  return 'flashcard';
}
