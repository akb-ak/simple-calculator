#!/usr/bin/env python3
"""
ReviseNAI Admin Bulk Uploader
=============================
Walks C:\\Users\\akava\\Downloads\\ccea_papers and publishes every past-paper
pair through the ReviseNAI /admin bulk panel automatically.

Folder structure expected
-------------------------
  ccea_papers/
    {gcse|gce}/
      {subject-kebab}/
        past-papers/
          {month-series-YYYY}/
            *.pdf   (all files, QPs and MSs mixed — classified by reading page 0)

How it works
------------
The admin panel publishes papers in BATCHES that share one set of metadata
(level / subject / science / tier). This script therefore groups the discovered
pairs by (level, subject, sub-science, tier), and for each group:
  1. sets the shared metadata once,
  2. adds one "paper + mark-scheme" row per pair and attaches the PDFs,
  3. clicks "Publish N papers",
  4. waits for the in-browser batch to finish (parsing is done by the AI parser),
  5. reads each row's final status and records per-pair success/failure.

Year and unit are detected automatically by the parser, so they are no longer
entered here.

Prerequisites
-------------
  1. pip install playwright pdfminer.six
  2. playwright install chromium
  3. Start the dev server:   npm run dev   (or point APP_URL at the live site)
  4. A real Chrome window opens at /admin — sign in as the admin account once.
  5. Leave it open; the script does the rest. Safe to interrupt and resume.

Usage
-----
  python ccea_uploader.py                      # publish everything new
  python ccea_uploader.py --subject geography  # one subject only (substring)
  python ccea_uploader.py --year 2025          # one year only
  python ccea_uploader.py --batch-size 6       # papers per batch (default 8)
  python ccea_uploader.py --dry-run            # list grouped batches, no upload
"""

import argparse
import asyncio
import io
import json
import re
from pathlib import Path

from playwright.async_api import async_playwright, TimeoutError as PlaywrightTimeout

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------

DOWNLOADS_DIR = Path(r"C:\Users\akava\Downloads\ccea_papers")
LOG_FILE      = DOWNLOADS_DIR / "upload_log.json"
APP_URL       = "http://localhost:5173"
ADMIN_URL     = f"{APP_URL}/admin"

# Per-paper parse budget (the AI parser makes several Groq calls per paper).
PER_PAPER_MS  = 180_000          # 3 min
MIN_BATCH_MS  = 300_000          # 5 min floor for a batch
DEFAULT_BATCH = 8                # papers per batch

# ---------------------------------------------------------------------------
# Level mapping: download folder name → admin dropdown value
# ---------------------------------------------------------------------------
LEVEL_MAP: dict[str, str] = {
    "gcse": "GCSE",
    "gce":  "A-level",
}

# ---------------------------------------------------------------------------
# Subject mapping: download folder name (kebab-case) → admin dropdown value
# Multiple folder variants can map to the same subject (spec updates use
# "-from-YYYY" or "-sept-YYYY" suffixes on the folder name).
# ---------------------------------------------------------------------------
SUBJECT_MAP: dict[str, str] = {
    # Sciences
    "biology":                          "Biology",
    "biology-from-2017":                "Biology",
    "biology-legacy":                   "Biology",
    "chemistry":                        "Chemistry",
    "chemistry-from-2017":              "Chemistry",
    "chemistry-legacy":                 "Chemistry",
    "physics":                          "Physics",
    "physics-from-2016":                "Physics",
    "physics-legacy":                   "Physics",
    # Double / Single Award
    "double-award-science":             "Science: Double Award",
    "science-double-award":             "Science: Double Award",
    "single-award-science":             "Science: Single Award",
    # Mathematics
    "mathematics":                      "Mathematics",
    "mathematics-from-2018":            "Mathematics",
    "further-mathematics":              "Further Mathematics",
    "further-mathematics-from-2016":    "Further Mathematics",
    "further-mathematics-sept-2017":    "Further Mathematics",
    # English
    "english-language":                 "English Language",
    "english-language-sept-2017":       "English Language",
    "english-literature":               "English Literature",
    "english-literature-from-2017":     "English Literature",
    # Languages
    "french":                           "French",
    "french-from-2017":                 "French",
    "german":                           "German",
    "german-from-2017":                 "German",
    "irish":                            "Irish",
    "irish-from-2017":                  "Irish",
    "spanish":                          "Spanish",
    "spanish-from-2017":                "Spanish",
    "gaeilge":                          "Gaeilge",
    "gaeilge-from-2017":                "Gaeilge",
    # Humanities / Social
    "geography":                        "Geography",
    "geography-sept-2017":              "Geography",
    "history":                          "History",
    "history-sept-2017":                "History",
    "history-from-2019":                "History",
    "government-and-politics":          "Government and Politics",
    "government-politics":              "Government and Politics",
    "religious-studies":                "Religious Studies",
    "economics":                        "Economics",
    "economics-legacy":                 "Economics",
    "economics-legacy-from-2017":       "Economics",
    # Technology
    "digital-technology":               "Digital Technology",
    "technology-and-design":            "Technology and Design",
    "technology-design":                "Technology and Design",
    "technology-design-legacy":         "Technology and Design",
    "technology-design-from-2017":      "Technology and Design",
    "software-systems-development":     "Software Systems Development",
    # Business
    "business-studies":                 "Business Studies",
    "business-studies-legacy":          "Business Studies",
    "business-studies-legacy-from-2017":"Business Studies",
    "business-and-communication-systems": "Business and Communication Systems",
    "business-and-communication-systems-sept-2017": "Business and Communication Systems",
    "professional-business-services":   "Professional Business Services",
    # Languages (legacy)
    "french-legacy":                    "French",
    "german-legacy":                    "German",
    "irish-legacy":                     "Irish",
    "spanish-legacy":                   "Spanish",
    # Humanities (legacy)
    "geography-legacy":                 "Geography",
    "history-legacy":                   "History",
    "government-politics-legacy":       "Government and Politics",
    "religious-studies-legacy":         "Religious Studies",
    "religious-studies-sept-2017":      "Religious Studies",
    # Health / Social Care
    "health-and-social-care":           "Health and Social Care",
    "health-social-care":               "Health and Social Care",
    "health-social-care-legacy":        "Health and Social Care",
    "health-and-social-care-double-award-legacy": "Health and Social Care",
    "health-and-social-care-single-award-legacy": "Health and Social Care",
    # Sciences (legacy / alt names)
    "nutrition-and-food-science":       "Nutrition and Food Science",
    "life-and-health-sciences":         "Life and Health Sciences",
    "sports-science-and-the-active-leisure-industry": "Sports Science and the Active Leisure Industry",
    "environmental-technology":         "Environmental Technology",
    # Arts / Performance
    "moving-image-arts":                "Moving Image Arts",
    "moving-image-arts-legacy":         "Moving Image Arts",
    "music":                            "Music",
    "music-legacy":                     "Music",
    "music-from-2017":                  "Music",
    "drama":                            "Drama",
    "drama-legacy":                     "Drama",
    "art-and-design":                   "Art and Design",
    "art-design":                       "Art and Design",
    # Other GCSE/GCE
    "physical-education":               "Physical Education",
    "physical-education-legacy":        "Physical Education",
    "statistics":                       "Statistics",
    "hospitality":                      "Hospitality",
    "hospitality-from-2017":            "Hospitality",
    "learning-for-life-and-work":       "Learning for Life and Work",
    "learning-for-life-and-work-sept-2017": "Learning for Life and Work",
    "leisure-travel-and-tourism":       "Leisure, Travel and Tourism",
    "leisure-tourism":                  "Leisure, Travel and Tourism",
    "agriculture-and-land-use":         "Agriculture and Land Use",
    "construction-and-the-built-environment": "Construction and the Built Environment",
    "construction-and-the-built-environment-sept-2017": "Construction and the Built Environment",
    "contemporary-crafts":              "Contemporary Crafts",
    "engineering":                      "Engineering and Manufacturing",
    "engineering-and-manufacturing":    "Engineering and Manufacturing",
    "manufacturing":                    "Engineering and Manufacturing",
    "motor-vehicle-road-user-studies":  "Motor Vehicle and Road User Studies",
    "motor-vehicle-road-user-studies-sept-2017": "Motor Vehicle and Road User Studies",
    "mathematics-sept-2017":            "Mathematics",
    "home-economics-food-and-nutrition": "Home Economics: Food and Nutrition",
    "food-and-nutrition":               "Home Economics: Food and Nutrition",
    "home-economics-child-development":  "Home Economics: Child Development",
    "home-economics-child-development-from-2017": "Home Economics: Child Development",
    "science-double-award-from-2017":   "Science: Double Award",
    "science-single-award":             "Science: Single Award",
    "science-single-award-from-2017":   "Science: Single Award",
    "physics-from-2017":                "Physics",
}

DA_SCIENCES = ("Biology", "Chemistry", "Physics")


def format_unit_title(pair: dict, subject_name: str = "") -> str:
    """
    Build a human-readable title prefix for a pair, e.g.:
      subject="Biology", unit="Unit 1", tier="Foundation"
        → "Biology Unit 1 · Foundation Tier"
      subject="Chemistry", unit="Unit B2", tier=""
        → "Chemistry Unit B2"
    """
    unit = pair.get("unit", "").strip()
    if subject_name and subject_name.lower() not in unit.lower():
        s = f"{subject_name} {unit}" if unit else subject_name
    else:
        s = unit

    tier = pair.get("tier", "")
    if tier:
        s = f"{s} · {tier} Tier"
    return s.strip()


# ---------------------------------------------------------------------------
# PDF classification (reads page 0 to tell QP from MS and extract metadata)
# ---------------------------------------------------------------------------

def _read_page0(path: Path) -> str:
    """Return first-page text of a PDF. Returns '' on any error."""
    try:
        from pdfminer.high_level import extract_text_to_fp
        out = io.BytesIO()
        with open(path, "rb") as fp:
            extract_text_to_fp(fp, out, page_numbers=[0], output_type="text", codec="utf-8")
        return out.getvalue().decode("utf-8", errors="replace")
    except Exception:
        return ""


def _classify_pdf(text: str) -> dict:
    """
    Parse page-0 text and return a metadata dict:
      is_ms      – True if this is a mark scheme
      tier       – 'Foundation' | 'Higher' | ''
      unit_code  – bracket code e.g. 'GBY11' (unique key for pairing)
      unit_str   – human label e.g. 'Unit 1' | 'Unit B2' | ''
      sub_science– 'Biology' | 'Chemistry' | 'Physics' | None  (Double Award only)
    """
    t_lower = text.lower()

    # ── Mark scheme vs question paper ──────────────────────────────────────
    is_ms = bool(re.search(r'mark\s*scheme', t_lower))

    # ── Tier ───────────────────────────────────────────────────────────────
    if re.search(r'foundation\s*tier', t_lower):
        tier = "Foundation"
    elif re.search(r'higher\s*tier', t_lower):
        tier = "Higher"
    else:
        tier = ""

    # ── Bracket unit code e.g. [GBY11], [GCHEM12], [ABI11] ────────────────
    m = re.search(r'\[([A-Z][A-Z0-9]{2,7})\]', text)
    unit_code = m.group(1) if m else ""

    # ── Human unit label e.g. "Unit 1", "Unit B2", "Unit 7" ───────────────
    m2 = re.search(r'\bUnit\s+([A-Za-z]?\d+(?:\s+[A-Za-z]\w*)*)', text)
    if m2:
        unit_str = "Unit " + m2.group(1).strip()
    else:
        unit_str = ""

    # ── Sub-science for Double Award papers ────────────────────────────────
    sub_science = None
    if re.search(r'double\s*award', t_lower):
        for sci in DA_SCIENCES:
            if sci.lower() in t_lower:
                sub_science = sci
                break

    return {
        "is_ms":      is_ms,
        "tier":       tier,
        "unit_code":  unit_code,
        "unit_str":   unit_str,
        "sub_science": sub_science,
    }


def _year_from_series(series_name: str) -> str:
    """
    Extract the 4-digit year from a series directory name.
    'january-series-2019' → '2019'
    'may-june-series-2018' → '2018'
    """
    m = re.search(r'(\d{4})', series_name)
    return m.group(1) if m else ""


def _find_audio(directory: Path) -> Path | None:
    """Return the first audio file in the directory, or None."""
    for ext in ("*.mp3", "*.m4a", "*.ogg", "*.wav"):
        found = sorted(directory.glob(ext))
        if found:
            return found[0]
    return None


# ---------------------------------------------------------------------------
# File-pair discovery
# ---------------------------------------------------------------------------

def build_pairs(downloads_dir: Path) -> list[dict]:
    """
    Walk downloads_dir/{gcse|gce}/{subject}/past-papers/{series}/*.pdf,
    classify each PDF by reading its first page, then pair each QP with
    its matching MS by bracket unit code.
    """
    pairs: list[dict] = []

    for level_dir in sorted(downloads_dir.iterdir()):
        if not level_dir.is_dir():
            continue
        level = LEVEL_MAP.get(level_dir.name.lower())
        if not level:
            print(f"  [skip] Unknown level dir: {level_dir.name}")
            continue

        for subject_dir in sorted(level_dir.iterdir()):
            if not subject_dir.is_dir():
                continue
            subject_name = SUBJECT_MAP.get(subject_dir.name)
            if not subject_name:
                print(f"  [skip] Unknown subject folder: {level_dir.name}/{subject_dir.name}")
                continue
            is_da = subject_name == "Science: Double Award"

            papers_root = subject_dir / "past-papers"
            if not papers_root.is_dir():
                # Try underscore variant just in case
                papers_root = subject_dir / "past_papers"
            if not papers_root.is_dir():
                print(f"  [skip] No past-papers dir: {subject_dir}")
                continue

            for series_dir in sorted(papers_root.iterdir()):
                if not series_dir.is_dir():
                    continue

                year = _year_from_series(series_dir.name)
                pdfs = sorted(series_dir.glob("*.pdf"))
                if not pdfs:
                    continue

                # Classify all PDFs in this series folder
                # key: unit_code (or "unit_str|tier" as fallback)
                qps: dict[str, dict] = {}
                mss: dict[str, dict] = {}

                for pdf in pdfs:
                    text = _read_page0(pdf)
                    if not text.strip():
                        print(f"    [warn] Could not read {pdf.name} — skipping")
                        continue
                    meta = _classify_pdf(text)
                    meta["path"] = pdf

                    # Build a pairing key: prefer bracket code, fall back to unit+tier
                    if meta["unit_code"]:
                        key = meta["unit_code"]
                    elif meta["unit_str"]:
                        key = f"{meta['unit_str']}|{meta['tier']}"
                    else:
                        print(f"    [warn] Cannot determine unit for {pdf.name} — skipping")
                        continue

                    if meta["is_ms"]:
                        mss[key] = meta
                    else:
                        qps[key] = meta

                # Detect audio file for the series (listening papers)
                audio_file = _find_audio(series_dir)
                if audio_file:
                    print(f"  [audio] {audio_file.name} — set audio_url manually for this series")

                # Pair each QP with its MS
                for key, qp in qps.items():
                    if key not in mss:
                        print(f"  [skip] No MS for QP {qp['path'].name} (key={key!r})")
                        continue
                    ms = mss[key]

                    tier       = qp["tier"]
                    unit_str   = qp["unit_str"] or key
                    sub_science = qp["sub_science"] if is_da else None

                    if is_da and not sub_science:
                        print(f"  [skip] DA QP with no identifiable science: {qp['path'].name}")
                        continue

                    pair_key = (
                        f"{level}/{subject_dir.name}/{year}/"
                        f"{series_dir.name}/{key}"
                    )
                    pairs.append({
                        "level":          level,
                        "subject_folder": subject_dir.name,
                        "subject_name":   subject_name,
                        "sub_science":    sub_science,
                        "tier":           tier,
                        "year":           year,
                        "unit":           unit_str,
                        "paper_path":     str(qp["path"]),
                        "ms_path":        str(ms["path"]),
                        "audio_url":      "",
                        "key":            pair_key,
                    })

    return pairs


def group_pairs(pairs: list[dict], batch_size: int) -> list[dict]:
    """Group pairs that share metadata into batches of at most `batch_size`."""
    buckets: dict[tuple, list[dict]] = {}
    for p in pairs:
        k = (p["level"], p["subject_name"], p["sub_science"] or "", p["tier"] or "")
        buckets.setdefault(k, []).append(p)

    batches: list[dict] = []
    for (level, subject_name, sub_science, tier), items in buckets.items():
        for i in range(0, len(items), batch_size):
            batches.append({
                "level":       level,
                "subject_name": subject_name,
                "sub_science": sub_science or None,
                "tier":        tier or "",
                "pairs":       items[i:i + batch_size],
            })
    return batches


# ---------------------------------------------------------------------------
# Persistence (resume support)
# ---------------------------------------------------------------------------

def load_log() -> dict:
    if LOG_FILE.exists():
        try:
            return json.loads(LOG_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"uploaded": [], "failed": {}}


def save_log(log: dict):
    LOG_FILE.write_text(json.dumps(log, indent=2, ensure_ascii=False), encoding="utf-8")


# ---------------------------------------------------------------------------
# Playwright helpers
# ---------------------------------------------------------------------------

async def wait_for_admin(page) -> bool:
    print("Waiting for admin page… (log in if prompted)")
    for _ in range(90):
        try:
            await page.get_by_role("combobox", name="Subject").wait_for(state="visible", timeout=1_000)
            return True
        except Exception:
            await asyncio.sleep(1)
    return False


async def select_mui(page, label: str, value: str):
    combobox = page.get_by_role("combobox", name=label)
    try:
        current = (await combobox.inner_text()).strip()
    except Exception:
        current = ""
    if current == value:
        return
    await combobox.click()
    option = page.get_by_role("option", name=value, exact=True)
    await option.wait_for(state="visible", timeout=5_000)
    await option.click()
    await asyncio.sleep(0.15)


async def set_metadata(page, batch: dict):
    await select_mui(page, "Level", batch["level"])
    await select_mui(page, "Subject", batch["subject_name"])
    if batch["sub_science"]:
        await select_mui(page, "Which science?", batch["sub_science"])
    await select_mui(page, "Tier", batch["tier"] if batch["tier"] else "Both / none")


async def ensure_pair_rows(page, n: int):
    """Make sure there are exactly `n` paper+mark-scheme rows (starts at 1)."""
    add_btn = page.get_by_role("button", name="Add another pair", exact=True)
    # Each row contributes 2 paper-PDF inputs; the deck spec input is the trailing one.
    file_inputs = page.locator('input[type="file"][accept="application/pdf"]')
    for _ in range(60):
        count = await file_inputs.count()           # 2*rows + 1 (spec)
        rows = max(0, (count - 1) // 2)
        if rows >= n:
            return
        await add_btn.click()
        await asyncio.sleep(0.1)
    raise RuntimeError("Could not add enough pair rows")


async def attach_files(page, batch_pairs: list[dict], subject_name: str = ""):
    inputs = page.locator('input[type="file"][accept="application/pdf"]')
    for i, pair in enumerate(batch_pairs):
        # Title prefix
        title_input = page.locator(f'input[data-testid="pair-title-{i}"]')
        try:
            await title_input.wait_for(state="attached", timeout=5_000)
            await title_input.click()
            await title_input.fill("")
            await title_input.fill(format_unit_title(pair, subject_name))
            await asyncio.sleep(0.1)
        except Exception as exc:
            print(f"    [warn] could not set title for pair {i}: {exc}")

        # PDF files
        await inputs.nth(2 * i).set_input_files(pair["paper_path"])
        await inputs.nth(2 * i + 1).set_input_files(pair["ms_path"])

        # Audio URL (listening papers) — only fill if one is set
        audio_url = pair.get("audio_url", "")
        if audio_url:
            audio_input = page.locator(f'input[data-testid="pair-audio-{i}"]')
            try:
                await audio_input.wait_for(state="attached", timeout=3_000)
                await audio_input.fill(audio_url)
                await asyncio.sleep(0.1)
            except Exception as exc:
                print(f"    [warn] could not set audio URL for pair {i}: {exc}")

        await asyncio.sleep(0.15)


async def run_batch(page, batch: dict) -> dict:
    """
    Publish one metadata-sharing batch. Returns {paper_basename: 'done'|'error:…'}.
    """
    pairs = batch["pairs"]
    await set_metadata(page, batch)
    await ensure_pair_rows(page, len(pairs))
    await asyncio.sleep(0.4)   # let React render the new rows before we fill them
    await attach_files(page, pairs, subject_name=batch.get("subject_name", ""))

    # Wait for the publish button to enable (files registered in React state).
    publish = page.locator('[data-testid="bulk-publish"]')
    try:
        await page.wait_for_selector('[data-testid="bulk-publish"]:not([disabled])', timeout=15_000)
    except PlaywrightTimeout:
        return {Path(p["paper_path"]).name: "error: publish button never enabled" for p in pairs}

    await publish.click()

    # Wait for the batch to finish: progress block present with data-running="false".
    timeout_ms = max(MIN_BATCH_MS, PER_PAPER_MS * len(pairs))
    try:
        await page.wait_for_selector('[data-testid="bulk-progress"]', timeout=20_000)
        await page.wait_for_selector('[data-testid="bulk-progress"][data-running="false"]',
                                     timeout=timeout_ms)
    except PlaywrightTimeout:
        return {Path(p["paper_path"]).name: "error: batch timed out" for p in pairs}

    # Read each row's final status.
    results: dict[str, str] = {}
    rows = page.locator('[data-bulk-status]')
    for i in range(await rows.count()):
        row = rows.nth(i)
        name = await row.get_attribute("data-bulk-name")
        status = await row.get_attribute("data-bulk-status")
        if not name:
            continue
        if status == "done":
            results[name] = "done"
        else:
            txt = ""
            try:
                txt = (await row.inner_text()).strip().replace("\n", " ")
            except Exception:
                pass
            results[name] = f"error: {txt or status}"

    # Clear the finished batch so the next one starts clean.
    try:
        await page.get_by_role("button", name="Clear", exact=True).click(timeout=3_000)
    except Exception:
        pass
    await asyncio.sleep(0.4)
    return results


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

async def run(subject_filter, year_filter, dry_run, batch_size, headless=False):
    print("Scanning downloads folder…")
    all_pairs = build_pairs(DOWNLOADS_DIR)
    print(f"Found {len(all_pairs)} paper pairs total")

    if subject_filter:
        all_pairs = [p for p in all_pairs
                     if subject_filter.lower() in p["subject_name"].lower()
                     or subject_filter.lower() in p["subject_folder"].lower()]
        print(f"Filtered to {len(all_pairs)} pairs matching subject={subject_filter!r}")
    if year_filter:
        all_pairs = [p for p in all_pairs if p["year"] == year_filter]
        print(f"Filtered to {len(all_pairs)} pairs matching year={year_filter!r}")

    log = load_log()
    already = set(log.get("uploaded", []))
    pending = [p for p in all_pairs if p["key"] not in already]
    print(f"{len(already)} already uploaded, {len(pending)} to go")

    batches = group_pairs(pending, batch_size)

    if dry_run:
        print("\n--- DRY RUN ---")
        for b in batches:
            sci = f" [{b['sub_science']}]" if b["sub_science"] else ""
            print(f"\nBATCH · {b['level']} / {b['subject_name']}{sci} / {b['tier'] or 'no tier'} "
                  f"· {len(b['pairs'])} papers")
            for p in b["pairs"]:
                print(f"    {p['year'] or '?'} {p['unit']}: {Path(p['paper_path']).name}")
        print(f"\n{len(pending)} papers in {len(batches)} batches would be published.")
        return

    if not pending:
        print("Nothing to do!")
        return

    profile_dir = Path(r"C:\Users\akava\AppData\Local\ReviseNAI-Uploader-Profile")
    profile_dir.mkdir(parents=True, exist_ok=True)
    first_run = not (profile_dir / "Default" / "Preferences").exists()
    if first_run and headless:
        print("\n[Warning] --headless is set but this looks like a first run.")
        print("You need to sign in once with a visible browser before running headlessly.")
        print("Re-run without --headless to complete the first sign-in, then retry.\n")
        return
    if first_run:
        print("\n[First run] A Chrome window will open. Sign in as the admin account,")
        print("open /admin if needed, then leave it — uploading starts automatically.\n")

    async with async_playwright() as pw:
        context = await pw.chromium.launch_persistent_context(
            user_data_dir=str(profile_dir), headless=headless, channel="chrome",
            args=["--disable-blink-features=AutomationControlled"],
            viewport={"width": 1280, "height": 900},
        )
        page = context.pages[0] if context.pages else await context.new_page()
        await page.goto(ADMIN_URL, timeout=90_000, wait_until="domcontentloaded")

        if not await wait_for_admin(page):
            print("ERROR: Admin page did not load. Is `npm run dev` running and are you")
            print("signed in as a.kavanaghbrown1@gmail.com?")
            await context.close()
            return

        print(f"\nAdmin ready. Publishing {len(pending)} papers in {len(batches)} batches…\n")
        ok = fail = 0

        for bi, batch in enumerate(batches, 1):
            sci = f" [{batch['sub_science']}]" if batch["sub_science"] else ""
            print(f"[batch {bi}/{len(batches)}] {batch['subject_name']}{sci} "
                  f"{batch['tier'] or 'no-tier'} · {len(batch['pairs'])} papers …", flush=True)

            try:
                results = await run_batch(page, batch)
            except Exception as exc:
                results = {Path(p["paper_path"]).name: f"error: {exc}" for p in batch["pairs"]}

            for pair in batch["pairs"]:
                name = Path(pair["paper_path"]).name
                status = results.get(name, "error: no status reported")
                if status == "done":
                    ok += 1
                    log.setdefault("uploaded", []).append(pair["key"])
                    log.get("failed", {}).pop(pair["key"], None)
                    print(f"    ok   {name}")
                else:
                    fail += 1
                    log.setdefault("failed", {})[pair["key"]] = status
                    print(f"    FAIL {name} — {status}")
            save_log(log)

        await context.close()

    print(f"\n{'='*55}\nDone.  Published: {ok}   Failed: {fail}")
    print(f"Log: {LOG_FILE}")
    if fail:
        print("Re-run to retry failed pairs.")


def main():
    ap = argparse.ArgumentParser(description="Bulk-publish CCEA papers to the ReviseNAI admin panel")
    ap.add_argument("--subject", default=None, help="Only subjects matching this substring")
    ap.add_argument("--year", default=None, help="Only this year (e.g. 2023)")
    ap.add_argument("--batch-size", type=int, default=DEFAULT_BATCH, help="Papers per batch (default 8)")
    ap.add_argument("--dry-run", action="store_true", help="List grouped batches without uploading")
    ap.add_argument("--headless", action="store_true",
                    help="Run Chrome in headless mode (requires a prior signed-in profile — not suitable for first run)")
    args = ap.parse_args()
    asyncio.run(run(args.subject, args.year, args.dry_run, args.batch_size, headless=args.headless))


if __name__ == "__main__":
    main()
