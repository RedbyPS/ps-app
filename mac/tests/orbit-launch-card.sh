#!/bin/bash
# The Unable to launch card (the developer's addition, 1.88 orbfix), drawn offline: the card's face (Sources/OrbitLaunchCardView.swift)
# for each reason, with made up local facts, into PNG files with SwiftUI's ImageRenderer. No window opens, nothing is put on
# screen, no sound plays, Master is never started, no file but the pictures is written. The morph out of the island and the
# bounce back are the 1.87 check-in stage's (IslandCheckIn.swift), unchanged.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${1:-$(mktemp -d)/orbit-launch-card}"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/orbit-launch-card.swift" "$OUT/main.swift"
swiftc -Onone -target arm64-apple-macos14 "$HERE/Sources/AiDoneCore.swift" "$HERE/Sources/OrbitFeedCore.swift" "$HERE/Sources/OrbitLaunchCardView.swift" "$OUT/main.swift" -o "$OUT/card"
mkdir -p "$DEST"
"$OUT/card" "$DEST"
