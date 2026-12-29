// Run: bash tests/daycount-test.sh
import Foundation

var pass = 0, fail = 0
func ok(_ name: String, _ cond: Bool) { if cond { pass += 1 } else { fail += 1; print("FAIL \(name)") } }

let end: Double = 1_795_000_000_000
// the island state's day part
ok("day: end, zero, p1, lively, colour", DayIn.from(["end": end, "zero": true, "p1": end + 5, "lively": false, "color": "#ABCDEF"]) == DayIn(end: end, zero: true, p1: end + 5, lively: false, color: "#abcdef"))
ok("day: nothing to show is nil", DayIn.from(["end": NSNull(), "p1": NSNull()]) == nil && DayIn.from(nil) == nil)
ok("day: nonsense times are dropped", DayIn.from(["end": 12, "p1": end]) == DayIn(end: nil, zero: false, p1: end, lively: true, color: nil))
ok("day: zero without an end is not zero", DayIn.from(["zero": true, "p1": end])?.zero == false)
ok("day: a bad colour is the island's own", DayIn.from(["end": end, "color": "red"])?.color == nil)

// the cards
let key = "2026-11-19T08:00:00.000Z"
let e = DayCard.from(["kind": "end", "key": key, "title": "End day now?", "yes": "Yes", "snooze": "Give me 15 more mins"])
ok("card: End day now?", e?.kind == .end && e?.title == "End day now?" && e?.snooze == "Give me 15 more mins")
ok("card: a reminder needs its end", DayCard.from(["kind": "rem", "key": key, "title": "You have 3h left"]) == nil)
ok("card: a reminder", DayCard.from(["kind": "rem", "key": key, "title": "x", "end": end, "ack": "Acknowledged"])?.end == end)
ok("card: a bad key or kind is no card", DayCard.from(["kind": "end", "key": "javascript:1"]) == nil && DayCard.from(["kind": "x", "key": key]) == nil)
ok("card: missing words take the defaults", DayCard.from(["kind": "end", "key": key])?.yes == "Yes" && DayCard.from(["kind": "end", "key": key])?.title == "End day now?")
ok("card: the same card again changes nothing", e!.same(DayCard.from(["kind": "end", "key": key, "title": "other"])))
let closing = DayCard.from(["kind": "end", "key": key, "confirmsClose": true, "closing": true, "note": "Ending your day…"])
ok("card: a modern close can send progress without recreating the question",
   closing?.confirmsClose == true && closing?.closing == true && closing?.note == "Ending your day…" && e!.same(closing))
let legacy = DayCard.from(["kind": "end", "key": key, "closing": true, "note": "Not a reply-capable card"])
ok("card: an older page keeps its existing answer behavior", legacy?.confirmsClose == false && legacy?.closing == false && legacy?.note == nil)

// answers
ok("answer: Yes", DayCore.answer(e!, "yes")! == ("dayEnd", "yes|\(key)"))
ok("answer: 15 more mins", DayCore.answer(e!, "snooze")! == ("dayEnd", "snooze|\(key)"))
ok("answer: Esc on End day now? is 15 more mins", DayCore.answer(e!, "esc")! == ("dayEnd", "snooze|\(key)"))
let r = DayCard.from(["kind": "rem", "key": key, "title": "x", "end": end])!
ok("answer: Acknowledged and Esc on a reminder", DayCore.answer(r, "ack")! == ("dayRem", key) && DayCore.answer(r, "esc")! == ("dayRem", key))
ok("answer: Yes is not a reminder's", DayCore.answer(r, "yes") == nil)

// words, stages, holds
ok("words: 4h 12m, 3h, 35m, 45s", DayCore.leftWords(4 * 3_600_000 + 12 * 60_000) == "4h 12m" && DayCore.leftWords(3 * 3_600_000) == "3h" && DayCore.leftWords(35 * 60_000) == "35m" && DayCore.leftWords(45_000) == "45s")
ok("words: You have 2h 50m left", DayCore.remindTitle(2 * 3_600_000 + 50 * 60_000) == "You have 2h 50m left")
ok("stages", DayCore.stage(2 * 3_600_000, zero: false) == 0 && DayCore.stage(3_600_000, zero: false) == 1 && DayCore.stage(15 * 60_000, zero: false) == 2 && DayCore.stage(3 * 60_000, zero: false) == 3 && DayCore.stage(9e9, zero: true) == 3)
ok("held under Sentry mode or the Sleep mode screen", DayCore.held(sentry: true, sleepScreen: false) && DayCore.held(sentry: false, sleepScreen: true) && !DayCore.held(sentry: false, sleepScreen: false))
ok("island off: a stand-in island", DayCore.needsStandIn(islandOnScreen: false) && !DayCore.needsStandIn(islandOnScreen: true))
ok("no dashes in the words", ![DayCore.wEnd, DayCore.wYes, DayCore.wSnooze, DayCore.wAck, DayCore.wMissed].contains { $0.contains("\u{2013}") || $0.contains("\u{2014}") })

// Master 1.91: how long the snooze is (DaySnoozeCore)
let pickMsg: [String: Any] = ["min": 5, "max": 240, "step": 5]
let pc = DayCard.from(["kind": "end", "key": key, "title": "End day now?", "snooze": "Give me 15 more mins", "pick": pickMsg, "sid": "abc123"])!
let pk = pc.pick!
ok("pick: a 1.91 page's card has its range and session", pk == DaySnoozePick(min: 5, max: 240) && pc.sid == "abc123")
ok("pick: no session or no range is an older card (fixed 15)",
   DayCard.from(["kind": "end", "key": key, "pick": pickMsg])?.pick == nil && DayCard.from(["kind": "end", "key": key, "sid": "abc"])?.pick == nil)
ok("pick: a range off the 5 minute steps, past 4 hours, or without 15 is refused",
   DaySnoozePick.from(["min": 5, "max": 240, "step": 1]) == nil && DaySnoozePick.from(["min": 5, "max": 245, "step": 5]) == nil
   && DaySnoozePick.from(["min": 20, "max": 120, "step": 5]) == nil && DaySnoozePick.from(["min": 7, "max": 120, "step": 5]) == nil
   && DaySnoozePick.from(["min": 5.5, "max": 120, "step": 5]) == nil && DaySnoozePick.from(["min": 0, "max": 120, "step": 5]) == nil)
ok("pick: the page's card id (session and showing) is taken as it is", DayCard.from(["kind": "end", "key": key, "pick": pickMsg, "sid": "0a1b2c3d4e5f607182-12"])?.sid == "0a1b2c3d4e5f607182-12")
ok("pick: a reminder never has one", DayCard.from(["kind": "rem", "key": key, "title": "x", "end": end, "pick": pickMsg, "sid": "abc"])?.pick == nil)
ok("pick: a bad session id is no pick", DayCard.from(["kind": "end", "key": key, "pick": pickMsg, "sid": "a|b"])?.pick == nil
   && DayCard.from(["kind": "end", "key": key, "pick": pickMsg, "sid": String(repeating: "a", count: 65)])?.pick == nil)

var st = DaySnoozeCore.forCard(DaySnoozeState(), card: pc, refresh: false)
ok("snooze: starts at 15", st.mins == 15)
ok("snooze: click at the start sends 15", DaySnoozeCore.step(&st, .click, pick: pk) == 15 && DayCore.answer(pc, "snooze", mins: 15)! == ("dayEnd", "snooze|\(key)|15|abc123"))
for _ in 0..<21 { _ = DaySnoozeCore.step(&st, .scroll(dy: 1, precise: false, momentum: false), pick: pk) }
ok("snooze: 21 wheel notches up is 120", st.mins == 120)
ok("snooze: click at 120 sends 120", DaySnoozeCore.step(&st, .click, pick: pk) == 120 && DayCore.answer(pc, "snooze", mins: 120)! == ("dayEnd", "snooze|\(key)|120|abc123"))
for _ in 0..<200 { _ = DaySnoozeCore.step(&st, .scroll(dy: 9, precise: false, momentum: false), pick: pk) }
ok("snooze: clamps at 4 hours", st.mins == 240)
ok("snooze: one notch back from the top is 235 at once (nothing stored past the end)",
   DaySnoozeCore.step(&st, .scroll(dy: -1, precise: false, momentum: false), pick: pk) == nil && st.mins == 235)
for _ in 0..<200 { _ = DaySnoozeCore.step(&st, .arrow(up: false), pick: pk) }
ok("snooze: clamps at 5 minutes", st.mins == 5)
_ = DaySnoozeCore.step(&st, .arrow(up: true), pick: pk)
ok("snooze: an arrow up from 5 is 10", st.mins == 10)
ok("snooze: the answer never leaves the range", DayCore.answer(pc, "snooze", mins: 999)! == ("dayEnd", "snooze|\(key)|240|abc123")
   && DayCore.answer(pc, "snooze", mins: 1)! == ("dayEnd", "snooze|\(key)|5|abc123") && DayCore.answer(pc, "snooze", mins: 22)! == ("dayEnd", "snooze|\(key)|20|abc123"))

// precise scrolling: small moves add up to one step; a big move is one step, never a jump; the glide after is ignored
var tp = DaySnoozeCore.forCard(DaySnoozeState(), card: pc, refresh: false)
var stepsSeen: [Int] = []
for _ in 0..<5 { _ = DaySnoozeCore.step(&tp, .scroll(dy: 3, precise: true, momentum: false), pick: pk); stepsSeen.append(tp.mins) }
ok("precise: five 3 point moves (15) are not yet a step", stepsSeen.allSatisfy { $0 == 15 })
_ = DaySnoozeCore.step(&tp, .scroll(dy: 3, precise: true, momentum: false), pick: pk)
ok("precise: the sixth (18 points) is one step, to 20", tp.mins == 20 && tp.sum == 0)
_ = DaySnoozeCore.step(&tp, .scroll(dy: 400, precise: true, momentum: false), pick: pk)
ok("precise: a 400 point flick is one step, not a jump", tp.mins == 25)
for _ in 0..<50 { _ = DaySnoozeCore.step(&tp, .scroll(dy: 40, precise: true, momentum: true), pick: pk) }
ok("precise: the glide after the fingers lift changes nothing", tp.mins == 25)
_ = DaySnoozeCore.step(&tp, .scroll(dy: 10, precise: true, momentum: false), pick: pk)
_ = DaySnoozeCore.step(&tp, .scroll(dy: -10, precise: true, momentum: false), pick: pk)
ok("precise: turning round starts again (10 up then 10 down is no step)", tp.mins == 25 && tp.sum == -10)
_ = DaySnoozeCore.step(&tp, .scroll(dy: .nan, precise: true, momentum: false), pick: pk)
ok("precise: a broken delta is ignored", tp.mins == 25)

// scrolling never snoozes
var nc = DaySnoozeCore.forCard(DaySnoozeState(), card: pc, refresh: false)
var commits = 0
for i in 0..<300 {
  let inputs: [DaySnoozeInput] = [.scroll(dy: Double(i % 7) - 3, precise: i % 2 == 0, momentum: i % 5 == 0), .arrow(up: i % 3 == 0)]
  for x in inputs where DaySnoozeCore.step(&nc, x, pick: pk) != nil { commits += 1 }
}
ok("no accidental commit: 600 scrolls and VoiceOver adjusts answer nothing", commits == 0)
ok("Escape is still 15, whatever is shown", DaySnoozeCore.step(&nc, .esc, pick: pk) == 15 && DayCore.answer(pc, "esc", mins: 200)! == ("dayEnd", "snooze|\(key)|15|abc123"))

// keeping the choice
var kc = DaySnoozeCore.forCard(DaySnoozeState(), card: pc, refresh: false)
for _ in 0..<3 { _ = DaySnoozeCore.step(&kc, .arrow(up: true), pick: pk) }
ok("keep: the same card refreshed keeps 30", DaySnoozeCore.forCard(kc, card: pc, refresh: true).mins == 30)
var nextKey = pc; nextKey.key = "2026-11-20T08:00:00.000Z"
ok("keep: a new end of day starts at 15", DaySnoozeCore.forCard(kc, card: nextKey, refresh: true).mins == 15)
var otherSid = pc; otherSid.sid = "zzz999"
ok("keep: another unlock or account starts at 15", DaySnoozeCore.forCard(kc, card: otherSid, refresh: true).mins == 15)
ok("keep: the same card shown afresh starts at 15", DaySnoozeCore.forCard(kc, card: pc, refresh: false).mins == 15)
var narrow = pc; narrow.pick = DaySnoozePick(min: 5, max: 20)
ok("keep: a narrower range from the page keeps it inside", DaySnoozeCore.forCard(kc, card: narrow, refresh: true).mins == 20)

// old page: the fixed 15, the old answer
ok("old page: snooze and Esc send the old 15 answer", DayCore.answer(e!, "snooze", mins: 120)! == ("dayEnd", "snooze|\(key)") && DayCore.answer(e!, "esc")! == ("dayEnd", "snooze|\(key)"))

// words
ok("words: 15 is the card's own", DaySnoozeCore.words(15) == "Give me 15 more mins")
ok("words: 5, 45, 60, 90, 120, 240", DaySnoozeCore.words(5) == "Give me 5 more mins" && DaySnoozeCore.words(45) == "Give me 45 more mins"
   && DaySnoozeCore.words(60) == "Give me 1h more" && DaySnoozeCore.words(90) == "Give me 1h 30m more" && DaySnoozeCore.words(120) == "Give me 2h more" && DaySnoozeCore.words(240) == "Give me 4h more")
ok("VoiceOver: minutes and hours", DaySnoozeCore.spoken(15) == "15 minutes" && DaySnoozeCore.spoken(60) == "1 hour" && DaySnoozeCore.spoken(90) == "1 hour 30 minutes"
   && DaySnoozeCore.spoken(125) == "2 hours 5 minutes" && DaySnoozeCore.label == "Snooze for")
let allWords = (stride(from: 5, through: 240, by: 5).flatMap { [DaySnoozeCore.words($0), DaySnoozeCore.spoken($0)] }) + [DaySnoozeCore.label]
ok("no dashes in the 1.91 words", !allWords.contains { $0.contains("\u{2013}") || $0.contains("\u{2014}") })

// ---------- Master (the developer, 23 Dec 2026): Yes with rules to check, and End my day early on the island ----------
do {
  let key = "2026-12-02T08:00:00.000Z"
  func card(_ o: [String: Any]) -> DayCard? { DayCard.from(["kind": "end", "key": key, "title": "End day now?", "yes": "Yes", "snooze": "Give me 15 more mins"].merging(o) { _, b in b }) }
  ok("a card with rules to check says so", card(["confirmsClose": true, "check": true])?.check == true)
  ok("an older page, or no rules: Yes ends the day as before", card(["confirmsClose": true])?.check == false && card([:])?.check == false)
  ok("once the day is ending the rules are done", card(["confirmsClose": true, "closing": true, "check": true])?.check == false)
  ok("junk is not a rule check", card(["confirmsClose": true, "check": "yes"])?.check == false && card(["check": true])?.check == false)
  ok("Yes still says which end of day it is for", DayCore.answer(card(["confirmsClose": true, "check": true])!, "yes")?.id == "yes|\(key)")
  ok("the list comes up only with the vault open", DayCore.mayOpenEnd(unlocked: true, protectedFront: false) && !DayCore.mayOpenEnd(unlocked: false, protectedFront: false))
  ok("never over 1Password or Signal", !DayCore.mayOpenEnd(unlocked: true, protectedFront: true) && !DayCore.mayOpenEnd(unlocked: false, protectedFront: true))
  ok("the menu says early before zero, not at zero, and nothing without a countdown", DayCore.endWords(DayIn(end: 1_796_203_800_000)) == "End my day early"
     && DayCore.endWords(DayIn(end: 1_796_203_800_000, zero: true)) == "End my day" && DayCore.endWords(DayIn(p1: 1_796_203_800_000)) == nil && DayCore.endWords(nil) == nil)
}

print("daycount: \(pass) passed, \(fail) failed")
exit(fail == 0 ? 0 : 1)
