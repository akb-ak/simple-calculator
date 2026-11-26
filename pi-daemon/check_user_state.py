#!/usr/bin/env python3
"""Check current state of all users' subjects and flashcard counts."""
from pathlib import Path
import firebase_admin
from firebase_admin import credentials, firestore

sa = Path(__file__).parent / 'serviceAccount.json'
firebase_admin.initialize_app(credentials.Certificate(str(sa)))
db = firestore.client()

print("=== Users, subjects and card counts ===\n")
users_ref = db.collection('users')
for user_snap in users_ref.list_documents():
    uid = user_snap.id
    subjects = list(db.collection(f'users/{uid}/subjects').stream())
    if not subjects:
        continue
    cards = list(db.collection(f'users/{uid}/flashcards').stream())
    card_by_subj = {}
    for c in cards:
        d = c.to_dict()
        sid = d.get('subjectId', '?')
        card_by_subj[sid] = card_by_subj.get(sid, 0) + 1

    print(f"User: {uid}")
    for s in subjects:
        d = s.to_dict()
        name = d.get('name', '?')
        level = d.get('level', '?')
        tier = d.get('tier', '-')
        course = d.get('course', '-')
        subSci = d.get('subSubject', '-')
        n_cards = card_by_subj.get(s.id, 0)
        print(f"  {name} [{level} {tier}]  course={course}  subSubject={subSci}  cards={n_cards}")
    print()
