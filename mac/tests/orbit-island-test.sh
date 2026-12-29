#!/bin/bash
# Unit tests for the Dynamic Orb's island side (Sources/OrbitIslandCore.swift): the prototype's springs, where the orb docks, the
# bubble beside the island, the orb going in, the ways out, the settings bloom, the colours, the layouts and the sounds.
# Pure values only: no window opens, no sound plays, Master is never started.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/orbit-island-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/OrbitIslandCore.swift" "$OUT/main.swift" -o "$OUT/orbit-island-test"
"$OUT/orbit-island-test"
# Q7 (1.88 orbfix), read from the source: while the panel is out the stage takes every click on its screen, and a press
# on the dim outside the panel is used up (the local monitor returns nil for it) after it closed the panel
S="$HERE/Sources/OrbitIsland.swift"
grep -q 'if Core.K.swallowOutside { if w.ignoresMouseEvents { w.ignoresMouseEvents = false }; return }' "$S" || { echo "q7-stage-takes-clicks=FAIL"; exit 1; }
grep -q 'return eat ? nil : e' "$S" && grep -q 'guard Core.K.swallowOutside, let w = stageWin, e.window === w else { return false }' "$S" || { echo "q7-outside-click-used-up=FAIL"; exit 1; }
grep -q 'w.ignoresMouseEvents = true' "$S" || { echo "q7-close-lets-go=FAIL"; exit 1; }
echo "q7-source=ok"
