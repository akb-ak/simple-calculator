#!/usr/bin/env python3
"""
eGuide → flashcard deck generation for the Pi daemon.

Crawls CCEA subject support pages, downloads each eGuide / fact file PDF,
extracts the text and generates per-unit flashcard decks with AI, publishing
them to Firestore /library/{docId}.

Past-paper scraping used to live here (xtrapapers.co → parsed questions →
library). It was removed deliberately: exam papers are CCEA's copyright, so
papers only enter the app when a student imports their own from the Practice
page. Nothing here downloads or republishes a past paper.
"""

import asyncio
import io
import json
import os
import re
import datetime
from pathlib import Path
from urllib.parse import urljoin, urlparse

import aiohttp
from patchright.async_api import async_playwright, TimeoutError as PatchTimeout
from firebase_admin import firestore

# Shared library-doc schema + catalogue-name mapping (single source of truth —
# documents not in this exact shape are invisible to the web app).
from upload_local import SUBJECT_MAP

# ─────────────────────────────────────────────────────────────────────────────
# xtrapapers.co config
# ─────────────────────────────────────────────────────────────────────────────

BASE_URL = 'https://xtrapapers.co'
PAGE_DELAY   = 0.8   # seconds between page navigations
DL_WORKERS   = 8     # concurrent PDF downloads

HEADERS = {
    'User-Agent': (
        'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 '
        '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
    ),
    'Referer': BASE_URL,
}

# ─────────────────────────────────────────────────────────────────────────────
# Crawl helpers
# ─────────────────────────────────────────────────────────────────────────────

def _child_links(links: list[str], parent_depth: int) -> list[str]:
    """Deduplicated links exactly one path-level deeper than parent_depth."""
    seen: set[str] = set()
    result = []
    for l in links:
        segs = urlparse(l).path.rstrip('/').split('/')
        if len(segs) == parent_depth + 1 and l not in seen:
            seen.add(l)
            result.append(l)
    return result


async def _navigate(page, url: str) -> bool:
    await asyncio.sleep(PAGE_DELAY)
    try:
        await page.goto(url, wait_until='domcontentloaded', timeout=25_000)
        return True
    except PatchTimeout:
        return False


# ─────────────────────────────────────────────────────────────────────────────
# PDF helpers
# ─────────────────────────────────────────────────────────────────────────────

async def download_pdf_bytes(session: aiohttp.ClientSession, dl_url: str,
                              sem: asyncio.Semaphore) -> bytes | None:
    """Download a PDF via aiohttp. Returns raw bytes or None on failure."""
    async with sem:
        for attempt in range(3):
            try:
                timeout = aiohttp.ClientTimeout(total=60)
                async with session.get(dl_url, headers=HEADERS, timeout=timeout,
                                       allow_redirects=True) as resp:
                    if resp.status != 200:
                        return None
                    data = await resp.read()
                    if data[:4] == b'%PDF' or 'pdf' in resp.headers.get('Content-Type', '').lower():
                        return data
                    return None
            except Exception:
                if attempt < 2:
                    await asyncio.sleep(2 ** attempt)
    return None


# ─────────────────────────────────────────────────────────────────────────────
# eGuide discovery — ccea.org.uk support pages
# ─────────────────────────────────────────────────────────────────────────────

CCEA_BASE = 'https://ccea.org.uk'

# Top-level subject listing pages for each qualification.
CCEA_QUAL_ROOTS = {
    'GCSE':    f'{CCEA_BASE}/key-stage-4/gcse/subjects',
    'A-level': f'{CCEA_BASE}/post-16/gce/subjects',
}

# Depth of path segments in the listing URL (used by _child_links).
# /key-stage-4/gcse/subjects → ['', 'key-stage-4', 'gcse', 'subjects'] → 4
CCEA_LISTING_DEPTHS = {
    'GCSE':    4,
    'A-level': 4,
}


async def _extract_all_pdf_entries(page, base: str) -> list[dict]:
    """Extract ALL PDF links from the current page view (no name filter)."""
    return await page.evaluate(f"""
        () => {{
            const BASE = {repr(base)};
            const entries = [];
            document.querySelectorAll('a').forEach(a => {{
                const href = (a.getAttribute('href') || '').trim();
                const text = a.textContent.trim();
                if (!text || !href) return;
                if (!/\\.pdf(\\?|$)/i.test(href) && !a.hasAttribute('download')) return;
                const url = href.startsWith('http') ? href : BASE + (href.startsWith('/') ? href : '/' + href);
                const unitM = text.match(/[Uu](?:nit)?\\s*(\\d+(?:\\.\\d+)?)/);
                entries.push({{ label: text, url, size: null, updated: null, tier: null,
                               unit: unitM ? 'Unit ' + unitM[1] : null }});
            }});
            return entries;
        }}
    """)


async def _extract_factfile_entries(page, base: str) -> list[dict]:
    """
    Extract Fact File PDF links from a CCEA subject support page.
    Matches anchors whose text or href contains 'factfile' / 'fact file',
    then parses the surrounding block for size/date metadata.
    """
    return await page.evaluate(f"""
        () => {{
            const BASE = {repr(base)};
            const entries = [];
            document.querySelectorAll('a').forEach(a => {{
                const href = (a.getAttribute('href') || '').trim();
                const text = a.textContent.trim();
                if (!text || !href) return;
                // Only PDF links
                if (!/\\.pdf(\\?|$)/i.test(href) && !a.hasAttribute('download')) return;
                // Must look like a fact file (by link text or URL slug)
                const isFact = /fact.?file/i.test(text) || /fact.?file/i.test(href);
                if (!isFact) return;
                // Walk up to nearest block-level container for metadata text
                let parent = a.parentElement;
                for (let i = 0; i < 5 && parent; i++) {{
                    const tag = parent.tagName.toLowerCase();
                    if (['li', 'div', 'article', 'td', 'tr', 'section', 'p'].includes(tag)) break;
                    parent = parent.parentElement;
                }}
                const meta = parent ? parent.innerText : '';
                const sizeM = meta.match(/(\\d+\\.?\\d*\\s*(?:MB|KB|GB))/i);
                const dateM = meta.match(/last\\s+updated\\s+(\\d+\\/\\d+\\/\\d+)/i);
                const unitM = text.match(/[Uu](?:nit)?\\s*(\\d+(?:\\.\\d+)?)/);
                entries.push({{
                    label:   text,
                    url:     href.startsWith('http') ? href : BASE + (href.startsWith('/') ? href : '/' + href),
                    size:    sizeM ? sizeM[1] : null,
                    updated: dateM ? dateM[1] : null,
                    tier:    null,
                    unit:    unitM ? 'Unit ' + unitM[1] : null,
                }});
            }});
            return entries;
        }}
    """)


# ─────────────────────────────────────────────────────────────────────────────
# eGuide → flashcard pipeline helpers
# ─────────────────────────────────────────────────────────────────────────────

EGUIDE_AI_MODELS = [
    'google/gemma-4-31b-it:free',
    'nvidia/nemotron-3-super-120b-a12b:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'openrouter/free',
]
EGUIDE_AI_URL   = 'https://openrouter.ai/api/v1/chat/completions'
EGUIDE_CHUNK    = 4000   # chars per AI call
EGUIDE_MIN_TEXT = 200    # skip PDFs with too little extractable text


def _load_ai_key() -> str | None:
    key = os.environ.get('OPENROUTER_API_KEY', '').strip()
    if key:
        return key
    cfg = Path(__file__).parent / 'ai_config.json'
    if cfg.exists():
        try:
            return json.loads(cfg.read_text())['apiKey']
        except Exception:
            pass
    return None


def _extract_pdf_text(pdf_bytes: bytes) -> str:
    try:
        from pdfminer.high_level import extract_text_to_fp
        buf = io.BytesIO()
        extract_text_to_fp(io.BytesIO(pdf_bytes), buf, output_type='text', codec='utf-8')
        return buf.getvalue().decode('utf-8', errors='replace')
    except Exception:
        return ''


def _chunk_text(text: str, max_chars: int = EGUIDE_CHUNK) -> list[str]:
    """Split on paragraph boundaries into chunks of ≤ max_chars."""
    paras = [p.strip() for p in re.split(r'\n\s*\n', text) if p.strip()]
    chunks, cur = [], ''
    for p in paras:
        if cur and len(cur) + len(p) + 2 > max_chars:
            chunks.append(cur)
            cur = p
        else:
            cur = (cur + '\n\n' + p).strip() if cur else p
    if cur:
        chunks.append(cur)
    return chunks


def _make_eguide_prompt(subject: str, level: str, label: str, chunk: str) -> str:
    return f'''You are creating revision flashcards for a {level} {subject} student (CCEA, Northern Ireland).

Source: official CCEA eGuide — "{label}"

Generate 8–12 flashcards covering the most examinable facts from this content.

RULES:
1. One specific fact per card. Never combine two concepts.
2. Fronts: exam-style questions (What is / Define / What causes / How does / Give an example of).
3. Backs: 1–2 concise sentences. Start with the substance — not "It is…"
4. Include key numbers, formulas, or units verbatim.
5. Mix up question types — no more than 2 cards starting the same way.
6. Only use what is in the content. No fabrication.
7. Ignore headers, footers, page numbers, navigation text.

CONTENT:
{chunk}

Respond with ONLY a JSON array, no markdown, no explanation:
[{{"front": "...", "back": "..."}}, ...]'''


async def _ai_call(session: aiohttp.ClientSession, api_key: str, prompt: str) -> str:
    body = json.dumps({
        'messages': [{'role': 'user', 'content': prompt}],
        'max_tokens': 2048,
        'temperature': 0.35,
    }).encode()
    headers = {
        'Authorization': f'Bearer {api_key}',
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://revizenai.com',
        'X-Title': 'RevizeNAI eGuide Cards',
    }
    for model in EGUIDE_AI_MODELS:
        payload = json.loads(body)
        payload['model'] = model
        for attempt in range(3):
            try:
                async with session.post(
                    EGUIDE_AI_URL,
                    data=json.dumps(payload).encode(),
                    headers=headers,
                    timeout=aiohttp.ClientTimeout(total=90),
                ) as resp:
                    if resp.status in (429, 503):
                        await asyncio.sleep(12 * (attempt + 1))
                        continue
                    if resp.status in (400, 401, 403):
                        break   # permanent — try next model
                    if resp.status != 200:
                        await asyncio.sleep(5)
                        continue
                    data = await resp.json()
                    return data['choices'][0]['message']['content'].strip()
            except Exception:
                await asyncio.sleep(5)
    return ''


def _parse_cards(raw: str) -> list[dict]:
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


def _factfile_deck_id(level: str, subj_slug: str, label: str) -> str:
    raw = f'factfile_{level}_{subj_slug}_{label}'
    return re.sub(r'[^a-z0-9_]', '-', raw.lower())[:100]


async def run_eguide_job(job_data: dict, db, job_ref, log):
    """
    Full eGuide pipeline:
      1. Crawl CCEA subject support pages for eGuide tab
      2. For each PDF: download → extract text → AI flashcard generation
      3. Write deck to Firestore /library (kind='deck', source='eguide')

    Job doc fields:
      subjects (list[str], optional): filter by subject name/slug substring
      force    (bool, optional):      regenerate even if deck already exists
    """
    subject_filter = job_data.get('subjects') or []
    force          = job_data.get('force', False)
    job_id         = job_ref.id
    logs           = []

    def _log(msg: str):
        line = f'[{datetime.datetime.utcnow().isoformat()[11:19]}] {msg}'
        print(line, flush=True)
        logs.append(line)

    def _flush():
        try:
            job_ref.update({'stats.ok': ok, 'stats.skip': skip,
                            'stats.error': error, 'log': logs[-300:]})
        except Exception:
            pass

    ai_key = _load_ai_key()
    if not ai_key:
        _log('[FATAL] No OpenRouter API key — set OPENROUTER_API_KEY or ai_config.json')
        job_ref.update({'status': 'error', 'errorMessage': 'No AI key configured',
                        'finishedAt': firestore.SERVER_TIMESTAMP})
        return

    ok = skip = error = 0

    _log('[init] launching browser…')
    _flush()
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(
            headless=True,
            args=['--no-sandbox', '--disable-setuid-sandbox'],
        )
        _log('[init] browser ready')
        _flush()
        dl_sem  = asyncio.Semaphore(4)

        connector = aiohttp.TCPConnector(limit=8)
        async with aiohttp.ClientSession(connector=connector) as http:

            # Open one persistent browser context for support-page navigation.
            ctx  = await browser.new_context()
            page = await ctx.new_page()

            for level, listing_url in CCEA_QUAL_ROOTS.items():
                # Fetch listing page via aiohttp — Cloudflare JS-challenge only
                # fires for real browsers, so plain HTTP bypasses it for HTML pages.
                _log(f'[{level}] fetching subject listing (HTTP)… {listing_url}')
                _flush()
                path_prefix = urlparse(listing_url).path
                try:
                    async with http.get(
                        listing_url,
                        headers={
                            'User-Agent': (
                                'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 '
                                '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
                            ),
                            'Accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
                            'Accept-Language': 'en-GB,en;q=0.5',
                        },
                        timeout=aiohttp.ClientTimeout(total=30),
                        allow_redirects=True,
                    ) as resp:
                        html_text = await resp.text() if resp.status == 200 else ''
                        _log(f'  HTTP {resp.status} — {len(html_text):,} chars')
                except Exception as exc:
                    html_text = ''
                    _log(f'  HTTP error: {exc}')

                # Extract href="…/subjects/…" links from raw HTML.
                raw_hrefs = re.findall(
                    r'href=["\']([^"\']*' + re.escape(path_prefix) + r'/[^"\']*)["\']',
                    html_text,
                )
                all_hrefs   = [urljoin(listing_url, h) for h in raw_hrefs]
                subj_links  = _child_links(all_hrefs, CCEA_LISTING_DEPTHS[level])
                _log(f'  {len(raw_hrefs)} raw / {len(subj_links)} subjects')

                if subject_filter:
                    subj_links = [l for l in subj_links
                                  if any(f.lower() in l.lower() for f in subject_filter)]

                _log(f'  {len(subj_links)} subjects after filter')
                _flush()
                try:
                    job_ref.update({'stats.phase': f'eguides-{level.lower()}'})
                except Exception:
                    pass
                _flush()

                for subj_url in subj_links:
                    # Cancellation check
                    try:
                        snap   = job_ref.get()
                        status = (snap.to_dict() or {}).get('status') if snap.exists else 'cancelled'
                    except Exception:
                        status = None
                    if status == 'cancelled':
                        _log('[job] Cancelled by admin')
                        _flush()
                        await browser.close()
                        return

                    subj_slug    = urlparse(subj_url).path.rstrip('/').split('/')[-1]
                    subject_name = SUBJECT_MAP.get(subj_slug,
                                                   subj_slug.replace('-', ' ').title())
                    support_url  = subj_url.rstrip('/') + '/support'

                    _log(f'── {subject_name}')
                    _flush()
                    if not await _navigate(page, support_url):
                        _log(f'   TIMEOUT {support_url}')
                        error += 1
                        _flush()
                        continue

                    # Diagnostic: what did the browser actually load?
                    dbg = await page.evaluate("""
                        () => ({
                            title: document.title,
                            links: document.querySelectorAll('a').length,
                            pdfs:  [...document.querySelectorAll('a')]
                                      .filter(a => /\\.pdf/i.test(a.getAttribute('href') || '')).length,
                            factLinks: [...document.querySelectorAll('a')]
                                      .filter(a => /fact.?file/i.test(a.textContent)).length,
                            sampleText: document.body.innerText.slice(0, 200),
                        })
                    """)
                    _log(f'   page: "{dbg["title"]}" | {dbg["links"]} links | {dbg["pdfs"]} PDFs | {dbg["factLinks"]} factfile links')
                    _log(f'   body[:200]: {dbg["sampleText"]!r}')
                    _flush()

                    # Fact files visible in the default support-page view
                    entries   = list(await _extract_factfile_entries(page, CCEA_BASE))
                    seen_urls = {e['url'] for e in entries}

                    # Some subjects (e.g. Science Double Award) split content into
                    # sidebar sections (Fact Files: Biology, eGuide, …) that need
                    # a click to reveal. Find and click each matching section link.
                    section_texts = await page.evaluate("""
                        () => [...new Set(
                            Array.from(document.querySelectorAll('a'))
                                .filter(a => /fact.?files?|e-?guides?/i.test(
                                            a.textContent.trim()) &&
                                            a.textContent.trim().length < 60)
                                .map(a => a.textContent.trim())
                        )]
                    """)
                    for sec_text in section_texts:
                        try:
                            el = page.get_by_text(sec_text, exact=True)
                            if await el.count() > 0:
                                await el.first.click()
                                await asyncio.sleep(1.2)
                                more = await _extract_all_pdf_entries(page, CCEA_BASE)
                                for e in more:
                                    if e['url'] not in seen_urls:
                                        entries.append(e)
                                        seen_urls.add(e['url'])
                        except Exception as exc:
                            _log(f'   section click error ({sec_text}): {exc}')

                    if not entries:
                        _log(f'   no fact files')
                        continue
                    _log(f'   {len(entries)} fact file(s)')
                    _flush()

                    for entry in entries:
                        label = entry['label']
                        did   = _factfile_deck_id(level, subj_slug, label)
                        ref   = db.collection('library').document(did)

                        if not force and ref.get().exists:
                            _log(f'   SKIP {label}')
                            skip += 1
                            continue

                        _log(f'   ↓ {label}')

                        # ── 1. Download PDF
                        pdf_bytes = await download_pdf_bytes(http, entry['url'], dl_sem)
                        if not pdf_bytes:
                            _log(f'   FAIL download {entry["url"]}')
                            error += 1
                            continue

                        # ── 2. Extract text
                        text = _extract_pdf_text(pdf_bytes)
                        if len(text.strip()) < EGUIDE_MIN_TEXT:
                            _log(f'   WARN too little text ({len(text.strip())} chars) — skipping')
                            error += 1
                            continue

                        _log(f'   {len(text):,} chars extracted')

                        # ── 3. Chunk → AI → cards
                        chunks = _chunk_text(text)
                        all_cards = []
                        for ci, chunk in enumerate(chunks):
                            prompt = _make_eguide_prompt(subject_name, level, label, chunk)
                            raw    = await _ai_call(http, ai_key, prompt)
                            cards  = _parse_cards(raw)
                            all_cards.extend(cards)
                            _log(f'   chunk {ci+1}/{len(chunks)}: {len(cards)} cards')
                            await asyncio.sleep(2)   # rate-limit courtesy

                        if not all_cards:
                            _log(f'   WARN no cards generated — skipping')
                            error += 1
                            continue

                        # Stable card IDs so re-runs update in place
                        for i, c in enumerate(all_cards):
                            c['id'] = f'{did}_{i:03d}'

                        # Sample for the live log (admin can peek)
                        sample = all_cards[0]
                        _log(f'   ✓ {len(all_cards)} cards  |  sample: "{sample["front"][:60]}"')

                        # ── 4. Write deck to /library
                        ref.set({
                            'kind':        'deck',
                            'subjectName': subject_name,
                            'subSubject':  None,
                            'level':       level,
                            'tier':        entry.get('tier'),
                            'unit':        entry.get('unit'),
                            'title':       label,
                            'cards':       all_cards,
                            'cardCount':   len(all_cards),
                            'createdBy':   'pi-daemon',
                            'source':      'factfile',
                            'pdfUrl':      entry['url'],
                            'jobId':       job_id,
                            'publishedAt': firestore.SERVER_TIMESTAMP,
                        })
                        ok += 1
                        _flush()

            await ctx.close()

        await browser.close()

    _log(f'[DONE] ok={ok}  skip={skip}  error={error}')
    job_ref.update({
        'status':       'done',
        'finishedAt':   firestore.SERVER_TIMESTAMP,
        'stats.ok':     ok,
        'stats.skip':   skip,
        'stats.error':  error,
        'log':          logs[-300:],
    })


# ─────────────────────────────────────────────────────────────────────────────
# Main job runner
# ─────────────────────────────────────────────────────────────────────────────

