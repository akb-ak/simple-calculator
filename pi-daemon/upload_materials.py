#!/usr/bin/env python3
"""
upload_materials.py — STREAMLINED material → flashcard pipeline.

Replaces the hand-maintained `classify()` regex wall in
process_local_factfiles.py. Instead of hundreds of brittle filename rules, this
asks the AI to classify each PDF against the *canonical CCEA catalogue* using the
filename + the first page of extracted text. Works for GCSE **and** A-level with
no per-file rules, so dropping in new material (including A-level fact files /
notes) "just works".

Pipeline per PDF:
  1. Extract text (pdfminer).
  2. AI classify → { subject, level, unit, tier, sub_subject, is_revision }.
     - subject is constrained to the canonical catalogue names below.
     - non-revision material (worksheets, answer booklets, role plays…) is
       flagged is_revision=false and skipped.
  3. AI generate 8–12 flashcards from the content (same prompt as before).
  4. Write a /library deck doc (same schema as upload_spec_curriculum.py),
     with deterministic id so re-runs update in place.

Usage:
  cd pi-daemon
  source venv/bin/activate
  python upload_materials.py "C:/path/to/pdfs"                # classify+generate+upload
  python upload_materials.py ./pdfs --level A-level           # hint the level
  python upload_materials.py ./pdfs --dry-run                 # classify only, no AI cards, no writes
  python upload_materials.py ./pdfs --subject Biology         # restrict to one subject after classify

Needs: pdfminer.six, firebase-admin, aiohttp, serviceAccount.json, ai_config.json
"""

import argparse
import csv
import asyncio
import io
import json
import re
import sys
from pathlib import Path

import aiohttp
import firebase_admin
from firebase_admin import credentials, firestore

HERE = Path(__file__).parent

# ── Canonical CCEA catalogue (mirror of src/data/cceaSubjects.js) ─────────────
# The AI must pick a subject name from THIS list (per level) — keeps Firestore
# subjectName values lined up with what libraryMatchesSubject() expects.
CATALOGUE = {
    'GCSE': [
        'Agriculture and Land Use', 'Art and Design', 'Biology',
        'Business and Communication Systems', 'Business Studies', 'Chemistry',
        'Construction and the Built Environment', 'Contemporary Crafts',
        'Digital Technology', 'Drama', 'Economics',
        'Engineering and Manufacturing', 'English Language', 'English Literature',
        'French', 'Further Mathematics', 'Gaeilge', 'Geography', 'German',
        'Government and Politics', 'Health and Social Care', 'History',
        'Home Economics: Child Development', 'Home Economics: Food and Nutrition',
        'Hospitality', 'Irish', 'Learning for Life and Work',
        'Leisure, Travel and Tourism', 'Mathematics',
        'Motor Vehicle and Road User Studies', 'Moving Image Arts', 'Music',
        'Physical Education', 'Physics', 'Religious Studies',
        'Science: Double Award', 'Science: Single Award', 'Spanish',
        'Statistics', 'Technology and Design',
    ],
    'A-level': [
        'Art and Design', 'Biology', 'Business Studies', 'Chemistry',
        'Digital Technology', 'Economics', 'English Literature',
        'Environmental Technology', 'French', 'Further Mathematics', 'Geography',
        'German', 'Government and Politics', 'Health and Social Care', 'History',
        'Irish', 'Life and Health Sciences', 'Mathematics', 'Moving Image Arts',
        'Music', 'Nutrition and Food Science', 'Performing Arts', 'Physics',
        'Professional Business Services', 'Religious Studies',
        'Software Systems Development', 'Spanish',
        'Sports Science and the Active Leisure Industry', 'Technology and Design',
    ],
}

DA_SCIENCES = ['Biology', 'Chemistry', 'Physics']

# ── AI config (matches process_local_factfiles.py) ────────────────────────────
AI_MODELS = [
    'google/gemma-4-31b-it:free',
    'nvidia/nemotron-3-super-120b-a12b:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'openrouter/free',
]
AI_URL = 'https://openrouter.ai/api/v1/chat/completions'
CHUNK_CHARS = 4000
MIN_TEXT = 200
CLASSIFY_CHARS = 1500  # first slice of text used for classification

FILE_WORKERS = 6
AI_WORKERS = 6


# ── PDF extraction ────────────────────────────────────────────────────────────
def extract_pdf_text(path: Path) -> str:
    try:
        from pdfminer.high_level import extract_text_to_fp
        buf = io.BytesIO()
        with open(path, 'rb') as f:
            extract_text_to_fp(f, buf, output_type='text', codec='utf-8')
        return buf.getvalue().decode('utf-8', errors='replace')
    except Exception as exc:
        print(f'  [pdf error] {exc}')
        return ''


def chunk_text(text: str, max_chars: int = CHUNK_CHARS) -> list[str]:
    text = text.strip()
    if len(text) <= max_chars:
        return [text]
    chunks, pos = [], 0
    while pos < len(text):
        end = pos + max_chars
        if end >= len(text):
            tail = text[pos:].strip()
            if tail:
                chunks.append(tail)
            break
        cut = text.rfind('\n', pos, end)
        if cut <= pos:
            cut = text.rfind(' ', pos, end)
        if cut <= pos:
            cut = end
        chunks.append(text[pos:cut].strip())
        pos = cut + 1
    return chunks or [text]


# ── AI plumbing ───────────────────────────────────────────────────────────────
async def ai_call(session, api_key, prompt, max_tokens=2048):
    headers = {
        'Authorization': f'Bearer {api_key}',
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://revizenai.com',
        'X-Title': 'RevizeNAI Material Uploader',
    }
    base = {'messages': [{'role': 'user', 'content': prompt}],
            'max_tokens': max_tokens, 'temperature': 0.2}
    for model in AI_MODELS:
        payload = {**base, 'model': model}
        for attempt in range(3):
            try:
                async with session.post(
                    AI_URL, data=json.dumps(payload).encode(), headers=headers,
                    timeout=aiohttp.ClientTimeout(total=90),
                ) as resp:
                    if resp.status in (429, 503):
                        await asyncio.sleep(12 * (attempt + 1)); continue
                    if resp.status in (400, 401, 403):
                        break
                    if resp.status != 200:
                        await asyncio.sleep(5); continue
                    data = await resp.json()
                    return (data['choices'][0]['message'].get('content') or '').strip()
            except Exception as exc:
                print(f'    [ai error {attempt+1}] {exc}')
                await asyncio.sleep(5)
    return ''


def extract_json(raw: str):
    text = re.sub(r'^```[a-zA-Z]*\s*', '', raw.strip(), flags=re.M)
    text = re.sub(r'\s*```$', '', text.strip(), flags=re.M)
    m = re.search(r'(\{.*\}|\[.*\])', text, re.S)
    if m:
        text = m.group(1)
    try:
        return json.loads(text)
    except Exception:
        return None


# ── Step 1: AI classification ─────────────────────────────────────────────────
def classify_prompt(filename: str, level_hint: str | None, text_head: str) -> str:
    levels = [level_hint] if level_hint else ['GCSE', 'A-level']
    options = '\n'.join(
        f'{lvl}:\n  ' + '\n  '.join(CATALOGUE[lvl]) for lvl in levels
    )
    return f'''You are classifying a CCEA (Northern Ireland) study material PDF.

Filename: "{filename}"

First page of content:
"""
{text_head}
"""

Pick the SINGLE best subject from this catalogue (use the exact name, exact level):
{options}

Return ONLY JSON:
{{
  "subject": "<exact catalogue name>",
  "level": "<GCSE or A-level>",
  "unit": "<unit label if identifiable e.g. 'Unit 1', 'AS 1', 'A2 2', else null>",
  "tier": "<'Foundation', 'Higher', or null>",
  "sub_subject": "<for Science: Double Award only, one of Biology/Chemistry/Physics, else null>",
  "is_revision": <true if this is revision/learning content; false for answer booklets, worksheets, role plays, mark schemes, exam papers, admin>,
  "confidence": <0.0-1.0>
}}'''


async def classify(session, api_key, path, level_hint, text):
    head = text[:CLASSIFY_CHARS].strip()
    raw = await ai_call(session, api_key, classify_prompt(path.name, level_hint, head), max_tokens=400)
    data = extract_json(raw)
    if not isinstance(data, dict):
        return None
    lvl = data.get('level')
    subj = data.get('subject')
    if lvl not in CATALOGUE or subj not in CATALOGUE.get(lvl, []):
        return None
    # Normalise unit label (e.g. "as1" → "AS 1")
    unit = data.get('unit')
    if isinstance(unit, str):
        m = re.match(r'\s*(AS|A2)\s*(\d+)', unit, re.I)
        if m:
            unit = f'{m.group(1).upper()} {m.group(2)}'
        else:
            m = re.match(r'\s*unit\s*(\d+)', unit, re.I)
            unit = f'Unit {m.group(1)}' if m else (unit.strip() or None)
    sub = data.get('sub_subject')
    if sub not in DA_SCIENCES:
        sub = None
    return {
        'subject': subj, 'level': lvl, 'unit': unit,
        'tier': data.get('tier') if data.get('tier') in ('Foundation', 'Higher') else None,
        'sub_subject': sub,
        'is_revision': bool(data.get('is_revision', True)),
        'confidence': float(data.get('confidence', 0.5) or 0.5),
        'label': path.stem,
    }


# ── Step 2: AI flashcard generation ───────────────────────────────────────────
def cards_prompt(info, chunk):
    unit = f' {info["unit"]}' if info.get('unit') else ''
    return f'''You are creating revision flashcards for a CCEA {info["level"]} {info["subject"]}{unit} student (Northern Ireland).

Source material: "{info["label"]}"

Generate 8-12 flashcards covering the most examinable facts.

RULES:
1. One specific fact per card. Never combine two concepts.
2. Fronts: exam-style questions (What is / Define / What causes / How does / Give an example of).
3. Backs: 1-2 concise sentences. Start with the substance, not "It is...".
4. Include key numbers, formulas, or units verbatim. Write maths as LaTeX inside \\( \\), e.g. \\(\\frac{{1}}{{2}}\\) or \\(x^{{2}}\\), never bare and never in $ signs. In the JSON, every backslash must be doubled.
5. Vary question types - no more than 2 cards starting the same way.
6. Only use what is in the content. No fabrication.
7. Ignore headers, footers, page numbers, learning intentions, objectives, navigation.

CONTENT:
{chunk}

Respond with ONLY a JSON array:
[{{"front": "...", "back": "..."}}, ...]'''


def parse_cards(raw):
    data = extract_json(raw)
    if not isinstance(data, list):
        return []
    return [c for c in data
            if isinstance(c, dict)
            and isinstance(c.get('front'), str) and c['front'].strip()
            and isinstance(c.get('back'), str) and c['back'].strip()]


# ── Firestore ─────────────────────────────────────────────────────────────────
def deck_id(info):
    subj = re.sub(r'[^a-z0-9]', '_', info['subject'].lower())
    lvl = 'gcse' if info['level'] == 'GCSE' else 'alevel'
    lbl = re.sub(r'[^a-z0-9]', '_', info['label'].lower())
    return f'material_{lvl}_{subj}_{lbl}'[:100]


def init_firebase():
    sa = HERE / 'serviceAccount.json'
    if not sa.exists():
        raise FileNotFoundError(f'serviceAccount.json not found in {HERE}')
    if not firebase_admin._apps:
        firebase_admin.initialize_app(credentials.Certificate(str(sa)))
    return firestore.client()


def load_ai_key():
    import os
    key = os.environ.get('OPENROUTER_API_KEY', '').strip()
    if key:
        return key
    cfg = HERE / 'ai_config.json'
    if cfg.exists():
        return json.loads(cfg.read_text())['apiKey']
    raise FileNotFoundError('No OpenRouter key (env OPENROUTER_API_KEY or ai_config.json)')


# ── Classification report ───────────────────────────────────────────────
def write_report(dest, rows):
    """Dump every classification decision to CSV so a human can eyeball it.

    The whole point of replacing the regex wall with an AI classifier was
    that it generalises; the cost is that when it is wrong it is wrong
    confidently. Sorting by confidence ascending puts the calls worth
    checking at the top, which is the only way to spot-check 500 files
    without reading 500 files."""
    if not rows:
        print('nothing classified — no report written')
        return
    cols = ['file', 'outcome', 'level', 'subject', 'unit', 'tier',
            'sub_subject', 'confidence', 'reason']
    ordered = sorted(rows, key=lambda r: (r.get('confidence') or 0))
    dest.parent.mkdir(parents=True, exist_ok=True)
    with dest.open('w', newline='', encoding='utf-8') as fh:
        w = csv.DictWriter(fh, fieldnames=cols, extrasaction='ignore')
        w.writeheader()
        for r in ordered:
            w.writerow(r)
    low = [r for r in ordered if (r.get('confidence') or 0) < 0.7
           and r.get('outcome') == 'classified']
    print(f'report: {dest}  ({len(rows)} rows, {len(low)} below 0.7 confidence)')
    if low:
        print('check these first:')
        for r in low[:10]:
            print(f"  {r['confidence']:.2f}  {r['subject']} / {r.get('unit') or '-'}  {r['file']}")


# ── Per-file worker ───────────────────────────────────────────────────────────
async def process_one(path, session, db, ai_key, args, idx, total, ai_sem, counters, lock, rows=None):
    tag = f'[{idx}/{total}]'

    async def record(**kw):
        """One decision logged for --report. Every exit path files a row, so
        the CSV accounts for all of the input rather than only the wins."""
        if rows is None:
            return
        async with lock:
            rows.append({'file': path.name, **kw})

    text = extract_pdf_text(path).strip()
    if len(text) < MIN_TEXT:
        print(f'SKIP {tag} {path.name} — too little text')
        await record(outcome='skipped', reason='too little text')
        async with lock: counters['skip'] += 1
        return

    async with ai_sem:
        info = await classify(session, ai_key, path, args.level, text)
    if not info:
        print(f'???  {tag} {path.name} — could not classify')
        await record(outcome='unclassified', reason='AI returned nothing usable')
        async with lock: counters['unclassified'] += 1
        return
    fields = {
        'level': info.get('level', ''), 'subject': info.get('subject', ''),
        'unit': info.get('unit') or '', 'tier': info.get('tier') or '',
        'sub_subject': info.get('sub_subject') or '',
        'confidence': round(float(info.get('confidence') or 0), 2),
    }
    if not info['is_revision']:
        print(f'SKIP {tag} {path.name} — not revision content')
        await record(outcome='skipped', reason='not revision content', **fields)
        async with lock: counters['skip'] += 1
        return
    if args.subject and args.subject.lower() not in info['subject'].lower():
        await record(outcome='skipped', reason=f'filtered by --subject {args.subject}', **fields)
        async with lock: counters['skip'] += 1
        return
    await record(outcome='classified', reason='', **fields)

    extra = f"  unit={info['unit']}" if info.get('unit') else ''
    print(f'→ {tag} [{info["level"]} {info["subject"]}{extra}] {path.name}  (conf {info["confidence"]:.2f})')

    if args.dry_run:
        async with lock: counters['ok'] += 1
        return

    did = db.collection('library').document(deck_id(info))
    if args.resume and (await asyncio.to_thread(did.get)).exists:
        print(f'  {tag} already uploaded — skip')
        async with lock: counters['ok'] += 1
        return

    cards = []
    for chunk in chunk_text(text):
        async with ai_sem:
            raw = await ai_call(session, ai_key, cards_prompt(info, chunk))
        cards.extend(parse_cards(raw))
    if not cards:
        print(f'  {tag} WARN no cards — skip')
        async with lock: counters['error'] += 1
        return
    for i, c in enumerate(cards):
        c['id'] = f'{deck_id(info)}_{i:03d}'
        if info.get('unit'):
            c.setdefault('unit', info['unit'])

    await asyncio.to_thread(did.set, {
        'kind': 'deck', 'subjectName': info['subject'],
        'subSubject': info.get('sub_subject'), 'level': info['level'],
        'tier': info.get('tier'), 'unit': info.get('unit'),
        'title': info['label'], 'cards': cards, 'cardCount': len(cards),
        'createdBy': 'upload-materials', 'source': 'material',
        'pdfUrl': None, 'createdAt': firestore.SERVER_TIMESTAMP,
        'publishedAt': firestore.SERVER_TIMESTAMP,
    })
    print(f'  {tag} ✓ {len(cards)} cards')
    async with lock: counters['ok'] += 1


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('directory')
    ap.add_argument('--level', choices=['GCSE', 'A-level'], default=None,
                    help='hint the level (otherwise AI infers per-file)')
    ap.add_argument('--subject', default='', help='only upload this subject after classify')
    ap.add_argument('--dry-run', action='store_true', help='classify only; no cards, no writes')
    ap.add_argument('--resume', action='store_true', help='skip decks already in Firestore')
    ap.add_argument('--report', metavar='CSV', default='',
                    help='write the classification table to CSV for spot-checking '
                         'before trusting it with a few hundred card generations')
    args = ap.parse_args()

    src = Path(args.directory)
    if not src.is_dir():
        sys.exit(f'Not a directory: {src}')

    # A report exists to check the classifier BEFORE you trust it with a few
    # hundred AI card generations, so on its own it never writes anything.
    if args.report and not args.resume:
        args.dry_run = True

    db = None if args.dry_run else init_firebase()
    ai_key = load_ai_key()
    pdfs = sorted(src.glob('*.pdf'))
    total = len(pdfs)
    print(f'{total} PDF(s) in {src}  '
          f'({"dry-run classify" if args.dry_run else "classify+generate+upload"})\n')

    ai_sem = asyncio.Semaphore(AI_WORKERS)
    file_sem = asyncio.Semaphore(FILE_WORKERS)
    counters = {'ok': 0, 'skip': 0, 'unclassified': 0, 'error': 0}
    rows = []          # classification decisions, for --report
    lock = asyncio.Lock()

    async with aiohttp.ClientSession() as session:
        async def bounded(path, idx):
            async with file_sem:
                await process_one(path, session, db, ai_key, args,
                                   idx, total, ai_sem, counters, lock, rows)
        await asyncio.gather(*(bounded(p, i + 1) for i, p in enumerate(pdfs)))

    if args.report:
        write_report(Path(args.report), rows)

    print('\n' + '─' * 60)
    print(f'ok={counters["ok"]}  skipped={counters["skip"]}  '
          f'unclassified={counters["unclassified"]}  errors={counters["error"]}')


if __name__ == '__main__':
    asyncio.run(main())
