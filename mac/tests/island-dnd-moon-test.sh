#!/bin/bash
# Unit tests for Master 1.80's Do Not Disturb moon on the island (Sources/IslandDndMoonCore.swift): when the moon shows, which
# looks draw it, when the first time card may ask (and what holds it: 1Password or Signal in front, the lock, a self test
# copy), its answers, the sound rules, the float and the card's place. Pure values only: no window opens, no sound plays, Master
# is never started. Safe while someone uses the Mac.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
cp "$HERE/tests/island-dnd-moon-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/IslandDndMoonCore.swift" "$OUT/main.swift" -o "$OUT/island-dnd-moon-test"
"$OUT/island-dnd-moon-test" "$HERE"
rm -rf "$OUT"
