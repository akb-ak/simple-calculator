#!/usr/bin/env python3
"""
RevizeNAI Pi Daemon
===================
Polls Firestore /scrapeJobs for docs with status='queued', runs the
CCEA discovery + question extraction pipeline, writes results to /library.

Environment:
  GOOGLE_APPLICATION_CREDENTIALS  path to service account JSON
  (or place serviceAccount.json next to this file)

Usage:
  python3 daemon.py
"""

import asyncio
import json
import os
import time
from pathlib import Path

import firebase_admin
from firebase_admin import credentials, firestore
from google.cloud.firestore_v1.base_query import FieldFilter

from discovery import run_eguide_job

# ─────────────────────────────────────────────────────────────────────────────
# Firebase init
# ─────────────────────────────────────────────────────────────────────────────

def init_firebase():
    cred_path = os.environ.get('GOOGLE_APPLICATION_CREDENTIALS')
    if not cred_path:
        local = Path(__file__).parent / 'serviceAccount.json'
        if not local.exists():
            raise FileNotFoundError(
                'No Firebase credentials found.\n'
                'Set GOOGLE_APPLICATION_CREDENTIALS or place serviceAccount.json '
                'in the pi-daemon directory.'
            )
        cred_path = str(local)

    firebase_admin.initialize_app(credentials.Certificate(cred_path))
    return firestore.client()


# ─────────────────────────────────────────────────────────────────────────────
# Main polling loop
# ─────────────────────────────────────────────────────────────────────────────

def recover_stale_jobs(db):
    """A daemon crash/restart mid-job leaves the doc stuck on 'running' and it
    would never be retried. Only one daemon exists, so at startup any
    'running' job is by definition orphaned — mark it errored so the admin UI
    shows the truth and a retry can be queued."""
    try:
        stale = list(
            db.collection('scrapeJobs')
            .where(filter=FieldFilter('status', '==', 'running'))
            .stream()
        )
        for d in stale:
            print(f'[daemon] Recovering orphaned job {d.id} (stuck on running)', flush=True)
            d.reference.update({
                'status':       'error',
                'finishedAt':   firestore.SERVER_TIMESTAMP,
                'errorMessage': 'Daemon restarted while this job was running.',
            })
    except Exception as exc:
        print(f'[daemon] Stale-job recovery failed (continuing): {exc}', flush=True)


async def main():
    print('[daemon] RevizeNAI Pi Daemon starting...', flush=True)
    db = init_firebase()
    recover_stale_jobs(db)
    print('[daemon] Firebase connected. Polling /scrapeJobs every 30s...', flush=True)

    while True:
        try:
            # Pick up any queued job (order_by would need a composite index)
            docs = list(
                db.collection('scrapeJobs')
                .where(filter=FieldFilter('status', '==', 'queued'))
                .limit(1)
                .stream()
            )

            if not docs:
                await asyncio.sleep(30)
                continue

            job_doc  = docs[0]
            job_ref  = job_doc.reference
            job_data = job_doc.to_dict()
            print(f'[daemon] Picked up job {job_doc.id}', flush=True)

            # Mark as running
            job_ref.update({
                'status':    'running',
                'startedAt': firestore.SERVER_TIMESTAMP,
                'log':       [],
            })

            try:
                # Past-paper scraping was removed on purpose: exam papers are
                # CCEA's copyright, so papers only enter the app when a student
                # imports their own. Old queued jobs are refused, not run.
                job_type = job_data.get('type', '')
                if job_type != 'eguides':
                    raise RuntimeError(
                        'Past-paper scraping has been removed (CCEA copyright). '
                        'Students import their own papers from the Practice page.')
                await run_eguide_job(job_data, db, job_ref, print)
            except Exception as exc:
                import traceback
                msg = f'FATAL: {exc}\n{traceback.format_exc()}'
                print(f'[daemon] {msg}', flush=True)
                try:
                    job_ref.update({
                        'status':      'error',
                        'finishedAt':  firestore.SERVER_TIMESTAMP,
                        'errorMessage': str(exc)[:1500],
                    })
                except Exception as upd_exc:
                    # Firestore unreachable — leave it 'running'; startup
                    # recovery will mark it errored on next boot.
                    print(f'[daemon] Could not mark job errored: {upd_exc}', flush=True)

        except Exception as exc:
            print(f'[daemon] Poll error: {exc}', flush=True)
            await asyncio.sleep(10)


if __name__ == '__main__':
    asyncio.run(main())
