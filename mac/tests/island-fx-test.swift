import Foundation
import AppKit
// Run: bash tests/island-fx-test.sh
// Master 1.87: the island's rain, snow and lightning numbers (Sources/IslandFxCore.swift) match the page's (web
// src/core/lookfx.ts, tests/lookfx.test.ts checks the same numbers there), they pause when they must, and the right
// click menu's minutes field never sends the island away when the menu closes for another choice (Sources/IslandMenu.swift).
// No window is ever shown: the menu row lives in a window that is never ordered in.
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
func r3(_ x: Double) -> Double { (x * 1000).rounded() / 1000 }
func sum(_ k: IslandFxKind, _ w: Double, _ h: Double) -> [Double] {
  let s = IslandFxCore.spec(k, w: w, h: h)
  return [Double(s.drops), r3(s.speed.0), r3(s.speed.1), r3(s.len.0), r3(s.len.1), s.slant, s.gust, s.alpha.0, s.alpha.1, s.width]
}

// ---------- the same numbers as the page ----------
ok("rain on a 200 by 37 island: the page's numbers", sum(.rain, 200, 37) == [28, 3.892, 5.838, 4.9, 9.1, 0.02, 0, 0.14, 0.38, 1.1])
ok("snow on a 200 by 37 island: the page's numbers", sum(.snow, 200, 37) == [28, 0.195, 0.562, 0.617, 2.775, 0.08, 0.3, 0.24, 0.7, 1])
ok("rain on a 185 by 86 widget: the page's numbers", sum(.rain, 185, 86) == [28, 1.674, 2.512, 10.033, 18.633, 0.02, 0, 0.14, 0.38, 1.1])
ok("no drops for none and lightning", IslandFxCore.spec(.none, w: 200, h: 37).drops == 0 && IslandFxCore.spec(.lightning, w: 200, h: 37).drops == 0)
ok("never more than 28 drops, even on a whole screen", IslandFxCore.spec(.rain, w: 3000, h: 2000).drops == 28 && IslandFxCore.spec(.snow, w: 3000, h: 2000).drops == 28)
ok("30 frames a second at most", abs(IslandFxCore.frameInterval - 1.0 / 30) < 1e-9)

// ---------- the drops stay on the surface ----------
var inside = true, moved = false
for k in [IslandFxKind.rain, .snow] {
  let s = IslandFxCore.spec(k, w: 200, h: 37)
  for i in 0..<s.drops {
    for t in stride(from: 0.0, through: 30, by: 0.37) {
      let d = IslandFxCore.drop(i, t: t, w: 200, h: 37, spec: s)
      if d.x < -10.01 || d.x > 210.01 || d.y < -d.len - 0.01 || d.y > 37 + 4.01 { inside = false }
      if t > 0, d != IslandFxCore.drop(i, t: 0, w: 200, h: 37, spec: s) { moved = true }
    }
  }
}
ok("every drop stays within a few points of the island (the shape clips the rest)", inside)
ok("the drops move with time, and the same moment always draws the same frame", moved && IslandFxCore.drop(3, t: 1.5, w: 200, h: 37, spec: IslandFxCore.spec(.rain, w: 200, h: 37)) == IslandFxCore.drop(3, t: 1.5, w: 200, h: 37, spec: IslandFxCore.spec(.rain, w: 200, h: 37)))

// ---------- lightning: the Overdue card's steps ----------
ok("bolt 1 flashes like the web (.95, .1, .8, dark)", [0.0, 0.09, 0.11, 0.13, 0.2, 0.5].map { IslandFxCore.boltAlpha(0, t: $0 * 3.6) } == [0, 0.95, 0.1, 0.8, 0, 0])
ok("bolts 2 and 3 start 1.3 and 2.5 seconds later, bolt 3 on a 4.4 second cycle",
   IslandFxCore.boltAlpha(1, t: 1.3 + 0.09 * 3.6) == 0.95 && IslandFxCore.boltAlpha(1, t: 0.2) == 0 && IslandFxCore.boltAlpha(2, t: 2.5 + 0.09 * 4.4) == 0.95)
ok("the whole island flashes softly with the first bolt", IslandFxCore.flashAlpha(t: 0.09 * 3.6) == 0.3 && IslandFxCore.flashAlpha(t: 0.13 * 3.6) == 0.2 && IslandFxCore.flashAlpha(t: 1) == 0)
let changes = IslandFxCore.boltChanges(after: 0, count: 200)
let lastChange = changes.last ?? 0
ok("lightning is redrawn only when a bolt changes: about four times a second, never more than 8", Double(changes.count) / lastChange < 8 && Double(changes.count) / lastChange > 2)
var steady = true
for (a, b) in zip([0.0] + changes, changes) {
  let m = (a + b) / 2, m2 = a + (b - a) * 0.9
  for bolt in 0..<3 where IslandFxCore.boltAlpha(bolt, t: m) != IslandFxCore.boltAlpha(bolt, t: m2) { steady = false }
}
ok("between two of those moments nothing changes (no frame is wasted)", steady)

// ---------- when it moves ----------
ok("it moves only when picked and on screen", IslandFxCore.runs(kind: .rain, onScreen: true, inBar: false, lowPower: false, reduceMotion: false)
   && !IslandFxCore.runs(kind: .none, onScreen: true, inBar: false, lowPower: false, reduceMotion: false))
ok("it pauses while hidden or away", !IslandFxCore.runs(kind: .snow, onScreen: false, inBar: false, lowPower: false, reduceMotion: false))
ok("it pauses in Low Power Mode", !IslandFxCore.runs(kind: .lightning, onScreen: true, inBar: false, lowPower: true, reduceMotion: false))
ok("it pauses with Reduce motion and in the black bar over a full screen app",
   !IslandFxCore.runs(kind: .rain, onScreen: true, inBar: false, lowPower: false, reduceMotion: true) && !IslandFxCore.runs(kind: .rain, onScreen: true, inBar: true, lowPower: false, reduceMotion: false))
ok("from the page: off unless picked; unknown kinds and bad colours fall back",
   IslandFxIn.from(nil) == IslandFxIn() && IslandFxIn().kind == .none && IslandFxIn.from(["kind": "aurora", "bolt": "red"]) == IslandFxIn()
   && IslandFxIn.from(["kind": "lightning", "bolt": "#FF2E3E"]) == IslandFxIn(kind: .lightning, bolt: "#ff2e3e"))

// ---------- the right click menu: closing it for Settings never sends the island away ----------
_ = NSApplication.shared
var chosen: [Int] = []
let row = IslandMinutesView(minutes: 30) { chosen.append($0) }
let w = NSWindow(contentRect: NSRect(x: -30_000, y: -30_000, width: 260, height: 50), styleMask: [.borderless], backing: .buffered, defer: true)
w.contentView = row   // never ordered in: nothing shows
_ = w.makeFirstResponder(row.fieldForTest)
row.fieldForTest.stringValue = "45"
row.endEditingForTest()
_ = w.makeFirstResponder(nil)
RunLoop.current.run(until: Date().addingTimeInterval(0.2))
ok("the menu closing while the minutes field was being edited chooses nothing (the island stays)", chosen.isEmpty)
let cell = row.fieldForTest.cell as? NSTextFieldCell
ok("the field sends no action when its editing ends", cell?.sendsActionOnEndEditing == false && row.fieldForTest.action == nil)
ok("Return in the field still chooses the typed time", row.control(row.fieldForTest, textView: NSTextView(), doCommandBy: #selector(NSResponder.insertNewline(_:))) == true)
RunLoop.current.run(until: Date().addingTimeInterval(0.2))
ok("and it chose 45 minutes", chosen == [45])

print("\n\(n - bad) passed, \(bad) failed")
exit(bad == 0 ? 0 : 1)
