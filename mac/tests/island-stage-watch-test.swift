import Foundation
// Run: bash tests/island-stage-watch-test.sh. The island stage's own watch (Sources/IslandStageWatchCore.swift, Master 1.91).
// A fixture plays the Sleep click of 17 Dec 2026 (16:02:00Z: "island check-in lull card out" and "lullaby chooser out", no
// refusal, then nothing on screen but the grab line until a restart at 16:02:54Z) on a pretend stage, first with no watch (the
// stuck state, reproduced) and then with the watch. Pure values only: no window opens, no sound plays, Master is never started.
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
typealias W = StageWatchCore

// ---------- the fixture: the stage, the real island and the Sleep chooser, as IslandCheckIn and LullIsland keep them ----------
/// How macOS treats the stage's window this time.
enum Mac {
  case fine            // ordered in, on the desktop in front
  case droppedWindow   // macOS stopped keeping THIS window on every desktop: putting it back never helps, a new window does
  case droppedForGood  // not even a new window shows (the worst case: give up)
  case screenGone      // the screen it opened on went away while it opened
}
struct World {
  var mac: Mac
  var watching: Bool
  var paused = false
  var privateMode = false
  // the stage (IslandCheckIn)
  var stageOpen = false
  var closing = false
  var ordered = false
  var onSpace = false
  var onScreen = true
  var windows = 0
  var rejoins = 0
  // the real island and the chooser (IslandModel.buzzOut, LullIsland.isOpen)
  var buzzOut = false
  var chooserOpen = false
  var choosersOpened = 0
  var pageHeard: [String] = []
  var logs: [String] = []
  // the watch and its one pending look
  var watch = W()
  var token = 0
  var reads = 0
  var t = 0.0
  var nextLook: Double?

  init(_ mac: Mac, watching: Bool = true) { self.mac = mac; self.watching = watching }

  mutating func orderIn() {
    ordered = true
    switch mac {
    case .fine: onSpace = true
    case .droppedWindow: onSpace = windows > 1   // only a new window is kept on every desktop again
    case .droppedForGood: onSpace = false
    case .screenGone: onSpace = true; onScreen = false
    }
  }
  /// A Sleep press: LullIsland.fromPage, then IslandCheckIn.open (with the rules each keeps).
  mutating func pressSleep() {
    if chooserOpen {
      // before Master 1.91: "a second press while it is out changes nothing"; now the stage is looked at again
      if watching && stageOpen { look("Sleep pressed again") }
      if chooserOpen { return }
    }
    guard !stageOpen else { return }
    stageOpen = true; closing = false
    if windows == 0 { windows = 1 }
    orderIn()
    logs.append("Master island check-in: lull card out")
    chooserOpen = true; choosersOpened += 1
    logs.append("Master lullaby: chooser out")
    buzzOut = true   // the next turn: the real island fades out under the stage (it was on screen, not calm)
    token += 1
    if watching { watch.opened(now: t, token: token); nextLook = t + W.settle + 0.05 }
  }
  var seen: Bool { stageOpen && ordered && onSpace && onScreen }
  /// What the person sees at the island's place.
  var islandShapeShows: Bool { !buzzOut || seen }
  mutating func look(_ why: String, token tk: Int? = nil) {
    // as IslandCheckIn.look: the gates first, and no window or screen field is read while gated
    let snap = (stageOpen, closing, ordered, onSpace, onScreen, privateMode, t, tk ?? token)
    var r = reads
    guard let i = W.read(gated: paused, {
      r += 1
      return W.Input(token: snap.7, open: snap.0, closing: snap.1, ordered: snap.2, onActiveSpace: snap.3, onScreen: snap.4, now: snap.6, noShow: snap.5)
    }) else { reads = r; nextLook = nil; return }
    reads = r
    let d = watch.step(i, why: why)
    logs += d.logs
    switch d.action {
    case .none, .wait: break
    case .rejoin: rejoins += 1; ordered = false; orderIn()
    case .rebuild: windows += 1; ordered = false; orderIn()
    case .giveUp:
      // IslandCheckIn.lostStage: hideNow (the stage goes, buzzOut cleared), then the chooser's lost hook (LullIsland.stageLost)
      stageOpen = false; ordered = false; buzzOut = false
      if chooserOpen { chooserOpen = false; pageHeard.append("cancel") }
    }
    nextLook = d.recheckIn.map { t + $0 }
  }
  /// Time goes by; the watch's looks come when they are due.
  mutating func run(until end: Double) {
    while let at = nextLook, at <= end { t = at; nextLook = nil; look("check") }
    t = end
  }
}

// ---------- 1. the stuck state, reproduced (no watch: Master 1.90 and 1.91 before this fix) ----------
do {
  var w = World(.droppedWindow, watching: false)
  w.pressSleep()
  ok("repro: both lines are written, no refusal (as in the 16:02:00Z log)", w.logs == ["Master island check-in: lull card out", "Master lullaby: chooser out"])
  w.run(until: 54)
  ok("repro: 54 s later the stage is still not on the desktop in front", !w.seen)
  ok("repro: the real island is faded out (buzzOut) behind a stage nobody sees: only the grab line is left", w.buzzOut && !w.islandShapeShows)
  ok("repro: the chooser still counts as out", w.chooserOpen)
  w.pressSleep()
  ok("repro: a second Sleep press changes nothing (no new chooser, still stuck)", w.choosersOpened == 1 && !w.islandShapeShows)
  ok("repro: nothing was written to say so", w.logs.count == 2)
}

// ---------- 2. the same Sleep click with the watch: a new window mends it ----------
do {
  var w = World(.droppedWindow)
  w.pressSleep()
  w.run(until: 0.6)
  ok("watch: macOS gets its moment first (nothing done inside settle)", w.rejoins == 0 && w.windows == 1)
  w.run(until: 0.7)
  ok("watch: missing after its moment, put back once", w.rejoins == 1 && w.logs.last == "Master island check-in: stage not on screen (check)")
  w.run(until: 1.4)
  ok("watch: still missing (macOS dropped that window), made a new window", w.windows == 2)
  w.run(until: 2.1)
  ok("watch: on a new window the chooser is on screen", w.seen && w.chooserOpen && w.islandShapeShows)
  ok("watch: one line when back, with the count", w.logs.last == "Master island check-in: stage back on this desktop after 2 checks in 1 s, on a new window")
  ok("watch: nothing more is looked at while it is seen", w.nextLook == nil)
  ok("watch: lines in all: out, chooser, missing, new window, back", w.logs.count == 5)
}

// ---------- 3. even a new window does not show: given up, island back, chooser forgotten, a fresh press works ----------
do {
  var w = World(.droppedForGood)
  w.pressSleep()
  w.run(until: 5)
  ok("give up: one put back and one new window, then it stops", w.rejoins == 1 && w.windows == 2 && w.nextLook == nil)
  ok("give up: within about two seconds of the click", w.watch.gaveUp && w.logs.contains("Master island check-in: stage given up after 3 checks, the island is back"))
  ok("give up: the island shape shows again (buzzOut cleared)", !w.buzzOut && w.islandShapeShows)
  ok("give up: the stage and the chooser's open state go together", !w.stageOpen && !w.chooserOpen)
  ok("give up: the page hears cancel (as for 1Password or Signal)", w.pageHeard == ["cancel"])
  w.mac = .fine
  w.pressSleep()
  ok("give up: a fresh explicit Sleep press opens a new chooser", w.choosersOpened == 2 && w.chooserOpen && w.seen)
  ok("give up: and the watch starts fresh for it", !w.watch.gaveUp && w.watch.rejoins == 0 && w.watch.rebuilds == 0)
}
do {
  var w = World(.droppedForGood)
  w.pressSleep()
  w.t = 3; w.pressSleep()
  ok("second press: looks at once, and past its moment it puts back", w.rejoins == 1 && w.choosersOpened == 1)
  w.t = 3.2; w.pressSleep()
  ok("second press inside the moment: waits, does nothing twice", w.rejoins == 1 && w.windows == 1)
  w.t = 4; w.pressSleep()
  ok("third press: a new window", w.windows == 2 && w.choosersOpened == 1)
  w.t = 5; w.pressSleep()
  ok("fourth press: given up AND a fresh chooser opens on the same press", w.watch.rejoins == 0 && w.choosersOpened == 2 && w.chooserOpen && w.pageHeard == ["cancel"])
}

// ---------- 4. its screen went away while it opened: no put back can help ----------
do {
  var w = World(.screenGone)
  w.pressSleep()
  w.run(until: 0.7)
  ok("screen gone: given up at its first look, never put back, never a new window", w.rejoins == 0 && w.windows == 1 && !w.stageOpen && !w.chooserOpen)
  ok("screen gone: says so", w.logs.contains("Master island check-in: stage not on screen (check, its screen is gone)"))
  ok("screen gone: island back", w.islandShapeShows && !w.buzzOut)
}

// ---------- 5. the everyday case: on screen, nothing done, nothing written ----------
do {
  var w = World(.fine)
  w.pressSleep()
  w.run(until: 30)
  ok("fine: one look after its moment, then nothing", w.nextLook == nil && w.rejoins == 0 && w.windows == 1)
  ok("fine: no line from the watch", w.logs.count == 2)
  ok("fine: the chooser is out and the real island hidden under it, as designed", w.seen && w.buzzOut && w.chooserOpen)
}

// ---------- 6. a desktop change later in the card's life ----------
do {
  var w = World(.fine)
  w.pressSleep()
  w.run(until: 5)
  w.mac = .droppedWindow; w.windows = 1; w.onSpace = false   // macOS drops it on the switch
  w.look("desktop change")
  ok("desktop change: missing, put back at once (its moment is long over)", w.rejoins == 1 && w.logs.last == "Master island check-in: stage not on screen (desktop change)")
  w.run(until: 7)
  ok("desktop change: then a new window, and back", w.windows == 2 && w.seen && w.chooserOpen)
}

// ---------- 7. the gates: never over 1Password or Signal, the lock screen, Sleep or Sentry; private mode never brings it back ----------
do {
  var w = World(.droppedForGood)
  w.paused = true
  w.pressSleep()
  w.run(until: 10)
  ok("paused: nothing looked at, never put back, never a new window, nothing written", w.rejoins == 0 && w.windows == 1 && w.logs.count == 2 && w.nextLook == nil)
  ok("paused: the owner's own gate decides (the chooser is not touched here)", w.chooserOpen && w.stageOpen)
  ok("paused: not one window or screen field was read", w.reads == 0)
  w.pressSleep()
  ok("paused: a second press reads nothing either", w.reads == 0 && w.choosersOpened == 1)
}
do {
  var called = 0
  let gated = W.read(gated: true) { called += 1; return W.Input(token: 1, open: true, closing: false, ordered: false, onActiveSpace: false, onScreen: false, now: 0) }
  ok("early gate: gated, the fields are never read and there is nothing to look at", gated == nil && called == 0)
  let open = W.read(gated: false) { called += 1; return W.Input(token: 1, open: true, closing: false, ordered: true, onActiveSpace: true, onScreen: true, now: 0) }
  ok("early gate: not gated, read exactly once", open != nil && called == 1)
}
do {
  var w = World(.droppedForGood)
  w.privateMode = true
  w.pressSleep()
  w.run(until: 3)
  ok("private mode: never put back, never a new window", w.rejoins == 0 && w.windows == 1)
  ok("private mode: only given up, which takes away and shows nothing new", !w.stageOpen && !w.chooserOpen && !w.buzzOut)
}
do {
  var c = W()
  c.opened(now: 0, token: 1)
  ok("closing: nothing (the close finishes on its own timers)",
     c.step(W.Input(token: 1, open: true, closing: true, ordered: false, onActiveSpace: false, onScreen: true, now: 5), why: "check") == W.Decision(action: .none, recheckIn: nil))
  ok("closed: nothing", c.step(W.Input(token: 1, open: false, closing: false, ordered: false, onActiveSpace: false, onScreen: true, now: 5), why: "check").action == .none)
  ok("neither started a missing spell", c.missingSince == nil && c.checks == 0)
}

// ---------- 8. token: a late look never touches a newer chooser ----------
do {
  var c = W()
  c.opened(now: 0, token: 7)
  let stale = c.step(W.Input(token: 6, open: true, closing: false, ordered: true, onActiveSpace: false, onScreen: true, now: 5), why: "check")
  ok("token: a look started for an older chooser does nothing and writes nothing", stale == W.Decision(action: .none, recheckIn: nil))
  ok("token: and spends none of the newer chooser's put back or new window", c.rejoins == 0 && c.rebuilds == 0 && c.missingSince == nil)
  let mine = c.step(W.Input(token: 7, open: true, closing: false, ordered: true, onActiveSpace: false, onScreen: true, now: 5), why: "check")
  ok("token: its own look still works", mine.action == .rejoin)
}
do {
  var w = World(.droppedForGood)
  w.pressSleep()   // chooser 1
  w.run(until: 1.0)  // put back once
  let old = w.token
  w.run(until: 5)  // chooser 1 given up
  w.mac = .fine
  w.pressSleep()   // chooser 2, on screen
  w.t = 5.5
  w.look("check", token: old)
  ok("token: chooser 1's late look leaves chooser 2 alone", w.chooserOpen && w.stageOpen && w.choosersOpened == 2 && w.pageHeard == ["cancel"] && w.watch.rejoins == 0)
}

// ---------- 9. bounded ----------
do {
  var c = W()
  c.opened(now: 0, token: 1)
  var acts: [W.Action] = []
  var t = 0.0
  for _ in 0..<200 {
    t += 0.7
    let d = c.step(W.Input(token: 1, open: true, closing: false, ordered: true, onActiveSpace: false, onScreen: true, now: t), why: "check")
    if d.action != .none && d.action != .wait { acts.append(d.action) }
  }
  ok("bounded: one put back, one new window, one give up, then nothing ever again", acts == [.rejoin, .rebuild, .giveUp])
}

print("\(n - bad) passed, \(bad) failed")
exit(bad == 0 ? 0 : 1)
