import Cocoa
import Carbon.HIToolbox

// Hold Tab over Signal or 1Password WITHOUT Master seeing either (Signal: the developer, 17 Oct 2026. 1Password:
// The developer, 7 Nov 2026, V1.40). While either is in front the keyboard tap is OFF, so macOS gives Master none of their keys.
// Instead Master asks macOS for ONE system hotkey: plain Tab, no modifiers. macOS itself does the
// matching, so all Master ever learns is "Tab went down" and "Tab came up". Every other key,
// Shift+Tab and every shortcut go straight to the app and never reach Master. Master never reads which app
// it is beyond Protected's bundle id check, nor its window titles, screen, audio or network.
// Hold Tab = the list while held (pinned, or kept by "Tab keeps the list open": Tab closes it), Esc closes it.
// The one cost: a quick Tab tap no longer reaches the app (in 1Password it no longer moves to the next
// field; Shift+Tab still moves back). Master cannot hand it back without typing into the app, which the
// golden rule forbids. Tab + a key and the / then . chord do not work there (they need the tap). The
// list never takes the keyboard over either app.
// Esc is grabbed the same way while the list is up over 1Password or Signal (failsafe parity).
//
// V1.44 (the developer, 9 Nov 2026: "open on ANY app, even 1Password and Signal on the PUBLIC release"), rules in
// SafePeekCore.swift: the hotkey now also arms while Master is locked or signed out (a hold asks for Touch ID or shows
// the card with Sign in, as over any other app), whichever open key is chosen (Right Option cannot be seen over
// them, so plain Tab opens Master there), and while macOS Secure Input is stuck on in the background (the tap hears
// nothing then, over every app). Over a normal app a quick tap is sent on, so Tab still moves between fields.
//
// V1.47 Tab overlay shortcuts (OpenKeysCore.swift): once someone changes the list, the hold keys armed here are the
// list's hold keys that a hotkey may grab (Tab and the F keys, never a key that types), and every combo in the list
// (Control Option Space) is a hotkey all the time, over every app, so the keyboard tap never reads a combo. Chords and
// modifier holds need the tap, so they never work over 1Password or Signal. Nobody who never changed the list sees
// any difference: plain Tab, as before.
//
// V1.58 (the developer, 13 Nov 2026): two rules, one per account, in BuildRules.swift. Everyone except the developer: all of the above.
// The developer's account: never armed over 1Password or Signal (no hold key, no combo, no Esc), and a list left up (pinned,
// Keep overlay) goes away when one of them comes to the front (TabWatch.protectedChanged). Why friends still could not
// open Master over Signal before V1.58: see SafePeekCore.swift (a typing flag left over while the list was hidden).
// Master 1.71: "The developer's account" above now means "a build that says off" (the developer's own build, for every account), and
// "everyone else" means "a build that says on" (the G Squad build, the developer's account too). BuildRules.now decides.
// Master 1.90 (the developer, 13 Dec 2026): "Use Tab with Master" is remembered for that running process (SafePeekCore.FrontConsents,
// memory only), a Tab hotkey macOS refused is asked for again at a bounded rate (SafePeekCore.HotkeyRetry), and an
// approved app that interrupts again gets Hold Tab back by itself, told once per episode (TabBlocked's restored card).
final class SafePeek {
  static let shared = SafePeek()
  weak var app: App?
  /// Hold keys armed now, by key code (Tab is hotkey id 1 as before; any other key is 1000 + its code).
  private var holdRefs: [Int: EventHotKeyRef] = [:]
  private var escRef: EventHotKeyRef?
  /// V1.47: the list's combos, hotkey ids 3000 + their place in the list.
  private var comboRefs: [EventHotKeyRef] = []
  private var comboSig = ""
  /// Lists whose refused combos were already logged (V1.58: on the developer's account the combos are dropped while 1Password or
  /// Signal is in front and taken back after; a line then would write down when they were used).
  private var comboLogged: Set<String> = []
  /// V1.47: why each combo could not be registered (its place in the list), for Settings ("taken by another app").
  private(set) var comboTaken: Set<Int> = []
  /// V1.47: Settings is recording a new shortcut: no combo fires (it would close the list mid recording).
  var recording = false { didSet { if oldValue != recording { refresh() } } }
  /// Which hold key is down (SafePeek follows one at a time).
  private var downCode = OpenKeysCore.TAB
  private var handler: EventHandlerRef?
  private var down = false      // Tab is physically held (macOS repeats "pressed" while held)
  private var showing = false   // this hold brought the list up
  private var timer: Timer?
  private static let sig: OSType = 0x5053_5450   // "PSTP"
  var armed: Bool { !holdRefs.isEmpty || !testHolds.isEmpty }
  var escArmed: Bool { escRef != nil || testEsc }
  /// Self test copies only pretend to register (a real hotkey would take Tab from the developer's apps).
  private var testHolds: Set<Int> = [], testEsc = false
  /// Self test: how many combos a test copy pretended to register.
  private(set) var testCombos = 0
  /// Self test only: the result of the last RegisterEventHotKey call.
  private(set) var lastStatus: OSStatus = noErr
  /// Secure Input stuck on in the background (SecureInput.swift tells, debounced). Main thread.
  var secureStuck = false { didSet { if oldValue != secureStuck { refresh() } } }
  typealias FrontApp = SafePeekCore.FrontApp
  var secureFrontPID: Int32? { didSet { if oldValue != secureFrontPID { foregroundChanged() } } }
  /// Master 1.90: approvals and give backs per running process (memory only, never saved).
  private var consents = SafePeekCore.FrontConsents()
  /// Master 1.90: a refused Tab hotkey, asked for again at a bounded rate (it used to be tried once per app until focus moved).
  private var retry = SafePeekCore.HotkeyRetry()
  private var retryTimer: Timer?
  private var retryTimerAt: Double?
  private var lastEnabled: Bool?
  private var lastSeenTarget: FrontApp?
  private var observing = false
  private var registeredFront: FrontApp?
  private var frontPress: (app: FrontApp, action: SafePeekCore.FrontHold)?
  /// Tab is held right now, seen by the hotkey (TabBlocked leaves the hold to it then).
  var isDown: Bool { down }
  /// A quick tap is being sent on to a normal app: the hotkey is off until it has gone by.
  private var passingOn = false
  /// Self test: how many quick taps were sent on (a test copy never sends a key).
  private(set) var testPassed = 0
  /// Self test: what the last hold did.
  private(set) var lastHold: SafePeekCore.HoldAction?
  /// Self test only: whether the app in front holds Secure Input, in place of asking macOS. A test copy runs on the developer's
  /// real Mac, whose front app can really hold it (the lock screen did during the 1.88 run on 11 Dec 2026), so the
  /// simulated "stuck in the background" hold would wait for a front holder that is not part of the test.
  var testFrontHolds: Bool?
  private let postQ = DispatchQueue(label: "ps.safepeek.post", qos: .userInteractive)

  func start() {
    guard handler == nil else { return }
    var types = [EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed)),
                 EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyReleased))]
    InstallEventHandler(GetEventDispatcherTarget(), { _, event, _ in
      guard let event else { return OSStatus(eventNotHandledErr) }
      var id = EventHotKeyID()
      GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil,
                        MemoryLayout<EventHotKeyID>.size, nil, &id)
      guard id.signature == SafePeek.sig else { return OSStatus(eventNotHandledErr) }
      SafePeek.shared.hit(id.id, pressed: GetEventKind(event) == UInt32(kEventHotKeyPressed))
      return noErr
    }, types.count, &types, nil, &handler)
    if !observing {
      observing = true
      // Master 1.90: an approval ends with its process. No log line (a quit of 1Password or Signal is never written down).
      NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didTerminateApplicationNotification, object: nil,
                                                        queue: .main) { n in
        guard let a = n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
        SafePeek.shared.appQuit(pid: a.processIdentifier)
      }
    }
    refresh()
  }

  private func inputs() -> SafePeekCore.Inputs? {
    guard let app else { return nil }
    let w = TabWatch.shared
    let front = frontTarget
    let inFront = foreground
    let secureHere = front != nil
    let frontPID = NSWorkspace.shared.frontmostApplication?.processIdentifier
    let waitingForFront = frontPID != nil && frontPID == SecureInputWatch.shared.holder?.pid && SecureInputWatch.isOn()
    return SafePeekCore.Inputs(protectedFront: Protected.front, secureStuck: secureStuck, enabled: w.enabled,
                               triggerKey: w.triggerKey, kept: app.kept, editing: w.editing, appActive: w.appActive,
                               frontIgnored: front.map { w.ignoredApps.contains($0.bundleID) } ?? w.frontIgnored,
                               held: down, passingOn: passingOn, shown: app.shown,
                               tabOverProtected: BuildRules.now.tabOverProtected,
                               secureFront: secureHere || waitingForFront,
                               frontHoldsTab: w.shortcutList.contains { $0.kind == .hold && $0.key == OpenKeysCore.TAB },
                               frontCanPost: secureHere && Self.canPostTab, frontPromptOn: TabBlocked.shared.on,
                               frontAllowed: secureHere && consents.allows(front),
                               frontDeclined: consents.gaveBack(inFront), sleepUp: app.sleepUp)
  }

  private static var canPostTab: Bool { AXIsProcessTrusted() && CGPreflightPostEventAccess() }

  private var foreground: FrontApp? {
    guard !Protected.front, let front = NSWorkspace.shared.frontmostApplication,
          front.processIdentifier != ProcessInfo.processInfo.processIdentifier,
          let id = front.bundleIdentifier, !id.isEmpty, !Protected.matches(id) else { return nil }
    return FrontApp(pid: front.processIdentifier, bundleID: id, launched: front.launchDate?.timeIntervalSinceReferenceDate)
  }

  /// Master 1.90: the debounced front holder as before, or an approved process that macOS's last read names as a holder.
  var frontTarget: FrontApp? {
    guard SecureInputWatch.isOn() else { return nil }
    return SafePeekCore.frontTarget(front: foreground, secureOn: true, debouncedPID: secureFrontPID,
                                    holderPIDs: SecureInputWatch.shared.lastHolderPIDs, consents: consents)
  }

  /// Master 1.90: approvals are no longer dropped here (focus turnover and Secure Input going off and on keep them for the
  /// same process). Only a hold in progress for an app that is no longer the target is cancelled, as before.
  func foregroundChanged(activatedPID: Int32? = nil) {
    let front = frontTarget
    lastSeenTarget = front
    consents.targetChanged(to: front)   // only an approval without a known launch time ends here (fail closed)
    let stillFront = activatedPID == nil || activatedPID == front?.pid
    if let press = frontPress, !stillFront || press.app != front {
      timer?.invalidate()
      frontPress = nil
      down = false
      if showing { showing = false; app?.hideOverlay(giveBack: false) }
    }
    refresh()
  }

  private var frontTabRegistered: Bool {
    registeredFront != nil && registeredFront == frontTarget && holdRefs[OpenKeysCore.TAB] != nil && handler != nil
  }

  func frontFailure(for target: FrontApp) -> SafePeekCore.FrontConsent? {
    guard target == frontTarget, let i = inputs(), SafePeekCore.frontEligible(i), !i.shown else { return nil }
    if !i.frontCanPost { return .permission }
    return retry.failing(.front(target)) ? .unavailable : nil
  }

  func allowFrontTab(_ target: FrontApp) -> SafePeekCore.FrontConsent {
    guard let i = inputs() else { return .changed }
    let current = frontTarget
    let eligible = SafePeekCore.frontEligible(i) && i.frontPromptOn && !i.shown &&
      !TabWatch.shared.ignoredApps.contains(target.bundleID) && SecureInputWatch.isHolder(target.pid)
    let decision = SafePeekCore.consent(target: target, current: current, eligible: eligible,
                                        canPost: i.frontCanPost, registered: frontTabRegistered)
    guard decision == .unavailable || decision == .allowed else { return decision }
    if decision == .unavailable { retry.expedite(); refresh() }
    guard frontTarget == target, SecureInputWatch.isHolder(target.pid) else { return .changed }
    guard frontTabRegistered else { return .unavailable }
    consents.grant(target)
    refresh()
    return .allowed
  }

  // MARK: Master 1.90, the approved process's lifecycle

  /// Every Secure Input read (SecureInputWatch, every 2 s while it is on, and once when it goes off): episodes are
  /// counted, and an approved app that holds it again is re armed at once (no debounce, no countdown).
  func secureRead(holders: [Int32]) {
    consents.keepLive { a in
      guard let r = NSRunningApplication(processIdentifier: a.pid), !r.isTerminated, r.bundleIdentifier == a.bundleID else { return false }
      return r.launchDate?.timeIntervalSinceReferenceDate == a.launched
    }
    consents.observe(holders: holders)
    if frontTarget != lastSeenTarget { foregroundChanged() }
  }

  /// A process quit: its approval and give back end with it (a later process with its PID is another process).
  func appQuit(pid: Int32) {
    consents.ended(pid: pid)
    if case .front(let t)? = retry.context, t.pid == pid { retry.cancel() }
    refresh()
  }

  /// The restored card is due for this app now (TabBlocked asks every second). Nothing is marked here: the episode
  /// counts as told only once the card is really on screen (restoreTold).
  func restoreToTell() -> FrontApp? {
    guard let app, !app.spotlightYielding, let i = inputs() else { return nil }
    let current = frontTarget
    guard let t = SafePeekCore.restoreToTell(target: current, current: current, inputs: i, registered: frontTabRegistered,
                                             consents: consents),
          SecureInputWatch.isHolder(t.pid) else { return nil }
    return t
  }

  /// The restored card for this app is on screen: this episode is told.
  func restoreTold(_ t: FrontApp) { consents.announced(t) }

  /// The restored card may stay up (or act) for this app: still the approved target in front, still armed.
  func restoredStillValid(_ t: FrontApp) -> Bool {
    guard let i = inputs(), frontTarget == t, consents.allows(t) else { return false }
    return SafePeekCore.frontHold(i) == .overlay
  }

  /// "Give Tab to {app}": rechecked first; Master releases its hotkey for that process and leaves Tab to it.
  func giveTab(_ t: FrontApp) -> Bool {
    guard restoredStillValid(t), !down else { return false }
    consents.give(t)
    masterLog("Master safepeek: Tab given back to the app in front, until a new choice (it quits, or the Tab overlay goes off and on)")
    refresh()
    return true
  }

  /// Registers or drops the two hotkeys to match the moment. Called on every change that matters.
  func refresh() {
    guard let app, var i = inputs() else { return }
    // Master 1.90: switching the Tab overlay on again is a new explicit choice: give backs end (approvals stay), and this
    // pass already sees that.
    if lastEnabled == false && i.enabled { consents.overlayOn(); i = inputs() ?? i }
    lastEnabled = i.enabled
    // `held` in the rules: never drop the key while it is held.
    let w = TabWatch.shared
    var holds = OpenKeysCore.blindHolds(w.shortcutList, legacy: w.customList == nil)
    let why = SafePeekCore.blind(i)
    if why == .secureFront { holds = holds.filter { $0 == OpenKeysCore.TAB } }   // Master 1.70: only Tab, only to see a hold
    let spotlight = app.spotlightYielding
    var want = Set(!spotlight && SafePeekCore.wantTab(i) ? holds : [])
    if let shortcut = app.spotlightShortcut { want = want.filter { !shortcut.matchesCarbon(key: $0, modifiers: 0) } }
    if down { want.insert(downCode) }
    let target = frontTarget
    registeredFront = why == .secureFront && want.contains(OpenKeysCore.TAB) ? target : nil
    for code in Set(holdRefs.keys).union(testHolds).subtracting(want) { hold(code, on: false) }
    // Master 1.90: a refused registration is asked for again at a bounded rate (HotkeyRetry) while it is still wanted for
    // the same app or reason, never on every refresh. Over 1Password or Signal nothing changes (no retry book there).
    let ctx: SafePeekCore.HotkeyRetry.Context? = want.isEmpty ? nil :
      why == .secureFront ? target.map { .front($0) } : why == .secureInput ? .stuck : nil
    let missing = want.filter { holdRefs[$0] == nil && !testHolds.contains($0) }
    let now = CACurrentMediaTime()
    if !missing.isEmpty, ctx.map({ retry.mayTry($0, now: now) }) ?? true {
      let quiet = ctx.map { retry.failing($0) } ?? false
      for code in missing {
        if why == .secureFront {
          guard target != nil else { continue }
          if handler != nil { hold(code, on: true, quiet: quiet) }
        } else {
          hold(code, on: true, quiet: quiet)
        }
      }
      if let ctx {
        let ok = why == .secureFront ? frontTabRegistered : missing.allSatisfy { holdRefs[$0] != nil || testHolds.contains($0) }
        if let n = retry.record(ctx, ok: ok, now: now) { masterLog(SafePeekCore.retryLog(n)) }
        if case .front(let t) = ctx { consents.hotkey(t, ok: ok) }
      }
    } else if missing.isEmpty, let ctx, retry.failing(ctx) {
      if let n = retry.record(ctx, ok: true, now: now) { masterLog(SafePeekCore.retryLog(n)) }
      if case .front(let t) = ctx { consents.hotkey(t, ok: true) }
    }
    if ctx == nil, retry.context != nil { retry.cancel() }
    scheduleRetry()
    combos(w.customList.map { OpenKeysCore.Plan($0).combos } ?? [], spotlight: app.spotlightShortcut,
           on: !spotlight && SafePeekCore.wantCombos(enabled: w.enabled, recording: recording, protectedFront: Protected.front,
                                       tabOverProtected: i.tabOverProtected))
    hotkey(&escRef, on: !spotlight && app.spotlightShortcut?.matchesCarbon(key: kVK_Escape, modifiers: 0) != true &&
                          SafePeekCore.wantEsc(protectedFront: Protected.front, secureStuck: secureStuck, shown: app.shown,
                                             tabOverProtected: i.tabOverProtected),
           key: kVK_Escape, id: 2)
    // One line when it arms or drops for Secure Input. Golden rule: never a line for 1Password or Signal coming to
    // the front or going (that would write down WHEN they were used), so those changes are not logged at all.
    let forSecure: SafePeekCore.Blind? = armed && !Protected.front && (why == .secureInput || why == .secureFront) ? why : nil
    if forSecure != loggedSecure {
      loggedSecure = forSecure
      masterLog(SafePeekCore.logLine(armed: forSecure != nil, why: forSecure))
    }
  }
  private var loggedSecure: SafePeekCore.Blind?

  /// One timer for the next retry, if one waits. It only calls refresh, which rechecks everything first (Overlay Off,
  /// 1Password or Signal in front, the same process still the target) and cancels the retry when it is not wanted.
  private func scheduleRetry() {
    guard let at = retry.due else {
      retryTimer?.invalidate(); retryTimer = nil; retryTimerAt = nil
      return
    }
    if retryTimerAt == at, retryTimer?.isValid == true { return }
    retryTimer?.invalidate()
    retryTimerAt = at
    let t = Timer(timeInterval: max(0.05, at - CACurrentMediaTime()), repeats: false) { [weak self] _ in
      guard let self else { return }
      self.retryTimer = nil; self.retryTimerAt = nil
      self.refresh()
    }
    t.tolerance = 0.1
    RunLoop.main.add(t, forMode: .common)
    retryTimer = t
  }

  private static func holdId(_ code: Int) -> UInt32 { code == OpenKeysCore.TAB ? 1 : UInt32(1000 + code) }
  private func hold(_ code: Int, on: Bool, quiet: Bool = false) {
    if app?.selfTest == true { if on { testHolds.insert(code) } else { testHolds.remove(code) }; return }
    var ref = holdRefs[code]
    hotkey(&ref, on: on, key: code, id: SafePeek.holdId(code), quiet: quiet)
    holdRefs[code] = ref
  }
  /// V1.47: the list's combos, all registered or all dropped (re-registered only when the list changes).
  private func combos(_ list: [OpenKeysCore.Shortcut], spotlight: SpotlightShortcut?, on: Bool) {
    let claimed = list.firstIndex { spotlight?.matchesCarbon(key: $0.key, modifiers: OpenKeysCore.carbonMods($0.mods ?? [])) == true }
    let sig = on ? OpenKeysCore.encode(list) + ":\(claimed ?? -1)" : ""
    guard sig != comboSig else { return }
    comboSig = sig
    comboRefs.forEach { UnregisterEventHotKey($0) }
    comboRefs = []
    comboTaken = []
    if app?.selfTest == true { testCombos = on ? list.count - (claimed == nil ? 0 : 1) : 0; return }
    guard on else { return }
    defer { comboLogged.insert(sig) }
    for (n, c) in list.enumerated() {
      if n == claimed { comboTaken.insert(n); continue }
      var ref: EventHotKeyRef?
      let st = RegisterEventHotKey(UInt32(c.key), OpenKeysCore.carbonMods(c.mods ?? []), EventHotKeyID(signature: SafePeek.sig, id: UInt32(3000 + n)),
                                   GetEventDispatcherTarget(), 0, &ref)
      if st == noErr, let ref { comboRefs.append(ref) }
      else {
        comboTaken.insert(n)
        if !comboLogged.contains(sig) { masterLog("Master safepeek: combo \(n + 1) not registered (\(st)), another app may use it") }
      }
    }
  }

  private func hotkey(_ ref: inout EventHotKeyRef?, on: Bool, key: Int, id: UInt32, quiet: Bool = false) {
    if app?.selfTest == true { if id == 2 { testEsc = on }; return }
    if on, ref == nil {
      lastStatus = RegisterEventHotKey(UInt32(key), 0, EventHotKeyID(signature: SafePeek.sig, id: id),
                                       GetEventDispatcherTarget(), 0, &ref)
      if lastStatus != noErr { ref = nil; if !quiet { masterLog("Master safepeek: hotkey \(id) not registered (\(lastStatus)), another app may hold plain \(id == 1 ? "Tab" : id == 2 ? "Esc" : "key \(key)") as a shortcut") } }
    } else if !on, let r = ref {
      UnregisterEventHotKey(r)
      ref = nil
    }
  }

  func hit(_ id: UInt32, pressed: Bool) {
    guard let app else { return }
    if app.spotlightYielding && pressed { return }
    if id == 2 { if pressed { app.escKey() }; return }
    if id >= 3000 { if pressed { combo(app) }; return }
    let code = id == 1 ? OpenKeysCore.TAB : Int(id) - 1000
    if pressed {
      if down { return }        // the key repeating while held
      if let target = registeredFront {
        guard code == OpenKeysCore.TAB else { return }
        // If Secure Input just ended, retain the quick Tab for the same app and release the stale hotkey.
        if target != frontTarget { passOn(code, to: target); return }
        guard frontTabRegistered, let i = inputs(),
              let action = SafePeekCore.frontHold(i) else { return }
        frontPress = (target, action)
      }
      down = true
      downCode = code
      if app.shown {            // already up (pinned or kept): Tab puts it away
        if !app.kept { app.hideOverlay(giveBack: frontPress == nil) }
        return
      }
      timer = Timer(timeInterval: frontPress?.action == .prompt ? TabBlockedCore.holdFor : HOLD_SECONDS, repeats: false) { [weak self] _ in
        guard let self, self.down, !app.shown, !app.spotlightYielding else { return }
        if let press = self.frontPress {
          guard self.frontTabRegistered, let i = self.inputs(),
                SafePeekCore.canFinish(press.action, target: press.app, current: self.frontTarget, inputs: i),
                SecureInputWatch.isHolder(press.app.pid) else { return }
          if press.action == .prompt { TabBlocked.shared.sawHold(signal: "hotkey"); return }
          self.held(app, takeKeyboard: false)
          return
        }
        // An old background registration can still receive a press before the front holder is observed.
        if self.secureStuck, let front = self.foreground, self.frontHolds(front.pid) { return }
        self.held(app)
      }
      RunLoop.main.add(timer!, forMode: .common)
    } else {
      guard code == downCode else { return }   // another hold key let go while this one is held
      let wasDown = down
      let front = frontPress?.app
      frontPress = nil
      down = false
      let quick = timer?.isValid == true   // let go before the hold time: a tap, not a hold
      timer?.invalidate()
      if showing {
        showing = false
        // Tab keeps the list open: it stays up (pinned) over Signal too, without the keyboard; the next
        // press of Tab puts it away (a tap never reaches Signal from here anyway).
        let w = TabWatch.shared
        w.mu.lock()
        if !w.pinned && w.stays && !app.kept { w.pinned = true }
        let keep = w.pinned
        w.mu.unlock()
        if !keep { app.hideOverlay(giveBack: front == nil) }
      } else if wasDown && quick && !app.spotlightYielding && SafePeekCore.passOnTap(protectedFront: Protected.front) {
        passOn(code, to: front)
        return                  // passOn refreshes once the Tab has gone by
      }
      refresh()
    }
  }

  /// V1.47: a combo from the Tab overlay shortcuts list was pressed (macOS matched it, Master read no key). Up: it goes
  /// (unless Keep overlay holds it). Down: as a hold of Tab, then it stays open (pinned) like Open list, so letting go
  /// of the keys does not close it; the combo again, Tab or Esc puts it away.
  private func combo(_ app: App) {
    if app.shown { if !app.kept { app.hideOverlay() }; return }
    if Protected.front && !BuildRules.now.tabOverProtected { return }   // The developer's account: never over them (V1.58)
    let a = SafePeekCore.onHold(unlocked: app.vaultUnlocked, locked: TouchLock.cachedLocked,
                                askingTouchID: TouchLock.isAsking, sleepUp: app.sleepUp)
    lastHold = a
    switch a {
    case .showList:
      let w = TabWatch.shared
      w.mu.lock(); w.pinned = true; w.mu.unlock()
      app.showOverlay()
    case .askTouchID:
      TabWatch.shared.noteOnce("Master tab: a shortcut pressed while Master is locked, asking for Touch ID")
      app.touchUnlock()
    case .showCard:
      TabWatch.shared.noteOnce("Master tab: a shortcut pressed while Master is signed out or still opening, showing the pop-up")
      app.showPopup(asked: true)
    case .nothing:
      if app.sleepUp { app.showOverlay() }   // it refuses and logs why (Wake up first)
    }
  }

  private func frontHolds(_ pid: Int32) -> Bool {
    if app?.selfTest == true, let t = testFrontHolds { return t }
    return SecureInputWatch.isHolder(pid)
  }

  /// Tab held for the hold time: the same as the keyboard tap does over any other app.
  private func held(_ app: App, takeKeyboard: Bool = true) {
    if Protected.front && !BuildRules.now.tabOverProtected { return }   // The developer's account: never over them (V1.58)
    let a = SafePeekCore.onHold(unlocked: app.vaultUnlocked, locked: TouchLock.cachedLocked,
                                askingTouchID: TouchLock.isAsking, sleepUp: app.sleepUp)
    lastHold = a
    switch a {
    case .showList:
      showing = true
      app.showOverlay(takeKeyboard: takeKeyboard)
    case .askTouchID:
      TabWatch.shared.noteOnce("Master tab: Tab held while Master is locked, asking for Touch ID")
      app.touchUnlock()
    case .showCard:
      TabWatch.shared.noteOnce("Master tab: Tab held while Master is signed out or still opening, showing the pop-up")
      app.showPopup(asked: true)
    case .nothing:
      if app.sleepUp { app.showOverlay() }   // it refuses and logs why (Wake up first)
    }
  }

  /// A quick tap over a normal app (Secure Input stuck on): the Tab goes on to the app, as the keyboard tap sends
  /// it on. The hotkey is dropped first so it cannot catch this Tab again, and comes back once it has gone by.
  /// Never over 1Password or Signal (the golden rule: Master never types into them).
  private func passOn(_ code: Int = OpenKeysCore.TAB, to front: FrontApp? = nil) {
    guard !Protected.front else { refresh(); return }
    passingOn = true
    refresh()                   // drops the Tab hotkey (passingOn)
    if app?.selfTest == true { testPassed += 1 }
    else if let front {
      let w = TabWatch.shared
      if SafePeekCore.canReturnTap(to: front, current: foreground, canPost: Self.canPostTab,
                                   excluded: w.appActive || w.ignoredApps.contains(front.bundleID)) {
        // Only the plain Tab that the hotkey caught, targeted to the same process.
        for down in [true, false] {
          let event = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(OpenKeysCore.TAB), keyDown: down)
          event?.flags = []
          event?.setIntegerValueField(.eventSourceUserData, value: MAGIC)
          event?.postToPid(front.pid)
        }
      }
    } else {
      postQ.async {
        guard !Protected.front else { return }
        let src = CGEventSource(stateID: .hidSystemState)
        for d in [true, false] {
          guard let ev = CGEvent(keyboardEventSource: src, virtualKey: CGKeyCode(code), keyDown: d) else { continue }
          ev.flags = []
          ev.setIntegerValueField(.eventSourceUserData, value: MAGIC)   // the keyboard tap lets it through
          ev.post(tap: .cgSessionEventTap)
        }
      }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
      guard let self else { return }
      self.passingOn = false
      self.refresh()
    }
  }
}
