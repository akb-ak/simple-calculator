#!/usr/bin/env python3
"""
grant_xp.py — give a student bonus XP on top of what they've earned.

XP is computed in the app from a student's activity and republished to their
profile, so writing a number onto the profile doesn't stick: the next sync
overwrites it. Grants live in the Pi's xp_grants table instead, reach the app
as a read-only `bonusXp` on GET /settings, and are added to the computed total.
The public profile (what friends and the leaderboard show) is bumped straight
away too, so you see it without waiting for the student to open the app; their
next sync then republishes the same total. A student can't forge or remove a
grant: PUT /settings strips the field.

Run on the Pi, from pi-daemon/:
  .venv/bin/python3 grant_xp.py @kwasiyaw 100000 --reason "gift"
  .venv/bin/python3 grant_xp.py @kwasiyaw --list        # grants so far
  .venv/bin/python3 grant_xp.py @kwasiyaw -100000       # take it back

A @username is resolved through Firestore's usernames/{name} doc, the one
authoritative username→account mapping (needs serviceAccount.json). A raw uid
works too, and skips Firestore.
"""

import argparse
import re
import sys
from pathlib import Path

from db import get_db, init_db, new_id, now_iso

HERE = Path(__file__).parent
_fs = None

# Mirrors levelInfo() in src/lib/xp.js: XP needed to reach level L.
LEVEL_STEP = 60


def level_for(xp: int) -> int:
    level = 1
    while LEVEL_STEP * level * (level + 1) // 2 <= xp:
        level += 1
    return level


def firestore_client():
    global _fs
    if _fs is None:
        import firebase_admin
        from firebase_admin import credentials, firestore
        sa = HERE / 'serviceAccount.json'
        if not sa.exists():
            sys.exit('serviceAccount.json not found next to this script.')
        firebase_admin.initialize_app(credentials.Certificate(str(sa)))
        _fs = firestore.client()
    return _fs


def bump_profile(uid: str, delta: int):
    """Apply the grant to the public profile now, rather than on the student's
    next visit. Their next sync recomputes earned + bonus, which lands on the
    same number, so this can't drift."""
    ref = firestore_client().collection('publicProfiles').document(uid)
    snap = ref.get()
    if not snap.exists:
        print('  (no public profile yet: it will appear when they next open the app)')
        return
    xp = max(0, int(snap.to_dict().get('xp') or 0) + delta)
    ref.update({'xp': xp, 'level': level_for(xp)})
    print(f'  profile now shows {xp:,} XP, level {level_for(xp)}')


def resolve_uid(who: str) -> str:
    who = who.strip()
    # Firebase uids are 28 characters and case-sensitive; usernames top out
    # at 20, so anything longer without an @ is taken as a uid as-is.
    if not who.startswith('@') and len(who) > 20:
        return who
    name = who.lstrip('@').lower()
    if not re.fullmatch(r'[a-z0-9_]{3,20}', name):
        sys.exit(f'"{who}" is not a valid username.')

    snap = firestore_client().collection('usernames').document(name).get()
    if not snap.exists:
        sys.exit(f'No account has the username @{name}.')
    return snap.to_dict()['uid']


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('who', help='@username or uid')
    ap.add_argument('amount', nargs='?', type=int, help='XP to add (negative to remove)')
    ap.add_argument('--reason', default='', help='kept with the grant, for the record')
    ap.add_argument('--list', action='store_true', help='show existing grants and stop')
    args = ap.parse_args()

    init_db()  # creates xp_grants on a Pi that hasn't restarted since it was added
    uid = resolve_uid(args.who)

    with get_db() as db:
        if not args.list:
            if not args.amount:
                sys.exit('Give an amount, or --list.')
            db.execute('INSERT INTO xp_grants (id, uid, amount, reason, granted_at) VALUES (?,?,?,?,?)',
                       (new_id(), uid, args.amount, args.reason, now_iso()))
        rows = db.execute('SELECT amount, reason, granted_at FROM xp_grants WHERE uid=? ORDER BY granted_at',
                          (uid,)).fetchall()

    print(f'{args.who} ({uid})')
    for r in rows:
        print(f'  {r["granted_at"]}  {r["amount"]:+,}  {r["reason"] or ""}')
    print(f'  total bonus: {sum(r["amount"] for r in rows):+,} XP')
    if not args.list:
        bump_profile(uid, args.amount)


if __name__ == '__main__':
    main()
