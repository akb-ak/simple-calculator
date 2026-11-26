#!/usr/bin/env bash
# Install the ops timers: nightly backup + API watchdog (roadmap #18).
#
# systemd timers rather than cron, because this box is already systemd and
# timers give you `systemctl list-timers`, journal output per run, and
# Persistent=true — so a backup missed because the Pi was off still runs when
# it comes back, which is exactly when you most want it.
#
# Safe to re-run; it overwrites the units and reloads.
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
USER_NAME="$(whoami)"

chmod +x "${DIR}/backup_db.sh" "${DIR}/healthcheck.sh"

echo "Installing systemd units…"

sudo tee /etc/systemd/system/revizenai-backup.service >/dev/null <<EOF
[Unit]
Description=RevizeNAI nightly SQLite backup
After=revizenai-server.service

[Service]
Type=oneshot
User=${USER_NAME}
WorkingDirectory=${DIR}
# Set BACKUP_REMOTE to an rclone/rsync target to get backups off this card.
# Environment=BACKUP_REMOTE=gdrive:revizenai-backups
ExecStart=${DIR}/backup_db.sh
EOF

sudo tee /etc/systemd/system/revizenai-backup.timer >/dev/null <<EOF
[Unit]
Description=Run the RevizeNAI backup nightly

[Timer]
OnCalendar=*-*-* 03:30:00
# Catch up if the Pi was off at 03:30 rather than skipping the night.
Persistent=true
RandomizedDelaySec=300

[Install]
WantedBy=timers.target
EOF

sudo tee /etc/systemd/system/revizenai-healthcheck.service >/dev/null <<EOF
[Unit]
Description=RevizeNAI API watchdog
After=revizenai-server.service

[Service]
Type=oneshot
# Needs root to restart the unit it is watching.
ExecStart=${DIR}/healthcheck.sh
EOF

sudo tee /etc/systemd/system/revizenai-healthcheck.timer >/dev/null <<EOF
[Unit]
Description=Check the RevizeNAI API every 5 minutes

[Timer]
OnBootSec=2min
OnUnitActiveSec=5min

[Install]
WantedBy=timers.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now revizenai-backup.timer revizenai-healthcheck.timer

echo
echo "Installed. Verify with:"
echo "  systemctl list-timers 'revizenai-*'"
echo "  sudo systemctl start revizenai-backup.service && journalctl -u revizenai-backup -n 20"
echo "  curl -s localhost:8787/health"
echo
echo "Restoring from a backup:"
echo "  sudo systemctl stop revizenai-server"
echo "  gunzip -c ${DIR}/backups/revizenai-YYYYMMDD-HHMMSS.db.gz > ${DIR}/revizenai.db"
echo "  sudo systemctl start revizenai-server"
