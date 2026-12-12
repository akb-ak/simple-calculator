#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# RevizeNAI Pi Daemon — pull new code from git on a timer, and roll back if the
# new code is unhealthy.
#
# Why this instead of giving the cloud routines SSH: the routines run outside
# this network and the Pi holds serviceAccount.json (full Firebase admin) and
# the OpenRouter key. Anything with a shell here owns the student database. A
# pull needs no inbound access at all, and the channel is git — reviewable,
# CI-gated and revertible — rather than arbitrary shell.
#
# The service is only restarted when the checkout actually moved, and if the
# new revision fails its own /health check it is reset back and restarted
# again, so a bad commit costs one failed check rather than an outage.
#
# Usage:
#   chmod +x setup_autoupdate.sh
#   ./setup_autoupdate.sh            # every 10 minutes
#   ./setup_autoupdate.sh 30min      # or any systemd time span
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

DAEMON_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(git -C "$DAEMON_DIR" rev-parse --show-toplevel)"
SERVICE_NAME="revizenai-server"
UPDATER="revizenai-autoupdate"
INTERVAL="${1:-10min}"
CURRENT_USER="$(whoami)"
HEALTH_URL="http://127.0.0.1:8787/health"

echo "repo:     $REPO_DIR"
echo "remote:   $(git -C "$REPO_DIR" remote get-url origin)"
echo "branch:   $(git -C "$REPO_DIR" rev-parse --abbrev-ref HEAD)"
echo "interval: $INTERVAL"
echo
echo "Check that remote is the repo the routines actually push to."
echo "Press enter to continue, Ctrl-C to stop."
read -r _

# ── the update script itself ────────────────────────────────────────────────
sudo tee /usr/local/bin/${UPDATER}.sh > /dev/null <<EOF
#!/usr/bin/env bash
set -euo pipefail
REPO_DIR="${REPO_DIR}"
DAEMON_DIR="${DAEMON_DIR}"
SERVICE_NAME="${SERVICE_NAME}"
HEALTH_URL="${HEALTH_URL}"

cd "\$REPO_DIR"
BRANCH="\$(git rev-parse --abbrev-ref HEAD)"
OLD="\$(git rev-parse HEAD)"

git fetch --quiet origin "\$BRANCH"
NEW="\$(git rev-parse "origin/\$BRANCH")"
if [[ "\$OLD" == "\$NEW" ]]; then
  echo "already at \$OLD — nothing to do"
  exit 0
fi

# Fast-forward only. A diverged checkout means somebody edited on the Pi;
# stopping is correct, because --hard would throw their work away silently.
if ! git merge-base --is-ancestor "\$OLD" "\$NEW"; then
  echo "local checkout has diverged from origin/\$BRANCH — refusing to pull" >&2
  exit 1
fi

echo "updating \$OLD -> \$NEW"
git merge --ff-only "origin/\$BRANCH"

# Reinstall deps only when they changed; pip on a Pi is slow.
if ! git diff --quiet "\$OLD" "\$NEW" -- "\$DAEMON_DIR/requirements.txt"; then
  echo "requirements.txt changed — reinstalling"
  "\$DAEMON_DIR/.venv/bin/pip" install -q -r "\$DAEMON_DIR/requirements.txt"
fi

sudo systemctl restart "\$SERVICE_NAME"

# Give it a moment, then prove it actually serves before walking away.
for i in \$(seq 1 10); do
  sleep 3
  if curl -fsS --max-time 5 "\$HEALTH_URL" > /dev/null 2>&1; then
    echo "healthy at \$NEW"
    exit 0
  fi
done

echo "UNHEALTHY at \$NEW — rolling back to \$OLD" >&2
git reset --hard "\$OLD"
sudo systemctl restart "\$SERVICE_NAME"
exit 1
EOF
sudo chmod +x /usr/local/bin/${UPDATER}.sh

# ── let this user restart just that one unit, without a password ────────────
sudo tee /etc/sudoers.d/${UPDATER} > /dev/null <<EOF
${CURRENT_USER} ALL=(root) NOPASSWD: /usr/bin/systemctl restart ${SERVICE_NAME}
EOF
sudo chmod 0440 /etc/sudoers.d/${UPDATER}
sudo visudo -cf /etc/sudoers.d/${UPDATER}

# ── unit + timer ────────────────────────────────────────────────────────────
sudo tee /etc/systemd/system/${UPDATER}.service > /dev/null <<EOF
[Unit]
Description=RevizeNAI Pi — pull new code and restart the API if it changed
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User=${CURRENT_USER}
WorkingDirectory=${REPO_DIR}
ExecStart=/usr/local/bin/${UPDATER}.sh
EOF

sudo tee /etc/systemd/system/${UPDATER}.timer > /dev/null <<EOF
[Unit]
Description=RevizeNAI Pi — check git for new code every ${INTERVAL}

[Timer]
OnBootSec=2min
OnUnitActiveSec=${INTERVAL}
Persistent=true

[Install]
WantedBy=timers.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now ${UPDATER}.timer

echo
echo "Done."
echo "  Run now:   sudo systemctl start ${UPDATER}.service"
echo "  Logs:      journalctl -u ${UPDATER}.service -n 50 --no-pager"
echo "  Next run:  systemctl list-timers ${UPDATER}.timer"
echo "  Stop:      sudo systemctl disable --now ${UPDATER}.timer"
