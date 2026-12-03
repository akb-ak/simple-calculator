"""
RevizeNAI Pi REST API
Stores all user study data in local SQLite; Firestore is used only for auth
token verification (via the Admin SDK service account already on this Pi).

Run (loopback only — the Cloudflare Tunnel connects to localhost, so there is
never a reason to listen on the LAN):
    uvicorn server:app --host 127.0.0.1 --port 8787

For production, setup_server.sh installs this as the revizenai-server unit.
"""
import asyncio
import json
import os
import shutil
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

import aiohttp
import firebase_admin
from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from firebase_admin import auth as fb_auth
from firebase_admin import credentials as fb_creds

from db import DB_PATH, get_db, init_db, new_id, now_iso, row_to_doc, rows_to_list
import free_models
import push_reminders

# ── Firebase Admin init (for token verification only) ─────────────────────────
_sa = Path(__file__).parent / 'serviceAccount.json'
if not firebase_admin._apps:
    firebase_admin.initialize_app(fb_creds.Certificate(str(_sa)))

# ── Trello (student feedback → a card on the board, not Firestore) ────────────
# See trello_config.json.example. Missing file just disables the endpoint
# rather than crashing the whole API.
_trello_path = Path(__file__).parent / 'trello_config.json'
_trello_cfg = json.loads(_trello_path.read_text()) if _trello_path.exists() else None


# ── App ───────────────────────────────────────────────────────────────────────
@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    # Real web-push reminders (plan M4) — a no-op sweep every cycle if
    # vapid_config.json isn't there yet, so this is safe to ship before a
    # human has generated keys (see push_reminders.py / generate_vapid_keys.py).
    task = asyncio.create_task(push_reminders.reminder_loop())
    yield
    task.cancel()


app = FastAPI(title='RevizeNAI Pi API', version='1.0', lifespan=lifespan)

# Only the app's own origins. Auth is a Bearer token rather than a cookie, so a
# wildcard was never a CSRF hole, but there is no reason for an arbitrary site
# to be able to read responses. Extra origins (e.g. a preview deploy) can be
# added via ALLOWED_ORIGINS as a comma-separated list.
_default_origins = [
    'https://revizenai.co.uk',       # live site (the settled domain)
    'https://www.revizenai.co.uk',
    'https://studyapp-a5474.web.app',
    'https://studyapp-a5474.firebaseapp.com',
    'https://revizenai.pages.dev',
    'http://localhost:5173',   # vite dev
    'http://localhost:4173',   # vite preview
]
_env_origins = [o.strip() for o in os.environ.get('ALLOWED_ORIGINS', '').split(',') if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_default_origins + _env_origins,
    allow_credentials=False,
    allow_methods=['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allow_headers=['Authorization', 'Content-Type'],
)


# Reject oversized bodies before they are buffered. The Pi has ~2GB of RAM and
# every endpoint here takes small JSON; without this a single large POST can
# push it into swap.
MAX_BODY_BYTES = 8 * 1024 * 1024


@app.middleware('http')
async def limit_body_size(request: Request, call_next):
    # A content-length-only check never sees a chunked-transfer-encoding body
    # (no Content-Length header at all), so it would buffer the whole thing
    # in await req.json() regardless of size — exactly the "push it into
    # swap" scenario above. Reading the stream ourselves, counting actual
    # bytes, closes that whether or not the client sends a (correct, or any)
    # Content-Length. The body is replayed below so every endpoint's
    # `await req.json()`/`await req.body()` still sees it untouched.
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_BODY_BYTES:
            return JSONResponse({'detail': 'Request body too large'}, status_code=413)
    # Starlette's own Request.body()/.stream() check for this exact attribute
    # before touching the ASGI receive channel again, so caching it here is
    # the supported way to let every downstream `await req.json()` read the
    # body we already consumed, instead of hitting an exhausted stream.
    request._body = bytes(body)
    return await call_next(request)


# `await req.json()` is called directly (no try/except) at ~27 call sites
# below. A malformed or truncated body — a flaky mobile connection dropping
# mid-request, a buggy client retry — raises json.JSONDecodeError, which
# isn't an HTTPException, so it used to escape as a bare 500 with no CORS
# headers: the browser reported "blocked by CORS policy" rather than
# anything meaningful. Same failure mode already fixed one-off for the AI
# proxy's asyncio.TimeoutError below; this covers every endpoint at once
# instead of wrapping each call site.
@app.exception_handler(json.JSONDecodeError)
async def json_decode_error_handler(request: Request, exc: json.JSONDecodeError):
    return JSONResponse({'detail': 'Malformed or truncated request body'}, status_code=400)


# A body can parse as valid JSON and still be the wrong shape — a list, a
# string, a number — which the handler above never sees. Unguarded, that hits
# a dict-only operation (`{**body, ...}`, `body.pop(...)`) and raises
# TypeError/AttributeError instead, which is just as uncaught and reproduces
# the same CORS-less-500 symptom the JSONDecodeError fix was written to solve.
def _require_dict(body, what: str = 'Request body') -> dict:
    if not isinstance(body, dict):
        raise HTTPException(400, f'{what} must be a JSON object')
    return body


def _require_list_of_dicts(body, key: str, what: str = 'Request body') -> list:
    items = _require_dict(body, what).get(key, [])
    if not isinstance(items, list) or not all(isinstance(i, dict) for i in items):
        raise HTTPException(400, f'"{key}" must be a list of objects')
    return items


# ── Auth ──────────────────────────────────────────────────────────────────────
async def uid_from(authorization: Optional[str] = Header(None)) -> str:
    if not authorization or not authorization.startswith('Bearer '):
        raise HTTPException(401, 'Missing bearer token')
    try:
        return fb_auth.verify_id_token(authorization[7:])['uid']
    except Exception as exc:
        raise HTTPException(401, str(exc)) from exc


ADMIN_EMAILS = {e.strip().lower() for e in os.environ.get(
    'ADMIN_EMAILS', 'a.kavanaghbrown1@gmail.com,cilliankeers45@gmail.com'
).split(',') if e.strip()}


async def admin_from(authorization: str = Header(None)) -> str:
    """Like uid_from, but rejects anyone not on the admin list. Keyed on the
    verified email claim to match firestore.rules and the client's isAdmin(),
    so admins are configured in one recognisable place rather than by uid."""
    if not authorization or not authorization.startswith('Bearer '):
        raise HTTPException(401, 'Missing bearer token')
    try:
        claims = fb_auth.verify_id_token(authorization[7:])
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(401, str(exc)) from exc
    # A verified email, not just a matching one: with email + password sign-up
    # enabled, anyone could register an unclaimed admin address unconfirmed.
    if claims.get('email_verified') is not True or \
            str(claims.get('email', '')).lower() not in ADMIN_EMAILS:
        raise HTTPException(403, 'Admins only')
    return claims['uid']


# ── Helpers ───────────────────────────────────────────────────────────────────
def _pop_meta(body: dict) -> tuple[str, str]:
    """Pull id + timestamps out of request body before storing as JSON data."""
    _require_dict(body)
    id_ = body.pop('id', None) or new_id()
    body.pop('createdAt', None)
    body.pop('updatedAt', None)
    return id_, now_iso()


def _merge_update(table: str, uid: str, id_: str, patch: dict) -> dict:
    _require_dict(patch)
    now = now_iso()
    with get_db() as db:
        # BEGIN IMMEDIATE takes the write lock before the read below, so a
        # second near-simultaneous PUT to the same document can't read the
        # same pre-patch row and overwrite this one's merge when it writes -
        # it blocks (PRAGMA busy_timeout) until this transaction commits,
        # then reads this merge's result rather than a stale one.
        db.execute('BEGIN IMMEDIATE')
        row = db.execute(f'SELECT data FROM {table} WHERE id=? AND uid=?',
                         (id_, uid)).fetchone()
        if not row:
            raise HTTPException(404, 'Not found')
        merged = {**json.loads(row['data']), **patch}
        db.execute(f'UPDATE {table} SET data=?, updated_at=? WHERE id=? AND uid=?',
                   (json.dumps(merged), now, id_, uid))
    return {'id': id_, **merged}


# ── Health ────────────────────────────────────────────────────────────────────
# The old version returned {'ok': True} unconditionally, which only proved the
# process was accepting sockets. Every way this box has actually failed - a
# read-only SD card, a full disk, a corrupted database - leaves uvicorn happily
# answering. So the check now touches the things that break, and returns 503
# when one of them has, so a monitor or a systemd watchdog can act on it.
#
# Unauthenticated on purpose (a health check that needs a token is no use to a
# monitor), so it reports only what an operator needs: no user data, no counts
# that identify anybody.
@app.get('/health')
def health(response: Response):
    checks = {}
    healthy = True

    # Can we actually read the database, or is the card read-only / corrupt?
    try:
        with get_db() as db:
            db.execute('SELECT 1 FROM subjects LIMIT 1').fetchone()
        checks['db'] = 'ok'
    except Exception as exc:            # noqa: BLE001 - report anything at all
        checks['db'] = f'error: {type(exc).__name__}'
        healthy = False

    # Headroom. SQLite starts failing writes well before 0 bytes free.
    try:
        usage = shutil.disk_usage(DB_PATH.parent)
        free_pct = round(usage.free / usage.total * 100, 1)
        checks['disk_free_pct'] = free_pct
        if free_pct < 5:
            checks['disk'] = 'critical'
            healthy = False
    except Exception:                   # noqa: BLE001
        checks['disk_free_pct'] = None

    # Is the nightly backup actually running? A backup that silently stopped
    # two months ago is worse than none, because you think you have one.
    try:
        backups = sorted((DB_PATH.parent / 'backups').glob('revizenai-*.db.gz'))
        if backups:
            age_h = (time.time() - backups[-1].stat().st_mtime) / 3600
            checks['backup_age_hours'] = round(age_h, 1)
            if age_h > 48:
                checks['backup'] = 'stale'
        else:
            checks['backup'] = 'none'
    except Exception:                   # noqa: BLE001
        checks['backup'] = 'unknown'

    if not healthy:
        response.status_code = 503
    return {'ok': healthy, **checks}


# ── Client error reports ─────────────────────────────────────────────────────
# Kept on the Pi rather than sent to Sentry or similar. Two reasons: crash
# reports from a schools app carry whatever happened to be on screen, and
# every third party they touch is another processor to name in the privacy
# notice and another place a student's data lives. This stays inside the same
# trust boundary as the rest of their work, and costs nothing.

# A tight-looping component could otherwise fill the SD card in minutes, so
# reports are capped per user per window before anything is written.
_ERR_WINDOW_S = 300
_ERR_MAX_PER_WINDOW = 20
_err_hits: dict = {}


def _err_rate_ok(uid: str) -> bool:
    now = time.time()
    hits = [t for t in _err_hits.get(uid, []) if now - t < _ERR_WINDOW_S]
    if len(hits) >= _ERR_MAX_PER_WINDOW:
        _err_hits[uid] = hits
        return False
    hits.append(now)
    _err_hits[uid] = hits
    return True


# ── Crash reports → Trello ────────────────────────────────────────────────────
# Crashes used to sit in client_errors where only the Admin page showed them.
# Now the first report of each distinct fault opens a card in the feedback
# inbox (the list the fixing routine works from), and the card gets a comment
# as more students hit it. The card carries no identity: no uid, no email.
CRASH_TRELLO_THRESHOLDS = (3, 10, 25, 50, 100, 250)
CRASH_CARDS_PER_HOUR = 10          # a bad deploy must not flood the board
CRASH_RECHECK_SECONDS = 6 * 3600   # how often to ask Trello if a card was closed
# "Claude Done", "Us Done": a crash that recurs after its card was moved here
# comes back to the inbox. Overridable in trello_config.json.
DEFAULT_DONE_LIST_IDS = ('6a257b97e00d0ac92131331b', '6a259fc8f8a887eba50efa5c')
# Connection blips, not code faults: kept on the Admin page, not the board.
CRASH_NOISE = ('failed to fetch', 'networkerror', 'load failed', 'timed out after',
               'network request failed', 'the operation was aborted')
_crash_cards_made: list = []


def _crash_is_noise(message: str) -> bool:
    m = (message or '').lower()
    return any(n in m for n in CRASH_NOISE)


def _crash_card_text(rec: dict, users: int) -> tuple:
    first = (rec.get('message') or 'Unknown error').splitlines()[0]
    name = f"Crash: {first}"[:120]
    desc = '\n'.join([
        '**Automatic crash report** from the app. No student details are included.',
        '',
        f"**Error:** {rec.get('message', '')}",
        f"**Page:** `{rec.get('route', '')}`",
        f"**Kind:** {rec.get('kind', '')}",
        f"**Build:** {rec.get('build', '')}",
        f"**Browser:** {rec.get('agent', '')}",
        f"**Screen:** {rec.get('viewport', '')}",
        f"**Students affected so far:** {users}",
        '',
        '**Stack:**',
        '```',
        (rec.get('stack') or '(none)')[:6000],
        '```',
        '',
        'Grouped reports: Admin → Crash reports. This card gets a comment as more students hit it.',
    ])[:16000]
    return name, desc


async def _trello(method: str, path: str, **params):
    cfg = _trello_cfg or {}
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=20)) as session:
        async with session.request(method, f'https://api.trello.com/1/{path}',
                                   params={'key': cfg['key'], 'token': cfg['token'], **params}) as resp:
            if resp.status >= 300:
                raise RuntimeError(f'Trello {method} {path} -> {resp.status}: {(await resp.text())[:200]}')
            return await resp.json()


async def _sync_crash_to_trello(fingerprint: str, rec: dict):
    """Best effort: a Trello outage must never break crash reporting.

    A failure here used to be invisible: it only printed to stdout, which
    nobody watches on the Pi, so a stale list id or a Trello outage meant
    crash reports silently stopped reaching the board with no way to tell
    why. Every failure now also lands in crash_cards.last_error, so the
    admin crash-report list (GET /client-errors) can show it.
    """
    if not _trello_cfg or _crash_is_noise(rec.get('message', '')):
        return
    inbox = _trello_cfg.get('crashListId') or _trello_cfg.get('feedbackListId')
    done_lists = set(_trello_cfg.get('doneListIds') or DEFAULT_DONE_LIST_IDS)
    if not inbox:
        return
    try:
        with get_db() as db:
            users = db.execute('SELECT COUNT(DISTINCT uid) FROM client_errors WHERE fingerprint=?',
                               (fingerprint,)).fetchone()[0]
            row = db.execute('SELECT * FROM crash_cards WHERE fingerprint=?', (fingerprint,)).fetchone()

        if row is None or not row['trello_card_id']:
            if row is None:
                now = time.time()
                _crash_cards_made[:] = [t for t in _crash_cards_made if now - t < 3600]
                if len(_crash_cards_made) >= CRASH_CARDS_PER_HOUR:
                    return  # retried on this fault's next report
                with get_db() as db:  # claim it first, so two reports can't both make a card
                    cur = db.execute(
                        'INSERT OR IGNORE INTO crash_cards (fingerprint,users_noted,checked_at,created_at)'
                        ' VALUES (?,?,?,?)', (fingerprint, users, now, now_iso()))
                    if cur.rowcount == 0:
                        return
                _crash_cards_made.append(now)
            # row exists with no card yet (a previous attempt failed): retry
            # without re-claiming or spending the hourly new-fault budget.
            name, desc = _crash_card_text(rec, users)
            try:
                card = await _trello('POST', 'cards', idList=inbox, name=name, desc=desc, pos='top')
            except Exception as exc:
                with get_db() as db:  # keep the row so the next report retries, failure stays visible
                    db.execute('UPDATE crash_cards SET last_error=? WHERE fingerprint=?',
                               (str(exc)[:500], fingerprint))
                raise
            with get_db() as db:
                db.execute('UPDATE crash_cards SET trello_card_id=?, last_error=NULL WHERE fingerprint=?',
                           (card['id'], fingerprint))
            return

        card_id = row['trello_card_id']
        # Spreading: comment when it crosses the next threshold.
        crossed = [t for t in CRASH_TRELLO_THRESHOLDS if row['users_noted'] < t <= users]
        if crossed:
            await _trello('POST', f'cards/{card_id}/actions/comments',
                          text=f'Now hit {users} different students (build {rec.get("build", "?")}).')
            with get_db() as db:
                db.execute('UPDATE crash_cards SET users_noted=? WHERE fingerprint=?', (users, fingerprint))
        # Recurring after being marked done: bring the card back.
        if time.time() - row['checked_at'] > CRASH_RECHECK_SECONDS:
            with get_db() as db:
                db.execute('UPDATE crash_cards SET checked_at=? WHERE fingerprint=?', (time.time(), fingerprint))
            card = await _trello('GET', f'cards/{card_id}', fields='idList,closed')
            if card.get('closed') or card.get('idList') in done_lists:
                await _trello('PUT', f'cards/{card_id}', idList=inbox, closed='false', pos='top')
                await _trello('POST', f'cards/{card_id}/actions/comments',
                              text=f'This crash happened again after the card was closed (build {rec.get("build", "?")}), '
                                   'so the fix did not hold or has not been deployed. Moved back to the inbox.')
    except Exception as exc:  # noqa: BLE001
        with get_db() as db:
            db.execute('UPDATE crash_cards SET last_error=? WHERE fingerprint=?', (str(exc)[:500], fingerprint))
        print(f'[crash→trello] {fingerprint[:60]}: {exc}', flush=True)


@app.post('/api/v1/client-errors')
async def report_client_error(req: Request, uid: str = Depends(uid_from)):
    """Record one crash from the browser. Fields are truncated here as well
    as in the client: this is the one endpoint whose payload is, by
    definition, produced by something that has just gone wrong."""
    if not _err_rate_ok(uid):
        return {'ok': False, 'reason': 'rate-limited'}
    body = await req.json()

    def clip(key, n):
        return str(body.get(key) or '')[:n]

    rec = {
        'message': clip('message', 500),
        'stack': clip('stack', 4000),
        'route': clip('route', 200),
        'kind': clip('kind', 40) or 'error',
        'build': clip('build', 60),
        'agent': clip('agent', 300),
        'viewport': clip('viewport', 40),
    }
    fingerprint = clip('fingerprint', 200) or rec['message'][:200]
    with get_db() as db:
        db.execute(
            'INSERT INTO client_errors (id,uid,fingerprint,data,created_at) VALUES (?,?,?,?,?)',
            (new_id(), uid, fingerprint, json.dumps(rec), now_iso()))
    # To the Trello board, in the background: the browser shouldn't wait on it.
    asyncio.create_task(_sync_crash_to_trello(fingerprint, rec))
    return {'ok': True}


@app.get('/api/v1/client-errors')
def list_client_errors(_admin: str = Depends(admin_from), limit: int = 200):
    """Grouped view for the admin page: one row per distinct fault, with how
    many students it hit. Admin-only — a crash report can quote page content,
    so it is not the sort of thing every signed-in user should be able to read.

    Joined with crash_cards so the page can show whether each fault actually
    made it to Trello, or why it hasn't (see _sync_crash_to_trello)."""
    with get_db() as db:
        rows = db.execute(
            'SELECT e.fingerprint, COUNT(*) AS hits, COUNT(DISTINCT e.uid) AS users,'
            "       MAX(e.created_at) AS last_seen, MIN(e.created_at) AS first_seen,"
            '       MAX(e.data) AS sample, c.trello_card_id, c.last_error AS trello_error'
            '  FROM client_errors e LEFT JOIN crash_cards c ON c.fingerprint = e.fingerprint'
            ' GROUP BY e.fingerprint'
            ' ORDER BY last_seen DESC LIMIT ?', (max(1, min(limit, 500)),)).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        try:
            d['sample'] = json.loads(d.get('sample') or '{}')
        except Exception:  # noqa: BLE001
            d['sample'] = {}
        out.append(d)
    return out


@app.delete('/api/v1/client-errors')
def clear_client_errors(_admin: str = Depends(admin_from)):
    """Clear the log once a fault is fixed, so the board reflects what is
    still broken rather than everything that ever broke."""
    with get_db() as db:
        db.execute('DELETE FROM client_errors')
    return {'ok': True}


# ── Subjects ──────────────────────────────────────────────────────────────────
@app.get('/api/v1/subjects')
def list_subjects(uid: str = Depends(uid_from)):
    with get_db() as db:
        rows = db.execute('SELECT * FROM subjects WHERE uid=? ORDER BY created_at',
                          (uid,)).fetchall()
    return rows_to_list(rows)


@app.post('/api/v1/subjects', status_code=201)
async def create_subject(req: Request, uid: str = Depends(uid_from)):
    body = await req.json()
    id_, now = _pop_meta(body)
    with get_db() as db:
        db.execute(
            'INSERT OR REPLACE INTO subjects (id,uid,data,created_at,updated_at) VALUES (?,?,?,?,?)',
            (id_, uid, json.dumps(body), now, now))
    return {'id': id_, **body, 'createdAt': now, 'updatedAt': now}


@app.put('/api/v1/subjects/{id_}')
async def update_subject(id_: str, req: Request, uid: str = Depends(uid_from)):
    return _merge_update('subjects', uid, id_, await req.json())


@app.delete('/api/v1/subjects/{id_}')
def delete_subject(id_: str, uid: str = Depends(uid_from)):
    with get_db() as db:
        db.execute('DELETE FROM subjects    WHERE id=? AND uid=?', (id_, uid))
        db.execute('DELETE FROM topics      WHERE subject_id=? AND uid=?', (id_, uid))
        db.execute('DELETE FROM questions   WHERE subject_id=? AND uid=?', (id_, uid))
        db.execute('DELETE FROM flashcards  WHERE subject_id=? AND uid=?', (id_, uid))
        db.execute('DELETE FROM lessons     WHERE subject_id=? AND uid=?', (id_, uid))
        db.execute('DELETE FROM assessments WHERE subject_id=? AND uid=?', (id_, uid))
        # Tasks keep their history even if the subject goes; just unlink them.
        db.execute('UPDATE tasks SET subject_id=NULL WHERE subject_id=? AND uid=?', (id_, uid))
    return {'ok': True}


# ── Topics ────────────────────────────────────────────────────────────────────
@app.get('/api/v1/topics')
def list_topics(uid: str = Depends(uid_from)):
    with get_db() as db:
        rows = db.execute('SELECT * FROM topics WHERE uid=? ORDER BY created_at',
                          (uid,)).fetchall()
    return rows_to_list(rows)


@app.post('/api/v1/topics', status_code=201)
async def create_topic(req: Request, uid: str = Depends(uid_from)):
    body = await req.json()
    id_, now = _pop_meta(body)
    subject_id = body.get('subjectId', '')
    with get_db() as db:
        db.execute(
            'INSERT OR REPLACE INTO topics (id,uid,subject_id,data,created_at,updated_at) VALUES (?,?,?,?,?,?)',
            (id_, uid, subject_id, json.dumps(body), now, now))
    return {'id': id_, **body, 'createdAt': now, 'updatedAt': now}


@app.post('/api/v1/topics/batch', status_code=201)
async def create_topics_batch(req: Request, uid: str = Depends(uid_from)):
    topics = _require_list_of_dicts(await req.json(), 'topics')
    now = now_iso()
    created = []
    with get_db() as db:
        for t in topics:
            id_ = t.pop('id', None) or new_id()
            t.pop('createdAt', None)
            t.pop('updatedAt', None)
            subject_id = t.get('subjectId', '')
            db.execute(
                'INSERT OR REPLACE INTO topics (id,uid,subject_id,data,created_at,updated_at) VALUES (?,?,?,?,?,?)',
                (id_, uid, subject_id, json.dumps(t), now, now))
            created.append({'id': id_, **t, 'createdAt': now, 'updatedAt': now})
    return {'topics': created}


@app.put('/api/v1/topics/{id_}')
async def update_topic(id_: str, req: Request, uid: str = Depends(uid_from)):
    return _merge_update('topics', uid, id_, await req.json())


@app.delete('/api/v1/topics/by-subject/{subject_id}')
def clear_auto_topics(subject_id: str, uid: str = Depends(uid_from)):
    """Delete all auto-seeded topics for a subject."""
    with get_db() as db:
        db.execute(
            "DELETE FROM topics WHERE subject_id=? AND uid=? AND json_extract(data,'$.auto')=1",
            (subject_id, uid))
    return {'ok': True}


@app.delete('/api/v1/topics/{id_}')
def delete_topic(id_: str, uid: str = Depends(uid_from)):
    with get_db() as db:
        db.execute('DELETE FROM topics WHERE id=? AND uid=?', (id_, uid))
    return {'ok': True}


# ── Settings ──────────────────────────────────────────────────────────────────
# Fields a client may read in settings but never write: they're owned by
# the server (see xp_grants in db.py).
_SERVER_OWNED_SETTINGS = ('bonusXp',)


def _bonus_xp(db, uid: str) -> int:
    row = db.execute('SELECT COALESCE(SUM(amount), 0) AS n FROM xp_grants WHERE uid=?',
                     (uid,)).fetchone()
    return int(row['n'] or 0)


@app.get('/api/v1/settings')
def get_settings(uid: str = Depends(uid_from)):
    with get_db() as db:
        row = db.execute('SELECT data FROM settings WHERE uid=?', (uid,)).fetchone()
        bonus = _bonus_xp(db, uid)
    data = json.loads(row['data']) if row else {}
    for k in _SERVER_OWNED_SETTINGS:
        data.pop(k, None)
    if bonus:
        data['bonusXp'] = bonus
    return data


@app.put('/api/v1/settings')
async def upsert_settings(req: Request, uid: str = Depends(uid_from)):
    patch = _require_dict(await req.json(), 'Settings')
    for k in _SERVER_OWNED_SETTINGS:
        patch.pop(k, None)
    now = now_iso()
    with get_db() as db:
        row = db.execute('SELECT data FROM settings WHERE uid=?', (uid,)).fetchone()
        merged = {**(json.loads(row['data']) if row else {}), **patch}
        # Also purges any copy an older client managed to store before these
        # fields were server-owned.
        for k in _SERVER_OWNED_SETTINGS:
            merged.pop(k, None)
        db.execute(
            'INSERT OR REPLACE INTO settings (uid,data,updated_at) VALUES (?,?,?)',
            (uid, json.dumps(merged), now))
        bonus = _bonus_xp(db, uid)
    return {**merged, 'bonusXp': bonus} if bonus else merged


# ── Web push (plan M4) ───────────────────────────────────────────────────────
# The subscription itself is just another settings field (pushSubscription),
# saved through the ordinary PUT /settings above — see lib/push.js. This is
# the one extra piece a client needs before it can subscribe at all: the
# public half of the VAPID keypair (never secret, but has to come from
# wherever the matching private key lives, so it can't be hardcoded client
# side without going stale the moment the keys are rotated).
@app.get('/api/v1/push/vapid-public-key')
def push_vapid_public_key(uid: str = Depends(uid_from)):
    key = push_reminders.vapid_public_key()
    return {'configured': key is not None, 'publicKey': key}


# ── Questions ─────────────────────────────────────────────────────────────────
@app.get('/api/v1/questions')
def list_questions(uid: str = Depends(uid_from)):
    with get_db() as db:
        rows = db.execute('SELECT * FROM questions WHERE uid=? ORDER BY created_at',
                          (uid,)).fetchall()
    return rows_to_list(rows)


@app.post('/api/v1/questions/batch', status_code=201)
async def import_questions(req: Request, uid: str = Depends(uid_from)):
    """Bulk-import a parsed paper (mirrors importQuestionBank signature)."""
    body = await req.json()
    subject_id = body.get('subjectId', '')
    paper = body.get('paper', {})
    subject_name = body.get('subjectName', '')
    meta = paper.get('meta', {})
    paper_id = f"{meta.get('paperCode','PAPER')}-{meta.get('year','NA')}-{new_id()[:8]}"
    now = now_iso()
    created = []
    with get_db() as db:
        for q in paper.get('questions', []):
            id_ = new_id()
            data = {
                'subjectId': subject_id,
                'subjectName': subject_name,
                'paperId': paper_id,
                # Missing parts arrive as None and used to print as the word
                # "None" ("Economics None 2024"), so only join what's there.
                'paperLabel': ' '.join(
                    str(v) for v in (meta.get('subject'), meta.get('unit'), meta.get('year'))
                    if v not in (None, '', 'None')),
                'unit': meta.get('unit') or None,
                'unitNo': meta.get('unitNo') or None,
                'year': meta.get('year') or None,
                'subjectMode': 'ai',
                **q,
            }
            data.pop('createdAt', None)
            db.execute(
                'INSERT INTO questions (id,uid,subject_id,paper_id,data,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',
                (id_, uid, subject_id, paper_id, json.dumps(data), now, now))
            created.append({'id': id_, **data})
    return {'paperId': paper_id, 'questions': created}


@app.delete('/api/v1/questions/by-paper')
async def delete_paper(req: Request, uid: str = Depends(uid_from)):
    body = await req.json()
    paper_id = body.get('paperId', '')
    with get_db() as db:
        db.execute('DELETE FROM questions WHERE paper_id=? AND uid=?', (paper_id, uid))
    return {'ok': True}


@app.put('/api/v1/questions/{id_}')
async def update_question(id_: str, req: Request, uid: str = Depends(uid_from)):
    return _merge_update('questions', uid, id_, await req.json())


@app.delete('/api/v1/questions/{id_}')
def delete_question(id_: str, uid: str = Depends(uid_from)):
    with get_db() as db:
        db.execute('DELETE FROM questions WHERE id=? AND uid=?', (id_, uid))
    return {'ok': True}


# ── Attempts ──────────────────────────────────────────────────────────────────
@app.get('/api/v1/attempts')
def list_attempts(uid: str = Depends(uid_from)):
    with get_db() as db:
        rows = db.execute('SELECT * FROM attempts WHERE uid=? ORDER BY created_at DESC',
                          (uid,)).fetchall()
    return rows_to_list(rows)


@app.post('/api/v1/attempts', status_code=201)
async def create_attempt(req: Request, uid: str = Depends(uid_from)):
    body = await req.json()
    id_, now = _pop_meta(body)
    with get_db() as db:
        db.execute('INSERT INTO attempts (id,uid,data,created_at) VALUES (?,?,?,?)',
                   (id_, uid, json.dumps(body), now))
    return {'id': id_, **body}


# ── Sessions ──────────────────────────────────────────────────────────────────
@app.get('/api/v1/sessions')
def list_sessions(uid: str = Depends(uid_from)):
    with get_db() as db:
        rows = db.execute('SELECT * FROM sessions WHERE uid=? ORDER BY created_at DESC',
                          (uid,)).fetchall()
    return rows_to_list(rows)


@app.post('/api/v1/sessions', status_code=201)
async def create_session(req: Request, uid: str = Depends(uid_from)):
    body = await req.json()
    id_, now = _pop_meta(body)
    with get_db() as db:
        db.execute('INSERT INTO sessions (id,uid,data,created_at) VALUES (?,?,?,?)',
                   (id_, uid, json.dumps(body), now))
    return {'id': id_, **body}


# ── Flashcards ────────────────────────────────────────────────────────────────
@app.get('/api/v1/flashcards')
def list_flashcards(uid: str = Depends(uid_from)):
    with get_db() as db:
        rows = db.execute('SELECT * FROM flashcards WHERE uid=? ORDER BY created_at',
                          (uid,)).fetchall()
    return rows_to_list(rows)


@app.post('/api/v1/flashcards/batch', status_code=201)
async def create_flashcards_batch(req: Request, uid: str = Depends(uid_from)):
    cards = _require_list_of_dicts(await req.json(), 'cards')
    now = now_iso()
    created = []
    with get_db() as db:
        for c in cards:
            c.pop('createdAt', None)
            id_ = c.pop('id', None) or new_id()
            subject_id = c.get('subjectId', '')
            lib_id = c.get('libraryItemId') or None
            db.execute(
                'INSERT OR REPLACE INTO flashcards (id,uid,subject_id,library_item_id,data,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',
                (id_, uid, subject_id, lib_id, json.dumps(c), now, now))
            created.append({'id': id_, **c})
    return {'cards': created}


@app.post('/api/v1/flashcards/reassign-library')
async def reassign_library_flashcards(req: Request, uid: str = Depends(uid_from)):
    """Move flashcards from one subject to another (orphan repair)."""
    body = await req.json()
    lib_id = body.get('libraryItemId')
    subject_id = body.get('subjectId')
    now = now_iso()
    with get_db() as db:
        rows = db.execute(
            'SELECT id, data FROM flashcards WHERE library_item_id=? AND uid=?',
            (lib_id, uid)).fetchall()
        for row in rows:
            data = json.loads(row['data'])
            data['subjectId'] = subject_id
            db.execute(
                'UPDATE flashcards SET subject_id=?, data=?, updated_at=? WHERE id=? AND uid=?',
                (subject_id, json.dumps(data), now, row['id'], uid))
    return {'ok': True, 'count': len(rows)}


@app.delete('/api/v1/flashcards/by-subject/{subject_id}')
def delete_flashcards_by_subject(subject_id: str, uid: str = Depends(uid_from)):
    with get_db() as db:
        db.execute('DELETE FROM flashcards WHERE subject_id=? AND uid=?', (subject_id, uid))
    return {'ok': True}


@app.delete('/api/v1/flashcards/by-library/{lib_id}')
def delete_flashcards_by_library(lib_id: str, uid: str = Depends(uid_from)):
    with get_db() as db:
        db.execute('DELETE FROM flashcards WHERE library_item_id=? AND uid=?', (lib_id, uid))
    return {'ok': True}


@app.put('/api/v1/flashcards/{id_}')
async def update_flashcard(id_: str, req: Request, uid: str = Depends(uid_from)):
    return _merge_update('flashcards', uid, id_, await req.json())


@app.delete('/api/v1/flashcards/{id_}')
def delete_flashcard(id_: str, uid: str = Depends(uid_from)):
    with get_db() as db:
        db.execute('DELETE FROM flashcards WHERE id=? AND uid=?', (id_, uid))
    return {'ok': True}


# ── Flashcard sessions ────────────────────────────────────────────────────────
@app.get('/api/v1/flashcard-sessions')
def list_fc_sessions(uid: str = Depends(uid_from)):
    with get_db() as db:
        rows = db.execute(
            'SELECT * FROM flashcard_sessions WHERE uid=? ORDER BY created_at DESC',
            (uid,)).fetchall()
    return rows_to_list(rows)


@app.post('/api/v1/flashcard-sessions', status_code=201)
async def create_fc_session(req: Request, uid: str = Depends(uid_from)):
    body = await req.json()
    id_, now = _pop_meta(body)
    with get_db() as db:
        db.execute(
            'INSERT INTO flashcard_sessions (id,uid,data,created_at) VALUES (?,?,?,?)',
            (id_, uid, json.dumps(body), now))
    return {'id': id_, **body}


# ── Notes ─────────────────────────────────────────────────────────────────────
@app.get('/api/v1/notes')
def list_notes(uid: str = Depends(uid_from)):
    with get_db() as db:
        rows = db.execute('SELECT * FROM notes WHERE uid=? ORDER BY updated_at DESC',
                          (uid,)).fetchall()
    return rows_to_list(rows)


@app.post('/api/v1/notes', status_code=201)
async def create_note(req: Request, uid: str = Depends(uid_from)):
    body = await req.json()
    id_, now = _pop_meta(body)
    data = {**body, 'createdAt': now, 'updatedAt': now}
    with get_db() as db:
        db.execute(
            'INSERT OR REPLACE INTO notes (id,uid,data,created_at,updated_at) VALUES (?,?,?,?,?)',
            (id_, uid, json.dumps(data), now, now))
    return {'id': id_, **data}


@app.put('/api/v1/notes/{id_}')
async def update_note(id_: str, req: Request, uid: str = Depends(uid_from)):
    patch = await req.json()
    now = now_iso()
    with get_db() as db:
        row = db.execute('SELECT data FROM notes WHERE id=? AND uid=?',
                         (id_, uid)).fetchone()
        if not row:
            raise HTTPException(404, 'Not found')
        merged = {**json.loads(row['data']), **patch, 'updatedAt': now}
        db.execute('UPDATE notes SET data=?, updated_at=? WHERE id=? AND uid=?',
                   (json.dumps(merged), now, id_, uid))
    return {'id': id_, **merged}


@app.delete('/api/v1/notes/{id_}')
def delete_note(id_: str, uid: str = Depends(uid_from)):
    with get_db() as db:
        db.execute('DELETE FROM notes WHERE id=? AND uid=?', (id_, uid))
    return {'ok': True}


# ── Reviews ───────────────────────────────────────────────────────────────────
@app.get('/api/v1/reviews')
def list_reviews(uid: str = Depends(uid_from)):
    with get_db() as db:
        rows = db.execute('SELECT * FROM reviews WHERE uid=? ORDER BY created_at DESC',
                          (uid,)).fetchall()
    return rows_to_list(rows)


@app.post('/api/v1/reviews', status_code=201)
async def create_review(req: Request, uid: str = Depends(uid_from)):
    body = await req.json()
    id_, now = _pop_meta(body)
    with get_db() as db:
        db.execute('INSERT INTO reviews (id,uid,data,created_at) VALUES (?,?,?,?)',
                   (id_, uid, json.dumps(body), now))
    return {'id': id_, **body}


# ── Library data (delete user's copy when admin removes an item) ──────────────
@app.delete('/api/v1/library-data/{lib_id}')
def delete_library_data(lib_id: str, uid: str = Depends(uid_from)):
    """Remove questions and flashcards imported from a specific library item."""
    with get_db() as db:
        db.execute(
            "DELETE FROM questions WHERE uid=? AND json_extract(data,'$.libraryItemId')=?",
            (uid, lib_id))
        db.execute('DELETE FROM flashcards WHERE library_item_id=? AND uid=?', (lib_id, uid))
    return {'ok': True}


# ── Timetable, tasks and assessments ──────────────────────────────────────────
# These three are the same shape: per-user rows, free-form JSON body, optional
# subject link. Registering the CRUD set from one place beats repeating the same
# four handlers three times. The endpoints above predate this and stay explicit.
def _has_dedupe(db, table: str) -> bool:
    """True when `table` carries a dedupe_key column (only notifications does)."""
    return any(r['name'] == 'dedupe_key' for r in db.execute(f'PRAGMA table_info({table})'))


def _register_crud(resource: str, table: str, order_by: str = 'created_at'):
    def _list(uid: str = Depends(uid_from)):
        with get_db() as db:
            rows = db.execute(
                f'SELECT * FROM {table} WHERE uid=? ORDER BY {order_by}', (uid,)).fetchall()
        return rows_to_list(rows)

    async def _create(req: Request, uid: str = Depends(uid_from)):
        body = await req.json()
        id_, now = _pop_meta(body)
        data = {**body, 'createdAt': now, 'updatedAt': now}
        dedupe = body.get('dedupeKey')
        with get_db() as db:
            if dedupe and _has_dedupe(db, table):
                # Idempotent create: the client regenerates derived notifications
                # (e.g. "exam in 7 days") on every app open, so re-POSTing the
                # same one must be a no-op rather than a duplicate or a 500.
                existing = db.execute(
                    f'SELECT id, data FROM {table} WHERE uid=? AND dedupe_key=?',
                    (uid, dedupe)).fetchone()
                if existing:
                    return {'id': existing['id'], **json.loads(existing['data'])}
                db.execute(
                    f'INSERT INTO {table} (id,uid,subject_id,dedupe_key,data,created_at,updated_at)'
                    ' VALUES (?,?,?,?,?,?,?)',
                    (id_, uid, body.get('subjectId'), dedupe, json.dumps(data), now, now))
            else:
                db.execute(
                    f'INSERT OR REPLACE INTO {table} (id,uid,subject_id,data,created_at,updated_at)'
                    ' VALUES (?,?,?,?,?,?)',
                    (id_, uid, body.get('subjectId'), json.dumps(data), now, now))
        return {'id': id_, **data}

    async def _update(id_: str, req: Request, uid: str = Depends(uid_from)):
        patch = await req.json()
        now = now_iso()
        with get_db() as db:
            # See _merge_update's comment: BEGIN IMMEDIATE closes the same
            # lost-update race for this generic CRUD update.
            db.execute('BEGIN IMMEDIATE')
            row = db.execute(f'SELECT data FROM {table} WHERE id=? AND uid=?',
                             (id_, uid)).fetchone()
            if not row:
                raise HTTPException(404, 'Not found')
            merged = {**json.loads(row['data']), **patch, 'updatedAt': now}
            db.execute(
                f'UPDATE {table} SET data=?, subject_id=?, updated_at=? WHERE id=? AND uid=?',
                (json.dumps(merged), merged.get('subjectId'), now, id_, uid))
        return {'id': id_, **merged}

    def _delete(id_: str, uid: str = Depends(uid_from)):
        with get_db() as db:
            db.execute(f'DELETE FROM {table} WHERE id=? AND uid=?', (id_, uid))
        return {'ok': True}

    # Distinct names keep the generated OpenAPI operation ids readable.
    for fn, suffix in ((_list, 'list'), (_create, 'create'),
                       (_update, 'update'), (_delete, 'delete')):
        fn.__name__ = f'{suffix}_{resource}'

    app.get(f'/api/v1/{resource}')(_list)
    app.post(f'/api/v1/{resource}', status_code=201)(_create)
    app.put(f'/api/v1/{resource}/{{id_}}')(_update)
    app.delete(f'/api/v1/{resource}/{{id_}}')(_delete)


_register_crud('lessons', 'lessons')
_register_crud('tasks', 'tasks')
_register_crud('assessments', 'assessments')
_register_crud('notifications', 'notifications', order_by='created_at DESC')


# ── Bulk nukes ────────────────────────────────────────────────────────────────
@app.delete('/api/v1/nuke-content')
def nuke_content(uid: str = Depends(uid_from)):
    """Delete only questions + flashcards (leaves subjects, topics, notes intact)."""
    with get_db() as db:
        db.execute('DELETE FROM questions  WHERE uid=?', (uid,))
        db.execute('DELETE FROM flashcards WHERE uid=?', (uid,))
    return {'ok': True}


@app.delete('/api/v1/all')
def delete_all_user_data(uid: str = Depends(uid_from)):
    """Permanent account wipe (social data handled separately by the client)."""
    with get_db() as db:
        for table in ('subjects', 'topics', 'questions', 'attempts', 'sessions',
                      'flashcards', 'flashcard_sessions', 'notes', 'reviews',
                      'lessons', 'tasks', 'assessments', 'notifications',
                      'review_log', 'card_reports'):
            db.execute(f'DELETE FROM {table} WHERE uid=?', (uid,))
        db.execute('DELETE FROM settings WHERE uid=?', (uid,))
    return {'ok': True}


# ── Review log (plan S5) ──────────────────────────────────────────────────────
# Every flashcard answer, so we can measure whether the app works (recall rate
# on due cards) and later fit FSRS to each student. Batched by the client.
REVIEW_LOG_MAX_BATCH = 500


def _int_or_none(v, lo=None, hi=None):
    try:
        n = int(v)
    except (TypeError, ValueError):
        return None
    if lo is not None and n < lo:
        return None
    if hi is not None and n > hi:
        return None
    return n


@app.post('/api/v1/review-log/batch', status_code=201)
async def log_reviews(req: Request, uid: str = Depends(uid_from)):
    body = await req.json()
    entries = body.get('entries') if isinstance(body, dict) else None
    if not isinstance(entries, list):
        raise HTTPException(400, 'entries[] is required')
    rows = []
    for e in entries[:REVIEW_LOG_MAX_BATCH]:
        if not isinstance(e, dict) or not e.get('cardId') or not e.get('at'):
            continue
        elapsed = e.get('elapsedDays')
        try:
            elapsed = None if elapsed is None else max(0.0, min(float(elapsed), 36500.0))
        except (TypeError, ValueError):
            elapsed = None
        confidence = e.get('confidence')
        confidence = str(confidence)[:16] if confidence in ('sure', 'think', 'guess') else None
        rows.append((
            new_id(), uid, str(e['cardId'])[:64], (str(e.get('subjectId') or '') or None),
            str(e.get('mode') or '')[:16] or None, 1 if e.get('correct') else 0,
            _int_or_none(e.get('answerMs'), 0, 3_600_000),
            _int_or_none(e.get('prevBox'), 0, 10), _int_or_none(e.get('newBox'), 0, 10),
            elapsed, str(e['at'])[:40], confidence,
        ))
    if rows:
        with get_db() as db:
            db.executemany(
                'INSERT INTO review_log (id,uid,card_id,subject_id,mode,correct,answer_ms,'
                'prev_box,new_box,elapsed_days,reviewed_at,confidence) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', rows)
    return {'logged': len(rows)}


@app.get('/api/v1/review-log/stats')
def review_stats(uid: str = Depends(uid_from)):
    """The student's recall rate: share of answers right, overall and on cards
    seen before (elapsed_days > 0.5), which is the honest spaced-repetition
    measure. First sightings of a card say nothing about memory."""
    out = {}
    with get_db() as db:
        for days in (7, 30):
            r = db.execute(
                "SELECT COUNT(*) AS n, COALESCE(SUM(correct),0) AS ok,"
                "       SUM(CASE WHEN elapsed_days > 0.5 THEN 1 ELSE 0 END) AS due_n,"
                "       SUM(CASE WHEN elapsed_days > 0.5 AND correct=1 THEN 1 ELSE 0 END) AS due_ok"
                "  FROM review_log WHERE uid=? AND reviewed_at >= datetime('now', ?)",
                (uid, f'-{days} days')).fetchone()
            out[f'last{days}'] = {k: (r[k] or 0) for k in ('n', 'ok', 'due_n', 'due_ok')}
        # Calibration (plan L3): confident errors are the ones hypercorrection
        # makes stick once corrected, but only the student's own "sure"
        # rating says which wrong answers those were.
        r = db.execute(
            "SELECT COUNT(*) AS sure_n,"
            "       SUM(CASE WHEN correct=0 THEN 1 ELSE 0 END) AS sure_wrong"
            "  FROM review_log WHERE uid=? AND confidence='sure'"
            "  AND reviewed_at >= datetime('now', '-7 days')",
            (uid,)).fetchone()
        out['calibration7'] = {'sureN': r['sure_n'] or 0, 'sureWrong': r['sure_wrong'] or 0}
    return out


# ── Card reports (plan C4) ────────────────────────────────────────────────────
# Three different students reporting the same library card hides it for
# everyone until an admin looks. Confirmed cards stay hidden; dismissed reports
# reset the count.
CARD_REPORT_HIDE_AT = 3
CARD_REPORT_REASONS = {'wrong', 'unclear', 'not_on_spec', 'broken', 'other'}


def _front_key(front: str) -> str:
    # Must match frontKey() in src/lib/cardReports.js.
    return ' '.join(str(front or '').split()).lower()[:300]


@app.post('/api/v1/card-reports', status_code=201)
async def report_card(req: Request, uid: str = Depends(uid_from)):
    body = await req.json()
    lib_id = str(body.get('libraryItemId') or '')[:120]
    front = str(body.get('front') or '')[:1000]
    if not lib_id or not front.strip():
        raise HTTPException(400, 'libraryItemId and front are required')
    reason = str(body.get('reason') or 'other')
    if reason not in CARD_REPORT_REASONS:
        reason = 'other'
    with get_db() as db:
        # One report per student per card; reporting again just updates it.
        db.execute(
            'INSERT INTO card_reports (id,uid,library_item_id,front_key,front,back,reason,status,created_at)'
            " VALUES (?,?,?,?,?,?,?,'open',?)"
            ' ON CONFLICT(uid, library_item_id, front_key) DO UPDATE SET'
            "   reason=excluded.reason, status='open', created_at=excluded.created_at",
            (new_id(), uid, lib_id, _front_key(front), front,
             str(body.get('back') or '')[:2000], reason, now_iso()))
    return {'ok': True}


@app.get('/api/v1/card-reports/hidden')
def hidden_cards(uid: str = Depends(uid_from)):
    """Library cards hidden from everyone: confirmed as bad, or reported by
    enough different students and not yet reviewed."""
    with get_db() as db:
        rows = db.execute(
            'SELECT library_item_id, front_key FROM card_reports'
            ' GROUP BY library_item_id, front_key'
            " HAVING SUM(status='confirmed') > 0"
            "     OR COUNT(DISTINCT CASE WHEN status='open' THEN uid END) >= ?",
            (CARD_REPORT_HIDE_AT,)).fetchall()
        mine = db.execute(
            "SELECT library_item_id, front_key FROM card_reports WHERE uid=? AND status!='dismissed'",
            (uid,)).fetchall()
    return {
        'hidden': [{'libraryItemId': r['library_item_id'], 'frontKey': r['front_key']} for r in rows],
        'reportedByMe': [{'libraryItemId': r['library_item_id'], 'frontKey': r['front_key']} for r in mine],
    }


@app.get('/api/v1/admin/card-reports')
def list_card_reports(_admin: str = Depends(admin_from)):
    with get_db() as db:
        rows = db.execute(
            'SELECT library_item_id, front_key, MAX(front) AS front, MAX(back) AS back,'
            "       COUNT(DISTINCT CASE WHEN status='open' THEN uid END) AS open_reports,"
            "       SUM(status='confirmed') AS confirmed,"
            "       GROUP_CONCAT(DISTINCT reason) AS reasons, MAX(created_at) AS last_at"
            '  FROM card_reports GROUP BY library_item_id, front_key'
            " HAVING SUM(status='open') > 0 OR SUM(status='confirmed') > 0"
            ' ORDER BY open_reports DESC, last_at DESC LIMIT 300').fetchall()
    return [dict(r) for r in rows]


@app.post('/api/v1/admin/card-reports/resolve')
async def resolve_card_report(req: Request, _admin: str = Depends(admin_from)):
    body = await req.json()
    action = body.get('action')
    if action not in ('dismiss', 'confirm'):
        raise HTTPException(400, "action must be 'dismiss' or 'confirm'")
    lib_id = str(body.get('libraryItemId') or '')
    key = str(body.get('frontKey') or '')
    with get_db() as db:
        db.execute(
            'UPDATE card_reports SET status=? WHERE library_item_id=? AND front_key=?',
            ('dismissed' if action == 'dismiss' else 'confirmed', lib_id, key))
    return {'ok': True}


# ── Shared decks (plan So5) ────────────────────────────────────────────────────
# A student shares one of their own (self-authored) flashcard topics with
# their friends. Deck content and the recipient list are both snapshotted at
# share time — see the shared_decks table comment in db.py for why. Reporting
# re-uses C4's "N reports hides it" pattern in its own table, since
# card_reports is keyed to admin-published library content.
SHARED_DECK_MAX_CARDS = 60
SHARED_DECK_MAX_RECIPIENTS = 500
SHARED_DECK_REPORT_REASONS = {'wrong', 'inappropriate', 'spam', 'other'}
SHARED_DECK_HIDE_AT = CARD_REPORT_HIDE_AT


def _shared_deck_row(row) -> dict:
    d = dict(row)
    out = {
        'id': d['id'],
        'ownerUid': d['owner_uid'],
        'ownerName': d.get('owner_name') or '',
        'subject': d['subject'],
        'level': d.get('level') or '',
        'topic': d['topic'],
        'cards': json.loads(d.get('cards') or '[]'),
        'hidden': bool(d.get('hidden')),
        'createdAt': d['created_at'],
    }
    if 'recipient_count' in d:
        out['recipientCount'] = d['recipient_count']
    return out


@app.post('/api/v1/shared-decks', status_code=201)
async def create_shared_deck(req: Request, uid: str = Depends(uid_from)):
    body = await req.json()
    _require_dict(body)
    subject = str(body.get('subject') or '').strip()[:200]
    topic = str(body.get('topic') or '').strip()[:200]
    if not subject or not topic:
        raise HTTPException(400, 'subject and topic are required')
    cards = _require_list_of_dicts(body, 'cards')
    if not cards:
        raise HTTPException(400, 'cards must be a non-empty list')
    cards = cards[:SHARED_DECK_MAX_CARDS]
    friend_uids = body.get('friendUids', [])
    if not isinstance(friend_uids, list) or not all(isinstance(u, str) for u in friend_uids):
        raise HTTPException(400, 'friendUids must be a list of strings')
    # De-dup and drop the owner themselves, in case a stale friend list ever
    # included their own uid — sharing with yourself is meaningless.
    recipients = {u for u in friend_uids if u and u != uid}
    if not recipients:
        raise HTTPException(400, 'No friends to share with')
    recipients = list(recipients)[:SHARED_DECK_MAX_RECIPIENTS]

    id_ = new_id()
    now = now_iso()
    with get_db() as db:
        db.execute(
            'INSERT INTO shared_decks (id,owner_uid,owner_name,subject,level,topic,cards,hidden,created_at)'
            ' VALUES (?,?,?,?,?,?,?,0,?)',
            (id_, uid, str(body.get('ownerName') or '')[:60], subject,
             str(body.get('level') or '')[:40], topic, json.dumps(cards), now))
        db.executemany(
            'INSERT OR IGNORE INTO shared_deck_recipients (shared_deck_id, uid) VALUES (?,?)',
            [(id_, r) for r in recipients])
    return {'id': id_, 'recipientCount': len(recipients)}


@app.get('/api/v1/shared-decks')
def list_shared_decks(uid: str = Depends(uid_from)):
    """Decks shared with the signed-in student by a friend, not their own."""
    with get_db() as db:
        rows = db.execute(
            'SELECT sd.* FROM shared_decks sd'
            ' JOIN shared_deck_recipients r ON r.shared_deck_id = sd.id'
            ' WHERE r.uid=? AND sd.hidden=0 AND sd.owner_uid!=?'
            ' ORDER BY sd.created_at DESC LIMIT 200',
            (uid, uid)).fetchall()
    return [_shared_deck_row(r) for r in rows]


@app.get('/api/v1/shared-decks/mine')
def list_my_shared_decks(uid: str = Depends(uid_from)):
    """Decks the signed-in student has shared, so they can review or unshare them."""
    with get_db() as db:
        rows = db.execute(
            'SELECT sd.*, (SELECT COUNT(*) FROM shared_deck_recipients rc WHERE rc.shared_deck_id = sd.id) AS recipient_count'
            ' FROM shared_decks sd WHERE sd.owner_uid=? ORDER BY sd.created_at DESC',
            (uid,)).fetchall()
    return [_shared_deck_row(r) for r in rows]


@app.delete('/api/v1/shared-decks/{id_}')
def delete_shared_deck(id_: str, uid: str = Depends(uid_from)):
    with get_db() as db:
        row = db.execute('SELECT owner_uid FROM shared_decks WHERE id=?', (id_,)).fetchone()
        if not row:
            return {'ok': True}
        if row['owner_uid'] != uid:
            raise HTTPException(403, 'Only the student who shared this deck can remove it')
        db.execute('DELETE FROM shared_decks WHERE id=?', (id_,))
        db.execute('DELETE FROM shared_deck_recipients WHERE shared_deck_id=?', (id_,))
        db.execute('DELETE FROM shared_deck_reports WHERE shared_deck_id=?', (id_,))
    return {'ok': True}


@app.post('/api/v1/shared-decks/{id_}/report', status_code=201)
async def report_shared_deck(id_: str, req: Request, uid: str = Depends(uid_from)):
    body = await req.json()
    reason = str(_require_dict(body).get('reason') or 'other')
    if reason not in SHARED_DECK_REPORT_REASONS:
        reason = 'other'
    with get_db() as db:
        # Only a recipient (or the owner) can report it — same visibility
        # check as viewing it, so this can't be used to probe for deck ids.
        visible = db.execute(
            'SELECT 1 FROM shared_decks sd LEFT JOIN shared_deck_recipients r'
            ' ON r.shared_deck_id = sd.id AND r.uid=?'
            ' WHERE sd.id=? AND (r.uid IS NOT NULL OR sd.owner_uid=?)',
            (uid, id_, uid)).fetchone()
        if not visible:
            raise HTTPException(404, 'Shared deck not found')
        db.execute(
            'INSERT INTO shared_deck_reports (id,shared_deck_id,uid,reason,status,created_at)'
            " VALUES (?,?,?,?,'open',?)"
            ' ON CONFLICT(shared_deck_id, uid) DO UPDATE SET'
            "   reason=excluded.reason, status='open', created_at=excluded.created_at",
            (new_id(), id_, uid, reason, now_iso()))
        open_reports = db.execute(
            "SELECT COUNT(DISTINCT uid) AS n FROM shared_deck_reports WHERE shared_deck_id=? AND status='open'",
            (id_,)).fetchone()['n']
        if open_reports >= SHARED_DECK_HIDE_AT:
            db.execute('UPDATE shared_decks SET hidden=1 WHERE id=?', (id_,))
    return {'ok': True}


@app.get('/api/v1/admin/shared-deck-reports')
def list_shared_deck_reports(_admin: str = Depends(admin_from)):
    with get_db() as db:
        rows = db.execute(
            'SELECT sd.id AS shared_deck_id, sd.owner_name, sd.subject, sd.topic, sd.hidden,'
            "       COUNT(DISTINCT CASE WHEN r.status='open' THEN r.uid END) AS open_reports,"
            "       GROUP_CONCAT(DISTINCT r.reason) AS reasons, MAX(r.created_at) AS last_at"
            '  FROM shared_deck_reports r JOIN shared_decks sd ON sd.id = r.shared_deck_id'
            ' GROUP BY r.shared_deck_id'
            " HAVING SUM(r.status='open') > 0"
            ' ORDER BY open_reports DESC, last_at DESC LIMIT 300').fetchall()
    return [dict(r) for r in rows]


@app.post('/api/v1/admin/shared-deck-reports/resolve')
async def resolve_shared_deck_report(req: Request, _admin: str = Depends(admin_from)):
    body = await req.json()
    action = body.get('action')
    if action not in ('dismiss', 'confirm'):
        raise HTTPException(400, "action must be 'dismiss' or 'confirm'")
    shared_deck_id = str(body.get('sharedDeckId') or '')
    with get_db() as db:
        db.execute(
            "UPDATE shared_deck_reports SET status=? WHERE shared_deck_id=? AND status='open'",
            ('dismissed' if action == 'dismiss' else 'confirmed', shared_deck_id))
        # Dismissing every open report un-hides the deck; confirming leaves it
        # hidden (it was already hidden to reach an admin's queue).
        if action == 'dismiss':
            db.execute('UPDATE shared_decks SET hidden=0 WHERE id=?', (shared_deck_id,))
    return {'ok': True}


# ── Usage analytics (anonymous) ───────────────────────────────────────────────
# Page views, clicks and page-to-page moves, keyed by a random per-visit code.
# The caller must be signed in (so the endpoint can't be spammed), but the uid
# is deliberately NOT stored: see src/lib/analytics.js for why.
ANALYTICS_MAX_BATCH = 200
ANALYTICS_KEEP_DAYS = 90
_analytics_pruned_at = 0.0


def _clip(v, n):
    v = '' if v is None else str(v)
    return v[:n] or None


@app.post('/api/v1/analytics/batch', status_code=201)
async def ingest_analytics(req: Request, _uid: str = Depends(uid_from)):
    global _analytics_pruned_at
    body = await req.json()
    events = body.get('events') if isinstance(body, dict) else None
    if not isinstance(events, list):
        raise HTTPException(400, 'events[] is required')
    rows = []
    for e in events[:ANALYTICS_MAX_BATCH]:
        if not isinstance(e, dict) or e.get('kind') not in ('view', 'click'):
            continue
        visit, path, at = _clip(e.get('visit'), 64), _clip(e.get('path'), 120), _clip(e.get('at'), 40)
        if not (visit and path and at and path.startswith('/')):
            continue
        rows.append((new_id(), visit, e['kind'], path, _clip(e.get('from'), 120),
                     _clip(e.get('label'), 60), at))
    with get_db() as db:
        if rows:
            db.executemany(
                'INSERT INTO analytics_events (id,visit_id,kind,path,from_path,label,at)'
                ' VALUES (?,?,?,?,?,?,?)', rows)
        if time.time() - _analytics_pruned_at > 3600:
            _analytics_pruned_at = time.time()
            db.execute("DELETE FROM analytics_events WHERE at < strftime('%Y-%m-%dT%H:%M:%S', 'now', ?)",
                       (f'-{ANALYTICS_KEEP_DAYS} days',))
    return {'logged': len(rows)}


@app.get('/api/v1/admin/analytics')
def analytics_summary(days: int = 30, _admin: str = Depends(admin_from)):
    """What people use and how they move through the site, over the last N days."""
    days = max(1, min(int(days), ANALYTICS_KEEP_DAYS))
    since = (f'-{days} days',)
    cutoff = "strftime('%Y-%m-%dT%H:%M:%S', 'now', ?)"
    with get_db() as db:
        visits = db.execute(
            f'SELECT COUNT(DISTINCT visit_id) AS n FROM analytics_events WHERE at >= {cutoff}', since
        ).fetchone()['n']
        pages = db.execute(
            f"SELECT path, COUNT(*) AS views, COUNT(DISTINCT visit_id) AS visits FROM analytics_events"
            f" WHERE kind='view' AND at >= {cutoff} GROUP BY path ORDER BY views DESC, visits DESC LIMIT 40", since).fetchall()
        clicks = db.execute(
            f"SELECT path, label, COUNT(*) AS clicks, COUNT(DISTINCT visit_id) AS visits FROM analytics_events"
            f" WHERE kind='click' AND at >= {cutoff} GROUP BY path, label ORDER BY clicks DESC LIMIT 80", since).fetchall()
        moves = db.execute(
            f"SELECT from_path, path, COUNT(*) AS n FROM analytics_events"
            f" WHERE kind='view' AND from_path IS NOT NULL AND at >= {cutoff}"
            f" GROUP BY from_path, path ORDER BY n DESC LIMIT 40", since).fetchall()
        views = db.execute(
            f"SELECT visit_id, path FROM analytics_events WHERE kind='view' AND at >= {cutoff}"
            f" ORDER BY visit_id, at LIMIT 200000", since).fetchall()

    # Journeys (three pages in a row) and where visits end, from ordered views.
    by_visit: dict = {}
    for r in views:
        seq = by_visit.setdefault(r['visit_id'], [])
        if not seq or seq[-1] != r['path']:
            seq.append(r['path'])
    journeys: dict = {}
    exits: dict = {}
    lengths = []
    for seq in by_visit.values():
        lengths.append(len(seq))
        exits[seq[-1]] = exits.get(seq[-1], 0) + 1
        for i in range(len(seq) - 2):
            key = ' → '.join(seq[i:i + 3])
            journeys[key] = journeys.get(key, 0) + 1
    lengths.sort()
    top = lambda d, n: [{'key': k, 'n': v} for k, v in sorted(d.items(), key=lambda kv: -kv[1])[:n]]  # noqa: E731
    return {
        'days': days,
        'visits': visits,
        'medianPagesPerVisit': lengths[len(lengths) // 2] if lengths else 0,
        'pages': [dict(r) for r in pages],
        'clicks': [dict(r) for r in clicks],
        'moves': [dict(r) for r in moves],
        'journeys': top(journeys, 25),
        'exits': top(exits, 15),
    }


# ── Feedback ──────────────────────────────────────────────────────────────────
# Lands as a Trello card on the board, not a database row — feedback needs a
# human to read it, not a query to run against it. Any signed-in user can post
# (verified by Firebase ID token, same as every other endpoint); nobody can
# read it back through this API, matching the old Firestore rule's intent.
@app.post('/api/v1/feedback', status_code=201)
async def submit_feedback(req: Request, authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith('Bearer '):
        raise HTTPException(401, 'Missing bearer token')
    try:
        decoded = fb_auth.verify_id_token(authorization[7:])
    except Exception as exc:
        raise HTTPException(401, str(exc)) from exc

    if not _trello_cfg:
        raise HTTPException(500, 'Feedback is not configured on this server (missing trello_config.json)')

    body = await req.json()
    text = str(body.get('text', '')).strip()
    if not text:
        raise HTTPException(400, 'Feedback text is required')

    email = decoded.get('email', 'unknown')
    page = str(body.get('page', '') or '')
    debug = body.get('debug') or {}
    errors = debug.get('recentErrors') or []
    # True when this answers the weekly "what would make it better?" prompt
    # rather than being volunteered. Worth knowing on the board: a solicited
    # suggestion is a different signal from someone stopping to report a bug.
    prompted = bool(body.get('prompted'))

    desc_parts = [
        f"**From:** {email}",
        f"**Asked:** {'weekly suggestions prompt' if prompted else 'sent unprompted'}",
        f"**Page:** {page}",
        f"**When:** {debug.get('timestamp', now_iso())}",
        f"**URL:** {debug.get('url', '')}",
        f"**Screen:** {debug.get('screen', '')}",
        '',
        text,
    ]
    if errors:
        desc_parts += ['', '**Recent console errors:**']
        desc_parts += [f"- {e.get('msg', '')}" for e in errors[-5:]]
    desc = '\n'.join(desc_parts)[:16000]  # Trello card description limit

    name = text if len(text) <= 100 else text[:97] + '...'

    # No timeout here used to mean aiohttp's 5-minute default, and a
    # DNS/connection failure raised an uncaught aiohttp.ClientError — the same
    # CORS-less-500 symptom as the AI proxy's own calls below, just on the
    # feedback form itself. Same 20s timeout as _trello()'s other callers.
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=20)) as session:
            async with session.post(
                'https://api.trello.com/1/cards',
                params={
                    'key': _trello_cfg['key'],
                    'token': _trello_cfg['token'],
                    'idList': _trello_cfg['feedbackListId'],
                    'name': name,
                    'desc': desc,
                },
            ) as resp:
                if resp.status >= 300:
                    err_text = await resp.text()
                    raise HTTPException(502, f'Trello card creation failed: {err_text[:300]}')
                data = await resp.json()
    except asyncio.TimeoutError as exc:
        raise HTTPException(504, 'Trello took too long to respond') from exc
    except aiohttp.ClientError as exc:
        raise HTTPException(502, f'Could not reach Trello: {exc}') from exc

    return {'ok': True, 'cardUrl': data.get('shortUrl')}


# ── AI proxy ──────────────────────────────────────────────────────────────────
# The examiner key used to live in Firestore doc `config/examiner`, readable by
# every signed-in student, and the browser called OpenRouter/Groq directly with
# it (Trello #127). Any student could read it out of devtools. The key now lives
# only here; the browser posts to this route instead and never sees it.
_AI_PROVIDERS = {
    'openrouter': {
        'url': 'https://openrouter.ai/api/v1/chat/completions',
        'headers': {'HTTP-Referer': 'https://revizenai.co.uk', 'X-Title': 'RevizeNAI'},
        'json_mode': False,
        # No static model list: the allowlist is whatever OpenRouter's catalogue
        # says is free right now (free_models.py). The hand-written list went
        # stale and took marking and vision down with it.
        'live_catalogue': True,
    },
    'groq': {
        'url': 'https://api.groq.com/openai/v1/chat/completions',
        'headers': {},
        'json_mode': True,
        'models': ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'gemma2-9b-it'],
        'vision_models': [],
    },
}

MAX_AI_TOKENS = 8000
# Cloudflare drops a request with a 524 at 100s, and that 524 carries no CORS
# headers, so the browser reports it as a CORS failure with no detail. Give up
# first and return a readable 504 the client can fail over on.
AI_TIMEOUT_SECONDS = 95


async def _ai_lists(provider: str) -> tuple:
    """(text models, vision models) this provider may be asked for right now."""
    p = _AI_PROVIDERS[provider]
    if p.get('live_catalogue'):
        cur = await free_models.current()
        return cur['models'], cur['vision_models']
    return p['models'], p['vision_models']


def _ai_key() -> Optional[str]:
    """Env first, then ai_config.json — same lookup discovery.py already uses."""
    key = os.environ.get('OPENROUTER_API_KEY', '').strip()
    if key:
        return key
    cfg = Path(__file__).parent / 'ai_config.json'
    if cfg.exists():
        try:
            return (json.loads(cfg.read_text()).get('apiKey') or '').strip() or None
        except Exception:
            return None
    return None


def _ai_provider(key: str) -> str:
    return 'groq' if key.startswith('gsk_') else 'openrouter'


# The shared key's free-tier quota (as low as 50 requests/day — see
# docs/REVISION_PLAN.md §8.2) is one pool every student draws from through this
# one endpoint (marking, vision extraction, mock papers, flashcard/topic
# generation). Client-side pacing already exists (visionQueue.js's
# createRateLimiter, ~20/min) but is trivially bypassed by a buggy retry loop
# or simply enough students marking past papers at once — the exact moment
# around exam season this matters most — with nothing server-side to back it
# up, unlike /client-errors (_err_rate_ok). Two sliding-window caps, same shape
# as _err_rate_ok: per-user (one student's bug can't starve everyone else) and
# global (a per-user cap alone can't stop a burst once enough students hit it
# at the same time, which is exactly what would exhaust the shared quota).
_AI_USER_WINDOW_S = 60
_AI_USER_MAX_PER_WINDOW = 20
_AI_GLOBAL_WINDOW_S = 60
_AI_GLOBAL_MAX_PER_WINDOW = 30
_ai_user_hits: dict = {}
_ai_global_hits: list = []


def _ai_rate_ok(uid: str) -> bool:
    now = time.time()
    user_hits = [t for t in _ai_user_hits.get(uid, []) if now - t < _AI_USER_WINDOW_S]
    global_hits = [t for t in _ai_global_hits if now - t < _AI_GLOBAL_WINDOW_S]
    if len(user_hits) >= _AI_USER_MAX_PER_WINDOW or len(global_hits) >= _AI_GLOBAL_MAX_PER_WINDOW:
        if user_hits:
            _ai_user_hits[uid] = user_hits
        else:
            _ai_user_hits.pop(uid, None)
        _ai_global_hits[:] = global_hits
        return False
    user_hits.append(now)
    global_hits.append(now)
    _ai_user_hits[uid] = user_hits
    _ai_global_hits[:] = global_hits
    return True


@app.get('/api/v1/ai/status')
async def ai_status(uid: str = Depends(uid_from)):
    """Lets the client know whether AI features are available, and which models
    it may ask for — without ever handing it the key."""
    key = _ai_key()
    if not key:
        return {'configured': False, 'provider': None, 'models': [], 'visionModels': [], 'jsonMode': False}
    provider = _ai_provider(key)
    models, vision = await _ai_lists(provider)
    return {
        'configured': True,
        'provider': provider,
        'models': models,
        'visionModels': vision,
        'jsonMode': _AI_PROVIDERS[provider]['json_mode'],
    }


@app.post('/api/v1/ai/chat')
async def ai_chat(req: Request, uid: str = Depends(uid_from)):
    """Forward one chat-completion to the provider using the server-held key.

    Deliberately NOT a generic relay: the caller supplies only model/messages
    and a couple of tunables. It cannot choose the destination URL, and `model`
    is checked against this provider's known-free list so a student can't spend
    real credit by asking for a paid model on the shared key.
    """
    key = _ai_key()
    if not key:
        raise HTTPException(503, 'AI is not configured on this server')
    if not _ai_rate_ok(uid):
        # 429, not a bare rejection: the client's existing retry/model-fallback
        # logic already keys off 429 (see the comment below), so a rate-limited
        # request degrades the same way a provider 429 would rather than
        # needing its own handling path.
        raise HTTPException(429, 'Too many AI requests right now, try again in a moment')

    body = await req.json()
    model = str(body.get('model') or '').strip()
    messages = body.get('messages')
    if not isinstance(messages, list) or not messages:
        raise HTTPException(400, 'messages[] is required')

    provider = _ai_provider(key)
    p = _AI_PROVIDERS[provider]
    models, vision = await _ai_lists(provider)
    if model not in set(models) | set(vision):
        # 404 rather than 400: to the client this is "that model is gone", and
        # it drops it for the run instead of retrying it on every page.
        raise HTTPException(404, f'Model not available: {model or "(none)"}')

    temperature = body.get('temperature', 0)
    max_tokens = body.get('max_tokens', 4000)
    # float()/int() raise ValueError on a non-numeric client value (e.g.
    # "high", "lots") — uncaught, same CORS-less-500 symptom as the body-shape
    # cards above. bool is excluded even though it's technically an int
    # subclass: a client sending "max_tokens": true should get the same clear
    # 400 as a string, not a silent max_tokens=1.
    if isinstance(temperature, bool) or not isinstance(temperature, (int, float)):
        raise HTTPException(400, 'temperature must be a number')
    if isinstance(max_tokens, bool) or not isinstance(max_tokens, int):
        raise HTTPException(400, 'max_tokens must be an integer')

    payload = {
        'model': model,
        'messages': messages,
        'temperature': float(temperature),
        'max_tokens': min(max_tokens, MAX_AI_TOKENS),
    }
    if body.get('response_format') and p['json_mode']:
        payload['response_format'] = body['response_format']

    headers = {'Content-Type': 'application/json', 'Authorization': f'Bearer {key}', **p['headers']}
    timeout = aiohttp.ClientTimeout(total=AI_TIMEOUT_SECONDS)
    try:
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(p['url'], headers=headers, json=payload) as resp:
                text = await resp.text()
                if p.get('live_catalogue') and (
                        resp.status in (402, 404)
                        # 403 here is the model refusing (e.g. "only available on
                        # agentic harnesses"), not our key: the proxy's own key
                        # is fine or nothing would have got this far.
                        or (resp.status == 403 and 'only available on' in text.lower())):
                    free_models.drop(model)  # retired, no longer free, or restricted
                # Pass the provider's status straight through: the client's
                # retry/model-fallback logic keys off 429 and 5xx.
                return JSONResponse(
                    content=json.loads(text) if text.strip().startswith('{') else {'error': text[:500]},
                    status_code=resp.status,
                )
    except asyncio.TimeoutError as exc:
        # Used to escape as a bare 500 with no CORS headers: the browser saw
        # "blocked by CORS policy" instead of a timeout it could fail over on.
        raise HTTPException(504, f'{model} took longer than {AI_TIMEOUT_SECONDS}s') from exc
    except aiohttp.ClientError as exc:
        raise HTTPException(502, f'AI provider unreachable: {exc}') from exc
