import Foundation

// The New Year lock (24 Dec 2026), the same rule as the web app's src/core/newyear.ts and Android's NewYear.kt: all three run the
// same list of cases (tests/newyear-cases.tsv, tests/newyear-test.sh). Pure: no window, no clock of its own, nothing saved.
//  - Only this Mac's own clock and time zone count, read as a calendar date. Always the plain (Gregorian) calendar, also on a Mac
//    set to another one, where the year would be 2570.
//  - The first start of a year up to 31 January gets the whole scene, once per Mac and year. After it, until 7 January, the short
//    one. Then the snow again.
//  - What was seen is a list of years. A clock put forward and back can bring the scene early (only for who changed the clock), it
//    never comes twice in full, and a clock that once stood in 2035 does not lock out 2028.
enum NewYearCore {
  enum Scene: String { case none, full, short }
  struct Day: Equatable { let y: Int, m: Int, d: Int }
  static let from = 2027, fullUntil = 31, shortUntil = 7
  static let moment = 90.0
  /// UserDefaults: the years whose whole scene this Mac has seen, and the years whose moment the island has shown.
  static let seenKey = "newyear.seen", saidKey = "newyear.said"

  static func day(_ at: Date, _ zone: TimeZone) -> Day? {
    guard at.timeIntervalSince1970.isFinite, abs(at.timeIntervalSince1970) < 8.64e12 else { return nil }
    var c = Calendar(identifier: .gregorian); c.timeZone = zone
    let p = c.dateComponents([.era, .year, .month, .day], from: at)
    guard let y = p.year, let m = p.month, let d = p.day else { return nil }
    return Day(y: p.era == 0 ? 1 - y : y, m: m, d: d)
  }
  /// Is that year here yet on this Mac? For anything that waits for 1 January.
  static func open(_ year: Int, _ day: Day?) -> Bool { day.map { $0.y >= year } ?? false }
  static func first(_ year: Int, seen: [Int]) -> Bool { !seen.contains(year) }
  static func scene(_ day: Day?, seen: [Int]) -> Scene {
    guard let day, open(from, day), day.m == 1 else { return .none }
    if first(day.y, seen: seen) { return day.d <= fullUntil ? .full : .none }
    return day.d <= shortUntil ? .short : .none
  }

  /// The kept years ("2027,2028"). Anything that is not a year is left out, so a damaged mark can never lock anything.
  static func read(_ raw: Any?) -> [Int] {
    guard let s = raw as? String else { return [] }
    var out: [Int] = []
    for x in s.prefix(400).split(separator: ",") where x.utf8.count == 4 && x.utf8.allSatisfy({ (48...57).contains($0) }) {
      if let y = Int(x), y >= from, !out.contains(y) { out.append(y) }
    }
    return Array(out.suffix(12))
  }
  static func adding(_ raw: Any?, _ year: Int) -> String { (read(raw).filter { $0 != year } + [year]).suffix(12).map(String.init).joined(separator: ",") }
  static func dropping(_ raw: Any?, _ year: Int) -> String { read(raw).filter { $0 != year }.map(String.init).joined(separator: ",") }

  /// The moment itself, for an app that is open at midnight: true once, in the first minute and a half of 1 January, if the app was
  /// already looking at the clock before it, and nothing speaks against it (a call, a recording, private mode and so on).
  static func isMoment(was: Date, now: Date, zone: TimeZone, said: [Int], busy: Bool) -> Bool {
    guard !busy, now > was, let a = day(was, zone), let b = day(now, zone), let before = day(now.addingTimeInterval(-moment), zone) else { return false }
    return b.y >= from && b.m == 1 && b.d == 1 && a.y < b.y && before.y < b.y && first(b.y, seen: said)
  }

  /// Is the New Year in this build at all? By itself from version 1.94, "1" in an earlier one, "0" takes it away (build.sh writes the
  /// page's own flag, VITE_NEW_YEAR, into the app). No: every start is exactly what it was.
  static let flagKey = "MasterNewYear"
  static func exists(version: String?, flag: String?) -> Bool { MacDesignCore.exists(version: version, flag: flag) }
}
