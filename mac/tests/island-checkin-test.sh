#!/bin/bash
# Unit tests for the Master 1.87 check-ins out of the island (Sources/IslandCheckInCore.swift): the morph's frames, the springs, how
# each card is dismissed, the bounce back sound's notes, the yes gate and the bedtime card from the page. Pure values only: no
# window opens, no sound plays, Master is never started.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
cp "$HERE/tests/island-checkin-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/IslandCheckInCore.swift" "$OUT/main.swift" -o "$OUT/island-checkin-test"
"$OUT/island-checkin-test" "$HERE"
rm -rf "$OUT"
