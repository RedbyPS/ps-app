import Foundation
// Run: bash tests/web-install-order-test.sh. Master 1.88 (review finding 4): a web copy cut short between its files never leaves the
// new version note over the old pages, and the next launch (main.swift's rule) or the updater copies again. The cut is made the
// way a full disk or a quit would leave it: one file cannot be placed (a folder sits where it goes), every file before it is in.
// A temp folder only; nothing installed, no app launched.
setvbuf(stdout, nil, _IONBF, 0)
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
let fm = FileManager.default
let root = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("master-web-order-\(getpid())", isDirectory: true)
try? fm.removeItem(at: root)
func write(_ dir: URL, _ rel: String, _ s: String) {
  let u = dir.appendingPathComponent(rel); try! fm.createDirectory(at: u.deletingLastPathComponent(), withIntermediateDirectories: true)
  try! s.write(to: u, atomically: true, encoding: .utf8)
}
func read(_ dir: URL, _ rel: String) -> String { (try? String(contentsOf: dir.appendingPathComponent(rel), encoding: .utf8)) ?? "" }
let OLD = #"{"src":"old111","built":"2026-12-01T00:00:00Z"}"#, NEW = #"{"src":"new222","built":"2026-12-09T00:00:00Z"}"#
func bundle() -> URL {
  let b = root.appendingPathComponent("bundled", isDirectory: true)
  try? fm.removeItem(at: b)
  write(b, "index.html", "<html>new</html>"); write(b, "version.json", NEW); write(b, "ps-version.json", #"{"version":"1.88","keyword":"Fix"}"#)
  write(b, "assets/app-new.js", "new js"); write(b, "assets/app-new.css", "new css"); write(b, "sw.js", "new sw")
  return b
}
func installed() -> URL {
  let d = root.appendingPathComponent("installed", isDirectory: true)
  try? fm.removeItem(at: d)
  write(d, "index.html", "<html>old</html>"); write(d, "version.json", OLD); write(d, "ps-version.json", #"{"version":"1.87","keyword":"Hush"}"#)
  write(d, "assets/app-old.js", "old js")
  return d
}
/// main.swift's launch rule and the installer's: the bundled files go in when they were built later than the installed note.
func launchWouldCopy(_ b: URL, _ d: URL) -> Bool { guard let x = MasterVersion.web(at: b) else { return false }; return (MasterVersion.web(at: d)?.built ?? "") < x.built }
/// Whatever the version note says, the pages under it are that build's (the note never runs ahead of index.html).
func consistent(_ d: URL) -> Bool { MasterVersion.web(at: d)?.src == "new222" ? read(d, "index.html") == "<html>new</html>" : true }

let b = bundle()
for cut in ["assets/app-new.css", "assets/app-new.js", "sw.js", "index.html", "ps-version.json", "version.json"] {
  let d = installed()
  // the cut: a folder with something in it where this file goes, so placing it fails like a full disk would
  try? fm.removeItem(at: d.appendingPathComponent(cut))
  write(d, cut + "/x", "in the way")
  let threw = (try? UpdateFiles.installWeb(from: b, to: d)) == nil
  ok("cut at \(cut): the copy stops with an error", threw)
  ok("cut at \(cut): the version note never runs ahead of the pages", consistent(d))
  if cut != "version.json" {
    ok("cut at \(cut): the next launch still sees an older note and copies again", launchWouldCopy(b, d))
    ok("cut at \(cut): the updater does not take the half copy for the new build",
       MasterVersion.web(at: d)?.built != "2026-12-09T00:00:00Z")
  }
  // the next launch, with the disk fine again
  try? fm.removeItem(at: d.appendingPathComponent(cut))
  if launchWouldCopy(b, d) { try? UpdateFiles.installWeb(from: b, to: d) }
  ok("cut at \(cut): after the next launch everything is the new build", read(d, "index.html") == "<html>new</html>" && MasterVersion.web(at: d)?.src == "new222"
     && read(d, "assets/app-new.js") == "new js" && read(d, "assets/app-old.js") == "old js")
}
// the reviewer's exact case: every file in but index.html; version.json must still be the old note
let d = installed()
try? fm.removeItem(at: d.appendingPathComponent("index.html")); write(d, "index.html/x", "in the way")
_ = try? UpdateFiles.installWeb(from: b, to: d)
ok("index.html not placed: version.json is still the old note", read(d, "version.json") == OLD)

// how long the launch copy takes for a web build of the real size (it runs once, before the app starts)
let big = root.appendingPathComponent("big", isDirectory: true)
write(big, "index.html", "<html>big</html>"); write(big, "version.json", NEW)
let blob = String(repeating: "x", count: 64 * 1024)
for i in 0..<160 { write(big, "assets/chunk-\(i).js", blob) }   // about 10 MB in 160 files
let dest = root.appendingPathComponent("bigdest", isDirectory: true)
let t0 = Date(); try! UpdateFiles.installWeb(from: big, to: dest); let ms = Int(Date().timeIntervalSince(t0) * 1000)
print("# launch copy of 160 files, 10 MB: \(ms) ms")
ok("the launch copy of a 10 MB web build stays well under a second", ms < 1000)

// Master 1.88 Gate 2 finding 13: the launch copy runs off the main thread, after Sentry recovery; only the first page load waits.
let lb = bundle(), ld = installed()
ok("launch copy: a newer bundled web goes in", LaunchWeb.copyIfNewer(bundled: lb, to: ld)?.hasPrefix("Master launch: bundled web") == true && read(ld, "index.html") == "<html>new</html>")
ok("launch copy: the same build again copies nothing", LaunchWeb.copyIfNewer(bundled: lb, to: ld) == nil)
write(ld, "version.json", #"{"src":"later","built":"2026-12-20T00:00:00Z"}"#)
ok("launch copy: a later web only update is kept", LaunchWeb.copyIfNewer(bundled: lb, to: ld) == nil && read(ld, "version.json").contains("later"))
let gate = LaunchWeb(queue: DispatchQueue(label: "test.launch-web"))
let slow = DispatchSemaphore(value: 0)
var order: [String] = []
let g0 = Date()
gate.start { slow.wait(); DispatchQueue.main.sync { order.append("copied") } }   // storage that hangs until released
let startMs = Date().timeIntervalSince(g0) * 1000
ok("gate: starting the copy returns at once (the launch and its event loop go on)", startMs < 50 && gate.pending)
gate.whenReady { order.append("first load") }
RunLoop.main.run(until: Date().addingTimeInterval(0.2))
ok("gate: the main thread keeps running while the copy hangs, and the first load waits", order.isEmpty)
slow.signal()
let end = Date().addingTimeInterval(3)
while order.count < 2 && Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) }
ok("gate: the first load comes right after the copy, on the main thread", order == ["copied", "first load"] && !gate.pending)
var now = false
gate.whenReady { now = true }
ok("gate: with nothing pending, a load goes at once", now)
let mainSrc = (try? String(contentsOfFile: (ProcessInfo.processInfo.environment["PS_MAC_DIR"] ?? ".") + "/Sources/main.swift", encoding: .utf8)) ?? ""
let rec = mainSrc.range(of: "if !INSTALL_MODE { Sentry.recoverAtLaunch() }"), cp = mainSrc.range(of: "LaunchWeb.shared.start {")
ok("main.swift: Sentry recovery starts before the web copy", rec != nil && cp != nil && rec!.lowerBound < cp!.lowerBound)
ok("main.swift: no web copy on the main thread at launch", !mainSrc.contains("try UpdateFiles.installWeb(") && !mainSrc.contains("MasterVersion.web(at: bundled)"))
ok("main.swift: the main page and the Tab list's first loads wait for it",
   mainSrc.contains("if LaunchWeb.shared.pending {\n      if !mainWaitsForWeb") && mainSrc.contains("LaunchWeb.shared.whenReady { [weak self] in\n      guard let self else { return }\n      self.overlayIndex")
   && mainSrc.contains("guard !LaunchWeb.shared.pending else { return }   // Master 1.88 Gate 2 finding 13"))
try? fm.removeItem(at: root)
print("\(n - bad)/\(n) passed")
exit(bad == 0 ? 0 : 1)
