#!/bin/bash
# Unit tests for Master 1.87's rain, snow and lightning inside the island (Sources/IslandFxCore.swift) and the right click
# menu's minutes row (Sources/IslandMenu.swift). Pure numbers and one menu row in a window that is never shown.
# Takes the shared build lock (/tmp/ps-build.lock) for its one swiftc run.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
cp "$HERE/tests/island-fx-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
HELD=0
trap '[ "$HELD" = 1 ] && rmdir /tmp/ps-build.lock 2>/dev/null; rm -rf "$OUT"' EXIT
until mkdir /tmp/ps-build.lock 2>/dev/null; do sleep 20; done
HELD=1
swiftc -Onone -target arm64-apple-macos13 "${MENU_SRC:-$HERE/Sources/IslandMenu.swift}" "$HERE/Sources/IslandAwayCore.swift" "$HERE/Sources/IslandFxCore.swift" "$OUT/main.swift" -o "$OUT/island-fx-test"
rmdir /tmp/ps-build.lock; HELD=0
"$OUT/island-fx-test"
