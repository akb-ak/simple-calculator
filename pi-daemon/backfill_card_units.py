#!/usr/bin/env python3
"""
backfill_card_units.py — Fix unit/topic fields on flashcards imported from library
decks before the July 2026 fix that propagates deck-level `unit` to individual cards.

Before the fix every imported card got unit='General' / topic='General' because
card objects in factfile decks have no per-card unit field.  After running this
script, cards will carry the correct deck-level unit (e.g. "Unit 1.2") so
TopicHub can filter them.

Run once:
  python pi-daemon/backfill_card_units.py
"""
from pathlib import Path
import firebase_admin
from firebase_admin import credentials, firestore

sa = Path(__file__).parent / 'serviceAccount.json'
firebase_admin.initialize_app(credentials.Certificate(str(sa)))
db = firestore.client()

# Build libraryItemId → unit map from the library collection
print('Loading library items...')
lib_unit: dict[str, str] = {}
for snap in db.collection('library').stream():
    data = snap.to_dict()
    unit = data.get('unit')
    if unit:
        lib_unit[snap.id] = unit
print(f'  {len(lib_unit)} library items have a unit field')

# Scan every flashcard in every user account via collection-group query
print('Scanning all user flashcards...')
updated = skipped = 0
batch = db.batch()
batch_count = 0

for card in db.collection_group('flashcards').stream():
    data = card.to_dict()
    lid = data.get('libraryItemId')
    if not lid:
        skipped += 1
        continue
    unit = lib_unit.get(lid)
    if not unit:
        skipped += 1
        continue
    current_unit = data.get('unit', 'General')
    current_topic = data.get('topic', 'General')
    if current_unit != 'General' and current_topic != 'General':
        skipped += 1
        continue
    updates: dict = {}
    if current_unit == 'General':
        updates['unit'] = unit
    if current_topic == 'General':
        updates['topic'] = unit
    if not updates:
        skipped += 1
        continue
    batch.update(card.reference, updates)
    batch_count += 1
    updated += 1
    if batch_count >= 400:
        batch.commit()
        batch = db.batch()
        batch_count = 0

if batch_count:
    batch.commit()

print(f'Done. updated={updated}  skipped={skipped}')
