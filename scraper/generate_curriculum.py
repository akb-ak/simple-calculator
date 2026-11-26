#!/usr/bin/env python3
"""
generate_curriculum.py - AI pass: spec text -> structured curriculum + flashcard decks.

Reads:   spec_output/raw/<level>_<subject>/spec_text.txt  (from spec_scraper.py)
         spec_output/curriculum_raw.json                   (index from spec_scraper.py)
Writes:  spec_output/curriculum.json                       (-> /curricula Firestore)
         spec_output/flashcard_decks.json                  (-> /library  Firestore)

Call budget per subject: 1 structure + a notes call per 5 topics + a cards call
per 3 topics, roughly 40 calls for a big A-level. More than the old one-call-per-
unit design, which is exactly why that design produced 4-6 cards per topic and
dropped a unit's later topics altogether (Trello #209). Use --resume to spread a
full run over several days of the free tier's daily allowance.

OpenRouter key:
  export OPENROUTER_API_KEY=sk-or-v1-...
  OR pi-daemon/ai_config.json -> {"apiKey": "sk-or-v1-..."}

Usage:
  python3 generate_curriculum.py
  python3 generate_curriculum.py --subject biology --level GCSE
  python3 generate_curriculum.py --resume
  python3 generate_curriculum.py --no-decks
"""

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------

OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'

FREE_MODELS = [
    'google/gemma-4-31b-it:free',
    'nvidia/nemotron-3-super-120b-a12b:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'openrouter/free',
    'openrouter/free',           # last resort — routes to small models unpredictably
]

CALL_DELAY = 4  # seconds between API calls
NOTES_BATCH = 5          # topics per notes call
CARDS_BATCH = 3          # topics per cards call
CARDS_PER_TOPIC = '10-14'
SPEC_WINDOW = 60_000     # chars of subject content sent for the structure pass


def _batches(items: list, n: int):
    for i in range(0, len(items), n):
        yield items[i:i + n]


def load_api_key() -> str:
    key = os.environ.get('OPENROUTER_API_KEY', '').strip()
    if key:
        return key
    cfg = Path(__file__).parent.parent / 'pi-daemon' / 'ai_config.json'
    if cfg.exists():
        try:
            return json.loads(cfg.read_text())['apiKey']
        except Exception:
            pass
    print('ERROR: no OpenRouter key.')
    print('  export OPENROUTER_API_KEY=sk-or-v1-...')
    print('  or create pi-daemon/ai_config.json: {"apiKey": "sk-or-v1-..."}')
    sys.exit(1)


# ---------------------------------------------------------------------------
# OpenRouter client
# ---------------------------------------------------------------------------

def chat(messages: list, api_key: str, max_tokens: int = 4000) -> str:
    last_exc = None
    for model in FREE_MODELS:
        try:
            payload = json.dumps({
                'model': model,
                'messages': messages,
                'temperature': 0.3,
                'max_tokens': max_tokens,
            }).encode()
            req = urllib.request.Request(
                OPENROUTER_URL, data=payload,
                headers={
                    'Authorization': f'Bearer {api_key}',
                    'Content-Type': 'application/json',
                    'HTTP-Referer': 'https://revizenai.app',
                    'X-Title': 'RevizeNAI Curriculum Generator',
                },
            )
            with urllib.request.urlopen(req, timeout=120) as resp:
                data = json.loads(resp.read())
            if 'choices' not in data:
                raise RuntimeError(f'bad response: {str(data)[:200]}')
            content = data['choices'][0]['message']['content']
            if not content:
                raise RuntimeError(f'null content from {model}')
            return content.strip()
        except urllib.error.HTTPError as exc:
            if exc.code == 401:
                raise RuntimeError('OpenRouter 401: bad API key') from exc
            last_exc = exc
            print(f'    [skip {exc.code}] {model}')
            time.sleep(1)
            continue
        except Exception as exc:
            last_exc = exc
            print(f'    [warn] {model}: {exc}')
            time.sleep(1)
            continue
    raise RuntimeError(f'all models failed -- last: {last_exc}')


def _norm(s: str) -> str:
    """Normalise Unicode punctuation and whitespace for fuzzy comparison."""
    # Replace lookalike hyphens/dashes with ASCII hyphen
    for ch in '‐‑‒–—―−':
        s = s.replace(ch, '-')
    # Replace curly quotes/apostrophes
    for ch in '‘’“”ʼ':
        s = s.replace(ch, "'")
    return s.lower().strip()


def best_match(needle: str, haystack: list, threshold: float = 0.35) -> str | None:
    """Return the key in haystack most similar to needle, or None if below threshold."""
    needle_l = _norm(needle)
    best, best_score = None, 0.0
    for key in haystack:
        key_l = _norm(key)
        # Prefix match: AI often appends ': objectives...' to the topic name
        key_prefix = key_l.split(':')[0].strip()
        if key_prefix == needle_l or key_l.startswith(needle_l):
            return key  # exact prefix — best possible match
        # Word-overlap on just the prefix portion
        nw = set(needle_l.split())
        kw = set(key_prefix.split())
        if not nw or not kw:
            continue
        score = len(nw & kw) / max(len(nw), len(kw))
        if score > best_score:
            best, best_score = key, score
    return best if best_score >= threshold else None


# Models forget to double LaTeX backslashes inside JSON: "\frac" parses as a
# form feed + "rac", and "\sqrt" is an invalid escape that sinks the whole
# response, which is how A-level Maths lost its Pure units. Same repair as
# src/lib/latexJson.js (Trello #197): double any lone backslash that isn't a
# real JSON escape, or that starts one of these commands.
_LATEX_WORDS = ('frac|forall|times|theta|text|tan|tau|triangle|to|beta|bar|binom|'
                'begin|bigg|big|rightarrow|rangle|rho|neq|nabla|nu')
_LATEX_RE = re.compile(r'\\\\|\\(?=(?:' + _LATEX_WORDS + r')(?![A-Za-z]))|\\(?!["\\/bfnrtu])')


def _escape_latex(raw: str) -> str:
    return _LATEX_RE.sub(lambda m: m.group(0) if len(m.group(0)) == 2 else '\\\\', raw)


def subject_content(spec_text: str) -> str:
    # The spec's Subject Content section onwards. The first 20,000 characters
    # were mostly front matter (contents, aims, assessment), so later units
    # never reached the model. The first "Subject Content" hit is usually the
    # contents page, so take the first one past it.
    hits = [m.start() for m in re.finditer(r'subject\s+content', spec_text, re.I)]
    start = next((h for h in hits if h > 3000), hits[0] if hits else 0)
    return spec_text[start:start + SPEC_WINDOW]


def spec_excerpt(spec_text: str, topic: str, width: int = 1800) -> str:
    # The stretch of the spec that covers this topic: the window where the
    # topic's words cluster most densely. Cards used to be written from AI
    # notes on the topic NAME alone, so they tested whatever a model guessed
    # the topic contained rather than what CCEA lists.
    words = sorted(set(re.findall(r'[a-z]{4,}', _norm(topic))))
    if not words:
        return ''
    low = _norm(spec_text)
    best, best_at = 0, -1
    for m in re.finditer('|'.join(map(re.escape, words)), low):
        window = low[m.start():m.start() + width]
        score = sum(1 for w in words if w in window)
        if score > best:
            best, best_at = score, m.start()
    if best_at < 0 or best < max(1, (len(words) + 1) // 2):
        return ''
    start = max(0, best_at - 200)
    return spec_text[start:start + width].strip()


def extract_json(text: str):
    m = re.search(r'(\{[\s\S]*\}|\[[\s\S]*\])', text)
    if not m:
        raise ValueError(f'no JSON found: {text[:200]}')
    raw = _escape_latex(m.group(1))
    # Repair common LLM JSON issues
    raw = re.sub(r'//[^\n]*', '', raw)
    raw = re.sub(r'/\*.*?\*/', '', raw, flags=re.S)
    raw = re.sub(r',\s*([}\]])', r'\1', raw)
    raw = re.sub(r'\bNone\b', 'null', raw)
    raw = re.sub(r'\bTrue\b', 'true', raw)
    raw = re.sub(r'\bFalse\b', 'false', raw)
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        # Try truncating to last complete element
        for i in range(len(raw) - 1, 0, -1):
            if raw[i] in ('}', ']'):
                try:
                    return json.loads(raw[:i + 1])
                except json.JSONDecodeError:
                    continue
        raise ValueError(f'could not repair JSON from: {raw[:200]}')


# ---------------------------------------------------------------------------
# AI calls (batched per unit, not per topic)
# ---------------------------------------------------------------------------

def ai_extract_structure(subject: str, level: str, spec_text: str, api_key: str) -> list:
    """Returns [{name: unit_name, topics: [{name}]}].

    Deliberately does NOT request per-topic objectives: they're discarded at
    upload (upload_spec_curriculum flattens topics to name strings) and the
    verbose objective arrays were overflowing the token limit on large specs
    (e.g. Biology), truncating the JSON mid-unit so nothing could be salvaged.
    Names-only keeps the response compact and reliable; the notes pass works
    fine from topic names alone.
    """
    prompt = f"""You are reading the official CCEA {level} {subject} specification.

Extract the COMPLETE curriculum structure from the Subject Content section below.

Return ONLY valid JSON — unit names and topic names only, no descriptions:
{{
  "units": [
    {{ "name": "Unit 1: Full Unit Name", "topics": ["Topic Name", "Another Topic"] }}
  ]
}}

Rules:
- Include ALL units from the spec (Unit 1, Unit 2 etc.). For A-level that means EVERY AS unit and
  EVERY A2 unit: pure/core units as well as applied or optional ones
- 4-20 topics per unit is typical
- Topic names: concise noun phrases (3-8 words), no colons or objectives
- For MFL (French/Spanish/German/Irish/Gaeilge): topics = skill areas + themes
- If no unit divisions exist, use one unit: "{subject} - Core Content"
- Skip assessment objectives, grading criteria, practical skills sections

Specification text (subject content section):
{subject_content(spec_text)}"""

    try:
        resp = chat([{'role': 'user', 'content': prompt}], api_key, max_tokens=6000)
        data = extract_json(resp)
        units = data if isinstance(data, list) else data.get('units', [])
        out = []
        for u in units:
            if not isinstance(u, dict) or not u.get('name') or not u.get('topics'):
                continue
            # Normalise topics to [{name}] whether the model returned strings or objects.
            topics = []
            for t in u['topics']:
                tname = t.get('name') if isinstance(t, dict) else t
                if tname and isinstance(tname, str) and tname.strip():
                    topics.append({'name': tname.strip()})
            if topics:
                out.append({'name': u['name'], 'topics': topics})
        return out
    except Exception as exc:
        print(f'    [warn] structure: {exc}')
        return []


def _truncated(s: str, n: int = 300) -> str:
    return (s[:n] + '...') if len(s) > n else s


def ai_batch_notes(subject: str, level: str, unit_name: str,
                   topics: list, api_key: str) -> dict:
    """
    Generate notes for ALL topics in a unit at once.
    Returns {topic_name: notes_string}
    """
    topic_list = '\n\n'.join(
        f'{i+1}. {t["name"]}'
        + (f'\n   Specification wording: {t["spec"][:900]}' if t.get('spec') else '')
        for i, t in enumerate(topics)
    )
    audience = '15-16 year old GCSE student' if level == 'GCSE' else '17-18 year old A-level student'
    prompt = f"""Write revision notes for a {audience} studying CCEA {level} {subject}.
Unit: {unit_name}

For EACH of the following topics, write 150-250 words of clear, exam-focused notes.
Where the specification wording is given, cover exactly what it lists: that is what CCEA
examines. Do not pad with content from beyond the specification.

Topics:
{topic_list}

Return ONLY valid JSON:
{{
  "notes": {{
    "<topic name exactly as given>": "notes text here...",
    "<topic name>": "notes text..."
  }}
}}

Each notes entry must:
1. Start with one paragraph explaining the core concept
2. Include 3-5 specific facts/definitions/processes as bullet points (use \\n- for bullets)
3. End with a sentence on exam applications or common question angles"""

    resp = ''
    try:
        resp = chat([{'role': 'user', 'content': prompt}], api_key, max_tokens=8000)
        data = extract_json(resp)
        if isinstance(data, dict) and 'notes' in data:
            notes_raw = data['notes']
        elif isinstance(data, dict):
            notes_raw = data
        else:
            notes_raw = {}
        return {k: v for k, v in notes_raw.items() if isinstance(v, str) and v.strip()}
    except Exception as exc:
        print(f'    [warn] batch notes for {unit_name}: {exc}')
        print(f'    [resp preview] {_truncated(resp)}')
        return {}


def ai_batch_cards(subject: str, level: str, unit_name: str,
                   topics_with_notes: list, api_key: str) -> dict:
    """
    Generate flashcards for ALL topics in a unit at once.
    topics_with_notes: [{name, notes}]
    Returns {topic_name: [{front, back}]}
    """
    topic_block = '\n\n'.join(
        f'Topic: {t["name"]}'
        + (f'\nSpecification wording: {t["spec"][:1500]}' if t.get('spec') else '')
        + (f'\nNotes: {t["notes"]}' if t.get('notes') else '')
        for t in topics_with_notes if t.get('notes') or t.get('spec')
    )
    if not topic_block:
        return {}

    prompt = f"""Create revision flashcards for CCEA {level} {subject} - Unit: {unit_name}

For EACH topic below, create {CARDS_PER_TOPIC} flashcards. Together they must cover every point in
that topic's specification wording: one fact, definition, process, formula or comparison per card,
asked the way an examiner would ask it.

{topic_block}

Return ONLY valid JSON:
{{
  "flashcards": {{
    "<topic name>": [
      {{"front": "Question?", "back": "Concise answer (1-2 sentences)."}},
      ...
    ]
  }}
}}

Rules:
- Vary question types (state/define/describe/explain/compare/calculate); answers max 2 sentences.
- Key each list by the topic name exactly as given.
- Maths and formulae: write every expression as LaTeX inside \\( \\), e.g. \\(\\frac{{1}}{{2}}\\),
  \\(x^{{2}}\\). Inside the JSON every backslash must be doubled."""

    try:
        resp = chat([{'role': 'user', 'content': prompt}], api_key, max_tokens=8000)
        data = extract_json(resp)
        if isinstance(data, dict) and 'flashcards' in data:
            fc = data['flashcards']
        elif isinstance(data, dict):
            fc = data
        else:
            fc = {}
        result = {}
        for tname, cards in fc.items():
            if isinstance(cards, list):
                valid = [c for c in cards if isinstance(c, dict) and c.get('front') and c.get('back')]
                if valid:
                    result[tname] = valid
        return result
    except Exception as exc:
        print(f'    [warn] batch cards for {unit_name}: {exc}')
        return {}


# ---------------------------------------------------------------------------
# Progress checkpoint
# ---------------------------------------------------------------------------

def load_progress(path: Path) -> dict:
    if path.exists():
        try:
            return json.loads(path.read_text(encoding='utf-8'))
        except Exception:
            pass
    return {}


def save_progress(p: dict, path: Path):
    path.write_text(json.dumps(p, ensure_ascii=False), encoding='utf-8')


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default='spec_output')
    ap.add_argument('--subject', default='')
    ap.add_argument('--level', choices=['GCSE', 'A-level', 'both'], default='both')
    ap.add_argument('--resume', action='store_true')
    ap.add_argument('--no-decks', action='store_true')
    args = ap.parse_args()

    out_root = Path(args.out)
    index_file = out_root / 'curriculum_raw.json'
    if not index_file.exists():
        print(f'ERROR: {index_file} not found. Run spec_scraper.py first.')
        sys.exit(1)

    index = json.loads(index_file.read_text(encoding='utf-8'))
    if args.subject:
        index = [e for e in index if args.subject.lower() in e['subject'].lower()]
    if args.level != 'both':
        index = [e for e in index if e['level'] == args.level]

    print(f'Processing {len(index)} subject(s)...')

    api_key = load_api_key()
    progress_file = out_root / '.progress.json'
    progress = load_progress(progress_file) if args.resume else {}

    curriculum_out = []
    decks_out = []

    for entry in index:
        subject = entry['subject']
        level = entry['level']
        safe = re.sub(r'[^\w]', '_', subject.lower()).strip('_')
        text_file = (out_root / 'raw'
                     / f'{level.lower().replace("-","")[:5]}_{safe}'
                     / 'spec_text.txt')

        print(f'\n[{level}] {subject}')

        if not text_file.exists():
            print(f'  [skip] spec_text.txt not found -- run spec_scraper.py first')
            continue

        spec_text = text_file.read_text(encoding='utf-8')

        # --- Step 1: extract structure ---
        struct_key = f'{level}||{subject}||__structure_v2__'  # v2: reads the whole subject content
        if args.resume and struct_key in progress:
            units = progress[struct_key]
            print(f'  [cached] structure: {len(units)} units')
        else:
            print(f'  extracting structure...', end=' ', flush=True)
            units = ai_extract_structure(subject, level, spec_text, api_key)
            n_topics = sum(len(u.get('topics', [])) for u in units)
            print(f'{len(units)} units, {n_topics} topics')
            if not units:
                print(f'  [warn] no structure -- skipping')
                continue
            progress[struct_key] = units
            save_progress(progress, progress_file)
            time.sleep(CALL_DELAY)

        # --- Steps 2+3: batch notes + cards per unit ---
        curriculum_units = []
        for unit in units:
            unit_name = unit['name']
            topics = unit.get('topics', [])
            if not topics:
                continue
            print(f'  {unit_name} ({len(topics)} topics)')

            # Each topic's own stretch of the spec, so notes and cards cover
            # what CCEA lists rather than what a model guesses from a name.
            spec_for = {t['name']: spec_excerpt(spec_text, t['name']) for t in topics}
            grounded = [{'name': t['name'], 'spec': spec_for[t['name']]} for t in topics]

            # Notes, a few topics per call: a whole unit in one call ran out of
            # tokens and its later topics got no notes, so no cards either.
            # (v2 keys: an old --resume cache holds the thin v1 results.)
            notes_key = f'{level}||{subject}||{unit_name}||__notes_v2__'
            if args.resume and notes_key in progress:
                notes_map = progress[notes_key]
                print(f'    [cached] notes')
            else:
                print(f'    notes...', end=' ', flush=True)
                notes_map = {}
                for batch in _batches(grounded, NOTES_BATCH):
                    notes_map.update(ai_batch_notes(subject, level, unit_name, batch, api_key))
                    time.sleep(CALL_DELAY)
                print(f'{len(notes_map)}/{len(topics)} topics covered')
                progress[notes_key] = notes_map
                save_progress(progress, progress_file)

            notes_keys = list(notes_map.keys())  # used by both cards and enriched sections

            # Cards
            cards_map = {}
            if not args.no_decks:
                cards_key = f'{level}||{subject}||{unit_name}||__cards_v2__'
                if args.resume and cards_key in progress:
                    cards_map = progress[cards_key]
                    print(f'    [cached] cards')
                else:
                    topics_with_notes = [
                        {
                            'name': t['name'],
                            'spec': spec_for[t['name']],
                            'notes': notes_map.get(
                                t['name'],
                                notes_map.get(best_match(t['name'], notes_keys) or '', '')
                            ),
                        }
                        for t in topics
                    ]
                    print(f'    cards...', end=' ', flush=True)
                    cards_map = {}
                    for batch in _batches(topics_with_notes, CARDS_BATCH):
                        cards_map.update(ai_batch_cards(subject, level, unit_name, batch, api_key))
                        time.sleep(CALL_DELAY)
                    print(f'{sum(len(v) for v in cards_map.values())} cards across '
                          f'{len(cards_map)} topics')
                    progress[cards_key] = cards_map
                    save_progress(progress, progress_file)

            # Build enriched topic list (fuzzy-match notes/cards by topic name)
            notes_keys = list(notes_map.keys())
            cards_keys = list(cards_map.keys())
            enriched = []
            for t in topics:
                tname = t.get('name', '').strip()
                if not tname:
                    continue
                nk = tname if tname in notes_map else best_match(tname, notes_keys)
                ck = tname if tname in cards_map else best_match(tname, cards_keys)
                notes = notes_map.get(nk, '') if nk else ''
                cards = cards_map.get(ck, []) if ck else []
                enriched.append({
                    'name': tname,
                    'objectives': t.get('objectives', []),
                    'notes': notes,
                })
                if cards:
                    decks_out.append({
                        'subject': subject, 'level': level,
                        'unit': unit_name, 'topic': tname, 'cards': cards,
                    })

            curriculum_units.append({'name': unit_name, 'topics': enriched})

        curriculum_out.append({
            'subject': subject, 'level': level,
            'board': 'CCEA', 'source': 'ccea-spec',
            'spec_url': entry.get('spec_url', ''),
            'units': curriculum_units,
        })

    curr_file = out_root / 'curriculum.json'
    curr_file.write_text(
        json.dumps(curriculum_out, indent=2, ensure_ascii=False), encoding='utf-8'
    )
    print(f'\nCurriculum -> {curr_file} ({len(curriculum_out)} subjects)')

    if not args.no_decks:
        decks_file = out_root / 'flashcard_decks.json'
        decks_file.write_text(
            json.dumps(decks_out, indent=2, ensure_ascii=False), encoding='utf-8'
        )
        print(f'Decks      -> {decks_file} ({len(decks_out)} topic decks)')

    print('Done.')


if __name__ == '__main__':
    main()
