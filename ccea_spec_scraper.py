#!/usr/bin/env python3
"""
CCEA Specification Scraper
==========================
Visits every GCSE and A-level CCEA subject page, finds the specification PDF
link (via "View specification" / "Specification" link or any
/downloads/docs/Specifications/ PDF), and downloads it.

Uses patchright (patched Playwright) to bypass Cloudflare without needing
a real browser window.

Output path:
  C:\\Users\\akava\\Desktop\\ccea_downloads\\{GCSE|A_level}\\{Subject}\\specifications\\{filename}.pdf

Usage:
  python ccea_spec_scraper.py                    # all subjects
  python ccea_spec_scraper.py --subject biology  # one subject
  python ccea_spec_scraper.py --level GCSE       # one level
  python ccea_spec_scraper.py --dry-run
"""

import argparse
import asyncio
import re
from pathlib import Path
from urllib.parse import urljoin, unquote, urlparse

from patchright.async_api import async_playwright, TimeoutError as PatchTimeout

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------

DOWNLOADS_DIR = Path(r"C:\Users\akava\Desktop\ccea_downloads")
BASE_URL      = "https://ccea.org.uk"
PAGE_DELAY    = 1.5    # seconds between page loads
DL_DELAY      = 0.5    # seconds between downloads

# ---------------------------------------------------------------------------
# Subject catalogue  (mirrored from src/data/cceaSubjects.js)
# Each entry: (level_folder, subject_name, ccea_page_url)
# ---------------------------------------------------------------------------

GCSE_BASE = BASE_URL + "/key-stage-4/gcse/subjects"
GCE_BASE  = BASE_URL + "/post-16/gce/subjects"

SUBJECTS = [
    # GCSE
    ("GCSE", "Agriculture and Land Use",               GCSE_BASE + "/gcse-agriculture-and-land-use-2019"),
    ("GCSE", "Art and Design",                         GCSE_BASE + "/gcse-art-and-design-2017"),
    ("GCSE", "Biology",                                GCSE_BASE + "/gcse-biology-2017"),
    ("GCSE", "Business and Communication Systems",     GCSE_BASE + "/gcse-business-communication-systems-2017"),
    ("GCSE", "Business Studies",                       GCSE_BASE + "/gcse-business-studies-2017"),
    ("GCSE", "Chemistry",                              GCSE_BASE + "/gcse-chemistry-2017"),
    ("GCSE", "Construction and the Built Environment", GCSE_BASE + "/gcse-construction-and-built-environment-2017"),
    ("GCSE", "Contemporary Crafts",                    GCSE_BASE + "/gcse-contemporary-crafts-2017"),
    ("GCSE", "Digital Technology",                     GCSE_BASE + "/gcse-digital-technology-2017"),
    ("GCSE", "Drama",                                  GCSE_BASE + "/gcse-drama-2017"),
    ("GCSE", "Economics",                              GCSE_BASE + "/gcse-economics-2017"),
    ("GCSE", "Engineering and Manufacturing",          GCSE_BASE + "/gcse-engineering-and-manufacturing-2017"),
    ("GCSE", "English Language",                       GCSE_BASE + "/gcse-english-language-2017"),
    ("GCSE", "English Literature",                     GCSE_BASE + "/gcse-english-literature-2017"),
    ("GCSE", "French",                                 GCSE_BASE + "/gcse-french-2017"),
    ("GCSE", "Further Mathematics",                    GCSE_BASE + "/gcse-further-mathematics-2017"),
    ("GCSE", "Gaeilge",                                GCSE_BASE + "/gcse-gaeilge-2017"),
    ("GCSE", "Geography",                              GCSE_BASE + "/gcse-geography-2017"),
    ("GCSE", "German",                                 GCSE_BASE + "/gcse-german-2017"),
    ("GCSE", "Government and Politics",                GCSE_BASE + "/gcse-government-and-politics-2017"),
    ("GCSE", "Health and Social Care",                 GCSE_BASE + "/gcse-health-and-social-care-2017"),
    ("GCSE", "History",                                GCSE_BASE + "/gcse-history-2017"),
    ("GCSE", "Home Economics: Child Development",      GCSE_BASE + "/gcse-home-economics-child-development-2017"),
    ("GCSE", "Home Economics: Food and Nutrition",     GCSE_BASE + "/gcse-home-economics-food-and-nutrition-2017"),
    ("GCSE", "Hospitality",                            GCSE_BASE + "/gcse-hospitality-2017"),
    ("GCSE", "Irish",                                  GCSE_BASE + "/gcse-irish-2017"),
    ("GCSE", "Learning for Life and Work",             GCSE_BASE + "/gcse-learning-life-and-work-2017"),
    ("GCSE", "Leisure, Travel and Tourism",            GCSE_BASE + "/gcse-leisure-travel-and-tourism-2017"),
    ("GCSE", "Mathematics",                            GCSE_BASE + "/gcse-mathematics-2017"),
    ("GCSE", "Motor Vehicle and Road User Studies",    GCSE_BASE + "/gcse-motor-vehicle-and-road-user-studies-2017"),
    ("GCSE", "Moving Image Arts",                      GCSE_BASE + "/gcse-moving-image-arts-2017"),
    ("GCSE", "Music",                                  GCSE_BASE + "/gcse-music-2017"),
    ("GCSE", "Physical Education",                     GCSE_BASE + "/gcse-physical-education-2017"),
    ("GCSE", "Physics",                                GCSE_BASE + "/gcse-physics-2017"),
    ("GCSE", "Religious Studies",                      GCSE_BASE + "/gcse-religious-studies-2017"),
    ("GCSE", "Science: Double Award",                  GCSE_BASE + "/gcse-science-double-award-2017"),
    ("GCSE", "Science: Single Award",                  GCSE_BASE + "/gcse-science-single-award-2017"),
    ("GCSE", "Spanish",                                GCSE_BASE + "/gcse-spanish-2017"),
    ("GCSE", "Statistics",                             GCSE_BASE + "/gcse-statistics-2017"),
    ("GCSE", "Technology and Design",                  GCSE_BASE + "/gcse-technology-and-design-2017"),
    # A-level
    ("A_level", "Art and Design",                                  GCE_BASE + "/gce-art-and-design-2016"),
    ("A_level", "Biology",                                         GCE_BASE + "/gce-biology-2016"),
    ("A_level", "Business Studies",                                GCE_BASE + "/gce-business-studies-2016"),
    ("A_level", "Chemistry",                                       GCE_BASE + "/gce-chemistry-2016"),
    ("A_level", "Digital Technology",                              GCE_BASE + "/gce-digital-technology-2016"),
    ("A_level", "Economics",                                       GCE_BASE + "/gce-economics-2016"),
    ("A_level", "English Literature",                              GCE_BASE + "/gce-english-literature-2016"),
    ("A_level", "Environmental Technology",                        GCE_BASE + "/gce-environmental-technology-2016"),
    ("A_level", "French",                                          GCE_BASE + "/gce-french-2016"),
    ("A_level", "Further Mathematics",                             GCE_BASE + "/gce-further-mathematics-2018"),
    ("A_level", "Geography",                                       GCE_BASE + "/gce-geography-2018"),
    ("A_level", "German",                                          GCE_BASE + "/gce-german-2016"),
    ("A_level", "Government and Politics",                         GCE_BASE + "/gce-government-and-politics-2016"),
    ("A_level", "Health and Social Care",                          GCE_BASE + "/gce-health-and-social-care-2016"),
    ("A_level", "History",                                         GCE_BASE + "/gce-history-2019"),
    ("A_level", "Irish",                                           GCE_BASE + "/gce-irish-2016"),
    ("A_level", "Life and Health Sciences",                        GCE_BASE + "/gce-life-and-health-sciences-2016"),
    ("A_level", "Mathematics",                                     GCE_BASE + "/gce-mathematics-2018"),
    ("A_level", "Moving Image Arts",                               GCE_BASE + "/gce-moving-image-arts-2016"),
    ("A_level", "Music",                                           GCE_BASE + "/gce-music-2016"),
    ("A_level", "Nutrition and Food Science",                      GCE_BASE + "/gce-nutrition-and-food-science-2016"),
    ("A_level", "Performing Arts",                                 GCE_BASE + "/gce-performing-arts-2016"),
    ("A_level", "Physics",                                         GCE_BASE + "/gce-physics-2016"),
    ("A_level", "Professional Business Services",                  GCE_BASE + "/gce-professional-business-services-2023"),
    ("A_level", "Religious Studies",                               GCE_BASE + "/gce-religious-studies-2016"),
    ("A_level", "Software Systems Development",                    GCE_BASE + "/gce-software-systems-development-2016"),
    ("A_level", "Spanish",                                         GCE_BASE + "/gce-spanish-2016"),
    ("A_level", "Sports Science and the Active Leisure Industry",  GCE_BASE + "/gce-sports-science-and-active-leisure-industry-2016"),
    ("A_level", "Technology and Design",                           GCE_BASE + "/gce-technology-and-design-2016"),
]


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def sanitize(name: str) -> str:
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name)
    return re.sub(r"\s+", "_", name).strip("_. ") or "unknown"


def subject_folder(subject_name: str) -> str:
    """Convert subject display name to the folder name used on disk."""
    return sanitize(subject_name)


def dest_path(level_folder: str, subject_name: str, filename: str) -> Path:
    return (DOWNLOADS_DIR / level_folder / subject_folder(subject_name)
            / "specifications" / sanitize(filename))


def is_spec_url(url: str) -> bool:
    low = url.lower()
    return (
        "/downloads/docs/specifications/" in low
        or "/downloads/docs/specification" in low
        or (low.endswith(".pdf") and "specification" in low)
    )


def is_spec_link_text(text: str) -> bool:
    low = text.lower()
    return (
        "view specification" in low
        or "specification" in low
        or "syllabus" in low
        or "subject guide" in low
    )


# ---------------------------------------------------------------------------
# Core
# ---------------------------------------------------------------------------

async def wait_for_cloudflare(page, max_wait: int = 20) -> bool:
    """Wait out the 'Just a moment…' Cloudflare challenge if present."""
    for _ in range(max_wait):
        title = await page.title()
        if "just a moment" not in title.lower() and "cloudflare" not in title.lower():
            return True
        await asyncio.sleep(1)
    return False


async def collect_spec_pdfs(page, subject_url: str) -> list[str]:
    """
    Visit a CCEA subject page and return all specification PDF URLs.

    Probe confirmed: spec PDFs are linked directly from the main subject page
    as "View Specification PDF | X MB" — no sub-page navigation needed.
    Fallback: also checks the /assessment sub-page in case they move.
    """
    found: list[str] = []
    seen: set[str] = set()

    async def harvest(url: str):
        try:
            await page.goto(url, wait_until="domcontentloaded", timeout=25_000)
        except PatchTimeout:
            return
        if not await wait_for_cloudflare(page):
            return
        await asyncio.sleep(PAGE_DELAY)

        anchors = await page.query_selector_all("a[href]")
        for a in anchors:
            href = (await a.get_attribute("href") or "").strip()
            if not href:
                continue
            full = href if href.startswith("http") else urljoin(BASE_URL, href)
            if full.lower().endswith(".pdf") and is_spec_url(full) and full not in seen:
                seen.add(full)
                found.append(full)

    await harvest(subject_url)

    # Fallback: assessment sub-page (in case spec moved)
    if not found:
        await harvest(subject_url + "/assessment")

    return found


async def download_pdf(context, url: str, dest: Path) -> bool:
    if dest.exists():
        return True
    dest.parent.mkdir(parents=True, exist_ok=True)
    try:
        resp = await context.request.get(url, timeout=60_000)
        if resp.ok:
            body = await resp.body()
            if body[:4] == b"%PDF" or "pdf" in resp.headers.get("content-type", "").lower():
                dest.write_bytes(body)
                return True
        print(f"    [HTTP {resp.status}] {url}")
    except Exception as exc:
        print(f"    [dl error] {exc}")
    return False


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

async def run(subject_filter: str | None, level_filter: str | None, dry_run: bool):
    subjects = SUBJECTS

    if level_filter:
        subjects = [(l, s, u) for l, s, u in subjects
                    if l.lower() == level_filter.lower().replace("-", "_")]

    if subject_filter:
        subjects = [(l, s, u) for l, s, u in subjects
                    if subject_filter.lower() in s.lower()]

    print(f"{len(subjects)} subjects to scrape")

    if dry_run:
        for l, s, u in subjects:
            print(f"  {l} / {s}")
            print(f"    {u}")
        return

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        context = await browser.new_context(
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/124.0.0.0 Safari/537.36"
            )
        )
        page = await context.new_page()

        ok = skip = fail = 0

        for i, (level, subject_name, subject_url) in enumerate(subjects, 1):
            print(f"[{i}/{len(subjects)}] {level} / {subject_name} ...", end=" ", flush=True)

            spec_urls = await collect_spec_pdfs(page, subject_url)

            if not spec_urls:
                print("no spec found")
                continue

            subject_ok = 0
            for spec_url in spec_urls:
                filename = unquote(urlparse(spec_url).path.split("/")[-1])
                dest = dest_path(level, subject_name, filename)

                if dest.exists():
                    skip += 1
                    continue

                success = await download_pdf(context, spec_url, dest)
                if success:
                    ok += 1
                    subject_ok += 1
                    print(f"saved: {dest.name}", end=" ", flush=True)
                else:
                    fail += 1

                await asyncio.sleep(DL_DELAY)

            print(f"({subject_ok} new)" if subject_ok else "(already had)")

        await browser.close()

    print(f"\n{'='*50}")
    print(f"Done.  Saved: {ok}   Already present: {skip}   Failed: {fail}")
    print(f"Specs saved under: {DOWNLOADS_DIR}")


def main():
    parser = argparse.ArgumentParser(description="CCEA specification scraper (patchright)")
    parser.add_argument("--subject", default=None,
                        help="Only scrape subjects matching this substring")
    parser.add_argument("--level", default=None,
                        help="Only scrape this level: GCSE or A_level")
    parser.add_argument("--dry-run", action="store_true",
                        help="List subjects without downloading")
    args = parser.parse_args()
    asyncio.run(run(
        subject_filter=args.subject,
        level_filter=args.level,
        dry_run=args.dry_run,
    ))


if __name__ == "__main__":
    main()
