import Foundation
import CoreGraphics

// Master 1.90 Timeline widgets: the Island reminder and the desktop card, the Mac's pure half (task_3eef71ca57a6). Pure values only
// (tests/timeline-reminder-test.sh): no window, no clock of its own, no sound played, nothing saved. TimelineReminder.swift runs
// it with the wall clock, the island queue and the check-in stage; TimelineDesk.swift draws the desktop cards.
//
// The contract is ps-handover-notes/v190/timeline-widgets/interface.md. The page (web src/tlwatch.ts) decides what is
// due and makes every word and number; the Mac checks the message, times the card to the wall clock, holds it while something
// must not be covered (1Password or Signal, a locked screen, Do Not Disturb, Sentry, Sleep), shows it out of the real island, and
// says "shown" only once the card is really on screen. Its own ledger (UserDefaults tlw.shown.<wid>) remembers the last key it
// showed for each widget, so a refresh, a reopen or a restart never shows the same occurrence twice, and (manager decision 5) a
// widget never shows twice on the same local day, so moving only the reminder time after today's showed brings no second one.

enum TlwCore {
  // ---------- the message from the page ({type:"tlw:next"}) ----------
  static let maxItems = 30
  struct Words: Equatable {
    var big: String
    var unit: String
    var line: String
    var more: String
    var say: String
  }
  struct Item: Equatable {
    /// "tw7k2m9q4x1a@2026-12-14T09:00"
    var key: String
    /// "tw7k2m9q4x1a"
    var wid: String
    /// "2026-12-14": the local day of the slot (from the key)
    var day: String
    /// Epoch ms of the slot, and the end of its window (never shown at or after it).
    var show: Double
    var until: Double
    /// "upcoming" or "today"
    var state: String
    var title: String
    var values: [Value]
    /// "#RRGGBB"
    var colour: String
    var progress: Double?
    var words: Words
  }
  struct Value: Equatable { var unit: String; var n: Double }
  struct Next: Equatable {
    var sid: String?
    var items: [Item]
    var drop: Bool
  }

  static func matches(_ s: String, _ pattern: String) -> Bool { s.range(of: pattern, options: .regularExpression) != nil }
  static let widPattern = "^tw[a-z0-9]{10}$"
  static let keyPattern = "^tw[a-z0-9]{10}@[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$"
  static let colourPattern = "^#[0-9A-Fa-f]{6}$"
  /// A page session: hex or letters and digits, never a "|" (the receipts are split on it).
  static let sidPattern = "^[0-9A-Za-z]{8,64}$"
  /// A window longer than a week (and an hour for a clock change) is not a reminder window: the item is ignored.
  static let maxWindow: Double = (7 * 24 + 1) * 3600 * 1000

  /** One line, trimmed, capped. */
  static func clip(_ v: Any?, _ n: Int) -> String? {
    guard let s = v as? String else { return nil }
    let one = s.replacingOccurrences(of: "\r", with: " ").replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
    return String(one.prefix(n))
  }
  static func num(_ v: Any?) -> Double? {
    guard let x = (v as? NSNumber)?.doubleValue ?? (v as? Double), x.isFinite else { return nil }
    if let b = v as? NSNumber, CFGetTypeID(b) == CFBooleanGetTypeID() { return nil }
    return x
  }

  /** One reminder from the page, checked whole: anything wrong and it is ignored (never half used). */
  static func item(_ v: Any?) -> Item? {
    guard let d = v as? [String: Any], let key = d["key"] as? String, key.count <= 40, matches(key, keyPattern),
          let show = num(d["show"]), let until = num(d["until"]), until > show, until - show <= maxWindow,
          let state = d["state"] as? String, state == "upcoming" || state == "today",
          let title = clip(d["title"], 80), !title.isEmpty,
          let colour = d["colour"] as? String, matches(colour, colourPattern),
          let w = d["words"] as? [String: Any],
          let big = clip(w["big"], 16), !big.isEmpty, let say = clip(w["say"], 160), !say.isEmpty else { return nil }
    var progress: Double?
    if let p = d["progress"], !(p is NSNull) {
      guard let x = num(p) else { return nil }
      progress = min(1, max(0, x))
    }
    var values: [Value] = []
    if let raw = d["values"] {
      guard let list = raw as? [Any], list.count <= 6 else { return nil }
      for e in list {
        guard let pair = e as? [Any], pair.count == 2, let u = pair[0] as? String, matches(u, "^[a-z]{1,12}$"),
              let n = num(pair[1]), n >= 0 else { return nil }
        values.append(Value(unit: u, n: n))
      }
    }
    let at = key.firstIndex(of: "@")!
    let wid = String(key[..<at]), day = String(key[key.index(after: at)...].prefix(10))
    return Item(key: key, wid: wid, day: day, show: show, until: until, state: state, title: title, values: values, colour: colour,
                progress: progress,
                words: Words(big: big, unit: clip(w["unit"], 24) ?? "", line: clip(w["line"], 120) ?? "", more: clip(w["more"], 80) ?? "", say: say))
  }

  /** The whole message. nil: ignored whole (a malformed list, more than 30 items, no session). A drop needs nothing else. */
  static func next(_ msg: [String: Any]) -> Next? {
    if (msg["drop"] as? Bool) == true { return Next(sid: nil, items: [], drop: true) }
    guard let sid = msg["sid"] as? String, matches(sid, sidPattern) else { return nil }
    guard let raw = msg["items"] as? [Any], raw.count <= maxItems else { return nil }
    var seen = Set<String>(), out: [Item] = []
    for v in raw {
      guard let it = item(v), !seen.contains(it.wid) else { continue }   // at most one per widget: the first one counts
      seen.insert(it.wid); out.append(it)
    }
    return Next(sid: sid, items: out, drop: false)
  }

  // ---------- the ledger: what this Mac really showed ----------
  /// UserDefaults key per widget (interface.md 4.4).
  static func ledgerKey(_ wid: String) -> String { "tlw.shown.\(wid)" }
  static let ledgerPrefix = "tlw.shown."
  struct Ledger: Equatable {
    /// wid -> the last key really shown on this Mac.
    var shown: [String: String] = [:]
    /** Already shown, or must not show: the same key, an older occurrence than one shown (keys sort by time), or another key
     *  on the same local day (decision 5: a time only edit after today's showed never brings a second one that day). */
    func seen(_ it: Item) -> Bool {
      guard let k = shown[it.wid] else { return false }
      return k >= it.key || TlwCore.day(of: k) == it.day
    }
    mutating func mark(_ it: Item) {
      if let k = shown[it.wid], k >= it.key { return }
      shown[it.wid] = it.key
    }
    /** Old marks go (a week is the longest gap between two slots; kept 35 days to be safe). `today` is "YYYY-MM-DD". */
    mutating func prune(before day: String) { shown = shown.filter { TlwCore.day(of: $0.value) >= day } }
    /** From UserDefaults' dictionary: only well formed marks. */
    static func load(_ all: [String: Any]) -> Ledger {
      var l = Ledger()
      for (k, v) in all where k.hasPrefix(ledgerPrefix) {
        let wid = String(k.dropFirst(ledgerPrefix.count))
        guard matches(wid, widPattern), let key = v as? String, matches(key, keyPattern), key.hasPrefix(wid + "@") else { continue }
        l.shown[wid] = key
      }
      return l
    }
  }
  static func day(of key: String) -> String {
    guard let at = key.firstIndex(of: "@") else { return "" }
    return String(key[key.index(after: at)...].prefix(10))
  }
  /** The local day `days` before `now` as "YYYY-MM-DD". */
  static func dayString(_ now: Date, minusDays days: Int = 0, calendar: Calendar = .current) -> String {
    let d = calendar.date(byAdding: .day, value: -days, to: now) ?? now
    let c = calendar.dateComponents([.year, .month, .day], from: d)
    return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
  }

  /** Due now: the slot has come, its window is open, not seen. Oldest slot first. */
  static func due(_ items: [Item], now: Double, ledger: Ledger) -> [Item] {
    items.filter { $0.show <= now && now < $0.until && !ledger.seen($0) }.sorted { $0.show < $1.show }
  }
  /** The next slot in the future that would show (the Mac times it to the second). */
  static func nextWake(_ items: [Item], now: Double, ledger: Ledger) -> Double? {
    items.filter { $0.show > now && !ledger.seen($0) }.map { $0.show }.min()
  }

  // ---------- gates (interface.md 4.3): the card waits, it is not marked seen ----------
  struct Env: Equatable {
    var protectedFront = false
    var screenLocked = false
    var screenAsleep = false
    var sentry = false
    var sleepScreen = false
    /// Lullaby sleep open (DND.lullSilences).
    var lullQuiet = false
    /// Do Not Disturb mutes the island (DND.mutes("island")).
    var dndIsland = false
    var privateOn = false
    /// Another check-in card or the day card is out (the queue holds the rest).
    var otherCard = false
    /// Calm look: Reduce Motion, or Master Low power mode (looks asleep) or macOS Low Power Mode.
    var reduceMotion = false
    var lowPower = false
    /// The chime may play: the island's sound switch on, Do Not Disturb not muting sounds, no Sleep quiet, no private mode.
    var islandSounds = true
    var dndSounds = false
    var sleepSilences = false
  }
  enum Hold: String { case protected, locked, asleep, sentry, sleep, dnd, privateMode = "private", otherCard = "card" }
  static func hold(_ e: Env) -> Hold? {
    if e.protectedFront { return .protected }
    if e.screenLocked { return .locked }
    if e.screenAsleep { return .asleep }
    if e.sentry { return .sentry }
    if e.sleepScreen || e.lullQuiet { return .sleep }
    if e.dndIsland { return .dnd }
    if e.privateOn { return .privateMode }
    if e.otherCard { return .otherCard }
    return nil
  }
  /** Reduce Motion or Low power: no squeeze, no spring, no breathing; a 0.22 s fade at its place. */
  static func calm(_ e: Env) -> Bool { e.reduceMotion || e.lowPower }
  /** The two note chime, once per card, only where the island's own sounds may play. */
  static func chimes(_ e: Env) -> Bool { e.islandSounds && !e.dndSounds && !e.sleepSilences && !e.privateOn && !e.protectedFront }

  // ---------- the state machine (TimelineReminder.swift runs its effects) ----------
  enum Phase: Equatable { case idle, queued, opening, open, closing }
  enum Effect: Equatable {
    /// Ask the island queue for a turn (id "tlw:<key>", priority low, ttl until the window ends).
    case enqueue(Item)
    /// Leave the island queue (finish).
    case finishQueue(String)
    /// The chime (once), then the squeeze and the morph (or the calm fade).
    case chime
    case open(Item, calm: Bool)
    /// Fold back into the island (sound: the person dismissed it).
    case close(sound: Bool)
    /// Gone at once, no animation, no sound.
    case hideNow
    /// To the page: islandAction "tlw" with this id.
    case send(String)
    case saveLedger
    /// Look again at this epoch ms (the next slot), or in this many seconds (a gate may have cleared).
    case wakeAt(Double)
    case retryIn(Double)
    /// Ask the page for both lists now ({type:"tlw:get"}).
    case ask
    case log(String)
  }
  static func queueId(_ key: String) -> String { "tlw:\(key)" }

  struct Engine: Equatable {
    var session: String?
    var items: [Item] = []
    var ledger = Ledger()
    /// Closed by the person in this run before it counted as shown: the page's resend never brings these back.
    var answered = Set<String>()
    var current: Item?
    var phase: Phase = .idle
    var shownSent = false
    /// Keys that were due and waited: told "dropped" once if their window ends unseen.
    var waited: [String: Double] = [:]
    /// The clock or the time zone changed: the list was planned for the old one, so nothing fires until the page sends a fresh
    /// one (manager review msg_6162bf7df377). A plain wake keeps the list (the slots are epoch times and the page sends anew).
    var stale = false

    init(ledger: Ledger = Ledger()) { self.ledger = ledger }

    private func receipt(_ what: String, _ key: String) -> Effect { .send("\(what)|\(key)|\(session ?? "")") }

    /** {type:"tlw:next"}: a drop or another session takes everything away at once; else the list replaces the last one. */
    mutating func receive(_ n: Next, now: Double, env: Env) -> [Effect] {
      var fx: [Effect] = []
      let other = !n.drop && session != nil && n.sid != session
      if n.drop || other {
        fx += takeAway()
        items = []; waited = [:]
        session = n.drop ? nil : n.sid
        if n.drop { fx.append(.log("dropped every reminder (locked, signed out or private)")); return fx }
      }
      session = n.sid
      items = n.items
      if stale { stale = false; fx.append(.log("fresh plan after a clock or time zone change")) }
      return fx + pump(now: now, env: env)
    }

    /** NSSystemClockDidChange or NSSystemTimeZoneDidChange: every pending slot is stale. A card waiting in the queue leaves it
     *  (not marked); one already on screen stays. Nothing fires until the page plans again for the current clock and zone. */
    mutating func clockChanged() -> [Effect] {
      var fx: [Effect] = []
      stale = true
      if let c = current, phase == .queued { fx.append(.finishQueue(TlwCore.queueId(c.key))); current = nil; phase = .idle }
      waited = [:]
      return fx + [.ask, .log("clock or time zone changed: waiting for a fresh plan"), .retryIn(20)]
    }

    private mutating func takeAway() -> [Effect] {
      var fx: [Effect] = []
      if let c = current {
        if phase == .open || phase == .opening || phase == .closing { fx.append(.hideNow) }
        fx.append(.finishQueue(TlwCore.queueId(c.key)))
      }
      current = nil; phase = .idle; shownSent = false
      return fx
    }

    /** Looks again: the clock moved, a gate may have changed, the list changed. */
    mutating func pump(now: Double, env: Env) -> [Effect] {
      // Planned for another clock or zone: nothing old fires; ask again (the page also sends every minute).
      if stale { return [.ask, .retryIn(20)] }
      var fx: [Effect] = []
      // A queued card whose occurrence was replaced (a newer one of the same widget), removed, or whose window ended.
      if let c = current, phase == .queued {
        let still = items.contains { $0.key == c.key } && now < c.until && !ledger.seen(c)
        if !still { fx.append(.finishQueue(TlwCore.queueId(c.key))); current = nil; phase = .idle }
      }
      // Windows that ended while the card waited: said once, nothing written.
      for (k, until) in waited.sorted(by: { $0.key < $1.key }) where now >= until {
        waited[k] = nil
        if current?.key != k && !answered.contains(k) && ledger.shown.values.contains(k) == false { fx.append(receipt("dropped", k)) }
      }
      let due = TlwCore.due(items, now: now, ledger: ledger).filter { !answered.contains($0.key) }
      for d in due where waited[d.key] == nil { waited[d.key] = d.until }
      if current == nil, let first = due.first {
        if let h = TlwCore.hold(env) {
          fx.append(.log("held (\(h.rawValue))")); fx.append(.retryIn(2))
        } else {
          current = first; phase = .queued; shownSent = false
          fx.append(.enqueue(first))
        }
      }
      if let w = TlwCore.nextWake(items, now: now, ledger: ledger) { fx.append(.wakeAt(w)) }
      return fx
    }

    /** The island queue says it is this card's turn. Every gate again at this moment (the queue may call much later). */
    mutating func turn(_ key: String, now: Double, env: Env) -> [Effect] {
      guard let c = current, c.key == key, phase == .queued else { return [.finishQueue(TlwCore.queueId(key))] }
      if stale || TlwCore.hold(env) != nil || now >= c.until || ledger.seen(c) || !items.contains(where: { $0.key == key }) {
        current = nil; phase = .idle
        return [.finishQueue(TlwCore.queueId(key)), .retryIn(2)]
      }
      phase = .opening
      var fx: [Effect] = []
      if TlwCore.chimes(env) { fx.append(.chime) }
      fx.append(.open(c, calm: TlwCore.calm(env)))
      return fx
    }

    /** The stage answered: it is out (or it could not open now: try again shortly). */
    mutating func opened(_ key: String, ok: Bool) -> [Effect] {
      guard let c = current, c.key == key, phase == .opening else { return [] }
      if ok { phase = .open; return [.log("card out")] }
      current = nil; phase = .idle
      return [.finishQueue(TlwCore.queueId(key)), .retryIn(2)]
    }

    /** The words are in (t >= 0.95, or the calm fade finished): only now is it seen. */
    mutating func wordsIn(_ key: String) -> [Effect] {
      guard let c = current, c.key == key, phase == .open, !shownSent else { return [] }
      shownSent = true
      ledger.mark(c)
      waited[key] = nil
      return [.saveLedger, receipt("shown", key)]
    }

    /** A click on the card or Escape: folds back at once with the soft sound. Never comes back in this run. */
    mutating func personClosed(_ key: String) -> [Effect] {
      guard let c = current, c.key == key, phase == .open || phase == .opening else { return [] }
      answered.insert(key)
      waited[key] = nil
      phase = .closing
      return [.close(sound: true), receipt("closed", key)]
    }

    /** The hold ran out (hover pauses it): folds back on its own, no sound. */
    mutating func holdOver(_ key: String) -> [Effect] {
      guard let c = current, c.key == key, phase == .open else { return [] }
      phase = .closing
      return [.close(sound: false)]
    }

    /** The card is back in the island: the queue moves on, and the next due card (if any) may follow. */
    mutating func gone(_ key: String, now: Double, env: Env) -> [Effect] {
      guard let c = current, c.key == key else { return [] }
      current = nil; phase = .idle; shownSent = false
      return [.finishQueue(TlwCore.queueId(c.key))] + pump(now: now, env: env)
    }

    /** 1Password or Signal came to the front (or the screen locked): gone at once. Not yet shown: it stays due and comes back
     *  once the way is clear, while its window is open. */
    mutating func mustHide(now: Double, env: Env) -> [Effect] {
      guard let c = current else { return [] }
      var fx: [Effect] = []
      if phase == .open || phase == .opening || phase == .closing { fx.append(.hideNow) }
      fx.append(.finishQueue(TlwCore.queueId(c.key)))
      current = nil; phase = .idle; shownSent = false
      return fx + pump(now: now, env: env)
    }

    /** The queue dropped the entry (its ttl ran out, or the queue was full). */
    mutating func queueDropped(_ key: String, now: Double, env: Env) -> [Effect] {
      guard let c = current, c.key == key, phase == .queued else { return [] }
      current = nil; phase = .idle
      return pump(now: now, env: env)
    }
  }

  // ---------- the card under the island (interface.md 6) ----------
  static let cardSize = CGSize(width: 392, height: 128)
  /// How far under the island the card sits.
  static let cardGap: CGFloat = 12
  /// How long it holds before folding back on its own (hover pauses it), the breathing, the squeeze before it grows.
  static let hold: Double = 5.2
  static let breatheScale: CGFloat = 1.045
  static let breathePeriod: Double = 2.6
  static let squeezeFor: Double = 0.14
  static let calmFade: Double = 0.22
  /** The card's place: centred on the island, 12 pt under it, kept on its screen (bottom left origin, screen points). */
  static func cardRect(island: CGRect, screen: CGRect, size: CGSize = cardSize, gap: CGFloat = cardGap) -> CGRect {
    let x = min(max((island.midX - size.width / 2).rounded(), screen.minX + 12), screen.maxX - 12 - size.width)
    let y = max(screen.minY + 12, (island.minY - gap - size.height).rounded())
    return CGRect(x: x, y: y, width: size.width, height: size.height)
  }
  /** When the card counts as on screen: the words point (t 0.95) on the out spring, after the hand over; the calm fade's end. */
  static func shownAfter(calm: Bool) -> Double {
    if calm { return calmFade + 0.03 }
    var s = 0.0
    while s < 3 && CheckInCore.tOut(s) < CheckInCore.wordsTo { s += 1.0 / 240 }
    return CheckInCore.handOver + s
  }
  /** When the hold starts counting: once the card has settled. */
  static func settledAfter(calm: Bool) -> Double { calm ? calmFade : CheckInCore.handOver + CheckInCore.settle(CheckInCore.out) }

  struct Layout: Equatable {
    var size: CGSize
    var pad: CGFloat
    var ring: CGFloat
    var gap: CGFloat
    var textWidth: CGFloat
    var big: CGFloat
    var unit: CGFloat
    var line: CGFloat
    var more: CGFloat
    /// The line or the extra units are too long even at the smallest size: they end with "..." (one line each, never wrapped).
    var lineCut: Bool
    var moreCut: Bool
    /// Every row's height plus the padding (never more than the card).
    var contentHeight: CGFloat
  }
  /** A width estimate for one line (SF Pro: about 0.56 em a character semibold, 0.62 em heavy digits). */
  static func width(_ s: String, size: CGFloat, em: CGFloat = 0.56) -> CGFloat { CGFloat(s.count) * size * em }
  /** The sizes for these words: the line shrinks from 14 to 12 pt before it is cut, the big number from 40 to 30 pt. */
  static func layout(_ w: Words, size: CGSize = cardSize) -> Layout {
    let pad: CGFloat = 20, ring: CGFloat = 62, gap: CGFloat = 16
    let tw = size.width - pad * 2 - ring - gap
    var big: CGFloat = 40
    let unit: CGFloat = 18
    while big > 30 && width(w.big, size: big, em: 0.62) + 6 + width(w.unit, size: unit) > tw { big -= 1 }
    var line: CGFloat = 14
    while line > 12 && width(w.line, size: line) > tw { line -= 0.5 }
    let more: CGFloat = 12
    let h = 18 * 2 + big * 1.15 + line * 1.3 + (w.more.isEmpty ? 0 : more * 1.3 + 2) + 2
    return Layout(size: size, pad: pad, ring: ring, gap: gap, textWidth: tw, big: big, unit: unit, line: line, more: more,
                  lineCut: width(w.line, size: line) > tw, moreCut: width(w.more, size: more) > tw, contentHeight: h)
  }

  // ---------- Keep on desktop ({type:"tlw:desk"}, interface.md 8) ----------
  struct DeskCard: Equatable {
    var wid: String
    var colour: String
    var kind: String
    var title: String
    var big: String
    var unit: String
    var more: String
    var date: String
    var rem: String
    var progress: Double?
  }
  struct Desk: Equatable { var sid: String?; var cards: [DeskCard] }
  static func deskCard(_ v: Any?) -> DeskCard? {
    guard let d = v as? [String: Any], let wid = d["wid"] as? String, matches(wid, widPattern),
          let colour = d["colour"] as? String, matches(colour, colourPattern),
          let title = clip(d["title"], 80), !title.isEmpty, let big = clip(d["big"], 16), !big.isEmpty else { return nil }
    var progress: Double?
    if let p = d["progress"], !(p is NSNull) {
      guard let x = num(p) else { return nil }
      progress = min(1, max(0, x))
    }
    return DeskCard(wid: wid, colour: colour, kind: clip(d["kind"], 24) ?? "", title: title, big: big, unit: clip(d["unit"], 24) ?? "",
                    more: clip(d["more"], 80) ?? "", date: clip(d["date"], 40) ?? "", rem: clip(d["rem"], 40) ?? "", progress: progress)
  }
  /** The whole list (empty hides them all). nil: ignored whole. A list without a session is the empty list (signed out). */
  static func desk(_ msg: [String: Any]) -> Desk? {
    guard let raw = msg["cards"] as? [Any], raw.count <= maxItems else { return nil }
    guard let sid = msg["sid"] as? String, matches(sid, sidPattern) else { return Desk(sid: nil, cards: []) }
    var seen = Set<String>(), out: [DeskCard] = []
    for v in raw { if let c = deskCard(v), !seen.contains(c.wid) { seen.insert(c.wid); out.append(c) } }
    return Desk(sid: sid, cards: out)
  }
  struct DeskEnv: Equatable {
    var protectedFront = false
    var screenLocked = false
    var sentry = false
    var sleepScreen = false
    var lullQuiet = false
    var privateOn = false
    /// The Tab list is up: the map card is the one you see (no double).
    var tabListShown = false
    /// A session is open (signed in and unlocked): the page sent a list with a sid.
    var signedIn = false
  }
  /** The desktop cards show only when nothing private or protected is going on, and not under the open Tab list. */
  static func deskShows(_ e: DeskEnv) -> Bool {
    e.signedIn && !e.protectedFront && !e.screenLocked && !e.sentry && !e.sleepScreen && !e.lullQuiet && !e.privateOn && !e.tabListShown
  }
  static let deskSize = CGSize(width: 272, height: 176)
  static let deskMargin: CGFloat = 12
  static let deskSnap: CGFloat = 24
  /// Kept per widget and per display (interface.md 8).
  static func deskKey(_ wid: String, display: UInt32) -> String { "tlw.desk.\(wid).\(display)" }
  /** The first place: top right under the menu bar, each further card under the last (wrapping to a new column). */
  static func deskDefault(visible v: CGRect, index: Int, size: CGSize = deskSize) -> CGRect {
    let per = max(1, Int((v.height - deskMargin) / (size.height + deskMargin)))
    let col = index / per, row = index % per
    let x = v.maxX - deskMargin - size.width - CGFloat(col) * (size.width + deskMargin)
    let y = v.maxY - deskMargin - size.height - CGFloat(row) * (size.height + deskMargin)
    return snap(CGRect(x: x, y: y, width: size.width, height: size.height), visible: v)
  }
  /** After a move: always fully inside the visible screen; within 24 pt of an edge it sits 12 pt from it. */
  static func snap(_ r: CGRect, visible v: CGRect) -> CGRect {
    var x = min(max(r.minX, v.minX + deskMargin), v.maxX - deskMargin - r.width)
    var y = min(max(r.minY, v.minY + deskMargin), v.maxY - deskMargin - r.height)
    if x - (v.minX + deskMargin) < deskSnap { x = v.minX + deskMargin }
    if (v.maxX - deskMargin - r.width) - x < deskSnap { x = v.maxX - deskMargin - r.width }
    if y - (v.minY + deskMargin) < deskSnap { y = v.minY + deskMargin }
    if (v.maxY - deskMargin - r.height) - y < deskSnap { y = v.maxY - deskMargin - r.height }
    return CGRect(x: x.rounded(), y: y.rounded(), width: r.width, height: r.height)
  }
  /** A saved place ("x,y" bottom left) read back, only when it still fits that display. */
  static func savedPlace(_ s: String?, visible v: CGRect, size: CGSize = deskSize) -> CGRect? {
    guard let s, s.count <= 40 else { return nil }
    let p = s.split(separator: ",").compactMap { Double($0) }
    guard p.count == 2, p.allSatisfy({ $0.isFinite }) else { return nil }
    return snap(CGRect(x: p[0], y: p[1], width: size.width, height: size.height), visible: v)
  }
  static func placeString(_ r: CGRect) -> String { "\(Int(r.minX.rounded())),\(Int(r.minY.rounded()))" }
  /// The display the saved place belongs to (kept with it, so a card whose display is gone still knows its place).
  static func deskDisplayKey(_ wid: String) -> String { "tlw.desk.\(wid).display" }
  struct DeskScreen: Equatable { var id: UInt32; var visible: CGRect }
  /** Where a desktop card goes on the screens there are now (manager review msg_b203fd3f651f). Its saved display when it is
   *  there; that display gone, the main screen (the first, with the menu bar). The saved place is clamped into the visible
   *  frame, never rewritten here (only the person's own move saves a place). Nothing saved: top right under the menu bar.
   *  This is the desktop card only: the map widget's placement (the page's x and y) is never read or written by the Mac. */
  static func deskPlace(saved: String?, savedDisplay: UInt32?, screens: [DeskScreen], index: Int) -> (display: UInt32, rect: CGRect)? {
    guard let main = screens.first else { return nil }
    let screen = savedDisplay.flatMap { id in screens.first { $0.id == id } } ?? main
    if let r = savedPlace(saved, visible: screen.visible) { return (screen.id, r) }
    return (screen.id, deskDefault(visible: screen.visible, index: index))
  }
  /** The every desktop watchdog's input for one desktop card (the island's IslandRejoinCore, the same rules): looked at only
   *  while the card is meant to show and is ordered in; resting while it is dragged and under the lock screen, Sentry or Sleep. */
  static func deskRejoinInput(shows: Bool, ordered: Bool, onActiveSpace: Bool, dragging: Bool, locked: Bool, sentry: Bool,
                              sleepScreen: Bool, now: Double) -> IslandRejoinCore.Input {
    IslandRejoinCore.Input(visible: shows && ordered, onActiveSpace: onActiveSpace, dragging: dragging,
                           paused: locked || sentry || sleepScreen, now: now)
  }
  /** The watchdog's ps.log lines, said as the desktop card's (quiet: a line when it goes missing, one for a new window, one back). */
  static func deskLog(_ line: String) -> String {
    line.hasPrefix("Master island: ") ? "Master timeline desk: " + line.dropFirst("Master island: ".count) : line
  }
  /** Hide from desktop on a card: the receipt to the page. */
  static func deskOff(_ wid: String, session: String?) -> String { "deskOff|\(wid)|\(session ?? "")" }

  // ---------- sounds (interface.md 7) ----------
  /// The only sound names the page may ask the Mac for from this feature ({type:"sfx"}); the chime is the Mac's own.
  static let pageSounds: Set<String> = ["tlw-lift", "tlw-place"]
  static let chimeName = "tlw-chime"
  static let chimeVolume = 0.55
}
