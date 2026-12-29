import AppKit
import SwiftUI

// 2.00 website rules (the developer, 24 Dec 2026): ten free minutes on YouTube or Netflix, then the Dynamic Island comes out with the live time until he
// acknowledges it and types yes. The rule is SiteRulesCore.swift, the looking SiteRulesEngine.swift, the drawing SiteRulesView.swift; this
// file joins them to the Mac. "Are you sure" (AreYouSure.swift) stays as the other way: never both, and one list of sites for both.
//
// One switch: with SiteRules.built false nothing here starts, no message is taken, and "Are you sure" is exactly what it was.
//
// Titles are looked at and dropped (SiteRulesEngine). No network, no DNS, no browser extension. Nothing is read, shown or counted while
// 1Password or Signal is in front, whatever the build allows the island. No sound.
final class SiteRules {
  static let shared = SiteRules()
  /// In this build? By itself from version 1.94; MasterSiteRules in Info.plist (build.sh, MASTER_SITE_RULES=1 or 0) decides otherwise.
  static let built = MacDesignCore.exists(version: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
                                          flag: Bundle.main.object(forInfoDictionaryKey: "MasterSiteRules") as? String)
  static let key = "siterules.prefs"

  var onSettings: (() -> Void)?
  private let q = DispatchQueue(label: "Master website rules", qos: .utility)
  private var engine: SiteRulesEngine?        // on q
  private var timer: Timer?
  private var ticking = false        // a look is still waiting for the browser's answer: no second one behind it (main thread)
  private var asleep = false, displayOff = false, locked = false
  private var micSince: Double?
  private var late = false                    // the browser's last answer about its title came too late (on q)
  private var meeting = false
  private var shown: [String: Any] = [:]      // what Settings shows, ready on the main thread
  private let gate = NSLock()
  private var asks = false                    // does "Are you sure" run? Read on its queue

  // ---------- start (main thread) ----------
  func start() {
    guard SiteRules.built, engine == nil, ProcessInfo.processInfo.environment["PS_SELFTEST"] == nil else { return }
    let d = UserDefaults.standard
    let kept = d.data(forKey: SiteRules.key).flatMap { try? JSONDecoder().decode(SiteRulesPrefs.self, from: $0) }
    let prefs = kept ?? SiteRulesPrefs.carry(old: d.data(forKey: "ays.prefs") == nil ? nil : AreYouSure.shared.keptOn)
    let e = SiteRulesEngine(prefs: prefs, eyes: .init(title: { [weak self] pid in let t = AreYouSure.askTitle(pid); self?.late = t.late; return t.title }, watcher: { (Afk.shared.watching ?? .distantPast) > Date() },
                                                      sharing: { MacState.screenSharing() }, now: SiteRules.clock, shut: { Protected.closure.value }, late: { [weak self] in self?.late == true }),
                            sites: { AreYouSure.shared.sitesNow }, red: { Owner.red },
                            save: { p in if let x = try? JSONEncoder().encode(p) { UserDefaults.standard.set(x, forKey: SiteRules.key) } })
    if kept == nil, let x = try? JSONEncoder().encode(prefs) { d.set(x, forKey: SiteRules.key) }   // carried over once, not again after each change there
    e.onCard = { [unowned e] card, at in let about = e.pid; DispatchQueue.main.async { SiteRulesCard.shared.heard(card, at: at, about: about) } }
    engine = e
    AreYouSure.shared.obey { [weak self] in
      guard let self else { return false }
      self.gate.lock(); defer { self.gate.unlock() }
      return self.asks
    }
    publish()
    let c = SiteRulesCard.shared
    c.answer = { [weak self] typed, site in self?.act({ $0.answer(typed, site) }) { SiteRulesCard.shared.answered() } }
    c.cameOut = { [weak self] site in self?.act { $0.cameOut(site) } }
    c.turnOff = { [weak self] in self?.act { $0.turnOff() } }

    let ws = NSWorkspace.shared.notificationCenter
    ws.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] _ in SiteRulesCard.shared.frontChanged(); self?.look() }
    func away(_ c: NotificationCenter, _ n: Notification.Name, _ k: ReferenceWritableKeyPath<SiteRules, Bool>, _ on: Bool) {
      c.addObserver(forName: n, object: nil, queue: .main) { [weak self] _ in
        guard let self else { return }
        self[keyPath: k] = on
        if on { SiteRulesCard.shared.hideNow() }
        self.look()
      }
    }
    away(ws, NSWorkspace.willSleepNotification, \.asleep, true); away(ws, NSWorkspace.didWakeNotification, \.asleep, false)
    away(ws, NSWorkspace.screensDidSleepNotification, \.displayOff, true); away(ws, NSWorkspace.screensDidWakeNotification, \.displayOff, false)
    let dn = DistributedNotificationCenter.default()
    away(dn, .init("com.apple.screenIsLocked"), \.locked, true); away(dn, .init("com.apple.screenIsUnlocked"), \.locked, false)
    look()
  }
  /// Seconds that run on while the Mac sleeps and never jump, whatever happens to the clock on the wall.
  static func clock() -> TimeInterval { Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1e9 }

  // ---------- looking (main thread gathers, q decides) ----------
  private func seen() -> SiteRulesEngine.Seen {
    let app = NSWorkspace.shared.frontmostApplication
    let mic = Mic.inUse, now = SiteRules.clock()
    micSince = mic ? micSince ?? now : nil
    let rec = ScreenRec.shared.controller?.snapshot.state ?? .off
    return .init(app: app?.bundleIdentifier, pid: app?.processIdentifier ?? 0,
                 call: APCore.isCall(micRunning: mic, runningSince: micSince, now: now),   // a microphone that is always open is no call
                 recording: rec != .off && rec != .idle,
                 gone: asleep || displayOff || locked || SleepScreen.shared.isUp || Sentry.shared.engaged, typing: SiteRulesCard.shared.isTyping)
  }
  private func look() {
    guard let e = engine else { return }
    let s = seen(), dark = asleep || displayOff || locked   // each of them looks again when it ends
    q.async { [weak self] in
      e.look(s)
      let on = e.watches(s.app) && !dark
      DispatchQueue.main.async { self?.ticks(on) }
    }
  }
  /// Every second, only while a browser is in front.
  private func ticks(_ on: Bool) {
    if !on { timer?.invalidate(); timer = nil; return }
    guard timer == nil else { return }
    let t = Timer(timeInterval: 1, repeats: true) { [weak self] _ in
      guard let self, let e = self.engine, !self.ticking else { return }
      let s = self.seen()
      self.ticking = true
      self.q.async { e.tick(s); DispatchQueue.main.async { self.ticking = false } }
    }
    t.tolerance = 0.1
    RunLoop.main.add(t, forMode: .common)
    timer = t
  }
  private func act(_ f: @escaping (SiteRulesEngine) -> Void, _ then: @escaping () -> Void = {}) {
    q.async { [weak self] in
      guard let self, let e = self.engine else { return }
      f(e)
      DispatchQueue.main.async { then(); self.publish(); self.look() }
    }
  }
  /// Settings and "Are you sure" read a copy, so nobody waits for a title.
  private func publish() {
    q.async { [weak self] in
      guard let self, let e = self.engine else { return }
      let j = e.json(), a = e.prefs.runs(.ask, red: Owner.red)
      self.gate.lock(); self.asks = a; self.gate.unlock()
      DispatchQueue.main.async { if !(self.shown as NSDictionary).isEqual(to: j) { self.shown = j; self.onSettings?() } }
    }
  }

  // ---------- from Settings and main.swift (main thread) ----------
  func handle(_ msg: [String: Any]) {
    guard SiteRules.built else { return }
    act { $0.change(msg) }
  }
  func setMeeting(_ on: Bool) { if on != meeting { meeting = on; act { $0.setMeeting(on) } } }
  func ownerChanged() { publish(); look() }
  func protectedChanged() { if Protected.front { SiteRulesCard.shared.hideNow() } }
  func settingsJSON() -> [String: Any]? { SiteRules.built && !shown.isEmpty ? shown.merging(["sites": AreYouSure.shared.sitesNow]) { a, _ in a } : nil }
}

final class SiteRulesPanel: NSPanel {
  var keyable = false
  override var canBecomeKey: Bool { keyable }
  override var canBecomeMain: Bool { false }
  override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}

/// The card on screen. Main thread only. It does what SiteRulesFlow says, step by step.
final class SiteRulesCard: NSObject, NSWindowDelegate {
  static let shared = SiteRulesCard()
  let m = SiteRulesModel()
  var answer: (String, String) -> Void = { _, _ in }, cameOut: (String) -> Void = { _ in }, turnOff: () -> Void = {}
  private var flow = SiteRulesFlow()
  private var win: SiteRulesPanel?
  private var closing = false
  private var base: (seconds: TimeInterval, at: TimeInterval) = (0, 0)
  private var work: [DispatchWorkItem] = []
  private var second: DispatchWorkItem?
  private var turnId = ""        // the turn he waits for or has
  private var openId = ""        // the turn of the window that is on screen, also while it closes
  private var turns = 0
  private var returnTo: pid_t = 0
  private var about: pid_t = 0   // the browser the card on screen is about
  private var deaf = false       // he has answered and the rule does not know it yet: what it says until then does not count
  private var full = false       // over a full screen app when it was put on screen
  /// How long "Website rules are off" stays.
  static let byeFor = 3.6

  var isOpen: Bool { win?.isVisible == true && !closing }
  var isTyping: Bool { if case .typing = flow.step { return true } else { return false } }

  // ---------- the rule speaks ----------
  func heard(_ card: SiteRulesCore.Card?, at: TimeInterval, about: pid_t) {
    guard !deaf else { return }
    guard SiteRulesFlow.counts(card: card != nil, protected: Protected.front || Protected.closure.value, about: about, front: NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0) else { return }
    if let c = card { setTime(c.seconds, at); self.about = about }
    run(flow.on(.card(card)))
    sync()
  }
  /// Another app came to the front: the card goes in now, it does not wait for a look that may stand behind a slow browser.
  func frontChanged() {
    let app = NSWorkspace.shared.frontmostApplication
    guard about != 0, app?.processIdentifier != about, !AreYouSure.isBrowser(app?.bundleIdentifier) else { return }   // in another browser the look decides
    about = 0; run(flow.on(.card(nil))); sync()
  }
  /// The rule has his answer.
  func answered() { deaf = false }
  /// Gone at once, also a card that is just closing.
  func hideNow() { run(flow.on(.hide)); if win != nil { drop() } }
  func escape() { run(flow.on(.esc)); sync() }

  private func run(_ effects: [SiteRulesFlow.Effect]) {
    for e in effects {
      switch e {
      case .queue: ask()
      case .leaveQueue: IslandQueue.shared.finish(turnId)
      case .open: open()
      case .cameOut(let s): cameOut(s)
      case .takeKeys: takeKeys()
      case .giveKeys: giveKeys()
      case .answer(let typed, let site):
        deaf = true
        answer(typed, site)
        m.phase = .yes
      case .turnOff: turnOff(); bye()
      case .close: close()
      case .drop: drop()
      }
    }
  }
  /// The model follows the step.
  private func sync() {
    m.name = PrivateHold.shared.on ? nil : flow.site
    m.offer = flow.offer
    switch flow.step {
    case .ask: if m.phase != .ask { withAnimation(morph) { m.phase = .ask; m.draft = "" } }
    case .typing(let s): if m.draft != s { m.draft = s }
    default: break
    }
  }
  private var morph: Animation { m.calm ? .easeInOut(duration: 0.15) : .spring(response: 0.42, dampingFraction: 0.8) }

  // ---------- the island's turn ----------
  private func ask() {
    turns += 1; turnId = "siterules:\(turns)"
    let id = turnId
    let o = IslandQueue.shared.enqueue(id: id, kind: "siterules", priority: .normal, show: { [weak self] in self?.turn(id) },
                                       visible: { [weak self] in self?.win?.isVisible == true })
    if o == .showNow { turn(id) } else if o == .dropped { run(flow.on(.hide)) }
  }
  private func turn(_ id: String) {
    guard id == turnId else { IslandQueue.shared.finish(id); return }
    run(flow.on(.turn)); sync()
  }

  // ---------- on screen ----------
  private func after(_ s: Double, _ f: @escaping () -> Void) {
    let w = DispatchWorkItem(block: f); work.append(w)
    DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w)
  }
  private func screenOf(_ s: NSScreen) -> SiteRulesPlace.Screen {
    var n: CGRect?
    if s.safeAreaInsets.top > 0, let l = s.auxiliaryTopLeftArea, let r = s.auxiliaryTopRightArea {
      n = CGRect(x: s.frame.minX + l.width, y: s.frame.maxY - s.safeAreaInsets.top, width: s.frame.width - l.width - r.width, height: s.safeAreaInsets.top)
    }
    return .init(frame: s.frame, visible: s.visibleFrame, notch: n)
  }
  /// Out of the island, or from the top of the screen he watches on (SiteRulesPlace).
  private func spot() -> (rect: CGRect, clear: CGFloat, rounded: Bool, screen: CGRect)? {
    let isl = Island.shared.shapeOnScreen(), im = Island.shared.model
    let hangs = im.inBar || !im.pill   // joined to the top of the screen
    guard let f = SiteRulesPlace.from(island: isl, islandNotch: hangs ? im.geo.notchH : 0, watching: NSScreen.main.map(screenOf)) else { return nil }
    let screen = NSScreen.screens.first { $0.frame.contains(CGPoint(x: f.rect.midX, y: f.rect.midY)) }?.frame ?? f.rect
    return (f.rect, f.clear, f.rect == isl && !hangs, screen)
  }
  private func place() {
    guard let s = spot(), let p = win else { return }
    m.closed = s.rect.size; m.clear = s.clear; m.rounded = s.rounded
    p.setFrame(SiteRulesPlace.window(size: m.window, from: s.rect, screen: s.screen, pad: SiteRulesModel.pad), display: true)
  }
  /// The island moved, or a video went to full screen: the card goes with it, but never from under his mouse.
  func follow() {
    guard isOpen, let p = win else { return }
    if Island.shared.fullScreenNow != full {   // as the island does it itself (Island.setPresence): only a window put there anew is drawn over a full screen app
      full = Island.shared.fullScreenNow
      p.collectionBehavior = []; p.collectionBehavior = IslandPlace.spaces
      p.orderOut(nil); p.orderFrontRegardless()
    }
    if Island.shared.mayMove(p, inset: SiteRulesModel.pad, shown: true, again: { [weak self] in self?.follow() }) { place() }
  }

  private func open() {
    if win != nil { drop() }
    openId = turnId
    Island.shared.settle()   // it grows out of the island at rest
    // A window of its own each time: macOS decides at the first showing whether it may be over a full screen app (IslandPlace.swift).
    let p = SiteRulesPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = false
    p.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 3)   // just above the island
    p.hidesOnDeactivate = false; p.isReleasedWhenClosed = false
    p.collectionBehavior = IslandPlace.spaces
    p.setAccessibilityLabel("Website rules")
    p.delegate = self
    win = p; full = Island.shared.fullScreenNow
    m.calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    m.plain = !MacDesign.shared.on
    m.phase = .ask; m.draft = ""; m.words = false; m.short = false; m.over = nil; m.ringShown = true
    m.tall = m.calm ? 1 : 0; m.wide = m.calm ? 1 : 0; m.run = m.calm ? 1 : 0; m.ring = 0
    m.press = { [weak self] in self?.go(.press) }
    m.turnOff = { [weak self] in self?.go(.off) }
    m.typed = { [weak self] s in self?.go(.type(s)) }
    m.enter = { [weak self] in self?.go(.enter) }
    m.esc = { [weak self] in self?.go(.esc) }
    p.contentView = IslandHost(rootView: SiteRulesView(m: m))
    place()
    count()
    if m.calm {   // Reduce Motion: it is there. Nothing grows, runs or rolls.
      p.alphaValue = 0; p.orderFrontRegardless(); m.words = true
      NSAnimationContext.runAnimationGroup { $0.duration = 0.15; p.animator().alphaValue = 1 }
      return
    }
    Island.shared.moment(.cardOut)
    after(0.11) { [weak self] in
      guard let self else { return }
      p.orderFrontRegardless()
      withAnimation(.spring(response: 0.46, dampingFraction: 0.6)) { self.m.tall = 1 }
      withAnimation(.spring(response: 0.5, dampingFraction: 0.66).delay(0.055)) { self.m.wide = 1 }
      withAnimation(.timingCurve(0.215, 0.61, 0.355, 1, duration: 0.9).delay(0.04)) { self.m.run = 1 }
      withAnimation(.easeInOut(duration: 0.9).delay(0.04)) { self.m.ring = 1 }
      withAnimation(.easeInOut(duration: 0.5).delay(0.94)) { self.m.ringShown = false }
      DispatchQueue.main.async { if self.win === p, !self.closing { self.m.words = true } }   // in a turn of its own, so each movement keeps its own curve
    }
  }
  private func go(_ e: SiteRulesFlow.Event) {
    guard isOpen else { return }
    if e == .press || e == .off { m.over = nil }
    run(flow.on(e)); sync()
  }

  // ---------- the live time ----------
  private func setTime(_ s: TimeInterval, _ at: TimeInterval) {
    let here = base.seconds + at - base.at
    if abs(here - s) > 0.5 || !isOpen { base = (s, at) }   // the card runs on by itself; the rule only corrects it
    if isOpen { count() } else { m.seconds = floor(s) }
  }
  private func count() {
    second?.cancel()
    let t = base.seconds + SiteRules.clock() - base.at, whole = floor(t)
    if m.phase != .bye && m.phase != .yes, m.seconds != whole { m.seconds = whole }
    let w = DispatchWorkItem { [weak self] in if self?.win != nil { self?.count() } }
    second = w
    DispatchQueue.main.asyncAfter(deadline: .now() + (whole + 1 - t) + 0.005, execute: w)
  }

  // ---------- the keyboard ----------
  private func takeKeys() {
    guard let p = win, !Protected.front else { run(flow.on(.lostKeys)); return }
    returnTo = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
    withAnimation(morph) { m.phase = .typing }
    p.keyable = true
    p.makeKey()
    m.focus += 1
    after(0.3) { [weak self] in   // it did not get the keyboard: the box is a button again, or he would type into the browser unseen
      guard let self, let p = self.win, self.isTyping, !p.isKeyWindow else { return }
      p.keyable = false; self.returnTo = 0
      self.run(self.flow.on(.lostKeys)); self.sync()
    }
  }
  /// Back to the browser he was in, never to 1Password or Signal.
  private func giveKeys() {
    let pid = returnTo; returnTo = 0
    guard let p = win else { return }
    let had = p.isKeyWindow
    p.keyable = false
    guard had else { return }
    p.resignKey()
    if pid > 0, let app = NSRunningApplication(processIdentifier: pid), !Protected.matches(app),
       NSWorkspace.shared.frontmostApplication?.processIdentifier == pid { app.activate(options: []) }
  }
  /// He clicked beside it: the keyboard is the browser's again already, so the box is a button again and nothing typed there is lost.
  func windowDidResignKey(_ n: Notification) {
    guard let p = win, n.object as? NSWindow === p, p.keyable else { return }
    p.keyable = false; returnTo = 0
    run(flow.on(.lostKeys)); sync()
  }

  // ---------- going ----------
  private func bye() {
    second?.cancel()
    withAnimation(m.calm ? .easeInOut(duration: 0.15) : .spring(response: 0.42, dampingFraction: 0.82)) { m.phase = .bye; m.short = true }
    after(SiteRulesCard.byeFor) { [weak self] in guard let self else { return }; self.run(self.flow.on(.byeOver)) }
  }
  private func close() {
    guard let p = win, p.isVisible, !closing else { drop(); return }
    closing = true
    let wait = m.phase == .yes ? 0.17 : 0   // the yes is seen for a moment
    after(wait) { [weak self] in
      guard let self else { return }
      self.m.words = false
      if self.m.calm { NSAnimationContext.runAnimationGroup { $0.duration = 0.15; p.animator().alphaValue = 0 }; return }
      withAnimation(.spring(response: 0.4, dampingFraction: 0.84)) { self.m.tall = 0; self.m.wide = 0 }
    }
    after(wait + (m.calm ? 0.16 : 0.5)) { [weak self] in
      Island.shared.swell(false)
      self?.drop()
    }
  }
  private func drop() {
    work.forEach { $0.cancel() }; work = []; second?.cancel(); second = nil
    win?.delegate = nil; win?.orderOut(nil); win?.contentView = nil; win = nil
    closing = false
    IslandQueue.shared.finish(openId)
  }
}
