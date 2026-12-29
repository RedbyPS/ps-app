// The Annoying 15 min reminders' rules on a Mac, pure (no window, no clock, no storage): the same as web
// src/core/remind.ts (cycleDay, windowOn, openWindow, nextStart, remStatus, remNextWake). tests/reminders-test.sh
// checks them with the same numbers as the page's tests/remind.test.ts.
import Foundation

enum RemMath {
  /// One reminder as the page hands it over (core/remind.ts PlanItem): every word already worked out.
  struct Item: Equatable {
    var id: String
    var on = true
    var pill = "Daily reminder"
    var text = ""
    var at = "02:00", until = "06:00"
    var days = [0, 1, 2, 3, 4, 5, 6]          // the days a window may START on, 0 Sunday to 6 Saturday
    var tz = ""                               // "" = this Mac's zone
    var snooze = 15                           // minutes
    var later = "Remind me in 15 mins"
    var yes = "Yes"
    var word = "Yes"
    var click = false
    var bg = "#28121e", accent = "#ec4e86", ink = "#ffffff"
    var sound = "none"                        // none, soft, alarm, own
    var vol = 0.8
    var done = ""                             // the window day confirmed ("2026-11-10")
    var snoozeUntil = 0.0                     // ms
    var stateAt = 0.0                         // ms of that state's last change
    // V1.55, reminders on tasks ("" on the list's own): the task's id (Open task), the one day of a once reminder,
    // and the third button's words ("Open task").
    var task = ""
    var date = ""
    var open = ""
    // Master 1.65 Checklist reminder (web core/chkremind.ts): a card with a few choices instead of Yes and Remind me in. `sure` is
    // the choice that asks "Are you sure?" and wants `word` typed (-1: none), `ask` is that box's line. Empty `choices` = the usual card.
    var choices: [String] = []
    var sure = -1
    var ask = ""
    // Master 1.73 (web core/duealerts.ts): `one` = only the confirm button (the Priority 1 alarm's "I acknowledge", no snooze);
    // `ring` = its sound loops while the card is up, for Reminders.ringFor at most, like an alarm.
    var one = false
    var ring = false

    var json: [String: Any] {
      ["id": id, "on": on, "pill": pill, "text": text, "at": at, "until": until, "days": days, "tz": tz, "snooze": snooze, "later": later,
       "yes": yes, "word": word, "click": click, "bg": bg, "accent": accent, "ink": ink, "sound": sound, "vol": vol, "done": done,
       "snoozeUntil": snoozeUntil, "stateAt": stateAt, "task": task, "date": date, "open": open, "choices": choices, "sure": sure, "ask": ask, "one": one, "ring": ring]
    }
  }

  static let hhmm = #"^([01][0-9]|2[0-3]):[0-5][0-9]$"#
  static let maxItems = 80                    // the list's 20 and 60 on tasks (core/remind.ts REM_ALL_MAX)
  static let dayPattern = #"^\d{4}-\d{2}-\d{2}$"#
  static let taskPattern = "^[A-Za-z0-9-]{1,64}$"
  static func okTime(_ v: Any?) -> String? { (v as? String).flatMap { $0.range(of: hhmm, options: .regularExpression) != nil ? $0 : nil } }
  static func okHex(_ v: Any?, _ def: String) -> String {
    guard let s = (v as? String)?.lowercased(), s.range(of: "^#[0-9a-f]{6}$", options: .regularExpression) != nil else { return def }
    return s
  }
  // ---------- readable words on any background (V1.58, the same as web core/remind.ts inkFor) ----------
  static let minContrast = 4.5
  static func rgb(_ hex: String) -> (Double, Double, Double) {
    let n = Int(okHex(hex, "#000000").dropFirst(), radix: 16) ?? 0
    return (Double((n >> 16) & 255), Double((n >> 8) & 255), Double(n & 255))
  }
  /// Relative luminance 0 (black) to 1 (white).
  static func luma(_ hex: String) -> Double {
    func f(_ c: Double) -> Double { let s = c / 255; return s <= 0.03928 ? s / 12.92 : pow((s + 0.055) / 1.055, 2.4) }
    let (r, g, b) = rgb(hex)
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  }
  /// WCAG contrast ratio, 1 to 21.
  static func contrast(_ a: String, _ b: String) -> Double {
    let x = luma(a), y = luma(b)
    return (max(x, y) + 0.05) / (min(x, y) + 0.05)
  }
  /// White or near black, whichever reads better on the background; pure black or white on a middle tone.
  static func inkFor(_ bg: String) -> String {
    let w = contrast("#ffffff", bg), d = contrast("#17121a", bg)
    if max(w, d) >= minContrast { return w > d ? "#ffffff" : "#17121a" }
    return contrast("#000000", bg) > w ? "#000000" : "#ffffff"
  }
  /// One line, no control characters, trimmed, at most `max` characters (the page cleaned it already; checked again).
  static func line(_ v: Any?, _ max: Int, _ def: String = "") -> String {
    guard let s = v as? String else { return def }
    let one = String(String.UnicodeScalarView(String(s.prefix(400)).unicodeScalars.filter { !CharacterSet.controlCharacters.contains($0) }))
    let t = String(one.trimmingCharacters(in: .whitespacesAndNewlines).prefix(max)).trimmingCharacters(in: .whitespaces)
    return t.isEmpty ? def : t
  }
  static func num(_ v: Any?) -> Double? { (v as? NSNumber)?.doubleValue }

  /// One item checked field by field; nil when it has no usable id.
  static func item(_ v: Any?) -> Item? {
    guard let o = v as? [String: Any], let id = o["id"] as? String, id.range(of: "^[a-z0-9]{1,16}$", options: .regularExpression) != nil else { return nil }
    var i = Item(id: id)
    i.on = o["on"] as? Bool ?? true
    i.pill = line(o["pill"], 30, "Daily reminder")
    i.text = line(o["text"], 80, "HAVE YOU DONE IT YET?")
    i.at = okTime(o["at"]) ?? "09:00"
    i.until = okTime(o["until"]) ?? "21:00"
    if i.until == i.at { i.until = i.at == "21:00" ? "09:00" : "21:00" }
    if let d = o["days"] as? [Any] { i.days = Array(Set(d.compactMap { ($0 as? NSNumber)?.intValue }.filter { (0...6).contains($0) })).sorted() }
    if let z = o["tz"] as? String, z.count <= 64, TimeZone(identifier: z) != nil { i.tz = z }
    i.snooze = max(1, min(240, Int((num(o["snooze"]) ?? 15).rounded())))
    i.yes = line(o["yes"], 30, "Yes")
    i.word = line(o["word"], 30, i.yes)
    i.later = line(o["later"], 40, "Remind me in \(i.snooze) mins")
    i.click = o["click"] as? Bool ?? false
    i.bg = okHex(o["bg"], "#28121e"); i.accent = okHex(o["accent"], "#ec4e86")
    // V1.58: the words' colour comes from the background when the plan has none, or one that does not read on it (an
    // old plan, a cached list, an older page's rule): never white on a light card.
    let ink = okHex(o["ink"], "")
    i.ink = !ink.isEmpty && contrast(ink, i.bg) >= minContrast ? ink : inkFor(i.bg)
    i.sound = ["none", "soft", "alarm", "own"].contains(o["sound"] as? String ?? "") ? o["sound"] as! String : "none"
    i.vol = max(0.1, min(1, num(o["vol"]) ?? 0.8))
    if let d = o["done"] as? String, d.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil { i.done = d }
    i.snoozeUntil = max(0, num(o["snoozeUntil"]) ?? 0)
    i.stateAt = max(0, num(o["stateAt"]) ?? 0)
    if let t = o["task"] as? String, t.range(of: taskPattern, options: .regularExpression) != nil {
      i.task = t
      if let d = o["date"] as? String, d.range(of: dayPattern, options: .regularExpression) != nil { i.date = d }
      i.open = line(o["open"], 30)
    }
    // Master 1.73: the nags and the Priority 1 alarm are once items on their task (web core/duealerts.ts), so they keep their one day.
    i.one = o["one"] as? Bool ?? false
    i.ring = o["ring"] as? Bool ?? false
    if let c = o["choices"] as? [Any] {
      i.choices = Array(c.prefix(3)).compactMap { x -> String? in let t = line(x, 60); return t.isEmpty ? nil : t }
      if let n = (o["sure"] as? NSNumber)?.intValue, (0..<i.choices.count).contains(n) { i.sure = n }
      i.ask = line(o["ask"], 60)
    }
    return i
  }
  /// The plan's items (`{v: 1, items: [...]}`), the broken ones left out, no id twice, at most 20.
  static func items(_ plan: Any?) -> [Item] {
    guard let p = plan as? [String: Any], let list = p["items"] as? [Any] else { return [] }
    var out: [Item] = []
    for x in list { if let i = item(x), i.id != retiredId, !out.contains(where: { $0.id == i.id }), out.count < maxItems { out.append(i) } }
    return out
  }

  // ---------- the schedule ----------
  static func zone(_ tz: String) -> TimeZone { tz.isEmpty ? .current : (TimeZone(identifier: tz) ?? .current) }
  static func cal(_ z: TimeZone) -> Calendar { var c = Calendar(identifier: .gregorian); c.timeZone = z; return c }
  static func minutes(_ hm: String) -> Int {
    let p = hm.split(separator: ":").compactMap { Int($0) }
    return p.count == 2 ? p[0] * 60 + p[1] : 0
  }
  static func key(_ y: Int, _ m: Int, _ d: Int) -> String { String(format: "%04d-%02d-%02d", y, m, d) }
  static func parts(_ day: String) -> (Int, Int, Int) {
    let p = day.split(separator: "-").compactMap { Int($0) }
    return p.count == 3 ? (p[0], p[1], p[2]) : (1970, 1, 1)
  }
  static func addDays(_ day: String, _ n: Int) -> String {
    let (y, m, d) = parts(day)
    let c = cal(TimeZone(identifier: "UTC")!)
    let t = c.date(byAdding: .day, value: n, to: c.date(from: DateComponents(year: y, month: m, day: d, hour: 12))!)!
    let x = c.dateComponents([.year, .month, .day], from: t)
    return key(x.year!, x.month!, x.day!)
  }
  static func weekday(_ day: String) -> Int {
    let (y, m, d) = parts(day)
    let c = cal(TimeZone(identifier: "UTC")!)
    return c.component(.weekday, from: c.date(from: DateComponents(year: y, month: m, day: d, hour: 12))!) - 1
  }
  /// A wall clock time on a day in a zone to the real moment (a time skipped by a clock change moves on, like the page).
  static func moment(_ day: String, _ hm: String, _ z: TimeZone) -> Date {
    let (y, m, d) = parts(day)
    let mins = minutes(hm)
    return cal(z).date(from: DateComponents(year: y, month: m, day: d, hour: mins / 60, minute: mins % 60)) ?? Date(timeIntervalSince1970: 0)
  }
  static func today(_ now: Date, _ z: TimeZone) -> (String, Int) {
    let c = cal(z).dateComponents([.year, .month, .day, .hour, .minute], from: now)
    return (key(c.year!, c.month!, c.day!), c.hour! * 60 + c.minute!)
  }
  /// The window a moment belongs to: from the start time on it is that day's, before it the day before's.
  static func cycleDay(_ i: Item, now: Date) -> String {
    let (d, m) = today(now, zone(i.tz))
    return m < minutes(i.at) ? addDays(d, -1) : d
  }
  static func window(_ i: Item, day: String) -> (start: Date, end: Date) {
    let z = zone(i.tz)
    let over = minutes(i.until) <= minutes(i.at)
    return (moment(day, i.at, z), moment(over ? addDays(day, 1) : day, i.until, z))
  }
  /// May a window start on this day? A once reminder (V1.55): that one day. Else: one of the days picked.
  static func startsOn(_ i: Item, _ day: String) -> Bool { i.date.isEmpty ? i.days.contains(weekday(day)) : day == i.date }
  /// The window open right now on a picked day.
  static func openWindow(_ i: Item, now: Date) -> (day: String, start: Date, end: Date)? {
    guard i.on, !i.days.isEmpty || !i.date.isEmpty else { return nil }
    let day = cycleDay(i, now: now), w = window(i, day: day)
    return startsOn(i, day) && now >= w.start && now < w.end ? (day, w.start, w.end) : nil
  }
  static func nextStart(_ i: Item, now: Date) -> Date? {
    guard i.on, !i.days.isEmpty || !i.date.isEmpty else { return nil }
    if !i.date.isEmpty { let s = window(i, day: i.date).start; return s > now ? s : nil }
    let (d, _) = today(now, zone(i.tz))
    for n in -1...8 {
      let day = addDays(d, n)
      guard startsOn(i, day) else { continue }
      let s = window(i, day: day).start
      if s > now { return s }
    }
    return nil
  }
  enum Status: String { case off, done, closed, snoozed, show }
  /// `done` and `snoozeUntil`: the state that counts (the plan's, or this Mac's own newer answer).
  static func status(_ i: Item, done: String, snoozeUntil: Double, now: Date) -> Status {
    if !i.on { return .off }
    if !done.isEmpty && done == cycleDay(i, now: now) { return .done }
    if openWindow(i, now: now) == nil { return .closed }
    if snoozeUntil > now.timeIntervalSince1970 * 1000 { return .snoozed }
    return .show
  }
  /// One check's answer for one reminder (Reminders.check): is its card meant to be up? `quiet` is a calendar meeting, Master Do Not
  /// Disturb for follow ups, Sleep mode or the Sentry cover. Master 1.90 (the developer, 14 Dec 2026): `lull` is an open Lullaby sleep (its Master
  /// alerts and sounds quiet, DND.lullSilences). While it lasts no card opens, even after an unlock, and one up steps aside; when it
  /// ends the next check opens whatever the schedule still shows, with done and snooze as they were. The Priority 1 alarm (`ring`)
  /// keeps its own rules, as before: Lullaby never held it.
  static func wants(_ i: Item, _ st: Status, isUp: Bool, here: Bool, quiet: Bool, lull: Bool) -> Bool {
    if quiet || (lull && !i.ring) { return false }
    switch st {
    case .show: return here || isUp
    case .closed: return isUp   // up stays up past the window; not up waits for the next one
    case .done, .snoozed, .off: return false
    }
  }
  /// The checklist card (Master 1.65) waits under the same gates; it is never an alarm.
  static func chkQuiet(quiet: Bool, lull: Bool) -> Bool { quiet || lull }
  static func nextWake(_ i: Item, snoozeUntil: Double, now: Date) -> Date? {
    var t: [Date] = []
    if let n = nextStart(i, now: now) { t.append(n) }
    if let w = openWindow(i, now: now) { t.append(w.end) }
    let s = Date(timeIntervalSince1970: snoozeUntil / 1000)
    if snoozeUntil > 0, s > now { t.append(s) }
    return t.min()
  }
  /// Does what was typed clear it? Any case, spaces at the ends trimmed; one click when `click`.
  /// Master 1.65 Checklist reminder: what its card tells the page. "away" is a card dropped before it came up; the page must hear it too, or
  /// it waits on a card that is not there and the reminder never comes again.
  static let chkOutcomes: Set<String> = ["rethink", "forgot", "sure", "esc", "away"]
  static func confirms(_ i: Item, _ typed: String) -> Bool {
    i.click || typed.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == i.word.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
  }

  // ---------- Master 1.90: same-time Priority 1 alarms share one card (the developer, 15 Dec 2026) ----------
  // The phone rings Priority 1 alarms due at the same moment as one alarm (ps-gos GymClock.alarmsDue and alarmMembers: `one`, a
  // `p` id, the same `at` and `day`), with one typed yes. The Mac does the same with the plan items the page already sends: one card
  // lists them, one typed yes acknowledges each one it showed, each with its own id and day (the usual remAct done, so nothing new
  // goes to the page). Members are fixed when the card opens: an alarm that comes later gets its own card.
  /// The id the page works out for a Priority 1 alarm (web core/duealerts.ts autoId "p"); list reminders and alarms have 8 letters.
  static let p1IdPattern = "^p[a-z0-9]{11}$"
  static func isP1Id(_ id: String) -> Bool { id.range(of: p1IdPattern, options: .regularExpression) != nil }
  /// May this item share a card? Only a Priority 1 alarm (the phone's priorityOne, plus `ring`, which only it has on a Mac plan).
  static func groupable(_ i: Item) -> Bool { i.one && i.ring && isP1Id(i.id) }
  /// The same ring moment: its day, its time and its zone (dueP1Items works all three out from the one moment).
  static func groupKey(_ i: Item) -> String { "\(i.date)|\(i.at)|\(i.tz)" }
  /// A shared card's id: "g" and a member's id (13 long, so never an item's id: those are 8 or 12 long).
  static func groupId(_ member: String) -> String { "g" + member }
  /// The cards one check wants. `wanted`: the items the usual gate wants (wants). `up`: the cards up now, `groups` the shared ones'
  /// members. A shared card keeps the members it opened with that are still wanted (none left: it goes); an item already up on its
  /// own card stays there; the rest are new: two or more Priority 1 alarms with one key share a new card, anything else gets its own.
  /// The cards come in the list's order (a shared card where its first member is).
  static func arrange(_ items: [Item], wanted: Set<String>, up: [String], groups: [String: [String]]) -> (cards: [String], groups: [String: [String]]) {
    var out: [String: [String]] = [:]
    var cardOf: [String: String] = [:]
    for gid in up { if let m = groups[gid] { let keep = m.filter { wanted.contains($0) }; if !keep.isEmpty { out[gid] = keep; keep.forEach { cardOf[$0] = gid } } } }
    for id in up where groups[id] == nil && wanted.contains(id) && cardOf[id] == nil { cardOf[id] = id }
    let fresh = items.filter { wanted.contains($0.id) && cardOf[$0.id] == nil }
    var keys: [String] = [], byKey: [String: [String]] = [:]
    for i in fresh where groupable(i) { let k = groupKey(i); if byKey[k] == nil { keys.append(k) }; byKey[k, default: []].append(i.id) }
    for k in keys {
      let m = byKey[k]!
      guard m.count > 1, let gid = m.map(groupId).first(where: { out[$0] == nil && !up.contains($0) }) else { continue }
      out[gid] = m; m.forEach { cardOf[$0] = gid }
    }
    for i in fresh where cardOf[i.id] == nil { cardOf[i.id] = i.id }
    var cards: [String] = []
    for i in items { if let c = cardOf[i.id], !cards.contains(c) { cards.append(c) } }
    return (cards, out)
  }
  /// The one typed confirm on a shared card: nil when the word does not clear every member it shows; else each member the card showed
  /// (`posted`, the ids the card drew) that is still on it, with the day its answer is for (cycleDay, as a single card's answer).
  static func groupAcks(_ members: [Item], posted: [String], typed: String, now: Date) -> [(id: String, day: String)]? {
    let shown = members.filter { posted.contains($0.id) }
    guard shown.allSatisfy({ confirms($0, typed) }) else { return nil }
    return shown.map { ($0.id, cycleDay($0, now: now)) }
  }
  /// The newest answer seen for one Priority 1 alarm (a plan's state or this Mac's own), kept so an older plan never brings it back.
  struct Mark: Codable, Equatable { var done = ""; var snoozeUntil = 0.0; var at = 0.0; var seen = 0.0 }
  static let markKeepMs = 48 * 3_600_000.0
  static let markMax = 120
  /// Stale plans (Master 1.90): a Priority 1 alarm whose plan state is older than the newest one seen takes that one. `local` is this
  /// Mac's own answers: one for an alarm that left the plan is kept as its mark (setPlan forgets the answer itself). A mark goes once
  /// its alarm has not been in a plan for 48 hours (one still in the plan never goes), and the oldest go past 120.
  static func reconcile(_ items: [Item], marks: [String: Mark], local: [String: Mark], now: Double) -> (items: [Item], marks: [String: Mark]) {
    var m = marks, out = items
    let inPlan = Set(items.filter(groupable).map(\.id))
    for (id, l) in local where isP1Id(id) && !inPlan.contains(id) && l.at > (m[id]?.at ?? 0) { m[id] = Mark(done: l.done, snoozeUntil: l.snoozeUntil, at: l.at, seen: now) }
    for k in out.indices where groupable(out[k]) {
      let id = out[k].id
      if let mk = m[id], mk.at > out[k].stateAt {
        out[k].done = mk.done; out[k].snoozeUntil = mk.snoozeUntil; out[k].stateAt = mk.at
        m[id]?.seen = now
      } else if out[k].stateAt > 0 {
        m[id] = Mark(done: out[k].done, snoozeUntil: out[k].snoozeUntil, at: out[k].stateAt, seen: now)
      } else if m[id] != nil { m[id]?.seen = now }
    }
    m = m.filter { inPlan.contains($0.key) || now - $0.value.seen < markKeepMs }
    if m.count > markMax {
      let old = m.filter { !inPlan.contains($0.key) }.sorted { $0.value.seen < $1.value.seen }.map(\.key)
      for k in old.prefix(m.count - markMax) { m[k] = nil }
    }
    return (out, m)
  }

  // ---------- the retired built in reminder (1.60) ----------
  /// The old built in daily reminder (id "fu", the follow up question) is gone for everyone. A plan or a stored list
  /// that still carries it never shows it: reminders people made themselves have other ids and stay.
  static let retiredId = "fu"
}
