#!/bin/bash
# The End day card on every desktop and screen (Master 1.90): Sources/DayCardSpaceCore.swift with the island's watchdog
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
  check "$f never activates Master or takes focus" '! grep -Eq "activate|makeKey|becomeKey|setActivationPolicy|ignoresMouseEvents = true" <<<"$b"'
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
check "nothing here activates Master" '! grep -Eq "NSApp\.activate|makeKeyAndOrderFront|setActivationPolicy|NSApp\.windows" "$SRC"'

# What the card does on a click, Esc, a held card and a close is byte for byte as before (Master 1.89, c82aa29), apart from the
# Master 1.91 snooze length lines (each marked "Master 1.91" or naming DaySnooze, m.snooze, snoozeInput or the arrow keys), which
# strip191 takes out again. The 1.91 lines themselves are checked below.
strip191() {
  awk '/Master 1\.91: the snooze button that changes its length/ {skip=1} skip && /^  }$/ {skip=0; next} !skip' \
    | sed -E -e '/Master 1\.91|DaySnooze|m\.snooze|snoozeInput|DaySnoozeCore\.arrow/d' -e 's/, mins: Int\? = nil//' -e 's/, mins: mins\)/)/' \
             -e 's/if c\.pick != nil \{ snoozePicker\(\) \} else \{ (.*) \}$/\1/'
}
today() { perl -pe 's/\bPS\b/Master/g; s/\bpsLog\b/masterLog/g'; }   # old name: the compared 1.89 files say PS, so both sides are read with today's name
if git -C "$HERE" cat-file -e c82aa29:Sources/DayCountdown.swift 2>/dev/null; then
  git -C "$HERE" show c82aa29:Sources/DayCountdown.swift | today > "$OUT/base.swift"
  git -C "$HERE" show c82aa29:Sources/DayCountdownCore.swift | today > "$OUT/basecore.swift"
  # Master 1.91 review: the Esc watch (startEsc, stopEsc) is byte for byte as before, with no strip at all.
  for f in startEsc stopEsc; do
    check "$f byte for byte since c82aa29" '[ "$(body "$OUT/base.swift" "$f")" = "$(body "$SRC" "$f")" ] && [ -n "$(body "$SRC" "$f")" ]'
  done
  for f in fromPage tryShow answer clearCloseResponse close; do
    check "$f unchanged since c82aa29 (but for 1.91)" '[ "$(body "$OUT/base.swift" "$f")" = "$(body "$SRC" "$f" | strip191)" ] && [ -n "$(body "$SRC" "$f")" ]'
  done
  check "DayCardView unchanged since c82aa29 (but for 1.91)" '[ "$(awk "/^struct DayCardView/{on=1} on{print} on&&/^}$/{exit}" "$OUT/base.swift")" = "$(awk "/^struct DayCardView/{on=1} on{print} on&&/^}$/{exit}" "$SRC" | strip191)" ]'
  check "DayCountdownCore unchanged since c82aa29 (but for the 1.91 section and lines)" \
    '[ "$(cat "$OUT/basecore.swift")" = "$(awk "/^\/\/ ---------- Master 1\.91/{exit} {print}" "$HERE/Sources/DayCountdownCore.swift" | strip191 | sed -e "\$d")" ]'
else
  echo "note: c82aa29 not in this repository, the unchanged since checks were skipped"
fi

# Master 1.91: the snooze length. Scrolling and VoiceOver's adjust only change the length (never answer); Esc still answers "esc" (15).
# Keys (Master 1.91 review): the only key monitors in this file are the two in startEsc, each reads key code 53 (Esc) and nothing
# else, both return or drop the event unchanged, and no arrow key code (123 to 126) or keyCode test other than 53 appears.
check "1.91: the wheel only feeds the snooze input" 'grep -q "onScroll: { e in" "$SRC" && awk "/onScroll: \{ e in/{on=1} on{print} on&&/\}\)/{exit}" "$SRC" | grep -q "snooze(.scroll(" && ! awk "/onScroll: \{ e in/{on=1} on{print} on&&/\}\)/{exit}" "$SRC" | grep -q "answer("'
check "1.91: the snooze input answers only for a click or Esc" 'grep -q "if let mins = commit { answer(i == .esc ? \"esc\" : \"snooze\", mins: mins) }" <<<"$(body "$SRC" snoozeInput)"'
check "keys: exactly one local and one global monitor, both in startEsc" '[ "$(grep -c "addLocalMonitorForEvents" "$SRC")" = 1 ] && [ "$(grep -c "addGlobalMonitorForEvents" "$SRC")" = 1 ] && [ "$(body "$SRC" startEsc | grep -c "MonitorForEvents(matching: \[.keyDown\]")" = 2 ]'
check "keys: the only key code read is Esc (53)" '[ "$(grep -o "keyCode == [0-9]*" "$SRC" | sort -u)" = "keyCode == 53" ] && ! grep -Eq "keyCode (==|!=|<|>) *(12[3-6])|case 12[3-6]|DaySnoozeCore\.arrow|kVK_|keyCode\)" "$SRC" "$HERE/Sources/DayCountdownCore.swift"'
check "keys: the local monitor hands every event back unchanged" 'body "$SRC" startEsc | grep -q "return e   // never swallowed"'
check "keys: the snooze never takes focus" '! grep -Eq "makeFirstResponder|canBecomeKey|becomeKey|\.focusable|@FocusState|focused\(" "$SRC"'
check "keys: VoiceOver increment and decrement are the only other way" 'grep -q "accessibilityAdjustableAction { d in snooze(.arrow(up: d == .increment)) }" "$SRC" && [ "$(grep -c "\.arrow(up:" "$SRC")" = 1 ]'
check "1.91: a new card starts at 15, the same card keeps it" 'grep -q "refresh: wasOpen && c.same(m.card)" <<<"$(body "$SRC" show)" && grep -q "forCard(m.snooze, card: c, refresh: true)" <<<"$(resend "$SRC")"'
check "1.91: VoiceOver can adjust it" 'grep -q "accessibilityAdjustableAction" "$SRC" && grep -q "accessibilityValue(DaySnoozeCore.spoken(mins))" "$SRC"'

if [ "$fails" -gt 0 ]; then echo "dayspace source: $fails failed"; exit 1; fi
echo "dayspace source: ok"
