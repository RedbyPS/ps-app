#!/bin/bash
# Unit tests for Connect Claude or Codex on the island (Sources/AssistLinkCore.swift, Master 1.87): the steps, the key's guess and
# mask, the separate receipts, the rules for opening and the keyboard, the shapes, the motion and the frame checks.
# Fictional keys only: no Keychain, no program, no network, no window, no sound.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/assist-link-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/AssistCore.swift" "$HERE/Sources/AssistProvidersCore.swift" "$HERE/Sources/AssistLinkCore.swift" "$OUT/main.swift" -o "$OUT/assist-link-test"
"$OUT/assist-link-test"
