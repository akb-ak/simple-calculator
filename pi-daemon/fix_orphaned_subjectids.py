#!/usr/bin/env python3
"""
fix_orphaned_subjectids.py — Repair flashcards whose subjectId points to a
deleted subject by re-assigning them to the matching current subject via
their libraryItemId.

Root cause: when a user deleted subjects individually (not via full data wipe)
and re-added them, the new subjects got new Firestore IDs.  Old flashcards
kept the stale subjectId so the app filters them out (they appear as 0 cards).
The auto-import dedup check sees the libraryItemId already present and skips
re-importing — so the cards are stuck in limbo.

Safe to re-run: cards that already have a valid subjectId are untouched.
"""
import sys, io
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
from pathlib import Path
import firebase_admin
from firebase_admin import credentials, firestore

sa = Path(__file__).parent / 'serviceAccount.json'
firebase_admin.initialize_app(credentials.Certificate(str(sa)))
db = firestore.client()

# Build a map of libraryItemId -> (subjectName, subSubject) from the library
print('Loading library items...')
lib_meta = {}  # id -> {subjectName, subSubject}
for snap in db.collection('library').stream():
    d = snap.to_dict()
    lib_meta[snap.id] = {
        'subjectName': d.get('subjectName'),
        'subSubject':  d.get('subSubject'),
    }
print(f'  {len(lib_meta)} library items loaded')


def matches(lib_sn, lib_ss, subj_name, subj_course, subj_ss):
    """
    Quick subject-matching: does a library item belong to a given subject?
    We match on course/subjectName + subSubject for DA, or name = subjectName otherwise.
    """
    # Double Award
    if lib_ss and subj_ss:
        return lib_ss.lower() == subj_ss.lower()
    # Normal
    if lib_sn and subj_course:
        return lib_sn.lower() == subj_course.lower()
    if lib_sn and subj_name:
        return lib_sn.lower() == subj_name.lower()
    return False


total_updated = 0

# Scan every user
for user_ref in db.collection('users').list_documents():
    uid = user_ref.id

    # Load current subjects
    subjs = {}
    for s in db.collection(f'users/{uid}/subjects').stream():
        d = s.to_dict()
        subjs[s.id] = {
            'name':   d.get('name', ''),
            'course': d.get('course', ''),
            'ss':     d.get('subSubject', ''),
        }

    if not subjs:
        continue

    valid_ids = set(subjs.keys())

    # Find flashcards with invalid subjectId
    orphans = []
    for card in db.collection(f'users/{uid}/flashcards').stream():
        d = card.to_dict()
        if d.get('subjectId') not in valid_ids:
            orphans.append((card.reference, d))

    if not orphans:
        continue

    print(f'\nUser {uid}: {len(orphans)} orphaned cards')

    # For each orphan, find the correct subject via libraryItemId
    updated = skipped = 0
    batch = db.batch()
    batch_count = 0

    for ref, d in orphans:
        lid = d.get('libraryItemId')
        if not lid or lid not in lib_meta:
            skipped += 1
            continue

        lm = lib_meta[lid]
        new_sid = None
        for sid, s in subjs.items():
            if matches(lm['subjectName'], lm['subSubject'], s['name'], s['course'], s['ss']):
                new_sid = sid
                break

        if not new_sid:
            print(f'  [warn] Could not match libraryItem {lid!r} to any subject')
            skipped += 1
            continue

        batch.update(ref, {'subjectId': new_sid})
        batch_count += 1
        updated += 1

        if batch_count >= 400:
            batch.commit()
            batch = db.batch()
            batch_count = 0

    if batch_count:
        batch.commit()

    total_updated += updated
    print(f'  updated={updated}  skipped={skipped}')
    # Print the remapping for visibility
    for sid, s in subjs.items():
        print(f'    subject {sid} = {s["name"]}')

print(f'\nDone. total_updated={total_updated}')
