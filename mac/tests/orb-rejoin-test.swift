import Foundation
import CoreGraphics
// Run: bash tests/orb-rejoin-test.sh. The Dynamic Orb on a screen switch (Sources/OrbScreenCore.swift, with the island's
// watchdog Sources/IslandRejoinCore.swift shared). Pure values: no window, no scene, no sound.
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
typealias C = IslandRejoinCore
typealias S = OrbScreenCore
let T = 1_765_600_000.0

/// The orb's panel as the watchdog sees it, with the defaults of an orb on screen and nothing in the way.
func orb(_ t: Double, visible: Bool = true, on: Bool = false, orbOn: Bool = true, blocked: Bool = false, held: Bool = false) -> C.Input {
  S.rejoinInput(panelVisible: visible, onActiveSpace: on, orbOn: orbOn, blocked: blocked, held: held, now: t)
}
/// Before Master 1.90 the only way the orb's panel was ordered in again: the frame code, and only when it was ordered out.
func oldOrdersIn(visible: Bool, onActiveSpace: Bool) -> Bool { !visible }
/// Before Master 1.90 the frame was set again only when this held.
func oldNeedsFrame(rect: CGRect, placed: CGRect?, visible: Bool) -> Bool { rect != placed || !visible }

// ---------- the regression: ordered in (isVisible) but off the desktop in front ----------
do {
  ok("old logic: a panel that is visible but off the desktop in front is never ordered in again", oldOrdersIn(visible: true, onActiveSpace: false) == false)
  ok("the frame code keeps that rule (a second order in is the watchdog's, never the frame code's)", S.orderIn(visible: true) == false && S.orderIn(visible: false) == true)
  var c = C(who: "Master orb")
  let d = c.step(orb(T), why: "desktop change")
  ok("new: the desktop change finds it missing and puts it back, with no chat change", d.action == .rejoin)
  ok("one line, the orb's own name, with why", d.logs == ["Master orb: missing from this desktop (desktop change), putting it back"])
  ok("and looks again by itself (the resting display link does not matter)", d.recheckIn == C.settle + 0.05)
  let r = c.step(orb(T + 0.65), why: "check")
  ok("still missing after the put back: a new window", r.action == .rebuild)
  ok("which it says once", r.logs == ["Master orb: still missing after putting it back (2 checks), making it a new window (1 this hour)"])
  let b = c.step(orb(T + 1.3, on: true), why: "check")
  ok("back on the new window: one line, then quiet", b.action == .none && b.recheckIn == nil && b.logs == ["Master orb: back on this desktop after 2 checks in 1 s, on a new window"])
  ok("state cleared for next time", c.missingSince == nil && c.checks == 0 && c.rejoinsThisWindow == 0)
}

// ---------- the put back alone mends it ----------
do {
  var c = C(who: "Master orb")
  _ = c.step(orb(T), why: "desktop change")
  let b = c.step(orb(T + 0.65, on: true), why: "check")
  ok("back after one put back: no new window", b.action == .none && b.logs == ["Master orb: back on this desktop after 1 checks in 1 s"])
  ok("on the desktop in front from the start: nothing done, nothing written", c.step(orb(T + 5, on: true), why: "desktop change") == C.Decision(action: .none, recheckIn: nil))
}

// ---------- just shown: macOS gets its moment ----------
do {
  var c = C(who: "Master orb")
  c.shown(now: T)
  let d = c.step(orb(T + 0.1), why: "placed")
  ok("missing right after it was ordered in waits, writes nothing", d.action == .wait && d.logs.isEmpty && (d.recheckIn ?? 0) > 0)
  ok("on the desktop by then: nothing, nothing written", c.step(orb(T + 0.7, on: true), why: "check") == C.Decision(action: .none, recheckIn: nil))
}

// ---------- suppression: never shows an orb the rest of the code hides ----------
do {
  var c = C(who: "Master orb")
  let none = C.Decision(action: .none, recheckIn: nil)
  ok("blocked (1Password or Signal in front, Sleep, Lullaby, Sentry, screen saver, lock): nothing, no look again", c.step(orb(T, blocked: true), why: "desktop change") == none)
  ok("blocked also when the panel is somehow still visible: input says not visible and paused", orb(T, blocked: true).visible == false && orb(T, blocked: true).paused)
  ok("tucked in the island (orb not drawn, the island owns it): nothing, even with the panel visible", c.step(orb(T, orbOn: false), why: "island") == none)
  ok("panel ordered out (switched off, under two chats, hidden): nothing", c.step(orb(T, visible: false), why: "desktop change") == none)
  ok("held (pressed, dragged, a chat picked up): nothing, no look again", c.step(orb(T, held: true), why: "desktop change") == none)
  ok("none of those started a missing spell or wrote a line", c.missingSince == nil && c.checks == 0)
}

// ---------- a switch while the pointer holds it, then the release ----------
do {
  var c = C(who: "Master orb")
  let d = c.step(orb(T, held: true), why: "desktop change")
  ok("missing while dragged: no action and no look again (no retries while held)", d == C.Decision(action: .none, recheckIn: nil))
  let r = c.step(orb(T + 2), why: "drag")
  ok("on release the next look finds it and puts it back", r.action == .rejoin && r.logs == ["Master orb: missing from this desktop (drag), putting it back"])
  var c2 = C(who: "Master orb")
  _ = c2.step(orb(T, held: true), why: "desktop change")
  c2.shown(now: T + 1.9)                         // the release ordered it in again a moment ago
  let w = c2.step(orb(T + 2), why: "drag")
  ok("on release just after it was ordered in: it waits for macOS first", w.action == .wait && w.logs.isEmpty && w.recheckIn != nil)
  let r2 = c2.step(orb(T + 2.6), why: "check")
  ok("then puts it back", r2.action == .rejoin)
}

// ---------- many switches in a row: no loop, the limit holds, quiet logs ----------
do {
  var c = C(who: "Master orb")
  var t = T, logs: [String] = [], rebuilds: [Double] = [], rejoins = 0
  for i in 0 ..< 400 {                           // a switch every 3 s for 20 min, stranded each time, plus its own looks again
    let d = c.step(orb(t), why: i % 2 == 0 ? "desktop change" : "check")
    logs += d.logs
    if d.action == .rebuild { rebuilds.append(t) }
    if d.action == .rejoin { rejoins += 1 }
    t += 3
  }
  ok("new windows never closer than the gap", zip(rebuilds, rebuilds.dropFirst()).allSatisfy { $1 - $0 >= C.rebuildGap })
  ok("at most \(C.maxRebuildsPerHour) new windows in the hour", rebuilds.count <= C.maxRebuildsPerHour)
  ok("one put back per window", rejoins <= rebuilds.count + 1)
  ok("a few lines, never one per switch (\(logs.count))", logs.count <= 2 * C.maxRebuildsPerHour + 2)
  ok("every line is the orb's", logs.allSatisfy { $0.hasPrefix("Master orb: ") })
}
do {
  // the same switches, each one found it fine: nothing at all
  var c = C(who: "Master orb")
  var quiet = true
  for i in 0 ..< 200 { let d = c.step(orb(T + Double(i), on: true), why: "desktop change"); if d != C.Decision(action: .none, recheckIn: nil) { quiet = false } }
  ok("200 switches with the orb in place: no action, no line, no look again", quiet)
}

// ---------- the island keeps its own words ----------
do {
  var c = C()
  ok("the island's lines are unchanged", c.step(C.Input(visible: true, onActiveSpace: false, dragging: false, paused: false, now: T), why: "desktop change").logs == ["Master island: missing from this desktop (desktop change), putting it back"])
}

// ---------- displays: the same rectangle on another screen is another place ----------
do {
  let local = CGRect(x: 1200, y: 700, width: 160, height: 120)
  let air = CGRect(x: 0, y: 0, width: 1470, height: 956)
  let ext = CGRect(x: 1470, y: 0, width: 1470, height: 956)   // same size, to its right
  ok("old logic: same local rectangle, other screen, panel visible: the frame stays where it was", oldNeedsFrame(rect: local, placed: local, visible: true) == false)
  ok("new: the frame is set again", S.needsFrame(rect: local, placed: local, screen: ext, placedOn: air, visible: true))
  ok("the same screen moved in the global space (rearranged): set again", S.needsFrame(rect: local, placed: local, screen: air.offsetBy(dx: 0, dy: -200), placedOn: air, visible: true))
  ok("nothing changed: left alone (no work while it rests)", !S.needsFrame(rect: local, placed: local, screen: air, placedOn: air, visible: true))
  ok("never placed yet: set", S.needsFrame(rect: local, placed: nil, screen: air, placedOn: nil, visible: false))
  ok("the drawn rectangle changed: set, as before", S.needsFrame(rect: local.offsetBy(dx: 8, dy: 0), placed: local, screen: air, placedOn: air, visible: true))

  let builtIn = OrbDisplay(id: 1, frame: air), monitor = OrbDisplay(id: 2, frame: ext)
  ok("first pick: counts as moved (the display link starts on it)", S.moved(from: nil, to: builtIn))
  ok("a display added, the orb's own screen unchanged: not moved (the display link is left running)", !S.moved(from: builtIn, to: builtIn))
  ok("the screen with the camera went away (lid closed), the orb now on the other display: moved", S.moved(from: builtIn, to: monitor))
  ok("the same display at a new place or size: moved", S.moved(from: builtIn, to: OrbDisplay(id: 1, frame: air.offsetBy(dx: -1470, dy: 0))))
  ok("a new display with the same frame as the old one: moved", S.moved(from: builtIn, to: OrbDisplay(id: 3, frame: air)))
  ok("no screen at all: moved (nothing to keep)", S.moved(from: builtIn, to: nil))
}

print("\(n - bad)/\(n) passed")
exit(bad == 0 ? 0 : 1)
