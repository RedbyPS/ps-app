#!/bin/bash
# Unit tests for Master 1.88 Lullaby on the Mac island (Sources/LullIslandCore.swift): the page's rules copied from web
# src/core/lullaby.ts, the card from the page, the chooser's steps, the go message and the wake card. Pure values only: no
# window opens, no sound plays, Master is never started. When the web tree is beside this one (../web, or
# LULL_WEB=<web>) and has src/core/lullaby.ts, the page's own answers are made with node and compared case by case.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
WEB="${LULL_WEB:-$HERE/../web}"
if [ -f "$WEB/src/core/lullaby.ts" ] && command -v node >/dev/null; then
  node --experimental-strip-types --no-warnings "$HERE/tests/lull-island-page-numbers.mjs" "$WEB/src/core/lullaby.ts" > "$OUT/page.json"
  export LULL_PAGE="$OUT/page.json"
fi
export LULL_SRC="$HERE/Sources/LullIsland.swift"   # Gate 2 round 2 (Astra 5): the route check reads the real handler
cp "$HERE/tests/lull-island-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/LullIslandCore.swift" "$HERE/Sources/IslandCheckInCore.swift" "$HERE/Sources/BedSessionCore.swift" "$OUT/main.swift" -o "$OUT/lull-island-test"
"$OUT/lull-island-test"
