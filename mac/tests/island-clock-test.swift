import Foundation
import CoreGraphics
// Run: bash tests/island-clock-test.sh. The island's timer and stopwatch (Sources/IslandClockCore.swift, Master 1.80). The page's copy
// of the same rules is web src/core/islandclock.ts (tests/islandclock.test.ts).
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
typealias K = IslandClockCore
let T0 = 1_795_000_000.0
func page(_ o: [String: Any] = [:]) -> [String: Any] {
  var d: [String: Any] = ["id": "t1", "since": T0 * 1000, "est": 0, "show": "watch", "on": true, "kind": "watch", "timer": "ring", "watch": "digits", "dock": NSNull()]
  for (k, v) in o { d[k] = v }
  return d
}
func C(_ o: [String: Any] = [:]) -> ClockIn { K.from(page(o))! }

// 1. the page's part
let c0 = C()
ok("read: seconds, what shows, the designs", c0.since == T0 && c0.shows == .watch && c0.design == "digits" && c0.dock == nil && c0.on == true)
ok("nothing: no id, no start", K.from(nil) == nil && K.from(page(["id": ""])) == nil && K.from(page(["since": "x"])) == nil)
ok("never a timer with no expected time (the stopwatch instead)", C(["show": "timer", "est": 0]).shows == .watch && C(["show": "timer", "est": 30]).shows == .timer)
ok("nothing on: Turn on timer", C(["show": NSNull(), "on": false]).shows == nil && C(["show": NSNull()]).design == nil)
ok("odd designs fall back", C(["timer": "spiral", "watch": "sundial"]).timer == "ring" && C(["timer": "spiral", "watch": "sundial"]).watch == "digits")
ok("the spot, kept on the screen", C(["dock": ["x": 0.9, "y": 0.1]]).dock == CGPoint(x: 0.9, y: 0.1) && C(["dock": ["x": 3, "y": -2]]).dock == CGPoint(x: 1, y: 0) && C(["dock": ["x": "a"]]).dock == nil)
ok("the page's words or the same defaults", C(["words": ["turnOn": "Start a timer"]]).words.turnOn == "Start a timer" && C().words.turnOn == "Turn on timer" && C().words.reset == "Reset to default")

// 2. the designs
ok("10 timers and 10 stopwatches, all different, the 1.77 looks kept",
   K.timers.count == 10 && K.watches.count == 10 && Set((K.timers + K.watches).map { $0.k }).count == 20
   && ["ring", "sand", "text", "line", "cw", "bar", "dot", "pie"].allSatisfy { K.isTimer($0) })
ok("the same ids as the page", K.timers.map { $0.k } == ["ring", "cw", "sand", "text", "line", "bar", "pie", "dot", "battery", "candle"]
   && K.watches.map { $0.k } == ["digits", "words", "sweep", "orbit", "fill", "pulse", "ticks", "stack", "flip", "comet"])
ok("line and bar are drawn along the island", K.drawnOnIsland("line") && K.drawnOnIsland("bar") && !K.drawnOnIsland("ring"))

// 3. the numbers
let c45 = C(["est": 45, "show": "timer", "kind": "timer"])
ok("time left from full to empty", K.left(c45, now: T0) == 1 && K.left(c45, now: T0 + 15 * 60) == 2.0 / 3 && K.left(c45, now: T0 + 3600) == 0 && K.left(c0, now: T0) == 0)
ok("seconds left and spent", K.leftSecs(c45, now: T0 + 60) == 44 * 60 && K.leftSecs(c0, now: T0) == nil && K.elapsed(c0, now: T0 + 90) == 90 && K.elapsed(c0, now: T0 - 5) == 0)
ok("digits", K.digits(0) == "0:00" && K.digits(754) == "12:34" && K.digits(3723) == "1:02:03")
ok("plain words", K.spentShort(59) == "0m" && K.spentShort(720) == "12m" && K.spentShort(3900) == "1h 5m" && K.leftShort(15.5 * 60) == "16m")
ok("a 5 second sample: a timer full to empty, a stopwatch through an hour", K.sampleLeft(0) == 1 && K.sampleLeft(2.5) == 0.5 && K.sampleLeft(9) == 0
   && K.sampleElapsed(0) == 0 && K.sampleElapsed(5) == 3600 && K.sampleElapsed(10) == 3600)
ok("the pop springs in, overshoots once, and settles; Reduce motion: straight there",
   K.pop(0, reduce: false) == 0 && K.pop(1, reduce: false) == 1 && (0...70).map { K.pop(Double($0) / 100, reduce: false) }.contains { $0 > 1.01 } && K.pop(0.1, reduce: true) == 1)

// 4. what goes to the page
ok("a design: that family, on", (K.pick("candle")?["timer"] as? String) == "candle" && (K.pick("candle")?["kind"] as? String) == "timer"
   && (K.pick("orbit")?["kind"] as? String) == "watch" && (K.pick("orbit")?["on"] as? Bool) == true && K.pick("hologram") == nil)
ok("JSON the page reads", K.json(K.turnOff) == "{\"on\":false}" && K.json(K.reset) == "{\"dock\":null}" && K.json(K.moved(CGPoint(x: 0.123456, y: 0.5))) == "{\"dock\":{\"x\":0.1235,\"y\":0.5}}")

// 5. the spot off the island
let vis = CGRect(x: 0, y: 0, width: 1000, height: 800), sz = K.dockSize
let f = K.frame(for: CGPoint(x: 0.5, y: 0.25), visible: vis, size: sz)
ok("a spot: its centre there (y from the top)", abs(f.midX - 500) < 1 && abs(f.midY - 600) < 1)
ok("a corner: kept fully on the screen", K.frame(for: CGPoint(x: 1, y: 1), visible: vis, size: sz) == CGRect(x: 1000 - sz.width, y: 0, width: sz.width, height: sz.height))
let back = K.spot(center: CGPoint(x: f.midX, y: f.midY), visible: vis)
ok("the spot from where it was let go, and back again", abs(back.x - 0.5) < 0.001 && abs(back.y - 0.25) < 0.001)
let isl = CGRect(x: 400, y: 760, width: 200, height: 34)
ok("let go over the island or just round it: home", K.backOnIsland(center: CGPoint(x: 500, y: 770), island: isl) && K.backOnIsland(center: CGPoint(x: 610, y: 750), island: isl)
   && !K.backOnIsland(center: CGPoint(x: 500, y: 600), island: isl) && !K.backOnIsland(center: CGPoint(x: 500, y: 770), island: nil))
ok("its window is small (never the screen's size)", sz.width <= 120 && sz.height <= 80)

// 6. the views (read as text: they need a window to run)
let root = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
let dock = (try? String(contentsOfFile: root + "/Sources/IslandTimerDock.swift", encoding: .utf8)) ?? ""
let island = (try? String(contentsOfFile: root + "/Sources/Island.swift", encoding: .utf8)) ?? ""
ok("every design has a face", (K.timers + K.watches).filter { $0.k != "ring" }.allSatisfy { dock.contains("case \"\($0.k)\"") })
ok("windows never take focus and join every desktop", dock.contains(".nonactivatingPanel") && dock.contains("IslandPlace.spaces") && !dock.contains("makeKey") && !dock.contains("NSApp.activate"))
ok("never over 1Password or Signal, never while locked", dock.contains("Protected.front") && dock.contains("MacState.locked()"))
ok("hidden windows are ordered out, never left invisible on screen", dock.contains("orderOut(nil)"))
ok("sounds only with the island's sounds on and Do Not Disturb letting them through", dock.contains("HatchCore.soundsKey") && dock.contains("DND.shared.mutes(\"sounds\")"))
ok("Reduce motion is read", dock.contains("accessibilityDisplayShouldReduceMotion"))
ok("Esc and a click elsewhere close the menu", dock.contains("keyCode == 53") && dock.contains("addGlobalMonitorForEvents"))
ok("the island: far right slot, the bar along the edge, the hover row", island.contains("IslandClockSlot(") && island.contains("IslandClockEdge(") && island.contains("IslandClockHover("))

print("\n\(n - bad) of \(n) passed")
exit(bad == 0 ? 0 : 1)
