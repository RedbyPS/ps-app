import Foundation
import CoreGraphics

// The Dynamic Orb's rules and numbers (the developer, 11 Dec 2026; the code says orbit, the person only ever reads "Dynamic Orb").
// A small circle with a branch to every running AI chat: orange while it works, green when it is done, red when it needs an
// answer. This file is plain values only: no window, no screen, no sound, no clock of its own, so tests/orbit-core-test.swift
// checks it on any Mac without putting anything on screen. It is a port of the approved prototype
// (ps-handover-notes/orbit-prototype/dist/index.html): the same spring, the same fan layout, the same throw, the same card
// placement, with the same numbers. OrbitEngine.swift runs them frame by frame, OrbitScene.swift draws, Orbit.swift owns the panel.
//
// Everything here works in the orb's own space: the top left corner of its screen is 0,0 and y grows downwards, in points,
// exactly as the prototype's page does. Orbit.swift turns that into Cocoa's bottom left coordinates at the edge.
//
// Local only (contract O1): the choices live in UserDefaults com.cincee.ps under "orbit.prefs" as JSON. Never in the vault,
// never synced, never sent anywhere. Chat names and states only reach this file, never a chat's words.

// MARK: - the choices

/// The three looks a running chat can have (the feed's states without closed).
enum OrbTone: String, Codable, CaseIterable { case work, done, need }

/// How the chats sit round the circle (contract O11 and O13), in the order the settings list them: Branches (the default),
/// Straight branches, Grid, Stack, Ring, Dots.
enum OrbLayout: String, Codable, CaseIterable { case branches, straight, grid, stack, ring, dots }

struct OrbitPrefs: Codable, Equatable {
  var enabled = true
  /// Master 1.89 (the developer): the orb sounds only going into or coming out of the island, On unless switched off.
  var sound = true
  var working = OrbitPrefs.defaults.work
  var done = OrbitPrefs.defaults.done
  var need = OrbitPrefs.defaults.need
  /// The circle's width and how far the chats sit from it, in points.
  var size: Double = 56
  var branch: Double = 120
  var docked = true
  /// Where it last rested outside the island, as fractions of its screen (0,0 top left to 1,1 bottom right), so the
  /// spot means the same on any screen size. nil: never placed, it takes the best spot (bottom right).
  var lastSpot: CGPoint?
  var firstRunDone = false
  var dockHintSeen = false
  var whatsNewSeen = false
  /// Picking a layout (also Branches again) forgets a newer build's name for one this build does not know.
  var layout: OrbLayout = .branches { didSet { unknownLayout = nil } }
  /// A layout name from a newer build: drawn as Branches here, and written back as it was so the newer build keeps it.
  private(set) var unknownLayout: String?

  enum CodingKeys: String, CodingKey { case enabled, sound, working, done, need, size, branch, docked, lastSpot, firstRunDone, dockHintSeen, whatsNewSeen, layout }

  /// The prototype's DEF: its colours and sizes.
  static let defaults = (work: "#ff9f1a", done: "#34d27b", need: "#ff4d5e")
  static let sizeRange = 40.0...88.0, branchRange = 70.0...220.0
  static let key = "orbit.prefs"

  init() {}
  /// Every field is optional on disk: a file from an older build, or one with a field missing, keeps what it has and
  /// takes the default for the rest. Values out of range are pulled back in.
  init(from d: Decoder) throws {
    let c = try d.container(keyedBy: CodingKeys.self)
    enabled = try c.decodeIfPresent(Bool.self, forKey: .enabled) ?? true
    sound = (try? c.decodeIfPresent(Bool.self, forKey: .sound)) ?? true
    working = try c.decodeIfPresent(String.self, forKey: .working) ?? OrbitPrefs.defaults.work
    done = try c.decodeIfPresent(String.self, forKey: .done) ?? OrbitPrefs.defaults.done
    need = try c.decodeIfPresent(String.self, forKey: .need) ?? OrbitPrefs.defaults.need
    size = try c.decodeIfPresent(Double.self, forKey: .size) ?? 56
    branch = try c.decodeIfPresent(Double.self, forKey: .branch) ?? 120
    docked = try c.decodeIfPresent(Bool.self, forKey: .docked) ?? true
    lastSpot = try c.decodeIfPresent(CGPoint.self, forKey: .lastSpot)
    firstRunDone = try c.decodeIfPresent(Bool.self, forKey: .firstRunDone) ?? false
    dockHintSeen = try c.decodeIfPresent(Bool.self, forKey: .dockHintSeen) ?? false
    whatsNewSeen = try c.decodeIfPresent(Bool.self, forKey: .whatsNewSeen) ?? false
    if let raw = try c.decodeIfPresent(String.self, forKey: .layout) {
      if let l = OrbLayout(rawValue: raw) { layout = l } else { layout = .branches; unknownLayout = String(raw.prefix(40)) }
    }
    let keep = unknownLayout
    self = cleaned()
    unknownLayout = keep
  }
  func encode(to e: Encoder) throws {
    var c = e.container(keyedBy: CodingKeys.self)
    try c.encode(enabled, forKey: .enabled)
    try c.encode(sound, forKey: .sound)
    try c.encode(working, forKey: .working); try c.encode(done, forKey: .done); try c.encode(need, forKey: .need)
    try c.encode(size, forKey: .size); try c.encode(branch, forKey: .branch)
    try c.encode(docked, forKey: .docked)
    try c.encodeIfPresent(lastSpot, forKey: .lastSpot)
    try c.encode(firstRunDone, forKey: .firstRunDone); try c.encode(dockHintSeen, forKey: .dockHintSeen); try c.encode(whatsNewSeen, forKey: .whatsNewSeen)
    try c.encode(unknownLayout ?? layout.rawValue, forKey: .layout)
  }

  /// The same choices with every value made safe to draw: real colours, sizes inside the sliders' ranges, a spot on the screen.
  func cleaned() -> OrbitPrefs {
    var p = self
    if OrbColor.parse(p.working) == nil { p.working = OrbitPrefs.defaults.work }
    if OrbColor.parse(p.done) == nil { p.done = OrbitPrefs.defaults.done }
    if OrbColor.parse(p.need) == nil { p.need = OrbitPrefs.defaults.need }
    p.working = p.working.lowercased(); p.done = p.done.lowercased(); p.need = p.need.lowercased()
    p.size = p.size.isFinite ? min(OrbitPrefs.sizeRange.upperBound, max(OrbitPrefs.sizeRange.lowerBound, p.size)) : 56
    p.branch = p.branch.isFinite ? min(OrbitPrefs.branchRange.upperBound, max(OrbitPrefs.branchRange.lowerBound, p.branch)) : 120
    if let s = p.lastSpot {
      p.lastSpot = s.x.isFinite && s.y.isFinite ? CGPoint(x: min(1, max(0, s.x)), y: min(1, max(0, s.y))) : nil
    }
    return p
  }
  func colour(_ t: OrbTone) -> String { t == .work ? working : t == .done ? done : need }

  /// What is kept on this Mac, or the defaults when nothing is (a fresh install, or the update that brings the orb).
  static func load(_ ud: UserDefaults = .standard) -> OrbitPrefs {
    guard let d = storedData(ud), let p = try? JSONDecoder().decode(OrbitPrefs.self, from: d) else { return OrbitPrefs() }
    return p
  }
  private static func storedData(_ ud: UserDefaults) -> Data? {
    ud.data(forKey: key) ?? ud.string(forKey: key)?.data(using: .utf8)
  }
  /// `keepStoredSwitch`: the on or off switch is written by the feed (it changes only that one field of the same record),
  /// so the orb reads what is kept before it writes and never puts an older answer back over it.
  func save(_ ud: UserDefaults = .standard, keepStoredSwitch: Bool = false) {
    var p = cleaned()
    if keepStoredSwitch, let d = OrbitPrefs.storedData(ud), let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any], let on = o["enabled"] as? Bool { p.enabled = on }
    if let d = try? JSONEncoder().encode(p) { ud.set(d, forKey: OrbitPrefs.key) }
  }
}

enum OrbColor {
  /// "#rrggbb" as three numbers from 0 to 1, or nil when it is not a colour.
  static func parse(_ s: String) -> (r: CGFloat, g: CGFloat, b: CGFloat)? {
    guard s.count == 7, s.hasPrefix("#"), let n = UInt32(s.dropFirst(), radix: 16) else { return nil }
    return (CGFloat((n >> 16) & 255) / 255, CGFloat((n >> 8) & 255) / 255, CGFloat(n & 255) / 255)
  }
}

// MARK: - the spring every motion runs on

/// The prototype's damped spring, stepped at 240 steps a second inside each frame. At rest it costs nothing.
struct OrbSpring {
  var x: Double
  var v = 0.0
  private var target: Double
  var k: Double
  var c: Double
  var eps: Double
  private(set) var rest = true
  init(_ x: Double, _ k: Double, _ c: Double, eps: Double = 0.002) { self.x = x; target = x; self.k = k; self.c = c; self.eps = eps }
  var t: Double {
    get { target }
    set { if newValue != target { target = newValue; rest = false } }
  }
  mutating func snap(_ value: Double) { x = value; target = value; v = 0; rest = true }
  mutating func kick(_ dv: Double) { v += dv; rest = false }
  mutating func tune(_ k: Double, _ c: Double) { self.k = k; self.c = c }
  mutating func wake() { rest = false }
  mutating func step(_ h: Double, _ n: Int) {
    for _ in 0..<n { let a = -k * (x - target) - c * v; v += a * h; x += v * h }
    if abs(x - target) < eps && abs(v) < eps * 20 { x = target; v = 0; rest = true }
  }
}

// MARK: - rectangles as the prototype has them (left, top, right, bottom)

struct OrbRect: Equatable {
  var l: CGFloat, t: CGFloat, r: CGFloat, b: CGFloat
  init(l: CGFloat, t: CGFloat, r: CGFloat, b: CGFloat) { self.l = l; self.t = t; self.r = r; self.b = b }
  init(_ l: CGFloat, _ t: CGFloat, w: CGFloat, h: CGFloat) { self.l = l; self.t = t; r = l + w; b = t + h }
  /// A square round a point.
  init(around p: CGPoint, radius: CGFloat) { l = p.x - radius; t = p.y - radius; r = p.x + radius; b = p.y + radius }
  var w: CGFloat { r - l }
  var h: CGFloat { b - t }
  var midX: CGFloat { (l + r) / 2 }
  var midY: CGFloat { (t + b) / 2 }
  var cg: CGRect { CGRect(x: l, y: t, width: w, height: h) }
  func inflate(_ m: CGFloat) -> OrbRect { OrbRect(l: l - m, t: t - m, r: r + m, b: b + m) }
  func union(_ o: OrbRect) -> OrbRect { OrbRect(l: min(l, o.l), t: min(t, o.t), r: max(r, o.r), b: max(b, o.b)) }
  /// The area two rectangles share (0 when they only touch).
  func over(_ o: OrbRect) -> CGFloat {
    let x = min(r, o.r) - max(l, o.l), y = min(b, o.b) - max(t, o.t)
    return x > 0 && y > 0 ? x * y : 0
  }
  /// How much of this rectangle lies outside another.
  func outside(_ bd: OrbRect) -> CGFloat { w * h - over(bd) }
  func contains(_ p: CGPoint) -> Bool { p.x >= l && p.x <= r && p.y >= t && p.y <= b }
  func inside(_ bd: OrbRect) -> Bool { l >= bd.l && r <= bd.r && t >= bd.t && b <= bd.b }
}

enum OrbMath {
  static func clamp(_ v: CGFloat, _ a: CGFloat, _ b: CGFloat) -> CGFloat { max(a, min(b, v)) }
  static func lerp(_ a: CGFloat, _ b: CGFloat, _ t: CGFloat) -> CGFloat { a + (b - a) * t }
  static func smooth(_ a: CGFloat, _ b: CGFloat, _ x: CGFloat) -> CGFloat { let t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }
  /// As JavaScript's Math.sign(v) || 1.
  static func sign1(_ v: CGFloat) -> CGFloat { v < 0 ? -1 : 1 }
  /// A point on a cubic curve given as 8 numbers (start, two handles, end).
  static func bez(_ cv: [CGFloat], _ t: CGFloat) -> CGPoint {
    let u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t
    return CGPoint(x: a * cv[0] + b * cv[2] + c * cv[4] + d * cv[6], y: a * cv[1] + b * cv[3] + c * cv[5] + d * cv[7])
  }
  /// The first part of a cubic curve, up to t.
  static func splitL(_ cv: [CGFloat], _ t: CGFloat) -> [CGFloat] {
    let ax = lerp(cv[0], cv[2], t), ay = lerp(cv[1], cv[3], t), bx = lerp(cv[2], cv[4], t), by = lerp(cv[3], cv[5], t)
    let cx = lerp(cv[4], cv[6], t), cy = lerp(cv[5], cv[7], t)
    let dx = lerp(ax, bx, t), dy = lerp(ay, by, t), ex = lerp(bx, cx, t), ey = lerp(by, cy, t)
    return [cv[0], cv[1], ax, ay, dx, dy, lerp(dx, ex, t), lerp(dy, ey, t)]
  }
}

// MARK: - the places nothing may cover

/// One screen as the orb sees it: its size, the menu bar, the camera notch, the Dynamic Island, the Dock and anything else
/// to stay clear of. Built from the screen's own numbers (frame, visible frame, camera inset), never from a guess.
struct OrbZones: Equatable {
  var size: CGSize
  /// The menu bar's height: everything stays below it.
  var mb: CGFloat
  var notch: OrbRect?
  /// The Dynamic Island now, or nil when it is not on this screen (switched off, hidden, another screen).
  var island: OrbRect?
  /// The Dock: what the visible frame leaves out at the bottom or a side. Hidden Dock: nothing.
  var dock: [OrbRect]
  /// More to stay clear of for a while (the settings panel while it is open), already with its own margin.
  var extra: [OrbRect] = []

  /// Where the circle and the chats may be: the screen less a small edge, below the menu bar.
  var bounds: OrbRect { OrbRect(l: 8, t: mb + 8, r: size.width - 8, b: size.height - 8) }
  /// The notch and the island as one shape at the top.
  var top: OrbRect? {
    switch (notch, island) {
    case let (n?, i?): return n.union(i)
    case let (n?, nil): return n
    case let (nil, i?): return i
    default: return nil
    }
  }
  func obstacles(card: OrbRect? = nil) -> [OrbRect] {
    var o: [OrbRect] = []
    if let t = top { o.append(t.inflate(12)) }
    for d in dock { o.append(d.inflate(10)) }
    o.append(contentsOf: extra)
    if let c = card { o.append(c.inflate(10)) }
    return o
  }

  /// From one screen's Cocoa numbers (bottom left origin): its frame, its visible frame, the camera inset
  /// (safeAreaInsets.top), where the notch is across (0 wide: none) and the island's frame on screen, if it shows there.
  static func make(frame: CGRect, visible: CGRect, inset: CGFloat, notchLeft: CGFloat, notchW: CGFloat, island: CGRect?) -> OrbZones {
    let W = frame.width, H = frame.height
    let bar = frame.maxY - visible.maxY
    let mb = bar > 4 ? bar : (inset > 0 ? inset.rounded(.up) : 24)   // a hidden menu bar keeps its usual room (as the island does)
    var z = OrbZones(size: CGSize(width: W, height: H), mb: mb, notch: nil, island: nil, dock: [])
    if inset > 0, notchW > 0 { z.notch = OrbRect(notchLeft - frame.minX, 0, w: notchW, h: inset) }
    if let i = island, i.width > 1, i.height > 1, i.intersects(frame) {
      z.island = OrbRect(i.minX - frame.minX, frame.maxY - i.maxY, w: i.width, h: i.height)
    }
    let bottom = visible.minY - frame.minY, left = visible.minX - frame.minX, right = frame.maxX - visible.maxX
    if bottom > 4 { z.dock.append(OrbRect(0, H - bottom, w: W, h: bottom)) }
    if left > 4 { z.dock.append(OrbRect(0, 0, w: left, h: H)) }
    if right > 4 { z.dock.append(OrbRect(W - right, 0, w: right, h: H)) }
    return z
  }
  /// A point of this space on the Cocoa screen it was made from, and back.
  static func toScreen(_ p: CGPoint, frame: CGRect) -> CGPoint { CGPoint(x: frame.minX + p.x, y: frame.maxY - p.y) }
  static func fromScreen(_ p: CGPoint, frame: CGRect) -> CGPoint { CGPoint(x: p.x - frame.minX, y: frame.maxY - p.y) }
  static func toScreen(_ r: OrbRect, frame: CGRect) -> CGRect { CGRect(x: frame.minX + r.l, y: frame.maxY - r.b, width: r.w, height: r.h) }
}

// MARK: - the fan: chats sit on an arc facing the most open space

struct OrbBox: Equatable { var id: String; var w: CGFloat; var h: CGFloat }
struct OrbPlaced: Equatable {
  var id: String
  var cx: CGFloat, cy: CGFloat, w: CGFloat, h: CGFloat
  var rect: OrbRect { OrbRect(cx - w / 2, cy - h / 2, w: w, h: h) }
}
struct OrbFan: Equatable {
  var items: [OrbPlaced]
  /// How far from the centre the arc sits, whether the chats hang by a side edge (true) or by the top or bottom,
  /// and which way the fan faces.
  var D: CGFloat
  var horiz: Bool
  var sx: CGFloat, sy: CGFloat
}

enum OrbGeo {
  /// The prototype's fan(): chats on an arc round the circle. Facing left or right they hang by their side edge, facing up
  /// or down by their top or bottom edge, so every branch enters its chat straight. Each one is stepped along the arc until
  /// it clears the one before, then the whole fan is centred on th0. A fan that would spread too wide moves further out.
  static func fan(_ list: [OrbBox], cx: CGFloat, cy: CGFloat, r: CGFloat, th0: CGFloat, len: CGFloat) -> OrbFan {
    let horiz = abs(cos(th0)) > 0.42
    let sx = OrbMath.sign1(cos(th0)), sy = OrbMath.sign1(sin(th0))
    var D = r + len
    func place(_ c: OrbBox, _ a: CGFloat) -> OrbPlaced {
      let ax = cx + cos(a) * D, ay = cy + sin(a) * D
      return OrbPlaced(id: c.id, cx: horiz ? ax + sx * c.w / 2 : ax, cy: horiz ? ay : ay + sy * c.h / 2, w: c.w, h: c.h)
    }
    var out: [OrbPlaced] = []
    for _ in 0..<5 {
      var from = th0, spread: CGFloat = 0
      for _ in 0..<2 {
        out = []
        var a = from
        for i in 0..<list.count {
          if i == 0 { out.append(place(list[i], a)); continue }
          let prev = out[i - 1]
          var d: CGFloat = 0.02, q = place(list[i], a + d)
          while d < 1.4 && q.rect.inflate(7).over(prev.rect) > 0 { d += 0.015; q = place(list[i], a + d) }
          a += d
          out.append(q)
        }
        spread = a - from
        from = th0 - spread / 2
      }
      if spread <= (horiz ? 1.8 : 2.55) { break }
      D *= 1.2
    }
    return OrbFan(items: out, D: D, horiz: horiz, sx: sx, sy: sy)
  }

  /// The prototype's relax(): chats that still overlap each other, an obstacle or the edge are pushed apart for real.
  static func relax(_ ps: inout [OrbPlaced], bounds bd: OrbRect, obstacles obs: [OrbRect], vert: Bool) {
    for _ in 0..<40 {
      var moved = false
      for i in 0..<ps.count {
        for j in (i + 1)..<max(i + 1, ps.count) {
          let ra = ps[i].rect.inflate(4), rb = ps[j].rect.inflate(4)
          let ox = min(ra.r, rb.r) - max(ra.l, rb.l), oy = min(ra.b, rb.b) - max(ra.t, rb.t)
          guard ox > 0, oy > 0 else { continue }
          moved = true
          if vert || oy < ox { let d = OrbMath.sign1(ps[i].cy - ps[j].cy); ps[i].cy += d * oy / 2; ps[j].cy -= d * oy / 2 }
          else { let d = OrbMath.sign1(ps[i].cx - ps[j].cx); ps[i].cx += d * ox / 2; ps[j].cx -= d * ox / 2 }
        }
      }
      for i in 0..<ps.count {
        for ob in obs {
          let r = ps[i].rect
          if r.over(ob) <= 0 { continue }
          moved = true
          let all: [(CGFloat, CGFloat)] = [(ob.l - r.r, 0), (ob.r - r.l, 0), (0, ob.t - r.b), (0, ob.b - r.t)]
          let fits = all.filter { OrbRect(r.l + $0.0, r.t + $0.1, w: ps[i].w, h: ps[i].h).inside(bd) }
          // the shortest way out; the first of equals, as a stable sort would give
          var pick = (fits.isEmpty ? all : fits)[0]
          for o in (fits.isEmpty ? all : fits).dropFirst() where hypot(o.0, o.1) < hypot(pick.0, pick.1) { pick = o }
          ps[i].cx += pick.0; ps[i].cy += pick.1
        }
        ps[i].cx = OrbMath.clamp(ps[i].cx, bd.l + ps[i].w / 2, bd.r - ps[i].w / 2)
        ps[i].cy = OrbMath.clamp(ps[i].cy, bd.t + ps[i].h / 2, bd.b - ps[i].h / 2)
      }
      if !moved { break }
    }
  }

  struct Result: Equatable {
    var items: [OrbPlaced]
    var th0: CGFloat
    var horiz: Bool
    var sx: CGFloat, sy: CGFloat
    /// What still overlaps after everything was pushed apart (0: a clean fan).
    var resid: CGFloat
  }
  /// What is left overlapping: outside the bounds, on the circle, on an obstacle, on each other.
  static func residue(_ items: [OrbPlaced], bounds bd: OrbRect, obstacles obs: [OrbRect], circle: OrbRect) -> CGFloat {
    var resid: CGFloat = 0
    for p in items {
      let q = p.rect
      resid += q.outside(bd) * 4 + q.over(circle) * 3
      for ob in obs { resid += q.over(ob) * 3 }
    }
    for i in 0..<items.count { for j in (i + 1)..<max(i + 1, items.count) { resid += items[i].rect.over(items[j].rect) } }
    return resid
  }

  /// The prototype's layoutPills(): 36 directions are scored (room, obstacles, the way to the middle of the screen, sideways
  /// before up or down), the five best are pushed apart for real and the cleanest wins. One thing more than the prototype:
  /// while the winner still overlaps something, the next directions get the same chance, so a tight corner finds a clean
  /// fan where there is one. `even`: Straight branches (one even step between chats instead of each as close as it fits).
  static func layout(_ list: [OrbBox], center: CGPoint, r: CGFloat, len: CGFloat, zones z: OrbZones, card: OrbRect? = nil, even: Bool = false) -> Result? {
    guard !list.isEmpty else { return nil }
    let cx = center.x, cy = center.y
    let bd = z.bounds, obs = z.obstacles(card: card), cRect = OrbRect(around: center, radius: r).inflate(10)
    let mid = CGPoint(x: z.size.width / 2, y: (bd.t + bd.b) / 2), thc = atan2(mid.y - cy, mid.x - cx)
    var cands: [(pen: CGFloat, fan: OrbFan, th0: CGFloat)] = []
    for k in 0..<36 {
      let th0 = CGFloat(k) * .pi / 18
      let res = even ? evenFan(list, cx: cx, cy: cy, r: r, th0: th0, len: len) : fan(list, cx: cx, cy: cy, r: r, th0: th0, len: len)
      var pen: CGFloat = 0
      for p in res.items {
        pen += p.rect.outside(bd) * 4
        for ob in obs { pen += p.rect.over(ob) * 3 }
        pen += p.rect.over(cRect) * 3
      }
      for i in 0..<res.items.count { for j in (i + 1)..<max(i + 1, res.items.count) { pen += res.items[i].rect.over(res.items[j].rect) } }
      pen += (res.D - (r + len)) * 6 + (1 - cos(th0 - thc)) * 2500 + (res.horiz ? 0 : 9000)
      cands.append((pen, res, th0))
    }
    // a stable order, as the prototype's sort gives: equal scores keep the order of their directions
    let order = cands.indices.sorted { cands[$0].pen != cands[$1].pen ? cands[$0].pen < cands[$1].pen : $0 < $1 }
    func tried(_ i: Int) -> (score: CGFloat, r: Result) {
      var items = cands[i].fan.items
      relax(&items, bounds: bd, obstacles: obs + [cRect], vert: cands[i].fan.horiz)
      let resid = residue(items, bounds: bd, obstacles: obs, circle: cRect)
      return (resid * 4 + cands[i].pen, Result(items: items, th0: cands[i].th0, horiz: cands[i].fan.horiz, sx: cands[i].fan.sx, sy: cands[i].fan.sy, resid: resid))
    }
    var best: (score: CGFloat, r: Result)?
    for i in order.prefix(5) { let t = tried(i); if best == nil || t.score < best!.score { best = t } }
    if let b = best, b.r.resid > 0 {
      // the winner still overlaps: the first later direction that comes out clean takes its place
      for i in order.dropFirst(5) { let t = tried(i); if t.r.resid <= 0 { best = t; break } }
    }
    return best?.r
  }

  // MARK: the circle's own place

  /// Is a circle here fully in the bounds and off every obstacle?
  static func circleOK(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat, zones z: OrbZones) -> Bool {
    let bd = z.bounds
    if x - r < bd.l || x + r > bd.r || y - r < bd.t || y + r > bd.b { return false }
    let cr = OrbRect(x - r, y - r, w: 2 * r, h: 2 * r)
    return !z.obstacles().contains { cr.over($0) > 0 }
  }
  /// The prototype's safeCircle(): this point if the circle may rest there, else the nearest point where it may
  /// (searched outwards in rings). `radius` is the circle's own radius; it keeps `air` more round it (4 points, and in
  /// Dots enough for the dots' ring).
  static func safeCircle(_ p: CGPoint, radius: CGFloat, zones z: OrbZones, air: CGFloat = 4) -> CGPoint {
    let r = radius + air, bd = z.bounds
    let x = OrbMath.clamp(p.x, bd.l + r, max(bd.l + r, bd.r - r)), y = OrbMath.clamp(p.y, bd.t + r, max(bd.t + r, bd.b - r))
    if circleOK(x, y, r, zones: z) { return CGPoint(x: x, y: y) }
    var d: CGFloat = 8
    while d < 2400 {
      for i in 0..<36 {
        let a = CGFloat(i) / 36 * .pi * 2, nx = x + cos(a) * d, ny = y + sin(a) * d
        if circleOK(nx, ny, r, zones: z) { return CGPoint(x: nx, y: ny) }
      }
      d += 8
    }
    return CGPoint(x: x, y: y)
  }
  /// The best spot when it has never been placed: bottom right, clear of the Dock and everything else.
  static func bestSpot(radius: CGFloat, zones z: OrbZones, air: CGFloat = 4) -> CGPoint {
    let small = z.size.width < 600
    return safeCircle(CGPoint(x: z.size.width - (small ? 60 : 130), y: z.size.height - (small ? 180 : 200)), radius: radius, zones: z, air: air)
  }
  /// A kept spot (fractions of the screen) back on this screen, made safe; and the spot to keep for a resting point.
  static func point(for spot: CGPoint, radius: CGFloat, zones z: OrbZones, air: CGFloat = 4) -> CGPoint {
    safeCircle(CGPoint(x: spot.x * z.size.width, y: spot.y * z.size.height), radius: radius, zones: z, air: air)
  }
  static func spot(for p: CGPoint, zones z: OrbZones) -> CGPoint {
    guard z.size.width > 0, z.size.height > 0 else { return CGPoint(x: 0.9, y: 0.8) }
    func r4(_ v: CGFloat) -> CGFloat { (min(1, max(0, v)) * 10000).rounded() / 10000 }
    return CGPoint(x: r4(p.x / z.size.width), y: r4(p.y / z.size.height))
  }

  // MARK: the island as a place to tuck it

  /// How far in from the island's left end the tucked orb sits, and how wide it is there.
  static let dockInset: CGFloat = 19, dockSize: CGFloat = 20
  static func dockPoint(_ z: OrbZones) -> CGPoint? { z.island.map { CGPoint(x: $0.l + dockInset, y: $0.midY) } }
  /// Is a dragged circle over the island? The prototype's rule (inside its width with some slack, not below it), and one
  /// thing more for an island up in the menu bar or the notch, where the circle cannot follow: pressed against the top
  /// under it counts.
  static func overIsland(_ c: CGPoint, radius: CGFloat, zones z: OrbZones) -> Bool {
    guard let isl = z.island?.inflate(radius * 0.6) else { return false }
    return c.x > isl.l && c.x < isl.r && c.y < max(isl.b + 8, z.bounds.t + radius + 10)
  }
  /// 0 far away to 1 over the island, for the island to lean and glow as the orb comes near (it is 1 exactly when a
  /// drop would tuck it in).
  static func dockNearness(_ c: CGPoint, radius: CGFloat, zones z: OrbZones) -> Double {
    guard let isl = z.island else { return 0 }
    if overIsland(c, radius: radius, zones: z) { return 1 }
    let dx = max(isl.l - c.x, 0, c.x - isl.r), dy = max(isl.t - c.y, 0, c.y - isl.b)
    return Double(OrbMath.clamp(1 - hypot(dx, dy) / 170, 0, 0.85))
  }

  // MARK: the card beside the circle

  struct CardPlace: Equatable { var rect: OrbRect; var origin: CGPoint }
  /// The prototype's placeCard(): six places round the circle; the one that stays on screen, off the circle, off the
  /// obstacles and off the chats wins. `origin` is the corner it grows from (0,0 top left to 1,1 bottom right).
  static func placeCard(size: CGSize, center: CGPoint, radius: CGFloat, zones z: OrbZones, pills: [OrbRect]) -> CardPlace {
    let w = size.width, h = size.height, x = center.x, y = center.y, r = radius + 16, bd = z.bounds
    let cands: [(l: CGFloat, t: CGFloat, o: CGPoint)] = [
      (x - r - w, y - h / 2, CGPoint(x: 1, y: 0.5)), (x + r, y - h / 2, CGPoint(x: 0, y: 0.5)),
      (x - w / 2, y + r, CGPoint(x: 0.5, y: 0)), (x - w / 2, y - r - h, CGPoint(x: 0.5, y: 1)),
      (x - r - w, y - h - 8, CGPoint(x: 1, y: 1)), (x - r - w, y + 8, CGPoint(x: 1, y: 0)),
    ]
    let circle = OrbRect(x - r, y - r, w: 2 * r, h: 2 * r), obs = z.obstacles()
    var best: (pen: CGFloat, place: CardPlace)?
    for c in cands {
      let l = OrbMath.clamp(c.l, bd.l, bd.r - w), t = OrbMath.clamp(c.t, bd.t, bd.b - h), rc = OrbRect(l, t, w: w, h: h)
      var pen = rc.over(circle) * 20 + hypot(l - c.l, t - c.t) * 40
      for ob in obs { pen += rc.over(ob) * 5 }
      for p in pills { pen += rc.over(p) }
      if best == nil || pen < best!.pen { best = (pen, CardPlace(rect: rc, origin: c.o)) }
    }
    return best!.place
  }

  /// The settings panel opened over the circle: where it steps aside to (the side with more room first, then below),
  /// or nil when it need not move or there is no free place.
  static func aside(from c: CGPoint, radius r: CGFloat, panel: OrbRect, zones z: OrbZones) -> CGPoint? {
    let pr = panel.inflate(26)
    guard OrbRect(around: c, radius: r).over(pr) > 0 else { return nil }
    let bd = z.bounds
    let raw: [(CGPoint, CGFloat)] = [
      (CGPoint(x: pr.r + r + 6, y: c.y), bd.r - pr.r), (CGPoint(x: pr.l - r - 6, y: c.y), pr.l - bd.l), (CGPoint(x: c.x, y: pr.b + r + 6), 0),
    ]
    var best: (p: CGPoint, room: CGFloat)?
    for (p0, room) in raw {
      let p = CGPoint(x: p0.x, y: OrbMath.clamp(p0.y, bd.t + r, bd.b - r))
      guard circleOK(p.x, p.y, r + 2, zones: z) else { continue }
      if best == nil || room > best!.room { best = (p, room) }
    }
    return best?.p
  }
}

// MARK: - the throw

enum OrbThrow {
  /// Friction (per second), how much speed an edge gives back, and the speed below which it settles.
  static let friction = 2.3, bounce = 0.56, stop = 26.0
  static let maxSpeed = 4200.0
  /// Slower than this at release and it only settles where it is.
  static let minSpeed = 60.0

  struct Sample { var t: Double; var x: CGFloat; var y: CGFloat }
  /// The speed at release from the last 90 ms of the drag: none when the hand had stopped (no sample in the last 60 ms).
  static func velocity(_ s: [Sample], now: Double) -> (vx: Double, vy: Double, speed: Double) {
    var vx = 0.0, vy = 0.0
    if s.count > 1, let a = s.first, let b = s.last, now - b.t < 0.06 {
      let dt = b.t - a.t
      if dt > 0.008 { vx = Double(b.x - a.x) / dt; vy = Double(b.y - a.y) / dt }
    }
    let sp = hypot(vx, vy)
    if sp > maxSpeed { vx *= maxSpeed / sp; vy *= maxSpeed / sp }
    return (vx, vy, min(sp, maxSpeed))
  }
  struct Body { var x: Double; var y: Double; var vx: Double; var vy: Double }
  /// One frame of flight in n small steps: friction, and a bounce off each edge of the bounds. Returns how hard it hit
  /// an edge in this frame (0: none), for the thud and the squash.
  @discardableResult static func step(_ b: inout Body, dt: Double, n: Int, radius: Double, bounds bd: OrbRect) -> Double {
    let h = dt / Double(n)
    var hit = 0.0
    let l = Double(bd.l) + radius, r = Double(bd.r) - radius, t = Double(bd.t) + radius, bt = Double(bd.b) - radius
    for _ in 0..<n {
      b.x += b.vx * h; b.y += b.vy * h
      let f = exp(-friction * h)
      b.vx *= f; b.vy *= f
      if b.x < l && b.vx < 0 { b.x = l; hit = max(hit, abs(b.vx)); b.vx = -b.vx * bounce }
      if b.x > r && b.vx > 0 { b.x = r; hit = max(hit, abs(b.vx)); b.vx = -b.vx * bounce }
      if b.y < t && b.vy < 0 { b.y = t; hit = max(hit, abs(b.vy)); b.vy = -b.vy * bounce }
      if b.y > bt && b.vy > 0 { b.y = bt; hit = max(hit, abs(b.vy)); b.vy = -b.vy * bounce }
    }
    return hit
  }
  static func stopped(_ b: Body) -> Bool { hypot(b.vx, b.vy) < stop }
}

// MARK: - press and hold

enum OrbHold {
  /// Hold this long to pick the circle up; the ring fills over the same time (the developer, 11 Dec 2026: 1 second, not the first 2).
  static let seconds = 1.0
  /// A hand on a trackpad drifts a little while holding: only a real move (further than this) cancels the hold.
  static let drift: CGFloat = 16
  /// A press shorter than this is a click (it folds the chats in or shows them again).
  static let click = 0.35
  /// The tucked orb in the island: moved this far while pressed, it comes out.
  static let pullOut: CGFloat = 10
  /// How full the ring is this long after the press, 0 to 1.
  static func progress(_ held: Double) -> Double { min(1, max(0, held / seconds)) }
  enum Release: Equatable { case click, tooShort, held }
  static func release(after held: Double) -> Release { held >= seconds ? .held : held < click ? .click : .tooShort }
  static func cancels(dx: CGFloat, dy: CGFloat) -> Bool { hypot(dx, dy) > drift }
}

// MARK: - when it shows at all (contract O5)

enum OrbPresence: Equatable {
  /// Nothing of it anywhere.
  case off
  /// Tucked in the island: only the island's small blob (while two or more chats run).
  case docked(blob: Bool)
  /// The circle itself, on screen.
  case shown
}
enum OrbRules {
  static let minChats = 2
  /// `blocked`: 1Password or Signal in front, Sleep or Lullaby over the screen, the screen saver, the lock screen.
  static func presence(enabled: Bool, chats: Int, docked: Bool, blocked: Bool) -> OrbPresence {
    if !enabled || blocked { return .off }
    if docked { return .docked(blob: chats >= minChats) }
    return chats >= minChats ? .shown : .off
  }
  /// The colour that speaks for all of them: one that needs an answer first, then one working, then done.
  static func worst(_ tones: [OrbTone]) -> OrbTone? {
    if tones.isEmpty { return nil }
    return tones.contains(.need) ? .need : tones.contains(.work) ? .work : .done
  }
  /// The ring's parts, clockwise from the top in the order need, working, done: each state's share of the circle in
  /// degrees, with a 3 degree gap between parts when there is more than one chat.
  static func ring(_ tones: [OrbTone]) -> [(tone: OrbTone, from: Double, to: Double)] {
    let tot = Double(max(1, tones.count)), g = tones.count > 1 ? 3.0 : 0.0
    var out: [(OrbTone, Double, Double)] = [], a = 0.0
    for k in [OrbTone.need, .work, .done] {
      let n = tones.filter { $0 == k }.count
      if n == 0 { continue }
      let span = Double(n) / tot * 360
      out.append((k, a + g / 2, a + span - g / 2))
      a += span
    }
    return out
  }
  /// A chat counts as being typed in for this long after the last key (the feed gives the time of the last key only).
  static let typingFor = 1.6
  /// The developer's Q2 (1.88 orbfix): the island away (switched off, hidden over a full screen app, a moment between layouts) for
  /// this long, a tucked in orb comes out as a free orb; it goes back in when the island returns (OrbitEngine.islandAway).
  /// Master 1.90 follow-up: an island hidden ON PURPOSE (its grab line, Disappear for a time or for this meeting) is not
  /// waited for: its orb goes with it (OrbIslandHide).
  static let islandAwayWait = 3.0
}

// MARK: - the island hidden on purpose (Master 1.90 follow-up, the developer: the island went, its orb stayed over the tabs)

/// Why there is no island to dock into, told by the island itself (Island.hiddenUntil: set only by its grab line and by
/// Disappear for a time or for this meeting, also kept across a restart), never guessed from the island's frame: a
/// layout, a desktop or display change, another card or the full screen rule also leave no dock rect for a moment.
enum OrbIslandHide {
  enum Gone: Equatable {
    /// The island is there to dock into.
    case here
    /// Hidden on purpose by the user: the orb goes with it, docked or free, and comes back with it as it was.
    case hiddenByUser
    /// Not there for some other reason (switched off, a full screen app, a card, a layout or display change): as before.
    case unavailable
  }
  /// What the user did wins over the geometry: a deliberate hide hides the orb even while a dock rect is still reported
  /// (the island's fade takes a quarter of a second).
  static func gone(dockPresent: Bool, hiddenByUser: Bool) -> Gone {
    hiddenByUser ? .hiddenByUser : dockPresent ? .here : .unavailable
  }
  /// What the orb does about it (Orbit.islandCheck).
  enum Step: Equatable {
    /// The island is back: a parked orb goes back in (OrbitEngine.islandAway(false)).
    case back
    /// Hidden on purpose: no waiting, no free orb, nothing moved; the orb only steps aside (blocked) until it returns.
    case stayHidden
    /// Unavailable with the orb tucked in: wait OrbRules.islandAwayWait, then park it out as a free orb (unchanged).
    case wait
    /// Unavailable with the orb already free: nothing to do (unchanged).
    case none
  }
  static func step(_ g: Gone, docked: Bool) -> Step {
    switch g {
    case .here: return .back
    case .hiddenByUser: return .stayHidden
    case .unavailable: return docked ? .wait : .none
    }
  }
  /// The orb steps aside (panel ordered out, blob off, no sound, no frames, the every desktop watchdog quiet) for the
  /// existing reasons (1Password or Signal, a cover, the screen saver, the lock screen) or an island hidden on purpose.
  static func blocked(privacy: Bool, hiddenByUser: Bool) -> Bool { privacy || hiddenByUser }
  /// History stays open when only the island was hidden: it is closed for the privacy reasons alone.
  static func closesHistory(privacy: Bool) -> Bool { privacy }
}

// MARK: - the first time (contract O5): out of the island, branches, What's New, the dock tip

/// What the first appearance has reached. It only ever moves forward; the three flags in OrbitPrefs keep it across a restart.
enum OrbFirstRun: Equatable {
  /// Tucked in the island, waiting for two chats.
  case waiting
  /// The island squeezes, swells and pops it out.
  case popping
  /// Flying to its spot.
  case flying
  /// Its branches draw out one by one.
  case spawning
  /// The What's New card is due (it comes once the branches are out) or up.
  case card
  /// The dock tip is due or up.
  case tip
  case done

  enum Event: Equatable { case chats(Int), popped, landed, spawned, cardClosed, tipClosed, docked }

  /// Where a restart picks it up from what was kept: a card or a tip that was never shown still comes, once, after the
  /// branches next draw out.
  static func from(_ p: OrbitPrefs) -> OrbFirstRun {
    if !p.firstRunDone { return .waiting }
    if !p.whatsNewSeen { return .card }
    if !p.dockHintSeen && !p.docked { return .tip }
    return .done
  }
  func next(_ e: Event, tipSeen: Bool) -> OrbFirstRun {
    switch (self, e) {
    case (.waiting, .chats(let n)): return n >= OrbRules.minChats ? .popping : .waiting
    case (.popping, .popped): return .flying
    case (.flying, .landed): return .spawning
    case (.spawning, .spawned): return .card
    case (.card, .cardClosed): return tipSeen ? .done : .tip
    case (.tip, .tipClosed): return .done
    case (.card, .docked): return .card            // tucked in by hand before the card came: the card still comes, the tip is not needed
    case (.tip, .docked): return .done             // it knows the island now
    default: return self
    }
  }
}

// MARK: - the words (taken from the approved prototype, with Dynamic Orb as the name)

enum OrbCardKind: String, Equatable { case new, dock }
enum OrbWords {
  static let name = "Dynamic Orb"
  static func meta(_ t: OrbTone) -> String { t == .work ? "Working" : t == .done ? "Done, your turn" : "Needs an answer" }
  static let typing = "typing", draft = "draft"
  struct Card: Equatable { var tag: String; var title: String; var body: [String]; var button: String; var aria: String }
  /// In the What's New card's second line the three colour words carry a dot of their colour: "{work}", "{done}" and
  /// "{need}" mark where each dot goes (they are never shown as text).
  static func card(_ k: OrbCardKind) -> Card {
    switch k {
    case .new:
      return Card(tag: "New in Master", title: "Meet Dynamic Orb", body: [
        "Dynamic Orb keeps every AI chat you have running in one small circle, with a branch for each chat.",
        "{work} Orange is working, {done} green is done and {need} red needs an answer from you.",
        "Press and hold the circle for 1 second to move it, click a chat to jump to it, and right click the circle for history and settings.",
      ], button: "Got it", aria: "New in Master")
    case .dock:
      return Card(tag: "Tip", title: "Tuck Dynamic Orb into the island", body: [
        "Hold the circle for 1 second, then drag it up into the Dynamic Island to tuck it away.",
        "Drag it back out of the island whenever you want it again.",
      ], button: "Got it", aria: "Tip")
    }
  }
  static let hintFolded = "Chats folded in. Click the circle to show them"
  static let hintHoldStill = "Hold still for 1 second, then drag"
  static let hintKeepHolding = "Keep holding for 1 second to move it"
  static let hintDraft = "Draft kept until you send it"
  static let orbAria = "Dynamic Orb. Press and hold for 1 second to move it, right click for history and settings"
  // the right click menus
  static func menuHead(_ chats: Int) -> String { "Dynamic Orb · \(chats) chat\(chats == 1 ? "" : "s")" }
  static let menuHistory = "History", menuSettings = "Settings"
  static let menuFold = "Fold chats in", menuUnfold = "Show chats"
  static let menuDock = "Tuck into the island", menuUndock = "Bring out of the island"
  static let menuOpen = "Open", menuClose = "Close task"
  static func menuOpenIn(_ app: String) -> String { "in \(app)" }
  /// Zero gravity (1.88 orbfix): back to the chosen layout; the faint words when nothing was moved.
  static let menuTidy = "Tidy up", menuTidyAlready = "already tidy"
  // History
  static let historyTitle = "Recently closed"
  static let searchPlaceholder = "Search titles and messages"
  static let searchAria = "Search closed chats"
  static let historyEmpty = "Nothing closed yet. Chats you close show up here, newest first."
  static func historyNoMatch(_ q: String) -> String { "No closed chats match \"\(q)\"." }
  static let historyRowTip = "Bring it back"
  /// Q8 (1.88 orbfix): History's Back button (read aloud and its tooltip; the button itself is the prototype's chevron).
  static let historyBack = "Back"
  static func closedAt(_ source: String, _ hhmm: String) -> String { "\(source) · closed \(hhmm)" }
  /// "just now", "26 min ago", "2 h ago": how long ago something closed.
  static func ago(_ seconds: Double) -> String {
    if seconds < 45 { return "just now" }
    let m = Int((seconds / 60).rounded())
    if m < 60 { return "\(m) min ago" }
    return "\(Int((Double(m) / 60).rounded())) h ago"
  }
  // the note at the top of the screen when a chat is opened
  static func opening(_ title: String, app: String?) -> (lead: String, title: String, tail: String) { ("Opening ", title, app.map { " in \($0)" } ?? "") }
  static let notOrca = " · not an Orca chat"
  /// Launch in CLI (the developer's addition, 1.88 orbfix): the menu item and History's badge, and the note while it starts.
  static let launchInCLI = "Launch in CLI"
  static func launching(_ title: String) -> (lead: String, title: String, tail: String) { ("Launching ", title, " in CLI") }
}

// MARK: - soft sounds (the prototype's Web Audio tones as plain numbers; Orbit.swift plays them the island's way)

/// One tone: a sine (0), triangle (1) or soft noise band (3) sliding from f to `to`, as Sfx.Tone has them.
struct OrbTone1: Equatable { var f: Double; var to: Double; var dur: Double; var peak: Double; var wave: Int; var at: Double }
enum OrbSfx: Equatable {
  case click, blip(Int), lift, fold, thud(Double), whoosh(Double), bloom, draw, pop, send, land, hop
  /// A chat turned red (two level notes) or green (a small rise).
  case need, done
  /// Over the island while dragged, into the island, pulled out of the island, the note's tick.
  case nearIsland, dockIn, dragOut, opened

  /// Master 1.89 (the developer): the only orb sounds left are going into the island and being pulled out of it. The island plays the
  /// click launch's own sound (OrbitIslandCore.plays), so each move in or out is heard once.
  var plays: Bool { self == .dockIn || self == .dragOut }

  /// A name per sound and per step of the ones with a number, so each is made once and kept.
  var name: String {
    switch self {
    case .click: return "orb-click"
    case .blip(let i): return "orb-blip-\(min(9, max(0, i)))"
    case .lift: return "orb-lift"
    case .fold: return "orb-fold"
    case .thud(let v): return "orb-thud-\(OrbSfx.step(v, 0.008, 0.07, 6))"
    case .whoosh(let k): return "orb-whoosh-\(OrbSfx.step(k, 0, 1, 5))"
    case .bloom: return "orb-bloom"
    case .draw: return "orb-draw"
    case .pop: return "orb-pop"
    case .send: return "orb-send"
    case .land: return "orb-land"
    case .hop: return "orb-hop"
    case .need: return "orb-need"
    case .done: return "orb-done"
    case .nearIsland: return "orb-near"
    case .dockIn: return "orb-dock"
    case .dragOut: return "orb-dragout"
    case .opened: return "orb-opened"
    }
  }
  private static func step(_ v: Double, _ a: Double, _ b: Double, _ n: Int) -> Int { Int((min(1, max(0, (v - a) / (b - a))) * Double(n - 1)).rounded()) }
  private static func unstep(_ i: Int, _ a: Double, _ b: Double, _ n: Int) -> Double { a + (b - a) * Double(i) / Double(n - 1) }

  var tones: [OrbTone1] {
    func tone(_ f0: Double, _ f1: Double, _ dur: Double, _ vol: Double, _ wave: Int = 0, _ at: Double = 0) -> OrbTone1 { OrbTone1(f: f0, to: f1, dur: dur, peak: vol, wave: wave, at: at) }
    func hiss(_ f0: Double, _ f1: Double, _ dur: Double, _ vol: Double, _ at: Double = 0) -> OrbTone1 { OrbTone1(f: f0, to: f1, dur: dur, peak: vol, wave: 3, at: at) }
    switch self {
    case .click: return [tone(1300, 760, 0.04, 0.05, 1), tone(170, 150, 0.05, 0.05)]
    case .blip(let i): let f = 600 * pow(1.12, Double(min(9, max(0, i)))); return [tone(f, f * 1.45, 0.12, 0.04)]
    case .lift: return [tone(380, 560, 0.09, 0.04)]
    case .fold: return [tone(720, 300, 0.17, 0.04)]
    case .thud(let v): return [tone(150, 62, 0.12, OrbSfx.unstep(OrbSfx.step(v, 0.008, 0.07, 6), 0.008, 0.07, 6))]
    case .whoosh(let k0): let k = OrbSfx.unstep(OrbSfx.step(k0, 0, 1, 5), 0, 1, 5); return [hiss(380, 1600 + 1600 * k, 0.42, 0.06 + 0.1 * k)]
    case .bloom: return [tone(180, 360, 0.5, 0.05), tone(540, 1080, 0.36, 0.022, 0, 0.05), hiss(500, 2600, 0.5, 0.025)]
    case .draw: return [tone(300, 720, 0.34, 0.026), hiss(900, 3200, 0.34, 0.016)]
    case .pop: return [tone(520, 1040, 0.12, 0.045), tone(1040, 1560, 0.1, 0.018, 0, 0.035)]
    case .send: return [hiss(2400, 500, 0.3, 0.035), tone(880, 440, 0.22, 0.03, 0, 0.05)]
    case .land: return [tone(260, 520, 0.14, 0.045)]
    case .hop: return [tone(900, 1300, 0.08, 0.025)]
    case .need: return [tone(880, 880, 0.09, 0.035), tone(660, 660, 0.12, 0.035, 0, 0.11)]
    case .done: return [tone(660, 990, 0.14, 0.035), tone(990, 1320, 0.16, 0.025, 0, 0.08)]
    case .nearIsland: return [tone(620, 930, 0.09, 0.025)]
    case .dockIn: return [tone(560, 250, 0.18, 0.045), tone(1100, 1500, 0.08, 0.018, 0, 0.07)]
    case .dragOut: return [tone(360, 620, 0.12, 0.035)]
    case .opened: return [tone(990, 1320, 0.1, 0.03)]
    }
  }
}

// MARK: - History's list (contract O9): what a row says and where each row goes

struct OrbHistoryRow: Equatable {
  var id: String
  var title: String
  var sub: String
  /// "Terminal" for a chat that reopens outside Orca, shown as a small badge.
  var badge: String?
  var snippet: String?
  /// Where the search words are in the title and in the snippet, as character offsets (start, length).
  var titleHits: [(Int, Int)] = []
  var snippetHits: [(Int, Int)] = []
  var ago: String
  var tone: OrbTone
  static func == (a: OrbHistoryRow, b: OrbHistoryRow) -> Bool {
    a.id == b.id && a.title == b.title && a.sub == b.sub && a.badge == b.badge && a.snippet == b.snippet && a.ago == b.ago && a.tone == b.tone
      && a.titleHits.map { [$0.0, $0.1] } == b.titleHits.map { [$0.0, $0.1] } && a.snippetHits.map { [$0.0, $0.1] } == b.snippetHits.map { [$0.0, $0.1] }
  }
}
enum OrbHistory {
  /// How long typing rests before the search runs.
  static let debounce = 0.12
  static let width: CGFloat = 312, maxListHeight: CGFloat = 320
  static let rowHeight: CGFloat = 42, snippetRowHeight: CGFloat = 74
  /// Rows that come in, go and move: how long each takes and how far apart new rows start.
  static let enter = 0.34, leave = 0.2, slide = 0.36, grow = 0.32, stagger = 0.022

  /// Every place the words are in a text, whatever the case: character offsets (start, length).
  static func hits(in text: String, of q: String) -> [(Int, Int)] {
    let t = Array(text.lowercased()), n = Array(q.lowercased())
    guard !n.isEmpty, t.count >= n.count else { return [] }
    var out: [(Int, Int)] = [], i = 0
    while i <= t.count - n.count {
      if Array(t[i..<(i + n.count)]) == n { out.append((i, n.count)); i += n.count } else { i += 1 }
    }
    return out
  }
  /// The same rule as the prototype's list: the title holds the words, or a line of the chat does.
  static func matches(title: String, q: String) -> Bool { q.isEmpty || title.lowercased().contains(q.lowercased()) }

  struct Slot: Equatable { var id: String; var y: CGFloat; var h: CGFloat }
  /// Rows from the top down, each as tall as it needs (taller with a snippet), and the list's height (never over the cap).
  static func slots(_ rows: [OrbHistoryRow], heightOf: (OrbHistoryRow) -> CGFloat) -> (slots: [Slot], height: CGFloat, content: CGFloat) {
    var y: CGFloat = 0, out: [Slot] = []
    for r in rows { let h = heightOf(r); out.append(Slot(id: r.id, y: y, h: h)); y += h }
    return (out, min(maxListHeight, y + 2), y + 2)
  }
  enum Change: Equatable { case enter(order: Int), move(from: CGFloat), stay, leave }
  /// What each row does when the list goes from one set to the next: new ones come in one after another, rows that stay
  /// slide from where they were, rows that no longer match fade where they stood.
  static func changes(old: [Slot], new: [Slot]) -> [String: Change] {
    var out: [String: Change] = [:], was: [String: CGFloat] = [:]
    for s in old { was[s.id] = s.y }
    var fresh = 0
    for s in new {
      if let y = was[s.id] { out[s.id] = y == s.y ? .stay : .move(from: y) } else { out[s.id] = .enter(order: fresh); fresh += 1 }
    }
    for s in old where out[s.id] == nil { out[s.id] = .leave }
    return out
  }
}

// MARK: - the panel's rectangle (contract O7): big enough for what is drawn, never resized while things move

/// The panel is sized to the circle, the chats and the card with a margin. Resizing a window while its content animates
/// can jitter, so the rectangle only changes at set moments: it grows at once when something needs more room, and
/// shrinks back to fit only when everything rests. While the circle is dragged or flies, the panel simply travels with it.
struct OrbStageHold: Equatable {
  private(set) var rect: OrbRect?
  /// `want`: what the engine needs now (OrbitEngine.stage). `resting`: nothing moves. `grain`: one screen pixel in points.
  /// Travelling with the circle the panel keeps one size and sits on whole pixels; otherwise its edges sit on an 8 point
  /// grid, so a chat that swells a point or two as it lands never resizes the panel.
  mutating func next(_ want: (rect: OrbRect, attached: Bool), resting: Bool, grain: CGFloat = 1) -> OrbRect {
    let w = want.rect
    if want.attached {
      let l = (w.l / grain).rounded() * grain, t = (w.t / grain).rounded() * grain
      rect = OrbRect(l, t, w: w.w.rounded(.up), h: w.h.rounded(.up))
      return rect!
    }
    let g: CGFloat = 8
    let q = OrbRect(l: (w.l / g).rounded(.down) * g, t: (w.t / g).rounded(.down) * g, r: (w.r / g).rounded(.up) * g, b: (w.b / g).rounded(.up) * g)
    if resting { rect = q } else if let r = rect { rect = r.union(q) } else { rect = q }
    return rect!
  }
  mutating func reset() { rect = nil }
}

// MARK: - the six layouts (contract O11, O13): where each chat sits. The prototype's layBranches, layGrid, layStack, layRing, layDots.

/// Where every chat rests in a layout, round a circle at `center`.
struct OrbArrange: Equatable {
  var items: [OrbPlaced]
  /// Per chat: the direction its branch leaves the circle.
  var base: [CGFloat]
  /// How branches meet the chats: at a side edge (true), at the top or bottom (false), or whichever is nearer (nil).
  var horiz: Bool?
  var sx: CGFloat, sy: CGFloat
  /// Grid: the card behind the cells, and whether the state chip is on the right (the side away from the nearer screen edge).
  var plate: OrbRect?
  var chipRight = false
  /// What still overlaps the edge or an obstacle (0: clean).
  var resid: CGFloat
}

extension OrbLayout {
  /// How much more room the circle itself keeps from every edge and obstacle. Dots circle close round it, so there it keeps
  /// their ring clear as well.
  var clearance: CGFloat { self == .dots ? 25 : 4 }
  /// Grid cells and Stack capsules share one width, sized to the longest name but never wider than this.
  var sharedWidth: CGFloat? { self == .grid ? 196 : self == .stack ? 232 : nil }
}

extension OrbGeo {
  /// Dots: how far from the circle's edge the dots' centres sit, and how fast they circle (radians a second).
  static let dotOut: CGFloat = 18, dotSpeed = 0.35
  /// The developer's Q9 (1.88 orbfix): under Low Power Mode or Reduce motion the dots slow right down instead of standing still:
  /// a tenth of the speed, one turn in about three minutes (0.035 radians a second).
  static let dotSpeedCalm = dotSpeed / 10
  static func dotSpeed(calm: Bool) -> Double { calm ? dotSpeedCalm : dotSpeed }

  static func blockResid(_ rc: OrbRect, bounds bd: OrbRect, obstacles obs: [OrbRect]) -> CGFloat {
    var x = rc.outside(bd) * 4
    for ob in obs { x += rc.over(ob) * 3 }
    return x
  }

  private static func ringRadius(_ list: [OrbBox], radius: CGFloat, length: CGFloat) -> CGFloat {
    radius + 30 * (length / 120) + (list.map(\.w).max() ?? 0) * 0.32 + CGFloat(max(0, list.count - 4)) * 12
  }

  /// While the settings preview is open, give a full Ring room before trying the usual corner fallback.
  static func ringPreviewSpot(near point: CGPoint, boxes: [OrbBox], radius: CGFloat, length: CGFloat, zones: OrbZones) -> CGPoint? {
    guard !boxes.isEmpty else { return nil }
    let ring = ringRadius(boxes, radius: radius, length: length)
    let dx = ring + (boxes.map(\.w).max() ?? 0) / 2 + 2
    let dy = ring * 0.8 + (boxes.map(\.h).max() ?? 0) / 2 + 2
    let b = zones.bounds, obstacles = zones.obstacles()
    let bounds = OrbRect(l: b.l + dx, t: b.t + dy, r: b.r - dx, b: b.b - dy)
    guard bounds.w > 0, bounds.h > 0 else { return nil }
    let xs = [OrbMath.clamp(point.x, bounds.l, bounds.r), bounds.l, bounds.r] + obstacles.flatMap { [$0.l - dx, $0.r + dx] }
    let ys = [OrbMath.clamp(point.y, bounds.t, bounds.b), bounds.t, bounds.b] + obstacles.flatMap { [$0.t - dy, $0.b + dy] }
    var best: CGPoint?, distance = CGFloat.infinity
    for x in xs where x >= bounds.l && x <= bounds.r {
      for y in ys where y >= bounds.t && y <= bounds.b {
        let d = hypot(x - point.x, y - point.y)
        let footprint = OrbRect(x - dx, y - dy, w: dx * 2, h: dy * 2)
        if d < distance, !obstacles.contains(where: { footprint.over($0) > 0.01 }) { best = CGPoint(x: x, y: y); distance = d }
      }
    }
    return best
  }

  /// How much chats cover each other (0: none touches another).
  static func pileUp(_ items: [OrbPlaced]) -> CGFloat {
    var x: CGFloat = 0
    for i in 0..<items.count { for j in (i + 1)..<max(i + 1, items.count) { x += items[i].rect.over(items[j].rect) } }
    return x
  }

  /// Every layout, with one rule over all of them (the developer, 1.89 overlap): two chats never sit on each other. A layout that
  /// still piles chats up, or leaves one off screen or on a zone, near an edge or a corner is reflowed into a Stack
  /// (a column that never overlaps by construction) when that comes out cleaner. Dots are small and evenly spaced already.
  static func arrange(_ layout: OrbLayout, _ list: [OrbBox], center c: CGPoint, r: CGFloat, len: CGFloat, zones z: OrbZones, card: OrbRect? = nil, phase: CGFloat = 0) -> OrbArrange? {
    guard let a = laid(layout, list, center: c, r: r, len: len, zones: z, card: card, phase: phase) else { return nil }
    guard layout != .stack else { return a }
    let pile = pileUp(a.items)
    // Dots: a ring with more dots than fit (dozens of chats) hangs them as a clean column instead (Astra 1.89 finding 5)
    if layout == .dots {
      guard pile > 0, let s = laid(.stack, list, center: c, r: r, len: len, zones: z, card: card, phase: 0), pileUp(s.items) <= 0 else { return a }
      return s
    }
    guard pile > 0 || a.resid > 0, let s = laid(.stack, list, center: c, r: r, len: len, zones: z, card: card, phase: 0) else { return a }
    let obs = z.obstacles(card: card)
    func off(_ items: [OrbPlaced]) -> CGFloat { items.reduce(0) { $0 + blockResid($1.rect, bounds: z.bounds, obstacles: obs) } }
    return pileUp(s.items) <= 0 && off(s.items) < pile * 4 + off(a.items) ? s : a
  }

  private static func laid(_ layout: OrbLayout, _ list: [OrbBox], center c: CGPoint, r: CGFloat, len: CGFloat, zones z: OrbZones, card: OrbRect?, phase: CGFloat) -> OrbArrange? {
    guard !list.isEmpty else { return nil }
    let bd = z.bounds, obs = z.obstacles(card: card), cRect = OrbRect(around: c, radius: r).inflate(10)
    let n = list.count
    switch layout {
    case .branches, .straight:
      // Straight branches: lines of one length at one even angle step, facing the most open space (the same scoring).
      guard var res = self.layout(list, center: c, r: r, len: len, zones: z, card: card, even: layout == .straight) else { return nil }
      // Many chats in a tight corner have no clean even fan: there each chat sits as close as it fits, as in Branches.
      if layout == .straight, res.resid > 0, let loose = self.layout(list, center: c, r: r, len: len, zones: z, card: card), loose.resid < res.resid { res = loose }
      return OrbArrange(items: res.items, base: Array(repeating: res.th0, count: res.items.count), horiz: res.horiz, sx: res.sx, sy: res.sy, plate: nil, resid: res.resid)

    case .grid:
      // A rounded card with the circle on one corner, opening toward the open side of the screen.
      let cols = n > 3 ? 2 : 1, rows = Int((Double(n) / Double(cols)).rounded(.up))
      let cw = list.map(\.w).max() ?? 0, ch = list.map(\.h).max() ?? 0, gap: CGFloat = 6, pad: CGFloat = 8
      let W = CGFloat(cols) * cw + CGFloat(cols - 1) * gap + 2 * pad, H = CGFloat(rows) * ch + CGFloat(rows - 1) * gap + 2 * pad, k = r * 0.55
      let mid = CGPoint(x: z.size.width / 2, y: (bd.t + bd.b) / 2)
      var best: (pen: CGFloat, rc: OrbRect, qx: CGFloat, qy: CGFloat)?
      for qx in [CGFloat(-1), 1] {
        for qy in [CGFloat(-1), 1] {
          let rc = OrbRect(qx > 0 ? c.x + k : c.x - k - W, qy > 0 ? c.y + k : c.y - k - H, w: W, h: H)
          let pen = blockResid(rc, bounds: bd, obstacles: obs) - ((mid.x - c.x) * qx + (mid.y - c.y) * qy) * 0.5
          if best == nil || pen < best!.pen { best = (pen, rc, qx, qy) }
        }
      }
      var rc = best!.rc
      rc = OrbRect(OrbMath.clamp(rc.l, bd.l, bd.r - W), OrbMath.clamp(rc.t, bd.t, bd.b - H), w: W, h: H)
      rc = clear(rc, bounds: bd, obstacles: obs)
      var items: [OrbPlaced] = []
      for (i, b) in list.enumerated() {
        let col = CGFloat(i % cols), row = CGFloat(i / cols)
        let x = best!.qx > 0 ? rc.l + pad + col * (cw + gap) + cw / 2 : rc.r - pad - col * (cw + gap) - cw / 2
        let y = best!.qy > 0 ? rc.t + pad + row * (ch + gap) + ch / 2 : rc.b - pad - row * (ch + gap) - ch / 2
        items.append(OrbPlaced(id: b.id, cx: x, cy: y, w: b.w, h: b.h))
      }
      // the chip faces away from the nearest screen edge
      return OrbArrange(items: items, base: items.map { atan2($0.cy - c.y, $0.cx - c.x) }, horiz: nil, sx: best!.qx, sy: best!.qy, plate: rc,
                        chipRight: rc.midX < z.size.width / 2, resid: blockResid(rc, bounds: bd, obstacles: obs))

    case .stack:
      // A slim list hanging from the circle toward open space, like a menu.
      let cw = list.map(\.w).max() ?? 0, ch = list.map(\.h).max() ?? 0, gap: CGFloat = 5, H = CGFloat(n) * ch + CGFloat(n - 1) * gap
      let off = r + max(8, 14 + (len - 120) * 0.25)
      var best: (pen: CGFloat, rc: OrbRect, sx: CGFloat, sy: CGFloat)?
      for sx in [CGFloat(1), -1] {
        for sy in [CGFloat(1), -1] {
          let rc = OrbRect(sx > 0 ? c.x + off : c.x - off - cw, sy > 0 ? c.y - ch / 2 - 4 : c.y + ch / 2 + 4 - H, w: cw, h: H)
          let pen = blockResid(rc, bounds: bd, obstacles: obs) - (z.size.width / 2 - c.x) * sx * 0.4 - ((bd.t + bd.b) / 2 - c.y) * sy * 0.2
          if best == nil || pen < best!.pen { best = (pen, rc, sx, sy) }
        }
      }
      var rc = best!.rc
      rc = OrbRect(OrbMath.clamp(rc.l, bd.l, bd.r - cw), OrbMath.clamp(rc.t, bd.t, bd.b - H), w: cw, h: H)
      rc = clear(rc, bounds: bd, obstacles: obs + [OrbRect(around: c, radius: r)])
      var items: [OrbPlaced] = []
      for (i, b) in list.enumerated() {
        let y = best!.sy > 0 ? rc.t + CGFloat(i) * (ch + gap) + ch / 2 : rc.b - CGFloat(i) * (ch + gap) - ch / 2
        items.append(OrbPlaced(id: b.id, cx: rc.l + cw / 2, cy: y, w: b.w, h: b.h))
      }
      return OrbArrange(items: items, base: items.map { atan2($0.cy - c.y, $0.cx - c.x) }, horiz: true, sx: best!.sx, sy: 1, plate: nil, resid: blockResid(rc, bounds: bd, obstacles: obs))

    case .ring:
      // A constellation: chats spaced evenly on a ring round the circle. The ring is tried at a few turns and the one
      // that fits the screen best is kept, before the chats are nudged apart.
      let RR = ringRadius(list, radius: r, length: len)
      var res: [OrbPlaced] = [], bestPen = CGFloat.infinity
      for k in 0..<12 {
        let a0 = -CGFloat.pi / 2 + CGFloat(k) * (2 * .pi / CGFloat(n)) / 12
        let cand = list.enumerated().map { i, b -> OrbPlaced in
          let a = a0 + CGFloat(i) * 2 * .pi / CGFloat(n)
          return OrbPlaced(id: b.id, cx: c.x + cos(a) * RR, cy: c.y + sin(a) * RR * 0.8, w: b.w, h: b.h)
        }
        var pen = CGFloat(k) * 0.01
        for i in 0..<cand.count {
          let q = cand[i].rect
          pen += blockResid(q, bounds: bd, obstacles: obs) + q.over(cRect) * 3
          for j in (i + 1)..<max(i + 1, cand.count) { pen += q.inflate(4).over(cand[j].rect) * 2 }
        }
        if pen < bestPen { bestPen = pen; res = cand }
      }
      relax(&res, bounds: bd, obstacles: obs + [cRect], vert: false)
      var resid: CGFloat = 0
      for p in res { resid += blockResid(p.rect, bounds: bd, obstacles: obs) }
      // Pressed into a corner the nudging can leave chats on each other: there they take the open side as an even fan.
      if residue(res, bounds: bd, obstacles: obs, circle: cRect) > 0, let fanned = self.layout(list, center: c, r: r, len: len, zones: z, card: card, even: true),
         fanned.resid < residue(res, bounds: bd, obstacles: obs, circle: cRect) {
        return OrbArrange(items: fanned.items, base: fanned.items.map { atan2($0.cy - c.y, $0.cx - c.x) }, horiz: nil, sx: 1, sy: 1, plate: nil, resid: fanned.resid)
      }
      return OrbArrange(items: res, base: res.map { atan2($0.cy - c.y, $0.cx - c.x) }, horiz: nil, sx: 1, sy: 1, plate: nil, resid: resid)

    case .dots:
      // Small dots evenly round the circle, close in. They circle slowly (`phase`); the circle itself keeps their ring
      // clear of every edge and obstacle (OrbLayout.clearance), so they never need to move aside.
      let DR = r + dotOut
      let items = list.enumerated().map { i, b -> OrbPlaced in
        let a = phase + CGFloat(i) * 2 * .pi / CGFloat(n)
        return OrbPlaced(id: b.id, cx: c.x + cos(a) * DR, cy: c.y + sin(a) * DR, w: b.w, h: b.h)
      }
      return OrbArrange(items: items, base: items.map { atan2($0.cy - c.y, $0.cx - c.x) }, horiz: nil, sx: 1, sy: 1, plate: nil, resid: 0)
    }
  }

  /// One block (Grid's card, Stack's list) moved the shortest way off anything it still covers, staying on screen. The
  /// prototype has no island under its orb's reach here; a real screen can, so the block steps clear.
  static func clear(_ rc: OrbRect, bounds bd: OrbRect, obstacles obs: [OrbRect]) -> OrbRect {
    var r = rc
    for _ in 0..<6 {
      guard let ob = obs.first(where: { r.over($0) > 0 }) else { break }
      let all: [(CGFloat, CGFloat)] = [(ob.l - r.r, 0), (ob.r - r.l, 0), (0, ob.t - r.b), (0, ob.b - r.t)]
      let fits = all.filter { OrbRect(r.l + $0.0, r.t + $0.1, w: r.w, h: r.h).inside(bd) }
      guard var pick = fits.first else { break }
      for o in fits.dropFirst() where hypot(o.0, o.1) < hypot(pick.0, pick.1) { pick = o }
      r = OrbRect(r.l + pick.0, r.t + pick.1, w: r.w, h: r.h)
    }
    return r
  }

  /// The prototype's fanEven(): every chat the same distance out, at one even angle step, the smallest that keeps them apart.
  static func evenFan(_ list: [OrbBox], cx: CGFloat, cy: CGFloat, r: CGFloat, th0: CGFloat, len: CGFloat) -> OrbFan {
    let horiz = abs(cos(th0)) > 0.42
    let sx = OrbMath.sign1(cos(th0)), sy = OrbMath.sign1(sin(th0)), n = list.count
    var D = r + len
    func place(_ c: OrbBox, _ a: CGFloat) -> OrbPlaced {
      let ax = cx + cos(a) * D, ay = cy + sin(a) * D
      return OrbPlaced(id: c.id, cx: horiz ? ax + sx * c.w / 2 : ax, cy: horiz ? ay : ay + sy * c.h / 2, w: c.w, h: c.h)
    }
    var out: [OrbPlaced]?
    for _ in 0..<6 {
      var step: CGFloat = 0.06
      while step < 1.6 {
        let from = th0 - step * CGFloat(n - 1) / 2
        let ps = list.enumerated().map { place($1, from + CGFloat($0) * step) }
        var ok = true
        for i in 0..<ps.count where ok { for j in (i + 1)..<max(i + 1, ps.count) where ps[i].rect.inflate(6).over(ps[j].rect) > 0 { ok = false; break } }
        if ok { out = ps; break }
        step += 0.02
      }
      if out != nil && step * CGFloat(n - 1) <= (horiz ? 1.9 : 2.6) { break }
      D *= 1.18; out = nil
    }
    if out == nil {
      let step = 2.4 / CGFloat(max(1, n - 1)), from = th0 - 1.2
      out = list.enumerated().map { place($1, from + CGFloat($0) * step) }
    }
    return OrbFan(items: out!, D: D, horiz: horiz, sx: sx, sy: sy)
  }
}

// MARK: - the dark menus (the developer's Q8, 1.88 orbfix): the prototype's .menu, drawn by Master in place of the Mac's own menus

/// The little pictures of the prototype's ICON set, by name.
enum OrbMenuIcon: String, Equatable { case history, settings, open, close, dock, tuck, tidy, back, launch }
/// One line of a dark menu: its heading (`.mh`, drawn in capitals), an item (`.mi`, with its picture and the faint words on
/// the right, `.k`) or the thin line between groups (`.msep`).
struct OrbMenuLine: Equatable {
  enum Kind: Equatable { case head, item, sep }
  var kind: Kind
  var id = "", title = "", key: String? = nil, icon: OrbMenuIcon? = nil, danger = false
  static func head(_ t: String) -> OrbMenuLine { OrbMenuLine(kind: .head, title: t) }
  static func item(_ id: String, _ t: String, _ icon: OrbMenuIcon, key: String? = nil, danger: Bool = false) -> OrbMenuLine { OrbMenuLine(kind: .item, id: id, title: t, key: key, icon: icon, danger: danger) }
  static let sep = OrbMenuLine(kind: .sep)
}
enum OrbMenus {
  // the prototype's .menu: 5 points round, items 30 tall with 7 point corners, the heading 26, a line 9, 200 to 320 wide
  static let pad: CGFloat = 5, itemH: CGFloat = 30, headH: CGFloat = 26, sepH: CGFloat = 9, minW: CGFloat = 200, maxW: CGFloat = 320
  static let radius: CGFloat = 12, itemRadius: CGFloat = 7, iconSize: CGFloat = 15, gap: CGFloat = 9, side: CGFloat = 10, keyGap: CGFloat = 14
  /// Opening: it fades in over 0.12 s and grows from 0.92 out of the corner nearest the click on the prototype's spring
  /// (0.38 s, cubic-bezier(.3, 1.5, .5, 1)); History coming in its place slides 10 points and fades (0.32 s); closing fades
  /// in 0.12 s.
  static let fadeIn = 0.12, grow = 0.38, startScale: CGFloat = 0.92, swap = 0.32, swapSlide: CGFloat = 10, fadeOut = 0.12
  static let growCurve: (Float, Float, Float, Float) = (0.3, 1.5, 0.5, 1), swapCurve: (Float, Float, Float, Float) = (0.3, 1.3, 0.5, 1)

  /// The circle's menu (the prototype's orbMenu): its heading, History with how many are in it, Settings, Tidy up (only once
  /// zero gravity is in: nil leaves it out; false says it is already tidy), then fold or show the chats and tuck in or out.
  static func orb(chats: Int, history: Int, docked: Bool, tucked: Bool, canDock: Bool, tidy: Bool? = nil) -> [OrbMenuLine] {
    var l: [OrbMenuLine] = [.head(OrbWords.menuHead(chats)), .item("history", OrbWords.menuHistory, .history, key: "\(history)"), .item("settings", OrbWords.menuSettings, .settings)]
    if let tidy { l.append(.item("tidy", OrbWords.menuTidy, .tidy, key: tidy ? nil : OrbWords.menuTidyAlready)) }
    var tail: [OrbMenuLine] = []
    if !docked { tail.append(.item("fold", tucked ? OrbWords.menuUnfold : OrbWords.menuFold, .tuck)) }
    if docked { tail.append(.item("undock", OrbWords.menuUndock, .dock)) } else if canDock { tail.append(.item("dock", OrbWords.menuDock, .dock)) }
    if !tail.isEmpty { l.append(.sep); l += tail }
    return l
  }
  /// A chat's menu (the prototype's pillMenu): its name, Open with where it opens, Launch in CLI when it can no longer open
  /// where it ran (the developer's addition), Close task in red.
  static func chat(title: String, app: String?, launch: Bool = false) -> [OrbMenuLine] {
    [.head(title), .item("open", OrbWords.menuOpen, .open, key: app.map(OrbWords.menuOpenIn))]
      + (launch ? [.item("launch", OrbWords.launchInCLI, .launch)] : [])
      + [.item("close", OrbWords.menuClose, .close, danger: true)]
  }
  static func lineH(_ l: OrbMenuLine) -> CGFloat { l.kind == .head ? headH : l.kind == .sep ? sepH : itemH }
  static func height(_ lines: [OrbMenuLine]) -> CGFloat { pad * 2 + lines.reduce(0) { $0 + lineH($1) } }
  /// The top of line i, from the menu's top.
  static func top(_ lines: [OrbMenuLine], _ i: Int) -> CGFloat { pad + lines.prefix(i).reduce(0) { $0 + lineH($1) } }
  /// Which line is at this height from the menu's top (nil: the padding).
  static func line(at y: CGFloat, in lines: [OrbMenuLine]) -> Int? {
    var t = pad
    for (i, l) in lines.enumerated() { let h = lineH(l); if y >= t && y < t + h { return i }; t += h }
    return nil
  }
  /// The width for the widest line (`textW` measures a line's words and its right hand words), kept between 200 and 320.
  static func width(_ lines: [OrbMenuLine], textW: (OrbMenuLine) -> (CGFloat, CGFloat)) -> CGFloat {
    let w = lines.map { l -> CGFloat in
      let (t, k) = textW(l)
      switch l.kind {
      case .head: return pad * 2 + side * 2 + t
      case .sep: return 0
      case .item: return pad * 2 + side * 2 + iconSize + gap + t + (k > 0 ? keyGap + k : 0)
      }
    }.max() ?? minW
    return min(maxW, max(minW, ceil(w)))
  }
  /// Where it opens (the prototype's openMenu), in screen points with y up: just below and right of the click, else to its
  /// left, else above it; always 8 points inside the visible screen (`area`: the screen less the menu bar and the Dock).
  /// `fromRight` and `fromTop` say which corner is nearest the click: it grows out of that corner.
  static func place(at p: CGPoint, size: CGSize, area: CGRect) -> (frame: CGRect, fromRight: Bool, fromTop: Bool) {
    var x = p.x + 4, fromRight = false
    if x + size.width > area.maxX - 8 { x = p.x - size.width - 4; fromRight = true }
    var top = p.y - 4, fromTop = true
    if top - size.height < area.minY + 8 { top = p.y + 4 + size.height; fromTop = false }
    x = min(max(x, area.minX + 8), area.maxX - 8 - size.width)
    top = min(max(top, area.minY + 8 + size.height), area.maxY - 4)
    return (CGRect(x: x, y: top - size.height, width: size.width, height: size.height), fromRight, fromTop)
  }
  /// The keyboard: the next item up or down from `from` (round the ends; headings and lines are skipped). nil: no item.
  static func step(_ lines: [OrbMenuLine], from: Int?, by d: Int) -> Int? {
    let items = lines.indices.filter { lines[$0].kind == .item }
    guard !items.isEmpty else { return nil }
    guard let f = from, let at = items.firstIndex(of: f) else { return d >= 0 ? items.first : items.last }
    return items[((at + d) % items.count + items.count) % items.count]
  }
}

