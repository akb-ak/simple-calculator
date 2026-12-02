#!/usr/bin/env python3
"""
spec_scraper.py — browser-render CCEA subject pages, find + download spec PDFs,
extract raw text with pdfminer, save for the AI pass.

No parsing of the spec structure — that's all done by OpenRouter in generate_curriculum.py.

CCEA pages are Cloudflare-protected / JS-rendered; uses patchright + 5s sleep.

Needs pi-daemon venv (patchright + pdfminer via pdfplumber):
  ../pi-daemon/.venv/bin/python3 spec_scraper.py

Usage:
  python3 spec_scraper.py                     # all subjects, both levels
  python3 spec_scraper.py --subject biology
  python3 spec_scraper.py --level GCSE
  python3 spec_scraper.py --resume            # skip already-done subjects
  python3 spec_scraper.py --out spec_output
"""

import argparse
import asyncio
import io
import json
import re
import time
import urllib.request
from pathlib import Path

try:
    from patchright.async_api import async_playwright, TimeoutError as PatchTimeout
except ImportError:
    raise SystemExit(
        'patchright not found. Use pi-daemon venv:\n'
        '  ../pi-daemon/.venv/bin/python3 spec_scraper.py'
    )

CCEA_BASE = 'https://ccea.org.uk'
GCSE_BASE = CCEA_BASE + '/key-stage-4/gcse/subjects'
GCE_BASE  = CCEA_BASE + '/post-16/gce/subjects'

SUBJECTS = {
    'GCSE': [
        {'name': 'Agriculture and Land Use',               'slug': 'gcse-agriculture-and-land-use-2019'},
        {'name': 'Art and Design',                         'slug': 'gcse-art-and-design-2017'},
        {'name': 'Biology',                                'slug': 'gcse-biology-2017'},
        {'name': 'Business and Communication Systems',     'slug': 'gcse-business-and-communication-systems-2017'},
        {'name': 'Business Studies',                       'slug': 'gcse-business-studies-2017'},
        {'name': 'Chemistry',                              'slug': 'gcse-chemistry-2017'},
        {'name': 'Construction and the Built Environment', 'slug': 'gcse-construction-and-built-environment-2017'},
        {'name': 'Contemporary Crafts',                    'slug': 'gcse-contemporary-crafts-2017'},
        {'name': 'Digital Technology',                     'slug': 'gcse-digital-technology-2017'},
        {'name': 'Drama',                                  'slug': 'gcse-drama-2017'},
        {'name': 'Economics',                              'slug': 'gcse-economics-2017'},
        {'name': 'Engineering and Manufacturing',          'slug': 'gcse-engineering-and-manufacturing-2017'},
        {'name': 'English Language',                       'slug': 'gcse-english-language-2017'},
        {'name': 'English Literature',                     'slug': 'gcse-english-literature-2017'},
        {'name': 'French',                                 'slug': 'gcse-french-2017'},
        {'name': 'Further Mathematics',                    'slug': 'gcse-further-mathematics-2017'},
        {'name': 'Gaeilge',                                'slug': 'gcse-gaeilge-2017'},
        {'name': 'Geography',                              'slug': 'gcse-geography-2017'},
        {'name': 'German',                                 'slug': 'gcse-german-2017'},
        {'name': 'Government and Politics',                'slug': 'gcse-government-and-politics-2017'},
        {'name': 'Health and Social Care',                 'slug': 'gcse-health-and-social-care-2017'},
        {'name': 'History',                                'slug': 'gcse-history-2017'},
        # CCEA is inconsistent about the "home-economics" prefix: Food and
        # Nutrition really is served at gcse-food-and-nutrition-2017, but
        # Child Development 404s without it. Both verified against the live
        # subject pages — this slug was wrong, which is why the subject has
        # no spec_output/raw folder while every other mapped subject does.
        {'name': 'Home Economics: Child Development',      'slug': 'gcse-home-economics-child-development-2017'},
        {'name': 'Home Economics: Food and Nutrition',     'slug': 'gcse-food-and-nutrition-2017'},
        {'name': 'Hospitality',                            'slug': 'gcse-hospitality-2017'},
        {'name': 'Irish',                                  'slug': 'gcse-irish-2017'},
        # CCEA's URL drops the "for": gcse-learning-life-and-work-2017.
        {'name': 'Learning for Life and Work',             'slug': 'gcse-learning-life-and-work-2017'},
        {'name': 'Leisure, Travel and Tourism',            'slug': 'gcse-leisure-travel-and-tourism-2017'},
        {'name': 'Mathematics',                            'slug': 'gcse-mathematics-2017'},
        {'name': 'Motor Vehicle and Road User Studies',    'slug': 'gcse-motor-vehicle-and-road-user-studies-2017'},
        {'name': 'Moving Image Arts',                      'slug': 'gcse-moving-image-arts-2017'},
        {'name': 'Music',                                  'slug': 'gcse-music-2017'},
        {'name': 'Physical Education',                     'slug': 'gcse-physical-education-2017'},
        {'name': 'Physics',                                'slug': 'gcse-physics-2017'},
        {'name': 'Religious Studies',                      'slug': 'gcse-religious-studies-2017'},
        {'name': 'Science: Double Award',                  'slug': 'gcse-double-award-science-2017'},
        {'name': 'Science: Single Award',                  'slug': 'gcse-single-award-science-2017'},
        {'name': 'Spanish',                                'slug': 'gcse-spanish-2017'},
        {'name': 'Statistics',                             'slug': 'gcse-statistics-2017'},
        {'name': 'Technology and Design',                  'slug': 'gcse-technology-and-design-2017'},
    ],
    'A-level': [
        {'name': 'Art and Design',                                 'slug': 'gce-art-and-design-2016'},
        {'name': 'Biology',                                        'slug': 'gce-biology-2016'},
        {'name': 'Business Studies',                               'slug': 'gce-business-studies-2016'},
        {'name': 'Chemistry',                                      'slug': 'gce-chemistry-2016'},
        {'name': 'Digital Technology',                             'slug': 'gce-digital-technology-2016'},
        {'name': 'Economics',                                      'slug': 'gce-economics-2016'},
        {'name': 'English Literature',                             'slug': 'gce-english-literature-2016'},
        {'name': 'Environmental Technology',                       'slug': 'gce-environmental-technology-2016'},
        {'name': 'French',                                         'slug': 'gce-french-2016'},
        {'name': 'Further Mathematics',                            'slug': 'gce-further-mathematics-2018'},
        {'name': 'Geography',                                      'slug': 'gce-geography-2018'},
        {'name': 'German',                                         'slug': 'gce-german-2016'},
        {'name': 'Government and Politics',                        'slug': 'gce-government-and-politics-2016'},
        {'name': 'Health and Social Care',                         'slug': 'gce-health-and-social-care-2016'},
        {'name': 'History',                                        'slug': 'gce-history-2019'},
        {'name': 'Irish',                                          'slug': 'gce-irish-2016'},
        {'name': 'Life and Health Sciences',                       'slug': 'gce-life-and-health-sciences-2016'},
        {'name': 'Mathematics',                                    'slug': 'gce-mathematics-2018'},
        {'name': 'Moving Image Arts',                              'slug': 'gce-moving-image-arts-2016'},
        {'name': 'Music',                                          'slug': 'gce-music-2016'},
        {'name': 'Nutrition and Food Science',                     'slug': 'gce-nutrition-and-food-science-2016'},
        {'name': 'Performing Arts',                                'slug': 'gce-performing-arts-2016'},
        {'name': 'Physics',                                        'slug': 'gce-physics-2016'},
        {'name': 'Professional Business Services',                 'slug': 'gce-professional-business-services-2023'},
        {'name': 'Religious Studies',                              'slug': 'gce-religious-studies-2016'},
        {'name': 'Software Systems Development',                   'slug': 'gce-software-systems-development-2016'},
        {'name': 'Spanish',                                        'slug': 'gce-spanish-2016'},
        {'name': 'Sports Science and the Active Leisure Industry', 'slug': 'gce-sports-science-2016'},
        {'name': 'Technology and Design',                          'slug': 'gce-technology-and-design-2016'},
    ],
}

# Subjects whose spec PDF the page-scraping heuristic can't find (e.g. it lives
# under /downloads/docs/Specifications/ rather than linked on the subject page).
# Keyed by "<level>|<subject name>" → direct PDF URL; used instead of the browser.
SPEC_PDF_OVERRIDES = {
    'A-level|Sports Science and the Active Leisure Industry':
        'https://ccea.org.uk/downloads/docs/Specifications/GCE/'
        'GCE%20Sports%20Science%20and%20the%20Active%20Leisure%20Industry%20%282016%29/'
        'GCE%20Sports%20Science%20and%20the%20Active%20Leisure%20Industry%20%282016%29'
        '-specification-Standard_0.pdf',
}

BROWSER_UA = (
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
    '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
)
PAGE_DELAY = 0.8
INTER_SUBJECT_DELAY = 5  # seconds between subjects to avoid Cloudflare rate-limiting


async def get_spec_pdf_url(page, subject_url: str) -> str | None:
    await asyncio.sleep(PAGE_DELAY)

    for attempt in range(3):
        try:
            await page.goto(subject_url, wait_until='domcontentloaded', timeout=30_000)
        except PatchTimeout:
            return None

        await asyncio.sleep(5)  # let Cloudflare challenge clear

        title = await page.title()
        title_l = title.lower()

        if 'just a moment' in title_l:
            await asyncio.sleep(8)
            title = await page.title()
            title_l = title.lower()

        if 'restrict access' in title_l or 'access denied' in title_l:
            wait = 30 * (attempt + 1)
            print(f'    [blocked] Cloudflare restrict — wait {wait}s (attempt {attempt+1})')
            await asyncio.sleep(wait)
            await page.goto(subject_url, wait_until='domcontentloaded', timeout=30_000)
            await asyncio.sleep(8)
            title = await page.title()
            title_l = title.lower()
            if 'restrict access' in title_l or 'access denied' in title_l:
                continue  # try again

        break  # page loaded normally

    links = await page.evaluate('''() =>
        Array.from(document.querySelectorAll("a[href]"))
            .map(a => ({href: a.href, text: a.textContent.trim()}))
            .filter(l => l.href.toLowerCase().includes(".pdf"))
    ''')

    for l in links:
        h, t = l['href'].lower(), l['text'].lower()
        if ('specification' in h or 'specification' in t) and 'circular' not in h:
            return l['href']

    for l in links:
        h = l['href'].lower()
        if not any(x in h for x in ['circular', 'past', 'mark', 'support', 'sample',
                                     'report', 'resource', 'teacher', 'question']):
            return l['href']

    return links[0]['href'] if links else None


def download_and_extract_text(url: str) -> str:
    try:
        from pdfminer.high_level import extract_text_to_fp
        from pdfminer.layout import LAParams
    except ImportError:
        raise SystemExit('pdfminer not found. Use pi-daemon venv.')

    req = urllib.request.Request(url, headers={'User-Agent': BROWSER_UA})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                data = resp.read()
            break
        except Exception as exc:
            if attempt == 2:
                raise RuntimeError(f'download failed: {exc}')
            time.sleep(2 ** attempt)

    if data[:4] != b'%PDF':
        raise RuntimeError(f'not a PDF ({len(data)} bytes)')

    out = io.BytesIO()
    extract_text_to_fp(
        io.BytesIO(data), out,
        output_type='text', codec='utf-8',
        laparams=LAParams(line_margin=0.5, word_margin=0.1),
    )
    text = out.getvalue().decode('utf-8', errors='replace')
    # Normalise whitespace
    text = re.sub(r'\t+', ' ', text)
    text = re.sub(r'\x0c', '\n---page---\n', text)  # mark page breaks readably
    return text


async def scrape_subject(subj: dict, level: str, out_root: Path,
                         resume: bool, browser) -> dict | None:
    name     = subj['name']
    safe     = re.sub(r'[^\w]', '_', name.lower()).strip('_')
    subj_dir = out_root / 'raw' / f'{level.lower().replace("-","")[:5]}_{safe}'
    done     = subj_dir / 'meta.json'

    if resume and done.exists():
        print(f'  [skip] {name}')
        return json.loads(done.read_text(encoding='utf-8'))

    base_url    = GCSE_BASE if level == 'GCSE' else GCE_BASE
    subject_url = f'{base_url}/{subj["slug"]}'
    print(f'  {name}')

    # Known-good direct PDF? Skip the browser entirely (also dodges Cloudflare).
    pdf_url = SPEC_PDF_OVERRIDES.get(f'{level}|{name}')
    if pdf_url:
        print(f'    [override] {pdf_url}')
    else:
        ctx  = await browser.new_context(
            viewport={'width': 1280, 'height': 800},
            user_agent=BROWSER_UA, locale='en-GB',
        )
        page = await ctx.new_page()
        try:
            pdf_url = await get_spec_pdf_url(page, subject_url)
        finally:
            await ctx.close()

    if not pdf_url:
        print(f'    [FAIL] no spec PDF found')
        return None

    print(f'    pdf: {pdf_url}')

    try:
        text = download_and_extract_text(pdf_url)
    except Exception as exc:
        print(f'    [FAIL] {exc}')
        return None

    print(f'    text: {len(text)} chars')
    subj_dir.mkdir(parents=True, exist_ok=True)
    (subj_dir / 'spec_text.txt').write_text(text, encoding='utf-8')

    meta = {
        'subject': name, 'level': level, 'board': 'CCEA',
        'source': 'ccea-spec', 'spec_url': pdf_url,
    }
    done.write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding='utf-8')
    return meta


async def run(args):
    out_root = Path(args.out)
    out_root.mkdir(parents=True, exist_ok=True)

    levels = ['GCSE', 'A-level'] if args.level == 'both' else [args.level]
    curriculum, ok, fail = [], 0, 0

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        for level in levels:
            subjects = SUBJECTS[level]
            if args.subject:
                subjects = [s for s in subjects if args.subject.lower() in s['name'].lower()]
            print(f'\n[{level}] {len(subjects)} subject(s)\n')
            for i, subj in enumerate(subjects):
                if i > 0:
                    await asyncio.sleep(INTER_SUBJECT_DELAY)
                try:
                    entry = await scrape_subject(subj, level, out_root, args.resume, browser)
                    if entry:
                        curriculum.append(entry)
                        ok += 1
                    else:
                        fail += 1
                except Exception as exc:
                    print(f'  [ERROR] {subj["name"]}: {exc}')
                    fail += 1
        await browser.close()

    (out_root / 'curriculum_raw.json').write_text(
        json.dumps(curriculum, indent=2, ensure_ascii=False), encoding='utf-8'
    )
    print(f'\nDone -- {ok} scraped, {fail} failed')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--subject', default='')
    ap.add_argument('--level', choices=['GCSE', 'A-level', 'both'], default='both')
    ap.add_argument('--out', default='spec_output')
    ap.add_argument('--resume', action='store_true')
    args = ap.parse_args()
    asyncio.run(run(args))


if __name__ == '__main__':
    main()
