import Foundation
import CoreGraphics

// Master 1.87 check-ins out of the island (the developer, 9 Dec 2026): the progress check-in ("You've been working on <task> for 30 minutes")
// and the bedtime check-in ("You've been going to bed late"). Pure values only (tests/island-checkin-test.sh): no window, no clock
// of its own, no sound played. IslandCheckIn.swift draws them; the page's rules are web src/core/checkin.ts and
// src/core/bedcheck.ts.
//
// The morph: ONE still window (the stage) covers the island and the middle of its screen. Inside it the island's own shape grows
// from exactly where the island is (the same rectangle, the same flat top under the notch or the same round pill) into a centred
// card, driven by one number, t (0 the island, 1 the card), on one spring. Nothing moves the window, so nothing jumps or
// flickers, and there is no separate black box: the real island hides only once the stage draws its shape on top of it. The
// words come in over the last part of the growth. Going back is the same number run back to 0 (it shrinks into the island), then
// the real island takes over and does its own landing bounce (Island.moment(.cardBack)) with a soft sound.
// Every frame is a pure function of t, so the self test draws the very frames the animation shows (IslandCheckIn.selfTest).

enum CheckInCore {
  // ---------- the morph ----------
  struct Frame: Equatable {
    var rect: CGRect
    var top: CGFloat
    var bottom: CGFloat
    /// The words' opacity (0 until the shape is nearly the card's size).
    var content: Double
    /// The card's own chrome (sheen, edge, shadow): none on the island, full on the card.
    var chrome: Double
  }
  /** From the island (`from`, in the stage, top left origin) to the card (`to`). Radii: the island's top and bottom (a notch island
   *  is flat on top), the card's all round. */
  struct Morph: Equatable {
    var from: CGRect
    var to: CGRect
    var fromTop: CGFloat
    var fromBottom: CGFloat
    var toRadius: CGFloat = cardRadius

    func at(_ t: Double) -> Frame {
      // The geometry follows t a little past 1 (the spring's small overshoot reads as the card settling), never below 0 (it
      // never shrinks smaller than the island).
      let g = CGFloat(min(maxOver, max(0, t)))
      func lerp(_ a: CGFloat, _ b: CGFloat, _ k: CGFloat) -> CGFloat { a + (b - a) * k }
      // The island pours into the card: the edge nearest the card leads and the far edge lags, so the shape stays joined to the
      // island while it grows, stretches towards the card, then lets go and gathers into it (and the reverse going back).
      // Past 1 (the spring's overshoot) every edge follows g, so the card settles as one piece.
      let lead = g <= 1 ? 1 - (1 - g) * (1 - g) : g, lag = g <= 1 ? g * g : g
      let down = to.midY >= from.midY   // top left coordinates: the card below the island (the usual case)
      let y0 = lerp(from.minY, to.minY, down ? lag : lead), y1 = lerp(from.maxY, to.maxY, down ? lead : lag)
      let x0 = lerp(from.minX, to.minX, g), x1 = lerp(from.maxX, to.maxX, g)
      let r = CGRect(x: x0, y: y0, width: max(1, x1 - x0), height: max(1, y1 - y0))
      let w = r.width, h = r.height
      let k = CGFloat(min(1, max(0, t)))
      // The corners on the island's side stay the island's while it is joined to it; the far ones round off sooner.
      let near = k * k * k, far = k * k * (3 - 2 * k)
      let top = fromTop + (toRadius - fromTop) * (down ? near : far), bottom = fromBottom + (toRadius - fromBottom) * (down ? far : near)
      return Frame(rect: r, top: min(top, h / 2, w / 2), bottom: min(bottom, h / 2, w / 2),
                   content: smooth((t - wordsFrom) / (wordsTo - wordsFrom)), chrome: smooth(t / 0.6))
    }
    /** Every point any frame between t = a and t = b can touch (the frame diffs check nothing changes outside it). */
    func area(_ a: Double, _ b: Double, shadow: CGFloat = shadowReach) -> CGRect {
      var u = at(a).rect.union(at(b).rect)
      for i in 0...20 { u = u.union(at(a + (b - a) * Double(i) / 20).rect) }
      return u.insetBy(dx: -shadow, dy: -shadow)
    }
  }
  static let cardRadius: CGFloat = 26
  static let maxOver = 1.04
  static let wordsFrom = 0.62, wordsTo = 0.95
  /// The first moment: the stage's shape takes the island's place (a soft cross fade on the spot) before anything moves.
  static let handOver = 0.1
  /// The card's soft shadow reaches this far (radius 26, 12 down).
  static let shadowReach: CGFloat = 46
  static func smooth(_ x: Double) -> Double { let c = min(1, max(0, x)); return c * c * (3 - 2 * c) }

  /** The stage: the island and the card with room for the shadow, in screen points (bottom left origin). */
  static func stage(island: CGRect, card: CGRect, margin: CGFloat = 56) -> CGRect {
    island.union(card).insetBy(dx: -margin, dy: -margin).integral
  }
  /** A screen rectangle in the stage's own top left coordinates. */
  static func local(_ r: CGRect, in stage: CGRect) -> CGRect {
    CGRect(x: r.minX - stage.minX, y: stage.maxY - r.maxY, width: r.width, height: r.height)
  }
  /** Where a card opens: the middle of the island's screen, a little above the centre (where the eye rests). */
  static func middle(of screen: CGRect, size: CGSize) -> CGRect {
    CGRect(x: (screen.midX - size.width / 2).rounded(), y: (screen.midY - size.height / 2 + screen.height * 0.08).rounded(), width: size.width, height: size.height)
  }
  /** With the island not on screen (switched off, hidden): a small stand-in pill at the top centre, under the menu bar. */
  static func standIn(screen: CGRect, menuBar: CGFloat = 24) -> CGRect {
    CGRect(x: (screen.midX - 90).rounded(), y: screen.maxY - menuBar - 6 - 32, width: 180, height: 32)
  }

  // ---------- the springs (what SwiftUI's .spring(response:dampingFraction:) plays) ----------
  struct Spring: Equatable { var response: Double; var damping: Double }
  /// Out of the island: lively, a small overshoot as it lands in the middle.
  static let out = Spring(response: 0.62, damping: 0.78)
  /// Back into the island: quick and nearly without overshoot, so it never shrinks past the island; the island bounces itself.
  static let back = Spring(response: 0.4, damping: 0.9)
  /** The value of a spring going from 0 to 1, `s` seconds after it starts. */
  static func spring(_ sp: Spring, _ s: Double) -> Double {
    guard s > 0 else { return 0 }
    let w0 = 2 * Double.pi / sp.response, z = sp.damping
    if z >= 1 { return 1 - exp(-w0 * s) * (1 + w0 * s) }
    let wd = w0 * (1 - z * z).squareRoot()
    return 1 - exp(-z * w0 * s) * (cos(wd * s) + (z * w0 / wd) * sin(wd * s))
  }
  /** When the spring is within `eps` of its end for good (checked on a 1/240 s grid). */
  static func settle(_ sp: Spring, eps: Double = 0.002) -> Double {
    var last = 0.0
    var s = 0.0
    while s < 5 {
      if abs(1 - spring(sp, s)) > eps { last = s }
      s += 1.0 / 240
    }
    return (last + 1.0 / 240 * 2)
  }
  /** t at `s` seconds: out from 0 to 1, back from 1 to 0. */
  static func tOut(_ s: Double) -> Double { spring(out, s) }
  static func tBack(_ s: Double) -> Double { 1 - spring(back, s) }

  // ---------- dismissing ----------
  /// Master 1.88: `lull` the Sleep chooser (LullIsland.swift), `woke` its "You slept for X" card.
  /// Master 1.90 `timeline`: a Timeline widgets reminder ("4 months until Sam and Alex's wedding", TimelineReminder.swift).
  /// Master 1.91 `intel`: a Master Intelligence suggestion card, `intelEvidence`: its evidence view (IntelCard.swift).
  enum Kind: String { case progress, bed, lull, woke, launch, restart, timeline, orbChoice, intel, intelEvidence }   // launch: the Dynamic Orb's Unable to launch card (1.88 orbfix); restart: Master 1.89 the restart notice (RestartNotice.swift); orbChoice: Master 1.90 the Dynamic Orb's one time choice (OrbChoice.swift)
  /** Escape and a double click anywhere close the progress check-in. The bedtime check-in closes only from its two buttons
   *  (Escape there goes back from the typing to the buttons). Master 1.88: Escape cancels the Sleep chooser at every step and
   *  closes the wake card, both with the bounce back; a double click closes neither (a quick double click on a choice must
   *  never throw the chooser away). */
  /// Master 1.90: Escape folds a timeline reminder back at once (a click on the card does too; a double click elsewhere does not).
  /// Master 1.91: Escape answers a suggestion card (as No) and closes its evidence view; a double click closes the evidence view only.
  static func closesOnEsc(_ k: Kind) -> Bool { k == .progress || k == .lull || k == .woke || k == .launch || k == .restart || k == .timeline || k == .orbChoice || k == .intel || k == .intelEvidence }
  static func closesOnDoubleClick(_ k: Kind, clicks: Int) -> Bool { (k == .progress || k == .intelEvidence) && clicks == 2 }

  // ---------- the sound of going back (the existing island tones' style, made in code) ----------
  struct Tone: Equatable { let f: Double; let to: Double?; let dur: Double; let peak: Double; let wave: Int; let at: Double }
  /// A short soft swoop down as it shrinks, then a round low "boop" as it lands in the island (timed with the landing bounce).
  static func backTones(landAt: Double) -> [Tone] {
    [Tone(f: 1180, to: 620, dur: 0.16, peak: 0.05, wave: 0, at: max(0, landAt - 0.2)),
     Tone(f: 330, to: 520, dur: 0.07, peak: 0.12, wave: 0, at: landAt),
     Tone(f: 990, to: nil, dur: 0.12, peak: 0.035, wave: 0, at: landAt + 0.045)]
  }

  // ---------- the yes gate (the page's core/bedcheck.ts isYes, the same rule) ----------
  static func isYes(_ s: String) -> Bool { s.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "yes" }

  // ---------- the bedtime card from the page ({type:"bedCheck", card}) ----------
  struct BedCard: Equatable {
    var key: String
    var title: String
    var line: String
    var know: String
    var bed: String
    var type: String
    var hint: String
  }
  static func bed(_ v: Any?) -> BedCard? {
    guard let d = v as? [String: Any], let key = d["key"] as? String, key.count <= 40, !key.isEmpty,
          ISO8601DateFormatter.check(key) else { return nil }
    func s(_ k: String, _ def: String, _ n: Int) -> String {
      let x = ((d[k] as? String) ?? "").replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
      return x.isEmpty ? def : String(x.prefix(n))
    }
    let line = s("line", "", 140)
    guard !line.isEmpty else { return nil }   // no average to say: the data is not solid, so nothing shows
    return BedCard(key: key, title: s("title", "You've been going to bed late", 80), line: line,
                   know: s("know", "I know what I'm doing", 40), bed: s("bed", "I will go to bed right now", 40),
                   type: s("type", "Type yes to carry on", 60), hint: s("hint", "yes", 12))
  }
  static let bedSize = CGSize(width: 420, height: 172)   // one size: the yes box takes the buttons' place
}

extension ISO8601DateFormatter {
  /** "2026-12-09T23:00:00.000Z" or without the milliseconds. */
  static func check(_ s: String) -> Bool {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if f.date(from: s) != nil { return true }
    f.formatOptions = [.withInternetDateTime]
    return f.date(from: s) != nil
  }
}
