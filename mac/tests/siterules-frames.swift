import AppKit
import SwiftUI

// The website rules' card, drawn off screen into pictures: the app's own SiteRulesView.swift with made up moments. No window comes on screen.
let out = URL(fileURLWithPath: CommandLine.arguments[1])
var failed = 0
func ok(_ n: String, _ c: Bool, _ why: String = "") { print(c ? "ok - \(n)" : "FAIL - \(n) \(why)"); if !c { failed += 1 } }
NSApplication.shared.setActivationPolicy(.prohibited)

func still(_ name: String, screen: CGSize = CGSize(width: 700, height: 330), light: Bool = false, _ set: (SiteRulesModel) -> Void) -> NSBitmapImageRep {
  let m = SiteRulesModel(); m.closed = CGSize(width: 340, height: 67); m.name = "YouTube"; m.seconds = 602; m.tall = 1; m.wide = 1; m.run = 1; m.ring = 1; m.ringShown = false; m.words = true
  set(m)
  let v = ZStack(alignment: .top) {
    LinearGradient(colors: light ? [Color(white: 0.96), Color(white: 0.88)] : [Color(red: 0.72, green: 0.36, blue: 0.3), Color(red: 0.3, green: 0.16, blue: 0.26)], startPoint: .topLeading, endPoint: .bottomTrailing)
    Rectangle().fill(Color.black.opacity(0.35)).frame(height: 37)
    SiteRulesView(m: m).padding(.top, m.rounded ? 45 : 0)
  }.frame(width: screen.width, height: screen.height, alignment: .top)
  let host = NSHostingView(rootView: v); host.frame = CGRect(origin: .zero, size: screen)
  let w = NSWindow(contentRect: host.frame, styleMask: [.borderless], backing: .buffered, defer: true); w.contentView = host   // never ordered in
  host.layoutSubtreeIfNeeded(); RunLoop.main.run(until: Date().addingTimeInterval(0.7)); host.layoutSubtreeIfNeeded()
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(screen.width * 2), pixelsHigh: Int(screen.height * 2), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  rep.size = screen
  host.cacheDisplay(in: host.bounds, to: rep)
  try! rep.representation(using: .png, properties: [:])!.write(to: out.appendingPathComponent(name + ".png"))
  return rep
}
func width(_ s: TimeInterval) -> CGFloat { NSHostingView(rootView: SiteRulesTime(seconds: s, run: 1, calm: false, ink: .white)).fittingSize.width }

_ = still("01-closed") { $0.tall = 0; $0.wide = 0; $0.words = false; $0.ring = 0; $0.run = 0 }
_ = still("02-opens") { $0.tall = 0.45; $0.wide = 0.3; $0.ringShown = true; $0.ring = 0.12; $0.run = 0.35 }
_ = still("03-runs") { $0.ringShown = true; $0.ring = 0.62; $0.run = 0.86 }
_ = still("04-first-times") { $0.offer = true }
_ = still("05-later") { _ in }
_ = still("06-box") { $0.phase = .typing }
_ = still("07-yes") { $0.phase = .typing; $0.draft = "yes" }
_ = still("08-said") { $0.phase = .yes; $0.draft = "yes" }
_ = still("09-off") { $0.phase = .bye; $0.short = true }
_ = still("10-an-hour") { $0.seconds = 4331; $0.offer = true }
_ = still("11-private") { $0.name = nil }
_ = still("12-pill") { $0.closed = CGSize(width: 300, height: 30); $0.clear = 0; $0.rounded = true; $0.offer = true }
_ = still("13-old-design") { $0.plain = true; $0.offer = true; $0.ringShown = true; $0.ring = 0.7 }
_ = still("14-light-page", light: true) { $0.offer = true }
_ = still("15-long-name") { $0.name = "A very long name of a website, forty let"; $0.offer = true }

// Nothing jumps: with the same number of digits the line is equally wide, whatever the digits are.
for (name, list) in [("one digit", [601, 602, 604, 607, 609]), ("two digits", [610, 611, 617, 638, 644, 659]), ("the next minute", [671, 677, 711, 1199])] as [(String, [TimeInterval])] {
  let w = list.map(width); ok("\(name): equally wide", w.allSatisfy { abs($0 - w[0]) < 0.51 }, "\(w)")
}
ok("a second digit makes it wider by one place only", abs(width(610) - width(609) - 36 * 0.61) < 1, "\(width(610) - width(609))")
ok("it fits, also after a day", [659, 3599, 43199, 86399].allSatisfy { width($0) <= SiteRulesModel.width - 40 }, "\([659, 3599, 43199, 86399].map(width))")
ok("one hour has no hole behind it", abs((width(7331) - width(3731)) - (NSHostingView(rootView: Text("s").font(.system(size: 27, weight: .bold))).fittingSize.width)) < 2, "\(width(7331) - width(3731))")
print(failed == 0 ? "siterules-frames: all fine" : "siterules-frames: \(failed) failed")
exit(failed == 0 ? 0 : 1)
