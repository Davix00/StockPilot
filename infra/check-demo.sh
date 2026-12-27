#!/usr/bin/env bash
# Asks a running demo, at the address of the web app or at that of the container, for the page, signs in and reads data, the way a visitor's browser does.
#   infra/check-demo.sh https://the-address
set -euo pipefail

url="${1:?Usage: check-demo.sh <address>}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Container Apps writes this header itself; it only matters when the container is tested without it.
ask() { curl --silent --show-error --max-time 60 --header 'X-Forwarded-Proto: https' "$@"; }

fail() {
  echo "FAILED: $1" >&2
  [ ! -s "$work/body" ] || head -c 600 "$work/body" >&2
  exit 1
}

expect() { # expect <status> <what> <curl arguments...>
  local wanted=$1 what=$2 status
  shift 2
  status=$(ask --output "$work/body" --dump-header "$work/headers" --write-out '%{http_code}' "$@") || status="no answer"
  [ "$status" = "$wanted" ] || fail "$what: expected $wanted, got $status"
  echo "ok  $what"
}

sign_in() {
  ask --output "$work/body" --dump-header "$work/headers" --write-out '%{http_code}' \
    --header 'Content-Type: application/json' \
    --data '{"userName":"manager","password":"StockPilot-Demo-2026"}' "$url/api/auth/login"
}

# Not /health: the host of the web app does not pass it on.
expect 200 'the API is up' "$url/api/demo"
expect 200 'the page' "$url/"
grep -q '<div id="root">' "$work/body" || fail 'the page is not the web app'
expect 200 'the address of a screen' "$url/purchase-orders"
grep -q '<div id="root">' "$work/body" || fail 'the screen is not the web app'
expect 401 'data without a session' "$url/api/products"

# 503 while the database resumes.
for _ in $(seq 1 60); do
  status=$(sign_in) || status="no answer"
  [ "$status" = 503 ] || break
  sleep 3
done
[ "$status" = 200 ] || fail "sign-in: got $status"
cookie=$(grep -i '^set-cookie: StockPilot.Session=[^;]' "$work/headers") || fail 'sign-in gave no session'
for flag in secure httponly samesite=strict; do
  grep -qi "; *$flag" <<<"$cookie" || fail "the session cookie is not $flag"
done
echo 'ok  sign-in, with a protected cookie'
session=$(sed -E 's/^[^:]*: *([^;]*).*/\1/' <<<"$cookie")

expect 200 'the dashboard' --header "Cookie: $session" "$url/api/dashboard"
expect 200 'the purchase orders' --header "Cookie: $session" "$url/api/purchase-orders?pageSize=5"
grep -q '"supplierCode"' "$work/body" || fail 'there are no purchase orders'

head --bytes 70000 /dev/zero | tr '\0' 'a' >"$work/large"
expect 413 'a body over the limit' --header 'Content-Type: application/json' --data-binary "@$work/large" "$url/api/auth/login"
