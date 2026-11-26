#!/usr/bin/env python3
"""
fact_check_decks.py — second-pass fact-check gate for flashcard accuracy
(docs/REVISION_PLAN.md, C3).

qa_decks.py (C2) only checks structure: duplicates, empty sides, answer
length, broken maths. Nothing checks whether a card's answer is actually
TRUE. This sends each already-passing deck's cards, alongside the stretch
of the spec that covers its topic (generate_curriculum.py's spec_excerpt),
to a model and asks it to flag any card whose answer isn't supported by —
or contradicts — that excerpt. Flagged cards are reported, not silently
dropped: a model's flag can itself be wrong, and "a wrong card drilled 20
times is worse than no card" cuts both ways if a good card gets pulled by
mistake, so a human reviews spec_output/fact_check_report.md before this
gate is trusted the way qa_decks.py's is.

Costs one API call per deck (a deck's cards all go in one prompt, not one
call each) — budget accordingly: docs/REVISION_PLAN.md §8.2 puts the
free-tier shared quota at 50-1,000 requests/day, shared with every other
AI feature in the app.

Only decks that already passed qa_decks.py are checked, and a deck already
carrying a factCheck verdict is skipped on a re-run unless --recheck is
passed — so running this doesn't mean re-spending the whole quota on
content that hasn't changed.

Reads:   spec_output/flashcard_decks.json, spec_output/raw/<level>_<subject>/spec_text.txt
Writes:  flashcard_decks.json in place (adds "factCheck": "pass" | "flagged"
         | "skipped" and "factCheckIssues": [...] per checked deck) and
         spec_output/fact_check_report.md

upload_spec_curriculum.py holds back any deck marked "flagged" here, the
same as a failed qa_decks.py check (see upload_decks()'s --skip-qa there,
which also overrides this).

OpenRouter key: same lookup as generate_curriculum.py (env var or
pi-daemon/ai_config.json).

Usage:
  python3 fact_check_decks.py
  python3 fact_check_decks.py --subject biology --level GCSE
  python3 fact_check_decks.py --dry-run       # show what would be sent, no API calls
  python3 fact_check_decks.py --recheck       # re-check decks that already have a verdict
"""

import argparse
import json
import sys
import time
from pathlib import Path

from qa_curriculum import spec_text_for
from generate_curriculum import chat, load_api_key, spec_excerpt, extract_json

CALL_DELAY = 4  # seconds between calls — matches generate_curriculum.py's pacing


def build_prompt(topic: str, excerpt: str, cards: list[dict]) -> list[dict]:
    numbered = '\n'.join(f'{i}. Q: {c.get("front", "")}\n   A: {c.get("back", "")}'
                         for i, c in enumerate(cards))
    user = (
        f'Spec excerpt for the topic "{topic}":\n"""\n{excerpt}\n"""\n\n'
        f'Flashcards to check:\n{numbered}\n\n'
        'For each card, decide whether its answer is supported by the spec excerpt above, '
        'or is standard, uncontroversial subject knowledge a CCEA student on this topic could '
        'reasonably be examined on even if the excerpt does not spell it out in full — versus '
        'a card that is actually wrong, unsupported, or contradicts the excerpt. '
        'Only flag cards in that second group; do not flag a card merely for being simple, '
        'incomplete, or for testing detail the excerpt happens to omit.\n\n'
        'Return ONLY a JSON array of the indices of cards to flag, each with a short reason, '
        'e.g. [{"index": 2, "reason": "..."}]. Return [] if every card is fine.'
    )
    return [
        {'role': 'system', 'content': 'You are a strict CCEA exam-board fact-checker for '
                                      'student flashcards. You flag a card only when its '
                                      'answer is actually wrong, unsupported or contradicts '
                                      'the spec excerpt given — never for being simple or '
                                      'incomplete.'},
        {'role': 'user', 'content': user},
    ]


def parse_flags(raw: str, n_cards: int) -> list[dict]:
    """[{'index': int, 'reason': str}, ...] from the model's reply, indices validated
    against the deck's actual card count so a malformed or hallucinated index can't
    crash the run or flag the wrong card."""
    try:
        data = extract_json(raw)
    except ValueError:
        return []
    if not isinstance(data, list):
        return []
    out = []
    for item in data:
        if isinstance(item, dict) and isinstance(item.get('index'), int) and 0 <= item['index'] < n_cards:
            out.append({'index': item['index'], 'reason': str(item.get('reason') or '').strip()[:200]})
    return out


def check_deck(deck: dict, spec_text: str | None, api_key: str) -> dict:
    """Fact-check one deck in place, setting factCheck / factCheckIssues. Returns it."""
    cards = deck.get('cards') or []
    excerpt = spec_excerpt(spec_text, deck['topic']) if spec_text else ''
    if not excerpt or not cards:
        deck['factCheck'] = 'skipped'
        deck['factCheckIssues'] = [
            'no spec excerpt found for this topic' if not excerpt else 'no cards'
        ]
        return deck

    try:
        raw = chat(build_prompt(deck['topic'], excerpt, cards), api_key)
    except Exception as exc:  # noqa: BLE001 — a call failure holds nothing back, it just skips
        deck['factCheck'] = 'skipped'
        deck['factCheckIssues'] = [f'model call failed: {exc}']
        return deck

    flags = parse_flags(raw, len(cards))
    if flags:
        deck['factCheck'] = 'flagged'
        deck['factCheckIssues'] = [
            f'card {f["index"]} ("{cards[f["index"]].get("front", "")[:60]}"): {f["reason"]}'
            for f in flags
        ]
    else:
        deck['factCheck'] = 'pass'
        deck['factCheckIssues'] = []
    return deck


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--decks', default='spec_output/flashcard_decks.json')
    ap.add_argument('--out', default='spec_output/fact_check_report.md')
    ap.add_argument('--subject', default='')
    ap.add_argument('--level', choices=['GCSE', 'A-level', 'both'], default='both')
    ap.add_argument('--dry-run', action='store_true', help='show what would be sent, make no API calls')
    ap.add_argument('--recheck', action='store_true', help='re-check decks that already have a verdict')
    args = ap.parse_args()

    decks_file = Path(args.decks)
    if not decks_file.exists():
        sys.exit(f'ERROR: {decks_file} not found. Run the deck-writer routine (docs/ROUTINE.md §4) first.')
    decks = json.loads(decks_file.read_text(encoding='utf-8'))
    out_root = decks_file.parent

    def selected(d):
        if d.get('qa') != 'pass':
            return False
        if not args.recheck and 'factCheck' in d:
            return False
        return ((not args.subject or args.subject.lower() in d['subject'].lower())
                and (args.level == 'both' or d['level'] == args.level))

    todo = [d for d in decks if selected(d)]
    if not todo:
        print('Nothing to fact-check: no qa-passing deck matched, or all matches already '
              'have a verdict (pass --recheck to redo).')
        return

    print(f'{len(todo)} deck(s) to fact-check.')
    api_key = None if args.dry_run else load_api_key()
    spec_cache: dict = {}

    pass_count = flagged_count = skipped_count = 0
    lines = ['# Flashcard fact-check (C3)', '',
             "Cards flagged here are held back from upload until a human reviews them, "
             "same as a failed qa_decks.py check — a model's flag can itself be wrong, "
             "so treat this report as a worklist, not a verdict.", '',
             '| Level | Subject | Topic | Result | Issues |', '|---|---|---|---|---|']

    for i, deck in enumerate(todo, 1):
        key = (deck['level'], deck['subject'])
        if key not in spec_cache:
            spec_cache[key] = spec_text_for(out_root, deck['level'], deck['subject'])
        spec_text = spec_cache[key]

        print(f'[{i}/{len(todo)}] {deck["level"]} {deck["subject"]} · {deck["topic"]}')
        if args.dry_run:
            excerpt = spec_excerpt(spec_text, deck['topic']) if spec_text else ''
            print(f'  (dry run) spec excerpt found: {bool(excerpt)} · {len(deck.get("cards") or [])} card(s)')
            continue

        check_deck(deck, spec_text, api_key)
        result = deck['factCheck']
        if result == 'flagged':
            flagged_count += 1
        elif result == 'pass':
            pass_count += 1
        else:
            skipped_count += 1
        lines.append(f"| {deck['level']} | {deck['subject']} | {deck['topic']} | {result} | "
                      f"{'; '.join(deck['factCheckIssues']) or '—'} |")
        time.sleep(CALL_DELAY)

    if args.dry_run:
        print(f'\n(dry run — {len(todo)} deck(s) would be checked, no calls made)')
        return

    decks_file.write_text(json.dumps(decks, indent=2, ensure_ascii=False), encoding='utf-8')
    Path(args.out).write_text('\n'.join(lines) + '\n', encoding='utf-8')
    print(f'\n{pass_count} passed, {flagged_count} flagged, {skipped_count} skipped '
          f'(no spec excerpt found, or the model call failed).')
    print(f'{decks_file} updated in place; report: {args.out}')


if __name__ == '__main__':
    main()
