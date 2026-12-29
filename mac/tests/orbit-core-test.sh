#!/bin/bash
# Unit tests for the Dynamic Orb's rules and motion (Sources/OrbitCore.swift, Sources/OrbitEngine.swift): the choices and what an
# update keeps, the spring, the six layouts on made up screens (never over the notch, the island, the menu bar, the Dock or an
# edge), the throw, the 1 second hold, the first appearance, tucking into the island and coming out, History's list, the sounds
# and the words. Pure values only: no window opens, no sound plays, Master is never started.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
cp "$HERE/tests/orbit-core-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/OrbitCore.swift" "$HERE/Sources/OrbitEngine.swift" "$HERE/Sources/OrbitFree.swift" "$OUT/main.swift" -o "$OUT/orbit-core-test"
"$OUT/orbit-core-test" "$HERE"
rm -rf "$OUT"
