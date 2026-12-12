import AppKit
import SwiftUI

// The Dynamic Orb's island side (the developer, 11 Dec 2026): the orb docks into the Dynamic Island, sits there as a small state
// coloured blob, is clicked or dragged back out, pops out by itself the first time, and its settings open as the island
// morphing into a centred panel. The numbers are OrbitIslandCore.swift (tested), the pictures OrbitIslandView.swift; this file
// owns the windows, the clock, the mouse and the hooks. The orb view (stream orbview) calls `enum OrbitIsland`.
//
// What is where:
//  - The docked blob is a small bubble of the island's own colour BESIDE the island, in its own little window (like the timer
//    bubble). The island's rows, its hover view and its clicks stay exactly as they are, and the bubble can always be clicked,
//    dragged or right clicked, also while the island is open. With the island on but showing nothing, the bubble waits alone
//    where the island rests. It goes with the island: off, away, hidden by its line, over a full screen app, a card out.
//  - The island itself only ever gets a drawn scale, a lean and a ring (OrbitIslandFx, one line in IslandView): it opens up for
//    an approaching orb, squashes as the orb goes in, squeezes (and swells, the first time) before it lets the orb go, and
//    lands when the settings panel comes back. At rest that is scale 1 and nothing drawn.
//  - One still stage window (never key, the mouse goes through it) draws the orb's copy going into the island, the bubble
//    pulled by a drag, and the settings bloom. The settings panel takes the mouse only over the panel itself. Once nothing is
//    on it the stage is ordered out and tucked to 1x1 (ScreenGuard, Mission Control).
//  - Every way out is the same hand over (contract O12, O12b): the island squeezes, then `done` gets the blob's centre and the
//    orb view flies the orb from there (its arc, trail, landing and whoosh).
//
//  - O14: the collapsed island says nothing about chats. The OPEN island (its own hover view) ends with a slim row,
//    "4 chats running" and the orange, green and red counts; a click turns the open island into the list of chats (names and
//    states only), each with a cross that closes the task. Escape, a click outside or the row again folds it away.
//
// Never over 1Password or Signal: nothing opens while either is in front, everything goes at once when one comes to the front,
// and all four key monitors (Escape closes the settings, Escape folds the list) look at Protected.front first. Nothing here ever becomes key or
// activates PS. Nothing waits on the main thread: the only clock is a display link that runs while something moves.
// Reduce motion: no flights and no scaling (the blob and the panel fade), Low Power Mode: the blob's dot stops beating.

enum OrbitIsland {
  // ---------- the contract ----------
  /// The island's frame on screen (bottom left origin), or nil when there is no island to dock into right now.
  static func dockRect() -> CGRect? { OrbitIslandHub.shared.dockRect() }
  /// 0...1 as the orb nears the island: it opens up and shows its ring.
  static func dockHover(_ p: CGFloat) { OrbitIslandHub.shared.hover(p, from: nil) }
  /// The orb (at `from`, screen points) melts into the blob on the island. Hide the real orb when calling; `done` when it is in.
  static func absorb(from: CGRect, done: @escaping () -> Void) { OrbitIslandHub.shared.absorb(from: from, done: done) }
  /// Out of the island (O12b: the same as `launch`): the island squeezes and lets go, then `done`. Fly the orb yourself.
  static func release(to: CGPoint, done: @escaping () -> Void) { OrbitIslandHub.shared.launch(nil) { _ in done() } }
  /// The first run: the island squeezes, swells and pops; `done` at the pop. Fly the orb from `blobCentre()` yourself.
  static func popOut(to: CGPoint, done: @escaping () -> Void) { OrbitIslandHub.shared.launch(.first) { _ in done() } }
  /// The blob on the island while docked; its colour follows the worst state (needs you, then working, then done).
  static func setDockedBlob(_ on: Bool, state: OrbState?) { OrbitIslandHub.shared.setBlob(on, state: state.flatMap { OrbitIslandCore.State(rawValue: $0.rawValue) }) }
  /// The island morphs into the centred settings panel. `live` on every change, at once; `closed` when it is back in the island
  /// (also when it could not open: 1Password or Signal in front, the Mac locked, another island card that would not step aside).
  static func openSettings(prefs: OrbitPrefs, live: @escaping (OrbitPrefs) -> Void, closed: @escaping () -> Void) {
    OrbitIslandHub.shared.openSettings(prefs: prefs, live: live, closed: closed)
  }
  /// O12: one click on the docked blob (a press that moves past 16 points is a drag, not a click).
  static var onBlobClick: (() -> Void)?
  /// O12: the island squeezes, then `done` with the blob's centre (screen points) at the moment it lets go. After a drag out
  /// it lets go at once, from where the blob was pulled to.
  static func launch(done: @escaping (_ from: CGPoint) -> Void) { OrbitIslandHub.shared.launch(nil, done: done) }

  // ---------- added by the island side (add, never rename) ----------
  /// O12b, as the prototype's dragOut: a press on the blob moved past 16 points. `.began`: the island has squeezed and let the
  /// orb go, show it under the pointer; `.moved`: the pointer (screen points); `.ended`: let go, with the drag's momentum
  /// (points a second, screen axes, y up): throw it. The blob's own window keeps the mouse for the whole drag and passes it on.
  enum BlobDrag { case began, moved, ended }
  static var onBlobDrag: ((BlobDrag, CGPoint, CGVector) -> Void)?
  /// Only while nobody listens to `onBlobDrag`: the blob stretched after the pointer and was let go with this momentum. Answer
  /// with `launch(done:)` within 0.3 s, or the blob springs back.
  static var onBlobFling: ((CGVector) -> Void)?
  /// O14: the chats changed (call it from OrbitFeed's onChange): the open island's row and list follow at once.
  static func chatsChanged() { OrbitIslandHub.shared.refreshChats(force: true) }
  /// A right click on the blob (screen point): the orb's menu belongs there.
  static var onBlobMenu: ((CGPoint) -> Void)?
  /// `dockRect()` may answer differently now (the island came, went, moved, a card took its place).
  static var onDockChange: (() -> Void)?
  /// Where the docked blob is on screen, or nil while it is not showing.
  static func blobCentre() -> CGPoint? { OrbitIslandHub.shared.blobCentre() }
  /// As `dockHover`, with the orb's centre: the island leans its way.
  static func dockHover(_ p: CGFloat, from: CGPoint?) { OrbitIslandHub.shared.hover(p, from: from) }
  /// How many chats are in each state, so the orb's copy in `absorb` shows the same ring and number as the real one.
  static func setCounts(working: Int, done: Int, need: Int) { OrbitIslandHub.shared.setCounts(OrbitCounts(working: working, done: done, need: need)) }
  /// The colours or the size changed somewhere else (the blob follows).
  static func prefsChanged(_ p: OrbitPrefs) { OrbitIslandHub.shared.take(OrbitIslandHub.core(p)) }
}

/// Never key, never main, never moved by AppKit: the stage and the bubble.
final class OrbitPanel: NSPanel {
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }
  override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}

/// The only clock: the screen's own refresh while something moves (a 60 a second timer before macOS 14), stopped at rest.
final class OrbitTicker: NSObject {
  var onFrame: ((Double) -> Void)?
  private var timer: Timer?
  private var link: AnyObject?
  private var last: CFTimeInterval = 0
  var running: Bool { timer != nil || link != nil }
  func start() {
    guard !running else { return }
    last = CACurrentMediaTime()
    if #available(macOS 14.0, *), let s = NSScreen.main ?? NSScreen.screens.first {
      let l = s.displayLink(target: self, selector: #selector(tick))
      l.add(to: .main, forMode: .common)
      link = l
    } else {
      let t = Timer(timeInterval: 1.0 / 60, repeats: true) { [weak self] _ in self?.tick() }
      RunLoop.main.add(t, forMode: .common)
      timer = t
    }
  }
  func stop() {
    timer?.invalidate(); timer = nil
    if #available(macOS 14.0, *) { (link as? CADisplayLink)?.invalidate() }
    link = nil
  }
  @objc private func tick() {
    let now = CACurrentMediaTime(), dt = now - last
    last = now
    onFrame?(dt)
  }
}

extension IslandModel {
  /// The island's outline as it is drawn now, for the Dynamic Orb's drop here ring (OrbitIslandFx).
  var orbitOutline: AnyShape {
    if inBar { return AnyShape(Capsule()) }
    if pill { let r = shapeRect(), rad = expanded ? openRadius : r.height / 2; return AnyShape(IslandShape(top: rad, bottom: rad)) }
    return AnyShape(NotchShape(parts: notchParts()))
  }
}

/// The foot of the open island's task view: the slim "4 chats running" row. Nothing at all with the Dynamic Orb off or no chat running.
struct OrbitIslandRow: View {
  @ObservedObject var m: IslandModel
  @ObservedObject var c = OrbitIslandHub.shared.chats
  var fg: Color
  var body: some View {
    if c.rowShown { OrbitChatsRow(m: c, open: false, fg: fg).transition(.opacity) }
  }
}
/// The open island as the list of chats (the row was clicked), laid out like the island's own open view.
struct OrbitIslandList: View {
  @ObservedObject var m: IslandModel
  @ObservedObject var c = OrbitIslandHub.shared.chats
  var fg: Color
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if !m.pill { Color.clear.frame(height: m.geo.notchH - 8) }
      OrbitChatsList(m: c, fg: fg)
    }
    .padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 10)
  }
}

final class OrbitIslandHub {
  static let shared = OrbitIslandHub()
  typealias Core = OrbitIslandCore
  /// The island's drawn only motion (IslandView's one line).
  let look = OrbitIslandLook()
  let bubble = OrbitBubbleModel()
  let stage = OrbitStageModel()
  private var scene = Core.Scene()
  private let ticker = OrbitTicker()
  private var bubbleWin: OrbitPanel?
  private var catcher: OrbitBubbleCatcher?
  private var stageWin: OrbitPanel?
  private let test = ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil

  /// A blob is wanted on the island (setDockedBlob, absorb), whether or not it can show right now.
  private(set) var docked = false
  private var place: Core.BubblePlace?
  /// The island's screen (bottom left origin); every other point here is in its top left space.
  private var screenFrame = CGRect(x: 0, y: 0, width: 1440, height: 900)
  private var stageOrigin = CGPoint.zero
  private var prefs = Core.Prefs()
  private var prefsLoaded = false
  private var orbLook = OrbitOrbLook()
  private var absorbDone: (() -> Void)?
  private var launchDone: ((CGPoint) -> Void)?
  private var receiving = false
  private var lastDock: CGRect?
  private var dockTold = false
  private var followLater: DispatchWorkItem?
  private static let bubbleBox: CGFloat = 58

  private var calm: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
  private var still: Bool { calm || ProcessInfo.processInfo.isLowPowerModeEnabled || LowPower.shared.on }

  private init() { ticker.onFrame = { [weak self] dt in self?.frame(dt) } }

  // ---------- points: the island's screen, top left ----------
  private func local(_ p: NSPoint) -> CGPoint { CGPoint(x: p.x - screenFrame.minX, y: screenFrame.maxY - p.y) }
  private func local(_ r: NSRect) -> CGRect { CGRect(x: r.minX - screenFrame.minX, y: screenFrame.maxY - r.maxY, width: r.width, height: r.height) }
  private func cocoa(_ p: CGPoint) -> NSPoint { NSPoint(x: screenFrame.minX + p.x, y: screenFrame.maxY - p.y) }
  private func cocoa(_ r: CGRect) -> NSRect { NSRect(x: screenFrame.minX + r.minX, y: screenFrame.maxY - r.maxY, width: r.width, height: r.height) }

  // ---------- the island now ----------
  private var cardOut: Bool { Island.shared.model.buzzOut || IslandCheckIn.shared.isOpen || settingsUp }
  private var covered: Bool { SleepScreen.shared.isUp || Island.shared.hatchHeld }
  private var fullScreen: Bool { Island.shared.fullScreenNow || Island.shared.model.fs != .off }

  func dockRect() -> CGRect? {
    let isl = Island.shared, md = isl.model
    guard isl.pageStates > 0, md.st.mode != "off" else { return nil }
    return Core.dockRect(Core.DockIn(shape: isl.onScreen ? isl.restShape() : nil, fullScreen: fullScreen, protectedFront: Protected.front, cardOut: cardOut, covered: covered))
  }
  /// The island's colour (the bubble and the stage's first frame wear it).
  private func islandFill() -> Color {
    let md = Island.shared.model
    if md.inBar { return .black }
    if md.pill { let p = md.st.pillLook; return p.style == "glass" ? p.bg.opacity(max(0.75, p.glass)) : p.bg }
    return md.st.notchLook.fill ?? .black
  }
  /// Where the bubble goes now, or nil while it must not show.
  private func bubblePlace() -> Core.BubblePlace? {
    let isl = Island.shared, md = isl.model
    var g = md.geo
    if g.frame.width < 1 { g = IslandGeo.read().0 }
    guard g.frame.width > 1 else { return nil }
    screenFrame = g.frame
    let hidden = isl.pageStates == 0 || md.st.mode == "off" || Protected.front || isl.awayNow || fullScreen || cardOut || covered
    let bar = g.notch ? g.notchH : g.menuH
    let homeCocoa = isl.hatchSpot() ?? NSRect(x: g.centerX - md.pillW / 2, y: g.frame.maxY - bar - 6 - md.pillH, width: md.pillW, height: md.pillH)
    let home = local(homeCocoa), screen = CGRect(origin: .zero, size: g.frame.size)
    guard let s = isl.shapeOnScreen().map({ local($0) }) else {
      return Core.bubble(Core.BubbleIn(island: nil, home: home, rowTop: 0, rowH: md.pillH, screen: screen, hidden: hidden))
    }
    if md.pill || md.inBar {
      let rowH = md.inBar ? s.height : md.pillH
      let top: CGFloat = md.free && md.growUp && md.expanded ? max(0, s.height - rowH) : 0
      return Core.bubble(Core.BubbleIn(island: s, home: home, rowTop: top, rowH: rowH, screen: screen, hidden: hidden))
    }
    // Around the notch. Slim and Halo have no body under the notch while closed: the bubble hangs alone just under the camera.
    if md.notchStyle != "drop" && !md.expanded {
      let alone = CGRect(x: s.midX - 15, y: g.notchH + 6, width: 30, height: 30)
      return Core.bubble(Core.BubbleIn(island: nil, home: alone, rowTop: 0, rowH: 30, screen: screen, hidden: hidden))
    }
    return Core.bubble(Core.BubbleIn(island: s, home: home, rowTop: g.notchH, rowH: 30, screen: screen, hidden: hidden))
  }
  func blobCentre() -> CGPoint? {
    guard docked, let p = place, bubbleWin?.isVisible == true else { return nil }
    return cocoa(p.centre)
  }

  // ---------- hooks from the island (one line each there) ----------
  /// Island.shapeChanged: the island grew, shrank, opened, closed, moved, came or went.
  func follow() {
    if docked || bubbleWin?.isVisible == true { placeBubble(animated: true) }
    let md = Island.shared.model
    if md.hovering || md.orbList { refreshChats(force: false) }   // the open island's row is fresh each time it opens
    if md.orbList, !md.expanded || md.st.mode == "off" { setList(false, sound: false) }
    tellDock()
  }
  /// Island.protectedChanged: 1Password or Signal came to the front or went.
  func protectedChanged() {
    if Protected.front {
      setList(false, sound: false)
      if settingsState != .closed { hideSettingsNow(why: "1Password or Signal in front") }
      endPress(cancel: true)
      finishMoves()
      scene.stop(bubbleOn: false)
      publish()
      bubbleWin?.orderOut(nil)
      tuckStage()
      ticker.stop()
    } else if docked { placeBubble(animated: false) }
    tellDock()
  }
  /// IslandCheckIn.open: a check-in or the Sleep chooser takes the island's place now. The settings panel steps aside at once.
  func cardOpening() {
    if settingsState != .closed { hideSettingsNow(why: "an island card opened") }
  }
  private func tellDock() {
    let d = dockRect()
    guard !dockTold || d != lastDock else { return }
    dockTold = true; lastDock = d
    if d == nil, !scene.fx.rest { scene.fx.stop(); publish() }
    OrbitIsland.onDockChange?()
  }

  // ---------- settings kept on this side: colours and size ----------
  static func core(_ p: OrbitPrefs) -> Core.Prefs {
    var c = Core.Prefs()
    c.enabled = p.enabled; c.working = p.working; c.done = p.done; c.need = p.need; c.size = p.size; c.branch = p.branch
    c.layout = Core.Layout(rawValue: p.layout.rawValue) ?? .branches
    return c.checked()
  }
  /// Only what the panel edits is written back; everything else in OrbitPrefs is carried untouched.
  static func merged(_ c: Core.Prefs, into base: OrbitPrefs) -> OrbitPrefs {
    var p = base
    p.enabled = c.enabled; p.working = c.working; p.done = c.done; p.need = c.need; p.size = c.size; p.branch = c.branch
    if let l = OrbLayout(rawValue: c.layout.rawValue) { p.layout = l }
    return p
  }
  func take(_ c: Core.Prefs) {
    prefs = c; prefsLoaded = true
    orbLook.palette = c.palette
    pushLook()
    pushChats()
  }
  /// Before the orb view has said anything: the colours from the saved settings (O1: UserDefaults orbit.prefs, JSON), else the defaults.
  private func loadPrefs() {
    guard !prefsLoaded else { return }
    prefsLoaded = true
    let raw = UserDefaults.standard.object(forKey: "orbit.prefs")
    let data = (raw as? Data) ?? (raw as? String)?.data(using: .utf8)
    if let data, let d = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
      var c = Core.Prefs()
      if let s = d["working"] as? String { c.working = s }
      if let s = d["done"] as? String { c.done = s }
      if let s = d["need"] as? String { c.need = s }
      if let n = d["size"] as? Double { c.size = n }
      if let b = d["enabled"] as? Bool { c.enabled = b }
      prefs = c.checked()
    }
    orbLook.palette = prefs.palette
    pushChats()
  }
  func setCounts(_ c: OrbitCounts) { orbLook.counts = c; pushLook() }
  private func pushLook() {
    if bubble.look != orbLook { bubble.look = orbLook }
    if stage.look != orbLook { stage.look = orbLook }
  }

  // ---------- the bubble's window ----------
  private func ensureBubble() -> OrbitPanel {
    if let w = bubbleWin { return w }
    let side = OrbitIslandHub.bubbleBox
    let p = OrbitPanel(contentRect: NSRect(x: 0, y: 0, width: side, height: side), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = false
    p.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 2)   // the island's own level
    p.hidesOnDeactivate = false; p.isReleasedWhenClosed = false
    p.collectionBehavior = IslandPlace.spaces
    p.setAccessibilityLabel("Dynamic Orb")
    let box = NSView(frame: NSRect(x: 0, y: 0, width: side, height: side))
    let host = IslandHost(rootView: OrbitBubbleHost(m: bubble))
    host.sizingOptions = []
    host.frame = box.bounds; host.autoresizingMask = [.width, .height]
    let c = OrbitBubbleCatcher(frame: box.bounds)
    c.autoresizingMask = [.width, .height]
    c.onDown = { [weak self] at in self?.pressDown(at) }
    c.onMove = { [weak self] at in self?.pressMove(at) }
    c.onUp = { [weak self] at in self?.pressUp(at) }
    c.onMenu = { [weak self] at in guard !Protected.front, self?.docked == true else { return }; OrbitIsland.onBlobMenu?(at) }
    box.addSubview(host); box.addSubview(c)
    p.contentView = box
    if test { p.alphaValue = 0 }
    catcher = c
    bubbleWin = p
    return p
  }
  /// Puts the bubble where it belongs now, or takes it off the screen. While the pointer rests on it, it stays put (it never
  /// slides away from under the pointer as the island opens or closes) and looks again a moment later.
  private func placeBubble(animated: Bool) {
    followLater?.cancel(); followLater = nil
    let was = place
    let p = docked ? bubblePlace() : nil
    guard let p else {
      place = nil
      if bubbleWin?.isVisible == true, press == nil { bubbleWin?.orderOut(nil); scene.bubble.set(false); bubble.scale = 0; bubble.alpha = 0 }
      return
    }
    let w = ensureBubble()
    let side = OrbitIslandHub.bubbleBox
    let f = cocoa(CGRect(x: p.centre.x - side / 2, y: p.centre.y - side / 2, width: side, height: side))
    if w.isVisible, let was, was.centre != p.centre, press != nil || pointerOnBubble(was) {
      let later = DispatchWorkItem { [weak self] in self?.placeBubble(animated: true) }
      followLater = later
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.35, execute: later)
      return
    }
    place = p
    loadPrefs()
    let fill = islandFill()
    if bubble.d != p.d { bubble.d = p.d }
    if bubble.fill != fill { bubble.fill = fill }
    if bubble.still != still { bubble.still = still }
    catcher?.radius = p.d / 2 + 3
    pushLook()
    if !w.isVisible {
      w.setFrame(f, display: true)
      w.orderFrontRegardless()
      // back on screen: it buds out (at once with Reduce motion), unless its copy is still flying in
      if scene.absorb == nil { if calm { scene.bubble.set(true) } else { scene.bubble.set(false); scene.bubble.show(true) } }
      publish(); go()
    } else if w.frame != f {
      if animated, !calm, !test {
        NSAnimationContext.runAnimationGroup { c in
          c.duration = 0.3; c.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.9, 0.3, 1)
          w.animator().setFrame(f, display: true)
        }
      } else { w.setFrame(f, display: true) }
    }
  }
  private func pointerOnBubble(_ p: Core.BubblePlace) -> Bool {
    let at = local(NSEvent.mouseLocation)
    return hypot(at.x - p.centre.x, at.y - p.centre.y) <= p.d / 2 + 6
  }

  func setBlob(_ on: Bool, state: Core.State?) {
    loadPrefs()
    orbLook.state = state
    pushLook()
    guard on != docked else { return }
    docked = on
    if on { placeBubble(animated: false) } else {
      endPress(cancel: true)
      if bubbleWin?.isVisible == true, !calm { scene.bubble.show(false); go() } else { scene.bubble.set(false); bubbleWin?.orderOut(nil); publish() }
    }
    tellDock()
  }

  // ---------- the stage ----------
  private func ensureStage() -> OrbitPanel {
    if let w = stageWin { return w }
    let p = OrbitPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = false
    p.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 3)   // just above the island, like the check-in stage
    p.hidesOnDeactivate = false; p.isReleasedWhenClosed = false
    p.collectionBehavior = IslandPlace.spaces
    p.ignoresMouseEvents = true
    p.setAccessibilityLabel("Dynamic Orb")
    let host = IslandHost(rootView: OrbitStageView(m: stage))
    host.sizingOptions = []   // the SwiftUI frame never sets the window's size limits: once closed it tucks to 1x1 (ScreenGuard)
    p.contentView = host
    stageWin = p
    return p
  }
  /// The stage over `area` (the island's screen, top left), with the mouse going through it.
  private func showStage(_ area: CGRect) {
    let w = ensureStage()
    stageOrigin = area.origin
    var tx = Transaction(); tx.disablesAnimations = true
    withTransaction(tx) { stage.size = area.size; stage.fill = islandFill() }
    w.ignoresMouseEvents = true
    w.setFrame(cocoa(area), display: true)
    if !w.isVisible { w.orderFrontRegardless() }
  }
  /// Ordered out and tucked to one point: nothing invisible is ever left over the screen (ScreenGuard, Mission Control).
  private func tuckStage() {
    guard let w = stageWin else { return }
    w.orderOut(nil)
    w.ignoresMouseEvents = true
    var tx = Transaction(); tx.disablesAnimations = true
    withTransaction(tx) { stage.absorb = nil; stage.pull = nil; stage.settings = false; stage.shown = 0; stage.m = 0; stage.size = CGSize(width: 1, height: 1) }
    w.setFrame(NSRect(x: screenFrame.minX, y: screenFrame.maxY - 1, width: 1, height: 1), display: false)
  }
  private func tuckStageIfIdle() {
    if stage.absorb == nil, stage.pull == nil, settingsState == .closed { tuckStage() }
  }

  // ---------- the clock ----------
  private func go() { ticker.start() }
  private func frame(_ dt: Double) {
    for e in scene.step(dt, anchor: place?.centre) {
      switch e {
      case .absorbed:
        bubble.orb = true
        play(.absorb)
        let d = absorbDone; absorbDone = nil; d?()
      case .absorbOver: stage.absorb = nil; tuckStageIfIdle()
      case .squeeze: play(scene.launch?.kind == .first ? .squeeze : .press)
      case .swell: play(.swell)
      case .released: handOver()
      case .bloomOpen: break
      case .bloomClosed: finishSettings(land: true)
      }
    }
    publish()
    if scene.rest, press == nil {
      ticker.stop()
      if !docked || place == nil { if bubbleWin?.isVisible == true, scene.bubble.appear.x == 0 { bubbleWin?.orderOut(nil) } }
      if stage.pull != nil, !pulled { stage.pull = nil; bubble.drawn = true }
      tuckStageIfIdle()
    }
  }
  /// What the scene says, onto the windows' models (only what changed, so nothing redraws for nothing).
  private func publish() {
    look.set(scene.fx, calm: calm)
    let s = scene.bubble.scale, a = scene.bubble.alpha
    if bubble.scale != s { bubble.scale = s }
    if bubble.alpha != a { bubble.alpha = a }
    if let ab = scene.absorb { stage.absorb = OrbitAbsorbFrame(ab, origin: stageOrigin) }
    if stage.pull != nil, let p = place {
      stage.pull = OrbitPullFrame(rest: CGPoint(x: p.centre.x - stageOrigin.x, y: p.centre.y - stageOrigin.y),
                                  offset: CGSize(width: scene.bubble.px.x, height: scene.bubble.py.x), d: p.d, scale: max(0.2, scene.bubble.scale))
    }
    if stage.settings, stage.m != scene.bloomValue { stage.m = scene.bloomValue }
  }
  /// Whatever was still on its way is over now (the orb is in, the orb is out), and its caller hears it.
  private func finishMoves() {
    if let d = absorbDone { absorbDone = nil; bubble.orb = true; d() }
    if let d = launchDone { launchDone = nil; d(place.map { cocoa($0.centre) } ?? NSPoint(x: screenFrame.midX, y: screenFrame.maxY - 60)) }
  }

  // ---------- the orb comes near, goes in ----------
  func hover(_ p: CGFloat, from: CGPoint?) {
    guard let r = dockRect() else {
      if !scene.fx.rest { scene.fx.hover(0); go() }
      receiving = false
      return
    }
    let side = from.map { Double(($0.x - r.midX) / (r.width / 2 + 60)) } ?? 0
    scene.fx.hover(Double(p), side: side)
    let now = Core.receives(was: receiving, Double(p))
    if now, !receiving { play(.receive) }
    receiving = now
    go()
  }
  func absorb(from: CGRect, done: @escaping () -> Void) {
    loadPrefs()
    endPress(cancel: true)
    finishMoves()
    receiving = false
    docked = true
    place = nil
    placeBubble(animated: false)
    guard let p = place, !calm, settingsState == .closed, from.width > 1 else {
      // no island to fly into, or no motion wanted: the blob is simply there (it fades in where it can show)
      bubble.orb = true
      scene.fx.hover(0)
      if place != nil { scene.bubble.show(true) }
      publish(); go(); tellDock()
      DispatchQueue.main.async(execute: done)
      return
    }
    let f = local(from), c = CGPoint(x: f.midX, y: f.midY)
    let area = Core.Absorb.area(from: c, anchor: p.centre, orbSize: Double(f.width)).intersection(CGRect(origin: .zero, size: screenFrame.size)).integral
    bubble.orb = false
    scene.fx.hover(0)
    scene.bubble.set(false); scene.bubble.show(true)
    scene.startAbsorb(from: c, anchor: p.centre, orbSize: Double(f.width), blobSize: Double(Core.blobSize(bubble: p.d)))
    absorbDone = done
    showStage(area)
    var tx = Transaction(); tx.disablesAnimations = true
    withTransaction(tx) { stage.shown = 1; stage.absorb = scene.absorb.map { OrbitAbsorbFrame($0, origin: stageOrigin) } }
    publish(); go(); tellDock()
    psLog("PS dynamic orb: docking into the island")
  }

  // ---------- the ways out ----------
  /// `kind` nil: a click's squeeze, or at once when the blob was just dragged out. `done` gets where the blob is at that moment.
  func launch(_ kind: Core.Launch.Kind?, done: @escaping (CGPoint) -> Void) {
    finishMoves()
    let fling = kind == nil && pulled
    let k: Core.Launch.Kind = fling ? .drag : (kind ?? .click)
    flingWait?.cancel(); flingWait = nil
    if k == .first, !docked { docked = true; place = nil; placeBubble(animated: false) }   // the first run: the blob buds, then pops
    guard docked, place != nil, bubbleWin?.isVisible == true, !calm || fling else {
      // nothing on screen to squeeze (or no motion wanted): it is simply out
      let from = place.map { cocoa($0.centre) } ?? NSPoint(x: screenFrame.midX, y: screenFrame.maxY - 60)
      endPress(cancel: true)
      docked = false
      scene.bubble.set(false); scene.fx.ease()
      bubbleWin?.orderOut(nil)
      publish(); go(); tellDock()
      DispatchQueue.main.async { done(from) }
      return
    }
    launchDone = done
    scene.startLaunch(k)
    go()
    psLog("PS dynamic orb: leaving the island (\(k == .first ? "first run" : k == .drag ? "dragged out" : "clicked"))")
  }
  /// The island lets go: the bubble is gone and the orb view flies the orb from here.
  private func handOver() {
    let p = place?.centre ?? CGPoint(x: screenFrame.width / 2, y: 60)
    let from = cocoa(CGPoint(x: p.x + CGFloat(pullAt.x), y: p.y + CGFloat(pullAt.y)))
    let passed = press?.passed == true   // a drag passed on to the orb view: the press goes on, its own sound has played
    pulled = false; pullAt = (0, 0)
    if !passed { press = nil }
    stage.pull = nil; bubble.drawn = true
    docked = false
    bubbleWin?.orderOut(nil)
    if !passed { play(.pop) }
    tuckStageIfIdle()
    let d = launchDone; launchDone = nil
    d?(from)
    tellDock()
  }

  // ---------- a press on the bubble: a click, or a drag out ----------
  private struct Press { var start: NSPoint; var samples: [(t: Double, x: Double, y: Double)]; var dragging = false; var passed = false }
  private var press: Press?
  /// Nobody listens to onBlobDrag: the bubble is drawn pulled on the stage (from the first drag past 16 points until it leaves
  /// or springs back).
  private var pulled = false
  private var pullAt: (x: Double, y: Double) = (0, 0)
  private var flingWait: DispatchWorkItem?
  private func pressDown(_ at: NSPoint) {
    guard !Protected.front, docked, place != nil, scene.launch == nil, scene.absorb == nil else { return }
    flingWait?.cancel(); flingWait = nil
    press = Press(start: at, samples: [(ProcessInfo.processInfo.systemUptime, Double(at.x), Double(at.y))])
  }
  private func pressMove(_ at: NSPoint) {
    guard var pr = press, !Protected.front else { return }
    let now = ProcessInfo.processInfo.systemUptime
    pr.samples.append((now, Double(at.x), Double(at.y)))
    pr.samples.removeAll { now - $0.t > 0.2 }
    if pr.passed { press = pr; OrbitIsland.onBlobDrag?(.moved, at, .zero); return }
    guard let p = place else { press = pr; return }
    let dx = Double(at.x - pr.start.x), dy = Double(pr.start.y - at.y)   // y down, like the stage
    if !pr.dragging, hypot(dx, dy) > Core.dragStart {
      pr.dragging = true
      if let take = OrbitIsland.onBlobDrag {
        // The prototype's dragOut: the island squeezes, the orb is out and under the pointer from this moment (the orb view
        // draws it and throws it when the hand lets go; this window only passes the mouse on).
        pr.passed = true
        press = pr
        launchDone = nil
        scene.startLaunch(.drag)
        play(.drag)
        go()
        take(.began, at, .zero)
        psLog("PS dynamic orb: dragged out of the island")
        return
      }
      if !calm {
        pulled = true
        let area = CGRect(x: p.centre.x - 120, y: p.centre.y - 120, width: 240, height: 240).intersection(CGRect(origin: .zero, size: screenFrame.size)).integral
        showStage(area)
        var tx = Transaction(); tx.disablesAnimations = true
        withTransaction(tx) {
          stage.shown = 1
          stage.pull = OrbitPullFrame(rest: CGPoint(x: p.centre.x - stageOrigin.x, y: p.centre.y - stageOrigin.y), offset: .zero, d: p.d, scale: 1)
          bubble.drawn = false
        }
      }
    }
    press = pr
    guard pr.dragging, pulled else { return }
    pullAt = Core.pull(dx, dy)
    scene.bubble.pull(pullAt.x, pullAt.y)
    scene.fx.pulled(Core.pullSqueeze(dx, dy), side: Double(p.side))
    publish(); go()
  }
  private func pressUp(_ at: NSPoint) {
    guard let pr = press else { return }
    press = nil
    let v = Core.flingVelocity(pr.samples, now: ProcessInfo.processInfo.systemUptime)
    if pr.passed { OrbitIsland.onBlobDrag?(.ended, at, CGVector(dx: v.dx, dy: v.dy)); return }
    guard !Protected.front, docked else { endPress(cancel: true); return }
    guard pr.dragging else { OrbitIsland.onBlobClick?(); return }
    // Nobody took the drag itself: the orb view may still answer with launch(done:). If not, the bubble springs back.
    let w = DispatchWorkItem { [weak self] in self?.endPress(cancel: true) }
    flingWait = w
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: w)
    if !pulled { pulled = true }   // Reduce motion: nothing was drawn pulled, but the way out is still a drag's
    OrbitIsland.onBlobFling?(CGVector(dx: v.dx, dy: v.dy))
    go()
  }
  /// The press is over without the orb leaving: the bubble and the island spring back.
  private func endPress(cancel: Bool) {
    flingWait?.cancel(); flingWait = nil
    if let pr = press, pr.passed { OrbitIsland.onBlobDrag?(.ended, NSEvent.mouseLocation, .zero) }
    press = nil
    guard pulled else { return }
    pulled = false; pullAt = (0, 0)
    scene.bubble.back(); scene.fx.ease()
    go()
  }

  // ---------- O14: the chats in the open island ----------
  /// The open island's slim row and the list it opens into (IslandView draws them through OrbitIslandRow and OrbitIslandList).
  let chats = OrbitChatsModel()
  private var listMonitors: [Any] = []
  private var listTimer: Timer?
  private var feedHooked = false
  /// How much taller the open island is for the row, and how tall it is as the list (Island.expandedH).
  var rowExtra: CGFloat { Core.rowExtra(on: chats.on, chats: chats.chats.count) }
  var listHeight: CGFloat { Core.listHeight(chats: chats.chats.count) }
  private func pushChats() {
    if chats.palette != prefs.palette { chats.palette = prefs.palette }
    if chats.on != prefs.enabled { chats.on = prefs.enabled; Island.shared.model.objectWillChange.send() }
  }
  /// The chats as the feed has them now: names and states only. `force`: also when the island is not open.
  func refreshChats(force: Bool) {
    let md = Island.shared.model
    guard force || md.hovering || md.orbList else { return }
    loadPrefs()
    if !feedHooked {
      // Keeps whoever listens already, and hears the changes too (OrbitIsland.chatsChanged() is the plain way in).
      feedHooked = true
      let before = OrbitFeed.shared.onChange
      OrbitFeed.shared.onChange = { [weak self] list in before?(list); self?.refreshChats(force: true) }
      chats.toggle = { [weak self] in guard let self else { return }; self.setList(!Island.shared.model.orbList, sound: true) }
      chats.open = { id in if !Protected.front { OrbitFeed.shared.open(id) } }
      chats.close = { [weak self] id in if !Protected.front { OrbitFeed.shared.closeTask(id); self?.play(.click) } }
    }
    let list = OrbitFeed.shared.chats.compactMap { c -> Core.Chat? in
      guard let st = Core.State(rawValue: c.state.rawValue) else { return nil }
      return Core.Chat(id: c.id, title: String(c.title.replacingOccurrences(of: "\n", with: " ").prefix(120)), source: c.source.rawValue, state: st)
    }
    if chats.still != still { chats.still = still }
    guard list != chats.chats else { return }
    let rows = chats.chats.count
    if md.orbList || md.expanded {
      withAnimation(.spring(response: 0.38, dampingFraction: 0.74)) { chats.chats = list; if rows != list.count { md.objectWillChange.send() } }
    } else { chats.chats = list }
  }
  /// The row was clicked: the open island turns into the list, or back. Escape and a click outside fold it away too.
  func setList(_ on: Bool, sound: Bool) {
    let md = Island.shared.model
    guard md.orbList != on else { return }
    if on, Protected.front || !chats.rowShown { return }
    if sound { play(on ? .list : .click) }
    withAnimation(NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? .easeInOut(duration: 0.18) : .spring(response: 0.38, dampingFraction: 0.74)) { md.orbList = on }
    listMonitors.forEach { NSEvent.removeMonitor($0) }; listMonitors = []
    listTimer?.invalidate(); listTimer = nil
    guard on else { return }
    let fold: () -> Void = { [weak self] in self?.setList(false, sound: true) }
    let outside: (NSEvent) -> Void = { _ in
      guard let r = Island.shared.shapeOnScreen() else { fold(); return }
      if !r.insetBy(dx: -6, dy: -6).contains(NSEvent.mouseLocation) { fold() }
    }
    // Escape folds the list from any app. 1Password or Signal in front is looked at first, before the key's code is read.
    if let l = NSEvent.addLocalMonitorForEvents(matching: [.keyDown], handler: { e in if !Protected.front, e.keyCode == 53 { fold() }; return e }) { listMonitors.append(l) }   // never swallowed
    if let g = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown], handler: { e in
      guard !Protected.front, e.keyCode == 53 else { return }
      DispatchQueue.main.async { fold() }
    }) { listMonitors.append(g) }
    if let l = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown], handler: { e in outside(e); return e }) { listMonitors.append(l) }
    if let g = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown], handler: { e in DispatchQueue.main.async { outside(e) } }) { listMonitors.append(g) }
    // While the list is out the feed is looked at once a second too, in case nobody passes its changes on.
    let t = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.refreshChats(force: true) }
    RunLoop.main.add(t, forMode: .common)
    listTimer = t
  }

  // ---------- sounds ----------
  private func play(_ s: Core.Sound) {
    guard (UserDefaults.standard.object(forKey: HatchCore.soundsKey) as? Bool) != false, !PrivateHold.shared.on else { return }
    let tones = Core.tones(s).map { Sfx.Tone(f: $0.f, to: $0.to, dur: $0.dur, peak: $0.peak, wave: $0.wave, at: $0.at) }
    BigIslandSound.play("orbit-\(s.rawValue)", tones, 1)   // never in a test copy, never while Do Not Disturb mutes sounds
  }

  // ---------- settings: the island morphs into the centred panel ----------
  private enum SettingsState { case closed, waiting, open, closing }
  private var settingsState = SettingsState.closed
  private var settingsUp: Bool { settingsState == .open || settingsState == .closing }
  private var settingsBase: OrbitPrefs?
  private var settingsLive: ((OrbitPrefs) -> Void)?
  private var settingsClosed: (() -> Void)?
  private var settingsCalm = false
  /// The real island is hidden under the stage (it was on screen when the panel opened, and motion is on).
  private var settingsReal = false
  private var panelOnScreen = NSRect.zero
  private var monitors: [Any] = []
  private var pointerTimer: Timer?
  private var waiting: DispatchWorkItem?
  private static let queueId = "orbit:settings"

  func openSettings(prefs: OrbitPrefs, live: @escaping (OrbitPrefs) -> Void, closed: @escaping () -> Void) {
    guard settingsState == .closed else { return }   // already out: one panel, the first caller's
    guard !Protected.front, !MacState.locked(), !SleepScreen.shared.isUp else {
      psLog("PS dynamic orb: settings not opened (\(Protected.front ? "1Password or Signal in front" : "the Mac is locked or asleep"))")
      closed(); return
    }
    settingsBase = prefs; settingsLive = live; settingsClosed = closed
    settingsState = .waiting
    tryOpen(tries: 14)
  }
  /// Opens now, or once the island's stage is free: a progress check-in steps aside (the person asked for the settings); the
  /// bedtime check-in and the Sleep chooser are waited for, for about 3 seconds. Then it takes its turn in the island's queue.
  private func tryOpen(tries: Int) {
    waiting = nil
    guard settingsState == .waiting else { return }
    if Protected.front { giveUp("1Password or Signal in front"); return }
    let ci = IslandCheckIn.shared
    if ci.isOpen {
      if ci.kind == .progress { IslandProgress.shared.close(sound: false) }
      guard tries > 0 else { giveUp("another island card stayed out"); return }
      let w = DispatchWorkItem { [weak self] in self?.tryOpen(tries: tries - 1) }
      waiting = w
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.22, execute: w)
      return
    }
    let o = IslandQueue.shared.enqueue(id: OrbitIslandHub.queueId, kind: "orbitSettings", priority: .high, ttl: 6,
                                       show: { [weak self] in self?.showSettings() },
                                       visible: { [weak self] in self?.settingsUp == true },
                                       close: { [weak self] in self?.closeSettings(sound: true) },
                                       dropped: { [weak self] in self?.giveUp("the island's queue was busy") })
    if o == .showNow { showSettings() }
  }
  private func giveUp(_ why: String) {
    guard settingsState == .waiting else { return }
    waiting?.cancel(); waiting = nil
    settingsState = .closed
    IslandQueue.shared.finish(OrbitIslandHub.queueId)
    psLog("PS dynamic orb: settings not opened (\(why))")
    let c = settingsClosed
    settingsBase = nil; settingsLive = nil; settingsClosed = nil
    c?()
  }
  private func showSettings() {
    guard settingsState == .waiting, let base = settingsBase, !Protected.front, !IslandCheckIn.shared.isOpen else { giveUp("it could not take the island"); return }
    endPress(cancel: true)
    finishMoves()
    let now = IslandCheckIn.islandNow()
    let screen = now?.screen ?? (NSScreen.main ?? NSScreen.screens.first)?.frame ?? CGRect(x: 0, y: 0, width: 1440, height: 900)
    screenFrame = screen
    let g = Island.shared.model.geo
    let menuBar = g.frame.width > 1 ? (g.notch ? g.notchH : g.menuH) : NSStatusBar.system.thickness
    let fromCocoa = now?.rect ?? CheckInCore.standIn(screen: screen, menuBar: menuBar)
    let from = local(fromCocoa), size = screen.size
    let panel = Core.panelRect(screen: size, zoneBottom: Core.zoneBottom(island: from, screen: size, menuBar: menuBar))
    settingsCalm = calm
    settingsReal = now != nil && !settingsCalm
    panelOnScreen = cocoa(panel)
    let c = OrbitIslandHub.core(base)
    take(c)
    let pm = stage.panel
    pm.changed = { [weak self] p in self?.settingsChanged(p) }
    pm.close = { [weak self] in self?.closeSettings(sound: true) }
    pm.click = { [weak self] in self?.play(.click) }
    showStage(CGRect(origin: .zero, size: size))
    var tx = Transaction(); tx.disablesAnimations = true
    withTransaction(tx) {
      pm.p = c; pm.tab = 0; pm.custom = nil; pm.holding = nil; pm.still = still
      stage.morph = Core.Morph(island: from, panel: panel, fromTop: now?.top ?? from.height / 2, fromBottom: now?.bottom ?? from.height / 2)
      stage.absorb = nil; stage.pull = nil
      stage.settings = true
      stage.m = settingsCalm ? 1 : 0
      stage.shown = 0
    }
    scene.jumpBloom(open: settingsCalm)
    settingsState = .open
    placeBubble(animated: false)   // the island's place is taken: its bubble goes with it
    tellDock()
    psLog("PS dynamic orb: settings out\(settingsCalm ? " (calm)" : "")\(now == nil ? " (stand-in island)" : "")")
    // The next turn, once the stage has drawn the island's shape exactly over the island: the cross fade, then the bloom.
    DispatchQueue.main.async { [weak self] in
      guard let self, self.settingsState == .open else { return }
      if self.settingsCalm { withAnimation(.easeOut(duration: 0.24)) { self.stage.shown = 1 }; return }
      withAnimation(.easeOut(duration: CheckInCore.handOver)) {
        self.stage.shown = 1
        if self.settingsReal { Island.shared.model.buzzOut = true }
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + CheckInCore.handOver) { [weak self] in
        guard let self, self.settingsState == .open else { return }
        self.play(.open)
        self.scene.openBloom()
        self.go()
      }
    }
    startMonitors()
  }
  /// A change in the panel: the orb view hears it at once, and this side's blob wears the new colours.
  private func settingsChanged(_ c: Core.Prefs) {
    guard settingsState == .open, let base = settingsBase else { return }
    let p = OrbitIslandHub.merged(c, into: base)
    settingsBase = p
    take(c)
    settingsLive?(p)
  }
  /// Escape, a click outside, Done or the cross: back into the island on the bloom's closing spring; the island lands with its
  /// own small bounce and a soft falling note.
  func closeSettings(sound: Bool) {
    guard settingsState == .open, let w = stageWin else { return }
    settingsState = .closing
    stopMonitors()
    w.ignoresMouseEvents = true
    if sound { play(.close) }
    let now = IslandCheckIn.islandNow()
    if settingsCalm || calm || (settingsReal && now == nil) {
      withAnimation(.easeIn(duration: 0.2)) { stage.shown = 0 }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.22) { [weak self] in self?.finishSettings(land: false) }
      return
    }
    // Aim at where the island is now (it may have moved meanwhile): the start point moves while the panel is full size.
    if settingsReal, let n = now {
      var tx = Transaction(); tx.disablesAnimations = true
      withTransaction(tx) { stage.morph.island = local(n.rect); stage.morph.fromTop = n.top; stage.morph.fromBottom = n.bottom }
    }
    scene.closeBloom()
    go()
  }
  private func finishSettings(land: Bool) {
    guard settingsState == .closing else { return }
    var tx = Transaction(); tx.disablesAnimations = true
    withTransaction(tx) { if settingsReal { Island.shared.model.buzzOut = false } }   // the same shape, the same spot: the real island takes over
    if !land || !settingsReal { scene.fx.stop() }   // only a real island lands with its bounce
    settingsState = .closed
    tuckStage()
    endSettings()
    go()
  }
  /// At once, with no animation and no sound (1Password or Signal came to the front, an island card opened).
  private func hideSettingsNow(why: String) {
    waiting?.cancel(); waiting = nil
    if settingsState == .waiting { giveUp(why); return }
    guard settingsState != .closed else { return }
    stopMonitors()
    var tx = Transaction(); tx.disablesAnimations = true
    withTransaction(tx) { if settingsReal { Island.shared.model.buzzOut = false } }
    scene.jumpBloom(open: false)
    settingsState = .closed
    tuckStage()
    psLog("PS dynamic orb: settings gone at once (\(why))")
    endSettings()
  }
  private func endSettings() {
    IslandQueue.shared.finish(OrbitIslandHub.queueId)
    let c = settingsClosed
    settingsBase = nil; settingsLive = nil; settingsClosed = nil
    stage.panel.changed = { _ in }; stage.panel.close = {}; stage.panel.click = {}
    if docked { placeBubble(animated: false) }
    tellDock()
    c?()
  }

  // ---------- Escape, a click outside, and the mouse over the panel ----------
  private func pointer() {
    guard settingsState == .open, let w = stageWin else { return }
    if Core.K.swallowOutside { if w.ignoresMouseEvents { w.ignoresMouseEvents = false }; return }   // Q7: the dim takes every click on this screen
    let inside = panelOnScreen.contains(NSEvent.mouseLocation)
    if w.ignoresMouseEvents == inside { w.ignoresMouseEvents = !inside }
  }
  /// Q7: a press on the dim (the stage, outside the panel) is used up here: the panel closes and the app under the dim
  /// never gets the click (its release goes to the stage, the window the press was on).
  private func swallowed(_ e: NSEvent) -> Bool {
    guard Core.K.swallowOutside, let w = stageWin, e.window === w else { return false }
    return !panelOnScreen.contains(NSEvent.mouseLocation)
  }
  private func startMonitors() {
    stopMonitors()
    let escape: () -> Void = { [weak self] in self?.closeSettings(sound: true) }
    let mouse: (NSEvent) -> Void = { [weak self] e in
      guard let self, self.settingsState == .open else { return }
      if e.type == .leftMouseDown || e.type == .rightMouseDown {
        if !self.panelOnScreen.contains(NSEvent.mouseLocation) { self.closeSettings(sound: true) }
        return
      }
      self.pointer()
    }
    // Escape closes the panel from any app. 1Password or Signal in front is looked at first, before the key's code is read.
    if let l = NSEvent.addLocalMonitorForEvents(matching: [.keyDown], handler: { e in if !Protected.front, e.keyCode == 53 { escape() }; return e }) { monitors.append(l) }   // never swallowed
    if let g = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown], handler: { e in
      guard !Protected.front, e.keyCode == 53 else { return }
      DispatchQueue.main.async { escape() }
    }) { monitors.append(g) }
    let mask: NSEvent.EventTypeMask = [.leftMouseDown, .rightMouseDown, .mouseMoved, .leftMouseDragged]
    if let l = NSEvent.addLocalMonitorForEvents(matching: mask, handler: { [weak self] e in
      guard !Protected.front else { return e }
      let eat = (e.type == .leftMouseDown || e.type == .rightMouseDown) && self?.swallowed(e) == true
      mouse(e)
      return eat ? nil : e
    }) { monitors.append(l) }
    if let g = NSEvent.addGlobalMonitorForEvents(matching: mask, handler: { e in DispatchQueue.main.async { mouse(e) } }) { monitors.append(g) }
    // While the panel takes the mouse the monitors hear no moves: a light look notices the pointer leave it.
    let t = Timer(timeInterval: 0.15, repeats: true) { [weak self] _ in self?.pointer() }
    RunLoop.main.add(t, forMode: .common)
    pointerTimer = t
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in self?.pointer() }
  }
  private func stopMonitors() {
    monitors.forEach { NSEvent.removeMonitor($0) }; monitors = []
    pointerTimer?.invalidate(); pointerTimer = nil
  }
}
