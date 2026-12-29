import Foundation
import CoreGraphics
// Run: bash tests/orbit-core-test.sh. The Dynamic Orb's rules and motion (Sources/OrbitCore.swift, Sources/OrbitEngine.swift):
// the choices and what an update keeps, the spring, the six layouts on made up screens (never over the notch, the island, the
// menu bar, the Dock or an edge), the throw, the 1 second hold, the first appearance, tucking into the island and coming out,
// the cards, History's list, the sounds and the words. Pure values only: no window opens, no sound plays, Master is never started.
setvbuf(stdout, nil, _IONBF, 0)
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool, _ why: @autoclosure () -> String = "") {
  n += 1
  if c { print("ok - \(name)") } else { bad += 1; let w = why(); print("FAIL - \(name)\(w.isEmpty ? "" : " [\(w)]")") }
}
func near(_ a: CGFloat, _ b: CGFloat, _ e: CGFloat = 0.01) -> Bool { abs(a - b) <= e }
let here = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
func src(_ name: String) -> String { (try? String(contentsOfFile: "\(here)/Sources/\(name)", encoding: .utf8)) ?? "" }

// ---------- made up screens (Cocoa numbers, as NSScreen gives them) ----------
struct Screen { var name: String; var frame: CGRect; var visible: CGRect; var inset: CGFloat; var notchLeft: CGFloat; var notchW: CGFloat; var island: CGRect? }
// A 14 inch MacBook Pro: notch, menu bar 38, Dock at the bottom, the island grown out of the notch.
let mbp = Screen(name: "notch, Dock below", frame: CGRect(x: 0, y: 0, width: 1512, height: 982), visible: CGRect(x: 0, y: 78, width: 1512, height: 866),
                 inset: 38, notchLeft: 1512 / 2 - 92, notchW: 184, island: CGRect(x: 1512 / 2 - 150, y: 982 - 44, width: 300, height: 44))
// An external display: no notch, the island as a pill under the menu bar, the Dock on the left.
let ext = Screen(name: "no notch, Dock left", frame: CGRect(x: 1512, y: -98, width: 1920, height: 1080), visible: CGRect(x: 1512 + 70, y: -98, width: 1850, height: 1055),
                 inset: 0, notchLeft: 0, notchW: 0, island: CGRect(x: 1512 + 960 - 118, y: -98 + 1080 - 25 - 6 - 32, width: 236, height: 32))
// A small screen with the Dock on the right and no island at all.
let small = Screen(name: "small, Dock right, no island", frame: CGRect(x: 0, y: 0, width: 1280, height: 800), visible: CGRect(x: 0, y: 0, width: 1210, height: 775),
                   inset: 0, notchLeft: 0, notchW: 0, island: nil)
func zones(_ s: Screen) -> OrbZones { OrbZones.make(frame: s.frame, visible: s.visible, inset: s.inset, notchLeft: s.notchLeft, notchW: s.notchW, island: s.island) }
let screens = [mbp, ext, small]

// ---------- 1. the choices ----------
do {
  let d = OrbitPrefs()
  ok("defaults: on, dock sounds on, tucked in the island, nothing seen yet, Branches", d.enabled && d.sound && d.docked && !d.firstRunDone && !d.dockHintSeen && !d.whatsNewSeen && d.lastSpot == nil && d.layout == .branches)
  ok("defaults: the prototype's colours and sizes", d.working == "#ff9f1a" && d.done == "#34d27b" && d.need == "#ff4d5e" && d.size == 56 && d.branch == 120)
  let suite = "com.cincee.ps.orbit-core-test.\(ProcessInfo.processInfo.processIdentifier)"
  let ud = UserDefaults(suiteName: suite)!
  ud.removePersistentDomain(forName: suite)
  ok("an update from a Master without the orb (nothing kept): the defaults", OrbitPrefs.load(ud) == OrbitPrefs())
  var p = OrbitPrefs()
  p.enabled = false; p.working = "#8AB4FF"; p.size = 72; p.branch = 180; p.docked = false; p.lastSpot = CGPoint(x: 0.91, y: 0.8); p.firstRunDone = true
  p.dockHintSeen = true; p.whatsNewSeen = true; p.layout = .ring; p.sound = true
  p.save(ud)
  let back = OrbitPrefs.load(ud)
  ok("round trip: every choice comes back", back.enabled == false && back.working == "#8ab4ff" && back.size == 72 && back.branch == 180 && !back.docked
     && back.lastSpot == CGPoint(x: 0.91, y: 0.8) && back.firstRunDone && back.dockHintSeen && back.whatsNewSeen && back.layout == .ring && back.sound, "\(back)")
  ok("kept as JSON under orbit.prefs", ud.data(forKey: "orbit.prefs").flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }?["size"] as? Double == 72)
  // a file from a build that knew fewer things
  ud.set(Data(#"{"enabled":true,"size":64,"docked":false}"#.utf8), forKey: "orbit.prefs")
  let part = OrbitPrefs.load(ud)
  ok("a file with fields missing (an update from 1.88) plays the dock sounds and keeps the other choices", part.size == 64 && part.sound && !part.docked && part.branch == 120 && part.working == "#ff9f1a" && part.layout == .branches && !part.firstRunDone)
  for value in ["true", "false", "null", "\"bad\""] {
    ud.set(Data("{\"sound\":\(value),\"size\":64}".utf8), forKey: "orbit.prefs")
    var p = OrbitPrefs.load(ud)
    p.branch = 140
    p.save(ud)
    let kept = OrbitPrefs.load(ud)
    ok("sound \(value): keeps an explicit Boolean, otherwise on, across an unrelated save", kept.sound == (value != "false") && kept.size == 64 && kept.branch == 140)
  }
  ud.set(#"{"sound":true,"enabled":false,"layout":"ring"}"#, forKey: "orbit.prefs")
  let stringPrefs = OrbitPrefs.load(ud)
  ok("a JSON string from a legacy writer keeps all its choices", stringPrefs.sound && !stringPrefs.enabled && stringPrefs.layout == .ring)
  ok("1.89: the orb view plays only going into the island and being pulled out", OrbSfx.dockIn.plays && OrbSfx.dragOut.plays
     && ![OrbSfx.click, .blip(2), .lift, .fold, .thud(0.03), .whoosh(0.5), .bloom, .draw, .pop, .send, .land, .hop, .need, .done, .nearIsland, .opened].contains { $0.plays })
  ud.set(Data(##"{"size":900,"branch":-4,"working":"red","done":"#12345","lastSpot":[4,-2]}"##.utf8), forKey: "orbit.prefs")
  let odd = OrbitPrefs.load(ud)
  ok("values out of range are pulled back in, a colour that is not one becomes the default", odd.size == 88 && odd.branch == 70 && odd.working == "#ff9f1a" && odd.done == "#34d27b" && odd.lastSpot == CGPoint(x: 1, y: 0))
  ud.set(Data("not json".utf8), forKey: "orbit.prefs")
  ok("a file that cannot be read: the defaults", OrbitPrefs.load(ud) == OrbitPrefs())
  // a layout from a newer build
  ud.set(Data(#"{"layout":"spiral","size":60}"#.utf8), forKey: "orbit.prefs")
  var newer = OrbitPrefs.load(ud)
  ok("a layout this build does not know is drawn as Branches", newer.layout == .branches && newer.size == 60)
  newer.size = 62; newer.save(ud)
  let raw = ud.data(forKey: "orbit.prefs").flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
  ok("and is kept on save, so the newer build still has it", raw?["layout"] as? String == "spiral" && raw?["size"] as? Double == 62)
  newer.layout = .branches; newer.save(ud)
  ok("picking a layout here (also Branches) replaces it", (ud.data(forKey: "orbit.prefs").flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] })?["layout"] as? String == "branches")
  // the switch is written by the feed into the same record: the orb never puts an older answer back over it
  var mine = OrbitPrefs(); mine.size = 70; mine.enabled = true
  ud.set(Data(#"{"enabled":false,"size":56}"#.utf8), forKey: "orbit.prefs")
  mine.save(ud, keepStoredSwitch: true)
  let kept = OrbitPrefs.load(ud)
  ok("saving reads the kept switch first: switched off elsewhere stays off, the orb's own choices are written", !kept.enabled && kept.size == 70)
  ok("the layouts in the settings' order", OrbLayout.allCases == [.branches, .straight, .grid, .stack, .ring, .dots])
  ud.removePersistentDomain(forName: suite)
}

// ---------- 2. the spring ----------
do {
  var s = OrbSpring(0, 210, 14)
  ok("a spring at rest costs nothing", s.rest)
  s.t = 1
  var steps = 0, peak = 0.0
  while !s.rest && steps < 2000 { s.step(1.0 / 240, 1); steps += 1; peak = max(peak, s.x) }
  ok("it reaches its target and rests there exactly", s.rest && s.x == 1 && s.v == 0 && steps < 600, "steps \(steps)")
  ok("the appear spring overshoots a little (it is the prototype's bouncy one)", peak > 1.02 && peak < 1.35, "peak \(peak)")
  var g = OrbSpring(0, 150, 21, eps: 0.05)
  g.t = 100; peak = 0
  for _ in 0..<1200 { g.step(1.0 / 240, 1); peak = max(peak, g.x) }
  ok("the glide spring settles with next to no overshoot", g.rest && peak < 101.5, "peak \(peak)")
  var k = OrbSpring(1, 420, 22)
  k.kick(3)
  ok("a kick wakes it, and it comes back to rest", !k.rest && { for _ in 0..<1000 { k.step(1.0 / 240, 1) }; return k.rest && k.x == 1 }())
  k.snap(0.5)
  ok("snap puts it there at once, at rest", k.rest && k.x == 0.5 && k.t == 0.5)
  // one frame at 60 or 120 a second is the same 240 steps a second
  var a = OrbSpring(0, 230, 19), b = OrbSpring(0, 230, 19)
  a.t = 1; b.t = 1
  for _ in 0..<30 { a.step(1.0 / 240, 4) }
  for _ in 0..<60 { b.step(1.0 / 240, 2) }
  ok("the same motion at 60 and at 120 frames a second", abs(a.x - b.x) < 1e-9)
}

// ---------- 3. the places nothing may cover ----------
do {
  let z = zones(mbp)
  ok("notch screen: the menu bar, the notch and the island in the orb's own space (top left origin)",
     z.mb == 38 && z.notch == OrbRect(1512 / 2 - 92, 0, w: 184, h: 38) && z.island == OrbRect(1512 / 2 - 150, 0, w: 300, h: 44) && z.size == CGSize(width: 1512, height: 982))
  ok("notch screen: the Dock is the strip the visible frame leaves out at the bottom", z.dock == [OrbRect(0, 982 - 78, w: 1512, h: 78)])
  ok("everything stays below the menu bar and 8 points off each edge", z.bounds == OrbRect(l: 8, t: 46, r: 1504, b: 974))
  let e = zones(ext)
  ok("external screen: a Dock on the left, the island as a pill under the menu bar, both from the screen's own origin",
     e.dock == [OrbRect(0, 0, w: 70, h: 1080)] && e.mb == 25 && e.notch == nil && e.island == OrbRect(960 - 118, 31, w: 236, h: 32), "\(e)")
  let s = zones(small)
  ok("a Dock on the right, no island: only the Dock is in the way", s.dock == [OrbRect(1210, 0, w: 70, h: 800)] && s.top == nil && s.obstacles().count == 1)
  var hid = mbp; hid.visible = CGRect(x: 0, y: 0, width: 1512, height: 982)
  let h = zones(hid)
  ok("a hidden Dock is no obstacle; a hidden menu bar keeps its room (the notch's height)", h.dock.isEmpty && h.mb == 38)
  ok("points go to the Cocoa screen and back", OrbZones.fromScreen(OrbZones.toScreen(CGPoint(x: 100, y: 200), frame: ext.frame), frame: ext.frame) == CGPoint(x: 100, y: 200)
     && OrbZones.toScreen(OrbRect(10, 20, w: 30, h: 40), frame: ext.frame) == CGRect(x: 1522, y: -98 + 1080 - 60, width: 30, height: 40))
}

// ---------- 4. the six layouts: on screen, off every zone, at every corner ----------
func boxes(_ count: Int, _ layout: OrbLayout) -> [OrbBox] {
  let names = [168, 132, 204, 150, 176, 121, 190, 143]      // chat names of different lengths
  return (0..<count).map { i -> OrbBox in
    switch layout.face {
    case .pill: return OrbBox(id: "c\(i)", w: CGFloat(names[i % 8]), h: 44)
    case .cell: return OrbBox(id: "c\(i)", w: 196, h: 42)                           // Grid and Stack share one width
    case .capsule: return OrbBox(id: "c\(i)", w: 190, h: 30)
    case .mini: return OrbBox(id: "c\(i)", w: CGFloat(names[i % 8]) - 50, h: 28)
    case .dot: return OrbBox(id: "c\(i)", w: 14, h: 14)
    }
  }
}
/// The spots a person would leave it at: each corner, each edge's middle, beside the notch or the island, the middle.
func spots(_ z: OrbZones, r: CGFloat, air: CGFloat = 4) -> [(String, CGPoint)] {
  let W = z.size.width, H = z.size.height
  var raw: [(String, CGPoint)] = [("top left", CGPoint(x: 0, y: 0)), ("top right", CGPoint(x: W, y: 0)), ("bottom left", CGPoint(x: 0, y: H)), ("bottom right", CGPoint(x: W, y: H)),
    ("left", CGPoint(x: 0, y: H / 2)), ("right", CGPoint(x: W, y: H / 2)), ("top", CGPoint(x: W / 3, y: 0)), ("bottom", CGPoint(x: W / 2, y: H)), ("middle", CGPoint(x: W / 2, y: H / 2))]
  if let t = z.top { raw += [("left of the island", CGPoint(x: t.l - r - 20, y: t.midY)), ("right of the island", CGPoint(x: t.r + r + 20, y: t.midY)), ("under the island", CGPoint(x: t.midX, y: t.b + r + 14))] }
  return raw.map { ($0.0, OrbGeo.safeCircle($0.1, radius: r, zones: z, air: air)) }
}
do {
  var total = 0, clean = 0, worstCase = ""
  var perLayout: [OrbLayout: (Int, Int)] = [:]
  var outside = 0, onZone = 0, onCircle = 0, onEach = 0
  for sc in screens {
    let z = zones(sc)
    for size in [CGFloat(40), 56, 88] {
      let r = size / 2
      for layout in OrbLayout.allCases {
        for (where_, c) in spots(z, r: r, air: layout.clearance) {
          for count in 2...8 {
            guard let a = OrbGeo.arrange(layout, boxes(count, layout), center: c, r: r, len: 120, zones: z) else { continue }
            total += 1
            var good = a.items.count == count
            for it in a.items {
              if !it.rect.inside(z.bounds.inflate(0.5)) { outside += 1; good = false }
              if z.obstacles().contains(where: { it.rect.over($0) > 0.5 }) { onZone += 1; good = false }
              if layout != .grid && layout != .dots && it.rect.over(OrbRect(around: c, radius: r)) > 0.5 { onCircle += 1; good = false }
            }
            for i in 0..<a.items.count { for j in (i + 1)..<max(i + 1, a.items.count) where a.items[i].rect.over(a.items[j].rect) > 0.5 { onEach += 1; good = false } }
            if let pl = a.plate, !pl.inside(z.bounds.inflate(0.5)) || z.obstacles().contains(where: { pl.over($0) > 0.5 }) { good = false; outside += 1 }
            var t = perLayout[layout] ?? (0, 0); t.0 += 1; if good { t.1 += 1 }; perLayout[layout] = t
            if good { clean += 1 } else if worstCase.isEmpty { worstCase = "\(layout.rawValue), \(count) chats, \(where_) on \(sc.name), circle \(Int(size))" }
          }
        }
      }
    }
  }
  for l in OrbLayout.allCases {
    let t = perLayout[l] ?? (0, 0)
    ok("\(l.title): every chat on screen and clear of the notch, the island, the menu bar, the Dock and each other, 2 to 8 chats at every corner and edge of three screens (\(t.0) cases)", t.0 > 0 && t.0 == t.1, "\(t.0 - t.1) not clean")
  }
  ok("in all \(total) cases nothing is outside the bounds (\(outside)), on a zone (\(onZone)), on the circle (\(onCircle)) or on another chat (\(onEach))", clean == total, "first: \(worstCase)")
}
do {
  // the fan faces the open space
  let z = zones(mbp)
  func side(_ c: CGPoint) -> (dx: CGFloat, dy: CGFloat) {
    let a = OrbGeo.arrange(.branches, boxes(4, .branches), center: c, r: 28, len: 120, zones: z)!
    return (a.items.map(\.cx).reduce(0, +) / 4 - c.x, a.items.map(\.cy).reduce(0, +) / 4 - c.y)
  }
  let br = OrbGeo.bestSpot(radius: 28, zones: z)
  ok("the best spot is bottom right, clear of the Dock", br.x > 1300 && br.y > 700 && OrbGeo.circleOK(br.x, br.y, 32, zones: z), "\(br)")
  ok("at the bottom right the chats fan to the left; at the top left to the right", side(br).dx < -60 && side(OrbGeo.safeCircle(CGPoint(x: 0, y: 0), radius: 28, zones: z)).dx > 60)
  let f = OrbGeo.fan(boxes(5, .branches), cx: 700, cy: 500, r: 28, th0: 0, len: 120)
  ok("the prototype's fan: sideways it hangs chats by their side edge on an arc at circle plus branch length", f.horiz && f.D == 148 && f.items.allSatisfy { $0.cx - $0.w / 2 > 700 }
     && f.items.enumerated().allSatisfy { near(hypot($0.element.cx - $0.element.w / 2 - 700, $0.element.cy - 500), 148, 0.01) })
  let ef = OrbGeo.evenFan(boxes(5, .straight), cx: 700, cy: 500, r: 28, th0: .pi, len: 120)
  let angles = ef.items.map { atan2($0.cy - 500, -($0.cx + $0.w / 2 - 700)) }, steps = zip(angles.dropFirst(), angles).map { $0 - $1 }
  ok("Straight branches: one even angle step and one length", steps.allSatisfy { near($0, steps[0], 0.0001) } && ef.items.allSatisfy { near(hypot($0.cx + $0.w / 2 - 700, $0.cy - 500), ef.D, 0.01) }, "\(steps)")
  let ring = OrbGeo.arrange(.ring, boxes(6, .ring), center: CGPoint(x: 756, y: 520), r: 28, len: 120, zones: z)!
  let ra = ring.items.map { atan2(($0.cy - 520) / 0.8, $0.cx - 756) }.sorted(), gaps = zip(ra.dropFirst(), ra).map { $0 - $1 }
  ok("Ring: in the open the chats are evenly round the circle (on the prototype's flattened ring)", gaps.allSatisfy { near($0, .pi / 3, 0.001) } && ring.resid == 0, "\(gaps)")
  let grid = OrbGeo.arrange(.grid, boxes(5, .grid), center: br, r: 28, len: 120, zones: z)!
  ok("Grid: one card with the circle on its corner, opening away from the screen's corner; the chips on the side away from the edge",
     grid.plate != nil && near(grid.plate!.r, br.x - 28 * 0.55, 0.01) && near(grid.plate!.b, br.y - 28 * 0.55, 0.01) && !grid.chipRight && grid.items.allSatisfy { $0.rect.inside(grid.plate!) }
     && near(grid.plate!.w, 2 * 196 + 6 + 16) && near(grid.plate!.h, 3 * 42 + 2 * 6 + 16))
  let gl = OrbGeo.arrange(.grid, boxes(3, .grid), center: OrbGeo.safeCircle(CGPoint(x: 0, y: 500), radius: 28, zones: z), r: 28, len: 120, zones: z)!
  ok("Grid: up to three chats make one column; near the left edge the chips are on the right", near(gl.plate!.w, 196 + 16) && gl.chipRight)
  let stack = OrbGeo.arrange(.stack, boxes(4, .stack), center: br, r: 28, len: 120, zones: z)!
  ok("Stack: a list hanging beside the circle on the open side, the first chat level with the circle, the rest in order",
     stack.items.allSatisfy { $0.cx + $0.w / 2 < br.x - 28 } && abs(stack.items[0].cy - br.y) < 30 && zip(stack.items.dropFirst(), stack.items).allSatisfy { near($1.cy - $0.cy, 35) } && stack.horiz == true)
  let dots = OrbGeo.arrange(.dots, boxes(6, .dots), center: CGPoint(x: 756, y: 520), r: 28, len: 120, zones: z)!
  ok("Dots: evenly round the circle, 18 points out", dots.items.allSatisfy { near(hypot($0.cx - 756, $0.cy - 520), 28 + 18, 0.01) } && dots.resid == 0)
  let turnedDots = OrbGeo.arrange(.dots, boxes(6, .dots), center: CGPoint(x: 756, y: 520), r: 28, len: 120, zones: z, phase: 0.5)!
  ok("Dots: they circle (a later moment is the same ring turned)", near(atan2(turnedDots.items[0].cy - 520, turnedDots.items[0].cx - 756), 0.5, 0.0001))
  ok("Dots: the circle itself keeps their ring clear of every edge and zone", OrbLayout.dots.clearance >= OrbGeo.dotOut + 7 && OrbLayout.branches.clearance == 4)
}

// ---------- the engine on a made up screen ----------
final class Rig {
  let e: OrbitEngine
  var t = 100.0
  var sounds: [String] = [], saved: [OrbitPrefs] = [], hovers: [Double] = [], blobs: [(Bool, OrbTone?)] = [], opened: [String] = []
  var absorbs = 0, pops: [CGPoint] = []
  /// How long the island takes to pop the orb out, and to take it in.
  var popDelay = 0.6, absorbDelay = 0.25
  init(_ sc: Screen = mbp, prefs: OrbitPrefs = OrbitPrefs()) {
    e = OrbitEngine(prefs: prefs, zones: zones(sc))
    e.fx.sound = { [unowned self] s in self.sounds.append(s.name) }
    e.fx.save = { [unowned self] p in self.saved.append(p) }
    e.fx.dockHover = { [unowned self] p in self.hovers.append(p) }
    e.fx.blob = { [unowned self] on, tone in self.blobs.append((on, tone)) }
    e.fx.open = { [unowned self] id in self.opened.append(id) }
    e.fx.absorb = { [unowned self] _, done in self.absorbs += 1; self.e.after(self.absorbDelay, done) }
    e.fx.popOut = { [unowned self] to, go in self.pops.append(to); self.e.after(self.popDelay) { go(nil) } }
  }
  /// Frames at 120 a second for this long. Returns whether the last frame still moved.
  @discardableResult func run(_ seconds: Double, fps: Double = 120) -> Bool {
    var moving = false
    let end = t + seconds
    while t < end - 1e-9 { t += 1 / fps; moving = e.step(now: t) }
    return moving
  }
  /// Runs until everything rests and no step waits (or for at most this long).
  @discardableResult func settle(_ most: Double = 30) -> Double {
    let t0 = t
    while t - t0 < most { t += 1.0 / 120; let moving = e.step(now: t); if !moving && e.nextTimer == nil { break } }
    return t - t0
  }
  func chats(_ count: Int, tones: [OrbTone] = [], active: Int? = nil) -> [OrbitEngine.Chat] {
    (0..<count).map { OrbitEngine.Chat(id: "c\($0)", title: "Chat \($0)", source: "Claude Code", app: "Orca", tone: $0 < tones.count ? tones[$0] : .work, active: $0 == active) }
  }
  func set(_ count: Int, tones: [OrbTone] = [], active: Int? = nil) { e.setChats(chats(count, tones: tones, active: active), now: t) }
  var here: CGPoint { CGPoint(x: e.x, y: e.y) }
}
/// A chat's resting place is inside the bounds and on no obstacle.
func clear(_ t: OrbRect?, _ z: OrbZones) -> Bool {
  guard let t else { return false }
  return t.inside(z.bounds.inflate(0.5)) && !z.obstacles().contains { t.over($0) > 0.5 }
}
var seen = OrbitPrefs(); seen.docked = false; seen.firstRunDone = true; seen.whatsNewSeen = true; seen.dockHintSeen = true

// ---------- 5. when it shows ----------
do {
  typealias P = OrbPresence
  ok("the rule: off when switched off or stepped aside, whatever runs", OrbRules.presence(enabled: false, chats: 5, docked: false, blocked: false) == .off
     && OrbRules.presence(enabled: true, chats: 5, docked: false, blocked: true) == .off && OrbRules.presence(enabled: true, chats: 5, docked: true, blocked: true) == .off)
  ok("the rule: on screen only from two chats", OrbRules.presence(enabled: true, chats: 1, docked: false, blocked: false) == P.off && OrbRules.presence(enabled: true, chats: 2, docked: false, blocked: false) == .shown)
  ok("the rule: tucked in it stays in the island, its blob only from two chats", OrbRules.presence(enabled: true, chats: 1, docked: true, blocked: false) == .docked(blob: false)
     && OrbRules.presence(enabled: true, chats: 4, docked: true, blocked: false) == .docked(blob: true))
  let r = Rig(prefs: seen)
  r.set(1); r.run(0.5)
  ok("one chat: nothing on screen", !r.e.shown && !r.e.orbOn && r.e.mode == .hidden)
  r.set(2); r.run(0.2)
  ok("two chats: it appears at the best spot (bottom right), with the bloom", r.e.shown && r.e.orbOn && r.here == OrbGeo.bestSpot(radius: 28, zones: r.e.zones) && r.sounds.contains("orb-bloom"))
  r.settle()
  ok("its branches draw out one after another, then everything rests", r.e.open.allSatisfy { $0.pos.x == 1 && $0.pop.x == 1 && !$0.drawing } && r.sounds.filter { $0 == "orb-draw" }.count == 2
     && r.sounds.filter { $0 == "orb-pop" }.count == 2)
  ok("at rest nothing moves: no frame is asked for and no step waits", !r.run(0.5) && r.e.nextTimer == nil)
  r.set(1); r.run(0.05)
  ok("back to one chat: it folds away softly", !r.e.shown && r.e.orbOn && r.sounds.contains("orb-fold"))
  r.settle()
  ok("and is gone, at rest", !r.e.orbOn && r.e.pills.count == 1 && !r.run(0.3))
  var off = seen; off.enabled = false
  r.set(3); r.settle()
  r.e.apply(off, now: r.t); r.settle()
  ok("switched off: gone, whatever runs; switched on again it is back", !r.e.shown && !r.e.orbOn && { r.e.apply(seen, now: r.t); r.settle(); return r.e.shown }())
  ok("worst state first: an answer needed, then working, then done", OrbRules.worst([.done, .work, .need]) == .need && OrbRules.worst([.done, .work]) == .work && OrbRules.worst([.done]) == .done && OrbRules.worst([]) == nil)
  let ring = OrbRules.ring([.work, .need, .done, .work])
  ok("the ring: need, working, done in turn, each its share, 3 degree gaps", ring.map(\.tone) == [.need, .work, .done] && ring[0].from == 1.5 && ring[0].to == 88.5 && ring[1].to == 268.5 && ring[2].to == 358.5)
  ok("the ring with one chat has no gap", OrbRules.ring([.done]).first.map { $0.from == 0 && $0.to == 360 } == true)
}

// ---------- 6. press and hold 1 second, drag, throw ----------
do {
  ok("the hold is 1 second, the ring fills with it", OrbHold.seconds == 1 && OrbHold.progress(0) == 0 && OrbHold.progress(0.5) == 0.5 && OrbHold.progress(1) == 1 && OrbHold.progress(3) == 1)
  ok("16 points of drift are allowed, more cancels", !OrbHold.cancels(dx: 16, dy: 0) && OrbHold.cancels(dx: 12, dy: 12) && OrbHold.drift == 16)
  ok("a release: a quick click, too short, or held", OrbHold.release(after: 0.2) == .click && OrbHold.release(after: 0.6) == .tooShort && OrbHold.release(after: 1.0) == .held)
  let r = Rig(prefs: seen)
  r.set(3); r.settle()
  let c0 = r.here
  r.e.orbDown(c0, now: r.t); r.run(0.5)
  ok("half a second in: still a press, the ring half full, the chats still out", r.e.mode == .press && abs(r.e.holdProgress - 0.5) < 0.02 && r.e.open.allSatisfy { $0.pos.t == 1 })
  r.e.orbMove(CGPoint(x: c0.x + 9, y: c0.y + 9), now: r.t); r.run(0.45)
  ok("a little drift does not cancel it; just before a second it is still a press", r.e.mode == .press)
  r.run(0.1)
  ok("at 1 second it is picked up: the chats fold in, the lift sound plays", r.e.mode == .drag && r.e.open.allSatisfy { $0.pos.t == 0 } && r.sounds.contains("orb-lift") && r.e.holdProgress == 0)
  r.e.orbMove(CGPoint(x: c0.x - 300, y: c0.y - 200), now: r.t); r.run(0.02)
  ok("it follows the pointer", near(r.e.x, c0.x - 300 + 9, 9.5) && near(r.e.y, c0.y - 200 + 9, 9.5))
  r.run(0.3)
  r.e.orbUp(r.here, now: r.t); r.settle()
  ok("let go at rest: it stays where it was put, the chats come back out", r.e.mode == .idle && near(r.e.x, c0.x - 300, 10) && r.e.open.allSatisfy { $0.pos.x == 1 })
  ok("the new spot is kept (as fractions of the screen)", r.saved.last?.lastSpot == OrbGeo.spot(for: r.here, zones: r.e.zones) && r.saved.last?.docked == false)
  // a real move cancels the hold
  r.sounds = []
  r.e.orbDown(r.here, now: r.t); r.run(0.3)
  r.e.orbMove(CGPoint(x: r.e.x + 17, y: r.e.y), now: r.t); r.run(1.0)
  ok("moved past 16 points while holding: not picked up, the hint says to hold still", r.e.mode == .idle && r.e.hint.text == "Hold still for 1 second, then drag" && !r.sounds.contains("orb-lift"))
  r.e.orbUp(r.here, now: r.t); r.settle()
  // released early
  r.e.orbDown(r.here, now: r.t); r.run(0.6); r.e.orbUp(r.here, now: r.t); r.run(0.1)
  ok("released after 0.6 s: the hint says to keep holding", r.e.mode == .idle && r.e.hint.text == "Keep holding for 1 second to move it" && r.e.hint.s.t == 1 && !r.e.tucked)
  r.settle()
  ok("the hint goes by itself", r.e.hint.s.x == 0)
  // a quick click folds the chats, another shows them
  r.e.orbDown(r.here, now: r.t); r.run(0.12); r.e.orbUp(r.here, now: r.t); r.settle()
  ok("a quick click folds the chats in and says so", r.e.tucked && r.e.open.allSatisfy { $0.pos.x == 0 } && r.e.hint.text == "Chats folded in. Click the circle to show them")
  r.e.orbDown(r.here, now: r.t); r.run(0.12); r.e.orbUp(r.here, now: r.t); r.settle()
  ok("a second click shows them again", !r.e.tucked && r.e.open.allSatisfy { $0.pos.x == 1 })
  ok("a right click opens the menu at rest, never mid drag", r.e.orbMenu(now: r.t) && { r.e.orbDown(r.here, now: r.t); r.run(1.05); let no = !r.e.orbMenu(now: r.t); r.e.orbUp(r.here, now: r.t); r.settle(); return no }())
}
do {
  // the throw
  let v = OrbThrow.velocity([.init(t: 0, x: 0, y: 0), .init(t: 0.05, x: 100, y: -50)], now: 0.06)
  ok("the speed at release comes from the last moments of the drag", abs(v.vx - 2000) < 1 && abs(v.vy + 1000) < 1)
  ok("a hand that had stopped throws nothing", OrbThrow.velocity([.init(t: 0, x: 0, y: 0), .init(t: 0.05, x: 100, y: 0)], now: 0.2).speed == 0)
  ok("never faster than 4200 points a second", abs(OrbThrow.velocity([.init(t: 0, x: 0, y: 0), .init(t: 0.02, x: 900, y: 0)], now: 0.02).speed - 4200) < 0.001)
  var b = OrbThrow.Body(x: 100, y: 500, vx: -3000, vy: 0)
  let hit = OrbThrow.step(&b, dt: 0.1, n: 24, radius: 28, bounds: OrbRect(l: 8, t: 46, r: 1504, b: 974))
  ok("it bounces off an edge and keeps 56 percent of its speed", hit > 2000 && b.vx > 0 && b.x >= 36 && b.vx < hit * 0.56)
  var seedN: UInt64 = 42
  func rnd() -> Double { seedN = seedN &* 6364136223846793005 &+ 1442695040888963407; return Double(seedN >> 33) / Double(1 << 31) }
  var landed = 0, safe = 0, total = 0, longest = 0.0
  for sc in screens {
    for _ in 0..<70 {
      total += 1
      let r = Rig(sc, prefs: seen)
      r.set(3); r.settle()
      let z = r.e.zones, c0 = r.here
      r.e.orbDown(c0, now: r.t); r.run(1.02)
      // a drag to somewhere on the screen, then a flick in some direction at some speed
      let to = CGPoint(x: 40 + rnd() * Double(z.size.width - 80), y: 60 + rnd() * Double(z.size.height - 120))
      r.e.orbMove(to, now: r.t); r.run(0.1)
      let ang = rnd() * .pi * 2, speed = 200 + rnd() * 6000
      for i in 1...5 { r.t += 0.008; r.e.orbMove(CGPoint(x: to.x + CGFloat(cos(ang) * speed * 0.008 * Double(i)), y: to.y + CGFloat(sin(ang) * speed * 0.008 * Double(i))), now: r.t); r.e.step(now: r.t) }
      r.e.orbUp(r.here, now: r.t)
      // it is dropped on the island sometimes: that tucks it in, which is checked below
      if r.e.docked { total -= 1; continue }
      longest = max(longest, r.settle(20))
      if r.e.mode == .idle { landed += 1 }
      if OrbGeo.circleOK(r.e.x, r.e.y, 28 + 3.9, zones: z) && r.e.y - 28 >= z.mb + 8 && r.e.open.allSatisfy({ p in clear(p.target, z) }) { safe += 1 }
    }
  }
  ok("\(total) throws on three screens: every one comes to rest", landed == total, "\(total - landed) still moving, longest \(longest) s")
  ok("every one ends on screen, below the menu bar, off the notch, the island and the Dock, with its chats clear too", safe == total, "\(total - safe) not")
  ok("no throw takes longer than 6 seconds to rest", longest < 6, "\(longest)")
}

// ---------- 7. the first time ----------
do {
  typealias F = OrbFirstRun
  ok("first run: it waits in the island for two chats", F.waiting.next(.chats(1), tipSeen: false) == .waiting && F.waiting.next(.chats(2), tipSeen: false) == .popping)
  ok("first run: pop, fly, branches, the card, the tip, done", F.popping.next(.popped, tipSeen: false) == .flying && F.flying.next(.landed, tipSeen: false) == .spawning
     && F.spawning.next(.spawned, tipSeen: false) == .card && F.card.next(.cardClosed, tipSeen: false) == .tip && F.tip.next(.tipClosed, tipSeen: false) == .done)
  ok("first run: no tip for someone who has tucked it in already", F.card.next(.cardClosed, tipSeen: true) == .done && F.tip.next(.docked, tipSeen: true) == .done)
  ok("first run: it never goes backwards", F.done.next(.chats(5), tipSeen: false) == .done && F.card.next(.popped, tipSeen: false) == .card && F.flying.next(.chats(0), tipSeen: false) == .flying)
  var p = OrbitPrefs()
  ok("a fresh install and an update both start waiting in the island", F.from(p) == .waiting && p.docked)
  p.firstRunDone = true; p.docked = false
  ok("quit before the card was shown: the card still comes", F.from(p) == .card)
  p.whatsNewSeen = true
  ok("quit before the tip: the tip still comes; all seen: done", F.from(p) == .tip && { p.dockHintSeen = true; return F.from(p) == .done }())

  let r = Rig()
  r.set(1); r.run(1)
  ok("first run, one chat: it stays in the island with no blob, nothing pops", r.pops.isEmpty && !r.e.shown && r.e.docked && r.blobs.allSatisfy { !$0.0 } && r.e.firstRun == .waiting)
  r.set(2, active: 1); r.run(0.3)
  let best = OrbGeo.bestSpot(radius: 28, zones: r.e.zones)
  ok("two chats: the island is asked to pop it out to the best spot, once", r.pops == [best] && r.e.mode == .launch && r.e.firstRun == .popping && !r.e.orbOn)
  r.run(0.35)
  let dockPt = OrbGeo.dockPoint(r.e.zones)!
  ok("the island pops: the orb leaves from the island's left end, small, with a trail", r.e.orbOn && r.e.mode == .glide && r.e.trail && r.e.firstRun == .flying && r.e.dockedLook > 0.5
     && hypot(r.e.x - dockPt.x, r.e.y - dockPt.y) < 160 && r.e.y > dockPt.y && r.sounds.contains("orb-pop") && r.sounds.contains("orb-whoosh-2"))
  ok("from then on it is out of the island for good (kept)", r.saved.last?.firstRunDone == true && r.saved.last?.docked == false)
  var maxY = r.e.y
  while r.e.mode == .glide { r.run(1.0 / 120); maxY = max(maxY, r.e.y) }
  ok("it lands on the best spot with a bounce", hypot(r.e.x - best.x, r.e.y - best.y) < 0.5 && r.e.firstRun == .spawning && !r.e.trail && r.sounds.contains("orb-land") && !r.e.press.rest)
  r.run(0.4)
  ok("then its branches draw out, one by one", r.e.open.contains { $0.drawing } || r.e.open.contains { $0.pendingDraw })
  r.run(3.2)
  ok("then the What's New card, beside the circle and on screen", r.e.card.vis && r.e.card.kind == .new && r.e.firstRun == .card && r.e.card.rect!.inside(r.e.zones.bounds)
     && r.e.card.rect!.over(OrbRect(around: r.here, radius: 28)) == 0 && r.saved.last?.whatsNewSeen == true)
  ok("the chats keep clear of the card", r.e.open.allSatisfy { $0.target!.over(r.e.card.rect!) == 0 })
  ok("the active chat got its glow", r.e.pill("c1")!.hl.t == 1 && r.e.activeId == "c1")
  r.settle(5)
  ok("the card waits for the person", r.e.card.vis)
  r.e.cardDismissed(now: r.t); r.run(2.6)
  ok("dismissed: no tip yet", !r.e.card.vis && r.e.firstRun == .tip)
  r.run(0.3)
  ok("2.7 seconds later the dock tip", r.e.card.vis && r.e.card.kind == .dock && r.saved.last?.dockHintSeen == true)
  r.e.cardDismissed(now: r.t); r.settle()
  ok("after that the first run is done and nothing more comes", r.e.firstRun == .done && !r.e.card.vis && r.pops.count == 1)

  // no island on this screen: no pop, it simply appears
  let s = Rig(small)
  s.set(2); s.settle(12)
  ok("first run without an island: it appears at the best spot, then the card", s.pops.isEmpty && s.e.shown && s.here == OrbGeo.bestSpot(radius: 28, zones: s.e.zones) && s.e.card.vis && s.saved.last?.firstRunDone == true)
  // a restart after the pop, before the card
  var half = OrbitPrefs(); half.firstRunDone = true; half.docked = false; half.lastSpot = CGPoint(x: 0.3, y: 0.5)
  let h = Rig(prefs: half)
  h.set(2); h.settle(12)
  ok("a restart before the card was shown: it appears where it was and the card still comes, once", h.pops.isEmpty && h.e.card.vis && h.e.card.kind == .new && near(h.e.x, 0.3 * 1512, 1))
  // an upgrade for someone who had tucked it in
  var tuckedIn = seen; tuckedIn.docked = true
  let d = Rig(prefs: tuckedIn)
  d.set(3, tones: [.done, .need, .work]); d.run(1)
  ok("tucked in earlier: it stays in the island, only the blob shows, in the most urgent colour", d.pops.isEmpty && !d.e.shown && d.blobs.last.map { $0.0 && $0.1 == .need } == true)
  d.set(1); d.run(0.2)
  ok("the blob goes below two chats", d.blobs.last?.0 == false)
}

// ---------- 8. into the island and out again ----------
do {
  let r = Rig(prefs: seen)
  r.set(3, tones: [.work, .done, .work]); r.settle()
  let c0 = r.here, z = r.e.zones, isl = z.island!
  ok("the island's edge counts with some slack, never from below it", OrbGeo.overIsland(CGPoint(x: isl.midX, y: isl.b), radius: 28, zones: z) && !OrbGeo.overIsland(CGPoint(x: isl.midX, y: isl.b + 40), radius: 28, zones: z)
     && !OrbGeo.overIsland(CGPoint(x: isl.l - 40, y: isl.midY), radius: 28, zones: z))
  ok("nearness: 0 far away, rising on the way, 1 exactly where a drop tucks it in", OrbGeo.dockNearness(c0, radius: 28, zones: z) == 0 && OrbGeo.dockNearness(CGPoint(x: isl.midX, y: isl.b + 60), radius: 28, zones: z) > 0.3
     && OrbGeo.dockNearness(CGPoint(x: isl.midX, y: isl.b + 60), radius: 28, zones: z) < 1 && OrbGeo.dockNearness(CGPoint(x: isl.midX, y: isl.b), radius: 28, zones: z) == 1)
  r.e.orbDown(c0, now: r.t); r.run(1.05)
  for i in 1...20 { r.e.orbMove(CGPoint(x: c0.x + (isl.midX - c0.x) * CGFloat(i) / 20, y: c0.y + (isl.b - 20 - c0.y) * CGFloat(i) / 20), now: r.t); r.run(0.02) }
  ok("dragged up to the island: it tells the island it is coming, then that it is over it", r.hovers.contains { $0 > 0 && $0 < 1 } && r.hovers.last == 1 && r.sounds.contains("orb-near") && r.e.press.t == 0.82)
  r.e.orbUp(r.here, now: r.t); r.run(0.05)
  ok("dropped there: the island takes it, the hover ends, it is tucked in (kept, with the spot it came from)", r.absorbs == 1 && r.hovers.last == 0 && r.e.docked && r.saved.last?.docked == true
     && r.saved.last?.lastSpot == OrbGeo.spot(for: c0, zones: z) && r.saved.last?.dockHintSeen == true)
  r.settle()
  let dockPt = OrbGeo.dockPoint(z)!
  ok("it glides into the island's left end, shrinking, and is gone from the screen", !r.e.shown && !r.e.orbOn && r.e.mode == .docked && r.sounds.contains("orb-dock") && r.e.x == dockPt.x && r.e.y == dockPt.y)
  ok("the island shows its blob, in the most urgent colour", r.blobs.last.map { $0.0 && $0.1 == .work } == true)
  ok("tucked in, nothing moves", !r.run(0.5) && r.e.nextTimer == nil)
  r.set(3, tones: [.need, .done, .work]); r.run(0.1)
  ok("a chat turning red while tucked in recolours the blob", r.blobs.last.map { $0.0 && $0.1 == .need } == true)

  // a click on the blob (contract O12): out to where it last rested
  r.sounds = []
  r.e.launch(from: CGPoint(x: dockPt.x + 2, y: dockPt.y), velocity: nil, now: r.t); r.run(0.05)
  ok("a click on the blob: out of the island, small, with a trail and a whoosh, the blob off", r.e.shown && r.e.orbOn && !r.e.docked && r.e.trail && r.e.dockedLook > 0.6 && r.blobs.last?.0 == false
     && r.sounds.contains("orb-whoosh-2") && r.saved.last?.docked == false)
  var path: [CGPoint] = []
  while r.e.mode == .glide { r.run(1.0 / 120); path.append(r.here) }
  ok("it flies to where it last rested", hypot(r.e.x - c0.x, r.e.y - c0.y) < 0.5, "\(r.here) vs \(c0)")
  let bow = path.map { p -> CGFloat in   // how far the path bows away from the straight line
    let dx = c0.x - dockPt.x, dy = c0.y - dockPt.y, l = hypot(dx, dy)
    return abs((p.x - dockPt.x) * dy - (p.y - dockPt.y) * dx) / l }.max() ?? 0
  ok("along an arc (the prototype's sideways kick bends it off the straight line), in small even steps (no jump)", bow > 15 && bow < 420 && zip(path.dropFirst(), path).allSatisfy { hypot($0.x - $1.x, $0.y - $1.y) < 40 }, "bow \(bow)")
  ok("it lands with a springy bounce and the land sound, the trail ends", !r.e.trail && r.sounds.contains("orb-land") && !r.e.press.rest)
  r.settle()
  ok("then it fans out, full size", r.e.open.allSatisfy { $0.pos.x == 1 } && r.e.dockedLook == 0 && r.e.orbScale == 56.0 / 88)

  // a drag out (contract O12b): fired along the drag with its speed, settling by the placement rules
  r.e.dock(now: r.t); r.settle()
  ok("tucked in again from the menu", r.e.docked && !r.e.orbOn)
  r.e.launch(from: CGPoint(x: isl.midX, y: isl.b + 10), velocity: (vx: -1800, vy: 900), now: r.t); r.run(0.05)
  ok("dragged out and let go: it flies along the drag", r.e.mode == .fly && r.e.trail && r.e.x < isl.midX && r.e.y > isl.b + 10)
  r.settle()
  ok("and lands where it settles: left and below, on screen, off every zone, then fans out", r.e.mode == .idle && r.e.x < isl.midX - 300 && r.e.y > isl.b + 150 && OrbGeo.circleOK(r.e.x, r.e.y, 31.9, zones: z)
     && r.e.open.allSatisfy { $0.pos.x == 1 } && !r.e.trail)
  ok("the landing spot is kept", r.saved.last?.lastSpot == OrbGeo.spot(for: r.here, zones: z) && r.saved.last?.docked == false)
  r.e.dock(now: r.t); r.settle()
  r.e.launch(from: CGPoint(x: isl.midX, y: isl.midY), velocity: (vx: 9000, vy: -9000), now: r.t); r.settle()
  ok("thrown hard up and right from inside the island: still ends on screen and off the notch and the menu bar", OrbGeo.circleOK(r.e.x, r.e.y, 31.9, zones: z) && r.e.mode == .idle)
  r.e.dock(now: r.t); r.settle()
  r.e.launch(from: CGPoint(x: isl.midX, y: isl.midY), velocity: (vx: 0, vy: 0), now: r.t); r.settle()
  ok("let go with no speed at all: it drops out just clear of the island", OrbGeo.circleOK(r.e.x, r.e.y, 31.9, zones: z) && hypot(r.e.x - isl.midX, r.e.y - isl.midY) < 140)

  // the island's own hand over of a drag (the prototype's dragOut): the orb under the pointer, then thrown
  r.e.dock(now: r.t); r.settle()
  r.sounds = []; r.hovers = []
  let grabAt = CGPoint(x: dockPt.x + 14, y: dockPt.y + 12)
  r.e.dragOut(at: grabAt, now: r.t); r.run(0.02)
  ok("a press on the blob that moves: the orb is under the pointer, small and growing, with a trail and its own sound", r.e.mode == .drag && r.e.shown && !r.e.docked && r.e.trail && near(r.e.x, grabAt.x, 0.01)
     && r.e.dockedLook > 0.6 && r.sounds.contains("orb-dragout") && r.blobs.last?.0 == false)
  r.e.orbMove(CGPoint(x: grabAt.x + 6, y: grabAt.y + 4), now: r.t); r.run(0.02)
  ok("still over the island it is not taken straight back (it must leave the island once first)", r.hovers.allSatisfy { $0 == 0 } && r.e.press.t == 1.12)
  for i in 1...10 { r.e.orbMove(CGPoint(x: grabAt.x - CGFloat(i) * 30, y: grabAt.y + CGFloat(i) * 26), now: r.t); r.run(0.012) }
  ok("it follows the pointer out of the island", r.e.mode == .drag && r.e.x < grabAt.x - 250 && r.e.y > grabAt.y + 200)
  r.e.dragOutEnded(velocity: (vx: -2000, vy: 1700), now: r.t); r.run(0.05)
  ok("let go: it is thrown with the drag's speed", r.e.mode == .fly && r.e.trail)
  r.settle()
  ok("and lands with the launch's bounce on a free spot, then fans out", r.e.mode == .idle && OrbGeo.circleOK(r.e.x, r.e.y, 31.9, zones: z) && r.sounds.contains("orb-land") && !r.e.trail && r.e.open.allSatisfy { $0.pos.x == 1 })
  r.e.dock(now: r.t); r.settle()
  r.e.dragOut(at: grabAt, now: r.t); r.run(0.02)
  for i in 1...6 { r.e.orbMove(CGPoint(x: grabAt.x, y: grabAt.y + CGFloat(i) * 40), now: r.t); r.run(0.02) }
  for i in 1...6 { r.e.orbMove(CGPoint(x: grabAt.x, y: grabAt.y + 240 - CGFloat(i) * 40), now: r.t); r.run(0.02) }
  r.e.dragOutEnded(velocity: nil, now: r.t); r.settle()
  ok("dragged out, away and back onto the island: let go there it is tucked in again", r.e.docked && !r.e.orbOn)

  // The developer's Q2 (1.88 orbfix): the island away, a tucked in orb comes out as a free orb, and goes back when it returns
  var dk = seen; dk.docked = true
  let aw = Rig(prefs: dk)
  aw.set(3); aw.settle()
  ok("Q2: tucked in with three chats, the orb is in the island", aw.e.docked && !aw.e.shown && aw.blobs.last?.0 == true)
  aw.e.islandAway(true, now: aw.t); aw.settle()
  ok("Q2: the island away, it comes out as a free orb on a free spot, the blob gone, the choice to be tucked in kept", aw.e.shown && !aw.e.docked && aw.e.parkedOut && aw.blobs.last?.0 == false
     && OrbGeo.circleOK(aw.e.x, aw.e.y, 27.9, zones: aw.e.zones))
  ok("Q2: the wait before it comes out is 3 seconds, and the app uses that one value", OrbRules.islandAwayWait == 3
     && ((try? String(contentsOfFile: "\(here)/Sources/Orbit.swift", encoding: .utf8)) ?? "").contains("asyncAfter(deadline: .now() + OrbRules.islandAwayWait, execute: w)"))
  aw.e.islandAway(false, now: aw.t); aw.settle()
  ok("Q2: the island back, it goes back in by itself", aw.e.docked && !aw.e.shown && !aw.e.parkedOut && aw.blobs.last?.0 == true)
  aw.e.islandAway(false, now: aw.t); aw.settle()
  ok("Q2: an island that was never away changes nothing", aw.e.docked && !aw.e.parkedOut)

  // where the island draws the way in itself, the real orb is gone the moment it is dropped
  let h = Rig(prefs: seen)
  h.e.islandDrawsAbsorb = true
  h.set(3); h.settle()
  let hc = h.here
  h.e.orbDown(hc, now: h.t); h.run(1.05)
  for i in 1...20 { h.e.orbMove(CGPoint(x: hc.x + (isl.midX - hc.x) * CGFloat(i) / 20, y: hc.y + (isl.b - 20 - hc.y) * CGFloat(i) / 20), now: h.t); h.run(0.02) }
  h.e.orbUp(h.here, now: h.t); h.run(0.01)
  ok("with the island drawing the way in: dropped on it, the real orb is off the screen at once and the island is asked once", !h.e.orbOn && h.e.docked && h.absorbs == 1 && h.blobs.last?.0 != true)
  h.run(0.4)
  ok("the blob comes on when the island says it has it", h.blobs.last?.0 == true && h.e.mode == .docked)
}

// ---------- 8b. the island hidden ON PURPOSE takes its orb with it (Master 1.90 follow-up, OrbIslandHide) ----------
// The developer hid the island and the orb stayed over his tabs. The island itself says when the user hid it (its grab line, or
// Disappear for a time or for this meeting); a dock rect that is missing for any other reason keeps the Q2 behaviour.
do {
  typealias H = OrbIslandHide
  ok("hide: the user's hide wins over the geometry, also while a dock rect is still reported (the quarter second fade)",
     H.gone(dockPresent: true, hiddenByUser: true) == .hiddenByUser && H.gone(dockPresent: false, hiddenByUser: true) == .hiddenByUser)
  ok("hide: no dock rect without a hide is only unavailable, a dock rect without one is here",
     H.gone(dockPresent: false, hiddenByUser: false) == .unavailable && H.gone(dockPresent: true, hiddenByUser: false) == .here)
  ok("hide: hidden on purpose never waits and never parks out, docked or free",
     H.step(.hiddenByUser, docked: true) == .stayHidden && H.step(.hiddenByUser, docked: false) == .stayHidden)
  ok("hide: unavailable keeps Q2 (a tucked in orb waits, a free one does nothing), back goes back",
     H.step(.unavailable, docked: true) == .wait && H.step(.unavailable, docked: false) == .none && H.step(.here, docked: true) == .back && H.step(.here, docked: false) == .back)
  ok("hide: the orb steps aside for a hide and for every privacy reason, History closes for privacy only",
     H.blocked(privacy: false, hiddenByUser: true) && H.blocked(privacy: true, hiddenByUser: false) && H.blocked(privacy: true, hiddenByUser: true)
     && !H.blocked(privacy: false, hiddenByUser: false) && H.closesHistory(privacy: true) && !H.closesHistory(privacy: false))

  /// Orbit.swift's islandCheck, contextChanged and awayWait, driven by the same OrbIslandHide calls the app makes (the
  /// wiring checks at the end read them from Orbit.swift), over a real engine.
  final class Glue {
    let r: Rig
    var hidden = false, dock = true, privacy = false
    private(set) var blocked = false
    private(set) var waitAt: Double?
    private(set) var parkCalls = 0
    init(_ r: Rig) { self.r = r }
    var panelShown: Bool { !blocked && r.e.orbOn }
    var blobOn: Bool { !blocked && (r.blobs.last?.0 ?? false) }
    func context() { blocked = H.blocked(privacy: privacy, hiddenByUser: hidden) }
    func check() {
      waitAt = nil
      switch H.step(H.gone(dockPresent: dock, hiddenByUser: hidden), docked: r.e.docked) {
      case .back: r.e.islandAway(false, now: r.t)
      case .stayHidden, .none: break
      case .wait: waitAt = r.t + OrbRules.islandAwayWait
      }
    }
    /// The island's onHiddenChange: step aside or back first, then the dock.
    func hiddenChanged() { context(); check() }
    /// Time passes; frames run only while not blocked (kick and tick), the queued fallback fires when due.
    func pass(_ s: Double) {
      let end = r.t + s
      while r.t < end - 1e-9 {
        if blocked { r.t += 1.0 / 120 } else { r.run(1.0 / 120) }
        if let w = waitAt, r.t >= w {
          waitAt = nil
          if !dock && !hidden { parkCalls += 1; r.e.islandAway(true, now: r.t) }   // the work item's guard
        }
      }
    }
  }

  // grab line hide and return, docked
  var dk2 = seen; dk2.docked = true
  let g = Glue(Rig(prefs: dk2))
  g.r.set(3); g.r.settle()
  ok("hide docked: tucked in with three chats, blob on", g.r.e.docked && !g.r.e.shown && g.blobOn)
  let soundsBefore = g.r.sounds.count, popsBefore = g.r.pops.count
  g.hidden = true; g.dock = true; g.hiddenChanged()          // the grab line: hiddenUntil set before the fade ends
  ok("hide docked: at once the blob is off and nothing waits", !g.blobOn && g.blocked && g.waitAt == nil)
  g.dock = false; g.check()                                  // the faded island leaves no dock rect: still no wait
  g.pass(10)
  ok("hide docked: ten seconds later it is still tucked in, never parked out as a free orb, no panel",
     g.r.e.docked && !g.r.e.parkedOut && !g.r.e.shown && !g.panelShown && g.parkCalls == 0)
  g.hidden = false; g.hiddenChanged()                        // back: comeBack clears hiddenUntil, the island fades in
  ok("hide docked: back, the fade in counts as unavailable for a moment (Q2 wait, nothing moved yet)", g.waitAt != nil && g.r.e.docked)
  g.dock = true; g.check()                                   // the island's shape change: dockRect again
  g.pass(1)
  ok("hide docked: back in the island as before, blob on, no pop out, no sound from the hide itself",
     g.r.e.docked && !g.r.e.shown && g.blobOn && g.waitAt == nil && g.r.pops.count == popsBefore && g.r.sounds.count == soundsBefore && g.parkCalls == 0)

  // floating orb: hidden and back exactly where it was
  let f = Glue(Rig(prefs: seen))
  f.r.set(3); f.r.settle()
  let spot = f.r.here, fSounds = f.r.sounds.count
  ok("hide free: a free orb is shown", f.panelShown && !f.r.e.docked)
  f.hidden = true; f.dock = false; f.hiddenChanged()
  f.pass(5)
  ok("hide free: hidden at once, nothing waits, its spot and mode kept", !f.panelShown && f.waitAt == nil && f.r.here == spot && !f.r.e.docked && f.r.e.mode == .idle)
  f.hidden = false; f.dock = true; f.hiddenChanged(); f.pass(1)
  ok("hide free: back on the same spot with no sound", f.panelShown && f.r.here == spot && f.r.sounds.count == fSounds)

  // sent away across a restart, then Show it now (manual return)
  let s2 = Glue(Rig(prefs: dk2))
  s2.hidden = true; s2.dock = false                           // loadAway ran first: hiddenUntil from island.away
  s2.context(); s2.r.set(3); s2.check()                       // start: blocked, feed released, islandCheck
  s2.pass(8)
  ok("sent away at start: no wait, never parked out, tucked in and silent until it is back",
     s2.blocked && s2.waitAt == nil && s2.r.e.docked && !s2.r.e.parkedOut && !s2.panelShown && s2.parkCalls == 0)
  s2.hidden = false; s2.dock = true; s2.hiddenChanged(); s2.pass(1)
  ok("sent away at start: Show it now brings the island and its tucked in orb back as they were", !s2.blocked && s2.r.e.docked && !s2.r.e.parkedOut && s2.blobOn)

  // a queued fallback from a moment of unavailability, then the user hides the island before it fires
  let q = Glue(Rig(prefs: dk2))
  q.r.set(3); q.r.settle()
  q.dock = false; q.check()                                   // a layout change: Q2's 3 second wait starts
  ok("queued: the automatic wait is armed", q.waitAt != nil)
  q.pass(1)
  q.hidden = true; q.hiddenChanged()                          // the grab line within the wait
  q.pass(6)
  ok("queued: the hide cancels the wait, so the orb never comes out over the tabs", q.parkCalls == 0 && q.r.e.docked && !q.r.e.parkedOut && !q.panelShown)
  // a pending layout while hidden on a free orb
  let pl = Glue(Rig(prefs: seen))
  pl.r.set(3); pl.r.settle()
  pl.hidden = true; pl.dock = false; pl.hiddenChanged()
  var lay = pl.r.e.prefs; lay.layout = lay.layout == .grid ? .stack : .grid
  pl.r.e.apply(lay, now: pl.r.t); pl.r.set(4)                 // a settings change and a new chat while hidden
  pl.pass(4)
  ok("pending layout: nothing shows while hidden", !pl.panelShown && pl.waitAt == nil)
  pl.hidden = false; pl.dock = true; pl.hiddenChanged(); pl.r.settle()
  ok("pending layout: back, it settles into the new layout with four chats, still free", pl.panelShown && !pl.r.e.docked && pl.r.e.open.count == 4 && pl.r.e.layout == lay.layout)

  // automatic unavailability keeps Q2, and existing suppression is unchanged
  let a = Glue(Rig(prefs: dk2))
  a.r.set(3); a.r.settle()
  a.dock = false; a.check(); a.pass(3.2)
  ok("unavailable: not hidden by the user, the tucked in orb still comes out as a free orb after 3 seconds", a.parkCalls == 1 && a.r.e.parkedOut && a.r.e.shown && a.panelShown)
  a.dock = true; a.check(); a.pass(1)
  ok("unavailable: and goes back in when the island returns", a.r.e.docked && !a.r.e.parkedOut)
  a.privacy = true; a.context()
  ok("privacy: 1Password, Signal or a cover still hide it without any island hide", a.blocked && !a.blobOn)

}

// ---------- 9. chats: states, the glow, typing, drafts, clicks ----------
do {
  let r = Rig(prefs: seen)
  r.set(3, active: 0); r.settle()
  ok("the active chat glows", r.e.pill("c0")!.hl.x == 1 && r.e.pill("c1")!.hl.x == 0)
  r.sounds = []
  r.set(3, active: 2); r.run(0.05)
  ok("another chat comes to the front: the glow leaves the old one and travels", r.e.travel.on && r.e.travel.from === r.e.pill("c0") && r.e.travel.to === r.e.pill("c2") && r.e.pill("c0")!.hl.t == 0 && r.sounds == ["orb-hop"])
  var mid = false
  for _ in 0..<400 { r.run(1.0 / 120); if r.e.travel.on && r.e.travel.s.x > 0.9 && r.e.travel.s.x < 1.1 && r.e.pill("c2")!.hl.t == 0 { mid = true } }
  ok("through the circle, and only lights the new chat when it arrives", mid && !r.e.travel.on && r.e.pill("c2")!.hl.x == 1 && r.e.pill("c0")!.hl.x == 0)
  r.sounds = []
  r.set(3, tones: [.work, .need, .work], active: 2); r.run(0.05)
  ok("a chat that needs an answer: its two notes and a small jump", r.sounds == ["orb-need"] && !r.e.pill("c1")!.pop.rest && r.e.pill("c1")!.tone == .need)
  r.set(3, tones: [.done, .need, .work], active: 2); r.run(0.05)
  ok("a chat that is done: its rise", r.sounds.last == "orb-done")
  r.settle()
  // typing, a draft, sent
  var list = r.chats(3, tones: [.done, .need, .work], active: 2)
  list[2].typing = true
  r.e.setChats(list, now: r.t); r.run(0.05)
  let v0 = r.e.pill("c2")!.version
  ok("typing shows on the chat in front", r.e.pill("c2")!.typing)
  list[2].typing = false; list[2].draft = true
  r.e.setChats(list, now: r.t); r.run(0.05)
  ok("stopped typing with words unsent: a draft", r.e.pill("c2")!.draft && !r.e.pill("c2")!.typing && r.e.pill("c2")!.version > v0)
  r.sounds = []
  list[2].draft = false
  r.e.setChats(list, now: r.t); r.run(0.05)
  ok("sent: the draft goes and a light flies along the branch into the circle", !r.e.pill("c2")!.draft && r.e.pill("c2")!.fly != nil && r.sounds == ["orb-send"])
  r.settle()
  ok("it lands in the circle", r.e.pill("c2")!.fly == nil && r.sounds.contains("orb-land"))
  // clicks
  let p1 = r.e.pill("c1")!
  let at = CGPoint(x: p1.px, y: p1.py)
  ok("a point on a chat hits that chat; on the circle the circle; elsewhere nothing", r.e.hit(at) == .pill("c1") && r.e.hit(r.here) == .orb && r.e.hit(CGPoint(x: 300, y: 300)) == .none)
  r.e.pillDown("c1", now: r.t); r.run(0.05)
  ok("pressed, it gives a little", r.e.pill("c1")!.tap.x < 1)
  r.e.pillUp("c1", inside: true, now: r.t); r.run(0.05)
  ok("a click opens that chat and moves the glow to it", r.opened == ["c1"] && r.e.activeId == "c1")
  r.e.pillDown("c0", now: r.t); r.e.pillUp("c0", inside: false, now: r.t)
  ok("a press that ends off the chat opens nothing", r.opened == ["c1"])
  // a new chat, a closed chat
  r.settle(); r.sounds = []
  r.set(4, tones: [.done, .need, .work], active: 1); r.run(0.2)
  ok("a new chat draws on", r.e.pill("c3")!.drawing && r.sounds.contains("orb-draw"))
  r.settle()
  let before = r.e.open.map { $0.target! }
  r.set(3, tones: [.done, .need, .work], active: 1); r.run(0.05)
  ok("a closed chat folds away with its sound", r.e.pills.count == 4 && r.e.open.count == 3 && r.sounds.contains("orb-fold"))
  r.settle()
  ok("and is gone; the others close up", r.e.pills.count == 3 && r.e.open.map { $0.target! } != Array(before.prefix(3)))
  // a longer name
  var renamed = r.chats(3, tones: [.done, .need, .work], active: 1)
  renamed[0].title = "A much longer name for this chat"
  let ver = r.e.pill("c0")!.version
  r.e.setChats(renamed, now: r.t)
  ok("a new name is redrawn", r.e.pill("c0")!.title == "A much longer name for this chat" && r.e.pill("c0")!.version > ver)
}

// ---------- 10. the layouts in motion ----------
do {
  let r = Rig(prefs: seen)
  r.set(5, active: 1); r.settle()
  var p = seen
  var allOn = true, moved = true, morphed = true
  for l in [OrbLayout.straight, .grid, .stack, .ring, .dots, .branches] {
    let before = r.e.open.map { CGPoint(x: $0.px, y: $0.py) }
    p.layout = l
    r.e.apply(p, now: r.t); r.run(0.1)
    if !(r.e.layout == l && r.e.morphT > 0 && r.e.morphT < 1) { morphed = false }
    // mid change every chat is on its way: none jumps
    var last = r.e.open.map { CGPoint(x: $0.px, y: $0.py) }
    for _ in 0..<600 {
      r.run(1.0 / 120)
      let now = r.e.open.map { CGPoint(x: $0.px, y: $0.py) }
      if zip(now, last).contains(where: { hypot($0.x - $1.x, $0.y - $1.y) > 40 }) { moved = false }   // 40 points in one 120th of a second would be a jump
      last = now
    }
    r.settle()
    let z = r.e.zones
    if !(r.e.morphT == 1 && r.e.open.allSatisfy { clear($0.target, z) && $0.pop.x == 1 }) { allOn = false }
    if l != .branches && zip(before, last).allSatisfy({ hypot($0.x - $1.x, $0.y - $1.y) < 1 }) { moved = false }
    ok("\(l.title): the active chat keeps its glow, a click still opens", r.e.pill("c1")!.hl.x == 1 && r.e.hit(CGPoint(x: r.e.pill("c3")!.px, y: r.e.pill("c3")!.py)) == .pill("c3"))
  }
  ok("switching layout starts a cross fade from the old look to the new", morphed)
  ok("every chat flies to its new place in small steps, none jumps", moved)
  ok("after every switch everything is on screen, off the zones and fully out", allOn)
  ok("how strong and how curved each layout's lines are (the prototype's numbers)", OrbLayout.allCases.map(\.lineK) == [1, 1, 0, 0.22, 0.38, 0] && OrbLayout.allCases.map(\.curve) == [1, 0, 1, 1, 0, 0])
  ok("each layout's shape: pill, pill, cell, capsule, small pill, dot", OrbLayout.allCases.map(\.face) == [.pill, .pill, .cell, .capsule, .mini, .dot])
  // every behaviour in every layout: hold, drag, throw, tuck in, come out
  var kept = true, folds = true
  for l in OrbLayout.allCases {
    var q = seen; q.layout = l
    let g = Rig(prefs: q)
    g.set(4); g.settle()
    let c0 = g.here
    g.e.orbDown(c0, now: g.t); g.run(1.05)
    if g.e.mode != .drag { kept = false }
    g.e.orbMove(CGPoint(x: c0.x - 400, y: c0.y - 300), now: g.t); g.run(0.2); g.e.orbUp(g.here, now: g.t); g.settle()
    if !(g.e.mode == .idle && g.e.open.allSatisfy { $0.pos.x == 1 }) { kept = false }
    g.e.dock(now: g.t); g.settle()
    if !(g.e.docked && !g.e.orbOn) { kept = false }
    g.e.launch(from: nil, velocity: nil, now: g.t); g.settle()
    if !(g.e.mode == .idle && g.e.shown && g.e.open.allSatisfy { $0.pos.x == 1 && $0.target!.inside(g.e.zones.bounds.inflate(0.5)) }) { kept = false }
    // a task closed elsewhere (the island's list, contract O14) folds its branch away here, with the usual sound
    g.sounds = []
    g.set(3); g.run(0.05)
    if !(g.e.pills.count == 4 && g.e.open.count == 3 && g.sounds.contains("orb-fold") && g.e.pills.first { $0.closing }?.pos.t == 0) { folds = false }
    g.settle()
    if !(g.e.pills.count == 3 && g.e.open.allSatisfy { $0.pos.x == 1 && clear($0.target, g.e.zones) }) { folds = false }
  }
  ok("in all six layouts: hold to move, the throw, tucking in and coming out all work the same", kept)
  ok("in all six layouts: a task closed from anywhere folds its branch away and the rest close up", folds)
}

// ---------- 11. the cards and the settings panel ----------
do {
  var allIn = true, offCircle = true
  for sc in screens {
    let z = zones(sc)
    for (_, c) in spots(z, r: 28) {
      let pl = OrbGeo.placeCard(size: CGSize(width: 292, height: 214), center: c, radius: 28, zones: z, pills: [])
      if !pl.rect.inside(z.bounds) { allIn = false }
      if pl.rect.over(OrbRect(around: c, radius: 28)) > 0 { offCircle = false }
    }
  }
  ok("the card is on screen at every corner of every screen, and never over the circle", allIn && offCircle)
  let z = zones(mbp)
  let left = OrbGeo.placeCard(size: CGSize(width: 292, height: 214), center: CGPoint(x: 1380, y: 500), radius: 28, zones: z, pills: [])
  ok("with room it sits to the left of the circle and grows from the circle's side", left.rect.r == 1380 - 44 && left.origin == CGPoint(x: 1, y: 0.5))
  let panel = OrbRect(466, 210, w: 580, h: 482)
  let r = Rig(prefs: seen)
  r.set(4); r.settle()
  // put the orb in the middle, where the panel opens
  r.e.orbDown(r.here, now: r.t); r.run(1.05); r.e.orbMove(CGPoint(x: 756, y: 500), now: r.t); r.run(0.3); r.e.orbUp(r.here, now: r.t); r.settle()
  let was = r.here
  r.e.settings(panel: panel, now: r.t); r.settle()
  ok("settings open over the orb: it steps aside, clear of the panel", OrbRect(around: r.here, radius: 28).over(panel) == 0 && r.here != was)
  ok("and its chats keep clear of the panel, or fold in when there is no room", r.e.fanOff || r.e.open.allSatisfy { $0.target!.over(panel) == 0 })
  r.e.settings(panel: nil, now: r.t); r.settle()
  ok("settings closed: it goes back where it was, chats out", hypot(r.e.x - was.x, r.e.y - was.y) < 1 && r.e.open.allSatisfy { $0.pos.x == 1 } && !r.e.fanOff)
  // live changes
  var p = seen; p.size = 88; p.branch = 200; p.need = "#a35bff"
  let v = r.e.pill("c0")!.version
  r.e.apply(p, now: r.t); r.run(0.05)
  ok("a new size, branch length and colour apply at once, live", r.e.sz.t == 88 && !r.e.sz.rest && r.e.prefs.branch == 200 && r.e.prefs.need == "#a35bff" && r.e.pill("c0")!.version > v)
  r.settle()
  ok("the chats move out to the new branch length", r.e.open.allSatisfy { hypot($0.px - r.e.x, $0.py - r.e.y) > 200 } && r.e.orbScale == 1)
  var q = p; q.docked = true; q.lastSpot = nil; q.firstRunDone = false
  r.e.apply(q, now: r.t)
  ok("the settings panel cannot move it into the island or undo what it has shown: those stay the orb's own", !r.e.prefs.docked && r.e.prefs.firstRunDone && r.e.prefs.lastSpot != nil)
}

do {
  var p = seen
  p.docked = true; p.dockHintSeen = false; p.lastSpot = CGPoint(x: 0.94, y: 0.82)
  let r = Rig(prefs: p)
  var handPlaced = OrbFreeSaved()
  handPlaced.places = [.init(id: "c0", x: -180, y: -100), .init(id: "c1", x: -210, y: 0)]
  r.e.restoreFree(handPlaced)
  r.set(3); r.settle()
  let panel = OrbRect(466, 210, w: 580, h: 560)
  r.e.settings(panel: panel, now: r.t)
  r.e.islandAway(true, now: r.t); r.settle()
  ok("a docked orb becomes visible for settings while its saved dock choice stays on", r.e.shown && r.e.parkedOut && r.e.prefs.docked)
  ok("opening settings leaves hand placements alone until a different layout is chosen", r.e.free.custom)
  var last = r.e.open.map { $0.target }
  for l in [OrbLayout.straight, .grid, .stack, .ring, .dots, .branches] {
    p.layout = l
    r.e.apply(p, now: r.t); r.settle()
    let targets = r.e.open.map { $0.target }
    ok("\(l.title) visibly repositions the chats with settings still open", r.e.layout == l && r.e.morphT == 1
       && r.e.zones.extra == [panel.inflate(14)] && last != targets
       && r.e.open.allSatisfy { clear($0.target, r.e.zones) && $0.pos.x == 1 })
    last = targets
    if l == .ring {
      let pts = r.e.open.compactMap(\.target)
      ok("Ring puts chats on opposite sides of the live orb instead of fanning them inward from the screen edge",
         pts.contains { $0.midX < r.e.x - 20 } && pts.contains { $0.midX > r.e.x + 20 })
    }
  }
  ok("choosing a different layout replaces hand placement, including the saved copy", !r.e.free.custom && r.e.kept == nil)
  let taller = panel.inflate(30)
  r.e.settings(panel: taller, now: r.t); r.settle()
  ok("resizing replaces the collision area with the latest frame", r.e.zones.extra == [taller.inflate(14)])
  r.e.islandAway(false, now: r.t)
  r.e.settings(panel: nil, now: r.t); r.settle()
  ok("the preview ends and a previously docked orb returns to the island", r.e.docked && !r.e.parkedOut && r.e.zones.extra.isEmpty)
  ok("previewing from the dock preserves the saved spot and the unseen dock hint", r.e.prefs.lastSpot == p.lastSpot && !r.e.prefs.dockHintSeen)
}

// ---------- 12. History's list ----------
do {
  typealias H = OrbHistory
  ok("search hits: every place, whatever the case", H.hits(in: "Fix sync bug, then sync again", of: "SYNC").map { [$0.0, $0.1] } == [[4, 4], [19, 4]] && H.hits(in: "abc", of: "").isEmpty && H.hits(in: "ab", of: "abc").isEmpty)
  ok("typing rests 120 ms before the search runs", H.debounce == 0.12)
  func row(_ id: String, snip: Bool = false) -> OrbHistoryRow { OrbHistoryRow(id: id, title: id, sub: "", snippet: snip ? "words" : nil, ago: "", tone: .done) }
  let hOf: (OrbHistoryRow) -> CGFloat = { $0.snippet == nil ? H.rowHeight : H.snippetRowHeight }
  let a = H.slots([row("a"), row("b"), row("c")], heightOf: hOf)
  ok("rows from the top down; the list is as tall as its rows", a.slots.map(\.y) == [0, 42, 84] && a.height == 128)
  let many = H.slots((0..<12).map { row("r\($0)", snip: true) }, heightOf: hOf)
  ok("never taller than 320: it scrolls instead", many.height == 320 && many.content > 320)
  let b = H.slots([row("c", snip: true), row("d", snip: true), row("a", snip: true)], heightOf: hOf)
  let ch = H.changes(old: a.slots, new: b.slots)
  ok("a new search: rows that stay slide from where they were, new ones come in one after another, the rest fade where they stood",
     ch["c"] == .move(from: 84) && ch["a"] == .move(from: 0) && ch["d"] == .enter(order: 0) && ch["b"] == .leave && H.changes(old: a.slots, new: a.slots).values.allSatisfy { $0 == .stay })
  ok("how long ago, in the prototype's words", OrbWords.ago(10) == "just now" && OrbWords.ago(26 * 60) == "26 min ago" && OrbWords.ago(74 * 60) == "1 h ago" && OrbWords.ago(190 * 60) == "3 h ago")
}

// ---------- 13. sounds and words ----------
do {
  let all: [OrbSfx] = [.click, .blip(0), .blip(4), .blip(30), .lift, .fold, .thud(0.001), .thud(0.07), .whoosh(0), .whoosh(1), .bloom, .draw, .pop, .send, .land, .hop, .need, .done, .nearIsland, .dockIn, .dragOut, .opened]
  ok("every sound is short and soft", all.allSatisfy { s in s.tones.allSatisfy { $0.at + $0.dur <= 0.56 && $0.peak <= 0.16 && $0.peak > 0 && $0.f > 30 } && !s.tones.isEmpty })
  ok("a sound with a number has a few fixed steps, so each is made once", OrbSfx.thud(0.031).name == OrbSfx.thud(0.033).name && OrbSfx.whoosh(0.01).name == "orb-whoosh-0" && OrbSfx.whoosh(1).name == "orb-whoosh-4"
     && OrbSfx.blip(30).name == "orb-blip-9" && Set(all.map(\.name)).count == all.count)
  ok("the prototype's own numbers: the pop, the click, the draw", OrbSfx.pop.tones == [OrbTone1(f: 520, to: 1040, dur: 0.12, peak: 0.045, wave: 0, at: 0), OrbTone1(f: 1040, to: 1560, dur: 0.1, peak: 0.018, wave: 0, at: 0.035)]
     && OrbSfx.click.tones.first == OrbTone1(f: 1300, to: 760, dur: 0.04, peak: 0.05, wave: 1, at: 0) && OrbSfx.draw.tones.last == OrbTone1(f: 900, to: 3200, dur: 0.34, peak: 0.016, wave: 3, at: 0))
  let words: [String] = [OrbWords.name, OrbWords.hintFolded, OrbWords.hintHoldStill, OrbWords.hintKeepHolding, OrbWords.hintDraft, OrbWords.orbAria, OrbWords.menuHead(1), OrbWords.menuHead(3),
    OrbWords.menuHistory, OrbWords.menuSettings, OrbWords.menuFold, OrbWords.menuUnfold, OrbWords.menuDock, OrbWords.menuUndock, OrbWords.menuOpen, OrbWords.menuClose, OrbWords.menuOpenIn("Orca"),
    OrbWords.historyTitle, OrbWords.searchPlaceholder, OrbWords.searchAria, OrbWords.historyEmpty, OrbWords.historyNoMatch("x"), OrbWords.historyRowTip, OrbWords.closedAt("Codex", "14:05"),
    OrbWords.notOrca, OrbWords.typing, OrbWords.draft, OrbWords.opening("A", app: "Orca").lead]
    + OrbTone.allCases.map { OrbWords.meta($0) } + [OrbCardKind.new, .dock].flatMap { k -> [String] in let c = OrbWords.card(k); return [c.tag, c.title, c.button, c.aria] + c.body }
    + OrbLayout.allCases.map(\.title)
  ok("no word the person reads says Orbit, and none has a long dash", words.allSatisfy { w in !w.lowercased().contains("orbit") && !w.unicodeScalars.contains { $0.value == 0x2014 || $0.value == 0x2013 } })
  ok("the name is Dynamic Orb everywhere it is named", OrbWords.name == "Dynamic Orb" && OrbWords.card(.new).title == "Meet Dynamic Orb" && OrbWords.menuHead(2) == "Dynamic Orb · 2 chats" && OrbWords.menuHead(1) == "Dynamic Orb · 1 chat")
  ok("the words say 1 second wherever they name the hold", words.filter { $0.contains("second") }.allSatisfy { $0.contains("1 second") && !$0.contains("seconds") } && words.filter { $0.contains("second") }.count == 5)
  ok("the What's New card: three short lines; the dock tip: two", OrbWords.card(.new).body.count == 3 && OrbWords.card(.dock).body.count == 2 && OrbWords.card(.new).tag == "New in Master" && OrbWords.card(.dock).tag == "Tip")
  ok("the What's New card's spoken label is the approved one (Gate 2, Fable 6)", OrbWords.card(.new).aria == "New in Master")
  ok("what each state is called on a chat", OrbWords.meta(.work) == "Working" && OrbWords.meta(.done) == "Done, your turn" && OrbWords.meta(.need) == "Needs an answer")
}

// ---------- 13b. The developer's Q9 (1.88 orbfix): Dots slow right down on a calm Mac, they never stand still for it ----------
do {
  var q = seen; q.layout = .dots
  let d = Rig(prefs: q)
  d.set(5); d.settle()
  ok("Q9: Dots circle by themselves", d.e.orbiting && d.e.dotSpeedNow == OrbGeo.dotSpeed)
  let a0 = d.e.orbit; d.run(2); let fast = d.e.orbit - a0
  d.e.calm = true
  let at = d.e.orbit
  ok("Q9: Low Power Mode or Reduce motion: still circling, no jump where it slows", d.e.orbiting && !d.e.orbitPaused && abs(at - (a0 + fast)) < 1e-9)
  d.run(2); let slow = d.e.orbit - at
  ok("Q9: a tenth of the speed (one turn in about three minutes)", abs(slow - fast / 10) < 1e-6 && abs(OrbGeo.dotSpeedCalm - 0.035) < 1e-12 && abs(2 * Double.pi / OrbGeo.dotSpeedCalm - 179.5) < 0.1)
  d.e.calm = false
  let back = d.e.orbit; d.run(1)
  ok("Q9: back to full speed with no jump", abs(back - (at + slow)) < 1e-9 && abs(d.e.orbit - back - OrbGeo.dotSpeed) < 1e-6)
  let scene = src("OrbitScene.swift")
  ok("Q9: the scene circles them on a calm Mac too, at the engine's speed", scene.contains("let turn = 2 * Double.pi / e.dotSpeedNow") && scene.contains("if e.orbiting && e.mode == .idle && p.visible")
     && !scene.contains("if e.orbiting && motion"))
}

// ---------- 13c. The developer's Q8 (1.88 orbfix): the dark menus as the prototype draws them ----------
do {
  let M = OrbMenus.self
  let orb = M.orb(chats: 3, history: 7, docked: false, tucked: false, canDock: true)
  ok("Q8: the circle's menu, the prototype's order: heading, History with its count, Settings, a line, fold, tuck in", orb.map(\.title) == ["Dynamic Orb · 3 chats", "History", "Settings", "", "Fold chats in", "Tuck into the island"]
     && orb[1].key == "7" && orb.map(\.kind) == [.head, .item, .item, .sep, .item, .item] && orb.compactMap(\.icon) == [.history, .settings, .tuck, .dock] && orb.allSatisfy { !$0.danger })
  ok("Q8: folded in it says Show chats; tucked into the island only Bring out of the island; one chat in the heading",
     M.orb(chats: 1, history: 0, docked: false, tucked: true, canDock: true).map(\.title) == ["Dynamic Orb · 1 chat", "History", "Settings", "", "Show chats", "Tuck into the island"]
     && M.orb(chats: 2, history: 0, docked: true, tucked: false, canDock: true).map(\.title) == ["Dynamic Orb · 2 chats", "History", "Settings", "", "Bring out of the island"]
     && M.orb(chats: 2, history: 0, docked: false, tucked: false, canDock: false).map(\.title) == ["Dynamic Orb · 2 chats", "History", "Settings", "", "Fold chats in"])
  ok("Q8: Tidy up comes in with zero gravity (with \"already tidy\" when nothing moved)", M.orb(chats: 2, history: 0, docked: false, tucked: false, canDock: true, tidy: false)[3] == .item("tidy", "Tidy up", .tidy, key: "already tidy")
     && M.orb(chats: 2, history: 0, docked: false, tucked: false, canDock: true, tidy: true)[3].key == nil && !M.orb(chats: 2, history: 0, docked: false, tucked: false, canDock: true).contains { $0.id == "tidy" })
  let chat = M.chat(title: "Fix sync bug", app: "CLI")
  ok("Q8: a chat's menu: its name, Open in CLI, Close task in red", chat.map(\.title) == ["Fix sync bug", "Open", "Close task"] && chat[1].key == "in CLI" && chat[2].danger && !chat[1].danger
     && M.chat(title: "x", app: nil)[1].key == nil)
  let hTotal: CGFloat = 165, top3: CGFloat = 91, wChat: CGFloat = 228   // 5+26+30+30+9+30+30+5; 5+26+60; 10+20+15+9+100+14+60
  let narrow = M.width(orb, textW: { _ in (10, 0) }), wide = M.width(orb, textW: { _ in (900, 0) }), withKey = M.width(chat, textW: { l in (100, l.key == nil ? 0 : 60) })
  ok("Q8: the prototype's sizes: 5 round, items 30, heading 26, line 9, 200 to 320 wide", M.height(orb) == hTotal && M.top(orb, 3) == top3 && narrow == 200 && wide == 320 && withKey == wChat)
  ok("Q8: which line is under the pointer", M.line(at: 2, in: orb) == nil && M.line(at: 5, in: orb) == 0 && M.line(at: 31, in: orb) == 1 && M.line(at: 61, in: orb) == 2 && M.line(at: 95, in: orb) == 3 && M.line(at: 500, in: orb) == nil)
  let area = CGRect(x: 0, y: 70, width: 1512, height: 875)   // the visible screen: no menu bar, a Dock below
  let size = CGSize(width: 220, height: 170)
  let a = M.place(at: CGPoint(x: 700, y: 600), size: size, area: area)
  ok("Q8: it opens just below and right of the click, growing out of its top left corner", a.frame == CGRect(x: 704, y: 426, width: 220, height: 170) && !a.fromRight && a.fromTop)
  let b = M.place(at: CGPoint(x: 1450, y: 150), size: size, area: area)
  ok("Q8: near the right and the bottom: to the left and above, growing out of its bottom right corner", b.frame == CGRect(x: 1226, y: 154, width: 220, height: 170) && b.fromRight && !b.fromTop)
  let c = M.place(at: CGPoint(x: -40, y: 2000), size: size, area: area)
  ok("Q8: always 8 points inside the visible screen", c.frame.minX == 8 && c.frame.maxY == area.maxY - 4 && area.insetBy(dx: 4, dy: 4).contains(c.frame))
  ok("Q8: the keyboard: the first item first, down and up round the ends, headings and lines skipped", M.step(orb, from: nil, by: 1) == 1 && M.step(orb, from: 1, by: 1) == 2 && M.step(orb, from: 2, by: 1) == 4
     && M.step(orb, from: 5, by: 1) == 1 && M.step(orb, from: 1, by: -1) == 5 && M.step(orb, from: nil, by: -1) == 5 && M.step([.head("x")], from: nil, by: 1) == nil)
  ok("Q8: the prototype's motion: fade 0.12 s, grow from 0.92 on (.3, 1.5, .5, 1) over 0.38 s, History's swap 0.32 s and 10 points", M.fadeIn == 0.12 && M.startScale == 0.92 && M.grow == 0.38
     && M.growCurve == (0.3, 1.5, 0.5, 1) && M.swap == 0.32 && M.swapSlide == 10 && M.fadeOut == 0.12)
  ok("Launch in CLI: a chat that can no longer open where it ran gets Launch in CLI, before Close task", M.chat(title: "Research pricing", app: "Orca", launch: true).map(\.title) == ["Research pricing", "Open", "Launch in CLI", "Close task"]
     && M.chat(title: "x", app: "Orca", launch: true)[2] == .item("launch", "Launch in CLI", .launch) && OrbWords.launching("Fix sync bug") == ("Launching ", "Fix sync bug", " in CLI"))
  ok("Q8: the words", OrbWords.historyBack == "Back" && OrbWords.menuTidy == "Tidy up" && OrbWords.menuTidyAlready == "already tidy")
}

// ---------- 13d. Zero gravity (the developer's addition, 1.88 orbfix): free moving chats, clusters, Tidy up ----------
do {
  let z = zones(mbp), bd = z.bounds, obs = z.obstacles()
  let orb = CGPoint(x: 700, y: 520)
  func run(_ f: inout OrbFree, from t0: Double, seconds: Double, orb o: CGPoint = orb) -> (t: Double, stuck: [(String, String)]) {
    var t = t0, stuck: [(String, String)] = []
    while t < t0 + seconds { t += 1.0 / 120; let r = f.step(dt: 1.0 / 120, now: t, orb: o, r: 28, bounds: bd, obstacles: obs); if let s = r.stuck { stuck.append(s) } }
    return (t, stuck)
  }
  var f = OrbFree()
  f.enter([("a", 160, 0, 160, 44), ("b", -170, 0, 150, 44), ("c", 0, 120, 140, 44)], now: 0)
  ok("ZG: picked up, the chats as they were become free, nothing moved yet", f.custom && f.active && f.bodies["a"]?.x == 160 && f.bodies["b"]?.x == -170 && f.bodies.count == 3)
  // the dragged chat goes where the pointer takes it, kept on screen
  f.startDrag("a", now: 0)
  f.moveDrag(to: CGPoint(x: 5000, y: 0), t: 0.01, orb: orb, bounds: bd)
  ok("ZG: dragged, it follows the pointer and stays on screen", f.drag == "a" && abs((orb.x + f.bodies["a"]!.x + 80) - bd.r) < 0.001)
  // brought next to b (overlapping but its middle not on b): b drifts away softly, damped
  f.moveDrag(to: CGPoint(x: -170 + 150 / 2 + 160 / 2 - 30, y: 0), t: 0.02, orb: orb, bounds: bd)
  let bx0 = f.bodies["b"]!.x
  var t = run(&f, from: 0.02, seconds: 0.3).t
  let bx1 = f.bodies["b"]!.x
  ok("ZG: while one is dragged the others drift away from it (a light push, damped)", bx1 < bx0 - 2 && abs(f.bodies["b"]!.vx) < OrbFree.maxSpeed && f.active)
  // let go with no throw: everything eases to a stop and freezes; nothing pulls a chat back
  f.endDrag(now: t)
  let r1 = run(&f, from: t, seconds: 4); t = r1.t
  let frozen = f.bodies
  ok("ZG: let go, everything eases to a stop and freezes (at most 3.5 s)", !f.active && f.bodies.values.allSatisfy { $0.vx == 0 && $0.vy == 0 })
  _ = run(&f, from: t, seconds: 1)
  ok("ZG: frozen means frozen: no step moves anything, nothing pulls it back to the circle", f.bodies == frozen && !f.step(dt: 0.01, now: t + 2, orb: orb, r: 28, bounds: bd, obstacles: obs).moving)
  ok("ZG: once settled no two chats overlap", { let ids = Array(f.bodies.keys); for i in ids { for j in ids where j > i { if f.rect(i, orb: orb)!.over(f.rect(j, orb: orb)!) > 1 { return false } } }; return true }())
  // a throw: it keeps a little of its momentum
  var g = OrbFree()
  g.enter([("a", 200, 0, 160, 44)], now: 0)
  g.startDrag("a", now: 0)
  for k in 1...6 { g.moveDrag(to: CGPoint(x: 200 + CGFloat(k) * 10, y: 0), t: Double(k) * 0.01, orb: orb, bounds: bd) }
  g.endDrag(now: 0.065)
  ok("ZG: let go while moving, it keeps a little of its momentum (0.55 of it)", abs(g.bodies["a"]!.vx - 50 / 0.05 * 0.55) < 0.5)
  // clusters: brought right onto another, they stick; the cluster moves as one; more can join; dragging one out pulls it free
  var h = OrbFree()
  h.enter([("a", 250, -150, 160, 44), ("b", -250, 150, 160, 44), ("c", 250, 150, 140, 44)], now: 0)
  h.startDrag("a", now: 0)
  h.moveDrag(to: CGPoint(x: 0, y: 0), t: 0.01, orb: orb, bounds: bd); var tt = run(&h, from: 0.01, seconds: 0.05).t   // clear of everything: armed
  h.moveDrag(to: CGPoint(x: -250, y: 150), t: tt, orb: orb, bounds: bd)
  var st = run(&h, from: tt, seconds: 0.05); tt = st.t
  ok("ZG: a chat brought right onto another sticks to it, as one cluster", st.stuck.first.map { $0 == ("a", "b") } == true && h.clusters.count == 1 && h.members(h.clusters[0]) == ["a", "b"])
  let m = h.clusters[0].list[0]
  ok("ZG: it touches on the side it came from, 5 points apart", abs(abs(m.ry) - (44 + 44) / 2 - 5) < 0.001 || abs(abs(m.rx) - (160 + 160) / 2 - 5) < 0.001)
  h.moveDrag(to: CGPoint(x: -300, y: 60), t: tt, orb: orb, bounds: bd)
  tt = run(&h, from: tt, seconds: 0.6).t
  ok("ZG: the cluster moves as one (the other rides on a stiff little spring)", abs(h.bodies["b"]!.x - (h.bodies["a"]!.x + m.rx)) < 1 && abs(h.bodies["b"]!.y - (h.bodies["a"]!.y + m.ry)) < 1)
  // c joins too
  h.moveDrag(to: CGPoint(x: 0, y: -60), t: tt, orb: orb, bounds: bd); tt = run(&h, from: tt, seconds: 0.05).t
  h.moveDrag(to: CGPoint(x: 250, y: 150), t: tt, orb: orb, bounds: bd)
  st = run(&h, from: tt, seconds: 0.05); tt = st.t
  ok("ZG: more can join", h.clusters.count == 1 && Set(h.members(h.clusters[0])) == ["a", "b", "c"])
  h.endDrag(now: tt); tt = run(&h, from: tt, seconds: 4).t
  // dragging one out pulls it free, and it does not stick straight back
  ok("ZG: dragging one out pulls it free", h.startDrag("b", now: tt) && h.cluster(of: "b") == nil && Set(h.members(h.clusters[0])) == ["a", "c"])
  st = run(&h, from: tt, seconds: 0.1); tt = st.t
  ok("ZG: pulled free it never sticks straight back (its middle must leave first)", st.stuck.isEmpty && h.cluster(of: "b") == nil)
  h.endDrag(now: tt)
  h.remove("a")
  ok("ZG: a closed chat leaves its cluster; a lone chat left is no cluster", h.bodies["a"] == nil && h.clusters.isEmpty)
  // The developer's brief: a soft, well damped pull towards each chat's own place round the orb, while something is dragged
  var s1 = OrbFree()
  s1.enter([("a", 260, -160, 160, 44), ("b", -220, 60, 160, 44)], now: 0)
  // b is moved away from its place by hand first (its home stays the layout's spot)
  s1.startDrag("b", now: 0); s1.moveDrag(to: CGPoint(x: -360, y: 200), t: 0.01, orb: orb, bounds: bd); _ = run(&s1, from: 0.01, seconds: 0.1); s1.endDrag(now: 0.2)
  var ts = run(&s1, from: 0.2, seconds: 4).t
  let away = hypot(s1.bodies["b"]!.x - s1.bodies["b"]!.hx, s1.bodies["b"]!.y - s1.bodies["b"]!.hy)
  ok("pull: let go, nothing pulls it: it freezes where it settled, away from its place", !s1.active && away > 150 && s1.bodies["b"]!.hx == -220)
  _ = run(&s1, from: ts, seconds: 2); ts += 2
  ok("pull: frozen means frozen (no pull with nothing dragged)", hypot(s1.bodies["b"]!.x - s1.bodies["b"]!.hx, s1.bodies["b"]!.y - s1.bodies["b"]!.hy) == away)
  // now another chat is dragged (far from b): b eases back towards its place, softly, and never swings past it
  s1.startDrag("a", now: ts); s1.moveDrag(to: CGPoint(x: 300, y: -200), t: ts + 0.01, orb: orb, bounds: bd)
  var dists: [CGFloat] = [], speeds: [CGFloat] = [], tt2 = ts + 0.01
  for _ in 0..<(120 * 12) { tt2 += 1.0 / 120; _ = s1.step(dt: 1.0 / 120, now: tt2, orb: orb, r: 28, bounds: bd, obstacles: obs); let b = s1.bodies["b"]!; dists.append(hypot(b.x - b.hx, b.y - b.hy)); speeds.append(hypot(b.vx, b.vy)) }
  ok("pull: while another chat is dragged it eases back to its place round the orb", dists.last! < 2 && dists[120] < away)
  ok("pull: soft (never faster than about 30 points a second) and well damped (it never swings past its place)", speeds.max()! <= OrbFree.homeMax / (OrbFree.dampDragging + OrbFree.homeDamp) + 0.5
     && zip(dists, dists.dropFirst()).allSatisfy { $1 <= $0 + 0.01 })
  // the drag and the push win: the dragged chat held right over b's place keeps b off it
  s1.moveDrag(to: CGPoint(x: s1.bodies["b"]!.hx, y: s1.bodies["b"]!.hy), t: tt2, orb: orb, bounds: bd)
  for _ in 0..<(120 * 6) { tt2 += 1.0 / 120; _ = s1.step(dt: 1.0 / 120, now: tt2, orb: orb, r: 28, bounds: bd, obstacles: obs) }
  let ra = s1.rect("a", orb: orb)!, rb = s1.rect("b", orb: orb)!
  ok("pull: it never fights the drag or the push: with the dragged chat on its place it stays clear of it", ra.over(rb) < 1 && abs(s1.bodies["a"]!.x - s1.bodies["b"]!.hx) < 0.001)
  s1.endDrag(now: tt2)
  let rs2 = run(&s1, from: tt2, seconds: 4)
  let frozenB = s1.bodies["b"]!
  _ = run(&s1, from: rs2.t, seconds: 2)
  ok("pull: let go again, everything freezes where it settles", !s1.active && s1.bodies["b"]! == frozenB)

  // the placement rules
  var p = OrbFree()
  let isl = z.top!
  p.enter([("x", isl.midX - orb.x, isl.midY - orb.y + 10, 160, 44), ("y", bd.r + 300 - orb.x, 0, 160, 44), ("o", 4, 2, 120, 44)], now: 0)
  _ = run(&p, from: 0, seconds: 4)
  ok("ZG: the placement rules hold: off the island and the notch, off the circle, on screen", !obs.contains { p.rect("x", orb: orb)!.over($0) > 0 } && p.rect("y", orb: orb)!.inside(bd)
     && p.rect("o", orb: orb)!.over(OrbRect(around: orb, radius: 28).inflate(8)) == 0 && p.bodies.keys.allSatisfy { p.rect($0, orb: orb)!.inside(bd) })
  // relative to the circle: moving the circle carries the arrangement
  let moved = CGPoint(x: orb.x - 220, y: orb.y + 90)
  ok("ZG: places are offsets from the circle, so moving the circle carries the whole arrangement", p.rect("y", orb: moved)!.l - p.rect("y", orb: orb)!.l == -220 && p.rect("y", orb: moved)!.t - p.rect("y", orb: orb)!.t == 90)
  p.wake(now: 10)
  ok("ZG: a moved circle wakes it, so anything now over a zone eases off and freezes again", p.active && !run(&p, from: 10, seconds: 4, orb: moved).stuck.contains { _ in true } && !p.active)
  p.exit()
  ok("ZG: Tidy up forgets everything placed by hand", !p.custom && !p.active && p.bodies.isEmpty && p.clusters.isEmpty)
  // never in the way: a step of eight chats is a few microseconds
  var big = OrbFree()
  var eight: [(id: String, x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat)] = []
  for i in 0..<8 { let gx = CGFloat(i % 4) * 30 - 45, gy = CGFloat(i / 4) * 30; eight.append((id: "k\(i)", x: gx, y: gy, w: 160, h: 44)) }
  big.enter(eight, now: 0)
  big.startDrag("k0", now: 0)
  let clock = Date()
  for k in 0..<1200 { _ = big.step(dt: 1.0 / 120, now: Double(k) / 120, orb: orb, r: 28, bounds: bd, obstacles: obs) }
  let ms = Date().timeIntervalSince(clock) * 1000
  ok("ZG: 10 s of eight chats drifting at 120 frames a second takes \(Int(ms)) ms in all (debug build): never in the way of the main thread", ms < 400)

  // in the engine: a chat picked up with no hold, the arrangement by hand, Tidy up
  let r = Rig(prefs: seen)
  r.set(4); r.settle()
  let c1 = r.e.pill("c1")!, start = CGPoint(x: c1.px, y: c1.py)
  let wasOff = (CGFloat(c1.ox.x), CGFloat(c1.oy.x))
  r.e.pillDown("c1", now: r.t); r.e.pillGrab("c1", at: start)
  r.e.pillMove("c1", to: CGPoint(x: start.x + 3, y: start.y), now: r.t)
  ok("ZG engine: 3 points is still a click (nothing picked up)", !r.e.draggingPill && !r.e.free.custom)
  for k in 1...20 { r.e.pillMove("c1", to: CGPoint(x: start.x - CGFloat(k) * 20, y: start.y - CGFloat(k) * 15), now: r.t); r.run(1.0 / 60) }   // to clear room
  ok("ZG engine: past 5 points it is picked up at once (no hold) and follows the pointer, its branch still attached", r.e.draggingPill && r.e.free.custom && abs(c1.px - (start.x - 400)) < 1.5 && abs(c1.py - (start.y - 300)) < 1.5
     && c1.curve != nil && hypot(c1.end.x - c1.px, c1.end.y - c1.py) < max(c1.w, c1.h))
  ok("ZG engine: the branch bends like a soft elastic while it moves", abs(c1.lx.x) > 1 || abs(c1.ly.x) > 1)
  ok("ZG engine: a stretched branch is drawn thinner", c1.thin <= 1 && c1.thin >= 0.5)
  r.run(0.1)   // held still a moment before letting go (no throw)
  r.e.pillUp("c1", inside: true, now: r.t); r.settle()
  ok("ZG engine: let go, it is not opened (a drag is not a click), and it stays about where it was put (no pull back)", r.opened.isEmpty && !r.e.draggingPill && hypot(c1.px - (start.x - 400), c1.py - (start.y - 300)) < 2
     && hypot(c1.px - r.e.x - CGFloat(wasOff.0), c1.py - r.e.y - CGFloat(wasOff.1)) > 150 && !r.e.free.active)
  ok("ZG engine: Tidy up shows in the circle's menu (no faint words now something was moved)", OrbMenus.orb(chats: 4, history: 0, docked: false, tucked: false, canDock: true, tidy: r.e.free.custom).contains { $0.id == "tidy" && $0.key == nil })
  // moving the circle carries the arrangement
  let rel = (c1.px - r.e.x, c1.py - r.e.y)
  r.e.dock(now: r.t); r.settle()
  ok("ZG engine: the arrangement is kept while the orb is tucked into the island", r.e.free.custom && r.e.free.bodies["c1"] != nil)
  r.e.tidyUp(now: r.t); r.settle()
  ok("ZG engine: Tidy up while tucked in forgets the arrangement (the layout's again)", !r.e.free.custom)
  let r2 = Rig(prefs: seen)
  r2.set(3); r2.settle()
  let d = r2.e.pill("c0")!, s0 = CGPoint(x: d.px, y: d.py), layoutSpot = (d.ox.t, d.oy.t)
  r2.e.pillDown("c0", now: r2.t); r2.e.pillGrab("c0", at: s0)
  for k in 1...10 { r2.e.pillMove("c0", to: CGPoint(x: s0.x + CGFloat(k) * 8, y: s0.y + CGFloat(k) * 12), now: r2.t); r2.run(1.0 / 60) }
  r2.e.pillUp("c0", inside: true, now: r2.t); r2.settle()
  let placed = (d.px - r2.e.x, d.py - r2.e.y)
  r2.sounds = []
  r2.e.tidyUp(now: r2.t)
  r2.run(0.1)
  ok("ZG engine: Tidy up animates everything back (the springs, with a whoosh), not a jump", !r2.e.free.custom && r2.sounds.contains("orb-whoosh-1") && abs(d.ox.x - layoutSpot.0) > 1)
  r2.settle()
  ok("ZG engine: and everything rests in the layout again", abs(d.ox.x - layoutSpot.0) < 0.5 && abs(d.oy.x - layoutSpot.1) < 0.5 && hypot(placed.0 - (d.px - r2.e.x), placed.1 - (d.py - r2.e.y)) > 20)
  // a plain click on a chat still opens it
  let r3 = Rig(prefs: seen)
  r3.set(2); r3.settle()
  let e0 = r3.e.pill("c0")!
  r3.e.pillDown("c0", now: r3.t); r3.e.pillGrab("c0", at: CGPoint(x: e0.px, y: e0.py)); r3.e.pillUp("c0", inside: true, now: r3.t)
  ok("ZG engine: a click with no movement still opens the chat", r3.opened == ["c0"] && !r3.e.free.custom)
  _ = rel
}

// ---------- 13e. Kept across a restart (the developer, 1.88 orbpersist): save, restore, prune, Tidy up, bad data ----------
do {
  let z = zones(mbp), bd = z.bounds, obs = z.obstacles()
  let orb = CGPoint(x: 700, y: 520)
  func run(_ f: inout OrbFree, from t0: Double, seconds: Double, orb o: CGPoint = orb, zz: OrbZones = z) -> Double {
    var t = t0
    while t < t0 + seconds { t += 1.0 / 120; _ = f.step(dt: 1.0 / 120, now: t, orb: o, r: 28, bounds: zz.bounds, obstacles: zz.obstacles()) }
    return t
  }
  // --- save (pure) ---
  var f = OrbFree()
  ok("keep: nothing placed by hand, nothing to keep", f.saved == nil)
  f.enter([("a", 250, -150, 160, 44), ("b", -250, 150, 160, 44), ("c", 250, 150, 140, 44)], now: 0)
  f.startDrag("a", now: 0)
  f.moveDrag(to: CGPoint(x: 0, y: -40), t: 0.01, orb: orb, bounds: bd); var t = run(&f, from: 0.01, seconds: 0.05)
  f.moveDrag(to: CGPoint(x: -250, y: 150), t: t, orb: orb, bounds: bd); t = run(&f, from: t, seconds: 0.05)
  f.endDrag(now: t); t = run(&f, from: t, seconds: 4)
  let sv = f.saved!
  ok("keep: every chat placed by hand is kept by its id as an offset from the circle (in the orb's order)", sv.places.map(\.id) == ["a", "b", "c"]
     && abs(sv.place("c")!.x - Double(f.bodies["c"]!.x)) <= 0.05 && abs(sv.place("c")!.y - Double(f.bodies["c"]!.y)) <= 0.05)
  ok("keep: a cluster is kept as its ids, the chat it moves by first, and a member where it rides", sv.clusters == [["a", "b"]]
     && abs(sv.place("b")!.x - Double(f.bodies["a"]!.x + f.clusters[0].list[0].rx)) <= 0.05)
  ok("keep: small and plain (no name, no folder, nothing a chat says): \(sv.encoded()!.count) bytes", sv.encoded()!.count < 300 && !String(data: sv.encoded()!, encoding: .utf8)!.contains("Chat"))
  ok("keep: it reads back exactly", OrbFreeSaved.decode(sv.encoded()) == sv)
  // --- restore (pure) ---
  let layoutNow: [(id: String, x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat)] = [("a", 160, 0, 160, 44), ("b", -170, 0, 160, 44), ("c", 0, 120, 140, 44), ("d", 0, -120, 150, 44)]
  var g = OrbFree()
  g.restore(layoutNow, from: sv, now: 10)
  ok("restore: the kept chats go back to their kept offsets from the circle", ["a", "b", "c"].allSatisfy { abs(Double(g.bodies[$0]!.x) - sv.place($0)!.x) < 0.001 && abs(Double(g.bodies[$0]!.y) - sv.place($0)!.y) < 0.001 })
  ok("restore: a chat with nothing kept stays where the layout put it", g.bodies["d"]!.x == 0 && g.bodies["d"]!.y == -120)
  ok("restore: each chat's own place round the orb (the soft pull's) is the layout's now", g.bodies["a"]!.hx == 160 && g.bodies["b"]!.hx == -170)
  ok("restore: the clusters come back, the same chat leading, the same shape", g.clusters.count == 1 && g.members(g.clusters[0]) == ["a", "b"]
     && abs(Double(g.clusters[0].list[0].rx) - (sv.place("b")!.x - sv.place("a")!.x)) < 0.001)
  ok("restore: it is an arrangement by hand again, and wakes to ease off any zone", g.custom && g.active && g.drag == nil)
  _ = run(&g, from: 10, seconds: 4)
  ok("restore: then it freezes, nothing pulled back to the layout", !g.active && abs(Double(g.bodies["c"]!.x) - sv.place("c")!.x) < 1)
  // a kept chat that comes back after the others: its place and its cluster
  var h = OrbFree()
  h.restore([("a", 160, 0, 160, 44), ("c", 0, 120, 140, 44)], from: sv, now: 0)
  ok("restore: a cluster with one chat here is no cluster yet", h.clusters.isEmpty && abs(Double(h.bodies["a"]!.x) - sv.place("a")!.x) < 0.001)
  h.add("b", x: -170, y: 0, w: 160, h: 44, kept: sv)
  ok("restore: a kept chat that comes back later goes to its kept place and back into its cluster", abs(Double(h.bodies["b"]!.x) - sv.place("b")!.x) < 0.001
     && h.clusters.count == 1 && h.members(h.clusters[0]) == ["a", "b"] && h.bodies["b"]!.hx == -170)
  h.add("e", x: 30, y: 200, w: 120, h: 44, kept: sv)
  ok("restore: a new chat (nothing kept) joins where the layout put it", h.bodies["e"]!.x == 30 && h.cluster(of: "e") == nil)
  // the placement rules: a kept place over the island, the notch or off a smaller screen is moved the shortest way out
  let isl = z.top!
  var bad = OrbFreeSaved(); bad.places = [.init(id: "x", x: Double(isl.midX - orb.x), y: Double(isl.midY - orb.y + 10)), .init(id: "y", x: 2600, y: 900), .init(id: "o", x: 3, y: 2)]
  var p = OrbFree()
  p.restore([("x", 160, 0, 160, 44), ("y", -170, 0, 160, 44), ("o", 0, 120, 120, 44)], from: bad, now: 0)
  _ = run(&p, from: 0, seconds: 4)
  ok("restore: the placement rules still hold (off the island and the notch, off the circle, on screen)", !obs.contains { p.rect("x", orb: orb)!.over($0) > 0 }
     && p.bodies.keys.allSatisfy { p.rect($0, orb: orb)!.inside(bd) } && p.rect("o", orb: orb)!.over(OrbRect(around: orb, radius: 28).inflate(8)) == 0)
  let zs = zones(small), os = CGPoint(x: 600, y: 400)
  var q = OrbFree()
  q.restore([("x", 160, 0, 160, 44), ("y", -170, 0, 160, 44)], from: bad, now: 0)
  _ = run(&q, from: 0, seconds: 4, orb: os, zz: zs)
  ok("restore: kept on a big screen, started on a small one: everything is on the screen it has now", q.bodies.keys.allSatisfy { q.rect($0, orb: os)!.inside(zs.bounds) })
  let canonical = sv.rekey(["a": "actual"])
  ok("a proven ID change preserves the saved offset and cluster", canonical.place("actual")?.x == sv.place("a")?.x
     && canonical.place("a") == nil && canonical.clusters == [["actual", "b"]])
  let deduped = sv.rekey(["a": "b"])
  ok("the canonical position wins over a duplicate legacy placement", deduped.place("b") == sv.place("b")
     && deduped.place("a") == nil && deduped.clusters.isEmpty)
  h.rekey("a", to: "actual", now: 0)
  ok("a visible hand-placed branch moves its identity and keeps its body in the same cluster",
     h.bodies["actual"]?.x == CGFloat(sv.place("a")!.x) && h.bodies["a"] == nil
     && h.clusters.first.map { h.members($0) } == ["actual", "b"])
  // --- prune and merge (pure) ---
  ok("prune: only the chats still here are kept; a cluster left with one chat goes", sv.keeping(["b", "c"])!.places.map(\.id) == ["b", "c"] && sv.keeping(["b", "c"])!.clusters.isEmpty
     && sv.keeping(["a", "b"])!.clusters == [["a", "b"]] && sv.keeping(["zz"]) == nil)
  var now1 = OrbFreeSaved(); now1.places = [.init(id: "a", x: 1, y: 2), .init(id: "c", x: 3, y: 4)]
  let m = OrbFreeSaved.merge(now1, waiting: sv)!
  ok("merge: the chats on screen as they are now, plus the kept ones still to come back with their cluster", m.places.map(\.id) == ["a", "c", "b"] && m.place("a")!.x == 1 && m.clusters == [["a", "b"]])
  var now2 = now1; now2.places.append(.init(id: "d", x: 0, y: 0)); now2.clusters = [["a", "d"]]
  ok("merge: a chat in a cluster on screen now is not pulled into a kept one", OrbFreeSaved.merge(now2, waiting: sv)!.clusters == [["a", "d"]])
  ok("merge: nothing on screen and nothing waiting is nothing kept", OrbFreeSaved.merge(nil, waiting: nil) == nil)
  // --- bad data: anything that does not read back cleanly is dropped whole, and the layout is used ---
  func j(_ text: String) -> OrbFreeSaved? { OrbFreeSaved.decode(text.data(using: .utf8)) }
  let good = #"{"v":1,"places":[{"id":"orca:1","x":10,"y":-20},{"id":"claude:2","x":-30,"y":40}],"clusters":[["orca:1","claude:2"]]}"#
  ok("bad data: a good value reads", j(good)?.places.count == 2 && j(good)?.clusters == [["orca:1", "claude:2"]])
  let wrong: [(String, String)] = [
    ("nothing", ""), ("not JSON", "garbage{"), ("an empty object", "{}"), ("an older shape (no version)", #"{"places":[{"id":"a","x":1,"y":2}],"clusters":[]}"#),
    ("an old list of places", #"[{"id":"a","x":1,"y":2}]"#), ("version 0", #"{"v":0,"places":[{"id":"a","x":1,"y":2}],"clusters":[]}"#),
    ("a newer version", #"{"v":2,"places":[{"id":"a","x":1,"y":2}],"clusters":[]}"#), ("a number as text", #"{"v":1,"places":[{"id":"a","x":"1","y":2}],"clusters":[]}"#),
    ("a huge number", #"{"v":1,"places":[{"id":"a","x":1e999,"y":2}],"clusters":[]}"#), ("far off any screen", #"{"v":1,"places":[{"id":"a","x":9000,"y":2}],"clusters":[]}"#),
    ("an empty id", #"{"v":1,"places":[{"id":"","x":1,"y":2}],"clusters":[]}"#), ("an id twice", #"{"v":1,"places":[{"id":"a","x":1,"y":2},{"id":"a","x":3,"y":4}],"clusters":[]}"#),
    ("no places", #"{"v":1,"places":[],"clusters":[]}"#), ("a cluster of one", #"{"v":1,"places":[{"id":"a","x":1,"y":2}],"clusters":[["a"]]}"#),
    ("a cluster with an unknown chat", #"{"v":1,"places":[{"id":"a","x":1,"y":2}],"clusters":[["a","b"]]}"#),
    ("a chat in two clusters", #"{"v":1,"places":[{"id":"a","x":1,"y":2},{"id":"b","x":1,"y":2},{"id":"c","x":1,"y":2}],"clusters":[["a","b"],["a","c"]]}"#),
    ("a field missing", #"{"v":1,"places":[{"id":"a","x":1}],"clusters":[]}"#), ("an overlong id", "{\"v\":1,\"places\":[{\"id\":\"\(String(repeating: "k", count: 301))\",\"x\":1,\"y\":2}],\"clusters\":[]}"),
    ("too many chats", "{\"v\":1,\"places\":[" + (0..<65).map { "{\"id\":\"c\($0)\",\"x\":1,\"y\":2}" }.joined(separator: ",") + "],\"clusters\":[]}"),
  ]
  for (what, text) in wrong { ok("bad data: \(what) falls back to the layout", j(text) == nil) }
  ok("bad data: no data at all is nothing kept", OrbFreeSaved.decode(nil) == nil)
  // --- UserDefaults (a throwaway suite, removed at the end; never Master's own domain) ---
  let suite = "master-orbpersist-test-\(UUID().uuidString)"
  let ud = UserDefaults(suiteName: suite)!
  ok("defaults: nothing kept on a fresh install", OrbFreeSaved.load(ud) == nil)
  OrbFreeSaved.save(sv, ud)
  ok("defaults: kept under orbit.free and read back the same", OrbFreeSaved.key == "orbit.free" && ud.data(forKey: "orbit.free") != nil && OrbFreeSaved.load(ud) == sv)
  OrbFreeSaved.save(nil, ud)
  ok("defaults: nothing placed by hand removes the key", ud.object(forKey: "orbit.free") == nil)
  ud.set("garbage".data(using: .utf8), forKey: "orbit.free")
  ok("defaults: a corrupt value reads as nothing and is removed", OrbFreeSaved.load(ud) == nil && ud.object(forKey: "orbit.free") == nil)
  ud.set("not data", forKey: "orbit.free")
  ok("defaults: a value of another kind reads as nothing and is removed", OrbFreeSaved.load(ud) == nil && ud.object(forKey: "orbit.free") == nil)
  ud.removePersistentDomain(forName: suite)

  // --- in the engine: save only on change, restore relative to the circle, prune, Tidy up, bad data ---
  final class Keep { var writes: [OrbFreeSaved?] = [] }
  func rig(_ k: Keep, _ sc: Screen = mbp, prefs: OrbitPrefs = seen) -> Rig { let r = Rig(sc, prefs: prefs); r.e.fx.keepFree = { k.writes.append($0) }; return r }
  let k1 = Keep(), r1 = rig(k1)
  r1.set(4); r1.settle()
  ok("engine: the layout alone keeps nothing (nothing written)", k1.writes.isEmpty)
  let c1 = r1.e.pill("c1")!, s1 = CGPoint(x: c1.px, y: c1.py)
  r1.e.pillDown("c1", now: r1.t); r1.e.pillGrab("c1", at: s1)
  for k in 1...20 { r1.e.pillMove("c1", to: CGPoint(x: s1.x - CGFloat(k) * 20, y: s1.y - CGFloat(k) * 15), now: r1.t); r1.run(1.0 / 60) }
  ok("engine: nothing is written while a chat is dragged", k1.writes.isEmpty)
  r1.run(0.1); r1.e.pillUp("c1", inside: true, now: r1.t); r1.settle()
  ok("engine: let go and frozen, the arrangement is written once", k1.writes.count == 1 && k1.writes[0]?.places.count == 4)
  let kept1 = k1.writes[0]!
  let off1 = (c1.px - r1.e.x, c1.py - r1.e.y)
  ok("engine: what is written is each chat's offset from the circle", abs(kept1.place("c1")!.x - Double(off1.0)) < 0.2 && abs(kept1.place("c1")!.y - Double(off1.1)) < 0.2)
  r1.run(2); r1.set(4); r1.settle()
  ok("engine: change only (a frame, the same chats again: nothing more written)", k1.writes.count == 1)
  // Master restarts: a new engine with what was kept
  let k2 = Keep(), r2 = rig(k2)
  r2.e.restoreFree(kept1)
  r2.set(4); r2.settle()
  let c1b = r2.e.pill("c1")!
  ok("restart: the arrangement comes back, relative to the circle", r2.e.free.custom && abs(c1b.px - r2.e.x - off1.0) < 1 && abs(c1b.py - r2.e.y - off1.1) < 1
     && ["c0", "c2", "c3"].allSatisfy { id in let pp = r2.e.pill(id)!; return abs(Double(pp.px - r2.e.x) - kept1.place(id)!.x) < 1 && abs(Double(pp.py - r2.e.y) - kept1.place(id)!.y) < 1 })
  ok("restart: each chat has its branch (drawn on as usual)", ["c0", "c1", "c2", "c3"].allSatisfy { r2.e.pill($0)!.curve != nil && r2.e.pill($0)!.visible })
  ok("restart: nothing changed, nothing written", k2.writes.isEmpty)
  ok("restart: Tidy up shows in the circle's menu for the kept arrangement", OrbMenus.orb(chats: 4, history: 0, docked: false, tucked: false, canDock: true, tidy: r2.e.free.custom || r2.e.kept != nil).contains { $0.id == "tidy" && $0.key == nil })
  // the circle elsewhere this time: the arrangement goes with it
  var elsewhere = seen; elsewhere.lastSpot = CGPoint(x: 0.35, y: 0.55)
  let k3 = Keep(), r3 = rig(k3, prefs: elsewhere)
  r3.e.restoreFree(kept1); r3.set(4); r3.settle()
  let c1c = r3.e.pill("c1")!
  ok("restart: the circle somewhere else carries the arrangement (same offsets, wherever the screen allows)", hypot(r3.e.x - r2.e.x, r3.e.y - r2.e.y) > 50
     && r3.e.open.allSatisfy { pp in clear(OrbRect(pp.px - pp.w / 2, pp.py - pp.h / 2, w: pp.w, h: pp.h), r3.e.zones) }
     && (abs(c1c.px - r3.e.x - off1.0) < 1 || !clear(OrbRect(r3.e.x + off1.0 - c1c.w / 2, r3.e.y + off1.1 - c1c.h / 2, w: c1c.w, h: c1c.h), r3.e.zones)))
  // clusters, a chat that comes back late, a chat that is gone
  var kc = kept1; kc.places.append(.init(id: "c4", x: -60, y: 210)); kc.places.append(.init(id: "gone", x: 300, y: 300)); kc.clusters = [["c0", "c4"]]
  let k4 = Keep(), r4 = rig(k4)
  r4.e.restoreFree(kc); r4.set(4); r4.settle()
  ok("restart: a kept chat not back yet keeps its entry (and its cluster) meanwhile", r4.e.kept?.place("c4") != nil && r4.e.kept?.place("gone") != nil && r4.e.free.clusters.isEmpty)
  r4.t += 5; r4.set(5); r4.settle()
  let c4 = r4.e.pill("c4")!
  let c0r = r4.e.pill("c0")!
  ok("restart: it comes back a little later: back in its cluster, the cluster's kept shape, on screen", abs(Double(c4.px - c0r.px) - (-60 - kc.place("c0")!.x)) < 2
     && abs(Double(c4.py - c0r.py) - (210 - kc.place("c0")!.y)) < 2 && clear(OrbRect(c4.px - c4.w / 2, c4.py - c4.h / 2, w: c4.w, h: c4.h), r4.e.zones)
     && r4.e.free.clusters.count == 1 && Set(r4.e.free.members(r4.e.free.clusters[0])) == ["c0", "c4"],
     "c4 at \(c4.px - r4.e.x),\(c4.py - r4.e.y) clusters \(r4.e.free.clusters.map { r4.e.free.members($0) }) orb \(r4.e.x),\(r4.e.y) c0 \(r4.e.free.bodies["c0"].map { ($0.x, $0.y) } as Any)")
  ok("restart: before the wait is over nothing kept is dropped", k4.writes.allSatisfy { $0?.place("gone") != nil })
  r4.t += OrbFreeSaved.comeBack; r4.set(5); r4.settle()
  ok("prune: a kept chat that never came back is gone: its entry is dropped and the rest written", r4.e.kept?.place("gone") == nil && k4.writes.last??.place("gone") == nil
     && k4.writes.last??.places.count == 5 && k4.writes.last??.clusters.count == 1)
  r4.set(4); r4.settle()
  ok("prune: a chat that closes leaves the kept arrangement (and its cluster)", k4.writes.last??.place("c4") == nil && k4.writes.last??.clusters.isEmpty == true && k4.writes.last??.places.count == 4)
  // Tidy up clears it
  r4.e.tidyUp(now: r4.t); r4.settle()
  ok("Tidy up: the arrangement is forgotten and the key removed (nil written)", !r4.e.free.custom && r4.e.kept == nil && k4.writes.last! == nil)
  let n4 = k4.writes.count
  r4.e.tidyUp(now: r4.t); r4.settle()
  ok("Tidy up: again, nothing more to write", k4.writes.count == n4)
  // Tidy up while it is tucked in, before the kept arrangement ever showed
  var dockedP = seen; dockedP.docked = true
  let k5 = Keep(), r5 = rig(k5, prefs: dockedP)
  r5.e.restoreFree(kept1); r5.set(4); r5.settle()
  ok("tucked in: the kept arrangement waits (nothing restored, nothing dropped)", r5.e.docked && !r5.e.free.custom && r5.e.kept == kept1 && k5.writes.isEmpty)
  r5.e.tidyUp(now: r5.t); r5.settle()
  ok("tucked in: Tidy up clears what was kept", r5.e.kept == nil && k5.writes.count == 1 && k5.writes[0] == nil)
  // bad data: the layout, exactly as with nothing kept
  let k6 = Keep(), r6 = rig(k6), r7 = rig(Keep())
  r6.e.restoreFree(OrbFreeSaved.decode("garbage".data(using: .utf8))); r6.set(4); r6.settle()
  r7.set(4); r7.settle()
  ok("bad data: a corrupt kept value is the layout, exactly as with nothing kept", !r6.e.free.custom && r6.e.open.indices.allSatisfy { i in near(r6.e.open[i].px, r7.e.open[i].px, 0.001) && near(r6.e.open[i].py, r7.e.open[i].py, 0.001) })
  // kept chats that are all gone
  var ghosts = OrbFreeSaved(); ghosts.places = [.init(id: "old1", x: 100, y: 0), .init(id: "old2", x: -100, y: 0)]
  let k8 = Keep(), r8 = rig(k8)
  r8.e.restoreFree(ghosts); r8.set(3); r8.settle()
  ok("prune: kept chats that are not here leave the layout alone", !r8.e.free.custom)
  r8.t += OrbFreeSaved.comeBack; r8.set(3); r8.settle()
  ok("prune: once the wait is over and none came back, the key is removed", r8.e.kept == nil && k8.writes.count == 1 && k8.writes[0] == nil)
  // the wiring, read from the source
  let orbitSrc = src("Orbit.swift"), freeSrc = src("OrbitFree.swift")
  ok("source: Master reads what was kept at start and writes it only through the engine's change only call; a test copy keeps nothing",
     orbitSrc.contains("e.restoreFree(test ? (OrbitTest.on ? OrbFreeSaved.load(OrbitTest.defaults) : nil) : OrbFreeSaved.load())")
     && orbitSrc.contains("if self.test { if OrbitTest.on { OrbFreeSaved.save(s, OrbitTest.defaults) }; return }   // never the real defaults in a test copy\n      OrbFreeSaved.save(s)\n")
     && src("OrbitSelfTest.swift").contains("static let suite = \"master-selftest-orbit\"") && src("OrbitSelfTest.swift").contains("UserDefaults(suiteName: suite)"))
  ok("source: local only (UserDefaults), no window, no file, no network, nothing synced", freeSrc.contains("static let key = \"orbit.free\"") && !freeSrc.contains("import AppKit") && !freeSrc.contains("FileManager")
     && !freeSrc.contains("URLSession") && !freeSrc.contains("vault") && orbitSrc.components(separatedBy: "OrbFreeSaved.save(").count == 3)
}

// ---------- 14. the panel's rules, read from the source (nothing is started to check them) ----------
do {
  let orbit = src("Orbit.swift"), hist = src("OrbitHistory.swift"), main = src("main.swift"), core = src("OrbitCore.swift"), eng = src("OrbitEngine.swift"), scene = src("OrbitScene.swift"), hview = src("OrbitHistoryView.swift")
  let menu = src("OrbitMenu.swift"), mview = src("OrbitMenuView.swift")
  let mine = [("Orbit.swift", orbit), ("OrbitHistory.swift", hist), ("OrbitCore.swift", core), ("OrbitEngine.swift", eng), ("OrbitScene.swift", scene), ("OrbitHistoryView.swift", hview),
              ("OrbitMenu.swift", menu), ("OrbitMenuView.swift", mview)]
  ok("the sources are there to read", mine.allSatisfy { !$0.1.isEmpty } && !main.isEmpty)
  ok("the rules and the motion are plain values: no AppKit, no window, no sound, no file, no network", [core, eng].allSatisfy { !$0.contains("import AppKit") && !$0.contains("NSWindow") && !$0.contains("AVFoundation") && !$0.contains("URLSession") && !$0.contains("FileManager") })
  ok("no orb file reaches the network, a file or another app's windows", mine.allSatisfy { !$0.1.contains("URLSession") && !$0.1.contains("URLRequest") && !$0.1.contains("FileManager") && !$0.1.contains("CGWindowListCopyWindowInfo") && !$0.1.contains("Process()") })
  ok("the panel: borderless, never activates Master, never key or main, the island's level, every desktop", orbit.contains("styleMask: [.borderless, .nonactivatingPanel]") && orbit.contains("override var canBecomeKey: Bool { false }")
     && orbit.contains("override var canBecomeMain: Bool { false }") && orbit.contains("NSWindow.Level.mainMenu.rawValue + 2") && orbit.contains("p.collectionBehavior = IslandPlace.spaces"))
  ok("hidden means ordered out and tucked to 1x1 (ScreenGuard, Mission Control): the orb, its note and History", orbit.components(separatedBy: "orderOut(nil)").count >= 3 && orbit.components(separatedBy: "width: 1, height: 1").count >= 4
     && hist.contains("p.orderOut(nil)") && hist.contains("width: 1, height: 1"))
  ok("the panel never covers the screen: it is sized from what is drawn (the engine's stage), not from the screen", orbit.contains("hold.next(e.stage()") && !orbit.contains("setFrame(screenFrame") && !orbit.contains("setFrame(s.frame"))
  ok("clicks outside the drawn shapes pass through: the panel ignores the mouse unless the pointer is on a shape", orbit.contains("p.ignoresMouseEvents = true") && orbit.contains("if p.ignoresMouseEvents == inside { p.ignoresMouseEvents = !inside }"))
  // every key or mouse monitor looks at 1Password and Signal first (contract O6)
  var monitors = 0, guarded = 0
  for text in [orbit, hist, menu] {
    var rest = Substring(text)
    while let r = rest.range(of: "MonitorForEvents(matching:") {
      monitors += 1
      let after = rest[r.upperBound...]
      if let brace = after.range(of: " in\n"), after[brace.upperBound...].drop(while: { $0 == " " }).hasPrefix("guard !Protected.front") { guarded += 1 }
      rest = after
    }
  }
  ok("every key and mouse monitor of the orb, of History and of the dark menus checks 1Password and Signal first (\(monitors) monitors)", monitors == 8 && guarded == monitors, "\(guarded) of \(monitors)")
  ok("only History and the dark menus take the keyboard, and never over 1Password or Signal", hist.contains("override var canBecomeKey: Bool { !Protected.front }") && orbit.components(separatedBy: "makeKey()").count == 1 && hist.contains("guard !Protected.front, !test")
     && menu.contains("override var canBecomeKey: Bool { !Protected.front }") && menu.contains("guard !Protected.front, !test || OrbitTest.on, let s = screen") && menu.contains("if !test { w.makeKey() }") && hist.contains("if !test { p.makeKey() }") && menu.contains("view.mayKey = { !Protected.front }") && mview.contains("guard mayKey() else { return }"))
  // Q8 (1.88 orbfix): the Mac's own menus are gone from the orb; the dark menus are borderless, never activate Master, closed to 1x1
  ok("Q8: no NSMenu in the orb any more; the dark menu panel never activates Master and is tucked to 1x1 when closed", !orbit.contains("NSMenu") && !orbit.contains("IslandMenuTarget")
     && menu.contains("styleMask: [.borderless, .nonactivatingPanel]") && menu.contains("override var canBecomeMain: Bool { false }") && menu.contains("w.orderOut(nil)") && menu.contains("width: 1, height: 1")
     && menu.contains("NSWindow.Level.mainMenu.rawValue + 2") && menu.contains("collectionBehavior = IslandPlace.spaces"))
  ok("Q8: 1Password or Signal in front: the menu closes at once (Orbit's fan out and its own)", orbit.contains("func protectedChanged() { OrbMenu.shared.protectedChanged(); OrbitLaunchCard.shared.protectedChanged(); contextChanged() }")
     && menu.contains("func protectedChanged() { if Protected.front { close(animated: false) } }"))
  ok("Q8: VoiceOver reads a menu of menu items, each pressable", mview.contains("setAccessibilityRole(.menu)") && mview.contains("e.setAccessibilityRole(.menuItem)") && mview.contains("override func accessibilityPerformPress() -> Bool"))
  ok("Q8: History's Back goes to the circle's menu where History was opened", orbit.contains("back: menuAt.map { m in { [weak self] in self?.showOrbMenu(at: m, swap: true) } }") && hist.contains("view.onBack = { [weak self] in self?.goBack() }")
     && hview.contains("setAccessibilityLabel(OrbWords.historyBack)") && hview.contains("field.nextKeyView = back"))
  ok("History drops everything it found when it closes, and stops the search", hist.contains("token?.cancel(); token = nil") && hist.contains("view.clear()") && hist.contains("func protectedChanged() { if Protected.front { close() } }"))
  ok("History writes nothing: no defaults, no file, no log of what was typed or found", !hist.contains("UserDefaults") && !hist.contains("write(") && !hist.contains("masterLog(\"Master orb: History \\(") && !hview.contains("UserDefaults"))
  ok("the display link is stopped the moment everything rests, and a waiting step wakes it", orbit.contains("if !moving {") && orbit.contains("ticker.stop()") && orbit.contains("if let at = e.nextTimer {"))
  ok("gone and deaf while it steps aside: the panel hidden, the monitors removed, History and the note closed, the blob off", orbit.contains("private var privacyBlocked: Bool { Protected.front || coverUp() || saverUp || locked }")
     && orbit.contains("private func isBlocked() -> Bool { OrbIslandHide.blocked(privacy: privacyBlocked, hiddenByUser: OrbitIsland.hiddenByUser()) }")
     && orbit.contains("hidePanel()\n      OrbMenu.shared.close(animated: false)\n      if OrbIslandHide.closesHistory(privacy: privacyBlocked) { OrbitHistory.shared.close() }   // stays open when only the island was hidden\n      OrbToast.shared.hide()\n      OrbitIsland.setDockedBlob(false, state: nil)") && orbit.contains("stopWatching()\n    hold.reset()"))
  ok("the screen saver and the lock screen hide it too", orbit.contains("com.apple.screensaver.didstart") && orbit.contains("com.apple.screenIsLocked"))
  ok("Low Power Mode and Reduce motion calm it, as the island does", orbit.contains("accessibilityDisplayShouldReduceMotion || ProcessInfo.processInfo.isLowPowerModeEnabled || LowPower.shared.asleep(\"backgrounds\")"))
  ok("scene, menu and toast sounds share the preference and use the silent recorder in a test copy",
     orbit.contains("BigIslandSound.play(s.name") && orbit.contains("guard !blocked, (engine?.prefs ?? prefs).sound else { return }")
     && orbit.contains("if test { if !blocked { OrbitTest.heard.append(s.name) }; return }")
     && orbit.contains("Orbit.shared.play(.opened)") && orbit.contains("self?.play(.click)"))
  ok("the island Orb effects check the 1.89 list and the sound preference, and the launch card closes silently",
     src("OrbitIsland.swift").contains("guard Core.plays(s), prefs.sound, !test, !Protected.front,")
     && src("OrbitIsland.swift").contains("p.sound = c.sound")
     && src("Orbit.swift").contains("guard s.plays else { return }")
     && src("OrbitLaunchCard.swift").contains("IslandCheckIn.shared.close(sound: false, then: then)"))
  ok("the choices are kept locally only, and a test copy keeps nothing", orbit.contains("if !test { p.save(keepStoredSwitch: true) }") && core.contains("static let key = \"orbit.prefs\"") && !orbit.contains("sendToMain"))
  // main.swift's wiring
  let startAt = main.range(of: "Orbit.shared.start()")?.lowerBound, protAt = main.range(of: "Protected.start()")?.lowerBound
  ok("main.swift starts it after Protected.start", startAt != nil && protAt != nil && protAt! < startAt!)
  ok("main.swift tells it when 1Password or Signal comes or goes, with History", main.contains("Orbit.shared.protectedChanged(); OrbitHistory.shared.protectedChanged()"))
  ok("main.swift hides it under Sleep, Lullaby and Sentry", main.contains("Orbit.shared.coverUp = { [weak self] in self?.sleepUp == true || DND.shared.lullSilences }")
     && main.components(separatedBy: "Orbit.shared.contextChanged() }").count == 3)
  // Master 1.90 follow-up: the island hidden on purpose takes its orb with it (section 8b)
  let island = src("Island.swift"), oisl = src("OrbitIsland.swift")
  ok("hide wiring: the island tells the orb from hiddenUntil itself, on the next main loop turn, only when it flips",
     island.contains("didSet { if (oldValue == nil) != (hiddenUntil == nil) { DispatchQueue.main.async { OrbitIsland.onHiddenChange?() } } }")
     && island.contains("var hiddenByUser: Bool { hiddenUntil != nil }")
     && oisl.contains("static func hiddenByUser() -> Bool { Island.shared.hiddenByUser }") && oisl.contains("static var onHiddenChange: (() -> Void)?"))
  ok("hide wiring: only the grab line and Disappear for a time or a meeting (and its restart and end) set hiddenUntil",
     island.components(separatedBy: "hiddenUntil = until").count == 2
     && island.components(separatedBy: "hiddenUntil = Date(timeIntervalSince1970:").count == 4
     && island.components(separatedBy: "if hiddenUntil == nil { hiddenUntil = Date() }").count == 2
     && island.components(separatedBy: "hiddenUntil = nil").count == 2)
  ok("hide wiring: Orbit listens, steps aside first, then checks the dock",
     orbit.contains("OrbitIsland.onHiddenChange = { [weak self] in self?.islandHiddenChanged() }")
     && orbit.contains("guard started else { return }\n    contextChanged()\n    islandCheck()"))
  ok("hide wiring: islandCheck asks OrbIslandHide with the island's own word, and the queued fallback checks it again",
     orbit.contains("OrbIslandHide.gone(dockPresent: OrbitIsland.dockRect() != nil, hiddenByUser: OrbitIsland.hiddenByUser())")
     && orbit.contains("switch OrbIslandHide.step(gone, docked: e.docked)")
     && orbit.contains("case .stayHidden, .none: releaseFeed(); return")
     && orbit.contains("OrbitIsland.dockRect() == nil, !OrbitIsland.hiddenByUser() else { return }"))
  ok("hide wiring: the step aside (panel, blob, sound, frames, watchdog) covers the hide, History stays for it",
     orbit.contains("private func isBlocked() -> Bool { OrbIslandHide.blocked(privacy: privacyBlocked, hiddenByUser: OrbitIsland.hiddenByUser()) }")
     && orbit.contains("if OrbIslandHide.closesHistory(privacy: privacyBlocked) { OrbitHistory.shared.close() }")
     && orbit.contains("blocked: blocked || isBlocked()") && orbit.contains("OrbitIsland.setDockedBlob(on && !self.blocked"))
  ok("no file of the orb has a long dash", (mine.map(\.1) + [(try? String(contentsOfFile: "\(here)/tests/orbit-core-test.swift", encoding: .utf8)) ?? "", (try? String(contentsOfFile: "\(here)/tests/orbit-frames.swift", encoding: .utf8)) ?? ""])
     .allSatisfy { !$0.unicodeScalars.contains { $0.value == 0x2014 || $0.value == 0x2013 } })
  ok("what the person reads comes from one list of words (OrbWords), which never says Orbit", !orbit.contains("title: \"Orbit") && !hist.contains("\"Orbit") && core.contains("OrbWords.menuHistory") && core.contains("OrbWords.menuClose")
     && orbit.contains("OrbMenus.orb(") && orbit.contains("OrbMenus.chat("))
}

print("\n\(n - bad) of \(n) passed")
exit(bad == 0 ? 0 : 1)
