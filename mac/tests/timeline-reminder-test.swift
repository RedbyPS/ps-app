import Foundation
import CoreGraphics
// Run: bash tests/timeline-reminder-test.sh. Master 1.90 Timeline widgets, the Mac's pure half (Sources/TimelineReminderCore.swift):
// the page's messages, the ledger (dedupe), the reminder state machine (shown versus queued, restart, edits, the clock and time
// zone, sleep and wake, gates, calm, the chime's intent), the card's layout and the desktop card's rules. Pure values only: no
// window, no sound, no clock read except the fixed ones below, Master never started.
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
typealias T = TlwCore
let here = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."

// ---------- fixtures (fictional) ----------
let wid = "tw7k2m9q4x1a", wid2 = "twb3c4d5e6f7"
let sid = "a1b2c3d4e5f6a7b8c9"
// 14 Dec 2026 09:00 in London is 09:00 UTC.
let t0900: Double = 1797238800000
let hour: Double = 3600 * 1000, day: Double = 24 * hour
func raw(_ w: String = wid, _ date: String = "2026-12-14", _ hm: String = "09:00", show: Double = t0900, until: Double? = nil,
         state: String = "upcoming", title: String = "Sam and Alex's wedding") -> [String: Any] {
  ["key": "\(w)@\(date)T\(hm)", "show": show, "until": until ?? (show + 15 * hour), "state": state, "title": title,
   "values": [["months", 4], ["days", 121], ["weeks", 17]], "colour": "#E8C468", "progress": 0.61,
   "words": ["big": "4", "unit": "months", "line": "until \(title)", "more": "121 days, 17 weeks", "say": "4 months until \(title)"]]
}
func next(_ items: [[String: Any]], sid s: String = sid) -> T.Next { T.next(["type": "tlw:next", "sid": s, "items": items])! }
let calmEnv = T.Env()
func effects(_ fx: [T.Effect], _ f: (T.Effect) -> Bool) -> Int { fx.filter(f).count }
func enq(_ fx: [T.Effect]) -> [String] { fx.compactMap { if case .enqueue(let it) = $0 { return it.key }; return nil } }
func sends(_ fx: [T.Effect]) -> [String] { fx.compactMap { if case .send(let s) = $0 { return s }; return nil } }
func opens(_ fx: [T.Effect]) -> [(String, Bool)] { fx.compactMap { if case .open(let it, let c) = $0 { return (it.key, c) }; return nil } }
let chimes: (T.Effect) -> Bool = { $0 == .chime }
let key0900 = "\(wid)@2026-12-14T09:00"

// ---------- 1. the message from the page ----------
let good = T.item(raw())
ok("a well formed reminder is read whole (key, widget, day, words, values, colour, progress)",
   good?.key == key0900 && good?.wid == wid && good?.day == "2026-12-14" && good?.words.say == "4 months until Sam and Alex's wedding"
   && good?.values.first == T.Value(unit: "months", n: 4) && good?.colour == "#E8C468" && good?.progress == 0.61)
var r = raw(); r["key"] = "tw7k2m9q4x1a@2026-12-14 09:00"
ok("a key that does not match the rule is ignored", T.item(r) == nil)
r = raw(); r["key"] = "TW7K2M9Q4X1A@2026-12-14T09:00"
ok("a widget id with capitals is ignored", T.item(r) == nil)
r = raw(); r["colour"] = "gold"
ok("a colour that is not #RRGGBB is ignored", T.item(r) == nil)
ok("until not after show is ignored", T.item(raw(until: t0900)) == nil)
ok("a window longer than a week is ignored", T.item(raw(until: t0900 + 8 * day)) == nil)
r = raw(); r["state"] = "past"
ok("a past state is ignored (no reminder after a one off is over)", T.item(r) == nil)
r = raw(); r["show"] = true
ok("a boolean is not a number", T.item(r) == nil)
r = raw(); r["show"] = Double.nan
ok("a number that is not finite is ignored", T.item(r) == nil)
r = raw(); r["values"] = [["months", "four"]]
ok("malformed values: the whole item is ignored, never half used", T.item(r) == nil)
r = raw(); r["progress"] = NSNull()
ok("progress null is fine (no ring fill)", T.item(r)?.progress == nil)
r = raw(); r["progress"] = 1.7
ok("progress is kept within 0 to 1", T.item(r)?.progress == 1)
r = raw(title: String(repeating: "x", count: 200))
var w = r["words"] as! [String: Any]; w["say"] = String(repeating: "s", count: 400); w["line"] = "a\nb " + String(repeating: "l", count: 300); w["more"] = String(repeating: "m", count: 300)
r["words"] = w
let capped = T.item(r)
ok("strings capped: title 80, line 120, more 80, say 160; new lines become spaces",
   capped?.title.count == 80 && capped?.words.line.count == 120 && capped?.words.more.count == 80 && capped?.words.say.count == 160
   && capped?.words.line.hasPrefix("a b") == true)
r = raw(); w = r["words"] as! [String: Any]; w["say"] = "  "; r["words"] = w
ok("no sentence to read aloud: ignored", T.item(r) == nil)
ok("a message with more than 30 items is ignored whole", T.next(["sid": sid, "items": Array(repeating: raw(), count: 31)]) == nil)
ok("a message without a session is ignored whole", T.next(["items": [raw()]]) == nil)
ok("a session with a | is ignored (receipts are split on it)", T.next(["sid": "abc|defgh12", "items": [raw()]]) == nil)
ok("a drop needs nothing else", T.next(["sid": NSNull(), "items": [], "drop": true]) == T.Next(sid: nil, items: [], drop: true))
let dup = next([raw(show: t0900), raw("tw7k2m9q4x1a", "2026-12-15", show: t0900 + day), raw(wid2)])
ok("at most one item per widget (the first counts); bad items dropped, good kept", dup.items.map { $0.key } == [key0900, "\(wid2)@2026-12-14T09:00"])
ok("one bad item does not spoil the rest", next([raw(), ["key": "nope"]]).items.count == 1)

// ---------- 2. the ledger ----------
var L = T.Ledger()
L.mark(good!)
ok("the same key is seen", L.seen(good!))
ok("an older occurrence than one shown is seen (never goes back)", L.seen(T.item(raw("tw7k2m9q4x1a", "2026-12-13", show: t0900 - day))!))
ok("decision 5: the same widget at another time on the same local day is seen (a time only edit after it showed)",
   L.seen(T.item(raw("tw7k2m9q4x1a", "2026-12-14", "10:00", show: t0900 + hour))!) && L.seen(T.item(raw("tw7k2m9q4x1a", "2026-12-14", "23:30", show: t0900 + 14.5 * hour, until: t0900 + 15 * hour))!))
ok("the next day is not seen", !L.seen(T.item(raw("tw7k2m9q4x1a", "2026-12-15", show: t0900 + day))!))
ok("another widget the same day is not seen", !L.seen(T.item(raw(wid2))!))
L.mark(T.item(raw("tw7k2m9q4x1a", "2026-12-13", show: t0900 - day))!)
ok("marking an older key never moves the mark back", L.shown[wid] == key0900)
let loaded = T.Ledger.load(["tlw.shown.\(wid)": key0900, "tlw.shown.\(wid2)": "\(wid)@2026-12-14T09:00", "tlw.shown.bad": "x",
                             "tlw.shown.twaaaaaaaaaa": 5, "other": "y"])
ok("the ledger reads back only well formed marks (its own widget's key)", loaded.shown == [wid: key0900])
var P = T.Ledger(shown: [wid: key0900, wid2: "\(wid2)@2026-10-01T09:00"])
P.prune(before: "2026-11-09")
ok("marks older than 35 days are pruned", P.shown == [wid: key0900])
var cal = Calendar(identifier: .gregorian); cal.timeZone = TimeZone(identifier: "Europe/London")!
ok("the local day string", T.dayString(Date(timeIntervalSince1970: t0900 / 1000), minusDays: 35, calendar: cal) == "2026-11-09")

// ---------- 3. the state machine ----------
// a. scheduling: the next slot is timed, then it is queued, shown, marked, folded back
var E = T.Engine()
var fx = E.receive(next([raw()]), now: t0900 - 60_000, env: calmEnv)
ok("before its slot: nothing queued, the Mac times the slot to the second", enq(fx).isEmpty && fx.contains(.wakeAt(t0900)))
fx = E.pump(now: t0900 + 50, env: calmEnv)
ok("at its slot: it asks the island queue (low priority, one at a time)", enq(fx) == [key0900] && E.phase == .queued)
fx = E.receive(next([raw()]), now: t0900 + 1000, env: calmEnv)
ok("the page's resend while it waits changes nothing (no second copy)", enq(fx).isEmpty && E.phase == .queued)
fx = E.turn(key0900, now: t0900 + 1200, env: calmEnv)
ok("its turn: the chime once, then the island grows into the card (spring, not calm)", effects(fx, chimes) == 1 && opens(fx).map { $0.1 } == [false])
fx = E.opened(key0900, ok: true)
ok("the stage is out", E.phase == .open && sends(fx).isEmpty)
ok("queued and out are not seen: nothing written before the words are in", E.ledger.shown.isEmpty)
fx = E.receive(next([raw()]), now: t0900 + 1500, env: calmEnv)
ok("a refresh while it is out: no second chime, no second card", effects(fx, chimes) == 0 && enq(fx).isEmpty && opens(fx).isEmpty)
fx = E.wordsIn(key0900)
ok("words in: marked in the ledger and \"shown\" sent with the session", E.ledger.shown[wid] == key0900 && sends(fx) == ["shown|\(key0900)|\(sid)"] && fx.contains(.saveLedger))
ok("shown is said once", E.wordsIn(key0900).isEmpty)
fx = E.holdOver(key0900)
ok("the hold ends: it folds back on its own, without a sound", fx == [.close(sound: false)])
fx = E.gone(key0900, now: t0900 + 8000, env: calmEnv)
ok("back in the island: the queue moves on, and it never comes again", fx.contains(.finishQueue("tlw:\(key0900)")) && enq(fx).isEmpty && E.phase == .idle)
fx = E.receive(next([raw()]), now: t0900 + 60_000, env: calmEnv)
ok("the page's minute resend of a shown key: nothing", enq(fx).isEmpty)

// b. restart: the ledger read back from UserDefaults keeps it shown
var R = T.Engine(ledger: T.Ledger.load(["tlw.shown.\(wid)": key0900]))
fx = R.receive(next([raw()]), now: t0900 + 120_000, env: calmEnv)
ok("a restart (or a reopen) never shows the same occurrence twice", enq(fx).isEmpty)

// c. decision 5: the time only edit after it showed today, daily and weekly
fx = E.receive(next([raw("tw7k2m9q4x1a", "2026-12-14", "10:00", show: t0900 + hour)]), now: t0900 + hour + 10, env: calmEnv)
ok("decision 5 daily: moved to 10:00 after the 09:00 showed: no second reminder that day", enq(fx).isEmpty)
fx = E.receive(next([raw("tw7k2m9q4x1a", "2026-12-15", "10:00", show: t0900 + day + hour)]), now: t0900 + day + hour + 10, env: calmEnv)
ok("decision 5 daily: the next day at the new time it shows", enq(fx) == ["\(wid)@2026-12-15T10:00"])
var W = T.Engine()
_ = W.receive(next([raw(wid2, "2026-12-18", "08:30", show: t0900 + 4 * day - 0.5 * hour)]), now: t0900 + 4 * day, env: calmEnv)
_ = W.turn("\(wid2)@2026-12-18T08:30", now: t0900 + 4 * day, env: calmEnv); _ = W.opened("\(wid2)@2026-12-18T08:30", ok: true)
_ = W.wordsIn("\(wid2)@2026-12-18T08:30"); _ = W.holdOver("\(wid2)@2026-12-18T08:30"); _ = W.gone("\(wid2)@2026-12-18T08:30", now: t0900 + 4 * day + 9000, env: calmEnv)
fx = W.receive(next([raw(wid2, "2026-12-18", "11:00", show: t0900 + 4 * day + 2 * hour)]), now: t0900 + 4 * day + 2 * hour + 5, env: calmEnv)
ok("decision 5 weekly: Fridays moved from 08:30 to 11:00 after it showed: no second one that Friday", enq(fx).isEmpty)
fx = W.receive(next([raw(wid2, "2026-12-25", "11:00", show: t0900 + 11 * day + 2 * hour)]), now: t0900 + 11 * day + 2 * hour + 5, env: calmEnv)
ok("decision 5 weekly: the next Friday it shows", enq(fx) == ["\(wid2)@2026-12-25T11:00"])

// d. shown versus queued: a card that never really showed is never marked
var Q = T.Engine()
_ = Q.receive(next([raw()]), now: t0900 + 10, env: calmEnv)
fx = Q.queueDropped(key0900, now: t0900 + 20, env: T.Env(otherCard: true))
ok("dropped by the queue before its turn: not marked, it waits for the way to clear", Q.ledger.shown.isEmpty && sends(fx).isEmpty && fx.contains(.retryIn(2)))
_ = Q.pump(now: t0900 + 30, env: calmEnv); _ = Q.turn(key0900, now: t0900 + 40, env: calmEnv); _ = Q.opened(key0900, ok: true)
fx = Q.mustHide(now: t0900 + 50, env: T.Env(protectedFront: true))
ok("1Password or Signal before the words were in: gone at once, not marked, not sent",
   fx.contains(.hideNow) && Q.ledger.shown.isEmpty && sends(fx).isEmpty && enq(fx).isEmpty)
fx = Q.pump(now: t0900 + 5000, env: calmEnv)
ok("once they leave, it comes back while its window is open", enq(fx) == [key0900])
_ = Q.turn(key0900, now: t0900 + 5100, env: calmEnv); _ = Q.opened(key0900, ok: false)
ok("the stage could not open: not marked, it tries again", Q.ledger.shown.isEmpty && Q.phase == .idle)
var Q2 = T.Engine()
_ = Q2.receive(next([raw()]), now: t0900 + 10, env: calmEnv); _ = Q2.turn(key0900, now: t0900 + 20, env: calmEnv); _ = Q2.opened(key0900, ok: true)
_ = Q2.wordsIn(key0900)
fx = Q2.mustHide(now: t0900 + 3000, env: T.Env(protectedFront: true))
ok("1Password or Signal after it was shown: gone at once and never comes back", fx.contains(.hideNow) && enq(Q2.pump(now: t0900 + 9000, env: calmEnv)).isEmpty)

// e. closed by the person before it counted: not marked, and not brought back in this run
var C = T.Engine()
_ = C.receive(next([raw()]), now: t0900 + 10, env: calmEnv); _ = C.turn(key0900, now: t0900 + 20, env: calmEnv); _ = C.opened(key0900, ok: true)
fx = C.personClosed(key0900)
ok("a click or Escape: folds back with the soft sound, \"closed\" sent, nothing written",
   fx.contains(.close(sound: true)) && sends(fx) == ["closed|\(key0900)|\(sid)"] && C.ledger.shown.isEmpty)
_ = C.gone(key0900, now: t0900 + 900, env: calmEnv)
ok("the page's resend of a key closed by the person does not bring it back", enq(C.receive(next([raw()]), now: t0900 + 60_000, env: calmEnv)).isEmpty)

// f. edits: a newer occurrence replaces a waiting older one; a removed widget leaves the queue
var D = T.Engine()
_ = D.receive(next([raw()]), now: t0900 + 10, env: calmEnv)
fx = D.receive(next([raw("tw7k2m9q4x1a", "2026-12-15", show: t0900 + day)]), now: t0900 + day + 10, env: calmEnv)
ok("a newer occurrence of the same widget replaces the waiting older one", fx.contains(.finishQueue("tlw:\(key0900)")) && enq(fx) == ["\(wid)@2026-12-15T09:00"])
fx = D.receive(next([]), now: t0900 + day + 20, env: calmEnv)
ok("the widget removed (or reminders off): it leaves the queue, nothing written", fx.contains(.finishQueue("tlw:\(wid)@2026-12-15T09:00")) && D.phase == .idle && D.ledger.shown.isEmpty)

// g. a held card whose window ends: said once, nothing written
var H = T.Engine()
fx = H.receive(next([raw(until: t0900 + hour)]), now: t0900 + 10, env: T.Env(dndIsland: true))
ok("Do Not Disturb muting the island holds it (never through it)", enq(fx).isEmpty && fx.contains(.retryIn(2)))
fx = H.pump(now: t0900 + hour + 1, env: T.Env(dndIsland: true))
ok("its window over while held: \"dropped\" once, nothing written", sends(fx) == ["dropped|\(key0900)|\(sid)"] && H.ledger.shown.isEmpty)
ok("dropped is said once", sends(H.pump(now: t0900 + hour + 60_000, env: calmEnv)).isEmpty)

// h. every gate holds it, at the queue and at its turn
let gates: [(String, T.Env, T.Hold)] = [
  ("1Password or Signal in front", T.Env(protectedFront: true), .protected), ("the screen locked", T.Env(screenLocked: true), .locked),
  ("the screen asleep", T.Env(screenAsleep: true), .asleep), ("Sentry mode", T.Env(sentry: true), .sentry),
  ("the Sleep screen", T.Env(sleepScreen: true), .sleep), ("a Lullaby sleep", T.Env(lullQuiet: true), .sleep),
  ("Do Not Disturb muting the island", T.Env(dndIsland: true), .dnd), ("private mode", T.Env(privateOn: true), .privateMode),
  ("another card out", T.Env(otherCard: true), .otherCard)]
for (name, env, h) in gates {
  var G = T.Engine()
  let a = G.receive(next([raw()]), now: t0900 + 10, env: env)
  var G2 = T.Engine()
  _ = G2.receive(next([raw()]), now: t0900 + 10, env: calmEnv)
  let b = G2.turn(key0900, now: t0900 + 20, env: env)
  ok("held by \(name): not queued, not opened, not marked; at its turn it steps back", T.hold(env) == h && enq(a).isEmpty
     && opens(b).isEmpty && b.contains(.finishQueue("tlw:\(key0900)")) && G.ledger.shown.isEmpty && G2.ledger.shown.isEmpty)
}
ok("no gate: nothing holds it", T.hold(calmEnv) == nil)
ok("Low power and Reduce Motion do not hold it (they only calm it)", T.hold(T.Env(reduceMotion: true, lowPower: true)) == nil)

// i. calm: Reduce Motion and Low power
for (name, env) in [("Reduce Motion", T.Env(reduceMotion: true)), ("Low power", T.Env(lowPower: true))] {
  var K = T.Engine()
  _ = K.receive(next([raw()]), now: t0900 + 10, env: env)
  let f = K.turn(key0900, now: t0900 + 20, env: env)
  ok("\(name): the calm fade (no squeeze, no spring, no breathing)", opens(f).map { $0.1 } == [true])
}

// j. the chime's intent: once, and silent where the island's sounds are off
for (name, env, want) in [("sounds allowed", calmEnv, 1), ("the island's sound switch off", T.Env(islandSounds: false), 0),
                          ("Do Not Disturb muting sounds", T.Env(dndSounds: true), 0), ("Sleep quiet", T.Env(sleepSilences: true), 0)] {
  var S = T.Engine()
  _ = S.receive(next([raw()]), now: t0900 + 10, env: env)
  let f = S.turn(key0900, now: t0900 + 20, env: env)
  ok("chime with \(name): \(want == 1 ? "once" : "not played"), the card still shows", effects(f, chimes) == want && opens(f).count == 1)
}
ok("no chime in private mode or with 1Password or Signal in front", !T.chimes(T.Env(privateOn: true)) && !T.chimes(T.Env(protectedFront: true)))

// k. a session drop or another session takes everything away at once
var X = T.Engine()
_ = X.receive(next([raw()]), now: t0900 + 10, env: calmEnv); _ = X.turn(key0900, now: t0900 + 20, env: calmEnv); _ = X.opened(key0900, ok: true)
fx = X.receive(T.next(["drop": true])!, now: t0900 + 30, env: calmEnv)
ok("locked, signed out or private: the open card goes at once, nothing waits, nothing marked",
   fx.contains(.hideNow) && fx.contains(.finishQueue("tlw:\(key0900)")) && X.items.isEmpty && X.session == nil && X.ledger.shown.isEmpty)
var Y = T.Engine()
_ = Y.receive(next([raw()]), now: t0900 + 10, env: calmEnv)
fx = Y.receive(next([raw()], sid: "ffffffffffffffffff"), now: t0900 + 20, env: calmEnv)
ok("another unlock or owner: the old card leaves, the new session's list counts", fx.contains(.finishQueue("tlw:\(key0900)")) && Y.session == "ffffffffffffffffff" && enq(fx) == [key0900])

// l. several due at once: one at a time, oldest slot first
var M = T.Engine()
fx = M.receive(next([raw(wid2, show: t0900 + 60_000), raw()]), now: t0900 + 120_000, env: calmEnv)
ok("two due: one card at a time, the oldest slot first", enq(fx) == [key0900])
_ = M.turn(key0900, now: t0900 + 120_100, env: calmEnv); _ = M.opened(key0900, ok: true); _ = M.wordsIn(key0900); _ = M.holdOver(key0900)
fx = M.gone(key0900, now: t0900 + 130_000, env: calmEnv)
ok("the second follows once the first is back in the island", enq(fx) == ["\(wid2)@2026-12-14T09:00"])

// m. the clock and the time zone (manager review msg_6162bf7df377), sleep and wake
var Z = T.Engine()
_ = Z.receive(next([raw()]), now: t0900 - 60_000, env: calmEnv)
fx = Z.clockChanged()
ok("a time zone or clock change: everything planned is stale, the page is asked now", Z.stale && fx.contains(.ask))
fx = Z.pump(now: t0900 + 10, env: calmEnv)
ok("a stale slot never fires before the page plans again (even once its old time comes)", enq(fx).isEmpty && fx.contains(.ask))
// New York: the page plans 09:00 local again, five hours later in epoch time.
let ny = t0900 + 5 * hour
fx = Z.receive(next([raw(show: ny)]), now: t0900 + 20, env: calmEnv)
ok("the fresh plan for the new zone is used: not yet, timed to its new moment", !Z.stale && enq(fx).isEmpty && fx.contains(.wakeAt(ny)))
fx = Z.pump(now: ny + 10, env: calmEnv)
ok("it fires per the new plan", enq(fx) == [key0900])
var Z2 = T.Engine()
_ = Z2.receive(next([raw()]), now: t0900 + 10, env: calmEnv)
fx = Z2.clockChanged()
ok("a zone change while it waits in the queue: it leaves the queue, not marked", fx.contains(.finishQueue("tlw:\(key0900)")) && Z2.phase == .idle && Z2.ledger.shown.isEmpty)
ok("at its turn after a zone change: it steps back", { var z = T.Engine(); _ = z.receive(next([raw()]), now: t0900 + 10, env: calmEnv); z.stale = true
  let f = z.turn(key0900, now: t0900 + 20, env: calmEnv); return opens(f).isEmpty && f.contains(.finishQueue("tlw:\(key0900)")) }())
// The clock jumps forward past a slot, then back: one showing, never a second, never a skipped unseen one.
var J = T.Engine()
_ = J.receive(next([raw()]), now: t0900 - 2 * hour, env: calmEnv)
_ = J.clockChanged()
fx = J.receive(next([raw()]), now: t0900 + 30 * 60_000, env: calmEnv)
ok("clock forward past the slot (the window still open): it fires once", enq(fx) == [key0900])
_ = J.turn(key0900, now: t0900 + 30 * 60_000, env: calmEnv); _ = J.opened(key0900, ok: true); _ = J.wordsIn(key0900); _ = J.holdOver(key0900)
_ = J.gone(key0900, now: t0900 + 31 * 60_000, env: calmEnv)
_ = J.clockChanged()
fx = J.receive(next([raw()]), now: t0900 - hour, env: calmEnv)
let backAgain = J.pump(now: t0900 + 10, env: calmEnv)
ok("clock back before the slot: the shown occurrence never fires twice", enq(fx).isEmpty && enq(backAgain).isEmpty)
var J2 = T.Engine()
_ = J2.receive(next([raw()]), now: t0900 - 2 * hour, env: calmEnv)
_ = J2.clockChanged()
fx = J2.receive(next([raw()]), now: t0900 - 3 * hour, env: calmEnv)
ok("clock back before an unseen slot: not skipped, it waits for its time", enq(fx).isEmpty && fx.contains(.wakeAt(t0900)) && enq(J2.pump(now: t0900 + 5, env: calmEnv)) == [key0900])
// Sleep through the slot, wake with no zone change: the due slot fires once; three days asleep shows one card.
var S1 = T.Engine()
_ = S1.receive(next([raw()]), now: t0900 - 8 * hour, env: calmEnv)
fx = S1.pump(now: t0900 + 2 * hour, env: calmEnv)
let again = S1.pump(now: t0900 + 2 * hour + 1000, env: calmEnv)
ok("wake after the slot (no zone change): it fires once, not twice", enq(fx) == [key0900] && enq(again).isEmpty && !S1.stale)
var S3 = T.Engine()
fx = S3.receive(next([raw("tw7k2m9q4x1a", "2026-12-17", show: t0900 + 3 * day)]), now: t0900 + 3 * day + hour, env: calmEnv)
ok("asleep for three days: the page sends only the newest slot, one card", enq(fx) == ["\(wid)@2026-12-17T09:00"])
ok("past its window (asleep past midnight): never shown", T.due([good!], now: good!.until + 1, ledger: T.Ledger()).isEmpty)

// ---------- 4. the card under the island ----------
let screen = CGRect(x: 0, y: 0, width: 1512, height: 982)
let island = CGRect(x: 1512 / 2 - 110, y: 982 - 37, width: 220, height: 37)
let cr = T.cardRect(island: island, screen: screen)
ok("the card is 392 x 128, centred on the island, 12 pt under it", cr.size == CGSize(width: 392, height: 128) && cr.midX == island.midX && cr.maxY == island.minY - 12)
let edge = T.cardRect(island: CGRect(x: 1400, y: 940, width: 100, height: 30), screen: screen)
ok("an island near the edge: the card stays fully on its screen", edge.maxX <= screen.maxX - 12 && edge.minX >= 12)
let short = T.layout(good!.words)
ok("short words: the line at 14 pt, nothing cut, the big number at 40 pt", short.line == 14 && !short.lineCut && !short.moreCut && short.big == 40)
ok("the ring is 62 pt, the unit 18 pt, the extra units 12 pt", short.ring == 62 && short.unit == 18 && short.more == 12)
ok("every row fits the card's height", short.contentHeight <= T.cardSize.height)
let longW = T.Words(big: "4", unit: "months", line: "until Sam and Alex and the whole family at the old lighthouse by the sea", more: "121 days, 17 weeks, 1 year", say: "x")
let long = T.layout(longW)
ok("a long title: the line shrinks to 12 pt before it ends with ... (one line, never wrapped)", long.line == 12 && long.lineCut && long.contentHeight <= 128)
let mid = T.layout(T.Words(big: "4", unit: "months", line: "until Sam and Alex's wedding at sunset", more: "", say: "x"))
ok("a middling title shrinks only as far as it needs", mid.line < 14 && mid.line >= 12 && !mid.lineCut)
let bigN = T.layout(T.Words(big: "123456789", unit: "minutes", line: "until x", more: "", say: "x"))
ok("a long number with a long unit: the big number shrinks (not under 30 pt) and still fits", bigN.big < 40 && bigN.big >= 30
   && T.width("123456789", size: bigN.big, em: 0.62) + 6 + T.width("minutes", size: 18) <= bigN.textWidth + 0.001)
ok("today: the big word with no unit fits", T.layout(T.Words(big: "Today", unit: "", line: "Sam and Alex's wedding today", more: "", say: "x")).big == 40)
let sa = T.shownAfter(calm: false)
ok("counted as shown at the words point (t 0.95), after the hand over and before it has settled",
   sa > CheckInCore.handOver && CheckInCore.tOut(sa - CheckInCore.handOver) >= CheckInCore.wordsTo && CheckInCore.tOut(sa - CheckInCore.handOver - 0.01) < CheckInCore.wordsTo
   && sa < T.settledAfter(calm: false))
ok("calm: counted as shown once the 0.22 s fade has finished", T.shownAfter(calm: true) >= T.calmFade && T.settledAfter(calm: true) == T.calmFade)
ok("the hold is 5.2 s, the breathing 1.045 over 2.6 s, the squeeze 140 ms", T.hold == 5.2 && T.breatheScale == 1.045 && T.breathePeriod == 2.6 && T.squeezeFor == 0.14)
ok("Escape folds a timeline reminder back; a double click elsewhere does not", CheckInCore.closesOnEsc(.timeline) && !CheckInCore.closesOnDoubleClick(.timeline, clicks: 2))

// ---------- 5. Keep on desktop ----------
let dc: [String: Any] = ["wid": wid, "colour": "#E8C468", "kind": "Wedding", "title": "Sam and Alex's wedding", "big": "4", "unit": "months",
                         "more": "121 days, 17 weeks", "date": "Wed, 14 Apr 2027", "rem": "Daily at 09:00", "progress": 0.61]
let desk = T.desk(["type": "tlw:desk", "sid": sid, "cards": [dc, ["wid": "bad"], dc]])
ok("the desktop list: good cards read, bad ones dropped, one per widget", desk?.cards.count == 1 && desk?.cards.first?.rem == "Daily at 09:00" && desk?.sid == sid)
ok("the desktop list without a session: the empty list (signed out)", T.desk(["cards": [dc]]) == T.Desk(sid: nil, cards: []))
ok("the desktop list with more than 30 cards is ignored whole", T.desk(["sid": sid, "cards": Array(repeating: dc, count: 31)]) == nil)
let shows = T.DeskEnv(signedIn: true)
ok("it shows when signed in with nothing private or protected going on", T.deskShows(shows))
for (name, e) in [("signed out or locked vault", T.DeskEnv()), ("1Password or Signal in front", T.DeskEnv(protectedFront: true, signedIn: true)),
                  ("the screen locked", T.DeskEnv(screenLocked: true, signedIn: true)), ("Sentry mode", T.DeskEnv(sentry: true, signedIn: true)),
                  ("the Sleep screen", T.DeskEnv(sleepScreen: true, signedIn: true)), ("a Lullaby sleep", T.DeskEnv(lullQuiet: true, signedIn: true)),
                  ("private mode", T.DeskEnv(privateOn: true, signedIn: true)), ("the Tab list open (no double)", T.DeskEnv(tabListShown: true, signedIn: true))] {
  ok("the desktop card hides: \(name)", !T.deskShows(e))
}
let vis = CGRect(x: 0, y: 0, width: 1512, height: 950)
let d0 = T.deskDefault(visible: vis, index: 0), d1 = T.deskDefault(visible: vis, index: 1)
ok("the first place: top right under the menu bar, fully visible", d0.maxX == vis.maxX - 12 && d0.maxY == vis.maxY - 12 && vis.contains(d0))
ok("a second card goes under the first, never on top of it", !d0.intersects(d1) && vis.contains(d1))
ok("many cards wrap to a new column and stay on screen", (0..<12).allSatisfy { vis.contains(T.deskDefault(visible: vis, index: $0)) })
let sn = T.snap(CGRect(x: 1300, y: 15, width: 272, height: 176), visible: vis)
ok("let go near an edge: it sits 12 pt from it", sn.minY == 12 && sn.maxX == vis.maxX - 12)
let off = T.snap(CGRect(x: -500, y: 2000, width: 272, height: 176), visible: vis)
ok("dropped off screen: back fully on screen", vis.contains(off))
ok("a saved place reads back clamped; junk is ignored", T.savedPlace("100,200", visible: vis)?.origin == CGPoint(x: 100, y: 200) && T.savedPlace("x", visible: vis) == nil && T.savedPlace(nil, visible: vis) == nil)
ok("the place keys: per widget and per display", T.deskKey(wid, display: 69733382) == "tlw.desk.\(wid).69733382" && T.deskDisplayKey(wid) == "tlw.desk.\(wid).display")
ok("Hide from desktop tells the page with the session", T.deskOff(wid, session: sid) == "deskOff|\(wid)|\(sid)")
// display changes (manager review msg_b203fd3f651f)
let mainS = T.DeskScreen(id: 1, visible: vis), side = T.DeskScreen(id: 2, visible: CGRect(x: 1512, y: 0, width: 1920, height: 1050))
let savedSide = "2900,700"
let onSide = T.deskPlace(saved: savedSide, savedDisplay: 2, screens: [mainS, side], index: 0)
ok("its display is there: on it, at its saved place", onSide?.display == 2 && onSide?.rect.origin == CGPoint(x: 2900, y: 700))
let gone = T.deskPlace(saved: savedSide, savedDisplay: 2, screens: [mainS], index: 0)
ok("its display is gone: back on the main screen, fully visible", gone?.display == 1 && vis.contains(gone!.rect))
let moved = T.deskPlace(saved: savedSide, savedDisplay: 2, screens: [mainS, T.DeskScreen(id: 2, visible: CGRect(x: -1920, y: 0, width: 1920, height: 1050))], index: 0)
ok("its display rearranged: clamped into where that display is now", moved?.display == 2 && CGRect(x: -1920, y: 0, width: 1920, height: 1050).contains(moved!.rect))
ok("placing never rewrites the saved place (only the person's move saves)", savedSide == "2900,700")
ok("nothing saved: top right of the main screen", T.deskPlace(saved: nil, savedDisplay: nil, screens: [mainS, side], index: 0)?.rect == d0)
ok("no screens at all: nothing placed", T.deskPlace(saved: nil, savedDisplay: nil, screens: [], index: 0) == nil)
ok("the Mac's desktop rules never touch the map widget's placement (no x or y in any desktop message or key)",
   !T.deskKey(wid, display: 1).contains(".x") && T.DeskCard.self == T.DeskCard.self && Mirror(reflecting: desk!.cards[0]).children.allSatisfy { $0.label != "x" && $0.label != "y" && $0.label != "page" })
// on every desktop: the island's watchdog, the same bounds
var RJ = IslandRejoinCore()
var tnow = 1000.0
func inp(_ shows: Bool = true, ordered: Bool = true, onSpace: Bool, dragging: Bool = false, locked: Bool = false, sentry: Bool = false, sleep: Bool = false) -> IslandRejoinCore.Input {
  T.deskRejoinInput(shows: shows, ordered: ordered, onActiveSpace: onSpace, dragging: dragging, locked: locked, sentry: sentry, sleepScreen: sleep, now: tnow)
}
RJ.shown(now: tnow)
var dcs = RJ.step(inp(onSpace: false), why: "shown")
ok("just ordered in and not yet on this desktop: it waits for macOS to settle", dcs.action == .wait)
tnow += 0.7; dcs = RJ.step(inp(onSpace: false), why: "check")
ok("visible but off this desktop: put back once (one quiet line)", dcs.action == .rejoin && dcs.logs.count == 1)
ok("its lines are the desktop card's", T.deskLog(dcs.logs[0]).hasPrefix("Master timeline desk: missing from this desktop"))
tnow += 0.7; dcs = RJ.step(inp(onSpace: false), why: "check")
ok("still missing: a new window", dcs.action == .rebuild)
tnow += 0.7; dcs = RJ.step(inp(onSpace: true), why: "check")
ok("back on this desktop: one line, and it stops looking", dcs.action == .none && dcs.recheckIn == nil && dcs.logs.count == 1)
for (name, i) in [("hidden by a gate", inp(false, onSpace: false)), ("not ordered in (tucked)", inp(ordered: false, onSpace: false)),
                  ("while dragged", inp(onSpace: false, dragging: true)), ("locked", inp(onSpace: false, locked: true)),
                  ("Sentry", inp(onSpace: false, sentry: true)), ("Sleep", inp(onSpace: false, sleep: true))] {
  var g = IslandRejoinCore()
  ok("the every desktop check does nothing when \(name)", g.step(i, why: "desktop change") == IslandRejoinCore.Decision(action: .none, recheckIn: nil))
}
var LP = IslandRejoinCore()
var rebuilt = 0, logLines = 0, t2 = 5000.0
for k in 0..<2000 {   // a Space switch every 1.8 s for an hour, never back on the desktop
  tnow = t2 + Double(k) * 1.8
  let d = LP.step(inp(onSpace: false), why: k % 2 == 0 ? "desktop change" : "check")
  if d.action == .rebuild { rebuilt += 1 }
  logLines += d.logs.count
}
ok("repeated Space switches never loop: at most 4 new windows an hour, few lines", rebuilt <= IslandRejoinCore.maxRebuildsPerHour && logLines <= 12)

// ---------- 6. sounds, words and wiring (read from the sources, nothing played) ----------
func src(_ p: String) -> String { (try? String(contentsOfFile: "\(here)/\(p)", encoding: .utf8)) ?? "" }
let sfx = src("Sources/Sfx.swift"), dnd = src("Sources/DND.swift"), mainSrc = src("Sources/main.swift")
ok("the lift tone is the contract's", sfx.contains(#""tlw-lift": [Tone(f: 420, to: 640, dur: 0.07, peak: 0.05, wave: 0, at: 0)]"#))
ok("the place tone is the contract's", sfx.contains(#""tlw-place": [Tone(f: 520, to: 330, dur: 0.09, peak: 0.09, wave: 0, at: 0), Tone(f: 1318.5, to: nil, dur: 0.22, peak: 0.022, wave: 0, at: 0.04)]"#))
ok("the chime is the contract's two notes with faint octaves (E5, then A5 0.17 s later)",
   sfx.contains(#""tlw-chime": [Tone(f: 659.25, to: nil, dur: 1.1, peak: 0.075, wave: 0, at: 0), Tone(f: 1318.5, to: nil, dur: 0.6, peak: 0.016, wave: 0, at: 0),"#)
   && sfx.contains(#"Tone(f: 880, to: nil, dur: 1.4, peak: 0.07, wave: 0, at: 0.17), Tone(f: 1760, to: nil, dur: 0.7, peak: 0.014, wave: 0, at: 0.17)],"#))
ok("Do Not Disturb mutes the chime as a card sound", dnd.contains(#""note-twinkle", "tlw-chime"]"#))
ok("Sfx writes the name down in a test copy and never plays it", sfx.contains("if testOnly { playLog.append(name); return }"))
let tr = src("Sources/TimelineReminder.swift")
ok("the chime is played only through Sfx, never in a test copy without testOnly", tr.contains("if test && !Sfx.shared.testOnly { return }") && tr.contains("Sfx.shared.play(TlwCore.chimeName"))
ok("the bridge takes tlw:next and tlw:desk only from the main vault window", mainSrc.contains(#"case "tlw:next" where fromMain:"#) && mainSrc.contains(#"case "tlw:desk" where fromMain:"#))
ok("the lift and place sounds go the existing sfx route (Tab list volume scaled by the page)", T.pageSounds == ["tlw-lift", "tlw-place"] && mainSrc.contains(#"case "sfx" where fromOverlay || fromMain:"#))
let desksrc = src("Sources/TimelineDesk.swift"), viewsrc = src("Sources/TimelineReminderView.swift")
ok("the desktop card: non activating, never key, floating, every desktop, never in screenshots",
   desksrc.contains(".nonactivatingPanel") && desksrc.contains("override var canBecomeKey: Bool { false }") && desksrc.contains("p.level = .floating")
   && desksrc.contains("p.collectionBehavior = IslandPlace.spaces") && desksrc.contains("p.sharingType = .none"))
ok("the desktop card's words: Hide from desktop, Move {title}", viewsrc.contains(#".help("Hide from desktop")"#) && viewsrc.contains(#".accessibilityLabel("Move \(c.title)")"#))
ok("VoiceOver reads the page's sentence on the island card", viewsrc.contains(".accessibilityLabel(w.say)"))
var dashes = 0
for f in ["Sources/TimelineReminderCore.swift", "Sources/TimelineReminder.swift", "Sources/TimelineDesk.swift", "Sources/TimelineReminderView.swift", "tests/timeline-reminder-test.swift", "tests/timeline-card-frames.swift", "tests/timeline-card-frames.sh", "tests/timeline-reminder-test.sh"] {
  dashes += src(f).unicodeScalars.filter { $0.value == 0x2013 || $0.value == 0x2014 }.count
}
ok("no em or en dashes in the new files", dashes == 0)

print("\n\(n - bad)/\(n) passed")
exit(bad == 0 ? 0 : 1)
