/**
 * Which flashcards belong to a subject / topic.
 *
 * Lives in lib rather than in FlashcardStudy so the pure planners (smartMix)
 * can pick the exact cards a step will study WITHOUT importing a MUI component
 * tree. The rule itself is unchanged — see cardsForTopic for the widening
 * ladder that stops "study this topic" turning into "study everything".
 */
import { cleanTopicLabel, parentUnit, unitMatches } from './units.js';
import { stageAllows } from './stage.js';
import { sortForStudy } from './cardSchedule.js';

const norm = (v) => String(v || '').trim().toLowerCase();

/** Foundation students never see Higher-only cards, and vice versa. */
const tierApplies = (card, subject) =>
  !card.tier || !subject?.tier || card.tier === subject.tier;

/**
 * Every gate a card has to pass to reach a student: their tier, and the year of
 * the course they're actually on. This is the single choke point for cards —
 * SubjectHub, TopicHub and the smart-mix planner all come through here — so a
 * first-year A-level student stops getting A2 cards everywhere at once.
 */
export const cardApplies = (card, subject) =>
  tierApplies(card, subject) && stageAllows(card.unit || card.topic, subject);

/**
 * A flashcard belongs to a topic when its subject matches and its topic/unit
 * label matches the topic name (case-insensitive). This is how manually-made and
 * spec-generated cards automatically surface in the right revision hub. Topics
 * seeded from library decks keep the full "Unit A2 1: <Unit> - <topic>" string
 * while their cards often store only the topic half, so compare the cleaned
 * labels as well as the raw ones.
 */
const matchesTopic = (card, topicName) => {
  const wanted = new Set([norm(topicName), norm(cleanTopicLabel(topicName))].filter(Boolean));
  return [card.topic, card.unit].some((v) => {
    const s = norm(v);
    return !!s && (wanted.has(s) || wanted.has(norm(cleanTopicLabel(v))));
  });
};

/** Canonical unit tag ("AS 1", "Unit 3", …) from whichever card label carries one. */
const cardUnitTag = (card) =>
  parentUnit(card.unit) || parentUnit(card.topic) || parentUnit(card.topicNo);

/** Every card in a subject that this student's tier can see. */
export function cardsForSubject(flashcards, subject) {
  if (!subject) return [];
  return flashcards.filter((c) => c.subjectId === subject.id && cardApplies(c, subject));
}

/**
 * Cards to study for one topic, with the scope actually used.
 *
 * Prefer cards labelled with this exact topic. When none match, narrow to the
 * topic's own unit BEFORE widening to the whole subject: library decks label
 * their cards by unit rather than by topic, so going straight from "no exact
 * match" to "every card in the subject" turned "study this topic" into
 * "study everything", across units the student never asked for.
 *
 * Returns { cards, scope: 'topic' | 'unit' | 'subject', scopeLabel }.
 */
export function cardsForTopic(flashcards, topic, subject) {
  if (!topic) return { cards: [], scope: 'topic' };
  const subjectCards = flashcards
    .filter((c) => c.subjectId === topic.subjectId)
    .filter((c) => cardApplies(c, subject));

  const matched = subjectCards.filter((c) => matchesTopic(c, topic.name));
  if (matched.length) return { cards: matched, scope: 'topic' };

  const unitTag = topic.unit || parentUnit(topic.name);
  if (unitTag) {
    const sameUnit = subjectCards.filter((c) => {
      const tag = cardUnitTag(c);
      return tag ? tag === unitTag : unitMatches(unitTag, String(c.unit || ''));
    });
    if (sameUnit.length) return { cards: sameUnit, scope: 'unit', scopeLabel: unitTag };
  }

  return subjectCards.length
    ? { cards: subjectCards, scope: 'subject', scopeLabel: subject?.name }
    : { cards: [], scope: 'topic' };
}

/**
 * Order a deck for study: due work first, most overdue leading, then cards
 * never seen, then whatever is closest to being forgotten (plan S1).
 *
 * It used to be "lowest Leitner box first", which had no sense of time: a card
 * answered correctly a minute ago could come straight back, and one due three
 * weeks ago could sit behind it. Same rule the flashcard runner uses, hoisted
 * so a planner can pre-pick the N cards a step will actually contain.
 */
export function weakestFirst(cards, now = Date.now()) {
  return sortForStudy(cards, now);
}
