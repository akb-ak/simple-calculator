#!/usr/bin/env python3
"""
qa_decks.py: the quality gate for generated flashcard decks
(docs/REVISION_PLAN.md, C2).

The library used to publish whatever the model returned. This checks every
deck in spec_output/flashcard_decks.json, fixes what can be fixed safely, and
marks each deck pass or fail. upload_spec_curriculum.py uploads only decks
marked pass, so nothing reaches students without going through here.

Per deck:
  • duplicate questions are removed (same question, normalised)
  • cards with an empty side, an answer over MAX_ANSWER_CHARS, or broken maths
    (unbalanced \\( \\), control characters from mangled LaTeX) are removed
  • the deck fails if fewer than MIN_CARDS good cards are left

Per subject (reported, not blocking, because pulling statements out of a spec
PDF is a heuristic): spec coverage, the share of the spec's content statements
that at least one card in the subject touches.

Coverage undercounts by design, so read it as a floor. A statement has to be
matched by a SINGLE card, but a spec line naming three things ("abstract, base
and inherited classes") is properly covered by three cards, none of which
matches it alone. Treat a green score as "this subject is covered" and a low
one as a prompt to look, not as a list of gaps.

Reads:   spec_output/flashcard_decks.json, spec_output/raw/<level>_<subject>/spec_text.txt
Writes:  flashcard_decks.json in place (cleaned cards + "qa": "pass" | "fail",
         "qaIssues": [...]) and spec_output/qa_decks_report.md

Usage:
  python3 qa_decks.py
  python3 qa_decks.py --subject mathematics --level A-level
"""

import argparse
import json
import re
import sys
from pathlib import Path

from qa_curriculum import norm, sig_tokens, spec_text_for

MIN_CARDS = 8
MAX_ANSWER_CHARS = 450
COVERAGE_GOOD = 0.7        # subject coverage shown green at or above this
STATEMENT_MIN_WORDS = 4    # shorter lines are headings, not content statements
# Similar enough questions that the same answer means one is redundant, not
# two genuinely different facts that happen to share a short answer (e.g.
# "site of aerobic respiration" and "organelle that makes ATP" legitimately
# share "mitochondria" and are both worth keeping). Jaccard on significant
# words; a plain exact-answer match with unrelated questions is left alone.
DUPLICATE_ANSWER_FRONT_OVERLAP = 0.4

# Answers that pass "not empty" but carry no real content — a back of "Yes",
# "True" or "N/A" tells a student nothing on its own. Deliberately not a
# length floor: a real answer can legitimately be this short ("Au", "42",
# "Mitochondria"), so length alone can't tell a thin answer from a correct
# terse one.
DEGENERATE_ANSWERS = {
    'yes', 'no', 'true', 'false', 'correct', 'incorrect', 'n a', 'na',
    'none', 'unknown', 'both', 'neither', 'maybe', 'it depends', 'varies',
}


def front_key(front: str) -> str:
    return ' '.join(str(front or '').split()).lower()


def _strip_punct(s: str) -> str:
    return re.sub(r'\s+', ' ', re.sub(r'[^\w\s]', ' ', s.lower())).strip()


def card_problem(card: dict) -> str | None:
    """Why this card can't ship, or None if it's fine."""
    front = str(card.get('front') or '').strip()
    back = str(card.get('back') or '').strip()
    if not front or not back:
        return 'empty side'
    if len(back) > MAX_ANSWER_CHARS:
        return 'answer too long'
    if _strip_punct(back) in DEGENERATE_ANSWERS:
        return 'answer too thin (a placeholder word, not real content)'
    if front_key(front) == front_key(back):
        return 'answer just repeats the question'
    for side in (front, back):
        # \f, \t, \b, \r from LaTeX that lost its backslash (\frac, \times, ...)
        if re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f]', side):
            return 'mangled maths (control characters)'
        if side.count('\\(') != side.count('\\)'):
            return 'unbalanced maths delimiters'
    card_type = str(card.get('type') or 'basic').strip().lower()
    if card_type == 'mcq':
        options = card.get('options')
        if not isinstance(options, list) or len(options) < 2:
            return 'mcq card needs at least 2 options'
        texts = [str(o).strip() for o in options]
        if any(not t for t in texts):
            return 'mcq card has an empty option'
        if len(set(texts)) != len(texts):
            return 'mcq card has duplicate options'
        if back not in texts:
            return "mcq card's options don't include the correct answer (back)"
    elif card_type == 'cloze':
        if not re.search(r'_{3,}', front):
            return 'cloze card has no blank in the front (use ___)'
    elif card_type == 'worked':
        steps = card.get('steps')
        if not isinstance(steps, list) or len(steps) < 2:
            return 'worked card needs at least 2 steps'
        if any(not str(s).strip() for s in steps):
            return 'worked card has an empty step'
    elif card_type not in ('basic', 'exam'):
        return f'unknown card type "{card_type}"'
    return None


def _jaccard(a: set, b: set) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


# Deck titles that describe how the course is ASSESSED rather than what a
# student has to know. ROUTINE.md tells the writer to skip these sections, and
# the Art And Design run wrote six decks of them anyway: mark weightings, the
# "level of control" on task setting, the teacher's declaration of authenticity.
# None of that is revision — a 16-year-old does not need to memorise that
# Component 2 is worth 80 marks, and drilling it crowds out the drawing.
# Matched on the deck's unit and topic, so a content topic that merely mentions
# assessment in a card (SSD's "Testing an Object Oriented Application") is
# untouched.
#
# `\bunits?\s+structure\b` (not the old `\bunits?\b[^|]*\bstructure\b`) — the
# old version matched "unit" and "structure" anywhere in unit+topic with
# anything in between, and every CCEA deck's unit field literally starts
# "Unit N: ...", so any topic that happened to contain the word "structure"
# — Chemistry's "1.1 Atomic structure", "The Periodic Table — Basic
# Structure" — was wrongly flagged as being about the course's structure,
# not the subject's. Real admin titles say "unit structure" or "course
# structure" as an adjacent phrase; this only matches that.
# `authenticity` on its own used to be in this list, for the "declaration of
# authenticity" a teacher signs. It is also an ordinary word in the subjects
# that teach performance: it failed Drama GCSE's "Authenticity and Emotional
# Truth in Performance", which is Stanislavski — emotional recall, indicating
# versus genuinely experiencing an emotion — and not about exam rules at all.
# Dropping it costs nothing, because both admin decks whose titles contain it
# ("Assessment Conditions and Authenticity", "Task Setting, Authenticity and
# Guidance") are already caught by `internal assessment`, `assessment
# conditions` and `controlled assessment`. Checked against the whole library:
# Drama was the only deck the word decided on its own.
ADMIN_TITLE = re.compile(
    r'assessment objective|controlled assessment|internal assessment'
    r'|externally set assignment|qualification structure'
    r'|synoptic assessment|components?,\s*marks|marks,?\s*grading'
    r'|\bgrading\b|\b(?:units?|course)\s+structure\b'
    r'|assessment (?:requirements|conditions)',
    re.I)


def is_admin_deck(deck: dict) -> bool:
    # '|' between the two fields, not a space: \bunits?\b[^|]*\bstructure\b
    # above relies on that pipe to stop "Unit 2: ..." in the unit field from
    # reaching all the way into an unrelated topic like "Population growth,
    # change and structure" (also flagged Chemistry's "Atomic structure" and
    # Digital Technology's "Spreadsheet applications: Structure and features"
    # for the same reason, failing three genuine content decks).
    return bool(ADMIN_TITLE.search(f"{deck.get('unit', '')}|{deck.get('topic', '')}"))


def dedupe_across_subject(decks: list[dict]) -> None:
    """Within one subject+level, drop a card from a later topic's deck if an
    earlier topic's deck already has it (same question, or a near-identical
    question with the same answer). check_deck's own dedup only compares
    cards inside one deck, so the same fact written for two topics — found
    in the current library between A-level Biology's Calvin Cycle/More
    Detailed Photosynthesis decks, and between two A-level Business Studies
    decks — was never caught: a student who studies both topics (which the
    app's interleaving, S6, actively encourages) drills the identical card
    twice under different topic labels. Only runs over decks that already
    passed check_deck on their own; a deck that drops below MIN_CARDS here
    fails, same as any other QA issue. First-seen (deck order as written)
    wins, matching check_deck's own within-deck tie-break."""
    seen = set()
    seen_backs: dict[str, list] = {}
    for deck in decks:
        if deck.get('qa') != 'pass':
            continue
        kept, dropped_n = [], 0
        for card in deck['cards']:
            k = front_key(card.get('front'))
            back_key = _strip_punct(str(card.get('back') or ''))
            front_toks = set(sig_tokens(card.get('front') or ''))
            is_dup = k in seen or any(
                _jaccard(front_toks, other) >= DUPLICATE_ANSWER_FRONT_OVERLAP
                for other in seen_backs.get(back_key, []))
            if is_dup:
                dropped_n += 1
                continue
            seen.add(k)
            seen_backs.setdefault(back_key, []).append(front_toks)
            kept.append(card)
        if dropped_n:
            deck['cards'] = kept
            deck['qaIssues'] = deck.get('qaIssues', []) + [
                f'removed {dropped_n} (duplicate of a card in another topic)']
            if len(kept) < MIN_CARDS:
                deck['qa'] = 'fail'
                deck['qaIssues'].append(f'only {len(kept)} good cards (need {MIN_CARDS})')


def check_deck(deck: dict) -> dict:
    """Clean one deck in place and set qa / qaIssues on it. Returns the deck."""
    seen = set()
    seen_backs = {}  # normalised back -> [sig_tokens(front), ...] of kept cards with that answer
    kept, dropped = [], {}
    for card in deck.get('cards') or []:
        if not isinstance(card, dict):
            dropped['not a card'] = dropped.get('not a card', 0) + 1
            continue
        problem = card_problem(card)
        k = front_key(card.get('front'))
        if not problem and k in seen:
            problem = 'duplicate question'
        if not problem:
            back_key = _strip_punct(str(card.get('back') or ''))
            front_toks = set(sig_tokens(card.get('front') or ''))
            if any(_jaccard(front_toks, other) >= DUPLICATE_ANSWER_FRONT_OVERLAP
                   for other in seen_backs.get(back_key, [])):
                problem = 'duplicate answer to a near-identical question'
        if problem:
            dropped[problem] = dropped.get(problem, 0) + 1
            continue
        seen.add(k)
        seen_backs.setdefault(_strip_punct(str(card.get('back') or '')), []).append(
            set(sig_tokens(card.get('front') or '')))
        kept.append(card)

    issues = [f'removed {n} ({why})' for why, n in sorted(dropped.items())]
    deck['cards'] = kept
    if is_admin_deck(deck):
        issues.append('about how the course is assessed, not what to learn')
        deck['qa'] = 'fail'
        deck['qaIssues'] = issues
        return deck
    if len(kept) < MIN_CARDS:
        issues.append(f'only {len(kept)} good cards (need {MIN_CARDS})')
        deck['qa'] = 'fail'
    else:
        deck['qa'] = 'pass'
    deck['qaIssues'] = issues
    return deck


# Headings that end the Subject Content section. Everything after the first of
# these is assessment rules, moderation dates, curriculum links and contact
# details — bulleted like content, but not content. Counting them made coverage
# meaningless: this spec had 137 "statements", of which 70 were things like
# entry deadlines and the name of a CCEA support officer. No deck can or should
# cover those, so a complete subject still scored about a third.
END_OF_CONTENT = re.compile(
    r'^\s*\d?\s*(scheme\s+of\s+assessment|grade\s+descriptions'
    r'|guidance\s+on\s+internal\s+assessment|links\b|appendix\b'
    r'|glossary\s+of\s+terms)\s*$', re.I | re.M)


BULLET = re.compile(r'^(?:[•\-–·▪●]|\d+(?:\.\d+)+\b|\(?[a-z]\)|[ivx]+\))\s*', re.I)

# A wrapped continuation: ordinary prose, not a heading, a page number or the
# running header the extractor leaves on every page.
CONTINUES = re.compile(r'^(?![A-Z0-9])(?!CCEA\b)[a-z(−-].{2,}$')

# Some CCEA spec PDFs don't extract their bullet glyph at all — the line that
# started the bullet still comes through, just with no [•-] for BULLET to
# match, while every wrapped continuation line of the same statement keeps no
# indent at all. GCSE Mathematics is the extreme case (one bullet survived out
# of roughly 270: this scored 5 statements and 20% coverage, when the content
# was there all along) but the same two-space "ghost bullet" shows up in GCSE
# Biology, A-level Health And Social Care, Moving Image Arts and others.
# Checked against every raw spec: a true continuation line is always flush
# left, so this is safe to treat as an extra, independent bullet marker.
BLANK_BULLET = re.compile(r'^  \S')


# END_OF_CONTENT above drops whole non-content *sections*. Performance and
# production subjects need something finer, because their task rubric is
# interleaved with real content *inside* Subject Content: a unit called
# "Performance" or "Creative Production" spends most of its bullets telling the
# candidate what to make and how it is marked, not what to know.
#
# A-level Music scored 23% — the lowest in the library — on 13/13 decks that
# QA passed, with accurate, specific cards using real spec vocabulary. Of its
# 73 statements, 56 were uncovered and almost every one was a task: "create a
# performance with technical control and accuracy to a minimum Grade 4
# standard", "write a coherent and reflective commentary on their composition",
# "details of recordings they have listened to and how these influenced their
# final performance". A-level Moving Image Arts (46%) is the same story, down
# to mark allocations in the bullet: "a short narrative film sequence (3-4
# minutes if live action...). (AO2 a: 60 marks)".
#
# No flashcard can cover those, and none should — you cannot revise "perform to
# Grade 4 standard" off a card. Leaving them in the denominator made coverage
# read as a content gap, which is exactly the signal `deck_queue.py next` and
# the deck-writer routine use to decide a subject needs rewriting. The risk of
# this filter is the opposite one — hiding a real gap by discarding a genuine
# content line — so it keys on rubric markers that content statements do not
# carry (mark allocations, submission sizes, grade standards) and on the
# candidate's own work ("their composition", "the music they perform"), never
# on subject nouns like "storyboard" that a real content statement would use.
TASK_STATEMENT = re.compile(
    r'\bAO\d'                                   # "(AO2 a: 20 marks)"
    r'|\b\d+\s*marks?\b'
    r'|\b\d[\d\s,–-]*words\b'              # "1800-2600 words"
    r'|\bA4\s+pages\b'
    r'|\bminimum\s+Grade\s+\d'
    r'|^\s*stage\s+\d\s*:'                      # "Stage 3: Planning, Design..."
    r'|\btheir\s+(?:\w+\s+){0,2}'
    r'(?:performance|programme|composition|arrangement|brief|commentary'
    r'|recording|preparation|intentions?|judgements?|final\s+piece'
    # The film-making equivalents, for Moving Image Arts. Deliberately only
    # ever after "their": a bare "storyboard" or "animation" is a legitimate
    # content noun those subjects teach and must stay in the denominator.
    r'|film|sequence|script|storyboard|animation|notebook|portfolio|outcome)\b'
    r'|\bthey\s+(?:\w+\s+){0,2}'
    r'(?:perform|performed|performing|listened|use|used|chose|chosen)\b'
    # A-level Technology and Design's coursework units (AS2, A2 2) describe
    # the candidate's own practical project bullet by bullet — "make a three
    # dimensional model or prototype of the proposed redesign", "evaluate the
    # viability of the proposed redesign" — with no "their" to key on at all,
    # unlike Music/MIA above. "model or prototype", "product prototype" and
    # "proposed redesign" are coursework-brief vocabulary specific to those
    # two units, not subject nouns taught anywhere else in the spec (checked
    # against every other subject's raw spec text), so safe without the
    # "their" guard (Trello #521).
    r'|\b(?:model\s+or\s+prototype|product\s+prototype|proposed\s+redesign)\b',
    re.I)


# Coverage cannot mean anything for a modern-language subject. The spec text
# is in English and a correct card is largely in the target language, so
# word-overlap measures translation, not content: rewriting A-level Spanish to
# actually test Spanish (Trello #443) moved it from 10% to 55% target-language
# content and *dropped* its coverage from 29% to 12%. Scoring it at all invites
# the next routine to "fix" the rewrite by putting the English back, which is
# the very thing #443 exists to undo. Reported as n/a instead, so the decks
# passing QA is the only signal, and a subject here can still go green.
LANGUAGE_SUBJECTS = {
    'french', 'german', 'spanish', 'irish', 'gaeilge',
}


def is_language_subject(subject: str) -> bool:
    return subject.strip().lower() in LANGUAGE_SUBJECTS


def is_task_statement(statement: str) -> bool:
    """True for a rubric line — what the candidate must produce and how it is
    marked — rather than subject content a card could carry."""
    return bool(TASK_STATEMENT.search(statement))


def split_spec_statements(spec_text: str) -> tuple[list[str], list[str]]:
    """(content statements, task statements) — see TASK_STATEMENT."""
    everything = _all_statements(spec_text)
    content = [s for s in everything if not is_task_statement(s)]
    tasks = [s for s in everything if is_task_statement(s)]
    # A unit that is *entirely* a task brief would otherwise contribute no
    # statements at all and score the subject on whatever is left, which can
    # swing a small spec wildly. Only trust the split while it leaves a
    # substantial body of content behind, exactly as END_OF_CONTENT does.
    if len(content) < 5 and everything:
        return everything, []
    return content, tasks


def spec_statements(spec_text: str) -> list[str]:
    """The spec's content statements, with the task rubric filtered out."""
    return split_spec_statements(spec_text)[0]


def _all_statements(spec_text: str) -> list[str]:
    """Every statement in the Subject Content section: the numbered or bulleted
    lines with enough words to be a real statement, content or task alike."""
    hits = [m.start() for m in re.finditer(r'subject\s+content', spec_text, re.I)]
    start = next((h for h in hits if h > 3000), hits[0] if hits else 0)

    # …and stop where the content does. Only trust a terminator that leaves a
    # substantial section behind it, so a spec that words its headings
    # differently falls back to the old behaviour rather than scoring nothing.
    end = len(spec_text)
    after = END_OF_CONTENT.search(spec_text, start + 200)
    if after and after.start() - start > 2000:
        end = after.start()

    # A spec PDF wraps a statement across several lines, and only the first
    # carries the bullet. Read as separate lines, "apply and discuss the
    # principles underpinning" looks like a whole statement and can never be
    # matched, so a deck covering encapsulation, inheritance and polymorphism
    # was still scored as missing it. Continuation lines are joined back on.
    out, current = [], None

    def flush():
        if current and len(sig_tokens(current)) >= STATEMENT_MIN_WORDS:
            out.append(current)

    for raw_line in spec_text[start:end].splitlines():
        line = raw_line.strip()
        # A blank line is just PDF page layout, not a break in the sentence —
        # treating it as "not a continuation" below would flush and reset
        # `current` mid-statement, silently dropping the rest of the wrapped
        # line (a real case: "...multistorey" / blank / "buildings; and" lost
        # "buildings" entirely, scoring that statement as permanently
        # uncoverable no matter what a deck says).
        if not line:
            continue
        if BULLET.match(line):
            flush()
            current = BULLET.sub('', line).strip()
        elif BLANK_BULLET.match(raw_line):
            flush()
            current = line
        elif current is not None and CONTINUES.match(line):
            current = f'{current} {line}'
        else:
            flush()
            current = None
    flush()
    return out


# Every spec statement opens with an assessment command word — "explain and
# apply", "demonstrate knowledge and understanding of" — which says how the
# student will be examined, not what they must know. Counting those words made
# coverage a test of whether a card happened to echo the examiner's phrasing.
COMMAND_WORDS = {
    'demonstrate', 'knowledge', 'understanding', 'understand', 'explain',
    'apply', 'application', 'applying', 'examine', 'discuss', 'identify',
    'evaluate', 'assess', 'justify', 'describe', 'state', 'illustrate',
    'develop', 'analyse', 'interpret', 'concepts', 'concept', 'students',
    'student', 'able', 'including', 'include', 'includes', 'following',
    'associated', 'respect', 'use', 'used', 'using', 'basic', 'suitable',
    'appropriate', 'specific', 'different', 'range', 'need', 'example',
}


def content_tokens(text: str) -> set:
    """The words of a statement that actually name subject content."""
    toks = {t for t in sig_tokens(text) if t not in COMMAND_WORDS}
    return toks or set(sig_tokens(text))   # a statement of pure command words


def coverage(statements: list[str], card_groups: list[list[dict]]) -> float | None:
    """Share of statements where at least half their key words appear across
    one topic's cards combined (card_groups: one list of cards per deck/topic,
    since a statement maps onto a topic, not a single card).

    Pooling by topic, not by card, is deliberate: a statement naming several
    things ("online communications, computers, tablets and smartphones") was
    scored uncovered whenever no single card named them all, even when the
    deck had a separate card for each — exactly the "three cards, none of
    which matches it alone" case this module's docstring already flags, just
    worse than typical. It hit vocabulary-style decks hardest, modern
    languages above all: a card there is usually one word or phrase by
    design (good pedagogy, not thin content), so a topic can have a dozen
    cards and still fail a per-card match every time. Pooling can only
    increase a score, never lower one that a per-card match already found."""
    if not statements:
        return None
    group_words = [set(sig_tokens(' '.join(f"{c.get('front', '')} {c.get('back', '')}" for c in grp)))
                   for grp in card_groups]
    covered = 0
    for s in statements:
        toks = content_tokens(s)
        need = max(2, (len(toks) + 1) // 2)
        if any(len(toks & gw) >= need for gw in group_words):
            covered += 1
    return covered / len(statements)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--decks', default='spec_output/flashcard_decks.json')
    ap.add_argument('--out', default='spec_output/qa_decks_report.md')
    ap.add_argument('--subject', default='')
    ap.add_argument('--level', choices=['GCSE', 'A-level', 'both'], default='both')
    args = ap.parse_args()

    decks_file = Path(args.decks)
    if not decks_file.exists():
        sys.exit(f'ERROR: {decks_file} not found. Run generate_curriculum.py first.')
    decks = json.loads(decks_file.read_text(encoding='utf-8'))
    out_root = decks_file.parent

    def selected(d):
        return ((not args.subject or args.subject.lower() in d['subject'].lower())
                and (args.level == 'both' or d['level'] == args.level))

    by_subject: dict[tuple, list] = {}
    for d in decks:
        if selected(d):
            check_deck(d)
            by_subject.setdefault((d['level'], d['subject']), []).append(d)

    for ds in by_subject.values():
        dedupe_across_subject(ds)

    decks_file.write_text(json.dumps(decks, indent=2, ensure_ascii=False), encoding='utf-8')

    # The report covers every subject in the file, not just the ones this run
    # touched. ROUTINE.md's deck-writer invokes this as `--subject "<subject>"`
    # every run, so a report built only from by_subject (the --subject-filtered
    # set) showed just the last subject processed — one row for a 13-subject,
    # 397-deck library at one point. Each subject's qa/qaIssues are already
    # correct for subjects this run skipped (set by whichever earlier run did
    # check them); unions and groups by, not reruns, check_deck.
    all_subjects: dict[tuple, list] = {}
    for d in decks:
        all_subjects.setdefault((d['level'], d['subject']), []).append(d)

    # Card-type variety and explanation (plan C5/C6/L2): the schema and QA
    # checks for cloze/mcq/exam/worked exist, but ROUTINE.md's step 3 is an
    # instruction to the generator, not something this gate enforces — so
    # whether it's actually being followed was invisible until a card got
    # flagged it. Reported here, not blocking: a subject genuinely suited to
    # mostly-basic cards (ROUTINE.md says that's still the default) shouldn't
    # fail for it, but the library-wide rate is worth tracking run to run.
    all_passing_cards = [c for d in decks if d.get('qa') == 'pass' for c in d.get('cards') or []]
    n_cards = len(all_passing_cards) or 1
    n_varied = sum(1 for c in all_passing_cards if str(c.get('type') or 'basic').strip().lower() != 'basic')
    n_explained = sum(1 for c in all_passing_cards if str(c.get('explanation') or '').strip())

    lines = ['# Flashcard deck QA', '',
             f'Decks pass with at least {MIN_CARDS} good cards after cleaning. '
             f'Coverage is the share of the spec\'s content statements some card touches '
             f'(a heuristic; green at {COVERAGE_GOOD:.0%}).', '',
             f'Card types: {n_varied}/{len(all_passing_cards)} ({n_varied / n_cards:.1%}) are cloze/mcq/exam/worked '
             f'rather than basic. Explanations: {n_explained}/{len(all_passing_cards)} ({n_explained / n_cards:.1%}) '
             f'cards carry one (plan L2). Both library-wide, not per-subject — tracked here so a routine not '
             f'following ROUTINE.md\'s step 3 is visible without a separate audit.', '',
             '| | Level | Subject | Decks passed | Cards | Spec coverage |', '|---|---|---|---|---|---|']
    failures = []
    total_pass = total = 0
    for (level, subject), ds in sorted(all_subjects.items()):
        passed = [d for d in ds if d.get('qa') == 'pass']
        total_pass += len(passed)
        total += len(ds)
        cards = [c for d in passed for c in d['cards']]
        spec = spec_text_for(out_root, level, subject)
        language = is_language_subject(subject)
        content, tasks = split_spec_statements(spec) if spec and not language else ([], [])
        cov = coverage(content, [d['cards'] for d in passed]) if spec and not language else None
        ok = len(passed) == len(ds) and (cov is None or cov >= COVERAGE_GOOD)
        # Say when a score is computed over fewer statements than the spec has,
        # so a low number can be read as "this is what was left after the task
        # rubric came out" rather than silently.
        cov_cell = 'n/a' if cov is None else f'{cov:.0%}'
        if language:
            cov_cell = 'n/a <sub>(language subject)</sub>'
        elif tasks:
            cov_cell += f' <sub>({len(tasks)} task lines excl.)</sub>'
        lines.append(f"| {'🟢' if ok else '🟡' if passed else '🔴'} | {level} | {subject} | "
                     f"{len(passed)}/{len(ds)} | {len(cards)} | {cov_cell} |")
        failures += [(level, subject, d['topic'], d.get('qaIssues') or ['not yet checked'])
                     for d in ds if d.get('qa') != 'pass']

    if failures:
        lines += ['', '## Decks held back', '']
        lines += [f'- **{lvl} {subj}** · {topic}: {"; ".join(iss)}' for lvl, subj, topic, iss in failures]
    Path(args.out).write_text('\n'.join(lines) + '\n', encoding='utf-8')

    # The terminal summary stays scoped to what this run actually checked
    # (by_subject), not the whole-library totals the report file now shows —
    # running for one subject should say how that subject did, not bury it in
    # a library-wide count.
    run_pass = sum(1 for ds in by_subject.values() for d in ds if d['qa'] == 'pass')
    run_total = sum(len(ds) for ds in by_subject.values())
    print(f'{run_pass}/{run_total} decks passed this run (library-wide: {total_pass}/{total}) · report: {args.out}')
    print(f'{decks_file} updated in place; upload_spec_curriculum.py uploads only passing decks.')

    # Card-type/explanation variety (plan C5/C6/L2), scoped to what THIS run
    # just wrote. The library-wide rate above is real, but it sits in a report
    # file nobody has to read before committing — two straight rewrites of
    # ROUTINE.md step 3's instructions barely moved it, because neither was at
    # the point of generation. Printed for every topic this run touched, so a
    # gap is visible right here, in time to go back and fix it before the
    # commit the Always rules require after this step.
    for (level, subject), ds in sorted(by_subject.items()):
        passed = [d for d in ds if d.get('qa') == 'pass']
        if not passed:
            continue
        no_variety = [d['topic'] for d in passed
                      if not any(str(c.get('type') or 'basic').strip().lower() != 'basic' for c in d['cards'])]
        no_explanation = [d['topic'] for d in passed
                           if not any(str(c.get('explanation') or '').strip() for c in d['cards'])]
        print(f'{level} {subject}, this run: {len(no_variety)}/{len(passed)} topics have no cloze/mcq/exam/worked '
              f'card, {len(no_explanation)}/{len(passed)} have no explanation.')
        if no_variety:
            print(f'  no card-type variety: {", ".join(no_variety)}')
        if no_explanation:
            print(f'  no explanation: {", ".join(no_explanation)}')


if __name__ == '__main__':
    main()
