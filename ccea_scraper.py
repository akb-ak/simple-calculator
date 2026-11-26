#!/usr/bin/env python3
"""
CCEA Past Paper Scraper via BBC Bitesize
-----------------------------------------
1. Loads the BBC Bitesize CCEA index page
2. Follows every /bitesize/ subject-article link found there
3. On each subject page, collects all ccea.org.uk PDF download links
4. Downloads each PDF into a structured folder tree

Output folder structure (derived from the PDF URL path):
  <OUTPUT_DIR>/
    GCSE/
      English_Literature/
        specifications/
          spec.pdf
        past_papers/
          2025/
            Unit_1/
              GCSE-English_Literature-Paper.pdf
              GCSE-English_Literature-Mark_Scheme.pdf
    A_level/
      Biology/
        ...

Usage:
  python ccea_scraper.py
  python ccea_scraper.py --headless
  python ccea_scraper.py --subject english   # substring filter
"""

import argparse
import asyncio
import re
from pathlib import Path
from urllib.parse import urljoin, unquote, urlparse

from playwright.async_api import async_playwright, TimeoutError as PlaywrightTimeout

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------

OUTPUT_DIR  = Path(r"C:\Users\akava\Desktop\ccea_downloads")
INDEX_URL   = "https://www.bbc.co.uk/bitesize/articles/znktwsg"
BBC_BASE    = "https://www.bbc.co.uk"
CCEA_BASE   = "https://ccea.org.uk"

PAGE_DELAY  = 1.0   # seconds between BBC Bitesize page navigations
DL_DELAY    = 0.25  # seconds between PDF downloads

# Levels whose folder names differ from what's in the URL
LEVEL_MAP = {
    "gce": "GCE",
    "gcse": "GCSE",
    "as": "AS_level",
    "a-level": "A_level",
    "a level": "A_level",
    "a_level": "A_level",
}

# ---------------------------------------------------------------------------
# PDF URL parsing
# ---------------------------------------------------------------------------

def parse_pdf_url(pdf_url: str) -> dict:
    """
    Extract (level, subject, year, unit, is_spec) from a ccea.org.uk PDF URL.

    Example URL path:
      /downloads/docs/Past-Papers/cleared/GCSE/
      GCSE%20English%20Literature%20%282017%29/2025-Summer/Standard/0/
      GCSE-English%20Literature-493-Summer2025-Unit%201%2C%20The%20Study%20of%20Prose-Paper.pdf
    """
    decoded = unquote(pdf_url)
    parts   = decoded.replace("\\", "/").split("/")

    # ---- qualification level ----
    level = "Unknown"
    for i, p in enumerate(parts):
        pl = p.lower()
        if pl in ("gcse", "gce", "as", "a-level", "a_level"):
            level = LEVEL_MAP.get(pl, p)
            # Try to narrow GCE → AS_level / A_level from later path components
            rest = "/".join(parts[i:]).lower()
            if re.search(r"\bas[\s_-]?\d|\bas unit|\bunit as\d", rest):
                level = "AS_level"
            elif re.search(r"\ba2[\s_-]?\d|\ba2 unit|\bunit a2\d", rest):
                level = "A_level"
            break

    # ---- subject (folder name after the level segment) ----
    subject = "Unknown_Subject"
    for i, p in enumerate(parts):
        if p.lower() in ("gcse", "gce", "as", "a-level", "a_level"):
            raw = parts[i + 1] if i + 1 < len(parts) else ""
            # Strip leading level prefix, e.g. "GCSE English Literature (2017)"
            for pfx in ("gcse ", "gce ", "as ", "a-level ", "a level "):
                if raw.lower().startswith(pfx):
                    raw = raw[len(pfx):]
            # Strip trailing year in parentheses: "(2017)"
            raw = re.sub(r"\s*\(\d{4}\)\s*$", "", raw).strip()
            subject = _sanitize(raw)
            break

    # ---- year — look for YYYY-Summer/Winter folder first, then SummerYYYY in filename ----
    year = "Unknown_Year"
    m = re.search(r"\b(20\d{2})[-–](Summer|Winter|Spring|Autumn)\b", decoded, re.IGNORECASE)
    if m:
        year = m.group(1)
    else:
        m = re.search(r"\b(?:Summer|Winter|Spring|Autumn)(20\d{2})\b", decoded, re.IGNORECASE)
        if m:
            year = m.group(1)

    # ---- unit (from filename) ----
    filename = parts[-1]
    unit = _extract_unit(filename)

    # ---- is specification? ----
    lower = decoded.lower()
    is_spec = any(k in lower for k in [
        "specification", "syllabus", "/spec/", "/specs/", "subject-guide",
    ])

    # ---- is a general support/admin document (no clear level/subject)? ----
    is_support = level == "Unknown" or subject == "Unknown_Subject"

    return {
        "level":      level,
        "subject":    subject,
        "year":       year,
        "unit":       unit,
        "is_spec":    is_spec,
        "is_support": is_support,
        "filename":   _sanitize(filename),
    }


def _sanitize(name: str) -> str:
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name)
    name = re.sub(r"\s+", "_", name).strip("_. ")
    return name or "unknown"


def _extract_unit(text: str) -> str:
    text_lower = text.lower()
    # GCE-specific: AS1, AS2, A21, A22
    m = re.search(r"\b(as\s*\d+|a2\s*\d+)\b", text_lower)
    if m:
        return "Unit_" + m.group(1).replace(" ", "").upper()
    # Generic: Unit 1, Unit 2, Paper 1, Component 1
    m = re.search(r"\b(unit|paper|module|component)\s*([a-z]?\d+[a-z]?)\b", text_lower)
    if m:
        return f"Unit_{m.group(2).upper()}"
    return "General"


def dest_path(meta: dict) -> Path | None:
    """
    Build the full output file path from parsed metadata.
    Returns None for unclassifiable support documents (caller should skip).
    """
    if meta.get("is_support"):
        return None   # skip general/support docs with no level or subject
    subj_dir = OUTPUT_DIR / meta["level"] / meta["subject"]
    if meta["is_spec"]:
        return subj_dir / "specifications" / meta["filename"]
    return subj_dir / "past_papers" / meta["year"] / meta["unit"] / meta["filename"]


# ---------------------------------------------------------------------------
# Network helpers
# ---------------------------------------------------------------------------

async def safe_goto(page, url: str, retries: int = 3) -> bool:
    for attempt in range(retries):
        try:
            await page.goto(url, wait_until="domcontentloaded", timeout=25_000)
            return True
        except PlaywrightTimeout:
            if attempt < retries - 1:
                print(f"    [timeout, retry {attempt+1}] {url}")
                await asyncio.sleep(2)
        except Exception as exc:
            print(f"    [nav error] {exc}")
            return False
    return False


async def download_pdf(context, url: str, dest: Path, referer: str) -> str:
    """
    Download a PDF via a direct HTTP request with the correct Referer header.
    Returns 'ok', 'skip', or 'fail'.
    """
    if dest.exists():
        return "skip"

    dest.parent.mkdir(parents=True, exist_ok=True)

    # Try with different Referer values — CCEA checks this to prevent hotlinking
    referers_to_try = [
        referer,                    # the BBC Bitesize article that linked the PDF
        "https://www.bbc.co.uk/",   # BBC Bitesize root
        "https://ccea.org.uk/",     # CCEA itself
        None,                       # no referer
    ]

    for ref in referers_to_try:
        headers = {
            "Accept": "application/pdf,*/*",
            "Accept-Language": "en-GB,en;q=0.9",
        }
        if ref:
            headers["Referer"] = ref

        try:
            resp = await context.request.get(url, headers=headers, timeout=60_000)
            if resp.ok:
                body = await resp.body()
                if body[:4] == b"%PDF" or "pdf" in resp.headers.get("content-type", "").lower():
                    dest.write_bytes(body)
                    return "ok"
                # 200 but not a PDF (probably an HTML error page)
            elif resp.status == 403:
                continue   # try next referer
            else:
                print(f"      [HTTP {resp.status}] {url}")
                return "fail"
        except Exception as exc:
            print(f"      [dl error] {exc}")
            return "fail"

    print(f"      [403 all referers tried] {url}")
    return "fail"


# ---------------------------------------------------------------------------
# Scraping
# ---------------------------------------------------------------------------

async def collect_subject_urls(page) -> list[tuple[str, str]]:
    """
    Load the BBC Bitesize index page and return [(url, subject_name)] for every
    subject article link (pattern: /bitesize/topics/<id>/articles/<id>).
    """
    print(f"Loading index: {INDEX_URL}")
    if not await safe_goto(page, INDEX_URL):
        print("Failed to load index page.")
        return []
    await asyncio.sleep(PAGE_DELAY)

    anchors = await page.query_selector_all("a[href]")
    seen: set[str] = set()
    results: list[tuple[str, str]] = []

    for a in anchors:
        href = (await a.get_attribute("href") or "").strip()
        if not href:
            continue
        # Only accept /bitesize/topics/<id>/articles/<id> — these are the subject pages.
        # Plain /bitesize/articles/... links are "About us", advice posts, etc.
        if re.search(r"/bitesize/topics/[^/]+/articles/", href):
            full = href if href.startswith("http") else urljoin(BBC_BASE, href)
            full = full.split("#")[0]   # strip fragment
            if full not in seen:
                seen.add(full)
                name = " ".join((await a.inner_text()).split())
                results.append((full, name))

    print(f"Found {len(results)} subject article links")
    for url, name in results:
        print(f"  {name:40s}  {url}")
    return results


async def collect_ccea_pdfs(page, article_url: str) -> list[str]:
    """Load a BBC Bitesize article and return all ccea.org.uk PDF hrefs."""
    if not await safe_goto(page, article_url):
        return []
    await asyncio.sleep(PAGE_DELAY)

    anchors = await page.query_selector_all("a[href]")
    results: list[str] = []
    seen: set[str] = set()

    for a in anchors:
        href = (await a.get_attribute("href") or "").strip()
        if not href:
            continue
        full = href if href.startswith("http") else urljoin(CCEA_BASE, href)
        if (
            "ccea.org.uk" in full
            and full.lower().endswith(".pdf")
            and full not in seen
        ):
            seen.add(full)
            results.append(full)

    return results


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

async def run(headless: bool, subject_filter: str | None, dump_links: bool):
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=headless)
        context = await browser.new_context(
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/124.0.0.0 Safari/537.36"
            )
        )
        page = await context.new_page()

        subjects = await collect_subject_urls(page)
        if not subjects:
            print("No subject URLs found — check that the index URL is still valid.")
            await browser.close()
            return

        if subject_filter:
            subjects = [
                (u, n) for u, n in subjects
                if subject_filter.lower() in n.lower()
            ]
            print(f"\nFiltered to {len(subjects)} subject(s) matching {subject_filter!r}")

        # In dump-links mode: collect every PDF URL and write them to a file
        if dump_links:
            links_file = OUTPUT_DIR / "pdf_links.txt"
            all_links: list[str] = []

            for i, (article_url, subject_name) in enumerate(subjects, 1):
                print(f"[{i}/{len(subjects)}] {subject_name} ...", end=" ", flush=True)
                pdf_urls = await collect_ccea_pdfs(page, article_url)
                # Filter out unclassifiable support docs
                valid = [u for u in pdf_urls if dest_path(parse_pdf_url(u)) is not None]
                print(f"{len(valid)} PDFs")
                all_links.extend(valid)

            await browser.close()

            links_file.write_text("\n".join(all_links), encoding="utf-8")
            print(f"\n{'='*50}")
            print(f"Collected {len(all_links)} PDF links → {links_file}")
            return

        # Normal download mode
        total_ok = total_skip = total_fail = 0

        for i, (article_url, subject_name) in enumerate(subjects, 1):
            print(f"\n[{i}/{len(subjects)}] {subject_name}")
            print(f"  {article_url}")

            pdf_urls = await collect_ccea_pdfs(page, article_url)
            if not pdf_urls:
                print("  No CCEA PDFs found on this page.")
                continue

            print(f"  {len(pdf_urls)} PDF links found")

            for pdf_url in pdf_urls:
                meta = parse_pdf_url(pdf_url)

                dest = dest_path(meta)
                if dest is None:
                    total_skip += 1
                    continue

                status = await download_pdf(context, pdf_url, dest, referer=article_url)

                if status == "ok":
                    total_ok += 1
                    label = f"{meta['level']}/{meta['subject']}/{meta['year']}/{meta['unit']}"
                    print(f"  [+] {label}/{dest.name}")
                elif status == "skip":
                    total_skip += 1
                else:
                    total_fail += 1
                    print(f"  [!] {dest.name}")

                await asyncio.sleep(DL_DELAY)

        await browser.close()

    print(f"\n{'='*50}")
    print(f"Done. Downloaded: {total_ok}, skipped: {total_skip}, failed: {total_fail}")
    print(f"Files saved to: {OUTPUT_DIR}")


def main():
    parser = argparse.ArgumentParser(description="CCEA scraper via BBC Bitesize")
    parser.add_argument("--headless", action="store_true",
                        help="Run Chromium without a visible window")
    parser.add_argument("--subject", default=None, metavar="NAME",
                        help="Only process subjects whose name contains NAME")
    parser.add_argument("--dump-links", action="store_true",
                        help="Write all PDF URLs to pdf_links.txt instead of downloading")
    args = parser.parse_args()
    asyncio.run(run(headless=args.headless, subject_filter=args.subject,
                    dump_links=args.dump_links))


if __name__ == "__main__":
    main()
