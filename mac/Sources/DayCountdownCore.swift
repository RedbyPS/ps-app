import Foundation

// The day countdown on the Mac (Master 1.70; the rules are web src/core/daycount.ts, the engine src/daycount.ts). Pure values only,
// so tests/daycount-test.sh checks them without a window:
//  - DayIn: the island state's "day" part. The countdown in the island's task area, right of the task name, and the shown task's own
//    Priority 1 timer on its left (Settings, Countdown text: Countdown on the island, Priority 1 timers).
//  - DayCard: the card that comes out of the island ({type:"dayCard"}): "End day now?" with Yes and "Give me 15 more mins", or
//    "You have 4h 12m left" with Acknowledged. Esc is "15 more mins" on the first and Acknowledged on the second.
// Nothing here reads anything about 1Password or Signal.

struct DayIn: Equatable {
  /// When the day countdown reaches zero (ms since 1970), nil when it is not shown on the island.
  var end: Double?
  /// At zero, waiting for an answer.
  var zero = false
  /// The shown task's own Priority 1 timer: when its 24 hours run out (ms since 1970).
  var p1: Double?
  /// Lively near zero (Settings, Countdown text).
  var lively = true
  /// "#rrggbb" picked in Settings, or nil for the island's own colour.
  var color: String?

  static func from(_ v: Any?) -> DayIn? {
    guard let d = v as? [String: Any] else { return nil }
    func ms(_ x: Any?) -> Double? {
      guard let n = (x as? NSNumber)?.doubleValue, n.isFinite, n > 1_577_836_800_000, n < 4_102_444_800_000 else { return nil }   // 2020 to 2100
      return n
    }
    var o = DayIn()
    o.end = ms(d["end"])
    o.p1 = ms(d["p1"])
    o.zero = o.end != nil && (d["zero"] as? Bool) == true
    o.lively = (d["lively"] as? Bool) != false
    if let c = d["color"] as? String, DayCore.isHex(c) { o.color = c.lowercased() }
    return o.end == nil && o.p1 == nil ? nil : o
  }
}

struct DayCard: Equatable {
  enum Kind: String { case end, rem }
  var kind: Kind
  /// The end of day (ISO) for End day now?, the reminder's time (ISO) for a reminder.
  var key: String
  var title: String
  var yes = DayCore.wYes
  var snooze = DayCore.wSnooze
  var ack = DayCore.wAck
  var confirmsClose = false
  var closing = false
  var note: String?
  /// Master: Yes has rules to check first. The card then never says the day is ending; the list opens on the rules (App.openEndDay).
  var check = false
  /// A reminder's end of day (ms), so its words keep moving while it is up.
  var end: Double?
  /// Master 1.91: the snooze length the page takes back (DaySnoozePick), and the card's id (its page session, one unlock of one owner, and which showing).
  /// Master 1.91: both or neither; a page from before 1.91 sends neither, and the card keeps its fixed 15 more mins.
  var pick: DaySnoozePick?
  var sid: String?   // Master 1.91

  static func from(_ v: Any?) -> DayCard? {
    guard let d = v as? [String: Any], let k = Kind(rawValue: (d["kind"] as? String) ?? "") else { return nil }
    func str(_ x: Any?, _ n: Int, _ def: String) -> String {
      let s = ((x as? String) ?? "").replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
      return s.isEmpty ? def : String(s.prefix(n))
    }
    let key = str(d["key"], 40, "")
    guard DayCore.isIso(key) else { return nil }
    var c = DayCard(kind: k, key: key, title: str(d["title"], 80, k == .end ? DayCore.wEnd : DayCore.wAck))
    c.yes = str(d["yes"], 30, DayCore.wYes)
    c.snooze = str(d["snooze"], 40, DayCore.wSnooze)
    c.ack = str(d["ack"], 30, DayCore.wAck)
    c.confirmsClose = k == .end && d["confirmsClose"] as? Bool == true
    c.closing = c.confirmsClose && d["closing"] as? Bool == true
    c.check = c.confirmsClose && !c.closing && d["check"] as? Bool == true
    let note = str(d["note"], 200, "")
    c.note = c.confirmsClose && !note.isEmpty ? note : nil
    if let n = (d["end"] as? NSNumber)?.doubleValue, n.isFinite, n > 0 { c.end = n }
    if k == .rem && c.end == nil { return nil }
    if k == .end, let p = DaySnoozePick.from(d["pick"]), let sid = DaySnoozeCore.sid(d["sid"]) { c.pick = p; c.sid = sid }
    return c
  }
  /// The same card (a re-send each minute changes nothing on screen).
  func same(_ o: DayCard?) -> Bool { o != nil && o!.kind == kind && o!.key == key }
}

enum DayCore {
  /// Master: the right click menu's way to end the day (the same words as the page, web core/daycount.ts WORDS). At zero it is not early.
  static let wEndEarly = "End my day early", wEndNow = "End my day"
  static func endWords(_ d: DayIn?) -> String? { d?.end == nil ? nil : d!.zero ? wEndNow : wEndEarly }
  /// May the list come up to end the day? Only with the vault open, and never over 1Password or Signal: there the card keeps its note.
  static func mayOpenEnd(unlocked: Bool, protectedFront: Bool) -> Bool { unlocked && !protectedFront }
  static let feature = "day-countdown"
  static let wEnd = "End day now?", wYes = "Yes", wSnooze = "Give me 15 more mins", wAck = "Acknowledged", wMissed = "Missed"
  static func isHex(_ s: String) -> Bool { s.count == 7 && s.hasPrefix("#") && s.dropFirst().allSatisfy { $0.isHexDigit } }
  static func isIso(_ s: String) -> Bool {
    s.count >= 20 && s.count <= 30 && s.hasPrefix("20") && s.hasSuffix("Z") && s.allSatisfy { $0.isNumber || "-:.TZ".contains($0) }
  }

  /// "4h 12m", "3h", "35m", "45s" (the same as the page's leftWords).
  static func leftWords(_ ms: Double) -> String {
    if ms < 60_000 { return "\(max(0, Int((ms / 1000).rounded(.up))))s" }
    let m = Int((ms / 60_000).rounded(.up)), h = m / 60
    return h > 0 ? (m % 60 > 0 ? "\(h)h \(m % 60)m" : "\(h)h") : "\(m)m"
  }
  static func remindTitle(_ ms: Double) -> String { "You have \(leftWords(ms)) left" }

  /// How alive the numbers are: 0 calm, 1 a glow (an hour out), 2 warmer (15 minutes), 3 a rumble (3 minutes) and at zero.
  static func stage(_ leftMs: Double, zero: Bool) -> Int {
    if zero || leftMs <= 3 * 60_000 { return 3 }
    if leftMs <= 15 * 60_000 { return 2 }
    if leftMs <= 3_600_000 { return 1 }
    return 0
  }

  /// What goes back to the page (web src/island.ts, islandAction): ("dayEnd", "yes|<key>") or ("dayEnd", "snooze|<key>"), ("dayRem", key).
  static func answer(_ c: DayCard, _ act: String, mins: Int? = nil) -> (action: String, id: String)? {
    if let a = DaySnoozeCore.answer(c, act, mins: mins) { return a }   // Master 1.91: a card with a snooze length
    switch (c.kind, act) {
    case (.end, "yes"): return ("dayEnd", "yes|\(c.key)")
    case (.end, "snooze"), (.end, "esc"): return ("dayEnd", "snooze|\(c.key)")
    case (.rem, "ack"), (.rem, "esc"): return ("dayRem", c.key)
    default: return nil
    }
  }

  /// Held back while Sentry mode or the Sleep mode screen covers the Mac; it shows when they end.
  static func held(sentry: Bool, sleepScreen: Bool) -> Bool { sentry || sleepScreen }

  /// The real island is not on screen (switched off, hidden by its line, sent away, over a full screen app or a protected app): the
  /// card still comes out of an island, drawn for the moment, which goes straight after.
  static func needsStandIn(islandOnScreen: Bool) -> Bool { !islandOnScreen }
  /// The stand-in island: its size, how long it stays once the card is out.
  static let standInW: Double = 128, standInH: Double = 34, standInStays: Double = 0.85
}

// ---------- Master 1.91: how long "Give me 15 more mins" snoozes (the developer, 17 Dec 2026) ----------
// With the pointer on the snooze button, the wheel (or two fingers on a trackpad) changes it in 5 minute steps, from 15, and
// VoiceOver's increment and decrement do too; a click snoozes for the length shown. Scrolling never snoozes. Escape stays 15.
// No key is read for it (the card never has keyboard focus): the arrow keys stay the app in front's. The page checks the length
// again (web src/core/daycount.ts dayEndAction) and refuses anything off the 5 minute steps or out of range.

/// The range the page allows, inside this Mac's own: 5 minutes to 4 hours, in 5 minute steps, always including 15.
struct DaySnoozePick: Equatable {
  static let floor = 5, ceiling = 240, step = 5, start = 15
  var min: Int
  var max: Int
  static func from(_ v: Any?) -> DaySnoozePick? {
    guard let d = v as? [String: Any] else { return nil }
    func whole(_ x: Any?) -> Int? {
      guard let n = (x as? NSNumber)?.doubleValue, n.isFinite, n == n.rounded(), abs(n) < 100_000 else { return nil }
      return Int(n)
    }
    guard let lo = whole(d["min"]), let hi = whole(d["max"]), whole(d["step"]) == step,
          lo % step == 0, hi % step == 0, lo >= floor, hi <= ceiling, lo <= start, hi >= start else { return nil }
    return DaySnoozePick(min: lo, max: hi)
  }
  /// Kept in range and on a 5 minute step (rounded down).
  func clamp(_ m: Int) -> Int { Swift.min(max, Swift.max(min, m - ((m % DaySnoozePick.step) + DaySnoozePick.step) % DaySnoozePick.step)) }
}

/// The snooze button's own state while one End day card is up.
struct DaySnoozeState: Equatable {
  /// The card it belongs to (end of day and page session).
  var key: String?
  var sid: String?
  var mins = DaySnoozePick.start
  /// Trackpad movement not yet worth a step (points, signed).
  var sum: Double = 0
}

enum DaySnoozeInput: Equatable {
  /// dy: up is positive (the wheel or two fingers moving up adds time). precise: a trackpad or Magic Mouse. momentum: the glide
  /// after the fingers lift.
  case scroll(dy: Double, precise: Bool, momentum: Bool)
  /// VoiceOver's increment (up) and decrement: the only other way to change it.
  case arrow(up: Bool)
  case click
  case esc
}

enum DaySnoozeCore {
  /// Trackpad points for one 5 minute step. One event moves one step at most, so a fast swipe never jumps.
  static let precisePerStep: Double = 16

  /// The card's id from the page ("<session>-<showing>"): 1 to 64 letters, digits, "-" or "_". Each id answers once.
  static func sid(_ v: Any?) -> String? {
    guard let s = v as? String, !s.isEmpty, s.count <= 64, s.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }) else { return nil }
    return s
  }

  /// The state for the card now up. The same card refreshed (the page sends it each minute, the same end of day and card id,
  /// still open) keeps its length; any other card (a new showing has a new id), or the card shown afresh, starts at 15.
  static func forCard(_ s: DaySnoozeState, card: DayCard, refresh: Bool) -> DaySnoozeState {
    if refresh, s.key == card.key, s.sid == card.sid {
      var k = s
      if let p = card.pick { k.mins = p.clamp(k.mins) }
      return k
    }
    return DaySnoozeState(key: card.key, sid: card.sid)
  }

  /// One input. Returns the minutes to snooze for when it answers the card (a click, or Escape at 15), else nil. The wheel,
  /// trackpad and arrows only change the length shown.
  static func step(_ s: inout DaySnoozeState, _ i: DaySnoozeInput, pick: DaySnoozePick) -> Int? {
    switch i {
    case .click: return pick.clamp(s.mins)
    case .esc: return DaySnoozePick.start
    case .arrow(let up): move(&s, up: up, pick: pick); return nil
    case .scroll(let dy, let precise, let momentum):
      guard !momentum, dy.isFinite, dy != 0 else { return nil }
      if !precise { s.sum = 0; move(&s, up: dy > 0, pick: pick); return nil }   // one notch of the wheel, one step
      if (s.sum > 0) != (dy > 0) { s.sum = 0 }   // turned round: starts again from here
      s.sum += dy
      guard abs(s.sum) >= precisePerStep else { return nil }
      let up = s.sum > 0
      s.sum = 0   // the rest of a big move is dropped: one step per event
      move(&s, up: up, pick: pick)
      return nil
    }
  }
  private static func move(_ s: inout DaySnoozeState, up: Bool, pick: DaySnoozePick) {
    let next = pick.clamp(s.mins + (up ? DaySnoozePick.step : -DaySnoozePick.step))
    if next == s.mins { s.sum = 0 }   // at an end: nothing kept to push past it
    s.mins = next
  }

  /// The button's words: 15 is the card's own "Give me 15 more mins"; others "Give me 20 more mins", "Give me 1h 30m more".
  static func words(_ m: Int) -> String {
    if m == DaySnoozePick.start { return DayCore.wSnooze }
    if m < 60 { return "Give me \(m) more mins" }
    return "Give me \(m % 60 == 0 ? "\(m / 60)h" : "\(m / 60)h \(m % 60)m") more"
  }
  /// VoiceOver's value: "15 minutes", "1 hour", "1 hour 30 minutes", "2 hours 5 minutes".
  static func spoken(_ m: Int) -> String {
    let h = m / 60, r = m % 60
    let hs = h == 0 ? "" : "\(h) hour\(h == 1 ? "" : "s")", ms = r == 0 ? "" : "\(r) minute\(r == 1 ? "" : "s")"
    return [hs, ms].filter { !$0.isEmpty }.joined(separator: " ")
  }
  static let label = "Snooze for"
  /// A card that says how long it may snooze (pick and session) sends "snooze|<key>|<minutes>|<session>": `mins` is the length
  /// chosen on the card (clicked), and Escape is always 15. Nil for anything else, which DayCore.answer answers as before (an
  /// older page's card sends "snooze|<key>", 15).
  static func answer(_ c: DayCard, _ act: String, mins: Int?) -> (action: String, id: String)? {
    guard c.kind == .end, act == "snooze" || act == "esc", let p = c.pick, let sid = c.sid else { return nil }
    let m = act == "esc" ? DaySnoozePick.start : p.clamp(mins ?? DaySnoozePick.start)
    return ("dayEnd", "snooze|\(c.key)|\(m)|\(sid)")
  }
}
