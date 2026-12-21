#!/usr/bin/env python3
"""
deck_queue.py — the work queue for the deck-writing routine.

The library is generated a subject at a time (docs/ROUTINE.md, routine 4). The
routine itself writes the cards, reading each subject's spec text; this script
is the bookkeeping around that: which subject is next, and merging what it
wrote into spec_output/flashcard_decks.json without losing or duplicating
anything.

  python3 deck_queue.py status                 # coverage so far
  python3 deck_queue.py next                   # the subject to do next
  python3 deck_queue.py next --level GCSE      # …restricted to one level
  python3 deck_queue.py add new_decks.json     # merge a run's output
  python3 deck_queue.py verify                 # sanity check before committing

A decks file is a list of:
  {"subject": "Biology", "level": "A-level", "unit": "Unit AS 1: …",
   "topic": "Enzymes", "cards": [{"front": "…", "back": "…"}, …]}

Merging replaces any deck with the same subject+level+unit+topic, so a subject
can be redone without piling up duplicates, and leaves every other deck alone.
"""

import argparse
import json
import re
import sys
from pathlib import Path

from qa_decks import coverage as deck_coverage, is_language_subject, split_spec_statements

HERE = Path(__file__).parent
DECKS = HERE / 'spec_output' / 'flashcard_decks.json'
RAW = HERE / 'spec_output' / 'raw'

LEVEL_DIRS = {'gcse': 'GCSE', 'aleve': 'A-level'}


def spec_subjects() -> list:
    """Every subject with spec text on disk: [{level, subject, path, chars}]."""
    out = []
    for d in sorted(RAW.glob('*/spec_text.txt')):
        folder = d.parent.name
        prefix, _, rest = folder.partition('_')
        level = LEVEL_DIRS.get(prefix)
        if not level:
            continue
        out.append({
            'level': level,
            'subject': rest.replace('_', ' ').strip().title(),
            'folder': folder,
            'path': str(d.relative_to(HERE)),
            'chars': d.stat().st_size,
        })
    return out


def load_decks() -> list:
    if not DECKS.exists():
        return []
    return json.loads(DECKS.read_text(encoding='utf-8'))


def deck_key(d: dict) -> tuple:
    norm = lambda s: re.sub(r'\s+', ' ', str(s or '')).strip().lower()  # noqa: E731
    return (norm(d.get('subject')), norm(d.get('level')), norm(d.get('unit')), norm(d.get('topic')))


def coverage(decks: list) -> dict:
    """{(level, subject): {'decks': n, 'cards': n}} for what's generated."""
    out = {}
    for d in decks:
        k = (str(d.get('level')), str(d.get('subject')))
        e = out.setdefault(k, {'decks': 0, 'cards': 0})
        e['decks'] += 1
        e['cards'] += len(d.get('cards') or [])
    return out


LEVEL_PREFIXES = ('gcse', 'alevel', 'alevels')


def matches(spec_subject: str, deck_subject: str) -> bool:
    n = lambda s: re.sub(r'[^a-z0-9]', '', str(s).lower())  # noqa: E731
    a, b = n(spec_subject), n(deck_subject)
    # A deck written with its level folded into the subject string (e.g.
    # "GCSE French" instead of "French") must still match the bare spec
    # subject, or deck_queue can't see it: it has happened twice
    # (58de767, 498317d both produced a "GCSE French" deck, invisible to
    # status/next/verify, duplicating generation effort both times).
    for prefix in LEVEL_PREFIXES:
        if b.startswith(prefix) and b != prefix:
            b = b[len(prefix):]
            break
    return a == b


def coverage_pct(s: dict, all_decks: list) -> float | None:
    """This subject's spec coverage right now (0-1) — the exact figure
    qa_decks_report.md shows: coverage() over the spec's content statements
    and this subject's passing decks' cards. Computed live rather than read
    from spec_output/curriculum.json, which is a separately-maintained cache
    (build_curriculum_from_decks.py, ROUTINE.md §4 step 7) that has been seen
    out of sync with the live report — e.g. 0%/30% there against the report's
    47%/52% for GCSE/A-level Moving Image Arts on 21 December, the same run
    that raised this card. None only for a language subject (qa_decks.py's
    LANGUAGE_SUBJECTS: the score there measures translation, not content) or
    a subject whose spec has no content statements to score at all."""
    if is_language_subject(s['subject']):
        return None
    passed = [d for d in all_decks if d.get('qa') == 'pass'
              and d.get('level') == s['level'] and matches(s['subject'], d.get('subject'))]
    spec_text = (HERE / s['path']).read_text(encoding='utf-8')
    content, _tasks = split_spec_statements(spec_text)
    return deck_coverage(content, [d['cards'] for d in passed])


def pick_next(level: str = '', subject: str = '') -> dict | None:
    """The next subject to write decks for: the one with the lowest spec
    coverage first, so the worst-covered subject gets attention next even
    when it already has more raw cards than a thinner-looking one (Trello
    #519 — sorting by raw card count instead sent subjects that merely cover
    a smaller spec, or are already comfortably covered, ahead of subjects
    with a real, measured gap)."""
    all_decks = load_decks()
    done = coverage(all_decks)
    todo = []
    for s in spec_subjects():
        if level and s['level'] != level:
            continue
        if subject and subject.lower() not in s['subject'].lower():
            continue
        cards = sum(v['cards'] for (lvl, subj), v in done.items()
                    if lvl == s['level'] and matches(s['subject'], subj))
        decks = sum(v['decks'] for (lvl, subj), v in done.items()
                    if lvl == s['level'] and matches(s['subject'], subj))
        cov = coverage_pct(s, all_decks)
        if cov is None:
            # A language subject, or a spec with no content statements: there
            # is no honest number to rank it by, so don't fake one. Treat it
            # as fully covered so it falls back behind every subject we can
            # actually measure, rather than starving them on a score that was
            # never meant to mean "done". --subject/--force still reaches it
            # directly.
            cov = 1.0
        todo.append({**s, 'decks': decks, 'cards': cards, 'coverage': cov})
    if not todo:
        return None
    todo.sort(key=lambda s: (s['coverage'], s['cards'], s['decks'], s['subject']))
    return todo[0]


def strip_level_prefix(subject: str, level: str) -> str:
    """"GCSE French" + level "GCSE" -> "French". A deck written with its level
    folded into the subject string used to go in under a second, orphan
    subject key invisible to matches() (the "GCSE French" bug) — fixing it up
    here, at merge time, stops a new one like it from being written at all."""
    lvl = re.sub(r'\s+', ' ', str(level or '')).strip()
    subj = re.sub(r'\s+', ' ', str(subject or '')).strip()
    if lvl and subj.lower().startswith(lvl.lower() + ' ') and subj.lower() != lvl.lower():
        return subj[len(lvl) + 1:].strip()
    return subj


def merge(new_decks: list) -> dict:
    existing = load_decks()
    by_key = {deck_key(d): d for d in existing}
    added = replaced = skipped = 0
    for d in new_decks:
        if not (d.get('subject') and d.get('level') and d.get('topic') and d.get('cards')):
            skipped += 1
            continue
        d.setdefault('unit', '')
        d['subject'] = strip_level_prefix(d['subject'], d['level'])
        k = deck_key(d)
        if k in by_key:
            replaced += 1
        else:
            added += 1
        by_key[k] = d
    merged = list(by_key.values())
    DECKS.parent.mkdir(parents=True, exist_ok=True)
    DECKS.write_text(json.dumps(merged, indent=2, ensure_ascii=False), encoding='utf-8')
    return {'added': added, 'replaced': replaced, 'skipped': skipped, 'total': len(merged)}


def verify() -> int:
    """Fail if the working copy has fewer decks than the last commit for any
    subject/level HEAD already had cards for.

    `merge()` above can never do this on its own — it only adds and replaces
    keys, never drops one. The one way this check ever fires is something
    writing flashcard_decks.json directly instead of going through
    `deck_queue.py add` (this happened for real on 28 Sept: a run replaced
    the whole file with just its own subject's decks, silently dropping five
    already-shipped subjects — recovered by hand from the previous commit).
    Meant to run right before a commit.

    The comparison itself lives in check_deck_loss.py, which CI also runs
    against the last commit — the backstop for a run that commits without
    calling this. One implementation, two moments: here before the commit,
    there after the push.
    """
    import subprocess
    return subprocess.run(
        [sys.executable, str(HERE / 'check_deck_loss.py'), '--base', 'HEAD'],
        cwd=HERE.parent,
    ).returncode


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest='cmd', required=True)
    sub.add_parser('status')
    p_next = sub.add_parser('next')
    p_next.add_argument('--level', default='', choices=['', 'GCSE', 'A-level'])
    p_next.add_argument('--subject', default='')
    p_next.add_argument('--force', action='store_true',
                        help='allow a subject that already has decks')
    p_add = sub.add_parser('add')
    p_add.add_argument('file')
    sub.add_parser('verify')
    args = ap.parse_args()

    if args.cmd == 'status':
        done = coverage(load_decks())
        subjects = spec_subjects()
        # Windows terminals default to cp1252, which can't encode the tick
        # printed below: asking for the status crashed there instead of
        # showing it.
        if hasattr(sys.stdout, 'reconfigure'):
            sys.stdout.reconfigure(encoding='utf-8', errors='replace')
        print(f'{len(subjects)} subjects with spec text, {len(load_decks())} decks generated\n')
        for s in sorted(subjects, key=lambda x: (x['level'], x['subject'])):
            c = sum(v['cards'] for (lvl, subj), v in done.items()
                    if lvl == s['level'] and matches(s['subject'], subj))
            d = sum(v['decks'] for (lvl, subj), v in done.items()
                    if lvl == s['level'] and matches(s['subject'], subj))
            print(f"  {'✓' if c else ' '} {s['level']:8} {s['subject']:48} {d:3} decks {c:5} cards")
        return

    if args.cmd == 'next':
        nxt = pick_next(args.level, args.subject)
        if not nxt:
            print('Nothing left: every subject with spec text has decks.')
            sys.exit(1)
        # Refuse a subject that already has decks unless a person insists.
        # The deck-writing routine wasted three of its first four runs
        # rewriting subjects it had already done — its earlier work was sitting
        # in unmerged pull requests, invisible to the decks on main, so this
        # kept handing back the same subject. That is fixed (it commits to main
        # now), but the routine shouldn't be the only thing standing between a
        # confused queue and a second, rival set of cards for the same topics.
        if nxt['decks'] and not args.force:
            print(f"Refusing: {nxt['level']} {nxt['subject']} already has "
                  f"{nxt['decks']} decks / {nxt['cards']} cards.\n"
                  "Writing it again would add a second set of cards for topics "
                  "that already have one.\n"
                  "Check `deck_queue.py status`. To redo it deliberately (the "
                  "merge replaces a topic rather than duplicating it), pass "
                  "--force.", file=sys.stderr)
            sys.exit(2)
        print(json.dumps(nxt, indent=2))
        return

    if args.cmd == 'add':
        data = json.loads(Path(args.file).read_text(encoding='utf-8'))
        if not isinstance(data, list):
            sys.exit('Expected a JSON list of decks.')
        print(json.dumps(merge(data), indent=2))
        return

    if args.cmd == 'verify':
        sys.exit(verify())


if __name__ == '__main__':
    main()
