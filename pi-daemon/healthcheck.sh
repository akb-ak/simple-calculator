#!/usr/bin/env bash
# Watchdog for the API (roadmap #18).
#
# systemd already restarts the service if the process dies. This covers the
# failure that actually happened: the process alive and listening but not
# serving — a wedged worker, a stuck database handle, a tunnel pointed at a
# port nothing is answering on any more.
#
# Deliberately checks localhost, not the public hostname: this should restart
# the API when the API is broken, not when Cloudflare or the home broadband is
# having a moment. Restarting a healthy service because the internet dropped
# makes an outage longer, not shorter.
set -uo pipefail

URL="${HEALTH_URL:-http://127.0.0.1:8787/health}"
SERVICE="${SERVICE:-revizenai-server}"
RETRIES="${RETRIES:-3}"
SLEEP="${SLEEP:-5}"

for i in $(seq 1 "$RETRIES"); do
  code="$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$URL" || echo 000)"
  if [ "$code" = "200" ]; then
    exit 0
  fi
  echo "health check ${i}/${RETRIES} failed (HTTP ${code})"
  [ "$i" -lt "$RETRIES" ] && sleep "$SLEEP"
done

# 503 means the app answered and told us it is unhealthy — usually a full disk
# or an unreadable database. A restart does not fix either and will just
# flap, so report and leave it for a human.
if [ "$code" = "503" ]; then
  echo "service reports itself unhealthy (503) — not restarting; needs a look:"
  curl -s -m 10 "$URL" || true
  exit 1
fi

echo "restarting ${SERVICE} after ${RETRIES} failed checks"
systemctl restart "$SERVICE"
