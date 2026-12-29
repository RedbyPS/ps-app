#!/bin/bash
# Two chats never sit on each other (the developer, 1.89 overlap): the orb in the bottom right corner with 2 to 6 chats in every layout,
# a kept arrangement brought back into that corner, and a cluster made by hand. Pure values only: no window opens, no sound
# plays, Master is never started.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
cp "$HERE/tests/orbit-overlap-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/OrbitCore.swift" "$HERE/Sources/OrbitEngine.swift" "$HERE/Sources/OrbitFree.swift" "$OUT/main.swift" -o "$OUT/orbit-overlap-test"
"$OUT/orbit-overlap-test"
rm -rf "$OUT"
