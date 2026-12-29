#!/bin/bash
# Unit tests for the choice between the two Mac designs (2.00, Sources/MacDesignCore.swift). Pure values, settings kept in
# memory: no window opens, no sound plays, Master is never started.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/mac-design-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/MacDesignCore.swift" "$OUT/main.swift" -o "$OUT/mac-design-test"
"$OUT/mac-design-test" "$HERE"
