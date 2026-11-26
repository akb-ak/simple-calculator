#!/usr/bin/env python3
"""
notebooklm_decks.py — write flashcard decks with NotebookLM, from the spec.

A second generator alongside the Claude deck-writing routine (docs/ROUTINE.md
§4). It feeds a subject's CCEA specification into a NotebookLM notebook and
takes the flashcards back out, mapped onto the spec's own topics so they land
in the library the same shape as everything else.

WHOSE ACCOUNT. One account: the owner's, authenticated once on this machine
with `notebooklm login`. Students never authenticate to anything and no student
credential exists anywhere — NotebookLM has no public API and no OAuth, so the
only way to act as a user is to hold their live Google session cookies, which
is not a thing to do to a fifteen-year-old's account. Cards reach students the
ordinary way: merged into the library and published from the Pi.

UNOFFICIAL. notebooklm-py drives undocumented Google endpoints and says itself
it's for prototypes rather than production. Treat a run that fails as normal
and don't build anything that has to work on a schedule around it.

This script never writes flashcard_decks.json. It writes a scratch file for
`deck_queue.py add`, which merges one subject without touching the others.

Setup (once):
  pip install notebooklm-py
  notebooklm login                 # opens a browser; sign in as the owner
  notebooklm auth check --test

Usage:
  python3 notebooklm_decks.py --subject "Economics" --level A-level
  python3 notebooklm_decks.py --subject "Economics" --level A-level --dry-run
  python3 notebooklm_decks.py --subject "Economics" --level A-level \\
      --from-json raw_cards.json          # re-map a download, no network
  python3 notebooklm_decks.py --subject "Physics" --level GCSE \\
      --topics-file topics.txt            # one topic per line, for a subject
                                          # the library has no curriculum for
"""

import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from generate_curriculum import best_match
from qa_curriculum import norm

HERE = Path(__file__).parent
SPEC_ROOT = HERE / 'spec_output' / 'raw'
CURRICULUM = HERE / 'spec_output' / 'curriculum.json'

# A card has to land on a topic to be any use: an unplaced card has nothing to
# hang off in the app. Below this similarity we'd be guessing, so it goes to
# the unplaced pile and gets reported rather than filed somewhere wrong.
TOPIC_MATCH_THRESHOLD = 0.35
MIN_CARDS_PER_DECK = 8          # matches qa_decks.MIN_CARDS

# The shapes a flashcard can arrive in. notebooklm-py returns Google's own
# JSON, which has changed wording before and isn't ours to depend on.
FRONT_KEYS = ('front', 'question', 'term', 'prompt', 'q')
BACK_KEYS = ('back', 'answer', 'definition', 'response', 'a')


def _first(d: dict, keys) -> str:
    for k in keys:
        v = d.get(k)
        if isinstance(v, str) and v.strip():
            return v.strip()
    return ''


def normalise_cards(raw) -> list[dict]:
    """Flatten whatever the download gave us into [{front, back}].

    Accepts a bare list, or an object with the list under any of the obvious
    keys, and card dicts using any of the common front/back spellings. Anything
    missing a side is dropped here rather than failing the QA gate later.
    """
    items = raw
    if isinstance(raw, dict):
        for key in ('flashcards', 'cards', 'items', 'data'):
            if isinstance(raw.get(key), list):
                items = raw[key]
                break
        else:
            items = []
    if not isinstance(items, list):
        return []

    out = []
    for item in items:
        if not isinstance(item, dict):
            continue
        front, back = _first(item, FRONT_KEYS), _first(item, BACK_KEYS)
        if front and back:
            out.append({'front': front, 'back': back})
    return out


def subject_topics(subject: str, level: str, topics_file: Path | None = None) -> list[str]:
    """The topics to file cards under: an explicit list, else the published
    curriculum for this subject. No guessing — a subject with neither is
    refused, because inventing a topic structure is how the library ended up
    with units nobody could reach."""
    if topics_file:
        lines = [ln.strip() for ln in topics_file.read_text(encoding='utf-8').splitlines()]
        return [ln for ln in lines if ln and not ln.startswith('#')]

    if not CURRICULUM.exists():
        return []
    for entry in json.loads(CURRICULUM.read_text(encoding='utf-8')):
        if entry.get('level') == level and norm(entry.get('subject', '')) == norm(subject):
            return [t for u in entry.get('units', []) for t in u.get('topics', [])]
    return []


def unit_index(subject: str, level: str) -> dict:
    """topic -> unit, so a mapped card keeps the unit its topic belongs to."""
    if not CURRICULUM.exists():
        return {}
    for entry in json.loads(CURRICULUM.read_text(encoding='utf-8')):
        if entry.get('level') == level and norm(entry.get('subject', '')) == norm(subject):
            return {t: u.get('name', '') for u in entry.get('units', []) for t in u.get('topics', [])}
    return {}


def assign_topics(cards: list[dict], topics: list[str]) -> tuple[dict, list[dict]]:
    """Group cards by their best-matching topic.

    Matching is on the question text against the topic name, with the same
    helper the curriculum generator uses. Returns ({topic: [cards]}, unplaced).
    """
    placed: dict[str, list[dict]] = {}
    unplaced: list[dict] = []
    for card in cards:
        topic = best_match(card['front'], topics, threshold=TOPIC_MATCH_THRESHOLD) if topics else None
        if topic:
            placed.setdefault(topic, []).append(card)
        else:
            unplaced.append(card)
    return placed, unplaced


def to_decks(subject: str, level: str, placed: dict, units: dict) -> list[dict]:
    """Deck records in the shape deck_queue.py add expects.

    A topic that didn't gather enough cards is left out: qa_decks.py would fail
    it anyway, and a four-card deck in the library is worse than no deck,
    because the queue then treats the subject as covered.
    """
    decks = []
    for topic, cards in placed.items():
        if len(cards) < MIN_CARDS_PER_DECK:
            continue
        decks.append({
            'subject': subject,
            'level': level,
            'unit': units.get(topic) or 'General',
            'topic': topic,
            'cards': cards,
            'source': 'notebooklm',
        })
    return decks


# ── Driving the CLI ──────────────────────────────────────────────────────────
# Through the documented CLI rather than the Python API: the commands below are
# what the project documents, and a breaking change surfaces as a clear
# non-zero exit rather than an AttributeError halfway through a notebook.

def _cli(*args, cwd=None) -> str:
    proc = subprocess.run(['notebooklm', *args], capture_output=True, text=True, cwd=cwd)
    if proc.returncode != 0:
        raise RuntimeError(f"`notebooklm {' '.join(args)}` failed:\n{proc.stderr.strip() or proc.stdout.strip()}")
    return proc.stdout


def generate_with_notebooklm(spec_path: Path, title: str, out_json: Path) -> None:
    """Make a notebook from the spec text and download its flashcards."""
    if not shutil.which('notebooklm'):
        raise RuntimeError('notebooklm CLI not found. pip install notebooklm-py, '
                           'then `notebooklm login` as the owner account.')
    created = _cli('create', title)
    match = re.search(r'[0-9a-f-]{16,}', created)
    if not match:
        raise RuntimeError(f'Could not read a notebook id from: {created.strip()[:200]}')
    notebook_id = match.group(0)

    _cli('use', notebook_id)
    _cli('source', 'add', str(spec_path))
    _cli('generate', 'flashcards', '--quantity', 'more')
    _cli('download', 'flashcards', '--format', 'json', str(out_json))


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('--subject', required=True)
    ap.add_argument('--level', required=True, choices=['GCSE', 'A-level'])
    ap.add_argument('--topics-file', type=Path, help='one topic per line, for a subject with no curriculum yet')
    ap.add_argument('--from-json', type=Path, help='map an existing download instead of calling NotebookLM')
    ap.add_argument('--out', type=Path, help='scratch file to write (default: spec_output/notebooklm_<subject>.json)')
    ap.add_argument('--dry-run', action='store_true', help='report what would be written, write nothing')
    args = ap.parse_args()

    topics = subject_topics(args.subject, args.level, args.topics_file)
    if not topics:
        sys.exit(f'No topics known for {args.level} {args.subject}. Either the deck-writing '
                 'routine has not covered it yet (so curriculum.json has no entry), or pass '
                 '--topics-file with one topic per line. Cards with nowhere to go are not worth '
                 'generating.')

    folder = ('gcse_' if args.level == 'GCSE' else 'aleve_') + re.sub(r'[^a-z0-9]+', '_', args.subject.lower()).strip('_')
    spec_path = SPEC_ROOT / folder / 'spec_text.txt'
    if not args.from_json and not spec_path.exists():
        sys.exit(f'No spec text at {spec_path}. NotebookLM needs the specification as its source.')

    if args.from_json:
        raw = json.loads(args.from_json.read_text(encoding='utf-8'))
    else:
        tmp = Path(tempfile.mkdtemp()) / 'cards.json'
        print(f'Generating with NotebookLM from {spec_path.name} (this takes a few minutes)...')
        generate_with_notebooklm(spec_path, f'RevizeNAI · {args.level} {args.subject}', tmp)
        raw = json.loads(tmp.read_text(encoding='utf-8'))

    cards = normalise_cards(raw)
    placed, unplaced = assign_topics(cards, topics)
    decks = to_decks(args.subject, args.level, placed, unit_index(args.subject, args.level))

    thin = sorted(t for t, cs in placed.items() if len(cs) < MIN_CARDS_PER_DECK)
    print(f'\n{len(cards)} cards -> {len(decks)} decks across {len(topics)} known topics')
    for d in decks:
        print(f'  {d["unit"]} · {d["topic"]}: {len(d["cards"])} cards')
    if thin:
        print(f'\nToo thin to ship ({MIN_CARDS_PER_DECK} card minimum), left out: {", ".join(thin)}')
    if unplaced:
        print(f'{len(unplaced)} card(s) matched no topic and were dropped.')
    if not decks:
        sys.exit('\nNothing publishable. Nothing written.')

    out = args.out or (HERE / 'spec_output' / f'notebooklm_{folder}.json')
    if args.dry_run:
        print(f'\n(dry run — would write {out})')
        return
    out.write_text(json.dumps(decks, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'\nWrote {out}\n\nNext:\n  python3 deck_queue.py add {out}\n'
          f'  python3 qa_decks.py --subject "{args.subject}"\n'
          f'  python3 build_curriculum_from_decks.py --subject "{args.subject}"')


if __name__ == '__main__':
    main()
