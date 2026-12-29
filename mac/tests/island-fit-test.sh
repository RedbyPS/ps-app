#!/bin/bash
# Unit tests for how tall the open Dynamic Island is (Master 1.88 islandfit, Sources/IslandFitCore.swift): sized to what it
# shows up to the room on the screen, then closed up, then scrolling with a soft fade. Pure values and the sources read
# as text: no window opens, Master is never started, safe while someone uses the Mac.
# PLACE=/path/to/IslandPlace.swift runs it against another window size (the 1.87 tree's fails the window checks).
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
cp "$HERE/tests/island-fit-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/IslandFitCore.swift" "${PLACE:-$HERE/Sources/IslandPlace.swift}" "$OUT/main.swift" -o "$OUT/island-fit-test"
"$OUT/island-fit-test" "$HERE"
rm -rf "$OUT"
