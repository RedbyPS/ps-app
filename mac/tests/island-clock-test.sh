#!/bin/bash
# Unit tests for the island's timer and stopwatch (Master 1.80, Sources/IslandClockCore.swift): the page's part, the 20 designs, the
# numbers they draw, the menu's changes, the spot off the island. Pure values only: no window opens, no sound plays, Master is never started.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
cp "$HERE/tests/island-clock-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/IslandClockCore.swift" "$OUT/main.swift" -o "$OUT/island-clock-test"
"$OUT/island-clock-test" "$HERE"
rm -rf "$OUT"
