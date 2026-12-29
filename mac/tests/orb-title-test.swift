// Run: bash tests/orb-title-test.sh
// Master 1.90: a Dynamic Orb pill said only "Claude chat" (the developer, 15 Dec 2026). Fixtures for the cause and the fix: the real hook
// script run in a temp home with made up events, and OrbBook fed those drops and hand made ones. Fictional chats only; the
// real ~/.claude and ~/Library/PS are never read or written, no window opens, nothing is sent.
// Compiled with -D FIXED after the fix; without it, only the cases the old code can express run (to show the cause).
import Foundation

setvbuf(stdout, nil, _IONBF, 0)
var passed = 0, failed = 0
func ok(_ name: String, _ cond: Bool, _ more: String = "") {
  if cond { passed += 1; print("ok - \(name)") } else { failed += 1; print("FAIL - \(name) \(more)") }
}
let fm = FileManager.default
let T0 = Date(timeIntervalSince1970: 1_800_000_000)   // 2027-01-15 08:00 UTC
func at(_ s: Double) -> Date { T0.addingTimeInterval(s) }
typealias Drop = OrbitFeedCore.Drop
/// A folder that gives no safe name (Claude's own app support space), so the old code fell to the bare label.
let scrubbed = "/Users/someone/Library/Application Support/Claude/claude-code-sessions/x"

// ---------- the hook script, run for real ----------
/// Runs a program with no Claude Code above it (the same trick as tests/orbit-feed-test.swift: these tests run inside a
/// Claude Code chat, and the script ignores a chat another chat started).
@discardableResult func detached(_ argv: [String], stdinFile: URL, env: [String: String]) -> Int32 {
  let done = fm.temporaryDirectory.appendingPathComponent("orbtitle-done-\(UUID().uuidString)")
  var e = env; e["ORBIT_TEST_DONE"] = done.path
  let q = OrbitFeedCore.shQuote
  let perl = "/usr/bin/perl -e " + q("my $r = system(@ARGV); open(my $f, q{>}, $ENV{ORBIT_TEST_DONE}); print $f ($r >> 8); close $f;") + " " + argv.map(q).joined(separator: " ")
  let p = Process(); p.executableURL = URL(fileURLWithPath: "/bin/sh"); p.arguments = ["-c", perl + " < " + q(stdinFile.path) + " > /dev/null 2>&1 &"]; p.environment = e
  p.standardInput = FileHandle.nullDevice; p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
  try! p.run(); p.waitUntilExit()
  let end = Date().addingTimeInterval(15)
  while !fm.fileExists(atPath: done.path) && Date() < end { usleep(3_000) }
  usleep(5_000)
  let code = Int32((try? String(contentsOf: done, encoding: .utf8)) ?? "") ?? -1
  try? fm.removeItem(at: done)
  return code
}
let home = fm.temporaryDirectory.appendingPathComponent("orbtitle-\(UUID().uuidString)")
try! fm.createDirectory(at: home, withIntermediateDirectories: true)
defer { try? fm.removeItem(at: home) }
let paths = OrbitPaths(home: home.resolvingSymlinksInPath())
try! OrbitInstaller(p: paths).ensureScript()
let env = ["HOME": paths.home.path, "PATH": "/usr/bin:/bin", "TERM_PROGRAM": "Apple_Terminal", "__CFBundleIdentifier": "com.apple.Terminal", "CLAUDE_CODE_ENTRYPOINT": "cli"]
func hook(_ id: String, _ event: String, _ more: [String: Any] = [:]) {
  var o: [String: Any] = ["session_id": id, "cwd": scrubbed, "hook_event_name": event]
  for (k, v) in more { o[k] = v }
  let f = fm.temporaryDirectory.appendingPathComponent("orbtitle-fixture-\(UUID().uuidString).json")
  try! JSONSerialization.data(withJSONObject: o).write(to: f)
  defer { try? fm.removeItem(at: f) }
  detached(["/bin/sh", paths.hook.path, "claude"], stdinFile: f, env: env)
  usleep(1_100_000)   // the script names each drop by the second: one event a second keeps them apart and in order
}
func drops() -> [Drop] {
  let names = ((try? fm.contentsOfDirectory(atPath: paths.inbox.path)) ?? []).filter { $0.hasSuffix(".drop") }.sorted()
  return names.compactMap { (try? String(contentsOf: paths.inbox.appendingPathComponent($0), encoding: .utf8)).flatMap(OrbitFeedCore.parseDrop) }
}
let sid = "11111111-aaaa-4bbb-8ccc-0000000000a1"
hook(sid, "SessionStart", ["source": "startup", "session_title": "Fix the login page"])
hook(sid, "UserPromptSubmit", ["prompt": "SECRET-PROMPT"])
hook(sid, "Stop", ["last_assistant_message": "SECRET-ANSWER"])
let ds = drops()
ok("cause, script: a titled session's later UserPromptSubmit and Stop with no session_title carry an EMPTY title",
   ds.count == 3 && ds[0].title == "Fix the login page" && ds[1].event == "UserPromptSubmit" && ds[1].title.isEmpty && ds[2].event == "Stop" && ds[2].title.isEmpty,
   ds.map { "\($0.event)=\($0.title)" }.joined(separator: ","))
ok("cause, script: the folder is scrubbed, so there is no folder label to fall back on", ds.allSatisfy { OrbitFeedCore.folder($0.cwd) == nil })
var fromScript = OrbBook()
for d in ds { fromScript.apply(d, now: d.at) }
let shown = fromScript.chats(now: ds.last!.at).first?.title ?? ""
ok("the same matched record keeps its real name after the empty UserPromptSubmit and Stop (before the fix: the bare Claude chat)",
   shown == "Fix the login page", shown)
let everything = (try? fm.subpathsOfDirectory(atPath: paths.home.path).compactMap { try? String(contentsOf: paths.home.appendingPathComponent($0), encoding: .utf8) }.joined()) ?? ""
ok("privacy: no prompt or answer words were kept", !everything.contains("SECRET-PROMPT") && !everything.contains("SECRET-ANSWER"))

// ---------- OrbBook with hand made drops ----------
func drop(_ id: String, _ event: String, _ t: Double, title: String = "", cwd: String = scrubbed, _ f: (inout Drop) -> Void = { _ in }) -> Drop {
  var d = Drop()
  d.tool = "claude"; d.id = id; d.event = event; d.at = at(t); d.cwd = cwd; d.host = "com.apple.Terminal"; d.tty = "ttys004"; d.pid = 4242; d.title = title
  switch event {
  case "SessionStart": d.sig = "start"; d.source = "startup"
  case "UserPromptSubmit": d.sig = "working"
  case "Stop": d.sig = "done"
  case "SessionEnd": d.sig = "closed"; d.reason = "prompt_input_exit"
  default: d.sig = "working"
  }
  f(&d)
  return d
}
func agent(_ oid: String, _ state: String, _ title: String, _ t: Double, pane: String) -> OrbitFeedCore.OrcaAgent {
  let a: [String: Any] = ["orcaSessionId": oid, "kind": "terminal", "agent": "claude", "state": state, "worktreeId": "w::/Users/someone", "workspace": "main",
                          "repo": "shop", "hostId": "local", "paneKey": pane, "title": title, "updatedAt": (T0.timeIntervalSince1970 + t) * 1000]
  let d = try! JSONSerialization.data(withJSONObject: ["id": "x", "ok": true, "result": ["agents": [a], "truncated": false, "hostScope": ["hostIds": ["local"]]], "_meta": ["runtimeId": "r"]])
  return OrbitFeedCore.parseOrcaList(d)!.agents[0]
}
func title(_ b: OrbBook, _ id: String, _ t: Double) -> String { b.rec(id).map { b.chat($0).title } ?? "" }

// 1. labelled, then empty Stop and refresh events
do {
  var b = OrbBook()
  b.apply(drop("s1", "UserPromptSubmit", 0, title: "Release notes draft"), now: at(0))
  for (e, t) in [("Stop", 2.0), ("SessionStart", 4.0), ("UserPromptSubmit", 6.0), ("Stop", 8.0)] { b.apply(drop("s1", e, t), now: at(t)) }
  ok("a labelled session keeps its name across empty Stop, SessionStart and UserPromptSubmit", title(b, "claude:s1", 8) == "Release notes draft", title(b, "claude:s1", 8))
}
// 3. a deliberate rename replaces it; 4. a late older event never undoes the rename
do {
  var b = OrbBook()
  b.apply(drop("s1", "UserPromptSubmit", 0, title: "First name"), now: at(0))
  b.apply(drop("s1", "Stop", 5, title: "Renamed by hand"), now: at(5))
  ok("a deliberate rename shows", title(b, "claude:s1", 5) == "Renamed by hand")
  b.apply(drop("s1", "UserPromptSubmit", 2, title: "First name"), now: at(6))
  ok("a late, older event with the old name never undoes the rename", title(b, "claude:s1", 6) == "Renamed by hand", title(b, "claude:s1", 6))
  b.apply(drop("s1", "Stop", 9), now: at(9))
  ok("and an empty event after it keeps it", title(b, "claude:s1", 9) == "Renamed by hand")
}
// 5. /clear and resume: a new session never takes the old one's name; the old one keeps its own in History
do {
  var b = OrbBook()
  b.apply(drop("old", "UserPromptSubmit", 0, title: "Old topic") { $0.pid = 5150 }, now: at(0))
  b.apply(drop("old", "SessionEnd", 2) { $0.reason = "clear"; $0.pid = 5150 }, now: at(2))
  b.apply(drop("new", "SessionStart", 2) { $0.source = "clear"; $0.pid = 5150 }, now: at(2))
  b.apply(drop("new", "UserPromptSubmit", 3) { $0.pid = 5150 }, now: at(3))
  ok("after /clear the new session does not carry the old name", title(b, "claude:new", 3) != "Old topic" && b.history().first?.title == "Old topic", title(b, "claude:new", 3))
  // inside one Orca pane: the old session ends, the cleared one starts fresh
  var o = OrbBook()
  o.apply(drop("a", "UserPromptSubmit", 0, title: "Topic A") { $0.orca = "oc1"; $0.pane = "tab1:pane1" }, now: at(0))
  o.apply(drop("b", "SessionStart", 4) { $0.orca = "oc1"; $0.pane = "tab1:pane1"; $0.source = "clear" }, now: at(4))
  o.apply(drop("b", "UserPromptSubmit", 5) { $0.orca = "oc1"; $0.pane = "tab1:pane1" }, now: at(5))
  ok("/clear in the same Orca pane: the new session never shows the old name", title(o, "claude:b", 5) != "Topic A" && o.history().first?.title == "Topic A", title(o, "claude:b", 5))
  var r = OrbBook()
  r.apply(drop("s9", "UserPromptSubmit", 0, title: "Long running task"), now: at(0))
  r.apply(drop("s9", "SessionStart", 3) { $0.source = "resume" }, now: at(3))
  ok("resuming the same session keeps its name", title(r, "claude:s9", 3) == "Long running task")
}
// 6. two sessions sharing a pane or a folder never share a name
do {
  var b = OrbBook()
  b.apply(drop("x1", "UserPromptSubmit", 0, title: "Session one", cwd: "/Users/someone/Projects/shop") { $0.pane = "tab2:pane1"; $0.pid = 7001 }, now: at(0))
  b.apply(drop("x2", "UserPromptSubmit", 1, cwd: "/Users/someone/Projects/shop") { $0.pane = "tab2:pane1"; $0.pid = 7002 }, now: at(1))
  ok("two sessions in one pane and folder: the untitled one never takes the other's name", title(b, "claude:x1", 1) == "Session one" && title(b, "claude:x2", 1) == "shop chat",
     "\(title(b, "claude:x1", 1)) / \(title(b, "claude:x2", 1))")
}
// the actual Orca title still comes first
do {
  var b = OrbBook()
  b.applyOrca([agent("o1", "working", "Landing page redesign", 0, pane: "tab3:pane1")], now: at(0))
  b.apply(drop("c1", "Stop", 1, title: "My own name") { $0.orca = "o1"; $0.pane = "tab3:pane1" }, now: at(1))
  ok("a real Orca title still takes precedence", title(b, "claude:c1", 1) == "Landing page redesign", title(b, "claude:c1", 1))
}

// 2. an empty or generic Orca title with a valid Claude name
do {
  for generic in ["", "Claude Code", "✳ Claude Code", "claude", "Terminal", "Terminal 2", "zsh", "Claude chat"] {
    var b = OrbBook()
    b.applyOrca([agent("o2", "working", generic, 0, pane: "tab4:pane1")], now: at(0))
    b.apply(drop("c2", "UserPromptSubmit", 1, title: "Billing export") { $0.orca = "o2"; $0.pane = "tab4:pane1" }, now: at(1))
    b.apply(drop("c2", "Stop", 2) { $0.orca = "o2"; $0.pane = "tab4:pane1" }, now: at(2))
    ok("Orca title \"\(generic)\": the Claude name shows", title(b, "claude:c2", 2) == "Billing export", title(b, "claude:c2", 2))
  }
  var f = OrbBook()
  f.applyOrca([agent("o3", "working", "Claude Code", 0, pane: "tab5:pane1")], now: at(0))
  f.apply(drop("c3", "UserPromptSubmit", 1, cwd: "/Users/someone/Projects/shop") { $0.orca = "o3"; $0.pane = "tab5:pane1" }, now: at(1))
  ok("a generic Orca title with no Claude name falls to the project label", title(f, "claude:c3", 1) == "shop chat", title(f, "claude:c3", 1))
  // History: a later generic Orca title never overwrites a saved row's real name
  var h = OrbBook()
  h.applyOrca([agent("o4", "working", "Quarterly report", 0, pane: "tab6:pane1")], now: at(0))
  h.apply(drop("c4", "UserPromptSubmit", 1) { $0.orca = "o4"; $0.pane = "tab6:pane1" }, now: at(1))
  h.close("claude:c4", now: at(3))   // put away by hand while it still runs: its row is in History, Orca still reports it
  let before = h.row("claude:c4")?.title
  h.applyOrca([agent("o4", "done", "Claude Code", 4, pane: "tab6:pane1")], now: at(4))
  ok("a generic Orca title never overwrites a History row's real name", before == "Quarterly report" && h.row("claude:c4")?.title == "Quarterly report", "\(before ?? "nil") -> \(h.row("claude:c4")?.title ?? "nil")")
}
#if FIXED
// 7. nothing trustworthy: the start time
do {
  let gmt = TimeZone(identifier: "GMT")!, gb = Locale(identifier: "en_GB")
  ok("fallback: the tool's name and when it started", OrbitFeedCore.title(custom: "", orca: "", cwd: "", agent: "claude", started: at(0), tz: gmt, locale: gb) == "Claude chat, started 08:00",
     OrbitFeedCore.title(custom: "", orca: "", cwd: "", agent: "claude", started: at(0), tz: gmt, locale: gb))
  ok("fallback for Codex", OrbitFeedCore.title(custom: "", orca: "Codex", cwd: scrubbed, agent: "codex", started: at(3600), tz: gmt, locale: gb) == "Codex chat, started 09:00")
  ok("no start known: the old label, unchanged", OrbitFeedCore.title(custom: "", orca: "", cwd: "", agent: "claude") == "Claude chat")
  ok("a folder still comes before the time", OrbitFeedCore.title(custom: "", orca: "", cwd: "/a/proj", agent: "claude", started: at(0), tz: gmt, locale: gb) == "proj chat")
  var b = OrbBook()
  b.apply(drop("u1", "UserPromptSubmit", 0), now: at(0))
  let t = title(b, "claude:u1", 0)
  ok("an unknown session on the orb gets the start time, never its id", t.hasPrefix("Claude chat, started ") && !t.contains("u1"), t)
  b.apply(drop("u1", "SessionEnd", 2), now: at(2))
  ok("and History keeps the same label", b.history().first?.title == t)
}
// what counts as generic
do {
  for g in ["Claude", "claude code", "CLAUDE CODE", "✳ Claude Code", "⠂ Claude Code", "Codex", "Orca", "Terminal", "Terminal 3", "zsh", "bash", "New chat", "Untitled", "Claude chat", "Codex chat", "  ", "Claude Code (2)"] {
    ok("generic: \"\(g)\"", OrbitFeedCore.generic(g, agent: "claude"))
  }
  for real in ["Terminal agent", "Orca title", "Fix the login page", "Claude Code docs update", "shop chat", "Bash script cleanup", "Landing page redesign v2"] {
    ok("real: \"\(real)\"", !OrbitFeedCore.generic(real, agent: "claude") && OrbitFeedCore.trusted(real, agent: "claude") == real)
  }
  ok("an id is never trusted", OrbitFeedCore.trusted("0f3a9c2e-1b2c-4d5e-8f90-123456789abc", agent: "claude") == nil)
}
// the fallback words (a draft for approval)
do {
  ok("fallback template pinned", OrbitFeedCore.startedTitle("Claude chat", time: "08:00") == "Claude chat, started 08:00")
  ok("no em or en dash", !OrbitFeedCore.startedTitle("Claude chat", time: "08:00").contains("\u{2014}") && !OrbitFeedCore.startedTitle("Claude chat", time: "08:00").contains("\u{2013}"))
}
#endif

print("orb-title: \(passed) passed, \(failed) failed")
exit(failed == 0 ? 0 : 1)
