#!/bin/bash
# Master 1.90 Force Touch middle click, in process: the engine's own click logic tests (ported) plus the lifecycle,
# delivery and source checks (tests/middleclick-inproc-lifecycle.swift). Offline and deterministic: no event tap,
# no permission, no app is started or quit. Replaces tests/middleclick-heal-test.sh (the helper is gone).
#   bash tests/middleclick-inproc-test.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d "${TMPDIR:-/tmp}/master-middleclick-inproc.XXXXXX")"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/middleclick-inproc-test.swift" "$OUT/main.swift"
# 1.92 round 2: the tap is compiled from a test copy with mechanical seams, so the delayed poster test drives the
# real tap and poster: handle() is callable, every pid post goes to MiddleClickTestPost (a recording sink: this test
# binary can never post a real event), and a test made pressure event is read without AppKit. Exact counts or stop.
TAP="$OUT/MiddleClickTap.swift"
perl -0pe 's/private func handle\(_ type: CGEventType, _ e: CGEvent\)/func handle(_ type: CGEventType, _ e: CGEvent)/;
  s/((?:\w+\.)?ev)\.postToPid\(pid_t\(p\.owner\)\)/MiddleClickTestPost.post($1, p.owner)/g;
  s/(\n(\s*)guard let ns = NSEvent\(cgEvent: e\) else \{ return nil \})/\n$2if let t = MiddleClickTestPost.pressure(type, e) { return (t, nil) }$1/' \
  "$HERE/Sources/MiddleClickTap.swift" > "$TAP"
# Round 3: a fault switch on keeping a press's template, and a read of the kept template ids (same file, so private).
perl -0pi -e 's/if let d = held \{ keepTemplate\(d\) \}/if let d = held, !MiddleClickTestPost.failTemplate { keepTemplate(d) }/' "$TAP"
printf '\nextension MiddleClickTap {\n  var testTemplateIDs: [Int] { mu.lock(); defer { mu.unlock() }; return templates.keys.sorted() }\n}\n' >> "$TAP"
[ "$(grep -c '^  func handle(_ type: CGEventType, _ e: CGEvent)' "$TAP")" = 1 ] \
  && [ "$(grep -c 'MiddleClickTestPost.post(' "$TAP")" = 2 ] && ! grep -q '\.postToPid(' "$TAP" \
  && [ "$(grep -c 'if let t = MiddleClickTestPost.pressure(type, e)' "$TAP")" = 1 ] \
  && [ "$(grep -c '!MiddleClickTestPost.failTemplate { keepTemplate(d) }' "$TAP")" = 1 ] \
  || { echo "FAIL: the test copy of MiddleClickTap.swift did not get its seams"; exit 1; }
# Protected.swift is Master's own (the golden rule list); the window cache uses it. MiddleClickTap.swift is compiled in so
# its setFront runs for real (Gate 2 round 3); the test makes no tap, posts nothing and reads no input.
swiftc -swift-version 5 -Onone -target arm64-apple-macos13 \
  "$HERE/Sources/MiddleClickCore.swift" "$HERE/Sources/MiddleClickMachine.swift" "$HERE/Sources/MiddleClickRecovery.swift" \
  "$HERE/Sources/MiddleClickPanelHost.swift" "$HERE/Sources/MiddleClickController.swift" "$HERE/Sources/MiddleClickWindows.swift" \
  "$HERE/Sources/MiddleClickLog.swift" "$HERE/Sources/Protected.swift" "$TAP" \
  "$HERE/tests/middleclick-inproc-lifecycle.swift" "$OUT/main.swift" -o "$OUT/test"
PS_SELFTEST=1 PS_MAC_DIR="$HERE" "$OUT/test"
