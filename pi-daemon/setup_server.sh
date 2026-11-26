#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# RevizeNAI Pi Daemon — register the REST API (server.py) as a systemd service.
#
# server.py (the FastAPI app the frontend actually talks to via VITE_PI_URL) has
# historically been run by hand over SSH — which means it dies the moment that
# SSH session closes. daemon.py (the scraper/poller) already has a proper
# systemd unit from setup.sh; this script gives server.py the same treatment.
#
# Usage:
#   chmod +x setup_server.sh
#   ./setup_server.sh
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

DAEMON_DIR="$(cd "$(dirname "$0")" && pwd)"
SERVICE_NAME="revizenai-server"

if [[ ! -f "$DAEMON_DIR/.venv/bin/python" ]]; then
  echo "No venv at $DAEMON_DIR/.venv — run setup.sh first." >&2
  exit 1
fi
if [[ ! -f "$DAEMON_DIR/serviceAccount.json" ]]; then
  echo "Missing $DAEMON_DIR/serviceAccount.json — run setup.sh first." >&2
  exit 1
fi

PYTHON_BIN="$DAEMON_DIR/.venv/bin/python"
CURRENT_USER="$(whoami)"

echo "Verifying uvicorn + aiohttp are actually importable in the venv..."
"$PYTHON_BIN" -c "import uvicorn, aiohttp, fastapi" || {
  echo "Missing deps in .venv — reinstalling from requirements.txt..." >&2
  "$DAEMON_DIR/.venv/bin/pip" install -r "$DAEMON_DIR/requirements.txt"
}

sudo tee /etc/systemd/system/${SERVICE_NAME}.service > /dev/null <<EOF
[Unit]
Description=RevizeNAI Pi REST API (server.py) — talks to the frontend via VITE_PI_URL
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${CURRENT_USER}
WorkingDirectory=${DAEMON_DIR}
# 127.0.0.1, NOT 0.0.0.0. cloudflared connects to localhost, so binding the LAN
# only means anyone on the home wifi — a guest phone, an IoT device, a
# compromised laptop — can reach the API directly, bypassing Cloudflare's TLS,
# WAF and logging entirely.
ExecStart=${PYTHON_BIN} -m uvicorn server:app --host 127.0.0.1 --port 8787 --workers 1
Restart=on-failure
RestartSec=15
StandardOutput=journal
StandardError=journal
SyslogIdentifier=${SERVICE_NAME}

# ── Sandboxing ───────────────────────────────────────────────────────────────
# serviceAccount.json next to this service is a Firebase ADMIN credential: it
# bypasses every firestore.rules check for every user. Assume the process can
# be compromised and make that the ceiling rather than the floor.
NoNewPrivileges=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectSystem=strict
ProtectHome=read-only
ReadWritePaths=${DAEMON_DIR}
# read-only still means readable, and these two are the lateral-movement prizes:
# the tunnel credentials would let an attacker re-point pi.revizenai.co.uk at
# anything, and the SSH keys are reusable against every other host they reach.
InaccessiblePaths=-/home/${CURRENT_USER}/.ssh -/home/${CURRENT_USER}/.cloudflared -/root
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
ProtectClock=yes
ProtectHostname=yes
ProtectProc=invisible
RestrictNamespaces=yes
RestrictRealtime=yes
RestrictSUIDSGID=yes
LockPersonality=yes
RemoveIPC=yes
CapabilityBoundingSet=
AmbientCapabilities=
# Outbound HTTPS (Firebase, Trello) plus the loopback listener — nothing else.
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
SystemCallFilter=@system-service
SystemCallErrorNumber=EPERM
SystemCallArchitectures=native
# Contain runaway memory on a 2GB Pi rather than letting the OOM killer pick.
MemoryMax=768M
TasksMax=64

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable "${SERVICE_NAME}"
sudo systemctl restart "${SERVICE_NAME}"

echo ""
echo "═══════════════════════════════════════════════════════"
echo " ✓ ${SERVICE_NAME} registered and started."
echo ""
echo " If you were running server.py by hand in another SSH session,"
echo " you can now Ctrl+C that one — systemd owns it now."
echo ""
echo " Service status:  sudo systemctl status ${SERVICE_NAME}"
echo " Live logs:       sudo journalctl -u ${SERVICE_NAME} -f"
echo "═══════════════════════════════════════════════════════"
