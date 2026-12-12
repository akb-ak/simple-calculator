"""
SQLite layer for RevizeNAI user data.
All tables use a JSON `data` column for flexible schema plus a handful of
indexed columns for the queries that actually need server-side filtering.
"""
import json
import os
import sqlite3
import sys
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

# The database must be able to live outside the git checkout.
#
# On 12 December the Pi was moved to a fresh clone of the repo and the API
# came up healthy on an EMPTY database: this path is relative to the code,
# revizenai.db is gitignored, so the new checkout simply had no file and
# SQLite created one. /health answered ok and served nothing, because "can I
# read the schema" is true of a brand-new database too. The real file was
# still in the old checkout, 236 MB of it, no longer connected to anything.
#
# REVIZENAI_DB overrides the location (e.g. /var/lib/revizenai/revizenai.db),
# which is where it belongs: data that outlives any one checkout should not
# sit inside one. The default is unchanged, so an existing install keeps
# working untouched and this needs no migration.
DB_PATH = Path(os.environ.get('REVIZENAI_DB') or (Path(__file__).parent / 'revizenai.db'))

# Did the file exist before we opened it? Checked at import, before the first
# connect() can bring one into being.
DB_EXISTED_AT_START = DB_PATH.exists()


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def new_id() -> str:
    return str(uuid.uuid4())


@contextmanager
def get_db():
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    # WAL allows concurrent readers alongside one writer, but two writers
    # landing at once (e.g. two students' batch writes) can still collide;
    # the default 0ms timeout means either loses with "database is locked"
    # instead of just waiting its turn.
    conn.execute("PRAGMA busy_timeout=5000")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def row_to_doc(row) -> dict:
    d = dict(row)
    data = json.loads(d.pop('data', '{}'))
    for k in ('uid', 'subject_id', 'paper_id', 'library_item_id', 'topic_id',
              'created_at', 'updated_at'):
        d.pop(k, None)
    id_ = d.pop('id', None)
    return {'id': id_, **data}


def rows_to_list(rows) -> list:
    return [row_to_doc(r) for r in rows]


def init_db():
    # Say so, loudly, when we are standing up a database that did not exist.
    # That is correct on a first install and almost always wrong afterwards —
    # it means the service is pointed somewhere new and is about to serve
    # nobody's data. A silent empty start is what cost an evening on
    # 12 December; a line in the journal would have caught it in seconds.
    if not DB_EXISTED_AT_START:
        print(f'[db] WARNING: no database at {DB_PATH} — creating an empty one. '
              'If this is not a first install, the service is pointed at the '
              'wrong path and is about to serve no data. Set REVIZENAI_DB.',
              file=sys.stderr, flush=True)

    with get_db() as conn:
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS subjects (
                id          TEXT PRIMARY KEY,
                uid         TEXT NOT NULL,
                data        TEXT NOT NULL DEFAULT '{}',
                created_at  TEXT NOT NULL,
                updated_at  TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_subjects_uid ON subjects(uid);

            CREATE TABLE IF NOT EXISTS topics (
                id          TEXT PRIMARY KEY,
                uid         TEXT NOT NULL,
                subject_id  TEXT NOT NULL,
                data        TEXT NOT NULL DEFAULT '{}',
                created_at  TEXT NOT NULL,
                updated_at  TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_topics_uid     ON topics(uid);
            CREATE INDEX IF NOT EXISTS idx_topics_subj    ON topics(uid, subject_id);

            CREATE TABLE IF NOT EXISTS settings (
                uid         TEXT PRIMARY KEY,
                data        TEXT NOT NULL DEFAULT '{}',
                updated_at  TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS questions (
                id          TEXT PRIMARY KEY,
                uid         TEXT NOT NULL,
                subject_id  TEXT NOT NULL,
                paper_id    TEXT,
                data        TEXT NOT NULL DEFAULT '{}',
                created_at  TEXT NOT NULL,
                updated_at  TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_questions_uid   ON questions(uid);
            CREATE INDEX IF NOT EXISTS idx_questions_paper ON questions(uid, paper_id);

            CREATE TABLE IF NOT EXISTS attempts (
                id          TEXT PRIMARY KEY,
                uid         TEXT NOT NULL,
                data        TEXT NOT NULL DEFAULT '{}',
                created_at  TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_attempts_uid ON attempts(uid);

            CREATE TABLE IF NOT EXISTS sessions (
                id          TEXT PRIMARY KEY,
                uid         TEXT NOT NULL,
                data        TEXT NOT NULL DEFAULT '{}',
                created_at  TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_sessions_uid ON sessions(uid);

            CREATE TABLE IF NOT EXISTS flashcards (
                id              TEXT PRIMARY KEY,
                uid             TEXT NOT NULL,
                subject_id      TEXT NOT NULL,
                library_item_id TEXT,
                data            TEXT NOT NULL DEFAULT '{}',
                created_at      TEXT NOT NULL,
                updated_at      TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_fc_uid   ON flashcards(uid);
            CREATE INDEX IF NOT EXISTS idx_fc_lib   ON flashcards(uid, library_item_id);
            CREATE INDEX IF NOT EXISTS idx_fc_subj  ON flashcards(uid, subject_id);

            CREATE TABLE IF NOT EXISTS flashcard_sessions (
                id          TEXT PRIMARY KEY,
                uid         TEXT NOT NULL,
                data        TEXT NOT NULL DEFAULT '{}',
                created_at  TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_fc_sess_uid ON flashcard_sessions(uid);

            CREATE TABLE IF NOT EXISTS notes (
                id          TEXT PRIMARY KEY,
                uid         TEXT NOT NULL,
                data        TEXT NOT NULL DEFAULT '{}',
                created_at  TEXT NOT NULL,
                updated_at  TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_notes_uid ON notes(uid);

            CREATE TABLE IF NOT EXISTS reviews (
                id          TEXT PRIMARY KEY,
                uid         TEXT NOT NULL,
                data        TEXT NOT NULL DEFAULT '{}',
                created_at  TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_reviews_uid ON reviews(uid);

            -- School timetable. One row per lesson slot; `week` is 'A' | 'B' |
            -- 'Both' so schools on a single repeating week and schools on a
            -- two-week rotation share one model.
            CREATE TABLE IF NOT EXISTS lessons (
                id          TEXT PRIMARY KEY,
                uid         TEXT NOT NULL,
                subject_id  TEXT,
                data        TEXT NOT NULL DEFAULT '{}',
                created_at  TEXT NOT NULL,
                updated_at  TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_lessons_uid ON lessons(uid);

            -- Homework / coursework / reading. Distinct from revision, which
            -- the scheduler generates.
            CREATE TABLE IF NOT EXISTS tasks (
                id          TEXT PRIMARY KEY,
                uid         TEXT NOT NULL,
                subject_id  TEXT,
                data        TEXT NOT NULL DEFAULT '{}',
                created_at  TEXT NOT NULL,
                updated_at  TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_tasks_uid ON tasks(uid);

            -- Class tests, mocks and module exams. Final CCEA exams stay on the
            -- subject/unit; these are the interim dates that should pull
            -- revision forward.
            CREATE TABLE IF NOT EXISTS assessments (
                id          TEXT PRIMARY KEY,
                uid         TEXT NOT NULL,
                subject_id  TEXT,
                data        TEXT NOT NULL DEFAULT '{}',
                created_at  TEXT NOT NULL,
                updated_at  TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_assess_uid ON assessments(uid);

            -- Notification centre. One row per actionable thing; `dedupe_key`
            -- stops the same exam reminder being re-created on every app open.
            CREATE TABLE IF NOT EXISTS notifications (
                id          TEXT PRIMARY KEY,
                uid         TEXT NOT NULL,
                subject_id  TEXT,
                dedupe_key  TEXT,
                data        TEXT NOT NULL DEFAULT '{}',
                created_at  TEXT NOT NULL,
                updated_at  TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_notif_uid ON notifications(uid);

            -- Client crash reports (see /api/v1/client-errors).
            -- `fingerprint` groups repeats of the same fault so the admin
            -- view shows "this broke for 40 students" rather than 400 rows.
            CREATE TABLE IF NOT EXISTS client_errors (
                id           TEXT PRIMARY KEY,
                uid          TEXT,
                fingerprint  TEXT NOT NULL,
                data         TEXT NOT NULL DEFAULT '{}',
                created_at   TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_cerr_fp ON client_errors(fingerprint);
            CREATE INDEX IF NOT EXISTS idx_cerr_created ON client_errors(created_at);
            CREATE UNIQUE INDEX IF NOT EXISTS idx_notif_dedupe
                ON notifications(uid, dedupe_key) WHERE dedupe_key IS NOT NULL;

            -- XP granted by an admin (grant_xp.py), on top of what a student
            -- earns. XP is otherwise computed client-side from activity and
            -- republished to the profile, so a grant can't just be written to
            -- the profile: the next sync would overwrite it. It rides along on
            -- GET /settings as read-only `bonusXp`; PUT /settings strips it,
            -- so a student can neither forge one nor wipe one.
            CREATE TABLE IF NOT EXISTS xp_grants (
                id          TEXT PRIMARY KEY,
                uid         TEXT NOT NULL,
                amount      INTEGER NOT NULL,
                reason      TEXT,
                granted_at  TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_xpg_uid ON xp_grants(uid);

            -- One row per flashcard answer (docs/REVISION_PLAN.md, S5). Typed
            -- columns, not a JSON blob, because the point is to query it:
            -- recall rate over time, and later fitting FSRS per student.
            CREATE TABLE IF NOT EXISTS review_log (
                id            TEXT PRIMARY KEY,
                uid           TEXT NOT NULL,
                card_id       TEXT NOT NULL,
                subject_id    TEXT,
                mode          TEXT,
                correct       INTEGER NOT NULL,
                answer_ms     INTEGER,
                prev_box      INTEGER,
                new_box       INTEGER,
                elapsed_days  REAL,
                reviewed_at   TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_rlog_uid  ON review_log(uid, reviewed_at);
            CREATE INDEX IF NOT EXISTS idx_rlog_card ON review_log(uid, card_id);

            -- Students reporting a wrong or broken LIBRARY card (plan C4).
            -- Library cards are copied into each account, so a card is
            -- identified by its deck plus its normalised question text.
            CREATE TABLE IF NOT EXISTS card_reports (
                id               TEXT PRIMARY KEY,
                uid              TEXT NOT NULL,
                library_item_id  TEXT NOT NULL,
                front_key        TEXT NOT NULL,
                front            TEXT,
                back             TEXT,
                reason           TEXT,
                status           TEXT NOT NULL DEFAULT 'open',
                created_at       TEXT NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS idx_creport_once
                ON card_reports(uid, library_item_id, front_key);
            CREATE INDEX IF NOT EXISTS idx_creport_card
                ON card_reports(library_item_id, front_key);

            -- Anonymous usage analytics (src/lib/analytics.js). Keyed by a
            -- random per-visit code, deliberately NOT by uid: nothing here
            -- can be tied back to an account. Rows older than 90 days are
            -- pruned by the ingest route.
            CREATE TABLE IF NOT EXISTS analytics_events (
                id         TEXT PRIMARY KEY,
                visit_id   TEXT NOT NULL,
                kind       TEXT NOT NULL,
                path       TEXT NOT NULL,
                from_path  TEXT,
                label      TEXT,
                at         TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_an_at    ON analytics_events(at);
            CREATE INDEX IF NOT EXISTS idx_an_visit ON analytics_events(visit_id, at);

            -- One Trello card per distinct crash (fingerprint), so the board
            -- gets a card when a fault first appears and a comment as it
            -- spreads, not a card per report.
            CREATE TABLE IF NOT EXISTS crash_cards (
                fingerprint     TEXT PRIMARY KEY,
                trello_card_id  TEXT,
                users_noted     INTEGER NOT NULL DEFAULT 1,
                checked_at      REAL NOT NULL DEFAULT 0,
                created_at      TEXT NOT NULL
            );
        """)
        # Confidence rating on a flashcard answer (plan L3), added after
        # review_log already shipped — CREATE TABLE IF NOT EXISTS above
        # won't add a column to an existing table, and SQLite has no
        # "ADD COLUMN IF NOT EXISTS", so this is guarded instead. A no-op
        # once the column exists.
        try:
            conn.execute('ALTER TABLE review_log ADD COLUMN confidence TEXT')
        except sqlite3.OperationalError:
            pass
        # Crash→Trello sync used to fail silently (print to stdout only), so a
        # broken key or list id meant crash reports just never showed up on the
        # board with no way to tell why. Persist the last failure instead.
        try:
            conn.execute('ALTER TABLE crash_cards ADD COLUMN last_error TEXT')
        except sqlite3.OperationalError:
            pass
