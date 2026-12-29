import AppKit
import SwiftUI

// Master 1.80 the island's grey bar (the developer, 1 Dec 2026): when the Dynamic Island is off (or hidden, or has nothing to show),
// a small grey bar stays where it was, at least while the Tab list is up ("When you go on the tab overlay, I want the
// small grey bar to be visible"), and faint all the time with "Always, faint" chosen in Settings. Right click it: Turn
// on brings the island back (the bar stretches, lights up and pinches into a dot the island is born from, with a sound).
// The island's own grey line menu gains Turn off and Turn off and hide the bar (the island pinches away, with a sound,
// and the bar grows out of where it was). The rules are IslandGhostBarCore.swift; the answers are saved by the page
// (web src/island.ts islandMessage, src/core/islandbar.ts), so every Mac and the phone hear the same.
//
// Its window: a small non activating panel (never key, never main, Master never activates), only as big as the bar's click
// target, ordered out whenever the bar is not wanted, so nothing invisible ever covers the screen (ScreenGuard.swift)
// and Mission Control sees nothing. Never over 1Password or Signal (gone while either is in front, and its menu never
// opens then). Not in a self test copy at all. Island.swift only calls in here (update, shapeChanged, protectedChanged,
// its menu), so its own code stays as it was.
final class GhostBarPanel: NSPanel {
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }
  override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}

final class GhostBarModel: ObservableObject {
  @Published var shown = false      // grown in (false: a short sliver, faded)
  @Published var faint = false      // "Always, faint" outside the Tab list
  @Published var hover = false
  @Published var stretch = false    // Turn on: wide and white
  @Published var dot = false        // pinched into the dot the island is born from (or the bar grows out of)
  @Published var nudge: CGFloat = 0 // a left click: a small shake that says "right click me"
}

struct GhostBarView: View {
  @ObservedObject var m: GhostBarModel
  var body: some View {
    let w: CGFloat = m.dot ? 7 : m.stretch ? 92 : m.hover ? 40 : 32
    let h: CGFloat = m.dot ? 7 : m.stretch ? 4 : 3
    ZStack {
      Capsule()
        .fill(m.stretch || m.dot ? Color.white : Color(white: m.hover ? 0.78 : 0.62))
        .frame(width: w, height: h)
        .shadow(color: .black.opacity(0.45), radius: 1.2, y: 0.5)
        .shadow(color: .white.opacity(m.stretch ? 0.7 : 0), radius: m.stretch ? 6 : 0)
        .scaleEffect(x: m.shown ? 1 : 0.25, y: 1, anchor: .center)
        .opacity(m.shown ? (m.faint && !m.hover && !m.stretch ? 0.42 : 1) : 0)
        .offset(x: m.nudge)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

/// Hover, the right click menu and a left click's nudge (the panel never becomes key: first mouse counts).
final class GhostBarHost: NSHostingView<GhostBarView> {
  var onHover: ((Bool) -> Void)?
  var onRight: ((NSEvent) -> Void)?
  var onLeft: (() -> Void)?
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  private var area: NSTrackingArea?
  override func updateTrackingAreas() {
    super.updateTrackingAreas()
    if let a = area { removeTrackingArea(a) }   // only its own: SwiftUI keeps its areas
    let a = NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self)
    area = a
    addTrackingArea(a)
  }
  override func mouseEntered(with e: NSEvent) { onHover?(true) }
  override func mouseExited(with e: NSEvent) { onHover?(false) }
  override func rightMouseDown(with e: NSEvent) { onRight?(e) }
  override func mouseDown(with e: NSEvent) { if e.modifierFlags.contains(.control) { onRight?(e) } else { onLeft?() } }
}

final class IslandGhostBar {
  static let shared = IslandGhostBar()
  typealias Core = IslandGhostBarCore
  private let test = ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil
  private var panel: GhostBarPanel?
  private var tip: NSPanel?
  let model = GhostBarModel()
  /// The page's choice (nil: none sent, so no bar) and the island's mode from its last state.
  private(set) var bar: Core.Show?
  private(set) var mode = "notch"
  /// The island's sound switch (settings.island.sounds), from the same state.
  private var islandSounds = true
  private var overlay = false
  private var screenLocked = false
  /// A Turn on or Turn off of the bar's own is playing: the bar is the scene's, refresh() leaves it alone.
  private var busy = false
  private var turningOn = false, turningOff = false
  /// The island was held off (hatchHold) or pinched away (hatchExit) by this bar, so this bar lets it go.
  private var heldByBar = false
  private var startedAt = Date.distantPast
  private var answerWait: DispatchWorkItem?
  private var hideGen = 0
  private var tipWork: DispatchWorkItem?
  private var watching = false
  private var spot: Core.Spot?
  private var lastOn: String? { UserDefaults.standard.string(forKey: Core.lastOnKey) }
  private var calm: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
  /// The bar's click target (the window), and the room it needs while it stretches.
  static let restSize = NSSize(width: 60, height: 16), playSize = NSSize(width: 120, height: 24)

  // ---------- what it hears ----------
  /// Every state from the page (Island.update), before the island acts on it.
  func islandState(_ d: [String: Any], mode m: String) {
    guard !test else { return }
    watch()
    bar = Core.show(d["bar"])
    islandSounds = (d["sounds"] as? Bool) != false
    if let keep = Core.remember(m, was: lastOn) { UserDefaults.standard.set(keep, forKey: Core.lastOnKey) }
    mode = m
    if turningOn && m != "off" { finishTurnOn() }
    if turningOff && m == "off" { finishTurnOff() }
    DispatchQueue.main.async { [weak self] in self?.refresh() }   // after the island has placed itself
  }
  /// The Tab list came up or went (main.swift AppDelegate.shown).
  func overlayShown(_ on: Bool) {
    guard !test, on != overlay else { return }
    overlay = on
    refresh()
  }
  /// The island's shape on screen changed (Island.shapeChanged): where its grey line is, kept for when it is off.
  func islandShape() {
    guard !test else { return }
    if let line = Island.shared.ghostLine() {
      let s = Core.spot(line.0, in: line.1, home: line.2)
      if Core.changed(spot, s) { spot = s; Core.save(s, to: .standard) }
    }
    refresh()
  }
  /// Put back at the top (Settings, Edit mode), also while the island is off.
  func islandReset() {
    guard !test else { return }
    spot = Core.homeSpot
    Core.save(Core.homeSpot, to: .standard)
    if panel?.isVisible == true { place(animated: true) }
  }
  /// 1Password or Signal came or went, the screens changed.
  func refreshSoon() { DispatchQueue.main.async { [weak self] in self?.refresh() } }

  private func watch() {
    guard !watching else { return }
    watching = true
    let dn = DistributedNotificationCenter.default()
    dn.addObserver(forName: .init("com.apple.screenIsLocked"), object: nil, queue: .main) { [weak self] _ in self?.screenLocked = true; self?.refresh() }
    dn.addObserver(forName: .init("com.apple.screenIsUnlocked"), object: nil, queue: .main) { [weak self] _ in self?.screenLocked = false; self?.refresh() }
    NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
      if self?.panel?.isVisible == true { self?.place(animated: false) }
    }
  }

  // ---------- showing ----------
  private func input() -> Core.Input {
    let isl = Island.shared
    return Core.Input(bar: bar, islandOnScreen: isl.onScreen, protectedFront: Protected.front,
                      held: isl.hatchHeld || isl.model.editing || isl.model.dragging, overlay: overlay,
                      covered: screenLocked || SleepScreen.shared.isUp || Sentry.shared.isUp)
  }
  func refresh() {
    guard !test, !busy else { return }
    switch Core.look(input()) {
    case .none: hide()
    case .full: show(faint: false)
    case .faint: show(faint: true)
    }
  }
  private func makePanel() -> GhostBarPanel {
    let p = GhostBarPanel(contentRect: NSRect(origin: .zero, size: Self.restSize), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isOpaque = false
    p.backgroundColor = .clear
    p.hasShadow = false
    p.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 2)   // the island's own level: above the Tab list
    p.hidesOnDeactivate = false
    p.isReleasedWhenClosed = false
    p.collectionBehavior = IslandPlace.spaces
    let host = GhostBarHost(rootView: GhostBarView(m: model))
    host.onHover = { [weak self] on in self?.hover(on) }
    host.onRight = { [weak self] e in self?.showMenu(e) }
    host.onLeft = { [weak self] in self?.nudge() }
    p.contentView = host
    return p
  }
  /// The bar's centre on screen now (bottom left origin) and its screen.
  private func centre() -> CGPoint {
    let (g, _) = IslandGeo.read()
    let s = spot ?? Core.load(from: .standard)
    spot = s
    return Core.point(s, screen: g.frame, notch: g.notch, notchH: g.notchH, menuH: g.menuH, pill: Core.onMode(lastOn) == "pill")
  }
  private func frame(_ size: NSSize) -> NSRect {
    let c = centre()
    return NSRect(x: (c.x - size.width / 2).rounded(), y: (c.y - size.height / 2).rounded(), width: size.width, height: size.height)
  }
  private func place(animated: Bool) {
    guard let p = panel else { return }
    let f = frame(busy ? Self.playSize : Self.restSize)
    if animated && !calm {
      NSAnimationContext.runAnimationGroup { c in c.duration = 0.28; c.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.9, 0.3, 1); p.animator().setFrame(f, display: true) }
    } else { p.setFrame(f, display: true) }
  }
  private func show(faint: Bool, fromDot: Bool = false) {
    hideGen += 1
    let p = panel ?? makePanel()
    panel = p
    if !p.isVisible {
      p.setFrame(frame(Self.restSize), display: false)
      var t = Transaction(); t.disablesAnimations = true
      withTransaction(t) { model.shown = false; model.dot = fromDot; model.stretch = false; model.faint = faint; model.hover = false }
      p.ignoresMouseEvents = false
      p.orderFrontRegardless()
      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        withAnimation(self.calm ? .easeOut(duration: 0.18) : .spring(response: 0.42, dampingFraction: 0.62)) { self.model.shown = true; self.model.dot = false }
      }
    } else if !model.shown {
      // Caught while fading out: it grows back from where it was.
      p.ignoresMouseEvents = false
      withAnimation(calm ? .easeOut(duration: 0.18) : .spring(response: 0.42, dampingFraction: 0.62)) { model.shown = true; model.faint = faint }
    } else if model.faint != faint {
      withAnimation(.easeInOut(duration: 0.25)) { model.faint = faint }
    }
  }
  private func hide() {
    hideTip()
    guard let p = panel, p.isVisible else { return }
    hideGen += 1
    let gen = hideGen
    p.ignoresMouseEvents = true
    withAnimation(.easeIn(duration: calm ? 0.12 : 0.16)) { model.shown = false; model.hover = false }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
      guard let self, self.hideGen == gen else { return }
      p.orderOut(nil)
    }
  }
  private func hover(_ on: Bool) {
    guard !busy, panel?.isVisible == true else { return }
    withAnimation(.easeOut(duration: 0.15)) { model.hover = on }
    tipWork?.cancel(); tipWork = nil
    if on {
      let w = DispatchWorkItem { [weak self] in self?.showTip() }
      tipWork = w
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.6, execute: w)
    } else { hideTip() }
  }
  /// A left click: a small shake and the hint at once (menus are on the right click, as everywhere in Master).
  private func nudge() {
    guard !busy else { return }
    if calm { showTip(); return }
    for (i, x) in [-3.0, 3.0, -2.0, 1.5, 0.0].enumerated() {
      DispatchQueue.main.asyncAfter(deadline: .now() + Double(i) * 0.05) { [weak self] in
        withAnimation(.spring(response: 0.08, dampingFraction: 0.5)) { self?.model.nudge = CGFloat(x) }
      }
    }
    showTip()
  }
  /// "Right click for options", just under the bar (its own small window that takes no clicks).
  private func showTip() {
    guard let p = panel, p.isVisible, !busy else { return }
    let t = tip ?? {
      let w = GhostBarPanel(contentRect: NSRect(x: 0, y: 0, width: 150, height: 22), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
      w.isOpaque = false; w.backgroundColor = .clear; w.hasShadow = false; w.ignoresMouseEvents = true
      w.level = p.level; w.collectionBehavior = IslandPlace.spaces; w.isReleasedWhenClosed = false
      let label = Text("Right click for options").font(.system(size: 11, weight: .semibold)).foregroundColor(.white)
        .padding(.horizontal, 9).padding(.vertical, 4).background(Capsule().fill(Color.black.opacity(0.82)))
        .frame(maxWidth: .infinity, maxHeight: .infinity)
      w.contentView = NSHostingView(rootView: label)
      return w
    }()
    tip = t
    let f = p.frame
    t.setFrame(NSRect(x: (f.midX - 75).rounded(), y: f.minY - 24, width: 150, height: 22), display: true)
    t.alphaValue = 0
    t.orderFrontRegardless()
    NSAnimationContext.runAnimationGroup { c in c.duration = 0.16; t.animator().alphaValue = 1 }
    let gen = hideGen
    DispatchQueue.main.asyncAfter(deadline: .now() + 2.2) { [weak self] in if self?.hideGen == gen, self?.model.hover != true { self?.hideTip() } }
  }
  private func hideTip() {
    tipWork?.cancel(); tipWork = nil
    guard let t = tip, t.isVisible else { return }
    NSAnimationContext.runAnimationGroup({ c in c.duration = 0.12; t.animator().alphaValue = 0 }, completionHandler: { t.orderOut(nil) })
  }

  // ---------- the menus ----------
  private var menuTarget: IslandMenuTarget?
  private func showMenu(_ e: NSEvent) {
    guard !busy, !Protected.front, let p = panel, p.isVisible, let view = p.contentView else { return }
    hideTip()
    let isl = Island.shared
    let t = IslandMenuTarget()
    menuTarget = t
    let menu = NSMenu()
    menu.autoenablesItems = false
    for item in Core.menu(off: mode == "off", hidden: isl.awayNow) { add(item, to: menu, target: t) }
    NSMenu.popUpContextMenu(menu, with: e, for: view)
    menuTarget = nil
  }
  /// Turn off and Turn off and hide the bar on the island's own grey line menu (Island.showMenu).
  func addIslandItems(to menu: NSMenu, target t: IslandMenuTarget) {
    guard !test else { return }
    menu.addItem(.separator())
    for item in Core.islandItems { add(item, to: menu, target: t) }
  }
  private func add(_ item: Core.Item, to menu: NSMenu, target t: IslandMenuTarget) {
    if item == .separator { menu.addItem(.separator()); return }
    let it = NSMenuItem(title: Core.title(item), action: #selector(IslandMenuTarget.run(_:)), keyEquivalent: "")
    it.target = t
    t.actions[it] = { [weak self] in self?.choose(item) }
    menu.addItem(it)
  }
  private func choose(_ item: Core.Item) {
    switch item {
    case .turnOn: turnOn()
    case .turnOff: turnOff(hide: false)
    case .turnOffHide: turnOff(hide: true)
    case .showNow: sound("islbar-on"); Island.shared.showNow()
    case .settings: Island.shared.onSettings?()
    case .hideBar:
      sound("islbar-off")
      if let a = Core.answer(item, lastOn: lastOn) { Island.shared.onAction?(a.action, a.id) }
    case .separator: break
    }
  }
  private func sound(_ name: String) {
    guard Core.sounds(islandSounds: islandSounds, dndMutes: DND.shared.mutes("sounds"), privateOn: PrivateHold.shared.on) else { return }
    Sfx.shared.play(name, volume: 0.5)
  }

  // ---------- Turn on ----------
  /// From the bar's menu and Settings' Turn on ({type:"island:turnOn"}). On but hidden: it comes back at once.
  func turnOn() {
    guard !test, !turningOn, !turningOff else { return }
    let isl = Island.shared
    if mode != "off" { if isl.awayNow { sound("islbar-on"); isl.showNow() }; return }
    guard let a = Core.answer(.turnOn, lastOn: lastOn) else { return }
    sound("islbar-on")
    turningOn = true
    startedAt = Date()
    busy = true
    hideTip()
    if let p = panel, p.isVisible, !calm {
      p.ignoresMouseEvents = true
      p.setFrame(frame(Self.playSize), display: true)
      withAnimation(.spring(response: 0.24, dampingFraction: 0.6)) { model.stretch = true; model.hover = false }
      DispatchQueue.main.asyncAfter(deadline: .now() + Core.stretchS) { [weak self] in
        guard let self, self.busy else { return }
        withAnimation(.easeIn(duration: Core.pinchS)) { self.model.stretch = false; self.model.dot = true }
      }
    }
    // The island waits, held off, until the bar has become its dot; then it is born out of it (Island.hatchBorn).
    if !isl.hatchHeld { isl.hatchHold(true); heldByBar = true }
    isl.onAction?(a.action, a.id)
    waitForAnswer()
  }
  private func finishTurnOn() {
    turningOn = false
    answerWait?.cancel(); answerWait = nil
    let lead = max(0, Core.turnOnLead(reduceMotion: calm) - Date().timeIntervalSince(startedAt))
    DispatchQueue.main.asyncAfter(deadline: .now() + lead) { [weak self] in
      guard let self else { return }
      if self.heldByBar { self.heldByBar = false; Island.shared.hatchBorn(blob: 7) }
      self.settle()
    }
  }

  // ---------- Turn off ----------
  /// From the island's grey line menu (and the bar's own while the island is hidden): the island pinches into its dot and
  /// goes; the bar then grows out of the same spot (where the Tab list or "Always, faint" shows it).
  func turnOff(hide: Bool) {
    guard !test, !turningOn, !turningOff else { return }
    let isl = Island.shared
    guard let a = Core.answer(hide ? .turnOffHide : .turnOff, lastOn: lastOn) else { return }
    sound("islbar-off")
    turningOff = true
    startedAt = Date()
    busy = true
    hideTip()
    if isl.onScreen && !isl.hatchHeld { isl.hatchExit(); heldByBar = true }
    isl.onAction?(a.action, a.id)
    waitForAnswer()
  }
  private func finishTurnOff() {
    turningOff = false
    answerWait?.cancel(); answerWait = nil
    let lead = max(0, (heldByBar ? Core.exitS : 0) - Date().timeIntervalSince(startedAt))
    DispatchQueue.main.asyncAfter(deadline: .now() + lead) { [weak self] in
      guard let self else { return }
      if self.heldByBar { self.heldByBar = false; Island.shared.hatchHold(false) }   // off now, so it stays away
      self.busy = false
      self.resetLook()
      // The bar grows out of the island's dot, where it is wanted.
      switch Core.look(self.input()) {
      case .none: self.hide()
      case .full: self.panel?.orderOut(nil); self.show(faint: false, fromDot: true)
      case .faint: self.panel?.orderOut(nil); self.show(faint: true, fromDot: true)
      }
    }
  }

  /// No answer from the page (locked, an older page, a failed save): everything back as it was.
  private func waitForAnswer() {
    answerWait?.cancel()
    let w = DispatchWorkItem { [weak self] in
      guard let self, self.turningOn || self.turningOff else { return }
      masterLog("Master island bar: no answer from the page, back as it was")
      self.turningOn = false; self.turningOff = false
      if self.heldByBar { self.heldByBar = false; Island.shared.hatchHold(false) }
      self.settle()
    }
    answerWait = w
    DispatchQueue.main.asyncAfter(deadline: .now() + Core.answerWaitS, execute: w)
  }
  /// The bar's scene is over: it fades out of the way (the island is back) or rests as a bar again.
  private func settle() {
    busy = false
    if let p = panel, p.isVisible, Core.look(input()) == .none {
      hideGen += 1
      let gen = hideGen
      withAnimation(.easeOut(duration: 0.22)) { model.shown = false; model.dot = false; model.stretch = false }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.26) { [weak self] in
        guard let self, self.hideGen == gen else { return }
        p.orderOut(nil)
        self.resetLook()
      }
      return
    }
    resetLook()
    place(animated: false)
    refresh()
  }
  private func resetLook() {
    var t = Transaction(); t.disablesAnimations = true
    withTransaction(t) { model.stretch = false; model.dot = false; model.nudge = 0 }
    if let p = panel, !busy { p.ignoresMouseEvents = false; if p.frame.size != Self.restSize { p.setFrame(frame(Self.restSize), display: false) } }
  }
}

extension Island {
  /// Master 1.80: where the island's grey line is on screen now (bottom left origin), its screen, and whether it is at home,
  /// for the grey bar to sit at when the island is off (IslandGhostBar.swift). Nil unless it rests on screen in its own
  /// place (not over a full screen app, not in Edit mode).
  func ghostLine() -> (CGPoint, CGRect, Bool)? {
    guard onScreen, model.fs == .off, !model.editing, let r = restShape() else { return nil }
    let (g, _) = IslandGeo.read()
    let y = model.pill ? r.maxY - (model.st.pillLook.compact ? 4.25 : 4.75) : r.maxY - g.notchH - 5
    return (CGPoint(x: r.midX, y: y), g.frame, pos == nil)
  }
}
