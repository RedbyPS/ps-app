#!/bin/bash
# Unit tests for the Dynamic Orb on a screen switch (Sources/OrbScreenCore.swift with the island's watchdog,
# Sources/IslandRejoinCore.swift, Master 1.90): a panel left ordered in but off the desktop in front is put back, then made a
# new window, never in a loop; a display change places it again. Pure values only, no window opens, no sound plays.
# Safe while someone uses the Mac.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/orb-rejoin-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/IslandRejoinCore.swift" "$HERE/Sources/OrbScreenCore.swift" "$OUT/main.swift" -o "$OUT/orb-rejoin-test"
"$OUT/orb-rejoin-test"
O="$HERE/Sources/Orbit.swift"
fail() { echo "$1=FAIL"; exit 1; }
# the wiring, read from the source (the app itself is never launched here)
grep -q 'private var rejoin = IslandRejoinCore(who: "Master orb")' "$O" || fail orbit-uses-shared-watchdog
grep -q 'activeSpaceDidChangeNotification.*placeChanged("desktop change")' "$O" || fail desktop-change-looks
grep -q 'didChangeScreenParametersNotification.*placeChanged("screens changed")' "$O" || fail screens-change-looks
grep -q 'if pickScreen(), ticker.running { ticker.stop() }' "$O" || fail display-link-restarts-on-new-display
grep -q 'OrbScreenCore.needsFrame(rect: rect, placed: stageRect, screen: screenFrame, placedOn: placedOn, visible: p.isVisible)' "$O" || fail frame-follows-screen
grep -q 'followAfterRelease("drag")' "$O" && grep -q 'followAfterRelease("drag out")' "$O" || fail release-looks-again
grep -q 'screen = NSScreen.screens.first { $0.safeAreaInsets.top > 0 } ?? NSScreen.main ?? NSScreen.screens.first' "$O" || fail screen-choice-unchanged
echo "orbit-wiring=ok"
