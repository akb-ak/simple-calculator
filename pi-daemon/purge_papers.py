#!/usr/bin/env python3
"""
purge_papers.py — remove every uploaded past paper from the central library.

Deletes /library documents that are past papers:
  * kind == 'paper' (the app schema), and
  * legacy pi-daemon docs (top-level 'questions' array, no 'kind').
Card decks (kind == 'deck') are never touched.

Note: students who already auto-imported a paper keep their copy in
users/{uid}/questions; the admin "Delete" button in the app removes both, or
'Clear all user data' wipes a single account.

Usage (on the Pi, needs serviceAccount.json):
  .venv/bin/python3 purge_papers.py            # dry run — list what would go
  .venv/bin/python3 purge_papers.py --yes      # actually delete
"""

import argparse
from pathlib import Path

import firebase_admin
from firebase_admin import credentials, firestore

SERVICE_ACCOUNT = Path(__file__).parent / 'serviceAccount.json'


def is_paper(data: dict) -> bool:
    if data.get('kind') == 'paper':
        return True
    if data.get('kind') == 'deck':
        return False
    # Legacy pi-daemon schema: questions at the top level, no kind field.
    return bool(data.get('questions')) or data.get('source') in ('pi-daemon', 'upload_local')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--yes', action='store_true', help='Actually delete (default is dry run)')
    args = ap.parse_args()

    firebase_admin.initialize_app(credentials.Certificate(str(SERVICE_ACCOUNT)))
    db = firestore.client()

    targets = []
    for doc in db.collection('library').stream():
        data = doc.to_dict() or {}
        if is_paper(data):
            label = data.get('title') or data.get('id') or doc.id
            targets.append((doc.reference, label))

    print(f'{len(targets)} past paper(s) in /library')
    for _, label in targets:
        print(f'  - {label}')

    if not args.yes:
        print('\nDry run — re-run with --yes to delete.')
        return

    deleted = 0
    batch = db.batch()
    for i, (ref, _) in enumerate(targets, 1):
        batch.delete(ref)
        if i % 400 == 0:
            batch.commit()
            batch = db.batch()
        deleted += 1
    batch.commit()
    print(f'\nDeleted {deleted} paper(s). Decks untouched.')


if __name__ == '__main__':
    main()
