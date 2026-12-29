#!/bin/bash
# Unit tests for Master 1.90: Priority 1 alarms due at the same moment share one Mac card with one typed yes (Sources/RemMath.swift
# groupable, groupKey, arrange, groupAcks, reconcile), plus source reads of the wiring in Sources/Reminders.swift.
# Pure values and fictional fixtures: no window, no sound, Master never started, nothing of the developer's read or written.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/reminders-group-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/RemMath.swift" "$OUT/main.swift" -o "$OUT/reminders-group-test"
"$OUT/reminders-group-test" "$HERE"
