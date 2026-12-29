import AppKit
import Combine
import SwiftUI

// Master Dynamic Island (the developer, 30 Oct 2026): a black shape that grows out of the MacBook notch (or a pill
// just below it, or off: settings.island, the Tab list's gear) and always shows the task he is working
// on (the row that glows white; the next Priority 1 task, dimmed, when none is), with a tick to finish it
// there and then. A mail icon with a count for client emails and a reply arrow with a count for
// Instantly replies sit on its left. A new one lights it up and pops it open for 10 seconds.
// Over a full screen video it stays, dimmed, and lights up for those 10 seconds the same way.
// The main window page works everything out (src/island.ts) and posts {type:"island", state}; this
// file only draws what it was handed: no vault, no network, nothing saved. A tick goes back as
// {type:"islandAction", action:"tick"|"untick", id}. A click on the popped email only
// opens Gmail or Instantly (Toast.openable); since 1.61 a click on a count opens the Tab list's email panel instead
// (IslandMailOpen.swift). Never takes the keyboard, never activates Master, gone while
// 1Password or Signal is in front. Drawn by SwiftUI on Core Animation, so the morph never waits on
// the main thread; the panel is one fixed see-through size and lets every click outside the shape
// through to the app below.
// V1.36 (the developer, 6 Nov 2026: "at the very top in the centre there's like a tiny little grey line in a landscape format
// and if you click that I want the dynamic island to disappear for let's say five seconds just so if you want to
// access like a tab that is behind the dynamic island then you still can"): a short grey grab line at the top centre
// (IslandGrip). A click on it fades and slides the island away, orders its window out (nothing is left on screen to
// catch a click), and brings it back the same way a while later (1 minute by default since V1.40, set in Settings; news brings it back at once).
// G Squad (the developer, 7 Nov 2026: "make it so you can actually move the dynamic island around as well. So you don't have to
// have it at the top, you can move it down"): drag the grab line and the island goes anywhere on the screen as the
// pill (IslandPanel.dragHook, Island.dragEvent). The spot is kept per Mac (UserDefaults island.spot, a fraction of the
// screen, so it means the same on any screen size), clamped so the island and its open view are always fully on screen.
// V1.58 (a friend: "It doesn't let me move it more to the corner than this", and not up into the black strip): the pill
// goes right into the corners and up into the top strip, beside the notch, never on the camera (IslandPlace.clamp). The
// window stays on the screen and the pill moves inside it (IslandModel.movedLayout), so the open view still fits.
// In the lower half it opens upwards. Dropped near the top centre it snaps home (around the notch again). Reset: Mac
// settings, the Tab list's Edit mode, or the page's {type:"island:reset"}. While the Tab list is in Edit mode
// ({type:"island:edit"}) the island shows even with nothing to show, so it can be found and moved.
final class IslandPanel: NSPanel {
  /// The island's own drag (Island.dragEvent): true when it took the event.
  var dragHook: ((NSEvent) -> Bool)?
  override func sendEvent(_ e: NSEvent) {
    if dragHook?(e) == true { return }
    super.sendEvent(e)
  }
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }
  /// V1.58: never pushed below the menu bar by AppKit. The island places itself (IslandPlace.layout keeps the window on
  /// its screen) and sits in the top strip on purpose, at a level above the menu bar.
  override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}
extension NSView {
  /// The self test: how many views of this kind are under this one.
  func subviewsCount<T: NSView>(_ t: T.Type) -> Int { subviews.reduce(0) { $0 + ($1 is T ? 1 : 0) + $1.subviewsCount(t) } }
}
final class IslandHost<C: View>: NSHostingView<C> {
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }   // the first click on the island counts
}

struct IslandTask: Equatable { var id: String; var title: String; var dim = false }
/// quiet: Do Not Disturb mutes the pop (src/core/dnd.ts), so the island only lights up for a moment.
struct IslandEvent: Equatable { var id: String; var kind: String; var title: String; var sub: String; var url: String?; var quiet = false }
/// "#rrggbb" from the page, else nil (every colour the island paints is worked out by the page, src/core/islandlook.ts,
/// so the words always read at WCAG AA; this side only paints them).
func islandHex(_ v: Any?) -> Color? {
  guard let s = v as? String, s.count == 7, s.hasPrefix("#"), let n = UInt32(s.dropFirst(), radix: 16) else { return nil }
  return Color(red: Double((n >> 16) & 0xff) / 255, green: Double((n >> 8) & 0xff) / 255, blue: Double(n & 0xff) / 255)
}
/// The grab line's greys (V1.36), the same sum as the page's gripTones (src/core/islandlook.ts): the softest grey,
/// lighter than every backing on a dark island and darker on a light one, that shows at 3.5 to 1 on every backing it
/// can sit on (6 to 1 while the pointer is on it); white or black when no grey gets there. Greys only, so it reads
/// as the same quiet handle on every colour. The self test checks these greys against the page's own table.
enum IslandGrip {
  static let ratio = 3.5, hiRatio = 6.0
  /// How far the black camera notch has faded at the line around the notch with a Background (GRIP_FADE).
  static let fade = 0.4
  typealias RGB = [Double]                       // 0 to 255
  static let black: RGB = [0, 0, 0], white: RGB = [255, 255, 255]
  static func rgb(_ v: Any?) -> RGB? {
    guard let s = v as? String, s.count == 7, s.hasPrefix("#"), let n = UInt32(s.dropFirst(), radix: 16) else { return nil }
    return [Double((n >> 16) & 0xff), Double((n >> 8) & 0xff), Double(n & 0xff)]
  }
  static func lum(_ c: RGB) -> Double {
    let l = c.map { v -> Double in let s = v / 255; return s <= 0.03928 ? s / 12.92 : pow((s + 0.055) / 1.055, 2.4) }
    return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]
  }
  static func contrast(_ a: RGB, _ b: RGB) -> Double { let x = lum(a), y = lum(b); return (max(x, y) + 0.05) / (min(x, y) + 0.05) }
  static func worst(_ c: RGB, _ backs: [RGB]) -> Double { backs.map { contrast(c, $0) }.min() ?? 21 }
  /// a moved toward b by t, rounded like the page's hex colours.
  static func mix(_ a: RGB, _ b: RGB, _ t: Double) -> RGB { zip(a, b).map { max(0, min(255, ($0 + ($1 - $0) * t).rounded())) } }
  static func grey(_ backs: [RGB], _ ratio: Double) -> Int {
    let up = worst(white, backs) >= worst(black, backs)
    let ls = backs.map(lum), hi = ls.max() ?? 0, lo = ls.min() ?? 1
    for i in 0...255 {
      let v = Double(up ? i : 255 - i), c: RGB = [v, v, v], l = lum(c)
      if (up ? l > hi : l < lo) && worst(c, backs) >= ratio { return Int(v) }
    }
    return up ? 255 : 0
  }
  /// (line, hover) as grey levels 0 to 255.
  static func tones(_ backs: [RGB]) -> (Int, Int) { (grey(backs, ratio), grey(backs, hiRatio)) }
  static func color(_ v: Int) -> Color { Color(red: Double(v) / 255, green: Double(v) / 255, blue: Double(v) / 255) }
  static let onBlack = tones([black])
}

/// The pill's look (the developer, 4 Nov 2026). The defaults are the black pill exactly as it always was.
struct PillTones: Equatable {
  var style = "classic"       // classic | glass | solid | gradient | outline | glow
  var compact = false
  var icon = false
  var bg = Color.black, bg2 = Color.black
  var glass = 0.0             // the glass tint's strength (0 = not glass)
  var fg = Color(white: 0.95), dim = Color(white: 0.5), accent = Color(white: 0.75)
  var edge: Color?
  var mail = Color(red: 0.93, green: 0.31, blue: 0.53), lead = Color(red: 0.38, green: 0.65, blue: 0.98)
  var done = Color(red: 0.2, green: 0.83, blue: 0.6), chat = Color(red: 0.85, green: 0.47, blue: 0.34)
  /// The grab line's greys (IslandGrip), 0 to 255: on black unless the look says otherwise.
  var grip = IslandGrip.onBlack.0, gripHi = IslandGrip.onBlack.1
  static func from(_ v: Any?) -> PillTones {
    var t = PillTones()
    guard let d = v as? [String: Any] else { return t }
    let st = d["style"] as? String ?? ""
    t.style = ["classic", "glass", "solid", "gradient", "outline", "glow"].contains(st) ? st : "classic"
    t.compact = (d["size"] as? String) == "compact"
    t.icon = (d["icon"] as? Bool) == true
    if let c = islandHex(d["bg"]) { t.bg = c; t.bg2 = c }
    if let c = islandHex(d["bg2"]) { t.bg2 = c }
    t.glass = t.style == "glass" ? max(0.3, min(1, (d["glass"] as? Double) ?? Double((d["glass"] as? Int) ?? 1))) : 0
    if let c = islandHex(d["fg"]) { t.fg = c }
    if let c = islandHex(d["dim"]) { t.dim = c }
    if let c = islandHex(d["accent"]) { t.accent = c }
    t.edge = ["outline", "glow"].contains(t.style) ? islandHex(d["edge"]) : nil
    if let c = islandHex(d["mail"]) { t.mail = c }
    if let c = islandHex(d["lead"]) { t.lead = c }
    if let c = islandHex(d["done"]) { t.done = c }
    if let c = islandHex(d["chat"]) { t.chat = c }
    // The line sits on the fill: both ends of a gradient, and glass over a black and a white screen alike (the
    // same backings the page reads the words on).
    let bg = IslandGrip.rgb(d["bg"]) ?? IslandGrip.black, bg2 = IslandGrip.rgb(d["bg2"]) ?? bg
    let backs = t.style == "gradient" ? [bg, bg2] : t.glass > 0 ? [IslandGrip.mix(IslandGrip.black, bg, t.glass), IslandGrip.mix(IslandGrip.white, bg, t.glass)] : [bg]
    (t.grip, t.gripHi) = IslandGrip.tones(backs)
    return t
  }
}
/// Around the notch: black like the notch unless a Background is picked (V1.36, the developer 5 Nov 2026: "could you make
/// it so I can actually edit the colour, like the background colour of it too"). Then the drop, the Slim wings
/// and the open island are filled with it, the camera notch itself stays black and blends softly into it, and the
/// words take the colours the page worked out for that fill. No fill: exactly the black look it always was.
struct NotchTones: Equatable {
  var style = "drop"          // drop | slim | halo
  var icon = false
  var tinted = false          // an accent was picked (its rim shows on Drop and Slim)
  var fill: Color?            // the Background (nil: black)
  var fillHex: String?        // the same, for the self test
  var fg = Color(white: 0.95), dim = Color(white: 0.5), accent = Color(white: 0.75), glow = Color(red: 0.54, green: 0.71, blue: 1)
  var mail = Color(red: 0.93, green: 0.31, blue: 0.53), lead = Color(red: 0.38, green: 0.65, blue: 0.98)
  var done = Color(red: 0.2, green: 0.83, blue: 0.6), chat = Color(red: 0.85, green: 0.47, blue: 0.34)
  var grip = IslandGrip.onBlack.0, gripHi = IslandGrip.onBlack.1
  static func from(_ v: Any?) -> NotchTones {
    var t = NotchTones()
    guard let d = v as? [String: Any] else { return t }
    let st = d["style"] as? String ?? ""
    t.style = ["drop", "slim", "halo"].contains(st) ? st : "drop"
    t.icon = (d["icon"] as? Bool) == true
    t.tinted = (d["tinted"] as? Bool) == true
    if let c = islandHex(d["accent"]) { t.accent = c }
    if let c = islandHex(d["glow"]) { t.glow = c }
    if let c = islandHex(d["fill"]) {
      // Only with a Background do the words change: with none they stay exactly as they were.
      t.fill = c; t.fillHex = (d["fill"] as? String)?.lowercased()
      if let c = islandHex(d["fg"]) { t.fg = c }
      if let c = islandHex(d["dim"]) { t.dim = c }
      if let c = islandHex(d["mail"]) { t.mail = c }
      if let c = islandHex(d["lead"]) { t.lead = c }
      if let c = islandHex(d["done"]) { t.done = c }
      if let c = islandHex(d["chat"]) { t.chat = c }
      // The line sits just below the notch, where the black is still fading into the fill.
      if let f = IslandGrip.rgb(d["fill"]) { (t.grip, t.gripHi) = IslandGrip.tones([f, IslandGrip.mix(f, IslandGrip.black, IslandGrip.fade)]) }
    }
    return t
  }
}

struct IslandState: Equatable {
  var mode = "notch"          // notch | pill | off
  var pillLook = PillTones()
  var notchLook = NotchTones()
  var priv = false
  var task: IslandTask?
  var more = 0
  var tasks: [IslandTask] = []
  var mail = 0
  var leads = 0
  var event: IslandEvent?
  /// How long a click on the grab line hides the island (V1.40, the developer: 1 minute by default, his choice in Settings).
  var hide: Double = 60
  /// V1.55: notification cards come out of the island instead of the top right corner (Settings, "Notifications come
  /// from the Dynamic Island", on unless switched off: settings.island.cards, src/core/island.ts).
  var cards = true
  /// The kinds of card the developer sent to the top right instead (NoteDrop.kinds; none by default, settings.island.top).
  var cardsTop: [String] = []
  /// Over a full screen app it glides to the top left black band beside the notch ("Move to the top left in full
  /// screen", on unless switched off: settings.island.fsMove, src/core/island.ts). Off: it stays where it is, dimmed.
  var fsMove = true
  /// Which side of the island the tick circle sits on, the same at rest, open and in the black band ("Tick circle side",
  /// settings.island.tickSide, left unless set). The developer, 12 Nov 2026: "Make it so it's always on the left. Make this
  /// adjustable in the dynamic island settings too".
  var tickLeft = true
  /// V1.58: the calendar events from now to 12 hours ahead, ids and times only (web src/core/islandaway.ts),
  /// for "Disappear for this meeting" in the island's right click menu (IslandAwayCore.swift).
  var meets: [IslandMeet] = []
  /// V1.58: Pomodoro breaks, Stand-up reminders and the next meeting bubble (IslandTimersCore.swift).
  var timers = TimersIn()
  /// Master 1.65 Low power mode (web src/island.ts, LowPowerCore.swift): nil while off; on, the plain names of what is asleep.
  /// The island itself stays fully active: only the leaf and its card are new.
  var lp: [String]?
  /// Master 1.70 the day countdown in the task area and the shown task's Priority 1 timer (DayCountdownCore.swift DayIn).
  var day: DayIn?
  /// Master 1.74: the closed island shows only the task, the rest on hover (IslandCloseCore.swift, web core/island.ts taskOnly).
  var taskOnly = true
  /// Master 1.77 progress check-ins and the task's timer (IslandProgressCore.swift, web core/islandprogress.ts): nil with nothing to count.
  var progress: ProgressIn?
  /// Master 1.87 rain, snow or lightning inside the island (IslandFxCore.swift, web core/lookfx.ts): none unless picked.
  var fx = IslandFxIn()

  /// A hide time from the page: whole seconds from 5 s to 1 hour, anything else the 1 minute default.
  static func hideTime(_ v: Any?) -> Double {
    guard let n = (v as? NSNumber)?.doubleValue, n.isFinite else { return 60 }
    return min(3600, max(5, n.rounded()))
  }
  /// "5 seconds", "1 minute", "2 minutes 30 seconds", "1 hour".
  static func hideText(_ s: Double) -> String {
    let t = Int(s), h = t / 3600, m = (t % 3600) / 60, x = t % 60
    func one(_ n: Int, _ w: String) -> String { "\(n) \(w)\(n == 1 ? "" : "s")" }
    return [h > 0 ? one(h, "hour") : nil, m > 0 ? one(m, "minute") : nil, x > 0 || t == 0 ? one(x, "second") : nil].compactMap { $0 }.joined(separator: " ")
  }

  /// Everything from the page checked and capped: unknown values fall back, links only to Gmail or Instantly.
  static func from(_ d: [String: Any]) -> IslandState {
    func str(_ v: Any?, _ n: Int) -> String { String(((v as? String) ?? "").replacingOccurrences(of: "\n", with: " ").prefix(n)) }
    func count(_ v: Any?) -> Int { max(0, min(99, (v as? Int) ?? Int((v as? Double) ?? 0))) }
    func task(_ v: Any?) -> IslandTask? {
      guard let t = v as? [String: Any] else { return nil }
      let id = str(t["id"], 64), title = str(t["title"], 200)
      return id.isEmpty || title.isEmpty ? nil : IslandTask(id: id, title: title, dim: (t["dim"] as? Bool) == true)
    }
    var s = IslandState()
    let m = d["mode"] as? String ?? "notch"
    s.mode = ["notch", "pill", "off"].contains(m) ? m : "notch"
    s.priv = (d["private"] as? Bool) == true
    s.pillLook = PillTones.from(d["pill"])
    s.notchLook = NotchTones.from(d["notch"])
    s.task = task(d["task"])
    s.more = count(d["more"])
    s.tasks = ((d["tasks"] as? [Any]) ?? []).prefix(6).compactMap(task)
    s.mail = count(d["mail"]); s.leads = count(d["leads"])
    s.hide = hideTime(d["hide"])
    s.cards = (d["cards"] as? Bool) != false
    s.fsMove = (d["fsMove"] as? Bool) != false
    s.tickLeft = (d["tickSide"] as? String) != "right"
    s.taskOnly = IslandCloseCore.taskOnly(d["taskOnly"]) && Features.on("island-task-only")   // Master 1.74 (IslandCloseCore.feature, written out for the registry check)
    s.meets = IslandAwayCore.meets(d["meets"])
    s.timers = TimersCore.from(d)   // V1.58 island timers
    s.day = Features.on(DayCore.feature) ? DayIn.from(d["day"]) : nil   // Master 1.70 (web src/daycount.ts dayIsland)
    s.progress = Features.on("island-progress") ? IslandProgressCore.from(d["progress"]) : nil   // Master 1.77 (IslandProgressCore.feature, written out for the registry check)
    if Features.on("low-power"), let l = d["lp"] as? [String: Any] {
      s.lp = ((l["names"] as? [Any]) ?? []).prefix(40).compactMap { $0 as? String }.map { String($0.replacingOccurrences(of: "\n", with: " ").prefix(40)) }
    }
    s.cardsTop = ((d["top"] as? [Any]) ?? []).compactMap { $0 as? String }.filter { NoteDrop.kinds.contains($0) }
    s.fx = IslandFxIn.from(d["fx"])   // Master 1.87
    if let e = d["event"] as? [String: Any] {
      let id = str(e["id"], 64), kind = e["kind"] as? String ?? "", title = str(e["title"], 160)
      if !id.isEmpty, ["mail", "lead", "chat"].contains(kind), !title.isEmpty {
        s.event = IslandEvent(id: id, kind: kind, title: title, sub: str(e["sub"], 200), url: Toast.openable(e["url"] as? String), quiet: (e["quiet"] as? Bool) == true)
      }
    }
    return s
  }
}

/// The live numbers for IslandGeo (IslandPlace.swift holds the math).
extension IslandGeo {
  /// The last screen pick written to the log (main thread).
  private static var lastPick = ""
  static func read() -> (IslandGeo, NSScreen?) {
    // The screen with the camera if there is one (the built in display), else the main one.
    let s = NSScreen.screens.first { $0.safeAreaInsets.top > 0 } ?? NSScreen.main ?? NSScreen.screens.first
    // V1.47: one line when the screen the island sits on changes (macOS 27.2 notes a known issue where an external
    // display's arrangement can change by itself), so an island that ends up on the wrong screen shows in the log.
    let pick = s.map { "\($0.safeAreaInsets.top > 0 ? "the built in screen (notch)" : "a screen with no notch") \(Int($0.frame.width))x\(Int($0.frame.height)) at \(Int($0.frame.minX)),\(Int($0.frame.minY)), \(NSScreen.screens.count) screen\(NSScreen.screens.count == 1 ? "" : "s")" } ?? "no screen"
    if pick != lastPick { lastPick = pick; masterLog("Master island: on \(pick)") }
    guard let s else { return (IslandGeo(), nil) }
    return (IslandGeo.make(frame: s.frame, visible: s.visibleFrame, inset: s.safeAreaInsets.top, left: s.auxiliaryTopLeftArea, right: s.auxiliaryTopRightArea), s)
  }
}

final class IslandModel: ObservableObject {
  @Published var st = IslandState()
  @Published var geo = IslandGeo()
  @Published var hovering = false
  @Published var popping: IslandEvent?
  @Published var fullScreen = false
  @Published var glowing = false            // Do Not Disturb: news lights the island up for a moment, no pop
  @Published var ticked: IslandTask?      // just ticked: "Done", then Undo for 5 s
  @Published var tickedAt = Date.distantPast
  @Published var gripHover = false          // the pointer is on the grab line: a stronger grey
  @Published var gripTip = false            // and after a moment, "Click hides it, drag moves it"
  @Published var away = false               // hidden by the grab line: faded and slid up (the window is then ordered out)
  @Published var free = false               // moved off the top centre (G Squad): always the pill, anywhere on screen
  @Published var growUp = false             // free in the lower half of the screen: it opens upwards
  /// Moved (V1.58): where the resting pill's centre sits in the panel (top left origin). The panel stays on the screen
  /// and the pill moves inside it, so the pill reaches the screen's edges, corners and top strip (IslandPlace.layout).
  @Published var movedLayout: IslandPlace.Layout?
  @Published var editing = false            // the Tab list is in Edit mode: shown even with nothing to show, to be moved
  /// 2.00: drawn in the new Mac design (MacLookIsland.swift), from this Mac's kept choice; false is 1.94's island.
  @Published var newLook = MacDesign.shared.on
  /// Master 1.87: the effect inside the island moves (Island.fxRefresh): picked, on screen, no Low Power Mode, no Reduce motion.
  @Published var fxRun = false
  /// Self test: draw the effect as it is at this moment (seconds), without a timeline.
  var fxAt: Double?
  @Published var dragging = false           // being dragged by its grab line: it stays shut
  /// V1.55: a card just dropped out of the island (1) or went back into it (a smaller gulp): the island swells for a
  /// moment and springs back. Drawn only (a scale of the shape), so the shape the Tab list and the cards hear of never moves.
  @Published var swell: CGFloat = 0
  /// Master 1.67 Hatch (Island.hatchExit, hatchBorn): the real island pinched into a dot or growing out of the blob, and its row
  /// faded out while it does. 1 and 1 at every other time.
  @Published var hatchSX: CGFloat = 1
  @Published var hatchSY: CGFloat = 1
  @Published var hatchRow: Double = 1
  /// The glide to or from the black band over a full screen app: the shape leans into the move for a moment (signed,
  /// below 0 it travels left; IslandPlace.glide), then springs back as it settles. Drawn only, like swell.
  @Published var travel: CGFloat = 0
  /// V1.58 island timers (IslandTimers.swift): what they show, what the page sent, and a meeting opened from its bubble.
  @Published var tshow = TShow.idle
  @Published var tin = TimersIn()
  @Published var meetOpen: TMeet?
  @Published var lpOpen = false             // Master 1.65: the leaf was clicked: what is asleep, and Wake everything
  @Published var buzzOut = false            // Master 1.77: its copy is out for a check-in (IslandProgress.swift), so the real one hides
  @Published var orbDocked = false          // the orb has a visible slot in the island
  @Published var orbList = false            // the Dynamic Orb's chats row was clicked: the open island is the list of chats (OrbitIsland.swift)
  var lowPowerWake: () -> Void = {}
  var timerOn: Bool { !tshow.middle.isTask || meetOpen != nil }
  var bigTimer: Bool { tshow.middle.isStand || meetOpen != nil }
  /// V1.59 (the developer: "the island grows like Face ID on an iPhone"): a stand-up opens the island into a rounder, taller
  /// shape with the little man big in its middle (IslandTimerLayout.face).
  var faceID: Bool { tshow.middle.isStand && meetOpen == nil }
  /// The open shape's corner radius: rounder for the stand-up.
  var openRadius: CGFloat { faceID ? IslandTimerLayout.faceRadius : 24 }
  /// The cards hang from the island at rest: its hover view opens over them for a moment and is never measured.
  fileprivate var restOnly = false
  /// A full screen app on a screen with a notch (V1.40): the island sits in the black bar left of the notch, one
  /// line, covering nothing of the app; while the menu bar is down over that bar it drops just below it, open.
  @Published var fs: FullScreenPlace = .off
  var inBar: Bool { fs == .bar }
  /// The bar's island: as wide as fits left of the notch, never wider than the pill.
  var barW: CGFloat { IslandPlace.barW(geo) }
  var hide: () -> Void = {}
  var tick: (IslandTask) -> Void = { _ in }
  var untick: () -> Void = {}
  var open: (String?) -> Void = { _ in }
  /// Master 1.61: a click on the envelope or the reply arrow (IslandMailOpen.swift).
  var openMail: (String) -> Void = { _ in }
  /// A click on the private mode label: private mode off, the real task back (the page saves it, src/island.ts).
  var privateOff: () -> Void = {}
  /// Private mode hides the task's name (the page sends "Hidden (private mode)"): the island says so plainly instead,
  /// with a mask, and a click shows the task again. The hiding itself is the page's and unchanged.
  var privateShown: Bool { st.priv && st.task != nil && ticked == nil }

  static let panelW = IslandPlace.panelW, panelH = IslandPlace.panelH
  /// Moved: the gap between the pill and the panel's edge, and the least gap to the screen's edge.
  static let freeGap = IslandPlace.freeGap, screenGap = IslandPlace.screenGap
  /// The Slim look's wings either side of the notch: one tick ring or one count each, nothing wider.
  static let slimWing: CGFloat = 34
  /// How long the pointer rests on the notch looks before they open.
  static let hoverIntent: TimeInterval = 0.2
  /// How far the black camera notch fades into a Background around the notch, below it and beside it (the
  /// editor's preview, NOTCH_BLEND). The words never come this close to the notch.
  static let notchBlend: CGFloat = 6
  /// No notch on this screen (the M1, an external display): "around the notch" shows as the pill, in the pill's look.
  var pill: Bool { st.mode == "pill" || !geo.notch || free || (editing && !hasNews) || fs != .off }
  var notchStyle: String { timerOn ? "drop" : st.notchLook.style }   // V1.58: a timer needs the body below the notch
  /// Up to 4 rows; 3 in private mode, where the private mode line takes the fourth's room (the names read the same).
  var rows: [IslandTask] { st.tasks.isEmpty ? (st.task.map { [$0] } ?? []) : Array(st.tasks.prefix(st.priv ? 3 : 4)) }
  /// Something of its own to show (a task, counts, news); Edit mode shows it anyway, with a hint, so it can be moved.
  var hasNews: Bool { st.task != nil || st.mail > 0 || st.leads > 0 || popping != nil || ticked != nil || glowing || tshow.active || meetOpen != nil || st.lp != nil }
  var hasContent: Bool { hasNews || editing }
  var expanded: Bool { !dragging && fs != .bar && (popping != nil || bigTimer || (lpOpen && st.lp != nil && !restOnly) || (orbList && !restOnly) || (hovering && !restOnly && hasNews && !timerOn) || (fs == .dropped && hasNews)) }
  var undoable: Bool { ticked != nil && Date().timeIntervalSince(tickedAt) < 5 }
  /// Master 1.66 (the developer: the meeting must not disappear when the island opens on hover): the meeting the bubble shows, kept as a
  /// row at the foot of the open island (the bubble steps aside while it is open), which grows by meetRowH for it.
  var hoverMeet: (mode: String, mt: TMeet)? { if meetOpen == nil, case .meet(let mode, let mt) = tshow.right { return (mode, mt) }; return nil }
  static let meetRowH: CGFloat = 38
  /// Master 1.90: 68 while Record Audio and Record Video show on a second line (ScreenRecMeeting.swift), else today's 38.
  static func meetRowH(record: Bool) -> CGFloat { SRMeetingLayout.rowH(record: record) }
  /// Dim over a full screen app, unless something just arrived or the pointer is on it.
  var opacity: Double { fullScreen && fs == .off && popping == nil && !hovering && !glowing ? 0.35 : 1 }

  /// The grab line: its size, and the click target round it (a little larger, inside the island's top edge, where no
  /// other control sits: the ticks and counts are at the sides and the words start lower down).
  static let gripW: CGFloat = 32, gripHoverW: CGFloat = 38, gripH: CGFloat = 2.5, gripHitW: CGFloat = 56, gripHitH: CGFloat = 11
  /// The line's centre in the panel (top left origin): the top centre of the pill, or on the body just below the camera
  /// notch. Slim and Halo have no body below the notch until they open, so their line shows once they do.
  func gripCenter() -> CGPoint? {
    guard hasContent, fs == .off else { return nil }   // over a full screen app it neither hides nor moves
    if pill { let r = shapeRect(); return CGPoint(x: r.midX, y: r.minY + (st.pillLook.compact ? 4.25 : 4.75)) }
    guard expanded || notchStyle == "drop" else { return nil }
    return CGPoint(x: IslandModel.panelW / 2, y: geo.notchH + 5)
  }
  func gripHit() -> CGRect? {
    guard let c = gripCenter() else { return nil }
    return CGRect(x: c.x - IslandModel.gripHitW / 2, y: pill ? shapeRect().minY : geo.notchH, width: IslandModel.gripHitW, height: IslandModel.gripHitH)
  }

  // ---------- Master 1.74: only the task when closed (IslandCloseCore.swift) ----------
  /// Something in the task's place: a task, "Done" after a tick, or the private mode label.
  var hasTask: Bool { st.task != nil || ticked != nil }
  var closedShows: IslandCloseCore.Closed { IslandCloseCore.closed(taskOnly: st.taskOnly, hasTask: hasTask) }
  var trimmed: Bool { IslandCloseCore.trimmed(taskOnly: st.taskOnly, hasTask: hasTask) }
  /// A timer counting next to the task (WorkClock, DayClocks).
  var clocksAny: Bool {
    let work = tin.pomo.map { $0.phase == "work" && $0.clock && !$0.wait } ?? false
    let day = st.day.map { $0.p1 != nil || $0.end != nil } ?? false   // nil when the day countdown is off (IslandState.from)
    return IslandCloseCore.clocks(work: work, day: day, ticked: ticked != nil, priv: privateShown)
  }
  /// The open island's line for the timers and the leaf the closed island no longer shows.
  var openLine: Bool { IslandCloseCore.openLine(trimmed: trimmed, clocks: clocksAny, leaf: st.lp != nil) }

  var pillW: CGFloat { st.pillLook.compact ? 270 : 330 }
  var pillH: CGFloat { st.pillLook.compact ? 28 : 34 }
  var pillOpenW: CGFloat { st.pillLook.compact ? 380 : IslandPlace.openPillW }

  /// Around the notch, in two parts: the neck (the notch itself, plus the Slim look's wings) inside the menu
  /// bar, and the body below the menu bar. Only the Slim wings ever sit in the menu bar beside the notch, so
  /// the menus and the status icons stay visible and clickable (the old wide wings covered 128 points of
  /// them on each side: the developer, 4 Nov 2026, "looks awful and does not work").
  func notchParts() -> NotchParts {
    let n = geo.notchW, h = geo.notchH
    let slim = notchStyle == "slim"
    let neck = slim ? n + IslandModel.slimWing * 2 : n
    if expanded { return NotchParts(neckW: neck, neckH: h, bodyW: max(faceID ? IslandTimerLayout.faceW : 400, neck), bodyH: expandedH(), ear: slim ? 7 : 0, radius: openRadius) }
    switch notchStyle {
    case "slim": return NotchParts(neckW: neck, neckH: h, bodyW: neck, bodyH: 0, ear: 7, radius: 11)
    case "halo": return NotchParts(neckW: n, neckH: h, bodyW: n, bodyH: 0, ear: 0, radius: 10)
    default: return NotchParts(neckW: n, neckH: h, bodyW: max(n + 92, 300), bodyH: 30, ear: 0, radius: 15)
    }
  }

  /// The shape's rectangle inside the panel (top left origin, as SwiftUI draws it).
  func shapeRect() -> CGRect {
    let W = IslandModel.panelW
    var w: CGFloat, h: CGFloat, top: CGFloat
    if fs == .bar {
      // Inside the black bar: its height less a small margin, centred in it.
      h = max(16, geo.notchH - 8)
      return CGRect(x: (W - barW) / 2, y: (geo.notchH - h) / 2, width: barW, height: h)
    }
    if pill {
      w = expanded ? (faceID ? IslandTimerLayout.faceW : pillOpenW) : pillW
      h = expanded ? expandedH() : pillH
      if free, fs == .off, let layout = movedLayout {
        let rect = IslandPlace.movedShape(anchor: layout.anchor, w: w, h: h, pillW: pillW, pillH: pillH, up: growUp)
        return expanded ? IslandPlace.avoidNotch(rect, in: layout, on: geo) : rect
      }
      // Moved: the pill sits at the panel's top edge, or (lower half) its bottom edge, so it opens away from the screen's edge.
      top = !free || fs != .off ? (geo.notch ? geo.notchH : geo.menuH) + 6 : growUp ? IslandModel.panelH - IslandModel.freeGap - h : IslandModel.freeGap
    } else {
      let p = notchParts()
      top = 0
      w = min(max(p.neckW + p.ear * 2, p.bodyW), W - 8)
      h = p.neckH + p.bodyH
    }
    return CGRect(x: (W - w) / 2, y: top, width: w, height: h)
  }
  func orbitPlacement(in shape: CGRect) -> OrbitIslandCore.BubblePlace? {
    let row: CGRect
    let padding: CGFloat
    if pill {
      row = CGRect(x: shape.minX, y: shape.minY + (expanded ? 6 : 0), width: shape.width, height: min(pillH, shape.height))
      padding = expanded ? 16 : st.pillLook.compact ? (trimmed ? 12 : 10) : (trimmed ? 16 : 12)
    } else {
      let parts = notchParts()
      row = CGRect(x: shape.midX - parts.bodyW / 2, y: shape.minY + parts.neckH + (expanded ? 6 : 0), width: parts.bodyW, height: min(30, parts.bodyH))
      padding = expanded ? 16 : trimmed ? 14 : 12
    }
    return OrbitIslandCore.bubble(in: row, padding: padding)
  }
  /// The shape without the hover view (V1.55: where the cards hang from). Main thread, like everything here.
  func restRect() -> CGRect {
    restOnly = true
    defer { restOnly = false }
    return shapeRect()
  }
  func expandedH() -> CGFloat {
    if popping != nil { return 78 }
    if faceID { return pill ? IslandTimerLayout.faceH : IslandTimerLayout.faceBody }   // V1.59: the stand-up's Face ID look
    if bigTimer { return IslandTimerLayout.bigBody(record: meetOpen.map { ScreenRecIsland.shared.meetingButtonsShown($0) } ?? false) }   // V1.58: a meeting opened from its bubble (Master 1.90: taller with the record buttons)
    if lpOpen, st.lp != nil { return 18 + 28 + 36 + 34 }   // Master 1.65: the leaf's card (title, two lines, the button)
    if orbList { return OrbitIslandHub.shared.listHeight }   // the Dynamic Orb's chats, as a list
    // Master 1.88 islandfit: what the list shows, up to the room on this screen (IslandFitCore.swift). Until 1.87 this added
    // every row with no cap, and the fixed window cut the island straight across (the developer's meeting row, 11 Dec 2026).
    return listFit().height
  }

  // ---------- Master 1.88 islandfit: the open list sized to what it shows, up to the room (IslandFitCore.swift) ----------
  /// The counts row is its natural height (a point or so under badgeH, so it is never cut); the rest are fixed frames.
  static let badgeH: CGFloat = 26, rowH: CGFloat = 34, privH: CGFloat = 34, undoH: CGFloat = 26
  /// The open list's rows top to bottom, each one's own height, exactly as tasksExpanded draws them.
  func listRows() -> [CGFloat] {
    if newLook { return newRows.map(\.h) }
    var r: [CGFloat] = []
    if st.mail > 0 || st.leads > 0 { r.append(IslandModel.badgeH) }
    if openLine { r.append(IslandCloseCore.lineH) }                                    // Master 1.74: the timers and the leaf
    if st.priv && !rows.isEmpty { r.append(IslandModel.privH) }                         // the private mode line on top
    if rows.isEmpty && ticked == nil { r.append(IslandModel.rowH) }                     // "Nothing marked as working"
    r += rows.map { _ in IslandModel.rowH }
    if let hm = hoverMeet { r.append(IslandModel.meetRowH(record: ScreenRecIsland.shared.meetingButtonsShown(hm.mt))) }   // Master 1.66: the meeting stays in the open island
    if undoable && ticked != nil { r.append(IslandModel.undoH) }
    if IslandTimerDock.shared.hoverRow(self) { r.append(IslandTimerDock.hoverRowH - 8) }  // Master 1.80 (IslandTimerDock.swift)
    if OrbitIslandHub.shared.rowExtra > 0 { r.append(OrbitIslandHub.shared.rowExtra) }   // the Dynamic Orb's chats row
    return r
  }
  /// The room for the open list: from the island's fixed edge to the window's edge and the screen's safe edge (below the
  /// menu bar or notch, above the Dock). Around the notch the list starts below the notch. No screen known: the window only.
  func listRoom() -> CGFloat {
    let g = geo, H = IslandModel.panelH
    var edge: CGFloat = g.notchH, up = false, panelTop: CGFloat? = g.frame.maxY
    if pill {
      if free, fs == .off {
        up = growUp
        if let l = movedLayout { panelTop = l.frame.maxY; edge = up ? l.anchor.y + pillH / 2 : l.anchor.y - pillH / 2 }
        else { panelTop = nil; edge = up ? H - IslandModel.freeGap : IslandModel.freeGap }
      } else {
        edge = (g.notch ? g.notchH : g.menuH) + 6
      }
    }
    let band = IslandFitCore.safeBand(frameMaxY: g.frame.maxY, top: g.notch ? g.notchH : g.menuH, visibleMinY: g.visibleMinY)
    let known = g.frame.height > 0 && panelTop != nil
    return IslandFitCore.room(edge: edge, up: up, panelH: H, panelTop: panelTop ?? 0,
                              safeTop: known ? band.top : .infinity, safeBottom: known ? band.bottom : -.infinity)
  }
  func listFit() -> IslandFitCore.Fit { IslandFitCore.fit(listRows(), room: listRoom()) }
}

struct NotchParts: Equatable { var neckW: CGFloat; var neckH: CGFloat; var bodyW: CGFloat; var bodyH: CGFloat; var ear: CGFloat; var radius: CGFloat }

/// A rectangle with its own top and bottom corner radii (the pill: round all round).
struct IslandShape: Shape {
  var top: CGFloat
  var bottom: CGFloat
  var animatableData: AnimatablePair<CGFloat, CGFloat> {
    get { AnimatablePair(top, bottom) }
    set { top = newValue.first; bottom = newValue.second }
  }
  func path(in r: CGRect) -> Path {
    let t = min(top, r.height / 2, r.width / 2), b = min(bottom, r.height / 2, r.width / 2)
    var p = Path()
    p.move(to: CGPoint(x: r.minX + t, y: r.minY))
    p.addLine(to: CGPoint(x: r.maxX - t, y: r.minY))
    p.addArc(tangent1End: CGPoint(x: r.maxX, y: r.minY), tangent2End: CGPoint(x: r.maxX, y: r.minY + t), radius: t)
    p.addLine(to: CGPoint(x: r.maxX, y: r.maxY - b))
    p.addArc(tangent1End: CGPoint(x: r.maxX, y: r.maxY), tangent2End: CGPoint(x: r.maxX - b, y: r.maxY), radius: b)
    p.addLine(to: CGPoint(x: r.minX + b, y: r.maxY))
    p.addArc(tangent1End: CGPoint(x: r.minX, y: r.maxY), tangent2End: CGPoint(x: r.minX, y: r.maxY - b), radius: b)
    p.addLine(to: CGPoint(x: r.minX, y: r.minY + t))
    p.addArc(tangent1End: CGPoint(x: r.minX, y: r.minY), tangent2End: CGPoint(x: r.minX + t, y: r.minY), radius: t)
    p.closeSubpath()
    return p
  }
}

/// Around the notch: the neck comes straight down out of the notch (small rounded ears where Slim's wings
/// meet the top of the screen), then, when the body is wider, curves out into it below the menu bar like a
/// drop of ink. Every part animates, so the collapsed looks morph into the open island and back.
struct NotchShape: Shape {
  var parts: NotchParts
  var animatableData: AnimatablePair<AnimatablePair<CGFloat, CGFloat>, AnimatablePair<AnimatablePair<CGFloat, CGFloat>, AnimatablePair<CGFloat, CGFloat>>> {
    get { AnimatablePair(AnimatablePair(parts.neckW, parts.neckH), AnimatablePair(AnimatablePair(parts.bodyW, parts.bodyH), AnimatablePair(parts.ear, parts.radius))) }
    set { parts = NotchParts(neckW: newValue.first.first, neckH: newValue.first.second, bodyW: newValue.second.first.first, bodyH: newValue.second.first.second, ear: newValue.second.second.first, radius: newValue.second.second.second) }
  }
  func path(in r: CGRect) -> Path {
    let cx = r.midX, y0 = r.minY
    let nw = min(parts.neckW, r.width), bw = min(parts.bodyW, r.width)
    let nl = cx - nw / 2, nr = cx + nw / 2, bl = cx - bw / 2, br = cx + bw / 2
    let yb = y0 + parts.neckH, ye = yb + max(0, parts.bodyH)
    let e = max(0, min(parts.ear, parts.neckH / 2, (r.width - nw) / 2))
    let side = (bw - nw) / 2
    var p = Path()
    p.move(to: CGPoint(x: nl - e, y: y0))
    if e > 0.5 { p.addArc(tangent1End: CGPoint(x: nl, y: y0), tangent2End: CGPoint(x: nl, y: y0 + e), radius: e) } else { p.addLine(to: CGPoint(x: nl, y: y0)) }
    if parts.bodyH > 0.5 && side > 0.5 {
      let f = min(10, side / 2, parts.neckH / 2)               // the curve out of the notch
      let sh = max(0, min(10, side - f, parts.bodyH / 2))      // the body's shoulder
      let b = max(0, min(parts.radius, parts.bodyH / 2, bw / 2))
      p.addLine(to: CGPoint(x: nl, y: yb - f))
      if f > 0.3 { p.addArc(tangent1End: CGPoint(x: nl, y: yb), tangent2End: CGPoint(x: nl - f, y: yb), radius: f) }
      p.addLine(to: CGPoint(x: bl + sh, y: yb))
      if sh > 0.3 { p.addArc(tangent1End: CGPoint(x: bl, y: yb), tangent2End: CGPoint(x: bl, y: yb + sh), radius: sh) }
      p.addLine(to: CGPoint(x: bl, y: ye - b))
      p.addArc(tangent1End: CGPoint(x: bl, y: ye), tangent2End: CGPoint(x: bl + b, y: ye), radius: b)
      p.addLine(to: CGPoint(x: br - b, y: ye))
      p.addArc(tangent1End: CGPoint(x: br, y: ye), tangent2End: CGPoint(x: br, y: ye - b), radius: b)
      p.addLine(to: CGPoint(x: br, y: yb + sh))
      if sh > 0.3 { p.addArc(tangent1End: CGPoint(x: br, y: yb), tangent2End: CGPoint(x: br - sh, y: yb), radius: sh) }
      p.addLine(to: CGPoint(x: nr + f, y: yb))
      if f > 0.3 { p.addArc(tangent1End: CGPoint(x: nr, y: yb), tangent2End: CGPoint(x: nr, y: yb - f), radius: f) }
    } else {
      let bottom = max(ye, yb)
      let b = max(0, min(parts.radius, (bottom - y0 - e) / 2, nw / 2))
      p.addLine(to: CGPoint(x: nl, y: bottom - b))
      p.addArc(tangent1End: CGPoint(x: nl, y: bottom), tangent2End: CGPoint(x: nl + b, y: bottom), radius: b)
      p.addLine(to: CGPoint(x: nr - b, y: bottom))
      p.addArc(tangent1End: CGPoint(x: nr, y: bottom), tangent2End: CGPoint(x: nr, y: bottom - b), radius: b)
    }
    p.addLine(to: CGPoint(x: nr, y: y0 + e))
    if e > 0.5 { p.addArc(tangent1End: CGPoint(x: nr, y: y0), tangent2End: CGPoint(x: nr + e, y: y0), radius: e) } else { p.addLine(to: CGPoint(x: nr, y: y0)) }
    p.closeSubpath()
    return p
  }
}


/// The camera notch in black over a Background, fading to clear over `f` points below it (its bottom corners
/// rounded like the real notch's, so the colour wraps them) and either side of it (only Slim's wings reach beside
/// it). Plain gradients, so every picture of it (the self test's too) shows it.
struct NotchBlack: View {
  var w: CGFloat, h: CGFloat, f: CGFloat
  static let corner: CGFloat = 12
  var body: some View {
    ZStack(alignment: .top) {
      HStack(spacing: 0) {
        LinearGradient(colors: [.black.opacity(0), .black], startPoint: .leading, endPoint: .trailing).frame(width: f)
        Color.clear.frame(width: w)
        LinearGradient(colors: [.black, .black.opacity(0)], startPoint: .leading, endPoint: .trailing).frame(width: f)
      }
      .frame(height: max(0, h - NotchBlack.corner))
      IslandShape(top: 0, bottom: NotchBlack.corner)
        .fill(LinearGradient(stops: [.init(color: .black, location: h / (h + f)), .init(color: .black.opacity(0), location: 1)], startPoint: .top, endPoint: .bottom))
        .frame(width: w, height: h + f)
    }
  }
}

struct IslandView: View {
  @ObservedObject var m: IslandModel
  @ObservedObject var rec = ScreenRecIsland.shared.part   // Master 1.90: the recording orb (ScreenRecIsland.swift SROrbSlot)

  // The colours of the look in use (every one worked out by the page so the words read at WCAG AA).
  var pt: PillTones { m.newLook ? MacLook.pill(m.st.pillLook) : m.st.pillLook }
  var nt: NotchTones { m.newLook ? MacLook.notch(m.st.notchLook) : m.st.notchLook }
  /// The pill's tones, or the notch's (also in the black bar over a full screen app).
  var usePill: Bool { m.pill && !m.inBar }
  var fg: Color { m.inBar ? .white : usePill ? pt.fg : nt.fg }
  var dimC: Color { m.inBar ? Color.white.opacity(0.6) : usePill ? pt.dim : nt.dim }
  var accent: Color { m.inBar ? (m.newLook ? MacLook.red : .white) : usePill ? pt.accent : nt.accent }
  private var mailC: Color { usePill ? pt.mail : nt.mail }
  var leadC: Color { usePill ? pt.lead : nt.lead }
  private var doneC: Color { usePill ? pt.done : nt.done }
  private var chatC: Color { usePill ? pt.chat : nt.chat }
  /// Only the pill's own colour carries the soft shadow of the open island and the Do Not Disturb edge.
  private var edgeC: Color { m.pill && (pt.style == "solid" || pt.style == "gradient" || pt.style == "glass") ? pt.fg : .white }

  var body: some View {
    let r = m.shapeRect()
    let orb = m.orbDocked && !Protected.front ? m.orbitPlacement(in: r) : nil
    let recP = rec.face != nil ? m.recOrbPlace(in: r, textW: rec.textW) : nil   // Master 1.90: the recording orb, the row's trailing end
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    ZStack(alignment: .topLeading) {
      Color.clear
      ZStack(alignment: .topLeading) {
        Group {
          if m.inBar {
            ZStack {
              Capsule().fill(Color.black)
              Capsule().stroke(Color.white.opacity(m.glowing || m.popping != nil ? 0.6 : 0.12), lineWidth: 1)
                .shadow(color: .white.opacity(m.glowing || m.popping != nil ? 0.5 : 0), radius: 6)
              barRow(r).frame(width: r.width, height: r.height).clipShape(Capsule()).opacity(m.hatchRow)
            }
          } else if m.pill {
            let shape = IslandShape(top: m.expanded ? m.openRadius : r.height / 2, bottom: m.expanded ? m.openRadius : r.height / 2)
            ZStack(alignment: .top) {
              pillBack(shape)
              IslandFxLayer(fx: m.st.fx, run: m.fxRun, ink: fg, at: m.fxAt).frame(width: r.width, height: r.height).clipShape(shape)   // Master 1.87
              shape.stroke(edgeC.opacity(m.glowing ? 0.75 : 0), lineWidth: 1.4)
                .shadow(color: edgeC.opacity(m.glowing ? 0.65 : 0), radius: 9)
              content(r).padding(.leading, orb?.leadingSpace ?? 0).padding(.trailing, recP?.trailingSpace ?? 0).frame(width: r.width, height: r.height, alignment: .top)
                .overlay(alignment: .bottom) { IslandClockEdge(m: m, color: accent) }   // Master 1.80 the Island bar timer design
                .overlay(alignment: .topLeading) { dockedOrb(orb, in: r) }
                .overlay(alignment: .topLeading) { SROrbSlot.at(recP, in: r, m: rec, ink: fg) }   // Master 1.90: the recording orb
                .clipShape(shape).opacity(m.hatchRow)
            }
          } else {
            let shape = NotchShape(parts: m.notchParts())
            ZStack(alignment: .top) {
              notchBack(shape)
              IslandFxLayer(fx: m.st.fx, run: m.fxRun, ink: fg, at: m.fxAt).frame(width: r.width, height: r.height).clipShape(shape)   // Master 1.87
              shape.stroke(Color.white.opacity(m.glowing ? 0.75 : 0), lineWidth: 1.4)
                .shadow(color: .white.opacity(m.glowing ? 0.65 : 0), radius: 9)
              content(r).padding(.leading, orb?.leadingSpace ?? 0).padding(.trailing, recP?.trailingSpace ?? 0).frame(width: r.width, height: r.height, alignment: .top)
                .overlay(alignment: .bottom) { IslandClockEdge(m: m, color: accent) }   // Master 1.80 the Island bar timer design
                .overlay(alignment: .topLeading) { dockedOrb(orb, in: r) }
                .overlay(alignment: .topLeading) { SROrbSlot.at(recP, in: r, m: rec, ink: fg) }   // Master 1.90: the recording orb
                .clipShape(shape).opacity(m.hatchRow)
            }
          }
        }
        .frame(width: r.width, height: r.height)
        // Master 1.67 Hatch: pinched into a dot as the update starts, grown out of the blob at the end (Island.hatchExit, hatchBorn).
        .scaleEffect(x: m.hatchSX, y: m.hatchSY, anchor: .center)
        // V1.55: a card drops out of the island (or goes back in): it swells down and a little wider, then springs back.
        .scaleEffect(x: 1 + m.swell * 0.055, y: 1 + m.swell * min(0.24, 9 / max(r.height, 1)), anchor: .top)
        // The Dynamic Orb near, going in or coming out: it opens up, squashes, squeezes (OrbitIsland.swift). Scale 1 and nothing drawn at rest.
        .modifier(OrbitIslandFx(look: OrbitIslandHub.shared.look, outline: m.orbitOutline))
        // The glide to or from the black band: wider along the way, pulled from the side it leaves.
        .scaleEffect(x: IslandPlace.leanScale(m.travel).x, y: IslandPlace.leanScale(m.travel).y, anchor: m.travel < 0 ? .trailing : .leading)
        .offset(x: r.minX, y: r.minY)
        .opacity(m.hasContent ? 1 : 0)
        .opacity(m.buzzOut ? 0 : 1)   // Master 1.77: the check-in's copy of the island is out (IslandProgress.swift)
        gripLayer
        // The bubble beside the island (a stand-up in 15 seconds, the next meeting) has its own window since V1.59, sized
        // to its words (IslandBubble.swift BubbleWindow), so it is never cut by this window's edge.
      }
      .frame(width: IslandModel.panelW, height: IslandModel.panelH, alignment: .topLeading)
      // Hidden by the grab line: up into the notch (or the menu bar) and gone, and back down the same way.
      .opacity(m.away ? 0 : 1)
      .offset(y: m.away && !calm ? -10 : 0)
      .scaleEffect(m.away && !calm ? 0.97 : 1, anchor: .top)
    }
    .frame(width: IslandModel.panelW, height: IslandModel.panelH, alignment: .topLeading)
    .environment(\.colorScheme, .dark)
  }

  @ViewBuilder private func dockedOrb(_ place: OrbitIslandCore.BubblePlace?, in shape: CGRect) -> some View {
    if let place {
      OrbitBubbleHost(m: OrbitIslandHub.shared.bubble, diameter: place.d)
        .frame(width: place.d, height: place.d)
        .offset(x: place.rect.minX - shape.minX, y: place.rect.minY - shape.minY)
        .allowsHitTesting(false)
    }
  }

  /// The grab line (V1.36) at the top centre, and its click target, above everything else in the island so a click
  /// there always hides it (for the time set in Settings, 1 minute by default). A stronger grey while the pointer is on
  /// it, then a small tip beside it.
  @ViewBuilder var gripLayer: some View {
    if let c = m.gripCenter(), let hit = m.gripHit() {
      let g = m.pill ? (pt.grip, pt.gripHi) : (nt.grip, nt.gripHi)
      let w = m.gripHover ? IslandModel.gripHoverW : IslandModel.gripW
      Button(action: { m.hide() }) {
        ZStack(alignment: .topLeading) {
          Color.clear
          Capsule().fill(IslandGrip.color(m.gripHover ? g.1 : g.0))
            .frame(width: w, height: IslandModel.gripH)
            .offset(x: (hit.width - w) / 2, y: c.y - hit.minY - IslandModel.gripH / 2)
        }
        .frame(width: hit.width, height: hit.height)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Hide for \(IslandState.hideText(m.st.hide)), or drag to move the island")
      .offset(x: hit.minX, y: hit.minY)
      .opacity(m.opacity)
      .transition(.opacity)
      if m.gripTip {
        // Beside the line, never up under the camera notch. Moved into the right edge (V1.58) there is no room on the
        // right, so it sits on the line's left instead, its right end by the line.
        let tipW: CGFloat = 170, left = c.x + IslandModel.gripHoverW / 2 + 5 + tipW > IslandModel.panelW
        Text(m.editing ? "Drag to move" : "Click hides it, drag moves it")
          .font(.system(size: 10, weight: .medium)).foregroundColor(Color(white: 0.93)).fixedSize()
          .padding(.horizontal, 7).padding(.vertical, 3)
          .background(Capsule().fill(Color(white: 0.13).opacity(0.94)))
          .overlay(Capsule().stroke(Color.white.opacity(0.16), lineWidth: 0.5))
          .shadow(color: .black.opacity(0.3), radius: 4, y: 1)
          .frame(width: tipW, alignment: left ? .trailing : .leading)
          .offset(x: left ? c.x - IslandModel.gripHoverW / 2 - 5 - tipW : c.x + IslandModel.gripHoverW / 2 + 5, y: max(c.y - 9, (m.geo.notch ? m.geo.notchH : 0) + 1))
          .allowsHitTesting(false)
          .transition(.opacity)
      }
    }
  }

  /// The pill's fill in its look. Classic is the plain black it always was.
  @ViewBuilder func pillBack(_ shape: IslandShape) -> some View {
    let o = m.opacity
    let shadow = Color.black.opacity(m.expanded ? 0.45 : 0)
    switch pt.style {
    case "glass":
      ZStack {
        shape.fill(.ultraThinMaterial)
        shape.fill(pt.bg.opacity(pt.glass))
        shape.fill(LinearGradient(colors: [.white.opacity(0.16), .white.opacity(0)], startPoint: .top, endPoint: .center))
        shape.stroke(Color.white.opacity(0.24), lineWidth: 0.8)
      }
      .opacity(o).shadow(color: shadow, radius: 18, y: 8)
    case "gradient":
      shape.fill(LinearGradient(colors: [pt.bg, pt.bg2], startPoint: .leading, endPoint: .trailing))
        .opacity(o).shadow(color: shadow, radius: 18, y: 8)
    case "outline":
      ZStack { shape.fill(pt.bg); shape.stroke(pt.edge ?? .white, lineWidth: 1.5) }
        .opacity(o).shadow(color: shadow, radius: 18, y: 8)
    case "glow":
      ZStack {
        shape.fill(pt.bg).shadow(color: (pt.edge ?? .white).opacity(0.85), radius: m.expanded ? 14 : 9)
        shape.stroke((pt.edge ?? .white).opacity(0.65), lineWidth: 1)
      }
      .opacity(o)
    case "solid":
      shape.fill(pt.bg).opacity(o).shadow(color: shadow, radius: 18, y: 8)
    default:
      // Classic: black, or the Background picked for it (the page sends black when none is).
      shape.fill(pt.bg.opacity(o)).shadow(color: shadow, radius: 18, y: 8)
    }
  }

  /// Around the notch is black like the notch, or filled with the Background picked for it: then the camera
  /// notch stays black and fades into the colour over a few points below it and beside it (NotchBlack), so the
  /// shape still flows out of it (the words start further down, so they only ever sit on the fill). Halo: a soft
  /// glow round the notch in the accent colour, brighter while a task is in progress. Drop and Slim with an
  /// accent: a fine rim.
  @ViewBuilder func notchBack(_ shape: NotchShape) -> some View {
    let o = m.opacity
    ZStack {
      if let fill = nt.fill {
        let r = m.shapeRect()
        shape.fill(fill.opacity(o)).shadow(color: .black.opacity(m.expanded ? 0.45 : 0), radius: 18, y: 8)
        ZStack(alignment: .top) {
          Color.clear
          NotchBlack(w: m.geo.notchW, h: m.geo.notchH, f: IslandModel.notchBlend)
        }
        .frame(width: r.width, height: r.height)
        .clipShape(shape)
        .opacity(o)
        .allowsHitTesting(false)
      } else {
        shape.fill(Color.black.opacity(o)).shadow(color: .black.opacity(m.expanded ? 0.45 : 0), radius: 18, y: 8)
      }
      if nt.style == "halo" {
        let lit: Double = m.expanded ? 0 : (m.st.task?.dim == false ? 0.95 : 0.45)
        shape.stroke(nt.glow.opacity(lit * o), lineWidth: 1.6)
          .shadow(color: nt.glow.opacity(lit * o), radius: 7)
          .shadow(color: nt.glow.opacity(lit * o * 0.6), radius: 14)
      } else if nt.tinted {
        shape.stroke(nt.accent.opacity(0.55 * o), lineWidth: 1.1)
      }
    }
  }

  @ViewBuilder func content(_ r: CGRect) -> some View {
    if let e = m.popping { eventView(e).transition(.opacity) }
    else if m.timerOn { TimerMiddle(m: m, fg: fg, dim: dimC, accent: accent, start: { Island.shared.onAction?("pomoBegin", "") }, open: { IslandTimers.shared.openLink($0) }) }   // V1.58
    else if m.expanded { expandedView.transition(.opacity) }
    else if m.editing && !m.hasNews { editRow.transition(.opacity) }
    else if m.newLook && (m.pill || nt.style == "drop") { newClosedRow.transition(.opacity) }   // 2.00 (MacLookIsland.swift)
    else if m.pill { pillRow.transition(.opacity) }
    else if nt.style == "slim" { slimRow.transition(.opacity) }
    else if nt.style == "halo" { Color.clear }
    else { dropRow.transition(.opacity) }
  }

  // ---------- collapsed ----------
  /// In the black bar beside the notch over a full screen app (V1.40): one line sized to the bar, the news if any.
  func barRow(_ r: CGRect) -> some View {
    let size = min(13, max(10, r.height * 0.48)), tick = min(16, max(11, r.height - 8)), left = m.st.tickLeft
    return HStack(spacing: 7) {
      IslandDndMoonMark(m: m, size: max(10, size - 1))   // Master 1.80 the Do Not Disturb moon, far left
      if let e = m.popping {
        Image(systemName: e.kind == "mail" ? "envelope.fill" : e.kind == "lead" ? "arrowshape.turn.up.left.fill" : "checkmark.bubble.fill")
          .font(.system(size: size - 1, weight: .bold)).foregroundColor(e.kind == "mail" ? mailC : e.kind == "lead" ? leadC : chatC)
        Text(e.title).font(.system(size: size, weight: .semibold)).foregroundColor(.white).lineLimit(1).truncationMode(.tail)
        Spacer(minLength: 2)
      } else if m.trimmed {
        // Master 1.74: only the task when closed, in the middle (IslandCloseCore.swift)
        Spacer(minLength: 0)
        titleText(size: size, clocks: false)
        Spacer(minLength: 0)
        IslandClockSlot(m: m, color: accent, size: size + 2)   // Master 1.80
      } else {
        if left { tickOrUndo(size: tick, short: true) }
        titleText(size: size)
        Spacer(minLength: 2)
        badges(small: true)
        moreText
        if !left { tickOrUndo(size: tick, short: true) }
        IslandClockSlot(m: m, color: accent, size: size + 2)   // Master 1.80
      }
    }
    .padding(.horizontal, 9)
    .frame(height: r.height)
  }
  /// Drop: the task hangs in the body below the notch, the counts and the tick on its right.
  var dropRow: some View {
    VStack(spacing: 0) {
      Color.clear.frame(height: m.geo.notchH)
      if m.trimmed { taskOnlyRow(size: 12).padding(.horizontal, 14).frame(height: 30) } else {
      HStack(spacing: 7) {
        IslandDndMoonMark(m: m, size: 13)   // Master 1.80 the Do Not Disturb moon, far left
        if m.st.tickLeft { tickOrUndo(size: 18).opacity(m.opacity) }
        Group { iconMark(size: 11); titleText(size: 12) }.opacity(m.opacity)
        Spacer(minLength: 4)
        Group {
          badges(small: true)
          if m.st.mail == 0 || m.st.leads == 0 { moreText }
          if !m.st.tickLeft { tickOrUndo(size: 18) }
          IslandClockSlot(m: m, color: accent, size: 15)   // Master 1.80: the timer or stopwatch on the far right
        }.opacity(m.opacity)
      }
      .padding(.horizontal, 12)
      .frame(height: 30)
      }
    }
  }
  /// Master 1.74: the closed island's only line: the task's words in the middle, the whole width theirs (IslandCloseCore.swift).
  func taskOnlyRow(size: CGFloat) -> some View {
    HStack(spacing: 0) {
      IslandDndMoonMark(m: m, size: size + 1, gap: 6)   // Master 1.80 the Do Not Disturb moon, far left
      Spacer(minLength: 0)
      titleText(size: size, clocks: false)
      Spacer(minLength: 0)
      IslandClockSlot(m: m, color: accent, size: size + 3)   // Master 1.80: the timer or stopwatch on the far right
    }
    .opacity(m.opacity)
  }
  /// Slim: the tick on the left wing, one count on the right; the task shows on hover.
  var slimRow: some View {
    HStack(spacing: 0) {
      // Master 1.74: Slim never had room for the task's words, so "Only the task when closed" leaves it as it was (empty wings
      // would make it a blank strip): the tick on one side, the count on the other.
      if m.st.tickLeft { slimTick } else { slimCount }
      Color.clear.frame(width: m.geo.notchW)
      if m.st.tickLeft { slimCount } else { slimTick }
    }
    .frame(height: m.geo.notchH)
  }
  /// Slim's tick wing and count wing (the tick on the side set in Settings, the count on the other).
  var slimTick: some View {
    HStack { tickOrUndo(size: 16, short: true) }.opacity(m.opacity)
      .frame(width: IslandModel.slimWing, alignment: .center)
  }
  var slimCount: some View {
    HStack(spacing: 0) {
      if m.st.mail > 0 { badge("envelope.fill", m.st.mail, mailC, small: true, via: IslandMailOpen.gmail).opacity(m.opacity) }
      else if m.st.leads > 0 { badge("arrowshape.turn.up.left.fill", m.st.leads, leadC, small: true, via: IslandMailOpen.instantly).opacity(m.opacity) }
      else if m.st.more > 0 { moreText.opacity(m.opacity) }
      else if m.st.lp != nil { leafMark(small: true).opacity(m.opacity) }
    }
    .frame(width: IslandModel.slimWing, alignment: .center)
  }
  /// Edit mode with nothing else to show: where it is, and how to move it.
  var editRow: some View {
    HStack(spacing: 6) {
      Image(systemName: "hand.draw").font(.system(size: pt.compact ? 10 : 11.5, weight: .semibold)).foregroundColor(accent)
      Text("Drag the line to move the island").font(.system(size: pt.compact ? 11.5 : 12.5, weight: .semibold)).foregroundColor(fg).lineLimit(1)
    }
    .padding(.horizontal, pt.compact ? 10 : 12)
    .frame(maxWidth: .infinity)
    .frame(height: m.pillH)
  }
  @ViewBuilder var pillRow: some View {
    if m.trimmed { taskOnlyRow(size: pt.compact ? 11.5 : 12.5).padding(.horizontal, pt.compact ? 12 : 16).frame(height: m.pillH) } else {
    HStack(spacing: pt.compact ? 6 : 8) {
      IslandDndMoonMark(m: m, size: pt.compact ? 12 : 14)   // Master 1.80 the Do Not Disturb moon, far left
      if m.st.tickLeft { tickOrUndo(size: pt.compact ? 17 : 20).opacity(m.opacity) }
      Group { badges(small: true); iconMark(size: pt.compact ? 10 : 11.5); titleText(size: pt.compact ? 11.5 : 12.5) }.opacity(m.opacity)
      Spacer(minLength: 4)
      Group { moreText; if !m.st.tickLeft { tickOrUndo(size: pt.compact ? 17 : 20) }; IslandClockSlot(m: m, color: accent, size: pt.compact ? 14 : 16) }.opacity(m.opacity)
    }
    .padding(.horizontal, pt.compact ? 10 : 12)
    .frame(height: m.pillH)
    }
  }
  /// The optional icon before the task: a small target, in the accent colour.
  @ViewBuilder func iconMark(size: CGFloat) -> some View {
    if (m.pill ? pt.icon : nt.icon), let t = m.st.task, m.ticked == nil {
      Image(systemName: "scope").font(.system(size: size, weight: .bold)).foregroundColor(t.dim ? dimC : accent)
    }
  }
  @ViewBuilder var moreText: some View {
    if m.st.more > 0 && m.ticked == nil { Text("+\(m.st.more)").font(.system(size: 11, weight: .bold)).foregroundColor(dimC) }
  }
  /// clocks: false leaves the timers out (Master 1.74: the closed island trimmed to the task shows them on hover instead).
  @ViewBuilder func titleText(size: CGFloat, clocks: Bool = true) -> some View {
    if m.ticked != nil, IslandCloseCore.showDone(sinceTick: Date().timeIntervalSince(m.tickedAt), undoable: m.undoable, trimmed: m.trimmed, nextTask: m.st.task != nil, priv: m.privateShown) {
      Text("Done").font(.system(size: size, weight: .semibold)).foregroundColor(doneC)
    } else if m.privateShown {
      privateLabel(size: size)
    } else if let t = m.st.task {
      HStack(spacing: 6) {
        Text(t.title).font(.system(size: size, weight: .semibold)).foregroundColor(t.dim ? dimC : fg).lineLimit(1).truncationMode(.tail)
          .overlay(alignment: .bottom) { ProgressLine(m: m, color: accent).offset(y: 3) }   // Master 1.77 the Line look, under the task
        if clocks {
          WorkClock(m: m, color: dimC)   // V1.58: Pomodoro time left, only with its setting on
          DayClocks(m: m, color: dimC, size: max(10, size - 1))   // Master 1.70: the task's Priority 1 timer, then the day countdown (DayCountdown.swift)
        }
      }
    }
  }
  /// Private mode on (a friend saw "Hidden (private mode)" and took it for a task): a mask, "Private mode" and a small
  /// Show. A click anywhere on it turns private mode off, and the real task comes back at once.
  func privateLabel(size: CGFloat) -> some View {
    Button(action: { m.privateOff() }) {
      HStack(spacing: 5) {
        Image(systemName: "theatermasks.fill").font(.system(size: size - 1, weight: .bold)).foregroundColor(accent)
        Text("Private mode").font(.system(size: size, weight: .semibold)).foregroundColor(fg).lineLimit(1).fixedSize()
        Text("Show").font(.system(size: max(9.5, size - 2), weight: .bold)).foregroundColor(fg)
          .padding(.horizontal, 6).padding(.vertical, 1.5).background(fg.opacity(0.16)).clipShape(Capsule()).fixedSize()
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .help("Private mode is on, so task names are hidden. Click to turn it off and show your task.")
    .accessibilityLabel("Private mode is on. Click to turn it off and show your task")
  }
  /// The open island while private mode is on: one plain line on top, the whole line a button.
  var privateBanner: some View {
    Button(action: { m.privateOff() }) {
      HStack(spacing: 8) {
        Image(systemName: "theatermasks.fill").font(.system(size: 13, weight: .bold)).foregroundColor(accent)
        VStack(alignment: .leading, spacing: 1) {
          Text("Private mode is on").font(.system(size: 13, weight: .bold)).foregroundColor(fg).lineLimit(1)
          Text("Task names are hidden").font(.system(size: 11, weight: .medium)).foregroundColor(dimC).lineLimit(1)
        }
        Spacer(minLength: 4)
        Text("Show tasks").font(.system(size: 12, weight: .bold)).padding(.horizontal, 11).padding(.vertical, 4)
          .background(fg.opacity(0.14)).clipShape(Capsule()).foregroundColor(fg)
      }
      .frame(height: 34)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Private mode is on, task names are hidden. Click to turn it off and show your tasks")
  }
  /// short: the Slim wing has room for the tick only, so Undo shows as an arrow there.
  @ViewBuilder func tickOrUndo(size: CGFloat, short: Bool = false) -> some View {
    if m.undoable, Date().timeIntervalSince(m.tickedAt) >= 1.4 {
      Button(action: { m.untick() }) {
        if short { Image(systemName: "arrow.uturn.backward").font(.system(size: 11, weight: .bold)).foregroundColor(fg) }
        else { Text("Undo").font(.system(size: 11, weight: .bold)).foregroundColor(fg) }
      }.buttonStyle(.plain)
    } else if let t = m.ticked ?? m.st.task {
      tickButton(t, size: size)
    }
  }
  /// hit: a click target larger than the ring (the new design's open rows).
  func tickButton(_ t: IslandTask, size: CGFloat, hit: CGFloat? = nil) -> some View {
    let done = m.ticked?.id == t.id
    return Button(action: { if !done { m.tick(t) } }) {
      ZStack {
        Circle().stroke(t.dim ? dimC : accent, lineWidth: m.newLook ? 2 : 1.6)
        Circle().fill(doneC).scaleEffect(done ? 1 : 0.01).opacity(done ? 1 : 0)
        Image(systemName: "checkmark").font(.system(size: size * 0.5, weight: .heavy)).foregroundColor(m.newLook && doneC == MacLook.red ? .white : .black).opacity(done ? 1 : 0)
      }
      .frame(width: size, height: size)
      .frame(width: hit ?? size, height: hit ?? size)
      .contentShape(Circle())
    }
    .buttonStyle(.plain)
  }
  @ViewBuilder func badges(small: Bool) -> some View {
    if m.st.lp != nil { leafMark(small: small) }
    if m.st.mail > 0 { badge("envelope.fill", m.st.mail, mailC, small: small, via: IslandMailOpen.gmail) }
    if m.st.leads > 0 { badge("arrowshape.turn.up.left.fill", m.st.leads, leadC, small: small, via: IslandMailOpen.instantly) }
  }
  /// A count on the island (Master 1.61): a click brings the Tab list up on the email panel with the newest email open.
  func badge(_ icon: String, _ n: Int, _ c: Color, small: Bool, via: String) -> some View {
    Button(action: { m.openMail(via) }) {
      HStack(spacing: 3) {
        Image(systemName: icon).font(.system(size: small ? 10 : 12, weight: .bold))
        Text("\(n)").font(.system(size: small ? 10.5 : 12, weight: .heavy)).monospacedDigit()
      }
      .fixedSize()
      .foregroundColor(c)
      .padding(.horizontal, small ? 0 : 9).padding(.vertical, small ? 0 : 5)
      .background(small ? Color.clear : c.opacity(0.16))
      .clipShape(Capsule())
      .contentShape(Capsule())
    }
    .buttonStyle(.plain)
    .help(IslandMailOpen.hover(via: via, n: n))   // Master 1.68: what the number counts, in plain words
  }

  // ---------- Master 1.65 Low power mode: the leaf and its card ----------
  private var leafC: Color { Color(red: 0.37, green: 0.75, blue: 0.48) }
  /// A small calm leaf: a click opens the card (what is asleep, Wake everything); a second click closes it.
  func leafMark(small: Bool) -> some View {
    Button(action: {
      withAnimation(.spring(response: 0.34, dampingFraction: 0.78)) { m.lpOpen.toggle() }
      // It closes by itself after 10 s (and on a click on its title, Wake everything, or when Low power mode ends).
      if m.lpOpen { DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak m] in if m?.lpOpen == true { withAnimation(.spring(response: 0.34, dampingFraction: 0.78)) { m?.lpOpen = false } } } }
    }) {
      Image(systemName: "leaf.fill").font(.system(size: small ? 10 : 12, weight: .semibold)).foregroundColor(leafC)
        .padding(.horizontal, small ? 0 : 6).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .help("Low power mode is on")
  }
  func lowPowerCard(_ names: [String]) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      if !m.pill { Color.clear.frame(height: m.geo.notchH - 8) }
      Button(action: { withAnimation(.spring(response: 0.34, dampingFraction: 0.78)) { m.lpOpen = false } }) {
        HStack(spacing: 8) {
          Image(systemName: "leaf.fill").font(.system(size: 13, weight: .semibold)).foregroundColor(leafC)
          Text("Low power mode").font(.system(size: 13.5, weight: .bold)).foregroundColor(fg)
          Spacer(minLength: 0)
        }
        .frame(height: 22).contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      Text(LowPowerState.line(names, max: 4)).font(.system(size: 12, weight: .medium)).foregroundColor(dimC).lineLimit(2)
        .frame(maxWidth: .infinity, minHeight: 30, alignment: .topLeading)
      Button(action: { withAnimation(.spring(response: 0.34, dampingFraction: 0.78)) { m.lpOpen = false }; m.lowPowerWake() }) {
        Text("Wake everything").font(.system(size: 12, weight: .bold)).padding(.horizontal, 12).padding(.vertical, 5)
          .background(leafC.opacity(0.2)).clipShape(Capsule()).foregroundColor(fg)
      }
      .buttonStyle(.plain)
    }
    .padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 10)
  }

  // ---------- open (hover) ----------
  @ViewBuilder var expandedView: some View {
    if m.lpOpen, let n = m.st.lp { lowPowerCard(n) } else if m.orbList { OrbitIslandList(m: m, fg: fg) } else { tasksExpanded }
  }
  /// Master 1.88 islandfit: the notch (fixed), then the list sized by IslandFitCore: its gaps close up when the room is short,
  /// and past that it scrolls inside the island with a soft fade (IslandFit.swift).
  var tasksExpanded: some View {
    let f = m.listFit()
    return VStack(alignment: .leading, spacing: 0) {
      if !m.pill { Color.clear.frame(height: m.geo.notchH) }
      if m.newLook { if f.scroll { IslandFitScroll(fit: f) { newTaskList(f) } } else { newTaskList(f) } }
      else if f.scroll { IslandFitScroll(fit: f) { taskList(f) } } else { taskList(f) }
    }
  }
  func taskList(_ f: IslandFitCore.Fit) -> some View {
    VStack(alignment: .leading, spacing: f.gap) {
      if m.st.mail > 0 || m.st.leads > 0 {
        HStack(spacing: 8) {
          if m.st.mail > 0 { badge("envelope.fill", m.st.mail, mailC, small: false, via: IslandMailOpen.gmail) }
          if m.st.leads > 0 { badge("arrowshape.turn.up.left.fill", m.st.leads, leadC, small: false, via: IslandMailOpen.instantly) }
        }
      }
      if m.openLine {
        // Master 1.74: what the closed island trimmed to the task no longer shows: the leaf and the timers (IslandCloseCore.swift)
        HStack(spacing: 10) {
          if m.st.lp != nil { leafMark(small: false) }
          WorkClock(m: m, color: dimC)
          DayClocks(m: m, color: dimC, size: 12)
          Spacer(minLength: 0)
        }
        .frame(height: IslandCloseCore.lineH)
      }
      if m.st.priv && !m.rows.isEmpty { privateBanner }
      if m.rows.isEmpty && m.ticked == nil {
        Text("Nothing marked as working").font(.system(size: 13, weight: .medium)).foregroundColor(dimC).frame(height: IslandModel.rowH)
      }
      ForEach(m.rows, id: \.id) { t in
        HStack(spacing: 11) {
          if m.st.tickLeft { tickButton(t, size: 24) }
          VStack(alignment: .leading, spacing: 1) {
            if t.dim { Text("NEXT UP").font(.system(size: 9.5, weight: .heavy)).kerning(0.8).foregroundColor(dimC) }
            Text(t.title).font(.system(size: 13.5, weight: .semibold)).foregroundColor(t.dim ? dimC : fg).lineLimit(2)
          }
          Spacer(minLength: 0)
          if !m.st.tickLeft { tickButton(t, size: 24) }
        }
        .frame(height: IslandModel.rowH)
      }
      if let hm = m.hoverMeet { meetRow(hm.mode, hm.mt) }
      if m.undoable, let t = m.ticked {
        undoRow(t)
      }
      // Master 1.80: the bottom right: the clock (its grey bar pulls it out, right click for designs), or Turn on timer
      if IslandTimerDock.shared.hoverRow(m) { IslandClockHover(m: m, fg: fg, dim: dimC, accent: accent) }
      OrbitIslandRow(m: m, fg: fg)   // the Dynamic Orb's "4 chats running" row, only with the orb on and a chat running
    }
    .padding(.horizontal, 16).padding(.top, f.padTop).padding(.bottom, f.padBottom)
  }

  /// The task just ticked, with Undo.
  func undoRow(_ t: IslandTask) -> some View {
    HStack(spacing: 8) {
      if m.st.tickLeft { Image(systemName: "checkmark.circle.fill").foregroundColor(doneC) } else { undoChip }
      Text(t.title).font(.system(size: 12.5, weight: .medium)).foregroundColor(dimC).lineLimit(1).strikethrough()
      Spacer(minLength: 4)
      if m.st.tickLeft { undoChip } else { Image(systemName: "checkmark.circle.fill").foregroundColor(doneC) }
    }
    .frame(height: IslandModel.undoH)
  }

  /// Master 1.66: the meeting kept in the open island: the camera, its name, "in 12m" (or "12m left"), Join when it has a link.
  /// Right click: Hide this meeting. Master 1.90: Record Audio and Record Video on a second line under the title (ScreenRecMeeting.swift),
  /// hidden while a take counts in or runs, in private mode and over 1Password or Signal; then the row is today's row.
  func meetRow(_ mode: String, _ mt: TMeet) -> some View {
    let new = m.newLook, blue = new ? leadC : Color(red: 0.38, green: 0.65, blue: 0.98)
    let record = ScreenRecIsland.shared.meetingButtonsShown(mt)
    let top = HStack(spacing: 11) {
      Button { IslandTimers.shared.copyMeetingLink(mt.link) } label: {
        ZStack { Circle().fill(blue.opacity(0.22)); Image(systemName: "video.fill").font(.system(size: 10.5, weight: .bold)).foregroundColor(blue) }
          .frame(width: 26, height: 26)
      }.buttonStyle(.plain).disabled(mt.link == nil).accessibilityLabel("Copy meeting link").help("Copy meeting link")
      VStack(alignment: .leading, spacing: 1) {
        Text(mt.title).font(.system(size: new ? 15 : 13, weight: .semibold)).foregroundColor(fg).lineLimit(1).truncationMode(.tail)
        HStack(alignment: .firstTextBaseline, spacing: 3) {
          if mode == "now" {
            IslandCountdown(endsAt: mt.end, short: true, size: 11.5, color: dimC)
            Text(BubbleFit.wLeftWord).font(.system(size: 11, weight: .semibold)).foregroundColor(dimC).fixedSize()
          } else {
            Text(BubbleFit.wInWord).font(.system(size: 11, weight: .semibold)).foregroundColor(dimC).fixedSize()
            IslandCountdown(endsAt: mt.start, short: true, size: 11.5, color: dimC)
          }
        }
      }
      Spacer(minLength: 4)
      if let l = mt.link {
        Button("Copy Link") { IslandTimers.shared.copyMeetingLink(l) }.buttonStyle(.plain).font(.system(size: 11, weight: .semibold))
        Button(action: { IslandTimers.shared.openLink(l) }) {
          Text(TimersCore.wJoin).font(.system(size: 12, weight: .bold)).padding(.horizontal, 12).padding(.vertical, 4)
            .background(new ? fg : blue).foregroundColor(new ? onInk : .black).clipShape(Capsule())
        }.buttonStyle(.plain)
      }
    }
    return VStack(alignment: .leading, spacing: 2) {
      top.frame(height: IslandModel.meetRowH)
      if record {
        HStack(spacing: 0) {
          Color.clear.frame(width: SRMeetingLayout.rowIndent, height: 1)
          SRMeetingRecordButtons(fg: fg, big: false) { kind in ScreenRecIsland.shared.recordMeeting(kind, meeting: mt) }
        }
        .transition(.opacity)
      }
    }
    .frame(height: IslandModel.meetRowH(record: record), alignment: .top)
    .onAppear { SRMeetingButtons.shared.appeared() }
    .onDisappear { SRMeetingButtons.shared.disappeared() }
    .overlay(alignment: .top) { Rectangle().fill(fg.opacity(0.1)).frame(height: 1).offset(y: -4) }
    .contentShape(Rectangle())
    .contextMenu { Button(BubbleFit.wHide) { IslandTimers.shared.hideMeeting(mt) } }
    .transition(NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? .opacity : .opacity.combined(with: .offset(y: 6)))
    .accessibilityElement(children: .contain)
  }

  var undoChip: some View {
    Button(action: { m.untick() }) {
      Text("Undo").font(.system(size: 12, weight: .bold)).padding(.horizontal, 11).padding(.vertical, 4)
        .background(fg.opacity(0.14)).clipShape(Capsule()).foregroundColor(fg)
    }.buttonStyle(.plain)
  }

  // ---------- a new email, reply or chat: 10 seconds ----------
  func eventView(_ e: IslandEvent) -> some View {
    let c = e.kind == "lead" ? leadC : e.kind == "chat" ? chatC : mailC
    let icon = e.kind == "lead" ? "arrowshape.turn.up.left.fill" : e.kind == "chat" ? "checkmark" : "envelope.fill"
    return Button(action: { m.open(e.url) }) {
      VStack(spacing: 0) {
        if !m.pill { Color.clear.frame(height: m.geo.notchH) }
        HStack(spacing: 12) {
          ZStack { Circle().fill(c.opacity(0.22)); Image(systemName: icon).font(.system(size: 15, weight: .bold)).foregroundColor(c) }
            .frame(width: 38, height: 38)
          VStack(alignment: .leading, spacing: 2) {
            Text(e.title).font(.system(size: m.newLook ? 15 : 14, weight: .bold)).foregroundColor(fg).lineLimit(1)
            if !e.sub.isEmpty { Text(e.sub).font(.system(size: m.newLook ? 13 : 12, weight: .medium)).foregroundColor(dimC).lineLimit(2) }
          }
          Spacer(minLength: 0)
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }
}

final class Island {
  static let shared = Island()
  private var panel: IslandPanel?
  let model = IslandModel()
  /// A tick or an Undo, back to the main window: (action, task id).
  var onAction: ((String, String) -> Void)?
  private let test = ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil
  private var seen: [String] = []                      // events already shown (newest last)
  var popSeconds = 10.0
  private var popTimer: Timer?
  /// Full screen checks pending after a space or app change (a full screen app settles a moment after the switch).
  private var fsGen = 0
  /// What the full screen check found: none, an app over the whole screen, or one below the notch's black bar.
  private var fsKind: FsKind = .none
  /// Over a full screen app right now (Master 1.60: Welcome back and the workout summary never show then).
  var fullScreenNow: Bool { fsKind != .none }
  typealias FsKind = IslandPlace.Kind
  /// The menu bar is down over the black bar (the pointer went to the top of the screen).
  private var menuDown = false
  /// In the Dock as always, or out of it while a full screen app is in front (IslandPlace.presence says why).
  private(set) var presence: IslandPlace.Presence = .dock
  private var hoverTimer: Timer?
  private var leaveAt: Date?
  private var enterAt: Date?
  private var gripAt: Date?
  /// Hidden by the grab line until then (V1.36): the window is ordered out, so every click reaches what is behind.
  /// Also set by Disappear for a time or for this meeting (goAway, and loadAway after a restart). Master 1.90 follow-up: it is
  /// the one place that says the user hid the island on purpose, so the Dynamic Orb goes with it (OrbIslandHide); a
  /// change is told to the orb on the next turn of the main loop (never from inside the island's own update).
  private(set) var hiddenUntil: Date? {
    didSet { if (oldValue == nil) != (hiddenUntil == nil) { DispatchQueue.main.async { OrbitIsland.onHiddenChange?() } } }
  }
  /// Hidden on purpose by the user now (the grab line, or sent away for a time or a meeting).
  var hiddenByUser: Bool { hiddenUntil != nil }
  /// Master 1.77: away now, by its grab line or its right click menu (no check-in buzzes then, IslandProgress.swift).
  var awayNow: Bool { hiddenUntil != nil || away != nil || model.away }
  /// How long the grab line hides it: the page's setting (IslandState.hide), or the self test's own.
  var testHide: Double?
  var hideSeconds: Double { testHide ?? model.st.hide }
  private var hideTimer: Timer?
  /// Back under a resting pointer: it opens again only once the pointer has left it (it never springs open over
  /// whatever was just clicked behind it).
  private var waitLeave = false
  /// Self test: when it went and when it came back.
  private(set) var hidAt: Date?, backAt: Date?
  private var monitors: [Any] = []
  private var screen: NSScreen?
  /// Self test: links the island asked to open (never opened in a test copy).
  private(set) var testOpened: [String] = []
  /// Self test: act as if a full screen app were in front.
  var testFullScreen: Bool?

  private var anim: Animation {
    NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? .easeInOut(duration: 0.18) : .spring(response: 0.38, dampingFraction: 0.74)
  }

  /// The island's window: also made again when macOS no longer keeps the old one on every desktop (rebuildPanel).
  private func makePanel() -> IslandPanel {
    let p = IslandPanel(contentRect: NSRect(x: 0, y: 0, width: IslandModel.panelW, height: IslandModel.panelH), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isOpaque = false
    p.backgroundColor = .clear
    p.hasShadow = false
    p.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 2)   // above the menu bar, so the wings sit in it
    p.hidesOnDeactivate = false
    p.isReleasedWhenClosed = false
    p.collectionBehavior = IslandPlace.spaces           // every desktop and full screen app (IslandPlace.spaces)
    p.ignoresMouseEvents = true
    let host = IslandHost(rootView: IslandView(m: model))
    host.frame = NSRect(x: 0, y: 0, width: IslandModel.panelW, height: IslandModel.panelH)
    p.contentView = host
    if test { p.alphaValue = 0 }
    p.dragHook = { [weak self, weak p] e in
      guard let self, let p else { return false }
      if OrbitIslandHub.shared.mouseEvent(e, at: p.convertPoint(toScreen: e.locationInWindow)) {
        if e.type == .leftMouseUp { self.refreshMouse() }
        return true
      }
      return self.dragEvent(e)
    }
    return p
  }

  private func setUp() {
    guard panel == nil else { return }
    let p = makePanel()
    panel = p
    model.tick = { [weak self] t in self?.tick(t) }
    model.untick = { [weak self] in self?.untick() }
    model.open = { [weak self] u in self?.open(u) }
    model.openMail = { [weak self] via in self?.openMail(via) }
    model.privateOff = { [weak self] in self?.onAction?("privateOff", "") }
    model.lowPowerWake = { [weak self] in self?.onAction?("lowPowerWake", "") }   // Master 1.65 (web src/island.ts)
    model.hide = { [weak self] in self?.hideForAWhile() }
    // V1.56 hang fix: many model changes in a row now make one check, not one each (a spring, a glow and a swell
    // together used to queue a check apiece, and each check re-placed every card window).
    shapeWatch = model.objectWillChange.sink { [weak self] _ in
      guard let self, !self.shapePending else { return }
      self.shapePending = true
      DispatchQueue.main.async { [weak self] in self?.shapePending = false; self?.shapeChanged() }
    }
    loadPos()
    loadAway()
    NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
      self?.place(); self?.fullScreenSoon()
    }
    let ws = NSWorkspace.shared.notificationCenter
    ws.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
      self?.followSpace("desktop change"); self?.fullScreenSoon()
    }
    ws.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] n in self?.appActivated(n) }
    // V1.58 the island away: a Mac asleep counts no seconds, so the clock is looked at again on wake.
    ws.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in self?.checkAway("wake") }
    // After Master 1.71 (IslandRejoinCore.swift): the lock screen is not a desktop, so the every desktop check rests while it is up,
    // and looks again a moment after the unlock and after the screens wake (where the island used to go missing).
    let dn = DistributedNotificationCenter.default()
    dn.addObserver(forName: .init("com.apple.screenIsLocked"), object: nil, queue: .main) { [weak self] _ in
      self?.screenLocked = true
      StandIgnoreWindow.shared.close()
    }
    dn.addObserver(forName: .init("com.apple.screenIsUnlocked"), object: nil, queue: .main) { [weak self] _ in
      self?.screenLocked = false; self?.followSpaceSoon("unlock")
    }
    ws.addObserver(forName: NSWorkspace.screensDidWakeNotification, object: nil, queue: .main) { [weak self] _ in self?.followSpaceSoon("screens woke") }
    NotificationCenter.default.addObserver(forName: .NSSystemClockDidChange, object: nil, queue: .main) { [weak self] _ in self?.checkAway("clock change") }
    // Master 1.87: the effect pauses at once in Low Power Mode (the Mac's or Master's own) and with Reduce motion.
    NotificationCenter.default.addObserver(forName: Notification.Name.NSProcessInfoPowerStateDidChange, object: nil, queue: .main) { [weak self] _ in self?.fxRefresh() }
    ws.addObserver(forName: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil, queue: .main) { [weak self] _ in self?.fxRefresh() }
    LowPower.shared.onChange { [weak self] _ in DispatchQueue.main.async { self?.fxRefresh() } }
  }

  /// From the main window page. While the self test feeds its own states, the page's wait.
  private var testing = false
  private(set) var pageStates = 0
  func fromPage(_ d: [String: Any]) { pageStates += 1; if !testing { update(d); WelcomeBack.shared.fromPage(d) } }

  /// The state ({type:"island"}). Nothing changes on screen when nothing changed (the page re-sends each minute).
  func update(_ d: [String: Any]) {
    let s = IslandState.from(d)
    IslandGhostBar.shared.islandState(d, mode: s.mode)   // Master 1.80 the grey bar while it is off (IslandGhostBar.swift)
    if s.lp == nil && model.lpOpen { model.lpOpen = false }   // Low power mode ended: its card goes with it
    IslandDndMoon.shared.update(islandOn: s.mode != "off")   // Master 1.80 the Do Not Disturb moon (IslandDndMoon.swift)
    IslandTimers.shared.update(s.timers, islandOn: s.mode != "off")   // V1.58: also with the island off (pop-up cards then)
    IslandProgress.shared.update(s.mode == "off" ? nil : s.progress)   // Master 1.77 progress check-ins and the task's timer
    IslandTimerDock.shared.update(d["clock"], islandOn: s.mode != "off")   // Master 1.80 the timer or stopwatch (IslandTimerDock.swift)
    if s.mode == "off" && panel == nil { return }
    setUp()
    var pop = s.event.flatMap { e -> IslandEvent? in seen.contains(e.id) ? nil : e }
    if let e = s.event, !seen.contains(e.id) { seen.append(e.id); if seen.count > 64 { seen.removeFirst(seen.count - 64) } }
    if let p = pop, p.quiet { pop = nil; glow() }   // Do Not Disturb: light up, never open
    let cardsWas = model.st.cards, topWas = model.st.cardsTop, moveWas = model.st.fsMove
    // V1.55: with the cards coming out of the island, the card is the news. The island waits a breath for it: a card
    // that drops out of it (now or just before) means it only glows; no card (muted, or switched off) and it opens as
    // it always did.
    var waitPop: IslandEvent?
    // Master 1.90 (DoneOnceCore.swift): a finished chat is the island's news. Its done card held or taken back by id.
    let tookBack = pop.map { $0.kind == "chat" && s.mode != "off" && Toast.shared.islandEvent($0.id) } ?? false
    if let p = pop, s.cards, s.mode != "off", !tookBack { waitPop = p; pop = nil }
    if s != model.st || pop != nil {
      withAnimation(anim) {
        model.st = s
        if let t = model.ticked, s.task?.id != t.id, !model.undoable { model.ticked = nil }
        if let pop { model.popping = pop }
      }
    }
    if let p = pop, p.kind == "chat" { Toast.shared.islandOpened(p.id) }
    // News brings a hidden island back at once (V1.40), but never one sent away from its right click menu (V1.58): that
    // stays away until its time or its meeting ends.
    if pop != nil || waitPop != nil, hiddenUntil != nil, away == nil { comeBack() }
    if s.mode != "off" { pageSpoke = true }
    ScreenRecEndCheck.shared.planSeen(s.meets)   // Master 1.90: the meeting end check reads the calendar plan (ScreenRecEndCheck.swift)
    checkAway(nil)
    if let w = waitPop { popOrGlow(w, s) }
    if s.cards != cardsWas || s.cardsTop != topWas { DispatchQueue.main.async { Toast.shared.islandChanged() } }
    if s.fsMove != moveWas { applyFullScreen() }    // switched in Settings while over a full screen app: it glides now
    if pop != nil {
      popTimer?.invalidate()
      popTimer = Timer.scheduledTimer(withTimeInterval: popSeconds, repeats: false) { [weak self] _ in
        guard let self else { return }
        withAnimation(self.anim) { self.model.popping = nil }
        self.refreshMouse()
      }
    }
    place()
  }

  // ---------- notifications out of the island (V1.55, NoteDropCore.swift) ----------
  /// When a card last dropped out of the island.
  private var bornAt = Date.distantPast
  private var popWait: DispatchWorkItem?
  /// News, with the cards coming from the island: a card born in the last 2 s, or within the next 0.7 s, is the news
  /// (the island only glows). Otherwise it opens for its 10 seconds exactly as before.
  private func popOrGlow(_ e: IslandEvent, _ s: IslandState) {
    popWait?.cancel()
    let chat = e.kind == "chat"
    if Date().timeIntervalSince(bornAt) < 2 { glow(); if chat { Toast.shared.islandGlowed(e.id) }; return }
    let w = DispatchWorkItem { [weak self] in
      guard let self else { return }
      if Date().timeIntervalSince(self.bornAt) < 2.7 { self.glow(); if chat { Toast.shared.islandGlowed(e.id) }; return }
      withAnimation(self.anim) { self.model.popping = e }
      if chat { Toast.shared.islandOpened(e.id) }
      self.popTimer?.invalidate()
      self.popTimer = Timer.scheduledTimer(withTimeInterval: self.popSeconds, repeats: false) { [weak self] _ in
        guard let self else { return }
        withAnimation(self.anim) { self.model.popping = nil }
        self.refreshMouse()
      }
      self.place()
    }
    popWait = w
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.7, execute: w)
  }
  /// A card dropped out of the island (big) or went back into it. With "Island moments" on (Master 1.60), the island first
  /// squeezes in a tiny bit and then bounces out with the card (IslandMotionCore has the timing); off, the V1.55 swell
  /// as it was. Nothing under reduced motion (the card just fades there), nothing while it is not on screen.
  func swell(_ big: Bool) {
    if big { bornAt = Date() }
    guard let p = panel, p.isVisible, !model.away, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else { return }
    if Features.on("island-moments") { moment(big ? .cardOut : .cardBack); return }
    let amount: CGFloat = big ? 1 : 0.45
    withAnimation(.spring(response: 0.2, dampingFraction: 0.7)) { model.swell = amount }
    DispatchQueue.main.asyncAfter(deadline: .now() + (big ? 0.16 : 0.12)) { [weak self] in
      withAnimation(.spring(response: 0.46, dampingFraction: 0.5)) { self?.model.swell = 0 }
    }
  }
  /// Plays one island moment's springs (IslandMotionCore.steps). A newer moment replaces an older one that is still
  /// playing, so two never fight over the same shape. Drawn only: the island's real size is never changed.
  private var momentToken = 0
  func moment(_ m: IslandMoment) {
    let steps = IslandMotionCore.steps(m, reduceMotion: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
    guard !steps.isEmpty, let p = panel, p.isVisible, !model.away else { return }
    momentToken += 1
    let token = momentToken
    for st in steps {
      let go = { [weak self] in
        guard let self, self.momentToken == token else { return }
        withAnimation(.spring(response: st.response, dampingFraction: st.damping)) { self.model.swell = CGFloat(st.to) }
      }
      if st.at <= 0 { go() } else { DispatchQueue.main.asyncAfter(deadline: .now() + st.at, execute: go) }
    }
  }
  /// An update finished installing: the island's own short moment (squeeze, two pops), a chime, and the words
  /// "Updated to V1.60" in the little setup island panel (SetupIsland.swift, the same black and the same tick).
  func updateDone(version: String?) {
    guard Features.on("island-moments") else { return }
    moment(.updateDone)
    SetupIsland.shared.say(IslandMotionCore.updatedWords(version: version), moment: .updateDone)
  }

  /// Where the cards hang from: the island's resting shape (never its hover view) and its screen, or nil when the cards
  /// go to the top right as always (the setting off, the island not on screen, hidden by its grab line, over a full
  /// screen app). While it is dragged, the spot it had (the cards follow once it lands).
  private var lastAnchor: NoteDrop.Anchor?
  func noteAnchor() -> NoteDrop.Anchor? {
    if drag?.moving == true { return lastAnchor }
    // Over a full screen app too: in the black band at the top left the cards drop out of it there (the full screen glide).
    guard model.st.cards, model.st.mode != "off", let p = panel, p.isVisible, hiddenUntil == nil, !model.away,
          let vis = screen?.visibleFrame else { lastAnchor = nil; return nil }
    let f = frameFor(model.geo), r = model.restRect()
    let a = NoteDrop.Anchor(island: NSRect(x: f.minX + r.minX, y: f.maxY - r.maxY, width: r.width, height: r.height), visible: vis)
    lastAnchor = a
    return a
  }

  /// 2.00: the person switched between the two Mac designs. The same window, the same island as open or closed as it was: the
  /// words and the shape go over in 200 ms, at once with Reduce Motion.
  func designChanged(_ on: Bool) {
    guard model.newLook != on else { return }
    withAnimation(NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? nil : .easeInOut(duration: 0.2)) { model.newLook = on }
  }

  /// A soft white edge for a moment (Do Not Disturb's stand-in for the pop), fading in and out.
  private var glowTimer: Timer?
  var glowSeconds = 2.4
  private func glow() {
    withAnimation(.easeInOut(duration: 0.45)) { model.glowing = true }
    glowTimer?.invalidate()
    glowTimer = Timer.scheduledTimer(withTimeInterval: glowSeconds, repeats: false) { [weak self] _ in
      withAnimation(.easeInOut(duration: 0.9)) { self?.model.glowing = false }
    }
  }

  private var shown: Bool { panel?.isVisible == true }
  /// Meant to be on screen: switched on, over 1Password or Signal only where the build allows it, something to show, not
  /// away or hidden by its grab line, not held off by the Hatch scene.
  private var wantShown: Bool {
    model.st.mode != "off" && IslandRules.show(protectedFront: Protected.front, rules: BuildRules.now)
      && model.hasContent && hiddenUntil == nil && !hatchHeld
  }
  /// On screen only when switched on and with something to show. Over 1Password or Signal it follows the build's
  /// rule (BuildRules.now, Master 1.71): shown in the G Squad build for every account, hidden in the developer's own build.
  private func place() {
    guard let p = panel else { return }
    defer { fxRefresh() }   // Master 1.87: the effect moves only while the island is on screen
    let (g, s) = IslandGeo.read()
    screen = s
    if g != model.geo { model.geo = g }
    syncAnchor()
    if !wantShown {
      if p.isVisible { p.orderOut(nil) }
      setPresence(.dock, "the island is not showing")   // out of the Dock only while the island shows over full screen
      stopWatching()
      shapeChanged()
      return
    }
    if drag?.moving == true { if !p.isVisible { p.orderFrontRegardless() }; return }   // the pointer places it while dragged
    let f = frameFor(g)
    if p.frame != f, Date() >= glideEnds { p.setFrame(f, display: true) }   // mid glide the glide lands it
    if !p.isVisible {
      p.orderFrontRegardless()
      rejoin.shown(now: Date().timeIntervalSince1970)   // macOS gets its moment before the every desktop check judges it
      // Back on screen (switched on, news, back from hiding, 1Password or Signal gone): the full screen check only
      // runs while it shows, so whatever came to the front meanwhile is looked at now (it glides to its place).
      if !test { DispatchQueue.main.async { [weak self] in self?.fullScreenSoon() } }
    }
    followSpace("placed")
    startWatching()
    shapeChanged()
  }
  /// 1Password or Signal came to the front or went. Where the island shows over them (the G Squad build) nothing
  /// about it depends on that, so nothing runs at all: no window is looked at and no line is written at that moment.
  func protectedChanged() {
    if Protected.front { StandIgnoreWindow.shared.close(); WelcomeBack.shared.protectedChanged() }
    OrbitIslandHub.shared.protectedChanged()   // the Dynamic Orb's blob, stage and settings panel leave at this moment too
    IslandProgress.shared.protectedChanged()
    SquadIsland.shared.protectedChanged()
    IslandGhostBar.shared.refreshSoon()   // Master 1.80: the grey bar is never over 1Password or Signal
    // Master 1.80: the timer's design menu (and its Esc and click monitors), its clock off the island and the moon's question
    // leave at this moment too, like the check-in card above; their own once a second looks stay as the second line.
    // sync() also brings the clock back when the protected app has gone.
    if Protected.front { ClockMenu.shared.close() }
    ClockDockWindow.shared.sync()
    IslandDndMoon.shared.protectedChanged()
    if !BuildRules.now.islandOverProtected { place(); BigIslandWindow.shared.protectedChanged() }
  }
  /// Who is signed in changed (Owner.onChange): the rule over 1Password and Signal may be another one now.
  func rulesChanged() { place() }
  /// V1.58 island timers (IslandTimers.swift): something to show came or went.
  func timersChanged() { place() }
  /// On screen now (switched on, showing, not hidden by its grab line).
  var onScreen: Bool { panel?.isVisible == true && hiddenUntil == nil && !model.away }

  // ---------- Master 1.87 rain, snow and lightning inside the island (IslandFxCore.swift, IslandFx.swift) ----------
  /// Low Power Mode: Master's own (its backgrounds asleep) or the Mac's.
  var fxLowPower: Bool { testFxLowPower ?? (LowPower.shared.asleep("backgrounds") || ProcessInfo.processInfo.isLowPowerModeEnabled) }
  /// Self test only: Low Power Mode and Reduce motion as if they were on or off.
  var testFxLowPower: Bool?
  var testFxReduceMotion: Bool?
  /// The effect moves only while it is picked and the island is on screen, with no Low Power Mode and no Reduce motion.
  /// Otherwise nothing of it is drawn and no frame is asked for.
  func fxRefresh() {
    let run = IslandFxCore.runs(kind: model.st.fx.kind, onScreen: onScreen && wantShown, inBar: model.inBar, lowPower: fxLowPower,
                                reduceMotion: testFxReduceMotion ?? NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)
    guard run != model.fxRun else { return }
    model.fxRun = run
    masterLog("Master island effect: \(run ? "moving" : "paused") (\(model.st.fx.kind.rawValue))")
  }

  // ---------- every desktop (the developer, 12 Nov 2026: "it doesn't follow me around my desktop anymore") ----------
  /// A drag on the grab line can leave the island on the one desktop it was dropped on (IslandPlace.spaces says why).
  /// This puts it back on every desktop: the behaviour is cleared and set again, so AppKit really tells macOS (setting
  /// the same value again does nothing). Then, if it shows but is not on the desktop in front, it is ordered out and
  /// straight back in there. Same window, same size and level; it never becomes key and Master never activates.
  /// After Master 1.71: only the put back itself. Whether to do it, when to make a new window instead, and what to write is
  /// IslandRejoinCore (before it, this ran and wrote a line on every check and never looked whether it had worked).
  private func joinAllSpaces(_ p: IslandPanel) {
    p.collectionBehavior = []
    p.collectionBehavior = IslandPlace.spaces
    guard IslandPlace.rejoin(visible: p.isVisible, onActiveSpace: p.isOnActiveSpace, dragging: drag?.moving == true) else { return }
    p.orderOut(nil)
    p.orderFrontRegardless()
  }
  /// After Master 1.71 (the developer, 21 Nov 2026: the island kept disappearing until Master was relaunched): macOS had stopped keeping the
  /// island's window on every desktop, and putting the same window back never mended that. A new window does, as the
  /// relaunch did: same model, same place, size and level, never key, Master never activates. IslandRejoinCore keeps it to
  /// a few an hour.
  private func rebuildPanel() {
    guard let old = panel, !test else { return }
    let p = makePanel()
    p.setFrame(old.frame, display: false)
    p.alphaValue = old.alphaValue
    p.ignoresMouseEvents = old.ignoresMouseEvents
    old.dragHook = nil
    old.orderOut(nil)
    old.contentView = nil
    old.close()
    panel = p
    rejoin.shown(now: Date().timeIntervalSince1970)
    p.orderFrontRegardless()
    lastShape = ""                                   // the cards, bubble and clearance hear the new window's place
    place()
    refreshMouse()
  }
  private var rejoin = IslandRejoinCore()
  private var rejoinCheck: DispatchWorkItem?
  private var screenLocked = false
  /// Sleep mode, Sentry mode or the lock screen is over everything: the island is under it, nothing to put back.
  private var rejoinPaused: Bool { screenLocked || SleepScreen.shared.isUp || Sentry.shared.engaged }
  // ---------- Master 1.67 Hatch (Hatch.swift): the island is born by the update and start scenes ----------
  /// While the scene plays the island is off screen: the scene draws its own, takes it away, and gives birth to it at its
  /// place. Let go, it fades in where the scene's own island settled (never over 1Password or Signal: place() decides).
  private(set) var hatchHeld = false
  private var hatchExiting = false
  func hatchHold(_ on: Bool) {
    guard on != hatchHeld else { return }
    hatchHeld = on
    if !on { hatchPlain() }
    guard let p = panel else { return }
    if on || test || NSWorkspace.shared.accessibilityDisplayShouldReduceMotion { place(); return }
    p.alphaValue = 0
    place()
    if p.isVisible { NSAnimationContext.runAnimationGroup({ c in c.duration = 0.28; p.animator().alphaValue = 1 }, completionHandler: { p.alphaValue = 1 }) }
    else { p.alphaValue = 1 }
  }
  /// The scale and the row back to normal at once (no animation): after a pinch, or a scene that ended early.
  private func hatchPlain() {
    var t = Transaction(); t.disablesAnimations = true
    withTransaction(t) { model.hatchSX = 1; model.hatchSY = 1; model.hatchRow = 1 }
  }
  /// The scene starts: the REAL island leaves. Its row fades, it pinches into a dot of its own black (its real shape,
  /// looks and colours), then it is held off; the scene page carries the dot down from there. Off screen already: held at once.
  func hatchExit() {
    guard !hatchHeld, !hatchExiting else { return }
    guard let p = panel, p.isVisible, hiddenUntil == nil, !model.away, !test else { hatchHold(true); return }
    if NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
      hatchExiting = true
      NSAnimationContext.runAnimationGroup({ c in c.duration = 0.25; p.animator().alphaValue = 0 }, completionHandler: { [weak self] in
        self?.hatchExiting = false; self?.hatchHold(true); p.alphaValue = 1 })
      return
    }
    let r = model.shapeRect()
    hatchExiting = true
    withAnimation(.easeOut(duration: 0.12)) { model.hatchRow = 0 }
    withAnimation(.easeIn(duration: 0.28)) { model.hatchSX = max(0.04, r.height * 0.45 / max(1, r.width)); model.hatchSY = 0.45 }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
      guard let self else { return }
      self.hatchExiting = false
      self.hatchHold(true)
      self.hatchPlain()                                 // ordered out by now: ready to come back at full size
    }
  }
  /// The scene's blob reached the island's place: the REAL island is born out of it, from the blob's size, with a spring
  /// that overshoots a little, then its row (the task, the tick on its side) fades in once it has settled. False when it
  /// is not coming on screen (switched off, nothing to show, 1Password or Signal in front): the scene pops the blob instead.
  @discardableResult func hatchBorn(blob: CGFloat) -> Bool {
    guard hatchHeld else { return onScreen }
    let r = model.shapeRect()
    var t = Transaction(); t.disablesAnimations = true
    withTransaction(t) { model.hatchSX = max(0.04, blob / max(1, r.width)); model.hatchSY = max(0.04, blob / max(1, r.height)); model.hatchRow = 0 }
    hatchHeld = false
    place()
    guard let p = panel, p.isVisible, !test else { hatchPlain(); return false }
    if NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
      hatchPlain(); p.alphaValue = 0
      NSAnimationContext.runAnimationGroup({ c in c.duration = 0.3; p.animator().alphaValue = 1 }, completionHandler: { p.alphaValue = 1 })
      return true
    }
    withAnimation(.spring(response: 0.5, dampingFraction: 0.55)) { model.hatchSX = 1; model.hatchSY = 1 }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.55) { [weak self] in
      withAnimation(.easeOut(duration: 0.35)) { self?.model.hatchRow = 1 }
    }
    return true
  }
  /// Where the island will rest (bottom left origin, points) while the scene holds it off, or nil when it would not
  /// show (switched off, nothing to show, hidden by its line or sent away).
  func restShape() -> NSRect? {
    guard panel != nil, model.st.mode != "off", model.hasContent, hiddenUntil == nil, away == nil else { return nil }
    let (g, _) = IslandGeo.read()
    let f = frameFor(g), r = model.restRect()
    return NSRect(x: f.minX + r.minX, y: f.maxY - r.maxY, width: r.width, height: r.height)
  }
  /// Master 1.69: where the island sits when it is moved (V1.58 kept spot), whether or not it has anything to show or is hidden
  /// for a while (bottom left origin, points). Just after a relaunch the page has not told the island what to show yet, so
  /// restShape() is nil then and the update scene used to aim at the top: this one needs nothing from the page. Nil at home
  /// (the scene's own guess round the notch fits there), switched off, or while the full screen bar holds the spot.
  func hatchSpot() -> NSRect? {
    guard panel != nil, model.st.mode != "off", model.fs == .off, let p = pos else { return nil }
    let (g, _) = IslandGeo.read()
    let l = IslandPlace.moved(p, g, pillW: model.pillW, pillH: model.pillH)
    let r = IslandPlace.movedShape(anchor: l.anchor, w: model.pillW, h: model.pillH, pillW: model.pillW, pillH: model.pillH, up: IslandPlace.opensUp(p))
    return NSRect(x: l.frame.minX + r.minX, y: l.frame.maxY - r.maxY, width: r.width, height: r.height)
  }
  /// Master 1.74 (the developer, 22 Nov 2026: the Cake boot animation built the island at the top centre although it was moved):
  /// where the island will be, as soon as anything can say it, for the Cake and Hatch scenes to aim at. Its rest place
  /// or kept spot once it has a window; before that (a start: the page has told it nothing yet) the last resting shape
  /// this Mac saw, or the kept spot read straight from settings (IslandStartCore.start). Nil: at home with nothing known
  /// (the scene's own guess round the notch fits there), switched off, or in the full screen bar.
  func startShape() -> NSRect? {
    if let r = restShape() ?? hatchSpot() { return r }
    if panel != nil, model.st.mode == "off" || model.fs != .off { return nil }
    let (g, _) = IslandGeo.read()
    let spot = panel != nil ? pos : IslandStartCore.spot(readPos())
    return IslandStartCore.start(spot: spot, geo: g, last: test ? nil : IslandStartCore.decode(UserDefaults.standard.data(forKey: IslandStartCore.restKey)))
  }
  /// Master 1.74: the island at rest is remembered (UserDefaults island.lastRest) each time its rest place really changes, so
  /// the next start knows it before the page has said anything. Never in a test copy, in the full screen bar or Edit mode.
  private var lastRest: IslandRest?
  private func rememberRest() {
    // Not while a moment holds it open (an email popped out, the big timer): the next start would build that opened size.
    guard !test, model.fs == .off, !model.editing, model.popping == nil, !model.bigTimer, drag?.moving != true, let r = restShape(), let s = screen?.frame else { return }
    let rest = IslandRest(rect: r, screen: s, spot: pos, pill: CGSize(width: model.pillW, height: model.pillH))
    guard rest != lastRest else { return }
    lastRest = rest
    if let d = IslandStartCore.encode(rest) { UserDefaults.standard.set(d, forKey: IslandStartCore.restKey) }
  }
  /// Cheap check (a few property reads, IslandRejoinCore): only when it shows but is missing from the desktop in front
  /// is it put back, once; still missing a moment later, it gets a new window. It looks again by itself until it is
  /// back, so it needs no stream of calls, and a stream of calls (a sync burst after a wake) does nothing extra.
  private func followSpace(_ why: String) {
    guard let p = panel else { return }
    let i = IslandRejoinCore.Input(visible: p.isVisible && wantShown, onActiveSpace: p.isOnActiveSpace, dragging: drag?.moving == true,
                                   paused: rejoinPaused, now: Date().timeIntervalSince1970)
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
  /// After a drag, a put back or Edit mode: on every desktop again now, and once more when macOS has finished with
  /// the drag (it can settle the window's desktop a moment after the button is let go).
  private func rejoinAfterMove(_ why: String) {
    if let p = panel { p.collectionBehavior = []; p.collectionBehavior = IslandPlace.spaces }
    followSpace(why)
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
      guard let self, self.drag?.moving != true else { return }
      if let p = self.panel { p.collectionBehavior = []; p.collectionBehavior = IslandPlace.spaces }
      self.followSpace(why)
    }
  }

  // ---------- island clearance (V1.53, the developer 12 Nov 2026: "the dynamic island is STILL over the top two buttons") ----------
  /// The Tab list slides Keep overlay and Hover mode out of the island's way (the page's src/core/islandclear.ts), so
  /// it is told where the shape is each time that changes: it grows, shrinks, opens, closes, hides behind its grab
  /// line, comes back, is moved, or goes (main.swift pushIsland). Never while it is being dragged (only where it lands).
  var onShape: (() -> Void)?
  private var lastShape = ""
  private var lastFollow = ""
  private var shapePending = false
  private var shapeWatch: AnyCancellable?
  /// The shape on screen (bottom left origin, points) where its current animation ends, or nil when it is not on
  /// screen (off, nothing to show, hidden by its grab line, over 1Password or Signal).
  func shapeOnScreen() -> NSRect? {
    guard let p = panel, p.isVisible, hiddenUntil == nil, !model.away else { return nil }
    let f = drag?.moving == true ? p.frame : frameFor(model.geo)
    let r = model.shapeRect()
    return NSRect(x: f.minX + r.minX, y: f.maxY - r.maxY, width: r.width, height: r.height)
  }
  func orbitPlaceOnScreen() -> OrbitIslandCore.BubblePlace? {
    guard let p = panel, onScreen, model.hasContent, !model.inBar, let place = model.orbitPlacement(in: model.shapeRect()) else { return nil }
    return OrbitIslandCore.BubblePlace(centre: CGPoint(x: p.frame.minX + place.centre.x, y: p.frame.maxY - place.centre.y), d: place.d)
  }
  var progressScreenAsleep: Bool {
    let id = screen?.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber
    return CGDisplayIsAsleep(id?.uint32Value ?? CGMainDisplayID()) != 0
  }
  /// V1.59: where the timer bubble and the first stand-up's question hang from: the island's shape on screen, the
  /// bubble's bottom (centred on the pill, or on the menu bar's height beside the notch), the screen, and the window
  /// they belong to (IslandBubble.swift BubbleWindow and StandAskWindow). Nil while the island is not on screen.
  func timerAnchor() -> (shape: NSRect, bubbleY: CGFloat, screen: CGRect, panel: NSWindow)? {
    guard let p = panel, let r = shapeOnScreen() else { return nil }
    let band = model.pill ? model.pillH : model.geo.notchH
    let y = model.pill ? r.maxY - (band + BubbleFit.h) / 2 : frameFor(model.geo).maxY - (band + BubbleFit.h) / 2
    return (r, y, (screen ?? NSScreen.main)?.frame ?? r, p)
  }
  private func shapeChanged() {
    IslandTimers.shared.syncBubble()   // V1.59: the bubble and the stand-up question follow the island
    DayCardWindow.shared.follow()      // Master 1.70: and the day countdown's card
    BigIslandWindow.shared.follow()    // Master 1.60: so does an open Welcome back or workout panel
    SquadIsland.shared.follow()        // Master 1.63: and a G Squad message card
    SiteRulesCard.shared.follow()      // 2.00: and the website rules' card
    ScreenRecIsland.shared.syncPart()  // Master 1.60 (12b): the recording part follows the island
    OrbitIslandHub.shared.follow()     // the docked Orb follows the island's shape (OrbitIsland.swift)
    guard drag?.moving != true else { return }
    let k = shapeOnScreen().map { "\(Int($0.minX.rounded())),\(Int($0.minY.rounded())),\(Int($0.width.rounded())),\(Int($0.height.rounded()))" } ?? "none"
    // V1.55: the cards follow the island (they ignore the hover view themselves). V1.56 hang fix: only when their spot,
    // screen or top right choices really changed, never for a swell, a glow or the hover view (NoteDrop.followKey).
    let follow = NoteDrop.followKey(noteAnchor(), top: model.st.cardsTop)
    if follow != lastFollow { lastFollow = follow; Toast.shared.islandChanged() }
    guard k != lastShape else { return }
    lastShape = k
    rememberRest()   // Master 1.74: the next start's scenes aim at it (startShape)
    IslandGhostBar.shared.islandShape()   // Master 1.80: the grey bar shows where it was, when it is off
    onShape?()
  }

  // ---------- moved anywhere (G Squad) ----------
  /// Where the island was moved to on this Mac: the collapsed pill's centre as a fraction of the screen (0 left or
  /// bottom, 1 right or top), or nil at home (the top centre, around the notch). Kept as fractions so it means the same
  /// spot on any screen size; the pill is always clamped on screen, off the camera (IslandPlace.clamp).
  /// V1.58: island.spot (fractions of the screen). V1.57's island.pos (fractions of a smaller room) is carried over once.
  private(set) var pos: CGPoint?
  static let posKey = "island.spot", legacyPosKey = "island.pos"
  /// A self test copy keeps the spot in memory only (never in the developer's Master settings).
  private var testStore: [Double]?
  private func readPos() -> [Double]? { test ? testStore : UserDefaults.standard.array(forKey: Island.posKey) as? [Double] }
  private func writePos(_ v: [Double]?) {
    if test { testStore = v } else if let v { UserDefaults.standard.set(v, forKey: Island.posKey) } else { UserDefaults.standard.removeObject(forKey: Island.posKey) }
  }
  var moved: Bool { pos != nil }
  private func loadPos() {
    if let a = readPos(), a.count == 2, a.allSatisfy({ $0.isFinite }) {
      pos = CGPoint(x: min(1, max(0, a[0])), y: min(1, max(0, a[1])))
    } else if !test, let a = UserDefaults.standard.array(forKey: Island.legacyPosKey) as? [Double], a.count == 2, a.allSatisfy({ $0.isFinite }) {
      // The V1.57 spot, turned into the same place on screen, so nobody's island moves on the update.
      let (g, _) = IslandGeo.read()
      pos = IslandPlace.fromLegacy(CGPoint(x: a[0], y: a[1]), g, pillW: model.pillW, pillH: model.pillH)
      writePos(pos.map { [Double($0.x), Double($0.y)] })
      UserDefaults.standard.removeObject(forKey: Island.legacyPosKey)
      masterLog("Master island: moved spot carried over from V1.57")
    } else { pos = nil }
    applyFree()
  }
  private func savePos() {
    writePos(pos.map { [Double($0.x), Double($0.y)] })
    onMoved?()
  }
  /// Master > Settings shows whether it is moved (main.swift sendSettings).
  var onMoved: (() -> Void)?
  private func applyFree() {
    let free = pos != nil && model.fs == .off, up = pos.map(IslandPlace.opensUp) ?? false   // over a full screen app: the bar, not the spot
    let layout = movedLayout()
    if model.free != free || model.growUp != up || model.movedLayout != layout {
      withAnimation(anim) { model.free = free; model.growUp = up; model.movedLayout = layout }
    }
  }
  /// The moved panel and its resting anchor on this screen (nil at home).
  private func movedLayout() -> IslandPlace.Layout? { pos.map { IslandPlace.moved($0, model.geo, pillW: model.pillW, pillH: model.pillH) } }
  /// The layout follows screen and pill-size changes without animating the resting anchor.
  private func syncAnchor() {
    guard drag?.moving != true, let layout = movedLayout(), model.movedLayout != layout else { return }
    var t = Transaction(); t.disablesAnimations = true
    withTransaction(t) { model.movedLayout = layout }
  }
  /// The moved pill's room, centre and kept spot, and the panel's frame: IslandPlace.swift.
  func frameFor(_ g: IslandGeo) -> NSRect { IslandPlace.frame(model.fs, g, pos: pos, pillW: model.pillW, pillH: model.pillH) }
  /// Back to the top centre (Mac settings, the Tab list's Edit mode).
  func resetPos() {
    rejoinAfterMove("put back")                     // also when it is already home: put back always mends this
    guard pos != nil else { onMoved?(); return }
    pos = nil
    savePos()
    applyFree()
    animatePlace()
  }
  /// The Tab list entered or left Edit mode.
  func setEditing(_ on: Bool) {
    guard model.editing != on else { return }
    if on { setUp() }
    if on, hiddenUntil != nil { if away != nil { endAway("edit mode") } else { comeBack() } }   // Edit mode shows it to be moved
    withAnimation(anim) { model.editing = on }
    place()
    rejoinAfterMove(on ? "edit mode" : "edit mode done")
  }
  private func animatePlace() {
    guard let p = panel, p.isVisible else { place(); return }
    let f = frameFor(model.geo)
    NSAnimationContext.runAnimationGroup { ctx in
      ctx.duration = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 0 : 0.28
      ctx.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.9, 0.3, 1)
      p.animator().setFrame(f, display: true)
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.32) { [weak self] in self?.place(); self?.refreshMouse() }
  }

  /// A drag that started on the grab line. While it moves the pill follows the pointer (the window server moves the
  /// window, nothing is redrawn); let go and it settles: home when dropped near the top centre, else where it is.
  private struct Drag { var mouse0: NSPoint; var center0: CGPoint; var moving = false; var center: CGPoint }
  private var drag: Drag?
  private var dragEndedAt = Date.distantPast
  /// How far the pointer must move before a press on the line is a drag (less is a click: it hides).
  static let dragStart: CGFloat = 4
  /// Dropped this close to the top centre, it goes home.
  static let homeSnap: CGFloat = 70
  /// The pill's centre lines up with the screen's middle when this close.
  static let centreSnap: CGFloat = 14
  /// Self test: feeds its own pointer positions instead of the real mouse.
  var testMouse: NSPoint?
  private var mouseNow: NSPoint { testMouse ?? NSEvent.mouseLocation }
  func dragEvent(_ e: NSEvent) -> Bool {
    guard let p = panel else { return false }
    switch e.type {
    case .rightMouseDown:
      // V1.58: right click the grey bar (or just round it) for the island's menu. Master: or the day countdown itself.
      guard hiddenUntil == nil, drag?.moving != true else { return false }
      let at = e.locationInWindow, inPanel = CGPoint(x: at.x, y: IslandModel.panelH - at.y)
      guard onDaySpot(inPanel) || model.gripHit()?.insetBy(dx: -6, dy: -6).contains(inPanel) == true else { return false }
      showMenu(e)
      return true
    case .leftMouseDown:
      drag = nil
      guard let h = model.gripHit(), hiddenUntil == nil else { return false }
      let at = e.locationInWindow, inPanel = CGPoint(x: at.x, y: IslandModel.panelH - at.y)
      guard h.insetBy(dx: -4, dy: -4).contains(inPanel) else { return false }
      let r = model.shapeRect()
      let f = Island.unparked(p.frame)
      let c = CGPoint(x: f.minX + r.midX, y: f.maxY - r.minY - (model.pill ? model.pillH / 2 : r.height / 2))
      drag = Drag(mouse0: mouseNow, center0: c, center: c)
      return false                                   // the line's button still hears the press (a click hides)
    case .leftMouseDragged:
      guard var d = drag else { return false }
      let m = mouseNow, dx = m.x - d.mouse0.x, dy = m.y - d.mouse0.y
      if !d.moving {
        guard hypot(dx, dy) >= Island.dragStart else { return true }
        d.moving = true
        hoverTimer?.invalidate(); hoverTimer = nil; enterAt = nil; leaveAt = nil; gripAt = nil
        withAnimation(.easeOut(duration: 0.15)) { model.dragging = true; model.hovering = false; model.gripTip = false; model.popping = nil }
        if !model.free || model.growUp { model.free = true; model.growUp = false }   // the pill, its top edge under the line
      }
      // V1.58: anywhere on the screen up to a small edge, into the corners and the top strip, never on the camera.
      let g = model.geo, pw = model.pillW, ph = model.pillH
      var c = IslandPlace.clamp(CGPoint(x: d.center0.x + dx, y: d.center0.y + dy), g, pillW: pw, pillH: ph)
      if abs(c.x - g.frame.midX) < Island.centreSnap {
        let mid = IslandPlace.clamp(CGPoint(x: g.frame.midX, y: c.y), g, pillW: pw, pillH: ph)
        if mid.y == c.y { c = mid }
      }
      d.center = c
      drag = d
      // The panel stays on the screen; near an edge the pill moves inside it (redrawn only when that changes).
      let l = IslandPlace.layout(c, g, pillH: ph, up: false)
      if model.movedLayout != l { var t = Transaction(); t.disablesAnimations = true; withTransaction(t) { model.movedLayout = l } }
      p.setFrameOrigin(l.frame.origin)
      return true
    case .leftMouseUp:
      guard let d = drag else { return false }
      drag = nil
      guard d.moving else { return false }            // a click: the line's button hides the island
      dragEndedAt = Date()
      drop(d.center)
      // The line's button had the press: it gets its release far away, so it lets go without hiding the island.
      if let up = NSEvent.mouseEvent(with: .leftMouseUp, location: NSPoint(x: -10_000, y: -10_000), modifierFlags: [], timestamp: e.timestamp,
                                     windowNumber: p.windowNumber, context: nil, eventNumber: e.eventNumber, clickCount: 1, pressure: 0) { p.sendEvent(up) }
      return true
    default:
      return false
    }
  }
  /// A self test copy parks every window far to the left (ScreenGuard): its frame as it would be on screen.
  static func unparked(_ r: NSRect) -> NSRect { r.minX < ScreenGuard.parkX / 2 ? r.offsetBy(dx: -ScreenGuard.parkX, dy: 0) : r }
  /// Where a drag let go (the collapsed pill's centre on screen): home near the top centre, else kept there.
  func drop(_ c: CGPoint) {
    let g = model.geo
    let home = CGPoint(x: g.centerX, y: g.frame.maxY - (g.notch ? g.notchH : g.menuH) - 6 - model.pillH / 2)
    if hypot(c.x - home.x, c.y - home.y) < Island.homeSnap {
      // Home: it glides back up and takes the notch again.
      pos = nil
      savePos()
      withAnimation(anim) { model.dragging = false }
      applyFree()
      animatePlace()
      rejoinAfterMove("drag home")
      return
    }
    // Kept where it was let go. In the lower half the pill moves to the window's bottom edge (so it opens upwards) in
    // the same moment the window moves down by as much: on screen it does not move at all.
    pos = IslandPlace.spot(c, g, pillW: model.pillW, pillH: model.pillH)
    savePos()
    model.dragging = false
    let free = true, up = pos.map(IslandPlace.opensUp) ?? false
    var t = Transaction(); t.disablesAnimations = true
    withTransaction(t) { model.free = free; model.growUp = up; model.movedLayout = movedLayout() }
    if let p = panel { p.setFrame(frameFor(g), display: true) }
    place()
    rejoinAfterMove("drag")
  }
  /// The grab line's click hides it, unless that press was the end of a drag.
  private var justDragged: Bool { Date().timeIntervalSince(dragEndedAt) < 0.4 }

  // ---------- the grab line: gone for a while (V1.36; V1.40: 1 minute by default, set in Settings) ----------
  private var outAnim: Animation { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? .easeInOut(duration: 0.18) : .easeIn(duration: 0.22) }
  private var inAnim: Animation { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? .easeInOut(duration: 0.18) : .spring(response: 0.36, dampingFraction: 0.86) }
  /// Fades and slides the island away, then orders its window out: from the click on, the window takes no clicks
  /// (they go straight through to the tab or app behind it), and once it has faded nothing of it is left on screen.
  /// It comes back the same way after hideSeconds. A new state or a tick in the meantime waits for it; a pop (a new
  /// client email, lead reply or finished chat, not muted by Do Not Disturb) or Edit mode brings it back at once.
  func hideForAWhile() {
    guard let p = panel, p.isVisible, hiddenUntil == nil, !model.away, !justDragged, drag?.moving != true else { return }
    fadeAway(p, until: Date().addingTimeInterval(0.25 + hideSeconds))
    hideTimer?.invalidate()
    hideTimer = Timer.scheduledTimer(withTimeInterval: 0.25 + hideSeconds, repeats: false) { [weak self] _ in self?.comeBack() }
  }
  /// Fades and slides the island away and orders its window out (the grab line's click, and the right click menu).
  private func fadeAway(_ p: IslandPanel, until: Date) {
    p.ignoresMouseEvents = true
    hoverTimer?.invalidate(); hoverTimer = nil; enterAt = nil; leaveAt = nil; gripAt = nil
    hiddenUntil = until
    hidAt = Date(); backAt = nil
    withAnimation(outAnim) { model.away = true; model.gripHover = false; model.gripTip = false }
    fxRefresh()   // Master 1.87: the effect stops as it starts to go
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
      guard let self, self.hiddenUntil != nil else { return }
      self.place()                                  // ordered out, the pointer watchers off
      self.model.hovering = false                   // closed behind the scenes, so it comes back as it rests
    }
  }
  private func comeBack() {
    hideTimer?.invalidate(); hideTimer = nil
    guard hiddenUntil != nil else { return }
    hiddenUntil = nil
    waitLeave = true
    place()                                         // ordered in still faded (never over 1Password or Signal, never when off)
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      withAnimation(self.inAnim) { self.model.away = false }
      self.backAt = Date()
      self.refreshMouse()
      self.fxRefresh()   // Master 1.87: the effect moves again once it is back
    }
  }

  // ---------- away from the right click menu (V1.58, IslandAwayCore.swift) ----------
  // Right click the grey bar: Settings, Disappear for this meeting (only while one is on), Disappear for a time. Away
  // until a wall clock time kept in UserDefaults (island.away), so sleep and a restart change nothing; the clock is
  // looked at on a timer (at most every 30 s), on wake, and on every state from the page (which also follows a moved or
  // longer meeting). Back early: Show it now in the island settings or Settings, Dynamic Island ({type:"island:show"}),
  // or Edit mode. News does not bring it back.
  private(set) var away: IslandAway?
  static let awayKey = "island.away", awayMinutesKey = "island.awayMinutes"
  /// Settings in the menu: the island settings window in the Tab list (web views/IslandSettings.tsx), or the
  /// usual Settings on a page from before it.
  static let openSettingsJS = "(window.__psOpenIslandSettings && window.__psOpenIslandSettings()) || (window.__psOpenSettings && window.__psOpenSettings())"
  /// Master > Settings shows that it is away and until when (main.swift sendSettings).
  var onAway: (() -> Void)?
  /// Settings in the right click menu: the Tab list shows with the island settings window open (main.swift).
  var onSettings: (() -> Void)?
  /// End my day early in the right click menu (Master, the developer 23 Dec 2026): the Tab list asks what the sunset button asks (App.openEndDay).
  var onEndDay: (() -> Void)?
  /// Where the day countdown is drawn now, in the panel (DayCountdown.swift DaySpot).
  var daySpots: [UUID: CGRect] = [:]
  private func onDaySpot(_ p: CGPoint) -> Bool { daySpots.values.contains { $0.insetBy(dx: -8, dy: -6).contains(p) } }
  private var awayTimer: Timer?
  /// A state from the unlocked page has come since Master started: until then a meeting's end is the kept one.
  private var pageSpoke = false
  /// The time in the menu: the last one chosen, 30 minutes the first time.
  var awayMinutes: Int {
    get { let m = UserDefaults.standard.integer(forKey: Island.awayMinutesKey); return m > 0 ? IslandAwayCore.clampMinutes(m) : IslandAwayCore.defaultMinutes }
    set { if !test { UserDefaults.standard.set(IslandAwayCore.clampMinutes(newValue), forKey: Island.awayMinutesKey) } }
  }
  private var nowSecs: Double { Date().timeIntervalSince1970 }
  private func saveAway() {
    guard !test else { return }
    if let d = IslandAwayCore.encode(away) { UserDefaults.standard.set(d, forKey: Island.awayKey) } else { UserDefaults.standard.removeObject(forKey: Island.awayKey) }
  }
  /// A kept away from before a restart: still away until its time (never shown in between).
  private func loadAway() {
    guard !test, let a = IslandAwayCore.decode(UserDefaults.standard.data(forKey: Island.awayKey), now: nowSecs) else {
      if !test { UserDefaults.standard.removeObject(forKey: Island.awayKey) }
      return
    }
    away = a
    hiddenUntil = Date(timeIntervalSince1970: a.until)
    model.away = true
    masterLog("Master island: still away after a restart (\(a.kind.rawValue)), back at \(Island.clock(a.until))")
    armAway()
    onAway?()
  }
  static func clock(_ t: Double) -> String { let f = DateFormatter(); f.dateFormat = "HH:mm"; return f.string(from: Date(timeIntervalSince1970: t)) }
  /// Sent away from the right click menu.
  func goAway(_ a: IslandAway) {
    guard let p = panel, drag?.moving != true else { return }
    hideTimer?.invalidate(); hideTimer = nil
    away = a
    saveAway()
    if p.isVisible, hiddenUntil == nil, !model.away { fadeAway(p, until: Date(timeIntervalSince1970: a.until)) }
    else { hiddenUntil = Date(timeIntervalSince1970: a.until); place() }
    masterLog("Master island: away (\(a.kind.rawValue)) until \(Island.clock(a.until))")
    armAway()
    onAway?()
  }
  /// The clock looked at again: still away (its meeting's end followed), or back.
  func checkAway(_ why: String?) {
    guard let a = away else { return }
    switch IslandAwayCore.step(a, now: nowSecs, meets: pageSpoke ? model.st.meets : nil) {
    case .stay(let n):
      if n != a {
        away = n; saveAway(); hiddenUntil = Date(timeIntervalSince1970: n.until)
        masterLog("Master island: its meeting moved, away until \(Island.clock(n.until))")
        onAway?()
      }
      armAway()
    case .back: endAway(why ?? (a.kind == .meeting ? "the meeting ended" : "time is up"))
    }
  }
  private func armAway() {
    awayTimer?.invalidate()
    guard let a = away else { awayTimer = nil; return }
    let wait = max(0.5, min(30, a.until - nowSecs))
    awayTimer = Timer.scheduledTimer(withTimeInterval: wait, repeats: false) { [weak self] _ in self?.checkAway(nil) }
    awayTimer?.tolerance = 0.5
  }
  /// Back from the right click menu's away (its time, its meeting, Show it now, Edit mode).
  private func endAway(_ why: String) {
    guard away != nil else { return }
    away = nil
    saveAway()
    awayTimer?.invalidate(); awayTimer = nil
    masterLog("Master island: back (\(why))")
    if hiddenUntil == nil { hiddenUntil = Date() }
    comeBack()
    onAway?()
  }
  /// Show it now (the island settings, Settings, Dynamic Island): back from any hide at once.
  func showNow() {
    if away != nil { endAway("Show it now") } else if hiddenUntil != nil { comeBack() }
  }

  /// The right click menu on the grey bar. Its words wait for the developer's approval (v158-island-move.md).
  private var menuTarget: IslandMenuTarget?
  private func showMenu(_ e: NSEvent) {
    guard let p = panel, let view = p.contentView else { return }
    let t = IslandMenuTarget()
    menuTarget = t
    let menu = islandMenu(t)
    withAnimation(anim) { model.hovering = false }
    NSMenu.popUpContextMenu(menu, with: e, for: view)
    menuTarget = nil
  }
  /// The menu itself (Master 1.87: on its own so the self test can choose from it without showing it).
  func islandMenu(_ t: IslandMenuTarget) -> NSMenu {
    let menu = NSMenu()
    menu.autoenablesItems = false
    // Master: end the day from the countdown on the island (Settings, Countdown text, Countdown on the island). It only asks: the
    // Tab list opens on the same question as the sunset button.
    if pageSpoke, Features.on(DayCore.feature), let words = DayCore.endWords(model.st.day) {
      let end = NSMenuItem(title: words, action: #selector(IslandMenuTarget.run(_:)), keyEquivalent: "")
      end.target = t
      t.actions[end] = { [weak self, weak t] in t?.chose = "end"; self?.onEndDay?() }
      menu.addItem(end)
      menu.addItem(.separator())
    }
    let settings = NSMenuItem(title: "Settings", action: #selector(IslandMenuTarget.run(_:)), keyEquivalent: "")
    settings.target = t
    // Master 1.87: Settings never sends the island away. Once it is chosen, nothing else from this menu can (IslandMenuTarget.chose).
    t.actions[settings] = { [weak self, weak t] in t?.chose = "settings"; self?.showNow(); self?.onSettings?() }
    menu.addItem(settings)
    menu.addItem(.separator())
    if pageSpoke, let m = IslandAwayCore.current(model.st.meets, now: nowSecs) {
      let meet = NSMenuItem(title: "Disappear for this meeting", action: #selector(IslandMenuTarget.run(_:)), keyEquivalent: "")
      meet.target = t
      t.actions[meet] = { [weak self] in
        guard let self, let a = IslandAwayCore.forMeeting(m, now: self.nowSecs) else { return }
        self.goAway(a)
      }
      menu.addItem(meet)
    }
    if let rec = ScreenRecIsland.shared.menuAction() {   // Master 1.60 (12b): "Start recording", only while screen recording is on
      let it = NSMenuItem(title: rec.title, action: #selector(IslandMenuTarget.run(_:)), keyEquivalent: "")
      it.target = t
      t.actions[it] = rec.run
      menu.addItem(it)
    }
    AudioEditHub.shared.addMenuItem(menu, t)   // Master 1.90: "Edit last recording" (AudioEditorPanel.swift)
    let time = NSMenuItem()
    let v = IslandMinutesView(minutes: awayMinutes) { [weak self] minutes in
      guard let self, t.chose == nil else { return }   // t held here: it runs after the menu has closed
      self.awayMinutes = minutes
      self.goAway(IslandAwayCore.forMinutes(minutes, now: self.nowSecs))
    }
    time.view = v
    menu.addItem(time)
    IslandGhostBar.shared.addIslandItems(to: menu, target: t)   // Master 1.80: Turn off, and Turn off and hide the bar
    return menu
  }

  // ---------- the pointer: clicks only count on the shape ----------
  /// The shape on screen (bottom left origin), a little larger so the edge is easy to hit. Around the notch
  /// it is the notch part and the body part on their own, never the box round both, so the menus and status
  /// icons beside the notch keep every click.
  private func hitRects() -> [NSRect] {
    guard let p = panel else { return [] }
    let screen = { (r: CGRect) in NSRect(x: p.frame.minX + r.minX, y: p.frame.maxY - r.maxY, width: r.width, height: r.height) }
    let r = model.shapeRect()
    if model.pill { return [screen(r).insetBy(dx: -4, dy: -4)] }
    let n = model.notchParts(), W = IslandModel.panelW
    var out = [screen(CGRect(x: (W - n.neckW) / 2 - n.ear, y: 0, width: n.neckW + n.ear * 2, height: n.neckH)).insetBy(dx: -2, dy: 0)]
    if n.bodyH > 0.5 { out.append(screen(CGRect(x: (W - n.bodyW) / 2, y: n.neckH, width: n.bodyW, height: n.bodyH)).insetBy(dx: -4, dy: -4)) }
    return out
  }
  private func startWatching() {
    guard monitors.isEmpty, !test else { return }
    let mask: NSEvent.EventTypeMask = [.mouseMoved, .leftMouseDragged]
    if let g = NSEvent.addGlobalMonitorForEvents(matching: mask, handler: { [weak self] _ in self?.refreshMouse() }) { monitors.append(g) }
    if let l = NSEvent.addLocalMonitorForEvents(matching: mask, handler: { [weak self] e in self?.refreshMouse(); return e }) { monitors.append(l) }
    checkFullScreen()                               // then on space and app changes only (no timer, V1.40)
  }
  private func stopWatching() {
    monitors.forEach(NSEvent.removeMonitor); monitors = []
    hoverTimer?.invalidate(); hoverTimer = nil; enterAt = nil; gripAt = nil
    if model.hovering { model.hovering = false }
    if model.gripHover { model.gripHover = false }
    if model.gripTip { model.gripTip = false }
  }
  /// 2.00: what hangs from the island now (IslandHoldCore.swift).
  private var hold: IslandHoldCore.Hold {
    let kind = IslandQueue.shared.activeKind
    return IslandHoldCore.hold(asks: DayCardWindow.shared.isOpen || SquadIsland.shared.isOpen || BigIslandWindow.shared.isOpen || SiteRulesCard.shared.isOpen || StandAskWindow.shared.isOpen
                                 || IslandCheckIn.shared.isOpen || LullIsland.shared.isOpen || ScreenRecIsland.shared.panel.isOpen || IslandHoldCore.asks(kind: kind),
                               stays: IslandHoldCore.stays(kind: kind) || Toast.shared.islandCardsUp)
  }
  /// 2.00: a card is about to come out: an island that is open under the pointer closes first, so the card hangs from its resting shape and stays there.
  func settle() {
    enterAt = nil
    if model.hovering { withAnimation(anim) { model.hovering = false } }
  }
  /// 2.00: a card's window follows the island, but never from under the pointer that is on it; then it is asked again a moment later.
  func mayMove(_ w: NSWindow, inset: CGFloat, shown: Bool, again: @escaping () -> Void) -> Bool {
    if test || IslandHoldCore.mayMove(card: w.frame.insetBy(dx: inset, dy: inset), pointer: NSEvent.mouseLocation, shown: shown && w.isVisible) { return true }
    let key = ObjectIdentifier(w)
    if askedAgain.insert(key).inserted { DispatchQueue.main.asyncAfter(deadline: .now() + IslandHoldCore.again) { [weak self] in self?.askedAgain.remove(key); again() } }
    return false
  }
  private var askedAgain: Set<ObjectIdentifier> = []
  /// A few comparisons per mouse move. While the pointer is on the island a light timer notices it leave
  /// (the global monitor hears nothing while the island itself takes the events).
  private func refreshMouse() {
    guard let p = panel, p.isVisible, !test, hiddenUntil == nil, drag?.moving != true else { return }
    let at = NSEvent.mouseLocation
    let inside = hitRects().contains { $0.contains(at) }   // V1.59: the timer bubble has its own window, which takes its clicks
    let orb = OrbitIslandHub.shared
    let target = orb.pointerTarget(at, insideIsland: inside)
    let takesMouse = inside || orb.trackingPress
    trackMenuBar(at, onIsland: inside)
    if p.ignoresMouseEvents == takesMouse { p.ignoresMouseEvents = !takesMouse }
    gripPointer(inside ? at : nil)
    if inside {
      leaveAt = nil
      if hoverTimer == nil {
        hoverTimer = Timer.scheduledTimer(withTimeInterval: 0.12, repeats: true) { [weak self] _ in self?.refreshMouse() }
      }
      // Around the notch opens only when the pointer rests on it a moment, so sweeping along the menu bar
      // to a menu or a status icon never throws the island open in its way. The pill opens at once, as before.
      // Just back from hiding under the pointer: it waits for the pointer to leave first.
      if target == .orb || orb.trackingPress || ScreenRecIsland.shared.orbHit(at) { enterAt = nil }   // Master 1.90: nor on the recording orb
      else if !model.hovering && !waitLeave {
        // 2.00: not while a card that asks something hangs from it, and slower over cards that stay (IslandHoldCore.swift).
        if let rest = IslandHoldCore.rest(hold, pill: model.pill, intent: IslandModel.hoverIntent) {
          let t = enterAt ?? Date(); enterAt = t
          if rest == 0 || Date().timeIntervalSince(t) >= rest { enterAt = nil; withAnimation(anim) { model.hovering = true } }
        } else { enterAt = nil }
      } else if model.hovering, hold == .still { settle() }
    } else if waitLeave {
      waitLeave = false; enterAt = nil; hoverTimer?.invalidate(); hoverTimer = nil
    } else if !model.hovering, enterAt != nil {
      enterAt = nil; hoverTimer?.invalidate(); hoverTimer = nil
    } else if model.hovering {
      // A short grace, so a pointer that slips off the edge for a moment does not close it.
      let t = leaveAt ?? Date(); leaveAt = t
      if Date().timeIntervalSince(t) > 0.3 {
        withAnimation(anim) { model.hovering = false }
        hoverTimer?.invalidate(); hoverTimer = nil; leaveAt = nil
      }
    } else { hoverTimer?.invalidate(); hoverTimer = nil }
  }
  /// The pointer on the grab line: a stronger grey at once, the tip after half a second.
  private func gripPointer(_ at: NSPoint?) {
    var on = false
    if let at, let p = panel, let h = model.gripHit() {
      on = NSRect(x: p.frame.minX + h.minX, y: p.frame.maxY - h.maxY, width: h.width, height: h.height).contains(at)
    }
    if on != model.gripHover { withAnimation(.easeOut(duration: 0.15)) { model.gripHover = on } }
    if on {
      let t = gripAt ?? Date(); gripAt = t
      if !model.gripTip && Date().timeIntervalSince(t) >= 0.5 { withAnimation(.easeOut(duration: 0.18)) { model.gripTip = true } }
    } else {
      gripAt = nil
      if model.gripTip { withAnimation(.easeOut(duration: 0.12)) { model.gripTip = false } }
    }
  }

  // ---------- full screen: dim, light up for news; beside the notch on a notched screen (V1.40) ----------
  /// A space or app change, the island coming back, or a screen change: check now, and again as a full screen app
  /// finishes sliding in (a browser's own full screen animation can take a few seconds). No polling.
  private func fullScreenSoon() {
    fsGen += 1
    let gen = fsGen
    checkFullScreen()
    for d in [0.7, 1.6, 3.0] {
      DispatchQueue.main.asyncAfter(deadline: .now() + d) { [weak self] in if self?.fsGen == gen { self?.checkFullScreen() } }
    }
  }
  /// Master itself came to the front (the Tab list, Settings): the space did not change, so the island stays where it is.
  private func appActivated(_ n: Notification) {
    let app = n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
    if app?.processIdentifier == ProcessInfo.processInfo.processIdentifier { return }
    fullScreenSoon()
  }
  /// Window bounds, owner and layer only (never names or pictures; the only names read are those of the menu bar's
  /// own windows at the main menu level), worked out off the main thread. A full screen app covers the whole screen,
  /// or on a screen with a notch everything below the notch's black bar, AND the menu bar is hidden on that screen:
  /// a big ordinary window under a showing menu bar is not full screen (IslandPlace.decide).
  private func checkFullScreen() {
    if let t = testFullScreen { setFullScreen(t ? .whole : .none); return }
    // V1.58: the island may now show over 1Password or Signal (everyone except the developer). The full screen check reads window
    // bounds and logs, so it never runs while one of them is in front: the island keeps the look it had.
    if !IslandRules.lookAtWindows(protectedFront: Protected.front) { return }
    guard shown, let s = screen, let frontApp = NSWorkspace.shared.frontmostApplication else { return }
    let front = frontApp.processIdentifier
    if front == ProcessInfo.processInfo.processIdentifier {           // Master in front: no change of space
      // ...unless Master stepped out of the Dock for a full screen app and is now in front on a desktop (menu bar showing):
      // then its Dock icon and menus come back at once.
      let menuHere = !menuAlwaysInFullScreen && s.frame.maxY - s.visibleFrame.maxY > 4
      setPresence(IslandPlace.presence(fullScreen: fsKind != .none, islandOn: model.st.mode != "off", masterFront: true, menuBarHere: menuHere, now: presence), "Master in front on a desktop")
      return
    }
    let primaryH = NSScreen.screens.first?.frame.height ?? s.frame.height
    let target = IslandPlace.cgRect(s.frame, primaryH: primaryH)
    let inset = s.safeAreaInsets.top
    let reachesTop = s.frame.maxY - s.visibleFrame.maxY <= 4
    let atTop = IslandPlace.pointerAtTop(mouseNow, screen: s.frame, band: max(model.geo.notchH, model.geo.menuH, 24))
    let previous = fsKind
    let menuLevel = Int(CGWindowLevelForKey(.mainMenuWindow))
    let me = ProcessInfo.processInfo.processIdentifier
    DispatchQueue.global(qos: .utility).async { [weak self] in
      let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
      var all: [(pid: Int32, r: CGRect)] = [], bars: [IslandPlace.BarWindow] = []
      for w in list {
        guard let layer = w[kCGWindowLayer as String] as? Int, let b = w[kCGWindowBounds as String] as? [String: CGFloat] else { continue }
        let r = CGRect(x: b["X"] ?? 0, y: b["Y"] ?? 0, width: b["Width"] ?? 0, height: b["Height"] ?? 0)
        if layer == menuLevel { bars.append(IslandPlace.BarWindow(bounds: r, name: w[kCGWindowName as String] as? String)); continue }
        guard layer == 0, let pid = w[kCGWindowOwnerPID as String] as? Int32 else { continue }
        all.append((pid, r))
      }
      // The app in front on the island's own screen (the list runs front to back): with a second display, the app the
      // user clicked on the other screen is not the one in full screen under the island. Else the front app, as before.
      let here = all.first { $0.pid != me && $0.r.width > 40 && $0.r.height > 40 && $0.r.intersection(target).width * $0.r.intersection(target).height > $0.r.width * $0.r.height / 2 }?.pid ?? front
      let wins = all.filter { $0.pid == here }.map(\.r)
      let shape = IslandPlace.kind(wins, screen: target, inset: inset)
      let menu = IslandPlace.menuBar(bars, screen: target, visibleReachesTop: reachesTop)
      let kind = IslandPlace.decide(shape, menu: menu, pointerAtTop: atTop, previous: previous)
      DispatchQueue.main.async {
        guard let self else { return }
        if kind != self.fsKind { masterLog("Master island: full screen \(kind) (window \(shape), menu bar \(menu))") }
        self.setFullScreen(kind)
      }
    }
  }
  /// Self test: the dim over a full screen app as on a screen without a notch (the bar is checked on its own).
  var testNoBar = false
  private func setFullScreen(_ k: FsKind) {
    fsKind = k
    let on = k != .none
    if !on { menuDown = false }
    if model.fullScreen != on { withAnimation(.easeInOut(duration: 0.4)) { model.fullScreen = on } }
    // The root cause of the island vanishing over full screen apps (IslandPlace.swift): out of the Dock while one is in
    // front, so macOS draws the island there at all. Just arrived: it fades in where it was, then glides.
    let arrived = setPresence(IslandPlace.presence(fullScreen: on, islandOn: model.st.mode != "off", masterFront: false, menuBarHere: false, now: presence),
                              on ? "a full screen app is in front" : "full screen ended")
    if arrived { DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { [weak self] in self?.applyFullScreen() } }
    else { applyFullScreen() }
  }

  /// In the Dock or out of it. Out: the island is put on the full screen Space at once (cleared and set behaviour,
  /// ordered out and straight back in, never key, Master never activates) and fades in where it was. Back in: the Dock
  /// icon and menus return; the island is on the desktop already. True when it just went over a full screen app.
  /// Never in a self test copy (always a background app, ScreenGuard).
  @discardableResult private func setPresence(_ want: IslandPlace.Presence, _ why: String) -> Bool {
    guard want != presence, !test else { return false }
    presence = want
    switch want {
    case .overFullScreen:
      NSApp.setActivationPolicy(.accessory)
      masterLog("Master island: out of the Dock while \(why), so it shows over it")
      guard let p = panel, p.isVisible else { return false }
      let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
      p.alphaValue = 0
      p.collectionBehavior = []
      p.collectionBehavior = IslandPlace.spaces
      p.orderOut(nil)
      p.orderFrontRegardless()
      NSAnimationContext.runAnimationGroup { ctx in
        ctx.duration = calm ? 0.15 : 0.32
        ctx.timingFunction = CAMediaTimingFunction(name: .easeOut)
        p.animator().alphaValue = 1
      }
      DispatchQueue.main.async { Toast.shared.islandChanged() }   // the cards come from it here too
      return true
    case .dock:
      NSApp.setActivationPolicy(.regular)
      masterLog("Master island: back in the Dock (\(why))")
      if let p = panel, p.alphaValue < 1 { p.alphaValue = 1 }
      followSpace("back in the Dock")
      return false
    }
  }
  /// The macOS setting that keeps the menu bar showing in full screen: then the black bar is the menu bar itself,
  /// so the island stays as it was (below it, dimmed).
  private var menuAlwaysInFullScreen: Bool {
    UserDefaults.standard.persistentDomain(forName: UserDefaults.globalDomain)?["AppleMenuBarVisibleInFullscreen"] as? Bool == true
  }
  /// In the bar, dropped below the menu bar, or as before. Outside full screen, and on screens without a notch, as before
  /// (the moved spot included). Since V1.44 an app over the whole screen goes to the bar too, not just one below it.
  private var lastBarWhyNot = ""
  private func applyFullScreen() {
    let notch = model.geo.notch && !testNoBar, always = menuAlwaysInFullScreen
    let want = IslandPlace.place(fsKind, notch: notch, menuAlways: always, menuDown: menuDown, move: model.st.fsMove)
    // V1.58: one line saying why it is not in the top bar over a full screen app, so a report like "it sits just below
    // the black strip" shows the reason in ps.log.
    let why = IslandPlace.barWhyNot(fsKind, notch: notch, menuAlways: always, move: model.st.fsMove) ?? ""
    if why != lastBarWhyNot { lastBarWhyNot = why; if !why.isEmpty { masterLog("Master island: full screen, not in the top bar: \(why)") } }
    guard model.fs != want else { return }
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    // The shape morphs (the notch or pill into the bar's capsule and back) on a soft spring while the window glides.
    withAnimation(calm ? .easeInOut(duration: 0.18) : .spring(response: 0.55, dampingFraction: 0.82)) {
      model.fs = want; if want != .off { model.hovering = false }
    }
    applyFree()
    glidePlace()
  }
  /// The developer: "make it so the dynamic island does a fancy animation so it moves itself up to the top left of the screen
  /// instead". The window glides on a long, soft ease out (fast away, a slow settle) while the shape leans into the
  /// move, wider and a touch flatter, then springs back with a little wobble as it lands. Back the same way when full
  /// screen ends, to its place or its moved spot. Reduce motion: a quick fade across, no travel.
  private var glideEnds = Date.distantPast
  private func glidePlace() {
    guard let p = panel, p.isVisible, drag?.moving != true else { place(); return }
    let f = frameFor(model.geo)
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    let g = IslandPlace.glide(from: p.frame, to: f, reduceMotion: calm)
    glideEnds = Date().addingTimeInterval(g.duration)
    if calm {
      NSAnimationContext.runAnimationGroup({ ctx in ctx.duration = g.duration / 2; p.animator().alphaValue = 0 }, completionHandler: {
        p.setFrame(f, display: true)
        NSAnimationContext.runAnimationGroup { ctx in ctx.duration = g.duration / 2; p.animator().alphaValue = 1 }
      })
    } else {
      if g.stretch != 0 { withAnimation(.easeOut(duration: 0.16)) { model.travel = g.stretch } }
      NSAnimationContext.runAnimationGroup { ctx in
        ctx.duration = g.duration
        ctx.timingFunction = CAMediaTimingFunction(controlPoints: g.curve[0], g.curve[1], g.curve[2], g.curve[3])
        p.animator().setFrame(f, display: true)
      }
      if g.stretch != 0 {
        DispatchQueue.main.asyncAfter(deadline: .now() + g.duration * 0.42) { [weak self] in
          withAnimation(.spring(response: 0.42, dampingFraction: 0.55)) { self?.model.travel = 0 }
        }
      }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + g.duration + 0.05) { [weak self] in self?.place(); self?.refreshMouse() }
  }
  /// The menu bar slides down over the black bar when the pointer reaches the top of the screen, and back up once the
  /// pointer leaves it. Read from the pointer, which the island already watches (no window list, no timer).
  private func trackMenuBar(_ at: NSPoint, onIsland: Bool) {
    guard fsKind != .none, let s = screen else { return }
    let across = at.x >= s.frame.minX && at.x <= s.frame.maxX
    let down: Bool
    if !menuDown { down = across && at.y >= s.frame.maxY - 1 }
    else { down = onIsland || (across && at.y >= s.frame.maxY - max(model.geo.notchH, 24) - 2) }
    if down != menuDown { menuDown = down; applyFullScreen() }
  }

  // ---------- answers ----------
  private func tick(_ t: IslandTask) {
    withAnimation(anim) { model.ticked = t; model.tickedAt = Date() }
    if !test { NSHapticFeedbackManager.defaultPerformer.perform(.levelChange, performanceTime: .now) }
    TickSound.shared.taskTicked(t.id)   // Master 1.87: the Tab list's tick sound with the green tick (TickSound.swift)
    onAction?("tick", t.id)
    // "Done" for a moment, then Undo until 5 s have passed, then gone.
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.45) { [weak self] in self?.model.objectWillChange.send() }
    DispatchQueue.main.asyncAfter(deadline: .now() + 5.05) { [weak self] in
      guard let self, self.model.ticked?.id == t.id else { return }
      withAnimation(self.anim) { self.model.ticked = nil }
      self.place()
    }
  }
  private func untick() {
    guard let t = model.ticked, model.undoable else { return }
    TickSound.shared.taskUnticked(t.id)
    onAction?("untick", t.id)
    withAnimation(anim) { model.ticked = nil }
  }
  /// Master 1.61: set by main.swift; brings the Tab list up and tells its page which email panel row to open.
  var onOpenMail: ((String) -> Void)?
  private func openMail(_ via: String) {
    guard IslandMailOpen.kinds.contains(via) else { return }
    if test { testOpened.append("master:mail:" + via) } else { onOpenMail?(via) }
    if model.popping != nil { popTimer?.invalidate(); withAnimation(anim) { model.popping = nil } }
  }
  private func open(_ u: String?) {
    guard let s = Toast.openable(u), let url = URL(string: s) else { return }
    if test { testOpened.append(s) } else { NSWorkspace.shared.open(url) }
    if model.popping != nil { popTimer?.invalidate(); withAnimation(anim) { model.popping = nil } }
  }

  // ---------- self test (fictional tasks and mail only) ----------
  /// Feeds states straight in, checks what the island does, and saves pictures of its looks.
  func selfTest(_ dir: String, _ done: @escaping () -> Void) {
    var r: [(String, Bool)] = []
    var got: [String] = []
    let keep = onAction
    testing = true
    testHide = 5                                    // the grip checks time a 5 second hide; the page's own time is checked below
    onAction = { a, id in got.append("\(a):\(id)") }
    popSeconds = 1.2
    func later(_ s: Double, _ f: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: f) }
    func base(_ x: [String: Any] = [:]) -> [String: Any] {
      var d: [String: Any] = ["mode": "notch", "private": false, "task": ["id": "t1", "title": "Send Lumi Botanics the homepage draft", "dim": false],
                              "more": 1, "tasks": [["id": "t1", "title": "Send Lumi Botanics the homepage draft"], ["id": "t2", "title": "Invoice Northwind Silk for October"]],
                              "mail": 2, "leads": 1, "event": NSNull()]
      x.forEach { d[$0.key] = $0.value }
      return d
    }
    let realGeo = IslandGeo.read().0
    var notchGeo = realGeo
    if !notchGeo.notch { notchGeo.notch = true; notchGeo.notchW = 185; notchGeo.notchH = 32; notchGeo.centerX = notchGeo.frame.midX }
    @discardableResult func picture(_ name: String, notch: Bool) -> NSBitmapImageRep? {
      let m = IslandModel()
      m.st = model.st; m.hovering = model.hovering; m.popping = model.popping; m.ticked = model.ticked; m.tickedAt = model.tickedAt; m.fullScreen = model.fullScreen; m.fs = model.fs; m.glowing = model.glowing
      m.gripHover = model.gripHover; m.gripTip = model.gripTip; m.free = model.free; m.growUp = model.growUp; m.editing = model.editing
      m.fxAt = model.fxAt   // Master 1.87: the effect's frame at that moment
      m.geo = notch ? notchGeo : { var g = notchGeo; g.notch = false; return g }()
      let side = (IslandModel.panelW - m.geo.notchW) / 2
      let v = ZStack(alignment: .top) {
        LinearGradient(colors: [Color(red: 0.36, green: 0.55, blue: 0.86), Color(red: 0.93, green: 0.62, blue: 0.48)], startPoint: .topLeading, endPoint: .bottomTrailing)
        Color(white: 0.96).frame(height: m.geo.notchH)                            // the menu bar
        // Fictional menus and status icons right up to the notch, to show what each look leaves visible.
        HStack(spacing: 0) {
          Text("Edit   View   Window   Help").font(.system(size: 13, weight: .medium)).foregroundColor(.black.opacity(0.85)).lineLimit(1).fixedSize()
            .frame(width: side - 10, alignment: .trailing)
          Color.clear.frame(width: m.geo.notchW + 20)
          Text("●  ◐  ▲  Wed 4 Nov  21:30").font(.system(size: 12.5, weight: .medium)).foregroundColor(.black.opacity(0.85)).lineLimit(1).fixedSize()
            .frame(width: side - 10, alignment: .leading)
        }.frame(height: m.geo.notchH)
        if notch { IslandShape(top: 0, bottom: 10).fill(Color.black).frame(width: m.geo.notchW, height: m.geo.notchH) }   // the camera
        IslandView(m: m)
      }.frame(width: IslandModel.panelW, height: IslandModel.panelH)
      // Drawn in a parked test window of its own (ImageRenderer opens a window of its own that the screen check catches).
      let pw = IslandPanel(contentRect: NSRect(x: 0, y: 0, width: IslandModel.panelW, height: IslandModel.panelH), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
      pw.alphaValue = 0
      let host = NSHostingView(rootView: v)
      host.frame = NSRect(x: 0, y: 0, width: IslandModel.panelW, height: IslandModel.panelH)
      pw.contentView = host
      host.layoutSubtreeIfNeeded()
      let rep0 = host.bitmapImageRepForCachingDisplay(in: host.bounds)
      if let rep0 { host.cacheDisplay(in: host.bounds, to: rep0) }
      pw.contentView = nil
      if let rep = rep0, let png = rep.representation(using: .png, properties: [:]) {
        try? png.write(to: URL(fileURLWithPath: "\(dir)/\(name).png")); print("saved", "\(dir)/\(name).png")
      } else { print("island picture failed", name) }
      return rep0
    }
    /// The colour at a point of a picture (top left origin, in points), as 0 to 255 sRGB. The raw pixel is read in
    /// the picture's own colour space (the screen's, Display P3 on the M4) and converted from that: colorAt alone
    /// converted it wrongly (a lighter colour than was painted).
    func pixel(_ rep: NSBitmapImageRep?, _ x: CGFloat, _ y: CGFloat) -> [Int]? {
      guard let rep, rep.samplesPerPixel >= 3, rep.bitsPerSample == 8 else { return nil }
      var raw = [Int](repeating: 0, count: max(4, rep.samplesPerPixel))
      rep.getPixel(&raw, atX: Int(x * CGFloat(rep.pixelsWide) / IslandModel.panelW), y: Int(y * CGFloat(rep.pixelsHigh) / IslandModel.panelH))
      var comps: [CGFloat] = raw.prefix(3).map { CGFloat($0) / 255 } + [1]
      guard let c = NSColor(colorSpace: rep.colorSpace, components: &comps, count: 4).usingColorSpace(.sRGB) else { return nil }
      return [c.redComponent, c.greenComponent, c.blueComponent].map { Int(($0 * 255).rounded()) }
    }
    func near(_ a: [Int]?, _ hex: String, _ tol: Int = 10) -> Bool {
      guard let a, hex.count == 7, let n = Int(hex.dropFirst(), radix: 16) else { return false }
      return zip(a, [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]).allSatisfy { abs($0 - $1) <= tol }
    }

    update(base(["mail": 0, "leads": 0, "task": NSNull(), "tasks": [], "more": 0, "mode": "notch"]))
    r.append(("empty-hides", panel?.isVisible != true))
    update(base())
    r.append(("shows-task", panel?.isVisible == true && model.st.task?.title == "Send Lumi Botanics the homepage draft" && model.st.mail == 2 && model.st.leads == 1))
    r.append(("never-key", panel?.isKeyWindow == false && panel?.canBecomeKey == false && !NSApp.isActive))
    picture("island-notch-idle", notch: true)
    model.hovering = true
    picture("island-notch-open", notch: true)
    model.hovering = false
    // Checks on what comes in: counts capped, links only to Gmail or Instantly, long titles cut.
    let bad = IslandState.from(base(["mail": 500, "leads": -3, "task": ["id": "t9", "title": String(repeating: "x", count: 900)],
                                     "event": ["id": "e0", "kind": "mail", "title": "Fictional", "sub": "", "url": "https://evil.example/x"]]))
    r.append(("validates", bad.mail == 99 && bad.leads == 0 && bad.task?.title.count == 200 && bad.event?.url == nil))
    // The hide time from Settings (V1.40): 1 minute unless set, kept within 5 s and 1 hour, whole seconds.
    let hideIn: [Any?] = [nil, 30, 300, 2, 99999, 12.6, "x"]
    let hides = hideIn.map { v -> Double in IslandState.from(base(v.map { ["hide": $0] } ?? [:])).hide }
    r.append(("hide-time-from-settings", hides == [60, 30, 300, 5, 3600, 13, 60] && IslandState.hideText(60) == "1 minute" && IslandState.hideText(150) == "2 minutes 30 seconds"))
    update(base(["event": ["id": "e1", "kind": "mail", "title": "Jane just sent an email", "sub": "Northwind Silk · Homepage draft", "url": "https://mail.google.com/mail/?authuser=test#all/abc"]]))
    let popped = model.popping?.id == "e1" && model.expanded
    picture("island-notch-email", notch: true)
    later(1.6) {
      let closed = self.model.popping == nil
      self.update(base(["event": ["id": "e1", "kind": "mail", "title": "Jane just sent an email", "sub": "Again", "url": "https://mail.google.com/"]]))
      r.append(("event-pops-then-closes", popped && closed))
      r.append(("same-event-no-pop", self.model.popping == nil))
      // A full screen app: dim, a new reply lights it up and pops it, then dim again.
      self.testNoBar = true; self.testFullScreen = true; self.checkFullScreen()
      let dim = self.model.opacity < 0.5
      self.update(base(["event": ["id": "e2", "kind": "lead", "title": "Lena replied in Instantly", "sub": "example.com · Quick question", "url": "https://app.instantly.ai/app/unibox"]]))
      let lit = self.model.opacity == 1 && self.model.popping?.kind == "lead"
      picture("island-notch-reply", notch: true)
      self.open(self.model.popping?.url)
      r.append(("click-opens-instantly-only", self.testOpened == ["https://app.instantly.ai/app/unibox"] && self.model.popping == nil))
      later(1.5) {
        r.append(("fullscreen-dims-news-lights-up", dim && lit && self.model.opacity < 0.5))
        self.testFullScreen = false; self.checkFullScreen(); self.testNoBar = false
        // Tick, then Undo inside 5 s.
        self.tick(IslandTask(id: "t1", title: "Send Lumi Botanics the homepage draft"))
        picture("island-notch-done", notch: true)
        self.untick()
        r.append(("tick-and-undo", got == ["tick:t1", "untick:t1"]))
        r += TickSound.shared.selfCheck(tick: { self.tick(IslandTask(id: $0, title: "Send Lumi Botanics the homepage draft")) }, untick: { self.untick() })   // Master 1.87
        // Nothing working: the next Priority 1 task, dimmed.
        self.update(base(["task": ["id": "p1", "title": "Renew the domain", "dim": true], "tasks": [], "more": 0]))
        r.append(("next-p1-dimmed", self.model.st.task?.dim == true))
        picture("island-notch-nextup", notch: true)
        // Private mode: only what the page sends ("Working"), counts without names.
        self.update(base(["private": true, "task": ["id": "t1", "title": "Working"], "tasks": [["id": "t1", "title": "Working"]], "more": 0]))
        r.append(("private-shows-only-given", self.model.st.task?.title == "Working"))
        // The pill below the notch, and no notch at all.
        self.update(base(["mode": "pill"]))
        r.append(("pill-mode", self.model.pill && self.panel?.isVisible == true))
        picture("island-pill-idle", notch: true)
        self.model.hovering = true
        picture("island-pill-open", notch: true)
        self.model.hovering = false
        picture("island-nonotch", notch: false)
        // The looks (the developer, 4 Nov 2026): every pill look and every around the notch look, collapsed and open.
        let looksOk = IslandState.from(["mode": "pill", "pill": ["style": "solid", "bg": "#1d2b53", "fg": "#ffffff", "glass": 0.7, "edge": "#ff0000"],
                                        "notch": ["style": "wings", "accent": "url(x)"]])
        r.append(("looks-parsed", looksOk.pillLook.style == "solid" && looksOk.pillLook.glass == 0 && looksOk.pillLook.edge == nil
                  && looksOk.notchLook.style == "drop" && looksOk.notchLook.accent == NotchTones().accent && IslandState.from([:]).pillLook == PillTones()))
        for (name, t) in IslandLookFixtures.list("pill") {
          self.update(base(["mode": "pill", "pill": t]))
          picture("look-pill-\(name)", notch: true)
          if name.hasPrefix("classic") || name.hasPrefix("solid-yellow") || name.hasPrefix("glass-blue") || name.hasPrefix("compact-solid") {
            self.model.hovering = true; picture("look-pill-\(name)-open", notch: true); self.model.hovering = false
          }
        }
        // Around the notch stays clear of the menus: in the menu bar it is no wider than the notch (Slim: its two small wings).
        var clear = true
        for (name, t) in IslandLookFixtures.list("notch") {
          self.update(base(["mode": "notch", "notch": t]))
          let m2 = IslandModel(); m2.st = self.model.st; m2.geo = notchGeo
          let p = m2.notchParts(), inBar = p.neckW + p.ear * 2
          clear = clear && inBar <= notchGeo.notchW + (m2.notchStyle == "slim" ? IslandModel.slimWing * 2 + 14 : 0.5) && m2.shapeRect().minY == 0
          picture("look-notch-\(name)", notch: true)
          self.model.hovering = true; picture("look-notch-\(name)-open", notch: true); self.model.hovering = false
        }
        r.append(("notch-looks-clear-of-menus", clear))
        // A Background around the notch (V1.36): the drop's body is painted in the chosen colour, the camera notch
        // stays black and fades into it just below the notch (darker than the fill 3 points down, the fill itself
        // 8 points down), and with no Background the body is black exactly as before.
        var fillOk = true, fillInfo: [String] = []
        for (name, t) in IslandLookFixtures.list("notch") where name.hasPrefix("drop") {
          self.update(base(["mode": "notch", "notch": t]))
          let m2 = IslandModel(); m2.st = self.model.st; m2.geo = notchGeo
          let rect = m2.shapeRect(), body = m2.notchParts()
          let rep = picture("fill-\(name)", notch: true)
          // In the body beside the notch, below the menu bar, clear of the words (they start 12 points in) and the curve.
          let side = pixel(rep, (IslandModel.panelW - body.bodyW) / 2 + 5, rect.minY + body.neckH + body.bodyH - 6)
          let cam = pixel(rep, IslandModel.panelW / 2, notchGeo.notchH / 2)
          let want = (t["fill"] as? String) ?? "#000000"
          let fade = pixel(rep, IslandModel.panelW / 2, notchGeo.notchH + 3), past = pixel(rep, IslandModel.panelW / 2, notchGeo.notchH + IslandModel.notchBlend + 2)
          let blends = t["fill"] is String ? (fade.map { $0.reduce(0, +) } ?? 999) < (past.map { $0.reduce(0, +) } ?? 0) - 12 && near(past, want) : near(fade, "#000000", 6)
          let ok = near(side, want) && near(cam, "#000000", 6) && blends && (t["fill"] == nil || t["fill"] is NSNull || self.model.st.notchLook.fillHex == want)
          fillOk = fillOk && ok
          fillInfo.append("\(name):\(side.map { $0.map(String.init).joined(separator: ",") } ?? "none")")
        }
        r.append(("notch-fill-painted", fillOk))
        print("ISLAND FILL:", fillInfo.joined(separator: " "))
        // No notch (the M1): around the notch shows as the pill, in the pill's own look, under the menu bar.
        self.update(base(["mode": "notch", "notch": ["style": "slim"], "pill": IslandLookFixtures.list("pill").first { $0.0 == "glow-pink" }?.1 ?? [:]]))
        let m3 = IslandModel(); m3.st = self.model.st; m3.geo = { var g = notchGeo; g.notch = false; return g }()
        r.append(("nonotch-uses-pill-look", m3.pill && m3.st.pillLook.style == "glow" && m3.shapeRect().minY == m3.geo.menuH + 6))
        picture("look-nonotch-glow", notch: false)
        self.fxChecks(base, notchGeo: notchGeo, picture: picture) { r += $0 }
        func rest() { self.moveCheck(base, picture: { picture($0, notch: true) }) { got in r += got; self.fxAwayChecks(base) { r += $0; self.fxCpu(base) { r += $0; self.fitCheck(base, dir) { r += $0; restOn() } } } } }
        func restOn() {
        // 1Password or Signal in front (V1.58, BuildRules.swift): the developer's account, gone; everyone else's, it stays.
        // Off: gone.
        self.update(base())
        let wasAccount = BuildRules.testAccount
        BuildRules.testAccount = true
        Protected.simulate(front: true, signal: false)
        let hid = self.panel?.isVisible != true
        Protected.simulate(front: false, signal: false)
        r.append(("red:protected-hides", hid && self.panel?.isVisible == true))
        BuildRules.testAccount = false
        self.rulesChanged()
        Protected.simulate(front: true, signal: true)
        let stays = self.panel?.isVisible == true
        Protected.simulate(front: false, signal: false)
        r.append(("public:protected-stays", stays && self.panel?.isVisible == true))
        BuildRules.testAccount = wasAccount
        self.rulesChanged()
        self.update(base(["mode": "off"]))
        r.append(("off-hides", self.panel?.isVisible != true))
        r.append(("still-not-key", self.panel?.isKeyWindow == false && !NSApp.isActive))
        print("ISLAND CHECK:", r.map { "\($0.0)=\($0.1 ? "ok" : "FAIL")" }.joined(separator: " "),
              "notch=\(realGeo.notch ? "\(Int(realGeo.notchW))x\(Int(realGeo.notchH))" : "none")", "page-states=\(self.pageStates) (info)")
        self.onAction = keep
        self.testing = false
        self.testHide = nil
        self.testFullScreen = nil
        self.popSeconds = 10
        IslandCheckIn.selfTest(dir) { done() }   // Master 1.87: the check-ins out of the island (IslandCheckInSelfTest.swift)
        }
        // ---------- the grab line (V1.36, the developer 6 Nov 2026): a grey line at the top centre; a click hides the island
        // and its window for 5 seconds, then it comes back ----------
        // The same greys as the page (tests/islandlook.test.ts, "the grab line's greys match the Mac's table").
        func gp(_ t: [String: Any]) -> String { let x = PillTones.from(t); return "\(x.grip),\(x.gripHi)" }
        func gn(_ fill: String?) -> String { let x = NotchTones.from(["style": "drop", "fill": fill.map { $0 as Any } ?? NSNull()]); return "\(x.grip),\(x.gripHi)" }
        let table = [gp(["style": "classic", "bg": "#000000", "bg2": "#000000"]) == "100,137",
                     gp(["style": "solid", "bg": "#f4f1ea", "bg2": "#f4f1ea"]) == "128,91",
                     gp(["style": "solid", "bg": "#ff2e3e", "bg2": "#ff2e3e"]) == "49,0",
                     gp(["style": "glass", "bg": "#254a99", "bg2": "#254a99", "glass": 0.8]) == "216,255",
                     gp(["style": "gradient", "bg": "#376fe6", "bg2": "#204085"]) == "225,255",
                     gn(nil) == "100,137", gn("#f4f1ea") == "59,16", gn("#5b1a2e") == "134,177"]
        r.append(("grip-tones-match-page", !table.contains(false)))
        // Painted at the top centre, in its grey, standing out from the island right beside it, with a clear gap below
        // it before anything else (the words start lower down).
        var gripOk = true, gripInfo: [String] = []
        let cases: [(String, [String: Any], Bool, Int)] = [
          ("notch-drop", ["mode": "notch"], true, 100),
          ("notch-drop-cream", ["mode": "notch", "notch": ["style": "drop", "fill": "#f4f1ea", "fg": "#121216", "dim": "#55555a"]], true, 59),
          ("pill-classic", ["mode": "pill"], true, 100),
          ("pill-solid-cream", ["mode": "pill", "pill": ["style": "solid", "bg": "#f4f1ea", "bg2": "#f4f1ea", "fg": "#121216", "dim": "#55555a"]], true, 128),
          ("pill-compact-red", ["mode": "pill", "pill": ["style": "solid", "size": "compact", "bg": "#ff2e3e", "bg2": "#ff2e3e", "fg": "#121216", "dim": "#3a0a10"]], true, 49),
          ("nonotch-classic", ["mode": "notch"], false, 100)]
        for (name, st, notch, grey) in cases {
          self.update(base(st))
          let m2 = IslandModel(); m2.st = self.model.st; m2.geo = notch ? notchGeo : { var g = notchGeo; g.notch = false; return g }()
          guard let c = m2.gripCenter() else { gripOk = false; gripInfo.append("\(name):none"); continue }
          let top = m2.pill ? m2.shapeRect().minY : m2.geo.notchH
          let placed = abs(c.x - IslandModel.panelW / 2) < 0.5 && c.y - top >= 3 && c.y - top <= 6
          let rep = picture("grip-\(name)", notch: notch)
          let line = pixel(rep, c.x, c.y), beside = pixel(rep, c.x - 24, c.y)
          let below = pixel(rep, c.x, c.y + 2.5), belowSide = pixel(rep, c.x - 24, c.y + 2.5)
          let hex = String(format: "#%02x%02x%02x", grey, grey, grey)
          let shows = near(line, hex, 12) && (line.flatMap { l in beside.map { b in IslandGrip.contrast(l.map(Double.init), b.map(Double.init)) } } ?? 0) >= 3
          let gap = zip(below ?? [], belowSide ?? [999, 999, 999]).allSatisfy { abs($0 - $1) <= 14 }
          let ok = placed && shows && gap
          gripOk = gripOk && ok
          gripInfo.append("\(name):\(ok ? "ok" : "FAIL") line=\(line.map { $0.map(String.init).joined(separator: ",") } ?? "none") beside=\(beside.map { $0.map(String.init).joined(separator: ",") } ?? "none") at=\(Int(c.y - top))")
        }
        r.append(("grip-painted-top-centre", gripOk))
        print("ISLAND GRIP:", gripInfo.joined(separator: " "))
        // Slim and Halo have no body under the notch until they open: the line shows once they do.
        var slimOk = true
        for style in ["slim", "halo"] {
          self.update(base(["mode": "notch", "notch": ["style": style]]))
          let m2 = IslandModel(); m2.st = self.model.st; m2.geo = notchGeo
          let shut = m2.gripCenter() == nil
          m2.hovering = true
          slimOk = slimOk && shut && m2.gripCenter() != nil
        }
        r.append(("grip-slim-halo-when-open", slimOk))
        self.update(base(["mode": "notch"]))
        self.model.hovering = true; self.model.gripHover = true; self.model.gripTip = true
        picture("island-grip-hover", notch: true)
        self.model.hovering = false; self.model.gripHover = false; self.model.gripTip = false
        // Real clicks through the island's own window (parked off screen in a test copy), where the pointer would
        // put them: the tick still ticks (the line takes nothing from it), the line hides the island.
        self.update(base())
        func click(_ at: CGPoint, _ f: @escaping () -> Void) {
          guard let p = self.panel else { f(); return }
          p.ignoresMouseEvents = false                // as with the pointer on the island
          let inWin = NSPoint(x: at.x, y: IslandModel.panelH - at.y)
          func ev(_ t: NSEvent.EventType) -> NSEvent? {
            NSEvent.mouseEvent(with: t, location: inWin, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: p.windowNumber,
                               context: nil, eventNumber: 61, clickCount: 1, pressure: t == .leftMouseUp ? 0 : 1)
          }
          // Both go through the app's own event queue, so a button that tracks the mouse after the press still gets its release.
          if let d = ev(.leftMouseDown), let u = ev(.leftMouseUp) { NSApp.postEvent(d, atStart: false); NSApp.postEvent(u, atStart: false) }
          later(0.2) { f() }
        }
        /// The island's window in the window server's list of windows on screen, if it is there (alpha, layer, bounds).
        func listing() -> String? {
          guard let n = self.panel?.windowNumber else { return nil }
          let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
          return list.first { ($0[kCGWindowNumber as String] as? Int) == n }.map { w in
            "alpha=\(w[kCGWindowAlpha as String] ?? "?") layer=\(w[kCGWindowLayer as String] ?? "?") bounds=\((w[kCGWindowBounds as String] as? [String: Any]).map { "\($0["X"] ?? 0),\($0["Y"] ?? 0) \($0["Width"] ?? 0)x\($0["Height"] ?? 0)" } ?? "?")"
          }
        }
        func listed() -> Bool { listing() != nil }
        let tickAt: CGPoint = {
          let rr = self.model.shapeRect()
          if self.model.pill { return CGPoint(x: rr.maxX - 12 - self.model.pillH * 0.3, y: rr.minY + self.model.pillH / 2) }
          return CGPoint(x: (IslandModel.panelW + self.model.notchParts().bodyW) / 2 - 12 - 9, y: self.model.geo.notchH + 15)
        }()
        let before = got.count
        click(tickAt) {
          let ticked = got.count == before + 1 && got.last == "tick:t1" && self.hiddenUntil == nil
          self.untick()
          r.append(("grip-leaves-tick", ticked))
          let wasListed = listed() && self.panel?.isVisible == true
          guard let gc = self.model.gripCenter() else { r.append(("grip-click-hides", false)); r.append(("grip-back-after-5s", false)); rest(); return }
          let sent = got.count
          click(gc) {
            let going = self.hiddenUntil != nil && self.model.away && self.panel?.ignoresMouseEvents == true && got.count == sent
            later(0.45) {
              let out = self.panel?.isVisible != true, early = listing(), deaf = self.panel?.ignoresMouseEvents == true
              // A new state while it is away does not bring it back early.
              self.update(base(["more": 3]))
              let stays = self.panel?.isVisible != true
              later(1.5) {
                // By now the window server has it off its list of windows on screen too (nothing left to catch a click).
                let late = listing()
                let gone = out && late == nil && deaf && self.panel?.isVisible != true
                print("ISLAND GRIP AWAY: ordered-out=\(out) takes-no-clicks=\(deaf) listed-at-0.65s=\(early ?? "no") listed-at-2.15s=\(late ?? "no") hidden-for=\(self.hiddenUntil.map { String(format: "%.2f", $0.timeIntervalSinceNow) } ?? "none")")
                r.append(("grip-click-hides", wasListed && going && gone && stays))
                print("ISLAND GRIP CLICK: listed-before=\(wasListed) going=\(going) gone=\(gone) stays-away=\(stays)")
              }
              later(self.hideSeconds + 0.25) {
                let secs = self.backAt.flatMap { b in self.hidAt.map { b.timeIntervalSince($0) } } ?? -1
                let back = self.panel?.isVisible == true && listed() && self.hiddenUntil == nil && !self.model.away && secs >= 5 && secs <= 6
                r.append(("grip-back-after-5s", back))
                print(String(format: "ISLAND GRIP BACK: after %.2f s, shown=%@", secs, back ? "yes" : "no"))
                rest()
              }
            }
          }
        }
      }
    }
  }
}

// ---------- self test: moved anywhere (G Squad, the developer 7 Nov 2026) ----------
// A real drag on the grab line through the island's own window (the drag hook sees the test copy's own pointer
// positions, never the developer's mouse): it goes down the screen as the pill, opens upwards there, a press that ends a drag
// never hides it, and the spot is kept. Then: on screen at every corner of three screen sizes and (V1.58) right in each
// corner, let go at the top left it sits in the top strip in the corner, dropped near the top
// centre it goes home, Reset puts it home, the Tab list's Edit mode shows it with nothing to show, and the window
// stays its one small size (no invisible window over the screen). Pictures: island-moved.png, island-edit.png.
extension Island {
  func moveCheck(_ base: @escaping ([String: Any]) -> [String: Any], picture: @escaping (String) -> Void, _ done: @escaping ([(String, Bool)]) -> Void) {
    var r: [(String, Bool)] = []
    func later(_ s: Double, _ f: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: f) }
    resetPos()
    update(base(["mode": "notch"]))
    guard let p = panel else { done([("move-panel", false)]); return }
    let home = frameFor(model.geo)
    r.append(("move-starts-home", !moved && Island.unparked(p.frame) == home))
    // The line: hovered open first where the look has no line until open (Slim, Halo), as the pointer would.
    if model.gripCenter() == nil { model.hovering = true }
    guard let gc = model.gripCenter() else { done(r + [("move-grip", false)]); return }
    let start = NSPoint(x: Island.unparked(p.frame).minX + gc.x, y: Island.unparked(p.frame).maxY - gc.y)
    let g = model.geo
    let target = NSPoint(x: g.frame.minX + g.frame.width * 0.25, y: g.frame.minY + g.frame.height * 0.22)
    var n = 900
    func post(_ t: NSEvent.EventType, _ screen: NSPoint) {
      testMouse = screen
      n += 1
      let pf = Island.unparked(p.frame), inWin = NSPoint(x: screen.x - pf.minX, y: screen.y - pf.minY)
      if let e = NSEvent.mouseEvent(with: t, location: inWin, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: p.windowNumber,
                                    context: nil, eventNumber: n, clickCount: 1, pressure: t == .leftMouseUp ? 0 : 1) { NSApp.postEvent(e, atStart: false) }
    }
    p.ignoresMouseEvents = false
    let steps = 12
    post(.leftMouseDown, start)
    func step(_ i: Int) {
      if i > steps { post(.leftMouseUp, target); later(0.6) { afterDrop() }; return }
      let t = CGFloat(i) / CGFloat(steps)
      post(.leftMouseDragged, NSPoint(x: start.x + (target.x - start.x) * t, y: start.y + (target.y - start.y) * t))
      later(0.03) { step(i + 1) }
    }
    later(0.08) { step(1) }
    func inside(_ f: NSRect, _ s: NSRect) -> Bool { f.minX >= s.minX - 0.5 && f.maxX <= s.maxX + 0.5 && f.minY >= s.minY - 0.5 && f.maxY <= s.maxY + 0.5 }
    func afterDrop() {
      testMouse = nil
      let f = Island.unparked(p.frame), kept = readPos()
      r.append(("move-drag-moves", moved && model.free && model.pill && f.minY < home.minY - 200 && f.size == home.size))
      r.append(("move-drag-never-hides", hiddenUntil == nil && !model.away && p.isVisible))
      r.append(("move-lower-half-opens-up", model.growUp && (pos?.y ?? 1) < 0.5 && model.shapeRect().maxY > IslandModel.panelH - 2 * IslandModel.freeGap - model.pillH))
      r.append(("move-kept", kept?.count == 2 && abs(CGFloat(kept![0]) - pos!.x) < 0.0001))
      r.append(("move-on-screen", inside(f, g.frame)))
      // The pill sits where it was let go (the pointer was on the line, a few points into the pill).
      let r0 = model.shapeRect(), pillC = CGPoint(x: f.minX + r0.midX, y: f.maxY - r0.minY - model.pillH / 2)
      r.append(("move-where-dropped", abs(pillC.x - target.x) < 3 && abs(pillC.y - target.y) < model.pillH))
      model.hovering = true
      picture("island-moved")
      r.append(("move-open-on-screen", inside(NSRect(x: f.minX + model.shapeRect().minX, y: f.maxY - model.shapeRect().maxY, width: model.shapeRect().width, height: model.shapeRect().height), g.frame)))
      model.hovering = false
      print("ISLAND MOVED: spot=\(pos.map { "\($0.x),\($0.y)" } ?? "home") frame=\(Int(f.minX)),\(Int(f.minY)) growUp=\(model.growUp)")
      // Reloaded (a restart): the same spot.
      let was = pos
      pos = nil; loadPos()
      r.append(("move-survives-restart", pos == was && model.free))
      // Every corner of three screen sizes: the window, and the island open inside it, fully on screen, and (V1.58) the
      // pill right into each corner, a small edge from the sides and the top (IslandPlace.edgeGap, topGap).
      var ok = true, corners = true
      let pw = model.pillW, ph = model.pillH, eg = IslandPlace.edgeGap, tg = IslandPlace.topGap
      for size in [CGSize(width: 1280, height: 800), CGSize(width: 1512, height: 982), CGSize(width: 3440, height: 1440)] {
        var fake = g; fake.frame = NSRect(origin: .zero, size: size); fake.centerX = size.width / 2; fake.notch = false
        for spot in [CGPoint(x: 0, y: 0), CGPoint(x: 1, y: 0), CGPoint(x: 0, y: 1), CGPoint(x: 1, y: 1), CGPoint(x: 0.5, y: 0.5)] {
          let keep = pos
          pos = spot; applyFree()
          let fr = frameFor(fake), l = IslandPlace.moved(spot, fake, pillW: pw, pillH: ph), up = IslandPlace.opensUp(spot)
          if !inside(fr, fake.frame) || fr != l.frame { ok = false; print("ISLAND OFF SCREEN:", size, spot, fr) }
          let pill = IslandPlace.movedShape(anchor: l.anchor, w: pw, h: ph, pillW: pw, pillH: ph, up: up)
          let open = IslandPlace.movedShape(anchor: l.anchor, w: model.pillOpenW, h: 220, pillW: pw, pillH: ph, up: up)
          let ps = NSRect(x: fr.minX + pill.minX, y: fr.maxY - pill.maxY, width: pill.width, height: pill.height)
          if !inside(NSRect(x: fr.minX + open.minX, y: fr.maxY - open.maxY, width: open.width, height: open.height), fake.frame) { ok = false }
          if spot != CGPoint(x: 0.5, y: 0.5) {
            let sideGap = spot.x == 0 ? ps.minX - fake.frame.minX : fake.frame.maxX - ps.maxX
            let endGap = spot.y == 0 ? ps.minY - fake.frame.minY : fake.frame.maxY - ps.maxY
            if abs(sideGap - eg) > 0.5 || abs(endGap - (spot.y == 0 ? eg : tg)) > 0.5 { corners = false; print("ISLAND NOT IN THE CORNER:", size, spot, ps) }
          }
          // The fraction gives back the same spot.
          let c = IslandPlace.center(spot, fake, pillW: pw, pillH: ph), back = IslandPlace.spot(c, fake, pillW: pw, pillH: ph)
          if abs((c.x - fake.frame.minX) / size.width - back.x) > 0.001 || abs((c.y - fake.frame.minY) / size.height - back.y) > 0.001 { ok = false }
          pos = keep; applyFree()
        }
      }
      r.append(("move-into-every-corner", corners))
      r.append(("move-any-screen-size", ok))
      // V1.58: let go at the very top left, it sits in the top strip in the corner (beside the notch, never on it).
      drop(CGPoint(x: g.frame.minX, y: g.frame.maxY))
      do {
        let f = Island.unparked(p.frame), sr = model.shapeRect()
        let ps = NSRect(x: f.minX + sr.minX, y: f.maxY - sr.maxY, width: sr.width, height: sr.height)
        r.append(("move-top-left-corner", moved && abs(ps.minX - g.frame.minX - IslandPlace.edgeGap) < 0.6 && abs(g.frame.maxY - ps.maxY - IslandPlace.topGap) < 0.6 && inside(f, g.frame)))
      }
      // Near the top centre: home again (around the notch).
      let homeC = CGPoint(x: g.centerX, y: g.frame.maxY - (g.notch ? g.notchH : g.menuH) - 6 - model.pillH / 2)
      drop(CGPoint(x: homeC.x + 20, y: homeC.y - 30))
      r.append(("move-snaps-home", !moved && !model.free && readPos() == nil))
      // Reset (Settings, Edit mode).
      drop(CGPoint(x: g.frame.maxX - 300, y: g.frame.midY + 100))
      let away = moved && !model.growUp
      var told = false
      let tell = onMoved
      onMoved = { told = true }
      resetPos()
      onMoved = tell
      later(0.45) {
        r.append(("move-reset", away && !self.moved && !self.model.free && self.readPos() == nil && told && self.panel.map { Island.unparked($0.frame) } == self.frameFor(self.model.geo)))
        // Edit mode with nothing to show: it shows (as the pill, with its hint), and goes again after.
        self.update(base(["mail": 0, "leads": 0, "task": NSNull(), "tasks": [], "more": 0]))
        let hidden = self.panel?.isVisible != true
        self.setEditing(true)
        let shown = self.panel?.isVisible == true && self.model.pill && self.model.gripCenter() != nil
        picture("island-edit")
        self.setEditing(false)
        r.append(("move-edit-mode-shows", hidden && shown && self.panel?.isVisible != true))
        r.append(("move-window-small", self.panel.map { $0.frame.width <= IslandModel.panelW && $0.frame.height <= IslandModel.panelH } ?? false))
        self.update(base([:]))
        r += self.fullScreenBarChecks()
        r += self.awayChecks()
        done(r)
      }
    }
  }
  /// Over a full screen app on a screen with a notch (V1.40): in the black bar left of the notch, one line; dropped
  /// below the menu bar while it is down; as before once the app leaves full screen. Needs a notched screen.
  /// V1.58 the right click menu's away (IslandAwayCore.swift has the full rules offline): away for a meeting, its new
  /// end followed, back when it is gone; away for minutes; Show it now. A test copy keeps nothing in UserDefaults.
  func awayChecks() -> [(String, Bool)] {
    var r: [(String, Bool)] = []
    let was = pageSpoke, meetsWas = model.st.meets, now = nowSecs
    pageSpoke = true
    model.st.meets = [IslandMeet(id: "selftest", start: now - 60, end: now + 600, real: true)]
    r.append(("away-menu-offers-meeting", IslandAwayCore.current(model.st.meets, now: now)?.id == "selftest"))
    if let a = IslandAwayCore.forMeeting(model.st.meets[0], now: now) { goAway(a) }
    r.append(("away-meeting-hidden", away?.kind == .meeting && hiddenUntil != nil && model.away))
    model.st.meets = [IslandMeet(id: "selftest", start: now - 60, end: now + 1200, real: true)]
    checkAway(nil)
    r.append(("away-meeting-follows-new-end", abs((away?.until ?? 0) - (now + 1200)) < 1))
    model.st.meets = []
    checkAway(nil)
    r.append(("away-meeting-gone-back", away == nil && hiddenUntil == nil))
    goAway(IslandAwayCore.forMinutes(30, now: nowSecs))
    r.append(("away-minutes-hidden", away?.kind == .minutes && hiddenUntil != nil))
    showNow()
    r.append(("away-show-now", away == nil && hiddenUntil == nil))
    model.st.meets = meetsWas
    pageSpoke = was
    return r
  }
  /// Master 1.87 rain, snow and lightning: each drawn only inside the island's shape (pictures at fixed moments, at and away
  /// from a notch; between two moments not one pixel outside the shape changes), and moving only with no Low Power
  /// Mode, no Reduce motion and an effect picked (fxAwayChecks has away, back and off).
  func fxChecks(_ base: @escaping ([String: Any]) -> [String: Any], notchGeo: IslandGeo,
                picture: (String, Bool) -> NSBitmapImageRep?, _ add: ([(String, Bool)]) -> Void) {
    var r: [(String, Bool)] = []
    /// Pixels that differ between two pictures, inside the island's box (2 points of edge allowed) and outside it.
    func diff(_ a: NSBitmapImageRep?, _ b: NSBitmapImageRep?, _ box: CGRect) -> (inside: Int, outside: Int) {
      guard let a, let b, a.pixelsWide == b.pixelsWide, a.pixelsHigh == b.pixelsHigh, a.bytesPerRow == b.bytesPerRow,
            !a.isPlanar, a.bitsPerPixel % 8 == 0, let da = a.bitmapData, let db = b.bitmapData else { return (0, -1) }
      let bpp = a.bitsPerPixel / 8, sx = CGFloat(a.pixelsWide) / IslandModel.panelW, sy = CGFloat(a.pixelsHigh) / IslandModel.panelH
      let edge = box.insetBy(dx: -2, dy: -2)
      var inside = 0, outside = 0
      for y in 0..<a.pixelsHigh {
        for x in 0..<a.pixelsWide {
          let o = y * a.bytesPerRow + x * bpp
          var same = true
          for k in 0..<bpp where da[o + k] != db[o + k] { same = false; break }
          if same { continue }
          if edge.contains(CGPoint(x: CGFloat(x) / sx, y: CGFloat(y) / sy)) { inside += 1 } else { outside += 1 }
        }
      }
      return (inside, outside)
    }
    var drawn = true, kept = true, info: [String] = []
    for k in ["rain", "snow", "lightning"] {
      for notch in [true, false] {
        update(base(["mode": "notch", "fx": ["kind": k, "bolt": "#ff2e3e"]]))
        popTimer?.invalidate(); model.popping = nil; model.hovering = false   // at rest, so every frame has the same shape
        let m2 = IslandModel()
        m2.st = model.st; m2.hovering = model.hovering; m2.popping = model.popping; m2.ticked = model.ticked; m2.fullScreen = model.fullScreen
        m2.fs = model.fs; m2.free = model.free; m2.growUp = model.growUp; m2.editing = model.editing
        m2.geo = notch ? notchGeo : { var g = notchGeo; g.notch = false; return g }()
        let box = m2.shapeRect()
        // Lightning: dark, the first bolt at its brightest, its after flicker, the second bolt.
        let times: [Double] = k == "lightning" ? [2.0, 0.29, 0.37, 1.59] : [0.5, 0.6, 0.9, 1.3]
        var reps: [NSBitmapImageRep?] = []
        for (i, t) in times.enumerated() { model.fxAt = t; reps.append(picture("fx-\(k)-\(notch ? "notch" : "nonotch")-\(i)", notch)) }
        model.fxAt = nil
        var inside = 0, outside = 0
        for i in 1..<reps.count { let d = diff(reps[0], reps[i], box); inside += d.inside; outside = d.outside < 0 || outside < 0 ? -1 : outside + d.outside }
        drawn = drawn && inside > 0
        kept = kept && outside == 0
        info.append("\(k)-\(notch ? "notch" : "nonotch"):changed-inside=\(inside),outside=\(outside),box=\(Int(box.width))x\(Int(box.height))")
      }
    }
    r.append(("fx-drawn-in-island", drawn))
    r.append(("fx-nothing-outside-island", kept))
    print("ISLAND FX FRAMES:", info.joined(separator: " "))
    // Moving only while it may.
    testFxLowPower = false; testFxReduceMotion = false
    update(base(["mode": "notch", "fx": ["kind": "rain"]]))
    let shown = model.fxRun
    testFxLowPower = true; fxRefresh()
    let low = !model.fxRun
    testFxLowPower = false; fxRefresh()
    let lowBack = model.fxRun
    testFxReduceMotion = true; fxRefresh()
    let reduce = !model.fxRun
    testFxReduceMotion = false; fxRefresh()
    update(base(["mode": "notch", "fx": ["kind": "none"]]))
    let none = !model.fxRun
    testFxLowPower = nil; testFxReduceMotion = nil
    r.append(("fx-pauses-low-power", low && lowBack))
    r.append(("fx-pauses-reduce-motion", reduce))
    print("ISLAND FX RUN: shown=\(shown) low-power-stops=\(low) low-power-off-moves=\(lowBack) reduce-motion-stops=\(reduce) none-stops=\(none)")
    r.append(("fx-moves-when-shown", shown))
    r.append(("fx-pauses-when-none", none))
    add(r)
  }
  /// Master 1.87, the checks that wait for the island to come back (comeBack finishes on the next turn of the main queue):
  /// away stops the effect and back starts it again; off stops it; lightning moves; and the right click menu (built,
  /// never shown): Settings opens the settings and the island stays, and the minutes field's editing ending as the menu
  /// closes (what sent it away before 1.87) chooses nothing.
  func fxAwayChecks(_ base: @escaping ([String: Any]) -> [String: Any], _ done: @escaping ([(String, Bool)]) -> Void) {
    var r: [(String, Bool)] = []
    testFxLowPower = false; testFxReduceMotion = false
    update(base(["mode": "notch", "fx": ["kind": "snow"]]))
    goAway(IslandAwayCore.forMinutes(30, now: nowSecs))
    let awayStops = !model.fxRun
    showNow()
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [self] in
      let back = model.fxRun
      update(base(["mode": "off", "fx": ["kind": "snow"]]))
      let off = !model.fxRun
      update(base(["mode": "notch", "fx": ["kind": "lightning"]]))
      let bolt = model.fxRun
      r.append(("fx-pauses-away-and-off", awayStops && off))
      r.append(("fx-moves-again-when-back", back && bolt))
      print("ISLAND FX AWAY: away-stops=\(awayStops) back-moves=\(back) off-stops=\(off) lightning-moves=\(bolt)")
      testFxLowPower = nil; testFxReduceMotion = nil
      update(base(["mode": "notch"]))
      let t = IslandMenuTarget()
      let menu = islandMenu(t)
      let keepSettings = onSettings
      var opened = false
      onSettings = { opened = true }
      let mins = menu.items.compactMap { $0.view as? IslandMinutesView }.first
      let host = NSWindow(contentRect: NSRect(x: -20000, y: -20000, width: 260, height: 50), styleMask: [.borderless], backing: .buffered, defer: true)
      host.isReleasedWhenClosed = false
      host.alphaValue = 0
      if let mins { host.contentView = mins; host.makeFirstResponder(mins.fieldForTest) }
      if let s = menu.items.first(where: { $0.title == "Settings" }) { t.run(s) }
      mins?.endEditingForTest()
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [self] in
        let stays = opened && away == nil && hiddenUntil == nil && !model.away && panel?.isVisible == true
        host.contentView = nil
        onSettings = keepSettings
        r.append(("menu-settings-keeps-island", stays && mins != nil))
        print("ISLAND MENU SETTINGS: opened=\(opened) away=\(away != nil) hidden=\(hiddenUntil != nil) faded=\(model.away) shown=\(panel?.isVisible == true) minutes-row=\(mins != nil)")
        done(r)
      }
    }
  }
  /// Master 1.88 islandfit, in the live island's own parked window (the developer's cut meeting row, 11 Dec 2026). FIT: the developer's case
  /// (fictional: the mail count, the day countdown line, four tasks, an ongoing meeting with 10 minutes left) on this Mac's
  /// own screen shows every row, inside the window and the room, nothing cut. SCROLL: the same island moved to the middle
  /// of a small screen above a big Dock (fictional screen, as the offline captures) scrolls inside the island; trackpad
  /// scroll events (continuous, with phases, as a two finger swipe sends) at a point on the list reach its scroll view
  /// through the window's own hit test, move the list, light the top fade, and never move or resize the island.
  /// Nothing is posted to the system: the events go straight to the parked window's views. Picture: island-fit-*.png.
  func fitCheck(_ base: @escaping ([String: Any]) -> [String: Any], _ dir: String, _ done: @escaping ([(String, Bool)]) -> Void) {
    var r: [(String, Bool)] = []
    var info: [String] = []
    func later(_ s: Double, _ f: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: f) }
    guard let p = panel else { done([("fit-island-window", false)]); return }
    let realGeo = model.geo, keepFree = model.free, keepUp = model.growUp, keepLayout = model.movedLayout
    let now = Date().timeIntervalSince1970 * 1000
    func redCase() {
      var st = model.st
      st.mode = "notch"
      st.tasks = ["Write the launch email", "Book the dentist for Friday", "Send the March invoice to Northwind", "Plan the week"].enumerated().map { IslandTask(id: "f\($0.offset)", title: $0.element, dim: false) }
      st.task = st.tasks.first; st.mail = 4; st.leads = 0; st.priv = false
      st.day = DayIn(end: now + (3 * 3600 + 19 * 60) * 1000)
      model.st = st
      model.tshow = TShow(middle: .task, right: .meet(mode: "now", m: TMeet(id: "fm1", title: "Language lesson - Sam R.", start: now - 50 * 60_000, end: now + 10 * 60_000 + 30_000, from: now - 60 * 60_000, link: nil)))
      model.hovering = true
    }
    func snapPanel(_ name: String) {
      guard let v = p.contentView, let b = v.bitmapImageRepForCachingDisplay(in: v.bounds) else { return }
      v.cacheDisplay(in: v.bounds, to: b)
      try? b.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: "\(dir)/\(name).png"))
    }
    func scrollView(_ v: NSView?) -> NSScrollView? {
      guard let v else { return nil }
      if let s = v as? NSScrollView { return s }
      for c in v.subviews { if let s = scrollView(c) { return s } }
      return nil
    }
    // ---------- FIT: the developer's case on this Mac's own screen ----------
    self.update(base(["mode": "notch"]))
    redCase()
    p.contentView?.layoutSubtreeIfNeeded()
    let rows = model.listRows(), f = model.listFit(), room = model.listRoom(), sr = model.shapeRect()
    let meetHs = [IslandModel.meetRowH(record: false), IslandModel.meetRowH(record: true)]   // Master 1.90: 68 while the record buttons show
    let meetShown = rows.contains { meetHs.contains($0) }
    // badge, four tasks, the meeting (the day line too when the day countdown is on for this account)
    r.append(("fit-red-case-meeting-row-shown", meetShown && rows.count >= 6 && rows.last.map { meetHs.contains($0) } == true))
    r.append(("fit-red-case-in-the-window", sr.maxY <= IslandModel.panelH + 0.5 && f.height <= room + 0.5))
    // A screen with room for it all (the developer's): every row whole, no scroll. One without: whole rows at rest, the rest scrolls.
    r.append(("fit-red-case-nothing-cut", f.scroll ? f.height <= f.content : abs(f.height - f.content) < 0.5))
    info.append("red-case rows=\(rows.map { Int($0) }) fit=\(Int(f.height)) of \(Int(f.content)) room=\(Int(room)) scroll=\(f.scroll) island=\(Int(sr.width))x\(Int(sr.height))")
    snapPanel("island-fit-red-case")
    // ---------- SCROLL: a small screen above a big Dock, the island moved to the middle (as the offline captures) ----------
    let small = IslandGeo.make(frame: CGRect(x: 0, y: 0, width: 1280, height: 720), visible: CGRect(x: 0, y: 140, width: 1280, height: 720 - 140 - 24), inset: 0, left: nil, right: nil)
    let spot = CGPoint(x: 0.5, y: 0.5)
    model.geo = small
    var st = model.st; st.mode = "pill"; model.st = st
    model.free = true; model.growUp = IslandPlace.opensUp(spot); model.movedLayout = IslandPlace.moved(spot, small, pillW: model.pillW, pillH: model.pillH)
    IslandFitScrolled.shared.offset = 0
    p.contentView?.layoutSubtreeIfNeeded()
    later(0.5) {
      let f2 = self.model.listFit()
      p.contentView?.layoutSubtreeIfNeeded()
      let sv = scrollView(p.contentView)
      r.append(("fit-small-screen-scrolls-inside", f2.scroll && sv != nil && f2.height < f2.content))
      let fade0 = IslandFitCore.fades(offset: IslandFitScrolled.shared.offset, content: f2.content, view: f2.height)
      r.append(("fit-fade-below-only-at-rest", fade0.top == 0 && fade0.bottom > 0))
      snapPanel("island-fit-scroll-rest")
      // A trackpad swipe moves the list by the display's own clock: with the screen locked or the display asleep no frame
      // comes, so it cannot be checked then (said, and not counted either way).
      let locked = (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool ?? false
      let asleep = CGDisplayIsAsleep(CGMainDisplayID()) != 0
      info.append("screen \(locked ? "LOCKED" : "unlocked"), display \(asleep ? "ASLEEP" : "awake")")
      guard let sv, let host = p.contentView else {
        info.append("no scroll view in the open island")
        r.append(("trackpad-scroll-in-open-island", false))
        return finish()
      }
      // A point on the list, in the window, then the window's own hit test: the view a real swipe there would reach.
      let docPt = NSPoint(x: sv.bounds.midX, y: sv.bounds.midY)
      let inWin = sv.convert(docPt, to: nil)
      let hit = host.hitTest(host.convert(inWin, from: nil))
      let reaches = hit.map { $0 === sv || $0.isDescendant(of: sv) } ?? false
      r.append(("trackpad-reaches-the-list", reaches))
      info.append("hit=\(hit.map { String(describing: type(of: $0)) } ?? "none") list=\(sv.convert(sv.bounds, to: nil)) doc=\(Int(sv.documentView?.frame.height ?? 0)) scrollviews=\(host.subviewsCount(NSScrollView.self))")
      let frame0 = p.frame, shape0 = self.model.shapeRect(), y0 = sv.contentView.bounds.origin.y
      /// One trackpad scroll event: continuous (precise point deltas) with its gesture phase, as a two finger swipe sends.
      func swipe(_ dy: Int32, phase: Int64) -> NSEvent? {
        guard let c = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: dy, wheel2: 0, wheel3: 0) else { return nil }
        c.setIntegerValueField(.scrollWheelEventIsContinuous, value: 1)
        c.setIntegerValueField(.scrollWheelEventPointDeltaAxis1, value: Int64(dy))
        c.setIntegerValueField(CGEventField(rawValue: 99)!, value: phase)   // kCGScrollWheelEventScrollPhase
        c.location = CGPoint(x: Island.unparked(p.frame).minX + inWin.x, y: 0)
        return NSEvent(cgEvent: c)
      }
      let target: NSView = reaches ? hit! : sv
      // began, three changes of 14 points up the list (fingers moving up), ended
      let seq: [(Int32, Int64)] = [(0, 1), (-14, 2), (-14, 2), (-14, 2), (0, 4)]
      for (dy, ph) in seq { if let e = swipe(dy, phase: ph) { target.scrollWheel(with: e) } }
      if let e = swipe(-14, phase: 2) { info.append("event dY=\(e.scrollingDeltaY) precise=\(e.hasPreciseScrollingDeltas) phase=\(e.phase.rawValue)") }
      later(0.6) {
        let y1 = sv.contentView.bounds.origin.y, off1 = IslandFitScrolled.shared.offset
        if (locked || asleep) && y1 <= y0 + 0.5 {
          print("ISLAND TRACKPAD NOT RUN: the screen is \(locked ? "locked" : "asleep"), no display frames, the swipe could not move the list (not counted)")
          return finish()
        }
        let fade1 = IslandFitCore.fades(offset: off1, content: f2.content, view: f2.height)
        r.append(("trackpad-scrolls-the-open-island", y1 > y0 + 4 && off1 > 4))
        r.append(("trackpad-scroll-lights-the-top-fade", fade1.top > 0))
        r.append(("trackpad-scroll-keeps-the-island-still", p.frame == frame0 && self.model.shapeRect() == shape0))
        info.append("scrolled \(Int(y0))->\(Int(y1)) offset=\(Int(off1)) fades=\(String(format: "%.2f", fade1.top)),\(String(format: "%.2f", fade1.bottom))")
        snapPanel("island-fit-scroll-swiped")
        for (dy, ph) in [(Int32(0), Int64(1)), (60, 2), (60, 2), (0, 4)] { if let e = swipe(dy, phase: ph) { target.scrollWheel(with: e) } }
        later(0.6) {
          let y2 = sv.contentView.bounds.origin.y
          r.append(("trackpad-scrolls-back-to-the-top", y2 < y1 && y2 <= y0 + 1))
          info.append("back to \(Int(y2))")
          finish()
        }
      }
    }
    func finish() {
      print("ISLAND FIT:", info.joined(separator: " | "))
      IslandFitScrolled.shared.offset = 0
      model.geo = realGeo; model.free = keepFree; model.growUp = keepUp; model.movedLayout = keepLayout
      model.tshow = .idle; model.hovering = false
      self.update(base([:]))
      done(r)
    }
  }

  /// Master 1.87, only with PS_SELFTEST_FXCPU=1: the island shown for 6 seconds with no effect, then each effect, then rain
  /// in Low Power Mode and rain while away. Per phase: this process's CPU time (getrusage, no debugger), the effect's
  /// redraws asked for, and how late a 50 ms main thread timer ran at worst (the effects never hold the main thread).
  func fxCpu(_ base: @escaping ([String: Any]) -> [String: Any], _ done: @escaping ([(String, Bool)]) -> Void) {
    guard ProcessInfo.processInfo.environment["PS_SELFTEST_FXCPU"] == "1" else { done([]); return }
    let phases: [(String, String, Bool?, Bool)] = [("none", "none", false, false), ("rain", "rain", false, false), ("snow", "snow", false, false),
                                                    ("lightning", "lightning", false, false), ("rain-low-power", "rain", true, false), ("rain-away", "rain", false, true)]
    func cpu() -> Double {
      var u = rusage(); getrusage(RUSAGE_SELF, &u)
      return Double(u.ru_utime.tv_sec + u.ru_stime.tv_sec) + Double(u.ru_utime.tv_usec + u.ru_stime.tv_usec) / 1e6
    }
    var r: [(String, Bool)] = [], lines: [String] = [], cpus: [String: Double] = [:], worst: [String: Double] = [:]
    func run(_ i: Int) {
      guard i < phases.count else {
        testFxLowPower = nil
        update(base(["mode": "notch"]))
        print("ISLAND FX CPU:", lines.joined(separator: " "))
        let calm = (cpus["rain-low-power"] ?? 99) <= (cpus["none"] ?? 0) + 1.5 && (cpus["rain-away"] ?? 99) <= (cpus["none"] ?? 0) + 1.5
        r.append(("fx-cpu-paused-costs-nothing-extra", calm))
        r.append(("fx-main-thread-never-held", worst.values.allSatisfy { $0 < 250 }))
        done(r)
        return
      }
      let (name, kind, low, away) = phases[i]
      testFxLowPower = low
      update(base(["mode": "notch", "fx": ["kind": kind, "bolt": "#ff2e3e"]]))
      if away { goAway(IslandAwayCore.forMinutes(30, now: nowSecs)) }
      let moving = model.fxRun, visible = panel?.occlusionState.contains(.visible) == true
      let c0 = cpu(), t0 = Date()
      var late = 0.0, last = Date()
      let tick = Timer(timeInterval: 0.05, repeats: true) { _ in let n = Date(); late = max(late, n.timeIntervalSince(last) - 0.05); last = n }
      RunLoop.main.add(tick, forMode: .common)
      DispatchQueue.main.asyncAfter(deadline: .now() + 6) { [weak self] in
        tick.invalidate()
        guard let self else { return }
        let secs = Date().timeIntervalSince(t0), pct = (cpu() - c0) / secs * 100
        cpus[name] = pct; worst[name] = late * 1000
        lines.append(String(format: "%@:cpu=%.1f%%,moving=%@,window-visible=%@,worst-main-late=%.0fms", name, pct, moving ? "yes" : "no", visible ? "yes" : "no", late * 1000))
        if away { self.showNow() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { run(i + 1) }
      }
    }
    run(0)
  }
  func fullScreenBarChecks() -> [(String, Bool)] {
    guard model.geo.notch, !menuAlwaysInFullScreen else { print("ISLAND FULL SCREEN BAR: skipped (no notch here)"); return [] }
    var r: [(String, Bool)] = []
    let g = model.geo
    setFullScreen(.belowNotch)
    let f = frameFor(g), sr = model.shapeRect()
    let barRight = f.minX + sr.maxX
    r.append(("fullscreen-in-bar", model.fs == .bar && model.inBar && !model.expanded && model.opacity == 1))
    r.append(("fullscreen-bar-left-of-notch", barRight <= g.notchLeft - 8 && f.minX + sr.minX >= g.frame.minX && sr.minY >= 0 && sr.maxY <= g.notchH))
    r.append(("fullscreen-bar-no-grip", model.gripCenter() == nil))
    trackMenuBar(NSPoint(x: g.frame.midX - 300, y: g.frame.maxY), onIsland: false)
    r.append(("fullscreen-menu-drops-it", model.fs == .dropped && model.pill && model.expanded && model.shapeRect().minY >= g.notchH))
    trackMenuBar(NSPoint(x: g.frame.midX - 300, y: g.frame.maxY - 20), onIsland: false)
    let stays = model.fs == .dropped
    trackMenuBar(NSPoint(x: g.frame.midX, y: g.frame.maxY - 300), onIsland: false)
    r.append(("fullscreen-menu-up-back-in-bar", stays && model.fs == .bar))
    // A browser in full screen can cover the whole screen, not just below the notch (V1.44): the bar too.
    setFullScreen(.none)
    setFullScreen(.whole)
    r.append(("fullscreen-whole-in-bar", model.fs == .bar && frameFor(g) == f))
    setFullScreen(.none)
    r.append(("fullscreen-off-as-before", model.fs == .off && model.free == moved && frameFor(g) == frameFor(model.geo)))
    // "Move to the top left in full screen" off: it stays where it is, dimmed.
    model.st.fsMove = false
    setFullScreen(.whole)
    r.append(("fullscreen-move-off-stays", model.fs == .off && model.opacity < 1))
    setFullScreen(.none)
    model.st.fsMove = true
    print("ISLAND FULL SCREEN BAR: bar=\(Int(f.minX + sr.minX))...\(Int(barRight)) notchLeft=\(Int(g.notchLeft)) h=\(Int(sr.height)) of \(Int(g.notchH))")
    return r
  }
}
