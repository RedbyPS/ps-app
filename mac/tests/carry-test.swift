// Run: bash tests/carry-test.sh
import Foundation

/// Stand in for Log.swift (the app's log file is never written by a test).
func masterLog(_ s: String) {}

var pass = 0, fail = 0
func ok(_ name: String, _ cond: Bool) { if cond { pass += 1 } else { fail += 1; print("FAIL \(name)") } }
let args = CommandLine.arguments

// ---------- which builds look at all (coordinator: the developer's private build only) ----------
ok("flavour: the developer's private build (layer red, no profile) looks", CarryCore.allowed(profile: nil, layer: "red"))
ok("flavour: an assembled the developer build looks", CarryCore.allowed(profile: "red", layer: nil))
ok("flavour: the G Squad build never, also with the developer's layer beside it", !CarryCore.allowed(profile: "gsquad", layer: nil) && !CarryCore.allowed(profile: "gsquad", layer: "red"))
ok("flavour: Jan's build never", !CarryCore.allowed(profile: "jan", layer: nil) && !CarryCore.allowed(profile: nil, layer: "jan"))
ok("flavour: the public export and a test copy (neither file) never", !CarryCore.allowed(profile: nil, layer: nil))
// build.sh's line on real profiles, read the way the app reads it
ok("build.sh: the developer's layer profile gives \"red\"", Profile.loadName(URL(fileURLWithPath: args[1])) == "red")
ok("build.sh: Jan's gives \"jan\"", Profile.loadName(URL(fileURLWithPath: args[2])) == "jan")
ok("build.sh: a bad name writes nothing", !FileManager.default.fileExists(atPath: args[3]) && Profile.loadName(URL(fileURLWithPath: args[3])) == nil)
ok("name: only a profile name", Profile.nameFrom(["name": "red"]) == "red" && Profile.nameFrom(["name": "Owner"]) == nil && Profile.nameFrom(["name": 1]) == nil && Profile.nameFrom(nil) == nil)
ok("this test binary has no build files: no look", CarryCore.allowed(profile: Profile.current?.name, layer: Profile.layerName) == false)

// ---------- the name ----------
ok("name: 1.87's own name", CarryCore.matches("PS backup 2026-12-11.psbackup"))
ok("name: renamed, numbered, hidden or other files are not", !CarryCore.matches("PS backup 2026-12-11 2.psbackup") && !CarryCore.matches("PS backup 2026-12-11.psbackup.download")
   && !CarryCore.matches(".PS backup 2026-12-11.psbackup") && !CarryCore.matches("my backup.psbackup") && !CarryCore.matches("PS backup 2026-12-11.json")
   && !CarryCore.matches("ps backup 2026-12-11.psbackup") && !CarryCore.matches("PS backup 26-12-11.psbackup") && !CarryCore.matches("x/PS backup 2026-12-11.psbackup"))

// ---------- which files are tried ----------
let since: Double = 1_797_000_000
let day: Double = 86_400
let files: [CarryCore.Seen] = [
  .init(name: "PS backup 2026-12-10.psbackup", size: 9_000, mtime: since - day),
  .init(name: "PS backup 2026-12-11.psbackup", size: 9_000, mtime: since - 60),
  .init(name: "PS backup 2026-12-12.psbackup", size: 9_000, mtime: since + 60),
  .init(name: "PS backup 2026-09-01.psbackup", size: 9_000, mtime: since - 90 * day),
  .init(name: "PS backup 2026-12-09.psbackup", size: 0, mtime: since - 2 * day),
  .init(name: "PS backup 2026-12-08.psbackup", size: 150_000_001, mtime: since - 3 * day),
  .init(name: "Notes.psbackup", size: 9_000, mtime: since - day),
]
// Review fix 2 (Astra Low 1): no age limit before the first launch of this build (a Mac can run 1.88 for weeks first).
ok("pick: every file saved before the first launch of this build, any age, newest first", CarryCore.candidates(files, since: since) == ["PS backup 2026-12-11.psbackup", "PS backup 2026-12-10.psbackup", "PS backup 2026-09-01.psbackup"])
ok("pick: nothing before the first 1.88 launch is known", CarryCore.candidates(files, since: 0).isEmpty)
ok("pick: a file saved a year before still counts; one saved after the first launch does not",
   CarryCore.candidates([.init(name: "PS backup 2025-12-11.psbackup", size: 1, mtime: since - 365 * day)], since: since).count == 1
   && CarryCore.candidates([.init(name: "PS backup 2026-12-13.psbackup", size: 1, mtime: since + 1)], since: since).isEmpty)
ok("pick: at most maxTried per look", CarryCore.candidates((0..<80).map { .init(name: String(format: "PS backup 2026-%02d-%02d.psbackup", $0 / 28 + 1, $0 % 28 + 1), size: 1, mtime: since - Double($0) * day) }, since: since).count == CarryCore.maxTried)
// Review fix 2 (Astra Low 1): the version a file names as the one that wrote it (1.89 on); 1.87 and 1.88 name none.
ok("made: a version name outside the sealed part", CarryCore.madeBy("{\"format\":\"ps-backup\",\"made\":\"V1.89\",\"ct\":\"x\"}") == "V1.89")
ok("made: none, or anything that is not a version name, is no version", CarryCore.madeBy("{\"format\":\"ps-backup\",\"ct\":\"x\"}") == nil
   && CarryCore.madeBy("{\"made\":\"1.89\"}") == nil && CarryCore.madeBy("{\"made\":7}") == nil && CarryCore.madeBy("not json") == nil)

// ---------- offered once per file ----------
let h1 = String(repeating: "a", count: 64), h2 = String(repeating: "b", count: 64)
ok("hash: sha256 hex only", CarryCore.validHash(h1) && !CarryCore.validHash("A" + String(h1.dropFirst())) && !CarryCore.validHash(String(h1.dropFirst())))
ok("hex", CarryCore.hex([0, 1, 255]) == "0001ff")
ok("remember: each once, newest last", CarryCore.remember([h1, h2], h1) == [h2, h1] && CarryCore.remember([], h1) == [h1])
ok("remember: junk out, at most 50 kept", CarryCore.remember(["junk"], h1) == [h1]
   && CarryCore.remember((0..<60).map { String(format: "%064x", $0) }, h2).count == CarryCore.keepOffered
   && CarryCore.remember((0..<60).map { String(format: "%064x", $0) }, h2).last == h2)
let m = CarryCore.message(hash: h1, text: "{\"v\":1}", sid: "unlock-1").flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }
ok("message: type, hash, the file's text and the unlock that asked", m?["type"] as? String == "carry:file" && m?["hash"] as? String == h1 && m?["text"] as? String == "{\"v\":1}" && m?["sid"] as? String == "unlock-1")
ok("message: none for a bad hash, no text or a bad unlock id", CarryCore.message(hash: "x", text: "a", sid: "u") == nil && CarryCore.message(hash: h1, text: "", sid: "u") == nil
   && CarryCore.message(hash: h1, text: "a", sid: "") == nil && CarryCore.message(hash: h1, text: "a", sid: "a b") == nil && CarryCore.message(hash: h1, text: "a", sid: String(repeating: "u", count: 65)) == nil)
ok("sid: an unlock id only", CarryCore.validSid("3f2a9c1e-7b6d-4e21-9a0f-1c2d3e4f5a6b") && !CarryCore.validSid("") && !CarryCore.validSid("x\"y") && !CarryCore.validSid("a/b"))

// ---------- the work, with a temporary folder, its own defaults and a stand in Trash ----------
let fm = FileManager.default
let work = URL(fileURLWithPath: args[4]), dl = work.appendingPathComponent("Downloads")
try! fm.createDirectory(at: dl, withIntermediateDirectories: true)
let now = Date().timeIntervalSince1970
func put(_ name: String, _ text: String, age: Double) {
  let u = dl.appendingPathComponent(name)
  try! Data(text.utf8).write(to: u)
  try! fm.setAttributes([.modificationDate: Date(timeIntervalSince1970: now - age)], ofItemAtPath: u.path)
}
put("PS backup 2026-12-10.psbackup", "{\"fixture\":\"fresh 1.87 export\"}", age: 3600)
put("PS backup 2026-09-01.psbackup", "{\"fixture\":\"the 1.87 rescue export, kept for months\"}", age: 90 * day)
put("PS backup 2026-12-11.psbackup", "{\"fixture\":\"made by 1.89\",\"made\":\"V1.89\"}", age: 60)   // review fix 2: newest, but names its version
put("Notes.txt", "not a backup", age: 3600)
func pump(_ until: () -> Bool) { for _ in 0..<200 where !until() { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) } }

final class Spy { var downloads = 0, trashed: [URL] = [], sent: [String] = [], logs: [String] = [] }
func carry(_ on: Bool, _ spy: Spy, _ suite: String) -> (Carry, UserDefaults) {
  let d = UserDefaults(suiteName: suite)!
  d.removePersistentDomain(forName: suite)
  return (Carry(enabled: on, defaults: d, downloads: { spy.downloads += 1; return dl },
                trash: { spy.trashed.append($0) }, log: { spy.logs.append($0) }), d)
}

// Off (every build but the developer's private one): nothing is read, listed, kept or moved.
do {
  let spy = Spy(), suite = "ps.carry-test.off.\(UUID().uuidString)"
  let (c, d) = carry(false, spy, suite)
  c.launched(now: now); c.settle()
  ok("off: the first launch is not kept", d.object(forKey: CarryCore.sinceDefault) == nil)
  d.set(now, forKey: CarryCore.sinceDefault)   // even with the key there (only the build stops it), nothing happens
  c.look(sid: "u1") { spy.sent.append($1) }; c.delivered(h1, sid: "u1"); c.done(h1, sid: "u1"); c.settle(); pump { false }
  ok("off: Downloads never asked for", spy.downloads == 0)
  ok("off: nothing sent, nothing trashed, nothing logged", spy.sent.isEmpty && spy.trashed.isEmpty && spy.logs.isEmpty)
  ok("off: nothing offered kept", d.object(forKey: CarryCore.offeredKey) == nil)
  d.removePersistentDomain(forName: suite)
}

// On (the developer's private build): the fresh 1.87 file is offered once, then trashed after a full import.
do {
  let spy = Spy(), suite = "ps.carry-test.on.\(UUID().uuidString)"
  let (c, d) = carry(true, spy, suite)
  c.look(sid: "u1") { spy.sent.append($1) }; c.settle()
  ok("on: before the first launch is known, nothing is offered", spy.sent.isEmpty)
  c.launched(now: now); c.settle()
  ok("on: the first launch is kept once", d.double(forKey: CarryCore.sinceDefault) == now)
  c.launched(now: now + 99); c.settle()
  ok("on: and never moved", d.double(forKey: CarryCore.sinceDefault) == now)
  c.look(sid: "u1") { spy.sent.append($1) }; c.settle(); pump { !spy.sent.isEmpty }
  let msg = spy.sent.first.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }
  let hash = msg?["hash"] as? String ?? ""
  ok("on: the fresh 1.87 file is offered, naming the unlock that asked", spy.sent.count == 1 && msg?["text"] as? String == "{\"fixture\":\"fresh 1.87 export\"}" && CarryCore.validHash(hash) && msg?["sid"] as? String == "u1")
  ok("on: not remembered before the import screen opened with it", d.object(forKey: CarryCore.offeredKey) == nil)
  c.delivered(String(repeating: "c", count: 64), sid: "u1"); c.delivered("junk", sid: "u1"); c.delivered(hash, sid: "bad id"); c.settle()
  ok("on: another hash, junk or a bad unlock id is not remembered", d.object(forKey: CarryCore.offeredKey) == nil)
  c.delivered(hash, sid: "u1"); c.settle()
  ok("on: its hash is remembered once the screen opened in that unlock", d.stringArray(forKey: CarryCore.offeredKey) == [hash])
  c.look(sid: "u2") { spy.sent.append($1) }; c.settle(); pump { spy.sent.count > 1 }
  let older = spy.sent.dropFirst().first.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }
  ok("on: offered once; the next look offers the 1.87 file saved 90 days before (review fix 2: no age limit)", spy.sent.count == 2
     && older?["text"] as? String == "{\"fixture\":\"the 1.87 rescue export, kept for months\"}" && older?["hash"] as? String != hash)
  c.delivered(older?["hash"] as? String ?? "", sid: "u2"); c.settle()
  c.look(sid: "u3") { spy.sent.append($1) }; c.settle(); pump { false }
  ok("on: a newer file that names its version (made by 1.89) is never offered", spy.sent.count == 2
     && !spy.sent.contains { $0.contains("made by 1.89") })
  c.done(String(repeating: "c", count: 64), sid: "u1"); c.settle()
  ok("on: another hash trashes nothing", spy.trashed.isEmpty)
  c.done(hash, sid: "u2"); c.settle()
  ok("on: an import in another unlock trashes nothing", spy.trashed.isEmpty)
  c.done(hash, sid: "u1"); c.settle()
  ok("on: the imported file goes to the Trash", spy.trashed.map(\.lastPathComponent) == ["PS backup 2026-12-10.psbackup"])
  c.done(hash, sid: "u1"); c.settle()
  ok("on: only once", spy.trashed.count == 1)
  d.removePersistentDomain(forName: suite)
}

// On, but the file changed after it was offered: it stays.
do {
  let spy = Spy(), suite = "ps.carry-test.changed.\(UUID().uuidString)"
  let (c, d) = carry(true, spy, suite)
  c.launched(now: now); c.look(sid: "u1") { spy.sent.append($1) }; c.settle(); pump { !spy.sent.isEmpty }
  let hash = (spy.sent.first.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] })?["hash"] as? String ?? ""
  put("PS backup 2026-12-10.psbackup", "{\"fixture\":\"changed\"}", age: 3600)
  c.done(hash, sid: "u1"); c.settle()
  ok("on: a file changed since it was offered is not trashed", !hash.isEmpty && spy.trashed.isEmpty)
  d.removePersistentDomain(forName: suite)
}

// Gate 2 r4 (Astra 8): the message never reached an unlocked Tab list (locked before it went, or the list reloading).
do {
  let spy = Spy(), suite = "ps.carry-test.undelivered.\(UUID().uuidString)"
  let (c, d) = carry(true, spy, suite)
  c.launched(now: now); c.look(sid: "u1") { _, _ in }; c.settle(); pump { false }
  ok("undelivered: not remembered as offered", d.object(forKey: CarryCore.offeredKey) == nil)
  c.look(sid: "u2") { spy.sent.append($1) }; c.settle(); pump { !spy.sent.isEmpty }
  ok("undelivered: offered again on the next look", spy.sent.count == 1)
  d.removePersistentDomain(forName: suite)
}

// Master 1.89 keep189 (Astra r5 7): the unlock that asked travels through the whole offer.
do {
  let spy = Spy(), suite = "ps.carry-test.unlock.\(UUID().uuidString)"
  let (c, d) = carry(true, spy, suite)
  c.launched(now: now)
  c.look(sid: "") { spy.sent.append($1) }; c.look(sid: "not an id") { spy.sent.append($1) }; c.settle(); pump { false }
  ok("unlock: a look with no valid unlock id offers nothing", spy.sent.isEmpty)
  // A's look; the list locks and B (or A again, a new unlock) opens before the screen ever opened.
  var sentA: [(String, String)] = []
  c.look(sid: "unlockA") { sentA.append(($0, $1)) }; c.settle(); pump { !sentA.isEmpty }
  let hash = sentA.first?.0 ?? ""
  ok("unlock: A's offer names A", (sentA.first.flatMap { try? JSONSerialization.jsonObject(with: Data($0.1.utf8)) as? [String: Any] })?["sid"] as? String == "unlockA")
  c.delivered(hash, sid: "unlockB"); c.settle()
  ok("unlock: a delayed answer in B never counts A's offer as delivered there", d.object(forKey: CarryCore.offeredKey) == nil)
  // An offer taken by A's list but locked before its screen opened: never remembered, so it comes again.
  var sentB: [String] = []
  c.look(sid: "unlockB") { sentB.append($1) }; c.settle(); pump { !sentB.isEmpty }
  ok("unlock: an offer taken but never opened comes again at the next unlock", sentB.count == 1
     && (sentB.first.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] })?["sid"] as? String == "unlockB")
  c.delivered(hash, sid: "unlockA"); c.settle()
  ok("unlock: A's late word after B's look counts nothing (the offer is B's now)", d.object(forKey: CarryCore.offeredKey) == nil)
  c.done(hash, sid: "unlockA"); c.settle()
  ok("unlock: nor does an import finished in A trash it", spy.trashed.isEmpty)
  c.delivered(hash, sid: "unlockB"); c.settle()
  ok("unlock: B's screen opened: remembered", d.stringArray(forKey: CarryCore.offeredKey) == [hash])
  d.removePersistentDomain(forName: suite)
}

print("carry: \(pass) passed, \(fail) failed")
exit(fail == 0 ? 0 : 1)
