#!/usr/bin/env python3
"""Check library items for Physics (Double Award) in Firestore."""
from pathlib import Path
import firebase_admin
from firebase_admin import credentials, firestore

sa = Path(__file__).parent / 'serviceAccount.json'
firebase_admin.initialize_app(credentials.Certificate(str(sa)))
db = firestore.client()

print("=== Library items for Physics / Double Award ===")
count = 0
for snap in db.collection('library').stream():
    d = snap.to_dict()
    sn = (d.get('subjectName') or '').lower()
    ss = (d.get('subSubject') or '').lower()
    title = (d.get('title') or '').lower()
    if 'physics' in sn or 'physics' in ss or 'physics' in title or 'double' in sn or 'double' in ss:
        count += 1
        print(f"\n[{snap.id[:8]}] {d.get('title','?')[:70]}")
        print(f"  subjectName={d.get('subjectName')!r}  subSubject={d.get('subSubject')!r}")
        print(f"  level={d.get('level')!r}  tier={d.get('tier')!r}  unit={d.get('unit')!r}")
        print(f"  cards={len(d.get('cards') or [])}")

print(f"\nTotal matching: {count}")
