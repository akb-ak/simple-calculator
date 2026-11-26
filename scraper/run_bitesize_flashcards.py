#!/usr/bin/env python3
"""
run_bitesize_flashcards.py — one-command Bitesize flashcard pipeline.

Chains:
  1. bitesize_scraper.py             — scrape BBC Bitesize CCEA GCSE content
  2. generate_bitesize_flashcards.py — AI → Q&A flashcard pairs per topic
  3. upload_spec_curriculum.py       — push decks to Firestore /library

Usage (from scraper/ directory, using pi-daemon venv):
  ../pi-daemon/.venv/bin/python3 run_bitesize_flashcards.py
  ../pi-daemon/.venv/bin/python3 run_bitesize_flashcards.py --subject biology
  ../pi-daemon/.venv/bin/python3 run_bitesize_flashcards.py --resume
  ../pi-daemon/.venv/bin/python3 run_bitesize_flashcards.py --no-upload
  ../pi-daemon/.venv/bin/python3 run_bitesize_flashcards.py --dry-run
"""

import argparse
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).parent
PY   = sys.executable


def step(label: str, cmd: list[str]):
    bar = '=' * 64
    print(f'\n{bar}\n  {label}\n{bar}')
    result = subprocess.run([PY] + cmd, cwd=HERE)
    if result.returncode != 0:
        sys.exit(f'\n[FAIL] "{label}" exited with code {result.returncode}')


def main():
    ap = argparse.ArgumentParser(
        description='End-to-end Bitesize flashcard pipeline.',
    )
    ap.add_argument('--subject',   default='', help='filter to one subject by name substring')
    ap.add_argument('--resume',    action='store_true', help='skip already-done subjects/topics')
    ap.add_argument('--no-upload', action='store_true', help='write JSON but skip Firestore upload')
    ap.add_argument('--dry-run',   action='store_true', help='dry-run the upload step only')
    args = ap.parse_args()

    subj_flag   = ['--subject', args.subject] if args.subject else []
    resume_flag = ['--resume'] if args.resume else []

    # 1 — Scrape BBC Bitesize CCEA pages
    step('STEP 1/3  Scrape BBC Bitesize',
         ['bitesize_scraper.py'] + subj_flag + resume_flag)

    # 2 — AI generation pass
    step('STEP 2/3  Generate flashcards via OpenRouter',
         ['generate_bitesize_flashcards.py'] + subj_flag + resume_flag)

    # 3 — Upload to Firestore
    if args.no_upload:
        print('\n[skip] Upload (--no-upload). To upload manually:')
        print('  python3 upload_spec_curriculum.py --decks-only '
              '--decks-input bitesize/flashcard_decks.json --source bitesize')
    else:
        upload_cmd = [
            'upload_spec_curriculum.py',
            '--decks-only',
            '--decks-input', 'bitesize/flashcard_decks.json',
            '--source', 'bitesize',
        ] + subj_flag + (['--dry-run'] if args.dry_run else [])
        step('STEP 3/3  Upload to Firestore', upload_cmd)

    print('\n\nAll done — refresh the app to see flashcard banks.\n')


if __name__ == '__main__':
    main()
