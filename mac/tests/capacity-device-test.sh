#!/bin/bash
# Master capacity warnings, device disk (Sources/CapacityDeviceCore.swift) and its wiring in main.swift. Pure values, the
# reader with a fake clock and a fake read, and a read only source check: nothing is built into an app, run or sent.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/capacity-device-test.swift" "$OUT/main.swift"
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/CapacityDeviceCore.swift" "$OUT/main.swift" -o "$OUT/test"
PS_MAC_DIR="$HERE" "$OUT/test"
