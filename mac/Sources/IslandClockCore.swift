import Foundation
import CoreGraphics

// Master 1.80 island timers (the developer, 1 Dec 2026). The SAME rules as web src/core/islandclock.ts (tests/islandclock.test.ts);
// this copy is what the Mac runs. Pure values only: no window, no clock of its own, no sound (tests/island-clock-test.sh).
// IslandTimerDock.swift draws it.
//
//  - The page sends the island state's `clock`: the task's id, the wall clock time its work counts from, its expected minutes,
//    what shows (a timer, a stopwatch, or nothing: "Turn on timer"), the picked designs and the clock's own spot off the island.
//  - A TIMER (10 designs) counts the expected time down; it never shows on a task with no expected time. A STOPWATCH (10 designs)
//    counts the time spent up on any task. The Mac counts by itself from `since`.
//  - Its spot off the island (dock) is the clock's centre as fractions of its screen's visible area, x from the left, y from the
//    top, so it lands in the same place on a bigger or smaller screen. nil: on the island, its top right.

struct ClockWords: Equatable {
  var turnOn = "Turn on timer"
  var off = "Turn off"
  var show = "Show animations"
  var timers = "Timer"
  var watches = "Stopwatch"
  var reset = "Reset to default"
  var drag = "Drag to move"
}

struct ClockIn: Equatable {
  enum Show: String { case timer, watch }
  var id: String
  /** Seconds since 1970 the work counts from (breaks already taken off by the page). */
  var since: Double
  var est: Int
  var shows: Show?
  var on: Bool?
  var kind: String
  var timer: String
  var watch: String
  var dock: CGPoint?
  var words = ClockWords()
  /** The design that shows now, or nil. */
  var design: String? { shows.map { $0 == .timer ? timer : watch } }
}

enum IslandClockCore {
  /** The ids and names, in the page's order (src/core/islandclock.ts TIMERS and WATCHES). */
  static let timers: [(k: String, name: String)] = [("ring", "Ring"), ("cw", "Clockwise ring"), ("sand", "Sand timer"), ("text", "Time left"),
    ("line", "Line"), ("bar", "Island bar"), ("pie", "Pie"), ("dot", "Shrinking dot"), ("battery", "Battery"), ("candle", "Candle")]
  static let watches: [(k: String, name: String)] = [("digits", "Digits"), ("words", "Plain words"), ("sweep", "Stopwatch"), ("orbit", "Orbit"),
    ("fill", "Hour ring"), ("pulse", "Pulse"), ("ticks", "Ticks"), ("stack", "Stack"), ("flip", "Flip clock"), ("comet", "Comet")]
  static func isTimer(_ k: String) -> Bool { timers.contains { $0.k == k } }
  static func isWatch(_ k: String) -> Bool { watches.contains { $0.k == k } }
  static func name(_ k: String) -> String { (timers + watches).first { $0.k == k }?.name ?? k }
  /** Designs drawn along the island itself rather than in the clock's spot (the line under the task, the bar along the bottom). */
  static func drawnOnIsland(_ k: String) -> Bool { k == "line" || k == "bar" }

  // ---------- the page's part, checked ----------
  static func from(_ v: Any?) -> ClockIn? {
    guard let d = v as? [String: Any], let id = d["id"] as? String, !id.isEmpty, id.count <= 64,
          let since = (d["since"] as? NSNumber)?.doubleValue, since.isFinite, since > 0 else { return nil }
    let est = max(0, min(1440, (d["est"] as? NSNumber)?.intValue ?? 0))
    let timer = (d["timer"] as? String).flatMap { isTimer($0) ? $0 : nil } ?? "ring"
    let watch = (d["watch"] as? String).flatMap { isWatch($0) ? $0 : nil } ?? "digits"
    var shows = (d["show"] as? String).flatMap { ClockIn.Show(rawValue: $0) }
    if shows == .timer && est == 0 { shows = .watch }   // never a timer without an expected time
    var w = ClockWords()
    if let o = d["words"] as? [String: Any] {
      func s(_ k: String, _ def: String) -> String { let x = (o[k] as? String) ?? ""; return x.isEmpty ? def : String(x.prefix(60)) }
      w = ClockWords(turnOn: s("turnOn", w.turnOn), off: s("off", w.off), show: s("show", w.show), timers: s("timers", w.timers),
                     watches: s("watches", w.watches), reset: s("reset", w.reset), drag: s("drag", w.drag))
    }
    return ClockIn(id: id, since: since / 1000, est: est, shows: shows, on: d["on"] as? Bool, kind: (d["kind"] as? String) == "watch" ? "watch" : "timer",
                   timer: timer, watch: watch, dock: dock(d["dock"]), words: w)
  }
  static func dock(_ v: Any?) -> CGPoint? {
    guard let o = v as? [String: Any], let x = (o["x"] as? NSNumber)?.doubleValue, let y = (o["y"] as? NSNumber)?.doubleValue,
          x.isFinite, y.isFinite else { return nil }
    return CGPoint(x: min(1, max(0, x)), y: min(1, max(0, y)))
  }

  // ---------- the numbers ----------
  /** Seconds of work so far (never below 0). */
  static func elapsed(_ c: ClockIn, now: Double) -> Double { max(0, now - c.since) }
  /** Seconds of the expected time left (never below 0), or nil with none. */
  static func leftSecs(_ c: ClockIn, now: Double) -> Double? { c.est > 0 ? max(0, Double(c.est) * 60 - elapsed(c, now: now)) : nil }
  /** 1 at the start to 0 when the expected time is up (0 with none). */
  static func left(_ c: ClockIn, now: Double) -> Double {
    guard let l = leftSecs(c, now: now) else { return 0 }
    return min(1, l / (Double(c.est) * 60))
  }
  /** "12:34", "1:02:03" (counting up). */
  static func digits(_ secs: Double) -> String {
    let s = max(0, Int(secs.rounded(.down))), h = s / 3600, m = (s % 3600) / 60, x = s % 60
    return h > 0 ? String(format: "%d:%02d:%02d", h, m, x) : String(format: "%d:%02d", m, x)
  }
  /** "0m", "12m", "1h", "1h 5m" (counting up, whole minutes down). */
  static func spentShort(_ secs: Double) -> String {
    let n = max(0, Int((secs / 60).rounded(.down))), h = n / 60, m = n % 60
    return h == 0 ? "\(m)m" : m == 0 ? "\(h)h" : "\(h)h \(m)m"
  }
  /** "16m" (time left, minutes rounded up), the same as IslandProgressCore.leftShort. */
  static func leftShort(_ secs: Double) -> String {
    let n = max(0, Int((secs / 60).rounded(.up))), h = n / 60, m = n % 60
    return h == 0 ? "\(m)m" : m == 0 ? "\(h)h" : "\(h)h \(m)m"
  }

  // ---------- the 5 second samples (Show animations, a hovered design) ----------
  static let sampleFor: Double = 5
  /** A timer sample: full to empty over 5 seconds. */
  static func sampleLeft(_ t: Double) -> Double { min(1, max(0, 1 - t / sampleFor)) }
  /** A stopwatch sample: an hour of work in 5 seconds (so the hands, the ring and the ticks all move). */
  static func sampleElapsed(_ t: Double) -> Double { min(sampleFor, max(0, t)) / sampleFor * 3600 }

  // ---------- what the menu and the bar send to the page (core/islandclock.ts clockChange) ----------
  static func json(_ o: [String: Any]) -> String {
    guard let d = try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]), let s = String(data: d, encoding: .utf8) else { return "{}" }
    return s
  }
  /** Picking a design: that family, that design, on. nil for an unknown id. */
  static func pick(_ k: String) -> [String: Any]? {
    if isTimer(k) { return ["on": true, "kind": "timer", "timer": k] }
    if isWatch(k) { return ["on": true, "kind": "watch", "watch": k] }
    return nil
  }
  static let turnOn: [String: Any] = ["on": true]
  static let turnOff: [String: Any] = ["on": false]
  static let reset: [String: Any] = ["dock": NSNull()]
  static func moved(_ p: CGPoint) -> [String: Any] { ["dock": ["x": (Double(p.x) * 10000).rounded() / 10000, "y": (Double(p.y) * 10000).rounded() / 10000]] }

  // ---------- its spot off the island ----------
  /** The window's frame for a kept spot (fractions, y from the top) on a screen's visible area, kept fully on it. */
  static func frame(for dock: CGPoint, visible v: CGRect, size: CGSize) -> CGRect {
    let cx = v.minX + v.width * dock.x, cy = v.maxY - v.height * dock.y
    var r = CGRect(x: (cx - size.width / 2).rounded(), y: (cy - size.height / 2).rounded(), width: size.width, height: size.height)
    r.origin.x = min(max(r.minX, v.minX), v.maxX - size.width)
    r.origin.y = min(max(r.minY, v.minY), v.maxY - size.height)
    return r
  }
  /** The spot to keep for a centre on screen (bottom left origin), as fractions of the visible area. */
  static func spot(center c: CGPoint, visible v: CGRect) -> CGPoint {
    guard v.width > 0, v.height > 0 else { return CGPoint(x: 0.5, y: 0.5) }
    return CGPoint(x: min(1, max(0, (c.x - v.minX) / v.width)), y: min(1, max(0, (v.maxY - c.y) / v.height)))
  }
  /** Let go over the island (or just round it): back on the island instead of a spot of its own. */
  static let homeMargin: CGFloat = 18
  static func backOnIsland(center c: CGPoint, island: CGRect?) -> Bool {
    guard let i = island else { return false }
    return i.insetBy(dx: -homeMargin, dy: -homeMargin).contains(c)
  }
  /** How far the pointer moves on the grey bar before it is a drag (less is nothing). */
  static let dragStart: CGFloat = 4
  /** The clock's own window: the face plus room for the grey bar above it. Small, never more. */
  static let dockSize = CGSize(width: 96, height: 58)

  // ---------- the turn on and pull out motion (IslandTimerDock.swift plays it) ----------
  /** 0 to 1 over `dur` seconds, a spring that overshoots once (the turn on pop). Reduce motion: straight to 1. */
  static func pop(_ t: Double, dur: Double = 0.7, reduce: Bool) -> Double {
    if reduce || t >= dur { return 1 }
    if t <= 0 { return 0 }
    let x = t / dur
    return 1 - exp(-6 * x) * cos(x * .pi * 2.6)
  }
}
