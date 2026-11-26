"""Tests for the NotebookLM deck mapping. No network: the generation step is
driven by the CLI and isn't exercised here, but everything that decides what
reaches a student is pure and is.

  cd scraper && python3 -m unittest test_notebooklm_decks -v
"""

import unittest

from notebooklm_decks import (
    MIN_CARDS_PER_DECK, assign_topics, normalise_cards, to_decks,
)

TOPICS = ['Osmosis and Water Potential', 'Enzyme Action', 'The Heart and Circulation']
UNITS = {t: 'Unit 1: Cells and Transport' for t in TOPICS}


def cards(n, front, back='An answer that is long enough to be a real one'):
    # Distinct answers as well as distinct questions: qa_decks drops cards that
    # repeat an answer, so a fixture that reuses one would fail the gate for a
    # reason that has nothing to do with what's being tested here.
    return [{'front': f'{front} ({i})', 'back': f'{back}, number {i}.'} for i in range(n)]


class NormaliseCards(unittest.TestCase):
    def test_accepts_the_shapes_a_download_arrives_in(self):
        self.assertEqual(
            normalise_cards([{'front': 'Q', 'back': 'A'}]),
            [{'front': 'Q', 'back': 'A'}])
        # Google's own wording, wrapped in an object.
        self.assertEqual(
            normalise_cards({'flashcards': [{'question': 'Q', 'answer': 'A'}]}),
            [{'front': 'Q', 'back': 'A'}])
        self.assertEqual(
            normalise_cards({'cards': [{'term': 'Osmosis', 'definition': 'Water moves.'}]}),
            [{'front': 'Osmosis', 'back': 'Water moves.'}])

    def test_drops_anything_missing_a_side(self):
        raw = [{'front': 'Q'}, {'back': 'A'}, {'front': '  ', 'back': 'A'},
               'not a card', {'front': 'Q2', 'back': 'A2'}]
        self.assertEqual(normalise_cards(raw), [{'front': 'Q2', 'back': 'A2'}])

    def test_copes_with_nonsense(self):
        for raw in (None, [], {}, {'unexpected': 1}, 'a string'):
            self.assertEqual(normalise_cards(raw), [])


class AssignTopics(unittest.TestCase):
    def test_files_a_card_under_the_topic_it_is_about(self):
        placed, unplaced = assign_topics(
            [{'front': 'Define osmosis and water potential', 'back': '...'}], TOPICS)
        self.assertEqual(list(placed), ['Osmosis and Water Potential'])
        self.assertEqual(unplaced, [])

    def test_drops_a_card_that_matches_nothing_rather_than_guessing(self):
        placed, unplaced = assign_topics(
            [{'front': 'What were the causes of the First World War?', 'back': '...'}], TOPICS)
        self.assertEqual(placed, {})
        self.assertEqual(len(unplaced), 1)

    def test_with_no_topics_everything_is_unplaced(self):
        placed, unplaced = assign_topics([{'front': 'Osmosis', 'back': '...'}], [])
        self.assertEqual(placed, {})
        self.assertEqual(len(unplaced), 1)


class ToDecks(unittest.TestCase):
    def test_builds_a_deck_per_topic_with_its_unit(self):
        placed = {TOPICS[0]: cards(MIN_CARDS_PER_DECK, 'Osmosis')}
        [deck] = to_decks('Biology', 'A-level', placed, UNITS)
        self.assertEqual(deck['subject'], 'Biology')
        self.assertEqual(deck['level'], 'A-level')
        self.assertEqual(deck['unit'], 'Unit 1: Cells and Transport')
        self.assertEqual(deck['topic'], TOPICS[0])
        self.assertEqual(deck['source'], 'notebooklm')
        self.assertEqual(len(deck['cards']), MIN_CARDS_PER_DECK)

    def test_leaves_out_a_topic_too_thin_to_ship(self):
        # A short deck would fail qa_decks anyway, and shipping it would make
        # the queue treat the subject as covered.
        placed = {TOPICS[0]: cards(MIN_CARDS_PER_DECK - 1, 'Osmosis'),
                  TOPICS[1]: cards(MIN_CARDS_PER_DECK, 'Enzyme')}
        self.assertEqual([d['topic'] for d in to_decks('Biology', 'A-level', placed, UNITS)],
                         [TOPICS[1]])

    def test_falls_back_to_General_when_the_topic_has_no_unit(self):
        placed = {TOPICS[0]: cards(MIN_CARDS_PER_DECK, 'Osmosis')}
        self.assertEqual(to_decks('Biology', 'A-level', placed, {})[0]['unit'], 'General')


class ShipsThroughTheQualityGate(unittest.TestCase):
    def test_a_generated_deck_passes_qa_decks(self):
        # The point of the mapping is that NotebookLM's output goes through the
        # same gate as everything else, rather than round the side of it.
        from qa_decks import check_deck
        placed = {TOPICS[0]: cards(12, 'Explain osmosis')}
        [deck] = to_decks('Biology', 'A-level', placed, UNITS)
        self.assertEqual(check_deck(dict(deck))['qa'], 'pass')

    def test_an_admin_topic_is_still_held_back(self):
        from qa_decks import check_deck
        placed = {'Assessment Objectives and Learning Outcomes': cards(12, 'What is AO1')}
        [deck] = to_decks('Biology', 'A-level', placed, {})
        self.assertEqual(check_deck(dict(deck))['qa'], 'fail')


if __name__ == '__main__':
    unittest.main()
