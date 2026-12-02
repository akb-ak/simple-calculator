#!/usr/bin/env python3
"""
build_curriculum_from_decks.py — derive curriculum.json from the decks
themselves (Trello #251).

generate_curriculum.py used to write both flashcard_decks.json AND
curriculum.json (the unit/topic structure /curricula needs, which C7's
coverage view depends on) in one AI pass. The deck-writing routine that
replaced it (docs/ROUTINE.md §4, deck_queue.py) only ever produces decks —
nothing has written curriculum.json for a spec-based subject since, and
there was no plan for where that metadata would come from under the new
pipeline.

It doesn't need a plan of its own: every deck already carries its subject,
level, unit and topic, in the order the routine wrote them (which follows
the spec's own order — see docs/ROUTINE.md §4). This just groups that
back into the shape upload_spec_curriculum.py's upload_curriculum() already
expects, so producing curriculum.json becomes a free side effect of decks
existing at all, with nothing new to keep in sync.

A deck that failed qa_decks.py (C2) or was flagged by fact_check_decks.py
(C3) still names a real spec topic — held-back CONTENT doesn't mean the
topic isn't part of the spec — so those decks contribute their topic here
regardless; only upload_spec_curriculum.py gates on them for the cards
themselves.

The exception is a deck held back as administrative (qa_decks.is_admin_deck):
"Assessment Conditions and Authenticity" is not a topic a student revises, it
is the exam rules, so it must not appear in their topic list either. Including
it would put an empty topic on the revise page with no cards behind it, which
is the same dead end in reverse as cards with no topic.

Reads:  spec_output/flashcard_decks.json
Writes: spec_output/curriculum.json (merges: a subject/level already in the
        file from another source, e.g. Bitesize, is left alone unless
        --replace is passed)

Usage:
  python3 build_curriculum_from_decks.py
  python3 build_curriculum_from_decks.py --subject "software systems development"
  python3 build_curriculum_from_decks.py --replace   # overwrite existing entries for
                                                       # any subject/level this touches
"""

import argparse
import json
import sys
from pathlib import Path

from qa_decks import coverage, is_admin_deck, is_language_subject, spec_statements
from qa_curriculum import spec_text_for


def build_entries(decks: list[dict], subject_filter: str = '') -> list[dict]:
    """[{subject, level, units: [{name, topics: [str, ...]}]}, ...], one entry
    per (subject, level), units/topics in first-seen order."""
    by_key: dict[tuple, dict] = {}
    for deck in decks:
        subject = deck.get('subject')
        level = deck.get('level')
        # deck_queue.py's merge() sets a missing unit to '' rather than
        # omitting it (d.setdefault('unit', '')) — a supported deck shape,
        # not an error, so it must not be treated the same as a genuinely
        # missing subject/level/topic below.
        unit = deck.get('unit') or ''
        topic = deck.get('topic')
        if not (subject and level and topic):
            continue
        if is_admin_deck(deck):   # exam rules, not a topic anyone revises
            continue
        if subject_filter and subject_filter.lower() not in subject.lower():
            continue

        key = (subject, level)
        entry = by_key.setdefault(key, {'subject': subject, 'level': level, 'units': []})
        units_by_name = {u['name']: u for u in entry['units']}
        if unit not in units_by_name:
            units_by_name[unit] = {'name': unit, 'topics': []}
            entry['units'].append(units_by_name[unit])
        if topic not in units_by_name[unit]['topics']:
            units_by_name[unit]['topics'].append(topic)

    return list(by_key.values())


def attach_coverage(entries: list[dict], decks: list[dict], spec_root: Path) -> None:
    """Add specCoverage (0-1) to each entry in place, from the same passing
    cards and spec statements qa_decks_report.md scores a subject on (plan
    C7) — reads the same qa flags qa_decks.py already wrote onto `decks`, so
    this only makes sense run after step 5 of docs/ROUTINE.md §4, not before.
    Left off an entry entirely when there's no spec text to score against."""
    cards_by_key: dict[tuple, list[list]] = {}
    for d in decks:
        if d.get('qa') == 'pass':
            cards_by_key.setdefault((d.get('subject'), d.get('level')), []).append(d.get('cards') or [])

    for e in entries:
        key = (e['subject'], e['level'])
        # Modern languages are left unscored for the same reason qa_decks.py
        # reports them as n/a: the spec is in English and a correct card is in
        # the target language, so the score measures translation overlap. It
        # also reaches students — this value is what the subject page's "you
        # have cards for X% of the CCEA spec" line reads — so a rewritten
        # Spanish deck set would advertise itself as 12% covered.
        if is_language_subject(e['subject']):
            e.pop('specCoverage', None)
            continue
        spec_text = spec_text_for(spec_root, e['level'], e['subject'])
        if not spec_text:
            continue
        cov = coverage(spec_statements(spec_text), cards_by_key.get(key, []))
        if cov is not None:
            e['specCoverage'] = round(cov, 2)


def merge(existing: list[dict], new_entries: list[dict], replace: bool) -> list[dict]:
    """Merge new_entries into existing, keyed on (subject, level). `replace`
    overwrites an existing entry for a key this run touched; otherwise an
    existing entry (e.g. from a Bitesize import) is left untouched."""
    by_key = {(e.get('subject'), e.get('level')): e for e in existing}
    for entry in new_entries:
        key = (entry['subject'], entry['level'])
        if key in by_key and not replace:
            continue
        by_key[key] = entry
    return list(by_key.values())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--decks', default='spec_output/flashcard_decks.json')
    ap.add_argument('--out', default='spec_output/curriculum.json')
    ap.add_argument('--subject', default='')
    ap.add_argument('--replace', action='store_true',
                    help="overwrite an existing entry for a subject/level this run touched "
                         "(default: leave it alone, e.g. a prior Bitesize-sourced entry)")
    args = ap.parse_args()

    decks_file = Path(args.decks)
    if not decks_file.exists():
        sys.exit(f'ERROR: {decks_file} not found. Run the deck-writer routine (docs/ROUTINE.md §4) first.')
    decks = json.loads(decks_file.read_text(encoding='utf-8'))

    new_entries = build_entries(decks, args.subject)
    if not new_entries:
        print('No decks matched — nothing to build.')
        return
    attach_coverage(new_entries, decks, decks_file.parent)

    out_file = Path(args.out)
    existing = json.loads(out_file.read_text(encoding='utf-8')) if out_file.exists() else []
    merged = merge(existing, new_entries, args.replace)

    out_file.write_text(json.dumps(merged, indent=2, ensure_ascii=False), encoding='utf-8')

    for e in new_entries:
        n_topics = sum(len(u['topics']) for u in e['units'])
        cov = f", {e['specCoverage']:.0%} spec coverage" if 'specCoverage' in e else ''
        print(f"{e['level']} {e['subject']}: {len(e['units'])} unit(s), {n_topics} topic(s){cov}")
    print(f'\n{out_file} written ({len(merged)} subject/level entries total). '
          f'Run upload_spec_curriculum.py to push it to /curricula.')


if __name__ == '__main__':
    main()
