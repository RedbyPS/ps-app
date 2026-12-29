import CoreGraphics
import Foundation

// Zero gravity (the developer's addition to 1.88 orbfix; the approved prototype's FREE, freeStep, stick and tidyUp), as plain values:
// no AppKit, no window, no clock of its own. The engine (OrbitEngine.swift) calls it once a frame while something moves and
// stops calling it the moment everything has eased to a stop, so a still arrangement costs nothing.
//
// - Any chat can be picked up and moved freely (5 points of movement, no hold; the circle keeps its 1 second hold).
// - While one is dragged, the others drift as in zero gravity: a light push away from anything close, damped motion, and
//   (the developer's brief, over the prototype which has none) a soft, well damped pull towards their own place round the orb (the
//   layout's spot, `hx` and `hy`). The pull is capped low so it never fights the drag or the push: a chat the dragged one
//   sits on stays clear of it. It acts only while something is dragged: let go, everything eases to a stop and freezes
//   where it settles, and nothing pulls it anywhere after that.
// - Bring a dragged chat right onto another (its middle over it) and they stick as one cluster that moves as one; more can
//   join; picking one up pulls it free. A chat only sticks after its middle has been clear of every other once, so pulling
//   one free never sticks it straight back.
// - Let go: it keeps a little of its momentum, then everything eases to a stop and freezes where it is.
// - Every place is kept as an offset from the circle's centre, so moving the circle carries the whole arrangement; the
//   placement rules (on screen, off the notch, the island, the menu bar, the Dock, the circle) still hold: a chat over one is
//   moved the shortest way out that stays on screen.
// - Tidy up: everything animates back into the chosen layout (the engine's springs) and the free state is forgotten.
// - Kept across a restart (the developer, 1.88 orbpersist): `OrbFreeSaved` below, written only when the arrangement changes.

struct OrbFree: Equatable {
  struct Body: Equatable {
    var x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat, vx: CGFloat = 0, vy: CGFloat = 0
    /// Its own place round the orb (the layout's spot), what the soft pull leans towards while another chat is dragged.
    var hx: CGFloat, hy: CGFloat
    init(x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat, vx: CGFloat = 0, vy: CGFloat = 0) { self.x = x; self.y = y; self.w = w; self.h = h; self.vx = vx; self.vy = vy; hx = x; hy = y }
  }
  struct Member: Equatable { var id: String, rx: CGFloat, ry: CGFloat, vx: CGFloat = 0, vy: CGFloat = 0 }
  struct Cluster: Equatable { var root: String, list: [Member] }

  // the prototype's numbers
  static let pickUp: CGFloat = 5, dampDragging: CGFloat = 2.4, dampRest: CGFloat = 4.6, near: CGFloat = 8
  static let repel: CGFloat = 42, repelDragged: CGFloat = 14, maxSpeed: CGFloat = 700, orbAir: CGFloat = 8
  /// The soft pull home while dragging: a spring of 4 with 1.6 more damping (with the drag's 2.4: critically damped, no
  /// swing past its place), its force capped at 120 points a second squared (so it drifts home at about 30 points a second
  /// at most, and a push of the dragged chat, 14 a point of overlap, always wins).
  static let homeK: CGFloat = 4, homeDamp: CGFloat = 1.6, homeMax: CGFloat = 120
  static let memberK: CGFloat = 340, memberDamp: CGFloat = 30, keep: CGFloat = 0.55, window = 0.09, fresh = 0.07
  static let quietAfter = 0.35, quietSpeed: CGFloat = 3, mostSeconds = 3.5, stickSlack: CGFloat = 4, touchGap: CGFloat = 5

  /// Placed by hand (the prototype's C.custom): the layout no longer moves these chats.
  private(set) var custom = false
  /// Moving now (dragged, drifting or easing to a stop). False: frozen, nothing to work out.
  private(set) var active = false
  private(set) var drag: String?
  private(set) var armed = false
  private(set) var bodies: [String: Body] = [:]
  private(set) var clusters: [Cluster] = []
  /// The order chats are worked out in (the orb's own order), so every run is the same.
  private(set) var order: [String] = []
  private var samples: [(t: Double, x: CGFloat, y: CGFloat)] = []
  private var t0 = 0.0
  /// Brought back from before a restart: the first frame settles it at once (kept places can land on each other).
  private var settleFirst = false

  static func == (a: OrbFree, b: OrbFree) -> Bool { a.custom == b.custom && a.active == b.active && a.drag == b.drag && a.bodies == b.bodies && a.clusters == b.clusters && a.order == b.order }

  // MARK: clusters

  func cluster(of id: String) -> Int? { clusters.firstIndex { $0.root == id || $0.list.contains { $0.id == id } } }
  /// The chat a cluster moves by (a lone chat is its own).
  func root(_ id: String) -> String { cluster(of: id).map { clusters[$0].root } ?? id }
  func members(_ k: Cluster) -> [String] { [k.root] + k.list.map(\.id) }
  /// A chat's rectangle on screen for the circle at `orb`.
  func rect(_ id: String, orb: CGPoint) -> OrbRect? {
    guard let b = bodies[id] else { return nil }
    return OrbRect(orb.x + b.x - b.w / 2, orb.y + b.y - b.h / 2, w: b.w, h: b.h)
  }
  /// A whole body: a lone chat or every member of its cluster.
  func bodyRect(_ root: String, orb: CGPoint) -> OrbRect? {
    let ids = cluster(of: root).map { members(clusters[$0]) } ?? [root]
    var out: OrbRect?
    for q in ids.compactMap({ rect($0, orb: orb) }) { out = out.map { $0.union(q) } ?? q }
    return out
  }
  private var roots: [String] {
    var seen = Set<String>(), out: [String] = []
    for id in order where bodies[id] != nil { let r = root(id); if seen.insert(r).inserted { out.append(r) } }
    return out
  }

  // MARK: in and out of zero gravity

  /// The chats as they are now (offsets from the circle) become free; nothing moves yet.
  mutating func enter(_ list: [(id: String, x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat)], now: Double) {
    if !custom {
      custom = true
      bodies = [:]; clusters = []
      for c in list { bodies[c.id] = Body(x: c.x, y: c.y, w: c.w, h: c.h) }
      order = list.map(\.id)
    }
    active = true; t0 = now
  }
  /// Tidy up: everything is the layout's again.
  mutating func exit() { custom = false; active = false; drag = nil; armed = false; bodies = [:]; clusters = []; order = []; samples = []; settleFirst = false }
  /// A chat the layout just placed, free from now on (a new chat while the arrangement is by hand). One kept from before Master
  /// restarted (`kept`) goes to its kept place and back into its kept cluster; its place round the orb stays the layout's.
  mutating func add(_ id: String, x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat, kept: OrbFreeSaved? = nil) {
    guard custom, bodies[id] == nil else { return }
    bodies[id] = Body(x: x, y: y, w: w, h: h); order.append(id)
    if let k = kept, let p = k.place(id) { bodies[id]?.x = CGFloat(p.x); bodies[id]?.y = CGFloat(p.y); rejoin(id, k) }
  }
  /// Master started with an arrangement kept (`OrbFreeSaved`): these chats (offsets from the circle, as the layout has them)
  /// become free, each kept one at its kept place and in its kept cluster, the rest where the layout put them. Nothing moves
  /// until `step` eases anything off a zone (the screen may have changed), then it freezes as after a drag.
  mutating func restore(_ list: [(id: String, x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat)], from k: OrbFreeSaved, now: Double) {
    custom = true; drag = nil; armed = false; samples = []
    bodies = [:]; clusters = []; order = []
    for c in list { add(c.id, x: c.x, y: c.y, w: c.w, h: c.h, kept: k) }
    active = true; t0 = now; settleFirst = true
  }
  /// What to keep across a restart: every chat's offset from the circle and the clusters (nil: nothing placed by hand).
  /// A cluster member is kept exactly where it rides (its root's place and its offset), so the cluster comes back the same.
  var saved: OrbFreeSaved? {
    guard custom, !bodies.isEmpty else { return nil }
    func r(_ v: CGFloat) -> Double { (Double(v) * 10).rounded() / 10 }
    var at: [String: (Double, Double)] = [:]
    for (id, b) in bodies { at[id] = (r(b.x), r(b.y)) }
    for k in clusters { guard let rb = bodies[k.root] else { continue }; for m in k.list where bodies[m.id] != nil { at[m.id] = (r(rb.x + m.rx), r(rb.y + m.ry)) } }
    var s = OrbFreeSaved()
    s.places = order.compactMap { id in at[id].map { OrbFreeSaved.Place(id: id, x: $0.0, y: $0.1) } }
    s.clusters = clusters.map(members).filter { $0.count >= 2 }
    return s.places.isEmpty ? nil : s.clean()
  }
  /// A kept chat back in its kept cluster: with the cluster's other chats that are here (the kept root leads when it is).
  private mutating func rejoin(_ id: String, _ k: OrbFreeSaved) {
    guard cluster(of: id) == nil, let g = k.group(of: id), let b = bodies[id] else { return }
    let others = g.filter { $0 != id && bodies[$0] != nil }
    guard let first = others.first else { return }
    let here = others.compactMap { cluster(of: $0) }.first
    if let ki = here, let rb = bodies[clusters[ki].root] {
      // the cluster's kept shape: its offset from the root as it was kept (the root may have been eased off a zone since)
      let root = clusters[ki].root
      var rx = b.x - rb.x, ry = b.y - rb.y
      if let pk = k.place(id), let rk = k.place(root) { rx = CGFloat(pk.x - rk.x); ry = CGFloat(pk.y - rk.y); bodies[id]?.x = rb.x + rx; bodies[id]?.y = rb.y + ry }
      clusters[ki].list.append(Member(id: id, rx: rx, ry: ry))
    } else if let ob = bodies[first] {
      if g.first == id { clusters.append(Cluster(root: id, list: [Member(id: first, rx: ob.x - b.x, ry: ob.y - b.y)])) }
      else { clusters.append(Cluster(root: first, list: [Member(id: id, rx: b.x - ob.x, ry: b.y - ob.y)])) }
    }
  }
  /// A chat's size changed (its name, a layout with another shape).
  /// Its place round the orb, as the layout has it now (the engine's layoutPills).
  mutating func setHome(_ id: String, x: CGFloat, y: CGFloat) { if var b = bodies[id], b.hx != x || b.hy != y { b.hx = x; b.hy = y; bodies[id] = b } }
  mutating func resize(_ id: String, w: CGFloat, h: CGFloat) { if var b = bodies[id], b.w != w || b.h != h { b.w = w; b.h = h; bodies[id] = b } }
  /// Its place is wanted again (the orb moved, the screen changed, a new chat came): ease anything off a zone and freeze.
  mutating func wake(now: Double) { if custom { active = true; t0 = now } }
  /// Carry a proven identity change through the open free arrangement.
  mutating func rekey(_ old: String, to id: String, now: Double) {
    guard let body = bodies[old] else { return }
    if bodies[id] != nil { remove(old); return }
    if drag == old { endDrag(now: now) }
    bodies.removeValue(forKey: old)
    bodies[id] = body
    if let i = order.firstIndex(of: old) { order[i] = id }
    if let i = cluster(of: old) {
      if clusters[i].root == old { clusters[i].root = id }
      else if let j = clusters[i].list.firstIndex(where: { $0.id == old }) { clusters[i].list[j].id = id }
    }
  }

  /// A chat closed: it leaves its cluster and the arrangement.
  mutating func remove(_ id: String) {
    leave(id)
    bodies[id] = nil; order.removeAll { $0 == id }
    if drag == id { drag = nil }
  }
  private mutating func leave(_ id: String) {
    guard let ki = cluster(of: id) else { return }
    var k = clusters[ki]
    if k.root == id {
      guard !k.list.isEmpty else { clusters.remove(at: ki); return }
      let nr = k.list.removeFirst().id
      k.root = nr
      if let rb = bodies[nr] { for i in k.list.indices { if let b = bodies[k.list[i].id] { k.list[i].rx = b.x - rb.x; k.list[i].ry = b.y - rb.y } } }
    } else { k.list.removeAll { $0.id == id } }
    if k.list.isEmpty { clusters.remove(at: ki) } else { clusters[ki] = k }
  }

  // MARK: the drag

  /// Picked up. True when it was pulled out of a cluster (the engine plays the little unstick sound and sparks).
  @discardableResult mutating func startDrag(_ id: String, now: Double) -> Bool {
    guard custom, bodies[id] != nil else { return false }
    var pulled = false
    if let ki = cluster(of: id), clusters[ki].root != id { leave(id); pulled = true }
    drag = id; samples = []; armed = false; active = true; t0 = now
    if var b = bodies[id] { b.vx = 0; b.vy = 0; bodies[id] = b }
    return pulled
  }
  /// The pointer moved: the chat's middle goes to `to` (an offset from the circle), kept on screen.
  mutating func moveDrag(to: CGPoint, t: Double, orb: CGPoint, bounds bd: OrbRect) {
    guard let id = drag, var b = bodies[id] else { return }
    let x = OrbMath.clamp(orb.x + to.x, bd.l + b.w / 2, bd.r - b.w / 2) - orb.x
    let y = OrbMath.clamp(orb.y + to.y, bd.t + b.h / 2, bd.b - b.h / 2) - orb.y
    b.x = x; b.y = y; b.vx = 0; b.vy = 0; bodies[id] = b
    samples.append((t, x, y))
    while samples.count > 2, t - samples[0].t > OrbFree.window { samples.removeFirst() }
  }
  /// Let go: it keeps a little of its momentum, then everything eases to a stop where it is.
  mutating func endDrag(now: Double) {
    guard let id = drag else { return }
    if var b = bodies[id], samples.count > 1, let a = samples.first, let z = samples.last, now - z.t < OrbFree.fresh {
      let dt = max(0.016, z.t - a.t)
      b.vx = (z.x - a.x) / CGFloat(dt) * OrbFree.keep; b.vy = (z.y - a.y) / CGFloat(dt) * OrbFree.keep
      bodies[id] = b
    }
    drag = nil; samples = []; active = true; t0 = now
  }

  // MARK: one frame

  /// Moves everything on by `dt`. `orb`: the circle's centre, `r` its radius; `bounds` the screen's room and `obstacles` the
  /// notch, island, menu bar and Dock (screen points, y down). Returns whether anything still moves, and the two chats that
  /// just stuck together (the dragged one and the one it was brought onto), if any.
  mutating func step(dt: Double, now: Double, orb: CGPoint, r: CGFloat, bounds bd: OrbRect, obstacles: [OrbRect]) -> (moving: Bool, stuck: (String, String)?) {
    guard active, custom else { return (false, nil) }
    if settleFirst, drag == nil {
      // brought back from before a restart: the first frame puts every chat apart, clear of the edges and zones, and
      // freezes there (easing on from a pile would drag chats back across each other on the way)
      settleFirst = false; settle(orb: orb, r: r, bounds: bd, obstacles: obstacles)
      active = false
      for id in bodies.keys { bodies[id]?.vx = 0; bodies[id]?.vy = 0 }
      for ki in clusters.indices { for mi in clusters[ki].list.indices { clusters[ki].list[mi].vx = 0; clusters[ki].list[mi].vy = 0 } }
      return (false, nil)
    }
    let dt = CGFloat(dt)
    let rs = roots
    // which way two chats exactly on top of each other part: by their order, never both the same way
    let rank = Dictionary(rs.enumerated().map { ($1, $0) }, uniquingKeysWith: { a, _ in a })
    func away(_ d: CGFloat, _ c: String, _ o: String) -> CGFloat { abs(d) > 0.5 ? OrbMath.sign1(d) : (rank[c] ?? 0) < (rank[o] ?? 0) ? -1 : 1 }
    let orbRect = OrbRect(around: orb, radius: r).inflate(OrbFree.orbAir)
    let dragRoot = drag.map(root)
    let damp = drag != nil ? OrbFree.dampDragging : OrbFree.dampRest
    var rects: [String: OrbRect] = [:]
    for c in rs { rects[c] = bodyRect(c, orb: orb) }
    for c in rs where c != dragRoot {
      guard var b = bodies[c], let rc = rects[c] else { continue }
      // slow damped drift and a light push away from anything close
      var fx = -damp * b.vx, fy = -damp * b.vy
      let a = rc.inflate(OrbFree.near)
      for o in rs where o != c {
        guard let q = rects[o] else { continue }
        let ox = min(a.r, q.r) - max(a.l, q.l), oy = min(a.b, q.b) - max(a.t, q.t)
        guard ox > 0, oy > 0 else { continue }
        let k = o == dragRoot ? OrbFree.repelDragged : OrbFree.repel
        if ox < oy { fx += away((a.l + a.r) - (q.l + q.r), c, o) * ox * k } else { fy += away((a.t + a.b) - (q.t + q.b), c, o) * oy * k }
      }
      if drag != nil {
        // the soft pull towards its own place round the orb (only while something is dragged)
        var px = OrbFree.homeK * (b.hx - b.x), py = OrbFree.homeK * (b.hy - b.y)
        let pm = hypot(px, py)
        if pm > OrbFree.homeMax { px *= OrbFree.homeMax / pm; py *= OrbFree.homeMax / pm }
        fx += px - OrbFree.homeDamp * b.vx; fy += py - OrbFree.homeDamp * b.vy
      }
      b.vx += fx * dt; b.vy += fy * dt
      let sp = hypot(b.vx, b.vy)
      if sp > OrbFree.maxSpeed { b.vx *= OrbFree.maxSpeed / sp; b.vy *= OrbFree.maxSpeed / sp }
      var ddx = b.vx * dt, ddy = b.vy * dt
      var q = OrbRect(rc.l + ddx, rc.t + ddy, w: rc.w, h: rc.h)
      // the placement rules: off the notch, the island, the menu bar, the Dock and the circle, and on screen
      for ob in obstacles + [orbRect] where q.over(ob) > 0 {
        let all: [(CGFloat, CGFloat)] = [(ob.l - q.r, 0), (ob.r - q.l, 0), (0, ob.t - q.b), (0, ob.b - q.t)]
        let onScreen = all.filter { q.l + $0.0 >= bd.l && q.r + $0.0 <= bd.r && q.t + $0.1 >= bd.t && q.b + $0.1 <= bd.b }
        let mv = (onScreen.isEmpty ? all : onScreen).min { abs($0.0) + abs($0.1) < abs($1.0) + abs($1.1) }!
        ddx += mv.0; ddy += mv.1
        q = OrbRect(q.l + mv.0, q.t + mv.1, w: q.w, h: q.h)
        if mv.0 != 0 { b.vx = 0 }
        if mv.1 != 0 { b.vy = 0 }
      }
      let cx2 = OrbMath.clamp(q.l, bd.l, max(bd.l, bd.r - q.w)) - q.l, cy2 = OrbMath.clamp(q.t, bd.t, max(bd.t, bd.b - q.h)) - q.t
      if cx2 != 0 { b.vx = 0 }
      if cy2 != 0 { b.vy = 0 }
      b.x += ddx + cx2; b.y += ddy + cy2
      bodies[c] = b
    }
    // cluster members ride with their root on a stiff little spring
    for ki in clusters.indices {
      guard let rb = bodies[clusters[ki].root] else { continue }
      for mi in clusters[ki].list.indices {
        var m = clusters[ki].list[mi]
        guard var b = bodies[m.id] else { continue }
        let tx = rb.x + m.rx, ty = rb.y + m.ry
        m.vx += ((tx - b.x) * OrbFree.memberK - m.vx * OrbFree.memberDamp) * dt
        m.vy += ((ty - b.y) * OrbFree.memberK - m.vy * OrbFree.memberDamp) * dt
        b.x += m.vx * dt; b.y += m.vy * dt
        bodies[m.id] = b; clusters[ki].list[mi] = m
      }
    }
    // a dragged chat brought right onto another (its middle over it) sticks to it
    if let a = drag, let ab = bodies[a] {
      let ax = orb.x + ab.x, ay = orb.y + ab.y
      var hit: String?
      for o in rs where o != dragRoot {
        let ids = cluster(of: o).map { members(clusters[$0]) } ?? [o]
        if ids.contains(where: { rect($0, orb: orb)?.inflate(OrbFree.stickSlack).contains(CGPoint(x: ax, y: ay)) == true }) { hit = o; break }
      }
      if hit == nil { armed = true }
      else if armed, let h = hit { stick(a, h); return (true, (a, h)) }
      return (true, nil)
    }
    let quiet = now - t0 > OrbFree.quietAfter && !rs.contains { b in bodies[b].map { hypot($0.vx, $0.vy) > OrbFree.quietSpeed } ?? false }
    let memberQuiet = !clusters.contains { $0.list.contains { hypot($0.vx, $0.vy) > OrbFree.quietSpeed } }
    if (quiet && memberQuiet) || now - t0 > OrbFree.mostSeconds {
      // everything has eased to a stop: frozen exactly here, never on top of each other (a chat pressed into a corner with
      // another is reflowed into the nearest free room)
      active = false
      for id in bodies.keys { bodies[id]?.vx = 0; bodies[id]?.vy = 0 }
      for ki in clusters.indices { for mi in clusters[ki].list.indices { clusters[ki].list[mi].vx = 0; clusters[ki].list[mi].vy = 0 } }
      settle(orb: orb, r: r, bounds: bd, obstacles: obstacles)
      return (false, nil)
    }
    return (true, nil)
  }

  // MARK: never on top of each other (the developer, 1.89 overlap)

  /// The gap kept between chats that had to be moved apart.
  static let apart: CGFloat = 6

  /// Two chats that are not one cluster never cover each other. Each cluster's members are first spread so none hides
  /// another; then every body (a lone chat or a whole cluster) that is clear of the edge, the zones, the circle and the
  /// bodies kept before it stays exactly where it is, and each of the rest moves to the nearest free room (beside, above or
  /// below what is there: it stacks or fans inward from an edge or a corner). With no free room left anywhere it stays.
  mutating func settle(orb: CGPoint, r: CGFloat, bounds bd: OrbRect, obstacles: [OrbRect]) {
    spreadClusters()
    let block = obstacles + [OrbRect(around: orb, radius: r).inflate(OrbFree.orbAir)]
    func onZone(_ q: OrbRect) -> Bool { !q.inside(bd) || block.contains { q.over($0) > 0 } }
    var kept: [OrbRect] = [], moving: [String] = []
    for c in roots {
      guard let rc = bodyRect(c, orb: orb) else { continue }
      if onZone(rc) || kept.contains(where: { rc.over($0) > 0 }) { moving.append(c) } else { kept.append(rc) }
    }
    for c in moving {
      guard let rc = bodyRect(c, orb: orb) else { continue }
      let g = OrbFree.apart
      func free(_ q: OrbRect) -> Bool { !onZone(q) && !kept.contains { q.inflate(g).over($0) > 0 } }
      // the places that touch something: an edge, a zone or a body, beside, above or below it
      var xs: [CGFloat] = [rc.l, bd.l, bd.r - rc.w], ys: [CGFloat] = [rc.t, bd.t, bd.b - rc.h]
      for q in kept { xs += [q.l, q.r - rc.w, q.l - g - rc.w, q.r + g]; ys += [q.t, q.b - rc.h, q.t - g - rc.h, q.b + g] }
      for q in block { xs += [q.l - rc.w, q.r]; ys += [q.t - rc.h, q.b] }
      var best: (d: CGFloat, l: CGFloat, t: CGFloat)?
      for x in xs {
        for y in ys {
          let d = hypot(x - rc.l, y - rc.t)
          if let b = best, d >= b.d { continue }
          if free(OrbRect(x, y, w: rc.w, h: rc.h)) { best = (d, x, y) }
        }
      }
      if best == nil {
        // no room touching what is there (a crowded corner): the nearest free room anywhere on the screen, scanned once
        let step: CGFloat = 8
        var y = bd.t
        while y <= bd.b - rc.h {
          var x = bd.l
          while x <= bd.r - rc.w {
            let d = hypot(x - rc.l, y - rc.t)
            if best.map({ d < $0.d }) ?? true, free(OrbRect(x, y, w: rc.w, h: rc.h)) { best = (d, x, y) }
            x += step
          }
          y += step
        }
      }
      guard let b = best else { kept.append(rc); continue }
      shift(c, dx: b.l - rc.l, dy: b.t - rc.t)
      kept.append(OrbRect(b.l, b.t, w: rc.w, h: rc.h))
    }
  }
  /// A body moved as one: its root and every member with it.
  private mutating func shift(_ root: String, dx: CGFloat, dy: CGFloat) {
    let ids = cluster(of: root).map { members(clusters[$0]) } ?? [root]
    for id in ids { bodies[id]?.x += dx; bodies[id]?.y += dy }
  }
  /// A cluster reads as a cluster: a member that covers the root or a member before it (its size changed since it stuck,
  /// or it came back from a restart onto another) slides out the way it hangs until every one shows whole, edge and state.
  mutating func spreadClusters() {
    for ki in clusters.indices {
      guard let rb = bodies[clusters[ki].root] else { continue }
      var taken = [OrbRect(-rb.w / 2, -rb.h / 2, w: rb.w, h: rb.h)]
      for mi in clusters[ki].list.indices {
        var m = clusters[ki].list[mi]
        guard let b = bodies[m.id] else { continue }
        func rc() -> OrbRect { OrbRect(m.rx - b.w / 2, m.ry - b.h / 2, w: b.w, h: b.h) }
        if taken.contains(where: { rc().over($0) > 0 }) {
          let side = abs(m.rx) / max(1, rb.w + b.w) > abs(m.ry) / max(1, rb.h + b.h)
          let dx: CGFloat = side ? OrbMath.sign1(m.rx) : 0, dy: CGFloat = side ? 0 : OrbMath.sign1(m.ry)
          var n = 0
          while n < 4000, taken.contains(where: { rc().inflate(OrbFree.touchGap - 0.5).over($0) > 0 }) { m.rx += dx; m.ry += dy; n += 1 }
          clusters[ki].list[mi] = m
          bodies[m.id]?.x = rb.x + m.rx; bodies[m.id]?.y = rb.y + m.ry
        }
        taken.append(rc())
      }
    }
  }

  /// `b` (a lone chat or a whole cluster) joins the cluster of the dragged chat `a`: each touches on the side it came from,
  /// or lines up under the cluster when that side is taken.
  mutating func stick(_ a: String, _ b: String) {
    guard let ab = bodies[a] else { return }
    var ki: Int
    if let i = cluster(of: a) { ki = i } else { clusters.append(Cluster(root: a, list: [])); ki = clusters.count - 1 }
    var incoming = [b]
    if let bi = cluster(of: b), bi != ki {
      incoming = members(clusters[bi])
      clusters.remove(at: bi)
      if bi < ki { ki -= 1 }
    }
    for c in incoming {
      guard let cb = bodies[c] else { continue }
      var rx = cb.x - ab.x, ry = cb.y - ab.y
      let taken: [OrbRect] = members(clusters[ki]).compactMap { m in
        guard let mb = bodies[m] else { return nil }
        return OrbRect(mb.x - ab.x - mb.w / 2, mb.y - ab.y - mb.h / 2, w: mb.w, h: mb.h)
      }
      func fits(_ x: CGFloat, _ y: CGFloat) -> Bool { !taken.contains { OrbRect(x - cb.w / 2, y - cb.h / 2, w: cb.w, h: cb.h).inflate(2).over($0) > 0 } }
      if abs(rx) / (ab.w + cb.w) > abs(ry) / (ab.h + cb.h) {
        rx = OrbMath.sign1(rx) * ((ab.w + cb.w) / 2 + OrbFree.touchGap); ry = OrbMath.clamp(ry, -(ab.h + cb.h) / 2 + 6, (ab.h + cb.h) / 2 - 6)
      } else {
        ry = OrbMath.sign1(ry) * ((ab.h + cb.h) / 2 + OrbFree.touchGap); rx = OrbMath.clamp(rx, -(ab.w + cb.w) / 2 + 10, (ab.w + cb.w) / 2 - 10)
      }
      if !fits(rx, ry) { rx = 0; ry = (taken.map(\.b).max() ?? 0) + OrbFree.touchGap + cb.h / 2 }
      clusters[ki].list.append(Member(id: c, rx: rx, ry: ry))
      bodies[c]?.vx = 0; bodies[c]?.vy = 0
    }
  }
}

// MARK: - kept across a Master restart (the developer, 1.88 orbpersist)

/// The arrangement by hand, kept on this Mac across a Master restart: UserDefaults com.cincee.ps "orbit.free", a small JSON
/// written only when it changes (the engine compares before it asks). Never synced, never sent anywhere. Each chat is keyed
/// by the feed's own id for it, which a restart keeps (its Orca session, its terminal pane, or its tool and session id), and
/// kept as its offset from the circle's centre; a cluster as its chats' ids, the one it moves by first. No name, no folder,
/// nothing a chat says. Anything that does not read back cleanly (bad JSON, another version, a number that is no place) is
/// dropped as a whole and the chosen layout is used instead.
struct OrbFreeSaved: Codable, Equatable {
  static let key = "orbit.free"
  static let version = 1
  /// At most this many chats are kept; an offset further than `far` from the circle is no place on any screen.
  static let most = 64, far = 8000.0, longestId = 300
  /// How long after Master starts a kept chat may take to come back (the feed reads its files, Orca lists its chats, a tucked
  /// in orb waits for the island). After that a kept chat that is not running any more is gone, and so is its entry.
  static let comeBack = 20.0

  struct Place: Codable, Equatable { var id: String; var x: Double; var y: Double }
  var v = OrbFreeSaved.version
  var places: [Place] = []
  var clusters: [[String]] = []

  func place(_ id: String) -> Place? { places.first { $0.id == id } }
  /// The kept cluster a chat was in: its ids, the one it moved by first.
  func group(of id: String) -> [String]? { clusters.first { $0.contains(id) } }
  var ids: Set<String> { Set(places.map(\.id)) }

  /// Only these chats (the others are gone): their places, and each cluster with two or more of them left.
  func keeping(_ keep: Set<String>) -> OrbFreeSaved? {
    var s = self
    s.places = places.filter { keep.contains($0.id) }
    s.clusters = clusters.map { $0.filter { keep.contains($0) } }.filter { $0.count >= 2 }
    return s.places.isEmpty ? nil : s
  }
  /// Prefer an existing canonical placement, otherwise carry the legacy offset and cluster forward.
  func rekey(_ aliases: [String: String]) -> OrbFreeSaved {
    var s = self, used = Set<String>()
    let canonical = ids.subtracting(aliases.keys)
    s.places = places.compactMap { p in
      let id = aliases[p.id] ?? p.id
      guard (p.id == id || !canonical.contains(id)), used.insert(id).inserted else { return nil }
      return Place(id: id, x: p.x, y: p.y)
    }
    s.clusters = clusters.map { group in
      var members = Set<String>()
      return group.compactMap { old in
        let id = aliases[old] ?? old
        return (old == id || !canonical.contains(id)) && members.insert(id).inserted ? id : nil
      }
    }
    return s.clean()
  }

  /// At most `most` chats, every cluster only of kept chats, two or more, each chat in one cluster at most.
  func clean() -> OrbFreeSaved {
    var s = self
    if s.places.count > OrbFreeSaved.most { s.places = Array(s.places.prefix(OrbFreeSaved.most)) }
    let have = s.ids
    var used = Set<String>()
    s.clusters = s.clusters.compactMap { g in
      let k = g.filter { have.contains($0) && !used.contains($0) }
      guard k.count >= 2 else { return nil }
      used.formUnion(k); return k
    }
    return s
  }
  /// What to keep now: the arrangement on screen, plus the kept chats that have not come back yet (with what is left of
  /// their clusters, unless one of their chats is in a cluster on screen now).
  static func merge(_ now: OrbFreeSaved?, waiting w: OrbFreeSaved?) -> OrbFreeSaved? {
    var out = now ?? OrbFreeSaved()
    if let w {
      let have = out.ids, inCluster = Set(out.clusters.flatMap { $0 })
      let wait = w.places.filter { !have.contains($0.id) }
      let waitIds = Set(wait.map(\.id))
      out.places += wait
      for g in w.clusters where g.contains(where: waitIds.contains) && !g.contains(where: inCluster.contains) {
        let k = g.filter { have.contains($0) || waitIds.contains($0) }
        if k.count >= 2 { out.clusters.append(k) }
      }
    }
    return out.places.isEmpty ? nil : out.clean()
  }

  /// Read back. Nil for nothing kept, another version, or anything that does not make sense: bad JSON, a missing field, a
  /// number that is not finite or is further than `far`, an empty, overlong or repeated id, too many chats, a cluster of
  /// fewer than two, with a chat that has no place, or a chat in two clusters.
  static func decode(_ d: Data?) -> OrbFreeSaved? {
    guard let d, d.count <= 64 * 1024, let s = try? JSONDecoder().decode(OrbFreeSaved.self, from: d), s.v == version else { return nil }
    guard !s.places.isEmpty, s.places.count <= most else { return nil }
    var seen = Set<String>()
    for p in s.places {
      guard !p.id.isEmpty, p.id.count <= longestId, p.x.isFinite, p.y.isFinite, abs(p.x) <= far, abs(p.y) <= far, seen.insert(p.id).inserted else { return nil }
    }
    var used = Set<String>()
    for g in s.clusters {
      guard g.count >= 2, g.allSatisfy({ seen.contains($0) && used.insert($0).inserted }) else { return nil }
    }
    return s
  }
  func encoded() -> Data? { try? JSONEncoder().encode(self) }

  /// What is kept on this Mac (nil: nothing, or nothing usable; an unusable value is removed so it is never read again).
  static func load(_ ud: UserDefaults = .standard) -> OrbFreeSaved? {
    guard ud.object(forKey: key) != nil else { return nil }
    if let s = decode(ud.data(forKey: key)) { return s }
    ud.removeObject(forKey: key)
    return nil
  }
  /// Keeps it (nil: nothing is placed by hand any more, the key is removed).
  static func save(_ s: OrbFreeSaved?, _ ud: UserDefaults = .standard) {
    if let s, let d = s.encoded() { ud.set(d, forKey: key) } else { ud.removeObject(forKey: key) }
  }
}
