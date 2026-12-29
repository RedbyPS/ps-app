#!/bin/bash
# The Dynamic Orb's one time 1.90 choice: Sources/OrbChoiceCore.swift (pure values) and source checks on how OrbChoice.swift
# is wired. No window opens, nothing is launched, no defaults are read or written, no sound, no PS_SELFTEST.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/orb-choice-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/HatchCore.swift" "$HERE/Sources/IslandPlace.swift" "$HERE/Sources/IslandStartCore.swift" \
  "$HERE/Sources/CakeCore.swift" "$HERE/Sources/OrbChoiceCore.swift" "$OUT/main.swift" -o "$OUT/orb-choice-test"
"$OUT/orb-choice-test"

S="$HERE/Sources/OrbChoice.swift"
fails=0
check() { if eval "$2"; then :; else echo "FAIL source: $1"; fails=$((fails + 1)); fi; }
body() { awk -v n="$2" '$0 ~ "func "n"\\(" {on=1} on {print} on && /^  }$/ {exit}' "$1"; }

st="$(body "$S" start)"
check "the build is chosen from MasterVersion.name by the Nebula rule" 'grep -q "Core.applies(masterVersionName: MasterVersion.name)" <<<"$st"'
check "the stored switch is read and set only through OrbitFeed" 'grep -q "feed.readEnabled()" <<<"$st" && grep -q "feed.setEnabled(true)" <<<"$st"'
check "never the orb's on screen state" '! grep -q "orbOn" "$S"'
check "never writes the orb's prefs itself" '! grep -Eq "prefsKey|orbit\.prefs\"" "$S"'
check "only its own record is written" '[ "$(grep -c "UserDefaults.standard.set" "$S")" = 1 ] && grep -q "UserDefaults.standard.set(Core.encode(r), forKey: Core.key)" "$S"'
check "turned on before pending is written" '[ "$(grep -n "feed.setEnabled(true)" <<<"$st" | cut -d: -f1)" -lt "$(grep -n "write(Core.pending" <<<"$st" | cut -d: -f1)" ]'
check "test copies read and write nothing" 'grep -q "IS_TEST_COPY ? nil : read()" <<<"$st" && grep -q "testCopy: IS_TEST_COPY" <<<"$st"'
check "Settings while pending is chained, not replaced" 'grep -q "let was = feed.onEnabled" <<<"$st" && grep -q "was?(on); self?.switchChanged(on)" <<<"$st"'
se="$(body "$S" settle)"
check "the answer is written before the ordinary Off" '[ "$(grep -n "write(r)" <<<"$se" | cut -d: -f1)" -lt "$(grep -n "OrbitFeed.shared.setEnabled(on)" <<<"$se" | cut -d: -f1)" ]'
check "no new animation or sound" '! grep -Eq "withAnimation|BigIslandSound|Sfx|playBack|NSSound|AVAudio|animator\(\)" "$S"'
check "closed silently" '! grep -Eq "close\(sound: true\)|settle\([^)]*sound: true" "$S"'
check "the existing stage and queue" 'grep -q "IslandCheckIn.shared.open(kind: .orbChoice" "$S" && grep -q "IslandQueue.shared.enqueue(id: id, kind: \"orbChoice\"" "$S"'
check "Reduce Motion is the stage calm" 'grep -q "calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion" "$S"'
check "every gate looked at" 'g="$(body "$S" gateNow)"; for x in Protected.front MacState.locked PrivateHold.shared.on SleepScreen.shared.isUp Sentry.shared.isUp "DND.shared.mutes(\"island\")" model.fullScreen Cake.shared.kind hatchHeld Updater.shared.busy IslandCheckIn.shared.isOpen; do grep -qF "$x" <<<"$g" || exit 1; done'
check "shown only after the gates, looked at again" 'grep -q "Core.blocked(gateNow()) == nil" <<<"$(body "$S" show)"'
check "never takes focus" '! grep -v "^ *//" "$S" | grep -Eq "activate|makeKey|becomeKey|takeKeys|setActivationPolicy"'
check "no time out" '! grep -Eq "after\(hold|showFor|asyncAfter\(deadline: \.now\(\) \+ [0-9.]+\) \{ \[weak self\] in self\?\.answer" "$S"'
check "buttons labelled for VoiceOver" 'grep -q ".accessibilityLabel(title)" "$S"'
check "started right after the feed" 'grep -A1 "^    OrbitFeed.shared.start()$" "$HERE/Sources/main.swift" | grep -q "OrbChoice.shared.start()"'
check "gone at once for 1Password or Signal, before the stage" 'grep -B1 "IslandCheckIn.shared.protectedChanged()   // and the stage itself" "$HERE/Sources/IslandProgress.swift" | grep -q "OrbChoice.shared.protectedChanged()"'
check "steps aside for the Sleep chooser" 'grep -q "if ci.kind == .orbChoice { OrbChoice.shared.stepAside() }" "$HERE/Sources/LullIsland.swift"'
check "Escape closes it on the stage" 'grep "static func closesOnEsc" "$HERE/Sources/IslandCheckInCore.swift" | grep -q "k == .orbChoice"'

# Gate 2 round 2, finding 6: nothing is written for 1Password or Signal (BuildRules.swift). The production wiring:
check "f6: no log line in OrbChoice names 1Password, Signal or a protected app" '! grep -v "^ *//" "$S" | grep -E "masterLog|print\(" | grep -Eqi "1Password|Signal|protected"'
check "f6: protectedChanged writes nothing" '! grep -v "^ *//" <<<"$(body "$S" protectedChanged)" | grep -Eq "masterLog|print\("'
check "f6: the wait is logged only through Diagnostics.look" 't="$(body "$S" tryShow)"; grep -q "diag.look(g)" <<<"$t" && ! grep -q "masterLog" <<<"$t"'
check "f6: Diagnostics logs to masterLog in production" 'grep -q "private var diag = Core.Diagnostics(log: { masterLog(\$0) })" "$S"'
check "f6: Diagnostics is silent while protected" 'grep -q "if g.protectedFront { return }" "$HERE/Sources/OrbChoiceCore.swift"'
if [ "$fails" -gt 0 ]; then echo "orb-choice source: $fails failed"; exit 1; fi
echo "orb-choice source: ok"
