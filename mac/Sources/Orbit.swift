import AppKit
import QuartzCore

// The Dynamic Orb on screen (the developer, 11 Dec 2026; the code says orbit, the person only ever reads "Dynamic Orb"): a small circle
// with a branch to every AI chat running on this Mac. Orange with a spinner while a chat works, green when it is done and
// waiting, red when it needs an answer; a closed chat folds away into History. Hold it for 1 second (a ring fills) to pick it
// up, then drag or throw it; drop it on the Dynamic Island to tuck it in, click or drag the island's blob to fire it back out.
// Click a chat to jump to it, right click a chat for Open and Close task, right click the circle for History and Settings.
//
// Who does what: OrbitCore.swift and OrbitEngine.swift hold every rule and every motion as plain values (tested, no window);
// OrbitScene.swift draws them with Core Animation layers; this file owns the one panel, the mouse, the display link, the
// menus and the wiring to the feed (OrbitFeed, which chats run and their state: names only, never a chat's words) and to the
// island (OrbitIsland: the blob, the way in and out, the settings panel). OrbitHistory.swift is the History panel.
//
// The rules it keeps (contract O5 to O8):
//  - Shown only while switched on and two or more chats run. Gone at once, and deaf, while 1Password or Signal is in front,
//    while Sleep, Lullaby or Sentry cover the screen, during the screen saver and on the lock screen: the panel is ordered
//    out and tucked to 1x1 (ScreenGuard, Mission Control), its mouse monitors are removed and its display link is stopped.
//  - One borderless panel that never becomes key or main and never activates Master, at the island's level, on every desktop.
//    It is only as big as the circle, its chats and their shadows; while the circle is dragged or flies it travels with it.
//    Clicks count only on the drawn shapes: everywhere else the panel ignores the mouse and the click reaches the app below.
//  - Nothing waits on the main thread: opening a chat, the feed and History's search run on the feed's own queues.
//  - No work while it rests: the display link runs only while a spring moves and is stopped the moment the engine says
//    everything rests. Spinners and the other parts that move by themselves are Core Animation animations.
//  - Low Power Mode (the Mac's or Master's own) and Reduce motion: the self moving parts rest, no sparks, and frames are capped.
// Local only (contract O1): the choices live in UserDefaults under "orbit.prefs", and the chats placed by hand (zero gravity)
// under "orbit.free" (OrbFreeSaved, written only when the arrangement changes). Nothing is synced or sent anywhere.

/// Never key, never main, never pushed about by AppKit: the orb's own window.
final class OrbPanel: NSPanel {
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }
  override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}

/// The panel's one view: it hosts the scene's layers and hands every mouse event to Orbit.
final class OrbView: NSView {
  var down: ((NSEvent) -> Void)?, dragged: ((NSEvent) -> Void)?, up: ((NSEvent) -> Void)?, rightDown: ((NSEvent) -> Void)?
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }   // the first click counts: Master is never the active app
  override func mouseDown(with e: NSEvent) { down?(e) }
  override func mouseDragged(with e: NSEvent) { dragged?(e) }
  override func mouseUp(with e: NSEvent) { up?(e) }
  override func rightMouseDown(with e: NSEvent) { rightDown?(e) }
}

/// A display link that calls back on the main thread once a frame while it runs, and costs nothing while stopped.
final class OrbTicker: NSObject {
  var onTick: (() -> Void)?
  private var link: AnyObject?
  private var cv: CVDisplayLink?
  private let lock = NSLock()
  private var queued = false
  var running: Bool { link != nil || cv != nil }
  func start(on screen: NSScreen?, capped: Bool) {
    guard !running else { return }
    if #available(macOS 14.0, *), let s = screen ?? NSScreen.main {
      let l = s.displayLink(target: self, selector: #selector(step))
      if capped { l.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60) }
      l.add(to: .main, forMode: .common)
      link = l
      return
    }
    var l: CVDisplayLink?
    CVDisplayLinkCreateWithActiveCGDisplays(&l)
    guard let l else { return }
    CVDisplayLinkSetOutputHandler(l) { [weak self] _, _, _, _, _ in
      guard let self else { return kCVReturnSuccess }
      self.lock.lock(); let was = self.queued; self.queued = true; self.lock.unlock()
      if !was { DispatchQueue.main.async { self.lock.lock(); self.queued = false; self.lock.unlock(); if self.cv != nil { self.onTick?() } } }
      return kCVReturnSuccess
    }
    CVDisplayLinkStart(l)
    cv = l
  }
  func stop() {
    if #available(macOS 14.0, *), let l = link as? CADisplayLink { l.invalidate() }
    link = nil
    if let c = cv { CVDisplayLinkStop(c); cv = nil }
  }
  @objc private func step() { onTick?() }
}

final class Orbit {
  static let shared = Orbit()
  private(set) var prefs = OrbitPrefs()
  private var engine: OrbitEngine?
  private var scene: OrbitScene?
  private var panel: OrbPanel?
  private let view = OrbView(frame: NSRect(x: 0, y: 0, width: 1, height: 1))
  private let ticker = OrbTicker()
  private var hold = OrbStageHold()
  private var stageRect: OrbRect?
  /// The screen frame the panel was last placed on (OrbScreenCore.needsFrame: the same rectangle on another screen moves it).
  private var placedOn: CGRect?
  private var screen: NSScreen?
  /// The display the orb lives on (OrbScreenCore.moved: another display, or this one moved, restarts the display link).
  private var display: OrbDisplay?
  private var screenFrame = CGRect(x: 0, y: 0, width: 1440, height: 900)
  private var monitors: [Any] = []
  private var wake: DispatchWorkItem?
  private var typingWake: DispatchWorkItem?
  private var started = false
  private let test = IS_TEST_COPY
  /// Sleep, Lullaby or Sentry cover the screen (main.swift answers: App.sleepUp).
  var coverUp: () -> Bool = { false }
  private var saverUp = false, locked = false
  /// Stepped aside: 1Password or Signal in front, a cover over the screen, the screen saver, the lock screen, or (Master 1.90
  /// follow-up) the island hidden on purpose by its grab line or sent away for a time or a meeting.
  private(set) var blocked = false
  private enum Press { case none, orb, pill(String) }
  private var press = Press.none
  private var settingsOpen = false
  private var settingsFrame: CGRect?
  private var now: Double { CACurrentMediaTime() }

  // MARK: - start (main.swift, after Protected.start)

  func start() {
    guard !started else { return }
    started = true
    prefs = test ? OrbitPrefs() : OrbitPrefs.load()            // the switch is the same kept field the feed reads
    pickScreen()
    let e = OrbitEngine(prefs: prefs, zones: zones())
    // the chats placed by hand before Master restarted (a test copy keeps none, but the orbit area's own suite: OrbitSelfTest.swift)
    e.restoreFree(test ? (OrbitTest.on ? OrbFreeSaved.load(OrbitTest.defaults) : nil) : OrbFreeSaved.load())
    let s = OrbitScene(engine: e)
    engine = e; scene = s
    e.islandDrawsAbsorb = true
    view.wantsLayer = true
    view.layer?.addSublayer(s.root)
    s.root.anchorPoint = .zero
    view.down = { [weak self] ev in self?.mouseDown(ev) }
    view.dragged = { [weak self] ev in self?.mouseDragged(ev) }
    view.up = { [weak self] ev in self?.mouseUp(ev) }
    view.rightDown = { [weak self] ev in self?.rightDown(ev) }
    ticker.onTick = { [weak self] in self?.tick() }
    wire(e)
    refreshCalm()
    blocked = isBlocked()

    // the feed: every change of the chats, one call a frame at most (the island's own listener stays in the chain)
    let before = OrbitFeed.shared.onChange
    OrbitFeed.shared.onChange = { [weak self] list in before?(list); self?.feedChanged(list) }
    OrbitFeed.shared.onMigrate = { [weak self] aliases in self?.engine?.migrateChats(aliases) }
    OrbitFeed.shared.onNote = { [weak self] n in self?.note(n) }
    // Launch in CLI could not start a chat: the island opens the Unable to launch card (never over 1Password or Signal)
    OrbitFeed.shared.onLaunchFailed = { [weak self] card in guard let self, !self.blocked else { return }; OrbitLaunchCard.shared.show(card) }
    let wasEnabled = OrbitFeed.shared.onEnabled
    OrbitFeed.shared.onEnabled = { [weak self] on in wasEnabled?(on); self?.enabledChanged(on) }
    // the island's blob: a click fires the orb out, a drag pulls it out, a right click opens its menu
    OrbitIsland.onBlobClick = { [weak self] in self?.blobClicked() }
    OrbitIsland.onBlobDrag = { [weak self] what, at, v in self?.blobDrag(what, at, v) }
    OrbitIsland.onBlobFling = { [weak self] v in self?.blobFling(v) }
    OrbitIsland.onBlobMenu = { [weak self] at in self?.orbMenu(at: at) }
    OrbitIsland.onDockChange = { [weak self] in self?.placeChanged("island") }
    // Master 1.90 follow-up: the island hidden or back on purpose: the orb steps aside or comes back with it at once
    OrbitIsland.onHiddenChange = { [weak self] in self?.islandHiddenChanged() }

    let nc = NotificationCenter.default, ws = NSWorkspace.shared.notificationCenter, dn = DistributedNotificationCenter.default()
    nc.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in self?.placeChanged("screens changed") }
    // a desktop change, also into or out of a full screen app: placed again, and the every desktop watchdog looks (Master 1.90)
    ws.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main) { [weak self] _ in self?.placeChanged("desktop change"); self?.contextChanged() }
    ws.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in self?.contextChanged() }
    ws.addObserver(forName: NSWorkspace.screensDidWakeNotification, object: nil, queue: .main) { [weak self] _ in self?.contextChanged(); self?.followSpaceSoon("screens woke") }
    ws.addObserver(forName: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil, queue: .main) { [weak self] _ in self?.refreshCalm() }
    nc.addObserver(forName: Notification.Name.NSProcessInfoPowerStateDidChange, object: nil, queue: .main) { [weak self] _ in self?.refreshCalm() }
    LowPower.shared.onChange { [weak self] _ in DispatchQueue.main.async { self?.refreshCalm() } }
    DND.shared.onChange.append { [weak self] in self?.contextChanged() }   // a Lullaby sleep opening or ending
    // the screen saver and the lock screen: gone while either is up
    dn.addObserver(forName: .init("com.apple.screensaver.didstart"), object: nil, queue: .main) { [weak self] _ in self?.saverUp = true; self?.contextChanged() }
    dn.addObserver(forName: .init("com.apple.screensaver.didstop"), object: nil, queue: .main) { [weak self] _ in self?.saverUp = false; self?.contextChanged() }
    dn.addObserver(forName: .init("com.apple.screenIsLocked"), object: nil, queue: .main) { [weak self] _ in self?.locked = true; self?.contextChanged() }
    dn.addObserver(forName: .init("com.apple.screenIsUnlocked"), object: nil, queue: .main) { [weak self] _ in self?.locked = false; self?.saverUp = false; self?.contextChanged(); self?.followSpaceSoon("unlock") }

    // Master has just started: the island may be a moment late. A tucked in orb waits for it (so the first appearance can pop
    // out of the island) rather than showing up beside an island that is about to come.
    feedHeld = e.docked && OrbitIsland.dockRect() == nil
    islandCheck()
    feedChanged(OrbitFeed.shared.chats)
    masterLog("Master orb: ready (\(prefs.enabled ? "on" : "off"), \(prefs.docked ? "in the island" : "out"), layout \(prefs.layout.rawValue))")
  }

  private func wire(_ e: OrbitEngine) {
    e.fx.sound = { [weak self] s in self?.play(s) }
    e.fx.save = { [weak self] p in self?.keep(p) }
    e.fx.dockHover = { [weak self] p in
      guard let self, let e = self.engine else { return }
      OrbitIsland.dockHover(CGFloat(p), from: p > 0 ? OrbZones.toScreen(CGPoint(x: e.x, y: e.y), frame: self.screenFrame) : nil)
    }
    e.fx.absorb = { [weak self] r, done in
      guard let self else { done(); return }
      self.sendCounts()
      OrbitIsland.absorb(from: OrbZones.toScreen(r, frame: self.screenFrame), done: done)
    }
    e.fx.popOut = { [weak self] to, go in
      guard let self else { go(nil); return }
      self.sendCounts()
      // the island squeezes, swells and pops; the orb then leaves from where the blob was (read before the pop: after it the blob is gone)
      OrbitIsland.popOut(to: OrbZones.toScreen(to, frame: self.screenFrame)) { [weak self] in
        guard let self else { return }
        go((self.popFrom ?? OrbitIsland.blobCentre()).map { OrbZones.fromScreen($0, frame: self.screenFrame) })
        self.popFrom = nil
        self.kick()
      }
      self.popFrom = OrbitIsland.blobCentre()
    }
    e.fx.blob = { [weak self] on, tone in
      guard let self else { return }
      OrbitIsland.setDockedBlob(on && !self.blocked, state: tone.map(Orbit.state))
    }
    e.fx.open = { id in OrbitFeed.shared.open(id) }
    e.fx.keepFree = { [weak self] s in
      guard let self else { return }
      if self.test { if OrbitTest.on { OrbFreeSaved.save(s, OrbitTest.defaults) }; return }   // never the real defaults in a test copy
      OrbFreeSaved.save(s)
    }
  }
  static func state(_ t: OrbTone) -> OrbState { t == .work ? .working : t == .done ? .done : .need }
  static func tone(_ s: OrbState) -> OrbTone? { s == .working ? .work : s == .done ? .done : s == .need ? .need : nil }

  // MARK: - the screen it lives on, and what it must keep clear of

  /// The island's screen (the one with the camera, else the main one), so the orb can tuck into the island.
  /// Master 1.90: true when that is now another display, or the same one moved or resized (OrbScreenCore.moved).
  @discardableResult private func pickScreen() -> Bool {
    screen = NSScreen.screens.first { $0.safeAreaInsets.top > 0 } ?? NSScreen.main ?? NSScreen.screens.first
    if let s = screen { screenFrame = s.frame }
    let now = screen.map { OrbDisplay(id: Orbit.displayId($0), frame: $0.frame) }
    let moved = OrbScreenCore.moved(from: display, to: now)
    display = now
    return moved
  }
  private static func displayId(_ s: NSScreen) -> UInt32 { (s.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value ?? 0 }
  private func zones() -> OrbZones {
    guard let s = screen else { return OrbZones(size: screenFrame.size, mb: 24, notch: nil, island: nil, dock: []) }
    let g = IslandGeo.make(frame: s.frame, visible: s.visibleFrame, inset: s.safeAreaInsets.top, left: s.auxiliaryTopLeftArea, right: s.auxiliaryTopRightArea)
    var z = OrbZones.make(frame: s.frame, visible: s.visibleFrame, inset: g.notch ? g.notchH : 0, notchLeft: g.notchLeft, notchW: g.notch ? g.notchW : 0, island: OrbitIsland.dockRect())
    if let p = settingsObstacle { z.extra = [p.inflate(14)] }
    return z
  }
  private var settingsObstacle: OrbRect? {
    guard let r = settingsFrame, screenFrame.intersects(r) else { return nil }
    return OrbRect(r.minX - screenFrame.minX, screenFrame.maxY - r.maxY, w: r.width, h: r.height)
  }
  /// The screens, the desktop, the Dock, the menu bar or the island changed: everything is placed again by the same rules.
  /// Master 1.90: on another display the display link starts again there (one made for a display that is gone may never
  /// tick), and the every desktop watchdog looks, since nothing else here would look again by itself.
  private func placeChanged(_ why: String) {
    guard let e = engine else { return }
    if pickScreen(), ticker.running { ticker.stop() }
    e.zones = zones()
    islandCheck()
    kick()
    followSpace(why)
  }
  /// Tucked in, with no island to be in (switched off, sent away, hidden over a full screen app): the orb stays out as a
  /// free orb meanwhile, and goes back in when the island is back. An island that is only late (Master just started, a card
  /// taking its place for a moment) is waited for a few seconds first.
  /// Master 1.90 follow-up: hidden ON PURPOSE (OrbIslandHide) is not waited for and never parks the orb out: the orb only
  /// steps aside (blocked), docked or free, and is back as it was when the island is.
  private var awayWait: DispatchWorkItem?
  private func islandCheck() {
    guard let e = engine else { return }
    let gone = OrbIslandHide.gone(dockPresent: OrbitIsland.dockRect() != nil, hiddenByUser: OrbitIsland.hiddenByUser())
    awayWait?.cancel(); awayWait = nil
    switch OrbIslandHide.step(gone, docked: e.docked) {
    case .back: e.islandAway(false, now: now); releaseFeed(); kick(); return
    case .stayHidden, .none: releaseFeed(); return
    case .wait: break
    }
    let w = DispatchWorkItem { [weak self] in
      guard let self, let e = self.engine, OrbitIsland.dockRect() == nil, !OrbitIsland.hiddenByUser() else { return }
      e.zones = self.zones()
      e.islandAway(true, now: self.now)
      self.releaseFeed()
      self.kick()
    }
    awayWait = w
    DispatchQueue.main.asyncAfter(deadline: .now() + OrbRules.islandAwayWait, execute: w)
  }

  // MARK: - when it steps aside

  /// The privacy reasons: 1Password or Signal, a cover over the screen, the screen saver, the lock screen.
  private var privacyBlocked: Bool { Protected.front || coverUp() || saverUp || locked }
  /// Master 1.90 follow-up: also while the island is hidden on purpose (OrbIslandHide.blocked).
  private func isBlocked() -> Bool { OrbIslandHide.blocked(privacy: privacyBlocked, hiddenByUser: OrbitIsland.hiddenByUser()) }
  /// The island hidden on purpose, or back: step aside or come back first, then the dock (no wait, no pop out, no sound).
  private func islandHiddenChanged() {
    guard started else { return }
    contextChanged()
    islandCheck()
  }
  /// 1Password or Signal came to the front or went (main.swift's fan out).
  func protectedChanged() { OrbMenu.shared.protectedChanged(); OrbitLaunchCard.shared.protectedChanged(); contextChanged() }
  /// Sleep, Lullaby, Sentry, the screen saver or the lock screen came or went.
  func contextChanged() {
    guard started else { return }
    let b = isBlocked()
    guard b != blocked else { return }
    blocked = b
    if b {
      hidePanel()
      OrbMenu.shared.close(animated: false)
      if OrbIslandHide.closesHistory(privacy: privacyBlocked) { OrbitHistory.shared.close() }   // stays open when only the island was hidden
      OrbToast.shared.hide()
      OrbitIsland.setDockedBlob(false, state: nil)
      if let e = engine, e.holding || e.mode == .drag { e.orbUp(CGPoint(x: e.x, y: e.y), now: now) }
      press = .none
    } else {
      if let e = engine, e.docked, !e.shown { OrbitIsland.setDockedBlob(e.open.count >= OrbRules.minChats && prefs.enabled, state: OrbRules.worst(e.tones).map(Orbit.state)) }
      kick()
    }
  }
  private func refreshCalm() {
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion || ProcessInfo.processInfo.isLowPowerModeEnabled || LowPower.shared.asleep("backgrounds")
    engine?.calm = calm
    scene?.motion = !calm
    if ticker.running { ticker.stop() }
    kick()
  }

  // MARK: - the feed

  /// Held for the first moments after Master starts while a tucked in orb waits for the island to come up.
  private var feedHeld = false
  private func releaseFeed() { if feedHeld { feedHeld = false; feedChanged(OrbitFeed.shared.chats) } }
  private func feedChanged(_ list: [OrbChat]) {
    guard let e = engine, !feedHeld else { return }
    let t = Date()
    var soonest: TimeInterval?
    let chats: [OrbitEngine.Chat] = list.compactMap { c in
      guard let tone = Orbit.tone(c.state) else { return nil }
      // typing: a key went down in this chat a moment ago (the feed only ever says when, never what)
      var typing = false
      if let at = c.typingAt { let left = OrbRules.typingFor - t.timeIntervalSince(at); if left > 0 { typing = true; soonest = min(soonest ?? left, left) } }
      return OrbitEngine.Chat(id: c.id, title: c.title, source: OrbitFeed.shared.agentName(for: c.id), app: OrbitFeed.shared.appName(for: c.id), tone: tone,
                              active: c.active, typing: typing && c.active, draft: c.draft)
    }
    e.setChats(chats, now: now)
    sendCounts()
    OrbitIsland.chatsChanged()
    // the typing bead goes a moment after the last key
    typingWake?.cancel(); typingWake = nil
    if let s = soonest {
      let w = DispatchWorkItem { [weak self] in self?.feedChanged(OrbitFeed.shared.chats) }
      typingWake = w
      DispatchQueue.main.asyncAfter(deadline: .now() + s + 0.02, execute: w)
    }
    kick()
  }
  private func sendCounts() {
    guard let e = engine else { return }
    let t = e.tones
    OrbitIsland.setCounts(working: t.filter { $0 == .work }.count, done: t.filter { $0 == .done }.count, need: t.filter { $0 == .need }.count)
  }
  /// What a click did (the note at the top of the screen) or a hint from the feed.
  private func note(_ n: OrbNote) {
    guard !blocked, let e = engine else { return }
    switch n.kind {
    case .opening: OrbToast.shared.show(title: n.title, app: n.app, fallback: n.fallback, screen: screen, below: OrbitIsland.dockRect())
    case .hint: e.showHint(n.text, now: now, seconds: 2.6); kick()
    }
  }
  /// The switch on the page (Settings, Mac) or in the orb's own settings.
  private func enabledChanged(_ on: Bool) {
    guard let e = engine, on != prefs.enabled else { return }
    var p = e.prefs
    p.enabled = on
    e.apply(p, now: now)
    keep(e.prefs)
    feedChanged(OrbitFeed.shared.chats)
  }
  /// Other parts of Master: switch the Dynamic Orb on or off.
  func setEnabled(_ on: Bool) { OrbitFeed.shared.setEnabled(on) }

  private func keep(_ p: OrbitPrefs) {
    let look = p.working != prefs.working || p.done != prefs.done || p.need != prefs.need || p.size != prefs.size || p.sound != prefs.sound
    prefs = p
    if !test { p.save(keepStoredSwitch: true) }           // the switch itself is the feed's to write (OrbitFeed.setEnabled)
    if look { OrbitIsland.prefsChanged(p) }                // the island's blob follows the colours and the size
  }

  // MARK: - sounds (soft, the island's way: never in a test copy, never while Do Not Disturb mutes sounds)

  fileprivate func play(_ s: OrbSfx) {
    guard s.plays else { return }   // Master 1.89: only into and out of the island
    if test { if !blocked { OrbitTest.heard.append(s.name) }; return }   // a test copy only writes the sound's name down
    guard !blocked, (engine?.prefs ?? prefs).sound else { return }
    BigIslandSound.play(s.name, s.tones.map { Sfx.Tone(f: $0.f, to: $0.to == $0.f ? nil : $0.to, dur: $0.dur, peak: $0.peak, wave: $0.wave, at: $0.at) }, 1)
  }

  // MARK: - frames

  /// Something changed: frames run until everything rests again.
  private func kick() {
    guard started, !blocked else { return }
    wake?.cancel(); wake = nil
    if !ticker.running { ticker.start(on: screen, capped: engine?.calm == true) }
  }
  private func tick() {
    guard let e = engine, let s = scene else { ticker.stop(); return }
    if blocked { ticker.stop(); return }
    let moving = e.step(now: now)
    layout(e, s, resting: !moving && e.nextTimer == nil)
    if !moving {
      // everything rests: no more frames until something changes, or a waiting step is due
      ticker.stop()
      if let at = e.nextTimer {
        let w = DispatchWorkItem { [weak self] in self?.kick() }
        wake = w
        DispatchQueue.main.asyncAfter(deadline: .now() + max(0.001, at - now), execute: w)
      }
    }
  }
  /// The panel round what is drawn, and the layers inside it.
  private func layout(_ e: OrbitEngine, _ s: OrbitScene, resting: Bool) {
    guard e.orbOn else { hidePanel(); return }
    let p = panel ?? makePanel()
    let scale = screen?.backingScaleFactor ?? 2
    let rect = hold.next(e.stage(), resting: resting, grain: 1 / scale)
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    if OrbScreenCore.needsFrame(rect: rect, placed: stageRect, screen: screenFrame, placedOn: placedOn, visible: p.isVisible) {
      stageRect = rect
      placedOn = screenFrame
      let f = OrbZones.toScreen(rect, frame: screenFrame)
      if s.scale != scale { s.scale = scale }
      s.setStage(rect)
      view.frame = NSRect(origin: .zero, size: f.size)
      p.setFrame(f, display: false)
    }
    s.sync()
    CATransaction.commit()
    if OrbScreenCore.orderIn(visible: p.isVisible) {
      p.alphaValue = 0
      p.orderFrontRegardless()
      rejoin.shown(now: Date().timeIntervalSince1970)   // macOS gets its moment before the every desktop check judges it
      NSAnimationContext.runAnimationGroup { c in c.duration = 0.16; p.animator().alphaValue = 1 }
      startWatching()
      followSpace("placed")
    }
    refreshMouse()
  }
  private func makePanel() -> OrbPanel {
    let p = OrbPanel(contentRect: NSRect(x: 0, y: 0, width: 1, height: 1), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isOpaque = false
    p.backgroundColor = .clear
    p.hasShadow = false
    p.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 2)   // the island's level, below its check-in cards
    p.hidesOnDeactivate = false
    p.isReleasedWhenClosed = false
    p.collectionBehavior = IslandPlace.spaces                                  // every desktop and full screen app
    p.ignoresMouseEvents = true
    p.setAccessibilityLabel(OrbWords.orbAria)
    p.contentView = view
    panel = p
    return p
  }
  /// Ordered out and tucked to one point: nothing invisible is ever left over the screen (ScreenGuard, Mission Control).
  private func hidePanel() {
    stopWatching()
    hold.reset(); stageRect = nil; placedOn = nil
    rejoinCheck?.cancel(); rejoinCheck = nil
    guard let p = panel, p.isVisible || p.frame.width > 1 else { return }
    p.orderOut(nil)
    p.ignoresMouseEvents = true
    p.setFrame(NSRect(x: p.frame.minX, y: p.frame.maxY - 1, width: 1, height: 1), display: false)
  }

  // MARK: - every desktop (Master 1.90, OrbScreenCore.swift: the island's watchdog, IslandRejoinCore, shared)

  private var rejoin = IslandRejoinCore(who: "Master orb")
  private var rejoinCheck: DispatchWorkItem?
  /// The pointer has it: pressed, held, dragged, or a chat picked up (the pointer owns the panel then).
  private var held: Bool {
    if case .none = press {} else { return true }
    guard let e = engine else { return false }
    return e.holding || e.mode == .drag
  }
  /// A few property reads: only when the orb is drawn and its panel ordered in, yet it is missing from the desktop in
  /// front, is it put back, once; still missing a moment later, it gets a new window. It looks again by itself until it
  /// is back, so the resting display link does not matter, and a burst of calls does nothing extra.
  private func followSpace(_ why: String) {
    guard started, let p = panel, let e = engine else { return }
    let i = OrbScreenCore.rejoinInput(panelVisible: p.isVisible, onActiveSpace: p.isOnActiveSpace, orbOn: e.orbOn,
                                      blocked: blocked || isBlocked(), held: held, now: Date().timeIntervalSince1970)
    let d = rejoin.step(i, why: why)
    d.logs.forEach { masterLog($0) }
    switch d.action {
    case .none, .wait: break
    case .rejoin: joinAllSpaces(p)
    case .rebuild: rebuildPanel()
    }
    rejoinCheck?.cancel(); rejoinCheck = nil
    guard let wait = d.recheckIn else { return }
    let w = DispatchWorkItem { [weak self] in self?.rejoinCheck = nil; self?.followSpace("check") }
    rejoinCheck = w
    DispatchQueue.main.asyncAfter(deadline: .now() + wait, execute: w)
  }
  /// A moment after an unlock or the screens waking: macOS puts its desktops back first.
  private func followSpaceSoon(_ why: String) {
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.followSpace(why) }
  }
  /// The pointer let go (a press, a drag, a chat picked up, or the orb pulled out of the island): while it held the orb
  /// the watchdog did nothing and set no look again, so it looks now, and once more when macOS has settled the window's
  /// desktop after the button came up (the island's rejoinAfterMove). Nothing is retried while it is held.
  private func followAfterRelease(_ why: String) {
    followSpace(why)
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
      guard let self, !self.held else { return }
      self.followSpace(why)
    }
  }
  /// Put back on every desktop (the behaviour cleared and set again, so AppKit really tells macOS), then ordered out and
  /// straight back in on the desktop in front. Same window, frame and level; never key, Master never activates.
  private func joinAllSpaces(_ p: OrbPanel) {
    p.collectionBehavior = []
    p.collectionBehavior = IslandPlace.spaces
    guard IslandPlace.rejoin(visible: p.isVisible, onActiveSpace: p.isOnActiveSpace, dragging: held), !blocked, !isBlocked() else { return }
    p.orderOut(nil)
    p.orderFrontRegardless()
  }
  /// macOS has stopped keeping this window on every desktop and putting it back did not help: a new window, as a
  /// relaunch would make, with the same view, frame and level. Never in a test copy (its self test holds the window).
  private func rebuildPanel() {
    guard let old = panel, !test, !blocked, !isBlocked() else { return }
    let frame = old.frame, mouse = old.ignoresMouseEvents
    old.orderOut(nil)
    old.setFrame(NSRect(x: frame.minX, y: frame.maxY - 1, width: 1, height: 1), display: false)   // nothing invisible left over the screen
    old.contentView = nil
    old.close()
    panel = nil
    let p = makePanel()
    p.setFrame(frame, display: false)
    p.ignoresMouseEvents = mouse
    p.alphaValue = 1
    rejoin.shown(now: Date().timeIntervalSince1970)
    p.orderFrontRegardless()
    refreshMouse()
  }

  // MARK: - the pointer: clicks only count on the drawn shapes

  private func point(_ p: NSPoint = OrbitTest.mouse) -> CGPoint { OrbZones.fromScreen(p, frame: screenFrame) }
  private func startWatching() {
    guard monitors.isEmpty, !test else { return }
    let mask: NSEvent.EventTypeMask = [.mouseMoved, .leftMouseDragged]
    if let g = NSEvent.addGlobalMonitorForEvents(matching: mask, handler: { [weak self] _ in
      guard !Protected.front else { return }
      self?.refreshMouse()
    }) { monitors.append(g) }
    if let l = NSEvent.addLocalMonitorForEvents(matching: mask, handler: { [weak self] e in
      guard !Protected.front else { return e }
      self?.refreshMouse()
      return e
    }) { monitors.append(l) }
  }
  private func stopWatching() { monitors.forEach(NSEvent.removeMonitor); monitors = [] }
  /// A few comparisons per mouse move: the panel takes the mouse only while the pointer is on the circle, a chat or the card.
  private func refreshMouse() {
    guard let p = panel, p.isVisible, let e = engine, !blocked else { return }
    if case .orb = press { return }                        // mid press or drag the panel keeps the mouse
    let hit = e.hit(point(), now: now)
    let inside = hit != .none
    if p.ignoresMouseEvents == inside { p.ignoresMouseEvents = !inside }
    var over: String?
    if case .pill(let id) = hit { over = id }
    if over != hoverId { hoverId = over; e.hover(over, now: now); kick() }
  }
  private var hoverId: String?
  private var popFrom: CGPoint?

  private func mouseDown(_ ev: NSEvent) {
    guard let e = engine, !blocked else { return }
    let p = point()
    switch e.hit(p, now: now) {
    case .orb: press = .orb; e.orbDown(p, now: now)
    case .pill(let id): press = .pill(id); e.pillDown(id, now: now); e.pillGrab(id, at: p)   // zero gravity: a chat can be picked up at once
    case .cardClose: e.cardDismissed(now: now)
    case .card, .none: press = .none
    }
    kick()
  }
  private func mouseDragged(_ ev: NSEvent) {
    guard let e = engine else { return }
    switch press {
    case .orb: e.orbMove(point(), now: now)
    case .pill(let id): e.pillMove(id, to: point(), now: now)
    case .none: return
    }
    kick()
  }
  private func mouseUp(_ ev: NSEvent) {
    guard let e = engine else { return }
    let p = point()
    switch press {
    case .orb: e.orbUp(p, now: now)
    case .pill(let id): e.pillUp(id, inside: e.hit(p, now: now) == .pill(id), now: now)
    case .none: break
    }
    press = .none
    kick()
    followAfterRelease("drag")   // the watchdog rests while the pointer holds the orb: it looks again on release (Master 1.90)
  }
  private func rightDown(_ ev: NSEvent) {
    guard let e = engine, !blocked else { return }
    let at = OrbitTest.mouse
    switch e.hit(point(), now: now) {
    case .orb: if e.orbMenu(now: now) { press = .none; kick(); showOrbMenu(at: at) }
    case .pill(let id): showChatMenu(id, at: at)
    default: break
    }
  }

  // MARK: - the right click menus: the prototype's dark menus (the developer's Q8, OrbitMenu.swift)

  /// The circle's menu: History and Settings, fold the chats in or show them, tuck it into the island or bring it out.
  func orbMenuLines() -> [OrbMenuLine] {
    guard let e = engine else { return [] }
    return OrbMenus.orb(chats: e.open.count, history: OrbitFeed.shared.history.count, docked: e.docked, tucked: e.tucked, canDock: OrbitIsland.dockRect() != nil, tidy: e.free.custom || e.kept != nil)
  }
  /// A chat's menu: Open (where it opens), Close task.
  func chatMenuLines(_ id: String) -> [OrbMenuLine] {
    guard let e = engine, let p = e.pill(id) else { return [] }
    return OrbMenus.chat(title: p.title, app: p.app, launch: OrbitFeed.shared.launchesInCLI(id))
  }
  private func showOrbMenu(at p: CGPoint, swap: Bool = false) {
    guard !blocked, !Protected.front else { return }
    let lines = orbMenuLines()
    guard !lines.isEmpty else { return }
    OrbMenu.shared.open(lines, at: p, screen: screen, swap: swap, sound: { [weak self] in self?.play(.click) }) { [weak self] id in self?.orbMenuChose(id, at: p) }
  }
  private func orbMenuChose(_ id: String, at p: CGPoint) {
    guard let e = engine else { return }
    switch id {
    case "history": openHistory(menuAt: p)
    case "settings": openSettings()
    case "fold": e.toggleTuck(now: now); kick()
    case "tidy": e.tidyUp(now: now); kick()
    case "dock": e.dock(now: now); kick()
    case "undock": blobClicked()
    default: break
    }
  }
  private func showChatMenu(_ id: String, at p: CGPoint) {
    guard !blocked, !Protected.front else { return }
    let lines = chatMenuLines(id)
    guard !lines.isEmpty else { return }
    OrbMenu.shared.open(lines, at: p, screen: screen, sound: { [weak self] in self?.play(.click) }) { [weak self] choice in
      guard let self, let e = self.engine else { return }
      switch choice {
      case "open": e.pillDown(id, now: self.now); e.pillUp(id, inside: true, now: self.now); self.kick()
      case "launch": OrbitFeed.shared.launchCLI(id)   // Launch in CLI: only on this click
      case "close": OrbitFeed.shared.closeTask(id)   // folds it into History; the chat itself is never ended
      default: break
      }
    }
  }
  /// A right click on the island's blob: the same menu, there.
  private func orbMenu(at screenPoint: CGPoint) {
    guard !blocked, engine != nil else { return }
    showOrbMenu(at: screenPoint)
  }

  // MARK: - History, Settings

  /// History, in the place of the menu it was chosen from (`menuAt`), with Back to that menu (Q8).
  private func openHistory(menuAt: CGPoint? = nil) {
    guard !blocked, let e = engine else { return }
    let c = e.docked ? (OrbitIsland.blobCentre() ?? CGPoint(x: screenFrame.midX, y: screenFrame.maxY - 60)) : OrbZones.toScreen(CGPoint(x: e.x, y: e.y), frame: screenFrame)
    let tones = Dictionary(uniqueKeysWithValues: OrbTone.allCases.map { ($0, prefs.colour($0)) })
    OrbitHistory.shared.open(near: c, radius: e.docked ? 14 : e.R0 + 10, screen: screen, colours: tones, menuAt: menuAt,
                             back: menuAt.map { m in { [weak self] in self?.showOrbMenu(at: m, swap: true) } })
  }
  /// The island morphs into the settings panel; every change there shows on the circle at once.
  private func openSettings() {
    guard !blocked, let e = engine, !settingsOpen else { return }
    settingsOpen = true
    OrbitIsland.openSettings(prefs: e.prefs, live: { [weak self] p in self?.live(p) }, placed: { [weak self] frame in
      guard let self, let e = self.engine else { return }
      self.settingsFrame = frame
      e.settings(panel: self.settingsObstacle, now: self.now)
      // The panel takes the island's place. Show the live orb as soon as there is a panel to preview beside.
      e.islandAway(true, now: self.now)
      self.kick()
    }, closed: { [weak self] in
      guard let self, let e = self.engine else { return }
      self.settingsOpen = false
      self.settingsFrame = nil
      e.settings(panel: nil, now: self.now)
      self.kick()
    })
  }
  private func live(_ p: OrbitPrefs) {
    guard let e = engine else { return }
    // the switch first: the feed writes it (and installs or removes its hooks), then the rest is kept beside it
    if p.enabled != e.prefs.enabled { OrbitFeed.shared.setEnabled(p.enabled) }
    e.apply(p, now: now)
    keep(e.prefs)
    kick()
  }

  // MARK: - out of the island (contract O12, O12b)

  /// A click on the island's blob: the island squeezes, then the orb flies its arc to where it last rested.
  private func blobClicked() {
    guard !blocked, let e = engine, e.docked else { return }
    OrbitIsland.launch { [weak self] from in
      guard let self, let e = self.engine else { return }
      e.launch(from: OrbZones.fromScreen(from, frame: self.screenFrame), velocity: nil, now: self.now)
      self.kick()
    }
  }
  /// A drag on the island's blob: the orb comes out under the pointer and is thrown with the drag's speed when let go.
  private func blobDrag(_ what: OrbitIsland.BlobDrag, _ at: CGPoint, _ v: CGVector) {
    guard !blocked, let e = engine else { return }
    let p = OrbZones.fromScreen(at, frame: screenFrame)
    switch what {
    case .began: e.dragOut(at: p, now: now)
    case .moved: e.orbMove(p, now: now)
    case .ended: e.orbMove(p, now: now); e.dragOutEnded(velocity: (vx: Double(v.dx), vy: -Double(v.dy)), now: now)   // the island counts y upwards
    }
    kick()
    if case .ended = what { followAfterRelease("drag out") }
  }
  /// The blob was stretched after the pointer and let go (only when the island draws the drag itself): fired out with that speed.
  private func blobFling(_ v: CGVector) {
    guard !blocked, let e = engine, e.docked else { return }
    OrbitIsland.launch { [weak self] from in
      guard let self, let e = self.engine else { return }
      e.launch(from: OrbZones.fromScreen(from, frame: self.screenFrame), velocity: (vx: Double(v.dx), vy: -Double(v.dy)), now: self.now)
      self.kick()
    }
  }
  // MARK: - the self test's view (OrbitSelfTest.swift; test copies only)

  var testEngine: OrbitEngine? { engine }
  var testPanel: NSPanel? { panel }
  var testScreenFrame: CGRect { screenFrame }
  var testTicking: Bool { ticker.running }
  /// What the settings panel does with a change, live.
  func testLive(_ p: OrbitPrefs) { live(p) }
  /// A restart, as start() makes the orb at launch: a new engine with what was kept (the orbit area's own suite), the
  /// feed's chats as they are. The prefs are the ones in memory (a test copy never saves them).
  func testRestart() {
    guard test, OrbitTest.on, started else { return }
    hidePanel(); ticker.stop()
    scene?.root.removeFromSuperlayer()
    let e = OrbitEngine(prefs: prefs, zones: zones())
    e.restoreFree(OrbFreeSaved.load(OrbitTest.defaults))
    let s = OrbitScene(engine: e)
    engine = e; scene = s
    e.islandDrawsAbsorb = true
    view.layer?.addSublayer(s.root)
    s.root.anchorPoint = .zero
    wire(e)
    refreshCalm()
    feedChanged(OrbitFeed.shared.chats)
  }

  /// Other parts of Master: a hint above the circle (plain words).
  func hint(_ text: String) { guard !blocked, let e = engine else { return }; e.showHint(text, now: now, seconds: 2.6); kick() }
}

// Master 1.90 Nebula launch scene (Cake.swift): where the orb is right now, read only, so the scene's orb ends where the real one
// is. Nothing here changes the orb, its prefs, its placement or its docking.
extension Orbit {
  func launchLook() -> CakeCore.OrbLook {
    guard let e = engine, prefs.enabled, !blocked else { return .none }
    if e.docked { return CakeCore.OrbLook(docked: true, centre: nil, diameter: 0) }
    guard e.orbOn else { return .none }
    return CakeCore.OrbLook(docked: false, centre: OrbZones.toScreen(CGPoint(x: e.x, y: e.y), frame: screenFrame),
                            diameter: CGFloat(max(e.sz.x, 1)))
  }
}

// MARK: - the note at the top of the screen when a chat is opened ("Opening Fix sync bug in Orca")

/// A small pill that drops in under the island for a moment. It never takes the mouse or the keyboard; once gone its
/// window is ordered out and tucked to 1x1.
final class OrbToast {
  static let shared = OrbToast()
  private var panel: OrbPanel?
  /// The self test: the last note's words and its window.
  private(set) var shownTitle = "", shownApp = ""
  var testWindow: NSWindow? { panel }
  private let box = OrbDrawLayer(), spin = OrbDrawLayer(), tick = OrbDrawLayer(), bar = OrbQuietLayer()
  private var work: [DispatchWorkItem] = []
  private func after(_ s: Double, _ f: @escaping () -> Void) { let w = DispatchWorkItem(block: f); work.append(w); DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w) }

  func show(title: String, app: String, fallback: Bool, screen: NSScreen?, below island: CGRect?) {
    guard !Protected.front, !IS_TEST_COPY || OrbitTest.on, let s = screen ?? NSScreen.main else { return }
    work.forEach { $0.cancel() }; work = []
    shownTitle = title; shownApp = app
    let lay = OrbToastLook.layout(title: title, app: app, fallback: fallback), pad: CGFloat = 60
    let p = panel ?? {
      let p = OrbPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
      p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = false
      p.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 2)
      p.hidesOnDeactivate = false; p.isReleasedWhenClosed = false; p.collectionBehavior = IslandPlace.spaces
      p.ignoresMouseEvents = true                           // it is only ever read
      let v = NSView(frame: .zero); v.wantsLayer = true
      for l in [box, bar, spin, tick] as [CALayer] { v.layer?.addSublayer(l) }
      p.contentView = v
      panel = p
      return p
    }()
    let size = CGSize(width: lay.size.width + pad * 2, height: lay.size.height + pad * 2)
    let top = min(island?.minY ?? s.visibleFrame.maxY, s.visibleFrame.maxY) - 12
    let f = NSRect(x: s.frame.midX - size.width / 2, y: top - lay.size.height - pad, width: size.width, height: size.height)
    p.setFrame(f, display: false)
    let scale = s.backingScaleFactor
    box.contentsScale = scale; box.frame = CGRect(origin: .zero, size: size); box.paint = lay.paint; box.setNeedsDisplay()
    // a spinner that becomes a tick, and a thin line that fills along the bottom
    let tc = CGPoint(x: pad + lay.tick.x, y: size.height - pad - lay.tick.y)
    for l in [spin, tick] { l.contentsScale = scale; l.bounds = CGRect(x: 0, y: 0, width: 18, height: 18); l.position = tc }
    spin.paint = { ctx, _ in
      ctx.setLineWidth(2); ctx.setStrokeColor(OrbPaint.white(0.26)); ctx.strokeEllipse(in: CGRect(x: 2.5, y: 2.5, width: 13, height: 13))
      ctx.setStrokeColor(OrbPaint.white(1)); ctx.addArc(center: CGPoint(x: 9, y: 9), radius: 6.5, startAngle: -.pi * 3 / 4, endAngle: -.pi / 4, clockwise: false); ctx.strokePath()
    }
    let done = OrbPaint.rgb(Orbit.shared.prefs.done)
    tick.paint = { ctx, _ in OrbPaint.check(ctx, at: CGPoint(x: 1.5, y: 1.5), size: 15, OrbPaint.color(done)) }
    spin.opacity = 1; tick.opacity = 0
    spin.removeAllAnimations()
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    if !calm {
      let turn = CABasicAnimation(keyPath: "transform.rotation.z"); turn.fromValue = 0; turn.toValue = -2 * Double.pi; turn.duration = 0.8; turn.repeatCount = .infinity
      spin.add(turn, forKey: "spin")
    }
    bar.backgroundColor = OrbPaint.color(OrbPaint.accent); bar.anchorPoint = CGPoint(x: 0, y: 0.5)
    bar.bounds = CGRect(x: 0, y: 0, width: lay.size.width - 42, height: 2); bar.position = CGPoint(x: pad + 21, y: pad + 1)
    bar.removeAllAnimations()
    let fill = CABasicAnimation(keyPath: "transform.scale.x"); fill.fromValue = 0; fill.toValue = 1; fill.duration = 1.1; fill.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.7, 0.2, 1)
    bar.add(fill, forKey: "fill")
    // it drops in with a small overshoot
    if let root = p.contentView?.layer {
      root.removeAllAnimations()
      if !calm {
        let move = CASpringAnimation(keyPath: "transform.translation.y"); move.fromValue = 16; move.toValue = 0; move.stiffness = 260; move.damping = 17; move.duration = move.settlingDuration
        root.add(move, forKey: "in")
      }
    }
    p.alphaValue = 0
    p.orderFrontRegardless()
    NSAnimationContext.runAnimationGroup { c in c.duration = 0.18; p.animator().alphaValue = 1 }
    after(1.05) { [weak self] in
      guard let self else { return }
      self.spin.removeAllAnimations(); self.spin.opacity = 0; self.tick.opacity = 1
      Orbit.shared.play(.opened)
    }
    after(2.5) { [weak self] in
      guard let self, let p = self.panel else { return }
      NSAnimationContext.runAnimationGroup({ c in c.duration = 0.18; p.animator().alphaValue = 0 }, completionHandler: { [weak self] in self?.hide() })
    }
  }
  /// At once: ordered out and tucked to one point (ScreenGuard, Mission Control).
  func hide() {
    work.forEach { $0.cancel() }; work = []
    guard let p = panel else { return }
    p.orderOut(nil)
    p.setFrame(NSRect(x: p.frame.midX, y: p.frame.maxY - 1, width: 1, height: 1), display: false)
  }
}
