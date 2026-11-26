#!/usr/bin/env python3
"""Check sizes of library documents to detect Firestore 1MB limit issues."""
import json
from pathlib import Path
import firebase_admin
from firebase_admin import credentials, firestore

sa = Path(__file__).parent / 'serviceAccount.json'
firebase_admin.initialize_app(credentials.Certificate(str(sa)))
db = firestore.client()

print("=== Library document sizes (items > 200KB) ===\n")
all_sizes = []
for snap in db.collection('library').stream():
    d = snap.to_dict()
    # Rough size estimate via JSON
    size = len(json.dumps(d, default=str))
    all_sizes.append((size, snap.id, d.get('subjectName'), d.get('subSubject'), d.get('tier'), len(d.get('cards') or [])))

all_sizes.sort(reverse=True)
for size, sid, sn, ss, tier, nc in all_sizes[:20]:
    flag = ' <<< NEAR 1MB LIMIT' if size > 800_000 else (' <<< OVER' if size > 1_000_000 else '')
    print(f"  {size/1000:6.1f}KB  {nc:4d} cards  {(sn or '?')[:30]}  {ss or '-'}  {tier or '-'}  [{sid[:40]}]{flag}")
