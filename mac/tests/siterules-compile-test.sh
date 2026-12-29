#!/bin/bash
# Do the website rules' own files compile? With the app's real small files beside them and stand-ins (siterules-stubs.swift) for the big ones, whose
# lines are looked up in the real files first. Nothing is built or started. The whole app is typechecked by whoever puts the branches together.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"; S="$HERE/Sources"
python3 - "$S" <<'P'
import sys, os
want = {"Mic.swift": ["static var inUse: Bool"], "Owner.swift": ["static var red: Bool"], "BigIsland.swift": ["static func screenSharing() -> Bool"], "SleepScreen.swift": ["private(set) var isUp = false"], "Sentry.swift": ["var engaged: Bool"],
  "Afk.swift": ["var watching: Date?"], "ScreenRecCore.swift": ["enum SRRunState: String { case off, idle, starting, recording, paused, stopping }"], "ScreenRec.swift": ["private(set) var controller: SRController!"],
  "AudioPriorityCore.swift": ["static func isCall(micRunning: Bool, runningSince: Double?, now: Double) -> Bool"],
  "Island.swift": ["final class IslandHost<C: View>: NSHostingView<C>", "var inBar: Bool", "var pill: Bool", "var geo = IslandGeo()", "var fullScreenNow: Bool", "func settle()", "func swell(_ big: Bool)", "func moment(_ m: IslandMoment)", "func shapeOnScreen() -> NSRect?", "func mayMove(_ w: NSWindow, inset: CGFloat, shown: Bool, again: @escaping () -> Void) -> Bool"]}
bad = [f"{f}: {l}" for f, ls in want.items() for l in ls if l not in open(os.path.join(sys.argv[1], f), encoding="utf-8").read()]
print("FAIL - not in the app any more: " + "; ".join(bad) if bad else "ok - the stand-ins say what the app says"); sys.exit(bool(bad))
P
# As far as the compiler's own checks go (-emit-sil): -typecheck alone let a line through that did not compile (24 Dec 2026).
swiftc -wmo -emit-sil -o /dev/null -module-name SiteRulesParts -target arm64-apple-macos13 "$S"/SiteRules{Core,Engine,View,}.swift "$S"/{SiteListCore,AreYouSure,AysPhrase,Protected,MacDesignCore,IslandQueue,IslandQueueCore,IslandMotionCore,IslandPlace}.swift "$HERE/tests/siterules-stubs.swift"
echo "ok - the website rules' own files compile"
