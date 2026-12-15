#!/bin/bash
# PS 1.90 Force Touch middle click, in process: the engine's own click logic tests (ported) plus the lifecycle,
# delivery and source checks (tests/middleclick-inproc-lifecycle.swift). Offline and deterministic: no event tap,
# no permission, no app is started or quit. Replaces tests/middleclick-heal-test.sh (the helper is gone).
#   bash tests/middleclick-inproc-test.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d "${TMPDIR:-/tmp}/ps-middleclick-inproc.XXXXXX")"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/middleclick-inproc-test.swift" "$OUT/main.swift"
# Protected.swift is PS's own (the golden rule list); the window cache uses it. MiddleClickTap.swift is compiled in so
# its setFront runs for real (Gate 2 round 3); the test makes no tap, posts nothing and reads no input.
swiftc -swift-version 5 -Onone -target arm64-apple-macos13 \
  "$HERE/Sources/MiddleClickCore.swift" "$HERE/Sources/MiddleClickMachine.swift" "$HERE/Sources/MiddleClickRecovery.swift" \
  "$HERE/Sources/MiddleClickPanelHost.swift" "$HERE/Sources/MiddleClickController.swift" "$HERE/Sources/MiddleClickWindows.swift" \
  "$HERE/Sources/MiddleClickLog.swift" "$HERE/Sources/Protected.swift" "$HERE/Sources/MiddleClickTap.swift" \
  "$HERE/tests/middleclick-inproc-lifecycle.swift" "$OUT/main.swift" -o "$OUT/test"
PS_SELFTEST=1 PS_MAC_DIR="$HERE" "$OUT/test"
