#!/bin/bash
# Frame proofs for Master 1.90 Timeline widgets (tests/timeline-card-frames.swift): the Island reminder's card and the Keep on desktop
# card, drawn OFFSCREEN from Sources/TimelineReminderView.swift. No window is made, nothing goes on a screen, no sound is played,
# Master is never started. Usage: bash tests/timeline-card-frames.sh [out folder] (default: a temporary folder, deleted after).
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/timeline-card-frames.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -O -target arm64-apple-macos13 "$HERE/Sources/TimelineReminderCore.swift" "$HERE/Sources/IslandCheckInCore.swift" \
  "$HERE/Sources/IslandRejoinCore.swift" "$HERE/Sources/TimelineReminderView.swift" "$OUT/main.swift" -o "$OUT/timeline-card-frames"
"$OUT/timeline-card-frames" "${1:-$OUT/frames}"
