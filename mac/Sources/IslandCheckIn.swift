import AppKit
import SwiftUI

// Master 1.87 the island morphing into a centred card and bouncing back (the developer, 9 Dec 2026: "Make the island itself morph smoothly from
// its place into a polished centred card, no separate black box, no jump or flicker", and "Dismissing plays a polished bounce
// animation back into the island with a matching sound effect"). Used by the progress check-in (IslandProgress.swift) and the
// bedtime check-in (BedCheck.swift). The numbers are IslandCheckInCore.swift (tested); this draws them.
//
// How: one still window, the stage, over the island and the middle of its screen. It never moves or resizes while a card is out.
// Inside it one shape grows from exactly the island's rectangle (flat on top under the notch, round as a pill) to the card, on one
// spring of one number (t). The stage fades in over the island as the real island fades out (IslandModel.buzzOut), so the
// island's words go softly and nothing pops. Going back runs t back to 0 into the island's spot, then the real island is there
// again and does its own landing bounce (Island.moment(.cardBack)) with a soft sound (only when the person dismissed it).
// Reduce motion (and a check-in let through Do Not Disturb): the card fades in and out in the middle, the island stays.
//
// Never over 1Password or Signal: nothing opens while either is in front, and the card goes at once when one comes to the front
// (Protected.front). It never takes the keyboard, except the bedtime check-in's yes box after the person clicked "I know what I'm
// doing" (a panel that does not activate Master). Mission Control: the stage ignores the mouse except over the card, and once closed
// it is ordered out and tucked to 1x1 (ScreenGuard), so no invisible window is ever left covering the screen.

final class CheckInPanel: NSPanel {
  /// Only the bedtime check-in's yes box, and never while 1Password or Signal is in front.
  var takesKeys = false
  override var canBecomeKey: Bool { takesKeys && !Protected.front }
  override var canBecomeMain: Bool { false }
  override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}

final class CheckInStage: ObservableObject {
  /// 0 the island, 1 the card.
  @Published var t: Double = 0
  /// The whole stage's opacity (the cross fade with the real island, and the calm fade).
  @Published var shown: Double = 1
  @Published var morph = CheckInCore.Morph(from: .zero, to: CGRect(x: 0, y: 0, width: 1, height: 1), fromTop: 0, fromBottom: 0)
  @Published var size = CGSize(width: 1, height: 1)
  @Published var content = AnyView(EmptyView())
}

/** The card's surface: deep black like the island, a soft sheen from the top, a hairline edge and a soft shadow that grow in with
 *  the card (chrome 0 on the island, so the shape there is exactly the island's black). */
struct CheckInSurface: View {
  var top: CGFloat
  var bottom: CGFloat
  var chrome: Double
  var body: some View {
    let shape = IslandShape(top: top, bottom: bottom)
    ZStack {
      shape.fill(Color.black)
      shape.fill(LinearGradient(colors: [Color(white: 0.16), Color(white: 0.05), .black], startPoint: .top, endPoint: .bottom)).opacity(chrome)
      shape.stroke(LinearGradient(colors: [Color.white.opacity(0.22), Color.white.opacity(0.06)], startPoint: .top, endPoint: .bottom), lineWidth: 1).opacity(chrome)
    }
  }
}
/** One frame of the morph, a pure function of t (so the self test draws the very frames the animation shows). */
struct MorphLayer: View, Animatable {
  var t: Double
  var morph: CheckInCore.Morph
  var content: AnyView
  var animatableData: Double { get { t } set { t = newValue } }
  var body: some View {
    let f = morph.at(t)
    let shape = IslandShape(top: f.top, bottom: f.bottom)
    let scale = min(f.rect.width / max(1, morph.to.width), f.rect.height / max(1, morph.to.height))
    ZStack(alignment: .topLeading) {
      Color.clear
      ZStack(alignment: .top) {
        CheckInSurface(top: f.top, bottom: f.bottom, chrome: f.chrome)
        content
          .frame(width: morph.to.width, height: morph.to.height, alignment: .topLeading)
          .scaleEffect(scale, anchor: .top)
          .frame(width: f.rect.width, height: f.rect.height, alignment: .top)
          .opacity(f.content)
          .clipShape(shape)
      }
      .frame(width: f.rect.width, height: f.rect.height)
      .compositingGroup()
      .shadow(color: .black.opacity(0.42 * f.chrome), radius: 26, y: 12)
      .offset(x: f.rect.minX, y: f.rect.minY)
    }
  }
}

struct CheckInStageView: View {
  @ObservedObject var m: CheckInStage
  var body: some View {
    MorphLayer(t: m.t, morph: m.morph, content: m.content)
      .frame(width: m.size.width, height: m.size.height, alignment: .topLeading)
      .opacity(m.shown)
      .environment(\.colorScheme, .dark)
  }
}

final class IslandCheckIn {
  static let shared = IslandCheckIn()
  let m = CheckInStage()
  private var win: CheckInPanel?
  private(set) var isOpen = false
  private(set) var kind: CheckInCore.Kind = .progress
  private var closing = false
  private var calm = false
  /// The real island is hidden under the stage (not calm, and the island was on screen when it opened).
  private var real = false
  private var stageRect = NSRect.zero
  private var cardRect = NSRect.zero
  private var work: [DispatchWorkItem] = []
  private var monitors: [Any] = []
  private var onEsc: () -> Void = {}
  private var onDouble: () -> Void = {}
  /// Master 1.91, the Sleep chooser only: its owner hears when the stage never reached the screen and was taken down
  /// (StageWatchCore). Every other card passes no hook and is never watched.
  private var onLost: (() -> Void)?
  private var watch = StageWatchCore()
  /// One number per card opened: a look is bound to the card it was started for.
  private var openToken = 0
  private var watchCheck: DispatchWorkItem?
  private var watchers: [(NotificationCenter, NSObjectProtocol)] = []
  private let test = ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil
  /// The card on screen (bottom left origin), for the self test and the mouse.
  var cardOnScreen: NSRect? { isOpen ? cardRect : nil }
  var window: NSWindow? { win }

  /** The island now: its shape on screen and its top and bottom radii, or nil when it is not on screen. */
  static func islandNow() -> (rect: NSRect, top: CGFloat, bottom: CGFloat, screen: CGRect)? {
    let isl = Island.shared
    guard let a = isl.timerAnchor() else { return nil }
    let md = isl.model, r = a.shape
    if md.pill || md.inBar {
      let rad = md.expanded ? min(md.openRadius, r.height / 2) : r.height / 2
      return (r, rad, rad, a.screen)
    }
    return (r, 0, min(md.notchParts().radius, r.height / 2), a.screen)
  }

  private func after(_ s: Double, _ f: @escaping () -> Void) {
    let w = DispatchWorkItem(block: f); work.append(w)
    DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w)
  }
  private func cancelAll() { work.forEach { $0.cancel() }; work = [] }

  private func ensure() -> CheckInPanel {
    if let w = win { return w }
    let p = CheckInPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = false
    p.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 3)   // just above the real island
    p.hidesOnDeactivate = false; p.isReleasedWhenClosed = false
    p.collectionBehavior = IslandPlace.spaces
    p.ignoresMouseEvents = true
    p.setAccessibilityLabel("Island check-in")
    let host = IslandHost(rootView: CheckInStageView(m: m))
    host.sizingOptions = []   // the SwiftUI frame never sets the window's size limits: once closed it tucks to 1x1 (ScreenGuard)
    p.contentView = host
    win = p
    return p
  }
  private func local(_ r: NSRect) -> CGRect { CheckInCore.local(r, in: stageRect) }
  /// The one place the stage gets its playing frame (on open, and on a put back or new window of the same card: the same frame).
  private func placeStage(_ w: NSWindow) { w.setFrame(stageRect, display: true) }

  /**
   * Opens a card out of the island. False when it cannot now (1Password or Signal in front, already open, or the island is not on
   * screen and `standIn` is false). `standIn`: with the island not on screen, it grows from a small pill at the top centre.
   * `esc` and `double`: what Escape and a double click anywhere do (the bedtime check-in passes its own rules).
   * `place`: Master 1.90, where the card goes given the island's rectangle and its screen (a timeline reminder sits just under the
   * island); nil is the middle of the screen as before.
   * `lost`: Master 1.91, the Sleep chooser only (kind lull): the stage never reached the desktop in front and was taken down
   * (StageWatchCore), so the owner forgets its chooser and a fresh press opens a new one. nil (every other card): not watched.
   */
  @discardableResult
  func open(kind: CheckInCore.Kind, card: CGSize, calm: Bool, standIn: Bool = false, content: AnyView,
            place: ((CGRect, CGRect) -> CGRect)? = nil, lost: (() -> Void)? = nil,
            esc: @escaping () -> Void, double: @escaping () -> Void) -> Bool {
    guard !isOpen, !Protected.front else { return false }
    OrbitIslandHub.shared.cardOpening()   // the Dynamic Orb's settings panel steps aside for a card (OrbitIsland.swift)
    let isl = Island.shared
    let now = Self.islandNow()
    if now == nil && !standIn { return false }
    let screen = now?.screen ?? (NSScreen.main ?? NSScreen.screens.first)?.frame ?? CGRect(x: 0, y: 0, width: 1440, height: 900)
    let from = now?.rect ?? CheckInCore.standIn(screen: screen, menuBar: NSStatusBar.system.thickness)
    let cardR = place?(from, screen) ?? CheckInCore.middle(of: screen, size: card)
    stageRect = CheckInCore.stage(island: from, card: cardR)
    cardRect = cardR
    cancelAll()
    self.kind = kind; self.calm = calm; onEsc = esc; onDouble = double; onLost = kind == .lull ? lost : nil
    openToken &+= 1
    isOpen = true; closing = false
    real = now != nil && !calm
    let w = ensure()
    w.takesKeys = false
    w.ignoresMouseEvents = true
    var tx = Transaction(); tx.disablesAnimations = true
    withTransaction(tx) {
      m.size = stageRect.size
      m.morph = CheckInCore.Morph(from: local(from), to: local(cardR), fromTop: now?.top ?? from.height / 2, fromBottom: now?.bottom ?? from.height / 2)
      m.content = content
      m.t = calm ? 1 : 0
      m.shown = 0
    }
    placeStage(w)
    w.orderFrontRegardless()
    masterLog("Master island check-in: \(kind.rawValue) card out\(calm ? " (calm)" : "")\(now == nil ? " (stand-in island)" : "")")
    // The next turn, once the stage has drawn the island's shape exactly over the island: the cross fade and the spring start
    // together, so the island lifts off its spot as one piece.
    DispatchQueue.main.async { [weak self] in
      guard let self, self.isOpen, !self.closing else { return }
      if calm { withAnimation(.easeOut(duration: 0.24)) { self.m.shown = 1 }; return }
      withAnimation(.easeOut(duration: CheckInCore.handOver)) {
        self.m.shown = 1
        if self.real { isl.model.buzzOut = true }
      }
      // Once the stage's shape has taken the island's place (the island's words gone softly, the shape the same black in the
      // same spot), it grows: never a half see through shape moving over the screen.
      self.after(CheckInCore.handOver) {
        withAnimation(.spring(response: CheckInCore.out.response, dampingFraction: CheckInCore.out.damping)) { self.m.t = 1 }
      }
    }
    startMonitors()
    if watched { startWatchers(); watch.opened(now: CACurrentMediaTime(), token: openToken); lookSoon(StageWatchCore.settle + 0.05, token: openToken) }
    after(calm ? 0.25 : CheckInCore.handOver + CheckInCore.settle(CheckInCore.out) * 0.6) { [weak self] in self?.pointer() }
    return true
  }

  /** The card's size changed while it is out (nothing in 1.87 needs it yet: both cards keep one size). */
  var cardSize: CGSize { cardRect.size }

  /**
   * Back into the island: the words go, the card shrinks back into the island's spot on its spring, and the real island lands with
   * its own small bounce. `sound`: the person dismissed it (Escape, a double click, a button), not a time out.
   */
  func close(sound: Bool, then: (() -> Void)? = nil) {
    guard isOpen, !closing, let w = win else { return }
    closing = true
    cancelAll(); stopMonitors()
    w.ignoresMouseEvents = true
    unkey()
    let now = Self.islandNow()
    let fade = calm || now == nil || NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    if fade {
      if sound { playBack(landAt: 0.16) }
      withAnimation(.easeIn(duration: 0.2)) { m.shown = 0; if now == nil { m.t = 0 } }
      after(0.22) { [weak self] in self?.finish(land: false, then: then) }
      return
    }
    // Aim at where the island is now (it may have moved meanwhile): the start point moves with no animation, at a moment where
    // the card is full size, so nothing visible jumps.
    if let n = now, stageRect.contains(n.rect) {
      var tx = Transaction(); tx.disablesAnimations = true
      withTransaction(tx) { m.morph.from = local(n.rect); m.morph.fromTop = n.top; m.morph.fromBottom = n.bottom }
    }
    let land = CheckInCore.settle(CheckInCore.back, eps: 0.004)
    if sound { playBack(landAt: land) }
    withAnimation(.spring(response: CheckInCore.back.response, dampingFraction: CheckInCore.back.damping)) { m.t = 0 }
    after(land) { [weak self] in self?.finish(land: true, then: then) }
  }

  /** At once, with no animation and no sound (1Password or Signal came to the front, private mode, the task changed). */
  func hideNow() {
    guard isOpen else { return }
    cancelAll(); stopMonitors(); unkey()
    var tx = Transaction(); tx.disablesAnimations = true
    withTransaction(tx) { Island.shared.model.buzzOut = false }
    tuck()
    isOpen = false; closing = false; onLost = nil
  }

  private func finish(land: Bool, then: (() -> Void)?) {
    var tx = Transaction(); tx.disablesAnimations = true
    withTransaction(tx) { Island.shared.model.buzzOut = false }   // the same shape, the same spot: the real island takes over
    tuck()
    isOpen = false; closing = false; onLost = nil
    if land && real { Island.shared.moment(.cardBack) }          // the island's own landing bounce
    then?()
  }

  /** Ordered out and tucked to one point at its corner: nothing invisible is left over the screen (ScreenGuard, Mission Control). */
  private func tuck() {
    guard let w = win else { return }
    w.orderOut(nil)
    w.ignoresMouseEvents = true
    var tx = Transaction(); tx.disablesAnimations = true
    withTransaction(tx) { m.content = AnyView(EmptyView()); m.shown = 0; m.t = 0; m.size = CGSize(width: 1, height: 1) }
    w.setFrame(NSRect(x: stageRect.minX, y: stageRect.maxY - 1, width: 1, height: 1), display: false)
  }

  private func playBack(landAt: Double) {
    let tones = CheckInCore.backTones(landAt: landAt).map { Sfx.Tone(f: $0.f, to: $0.to, dur: $0.dur, peak: $0.peak, wave: $0.wave, at: $0.at) }
    BigIslandSound.play("checkin-back-\(Int(landAt * 1000))", tones, 0.45)   // never in a test copy, never while Do Not Disturb mutes sounds
  }

  // ---------- the keyboard (the bedtime check-in's yes box only) ----------
  /** Lets the card take typing, after the person clicked into it; never over 1Password or Signal. */
  func takeKeys() {
    guard isOpen, !Protected.front, let w = win else { return }
    w.takesKeys = true
    if test { return }   // a test copy never takes the developer's keyboard (the self test checks the rule, not a real key window)
    w.ignoresMouseEvents = false
    w.makeKey()
  }
  /** The yes box went back to the buttons: the keyboard goes back to whatever had it. */
  func releaseKeys() { unkey(); pointer() }
  private func unkey() {
    guard let w = win else { return }
    w.takesKeys = false
    if w.isKeyWindow { w.resignKey() }
  }

  /** 1Password or Signal came to the front: gone at once (the caller decides whether it comes back later). */
  func protectedChanged() { if Protected.front { hideNow() } }

  // ---------- Escape, a double click anywhere, and the mouse over the card ----------
  private func pointer() {
    guard isOpen, !closing, let w = win else { return }
    let inCard = cardRect.contains(OrbitTest.mouse)
    if w.isKeyWindow { w.ignoresMouseEvents = false; return }
    if w.ignoresMouseEvents == inCard { w.ignoresMouseEvents = !inCard }
  }
  private func startMonitors() {
    stopMonitors()
    let key: (NSEvent) -> Void = { [weak self] e in
      guard !Protected.front, e.keyCode == 53, let self, self.isOpen, !self.closing else { return }
      self.onEsc()
    }
    let mouse: (NSEvent) -> Void = { [weak self] e in
      guard let self, self.isOpen, !self.closing else { return }
      if e.type == .mouseMoved || e.type == .leftMouseDragged { self.pointer(); return }
      if e.type == .leftMouseDown, !Protected.front, CheckInCore.closesOnDoubleClick(self.kind, clicks: e.clickCount) { self.onDouble() }
    }
    if let l = NSEvent.addLocalMonitorForEvents(matching: [.keyDown], handler: { e in if !Protected.front { key(e) }; return e }) { monitors.append(l) }   // never swallowed
    // Escape in any app closes only the progress check-in; the bedtime card hears Escape only in its own yes box.
    // Master 1.88: 1Password or Signal in front is checked here first, before the key is looked at or kept for later.
    if let g = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown], handler: { [weak self] e in
      guard !Protected.front, e.keyCode == 53 else { return }
      DispatchQueue.main.async { if let k = self?.kind, CheckInCore.closesOnEsc(k) { key(e) } }
    }) { monitors.append(g) }
    if let l = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .mouseMoved, .leftMouseDragged], handler: { e in mouse(e); return e }) { monitors.append(l) }
    if let g = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .mouseMoved, .leftMouseDragged], handler: { e in DispatchQueue.main.async { mouse(e) } }) { monitors.append(g) }
  }
  private func stopMonitors() {
    monitors.forEach { NSEvent.removeMonitor($0) }; monitors = []
    watchers.forEach { $0.0.removeObserver($0.1) }; watchers = []
    watchCheck?.cancel(); watchCheck = nil
  }

  // ---------- Master 1.91: the stage really on screen (StageWatchCore) ----------
  /// The Sleep chooser is out with its lost hook: the only card the watch looks at.
  private var watched: Bool { isOpen && kind == .lull && onLost != nil }
  /** Looks at the Sleep chooser's stage now: a few property reads, never blocking. Also when Sleep is pressed again while the
   *  chooser is out (LullIsland.fromPage). Any other card: nothing. */
  func lookAtStage(_ why: String) { look(why, token: openToken) }
  private func look(_ why: String, token: Int) {
    guard token == openToken, watched, !closing, let w = win else { return }
    watchCheck?.cancel(); watchCheck = nil
    // The gates first: over 1Password or Signal, locked, Sleep mode, Sentry mode or a test copy, nothing below is read.
    let gated = test || Protected.front || MacState.locked() || SleepScreen.shared.isUp || Sentry.shared.engaged
    guard let i = StageWatchCore.read(gated: gated, {
      StageWatchCore.Input(token: token, open: isOpen, closing: closing, ordered: w.isVisible, onActiveSpace: w.isOnActiveSpace,
                           onScreen: NSScreen.screens.contains { $0.frame.intersects(w.frame) }, now: CACurrentMediaTime(),
                           noShow: PrivateHold.shared.on)
    }) else { return }
    let d = watch.step(i, why: why)
    d.logs.forEach { masterLog($0) }
    switch d.action {
    case .none, .wait: break
    case .rejoin: rejoinStage(w)
    case .rebuild: rebuildStage()
    case .giveUp: lostStage()
    }
    if let s = d.recheckIn { lookSoon(s, token: token) }
  }
  private func lookSoon(_ s: Double, token: Int) {
    watchCheck?.cancel()
    let w = DispatchWorkItem { [weak self] in self?.watchCheck = nil; self?.look("check", token: token) }
    watchCheck = w
    DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w)
  }
  /** Back on every desktop and ordered in again where the card is (the island's own put back, Island.joinAllSpaces). */
  private func rejoinStage(_ w: CheckInPanel) {
    w.collectionBehavior = []
    w.collectionBehavior = IslandPlace.spaces
    if w.frame != stageRect { placeStage(w) }
    w.orderOut(nil)
    w.orderFrontRegardless()
  }
  /** A new window for the same stage (as Island.rebuildPanel: putting the same window back never mends a window macOS has
   *  stopped keeping on every desktop). Same model, place, level and mouse rule; it never becomes key, Master never activates. */
  private func rebuildStage() {
    guard let old = win, !test else { return }
    let mouse = old.ignoresMouseEvents
    if old.isKeyWindow { old.resignKey() }
    old.takesKeys = false
    old.orderOut(nil)
    old.contentView = nil
    old.close()
    win = nil
    let p = ensure()
    p.takesKeys = false
    p.ignoresMouseEvents = mouse
    placeStage(p)
    p.orderFrontRegardless()
  }
  /** Given up: the stage goes at once with no animation and no sound (hideNow clears buzzOut, so the island shape is back), and
   *  the Sleep chooser hears it and forgets itself, counted as cancelled. */
  private func lostStage() {
    let lost = onLost
    hideNow()
    lost?()
  }
  private func startWatchers() {
    let ws = NSWorkspace.shared.notificationCenter, nc = NotificationCenter.default, t = openToken
    let a = ws.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main) { [weak self] _ in self?.look("desktop change", token: t) }
    let b = nc.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in self?.look("screens changed", token: t) }
    watchers = [(ws, a), (nc, b)]
  }
}
