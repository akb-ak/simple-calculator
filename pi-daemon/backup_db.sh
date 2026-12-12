#!/usr/bin/env bash
# Nightly SQLite backup (roadmap #18).
#
# Everything a student has ever done lives in one file on one SD card in one
# house. SD cards fail — that is their defining characteristic — so this exists
# to make that survivable rather than fatal.
#
# Uses sqlite3's `.backup`, NOT cp: the server is running and writing, and
# copying a live SQLite file gives you a torn database that restores to
# garbage. `.backup` takes a consistent snapshot while the writer carries on.
#
# Every backup is integrity-checked before it is kept, because an unverified
# backup is just a file you feel good about.
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
# Must agree with db.py's DB_PATH, or this backs up a file nobody is serving
# — which is worse than no backup, because you think you have one.
DB="${REVIZENAI_DB:-${DIR}/revizenai.db}"
DEST="$(dirname "$DB")/backups"
KEEP_DAYS="${KEEP_DAYS:-14}"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="${DEST}/revizenai-${STAMP}.db"

command -v sqlite3 >/dev/null || { echo "sqlite3 not installed: sudo apt install -y sqlite3"; exit 1; }
[ -f "$DB" ] || { echo "no database at $DB"; exit 1; }

mkdir -p "$DEST"

# Snapshot, then verify before we trust it.
sqlite3 "$DB" ".backup '${OUT}'"

if ! sqlite3 "$OUT" 'PRAGMA integrity_check;' | grep -q '^ok$'; then
  echo "integrity check FAILED — discarding ${OUT}"
  rm -f "$OUT"
  exit 1
fi

gzip -f "$OUT"
echo "backup ok: ${OUT}.gz ($(du -h "${OUT}.gz" | cut -f1))"

# Age out old ones. Keeping every nightly forever fills the same card we are
# trying to protect.
find "$DEST" -name 'revizenai-*.db.gz' -type f -mtime "+${KEEP_DAYS}" -print -delete

# A backup that only exists on the machine it is backing up is not a backup.
# Set BACKUP_REMOTE to an rclone/rsync target to get it off the box.
if [ -n "${BACKUP_REMOTE:-}" ]; then
  if command -v rclone >/dev/null; then
    rclone copy "${OUT}.gz" "$BACKUP_REMOTE" && echo "copied offsite to ${BACKUP_REMOTE}"
  else
    rsync -a "${OUT}.gz" "$BACKUP_REMOTE" && echo "copied offsite to ${BACKUP_REMOTE}"
  fi
else
  echo "note: BACKUP_REMOTE unset — backups are on the same SD card as the database."
fi
