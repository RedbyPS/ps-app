#!/bin/bash
# Unit tests for the island's grey bar (Master 1.80, Sources/IslandGhostBarCore.swift): when it shows, its menus, the mode
# Turn on goes back to, and where it sits (kept across a restart). Pure values only: no window opens, no sound plays, Master
# is never started. The restart check uses a throwaway defaults domain, never Master's own.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
cp "$HERE/tests/island-ghostbar-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/IslandGhostBarCore.swift" "$OUT/main.swift" -o "$OUT/island-ghostbar-test"
"$OUT/island-ghostbar-test" "$HERE"
rm -rf "$OUT"
