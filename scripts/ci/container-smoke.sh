#!/usr/bin/env bash
# Smoke-tests a built image in demo mode with the same hardening as docker-compose.yml
# (read-only root, no capabilities, no-new-privileges). Synthetic data only.
# Runs exactly like the documented quick start: published port, no authentication.
#
# Usage: scripts/ci/container-smoke.sh <image> [host-port]
set -euo pipefail

IMAGE="${1:?usage: container-smoke.sh <image> [host-port]}"
PORT="${2:-3931}"
NAME="tht-smoke-$$"
VOLUME="${NAME}-data"
BASE="http://127.0.0.1:${PORT}"
INDEX_FILE="$(mktemp)"
HC_CONTAINERS=()

cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  if [ "${#HC_CONTAINERS[@]}" -gt 0 ]; then
    docker rm -f "${HC_CONTAINERS[@]}" >/dev/null 2>&1 || true
  fi
  docker volume rm "$VOLUME" >/dev/null 2>&1 || true
  rm -f "$INDEX_FILE"
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  docker logs "$NAME" 2>&1 | tail -20 >&2 || true
  exit 1
}

# Anything already answering on the port would receive these checks instead of the container.
if curl -s -o /dev/null --max-time 2 "$BASE/"; then
  echo "FAIL: ${BASE} is already in use; pass a free host port as the second argument" >&2
  exit 1
fi

docker run -d --name "$NAME" \
  --read-only --tmpfs /tmp \
  --cap-drop ALL --security-opt no-new-privileges:true \
  -v "$VOLUME":/app/data \
  -e HOST=0.0.0.0 -e DEMO_MODE=true \
  -e HOMELAB_SECRETS=/app/data/secrets.json \
  -p "127.0.0.1:${PORT}:3000" \
  "$IMAGE" >/dev/null

status=""
for _ in $(seq 1 30); do
  status="$(docker inspect -f '{{.State.Health.Status}}' "$NAME")"
  [ "$status" = "healthy" ] && break
  sleep 2
done
[ "$status" = "healthy" ] || fail "container health is '${status}'"
echo "ok   container healthy"

health="$(curl -fsS "$BASE/api/health")" || fail "/api/health request failed"
grep -q '"demoMode":true' <<<"$health" || fail "/api/health did not report demo mode"
echo "ok   /api/health"

headers="$(curl -fsS -D - -o "$INDEX_FILE" "$BASE/")"
grep -qi '^content-security-policy:' <<<"$headers" || fail "missing Content-Security-Policy on /"
grep -qi '^x-frame-options: deny' <<<"$headers" || fail "missing X-Frame-Options on /"
echo "ok   / serves security headers"

asset="$(grep -oE '/assets/[^"]+\.js' "$INDEX_FILE" | head -1)"
[ -n "$asset" ] || fail "no JS asset referenced from index.html"
asset_headers="$(curl -fsS -D - -o /dev/null -H 'Accept-Encoding: br, gzip' "$BASE$asset")"
grep -qi '^content-encoding: br' <<<"$asset_headers" || fail "asset not served brotli-compressed"
grep -qi 'immutable' <<<"$asset_headers" || fail "asset not cacheable as immutable"
echo "ok   precompressed immutable assets"

overview_headers="$(curl -fsS -D - -o /dev/null -H 'Accept-Encoding: gzip' "$BASE/api/overview")" || fail "/api/overview failed"
grep -qi '^content-encoding: gzip' <<<"$overview_headers" || fail "/api/overview not gzip-compressed"
echo "ok   /api/overview (gzip)"

mode_status="$(curl -sS -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
  -d '{"demoMode":false}' "$BASE/api/mode")"
[ "$mode_status" = "403" ] || fail "unauthenticated public demo could switch to live mode (HTTP ${mode_status})"
echo "ok   unauthenticated public demo cannot switch to live mode"

runtime="$(docker exec "$NAME" sh -c 'id -u; tr "\0" " " </proc/1/cmdline; echo; grep CapEff /proc/1/status; touch /app/dist/x 2>/dev/null && echo dist-writable; touch /app/data/probe && echo data-writable')"
grep -qx '1000' <<<"$runtime" || fail "not running as uid 1000: $runtime"
grep -q '^/sbin/tini' <<<"$runtime" || fail "PID 1 is not tini: $runtime"
grep -q 'CapEff:[[:space:]]*0000000000000000' <<<"$runtime" || fail "non-empty effective capabilities: $runtime"
if grep -q 'dist-writable' <<<"$runtime"; then fail "application code is writable at runtime"; fi
grep -q 'data-writable' <<<"$runtime" || fail "/app/data is not writable"
echo "ok   non-root, tini PID 1, no capabilities, code read-only, data writable"

docker stop -t 10 "$NAME" >/dev/null
code="$(docker inspect -f '{{.State.ExitCode}}' "$NAME")"
[ "$code" = "0" ] || fail "unclean shutdown (exit ${code})"
logs="$(docker logs "$NAME" 2>&1)"
grep -q 'SIGTERM received' <<<"$logs" || fail "SIGTERM not handled by the app"
echo "ok   graceful SIGTERM shutdown"

check_healthcheck_bind() {
  local label="$1"
  local host_arg="${2-}"
  local hc_name="${NAME}-hc-${label}"
  local -a env_args=(-e DEMO_MODE=true -e HOMELAB_SECRETS=/app/data/secrets.json)
  if [ -n "$host_arg" ]; then
    env_args+=(-e "HOST=${host_arg}")
  fi
  HC_CONTAINERS+=("$hc_name")
  docker run -d --name "$hc_name" \
    --read-only --tmpfs /tmp \
    --cap-drop ALL --security-opt no-new-privileges:true \
    -v "$VOLUME":/app/data \
    "${env_args[@]}" \
    "$IMAGE" >/dev/null

  local hc_status=""
  for _ in $(seq 1 30); do
    hc_status="$(docker inspect -f '{{.State.Health.Status}}' "$hc_name")"
    [ "$hc_status" = "healthy" ] && break
    sleep 2
  done
  if [ "$hc_status" != "healthy" ]; then
    echo "FAIL: healthcheck for HOST=${host_arg:-<unset>} is '${hc_status}'" >&2
    docker inspect -f '{{json .State.Health.Log}}' "$hc_name" >&2 || true
    docker logs "$hc_name" 2>&1 | tail -20 >&2 || true
    exit 1
  fi
  local listen_line
  listen_line="$(docker logs "$hc_name" 2>&1 | grep 'listening on' | tail -1 || true)"
  echo "ok   healthcheck healthy (HOST=${host_arg:-<unset>}): ${listen_line}"
  docker rm -f "$hc_name" >/dev/null 2>&1 || true
}

check_healthcheck_bind "unset" ""
check_healthcheck_bind "ipv4" "127.0.0.1"
check_healthcheck_bind "ipv6" "::1"

echo "container smoke test passed for ${IMAGE}"
