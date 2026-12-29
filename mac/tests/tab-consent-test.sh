#!/bin/bash
# Master 1.90 Tab consent (the developer, 13 Dec 2026): "Use Tab with Master" kept per running process, bounded hotkey recovery, and the
# restored card with Give Tab and Keep Tab. Pure core tests (Sources/SafePeekCore.swift, Sources/TabBlockedCore.swift)
# plus offline checks that SafePeek.swift, TabBlocked.swift and main.swift make the same calls.
# No window opens, no hotkey is registered, no key is read or sent. Safe while someone uses the Mac.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cp "$HERE/tests/tab-consent-test.swift" "$OUT/main.swift"   # top level code must be in main.swift
swiftc -Onone -target arm64-apple-macos13 "$HERE/Sources/TabBlockedCore.swift" "$HERE/Sources/SecureInputCore.swift" \
  "$HERE/Sources/Protected.swift" "$HERE/Sources/SafePeekCore.swift" "$HERE/Sources/BuildRules.swift" \
  "$HERE/Sources/Profile.swift" "$OUT/main.swift" -o "$OUT/tab-consent-test"
cd "$HERE" && "$OUT/tab-consent-test"
S="$HERE/Sources"
need() { grep -qF -- "$2" "$S/$1" && echo "wired:$1:$3=ok" || { echo "wired:$1:$3=FAIL"; exit 1; }; }
never() { ! grep -qF -- "$2" "$S/$1" && echo "wired:$1:$3=ok" || { echo "wired:$1:$3=FAIL"; exit 1; }; }
need SafePeek.swift 'frontAllowed: secureHere && consents.allows(front),' consent-per-process
need SafePeek.swift 'frontDeclined: consents.gaveBack(inFront),' give-back-any-path
need SafePeek.swift 'return SafePeekCore.frontTarget(front: foreground, secureOn: true, debouncedPID: secureFrontPID,' front-target
need SafePeek.swift 'consents.targetChanged(to: front)' nil-launch-fails-closed
need SafePeek.swift 'launched: front.launchDate?.timeIntervalSinceReferenceDate)' launch-identity
need SafePeek.swift 'return r.launchDate?.timeIntervalSinceReferenceDate == a.launched' live-instance
need SafePeek.swift 'NSWorkspace.didTerminateApplicationNotification' quit-expires
need SafePeek.swift 'ctx.map({ retry.mayTry($0, now: now) }) ?? true' bounded-retry
need SafePeek.swift 'if case .front(let t) = ctx { consents.hotkey(t, ok: ok) }' hotkey-episodes
need SafePeek.swift 'if ctx == nil, retry.context != nil { retry.cancel() }' retry-cancel
need SafePeek.swift 'if lastEnabled == false && i.enabled { consents.overlayOn(); i = inputs() ?? i }' off-on-new-choice
need SafePeek.swift 'consents.observe(holders: holders)' episodes-from-reads
need SafePeek.swift 'consents.grant(target)' grant
never SafePeek.swift 'allowedFront' no-focus-drop
never SafePeek.swift 'failedFront' no-sticky-failure
need SecureInput.swift 'onRead?(lastHolderPIDs)' reads
need main.swift 'SecureInputWatch.shared.onRead = { SafePeek.shared.secureRead(holders: $0); TabBlocked.shared.evaluate() }' reads-wired
need TabBlocked.swift 'if showRestored(r) { peek.restoreTold(r) }' told-only-when-shown
need TabBlocked.swift 'guard panel.isVisible else { hide(); return false }' shown-means-visible
need TabBlocked.swift 'if r != target || f.holderIsMe || !peek.restoredStillValid(r) { hide() }' stale-card-goes
need TabBlocked.swift 'guard model.phase == .restored, let r = restoredUp, target == r else { return }' recheck-before-action
need TabBlocked.swift 'override var canBecomeKey: Bool { false }' no-focus-steal
