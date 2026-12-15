#!/bin/bash
# The End day card on every desktop and screen (PS 1.90): Sources/DayCardSpaceCore.swift with the island's watchdog
# (Sources/IslandRejoinCore.swift), and source checks on how DayCardWindow (Sources/DayCountdown.swift) is wired.
# Pure values and text only: no window opens, nothing is launched, no sound plays, no PS_SELFTEST. Safe while someone uses the Mac.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/dayspace-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/DayCountdownCore.swift" "$HERE/Sources/IslandRejoinCore.swift" \
  "$HERE/Sources/DayCardSpaceCore.swift" "$OUT/main.swift" -o "$OUT/dayspace-test"
"$OUT/dayspace-test"

SRC="$HERE/Sources/DayCountdown.swift"
fails=0
check() { if eval "$2"; then :; else echo "FAIL source: $1"; fails=$((fails + 1)); fi; }
# One method of DayCardWindow, from its func line to its closing "  }".
body() { awk -v n="$2" '$0 ~ "func "n"\\(" {on=1} on {print} on && /^  }$/ {exit}' "$1"; }
resend() { awk '/if m.open, c.same\(m.card\) \{/ {on=1} on {print} on && /^    }$/ {exit}' "$1"; }

# The watchdog never answers, snoozes, closes, reopens or changes the card.
for f in followSpace followSpaceSoon joinAllSpaces rebuildPanel placeAgain watch; do
  b="$(body "$SRC" "$f")"
  check "$f exists" '[ -n "$b" ]'
  check "$f never answers or closes the card" '! grep -Eq "answer\(|(^|[^.A-Za-z])close\(\)|onAction|want =|answered|closeResponse|m\.card =|m\.open =|standInShown|tryShow|fromPage" <<<"$b"'
  check "$f never activates PS or takes focus" '! grep -Eq "activate|makeKey|becomeKey|setActivationPolicy|ignoresMouseEvents = true" <<<"$b"'
done
check "rebuild never in a test copy and only for an open card" 'grep -q "guard let old = win, !test, m.open, closing == nil" <<<"$(body "$SRC" rebuildPanel)"'
check "rebuild keeps the level and the frame" 'grep -q "p.level = old.level" <<<"$(body "$SRC" rebuildPanel)" && grep -q "p.setFrame(old.frame" <<<"$(body "$SRC" rebuildPanel)"'
check "put back only for an open card" 'grep -q "guard m.open, closing == nil, IslandPlace.rejoin" <<<"$(body "$SRC" joinAllSpaces)"'
check "watchdog is the island core with Sentry, Sleep mode and lock" 'grep -q "rejoin.step(DayCardSpaceCore.input" <<<"$(body "$SRC" followSpace)" && grep -q "DayCore.held(sentry: Sentry.shared.engaged, sleepScreen: SleepScreen.shared.isUp)" <<<"$(body "$SRC" followSpace)" && grep -q "MacState.locked()" <<<"$(body "$SRC" followSpace)"'
check "watched: desktop, screens, wake, unlock" 'w="$(body "$SRC" watch)"; grep -q activeSpaceDidChangeNotification <<<"$w" && grep -q didChangeScreenParametersNotification <<<"$w" && grep -q screensDidWakeNotification <<<"$w" && grep -q com.apple.screenIsUnlocked <<<"$w"'
check "show orders in, then the watchdog looks" 'b="$(body "$SRC" show)"; grep -q "rejoin.shown(now:" <<<"$b" && grep -q "followSpace(\"shown\")" <<<"$b" && grep -q "watch()" <<<"$b"'
check "follow looks when the island steps in or out of the Dock" 'grep -q "seenPresence != Island.shared.presence" <<<"$(body "$SRC" follow)"'

# The same card resent each minute: nothing reordered, nothing reset, no watchdog.
r="$(resend "$SRC")"
check "resend block found" '[ -n "$r" ]'
check "resend never reorders or looks again" '! grep -Eq "orderFront|orderOut|followSpace|joinAllSpaces|rebuildPanel|rejoin\.|placeAgain|show\(" <<<"$r"'

# The panel: non activating, every desktop, the island's level, takes clicks.
p="$(body "$SRC" makePanel)"
check "panel non activating, every desktop, above the menu bar" 'grep -q nonactivatingPanel <<<"$p" && grep -q "collectionBehavior = IslandPlace.spaces" <<<"$p" && grep -q "mainMenu.rawValue + 2" <<<"$p"'
check "panel takes clicks" '! grep -q ignoresMouseEvents <<<"$p"'
check "levels: only the island level" '[ "$(grep -c "\.level = " "$SRC")" = 3 ]'
check "nothing here activates PS" '! grep -Eq "NSApp\.activate|makeKeyAndOrderFront|setActivationPolicy|NSApp\.windows" "$SRC"'

# What the card does on a click, Esc, a held card and a close is byte for byte as before (PS 1.89, c82aa29).
if git -C "$HERE" cat-file -e c82aa29:Sources/DayCountdown.swift 2>/dev/null; then
  git -C "$HERE" show c82aa29:Sources/DayCountdown.swift > "$OUT/base.swift"
  for f in fromPage tryShow answer clearCloseResponse close startEsc stopEsc; do
    check "$f unchanged since c82aa29" '[ "$(body "$OUT/base.swift" "$f")" = "$(body "$SRC" "$f")" ] && [ -n "$(body "$SRC" "$f")" ]'
  done
  check "DayCardView unchanged since c82aa29" '[ "$(awk "/^struct DayCardView/{on=1} on{print} on&&/^}$/{exit}" "$OUT/base.swift")" = "$(awk "/^struct DayCardView/{on=1} on{print} on&&/^}$/{exit}" "$SRC")" ]'
  check "DayCountdownCore unchanged since c82aa29" 'git -C "$HERE" diff --quiet c82aa29 -- Sources/DayCountdownCore.swift'
else
  echo "note: c82aa29 not in this repository, the unchanged since checks were skipped"
fi

if [ "$fails" -gt 0 ]; then echo "dayspace source: $fails failed"; exit 1; fi
echo "dayspace source: ok"
