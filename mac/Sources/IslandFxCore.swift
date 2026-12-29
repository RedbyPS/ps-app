import Foundation

// Master 1.87 (the developer): rain, snow and lightning inside the Dynamic Island, off unless picked (web src/core/lookfx.ts
// says which effect and colour; Settings, Dynamic Island, Look). Pure numbers: no window, no clock, no drawing.
// IslandFx.swift draws them; tests/island-fx-test.sh checks them against the page's own numbers.
//
// The rain and snow are the Tab list's rain (web core/rain.ts, Steady rain and Soft snowfall at the middle amount) tuned
// to a surface this small (web core/lookfx.ts fxTune): the pixel speed of a 160 point band, shorter streaks or smaller
// flakes, at most 28 drops. Every drop's place is a sum of the time, so nothing is kept between frames and a frame can
// be drawn for any moment (the self test draws frames at set times and compares them).
// Lightning flashes like the Overdue card's bolts (web views/overduelook.css od-strike, lookfx.css lfx-strike): a step
// at a few set moments of a 3.6 second cycle, so the island is only redrawn at those moments, about four times a second
// while a bolt is due and never in between.

enum IslandFxKind: String { case none, rain, snow, lightning }

/// What the page sent (island state `fx`): unknown kinds are none, a colour that is not "#rrggbb" is the default.
struct IslandFxIn: Equatable {
  var kind: IslandFxKind = .none
  var bolt = IslandFxCore.boltDefault
  static func from(_ v: Any?) -> IslandFxIn {
    guard let d = v as? [String: Any] else { return IslandFxIn() }
    let k = IslandFxKind(rawValue: (d["kind"] as? String) ?? "") ?? .none
    let b = (d["bolt"] as? String).flatMap { s -> String? in
      s.count == 7 && s.hasPrefix("#") && UInt32(s.dropFirst(), radix: 16) != nil ? s.lowercased() : nil
    } ?? IslandFxCore.boltDefault
    return IslandFxIn(kind: k, bolt: b)
  }
}

enum IslandFxCore {
  static let boltDefault = "#8ab4ff"
  /// At most 30 frames a second for rain and snow (web FX_FRAME_MS).
  static let frameInterval = 1.0 / 30
  static let maxDrops = 28

  struct Spec: Equatable {
    var drops: Int
    var speed: (Double, Double)    // surface heights a second
    var len: (Double, Double)      // points: a streak's length, or a flake's radius
    var slant: Double
    var gust: Double
    var alpha: (Double, Double)
    var width: Double
    var snow: Bool
    static func == (a: Spec, b: Spec) -> Bool {
      a.drops == b.drops && a.speed == b.speed && a.len == b.len && a.slant == b.slant && a.gust == b.gust && a.alpha == b.alpha && a.width == b.width && a.snow == b.snow
    }
  }

  /// web core/rain.ts rainSpec(kind, 50, w, h) for "steady" and "snowfall", then core/lookfx.ts fxTune(spec, h).
  static func spec(_ kind: IslandFxKind, w: Double, h: Double) -> Spec {
    let a = 0.2 + 0.8 * 50 / 100
    let area = max(0.25, min(3, (max(0, w) * max(0, h)) / (1440 * 900)))
    func n(_ base: Double) -> Int { max(0, min(700, Int((base * a * area).rounded()))) }
    var s: Spec
    switch kind {
    case .rain: s = Spec(drops: n(260), speed: (0.9, 1.35), len: (14, 26), slant: 0.02, gust: 0, alpha: (0.14, 0.38), width: 1.1, snow: false)
    case .snow: s = Spec(drops: n(200), speed: (0.045, 0.13), len: (1, 4.5), slant: 0.08, gust: 0.3, alpha: (0.24, 0.7), width: 1, snow: true)
    case .none, .lightning: return Spec(drops: 0, speed: (0, 0), len: (0, 0), slant: 0, gust: 0, alpha: (0, 0), width: 0, snow: false)
    }
    let tall = max(1, h), v = max(1, 160 / tall)
    let k = s.snow ? max(0.5, min(1, tall / 60)) : max(0.35, min(1, tall / 120))
    s.drops = min(maxDrops, s.drops)
    s.speed = (s.speed.0 * v, s.speed.1 * v)
    s.len = (s.len.0 * k, s.len.1 * k)
    return s
  }

  /// A steady number from 0 to 1 for drop i and slot j (no randomness kept between frames).
  static func seed(_ i: Int, _ j: Int) -> Double {
    let x = sin(Double(i) * 12.9898 + Double(j) * 78.233) * 43758.5453
    return x - x.rounded(.down)
  }

  struct Drop: Equatable { var x: Double; var y: Double; var len: Double; var alpha: Double; var width: Double }
  /// Drop i at time t on a w by h surface: where it is (its lower end, or a flake's centre), its length or radius and
  /// how strong it is. It falls at its own speed, wraps round to the top, drifts with the slant (and a flake sways).
  static func drop(_ i: Int, t: Double, w: Double, h: Double, spec s: Spec) -> Drop {
    let z = seed(i, 0)
    let len = (s.len.0 + (s.len.1 - s.len.0) * seed(i, 1)) * (0.55 + 0.45 * z)
    let v = (s.speed.0 + (s.speed.1 - s.speed.0) * seed(i, 2)) * (0.6 + 0.4 * z) * h
    let span = h + len + 4
    var y = (seed(i, 3) * span + t * v).truncatingRemainder(dividingBy: span)
    y -= len
    let gust = s.gust * (sin(t * 0.35) + 0.5 * sin(t * 0.9 + 1.3))
    var x = seed(i, 4) * (w + 20) - 10 + (y + len) * (s.slant + gust)
    if s.snow { x += 21 / (0.7 + z) * sin(t * (0.7 + z) + Double(i)) * 0.25 }
    let wrap = w + 20
    x = ((x + 10).truncatingRemainder(dividingBy: wrap) + wrap).truncatingRemainder(dividingBy: wrap) - 10
    let mid = z
    return Drop(x: x, y: y, len: len, alpha: s.alpha.0 + (s.alpha.1 - s.alpha.0) * mid, width: s.width * (0.55 + 0.7 * mid))
  }

  // ---------- lightning ----------
  /// The three bolts (web core/lookfx.ts BOLT_PATHS, a 100 by 40 box stretched over the island) and when each strikes.
  static let boltPaths: [[(Double, Double)]] = [
    [(8, 0), (14, 12), (10, 13), (18, 28), (13, 29), (20, 40)],
    [(52, 0), (46, 10), (51, 11), (44, 24), (49, 25), (42, 40)],
    [(90, 0), (85, 14), (90, 15), (83, 40)],
  ]
  /// (cycle seconds, delay seconds) of each bolt (lookfx.css: 3.6 s, the second 1.3 s later, the third 2.5 s later on 4.4 s).
  static let boltTiming: [(Double, Double)] = [(3.6, 0), (3.6, 1.3), (4.4, 2.5)]
  /// The steps of one strike through its cycle (web BOLT_KEYS): dark, a flash, a flicker, a second flash, dark.
  static let boltKeys: [(Double, Double)] = [(0, 0), (0.08, 0.95), (0.1, 0.1), (0.12, 0.8), (0.16, 0), (1, 0)]
  /// How bright a bolt is at time t (seconds since the effect started).
  static func boltAlpha(_ b: Int, t: Double) -> Double {
    let (cycle, delay) = boltTiming[b]
    let local = t - delay
    if local < 0 { return 0 }
    let p = local.truncatingRemainder(dividingBy: cycle) / cycle
    for i in 1..<boltKeys.count where p < boltKeys[i].0 { return boltKeys[i - 1].1 }
    return 0
  }
  /// The soft flash of the whole island with the first bolt (lookfx.css lfx-flash: .3 then .2).
  static func flashAlpha(t: Double) -> Double {
    let a = boltAlpha(0, t: t)
    return a >= 0.9 ? 0.3 : a >= 0.7 ? 0.2 : 0
  }
  /// The moments after `t` (seconds) when any bolt changes, the next `count` of them: the island is redrawn only then.
  static func boltChanges(after t: Double, count: Int) -> [Double] {
    var out = Set<Double>()
    for (cycle, delay) in boltTiming {
      let first = max(0, ((t - delay) / cycle).rounded(.down))
      for c in 0...(count + 1) {
        for k in boltKeys.dropFirst() where k.0 < 1 {
          let at = delay + (first + Double(c) + k.0) * cycle
          if at > t { out.insert(at) }
        }
      }
    }
    return Array(out.sorted().prefix(count))
  }

  /// Whether the effect moves now: one is picked, the island is on screen (not away, not hidden by its grab line, not in
  /// the black bar over a full screen app), Low Power Mode is off (Master's own and the Mac's) and Reduce motion is off.
  static func runs(kind: IslandFxKind, onScreen: Bool, inBar: Bool, lowPower: Bool, reduceMotion: Bool) -> Bool {
    kind != .none && onScreen && !inBar && !lowPower && !reduceMotion
  }
}
