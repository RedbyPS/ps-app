import Foundation

// The currency converter at the Mac's search bar (24 Dec 2026): he opens Spotlight, types "50 lari", and Master's own sheet rises out of
// the bar with the answer. This file holds the rules, with no macOS in it, so tests/money-test.swift runs them with a fake Spotlight, a
// fake field and a fake clock. Around it: MoneyReader.swift (what the text means), MoneyBar.swift (Spotlight's field, the keys, the
// panel), MoneySheetView.swift (the drawing) and MoneyFetch.swift (the table of rates).
//
// Hard limits, kept here:
// - Text is read only while Spotlight is open, and never while 1Password or Signal is in front.
// - What is no money is dropped at the first look: the text is not kept in any property, not logged, not passed on. Only the answer
//   stays, and only while it is on the screen.
// - When the field cannot be read nothing is shown, and one line in the log says why, without a word he typed.
// - Off (Features "spotlight-money") nothing in here runs.

struct MoneySheet: Decodable, Equatable {
  struct Row: Decodable, Equatable { let code, name, text, start, copy, line: String }
  let from: String
  let to: String?
  let rows: [Row]
  let said: String
  let other: String?
  let keep: String?
  /// The same question with another amount: the picked currency stays picked.
  func sameAs(_ o: MoneySheet?) -> Bool { from == o?.from && to == o?.to }
}

enum MoneyField: Equatable {
  case text(String)
  case unreadable(String)   // why, in fixed words of our own, never anything from the screen
}

/// Watches while Spotlight is open. One queue only. The caller calls look() again after the seconds it gives back, nil: go to sleep.
final class MoneyWatch {
  struct World {
    var shut: () -> Bool
    var visible: () -> Bool
    var field: () -> MoneyField
    var read: (String) -> MoneySheet?
    var show: (MoneySheet?) -> Void
    var say: (String) -> Void
  }
  static let every = 0.033, fadeIn = 0.12, probeGap = 0.25, grace = 0.17, blindEvery = 0.5, tries = 12
  /// A minute without a key: four looks a second are enough, however long Spotlight stays open.
  static let calmAfter = 60.0, calm = 0.25
  private let w: World
  private(set) var open = false
  private(set) var sheet: MoneySheet?
  private var asleep = true, again = false, probedAt = -Double.infinity, misses = 0, failed = 0, blind = false, worked = false
  private var emptySince: Double?
  private var keyAt = -Double.infinity
  /// The moment of the last look that found Spotlight open and its field readable. Only from here do the keys know that the sheet is looked after.
  private(set) var sawAt: Double?
  private var said = Set<String>()
  init(_ w: World) { self.w = w }

  /// A key went down somewhere. Never which. While we sleep it asks for one look, at most four times a second.
  func key(at now: Double) -> Double? {
    keyAt = now
    guard asleep, !w.shut() else { return nil }
    asleep = false; again = true
    return max(0, Self.probeGap - (now - probedAt))
  }

  func look(at now: Double) -> Double? {
    if w.shut() { return close() }
    if !open {
      probedAt = now
      guard w.visible() else {
        if again { again = false; return Self.fadeIn }   // the key came while Spotlight was still fading in
        asleep = true; return nil
      }
      open = true; misses = 0; failed = 0; blind = false
    } else if !w.visible() {
      misses += 1
      return misses >= 2 ? close() : Self.every
    }
    misses = 0
    if blind { return Self.blindEvery }
    switch w.field() {
    case .unreadable(let why):
      put(nil, now)
      failed += 1
      if failed >= Self.tries { blind = true; once("the search field cannot be read (\(why)), nothing is shown") }
    case .text(let t):
      if w.shut() { return close() }   // 1Password or Signal came forward while we read
      failed = 0
      if !worked { worked = true; once("reading the search field works") }
      sawAt = now
      put(w.read(t), now, atOnce: t.isEmpty)
    }
    return now - keyAt > Self.calmAfter ? Self.calm : Self.every
  }

  /// Return was pressed: is it still money at this very moment? Reads the field once more, so a key typed just before counts.
  func confirm() -> MoneySheet? {
    guard open, !w.shut(), w.visible(), case .text(let t) = w.field(), !w.shut(), let s = w.read(t) else { return nil }
    if s != sheet { sheet = s; w.show(s) }
    return s
  }
  /// May a Return that was taken and is not ours be handed back? Only to a Spotlight that is still open, never with 1Password or Signal in front,
  /// and only at once. The caller sends it to Spotlight's own process, so it cannot land anywhere else.
  func mayGiveBack(pressed: Double, now: Double) -> Bool { !w.shut() && w.visible() && !w.shut() && MoneyKeys.mayGiveBack(pressed: pressed, now: now) }
  /// The other reading was chosen: the same text read again gives another answer.
  func turned() { if open { emptySince = nil } }

  private func put(_ s: MoneySheet?, _ now: Double, atOnce: Bool = false) {
    guard let s else {
      guard sheet != nil else { return }
      // A word that is only half there gets a moment, so nothing blinks while he types. An empty field gets none.
      if atOnce || emptySince != nil { if atOnce || now - emptySince! >= Self.grace { emptySince = nil; sheet = nil; w.show(nil) } } else { emptySince = now }
      return
    }
    emptySince = nil
    if s != sheet { sheet = s; w.show(s) }
  }
  private func close() -> Double? {
    open = false; asleep = true; sawAt = nil; again = false; blind = false; failed = 0; misses = 0; emptySince = nil
    if sheet != nil { sheet = nil; w.show(nil) }
    return nil
  }
  private func once(_ line: String) { if said.insert(line).inserted { w.say(line) } }
}

/// Which keys are ours while the sheet is up. Everything else is Spotlight's, always. Plain values, for the tap's thread.
struct MoneyKeys {
  enum Act: Equatable { case walk(Int), copy, turn }
  private(set) var up = false, count = 0, index = 0, second = false
  /// He went down into Spotlight's own results: Return is Spotlight's again until he types.
  private(set) var away = false
  private var held = Set<Int64>()
  /// When Spotlight and its field were last really seen with the sheet up. A sheet nobody has looked after for this long takes no key at all:
  /// macOS may answer late, and Spotlight may be gone meanwhile.
  private(set) var seenAt = 0.0
  static let stale = 0.4
  mutating func seen(at now: Double) { seenAt = now }
  /// Keys went past us (the watchdog, while Master's main thread hung): what we held is not ours any more. The sheet itself is still there, and
  /// `seenAt` says when its keys are ours again.
  mutating func forget() { held = [] }
  /// A Return that was taken and turns out not to be ours goes back only at once. Later he may be in another app, and there it could send
  /// something half written. Then it is dropped.
  static func mayGiveBack(pressed: Double, now: Double) -> Bool { now >= pressed && now - pressed <= stale }

  /// One to four codes, none twice. nil: that is no list of currencies.
  static func clean(_ v: Any?) -> [String]? {
    guard let l = v as? [String] else { return nil }
    var o: [String] = []; for c in l where c.count == 3 && c.allSatisfy({ $0.isASCII && $0.isUppercase }) && !o.contains(c) && o.count < 4 { o.append(c) }
    return o.isEmpty ? nil : o
  }
  /// rows: how many there was room for.
  mutating func show(_ s: MoneySheet?, rows: Int, same: Bool) {
    guard let s else { up = false; away = false; index = 0; count = 0; second = false; return }
    if !up || !same { index = 0 }
    up = true; count = rows; second = s.other != nil; index = min(index, max(0, count - 1))
  }
  /// plain: no Command, Control, Option or Shift.
  mutating func key(down: Bool, code: Int64, plain: Bool, repeating: Bool, now: Double = 0) -> (take: Bool, act: Act?) {
    if !down { return (held.remove(code) != nil, nil) }
    if repeating && held.contains(code) { guard now - seenAt <= Self.stale else { return (true, nil) }; return code == 125 || code == 126 ? walk(code) : (true, nil) }
    if repeating { return (false, nil) }   // held since before the sheet was there: it stays with whoever had it
    held.remove(code)
    guard up, now - seenAt <= Self.stale else { return (false, nil) }
    switch code {
    case 53: up = false; return (false, nil)                                  // Esc is Spotlight's, and ours goes with it
    case 36 where plain && !away, 76 where plain && !away: held.insert(code); return (true, .copy)
    case 48 where plain && !away && second: held.insert(code); return (true, .turn)
    case 126 where plain && !away: held.insert(code); return walk(code)
    case 125 where plain && !away && index > 0: held.insert(code); return walk(code)
    case 125 where plain: away = true; return (false, nil)
    case 36, 48, 76, 123, 124, 126: return (false, nil)
    default: away = false; return (false, nil)
    }
  }
  private mutating func walk(_ code: Int64) -> (take: Bool, act: Act?) {
    let to = index + (code == 126 ? 1 : -1)
    guard up, to >= 0, to < count else { return (true, nil) }
    index = to; return (true, .walk(to))
  }
}

/// Where the sheet stands: right on top of the bar, never over the bar or what is under it. Coordinates from the bottom left, as AppKit has them.
enum MoneyPlace {
  static let big = 104.0, small = 40.0, foot = 40.0, edge = 14.0, inset = 16.0, width = 688.0, least = 440.0
  static func height(rows: Int) -> Double { edge + big + Double(max(0, rows - 1)) * small + foot + edge }
  /// bar: the search bar. screen: the part of its screen under the menu bar. nil: no room, then nothing is shown.
  static func fit(bar: CGRect, screen: CGRect, rows: Int) -> (frame: CGRect, rows: Int)? {
    guard bar.width > 100, bar.height > 10, screen.intersects(bar) else { return nil }
    let room = Double(screen.maxY - bar.maxY) - 6
    var n = rows
    while n > 1 && height(rows: n) > room { n -= 1 }
    guard n > 0, height(rows: n) <= room else { return nil }
    let w = min(width, max(least, Double(bar.width) - 2 * inset)), x = min(max(Double(bar.midX) - w / 2, Double(screen.minX) + 8), Double(screen.maxX) - w - 8)
    return (CGRect(x: x.rounded(), y: Double(bar.maxY).rounded(.up), width: w, height: height(rows: n)), n)
  }
}

// MARK: - The table of rates

struct MoneyTable: Codable, Equatable {
  struct Source: Codable, Equatable { var name: String; var date: String; var codes: [String] }
  var gel: [String: Double]      // lari for one unit
  var sources: [Source]
}

enum MoneyRates {
  static let bankName = "National Bank of Georgia", wideName = "Frankfurter"
  struct Part: Equatable { var date: String; var rates: [String: Double] }
  /// Two sources may differ by this much. More: one of them is wrong.
  static let agree = 0.03
  /// Without a second opinion a rate may move this much since the last good table.
  static let alone = 0.10

  private static func good(_ v: Double?) -> Double? { v.flatMap { $0.isFinite && $0 > 0 ? $0 : nil } }
  private static func day(_ v: Any?) -> String? { guard let s = v as? String, let r = s.range(of: #"^\d{4}-\d{2}-\d{2}"#, options: .regularExpression) else { return nil }; return String(s[r]) }
  private static func json(_ d: Data) -> Any? { d.count < 2_000_000 ? try? JSONSerialization.jsonObject(with: d) : nil }

  /// National Bank of Georgia: lari for `quantity` units.
  static func bank(_ d: Data) -> Part? {
    guard let top = (json(d) as? [[String: Any]])?.first, let date = day(top["date"]), let list = top["currencies"] as? [[String: Any]] else { return nil }
    var o: [String: Double] = [:]
    for c in list { if let code = c["code"] as? String, let r = good((c["rate"] as? NSNumber)?.doubleValue), let q = good((c["quantity"] as? NSNumber)?.doubleValue) { o[code] = r / q } }
    return o["USD"] != nil && o.count >= 30 ? Part(date: date, rates: o) : nil
  }
  /// Frankfurter: units for one dollar, each with its own day. The oldest day counts.
  static func wide(_ d: Data) -> Part? {
    guard let list = json(d) as? [[String: Any]] else { return nil }
    var o: [String: Double] = [:], dates: [String] = []
    for c in list where c["base"] as? String == "USD" { if let code = c["quote"] as? String, let r = good((c["rate"] as? NSNumber)?.doubleValue), let on = day(c["date"]) { o[code] = r; dates.append(on) } }
    guard o.count >= 100, let date = dates.sorted().first(where: { x in dates.filter { $0 <= x }.count * 20 >= dates.count }) else { return nil }
    return Part(date: date, rates: o)
  }
  /// The free currency-api: units for one dollar. Only used to check the others.
  static func check(_ d: Data) -> Part? {
    guard let top = json(d) as? [String: Any], let date = day(top["date"]), let usd = top["usd"] as? [String: Any] else { return nil }
    var o: [String: Double] = [:]
    for (k, v) in usd where k.count == 3 { if let r = good((v as? NSNumber)?.doubleValue) { o[k.uppercased()] = r } }
    return o.count >= 100 ? Part(date: date, rates: o) : nil
  }

  /// A new table, or nil: then the last good one stays. codes: the currencies Master has names for. Every rate needs a second source that agrees,
  /// or else must stand near the last good one. What passes neither keeps its last good rate, with the day that one is from.
  static func join(bank: Part?, wide: Part?, check: Part?, old: MoneyTable?, codes: Set<String>, today: String) -> (table: MoneyTable?, kept: [String]) {
    guard let bank, let usd = bank.rates["USD"], bank.date <= next(today) else { return (nil, []) }
    func near(_ a: Double?, _ b: Double?, _ by: Double) -> Bool { guard let a, let b else { return false }; return abs(a / b - 1) <= by }
    // The dollar carries every other rate, so it is checked first and alone.
    let others = [wide?.rates["GEL"], check?.rates["GEL"]].compactMap { $0 }
    guard others.isEmpty ? near(usd, old?.gel["USD"], alone) : others.contains(where: { near($0, usd, agree) }) else { return (nil, []) }
    var gel: [String: Double] = ["GEL": 1], fromBank = ["GEL"], fromWide: [String] = [], kept: [String] = []
    for c in codes.sorted() where c != "GEL" {
      let b = bank.rates[c], w = wide?.rates[c].map { usd / $0 }, k = check?.rates[c].map { usd / $0 }, o = old?.gel[c]
      if let b, c == "USD" || near(b, w, agree) || near(b, k, agree) || (w == nil && k == nil && near(b, o, alone)) { gel[c] = b; fromBank.append(c) }
      else if b == nil, let w, near(w, k, agree) || (k == nil && near(w, o, alone)) { gel[c] = w; fromWide.append(c) }
      else if let o { gel[c] = o; kept.append(c) }
    }
    var sources = [MoneyTable.Source(name: bankName, date: bank.date, codes: fromBank)]
    if let wide, !fromWide.isEmpty { sources.append(.init(name: wideName, date: wide.date, codes: fromWide)) }
    for s in old?.sources ?? [] { let mine = s.codes.filter(kept.contains); if !mine.isEmpty { sources.append(.init(name: s.name, date: s.date, codes: mine)) } }
    return (MoneyTable(gel: gel, sources: sources), kept)
  }
  /// A plain day about four days on: the bank gives out the next working day's rate in the evening. A date beyond that is a fault. Only compared as text.
  static func next(_ day: String) -> String { let p = day.split(separator: "-").compactMap { Int($0) }; guard p.count == 3 else { return day }; return p[2] >= 28 ? String(format: "%04d-%02d-%02d", p[1] == 12 ? p[0] + 1 : p[0], p[1] % 12 + 1, 4) : String(format: "%04d-%02d-%02d", p[0], p[1], p[2] + 4) }

  static let every = 6 * 3600.0
  /// Four times a day at most. After a failure sooner, but never more than once in half an hour.
  static func due(at now: Double, tried: Double?, got: Double?) -> Bool {
    if let tried, now >= tried, now - tried < 1800 { return false }
    guard let got, now >= got else { return true }
    return now - got >= every
  }
}
