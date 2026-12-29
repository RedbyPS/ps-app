// tests/reminders-lull-test.sh: Master 1.90, the Annoying reminders wait for a Lullaby sleep (Sources/RemMath.swift wants and chkQuiet),
// plus source reads that the real check, the Lullaby end and Do Not Disturb are wired to it. Fictional fixtures only, no task names.
import Foundation
setvbuf(stdout, nil, _IONBF, 0)
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
let iso = ISO8601DateFormatter()
func tb(_ day: String, _ hm: String) -> Date { iso.date(from: "\(day)T\(hm):00+04:00")! }
let ms = { (d: Date) in d.timeIntervalSince1970 * 1000 }

// The check loop of Sources/Reminders.swift check(), cards and sound left out: which cards are up, and how many times each opened.
struct Mac {
  var items: [RemMath.Item]
  var done: [String: String] = [:]
  var snooze: [String: Double] = [:]
  var up: [String] = []
  var opened: [String: Int] = [:]
  var here = true, meeting = false, dndFollowup = false, covered = false, lull = false
  mutating func check(_ now: Date) {
    let quiet = meeting || dndFollowup || covered
    var want: [String] = []
    for i in items {
      let st = RemMath.status(i, done: done[i.id] ?? "", snoozeUntil: snooze[i.id] ?? 0, now: now)
      if RemMath.wants(i, st, isUp: up.contains(i.id), here: here, quiet: quiet, lull: lull) { want.append(i.id) }
    }
    for id in want where !up.contains(id) { opened[id, default: 0] += 1 }
    up = items.map(\.id).filter { want.contains($0) }
  }
  mutating func snoozeNow(_ id: String, _ now: Date, min: Int) { snooze[id] = ms(now) + Double(min) * 60_000; up.removeAll { $0 == id } }
}

// Fictional nags as web core/duealerts.ts hands them over: one window 20:42 to 23:42, three 21:00 to 00:00, 15 minute snooze.
func nag(_ id: String, _ at: String, _ until: String) -> RemMath.Item {
  RemMath.item(["id": id, "task": "t-\(id)", "date": "2026-12-14", "at": at, "until": until, "tz": "Asia/Dubai", "snooze": 15, "open": "Open task"])!
}
let nags = [nag("na", "20:42", "23:42"), nag("nb", "21:00", "00:00"), nag("nc", "21:00", "00:00"), nag("nd", "21:00", "00:00")]
let p1 = RemMath.item(["id": "pa", "task": "t-pa", "date": "2026-12-14", "at": "20:30", "until": "23:00", "tz": "Asia/Dubai",
                       "yes": "I acknowledge", "word": "yes", "one": true, "ring": true])!

// ---------- the evening of 14 Dec, fictional: Lullaby quiet from 17:55, unlock 21:07, quiet back 21:10 ----------
var mac = Mac(items: nags)
mac.lull = true; mac.here = false
for t in ["17:56", "20:42", "21:00", "21:05"] { mac.check(tb("2026-12-14", t)) }
ok("locked under Lullaby: nothing opens", mac.up.isEmpty && mac.opened.isEmpty)
mac.here = true
mac.check(tb("2026-12-14", "21:07"))
mac.check(tb("2026-12-14", "21:07"))
ok("unlocked at 21:07 while Lullaby quiet is still on: no card", mac.up.isEmpty && mac.opened.isEmpty)
mac.lull = false   // "Master lull: Master alerts and sounds back" at 21:10: DND.onChange runs check() at once
mac.check(tb("2026-12-14", "21:10"))
ok("quiet over at 21:10: the four due cards open, once each", mac.up == ["na", "nb", "nc", "nd"] && mac.opened.values.allSatisfy { $0 == 1 } && mac.opened.count == 4)
for t in ["21:10", "21:11", "21:12"] { mac.check(tb("2026-12-14", t)) }
ok("later checks keep them up without opening them again", mac.up.count == 4 && mac.opened.values.allSatisfy { $0 == 1 })

// ---------- snoozes keep their snooze, through a Lullaby spell ----------
var s = Mac(items: [nags[1]])
s.check(tb("2026-12-14", "21:01"))
s.snoozeNow("nb", tb("2026-12-14", "21:02"), min: 15)
s.lull = true
s.check(tb("2026-12-14", "21:10"))
ok("snoozed, Lullaby starts: still away", s.up.isEmpty && s.snooze["nb"] == ms(tb("2026-12-14", "21:17")))
s.lull = false
s.check(tb("2026-12-14", "21:12"))
ok("Lullaby ends before the snooze does: it stays snoozed until 21:17", s.up.isEmpty && s.opened["nb"] == 1)
s.check(tb("2026-12-14", "21:17"))
ok("at 21:17 the snooze is over: it opens again", s.up == ["nb"] && s.opened["nb"] == 2)
var s2 = Mac(items: [nags[1]])
s2.snooze["nb"] = ms(tb("2026-12-14", "21:20")); s2.lull = true
s2.check(tb("2026-12-14", "21:25"))
ok("a snooze that ends inside Lullaby: still waits for the quiet to end", s2.up.isEmpty)
s2.lull = false; s2.check(tb("2026-12-14", "21:30"))
ok("then opens when the quiet ends, inside its window", s2.up == ["nb"])
ok("done for the day stays done after Lullaby", { var d = Mac(items: [nags[1]]); d.done["nb"] = "2026-12-14"; d.check(tb("2026-12-14", "21:30")); return d.up.isEmpty }())

// ---------- the schedule still decides ----------
var late = Mac(items: [nags[0]])
late.lull = true; late.check(tb("2026-12-14", "23:00"))
late.lull = false; late.check(tb("2026-12-14", "23:42"))
ok("Lullaby covering the whole window: skipped, no catch up after it", late.up.isEmpty && late.opened.isEmpty)
var early = Mac(items: [nags[1]])
early.lull = false; early.check(tb("2026-12-14", "20:59"))
ok("quiet over before the window opens: nothing until 21:00", early.up.isEmpty)
early.check(tb("2026-12-14", "21:00"))
ok("then it opens at 21:00 as scheduled", early.up == ["nb"])
var away = Mac(items: [nags[1]])
away.lull = true; away.check(tb("2026-12-14", "21:05")); away.here = false; away.lull = false; away.check(tb("2026-12-14", "21:10"))
ok("quiet ends while away from the Mac: waits for you to be here", away.up.isEmpty)
away.here = true; away.check(tb("2026-12-14", "21:11"))
ok("then opens when you are back", away.up == ["nb"])

// ---------- a card up when Lullaby starts steps aside ----------
var stepAside = Mac(items: [nags[1]])
stepAside.check(tb("2026-12-14", "21:01"))
stepAside.lull = true; stepAside.check(tb("2026-12-14", "21:02"))
ok("a card up when Lullaby quiet starts steps aside", stepAside.up.isEmpty)
stepAside.lull = false; stepAside.check(tb("2026-12-14", "21:03"))
ok("and comes back when it ends, inside its window", stepAside.up == ["nb"] && stepAside.opened["nb"] == 2)

// ---------- the Priority 1 alarm keeps its rules ----------
var alarm = Mac(items: [p1])
alarm.lull = true; alarm.check(tb("2026-12-14", "20:31"))
ok("the Priority 1 alarm is not held by Lullaby (as before)", alarm.up == ["pa"])
alarm.meeting = true; alarm.check(tb("2026-12-14", "20:32"))
ok("the Priority 1 alarm still waits for a meeting (as before)", alarm.up.isEmpty)

// ---------- every other gate exactly as before ----------
// The old rule, copied from Sources/Reminders.swift before 1.90.
func old(_ st: RemMath.Status, isUp: Bool, here: Bool, quiet: Bool) -> Bool {
  switch st {
  case .show: return !quiet && (here || isUp)
  case .closed: return isUp && !quiet
  case .done, .snoozed, .off: return false
  }
}
var same = true
let all: [RemMath.Status] = [.off, .done, .closed, .snoozed, .show]
for it in [nags[0], p1] { for st in all { for isUp in [false, true] { for here in [false, true] {
  for meeting in [false, true] { for dnd in [false, true] { for sleep in [false, true] { for sentry in [false, true] {
    let quiet = meeting || dnd || sleep || sentry
    if RemMath.wants(it, st, isUp: isUp, here: here, quiet: quiet, lull: false) != old(st, isUp: isUp, here: here, quiet: quiet) { same = false }
  } } } }
} } } }
ok("Lullaby off: meeting, DND followup, Sleep mode and Sentry give the same answers as before, every case", same)
var lullNever = true
for st in all { for isUp in [false, true] { for here in [false, true] { for quiet in [false, true] {
  if RemMath.wants(nags[0], st, isUp: isUp, here: here, quiet: quiet, lull: true) { lullNever = false }
  if RemMath.wants(p1, st, isUp: isUp, here: here, quiet: quiet, lull: true) != old(st, isUp: isUp, here: here, quiet: quiet) { lullNever = false }
} } } }
ok("Lullaby on: no ordinary card in any case; the alarm as before", lullNever)
ok("the checklist card waits for Lullaby and every old gate", RemMath.chkQuiet(quiet: false, lull: true) && RemMath.chkQuiet(quiet: true, lull: false)
   && !RemMath.chkQuiet(quiet: false, lull: false))

// ---------- the real wiring (source reads) ----------
let root = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
func src(_ f: String) -> String { (try? String(contentsOfFile: "\(root)/Sources/\(f)", encoding: .utf8)) ?? "" }
let rem = src("Reminders.swift"), dnd = src("DND.swift"), lull = src("LullSystem.swift"), main = src("main.swift")
let checkBody = rem.range(of: "func check() {").map { String(rem[$0.lowerBound...].prefix(2200)) } ?? ""
ok("check() reads lullNow and asks RemMath.wants for every reminder", checkBody.contains("lull = lullNow()")
   && checkBody.contains("RemMath.wants(i, st, isUp: shown.contains(i.id), here: here, quiet: quiet, lull: lull)"))
ok("check() keeps the old gates", checkBody.contains("quiet = meeting || DND.shared.mutes(\"followup\") || coveredNow()"))
ok("the checklist card uses chkQuiet in both places", checkBody.components(separatedBy: "chkQuiet || !here").count == 2
   && checkBody.contains("!chkQuiet, here || up.contains(Reminders.chkId)"))
ok("lullNow is DND's Lullaby state by default", rem.contains("var lullNow: () -> Bool = { DND.shared.lullSilences }"))
ok("the 5 second tick runs check() (the unlock and wake path)", rem.contains("Timer(timeInterval: 5, repeats: true)") && rem.contains("self?.check()"))
ok("Lullaby's alerts flip DND's Lullaby state", lull.contains("case .alerts(let on):") && lull.contains("DND.shared.setLullQuiet(on)"))
ok("DND tells its listeners when the Lullaby state changes", dnd.contains("if was != quiet { onChange.forEach { $0() } }"))
ok("DND's listeners re-run the reminders' check", main.contains("DND.shared.onChange.append { Toast.shared.dndChanged(); Reminders.shared.dndChanged()")
   && rem.contains("func dndChanged() { if timer != nil { check() } }"))
ok("no sleep or new timer added to Reminders", !rem.contains("usleep(") && !rem.contains("Thread.sleep") && rem.components(separatedBy: "Timer(timeInterval:").count == 2)
ok("DND's mutes rules are untouched by this change", dnd.contains("return (kind == \"sounds\" && (sleepQuiet || lullQuiet)) || (kind == \"meetings\" && lullMeetQuiet) || (activeLocked && mute[kind] == true)"))

print("\n\(n - bad) of \(n) passed")
if bad > 0 { exit(1) }
