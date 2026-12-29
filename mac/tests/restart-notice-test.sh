#!/bin/bash
# Unit tests for the Master 1.89 restart notice (Sources/RestartNoticeCore.swift): the decision table (the timer's own restart
# against a manual restart, an update, a crash, a power loss, a remote Restart, Shut down, Sentry mode, Watch only, Travel
# mode, an older boot, already shown, the first run, clock changes), the words, the timer's limits and the read back.
# The restart helper's own engine (Helper/RebootCore.swift) and Travel mode's rules are compiled as shipped and driven on a
# fictional clock. No helper is asked, nothing restarts, no window opens, no sound plays, Master is never started.
# It also checks that the helper itself is byte for byte what 1.88 shipped (no new verb, no new approval).
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/restart-notice-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/RestartNoticeCore.swift" "$HERE/Sources/IslandCheckInCore.swift" "$HERE/Sources/TravelCore.swift" \
  "$HERE/Helper/RebootCore.swift" "$OUT/main.swift" -o "$OUT/restart-notice-test"
PS_MAC_DIR="$HERE" "$OUT/restart-notice-test"
# The helper and its pinned copy are untouched since the 1.88 base (a18ed07), when that commit is known here.
BASE="${RESTART_NOTE_BASE:-a18ed07}"
if git -C "$HERE" cat-file -e "$BASE^{commit}" 2>/dev/null; then
  if git -C "$HERE" diff --quiet "$BASE" -- Helper tools/helper-pin.sh && [ -z "$(git -C "$HERE" status --porcelain -- Helper)" ]; then
    echo "ok - the restart helper (Helper/) is unchanged since $BASE: no new verb, no new approval"
  else
    echo "FAIL - Helper/ differs from $BASE"; exit 1
  fi
fi
