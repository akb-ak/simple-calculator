"""
migrate.py — one-time Firestore → SQLite migration

Reads all user data from Firestore and writes it into the local SQLite DB.
Run this ONCE on the Pi after deploying the new server, before switching the
React app to use the Pi API.

Usage:
    python migrate.py --uid YOUR_FIREBASE_UID [--uid ANOTHER_UID ...]
    python migrate.py --all   # migrate every uid found under users/

The Firestore service account (serviceAccount.json) must be present.
"""
import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import firebase_admin
from firebase_admin import credentials, firestore

from db import get_db, init_db, new_id


def init_firebase():
    sa = Path(__file__).parent / 'serviceAccount.json'
    if not firebase_admin._apps:
        firebase_admin.initialize_app(credentials.Certificate(str(sa)))
    return firestore.client()


def _ts(val) -> str | None:
    """Convert any Firestore timestamp/datetime to ISO string."""
    if val is None:
        return None
    if hasattr(val, 'isoformat'):
        return val.isoformat()
    if hasattr(val, '_seconds'):          # DatetimeWithNanoseconds
        return datetime.fromtimestamp(val._seconds, tz=timezone.utc).isoformat()
    return str(val)


def _clean(obj):
    """Recursively convert Firestore types to JSON-serialisable values."""
    if isinstance(obj, dict):
        return {k: _clean(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_clean(i) for i in obj]
    if hasattr(obj, '_seconds'):          # Timestamp
        return _ts(obj)
    return obj


def _now():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def migrate_uid(fs, uid: str):
    base = f'users/{uid}'
    now = _now()
    print(f'\nMigrating uid={uid}')

    with get_db() as db:
        # ── Settings (single doc at users/{uid}/meta/settings) ────────────
        settings_doc = fs.document(f'{base}/meta/settings').get()
        if settings_doc.exists:
            data = _clean(settings_doc.to_dict())
            data.pop('createdAt', None)
            data.pop('updatedAt', None)
            db.execute(
                'INSERT OR REPLACE INTO settings (uid,data,updated_at) VALUES (?,?,?)',
                (uid, json.dumps(data), now))
            print('  settings: 1 doc')

        # ── Subjects ──────────────────────────────────────────────────────
        count = 0
        for d in fs.collection(f'{base}/subjects').get():
            data = _clean(d.to_dict())
            created = _ts(data.pop('createdAt', None)) or now
            updated = _ts(data.pop('updatedAt', None)) or now
            db.execute(
                'INSERT OR REPLACE INTO subjects (id,uid,data,created_at,updated_at) VALUES (?,?,?,?,?)',
                (d.id, uid, json.dumps(data), created, updated))
            count += 1
        print(f'  subjects: {count}')

        # ── Topics ────────────────────────────────────────────────────────
        count = 0
        for d in fs.collection(f'{base}/topics').get():
            data = _clean(d.to_dict())
            created = _ts(data.pop('createdAt', None)) or now
            updated = _ts(data.pop('updatedAt', None)) or now
            subject_id = data.get('subjectId', '')
            db.execute(
                'INSERT OR REPLACE INTO topics (id,uid,subject_id,data,created_at,updated_at) VALUES (?,?,?,?,?,?)',
                (d.id, uid, subject_id, json.dumps(data), created, updated))
            count += 1
        print(f'  topics: {count}')

        # ── Questions ─────────────────────────────────────────────────────
        count = 0
        for d in fs.collection(f'{base}/questions').get():
            data = _clean(d.to_dict())
            created = _ts(data.pop('createdAt', None)) or now
            subject_id = data.get('subjectId', '')
            paper_id = data.get('paperId') or None
            db.execute(
                'INSERT OR REPLACE INTO questions (id,uid,subject_id,paper_id,data,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',
                (d.id, uid, subject_id, paper_id, json.dumps(data), created, now))
            count += 1
        print(f'  questions: {count}')

        # ── Flashcards ────────────────────────────────────────────────────
        count = 0
        for d in fs.collection(f'{base}/flashcards').get():
            data = _clean(d.to_dict())
            created = _ts(data.pop('createdAt', None)) or now
            subject_id = data.get('subjectId', '')
            lib_id = data.get('libraryItemId') or None
            db.execute(
                'INSERT OR REPLACE INTO flashcards (id,uid,subject_id,library_item_id,data,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',
                (d.id, uid, subject_id, lib_id, json.dumps(data), created, now))
            count += 1
        print(f'  flashcards: {count}')

        # ── Reviews ───────────────────────────────────────────────────────
        count = 0
        for d in fs.collection(f'{base}/reviews').get():
            data = _clean(d.to_dict())
            created = _ts(data.pop('createdAt', None)) or _ts(data.pop('ts', None)) or now
            data.pop('ts', None)
            db.execute(
                'INSERT OR REPLACE INTO reviews (id,uid,data,created_at) VALUES (?,?,?,?)',
                (d.id, uid, json.dumps(data), created))
            count += 1
        print(f'  reviews: {count}')

        # ── Attempts ──────────────────────────────────────────────────────
        count = 0
        for d in fs.collection(f'{base}/attempts').get():
            data = _clean(d.to_dict())
            created = _ts(data.pop('ts', None)) or now
            db.execute(
                'INSERT OR REPLACE INTO attempts (id,uid,data,created_at) VALUES (?,?,?,?)',
                (d.id, uid, json.dumps(data), created))
            count += 1
        print(f'  attempts: {count}')

        # ── Sessions ──────────────────────────────────────────────────────
        count = 0
        for d in fs.collection(f'{base}/sessions').get():
            data = _clean(d.to_dict())
            created = _ts(data.pop('ts', None)) or now
            db.execute(
                'INSERT OR REPLACE INTO sessions (id,uid,data,created_at) VALUES (?,?,?,?)',
                (d.id, uid, json.dumps(data), created))
            count += 1
        print(f'  sessions: {count}')

        # ── Flashcard sessions ────────────────────────────────────────────
        count = 0
        for d in fs.collection(f'{base}/flashcardSessions').get():
            data = _clean(d.to_dict())
            created = _ts(data.pop('ts', None)) or now
            db.execute(
                'INSERT OR REPLACE INTO flashcard_sessions (id,uid,data,created_at) VALUES (?,?,?,?)',
                (d.id, uid, json.dumps(data), created))
            count += 1
        print(f'  flashcardSessions: {count}')

        # ── Notes ─────────────────────────────────────────────────────────
        count = 0
        for d in fs.collection(f'{base}/notes').get():
            data = _clean(d.to_dict())
            created = _ts(data.pop('createdAt', None)) or now
            updated = _ts(data.pop('updatedAt', None)) or now
            db.execute(
                'INSERT OR REPLACE INTO notes (id,uid,data,created_at,updated_at) VALUES (?,?,?,?,?)',
                (d.id, uid, json.dumps(data), created, updated))
            count += 1
        print(f'  notes: {count}')

    print(f'  ✓ done')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Migrate Firestore user data to SQLite')
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--uid', nargs='+', help='Firebase UID(s) to migrate')
    group.add_argument('--all', action='store_true', help='Migrate all users found in Firestore')
    args = parser.parse_args()

    init_db()
    fs = init_firebase()

    if args.all:
        uids = [d.id for d in fs.collection('users').list_documents()]
        if not uids:
            print('No users found under users/ collection')
            sys.exit(0)
        print(f'Found {len(uids)} user(s): {uids}')
    else:
        uids = args.uid

    for uid in uids:
        try:
            migrate_uid(fs, uid)
        except Exception as e:
            print(f'  ERROR migrating {uid}: {e}', file=sys.stderr)

    print('\nAll done. Start the server with:')
    print('  uvicorn server:app --host 0.0.0.0 --port 8787')
