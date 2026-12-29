#!/bin/bash
# Unit tests for Master 1.88's bedtime card session (Sources/BedSessionCore.swift, review finding 3): a vault lock or another owner
# takes the card away, and the shown receipt names its session. Pure values and a source read: no window, Master never started.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/bed-session-test.swift" "$OUT/main.swift"
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/BedSessionCore.swift" "$OUT/main.swift" -o "$OUT/bed-session-test"
"$OUT/bed-session-test" "$HERE"
