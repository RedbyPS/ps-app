#!/bin/bash
# Unit tests for the one tick sound (Master 1.87, Sources/TickSoundCore.swift): the page's choice, Off and muted, 1Password or Signal in
# front, one tick heard once, an untick starting over. Pure values only: no window opens, no sound plays, Master is never started.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
cp "$HERE/tests/tick-sound-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/TickSoundCore.swift" "$OUT/main.swift" -o "$OUT/tick-sound-test"
"$OUT/tick-sound-test" "$HERE"
rm -rf "$OUT"
