#!/usr/bin/env python3
"""
backfill_createdat.py — copy publishedAt → createdAt for all library docs
that have publishedAt but no createdAt.

Run once:
  python pi-daemon/backfill_createdat.py
"""
from pathlib import Path
import firebase_admin
from firebase_admin import credentials, firestore

sa = Path(__file__).parent / 'serviceAccount.json'
firebase_admin.initialize_app(credentials.Certificate(str(sa)))
db = firestore.client()

docs = db.collection('library').stream()
updated = skipped = 0
for doc in docs:
    data = doc.to_dict()
    if 'createdAt' not in data and 'publishedAt' in data:
        doc.reference.update({'createdAt': data['publishedAt']})
        updated += 1
    else:
        skipped += 1

print(f'Done. updated={updated}  skipped={skipped}')
