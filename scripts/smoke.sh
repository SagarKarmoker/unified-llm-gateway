#!/usr/bin/env bash
# End-to-end smoke: signup → session → key → guarded API → seeded balance → revoke.
# Requires: api running on BASE_URL (default http://localhost:3000) and DATABASE_URL set.
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:3000}"
EMAIL="smoke+$(date +%s)@test.local"
COOKIE_JAR="$(mktemp)"
KEY_ID=""
cleanup() { rm -f "$COOKIE_JAR"; }
trap cleanup EXIT

json() { python3 -c "import sys,json;d=json.load(sys.stdin);print(eval('d'+sys.argv[1]))" "$1"; }
fail() { echo "FAIL: $1" >&2; exit 1; }

echo "1/14 signup"
SIGNUP=$(curl -sS -c "$COOKIE_JAR" -X POST "$BASE_URL/api/auth/sign-up/email" \
  -H 'content-type: application/json' \
  -d "{\"name\":\"Smoke\",\"email\":\"$EMAIL\",\"password\":\"correct-horse-battery\"}")
USER_ID=$(echo "$SIGNUP" | json "['user']['id']") || fail "signup returned no user"
[ -n "$USER_ID" ] || fail "signup returned empty user id"

echo "2/14 session"
ME=$(curl -sS -b "$COOKIE_JAR" "$BASE_URL/console/me")
[ "$(echo "$ME" | json "['user']['id']")" = "$USER_ID" ] || fail "session does not match user"
[ "$(echo "$ME" | json "['balance']['availableUsd']")" = "0.000000" ] || fail "expected zero balance"

echo "3/14 create api key"
KEY_JSON=$(curl -sS -b "$COOKIE_JAR" -X POST "$BASE_URL/console/keys" \
  -H 'content-type: application/json' -d '{"name":"smoke"}')
SECRET=$(echo "$KEY_JSON" | json "['secret']")
KEY_ID=$(echo "$KEY_JSON" | json "['id']")
[ -n "$SECRET" ] || fail "no secret returned"

# A normal user must not reach the admin surface.
ADMIN_CODE=$(curl -sS -o /dev/null -w '%{http_code}' -b "$COOKIE_JAR" "$BASE_URL/admin/overview")
[ "$ADMIN_CODE" = "403" ] || fail "expected 403 for non-admin, got $ADMIN_CODE"

echo "4/14 guarded models"
MODELS=$(curl -sS -H "authorization: Bearer $SECRET" "$BASE_URL/v1/models")
echo "$MODELS" | grep -q 'mock/echo' || fail "mock model missing from /v1/models"

echo "5/14 unauthenticated access is rejected"
CODE=$(curl -sS -o /dev/null -w '%{http_code}' -H 'authorization: Bearer sk_ullm_bogusbogusbogus' "$BASE_URL/v1/models")
[ "$CODE" = "401" ] || fail "expected 401, got $CODE"

echo "6/14 seed credit"
(cd "$(dirname "$0")/.." && pnpm seed:credit "$USER_ID" 12.5 >/dev/null) || fail "seed credit failed"
BALANCE=$(curl -sS -H "authorization: Bearer $SECRET" "$BASE_URL/v1/credits/balance" | json "['availableUsd']")
[ "$BALANCE" = "12.500000" ] || fail "expected 12.500000 balance, got $BALANCE"

echo "7/14 chat completion is billed"
CHAT=$(curl -sS -H "authorization: Bearer $SECRET" -H 'content-type: application/json' \
  -X POST "$BASE_URL/v1/chat/completions" \
  -d '{"model":"mock/echo","messages":[{"role":"user","content":"hello from smoke"}]}')
CHARGED=$(echo "$CHAT" | json "['gateway']['charged_micro']") || fail "chat completion failed: $CHAT"
[ "$CHARGED" -gt 0 ] || fail "expected a positive charge, got $CHARGED"
AFTER=$(curl -sS -H "authorization: Bearer $SECRET" "$BASE_URL/v1/credits/balance" | json "['availableMicro']")
[ "$AFTER" -eq $((12500000 - CHARGED)) ] || fail "balance mismatch: expected $((12500000 - CHARGED)), got $AFTER"

echo "8/14 usage endpoint"
USAGE=$(curl -sS -b "$COOKIE_JAR" "$BASE_URL/console/usage")
echo "$USAGE" | grep -q '"totals"' || fail "usage endpoint broken"
echo "$USAGE" | grep -q "$CHARGED" || fail "usage record missing the charge"

echo "9/14 streaming is billed"
BEFORE=$(curl -sS -H "authorization: Bearer $SECRET" "$BASE_URL/v1/credits/balance" | json "['availableMicro']")
STREAM=$(curl -sSN -H "authorization: Bearer $SECRET" -H 'content-type: application/json' \
  -X POST "$BASE_URL/v1/chat/completions" \
  -d '{"model":"mock/echo","messages":[{"role":"user","content":"stream from smoke"}],"stream":true}')
echo "$STREAM" | grep -q '"chat.completion.chunk"' || fail "stream returned no chunks"
echo "$STREAM" | grep -q 'data: \[DONE\]' || fail "stream did not terminate with [DONE]"
STREAM_AFTER=$(curl -sS -H "authorization: Bearer $SECRET" "$BASE_URL/v1/credits/balance" | json "['availableMicro']")
[ "$STREAM_AFTER" -lt "$BEFORE" ] || fail "stream was not billed ($BEFORE -> $STREAM_AFTER)"

echo "10/14 rate limit rejects a burst"
DENIED=0
for _ in $(seq 1 30); do
  CODE=$(curl -sS -o /dev/null -w '%{http_code}' -H "authorization: Bearer $SECRET" "$BASE_URL/v1/models")
  [ "$CODE" = "429" ] && DENIED=$((DENIED + 1))
done
[ "$DENIED" -ge 1 ] || fail "rate limiter never rejected a 30-request burst"

echo "11/14 grant admin"
(cd "$(dirname "$0")/.." && pnpm admin:grant "$EMAIL" >/dev/null) || fail "grant admin failed"
OVERVIEW=$(curl -sS -b "$COOKIE_JAR" "$BASE_URL/admin/overview")
echo "$OVERVIEW" | grep -q '"users"' || fail "admin overview broken: $OVERVIEW"

echo "12/14 admin adjustment credits the ledger"
BEFORE_ADJ=$(curl -sS -H "authorization: Bearer $SECRET" "$BASE_URL/v1/credits/balance" | json "['availableMicro']")
curl -sS -b "$COOKIE_JAR" -X POST "$BASE_URL/admin/users/$USER_ID/adjustments" \
  -H 'content-type: application/json' -d '{"amountMicro":"1250000","reason":"smoke adjustment"}' >/dev/null
AFTER_ADJ=$(curl -sS -H "authorization: Bearer $SECRET" "$BASE_URL/v1/credits/balance" | json "['availableMicro']")
[ "$AFTER_ADJ" -eq $((BEFORE_ADJ + 1250000)) ] || fail "adjustment not applied ($BEFORE_ADJ -> $AFTER_ADJ)"

echo "13/14 hold reaper runs"
curl -sS -b "$COOKIE_JAR" -X POST "$BASE_URL/admin/holds/reap" \
  -H 'content-type: application/json' -d '{"olderThanMinutes":15}' | grep -q '"released"' || fail "reaper endpoint broken"

echo "14/14 revoke key"
curl -sS -o /dev/null -b "$COOKIE_JAR" -X DELETE "$BASE_URL/console/keys/$KEY_ID"
CODE=$(curl -sS -o /dev/null -w '%{http_code}' -H "authorization: Bearer $SECRET" "$BASE_URL/v1/models")
[ "$CODE" = "401" ] || fail "revoked key still works (got $CODE)"

echo "PASS: smoke ok for $USER_ID"
