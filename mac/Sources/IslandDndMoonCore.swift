import Foundation
import CoreGraphics

// Master 1.80 the Do Not Disturb moon on the island (the developer, 1 Dec 2026: "so you KNOW you're in DND"), the pure half: no window,
// no sound, no clock of its own, so tests/island-dnd-moon-test.swift can check every rule.
// - The moon sits at the island's VERY far left, before the task (and before a left tick), whenever Master's Do Not Disturb is
//   on (DND.swift, with its own end time), unless the person said No or switched it off (web core/dndisland.ts,
//   synced as settings.dndIsland; the page sends it inside the Do Not Disturb state as "moon").
// - The first time it would show, a small card under the island asks "Show Do Not Disturb on your island?" with Yes and No.
//   Its showing is told to the page at once ("seen"), so no Mac asks again; Yes, No, or "closed" (its close button, or it
//   going by itself) follow. Closing counts as Yes: the moon stays, as it was by default.
// - Never over 1Password or Signal, never while the Mac is locked, never in a self test copy, never off the island.
enum IslandDndMoonCore {
  /// What the page says (core/dndisland.ts dndMoonNative). nil: an older page that never sent it (then no moon, no card).
  struct In: Equatable {
    var show = true
    var ask = false
    var title = "Show Do Not Disturb on your island?"
    var yes = "Yes"
    var no = "No"
  }
  static func from(_ v: Any?) -> In? {
    guard let d = v as? [String: Any] else { return nil }
    func word(_ x: Any?, _ fallback: String, _ n: Int) -> String {
      let s = ((x as? String) ?? "").replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
      return s.isEmpty ? fallback : String(s.prefix(n))
    }
    var m = In()
    m.show = (d["show"] as? Bool) != false
    m.ask = m.show && (d["ask"] as? Bool) == true
    let w = d["words"] as? [String: Any]
    m.title = word(w?["title"], m.title, 80); m.yes = word(w?["yes"], m.yes, 12); m.no = word(w?["no"], m.no, 12)
    return m
  }

  /// The moon in the island: Do Not Disturb on and the page's choice on.
  static func visible(dndOn: Bool, moon: In?) -> Bool { dndOn && (moon?.show ?? false) }

  /// The island's looks that have the moon: the closed rows (the pill, Drop below the notch, the black band over a full screen
  /// app). Not while it is open (hover, a card, a timer), not in Edit mode's hint, and not in Slim or Halo (no room beside the
  /// camera, and Halo shows nothing).
  static func drawable(inBar: Bool, expanded: Bool, popping: Bool, timerOn: Bool, editHint: Bool, pill: Bool, notchStyle: String) -> Bool {
    if inBar { return true }
    if popping || timerOn || expanded || editHint { return false }
    return pill || notchStyle == "drop"
  }

  /// Why the first time card does not show right now (nil: it may show).
  enum Hold: String { case noMoon, answered, askedHere, notDrawn, notOnScreen, protected, locked, test }
  static func askHold(dndOn: Bool, moon: In?, askedHere: Bool, drawn: Bool, onScreen: Bool, protectedFront: Bool, locked: Bool, test: Bool) -> Hold? {
    if test { return .test }
    if protectedFront { return .protected }
    if locked { return .locked }
    guard visible(dndOn: dndOn, moon: moon) else { return .noMoon }
    guard moon?.ask == true else { return .answered }
    if askedHere { return .askedHere }
    if !onScreen { return .notOnScreen }
    if !drawn { return .notDrawn }
    return nil
  }

  /// The answers the page understands (src/dndisland.ts).
  enum Answer: String { case seen, yes, no, closed }
  /// The card goes by itself after this long without an answer (that counts as Yes).
  static let askShowFor: Double = 20

  /// The card while it is open must close at once when one of these turns up (it then counts as closed).
  static func mustClose(protectedFront: Bool, locked: Bool, islandOnScreen: Bool, dndOn: Bool) -> Bool {
    protectedFront || locked || !islandOnScreen || !dndOn
  }

  /// The sound as the island's moon comes or goes: only on a change (never on the first look), never while the Tab list is up
  /// (its own moon plays it then), only with the island's sound switch on, Do Not Disturb letting sounds through (so turning it
  /// on is quiet unless sounds were let through) and private mode off.
  static func cue(was: Bool?, now: Bool, overlayShown: Bool, soundsOn: Bool, dndMutesSounds: Bool, privateOn: Bool) -> String? {
    guard let was, was != now, !overlayShown, soundsOn, !dndMutesSounds, !privateOn else { return nil }
    return now ? "dnd-on" : "dnd-off"
  }

  // ---------- the look ----------
  /// Apple's Focus purple and its lighter tints (the web's views/dndmoon.css has the same).
  static let purple = (r: 0x5E / 255.0, g: 0x5C / 255.0, b: 0xE6 / 255.0)
  static let light = (r: 0x7D / 255.0, g: 0x7A / 255.0, b: 0xFF / 255.0)
  static let pale = (r: 0xB7 / 255.0, g: 0xB5 / 255.0, b: 0xFF / 255.0)
  /// One slow levitation: how high it floats (points, up is negative), its tilt (degrees) and the glow's strength (0...1).
  static let floatPeriod: Double = 4.2
  static func float(t: Double, size: Double, calm: Bool) -> (dy: Double, tilt: Double, glow: Double) {
    if calm { return (0, 0, 0.75) }
    let p = sin(t * 2 * .pi / floatPeriod)
    let amp = max(0.6, min(1.6, size * 0.09))
    return (-amp * p, 2 * p, 0.75 + 0.25 * p)
  }
  /// The crescent: a circle with a round bite out of its top right, as fractions of the moon's size (the bite's size and where
  /// its centre sits from the moon's centre, y down). Shared with the card.
  static let bite = (scale: 0.8, dx: 0.3, dy: -0.26)

  // ---------- the card ----------
  static let cardSize = CGSize(width: 292, height: 96)
  static let cardMargin: CGFloat = 24
  static let cardGap: CGFloat = 8
  /// The card's window (bottom left origin, points): centred under the island's shape with a small gap, kept on its screen.
  static func cardFrame(island: CGRect, screen: CGRect) -> CGRect {
    let w = cardSize.width + cardMargin * 2, h = cardSize.height + cardMargin * 2
    var x = island.midX - w / 2
    x = min(max(x, screen.minX + 4 - cardMargin), screen.maxX - 4 + cardMargin - w)
    var y = island.minY - cardGap - cardSize.height - cardMargin
    y = max(y, screen.minY + 4 - cardMargin)
    return CGRect(x: x, y: y, width: w, height: h).integral
  }
  /// The card's motion: it drops out of the island (spring) or, with Reduce motion, only fades. Seconds.
  static func motion(reduce: Bool) -> (inDur: Double, outDur: Double, drop: Double, startScale: Double) {
    reduce ? (0.22, 0.18, 0, 1) : (0.55, 0.3, -18, 0.55)
  }
}
