#!/usr/bin/env bash
# Top-up smoke: intent -> signed mock IPN -> credit exactly once -> replay is a no-op.
# Requires the api running and MOCK_IPN_SECRET matching .env.
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:3000}"
MOCK_SECRET="${MOCK_IPN_SECRET:-mock-ipn-secret}"
EMAIL="pay+$(date +%s)@test.local"
COOKIE_JAR="$(mktemp)"
trap 'rm -f "$COOKIE_JAR"' EXIT

json() { python3 -c "import sys,json;d=json.load(sys.stdin);print(eval('d'+sys.argv[1]))" "$1"; }
fail() { echo "FAIL: $1" >&2; exit 1; }

ENVIRONMENT=$(curl -sS "$BASE_URL/readyz" | json "['checks']['paymentsEnvironment']")
if [ "$ENVIRONMENT" != "mock" ]; then
  echo "SKIP: payments provider is '$ENVIRONMENT'. Set PAYMENTS_PROVIDER=mock for the mock IPN flow,"
  echo "      or use real sandbox credentials and a public IPN URL for a live run."
  exit 0
fi

echo "1/7 signup"
curl -sS -c "$COOKIE_JAR" -X POST "$BASE_URL/api/auth/sign-up/email" \
  -H 'content-type: application/json' \
  -d "{\"name\":\"Pay\",\"email\":\"$EMAIL\",\"password\":\"correct-horse-battery\"}" >/dev/null

echo "2/7 create intent"
INTENT=$(curl -sS -b "$COOKIE_JAR" -X POST "$BASE_URL/payments/intents" \
  -H 'content-type: application/json' -d '{"amountUsd":"5"}')
INTENT_ID=$(echo "$INTENT" | json "['intentId']") || fail "intent failed: $INTENT"
[ -n "$INTENT_ID" ] || fail "no intent id"

echo "3/7 signed IPN credits the balance"
BODY=$("python3" - "$INTENT_ID" <<'PY'
import json, sys
print(json.dumps({
  "payment_id": f"pay_smoke_{sys.argv[1]}",
  "order_id": sys.argv[1],
  "price_amount": "5.000000",
  "price_currency": "usd",
  "payment_status": "finished",
}, separators=(",", ":"), sort_keys=True))
PY
)
SIGNATURE=$(python3 - "$MOCK_SECRET" "$BODY" <<'PY'
import hashlib, hmac, sys
print(hmac.new(sys.argv[1].encode(), sys.argv[2].encode(), hashlib.sha512).hexdigest())
PY
)
IPN=$(curl -sS -X POST "$BASE_URL/payments/nowpayments/ipn" \
  -H 'content-type: application/json' -H "x-nowpayments-sig: $SIGNATURE" --data-binary "$BODY")
echo "$IPN" | grep -q '"credited":true' || fail "ipn not credited: $IPN"

KEY=$(curl -sS -b "$COOKIE_JAR" -X POST "$BASE_URL/console/keys" \
  -H 'content-type: application/json' -d '{"name":"pay"}' | json "['secret']")
BALANCE=$(curl -sS -H "authorization: Bearer $KEY" "$BASE_URL/v1/credits/balance" | json "['availableMicro']")
[ "$BALANCE" = "5000000" ] || fail "expected 5000000 micro after top-up, got $BALANCE"

echo "4/7 replay is a no-op"
REPLAY=$(curl -sS -X POST "$BASE_URL/payments/nowpayments/ipn" \
  -H 'content-type: application/json' -H "x-nowpayments-sig: $SIGNATURE" --data-binary "$BODY")
echo "$REPLAY" | grep -q '"duplicate":true' || fail "replay not detected: $REPLAY"
BALANCE2=$(curl -sS -H "authorization: Bearer $KEY" "$BASE_URL/v1/credits/balance" | json "['availableMicro']")
[ "$BALANCE2" = "$BALANCE" ] || fail "replay changed the balance: $BALANCE -> $BALANCE2"

echo "5/7 forged signature rejected"
CODE=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$BASE_URL/payments/nowpayments/ipn" \
  -H 'content-type: application/json' -H 'x-nowpayments-sig: deadbeef' --data-binary "$BODY")
[ "$CODE" = "401" ] || fail "expected 401 for forged signature, got $CODE"

echo "6/7 amount mismatch goes to review"
INTENT2=$(curl -sS -b "$COOKIE_JAR" -X POST "$BASE_URL/payments/intents" \
  -H 'content-type: application/json' -d '{"amountUsd":"5"}' | json "['intentId']")
BODY2=$(python3 - "$INTENT2" <<'PY'
import json, sys
print(json.dumps({"payment_id": f"pay_mis_{sys.argv[1]}", "order_id": sys.argv[1],
                  "price_amount": "1.000000", "price_currency": "usd",
                  "payment_status": "finished"}, separators=(",", ":"), sort_keys=True))
PY
)
SIG2=$(python3 - "$MOCK_SECRET" "$BODY2" <<'PY'
import hashlib, hmac, sys
print(hmac.new(sys.argv[1].encode(), sys.argv[2].encode(), hashlib.sha512).hexdigest())
PY
)
MISMATCH=$(curl -sS -X POST "$BASE_URL/payments/nowpayments/ipn" \
  -H 'content-type: application/json' -H "x-nowpayments-sig: $SIG2" --data-binary "$BODY2")
echo "$MISMATCH" | grep -q '"review":true' || fail "mismatch not flagged: $MISMATCH"

echo "7/7 reconciliation endpoint responds"
(cd "$(dirname "$0")/.." && pnpm admin:grant "$EMAIL" >/dev/null) || fail "grant admin failed"
RECON=$(curl -sS -b "$COOKIE_JAR" "$BASE_URL/admin/reconciliation")
echo "$RECON" | grep -q '"checkedAt"' || fail "reconciliation endpoint broken: $RECON"
echo "$RECON" | grep -q '"matched"' || fail "reconciliation report missing matched flag"

echo "PASS: payments smoke ok"
