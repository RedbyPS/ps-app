import Foundation
// The New Year lock on the Mac: the shared list, many random clocks and zones, and the kept marks. Run by tests/newyear-test.sh.
var n = 0, bad = 0
func ok(_ c: Bool, _ what: String) { n += 1; if !c { bad += 1; print("FAIL - \(what)") } }
let iso = ISO8601DateFormatter(); iso.formatOptions = [.withInternetDateTime]
let rows = try! String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8).split(separator: "\n").filter { !$0.hasPrefix("#") }.map { $0.split(separator: "\t").map(String.init) }
for r in rows {
  if r[0] == "scene" {
    let d = NewYearCore.day(iso.date(from: r[2])!, TimeZone(identifier: r[3])!), seen = NewYearCore.read(r[4] == "-" ? "" : r[4])
    ok(NewYearCore.scene(d, seen: seen).rawValue == r[5], r[1]); ok(NewYearCore.open(2027, d) == (r[6] == "yes"), r[1] + ", open")
  } else {
    ok(NewYearCore.isMoment(was: iso.date(from: r[2])!, now: iso.date(from: r[3])!, zone: TimeZone(identifier: r[4])!, said: NewYearCore.read(r[5] == "-" ? "" : r[5]), busy: r[6] == "busy") == (r[7] == "yes"), r[1])
  }
}
let cases = n
// Random clocks and zones, checked against the system's own words for the date there.
var g = SystemRandomNumberGenerator(); let zones = TimeZone.knownTimeZoneIdentifiers, f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.calendar = Calendar(identifier: .gregorian); f.dateFormat = "yyyy-MM-dd"
let start = iso.date(from: "2026-12-30T00:00:00Z")!.timeIntervalSince1970
for i in 0..<20000 {
  let z = TimeZone(identifier: zones.randomElement(using: &g)!)!, wide = i % 3 == 0, at = Date(timeIntervalSince1970: start + Double.random(in: 0..<(wide ? 86400 * 800 : 86400 * 12), using: &g).rounded())
  f.timeZone = z; let s = f.string(from: at), md = String(s.suffix(5)), y = Int(s.prefix(4))!
  let first = NewYearCore.scene(NewYearCore.day(at, z), seen: []), again = NewYearCore.scene(NewYearCore.day(at, z), seen: [y])
  ok(first == (y >= 2027 && md >= "01-01" && md <= "01-31" ? .full : .none), "random first \(at) \(z.identifier)"); ok(again == (y >= 2027 && md >= "01-01" && md <= "01-07" ? .short : .none), "random again \(at) \(z.identifier)")
}
ok(NewYearCore.adding(nil, 2027) == "2027" && NewYearCore.adding("2027", 2027) == "2027" && NewYearCore.adding("x,2027", 2028) == "2027,2028", "marks are kept clean")
ok(NewYearCore.dropping("2027,2028", 2028) == "2027" && NewYearCore.dropping(nil, 2027) == "", "a start that never showed gives its mark back")
ok(NewYearCore.read((2027...2060).map(String.init).joined(separator: ",")).count == 12, "the list cannot grow without end")
ok(NewYearCore.read(2027) == [] && NewYearCore.read(["2027"]) == [], "a mark of the wrong kind is no mark")
ok(NewYearCore.day(Date(timeIntervalSince1970: .nan), .current) == nil && NewYearCore.scene(nil, seen: []) == .none, "a clock that cannot be read: nothing")
ok(NewYearCore.exists(version: "1.94", flag: nil) && !NewYearCore.exists(version: "1.93", flag: nil) && NewYearCore.exists(version: "1.93", flag: "1") && !NewYearCore.exists(version: "2.00", flag: "0"), "one switch")
// Its place among the start scenes, and the waits.
ok(CakeScene.allCases.allSatisfy { s in CakeCore.withNewYear(s, .none) == s && [.full, .short].allSatisfy { CakeCore.withNewYear(s, $0) == (s == .snow ? .newYear : s) } }, "only ever in the snow's place")
for m in [CakeCore.SnowMotion.full, .still] { for f in [true, false] {
  ok(CakeCore.newYearWait(.landed, motion: m, first: f) > (m == .still ? CakeCore.newYearStillFadeSeconds : CakeCore.snowClearSeconds + (f ? CakeCore.newYearAfterSeconds : 0)) + 1, "the Mac waits longer than the scene takes")
  ok(CakeCore.newYearWait(.flying, motion: m, first: f) == CakeCore.snowWait(.flying, motion: m) && CakeCore.newYearWait(.loading, motion: m, first: f) == CakeCore.snowWait(.loading, motion: m), "until the app is asked, exactly the snow's waits")
} }
ok(CakeCore.newYearMotion(reduceMotion: true, macLowPower: false, masterLowPower: false) == .still && CakeCore.newYearMotion(reduceMotion: false, macLowPower: true, masterLowPower: false) == .still
   && CakeCore.newYearMotion(reduceMotion: false, macLowPower: false, masterLowPower: true) == .still && CakeCore.newYearMotion(reduceMotion: false, macLowPower: false, masterLowPower: false) == .full, "Reduce Motion and Low Power: the still picture")
// The marks through the class itself: one whole scene a year, an unseen one comes back, a replay changes nothing.
let suite = "newyear-test-" + UUID().uuidString, store = UserDefaults(suiteName: suite)!
func at(_ s: String) -> Date { var c = Calendar(identifier: .gregorian); c.timeZone = .current; let p = s.split(separator: "-").map { Int($0)! }; return c.date(from: DateComponents(year: p[0], month: p[1], day: p[2], hour: 9))! }
func made(_ flag: String?, _ v: String = "2.00") -> NewYearMarks { NewYearMarks(version: v, flag: flag, trying: false, store: store) }
ok(made(nil).start(replay: false, now: at("2026-12-31")) == .none && store.string(forKey: NewYearCore.seenKey) == nil, "before: nothing, and nothing kept")
ok(made(nil).start(replay: true, now: at("2026-12-31")) == .none, "nor by a replay from Settings")
let one = made(nil); ok(one.start(replay: false, now: at("2027-01-01")) == .full, "the first start"); ok(made(nil).start(replay: false, now: at("2027-01-01")) == .short, "a second start at the same moment is not the first")
one.unseen(); ok(made(nil).start(replay: false, now: at("2027-01-01")) == .full, "never on screen: the next one is the first again")
do { let fresh = "newyear-test-" + UUID().uuidString, own = UserDefaults(suiteName: fresh)!; func mine() -> NewYearMarks { NewYearMarks(version: "2.00", flag: nil, trying: false, store: own) }; defer { own.removePersistentDomain(forName: fresh) }
  let m = mine(); ok(m.start(replay: false, now: at("2027-01-01")) == .full, "a Mac of its own: the first start"); _ = m.start(replay: true, now: at("2027-01-02")); m.unseen()
  ok(mine().start(replay: false, now: at("2027-01-02")) == .short, "seen once, then a replay that never shows: it does not come whole a second time") }
ok(made(nil).start(replay: true, now: at("2027-01-20")) == .full && made(nil).start(replay: false, now: at("2027-01-20")) == .none, "a replay shows it and changes nothing")
ok(made("0").start(replay: false, now: at("2028-01-01")) == .none && made(nil, "1.93").start(replay: false, now: at("2028-01-01")) == .none && store.string(forKey: NewYearCore.seenKey) == "2027", "switched off: nothing, and nothing kept")
store.removePersistentDomain(forName: suite)
print("\(n - bad)/\(n) passed (\(cases) from the shared list of \(rows.count))"); exit(bad == 0 ? 0 : 1)
