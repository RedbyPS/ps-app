#!/bin/bash
# Frame proofs for the Master 1.89 restart notice (tests/restart-notice-frames.swift), drawn OFFSCREEN only: no window is made,
# nothing goes on a screen, no sound is played, Master is never started, no helper is asked.
# Usage: bash tests/restart-notice-frames.sh <out folder> [notch|pill]
# The card's own views compile as they are (Sources/RestartNoticeView.swift). The check-in stage's drawing (its model, surface
# and morph) and the island's shape live in files that need the whole app, so those few types are lifted out of the sources
# word for word (a type that is renamed or reshaped makes this stop, loudly).
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
lift() {   # lift <file> <first line of the type>: that type, up to its closing brace at the margin
  local got
  got="$(awk -v start="$2" 'index($0, start) == 1 { on = 1 } on { print } on && /^}/ { exit }' "$HERE/$1")"
  [ -n "$got" ] || { echo "FAIL - could not find \"$2\" in $1"; exit 1; }
  printf '%s\n\n' "$got" >> "$OUT/lifted.swift"
}
printf 'import SwiftUI\n\n' > "$OUT/lifted.swift"
lift Sources/Island.swift "struct IslandShape: Shape {"
lift Sources/IslandCheckIn.swift "final class CheckInStage: ObservableObject {"
lift Sources/IslandCheckIn.swift "struct CheckInSurface: View {"
lift Sources/IslandCheckIn.swift "struct MorphLayer: View, Animatable {"
lift Sources/IslandCheckIn.swift "struct CheckInStageView: View {"
cp "$HERE/tests/restart-notice-frames.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -O -target arm64-apple-macos13 "$HERE/Sources/RestartNoticeCore.swift" "$HERE/Sources/IslandCheckInCore.swift" "$HERE/Sources/RestartNoticeView.swift" \
  "$OUT/lifted.swift" "$OUT/main.swift" -o "$OUT/restart-notice-frames"
"$OUT/restart-notice-frames" "${1:-$OUT/frames}" "${2:-}"
