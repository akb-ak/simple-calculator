#!/usr/bin/env python3
"""
qa_curriculum.py — Roadmap #4: measure topic-recognition accuracy, not vibes.

For every subject in the generated curriculum it checks two things against the
official CCEA spec text the structure was extracted from:

  1. Shape      — unit count, topic count, thinnest unit. Flags under-parsed
                  specs (e.g. Health & Social Care's 1 unit / 3 topics).
  2. Grounding  — what fraction of topic names are actually supported by words in
                  the spec PDF text. Catches AI-hallucinated / spurious topics.

Emits a red/green markdown report so a re-scrape regression is visible at a glance,
and exits non-zero under --strict if any subject is RED (CI-style gate).

Reads (defaults, written by the pipeline):
  spec_output/curriculum.json
  spec_output/raw/<level>_<subject>/spec_text.txt
Writes:
  spec_output/qa_report.md

Usage:
  ../pi-daemon/venv/bin/python qa_curriculum.py
  ../pi-daemon/venv/bin/python qa_curriculum.py --level A-level
  ../pi-daemon/venv/bin/python qa_curriculum.py --strict     # non-zero exit on RED
"""

import argparse
import json
import re
import sys
from pathlib import Path

STOPWORDS = {
    'the', 'and', 'of', 'a', 'an', 'to', 'in', 'for', 'on', 'with', 'as', 'at',
    'by', 'or', 'from', 'into', 'its', 'their', 'this', 'that', 'these', 'those',
    'is', 'are', 'be', 'using', 'use', 'within', 'between', 'about', 'study',
    'introduction', 'unit', 'part', 'and/or', 'other', 'including',
}

# Subjects whose spec genuinely has one assessment unit (coursework-led etc.) —
# don't penalise them for <2 units.
SINGLE_UNIT_OK = set()


def norm(s: str) -> str:
    for ch in '‐‑‒–—―−':
        s = s.replace(ch, '-')
    for ch in '‘’“”ʼ':
        s = s.replace(ch, "'")
    s = s.lower()
    s = re.sub(r'[^a-z0-9\s-]', ' ', s)
    return re.sub(r'\s+', ' ', s).strip()


def sig_tokens(name: str) -> list[str]:
    return [w for w in norm(name).split() if len(w) > 2 and w not in STOPWORDS]


def topic_grounded(name: str, spec_norm: str) -> bool:
    """True if most significant words of the topic appear in the spec text."""
    toks = sig_tokens(name)
    if not toks:
        return True  # nothing to check (e.g. "Speaking") — don't flag
    hits = sum(1 for t in toks if re.search(rf'\b{re.escape(t)}', spec_norm))
    return hits / len(toks) >= 0.5


def topic_names(unit: dict) -> list[str]:
    out = []
    for t in unit.get('topics', []):
        n = t.get('name') if isinstance(t, dict) else t
        if n and isinstance(n, str) and n.strip():
            out.append(n.strip())
    return out


def spec_text_for(out_root: Path, level: str, subject: str) -> str | None:
    safe = re.sub(r'[^\w]', '_', subject.lower()).strip('_')
    prefix = level.lower().replace("-", "")[:5]
    p = out_root / 'raw' / f'{prefix}_{safe}' / 'spec_text.txt'
    if p.exists():
        return p.read_text(encoding='utf-8')
    # Fall back to a run-collapsed match: some raw folders were scraped under
    # an older, punctuated form of the subject name (e.g. "Leisure, Travel and
    # Tourism"), which gives a double underscore on disk that the subject
    # name stored on the entry (punctuation already cleaned up) no longer has.
    target = re.sub(r'_+', '_', f'{prefix}_{safe}')
    raw_dir = out_root / 'raw'
    if raw_dir.is_dir():
        for child in raw_dir.iterdir():
            if re.sub(r'_+', '_', child.name) == target:
                alt = child / 'spec_text.txt'
                if alt.exists():
                    return alt.read_text(encoding='utf-8')
    return None


def assess(entry: dict, out_root: Path) -> dict:
    subject, level = entry['subject'], entry['level']
    units = entry.get('units', [])
    n_units = len(units)
    all_topics = [(u['name'], t) for u in units for t in topic_names(u)]
    n_topics = len(all_topics)
    thinnest = min((len(topic_names(u)) for u in units), default=0)

    spec = spec_text_for(out_root, level, subject)
    grounded_pct = None
    spurious = []
    if spec:
        spec_norm = norm(spec)
        grounded = 0
        for unit_name, t in all_topics:
            if topic_grounded(t, spec_norm):
                grounded += 1
            else:
                spurious.append(f'{unit_name} › {t}')
        grounded_pct = round(100 * grounded / n_topics) if n_topics else 0

    # Verdict
    reasons = []
    flag = '🟢'
    if n_units < 2 and subject not in SINGLE_UNIT_OK:
        reasons.append(f'only {n_units} unit')
        flag = '🔴'
    if n_topics < 6:
        reasons.append(f'only {n_topics} topics')
        flag = '🔴'
    if grounded_pct is not None and grounded_pct < 60:
        reasons.append(f'grounded {grounded_pct}%')
        flag = '🔴'
    if flag != '🔴':
        if thinnest <= 1:
            reasons.append('a unit has ≤1 topic'); flag = '🟡'
        if n_topics < 10:
            reasons.append(f'{n_topics} topics is thin'); flag = '🟡'
        if grounded_pct is not None and grounded_pct < 80:
            reasons.append(f'grounded {grounded_pct}%'); flag = '🟡'
        if not spec:
            reasons.append('no spec text to verify grounding'); flag = '🟡' if flag == '🟢' else flag

    return {
        'subject': subject, 'level': level, 'units': n_units, 'topics': n_topics,
        'thinnest': thinnest, 'grounded': grounded_pct, 'spurious': spurious,
        'flag': flag, 'reasons': reasons,
    }


RANK = {'🔴': 0, '🟡': 1, '🟢': 2}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--input', default='spec_output/curriculum.json')
    ap.add_argument('--out', default='spec_output/qa_report.md')
    ap.add_argument('--level', choices=['GCSE', 'A-level', 'both'], default='both')
    ap.add_argument('--strict', action='store_true', help='exit 1 if any subject is RED')
    args = ap.parse_args()

    in_file = Path(args.input)
    if not in_file.exists():
        sys.exit(f'ERROR: {in_file} not found — run generate_curriculum.py (or, for a spec-based '
                 'subject already in flashcard_decks.json, build_curriculum_from_decks.py) first.')
    out_root = in_file.parent
    entries = json.loads(in_file.read_text(encoding='utf-8'))
    if args.level != 'both':
        entries = [e for e in entries if e['level'] == args.level]

    results = [assess(e, out_root) for e in entries]
    results.sort(key=lambda r: (RANK[r['flag']], -(r['grounded'] or 0), r['subject']))

    counts = {'🔴': 0, '🟡': 0, '🟢': 0}
    for r in results:
        counts[r['flag']] += 1

    # ── Markdown report ──
    lines = ['# Topic-recognition QA report', '']
    lines.append(f'**{len(results)} subjects** — '
                 f'🔴 {counts["🔴"]} needs work · 🟡 {counts["🟡"]} review · 🟢 {counts["🟢"]} good')
    lines.append('')
    lines.append('| | Subject | Level | Units | Topics | Min/unit | Grounded | Notes |')
    lines.append('|---|---|---|---|---|---|---|---|')
    for r in results:
        g = f'{r["grounded"]}%' if r['grounded'] is not None else '—'
        notes = '; '.join(r['reasons'])
        lines.append(f'| {r["flag"]} | {r["subject"]} | {r["level"]} | {r["units"]} '
                     f'| {r["topics"]} | {r["thinnest"]} | {g} | {notes} |')

    flagged = [r for r in results if r['flag'] != '🟢' and r['spurious']]
    if flagged:
        lines += ['', '## Possibly-spurious topics (not found in spec text)', '']
        for r in flagged:
            lines.append(f'- **{r["subject"]}** ({r["level"]}):')
            for s in r['spurious'][:12]:
                lines.append(f'  - {s}')

    Path(args.out).write_text('\n'.join(lines) + '\n', encoding='utf-8')

    # ── Console summary ──
    print(f'\nTopic-recognition QA — {len(results)} subjects')
    print(f'  🔴 {counts["🔴"]}   🟡 {counts["🟡"]}   🟢 {counts["🟢"]}\n')
    for r in results:
        if r['flag'] == '🟢':
            continue
        g = f'{r["grounded"]}%' if r['grounded'] is not None else '—'
        print(f'  {r["flag"]} {r["subject"]:<42} {r["units"]}u/{r["topics"]}t '
              f'grounded {g} — {"; ".join(r["reasons"])}')
    print(f'\nReport → {args.out}')

    if args.strict and counts['🔴']:
        sys.exit(1)


if __name__ == '__main__':
    main()
