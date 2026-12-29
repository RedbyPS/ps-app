#!/bin/bash
# Unit tests for one Claude completion, one presentation (Sources/DoneOnceCore.swift, Master 1.90): pure values only, no window
# opens, nothing on screen, no sound. Safe while someone uses the Mac.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
cp "$HERE/tests/done-once-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/DoneOnceCore.swift" "$OUT/main.swift" -o "$OUT/done-once-test"
"$OUT/done-once-test"
rm -rf "$OUT"
# The wiring: the island tells Toast what it did with a chat event, and Toast checks the mark before drawing a done card.
T="$HERE/Sources/Toast.swift"; I="$HERE/Sources/Island.swift"
grep -q 'if tone == "done" {' "$T" && grep -q 'if expired\[occ\] != nil { return }' "$T" && grep -q 'case .drop: markDone(occ); return' "$T" || { echo "toast-wiring=FAIL"; exit 1; }
grep -q 'Toast.shared.islandEvent(\$0.id)' "$I" && [ "$(grep -c 'Toast.shared.islandOpened(' "$I")" = "2" ] && [ "$(grep -c 'Toast.shared.islandGlowed(e.id)' "$I")" = "2" ] || { echo "island-wiring=FAIL"; exit 1; }
echo "wiring=ok"
