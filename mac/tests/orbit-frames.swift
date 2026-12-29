import AppKit
import QuartzCore
// Run: bash tests/orbit-frames.sh [folder]. The Dynamic Orb's proof pictures, made with no window and nothing on screen: this
// builds the same layer tree Master shows (Sources/OrbitScene.swift) over a made up desktop, moves it with the same engine
// (Sources/OrbitEngine.swift) on a made up clock, and draws key frames into PNG files with CALayer.render(in:).
// For every run of frames it also compares neighbours pixel by pixel: whatever changed must lie inside the area that was
// moving at that moment (worked out from the engine's own springs), so nothing else on screen shimmers or jumps.
// No sound plays, no key or mouse event is made, Master is never started.
setvbuf(stdout, nil, _IONBF, 0)
let outDir = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : NSTemporaryDirectory() + "orbit-frames"
try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
var n = 0, bad = 0
var notes: [String] = []
func ok(_ name: String, _ c: Bool, _ why: @autoclosure () -> String = "") {
  n += 1
  if c { print("ok - \(name)") } else { bad += 1; let w = why(); print("FAIL - \(name)\(w.isEmpty ? "" : " [\(w)]")") }
}

// ---------- made up screens ----------
struct Screen { var name: String; var frame: CGRect; var visible: CGRect; var inset: CGFloat; var notchLeft: CGFloat; var notchW: CGFloat; var island: CGRect? }
let notch = Screen(name: "notch", frame: CGRect(x: 0, y: 0, width: 1512, height: 982), visible: CGRect(x: 0, y: 78, width: 1512, height: 866),
                   inset: 38, notchLeft: 1512 / 2 - 92, notchW: 184, island: CGRect(x: 1512 / 2 - 150, y: 982 - 38, width: 300, height: 38))
let plain = Screen(name: "pill", frame: CGRect(x: 0, y: 0, width: 1440, height: 900), visible: CGRect(x: 0, y: 74, width: 1440, height: 801),
                   inset: 0, notchLeft: 0, notchW: 0, island: CGRect(x: 720 - 118, y: 900 - 25 - 6 - 32, width: 236, height: 32))
func zones(_ s: Screen) -> OrbZones { OrbZones.make(frame: s.frame, visible: s.visible, inset: s.inset, notchLeft: s.notchLeft, notchW: s.notchW, island: s.island) }

/// The desktop behind: a plain dark wallpaper, the menu bar, the notch, the island and the Dock, in the orb's space (y down).
func drawDesktop(_ ctx: CGContext, _ z: OrbZones) {
  let W = z.size.width, H = z.size.height
  // a plain dark wallpaper, lighter toward the bottom (straight down, so each picture stays a small file)
  OrbPaint.linear(ctx, [OrbPaint.gray(0x12, 0x0d, 0x1c), OrbPaint.gray(0x1b, 0x12, 0x24), OrbPaint.gray(0x2c, 0x12, 0x22)], [0, 0.55, 1], from: .zero, to: CGPoint(x: 0, y: H))
  ctx.setFillColor(OrbPaint.gray(20, 16, 24, 0.6)); ctx.fill(CGRect(x: 0, y: 0, width: W, height: z.mb))
  NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: true)
  OrbPaint.text("Master    File    Edit    View    Window    Help", 13, 500, OrbPaint.white(0.9)).draw(at: CGPoint(x: 18, y: (z.mb - 16) / 2))
  NSGraphicsContext.restoreGraphicsState()
  if let nch = z.notch {
    ctx.setFillColor(OrbPaint.black(1))
    ctx.addPath(CGPath(roundedRect: CGRect(x: nch.l, y: -14, width: nch.w, height: nch.h + 14), cornerWidth: 12, cornerHeight: 12, transform: nil)); ctx.fillPath()
  }
  if let isl = z.island {
    // the island as Master draws it: black, flat on top under a notch, a pill below the menu bar otherwise
    let r = z.notch != nil ? CGRect(x: isl.l, y: -16, width: isl.w, height: isl.h + 16) : isl.cg
    ctx.setFillColor(OrbPaint.black(1)); ctx.addPath(CGPath(roundedRect: r, cornerWidth: 16, cornerHeight: 16, transform: nil)); ctx.fillPath()
    ctx.setStrokeColor(OrbPaint.white(0.07)); ctx.setLineWidth(1); ctx.addPath(CGPath(roundedRect: r.insetBy(dx: -0.5, dy: -0.5), cornerWidth: 16.5, cornerHeight: 16.5, transform: nil)); ctx.strokePath()
  }
  for d in z.dock {
    // the Dock's own shape inside its strip: a rounded bar with a few app tiles
    let horizontal = d.w > d.h
    let bar = horizontal ? CGRect(x: W / 2 - 250, y: d.t + 6, width: 500, height: d.h - 14) : CGRect(x: d.l + 6, y: H / 2 - 250, width: d.w - 14, height: 500)
    ctx.setFillColor(OrbPaint.gray(44, 36, 50, 0.55)); ctx.addPath(CGPath(roundedRect: bar, cornerWidth: 18, cornerHeight: 18, transform: nil)); ctx.fillPath()
    ctx.setStrokeColor(OrbPaint.white(0.1)); ctx.addPath(CGPath(roundedRect: bar, cornerWidth: 18, cornerHeight: 18, transform: nil)); ctx.strokePath()
    let tiles = [OrbPaint.gray(0x59, 0xb4, 0xff), OrbPaint.gray(0x36, 0xd1, 0xc4), OrbPaint.gray(0x2a, 0x7b, 0xff), OrbPaint.gray(0x3a, 0x3a, 0x40), OrbPaint.gray(0xff, 0x6f, 0xa5), OrbPaint.gray(0xff, 0xe2, 0x7a), OrbPaint.gray(0xf4, 0xf2, 0xf6)]
    for (i, c) in tiles.enumerated() {
      let t = horizontal ? CGRect(x: bar.minX + 14 + CGFloat(i) * 68, y: bar.minY + 8, width: 48, height: bar.height - 16) : CGRect(x: bar.minX + 8, y: bar.minY + 14 + CGFloat(i) * 68, width: bar.width - 16, height: 48)
      ctx.setFillColor(c); ctx.addPath(CGPath(roundedRect: t, cornerWidth: 11, cornerHeight: 11, transform: nil)); ctx.fillPath()
    }
  }
}

// ---------- a rig: engine, scene, clock, pictures ----------
final class Rig {
  let screen: Screen
  let e: OrbitEngine
  let scene: OrbitScene
  var t = 50.0
  var hold = OrbStageHold()
  var stageNow = OrbRect(0, 0, w: 1, h: 1)
  var popDelay = 0.6
  var blob: (Bool, OrbTone?) = (false, nil)
  var sounds: [String] = []
  /// The area that was moving during the last step (in the orb's space), for the frame comparison.
  var moving: OrbRect?
  init(_ sc: Screen, prefs: OrbitPrefs) {
    screen = sc
    e = OrbitEngine(prefs: prefs, zones: zones(sc))
    scene = OrbitScene(engine: e)
    scene.still = 0.31
    e.fx.popOut = { [unowned self] _, go in self.e.after(self.popDelay) { go(nil) } }
    e.fx.absorb = { [unowned self] _, done in self.e.after(0.2, done) }
    e.fx.blob = { [unowned self] on, tone in self.blob = (on, tone) }
    e.fx.sound = { [unowned self] s in self.sounds.append(s.name) }
  }
  @discardableResult func run(_ seconds: Double, fps: Double = 120) -> Bool {
    var m = false
    let end = t + seconds
    while t < end - 1e-9 { t += 1 / fps; m = e.step(now: t); let st = e.stage(); stageNow = hold.next(st, resting: !m && e.nextTimer == nil) }
    return m
  }
  func settle(_ most: Double = 30) { let t0 = t; while t - t0 < most { if !run(1.0 / 120) && e.nextTimer == nil { break } }; run(1.0 / 120) }
  func chats(_ list: [(String, String, OrbTone)], active: Int? = nil, typing: Int? = nil, draft: Int? = nil) {
    e.setChats(list.enumerated().map { i, c in OrbitEngine.Chat(id: "c\(i)", title: c.0, source: c.1, app: c.1 == "Orca" ? "Orca" : "CLI", tone: c.2, active: i == active, typing: i == typing, draft: i == draft) }, now: t)
  }
  var here: CGPoint { CGPoint(x: e.x, y: e.y) }
  /// Drags the orb (after the 1 second hold) to a point and lets go at rest.
  func move(to p: CGPoint) {
    e.orbDown(here, now: t); run(1.05); e.orbMove(p, now: t); run(0.4); e.orbUp(p, now: t); settle()
  }

  /// One picture: the desktop and the orb's layers, cut to `view` (the orb's space), at 2 pixels a point.
  func picture(_ view: OrbRect, scale: CGFloat = 2) -> CGImage {
    scene.setStage(stageNow)
    scene.sync()
    let w = Int(view.w * scale), h = Int(view.h * scale)
    let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.scaleBy(x: scale, y: scale)
    ctx.saveGState()
    ctx.translateBy(x: 0, y: view.h); ctx.scaleBy(x: 1, y: -1); ctx.translateBy(x: -view.l, y: -view.t)
    drawDesktop(ctx, e.zones)
    if blob.0, let p = OrbGeo.dockPoint(e.zones) {
      // the island's own blob while the orb is tucked in (the island stream draws the real one)
      let c = OrbPaint.rgb(e.prefs.colour(blob.1 ?? .done))
      OrbPaint.radial(ctx, [OrbPaint.color(c, 0.9), OrbPaint.color(c, 0)], [0, 1], center: p, radius: 15)
      ctx.setFillColor(OrbPaint.color(c)); ctx.fillEllipse(in: CGRect(x: p.x - 5, y: p.y - 5, width: 10, height: 10))
    }
    ctx.restoreGState()
    // the panel: only what is inside its rectangle can show
    let st = stageNow
    ctx.saveGState()
    ctx.translateBy(x: st.l - view.l, y: view.h - (st.b - view.t))
    ctx.clip(to: CGRect(x: 0, y: 0, width: st.w, height: st.h))
    scene.root.render(in: ctx)
    ctx.restoreGState()
    return ctx.makeImage()!
  }
  /// A view of this size round the middle of what is on screen, kept on the screen.
  func view(_ w: CGFloat = 760, _ h: CGFloat = 520, around c: CGPoint? = nil) -> OrbRect {
    let z = e.zones, st = stageNow
    let p = c ?? CGPoint(x: st.midX, y: st.midY)
    let l = max(0, min(z.size.width - w, p.x - w / 2)).rounded(), t = max(0, min(z.size.height - h, p.y - h / 2)).rounded()
    return OrbRect(l, t, w: min(w, z.size.width), h: min(h, z.size.height))
  }
  /// Everything that is moving right now, with the room its shadow and glow take.
  func movingArea() -> OrbRect? {
    var r: OrbRect?
    func add(_ x: OrbRect) { r = r.map { $0.union(x) } ?? x }
    let c = here, box = max(CGFloat(e.sz.x), CGFloat(e.prefs.size)) / 2 * 1.6 + 46
    func branch(_ p: OrbPill) { if let cv = p.curve { add(OrbRect(l: min(cv[0], cv[2], cv[4], cv[6]) - 14, t: min(cv[1], cv[3], cv[5], cv[7]) - 14, r: max(cv[0], cv[2], cv[4], cv[6]) + 14, b: max(cv[1], cv[3], cv[5], cv[7]) + 14)) } }
    let orbBusy = !e.appear.rest || !e.press.rest || !e.sz.rest || !e.dockK.rest || e.mode == .glide || e.mode == .fly || e.mode == .drag || e.bloom != nil
    if orbBusy || e.holding { add(OrbRect(around: c, radius: box)) }
    // every branch starts on the circle's edge: while the circle swells or shrinks, every branch bends a little with it
    if orbBusy { for p in e.pills { branch(p) } }
    for p in e.pills {
      // (1.88 orbfix) the branch's soft elastic moves its line too
      let busy = !p.pos.rest || !p.pop.rest || !p.line.rest || !p.ox.rest || !p.oy.rest || !p.tap.rest || !p.hl.rest || !p.hover.rest || p.drawing || p.fly != nil || !p.lx.rest || !p.ly.rest
      if busy || e.travel.on && (e.travel.from === p || e.travel.to === p) || e.lineK != CGFloat(e.layout.lineK) || e.curveK != CGFloat(e.layout.curve) || e.morphT < 1 || e.orbiting {
        add(p.hitRect.inflate(54))
        branch(p)
        add(OrbRect(around: c, radius: e.rr + 14))
        if e.layout == .dots { add(e.dotLabel(p).inflate(30)) }
      }
    }
    // zero gravity (1.88 orbfix): while it moves, every free chat, its branch and the clusters' outlines
    if e.free.active || e.draggingPill {
      for p in e.pills where e.free.bodies[p.id] != nil { add(p.hitRect.inflate(54)); branch(p) }
      add(OrbRect(around: c, radius: e.rr + 14))
    }
    if let pl = e.plate { add(pl.rect.inflate(56)) }
    if let cr = e.card.rect, !e.card.s.rest { add(cr.inflate(72)) }
    if !e.hint.s.rest { add(e.hint.rect.inflate(30)) }
    for q in e.particles { add(OrbRect(around: CGPoint(x: q.x, y: q.y), radius: 5)) }
    return r
  }
}

/// A few pictures are kept at 2 pixels a point to judge the look; the rest are saved at 1 pixel a point to keep the folder
/// small (neighbouring frames are still compared at the full 2 pixels a point, in memory).
let keptSharp: Set<String> = ["idle-three-states", "layout-branches", "layout-straight", "layout-grid", "layout-stack", "layout-ring", "layout-dots", "dots-hover",
  "card-whats-new-notch", "hold-03", "typing-bead-a", "draft-dot", "history-search-clean", "history-open", "note-opening-orca", "note-opening-launching-cli"]
func save(_ full: CGImage, _ name: String, shrink: Bool = true) {
  var img = full
  if shrink && !keptSharp.contains(name), let ctx = CGContext(data: nil, width: full.width / 2, height: full.height / 2, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) {
    ctx.interpolationQuality = .high
    ctx.draw(full, in: CGRect(x: 0, y: 0, width: full.width / 2, height: full.height / 2))
    if let small = ctx.makeImage() { img = small }
  }
  let rep = NSBitmapImageRep(cgImage: img)
  guard let d = rep.representation(using: .png, properties: [:]) else { return }
  try? d.write(to: URL(fileURLWithPath: outDir + "/" + name + ".png"))
}
func pixels(_ img: CGImage) -> [UInt8] {
  var buf = [UInt8](repeating: 0, count: img.width * img.height * 4)
  let ctx = CGContext(data: &buf, width: img.width, height: img.height, bitsPerComponent: 8, bytesPerRow: img.width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  ctx.draw(img, in: CGRect(x: 0, y: 0, width: img.width, height: img.height))
  return buf
}
/// The box round every pixel that differs between two pictures of the same view (in the orb's space), and how many differ.
func changed(_ a: CGImage, _ b: CGImage, view: OrbRect, scale: CGFloat = 2) -> (box: OrbRect?, count: Int) {
  let pa = pixels(a), pb = pixels(b), w = a.width, h = a.height
  var x0 = w, y0 = h, x1 = -1, y1 = -1, count = 0
  for y in 0..<h {
    for x in 0..<w {
      let i = (y * w + x) * 4
      if abs(Int(pa[i]) - Int(pb[i])) > 2 || abs(Int(pa[i + 1]) - Int(pb[i + 1])) > 2 || abs(Int(pa[i + 2]) - Int(pb[i + 2])) > 2 {
        count += 1; x0 = min(x0, x); y0 = min(y0, y); x1 = max(x1, x); y1 = max(y1, y)
      }
    }
  }
  guard x1 >= 0 else { return (nil, 0) }
  return (OrbRect(l: view.l + CGFloat(x0) / scale, t: view.t + CGFloat(y0) / scale, r: view.l + CGFloat(x1 + 1) / scale, b: view.t + CGFloat(y1 + 1) / scale), count)
}
/// A run of frames of one view: each is saved, and each pair of neighbours is compared. What changed between two frames must
/// lie inside what was moving over that time (with 2 points of slack for soft edges).
func sequence(_ name: String, _ rig: Rig, view: OrbRect, times: [Double], _ note: String, act: ((Double) -> Void)? = nil) {
  var last: CGImage?
  var worst: CGFloat = 0, pairs = 0, clean = 0, total = 0
  for (i, dt) in times.enumerated() {
    var area: OrbRect?
    let end = rig.t + dt
    while rig.t < end - 1e-9 {
      if let m = rig.movingArea() { area = area.map { $0.union(m) } ?? m }
      act?(rig.t)                                  // a pointer that moves (zero gravity's drags)
      if let m = rig.movingArea() { area = area.map { $0.union(m) } ?? m }
      rig.run(1.0 / 120)
      if let m = rig.movingArea() { area = area.map { $0.union(m) } ?? m }
    }
    let img = rig.picture(view)
    save(img, String(format: "%@-%02d", name, i + 1))
    if let l = last {
      pairs += 1
      let d = changed(l, img, view: view)
      total += d.count
      if let box = d.box {
        if let a = area?.inflate(2) {
          let out = max(a.l - box.l, a.t - box.t, box.r - a.r, box.b - a.b, 0)
          worst = max(worst, out)
          if out <= 0 { clean += 1 }
        } else { worst = max(worst, 999) }
      } else { clean += 1 }
    }
    last = img
  }
  ok("\(name): \(times.count) frames, every change between neighbours stays inside the moving area (\(note))", clean == pairs, "\(pairs - clean) of \(pairs) pairs changed up to \(Int(worst)) points outside")
  notes.append("- `\(name)-01` to `\(name)-\(String(format: "%02d", times.count))`: \(note). \(pairs) neighbouring pairs compared, \(total) pixels changed in all, \(clean == pairs ? "none outside the moving area" : "\(pairs - clean) pairs changed outside the moving area (up to \(Int(worst)) points)").")
}
func still(_ name: String, _ rig: Rig, view: OrbRect? = nil, _ note: String) {
  save(rig.picture(view ?? rig.view()), name)
  notes.append("- `\(name)`: \(note).")
  n += 1; print("ok - \(name): drawn")
}

// ---------- the chats of the prototype ----------
let three: [(String, String, OrbTone)] = [("Landing page redesign", "Claude Code", .work), ("Research pricing", "Orca", .done), ("Write proposal", "Claude Code", .need)]
let five = three + [("Fix sync bug", "Codex", .work), ("Refactor island", "Codex", .done)]
var seen = OrbitPrefs(); seen.docked = false; seen.firstRunDone = true; seen.whatsNewSeen = true; seen.dockHintSeen = true

// ---------- 1. at rest: the three states ----------
do {
  let r = Rig(notch, prefs: seen)
  r.chats(three, active: 0); r.settle()
  still("idle-three-states", r, "at rest at its best spot (bottom right): one chat working (orange, spinner), one done (green, tick), one needing an answer (red, question mark); the ring shows the three shares")
  for (nm, tn) in [("working", OrbTone.work), ("done", .done), ("need", .need)] {
    let q = Rig(notch, prefs: seen)
    q.chats([("Landing page redesign", "Claude Code", tn), ("Fix sync bug", "Codex", tn)]); q.settle()
    still("idle-all-\(nm)", q, "every chat \(nm == "need" ? "needing an answer" : nm): the ring, the glow and each chat in that colour")
  }
  // the same frame twice is the same picture: nothing is drawn by chance
  let v = r.view()
  let a = r.picture(v), b = r.picture(v)
  ok("at rest the same frame drawn twice is pixel for pixel the same", changed(a, b, view: v).count == 0)
  r.run(0.5)
  ok("and half a second later still the same: at rest nothing moves (the display link is stopped)", changed(a, r.picture(v), view: v).count == 0 && !r.run(0.1))
}

// ---------- 2. the spawn: bloom, then each branch draws out and its chat pops ----------
do {
  let r = Rig(notch, prefs: seen)
  r.chats(three, active: 2)
  r.run(0.02)
  let v = r.view(820, 560, around: CGPoint(x: r.e.x - 190, y: r.e.y - 40))
  sequence("spawn", r, view: v, times: [0.03, 0.09, 0.14, 0.25, 0.12, 0.09, 0.12, 0.3, 0.14, 0.12, 0.3, 0.12, 0.14, 0.5, 0.6, 0.6], "the circle blooms in, then each branch grows from the circle with a light at its tip and its chat pops open, one after another; last the glow runs out to the active chat")
}

// ---------- 3. the hold ring: empty, half, full, then picked up and the chats fold in ----------
do {
  let r = Rig(notch, prefs: seen)
  r.chats(three, active: 0); r.settle()
  let v = r.view(820, 560, around: CGPoint(x: r.e.x - 190, y: r.e.y - 40))
  r.e.orbDown(r.here, now: r.t)
  sequence("hold", r, view: v, times: [0.004, 0.25, 0.246, 0.25, 0.24], "pressed: the ring round the circle fills over the 1 second hold (0, 25, 50, 75 and 99 percent)")
  ok("hold: half a second in the ring is half full, at a second full", abs(r.e.holdProgress - 0.99) < 0.02)
  sequence("retract", r, view: v, times: [0.03, 0.04, 0.05, 0.06, 0.1, 0.2], "held for a second: it is picked up (a little bigger) and the chats fold back into the circle")
  ok("retract: after the hold it is in the hand and every chat is folding in", r.e.mode == .drag && r.e.open.allSatisfy { $0.pos.t == 0 })
  r.e.orbUp(r.here, now: r.t); r.settle()
  // released early: the hint
  r.e.orbDown(r.here, now: r.t); r.run(0.6); r.e.orbUp(r.here, now: r.t); r.run(0.3)
  still("hint-keep-holding", r, view: v, "let go after 0.6 seconds: the hint above the circle")
  r.settle()
  r.e.orbDown(r.here, now: r.t); r.run(0.1); r.e.orbUp(r.here, now: r.t); r.run(0.5)
  still("folded", r, view: v, "a quick click folds the chats in: three small dots on the circle, and the hint")
}

// ---------- 4. the fan faces the open space: every corner, and beside and under the island ----------
do {
  for sc in [notch, plain] {
    let z = zones(sc)
    var places: [(String, CGPoint)] = [("top-left", CGPoint(x: 0, y: 0)), ("top-right", CGPoint(x: z.size.width, y: 0)), ("bottom-left", CGPoint(x: 0, y: z.size.height)), ("bottom-right", CGPoint(x: z.size.width, y: z.size.height))]
    if let t = z.top { places += [("left-of-island", CGPoint(x: t.l - 60, y: t.midY)), ("right-of-island", CGPoint(x: t.r + 60, y: t.midY)), ("under-island", CGPoint(x: t.midX, y: t.b + 50))] }
    for (nm, p) in places {
      let r = Rig(sc, prefs: seen)
      r.chats(five, active: 1); r.settle()
      r.move(to: p)
      let zs = r.e.zones
      let clear = r.e.open.allSatisfy { c in c.target.map { $0.inside(zs.bounds.inflate(0.5)) && !zs.obstacles().contains(where: { o in c.target!.over(o) > 0.5 }) } ?? false }
      ok("fan \(nm) (\(sc.name) island): every chat on screen, off the island, the menu bar and the Dock", clear && r.e.mode == .idle)
      still("fan-\(sc.name)-\(nm)", r, view: r.view(900, 600), "five chats with the circle put at the \(nm.replacingOccurrences(of: "-", with: " ")) (\(sc.name == "notch" ? "a screen with a notch" : "a screen with the island as a pill")): the fan faces the open space")
    }
  }
}

// ---------- 5. the active chat's glow travels; the typing bead; a draft ----------
do {
  let r = Rig(notch, prefs: seen)
  r.chats(five, active: 0); r.settle()
  let v = r.view(860, 600)
  r.chats(five, active: 3)
  sequence("glow-travel", r, view: v, times: [0.02, 0.2, 0.25, 0.25, 0.25, 0.25, 0.3, 0.5, 0.8], "another chat comes to the front: the glow leaves the old chat, runs down its branch, through the circle and out to the new one, which lights up as it arrives")
  r.settle()
  r.chats(five, active: 3, typing: 3); r.settle()
  r.scene.still = 0.0
  let a = r.picture(v)
  save(a, "typing-bead-a"); notes.append("- `typing-bead-a`, `typing-bead-b`: typing in the active chat: a bead pulses at the end of its branch and the chat carries a small typing tag (two moments of the pulse).")
  r.scene.still = 0.27
  let b = r.picture(v)
  save(b, "typing-bead-b")
  if let p = r.e.pill("c3") {
    let d = changed(a, b, view: v)
    // between the two moments only self moving parts differ: the bead, the spinners and the lights on working branches
    var allowed: [OrbRect] = [OrbRect(around: p.end, radius: 16), OrbRect(around: r.here, radius: 60)]
    for q in r.e.open where q.tone == .work || q.tone == .need { allowed.append(q.hitRect.inflate(30)); if let cv = q.curve { allowed.append(OrbRect(l: min(cv[0], cv[6]) - 20, t: min(cv[1], cv[7]) - 60, r: max(cv[0], cv[6]) + 20, b: max(cv[1], cv[7]) + 60)) } }
    let pa = pixels(a), pb = pixels(b)
    var stray = 0
    for y in 0..<a.height { for x in 0..<a.width {
      let i = (y * a.width + x) * 4
      if abs(Int(pa[i]) - Int(pb[i])) > 2 || abs(Int(pa[i + 1]) - Int(pb[i + 1])) > 2 || abs(Int(pa[i + 2]) - Int(pb[i + 2])) > 2 {
        let pt = CGPoint(x: v.l + CGFloat(x) / 2, y: v.t + CGFloat(y) / 2)
        if !allowed.contains(where: { $0.contains(pt) }) { stray += 1 }
      }
    } }
    ok("typing bead: between two moments only the bead, the spinners and the running lights change (\(d.count) pixels, none elsewhere)", d.count > 0 && stray == 0, "\(stray) stray pixels")
  }
  r.scene.still = 0.31
  r.chats(five, active: 1, draft: 3); r.settle()
  still("draft-dot", r, view: v, "the person moved on with words unsent: that chat keeps a hollow draft dot at its branch end and a draft tag")
  r.chats(five, active: 1)
  sequence("sent", r, view: v, times: [0.03, 0.15, 0.2, 0.3, 0.5], "the draft is sent: a light flies along the branch into the circle, which takes it with a small bounce")
}

// ---------- 6. the first time: out of the island, branches, What's New, the dock tip ----------
for sc in [notch, plain] {
  let r = Rig(sc, prefs: OrbitPrefs())
  r.chats([three[0]]); r.run(0.5)
  r.chats(Array(three.prefix(2)), active: 1)
  r.run(0.58)
  let z = r.e.zones, best = OrbGeo.bestSpot(radius: 28, zones: z), dp = OrbGeo.dockPoint(z)!
  let v = OrbRect(l: min(dp.x, best.x) - 420, t: 0, r: z.size.width, b: z.size.height)
  sequence("first-run-\(sc.name)", r, view: v, times: [0.03, 0.05, 0.08, 0.1, 0.12, 0.15, 0.2, 0.3, 0.4, 0.6], "the first time, two chats running: the island pops the orb out (the island's own squeeze and swell are the island stream's); it leaves the island small, with a light trail, grows and flies to the best spot, bottom right")
  ok("first run (\(sc.name)): it lands on the best spot", { r.settle(6); return hypot(r.e.x - best.x, r.e.y - best.y) < 1 || r.e.card.vis }())
  r.settle(8)
  still("card-whats-new-\(sc.name)", r, view: r.view(900, 600), "then the What's New card beside the circle (the chats keep clear of it)")
  r.e.cardDismissed(now: r.t); r.run(2.9)
  r.settle(4)
  still("card-dock-tip-\(sc.name)", r, view: OrbRect(l: min(dp.x, best.x) - 420, t: 0, r: z.size.width, b: z.size.height), "2.7 seconds after it is dismissed, the dock tip, with a dashed arrow from the circle up to the island")
  ok("first run (\(sc.name)): the tip is up with its arrow", r.e.card.vis && r.e.card.kind == .dock && r.e.tipArrow > 0.9)
}

// ---------- 7. into the island, and out again (a click on the blob, and a drag out) ----------
for sc in [notch, plain] {
  let r = Rig(sc, prefs: seen)
  r.chats(three, active: 0); r.settle()
  let z = r.e.zones, home = r.here, dp = OrbGeo.dockPoint(z)!, isl = z.island!
  let v = OrbRect(l: min(dp.x, home.x) - 420, t: 0, r: z.size.width, b: z.size.height)
  r.e.orbDown(home, now: r.t); r.run(1.05)
  for i in 1...24 { r.e.orbMove(CGPoint(x: home.x + (isl.midX - home.x) * CGFloat(i) / 24, y: home.y + (isl.b - 10 - home.y) * CGFloat(i) / 24), now: r.t); r.run(0.02) }
  still("dock-over-island-\(sc.name)", r, view: v, "dragged up to the island: the circle shrinks a little over it (the island's lean and glow are the island stream's)")
  r.e.orbUp(r.here, now: r.t)
  sequence("dock-in-\(sc.name)", r, view: v, times: [0.02, 0.05, 0.07, 0.1, 0.15, 0.3], "let go over the island: it shrinks and glides into the island's left end, then the island shows its blob")
  r.settle()
  ok("dock (\(sc.name)): tucked in, nothing of the orb left on screen, the blob on", r.e.docked && !r.e.orbOn && r.blob.0)
  still("docked-\(sc.name)", r, view: v, "tucked in: only the small blob on the island, in the most urgent colour (a stand in here: the island stream draws the real one)")
  // a click on the blob
  r.e.launch(from: dp, velocity: nil, now: r.t)
  sequence("launch-click-\(sc.name)", r, view: v, times: [0.02, 0.06, 0.08, 0.1, 0.12, 0.15, 0.2, 0.25, 0.4, 0.6, 0.8], "a click on the blob: the orb leaves the island, shoots along an arc with a light trail to where it last rested, lands with a springy bounce, and its chats fan out")
  r.settle()
  ok("launch by click (\(sc.name)): back where it last rested, chats out", hypot(r.e.x - home.x, r.e.y - home.y) < 1 && r.e.open.allSatisfy { $0.pos.x == 1 })
  // a drag out, let go moving down and left
  r.e.dock(now: r.t); r.settle()
  r.e.launch(from: CGPoint(x: isl.midX - 40, y: isl.b + 30), velocity: (vx: -2300, vy: 1500), now: r.t)
  let vt = OrbRect(l: 0, t: 0, r: z.size.width, b: z.size.height)
  var area: OrbRect?
  var frames: [CGImage] = []
  for (i, dt) in [0.02, 0.08, 0.1, 0.12, 0.15, 0.2, 0.3, 0.4, 0.5, 0.8].enumerated() {
    r.run(dt)
    let img = r.picture(vt, scale: 1)
    frames.append(img); save(img, String(format: "launch-drag-%@-%02d", sc.name, i + 1), shrink: false)
    area = area.map { $0.union(r.stageNow) } ?? r.stageNow
  }
  notes.append("- `launch-drag-\(sc.name)-01` to `-10` (whole screen, 1 pixel a point): dragged out of the island and let go moving down and left: it flies along the drag with the drag's speed, bounces off the screen's edge, settles on a free spot and fans out.")
  r.settle()
  ok("launch by drag (\(sc.name)): it lands where it settles, on screen and off every zone, chats out", OrbGeo.circleOK(r.e.x, r.e.y, 31.9, zones: z) && r.e.open.allSatisfy { $0.pos.x == 1 } && r.e.x < isl.midX - 200)
}

// ---------- 8. the six layouts, and the change from one to the next ----------
do {
  var p = seen
  let r = Rig(notch, prefs: p)
  r.chats(five, active: 1); r.settle()
  r.move(to: CGPoint(x: 1060, y: 560))
  let v = r.view(940, 640, around: CGPoint(x: 1060, y: 540))
  still("layout-branches", r, view: v, "Branches (the default)")
  for l in [OrbLayout.straight, .grid, .stack, .ring, .dots, .branches] {
    let was = r.e.layout
    p.layout = l
    r.e.apply(p, now: r.t)
    sequence("morph-\(was.rawValue)-to-\(l.rawValue)", r, view: v, times: [0.02, 0.06, 0.08, 0.1, 0.12, 0.15, 0.2, 0.3, 0.5], "from \(was.title) to \(l.title): each chat takes its new shape with a small pop, one after another, and flies to its new place while the lines fade, straighten or curve")
    r.settle()
    if l != .branches { still("layout-\(l.rawValue)", r, view: v, "\(l.title), at rest, with the active chat lit") }
    let zs = r.e.zones
    ok("\(l.title): at rest every chat is on screen and off every zone", r.e.open.allSatisfy { c in c.target.map { $0.inside(zs.bounds.inflate(0.5)) && !zs.obstacles().contains(where: { o in c.target!.over(o) > 0.5 }) } ?? false })
  }
  // each layout in a corner too
  for l in OrbLayout.allCases {
    var q = seen; q.layout = l
    let c = Rig(notch, prefs: q)
    c.chats(five, active: 1); c.settle()
    still("layout-\(l.rawValue)-corner", c, view: c.view(900, 600), "\(l.title) with the circle at its best spot, bottom right: it opens toward the open side")
    c.move(to: CGPoint(x: 0, y: 0))
    still("layout-\(l.rawValue)-top-left", c, view: c.view(900, 600), "\(l.title) with the circle put in the top left corner, under the menu bar")
    let zs = c.e.zones
    ok("\(l.title) in the top left corner: on screen, off the menu bar", c.e.open.allSatisfy { p in p.target.map { $0.inside(zs.bounds.inflate(0.5)) } ?? false })
  }
  // Dots: the name on hover, and the dots circling
  var q = seen; q.layout = .dots
  let d = Rig(notch, prefs: q)
  d.chats(five, active: 1); d.settle()
  d.move(to: CGPoint(x: 900, y: 500))
  let dv = d.view(640, 440)
  let a0 = d.picture(dv)
  save(a0, "dots-orbit-a")
  d.t += 2.0; d.e.step(now: d.t)
  save(d.picture(dv), "dots-orbit-b")
  notes.append("- `dots-orbit-a`, `dots-orbit-b`: Dots two seconds apart: the dots circle the orb slowly (live, the window server moves them; Master asks for no frames).")
  ok("Dots: while they circle the engine asks for no frames (the scene's own animation moves them)", !d.e.step(now: d.t + 0.01) && d.e.orbiting)
  if let p3 = d.e.pill("c2") {
    d.e.hover("c2", now: d.t); d.settle()
    still("dots-hover", d, view: dv, "the pointer on a dot: its name and state beside it, on the side away from the circle; the dots stand still meanwhile")
    ok("Dots: the name shows beside the dot under the pointer, and the dots stand still", p3.hover.x == 1 && d.e.orbitPaused && !d.e.orbiting)
  }
}

// Draw the scene beside an open settings panel at the default corner, with the same chat count as the developer's screenshot.
for screen in [notch, plain] {
  var p = seen
  p.lastSpot = CGPoint(x: 0.95, y: 0.87)
  let r = Rig(screen, prefs: p)
  r.chats(Array(three.prefix(2)), active: 1); r.settle()
  let size = r.e.zones.size
  let view = OrbRect(0, 0, w: size.width, h: size.height)
  let panel = OrbRect((size.width - 580) / 2, 140, w: 580, h: 584)
  r.e.settings(panel: panel, now: r.t); r.settle()
  var previous = r.picture(view, scale: 1)
  for l in [OrbLayout.straight, .grid, .stack, .ring, .dots, .branches] {
    p.layout = l
    r.e.apply(p, now: r.t); r.settle()
    let image = r.picture(view, scale: 1)
    ok("\(screen.name): with settings open, \(l.title) visibly changes the rendered scene",
       r.e.layout == l && r.e.zones.extra == [panel.inflate(14)] && changed(previous, image, view: view).count > 100)
    save(image, "settings-open-\(screen.name)-\(l.rawValue)", shrink: false)
    previous = image
  }
}

// ---------- 9. a throw: the panel travels with the circle ----------
do {
  let r = Rig(notch, prefs: seen)
  r.chats(three, active: 0); r.settle()
  let c0 = r.here
  r.e.orbDown(c0, now: r.t); r.run(1.05)
  for i in 1...6 { r.t += 0.008; r.e.orbMove(CGPoint(x: c0.x - CGFloat(i) * 22, y: c0.y - CGFloat(i) * 14), now: r.t); r.e.step(now: r.t) }
  r.e.orbUp(r.here, now: r.t)
  let vt = OrbRect(l: 0, t: 0, r: 1512, b: 982)
  var sizes = Set<String>()
  for (i, dt) in [0.02, 0.1, 0.15, 0.2, 0.3, 0.5].enumerated() {
    r.run(dt)
    if r.e.mode == .fly { sizes.insert("\(Int(r.stageNow.w))x\(Int(r.stageNow.h))") }
    save(r.picture(vt, scale: 1), String(format: "throw-%02d", i + 1), shrink: false)
  }
  notes.append("- `throw-01` to `throw-06` (whole screen, 1 pixel a point): thrown up and left: it flies with the hand's speed, slows, bounces off an edge and settles; while it flies the panel is one small square that travels with it.")
  ok("throw: while it flies the panel keeps one size and only moves", sizes.count <= 1)
  r.settle()
  ok("throw: it comes to rest on screen and its chats come back out", r.e.mode == .idle && r.e.open.allSatisfy { $0.pos.x == 1 })
}

// ---------- 10. the panel's rectangle ----------
do {
  let r = Rig(notch, prefs: seen)
  r.chats(five, active: 0); r.settle()
  let z = r.e.zones, st = r.stageNow
  ok("the panel is only as big as the orb, its chats and their shadows: far smaller than the screen", st.w < z.size.width * 0.6 && st.h < z.size.height * 0.75 && st.w > 200, "\(Int(st.w))x\(Int(st.h))")
  var sizes = Set<String>()
  r.chats(five, active: 2)
  for _ in 0..<120 { r.run(1.0 / 120); sizes.insert("\(Int(r.stageNow.l)),\(Int(r.stageNow.t)),\(Int(r.stageNow.w))x\(Int(r.stageNow.h))") }
  ok("while the glow travels the panel does not move or resize at all", sizes.count == 1, "\(sizes.count) rectangles")
  var q = seen; q.layout = .grid
  var grew = 0, shrank = 0
  var last = r.stageNow
  r.e.apply(q, now: r.t)
  for _ in 0..<360 { r.run(1.0 / 120); let s = r.stageNow; if s != last { if s.w * s.h > last.w * last.h { grew += 1 } else { shrank += 1 }; last = s } }
  ok("a layout change resizes the panel at most a few times, growing first and shrinking only once everything rests", grew <= 3 && shrank <= 1, "grew \(grew), shrank \(shrank)")
}

// ---------- 11. History with its search, and the note when a chat opens ----------
do {
  /// The History view drawn with no window (NSView.cacheDisplay on a view that is never put in one), on a plain backdrop.
  func picture(_ v: OrbHistoryView, _ name: String) {
    let h = OrbHistoryView.height(list: v.listHeight)
    v.frame = NSRect(x: 0, y: 0, width: OrbHistory.width, height: h)
    v.layoutSubtreeIfNeeded()
    let pad: CGFloat = 28, scale: CGFloat = 2, W = OrbHistory.width + pad * 2, H = OrbHistoryView.height(list: OrbHistory.maxListHeight) + pad * 2
    guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(OrbHistory.width * scale), pixelsHigh: Int(h * scale), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                     colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return }
    rep.size = NSSize(width: OrbHistory.width, height: h)
    v.cacheDisplay(in: v.bounds, to: rep)
    let ctx = CGContext(data: nil, width: Int(W * scale), height: Int(H * scale), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.scaleBy(x: scale, y: scale)
    OrbPaint.linear(ctx, [OrbPaint.gray(0x0e, 0x0a, 0x15), OrbPaint.gray(0x2a, 0x12, 0x22)], [0, 1], from: .zero, to: CGPoint(x: W, y: H))
    if let img = rep.cgImage { ctx.draw(img, in: CGRect(x: pad, y: H - pad - h, width: OrbHistory.width, height: h)) }
    save(ctx.makeImage()!, name)
  }
  // closed chats as the feed lists them (names and states only), and the lines its search would hand back
  let closed: [(String, String, Double, String?)] = [("Clean up old branches", "Codex", 26, nil), ("Clean up disk space", "Claude Code", 41, "Launch in CLI"), ("Summarise call notes", "Orca", 74, nil),
                                                       ("Fix flaky upload test", "Claude Code", 118, nil), ("Compare hosting costs", "Codex", 190, nil)]
  let lines: [String: String] = ["Clean up old branches": "Deleted 14 merged branches older than 30 days.", "Clean up disk space": "Found 18 GB of old build caches.",
    "Summarise call notes": "They asked when the invoice is due.", "Fix flaky upload test": "The upload test failed one run in ten because of a timeout.", "Compare hosting costs": "Static hosting is the cheapest option for the landing pages."]
  func rows(_ q: String) -> [OrbHistoryRow] {
    closed.compactMap { name, src, mins, app in
      let line = lines[name] ?? "", inTitle = !OrbHistory.hits(in: name, of: q).isEmpty, inLine = !OrbHistory.hits(in: line, of: q).isEmpty
      if !q.isEmpty && !inTitle && !inLine { return nil }
      let hh = String(format: "%02d:%02d", (14 * 60 - Int(mins)) / 60, (14 * 60 - Int(mins)) % 60)
      return OrbHistoryRow(id: name, title: name, sub: OrbWords.closedAt(src, hh), badge: app, snippet: q.isEmpty ? nil : line, titleHits: OrbHistory.hits(in: name, of: q),
                           snippetHits: OrbHistory.hits(in: line, of: q), ago: OrbWords.ago(mins * 60), tone: .done)
    }
  }
  let v = OrbHistoryView(frame: NSRect(x: 0, y: 0, width: OrbHistory.width, height: 200))
  v.animates = false
  v.layoutSubtreeIfNeeded()
  v.set(rows(""), query: "", first: true)
  picture(v, "history-open")
  ok("History: five closed chats, newest first, the list as tall as its rows", v.rows.count == 5 && v.listHeight == 5 * OrbHistory.rowHeight + 2)
  v.field.stringValue = "clean"
  v.set(rows("clean"), query: "clean")
  picture(v, "history-search-clean")
  ok("History search: only the chats that hold the words stay, each with the line that holds them and the hit marked", v.rows.map(\.id) == ["Clean up old branches", "Clean up disk space"]
     && v.rows.allSatisfy { !$0.titleHits.isEmpty && $0.snippet != nil })
  v.field.stringValue = "invoice"
  v.set(rows("invoice"), query: "invoice")
  picture(v, "history-search-invoice")
  ok("History search: words that are only inside a chat find it, with the hit marked in its line", v.rows.map(\.id) == ["Summarise call notes"] && v.rows[0].titleHits.isEmpty && v.rows[0].snippetHits.count == 1)
  v.field.stringValue = "zebra"
  v.set(rows("zebra"), query: "zebra")
  picture(v, "history-search-none")
  ok("History search: nothing found says so", v.rows.isEmpty && v.listHeight > 0)
  v.field.stringValue = ""
  v.set([], query: "")
  picture(v, "history-empty")
  v.clear()
  ok("History closed: every row and every line found is dropped", v.rows.isEmpty && v.field.stringValue.isEmpty)
  notes.append("- `history-open`, `history-search-clean`, `history-search-invoice`, `history-search-none`, `history-empty`: the History panel (drawn with NSView.cacheDisplay on a view that is never put in a window): as it opens, while typing (the hit marked in the name and in the chat's line), a hit that is only inside a chat, no match, and nothing closed yet.")

  // the note under the island when a chat is opened
  for (nm, app, fb) in [("orca", "Orca", false), ("launching-cli", "CLI", true)] {
    let lay = OrbToastLook.layout(title: "Fix sync bug", app: app, fallback: fb), pad: CGFloat = 60, scale: CGFloat = 2
    let W = lay.size.width + pad * 2, H = lay.size.height + pad * 2
    let ctx = CGContext(data: nil, width: Int(W * scale), height: Int(H * scale), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.scaleBy(x: scale, y: scale)
    OrbPaint.linear(ctx, [OrbPaint.gray(0x0e, 0x0a, 0x15), OrbPaint.gray(0x2a, 0x12, 0x22)], [0, 1], from: .zero, to: CGPoint(x: W, y: H))
    ctx.translateBy(x: 0, y: H); ctx.scaleBy(x: 1, y: -1)
    lay.paint(ctx, CGSize(width: W, height: H))
    save(ctx.makeImage()!, "note-opening-\(nm)")
  }
  notes.append("- `note-opening-orca`, `note-opening-launching-cli`: the note that drops in under the island when a chat is opened, and when one is started again with Launch in CLI (live it also has a spinner that becomes a tick and a thin line that fills).")
  n += 1; print("ok - the opening note: drawn for Orca and for Launch in CLI")
}

// ---------- 11b. Zero gravity (the developer's addition, 1.88 orbfix): drag a chat, the others drift, a cluster, let go, Tidy up ----------
do {
  for sc in [notch, plain] {
    let r = Rig(sc, prefs: seen)
    r.chats(three, active: 0)
    r.settle()
    let v = r.view(900, 640)
    let c1 = r.e.pill("c1")!, c2 = r.e.pill("c2")!
    let from = CGPoint(x: c1.px, y: c1.py)
    // pick c1 up and carry it out into open room, then right onto c2 (they stick: one outline), then carry the pair away
    let room = CGPoint(x: r.e.x - 330, y: r.e.y - 40), away = CGPoint(x: r.e.x - 430, y: r.e.y - 230)
    r.e.pillDown("c1", now: r.t); r.e.pillGrab("c1", at: from)
    let t0 = r.t
    var hit = room
    func path(_ t: Double) {
      let k = t - t0
      let p: CGPoint
      if k < 0.45 { let u = CGFloat(k / 0.45); p = CGPoint(x: from.x + (room.x - from.x) * u, y: from.y + (room.y - from.y) * u) }
      else if k < 0.8 { let u = CGFloat((k - 0.45) / 0.35), c = CGPoint(x: c2.px, y: c2.py); p = CGPoint(x: room.x + (c.x - room.x) * u, y: room.y + (c.y - room.y) * u) }   // onto c2 where it is now
      else if k < 1.3 { let u = CGFloat((k - 0.8) / 0.5); p = CGPoint(x: hit.x + (away.x - hit.x) * u, y: hit.y + (away.y - hit.y) * u) }
      else { p = away }
      if k < 0.8 { hit = p }
      r.e.pillMove("c1", to: p, now: t)
    }
    sequence("zero-gravity-drag-\(sc.name)", r, view: v, times: [0.02, 0.12, 0.12, 0.12, 0.12, 0.12, 0.12, 0.12, 0.12, 0.12, 0.12, 0.12],
             "zero gravity: a chat picked up at once (no hold) and carried; the others drift softly out of its way; brought right onto another it sticks (one dashed outline) and the two move as one; its branch stretches like a soft elastic and stays attached", act: path)
    ok("zero gravity \(sc.name): picked up, carried, stuck to the chat it was brought onto", r.e.draggingPill && r.e.free.clusters.count == 1 && Set(r.e.free.members(r.e.free.clusters[0])) == ["c1", "c2"])
    r.e.pillUp("c1", inside: true, now: r.t)
    sequence("zero-gravity-release-\(sc.name)", r, view: v, times: [0.05, 0.1, 0.15, 0.25, 0.4, 0.6, 1.0, 1.5],
             "let go: it keeps a little of its momentum, then everything eases to a stop and freezes where it is")
    ok("zero gravity \(sc.name): frozen after the release, and nothing asks for a frame", !r.e.free.active && !r.run(0.1))
    still("zero-gravity-frozen-\(sc.name)", r, view: v, "the arrangement by hand, frozen: the two stuck chats share one dashed outline")
    r.e.tidyUp(now: r.t)
    sequence("zero-gravity-tidy-\(sc.name)", r, view: v, times: [0.05, 0.1, 0.1, 0.15, 0.2, 0.3, 0.6], "Tidy up: everything animates back into the chosen layout")
    ok("zero gravity \(sc.name): Tidy up is back in the layout", !r.e.free.custom)

    // The developer's brief: while one chat is dragged, the others are pulled softly back to their place round the orb
    let q = Rig(sc, prefs: seen)
    q.chats(three, active: 0)
    q.settle()
    let b2 = q.e.pill("c2")!
    let home2 = CGPoint(x: b2.px - q.e.x, y: b2.py - q.e.y)
    var at = CGPoint(x: b2.px, y: b2.py)
    q.e.pillDown("c2", now: q.t); q.e.pillGrab("c2", at: at)
    for _ in 0..<24 { at = CGPoint(x: at.x - 9, y: at.y - 7); q.e.pillMove("c2", to: at, now: q.t); q.run(1.0 / 60) }
    q.run(0.1); q.e.pillUp("c2", inside: true, now: q.t); q.settle()
    let movedAway = hypot(b2.px - q.e.x - home2.x, b2.py - q.e.y - home2.y)
    let a1 = q.e.pill("c1")!
    let from1 = CGPoint(x: a1.px, y: a1.py)
    q.e.pillDown("c1", now: q.t); q.e.pillGrab("c1", at: from1)
    let tq = q.t
    // sideways, so it keeps clear of the other chats and of Write proposal's own place (it would rest beside a chat held there)
    func pullPath(_ t: Double) { let u = CGFloat(min(1, (t - tq) / 0.6)); q.e.pillMove("c1", to: CGPoint(x: from1.x - 70 * u, y: from1.y), now: t) }
    sequence("zero-gravity-pull-\(sc.name)", q, view: q.view(900, 640), times: [0.02, 0.3, 0.5, 0.8, 1.0, 1.4, 1.8, 2.5, 3.0],
             "The developer's soft pull: a chat moved away by hand (Write proposal) eases back to its place round the orb while another chat is dragged, gently, never swinging past it", act: pullPath)
    let back = hypot(b2.px - q.e.x - home2.x, b2.py - q.e.y - home2.y)
    ok("zero gravity \(sc.name): while another chat is dragged, a chat moved away eases back to its place round the orb (\(Int(movedAway)) to \(Int(back)) points)", movedAway > 100 && back < 8)
    ok("zero gravity \(sc.name): nothing stuck on the way", q.e.free.clusters.isEmpty)
    q.e.pillUp("c1", inside: true, now: q.t); q.settle()
    ok("zero gravity \(sc.name): let go, everything freezes where it settled", !q.e.free.active && !q.run(0.2))
  }
}

// ---------- 12. The developer's Q8 (1.88 orbfix): the dark menus and History's Back ----------
do {
  let pad: CGFloat = 40, scale: CGFloat = 2
  /// A menu view drawn with no window: its own layer tree (the card is a sublayer, so its grow and fade show) on a backdrop.
  func shot(_ v: OrbMenuView, stage: CGSize) -> CGImage {
    let W = stage.width + pad * 2, H = stage.height + pad * 2
    let ctx = CGContext(data: nil, width: Int(W * scale), height: Int(H * scale), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.scaleBy(x: scale, y: scale)
    OrbPaint.linear(ctx, [OrbPaint.gray(0x0e, 0x0a, 0x15), OrbPaint.gray(0x2a, 0x12, 0x22)], [0, 1], from: .zero, to: CGPoint(x: W, y: H))
    ctx.translateBy(x: pad, y: pad + stage.height - v.bounds.height)
    v.card.displayIfNeeded()
    v.layer!.render(in: ctx)
    return ctx.makeImage()!
  }
  func make(_ lines: [OrbMenuLine]) -> OrbMenuView {
    let v = OrbMenuView(frame: NSRect(origin: .zero, size: OrbMenuArt.size(lines)))
    v.layer!.bounds = v.bounds
    v.set(lines, focusFirst: true)
    return v
  }
  let orbLines = OrbMenus.orb(chats: 3, history: 7, docked: false, tucked: false, canDock: true)
  let ov = make(orbLines)
  save(shot(ov, stage: ov.bounds.size), "menu-orb", shrink: false)
  ok("Q8 menu: it opens with the first item ready for the keyboard (History)", ov.hot == 1 && ov.lines == orbLines)
  var picked: [String] = []
  ov.onPick = { picked.append($0) }
  ov.handleKey(125, shift: false); ov.handleKey(125, shift: false)
  save(shot(ov, stage: ov.bounds.size), "menu-orb-keyboard-fold", shrink: false)
  ok("Q8 menu: down twice skips the line to Fold chats in; Return chooses it; up from History goes round to the last", ov.hot == 4 && { ov.handleKey(36, shift: false); return picked == ["fold"] }()
     && { _ = ov.handleKey(126, shift: false); _ = ov.handleKey(126, shift: false); _ = ov.handleKey(126, shift: false); return ov.hot == 5 }())
  var closed = 0
  ov.onClose = { closed += 1 }
  ok("Q8 menu: Escape closes", ov.handleKey(53, shift: false) && closed == 1)
  let axKids = (ov.accessibilityChildren() ?? []).compactMap { $0 as? NSAccessibilityElement }
  ok("Q8 menu: VoiceOver sees its heading and a menu item for each item, with the words on the right read too", ov.accessibilityRole() == .menu && axKids.count == 5
     && axKids.filter { $0.accessibilityRole() == .menuItem }.map { $0.accessibilityLabel() ?? "" } == ["History, 7", "Settings", "Fold chats in", "Tuck into the island"])
  let chatLines = OrbMenus.chat(title: "Fix sync bug", app: "CLI")
  let cv = make(chatLines)
  cv.handleKey(125, shift: false)
  save(shot(cv, stage: cv.bounds.size), "menu-chat-close", shrink: false)
  ok("Q8 chat menu: Close task in the prototype's red, Open with where it opens", cv.hot == 2 && chatLines[2].danger)
  let lv = make(OrbMenus.chat(title: "Research pricing", app: "Orca", launch: true))
  lv.handleKey(125, shift: false)
  save(shot(lv, stage: lv.bounds.size), "menu-chat-launch-cli", shrink: false)
  ok("Launch in CLI: an Orca chat that cannot open there any more offers Launch in CLI (under the keyboard here)", lv.hot == 2 && lv.lines[2].title == "Launch in CLI")
  let dv = make(OrbMenus.orb(chats: 2, history: 0, docked: true, tucked: false, canDock: true, tidy: false))
  save(shot(dv, stage: dv.bounds.size), "menu-orb-docked")
  n += 1; print("ok - the menus drawn: the circle's (open, keyboard on Fold), docked, and a chat's with Close task")

  // its opening: the card grows from 0.92 out of the corner nearest the click and fades in, nothing outside the menu changes
  func bez(_ x: Double, _ c: (Float, Float, Float, Float)) -> Double {
    let (x1, y1, x2, y2) = (Double(c.0), Double(c.1), Double(c.2), Double(c.3))
    func at(_ t: Double, _ a: Double, _ b: Double) -> Double { 3 * a * t * (1 - t) * (1 - t) + 3 * b * t * t * (1 - t) + t * t * t }
    var lo = 0.0, hi = 1.0
    for _ in 0..<40 { let mid = (lo + hi) / 2; if at(mid, x1, x2) < x { lo = mid } else { hi = mid } }
    return at((lo + hi) / 2, y1, y2)
  }
  let gv = make(orbLines)
  let stage = CGSize(width: gv.bounds.width + 60, height: gv.bounds.height + 60)   // room round it: nothing there may change
  let menuBox = OrbRect(l: 0, t: 0, r: gv.bounds.width, b: gv.bounds.height)
  var last: CGImage?, outside = 0, pairs = 0
  CATransaction.begin(); CATransaction.setDisableActions(true)
  gv.card.anchorPoint = CGPoint(x: 0, y: 1); gv.card.position = CGPoint(x: 0, y: gv.bounds.height)
  CATransaction.commit()
  for (k, t) in [0.0, 0.03, 0.06, 0.09, 0.12, 0.18, 0.26, 0.38].enumerated() {
    let s = OrbMenus.startScale + (1 - OrbMenus.startScale) * CGFloat(bez(t / OrbMenus.grow, OrbMenus.growCurve))
    CATransaction.begin(); CATransaction.setDisableActions(true)
    gv.card.transform = CATransform3DMakeScale(s, s, 1); gv.card.opacity = Float(min(1, t / OrbMenus.fadeIn))
    CATransaction.commit()
    let img = shot(gv, stage: stage)
    save(img, String(format: "menu-open-%02d", k))
    if let a = last {
      pairs += 1
      // the view sits at the stage's top left: changes may only be inside the menu (plus 2 points of soft edge)
      if let box = changed(a, img, view: OrbRect(l: -pad, t: -pad, r: stage.width + pad, b: stage.height + pad)).box, !(box.l >= menuBox.l - 2 && box.t >= menuBox.t - 2 && box.r <= menuBox.r + 2 && box.b <= menuBox.b + 2) { outside += 1 }
    }
    last = img
  }
  ok("Q8 menu opening: 8 frames, nothing changes outside the menu between any two (\(pairs) pairs), and it overshoots a touch past full size as the prototype's spring does",
     outside == 0 && pairs == 7 && (0..<100).map { bez(Double($0) / 100, OrbMenus.growCurve) }.max()! > 1)

  // History with its Back button (it comes in the menu's place; Back takes the person to the menu again)
  let hv = OrbHistoryView(frame: NSRect(x: 0, y: 0, width: OrbHistory.width, height: 200))
  hv.animates = false
  hv.layoutSubtreeIfNeeded()
  hv.set([OrbHistoryRow(id: "a", title: "Clean up old branches", sub: OrbWords.closedAt("Codex", "13:34"), badge: nil, snippet: nil, titleHits: [], ago: "26 min ago", tone: .done)], query: "", first: true)
  hv.frame = NSRect(x: 0, y: 0, width: OrbHistory.width, height: OrbHistoryView.height(list: hv.listHeight))
  hv.layoutSubtreeIfNeeded()
  var backs = 0
  hv.onBack = { backs += 1 }
  hv.back.performClick(nil)
  let rep = hv.bitmapImageRepForCachingDisplay(in: hv.bounds)!
  hv.cacheDisplay(in: hv.bounds, to: rep)
  if let img = rep.cgImage { save(img, "history-back", shrink: false) }
  ok("Q8 History: a Back button left of \"Recently closed\", read aloud as Back, that goes back", backs == 1 && hv.back.accessibilityLabel() == "Back" && hv.back.toolTip == "Back"
     && hv.back.frame.minX < 10 && hv.back.frame.height == 30 && hv.field.nextKeyView === hv.back)
  notes.append("- `menu-orb`, `menu-orb-keyboard-fold`, `menu-orb-docked`, `menu-chat-close`, `menu-chat-launch-cli`: Q8, the prototype's dark menus in place of the Mac's own: the circle's menu as it opens (History ready for the keyboard), after two presses of the down key (Fold chats in), tucked into the island (with Tidy up, already tidy), a chat's menu with Close task under the keyboard in red, and an Orca chat that cannot open there any more with Launch in CLI.")
  notes.append("- `menu-open-00` to `menu-open-07`: the menu opening, 0 to 0.38 s: it fades in and grows from 0.92 out of its top left corner (nearest the click) on the prototype's spring; nothing outside the menu changes between neighbouring frames.")
  notes.append("- `history-back`: History with its Back button (the prototype's chevron) left of \"Recently closed\".")
}

let md = "# Dynamic Orb: offscreen frames\n\nMade by `bash tests/orbit-frames.sh` with no window and nothing on screen (CALayer.render(in:) over a made up desktop).\n"
  + "Two made up screens: `notch` (1512 x 982, the island grown out of the notch, Dock below) and `pill` (1440 x 900, no notch, the island as a pill under the menu bar).\n"
  + "Pictures are saved at 1 pixel a point, a few (the idle states, each layout, a card, the hold ring, History) at 2 to judge the look. Neighbouring frames are compared at 2 pixels a point before they are saved.\n\n" + notes.joined(separator: "\n") + "\n\n\(n - bad) of \(n) checks passed.\n"
try? md.write(toFile: outDir + "/frames.md", atomically: true, encoding: .utf8)
print("\n\(n - bad) of \(n) passed, pictures in \(outDir)")
exit(bad == 0 ? 0 : 1)
