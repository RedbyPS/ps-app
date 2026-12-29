#!/bin/bash
# Unit tests for the order a web build is copied in (Sources/UpdateCore.swift UpdateFiles.installWeb, Master 1.88 review finding 4):
# a copy cut short never leaves the new version note over the old pages. Offline, a temp folder only, no app launched.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/web-install-order-test.swift" "$OUT/main.swift"
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/UpdateCore.swift" "$HERE/Sources/UpdateLatest.swift" "$HERE/Sources/UpdateUndo.swift" "$HERE/Sources/AppName.swift" "$HERE/Sources/Protected.swift" "$OUT/main.swift" -o "$OUT/web-install-order-test"
PS_MAC_DIR="$HERE" "$OUT/web-install-order-test"
