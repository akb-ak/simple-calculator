#!/usr/bin/env python3
"""
factfile_scraper.py — CCEA support pages → Fact File PDFs → AI flashcard decks.

For each GCSE/A-level subject:
  1. Navigates to /support with patchright (Cloudflare bypass)
  2. Clicks the "Fact Files" tab and collects PDF links
  3. Downloads each PDF and extracts text with pdfminer
  4. Calls OpenRouter to generate structured flashcard decks
  5. Saves factfiles/flashcard_decks.json

Then upload with:
  upload_spec_curriculum.py --decks-only \\
    --decks-input factfiles/flashcard_decks.json --source factfiles

Usage:
  python3 factfile_scraper.py --test --subject biology   # one PDF, print cards, exit
  python3 factfile_scraper.py --subject biology          # all fact files for one subject
  python3 factfile_scraper.py --level GCSE --resume      # all GCSE, skip done
  python3 factfile_scraper.py                            # everything
  python3 factfile_scraper.py --no-upload                # skip Firestore upload

Needs pi-daemon venv:
  ../pi-daemon/.venv/bin/python3 factfile_scraper.py
"""

import argparse
import asyncio
import io
import json
import os
import re
import sys
import time
import urllib.request
from pathlib import Path

try:
    from patchright.async_api import async_playwright, TimeoutError as PatchTimeout
except ImportError:
    raise SystemExit(
        'patchright not found. Use pi-daemon venv:\n'
        '  ../pi-daemon/.venv/bin/python3 factfile_scraper.py'
    )

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------

CCEA_BASE    = 'https://ccea.org.uk'
GCSE_BASE    = CCEA_BASE + '/key-stage-4/gcse/subjects'
GCE_BASE     = CCEA_BASE + '/post-16/gce/subjects'
OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'
BROWSER_UA   = (
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
    '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
)

PAGE_DELAY          = 5    # seconds after page load for Cloudflare to settle
INTER_SUBJECT_DELAY = 6    # between subjects
CALL_DELAY          = 3    # between OpenRouter calls
MAX_PDF_CHARS       = 7000 # truncate very long PDFs
MIN_PDF_CHARS       = 80   # skip PDFs with almost no extractable text

FREE_MODELS = [
    'google/gemma-4-31b-it:free',
    'nvidia/nemotron-3-super-120b-a12b:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'openrouter/free',
]

# PDF links containing these strings are not fact files
PDF_EXCLUDE = [
    'specification', 'scheme-of-work', 'mark-scheme', 'question-paper',
    'past-paper', 'circular', 'report', 'teacher', 'sams', 'sample-assessment',
    'examiners-report',
]

# Subjects that have GCSE fact files (not all subjects do)
SUBJECTS = {
    'GCSE': [
        {'name': 'Agriculture and Land Use',               'slug': 'gcse-agriculture-and-land-use-2019'},
        {'name': 'Art and Design',                         'slug': 'gcse-art-and-design-2017'},
        {'name': 'Biology',                                'slug': 'gcse-biology-2017'},
        {'name': 'Business and Communication Systems',     'slug': 'gcse-business-and-communication-systems-2017'},
        {'name': 'Business Studies',                       'slug': 'gcse-business-studies-2017'},
        {'name': 'Chemistry',                              'slug': 'gcse-chemistry-2017'},
        {'name': 'Construction and the Built Environment', 'slug': 'gcse-construction-and-built-environment-2017'},
        {'name': 'Digital Technology',                     'slug': 'gcse-digital-technology-2017'},
        {'name': 'Economics',                              'slug': 'gcse-economics-2017'},
        {'name': 'English Language',                       'slug': 'gcse-english-language-2017'},
        {'name': 'English Literature',                     'slug': 'gcse-english-literature-2017'},
        {'name': 'French',                                 'slug': 'gcse-french-2017'},
        {'name': 'Geography',                              'slug': 'gcse-geography-2017'},
        {'name': 'German',                                 'slug': 'gcse-german-2017'},
        {'name': 'History',                                'slug': 'gcse-history-2017'},
        {'name': 'Home Economics: Food and Nutrition',     'slug': 'gcse-food-and-nutrition-2017'},
        {'name': 'Irish',                                  'slug': 'gcse-irish-2017'},
        {'name': 'Mathematics',                            'slug': 'gcse-mathematics-2017'},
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
        {'name': 'Biology',            'slug': 'gce-biology-2016'},
        {'name': 'Business Studies',   'slug': 'gce-business-studies-2016'},
        {'name': 'Chemistry',          'slug': 'gce-chemistry-2016'},
        {'name': 'Digital Technology', 'slug': 'gce-digital-technology-2016'},
        {'name': 'Economics',          'slug': 'gce-economics-2016'},
        {'name': 'Geography',          'slug': 'gce-geography-2018'},
        {'name': 'History',            'slug': 'gce-history-2019'},
        {'name': 'Mathematics',        'slug': 'gce-mathematics-2018'},
        {'name': 'Physics',            'slug': 'gce-physics-2016'},
        {'name': 'Religious Studies',  'slug': 'gce-religious-studies-2016'},
    ],
}


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def slug(s: str) -> str:
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')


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
# PDF text extraction
# ---------------------------------------------------------------------------

def extract_pdf_text(pdf_bytes: bytes) -> str:
    try:
        from pdfminer.high_level import extract_text_to_fp
        from pdfminer.layout import LAParams
    except ImportError:
        raise SystemExit('pdfminer not found — use pi-daemon venv.')

    out = io.BytesIO()
    extract_text_to_fp(
        io.BytesIO(pdf_bytes), out,
        output_type='text', codec='utf-8',
        laparams=LAParams(line_margin=0.4, word_margin=0.1),
    )
    text = out.getvalue().decode('utf-8', errors='replace')
    # normalise whitespace, mark page breaks
    text = re.sub(r'\t+', ' ', text)
    text = re.sub(r'\x0c', '\n--- page ---\n', text)
    text = re.sub(r'\n{3,}', '\n\n', text)
    return text.strip()


def download_pdf(url: str) -> bytes:
    req = urllib.request.Request(url, headers={'User-Agent': BROWSER_UA})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                data = resp.read()
            if data[:4] != b'%PDF':
                raise RuntimeError(f'response is not a PDF ({len(data)} bytes)')
            return data
        except Exception as exc:
            if attempt == 2:
                raise RuntimeError(f'download failed: {exc}')
            time.sleep(2 ** attempt)


# ---------------------------------------------------------------------------
# Patchright: discover fact file PDF links on the support page
# ---------------------------------------------------------------------------

async def _cf_wait(page) -> None:
    """Wait out a Cloudflare challenge."""
    for _ in range(4):
        title = (await page.title()).lower()
        if 'moment' not in title and 'denied' not in title:
            return
        await asyncio.sleep(10)


async def discover_factfile_urls(page, subject_url: str) -> list[dict]:
    """Return [{name, url}] of fact file PDFs for this subject."""
    support_url = subject_url.rstrip('/') + '/support'

    for attempt in range(3):
        try:
            await page.goto(support_url, wait_until='domcontentloaded', timeout=35_000)
        except PatchTimeout:
            if attempt == 2:
                return []
            continue

        await asyncio.sleep(PAGE_DELAY)
        await _cf_wait(page)

        # Try to click the "Fact Files" tab to activate that section
        try:
            fact_tab = page.locator('a:has-text("Fact File")').first
            if await fact_tab.count():
                await fact_tab.click()
                await asyncio.sleep(2)
        except Exception:
            pass

        # Strategy 1: walk up from the "Fact Files" heading to find PDF links in that section
        pdfs = await page.evaluate(r'''() => {
            const results = [];
            const seen = new Set();

            // Find elements whose text mentions "Fact File"
            const candidates = Array.from(
                document.querySelectorAll('a, h2, h3, h4, button, li, div, span')
            ).filter(el =>
                /fact files?/i.test(el.textContent.trim()) &&
                el.textContent.trim().length < 80
            );

            for (const h of candidates) {
                // Walk up at most 6 levels to find a container with PDF links
                let node = h;
                for (let i = 0; i < 6; i++) {
                    node = node.parentElement;
                    if (!node) break;
                    const pdfLinks = Array.from(node.querySelectorAll('a[href]'))
                        .filter(a => /\.pdf(\?|$)/i.test(a.href));
                    if (pdfLinks.length) {
                        pdfLinks.forEach(a => {
                            if (!seen.has(a.href)) {
                                seen.add(a.href);
                                results.push({
                                    url:  a.href,
                                    name: a.textContent.trim() || a.href.split('/').pop(),
                                });
                            }
                        });
                        break;
                    }
                }
                if (results.length) break;
            }
            return results;
        }''')

        # Strategy 2 fallback: all visible PDFs on the page, filtered by URL
        if not pdfs:
            pdfs = await page.evaluate(r'''() =>
                Array.from(document.querySelectorAll('a[href]'))
                    .filter(a => /\.pdf(\?|$)/i.test(a.href) && a.offsetParent !== null)
                    .map(a => ({
                        url:  a.href,
                        name: a.textContent.trim() || a.href.split('/').pop(),
                    }))
            ''')
            pdfs = [
                p for p in pdfs
                if not any(x in p['url'].lower() for x in PDF_EXCLUDE)
            ]

        if pdfs:
            # Deduplicate
            seen_urls = set()
            out = []
            for p in pdfs:
                if p['url'] not in seen_urls:
                    seen_urls.add(p['url'])
                    out.append(p)
            return out

        # Retry if nothing found yet (maybe CF was still loading)
        if attempt < 2:
            await asyncio.sleep(10)

    return []


# ---------------------------------------------------------------------------
# OpenRouter: generate flashcard decks from fact file text
# ---------------------------------------------------------------------------

PROMPT_TEMPLATE = '''\
You are generating GCSE revision flashcards from an official CCEA fact file PDF.

Subject: {subject}
File: {pdf_name}

The fact file organises content into sections (units/topics). Identify those sections \
from the headings and bullet points, then create a flashcard deck for each section.

CARD RULES:
1. One specific fact per card — never combine two separate points.
2. Front: a precise question that cannot be answered by guessing. Avoid "What is important about X?"
3. Back: the direct answer in 1–2 sentences of plain prose. No bullet points. Start with \
the substance, not "It is…" or "This is…".
4. Turn EVERY distinct bullet-point fact into its own card.
5. Include any key numbers, equations, or units verbatim in the relevant card.
6. Vary question type across the deck:
   • Define [term].
   • What is the function / role of [X]?
   • What causes [phenomenon]?
   • What is the difference between [X] and [Y]?
   • Describe the process of [X].
   • State the stages / products / types of [X].
   • Give an example of [X].
   • State the equation for [X].
   • Why is [X] important for [Y]?
7. Do NOT open more than 2 cards with the same word.
8. Skip page numbers, footers, headers, and garbled text from diagrams.

STRUCTURE RULES:
• Use the EXACT heading/sub-heading text from the document as "unit" and "topic" values.
• If a section has sub-sections: "unit" = parent heading, "topic" = sub-heading.
• If the document is a single topic with no sub-sections: "unit" = document title or \
  subject name, "topic" = same as unit.
• Produce one array element per logical section — a single file may yield 1 deck or several.

CONTENT:
{text}

Respond with ONLY a JSON array — no explanation, no markdown fences, no trailing text:
[
  {{
    "unit":  "exact heading from the document",
    "topic": "exact sub-heading, or same as unit if none",
    "cards": [
      {{"front": "...", "back": "..."}}
    ]
  }}
]'''


def ai_call(api_key: str, prompt: str) -> str:
    last_err = None
    for model in FREE_MODELS:
        body = json.dumps({
            'model': model,
            'messages': [{'role': 'user', 'content': prompt}],
            'max_tokens': 3000,
            'temperature': 0.3,
        }).encode()
        req = urllib.request.Request(
            OPENROUTER_URL, data=body,
            headers={
                'Authorization':  f'Bearer {api_key}',
                'Content-Type':   'application/json',
                'HTTP-Referer':   'https://revizenai.com',
                'X-Title':        'RevizeNAI Flashcard Generator',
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
                    wait = 15 * (attempt + 1)
                    print(f'\n      [{model}] {e.code} — waiting {wait}s', end='', flush=True)
                    time.sleep(wait)
                elif e.code in (400, 401, 403):
                    last_err = f'{model}: HTTP {e.code}'
                    break
                else:
                    last_err = f'{model}: HTTP {e.code}'
                    time.sleep(5)
            except Exception as exc:
                last_err = f'{model}: {exc}'
                time.sleep(5)
    raise RuntimeError(f'All models failed. Last: {last_err}')


def parse_decks(raw: str) -> list[dict]:
    """Extract [{unit, topic, cards:[{front,back}]}] from AI response."""
    text = re.sub(r'^```[a-zA-Z]*\s*', '', raw.strip(), flags=re.M)
    text = re.sub(r'\s*```$', '', text.strip(), flags=re.M)
    text = text.strip()
    m = re.search(r'\[.*\]', text, re.S)
    if m:
        text = m.group(0)
    try:
        items = json.loads(text)
    except json.JSONDecodeError:
        return []

    decks = []
    for item in items:
        if not isinstance(item, dict):
            continue
        unit  = str(item.get('unit',  '') or '').strip()
        topic = str(item.get('topic', '') or '').strip()
        cards_raw = item.get('cards', [])
        if not unit or not isinstance(cards_raw, list):
            continue
        cards = [
            c for c in cards_raw
            if isinstance(c, dict)
            and isinstance(c.get('front'), str) and c['front'].strip()
            and isinstance(c.get('back'),  str) and c['back'].strip()
        ]
        if cards:
            decks.append({'unit': unit, 'topic': topic or unit, 'cards': cards})
    return decks


def build_card_objects(subject: str, level: str, pdf_name: str, decks: list[dict]) -> list[dict]:
    """Attach stable IDs, unit/topic labels, and metadata to each card."""
    out = []
    pdf_slug = slug(re.sub(r'\.pdf$', '', pdf_name, flags=re.I))
    subj_slug = slug(subject)

    for deck in decks:
        unit_slug  = slug(deck['unit'])
        topic_slug = slug(deck['topic'])
        id_prefix  = f'{slug(level)}_factfile_{subj_slug}_{pdf_slug}_{unit_slug}_{topic_slug}'

        cards = [
            {
                'id':    f'{id_prefix}_{i:03d}',
                'front': c['front'].strip(),
                'back':  c['back'].strip(),
                'unit':  deck['unit'],
                'topic': deck['topic'],
                'tier':  None,
            }
            for i, c in enumerate(deck['cards'])
        ]
        out.append({
            'subject': subject,
            'level':   level,
            'unit':    deck['unit'],
            'topic':   deck['topic'],
            'cards':   cards,
        })
    return out


# ---------------------------------------------------------------------------
# Progress helpers
# ---------------------------------------------------------------------------

def load_progress(path: Path) -> dict:
    if path.exists():
        try:
            return json.loads(path.read_text(encoding='utf-8'))
        except Exception:
            pass
    return {}


def save_progress(path: Path, data: dict):
    path.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')


# ---------------------------------------------------------------------------
# Test mode output
# ---------------------------------------------------------------------------

def print_test_report(subject: str, pdf_name: str, text: str, raw_ai: str, decks: list[dict]):
    W = 80
    print('\n' + '=' * W)
    print(f' TEST RESULT: {subject}  —  {pdf_name}')
    print('=' * W)

    print(f'\n--- EXTRACTED TEXT (first 600 chars) ---')
    print(text[:600].replace('\n', ' ').strip())
    print('...' if len(text) > 600 else '')

    print(f'\n--- AI RAW RESPONSE (first 400 chars) ---')
    print(raw_ai[:400])
    print('...' if len(raw_ai) > 400 else '')

    total_cards = sum(len(d['cards']) for d in decks)
    print(f'\n--- FLASHCARD PREVIEW ({total_cards} cards across {len(decks)} deck(s)) ---')

    n = 0
    for deck in decks:
        print(f'\n  [{deck["unit"]}] › {deck["topic"]}')
        for card in deck['cards']:
            n += 1
            print(f'\n  {n}. Q: {card["front"]}')
            print(f'     A: {card["back"]}')

    print('\n' + '=' * W)
    print(f' {len(decks)} deck(s) · {total_cards} cards total')
    print('=' * W + '\n')


# ---------------------------------------------------------------------------
# Core pipeline: one subject
# ---------------------------------------------------------------------------

async def process_subject(
    subj: dict, level: str, page,
    api_key: str, out_root: Path,
    progress: dict, progress_file: Path,
    resume: bool, test_mode: bool,
) -> list[dict]:
    name = subj['name']
    base = GCSE_BASE if level == 'GCSE' else GCE_BASE
    subject_url = f'{base}/{subj["slug"]}'

    print(f'\n=== {name} ({level}) ===')
    pdf_links = await discover_factfile_urls(page, subject_url)

    if not pdf_links:
        print('  [skip] no fact file PDFs found on support page')
        return []

    print(f'  Found {len(pdf_links)} fact file PDF(s)')
    subject_decks = []

    for link in pdf_links:
        pdf_url  = link['url']
        pdf_name = link['name'] or pdf_url.split('/')[-1]
        prog_key = f'{slug(name)}__{slug(pdf_name)}'

        if resume and prog_key in progress:
            print(f'  [done] {pdf_name}')
            subject_decks.extend(progress[prog_key])
            continue

        print(f'  {pdf_name} ... ', end='', flush=True)

        # Download + extract
        try:
            pdf_bytes = download_pdf(pdf_url)
            text = extract_pdf_text(pdf_bytes)
        except Exception as exc:
            print(f'[ERROR downloading] {exc}')
            continue

        if len(text) < MIN_PDF_CHARS:
            print(f'[skip — only {len(text)} chars extracted]')
            continue

        text_truncated = text[:MAX_PDF_CHARS]

        # AI call
        prompt = PROMPT_TEMPLATE.format(
            subject=name,
            pdf_name=pdf_name,
            text=text_truncated,
        )
        try:
            raw_ai = ai_call(api_key, prompt)
        except Exception as exc:
            print(f'[ERROR AI] {exc}')
            continue

        raw_decks = parse_decks(raw_ai)
        if not raw_decks:
            print('[WARN] could not parse any decks from AI response')
            if test_mode:
                print('\n--- RAW AI RESPONSE ---')
                print(raw_ai[:1000])
            continue

        card_decks = build_card_objects(name, level, pdf_name, raw_decks)
        total = sum(len(d['cards']) for d in card_decks)
        print(f'{total} cards in {len(card_decks)} deck(s)')

        if test_mode:
            print_test_report(name, pdf_name, text, raw_ai, raw_decks)
            return card_decks  # exit after first PDF in test mode

        # Save progress after each PDF
        progress[prog_key] = card_decks
        save_progress(progress_file, progress)
        subject_decks.extend(card_decks)

        time.sleep(CALL_DELAY)

    return subject_decks


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

async def run(args):
    out_root      = Path(args.out)
    out_root.mkdir(parents=True, exist_ok=True)
    progress_file = out_root / '.progress.json'
    decks_file    = out_root / 'flashcard_decks.json'

    api_key = load_api_key()

    levels = [args.level] if args.level != 'both' else ['GCSE', 'A-level']
    subjects_to_run = []
    for level in levels:
        for subj in SUBJECTS.get(level, []):
            if args.subject and args.subject.lower() not in subj['name'].lower():
                continue
            subjects_to_run.append((subj, level))

    if not subjects_to_run:
        sys.exit(f'No subjects matched --subject "{args.subject}"')

    print(f'{len(subjects_to_run)} subject(s) to process')
    if args.test:
        print('TEST MODE — will process the first fact file found and exit\n')

    progress  = load_progress(progress_file) if args.resume else {}
    all_decks = []

    # Re-inflate already-done decks when resuming
    if args.resume:
        for decks in progress.values():
            if isinstance(decks, list):
                all_decks.extend(decks)

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        ctx     = await browser.new_context(
            viewport={'width': 1280, 'height': 800},
            user_agent=BROWSER_UA, locale='en-GB',
        )
        page    = await ctx.new_page()

        for i, (subj, level) in enumerate(subjects_to_run):
            if i > 0:
                await asyncio.sleep(INTER_SUBJECT_DELAY)

            decks = await process_subject(
                subj, level, page,
                api_key, out_root,
                progress, progress_file,
                args.resume, args.test,
            )
            all_decks.extend(decks)

            if args.test and decks:
                break

        await browser.close()

    if args.test:
        print('Test complete. Review the cards above, then run without --test to process all subjects.')
        return

    decks_file.write_text(
        json.dumps(all_decks, indent=2, ensure_ascii=False),
        encoding='utf-8',
    )
    total_cards = sum(len(d['cards']) for d in all_decks)
    print(f'\nDone — {len(all_decks)} deck(s), {total_cards} cards → {decks_file}')

    if not args.no_upload:
        print('\nUploading to Firestore...')
        import subprocess
        result = subprocess.run([
            sys.executable,
            str(Path(__file__).parent / 'upload_spec_curriculum.py'),
            '--decks-only',
            '--decks-input', str(decks_file),
            '--source', 'factfiles',
        ])
        if result.returncode != 0:
            print('[WARN] Upload exited with errors — check output above.')
    else:
        print(f'\nSkipping upload (--no-upload). To upload manually:')
        print(f'  python3 upload_spec_curriculum.py --decks-only '
              f'--decks-input {decks_file} --source factfiles')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--subject',   default='',     help='filter by subject name substring')
    ap.add_argument('--level',     default='GCSE', choices=['GCSE', 'A-level', 'both'])
    ap.add_argument('--out',       default='factfiles', help='output directory')
    ap.add_argument('--resume',    action='store_true', help='skip PDFs already in .progress.json')
    ap.add_argument('--test',      action='store_true', help='process one PDF, print cards, exit')
    ap.add_argument('--no-upload', action='store_true', help='write JSON but skip Firestore upload')
    args = ap.parse_args()
    asyncio.run(run(args))


if __name__ == '__main__':
    main()
