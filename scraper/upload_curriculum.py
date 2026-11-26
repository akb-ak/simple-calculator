#!/usr/bin/env python3
"""
upload_curriculum.py — push bitesize_scraper.py output to Firestore /curricula.

Each subject becomes one document the app reads to seed units/topics, so
flashcards line up with the real CCEA structure:

  /curricula/gcse_{slug} = {
    subjectName: 'Biology',          # app catalogue name (cceaSubjects.js)
    bitesizeName: 'Biology (Single Science)',
    level: 'GCSE', board: 'CCEA', source: 'bitesize',
    units: [{name, topics: [...]}, …],
  }

Usage (on the Pi, or anywhere with serviceAccount.json):
  python3 upload_curriculum.py bitesize/curriculum.json
"""

import argparse
import json
import re
from pathlib import Path

import firebase_admin
from firebase_admin import credentials, firestore

SERVICE_ACCOUNT = Path(__file__).parent.parent / 'pi-daemon' / 'serviceAccount.json'

# Bitesize subject title → app catalogue name (src/data/cceaSubjects.js).
NAME_FIX = {
    'Maths': 'Mathematics',
    'Mathematics (Numeracy)': 'Mathematics',
    'Biology (Single Science)': 'Biology',
    'Chemistry (Single Science)': 'Chemistry',
    'Physics (Single Science)': 'Physics',
    'Combined Science': 'Science: Double Award',
    'Science (Double Award)': 'Science: Double Award',
    'Science (Single Award)': 'Science: Single Award',
    'Digital Technology and Computing': 'Digital Technology',
    'ICT': 'Digital Technology',
    'Home Economics: Food and Nutrition': 'Home Economics: Food and Nutrition',
    'Physical Education': 'Physical Education',
    'Learning for Life and Work (CCEA)': 'Learning for Life and Work',
    'Irish – Gaeilge': 'Gaeilge',
}


def app_subject_name(bitesize_name: str) -> str:
    if bitesize_name in NAME_FIX:
        return NAME_FIX[bitesize_name]
    # Generic cleanups: drop bracketed qualifiers Bitesize adds.
    name = re.sub(r'\s*\((Single|Double) Science\)$', '', bitesize_name)
    name = re.sub(r'\s*\(CCEA\)$', '', name).strip()
    return name


def slug(s: str) -> str:
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('curriculum', help='Path to curriculum.json from bitesize_scraper.py')
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args()

    entries = json.loads(Path(args.curriculum).read_text(encoding='utf-8'))
    print(f'{len(entries)} subject(s) in {args.curriculum}')

    if not args.dry_run:
        firebase_admin.initialize_app(credentials.Certificate(str(SERVICE_ACCOUNT)))
        db = firestore.client()

    for e in entries:
        subject = app_subject_name(e['subject'])
        did = f'gcse_{slug(subject)}'
        doc = {
            'subjectName':  subject,
            'bitesizeName': e['subject'],
            'level':        'GCSE',
            'board':        'CCEA',
            'source':       'bitesize',
            'sourceUrl':    e.get('source'),
            'units':        e['units'],
            'updatedAt':    None if args.dry_run else firestore.SERVER_TIMESTAMP,
        }
        units = ', '.join(u['name'] for u in e['units'])
        print(f'  {did}: {subject} — {len(e["units"])} units ({units[:90]})')
        if not args.dry_run:
            db.collection('curricula').document(did).set(doc)

    print('Dry run — nothing written.' if args.dry_run else 'Done.')


if __name__ == '__main__':
    main()
