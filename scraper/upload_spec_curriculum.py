#!/usr/bin/env python3
"""
upload_spec_curriculum.py — push spec-scraper output to Firestore.

Uploads:
  spec_output/curriculum.json      → /curricula  (unit/topic structure the app uses)
  spec_output/flashcard_decks.json → /library    (flashcard decks auto-delivered to students)

Overwrites any existing document with the same ID — so re-running is safe.
Document IDs match the format existing /curricula docs use, so spec data
replaces Bitesize data cleanly.

Deck uploads only ever .set() by deterministic ID, so a subject whose decks
were previously uploaded under a different ID scheme (or that dropped/renamed
a topic) ends up with both the old and new decks rather than a clean
replacement. Pass --reconcile alongside --subject to also delete whatever
/library decks for that subject this run didn't produce (see
reconcile_decks(); Trello #244). Always combine with --dry-run first.

Needs pi-daemon venv (firebase-admin):
  ../pi-daemon/.venv/bin/python3 upload_spec_curriculum.py

Usage:
  python3 upload_spec_curriculum.py                      # both curriculum + decks
  python3 upload_spec_curriculum.py --dry-run            # print what would upload, no writes
  python3 upload_spec_curriculum.py --curriculum-only    # skip deck upload
  python3 upload_spec_curriculum.py --decks-only         # skip curriculum upload
  python3 upload_spec_curriculum.py --subject biology    # one subject only
  python3 upload_spec_curriculum.py --input spec_output/curriculum.json
  python3 upload_spec_curriculum.py --decks-only --subject biology --reconcile --dry-run
                                                          # preview retiring biology's old decks
  python3 upload_spec_curriculum.py --decks-only --subject biology --reconcile
                                                          # …then actually retire them
"""

import argparse
import json
import re
import sys
from pathlib import Path

try:
    import firebase_admin
    from firebase_admin import credentials, firestore
    FIREBASE_AVAILABLE = True
except ImportError:
    FIREBASE_AVAILABLE = False
    firebase_admin = None
    firestore = type('_fs', (), {'SERVER_TIMESTAMP': None})()  # stub for dry-run

SERVICE_ACCOUNT = Path(__file__).parent.parent / 'pi-daemon' / 'serviceAccount.json'
MAX_DOC_BYTES = 950_000


# ─────────────────────────────────────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────────────────────────────────────

def slug(s: str) -> str:
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')


def level_prefix(level: str) -> str:
    return 'gcse' if level == 'GCSE' else 'alevel'


def doc_size(doc: dict) -> int:
    payload = {k: v for k, v in doc.items() if k not in ('createdAt', 'updatedAt')}
    return len(json.dumps(payload, ensure_ascii=False).encode('utf-8'))


# ─────────────────────────────────────────────────────────────────────────────
# Curriculum upload (/curricula)
# ─────────────────────────────────────────────────────────────────────────────

def upload_curriculum(entries: list[dict], db, dry_run: bool, subject_filter: str):
    print(f'\n-- Curriculum ({len(entries)} subjects) --')
    ok = skip = error = 0

    for e in entries:
        subject = e['subject']
        level   = e['level']

        if subject_filter and subject_filter.lower() not in subject.lower():
            continue

        # Flatten to just name strings — the app only needs unit names + topic name strings
        units_out = []
        for unit in e.get('units', []):
            topics_raw = unit.get('topics', [])
            topic_names = []
            for t in topics_raw:
                name = t['name'] if isinstance(t, dict) else t
                if name and isinstance(name, str):
                    topic_names.append(name.strip())
            if topic_names:
                units_out.append({'name': unit['name'], 'topics': topic_names})

        if not units_out:
            print(f'  [skip] {subject} -- no units with topics')
            skip += 1
            continue

        did = f'{level_prefix(level)}_{slug(subject)}'
        doc = {
            'subjectName': subject,
            'level':       level,
            'board':       'CCEA',
            'source':      'ccea-spec',
            'sourceUrl':   e.get('spec_url', ''),
            'units':       units_out,
            'updatedAt':   None if dry_run else firestore.SERVER_TIMESTAMP,
        }
        if 'specCoverage' in e:
            doc['specCoverage'] = e['specCoverage']

        size = doc_size(doc)

        # If over limit, trim long topic lists
        if size > MAX_DOC_BYTES:
            for unit in units_out:
                unit['topics'] = unit['topics'][:15]
            doc['units'] = units_out
            size = doc_size(doc)

        topic_total = sum(len(u['topics']) for u in units_out)
        print(f'  {did}: {len(units_out)} units, {topic_total} topics [{size//1024}KB]')

        if size > MAX_DOC_BYTES:
            print(f'    [skip] still too large after trim')
            skip += 1
            continue

        if not dry_run:
            try:
                db.collection('curricula').document(did).set(doc)
                ok += 1
            except Exception as exc:
                print(f'    [error] {exc}')
                error += 1
        else:
            ok += 1

    print(f'  Result: ok={ok}  skip={skip}  error={error}')


# ─────────────────────────────────────────────────────────────────────────────
# Deck upload (/library)
# ─────────────────────────────────────────────────────────────────────────────

def upload_decks(decks: list[dict], db, dry_run: bool, subject_filter: str, source: str = 'spec',
                 skip_qa: bool = False):
    print(f'\n-- Flashcard decks ({len(decks)} topics) --')
    ok = skip = error = 0
    held_back = 0

    for deck in decks:
        subject = deck['subject']
        level   = deck['level']
        unit    = deck['unit']
        topic   = deck['topic']
        cards   = deck.get('cards', [])

        if subject_filter and subject_filter.lower() not in subject.lower():
            continue

        if not cards:
            skip += 1
            continue

        # The quality gate (docs/REVISION_PLAN.md, C2): only decks qa_decks.py
        # passed go to students.
        if not skip_qa and deck.get('qa') != 'pass':
            held_back += 1
            continue

        # The fact-check gate (docs/REVISION_PLAN.md, C3): fact_check_decks.py
        # is optional (it costs an API call per deck) and not every deck has
        # been through it, so only a deck it explicitly flagged is held back —
        # one that was never checked ('factCheck' absent) uploads as before.
        if not skip_qa and deck.get('factCheck') == 'flagged':
            held_back += 1
            continue

        # Document ID: deterministic so re-runs update in place
        raw_id = f'{level_prefix(level)}_{source}_{slug(subject)}_{slug(unit)}_{slug(topic)}'
        did = raw_id[:100]

        title = f'{subject} - {unit} - {topic}'

        doc = {
            'kind':        'deck',
            'subjectName': subject,
            'level':       level,
            'tier':        None,
            'subSubject':  None,
            'title':       title[:200],
            'cards':       cards,
            'cardCount':   len(cards),
            'source':      f'ccea-{source}',
            'createdBy':   'spec-scraper',
            'createdAt':   None if dry_run else firestore.SERVER_TIMESTAMP,
            'updatedAt':   None if dry_run else firestore.SERVER_TIMESTAMP,
        }

        size = doc_size(doc)
        # Show the unit and topic, not the first 70 characters of the id: the
        # id starts with level, subject and unit, so every deck in a unit
        # printed as the same truncated string and a dry run looked like it
        # was about to overwrite one document thirty times.
        print(f'  {unit} · {topic}: {len(cards)} cards [{size//1024}KB]')

        if size > MAX_DOC_BYTES:
            print(f'    [skip] too large ({size//1024}KB)')
            skip += 1
            continue

        if not dry_run:
            try:
                db.collection('library').document(did).set(doc)
                ok += 1
            except Exception as exc:
                print(f'    [error] {exc}')
                error += 1
        else:
            ok += 1

    print(f'  Result: ok={ok}  skip={skip}  error={error}')


# ─────────────────────────────────────────────────────────────────────────────
# Reconcile (retire decks a regeneration superseded)
# ─────────────────────────────────────────────────────────────────────────────

def reconcile_decks(decks: list[dict], db, dry_run: bool, subject_filter: str, source: str):
    """
    Delete /library deck docs that no longer correspond to any topic in this
    run's decks (Trello #244). upload_decks only ever .set()s by deterministic
    ID, so a subject regenerated under a different ID scheme than whatever
    produced its existing docs — or with a topic dropped or renamed — leaves
    the old docs behind forever: the subject ends up with both, rather than
    the old ones being replaced.

    Requires --subject, which is also how the routine already regenerates one
    subject at a time (docs/ROUTINE.md): it scopes this to exactly the
    (subjectName, level) pairs present in `decks`, so it can only ever touch
    the subject(s) actually being regenerated this run, and never anything
    else in /library — papers included, since `kind` != 'deck' is always left
    alone. Nothing is deleted with no selector.
    """
    if not subject_filter:
        print("\n-- Reconcile: skipped (needs --subject, so it can't touch other subjects) --")
        return

    pairs = set()
    keep_ids = set()
    for deck in decks:
        subject = deck['subject']
        level = deck['level']
        if subject_filter.lower() not in subject.lower():
            continue
        pairs.add((subject, level))
        raw_id = f'{level_prefix(level)}_{source}_{slug(subject)}_{slug(deck["unit"])}_{slug(deck["topic"])}'
        keep_ids.add(raw_id[:100])

    if not pairs:
        return

    print(f'\n-- Reconcile ({", ".join(f"{s} ({lv})" for s, lv in sorted(pairs))}) --')
    stale = []
    for doc in db.collection('library').stream():
        d = doc.to_dict()
        if d.get('kind') != 'deck':
            continue
        if (d.get('subjectName'), d.get('level')) not in pairs:
            continue
        if doc.id in keep_ids:
            continue
        stale.append((doc.id, d.get('subjectName'), d.get('level'), d.get('source'), d.get('cardCount')))

    if not stale:
        print("  Nothing stale, every existing deck's ID matches this run.")
        return

    print(f'  {len(stale)} stale deck(s) no longer produced by this run:')
    for did, subj, lvl, src, n in stale[:20]:
        print(f'    - [{lvl}] {subj} · {src} · {n} cards · {did}')
    if len(stale) > 20:
        print(f'    … and {len(stale) - 20} more')

    if dry_run:
        print('  (dry run -- nothing deleted)')
        return

    batch = db.batch()
    for i, (did, *_rest) in enumerate(stale, 1):
        batch.delete(db.collection('library').document(did))
        if i % 400 == 0:
            batch.commit()
            batch = db.batch()
    batch.commit()
    print(f'  Deleted {len(stale)} stale deck(s).')


# ─────────────────────────────────────────────────────────────────────────────
# Main
# ─────────────────────────────────────────────────────────────────────────────

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--input',        default='spec_output/curriculum.json')
    ap.add_argument('--decks-input',  default='spec_output/flashcard_decks.json')
    ap.add_argument('--dry-run',      action='store_true')
    ap.add_argument('--curriculum-only', action='store_true')
    ap.add_argument('--decks-only',   action='store_true')
    ap.add_argument('--subject',      default='')
    ap.add_argument('--skip-qa',      action='store_true',
                    help='upload decks without the qa_decks.py gate (not recommended)')
    ap.add_argument('--source',       default='spec',
                    help='source prefix for Firestore doc IDs (spec, bitesize, factfiles, …)')
    ap.add_argument('--reconcile',    action='store_true',
                    help='also delete existing /library decks for --subject that this run '
                         'did not produce (old ID scheme, dropped/renamed topics) — see '
                         'reconcile_decks(). Needs --subject. Combine with --dry-run to preview.')
    args = ap.parse_args()

    # A dry-run reconcile still needs to READ /library to show what it would
    # delete, so the no-Firebase dry-run path only applies when not reconciling.
    if not args.dry_run or args.reconcile:
        if not FIREBASE_AVAILABLE:
            sys.exit('firebase-admin not found. Use pi-daemon venv:\n'
                     '  ../pi-daemon/.venv/bin/python3 upload_spec_curriculum.py')
        if not SERVICE_ACCOUNT.exists():
            print(f'ERROR: {SERVICE_ACCOUNT} not found.')
            sys.exit(1)
        firebase_admin.initialize_app(credentials.Certificate(str(SERVICE_ACCOUNT)))
        db = firestore.client()
        print('Firebase connected.')
        if args.dry_run:
            print('(dry run -- reads only, nothing will be written to Firestore)')
    else:
        db = None
        print('(dry run -- nothing will be written to Firestore)')

    if not args.decks_only:
        in_file = Path(args.input)
        if not in_file.exists():
            print(f'[skip] {in_file} not found')
        else:
            entries = json.loads(in_file.read_text(encoding='utf-8'))
            upload_curriculum(entries, db, args.dry_run, args.subject)

    if not args.curriculum_only:
        decks_file = Path(args.decks_input)
        if not decks_file.exists():
            print(f'\n[skip] {decks_file} not found -- run the deck-writer routine '
                  '(docs/ROUTINE.md §4) first')
        else:
            decks = json.loads(decks_file.read_text(encoding='utf-8'))
            if not args.skip_qa and not any('qa' in d for d in decks):
                sys.exit(f'{decks_file} has not been through the quality gate.\n'
                         '  Run: python3 qa_decks.py   (or pass --skip-qa to upload unchecked)')
            upload_decks(decks, db, args.dry_run, args.subject, source=args.source,
                         skip_qa=args.skip_qa)
            if args.reconcile:
                reconcile_decks(decks, db, args.dry_run, args.subject, args.source)

    print('\nDone.')


if __name__ == '__main__':
    main()
