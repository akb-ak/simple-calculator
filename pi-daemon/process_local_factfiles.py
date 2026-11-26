#!/usr/bin/env python3
"""
Local fact-file → flashcard processor.

Reads PDFs from a local directory, classifies each by subject/unit from
filename, extracts text with pdfminer, generates flashcards via OpenRouter,
and writes decks to Firestore /library (same schema as the Pi daemon).

Usage:
  cd pi-daemon
  python process_local_factfiles.py "C:/Users/akava/Downloads/factfiles-eguides"

Requirements (same as requirements.txt):
  pip install pdfminer.six firebase-admin aiohttp
"""

import asyncio
import io
import json
import re
import sys
from pathlib import Path

import aiohttp
import firebase_admin
from firebase_admin import credentials, firestore

# ─── Paths ───────────────────────────────────────────────────────────────────

HERE = Path(__file__).parent

# ─── AI config (same as discovery.py) ───────────────────────────────────────

AI_MODELS = [
    'google/gemma-4-31b-it:free',
    'nvidia/nemotron-3-super-120b-a12b:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'openrouter/free',
]
AI_URL      = 'https://openrouter.ai/api/v1/chat/completions'
CHUNK_CHARS = 4000
MIN_TEXT    = 200

# ─── Skip fragments: filenames containing any of these are not revision content ──

SKIP_FRAGMENTS = [
    'answer booklet',
    'worksheet',
    ' quiz',
    'quiz -',
    'quiz.',
    'case study',
    'end of topic test',
    'role play',
    'time planning',
    'use and care of knives',
    'costing a dish',
    'listening and speaking task',
    'reading and writing task',
    'reading paper',
    'writing paper',
    'reading and understanding examination question',
    'suggested teaching and learning strateg',
    'gantt chart',
    'fire extinguisher',
    'first aid worksheet',
    'test your knowledge',
    'practical manual',
    'listening fact file',
    'speaking fact file',
    'reading fact file',
    'writing fact file',
    'overview fact file',
]

# ─── Classification ───────────────────────────────────────────────────────────

def classify(path: Path) -> dict | None:
    """
    Return {subject, sub_subject, level, unit, tier, label} or None to skip.
    subject names must match the canonical names in upload_local.py SUBJECT_MAP.
    """
    filename = path.name
    low = filename.lower()
    label = filename.replace('.pdf', '')

    # Skip check first
    for frag in SKIP_FRAGMENTS:
        if frag in low:
            return None

    # Helpers
    def tier():
        if 'higher tier' in low:     return 'Higher'
        if 'foundation tier' in low: return 'Foundation'
        return None

    def unit():
        # "U1.2" / "u3.2.2"
        m = re.search(r'\bu(\d+(?:\.\d+)+)\b', low)
        if m: return 'Unit ' + m.group(1)
        # "Unit 1" / "unit 1.2"
        m = re.search(r'unit\s*(\d+(?:\.\d+)?)', low)
        if m: return 'Unit ' + m.group(1)
        return None

    def sub(subject, sub_subject=None):
        return dict(
            subject=subject,
            sub_subject=sub_subject,
            level='GCSE',
            unit=unit(),
            tier=tier(),
            label=label,
        )

    # ── GCSE pure sciences ────────────────────────────────────────────────────
    if 'gcse biology' in low and 'double award' not in low:
        return sub('Biology')
    if 'gcse chemistry' in low and 'double award' not in low:
        return sub('Chemistry')
    if 'gcse physics' in low and 'double award' not in low:
        return sub('Physics')

    # ── Science Double Award ──────────────────────────────────────────────────
    if 'double award science biology' in low:
        return sub('Science: Double Award', 'Biology')
    if 'double award science chemistry' in low:
        return sub('Science: Double Award', 'Chemistry')
    if 'double award science physics' in low:
        return sub('Science: Double Award', 'Physics')

    # ── Further Mathematics ───────────────────────────────────────────────────
    if 'gcse further maths' in low or 'further mathematics' in low:
        return sub('Further Mathematics')

    # ── English Literature ────────────────────────────────────────────────────
    if 'english literature' in low:
        return sub('English Literature')

    # ── Languages (context + grammar factfiles only; skills files already skipped) ──
    if 'gcse french' in low:
        return sub('French')
    if 'gcse german' in low:
        return sub('German')

    # ── Hospitality (GCSE Fact File Unit ...) ─────────────────────────────────
    if low.startswith('gcse fact file unit'):
        return sub('Hospitality')

    # ── Leisure, Travel and Tourism (FACTFILE_ Unit ...) ─────────────────────
    # All files starting "factfile_ unit N -" are LT&T; except Construction ones
    # which contain "built environment" or "sustainable construction" or "bim".
    if re.match(r'factfile_ unit', low):
        if any(k in low for k in ['built environment', 'sustainable construction', 'bim']):
            return sub('Construction and the Built Environment')
        if 'units 1' in low and 'bim' in low:
            return sub('Construction and the Built Environment')
        return sub('Leisure, Travel and Tourism')

    # ── Digital Technology (Factfile Unit N - ...) ───────────────────────────
    if re.match(r'factfile unit [1-5] -', low):
        return sub('Digital Technology')

    # ── Factfile Unit N_ (underscore variants) ────────────────────────────────
    if re.match(r'factfile unit [12]_', low):
        if 'cultural identity' in low:
            return sub('Government and Politics')
        if 'depression' in low:
            return sub('Health and Social Care')
        return None  # shouldn't happen but be safe

    # ── Factfile Unit N <keyword> (no dash / no underscore) ──────────────────
    if re.match(r'factfile unit [12] [a-z]', low):
        GOV_POL = ['electoral', 'mps and mlas', 'political ideas', 'political information',
                   'political parties', 'referendums', 'agreement grid', 'migration',
                   'nato', 'human rights commission', 'equality commission',
                   'new tensions', 'united nations', 'using sources in history']
        if any(k in low for k in GOV_POL):
            return sub('Government and Politics')

        BUS = ['business location', 'business resources', 'marketing mix',
               'break-even', 'break even', 'cash flow', 'financial statements',
               'motivation', 'ratios']
        if any(k in low for k in BUS):
            return sub('Business Studies')

        # Digital Technology Unit 2/3 variants without dash (rare)
        DIG = ['database development', 'designing solutions', 'digital development',
               'evaluating digital', 'html', 'multimedia', 'building a solution']
        if any(k in low for k in DIG):
            return sub('Digital Technology')

        return None  # unclassified

    # ── Economics (Factfile 3.1–3.5) ─────────────────────────────────────────
    if re.match(r'factfile 3\.[1-5]', low):
        return dict(subject='Economics', sub_subject=None, level='GCSE',
                    unit='Unit 3', tier=None, label=label)

    # ── Business Studies Unit 3 (Factfile U3.3 ...) ──────────────────────────
    if re.match(r'factfile u3\.3', low):
        return dict(subject='Business Studies', sub_subject=None, level='GCSE',
                    unit='Unit 3', tier=None, label=label)

    # ── Government and Politics (standalone) ─────────────────────────────────
    if 'what is civil society' in low:
        return sub('Government and Politics')

    # ── Religious Studies (Unit 3-7 ...) ─────────────────────────────────────
    if re.match(r'unit [3-7] ', low) or re.match(r'units 1 and 2 topic', low):
        return sub('Religious Studies')

    # ── Agriculture and Land Use ──────────────────────────────────────────────
    AGRI = [
        'agriculture pollution', 'animal nutrition fact', 'conservation fact file',
        'crops fact file', 'farm economics', 'food production and processing fact file',
        'food quality assurance schemes and financial',
        'glass houses and polytunnels', 'grasses fact',
        'health and welfare fact', 'hydroponics', 'lactation curve',
        'soil practicals', 'technology and the agriculture industry', 'weeds',
    ]
    if any(k in low for k in AGRI):
        return dict(subject='Agriculture and Land Use', sub_subject=None, level='GCSE',
                    unit=None, tier=None, label=label)

    # ── Technology and Design (Fact File_ 1.x / 2.x) ─────────────────────────
    if re.match(r'fact file_\s+[12]\.\d', low):
        m = re.match(r'fact file_\s+([12])\.', low)
        return dict(subject='Technology and Design', sub_subject=None, level='GCSE',
                    unit=f'Unit {m.group(1)}' if m else None, tier=None, label=label)
    if 'fact file_ microcontrollers' in low or 'fact file_ design process' in low:
        return sub('Technology and Design')

    # ── Engineering and Manufacturing (Fact File_ 3.x.x / Factfile_ U3.x.x) ─
    if re.match(r'fact file_\s+3\.[23]\.\d', low):
        return sub('Engineering and Manufacturing')
    if re.match(r'factfile_\s+u3\.\d', low):
        return sub('Engineering and Manufacturing')

    # ── Construction and Built Environment (Factfile_ Unit N - ...) ──────────
    if any(k in low for k in ['built environment', 'sustainable construction', 'bim concept']):
        return sub('Construction and the Built Environment')

    # ── Moving Image Arts ─────────────────────────────────────────────────────
    MIA = [
        'fact file animation', 'fact file film narrative',
        'fact file health and safety',           # exact — no underscore
        'fact file industry contexts', 'fact file production distribution',
        'fact file production management', 'fact file professional roles',
        'fact file_ multimedia design',
    ]
    if any(k in low for k in MIA):
        return sub('Moving Image Arts')

    # ── Music ─────────────────────────────────────────────────────────────────
    if any(k in low for k in ['fact file_ film music', 'musical traditions in ireland',
                               'popular music 1980', 'western classical music']):
        return sub('Music')

    # ── Drama ─────────────────────────────────────────────────────────────────
    DRAMA = [
        'fact file_ blood brothers', 'fact file_ composition',
        'fact file_ costume design', 'fact file_ definitions for understanding theatre',
        'fact file_ devising', 'fact file_ lighting for the devised',
        'fact file_ set design and artistic', 'fact file_ sound design',
        'fact file_ the crucible',
    ]
    if any(k in low for k in DRAMA):
        return sub('Drama')

    # ── Home Economics: Child Development (check BEFORE H&SC) ────────────────
    CHILD_DEV = [
        'fact file_ antenatal care', 'fact file_ caring for a sick child',
        'fact file_ centile charts', 'fact file_ child development',
        'fact file_ current dietary recommendations for children',
        'fact file_ development of communication', 'fact file_ emotional development',
        'fact file_ family members and the development',
        'fact file_ family support agencies',
        'fact file_ health professionals that support a mother',
        'fact file_ healthy brain development in the womb',
        'fact file_ infertility', 'fact file_ intellectual development',
        'fact file_ links across areas of development',
        'fact file_ methods of family planning', 'fact file_ methods of pain relief',
        'fact file_ minor problems associated with pregnancy',
        'fact file_ nutrition during pregnancy', 'fact file_ physical development',
        'fact file_ relationships', 'fact file_ role of the birthing partner',
        'fact file_ safeguarding', 'fact file_ self concept',
        'fact file_ the needs of children and families',
        'fact file_ the rights of the child',
    ]
    if any(k in low for k in CHILD_DEV):
        return sub('Home Economics: Child Development')

    # ── Home Economics: Food and Nutrition ────────────────────────────────────
    FOOD = [
        'fact file_ energy and nutritional values', 'fact file_ food allergy',
        'fact file_ food labelling', 'fact file_ food processing and production',
        'fact file_ food provenance', 'fact file_ food quality assurance',
        'fact file_ food safety', 'fact file_ food waste',
        'fact file_ knowlege and understanding of ingredients',
        'fact file_ modifying recipes',
        'fact file_ nutritional and dietary needs of vegetarians',
        'fact file_ northern ireland trading standards',
        'fact file_ planning meals', 'fact file_ quality marks used on products',
        'fact file_ shopping for food', 'fact file_ water.',
    ]
    if any(k in low for k in FOOD):
        return sub('Home Economics: Food and Nutrition')

    # ── Health and Social Care ────────────────────────────────────────────────
    HSC = [
        'fact file_ barriers to communication',
        'fact file_ taking on a caring role',
        'fact file_ the needs of older people',
        'fact file_ the needs of people with learning',
        'fact file_ the needs of people with mental health',
        'fact file_ the needs of service users with chronic',
        'fact file_ the needs of service users with dementia',
        'fact file_ the needs of service users with physical',
        'fact file_ values of care',
        'fact file_ ways to overcome barriers to communication',
        'fact file_ health professionals',   # only fires for the short filename
    ]
    if any(k in low for k in HSC):
        return sub('Health and Social Care')

    # ── Art and Design ────────────────────────────────────────────────────────
    if any(k in low for k in ['acrylic paint', 'drawing techniques',
                               'the colour wheel', 'watercolours']):
        return sub('Art and Design')

    # ── Physical Education ────────────────────────────────────────────────────
    if 'developing muscular fitness' in low:
        return sub('Physical Education')

    # ── Hospitality (residual Unit 1_ / Unit 2_ files not yet skipped) ───────
    if re.match(r'unit [12][_ ]', low) or low.startswith('unit 2 health and safety'):
        return sub('Hospitality')

    return None  # unclassified — will be logged and skipped


# ─── PDF text extraction ─────────────────────────────────────────────────────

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
    # pdfminer often emits long runs with very few actual \n characters,
    # so line-based splitting silently produces giant "chunks". Instead,
    # hard-split by character count and prefer to break at a newline or
    # space so we don't cut mid-word.
    text = text.strip()
    if len(text) <= max_chars:
        return [text]
    chunks, pos = [], 0
    while pos < len(text):
        end = pos + max_chars
        if end >= len(text):
            chunk = text[pos:].strip()
            if chunk:
                chunks.append(chunk)
            break
        # Prefer to break at the last newline within the window
        cut = text.rfind('\n', pos, end)
        if cut <= pos:
            # Fall back to last space
            cut = text.rfind(' ', pos, end)
        if cut <= pos:
            cut = end  # no good boundary — hard cut
        chunks.append(text[pos:cut].strip())
        pos = cut + 1
    return chunks or [text]


# ─── AI calls ────────────────────────────────────────────────────────────────

def make_prompt(subject: str, unit: str | None, label: str, chunk: str) -> str:
    unit_str = f' {unit}' if unit else ''
    return f'''You are creating revision flashcards for a GCSE {subject}{unit_str} student (CCEA, Northern Ireland).

Source: official CCEA fact file — "{label}"

Generate 8–12 flashcards covering the most examinable facts from this content.

RULES:
1. One specific fact per card. Never combine two concepts.
2. Fronts: exam-style questions (What is / Define / What causes / How does / Give an example of).
3. Backs: 1–2 concise sentences. Start with the substance — not "It is…"
4. Include key numbers, formulas, or units verbatim.
5. Mix up question types — no more than 2 cards starting the same way.
6. Only use what is in the content. No fabrication.
7. Ignore headers, footers, page numbers, learning intentions, objectives, navigation text.
8. Skip any "self-referral" content (e.g. "In this unit you will learn…", "Learning intentions:", "By the end of this topic…").

CONTENT:
{chunk}

Respond with ONLY a JSON array, no markdown, no explanation:
[{{"front": "...", "back": "..."}}, ...]'''


async def ai_call(session: aiohttp.ClientSession, api_key: str, prompt: str) -> str:
    headers = {
        'Authorization': f'Bearer {api_key}',
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://revizenai.com',
        'X-Title': 'RevizeNAI Factfile Cards',
    }
    base_body = {
        'messages': [{'role': 'user', 'content': prompt}],
        'max_tokens': 2048,
        'temperature': 0.35,
    }
    for model in AI_MODELS:
        payload = {**base_body, 'model': model}
        for attempt in range(3):
            try:
                async with session.post(
                    AI_URL,
                    data=json.dumps(payload).encode(),
                    headers=headers,
                    timeout=aiohttp.ClientTimeout(total=90),
                ) as resp:
                    if resp.status in (429, 503):
                        await asyncio.sleep(12 * (attempt + 1))
                        continue
                    if resp.status in (400, 401, 403):
                        break
                    if resp.status != 200:
                        await asyncio.sleep(5)
                        continue
                    data = await resp.json()
                    content = data['choices'][0]['message'].get('content') or ''
                    return content.strip()
            except Exception as exc:
                print(f'    [ai error attempt {attempt+1}] {exc}')
                await asyncio.sleep(5)
    return ''


def parse_cards(raw: str) -> list[dict]:
    text = re.sub(r'^```[a-zA-Z]*\s*', '', raw.strip(), flags=re.M)
    text = re.sub(r'\s*```$', '', text.strip(), flags=re.M)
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
    except Exception:
        return []


# ─── Firestore helpers ────────────────────────────────────────────────────────

def deck_id(info: dict) -> str:
    subj = re.sub(r'[^a-z0-9]', '_', info['subject'].lower())
    lbl  = re.sub(r'[^a-z0-9]', '_', info['label'].lower())
    raw  = f'factfile_{subj}_{lbl}'
    return raw[:100]


def init_firebase():
    cred_path = HERE / 'serviceAccount.json'
    if not cred_path.exists():
        raise FileNotFoundError(
            f'serviceAccount.json not found in {HERE}. '
            'Place the Firebase Admin SDK key there.'
        )
    firebase_admin.initialize_app(credentials.Certificate(str(cred_path)))
    return firestore.client()


def load_ai_key() -> str:
    import os
    key = os.environ.get('OPENROUTER_API_KEY', '').strip()
    if key:
        return key
    cfg = HERE / 'ai_config.json'
    if cfg.exists():
        return json.loads(cfg.read_text())['apiKey']
    raise FileNotFoundError(
        'No OpenRouter API key found. '
        'Set OPENROUTER_API_KEY env var or put it in pi-daemon/ai_config.json.'
    )


# ─── Concurrency ─────────────────────────────────────────────────────────────

FILE_WORKERS = 8   # files processed simultaneously
AI_WORKERS   = 6   # concurrent AI calls across all files

# ─── Per-file worker ──────────────────────────────────────────────────────────

async def process_one(
    path, info, session, db, ai_key,
    proc_idx, total, ai_sem, counters, lock,
):
    did = deck_id(info)
    ref = db.collection('library').document(did)
    counter = f'[{proc_idx}/{total}]'

    # Resume: skip if already written (Firestore call in thread to not block loop)
    snap = await asyncio.to_thread(ref.get)
    if snap.exists:
        print(f'DONE {counter}  {info["label"]}')
        async with lock:
            counters['ok'] += 1
        return

    extra = ''
    if info.get('unit'): extra += f'  unit={info["unit"]}'
    if info.get('tier'): extra += f'  tier={info["tier"]}'
    print(f'\n→ {counter} [{info["subject"]}] {info["label"]}{extra}')

    # Extract text (CPU-bound but fast enough inline)
    text_clean = extract_pdf_text(path).strip()
    if len(text_clean) < MIN_TEXT:
        print(f'  {counter} WARN: too little text — skipping')
        async with lock:
            counters['error'] += 1
        return

    chunks = chunk_text(text_clean)
    print(f'  {counter} {len(text_clean):,} chars → {len(chunks)} chunk(s)')

    # Chunks processed sequentially per file; AI semaphore limits global concurrency
    all_cards = []
    for ci, chunk in enumerate(chunks):
        prompt = make_prompt(info['subject'], info.get('unit'), info['label'], chunk)
        async with ai_sem:
            raw = await ai_call(session, ai_key, prompt)
        cards = parse_cards(raw)
        all_cards.extend(cards)
        print(f'  {counter} chunk {ci+1}/{len(chunks)} ({len(chunk):,} chars): {len(cards)} cards')
        if len(cards) == 0 and raw:
            print(f'    raw: {raw[:120]!r}')

    if not all_cards:
        print(f'  {counter} WARN: no cards — skipping')
        async with lock:
            counters['error'] += 1
        return

    for i, c in enumerate(all_cards):
        c['id'] = f'{did}_{i:03d}'

    print(f'  {counter} ✓ {len(all_cards)} cards  |  "{all_cards[0]["front"][:60]}"')

    await asyncio.to_thread(ref.set, {
        'kind':        'deck',
        'subjectName': info['subject'],
        'subSubject':  info.get('sub_subject'),
        'level':       info['level'],
        'tier':        info.get('tier'),
        'unit':        info.get('unit'),
        'title':       info['label'],
        'cards':       all_cards,
        'cardCount':   len(all_cards),
        'createdBy':   'local-factfile-processor',
        'source':      'factfile',
        'pdfUrl':      None,
        'jobId':       'local-2026-06',
        'createdAt':   firestore.SERVER_TIMESTAMP,
        'publishedAt': firestore.SERVER_TIMESTAMP,
    })
    async with lock:
        counters['ok'] += 1


# ─── Main ─────────────────────────────────────────────────────────────────────

async def main():
    if len(sys.argv) < 2:
        print(f'Usage: python {Path(__file__).name} <directory>')
        sys.exit(1)

    src_dir = Path(sys.argv[1])
    if not src_dir.is_dir():
        print(f'Not a directory: {src_dir}')
        sys.exit(1)

    db     = init_firebase()
    ai_key = load_ai_key()

    pdfs = sorted(src_dir.glob('*.pdf'))
    classified = [(p, classify(p)) for p in pdfs]
    total = sum(1 for _, info in classified if info is not None)
    print(f'Found {len(pdfs)} PDFs → {total} to process  ({FILE_WORKERS} files × {AI_WORKERS} AI calls)\n')

    # Log skipped files up front
    for path, info in classified:
        if info is None:
            low = path.name.lower()
            tag = 'SKIP' if any(f in low for f in SKIP_FRAGMENTS) else '???'
            print(f'{tag}  {path.name}')

    ai_sem   = asyncio.Semaphore(AI_WORKERS)
    file_sem = asyncio.Semaphore(FILE_WORKERS)
    counters = {'ok': 0, 'error': 0}
    lock     = asyncio.Lock()

    async def bounded(path, info, idx):
        async with file_sem:
            await process_one(path, info, session, db, ai_key,
                              idx, total, ai_sem, counters, lock)

    async with aiohttp.ClientSession() as session:
        idx = 0
        tasks = []
        for path, info in classified:
            if info is None:
                continue
            idx += 1
            tasks.append(bounded(path, info, idx))
        await asyncio.gather(*tasks)

    print('\n' + '─' * 60)
    print(f'Done.  ✓ {counters["ok"]} decks  |  ✗ {counters["error"]} errors')


if __name__ == '__main__':
    asyncio.run(main())
