import Cocoa
import JavaScriptCore

var passed = 0, failed = 0
func ok(_ name: String, _ v: @autoclosure () -> Bool) { if v() { passed += 1 } else { failed += 1; print("FAILED: \(name)") } }
let a = CommandLine.arguments, rates = try! Data(contentsOf: URL(fileURLWithPath: a[2])), given = try! JSONDecoder().decode(MoneyTable.self, from: rates)
let MINE = ["USD", "GBP", "EUR", "GEL"]

// 1. The reading: macOS's JavaScriptCore against node, every input of both lists, both readings.
let reader = MoneyReader(script: try! String(contentsOfFile: a[1], encoding: .utf8))!
ok("no table, no answer", reader.read("50 lari", mine: MINE, last: [:], turn: false) == nil)
ok("a broken table is refused", !reader.rates("{}") && !reader.rates("nonsense")); ok("the table", reader.rates(given))
struct Said: Decodable { let text: String; let turn: Bool; let say: String? }
let said = try! JSONDecoder().decode([Said].self, from: Data(contentsOf: URL(fileURLWithPath: a[3])))
var same = 0
for s in said { let want = s.say.map { try! JSONDecoder().decode(MoneySheet.self, from: Data($0.utf8)) }; if reader.read(s.text, mine: MINE, last: [:], turn: s.turn) == want { same += 1 } else { ok("the same as node: \(s.text)", false) } }
ok("all the same", same == said.count && said.count > 1100); ok("enough answers in it", said.filter { $0.say != nil }.count > 550)
func read(_ t: String) -> MoneySheet? { reader.read(t, mine: MINE, last: [:], turn: false) }
ok("50 lari", read("50 lari")?.rows.first?.text == "19.35" && read("50 lari")?.said == "50 Georgian lari")
ok("what he picked last", reader.read("50 dollars", mine: MINE, last: ["dollar": "CAD"], turn: false)?.from == "CAD"); ok("the choice to keep", read("50 dollars")?.keep == "dollar=CAD" && read("1,250 usd")?.keep == nil)
let t0 = DispatchTime.now().uptimeNanoseconds; for _ in 0..<20 { for s in said.prefix(200) { _ = reader.read(s.text, mine: MINE, last: [:], turn: false) } }
print(String(format: "one look in the app's engine: %.3f ms", Double(DispatchTime.now().uptimeNanoseconds - t0) / 4000 / 1e6))

// 2. The watch, with a fake Spotlight, a fake field and a fake clock.
final class Fake {
  var clock = 100.0, spotlight = false, protected = false, field: MoneyField = .text(""), shown: [String?] = [], log: [String] = [], reads = 0, looks = 0, nextAt: Double?
  lazy var w = MoneyWatch(.init(shut: { self.protected }, visible: { self.looks += 1; return self.spotlight }, field: { self.reads += 1; return self.field }, read: { read($0) }, show: { self.shown.append($0?.rows.first?.text) }, say: { self.log.append($0) }))
  func key() { if let d = w.key(at: clock) { nextAt = clock + d } }
  func run(_ s: Double) { let end = clock + s; while let n = nextAt, n <= end { clock = n; nextAt = w.look(at: clock).map { clock + $0 } }; clock = end }
  func type(_ t: String) { for i in 1...t.count { field = .text(String(t.prefix(i))); key(); run(0.06) } }
}
do { let f = Fake(); f.key(); f.run(3); ok("keys elsewhere: a look or two, nothing read", f.looks == 2 && f.reads == 0 && f.nextAt == nil)
  for _ in 0..<100 { f.key(); f.run(0.05) }; ok("fast typing elsewhere: a few looks a second", f.looks < 60 && f.reads == 0) }
do { let f = Fake(); f.spotlight = true; f.type("50 lari"); ok("shown once, with the first letters that make sense", f.shown == ["19.35"]); ok("open", f.w.open)
  f.run(5); ok("nothing changes while nothing changes", f.shown == ["19.35"]); f.field = .text("60 lari"); f.run(0.1); ok("a new number", f.shown == ["19.35", "23.22"])
  f.field = .text("60 larx"); f.run(0.1); ok("a slip gets a moment", f.shown.count == 2); f.run(0.3); ok("then it goes", f.shown == ["19.35", "23.22", nil])
  f.field = .text("photos"); f.run(1); ok("no money, nothing", f.shown.count == 3); f.spotlight = false; f.run(1); ok("Spotlight shut: asleep", f.nextAt == nil && !f.w.open); let r = f.reads; f.run(60); ok("and nothing is read any more", f.reads == r)
  ok("one line in the log, with no word he typed", f.log == ["reading the search field works"]) }
do { let f = Fake(); f.spotlight = true; f.type("50 lari"); f.protected = true; f.run(0.1); ok("1Password or Signal comes forward: gone at once", f.shown == ["19.35", nil] && f.nextAt == nil); let r = f.reads; f.key(); f.run(5); ok("and nothing is read", f.reads == r) }
do { let f = Fake(); f.spotlight = true; f.field = .unreadable("no text field found"); f.key(); f.run(10); ok("a field that cannot be read: nothing is shown, one line", f.shown.isEmpty && f.log == ["the search field cannot be read (no text field found), nothing is shown"]); ok("and it stops trying", f.reads == MoneyWatch.tries)
  f.spotlight = false; f.run(2); f.spotlight = true; f.key(); f.run(3); ok("the line is not said again", f.log.count == 1) }
do { let f = Fake(); f.spotlight = true; f.type("50 lari"); f.field = .text(""); f.run(0.05); ok("an empty field: gone at once", f.shown == ["19.35", nil]) }
do { let f = Fake(); f.key(); f.spotlight = true; f.field = .text("50 gel"); f.run(0.2); ok("the key comes while Spotlight fades in", f.shown == ["19.35"]) }
do { let f = Fake(); f.spotlight = true; f.type("50 lari"); f.field = .text("20 quid"); ok("Return reads once more", f.w.confirm()?.rows.first?.copy == "25.52"); f.field = .text("20 quidditch"); ok("no money any more: Return goes back", f.w.confirm() == nil); f.field = .text("50 lari"); f.protected = true; ok("never over 1Password", f.w.confirm() == nil) }
let mirror = Mirror(reflecting: { let f = Fake(); f.spotlight = true; f.type("secret words"); return f.w }()); ok("the text is kept nowhere", !mirror.children.contains { "\($0.value)".contains("secret") })

// 3. The keys.
let one = read("50 lari")!, two = read("50 dollars")!
do { var k = MoneyKeys(); let press = { (c: Int64) in k.key(down: true, code: c, plain: true, repeating: false) }
  for c: Int64 in [36, 48, 53, 125, 126, 0] { ok("nothing up: key \(c) is Spotlight's", !press(c).take) }
  k.show(one, rows: 3, same: false); ok("Return copies", press(36) == (true, .copy)); ok("its way up is ours too", k.key(down: false, code: 36, plain: true, repeating: false).take); ok("held Return copies once", { _ = press(36); return k.key(down: true, code: 36, plain: true, repeating: true) == (true, nil) }())
  ok("no other reading: Tab is not ours", !press(48).take); ok("up walks", press(126) == (true, .walk(1))); ok("up again", press(126) == (true, .walk(2))); ok("the top", press(126) == (true, nil)); ok("down", press(125) == (true, .walk(1)) && press(125) == (true, .walk(0)))
  ok("down from the first row is Spotlight's", !press(125).take); ok("then Return is Spotlight's, both of them", !press(36).take && !press(76).take); ok("and up", !press(126).take); ok("typing brings it back", !press(0).take && press(36).take)
  ok("with Command nothing is ours", !k.key(down: true, code: 36, plain: false, repeating: false).take); ok("left and right are the text's", !press(123).take && !press(124).take)
  _ = press(126); k.show(read("60 lari"), rows: 3, same: true); ok("the pick stays while the amount changes", k.index == 1); k.show(two, rows: 3, same: false); ok("another currency begins at the first", k.index == 0); ok("Tab turns", press(48) == (true, .turn))
  ok("Esc is never ours", !press(53).take && !press(36).take); k.show(one, rows: 1, same: false); ok("one row: up does nothing", press(126) == (true, nil)) }
// macOS answers late, or not at all: a sheet nobody looked after takes no key, and a Return is never handed on late (it could send something in another app).
do { var k = MoneyKeys(); let one = read("50 lari")!; k.show(one, rows: 3, same: false); k.seen(at: 100)
  func press(_ c: Int64, _ t: Double, _ r: Bool = false) -> (take: Bool, act: MoneyKeys.Act?) { k.key(down: true, code: c, plain: true, repeating: r, now: t) }
  ok("just looked at: Return is ours", press(36, 100.1) == (true, .copy)); ok("its way up is ours, also late", k.key(down: false, code: 36, plain: true, repeating: false, now: 109).take)
  ok("half a second without a look: no key is ours", !press(36, 100.5).take && !press(126, 100.5).take && !press(48, 100.5).take); k.seen(at: 100.6); ok("looked at again: ours again", press(126, 100.7) == (true, .walk(1)))
  ok("held while macOS is silent: swallowed, but it does nothing", press(126, 102, true) == (true, nil))
  ok("a Return goes back at once or never", MoneyKeys.mayGiveBack(pressed: 100, now: 100.05) && !MoneyKeys.mayGiveBack(pressed: 100, now: 100.5) && !MoneyKeys.mayGiveBack(pressed: 100, now: 106) && !MoneyKeys.mayGiveBack(pressed: 100, now: 99)) }
do { var k = MoneyKeys(); k.show(read("50 lari")!, rows: 3, same: false); k.seen(at: 10); let t = 10.1
  ok("a key held since before the sheet stays with whoever had it", !k.key(down: true, code: 36, plain: true, repeating: true, now: t).take && !k.key(down: true, code: 126, plain: true, repeating: true, now: t).take && !k.key(down: false, code: 36, plain: true, repeating: false, now: t).take)
  _ = k.key(down: true, code: 36, plain: true, repeating: false, now: t); k.forget(); ok("keys went past us: nothing is held", !k.key(down: false, code: 36, plain: true, repeating: false, now: t).take)
  ok("after a hang no key is ours until Spotlight has been looked at", !k.key(down: true, code: 36, plain: true, repeating: false, now: t + 5).take); k.seen(at: t + 5); ok("then Return copies again, with the same sheet", k.key(down: true, code: 36, plain: true, repeating: false, now: t + 5.1) == (true, .copy)) }
// A Return that is not ours: back to a Spotlight that is still open, or nowhere.
do { let f = Fake(); f.spotlight = true; f.type("50 lari"); let t = f.clock; ok("Spotlight is open and it was just now: back", f.w.mayGiveBack(pressed: t, now: t + 0.1)); ok("too late: nowhere", !f.w.mayGiveBack(pressed: t, now: t + 0.6))
  f.protected = true; ok("Signal or 1Password came forward: nowhere", !f.w.mayGiveBack(pressed: t, now: t + 0.05) && f.w.confirm() == nil); f.protected = false; f.spotlight = false; ok("Spotlight is gone, a chat has the keyboard: nowhere", !f.w.mayGiveBack(pressed: t, now: t + 0.05)) }
do { let f = Fake(); f.spotlight = true; f.type("50 lari"); let t = f.w.sawAt; ok("a look that reads the field counts", t != nil); f.field = .unreadable("x"); f.run(0.1); ok("one that cannot read it does not", f.w.sawAt == t); f.spotlight = false; f.run(0.2); ok("and after Spotlight there is none", f.w.sawAt == nil) }
do { let f = Fake(); f.spotlight = true; f.type("50 lari"); f.run(59); let a = f.looks; f.run(5); let b = f.looks; f.run(60); let c = f.looks; ok("open all day: four looks a second after a minute", b - a > 20 && c - b < 260); f.field = .text("60 lari"); f.key(); f.run(0.4); ok("and awake again with the next key", f.shown.last == "23.22") }
do { let c = JSContext()!; c.evaluateScript(try! String(contentsOfFile: a[1], encoding: .utf8)); let m = c.objectForKeyedSubscript("money")!; _ = m.objectForKeyedSubscript("rates")!.call(withArguments: [String(decoding: rates, as: UTF8.self)])
  _ = m.objectForKeyedSubscript("read")!.call(withArguments: ["my secret words 50", "USD,GBP", "", false]); ok("the last text is not kept by JavaScript either", !(c.evaluateScript("[RegExp.input, RegExp.$_, RegExp.lastMatch, RegExp.leftContext, RegExp.rightContext, RegExp.$1].join('|')")!.toString()!.contains("secret"))) }
// How the parts that touch macOS are joined to it: no test runs them, so their lines are held here.
do { func file(_ n: String) -> String { ((try? String(contentsOfFile: "Sources/" + n, encoding: .utf8)) ?? "").split(separator: "\n", omittingEmptySubsequences: false).map { $0.components(separatedBy: "   // ")[0] }.joined(separator: "\n") }
  let bar = file("MoneyBar.swift"), app = file("main.swift")
  func order(_ s: String, _ a: String, _ b: String) -> Bool { guard let x = s.range(of: a), let y = s.range(of: b, range: x.upperBound..<s.endIndex) else { return false }; return x.lowerBound < y.lowerBound }
  ok("a Return goes back only when the watch allows it, and only to Spotlight", bar.contains("if watch?.mayGiveBack(pressed: pressed, now: Self.now) == true { TabWatch.shared.giveBack(key, to: SpotlightSystem.bundleID) }") && bar.components(separatedBy: "giveBack(").count == 2)
  let g = app.range(of: "func giveBack(_ e: CGEvent?, to bundleID: String) {").map { String(app[$0.upperBound...].prefix(620)) } ?? ""
  ok("posted to that one process, never to whatever has the keyboard, never with 1Password or Signal in front", g.contains("guard !Protected.closure.value, let pid") && g.contains("ev.postToPid(pid)") && g.contains("up.type = .keyUp") && !g.contains(".post(tap:") && g.contains("[e, up]"))
  ok("1Password and Signal come before the converter in the tap", order(app, "if Protected.front { return Unmanaged.passUnretained(e) }", "if MoneyBar.takes(type, e) { return nil }"))
  ok("the watchdog takes our held keys away", order(app, "{ MoneyBar.passed(); return mainStuck(e) }", "if MoneyBar.takes(type, e)"))
  ok("the watch asks about them itself", bar.contains("shut: { Protected.closure.value || !Self.isOn }"))
  ok("keys Master posts itself are left alone, and off means off", bar.contains("guard on, e.getIntegerValueField(.eventSourceUserData) != MAGIC else { return false }"))
  ok("nothing is copied and nothing is drawn with them in front", bar.contains("guard !Protected.front else { return }; let p = NSPasteboard.general") && bar.contains("guard let s, !Protected.front, let bar,"))
  ok("only a look that read the field counts for the keys", bar.contains("if w.sheet != nil, let saw = w.sawAt { Self.mu.lock(); Self.keys.seen(at: saw)") && bar.contains("!= 0, now: now)"))
  ok("1Password or Signal in front: off the screen at once, told by the app, not found by the next look", bar.contains("func protectedChanged() { if Protected.front, panel != nil { gone(); panel?.orderOut(nil) } }") && order(app, "    Protected.onChange = { [weak self] in", "      MoneyBar.shared.protectedChanged()\n"))
  ok("the watchdog's word reaches the keys, and a Return knows when it was pressed", bar.contains("static func passed() { mu.lock(); keys.forget(); mu.unlock() }") && bar.contains("shared.act(a, key: a == .copy ? e.copy() : nil, at: now)"))
  ok("the sheet goes: its keys go", bar.contains("private func gone() {\n    Self.mu.lock(); Self.keys.show(nil"))
  ok("a password field is no field", bar.contains("kAXSubroleAttribute) as? String != kAXSecureTextFieldSubrole")) }

ok("his own currencies from Settings", MoneyKeys.clean(["GEL", "USD", "USD", "euro", "EUR", "GBP", "CHF"]) == ["GEL", "USD", "EUR", "GBP"] && MoneyKeys.clean([]) == nil && MoneyKeys.clean("USD") == nil && reader.read("50 usd", mine: ["GEL", "EUR"], last: [:], turn: false)?.rows.map(\.code) == ["GEL", "EUR"])

// 4. Where it stands.
let screen = CGRect(x: 0, y: 0, width: 1710, height: 1069)
do { let bar = CGRect(x: 495, y: 760, width: 720, height: 60)
  for n in 1...4 { let f = MoneyPlace.fit(bar: bar, screen: screen, rows: n)!; ok("\(n) rows never over the bar", f.frame.minY >= bar.maxY && f.frame.maxY <= screen.maxY && f.rows <= n) }
  ok("less room, fewer rows", MoneyPlace.fit(bar: bar.offsetBy(dx: 0, dy: 40), screen: screen, rows: 4)!.rows < 4); ok("no room, nothing", MoneyPlace.fit(bar: bar.offsetBy(dx: 0, dy: 180), screen: screen, rows: 3) == nil)
  let edge = MoneyPlace.fit(bar: CGRect(x: 1300, y: 600, width: 500, height: 60), screen: screen, rows: 3)!; ok("stays on the screen", edge.frame.maxX <= screen.maxX); ok("no bar, nothing", MoneyPlace.fit(bar: .zero, screen: screen, rows: 3) == nil) }

// 5. The table of rates.
func bank(_ usd: Double = 2.5843, gbp: Double = 3.2978, date: String = "2026-12-25") -> Data { var l: [[String: Any]] = given.sources[0].codes.filter { $0 != "GEL" }.map { ["code": $0, "quantity": 1, "rate": given.gel[$0]!] }; for i in l.indices { if l[i]["code"] as! String == "USD" { l[i]["rate"] = usd }; if l[i]["code"] as! String == "GBP" { l[i]["rate"] = gbp } }; return try! JSONSerialization.data(withJSONObject: [["date": date + "T00:00:00.000Z", "currencies": l]]) }
func wide(_ change: [String: Double] = [:]) -> Data { try! JSONSerialization.data(withJSONObject: given.gel.map { ["date": "2026-12-24", "base": "USD", "quote": $0.key, "rate": (change[$0.key] ?? 1) * given.gel["USD"]! / $0.value] as [String: Any] }) }
func check(_ change: [String: Double] = [:]) -> Data { try! JSONSerialization.data(withJSONObject: ["date": "2026-12-24", "usd": Dictionary(uniqueKeysWithValues: given.gel.map { ($0.key.lowercased(), (change[$0.key] ?? 1) * given.gel["USD"]! / $0.value) })]) }
let codes = Set(given.gel.keys)
func join(_ b: Data?, _ w: Data?, _ c: Data?, _ old: MoneyTable? = given) -> (table: MoneyTable?, kept: [String]) { MoneyRates.join(bank: b.flatMap(MoneyRates.bank), wide: w.flatMap(MoneyRates.wide), check: c.flatMap(MoneyRates.check), old: old, codes: codes, today: "2026-12-24") }
do { let r = join(bank(), wide(), check()); ok("a good table", r.table?.gel.count == codes.count && r.kept.isEmpty && r.table?.sources[0].date == "2026-12-25"); ok("the lari is the bank's own number", r.table?.gel["USD"] == 2.5843)
  ok("the pound jumps and nobody agrees: the old one stays", { let x = join(bank(gbp: 32.978), wide(), check()); return x.table?.gel["GBP"] == given.gel["GBP"] && x.kept == ["GBP"] && x.table!.sources.last!.date == "2026-12-24" }())
  ok("a real jump, all agree: taken", { let x = join(bank(gbp: 2.6), wide(["GBP": 3.2978 / 2.6]), check(["GBP": 3.2978 / 2.6])); return x.table?.gel["GBP"] == 2.6 }())
  ok("the dollar is wrong: no new table", join(bank(25.843), wide(), check()).table == nil); ok("no bank: no new table", join(nil, wide(), check()).table == nil); ok("rubbish", join(Data("<html>".utf8), Data(), Data("[]".utf8)).table == nil); ok("a date far ahead", join(bank(date: "2027-03-01"), wide(), check()).table == nil)
  ok("only the bank: near the last one is enough", { let x = join(bank(2.6), nil, nil); return x.table?.gel["USD"] == 2.6 && x.table?.gel["THB"] == given.gel["THB"] && !x.kept.isEmpty }()); ok("only the bank, and far off", join(bank(3.2), nil, nil).table == nil)
  ok("the wide source alone is wrong", { let x = join(bank(), wide(["THB": 5]), check()); return x.table?.gel["THB"] == given.gel["THB"] && x.kept == ["THB"] }())
  let x = join(bank(gbp: 32.978), wide(), check()).table!; ok("the reader takes a table with kept rates", reader.rates(x)); ok("and says the older day", read("20 gbp gel")!.rows[0].line.contains("24 Dec")); _ = reader.rates(given) }
ok("four times a day", MoneyRates.due(at: 100_000, tried: nil, got: nil) && !MoneyRates.due(at: 100_000, tried: 99_000, got: nil) && MoneyRates.due(at: 100_000, tried: 97_000, got: nil) && !MoneyRates.due(at: 100_000, tried: 90_000, got: 90_000) && MoneyRates.due(at: 100_000, tried: 70_000, got: 70_000)); ok("a clock set back", MoneyRates.due(at: 100, tried: 9_000, got: 9_000))
do { let dir = URL(fileURLWithPath: a[4]), file = dir.appendingPathComponent("rates.json"), q = DispatchQueue(label: "t"); var asked: [String] = [], good = true
  let get = { (u: String, done: @escaping (Data?) -> Void) in asked.append(u); done(!good ? nil : u.contains("nbg") ? bank() : u.contains("frank") ? wide() : check()) }
  let f = MoneyFetch(file: file, given: given, queue: q, get: get); func go(_ at: Double) -> Bool? { let s = DispatchSemaphore(value: 0); var r: Bool?; q.sync { f.refresh(now: at, today: "2026-12-24") { r = $0; s.signal() } }; return s.wait(timeout: .now() + 0.5) == .success ? r : nil }
  ok("the first table", go(1000) == true && f.table.sources[0].date == "2026-12-25"); ok("the same three questions every time, nothing of his in them", asked == [MoneyFetch.bank, MoneyFetch.wide, MoneyFetch.check]); ok("not again at once", go(2000) == nil && asked.count == 3)
  good = false; ok("later, without internet: the last one stays", go(1000 + 7 * 3600) == false && f.table.sources[0].date == "2026-12-25"); let again = MoneyFetch(file: file, given: given, queue: q, get: get); ok("still there after a restart", again.table.sources[0].date == "2026-12-25")
  try! Data("{}".utf8).write(to: file); ok("a broken file: the table the app came with", MoneyFetch(file: file, given: given, queue: q, get: get).table == given) }

// 6. The drawing, into pictures, in no window.
if a.count > 5, !a[5].isEmpty {
  try? FileManager.default.createDirectory(atPath: a[5], withIntermediateDirectories: true)
  for (name, text, pick) in [("lari", "50 lari", 0), ("lens", "50 lari", 1), ("dollars", "50 dollars", 0), ("four", "300 turkish lira", 0), ("long", "1000000 gel irr", 0)] {
    let s = read(text)!, h = MoneyPlace.height(rows: s.rows.count), v = MoneySheetView(frame: CGRect(x: 0, y: 0, width: MoneyPlace.width, height: h)); v.calm = true; v.show(s, rows: s.rows.count, pick: pick); ok("up", v.isUp)
    let c = CGContext(data: nil, width: Int(MoneyPlace.width) * 2, height: Int(h) * 2, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!; c.scaleBy(x: 2, y: 2); v.layer!.render(in: c)
    // The drawn picture itself: the space between two rows and between a number and its name is empty.
    let px = c.data!.assumingMemoryBound(to: UInt8.self), wide = c.bytesPerRow, rowsUp = c.height
    func bright(_ x: ClosedRange<Double>, _ y: Double) -> Bool { for i in Int(x.lowerBound * 2)...Int(x.upperBound * 2) { let o = (rowsUp - 1 - Int(y * 2)) * wide + i * 4; if px[o + 1] > 90 { return true } }; return false }
    var at = MoneyPlace.edge + MoneyPlace.foot; for i in 0..<s.rows.count { let h = i == pick ? MoneyPlace.big : MoneyPlace.small; ok("\(name) \(i): something is drawn", (0...8).contains { bright(28...500, at + h / 2 + Double($0) - 4) }); at += h; if i + 1 < s.rows.count { ok("\(name) \(i): rows apart", !bright(20...668, at)) } }
    let rep = NSBitmapImageRep(cgImage: c.makeImage()!); try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: a[5] + "/\(name).png")) }
}
do { let v = MoneySheetView(frame: CGRect(x: 0, y: 0, width: MoneyPlace.width, height: 300)), s = read("50 lari")!; var gone = 0
  v.show(s, rows: 3, pick: 0); v.hide { gone += 1 }; v.show(read("60 lari")!, rows: 3, pick: 0); RunLoop.main.run(until: Date() + 0.4); ok("called back while it sinks: it stays", v.isUp && gone == 0); v.hide { gone += 1 }; RunLoop.main.run(until: Date() + 0.4); ok("then it goes, once", !v.isUp && gone == 1) }
print("money: \(passed) checks passed, \(failed) failed"); exit(failed == 0 ? 0 : 1)
