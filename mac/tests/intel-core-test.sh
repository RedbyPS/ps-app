#!/bin/bash
# Unit tests for Master 1.91 Master Intelligence on the Mac (Sources/IntelCore.swift): the pinned bridge's samples (a byte for byte
# copy of the web's samples.json), every field limit, the gate matrix, the island queue, the answers, the card and evidence view
# state machine, cancel paths, stale pids, the gym Yes, Reduce Motion and the privacy rules. Then a source audit of the wiring
# (main.swift bridge routing) and of IntelCard.swift. Pure values only: no window opens, no sound plays, Master is never started.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
WEB="${PS_WEB_REPO:-~/orca/workspaces/web/ps191-intel-web}/tests/fixtures/intel-bridge/samples.json"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/intel-core-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/IntelCore.swift" "$HERE/Sources/IslandQueueCore.swift" \
  "$HERE/Sources/IslandCheckInCore.swift" "$OUT/main.swift" -o "$OUT/intel-core-test"
"$OUT/intel-core-test" "$HERE" "$([ -f "$WEB" ] && echo "$WEB" || true)"

# ---------- source audit ----------
pass=0; fail=0
check() { if eval "$2"; then pass=$((pass+1)); echo "ok - source: $1"; else fail=$((fail+1)); echo "FAIL - source: $1"; fi; }
M="$HERE/Sources/main.swift"; K="$HERE/Sources/IntelCard.swift"; R="$HERE/Sources/IntelCore.swift"
# The bridge routing: the four page messages, from the main vault page's main frame only, to IntelCard.fromPage.
check "main.swift routes intelCard, intelCancel, intelDone and intelGym from the main page's main frame only" \
  "[ \$(grep -cE '\"intel(Card|Cancel|Done|Gym)\" where message\.webView === main && message\.frameInfo\.isMainFrame' '$M') -eq 4 ]"
check "the four go to IntelCard.shared.fromPage(msg), right after their case" \
  "grep -A1 '\"intelGym\" where message.webView === main' '$M' | grep -q 'IntelCard.shared.fromPage(msg)'"
check "no other place in main.swift handles an intel message" \
  "[ \$(grep -c 'IntelCard.shared.fromPage' '$M') -eq 1 ] && ! grep -q '\"intelAnswer\"' '$M'"
check "answers go to the main page in order (sendCardAction), Gym through openList(then: IntelCore.gymJS)" \
  "grep -q 'IntelCard.shared.start(post: { \[weak self\] j in self?.sendCardAction(j) }' '$M' && grep -q 'openGym: { \[weak self\] in self?.openList(then: IntelCore.gymJS) }' '$M'"
check "the vault locking takes any card away (vaultUnlocked didSet)" "grep -q 'if !vaultUnlocked { IntelCard.shared.vaultClosed() }' '$M'"
check "1Password or Signal coming forward looks again at once (Protected.onChange)" \
  "awk '/Protected.onChange = /,/^    }/' '$M' | grep -q 'IntelCard.shared.gateChanged()'"
check "another account takes any card away (sleep:account)" "grep -q 'IntelCard.shared.accountNow(msg\[\"account\"\] as? String)' '$M'"
check "Do Not Disturb, private mode and the screen lock are heard in IntelCard.start" \
  "grep -q 'DND.shared.onChange.append' '$K' && grep -q 'PrivateHold.shared.watch' '$K' && grep -q 'com.apple.screenIsLocked' '$K'"
# Island anchor only (manager review): never a stand-in pill, never another display.
check "the card and the evidence view open only from the real island (standIn: false, never true)" \
  "[ \$(grep -c 'standIn: false' '$K') -eq 2 ] && ! grep -q 'standIn: true' '$K'"
check "no fallback screen: the evidence view uses the island's own screen only" "! grep -q 'NSScreen' '$K'"
check "no visible island is a gate where the card or evidence view would come out (noAnchor = islandNow() == nil)" \
  "grep -q 'e.noAnchor = IslandCheckIn.islandNow() == nil' '$K' && [ \$(grep -c 'hold(env, spawning: true)' '$R') -eq 3 ]"
# Privacy (manager review): no log, count or name of a gate, least of all 1Password or Signal.
check "no log line names 1Password, Signal or protected" \
  "! grep -nE '(masterLog|\.log)\(' '$K' '$R' | grep -iE 'protect|1password|signal|private|locked|dnd'"
check "no gate's name ever goes into a log (no rawValue in a log)" "! grep -nE '(masterLog|\.log)\(.*rawValue' '$K' '$R'"
check "drop() and silent() write no log at all" \
  "! awk '/private mutating func (drop|silent)\(\)/,/^    }/' '$R' | grep -q '\.log('"
check "no counters of any kind in the intel files" "! grep -nE '(count|Count) *(\+=|= *[a-zA-Z_.]+ *\+ *1)' '$K' '$R'"
# The rest of the house rules.
check "never takes the keyboard (no key window, no activation, no key monitors of its own)" \
  "! grep -nE 'makeKey|NSApp\.activate|activate\(ignoringOtherApps|addLocalMonitor|addGlobalMonitor|takeKeys' '$K'"
check "no network, no telemetry, no writes" "! grep -nE 'URLSession|URLRequest|NWConnection|UserDefaults|FileManager|write\(to' '$K' '$R'"
check "the pure core imports no AppKit or SwiftUI" "! grep -nE '^import (AppKit|SwiftUI|Cocoa)' '$R'"
check "the card joins the island queue as intel, priority low, with the wait limit" \
  "grep -q 'IslandQueue.shared.enqueue(id: IntelCore.queueId(pid), kind: IntelCore.queueKind, priority: IntelCore.priority, ttl: IntelCore.waitLimit' '$K'"
check "the card and the evidence view use the check-in stage kinds" "grep -q 'kind: .intel,' '$K' && grep -q 'kind: .intelEvidence,' '$K'"
check "hideNow only ever hides this card's own stage" "grep -q 'if ours(ci) { ci.hideNow() }' '$K'"
check "the Mac adds no words: every Text in the views is the page's" \
  "! grep -nE 'Text\(\"' '$K' && ! grep -nE 'accessibilityLabel\(\"' '$K'"
check "no em or en dashes in the new and changed files" \
  "! grep -n -e \$'\\xe2\\x80\\x93' -e \$'\\xe2\\x80\\x94' '$K' '$R' '$HERE/Sources/IslandCheckInCore.swift' '$HERE/tests/intel-core-test.swift' '$HERE/tests/intel-core-test.sh'"
echo "source: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
