#!/usr/bin/env python3
"""
upload_local.py — process a local ccea_papers folder and write to Firestore.

Usage (on the Pi):
  python upload_local.py ~/ccea_papers
  python upload_local.py ~/ccea_papers --subject biology
  python upload_local.py ~/ccea_papers --dry-run

Folder structure expected:
  ccea_papers/
    {gcse|gce}/
      {subject-kebab}/
        past-papers/
          {series-name}/
            *.pdf
"""

import argparse
import io
import os
import re
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

import firebase_admin
from firebase_admin import credentials, firestore

sys.path.insert(0, str(Path(__file__).parent.parent / 'scraper'))
from ccea_scraper import extract_pages, parse_markscheme, parse_paper, detect_meta

# ─────────────────────────────────────────────────────────────────────────────
# Firebase init
# ─────────────────────────────────────────────────────────────────────────────

SERVICE_ACCOUNT = Path(__file__).parent / 'serviceAccount.json'

def init_firebase():
    cred = credentials.Certificate(str(SERVICE_ACCOUNT))
    firebase_admin.initialize_app(cred)
    return firestore.client()

# ─────────────────────────────────────────────────────────────────────────────
# Level / subject maps (copied from ccea_uploader.py)
# ─────────────────────────────────────────────────────────────────────────────

# App levels are 'GCSE' / 'A-level' (see src/data/cceaSubjects.js LEVELS) —
# library items with any other level string never match a student's subjects.
LEVEL_MAP = {'gcse': 'GCSE', 'gce': 'A-level'}

SUBJECT_MAP = {
    'biology': 'Biology', 'biology-from-2017': 'Biology', 'biology-legacy': 'Biology',
    'chemistry': 'Chemistry', 'chemistry-from-2017': 'Chemistry', 'chemistry-legacy': 'Chemistry',
    'physics': 'Physics', 'physics-from-2016': 'Physics', 'physics-from-2017': 'Physics', 'physics-legacy': 'Physics',
    'double-award-science': 'Science: Double Award', 'science-double-award': 'Science: Double Award',
    'science-double-award-from-2017': 'Science: Double Award',
    'single-award-science': 'Science: Single Award', 'science-single-award': 'Science: Single Award',
    'science-single-award-from-2017': 'Science: Single Award',
    'mathematics': 'Mathematics', 'mathematics-from-2018': 'Mathematics', 'mathematics-sept-2017': 'Mathematics',
    'further-mathematics': 'Further Mathematics', 'further-mathematics-from-2016': 'Further Mathematics',
    'further-mathematics-sept-2017': 'Further Mathematics',
    'english-language': 'English Language', 'english-language-sept-2017': 'English Language',
    'english-literature': 'English Literature', 'english-literature-from-2017': 'English Literature',
    'french': 'French', 'french-from-2017': 'French', 'french-legacy': 'French',
    'german': 'German', 'german-from-2017': 'German', 'german-legacy': 'German',
    'irish': 'Irish', 'irish-from-2017': 'Irish', 'irish-legacy': 'Irish',
    'spanish': 'Spanish', 'spanish-from-2017': 'Spanish', 'spanish-legacy': 'Spanish',
    'gaeilge': 'Gaeilge', 'gaeilge-from-2017': 'Gaeilge',
    'geography': 'Geography', 'geography-sept-2017': 'Geography', 'geography-legacy': 'Geography',
    'history': 'History', 'history-sept-2017': 'History', 'history-from-2019': 'History', 'history-legacy': 'History',
    'government-and-politics': 'Government and Politics', 'government-politics': 'Government and Politics',
    'government-politics-legacy': 'Government and Politics',
    'religious-studies': 'Religious Studies', 'religious-studies-legacy': 'Religious Studies',
    'religious-studies-sept-2017': 'Religious Studies',
    'economics': 'Economics', 'economics-legacy': 'Economics', 'economics-legacy-from-2017': 'Economics',
    'digital-technology': 'Digital Technology',
    'technology-and-design': 'Technology and Design', 'technology-design': 'Technology and Design',
    'technology-design-legacy': 'Technology and Design', 'technology-design-from-2017': 'Technology and Design',
    'software-systems-development': 'Software Systems Development',
    'business-studies': 'Business Studies', 'business-studies-legacy': 'Business Studies',
    'business-studies-legacy-from-2017': 'Business Studies',
    'business-and-communication-systems': 'Business and Communication Systems',
    'business-and-communication-systems-sept-2017': 'Business and Communication Systems',
    'professional-business-services': 'Professional Business Services',
    'health-and-social-care': 'Health and Social Care', 'health-social-care': 'Health and Social Care',
    'health-social-care-legacy': 'Health and Social Care',
    'health-and-social-care-double-award-legacy': 'Health and Social Care',
    'health-and-social-care-single-award-legacy': 'Health and Social Care',
    'nutrition-and-food-science': 'Nutrition and Food Science',
    'life-and-health-sciences': 'Life and Health Sciences',
    'moving-image-arts': 'Moving Image Arts', 'moving-image-arts-legacy': 'Moving Image Arts',
    'music': 'Music', 'music-legacy': 'Music', 'music-from-2017': 'Music',
    'drama': 'Drama', 'drama-legacy': 'Drama',
    'art-and-design': 'Art and Design', 'art-design': 'Art and Design',
    'physical-education': 'Physical Education', 'physical-education-legacy': 'Physical Education',
    'statistics': 'Statistics',
    'hospitality': 'Hospitality', 'hospitality-from-2017': 'Hospitality',
    'learning-for-life-and-work': 'Learning for Life and Work',
    'learning-for-life-and-work-sept-2017': 'Learning for Life and Work',
    'leisure-travel-and-tourism': 'Leisure, Travel and Tourism', 'leisure-tourism': 'Leisure, Travel and Tourism',
    'agriculture-and-land-use': 'Agriculture and Land Use',
    'construction-and-the-built-environment': 'Construction and the Built Environment',
    'construction-and-the-built-environment-sept-2017': 'Construction and the Built Environment',
    'engineering': 'Engineering and Manufacturing', 'engineering-and-manufacturing': 'Engineering and Manufacturing',
    'manufacturing': 'Engineering and Manufacturing',
    'motor-vehicle-road-user-studies': 'Motor Vehicle and Road User Studies',
    'motor-vehicle-road-user-studies-sept-2017': 'Motor Vehicle and Road User Studies',
    'home-economics-food-and-nutrition': 'Home Economics: Food and Nutrition',
    'food-and-nutrition': 'Home Economics: Food and Nutrition',
    'home-economics-child-development': 'Home Economics: Child Development',
    'home-economics-child-development-from-2017': 'Home Economics: Child Development',
    'sports-science-and-the-active-leisure-industry': 'Sports Science and the Active Leisure Industry',
    'environmental-technology': 'Environmental Technology',
    'contemporary-crafts': 'Contemporary Crafts',
}

# ─────────────────────────────────────────────────────────────────────────────
# PDF classification (same logic as ccea_uploader.py — reads page 0)
# ─────────────────────────────────────────────────────────────────────────────

def _read_page0(path: Path) -> str:
    try:
        from pdfminer.high_level import extract_text_to_fp
        out = io.BytesIO()
        with open(path, 'rb') as fp:
            extract_text_to_fp(fp, out, page_numbers=[0], output_type='text', codec='utf-8')
        return out.getvalue().decode('utf-8', errors='replace')
    except Exception:
        return ''


def _classify_pdf(text: str) -> dict:
    t = text.lower()
    is_ms = bool(re.search(r'mark\s*scheme', t))
    tier = ('Foundation' if re.search(r'foundation\s*tier', t)
            else 'Higher' if re.search(r'higher\s*tier', t) else '')
    m = re.search(r'\[([A-Z][A-Z0-9]{2,7})\]', text)
    unit_code = m.group(1) if m else ''
    m2 = re.search(r'\bUnit\s+([A-Za-z]?\d+(?:\s+[A-Za-z]\w*)*)', text)
    unit_str = ('Unit ' + m2.group(1).strip()) if m2 else ''
    sub_science = None
    if re.search(r'double\s*award', t):
        for sci in ('Biology', 'Chemistry', 'Physics'):
            if sci.lower() in t:
                sub_science = sci
                break
    return {'is_ms': is_ms, 'tier': tier, 'unit_code': unit_code,
            'unit_str': unit_str, 'sub_science': sub_science}


def _year_from_series(name: str) -> str:
    m = re.search(r'(\d{4})', name)
    return m.group(1) if m else 'Unknown'


def doc_id(level, subject, year, unit):
    raw = f'{level}_{subject}_{year}_{unit}'
    return re.sub(r'[^a-z0-9_]', '-', raw.lower())[:100]

# ─────────────────────────────────────────────────────────────────────────────
# Walk folder and build pairs list
# ─────────────────────────────────────────────────────────────────────────────

def build_pairs(root: Path, subject_filter: str = '') -> list[dict]:
    pairs = []
    for level_dir in sorted(root.iterdir()):
        if not level_dir.is_dir():
            continue
        level = LEVEL_MAP.get(level_dir.name.lower())
        if not level:
            print(f'  [skip] unknown level dir: {level_dir.name}')
            continue

        for subj_dir in sorted(level_dir.iterdir()):
            if not subj_dir.is_dir():
                continue
            subject_name = SUBJECT_MAP.get(subj_dir.name)
            if not subject_name:
                print(f'  [skip] unknown subject: {level_dir.name}/{subj_dir.name}')
                continue
            if subject_filter and subject_filter.lower() not in subject_name.lower():
                continue

            papers_root = subj_dir / 'past-papers'
            if not papers_root.is_dir():
                papers_root = subj_dir / 'past_papers'
            if not papers_root.is_dir():
                print(f'  [skip] no past-papers dir: {subj_dir}')
                continue

            for series_dir in sorted(papers_root.iterdir()):
                if not series_dir.is_dir():
                    continue
                year = _year_from_series(series_dir.name)
                pdfs = sorted(series_dir.glob('*.pdf'))
                if not pdfs:
                    continue

                qps, mss = {}, {}
                for pdf in pdfs:
                    text = _read_page0(pdf)
                    if not text.strip():
                        print(f'    [warn] unreadable: {pdf.name}')
                        continue
                    meta = _classify_pdf(text)
                    meta['path'] = pdf
                    key = meta['unit_code'] or (f"{meta['unit_str']}|{meta['tier']}" if meta['unit_str'] else None)
                    if not key:
                        print(f'    [warn] no unit key: {pdf.name}')
                        continue
                    (mss if meta['is_ms'] else qps)[key] = meta

                for key, qp in qps.items():
                    ms = mss.get(key)
                    pairs.append({
                        'level':        level,
                        'subject_name': subject_name,
                        'year':         year,
                        'unit':         qp['unit_str'] or key,
                        'unit_code':    qp['unit_code'],
                        'tier':         qp['tier'],
                        'sub_science':  qp['sub_science'],
                        'qp_path':      qp['path'],
                        'ms_path':      ms['path'] if ms else None,
                    })
    return pairs

# ─────────────────────────────────────────────────────────────────────────────
# Extract and upload
# ─────────────────────────────────────────────────────────────────────────────

# ─────────────────────────────────────────────────────────────────────────────
# Question snapshots → Cloudflare R2
#
# Each question gets a pixel-perfect crop of its printed region in the original
# paper, uploaded through the same Worker the web admin uses (workers/
# upload-image.js). The app then shows the real paper — diagrams, tables and
# formatting included — instead of relying on text reconstruction, and
# isImageQuestion() stops filtering diagram questions out for students.
#
# Config: R2_WORKER_URL + R2_UPLOAD_SECRET env vars, or r2_config.json next to
# this script: {"workerUrl": "...", "secret": "..."}. Unconfigured → skipped.
# ─────────────────────────────────────────────────────────────────────────────

import json
import urllib.request


def _r2_config():
    url = os.environ.get('R2_WORKER_URL', '')
    secret = os.environ.get('R2_UPLOAD_SECRET', '')
    if not url:
        cfg_path = Path(__file__).parent / 'r2_config.json'
        if cfg_path.exists():
            try:
                cfg = json.loads(cfg_path.read_text())
                url, secret = cfg.get('workerUrl', ''), cfg.get('secret', '')
            except Exception as exc:
                print(f'  [warn] bad r2_config.json: {exc}')
    return url, secret


R2_URL, R2_SECRET = _r2_config()
SNAPSHOT_DPI = 144   # 2× print resolution — crisp on phone screens


def upload_image(data: bytes, content_type: str = 'image/webp') -> str:
    last_exc = None
    for attempt in range(3):
        try:
            req = urllib.request.Request(
                R2_URL, data=data, method='POST',
                headers={'Content-Type': content_type,
                         'Authorization': f'Bearer {R2_SECRET}'})
            with urllib.request.urlopen(req, timeout=60) as resp:
                return json.loads(resp.read())['url']
        except Exception as exc:
            last_exc = exc
            import time
            time.sleep(2 ** attempt)
    raise RuntimeError(f'image upload failed after 3 tries: {last_exc}')


def _render_regions(pdf, regions) -> bytes | None:
    """Render a question's page regions and stack them into one WebP image."""
    from PIL import Image
    crops = []
    for r in regions:
        if r['page'] >= len(pdf.pages):
            continue
        page = pdf.pages[r['page']]
        y0 = max(0.0, float(r['y0']))
        y1 = min(float(page.height), float(r['y1']))
        if y1 - y0 < 8:
            continue
        # Trim the right edge: xtrapapers stamps a watermark column there and
        # CCEA never prints content in the outer 30pt margin.
        x1 = max(100.0, float(page.width) - 30)
        im = page.crop((0, y0, x1, y1)) \
                 .to_image(resolution=SNAPSHOT_DPI).original.convert('RGB')
        crops.append(im)
    if not crops:
        return None
    if len(crops) == 1:
        combined = crops[0]
    else:
        w = max(c.width for c in crops)
        combined = Image.new('RGB', (w, sum(c.height for c in crops)), 'white')
        y = 0
        for c in crops:
            combined.paste(c, (0, y))
            y += c.height
    buf = io.BytesIO()
    try:
        combined.save(buf, 'WEBP', quality=80, method=4)
    except Exception:
        buf = io.BytesIO()
        combined.save(buf, 'JPEG', quality=82)
        return buf.getvalue(), 'image/jpeg'
    return buf.getvalue()


def attach_question_images(qp_path, questions) -> int:
    """Render + upload a snapshot per question; sets imageUrl/imageIsFull.
    Always strips the internal 'regions' key. Returns count attached.
    Failures degrade gracefully (question simply keeps text-only display)."""
    attached = 0
    if not R2_URL:
        for q in questions:
            q.pop('regions', None)
        return 0
    import pdfplumber
    with pdfplumber.open(str(qp_path)) as pdf:
        for q in questions:
            regions = q.pop('regions', None)
            if not regions:
                continue
            try:
                data = _render_regions(pdf, regions)
                if not data:
                    continue
                ctype = 'image/webp'
                if isinstance(data, tuple):
                    data, ctype = data
                q['imageUrl'] = upload_image(data, ctype)
                q['imageIsFull'] = True   # snapshot shows the whole question
                attached += 1
            except Exception as exc:
                print(f'    [warn] snapshot failed for Q{q.get("n")}: {exc}')
    return attached


# Firestore caps documents at 1 MiB; the web admin uses the same 950 KB guard
# (src/lib/library.js MAX_BYTES) so stay consistent with it.
MAX_DOC_BYTES = 950_000


def _unit_no(unit: str):
    m = re.search(r'(\d+)', unit or '')
    return int(m.group(1)) if m else None


def build_library_doc(pair: dict, questions: list, meta: dict) -> dict:
    """Build a /library document in the exact shape the web app consumes
    (see DataContext.startBulkUpload + libraryMatchesSubject):
    kind/subjectName/level/tier/subSubject at top level, questions inside
    payload. Anything else is invisible to students."""
    subject = pair['subject_name']
    level   = pair['level']
    tier    = pair.get('tier') or None
    year    = str(pair.get('year') or '') or None
    unit    = pair.get('unit') or None
    sub_sci = pair.get('sub_science') or None

    title_bits = [subject]
    if unit:
        title_bits.append(unit)
    if tier:
        title_bits.append(f'{tier} tier')
    title = ' · '.join(title_bits) + (f' ({year})' if year else '')

    # Internal extraction keys must never reach Firestore.
    for q in questions:
        q.pop('regions', None)

    marks = sum(q.get('marks', 0) for q in questions)
    meta  = {**(meta or {}), 'subject': subject, 'level': level,
             'tier': tier, 'subjectMode': 'ai'}

    return {
        'kind':        'paper',
        'subjectName': subject,
        'level':       level,
        'tier':        tier,
        'subSubject':  sub_sci,
        'year':        year,
        'unit':        unit,
        'unitNo':      _unit_no(unit) or (meta.get('unitNo') if isinstance(meta.get('unitNo'), int) else None),
        'title':       title,
        'payload':     {'meta': meta, 'questions': questions},
        'qCount':      len(questions),
        'marks':       marks,
        'audioUrl':    None,
        'createdBy':   'pi-daemon',
        'createdAt':   firestore.SERVER_TIMESTAMP,
        'updatedAt':   firestore.SERVER_TIMESTAMP,
    }


def doc_size_ok(doc: dict) -> tuple[bool, int]:
    """Approximate the serialized size (timestamps excluded — negligible)."""
    import json as _json
    payload = {k: v for k, v in doc.items() if k not in ('createdAt', 'updatedAt')}
    size = len(_json.dumps(payload, ensure_ascii=False).encode('utf-8'))
    return size <= MAX_DOC_BYTES, size


def process_pair(pair: dict, db, force: bool) -> str:
    try:
        did = doc_id(pair['level'], pair['subject_name'], pair['year'], pair['unit'])
        ref = db.collection('library').document(did)
        if not force and ref.get().exists:
            return 'skip'

        qp_pages = extract_pages(str(pair['qp_path']))
        ms_pages = extract_pages(str(pair['ms_path'])) if pair['ms_path'] else []
        ms       = parse_markscheme(ms_pages)
        questions = parse_paper(qp_pages, ms)

        args = SimpleNamespace(subject=pair['subject_name'], level=pair['level'],
                               tier=pair.get('tier', ''), code=None)
        meta = detect_meta(ms_pages or qp_pages, args)

        if not questions:
            return 'error: 0 questions extracted'

        n_images = attach_question_images(pair['qp_path'], questions)

        doc = build_library_doc(pair, questions, meta)
        ok, size = doc_size_ok(doc)
        if not ok:
            return f'error: too large ({size // 1024} KB > {MAX_DOC_BYTES // 1024} KB)'

        ref.set(doc)
        return f'ok ({len(questions)} questions, {n_images} snapshots)'
    except Exception as exc:
        return f'error: {type(exc).__name__}: {exc}'

# ─────────────────────────────────────────────────────────────────────────────
# Main
# ─────────────────────────────────────────────────────────────────────────────

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('folder', help='Path to ccea_papers folder')
    ap.add_argument('--subject', default='', help='Only subjects matching this substring')
    ap.add_argument('--dry-run', action='store_true', help='List pairs without uploading')
    ap.add_argument('--force', action='store_true', help='Re-upload even if already in Firestore')
    args = ap.parse_args()

    root = Path(args.folder).expanduser().resolve()
    if not root.is_dir():
        print(f'ERROR: {root} is not a directory')
        sys.exit(1)

    print(f'Scanning {root}…')
    pairs = build_pairs(root, args.subject)
    print(f'Found {len(pairs)} QP/MS pairs')

    if args.dry_run:
        for p in pairs:
            ms = p["ms_path"].name if p["ms_path"] else '(no MS)'
            print(f'  {p["level"]} / {p["subject_name"]} / {p["year"]} / {p["unit"]} — {p["qp_path"].name} + {ms}')
        return

    if R2_URL:
        print('Question snapshots: ON (uploading to R2)')
    else:
        print('Question snapshots: OFF — set R2_WORKER_URL/R2_UPLOAD_SECRET or '
              'create r2_config.json to render original-paper images')

    db = init_firebase()
    ok = skip = error = 0
    failures = []
    for i, pair in enumerate(pairs, 1):
        label = f'{pair["subject_name"]} {pair["year"]} {pair["unit"]}'
        result = process_pair(pair, db, args.force)
        status = result.split(' ')[0].rstrip(':')
        print(f'  [{i}/{len(pairs)}] {label} → {result}', flush=True)
        if status == 'ok':
            ok += 1
        elif status == 'skip':
            skip += 1
        else:
            error += 1
            failures.append((label, pair['qp_path'].name, result))

    print(f'\nDone. ok={ok} skip={skip} error={error}')
    if failures:
        print(f'\nFailures ({len(failures)}):')
        for label, fname, result in failures:
            print(f'  {label} [{fname}] → {result}')


if __name__ == '__main__':
    main()
