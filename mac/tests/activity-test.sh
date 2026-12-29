#!/bin/bash
# Unit tests for the Activity monitor's pure rules (Sources/ActivityCore.swift, Master 1.65). Pure values only: no process is read,
# nothing is ended, no window opens.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/activity-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/Protected.swift" "$HERE/Sources/ActivityCore.swift" "$OUT/main.swift" -o "$OUT/activity-test"
"$OUT/activity-test"
# The bridge and Screen Time hook must both use the bundle's runtime gate.
grep -Fq 'static let runtimeEnabled = Features.runtimeAllowed("activity-monitor")' "$HERE/Sources/ActivityMonitor.swift"
grep -A1 -F 'func handle(_ msg:' "$HERE/Sources/ActivityMonitor.swift" | grep -Fq 'guard Self.runtimeEnabled else { return }'
grep -Fq 'case "activity" where fromOverlay && ActivityMonitor.runtimeEnabled:' "$HERE/Sources/main.swift"
grep -Fq 'if ActivityMonitor.runtimeEnabled, self?.enabled == true { ActivityMonitor.shared.historyTick() }' "$HERE/Sources/ScreenTime.swift"
echo 'activity monitor runtime gates: ok'
