#!/bin/bash
# Unit tests for Travel mode's rules (Sources/TravelCore.swift, Master 1.80) and, with the restart helper's own engine
# (Helper/RebootCore.swift, compiled as shipped), what the helper does with the settings Travel mode gives it.
# No radio is read or switched, no helper is asked, nothing restarts, no window opens.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
cp "$HERE/tests/travel-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/TravelCore.swift" "$HERE/Helper/RebootCore.swift" "$OUT/main.swift" -o "$OUT/travel-test"
PS_MAC_DIR="$HERE" "$OUT/travel-test"
rm -rf "$OUT"
