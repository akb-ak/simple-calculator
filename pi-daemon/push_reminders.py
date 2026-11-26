"""
push_reminders.py — the sending half of real web-push reminders (plan M4).

lib/reminders.js's useStudyReminder only fires while the app is open in a
browser tab, which is exactly when a reminder is least useful: a student who
hasn't opened the app today was never going to see it. This runs on the Pi
instead, so it can wake a subscribed browser even with the app fully closed.

Every ~5 minutes (see start_reminder_loop, wired into server.py's lifespan),
this scans every student's settings row and sends at most one push a day to
anyone who: has notifyEnabled + a saved push subscription (both live in the
settings JSON blob — see /api/v1/push/vapid-public-key and lib/push.js),
whose local hour has passed their chosen notifyHour, who hasn't studied yet
today, and who has something due. "Sent" is tracked as lastPushSentDate in
that same settings blob, so a Pi restart mid-day can't double-send.

VAPID keys: generate_vapid_keys.py writes pi-daemon/vapid_config.json (see
vapid_config.json.example) — gitignored, since the private key is a secret
this instance signs every push with. Missing file just disables sending
rather than crashing the API, same pattern as ai_config.json / _ai_key().
"""
import asyncio
import json
from datetime import datetime, timezone
from pathlib import Path

# Optional: a Pi without pywebpush installed must still serve the API. This
# import used to be unconditional, and server.py imports this module at start
# up, so a missing package took the whole backend down over a feature that
# wasn't even configured yet. Without it, reminders are simply off.
try:
    from pywebpush import webpush, WebPushException
except ImportError:  # pragma: no cover - depends on the Pi's venv
    webpush = None

    class WebPushException(Exception):
        status_code = None

from db import get_db

VAPID_PATH = Path(__file__).parent / 'vapid_config.json'
LOOP_INTERVAL_S = 5 * 60

# A study day needs real revision (plan M2, src/lib/stats.js MIN_CARDS_FOR_STUDY_DAY).
# Duplicated here rather than shared with the client — the two stacks don't
# share constants anywhere else either — so if that number changes, update it
# here too.
MIN_CARDS_FOR_STUDY_DAY = 10


def _load_vapid_config() -> dict | None:
    if not VAPID_PATH.exists():
        return None
    try:
        cfg = json.loads(VAPID_PATH.read_text())
        if cfg.get('publicKey') and cfg.get('privateKey'):
            return cfg
    except Exception:
        pass
    return None


def vapid_configured() -> bool:
    return _load_vapid_config() is not None


def vapid_public_key() -> str | None:
    cfg = _load_vapid_config()
    return cfg['publicKey'] if cfg else None


def _today() -> str:
    return datetime.now(timezone.utc).astimezone().strftime('%Y-%m-%d')


def _local_hour() -> int:
    return datetime.now(timezone.utc).astimezone().hour


def studied_today(conn, uid: str, today: str) -> bool:
    """Mirrors computeStreak's studiedToday (src/lib/stats.js), server-side:
    any topic review, past-paper attempt or practice session today counts
    outright; flashcards need MIN_CARDS_FOR_STUDY_DAY cards across the day."""
    for table in ('reviews', 'attempts', 'sessions'):
        row = conn.execute(
            f"SELECT 1 FROM {table} WHERE uid=? AND json_extract(data,'$.date')=? LIMIT 1",
            (uid, today),
        ).fetchone()
        if row:
            return True
    total = conn.execute(
        "SELECT COALESCE(SUM(json_extract(data,'$.total')),0) FROM flashcard_sessions "
        "WHERE uid=? AND json_extract(data,'$.date')=?",
        (uid, today),
    ).fetchone()[0]
    return (total or 0) >= MIN_CARDS_FOR_STUDY_DAY


def pending_topic_count(conn, uid: str, today: str) -> int:
    """Topics due today or overdue, not archived — the same broad strokes as
    buildTodayQueue's due filter (src/lib/scheduler.js), without replicating
    its exam/stage/assessment nuance: this only decides whether a nudge is
    worth sending, not what the student actually sees."""
    row = conn.execute(
        "SELECT COUNT(*) FROM topics WHERE uid=? "
        "AND (json_extract(data,'$.archived') IS NULL OR json_extract(data,'$.archived')=0) "
        "AND json_extract(data,'$.nextReview') IS NOT NULL "
        "AND json_extract(data,'$.nextReview')<=?",
        (uid, today),
    ).fetchone()
    return row[0] if row else 0


def due_for_reminder(data: dict, *, studied: bool, pending: int, today: str, hour: int) -> bool:
    """Pure decision, given what's already been read from the DB — kept
    separate from the I/O above so it can be tested without a database."""
    if not data.get('notifyEnabled') or not data.get('pushSubscription'):
        return False
    if data.get('lastPushSentDate') == today:
        return False
    if hour < int(data.get('notifyHour', 18)):
        return False
    return not studied and pending > 0


def _send(subscription: dict, pending: int, vapid_cfg: dict) -> bool:
    payload = json.dumps({
        'title': 'RevizeNAI',
        'body': f'{pending} topic{"" if pending == 1 else "s"} due today, keep your streak alive.',
        'url': '/',
    })
    try:
        webpush(
            subscription_info=subscription,
            data=payload,
            vapid_private_key=vapid_cfg['privateKey'],
            vapid_claims={'sub': vapid_cfg.get('subject') or 'mailto:hello@revizenai.co.uk'},
            timeout=10,
        )
        return True
    except WebPushException as exc:
        if exc.status_code in (404, 410):
            # Gone / expired — the browser dropped the subscription. Clear it
            # so this uid stops being retried every cycle until they re-opt-in.
            return None
        print(f'[push] send failed: {exc}', flush=True)
        return False
    except Exception as exc:  # noqa: BLE001 — one bad subscription must not stop the sweep
        print(f'[push] send failed: {exc}', flush=True)
        return False


async def _sweep_once():
    if webpush is None:
        return  # pywebpush not installed: reminders off, API unaffected
    vapid_cfg = _load_vapid_config()
    if not vapid_cfg:
        return

    today = _today()
    hour = _local_hour()

    # Work out who's due with one short read-only transaction, then close it
    # before any network call. The old version kept a write transaction open
    # (get_db() commits only on __exit__) across every synchronous webpush
    # call in the loop — a slow or hanging send could hold the DB write lock
    # for the whole sweep, well past busy_timeout, right in the evening
    # window when notifyHour and real student traffic coincide.
    with get_db() as conn:
        rows = conn.execute('SELECT uid, data FROM settings').fetchall()
        due = []
        for row in rows:
            uid = row['uid']
            try:
                data = json.loads(row['data'] or '{}')
            except Exception:
                continue
            studied = studied_today(conn, uid, today)
            pending = pending_topic_count(conn, uid, today)
            if due_for_reminder(data, studied=studied, pending=pending, today=today, hour=hour):
                due.append((uid, data, pending))

    if not due:
        return

    # webpush() is synchronous network I/O with a 10s timeout and no asyncio
    # equivalent; calling it directly on the event loop would stall every
    # other student's request for up to 10s per send. run_in_executor moves
    # each send to a worker thread, so the loop stays free, and sends happen
    # concurrently rather than one at a time.
    loop = asyncio.get_running_loop()
    results = await asyncio.gather(*(
        loop.run_in_executor(None, _send, data['pushSubscription'], pending, vapid_cfg)
        for _, data, pending in due
    ))

    with get_db() as conn:
        for (uid, data, _pending), result in zip(due, results):
            if result is None:
                data.pop('pushSubscription', None)
            else:
                data['lastPushSentDate'] = today
            conn.execute(
                'INSERT OR REPLACE INTO settings (uid,data,updated_at) VALUES (?,?,?)',
                (uid, json.dumps(data), datetime.now(timezone.utc).isoformat()),
            )


async def reminder_loop():
    """Runs for the lifetime of the process (server.py's lifespan starts this
    as a background task). One bad sweep must never kill the loop — a
    subscription that throws is caught inside _sweep_once/_send already, this
    is the outer belt-and-braces for anything that slips past that."""
    while True:
        try:
            await _sweep_once()
        except Exception as exc:  # noqa: BLE001
            print(f'[push] sweep failed: {exc}', flush=True)
        await asyncio.sleep(LOOP_INTERVAL_S)
