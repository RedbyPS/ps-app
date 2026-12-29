import AppKit
import SwiftUI
import UniformTypeIdentifiers
// Run: bash tests/timeline-card-frames.sh <out folder>. Master 1.90 Timeline widgets: the Island reminder's card and the Keep on
// desktop card, drawn OFFSCREEN from the very views Master shows (Sources/TimelineReminderView.swift), the way
// tests/orbit-island-frames.swift draws: an NSHostingView that is never put in a window, its picture taken with cacheDisplay.
// No window is made, nothing goes on a screen, no sound is played, Master is never started. Fictional words only.
//
// Not drawn here: the island's expand itself (the morph is MorphLayer in IslandCheckIn.swift, which needs the live Island;
// tests/island-checkin-test.sh proves its frames as numbers). The card's surface below stands in for CheckInSurface at t 1
// (deep black, a soft sheen from the top, a hairline edge, radius 26), which is what the morph ends on.
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
let out = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "frames")
try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
typealias T = TlwCore

struct Bitmap { let w: Int, h: Int; var px: [UInt8]
  func alpha(_ x: Int, _ y: Int) -> Int { Int(px[(y * w + x) * 4 + 3]) }
  func lum(_ x: Int, _ y: Int) -> Int { let i = (y * w + x) * 4; return (Int(px[i]) + Int(px[i + 1]) + Int(px[i + 2])) / 3 }
}
@MainActor func shot<V: View>(_ v: V, size: CGSize, scale: CGFloat = 2) -> Bitmap {
  let host = NSHostingView(rootView: v.environment(\.colorScheme, .dark))
  host.frame = NSRect(origin: .zero, size: size)
  host.layoutSubtreeIfNeeded()
  let pw = Int(size.width * scale), ph = Int(size.height * scale)
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pw, pixelsHigh: ph, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                             colorSpaceName: .deviceRGB, bytesPerRow: pw * 4, bitsPerPixel: 32)!
  rep.size = size
  host.cacheDisplay(in: host.bounds, to: rep)
  return Bitmap(w: pw, h: ph, px: Array(UnsafeBufferPointer(start: rep.bitmapData!, count: pw * ph * 4)))
}
func save(_ b: Bitmap, _ name: String) {
  let data = CFDataCreate(nil, b.px, b.px.count)!
  let img = CGImage(width: b.w, height: b.h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: b.w * 4, space: CGColorSpaceCreateDeviceRGB(),
                    bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue), provider: CGDataProvider(data: data)!, decode: nil,
                    shouldInterpolate: false, intent: .defaultIntent)!
  let url = out.appendingPathComponent(name + ".png")
  guard let d = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else { return }
  CGImageDestinationAddImage(d, img, nil); CGImageDestinationFinalize(d)
}

/** Stand in for CheckInSurface at t 1 (see the header). */
struct Surface: View {
  var body: some View {
    let s = RoundedRectangle(cornerRadius: CheckInCore.cardRadius, style: .continuous)
    ZStack {
      s.fill(Color.black)
      s.fill(LinearGradient(colors: [Color(white: 0.16), Color(white: 0.05), .black], startPoint: .top, endPoint: .bottom))
      s.stroke(LinearGradient(colors: [Color.white.opacity(0.22), Color.white.opacity(0.06)], startPoint: .top, endPoint: .bottom), lineWidth: 1)
    }
  }
}
func item(_ words: T.Words, colour: String = "#E8C468", progress: Double? = 0.61, title: String = "Sam and Alex's wedding") -> T.Item {
  T.Item(key: "tw7k2m9q4x1a@2026-12-14T09:00", wid: "tw7k2m9q4x1a", day: "2026-12-14", show: 0, until: 1, state: "upcoming", title: title,
         values: [], colour: colour, progress: progress, words: words)
}
let sz = T.cardSize
@MainActor func card(_ it: T.Item, breathe: Bool = false, surface: Bool = true) -> Bitmap {
  let m = TlwCardModel(); m.breathe = breathe
  let v = ZStack { if surface { Surface() }; TlwCardView(item: it, layout: T.layout(it.words), m: m, tap: {}) }.frame(width: sz.width, height: sz.height)
  return shot(v, size: sz)
}
/** Lit pixels (text, ring) inside a column band of the card drawn on a clear background. */
func lit(_ b: Bitmap, x0: Int, x1: Int) -> Int {
  var c = 0
  for y in 0..<b.h { for x in max(0, x0)..<min(b.w, x1) where b.alpha(x, y) > 40 { c += 1 } }
  return c
}

let wedding = item(T.Words(big: "4", unit: "months", line: "until Sam and Alex's wedding", more: "121 days, 17 weeks", say: "4 months until Sam and Alex's wedding"))
let longT = "Sam and Alex and the whole family at the old lighthouse by the sea"
let long = item(T.Words(big: "121", unit: "days", line: "until \(longT)", more: "17 weeks, 4 months", say: "121 days until \(longT)"), colour: "#F472B6", title: longT)
let today = item(T.Words(big: "Today", unit: "", line: "Sam and Alex's wedding today", more: "", say: "Sam and Alex's wedding today"), progress: 1)
let newYear = item(T.Words(big: "18", unit: "days", line: "until New Year 2027", more: "", say: "18 days until New Year 2027"), colour: "#4ADE80", progress: nil, title: "New Year 2027")

MainActor.assumeIsolated {
  for (name, it) in [("island-card-wedding", wedding), ("island-card-long-title", long), ("island-card-today", today), ("island-card-new-year", newYear)] {
    save(card(it), name)
    let bare = card(it, surface: false)
    let pad = Int(T.layout(it.words).pad * 2)   // 2x scale
    ok("\(name): nothing is drawn in the right padding (the words never run off the card)", lit(bare, x0: bare.w - pad + 4, x1: bare.w) == 0)
    ok("\(name): the words and the ring are drawn", lit(bare, x0: pad, x1: bare.w - pad) > 400)
  }
  save(card(wedding, breathe: true), "island-card-wedding-breathe-peak")
  let a = card(wedding, surface: false), b = card(wedding, breathe: true, surface: false)
  ok("breathing: the number and the ring's glow change, nothing else moves out of the card", a.px != b.px && lit(b, x0: b.w - 20, x1: b.w) == 0)
  let line1 = card(item(T.Words(big: "4", unit: "months", line: "until \(longT)", more: "", say: "x")), surface: false)
  ok("a long line stays on one line (one row of text under the number, the card's height kept)", line1.h == Int(sz.height * 2))

  let dc = T.DeskCard(wid: "tw7k2m9q4x1a", colour: "#E8C468", kind: "Wedding", title: "Sam and Alex's wedding", big: "4", unit: "months",
                      more: "121 days, 17 weeks", date: "Wed, 14 Apr 2027", rem: "Daily at 09:00", progress: 0.61)
  for (name, hover) in [("desk-card", false), ("desk-card-hover", true)] {
    let m = TlwDeskModel(dc); m.hover = hover
    let bmp = shot(TlwDeskView(m: m, drag: { _ in }, hide: {}), size: T.deskSize)
    save(bmp, name)
    ok("\(name): drawn at 272 x 176 with its corners clear (only as big as the card)", bmp.w == 544 && bmp.h == 352 && bmp.alpha(0, 0) < 10 && bmp.alpha(bmp.w - 1, bmp.h - 1) < 10)
  }
  let longDesk = T.DeskCard(wid: "tw7k2m9q4x1a", colour: "#F472B6", kind: "Wedding", title: longT, big: "121", unit: "days", more: "17 weeks, 4 months",
                            date: "Wed, 14 Apr 2027", rem: "Fridays at 08:30", progress: 0.3)
  let lm = TlwDeskModel(longDesk); lm.hover = true
  save(shot(TlwDeskView(m: lm, drag: { _ in }, hide: {}), size: T.deskSize), "desk-card-long-title-hover")
}
print("\n\(n - bad)/\(n) passed, frames in \(out.path)")
exit(bad == 0 ? 0 : 1)
