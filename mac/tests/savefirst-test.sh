#!/bin/bash
# Unit tests for saving the pages before Master quits or reloads (Sources/SaveFirstCore.swift, Master 1.74; 1.93 Grace: the
# answer decides). Pure values, plus read only checks of the wiring in main.swift, Updater.swift and SaveFirstAlert.swift.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
cp "$HERE/tests/savefirst-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/SaveFirstCore.swift" "$OUT/main.swift" -o "$OUT/savefirst-test"
PS_MAC_DIR="$HERE" "$OUT/savefirst-test"
rm -rf "$OUT"
