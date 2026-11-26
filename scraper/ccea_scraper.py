#!/usr/bin/env python3
"""
CCEA past-paper -> question-bank scraper  (100% deterministic, NO AI).

Reads a CCEA question-paper PDF + its matching mark-scheme PDF and emits a single
structured JSON document describing every question, its parts, the marks each is
worth, the recreated answer interface (multiple choice / matching / word-bank /
gap-fill / translation / short answer / levels), and the mark-scheme answers
(broken into individually-creditable marking points with accepted alternatives).

The mark scheme is treated as the source of truth for: number of questions/parts,
marks per part, and the correct answers. The question paper supplies the stems,
passages, options and word banks. The two are aligned by question + part number.

Usage:
    python ccea_scraper.py PAPER.pdf MARKSCHEME.pdf \
        --subject "Spanish" --level GCSE --tier Higher \
        --out spanish_gsh32.json

Design notes / honesty:
  * Pure parsing with pdfplumber (text + word x/y geometry) + regex/heuristics.
  * Robust for the regular CCEA layouts (vertical options, word banks, gap-fills,
    translations, short-answer). Horizontal 3-column tick-box grids and pure-image
    matching questions are recovered on a best-effort basis with the letters +
    correct answer always captured; option label text may need a quick touch-up in
    the app's built-in editor. Nothing is invented.
"""
import argparse
import json
import re
import sys
import unicodedata
from dataclasses import dataclass, field, asdict

try:
    import pdfplumber
except ImportError:
    sys.exit("Install dependencies first:  pip install -r requirements.txt")


# --------------------------------------------------------------------------- #
# Low-level extraction
# --------------------------------------------------------------------------- #
# CCEA PDFs use fi/fl/ff ligatures that pdfplumber often splits with a stray
# space ("fi lms", "diff erent", "Certifi cate"). Rejoin them deterministically.
LIGATURE_RE = re.compile(r"\b(ffi|ffl|fi|fl|ff)\s(?=[a-z])")


def repair_ligatures(text):
    return LIGATURE_RE.sub(r"\1", text)


def extract_pages(path):
    """Return [{'text': str, 'lines': [str], 'words': [..]}] per page.
    A single corrupt/unparseable page yields an empty entry instead of
    aborting the whole document."""
    pages = []
    with pdfplumber.open(path) as pdf:
        for page in pdf.pages:
            try:
                text = repair_ligatures(page.extract_text(x_tolerance=1.5,
                                                           y_tolerance=3) or "")
                words = page.extract_words(x_tolerance=1.5, y_tolerance=3,
                                           use_text_flow=False)
            except Exception as exc:
                print(f"[warn] page {page.page_number} unreadable: {exc}",
                      file=sys.stderr)
                text, words = "", []
            pages.append({
                "text": text,
                "lines": [ln.rstrip() for ln in text.split("\n")],
                "words": words,
                "rects": len(page.rects),
                "width": float(page.width),
                "height": float(page.height),
            })
    return pages


# CCEA running headers / boilerplate to strip from every page.
NOISE = re.compile(
    r"^\s*(?:\d{4,6}\.\d+\s*[A-Z]?|\*[0-9A-Z]+\*|\[Turn over\]?|"
    r"Turn over|BLANK PAGE|DO NOT WRITE.*|\(Questions continue.*\)|"
    r"THIS IS THE END.*|Sources:.*|For Examiner.*|AVAILABLE\s*MARKS?|"
    r"Centre Number|Candidate Number)\s*$",
    re.IGNORECASE,
)


def clean_lines(lines):
    out = []
    for ln in lines:
        s = ln.strip()
        if not s or NOISE.match(s):
            continue
        out.append(s)
    return out


# --------------------------------------------------------------------------- #
# Mark-scheme parsing  (the source of truth)
# --------------------------------------------------------------------------- #
PART_RE = re.compile(r"^\s*(?:(\d{1,2})\s+)?\(([a-z])\)\s+(.*\S)\s*$")
QSTART_NUM_RE = re.compile(r"^\s*(\d{1,2})\s+\(([a-z])\)")
BRACKET_RE = re.compile(r"\[(\d+)\]")

# No CCEA part is worth more than this; larger bracketed numbers ([2019],
# [GBC11]-adjacent artefacts, page refs) are text, not mark tags.
MAX_PART_MARKS = 40


def _mark_brackets(body):
    """Bracket matches that plausibly denote marks (filters years etc.)."""
    return [m for m in BRACKET_RE.finditer(body)
            if 0 < int(m.group(1)) <= MAX_PART_MARKS]


def _strip_trailing_colmark(text):
    """Remove trailing 'available marks' column values that bleed in from the
    right, e.g. '(d) A [1] 4' -> '(d) A [1]'. The final part of a question can
    leak BOTH the question total and the running total ('... [1] [3] 6'), which
    would otherwise override the real part marks."""
    text = re.sub(r"(\[\d+\])\s+\[\d+\]\s+\d+\s*$", r"\1", text)
    return re.sub(r"(\[\d+\])\s+\d+\s*$", r"\1", text)


def split_points(answer_body, marks):
    """Turn a mark-scheme answer into individually-creditable points.

    Rules (derived from CCEA conventions):
      * Inner [n] tags explicitly delimit points  -> split on them.
      * Otherwise if the answer has exactly `marks` '/'-segments and marks>1,
        each segment is a separate 1-mark point (e.g. translations).
      * Otherwise the whole answer is ONE point worth `marks`, and '/'-segments
        are ALTERNATIVE accepted answers for that point.
    Returns list of {marks, accept:[...]}.
    """
    body = answer_body.strip()

    # 1) explicit inner [n] markers
    inner = _mark_brackets(body)
    if inner:
        points, last = [], 0
        for m in inner:
            seg = body[last:m.start()].strip(" /").strip()
            if seg:
                points.append({"marks": int(m.group(1)),
                               "accept": _alts(seg)})
            last = m.end()
        tail = body[last:].strip(" /").strip()
        if tail:
            points.append({"marks": 1, "accept": _alts(tail)})
        if points:
            return points

    segs = [s.strip() for s in body.split("/") if s.strip()]
    # 2) one-mark-per-segment (e.g. 2-mark translations split by '/')
    if marks > 1 and len(segs) == marks:
        return [{"marks": 1, "accept": _alts(seg)} for seg in segs]

    # 3) single point, segments are alternatives
    return [{"marks": marks, "accept": _alts(body)}]


def _alts(seg):
    """Expand a single answer chunk into accepted alternative strings.
    Splits internal '/' alternatives, expands 'word/s' plural shorthand, and
    offers variants with/without '(optional)' clarifiers."""
    seg = seg.strip()
    # Split on '/' into alternatives, treating a lone 's' as a plural of the
    # previous alternative ("cake/s/bun" -> cake, cakes, bun).
    raw_alts, prev = [], None
    for chunk in [c.strip() for c in seg.split("/") if c.strip()]:
        if chunk == "s" and prev:
            raw_alts.append(prev + "s")
        else:
            raw_alts.append(chunk)
            prev = chunk

    out = set()
    for a in raw_alts:
        no_parens = re.sub(r"\((.*?)\)", "", a)      # "(the) homeless" -> "homeless"
        with_parens = re.sub(r"[()]", "", a)          # -> "the homeless"
        for v in (a, no_parens, with_parens):
            v = re.sub(r"\s+", " ", v).strip(" .")
            if v:
                out.add(v)
    return sorted(out)


# Part-less whole-question answer: "4 A; [1]" (typically multiple choice).
QFULL_RE = re.compile(r"^\s*(\d{1,2})\s+(?!\()(\S.*\S)\s*$")


def parse_markscheme(pages):
    """-> {qnum: {'parts': {part: {...}}, 'order': [...] }}.

    Understands the real CCEA answer-grid grammar:
      * a part's answer spans MULTIPLE lines, each creditable point ending
        with '; [1]' — '1 (a) Oak leaves…; [1]' then 'Arrows; [1] [2]'
        (a trailing empty bracket is the part total, not a point);
      * part-less whole-question answers ("4 A; [1]" MCQs, or six [1]-rows
        for a table question) stored under part '';
      * 'Any three from:' headers followed by bullet alternatives;
      * levels-marked 'Indicative Content' blocks with band tables."""
    questions = {}
    current_q = None
    in_answers = False
    levels = None    # active levels-marked ("Indicative Content") block
    cur = None       # open part being accumulated across lines
    pending = []     # wrapped answer text waiting for its mark bracket

    def close_cur():
        """Finalize the open part into `questions`."""
        nonlocal cur, pending
        pending = []
        if not cur:
            return
        pts = cur["points"]
        marks = sum(p["marks"] for p in pts) or cur["total"] or 1
        q = questions.setdefault(cur["q"], {"parts": {}, "order": []})
        # First occurrence wins: some MS PDFs bundle a second tier's grid with
        # repeating question numbers — never let it overwrite the first.
        if cur["part"] not in q["parts"]:
            q["order"].append(cur["part"])
            q["parts"][cur["part"]] = {
                "marks": marks,
                "raw": "\n".join(cur["raw"]),
                "points": pts or [{"marks": marks, "accept": []}],
            }
        cur = None

    def consume(text):
        """Fold an answer line into the open part: each '[n]' closes one
        creditable point; a trailing empty bracket is the part total."""
        brs = _mark_brackets(text)
        last = 0
        for i, b in enumerate(brs):
            seg = text[last:b.start()].strip().strip(";").strip()
            seg = re.sub(r"^[•·–-]\s*", "", seg)
            n = int(b.group(1))
            if seg:
                cur["points"].extend(split_points(seg, n))
                cur["raw"].append(f"{seg} [{n}]")
            elif i == len(brs) - 1:
                cur["total"] = n
            last = b.end()
        if not brs:
            seg = text.strip().strip(";").strip()
            if seg:
                cur["raw"].append(seg)

    def finish_levels():
        """Store a collected levels-marked block as one AI-marked point. It may
        be a whole question (part '') or nested inside an open part, e.g.
        '(b)(ii) Indicative content:' — then it adds to that part's points."""
        nonlocal levels, cur
        if not levels:
            return
        marks = levels["max"] or 6   # CCEA QWC questions default to 6
        raw_answer = "\n".join(levels["points"]) or "Levels-marked — see scheme"
        if (cur is not None and cur["q"] == levels["qnum"]
                and cur["part"] == levels["part"]):
            cur["points"].append({"marks": marks, "accept": []})
            cur["raw"].append(f"{raw_answer} [{marks}]")
        else:
            q = questions.setdefault(levels["qnum"], {"parts": {}, "order": []})
            if levels["part"] not in q["parts"]:
                q["order"].append(levels["part"])
                q["parts"][levels["part"]] = {
                    "marks": marks,
                    "raw": raw_answer,
                    "points": [{"marks": marks, "accept": []}],
                }
        levels = None

    for page in pages:
        # The answer grid only starts once we leave the general instructions.
        if not in_answers:
            if any(QSTART_NUM_RE.match(ln) or re.match(r"^\s*\d+\s*\([a-z]\)", ln)
                   or re.match(r"^\s*1\s+[^(].*\[\d+\]\s*$", ln)
                   for ln in page["lines"]):
                in_answers = True
            else:
                continue

        for raw_ln in page["lines"]:
            ln = _strip_trailing_colmark(raw_ln)

            # ── Levels-marked block: collect until the total line / next Q ──
            if levels is not None:
                mtot = re.fullmatch(r"\s*\[(\d+)\]\s*\d*\s*", ln)
                if mtot:
                    levels["max"] = max(levels["max"], int(mtot.group(1)))
                    finish_levels()
                    continue
                nxt_part = PART_RE.match(ln)
                nxt_full = QFULL_RE.match(ln)
                if (nxt_part and nxt_part.group(1)) or \
                   (nxt_full and int(nxt_full.group(1)) == current_q + 1):
                    finish_levels()   # fall through: process as a normal line
                else:
                    if re.match(r"^\d{1,2}\.\s+\S", ln):
                        levels["points"].append(re.sub(r"^\d{1,2}\.\s+", "", ln).strip())
                    for b in _mark_brackets(ln):     # band rows: 'A [5]–[6]'
                        levels["max"] = max(levels["max"], int(b.group(1)))
                    continue

            # ── New part: "(a) …" optionally prefixed with its question no. ──
            m = PART_RE.match(ln)
            if m and (m.group(1) or current_q is not None):
                close_cur()
                qnum = int(m.group(1)) if m.group(1) else current_q
                current_q = qnum
                cur = {"q": qnum, "part": m.group(2),
                       "points": [], "raw": [], "total": None}
                body = m.group(3)
                # Levels-marked sub-part: '(b)(ii) Indicative content: …' — the
                # band table that follows must not be consumed as points.
                if re.search(r"indicative\s+content", body, re.IGNORECASE):
                    levels = {"qnum": qnum, "part": m.group(2),
                              "points": [], "max": 0}
                else:
                    consume(body)
                continue

            # ── New part-less question: "4 A; [1]" / "3 Indicative Content" ──
            # Only trusted when the number is the next expected question AND the
            # line looks like an answer row (has a mark bracket / is a known
            # header form), so prose like "40 °C – optimum…" can't fabricate one.
            mf = QFULL_RE.match(ln)
            if mf and int(mf.group(1)) == (current_q or 0) + 1:
                body = mf.group(2)
                if re.search(r"indicative\s+content", body, re.IGNORECASE):
                    close_cur()
                    current_q = int(mf.group(1))
                    levels = {"qnum": current_q, "part": "", "points": [], "max": 0}
                    continue
                if _mark_brackets(body) or body.rstrip().endswith(":"):
                    close_cur()
                    current_q = int(mf.group(1))
                    cur = {"q": current_q, "part": "",
                           "points": [], "raw": [], "total": None}
                    consume(body)
                    continue

            # ── Continuation of the open part ──
            if cur is not None:
                if re.search(r"indicative\s+content", ln, re.IGNORECASE):
                    levels = {"qnum": cur["q"], "part": cur["part"],
                              "points": [], "max": 0}
                    continue
                if _mark_brackets(ln):
                    text = " ".join(pending + [ln]) if pending else ln
                    pending = []
                    consume(text)
                elif re.search(r"[a-z]", ln):
                    # wrapped answer text — hold until its bracket arrives
                    pending.append(re.sub(r"^[•·–-]\s*", "", ln.strip()))
                continue

    close_cur()
    finish_levels()   # levels block running off the end of the document
    return questions


# --------------------------------------------------------------------------- #
# Question-paper parsing
# --------------------------------------------------------------------------- #
GAP_RE = re.compile(r"_{3,}|\.{6,}")
PART_PAPER_RE = re.compile(r"^\(([a-z])\)\s*(.*)$")
QNUM_PAPER_RE = re.compile(r"^(\d{1,2})\s+(\S.*)$")
OPTION_RE = re.compile(r"^([A-G])\s+(\S.*?)\.?$")
BANK_RE = re.compile(r"^([A-G])\s+([A-Za-zÀ-ÿ].*?)\s*$")

INSTR_KEYWORDS = [
    "empareja", "escribe la letra", "pon una marca", "put a tick", "tick",
    "rellena los espacios", "fill in the gaps", "complete the following",
    "translate", "answer the following", "mira las", "lee ",
]


def classify(instruction, has_gaps, has_wordbank, letter_answers):
    s = strip_accents(instruction.lower())
    if "translate" in s:
        return "translation"
    if has_wordbank:
        return "wordbank"
    if "empareja" in s or "escribe la letra" in s:
        return "matching"
    if "tick" in s or "pon una marca" in s or "put a tick" in s or "marca" in s:
        return "mcq"
    # "answer the following questions" = discrete questions -> short answer,
    # even though each answer sits on a blank line.
    if "answer the following" in s:
        return "short_answer"
    if "complete the following" in s or "fill in the gaps" in s or has_gaps:
        return "gapfill"
    if letter_answers:
        return "mcq"
    return "short_answer"


# Question numbers sit in the left margin; body text starts further right.
QNUM_MAX_X = 95


def _locate_qnum(pages, page_i, n, min_top=0.0, max_top=None):
    """y-top of the printed question number `n` on page `page_i`, searching the
    left margin within [min_top, max_top]. None if not found."""
    if page_i >= len(pages):
        return None
    limit = max_top if max_top is not None else pages[page_i]["height"]
    best = None
    for w in pages[page_i]["words"]:
        if (w["text"].rstrip(".") == str(n) and w["x0"] < QNUM_MAX_X
                and min_top <= w["top"] <= limit):
            if best is None or w["top"] < best:
                best = float(w["top"])
    return best


# CCEA pages reserve the bottom strip for barcodes/doc codes and the top strip
# for running headers — exclude both from snapshots.
PAGE_FOOTER_PT = 48
PAGE_HEADER_PT = 36


def _regions_between(pages, start, end, max_span=3):
    """Page/y regions from `start` (page, y) up to `end` (page, y) or the end of
    the start page run. Capped at `max_span` pages so back-matter never bleeds
    into the final question."""
    sp, sy = start
    ep, ey = end if end else (min(sp + max_span - 1, len(pages) - 1), None)
    ep = min(ep, sp + max_span - 1)
    regions = []
    for p in range(sp, ep + 1):
        if p >= len(pages):
            break
        height = pages[p]["height"]
        y0 = sy if p == sp else PAGE_HEADER_PT
        bounded = end and p == ep and ey is not None
        # Unbounded bottom = rest of the page → stop above the barcode strip.
        y1 = ey if bounded else height - PAGE_FOOTER_PT
        # Skip pages contributing only a margin sliver (e.g. the next question
        # starts near the top of a later page).
        if y1 - y0 < 30:
            continue
        regions.append({"page": p, "y0": round(max(0.0, y0 - 8), 1),
                        "y1": round(min(height, y1), 1)})
    return regions


def parse_paper(pages, ms):
    """Segment the paper into questions and merge in mark-scheme answers.

    Each returned question additionally carries:
      * pageNum  — 1-indexed page where the question starts
      * regions  — [{page, y0, y1}] covering the question's printed area,
                   used to render a pixel-perfect snapshot of the original.
    """
    # Flatten paper into (page, line) pairs. Skip the cover page (page 0) so
    # instructions like "TIME 1 hour." can't be mistaken for question 1, then
    # begin at the first real "1 <Title>" (optionally after "Section A").
    all_lines = []
    started = False
    for pi in range(1, len(pages)):
        for ln in clean_lines(pages[pi]["lines"]):
            if not started:
                if re.match(r"^Section\s+[A-Z]\b", ln, re.IGNORECASE):
                    started = True
                    continue
                if QNUM_PAPER_RE.match(ln) and ln.split()[0] == "1":
                    started = True
                else:
                    continue
            all_lines.append((pi, ln))

    # Split into question blocks by detecting "<n> <Title>". The mark scheme is
    # the source of truth for which numbers exist, so a skipped number (a start
    # line the text layer mangled) no longer swallows every later question: we
    # accept the next known MS number and synthesise the gap afterwards.
    ms_qnums = set(ms.keys())
    blocks, current, expected = [], None, 1
    for pi, ln in all_lines:
        mnum = QNUM_PAPER_RE.match(ln)
        accept = False
        if mnum and not PART_PAPER_RE.match(ln):
            n = int(mnum.group(1))
            if n == expected:
                accept = True
            elif (expected < n <= expected + 2 and n in ms_qnums
                  and current is not None and current["body"]):
                accept = True   # numbering jumped — recover instead of stalling
        if accept:
            if current:
                blocks.append(current)
            n = int(mnum.group(1))
            current = {"n": n, "title": mnum.group(2).strip(),
                       "body": [], "page": pi}
            expected = n + 1
        elif current is not None:
            current["body"].append(ln)
    if current:
        blocks.append(current)

    # Locate each block's printed number on its page (left margin).
    prev_page, prev_top = 1, 0.0
    for blk in blocks:
        min_top = prev_top + 1 if blk["page"] == prev_page else 0.0
        top = _locate_qnum(pages, blk["page"], blk["n"], min_top)
        blk["top"] = top if top is not None else 0.0
        if top is not None:
            prev_page, prev_top = blk["page"], top

    # Recover questions the line parser missed entirely (typically diagram-only
    # pages with little extractable text): the MS says they exist, so search the
    # page window between the surrounding detected questions for the printed
    # number itself.
    known = {b["n"] for b in blocks}
    for n in sorted(ms_qnums - known):
        before = [b for b in blocks if b["n"] < n]
        after = [b for b in blocks if b["n"] > n]
        lo = (before[-1]["page"], before[-1]["top"]) if before else (1, 0.0)
        hi = (after[0]["page"], after[0]["top"]) if after else (len(pages) - 1, None)
        found = None
        for p in range(lo[0], hi[0] + 1):
            top = _locate_qnum(pages, p, n,
                               min_top=lo[1] + 5 if p == lo[0] else 0.0,
                               max_top=hi[1] if (p == hi[0] and hi[1] is not None) else None)
            if top is not None:
                found = {"n": n, "title": "", "body": [], "page": p, "top": top}
                break
        if found:
            blocks.append(found)
            print(f"[info] Q{n} recovered geometrically on page {found['page'] + 1}",
                  file=sys.stderr)
        else:
            print(f"[warn] Q{n} in mark scheme but not found in paper", file=sys.stderr)
    blocks.sort(key=lambda b: (b["page"], b["top"], b["n"]))

    # Compute each block's printed region: from its number down to the next
    # block's number (or capped page run for the last one).
    for i, blk in enumerate(blocks):
        nxt = blocks[i + 1] if i + 1 < len(blocks) else None
        end = (nxt["page"], nxt["top"] - 4) if nxt else None
        blk["regions"] = _regions_between(pages, (blk["page"], blk["top"]), end)

    questions = []
    for blk in blocks:
        q = build_question(blk, ms.get(blk["n"], {}))
        # A question with no parts (paper unparsed AND no mark-scheme entry to
        # synthesise from) is unanswerable noise — drop rather than serve it.
        if not q["parts"]:
            print(f"[warn] Q{q['n']} dropped: no answerable parts", file=sys.stderr)
            continue
        q["pageNum"] = blk["page"] + 1
        q["regions"] = blk["regions"]
        questions.append(q)
    questions.sort(key=lambda q: q["n"])
    return questions


def build_question(blk, ms_q):
    n = blk["n"]
    body = blk["body"]

    # Separate instruction/context (before first part) from the parts region.
    first_part_idx = next((i for i, ln in enumerate(body)
                           if PART_PAPER_RE.match(ln)), len(body))
    head = body[:first_part_idx]
    parts_region = body[first_part_idx:]

    # Word bank: consecutive 'A word' / 'B word' single-token-ish lines in head.
    wordbank = []
    context_lines = []
    for ln in head:
        mb = BANK_RE.match(ln)
        if mb and len(mb.group(2).split()) <= 3 and not GAP_RE.search(ln):
            wordbank.append({"label": mb.group(1), "word": mb.group(2).strip()})
        else:
            context_lines.append(ln)
    if len(wordbank) < 3:           # too few -> not really a bank
        context_lines = head
        wordbank = []

    instruction = ""
    for ln in context_lines:
        if any(k in strip_accents(ln.lower()) for k in INSTR_KEYWORDS):
            instruction += (" " + ln)
    instruction = instruction.strip()

    # Shared option list for matching questions: labelled paragraphs A.. in head.
    shared_options = []
    for ln in context_lines:
        mo = re.match(r"^([A-G])\s+(\S.*)$", ln)
        if mo and len(mo.group(2).split()) >= 2:
            shared_options.append({"label": mo.group(1), "text": mo.group(2).strip()})

    def strip_marks(t):
        return re.sub(r"\s*\[\d+\]\s*$", "", t).strip()

    # Parse parts.
    parts, cur = [], None
    has_gaps = False
    for ln in parts_region:
        mp = PART_PAPER_RE.match(ln)
        if mp:
            if cur:
                parts.append(cur)
            stem = mp.group(2).strip()
            if GAP_RE.search(stem):
                has_gaps = True
            cur = {"part": mp.group(1),
                   "stem": strip_marks(GAP_RE.sub(" ____ ", stem)),
                   "options": []}
        elif cur is not None:
            mo = OPTION_RE.match(ln)
            if mo and mo.group(1) in "ABCDEFG" and len(mo.group(1)) == 1:
                cur["options"].append({"label": mo.group(1),
                                       "text": strip_marks(mo.group(2))})
            else:
                if GAP_RE.search(ln):
                    has_gaps = True
                extra = strip_marks(GAP_RE.sub(" ____ ", ln))
                cur["stem"] = strip_marks((cur["stem"] + " " + extra).strip())
    if cur:
        parts.append(cur)
    for p in parts:
        p["stem"] = strip_marks(p["stem"])

    # Merge mark-scheme answers + decide marks.
    def _letter_of(ans):
        """Single-letter MCQ answer ('A'), ignoring inline mark tags."""
        clean = re.sub(r"\s*\[\d+\]", "", ans.get("raw", "")).strip()
        if len(ans.get("points", [])) <= 1 and re.fullmatch(r"[A-G]", clean):
            return clean
        return None

    ms_parts = ms_q.get("parts", {})
    letter_answers = False
    for p in parts:
        a = ms_parts.get(p["part"])
        if a:
            p["marks"] = a["marks"]
            p["answer"] = {"raw": a["raw"], "points": a["points"]}
            if _letter_of(a):
                letter_answers = True
        else:
            p["marks"] = 1
            p["answer"] = {"raw": "", "points": [{"marks": 1, "accept": []}]}

    # If the paper had no detectable parts but the MS does, synthesise them.
    if not parts and ms_parts:
        for part in ms_q.get("order", sorted(ms_parts)):
            a = ms_parts[part]
            parts.append({"part": part, "stem": "", "options": [],
                          "marks": a["marks"],
                          "answer": {"raw": a["raw"], "points": a["points"]}})
            if _letter_of(a):
                letter_answers = True

    qtype = classify(instruction + " " + " ".join(context_lines),
                     has_gaps, bool(wordbank), letter_answers)

    # Letter pool for matching / mcq-from-a-shared-list: union of any captured
    # option labels and every letter that appears as a correct answer (so image
    # -only matching questions still present the full set of choices).
    answer_letters = {lt for p in parts
                      for lt in [_letter_of(p["answer"])] if lt}
    opt_labels = sorted(set(o["label"] for o in shared_options) | answer_letters)

    # Context = the reading passage (option / instruction lines removed).
    option_line_set = {o["text"] for o in shared_options}
    passage = [ln for ln in context_lines
               if ln not in option_line_set
               and not any(k in strip_accents(ln.lower()) for k in INSTR_KEYWORDS)
               and not re.match(r"^[A-G]\s", ln)]

    total = sum(p["marks"] for p in parts)
    return {
        "n": n,
        "title": blk["title"],
        "type": qtype,
        "instruction": instruction,
        "context": "\n".join(passage).strip(),
        "options": shared_options,
        "optionLabels": opt_labels if qtype in ("matching", "mcq") else [],
        "wordbank": wordbank,
        "parts": parts,
        "marks": total,
    }


# --------------------------------------------------------------------------- #
def strip_accents(s):
    return "".join(c for c in unicodedata.normalize("NFD", s)
                   if unicodedata.category(c) != "Mn")


def detect_meta(pages, args):
    head = "\n".join(pages[0]["lines"]) if pages else ""
    code = None
    mcode = re.search(r"\[([A-Z]{2,4}\d{2,3})\]", head)
    if mcode:
        code = mcode.group(1)
    munit = re.search(r"Unit\s+\d+:[^\n]*", head)
    myear = re.search(r"\b(20\d{2})\b", head)
    return {
        "subject": args.subject,
        "level": args.level,
        "tier": args.tier,
        "unit": (munit.group(0).strip() if munit else None),
        "paperCode": code or args.code,
        "year": (myear.group(1) if myear else None),
    }


def main():
    ap = argparse.ArgumentParser(description="CCEA past paper -> JSON question bank")
    ap.add_argument("paper")
    ap.add_argument("markscheme")
    ap.add_argument("--subject", required=True)
    ap.add_argument("--level", default="GCSE")
    ap.add_argument("--tier", default=None)
    ap.add_argument("--code", default=None)
    ap.add_argument("--subjectMode", default="fuzzy",
                    choices=["fuzzy", "presence", "exact"],
                    help="Default marking mode for free-text answers in this subject")
    ap.add_argument("--out", default="-")
    args = ap.parse_args()

    paper_pages = extract_pages(args.paper)
    ms_pages = extract_pages(args.markscheme)

    ms = parse_markscheme(ms_pages)
    questions = parse_paper(paper_pages, ms)
    meta = detect_meta(ms_pages or paper_pages, args)
    meta["subjectMode"] = args.subjectMode
    meta["totalMarks"] = sum(q["marks"] for q in questions)

    doc = {"meta": meta, "questions": questions}
    out = json.dumps(doc, ensure_ascii=False, indent=2)
    if args.out == "-":
        sys.stdout.buffer.write(out.encode("utf-8"))
    else:
        with open(args.out, "w", encoding="utf-8") as fh:
            fh.write(out)
        # Validation summary to stderr.
        print(f"[ok] {len(questions)} questions, {meta['totalMarks']} marks "
              f"-> {args.out}", file=sys.stderr)
        for q in questions:
            print(f"  Q{q['n']:>2} {q['type']:<12} "
                  f"{len(q['parts'])} parts / {q['marks']} marks  {q['title'][:34]}",
                  file=sys.stderr)


if __name__ == "__main__":
    main()
