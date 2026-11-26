#!/usr/bin/env python3
"""
purge_library_decks.py — delete flashcard decks from the central /library.

Built for the GCSE fix: GCSE decks were generated UNIT-level by the old Bitesize
pipeline (one ~500-card deck per unit, no topic segmentation), while A-level uses
the spec pipeline (one small deck PER TOPIC). To bring GCSE up to A-level quality
you re-run the spec pipeline for GCSE, then purge the old coarse decks so only the
per-topic spec decks remain. The app then auto-removes the now-orphaned coarse
cards from each account and re-seeds topics per-topic (see DataContext).

Selectors (combine as needed):
  --level GCSE                 only this level
  --source ccea-bitesize       delete decks with this source (repeatable)
  --keep-source ccea-spec       delete decks whose source is NOT this (repeatable)
  --subject Biology            only this subjectName
  --dry-run                    list what would be deleted, delete nothing

Examples:
  # GCSE: keep only the per-topic spec decks, drop everything else
  python purge_library_decks.py --level GCSE --keep-source ccea-spec --dry-run
  python purge_library_decks.py --level GCSE --keep-source ccea-spec

  # Or target the old sources explicitly
  python purge_library_decks.py --level GCSE --source ccea-bitesize --source ccea-factfiles

Needs pi-daemon venv (firebase-admin) + serviceAccount.json.
"""

import argparse
import sys
from collections import Counter
from pathlib import Path

try:
    import firebase_admin
    from firebase_admin import credentials, firestore
except ImportError:
    sys.exit('firebase-admin not found. Use the pi-daemon venv.')

SERVICE_ACCOUNT = Path(__file__).parent / 'serviceAccount.json'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--level', help='only this level (GCSE / A-level)')
    ap.add_argument('--source', action='append', default=[], help='delete decks with this source (repeatable)')
    ap.add_argument('--keep-source', action='append', default=[], help='delete decks whose source is NOT one of these (repeatable)')
    ap.add_argument('--subject', help='only this subjectName')
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args()

    if not args.source and not args.keep_source and not args.level and not args.subject:
        sys.exit('Refusing to run with no selectors — pass at least --level / --source / --keep-source / --subject.')

    if not SERVICE_ACCOUNT.exists():
        sys.exit(f'ERROR: {SERVICE_ACCOUNT} not found.')
    firebase_admin.initialize_app(credentials.Certificate(str(SERVICE_ACCOUNT)))
    db = firestore.client()
    print('Firebase connected.')

    keep = set(args.keep_source)
    drop = set(args.source)

    to_delete = []
    kept = 0
    by_source = Counter()
    for doc in db.collection('library').stream():
        d = doc.to_dict()
        if d.get('kind') != 'deck':
            continue
        if args.level and d.get('level') != args.level:
            continue
        if args.subject and d.get('subjectName') != args.subject:
            continue
        src = d.get('source') or '(none)'
        # Decide deletion.
        if drop and src in drop:
            pass  # explicit source match → delete
        elif keep and src not in keep:
            pass  # not a kept source → delete
        elif not drop and not keep:
            pass  # level/subject-only selector → delete all matched decks
        else:
            kept += 1
            continue
        to_delete.append((doc.id, d.get('subjectName'), d.get('level'), src, d.get('cardCount') or len(d.get('cards', []))))
        by_source[src] += 1

    print(f'\nMatched {len(to_delete)} deck(s) to delete (kept {kept}):')
    for src, n in by_source.most_common():
        print(f'  {src}: {n}')
    # Show a sample so it's obvious what's going.
    for did, subj, lvl, src, cards in to_delete[:20]:
        print(f'  - [{lvl}] {subj} · {src} · {cards} cards · {did}')
    if len(to_delete) > 20:
        print(f'  … and {len(to_delete) - 20} more')

    if args.dry_run:
        print('\n(dry run — nothing deleted)')
        return
    if not to_delete:
        print('\nNothing to delete.')
        return

    deleted = 0
    batch = db.batch()
    for i, (did, *_rest) in enumerate(to_delete, 1):
        batch.delete(db.collection('library').document(did))
        if i % 400 == 0:
            batch.commit(); batch = db.batch()
        deleted += 1
    batch.commit()
    print(f'\nDeleted {deleted} deck(s) from /library.')
    print('The app will auto-remove the orphaned cards from each account and '
          're-seed topics per-topic on next load.')


if __name__ == '__main__':
    main()
