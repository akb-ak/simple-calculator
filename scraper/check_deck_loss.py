#!/usr/bin/env python3
"""
check_deck_loss.py — fail if a commit takes decks away from the library.

On 28 September 2026 a deck-writing run wrote flashcard_decks.json whole
instead of merging through `deck_queue.py add`. One commit took the library
from 122 decks to 51: A-level Biology, Software Systems Development and both
Art And Designs disappeared. Nothing noticed. The next run then rewrote
Agriculture because the wipe had made it look unwritten, and four days of
runs went past before anyone looked.

Nothing about that was detectable from the diff alone — a deck file that
shrinks looks exactly like a deck file that changed — so this compares the
file against its previous committed version and fails when any subject loses
decks, or disappears outright.

A deliberate removal is still possible: say so in the commit message with
`[deck-loss ok]`, or pass --allow.

Usage (CI runs the first form):
  python3 check_deck_loss.py
  python3 check_deck_loss.py --base origin/main
  python3 check_deck_loss.py --allow
"""

import argparse
import json
import subprocess
import sys
from collections import Counter
from pathlib import Path

HERE = Path(__file__).parent
PATH = 'scraper/spec_output/flashcard_decks.json'
OVERRIDE = '[deck-loss ok]'


def git(*args) -> str:
    out = subprocess.run(['git', *args], capture_output=True, text=True,
                         encoding='utf-8', cwd=HERE.parent)
    return out.stdout if out.returncode == 0 else ''


def tally(decks) -> Counter:
    c = Counter()
    for d in decks or []:
        if isinstance(d, dict) and d.get('subject') and d.get('level'):
            c[f"{d['level']} {d['subject']}"] += 1
    return c


def decks_at(ref: str):
    raw = git('show', f'{ref}:{PATH}')
    if not raw.strip():
        return None          # file didn't exist there: nothing to compare
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--base', default='', help='ref to compare against (default: the previous commit)')
    ap.add_argument('--allow', action='store_true', help='report losses but exit 0')
    args = ap.parse_args()

    current_file = HERE / 'spec_output' / 'flashcard_decks.json'
    if not current_file.exists():
        print('No flashcard_decks.json here, nothing to check.')
        return
    now = tally(json.loads(current_file.read_text(encoding='utf-8')))

    base = args.base or 'HEAD~1'
    before = decks_at(base)
    if before is None:
        print(f'No comparable deck file at {base}, nothing to check.')
        return
    was = tally(before)

    losses = []
    for subject, count in sorted(was.items()):
        after = now.get(subject, 0)
        if after < count:
            losses.append(f'  {subject}: {count} decks -> {after}'
                          + ('  (gone entirely)' if after == 0 else ''))

    total = f'{sum(was.values())} -> {sum(now.values())} decks'
    if not losses:
        print(f'No decks lost ({total}, {len(now)} subject-levels).')
        return

    # Every commit between base and HEAD, not just HEAD's own message: CI runs
    # this against a PR's merge commit, whose message is GitHub's own
    # auto-generated "Merge <sha> into <base>" — the override text written on
    # one of the PR's real commits would never be seen by a `git log -1`,
    # which is exactly how a deliberate removal (PR #15, the GCSE French
    # orphan-subject cleanup) still failed CI red.
    allowed = args.allow or OVERRIDE in git('log', f'{base}..HEAD', '--format=%B')
    head = 'Decks removed' if allowed else 'DECKS REMOVED'
    print(f'{head} compared with {base} ({total}):', file=sys.stderr)
    print('\n'.join(losses), file=sys.stderr)
    if allowed:
        print('\nAllowed (--allow, or the commit message says so).', file=sys.stderr)
        return
    print('\nA subject should never lose decks by accident. The usual cause is '
          'writing flashcard_decks.json directly instead of merging through '
          '`deck_queue.py add`, which replaces one topic and leaves the rest '
          'alone. If the removal is deliberate, put '
          f'"{OVERRIDE}" in the commit message.', file=sys.stderr)
    sys.exit(1)


if __name__ == '__main__':
    main()
