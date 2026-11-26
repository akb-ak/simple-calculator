#!/usr/bin/env python3
"""
generate_bitesize_flashcards.py — AI pass: Bitesize article text → flashcard decks.

Reads:  bitesize/{Subject}/structure.json   (from bitesize_scraper.py)
        bitesize/{Subject}/{Unit}.txt        (article text per unit)
Writes: bitesize/flashcard_decks.json       (→ /library Firestore)

Run upload_spec_curriculum.py --decks-only --decks-input bitesize/flashcard_decks.json
--source bitesize after this to push to Firestore.

OpenRouter key:
  export OPENROUTER_API_KEY=sk-or-v1-...
  OR pi-daemon/ai_config.json -> {"apiKey": "sk-or-v1-..."}

Usage:
  python3 generate_bitesize_flashcards.py
  python3 generate_bitesize_flashcards.py --subject biology
  python3 generate_bitesize_flashcards.py --resume
  python3 generate_bitesize_flashcards.py --out bitesize
"""

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------

OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'

FREE_MODELS = [
    'google/gemma-4-31b-it:free',
    'nvidia/nemotron-3-super-120b-a12b:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'openrouter/free',
]

CALL_DELAY      = 3     # seconds between successful API calls
MAX_TOPIC_CHARS = 4000  # truncate very long articles to stay within token budget
MIN_TOPIC_CHARS = 120   # skip topics with almost no text


# ---------------------------------------------------------------------------
# Helpers shared with bitesize_scraper.py
# ---------------------------------------------------------------------------

def safe_name(s: str) -> str:
    return re.sub(r'[^\w\- ]', '', s).strip().replace('  ', ' ') or 'untitled'


def slug(s: str) -> str:
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')


# ---------------------------------------------------------------------------
# API key
# ---------------------------------------------------------------------------

def load_api_key() -> str:
    key = os.environ.get('OPENROUTER_API_KEY', '').strip()
    if key:
        return key
    cfg = Path(__file__).parent.parent / 'pi-daemon' / 'ai_config.json'
    if cfg.exists():
        try:
            return json.loads(cfg.read_text(encoding='utf-8'))['apiKey']
        except Exception:
            pass
    raise SystemExit(
        'No OpenRouter API key.\n'
        '  export OPENROUTER_API_KEY=sk-or-v1-...\n'
        '  or create pi-daemon/ai_config.json: {"apiKey": "sk-or-v1-..."}'
    )


# ---------------------------------------------------------------------------
# AI call with model cascade + retry
# ---------------------------------------------------------------------------

def ai_call(api_key: str, prompt: str) -> str:
    last_err = None
    for model in FREE_MODELS:
        body = json.dumps({
            'model': model,
            'messages': [{'role': 'user', 'content': prompt}],
            'max_tokens': 2048,
            'temperature': 0.35,
        }).encode()
        req = urllib.request.Request(
            OPENROUTER_URL,
            data=body,
            headers={
                'Authorization': f'Bearer {api_key}',
                'Content-Type': 'application/json',
                'HTTP-Referer': 'https://revizenai.com',
                'X-Title': 'RevizeNAI Flashcard Generator',
            },
            method='POST',
        )
        for attempt in range(3):
            try:
                with urllib.request.urlopen(req, timeout=90) as resp:
                    data = json.loads(resp.read())
                return data['choices'][0]['message']['content'].strip()
            except urllib.error.HTTPError as e:
                if e.code in (429, 503):
                    wait = 12 * (attempt + 1)
                    print(f'\n      [{model}] {e.code} — waiting {wait}s', end='', flush=True)
                    time.sleep(wait)
                elif e.code in (400, 401, 403):
                    last_err = f'{model}: HTTP {e.code}'
                    break  # permanent — try next model
                else:
                    last_err = f'{model}: HTTP {e.code}'
                    time.sleep(5)
            except Exception as exc:
                last_err = f'{model}: {exc}'
                time.sleep(5)
    raise RuntimeError(f'All models failed. Last error: {last_err}')


# ---------------------------------------------------------------------------
# Response parsing
# ---------------------------------------------------------------------------

def parse_cards(raw: str) -> list[dict]:
    """Extract a [{front, back}] list from an AI response, tolerating markdown fences."""
    # Strip ```json ... ``` fences
    text = re.sub(r'^```[a-zA-Z]*\s*', '', raw.strip(), flags=re.M)
    text = re.sub(r'\s*```$', '', text.strip(), flags=re.M)
    text = text.strip()
    # Find outermost [ ... ] block
    m = re.search(r'\[.*\]', text, re.S)
    if m:
        text = m.group(0)
    try:
        items = json.loads(text)
        return [
            c for c in items
            if isinstance(c, dict)
            and isinstance(c.get('front'), str) and c['front'].strip()
            and isinstance(c.get('back'), str) and c['back'].strip()
        ]
    except json.JSONDecodeError:
        return []


# ---------------------------------------------------------------------------
# Prompt
# ---------------------------------------------------------------------------

def make_prompt(subject: str, unit: str, topic: str, text: str) -> str:
    text = text[:MAX_TOPIC_CHARS]
    return f'''You are creating revision flashcards for a GCSE {subject} student (CCEA exam board, Northern Ireland).

Topic: "{topic}" — part of the unit "{unit}"

Generate 8–12 flashcards that test the most important, examinable knowledge from the content below.

RULES:
1. One specific fact per card — never combine two concepts on one card.
2. Fronts: precise questions that cannot be answered by guessing. Avoid vague fronts like "What is important about X?".
3. Backs: concise prose, 1–2 sentences max. No bullet lists. No "It is…" opener — start with the substance.
4. Use a mix of question types:
   • "Define [term]." / "What is [term]?"
   • "What is the function/role of [X]?"
   • "What causes [phenomenon]?"
   • "What is the difference between [X] and [Y]?"
   • "Describe the process of [X]."
   • "What are the [stages/types/products] of [X]?"
   • "Give an example of [X]."
   • "Why is [X] important for [purpose]?"
5. Do NOT open more than 2 cards with the same word.
6. Ignore any quiz prompts, image captions, or navigation text in the content.
7. If the content contains a key number, formula, or unit, include it verbatim in the relevant card.
8. Do not fabricate facts — only use what is in the content below.

CONTENT:
{text}

Respond with ONLY a JSON array — no explanation, no markdown fences, no trailing text:
[
  {{"front": "...", "back": "..."}},
  ...
]'''


# ---------------------------------------------------------------------------
# Unit file parsing
# ---------------------------------------------------------------------------

def parse_unit_topics(path: Path) -> list[dict]:
    """Return [{topic, text}] from a unit .txt file (written by bitesize_scraper.py)."""
    content = path.read_text(encoding='utf-8')
    # Separator written by bitesize_scraper: \n={70}\nTOPIC: <name>\n={70}\n
    parts = re.split(r'={20,}\nTOPIC: (.+?)\n={20,}', content)
    topics = []
    for i in range(1, len(parts), 2):
        name = parts[i].strip()
        body = parts[i + 1].strip() if i + 1 < len(parts) else ''
        if len(body) >= MIN_TOPIC_CHARS:
            topics.append({'topic': name, 'text': body})
    return topics


# ---------------------------------------------------------------------------
# Progress helpers
# ---------------------------------------------------------------------------

def load_progress(progress_file: Path) -> dict:
    if progress_file.exists():
        try:
            return json.loads(progress_file.read_text(encoding='utf-8'))
        except Exception:
            pass
    return {}


def save_progress(progress_file: Path, progress: dict):
    progress_file.write_text(json.dumps(progress, ensure_ascii=False), encoding='utf-8')


# ---------------------------------------------------------------------------
# Per-subject generation
# ---------------------------------------------------------------------------

def generate_subject(
    subject_name: str,
    level: str,
    subj_dir: Path,
    api_key: str,
    progress: dict,
    progress_file: Path,
    resume: bool,
) -> list[dict]:
    struct_file = subj_dir / 'structure.json'
    if not struct_file.exists():
        print(f'  [skip] {subject_name} — run bitesize_scraper.py first')
        return []

    structure = json.loads(struct_file.read_text(encoding='utf-8'))
    subject_decks = []

    for unit in structure.get('units', []):
        unit_name = unit['name']
        unit_file = subj_dir / f'{safe_name(unit_name)}.txt'
        if not unit_file.exists():
            print(f'    [skip unit] {unit_name} — no txt file')
            continue

        topics = parse_unit_topics(unit_file)
        if not topics:
            print(f'    [skip unit] {unit_name} — no parseable topics')
            continue

        for t in topics:
            topic_name = t['topic']
            prog_key = f'{slug(subject_name)}__{slug(unit_name)}__{slug(topic_name)}'

            if resume and prog_key in progress:
                print(f'    [done] {unit_name} / {topic_name}')
                subject_decks.append(progress[prog_key])
                continue

            print(f'    {unit_name} / {topic_name} ... ', end='', flush=True)

            prompt = make_prompt(subject_name, unit_name, topic_name, t['text'])
            try:
                raw = ai_call(api_key, prompt)
            except Exception as exc:
                print(f'[ERROR] {exc}')
                continue

            raw_cards = parse_cards(raw)
            if not raw_cards:
                print('[WARN] no cards parsed — skipping')
                continue

            # Build stable IDs so re-runs update docs in-place in Firestore
            id_prefix = f'gcse_bitesize_{slug(subject_name)}_{slug(unit_name)}_{slug(topic_name)}'
            cards = [
                {
                    'id':    f'{id_prefix}_{i:03d}',
                    'front': c['front'].strip(),
                    'back':  c['back'].strip(),
                    'unit':  unit_name,
                    'topic': topic_name,
                    'tier':  None,
                }
                for i, c in enumerate(raw_cards)
            ]

            deck = {
                'subject': subject_name,
                'level':   level,
                'unit':    unit_name,
                'topic':   topic_name,
                'cards':   cards,
            }

            progress[prog_key] = deck
            save_progress(progress_file, progress)
            subject_decks.append(deck)

            print(f'{len(cards)} cards')
            time.sleep(CALL_DELAY)

    return subject_decks


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--subject', default='', help='only subjects containing this substring')
    ap.add_argument('--resume',  action='store_true', help='skip topics already in .progress.json')
    ap.add_argument('--out',     default='bitesize',  help='bitesize scraper output folder')
    args = ap.parse_args()

    out_root      = Path(args.out)
    progress_file = out_root / '.progress.json'
    decks_file    = out_root / 'flashcard_decks.json'

    api_key = load_api_key()

    curriculum_file = out_root / 'curriculum.json'
    if not curriculum_file.exists():
        sys.exit(f'ERROR: {curriculum_file} not found. Run bitesize_scraper.py first.')

    curriculum = json.loads(curriculum_file.read_text(encoding='utf-8'))
    if args.subject:
        curriculum = [e for e in curriculum if args.subject.lower() in e['subject'].lower()]

    print(f'{len(curriculum)} subject(s) to process\n')

    progress  = load_progress(progress_file)
    all_decks = []

    for entry in curriculum:
        subject_name = entry['subject']
        level        = entry.get('level', 'GCSE')
        subj_dir     = out_root / safe_name(subject_name)

        print(f'\n=== {subject_name} ===')
        decks = generate_subject(
            subject_name, level, subj_dir,
            api_key, progress, progress_file, args.resume,
        )
        all_decks.extend(decks)

    decks_file.write_text(
        json.dumps(all_decks, indent=2, ensure_ascii=False),
        encoding='utf-8',
    )

    total_cards = sum(len(d['cards']) for d in all_decks)
    print(f'\nDone — {len(all_decks)} deck(s), {total_cards} cards → {decks_file}')
    print('Next: upload_spec_curriculum.py --decks-only '
          '--decks-input bitesize/flashcard_decks.json --source bitesize')


if __name__ == '__main__':
    main()
