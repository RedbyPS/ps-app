import Foundation
import CoreGraphics

// Master 1.91 Master Intelligence, the Mac's pure half: the page and Mac bridge, version 1 (pinned contract
// ~/Projects/ps-handover-notes/v191/intel-bridge-contract.md; its source of truth is web src/core/intelbridge.ts and
// tests/fixtures/intel-bridge/samples.json, copied byte for byte to tests/fixtures/intel-bridge-samples.json here).
// Pure values only (tests/intel-core-test.sh): no window, no clock of its own, no sound. IntelCard.swift runs it with the island
// queue (IslandQueue, priority low), the check-in morph stage (IslandCheckIn) and the wall clock.
//
//  - Decode: the four page messages (intelCard, intelCancel, intelDone, intelGym), checked as checkCard, checkCancel, checkDone
//    and checkGym check them on the page (lengths in UTF-16 units, as JavaScript counts them). A type it does not know, a v other
//    than 1, or anything outside the limits: the whole message is ignored, never half used.
//  - The Mac shows no words of its own: every visible and accessibility string is the page's.
//  - Gates (never shown, or hidden at once, then answered "dropped"): 1Password or Signal in front, the screen locked, no
//    visible island to grow from (off, hidden, away, nothing on it: never a stand-in, never on another display), Do Not Disturb
//    muting the island, private mode, another check-in or evidence view on the stage. Looked at again on every change, at every
//    press before any answer, before the evidence view opens and before Gym opens, in every phase (the way back too, hidden at
//    once there with no second answer). The vault locked, a sign out or another account: gone at once with no answer.
//  - Privacy: a gate closing is never logged, counted or named (nothing marks the moment 1Password or Signal came forward).
//  - Queue: kind "intel", priority low, 20 s wait limit. It never interrupts another card, and it is dropped rather than wait
//    behind an urgent (high) card.
//  - Reduce Motion: a fade in place instead of the morph out of and back into the island.
//  - Answers: {type:"intelAnswer", v:1, pid, acct, act} with act shown, dropped, yes, no, escape, timeout, how or evidenceClosed.
//    intelCancel: gone at once, no sound, no answer. intelGym: honoured once, only for the gym card this Mac just answered Yes.
enum IntelCore {
  static let version = 1
  /** The page's LIMITS (src/core/intelbridge.ts), plus the row fields' own (day and min 20). */
  enum Limit {
    static let id = 64, pid = 40, acct = 16, page = 64, title = 80, cardTitle = 200, line = 500, note = 200, label = 40
    static let head = 200, row = 120, rows = 20, prose = 400, day = 20, min = 20
  }

  enum Kind: String, CaseIterable { case next, before, gym, brk = "break" }
  struct TaskRef: Equatable { var id: String; var title: String }
  struct Row: Equatable { var day: String; var order: String; var min: String }
  struct Group: Equatable { var head: String; var rows: [Row]; var more: String? }
  struct Stats: Equatable {
    var withN: Double; var withoutN: Double; var withMedian: Double; var withoutMedian: Double
    var gapMin: Double; var pct: Double; var agree: Double; var weekday: Int?
  }
  struct Evidence: Equatable {
    var title: String; var groups: [Group]
    var gap: String; var agree: String; var provenance: String; var qualifier: String; var close: String
  }
  struct Buttons: Equatable { var yes: String?; var no: String; var how: String }
  struct Card: Equatable {
    var pid: String; var acct: String; var page: String; var kind: Kind
    var target: TaskRef; var other: TaskRef?; var len: Int?
    var title: String; var line: String; var note: String?
    var buttons: Buttons; var stats: Stats; var evidence: Evidence
  }
  enum Msg: Equatable {
    case card(Card)
    case cancel(pid: String?)
    case done(pid: String, ok: Bool)
    case gym(pid: String)
  }
  static let types: Set<String> = ["intelCard", "intelCancel", "intelDone", "intelGym"]

  // ---------- reading (the page's checks, the same rules) ----------
  private static func units(_ s: String) -> Int { s.utf16.count }
  /** A string of min to max UTF-16 units (JavaScript's length), else nil. */
  static func str(_ v: Any?, _ max: Int, min: Int = 1) -> String? {
    guard let s = v as? String else { return nil }
    let n = units(s)
    return n >= min && n <= max ? s : nil
  }
  /** A finite number, never a boolean (JSON true reads as NSNumber 1). */
  static func num(_ v: Any?) -> Double? {
    guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
    let d = n.doubleValue
    return d.isFinite ? d : nil
  }
  static func num(_ v: Any?, _ lo: Double, _ hi: Double) -> Double? {
    guard let d = num(v), d >= lo, d <= hi else { return nil }
    return d
  }
  static func bool(_ v: Any?) -> Bool? {
    guard let n = v as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { return nil }
    return n.boolValue
  }
  /** JSON null (a missing key is not null, as on the page: undefined !== null). */
  static func isNull(_ v: Any?) -> Bool { v is NSNull }
  /** The prompt id: [a-z0-9]{1,40}. */
  static func pidOk(_ v: Any?) -> String? {
    guard let s = v as? String, !s.isEmpty, units(s) <= Limit.pid else { return nil }
    return s.unicodeScalars.allSatisfy { ($0.value >= 0x61 && $0.value <= 0x7A) || ($0.value >= 0x30 && $0.value <= 0x39) } ? s : nil
  }
  private static func isInteger(_ d: Double) -> Bool { d.rounded(.towardZero) == d }
  private static func taskRef(_ v: Any?) -> TaskRef? {
    guard let o = v as? [String: Any], let id = str(o["id"], Limit.id), let t = str(o["title"], Limit.title) else { return nil }
    return TaskRef(id: id, title: t)
  }
  /** The first run of digits in `more` ("and 3 more" is 3), as the page counts it. */
  static func moreCount(_ more: String?) -> Int {
    guard let m = more else { return 0 }
    var digits = ""
    for ch in m.unicodeScalars {
      if ch.value >= 0x30 && ch.value <= 0x39 { digits.unicodeScalars.append(ch) } else if !digits.isEmpty { break }
    }
    return Int(digits) ?? 0
  }

  /** One message from the main page, as JSON text. nil: not one of these four, another version, or not well formed. */
  static func decode(_ text: String) -> Msg? {
    guard let o = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] else { return nil }
    return decode(o)
  }
  static func decode(_ o: [String: Any]) -> Msg? {
    guard let type = o["type"] as? String, types.contains(type), num(o["v"]) == Double(version) else { return nil }
    switch type {
    case "intelCancel":
      if isNull(o["pid"]) { return .cancel(pid: nil) }
      guard let p = pidOk(o["pid"]) else { return nil }
      return .cancel(pid: p)
    case "intelDone":
      // checkDone: any string of at most 40, and a real boolean.
      guard let p = o["pid"] as? String, units(p) <= Limit.pid, let ok = bool(o["ok"]) else { return nil }
      return .done(pid: p, ok: ok)
    case "intelGym":
      guard let p = pidOk(o["pid"]) else { return nil }
      return .gym(pid: p)
    default:
      return card(o["card"]).map { .card($0) }
    }
  }

  /** checkCard: every field within the contract's limits, or nil. */
  static func card(_ v: Any?) -> Card? {
    guard let c = v as? [String: Any],
          let pid = pidOk(c["pid"]), let acct = str(c["acct"], Limit.acct), let page = str(c["page"], Limit.page),
          let ks = c["kind"] as? String, let kind = Kind(rawValue: ks), let target = taskRef(c["target"]) else { return nil }
    // other: a task for next and before, null for gym and break.
    var other: TaskRef? = nil
    if kind == .next || kind == .before { guard let o = taskRef(c["other"]) else { return nil }; other = o }
    else if !isNull(c["other"]) { return nil }
    // len: a whole number of minutes 1 to 120 for break, null otherwise.
    var len: Int? = nil
    if kind == .brk { guard let l = num(c["len"], 1, 120), isInteger(l) else { return nil }; len = Int(l) }
    else if !isNull(c["len"]) { return nil }
    guard let title = str(c["title"], Limit.cardTitle), let line = str(c["line"], Limit.line) else { return nil }
    var note: String? = nil
    if !isNull(c["note"]) { guard let n = str(c["note"], Limit.note) else { return nil }; note = n }
    guard let b = c["buttons"] as? [String: Any], let no = str(b["no"], Limit.label), let how = str(b["how"], Limit.label) else { return nil }
    var yes: String? = nil
    if !isNull(b["yes"]) { guard let y = str(b["yes"], Limit.label) else { return nil }; yes = y }
    if yes == nil && kind != .brk { return nil }   // only a break card may come without Yes (advice only)
    guard let s = c["stats"] as? [String: Any],
          let wN = num(s["withN"], 5, 1e5), let woN = num(s["withoutN"], 5, 1e5),
          let wM = num(s["withMedian"], 0, 1440), let woM = num(s["withoutMedian"], 0, 1440),
          let gap = num(s["gapMin"], 5, 1440), let pct = num(s["pct"], 0.2 - 1e-9, 1), let agree = num(s["agree"], 0.75 - 1e-9, 1),
          wM < woM else { return nil }
    var weekday: Int? = nil
    if !isNull(s["weekday"]) { guard let w = num(s["weekday"], 0, 6), isInteger(w) else { return nil }; weekday = Int(w) }
    guard let e = c["evidence"] as? [String: Any], let et = str(e["title"], Limit.label),
          let gs = e["groups"] as? [Any], gs.count == 2 else { return nil }
    var groups: [Group] = []
    for gv in gs {
      guard let g = gv as? [String: Any], let head = str(g["head"], Limit.head),
            let rs = g["rows"] as? [Any], rs.count >= 1, rs.count <= Limit.rows else { return nil }
      var more: String? = nil
      if !isNull(g["more"]) { guard let m = str(g["more"], Limit.label) else { return nil }; more = m }
      var rows: [Row] = []
      for rv in rs {
        guard let r = rv as? [String: Any], let d = str(r["day"], Limit.day), let o = str(r["order"], Limit.row),
              let m = str(r["min"], Limit.min) else { return nil }
        rows.append(Row(day: d, order: o, min: m))
      }
      groups.append(Group(head: head, rows: rows, more: more))
    }
    // The rows plus "and N more" are exactly the sessions counted.
    guard Double(groups[0].rows.count + moreCount(groups[0].more)) == wN,
          Double(groups[1].rows.count + moreCount(groups[1].more)) == woN else { return nil }
    guard let eg = str(e["gap"], Limit.prose), let ea = str(e["agree"], Limit.prose), let ep = str(e["provenance"], Limit.prose),
          let eq = str(e["qualifier"], Limit.prose), let ec = str(e["close"], Limit.label) else { return nil }
    return Card(pid: pid, acct: acct, page: page, kind: kind, target: target, other: other, len: len, title: title, line: line,
                note: note, buttons: Buttons(yes: yes, no: no, how: how),
                stats: Stats(withN: wN, withoutN: woN, withMedian: wM, withoutMedian: woM, gapMin: gap, pct: pct, agree: agree, weekday: weekday),
                evidence: Evidence(title: et, groups: groups, gap: eg, agree: ea, provenance: ep, qualifier: eq, close: ec))
  }

  // ---------- answering ----------
  enum Act: String, CaseIterable { case shown, dropped, yes, no, escape, timeout, how, evidenceClosed }
  /** A JSON string literal (quotes, backslash and control characters escaped). */
  static func quote(_ s: String) -> String {
    var o = "\""
    for u in s.unicodeScalars {
      switch u {
      case "\"": o += "\\\""
      case "\\": o += "\\\\"
      case "\n": o += "\\n"
      case "\r": o += "\\r"
      case "\t": o += "\\t"
      default:
        if u.value < 0x20 || u.value == 0x2028 || u.value == 0x2029 { o += String(format: "\\u%04x", u.value) }
        else { o.unicodeScalars.append(u) }
      }
    }
    return o + "\""
  }
  /** {type:"intelAnswer", v:1, pid, acct, act}, in the contract's key order. */
  static func answer(pid: String, acct: String, act: Act) -> String {
    #"{"type":"intelAnswer","v":1,"pid":"# + quote(pid) + #","acct":"# + quote(acct) + #","act":"# + quote(act.rawValue) + "}"
  }
  /** intelGym: what runs in the Tab list page once it is open (the contract's words, nothing else). */
  static let gymJS = "window.__psOpenGym && window.__psOpenGym()"
  /** How long after a Yes on a gym card its intelGym is honoured (the page checks first, then sends it at once). */
  static let gymWindow: Double = 60

  // ---------- the queue ----------
  static let queueKind = "intel"
  static let priority = IslandPriority.low
  /** The wait limit: a card that waited this long is dropped, never shown stale. */
  static let waitLimit: TimeInterval = 20
  static func queueId(_ pid: String) -> String { "intel:" + pid }
  /** Would it wait behind an urgent card? `others`: every other card in the queue, active or waiting. */
  static func behindUrgent(_ others: [IslandPriority]) -> Bool { others.contains(.high) }

  // ---------- the gates ----------
  struct Env: Equatable {
    var vaultUnlocked = true
    var protectedFront = false
    var screenLocked = false
    /// The island switched off, or hidden by the person (away): never shown, and hidden at once if it happens while up.
    var islandOff = false
    /// No visible island shape to grow from right now (off, hidden, or nothing on it). The card and the evidence view come only
    /// out of the real island (the developer): no stand-in pill, never another display. Checked where something would come out of the
    /// island (arrival, its turn, the evidence view opening); a card already out stays when the island merely empties.
    var noAnchor = false
    /// Do Not Disturb mutes the island (DND.mutes("island")).
    var dndIsland = false
    var privateOn = false
    /// Another check-in or evidence view on the stage (not this card's own), or the day card.
    var otherStage = false
    var reduceMotion = false
  }
  enum Hold: String { case vault, protected, locked, island, dnd, privateMode = "private", stage }
  /** `spawning`: something is about to come out of the island (arrival, its turn, the evidence view), so it needs a visible
   *  island to grow from. */
  static func hold(_ e: Env, spawning: Bool = false) -> Hold? {
    if !e.vaultUnlocked { return .vault }
    if e.protectedFront { return .protected }
    if e.screenLocked { return .locked }
    if e.islandOff || (spawning && e.noAnchor) { return .island }
    if e.dndIsland { return .dnd }
    if e.privateOn { return .privateMode }
    if e.otherStage { return .stage }
    return nil
  }
  /** Reduce Motion: a fade in place, no morph. */
  static func calm(_ e: Env) -> Bool { e.reduceMotion }

  // ---------- times ----------
  /** The card's time: no answer by then and it goes back into the island by itself ("timeout"). The mouse resting on it waits. */
  static let cardTime: Double = 30
  /** The evidence view folds back by itself after this long untouched ("evidenceClosed"), so it never holds the island queue. */
  static let evidenceTime: Double = 300

  // ---------- the looks (sizes; every word is the page's) ----------
  static let cardWidth: CGFloat = 380
  static let cardPad: CGFloat = 18
  static let cardGap: CGFloat = 10
  /** The card's height from its measured words (title, line and the optional note at cardWidth less the padding). */
  static func cardSize(title: CGFloat, line: CGFloat, note: CGFloat?) -> CGSize {
    let buttons: CGFloat = 34, link: CGFloat = 18
    var h = cardPad + title + 6 + line + 12 + buttons + 8 + link + cardPad
    if let n = note { h += 6 + n }
    return CGSize(width: cardWidth, height: min(420, max(150, h.rounded(.up))))
  }
  /** Just under the island, centred on it, kept on its screen. */
  static func cardRect(island: CGRect, screen: CGRect, size: CGSize) -> CGRect {
    let x = min(max((island.midX - size.width / 2).rounded(), screen.minX + 12), screen.maxX - 12 - size.width)
    let y = max(screen.minY + 12, (island.minY - cardGap - size.height).rounded())
    return CGRect(x: x, y: y, width: size.width, height: size.height)
  }
  /** The evidence view: wide enough for a row on one line, at most 72 percent of the screen's height (it scrolls inside). */
  static func evidenceSize(screen: CGRect) -> CGSize {
    CGSize(width: min(600, max(320, screen.width - 80)).rounded(), height: min(640, max(300, screen.height * 0.72)).rounded())
  }
  /** Centred on the island's own screen. */
  static func evidenceRect(screen: CGRect) -> CGRect {
    let s = evidenceSize(screen: screen)
    return CGRect(x: (screen.midX - s.width / 2).rounded(), y: (screen.midY - s.height / 2).rounded(), width: s.width, height: s.height)
  }

  // ---------- the state machine (IntelCard.swift runs its effects) ----------
  enum Phase: Equatable { case idle, queued, opening, card, toEvidence, openingEvidence, evidence, closing }
  enum Press: Equatable { case yes, no, how, close }
  enum Effect: Equatable {
    /// Join the island queue (IntelCore.queueId, kind intel, priority low, ttl waitLimit).
    case enqueue(Card)
    case finishQueue(String)
    /// Out of the island just under it (calm: a fade in place).
    case openCard(Card, calm: Bool)
    /// The island grows into the centred evidence view on its own screen (calm: a fade).
    case openEvidence(Card, calm: Bool)
    /// Back into the island (sound: the person dismissed it); the shell calls closedBack when it is in.
    case close(sound: Bool)
    /// Gone at once: no animation, no sound.
    case hideNow
    case answer(String)
    case startTimer(Double)
    case stopTimer
    case log(String)
  }
  struct GymYes: Equatable { var pid: String; var at: Double }

  struct Engine {
    private(set) var phase: Phase = .idle
    private(set) var card: Card?
    /// Whether "shown" went for the current card (once per card).
    private(set) var shownSent = false
    /// The last gym card this Mac answered Yes: intelGym is honoured once, for it only, within gymWindow.
    private(set) var gymYes: GymYes?

    var pid: String? { card?.pid }
    var onStage: Bool { [.opening, .card, .toEvidence, .openingEvidence, .evidence, .closing].contains(phase) }

    private func say(_ act: Act) -> Effect { .answer(IntelCore.answer(pid: card?.pid ?? "", acct: card?.acct ?? "", act: act)) }
    private mutating func end() { phase = .idle; card = nil; shownSent = false }
    // Privacy (manager review, 17 Dec 2026): a gate closing is never logged, never counted, never named. drop and silent write
    // no log line at all, whatever the reason; only the protocol answer goes to the page.
    /** Dropped by a gate: gone at once, answered "dropped", the queue moves on. */
    private mutating func drop() -> [Effect] {
      guard let c = card else { return [] }
      var fx: [Effect] = []
      if onStage { fx += [.stopTimer, .hideNow] }
      fx += [say(.dropped), .finishQueue(queueId(c.pid))]
      end()
      return fx
    }
    /** Gone at once with no answer (intelCancel, the vault locked, another account, or a gate while already answered). */
    private mutating func silent() -> [Effect] {
      guard let c = card else { return [] }
      var fx: [Effect] = []
      if onStage { fx += [.stopTimer, .hideNow] }
      fx.append(.finishQueue(queueId(c.pid)))
      end()
      return fx
    }
    /** A gate holds now: the vault gone is silent, an answer already sent (closing) is silent, anything else is "dropped". */
    private mutating func held(_ h: Hold) -> [Effect] {
      if h == .vault || phase == .closing { return silent() }
      return drop()
    }

    /** A card from the page. `urgentAhead`: an urgent card is in the queue now. */
    mutating func receive(_ c: Card, env: Env, urgentAhead: Bool) -> [Effect] {
      if card?.pid == c.pid { return [] }   // the same card twice: one card
      let answerNew: (Act) -> Effect = { .answer(IntelCore.answer(pid: c.pid, acct: c.acct, act: $0)) }
      if let h = hold(env, spawning: true) {
        if h == .vault { return [] }   // the page is locked: nobody to answer
        return [answerNew(.dropped)]
      }
      if phase != .idle { return [answerNew(.dropped), .log("a card was dropped (another card is out)")] }   // never two at once
      if urgentAhead { return [answerNew(.dropped), .log("a card was dropped (behind an urgent card)")] }
      card = c; phase = .queued; shownSent = false
      return [.enqueue(c)]
    }

    /** Its turn in the island queue: the gates again, then out of the island. */
    mutating func turn(_ p: String, env: Env) -> [Effect] {
      guard phase == .queued, card?.pid == p, let c = card else { return [] }
      if let h = hold(env, spawning: true) { return held(h) }
      phase = .opening
      return [.openCard(c, calm: calm(env))]
    }
    /** The stage opened (ok) or could not (no island to grow from, or a gate at that very moment): dropped, no log. */
    mutating func opened(_ p: String, ok: Bool) -> [Effect] {
      guard card?.pid == p else { return [] }
      switch phase {
      case .opening:
        guard ok else { return drop() }
        phase = .card
        var fx: [Effect] = []
        if !shownSent { shownSent = true; fx.append(say(.shown)) }
        return fx + [.startTimer(cardTime)]
      case .openingEvidence:
        guard ok else { return drop() }
        phase = .evidence
        return [.startTimer(evidenceTime)]
      default: return []
      }
    }
    /** A button on the card or the evidence view. The gates are looked at again at the moment of the press, before any answer:
     *  a press that comes after a gate closed it, or after a cancel, does nothing. `now`: ms, for the gym Yes. */
    mutating func press(_ b: Press, pid p: String, env: Env, now: Double) -> [Effect] {
      guard card?.pid == p, let c = card else { return [] }
      let live: Bool
      switch (phase, b) {
      case (.card, .yes): live = c.buttons.yes != nil
      case (.card, .no), (.card, .how), (.evidence, .close), (.openingEvidence, .close), (.toEvidence, .close): live = true
      default: live = false
      }
      guard live else { return [] }
      if let h = hold(env) { return held(h) }
      switch (phase, b) {
      case (.card, .yes):
        if c.kind == .gym { gymYes = GymYes(pid: c.pid, at: now) }
        phase = .closing
        return [.stopTimer, say(.yes), .close(sound: true)]
      case (.card, .no):
        phase = .closing
        return [.stopTimer, say(.no), .close(sound: true)]
      case (.card, .how):
        phase = .toEvidence
        return [.stopTimer, say(.how), .close(sound: false)]
      default:
        phase = .closing
        return [.stopTimer, say(.evidenceClosed), .close(sound: true)]
      }
    }
    /** Escape (the existing global Escape path): No on the card, Close on the evidence view. Gates first, as for a press. */
    mutating func escape(env: Env) -> [Effect] {
      guard card != nil, [.card, .toEvidence, .openingEvidence, .evidence].contains(phase) else { return [] }
      if let h = hold(env) { return held(h) }
      if phase == .card {
        phase = .closing
        return [.stopTimer, say(.escape), .close(sound: true)]
      }
      phase = .closing
      return [.stopTimer, say(.evidenceClosed), .close(sound: true)]
    }
    /** A double click closes the evidence view (never the card: a quick double click on a button must not throw it away). */
    mutating func doubleClick(env: Env) -> [Effect] {
      guard phase == .evidence || phase == .openingEvidence else { return [] }
      return escape(env: env)
    }
    /** Its time ran out (the shell waits while the mouse rests on it). */
    mutating func timedOut(_ p: String, env: Env) -> [Effect] {
      guard card?.pid == p, phase == .card || phase == .evidence else { return [] }
      if let h = hold(env) { return held(h) }
      if phase == .card { phase = .closing; return [say(.timeout), .close(sound: false)] }
      phase = .closing
      return [say(.evidenceClosed), .close(sound: false)]
    }
    /** The stage is back in the island. On the way to the evidence view the gates are looked at again before it opens. */
    mutating func closedBack(_ p: String, env: Env) -> [Effect] {
      guard card?.pid == p, let c = card else { return [] }
      switch phase {
      case .closing:
        end()
        return [.finishQueue(queueId(c.pid))]
      case .toEvidence:
        if let h = hold(env, spawning: true) { return held(h) }
        phase = .openingEvidence
        return [.openEvidence(c, calm: calm(env))]
      default: return []
      }
    }
    /** Something changed (1Password or Signal, a lock, the island, Do Not Disturb, private mode, the queue). In every phase,
     *  the closing one too: hidden at once, the queue moves on (no second answer once one went). */
    mutating func gate(env: Env, urgentAhead: Bool) -> [Effect] {
      guard card != nil, phase != .idle else { return [] }
      if let h = hold(env) { return held(h) }
      if phase == .queued && urgentAhead { return drop() }
      return []
    }
    /** The stage went away without this card closing it (another part hid it): never stuck, the queue moves on. */
    mutating func stageGone(_ p: String) -> [Effect] {
      guard card?.pid == p else { return [] }
      switch phase {
      case .card, .evidence, .toEvidence: return drop()
      case .closing: return silent()
      default: return []
      }
    }
    /** The queue let it go (it waited past its limit, or the queue is full). */
    mutating func queueDropped(_ p: String) -> [Effect] {
      guard phase == .queued, card?.pid == p else { return [] }
      return drop()
    }
    /** intelCancel: this card (or any, pid nil) goes at once: no animation, no sound, no answer. */
    mutating func cancel(_ p: String?) -> [Effect] {
      guard let c = card, p == nil || p == c.pid else { return [] }
      return silent()
    }
    /** intelDone: the card is already closed by then; anything still up for that pid (not on its way back) goes quietly. */
    mutating func done(_ p: String, ok: Bool) -> [Effect] {
      guard let c = card, c.pid == p, phase != .closing else { return [] }
      return silent()
    }
    /** The vault locked, a sign out or another account: gone at once, no answer; a gym Yes is forgotten. */
    mutating func vaultGone() -> [Effect] {
      gymYes = nil
      return silent()
    }
    /** intelGym: true only for the gym card this Mac just answered Yes, once, within gymWindow, and only with no gate holding
     *  at that moment (a stale or late pid, or a gate, opens nothing; the Yes is used up either way). */
    mutating func gym(_ p: String, now: Double, env: Env) -> Bool {
      guard let g = gymYes, g.pid == p else { return false }
      gymYes = nil
      guard now >= g.at, now - g.at <= gymWindow * 1000, hold(env) == nil else { return false }
      return true
    }
  }
}
