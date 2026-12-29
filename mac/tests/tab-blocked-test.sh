#!/bin/bash
# Unit tests for the Tab blocked card's rules and words (Sources/TabBlockedCore.swift, Master 1.70), the front holder rule
# (Sources/SecureInputCore.swift) and SafePeek's new .secureFront case (Sources/SafePeekCore.swift).
# Master 1.71: and those cases per BUILD (Sources/Profile.swift, Sources/BuildRules.swift): G Squad on, the developer's own build off.
# No window opens, no hotkey is registered, no key is read or sent. Safe while someone uses the Mac.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/tab-blocked-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/TabBlockedCore.swift" "$HERE/Sources/SecureInputCore.swift" \
  "$HERE/Sources/Protected.swift" "$HERE/Sources/SafePeekCore.swift" "$HERE/Sources/BuildRules.swift" \
  "$HERE/Sources/Profile.swift" "$OUT/main.swift" -o "$OUT/tab-blocked-test"
cd "$HERE" && "$OUT/tab-blocked-test"
# Offline checks for the AppKit wiring. The approved show and the card leave foreground keyboard focus alone.
grep -Fq 'self.held(app, takeKeyboard: false)' "$HERE/Sources/SafePeek.swift"
grep -Fq 'if takeKeyboard { focusOverlay() }' "$HERE/Sources/main.swift"
grep -Fq 'override var canBecomeKey: Bool { !Protected.front && !yieldingToSpotlight }' "$HERE/Sources/main.swift"
grep -Fq 'override var canBecomeKey: Bool { false }' "$HERE/Sources/TabBlocked.swift"
grep -Fq 'styleMask: [.borderless, .nonactivatingPanel]' "$HERE/Sources/TabBlocked.swift"
grep -Fq 'guard b, !Protected.front, !SecureInputWatch.isOn() else' "$HERE/Sources/TabBlocked.swift"
echo 'foreground keyboard focus and Secure Input wiring: ok'
