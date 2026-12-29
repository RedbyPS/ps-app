#!/bin/bash
# 1.93 Grace round 2: an app update's guarded steps and how a refusal puts things back (Sources/UpdateUndo.swift).
# Pure values plus file work in a temporary folder only: no app is built, installed, swapped or started.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d "${TMPDIR:-/tmp}/master-update-undo.XXXXXX")"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/update-undo-test.swift" "$OUT/main.swift"
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/UpdateUndo.swift" "$OUT/main.swift" -o "$OUT/test"
PS_TEST_DIR="$OUT/files" "$OUT/test"
