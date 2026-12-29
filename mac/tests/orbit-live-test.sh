#!/bin/bash
# A live run of the Dynamic Orb's feed (Sources/OrbitFeed.swift) in a temp home: the real feed object and the real hook
# script, a made up Orca answer, and every outside effect recorded instead of done. No Master, no window, no app brought
# forward, no Apple event, no key read; the real ~/.claude, ~/.codex and ~/Library/PS are never touched.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/orbit-live-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/AiDoneCore.swift" "$HERE/Sources/OrbitFeedCore.swift" "$HERE/Sources/OrbitFeed.swift" \
  "$HERE/tests/orbit-live-stubs.swift" "$OUT/main.swift" -o "$OUT/orbit-live-test" 2> "$OUT/build.log" || { cat "$OUT/build.log"; exit 1; }
"$OUT/orbit-live-test" "$@"
