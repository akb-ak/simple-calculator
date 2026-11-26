#!/usr/bin/env python3
"""
timetable_scraper.py — import the official CCEA examination timetable into the
top-level `examDates` Firestore collection, keyed by {level, subject, unit}.

Roadmap #2: "students shouldn't hand-enter dates they can get wrong." On subject
add, the app pre-fills each unit's exam date from this collection (see
src/lib/examDates.js + DataContext.seedTopicsForSubject), with a manual override.

CCEA publishes the timetable as Cloudflare-protected PDF "document" downloads, so
we reuse spec_scraper's patchright browser to clear the challenge, fetch the PDF
bytes through the browser's request context, extract text with pdfminer, then let
OpenRouter turn the messy tabular text into structured rows (format-agnostic —
the same approach generate_curriculum.py uses for spec structure).

Pipeline (run on the Pi, in the scraper/ dir, with the pi-daemon venv):
  ../pi-daemon/venv/bin/python timetable_scraper.py --dry-run     # classify only
  ../pi-daemon/venv/bin/python timetable_scraper.py               # upload to Firestore
  ../pi-daemon/venv/bin/python timetable_scraper.py --level A-level

CCEA only — never any other exam board.
"""

import argparse
import asyncio
import io
import json
import re
import sys
from pathlib import Path

# Reuse the OpenRouter client + JSON repair + fuzzy matcher from the curriculum
# generator so there's one implementation of each.
from generate_curriculum import chat, extract_json, load_api_key, _norm

try:
    from patchright.async_api import async_playwright
except ImportError:
    raise SystemExit(
        'patchright not found. Use pi-daemon venv:\n'
        '  ../pi-daemon/venv/bin/python timetable_scraper.py'
    )

# ─────────────────────────────────────────────────────────────────────────────
# Config
# ─────────────────────────────────────────────────────────────────────────────

# Official CCEA timetable "document" downloads. Both per level are processed and
# their rows merged + de-duplicated, so it's safe to list provisional + final.
TIMETABLE_DOCS = {
    'GCSE': [
        'https://ccea.org.uk/document/24027',
        'https://ccea.org.uk/document/24136',
    ],
    'A-level': [
        'https://ccea.org.uk/document/24135',
        'https://ccea.org.uk/document/23625',
    ],
}

# Warm-up page per level — visiting the public listing first lets patchright clear
# the Cloudflare challenge and pick up cookies before we pull the PDF bytes.
LISTING = {
    'GCSE':    'https://ccea.org.uk/key-stage-4/gcse/timetables',
    'A-level': 'https://ccea.org.uk/post-16/gce/timetables',
}

# CCEA subject catalogue (names only) — mirrors src/data/cceaSubjects.js. Every
# timetable row must map to one of these or it's reported and skipped (we only
# store dates for subjects the app actually models). Keep in sync with the app.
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

BROWSER_UA = (
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
    '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
)

SERVICE_ACCOUNT = Path(__file__).parent.parent / 'pi-daemon' / 'serviceAccount.json'


# ─────────────────────────────────────────────────────────────────────────────
# Unit-tag parsing — must mirror src/lib/units.js parentUnit() exactly so the
# tags we store line up with the topic `unit` tags the scheduler matches against.
# ─────────────────────────────────────────────────────────────────────────────

def parent_unit(name: str) -> str | None:
    if not name:
        return None
    s = str(name).strip()
    m = re.search(r'\b(AS|A2)\s*(?:unit\s*)?(\d+)', s, re.I)
    if m:
        return f'{m.group(1).upper()} {m.group(2)}'
    m = re.match(r'^Unit\s+(\d+)', s, re.I)
    if m:
        return f'Unit {m.group(1)}'
    m = re.match(r'^(\d+)\.\d+', s)
    if m:
        return f'Unit {m.group(1)}'
    return None


def slug(s: str) -> str:
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')


def match_subject(raw: str, level: str) -> str | None:
    """Map a timetable subject string to a catalogue subject name, or None."""
    needle = _norm(raw)
    if not needle:
        return None
    names = CATALOGUE[level]
    # 1. exact normalised
    for n in names:
        if _norm(n) == needle:
            return n
    # 2. prefix either direction (handles "Sports Science" ⇄ full title)
    best, best_score = None, 0.0
    for n in names:
        ln = _norm(n)
        if ln.startswith(needle) or needle.startswith(ln):
            # prefer the longest catalogue overlap
            score = min(len(ln), len(needle)) / max(len(ln), len(needle))
            if score > best_score:
                best, best_score = n, max(best_score, 0.6 + 0.4 * score)
    if best:
        return best
    # 3. token overlap
    nw = set(needle.split())
    for n in names:
        kw = set(_norm(n).split())
        if not kw:
            continue
        score = len(nw & kw) / max(len(nw), len(kw))
        if score > best_score:
            best, best_score = n, score
    return best if best_score >= 0.5 else None


# ─────────────────────────────────────────────────────────────────────────────
# PDF fetch (browser context) + text extraction
# ─────────────────────────────────────────────────────────────────────────────

def extract_text_from_bytes(data: bytes) -> str:
    from pdfminer.high_level import extract_text_to_fp
    from pdfminer.layout import LAParams
    out = io.BytesIO()
    extract_text_to_fp(
        io.BytesIO(data), out, output_type='text', codec='utf-8',
        laparams=LAParams(line_margin=0.5, word_margin=0.1),
    )
    text = out.getvalue().decode('utf-8', errors='replace')
    text = re.sub(r'\t+', ' ', text)
    text = re.sub(r'\x0c', '\n---page---\n', text)
    return text


async def fetch_pdf_text(ctx, doc_url: str) -> str | None:
    for attempt in range(3):
        try:
            resp = await ctx.request.get(doc_url, timeout=60_000)
        except Exception as exc:
            print(f'    [warn] request failed (attempt {attempt+1}): {exc}')
            await asyncio.sleep(5 * (attempt + 1))
            continue
        body = await resp.body()
        if body[:4] == b'%PDF':
            return extract_text_from_bytes(body)
        # Cloudflare interstitial / HTML — wait and retry
        print(f'    [warn] not a PDF yet ({len(body)} bytes, status {resp.status}); retrying')
        await asyncio.sleep(8 * (attempt + 1))
    return None


# ─────────────────────────────────────────────────────────────────────────────
# AI extraction — turn messy tabular text into structured exam rows
# ─────────────────────────────────────────────────────────────────────────────

def chunk_text(text: str, limit: int = 5000) -> list[str]:
    """Split on pdfminer page breaks, grouping pages up to ~limit chars."""
    pages = text.split('---page---')
    chunks, buf = [], ''
    for p in pages:
        if len(buf) + len(p) > limit and buf:
            chunks.append(buf)
            buf = p
        else:
            buf += '\n' + p
    if buf.strip():
        chunks.append(buf)
    return chunks


def ai_extract_exams(level: str, chunk: str, api_key: str) -> list:
    prompt = f"""You are reading the official CCEA {level} examination timetable.

Extract EVERY exam sitting in the text below as JSON. One object per row.

Return ONLY valid JSON:
{{
  "exams": [
    {{
      "date": "YYYY-MM-DD",
      "session": "AM",
      "subject": "Biology",
      "unit": "Unit AS 1",
      "code": "ABY11",
      "duration": "1h 30m"
    }}
  ]
}}

Rules:
- date: full ISO date. Use the exam YEAR printed in the document.
- session: "AM" for Morning, "PM" for Afternoon.
- subject: the subject NAME only (e.g. "Biology", "Government and Politics").
  Strip any "GCE"/"GCSE"/"Advanced" prefix and any unit text.
- unit: the assessment-unit label exactly as printed (e.g. "Unit AS 1",
  "A2 2", "Unit 1"). Empty string "" if the row has no unit.
- code: the component/entry code if shown (e.g. "ABY11"), else "".
- duration: e.g. "1h 30m", or "" if absent.
- Include ALL rows. Do not invent rows that aren't in the text.

Timetable text:
{chunk[:9000]}"""
    try:
        resp = chat([{'role': 'user', 'content': prompt}], api_key, max_tokens=8000)
        data = extract_json(resp)
        rows = data.get('exams', data) if isinstance(data, dict) else data
        return rows if isinstance(rows, list) else []
    except Exception as exc:
        print(f'    [warn] extract: {exc}')
        return []


# ─────────────────────────────────────────────────────────────────────────────
# Main
# ─────────────────────────────────────────────────────────────────────────────

async def run(args):
    levels = ['GCSE', 'A-level'] if args.level == 'both' else [args.level]
    api_key = load_api_key()

    entries = {}      # doc_id -> examDates doc
    unmatched = []    # (level, raw subject, unit) for the report

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        for level in levels:
            ctx = await browser.new_context(user_agent=BROWSER_UA, locale='en-GB')
            page = await ctx.new_page()
            print(f'\n[{level}] warming up Cloudflare via {LISTING[level]}')
            try:
                await page.goto(LISTING[level], wait_until='domcontentloaded', timeout=30_000)
                await asyncio.sleep(6)
            except Exception as exc:
                print(f'  [warn] listing load: {exc}')

            for doc_url in TIMETABLE_DOCS[level]:
                print(f'  fetching {doc_url}')
                text = await fetch_pdf_text(ctx, doc_url)
                if not text:
                    print(f'    [FAIL] could not download PDF')
                    continue
                print(f'    text: {len(text)} chars')
                rows = []
                for chunk in chunk_text(text):
                    rows.extend(ai_extract_exams(level, chunk, api_key))
                print(f'    extracted {len(rows)} rows')

                for r in rows:
                    if not isinstance(r, dict):
                        continue
                    raw_subj = str(r.get('subject', '')).strip()
                    date = str(r.get('date', '')).strip()
                    if not raw_subj or not re.match(r'^\d{4}-\d{2}-\d{2}$', date):
                        continue
                    subject = match_subject(raw_subj, level)
                    unit_raw = str(r.get('unit', '')).strip()
                    unit_tag = parent_unit(unit_raw)
                    if not subject:
                        unmatched.append((level, raw_subj, unit_raw))
                        continue
                    pref = 'gcse' if level == 'GCSE' else 'alevel'
                    unit_key = slug(unit_tag) if unit_tag else 'whole'
                    did = f'{pref}_{slug(subject)}__{unit_key}'
                    # Keep the earliest sitting if a unit appears twice (provisional
                    # + final docs); earliest date is the one to revise toward.
                    doc = {
                        'level': level, 'subjectName': subject,
                        'unit': unit_tag, 'unitLabel': unit_raw or None,
                        'date': date, 'session': str(r.get('session', '')).strip().upper() or None,
                        'code': str(r.get('code', '')).strip() or None,
                        'duration': str(r.get('duration', '')).strip() or None,
                        'source': 'ccea-timetable',
                    }
                    prev = entries.get(did)
                    if not prev or date < prev['date']:
                        entries[did] = doc
            await ctx.close()
        await browser.close()

    docs = dict(sorted(entries.items()))
    print(f'\n── {len(docs)} exam-date entries '
          f'({len({d["subjectName"] for d in docs.values()})} subjects) ──')
    for did, d in docs.items():
        print(f'  {did}: {d["subjectName"]} {d["unit"] or "(whole)"} → {d["date"]} {d["session"] or ""}')

    if unmatched:
        seen = sorted(set(unmatched))
        print(f'\n── {len(seen)} unmatched timetable subjects (skipped — review) ──')
        for lvl, subj, unit in seen:
            print(f'  [{lvl}] {subj!r} {unit!r}')

    # Always write a JSON snapshot for inspection / re-upload.
    out_file = Path(args.out)
    out_file.write_text(json.dumps(list(docs.values()), indent=2, ensure_ascii=False),
                        encoding='utf-8')
    print(f'\nWrote {out_file}')

    if args.dry_run:
        print('(dry run — nothing written to Firestore)')
        return

    try:
        import firebase_admin
        from firebase_admin import credentials, firestore
    except ImportError:
        sys.exit('firebase-admin not found. Use pi-daemon venv.')
    if not SERVICE_ACCOUNT.exists():
        sys.exit(f'ERROR: {SERVICE_ACCOUNT} not found.')
    firebase_admin.initialize_app(credentials.Certificate(str(SERVICE_ACCOUNT)))
    db = firestore.client()
    ok = 0
    for did, d in docs.items():
        d = {**d, 'updatedAt': firestore.SERVER_TIMESTAMP}
        try:
            db.collection('examDates').document(did).set(d)
            ok += 1
        except Exception as exc:
            print(f'  [error] {did}: {exc}')
    print(f'Uploaded {ok}/{len(docs)} to /examDates.')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--level', choices=['GCSE', 'A-level', 'both'], default='both')
    ap.add_argument('--out', default='spec_output/exam_dates.json')
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args()
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    asyncio.run(run(args))


if __name__ == '__main__':
    main()
