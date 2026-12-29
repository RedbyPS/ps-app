import Foundation
import CoreGraphics
import CryptoKit
// Run: bash tests/intel-core-test.sh. Master 1.91 Master Intelligence, the Mac's pure half (Sources/IntelCore.swift): the pinned
// bridge's samples (tests/fixtures/intel-bridge-samples.json, a byte for byte copy of the web's), every limit, the gate matrix,
// the queue, the answers, the state machine (card, evidence view, way back), cancel paths, stale pids, the gym Yes, Reduce Motion
// and the privacy rules (no log on any gate). Pure values only: no window, no sound, Master never started, no clock read.
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
typealias C = IntelCore
let here = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
let webSamples = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : ""

// ---------- 1. the fixture: the web's samples, byte for byte ----------
let fixPath = here + "/tests/fixtures/intel-bridge-samples.json"
let fix = FileManager.default.contents(atPath: fixPath) ?? Data()
let pinned = "817667cff9ad27717ecc9b86cc60bd9f3b05968ebbb75609446bc0fcb8e47124"
let sha = SHA256.hash(data: fix).map { String(format: "%02x", $0) }.joined()
ok("the fixture is the pinned samples.json (sha256 \(pinned.prefix(12)))", sha == pinned)
if !webSamples.isEmpty, let web = FileManager.default.contents(atPath: webSamples) {
  ok("the fixture matches the web's tests/fixtures/intel-bridge/samples.json byte for byte", web == fix)
} else { print("note - the web repo is not here: checked against the pinned sha256 only") }
let samples = (try? JSONSerialization.jsonObject(with: fix)) as? [String: [String: Any]] ?? [:]
ok("18 samples: 5 cards, 2 cancels, 2 dones, 1 gym, 8 answers", samples.count == 18)
func sample(_ k: String) -> [String: Any] { samples[k] ?? [:] }
func text(_ o: Any) -> String { String(data: try! JSONSerialization.data(withJSONObject: o), encoding: .utf8)! }

// ---------- 2. decoding every sample ----------
func card(_ k: String) -> C.Card? { if case .card(let c)? = C.decode(sample(k)) { return c }; return nil }
let next = card("intelCard_next"), before = card("intelCard_before"), gym = card("intelCard_gym")
let brk = card("intelCard_break_yes"), advice = card("intelCard_break_adviceOnly")
ok("next decodes whole (pid, acct, page, kind, target, other, words, buttons)",
   next?.pid == "114whw132pzk9" && next?.acct == "1x9k2ab" && next?.page == "main" && next?.kind == .next
   && next?.target == C.TaskRef(id: "p8r2t5w1c4", title: "Outreach") && next?.other == C.TaskRef(id: "k3m9q2x7a1", title: "Emails")
   && next?.len == nil && next?.title == "Next: Outreach?" && next?.note == nil
   && next?.buttons == C.Buttons(yes: "Yes", no: "No", how: "Show me how you know"))
ok("next's stats and evidence decode (2 groups of 5 rows, the four lines, Close)",
   next?.stats == C.Stats(withN: 5, withoutN: 5, withMedian: 24, withoutMedian: 45, gapMin: 21, pct: 0.4666666666666667, agree: 1, weekday: nil)
   && next?.evidence.groups.count == 2 && next?.evidence.groups[0].rows.count == 5
   && next?.evidence.groups[0].rows[0] == C.Row(day: "Tue 10 Nov", order: "after Emails", min: "21 min")
   && next?.evidence.groups[1].rows[4] == C.Row(day: "Tue 3 Nov", order: "nothing timed just before", min: "44 min")
   && next?.evidence.title == "How Master knows" && next?.evidence.close == "Close"
   && next?.evidence.gap.hasPrefix("Difference:") == true && next?.evidence.qualifier.hasPrefix("This is what happened before") == true)
ok("before decodes (other is the task just chosen)", before?.kind == .before && before?.other?.title == "Outreach" && before?.target.title == "Emails")
ok("gym decodes (other null, note)", gym?.kind == .gym && gym?.other == nil && gym?.note == "Yes opens Gym. Nothing is logged.")
ok("break with Yes decodes (len 20)", brk?.kind == .brk && brk?.len == 20 && brk?.buttons.yes == "Yes")
ok("break, advice only, decodes with no Yes", advice?.kind == .brk && advice?.buttons.yes == nil && advice?.buttons.no == "No")
ok("intelCancel pid null: any card", C.decode(sample("intelCancel_all")) == .cancel(pid: nil))
ok("intelCancel with a pid", C.decode(sample("intelCancel_one")) == .cancel(pid: "114whw132pzk9"))
ok("intelDone ok and refused", C.decode(sample("intelDone_ok")) == .done(pid: "114whw132pzk9", ok: true)
   && C.decode(sample("intelDone_refused")) == .done(pid: "114whw132pzk9", ok: false))
ok("intelGym", C.decode(sample("intelGym")) == .gym(pid: "pd748zhzpo81"))
ok("the same samples read from JSON text", C.decode(text(sample("intelCard_gym"))) == .card(gym!) && C.decode("not json") == nil)
let answerKeys = samples.keys.filter { $0.hasPrefix("intelAnswer_") }
ok("the Mac ignores the Mac to page type (intelAnswer) if it ever came back", answerKeys.count == 8 && answerKeys.allSatisfy { C.decode(sample($0)) == nil })

// ---------- 3. the answers: exactly the contract's ----------
ok("the acts are exactly the contract's eight", C.Act.allCases.map { $0.rawValue } == ["shown", "dropped", "yes", "no", "escape", "timeout", "how", "evidenceClosed"])
for a in C.Act.allCases {
  let s = C.answer(pid: "114whw132pzk9", acct: "1x9k2ab", act: a)
  let parsed = (try? JSONSerialization.jsonObject(with: Data(s.utf8))) as? NSDictionary
  ok("answer \(a.rawValue) equals the sample intelAnswer_\(a.rawValue)", parsed == (sample("intelAnswer_\(a.rawValue)") as NSDictionary))
  ok("answer \(a.rawValue) is compact, in the contract's key order",
     s == #"{"type":"intelAnswer","v":1,"pid":"114whw132pzk9","acct":"1x9k2ab","act":"\#(a.rawValue)"}"#)
}
let odd = C.answer(pid: "abc", acct: "a\"b\\c\n\u{1}", act: .no)
ok("an acct with quotes, a backslash or a control character still makes valid JSON that reads back the same",
   ((try? JSONSerialization.jsonObject(with: Data(odd.utf8))) as? [String: Any])?["acct"] as? String == "a\"b\\c\n\u{1}")
ok("gym runs only the contract's call in the Tab list page", C.gymJS == "window.__psOpenGym && window.__psOpenGym()")

// ---------- 4. every limit (a wrong field: the whole message is ignored) ----------
func mutated(_ k: String = "intelCard_next", _ f: (inout [String: Any]) -> Void) -> [String: Any] {
  var m = sample(k); var c = m["card"] as! [String: Any]; f(&c); m["card"] = c; return m
}
func sub(_ c: inout [String: Any], _ key: String, _ f: (inout [String: Any]) -> Void) { var o = c[key] as! [String: Any]; f(&o); c[key] = o }
func ev(_ c: inout [String: Any], _ f: (inout [String: Any]) -> Void) { sub(&c, "evidence", f) }
func group(_ c: inout [String: Any], _ i: Int, _ f: (inout [String: Any]) -> Void) {
  ev(&c) { e in var gs = e["groups"] as! [[String: Any]]; f(&gs[i]); e["groups"] = gs }
}
func rejects(_ name: String, _ m: [String: Any]) { ok("ignored: \(name)", C.decode(m) == nil) }
func accepts(_ name: String, _ m: [String: Any]) { ok("accepted: \(name)", C.decode(m) != nil) }
let s40 = String(repeating: "x", count: 40), s41 = String(repeating: "x", count: 41)
var m = sample("intelCard_next"); m["v"] = 2; rejects("v 2", m)
m = sample("intelCard_next"); m["v"] = "1"; rejects("v as a string", m)
m = sample("intelCard_next"); m["v"] = true; rejects("v true (a boolean is not 1)", m)
m = sample("intelCard_next"); m["v"] = nil; rejects("no v", m)
m = sample("intelCard_next"); m["type"] = "intelCardV2"; rejects("a type it does not know", m)
m = sample("intelCard_next"); m["card"] = "x"; rejects("card not an object", m)
rejects("pid with capitals", mutated { $0["pid"] = "ABC123" })
rejects("pid with a dash", mutated { $0["pid"] = "abc-123" })
rejects("pid empty", mutated { $0["pid"] = "" })
rejects("pid 41 characters", mutated { $0["pid"] = String(repeating: "a", count: 41) })
accepts("pid 40 characters", mutated { $0["pid"] = String(repeating: "a", count: 40) })
rejects("acct empty", mutated { $0["acct"] = "" })
rejects("acct 17 characters", mutated { $0["acct"] = String(repeating: "a", count: 17) })
accepts("acct 16 characters", mutated { $0["acct"] = String(repeating: "a", count: 16) })
rejects("page 65 characters", mutated { $0["page"] = String(repeating: "p", count: 65) })
rejects("kind not one of the four", mutated { $0["kind"] = "later" })
rejects("target title 81 characters", mutated { sub(&$0, "target") { $0["title"] = String(repeating: "t", count: 81) } })
rejects("target id empty", mutated { sub(&$0, "target") { $0["id"] = "" } })
rejects("next with other null", mutated { $0["other"] = NSNull() })
rejects("gym with an other task", mutated("intelCard_gym") { $0["other"] = ["id": "a", "title": "b"] })
rejects("gym with other missing (missing is not null)", mutated("intelCard_gym") { $0["other"] = nil })
rejects("next with a len", mutated { $0["len"] = 20 })
rejects("break with len 0", mutated("intelCard_break_yes") { $0["len"] = 0 })
rejects("break with len 121", mutated("intelCard_break_yes") { $0["len"] = 121 })
rejects("break with len 20.5", mutated("intelCard_break_yes") { $0["len"] = 20.5 })
rejects("break with len null", mutated("intelCard_break_yes") { $0["len"] = NSNull() })
accepts("break with len 120", mutated("intelCard_break_yes") { $0["len"] = 120 })
rejects("title empty", mutated { $0["title"] = "" })
rejects("title 201 characters", mutated { $0["title"] = String(repeating: "t", count: 201) })
accepts("title of 100 emoji (200 UTF-16 units, as JavaScript counts)", mutated { $0["title"] = String(repeating: "😀", count: 100) })
rejects("title of 101 emoji (202 UTF-16 units)", mutated { $0["title"] = String(repeating: "😀", count: 101) })
rejects("line 501 characters", mutated { $0["line"] = String(repeating: "l", count: 501) })
accepts("line 500 characters", mutated { $0["line"] = String(repeating: "l", count: 500) })
rejects("note empty", mutated("intelCard_gym") { $0["note"] = "" })
rejects("note missing (missing is not null)", mutated { $0["note"] = nil })
rejects("note 201 characters", mutated("intelCard_gym") { $0["note"] = String(repeating: "n", count: 201) })
rejects("next with no Yes", mutated { sub(&$0, "buttons") { $0["yes"] = NSNull() } })
rejects("before with no Yes", mutated("intelCard_before") { sub(&$0, "buttons") { $0["yes"] = NSNull() } })
rejects("gym with no Yes", mutated("intelCard_gym") { sub(&$0, "buttons") { $0["yes"] = NSNull() } })
rejects("a label of 41 characters", mutated { sub(&$0, "buttons") { $0["no"] = s41 } })
accepts("a label of 40 characters", mutated { sub(&$0, "buttons") { $0["how"] = s40 } })
rejects("Yes as a number", mutated { sub(&$0, "buttons") { $0["yes"] = 1 } })
rejects("withN 4", mutated { sub(&$0, "stats") { $0["withN"] = 4 } })
rejects("withN true (a boolean is not a number)", mutated { sub(&$0, "stats") { $0["withN"] = true } })
rejects("withMedian not below withoutMedian", mutated { sub(&$0, "stats") { $0["withMedian"] = 45 } })
rejects("gapMin 4", mutated { sub(&$0, "stats") { $0["gapMin"] = 4 } })
rejects("pct 0.1", mutated { sub(&$0, "stats") { $0["pct"] = 0.1 } })
rejects("agree 0.7", mutated { sub(&$0, "stats") { $0["agree"] = 0.7 } })
rejects("weekday 7", mutated { sub(&$0, "stats") { $0["weekday"] = 7 } })
rejects("weekday 2.5", mutated { sub(&$0, "stats") { $0["weekday"] = 2.5 } })
rejects("weekday missing", mutated { sub(&$0, "stats") { $0["weekday"] = nil } })
accepts("weekday 3", mutated { sub(&$0, "stats") { $0["weekday"] = 3 } })
rejects("one evidence group", mutated { ev(&$0) { e in e["groups"] = [(e["groups"] as! [Any])[0]] } })
rejects("three evidence groups", mutated { ev(&$0) { e in let g = e["groups"] as! [Any]; e["groups"] = g + [g[0]] } })
rejects("a group with no rows", mutated { group(&$0, 0) { $0["rows"] = [Any]() } })
rejects("a row day of 21 characters", mutated { group(&$0, 0) { g in var r = g["rows"] as! [[String: Any]]; r[0]["day"] = String(repeating: "d", count: 21); g["rows"] = r } })
rejects("a row order of 121 characters", mutated { group(&$0, 1) { g in var r = g["rows"] as! [[String: Any]]; r[2]["order"] = String(repeating: "o", count: 121); g["rows"] = r } })
rejects("a row min of 21 characters", mutated { group(&$0, 1) { g in var r = g["rows"] as! [[String: Any]]; r[4]["min"] = String(repeating: "m", count: 21); g["rows"] = r } })
rejects("a row that is not an object", mutated { group(&$0, 0) { g in var r = g["rows"] as! [Any]; r[0] = "Tue"; g["rows"] = r } })
rejects("a head of 201 characters", mutated { group(&$0, 0) { $0["head"] = String(repeating: "h", count: 201) } })
rejects("rows plus more not the count (an extra 'and 2 more')", mutated { group(&$0, 0) { $0["more"] = "and 2 more" } })
let moreOk = mutated { c in sub(&c, "stats") { $0["withN"] = 8 }; group(&c, 0) { $0["more"] = "and 3 more" } }
accepts("5 rows and 3 more make withN 8", moreOk)
if case .card(let c)? = C.decode(moreOk) { ok("more is kept as sent", c.evidence.groups[0].more == "and 3 more") }
let twenty = mutated { c in
  sub(&c, "stats") { $0["withN"] = 20 }
  group(&c, 0) { g in let r = g["rows"] as! [[String: Any]]; g["rows"] = (0..<20).map { r[$0 % 5] } }
}
accepts("20 rows in a group", twenty)
let twentyOne = mutated { c in
  sub(&c, "stats") { $0["withN"] = 21 }
  group(&c, 0) { g in let r = g["rows"] as! [[String: Any]]; g["rows"] = (0..<21).map { r[$0 % 5] } }
}
rejects("21 rows in a group", twentyOne)
rejects("gap of 401 characters", mutated { ev(&$0) { $0["gap"] = String(repeating: "g", count: 401) } })
rejects("provenance missing", mutated { ev(&$0) { $0["provenance"] = nil } })
rejects("Close of 41 characters", mutated { ev(&$0) { $0["close"] = s41 } })
rejects("an evidence title of 41 characters", mutated { ev(&$0) { $0["title"] = s41 } })
rejects("intelCancel with no pid (missing is not null)", ["type": "intelCancel", "v": 1])
rejects("intelCancel with a pid in capitals", ["type": "intelCancel", "v": 1, "pid": "ABC"])
rejects("intelCancel v 2", ["type": "intelCancel", "v": 2, "pid": NSNull()])
rejects("intelDone with ok 1 (not a boolean)", ["type": "intelDone", "v": 1, "pid": "abc", "ok": 1])
rejects("intelDone with a pid of 41", ["type": "intelDone", "v": 1, "pid": String(repeating: "a", count: 41), "ok": true])
rejects("intelGym with a pid null", ["type": "intelGym", "v": 1, "pid": NSNull()])
rejects("intelGym v 2", ["type": "intelGym", "v": 2, "pid": "abc"])

// ---------- 5. the gates ----------
var env0 = C.Env()
ok("no gate holds by default", C.hold(env0) == nil && !C.calm(env0))
let gateCases: [(String, (inout C.Env) -> Void, C.Hold)] = [
  ("the vault locked", { $0.vaultUnlocked = false }, .vault),
  ("1Password or Signal in front", { $0.protectedFront = true }, .protected),
  ("the screen locked", { $0.screenLocked = true }, .locked),
  ("the island off or hidden", { $0.islandOff = true }, .island),
  ("Do Not Disturb mutes the island", { $0.dndIsland = true }, .dnd),
  ("private mode", { $0.privateOn = true }, .privateMode),
  ("another check-in on the stage", { $0.otherStage = true }, .stage),
]
for (name, f, h) in gateCases { var e = C.Env(); f(&e); ok("gate: \(name) holds", C.hold(e) == h) }
var rm = C.Env(); rm.reduceMotion = true
ok("Reduce Motion is not a gate, only the calm look", C.hold(rm) == nil && C.calm(rm))

// helpers for the state machine
func answers(_ fx: [C.Effect]) -> [String] {
  fx.compactMap { if case .answer(let s) = $0, let o = (try? JSONSerialization.jsonObject(with: Data(s.utf8))) as? [String: Any] { return o["act"] as? String }; return nil }
}
func has(_ fx: [C.Effect], _ e: C.Effect) -> Bool { fx.contains(e) }
func logs(_ fx: [C.Effect]) -> [String] { fx.compactMap { if case .log(let s) = $0 { return s }; return nil } }
let qid = C.queueId(next!.pid)
func held(_ f: (inout C.Env) -> Void) -> C.Env { var e = C.Env(); f(&e); return e }
let protectedEnv = held { $0.protectedFront = true }, privateEnv = held { $0.privateOn = true }
let lockedEnv = held { $0.screenLocked = true }, offEnv = held { $0.islandOff = true }, vaultEnv = held { $0.vaultUnlocked = false }
let noAnchorEnv = held { $0.noAnchor = true }

/** An engine with `next` in the given phase (through the real transitions). */
func at(_ phase: C.Phase, _ c: C.Card = next!) -> C.Engine {
  var g = C.Engine()
  _ = g.receive(c, env: env0, urgentAhead: false); if phase == .queued { return g }
  _ = g.turn(c.pid, env: env0); _ = g.opened(c.pid, ok: true); if phase == .card { return g }
  if phase == .closing { _ = g.press(.no, pid: c.pid, env: env0, now: 0); return g }
  _ = g.press(.how, pid: c.pid, env: env0, now: 0); if phase == .toEvidence { return g }
  _ = g.closedBack(c.pid, env: env0); if phase == .openingEvidence { return g }
  _ = g.opened(c.pid, ok: true); return g
}
ok("the helper reaches every phase", [C.Phase.queued, .card, .toEvidence, .openingEvidence, .evidence, .closing].allSatisfy { at($0).phase == $0 })

for (name, f, h) in gateCases where h != .vault {
  var g = C.Engine(); var e = C.Env(); f(&e)
  let fx = g.receive(next!, env: e, urgentAhead: false)
  ok("gate matrix: \(name) at arrival: answered dropped, never queued, nothing logged", answers(fx) == ["dropped"] && g.phase == .idle && logs(fx).isEmpty
     && !fx.contains { if case .enqueue = $0 { return true }; return false })
}
do {
  var g = C.Engine()
  let fx = g.receive(next!, env: vaultEnv, urgentAhead: false)
  ok("gate matrix: vault locked at arrival: nothing at all (nobody to answer)", fx.isEmpty && g.phase == .idle)
}
// every gate in every phase: hidden at once (on stage), the right answer, never a log line
let phases: [C.Phase] = [.queued, .card, .toEvidence, .openingEvidence, .evidence, .closing]
for (name, f, h) in gateCases {
  var e = C.Env(); f(&e)
  for p in phases {
    var g = at(p)
    let fx = g.gate(env: e, urgentAhead: false)
    let onStage = p != .queued
    let want: [String] = (h == .vault || p == .closing) ? [] : ["dropped"]
    ok("gate matrix: \(name) in \(p): \(want.isEmpty ? "no answer" : "dropped")\(onStage ? ", hidden at once" : ""), queue finished, no log",
       answers(fx) == want && has(fx, .finishQueue(qid)) && (onStage == has(fx, .hideNow)) && logs(fx).isEmpty && g.phase == .idle && g.card == nil)
  }
}

// no visible island to grow from (manager review: the real island only, never a stand-in, never another display)
ok("no anchor holds only where something would come out of the island", C.hold(noAnchorEnv) == nil && C.hold(noAnchorEnv, spawning: true) == .island)
do {
  var g = C.Engine(); var fx = g.receive(next!, env: noAnchorEnv, urgentAhead: false)
  ok("no anchor at arrival: dropped, never queued, no popup", answers(fx) == ["dropped"] && g.phase == .idle && logs(fx).isEmpty)
  g = at(.queued); fx = g.turn(next!.pid, env: noAnchorEnv)
  ok("no anchor at its turn: dropped, the card never opens", answers(fx) == ["dropped"] && !fx.contains { if case .openCard = $0 { return true }; return false } && has(fx, .finishQueue(qid)))
  g = at(.toEvidence); fx = g.closedBack(next!.pid, env: noAnchorEnv)
  ok("no anchor when the evidence view would open: dropped, it never opens", answers(fx) == ["dropped"] && !fx.contains { if case .openEvidence = $0 { return true }; return false })
  g = at(.queued); _ = g.turn(next!.pid, env: env0); fx = g.opened(next!.pid, ok: false)
  ok("the stage refusing to open (no island at that very moment): dropped", answers(fx) == ["dropped"] && g.phase == .idle)
  g = at(.card); fx = g.gate(env: noAnchorEnv, urgentAhead: false)
  ok("a card already out stays when the island merely empties (no tick animation left)", fx.isEmpty && g.phase == .card)
  ok("and its answers still work then", answers(g.press(.no, pid: next!.pid, env: noAnchorEnv, now: 0)) == ["no"])
  g = at(.card); fx = g.gate(env: offEnv, urgentAhead: false)
  ok("the island switched off or hidden while the card is out: hidden at once, dropped", has(fx, .hideNow) && answers(fx) == ["dropped"])
}

// ---------- 6. the queue ----------
ok("queue: kind intel, priority low, 20 s wait limit", C.queueKind == "intel" && C.priority == .low && C.waitLimit == 20 && qid == "intel:114whw132pzk9")
ok("queue: an urgent card ahead means drop; normal and low do not", C.behindUrgent([.high]) && C.behindUrgent([.low, .high]) && !C.behindUrgent([.normal, .low]) && !C.behindUrgent([]))
do {
  var g = C.Engine()
  let fx = g.receive(next!, env: env0, urgentAhead: true)
  ok("queue: arriving behind an urgent card: dropped, never queued", answers(fx) == ["dropped"] && g.phase == .idle)
  var q = IslandQueueCore(); let t0 = Date(timeIntervalSince1970: 0)
  _ = q.enqueue(id: "mail:a", kind: "mail", priority: .normal, now: t0)
  g = C.Engine(); var fx2 = g.receive(next!, env: env0, urgentAhead: false)
  let o = q.enqueue(id: qid, kind: C.queueKind, priority: C.priority, ttl: C.waitLimit, now: t0)
  ok("queue: behind a normal card it waits (never interrupts)", fx2 == [.enqueue(next!)] && o == .wait(position: 1) && q.isActive("mail:a"))
  _ = q.enqueue(id: "rem:15", kind: "reminder", priority: .high, now: t0)
  let others = ([q.active].compactMap { $0 } + q.waiting).filter { $0.id != qid }.map { $0.priority }
  fx2 = g.gate(env: env0, urgentAhead: C.behindUrgent(others))
  ok("queue: an urgent card joining while it waits: dropped, out of the queue", answers(fx2) == ["dropped"] && has(fx2, .finishQueue(qid)) && !has(fx2, .hideNow))
  q.finish(qid, now: t0)
  ok("queue: the urgent card goes next", q.waiting.first?.id == "rem:15")
  // the wait limit
  var q2 = IslandQueueCore(); var g2 = C.Engine()
  _ = q2.enqueue(id: "mail:b", kind: "mail", priority: .normal, now: t0)
  _ = g2.receive(next!, env: env0, urgentAhead: false)
  _ = q2.enqueue(id: qid, kind: C.queueKind, priority: C.priority, ttl: C.waitLimit, now: t0)
  let st = q2.step(now: t0.addingTimeInterval(21), activeIsVisible: true)
  let fx3 = st.dropped.contains { $0.id == qid } ? g2.queueDropped(qid.replacingOccurrences(of: "intel:", with: "")) : []
  ok("queue: past its 20 s wait limit the queue drops it and the page hears dropped", answers(fx3) == ["dropped"] && g2.phase == .idle)
}

// ---------- 7. the card and its answers ----------
do {
  var g = C.Engine()
  ok("arrival: queued", g.receive(next!, env: env0, urgentAhead: false) == [.enqueue(next!)] && g.phase == .queued)
  ok("the same card again is one card", g.receive(next!, env: env0, urgentAhead: false).isEmpty)
  ok("its turn: out of the island with the morph", g.turn(next!.pid, env: env0) == [.openCard(next!, calm: false)])
  var fx = g.opened(next!.pid, ok: true)
  ok("on screen: answered shown, the card's 30 s starts", answers(fx) == ["shown"] && has(fx, .startTimer(30)) && g.phase == .card)
  fx = g.press(.yes, pid: next!.pid, env: env0, now: 1000)
  ok("Yes: answered yes, back into the island with the sound", answers(fx) == ["yes"] && has(fx, .close(sound: true)) && has(fx, .stopTimer))
  ok("a second press on the way back does nothing", g.press(.no, pid: next!.pid, env: env0, now: 1000).isEmpty && g.escape(env: env0).isEmpty)
  fx = g.closedBack(next!.pid, env: env0)
  ok("back in the island: the queue moves on, idle", fx == [.finishQueue(qid)] && g.phase == .idle)
}
do {
  var g = at(.card); var fx = g.press(.no, pid: next!.pid, env: env0, now: 0)
  ok("No: answered no, back with the sound", answers(fx) == ["no"] && has(fx, .close(sound: true)))
  g = at(.card); fx = g.escape(env: env0)
  ok("Escape on the card: answered escape", answers(fx) == ["escape"] && has(fx, .close(sound: true)))
  g = at(.card); fx = g.timedOut(next!.pid, env: env0)
  ok("its time ran out: answered timeout, back with no sound", answers(fx) == ["timeout"] && has(fx, .close(sound: false)))
  g = at(.card); fx = g.doubleClick(env: env0)
  ok("a double click never closes the card", fx.isEmpty && g.phase == .card)
}
do {
  var g = C.Engine()
  _ = g.receive(advice!, env: env0, urgentAhead: false); _ = g.turn(advice!.pid, env: env0); _ = g.opened(advice!.pid, ok: true)
  ok("advice only: Yes does nothing (there is no Yes)", g.press(.yes, pid: advice!.pid, env: env0, now: 0).isEmpty && g.phase == .card)
  ok("advice only: No still dismisses", answers(g.press(.no, pid: advice!.pid, env: env0, now: 0)) == ["no"])
}

// ---------- 8. the evidence view ----------
do {
  var g = at(.card)
  var fx = g.press(.how, pid: next!.pid, env: env0, now: 0)
  ok("how: answered how, the card goes back with no sound first", answers(fx) == ["how"] && has(fx, .close(sound: false)) && g.phase == .toEvidence)
  fx = g.closedBack(next!.pid, env: env0)
  ok("then the island grows into the evidence view", fx == [.openEvidence(next!, calm: false)] && g.phase == .openingEvidence)
  fx = g.opened(next!.pid, ok: true)
  ok("the evidence view up: no second shown, its 5 minute limit starts", answers(fx).isEmpty && has(fx, .startTimer(300)) && g.phase == .evidence)
  fx = g.press(.close, pid: next!.pid, env: env0, now: 0)
  ok("Close: answered evidenceClosed, back into the island with the sound", answers(fx) == ["evidenceClosed"] && has(fx, .close(sound: true)))
  ok("then the queue moves on", g.closedBack(next!.pid, env: env0) == [.finishQueue(qid)] && g.phase == .idle)
  g = at(.evidence); fx = g.escape(env: env0)
  ok("Escape on the evidence view: evidenceClosed", answers(fx) == ["evidenceClosed"])
  g = at(.evidence); fx = g.doubleClick(env: env0)
  ok("a double click on the evidence view: evidenceClosed", answers(fx) == ["evidenceClosed"])
  g = at(.evidence); fx = g.timedOut(next!.pid, env: env0)
  ok("the evidence view's limit: evidenceClosed, no sound", answers(fx) == ["evidenceClosed"] && has(fx, .close(sound: false)))
  g = at(.toEvidence); fx = g.escape(env: env0)
  ok("Escape while it is on its way to the evidence view: evidenceClosed, never opens", answers(fx) == ["evidenceClosed"] && g.phase == .closing
     && g.closedBack(next!.pid, env: env0) == [.finishQueue(qid)])
  g = at(.toEvidence); fx = g.closedBack(next!.pid, env: offEnv)
  ok("no visible island when the evidence view would open: dropped, nothing opens", answers(fx) == ["dropped"] && !fx.contains { if case .openEvidence = $0 { return true }; return false })
  g = at(.toEvidence); _ = g.closedBack(next!.pid, env: env0); fx = g.opened(next!.pid, ok: false)
  ok("the stage could not open the evidence view: dropped, the queue moves on", answers(fx) == ["dropped"] && has(fx, .finishQueue(qid)))
}

// ---------- 9. privacy at every stage of the morph (manager review) ----------
for (label, e) in [("1Password or Signal", protectedEnv), ("private mode", privateEnv)] {
  var g = at(.queued); var fx = g.turn(next!.pid, env: e)
  ok("\(label) at its turn: never opens, dropped, no log", answers(fx) == ["dropped"] && !fx.contains { if case .openCard = $0 { return true }; return false } && logs(fx).isEmpty)
  g = at(.card); fx = g.gate(env: e, urgentAhead: false)
  ok("\(label) on the card: hidden at once, dropped", has(fx, .hideNow) && answers(fx) == ["dropped"] && logs(fx).isEmpty)
  g = at(.toEvidence); fx = g.gate(env: e, urgentAhead: false)
  ok("\(label) during the morph to the evidence view: hidden at once, dropped", has(fx, .hideNow) && answers(fx) == ["dropped"])
  g = at(.toEvidence); fx = g.closedBack(next!.pid, env: e)
  ok("\(label) as the evidence view would open: never opens, dropped", answers(fx) == ["dropped"] && !fx.contains { if case .openEvidence = $0 { return true }; return false })
  g = at(.evidence); fx = g.gate(env: e, urgentAhead: false)
  ok("\(label) on the evidence view: hidden at once, dropped", has(fx, .hideNow) && answers(fx) == ["dropped"] && logs(fx).isEmpty)
  g = at(.closing); fx = g.gate(env: e, urgentAhead: false)
  ok("\(label) on the way back into the island: hidden at once, queue finished, no second answer", has(fx, .hideNow) && has(fx, .finishQueue(qid)) && answers(fx).isEmpty && g.phase == .idle)
  ok("\(label): the late landing after that does nothing", g.closedBack(next!.pid, env: env0).isEmpty)
  // a press at the moment a gate holds: the gate wins, no yes or how goes
  g = at(.card); fx = g.press(.yes, pid: next!.pid, env: e, now: 0)
  ok("\(label) at the moment of Yes: no yes, hidden at once, dropped", answers(fx) == ["dropped"] && has(fx, .hideNow) && g.gymYes == nil)
  g = at(.card); fx = g.press(.how, pid: next!.pid, env: e, now: 0)
  ok("\(label) at the moment of how: no how, no evidence view, dropped", answers(fx) == ["dropped"] && has(fx, .hideNow) && g.phase == .idle)
  g = at(.card); fx = g.escape(env: e)
  ok("\(label) at the moment of Escape: dropped (the gate wins)", answers(fx) == ["dropped"])
  g = at(.card); fx = g.timedOut(next!.pid, env: e)
  ok("\(label) when its time runs out: dropped", answers(fx) == ["dropped"])
}
for (label, e) in [("the screen locked", lockedEnv), ("the island off or hidden", offEnv), ("Do Not Disturb", held { $0.dndIsland = true })] {
  var g = at(.card)
  let fx = g.press(.yes, pid: next!.pid, env: e, now: 0)
  ok("\(label) at the moment of Yes: dropped, no yes", answers(fx) == ["dropped"])
}

// ---------- 10. cancel paths, stale pids, the account ----------
for p in phases {
  var g = at(p)
  let fx = g.cancel(nil)
  ok("intelCancel (any) in \(p): gone at once, no answer, no sound\(p == .queued ? "" : ", hidden")",
     answers(fx).isEmpty && has(fx, .finishQueue(qid)) && (p == .queued) != has(fx, .hideNow) && !fx.contains { if case .close = $0 { return true }; return false } && g.phase == .idle)
  g = at(p)
  ok("intelCancel for this pid in \(p): the same", answers(g.cancel(next!.pid)).isEmpty && g.phase == .idle)
  g = at(p)
  ok("intelCancel for another pid in \(p): nothing changes", g.cancel("zzz").isEmpty && g.phase == p)
  g = at(p)
  let v = g.vaultGone()
  ok("the vault locked, a sign out or another account in \(p): gone at once, no answer", answers(v).isEmpty && g.phase == .idle)
}
do {
  var g = at(.card); _ = g.cancel(nil)
  ok("a stale press after a cancel does nothing (no yes, no how)", g.press(.yes, pid: next!.pid, env: env0, now: 0).isEmpty
     && g.press(.how, pid: next!.pid, env: env0, now: 0).isEmpty && g.escape(env: env0).isEmpty)
  g = at(.card); _ = g.gate(env: privateEnv, urgentAhead: false)
  ok("a stale press after a gate closed it does nothing", g.press(.yes, pid: next!.pid, env: env0, now: 0).isEmpty
     && g.press(.no, pid: next!.pid, env: env0, now: 0).isEmpty && g.timedOut(next!.pid, env: env0).isEmpty)
  g = at(.card)
  ok("a press for another pid does nothing", g.press(.yes, pid: "zzz", env: env0, now: 0).isEmpty && g.phase == .card)
  ok("a stale open, time out or landing for another pid does nothing", g.opened("zzz", ok: true).isEmpty && g.timedOut("zzz", env: env0).isEmpty && g.closedBack("zzz", env: env0).isEmpty)
  var fx = g.receive(before!, env: env0, urgentAhead: false)
  ok("a second card while one is out: the new one is dropped (its own pid), the first untouched",
     answers(fx) == ["dropped"] && fx.contains(.answer(C.answer(pid: before!.pid, acct: before!.acct, act: .dropped))) && g.pid == next!.pid && g.phase == .card)
  fx = g.done("zzz", ok: true)
  ok("intelDone for another pid: nothing", fx.isEmpty && g.phase == .card)
  g = at(.closing)
  ok("intelDone while it goes back after Yes: the bounce back is left alone", g.done(next!.pid, ok: true).isEmpty && g.phase == .closing)
  g = at(.card); fx = g.done(next!.pid, ok: false)
  ok("intelDone for a card still up: it goes quietly, no answer", has(fx, .hideNow) && answers(fx).isEmpty && g.phase == .idle)
  g = at(.card); fx = g.stageGone(next!.pid)
  ok("the stage taken away by another part: dropped, the queue never sticks", answers(fx) == ["dropped"] && has(fx, .finishQueue(qid)))
  g = at(.closing); fx = g.stageGone(next!.pid)
  ok("the stage gone on the way back: the queue moves on, no second answer", answers(fx).isEmpty && has(fx, .finishQueue(qid)) && g.phase == .idle)
}

// ---------- 11. the gym Yes and intelGym ----------
do {
  func gymYes(at t: Double) -> C.Engine {
    var g = at(.queued, gym!); _ = g.turn(gym!.pid, env: env0); _ = g.opened(gym!.pid, ok: true)
    _ = g.press(.yes, pid: gym!.pid, env: env0, now: t); return g
  }
  var g = gymYes(at: 1000)
  ok("intelGym for the gym card just answered Yes opens Gym once", g.gym(gym!.pid, now: 3000, env: env0) && !g.gym(gym!.pid, now: 3100, env: env0))
  g = gymYes(at: 1000)
  ok("a late intelGym (past 60 s) opens nothing", !g.gym(gym!.pid, now: 1000 + 61_000, env: env0))
  g = gymYes(at: 1000)
  ok("intelGym for another pid opens nothing", !g.gym("abc", now: 2000, env: env0))
  g = gymYes(at: 1000)
  ok("intelGym with 1Password or Signal in front at that moment opens nothing (and the Yes is used up)",
     !g.gym(gym!.pid, now: 2000, env: protectedEnv) && !g.gym(gym!.pid, now: 2100, env: env0))
  g = gymYes(at: 1000)
  ok("intelGym with private mode or a locked screen opens nothing", !g.gym(gym!.pid, now: 2000, env: privateEnv))
  g = gymYes(at: 1000); _ = g.closedBack(gym!.pid, env: env0); _ = g.vaultGone()
  ok("intelGym after the vault locked or the account changed opens nothing", !g.gym(gym!.pid, now: 2000, env: env0))
  var h = at(.card); _ = h.press(.yes, pid: next!.pid, env: env0, now: 1000)
  ok("a Yes on a next card never allows Gym", !h.gym(next!.pid, now: 1500, env: env0))
  var never = C.Engine()
  ok("intelGym with no Yes at all opens nothing", !never.gym(gym!.pid, now: 0, env: env0))
}

// ---------- 12. Reduce Motion ----------
do {
  var g = at(.queued)
  ok("Reduce Motion: the card fades in place", g.turn(next!.pid, env: rm) == [.openCard(next!, calm: true)])
  g = at(.toEvidence)
  ok("Reduce Motion: the evidence view fades in too", g.closedBack(next!.pid, env: rm) == [.openEvidence(next!, calm: true)])
}

// ---------- 13. the looks ----------
let screen = CGRect(x: 0, y: 0, width: 1512, height: 982), isl = CGRect(x: 640, y: 950, width: 232, height: 32)
let size = C.cardSize(title: 18, line: 36, note: 15)
let cr = C.cardRect(island: isl, screen: screen, size: size)
ok("the card hangs just under the island, centred on it", cr.maxY == isl.minY - C.cardGap && abs(cr.midX - isl.midX) <= 0.5 && cr.width == C.cardWidth)
let edge = C.cardRect(island: CGRect(x: 1480, y: 950, width: 30, height: 30), screen: screen, size: size)
ok("near the screen's edge it stays on that screen", edge.maxX <= screen.maxX - 12 && edge.minX >= screen.minX)
let second = CGRect(x: 1512, y: 0, width: 1920, height: 1080)
let er = C.evidenceRect(screen: second)
ok("the evidence view is centred on the island's own screen", second.contains(er) && abs(er.midX - second.midX) <= 0.5 && abs(er.midY - second.midY) <= 0.5)
ok("the evidence view is at most 600 wide and 72 percent high", er.width <= 600 && er.height <= second.height * 0.72 + 0.5)
ok("the card's height grows with its words, within 150 to 420", C.cardSize(title: 18, line: 18, note: nil).height >= 150
   && C.cardSize(title: 60, line: 200, note: 60).height == 420 && size.height > C.cardSize(title: 18, line: 36, note: nil).height)

// ---------- 14. the stage kinds ----------
ok("Escape closes the card and the evidence view on the stage", CheckInCore.closesOnEsc(.intel) && CheckInCore.closesOnEsc(.intelEvidence))
ok("a double click closes only the evidence view", CheckInCore.closesOnDoubleClick(.intelEvidence, clicks: 2) && !CheckInCore.closesOnDoubleClick(.intel, clicks: 2)
   && !CheckInCore.closesOnDoubleClick(.intelEvidence, clicks: 1))
ok("the earlier kinds are unchanged", CheckInCore.closesOnDoubleClick(.progress, clicks: 2) && !CheckInCore.closesOnEsc(.bed) && !CheckInCore.closesOnDoubleClick(.bed, clicks: 2))

print("\(n - bad) passed, \(bad) failed")
exit(bad == 0 ? 0 : 1)
