#!/bin/bash
# Unit tests for the island stage's own watch (Sources/IslandStageWatchCore.swift, Master 1.91): a Sleep chooser whose stage never
# reached the desktop in front (the island left showing only its grab line until a restart) is put back, then made a new window,
# then given up within about two seconds with the island back and the chooser forgotten, so a fresh Sleep press works. A fixture
# first reproduces the stuck state with no watch. Then a source audit of the wiring (IslandCheckIn.swift, LullIsland.swift).
# Pure values only: no window opens, no sound plays, Master is never started. Safe while someone uses the Mac.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/island-stage-watch-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/IslandStageWatchCore.swift" "$OUT/main.swift" -o "$OUT/island-stage-watch-test"
"$OUT/island-stage-watch-test"

# ---------- source audit (the app itself is never launched here) ----------
pass=0; fail=0
check() { if eval "$2"; then pass=$((pass+1)); echo "ok - source: $1"; else fail=$((fail+1)); echo "FAIL - source: $1"; fi; }
C="$HERE/Sources/IslandCheckIn.swift"; L="$HERE/Sources/LullIsland.swift"; K="$HERE/Sources/IslandStageWatchCore.swift"
check "only the Sleep chooser is watched: the hook is kept for kind lull alone" \
  "grep -q 'onLost = kind == .lull ? lost : nil' '$C' && grep -q 'private var watched: Bool { isOpen && kind == .lull && onLost != nil }' '$C'"
check "the watch, its looks and its desktop and screens watchers start only for a watched card" \
  "grep -q 'if watched { startWatchers(); watch.opened(now: CACurrentMediaTime(), token: openToken); lookSoon(StageWatchCore.settle + 0.05, token: openToken) }' '$C' && [ \$(grep -c 'startWatchers()' '$C') -eq 2 ] && [ \$(grep -c 'watch.opened(' '$C') -eq 1 ]"
check "every look returns at once for any other card (watched is checked first)" \
  "awk '/private func look\\(_ why: String, token: Int\\)/,/^  }/' '$C' | sed -n 2p | grep -q 'guard token == openToken, watched, !closing, let w = win else { return }'"
check "no other owner passes a lost hook (progress, bedtime, wake, restart, orb choice, launch, timeline, Intelligence)" \
  "[ \$(grep -l 'lost: {' '$HERE'/Sources/*.swift | wc -l) -eq 1 ] && grep -q 'lost: { \\[weak self\\] in self?.stageLost(no) }' '$L' && ! grep -n 'lost:' '$HERE/Sources/IslandProgress.swift' '$HERE/Sources/BedCheck.swift' '$HERE/Sources/RestartNotice.swift' '$HERE/Sources/OrbChoice.swift' '$HERE/Sources/OrbitLaunchCard.swift' '$HERE/Sources/TimelineReminder.swift' '$HERE/Sources/IntelCard.swift'"
check "the wake card on the same stage passes no hook either" "! sed -n '/kind: .woke,/,/double:/p' '$L' | grep -q 'lost:'"
check "the gates come before any read: computed first, the fields read only inside StageWatchCore.read" \
  "awk '/private func look\\(_ why: String, token: Int\\)/,/^  }/' '$C' > \"$OUT/look.txt\" && g=\$(grep -n 'let gated = test || Protected.front || MacState.locked() || SleepScreen.shared.isUp || Sentry.shared.engaged' \"$OUT/look.txt\" | cut -d: -f1) && r=\$(grep -n 'guard let i = StageWatchCore.read(gated: gated, {' \"$OUT/look.txt\" | cut -d: -f1) && f=\$(grep -n 'w.isVisible' \"$OUT/look.txt\" | cut -d: -f1) && [ -n \"\$g\" ] && [ \"\$g\" -lt \"\$r\" ] && [ \"\$r\" -lt \"\$f\" ] && [ \$(grep -c 'w\\.is\\|w\\.frame\\|NSScreen' \"$OUT/look.txt\") -eq 2 ]"
check "private mode never brings the stage back (noShow)" "grep -q 'noShow: PrivateHold.shared.on' '$C'"
check "looks are bound to the chooser they were started for (token), timers and watchers alike" \
  "grep -q 'self?.look(\"check\", token: token)' '$C' && grep -q 'self?.look(\"desktop change\", token: t)' '$C' && grep -q 'self?.look(\"screens changed\", token: t)' '$C' && grep -q 'openToken &+= 1' '$C'"
check "a lost chooser only ever forgets the chooser it was shown for" "grep -q 'guard isOpen, no == shownNo else { return }' '$L'"
check "the looks stop with the monitors (closing, closed, hidden at once)" \
  "awk '/private func stopMonitors\\(\\)/,/^  }/' '$C' | grep -q 'watchCheck?.cancel(); watchCheck = nil' && awk '/private func stopMonitors\\(\\)/,/^  }/' '$C' | grep -q 'removeObserver'"
check "a new window is never made in a test copy, never becomes key, Master never activates" \
  "awk '/private func rebuildStage\\(\\)/,/^  }/' '$C' | grep -q 'guard let old = win, !test else { return }' && ! awk '/Master 1.91: the stage really on screen/,/^}/' '$C' | grep -nE 'makeKey|NSApp\\.activate|activate\\(ignoringOtherApps'"
check "giving up hides the stage at once (buzzOut cleared there) and then tells the chooser" \
  "awk '/private func lostStage\\(\\)/,/^  }/' '$C' | tr -d ' \\n' | grep -q 'letlost=onLosthideNow()lost?()'"
check "hideNow and finish forget the lost hook" "[ \$(grep -c 'isOpen = false; closing = false; onLost = nil' '$C') -eq 2 ]"
check "a lost chooser counts as cancelled and is forgotten" \
  "awk '/private func stageLost\\(/,/^  }/' '$L' | grep -q 'isOpen = false; card = nil; cardSession = nil' && awk '/private func stageLost\\(/,/^  }/' '$L' | grep -q 'send(\"cancel\")'"
check "a second Sleep press looks at the stage again, or forgets a stale chooser" \
  "grep -q 'ci.lookAtStage(\"Sleep pressed again\")' '$L' && grep -q 'Master lullaby: a chooser counted as out was not on the stage, forgotten' '$L'"
check "the 1Password and Signal gate in front of the chooser is unchanged" \
  "grep -q 'if Protected.front || MacState.locked() { send(\"cancel\"); masterLog(\"Master lullaby: chooser not opened' '$L' && grep -q 'guard !isOpen, !Protected.front else { return false }' '$C'"
check "the pure core imports no AppKit or SwiftUI" "! grep -nE '^import (AppKit|SwiftUI|Cocoa)' '$K'"
check "no log line from the watch names a gate" "! grep -nE 'Master island check-in: stage.*(1Password|Signal|private|locked|protect)' '$K'"
check "no new words on screen (no Text or accessibility label in the watch code)" \
  "! grep -nE 'Text\(\"|accessibilityLabel' '$K' && ! awk '/Master 1.91: the stage really on screen/,/^}/' '$C' | grep -nE 'Text\(\"|accessibilityLabel'"
check "no em or en dashes in the new and changed files" \
  "! grep -n -e \$'\\xe2\\x80\\x93' -e \$'\\xe2\\x80\\x94' '$K' '$C' '$L' '$HERE/tests/island-stage-watch-test.swift' '$HERE/tests/island-stage-watch-test.sh'"
echo "source: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
