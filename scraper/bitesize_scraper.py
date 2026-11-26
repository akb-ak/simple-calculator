#!/usr/bin/env python3
"""
bitesize_scraper.py — scrape BBC Bitesize GCSE CCEA subjects.

For every GCSE subject that has a CCEA exam spec on Bitesize:
  * finds the CCEA examspec page,
  * reads its units (H2 sections) and the topic articles inside each,
  * extracts all text from every topic article,
  * compiles one text file per unit:   out/{Subject}/{Unit}.txt
  * writes the unit/topic structure:   out/{Subject}/structure.json
  * and a combined curriculum file:    out/curriculum.json
    (consumed by scraper/upload_curriculum.py → Firestore /curricula,
     which the app uses to seed subject topics)

Stdlib only — no extra dependencies.

Usage:
  python bitesize_scraper.py                 # all CCEA GCSE subjects
  python bitesize_scraper.py --subject biology
  python bitesize_scraper.py --out bitesize
"""

import argparse
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

BASE = 'https://www.bbc.co.uk'
GCSE_LEVEL_URL = f'{BASE}/bitesize/levels/z98jmp3'
HEADERS = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) RevizeNAI-notes/1.0'}
DELAY = 0.6   # politeness delay between requests

# Examspec H2 sections that are navigation/marketing, not curriculum units.
NON_UNIT_H2 = {
    'all your learning in one place', 'exam practice', 'quizzes', 'links',
    'best of cbbc', 'play bitesize games', 'video playlists', 'podcasts',
    "this term's topics", 'sample exam questions', 'more from bbc bitesize',
}


def get(url: str, retries: int = 3) -> str:
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=30) as resp:
                return resp.read().decode('utf-8', 'replace')
        except Exception as exc:
            last = exc
            time.sleep(2 ** attempt)
    raise RuntimeError(f'GET {url} failed after {retries} tries: {last}')


def strip_tags(html: str) -> str:
    text = re.sub(r'<[^>]+>', '\n', html)
    text = re.sub(r'&amp;', '&', text)
    text = re.sub(r'&#x27;|&apos;', "'", text)
    text = re.sub(r'&quot;', '"', text)
    text = re.sub(r'&nbsp;', ' ', text)
    text = re.sub(r'[ \t]+', ' ', text)
    text = re.sub(r'\n\s*\n+', '\n', text)
    return text.strip()


def safe_name(s: str) -> str:
    return re.sub(r'[^\w\- ]', '', s).strip().replace('  ', ' ') or 'untitled'


# ─────────────────────────────────────────────────────────────────────────────
# Discovery
# ─────────────────────────────────────────────────────────────────────────────

def gcse_subjects() -> list[dict]:
    """[{name, url}] for every subject listed on the GCSE level page."""
    html = get(GCSE_LEVEL_URL)
    out, seen = [], set()
    for m in re.finditer(r'href="(/bitesize/subjects/\w+)"[^>]*>(.{0,300}?)</a>',
                         html, re.S):
        url = m.group(1)
        name = re.sub(r'<[^>]+>', ' ', m.group(2))
        name = re.sub(r'\s+', ' ', name).strip()
        if url in seen or not name:
            continue
        seen.add(url)
        out.append({'name': name, 'url': BASE + url})
    return out


def ccea_examspec_url(subject_page_html: str) -> str | None:
    """The CCEA examspec URL from a subject page's embedded examSpecs JSON."""
    m = re.search(
        r'\\"dataType\\":\\"examSpecs\\".*?\\"listItems\\":\[(.*?)\]',
        subject_page_html, re.S)
    blob = m.group(1) if m else subject_page_html
    sm = re.search(
        r'\\?"url\\?":\\?"(/bitesize/examspecs/\w+)\\?",\\?"id\\?":\\?"\w+\\?",'
        r'\\?"text\\?":\\?"CCEA\\?"', blob)
    if sm:
        return BASE + sm.group(1)
    # Fallback: plain anchor whose text is CCEA
    am = re.search(r'href="(/bitesize/examspecs/\w+)"[^>]*>\s*(?:<[^>]+>\s*)*CCEA\b',
                   subject_page_html)
    return BASE + am.group(1) if am else None


def examspec_units(examspec_html: str) -> list[dict]:
    """[{unit, topics: [{title, url}]}] from an examspec page.

    Units are the H2 headings; each unit's topics are the
    /bitesize/topics/*/articles/* links between it and the next H2."""
    heads = [(m.start(), re.sub(r'<[^>]+>', '', m.group(1)).strip())
             for m in re.finditer(r'<h2[^>]*>(.{0,200}?)</h2>', examspec_html, re.S)]
    units = []
    for i, (pos, title) in enumerate(heads):
        if not title or title.lower() in NON_UNIT_H2:
            continue
        end = heads[i + 1][0] if i + 1 < len(heads) else len(examspec_html)
        seg = examspec_html[pos:end]
        topics, seen = [], set()
        for am in re.finditer(
                r'href="(https?://www\.bbc\.co\.uk)?(/bitesize/topics/\w+/articles/\w+)"'
                r'[^>]*>(.{0,250}?)</a>', seg, re.S):
            url = BASE + am.group(2)
            text = re.sub(r'<[^>]+>', ' ', am.group(3))
            text = re.sub(r'\s+', ' ', text).strip()
            if url in seen or not text:
                continue
            seen.add(url)
            topics.append({'title': text, 'url': url})
        if topics:
            units.append({'unit': title, 'topics': topics})
    return units


# ─────────────────────────────────────────────────────────────────────────────
# Article text extraction
# ─────────────────────────────────────────────────────────────────────────────

# Lines that are page chrome, not notes content.
NOISE_LINES = re.compile(
    r'^(jump to|back to top|quiz time!?|test questions|more on .*|'
    r'related links|game -.*|watch:.*|video, duration.*|play .*game.*|'
    r'listen:.*|slideshow.*|image caption.*|getty images|bbc|'
    r'\d+ of \d+|next|previous)$', re.IGNORECASE)


def article_text(url: str) -> str:
    html = get(url)
    html = re.sub(r'<(script|style)[^>]*>.*?</\1>', ' ', html, flags=re.S)
    m = re.search(r'<main[^>]*>(.*?)</main>', html, re.S)
    text = strip_tags(m.group(1) if m else html)
    lines = [ln.strip() for ln in text.split('\n')]
    return '\n'.join(ln for ln in lines if ln and not NOISE_LINES.match(ln))


# ─────────────────────────────────────────────────────────────────────────────
# Main
# ─────────────────────────────────────────────────────────────────────────────

def scrape_subject(subj: dict, out_root: Path, resume: bool = False) -> dict | None:
    """Scrape one subject. Returns its curriculum entry or None (no CCEA spec)."""
    subj_dir = out_root / safe_name(subj['name'])
    if resume and (subj_dir / 'structure.json').exists():
        print(f'  [skip] {subj["name"]}')
        return json.loads((subj_dir / 'structure.json').read_text(encoding='utf-8'))

    page = get(subj['url'])
    time.sleep(DELAY)
    spec_url = ccea_examspec_url(page)
    if not spec_url:
        return None

    print(f'\n=== {subj["name"]} — {spec_url}')
    units = examspec_units(get(spec_url))
    time.sleep(DELAY)
    if not units:
        print('  (no units with topic articles found)')
        return None

    subj_dir = out_root / safe_name(subj['name'])
    subj_dir.mkdir(parents=True, exist_ok=True)

    for u in units:
        parts = [f'{subj["name"]} — {u["unit"]} (BBC Bitesize, CCEA GCSE)\n']
        for t in u['topics']:
            print(f'  [{u["unit"]}] {t["title"]}')
            try:
                body = article_text(t['url'])
            except Exception as exc:
                print(f'    [warn] {exc}')
                continue
            time.sleep(DELAY)
            parts.append(f'\n{"=" * 70}\nTOPIC: {t["title"]}\n{"=" * 70}\n{body}\n')
        (subj_dir / f'{safe_name(u["unit"])}.txt').write_text(
            '\n'.join(parts), encoding='utf-8')

    structure = {
        'subject': subj['name'],
        'level': 'GCSE',
        'board': 'CCEA',
        'source': spec_url,
        'units': [{'name': u['unit'], 'topics': [t['title'] for t in u['topics']]}
                  for u in units],
    }
    (subj_dir / 'structure.json').write_text(
        json.dumps(structure, indent=2, ensure_ascii=False), encoding='utf-8')
    return structure


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--subject', default='', help='only subjects containing this substring')
    ap.add_argument('--out', default='bitesize', help='output folder')
    ap.add_argument('--resume', action='store_true', help='skip subjects already in structure.json')
    args = ap.parse_args()

    out_root = Path(args.out)
    out_root.mkdir(parents=True, exist_ok=True)

    subjects = gcse_subjects()
    if args.subject:
        subjects = [s for s in subjects if args.subject.lower() in s['name'].lower()]
    print(f'{len(subjects)} GCSE subject(s) to check for a CCEA spec')

    curriculum = []
    for subj in subjects:
        try:
            entry = scrape_subject(subj, out_root, resume=args.resume)
            if entry:
                curriculum.append(entry)
        except Exception as exc:
            print(f'  [warn] {subj["name"]}: {exc}')

    (out_root / 'curriculum.json').write_text(
        json.dumps(curriculum, indent=2, ensure_ascii=False), encoding='utf-8')
    print(f'\nDone — {len(curriculum)} CCEA subject(s) → {out_root}/')


if __name__ == '__main__':
    main()
