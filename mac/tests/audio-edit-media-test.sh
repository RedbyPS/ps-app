#!/bin/bash
# The audio editor's media path on synthetic takes (Sources/AudioEditEngine.swift, Master 1.90). Writes a few small M4A files to a
# temporary folder, edits and saves them, renders playback offline (no sound device), then removes the folder. No recording, no sound.
# AE_LONG_SECS sets the long take's length (default 600).
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'chmod -R u+w "$OUT" 2>/dev/null; rm -rf "$OUT"' EXIT
mkdir -p "$OUT/files"
cp "$HERE/tests/audio-edit-media-test.swift" "$OUT/main.swift"
swiftc -O -target arm64-apple-macos13 "$HERE/Sources/AudioEditCore.swift" "$HERE/Sources/AudioEditEngine.swift" "$OUT/main.swift" -o "$OUT/audio-edit-media-test"
"$OUT/audio-edit-media-test" "$OUT/files"
