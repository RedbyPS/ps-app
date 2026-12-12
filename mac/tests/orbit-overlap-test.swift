import Foundation
import CoreGraphics
// Run: bash tests/orbit-overlap-test.sh. Two chats never sit on each other unless they were stuck together by hand
// (the developer's screenshot, live 1.88: the orb in the bottom right corner showing 2 chats, one hiding the other, its draft tag
// peeking out). Every layout, the kept arrangement brought back after a restart, and a cluster made by hand.
setvbuf(stdout, nil, _IONBF, 0)
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool, _ why: @autoclosure () -> String = "") {
  n += 1
  if c { print("ok - \(name)") } else { bad += 1; let w = why(); print("FAIL - \(name)\(w.isEmpty ? "" : " [\(w)]")") }
}
func show(_ r: OrbRect) -> String { "(\(Int(r.l)),\(Int(r.t)),\(Int(r.r)),\(Int(r.b)))" }

// ---------- made up screens (Cocoa numbers) ----------
struct Screen { var name: String; var frame: CGRect; var visible: CGRect; var inset: CGFloat; var notchLeft: CGFloat; var notchW: CGFloat; var island: CGRect? }
let mbp = Screen(name: "14 inch, notch, Dock below", frame: CGRect(x: 0, y: 0, width: 1512, height: 982), visible: CGRect(x: 0, y: 78, width: 1512, height: 866),
                 inset: 38, notchLeft: 1512 / 2 - 92, notchW: 184, island: CGRect(x: 1512 / 2 - 150, y: 982 - 44, width: 300, height: 44))
let big = Screen(name: "16 inch, notch, small Dock below", frame: CGRect(x: 0, y: 0, width: 1728, height: 1117), visible: CGRect(x: 0, y: 58, width: 1728, height: 1021),
                 inset: 38, notchLeft: 1728 / 2 - 92, notchW: 184, island: nil)
let small = Screen(name: "small, Dock right", frame: CGRect(x: 0, y: 0, width: 1280, height: 800), visible: CGRect(x: 0, y: 0, width: 1210, height: 775),
                   inset: 0, notchLeft: 0, notchW: 0, island: nil)
let ext = Screen(name: "external, Dock left", frame: CGRect(x: 0, y: 0, width: 1920, height: 1080), visible: CGRect(x: 70, y: 0, width: 1850, height: 1055),
                 inset: 0, notchLeft: 0, notchW: 0, island: CGRect(x: 960 - 118, y: 1080 - 25 - 6 - 32, width: 236, height: 32))
func zones(_ s: Screen) -> OrbZones { OrbZones.make(frame: s.frame, visible: s.visible, inset: s.inset, notchLeft: s.notchLeft, notchW: s.notchW, island: s.island) }
let screens = [mbp, big, small, ext]

// Realistic sizes, as OrbitScene.measure gives them: "web chat / Claude Code · Done, your turn" is 214 wide.
// The second set is the same chats with a draft tag waiting (a longer state line, so a wider chat).
let plain: [CGFloat] = [214, 196, 248, 180, 231, 260]
let drafted: [CGFloat] = [258, 240, 292, 224, 275, 302]
func boxes(_ l: OrbLayout, _ ws: [CGFloat], _ count: Int) -> [OrbBox] {
  let w = Array(ws.prefix(count))
  return w.enumerated().map { i, x -> OrbBox in
    switch l {
    case .branches, .straight: return OrbBox(id: "c\(i)", w: x, h: 44)
    case .grid: return OrbBox(id: "c\(i)", w: min(196, w.max()!), h: 42)
    case .stack: return OrbBox(id: "c\(i)", w: min(232, w.max()! - 60), h: 30)
    case .ring: return OrbBox(id: "c\(i)", w: min(242, x - 40), h: 28)
    case .dots: return OrbBox(id: "c\(i)", w: 14, h: 14)
    }
  }
}
/// The draft tag as OrbitScene draws it: on the chat's top edge, 8 points above it, 12 in from the right, 44 wide.
func tag(_ r: OrbRect) -> OrbRect { OrbRect(r.r - 12 - 44, r.t - 8, w: 44, h: 16) }

func clean(_ rects: [OrbRect], z: OrbZones, orb: CGPoint?, r: CGFloat) -> String? {
  for i in 0..<rects.count {
    for j in (i + 1)..<max(i + 1, rects.count) where rects[i].over(rects[j]) > 0 { return "\(i) on \(j): \(show(rects[i])) \(show(rects[j]))" }
    if !rects[i].inside(z.bounds) { return "\(i) off screen \(show(rects[i]))" }
    for d in z.dock where rects[i].over(d) > 0 { return "\(i) on the Dock \(show(rects[i]))" }
    if let t = z.top, rects[i].over(t) > 0 { return "\(i) on the notch or island" }
    if let c = orb, rects[i].over(OrbRect(around: c, radius: r)) > 0 { return "\(i) on the circle" }
  }
  return nil
}

// ---------- 1. every layout, bottom right corner, 2 to 6 chats ----------
do {
  var cases = 0, fails: [String] = []
  for s in screens {
    let z = zones(s)
    for l in OrbLayout.allCases {
      for r: CGFloat in [28, 36] {
        let spots = [("bottom right", OrbGeo.bestSpot(radius: r, zones: z, air: l.clearance)),
                     ("pressed into the corner", OrbGeo.safeCircle(CGPoint(x: 99999, y: 99999), radius: r, zones: z, air: l.clearance))]
        for (where_, c) in spots {
          for (kind, ws) in [("plain", plain), ("draft", drafted)] {
            for count in 2...6 {
              cases += 1
              let bx = boxes(l, ws, count)
              guard let a = OrbGeo.arrange(l, bx, center: c, r: r, len: 120, zones: z) else { fails.append("\(s.name) \(l) none"); continue }
              let rects = a.items.map(\.rect)
              let label = "\(s.name), \(l), \(where_), \(kind), r \(Int(r)), \(count) chats"
              if a.items.count != count { fails.append("\(label): \(a.items.count) placed") }
              if let why = clean(rects, z: z, orb: l == .grid || l == .dots ? nil : c, r: r) { fails.append("\(label): \(why)") }
              // the draft tag of every chat stays readable: no other chat covers more than a third of it
              if kind == "draft", l != .dots {
                for i in rects.indices {
                  let t = tag(rects[i]), covered = rects.indices.filter { $0 != i }.reduce(CGFloat(0)) { $0 + t.over(rects[$1]) }
                  if covered > t.w * t.h / 3 { fails.append("\(label): the tag of \(i) is hidden") }
                }
              }
            }
          }
        }
      }
    }
  }
  ok("every layout in the bottom right corner, 2 to 6 chats, plain and with drafts (\(cases) arrangements): no chat on another, all on screen, clear of the Dock, the notch, the island and the circle",
     fails.isEmpty, fails.prefix(6).joined(separator: "; "))
}

// ---------- 2. a layout that piles chats up is reflowed into a clean column ----------
do {
  // a screen so short that a fan round the circle cannot fit: whatever comes out must not pile up
  let tiny = Screen(name: "tiny", frame: CGRect(x: 0, y: 0, width: 760, height: 420), visible: CGRect(x: 0, y: 60, width: 760, height: 336), inset: 0, notchLeft: 0, notchW: 0, island: nil)
  let z = zones(tiny)
  var fails: [String] = []
  for l in [OrbLayout.branches, .straight, .ring, .grid] {
    for count in 2...6 {
      let c = OrbGeo.safeCircle(CGPoint(x: 9999, y: 9999), radius: 28, zones: z)
      guard let a = OrbGeo.arrange(l, boxes(l, plain, count), center: c, r: 28, len: 120, zones: z) else { continue }
      if OrbGeo.pileUp(a.items) > 0 { fails.append("\(l) \(count): \(a.items.map { show($0.rect) })") }
    }
  }
  ok("a tight corner on a small screen: no layout leaves chats on each other", fails.isEmpty, fails.joined(separator: "; "))
}

// ---------- 3. the kept arrangement (1.88 orbpersist) brought back into the corner ----------
func settled(_ f: inout OrbFree, orb: CGPoint, r: CGFloat, z: OrbZones, from t0: Double = 0) -> Double {
  var t = t0
  while t < t0 + 8 {
    t += 1.0 / 60
    if !f.step(dt: 1.0 / 60, now: t, orb: orb, r: r, bounds: z.bounds, obstacles: z.obstacles()).moving { break }
  }
  return t
}
func rects(_ f: OrbFree, _ ids: [String], orb: CGPoint) -> [OrbRect] { ids.compactMap { f.rect($0, orb: orb) } }
do {
  var cases = 0, fails: [String] = []
  for s in screens {
    let z = zones(s)
    for r: CGFloat in [28, 36] {
      let orb = OrbGeo.bestSpot(radius: r, zones: z)
      for count in 2...6 {
        for (kind, ws) in [("plain", plain), ("draft", drafted)] {
          let bx = boxes(.branches, ws, count)
          guard let a = OrbGeo.arrange(.branches, bx, center: orb, r: r, len: 120, zones: z) else { continue }
          // kept where the orb used to be somewhere else: off the screen to the right and below, all on one spot, in the
          // Dock, and close together beside the circle
          let patterns: [(String, (Int) -> (Double, Double))] = [
            ("off screen", { i in (300 + Double(i) * 20, 120 - Double(i) * 30) }),
            ("one spot", { _ in (200, 50) }),
            ("in the Dock", { i in (Double(i) * -60, 260) }),
            ("close together", { i in (-150 + Double(i) * 8, 60 + Double(i) * 12) }),
          ]
          for (pname, at) in patterns {
            cases += 1
            var k = OrbFreeSaved()
            k.places = bx.indices.map { OrbFreeSaved.Place(id: "c\($0)", x: at($0).0, y: at($0).1) }
            var f = OrbFree()
            f.restore(a.items.map { (id: $0.id, x: $0.cx - orb.x, y: $0.cy - orb.y, w: $0.w, h: $0.h) }, from: k, now: 0)
            // the very first frame already shows them apart
            _ = f.step(dt: 1.0 / 60, now: 1.0 / 60, orb: orb, r: r, bounds: z.bounds, obstacles: z.obstacles())
            let first = rects(f, bx.map(\.id), orb: orb)
            let firstPile = (0..<first.count).contains { i in ((i + 1)..<max(i + 1, first.count)).contains { first[i].over(first[$0]) > 0 } }
            _ = settled(&f, orb: orb, r: r, z: z, from: 1.0 / 60)
            let label = "\(s.name), r \(Int(r)), \(count) \(kind) chats kept \(pname)"
            if firstPile { fails.append("\(label): on each other in the first frame") }
            if let why = clean(rects(f, bx.map(\.id), orb: orb), z: z, orb: orb, r: r) { fails.append("\(label): \(why)") }
          }
        }
      }
    }
  }
  ok("a kept arrangement brought back into the bottom right corner (\(cases) cases): never two chats on each other, all on screen and clear of the Dock and the circle",
     fails.isEmpty, fails.prefix(6).joined(separator: "; "))

  // The developer's screenshot, exactly: two chats kept to the right of and below where the circle is now. Before the fix both were
  // pushed against the right edge and the Dock and froze one on top of the other.
  let z = zones(mbp), r: CGFloat = 28, orb = OrbGeo.bestSpot(radius: r, zones: z)
  var k = OrbFreeSaved(); k.places = [.init(id: "cincee", x: 300, y: 120), .init(id: "other", x: 320, y: 60)]
  var f = OrbFree()
  f.restore([(id: "cincee", x: -200, y: 0, w: 214, h: 44), (id: "other", x: -200, y: -60, w: 196, h: 44)], from: k, now: 0)
  _ = settled(&f, orb: orb, r: r, z: z)
  let two = rects(f, ["cincee", "other"], orb: orb)
  ok("The developer's screenshot: the two chats pressed into the corner come out apart", two.count == 2 && two[0].over(two[1]) == 0 && clean(two, z: z, orb: orb, r: r) == nil, two.map(show).joined(separator: " "))
  ok("the chat that was already clear keeps its kept place", two.first.map { $0.r == z.bounds.r || $0.b <= z.dock[0].t } ?? false)
}

// ---------- 4. by hand: a new chat on top of one, a size that grows, two chats dropped on one spot ----------
do {
  let z = zones(mbp), r: CGFloat = 28, orb = OrbGeo.bestSpot(radius: r, zones: z)
  var f = OrbFree()
  f.enter([(id: "a", x: -200, y: -80, w: 214, h: 44), (id: "b", x: -200, y: 0, w: 196, h: 44)], now: 0)
  var t = settled(&f, orb: orb, r: r, z: z)
  f.add("c", x: -200, y: -80, w: 230, h: 44)      // a new chat where the layout put it: right on "a"
  f.wake(now: t); t = settled(&f, orb: orb, r: r, z: z, from: t)
  ok("a new chat that arrives on a placed one moves into free room", clean(rects(f, ["a", "b", "c"], orb: orb), z: z, orb: orb, r: r) == nil, rects(f, ["a", "b", "c"], orb: orb).map(show).joined(separator: " "))
  f.resize("a", w: 420, h: 44); f.resize("b", w: 420, h: 44)
  f.wake(now: t); t = settled(&f, orb: orb, r: r, z: z, from: t)
  ok("chats that grow (a new name, a new state) push apart instead of covering each other", clean(rects(f, ["a", "b", "c"], orb: orb), z: z, orb: orb, r: r) == nil, rects(f, ["a", "b", "c"], orb: orb).map(show).joined(separator: " "))
  // dragged right next to another (its middle not over it: no cluster) and let go
  let ra = f.bodies["a"]!
  _ = f.startDrag("b", now: t)
  f.moveDrag(to: CGPoint(x: ra.x + ra.w / 2 + 20, y: ra.y + 10), t: t, orb: orb, bounds: z.bounds)
  _ = f.step(dt: 1.0 / 60, now: t + 0.02, orb: orb, r: r, bounds: z.bounds, obstacles: z.obstacles())
  f.endDrag(now: t + 0.5); t = settled(&f, orb: orb, r: r, z: z, from: t + 0.5)
  ok("a chat let go half over another (no cluster) settles beside it", f.clusters.isEmpty && clean(rects(f, ["a", "b", "c"], orb: orb), z: z, orb: orb, r: r) == nil, rects(f, ["a", "b", "c"], orb: orb).map(show).joined(separator: " "))
}

// ---------- 5. a cluster made by hand reads as a cluster ----------
func members(_ f: OrbFree) -> [String] { f.clusters.first.map { [$0.root] + $0.list.map(\.id) } ?? [] }
func shown(_ f: OrbFree, _ ids: [String], orb: CGPoint) -> String? {
  let rs = rects(f, ids, orb: orb)
  for i in rs.indices {
    for j in rs.indices where i != j {
      if rs[i].over(rs[j]) > 0 { return "\(ids[i]) covers \(ids[j])" }
    }
    // its state icon (the left 42 points) and its right edge show
    let icon = OrbRect(rs[i].l, rs[i].t, w: 42, h: rs[i].h), edge = OrbRect(rs[i].r - 6, rs[i].t, w: 6, h: rs[i].h)
    for j in rs.indices where i != j && (icon.over(rs[j]) > 0 || edge.over(rs[j]) > 0) { return "\(ids[i]) is hidden by \(ids[j])" }
  }
  for i in rs.indices { for j in rs.indices where i < j && abs(rs[i].midX - rs[j].midX) < 1 && abs(rs[i].midY - rs[j].midY) < 1 { return "\(ids[i]) and \(ids[j]) on one spot" } }
  return nil
}
do {
  let z = zones(mbp), r: CGFloat = 28, orb = CGPoint(x: 900, y: 500)
  var f = OrbFree()
  f.enter([(id: "a", x: -300, y: -100, w: 214, h: 44), (id: "b", x: -300, y: 100, w: 196, h: 44), (id: "c", x: 200, y: 100, w: 230, h: 44)], now: 0)
  var t = settled(&f, orb: orb, r: r, z: z)
  // drag "b" onto the middle of "a": they stick
  _ = f.startDrag("b", now: t)
  var stuck = false
  for i in 0...30 {
    let k = CGFloat(i) / 30
    f.moveDrag(to: CGPoint(x: -300, y: 100 - 200 * k), t: t + Double(i) / 60, orb: orb, bounds: z.bounds)
    if f.step(dt: 1.0 / 60, now: t + Double(i) / 60, orb: orb, r: r, bounds: z.bounds, obstacles: z.obstacles()).stuck != nil { stuck = true; break }
  }
  f.endDrag(now: t + 1); t = settled(&f, orb: orb, r: r, z: z, from: t + 1)
  ok("a chat brought onto another sticks to it", stuck && Set(members(f)) == ["a", "b"], "\(f.clusters)")
  ok("its members sit offset, each one's edge and state showing", shown(f, members(f), orb: orb) == nil, shown(f, members(f), orb: orb) ?? "")
  // a third joins
  _ = f.startDrag("c", now: t)
  let ar = f.bodies["a"]!
  for i in 0...30 {
    let k = CGFloat(i) / 30
    f.moveDrag(to: CGPoint(x: 200 + (ar.x - 200) * k, y: 100 + (ar.y - 100) * k), t: t + Double(i) / 60, orb: orb, bounds: z.bounds)
    if f.step(dt: 1.0 / 60, now: t + Double(i) / 60, orb: orb, r: r, bounds: z.bounds, obstacles: z.obstacles()).stuck != nil { break }
  }
  f.endDrag(now: t + 1); t = settled(&f, orb: orb, r: r, z: z, from: t + 1)
  ok("three in one cluster: still each one shows", members(f).count == 3 && shown(f, members(f), orb: orb) == nil, "\(members(f)) \(shown(f, members(f), orb: orb) ?? "")")
  // the cluster still moves as one
  let before = members(f).map { f.bodies[$0]! }
  let root = f.clusters[0].root
  _ = f.startDrag(root, now: t)
  f.moveDrag(to: CGPoint(x: f.bodies[root]!.x - 40, y: f.bodies[root]!.y - 30), t: t, orb: orb, bounds: z.bounds)
  for i in 1...40 { _ = f.step(dt: 1.0 / 60, now: t + Double(i) / 60, orb: orb, r: r, bounds: z.bounds, obstacles: z.obstacles()) }
  f.endDrag(now: t + 2); t = settled(&f, orb: orb, r: r, z: z, from: t + 2)
  let after = members(f).map { f.bodies[$0]! }
  let moved = zip(before, after).allSatisfy { abs(($1.x - $0.x) - (after[0].x - before[0].x)) < 1.5 && abs(($1.y - $0.y) - (after[0].y - before[0].y)) < 1.5 }
  ok("the cluster moves as one", moved && abs(after[0].x - before[0].x) > 30)
  // a member grows: it slides out rather than hide under the next
  for id in members(f) { f.resize(id, w: 380, h: 44) }
  f.wake(now: t); t = settled(&f, orb: orb, r: r, z: z, from: t)
  ok("members that grow spread so none hides another", shown(f, members(f), orb: orb) == nil, shown(f, members(f), orb: orb) ?? "")
  // pulled out: it is free again
  let m = f.clusters[0].list[0].id
  ok("picking a member up pulls it out of the cluster", f.startDrag(m, now: t) && !members(f).contains(m))
  f.endDrag(now: t)
}
do {
  // a cluster kept with its members all on one spot (an old or hand edited file) comes back spread
  let z = zones(mbp), r: CGFloat = 28, orb = OrbGeo.bestSpot(radius: r, zones: z)
  var k = OrbFreeSaved()
  k.places = [.init(id: "a", x: -260, y: -40), .init(id: "b", x: -260, y: -40), .init(id: "c", x: -260, y: -40)]
  k.clusters = [["a", "b", "c"]]
  var f = OrbFree()
  f.restore([(id: "a", x: -260, y: -40, w: 214, h: 44), (id: "b", x: -260, y: 20, w: 196, h: 44), (id: "c", x: -260, y: 80, w: 230, h: 44)], from: k, now: 0)
  _ = settled(&f, orb: orb, r: r, z: z)
  ok("a kept cluster with every member on one spot comes back as a cluster, each member showing", members(f).count == 3 && shown(f, members(f), orb: orb) == nil, "\(f.clusters) \(shown(f, members(f), orb: orb) ?? "")")
  ok("and it stays on screen, clear of the Dock and the circle", f.bodyRect(f.clusters[0].root, orb: orb).map { clean([$0], z: z, orb: orb, r: r) == nil } ?? false)
}

// ---------- 5. The developer's second screenshot: six chats, the circle anywhere near the bottom right just above the Dock ----------
// Live 1.88 drew all six chats on one spot below the circle. Every circle position in that corner, Branches, freshly laid
// out and brought back from a kept arrangement with every chat on one spot (the 1.88 zero gravity file), must come out apart.
do {
  var cases = 0, fails: [String] = []
  for s in screens {
    let z = zones(s), bd = z.bounds
    let floor = z.dock.map(\.t).filter { $0 > (bd.t + bd.b) / 2 }.min() ?? bd.b
    for r: CGFloat in [28, 36] {
      for dx in stride(from: CGFloat(8), through: 320, by: 24) {
        for dy in stride(from: CGFloat(8), through: 200, by: 24) {
          let orb = CGPoint(x: bd.r - r - dx, y: min(floor, bd.b) - r - dy)
          for (kind, ws) in [("plain", plain), ("draft", drafted)] {
            let bx = boxes(.branches, ws, 6)
            guard let a = OrbGeo.arrange(.branches, bx, center: orb, r: r, len: 120, zones: z) else { fails.append("\(s.name) no layout"); continue }
            cases += 1
            let label = "\(s.name), r \(Int(r)), circle at \(Int(orb.x)),\(Int(orb.y)), \(kind)"
            if let why = clean(a.items.map(\.rect), z: z, orb: orb, r: r) { fails.append("\(label) laid out: \(why)") }
            for (pname, spot) in [("below", (-140.0, 70.0)), ("on the circle", (0.0, 0.0)), ("in the Dock", (-60.0, 160.0))] {
              cases += 1
              var k = OrbFreeSaved()
              k.places = bx.indices.map { OrbFreeSaved.Place(id: "c\($0)", x: spot.0, y: spot.1) }
              var f = OrbFree()
              f.restore(a.items.map { (id: $0.id, x: $0.cx - orb.x, y: $0.cy - orb.y, w: $0.w, h: $0.h) }, from: k, now: 0)
              _ = f.step(dt: 1.0 / 60, now: 1.0 / 60, orb: orb, r: r, bounds: bd, obstacles: z.obstacles())
              let first = rects(f, bx.map(\.id), orb: orb)
              if (0..<first.count).contains(where: { i in ((i + 1)..<first.count).contains { first[i].over(first[$0]) > 0 } }) { fails.append("\(label) kept \(pname): on each other in the first frame") }
              var t = 1.0 / 60, worst: CGFloat = 0
              while t < 8 {
                t += 1.0 / 60
                let moving = f.step(dt: 1.0 / 60, now: t, orb: orb, r: r, bounds: bd, obstacles: z.obstacles()).moving
                let q = rects(f, bx.map(\.id), orb: orb)
                for i in 0..<q.count { for j in (i + 1)..<q.count { worst = max(worst, q[i].over(q[j])) } }
                if !moving { break }
              }
              if worst > 0 { fails.append("\(label) kept \(pname): on each other on the way, worst \(Int(worst))") }
              if let why = clean(rects(f, bx.map(\.id), orb: orb), z: z, orb: orb, r: r) { fails.append("\(label) kept \(pname): \(why)") }
            }
          }
        }
      }
    }
  }
  ok("six chats with the circle anywhere in the bottom right corner above the Dock (\(cases) cases), laid out or kept on one spot: never on each other, not even for a frame",
     fails.isEmpty, "\(fails.count) failing: " + fails.prefix(6).joined(separator: "; "))
}

// ---------- 6. crowded Dots (Astra 1.89 finding 5): more dots than fit on their ring hang as a clean column ----------
do {
  var fails: [String] = []
  for s in screens {
    let z = zones(s)
    for r: CGFloat in [28, 36] {
      let orb = OrbGeo.bestSpot(radius: r, zones: z, air: OrbLayout.dots.clearance)
      for count in [6, 12, 16, 20, 24, 30] {
        let bx = (0..<count).map { OrbBox(id: "d\($0)", w: 14, h: 14) }
        guard let a = OrbGeo.arrange(.dots, bx, center: orb, r: r, len: 120, zones: z) else { fails.append("\(s.name) \(count) no layout"); continue }
        if OrbGeo.pileUp(a.items) > 0 { fails.append("\(s.name), r \(Int(r)), \(count) dots on each other") }
        if count <= 6 && a.horiz != nil { fails.append("\(s.name), r \(Int(r)), \(count) dots: a few dots left their ring") }
      }
    }
  }
  ok("Dots: up to 30 chats never sit on each other, and a few keep their ring", fails.isEmpty, fails.prefix(6).joined(separator: "; "))
}

print(bad == 0 ? "\(n) of \(n) passed" : "\(bad) of \(n) FAILED")
exit(bad == 0 ? 0 : 1)
