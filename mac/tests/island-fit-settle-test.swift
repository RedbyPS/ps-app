import AppKit
// Run: bash tests/island-fit-settle-test.sh. Gate 2 (Astra 14): after a scroll the open island's list comes to rest on a
// row boundary (IslandFitSettleView in Sources/IslandFit.swift). Until then the list stayed wherever the swipe or the
// wheel left it, often with a row cut through the middle by the island's edge. A bare NSScrollView with no window (the
// list's own kind of scroll view), moved the way a mouse wheel and a trackpad swipe move it: nothing is shown, Master is
// never started, no input is sent.
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool, _ info: String = "") { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)\(info.isEmpty ? "" : " (\(info))")") } }

/// SwiftUI's list scrolls in a flipped document (points down from its top), as here.
final class Flipped: NSView { override var isFlipped: Bool { true } }
// The developer's case (fictional data): the counts, the timers line, four tasks and a meeting, in a 120 point room. It shows 106
// points and scrolls 258; its rows are 26, 22, 34, 34, 34, 34 and 38 tall, so its row boundaries are uneven.
let rows: [CGFloat] = [26, 22, 34, 34, 34, 34, 38]
let f = IslandFitCore.fit(rows, room: 120)
ok("the case scrolls with uneven row boundaries", f.scroll && f.stops == [0, 29, 54, 91, 128, 152], "\(f.stops)")
let sv = NSScrollView(frame: NSRect(x: 0, y: 0, width: 300, height: f.height))
let doc = Flipped(frame: NSRect(x: 0, y: 0, width: 300, height: f.content))
sv.documentView = doc
let v = IslandFitSettleView(frame: doc.bounds)
v.stops = f.stops
doc.addSubview(v)
v.attach(sv)
// Round 2 finding 11: the list's real rows, laid out as the island lays them out (its top padding, each row its own
// height, the gap between), each a view of its own in the list.
var rowViews: [NSView] = []
do {
  var y = f.padTop
  for r in rows { let rv = Flipped(frame: NSRect(x: 0, y: y, width: 300, height: r)); doc.addSubview(rv); rowViews.append(rv); y += r + f.gap }
}
/// What the island shows of its viewport (points down from its top edge): at rest the band of whole rows.
func shown() -> (top: CGFloat, bottom: CGFloat) { IslandFitScrolled.shared.resting ? IslandFitCore.band(offset: y(), fit: f) : (0, f.height) }
/// Every real row is shown whole or not at all, at both edges (its rectangle in the island against what shows).
func wholeRows() -> (Bool, String) {
  let b = shown(), top = sv.contentView.bounds.origin.y
  var cut: [String] = []
  for (i, rv) in rowViews.enumerated() {
    let a = rv.frame.minY - top, z = rv.frame.maxY - top
    let inside = a >= b.top - 0.5 && z <= b.bottom + 0.5, outside = z <= b.top + 0.5 || a >= b.bottom - 0.5
    if !(inside || outside) { cut.append("row \(i) \(Int(rv.frame.minY))-\(Int(rv.frame.maxY)) in \(Int(top + b.top))-\(Int(top + b.bottom))") }
  }
  return (cut.isEmpty, cut.joined(separator: "; "))
}
func edgesOK(_ name: String) { let (good, why) = wholeRows(); ok("R2 finding 11 both edges at rest (\(name)): every row whole or hidden", good && IslandFitScrolled.shared.resting, why) }
edgesOK("the top, before any scroll")

func y() -> CGFloat { sv.contentView.bounds.origin.y }
/// The list moved to `to` points down, as one step of a wheel or a swipe moves it (macOS's rubber band may go past an end).
func move(_ to: CGFloat) { sv.contentView.setBoundsOrigin(NSPoint(x: 0, y: to)) }
func wait(_ s: TimeInterval) { RunLoop.current.run(until: Date().addingTimeInterval(s)) }
func swipe(_ steps: [CGFloat]) {
  NotificationCenter.default.post(name: NSScrollView.willStartLiveScrollNotification, object: sv)
  for s in steps { move(s); wait(0.03) }
}
func lift() { NotificationCenter.default.post(name: NSScrollView.didEndLiveScrollNotification, object: sv) }
let settled = IslandFitSettleView.still + IslandFitSettleView.glide + 0.35

ok("at rest at the top", y() == 0)
move(10); wait(settled)
ok("a mouse wheel notch down (10 points): settles on the next row boundary, 29, not cut and not back at 0", abs(y() - 29) < 0.01, "\(y())")
edgesOK("29")
move(19); wait(settled)
ok("a notch back up (to 19): settles on 0", abs(y() - 0) < 0.01, "\(y())")
move(20); move(40); move(60); wait(settled)
ok("three quick notches down (to 60): settles on 91 once the wheel is still", abs(y() - 91) < 0.01, "\(y())")
edgesOK("91")
swipe([95, 100, 104, 108])
wait(settled)
ok("mid swipe (fingers still on the trackpad at 108): the list is left alone", abs(y() - 108) < 0.01, "\(y())")
ok("R2 finding 11 while the fingers are on the trackpad the list is not at rest (every row shows as it moves)", !IslandFitScrolled.shared.resting)
lift(); wait(settled)
ok("the swipe ends at 108 (part way into a row): settles on 128, the next row boundary the way it moved", abs(y() - 128) < 0.01, "\(y())")
edgesOK("128")
swipe([120, 100, 70]); lift(); wait(settled)
ok("a swipe back up that ends at 70: settles on 54", abs(y() - 54) < 0.01, "\(y())")
edgesOK("54, the reviewer's case")
swipe([100, 150, 175, 152]); lift(); wait(settled)
ok("a swipe to the end (its rubber band back to 152): rests at the end, the last row whole", abs(y() - 152) < 0.01, "\(y())")
edgesOK("the end, 152")
swipe([120, 60, 0, -25]); lift(); wait(settled)
ok("a swipe past the top (the rubber band at -25): settles at the top", abs(y() - 0) < 0.01, "\(y())")
move(29.3); wait(settled)
ok("within half a point of a row boundary: left where it is", abs(y() - 29.3) < 0.01, "\(y())")
v.stops = [0, 29, 54, 91, 128, 152]
ok("the settle view takes no clicks", v.hitTest(NSPoint(x: 5, y: 5)) == nil)
// The real list a point shorter than counted (the counts row at its natural height): never rests past its real end.
doc.setFrameSize(NSSize(width: 300, height: f.content - 1))
move(140); wait(settled)
ok("the list a point shorter: settles on its real end (151), never past it", abs(y() - 151) < 0.01, "\(y())")
// The glide itself: smooth (an ease out, every step the same way, in between points) and short, never a jump.
move(91); wait(settled)
move(95)
var path: [CGFloat] = []
let g0 = Date()
while Date().timeIntervalSince(g0) < settled { wait(0.008); path.append(y()) }
let steps = Array(Set(path)).sorted()
ok("the glide from 95 to 128 is smooth: only ever down the list, through several points in between, ending exactly on 128", zip(path, path.dropFirst()).allSatisfy { $0 <= $1 } && steps.filter { $0 > 95.5 && $0 < 127.5 }.count >= 4 && path.last == 128, "\(steps.map { Int($0) })")
print("glide samples: \(steps.map { String(format: "%.1f", $0) }.joined(separator: " "))")
v.attach(nil)
move(10); wait(settled)
ok("detached (the island closed): it no longer moves the list", abs(y() - 10) < 0.01, "\(y())")

print("\n\(n - bad)/\(n) passed")
exit(bad == 0 ? 0 : 1)
