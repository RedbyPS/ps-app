import Foundation
import CoreGraphics

// Master 1.88 Lullaby on the Mac island: the pure rules of the Sleep chooser and the "You slept for X" card (LullIsland.swift
// draws them). No window, no clock of its own, no sound played: tests/lull-island-test.sh runs every rule here.
//
// The page builds the card (web src/core/lullaby.ts) and sends {type:"lull:open", card}. Everything the card draws
// comes in card.words; the numbers below are copies of the page's constants and rules (contract "Pure rules both sides copy"),
// and the test checks they give the same answers as core/lullaby.ts when that file is beside this tree.
//
// The chooser's steps: 1 the mode (Sleep, or Sleep mode + Night light), 2 how long or a wake time, 3 the meetings that start
// inside the sleep (only when there are some), 4 the AI question, 5 the restart helper warning (only when the helper cannot
// hold the restart and a restart could land in this sleep). Then the page hears "go|<json>", "cancel" or "setup".

enum LullIslandCore {
  // ---------- the page's constants (core/lullaby.ts) ----------
  static let bufferH = 4
  static let maxRestartH = 72
  static let adjustLeadMin = 30
  static let adjustStepMin = 5
  static let tooSoonMin = 15
  static let skipMax = 20
  /// Minutes offered: 20, 30, 45, 60, 90, then 2 h to 12 h in hours.
  static let durations: [Int] = [20, 30, 45, 60, 90] + (2...12).map { $0 * 60 }
  static let minute = 60_000.0

  // ---------- the rules (times in ms since 1970, as the page sends them) ----------
  /** D1: a meeting is inside the sleep when it starts at or after now and before the wake time. */
  static func inWindow(_ start: Double, now: Double, until: Double) -> Bool { start >= now && start < until }

  /** D2: the wake time offered for meetings answered No: 30 minutes before the earliest, rounded down to 5 minutes. `soon`:
   *  that is under 15 minutes from now, so the meeting is too soon to wake for (only Cancel or Yes then). */
  struct Adjusted: Equatable { var at: Double; var soon: Bool }
  static func adjustedWake(_ starts: [Double], now: Double) -> Adjusted? {
    guard let first = starts.min() else { return nil }
    let step = Double(adjustStepMin) * minute
    let at = ((first - Double(adjustLeadMin) * minute) / step).rounded(.down) * step
    return Adjusted(at: at, soon: at - now < Double(tooSoonMin) * minute)
  }

  /** D9: the restart timer for this sleep in minutes, from the current one `t` (0: Off). Off stays Off; a timer that already
   *  covers the sleep plus the 4 hour buffer stays; else it grows to cover it, never past 72 hours (core/lullaby.ts). */
  static func restartMinutes(_ t: Int, now: Double, until: Double) -> Int {
    guard t > 0 else { return 0 }
    let needed = Int(((until + Double(bufferH) * 60 * minute - now) / minute).rounded(.up))
    return needed > t ? min(needed, maxRestartH * 60) : t
  }

  /** The next HH:MM after `now` on this device's clock in `tz` (sleepmode.ts nextAt with tz.ts zonedToTs, the same two pass
   *  guess, so a time the clocks skip lands where the page puts it). nil for a bad time. */
  static func nextAt(_ hhmm: String, after now: Double, tz: String) -> Double? {
    guard let (h, m) = clock(hhmm) else { return nil }
    let zone = TimeZone(identifier: tz) ?? .current
    var utc = Calendar(identifier: .gregorian); utc.timeZone = TimeZone(identifier: "UTC")!
    var local = utc; local.timeZone = zone
    let day = local.dateComponents([.year, .month, .day], from: Date(timeIntervalSince1970: now / 1000))
    func off(_ ms: Double) -> Double { Double(zone.secondsFromGMT(for: Date(timeIntervalSince1970: ms / 1000))) * 1000 }
    for i in 0..<3 {
      var c = DateComponents(); c.year = day.year; c.month = day.month; c.day = (day.day ?? 1) + i
      guard let midnight = utc.date(from: c)?.timeIntervalSince1970 else { continue }
      let guess = midnight * 1000 + Double(h * 60 + m) * minute
      let first = guess - off(guess)
      let t = guess - off(first)   // the second pass settles the daylight saving edges
      if t > now { return t }
    }
    return nil
  }
  /** "07:30" as (7, 30); nil unless HH:MM with a real hour and minute. */
  static func clock(_ s: String) -> (Int, Int)? {
    guard s.count == 5, s.range(of: "^([01][0-9]|2[0-3]):[0-5][0-9]$", options: .regularExpression) != nil else { return nil }
    let p = s.split(separator: ":").compactMap { Int($0) }
    return p.count == 2 ? (p[0], p[1]) : nil
  }
  static func hhmm(_ h: Int, _ m: Int) -> String {
    let t = ((h * 60 + m) % 1440 + 1440) % 1440
    return String(format: "%02d:%02d", t / 60, t % 60)
  }
  /** The wake time picker's steps: the minutes move in 5, the hours in 1, and both wrap round the day. */
  static func stepAt(_ s: String, minutes d: Int) -> String {
    let (h, m) = clock(s) ?? (7, 0)
    let t = h * 60 + m
    guard abs(d) == adjustStepMin else { return hhmm(0, t + d) }
    // A time off the 5 minute grid (the page's own pick) lands on it: up to the next mark, down to the one below.
    if d > 0 { return hhmm(0, (t / 5 + 1) * 5) }
    return hhmm(0, t % 5 == 0 ? t - 5 : (t / 5) * 5)
  }

  // ---------- the card from the page ----------
  struct Meeting: Equatable { var key: String; var title: String; var start: Double }
  struct Pick: Equatable {
    var mode = "quiet"      // "quiet" (Sleep) or "night" (Sleep mode + Night light)
    var how = "for"         // "for" a duration or "until" a wake time
    var mins = 480
    var at = "07:00"
    var ai = false
  }
  struct Card {
    var id: String
    var words: Words
    var look: [String: Any]
    var pick: Pick
    var meetings: [Meeting]
    var now: Double
    var tz: String
    var durations: [Int]
  }
  /** {type:"lull:open", card}, checked. nil for anything that is not a card (nothing opens). */
  static func card(_ v: Any?) -> Card? {
    guard let d = v as? [String: Any], let id = d["id"] as? String, !id.isEmpty, id.count <= 64 else { return nil }
    let num = { (x: Any?) -> Double? in (x as? NSNumber).map { $0.doubleValue }.flatMap { $0.isFinite ? $0 : nil } }
    var p = Pick()
    if let o = d["pick"] as? [String: Any] {
      if let m = o["mode"] as? String, m == "quiet" || m == "night" { p.mode = m }
      if let h = o["how"] as? String, h == "for" || h == "until" { p.how = h }
      if let n = num(o["mins"]), n >= 1, n <= 24 * 60 { p.mins = Int(n) }
      if let a = o["at"] as? String, clock(a) != nil { p.at = a }
      if let b = o["ai"] as? Bool { p.ai = b }
    }
    var meets: [Meeting] = []
    for m in (d["meetings"] as? [Any]) ?? [] {
      guard let o = m as? [String: Any], let k = o["key"] as? String, !k.isEmpty, k.count <= 300, let s = num(o["start"]) else { continue }
      let t = ((o["title"] as? String) ?? "").replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
      meets.append(Meeting(key: k, title: String(t.prefix(80)), start: s))
      if meets.count >= 50 { break }
    }
    meets.sort { $0.start < $1.start }
    var durs = ((d["durations"] as? [Any]) ?? []).compactMap { num($0).map { Int($0) } }.filter { $0 >= 1 && $0 <= 24 * 60 }
    if durs.isEmpty { durs = durations }
    durs = Array(durs.prefix(24))
    if !durs.contains(p.mins) && p.how == "for" { p.mins = durs.min(by: { abs($0 - p.mins) < abs($1 - p.mins) }) ?? p.mins }
    let now = num(d["now"]) ?? Date().timeIntervalSince1970 * 1000
    let tz = (d["tz"] as? String).flatMap { TimeZone(identifier: $0) != nil ? $0 : nil } ?? TimeZone.current.identifier
    return Card(id: id, words: Words(d["words"]), look: (d["look"] as? [String: Any]) ?? [:], pick: p, meetings: meets, now: now, tz: tz,
                durations: durs)
  }

  /** card.words: every string the card draws. A missing word draws the plain fallback here (the page always sends them all;
   *  the fallbacks only keep an older or broken page from drawing an empty button). */
  struct Words {
    var s: [String: String] = [:]
    var lists: [String: [String]] = [:]
    init(_ v: Any?) {
      for (k, x) in (v as? [String: Any]) ?? [:] {
        if let t = x as? String { s[k] = String(t.replacingOccurrences(of: "\n", with: " ").prefix(200)) }
        if let a = x as? [Any] { lists[k] = Array(a.compactMap { $0 as? String }.map { String($0.prefix(120)) }.prefix(6)) }
      }
    }
    subscript(_ k: String) -> String { s[k].flatMap { $0.isEmpty ? nil : $0 } ?? Words.fallback[k] ?? "" }
    func list(_ k: String) -> [String] { lists[k] ?? [] }
    /** A word with its placeholders filled: {time}, {title}, {n}, {dur}. */
    func fill(_ k: String, _ vals: [String: String]) -> String { LullIslandCore.fill(self[k], vals) }
    /// core/lullaby.ts LULL_WORDS as of lullweb 157e6b1, word for word (only drawn when a page sends none).
    static let fallback: [String: String] = [
      "title": "Time to sleep", "sleepTitle": "Sleep", "nightTitle": "Sleep mode + Night light", "pick": "Choose", "next": "Next",
      "back": "Back", "cancel": "Cancel", "go": "Sleep now", "howLong": "How long?", "forTab": "For", "untilTab": "Until",
      "wakeLine": "Wake at {time}", "meetTitle": "{n} meetings while you sleep", "meetTitleOne": "1 meeting while you sleep",
      "meetAsk": "Okay to miss it?", "meetYes": "Yes, silence it", "meetNo": "No", "meetMoved": "Wake at {time} instead",
      "meetSoon": "{title} is too soon to wake for", "aiTitle": "Is AI working in the background?", "aiYes": "Yes", "aiNo": "No",
      "aiLine": "Yes keeps your Mac awake if the charger goes.", "helperTitle": "Your restart timer cannot be moved",
      "helperLine": "The Master helper is not working, so your Mac may restart while you sleep.", "helperSetup": "Set up",
      "helperAnyway": "Sleep anyway", "hours": "{n} h", "mins": "{n} min",
    ]
  }
  static func fill(_ s: String, _ vals: [String: String]) -> String {
    var out = s
    for (k, v) in vals { out = out.replacingOccurrences(of: "{\(k)}", with: v) }
    return out
  }
  /** 90 as "1 h 30", 480 as "8 h", 45 as "45 min", in the card's own words (core/lullaby.ts durText). */
  static func dur(_ mins: Int, _ w: Words) -> String {
    let r = max(0, mins), h = r / 60, m = r % 60
    if h == 0 { return w.fill("mins", ["n": "\(m)"]) }
    return w.fill("hours", ["n": "\(h)"]) + (m > 0 ? String(format: " %02d", m) : "")
  }
  /** A time on this device's clock: "07:30", or "7:30 AM" with the 12 hour clock. */
  static func timeText(_ ms: Double, tz: String, h12: Bool) -> String {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = TimeZone(identifier: tz) ?? .current
    let c = cal.dateComponents([.hour, .minute], from: Date(timeIntervalSince1970: ms / 1000))
    let h = c.hour ?? 0, m = c.minute ?? 0
    if !h12 { return String(format: "%02d:%02d", h, m) }
    return String(format: "%d:%02d %@", h % 12 == 0 ? 12 : h % 12, m, h < 12 ? "AM" : "PM")
  }

  // ---------- the steps ----------
  enum Step: Int, Equatable { case mode = 1, when, meetings, ai, helper }
  /** What the chooser knows so far. `answers`: meeting key to true (okay to miss) or false (wake before it). */
  struct Flow: Equatable {
    var pick: Pick
    var answers: [String: Bool] = [:]
    /// A wake time moved before a meeting answered No (ms); nil: the wake time the person picked.
    var moved: Double?
    /// The restart helper cannot hold the restart and a restart could land in this sleep (nil: not known yet).
    var warn: Bool?
  }
  /** The planned wake time: the moved one, else the duration from now or the next HH:MM. */
  static func until(_ f: Flow, now: Double, tz: String) -> Double {
    if let m = f.moved { return m }
    if f.pick.how == "until", let t = nextAt(f.pick.at, after: now, tz: tz) { return t }
    return now + Double(f.pick.mins) * minute
  }
  /** The meetings inside the sleep as picked (before any move). */
  static func inside(_ ms: [Meeting], _ f: Flow, now: Double, tz: String) -> [Meeting] {
    var g = f; g.moved = nil
    let u = until(g, now: now, tz: tz)
    return ms.filter { inWindow($0.start, now: now, until: u) }
  }
  /** The meetings the pop up lists: inside the picked sleep, and still inside after a move (a meeting after the moved wake
   *  time is no longer missed, so it drops off the list). */
  static func listed(_ ms: [Meeting], _ f: Flow, now: Double, tz: String) -> [Meeting] {
    let all = inside(ms, f, now: now, tz: tz)
    guard let m = f.moved, let first = all.filter({ f.answers[$0.key] == false }).map({ $0.start }).min() else { return all }
    // The meeting the wake time moved for stays (its No shows); later ones are outside the moved sleep now.
    return all.filter { $0.start < m || ($0.start <= first && f.answers[$0.key] == false) }
  }
  /** After an answer on the pop up: the wake time moves before the earliest meeting answered No (D2), unless that is too
   *  soon. Answers for meetings no longer inside stay but count for nothing. */
  static func answer(_ f: Flow, key: String, yes: Bool, meetings ms: [Meeting], now: Double, tz: String) -> Flow {
    var g = f
    g.answers[key] = yes
    let all = inside(ms, g, now: now, tz: tz)
    let noStarts = all.filter { g.answers[$0.key] == false }.map { $0.start }
    if let a = adjustedWake(noStarts, now: now), !a.soon { g.moved = a.at } else { g.moved = nil }
    return g
  }
  /** A meeting too soon to wake for: its No is not offered (only Cancel or Yes). */
  static func tooSoon(_ m: Meeting, now: Double) -> Bool { adjustedWake([m.start], now: now)?.soon ?? true }
  /** Every listed meeting has its answer, and none is a No that could not move the wake time. */
  static func meetingsDone(_ ms: [Meeting], _ f: Flow, now: Double, tz: String) -> Bool {
    listed(ms, f, now: now, tz: tz).allSatisfy { m in
      guard let a = f.answers[m.key] else { return false }
      return a || !tooSoon(m, now: now)
    }
  }
  /** The keys answered Yes that are inside the final sleep (the page silences only those), at most 20. */
  static func skip(_ ms: [Meeting], _ f: Flow, now: Double, tz: String) -> [String] {
    let u = until(f, now: now, tz: tz)
    return Array(ms.filter { inWindow($0.start, now: now, until: u) && f.answers[$0.key] == true }.map { $0.key }.prefix(skipMax))
  }
  /** The step after `s`. The meetings step only when meetings start inside the sleep; the helper step only when it warns. */
  static func next(_ s: Step, _ f: Flow, meetings ms: [Meeting], now: Double, tz: String) -> Step? {
    switch s {
    case .mode: return .when
    case .when: return inside(ms, f, now: now, tz: tz).isEmpty ? .ai : .meetings
    case .meetings: return .ai
    case .ai: return f.warn == true ? .helper : nil
    case .helper: return nil
    }
  }
  static func back(_ s: Step, _ f: Flow, meetings ms: [Meeting], now: Double, tz: String) -> Step? {
    switch s {
    case .mode: return nil
    case .when: return .mode
    case .meetings: return .when
    case .ai: return inside(ms, f, now: now, tz: tz).isEmpty ? .when : .meetings
    case .helper: return .ai
    }
  }
  /** What could restart the Mac in this sleep (contract rule 3): Auto reboot Active, or AI Yes with Sentry's restart if not
   *  unlocked switched on (Sentry would arm it if the power goes). With the helper unable to hold it, the warning shows. */
  static func warns(canHold: Bool, rebootMode: String, ai: Bool, sentryRestartH: Int) -> Bool {
    !canHold && (rebootMode == "active" || (ai && sentryRestartH > 0))
  }

  /** The id sent with "go": {mode, until, ai, skip}, until as ISO, plus how and mins so the next chooser starts from them
   *  (core/lullaby.ts readGo keeps them for the last pick), and `sid`, the page session the chooser was opened in (Gate 2). */
  static func goJSON(_ f: Flow, meetings ms: [Meeting], now: Double, tz: String, sid: String? = nil) -> String? {
    let u = until(f, now: now, tz: tz)
    let iso = ISO8601DateFormatter()
    iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    var o: [String: Any] = ["mode": f.pick.mode, "until": iso.string(from: Date(timeIntervalSince1970: u / 1000)), "ai": f.pick.ai,
                            "skip": skip(ms, f, now: now, tz: tz), "how": f.pick.how, "mins": f.pick.mins]
    if let sid { o["sid"] = sid }
    guard let d = try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]) else { return nil }
    return String(data: d, encoding: .utf8)
  }

  // ---------- Gate 2 (Astra 4): the cards belong to one unlock of one owner ----------
  // The page's main window names its session in {type:"lull:close", sid} and says {type:"lull:close", drop: true} on a lock
  // (web core/lullaby.ts lullSessionMsg); the step is the bedtime card's own (BedSessionCore.swift BedSession.step).
  // A chooser or a wake card opens only with a session, carries the one it opened in, and is taken away (on screen, waiting
  // or queued) the moment that session changes or drops. "go" and "setup" name it, so the page acts only on its own.
  // Nothing here touches the mute or the alerts: an unknown sleep state still never unmutes (LullSystem, lull:apply only).
  /** A card may open now (an owner is in the vault). */
  static func mayOpen(session: String?) -> Bool { session != nil }
  /** A card opened in session `card` still belongs to the session `now`. */
  static func current(_ card: String?, _ now: String?) -> Bool { card != nil && card == now }
  /** Gate 2 round 2 (Astra 5): a lull:open or lull:woke names the unlock its CONTENTS came from (the main page's session;
   *  the Tab list names the one in the mirror state it built the card from). It is shown only while that is the current
   *  session: a card from before a lock or from another owner, or naming none, is dropped before anything draws. */
  static func fromSession(_ sid: Any?, _ now: String?) -> Bool {
    guard let s = sid as? String, !s.isEmpty, s.count <= 64,
          s.unicodeScalars.allSatisfy({ ("a"..."z").contains($0) || ("A"..."Z").contains($0) || ("0"..."9").contains($0) || $0 == "_" || $0 == "-" }) else { return false }
    return current(s, now)
  }
  /** Set up on the helper warning, naming the session. */
  static func setupID(sid: String?) -> String { sid.map { "setup|\($0)" } ?? "setup" }

  // ---------- Gate 2 (Astra 7): Sleep now waits for the helper's answer ----------
  /** How long the chooser waits for the restart helper's answer, from the moment it asked (AutoReboot.check: up to
   *  HelperCheckCore.onWait 6 s of tries plus one 1.5 s answer; a little more for the hop back). After it the helper counts
   *  as not answering. */
  static let helperWait = 8.0
  enum GoNext: Equatable { case send, helper, wait }
  /** Sleep now pressed (or Sleep anyway on the warning): send "go", show the warning step, or hold until the helper's
   *  answer (or helperWait) is in. The warning is never skipped because the answer was late. */
  static func onGo(step: Step, canHold: Bool?, warn: Bool?) -> GoNext {
    if step == .helper { return .send }
    guard canHold != nil else { return .wait }
    return warn == true ? .helper : .send
  }
  /** Seconds still to wait for the helper (0: give up now and count it as not answering). */
  static func waitLeft(askedAt: Double, now: Double) -> Double { max(0, helperWait - max(0, now - askedAt)) }

  // ---------- the wake card ({type:"lull:woke", card}) ----------
  struct Night: Equatable { var day: String; var mins: Int }
  struct WakeCard: Equatable {
    var id: String
    var title: String
    var lines: [String]
    var close: String
    var nights: [Night]
  }
  static func wake(_ v: Any?) -> WakeCard? {
    guard let d = v as? [String: Any], let id = d["id"] as? String, !id.isEmpty, id.count <= 64,
          let w = d["words"] as? [String: Any] else { return nil }
    let one = { (x: Any?, n: Int) -> String in String(((x as? String) ?? "").replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces).prefix(n)) }
    let title = one(w["title"], 80)
    guard !title.isEmpty else { return nil }
    let lines = ((w["lines"] as? [Any]) ?? []).map { one($0, 80) }.filter { !$0.isEmpty }.prefix(4)
    let nights = ((d["nights"] as? [Any]) ?? []).compactMap { x -> Night? in
      guard let o = x as? [String: Any], let m = (o["mins"] as? NSNumber)?.intValue, m >= 0, m <= 24 * 60 else { return nil }
      return Night(day: one(o["day"], 10), mins: m)
    }.suffix(7)
    let close = one(w["close"], 24)
    return WakeCard(id: id, title: title, lines: Array(lines), close: close.isEmpty ? "Close" : close, nights: Array(nights))
  }
  /** The bars' heights, 0 to 1, against the longest night (and never less than 8 hours as the top, so one short night does
   *  not look full). */
  static func bars(_ ns: [Night]) -> [Double] {
    let top = Double(max(480, ns.map { $0.mins }.max() ?? 0))
    return ns.map { Double($0.mins) / top }
  }

  // ---------- sizes ----------
  static let chooserSize = CGSize(width: 640, height: 412)
  static func wakeSize(_ c: WakeCard) -> CGSize {
    CGSize(width: 440, height: 96 + CGFloat(c.lines.count) * 22 + (c.nights.isEmpty ? 0 : 92) + 44)
  }

  // ---------- the sound of opening (the island tones' style, made in code) ----------
  struct Tone: Equatable { let f: Double; let to: Double?; let dur: Double; let peak: Double; let wave: Int; let at: Double }
  /** A soft swoop up as the island lifts off, then two quiet bell notes as the card lands in the middle. */
  static func openTones(landAt: Double) -> [Tone] {
    [Tone(f: 520, to: 980, dur: 0.2, peak: 0.045, wave: 0, at: 0.02),
     Tone(f: 784, to: nil, dur: 0.18, peak: 0.06, wave: 0, at: max(0.2, landAt * 0.55)),
     Tone(f: 1175, to: nil, dur: 0.22, peak: 0.04, wave: 0, at: max(0.26, landAt * 0.55 + 0.07))]
  }
}
