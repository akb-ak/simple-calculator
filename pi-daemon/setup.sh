#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# RevizeNAI Pi Daemon — Raspberry Pi setup script
# Run once on a fresh Pi to install everything and register the systemd service.
#
# Usage:
#   chmod +x setup.sh
#   ./setup.sh
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

DAEMON_DIR="$(cd "$(dirname "$0")" && pwd)"
SERVICE_NAME="revizenai-daemon"

echo "═══════════════════════════════════════════════════════"
echo " RevizeNAI Pi Daemon Setup"
echo " Daemon dir: $DAEMON_DIR"
echo "═══════════════════════════════════════════════════════"

# ── 1. System deps ────────────────────────────────────────────────────────────
echo "[1/5] Installing system packages..."
sudo apt-get update -q
sudo apt-get install -y -q python3 python3-pip python3-venv

# ── 2. Python venv + pip deps ─────────────────────────────────────────────────
echo "[2/5] Installing Python dependencies..."
cd "$DAEMON_DIR"
python3 -m venv .venv
.venv/bin/pip install --upgrade pip -q
.venv/bin/pip install -r requirements.txt -q

# ── 3. Patchright browser ─────────────────────────────────────────────────────
echo "[3/5] Installing Patchright Chromium..."
.venv/bin/python -m patchright install chromium

# ── 4. Service account key ────────────────────────────────────────────────────
echo "[4/5] Checking Firebase credentials..."
if [[ ! -f "$DAEMON_DIR/serviceAccount.json" ]]; then
  echo ""
  echo "  ┌─────────────────────────────────────────────────────────┐"
  echo "  │  ACTION REQUIRED: Place your Firebase service account   │"
  echo "  │  key at:                                                 │"
  echo "  │    $DAEMON_DIR/serviceAccount.json"
  echo "  │                                                          │"
  echo "  │  Download it from:                                       │"
  echo "  │  Firebase Console → Project Settings → Service Accounts │"
  echo "  │  → Generate new private key                              │"
  echo "  └─────────────────────────────────────────────────────────┘"
  echo ""
  echo "  Re-run this script after placing serviceAccount.json to"
  echo "  register the systemd service."
  exit 0
fi
chmod 600 "$DAEMON_DIR/serviceAccount.json"

# ── 5. systemd service ────────────────────────────────────────────────────────
echo "[5/5] Registering systemd service..."
PYTHON_BIN="$DAEMON_DIR/.venv/bin/python"
CURRENT_USER="$(whoami)"

sudo tee /etc/systemd/system/${SERVICE_NAME}.service > /dev/null <<EOF
[Unit]
Description=RevizeNAI Pi Daemon — CCEA past paper scraper
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${CURRENT_USER}
WorkingDirectory=${DAEMON_DIR}
ExecStart=${PYTHON_BIN} ${DAEMON_DIR}/daemon.py
Restart=on-failure
RestartSec=15
StandardOutput=journal
StandardError=journal
SyslogIdentifier=${SERVICE_NAME}
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable "${SERVICE_NAME}"
sudo systemctl restart "${SERVICE_NAME}"

echo ""
echo "═══════════════════════════════════════════════════════"
echo " ✓ Setup complete!"
echo ""
echo " Service status:  sudo systemctl status ${SERVICE_NAME}"
echo " Live logs:       sudo journalctl -u ${SERVICE_NAME} -f"
echo " Stop:            sudo systemctl stop ${SERVICE_NAME}"
echo " Restart:         sudo systemctl restart ${SERVICE_NAME}"
echo "═══════════════════════════════════════════════════════"
