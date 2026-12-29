#!/bin/bash
# Unit tests for the island that stays still while a card hangs from it (2.00, Sources/IslandHoldCore.swift), and source checks on where it
# is used. Pure values and text only: no window opens, no sound plays, the app is never started.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/island-hold-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/IslandHoldCore.swift" "$OUT/main.swift" -o "$OUT/island-hold-test"
"$OUT/island-hold-test" "$HERE"
