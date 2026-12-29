// Tests for Sources/SaveFirstCore.swift (Master 1.74). Pure values only: no window, no page, no sound.
import Foundation

var failed = 0, passed = 0
func check(_ ok: Bool, _ name: String) { if ok { passed += 1; print("ok -", name) } else { failed += 1; print("FAIL -", name) } }

do {
  var n = 0
  let o = SaveFirstOnce { n += 1 }
  o.fire(); o.fire(); o.fire()
  check(n == 1 && o.done, "the job runs once, whoever calls first (the pages or the time limit)")
}
do {
  var n = 0
  let all = SaveFirstAll(["pages", "recording"]) { n += 1 }
  all.finished("pages")
  check(n == 0 && !all.done, "waits for every part: the pages saved, the recording not yet ended")
  all.finished("pages")
  check(n == 0, "the same part twice counts once")
  all.finished("recording")
  check(n == 1, "runs when the last part finishes")
  all.giveUp(); all.finished("recording")
  check(n == 1, "and never again")
}
do {
  var n = 0
  let all = SaveFirstAll(["pages", "recording"]) { n += 1 }
  all.finished("pages")
  all.giveUp()
  check(n == 1, "the time limit runs it with a part still left (a page that never answers never keeps Master open)")
  all.finished("recording")
  check(n == 1, "a late answer after the limit changes nothing")
}
do {
  var n = 0
  _ = SaveFirstAll([]) { n += 1 }
  check(n == 1, "nothing to wait for: runs at once")
}
check(SaveFirstCore.order == ["overlay", "reply", "second", "main"], "every editable surface; the main page, which receives the others' writes, last")
check(SaveFirstCore.js.contains("__psSaveNow") && SaveFirstCore.js.contains("await") && SaveFirstCore.js.hasPrefix("return "), "each page runs window.__psSaveNow and is waited for")
check(SaveFirstCore.limit > 3 && SaveFirstCore.limit <= 6, "the save limit covers the page's own 3 seconds")

// MARK: 1.93 Grace round 2 (review/grace-native.md): freeze, save, check; unknown never authorises

typealias A = SaveFirstCore.PageAnswer
typealias Ans = SaveFirstCore.Answer
struct Boom: Error {}
let T = NSNumber(value: true), F = NSNumber(value: false)
func ok(_ x: Any) -> Result<Any, Error> { .success(x) }
func yes(_ g: Double = 3, _ e: String = "E") -> Ans { Ans(reply: .yes, gen: .value(g), epoch: e) }

check(SaveFirstCore.freezeJS.contains("__psFreeze(owner, true)") && SaveFirstCore.thawJS.contains("__psFreeze(owner, false)")
      && SaveFirstCore.checkJS.contains("__psAllSaved(owner)") && !SaveFirstCore.checkJS.contains("await"),
      "round 3: the freeze, the thaw and the check all carry the round's owner token (web contract 38ce231c)")
for js in [SaveFirstCore.js, SaveFirstCore.freezeJS, SaveFirstCore.checkJS] {
  check(js.contains("__psEditGen") && js.contains("__psNativeEpoch"), "each answer carries the edit count and the page identity")
}
check(SaveFirstCore.freezeLimit + SaveFirstCore.limit + SaveFirstCore.checkLimit < SaveFirstCore.decisionNet, "every step ends before the quit's safety net")

// Answers.
check(SaveFirstCore.answer(ok([T, NSNumber(value: 7), "E1"])) == Ans(reply: .yes, gen: .value(7), epoch: "E1"), "[true, 7, id]")
check(SaveFirstCore.answer(ok([F, NSNumber(value: 7), "E1"])).reply == .no, "false: no")
check(SaveFirstCore.answer(ok(NSNull())).reply == .missing, "null: the hook is missing")
check(SaveFirstCore.answer(.failure(Boom())).reply == .error, "a JS error")
check(SaveFirstCore.answer(ok([NSNumber(value: 1), NSNumber(value: 7), "E"])).reply == .other, "1 is not a boolean")
check(SaveFirstCore.answer(ok([NSNull(), NSNumber(value: 7), "E"])).reply == .other, "a present hook answering null: unknown")
check(SaveFirstCore.answer(ok([T, NSNumber(value: 7)])).reply == .other, "the old two value shape: unknown")
check(SaveFirstCore.answer(ok([T, NSNull(), "E"])).gen == .missing && SaveFirstCore.answer(ok([T, T, "E"])).gen == .bad, "edit count missing or not a number")
check(SaveFirstCore.answer(ok([T, NSNumber(value: 1), ""])).epoch == nil && SaveFirstCore.answer(ok([T, NSNumber(value: 1), NSNull()])).epoch == nil, "no identity")

// decide: no exception for unknown (review finding 3).
let good = A(save: yes(), freeze: yes(2), check: yes(), covered: true)
check(SaveFirstCore.decide(["overlay": good, "main": good]) == .go, "all proven: go")
check(SaveFirstCore.decide(["main": A(save: yes(), freeze: yes(3), check: yes())]) == .go, "the freeze's own count may equal the save's")
check(SaveFirstCore.decide([:]) == .go, "no page loaded at all: nothing to save")
check(SaveFirstCore.decide(["main": A(save: Ans(reply: .no, gen: .value(3), epoch: "E"), freeze: yes(), check: yes())]) == .ask, "a save that says no")
check(SaveFirstCore.decide(["main": A(save: .silent, freeze: yes(), check: yes())]) == .ask, "a silent save, even with allSaved true")
check(SaveFirstCore.decide(["main": A(save: yes(), freeze: Ans(reply: .missing, gen: .missing, epoch: nil), check: yes())]) == .ask, "no freeze hook: unknown")
check(SaveFirstCore.decide(["main": A(save: yes(), freeze: yes(), check: Ans(reply: .missing, gen: .missing, epoch: nil))]) == .ask,
      "the check hook missing (the old reload exception is gone)")
check(SaveFirstCore.decide(["main": A(save: yes(), freeze: yes(), check: .silent)]) == .ask, "a silent check")
check(SaveFirstCore.decide(["main": A(save: Ans(reply: .yes, gen: .missing, epoch: "E"), freeze: Ans(reply: .yes, gen: .missing, epoch: "E"),
                                     check: Ans(reply: .yes, gen: .missing, epoch: "E"))]) == .ask, "both edit counts missing (the old exception is gone)")
check(SaveFirstCore.decide(["main": A(save: Ans(reply: .missing, gen: .missing, epoch: nil), freeze: .silent, check: .silent)]) == .ask,
      "a page still loading with no hook (the old exception is gone)")
check(SaveFirstCore.decide(["main": A(save: yes(3), freeze: yes(), check: yes(4))]) == .ask, "edited between the save and the check")
check(SaveFirstCore.decide(["main": A(save: yes(3, "E"), freeze: yes(3, "E"), check: yes(3, "F"))]) == .ask, "the page reloaded during the round")
check(SaveFirstCore.decide(["main": A(save: yes(), freeze: yes(), check: Ans(reply: .error, gen: .bad, epoch: nil))]) == .ask, "a JS error at the check")
check(SaveFirstCore.decide(["overlay": good, "main": A(save: yes(), freeze: yes(), check: yes(), covered: false)]) == .ask, "main's save from before the others answered")
let b1 = ["overlay": SaveFirstCore.Binding(gen: 3, epoch: "E"), "main": SaveFirstCore.Binding(gen: 3, epoch: "E")]
check(SaveFirstCore.decide(["overlay": good, "main": good], bound: b1) == .go, "a later update round with nothing changed: go")
check(SaveFirstCore.decide(["overlay": good, "main": A(save: yes(4), freeze: yes(4), check: yes(4))], bound: b1) == .ask,
      "a later update round where main's count moved since the first round: refused")
check(SaveFirstCore.decide(["overlay": good, "main": A(save: yes(3, "N"), freeze: yes(3, "N"), check: yes(3, "N"))], bound: b1) == .ask,
      "main reloaded since the first round: refused")
check(SaveFirstCore.decide(["overlay": good, "main": good, "reply": good], bound: b1) == .ask, "a surface that appeared since: refused")
check(SaveFirstCore.decide(["main": good], bound: b1) == .ask, "a surface that went since: refused")
check(SaveFirstCore.binding(["overlay": good, "main": good]) == b1 && SaveFirstCore.binding(["main": A()]) == nil, "the binding of a passed round, none otherwise")

// The round.
final class Pages {
  var freezes: [(String, Int)] = [], saves: [(String, Int)] = [], checks: [(String, Int)] = []
  var verdicts: [SaveFirstCore.Verdict] = [], bindings: [[String: SaveFirstCore.Binding]?] = []
  var run: SaveFirstRun!
  init(_ pages: [String], bound: [String: SaveFirstCore.Binding]? = nil) {
    run = SaveFirstRun(pages: pages, bound: bound, askSave: { [unowned self] p, n in self.saves.append((p, n)) },
                       askFreeze: { [unowned self] p, n in self.freezes.append((p, n)) },
                       askCheck: { [unowned self] p, n in self.checks.append((p, n)) },
                       done: { [unowned self] v, b in self.verdicts.append(v); self.bindings.append(b) })
  }
  func n(_ p: String, _ list: [(String, Int)]) -> Int { list.last { $0.0 == p }!.1 }
  func freezeAll(_ a: Ans = yes(2)) { for (p, n) in freezes { run.froze(p, n, a) } }
  func checkAll(_ a: Ans = yes()) { for (p, n) in checks { run.checked(p, n, a) } }
}
do {
  let t = Pages(["main", "overlay", "reply", "second"]); t.run.start()
  check(Set(t.freezes.map { $0.0 }) == ["overlay", "reply", "second", "main"] && t.saves.isEmpty, "the freeze goes to every surface first, nothing saved yet")
  check(t.run.freezeSent == ["overlay", "reply", "second", "main"], "the round knows what it froze (for the thaw)")
  t.freezeAll()
  check(Set(t.saves.map { $0.0 }) == ["overlay", "reply", "second"], "then the Tab list, the Reply window and the Second Computer window save")
  t.run.saved("overlay", t.n("overlay", t.saves), yes()); t.run.saved("reply", t.n("reply", t.saves), yes())
  check(!t.saves.contains { $0.0 == "main" }, "the main page waits for every other surface")
  t.run.saved("second", t.n("second", t.saves), yes())
  check(t.saves.last?.0 == "main", "the main page last")
  t.run.saved("main", t.n("main", t.saves), yes())
  check(t.checks.count == 4, "then the check on all four")
  t.checkAll()
  check(t.verdicts == [.go] && t.bindings.first??.count == 4, "go once, with a binding for all four")
  t.run.timedOut(); t.run.checkTimedOut(); t.run.freezeTimedOut(); t.run.saved("main", 99, yes())
  check(t.verdicts.count == 1, "nothing after the decision")
}
do {
  let t = Pages(["overlay", "main"]); t.run.start()
  t.run.froze("overlay", t.n("overlay", t.freezes), yes(2))
  t.run.freezeTimedOut()
  check(t.verdicts == [.ask] && t.saves.isEmpty, "a surface that does not freeze: ask, nothing saved or checked")
}
do {
  let t = Pages(["overlay", "main"]); t.run.start()
  t.run.froze("overlay", t.n("overlay", t.freezes), Ans(reply: .missing, gen: .missing, epoch: nil))
  t.run.froze("main", t.n("main", t.freezes), yes(2))
  check(t.verdicts == [.ask], "no freeze hook (an older page): ask")
}
do {
  let t = Pages(["overlay", "main"]); t.run.start(); t.freezeAll()
  t.run.pageTimedOut()
  let first = t.n("main", t.saves)
  t.run.saved("main", first, yes())
  t.run.saved("overlay", t.n("overlay", t.saves), yes())
  check(t.saves.filter { $0.0 == "main" }.count == 2, "a silent Tab list: main saves anyway, then again once the Tab list answered")
  t.run.saved("main", first, yes())
  check(t.checks.isEmpty, "the older ask's late answer changes nothing")
  t.run.saved("main", t.n("main", t.saves), yes()); t.checkAll()
  check(t.verdicts == [.go], "then go")
}
do {
  let t = Pages(["overlay", "main"]); t.run.start(); t.freezeAll()
  t.run.pageTimedOut(); t.run.saved("main", t.n("main", t.saves), yes())
  t.run.timedOut()
  check(t.verdicts == [.ask], "a Tab list that never answers the save: ask")
  t.run.saved("overlay", t.n("overlay", t.saves), yes())
  check(t.verdicts == [.ask], "its answer after the time out (a late answer) changes nothing")
}
do {
  let t = Pages(["overlay", "main"]); t.run.start(); t.freezeAll()
  t.run.saved("overlay", t.n("overlay", t.saves), Ans(reply: .no, gen: .value(3), epoch: "E"))
  t.run.saved("main", t.n("main", t.saves), yes())
  check(t.verdicts == [.ask] && t.checks.isEmpty, "a dirty Tab list: ask")
}
do {
  let t = Pages(["overlay", "main"]); t.run.start(); t.freezeAll()
  t.run.saved("overlay", t.n("overlay", t.saves), yes()); t.run.saved("main", t.n("main", t.saves), yes())
  t.run.checked("main", t.n("main", t.checks), yes(3))
  t.run.checked("overlay", t.n("overlay", t.checks), yes(4))
  check(t.verdicts == [.ask], "an edit between two pages' answers (the Tab list's count moved after main answered): ask")
}
do {
  let t = Pages(["overlay", "main"]); t.run.start(); t.freezeAll()
  t.run.saved("overlay", t.n("overlay", t.saves), yes()); t.run.saved("main", t.n("main", t.saves), yes())
  t.run.checked("overlay", t.n("overlay", t.checks), yes())
  t.run.checked("main", t.n("main", t.checks), yes(8))
  check(t.verdicts == [.ask], "main advanced 3 to 8 after its save while the Tab list's check was out (the reviewer's fixture): ask")
}
do {
  let t = Pages(["reply", "main"]); t.run.start(); t.freezeAll()
  t.run.saved("reply", t.n("reply", t.saves), Ans(reply: .no, gen: .value(1), epoch: "R"))
  t.run.saved("main", t.n("main", t.saves), yes())
  check(t.verdicts == [.ask], "the Reply window with an unsent message (it says no): ask, so the person decides")
}
do {
  let t = Pages(["second", "main"]); t.run.start(); t.freezeAll()
  check(t.saves.map { $0.0 } == ["second"], "the Second Computer window is asked before the main page that would reload it")
  t.run.saved("second", t.n("second", t.saves), .silent)
  t.run.timedOut()
  check(t.verdicts == [.ask], "a silent Second Computer window: ask")
}
do {
  let t = Pages(["overlay", "main"]); t.run.start(); t.freezeAll()
  t.run.saved("overlay", t.n("overlay", t.saves), yes()); t.run.saved("main", t.n("main", t.saves), yes())
  t.run.checked("overlay", t.n("overlay", t.checks), yes())
  t.run.checkTimedOut()
  check(t.verdicts == [.ask], "a check that does not come back: ask")
}
do {
  let t = Pages(["overlay", "main"], bound: b1); t.run.start(); t.freezeAll(yes(3))
  t.run.saved("overlay", t.n("overlay", t.saves), yes()); t.run.saved("main", t.n("main", t.saves), yes(5))
  t.checkAll(yes(5))
  check(t.verdicts == [.ask], "an update's later round: main edited since the first round: refused even though this round is consistent")
}
do {
  let t = Pages([]); t.run.start()
  check(t.verdicts == [.go] && t.freezes.isEmpty, "no surface at all: go at once")
}

// Round 3: one destructive round at a time, each with its own owner token.
do {
  var n = 0
  let g = SaveFirstGate(makeToken: { n += 1; return "t\(n)" })
  let reload = g.tryAcquire(.reload)
  check(reload == "t1" && g.busy, "a manual reload takes the gate")
  check(g.tryAcquire(.autoReload) == nil && g.tryAcquire(.update) == nil && g.tryAcquire(.overlayReload) == nil,
        "an automatic reload, an update's first round and the Tab list reload find it taken (they try again later)")
  var quitToken: String?
  let waitId = g.acquire(.quit) { quitToken = $0 }
  check(quitToken == nil, "an ordinary quit during the reload's round waits its turn (it never runs alongside)")
  g.release("someone-else")
  check(g.holds("t1") && quitToken == nil, "only the holder's own token releases")
  g.release("t1")
  check(quitToken == "t2" && g.holds("t2") && g.holder?.owner == .quit, "the reload done: the quit gets the gate with a new token")
  g.release("t1")
  check(g.holds("t2"), "a late release by the old owner changes nothing")
  _ = waitId
  var late: String?
  let id2 = g.acquire(.quit) { late = $0 }
  g.cancel(id2)
  g.release("t2")
  check(late == nil && !g.busy, "a waiter whose safety net answered is dropped")
}
do {
  let main = A(save: yes(), freeze: yes(2), check: yes())
  check(SaveFirstCore.decide(["main": main], surfacesNow: ["main"]) == .go, "the same surfaces at the check: go")
  check(SaveFirstCore.decide(["main": main], surfacesNow: ["main", "reply"]) == .ask, "a window opened during the round (the Reply window): the round refuses")
  check(SaveFirstCore.decide(["main": main, "reply": main], surfacesNow: ["main"]) == .ask, "a window that went during the round: refuses")
  let t = Pages(["main"]); var now: Set<String> = ["main"]
  t.run.surfacesNow = { now }
  t.run.start(); t.freezeAll(); t.run.saved("main", t.n("main", t.saves), yes())
  now = ["main", "second"]   // the Second Computer window opened while the check was out
  t.checkAll()
  check(t.verdicts == [.ask], "the round reads the surfaces again when the check is in")
}
do {
  // The other round's freeze is gone (the web: __psAllSaved(owner) is false once that owner's freeze no longer holds).
  let t = Pages(["overlay", "main"]); t.run.start(); t.freezeAll()
  t.run.saved("overlay", t.n("overlay", t.saves), yes()); t.run.saved("main", t.n("main", t.saves), yes())
  t.run.checked("overlay", t.n("overlay", t.checks), yes())
  t.run.checked("main", t.n("main", t.checks), Ans(reply: .no, gen: .value(3), epoch: "E"))
  check(t.verdicts == [.ask], "a round whose freeze was lost (its check says no at the same count): refused")
}

// Closeout: the restart transaction (native review round 3): one terminal decision for AppKit and the local caller.
final class RestartRig {
  final class Box { var replies: [Bool] = [], events: [String] = [], launches = 0; var helper: ((Bool) -> Void)?; var teardown: (() -> Void)? }
  let box = Box()
  let q: SaveFirstQuit
  var r: SaveFirstRestart!
  init() {
    let box = self.box
    q = SaveFirstQuit { ok in box.replies.append(ok); box.events.append("reply \(ok)") }
    r = SaveFirstRestart(quit: q, launch: { done in box.launches += 1; box.helper = done },
                         teardown: { done in box.events.append("teardown"); box.teardown = done },
                         committed: { box.events.append("committed") }, vetoed: { box.events.append("vetoed") })
  }
}
do {
  let t = RestartRig()
  t.r.roundDone(.go)
  check(t.box.launches == 1 && t.box.replies.isEmpty, "the round passed: the helper starts, nothing answered yet")
  t.r.timedOut()   // the safety net fires while the helper is still starting
  check(t.box.replies == [false] && t.box.events == ["reply false", "vetoed"], "the safety net: AppKit hears no, the update is put back")
  t.box.helper?(true)   // the helper's late success
  check(t.box.replies == [false] && !t.box.events.contains("committed") && !t.box.events.contains("teardown"),
        "a late helper success after the veto: no teardown, and the local caller never hears yes")
}
do {
  let t = RestartRig()
  t.r.roundDone(.go); t.box.helper?(true)
  check(t.box.events == ["teardown"] && t.box.replies.isEmpty, "the helper started: the teardown runs, no answer yet")
  t.r.timedOut()
  check(t.box.replies.isEmpty, "the safety net during the teardown changes nothing")
  t.box.teardown?()
  check(t.box.events == ["teardown", "committed", "reply true"], "the teardown ended: the local caller hears yes, then AppKit true, once")
  t.box.teardown?()
  check(t.box.replies == [true] && t.box.events.filter { $0 == "committed" }.count == 1, "never twice")
}
do {
  let t = RestartRig()
  t.r.roundDone(.go); t.box.helper?(false)
  check(t.box.events == ["reply false", "vetoed"], "the helper could not start (or its handoff did not check out): no, put back")
}
do {
  let t = RestartRig()
  t.r.roundDone(.ask)
  check(t.box.launches == 0 && t.box.events == ["reply false", "vetoed"], "a fresh round that says no: the helper never starts")
  t.r.roundDone(.go)
  check(t.box.launches == 0, "a late round answer changes nothing")
}
do {
  let t = RestartRig()
  t.r.timedOut(); t.r.roundDone(.go)
  check(t.box.launches == 0 && t.box.replies == [false], "the round's go after the safety net: the helper never starts")
}

// The quit request: exactly one AppKit reply.
do {
  let desk = SaveFirstQuitDesk()
  var replies: [Bool] = [], asked = 0, torn = 0
  guard case .decide(let q) = desk.request(reply: { replies.append($0) }) else { fatalError() }
  q.onAsk = { asked += 1 }; q.onTeardown = { torn += 1 }
  if case .cancel = desk.request(reply: { replies.append($0) }) {} else { check(false, "repeated Cmd+Q while deciding is cancelled") }
  check(replies.isEmpty, "repeated Cmd+Q while deciding: cancelled, the first still waits")
  q.decided(.ask)
  check(replies == [false] && asked == 1 && torn == 0, "not proven: one reply, false, the question, nothing torn down")
  q.decided(.go); q.decisionTimedOut(); q.tornDown()
  check(replies == [false], "never a second reply")
  guard case .decide(let q2) = desk.request(reply: { replies.append($0) }) else { fatalError() }
  q2.onTeardown = { torn += 1 }
  q2.decided(.go)
  check(torn == 1 && replies == [false], "Cmd+Q again (after Keep Master open, cancel): saved now, teardown, no reply yet")
  q2.tornDown(); q2.tornDown()
  check(replies == [false, true], "one reply, true")
  desk.grant = .discard
  guard case .discard(let q3) = desk.request(reply: { replies.append($0) }) else { fatalError() }
  check(desk.grant == nil, "Quit anyway is used by that one request")
  q3.decided(.go); q3.tornDown()
  check(replies == [false, true, true], "Quit anyway quits")
  guard case .decide = desk.request(reply: { _ in }) else { fatalError() }
  check(true, "the next request asks again")
}
do {
  let desk = SaveFirstQuitDesk()
  desk.grant = .update
  var replies: [Bool] = [], vetoed = 0
  guard case .update(let q) = desk.request(reply: { replies.append($0) }) else { fatalError() }
  q.onAsk = { vetoed += 1 }
  q.decided(.ask)
  check(replies == [false] && vetoed == 1, "an update's restart that cannot prove a fresh round: false, and the update is put back")
}
do {
  var replies: [Bool] = [], asked = 0
  let q = SaveFirstQuit { replies.append($0) }
  q.onAsk = { asked += 1 }
  q.decisionTimedOut()
  check(replies == [false] && asked == 1, "the safety net while deciding: false, never permission")
  let q2 = SaveFirstQuit { replies.append($0) }
  q2.decided(.go); q2.decisionTimedOut()
  check(replies == [false], "the safety net does nothing once the teardown started")
  q2.tornDown()
  check(replies == [false, true], "the teardown's six second give up then lets Master go")
}
do {
  var r = SaveFirstRetry()
  check(r.may(100), "an automatic reload may try")
  r.refused(100)
  check(!r.may(159) && r.may(160), "refused: no new try for 60 s, never a question")
  r.clear(); check(r.may(101), "cleared after a reload")
}
// The alert and 1Password or Signal.
check(SaveFirstAlertRule.action(visible: true, protectedFront: true) == .hide, "1Password or Signal comes forward while the question shows: hidden at once")
check(SaveFirstAlertRule.action(visible: false, protectedFront: true) == .none, "and stays hidden while it is in front")
check(SaveFirstAlertRule.action(visible: false, protectedFront: false) == .show, "back when neither is")
check(SaveFirstAlertRule.action(visible: true, protectedFront: false) == .none, "left alone otherwise")
check(SaveFirstWords.quitTitle == "Some changes may not be saved"
      && SaveFirstWords.quitText == "If you quit now, changes that are not saved on this Mac yet can be lost."
      && SaveFirstWords.keepOpen == "Keep Master open" && SaveFirstWords.quitAnyway == "Quit anyway"
      && SaveFirstWords.couldNotSave == "Could not save. Try again.", "the approved words, byte for byte")

// Source checks: the wiring (read only; nothing is built or run).
if let dir = ProcessInfo.processInfo.environment["PS_MAC_DIR"],
   let main = try? String(contentsOfFile: dir + "/Sources/main.swift", encoding: .utf8),
   let upd = try? String(contentsOfFile: dir + "/Sources/Updater.swift", encoding: .utf8),
   let alert = try? String(contentsOfFile: dir + "/Sources/SaveFirstAlert.swift", encoding: .utf8) {
  func section(_ s: String, _ from: String, _ to: String) -> String {
    guard let a = s.range(of: from) else { return "" }
    guard let b = s.range(of: to, range: a.upperBound..<s.endIndex) else { return String(s[a.lowerBound...]) }
    return String(s[a.lowerBound..<b.lowerBound])
  }
  func before(_ s: String, _ x: String, _ y: String) -> Bool {
    guard let a = s.range(of: x), let b = s.range(of: y) else { return false }
    return a.lowerBound < b.lowerBound
  }
  func code(_ s: String) -> String { s.split(separator: "\n").map { l -> String in let t = String(l); return t.range(of: "//").map { String(t[..<$0.lowerBound]) } ?? t }.joined(separator: "\n") }
  let should = code(section(main, "func applicationShouldTerminate(", "private func tearDownForQuit("))
  check(!should.contains("meetingBridgeClosing") && !should.contains("MeetingReminders") && !should.contains("ScreenRec"), "no teardown in the decision")
  check(should.components(separatedBy: "reply(toApplicationShouldTerminate:").count == 2, "one reply call, through the request")
  check(before(should, "if Updater.shared.installing && quitDesk.grant != .update {", "let start = quitDesk.request"),
        "a quit while an update installs is cancelled before any request is made (only the update's own restart passes)")
  check(!should.contains("hideOverlay") && before(should, "q.onTeardown = {", "self?.holdForQuit(true, \"quit\")"),
        "nothing hidden before the decision: the hold starts only in the teardown, after a go")
  let upd2 = section(should, "case .update(let q):", "SaveFirstCore.decisionNet + 3")
  check(upd2.contains("savePagesFirst(owner: token, bound: bound) { v, _ in restart.roundDone(v) }") && upd2.contains("let restart = SaveFirstRestart(quit: q, launch: { Updater.shared.launchHelper($0) },"),
        "an update's restart is one transaction (SaveFirstRestart): a fresh bound round, then the helper")
  check(upd2.contains("committed: { Updater.shared.handoffCommitted() }") && upd2.contains("vetoed: { Updater.shared.quitVetoed() }"),
        "the local caller's ok comes only from the committed teardown; any no puts the update back")
  let dec = section(should, "case .decide(let q):", "case .discard(let q):")
  check(dec.contains("saveGate.acquire(.quit)") && dec.contains("self.savePagesFirst(owner: token)") && dec.contains("if v != .go { self.saveGate.release(token) }")
        && dec.contains("self?.saveGate.cancel(waitId)"), "an ordinary quit takes the gate (waiting its turn), keeps it on go, gives it back on a refusal")
  check(section(should, "case .update(let q):", "SaveFirstCore.decisionNet + 3").contains("saveGate.holds(token)"), "an update's restart runs only while its own token holds the gate")
  let ug = section(main, "func updateGuard(", "func quitForUpdate(")
  check(ug.contains("saveGate.tryAcquire(.update)") && ug.contains("if let t = updateToken { thawPages(owner: t); saveGate.release(t) }"),
        "an update holds the gate from its first round to its end, and thaws only its own freeze")
  let cr = section(main, "@objc func reloadMain() {", "@objc func checkUpdates()")
  check(cr.contains("saveGate.tryAcquire(.reload)") && cr.contains("defer { self.saveGate.release(token) }"), "Cmd+R takes the gate (another round running: nothing)")
  let ovl = section(main, "let token = saveGate.tryAcquire(.overlayReload)", "autoReload()")
  check(ovl.contains("savePagesFirst(owner: token, only: [\"overlay\"])"), "the Tab list reload takes the gate too")
  check(!main.contains("thawPages()") && !main.contains("savePagesFirst {"), "no thaw or round without an owner remains")
  let hold = code(section(main, "func holdForQuit(", "func updateGuard("))
  check(!hold.contains("hideOverlay"), "the hold never hides the Tab list")
  check(!code(alert).contains("hideOverlay") && !code(alert).contains("beforeShow"), "the question never hides the Tab list")
  check(main.contains("SaveFirstAlert.shared.protectedChanged()") && before(section(main, "Protected.onChange = {", "TimelineReminder"), "Protected.onChange = {", "SaveFirstAlert.shared.protectedChanged()"),
        "the question follows Protected.onChange at once")
  let surf = section(main, "func surfaces(", "func thawPages(")
  check(surf.contains("replyWin.web") && surf.contains("secondWin.web"), "the Reply and Second Computer windows are asked")
  let spf = section(main, "func savePagesFirst(", "func surfaces(")
  check(spf.contains("self?.thawPages(owner: owner, Array(webs.keys))") && spf.contains("SaveFirstCore.freezeJS"), "a refusal thaws only its own freeze, on every surface it asked")
  check(spf.contains("arguments: [\"owner\": owner]") && spf.contains("r.surfacesNow = {"), "every call carries the owner; the surfaces are read again at the check")
  check(section(main, "func thawPages(", "private func surfacesStaying(").contains("arguments: [\"owner\": owner]"), "a thaw names its owner")
  let auto = section(main, "func autoReload() {", "func savePagesFirst(")
  check(before(auto, "guard v == .go else", "self.loadMain()") && before(auto, "guard v == .go else", "self.overlayIndex = now") && auto.contains("self.thawPages(owner: token, stays)") && auto.contains("let token = self.saveGate.tryAcquire(.autoReload)")
        && auto.contains("defer { self.saveGate.release(token) }"),
        "automatic reload: only on go, marked only then, the surfaces that stay are thawed")
  let cmdR = section(main, "@objc func reloadMain() {", "@objc func checkUpdates()")
  check(before(cmdR, "guard v == .go", "self.loadMain()") && cmdR.contains("SaveFirstWords.couldNotSave"), "Cmd+R defers on unknown with the shipping line")
  let fin = section(upd, "func finish(retried: Bool = false) {", "private func deferred(")
  check(fin.contains("runAppInstall(") && !fin.contains("installWeb") && !fin.contains("UpdateFiles.swap"), "Relaunch to finish goes through the guarded steps")
  let chain = section(upd, "private func runAppInstall(", "private func swapStep(")
  check(before(chain, "\"before the files\"", "\"before the web files\"") && before(chain, "\"before the web files\"", "UpdateWebUndo.snapshot")
        && before(chain, "UpdateWebUndo.snapshot", "UpdateFiles.installWeb") && before(chain, "UpdateFiles.installWeb", "\"before the swap\"")
        && chain.contains("guard let app = self?.app else {") && chain.contains("return done(false)"),
        "a fresh round before the web files and before the swap; the web files backed up first; no app delegate refuses")
  let local = section(upd, "private func installLocalRequest()", "\n}\n")
  check(local.contains("runAppInstall(") && !local.contains("swapIn(") && !local.contains("UpdateFiles.installWeb"), "this Mac's own release: the same guarded steps")
  check(!upd.contains("NSApp.terminate(nil)") && upd.contains("self?.app?.quitForUpdate()"), "the updater never quits Master itself: the restart is a quit granted .update")
  check(section(upd, "func launchHelper(", "func quitVetoed(").contains("try h.run()") && !section(upd, "private func swapStep(", "private func restart(").contains("Process()"),
        "the helper starts only from the restart's passed round, never in the swap")
  check(!upd.contains("private func swapIn("), "the old swap and helper in one step is gone")
} else { check(false, "the sources could be read (PS_MAC_DIR)") }

print("\(passed) passed, \(failed) failed")
exit(failed == 0 ? 0 : 1)
