import CoreGraphics
import Foundation

// Master 1.80 the island's grey bar (the developer, 1 Dec 2026: when the Dynamic Island is off "the small grey bar" stays where the
// island last was, so it is easy to bring back; "When you go on the tab overlay, I want the small grey bar to be visible").
// The rules, pure (no window, no clock, no sound), so tests/island-ghostbar-test.sh checks them on their own:
//  - when the bar shows (look): only while the island is not on screen (off, hidden by its grey line or its menu, or with
//    nothing to show), full while the Tab list is up, faint outside it only with "Always, faint" chosen, never with
//    Hidden chosen, never over 1Password or Signal, never while the vault is locked (the page then sends no choice),
//    never under the lock, Sleep or Sentry screens, and never while a scene, Edit mode or a drag has the island;
//  - its right click menu, and the two items the island's own grey line menu gains;
//  - the mode Turn on goes back to (the one this Mac last had on);
//  - where it sits: home (the island's top centre) or the spot the island was moved to, kept across a restart.
// IslandGhostBar.swift draws it and runs the menus; web src/core/islandbar.ts saves the answers.
enum IslandGhostBarCore {
  /// The synced choice (settings.islandBar.show): in the Tab list (default), also outside it faint, or never.
  enum Show: String { case tab, always, never }
  /// The page's choice from the island's state; nil when the page sent none (signed out, locked, or an older page).
  static func show(_ v: Any?) -> Show? { (v as? String).flatMap(Show.init(rawValue:)) }

  enum Look: Equatable { case none, full, faint }
  struct Input {
    var bar: Show?
    /// The island is on screen now (switched on, showing, not hidden).
    var islandOnScreen: Bool
    /// 1Password or Signal is in front.
    var protectedFront: Bool
    /// A scene (Hatch, the bar's own Turn on or off), Edit mode or a drag has the island.
    var held: Bool
    /// The Tab list is up.
    var overlay: Bool
    /// The lock screen, Sleep mode or Sentry mode is up.
    var covered: Bool
  }
  static func look(_ i: Input) -> Look {
    guard let bar = i.bar, bar != .never, !i.protectedFront, !i.held, !i.covered, !i.islandOnScreen else { return .none }
    if i.overlay { return .full }
    return bar == .always ? .faint : .none
  }

  // ---------- the menus ----------
  enum Item: Equatable { case turnOn, showNow, turnOff, turnOffHide, hideBar, settings, separator }
  /// The bar's right click menu. Off: Turn on. On but hidden (its grey line, Disappear): Show it now. On: Turn off, with
  /// or without the bar. Settings last, as on the island's own menu.
  static func menu(off: Bool, hidden: Bool) -> [Item] {
    if off { return [.turnOn, .separator, .hideBar, .settings] }
    return (hidden ? [.showNow] : []) + [.turnOff, .turnOffHide, .separator, .settings]
  }
  /// What the island's own grey line menu gains, after its other items.
  static let islandItems: [Item] = [.turnOff, .turnOffHide]
  /// The words (listed in ~/Projects/ps-handover-notes/v180-island-bar.md).
  static func title(_ i: Item) -> String {
    switch i {
    case .turnOn: return "Turn on"
    case .showNow: return "Show it now"
    case .turnOff: return "Turn off"
    case .turnOffHide: return "Turn off and hide the bar"
    case .hideBar: return "Hide the bar"
    case .settings: return "Settings"
    case .separator: return ""
    }
  }
  /// What each item asks the page (src/island.ts islandMessage, {type:"islandAction", action, id}); nil: the Mac's own.
  static func answer(_ i: Item, lastOn: String?) -> (action: String, id: String)? {
    switch i {
    case .turnOn: return ("islandMode", "on|\(onMode(lastOn))")
    case .turnOff: return ("islandMode", "off")
    case .turnOffHide: return ("islandMode", "offHide")
    case .hideBar: return ("islandBar", Show.never.rawValue)
    case .showNow, .settings, .separator: return nil
    }
  }

  // ---------- the mode Turn on goes back to ----------
  static let lastOnKey = "island.lastOn"
  /// Around the notch unless this Mac last had the pill.
  static func onMode(_ last: String?) -> String { last == "pill" ? "pill" : "notch" }
  /// The mode to remember from a state the page sent: only an on mode, and only when it changed.
  static func remember(_ mode: String, was: String?) -> String? { (mode == "notch" || mode == "pill") && mode != was ? mode : nil }

  // ---------- where it sits ----------
  static let spotKey = "island.barSpot"
  /// home: the island's top centre (worked out from the screen each time, so a screen change keeps it right); else the
  /// moved island's grey line as a fraction of the screen (0 left or bottom, 1 right or top), like the island's own spot.
  struct Spot: Equatable { var home: Bool; var x: Double; var y: Double }
  static let homeSpot = Spot(home: true, x: 0.5, y: 1)
  static func encode(_ s: Spot) -> [Double] { [s.home ? 1 : 0, s.x, s.y] }
  static func decode(_ v: Any?) -> Spot? {
    guard let a = v as? [Double], a.count == 3, a.allSatisfy({ $0.isFinite }) else { return nil }
    return Spot(home: a[0] != 0, x: min(1, max(0, a[1])), y: min(1, max(0, a[2])))
  }
  static func save(_ s: Spot, to d: UserDefaults) { d.set(encode(s), forKey: spotKey) }
  static func load(from d: UserDefaults) -> Spot { decode(d.array(forKey: spotKey)) ?? homeSpot }
  /// A grey line seen at this point (bottom left origin) on this screen: kept as a fraction.
  static func spot(_ p: CGPoint, in screen: CGRect, home: Bool) -> Spot {
    if home || screen.width < 1 || screen.height < 1 { return homeSpot }
    return Spot(home: false, x: min(1, max(0, Double((p.x - screen.minX) / screen.width))), y: min(1, max(0, Double((p.y - screen.minY) / screen.height))))
  }
  /// Worth writing down: home changed, or it moved more than a point or two.
  static func changed(_ a: Spot?, _ b: Spot) -> Bool {
    guard let a else { return true }
    return a.home != b.home || abs(a.x - b.x) > 0.001 || abs(a.y - b.y) > 0.001
  }
  /// Where the grey line sits at home: under the notch around the notch, or at the top of the pill just below it (the
  /// pill, or any screen with no notch). The same numbers as Island.swift (the pill 6 points under the bar, its line
  /// 4.75 points into it; around the notch the line 5 points under it).
  static func homePoint(screen: CGRect, notch: Bool, notchH: CGFloat, menuH: CGFloat, pill: Bool) -> CGPoint {
    let top = screen.maxY - (notch ? notchH : menuH)
    return CGPoint(x: screen.midX, y: (pill || !notch) ? top - 6 - 4.75 : top - 5)
  }
  /// The point on screen for a kept spot, kept clear of the screen's edges by `edge`.
  static func point(_ s: Spot, screen: CGRect, notch: Bool, notchH: CGFloat, menuH: CGFloat, pill: Bool, edge: CGFloat = 12) -> CGPoint {
    if s.home { return homePoint(screen: screen, notch: notch, notchH: notchH, menuH: menuH, pill: pill) }
    let x = screen.minX + CGFloat(s.x) * screen.width, y = screen.minY + CGFloat(s.y) * screen.height
    return CGPoint(x: min(screen.maxX - edge * 3, max(screen.minX + edge * 3, x)), y: min(screen.maxY - edge / 2, max(screen.minY + edge, y)))
  }

  // ---------- the bar's own animation ----------
  /// Turn on: the bar stretches and lights up, then pinches into a dot the island is born from. Turn off: the island
  /// pinches into its dot first (Island.hatchExit), then the bar grows out of it. Reduced motion: fades only.
  static let stretchS = 0.2, pinchS = 0.14
  static func turnOnLead(reduceMotion: Bool) -> Double { reduceMotion ? 0 : stretchS + pinchS }
  /// How long the island takes to pinch away (Island.hatchExit) before it is held off.
  static let exitS = 0.32
  /// No answer from the page this long after a Turn on or off (locked, an older page): everything goes back as it was.
  static let answerWaitS = 4.0
  /// The same sound rule as the island's other big moments (HatchCore.sounds): its sound switch, Do Not Disturb, private mode.
  static func sounds(islandSounds: Bool, dndMutes: Bool, privateOn: Bool) -> Bool { islandSounds && !dndMutes && !privateOn }
}
