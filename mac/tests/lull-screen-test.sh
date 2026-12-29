#!/bin/bash
# Master 1.88 Gate 2 round 2 finding 7: an unattended Night light sleep gives the Mac's sound and its meeting reminders back
# at the wake time, while every other Master alert stays held until the wake time plus 4 hours. The real rules
# (Sources/LullCore.swift) and the real Do Not Disturb switches (Sources/DND.swift) with the Sleep screen's quiet gate
# (tests/sleepscreen-test.sh checks the gate itself). No audio, window, defaults or real setting is touched (PS_SELFTEST).
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/lull-screen-test.swift" "$OUT/main.swift"
printf 'import Foundation\nfunc masterLog(_ s: String) {}\n' > "$OUT/stubs.swift"
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/LullCore.swift" "$HERE/Sources/DND.swift" "$OUT/stubs.swift" "$OUT/main.swift" -o "$OUT/lull-screen-test"
HOME="$OUT" PS_SELFTEST=1 "$OUT/lull-screen-test"
