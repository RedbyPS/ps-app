// Master 1.90: Force Touch middle click in process. Part 1 is the engine's own click logic tests, ported unchanged
// (~/Projects/middle-click 167969a, Tests/main.swift, types renamed): the click machine, the deaf rule, pauses and the
// save box sheet rule. Its helper only parts (a fresh copy of itself, the helper's own permission ask, its source
// layout) are replaced by part 2 (tests/middleclick-inproc-lifecycle.swift). Run: bash tests/middleclick-inproc-test.sh

import Foundation
import CoreGraphics

// Unit tests for MiddleClickMachine with made up event sequences. build.sh runs them before every
// build and stops if one fails. Run alone: ./build.sh test
//
// The Sim below plays the part of macOS: it records what the app under the cursor would get,
// in order, and feeds the events PSMiddleClicker posts back through the tap (as macOS does),
// either at once or later (to check nothing overtakes a posted event).

var failures = 0
var checks = 0
func check(_ ok: Bool, _ what: String, line: Int = #line) {
  checks += 1
  if !ok { failures += 1; print("FAIL (line \(line)): \(what)") }
}

struct Sim {
  var m = MiddleClickMachine()
  var t = 0.0
  /// What the app under the cursor receives, in order.
  var got: [String] = []
  /// Posted events not yet back through the tap.
  var pending: [String] = []
  /// false: posted events stay pending until pump() (a slow trip through macOS).
  var instant = true

  init(_ f: MiddleClickFirmness = .normal) { m.firmness = f }

  mutating func send(_ i: MiddleClickMachine.Input, after dt: Double = 0.01) {
    t += dt
    let name = Sim.name(i)
    let before = m.state, flying = m.inFlight
    func open(_ b: String) -> Bool { got.filter { $0 == "\(b) down" }.count > got.filter { $0 == "\(b) up" }.count }
    let openL = open("L"), openM = open("M")   // what the app holds down now (the poster's record)
    let v = m.handle(i, at: t)
    switch v {
    case .pass: if let name { got.append(name) }
    case .drop: break
    case .post(let outs): pending += outs.map { Sim.name($0, current: name) }
    }
    // As the tap does (round 4 recheck, finding 1): a down let through cuts the press before it; what is still queued
    // of it is dropped and a middle button of it is let go in its browser.
    if let r = MiddleClickCore.cut(i, v, before: before, flying: flying) {
      pending = []
      for b in r where b == .middle ? openM : openL { got.append(b == .middle ? "M up" : "L up") }
    }
    if instant { pump() }
  }
  mutating func tick(at time: Double) {
    t = time
    if case .post(let outs) = m.handle(.tick, at: t) { pending += outs.map { Sim.name($0, current: nil) } }
    if instant { pump() }
  }
  mutating func pump() {
    while !pending.isEmpty {
      let e = pending.removeFirst()
      check(m.handle(.ownEvent, at: t) == .pass, "own event passes")
      got.append(e)
    }
  }
  // Downs and ups only (drags and pressure are noise for most checks).
  var clicks: [String] { got.filter { $0.hasSuffix("down") || $0.hasSuffix("up") } }

  static func name(_ i: MiddleClickMachine.Input) -> String? {
    switch i {
    case .leftDown: return "L down"
    case .leftDragged: return "L drag"
    case .leftUp: return "L up"
    case .pressure(let s, _, _): return "pressure \(s)"
    case .quickLook: return "quick look"
    case .ownEvent, .tick: return nil
    }
  }
  static func name(_ o: MiddleClickMachine.Out, current: String?) -> String {
    switch o {
    case .current: return current ?? "?"
    case .held: return "L down"
    case .heldUp: return "L up"
    case .middleDown: return "M down"
    case .middleDrag: return "M drag"
    case .middleUp, .middleUpSynth: return "M up"
    }
  }
}

func test(_ name: String, _ body: () -> Void) {
  let before = failures
  body()
  print(failures == before ? "ok    \(name)" : "FAILED \(name)")
}

test("plain click: left down and up arrive, in order") {
  var s = Sim()
  s.send(.leftDown(x: 100, y: 100))
  check(s.got.isEmpty, "down is held back until we know")
  s.send(.pressure(stage: 1, pressure: 0.4, transition: 0))
  s.send(.leftUp)
  check(s.got == ["L down", "L up"], "got \(s.got)")
  check(s.m.state == .idle, "back to idle")
}

test("tap to click (no pressure events at all)") {
  var s = Sim()
  s.send(.leftDown(x: 5, y: 5)); s.send(.leftUp, after: 0.002)
  check(s.got == ["L down", "L up"], "got \(s.got)")
}

test("drag: tiny jitter is ignored, a real move gives the click back at once") {
  var s = Sim()
  s.send(.leftDown(x: 100, y: 100))
  s.send(.leftDragged(x: 101, y: 102))
  check(s.got.isEmpty, "jitter inside 4 points still held")
  s.send(.leftDragged(x: 108, y: 100))
  check(s.got == ["L down", "L drag"], "got \(s.got)")
  s.send(.leftDragged(x: 130, y: 100))
  s.send(.pressure(stage: 2, pressure: 0.5, transition: 0))
  s.send(.leftUp)
  check(s.got == ["L down", "L drag", "L drag", "pressure 2", "L up"], "a drag stays a drag even if pressed hard later: \(s.got)")
}

test("text selection with pressure wobbling in stage 1") {
  var s = Sim()
  s.send(.leftDown(x: 0, y: 0))
  s.send(.pressure(stage: 1, pressure: 0.3, transition: 0.1))
  s.send(.leftDragged(x: 20, y: 0))
  s.send(.pressure(stage: 1, pressure: 0.6, transition: 0.2))
  s.send(.leftDragged(x: 60, y: 2))
  s.send(.leftUp)
  check(s.clicks == ["L down", "L up"], "got \(s.got)")
  check(!s.got.contains { $0.hasPrefix("M") }, "no middle anything")
}

test("Force Touch press: a middle click, no left click, no Look Up") {
  var s = Sim()
  s.send(.leftDown(x: 300, y: 200))
  s.send(.pressure(stage: 1, pressure: 0.7, transition: 0.3))
  s.send(.pressure(stage: 2, pressure: 0.05, transition: 0))
  check(s.got == ["M down"], "middle down at the deep click: \(s.got)")
  s.send(.pressure(stage: 2, pressure: 0.4, transition: 0))
  s.send(.quickLook)
  s.send(.pressure(stage: 1, pressure: 0.2, transition: -0.5))
  s.send(.leftUp)
  check(s.got == ["M down", "M up"], "middle up when the finger lifts: \(s.got)")
  check(s.m.state == .idle, "idle after")
}

test("Force Touch press then drag: a middle drag") {
  var s = Sim()
  s.send(.leftDown(x: 0, y: 0))
  s.send(.pressure(stage: 2, pressure: 0.1, transition: 0))
  s.send(.leftDragged(x: 50, y: 0))
  s.send(.leftUp)
  check(s.got == ["M down", "M drag", "M up"], "got \(s.got)")
}

test("press then drag (not firm yet): normal drag") {
  var s = Sim()
  s.send(.leftDown(x: 0, y: 0))
  s.send(.pressure(stage: 1, pressure: 0.9, transition: 0.4))
  s.send(.leftDragged(x: 0, y: 30))
  s.send(.pressure(stage: 2, pressure: 0.2, transition: 0))
  s.send(.leftDragged(x: 0, y: 60))
  s.send(.leftUp)
  check(s.clicks == ["L down", "L up"], "got \(s.got)")
  check(s.got.contains("pressure 2"), "a later deep press goes to the app as usual")
}

test("fast double click, with posted events slow to come back") {
  var s = Sim()
  s.instant = false
  s.send(.leftDown(x: 10, y: 10))
  s.send(.leftUp, after: 0.06)
  s.send(.leftDown(x: 10, y: 10), after: 0.05)
  s.send(.leftUp, after: 0.06)
  s.pump()
  check(s.got == ["L down", "L up", "L down", "L up"], "got \(s.got)")
}

test("fast double click, posted events back at once") {
  var s = Sim()
  for _ in 0..<2 { s.send(.leftDown(x: 10, y: 10), after: 0.05); s.send(.leftUp, after: 0.05) }
  check(s.got == ["L down", "L up", "L down", "L up"], "got \(s.got)")
}

test("nothing overtakes a posted event (middle down still on its way)") {
  var s = Sim()
  s.instant = false
  s.send(.leftDown(x: 0, y: 0))
  s.send(.pressure(stage: 2, pressure: 0.1, transition: 0))
  s.send(.leftDragged(x: 10, y: 0))
  s.send(.leftUp)
  check(s.got.isEmpty, "all queued behind the middle down")
  s.pump()
  check(s.got == ["M down", "M drag", "M up"], "got \(s.got)")
}

test("long press held still: left down goes out after the hold time") {
  var s = Sim()
  s.send(.leftDown(x: 0, y: 0))
  s.tick(at: 0.3)
  check(s.got.isEmpty, "still waiting at 0.3 s")
  s.tick(at: 0.62)
  check(s.got == ["L down"], "released at 0.6 s: \(s.got)")
  s.send(.pressure(stage: 2, pressure: 0.3, transition: 0))
  s.send(.leftUp)
  check(s.got == ["L down", "pressure 2", "L up"], "late deep press is the Mac's own (Look Up): \(s.got)")
}

test("long press: finger lifts just as the timer fires (up must not beat the down)") {
  var s = Sim()
  s.instant = false
  s.send(.leftDown(x: 0, y: 0))
  s.tick(at: 0.61)
  s.send(.leftUp, after: 0.001)
  s.pump()
  check(s.got == ["L down", "L up"], "got \(s.got)")
}

test("firmness Light fires before the deep click, Normal at it, Firm after it") {
  var l = Sim(.light)
  l.send(.leftDown(x: 0, y: 0))
  l.send(.pressure(stage: 1, pressure: 0.8, transition: 0.3))
  check(l.got.isEmpty, "light: not yet at transition 0.3")
  l.send(.pressure(stage: 1, pressure: 0.9, transition: 0.6))
  check(l.got == ["M down"], "light: fires at transition 0.6: \(l.got)")

  var n = Sim(.normal)
  n.send(.leftDown(x: 0, y: 0))
  n.send(.pressure(stage: 1, pressure: 1, transition: 0.9))
  check(n.got.isEmpty, "normal: stage 1 is not enough")
  n.send(.pressure(stage: 2, pressure: 0, transition: 0))
  check(n.got == ["M down"], "normal: fires at stage 2")

  var f = Sim(.firm)
  f.send(.leftDown(x: 0, y: 0))
  f.send(.pressure(stage: 2, pressure: 0.1, transition: 0))
  check(f.got.isEmpty, "firm: stage 2 at 0.1 not enough")
  f.send(.pressure(stage: 2, pressure: 0.35, transition: 0))
  check(f.got == ["M down"], "firm: fires at 0.35")
  f.send(.leftUp)
  check(f.got == ["M down", "M up"], "got \(f.got)")
}

test("Firm: a deep click that never gets firm enough is still a normal click") {
  var s = Sim(.firm)
  s.send(.leftDown(x: 0, y: 0))
  s.send(.pressure(stage: 2, pressure: 0.1, transition: 0))
  s.send(.leftUp)
  check(s.got == ["L down", "L up"], "got \(s.got)")
}

test("stepping aside (off, 1Password or Signal in front, app stuck, tap paused)") {
  var a = MiddleClickMachine()
  _ = a.handle(.leftDown(x: 0, y: 0), at: 1)
  check(a.flush(buttonDown: true) == [.held], "button still down: the held down goes out, the real up follows")
  check(a.state == .idle, "idle")

  var b = MiddleClickMachine()
  _ = b.handle(.leftDown(x: 0, y: 0), at: 1)
  check(b.flush(buttonDown: false) == [.held, .heldUp], "the up went past while paused: a whole click, nothing lost")

  var c = MiddleClickMachine()
  _ = c.handle(.leftDown(x: 0, y: 0), at: 1)
  _ = c.handle(.pressure(stage: 2, pressure: 0.1, transition: 0), at: 1.1)
  check(c.flush(buttonDown: true) == [.middleUpSynth], "a middle press is always closed")

  var d = MiddleClickMachine()
  check(d.flush(buttonDown: false) == [], "idle: nothing to do")

  var e = Sim()
  e.send(.leftDown(x: 0, y: 0))
  _ = e.m.flush(buttonDown: true)
  e.send(.leftUp)
  check(e.m.state == .idle, "the real up after stepping aside passes and leaves it idle")
}

test("posted events lost: after 0.5 s events pass straight through again") {
  var m = MiddleClickMachine()
  _ = m.handle(.leftDown(x: 0, y: 0), at: 1)
  _ = m.handle(.leftUp, at: 1.05)   // posts 2, never come back
  check(m.inFlight == 2, "2 in flight")
  check(m.handle(.leftDown(x: 0, y: 0), at: 2) == .drop, "next press held as normal")
  check(m.inFlight == 0, "in flight cleared")
}

test("an up the tap missed: the next down starts a fresh press") {
  var s = Sim()
  s.send(.leftDown(x: 0, y: 0))
  s.send(.leftDragged(x: 40, y: 0))
  // the up is lost here
  s.send(.leftDown(x: 0, y: 0))
  s.send(.pressure(stage: 2, pressure: 0.1, transition: 0))
  s.send(.leftUp)
  check(s.clicks == ["L down", "M down", "M up"], "got \(s.got)")
}

test("pressure and Look Up events with no press pass untouched") {
  var s = Sim()
  s.send(.pressure(stage: 2, pressure: 0.5, transition: 0))
  s.send(.quickLook)
  check(s.got == ["pressure 2", "quick look"], "got \(s.got)")
}

test("Mission Control, Dock, menu bar, other apps: clicks pass at once, untouched") {
  var s = Sim()
  s.send(.leftDown(x: 400, y: 30, holdable: false))
  check(s.got == ["L down"], "the down goes through at once, no delay: \(s.got)")
  s.send(.pressure(stage: 1, pressure: 0.5, transition: 0))
  s.send(.leftUp)
  check(s.got == ["L down", "pressure 1", "L up"], "got \(s.got)")
  check(s.m.state == .idle, "idle")
}

test("not a browser: a firm press stays the Mac's own (no middle click, Look Up as usual)") {
  var s = Sim()
  s.send(.leftDown(x: 0, y: 0, holdable: false))
  s.send(.pressure(stage: 2, pressure: 0.3, transition: 0))
  s.send(.quickLook)
  s.send(.leftDragged(x: 50, y: 0))
  s.send(.leftUp)
  check(s.got == ["L down", "pressure 2", "quick look", "L drag", "L up"], "got \(s.got)")
  check(!s.got.contains { $0.hasPrefix("M") }, "no middle anything")
}

test("double click in Mission Control: both clicks straight through, in order") {
  var s = Sim()
  s.instant = false
  for _ in 0..<2 { s.send(.leftDown(x: 9, y: 9, holdable: false), after: 0.05); s.send(.leftUp, after: 0.05) }
  s.pump()
  check(s.got == ["L down", "L up", "L down", "L up"], "got \(s.got)")
}

test("browser click, then a Mission Control click: the second is never held") {
  var s = Sim()
  s.send(.leftDown(x: 0, y: 0))
  s.send(.leftUp)
  s.send(.leftDown(x: 0, y: 0, holdable: false))
  check(s.got == ["L down", "L up", "L down"], "got \(s.got)")
  check(s.m.state == .idle, "nothing held")
}

test("a missed up, then a down outside a browser: passes, nothing held") {
  var s = Sim()
  s.send(.leftDown(x: 0, y: 0))
  s.send(.leftDragged(x: 40, y: 0))   // passthrough
  s.send(.leftDown(x: 0, y: 0, holdable: false))
  check(s.m.state == .passthrough, "still passing")
  s.send(.leftUp)
  // Recheck 2: the given back left down whose up was missed is let go (once) before the new click's own up.
  check(s.got == ["L down", "L drag", "L down", "L up", "L up"], "got \(s.got)")
}

test("a middle press cut short by a down outside a browser: middle closed, down passes") {
  var s = Sim()
  s.send(.leftDown(x: 0, y: 0))
  s.send(.pressure(stage: 2, pressure: 0.1, transition: 0))
  s.send(.leftDown(x: 0, y: 0, holdable: false))
  // Round 4 recheck: the down passes untouched (never a copy); the middle is let go in its browser by the cut.
  check(s.got == ["M down", "L down", "M up"], "got \(s.got)")
  s.send(.leftUp)
  check(s.got.last == "L up" && s.m.state == .idle, "got \(s.got)")
}

test("pressure is only looked at while a browser press is held (near zero cost otherwise)") {
  var m = MiddleClickMachine()
  check(!m.wantsPressure, "idle: pressure ignored (every Mission Control swipe, scroll, gesture)")
  _ = m.handle(.leftDown(x: 0, y: 0, holdable: false), at: 1)
  check(!m.wantsPressure, "Mission Control / other app press: pressure ignored")
  _ = m.handle(.leftUp, at: 1.1)
  _ = m.handle(.leftDown(x: 0, y: 0), at: 2)
  check(m.wantsPressure, "browser press held: pressure matters")
  _ = m.handle(.leftDragged(x: 50, y: 0), at: 2.1)
  check(!m.wantsPressure, "became a drag: pressure ignored again")
  _ = m.handle(.leftUp, at: 2.2)
  _ = m.handle(.leftDown(x: 0, y: 0), at: 3)
  _ = m.handle(.pressure(stage: 2, pressure: 0, transition: 0), at: 3.1)
  check(m.wantsPressure, "middle press: pressure still matters (until the finger lifts)")
  _ = m.handle(.leftUp, at: 3.2)
  check(!m.wantsPressure, "after: ignored")
}

extension Sim {
  /// Pressure from the listen-only tap: fed to the machine only while it wants pressure, and the
  /// app always gets the pressure event itself (a listen-only tap cannot drop anything).
  mutating func listen(_ i: MiddleClickMachine.Input) {
    t += 0.01
    if m.wantsPressure, case .post(let outs) = m.handle(i, at: t) {
      pending += outs.map { Sim.name($0, current: nil) }
      if instant { pump() }
    }
    if let n = Sim.name(i) { got.append(n) }
  }
}

test("listen-only pressure: a firm press in a browser is still a clean middle click") {
  var s = Sim()
  s.send(.leftDown(x: 0, y: 0))
  s.listen(.pressure(stage: 1, pressure: 0.5, transition: 0))
  s.listen(.pressure(stage: 2, pressure: 0, transition: 0))
  s.listen(.pressure(stage: 1, pressure: 1, transition: 0.3))
  s.send(.leftUp)
  check(s.clicks == ["M down", "M up"], "no left click reached the app: \(s.got)")
}

test("listen-only pressure: a light click in a browser is a normal click") {
  var s = Sim()
  s.send(.leftDown(x: 0, y: 0))
  s.listen(.pressure(stage: 1, pressure: 0.4, transition: 0))
  s.send(.leftUp)
  check(s.clicks == ["L down", "L up"], "got \(s.got)")
}

test("listen-only pressure: Mission Control press, even pressed hard, stays the Mac's own") {
  var s = Sim()
  s.send(.leftDown(x: 0, y: 0, holdable: false))
  s.listen(.pressure(stage: 2, pressure: 0.5, transition: 0))
  s.send(.leftUp)
  check(s.got == ["L down", "pressure 2", "L up"], "got \(s.got)")
}

test("tap rebuild: a pause notice from both taps makes one rebuild, soon") {
  var h = MiddleClickTapHealth()
  check(h.paused(at: 100) == 0.3, "first notice: rebuild in 0.3 s")
  check(h.paused(at: 100) == nil, "the other tap's notice joins it")
  h.rebuilt(at: 100.3)
  check(!h.pending, "done")
  let w = h.paused(at: 101)
  check(w != nil && abs(w! - 4.3) < 1e-9, "another pause 0.7 s later: rebuilt, but not before 5 s since the last (\(String(describing: w)))")
  h.rebuilt(at: 105.3)
  check(h.paused(at: 200) == 0.3, "much later: soon again")
}

test("tap rebuild: browser clicks that stop carrying pressure rebuild the taps (1 Nov 2026)") {
  var h = MiddleClickTapHealth()
  check(!h.pressEnded(pressures: 0, at: 1) && !h.pressEnded(pressures: 0, at: 2) && !h.pressEnded(pressures: 0, at: 3)
        && !h.pressEnded(pressures: 0, at: 4), "pressure never seen (tap to click only, or Force Click off): never")
  check(!h.pressEnded(pressures: 9, at: 10), "a normal click with pressure")
  check(!h.pressEnded(pressures: 0, at: 11) && !h.pressEnded(pressures: 0, at: 12), "two quiet clicks: not yet")
  check(h.pressEnded(pressures: 0, at: 13), "third quiet click in a row: rebuild")
  check(h.paused(at: 13) == nil, "a pause notice now joins the rebuild already coming")
  h.rebuilt(at: 13)
  check(h.pressEnded(pressures: 8, at: 20) == false && h.dry == 0, "pressure back: all well")
}

test("tap rebuild: one quiet click between good ones never rebuilds") {
  var h = MiddleClickTapHealth()
  var any = false
  for i in 0..<30 { any = h.pressEnded(pressures: i % 3 == 0 ? 0 : 7, at: Double(i)) || any }
  check(!any, "a light tap with no pressure now and then is normal")
}

test("tap rebuild: pressure that stays away backs off, never loops") {
  var h = MiddleClickTapHealth()
  _ = h.pressEnded(pressures: 5, at: 0)
  var at: [Double] = []
  var t = 0.0
  while t < 2000 {
    t += 1
    if h.pressEnded(pressures: 0, at: t) { at.append(t); h.rebuilt(at: t) }
  }
  check(at.count >= 2 && at[0] == 3, "first rebuild at the third quiet click: \(at)")
  let gaps = zip(at.dropFirst(), at).map { $0 - $1 }
  check(gaps.first.map { $0 >= MiddleClickTapHealth.dryGap } ?? false, "then 30 s at the least: \(gaps)")
  check(zip(gaps.dropFirst(), gaps).allSatisfy { $0 >= $1 } && (gaps.max() ?? 0) <= MiddleClickTapHealth.dryGapMax + 3, "gaps grow, up to 10 min: \(gaps)")
  _ = h.pressEnded(pressures: 6, at: t + 1)
  check(h.dryGap == MiddleClickTapHealth.dryGap, "pressure back: the gap starts at 30 s again")
}

/// Plays the helper's main thread against macOS for `secs` seconds: while `on(t)` the pause condition
/// lasts (secure input), and every tap made then is paused at once. `seen(t)`: whether macOS says
/// secure input is on. Returns the rebuild times.
func calmRun(secs: Double, on: (Double) -> Bool, seen: (Double) -> Bool = { _ in false }, firstPause: Double = 1) -> [Double] {
  var c = MiddleClickPauseCalm()
  var rebuilds: [Double] = []
  var t = 0.0
  _ = c.paused(at: firstPause, secure: seen(firstPause))
  while t <= secs {
    if c.check(at: t, secure: seen(t)) {
      rebuilds.append(t); c.rebuilt(at: t)
      if on(t) { _ = c.paused(at: t + 0.001, secure: seen(t)) }   // the new taps are paused at once
    }
    t += 2
  }
  return rebuilds
}

test("pauses: 19 Nov 01:01, 12 minutes of pauses no longer make taps every 5 s") {
  // V1.65 made new taps every 5 s (144 in 12 minutes), each paused at once: deaf the whole time.
  let r = calmRun(secs: 900, on: { $0 < 720 })
  let during = r.filter { $0 < 720 }
  check(during.count <= 14, "at most a try a minute while it lasts: \(during.count) (\(during))")
  let after = r.first { $0 >= 720 }
  check(after != nil && after! - 720 <= 62, "made again within a minute after it ends: \(String(describing: after))")
  check(r.filter { $0 > 720 }.count == 1, "and then left alone: \(r)")
}

test("pauses: one short pause, made again once after 10 s of calm") {
  let r = calmRun(secs: 120, on: { _ in false }, firstPause: 1)
  check(r == [12], "once, 10 s after the pause: \(r)")
}

test("pauses: a pause notice from both taps is one episode, one log line") {
  var c = MiddleClickPauseCalm()
  check(c.paused(at: 5, secure: false), "first: one line")
  check(!c.paused(at: 5, secure: false), "the other tap's notice: no line")
  check(!c.paused(at: 9, secure: false), "another pause in the same episode: no line")
  check(!c.check(at: 18, secure: false), "9 s after the last pause: not yet")
  check(c.check(at: 20, secure: false), "10 s of calm: made again")
  check(!c.check(at: 22, secure: false), "once")
}

test("pauses: when macOS does say secure input, the taps are made again as it ends") {
  let r = calmRun(secs: 300, on: { $0 < 100 }, seen: { $0 < 100 })
  check(r.first.map { $0 >= 100 && $0 <= 102 } ?? false, "no tries while it says so, then within 2 s: \(r)")
}

test("pauses: the wait grows only while new taps are paused at once, and comes back to 10 s") {
  var c = MiddleClickPauseCalm()
  _ = c.paused(at: 0, secure: false)
  check(c.check(at: 10, secure: false), "10 s")
  c.rebuilt(at: 10); _ = c.paused(at: 10.001, secure: false)
  check(c.wait == 20, "paused at once: 20 s (\(c.wait))")
  check(!c.check(at: 28, secure: false) && c.check(at: 32, secure: false), "made again after 20 s")
  c.rebuilt(at: 32); _ = c.paused(at: 32.001, secure: false)
  check(c.wait == 40, "again: 40 s")
  check(!c.check(at: 70, secure: false) && c.check(at: 74, secure: false), "made again after 40 s"); c.rebuilt(at: 74)
  check(!c.check(at: 76, secure: false) && c.wait == MiddleClickPauseCalm.calm, "it held for 2 s: back to 10 s (\(c.wait))")
  _ = c.paused(at: 200, secure: false)
  check(c.wait == MiddleClickPauseCalm.calm, "a new pause much later is not an echo")
  var d = MiddleClickPauseCalm()
  for i in 0..<20 { let t = Double(i) * 100; _ = d.paused(at: t + 0.001, secure: false); d.rebuilt(at: t); _ = d.paused(at: t + 0.002, secure: false) }
  check(d.wait <= MiddleClickPauseCalm.waitMax, "never more than a minute: \(d.wait)")
}

test("deaf rule: a fresh copy that never saw pressure itself still acts when this Mac has (18 Nov update restart)") {
  var fresh = MiddleClickTapHealth()
  var any = false
  for i in 1...6 { any = fresh.pressEnded(pressures: 0, at: Double(i)) || any }
  check(!any, "never seen on this Mac (Force Click off, or tap to click only): never")
  var known = MiddleClickTapHealth(seenBefore: true)
  check(!known.pressEnded(pressures: 0, at: 1) && !known.pressEnded(pressures: 0, at: 2), "two quiet clicks: not yet")
  check(known.pressEnded(pressures: 0, at: 3), "seen on this Mac before: the third quiet click rebuilds")
  known.cancel()
  check(!known.pending, "a rebuild not needed (a pause is being waited out) leaves nothing pending")
  check(known.paused(at: 4) != nil, "so a later pause can still set one up")
}

// 21 Nov 2026, the developer: in Brave's save box only the sidebar (the colour tags) took clicks. Frames as measured on his Mac.
test("save box sheet: a Brave window with the save panel service's frame passes clicks straight through") {
  let sheet = CGRect(x: 169, y: 126, width: 1372, height: 830)       // Brave 1279, the sheet
  let main = CGRect(x: 0, y: 38, width: 1710, height: 1007)          // Brave 143, the browser window behind it
  let service = [sheet, CGRect(x: 0, y: 612, width: 500, height: 500), CGRect(x: 0, y: 0, width: 1, height: 1)]
  check(MiddleClickPanelHost.hosts([(1279, sheet), (143, main)], panels: service) == [1279], "the sheet only, never the browser window behind it")
  check(MiddleClickPanelHost.hosts([(1279, sheet), (143, main)], panels: []).isEmpty, "no panel service window: a centred second Brave window keeps middle clicks")
  check(MiddleClickPanelHost.hosts([(1279, sheet.offsetBy(dx: 0.5, dy: -0.5))], panels: service) == [1279], "half a point off still matches")
  check(MiddleClickPanelHost.hosts([(1279, sheet.offsetBy(dx: 3, dy: 0))], panels: service).isEmpty, "3 points off: another window")
  check(MiddleClickPanelHost.hosts([(7, CGRect(x: 0, y: 0, width: 1, height: 1)), (8, CGRect(x: 0, y: 0, width: 80, height: 40))],
                        panels: [CGRect(x: 0, y: 0, width: 1, height: 1), CGRect(x: 0, y: 0, width: 80, height: 40)]).isEmpty,
        "tiny service windows never count")
}

test("save box sheet: only AppKit's out of process panel services count, never the Dock or the wallpaper") {
  check(MiddleClickPanelHost.isPanelService("com.apple.appkit.xpc.openAndSavePanelService"), "the save panel service")
  check(MiddleClickPanelHost.isPanelService("com.apple.appkit.xpc.TrustedUIService"), "AppKit's other UI services")
  for id in ["com.apple.dock", "com.apple.WindowManager", "com.apple.ViewBridgeAuxiliary", "com.apple.notificationcenterui",
             "com.brave.Browser", "com.google.Chrome", "com.electron.slack", "org.whispersystems.signal-desktop", "com.1password.1password"] {
    check(!MiddleClickPanelHost.isPanelService(id), "\(id) is not a panel service")
  }
  check(!MiddleClickPanelHost.isPanelService(nil), "no bundle id: not one")
  // A full screen Brave window has the Dock's and the wallpaper's frame, which are not panel services, so it keeps middle clicks.
  let full = CGRect(x: 0, y: 0, width: 1710, height: 1112)
  check(MiddleClickPanelHost.hosts([(9, full)], panels: []).isEmpty, "full screen browser window: still a browser window")
}

// 1.93 (the developer, 19 Dec 2026): a firm press did nothing in DuckDuckGo. Its bundle id, as installed on his Mac, joins the list.
test("DuckDuckGo: its window at the normal level is a browser window; the exclusions still come first") {
  let ddg = "com.duckduckgo.macos.browser"
  check(MiddleClickWindows.isBrowser(ddg) && MiddleClickWindows.isBrowser("com.DuckDuckGo.macOS.browser"), "DuckDuckGo's exact id is a browser (case ignored)")
  check(!MiddleClickWindows.isBrowser("com.duckduckgo.macos") && !MiddleClickWindows.isBrowser("com.duckduckgo.macos.vpn"), "only that id, not its other apps")
  check(!MiddleClickWindows.isBrowser("com.duckduckgo.macos.browser.helper") && !MiddleClickWindows.isBrowser("com.duckduckgo.macos.browser.x"),
        "exact id only: no longer id under it (round 2)")
  check(MiddleClickWindows.isBrowser("com.brave.Browser.beta") && MiddleClickWindows.isBrowser("com.google.Chrome.canary"), "the other browsers keep their Beta and Canary builds")
  let before = ["com.brave.browser", "com.google.chrome", "com.apple.safari", "com.apple.safaritechnologypreview",
                "company.thebrowser.browser", "company.thebrowser.dia", "org.mozilla.firefox", "com.microsoft.edgemac",
                "com.vivaldi.vivaldi", "com.operasoftware.opera", "com.kagi.kagimacos", "org.chromium.chromium", "app.zen-browser.zen"]
  check(MiddleClickWindows.browsers == before + [ddg], "the 1.92 list is unchanged, DuckDuckGo only added at the end")
  check(!MiddleClickWindows.isBrowser("com.1password.1password") && MiddleClickWindows.appInfo(bundleID: "com.1password.1password").protected
        && MiddleClickWindows.appInfo(bundleID: "org.whispersystems.signal-desktop").protected, "1Password and Signal stay protected")

  func win(_ num: Int, pid: Int, layer: Int = 0, frame: CGRect? = nil) -> [String: Any] {
    var w: [String: Any] = ["kCGWindowOwnerPID": pid, "kCGWindowNumber": num, "kCGWindowLayer": layer, "kCGWindowIsOnscreen": true]
    if let f = frame { w["kCGWindowBounds"] = f.dictionaryRepresentation as NSDictionary }
    return w
  }
  let who = R4Who()
  who.table[201] = (ddg, 1000)
  who.table[202] = ("com.1password.1password", 7)
  who.table[203] = ("org.whispersystems.signal-desktop", 8)
  who.table[204] = ("com.apple.appkit.xpc.openAndSavePanelService", 9)
  who.table[205] = ("com.brave.Browser", 10)
  let sheet = CGRect(x: 169, y: 126, width: 1372, height: 830)
  let q = DispatchQueue(label: "test.ddg.windows")
  let w = MiddleClickWindows(queue: q, list: { [
    win(30, pid: 202), win(31, pid: 203),                       // 1Password and Signal, listed first
    win(20, pid: 201, frame: CGRect(x: 0, y: 38, width: 1710, height: 1007)),
    win(21, pid: 201, layer: 3),                                // a DuckDuckGo window above the normal level
    win(22, pid: 201, frame: sheet),                            // a DuckDuckGo window holding a save box sheet
    win(40, pid: 204, frame: sheet),                            // the save panel service's window with the same frame
    win(50, pid: 205, frame: CGRect(x: 10, y: 10, width: 800, height: 600)),
  ] }, identity: who.identity)
  w.refresh(); q.sync {}
  check(w.kind(20) == .browser && w.browserProcess(20)?.bundleID == ddg && w.browserProcess(20)?.pid == 201, "a normal level DuckDuckGo window is eligible, with its owner kept")
  check(w.kind(21) == .systemUI(layer: 3) && w.browserOwner(21) == nil, "a DuckDuckGo window at another level is not")
  check(w.kind(22) == .other && w.browserOwner(22) == nil, "a DuckDuckGo window holding a system panel passes clicks straight through")
  check(w.kind(30) == nil && w.kind(31) == nil, "1Password and Signal windows are never in the cache")
  who.lk.lock(); let dates = who.dateReads; who.lk.unlock()
  check(!dates.contains(202) && !dates.contains(203), "no launch time is read for 1Password or Signal")
  check(w.kind(50) == .browser && w.browserProcess(50)?.bundleID == "com.brave.Browser", "an existing browser is unchanged")
}

runLifecycleTests()
print("\(checks) checks, \(failures) failed")
exit(failures == 0 ? 0 : 1)
