#!/bin/bash
# Unit tests for Master 1.90 Timeline widgets on the Mac (Sources/TimelineReminderCore.swift): the page's tlw:next and tlw:desk
# messages, the shown ledger (dedupe), the reminder state machine (shown versus queued, restart, edits, clock and time zone, sleep
# and wake, every gate, calm), the chime's intent, the card's layout and the desktop card's rules. Pure values only: no window
# opens, no sound plays, Master is never started.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/timeline-reminder-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/TimelineReminderCore.swift" "$HERE/Sources/IslandCheckInCore.swift" \
  "$HERE/Sources/IslandRejoinCore.swift" "$OUT/main.swift" -o "$OUT/timeline-reminder-test"
"$OUT/timeline-reminder-test" "$HERE"
