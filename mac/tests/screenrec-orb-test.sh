#!/bin/bash
# Unit tests for the recording orb and its panel (Sources/ScreenRecOrbCore.swift, Master 1.90). Pure values, a strict fake recorder, fake
# capture and permissions: nothing records, no permission is asked, no window opens, no sound plays.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
cp "$HERE/tests/screenrec-orb-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/ScreenRecCore.swift" "$HERE/Sources/Protected.swift" "$HERE/Sources/ScreenRecIslandCore.swift" "$HERE/Sources/IslandQueueCore.swift" "$HERE/Sources/ScreenRecOrbCore.swift" "$OUT/main.swift" -o "$OUT/screenrec-orb-test"
"$OUT/screenrec-orb-test"
rm -rf "$OUT"

# ---------- Gate 2 round 3 finding 7: the orb panel has no key monitor; Esc comes through the existing keyboard tap ----------
S="$HERE/Sources"; W=0; F=0
check() { W=$((W+1)); if eval "$2"; then echo "ok - wiring: $1"; else echo "FAIL - wiring: $1"; F=$((F+1)); fi; }
panel_cls() { awk '/^final class SROrbPanel \{/,/^}$/' "$S/ScreenRecIsland.swift"; }
check "the recorder and editor files have no global key monitor (no addGlobalMonitorForEvents with a key event type)" \
  '! cat "$S"/ScreenRec*.swift "$S"/AudioEdit*.swift | tr "\n" " " | grep -oE "addGlobalMonitorForEvents\(matching: [^)]*\)" | grep -qiE "key|flagsChanged"'
check "the orb panel's monitors are mouse only and it reads no key at all" \
  '[ -n "$(panel_cls)" ] && [ "$(panel_cls | grep -c "addGlobalMonitorForEvents(matching: \[.leftMouseDown, .rightMouseDown\]")" = 1 ] && [ "$(panel_cls | grep -c "addLocalMonitorForEvents(matching: \[.leftMouseDown, .rightMouseDown\]")" = 1 ] && ! panel_cls | grep -qE "keyDown|keyCode|charactersIgnoring|NSEvent\.EventTypeMask\.key"'
check "Esc closes it through the keyboard tap (main.swift, off while 1Password or Signal is in front), without taking the Esc" \
  'grep -q "if state == .idle && type == .keyDown && SROrbPanel.upNow && e.getIntegerValueField(.keyboardEventKeycode) == 53 { SROrbPanel.escFromTap() }" "$S/main.swift" && grep -q "static func escFromTap() { DispatchQueue.main.async { ScreenRecIsland.shared.panel.close(.esc) } }" "$S/ScreenRecIsland.swift" && panel_cls | grep -q "SROrbPanel.markUp(true)" && panel_cls | grep -q "SROrbPanel.markUp(false)"'
echo "$((W-F)) of $W wiring checks pass"
[ "$F" = 0 ]
