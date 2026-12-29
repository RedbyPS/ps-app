import Foundation
// Run: bash tests/screenrec-endcheck-test.sh. The meeting end check (Sources/ScreenRecEndCheckCore.swift, Master 1.90). Pure values, the
// real SRController with a fake capture (nothing records), the real island queue core. No window, no sound, no clock of its own.
setvbuf(stdout, nil, _IOLBF, 0)
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
let MIN = 60_000.0
let T0 = 1_765_800_000_000.0                       // a fixed wall clock, ms
func ev(_ id: String, _ s: Double, _ e: Double) -> SRPlanEvent { SRPlanEvent(id: id, startMs: T0 + s * MIN, endMs: T0 + e * MIN) }
func t(_ m: Double) -> Double { T0 + m * MIN }

// ---------- 1. occurrence identity ----------
ok("meeting key: id and start", SROccurrence.fromMeetingKey("abc_20261215T100000Z|1797328800000") == SROccurrence(id: "abc_20261215T100000Z", startMs: 1797328800000))
ok("meeting key: an id with a bar in it keeps it", SROccurrence.fromMeetingKey("a|b|1765792800000")?.id == "a|b")
ok("meeting key: no start, no occurrence", SROccurrence.fromMeetingKey("abc") == nil && SROccurrence.fromMeetingKey("|123") == nil)
let zMs = 1797328800000.0          // 2026-12-15T10:00:00Z
ok("ask key: Z time", SROccurrence.fromAskKey("cal:evt12026-12-15T10:00:00Z") == SROccurrence(id: "evt1", startMs: zMs))
ok("ask key: Z time with milliseconds", SROccurrence.fromAskKey("cal:evt12026-12-15T10:00:00.000Z") == SROccurrence(id: "evt1", startMs: zMs))
ok("ask key: offset time", SROccurrence.fromAskKey("cal:evt12026-12-15T14:00:00+04:00") == SROccurrence(id: "evt1", startMs: zMs))
ok("ask key: offset time with milliseconds", SROccurrence.fromAskKey("cal:evt12026-12-15T14:00:00.000+04:00") == SROccurrence(id: "evt1", startMs: zMs))
ok("ask key: an id ending in digits stays whole", SROccurrence.fromAskKey("cal:room20262026-12-15T10:00:00Z")?.id == "room2026")
ok("ask key: a meeting app without a calendar is never linked", SROccurrence.fromAskKey("app:Zoom") == nil)
ok("ask key: no id, no occurrence", SROccurrence.fromAskKey("cal:2026-12-15T10:00:00Z") == nil)
let long = String(repeating: "x", count: 180)
ok("long ids: kept to 120 characters on both sides", SROccurrence.fromMeetingKey(long + "|1")?.id.count == 120
   && SREndMatch.find(SROccurrence(id: SROccurrence.clean(long), startMs: T0), in: [SRPlanEvent(id: long, startMs: T0, endMs: T0 + 1)]) != nil)
ok("both keys agree for the same meeting", SROccurrence.fromAskKey("cal:evt12026-12-15T10:00:00Z") == SROccurrence.fromMeetingKey(SRMeetingKey.make(id: "evt1", startMs: zMs)))

// ---------- 2. matching in the plan ----------
let O = SROccurrence(id: "m1", startMs: t(0))
ok("match: same id and start", SREndMatch.find(O, in: [ev("m2", 0, 30), ev("m1", 0, 45)])?.endMs == t(45))
ok("match: two meetings with the same title stay apart (only ids count)", SREndMatch.find(O, in: [ev("m2", 0, 30)]) == nil)
ok("match: a recurring id picks its own occurrence", SREndMatch.find(O, in: [ev("m1", -1440, -1395), ev("m1", 0, 50), ev("m1", 1440, 1490)])?.endMs == t(50))
ok("match: one event with the id at a new start is the same meeting moved", SREndMatch.find(O, in: [ev("m1", 15, 75)])?.endMs == t(75))
ok("match: several with the id and none at the start is unknown", SREndMatch.find(O, in: [ev("m1", 15, 75), ev("m1", 1455, 1515)]) == nil)

// ---------- 3. when it is due ----------
func core(_ startedMin: Double, plan: [SRPlanEvent], at recv: Double, token: String = "A.m4a") -> SREndCheckCore {
  var c = SREndCheckCore(); c.takeChanged(SREndTake(token: token, startedMs: t(startedMin), occ: O)); c.plan(plan, receivedMs: t(recv)); return c
}
var c = core(1, plan: [ev("m1", 0, 45)], at: 44)
ok("due at the meeting's end", c.dueMs == t(45))
ok("before the end it waits for the end", c.evaluate(nowMs: t(44.5), live: true, blocked: false) == .wait(untilMs: t(45)))
ok("at the end it is delivered", c.evaluate(nowMs: t(45), live: true, blocked: false) == .deliver(key: "A.m4a|m1|\(Int64(t(0)))"))
ok("delivered once: no second card while it is up", c.evaluate(nowMs: t(45.2), live: true, blocked: false) == .none)
c = core(44, plan: [ev("m1", 0, 45)], at: 44)
ok("a take begun a minute before the end is asked two minutes in", c.dueMs == t(46))
c = core(46, plan: [ev("m1", 0, 45)], at: 44)
ok("a take begun after the end is never asked", c.dueMs == nil && c.evaluate(nowMs: t(50), live: true, blocked: false) == .none)
c = core(1, plan: [ev("m1", 0, 45)], at: 10); c.plan([ev("m1", 0, 60)], receivedMs: t(44))
ok("a later end moves it later", c.dueMs == t(60) && c.evaluate(nowMs: t(45), live: true, blocked: false) == .wait(untilMs: t(60)))
c = core(1, plan: [ev("m1", 0, 45)], at: 10); c.plan([ev("m1", 0, 30)], receivedMs: t(29))
ok("an earlier end moves it earlier", c.evaluate(nowMs: t(30), live: true, blocked: false) != .none && c.dueMs == t(30))
c = core(1, plan: [ev("m1", 0, 45)], at: 10); c.plan([ev("m1", 20, 70)], receivedMs: t(19))
ok("a rescheduled meeting (new start, same id) follows its new end", c.dueMs == t(70))
c = core(1, plan: [ev("m1", 0, 45)], at: 10); c.plan([ev("m2", 0, 30)], receivedMs: t(20))
ok("removed from the calendar before its end: never asked", c.removed && c.evaluate(nowMs: t(46), live: true, blocked: false) == .none)
c.plan([ev("m1", 0, 45)], receivedMs: t(44))
ok("put back before its end: asked again as normal", !c.removed && c.evaluate(nowMs: t(45), live: true, blocked: false) != .none)
c = core(1, plan: [ev("m1", 0, 45)], at: 44); c.plan([], receivedMs: t(46))
ok("after the end the plan drops it by design: not a removal", !c.removed && c.dueMs == t(45))
c = core(1, plan: [ev("m1", 0, 45)], at: 20)
ok("stale plan (last confirmed 25 minutes before the end): never on a guess", c.evaluate(nowMs: t(45), live: true, blocked: false) == .none)
c = core(1, plan: [ev("m1", 0, 45)], at: 44)
ok("a Mac asleep long past the end: not asked when it wakes", c.evaluate(nowMs: t(70), live: true, blocked: false) == .none)
ok("woken within 20 minutes: asked", c.evaluate(nowMs: t(60), live: true, blocked: false) != .none)
c = core(1, plan: [ev("m1", 0, 45)], at: 44)
ok("blocked (private mode, a protected app, the gate): it waits and looks again", c.evaluate(nowMs: t(45), live: true, blocked: true) == .wait(untilMs: t(45) + 15_000))
ok("not live (stopped already): nothing", c.evaluate(nowMs: t(45), live: false, blocked: false) == .none)
// the clock went back an hour after a plan: wait for a new plan, never ask on a time from the future
c = core(1, plan: [ev("m1", 0, 45)], at: 44)
ok("clock moved back: no ask until a new plan", c.evaluate(nowMs: t(-20), live: true, blocked: false) == .none && c.endMs == nil)
c.plan([ev("m1", 0, 45)], receivedMs: t(44))
ok("and the next plan puts it right", c.evaluate(nowMs: t(45), live: true, blocked: false) != .none)
// cross midnight: a meeting from 23:30 to 00:30 local is just two times
let night = 1_797_377_400_000.0      // 2026-12-15T23:30:00Z
var x = SREndCheckCore(); let ON = SROccurrence(id: "late", startMs: night)
x.takeChanged(SREndTake(token: "N.m4a", startedMs: night + 60_000, occ: ON))
x.plan([SRPlanEvent(id: "late", startMs: night, endMs: night + 60 * MIN)], receivedMs: night + 59 * MIN)
ok("cross midnight: due at 00:30 the next day", x.dueMs == night + 60 * MIN && x.evaluate(nowMs: night + 60 * MIN, live: true, blocked: false) != .none)

// ---------- 4. asked once, and the one retry ----------
c = core(1, plan: [ev("m1", 0, 45)], at: 44)
guard case .deliver(let k1) = c.evaluate(nowMs: t(45), live: true, blocked: false) else { fatalError("no delivery") }
c.didShow(k1); c.closed(k1, .gone)
ok("No, the x, Esc, a timeout or going away: never asked again for this take", c.evaluate(nowMs: t(46), live: true, blocked: false) == .none)
c = core(1, plan: [ev("m1", 0, 45)], at: 44)
_ = c.evaluate(nowMs: t(45), live: true, blocked: false); c.closed(k1, .dropped)
ok("dropped by the queue before it was seen: offered once more", c.evaluate(nowMs: t(46), live: true, blocked: false) == .deliver(key: k1))
c.closed(k1, .dropped)
ok("dropped a second time: not again (one retry)", c.evaluate(nowMs: t(47), live: true, blocked: false) == .none)
c = core(1, plan: [ev("m1", 0, 45)], at: 44)
_ = c.evaluate(nowMs: t(45), live: true, blocked: false); c.closed(k1, .privateMode)
ok("the retry only within 5 minutes of the end", c.evaluate(nowMs: t(51), live: true, blocked: false) == .none)
c = core(1, plan: [ev("m1", 0, 45)], at: 44)
_ = c.evaluate(nowMs: t(45), live: true, blocked: false); c.didShow(k1); c.closed(k1, .privateMode)
ok("taken down by private mode after it was seen: not again", c.evaluate(nowMs: t(46), live: true, blocked: false) == .none)
c = core(1, plan: [ev("m1", 0, 45)], at: 44)
_ = c.evaluate(nowMs: t(45), live: true, blocked: false)
ok("the take ended while the card is up: the card is taken down", c.stale(current: nil, live: false) == k1)
ok("the same take still live: the card stays", c.stale(current: c.take, live: true) == nil)
c.takeChanged(SREndTake(token: "B.m4a", startedMs: t(46), occ: O))
ok("a new take starts from nothing", c.inFlight == nil && c.endMs == nil)

// ---------- 5. Yes and No with the real recorder ----------
final class CountCapture: SRCaptureAPI {
  var started = 0, stopped = 0, paused = 0, resumed = 0
  func start(_ plan: SRPlan, done: @escaping (Error?) -> Void) { started += 1; done(nil) }
  func pause() { paused += 1 }
  func resume() { resumed += 1 }
  func switchMic(_ uid: String?) {}
  func stop(done: @escaping () -> Void) { stopped += 1; done() }
}
final class OkPerms: SRPermissionsAPI {
  func screen() -> SRPerm { .granted }
  func mic() -> SRPerm { .granted }
  func requestScreen() {}
  func requestMic(_ done: @escaping (Bool) -> Void) { done(true) }
}
func recorder() -> (SRController, CountCapture) {
  var s = SRSettings(); s.enabled = true; s.mode = .audioOnly
  let cap = CountCapture()
  let ctl = SRController(settings: s, featureOn: { true }, perms: OkPerms(), capture: cap)
  return (ctl, cap)
}
var marks: [String] = []
let mark: (String) -> Void = { marks.append($0) }
/// Yes as the end check makes it: the core's decision first (its access ends there), then the stop.
func yesNow(_ e: inout SREndCheckCore, key: String, controller: SRController, occ: SROccurrence?, markDeliberate: (String) -> Void) -> Bool {
  guard let tk = SREndAct.decideYes(&e, key: key, current: SREndAct.currentTake(controller.snapshot, occ: occ)) else { return false }
  return SREndAct.stop(tk, controller: controller, markDeliberate: markDeliberate)
}
var (ctl, cap) = recorder()
ctl.start(meeting: "Design review")
ok("test take is recording with a file name", ctl.snapshot.state == .recording && ctl.snapshot.fileName != nil)
var take = SREndAct.currentTake(ctl.snapshot, occ: O)!
var e = SREndCheckCore(); e.takeChanged(take); e.plan([SRPlanEvent(id: "m1", startMs: O.startMs, endMs: take.startedMs + 45 * MIN)], receivedMs: take.startedMs + 44 * MIN)
guard case .deliver(let ky) = e.evaluate(nowMs: take.startedMs + 45 * MIN, live: true, blocked: false) else { fatalError("no delivery") }
ok("Yes: the normal stop, once", yesNow(&e, key: ky, controller: ctl, occ: O, markDeliberate: mark) && cap.stopped == 1 && marks == [take.token])
ok("Yes again: nothing more", !yesNow(&e, key: ky, controller: ctl, occ: O, markDeliberate: mark) && cap.stopped == 1)
// a stale Yes: the card was for take A, take B is running now
(ctl, cap) = recorder(); marks = []
ctl.start(meeting: "A")
let tA = SREndAct.currentTake(ctl.snapshot, occ: O)!
e = SREndCheckCore(); e.takeChanged(tA); e.plan([SRPlanEvent(id: "m1", startMs: O.startMs, endMs: tA.startedMs + 45 * MIN)], receivedMs: tA.startedMs + 44 * MIN)
guard case .deliver(let kA) = e.evaluate(nowMs: tA.startedMs + 45 * MIN, live: true, blocked: false) else { fatalError("no delivery") }
ctl.stop()                                       // A stopped another way
Thread.sleep(forTimeInterval: 1.1)               // the next file name has a later second
ctl.start(meeting: "B")
let tB = SREndAct.currentTake(ctl.snapshot, occ: O)!
ok("a second take has its own token", tB.token != tA.token || tB.startedMs != tA.startedMs)
e.takeChanged(tB)
ok("stale Yes from take A never stops take B", !yesNow(&e, key: kA, controller: ctl, occ: O, markDeliberate: mark) && cap.stopped == 1 && ctl.snapshot.state == .recording && marks.isEmpty)
ok("stale Yes for an unlinked take B does nothing either", !yesNow(&e, key: kA, controller: ctl, occ: nil, markDeliberate: mark) && ctl.snapshot.state == .recording)
// paused: Yes stops it; No leaves it paused
(ctl, cap) = recorder(); marks = []
ctl.start(meeting: "P"); ctl.pause()
let tP = SREndAct.currentTake(ctl.snapshot, occ: O)!
e = SREndCheckCore(); e.takeChanged(tP); e.plan([SRPlanEvent(id: "m1", startMs: O.startMs, endMs: tP.startedMs + 45 * MIN)], receivedMs: tP.startedMs + 44 * MIN)
guard case .deliver(let kP) = e.evaluate(nowMs: tP.startedMs + 45 * MIN, live: true, blocked: false) else { fatalError("no delivery") }
e.didShow(kP); e.closed(kP, .gone)
ok("No (or no answer) on a paused take: still paused, nothing called", ctl.snapshot.state == .paused && cap.stopped == 0 && cap.resumed == 0)
ok("a late Yes on that closed card does nothing", !yesNow(&e, key: kP, controller: ctl, occ: O, markDeliberate: mark) && ctl.snapshot.state == .paused && cap.stopped == 0)
(ctl, cap) = recorder(); ctl.start(meeting: "P2"); ctl.pause()
let tP2 = SREndAct.currentTake(ctl.snapshot, occ: O)!
e = SREndCheckCore(); e.takeChanged(tP2); e.plan([SRPlanEvent(id: "m1", startMs: O.startMs, endMs: tP2.startedMs + 45 * MIN)], receivedMs: tP2.startedMs + 44 * MIN)
guard case .deliver(let kP2) = e.evaluate(nowMs: tP2.startedMs + 45 * MIN, live: true, blocked: false) else { fatalError("no delivery") }
ok("Yes on a paused take stops and saves it", yesNow(&e, key: kP2, controller: ctl, occ: O, markDeliberate: mark) && cap.stopped == 1 && ctl.snapshot.state == .idle)
// early manual stop: the take ended before its meeting did
(ctl, cap) = recorder(); ctl.start(meeting: "E")
let tE = SREndAct.currentTake(ctl.snapshot, occ: O)!
e = SREndCheckCore(); e.takeChanged(tE); e.plan([SRPlanEvent(id: "m1", startMs: O.startMs, endMs: tE.startedMs + 45 * MIN)], receivedMs: tE.startedMs + 10 * MIN)
ctl.stop()
e.takeChanged(SREndAct.currentTake(ctl.snapshot, occ: O))
ok("stopped early by hand: nothing is asked at the end", e.take == nil && e.evaluate(nowMs: tE.startedMs + 45 * MIN, live: false, blocked: false) == .none)
ok("an unlinked take (no occurrence) has no end check at all", SREndAct.currentTake(ctl.snapshot, occ: nil) == nil)

// ---------- 6. the card and its place in the island queue ----------
let card = SREndWords.card(meeting: "Design review", tok: "k3f9q2")
ok("card words: the draft title, the existing Yes and No", card.title == "Want to finish the recording?" && card.actions.map { $0.label } == ["Yes", "No"])
ok("card: stays until answered, or two minutes (the glue takes it down then)", card.sticky && SREndWords.life == 120)
// the timeout as the glue does it: taken down, closed as gone, the take keeps recording, never asked again
do {
  let (c, cap) = recorder(); c.start(meeting: "T")
  let tk = SREndAct.currentTake(c.snapshot, occ: O)!
  var e = SREndCheckCore(); e.takeChanged(tk); e.plan([SRPlanEvent(id: "m1", startMs: O.startMs, endMs: tk.startedMs + 45 * MIN)], receivedMs: tk.startedMs + 44 * MIN)
  guard case .deliver(let k) = e.evaluate(nowMs: tk.startedMs + 45 * MIN, live: true, blocked: false) else { fatalError("no delivery") }
  e.didShow(k); e.closed(k, .gone)
  ok("timeout: the take keeps recording and is not asked again", c.snapshot.state == .recording && cap.stopped == 0 && e.evaluate(nowMs: tk.startedMs + 48 * MIN, live: true, blocked: false) == .none)
}
let ids = [SRCards.askId, SRCards.perfId, SRCards.savedId, SRCards.uploadedId, SRCards.diskId, SRCards.menuId, SRCards.stoppedId, SRCards.failId]
ok("card id is its own (not a recorder card, not a meeting card)", !ids.contains(SREndWords.cardId) && !SRMeetingCards.owns(SREndWords.cardId) && SREndWords.cardId.count <= 20)
ok("card: no meeting name, no second line", SREndWords.card(meeting: "  ", tok: "k3f9q2").sub == nil)
ok("new words have no dashes", !SREndWords.all.joined().contains { $0 == "\u{2013}" || $0 == "\u{2014}" })
// The recorder's cards join the island queue as kind "screenrec" at normal priority (ScreenRecIsland.swift SRRealQueue). As they are in
// rel/v190-nebula-mac 50fb96f (the .sh checks these against the source where the files exist): the one time Orb choice card is kind
// "orbChoice" at normal (OrbChoice.swift), a Claude completion card is a Toast card of tone "done", low (IslandColumn.priority), and the
// P1 and meeting reminder cards are "reminders" / "meeting-reminder", high.
let now = Date(timeIntervalSince1970: 1_765_800_000)
func queue(_ cards: [(String, String, IslandPriority)]) -> IslandQueueCore {
  var q = IslandQueueCore(); for (id, kind, p) in cards { _ = q.enqueue(id: id, kind: kind, priority: p, now: now) }; return q
}
func next(_ q: inout IslandQueueCore, after id: String, _ secs: Double) { q.finish(id, now: now.addingTimeInterval(secs)); _ = q.step(now: now.addingTimeInterval(secs + 5), activeIsVisible: true) }
var q = queue([("orbChoice:1.90", "orbChoice", .normal), (SREndWords.cardId, "screenrec", .normal)])
ok("Orb choice card on screen: the end card waits, never interrupts", q.isActive("orbChoice:1.90") && q.isWaiting(SREndWords.cardId))
next(&q, after: "orbChoice:1.90", 1); ok("then the end card", q.isActive(SREndWords.cardId))
q = queue([(SREndWords.cardId, "screenrec", .normal), ("orbChoice:1.90", "orbChoice", .normal)])
ok("end card on screen: the Orb choice card waits for it (same priority, first come first)", q.isActive(SREndWords.cardId) && q.isWaiting("orbChoice:1.90"))
q = queue([("done:chat", "done", .low), (SREndWords.cardId, "screenrec", .normal)])
ok("a Claude completion card on screen: the end card waits for it (nothing interrupts)", q.isActive("done:chat") && q.isWaiting(SREndWords.cardId))
q = queue([("notes", "notes", .normal), ("done:chat", "done", .low), (SREndWords.cardId, "screenrec", .normal)])
next(&q, after: "notes", 1)
ok("waiting together, the end card goes before a Claude completion card", q.isActive(SREndWords.cardId) && q.isWaiting("done:chat"))
q = queue([("p1:alarm", "reminders", .high), (SREndWords.cardId, "screenrec", .normal)])
ok("P1 alarm on screen: the end card waits", q.isActive("p1:alarm") && q.isWaiting(SREndWords.cardId))
q = queue([("notes", "notes", .normal), (SREndWords.cardId, "screenrec", .normal), ("orbChoice:1.90", "orbChoice", .normal), ("p1:alarm", "reminders", .high)])
next(&q, after: "notes", 1)
ok("a P1 alarm that came later still goes first", q.isActive("p1:alarm"))
next(&q, after: "p1:alarm", 10)
ok("then the end card, before the Orb choice that came after it", q.isActive(SREndWords.cardId) && q.isWaiting("orbChoice:1.90"))
q = queue([(SREndWords.cardId, "screenrec", .normal)])
let p = q.enqueue(id: "p1:alarm", kind: "reminders", priority: .high, now: now)
ok("end card on screen: a P1 alarm waits for it (no card interrupts another) and is next", q.isActive(SREndWords.cardId) && p == .wait(position: 1))
q = queue([(SREndWords.cardId, "screenrec", .normal), ("done:chat", "done", .low), ("meet", "meeting-reminder", .high)])
ok("a meeting reminder waiting goes before a Claude completion waiting", q.waiting.first?.id == "meet")

// ---------- 7. which takes are linked (the real brain) and the deliberate stop mark ----------
func brain() -> (SRIslandBrain, SRController, CountCapture) {
  let (c, cp) = recorder()
  let b = SRIslandBrain(controller: c)
  b.privateOn = { false }; b.reduceMotion = { true }
  return (b, c, cp)
}
var (b1, c1, _) = brain()
_ = b1.beginMeetingStart(name: "Design review", key: SRMeetingKey.make(id: "m1", startMs: O.startMs), choice: .audioOnly)
_ = b1.startAfterCountIn()
ok("Record Audio on a meeting links the take to that occurrence", b1.takeMeetingKey.flatMap(SROccurrence.fromMeetingKey) == O && c1.snapshot.state == .recording)
c1.stop()
ok("after the stop the take has no link", b1.takeMeetingKey == nil)
var (b2, c2, _) = brain()
let iso = "2026-12-15T10:00:00Z"
_ = b2.meetingTick(SRMeetingFacts(calendarName: "Design review", calendarKey: "m2" + iso), privateAskPending: false)
_ = b2.answer(cardId: SRCards.askId, action: "yes"); _ = b2.startAfterCountIn()
ok("Yes on the calendar record question links the take to that occurrence",
   b2.takeMeetingKey.flatMap(SROccurrence.fromAskKey) == SROccurrence(id: "m2", startMs: zMs) && c2.snapshot.state == .recording)
var (b3, c3, _) = brain()
_ = b3.meetingTick(SRMeetingFacts(appWindows: ["Zoom"], micInUse: true), privateAskPending: false)
_ = b3.answer(cardId: SRCards.askId, action: "yes"); _ = b3.startAfterCountIn()
ok("a meeting app call with no calendar meeting: recording, but no link (no end check)",
   c3.snapshot.state == .recording && b3.takeMeetingKey.flatMap { SROccurrence.fromMeetingKey($0) ?? SROccurrence.fromAskKey($0) } == nil)
var (b4, c4, _) = brain()
c4.start(meeting: nil)
ok("the page's Record button, the island menu or Test recording: no link", c4.snapshot.state == .recording && b4.takeMeetingKey == nil)
var (b5, c5, _) = brain()
_ = b5.beginMeetingStart(name: "X", key: SRMeetingKey.make(id: "m9", startMs: 1), choice: .audioOnly); b5.cancelCount()
c5.start(meeting: nil)
ok("a cancelled count in leaves no link for the next start", b5.takeMeetingKey == nil)
var closedIds: [String] = []
b5.onCardClosed = { id, _ in closedIds.append(id) }
b5.router.submit(SREndWords.card(meeting: "X", tok: "k3f9q2"), sound: nil); b5.router.retractAll()
ok("the end card taken down by private mode is reported to the end check", closedIds == [SREndWords.cardId])
SRStopIntent.mark("A.m4a")
ok("a marked stop counts once for its own file", SRStopIntent.take("A.m4a") && !SRStopIntent.take("A.m4a"))
SRStopIntent.mark("A.m4a")
ok("a mark for another file does not count", !SRStopIntent.take("B.m4a"))
SRStopIntent.mark("A.m4a")
ok("an old mark does not count", !SRStopIntent.take("A.m4a", now: Date().addingTimeInterval(700)))
ok("no mark, no deliberate stop (Test recording, writer failure, disk stop)", !SRStopIntent.take("A.m4a"))

// ---------- 8. Gate 2 round 2: the production path (SREndRun), the recorder's synchronous observer and the bridge ----------
// Wired as in the app: SRController.onChange (ScreenRec.swift) calls ScreenRecIsland.recorderChanged, which calls the brain's
// recorderChanged and ScreenRecEndCheck.recorderChanged, which calls SREndRun.recorderChanged and evaluate. The brain's emit is
// ScreenRecIsland.show, whose end card line asks mayShow first. The .sh checks each of those lines in the source.
var clock = 0.0
var qnow = Date(timeIntervalSince1970: 1_765_800_000)   // the island queue's clock (it breathes a moment between two cards)
final class Drawn { var cards: [SRCard] = [] }
/// Time moves on for the island queue: the next waiting card gets its turn.
func settle(_ b: SRIslandBrain) { qnow = qnow.addingTimeInterval(10); b.localQueue!.pump() }
func endRun() -> (SREndRun, SRIslandBrain, SRController, CountCapture, Drawn) {
  let (b, c, cp) = brain()
  let r = SREndRun(), d = Drawn()
  r.brain = { b }; r.blocked = { false }; r.markDeliberate = { marks.append($0) }
  b.now = { qnow }
  b.emit = { card, _ in
    if card.id == SREndWords.cardId, r.mayShow() == nil { b.router.answered(card.id); return }
    d.cards.append(card)
  }
  c.onChange = { _ in b.recorderChanged(); r.recorderChanged(); _ = r.evaluate(nowMs: clock) }
  return (r, b, c, cp, d)
}
/// A linked take (Record Audio on the meeting "m1") that reaches its end: its prompt is delivered and drawn.
func linkedTakeAsked(_ r: SREndRun, _ b: SRIslandBrain, _ d: Drawn, name: String = "Design review") -> (SREndTake, SRCard) {
  settle(b)
  _ = b.beginMeetingStart(name: name, key: SRMeetingKey.make(id: "m1", startMs: O.startMs), choice: .audioOnly)
  _ = b.startAfterCountIn()
  let tk = r.currentTake()!
  clock = tk.startedMs + 44 * MIN
  _ = r.evaluate(nowMs: clock)   // the glue's next look (a timer or the next plan) picks up the take's link, set just after the start
  r.plan([SRPlanEvent(id: "m1", startMs: O.startMs, endMs: tk.startedMs + 45 * MIN)], receivedMs: clock)
  clock = tk.startedMs + 45 * MIN
  _ = r.evaluate(nowMs: clock)
  settle(b)
  return (tk, d.cards.last { $0.id == SREndWords.cardId }!)
}
/// What the page posts for a button (Toast.swift answer(): {type:'action', id, action}); the button's id is what Toast.showCard kept (20).
func press(_ card: SRCard, _ i: Int) -> [String: Any] { ["type": "action", "id": card.id, "action": String(card.actions[i].id.prefix(20))] }
/// The bridge as Toast.swift has it (case "action": onAction?(String(id.prefix(40)), String(action.prefix(20)))), then main.swift's
/// "sr:" route to ScreenRecIsland.cardAction, whose end card line hands the action to the end check (ScreenRecEndCheck.action).
func bridge(_ r: SREndRun, _ msg: [String: Any]) {
  guard (msg["type"] as? String) == "action", let id = msg["id"] as? String, let action = msg["action"] as? String else { return }
  let i = String(id.prefix(40)), a = String(action.prefix(20))
  guard i.hasPrefix("sr:"), i == SREndWords.cardId else { return }
  r.cardAction(a)
}
do {
  marks = []
  let (r, b, c, cap, d) = endRun()
  let (tk, card) = linkedTakeAsked(r, b, d)
  let tok = r.core.inFlightTok ?? ""
  ok("the end card carries its prompt's own short id in both buttons, the words still Yes and No",
     tok.count == 6 && card.actions.map { $0.id } == ["yes." + tok, "no." + tok] && card.actions.map { $0.label } == ["Yes", "No"]
     && card.actions.allSatisfy { $0.id.count <= 20 } && card.id == SREndWords.cardId)
  bridge(r, press(card, 0))
  settle(b)
  ok("Yes through the bridge: the recorder's observer came back into the end check during the stop (no crash), stopped once, saved",
     cap.stopped == 1 && c.snapshot.state == .idle && marks == [tk.token] && d.cards.contains { $0.id == SRCards.savedId })
  ok("after that Yes: the card consumed, nothing pending, the take forgotten", !b.router.isOpen(SREndWords.cardId) && r.core.inFlight == nil && r.core.take == nil)
  bridge(r, press(card, 0))
  ok("the same Yes again: nothing more", cap.stopped == 1)
}
do {
  marks = []
  let (r, b, c, cap, d) = endRun()
  let (_, cardA) = linkedTakeAsked(r, b, d)
  let yesA = press(cardA, 0), noA = press(cardA, 1)   // A's answers, still on their way through the bridge
  c.stop()                                            // take A stopped another way: its card comes down
  ok("take A stopped another way: its card is taken down", cap.stopped == 1 && !b.router.isOpen(SREndWords.cardId) && r.core.inFlight == nil)
  b.router.answered(SRCards.savedId)                  // A's Saved card closed
  let (tB, cardB) = linkedTakeAsked(r, b, d, name: "Design review part two")   // its own file name, as the real recorder makes it
  ok("take B's prompt is pending with an id of its own", r.core.inFlight == tB.key && b.router.isOpen(SREndWords.cardId) && cardB.actions[0].id != cardA.actions[0].id)
  bridge(r, yesA)
  ok("A's late Yes (its real bridge payload) while B's prompt is pending: B keeps recording, B's card is not consumed, no mark",
     cap.stopped == 1 && c.snapshot.state == .recording && b.router.isOpen(SREndWords.cardId) && r.core.inFlight == tB.key && marks.isEmpty)
  bridge(r, noA)
  ok("A's late No: B's prompt still pending, still recording", r.core.inFlight == tB.key && b.router.isOpen(SREndWords.cardId) && c.snapshot.state == .recording)
  bridge(r, ["type": "action", "id": SREndWords.cardId, "action": "yes"])
  ok("a Yes with no prompt id: nothing", r.core.inFlight == tB.key && c.snapshot.state == .recording && cap.stopped == 1)
  bridge(r, press(cardB, 0))
  ok("B's own Yes: B stops once and is saved", cap.stopped == 2 && c.snapshot.state == .idle && marks == [tB.token])
}
do {
  // the same take and occurrence asked twice (dropped unseen, then the one retry): the first prompt's answer never counts for the second
  var e = core(1, plan: [ev("m1", 0, 45)], at: 44)
  _ = e.evaluate(nowMs: t(45), live: true, blocked: false); let first = e.inFlightTok!
  e.closed(e.inFlight!, .dropped)
  _ = e.evaluate(nowMs: t(46), live: true, blocked: false); let second = e.inFlightTok!
  ok("the retry is a new prompt with a new id; the first prompt's id finds nothing", first != second && e.prompt(first) == nil && e.prompt(second) == e.inFlight)
  ok("action ids: only yes.<id> and no.<id> are answers", SREndWords.parse("yes.ab12cd")! == (true, "ab12cd") && SREndWords.parse("no.ab12cd")! == (false, "ab12cd")
     && SREndWords.parse("yes") == nil && SREndWords.parse("yes.") == nil && SREndWords.parse("stop.ab12cd") == nil)
}

print(bad == 0 ? "\(n) of \(n) passed" : "\(bad) of \(n) FAILED")
exit(bad == 0 ? 0 : 1)
