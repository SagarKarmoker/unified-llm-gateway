#!/usr/bin/env bash
# Starts a Cloudflare quick tunnel to the local api and prints the public IPN callback URL.
#
# Quick tunnels are ephemeral: the hostname changes every start. Use a named tunnel with a
# DNS record for the production VM (docs/08-release.md).
#
#   ./scripts/tunnel.sh              # print the URL, keep the tunnel in the foreground
#   ./scripts/tunnel.sh --update-env # also rewrite NOWPAYMENTS_IPN_URL in .env
set -euo pipefail

PORT="${PORT:-3000}"
LOG="${TMPDIR:-/tmp}/cloudflared-llm-gateway.log"
UPDATE_ENV="false"
[ "${1:-}" = "--update-env" ] && UPDATE_ENV="true"

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "cloudflared is not installed: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/" >&2
  exit 1
fi

: > "$LOG"
cloudflared tunnel --url "http://localhost:$PORT" --no-autoupdate >"$LOG" 2>&1 &
TUNNEL_PID=$!
trap 'kill "$TUNNEL_PID" 2>/dev/null || true' EXIT INT TERM

URL=""
for _ in $(seq 1 40); do
  URL=$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" | head -1 || true)
  [ -n "$URL" ] && break
  sleep 0.5
done

if [ -z "$URL" ]; then
  echo "tunnel did not publish a URL; see $LOG" >&2
  exit 1
fi

IPN_URL="$URL/payments/nowpayments/ipn"
echo "public base: $URL"
echo "IPN callback: $IPN_URL"

if [ "$UPDATE_ENV" = "true" ] && [ -f .env ]; then
  python3 - "$IPN_URL" <<'PY'
import sys
value = sys.argv[1]
lines = open('.env').read().split('\n')
found = False
out = []
for line in lines:
    if line.startswith('NOWPAYMENTS_IPN_URL='):
        out.append(f'NOWPAYMENTS_IPN_URL={value}')
        found = True
    else:
        out.append(line)
if not found:
    out.append(f'NOWPAYMENTS_IPN_URL={value}')
open('.env', 'w').write('\n'.join(out))
print('updated NOWPAYMENTS_IPN_URL in .env (restart the api to pick it up)')
PY
fi

echo "tunnel running; Ctrl-C to stop"
wait "$TUNNEL_PID"
