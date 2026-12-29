#!/bin/bash
# Frame proofs for the Dynamic Orb's island side (tests/orbit-island-frames.swift), drawn OFFSCREEN only: no window is made,
# nothing goes on a screen, no sound is played, Master is never started. Usage: bash tests/orbit-island-frames.sh <out folder> [notch|pill]
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/orbit-island-frames.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -O -target arm64-apple-macos13 "$HERE/Sources/OrbitIslandCore.swift" "$HERE/Sources/OrbitIslandView.swift" "$OUT/main.swift" -o "$OUT/orbit-island-frames"
"$OUT/orbit-island-frames" "${1:-$OUT/frames}" "${2:-}"
