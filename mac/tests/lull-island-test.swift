import Foundation
import CoreGraphics
// Run: bash tests/lull-island-test.sh. Master 1.88 Lullaby on the Mac island (Sources/LullIslandCore.swift): the page's rules copied here
// (inWindow, adjustedWake, restartMinutes, nextAt, the durations and constants), the card from the page, the chooser's steps,
// the go message, the wake card and the Escape rule. Pure values only: no window opens, no sound plays, Master is never started.
// With LULL_PAGE=<json> (made by tests/lull-island-page-numbers.mjs from web src/core/lullaby.ts), every case is also
// checked against the page's own answers.
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
typealias L = LullIslandCore
let M = 60_000.0, H = 60 * M

// 1. constants and durations
ok("constants are the contract's", L.bufferH == 4 && L.maxRestartH == 72 && L.adjustLeadMin == 30 && L.adjustStepMin == 5 && L.tooSoonMin == 15 && L.skipMax == 20)
ok("durations: 20, 30, 45, 60, 90, then 2 h to 12 h", L.durations == [20, 30, 45, 60, 90, 120, 180, 240, 300, 360, 420, 480, 540, 600, 660, 720])

// 2. the meeting window (D1)
let now = 1_765_480_000_000.0   // a fixed moment
ok("inWindow: at now counts, before now does not", L.inWindow(now, now: now, until: now + H) && !L.inWindow(now - 1, now: now, until: now + H))
ok("inWindow: before the wake time counts, at the wake time does not", L.inWindow(now + H - 1, now: now, until: now + H) && !L.inWindow(now + H, now: now, until: now + H))

// 3. the adjusted wake time (D2)
let step5 = 5 * M
let a1 = L.adjustedWake([now + 3 * H + 17 * M], now: now)!
ok("adjusted: 30 minutes before, rounded down to 5 minutes", a1.at == ((now + 3 * H + 17 * M - 30 * M) / step5).rounded(.down) * step5 && !a1.soon)
ok("adjusted: on the 5 minute grid and at least 30 minutes before", a1.at.truncatingRemainder(dividingBy: step5) == 0 && now + 3 * H + 17 * M - a1.at >= 30 * M && now + 3 * H + 17 * M - a1.at < 35 * M)
ok("adjusted: the earliest of several", L.adjustedWake([now + 5 * H, now + 2 * H, now + 4 * H], now: now)!.at == L.adjustedWake([now + 2 * H], now: now)!.at)
ok("adjusted: none answered No gives none", L.adjustedWake([], now: now) == nil)
let soonM = now + 40 * M
ok("too soon: a meeting 40 minutes away leaves under 15 minutes", L.adjustedWake([soonM], now: now)!.soon)
ok("not too soon: a meeting 2 hours away", !L.adjustedWake([now + 2 * H], now: now)!.soon)
ok("too soon edge: exactly 15 minutes from now is fine, a hair under is too soon",
   !L.adjustedWake([now + 45 * M], now: now - ((now + 15 * M).truncatingRemainder(dividingBy: step5)))!.soon)

// 4. the restart minutes (D9)
ok("restart: 12 h timer, 10 h sleep needs 14 h", L.restartMinutes(720, now: now, until: now + 10 * H) == 14 * 60)
ok("restart: a timer that already covers sleep plus 4 h stays", L.restartMinutes(18 * 60, now: now, until: now + 8 * H) == 18 * 60)
ok("restart: exactly enough stays", L.restartMinutes(12 * 60, now: now, until: now + 8 * H) == 12 * 60)
ok("restart: never over 72 h", L.restartMinutes(600, now: now, until: now + 100 * H) == 72 * 60)
ok("restart: part minutes round up", L.restartMinutes(60, now: now, until: now + 2 * H + 30_001) == 6 * 60 + 1)
ok("restart: off stays off", L.restartMinutes(0, now: now, until: now + 10 * H) == 0)

// 5. the wake time on this device's clock (nextAt)
let tz = "Asia/Dubai"
var cal = Calendar(identifier: .gregorian); cal.timeZone = TimeZone(identifier: tz)!
let base = cal.date(from: DateComponents(year: 2026, month: 12, day: 11, hour: 23, minute: 10))!.timeIntervalSince1970 * 1000
let wake7 = cal.date(from: DateComponents(year: 2026, month: 12, day: 12, hour: 7, minute: 0))!.timeIntervalSince1970 * 1000
ok("nextAt: 07:00 after 23:10 is tomorrow morning", L.nextAt("07:00", after: base, tz: tz) == wake7)
ok("nextAt: 23:30 after 23:10 is tonight", L.nextAt("23:30", after: base, tz: tz) == base + 20 * M)
ok("nextAt: the same minute is the next day", L.nextAt("23:10", after: base, tz: tz) == base + 24 * H)
ok("nextAt: a bad time is none", L.nextAt("24:00", after: base, tz: tz) == nil && L.nextAt("7:00", after: base, tz: tz) == nil && L.nextAt("ab:cd", after: base, tz: tz) == nil)
let ny = "America/New_York"
var cny = Calendar(identifier: .gregorian); cny.timeZone = TimeZone(identifier: ny)!
let dst = cny.date(from: DateComponents(year: 2027, month: 3, day: 13, hour: 23, minute: 0))!.timeIntervalSince1970 * 1000
ok("nextAt: across the clocks going forward it is still 07:00 on the wall", L.nextAt("07:00", after: dst, tz: ny) == cny.date(from: DateComponents(year: 2027, month: 3, day: 14, hour: 7, minute: 0))!.timeIntervalSince1970 * 1000)
ok("time picker: minutes in 5, hours in 1, wrapping round the day",
   L.stepAt("07:00", minutes: 5) == "07:05" && L.stepAt("07:00", minutes: -5) == "06:55" && L.stepAt("23:55", minutes: 5) == "00:00"
   && L.stepAt("00:00", minutes: -5) == "23:55" && L.stepAt("07:03", minutes: 5) == "07:05" && L.stepAt("07:03", minutes: -5) == "07:00"
   && L.stepAt("23:30", minutes: 60) == "00:30" && L.stepAt("00:10", minutes: -60) == "23:10")

// 6. the card from the page
let words: [String: Any] = ["title": "How do you want to sleep?", "sleepTitle": "Sleep", "sleepBullets": ["Your screen stays as it is", "No alarm unless yours ring"],
                            "nightTitle": "Sleep mode + Night light", "nightBullets": ["Full screen clock"], "wakeLine": "Wake at {time}",
                            "meetTitle": "{n} meetings while you sleep", "hours": "{n} h", "mins": "{n} min"]
let cardDict: [String: Any] = ["id": "c1", "words": words, "look": ["face": "analogue"], "pick": ["mode": "night", "how": "until", "mins": 480, "at": "07:30", "ai": true],
                               "meetings": [["key": "k2", "title": "Standup", "start": now + 5 * H], ["key": "k1", "title": "Call\nwith Lumi", "start": now + 2 * H]],
                               "now": now, "tz": tz, "durations": L.durations]
let c = L.card(cardDict)
ok("card: read with its pick, sorted meetings and words", c?.id == "c1" && c?.pick == L.Pick(mode: "night", how: "until", mins: 480, at: "07:30", ai: true)
   && c?.meetings.map { $0.key } == ["k1", "k2"] && c?.meetings.first?.title == "Call with Lumi" && c?.tz == tz && c?.durations == L.durations)
ok("card: lists in words", c?.words.list("sleepBullets").count == 2 && c?.words["sleepTitle"] == "Sleep")
ok("card: a missing word draws the fallback, never empty", c?.words["cancel"] == "Cancel" && c?.words["go"] == "Sleep now")
ok("card: placeholders filled", c?.words.fill("wakeLine", ["time": "07:30"]) == "Wake at 07:30" && c?.words.fill("meetTitle", ["n": "2"]) == "2 meetings while you sleep")
ok("card: nothing that is not a card", L.card(nil) == nil && L.card(["words": words]) == nil && L.card(["id": ""]) == nil && L.card("x") == nil)
let c2 = L.card(["id": "c2", "pick": ["mode": "bogus", "how": "for", "mins": 100, "at": "25:00"], "tz": "Not/AZone"])
ok("card: a bad pick falls back (first time: Sleep, 8 h), a duration snaps to an offered one", c2?.pick.mode == "quiet" && c2?.pick.at == "07:00" && c2?.pick.mins == 90
   && c2?.durations == L.durations && c2?.tz == TimeZone.current.identifier)
ok("durations in words (the page's durText)", L.dur(90, c!.words) == "1 h 30" && L.dur(45, c!.words) == "45 min" && L.dur(480, c!.words) == "8 h" && L.dur(125, c!.words) == "2 h 05")
ok("times: 24 hour and 12 hour", L.timeText(wake7, tz: tz, h12: false) == "07:00" && L.timeText(wake7 + 13 * H, tz: tz, h12: true) == "8:00 PM"
   && L.timeText(wake7 - 7 * H, tz: tz, h12: true) == "12:00 AM")

// 7. the steps
let ms = [L.Meeting(key: "a", title: "Call", start: now + 2 * H), L.Meeting(key: "b", title: "Standup", start: now + 5 * H), L.Meeting(key: "c", title: "Late", start: now + 9 * H)]
var f = L.Flow(pick: L.Pick(mode: "quiet", how: "for", mins: 480, at: "07:00", ai: false))
ok("until: a duration from now", L.until(f, now: now, tz: tz) == now + 8 * H)
ok("inside: only meetings before the wake time", L.inside(ms, f, now: now, tz: tz).map { $0.key } == ["a", "b"])
ok("steps: mode, when, meetings (some inside), ai, then go", L.next(.mode, f, meetings: ms, now: now, tz: tz) == .when && L.next(.when, f, meetings: ms, now: now, tz: tz) == .meetings
   && L.next(.meetings, f, meetings: ms, now: now, tz: tz) == .ai && L.next(.ai, f, meetings: ms, now: now, tz: tz) == nil)
var short = f; short.pick.mins = 60
ok("steps: no meeting inside skips the pop up both ways", L.next(.when, short, meetings: ms, now: now, tz: tz) == .ai && L.back(.ai, short, meetings: ms, now: now, tz: tz) == .when)
var warnF = f; warnF.warn = true
ok("steps: the helper warning only when it warns", L.next(.ai, warnF, meetings: ms, now: now, tz: tz) == .helper && L.next(.helper, warnF, meetings: ms, now: now, tz: tz) == nil
   && L.back(.helper, warnF, meetings: ms, now: now, tz: tz) == .ai)
ok("steps: back from each", L.back(.mode, f, meetings: ms, now: now, tz: tz) == nil && L.back(.when, f, meetings: ms, now: now, tz: tz) == .mode
   && L.back(.meetings, f, meetings: ms, now: now, tz: tz) == .when && L.back(.ai, f, meetings: ms, now: now, tz: tz) == .meetings)
ok("meetings: not done until each is answered", !L.meetingsDone(ms, f, now: now, tz: tz))
f = L.answer(f, key: "a", yes: true, meetings: ms, now: now, tz: tz)
ok("meetings: Yes keeps the wake time", f.moved == nil && L.until(f, now: now, tz: tz) == now + 8 * H && !L.meetingsDone(ms, f, now: now, tz: tz))
f = L.answer(f, key: "b", yes: false, meetings: ms, now: now, tz: tz)
let movedB = L.adjustedWake([now + 5 * H], now: now)!.at
ok("meetings: No moves the wake time before it (D2)", f.moved == movedB && L.until(f, now: now, tz: tz) == movedB && L.meetingsDone(ms, f, now: now, tz: tz))
ok("meetings: the go silences only the Yes inside the final sleep", L.skip(ms, f, now: now, tz: tz) == ["a"])
f = L.answer(f, key: "a", yes: false, meetings: ms, now: now, tz: tz)
let movedA = L.adjustedWake([now + 2 * H], now: now)!.at
ok("meetings: a No on an earlier one moves it earlier, and the later one drops off the list", f.moved == movedA && L.listed(ms, f, now: now, tz: tz).map { $0.key } == ["a"]
   && L.skip(ms, f, now: now, tz: tz).isEmpty)
f = L.answer(f, key: "a", yes: true, meetings: ms, now: now, tz: tz)
ok("meetings: changing back to Yes moves it to the No that is left", f.moved == movedB && L.skip(ms, f, now: now, tz: tz) == ["a"])
let soonList = [L.Meeting(key: "s", title: "Soon", start: now + 40 * M)]
var fs = L.Flow(pick: f.pick)
ok("meetings: too soon offers no No (and a No there never moves anything)", L.tooSoon(soonList[0], now: now)
   && L.answer(fs, key: "s", yes: false, meetings: soonList, now: now, tz: tz).moved == nil
   && !L.meetingsDone(soonList, L.answer(fs, key: "s", yes: false, meetings: soonList, now: now, tz: tz), now: now, tz: tz))
fs = L.answer(fs, key: "s", yes: true, meetings: soonList, now: now, tz: tz)
ok("meetings: too soon and Yes is done", L.meetingsDone(soonList, fs, now: now, tz: tz) && L.skip(soonList, fs, now: now, tz: tz) == ["s"])
let many = (0..<30).map { L.Meeting(key: "m\($0)", title: "M", start: now + Double($0 + 1) * 10 * M) }
var fm = L.Flow(pick: f.pick)
for m in many { fm = L.answer(fm, key: m.key, yes: true, meetings: many, now: now, tz: tz) }
ok("meetings: never more than 20 silenced", L.skip(many, fm, now: now, tz: tz).count == 20)

// 8. the warning rule (contract rule 3)
ok("warn: only when the helper cannot hold it and a restart could land",
   L.warns(canHold: false, rebootMode: "active", ai: false, sentryRestartH: 0) && L.warns(canHold: false, rebootMode: "watch", ai: true, sentryRestartH: 8)
   && !L.warns(canHold: false, rebootMode: "watch", ai: true, sentryRestartH: 0) && !L.warns(canHold: false, rebootMode: "off", ai: false, sentryRestartH: 8)
   && !L.warns(canHold: true, rebootMode: "active", ai: true, sentryRestartH: 8) && !L.warns(canHold: false, rebootMode: "watch", ai: false, sentryRestartH: 8))

// 9. go
var fg = L.Flow(pick: L.Pick(mode: "night", how: "until", mins: 480, at: "07:00", ai: true))
fg = L.answer(fg, key: "a", yes: true, meetings: ms, now: base, tz: tz)
if let j = L.goJSON(fg, meetings: [L.Meeting(key: "a", title: "x", start: base + H)], now: base, tz: tz),
   let o = (try? JSONSerialization.jsonObject(with: Data(j.utf8))) as? [String: Any] {
  ok("go: {mode, until, ai, skip, how, mins} with until as ISO", o["mode"] as? String == "night" && o["ai"] as? Bool == true && o["skip"] as? [String] == ["a"]
     && (o["until"] as? String) == "2026-12-12T03:00:00.000Z" && o["how"] as? String == "until" && o["mins"] as? Int == 480 && o.count == 6)
} else { ok("go: json", false) }

// 10. the wake card
let wd: [String: Any] = ["id": "w1", "words": ["title": "You slept for 7 h 32 min", "lines": ["Last night 7 h 10 min", "Average 7 h 2 min", ""], "close": "Close"],
                         "nights": [["day": "Mon", "mins": 420], ["day": "Tue", "mins": 452], ["day": "Wed", "mins": -5], ["day": "2026-12-11-and-more", "mins": 600]]]
let w = L.wake(wd)
ok("wake card: read, empty lines and bad nights dropped", w?.title == "You slept for 7 h 32 min" && w?.lines.count == 2 && w?.nights.count == 3 && w?.nights.last?.day == "2026-12-11")
ok("wake card: none without an id or a title", L.wake(["id": "x", "words": ["title": ""]]) == nil && L.wake(["words": ["title": "a"]]) == nil && L.wake(nil) == nil)
ok("wake card: bars against the longest night, 8 h at least", L.bars([L.Night(day: "a", mins: 240), L.Night(day: "b", mins: 600)]) == [0.4, 1]
   && L.bars([L.Night(day: "a", mins: 240)]) == [0.5])
ok("wake card: its size grows with its lines and nights", L.wakeSize(w!).height > L.wakeSize(L.WakeCard(id: "x", title: "t", lines: [], close: "c", nights: [])).height)

// 11. Escape and the island card kinds
ok("Escape cancels the chooser and closes the wake card; a double click closes neither",
   CheckInCore.closesOnEsc(.lull) && CheckInCore.closesOnEsc(.woke) && !CheckInCore.closesOnDoubleClick(.lull, clicks: 2) && !CheckInCore.closesOnDoubleClick(.woke, clicks: 2))
ok("1.87 rules unchanged: progress closes on Escape and a double click, bedtime on neither",
   CheckInCore.closesOnEsc(.progress) && !CheckInCore.closesOnEsc(.bed) && CheckInCore.closesOnDoubleClick(.progress, clicks: 2))
let ot = L.openTones(landAt: CheckInCore.settle(CheckInCore.out))
ok("open sound: a soft swoop then two quiet notes, all quiet and short", ot.count == 3 && ot.allSatisfy { $0.peak <= 0.08 && $0.dur <= 0.25 } && ot[0].to! > ot[0].f
   && ot[1].at > ot[0].at && ot[2].at > ot[1].at)

// 12. the page's own answers (core/lullaby.ts), when tests/lull-island-page-numbers.mjs made them
// 12. Gate 2 (Astra 4): the cards belong to one unlock of one owner (the bedtime card's BedSession.step)
var ses: String? = nil
func hear(_ msg: [String: Any]) -> Bool {   // what LullIsland.closeFromPage does with a lull:close: true when every card goes
  let p = BedSession.parse(msg)
  guard p.drop || p.sid != nil else { return false }
  let st = BedSession.step(current: ses, sid: p.sid, drop: p.drop); ses = st.next; return st.drop
}
ok("session: none heard yet, nothing may open", !L.mayOpen(session: ses))
ok("session: an unlock names one; a card opens in it", !hear(["type": "lull:close", "sid": "s1"]) && L.mayOpen(session: ses) && L.current("s1", ses))
let chooserIn = ses, wakeIn = ses
ok("session: the vault locks: every card goes, none may open", hear(["type": "lull:close", "drop": true]) && !L.mayOpen(session: ses) && !L.current(chooserIn, ses) && !L.current(wakeIn, ses))
ok("session: the same owner unlocks again: the old chooser and wake card are stale", !hear(["type": "lull:close", "sid": "s2"]) && !L.current(chooserIn, ses) && L.current("s2", ses))
ok("session: another owner's unlock takes away the cards of the one before", hear(["type": "lull:close", "sid": "s3"]) && !L.current("s2", ses))
ok("session: the same session again (a sleep started elsewhere) keeps it", !hear(["type": "lull:close", "sid": "s3"]) && L.current("s3", ses))
ok("session: a plain lull:close (an older page) changes nothing about it", !hear(["type": "lull:close"]) && ses == "s3")
ok("session: go and setup name the session", { () -> Bool in
  guard let j = L.goJSON(fg, meetings: [], now: base, tz: tz, sid: "s3"), let o = (try? JSONSerialization.jsonObject(with: Data(j.utf8))) as? [String: Any] else { return false }
  return o["sid"] as? String == "s3" && o.count == 7 && L.setupID(sid: "s3") == "setup|s3" && L.setupID(sid: nil) == "setup"
}())
ok("session: no card counts without its own session", !L.current(nil, "s3") && !L.current("s3", nil) && !L.current(nil, nil))

// 12b. Gate 2 round 2 (Astra 5): a card is shown only when its CONTENTS come from the current unlock. Both pages name the
// unlock their card was built from (sid in lull:open and lull:woke); LullIsland.handle drops any other before it draws.
ok("origin: a card from the current unlock opens", L.fromSession("s3", ses))
ok("origin: a delayed card from account A after B unlocked is dropped", { () -> Bool in
  var s: String? = nil
  func h(_ m: [String: Any]) { let p = BedSession.parse(m); if p.drop || p.sid != nil { s = BedSession.step(current: s, sid: p.sid, drop: p.drop).next } }
  h(["type": "lull:close", "sid": "sidA"])
  let fromA: [String: Any] = ["type": "lull:open", "card": cardDict, "sid": "sidA"]
  h(["type": "lull:close", "drop": true]); h(["type": "lull:close", "sid": "sidB"])
  return !L.fromSession(fromA["sid"], s) && L.fromSession("sidB", s)
}())
ok("origin: no sid (an older page), a bad sid, or no session: nothing opens",
   !L.fromSession(nil, "s3") && !L.fromSession("", "s3") && !L.fromSession(7, "s3") && !L.fromSession("s 3", "s3")
   && !L.fromSession(String(repeating: "s", count: 65), String(repeating: "s", count: 65)) && !L.fromSession("s3", nil))
ok("origin: LullIsland.handle checks the card's own unlock before lull:open and lull:woke draw anything", { () -> Bool in
  guard let path = ProcessInfo.processInfo.environment["LULL_SRC"], let t = try? String(contentsOfFile: path, encoding: .utf8), let a = t.range(of: "func handle(_ type: String"),
        let b = t.range(of: "// ---------- the chooser", range: a.upperBound..<t.endIndex) else { return false }
  let body = String(t[a.upperBound..<b.lowerBound])
  guard let g = body.range(of: "L.fromSession(msg[\"sid\"], session)") ?? body.range(of: "LullIslandCore.fromSession(msg[\"sid\"], session)"),
        let o = body.range(of: "fromPage(msg[\"card\"])"), let w = body.range(of: "wokeFromPage(msg[\"card\"])") else { return false }
  return g.lowerBound < o.lowerBound && g.lowerBound < w.lowerBound
}())

// 13. Gate 2 (Astra 7): Sleep now waits for the helper's answer
ok("go: no answer yet waits (it never skips the warning)", L.onGo(step: .ai, canHold: nil, warn: nil) == .wait)
ok("go: the helper cannot hold and a restart could land: the warning step", L.onGo(step: .ai, canHold: false, warn: true) == .helper)
ok("go: the helper holds, or nothing could restart: Sleep", L.onGo(step: .ai, canHold: true, warn: false) == .send && L.onGo(step: .ai, canHold: false, warn: false) == .send)
ok("go: Sleep anyway on the warning step sends", L.onGo(step: .helper, canHold: false, warn: true) == .send)
ok("go: the wait is bounded from the ask", L.waitLeft(askedAt: 100, now: 100) == L.helperWait && L.waitLeft(askedAt: 100, now: 103) == L.helperWait - 3 && L.waitLeft(askedAt: 100, now: 200) == 0 && L.helperWait >= 6 + 1.5)
// The timeout counts as not answering: with Auto reboot Active the warning shows, exactly as a late "cannot hold" would.
let timedOut = L.warns(canHold: false, rebootMode: "active", ai: false, sentryRestartH: 0)
ok("go: a timeout with Auto reboot Active shows Set up and Sleep anyway", L.onGo(step: .ai, canHold: false, warn: timedOut) == .helper)

if let p = ProcessInfo.processInfo.environment["LULL_PAGE"], let raw = FileManager.default.contents(atPath: p),
   let o = (try? JSONSerialization.jsonObject(with: raw)) as? [String: Any] {
  let pc = o["const"] as? [String: Any] ?? [:]
  ok("page: the same constants", (pc["BUFFER_H"] as? Int) == L.bufferH && (pc["MAX_RESTART_H"] as? Int) == L.maxRestartH && (pc["ADJUST_LEAD_MIN"] as? Int) == L.adjustLeadMin
     && (pc["ADJUST_STEP_MIN"] as? Int) == L.adjustStepMin && (pc["TOO_SOON_MIN"] as? Int) == L.tooSoonMin && (pc["SKIP_MAX"] as? Int) == L.skipMax)
  ok("page: the same durations", (pc["DURATIONS"] as? [Int]) == L.durations)
  // Every key the Mac card reads is one the page sends.
  let pw = (o["words"] as? [String: Any]) ?? [:]
  let need = ["title", "sleepTitle", "sleepBullets", "nightTitle", "nightBullets", "pick", "next", "back", "cancel", "go", "howLong", "forTab", "untilTab",
              "wakeLine", "meetTitle", "meetTitleOne", "meetAsk", "meetYes", "meetNo", "meetMoved", "meetSoon", "aiTitle", "aiYes", "aiNo", "aiLine",
              "helperTitle", "helperLine", "helperSetup", "helperAnyway", "hours", "mins"]
  let missing = need.filter { pw[$0] == nil }
  let drift = L.Words.fallback.filter { k, v in (pw[k] as? String).map { $0 != v } ?? false }.map { $0.key }.sorted()
  ok("page: the Mac's fallback words are the page's own, word for word\(drift.isEmpty ? "" : " (differ: \(drift))")", drift.isEmpty)
  ok("page: sends every word the Mac card draws\(missing.isEmpty ? "" : " (missing \(missing))")", missing.isEmpty)
  var same = 0, diff: [String] = []
  for case let c as [String: Any] in (o["inWindow"] as? [Any]) ?? [] {
    let r = L.inWindow((c["start"] as! NSNumber).doubleValue, now: (c["now"] as! NSNumber).doubleValue, until: (c["until"] as! NSNumber).doubleValue)
    if r == (c["out"] as? Bool) { same += 1 } else { diff.append("inWindow \(c)") }
  }
  for case let c as [String: Any] in (o["adjusted"] as? [Any]) ?? [] {
    let r = L.adjustedWake(((c["starts"] as? [NSNumber]) ?? []).map { $0.doubleValue }, now: (c["now"] as! NSNumber).doubleValue)
    // The page answers null, "soon" or the time.
    let e = c["out"]
    let same1 = r == nil ? (e == nil || e is NSNull) : r!.soon ? (e as? String) == "soon" : (e as? NSNumber)?.doubleValue == r!.at
    if same1 { same += 1 } else { diff.append("adjusted \(c) mac \(String(describing: r))") }
  }
  for case let c as [String: Any] in (o["restart"] as? [Any]) ?? [] {
    let r = L.restartMinutes((c["t"] as! NSNumber).intValue, now: (c["now"] as! NSNumber).doubleValue, until: (c["until"] as! NSNumber).doubleValue)
    if r == (c["out"] as? NSNumber)?.intValue { same += 1 } else { diff.append("restart \(c) mac \(String(describing: r))") }
  }
  for case let c as [String: Any] in (o["durText"] as? [Any]) ?? [] {
    let r = L.dur((c["m"] as! NSNumber).intValue, L.Words(o["words"]))
    if r == (c["out"] as? String) { same += 1 } else { diff.append("durText \(c) mac \(r)") }
  }
  for case let c as [String: Any] in (o["nextAt"] as? [Any]) ?? [] {
    let r = L.nextAt(c["at"] as! String, after: (c["now"] as! NSNumber).doubleValue, tz: c["tz"] as! String)
    if r == (c["out"] as? NSNumber)?.doubleValue { same += 1 } else { diff.append("nextAt \(c) mac \(String(describing: r))") }
  }
  ok("page: every case gives the same answer (\(same) cases)", diff.isEmpty && same > 20)
  diff.prefix(8).forEach { print("  differs: \($0)") }
} else {
  print("# page numbers not given (LULL_PAGE): only the Mac's own cases ran")
}

print("\(n - bad)/\(n) passed")
exit(bad == 0 ? 0 : 1)
