import AppKit
import SwiftUI
import ImageIO
import UniformTypeIdentifiers
// Run: bash tests/restart-notice-frames.sh <out folder>. Frame proofs for the Master 1.89 restart notice, drawn OFFSCREEN only:
// no window is ever made, nothing is put on a screen, no sound is played, Master is never started, no helper is asked.
// What is drawn is the app's own code: the card (Sources/RestartNoticeView.swift), the check-in stage's morph and surface
// and the island's shape (lifted as they are from Sources/IslandCheckIn.swift and Sources/Island.swift by the .sh), and the
// numbers they run on (Sources/IslandCheckInCore.swift, Sources/RestartNoticeCore.swift), stepped 60 times a second on a
// fictional 1512 by 982 desktop, at a notch island and at a pill island (no notch).
// Four runs each: the card opening out of the island, the timer raised (18 hours to 24 hours, "Saving"), the save confirmed
// (the tick drawing in), and Close (back into the island). Every frame is compared with the still picture before the run:
// no pixel may change outside the animated area, and after each run the screen must be exactly the picture it should be.
// The island under the stage is a stand-in of the real sizes (the real IslandView needs the whole app).

typealias C = RestartNoticeCore
typealias L = RestartNoticeView.Layout
setvbuf(stdout, nil, _IONBF, 0)
let out = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : NSTemporaryDirectory() + "restart-notice-frames")
let only = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : ""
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
  var top: CGFloat          // its corners, as the stage is told them (IslandCheckIn.islandNow)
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
    p.addPath(IslandShape(top: 0, bottom: radius).path(in: CGRect(x: r.minX, y: r.minY + neckH, width: r.width, height: r.height - neckH)))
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
      if p.notch { IslandShape(top: 0, bottom: 11).fill(Color.black).frame(width: 186, height: p.bar).offset(x: W / 2 - 93) }
    }
    .frame(width: W, height: H, alignment: .topLeading)
  }
}
struct IslandStandIn: View {
  var p: Place
  var body: some View {
    let row = HStack(spacing: 8) {
      Circle().stroke(Color.white.opacity(0.85), lineWidth: 1.6).frame(width: p.notch ? 18 : 20, height: p.notch ? 18 : 20)
      Text("Write the launch notes").font(.system(size: p.notch ? 12 : 12.5, weight: .semibold)).foregroundColor(.white).lineLimit(1)
      Spacer(minLength: 4)
    }.padding(.horizontal, 12).frame(height: p.rowH)
    Group {
      if p.notch { ZStack(alignment: .top) { NotchStandIn().fill(Color.black); VStack(spacing: 0) { Color.clear.frame(height: p.rowTop); row } } }
      else { ZStack { IslandShape(top: p.top, bottom: p.bottom).fill(Color.black); row } }
    }
    .frame(width: p.island.width, height: p.island.height)
  }
}

// ---------- one screen: the desktop, the island and the stage, laid out as IslandCheckIn.open lays them ----------
final class Rig {
  let p: Place
  let stage = CheckInStage()
  let model = RestartNoticeModel()
  var islandAlpha = 1.0             // the real island under the stage (IslandModel.buzzOut fades it)
  var stageOn = false
  let stageRect: CGRect             // the stage's still window, top left origin
  let cardRect: CGRect              // the card at rest
  let morph: CheckInCore.Morph
  init(_ p: Place) {
    self.p = p
    let screen = CGRect(x: 0, y: 0, width: W, height: H)                                       // bottom left origin, as AppKit has it
    let islandScreen = CGRect(x: p.island.minX, y: H - p.island.maxY, width: p.island.width, height: p.island.height)
    let cardScreen = CheckInCore.middle(of: screen, size: C.cardSize)
    let st = CheckInCore.stage(island: islandScreen, card: cardScreen)
    morph = CheckInCore.Morph(from: CheckInCore.local(islandScreen, in: st), to: CheckInCore.local(cardScreen, in: st), fromTop: p.top, fromBottom: p.bottom)
    stageRect = CGRect(x: st.minX, y: H - st.maxY, width: st.width, height: st.height)
    cardRect = CGRect(x: cardScreen.minX, y: H - cardScreen.maxY, width: cardScreen.width, height: cardScreen.height)
    stage.size = st.size; stage.morph = morph; stage.t = 0; stage.shown = 0
    stage.content = AnyView(RestartNoticeView(m: model, longer: {}, shorter: {}, close: {}))
    model.line = C.line(app: "Master", locked: 64_804)
    model.when = "It happened at 03:12"
    model.valueFrom = C.plain(minutes: 1080); model.valueTo = C.plain(minutes: 1080); model.valueT = 1
    model.statusFrom = .hint; model.statusTo = .hint; model.statusT = 1
    model.canLonger = true; model.canShorter = false
  }
  var view: some View {
    ZStack(alignment: .topLeading) {
      Desk(p: p)
      IslandStandIn(p: p).opacity(islandAlpha).offset(x: p.island.minX, y: p.island.minY)
      if stageOn { CheckInStageView(m: stage).frame(width: stageRect.width, height: stageRect.height, alignment: .topLeading).offset(x: stageRect.minX, y: stageRect.minY) }
    }
    .frame(width: W, height: H, alignment: .topLeading)
    .clipped()
    .environment(\.colorScheme, .dark)
  }
  /// A strip of the card (RestartNoticeView.Layout) on the screen.
  func onScreen(_ r: CGRect) -> CGRect { r.offsetBy(dx: cardRect.minX, dy: cardRect.minY) }
  /// Everything the morph can touch between the island and the card, on the screen: every shape from island to card, the
  /// spring's small overshoot, and the room the stage's own window keeps around them for the card's soft shadow (56 points,
  /// CheckInCore.stage; the shadow's faintest tail reaches 48).
  static let shadowRoom: CGFloat = 56
  var morphArea: CGRect { morph.area(0, CheckInCore.maxOver, shadow: Rig.shadowRoom).offsetBy(dx: stageRect.minX, dy: stageRect.minY) }
}

// ---------- bitmaps ----------
struct Bitmap {
  let w: Int, h: Int
  var px: [UInt8]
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
func gif(_ frames: [Bitmap], _ name: String, crop: CGRect, delay: Double, holdLast: Double = 0.9) {
  let url = out.appendingPathComponent(name + ".gif")
  guard let d = CGImageDestinationCreateWithURL(url as CFURL, UTType.gif.identifier as CFString, frames.count, nil) else { return }
  CGImageDestinationSetProperties(d, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary)
  let box = crop.integral.intersection(CGRect(x: 0, y: 0, width: W, height: H))
  for (i, f) in frames.enumerated() {
    if let c = cgImage(f).cropping(to: box) { CGImageDestinationAddImage(d, c, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: i == frames.count - 1 ? holdLast : delay]] as CFDictionary) }
  }
  CGImageDestinationFinalize(d)
}
/// Pixels that differ between two frames, counted inside and outside the allowed area (also marked in `seen`).
var strayBox = CGRect.null   // where the last diff's pixels outside the allowed area were (for a failure's detail)
func diff(_ a: Bitmap, _ b: Bitmap, allowed: [CGRect], seen: inout [Bool]) -> (inside: Int, outside: Int) {
  var ins = 0, outs = 0
  var x0 = Int.max, y0 = Int.max, x1 = -1, y1 = -1
  let rects = allowed.map { $0.integral }
  a.px.withUnsafeBufferPointer { pa in b.px.withUnsafeBufferPointer { pb in
    for y in 0..<a.h {
      let row = y * a.w * 4
      if memcmp(pa.baseAddress! + row, pb.baseAddress! + row, a.w * 4) == 0 { continue }
      for x in 0..<a.w {
        let i = row + x * 4
        if pa[i] != pb[i] || pa[i + 1] != pb[i + 1] || pa[i + 2] != pb[i + 2] {
          seen[y * a.w + x] = true
          if rects.contains(where: { CGFloat(x) >= $0.minX && CGFloat(x) < $0.maxX && CGFloat(y) >= $0.minY && CGFloat(y) < $0.maxY }) { ins += 1 }
          else { outs += 1; x0 = min(x0, x); y0 = min(y0, y); x1 = max(x1, x); y1 = max(y1, y) }
        }
      }
    }
  } }
  if outs > 0 { strayBox = strayBox.union(CGRect(x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1)) }
  return (ins, outs)
}
func differing(_ a: Bitmap, _ b: Bitmap) -> Int { var s = [Bool](repeating: false, count: a.w * a.h); let d = diff(a, b, allowed: [], seen: &s); return d.outside }
/// Every pixel that ever changed in red over the dimmed first frame, the allowed area outlined in blue.
func changedMap(_ base: Bitmap, _ seen: [Bool], allowed: [CGRect], _ name: String, crop: CGRect? = nil) {
  var o = base
  for i in 0..<(base.w * base.h) {
    if seen[i] { o.px[i * 4] = 255; o.px[i * 4 + 1] = 40; o.px[i * 4 + 2] = 40 } else { for c in 0..<3 { o.px[i * 4 + c] = UInt8(Int(base.px[i * 4 + c]) * 45 / 100) } }
  }
  for r in allowed.map({ $0.integral.intersection(CGRect(x: 0, y: 0, width: base.w, height: base.h)) }) where r.width > 1 {
    for x in Int(r.minX)..<Int(r.maxX) { for y in [Int(r.minY), Int(r.maxY) - 1] { let i = (y * base.w + x) * 4; o.px[i] = 60; o.px[i + 1] = 140; o.px[i + 2] = 255 } }
    for y in Int(r.minY)..<Int(r.maxY) { for x in [Int(r.minX), Int(r.maxX) - 1] { let i = (y * base.w + x) * 4; o.px[i] = 60; o.px[i + 1] = 140; o.px[i + 2] = 255 } }
  }
  save(o, name, crop: crop)
}
func ms(_ t: Double) -> String { String(format: "%04dms", Int((t * 1000).rounded())) }
/// SwiftUI's easeOut (a cubic bezier 0, 0, 0.58, 1), near enough for the 0.1 s cross fade.
func easeOut(_ x: Double) -> Double { let c = min(1, max(0, x)); return 1 - (1 - c) * (1 - c) }

/// One run: `steps` frames, each set up by `at` (seconds since the run began) and compared with `still` (the picture before the
/// run). Returns the frames. Checks: nothing changes outside `allowed`; something moves in every frame until it has settled.
@MainActor func run(_ rig: Rig, _ name: String, seconds: Double, busy: ClosedRange<Double>, still: Bitmap, allowed: [CGRect], keep: Int = 6, at: (Double) -> Void) -> [Bitmap] {
  var seen = [Bool](repeating: false, count: still.w * still.h)
  var frames: [Bitmap] = [], outside = 0, worst = 0, stalls = 0, prev: Bitmap?
  strayBox = .null
  let n = Int((seconds / dt).rounded(.up))
  for i in 0...n {
    let s = Double(i) * dt
    at(s)
    let f = shot(rig.view)
    let d = diff(still, f, allowed: allowed, seen: &seen)
    outside += d.outside; worst = max(worst, d.outside)
    if let p = prev, busy.contains(s), differing(p, f) == 0 { stalls += 1 }
    if i % keep == 0 || i == n { save(f, "\(rig.p.name)-\(name)-\(ms(s))", crop: rig.morphArea.union(rig.p.island).insetBy(dx: -20, dy: -20).intersection(CGRect(x: 0, y: 0, width: W, height: H))) }
    frames.append(f); prev = f
  }
  let moved = seen.filter { $0 }.count
  check("\(rig.p.name) \(name): \(n + 1) frames, no pixel changes outside the animated area", outside == 0, "\(moved) pixels changed inside it, \(outside) outside over all frames, worst frame \(worst)\(outside > 0 ? ", stray pixels within \(strayBox), allowed \(allowed.map { $0.integral })" : "")")
  check("\(rig.p.name) \(name): it moves in every frame while it is under way (no stalled frame from \(ms(busy.lowerBound)) to \(ms(busy.upperBound)))", stalls == 0, "\(stalls) stalled")
  changedMap(still, seen, allowed: allowed, "\(rig.p.name)-\(name)-changed-map", crop: rig.morphArea.union(rig.p.island).insetBy(dx: -40, dy: -40).intersection(CGRect(x: 0, y: 0, width: W, height: H)))
  gif(frames, "\(rig.p.name)-\(name)", crop: rig.morphArea.union(rig.p.island).insetBy(dx: -20, dy: -20), delay: dt)
  return frames
}

@MainActor func proofs(_ p: Place) {
  let rig = Rig(p)
  let m = rig.model, st = rig.stage
  let desk = shot(rig.view)                                     // the desktop and the island, before anything
  let open = [rig.morphArea, p.island]

  // ---------- 1. open: the island's shape takes its place (0.1 s cross fade), then grows into the card on its spring ----------
  let outFor = CheckInCore.handOver + CheckInCore.settle(CheckInCore.out)
  rig.stageOn = true
  let opening = run(rig, "open", seconds: outFor, busy: dt...(CheckInCore.handOver + CheckInCore.settle(CheckInCore.out, eps: 0.02)), still: desk, allowed: open) { s in
    let k = easeOut(s / CheckInCore.handOver)
    st.shown = k; rig.islandAlpha = 1 - k
    st.t = s > CheckInCore.handOver ? CheckInCore.tOut(s - CheckInCore.handOver) : 0
  }
  st.t = 1; st.shown = 1; rig.islandAlpha = 0
  let cardUp = shot(rig.view)
  var seen = [Bool](repeating: false, count: desk.w * desk.h)
  // the spring is within a fifth of a percent of its end by then: the card's edge and its soft shadow are within a point
  let landed = diff(opening.last!, cardUp, allowed: [rig.morphArea], seen: &seen)
  var far = 0   // pixels that differ by more than a hair (the edge moving by under a point changes a pixel a little, never a lot)
  for i in 0..<(cardUp.w * cardUp.h) { let a = opening.last!.px, b = cardUp.px; if abs(Int(a[i * 4]) - Int(b[i * 4])) > 96 || abs(Int(a[i * 4 + 1]) - Int(b[i * 4 + 1])) > 96 || abs(Int(a[i * 4 + 2]) - Int(b[i * 4 + 2])) > 96 { far += 1 } }
  check("\(p.name) open: the last frame of the spring is the card at rest (no jump as it lands)", landed.outside == 0 && far < 400, "\(landed.inside) pixels differ slightly around the card, \(far) by more than a hair, \(landed.outside) elsewhere")
  seen = [Bool](repeating: false, count: desk.w * desk.h)
  let first = diff(desk, opening.first!, allowed: [], seen: &seen)
  check("\(p.name) open: the very first frame is the desktop untouched (the stage starts see through over the island)", first.outside == 0)
  // the growth is one smooth pour: the lower edge speeds up to one peak, slows evenly into its place, then only the spring's
  // small settle is left (a few points a frame at most). Never a second burst, never a frame that jumps back.
  var ys: [Double] = []
  for i in 0...Int((CheckInCore.settle(CheckInCore.out) / dt).rounded(.up)) { ys.append(Double(rig.morph.at(CheckInCore.tOut(Double(i) * dt)).rect.maxY)) }
  let steps = (1..<ys.count).map { ys[$0] - ys[$0 - 1] }
  let peak = steps.firstIndex(of: steps.max()!)!
  let landedAt = steps[peak...].firstIndex { $0 < 0.5 } ?? steps.count
  let rising = (1...peak).allSatisfy { steps[$0] >= steps[$0 - 1] - 0.01 }
  let slowing = peak + 1 < landedAt ? ((peak + 1)..<landedAt).allSatisfy { steps[$0] <= steps[$0 - 1] + 0.01 } : true
  let settle = steps[landedAt...].map { abs($0) }.max() ?? 0
  check("\(p.name) open: one smooth pour (speeds up to one peak of \(String(format: "%.0f", steps.max()!)) points a frame, slows evenly, then a settle of at most \(String(format: "%.1f", settle)) points a frame)",
        rising && slowing && settle < 4 && peak < 8)

  // ---------- 2. raise: 18 hours becomes 24 hours, the line under it says Saving, the minus wakes up ----------
  let swapFor = CheckInCore.settle(C.swapSpring)
  let strips = [rig.onScreen(L.value.insetBy(dx: 0, dy: -L.slide)), rig.onScreen(L.status.insetBy(dx: 0, dy: -L.slide)), rig.onScreen(L.steps.insetBy(dx: -1, dy: -1))]
  m.valueFrom = C.plain(minutes: 1080); m.valueTo = C.plain(minutes: 1440); m.valueUp = true
  m.statusFrom = .hint; m.statusTo = .saving(1440); m.canShorter = true
  let swapBusy = (3 * dt)...CheckInCore.settle(C.swapSpring, eps: 0.05)
  _ = run(rig, "raise", seconds: swapFor, busy: swapBusy, still: cardUp, allowed: strips, keep: 3) { s in
    let k = CheckInCore.spring(C.swapSpring, s)
    m.valueT = k; m.statusT = k
  }
  m.valueT = 1; m.statusT = 1
  let raised = shot(rig.view)
  seen = [Bool](repeating: false, count: desk.w * desk.h)
  let r1 = diff(cardUp, raised, allowed: strips, seen: &seen)
  check("\(p.name) raise: afterwards only the length, the line under it and the minus differ from before", r1.outside == 0 && r1.inside > 200, "\(r1.inside) pixels")

  // ---------- 3. confirm: the helper's fresh answer is in, "Saved" comes in and its tick draws itself ----------
  let statusOnly = [rig.onScreen(L.status.insetBy(dx: 0, dy: -L.slide))]
  m.statusFrom = .saving(1440); m.statusTo = .saved(1440)
  _ = run(rig, "confirm", seconds: swapFor, busy: swapBusy, still: raised, allowed: statusOnly, keep: 3) { s in m.statusT = CheckInCore.spring(C.swapSpring, s) }
  m.statusT = 1
  let confirmedShot = shot(rig.view)
  seen = [Bool](repeating: false, count: desk.w * desk.h)
  let c1 = diff(raised, confirmedShot, allowed: statusOnly, seen: &seen)
  check("\(p.name) confirm: afterwards only the line under the timer differs", c1.outside == 0 && c1.inside > 200, "\(c1.inside) pixels")
  // the tick is green and whole at the end: some pixel in the status strip is clearly green
  let sr = statusOnly[0].integral
  var green = 0
  for y in Int(sr.minY)..<Int(sr.maxY) { for x in Int(sr.minX)..<Int(sr.minX + 24) { let i = (y * confirmedShot.w + x) * 4; if confirmedShot.px[i + 1] > 150 && confirmedShot.px[i] < 140 && confirmedShot.px[i + 2] < 190 { green += 1 } } }
  check("\(p.name) confirm: the green tick is drawn", green > 6, "\(green) green pixels")

  // ---------- 4. close: back into the island on the quick spring, then the real island is there again ----------
  let backFor = CheckInCore.settle(CheckInCore.back, eps: 0.004)
  let closing = run(rig, "close", seconds: backFor, busy: dt...CheckInCore.settle(CheckInCore.back, eps: 0.02), still: desk, allowed: open) { s in st.t = CheckInCore.tBack(s) }
  seen = [Bool](repeating: false, count: desk.w * desk.h)
  let nearIsland = diff(desk, closing.last!, allowed: [p.island.insetBy(dx: -3, dy: -3)], seen: &seen)
  check("\(p.name) close: its last frame is already the island's own shape in the island's own spot", nearIsland.outside == 0, "\(nearIsland.outside) pixels elsewhere")
  rig.stageOn = false; rig.islandAlpha = 1; st.t = 0
  let after = shot(rig.view)
  check("\(p.name) close: afterwards the screen is exactly the desktop and the island again", differing(desk, after) == 0, "\(differing(desk, after)) pixels differ")

  // stills at twice the size, for reading
  let box = rig.cardRect.insetBy(dx: -46, dy: -46)
  func still(_ name: String) { rig.stageOn = true; st.t = 1; st.shown = 1; rig.islandAlpha = 0; save(shot(rig.view, scale: 2), "\(p.name)-card-\(name)@2x", crop: box, scale: 2) }
  m.valueFrom = C.plain(minutes: 1080); m.valueTo = C.plain(minutes: 1080); m.statusFrom = .hint; m.statusTo = .hint; m.canShorter = false; m.canLonger = true
  still("1-open")
  m.valueTo = C.plain(minutes: 1440); m.statusTo = .saving(1440); m.canShorter = true
  still("2-raised-saving")
  m.statusTo = .saved(1440)
  still("3-confirmed")
  if p.notch {
    m.valueTo = C.plain(minutes: 4320); m.statusTo = .top; m.canLonger = false
    still("4-top-72-hours")
    m.valueTo = C.plain(minutes: 1440); m.statusTo = .unconfirmed(1440); m.canLonger = true
    still("5-not-confirmed")
    m.statusTo = .held(1440, 120, .travel)
    still("6-held-by-travel-mode")
    m.valueTo = C.plain(minutes: 1080); m.statusTo = .helperOff; m.canLonger = false; m.canShorter = false
    still("7-helper-not-running")
    m.statusTo = .locked("Master")
    still("7b-master-locked")
    m.statusTo = .hint; m.canLonger = true
    m.line = C.line(app: "Master", locked: 45_000); m.when = "It happened yesterday at 23:48"
    still("8-twelve-and-a-half-hours-yesterday")
    m.line = C.line(app: "Master", locked: nil); m.when = "It happened on Tuesday at 03:12"
    still("9-length-not-known")
    m.line = C.line(app: "To Do List by Cincee", locked: 64_800); m.when = "It happened on 8 December at 03:12"
    still("10-renamed-app")
  }
}

MainActor.assumeIsolated {
  _ = NSApplication.shared
  NSApp.setActivationPolicy(.prohibited)   // never in the Dock, never active, no window
  for p in places where only.isEmpty || only == p.name { proofs(p) }
  check("no window was ever made", NSApp.windows.isEmpty)
}
say("\(checks - failures) of \(checks) passed, pictures in \(out.path)")
try? lines.joined(separator: "\n").write(to: out.appendingPathComponent("frames.log"), atomically: true, encoding: .utf8)
exit(failures == 0 ? 0 : 1)
