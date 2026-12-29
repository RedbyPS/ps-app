import Foundation
import CoreGraphics
// Run: bash tests/orbit-island-test.sh. The Dynamic Orb's island side (Sources/OrbitIslandCore.swift): the prototype's springs,
// where the orb docks, the bubble inside the island, the orb going in, the ways out, the settings bloom, the colours, the
// layouts and the sounds. Pure values only.
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
typealias C = OrbitIslandCore
func near(_ a: Double, _ b: Double, _ e: Double = 0.001) -> Bool { abs(a - b) <= e }
func near(_ a: CGFloat, _ b: CGFloat, _ e: CGFloat = 0.01) -> Bool { abs(a - b) <= e }
func near(_ a: CGRect, _ b: CGRect, _ e: CGFloat = 0.01) -> Bool { near(a.minX, b.minX, e) && near(a.minY, b.minY, e) && near(a.width, b.width, e) && near(a.height, b.height, e) }
let frame = 1.0 / 60

// 1. the prototype's spring
do {
  var s = C.Spring(0, 125, 13.5)
  ok("a spring at its target rests and does not move", s.rest && { var t = s; t.step(1.0 / 240, 240); return t.x == 0 }())
  s.aim(1)
  var top = 0.0, steps = 0
  while !s.rest && steps < 2000 { s.step(1.0 / 240, 1); top = max(top, s.x); steps += 1 }
  ok("the settings bloom (125, 13.5) overshoots by about 9 percent and lands exactly on 1", top > 1.06 && top < C.morphOver && s.x == 1 && s.v == 0)
  ok("and settles in well under 2 seconds", Double(steps) / 240 > 0.5 && Double(steps) / 240 < 1.6)
  var b = C.Spring(1, 260, 30); b.aim(0); var low = 1.0, bs = 0
  while !b.rest && bs < 2000 { b.step(1.0 / 240, 1); low = min(low, b.x); bs += 1 }
  ok("back into the island (260, 30) is quicker and never shrinks past it by more than a hair", bs < steps && low > -0.01 && b.x == 0)
  var k = C.Spring(0, C.K.isqK, C.K.isqC); k.kick(C.K.dockSquash); var peak = 0.0
  for _ in 0..<480 { k.step(1.0 / 240, 1); peak = max(peak, abs(k.x)) }
  ok("the island's squash kick (2.4) is a small wobble that dies away", peak > 0.05 && peak < 0.14 && k.rest && k.x == 0)
  let (h, m) = C.slices(1.0 / 60), big = C.slices(3), tiny = C.slices(0)
  ok("a frame is cut into 240 Hz steps, a long stall is held to 50 ms", m == 4 && near(h * 4, 1.0 / 60, 1e-9) && near(big.h * Double(big.n), 0.05, 1e-9) && tiny.n == 1)
  var a1 = C.Spring(0, 200, 22), a2 = C.Spring(0, 200, 22); a1.aim(100); a2.aim(100)
  for _ in 0..<30 { let s1 = C.slices(1.0 / 60); a1.step(s1.h, s1.n) }
  for _ in 0..<60 { let s2 = C.slices(1.0 / 120); a2.step(s2.h, s2.n) }
  ok("the same motion at 60 and at 120 frames a second (frame rate does not change it)", near(a1.x, a2.x, 0.001))
}

// 2. where the orb docks
do {
  let isl = CGRect(x: 591, y: 44, width: 330, height: 34)
  ok("an island on screen is the dock, exactly its frame", C.dockRect(C.DockIn(shape: isl)) == isl)
  ok("no island on screen: nowhere to dock", C.dockRect(C.DockIn(shape: nil)) == nil)
  ok("over a full screen app: no docking", C.dockRect(C.DockIn(shape: isl, fullScreen: true)) == nil)
  ok("1Password or Signal in front: no docking", C.dockRect(C.DockIn(shape: isl, protectedFront: true)) == nil)
  ok("a card in the island's place (check-in, Sleep chooser, the orb's settings): no docking", C.dockRect(C.DockIn(shape: isl, cardOut: true)) == nil)
  ok("asleep, locked or held off by the start scene: no docking", C.dockRect(C.DockIn(shape: isl, covered: true)) == nil)
  ok("the island takes the orb from 85 percent near, and lets go under 50 (no flutter at the edge)",
     !C.receives(was: false, 0.84) && C.receives(was: false, 0.85) && C.receives(was: true, 0.6) && !C.receives(was: true, 0.49))
}

// 3. the embedded geometry and the route shared by the island's clicks and hover
do {
  let pill = CGRect(x: 591, y: 44, width: 330, height: 34)
  let p = C.bubble(in: pill, padding: 12)!
  ok("pill: the bubble sits inside the existing leading padding, centred on the row", pill.contains(p.rect) && near(p.rect.minX, pill.minX + 12) && near(p.centre.y, pill.midY) && p.d == 24)
  ok("the content starts after the circle and normal gap", near(pill.minX + 12 + p.leadingSpace, p.rect.maxX + 6) && p.leadingSpace == 30)
  let compact = CGRect(x: 6, y: 300, width: 270, height: 28)
  let c = C.bubble(in: compact, padding: 10)!
  ok("moved compact pill: stays inside the left edge, with a smaller ring", compact.contains(c.rect) && c.rect.minX == 16 && c.d == 21 && C.blobSize(bubble: c.d) == 13)
  let notchBody = CGRect(x: 606, y: 38, width: 300, height: 30)
  let q = C.bubble(in: notchBody, padding: 14)!
  ok("Drop notch: the bubble fits in the body below the menu bar", notchBody.contains(q.rect) && q.d == 22 && near(q.centre.y, 53))
  let openRow = CGRect(x: 556, y: 50, width: 400, height: 34)
  let o = C.bubble(in: openRow, padding: 16)!
  ok("open island: the dock stays at the leading edge of the content", openRow.contains(o.rect) && near(o.rect.minX, openRow.minX + 16))
  ok("a closed notch look without a body has no circle outside its island", C.bubble(in: .zero, padding: 12) == nil)
  ok("no orb: the island keeps the pointer over its original area", C.pointerTarget(p.centre, insideIsland: true, bubble: nil, protectedFront: false) == .island)
  ok("on the orb: only the orb gets the press and hover-opening is suppressed", C.pointerTarget(p.centre, insideIsland: true, bubble: p, protectedFront: false) == .orb)
  let rim = CGPoint(x: p.rect.maxX, y: p.centre.y)
  let next = CGPoint(x: p.rect.maxX + 0.1, y: p.centre.y)
  let corner = CGPoint(x: p.rect.minX + 0.25, y: p.rect.minY + 0.25)
  ok("the visible rim is interactive", C.pointerTarget(rim, insideIsland: true, bubble: p, protectedFront: false) == .orb)
  ok("just outside the circle and in the bounding square corners: normal island hover and click", [next, corner].allSatisfy { C.pointerTarget($0, insideIsland: true, bubble: p, protectedFront: false) == .island })
  ok("outside the island: the pointer still passes through", C.pointerTarget(p.centre, insideIsland: false, bubble: p, protectedFront: false) == .outside)
  ok("in front of 1Password or Signal: the orb never receives the pointer even if the island can show", C.pointerTarget(p.centre, insideIsland: true, bubble: p, protectedFront: true) == .island)
  let s1 = C.pull(8, 0), s2 = C.pull(0, 60), s3 = C.pull(900, 0)
  ok("pulled, it stretches after the pointer: half way at first, then less, never far", near(s1.x, 4) && s2.y > 8 && s2.y < 30 && near(s3.x, 46) && C.pull(0, 0).x == 0)
  ok("a press that moves past 16 points is a drag", C.dragStart == 16)
  let v = C.flingVelocity([(0.00, 0, 0), (0.03, 30, 0), (0.06, 60, -30)], now: 0.07)
  ok("let go while moving: the drag's momentum, points a second", near(v.dx, 1000, 0.5) && near(v.dy, -500, 0.5))
  ok("let go after stopping for 60 ms: no momentum", C.flingVelocity([(0.00, 0, 0), (0.03, 30, 0)], now: 0.2).dx == 0)
  let fast = C.flingVelocity([(0.00, 0, 0), (0.02, 400, 0)], now: 0.02)
  ok("never over 4200 points a second", near(fast.dx, 4200, 0.5))
}

// 4. the island's own motion
do {
  var fx = C.IslandFx()
  ok("at rest the island is drawn exactly as it is (scale 1, no ring, no lean)", fx.rest && fx.sx == 1 && fx.sy == 1 && fx.glow == 0 && fx.dx == 0)
  fx.hover(1, side: -1)
  var maxS = 0.0
  for _ in 0..<120 { fx.step(frame); maxS = max(maxS, fx.sx) }
  ok("the orb over it: it opens up to 1.08, shows its ring and leans the orb's way", fx.rest && near(fx.sx, C.K.hoverScale) && near(fx.sy, C.K.hoverScale) && near(fx.glow, 1) && fx.dx < -2 && maxS < 1.13)
  fx.hover(0.5)
  for _ in 0..<120 { fx.step(frame) }
  ok("half way near: half the opening", near(fx.sx, 1.04) && near(fx.glow, 0.5))
  fx.hover(0)
  for _ in 0..<120 { fx.step(frame) }
  ok("the orb goes away: back to exactly itself", fx.rest && fx.sx == 1 && fx.sy == 1 && fx.glow == 0 && fx.dx == 0)
  fx.absorbed()
  var wide = 1.0, flat = 1.0
  for _ in 0..<240 { fx.step(frame); wide = max(wide, fx.sx); flat = min(flat, fx.sy) }
  ok("the orb goes in: it squashes wider and flatter for a moment, then is itself again", wide > 1.06 && wide < 1.2 && flat < 0.97 && fx.rest && fx.sx == 1 && fx.sy == 1)
  fx.landed()
  ok("settings back in the island: it lands at 0.92", near(fx.sx, C.K.landFrom))
  for _ in 0..<240 { fx.step(frame) }
  ok("and springs back to exactly itself", fx.rest && fx.sx == 1)
  fx.hover(1); fx.step(frame); fx.stop()
  ok("stopped at once when the island leaves", fx.rest && fx.sx == 1 && fx.glow == 0)
}

// 5. the orb going into the island
do {
  let anchor = CGPoint(x: 570, y: 61), from = CGPoint(x: 760, y: 150)
  var a = C.Absorb(from: from, anchor: anchor, orbSize: 56, blobSize: 19)
  var fx = C.IslandFx(), bub = C.BubbleFx()
  ok("it starts as the orb where it was dropped, at its own size", a.orb == from && near(a.diameter, 56) && a.docked == 0 && a.orbShown && !a.arrived)
  let area = C.Absorb.area(from: from, anchor: anchor, orbSize: 56)
  var landedAt = -1.0, inside = true, shrinks = true, last = a.diameter, sawNeck = false, landings = 0, step = 0.0
  var t = 0.0
  while !a.over && t < 6 {
    let was = a.orb
    if a.step(frame, fx: &fx, bubble: &bub) { landedAt = t; landings += 1 }
    fx.step(frame); bub.step(frame)
    t += frame
    if a.orbShown {
      step = max(step, Double(hypot(a.orb.x - was.x, a.orb.y - was.y)))
      let r = CGFloat(a.diameter) * 0.84
      if !area.contains(CGRect(x: a.orb.x - r, y: a.orb.y - r, width: 2 * r, height: 2 * r)) { inside = false }
      if a.diameter > last + 6 { shrinks = false }
      last = a.diameter
      if a.neck != nil { sawNeck = true }
    }
    for p in a.particles where !area.contains(CGPoint(x: p.x, y: p.y)) { inside = false }
  }
  ok("it arrives once, within a second, and ends as the blob at the bubble's spot", landings == 1 && landedAt > 0.2 && landedAt < 1.1 && a.arrived && near(a.orb.x, anchor.x, 0.06) && near(a.orb.y, anchor.y, 0.06) && near(a.diameter, 19, 0.6))
  ok("it only ever shrinks, and never jumps (each frame a small step)", shrinks && step < 24)
  ok("a neck joins it to the bubble's spot as they meet (it melts in)", sawNeck)
  ok("everything it draws stays inside its area", inside)
  ok("on arrival the island squashes, the bubble is there, sparks fly and then nothing is left", a.over && bub.appear.x > 0.99 && a.particles.isEmpty)
  for _ in 0..<300 { fx.step(frame); bub.step(frame) }
  ok("and the island and the bubble come to rest as themselves", fx.rest && fx.sx == 1 && bub.rest && near(bub.scale, 1))
  var b = C.Absorb(from: from, anchor: anchor, orbSize: 56, blobSize: 19), fx2 = C.IslandFx(), bub2 = C.BubbleFx()
  for _ in 0..<6 { _ = b.step(frame, fx: &fx2, bubble: &bub2) }
  let moved = CGPoint(x: 540, y: 61)
  var ends = false
  for _ in 0..<200 { if b.step(frame, fx: &fx2, bubble: &bub2, anchor: moved) { ends = true } }
  ok("the island moves while it flies: it lands where the bubble is now", ends && near(b.orb.x, moved.x, 0.06))
  var c1 = C.Absorb(from: from, anchor: anchor, orbSize: 56), c2 = C.Absorb(from: from, anchor: anchor, orbSize: 56), f1 = C.IslandFx(), f2 = C.IslandFx(), b1 = C.BubbleFx(), b2 = C.BubbleFx()
  for _ in 0..<70 { _ = c1.step(frame, fx: &f1, bubble: &b1); _ = c2.step(frame, fx: &f2, bubble: &b2) }
  ok("the same run draws the same frames and the same sparks (the proofs are repeatable)", c1 == c2 && !c1.particles.isEmpty)
}

// 6. the ways out
do {
  var fx = C.IslandFx(), bub = C.BubbleFx(); bub.set(true)
  var l = C.Launch(.click), cues: [(Double, C.Launch.Cue)] = [], t = 0.0, small = 1.0, after = 1.0, wide = 1.0
  var scene = C.Scene(); scene.bubble.set(true); scene.startLaunch(.click)
  while t < 1.5 {
    for c in l.step(frame, fx: &fx, bubble: &bub) { cues.append((t, c)) }
    fx.step(frame); bub.step(frame)
    if !l.released { small = min(small, fx.sx) } else if !l.over { after = min(after, fx.sx) } else { wide = max(wide, fx.sy) }
    t += frame
  }
  ok("a click: the island squeezes at once and lets the orb go 160 ms later (the prototype's undock)", cues.map { $0.1 } == [.squeeze, .release] && cues[0].0 == 0 && near(cues[1].0, C.K.clickHold, 0.02))
  ok("it really draws in before it lets go, and the bubble is gone with the orb", small < 0.95 && small > 0.88 && bub.appear.x == 0 && bub.rest)
  ok("as the orb leaves it stays a little small for 170 ms, then springs back taller for a moment, and is itself again", after < 0.95 && l.over && wide > 1.03 && fx.rest && fx.sx == 1 && fx.sy == 1)
  var evs: [C.Scene.Event] = []
  for _ in 0..<120 { evs += scene.step(frame) }
  ok("stepped as one scene: the same squeeze and release, then rest", evs == [.squeeze, .released] && scene.rest && scene.launch == nil)
  fx = C.IslandFx(); bub = C.BubbleFx(); bub.set(true)
  var f = C.Launch(.first); cues = []; t = 0; var big = 1.0; small = 1
  while t < 2 { for c in f.step(frame, fx: &fx, bubble: &bub) { cues.append((t, c)) }; fx.step(frame); bub.step(frame); if !f.released { big = max(big, fx.sx); small = min(small, fx.sx) }; t += frame }
  ok("the first run: squeeze, swell 320 ms later, pop at 600 ms (the prototype's popOut)",
     cues.map { $0.1 } == [.squeeze, .swell, .release] && near(cues[1].0, C.K.swellAt, 0.02) && near(cues[2].0, C.K.popAt, 0.02))
  ok("it squeezes towards 0.9, then swells past 1.05, then rests as itself", small < 0.93 && small > 0.88 && big > 1.05 && big < 1.2 && fx.rest && fx.sx == 1 && f.over)
  fx = C.IslandFx(); bub = C.BubbleFx(); bub.set(true)
  var g = C.Launch(.drag)
  ok("dragged out: it lets go at once (the orb is under the pointer from then on)", g.step(frame, fx: &fx, bubble: &bub) == [.release] && bub.appear.x == 0)
  for _ in 0..<120 { _ = g.step(frame, fx: &fx, bubble: &bub); fx.step(frame) }
  ok("and the island springs back to itself", g.over && fx.rest && fx.sx == 1)
  fx = C.IslandFx(); bub = C.BubbleFx(); bub.set(true)
  fx.pulled(1, side: -1); bub.pull(-40, 10)
  for _ in 0..<60 { fx.step(frame) }
  ok("pulled (nobody has taken the drag yet): the island draws in towards the bubble", fx.sx < 0.92 && fx.dx < -2)
  fx.ease(); bub.back()
  for _ in 0..<240 { fx.step(frame); bub.step(frame) }
  ok("a pull let go without a taker: the bubble and the island spring back", fx.rest && fx.sx == 1 && bub.rest && bub.px.x == 0 && near(bub.scale, 1))
  var s = C.BubbleFx(); s.show(true); var over = 0.0
  for _ in 0..<240 { s.step(frame); over = max(over, s.scale) }
  ok("the bubble buds with a small bounce and rests at its size", over > 1.02 && over < 1.3 && s.rest && near(s.scale, 1) && s.alpha == 1)
  s.show(false)
  for _ in 0..<240 { s.step(frame) }
  ok("and goes without a bounce", s.rest && s.scale == 0 && s.alpha == 0)
}

// 7. the settings bloom
do {
  let screen = CGSize(width: 1512, height: 982)
  for (name, isl, top, bottom) in [("notch", CGRect(x: 606, y: 0, width: 300, height: 68), CGFloat(0), CGFloat(15)), ("pill", CGRect(x: 591, y: 44, width: 330, height: 34), CGFloat(17), CGFloat(17))] {
    let zone = C.zoneBottom(island: isl, screen: screen, menuBar: 38)
    let panel = C.panelRect(visible: CGRect(origin: .zero, size: screen), zoneBottom: zone, contentHeight: 524)
    let g = C.Morph(island: isl, panel: panel, fromTop: top, fromBottom: bottom)
    let f0 = C.morph(0, g), f1 = C.morph(1, g)
    ok("\(name): the panel fits its content, is centred, 580 wide, under the island and on screen", near(panel.midX, 756, 0.6) && panel.width == 580 && panel.minY >= isl.maxY + 14 && panel.maxY <= screen.height - 14 && panel.height == 524)
    ok("\(name): at 0 it is exactly the island (place, size, corners), all black, no panel, no dim", near(f0.rect, isl) && f0.top == top && f0.bottom == bottom && f0.skin == 1 && f0.content == 0 && f0.dim == 0 && f0.chrome == 0 && f0.sx == 1)
    ok("\(name): at 1 it is exactly the panel, round all over, its things in, the screen dimmed", near(f1.rect, panel) && near(f1.top, 22) && near(f1.bottom, 22) && f1.skin == 0 && f1.content == 1 && f1.rise == 0 && f1.dim == 1 && f1.chrome == 1)
    var grows = true, calm = true
    for i in 1...100 {
      let a = C.morph(Double(i - 1) / 100, g).rect, b = C.morph(Double(i) / 100, g).rect
      if b.width < a.width - 0.001 || b.height < a.height - 0.001 { grows = false }
      if abs(a.midX - b.midX) > 12 || abs(a.minY - b.minY) > 12 || abs(a.width - b.width) > 14 || abs(a.height - b.height) > 14 { calm = false }
    }
    ok("\(name): it only grows on the way out, in small steps (no jump)", grows && calm)
    ok("\(name): it widens ahead of its height (the prototype's 1.6 ease), and its things come in only near the end",
       C.morph(0.3, g).rect.width - isl.width > (panel.width - isl.width) * 0.4 && C.morph(0.6, g).content == 0 && C.morph(0.9, g).content > 0.5)
    let over = C.morph(1.09, g)
    ok("\(name): past 1 the whole panel swells a touch from the island's top centre, and under 0 it is the island", over.rect == f1.rect && over.sx > 1.015 && over.sx < 1.03 && over.sy > 1.005 && over.origin == CGPoint(x: isl.midX, y: isl.minY) && C.morph(-0.2, g) == f0)
    let area = C.morphArea(g)
    ok("\(name): every frame and its shadow stay inside the area", (0...112).allSatisfy {
      let f = C.morph(Double($0) / 100, g)
      let r = CGRect(x: f.origin.x + (f.rect.minX - f.origin.x) * f.sx, y: f.origin.y + (f.rect.minY - f.origin.y) * f.sy, width: f.rect.width * f.sx, height: f.rect.height * f.sy)
      return area.contains(r.insetBy(dx: -66, dy: -66)) })
    ok("\(name): corners never more than half the side", (0...112).allSatisfy { let f = C.morph(Double($0) / 100, g); return f.top <= f.rect.height / 2 + 0.001 && f.bottom <= f.rect.height / 2 + 0.001 })
  }
  let small = CGRect(x: 76, y: 28, width: 500, height: 492)
  let limited = C.panelRect(visible: small, zoneBottom: 78, contentHeight: 580)
  ok("a small screen: the panel shrinks to fit above the Dock and below the island", limited == CGRect(x: 88, y: 92, width: 476, height: 414))
  ok("a shorter tab uses its own exact height on the same screen", C.panelRect(visible: small, zoneBottom: 78, contentHeight: 360).height == 360)
  ok("an island moved away from the top: the panel opens under the menu bar", C.zoneBottom(island: CGRect(x: 100, y: 700, width: 330, height: 34), screen: screen, menuBar: 38) == 38
     && C.zoneBottom(island: nil, screen: screen, menuBar: 24) == 24 && C.zoneBottom(island: CGRect(x: 591, y: 44, width: 330, height: 34), screen: screen, menuBar: 38) == 78)
  var b = C.Bloom()
  ok("the bloom starts closed", b.phase == .closed && b.value == 0 && !b.moving)
  b.open(); var t = 0.0, top = 0.0
  while b.phase == .opening && t < 5 { _ = b.step(frame); top = max(top, b.value); t += frame }
  ok("it opens on the prototype's spring: a soft overshoot, open in about a second", b.phase == .open && b.value == 1 && top > 1.05 && top < C.morphOver && t > 0.5 && t < 1.6)
  b.close(); var landed = 0; var t2 = 0.0, low = 1.0
  while b.phase != .closed && t2 < 5 { if b.step(frame) { landed += 1 }; low = min(low, b.value); t2 += frame }
  ok("it closes quicker, lands in the island once, and never dips under it", landed == 1 && b.value == 0 && t2 < t && low > -0.01)
  b.open(); for _ in 0..<12 { _ = b.step(frame) }
  let mid = b.value; b.close(); _ = b.step(frame)
  ok("closed while still opening: it turns round from where it is (no jump)", mid > 0.1 && mid < 1 && abs(b.value - mid) < 0.08)
  var j = C.Bloom(); j.jump(open: true)
  ok("with no motion it is there at once", j.phase == .open && j.value == 1 && !j.moving)
}

// 7b. The developer's Q7 (1.88 orbfix): a click outside the settings panel only closes it
do {
  ok("Q7: the dim takes a click outside the panel (closes it, never passed through)", OrbitIslandCore.K.swallowOutside)
}

// 8. colours and what the panel edits
do {
  ok("worst state first: needs you, then working, then done", C.worst([.done, .working, .need]) == .need && C.worst([.done, .working]) == .working && C.worst([.done]) == .done && C.worst([]) == nil
     && C.worst(working: 0, done: 3, need: 0) == .done && C.worst(working: 2, done: 3, need: 1) == .need && C.worst(working: 0, done: 0, need: 0) == nil)
  ok("colours read in either case, and only real ones", C.rgb("#ff9f1a") == C.rgb("#FF9F1A") && C.rgb("ff9f1a") == nil && C.rgb("#ff9f1") == nil && C.rgb("#gg0000") == nil && C.tidy("#34d27b") == "#34D27B")
  let h = C.hexToHsl("#ff9f1a")!
  ok("hue and brightness of the prototype's orange", near(h.h, 34.85, 0.05) && near(h.s, 100, 0.01) && near(h.l, 55.1, 0.05))
  ok("the prototype's custom colour (hue, 90, brightness)", C.hslToHex(0, 90, 50) == "#F20D0D" && C.hslToHex(120, 90, 50) == "#0DF20D" && C.hslToHex(210, 90, 60) == "#3D99F5" && C.hslToHex(0, 0, 100) == "#FFFFFF")
  ok("there and back keeps a colour", C.presets(.working).allSatisfy { let c = C.hexToHsl($0)!; return C.hslToHex(c.h, c.s, c.l) == $0 })
  ok("the defaults keep the prototype's appearance and play the dock sounds", C.def.size == 56 && C.def.branch == 120 && C.def.working == "#FF9F1A" && C.def.done == "#34D27B" && C.def.need == "#FF4D5E" && C.def.enabled && C.def.sound && C.def.layout == .branches)
  ok("six presets for each state, the first is its default", C.State.allCases.allSatisfy { C.presets($0).count == 6 && C.presets($0)[0] == C.def.hex($0) && C.isPreset(C.def.hex($0).lowercased(), $0) } && !C.isPreset("#123456", .done))
  ok("the labels", C.label(.working) == "Working" && C.label(.done) == "Done" && C.label(.need) == "Needs you")
  var p = C.Prefs(); p.set(.need, "#ff2e3e"); p.set(.done, "nonsense"); p.size = 300; p.branch = -.infinity; p.working = "zzz"
  let c = p.checked()
  ok("what comes in is tidied: colours upper case or the default, sizes inside their sliders", c.need == "#FF2E3E" && c.done == C.def.done && c.working == C.def.working && c.size == 88 && c.branch == 120)
  var r = C.Prefs(); r.enabled = false; r.sound = true; r.layout = .ring; r.size = 80; r.working = "#000000"
  ok("Reset to defaults restores colours, sizes and layout and keeps both switches", r.reset().size == 56 && r.reset().working == C.def.working && !r.reset().enabled && r.reset().sound && r.reset().layout == .branches)
  ok("the sliders: whole numbers, ends held", C.sliderValue(0, C.sizeRange) == 40 && C.sliderValue(1, C.sizeRange) == 88 && C.sliderValue(0.5, C.branchRange) == 145 && C.sliderValue(7, C.sizeRange) == 88
     && near(C.sliderFraction(56, C.sizeRange), 1.0 / 3, 0.001) && C.px(56.4) == "56 px")
  let cs = C.customStart("#34d27b")
  ok("Custom starts at the colour's own hue, its brightness inside the slider", near(cs.hue, 147) && cs.lit >= 30 && cs.lit <= 78 && C.customStart("#000000").lit == 30)
}

// 9. the layouts
do {
  ok("six layouts in the Layout tab's order, Branches first", C.Layout.allCases == [.branches, .straight, .grid, .stack, .ring, .dots])
  ok("their names and lines, word for word the prototype's", C.Layout.allCases.map(C.name) == ["Branches", "Straight branches", "Grid", "Stack", "Ring", "Dots"]
     && C.Layout.allCases.map(C.line) == ["Curved branches out to each chat", "Even straight lines, all one length", "A tidy card with a cell per chat", "A slim list hanging from the orb",
                                           "Chats spaced evenly around the orb", "Minimal dots in orbit, names on hover"])
  for box in [CGSize(width: 120, height: 72), CGSize(width: 150, height: 90), CGSize(width: 160, height: 74)] {
    let inBox = CGRect(origin: .zero, size: box).insetBy(dx: -0.5, dy: -0.5)
    ok("every mini preview fits its box (\(Int(box.width)) by \(Int(box.height))): the circle, its chats and its lines", C.Layout.allCases.allSatisfy { l in
      (0..<8).allSatisfy { t in
        let m = C.mini(l, in: box, turn: Double(t) * 0.8)
        let orb = CGRect(x: m.orb.x - m.orbR, y: m.orb.y - m.orbR, width: 2 * m.orbR, height: 2 * m.orbR)
        return m.chats.count == m.states.count && m.chats.count >= 3 && inBox.contains(orb) && m.chats.allSatisfy { inBox.contains($0) } && m.lines.allSatisfy { inBox.contains($0.to) && inBox.contains($0.from) } } })
  }
  let box = C.miniBox
  ok("no chat of a preview sits on another or on the circle", C.Layout.allCases.allSatisfy { l in
    let m = C.mini(l, in: box), c = m.chats
    let orb = CGRect(x: m.orb.x - m.orbR, y: m.orb.y - m.orbR, width: 2 * m.orbR, height: 2 * m.orbR)
    return c.indices.allSatisfy { i in !c[i].intersects(orb) && c.indices.allSatisfy { j in i == j || !c[i].intersects(c[j]) } } })
  let st = C.mini(.straight, in: box), br = C.mini(.branches, in: box)
  ok("Branches curve, Straight branches are straight (the prototype's drawings)", br.lines.count == 3 && br.lines.allSatisfy { $0.c1 != $0.from } && st.lines.count == 3 && st.lines.allSatisfy { $0.c1 == $0.from && $0.c2 == $0.to }
     && br.orb == CGPoint(x: 96, y: 36) && br.chats[0] == CGRect(x: 12, y: 11, width: 44, height: 10))
  ok("Grid has its card and four cells, Stack four capsules, Ring and Dots five that turn", C.mini(.grid, in: box).card == CGRect(x: 12, y: 8, width: 86, height: 50) && C.mini(.grid, in: box).chats.count == 4
     && C.mini(.stack, in: box).chats.count == 4 && C.mini(.ring, in: box).chats.count == 5 && C.mini(.dots, in: box).chats.count == 5
     && C.mini(.dots, in: box, turn: 1).chats[0] != C.mini(.dots, in: box).chats[0] && C.mini(.ring, in: box, turn: 1).chats[0] != C.mini(.ring, in: box).chats[0])
}

// 9b. the chats in the expanded island (O14)
do {
  ok("the row's words, word for word the prototype's", C.running(0) == "No chats running" && C.running(1) == "1 chat running" && C.running(4) == "4 chats running")
  ok("a chat's state and where it runs, as the list says them", C.meta(.working) == "Working" && C.meta(.done) == "Done, your turn" && C.meta(.need) == "Needs an answer"
     && C.sourceName("claude") == "Claude Code" && C.sourceName("codex") == "Codex" && C.sourceName("orca") == "Orca" && C.sourceName("terminal") == "CLI")
  ok("the list's heading and its empty line", C.listTitle == "Chats Master thinks you are working on" && C.listEmpty == "No chats running right now.")
  let chats = [C.Chat(id: "a", title: "Landing page redesign", source: "claude", state: .working), C.Chat(id: "b", title: "Fix sync bug", source: "codex", state: .need),
               C.Chat(id: "c", title: "Research pricing", source: "orca", state: .done), C.Chat(id: "d", title: "Write proposal", source: "claude", state: .working)]
  let n = C.counts(chats)
  ok("the counts: orange working, green done, red needs you", n.working == 2 && n.done == 1 && n.need == 1)
  ok("the open island grows by the row only while the orb is on and a chat runs", C.rowExtra(on: true, chats: 2) == 40 && C.rowExtra(on: false, chats: 2) == 0 && C.rowExtra(on: true, chats: 0) == 0)
  ok("the list never outgrows the island's window: four chats show, more scroll", C.listHeight(chats: 1) == 120 && C.listHeight(chats: 4) == 228 && C.listHeight(chats: 9) == 228 && C.listHeight(chats: 0) == 120
     && C.listHeight(chats: 9) + 38 <= 270)
}

// 10. the sounds (the prototype's tones)
do {
  ok("every sound has its tones, all short and soft", C.Sound.allCases.allSatisfy { let t = C.tones($0); return !t.isEmpty && t.allSatisfy { $0.dur > 0 && $0.dur <= 0.5 && $0.peak > 0 && $0.peak <= 0.11 && $0.at >= 0 && $0.at < 0.2 } })
  ok("in: a falling note and a small high one", C.tones(.absorb) == [C.Tone(f: 560, to: 250, dur: 0.18, peak: 0.045, wave: 0, at: 0), C.Tone(f: 1100, to: 1500, dur: 0.08, peak: 0.018, wave: 0, at: 0.07)])
  ok("squeeze falls, swell rises, the pop is two rising notes", C.tones(.squeeze)[0].to! < C.tones(.squeeze)[0].f && C.tones(.swell)[0].to! > C.tones(.swell)[0].f && C.tones(.pop).count == 2 && C.tones(.pop)[0].f == 520)
  ok("settings open rises with a soft hiss, close falls", C.tones(.open)[0].f == 300 && C.tones(.open)[0].to == 620 && C.tones(.open)[1].wave == 3 && C.tones(.close) == [C.Tone(f: 620, to: 300, dur: 0.24, peak: 0.04, wave: 0, at: 0)])
  ok("1.89: the island plays only the orb leaving it (its pop); settings, list, clicks and the squeeze are silent", C.Sound.allCases.filter(C.plays) == [.pop] && C.Prefs().sound)
}

print("\(n - bad)/\(n) passed")
exit(bad == 0 ? 0 : 1)
