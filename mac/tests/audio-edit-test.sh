#!/bin/bash
# Unit tests for the audio editor's rules (Sources/AudioEditCore.swift, Master 1.90). Pure values: no media, no window, no sound.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
cp "$HERE/tests/audio-edit-test.swift" "$OUT/main.swift"
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/AudioEditCore.swift" "$OUT/main.swift" -o "$OUT/audio-edit-test"
"$OUT/audio-edit-test"
rm -rf "$OUT"
