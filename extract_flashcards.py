#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
Universal CCEA-style GCSE specification flashcard extractor.
Handles:
  - Numbered specs (e.g. Double Award Science): outcomes numbered X.Y.Z
  - Bulleted specs (e.g. Technology & Design):  outcomes are bullet-point lists
"""

import json
import re
import sys
import io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

# ─────────────────────────────────────────────────────────────────────────────
# Shared regexes
# ─────────────────────────────────────────────────────────────────────────────

# Science spec: "3.X Biology/Chemistry/Physics Unit B1"
SCIENCE_UNIT_RE = re.compile(
    r"^3\.\d\s+(?:Biology|Chemistry|Physics)\s+Unit\s+([A-Z]\d)", re.IGNORECASE
)
# T&D spec: "3.1 Unit 1: Technology and Design…"
TD_UNIT_RE = re.compile(r"^3\.\d+\s+Unit\s+(\d+):", re.IGNORECASE)
# Unit 2 optional areas: "Option A: Electronic…"
TD_OPTION_RE = re.compile(r"^Option\s+([A-C]):", re.IGNORECASE)

# Common section declaration (both specs)
NEW_SECTION_RE = re.compile(r"^(\d+\.\d+)\s+Students should be able to:")

# Science spec: 3-level numbered outcome (possibly with left-column label prefix)
OUTCOME_RE = re.compile(r"^(?:.+?\s)?(\d+\.\d+\.\d+)\s+(.+)$")

# T&D spec: section number + inline first bullet  "1.12 • text"
TD_INLINE_SEC_RE = re.compile(r"^(\d+\.\d+)\s+[•]\s*(.+)$")

# T&D spec: bullet line
BULLET_RE = re.compile(r"^[•]\s*(.+)$")

# T&D spec: sub-item line (dash variants)
SUBITEM_RE = re.compile(r"^[−–—\-]\s*(.+)$")

# T&D spec: merged left-column label + right-column content on one line
# e.g. "Cylinders appearance and circuit symbol;"
#      "Safety mechanical control systems."
#      "Flowcharts flowcharts; and"
MERGED_LABEL_RE = re.compile(
    r"^([A-Z][\w–—/\-]{0,22}"           # title-case label word
    r"(?:\s+(?:of|and|or|for|the|in))?" # optional connective (e.g. "Conversion of")
    r")\s+([−–—\-•a-z].{10,})$"         # content: starts lower/dash, ≥10 chars
)

PROSE_STARTERS = {
    "in", "they", "students", "and", "well", "as", "the", "this", "it",
    "these", "by", "for", "however", "although", "where", "through",
    "finally", "any", "at", "both", "each", "if", "an", "of", "here",
    "while", "throughout", "additionally", "during", "we", "a", "its",
}

INST_VERB_RE = re.compile(
    r"^(?:demonstrate knowledge(?:\s+and\s+understanding)?(?:\s+(?:that|of|and))?\s*"
    r"|demonstrate understanding(?:\s+(?:that|of))?\s*"
    r"|demonstrate awareness(?:\s+of)?\s*"
    r"|recall(?:\s+(?:that|the))?\s*"
    r"|recognise(?:\s+that)?\s*"
    r"|identify(?:\s+and\s+\w+)?\s*"
    r"|explore\s*"
    r"|evaluate\s*"
    r"|show that they (?:understand and can explain|know|understand)\s*"
    r"|investigate(?:\s+(?:the|how|what|a|and))?\s*"
    r"|carry\s+out\s*)",
    re.IGNORECASE,
)


# ─────────────────────────────────────────────────────────────────────────────
# Shared helpers
# ─────────────────────────────────────────────────────────────────────────────

def is_toc_unit_header(line: str) -> bool:
    return bool(re.search(r"\s\d{1,3}\s*$", line.rstrip()))


def is_noise(line: str) -> bool:
    s = line.strip()
    sl = s.lower()
    if not s:
        return True
    if re.match(r"^\d{1,3}$", s):
        return True
    if sl.startswith("content learning outcomes"):
        return True
    if sl.startswith("students should be able to:"):
        return True
    if "ccea gcse" in sl:
        return True
    if re.match(r"^version\s+\d", sl):
        return True
    if "prescribed practical" in sl:
        return True
    if "other practical activity" in sl:
        return True
    return False


def is_prose_line(line: str) -> bool:
    line = line.strip()
    if not line:
        return True
    if len(line) > 75:
        return True
    if line.endswith("."):
        return True
    first = line.split()[0].lower() if line.split() else ""
    return first in PROSE_STARTERS


def clean(s: str) -> str:
    s = re.sub(r"\s+", " ", s).strip()
    s = re.sub(r"[;,]?\s*\band\s*$", "", s, flags=re.IGNORECASE)
    s = re.sub(r"[;,]?\s*\bor\s*$",  "", s, flags=re.IGNORECASE)
    # Strip leading "and"/"or"/";" continuation artifacts from bullet splits
    s = re.sub(r"^(?:and|or)[;,]?\s+", "", s, flags=re.IGNORECASE)
    return s.rstrip(";,.").strip()


def strip_instruction(text: str) -> str:
    for _ in range(3):
        new = INST_VERB_RE.sub("", text, count=1).strip()
        new = re.sub(r"^that\s+", "", new, flags=re.IGNORECASE).strip()
        # Remove leading "and"/"or" left by stripping an instruction verb
        new = re.sub(r"^(?:and|or)\s+", "", new, flags=re.IGNORECASE).strip()
        if new == text:
            break
        text = new
    return text


# Keywords that imply a method/procedure card
_METHOD_RE = re.compile(
    r"\b(?:practical|experiment|method|procedure|technique|protocol|"
    r"demonstrat(?:e|ing|ion)|investigation|test(?:ing)?|measure(?:ment)?|"
    r"prepare|preparation|carry\s+out|use\s+(?:a|the)\s+\w+\s+to)\b",
    re.IGNORECASE,
)

# Keywords that imply a definition card
_DEF_RE = re.compile(
    r"\b(?:term|definition|mean(?:ing)?|defined?\s+as|known\s+as|"
    r"what\s+is\s+meant|concept\s+of)\b",
    re.IGNORECASE,
)


def make_question(fact: str) -> str:
    f = fact.lower()

    # ── Equations / formulas ──────────────────────────────────────────────────
    if re.search(r"\b(?:equation|formula)\b", f):
        m = re.search(r"(?:equation|formula)\s+(?:for|to)\s+([\w\s,/]+)", f)
        subj = m.group(1).strip() if m else fact[:60]
        return f"State the equation for {subj}"

    # ── Definitions ───────────────────────────────────────────────────────────
    if re.search(r"\bis defined as\b|\bknown as\b|\bthe term\b", f):
        m = re.search(r"([\w\s\-/()]+?)\s+is\s+(?:defined as|known as)", fact)
        subj = m.group(1).strip() if m else fact[:60]
        return f"Define {subj}"

    if re.match(r"^define\s+", f, re.IGNORECASE):
        return "Define: " + re.sub(r"^define\s+", "", fact, flags=re.IGNORECASE)[:90]

    if _DEF_RE.search(f) and len(fact) < 100:
        return "Define: " + fact[:90]

    # ── Compare / contrast ────────────────────────────────────────────────────
    if re.search(r"\b(?:compare|contrast|differ|unlike)\b", f):
        body = re.sub(
            r"^(?:compare and contrast|compare|contrast|distinguish between)\s+",
            "", fact, flags=re.IGNORECASE
        )
        return "Compare: " + body[:90]

    # ── Explain ───────────────────────────────────────────────────────────────
    if re.match(r"^explain\s+", f, re.IGNORECASE):
        body = re.sub(r"^explain\s+(?:how|that|why|the|a|an)?\s*", "", fact, flags=re.IGNORECASE)
        return "Explain: " + body[:90]

    # Implicit "explain how/why" — has causal keywords
    if re.search(r"\b(?:because|therefore|causes?|leads?\s+to|results?\s+in|"
                 r"affects?|increases?|decreases?|why)\b", f) and len(fact) > 40:
        return "Explain: " + fact[:90]

    # ── Methods / practicals ─────────────────────────────────────────────────
    # Also catch gerund-led procedural phrases: "Using X to…", "Testing X by…"
    _GERUND_METHOD = re.match(
        r"^(?:using|testing|preparing|measuring|making|carrying|drawing|"
        r"applying|investigating|observing|recording|calculating)\b",
        f
    )
    if _METHOD_RE.search(f) or _GERUND_METHOD:
        body = re.sub(r"^(?:describe|demonstrate|carry\s+out|perform)\s+(?:a\s+|the\s+)?",
                      "", fact, flags=re.IGNORECASE).strip()
        return "Describe the method for: " + body[:80]

    # ── Describe ──────────────────────────────────────────────────────────────
    if re.match(r"^describe\s+", f, re.IGNORECASE):
        body = re.sub(r"^describe\s+(?:the\s+|a\s+)?", "", fact, flags=re.IGNORECASE)
        return "Describe: " + body[:90]

    # ── State / recall ────────────────────────────────────────────────────────
    if re.match(r"^(?:state|recall)\s+", f, re.IGNORECASE):
        body = re.sub(r"^(?:state|recall)\s+(?:that\s+|the\s+)?", "", fact, flags=re.IGNORECASE)
        return "State: " + body[:90]

    # ── Calculate ─────────────────────────────────────────────────────────────
    if re.match(r"^calculate\s+", f, re.IGNORECASE):
        return "Calculate: " + re.sub(r"^calculate\s+", "", fact, flags=re.IGNORECASE)[:90]

    if re.match(r"^use\s+the\s+(?:equation|relationship|formula)", f, re.IGNORECASE):
        return "Calculate using: " + fact[:90]

    # ── Identify / name / list ────────────────────────────────────────────────
    if re.match(r"^(?:identify|name|list|give\s+examples?)\s+", f, re.IGNORECASE):
        body = re.sub(r"^(?:identify|name|list|give\s+examples?(?:\s+of)?)\s+",
                      "", fact, flags=re.IGNORECASE)
        return "Identify: " + body[:90]

    # ── Draw / sketch / analyse ───────────────────────────────────────────────
    if re.match(r"^(?:analyse|analyze|draw|sketch|select|apply|perform|use)\s+", f, re.IGNORECASE):
        first_verb = re.match(r"^(\w+)", fact).group(1).capitalize()
        rest = re.sub(r"^\w+\s+", "", fact)
        return f"{first_verb}: " + rest[:90]

    # ── Fallback: short facts → "What is …?", long → "Describe …?" ───────────
    if len(fact) < 80:
        # Try to generate a more meaningful question from "X is Y" noun phrases.
        # Only match when the subject looks like a proper noun/term (not a
        # question word or sentence fragment starting with "How"/"Why" etc.)
        # Skip "X is Y" extraction if fact starts with a question/adverb word
        _Q_WORD = re.compile(r"^(?:how|why|what|when|where|which|who|whether|"
                             r"how\s+and|why\s+and)\b", re.IGNORECASE)
        noun_m = None if _Q_WORD.match(fact) else re.match(
            r"^((?:the\s+)?[A-Z][\w\s\-/()]{3,45}?)\s+"
            r"(?:is|are|was|were|includes?|consists?\s+of|refers?\s+to)\s+(.{10,})",
            fact
        )
        if noun_m:
            subj = noun_m.group(1).strip().rstrip(".,;")
            if len(subj.split()) <= 5:
                return f"What is {subj}"   # no "?" here — caller appends it
        return "What is: " + fact

    return "Describe: " + fact[:90]


# ─────────────────────────────────────────────────────────────────────────────
# NUMBERED SPEC (Science) — existing logic
# ─────────────────────────────────────────────────────────────────────────────

def is_content_label_numbered(line: str, peek_next: str) -> bool:
    if not line or len(line) > 55:
        return False
    if line.startswith("•"):
        return False
    if OUTCOME_RE.match(peek_next) or NEW_SECTION_RE.match(peek_next):
        return True
    if line[0].isupper() and peek_next and peek_next[0].islower():
        return True
    if line[0].isupper() and peek_next and "in this section" in peek_next.lower():
        return True
    return False


def build_section_map_numbered(lines: list) -> dict:
    current_unit = None
    result = {}
    n = len(lines)
    i = 0
    while i < n:
        s = lines[i].strip()
        um = SCIENCE_UNIT_RE.match(s)
        if um and not is_toc_unit_header(lines[i]):
            current_unit = um.group(1)
        if s.lower() == "content learning outcomes" and current_unit:
            sec_no = None
            for j in range(i + 1, min(i + 6, n)):
                sm = NEW_SECTION_RE.match(lines[j].strip())
                if sm:
                    sec_no = sm.group(1)
                    break
            if sec_no and (current_unit, sec_no) not in result:
                for back in range(1, 25):
                    idx = i - back
                    if idx < 0:
                        break
                    prev = lines[idx].strip()
                    if not prev:
                        continue
                    if "ccea gcse" in prev.lower():
                        break
                    if re.match(r"^\d{1,3}$", prev):
                        continue
                    if prev.lower().startswith("in this"):
                        continue
                    if is_prose_line(prev):
                        continue
                    if len(prev) > 2 and not prev[0].isdigit():
                        result[(current_unit, sec_no)] = prev
                        break
        i += 1
    return result


def extract_cards_numbered(spec_text: str) -> list:
    lines = spec_text.split("\n")
    n = len(lines)
    section_map = build_section_map_numbered(lines)

    flashcards = []
    current_unit   = None
    current_sec_no = None
    current_topic  = "General"

    i = 0
    while i < n:
        raw = lines[i]
        s   = raw.strip()

        um = SCIENCE_UNIT_RE.match(s)
        if um and not is_toc_unit_header(raw):
            current_unit   = um.group(1)
            current_sec_no = None
            current_topic  = "General"
            i += 1
            continue

        if current_unit is None:
            i += 1
            continue

        sm = NEW_SECTION_RE.match(s)
        if sm:
            current_sec_no = sm.group(1)
            current_topic  = section_map.get(
                (current_unit, current_sec_no), current_topic
            )
            i += 1
            continue

        om = OUTCOME_RE.match(s)
        if om and current_sec_no:
            outcome_text = om.group(2).strip()
            i += 1

            while i < n:
                nxt = lines[i].strip()
                if OUTCOME_RE.match(nxt):
                    break
                if NEW_SECTION_RE.match(nxt):
                    break
                um2 = SCIENCE_UNIT_RE.match(nxt)
                if um2 and not is_toc_unit_header(lines[i]):
                    break
                if is_noise(nxt):
                    i += 1
                    continue
                if not nxt:
                    i += 1
                    continue

                peek_idx = i + 1
                while peek_idx < n and not lines[peek_idx].strip():
                    peek_idx += 1
                peek = lines[peek_idx].strip() if peek_idx < n else ""

                if is_content_label_numbered(nxt, peek):
                    i += 1
                    continue

                if is_prose_line(nxt) and "in this section" in nxt.lower():
                    break

                outcome_text += " " + nxt
                i += 1

            outcome_text = clean(outcome_text)
            if len(outcome_text) < 10:
                continue

            facts = []
            if "•" in outcome_text:
                chunks = outcome_text.split("•")
                intro  = clean(chunks[0])
                for bullet in chunks[1:]:
                    b = clean(bullet)
                    if len(b) < 6:
                        continue
                    if intro and len(intro) > 10 and not intro.lower().endswith(":"):
                        facts.append(intro + " — " + b)
                    else:
                        facts.append(b)
            else:
                # Split on semicolons when there are ≥2 meaningful segments (science list outcomes)
                semi_parts = [clean(p) for p in outcome_text.split(";") if len(clean(p)) >= 8]
                if len(semi_parts) >= 2:
                    # Check first part still has a verb/context, otherwise keep whole
                    has_verb = bool(re.search(
                        r"\b(?:is|are|was|were|includes?|consists?|refers?|"
                        r"causes?|describes?|means?|allows?|contains?)\b",
                        semi_parts[0], re.IGNORECASE
                    ))
                    if has_verb or len(semi_parts[0]) > 30:
                        facts.extend(semi_parts)
                    else:
                        # First part is a header phrase — prepend it to each child
                        header = semi_parts[0]
                        for part in semi_parts[1:]:
                            facts.append(f"{header}: {part}")
                else:
                    facts.append(outcome_text)

            for raw_fact in facts:
                raw_fact = clean(raw_fact).lstrip(": –—").strip()
                if len(raw_fact) < 8 or len(raw_fact) > 600:
                    continue
                answer = strip_instruction(raw_fact)
                answer = clean(answer).lstrip(": –—").strip()
                if len(answer) < 6:
                    answer = raw_fact
                answer = re.sub(r"^(?:and|or)\s+(?:use|recall|apply)\s+",
                                "", answer, flags=re.IGNORECASE).strip()
                answer = re.sub(r"\.\s+[A-Za-z\s\-–]{1,30}(?:and|or)\s*$", ".", answer).strip()
                answer = re.sub(r"\.\s+[A-Za-z\s\-–]{1,20}$", ".", answer).strip()
                if answer:
                    answer = answer[0].upper() + answer[1:]
                question = make_question(answer) + "?"
                flashcards.append({
                    "question": question,
                    "answer":   answer,
                    "topic":    current_topic,
                    "unit":     f"Unit {current_unit}",
                    "topicNo":  current_sec_no,
                    "tier":     "",
                })
            continue

        i += 1

    seen, unique = set(), []
    for c in flashcards:
        key = (c["unit"], c["question"][:70], c["answer"][:60])
        if key not in seen:
            seen.add(key)
            unique.append(c)

    return sorted(unique, key=lambda c: (c["unit"], c["topicNo"], c["question"]))


# ─────────────────────────────────────────────────────────────────────────────
# BULLETED SPEC (T&D-style) — new logic
# ─────────────────────────────────────────────────────────────────────────────

def _td_is_standalone_label(line: str) -> bool:
    """True if line looks like a two-column content label fragment (T&D spec)."""
    if not line:
        return False
    if len(line) > 28:
        return False
    # Must start with a letter (not digit, "=", symbol)
    if not line[0].isalpha():
        return False
    # Must be at least 4 characters (excludes "of", "or", "at", stray letters)
    if len(line) < 4:
        return False
    # Lines with semicolons are sentence/list fragments, not labels
    if ";" in line:
        return False
    # Lines ending with sentence-terminal, list, or structural punctuation
    if line[-1] in ".):":
        return False
    # Formula lines contain digits or math operators
    if re.search(r"\d", line):
        return False
    if any(c in line for c in "=×÷±"):
        return False
    return True


def _td_append_topic(current: str, fragment: str) -> str:
    """Append a label fragment to the current topic, joining with no space when
    the current topic ends with a hyphen/dash (e.g. 'Input–process–' + 'output')."""
    if not current or current == "General":
        return fragment
    if current[-1] in ("–", "—", "-"):
        return current + fragment
    return current + " " + fragment


def _td_peek(lines, idx, n):
    for j in range(idx + 1, min(idx + 5, n)):
        s = lines[j].strip()
        if s:
            return s
    return ""


def extract_cards_bulleted(spec_text: str) -> list:
    lines = spec_text.split("\n")
    n = len(lines)

    flashcards = []
    seen = set()

    current_unit   = None
    current_option = ""
    current_group  = "General"
    current_sec_no = None
    current_topic  = "General"
    current_bullet = None   # text being accumulated for current bullet

    def emit(bullet_text: str):
        if not bullet_text or not current_sec_no or not current_unit:
            return
        text = clean(bullet_text).lstrip(": –—").strip()
        if len(text) < 8 or len(text) > 600:
            return
        answer = strip_instruction(text)
        answer = clean(answer).lstrip(": –—").strip()
        if len(answer) < 6:
            answer = text
        if answer:
            answer = answer[0].upper() + answer[1:]
        question = make_question(answer) + "?"
        unit_str = f"Unit {current_unit}"
        if current_option:
            unit_str += f" Option {current_option}"
        key = (unit_str, question[:70], answer[:60])
        if key not in seen:
            seen.add(key)
            flashcards.append({
                "question": question,
                "answer":   answer,
                "topic":    current_topic,
                "unit":     unit_str,
                "topicNo":  current_sec_no,
                "tier":     "",
            })

    in_subject_content = False   # True once we've passed "3 Subject Content"
    in_content_table   = False   # True inside a "Content Learning Outcomes" table
    pending_label      = []      # accumulate topic-label lines between section dec. and first bullet

    i = 0
    while i < n:
        raw = lines[i]
        s   = raw.strip()

        if not s:
            i += 1
            continue

        # ── Detect entry into subject content ────────────────────────────────
        if re.match(r"^3\s+Subject Content", s):
            in_subject_content = True
            i += 1
            continue

        if not in_subject_content:
            i += 1
            continue

        # ── Stop at non-content top-level sections (e.g. "4 Scheme of Assessment")
        if re.match(r"^[4-9]\s+[A-Z]", s) or re.match(r"^Appendix\s+\d", s, re.IGNORECASE):
            emit(current_bullet)
            current_bullet = None
            in_subject_content = False
            in_content_table   = False
            i += 1
            continue

        # ── Unit detection ───────────────────────────────────────────────────
        um = TD_UNIT_RE.match(s)
        if um and not is_toc_unit_header(raw):
            emit(current_bullet)
            current_bullet = None
            current_unit   = um.group(1)
            current_option = ""
            current_sec_no = None
            current_topic  = "General"
            in_content_table = False
            i += 1
            continue

        # ── Option detection (Unit 2 sub-options) ───────────────────────────
        om = TD_OPTION_RE.match(s)
        if om:
            emit(current_bullet)
            current_bullet = None
            current_option = om.group(1)
            current_sec_no = None
            current_topic  = "General"
            in_content_table = False
            i += 1
            continue

        # ── Group heading (appears just before "Content Learning Outcomes") ──
        peek = _td_peek(lines, i, n)
        if (
            peek.lower() == "content learning outcomes"
            and not s[0].isdigit()
            and "ccea" not in s.lower()
            and not re.match(r"^version", s, re.IGNORECASE)
            and len(s) < 70
        ):
            emit(current_bullet)
            current_bullet  = None
            current_group   = s
            in_content_table = False
            i += 1
            continue

        # ── "Content Learning Outcomes" header ───────────────────────────────
        if s.lower() == "content learning outcomes":
            in_content_table = True
            i += 1
            continue

        # ── Noise / CCEA header / version lines ─────────────────────────────
        if is_noise(s):
            i += 1
            continue

        if not in_content_table or current_unit is None:
            i += 1
            continue

        # ── Section declaration Pattern 1: "X.Y Students should be able to:" ─
        sm = NEW_SECTION_RE.match(s)
        if sm:
            emit(current_bullet)
            current_bullet  = None
            current_sec_no  = sm.group(1)
            current_topic   = current_group
            pending_label   = []
            i += 1
            continue

        # ── Section declaration Pattern 2: "X.Y • first-bullet" ─────────────
        im = TD_INLINE_SEC_RE.match(s)
        if im:
            emit(current_bullet)
            current_bullet  = im.group(2).strip()
            current_sec_no  = im.group(1)
            current_topic   = current_group
            pending_label   = []
            i += 1
            continue

        # ── From here we're inside a section ────────────────────────────────
        if current_sec_no is None:
            i += 1
            continue

        # ── New bullet ───────────────────────────────────────────────────────
        bm = BULLET_RE.match(s)
        if bm:
            emit(current_bullet)
            current_bullet = bm.group(1).strip()
            # Apply any pending label parts collected before the first bullet
            if pending_label:
                topic = pending_label[0]
                for part in pending_label[1:]:
                    topic = _td_append_topic(topic, part)
                current_topic = topic
                pending_label = []
            i += 1
            continue

        # ── Sub-item (contributes to current bullet) ─────────────────────────
        subm = SUBITEM_RE.match(s)
        if subm and current_bullet is not None:
            sub_text = subm.group(1).strip().rstrip(";,")
            # Avoid ":;" — if bullet already ends with ":", join without extra ";"
            if current_bullet.rstrip().endswith(":"):
                current_bullet += " " + sub_text
            else:
                current_bullet += "; " + sub_text
            i += 1
            continue

        # ── Lines that are NOT bullets/sub-items: label fragment or continuation
        if current_bullet is None:
            # Between section declaration and first bullet — collect topic label
            if _td_is_standalone_label(s):
                pending_label.append(s)
            i += 1
            continue

        # We have an active bullet. Decide: label fragment or continuation?

        # 0. Mid-line embedded bullet: "TopicLabel • new-outcome-text"
        #    e.g. "Ohm's law • show that they understand..."
        mid_bm = re.match(r"^([^•]{1,35})\s+[•]\s+(.+)$", s)
        if mid_bm:
            label_part  = mid_bm.group(1).strip()
            new_bullet  = mid_bm.group(2).strip()
            # Apply the label as a topic update if it looks reasonable
            if len(label_part) < 32 and not label_part.endswith(";"):
                current_topic = _td_append_topic(current_topic, label_part) \
                    if label_part.islower() else label_part
            emit(current_bullet)
            current_bullet = new_bullet
            i += 1
            continue

        # 1. Merged label line: "Word content-starting-lowercase/dash (≥10 chars)"
        mlm = MERGED_LABEL_RE.match(s)
        if mlm:
            label_part   = mlm.group(1).strip()
            content_part = mlm.group(2).strip()
            # Update topic from embedded label
            if len(label_part) > 2:
                if current_topic == current_group:
                    current_topic = label_part
                elif len(current_topic) < 60:
                    current_topic = _td_append_topic(current_topic, label_part)
            # The content part belongs to the current bullet
            current_bullet += " " + content_part
            i += 1
            continue

        # 2. Standalone short label fragment — skip it, accumulate into topic
        if _td_is_standalone_label(s):
            if current_topic == current_group:
                current_topic = s
            elif len(current_topic) < 80:
                current_topic = _td_append_topic(current_topic, s)
            i += 1
            continue

        # 3. Continuation — add to current bullet
        current_bullet += " " + s
        i += 1

    # Emit any final pending bullet
    emit(current_bullet)

    return sorted(flashcards, key=lambda c: (c["unit"], c["topicNo"], c["question"]))


# ─────────────────────────────────────────────────────────────────────────────
# Auto-detect spec type and dispatch
# ─────────────────────────────────────────────────────────────────────────────

def extract_cards(spec_text: str) -> list:
    # Science specs have many 3-level outcome numbers (X.Y.Z)
    three_level_count = len(re.findall(r"^\d+\.\d+\.\d+\s", spec_text, re.MULTILINE))
    if three_level_count > 15:
        return extract_cards_numbered(spec_text)
    else:
        return extract_cards_bulleted(spec_text)


# ─────────────────────────────────────────────────────────────────────────────
# Entry point — accepts optional filename argument, defaults to spec_text.txt
# ─────────────────────────────────────────────────────────────────────────────

import os

spec_file = sys.argv[1] if len(sys.argv) > 1 else "spec_text.txt"

if spec_file.lower().endswith(".pdf"):
    try:
        import pdfplumber
        with pdfplumber.open(spec_file) as pdf:
            pages = [p.extract_text() or "" for p in pdf.pages]
        text = "\n".join(pages)
    except Exception as e:
        sys.stderr.write(f"PDF extraction failed: {e}\n")
        sys.exit(1)
elif os.path.exists(spec_file):
    with open(spec_file, encoding="utf-8") as f:
        text = f.read()
else:
    sys.stderr.write(f"File not found: {spec_file}\n")
    sys.exit(1)

cards = extract_cards(text)
print(json.dumps(cards, ensure_ascii=False))
