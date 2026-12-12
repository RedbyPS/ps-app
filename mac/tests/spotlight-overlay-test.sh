#!/bin/bash
# Uses only fixture preferences and visibility samples. No desktop or keyboard access.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/spotlight-overlay-test.swift" "$OUT/main.swift"
sed -n '/^struct RSHold {/,/^}/p' "$HERE/Sources/RemoteScreenCore.swift" > "$OUT/Hold.swift"
swiftc -target arm64-apple-macos13 "$HERE/Sources/SpotlightOverlay.swift" "$OUT/Hold.swift" "$OUT/main.swift" -o "$OUT/test"
"$OUT/test"
# Offline wiring checks: the tap routes held keys through HeldKeys in Spotlight, the watchdog and normal routing.
M="$HERE/Sources/main.swift"
grep -Fq 'typealias State = TabHoldState' "$M"
grep -Fq 'state = HeldKeys.yielded(state)' "$M"
grep -Fq 'state = HeldKeys.stalled(state)' "$M"
test "$(grep -Fc 'heldInput(e.type, e)' "$M")" = 1
grep -Fq 'return heldInput(type, e)' "$M"
grep -Fq 'var keys = HeldKeys(state: state, holdKey: chordKey)' "$M"
echo 'TabWatch held key wiring: ok'
