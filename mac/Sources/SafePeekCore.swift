import Foundation

// SafePeek's rules (V1.44, the developer, 9 Nov 2026: "Make it so the Master app can open on ANY app, even 1Password and Signal on
// the PUBLIC release. My G Squad friend just complained he can't open Master app while over Signal messenger."). Plain
// values only, so tests/safepeek-test.swift can check every case without macOS. SafePeek.swift asks macOS.
//
// The keyboard tap is "blind" in two cases, and SafePeek's one plain Tab hotkey stands in for it there:
//  - 1Password or Signal is in front: the tap is switched OFF on purpose (the golden rule).
//  - macOS Secure Input is stuck on (left on by the lock screen or an app in the background): macOS hands the tap
//    no keys at all, so holding Tab did nothing, silently, in every app.
// A hotkey needs no keys read: macOS does the matching and tells Master only "Tab went down" and "Tab came up".
//
// What was silent before V1.44, and is not any more:
//  - Master locked (Touch ID) or signed out: over 1Password or Signal the hotkey was not even armed. Now a hold asks for
//    Touch ID, or shows the "Master is active" card with Sign in, like a hold over any other app.
//  - "Hold Right Option" chosen: Right Option needs the tap (there is no hotkey for a modifier alone), so over
//    1Password or Signal nothing could open Master. Now a hold of plain Tab opens it there too.
//  - Secure Input stuck on: the hotkey is armed while it lasts.
//
// V1.58 (the developer, 13 Nov 2026), two rules, one per account (BuildRules.swift):
//  - Everyone except the developer: armed over 1Password and Signal, as above.
//  - the developer: never armed over them (tabOverProtected false). Secure Input stuck does not change that while one of them
//    is in front.
// Master 1.71: `tabOverProtected` is the BUILD's answer (Profile.allows): true in the G Squad build for every account,
// The developer's too; false in the developer's own build for every account. The rules here did not change, only who decides the input.
// And the cause of "Tab still does not open over Signal" on the public build: `editing` (typing in the floating list)
// stayed true after the list had gone, because the page can say "a screen is open" (G Squad, Fitness, Dimension X,
// Brief and the others send {type:"dimx"}, a box sends {type:"edit"}) while the list is hidden, for example a screen
// reopening itself. The keyboard tap only counts `editing` while the list is shown (main.swift), so Tab kept working
// over every normal app, but SafePeek counted it always and dropped the hotkey: over 1Password and Signal nothing
// opened Master, silently. Now `editing` only counts while the list is shown, as in the tap.
//
// In a frontmost Secure Input app, plain Tab offers the blocked card first. An explicit opt-in permits the overlay
// for that app while it remains in front and holds Secure Input. A quick tap can still be sent to the same app.
//
// Master 1.90 (the developer, 13 Dec 2026: Orca kept taking Hold Tab away and asking again). The opt-in is now remembered for that
// one running process (FrontConsents), in memory only: switching away and back, or Secure Input going off and on, no
// longer asks again. It ends when the process quits or Master quits. A new process, or a reused PID with another launch
// time, is asked again. A Tab hotkey macOS would not register is tried again by itself at a bounded rate
// (HotkeyRetry). When an approved app interrupts again later and Master restores Hold Tab by itself, one card per episode
// says so, with "Give Tab to {app}" (Master leaves Tab to that process until a new explicit choice) and "Keep Tab with Master".
enum SafePeekCore {
  /// Why the keyboard tap cannot see Tab right now. nil: it can, SafePeek stays out of the way.
  enum Blind: String, Equatable { case protected, secureInput, secureFront }

  static func blind(protectedFront: Bool, secureStuck: Bool, secureFront: Bool = false) -> Blind? {
    if protectedFront { return .protected }
    if secureFront { return .secureFront }
    if secureStuck { return .secureInput }
    return nil
  }

  struct Inputs: Equatable {
    var protectedFront = false
    /// Secure Input is on and held by an app that is NOT in front (SecureInputCore.stuck), for a moment.
    var secureStuck = false
    /// Tab overlay switched on in Settings.
    var enabled = true
    /// "tab" or "rightOption".
    var triggerKey = "tab"
    /// Keep overlay ticked: the list stays up and Tab is the app's again.
    var kept = false
    /// Typing in the floating list: Tab moves between its boxes.
    var editing = false
    /// Master's own Sign in window is in front (it holds Secure Input itself while you type the passphrase).
    var appActive = false
    /// The app in front is on Master's "ignore Tab here" list (never 1Password or Signal: they cannot be picked).
    var frontIgnored = false
    /// Tab is physically held right now (never drop the hotkey mid hold).
    var held = false
    /// A Tab Master just sent on (a quick tap over a normal app): the hotkey stays off until it has gone by.
    var passingOn = false
    /// The list is on screen now. `editing` only counts then (a flag left over while hidden must not disarm Tab).
    var shown = false
    /// This account may open Master over 1Password and Signal (BuildRules: false for the developer, true for everyone else).
    var tabOverProtected = true
    /// The current foreground app is also the Secure Input holder.
    var secureFront = false
    var frontHoldsTab = true
    var frontCanPost = true
    var frontPromptOn = true
    var frontAllowed = false
    /// Master 1.90: the app in front (whatever holds Secure Input) was given Tab back ("Give Tab to {app}"): Master leaves Tab
    /// to it, no hold key for any reason (not the stuck fallback either), no card.
    var frontDeclined = false
    var sleepUp = false
  }

  /// The blind case for these inputs.
  static func blind(_ i: Inputs) -> Blind? { blind(protectedFront: i.protectedFront, secureStuck: i.secureStuck, secureFront: i.secureFront) }

  /// Whether the plain Tab hotkey is armed.
  static func wantTab(_ i: Inputs) -> Bool {
    if i.held { return true }
    if i.frontDeclined { return false }   // Master 1.90: Tab given back to the app in front: no hold key there, for any reason
    guard let why = blind(i) else { return false }
    guard i.enabled, !i.kept, !(i.editing && i.shown), !i.passingOn else { return false }
    switch why {
    case .protected:
      // The developer's account: never over them. Everyone else: any chosen key (Right Option cannot be seen over them, so
      // plain Tab is the way in there).
      return i.tabOverProtected
    case .secureInput:
      // Master's own Sign in window and apps on the ignore list keep their Tab.
      return !i.appActive && !i.frontIgnored
    case .secureFront:
      return frontHold(i) != nil
    }
  }

  /// One running process. Master 1.90: `launched` (NSRunningApplication.launchDate) tells a reused PID from the process
  /// that had it before, so an approval never passes to another process.
  struct FrontApp: Equatable {
    let pid: Int32
    let bundleID: String
    let launched: Double?
    init(pid: Int32, bundleID: String, launched: Double? = nil) {
      self.pid = pid
      self.bundleID = bundleID
      self.launched = launched
    }
  }

  /// Master 1.90: the app in front that SafePeek treats as holding Secure Input. The debounced holder (SecureInputWatch,
  /// TabBlockedCore.frontAfter) as before; an approved process needs no debounce when focus or Secure Input comes back:
  /// macOS's last read naming it as a holder is enough (the press and the end of the hold still check it live).
  static func frontTarget(front: FrontApp?, secureOn: Bool, debouncedPID: Int32?, holderPIDs: [Int32],
                          consents: FrontConsents) -> FrontApp? {
    guard let front, secureOn else { return nil }
    if front.pid == debouncedPID { return front }
    if consents.allows(front) && holderPIDs.contains(front.pid) { return front }
    return nil
  }

  /// Master 1.90: "Use Tab with Master", remembered per running process, in memory only (never saved, gone when Master quits).
  /// - Lasts through focus turnover and Secure Input going off and on for that same process.
  /// - Identity is the exact process: PID, bundle id AND launch time. It ends when the process quits (`ended`, and
  ///   `keepLive` drops any that is no longer that live instance). A reused PID is another process: asked again.
  /// - No launch time known: fail closed. The approval is `transient` and lasts only while that app stays the target,
  ///   as before Master 1.90 (`targetChanged`); after any transition it is asked again. Two unknown launch times never match.
  /// - Never 1Password or Signal (they never get this far, and are refused here too).
  /// - Episodes: an approved process that is seen losing Hold Tab (a Secure Input read without it holding it, or its
  ///   Tab hotkey refused by macOS) and then getting it back (holding it again, or registered again) starts a new
  ///   episode, however quickly. One card per episode (`pending`, then `announced` once the card is really on screen).
  ///   Reads, focus changes and re registrations inside one episode never start another.
  /// - "Give Tab to {app}" (`give`): the approval is revoked and Master leaves Tab to that process (no hold key for any
  ///   reason, no card) until a new explicit choice: the process quits, Master quits, or the Tab overlay is switched off
  ///   and on (`overlayOn`).
  struct FrontConsents: Equatable {
    static let most = 16
    struct Entry: Equatable {
      let app: FrontApp
      /// This episode was told (its card was presented), or it began with the opt in itself.
      var announced = true
      /// A read showed it not holding Secure Input: the episode ended, the next hold starts a new one.
      var lostHold = false
      /// macOS refused its Tab hotkey: the episode ended, the next registration starts a new one.
      var lostHotkey = false
    }
    private(set) var approved: [Entry] = []
    private(set) var transient: FrontApp?
    private(set) var given: [FrontApp] = []

    func allows(_ a: FrontApp?) -> Bool {
      guard let a, !Protected.matches(a.bundleID) else { return false }
      if a.launched == nil { return transient == a }
      return approved.contains { $0.app == a }
    }
    func gaveBack(_ a: FrontApp?) -> Bool {
      guard let a else { return false }
      return given.contains { $0.pid == a.pid && $0.bundleID == a.bundleID && $0.launched == a.launched }
    }
    /// The explicit opt in. The episode it was given in needs no card.
    mutating func grant(_ a: FrontApp) {
      guard !Protected.matches(a.bundleID) else { return }
      approved.removeAll { $0.app.pid == a.pid }
      given.removeAll { $0.pid == a.pid }
      if a.launched == nil { transient = a; return }
      if transient?.pid == a.pid { transient = nil }
      approved.append(Entry(app: a))
      if approved.count > Self.most { approved.removeFirst(approved.count - Self.most) }
    }
    /// The target changed (focus, Secure Input, the holder). Only a transient approval ends here.
    mutating func targetChanged(to t: FrontApp?) {
      if let a = transient, a != t { transient = nil }
    }
    /// "Give Tab to {app}".
    mutating func give(_ a: FrontApp) {
      approved.removeAll { $0.app.pid == a.pid }
      if transient?.pid == a.pid { transient = nil }
      given.removeAll { $0.pid == a.pid }
      given.append(a)
      if given.count > Self.most { given.removeFirst(given.count - Self.most) }
    }
    /// The process quit: its approval and its give back go with it.
    mutating func ended(pid: Int32) {
      approved.removeAll { $0.app.pid == pid }
      given.removeAll { $0.pid == pid }
      if transient?.pid == pid { transient = nil }
    }
    /// Keeps only processes that are still that exact live instance (`live` asks macOS).
    mutating func keepLive(_ live: (FrontApp) -> Bool) {
      approved.removeAll { !live($0.app) }
      given.removeAll { !live($0) }
      if let a = transient, !live(a) { transient = nil }
    }
    /// The Tab overlay was switched on again: a new explicit choice, so every give back ends (approvals stay).
    mutating func overlayOn() { given.removeAll() }
    /// One Secure Input read (every 2 s while it is on, and the first read once it is off): who holds it now.
    mutating func observe(holders: [Int32]) {
      for i in approved.indices {
        if holders.contains(approved[i].app.pid) {
          if approved[i].lostHold { approved[i].lostHold = false; approved[i].announced = false }
        } else {
          approved[i].lostHold = true
        }
      }
    }
    /// The result of asking macOS for this app's Tab hotkey. Only a refusal ends an episode (a drop on focus change
    /// is Master's own choice, not a loss).
    mutating func hotkey(_ a: FrontApp, ok: Bool) {
      for i in approved.indices where approved[i].app == a {
        if !ok { approved[i].lostHotkey = true }
        else if approved[i].lostHotkey { approved[i].lostHotkey = false; approved[i].announced = false }
      }
    }
    /// An approved process in an episode that is still going and was not told yet.
    func pending(_ a: FrontApp?) -> Bool {
      guard let a else { return false }
      return approved.contains { $0.app == a && !$0.announced && !$0.lostHold && !$0.lostHotkey }
    }
    /// Its card was presented (only then: a busy or failed card keeps the notice for later in the same episode).
    mutating func announced(_ a: FrontApp) {
      for i in approved.indices where approved[i].app == a { approved[i].announced = true }
    }
  }

  /// Master 1.90: the success card ("Master restored Hold Tab in {app}") is due now: an approved app in front, in an episode not
  /// told yet, whose Tab hotkey macOS confirmed (`registered`), with the overlay hold armed for it and nothing else up.
  /// Never on a denied registration, Overlay Off, a protected app in front, a stale target or with the card switched off.
  static func restoreToTell(target: FrontApp?, current: FrontApp?, inputs i: Inputs, registered: Bool,
                            consents: FrontConsents) -> FrontApp? {
    guard let target, target == current, registered, i.frontPromptOn, !i.shown, !i.held,
          frontHold(i) == .overlay, consents.allows(target), consents.pending(target) else { return nil }
    return target
  }

  /// Master 1.90 (the developer: "keeps fighting back"): a hold hotkey macOS would not register is tried again by itself, while it
  /// is still wanted for the same app (or for Secure Input stuck in the background), at a bounded rate: 1, 2, 4 and
  /// 8 s, then every 10 s. Never a hot loop. One log line when it fails, one when it works again. Master never takes a
  /// hotkey from another app or changes a macOS control: it only asks macOS again. A new app or reason tries at once.
  struct HotkeyRetry: Equatable {
    enum Context: Equatable { case front(FrontApp), stuck }
    enum Note: Equatable { case failed, recovered(failures: Int) }
    static let delays: [Double] = [1, 2, 4, 8]
    static let slowest: Double = 10
    private(set) var context: Context?
    private(set) var failures = 0
    private(set) var nextAt = 0.0

    static func delay(afterFailures n: Int) -> Double {
      n <= 0 ? 0 : n <= delays.count ? delays[n - 1] : slowest
    }
    /// Whether Master may ask macOS now (a timer is a little early at times: 50 ms of slack).
    func mayTry(_ c: Context, now: Double) -> Bool { c != context || failures == 0 || now >= nextAt - 0.05 }
    /// The last try for this context failed (the card says "couldn't register").
    func failing(_ c: Context) -> Bool { c == context && failures > 0 }
    /// When the next try is due, nil when nothing waits.
    var due: Double? { failures > 0 ? nextAt : nil }
    /// The result of one try. Returns what to log, nil for nothing.
    mutating func record(_ c: Context, ok: Bool, now: Double) -> Note? {
      if c != context { context = c; failures = 0; nextAt = 0 }
      if ok {
        let n = failures
        failures = 0; nextAt = 0
        return n > 0 ? .recovered(failures: n) : nil
      }
      failures += 1
      nextAt = now + Self.delay(afterFailures: failures)
      return failures == 1 ? .failed : nil
    }
    /// Someone asked to try now ("Use Tab with Master" on the couldn't register card).
    mutating func expedite() { if failures > 0 { nextAt = 0 } }
    /// Not wanted any more (Overlay Off, another reason, nothing to arm): every retry stops.
    mutating func cancel() { self = HotkeyRetry() }
  }

  enum FrontHold: Equatable { case prompt, overlay }

  static func frontEligible(_ i: Inputs) -> Bool {
    blind(i) == .secureFront && i.enabled && i.frontHoldsTab && !i.sleepUp && !i.kept &&
      !(i.shown && i.editing) && !i.appActive && !i.frontIgnored && !i.frontDeclined
  }

  static func frontHold(_ i: Inputs) -> FrontHold? {
    guard frontEligible(i), i.frontCanPost, !i.passingOn else { return nil }
    if i.frontAllowed { return .overlay }
    return i.frontPromptOn ? .prompt : nil
  }

  static func canFinish(_ action: FrontHold, target: FrontApp, current: FrontApp?, inputs: Inputs) -> Bool {
    target == current && frontHold(inputs) == action
  }

  /// Approval is tied to the observed foreground holder, and requires an active Carbon registration.
  enum FrontConsent: Equatable { case changed, permission, unavailable, allowed }

  static func consent(target: FrontApp, current: FrontApp?, eligible: Bool, canPost: Bool, registered: Bool) -> FrontConsent {
    guard target == current, eligible else { return .changed }
    guard canPost else { return .permission }
    return registered ? .allowed : .unavailable
  }

  static func canReturnTap(to target: FrontApp, current: FrontApp?, canPost: Bool, excluded: Bool) -> Bool {
    target == current && canPost && !excluded
  }

  /// Whether Esc is grabbed the same way (the tap cannot see it either): only while the list is up.
  /// The developer's account: never over 1Password or Signal (the list does not stay up there for him anyway).
  static func wantEsc(protectedFront: Bool, secureStuck: Bool, shown: Bool, tabOverProtected: Bool = true) -> Bool {
    if protectedFront && !tabOverProtected { return false }
    return shown && blind(protectedFront: protectedFront, secureStuck: secureStuck) != nil
  }

  /// Whether the list's combos (V1.47, Control Option Space and the like) are registered. Everyone else: always while
  /// the Tab overlay is on and Settings is not recording. The developer's account: dropped while 1Password or Signal is in
  /// front, so no combo can open Master over them and no combo key is taken from them.
  static func wantCombos(enabled: Bool, recording: Bool, protectedFront: Bool, tabOverProtected: Bool) -> Bool {
    enabled && !recording && !(protectedFront && !tabOverProtected)
  }

  /// When 1Password or Signal comes to the front with the list up (pinned, Keep overlay): the developer's account puts it away
  /// (Master steps aside completely), everyone else keeps it where it is.
  static func hideListOnProtected(protectedFront: Bool, shown: Bool, tabOverProtected: Bool) -> Bool {
    protectedFront && shown && !tabOverProtected
  }

  enum HoldAction: Equatable { case showList, askTouchID, showCard, nothing }

  /// What a hold of Tab (held for HOLD_SECONDS) does. Same as the keyboard tap does over any other app.
  static func onHold(unlocked: Bool, locked: Bool, askingTouchID: Bool, sleepUp: Bool) -> HoldAction {
    if sleepUp { return .nothing }                       // Sleep mode: Wake up first (showOverlay says so in the log)
    if unlocked { return .showList }
    if locked { return askingTouchID ? .nothing : .askTouchID }
    return .showCard                                     // signed out or still opening: the card with Sign in
  }

  /// A quick tap (let go before the hold time): does Master send the Tab on to the app in front?
  /// NEVER into 1Password or Signal: Master never types into them (that Tab is simply lost there, the known cost).
  /// Over any other app it goes on, as the keyboard tap does, so Tab still moves between fields.
  static func passOnTap(protectedFront: Bool) -> Bool { !protectedFront }

  /// Master 1.90: the retry's log lines. Never name an app.
  static func retryLog(_ n: HotkeyRetry.Note) -> String {
    switch n {
    case .failed: return "Master safepeek: will try the Tab hotkey again by itself (1 to 10 s apart, quietly)"
    case .recovered(let f): return "Master safepeek: Tab hotkey registered again after \(f) failed \(f == 1 ? "try" : "tries")"
    }
  }

  /// The log line when the hotkey arms or drops. Never names an app.
  static func logLine(armed: Bool, why: Blind?) -> String {
    guard armed else { return "Master safepeek: Tab hotkey off, the keyboard tap has Tab again" }
    switch why {
    case .protected?: return "Master safepeek: Tab hotkey on (a protected app is in front, the keyboard tap is off)"
    case .secureInput?: return "Master safepeek: Tab hotkey on (macOS Secure Input is stuck on, the keyboard tap hears nothing)"
    case .secureFront?: return "Master safepeek: Tab hotkey on (the app in front holds macOS Secure Input, watching for a hold of Tab)"
    case nil: return "Master safepeek: Tab hotkey on (held)"
    }
  }
}
