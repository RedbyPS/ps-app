import AppKit
import SwiftUI
import ImageIO
import UniformTypeIdentifiers
// Run: bash tests/orbit-island-frames.sh <out folder>. Frame proofs for the Dynamic Orb's island side, drawn OFFSCREEN only:
// no window is ever made, nothing is put on a screen, no sound is played, Master is never started. The same pure numbers
// (Sources/OrbitIslandCore.swift, its Scene stepped 60 times a second) and the same views (Sources/OrbitIslandView.swift) the
// live windows use are drawn into bitmaps on a fictional 1512 by 982 desktop, at a notch island and at a pill island (no notch).
// For every run each frame is compared with the frame before it started: no pixel may change outside the animated area, and
// after the run the screen must be exactly what it should be (the desktop again, or the desktop with the docked blob).
// The island itself is a stand-in (the real IslandView needs the whole app): a black shape of the real sizes wearing the real
// OrbitIslandFx modifier, so its lean, squash and ring are the real drawing.

typealias C = OrbitIslandCore
setvbuf(stdout, nil, _IONBF, 0)
let out = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : NSTemporaryDirectory() + "orbit-island-frames")
try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
let W: CGFloat = 1512, H: CGFloat = 982
let dt = 1.0 / 60
var failures = 0, checks = 0, lines: [String] = []
func say(_ s: String) { print(s); lines.append(s) }
func check(_ name: String, _ ok: Bool, _ detail: String = "") { checks += 1; if !ok { failures += 1 }; say("\(ok ? "ok" : "FAIL") - \(name)\(detail.isEmpty ? "" : " (\(detail))")") }

// ---------- the fictional desktop and the stand-in island ----------
struct Place {
  var name: String
  var notch: Bool
  var bar: CGFloat          // the menu bar's height (the notch's on a notch screen)
  var island: CGRect        // the island's shape, top left origin
  var rowTop: CGFloat
  var rowH: CGFloat
  var top: CGFloat          // its corners
  var bottom: CGFloat
}
let places = [
  Place(name: "notch", notch: true, bar: 38, island: CGRect(x: 606, y: 0, width: 300, height: 68), rowTop: 38, rowH: 30, top: 0, bottom: 15),
  Place(name: "pill", notch: false, bar: 24, island: CGRect(x: 591, y: 30, width: 330, height: 34), rowTop: 0, rowH: 34, top: 17, bottom: 17),
]
/// Around the notch: the notch itself in the menu bar and the body hanging under it (the real island's Drop look, 300 by 30).
struct NotchStandIn: Shape {
  var neck: CGFloat = 186, neckH: CGFloat = 38, radius: CGFloat = 15
  func path(in r: CGRect) -> Path {
    var p = Path()
    p.addRect(CGRect(x: r.midX - neck / 2, y: r.minY, width: neck, height: neckH + 1))
    p.addPath(OrbitMorphShape(top: 0, bottom: radius).path(in: CGRect(x: r.minX, y: r.minY + neckH, width: r.width, height: r.height - neckH)))
    return p
  }
}
struct Desk: View {
  var p: Place
  var body: some View {
    ZStack(alignment: .topLeading) {
      LinearGradient(colors: [Color(red: 0.16, green: 0.1, blue: 0.2), Color(red: 0.06, green: 0.09, blue: 0.16), Color(red: 0.14, green: 0.07, blue: 0.1)], startPoint: .topLeading, endPoint: .bottomTrailing)
      RoundedRectangle(cornerRadius: 12).fill(Color(red: 0.86, green: 0.87, blue: 0.9)).frame(width: 640, height: 460).offset(x: 110, y: 130)
      RoundedRectangle(cornerRadius: 12).fill(Color(red: 0.15, green: 0.17, blue: 0.2)).frame(width: 460, height: 360).offset(x: 960, y: 240)
      VStack(alignment: .leading, spacing: 12) { ForEach(0..<9, id: \.self) { i in Capsule().fill(Color.black.opacity(0.16)).frame(width: CGFloat([420, 380, 500, 300, 460, 340, 520, 260, 400][i]), height: 9) } }.offset(x: 150, y: 190)
      Color.black.opacity(0.42).frame(width: W, height: p.bar)
      Text("Master    File    Edit    View    Window    Help").font(.system(size: 13, weight: .medium)).foregroundColor(.white.opacity(0.9)).offset(x: 18, y: (p.bar - 16) / 2)
      if p.notch { OrbitMorphShape(top: 0, bottom: 11).fill(Color.black).frame(width: 186, height: p.bar).offset(x: W / 2 - 93) }
    }
    .frame(width: W, height: H, alignment: .topLeading)
  }
}
struct IslandStandIn: View {
  var p: Place
  @ObservedObject var look: OrbitIslandLook
  var opacity: Double
  var bubble: OrbitBubbleModel
  var dock: C.BubblePlace?
  var body: some View {
    let row = HStack(spacing: 8) {
      Circle().stroke(Color.white.opacity(0.85), lineWidth: 1.6).frame(width: p.notch ? 18 : 20, height: p.notch ? 18 : 20)
      Text("Write the launch notes and check the final screenshots").font(.system(size: p.notch ? 12 : 12.5, weight: .semibold)).foregroundColor(.white).lineLimit(1)
      Spacer(minLength: 4)
    }.padding(.horizontal, 12).padding(.leading, dock?.leadingSpace ?? 0).frame(height: p.rowH)
    Group {
      if p.notch {
        ZStack(alignment: .top) { NotchStandIn().fill(Color.black); VStack(spacing: 0) { Color.clear.frame(height: p.rowTop); row } }
          .overlay(alignment: .topLeading) { dockedOrb }
          .clipShape(NotchStandIn())
          .modifier(OrbitIslandFx(look: look, outline: NotchStandIn()))
      } else {
        ZStack { OrbitMorphShape(top: p.top, bottom: p.bottom).fill(Color.black); row }
          .overlay(alignment: .topLeading) { dockedOrb }
          .clipShape(OrbitMorphShape(top: p.top, bottom: p.bottom))
          .modifier(OrbitIslandFx(look: look, outline: OrbitMorphShape(top: p.top, bottom: p.bottom)))
      }
    }
    .frame(width: p.island.width, height: p.island.height)
    .opacity(opacity)
  }
  @ViewBuilder var dockedOrb: some View {
    if let dock {
      OrbitBubbleHost(m: bubble, diameter: dock.d).frame(width: dock.d, height: dock.d)
        .offset(x: dock.rect.minX - p.island.minX, y: dock.rect.minY - p.island.minY)
    }
  }
}

// ---------- one screen: the desktop, the island with its Orb, and the animation stage ----------
final class Rig {
  let p: Place
  var scene = C.Scene()
  let look = OrbitIslandLook()
  let bubble = OrbitBubbleModel()
  let stage = OrbitStageModel()
  var orbLook = OrbitOrbLook()
  var place: C.BubblePlace?
  var bubbleOn = false               // the bubble is visible inside the island
  var stageRect = CGRect.zero        // the stage's window (zero: tucked away)
  var islandAlpha = 1.0              // the real island under the stage (buzzOut)
  var time = 0.0
  var pull: (x: Double, y: Double) = (0, 0)
  var pulled = false
  init(_ p: Place) {
    self.p = p
    orbLook.counts = OrbitCounts(working: 2, done: 1, need: 1); orbLook.state = .need
    bubble.look = orbLook; stage.look = orbLook
    bubble.at = 0; bubble.still = true
    stage.panel.still = true
  }
  var screen: CGRect { CGRect(x: 0, y: 0, width: W, height: H) }
  func findPlace() -> C.BubblePlace? {
    C.bubble(in: CGRect(x: p.island.minX, y: p.island.minY + p.rowTop, width: p.island.width, height: p.rowH), padding: 12)
  }
  var bubbleBox: CGRect { place?.rect.insetBy(dx: -10, dy: -10) ?? .zero }
  func publish() {
    look.set(scene.fx)
    bubble.scale = scene.bubble.scale; bubble.alpha = scene.bubble.alpha
    if let a = scene.absorb { stage.absorb = OrbitAbsorbFrame(a, origin: stageRect.origin) }
    if stage.pull != nil, let pl = place {
      stage.pull = OrbitPullFrame(rest: CGPoint(x: pl.centre.x - stageRect.minX, y: pl.centre.y - stageRect.minY), offset: CGSize(width: scene.bubble.px.x, height: scene.bubble.py.x), d: pl.d, scale: max(0.2, scene.bubble.scale))
    }
    if stage.settings { stage.m = scene.bloomValue }
  }
  /// One frame on, as OrbitIslandHub.frame does it. Returns what happened.
  @discardableResult func step() -> [C.Scene.Event] {
    let ev = scene.step(dt, anchor: place?.centre)
    for e in ev {
      switch e {
      case .absorbed: bubble.orb = true
      case .absorbOver: stage.absorb = nil; if stage.pull == nil && !stage.settings { stageRect = .zero }
      case .released: stage.pull = nil; bubble.drawn = true; pulled = false; pull = (0, 0); bubbleOn = false; if !stage.settings && stage.absorb == nil { stageRect = .zero }
      default: break
      }
    }
    time += dt
    bubble.at = time
    publish()
    return ev
  }
  var view: some View {
    ZStack(alignment: .topLeading) {
      Desk(p: p)
      IslandStandIn(p: p, look: look, opacity: islandAlpha, bubble: bubble, dock: bubbleOn ? place : nil).offset(x: p.island.minX, y: p.island.minY)
      if stageRect.width > 1 { OrbitStageView(m: stage).frame(width: stageRect.width, height: stageRect.height).clipped().offset(x: stageRect.minX, y: stageRect.minY) }
    }
    .frame(width: W, height: H, alignment: .topLeading)
    .environment(\.colorScheme, .dark)
  }
}

// ---------- bitmaps ----------
struct Bitmap {
  let w: Int, h: Int
  var px: [UInt8]
  func at(_ x: Int, _ y: Int) -> (Int, Int, Int) { let i = (y * w + x) * 4; return (Int(px[i]), Int(px[i + 1]), Int(px[i + 2])) }
}
@MainActor func shot<V: View>(_ v: V, scale: CGFloat = 1, size: CGSize = CGSize(width: W, height: H)) -> Bitmap {
  let host = NSHostingView(rootView: v)
  host.frame = NSRect(origin: .zero, size: size)
  host.layoutSubtreeIfNeeded()
  let pw = Int(size.width * scale), ph = Int(size.height * scale)
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pw, pixelsHigh: ph, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: pw * 4, bitsPerPixel: 32)!
  rep.size = size
  host.cacheDisplay(in: host.bounds, to: rep)
  return Bitmap(w: pw, h: ph, px: Array(UnsafeBufferPointer(start: rep.bitmapData!, count: pw * ph * 4)))
}
func cgImage(_ b: Bitmap) -> CGImage {
  let data = CFDataCreate(nil, b.px, b.px.count)!
  return CGImage(width: b.w, height: b.h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: b.w * 4, space: CGColorSpaceCreateDeviceRGB(),
                 bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue), provider: CGDataProvider(data: data)!, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
}
func save(_ b: Bitmap, _ name: String, crop: CGRect? = nil, scale: CGFloat = 1) {
  var img = cgImage(b)
  if let c = crop { img = img.cropping(to: CGRect(x: c.minX * scale, y: c.minY * scale, width: c.width * scale, height: c.height * scale).integral) ?? img }
  let url = out.appendingPathComponent(name + ".png")
  guard let d = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else { return }
  CGImageDestinationAddImage(d, img, nil); CGImageDestinationFinalize(d)
}
func gif(_ frames: [Bitmap], _ name: String, crop: CGRect, delay: Double) {
  let url = out.appendingPathComponent(name + ".gif")
  guard let d = CGImageDestinationCreateWithURL(url as CFURL, UTType.gif.identifier as CFString, frames.count, nil) else { return }
  CGImageDestinationSetProperties(d, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary)
  for f in frames { if let c = cgImage(f).cropping(to: crop.integral) { CGImageDestinationAddImage(d, c, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: delay]] as CFDictionary) } }
  CGImageDestinationFinalize(d)
}
/// Pixels that differ between two frames, counted inside and outside the allowed area (also marked in `seen` when given).
func diff(_ a: Bitmap, _ b: Bitmap, allowed: [CGRect], seen: inout [Bool]) -> (inside: Int, outside: Int) {
  var ins = 0, outs = 0
  let rects = allowed.map { $0.integral }
  a.px.withUnsafeBufferPointer { pa in b.px.withUnsafeBufferPointer { pb in
    for y in 0..<a.h {
      let row = y * a.w * 4
      if memcmp(pa.baseAddress! + row, pb.baseAddress! + row, a.w * 4) == 0 { continue }
      for x in 0..<a.w {
        let i = row + x * 4
        if pa[i] != pb[i] || pa[i + 1] != pb[i + 1] || pa[i + 2] != pb[i + 2] {
          seen[y * a.w + x] = true
          if rects.contains(where: { CGFloat(x) >= $0.minX && CGFloat(x) < $0.maxX && CGFloat(y) >= $0.minY && CGFloat(y) < $0.maxY }) { ins += 1 } else { outs += 1 }
        }
      }
    }
  } }
  return (ins, outs)
}
/// Every pixel that ever changed in red over the dimmed first frame, the allowed area outlined in blue.
func changedMap(_ base: Bitmap, _ seen: [Bool], allowed: [CGRect], _ name: String) {
  var o = base
  for i in 0..<(base.w * base.h) {
    if seen[i] { o.px[i * 4] = 255; o.px[i * 4 + 1] = 40; o.px[i * 4 + 2] = 40 } else { for c in 0..<3 { o.px[i * 4 + c] = UInt8(Int(base.px[i * 4 + c]) * 45 / 100) } }
  }
  for r in allowed.map({ $0.integral.intersection(CGRect(x: 0, y: 0, width: base.w, height: base.h)) }) where r.width > 1 {
    for x in Int(r.minX)..<Int(r.maxX) { for y in [Int(r.minY), Int(r.maxY) - 1] { let i = (y * base.w + x) * 4; o.px[i] = 60; o.px[i + 1] = 140; o.px[i + 2] = 255 } }
    for y in Int(r.minY)..<Int(r.maxY) { for x in [Int(r.minX), Int(r.maxX) - 1] { let i = (y * base.w + x) * 4; o.px[i] = 60; o.px[i + 1] = 140; o.px[i + 2] = 255 } }
  }
  save(o, name)
}
func same(_ a: Bitmap, _ b: Bitmap) -> Int { var s = [Bool](repeating: false, count: a.w * a.h); let d = diff(a, b, allowed: [], seen: &s); return d.outside }
func ms(_ t: Double) -> String { String(format: "%04dms", Int((t * 1000).rounded())) }

/// Runs `body` frame by frame (it steps the rig and says when it is over), saving the frames at `keep` (seconds) and comparing
/// every frame with `before`.
@MainActor func run(_ r: Rig, _ label: String, before: Bitmap, allowed: [CGRect], keep: [Double], crop: CGRect, max: Double = 5, gifName: String? = nil, body: (Int) -> Bool) -> (last: Bitmap, outside: Int, frames: Int) {
  var seen = [Bool](repeating: false, count: before.w * before.h), outside = 0, i = 0, last = before, kept = Set<Int>(), gifs: [Bitmap] = []
  let t0 = r.time
  while Double(i) * dt <= max {
    let over = body(i)
    let b = shot(r.view)
    outside += diff(before, b, allowed: allowed, seen: &seen).outside
    let t = r.time - t0
    for (n, k) in keep.enumerated() where !kept.contains(n) && t + 1e-9 >= k { kept.insert(n); save(b, "\(label)-\(ms(k))", crop: crop) }
    if gifName != nil, i % 2 == 0 { gifs.append(b) }
    last = b; i += 1
    if over { break }
  }
  changedMap(before, seen, allowed: allowed, "\(label)-every-changed-pixel")
  if let g = gifName { gif(gifs, g, crop: crop, delay: 1.0 / 30) }
  return (last, outside, i)
}

// ---------- the runs ----------
@MainActor func proofs(_ p: Place) {
  let n = p.name
  let top = CGRect(x: 380, y: 0, width: 760, height: 300)            // the crop the island's own runs are saved in
  let reach = C.islandReach(p.island)
  let r = Rig(p)
  let desk = shot(r.view)
  save(desk, "\(n)-0-desktop", crop: top)

  // 1. the orb comes near: the island opens up and shows its ring, then lets go
  r.scene.fx.hover(1, side: 0.6); var back = false
  var res = run(r, "\(n)-1-hover", before: desk, allowed: [reach], keep: [0, 0.05, 0.1, 0.2, 0.4, 0.75, 0.8, 0.9, 1.1], crop: top, gifName: "\(n)-1-hover") { i in
    if i == 45, !back { back = true; r.scene.fx.hover(0) }
    r.step(); return back && r.scene.rest
  }
  check("\(n): dock hover: nothing changes outside the island's own area", res.outside == 0, "\(res.frames) frames, outside \(res.outside)")
  check("\(n): dock hover: afterwards the screen is the desktop again, pixel for pixel", same(desk, res.last) == 0)
  for q in [0.25, 0.5, 0.75, 1.0] {
    r.scene.fx.hover(q, side: -0.8); for _ in 0..<120 { r.step() }
    save(shot(r.view), "\(n)-1-hover-near-\(Int(q * 100))", crop: top)
  }
  r.scene.fx.hover(0); for _ in 0..<120 { r.step() }

  // 2. the orb is dropped on the island and melts into its slot
  r.scene.fx.hover(1, side: 0.3); for _ in 0..<60 { r.step() }
  let held = shot(r.view)
  save(held, "\(n)-2-absorb-before-orb-held-over-the-island", crop: top)
  let from = CGPoint(x: p.island.midX + 34, y: p.island.maxY + 52)
  r.place = r.findPlace(); r.bubbleOn = true; r.bubble.orb = false
  let pl = r.place!
  r.bubble.fill = .black
  r.stageRect = C.Absorb.area(from: from, anchor: pl.centre, orbSize: 56).intersection(r.screen).integral
  r.stage.size = r.stageRect.size; r.stage.shown = 1
  r.scene.fx.hover(0); r.scene.bubble.set(false); r.scene.bubble.show(true)
  r.scene.startAbsorb(from: from, anchor: pl.centre, orbSize: 56, blobSize: Double(C.blobSize(bubble: pl.d)))
  r.publish()
  var arrived = -1.0
  let absorbAllowed = [reach, r.stageRect, r.bubbleBox]
  res = run(r, "\(n)-2-absorb", before: desk, allowed: absorbAllowed, keep: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.6, 0.7, 0.9, 1.2], crop: top, gifName: "\(n)-2-absorb") { i in
    let t = Double(i) * dt
    if r.step().contains(.absorbed) { arrived = t }
    return r.scene.rest
  }
  check("\(n): absorb: nothing changes outside the orb's path, the island and the blob", res.outside == 0, "\(res.frames) frames, in the island \(String(format: "%.2f", arrived)) s after the drop, outside \(res.outside)")
  check("\(n): absorb: it ends with the stage gone and the orb inside the island", r.stageRect == .zero && r.bubble.orb && r.scene.rest && abs(r.bubble.scale - 1) < 0.001)
  let dockedNeed = shot(r.view)
  check("\(n): docked: inserting the orb and shifting the task changes pixels only inside the island", { var s = [Bool](repeating: false, count: desk.w * desk.h); let d = diff(desk, dockedNeed, allowed: [p.island], seen: &s); return d.outside == 0 && d.inside > 0 }())

  // 3. the docked blob in each state (the worst state colours it), drawn large
  let zoom = CGRect(x: pl.centre.x - 60, y: max(0, pl.centre.y - 42), width: 240, height: 84)
  for (name, st, counts) in [("need", C.State?.some(.need), OrbitCounts(working: 2, done: 1, need: 1)), ("working", .working, OrbitCounts(working: 2, done: 1, need: 0)),
                             ("done", .done, OrbitCounts(working: 0, done: 3, need: 0)), ("no-chats", nil, OrbitCounts())] {
    r.orbLook.state = st; r.orbLook.counts = counts; r.bubble.look = r.orbLook
    save(shot(r.view), "\(n)-3-docked-\(name)", crop: top)
    save(shot(r.view, scale: 4), "\(n)-3-docked-\(name)-large", crop: zoom, scale: 4)
  }
  r.orbLook.state = .need; r.orbLook.counts = OrbitCounts(working: 2, done: 1, need: 1); r.bubble.look = r.orbLook; r.stage.look = r.orbLook
  r.bubble.at = 0.9
  let beatLow = shot(r.view)
  check("\(n): docked: the dot's slow beat changes only the blob's own box", { var s = [Bool](repeating: false, count: desk.w * desk.h); let d = diff(dockedNeed, beatLow, allowed: [r.bubbleBox], seen: &s); return d.outside == 0 && d.inside > 0 }())

  // 4. a click on the blob: the island squeezes, then lets the orb go (the orb view flies it from the blob's centre)
  let launchAllowed = [reach, r.bubbleBox]
  r.scene.startLaunch(.click); var releasedAt = -1.0
  res = run(r, "\(n)-4-launch-click", before: desk, allowed: launchAllowed, keep: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.6], crop: top, gifName: "\(n)-4-launch-click") { i in
    if r.step().contains(.released) { releasedAt = Double(i) * dt }
    return r.scene.rest
  }
  check("\(n): launch: nothing changes outside the island and the blob", res.outside == 0, "\(res.frames) frames, let go at \(String(format: "%.2f", releasedAt)) s")
  check("\(n): launch: afterwards the screen is the desktop again, pixel for pixel", same(desk, res.last) == 0)

  // 5. the first run: the blob buds, the island squeezes, swells and pops
  r.place = r.findPlace(); r.bubbleOn = true; r.bubble.orb = true
  r.scene.bubble.set(false); r.scene.bubble.show(true)
  r.scene.startLaunch(.first); releasedAt = -1
  res = run(r, "\(n)-5-pop-out", before: desk, allowed: launchAllowed, keep: [0, 0.1, 0.2, 0.3, 0.35, 0.4, 0.5, 0.58, 0.62, 0.67, 0.75, 0.9, 1.2], crop: top, gifName: "\(n)-5-pop-out") { i in
    if r.step().contains(.released) { releasedAt = Double(i) * dt }
    return r.scene.rest
  }
  check("\(n): first run pop out: nothing changes outside the island and the blob", res.outside == 0, "\(res.frames) frames, pop at \(String(format: "%.2f", releasedAt)) s")
  check("\(n): first run pop out: afterwards the screen is the desktop again, pixel for pixel", same(desk, res.last) == 0)

  // 6. the blob dragged out. With the orb view listening (onBlobDrag) the orb is out and under the pointer the moment the drag
  //    starts: the island's side of that is the leave below (6b). With nobody listening the blob stretches after the pointer and
  //    the island draws in; let go and answered with launch, it leaves at once (6); not answered, it springs back.
  func dock() {
    r.place = r.findPlace(); r.bubbleOn = true; r.bubble.orb = true; r.bubble.drawn = true
    r.scene.stop(bubbleOn: true); r.publish(); r.bubble.at = 0
  }
  dock()
  let pullArea = CGRect(x: pl.centre.x - 120, y: pl.centre.y - 120, width: 240, height: 240).intersection(r.screen).integral
  func drag(_ i: Int) {
    let k = min(1.0, Double(i) / 24), dx = -30 * k, dy = 110 * k          // the pointer goes down and a little left over 0.4 s
    if !r.pulled, hypot(dx, dy) > C.dragStart {
      r.pulled = true; r.stageRect = pullArea; r.stage.size = pullArea.size; r.stage.shown = 1
      r.stage.pull = OrbitPullFrame(rest: .zero, offset: .zero, d: pl.d, scale: 1); r.bubble.drawn = false
    }
    if r.pulled { r.pull = C.pull(dx, dy); r.scene.bubble.pull(r.pull.x, r.pull.y); r.scene.fx.pulled(C.pullSqueeze(dx, dy), side: -1) }
  }
  res = run(r, "\(n)-6-drag-out", before: desk, allowed: [reach, r.bubbleBox, pullArea], keep: [0, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.55, 0.6, 0.8], crop: top, gifName: "\(n)-6-drag-out") { i in
    if i <= 30 { drag(i) } else if i == 31 { r.scene.startLaunch(.drag) }
    r.step(); return i > 31 && r.scene.rest
  }
  check("\(n): drag out: nothing changes outside the island, the blob and the pull's small stage", res.outside == 0, "\(res.frames) frames")
  check("\(n): drag out: afterwards the screen is the desktop again, pixel for pixel", same(desk, res.last) == 0 && r.stageRect == .zero)
  dock()
  let restDocked = shot(r.view)
  res = run(r, "\(n)-6-drag-let-go-springs-back", before: desk, allowed: [reach, r.bubbleBox, pullArea], keep: [0.3, 0.45, 0.5, 0.55, 0.65, 0.9], crop: top) { i in
    if i <= 24 { drag(i) } else if i == 25 { r.pulled = false; r.pull = (0, 0); r.scene.bubble.back(); r.scene.fx.ease() }
    r.step()
    if i > 25, r.scene.rest { r.stage.pull = nil; r.bubble.drawn = true; r.stageRect = .zero; return true }
    return false
  }
  r.bubble.at = 0
  check("\(n): a pull nobody takes springs back: the docked blob exactly as before", same(restDocked, shot(r.view)) == 0, "\(res.frames) frames, outside \(res.outside)")
  dock()
  r.scene.startLaunch(.drag)
  res = run(r, "\(n)-6b-drag-out-passed-on", before: desk, allowed: launchAllowed, keep: [0, 0.05, 0.1, 0.17, 0.22, 0.3, 0.45], crop: top) { _ in r.step(); return r.scene.rest }
  check("\(n): drag out passed on: the blob is gone at once, the island squeezes and springs back, nothing else changes", res.outside == 0 && same(desk, res.last) == 0, "\(res.frames) frames")
  r.bubbleOn = false; r.place = nil; r.scene.stop(bubbleOn: false); r.publish()

  // 7. settings: the island morphs into the centred panel, and bounces back into the island
  let zone = C.zoneBottom(island: p.island, screen: r.screen.size, menuBar: p.bar)
  let pm = r.stage.panel
  func measuredPanel(in visible: CGRect = CGRect(x: 0, y: 0, width: W, height: H)) -> CGRect {
    let height = OrbitSettingsView.contentHeight(pm, width: C.panelWidth(in: visible))
    return C.panelRect(visible: visible, zoneBottom: zone, contentHeight: height)
  }
  let panel = measuredPanel()
  let g = C.Morph(island: p.island, panel: panel, fromTop: p.top, fromBottom: p.bottom)
  let area = C.morphArea(g).intersection(r.screen).integral
  let full = CGRect(x: 300, y: 0, width: 912, height: 760)
  func openRun(dims: Bool, label: String, keep: [Double], gifName: String?) -> (Bitmap, Int, Int, [Bitmap]) {
    r.stageRect = r.screen; r.stage.size = r.screen.size; r.stage.morph = g; r.stage.fill = .black; r.stage.dims = dims
    r.stage.settings = true; r.stage.m = 0; r.stage.shown = 0; r.scene.jumpBloom(open: false)
    r.stage.panel.p = C.Prefs(); r.stage.panel.tab = 0; r.stage.panel.custom = nil
    var samples: [Bitmap] = []
    let hand = Int((0.1 / dt).rounded())      // the 0.1 s hand over: the stage's shape fades in over the island as the island fades out
    let x = run(r, label, before: desk, allowed: dims ? [r.screen] : [area, reach], keep: keep, crop: full, gifName: gifName) { i in
      if i < hand { let a = Double(i + 1) / Double(hand), e = 1 - (1 - a) * (1 - a); r.stage.shown = e; r.islandAlpha = 1 - e; r.time += dt; return false }
      if i == hand { r.stage.shown = 1; r.islandAlpha = 0; r.scene.openBloom() }
      r.step()
      if dims, [hand + 6, hand + 14, hand + 26, hand + 50].contains(i) { samples.append(shot(r.view)) }
      return r.scene.bloomPhase == .open
    }
    return (x.last, x.outside, x.frames, samples)
  }
  let o1 = openRun(dims: false, label: "\(n)-7-settings-open-no-dim", keep: [], gifName: nil)
  check("\(n): settings open (dim left out): nothing changes outside the bloom's area", o1.1 == 0, "\(o1.2) frames, outside \(o1.1)")
  r.stage.settings = false; r.stageRect = .zero; r.islandAlpha = 1; r.scene.stop(bubbleOn: false); r.publish()
  let o2 = openRun(dims: true, label: "\(n)-7-settings-open", keep: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.8, 1.0], gifName: "\(n)-7-settings-open")
  // with the dim: outside the bloom's area every pixel is the desktop under one even dim (never a box, a band or a stray shape)
  var uneven = 0
  for b in o2.3 + [o2.0] {
    var ref: Double?
    for y in stride(from: 0, to: b.h, by: 3) { for x in stride(from: 0, to: b.w, by: 3) where !area.contains(CGPoint(x: x, y: y)) && !reach.contains(CGPoint(x: x, y: y)) {
      let d = desk.at(x, y), v = b.at(x, y)
      guard d.0 > 60 else { continue }                           // bright enough to measure the dim on
      let k = Double(v.0 - 6) / Double(d.0 - 6)                    // v = d * k + 6 * (1 - k)
      if ref == nil { ref = k }
      if abs(k - ref!) > 0.03 { uneven += 1 }
    } }
  }
  check("\(n): settings open: outside the bloom's area the screen only dims, evenly", uneven == 0, "\(o2.2) frames, \(o2.3.count + 1) frames measured, uneven pixels \(uneven)")
  let openLook = o2.0
  save(openLook, "\(n)-8-settings-look", crop: full)
  save(shot(r.view, scale: 2), "\(n)-8-settings-look-large", crop: panel.insetBy(dx: -24, dy: -24), scale: 2)
  var lastDiff = ""
  /// A change in the panel: pixels change inside the panel, nothing at all changes outside the bloom's area, and between the two
  /// (the panel's own soft shadow, redrawn with it) no pixel moves by more than one level out of 255.
  func inPanelOnly(_ a: Bitmap, _ b: Bitmap) -> Bool {
    var s = [Bool](repeating: false, count: a.w * a.h)
    let d = diff(a, b, allowed: [area], seen: &s)
    var inPanel = 0, shadow = 0, worst = 0
    for y in 0..<a.h { for x in 0..<a.w where s[y * a.w + x] {
      if panel.contains(CGPoint(x: x, y: y)) { inPanel += 1 } else {
        shadow += 1
        let u = a.at(x, y), v = b.at(x, y)
        worst = max(worst, abs(u.0 - v.0), abs(u.1 - v.1), abs(u.2 - v.2))
      }
    } }
    lastDiff = "in the panel \(inPanel), in its shadow \(shadow) by at most \(worst) of 255, outside \(d.outside)"
    return d.outside == 0 && inPanel > 0 && worst <= 1
  }
  var heard: [C.Prefs] = []
  pm.changed = { heard.append($0) }
  var soundRequests = 0
  pm.click = { if pm.p.sound { soundRequests += 1 } }
  pm.toggleSound(); pm.toggleSound()
  check("\(n): Sound starts on (1.89: dock and undock only), turns off and on again, and the switch's own click is never heard",
        heard.map(\.sound) == [false, true] && soundRequests == 1 && !C.plays(.click))
  pm.click = {}
  heard = []
  pm.toggleCustom(.done); pm.hue = 200; pm.lit = 62; pm.slide(.done)
  let customPanel = measuredPanel()
  let custom = shot(r.view)
  save(custom, "\(n)-8-settings-custom-colour", crop: full)
  check("\(n): settings: a custom colour changes only the panel, and is heard at once", inPanelOnly(openLook, custom) && heard.last?.done == C.hslToHex(200, 90, 62), lastDiff)
  check("\(n): custom colour sliders increase the measured height", customPanel.height > panel.height + 60, "\(panel.height) to \(customPanel.height) pt")
  pm.pick(.need, C.presets(.need)[2]); pm.edit { $0.size = 80; $0.branch = 180 }; pm.edit { $0.enabled = false }
  let off = shot(r.view)
  save(off, "\(n)-8-settings-switched-off-bigger-sizes", crop: full)
  check("\(n): settings: presets, sliders and the switch change only the panel, each heard at once", inPanelOnly(custom, off) && heard.count == 4 && heard.last?.enabled == false && heard.last?.size == 80 && heard.last?.need == C.presets(.need)[2], lastDiff)
  pm.reset(); pm.edit { $0.enabled = true }
  check("\(n): settings: Reset to defaults brings the first picture back exactly", same(openLook, shot(r.view)) == 0 && heard.last == C.Prefs())
  pm.tab = 1
  let layoutPanel = measuredPanel()
  r.stage.morph.panel = layoutPanel
  let layout = shot(r.view)
  save(layout, "\(n)-8-settings-layout", crop: full)
  save(shot(r.view, scale: 2), "\(n)-8-settings-layout-large", crop: layoutPanel.insetBy(dx: -24, dy: -24), scale: 2)
  pm.pickLayout(.ring)
  let ring = shot(r.view)
  save(ring, "\(n)-8-settings-layout-ring-picked", crop: full)
  var ringDiff = [Bool](repeating: false, count: ring.w * ring.h)
  let rd = diff(layout, ring, allowed: [layoutPanel.insetBy(dx: -60, dy: -60)], seen: &ringDiff)
  check("\(n): the Layout tab has its own height, and Ring is heard at once", layoutPanel.height != panel.height
        && same(layout, ring) > 0 && rd.outside == 0 && heard.last?.layout == .ring, "Colours \(panel.height), Layout \(layoutPanel.height) pt")
  let short = CGRect(x: 0, y: 0, width: 500, height: 400)
  let limited = measuredPanel(in: short)
  check("\(n): on a short screen the Layout pane overflows into its scroll view", limited.maxY <= short.maxY - 14
        && OrbitSettingsView.contentHeight(pm, width: limited.width) > limited.height, "Layout capped at \(limited.height) pt")
  pm.edit { $0.layout = .branches }; pm.tab = 0
  r.stage.morph.panel = panel
  // back into the island (Escape, a click outside, Done), then the island's own landing bounce
  r.scene.closeBloom(); var landedAt = -1.0
  res = run(r, "\(n)-9-settings-close", before: desk, allowed: [r.screen], keep: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.8], crop: full, gifName: "\(n)-9-settings-close") { i in
    if r.step().contains(.bloomClosed) { landedAt = Double(i) * dt; r.stage.settings = false; r.stageRect = .zero; r.islandAlpha = 1 }
    return landedAt >= 0 && r.scene.rest
  }
  check("\(n): settings close: it lands in the island, the island bounces, and the screen is the desktop again, pixel for pixel", landedAt > 0.2 && landedAt < 0.8 && same(desk, res.last) == 0, "\(res.frames) frames, in the island at \(String(format: "%.2f", landedAt)) s")
  r.stage.dims = false; r.stageRect = r.screen; r.stage.settings = true; r.islandAlpha = 0; r.scene.jumpBloom(open: true); r.publish(); r.scene.closeBloom(); landedAt = -1
  res = run(r, "\(n)-9-settings-close-no-dim", before: desk, allowed: [area, reach], keep: [], crop: full) { i in
    if r.step().contains(.bloomClosed) { landedAt = Double(i) * dt; r.stage.settings = false; r.stageRect = .zero; r.islandAlpha = 1 }
    return landedAt >= 0 && r.scene.rest
  }
  check("\(n): settings close (dim left out): nothing changes outside the bloom's area and the island's", res.outside == 0, "\(res.frames) frames, outside \(res.outside)")
}

// ---------- O14: the chats row at the foot of the open island, and the list it opens into ----------
struct OpenIslandStandIn: View {
  var p: Place
  @ObservedObject var chats: OrbitChatsModel
  var list: Bool
  static func height(_ p: Place, _ chats: OrbitChatsModel, list: Bool) -> CGFloat {
    (p.notch ? p.bar : 0) + (list ? C.listHeight(chats: chats.chats.count) : 18 + 42 + C.rowExtra(on: chats.on, chats: chats.chats.count))
  }
  var body: some View {
    ZStack(alignment: .top) {
      if p.notch { NotchStandIn(neck: 186, neckH: p.bar, radius: 24).fill(Color.black) } else { OrbitMorphShape(top: 24, bottom: 24).fill(Color.black) }
      VStack(alignment: .leading, spacing: 8) {
        if p.notch { Color.clear.frame(height: p.bar - 8) }
        if list { OrbitChatsList(m: chats, at: 0.1) } else {
          HStack(spacing: 11) {
            Circle().stroke(Color.white.opacity(0.85), lineWidth: 1.6).frame(width: 24, height: 24)
            Text("Write the launch notes").font(.system(size: 13.5, weight: .semibold)).foregroundColor(.white)
            Spacer(minLength: 0)
          }.frame(height: 34)
          if chats.rowShown { OrbitChatsRow(m: chats, open: false) }   // as OrbitIslandRow does in the real island: nothing with the orb off or no chat
        }
      }
      .padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 10)
    }
    .frame(width: 400, height: OpenIslandStandIn.height(p, chats, list: list), alignment: .top)
    .environment(\.colorScheme, .dark)
  }
}
@MainActor func chatsProofs(_ p: Place) {
  let n = p.name, crop = CGRect(x: 380, y: 0, width: 760, height: 320)
  let m = OrbitChatsModel()
  m.still = true
  var closed: [String] = [], opened: [String] = [], toggles = 0
  m.close = { closed.append($0) }; m.open = { opened.append($0) }; m.toggle = { toggles += 1 }
  func view(list: Bool) -> some View {
    ZStack(alignment: .topLeading) {
      Desk(p: p)
      OpenIslandStandIn(p: p, chats: m, list: list).offset(x: W / 2 - 200, y: p.island.minY)
    }.frame(width: W, height: H, alignment: .topLeading)
  }
  let none = shot(view(list: false))
  save(none, "\(n)-10-open-island-no-chats-no-row", crop: crop)
  m.chats = [C.Chat(id: "a", title: "Landing page redesign", source: "claude", state: .working), C.Chat(id: "b", title: "Fix sync bug", source: "codex", state: .need),
             C.Chat(id: "c", title: "Research pricing", source: "orca", state: .done), C.Chat(id: "d", title: "Write proposal", source: "claude", state: .working)]
  let row = shot(view(list: false))
  save(row, "\(n)-10-open-island-chats-row", crop: crop)
  save(shot(view(list: false), scale: 2), "\(n)-10-open-island-chats-row-large", crop: CGRect(x: W / 2 - 220, y: p.island.minY, width: 440, height: OpenIslandStandIn.height(p, m, list: false) + 20), scale: 2)
  let list = shot(view(list: true))
  save(list, "\(n)-10-open-island-chats-list", crop: crop)
  save(shot(view(list: true), scale: 2), "\(n)-10-open-island-chats-list-large", crop: CGRect(x: W / 2 - 220, y: p.island.minY, width: 440, height: OpenIslandStandIn.height(p, m, list: true) + 20), scale: 2)
  let islandBox = CGRect(x: W / 2 - 200, y: p.island.minY, width: 400, height: OpenIslandStandIn.height(p, m, list: true))
  var s = [Bool](repeating: false, count: none.w * none.h)
  let d1 = diff(none, row, allowed: [islandBox], seen: &s), d2 = diff(row, list, allowed: [islandBox], seen: &s)
  check("\(n): the chats row and the list change only the open island itself", d1.outside == 0 && d1.inside > 0 && d2.outside == 0 && d2.inside > 0, "row \(d1.inside) pixels, list \(d2.inside) pixels, outside 0")
  check("\(n): the list fits the island's window (270 points high) with four chats", OpenIslandStandIn.height(p, m, list: true) <= 270)
  m.chats += [C.Chat(id: "e", title: "Refactor island", source: "codex", state: .working), C.Chat(id: "f", title: "Plan onboarding emails", source: "orca", state: .done), C.Chat(id: "g", title: "Tidy settings copy", source: "terminal", state: .need)]
  save(shot(view(list: true)), "\(n)-10-open-island-chats-list-seven-chats-four-show", crop: crop)
  check("\(n): seven chats: the list is no taller than with four (the rest scroll)", OpenIslandStandIn.height(p, m, list: true) == islandBox.height)
  m.on = false
  check("\(n): the Dynamic Orb switched off: the open island is exactly as with no chats (no row)", same(none, shot(view(list: false))) == 0)
}

// ---------- the sounds, written out, never played (the app makes the same tones with Sfx.wav) ----------
func wav(_ tones: [C.Tone]) -> Data {
  let sr = 44100.0, total = (tones.map { $0.at + $0.dur }.max() ?? 0.05) + 0.02, n = Int(total * sr)
  var buf = [Double](repeating: 0, count: n), seed: UInt64 = 99
  func rnd() -> Double { seed = seed &* 6364136223846793005 &+ 1442695040888963407; return Double((seed >> 33) & 0x7fffffff) / Double(0x40000000) - 1 }
  for t in tones {
    var phase = 0.0, low = 0.0, band = 0.0
    let start = Int(t.at * sr), len = Int(t.dur * sr)
    for i in 0..<len where start + i < n {
      let x = Double(i) / sr, f = t.to.map { t.f * pow($0 / t.f, x / t.dur) } ?? t.f
      phase += f / sr
      let p = phase - floor(phase), w: Double
      if t.wave == 3 { let k = 2 * sin(.pi * min(f, sr / 6) / sr); low += k * band; let high = rnd() - low - 1.1 * band; band += k * high; w = band * 2.2 }
      else { w = t.wave == 0 ? sin(2 * .pi * p) : 4 * abs(p - 0.5) - 1 }
      let attack = t.wave == 3 ? t.dur * 0.35 : 0.004
      buf[start + i] += w * (x < attack ? x / attack : exp(-6.9 * (x - attack) / max(0.001, t.dur - attack))) * t.peak
    }
  }
  var d = Data()
  func u32(_ v: UInt32) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }
  func u16(_ v: UInt16) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }
  d.append(contentsOf: Array("RIFF".utf8)); u32(UInt32(36 + n * 2)); d.append(contentsOf: Array("WAVE".utf8))
  d.append(contentsOf: Array("fmt ".utf8)); u32(16); u16(1); u16(1); u32(44100); u32(88200); u16(2); u16(16)
  d.append(contentsOf: Array("data".utf8)); u32(UInt32(n * 2))
  for v in buf { u16(UInt16(bitPattern: Int16(max(-1, min(1, v)) * 32767))) }
  return d
}

MainActor.assumeIsolated {
  _ = NSApplication.shared
  NSApp.setActivationPolicy(.prohibited)   // never in the Dock, never active, no window
  let only = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : ""
  for p in places where only.isEmpty || only == p.name { proofs(p); chatsProofs(p) }
  for s in C.Sound.allCases { try? wav(C.tones(s)).write(to: out.appendingPathComponent("sound-\(s.rawValue).wav")) }
  check("no window was ever made", NSApp.windows.isEmpty)
}
say("\(checks - failures)/\(checks) frame checks passed")
try? lines.joined(separator: "\n").write(to: out.appendingPathComponent("frames.log"), atomically: true, encoding: .utf8)
exit(failures == 0 ? 0 : 1)
