// tests/reminders-group-test.sh: Master 1.90, Priority 1 alarms due at the same moment share one Mac card, as the phone rings them as one
// (Sources/RemMath.swift groupable, groupKey, arrange, groupAcks, reconcile), plus source reads of the real wiring in
// Sources/Reminders.swift. Fictional fixtures only (no real task names), no window, no sound, Master never started, nothing of the developer's read.
import Foundation
setvbuf(stdout, nil, _IONBF, 0)
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
let iso = ISO8601DateFormatter()
func tb(_ day: String, _ hm: String, _ s: Int = 0) -> Date { iso.date(from: "\(day)T\(hm):\(String(format: "%02d", s))+04:00")! }
let ms = { (d: Date) in (d.timeIntervalSince1970 * 1000).rounded() }

// A Priority 1 alarm as web core/duealerts.ts dueP1Items hands it to the Mac (ids are fictional but in its "p" + 11 format).
func p1(_ id: String, _ at: String = "23:10", _ until: String = "00:00", date: String = "2026-12-14", tz: String = "Asia/Dubai",
        done: String = "", snoozeUntil: Double = 0, stateAt: Double = 0) -> RemMath.Item {
  RemMath.item(["id": id, "pill": "Priority 1", "text": "50 mins left: Fictional \(id.suffix(2))", "at": at, "until": until, "days": [0, 1, 2, 3, 4, 5, 6],
                "tz": tz, "snooze": 5, "later": "Later", "yes": "I acknowledge", "word": "yes", "click": false, "sound": "alarm", "vol": 1,
                "task": "task-\(id)", "date": date, "open": "", "one": true, "ring": true, "done": done, "snoozeUntil": snoozeUntil, "stateAt": stateAt])!
}
func nag(_ id: String, _ at: String = "21:00", _ until: String = "00:00") -> RemMath.Item {
  RemMath.item(["id": id, "pill": "Due today", "text": "Fictional nag", "at": at, "until": until, "tz": "Asia/Dubai", "snooze": 15, "yes": "Done",
                "click": true, "task": "task-\(id)", "date": "2026-12-14", "open": "Open task"])!
}
// A user alarm (Settings, Alarms): 8 letter id, no one/ring on the Mac plan (web core/remind.ts remPlan).
func userAlarm(_ id: String) -> RemMath.Item {
  RemMath.item(["id": id, "pill": "Alarm", "text": "Alarm at 23:10", "at": "23:10", "until": "23:20", "tz": "Asia/Dubai", "snooze": 5, "yes": "Acknowledge", "click": true])!
}
let A = "pa0000000001", B = "pb0000000002", C = "pc0000000003", D = "pd0000000004", E = "pe0000000005", F = "pf0000000006"

// The check loop of Sources/Reminders.swift: wants per item (with shared card members counted as up), then arrange; plus the
// shared card's one typed yes (answerGroup) and an answer from another device coming in a plan. Cards and sound are bookkept.
struct Mac {
  var items: [RemMath.Item]
  var local: [String: (done: String, snoozeUntil: Double, at: Double)] = [:]
  var up: [String] = []
  var groups: [String: [String]] = [:]
  var opened: [String: Int] = [:]
  var sent: [[String: Any]] = []
  var ringId: String?
  var here = true, quiet = false, lull = false
  func state(_ i: RemMath.Item) -> (String, Double) { if let l = local[i.id], l.at > i.stateAt { return (l.done, l.snoozeUntil) }; return (i.done, i.snoozeUntil) }
  mutating func check(_ now: Date) {
    let shown = Set(up + up.flatMap { groups[$0] ?? [] })
    var want: [String] = []
    for i in items {
      let s = state(i)
      let st = RemMath.status(i, done: s.0, snoozeUntil: s.1, now: now)
      if RemMath.wants(i, st, isUp: shown.contains(i.id), here: here, quiet: quiet, lull: lull) { want.append(i.id) }
    }
    let r = RemMath.arrange(items, wanted: Set(want), up: up, groups: groups)
    groups = r.groups
    for id in up where !r.cards.contains(id) { if ringId == id { ringId = nil } }          // close(id): its ring goes with it
    for id in r.cards where !up.contains(id) {
      opened[id, default: 0] += 1
      let look = groups[id].flatMap { m in items.first { $0.id == m[0] } } ?? items.first { $0.id == id }
      if look?.ring == true { ringId = id }                                                  // open: play(item) with the card's id
    }
    up = r.cards
  }
  func members(_ gid: String) -> [String] { groups[gid] ?? [] }
  /// The page draws the card and posts these ids with the typed text.
  func drawn(_ gid: String) -> [String] { members(gid) }
  mutating func confirm(_ gid: String, typed: String, posted: [String], _ now: Date) -> Bool {
    let mem = members(gid).compactMap { id in items.first { $0.id == id } }
    guard let acks = RemMath.groupAcks(mem, posted: posted, typed: typed, now: now) else { return false }
    let at = ms(now)
    for a in acks {
      local[a.id] = (a.day, 0, at)
      sent.append(["type": "remAct", "id": a.id, "act": "done", "day": a.day, "at": at, "by": "mac"])
    }
    groups[gid] = nil; up.removeAll { $0 == gid }; if ringId == gid { ringId = nil }
    check(now)
    return true
  }
  mutating func plan(_ next: [RemMath.Item]) { items = next; for i in next { if let l = local[i.id], l.at <= i.stateAt { local[i.id] = nil } } }
}

// ---------- the rule ----------
ok("a Priority 1 alarm is groupable", RemMath.groupable(p1(A)))
ok("a due nag, a user alarm and an item without ring or one are not", !RemMath.groupable(nag("n0000000000a")) && !RemMath.groupable(userAlarm("ab12cd34"))
   && !RemMath.groupable(RemMath.item(["id": A, "one": true])!) && !RemMath.groupable(RemMath.item(["id": A, "ring": true])!))
ok("an alarm id that is not a worked out P1 id is not groupable", !RemMath.groupable(RemMath.item(["id": "pa000001", "one": true, "ring": true])!))
ok("the key is day, time and zone", RemMath.groupKey(p1(A)) == RemMath.groupKey(p1(B)) && RemMath.groupKey(p1(A)) != RemMath.groupKey(p1(B, "23:11"))
   && RemMath.groupKey(p1(A)) != RemMath.groupKey(p1(B, date: "2026-12-15")) && RemMath.groupKey(p1(A)) != RemMath.groupKey(p1(B, tz: "Europe/London")))
ok("a shared card's id is never an item id", RemMath.groupId(A).count == 13 && RemMath.item(["id": RemMath.groupId(A)]) != nil && !RemMath.isP1Id(RemMath.groupId(A)))

// ---------- four together ----------
var four = Mac(items: [p1(A), p1(B), p1(C), p1(D)])
four.check(tb("2026-12-14", "23:10", 30))
let g = RemMath.groupId(A)
ok("four same-time P1 alarms: ONE card", four.up == [g] && four.opened == [g: 1])
ok("it shows all four, in the list's order", four.members(g) == [A, B, C, D])
ok("its ring is the card's own, once", four.ringId == g)
for t in ["23:11", "23:20", "23:40"] { four.check(tb("2026-12-14", t)) }
ok("later checks keep the one card without opening it again", four.up == [g] && four.opened[g] == 1 && four.members(g) == [A, B, C, D])
ok("a wrong word acknowledges nothing", !four.confirm(g, typed: "no", posted: four.drawn(g), tb("2026-12-14", "23:41")) && four.sent.isEmpty && four.up == [g])
ok("yes typed once: true", four.confirm(g, typed: " YES ", posted: four.drawn(g), tb("2026-12-14", "23:41")))
ok("one remAct done per task shown, each its own id", four.sent.map { $0["id"] as! String } == [A, B, C, D])
ok("each with its own day and the usual keys only", four.sent.allSatisfy { Set($0.keys) == ["type", "id", "act", "day", "at", "by"]
   && $0["act"] as! String == "done" && $0["day"] as! String == "2026-12-14" && $0["by"] as! String == "mac" && $0["type"] as! String == "remAct" })
ok("the card is gone, its ring stopped, nothing comes back", four.up.isEmpty && four.ringId == nil)
for t in ["23:42", "23:50", "23:59"] { four.check(tb("2026-12-14", t)) }
ok("no task reopens after the one yes", four.up.isEmpty && four.opened.count == 1)
// The page's plan then carries the four answers (applyAct): local goes, the state stays done.
four.plan([A, B, C, D].map { p1($0, done: "2026-12-14", stateAt: ms(tb("2026-12-14", "23:41"))) })
four.check(tb("2026-12-14", "23:55"))
ok("with the answers in the plan: still nothing up", four.up.isEmpty && four.local.isEmpty)
// The answer just after midnight (window over, card still up) is for the alarm's day, as a single card's.
var late = Mac(items: [p1(A), p1(B)])
late.check(tb("2026-12-14", "23:30"))
_ = late.confirm(RemMath.groupId(A), typed: "yes", posted: [A, B], tb("2026-12-15", "00:05"))
ok("an answer past midnight is for the alarm's day", late.sent.map { $0["day"] as! String } == ["2026-12-14", "2026-12-14"])

// ---------- one alone: the card as before ----------
var one = Mac(items: [p1(A)])
one.check(tb("2026-12-14", "23:10", 30))
ok("one P1 alarm: its own card, its own id, no shared card", one.up == [A] && one.groups.isEmpty && one.ringId == A)

// ---------- a fifth after the card is up ----------
var fifth = Mac(items: [p1(A), p1(B), p1(C), p1(D)])
fifth.check(tb("2026-12-14", "23:10", 30))
fifth.plan([p1(A), p1(B), p1(C), p1(D), p1(E)])   // a fifth task became Priority 1 with the same ring moment
fifth.check(tb("2026-12-14", "23:12"))
ok("a fifth with the same moment after display: its own card", fifth.up == [g, E] && fifth.members(g) == [A, B, C, D])
_ = fifth.confirm(g, typed: "yes", posted: fifth.drawn(g), tb("2026-12-14", "23:13"))
ok("the shared yes never answers the fifth", !fifth.sent.contains { $0["id"] as! String == E } && fifth.sent.count == 4)
ok("the fifth stays up for its own yes", fifth.up == [E])
var twoNew = Mac(items: [p1(A), p1(B)])
twoNew.check(tb("2026-12-14", "23:10", 30))
twoNew.plan([p1(A), p1(B), p1(E), p1(F)])
twoNew.check(tb("2026-12-14", "23:12"))
ok("two newcomers with one moment: a new shared card of just them", twoNew.up == [RemMath.groupId(A), RemMath.groupId(E)]
   && twoNew.members(RemMath.groupId(A)) == [A, B] && twoNew.members(RemMath.groupId(E)) == [E, F])

// ---------- mixed kinds and moments ----------
var mixed = Mac(items: [nag("n0000000000a", "21:00", "00:00"), p1(A), userAlarm("ab12cd34"), p1(B), p1(C, "23:15"), p1(D, date: "2026-12-15", tz: "Asia/Dubai")])
mixed.check(tb("2026-12-14", "23:16"))
ok("only same-moment P1 alarms share; the nag, the user alarm and another moment keep their cards",
   mixed.up == ["n0000000000a", g, "ab12cd34", C] && mixed.members(g) == [A, B])
ok("the nag and the user alarm are never in a shared card", !mixed.groups.values.joined().contains("n0000000000a") && !mixed.groups.values.joined().contains("ab12cd34"))
_ = mixed.confirm(g, typed: "yes", posted: mixed.drawn(g), tb("2026-12-14", "23:17"))
ok("the shared yes leaves the other kinds up and unanswered", mixed.up == ["n0000000000a", "ab12cd34", C] && mixed.sent.count == 2)

// ---------- snooze ----------
var sn = Mac(items: [nag("n0000000000a"), nag("n0000000000b")])
sn.check(tb("2026-12-14", "21:01"))
ok("two nags with one window: two cards as before", sn.up == ["n0000000000a", "n0000000000b"] && sn.groups.isEmpty)
sn.local["n0000000000a"] = ("", ms(tb("2026-12-14", "21:17")), ms(tb("2026-12-14", "21:02")))
sn.check(tb("2026-12-14", "21:03"))
ok("a nag's snooze as before: away, back after it", sn.up == ["n0000000000b"])
sn.check(tb("2026-12-14", "21:18"))
ok("back after its 15 minutes", sn.up == ["n0000000000a", "n0000000000b"])
var psn = Mac(items: [p1(A), p1(B), p1(C)])
psn.check(tb("2026-12-14", "23:10", 30))
psn.plan([p1(A), p1(B, snoozeUntil: ms(tb("2026-12-14", "23:20")), stateAt: ms(tb("2026-12-14", "23:15"))), p1(C)])
psn.check(tb("2026-12-14", "23:15", 10))
ok("a member snoozed elsewhere leaves the card", psn.members(g) == [A, C] && psn.up == [g])
let gotSnoozed = psn.confirm(g, typed: "yes", posted: [A, B, C], tb("2026-12-14", "23:16"))   // posted before the redraw
ok("and is not answered by the shared yes", gotSnoozed && psn.sent.map { $0["id"] as! String } == [A, C])
psn.check(tb("2026-12-14", "23:21"))
ok("after its snooze it comes back on its own card", psn.up == [B] && psn.groups.isEmpty)

// ---------- answered on the phone between open and confirm ----------
var ph = Mac(items: [p1(A), p1(B), p1(C), p1(D)])
ph.check(tb("2026-12-14", "23:10", 30))
let drawnBefore = ph.drawn(g)
ph.plan([p1(A), p1(B, done: "2026-12-14", stateAt: ms(tb("2026-12-14", "23:12"))), p1(C), p1(D)])
ph.check(tb("2026-12-14", "23:12", 5))
ok("a member answered on the phone leaves the card", ph.members(g) == [A, C, D] && ph.up == [g] && ph.opened[g] == 1)
ok("the card's ring goes on (not restarted)", ph.ringId == g && ph.opened[g] == 1)
_ = ph.confirm(g, typed: "yes", posted: drawnBefore, tb("2026-12-14", "23:13"))
ok("the yes typed on the old drawing does not answer it again", ph.sent.map { $0["id"] as! String } == [A, C, D])
ph.check(tb("2026-12-14", "23:14"))
ok("and it never comes back", ph.up.isEmpty)

// ---------- the last member leaves without a confirm ----------
var gone = Mac(items: [p1(A), p1(B)])
gone.check(tb("2026-12-14", "23:10", 30))
let ga = RemMath.groupId(A)
gone.plan([p1(A, done: "2026-12-14", stateAt: ms(tb("2026-12-14", "23:11"))), p1(B)])
gone.check(tb("2026-12-14", "23:11", 5))
ok("one member left: the card keeps its id, one task", gone.up == [ga] && gone.members(ga) == [B] && gone.ringId == ga)
gone.plan([p1(A, done: "2026-12-14", stateAt: ms(tb("2026-12-14", "23:11"))), p1(B, done: "2026-12-14", stateAt: ms(tb("2026-12-14", "23:12")))])
gone.check(tb("2026-12-14", "23:12", 5))
ok("the last member answered elsewhere: the card closes and its ring stops", gone.up.isEmpty && gone.ringId == nil && gone.groups.isEmpty && gone.sent.isEmpty)
var drop = Mac(items: [p1(A), p1(B)])
drop.check(tb("2026-12-14", "23:10", 30))
drop.plan([])   // both tasks ticked or no longer Priority 1: gone from the plan
drop.check(tb("2026-12-14", "23:11"))
ok("members gone from the plan: the card closes and its ring stops", drop.up.isEmpty && drop.ringId == nil)

// ---------- quiet gates and Lullaby ----------
var lq = Mac(items: [nag("n0000000000a"), p1(A), p1(B)])
lq.lull = true
lq.check(tb("2026-12-14", "23:10", 30))
ok("Lullaby: the nag waits, the P1 alarms share their card as before (the alarm is not held, d4757c8)", lq.up == [g] && lq.members(g) == [A, B])
lq.lull = false
lq.check(tb("2026-12-14", "23:11"))
ok("Lullaby over: the nag comes, the shared card stays as it is", lq.up == ["n0000000000a", g] && lq.opened[g] == 1)
lq.quiet = true
lq.check(tb("2026-12-14", "23:12"))
ok("a meeting or DND: every card steps aside, the ring with it", lq.up.isEmpty && lq.ringId == nil)
lq.quiet = false
lq.check(tb("2026-12-14", "23:30"))
ok("after it: one shared card again, formed afresh", lq.up == ["n0000000000a", g] && lq.opened[g] == 2 && lq.members(g) == [A, B])
var away = Mac(items: [p1(A), p1(B)])
away.here = false
away.check(tb("2026-12-14", "23:10", 30))
ok("away from the Mac: nothing opens", away.up.isEmpty)
away.here = true
away.check(tb("2026-12-14", "23:30"))
ok("back: one shared card", away.up == [g])
away.here = false
away.check(tb("2026-12-14", "23:40"))
ok("once up, it stays while away", away.up == [g])

// ---------- typed confirmation once ----------
ok("groupAcks: nil for a wrong word", RemMath.groupAcks([p1(A), p1(B)], posted: [A, B], typed: "yess", now: tb("2026-12-14", "23:20")) == nil)
ok("groupAcks: only the posted ids", RemMath.groupAcks([p1(A), p1(B), p1(C)], posted: [B], typed: "yes", now: tb("2026-12-14", "23:20"))!.map(\.id) == [B])
ok("groupAcks: posted ids not on the card are ignored", RemMath.groupAcks([p1(A)], posted: [A, E], typed: "yes", now: tb("2026-12-14", "23:20"))!.map(\.id) == [A])
ok("groupAcks: none posted, none answered", RemMath.groupAcks([p1(A)], posted: [], typed: "yes", now: tb("2026-12-14", "23:20"))!.isEmpty)
var twice = Mac(items: [p1(A), p1(B), p1(C), p1(D)])
twice.check(tb("2026-12-14", "23:10", 30))
_ = twice.confirm(g, typed: "yes", posted: twice.drawn(g), tb("2026-12-14", "23:11"))
ok("a second confirm on the gone card answers nothing", !twice.confirm(g, typed: "yes", posted: [A, B, C, D], tb("2026-12-14", "23:11", 5)) || twice.sent.count == 4)
ok("so four answers in all, from one typed yes", twice.sent.count == 4)

// ---------- stale snapshot replay (reconcile) ----------
let t1 = ms(tb("2026-12-14", "23:12")), now0 = ms(tb("2026-12-14", "23:13"))
var marks: [String: RemMath.Mark] = [:]
var r = RemMath.reconcile([p1(A, done: "2026-12-14", stateAt: t1), p1(B)], marks: marks, local: [:], now: now0)
marks = r.marks
ok("a plan's answer is marked", marks[A]?.at == t1 && marks[A]?.done == "2026-12-14" && marks[B] == nil)
r = RemMath.reconcile([p1(A), p1(B)], marks: marks, local: [:], now: now0 + 1000)   // an older plan replayed
ok("an older plan for an answered alarm takes the newest answer", r.items[0].done == "2026-12-14" && r.items[0].stateAt == t1)
ok("and its card does not come back", RemMath.status(r.items[0], done: r.items[0].done, snoozeUntil: 0, now: tb("2026-12-14", "23:14")) == .done)
r = RemMath.reconcile([p1(A, done: "", snoozeUntil: 0, stateAt: t1 + 5000)], marks: marks, local: [:], now: now0 + 2000)
ok("a newer plan state wins over the mark", r.items[0].done == "" && r.marks[A]?.at == t1 + 5000)
// The Mac's own answer, then a plan without the alarm (local forgotten), then an old plan with it again.
let own = ["pa0000000001": RemMath.Mark(done: "2026-12-14", snoozeUntil: 0, at: t1)]
r = RemMath.reconcile([], marks: [:], local: own, now: now0)
ok("this Mac's answer for an alarm that left the plan is kept as its mark", r.marks[A]?.at == t1)
r = RemMath.reconcile([p1(A)], marks: r.marks, local: [:], now: now0 + 60_000)
ok("the alarm replayed without its answer stays answered", r.items[0].done == "2026-12-14")
ok("own answers still in the plan are left to local (no mark from them)", RemMath.reconcile([p1(A)], marks: [:], local: own, now: now0).marks.isEmpty)
ok("nags and user alarms are never touched", RemMath.reconcile([nag("n0000000000a"), userAlarm("ab12cd34")], marks: ["n0000000000a": RemMath.Mark(done: "2026-12-14", at: t1)],
   local: [:], now: now0).items == [nag("n0000000000a"), userAlarm("ab12cd34")])
// The full loop: answered on the phone, a stale plan replayed, the Mac never reopens or rings it.
var st = Mac(items: [p1(A), p1(B)])
st.check(tb("2026-12-14", "23:10", 30))
var mk: [String: RemMath.Mark] = [:]
func feed(_ m: inout Mac, _ next: [RemMath.Item], _ at: Date) {
  let lo = m.local.mapValues { RemMath.Mark(done: $0.done, snoozeUntil: $0.snoozeUntil, at: $0.at) }
  let x = RemMath.reconcile(next, marks: mk, local: lo, now: ms(at)); mk = x.marks; m.plan(x.items)
}
feed(&st, [p1(A, done: "2026-12-14", stateAt: t1), p1(B, done: "2026-12-14", stateAt: t1)], tb("2026-12-14", "23:12", 10))
st.check(tb("2026-12-14", "23:12", 15))
ok("answered on the phone: the card closes", st.up.isEmpty && st.ringId == nil)
feed(&st, [p1(A), p1(B)], tb("2026-12-14", "23:13"))   // a replayed older plan
st.check(tb("2026-12-14", "23:13", 5))
ok("a stale replay never reopens or rings it", st.up.isEmpty && st.opened.values.reduce(0, +) == 1 && st.ringId == nil)
feed(&st, [], tb("2026-12-14", "23:14")); feed(&st, [p1(A), p1(B)], tb("2026-12-14", "23:15"))
st.check(tb("2026-12-14", "23:15", 5))
ok("nor after the alarms left a plan in between", st.up.isEmpty)
// Pruning.
let day = 24 * 3_600_000.0
var pm: [String: RemMath.Mark] = [A: .init(done: "2026-12-12", at: 1, seen: now0 - 3 * day), B: .init(done: "2026-12-12", at: 1, seen: now0 - 3 * day),
                                  C: .init(done: "2026-12-14", at: 1, seen: now0 - day)]
r = RemMath.reconcile([p1(A, date: "2026-12-12")], marks: pm, local: [:], now: now0)
ok("a mark not seen for 48 hours goes; one in the plan never does; a recent one stays", r.marks[A] != nil && r.marks[B] == nil && r.marks[C] != nil)
pm = [:]
for k in 0..<130 { pm[String(format: "p%011d", k)] = .init(done: "2026-12-14", at: 1, seen: now0 - Double(130 - k) * 1000) }
let keepIds = [String(format: "p%011d", 0), String(format: "p%011d", 1)]   // the two oldest, but in the plan
r = RemMath.reconcile(keepIds.map { p1($0) }, marks: pm, local: [:], now: now0)
ok("at most 120 marks, the oldest go first", r.marks.count == 120)
ok("a mark for an id still in the plan is never dropped by the cap", keepIds.allSatisfy { r.marks[$0] != nil } && r.marks[String(format: "p%011d", 2)] == nil)

// ---------- the real wiring (source reads) ----------
let root = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
func src(_ f: String) -> String { (try? String(contentsOfFile: "\(root)/Sources/\(f)", encoding: .utf8)) ?? "" }
let rem = src("Reminders.swift")
func body(_ sig: String, _ len: Int = 2600) -> String { rem.range(of: sig).map { String(rem[$0.lowerBound...].prefix(len)) } ?? "" }
let chk = body("func check() {", 1900)
ok("check() counts shared card members as up and arranges the cards", chk.contains("let shown = shownIds()")
   && chk.contains("RemMath.wants(i, st, isUp: shown.contains(i.id), here: here, quiet: quiet, lull: lull)") && chk.contains("want = arrangeCards(want)"))
ok("check() closes cards not wanted (a shared card that lost its last member) before opening new ones",
   chk.range(of: "for id in up where !want.contains(id) { close(id) }")!.lowerBound < chk.range(of: "for id in want where !up.contains(id) { open(id) }")!.lowerBound)
ok("close() stops the card's ring", rem.contains("if ringId == id ||"))
ok("a shared card rings under its own id (its look is a member with the card's id)", body("private func groupItem(").contains("i.id = gid")
   && rem.contains("ringId = i.id"))
ok("arrangeCards uses RemMath.arrange and redraws without a fresh open (no second ring)", body("private func arrangeCards(").contains("RemMath.arrange(items, wanted: Set(want), up: up, groups: groups)")
   && body("private func arrangeCards(").contains("c.item = i; show(c) }") && !body("private func arrangeCards(", 900).contains("play("))
let ag = body("private func answerGroup(", 1100)
ok("the typed yes on a shared card goes to answerGroup with the ids it drew", rem.contains("if groups[c.id] != nil { answerGroup(c, typed: typed, posted: msg[\"ids\"]); return }"))
ok("answerGroup: RemMath.groupAcks, wrong word only shakes the box", ag.contains("RemMath.groupAcks(members, posted: ids, typed: typed, now: clock())") && ag.contains("window.__fu.wrong()"))
ok("answerGroup: this Mac's own answer per alarm, then the usual send per alarm", ag.contains("local[a.id] = Local(done: a.day, at: at)") && ag.contains("send(a.id, l)") && ag.contains("save()"))
ok("answerGroup closes the card and checks again (members it did not show get their own card)", ag.contains("close(c.id)") && ag.contains("check()"))
ok("the remAct shape is unchanged", rem.contains("var m: [String: Any] = [\"type\": \"remAct\", \"id\": id, \"at\": l.at, \"by\": \"mac\"]"))
ok("setPlan reconciles the plan's P1 alarms first", rem.contains("let next = reconcileP1(RemMath.items(plan))"))
ok("rem.p1seen is never read or written in a test copy", body("private func loadP1Seen()", 400).contains("guard testDir == nil else { p1Seen = [:]; return }")
   && body("private func saveP1Seen()", 300).contains("guard testDir == nil,") && rem.components(separatedBy: "\"rem.p1seen\"").count == 3)
ok("the card page posts the ids it drew with every confirm", rem.components(separatedBy: "post({ type: 'confirm', ids, text:").count == 4
   && !rem.contains("post({ type: 'confirm', text:"))
ok("the card page draws the rows as plain text", rem.contains("li.textContent = w") && rem.contains("$('q').textContent = o.head") && rem.contains("<ul id=\"ls\"></ul>"))
ok("the headline is the phone's words", rem.contains("\"\\(rows.count) unfinished tasks\""))
ok("show() hands the card its ids and rows", rem.contains("\"o\": groupArgs(c.id).merging([\"pill\": i.pill,"))
ok("no new timer or sleep in Reminders", rem.components(separatedBy: "Timer(timeInterval:").count == 2 && !rem.contains("Thread.sleep") && !rem.contains("usleep("))
ok("single card answers are unchanged", body("private func answer(_ id: String, done: Bool)", 700).contains("guard let i = items.first(where: { $0.id == id }) else { return }")
   && body("private func answer(_ id: String, done: Bool)", 700).contains("if done { l.done = RemMath.cycleDay(i, now: now) }"))

print("\n\(n - bad) of \(n) passed")
if bad > 0 { exit(1) }
