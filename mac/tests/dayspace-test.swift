// Run: bash tests/dayspace-test.sh
// The End day card on every desktop and screen (Master 1.90, Sources/DayCardSpaceCore.swift with the island's IslandRejoinCore).
// Pure values only: no window, no scene, no sound, no PS_SELFTEST.
import Foundation
import CoreGraphics

var pass = 0, fail = 0
func ok(_ name: String, _ cond: Bool) { if cond { pass += 1 } else { fail += 1; print("FAIL \(name)") } }

// A model of DayCardWindow: the card's window and what the watchdog does to it (followSpace, joinAllSpaces, rebuildPanel).
struct Win { var visible = true; var onActive = true; var stranded = false; var level = 26; var ignoresMouse = false; var id = 1 }
struct Card {
  var open = true, closing = false, held = false, locked = false
  var win = Win()
  var core = IslandRejoinCore()
  var seenPresence: String? = "dock"
  var logs: [String] = []
  var rejoins = 0, rebuilds = 0
  var lastRecheck: Double?
  // What the card itself says and has done: the watchdog must never change these.
  var answered: [String] = [], cardKey = "2026-12-15T18:00:00.000Z", status = "open", closingFlag = false
  mutating func joinAll() {
    rejoins += 1
    guard open, !closing, win.visible, !win.onActive else { return }
    if !win.stranded { win.onActive = true }   // a plain put back mends a window macOS still keeps on every desktop
  }
  mutating func rebuild() {
    guard open, !closing else { return }
    rebuilds += 1
    let level = win.level
    win = Win(visible: true, onActive: true, stranded: false, level: level, ignoresMouse: false, id: win.id + 1)
  }
  mutating func follow(_ why: String, now: Double, presence: String = "dock") {
    let shown = DayCardSpaceCore.watched(open: open, windowVisible: win.visible, closing: closing)
    if DayCardSpaceCore.nudge(presenceChanged: seenPresence != nil && seenPresence != presence, watched: shown, onActiveSpace: win.onActive,
                              paused: DayCardSpaceCore.paused(held: held, locked: locked)) {
      joinAll(); core.shown(now: now)
    }
    if shown { seenPresence = presence }
    let d = core.step(DayCardSpaceCore.input(open: open, windowVisible: win.visible, closing: closing, onActiveSpace: win.onActive,
                                             held: held, locked: locked, now: now), why: why)
    logs += DayCardSpaceCore.lines(d.logs)
    lastRecheck = d.recheckIn
    switch d.action {
    case .none, .wait: break
    case .rejoin: joinAll()
    case .rebuild: rebuild()
    }
  }
  /// The old code: a desktop change did nothing to the card, and the minute resend returned early for the same open card.
  mutating func oldDesktopChange() {}
}

// ---- 1. the regression: an open card on the wrong desktop ----
var old = Card(); old.win.onActive = false; old.win.stranded = true
for _ in 0..<10 { old.oldDesktopChange() }
ok("old: an open card left on another desktop stays missing (nothing looked at it again)", old.win.onActive == false && old.rejoins == 0 && old.rebuilds == 0)

var c = Card(); c.core.shown(now: 0)
c.win.onActive = false   // a desktop switch left it behind (a window macOS still keeps on every desktop)
c.follow("desktop change", now: 10)
ok("wrong desktop: put back once at once", c.rejoins == 1 && c.win.onActive && c.rebuilds == 0)
ok("wrong desktop: one line, the card's own name", c.logs == ["Master day card: missing from this desktop (desktop change), putting it back"])
c.follow("check", now: 10.7)
ok("wrong desktop: back, one line with the count", c.logs.count == 2 && c.logs[1].hasPrefix("Master day card: back on this desktop after 1 checks"))
ok("wrong desktop: clickable (same window, mouse on)", c.win.id == 1 && !c.win.ignoresMouse && c.lastRecheck == nil)

// A window macOS stopped keeping on every desktop: put back fails, then a new window, which is on the desktop in front.
var s = Card(); s.win.onActive = false; s.win.stranded = true
s.follow("desktop change", now: 100)
ok("stranded: put back first", s.rejoins == 1 && !s.win.onActive && s.lastRecheck != nil)
s.follow("check", now: 100.3)
ok("stranded: waits for macOS (settle) before judging", s.rebuilds == 0)
s.follow("check", now: 100.7)
ok("stranded: then a new window", s.rebuilds == 1 && s.win.onActive && s.win.id == 2)
ok("stranded: the new window keeps the level and takes clicks", s.win.level == 26 && !s.win.ignoresMouse)
s.follow("check", now: 101.4)
ok("stranded: back, says it was on a new window", s.logs.last?.contains("on a new window") == true && s.lastRecheck == nil)
ok("stranded: card, answer and status untouched", s.answered.isEmpty && s.status == "open" && s.open && !s.closingFlag)

// ---- 2. just shown: macOS gets its moment ----
var j = Card(); j.core.shown(now: 50); j.win.onActive = false
j.follow("shown", now: 50.1)
ok("just shown: not judged yet, looked at again", j.rejoins == 0 && j.lastRecheck != nil && j.logs.isEmpty)

// ---- 3. foreground, anchor and display transitions ----
// The island stepped out of the Dock for a full screen app (and put its own window back): the open card is put back once.
var f = Card(); f.core.shown(now: 0); f.win.onActive = false
f.follow("island moved over or off a full screen app", now: 5, presence: "overFullScreen")
ok("full screen: put back with the island", f.rejoins >= 1 && f.win.onActive)
var f2 = Card(); f2.core.shown(now: 0)
f2.follow("island moved over or off a full screen app", now: 5, presence: "overFullScreen")
ok("full screen: on the desktop already, nothing done", f2.rejoins == 0 && f2.logs.isEmpty)
ok("nudge: only on a change, open, missing, not paused",
   DayCardSpaceCore.nudge(presenceChanged: true, watched: true, onActiveSpace: false, paused: false)
   && !DayCardSpaceCore.nudge(presenceChanged: false, watched: true, onActiveSpace: false, paused: false)
   && !DayCardSpaceCore.nudge(presenceChanged: true, watched: false, onActiveSpace: false, paused: false)
   && !DayCardSpaceCore.nudge(presenceChanged: true, watched: true, onActiveSpace: true, paused: false)
   && !DayCardSpaceCore.nudge(presenceChanged: true, watched: true, onActiveSpace: false, paused: true))
var f3 = Card(); f3.core.shown(now: 0); f3.win.onActive = false; f3.win.stranded = true
f3.follow("x", now: 5, presence: "overFullScreen")
let afterNudge = f3.rejoins
f3.follow("x", now: 5.1, presence: "overFullScreen")
ok("full screen: one nudge per change, never a loop", afterNudge == 1 && f3.rejoins == 1)

// Placement after a desktop or screen change.
let main = CGRect(x: 0, y: 0, width: 1512, height: 982), ext = CGRect(x: 1512, y: 0, width: 2560, height: 1440)
let here = CGRect(x: 600, y: 700, width: 348, height: 204), there = CGRect(x: 1600, y: 1100, width: 348, height: 204)
func place(_ open: Bool = true, closing: Bool = false, standIn: Bool = false, anchored: Bool = true, current: CGRect = here, target: CGRect = there,
           placedOn: CGRect? = main, screens: [CGRect] = [main, ext]) -> CGRect? {
  DayCardSpaceCore.placeAgain(open: open, closing: closing, standIn: standIn, anchored: anchored, current: current, target: target, placedOn: placedOn, screens: screens)
}
ok("place: under the real island, wherever it went (another display)", place() == there)
ok("place: already there, nothing", place(target: here) == nil)
ok("place: closed card is never moved", place(false) == nil)
ok("place: a card on its way back into the island is never moved", place(closing: true) == nil)
ok("place: stand-in, its screen still there, stays put", place(standIn: true, anchored: false) == nil)
ok("place: stand-in, its screen gone, onto the screen in use", place(standIn: true, anchored: false, placedOn: ext, screens: [main]) == there)
ok("place: stand-in, its screen moved in the global space", place(standIn: true, anchored: false, placedOn: main, screens: [main.offsetBy(dx: 0, dy: 200), ext]) == there)
ok("place: stand-in, its screen resized", place(standIn: true, anchored: false, placedOn: main, screens: [CGRect(x: 0, y: 0, width: 1800, height: 1169)]) == there)
ok("place: island went after the card came out, screen still there: stays put", place(anchored: false) == nil)
ok("place: island went and its screen went: onto the screen in use", place(anchored: false, placedOn: ext, screens: [main]) == there)
ok("place: stand-in with the real island back stays on the stand-in's place", place(standIn: true, anchored: true) == nil)
ok("place: never placed yet goes to its place", place(standIn: true, anchored: false, placedOn: nil) == there)

// ---- 4. same card resend: nothing reordered or reset ----
var r = Card(); r.core.shown(now: 0)
let before = r
// The resend path (fromPage, same open card) does not call the watchdog at all (source check in dayspace-test.sh);
// and even a check on a card that is in place changes nothing.
for t in stride(from: 60.0, through: 600, by: 60) { r.follow("check", now: t) }
ok("resend or check in place: no put back, no new window, no line", r.rejoins == 0 && r.rebuilds == 0 && r.logs.isEmpty && r.win.id == before.win.id)

// ---- 5. many desktop switches: bounded ----
var m = Card(); m.win.onActive = false; m.win.stranded = true
var t = 1000.0, madeAt: [Double] = []
for i in 0..<400 {
  m.follow(i % 3 == 0 ? "desktop change" : "check", now: t)
  if m.rebuilds > madeAt.count { madeAt.append(t); m.win.onActive = false; m.win.stranded = true }   // each new window strands again
  t += 1
}
let gaps = zip(madeAt.dropFirst(), madeAt).map { $0 - $1 }
ok("many switches: at most 4 new windows an hour", madeAt.count <= 4 && madeAt.count >= 1)
ok("many switches: at least 30 s between new windows", gaps.allSatisfy { $0 >= 30 - 1e-9 })
ok("many switches: a handful of lines", m.logs.count <= 12)
ok("many switches: every line is the card's", m.logs.allSatisfy { $0.hasPrefix("Master day card: ") })
var calm = Card(); calm.core.shown(now: 0)
for i in 0..<200 { calm.follow("desktop change", now: Double(i) * 2 + 10) }
ok("200 switches with the card in place: nothing at all", calm.rejoins == 0 && calm.rebuilds == 0 && calm.logs.isEmpty)

// ---- 6. held or closed cards stay down ----
for (name, setup) in [("closed", { (k: inout Card) in k.open = false }), ("closing", { (k: inout Card) in k.closing = true }),
                      ("held (Sentry or Sleep mode)", { (k: inout Card) in k.held = true }), ("locked", { (k: inout Card) in k.locked = true }),
                      ("ordered out", { (k: inout Card) in k.win.visible = false })] as [(String, (inout Card) -> Void)] {
  var k = Card(); k.win.onActive = false; setup(&k)
  for i in 0..<50 { k.follow("desktop change", now: Double(i) * 5 + 100, presence: i % 2 == 0 ? "dock" : "overFullScreen") }
  ok("\(name): never put back, never a new window, no recheck, no line", k.rejoins == 0 && k.rebuilds == 0 && k.lastRecheck == nil && k.logs.isEmpty)
}
ok("input: closed is not watched", DayCardSpaceCore.input(open: false, windowVisible: true, closing: false, onActiveSpace: false, held: false, locked: false, now: 0).visible == false)
ok("input: never dragged", DayCardSpaceCore.input(open: true, windowVisible: true, closing: false, onActiveSpace: false, held: false, locked: false, now: 0).dragging == false)
ok("input: Sentry, Sleep mode and lock pause it", DayCardSpaceCore.input(open: true, windowVisible: true, closing: false, onActiveSpace: false, held: true, locked: false, now: 0).paused
   && DayCardSpaceCore.input(open: true, windowVisible: true, closing: false, onActiveSpace: false, held: false, locked: true, now: 0).paused)
ok("held: the gate is still Sentry or the Sleep mode screen", DayCore.held(sentry: true, sleepScreen: false) && DayCore.held(sentry: false, sleepScreen: true) && !DayCore.held(sentry: false, sleepScreen: false))

// ---- 7. answers unchanged ----
let key = "2026-12-15T18:00:00.000Z"
let e = DayCard.from(["kind": "end", "key": key, "title": "End day now?", "confirmsClose": true])!
let rem = DayCard.from(["kind": "rem", "key": key, "title": "x", "end": 1_795_000_000_000.0])!
ok("answer: Yes is dayEnd yes", DayCore.answer(e, "yes")! == ("dayEnd", "yes|\(key)"))
ok("answer: 15 more mins is snooze", DayCore.answer(e, "snooze")! == ("dayEnd", "snooze|\(key)"))
ok("answer: Esc on End day is snooze, never Yes", DayCore.answer(e, "esc")! == ("dayEnd", "snooze|\(key)"))
ok("answer: Acknowledged and Esc on the time left card", DayCore.answer(rem, "ack")! == ("dayRem", key) && DayCore.answer(rem, "esc")! == ("dayRem", key))
ok("answer: nothing else", DayCore.answer(e, "ack") == nil && DayCore.answer(rem, "yes") == nil && DayCore.answer(rem, "snooze") == nil)
ok("answer: Yes waits for confirmation", e.confirmsClose && !e.closing)
let busy = DayCard.from(["kind": "end", "key": key, "title": "End day now?", "confirmsClose": true, "closing": true, "note": "Ending your day…"])!
ok("answer: the page's closing card is the same card", busy.same(e) && busy.closing)
ok("lines: other lines unchanged", DayCardSpaceCore.lines(["Master orb: x", "Master island: y"]) == ["Master orb: x", "Master day card: y"])

print("dayspace: \(pass) passed, \(fail) failed")
exit(fail == 0 ? 0 : 1)
