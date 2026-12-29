#!/bin/bash
# The Dynamic Orb's proof pictures (tests/orbit-frames.swift): key frames of the real layer tree (Sources/OrbitScene.swift, and
# the History list of Sources/OrbitHistoryView.swift) moved
# by the real engine (Sources/OrbitEngine.swift) over a made up desktop, drawn into PNG files with CALayer.render(in:), and a
# pixel comparison of neighbouring frames (nothing changes outside the moving area). No window opens, nothing is put on screen,
# no sound plays, Master is never started. Pictures go to the folder given (default: a temporary one).
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${1:-$(mktemp -d)/orbit-frames}"
OUT="$(mktemp -d)"
cp "$HERE/tests/orbit-frames.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -O -target arm64-apple-macos13 "$HERE/Sources/OrbitCore.swift" "$HERE/Sources/OrbitEngine.swift" "$HERE/Sources/OrbitFree.swift" "$HERE/Sources/OrbitScene.swift" "$HERE/Sources/OrbitHistoryView.swift" "$HERE/Sources/OrbitMenuView.swift" "$OUT/main.swift" -o "$OUT/orbit-frames"
mkdir -p "$DEST"
"$OUT/orbit-frames" "$DEST"
rm -rf "$OUT"
