#!/bin/bash
# Gate 2 (Astra 14): the open island's list settles on a row boundary after a scroll (Sources/IslandFit.swift,
# IslandFitSettleView, on IslandFitCore.rest). A bare AppKit scroll view with no window, moved as a mouse wheel and a
# trackpad swipe move it: nothing is shown, Master is never started, no input is sent, silent. Takes the shared build lock
# only while it compiles.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
until mkdir /tmp/ps-build.lock 2>/dev/null; do echo "waiting for the build lock"; sleep 20; done
trap 'rmdir /tmp/ps-build.lock 2>/dev/null || true; rm -rf "$OUT"' EXIT
cp "$HERE/tests/island-fit-settle-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/IslandFitCore.swift" "$HERE/Sources/IslandFit.swift" "$OUT/main.swift" -o "$OUT/island-fit-settle-test"
rmdir /tmp/ps-build.lock; trap 'rm -rf "$OUT"' EXIT
"$OUT/island-fit-settle-test"
