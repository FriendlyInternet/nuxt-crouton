#!/usr/bin/env bash
# Preflight: assert pi registers the claude-bridge provider (#2275), retrying when pi reports a
# failed extension install — a short npm outage, e.g. a just-published tarball that 404s (#5529).
# pi exits 0 even when an install fails, so only its output text tells a transient install failure
# ("failed to install") apart from a real version mismatch (no claude-bridge, no failed install),
# which still fails at once. Only the claude-bridge line decides success.
# Waits (seconds, space-separated) come from SETUP_PI_RETRY_WAITS; attempts = waits + 1.
set -uo pipefail

read -r -a WAITS <<< "${SETUP_PI_RETRY_WAITS:-30 60 120}"
ATTEMPTS=$(( ${#WAITS[@]} + 1 ))

for (( attempt = 1; attempt <= ATTEMPTS; attempt++ )); do
  # why: the verdict comes from the output text below, never pi's exit code (pi exits 0 even on a failed install)
  MODELS="$(pi --approve --list-models 2>&1 || true)"
  if grep -q '^claude-bridge ' <<< "$MODELS"; then
    if (( attempt > 1 )); then
      echo "::notice::pi extensions installed on attempt $attempt"
    fi
    echo "preflight: claude-bridge provider registered ($(grep -c '^claude-bridge ' <<< "$MODELS") models)"
    exit 0
  fi
  if grep -q 'failed to install' <<< "$MODELS" && (( attempt < ATTEMPTS )); then
    WAIT="${WAITS[$(( attempt - 1 ))]}"
    echo "pi extension install failed on attempt $attempt — retrying in ${WAIT}s"
    sleep "$WAIT"
    continue
  fi
  break
done

echo "$MODELS" | tail -n 30
echo "::error::pi does not list a claude-bridge provider — the extensions in .pi/settings.json did not load (pi/pi-claude-bridge version pair incompatible, or the install failed). Nothing on the subscription can run."
exit 1
