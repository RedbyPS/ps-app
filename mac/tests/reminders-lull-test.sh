#!/bin/bash
# Unit tests for Master 1.90: the Annoying reminders wait while a Lullaby sleep keeps Master alerts quiet, and come up when it ends
# (Sources/RemMath.swift wants and chkQuiet), plus source reads of the real wiring (Reminders.check, DND, LullSystem, main.swift).
# Pure values and fictional fixtures: no window, no sound, Master never started, nothing of the developer's read or written.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/reminders-lull-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/RemMath.swift" "$OUT/main.swift" -o "$OUT/reminders-lull-test"
"$OUT/reminders-lull-test" "$HERE"
