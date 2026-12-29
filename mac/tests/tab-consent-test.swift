// Offline test for Master 1.90's Tab consent (Sources/SafePeekCore.swift FrontConsents, HotkeyRetry, frontTarget,
// restoreToTell, and TabBlockedCore.restoredText). The developer, 13 Dec 2026: Orca kept taking Hold Tab away and Master kept asking
// again. A small stand in for SafePeek (Peek below) drives the same core calls SafePeek.swift makes, with plain values
// in place of macOS (Mac below); tests/tab-consent-test.sh checks SafePeek.swift really makes those calls. Asks macOS
// nothing, registers no hotkey, sends no key, opens no window. Run: tests/tab-consent-test.sh.
import Foundation

var fails = 0
func check(_ name: String, _ ok: Bool) { print("\(name)=\(ok ? "ok" : "FAIL")"); if !ok { fails += 1 } }
typealias S = SafePeekCore
typealias R = SafePeekCore.HotkeyRetry

/// What macOS says right now.
struct Mac {
  var front: S.FrontApp?
  var holders: [Int32] = []
  var debounced: Int32?          // SecureInputWatch.onFront (the 2 s debounce for an app not approved)
  var registers = true           // RegisterEventHotKey succeeds
  var secureOn: Bool { !holders.isEmpty }
}

/// SafePeek's decisions for plain Tab, through the same core calls as SafePeek.swift (refresh, inputs, frontTarget,
/// foregroundChanged, secureRead, allowFrontTab, restoreToTell, giveTab).
struct Peek {
  var consents = S.FrontConsents()
  var retry = R()
  var enabled = true
  var promptOn = true
  var protectedFront = false
  var secureStuck = false
  var shown = false
  var tabOn = false              // the Tab hotkey is registered
  var registeredFront: S.FrontApp?
  var lastTarget: S.FrontApp?
  var lastEnabled: Bool?
  var logs: [String] = []
  var cards = 0                  // restored cards presented
  var tries = 0                  // registration attempts

  func foreground(_ m: Mac) -> S.FrontApp? { protectedFront ? nil : m.front }
  func target(_ m: Mac) -> S.FrontApp? {
    S.frontTarget(front: foreground(m), secureOn: m.secureOn, debouncedPID: m.debounced, holderPIDs: m.holders, consents: consents)
  }
  func inputs(_ m: Mac) -> S.Inputs {
    var i = S.Inputs()
    let t = target(m)
    i.protectedFront = protectedFront; i.secureStuck = secureStuck; i.enabled = enabled; i.shown = shown
    i.secureFront = t != nil; i.frontCanPost = t != nil; i.frontPromptOn = promptOn
    i.frontAllowed = t != nil && consents.allows(t)
    i.frontDeclined = consents.gaveBack(foreground(m))
    return i
  }
  /// Focus or the holder changed (SafePeek.foregroundChanged).
  mutating func changed(_ m: Mac, now: Double) {
    let t = target(m)
    lastTarget = t
    consents.targetChanged(to: t)
    refresh(m, now: now)
  }
  /// One Secure Input read (SafePeek.secureRead).
  mutating func read(_ m: Mac, now: Double) {
    consents.observe(holders: m.holders)
    if target(m) != lastTarget { changed(m, now: now) } else { refresh(m, now: now) }
  }
  mutating func refresh(_ m: Mac, now: Double) {
    var i = inputs(m)
    if lastEnabled == false && i.enabled { consents.overlayOn(); i = inputs(m) }
    lastEnabled = i.enabled
    let t = target(m)
    let why = S.blind(i)
    let want = S.wantTab(i)
    if !want { tabOn = false }
    let ctx: R.Context? = !want ? nil : why == .secureFront ? t.map { .front($0) } : why == .secureInput ? .stuck : nil
    if want && !tabOn && (why != .secureFront || t != nil) {
      if ctx.map({ retry.mayTry($0, now: now) }) ?? true {
        tries += 1
        tabOn = m.registers
        if let ctx {
          if let n = retry.record(ctx, ok: tabOn, now: now) { logs.append(S.retryLog(n)) }
          if case .front(let a) = ctx { consents.hotkey(a, ok: tabOn) }
        }
      }
    } else if want && tabOn, let ctx, retry.failing(ctx) {
      if let n = retry.record(ctx, ok: true, now: now) { logs.append(S.retryLog(n)) }
      if case .front(let a) = ctx { consents.hotkey(a, ok: true) }
    }
    if ctx == nil, retry.context != nil { retry.cancel() }
    registeredFront = why == .secureFront && tabOn ? t : nil
  }
  var frontTabRegistered: Bool { registeredFront != nil && tabOn }
  func hold(_ m: Mac) -> S.FrontHold? { tabOn ? S.frontHold(inputs(m)) : nil }
  func failure(_ m: Mac) -> S.FrontConsent? {
    guard let t = target(m), S.frontEligible(inputs(m)) else { return nil }
    return retry.failing(.front(t)) ? .unavailable : nil
  }
  /// "Use Tab with Master" (SafePeek.allowFrontTab).
  mutating func useTab(_ m: Mac, now: Double) -> S.FrontConsent {
    guard let t = target(m) else { return .changed }
    let i = inputs(m)
    let d = S.consent(target: t, current: t, eligible: S.frontEligible(i) && i.frontPromptOn && !i.shown, canPost: i.frontCanPost,
                      registered: frontTabRegistered)
    guard d == .unavailable || d == .allowed else { return d }
    if d == .unavailable { retry.expedite(); refresh(m, now: now) }
    guard frontTabRegistered else { return .unavailable }
    consents.grant(t)
    refresh(m, now: now)
    return .allowed
  }
  /// TabBlocked.evaluate's restored card, presented or not.
  mutating func evaluate(_ m: Mac, presents: Bool = true) {
    let t = target(m)
    guard let r = S.restoreToTell(target: t, current: t, inputs: inputs(m), registered: frontTabRegistered, consents: consents) else { return }
    if presents { consents.announced(r); cards += 1 }
  }
  /// "Give Tab to {app}" (SafePeek.giveTab): rechecked first.
  mutating func give(_ m: Mac, _ r: S.FrontApp, now: Double) -> Bool {
    guard target(m) == r, consents.allows(r), S.frontHold(inputs(m)) == .overlay else { return false }
    consents.give(r)
    refresh(m, now: now)
    return true
  }
}

let orca = S.FrontApp(pid: 102, bundleID: "com.example.orca", launched: 1000)
let orcaRelaunched = S.FrontApp(pid: 103, bundleID: orca.bundleID, launched: 2000)
let reusedPID = S.FrontApp(pid: 102, bundleID: orca.bundleID, launched: 3000)
let other = S.FrontApp(pid: 104, bundleID: "com.example.other", launched: 1100)
let finder = S.FrontApp(pid: 105, bundleID: "com.apple.finder", launched: 900)
let onePw = S.FrontApp(pid: 700, bundleID: "com.1password.1password", launched: 500)
let signal = S.FrontApp(pid: 702, bundleID: "org.whispersystems.signal-desktop", launched: 500)

/// Orca in front holding Secure Input, the debounce done (the first time, before any approval).
func orcaFront(_ a: S.FrontApp = orca, debounced: Bool = true) -> Mac {
  Mac(front: a, holders: [a.pid], debounced: debounced ? a.pid : nil)
}
/// Approved Orca: the opt in card, then "Use Tab with Master".
func approved(_ a: S.FrontApp = orca) -> Peek {
  var p = Peek()
  let m = orcaFront(a)
  p.changed(m, now: 0)
  _ = p.useTab(m, now: 0)
  return p
}

// ---------- Part 1: consent kept for the same running process ----------
do {
  var p = Peek()
  let m = orcaFront()
  p.changed(m, now: 0)
  check("first-hold-reaches-the-card-without-a-toggle", p.tabOn && p.hold(m) == .prompt)
  check("grant", p.useTab(m, now: 0) == .allowed && p.hold(m) == .overlay)
  // Switch to Finder (Orca still holds Secure Input in the background), then back. No debounce for Orca now.
  var away = Mac(front: finder, holders: [orca.pid], debounced: nil)
  p.secureStuck = true
  p.changed(away, now: 1)
  check("away-not-the-target", p.target(away) == nil)
  away.front = orca
  p.secureStuck = false
  p.changed(away, now: 2)
  check("switch-away-and-back-keeps-consent", p.target(away) == orca && p.hold(away) == .overlay)
  // Secure Input off, then on again (no debounce, no countdown).
  let off = Mac(front: orca, holders: [], debounced: nil)
  p.read(off, now: 3)
  check("secure-input-off-not-the-target", p.target(off) == nil && !p.tabOn)
  let on = Mac(front: orca, holders: [orca.pid], debounced: nil)
  p.read(on, now: 4)
  check("secure-input-off-then-on-keeps-consent", p.hold(on) == .overlay)
  check("approval-lives-in-memory-only", p.consents.allows(orca))
}
do {
  let p = approved()
  check("no-leak-to-a-new-process", !p.consents.allows(orcaRelaunched))
  check("no-leak-to-a-reused-pid", !p.consents.allows(reusedPID))
  var q = p
  q.changed(orcaFront(reusedPID), now: 5)
  check("reused-pid-is-asked-again", q.hold(orcaFront(reusedPID)) == .prompt)
  // Not debounced yet: a process not approved never skips the debounce.
  check("new-process-waits-for-the-debounce", q.target(orcaFront(orcaRelaunched, debounced: false)) == nil)
  var quit = p
  quit.consents.ended(pid: orca.pid)
  check("app-quit-expires-it", !quit.consents.allows(orca))
  quit.changed(orcaFront(), now: 6)
  check("app-quit-asks-again", quit.hold(orcaFront()) == .prompt)
  var live = p
  live.consents.keepLive { $0 != orca }
  check("not-the-live-instance-expires-it", !live.consents.allows(orca))
}
do {
  var p = approved(orca)
  p.changed(orcaFront(other), now: 1)
  _ = p.useTab(orcaFront(other), now: 1)
  check("two-approved-apps", p.consents.allows(orca) && p.consents.allows(other))
  p.consents.ended(pid: other.pid)
  check("two-approved-apps-stay-scoped", p.consents.allows(orca) && !p.consents.allows(other))
  var g = approved(orca)
  g.changed(orcaFront(other), now: 1)
  _ = g.useTab(orcaFront(other), now: 1)
  _ = g.give(orcaFront(other), other, now: 2)
  check("give-back-stays-scoped", g.consents.allows(orca) && !g.consents.allows(other) && !g.consents.gaveBack(orca))
}
do {
  var p = approved()
  p.enabled = false
  p.refresh(orcaFront(), now: 1)
  check("off-no-hotkey-no-overlay", !p.tabOn && p.hold(orcaFront()) == nil && !S.wantTab(p.inputs(orcaFront())))
  var f = TabBlockedFacts(); f.secureOn = true; f.enabled = false
  check("off-no-card", TabBlockedCore.blind(f) == nil)
  check("off-no-restored-card", { var q = p; q.consents.observe(holders: []); q.consents.observe(holders: [orca.pid]); q.evaluate(orcaFront()); return q.cards }() == 0)
}
do {
  // Protected apps: unchanged. Never approved, never a target, never a front hold.
  var c = S.FrontConsents()
  c.grant(onePw); c.grant(signal)
  check("protected-never-approved", !c.allows(onePw) && !c.allows(signal) && c.approved.isEmpty)
  var p = approved()
  p.protectedFront = true
  let m = Mac(front: onePw, holders: [onePw.pid], debounced: nil)
  p.changed(m, now: 1)
  check("protected-front-no-target", p.target(m) == nil)
  var i = S.Inputs(); i.protectedFront = true; i.secureFront = true; i.frontAllowed = true
  check("protected-front-no-front-hold", S.blind(i) == .protected && S.frontHold(i) == nil)
}
do {
  // No launch time known: fail closed. Approved only while it stays the target; two unknown launch times never match
  // after a transition (a reused PID cannot inherit it).
  let anon = S.FrontApp(pid: 300, bundleID: "com.example.anon", launched: nil)
  let anonReused = S.FrontApp(pid: 300, bundleID: "com.example.anon", launched: nil)
  var p = Peek()
  p.changed(orcaFront(anon), now: 0)
  check("nil-launch-grant-works-now", p.useTab(orcaFront(anon), now: 0) == .allowed && p.hold(orcaFront(anon)) == .overlay)
  check("nil-launch-not-kept", p.consents.approved.isEmpty && p.consents.transient == anon)
  p.changed(Mac(front: finder, holders: [anon.pid], debounced: nil), now: 1)
  check("nil-launch-ends-on-transition", !p.consents.allows(anon))
  p.changed(Mac(front: anonReused, holders: [anonReused.pid], debounced: anonReused.pid), now: 2)
  check("nil-launch-reused-pid-asked-again", p.hold(orcaFront(anonReused)) == .prompt)
  check("nil-launch-never-skips-the-debounce", p.target(Mac(front: anonReused, holders: [300], debounced: nil)) == nil)
}

// ---------- Part 3: bounded automatic recovery of the hotkey ----------
do {
  var p = Peek()
  var m = orcaFront()
  m.registers = false
  p.changed(m, now: 0)
  check("transient-failure-shows-unavailable", !p.tabOn && p.failure(m) == .unavailable)
  check("transient-failure-logged-once", p.logs == [S.retryLog(.failed)])
  m.registers = true
  p.refresh(m, now: 0.5)
  check("no-retry-before-its-time", !p.tabOn && p.tries == 1)
  p.refresh(m, now: 1.0)
  check("transient-failure-recovers-by-itself", p.tabOn && p.hold(m) == .prompt && p.failure(m) == nil)
  check("recovery-logged-once", p.logs == [S.retryLog(.failed), S.retryLog(.recovered(failures: 1))])
}
do {
  var p = Peek()
  var m = orcaFront()
  m.registers = false
  // Polled every 100 ms for 10 minutes while macOS keeps refusing.
  var t = 0.0
  while t < 600 { p.refresh(m, now: t); t += 0.1 }
  check("persistent-denial-bounded", p.tries <= 4 + Int(600 / R.slowest) + 1 && p.tries >= 50)
  check("persistent-denial-quiet-logs", p.logs == [S.retryLog(.failed)])
  check("persistent-denial-stays-unavailable", p.failure(m) == .unavailable && !p.tabOn)
  check("backoff-never-below-a-second", (1...200).allSatisfy { R.delay(afterFailures: $0) >= 1 && R.delay(afterFailures: $0) <= R.slowest })
  check("backoff-steps", (1...6).map { R.delay(afterFailures: $0) } == [1, 2, 4, 8, 10, 10])
  // Repeated interruptions: refused, works, refused, works, 50 times. Each failure logs once and recovers.
  var q = Peek()
  var n = orcaFront()
  var now = 0.0
  for _ in 0..<50 {
    n.registers = false; q.tabOn = false; q.refresh(n, now: now)
    n.registers = true; now += 1; q.refresh(n, now: now); now += 1
  }
  check("repeated-interruptions-recover-each-time", q.tabOn && q.tries == 100)
  check("repeated-interruptions-two-lines-each", q.logs.count == 100)
  // A new app or reason tries at once.
  var r = R()
  _ = r.record(.front(orca), ok: false, now: 0)
  check("new-target-tries-at-once", r.mayTry(.front(other), now: 0.01) && !r.mayTry(.front(orca), now: 0.01))
  r.expedite()
  check("use-tab-tries-at-once", r.mayTry(.front(orca), now: 0.01))
}
do {
  var p = Peek()
  var m = orcaFront()
  m.registers = false
  p.changed(m, now: 0)
  p.enabled = false
  p.refresh(m, now: 0.1)
  check("off-cancels-retries", p.retry.due == nil && p.retry.context == nil)
  let before = p.tries
  for k in 1...100 { p.refresh(m, now: Double(k)) }
  check("off-tries-nothing", p.tries == before)
  var q = Peek()
  q.changed(m, now: 0)
  q.protectedFront = true
  q.changed(Mac(front: onePw, holders: [orca.pid], debounced: orca.pid), now: 0.1)
  check("protected-front-cancels-retries", q.retry.due == nil)
}

// ---------- Part 4: the restored card ----------
let words = TabBlockedCore.restoredText(app: "Orca", appName: "Master")
check("words-title", words.title == "Master restored Hold Tab in Orca")
check("words-line", words.line == "Secure Input is on in Orca. Master restored the Hold Tab shortcut automatically.")
check("words-steps", words.steps == ["Hold Tab to open Master here.", "Quick taps go to Orca when macOS allows it."])
check("words-give", words.give == "Give Tab to Orca")
check("words-keep", words.keep == "Keep Tab with Master")
check("words-give-hint", words.giveHint == "Master stops listening for Tab in Orca until it quits or you switch the Tab overlay off and on.")
check("words-keep-hint", words.keepHint == "Closes this card. Hold Tab keeps working in Orca.")
check("words-label", words.label == "Master restored Hold Tab in Orca. Secure Input is on in Orca. Master restored the Hold Tab shortcut automatically.")
check("words-close", TabBlockedCore.closeLabel == "Close" && TabBlockedCore.closeHelp == "Close (Esc)")
let long = TabBlockedCore.restoredText(app: "A Very Long Application Name Indeed", appName: "Master")
check("words-long-name-buttons-fit", long.give == "Give Tab to this app" && long.title == "Master restored Hold Tab in A Very Long Application Name Indeed")
check("words-no-name", TabBlockedCore.restoredText(app: " ", appName: "Master").title == "Master restored Hold Tab in this app")
let all = [words, long].flatMap { [$0.title, $0.line, $0.give, $0.keep, $0.giveHint, $0.keepHint, $0.label] + $0.steps } +
  [S.retryLog(.failed), S.retryLog(.recovered(failures: 1)), S.retryLog(.recovered(failures: 3)), TabBlockedCore.closeLabel]
check("words-no-dashes", all.allSatisfy { !$0.contains("\u{2014}") && !$0.contains("\u{2013}") && !$0.contains(" - ") })
check("logs-never-name-an-app", [S.retryLog(.failed), S.retryLog(.recovered(failures: 2))].allSatisfy { !$0.contains("Orca") })

do {
  // Path A: Secure Input off, then on again (fast: well inside a second).
  var p = approved()
  p.evaluate(orcaFront())
  check("first-episode-is-the-opt-in-no-card", p.cards == 0)
  p.read(Mac(front: orca, holders: [], debounced: nil), now: 10.0)
  p.read(Mac(front: orca, holders: [orca.pid], debounced: nil), now: 10.4)
  p.evaluate(orcaFront(debounced: false))
  check("fast-repeat-secure-input-gives-a-card", p.cards == 1 && p.hold(orcaFront(debounced: false)) == .overlay)
  // Duplicate reads, focus jitter, re registrations inside the same episode: still one card.
  for k in 0..<20 {
    p.read(Mac(front: orca, holders: [orca.pid], debounced: nil), now: 11 + Double(k))
    p.changed(Mac(front: finder, holders: [orca.pid], debounced: nil), now: 11.2 + Double(k))
    p.changed(Mac(front: orca, holders: [orca.pid], debounced: nil), now: 11.4 + Double(k))
    p.evaluate(orcaFront(debounced: false))
  }
  check("one-card-per-episode", p.cards == 1)
  // The next genuine interruption: one more.
  p.read(Mac(front: orca, holders: [], debounced: nil), now: 40)
  p.read(Mac(front: orca, holders: [orca.pid], debounced: nil), now: 40.5)
  p.evaluate(orcaFront(debounced: false))
  p.evaluate(orcaFront(debounced: false))
  check("repeated-episodes-one-card-each", p.cards == 2)
}
do {
  // Path B: Secure Input stays on, macOS refuses the hotkey, then registers it again.
  var p = approved()
  var m = orcaFront(debounced: false)
  m.registers = false
  p.tabOn = false
  p.refresh(m, now: 1)
  p.evaluate(m)
  check("denied-no-card", p.cards == 0 && p.failure(m) == .unavailable)
  m.registers = true
  p.refresh(m, now: 2)
  p.evaluate(m)
  check("hotkey-loss-and-return-gives-a-card", p.cards == 1 && p.hold(m) == .overlay)
  // Focus jitter re registers it (a drop is Master's own choice, not a loss): no second card.
  p.changed(Mac(front: finder, holders: [orca.pid], debounced: nil), now: 3)
  p.changed(m, now: 3.5)
  p.evaluate(m)
  check("re-registration-inside-the-episode-no-card", p.cards == 1)
}
do {
  // Success only: never on Off, a protected app in front, a stale target, the list up, the card switched off.
  func repeatEpisode(_ p: inout Peek) {
    p.read(Mac(front: orca, holders: [], debounced: nil), now: 10)
    p.read(Mac(front: orca, holders: [orca.pid], debounced: nil), now: 10.5)
  }
  let m = orcaFront(debounced: false)
  var off = approved(); repeatEpisode(&off); off.enabled = false; off.refresh(m, now: 11); off.evaluate(m)
  check("no-card-when-off", off.cards == 0)
  var prot = approved(); repeatEpisode(&prot); prot.protectedFront = true; prot.refresh(m, now: 11); prot.evaluate(m)
  check("no-card-protected-front", prot.cards == 0)
  var list = approved(); repeatEpisode(&list); list.shown = true; list.evaluate(m)
  check("no-card-list-up", list.cards == 0)
  var quiet = approved(); repeatEpisode(&quiet); quiet.promptOn = false; quiet.evaluate(m)
  check("no-card-when-told-not-to", quiet.cards == 0 && quiet.hold(m) == .overlay)
  var stale = approved(); repeatEpisode(&stale)
  check("no-card-stale-target", S.restoreToTell(target: orca, current: other, inputs: stale.inputs(m), registered: true, consents: stale.consents) == nil)
  check("no-card-reused-pid", S.restoreToTell(target: reusedPID, current: reusedPID, inputs: stale.inputs(m), registered: true, consents: stale.consents) == nil)
  check("no-card-not-registered", S.restoreToTell(target: orca, current: orca, inputs: stale.inputs(m), registered: false, consents: stale.consents) == nil)
  // Busy panel or a failed placement: not used up, shown when it can be.
  var busy = approved(); repeatEpisode(&busy)
  busy.evaluate(m, presents: false)
  check("busy-keeps-the-notice", busy.consents.pending(orca))
  busy.evaluate(m)
  check("busy-then-shown-once", busy.cards == 1 && !busy.consents.pending(orca))
  // The episode ends before it could be shown: dropped quietly; the next return is one new card.
  var gone = approved(); repeatEpisode(&gone)
  gone.evaluate(m, presents: false)
  gone.read(Mac(front: orca, holders: [], debounced: nil), now: 12)
  check("ended-episode-dropped-quietly", !gone.consents.pending(orca))
  gone.read(Mac(front: orca, holders: [orca.pid], debounced: nil), now: 13)
  gone.evaluate(m); gone.evaluate(m)
  check("ended-then-return-one-card", gone.cards == 1)
}
do {
  // Distinct apps: their own episodes and cards.
  var p = approved(orca)
  p.changed(orcaFront(other), now: 1)
  _ = p.useTab(orcaFront(other), now: 1)
  p.read(Mac(front: other, holders: [], debounced: nil), now: 2)
  p.read(Mac(front: other, holders: [other.pid], debounced: nil), now: 3)
  p.evaluate(orcaFront(other, debounced: false))
  // Orca's own episode ended with that read too (it did not hold Secure Input); it starts again when Orca holds it.
  check("distinct-apps-other-card", p.cards == 1 && !p.consents.pending(orca) && !p.consents.pending(other))
  p.changed(orcaFront(orca, debounced: false), now: 4)
  p.read(Mac(front: orca, holders: [orca.pid], debounced: nil), now: 4.5)
  p.evaluate(orcaFront(debounced: false))
  check("distinct-apps-own-card", p.cards == 2)
}
do {
  // "Give Tab to {app}": revoked, released, and honoured through every path until a new explicit choice.
  var p = approved()
  p.read(Mac(front: orca, holders: [], debounced: nil), now: 10)
  let m = orcaFront(debounced: false)
  p.read(m, now: 10.5)
  p.evaluate(m)
  check("give-from-the-card", p.cards == 1 && p.give(m, orca, now: 11))
  check("give-revokes-and-releases", !p.consents.allows(orca) && p.consents.gaveBack(orca) && !p.tabOn)
  let deb = orcaFront(debounced: true)
  p.changed(deb, now: 12)
  check("give-no-rearm-after-the-debounce", !p.tabOn && p.hold(deb) == nil && p.failure(deb) == nil)
  // Secure Input stuck in the background while the given app is in front (the stuck fallback).
  p.secureStuck = true
  let stuck = Mac(front: orca, holders: [999], debounced: nil)
  p.changed(stuck, now: 13)
  check("give-no-rearm-through-the-stuck-fallback", !p.tabOn && !S.wantTab(p.inputs(stuck)))
  p.secureStuck = false
  let triesBefore = p.tries
  for k in 0..<30 { p.read(k % 2 == 0 ? Mac(front: orca, holders: [], debounced: nil) : deb, now: 14 + Double(k)); p.evaluate(deb) }
  check("give-no-rearm-on-new-reads-or-episodes", !p.tabOn && p.cards == 1 && p.tries == triesBefore && !S.wantTab(p.inputs(deb)))
  var held = S.Inputs(); held.frontDeclined = true; held.held = true
  check("give-keeps-a-hold-already-in-progress-until-let-go", S.wantTab(held))
  var noHold = S.Inputs(); noHold.frontDeclined = true; noHold.secureStuck = true
  check("give-core-rule", !S.wantTab(noHold) && !S.frontEligible({ var i = noHold; i.secureFront = true; return i }()))
  check("give-does-not-pass-to-a-new-process", !p.consents.gaveBack(orcaRelaunched))
  // A new explicit choice: the overlay switched off and on.
  p.enabled = false; p.refresh(deb, now: 50)
  p.enabled = true; p.refresh(deb, now: 51)
  check("off-and-on-is-a-new-choice", !p.consents.gaveBack(orca) && p.hold(deb) == .prompt)
  var stale = approved()
  check("give-on-a-stale-card-does-nothing", !stale.give(orcaFront(other), orca, now: 1) && stale.consents.allows(orca))
}
do {
  // "Keep Tab with Master" and closing the card: the card goes, consent and auto recovery stay.
  var p = approved()
  p.read(Mac(front: orca, holders: [], debounced: nil), now: 10)
  let m = orcaFront(debounced: false)
  p.read(m, now: 10.5)
  p.evaluate(m)
  check("keep-or-close-keeps-consent", p.cards == 1 && p.consents.allows(orca) && p.hold(m) == .overlay)
  p.read(Mac(front: orca, holders: [], debounced: nil), now: 20)
  p.read(m, now: 20.5)
  p.evaluate(m)
  check("keep-or-close-keeps-auto-recovery", p.cards == 2 && p.hold(m) == .overlay)
}

print(fails == 0 ? "tab-consent: all passed" : "tab-consent: \(fails) FAILED")
exit(fails == 0 ? 0 : 1)
