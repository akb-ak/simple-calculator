import { describe, it, expect } from 'vitest';
import {
  normalise, acceptedAnswers, editDistance, gradeAnswer, writePromptFor, isTypeable,
  answerTerm,
} from '../answerCheck.js';

describe('normalise', () => {
  it('ignores case, punctuation and articles', () => {
    expect(normalise('The Nucleus.')).toBe(normalise('nucleus'));
    expect(normalise('  photo-synthesis!  ')).toBe('photo synthesis');
  });

  it('ignores accents so an MFL answer is not failed on a missing acute', () => {
    expect(normalise('café')).toBe(normalise('cafe'));
  });

  it('does not empty out an answer that is entirely filler', () => {
    expect(normalise('the')).toBe('the');
  });
});

describe('acceptedAnswers', () => {
  it('splits alternatives on slash, semicolon and "or"', () => {
    expect(acceptedAnswers('mitochondrion / mitochondria')).toContain('mitochondrion');
    expect(acceptedAnswers('mitochondrion / mitochondria')).toContain('mitochondria');
    expect(acceptedAnswers('kidney or renal')).toContain('renal');
  });

  it('accepts an answer with or without a bracketed aside', () => {
    const a = acceptedAnswers('(the) nucleus');
    expect(a.some((x) => normalise(x) === 'nucleus')).toBe(true);
  });
});

describe('editDistance', () => {
  it('is zero for identical strings and counts single edits', () => {
    expect(editDistance('nucleus', 'nucleus')).toBe(0);
    expect(editDistance('nucleus', 'nucleous')).toBe(1);
  });

  it('bails out past the cap rather than scoring the whole matrix', () => {
    expect(editDistance('cat', 'entirely different', 2)).toBeGreaterThan(2);
  });
});

describe('gradeAnswer', () => {
  it('marks an exact answer correct regardless of case and articles', () => {
    expect(gradeAnswer('the nucleus', 'Nucleus')).toBe('correct');
  });

  it('accepts any listed alternative', () => {
    expect(gradeAnswer('mitochondria', 'mitochondrion / mitochondria')).toBe('correct');
  });

  it('treats a typo as almost, not wrong', () => {
    expect(gradeAnswer('mitochodria', 'mitochondria')).toBe('almost');
  });

  it('does not hand out typo slack on very short answers', () => {
    // "cell" vs "bell" is one edit, but on a 4-letter answer that is a
    // different word, not a slip.
    expect(gradeAnswer('bell', 'cell')).toBe('wrong');
  });

  it('shrugs off filler words entirely', () => {
    expect(gradeAnswer('it is the mitochondria', 'mitochondria')).toBe('correct');
  });

  it('flags a right-idea answer buried in extra words as almost', () => {
    expect(gradeAnswer('mitochondria, powerhouse of cells', 'mitochondria')).toBe('almost');
  });

  it('marks blank and unrelated answers wrong', () => {
    expect(gradeAnswer('', 'nucleus')).toBe('wrong');
    expect(gradeAnswer('ribosome', 'nucleus')).toBe('wrong');
  });
});

describe('writePromptFor', () => {
  it('asks front to back when the back is short', () => {
    expect(writePromptFor({ front: 'Powerhouse of the cell?', back: 'Mitochondria' }))
      .toEqual({ prompt: 'Powerhouse of the cell?', answer: 'Mitochondria', flipped: false });
  });

  it('flips a long definition so the short term is what gets typed', () => {
    const card = { front: 'Osmosis', back: 'x'.repeat(200) };
    const p = writePromptFor(card);
    expect(p.flipped).toBe(true);
    expect(p.answer).toBe('Osmosis');
  });

  it('drops cards with two long sides rather than asking the impossible', () => {
    expect(writePromptFor({ front: 'y'.repeat(120), back: 'x'.repeat(200) })).toBe(null);
  });

  it('rejects empty sides', () => {
    expect(isTypeable('')).toBe(false);
    expect(writePromptFor({ front: 'Osmosis', back: '' })).toBe(null);
  });
});

describe('answerTerm', () => {
  it('strips the definitional stems where the rest really is the answer', () => {
    expect(answerTerm('What is opportunity cost?')).toBe('opportunity cost');
    expect(answerTerm('What are isotopes')).toBe('isotopes');
    expect(answerTerm("What's inflation?")).toBe('inflation');
    expect(answerTerm('What does GDP mean?')).toBe('GDP');
    expect(answerTerm('Define elasticity.')).toBe('elasticity.');
    expect(answerTerm('Name the term marginal cost')).toBe('marginal cost');
  });

  it('leaves a plain term, and an essay stem, alone', () => {
    expect(answerTerm('Opportunity cost')).toBe('Opportunity cost');
    // The answer here is a paragraph, so there is no term to promote — pulling
    // the stem off would promise a match the grader could never make.
    expect(answerTerm('Explain why demand curves slope downwards'))
      .toBe('Explain why demand curves slope downwards');
    expect(answerTerm('Describe the process of osmosis'))
      .toBe('Describe the process of osmosis');
  });

  it('keeps a stem with nothing behind it rather than returning nothing', () => {
    expect(answerTerm('What is?')).toBe('What is?');
  });
});

// The card that prompted this: a definition on the back, a question on the
// front, so Write mode flips it and the *question* became the expected answer.
// A student who typed the term — with a typo — was told "Not quite" and shown
// "Answer: What is opportunity cost?" (Trello #187).
describe('flipped question cards', () => {
  const card = {
    front: 'What is opportunity cost?',
    back: 'The value of the next best alternative that is forgone when a choice is made.',
  };

  it('asks for the term, not the question', () => {
    const p = writePromptFor(card);
    expect(p.flipped).toBe(true);
    expect(p.prompt).toBe(card.back);
    expect(p.answer).toBe('opportunity cost');
  });

  it('marks the term correct', () => {
    expect(gradeAnswer('opportunity cost', writePromptFor(card).answer)).toBe('correct');
  });

  it('offers a typo as almost rather than failing it outright', () => {
    expect(gradeAnswer('opporitunity cost', writePromptFor(card).answer)).toBe('almost');
  });
});
