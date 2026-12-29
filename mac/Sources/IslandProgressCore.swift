import Foundation
import CoreGraphics

// Master 1.77 progress check-ins and task timers on the Dynamic Island (the developer, 23 Nov 2026). The SAME rules as the page's
// web src/core/islandprogress.ts (its own test, tests/islandprogress.test.ts); this copy is what the Mac runs, because the
// Mac counts by itself from wall clock times the page sends (never a ticking number). Pure values only: no windows, no clock of
// its own, no sound (tests/island-progress-test.sh). IslandProgress.swift draws it.
//
//  - Check-ins: every 30 minutes of work on a task (Settings, and per task), even with no time set on it, the island buzzes:
//    it shakes, comes to the middle of the screen, opens into a card and goes back. Reduce motion: a calm card in the middle of
//    the screen, with no flying or shaking. Esc closes it at once.
//    Master 1.87 (the developer, 9 Dec 2026): the island itself morphs into a centred card (IslandCheckIn.swift, no separate black box), the
//    card names the task and shows Last time, Quickest and Average when there are earlier times, and Escape or a double click
//    anywhere sends it back into the island with a bounce and a soft sound (the only sound: coming out stays silent).
//  - Timers: a set or learned expected time gets a countdown next to the task. The island buzzes when time is up.
//  - Check-ins are on by default. The first card asks "Keep check-ins on?" with Yes and No (Master 1.80). The page remembers that it
//    appeared, so closing it without an answer keeps them on; No turns them off.
//  - Master 1.80: a check-in names the total at its step (30 minutes, 1 hour, 1 hour 30 minutes), even when it gets through late.
//    Master 1.80 (the developer, 1 Dec 2026): check-ins and the island timer stay on in Do Not Disturb; under DND they come calmly (no shake,
//    no flight, as with Reduce motion; no sound ever). The only automatic holds are a meeting on now and private mode. Do Not
//    Disturb holds them only when the person switched "Hold island check-ins" on in the Do Not Disturb settings: the page then
//    sends quiet (while it mutes the island pop) and through false (so the Mac's own DND state holds them too).
//  - Never while the island is off or away (Disappear for...), not on screen (a full screen app where it does not show, a
//    protected app such as 1Password or Signal), during a meeting, in private mode, with the screen asleep or locked, or while
//    another card holds it.
//    A check-in missed by more than 5 minutes is skipped, never caught up.

/** The page's words ({t} is a length of time). The defaults are the page's own, for an older page that sends none. */
struct ProgressWords: Equatable {
  /// Master 1.87: {task} is the task's name ("You've been working on <task> for <time>", the developer 9 Dec 2026).
  var working = "You've been working on {task} for {t}"
  var left = "{t} left"
  var up = "Time's up"
  var over = "{t} over"
  var ask = "Keep check-ins on?"
  var turnOn = "Yes"
  var notNow = "No"
  var askNote = "You can change this any time in Settings, Dynamic Island."
  /// Master 1.87: the history lines' labels (web src/core/checkin.ts TIMES_WORDS).
  var last = "Last time"
  var quick = "Quickest"
  var avg = "Average"
}
/** Master 1.87: how long the task took before, whole minutes (src/core/checkin.ts taskTimes): each nil without data. */
struct ProgressHist: Equatable { var last: Int?; var quick: Int?; var avg: Int? }

/** What the page sends as the island state's `progress` (src/island.ts progressPart). Times in seconds since 1970. */
struct ProgressIn: Equatable {
  var id: String
  var title: String
  var since: Double
  /** The round's start as the page sent it (ms), for the buzz keys. */
  var roundMs: Double
  var every: Int
  var est: Int
  var look: String
  var on: Bool
  var ask: Bool
  var quiet: Bool
  /** Master 1.80: check-ins come through Do Not Disturb (calmly), the default; false only with "Hold island check-ins" on. The Mac's
   *  own DND check is skipped while true. A page that sends no `through` gets the default (true). */
  var through = true
  /** Master 1.80: private mode is on (the page's settings.privateMode): no check-in shows. */
  var priv = false
  /// Master 1.87: nil when the task has no earlier finish.
  var hist: ProgressHist? = nil
  var words = ProgressWords()
}

enum IslandProgressCore {
  static let feature = "island-progress"
  static let looks = ["ring", "sand", "text", "line"]
  /** A check-in missed by more than this is skipped. */
  static let grace: Double = 5 * 60
  /** Legacy V1.77 opt-in reminder interval for an older page. */
  static let offerAgain: Double = 20 * 3600
  /** How long a card stays out before the island goes back (a click or Esc sooner); the question waits longer. */
  static let showFor: Double = 7, askShowFor: Double = 45
  /** How often the Mac looks whether a buzz is due. */
  static let poll: Double = 5

  // ---------- the page's part, checked ----------
  static func from(_ v: Any?) -> ProgressIn? {
    guard let d = v as? [String: Any], let id = d["id"] as? String, !id.isEmpty, id.count <= 64,
          let since = (d["since"] as? NSNumber)?.doubleValue, since.isFinite, since > 0 else { return nil }
    func int(_ x: Any?, _ hi: Int) -> Int { max(0, min(hi, (x as? NSNumber)?.intValue ?? 0)) }
    let title = String(((d["title"] as? String) ?? "").replacingOccurrences(of: "\n", with: " ").prefix(200))
    let round = (d["round"] as? NSNumber)?.doubleValue ?? since
    let look = d["look"] as? String ?? "ring"
    var w = ProgressWords()
    if let o = d["words"] as? [String: Any] {
      func s(_ k: String, _ def: String) -> String { let x = (o[k] as? String) ?? ""; return x.isEmpty ? def : String(x.prefix(160)) }
      w = ProgressWords(working: s("working", w.working), left: s("left", w.left), up: s("up", w.up), over: s("over", w.over),
                        ask: s("ask", w.ask), turnOn: s("turnOn", w.turnOn), notNow: s("notNow", w.notNow), askNote: s("askNote", w.askNote),
                        last: s("last", w.last), quick: s("quick", w.quick), avg: s("avg", w.avg))
    }
    // Master 1.87: whole minutes from 1 to 24 hours; anything else is no data (that line hides).
    func mins(_ x: Any?) -> Int? { guard let n = (x as? NSNumber)?.doubleValue, n.isFinite, n >= 1, n <= 1440 else { return nil }; return Int(n.rounded()) }
    var hist: ProgressHist?
    if let h = d["hist"] as? [String: Any] {
      let x = ProgressHist(last: mins(h["last"]), quick: mins(h["quick"]), avg: mins(h["avg"]))
      if x.last != nil || x.quick != nil || x.avg != nil { hist = x }
    }
    let p = ProgressIn(id: id, title: title, since: since / 1000, roundMs: round.isFinite ? round : since, every: int(d["every"], 240), est: int(d["est"], 1440),
                       look: looks.contains(look) ? look : "ring", on: (d["on"] as? Bool) == true, ask: (d["ask"] as? Bool) == true,
                       quiet: (d["quiet"] as? Bool) == true, through: (d["through"] as? Bool) ?? true, priv: (d["priv"] as? Bool) == true, hist: hist, words: w)
    return p.every == 0 && p.est == 0 ? nil : p
  }

  // ---------- when it buzzes ----------
  enum Kind: String { case check, up, offer }
  struct Buzz: Equatable { var kind: Kind; var keys: [String]; var minutes: Int; var left: Double? }
  static func key(_ p: ProgressIn, _ what: String) -> String { "\(p.id).\(String(Int64(p.roundMs.rounded()), radix: 36)).\(what)" }

  /** The buzz due now, or nil. `done`: the keys already buzzed or skipped. A check-in at the moment the time is up is the same buzz. */
  static func due(_ p: ProgressIn, now: Double, done: Set<String> = []) -> Buzz? {
    let el = now - p.since
    guard el > 0 else { return nil }
    var keys: [String] = [], up = false
    if p.est > 0 {
      let at = Double(p.est) * 60, k = key(p, "up")
      if el >= at && el - at < grace && !done.contains(k) { keys.append(k); up = true }
    }
    if p.every > 0 {
      let step = Double(p.every) * 60, n = Int((el / step).rounded(.down)), k = key(p, String(n))
      if n >= 1 && el - Double(n) * step < grace && !done.contains(k) { keys.append(k) }
    }
    guard !keys.isEmpty else { return nil }
    let left: Double? = p.est > 0 ? Double(p.est) * 60 - el : nil
    // Master 1.80: the total at this step (30 minutes, 1 hour), not the moment it got through.
    let mins = up ? p.est : p.every > 0 ? Int((el / (Double(p.every) * 60)).rounded(.down)) * p.every : Int((el / 60).rounded(.down))
    if !p.on { return p.ask ? Buzz(kind: .offer, keys: keys, minutes: mins, left: left) : nil }
    return Buzz(kind: up ? .up : .check, keys: keys, minutes: mins, left: left)
  }

  struct Block: Equatable {
    var islandOff = false, away = false, hidden = false, meeting = false, priv = false, quiet = false, idle = false, takeover = false, busy = false
  }
  /** The first reason it cannot buzz now (tried again a moment later, until the grace has passed), or nil. */
  /** Do Not Disturb holds the check-in only with "Hold island check-ins" on: the page said quiet, or (through false) the Mac's own
   *  Do Not Disturb mutes the island pop. By default (through true) Do Not Disturb never holds it. */
  static func dndHolds(_ p: ProgressIn, macMutes: Bool) -> Bool { p.quiet || (!p.through && macMutes) }
  /** Shown calmly (no shake, no flight): Reduce motion, or let through Do Not Disturb while it is on. */
  static func calm(reduceMotion: Bool, through: Bool, dndOn: Bool) -> Bool { reduceMotion || (through && dndOn) }
  /** One line for the log when the reason a due check-in waits changes (never a title or an id). */
  static func gateLine(_ reason: String?, kind: Kind, late: Double) -> String {
    let l = Int(late.rounded())
    return reason.map { "Master island check-in: due (\(kind.rawValue)), waiting: \($0), \(l) s late" } ?? "Master island check-in: due (\(kind.rawValue)), showing, \(l) s late"
  }
  static func blocked(_ b: Block) -> String? {
    let order: [(String, Bool)] = [("islandOff", b.islandOff), ("away", b.away), ("hidden", b.hidden), ("meeting", b.meeting),
                                   ("priv", b.priv), ("quiet", b.quiet), ("idle", b.idle), ("takeover", b.takeover), ("busy", b.busy)]
    return order.first { $0.1 }?.0
  }
  static func askAgain(lastShown: Double?, now: Double) -> Bool { lastShown.map { now - $0 >= offerAgain } ?? true }

  // ---------- the timer ----------
  static func left(_ p: ProgressIn, now: Double) -> Double? { p.est > 0 ? max(0, Double(p.est) * 60 - (now - p.since)) : nil }
  /** 1 at the start, 0 when the time is up (the ring, the sand and the line). */
  static func frac(_ p: ProgressIn, now: Double) -> Double {
    guard let l = left(p, now: now) else { return 0 }
    return min(1, l / (Double(p.est) * 60))
  }
  static func timerShows(_ p: ProgressIn?, now: Double) -> Bool {
    guard let p, p.on, p.est > 0 else { return false }
    return (left(p, now: now) ?? 0) > 0
  }
  /** The hourglass is upside down for the first 2 seconds of the timer, then turns over (once: it is the clock, not a redraw). */
  static func turnsOver(_ p: ProgressIn, now: Double) -> Bool { now - p.since < 2 }

  // ---------- the words ----------
  static func durWords(_ min: Int) -> String {
    let n = max(0, min), h = n / 60, m = n % 60
    func one(_ x: Int, _ w: String) -> String { "\(x) \(w)\(x == 1 ? "" : "s")" }
    if h == 0 { return one(m, "minute") }
    return m == 0 ? one(h, "hour") : "\(one(h, "hour")) \(one(m, "minute"))"
  }
  /** "16m", "1h", "1h 5m" (minutes rounded up). */
  static func leftShort(_ s: Double) -> String {
    let n = max(0, Int((s / 60).rounded(.up))), h = n / 60, m = n % 60
    return h == 0 ? "\(m)m" : m == 0 ? "\(h)h" : "\(h)h \(m)m"
  }
  static func fill(_ w: String, _ t: String, task: String? = nil) -> String {
    var out = w
    if let r = out.range(of: "{t}") { out = out.replacingCharacters(in: r, with: t) }
    if let r = out.range(of: "{task}") { out = out.replacingCharacters(in: r, with: task.map { $0.isEmpty ? "this" : $0 } ?? "this") }
    return out
  }
  /** Master 1.87: one history line, its label and its time ("Last time", "42 minutes"). */
  struct Row: Equatable { var label: String; var value: String }
  /** The main line split around the task's name, so the card can set the name in bold: before, the name, after. A page's older
   *  words with no {task} give no name (the card then shows the name as its headline, as before 1.87). */
  struct Parts: Equatable { var before: String; var task: String?; var after: String }
  struct Lines: Equatable { var main: String; var sub: String?; var ask: String?; var parts: Parts? = nil; var hist: [Row] = [] }
  /** Master 1.87: the history lines in order, the empty ones left out. */
  static func rows(_ p: ProgressIn) -> [Row] {
    guard let h = p.hist else { return [] }
    var out: [Row] = []
    if let x = h.last { out.append(Row(label: p.words.last, value: durWords(x))) }
    if let x = h.quick { out.append(Row(label: p.words.quick, value: durWords(x))) }
    if let x = h.avg { out.append(Row(label: p.words.avg, value: durWords(x))) }
    return out
  }
  /** The card under the headline (the task) and its line: how long, then the time left, over, or Time's up; and the question. */
  static func lines(_ p: ProgressIn, _ b: Buzz) -> Lines {
    let w = p.words
    let main = fill(w.working, durWords(max(1, b.minutes)), task: p.title)
    var parts: Parts?
    if let r = w.working.range(of: "{task}") {
      let title = p.title.isEmpty ? "this" : p.title
      parts = Parts(before: fill(String(w.working[..<r.lowerBound]), durWords(max(1, b.minutes))), task: title,
                    after: fill(String(w.working[r.upperBound...]), durWords(max(1, b.minutes))))
    }
    var sub: String?
    if b.kind == .up { sub = w.up }
    else if p.est > 0, let l = b.left {
      sub = l > 0 ? fill(w.left, durWords(Int((l / 60).rounded(.up)))) : fill(w.over, durWords(max(1, Int((-l / 60).rounded(.down)))))
    }
    let ask = p.ask ? fill(w.ask, durWords(p.every > 0 ? p.every : 30)) : nil
    return Lines(main: main, sub: sub, ask: ask, parts: parts, hist: rows(p))
  }

  // ---------- the card's size (the motion itself is IslandCheckInCore's morph) ----------
  /** Master 1.87: the card with the task's name in the sentence (about 38 letters a line at 17 points in 356 points, up to 4 lines),
   *  its time left line, its history lines (22 points each, under a hairline) and the question. */
  static func cardSize(_ l: Lines) -> CGSize {
    let text = l.parts == nil ? l.main.count + 38 : l.main.count
    let rows = CGFloat(min(4, max(1, Int((Double(text) / 38).rounded(.up)))))
    var h: CGFloat = 40 + rows * 23
    if l.sub != nil { h += 26 }
    if !l.hist.isEmpty { h += 17 + CGFloat(l.hist.count) * 22 }
    if l.ask != nil { h += 102 }
    return CGSize(width: l.ask != nil ? 420 : 400, height: (h + 4).rounded())
  }
}
