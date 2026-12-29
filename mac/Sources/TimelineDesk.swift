import AppKit
import SwiftUI

// Master 1.90 Timeline widgets: Keep on desktop (task_3eef71ca57a6, interface.md 8). A widget the person chose to keep on the desktop
// shows as a small card while the Tab list is closed (while it is open the map card is the one you see: no double). The page
// sends the full list on change and every minute ({type:"tlw:desk"}); every word and number is the page's, and the Mac draws no
// clock of its own. The rules are TimelineReminderCore.swift (tests/timeline-reminder-test.sh).
//
// Each card is its own small borderless panel in the AfkPanel / NotesCard pattern: non activating, never key, level .floating
// (an always there card sits under menus and alerts), on every Space, never in screenshots or screen sharing (sharingType .none:
// the card has a title), and only as big as the card, so a click anywhere else reaches the apps below. Drag the card to move it:
// it snaps to the screen edges and its place is kept per widget and per display (UserDefaults tlw.desk.<wid>.<displayID>); the
// first time it sits top right under the menu bar. Hover shows its Hide from desktop button, which tells the page (deskOff).
// It goes at once when the widget is removed or desk is off (the list no longer has it), on sign out, vault lock, another
// account or private mode (the page sends an empty list), when the screen locks, while 1Password or Signal is in front (never
// over them), in Sentry mode and in Sleep mode. Hidden cards are ordered out and tucked to 1x1 (ScreenGuard, Mission Control).

final class TlwDeskPanel: NSPanel {
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }
}

final class TimelineDesk {
  static let shared = TimelineDesk()
  private let test = ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil
  /// One card's window and its every desktop watchdog (IslandRejoinCore, as the island's own).
  private final class Shown {
    var panel: TlwDeskPanel
    let model: TlwDeskModel
    var display: UInt32 = 0
    var rejoin = IslandRejoinCore()
    var check: DispatchWorkItem?
    init(panel: TlwDeskPanel, model: TlwDeskModel) { self.panel = panel; self.model = model }
  }
  private var shown: [String: Shown] = [:]
  private var cards: [TlwCore.DeskCard] = []
  private var session: String?
  /// Hidden from desktop here, until the page's list no longer has it (so a list sent before the page heard never brings it back).
  private var hiddenHere = Set<String>()
  private var tabListShown = false
  private var timer: Timer?
  private var watching = false
  /// A drag in progress: which card, where the pointer and the window started.
  private var dragFrom: (wid: String, mouse: NSPoint, origin: NSPoint)?

  // ---------- from the page and the Mac ----------
  /** {type:"tlw:desk"} from the main vault window. An empty list (or no session) hides them all. */
  func fromPage(_ msg: [String: Any]) {
    guard !test, let d = TlwCore.desk(msg) else { return }
    session = d.sid
    cards = d.cards
    hiddenHere = hiddenHere.filter { w in d.cards.contains { $0.wid == w } }
    watch()
    refresh()
  }
  /** The Tab list came up or went (main.swift AppDelegate.shown). */
  func tabList(_ on: Bool) { tabListShown = on; refresh() }

  private func watch() {
    guard !watching else { return }
    watching = true
    NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
      self?.relayout(); self?.followAll("screens changed")
    }
    let ws = NSWorkspace.shared.notificationCenter
    ws.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main) { [weak self] _ in self?.followAll("desktop change") }
    ws.addObserver(forName: NSWorkspace.screensDidWakeNotification, object: nil, queue: .main) { [weak self] _ in self?.refresh(); self?.followAllSoon("screens woke") }
    let dn = DistributedNotificationCenter.default()
    dn.addObserver(forName: Notification.Name("com.apple.screenIsLocked"), object: nil, queue: .main) { [weak self] _ in self?.refresh() }
    dn.addObserver(forName: Notification.Name("com.apple.screenIsUnlocked"), object: nil, queue: .main) { [weak self] _ in self?.refresh(); self?.followAllSoon("unlock") }
  }

  func env() -> TlwCore.DeskEnv {
    var e = TlwCore.DeskEnv()
    e.protectedFront = Protected.front
    e.screenLocked = MacState.locked()
    e.sentry = Sentry.shared.engaged
    e.sleepScreen = SleepScreen.shared.isUp
    e.lullQuiet = DND.shared.lullSilences
    e.privateOn = PrivateHold.shared.on
    e.tabListShown = tabListShown
    e.signedIn = session != nil
    return e
  }
  private func wanted() -> [TlwCore.DeskCard] { TlwCore.deskShows(env()) ? cards.filter { !hiddenHere.contains($0.wid) } : [] }

  /** Shows, updates or hides every card for this moment. Also called by 1Password or Signal coming to the front (main.swift). */
  func refresh() {
    guard !test else { return }
    let want = wanted()
    // Gone from the list: closed for good.
    for (wid, s) in shown where !cards.contains(where: { $0.wid == wid }) {
      s.check?.cancel(); tuck(s.panel); s.panel.close(); shown[wid] = nil
    }
    // Held (a gate) or hidden here: out of sight, tucked to 1x1.
    for (wid, s) in shown where !want.contains(where: { $0.wid == wid }) { s.check?.cancel(); s.check = nil; tuck(s.panel) }
    for (i, c) in want.enumerated() {
      if let s = shown[c.wid] {
        if s.model.card != c { s.model.card = c }
        if !s.panel.isVisible { place(c.wid, index: i); orderIn(c.wid) }
      } else {
        make(c)
        place(c.wid, index: i)
        orderIn(c.wid)
      }
    }
    // While cards are wanted, a light look each second for the gates without their own event (Sentry, Sleep, Lullaby).
    if cards.isEmpty { timer?.invalidate(); timer = nil; lastShows = nil }
    else if timer == nil {
      let t = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.tick() }
      t.tolerance = 0.3
      RunLoop.main.add(t, forMode: .common)
      timer = t
    }
  }
  private var lastShows: Bool?
  private func tick() {
    let s = TlwCore.deskShows(env())
    if s != lastShows { lastShows = s; refresh() }
  }

  private func makePanel(_ box: NSView, title: String) -> TlwDeskPanel {
    let p = TlwDeskPanel(contentRect: box.frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = true
    p.level = .floating
    p.hidesOnDeactivate = false
    p.isReleasedWhenClosed = false
    p.collectionBehavior = IslandPlace.spaces   // on every desktop and over full screen apps, like the island
    p.sharingType = .none   // never in screenshots or screen sharing: the card has a title
    p.setAccessibilityLabel(title)
    p.contentView = box
    return p
  }
  private func makeBox(_ model: TlwDeskModel, wid: String) -> NSView {
    let view = TlwDeskView(m: model, drag: { [weak self] end in self?.drag(wid, end: end) }, hide: { [weak self] in self?.hide(wid) })
    let host = IslandHost(rootView: view)
    host.sizingOptions = []
    let box = HoverView(frame: NSRect(origin: .zero, size: TlwCore.deskSize))
    host.frame = box.bounds
    host.autoresizingMask = [.width, .height]
    box.addSubview(host)
    box.onHover = { [weak model] on in withAnimation(.easeOut(duration: 0.15)) { model?.hover = on } }
    return box
  }
  private func make(_ c: TlwCore.DeskCard) {
    let model = TlwDeskModel(c)
    shown[c.wid] = Shown(panel: makePanel(makeBox(model, wid: c.wid), title: c.title), model: model)
  }

  private static func displayID(_ s: NSScreen) -> UInt32 {
    (s.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value ?? 0
  }
  /** On its saved display (clamped into what is visible now), that display gone the main screen, else top right. Never saves. */
  private func place(_ wid: String, index: Int) {
    guard let s = shown[wid] else { return }
    let d = UserDefaults.standard
    let screens = NSScreen.screens.map { TlwCore.DeskScreen(id: Self.displayID($0), visible: $0.visibleFrame) }
    let savedDisplay = (d.object(forKey: TlwCore.deskDisplayKey(wid)) as? NSNumber)?.uint32Value
    let saved = savedDisplay.flatMap { d.string(forKey: TlwCore.deskKey(wid, display: $0)) }
    guard let at = TlwCore.deskPlace(saved: saved, savedDisplay: savedDisplay, screens: screens, index: index) else { return }
    if s.panel.frame != at.rect { s.panel.setFrame(at.rect, display: true) }
    s.display = at.display
  }
  private func relayout() {
    for (i, c) in cards.enumerated() where shown[c.wid]?.panel.isVisible == true { place(c.wid, index: i) }
  }
  private func orderIn(_ wid: String) {
    guard let s = shown[wid] else { return }
    s.panel.orderFrontRegardless()
    s.rejoin.shown(now: Date().timeIntervalSince1970)
    follow(wid, "shown")
  }

  // ---------- on every desktop (manager review msg_b203fd3f651f; the island's IslandRejoinCore, Island.followSpace) ----------
  /** Shown but missing from the desktop in front: put back once; still missing a moment later, a new window (a few an hour at
   *  most). It looks again by itself until it is back. Nothing while hidden by a gate, dragged, locked, in Sentry or Sleep. */
  private func follow(_ wid: String, _ why: String) {
    guard let s = shown[wid] else { return }
    let shows = TlwCore.deskShows(env()) && !hiddenHere.contains(wid) && cards.contains { $0.wid == wid }
    let i = TlwCore.deskRejoinInput(shows: shows, ordered: s.panel.isVisible, onActiveSpace: s.panel.isOnActiveSpace,
                                    dragging: dragFrom?.wid == wid, locked: MacState.locked(), sentry: Sentry.shared.engaged,
                                    sleepScreen: SleepScreen.shared.isUp, now: Date().timeIntervalSince1970)
    let d = s.rejoin.step(i, why: why)
    d.logs.forEach { masterLog(TlwCore.deskLog($0)) }
    switch d.action {
    case .none, .wait: break
    case .rejoin:
      s.panel.collectionBehavior = []; s.panel.collectionBehavior = IslandPlace.spaces
      s.panel.orderOut(nil); s.panel.orderFrontRegardless()
    case .rebuild: rebuild(wid)
    }
    s.check?.cancel(); s.check = nil
    guard let wait = d.recheckIn else { return }
    let w = DispatchWorkItem { [weak self] in self?.shown[wid]?.check = nil; self?.follow(wid, "check") }
    s.check = w
    DispatchQueue.main.asyncAfter(deadline: .now() + wait, execute: w)
  }
  private func followAll(_ why: String) { for wid in shown.keys { follow(wid, why) } }
  private func followAllSoon(_ why: String) { DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.followAll(why) } }
  /** A new window for the same card (macOS stopped keeping the old one on every desktop): same place, same model, never key. */
  private func rebuild(_ wid: String) {
    guard let s = shown[wid] else { return }
    let old = s.panel
    let p = makePanel(makeBox(s.model, wid: wid), title: s.model.card.title)
    p.setFrame(old.frame, display: false)
    old.orderOut(nil); old.contentView = nil; old.close()
    s.panel = p
    s.rejoin.shown(now: Date().timeIntervalSince1970)
    p.orderFrontRegardless()
  }
  /** After a drag: on every desktop again now, and once more when macOS has settled the window. */
  private func rejoinAfterMove(_ wid: String) {
    if let p = shown[wid]?.panel { p.collectionBehavior = []; p.collectionBehavior = IslandPlace.spaces }
    follow(wid, "moved")
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
      guard let self, self.dragFrom == nil, let p = self.shown[wid]?.panel else { return }
      p.collectionBehavior = []; p.collectionBehavior = IslandPlace.spaces
      self.follow(wid, "moved")
    }
  }

  /** Ordered out and tucked to one point at its corner: nothing invisible is left over the screen. */
  private func tuck(_ p: NSPanel) {
    guard p.frame.width > 1 || p.isVisible else { return }
    p.orderOut(nil)
    p.setFrame(NSRect(x: p.frame.minX, y: p.frame.maxY - 1, width: 1, height: 1), display: false)
  }

  /** Dragging the card: the window follows the pointer; let go, it snaps to the edges of the screen it is on and is kept. */
  private func drag(_ wid: String, end: Bool) {
    guard let s = shown[wid] else { return }
    let mouse = NSEvent.mouseLocation
    if dragFrom?.wid != wid { dragFrom = (wid, mouse, s.panel.frame.origin) }
    guard let from = dragFrom else { return }
    s.panel.setFrameOrigin(NSPoint(x: from.origin.x + mouse.x - from.mouse.x, y: from.origin.y + mouse.y - from.mouse.y))
    guard end else { return }
    dragFrom = nil
    let mid = NSPoint(x: s.panel.frame.midX, y: s.panel.frame.midY)
    guard let screen = NSScreen.screens.first(where: { $0.frame.contains(mid) }) ?? s.panel.screen ?? NSScreen.screens.first else { return }
    let r = TlwCore.snap(NSRect(origin: s.panel.frame.origin, size: TlwCore.deskSize), visible: screen.visibleFrame)
    NSAnimationContext.runAnimationGroup { ctx in
      ctx.duration = 0.18
      ctx.timingFunction = CAMediaTimingFunction(controlPoints: 0.22, 1, 0.36, 1)
      s.panel.animator().setFrame(r, display: true)
    }
    // The person's own move is the only thing that saves a place: on the display it now sits on (the old one forgets it).
    let id = Self.displayID(screen)
    let d = UserDefaults.standard
    if let old = (d.object(forKey: TlwCore.deskDisplayKey(wid)) as? NSNumber)?.uint32Value, old != id { d.removeObject(forKey: TlwCore.deskKey(wid, display: old)) }
    d.set(TlwCore.placeString(r), forKey: TlwCore.deskKey(wid, display: id))
    d.set(NSNumber(value: id), forKey: TlwCore.deskDisplayKey(wid))
    s.display = id
    rejoinAfterMove(wid)
  }

  /** Hide from desktop: gone here at once, and the page turns desk off for this widget. */
  private func hide(_ wid: String) {
    hiddenHere.insert(wid)
    Island.shared.onAction?("tlw", TlwCore.deskOff(wid, session: session))
    masterLog("Master timeline desk: hidden from desktop")
    refresh()
  }
}
