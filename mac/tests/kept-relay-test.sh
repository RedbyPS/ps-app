#!/bin/bash
# 1.93 Grace: the Kept versions relay (Sources/KeptRelayCore.swift) and its wiring in main.swift. Pure values and a
# read only source check: nothing is built into an app, run or sent.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/kept-relay-test.swift" "$OUT/main.swift"
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/KeptRelayCore.swift" "$OUT/main.swift" -o "$OUT/test"
PS_MAC_DIR="$HERE" "$OUT/test"
