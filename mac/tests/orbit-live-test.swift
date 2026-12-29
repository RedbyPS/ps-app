// A live run of the Dynamic Orb's feed (Sources/OrbitFeed.swift) with no Master, no window and no real file: the real feed
// object in a temp home, the real hook script run with made up events, a made up Orca answer, and every outside effect
// (a program started, an Apple event, an app brought forward) recorded instead of done. It shows that the feed is event
// driven (how long from the script's file to the orb's snapshot, and that nothing runs while nothing changes), that a
// chat's process ending closes it, that a click builds exactly the scripts it should, and that Off takes everything
// out again. The real ~/.claude, ~/.codex and ~/Library/PS are never touched. Run: bash tests/orbit-live-test.sh
import Cocoa

setvbuf(stdout, nil, _IONBF, 0)
var passed = 0
/// The stand in processes of the test's chats (see `detached`): every one is killed when the test ends, pass or fail.
var lingering: [Int32] = []
func cleanup() { lingering.forEach { kill($0, SIGKILL) }; lingering = [] }
var diagnose: () -> String = { "" }
func ok(_ name: String, _ cond: Bool, _ more: String = "") {
  if cond { passed += 1; print("ok - \(name)") } else { print("FAIL - \(name) \(more)\n\(diagnose())"); cleanup(); exit(1) }
}
let fm = FileManager.default
/// Lets the main queue run until `cond` holds (the feed hands everything over on main). False when it never did.
@discardableResult func wait(_ seconds: Double = 5, _ cond: () -> Bool) -> Bool {
  let end = Date().addingTimeInterval(seconds)
  while !cond() { if Date() > end { return false }; RunLoop.main.run(until: Date().addingTimeInterval(0.004)) }
  return true
}
func settle(_ seconds: Double) { let end = Date().addingTimeInterval(seconds); while Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) } }
func put(_ url: URL, _ text: String) { try! fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true); try! text.write(to: url, atomically: true, encoding: .utf8) }
func get(_ url: URL) -> String? { try? String(contentsOf: url, encoding: .utf8) }
func json(_ o: Any) -> String { String(decoding: try! JSONSerialization.data(withJSONObject: o, options: [.withoutEscapingSlashes]), as: UTF8.self) }

let home = fm.temporaryDirectory.appendingPathComponent("orbit-live-\(UUID().uuidString)").resolvingSymlinksInPath()
let p = OrbitPaths(home: home)
// Claude Code's settings with Orca's hooks and the person's own; a Codex config with its own notify
let ownSettings = json(["model": "opus", "hooks": ["Stop": [["hooks": [["type": "command", "command": "/opt/homebrew/bin/node /Users/someone/.claude/hooks/on-stop.mjs", "timeout": 10]]],
                                                          ["hooks": [["type": "command", "command": "/bin/sh \"$HOME/.orca/agent-hooks/claude-hook.sh\"", "timeout": 10]]]],
                                                 "PreToolUse": [["matcher": "*", "hooks": [["type": "command", "command": "/Users/someone/.claude/hooks/check-command.sh"]]]]]])
put(p.claudeSettings, ownSettings)
let ownToml = "model = \"gpt-6\"\nnotify = [\"/Applications/Their Notify.app/Contents/MacOS/notify\", \"turn-ended\"]\n"
put(p.codexConfig, ownToml)
let orcaDir = home.appendingPathComponent("Library/Application Support/orca")
try! fm.createDirectory(at: orcaDir, withIntermediateDirectories: true)
let NAMES = ["Quarterly numbers for Paula", "secret-client-folder", "zebra headline words"]   // must never be in the log

// every outside effect, recorded
final class Rec {
  let lock = NSLock()
  var runs: [[String]] = [], scripts: [String] = [], activated: [String] = [], asked: [(String, Bool)] = []
  var orcaList = "{\"ok\":true,\"result\":{\"agents\":[],\"truncated\":false}}"
  var orcaNavigated = true
  var orcaPlaceHandle: String? = "term_abc"
  var orcaShow = "place"          // place, none (Orca answers with no place) or fail (no answer)
  var orcaTerminals = "all"       // all, other (the reported pane is missing) or fail (no answer)
  var may: OSStatus = noErr
  var scriptAnswer: String? = "ok"
  var running: Set<String> = [OrbitFeedCore.terminalBundle, OrbitFeedCore.orcaBundle]
  var codex = false, claude = true
  /// Gate 2 (Astra 5): something that happens while a click is at work (1Password comes forward, the orb is switched
  /// off, another app comes forward), run on main from inside the recorded effect, once.
  var during: (ask: (() -> Void)?, script: (() -> Void)?, run: (() -> Void)?) = (nil, nil, nil)
  /// Round 2 finding 9: something that happens at the last boundary, as the activation itself is carried out (run on
  /// main, once). A script that activates is a process of its own: its activation takes effect after the hook. Master's
  /// native activation runs inside the main thread block that checked the click, so the hook can only come after it.
  var boundary: (() -> Void)?
  /// Every activation as it takes effect, and whether the click had been cancelled by then (1Password or Signal in
  /// front, or the orb off).
  var landed: [(what: String, cancelled: Bool)] = []
  func sync<T>(_ f: () -> T) -> T { lock.lock(); defer { lock.unlock() }; return f() }
  var listCalls: Int { sync { runs.filter { $0.dropFirst().prefix(2) == ["agent", "list"] }.count } }
}
let rec = Rec()
func makeFeed() -> OrbitFeed {
  let f = OrbitFeed(home: home, test: false)
  f.fx.watchApps = false
  f.fx.defaults = UserDefaults(suiteName: "master-orbit-live-test")!
  f.fx.orcaCLI = { "/fake/orca" }
  f.fx.run = { path, args, _ in
    let then = rec.sync { () -> (() -> Void)? in rec.runs.append([path] + args); if path.hasSuffix("/claude") || args.first == "-lc" || args.prefix(2) == ["agent", "list"] { return nil }; defer { rec.during.run = nil }; return rec.during.run }
    if let then { DispatchQueue.main.sync(execute: then) }
    if path.hasSuffix("/claude") { return (0, Data("2.1.341 (Claude Code)\n".utf8)) }
    if path == "/fake/orca", args.prefix(2) == ["agent", "list"] { return (0, Data(rec.sync { rec.orcaList }.utf8)) }
    if path == "/fake/orca", args.prefix(2) == ["agent", "show"] {
      let id = String(args[2].dropFirst("orca_session_id:".count))
      switch rec.sync({ rec.orcaShow }) {
      case "fail": return nil
      case "none": return (0, Data(json(["ok": true, "result": ["kind": "terminal", "orcaSessionId": id, "places": [Any]()]]).utf8))
      default: break
      }
      var place = ["kind": "terminal", "paneKey": "tab1:pane1", "orcaSessionId": id]
      place["terminalHandle"] = rec.sync { rec.orcaPlaceHandle }
      return (0, Data(json(["ok": true, "result": ["kind": "terminal", "orcaSessionId": id, "places": [place]]]).utf8))
    }
    if path == "/fake/orca", args.prefix(2) == ["terminal", "list"] {
      let mode = rec.sync { rec.orcaTerminals }
      if mode == "fail" { return nil }
      var terminals = [["handle": "term_wrong", "tabId": "tab1", "leafId": "pane2", "connected": true] as [String: Any]]
      if mode == "all" { terminals.insert(["handle": "term_abc", "tabId": "tab1", "leafId": "pane1", "connected": true], at: 0) }
      return (0, Data(json(["ok": true, "result": ["terminals": terminals]]).utf8))
    }
    if path == "/fake/orca", args.prefix(2) == ["terminal", "switch"] {
      return (0, Data(json(["ok": true, "result": ["focus": ["handle": args[3], "navigated": rec.sync { rec.orcaNavigated }]]]).utf8))
    }
    if path == "/fake/orca", args.first == "search" { return (0, Data("{\"ok\":true,\"result\":{\"hits\":[{\"agent\":\"codex\",\"sessionId\":\"019a-orca-hit\",\"title\":\"Found by Orca\",\"cwd\":\"/tmp\",\"updatedAt\":\"2027-01-15T10:00:00.000Z\",\"evidence\":{\"snippet\":\"a zebra headline words line\"}}]}}".utf8)) }
    if path == "/fake/orca" { return (0, Data("{\"ok\":true}".utf8)) }
    if args.first == "-lc" { let on = rec.sync { args.count > 1 && args[1].contains("claude") ? rec.claude : rec.codex }; return (on ? 0 : 1, Data()) }   // "is codex (claude) on the PATH?"
    return nil
  }
  f.fx.osascript = { [unowned f] s, _ in
    let then = rec.sync { () -> (() -> Void)? in rec.scripts.append(s); defer { rec.during.script = nil }; return rec.during.script }
    if let then { DispatchQueue.main.sync(execute: then) }
    if s.contains("activate") {
      let b = rec.sync { () -> (() -> Void)? in defer { rec.boundary = nil }; return rec.boundary }
      if let b { DispatchQueue.main.sync(execute: b) }
      let cancelled = DispatchQueue.main.sync { Protected.front || !f.enabled }
      rec.sync { rec.landed.append((s, cancelled)) }
    }
    return rec.sync { rec.scriptAnswer }
  }
  f.fx.automation = { b, ask in
    let then = rec.sync { () -> (() -> Void)? in rec.asked.append((b, ask)); if !ask { return nil }; defer { rec.during.ask = nil }; return rec.during.ask }
    if let then { DispatchQueue.main.sync(execute: then) }
    return rec.sync { rec.may }
  }
  f.fx.isRunning = { b in rec.sync { rec.running.contains(b) } }
  f.fx.activate = { [unowned f] b in
    let cancelled = Protected.front || !f.enabled
    rec.sync { rec.activated.append(b); rec.landed.append((b, cancelled)) }
    let after = rec.sync { () -> (() -> Void)? in defer { rec.boundary = nil }; return rec.boundary }
    after?()
  }
  return f
}
UserDefaults(suiteName: "master-orbit-live-test")!.removePersistentDomain(forName: "master-orbit-live-test")
var feed = makeFeed()
var changes = 0, notes: [OrbNote] = [], states = 0, changedAt = Date.distantPast, cards: [OrbLaunch.Card] = []
func hookUp(_ f: OrbitFeed) { f.onChange = { _ in changes += 1; changedAt = Date() }; f.onNote = { notes.append($0) }; f.onState = { states += 1 }; f.onLaunchFailed = { cards.append($0) } }
hookUp(feed)

// A focused route through the real feed with fake CLI effects, no private PTY or input simulation.
if CommandLine.arguments.contains("--jump-fixtures") {
  let t = Date().timeIntervalSince1970 * 1000
  rec.sync { rec.orcaList = json(["ok": true, "result": ["agents": [
    ["orcaSessionId": "fixture-chat", "kind": "chat", "agent": "codex", "title": "Named chat", "state": "working", "updatedAt": t],
    ["orcaSessionId": "fixture-terminal", "kind": "terminal", "agent": "claude", "title": "Named terminal", "state": "working", "updatedAt": t],
  ]]]) }
  feed.start()
  ok("the real feed ingests both fixture agents", wait { feed.chats.count == 2 })
  ok("the installed-by-approval plugin is off by default", !fm.fileExists(atPath: OrbitOrcaPlugin.folder(p).path))
  feed.open("orca:fixture-chat")
  ok("a structured chat only brings Orca forward and renders the manual-selection hint",
     wait { notes.count == 1 } && notes[0].kind == .hint && notes[0].text == OrbitFeedCore.Words.orcaSelect
     && rec.sync { rec.activated == [OrbitFeedCore.orcaBundle] && !rec.runs.contains { $0.contains("switch") } })
  notes = []; rec.sync { rec.orcaPlaceHandle = nil; rec.activated = [] }
  feed.open("orca:fixture-terminal")
  ok("a terminal uses the live pane join and waits for confirmed selection before Opening",
     wait { notes.count == 1 } && notes[0].kind == .opening && notes[0].app == "Orca"
     && rec.sync { rec.activated == [OrbitFeedCore.orcaBundle] && rec.runs.contains { $0.contains("term_abc") && $0.contains("switch") } })
  notes = []; rec.sync { rec.orcaNavigated = false; rec.activated = [] }
  feed.open("orca:fixture-terminal")
  ok("zero exit with navigated false gives the Unable to launch card without an Opening note",
     wait { cards.count == 1 } && cards[0].failure == .stillRunning && notes.isEmpty && rec.sync { rec.activated.isEmpty })
  // Final review finding 4: Orca reports the running chat at a pane but its handle cannot be found. No second copy starts.
  let S = "cccccccc-0000-4000-8000-00000000000c"
  let folderS = home.appendingPathComponent("Projects/jump-folder")
  try! fm.createDirectory(at: folderS, withIntermediateDirectories: true)
  put(p.claudeProjects.appendingPathComponent("-jump/\(S).jsonl"), json(["type": "user", "sessionId": S, "message": ["role": "user", "content": "x"]]) + "\n")
  let named: [String: Any] = ["v": 1, "tool": "claude", "event": "Stop", "sig": "done", "id": S, "sub": 0, "ask": 0, "ntype": "", "reason": "", "source": "", "title": "",
                              "cwd": folderS.path, "tty": "", "pid": 0, "host": OrbitFeedCore.orcaBundle, "term": "", "entry": "cli",
                              "orca": "fixture-terminal", "pane": "tab1:pane1", "handle": "", "at": Date().timeIntervalSince1970]
  let tmp = p.inbox.appendingPathComponent(".jump.tmp")
  try! Data((json(named) + "\n").utf8).write(to: tmp)
  try! fm.moveItem(at: tmp, to: p.inbox.appendingPathComponent("\(Int(Date().timeIntervalSince1970)).jump.drop"))
  ok("a hook names the Orca terminal for a resumable chat with no live process", wait { feed.chats.contains { $0.id == "claude:\(S)" } })
  let resume = OrbitFeedCore.launchScript(command: OrbLaunch.command(agent: "claude", sessionId: S, cwd: folderS.path)!)
  for (show, terminals, what) in [("place", "fail", "the terminal list does not answer"), ("place", "other", "the terminal list omits the pane"),
                                  ("fail", "all", "agent show does not answer while Orca lists the chat")] {
    notes = []; cards = []
    rec.sync { rec.orcaNavigated = true; rec.orcaShow = show; rec.orcaTerminals = terminals; rec.activated = []; rec.scripts = []; rec.runs = [] }
    feed.open("claude:\(S)")
    ok("\(what): the Unable to launch card, no second copy started",
       wait { cards.count == 1 } && cards[0].failure == .stillRunning && notes.isEmpty
       && rec.sync { rec.activated.isEmpty && !rec.scripts.contains(resume) && !rec.runs.contains { $0.contains("switch") } })
  }
  notes = []; cards = []
  rec.sync { rec.orcaShow = "none"; rec.orcaTerminals = "all"; rec.activated = []; rec.scripts = [] }
  feed.open("claude:\(S)")
  ok("Orca confirms the session has no place: it resumes in the CLI app",
     wait { notes.count == 1 } && notes[0].kind == .opening && notes[0].fallback && cards.isEmpty && rec.sync { rec.scripts.contains(resume) })
  feed.stop()
  try? fm.removeItem(at: home)
  print("\(passed) isolated Orca jump checks passed")
  exit(0)
}

// what a failing check prints: counts and states only
diagnose = {
  let inbox = ((try? fm.contentsOfDirectory(atPath: p.inbox.path)) ?? []).count
  let sess = ((try? fm.contentsOfDirectory(atPath: p.sessions.path)) ?? []).map { n in "\(n.prefix(12)): \((get(p.sessions.appendingPathComponent(n)) ?? "").split(separator: "\n").first ?? "")" }
  return "# inbox files \(inbox); per chat files \(sess); chats \(feed.chats.map { "\($0.id.prefix(14)) \($0.state.rawValue)" }); history \(feed.history.count); log \(logLock.withLock { LOG })"
}
// ---------- on: the hooks go into the temp home's settings ----------
feed.start()
ok("on by default", feed.enabled)
let inst = OrbitInstaller(p: p)
ok("the script, the Claude Code hooks and the chained Codex notify are in place shortly after start", wait { inst.claudeOn() && inst.codexOn() && fm.isExecutableFile(atPath: p.hook.path) })
ok("backups of both files as they were sit beside them", get(URL(fileURLWithPath: p.claudeSettings.path + ".ps-backup")) == ownSettings && get(URL(fileURLWithPath: p.codexConfig.path + ".ps-backup")) == ownToml)
ok("Claude Code's version was asked once, off the main thread, and Interrupt is registered for 2.1.341", rec.sync { rec.runs.filter { $0.last == "--version" }.count } == 1
   && ((try? JSONSerialization.jsonObject(with: Data(contentsOf: p.claudeSettings))) as? [String: Any]).flatMap { ($0["hooks"] as? [String: Any])?["Interrupt"] } != nil)
ok("The developer's own hooks and Orca's are still in the settings", get(p.claudeSettings)!.contains("on-stop.mjs") && get(p.claudeSettings)!.contains("check-command.sh") && get(p.claudeSettings)!.contains(".orca/agent-hooks/claude-hook.sh"))
ok("their own Codex notify still runs after Master's script", get(p.codexConfig)!.contains("\"codex-notify\", \"/Applications/Their Notify.app/Contents/MacOS/notify\", \"turn-ended\"]"))
// Q11 (1.88 orbfix): the Orca plugin route is prepared and OFF: no folder, and a poke is thrown away unread
ok("Q11: off by default: no plugin folder was written", !fm.fileExists(atPath: OrbitOrcaPlugin.folder(p).path))
settle(2)
let pokeCalls = rec.listCalls
put(p.inbox.appendingPathComponent("123.4.orca.poke"), "")
ok("Q11: off: a poke in the inbox is thrown away unread, and Orca is not asked for it", wait { !fm.fileExists(atPath: p.inbox.appendingPathComponent("123.4.orca.poke").path) } && { settle(0.4); return rec.listCalls == pokeCalls }())

// ---------- the script's file to the orb's snapshot: event driven ----------
let env = ["HOME": home.path, "PATH": "/usr/bin:/bin", "TERM_PROGRAM": "Apple_Terminal", "__CFBundleIdentifier": "com.apple.Terminal", "CLAUDE_CODE_ENTRYPOINT": "cli"]
/// Runs a program with no Claude Code above it in the process tree. These tests are themselves run from inside a Claude
/// Code chat, and the script ignores a chat that another chat started; so a shell starts a small parent (perl, which
/// stays the program's parent) and leaves at once, and that parent then belongs to launchd. Waits for it to finish and
/// returns the program's exit code.
/// `linger`: the small parent stays alive afterwards (it stands in for the chat's own Claude Code process, which the
/// feed watches: when it ends the chat closes). Every lingering one is killed when the test ends.
@discardableResult func detached(_ argv: [String], stdinFile: URL? = nil, env: [String: String], spin: Bool = false, linger: Bool = false) -> Int32 {
  let done = fm.temporaryDirectory.appendingPathComponent("orbit-done-\(UUID().uuidString)")
  var e = env; e["ORBIT_TEST_DONE"] = done.path
  if linger { e["ORBIT_TEST_LINGER"] = "1" }
  let q = OrbitFeedCore.shQuote
  let perl = "/usr/bin/perl -e " + q("my $r = system(@ARGV); open(my $f, q{>}, $ENV{ORBIT_TEST_DONE}); print $f ($r >> 8), q{ }, $$; close $f; sleep 900 if $ENV{ORBIT_TEST_LINGER};") + " " + argv.map(q).joined(separator: " ")
  let line = perl + " < " + q(stdinFile?.path ?? "/dev/null") + " > /dev/null 2>&1 &"
  let p = Process(); p.executableURL = URL(fileURLWithPath: "/bin/sh"); p.arguments = ["-c", line]; p.environment = e
  p.standardInput = FileHandle.nullDevice; p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
  try! p.run(); p.waitUntilExit()
  let end = Date().addingTimeInterval(15)
  while !fm.fileExists(atPath: done.path) && Date() < end { if spin { RunLoop.main.run(until: Date().addingTimeInterval(0.002)) } else { usleep(3_000) } }
  usleep(5_000)
  let parts = ((try? String(contentsOf: done, encoding: .utf8)) ?? "").split(separator: " ")
  try? fm.removeItem(at: done)
  if linger, parts.count == 2, let pid = Int32(parts[1]) { lingering.append(pid) }
  return parts.first.flatMap { Int32($0) } ?? -1
}
/// One Claude Code event through the real script. `first`: the chat's first event, whose stand in process stays alive.
func hook(_ o: [String: Any], first: Bool = false) {
  let fixture = fm.temporaryDirectory.appendingPathComponent("orbit-fixture-\(UUID().uuidString).json")
  try! Data(json(o).utf8).write(to: fixture)
  detached(["/bin/sh", p.hook.path, "claude"], stdinFile: fixture, env: env, spin: true, linger: first)
  try? fm.removeItem(at: fixture)
}
let A = "aaaaaaaa-0000-4000-8000-00000000000a"
let folderA = home.appendingPathComponent("Projects/secret-client-folder")
try! fm.createDirectory(at: folderA, withIntermediateDirectories: true)
var t0 = Date()
hook(["session_id": A, "cwd": folderA.path, "hook_event_name": "UserPromptSubmit", "prompt": "zebra headline words in a prompt"], first: true)
let exited = Date()
ok("a prompt in a chat: it is on the orb, working", wait { feed.chats.count == 1 } && feed.chats[0].state == .working && feed.chats[0].id == "claude:\(A)")
let whole = Int(changedAt.timeIntervalSince(t0) * 1000), after = Int(changedAt.timeIntervalSince(exited) * 1000)
print("# Claude Code's event to the orb's snapshot on the main thread: \(whole) ms in all, the test's own launcher and the script included (\(after) ms after the script was seen to have ended)")
ok("that took well under a quarter of a second (a folder watch, no polling)", whole < 250 && after < 100, "\(whole) \(after)")
ok("its name is its folder plus chat; the folder's name only", feed.chats[0].title == "secret-client-folder chat" && feed.chats[0].folder == "secret-client-folder" && feed.appName(for: feed.chats[0].id) == "CLI" && feed.agentName(for: feed.chats[0].id) == "Claude Code")
ok("the page is told the count changed", states >= 1 && feed.stateJSON() == "{\"type\":\"orbit:state\",\"enabled\":true,\"chats\":1}")
hook(["session_id": A, "cwd": folderA.path, "hook_event_name": "PermissionRequest", "tool_name": "Bash"])
t0 = Date()
ok("it needs an answer", wait { feed.chats.first?.state == .need })
print("# need: \(Int(Date().timeIntervalSince(t0) * 1000)) ms")
hook(["session_id": A, "cwd": folderA.path, "hook_event_name": "PostToolUse", "tool_name": "Bash"])
hook(["session_id": A, "cwd": folderA.path, "hook_event_name": "Stop", "session_title": "Quarterly numbers for Paula"])
ok("done, with its own title", wait { feed.chats.first?.state == .done && feed.chats.first?.title == "Quarterly numbers for Paula" })
ok("the inbox is emptied as it is read", ((try? fm.contentsOfDirectory(atPath: p.inbox.path)) ?? []).isEmpty)

// ---------- a chat whose process ends without a word ----------
let sleeper = Process(); sleeper.executableURL = URL(fileURLWithPath: "/bin/sleep"); sleeper.arguments = ["120"]; try! sleeper.run()
let B = "bbbbbbbb-0000-4000-8000-00000000000b"
let folderB = home.appendingPathComponent("Projects/it's a \"shop\" $HOME site")
try! fm.createDirectory(at: folderB, withIntermediateDirectories: true)
func dropFile(_ o: [String: Any], _ name: String) { let tmp = p.inbox.appendingPathComponent(".\(name).tmp"); try! Data((json(o) + "\n").utf8).write(to: tmp); try! fm.moveItem(at: tmp, to: p.inbox.appendingPathComponent("\(Int(Date().timeIntervalSince1970)).\(name).drop")) }
dropFile(["v": 1, "tool": "claude", "event": "UserPromptSubmit", "sig": "working", "id": B, "sub": 0, "ask": 0, "ntype": "", "reason": "", "source": "", "title": "", "cwd": folderB.path, "tty": "", "pid": Int(sleeper.processIdentifier),
          "host": "com.apple.Terminal", "term": "Apple_Terminal", "entry": "cli", "orca": "", "pane": "", "handle": "", "at": Date().timeIntervalSince1970], "b1")
ok("a second chat", wait { feed.chats.count == 2 })
sleeper.terminate()
t0 = Date()
ok("its process ends with no SessionEnd: the chat closes by itself and is in History", wait { feed.chats.count == 1 && feed.history.first?.id == "claude:\(B)" })
print("# process end to closed: \(Int(Date().timeIntervalSince(t0) * 1000)) ms (a kernel notice, no timer)")

// ---------- Orca: its files change, its list is asked, never more than once a second ----------
let orcaAgents: [[String: Any]] = [
  ["orcaSessionId": "o1", "kind": "chat", "agent": "codex", "state": "working", "paneKey": "structured-agent-session-o1:1", "title": "Fix sync bug", "lastAssistantMessage": "zebra headline words from Orca", "updatedAt": Date().timeIntervalSince1970 * 1000],
  ["orcaSessionId": "o2", "kind": "terminal", "agent": "claude", "state": "blocked", "paneKey": "tab1:pane1", "title": "Write proposal", "lastAssistantMessage": "zebra", "updatedAt": Date().timeIntervalSince1970 * 1000]]
rec.sync { rec.orcaList = json(["ok": true, "result": ["agents": orcaAgents, "truncated": false]]) }
settle(1.3)
let quiet0 = rec.listCalls
settle(2.5)
ok("while nothing changes Orca is never asked (no timer)", rec.listCalls == quiet0, "\(quiet0) then \(rec.listCalls)")
let wal = orcaDir.appendingPathComponent("agent-session-domain.db-wal")
t0 = Date()
for i in 0..<12 { try! Data("x\(i)".utf8).write(to: wal); settle(0.1) }   // a burst of writes over 1.2 s
ok("Orca's chats arrive: Codex working, a terminal agent that needs an answer", wait(6) { feed.chats.count == 3 } && feed.chats.contains { $0.id == "orca:o1" && $0.state == .working && $0.source == .codex && $0.title == "Fix sync bug" }
   && feed.chats.contains { $0.id == "orca:o2" && $0.state == .need })
settle(1.2)
let burst = rec.listCalls - quiet0, took = Date().timeIntervalSince(t0)
print("# a burst of 12 writes over 1.2 s: Orca was asked \(burst) time(s) in \(String(format: "%.1f", took)) s")
ok("a burst of writes asks Orca at most once a second", burst >= 1 && Double(burst) <= took + 1, "\(burst) in \(took)")
settle(4.5)   // the burst's own last look (it comes later each time while Orca's answer stays the same)
try! Data("unrelated".utf8).write(to: orcaDir.appendingPathComponent("orca-stats.json"))
let c0 = rec.listCalls
settle(2.5)
ok("a file that is not Orca's agent state asks nothing", rec.listCalls == c0, "\(c0) then \(rec.listCalls)")
print("# Orca was asked \(rec.listCalls) times in all so far; while nothing changes, never")

// ---------- the chat in front, typing ----------
var master: Int32 = 0, slave: Int32 = 0
ok("a private terminal for the test", openpty(&master, &slave, nil, nil, nil) == 0)
let tty = String(cString: ttyname(slave)).replacingOccurrences(of: "/dev/", with: "")
let C = "cccccccc-0000-4000-8000-00000000000c"
dropFile(["v": 1, "tool": "claude", "event": "UserPromptSubmit", "sig": "working", "id": C, "sub": 0, "ask": 0, "ntype": "", "reason": "", "source": "", "title": "", "cwd": "/tmp", "tty": tty, "pid": Int(ProcessInfo.processInfo.processIdentifier),
          "host": "com.apple.Terminal", "term": "Apple_Terminal", "entry": "cli", "orca": "", "pane": "", "handle": "", "at": Date().timeIntervalSince1970], "c1")
ok("a chat in a terminal tab", wait { feed.chats.contains { $0.id == "claude:\(C)" } })
// (the real script also leaves the chat's own small file, which a restart reads; this chat was put in by hand, so here it is)
let cLine = json(["v": 1, "tool": "claude", "event": "UserPromptSubmit", "sig": "working", "id": C, "sub": 0, "ask": 0, "ntype": "", "reason": "", "source": "", "title": "", "cwd": "/tmp", "tty": tty,
                  "pid": Int(ProcessInfo.processInfo.processIdentifier), "host": "com.apple.Terminal", "term": "Apple_Terminal", "entry": "cli", "orca": "", "pane": "", "handle": "", "at": Date().timeIntervalSince1970])
put(p.sessions.appendingPathComponent("claude.\(C)"), "working working\n\n\"cwd\":\"/tmp\"\n\(cLine)\n")
feed.frontApp("com.apple.Terminal")
ok("Terminal in front: its keys may count", wait { OrbitKeys.mappedFront })
settle(0.3)
sleep(1)                                   // the terminal's last input time has whole seconds on some systems
var buf = [UInt8](repeating: 0, count: 16)
write(master, "abc\n", 4); usleep(50_000); _ = read(slave, &buf, 16)   // "typed" into that terminal (the test reads it back; Master never does)
feed.keys(4)
ok("keys typed into that tab: it is the chat in front, typing, with a draft", wait { feed.chats.first { $0.id == "claude:\(C)" }.map { $0.active && $0.typingAt != nil && $0.draft } == true })
ok("no other chat is marked", feed.chats.filter { $0.active }.count == 1 && feed.chats.filter { $0.typingAt != nil }.count == 1)
let typedAt = feed.chats.first { $0.id == "claude:\(C)" }!.typingAt!
feed.keys(5)
settle(0.4)
ok("keys with no new input in a chat's terminal (typed in some other tab) count for no chat", feed.chats.first { $0.id == "claude:\(C)" }!.typingAt == typedAt)
feed.frontApp("com.apple.Safari")
ok("an app that is no chat app in front: keys are not counted at all", wait { !OrbitKeys.mappedFront })
feed.frontApp("com.1password.1password")
ok("1Password in front: dropped at the first read, nothing counted", !OrbitKeys.mappedFront)
feed.frontApp("com.apple.Terminal"); wait { OrbitKeys.mappedFront }
Protected.front = true; feed.protectedChanged()
ok("1Password or Signal in front: the counter is off at once", !OrbitKeys.mappedFront)
let hitsWhile = { () -> Int in var n = 0; let tk = feed.search("headline") { n += $0.count }; settle(0.5); return tk.cancelled ? n : -1 }()
ok("and History's search does not run", hitsWhile == 0)
Protected.front = false; feed.protectedChanged()

// ---------- clicks: exactly the scripts they should send (recorded, never sent) ----------
settle(0.5)
ok("with no click macOS is never asked anything: Master only looks up whether it already may", rec.sync { rec.asked.allSatisfy { !$0.1 } })
ok("with no click the only script ever sent reads which tab is in front (and only because macOS already allows it)", rec.sync { rec.scripts.allSatisfy { $0 == OrbitFeedCore.terminalFrontTtyScript } })
func clicks() -> [String] { rec.sync { rec.scripts.filter { $0 != OrbitFeedCore.terminalFrontTtyScript } } }
func asks() -> [String] { rec.sync { rec.asked.filter { $0.1 }.map { $0.0 } } }
rec.sync { rec.scripts = []; rec.asked = []; rec.activated = [] }
notes = []
feed.open("claude:\(C)")
ok("a click on a Terminal chat: macOS is asked once on that click, then one script selects the tab by its tty and Master's own step brings it forward", wait { notes.count == 1 } && wait { rec.sync { rec.activated } == [OrbitFeedCore.terminalBundle] } && clicks() == [OrbitFeedCore.terminalFocusScript(tty: tty)!]
   && asks() == ["com.apple.Terminal"] && notes[0].kind == .opening && notes[0].app == "CLI" && !notes[0].fallback, "\(clicks().count) \(asks())")
rec.sync { rec.may = OSStatus(errAEEventNotPermitted); rec.scripts = [] }; notes = []
feed.open("claude:\(C)")
ok("when the person said no to macOS: a hint, and no script is sent", wait { notes.count == 1 } && notes[0].kind == .hint && notes[0].text == OrbitFeedCore.Words.terminalBlocked && clicks().isEmpty)
rec.sync { rec.may = noErr; rec.runs = [] }; notes = []
feed.open("orca:o2")
ok("a click on a terminal agent in Orca: agent show, terminal switch, Orca comes forward", wait { notes.count == 1 } && rec.sync { rec.runs } == [["/fake/orca", "agent", "show", "orca_session_id:o2", "--json"], ["/fake/orca", "terminal", "switch", "--terminal", "term_abc", "--json"]]
   && rec.sync { rec.activated.last } == OrbitFeedCore.orcaBundle && notes[0].app == "Orca")
notes = []
feed.open("orca:o1")
ok("a click on an Orca chat: Orca comes forward with a manual-selection hint", wait { notes.count == 1 } && notes[0].kind == .hint && notes[0].text == OrbitFeedCore.Words.orcaSelect)
// Close task, again and again, from the main thread
feed.closeTask("claude:\(A)"); feed.closeTask("claude:\(A)"); feed.closeTask("claude:\(A)")
ok("Close task: off the orb and into History; calling it again changes nothing", wait { !feed.chats.contains { $0.id == "claude:\(A)" } && feed.history.first?.id == "claude:\(A)" } && feed.history.filter { $0.id == "claude:\(A)" }.count == 1)
hook(["session_id": A, "cwd": folderA.path, "hook_event_name": "Notification", "notification_type": "idle_prompt"])
settle(0.4)
ok("a later event of the closed chat does not bring it back", !feed.chats.contains { $0.id == "claude:\(A)" })
// Reopen a chat that ended: Launch in CLI, one do script to the CLI app, in its folder, quoted
ok("Launch in CLI is offered for the ended chat in History (Claude Code, a session id, no longer running)", feed.launchesInCLI("claude:\(B)") && !feed.launchesInCLI("orca:o1"))
// before its session file is there: the card says so, nothing is started
rec.sync { rec.scripts = []; rec.asked = [] }; notes = []; cards = []
feed.reopen("claude:\(B)")
ok("Launch in CLI with its session file gone: the Unable to launch card, with the reason and its local facts, nothing started",
   wait { cards.count == 1 } && cards[0].failure == .sessionMissing && cards[0].sessionId == B && cards[0].folder == folderB.path && cards[0].transcript == nil && clicks().isEmpty && asks().isEmpty)
put(p.claudeProjects.appendingPathComponent("-proj/\(B).jsonl"), json(["type": "user", "sessionId": B, "message": ["role": "user", "content": "x"]]) + "\n" + json(["type": "assistant", "sessionId": B, "message": ["role": "assistant", "content": "y"]]) + "\n")
rec.sync { rec.scripts = []; rec.asked = []; rec.activated = [] }; notes = []; cards = []
feed.reopen("claude:\(B)")
let wantCmd = "cd \(OrbitFeedCore.shQuote(folderB.path)) && claude --resume \(B)"
ok("Reopen an ended chat: Launch in CLI, one AppleScript do script to the CLI app with its folder safely quoted, then Master brings it forward", wait { notes.count == 1 } && clicks() == [OrbitFeedCore.launchScript(command: wantCmd)] && wait { rec.sync { rec.activated } == [OrbitFeedCore.terminalBundle] }
   && notes[0].kind == .opening && notes[0].app == "CLI" && notes[0].fallback && cards.isEmpty, clicks().first ?? "none")
// the other reasons, each through the card
rec.sync { rec.claude = false; rec.scripts = [] }; cards = []
feed.launchCLI("claude:\(B)")
ok("Launch in CLI with Claude Code not installed: the card says so, nothing started", wait { cards.count == 1 } && cards[0].failure == .cliMissing("Claude Code") && clicks().isEmpty
   && cards[0].transcript?.hasSuffix("/\(B).jsonl") == true && cards[0].messages == 2 && cards[0].lastRan != nil)
rec.sync { rec.claude = true; rec.may = OSStatus(errAEEventNotPermitted); rec.scripts = [] }; cards = []
feed.launchCLI("claude:\(B)")
ok("Launch in CLI while Master may not control the CLI app: the card says how to allow it, no script sent", wait { cards.count == 1 } && cards[0].failure == .permissionOff && clicks().isEmpty
   && cards[0].failure.reason == "Master may not control the CLI app. Allow it in System Settings, Privacy and Security, Automation.")
rec.sync { rec.may = noErr; rec.scriptAnswer = nil; rec.scripts = [] }; cards = []
feed.launchCLI("claude:\(B)")
ok("Launch in CLI when the CLI app does not take it: the card", wait { cards.count == 1 } && cards[0].failure == .didNotStart && clicks().count == 1)
rec.sync { rec.scriptAnswer = "ok"; rec.scripts = [] }; cards = []
let gone = home.appendingPathComponent("Projects/gone-folder")
feed.launchCLI("claude:never-seen")
ok("Launch in CLI for a chat Master no longer knows: the card says it cannot find it", wait { cards.count == 1 } && cards[0].failure == .notFound && clicks().isEmpty)
_ = gone
let aside = home.appendingPathComponent("Projects/aside-\(UUID().uuidString)")
try! fm.moveItem(at: folderB, to: aside); cards = []
feed.launchCLI("claude:\(B)")
ok("Launch in CLI when the chat's folder is gone: the card says so, nothing started", wait { cards.count == 1 } && cards[0].failure == .folderMissing && clicks().isEmpty)
try! fm.moveItem(at: aside, to: folderB)
cards = []
ok("it stays in History until the chat itself reports", feed.history.contains { $0.id == "claude:\(B)" })
rec.sync { rec.scripts = [] }; notes = []
feed.reopen("claude:\(A)")
ok("Reopen a chat that still runs: straight back on the orb, its app comes forward, nothing is started twice", wait { feed.chats.contains { $0.id == "claude:\(A)" } && notes.count == 1 } && clicks().allSatisfy { !$0.contains("do script") })
notes = []
feed.reopen("claude:never-seen")
ok("Reopen something unknown: a hint", wait { notes.count == 1 } && notes[0].text == OrbitFeedCore.Words.cannotReopen)

// ---------- Gate 2 (Astra 5): a click still at work stops when 1Password or Signal comes forward or the front app changes ----------
func fresh() { rec.sync { rec.scripts = []; rec.asked = []; rec.activated = []; rec.runs = []; rec.during = (nil, nil, nil) }; notes = []; cards = [] }
let focusC = OrbitFeedCore.terminalFocusScript(tty: tty)!
feed.frontApp("com.apple.Terminal"); settle(0.2)
fresh()
rec.sync { rec.during.ask = { Protected.front = true; feed.protectedChanged() } }
feed.open("claude:\(C)")
settle(0.6)
ok("Astra 5 1Password forward while macOS's question is up: no tab is switched, nothing comes forward, nothing is shown",
   asks() == ["com.apple.Terminal"] && clicks().isEmpty && rec.sync { rec.activated }.isEmpty && notes.isEmpty && cards.isEmpty, "\(clicks())")
Protected.front = false; feed.protectedChanged(); settle(0.2)
fresh()
rec.sync { rec.during.script = { Protected.front = true; feed.protectedChanged() } }
feed.open("claude:\(C)")
settle(0.6)
ok("Astra 5 Signal forward while the tab is being selected: the CLI app is not brought forward, no note", clicks() == [focusC] && rec.sync { rec.activated }.isEmpty && notes.isEmpty
   && clicks().allSatisfy { !$0.contains("activate") }, "\(clicks())")
Protected.front = false; feed.protectedChanged(); settle(0.2)
fresh()
rec.sync { rec.during.script = { feed.frontApp("com.apple.Safari") } }
feed.open("claude:\(C)")
settle(0.6)
ok("Astra 5 another app came forward meanwhile: the tab is selected, the CLI app is not pulled in front of it", clicks() == [focusC] && rec.sync { rec.activated }.isEmpty
   && clicks().allSatisfy { !$0.contains("activate") }, "\(clicks())")
feed.frontApp("com.apple.Terminal"); settle(0.2)
fresh()
rec.sync { rec.during.run = { Protected.front = true; feed.protectedChanged() } }
feed.open("orca:o2")
settle(0.6)
ok("Astra 5 1Password forward while Orca is asked where the chat is: no pane is switched, Orca does not come forward",
   rec.sync { rec.runs } == [["/fake/orca", "agent", "show", "orca_session_id:o2", "--json"]] && rec.sync { rec.activated }.isEmpty && notes.isEmpty)
Protected.front = false; feed.protectedChanged(); settle(0.2)
fresh()
rec.sync { rec.during.script = { Protected.front = true; feed.protectedChanged() } }
feed.reopen("claude:\(B)")
settle(0.8)
ok("Astra 5 Launch in CLI: Signal forward while the window starts: the window is not brought forward, no note, no card",
   clicks() == [OrbitFeedCore.launchScript(command: wantCmd)] && notes.isEmpty && cards.isEmpty && clicks().allSatisfy { !$0.contains("activate") }, "\(clicks())")
Protected.front = false; feed.protectedChanged(); settle(0.2)
fresh()
feed.open("claude:\(C)")
ok("Astra 5 with nothing in the way the click still works as before", wait { notes.count == 1 } && wait { clicks() == [focusC] } && wait { rec.sync { rec.activated } == [OrbitFeedCore.terminalBundle] })
fresh()

// ---------- Gate 2 round 2 finding 9: the last step, bringing the CLI app forward, cannot outlive a cancel ----------
func landedClean() -> Bool { rec.sync { rec.landed.allSatisfy { !$0.cancelled } } }
fresh(); rec.sync { rec.landed = [] }
rec.sync { rec.boundary = { Protected.front = true; feed.protectedChanged() } }
feed.open("claude:\(C)")
settle(0.6)
ok("R2 finding 9 1Password forward as the CLI app is brought forward: no activation takes effect after it (a tab click)",
   landedClean() && clicks() == [focusC] && rec.sync { rec.landed.count } <= 1, "\(rec.sync { rec.landed })")
Protected.front = false; feed.protectedChanged(); settle(0.2)
fresh(); rec.sync { rec.landed = [] }
rec.sync { rec.boundary = { Protected.front = true; feed.protectedChanged() } }
feed.reopen("claude:\(B)")
settle(0.8)
ok("R2 finding 9 Signal forward as the new window is brought forward: no activation takes effect after it (Launch in CLI)",
   landedClean() && clicks() == [OrbitFeedCore.launchScript(command: wantCmd)], "\(rec.sync { rec.landed })")
Protected.front = false; feed.protectedChanged(); settle(0.2)
fresh(); rec.sync { rec.landed = [] }
// the cancel lands at the last dispatch boundary: after the tab script, before the main thread block that brings it forward
rec.sync { rec.during.script = { DispatchQueue.main.async { Protected.front = true; feed.protectedChanged() } } }
feed.open("claude:\(C)")
settle(0.6)
ok("R2 finding 9 1Password forward between the tab script and the activation's main block: nothing comes forward",
   rec.sync { rec.landed.isEmpty && rec.activated.isEmpty } && clicks() == [focusC] && notes.isEmpty, "\(rec.sync { rec.landed })")
Protected.front = false; feed.protectedChanged(); settle(0.2)
ok("R2 finding 9 no script brings an app forward any more: Master's checked native step does", OrbitFeedCore.terminalFocusScript(tty: tty)!.contains("activate") == false
   && rec.sync { rec.scripts.allSatisfy { !$0.contains("to activate") } })
fresh(); rec.sync { rec.landed = [] }

// ---------- History's search through the feed ----------
put(p.claudeProjects.appendingPathComponent("-proj/\(B).jsonl"), json(["type": "assistant", "sessionId": B, "cwd": folderB.path, "timestamp": "2027-01-15T10:00:00.000Z", "message": ["role": "assistant", "content": "The zebra headline words are in this chat."]]) + "\n")
var hits: [OrbHit] = []
let token = feed.search("zebra headline") { hits += $0 }
ok("search hands hits over on the main thread: the closed chat by its transcript, and Orca's own hit", wait { hits.count == 2 } && hits.contains { $0.id == "claude:\(B)" && $0.snippet?.contains("zebra headline") == true && $0.range != nil } && hits.contains { $0.id == "codex:019a-orca-hit" })
token.cancel()
let n0 = hits.count
let t2 = feed.search("zebra headline") { hits += $0 }; t2.cancel()
settle(0.5)
ok("a search cancelled on the next key hands nothing over", hits.count == n0)
notes = []; rec.sync { rec.codex = false; rec.scripts = [] }
_ = feed.search("zebra headline") { _ in }
settle(0.6)
feed.reopen("codex:019a-orca-hit")
ok("a Codex hit with no Codex on this Mac: the Unable to launch card says so, nothing is started", wait { cards.count == 1 } && cards[0].failure == .cliMissing("Codex") && clicks().isEmpty)

// ---------- a restart: the chats come back from their own small files ----------
feed.closeTask("orca:o1")
wait { feed.history.contains { $0.id == "orca:o1" } }
feed.stop()
settle(0.3)
feed = makeFeed(); hookUp(feed)
feed.start()
ok("after a restart the chats are back, with their states", wait(6) { feed.chats.contains { $0.id == "claude:\(A)" && $0.state == .done } && feed.chats.contains { $0.id == "claude:\(C)" } && feed.chats.contains { $0.id == "orca:o2" } })
ok("a chat closed by hand is still closed, and History is as it was", !feed.chats.contains { $0.id == "orca:o1" } && feed.history.contains { $0.id == "orca:o1" } && feed.history.contains { $0.id == "claude:\(B)" })

// Gate 2 (Astra 5): the orb switched off while Launch in CLI waits for the CLI app to start: nothing more happens
fresh()
feed.frontApp("com.apple.Terminal"); settle(0.2)
rec.sync { rec.running.remove(OrbitFeedCore.terminalBundle); rec.during.run = { feed.setEnabled(false); rec.sync { _ = rec.running.insert(OrbitFeedCore.terminalBundle) } } }   // the CLI app is up at once
feed.launchCLI("claude:\(B)")
settle(1.0)
ok("Astra 5 the orb switched off while the CLI app starts: macOS is not asked, no window, no card, no note",
   rec.sync { rec.runs }.contains(["/usr/bin/open", "-g", "-b", OrbitFeedCore.terminalBundle]) && asks().isEmpty && clicks().isEmpty && cards.isEmpty && notes.isEmpty && !feed.enabled)
rec.sync { rec.running.insert(OrbitFeedCore.terminalBundle); rec.during = (nil, nil, nil) }

// ---------- off: everything Master added goes ----------
feed.setEnabled(false)
ok("Off: no chats, the page is told", feed.chats.isEmpty && feed.stateJSON() == "{\"type\":\"orbit:state\",\"enabled\":false,\"chats\":0}")
ok("Off: Claude Code's settings and the Codex config are exactly as they were, byte for byte (Q1)", wait { !inst.claudeOn() && !inst.codexOn() } && get(p.codexConfig) == ownToml
   && get(p.claudeSettings) == ownSettings)
ok("Off: the script, its inbox and its per chat files are gone; History stays", wait { !fm.fileExists(atPath: p.hook.path) && !fm.fileExists(atPath: p.inbox.path) && !fm.fileExists(atPath: p.sessions.path) } && fm.fileExists(atPath: p.history.path))
ok("Off is remembered", makeFeed().readEnabled() == false)
hook(["session_id": A, "cwd": folderA.path, "hook_event_name": "UserPromptSubmit"])
settle(0.3)
ok("while off nothing is written and nothing shows", feed.chats.isEmpty && !fm.fileExists(atPath: p.inbox.path))
let callsOff = rec.sync { rec.runs.count }
try! Data("y".utf8).write(to: wal); settle(2)
ok("while off Orca is never asked", rec.sync { rec.runs.count } == callsOff)
feed.setEnabled(true)
ok("On again: the hooks are back", wait { inst.claudeOn() && inst.codexOn() && fm.fileExists(atPath: p.inbox.path) })
// Q1 (1.88 orbfix): the person edits both files while the orb is on; Off keeps every edit and takes only Master's lines
let onSettings = get(p.claudeSettings)!, onToml = get(p.codexConfig)!
ok("On again: the same files as the first On", onSettings.contains("\"model\":\"opus\"") && onToml.contains("codex-notify"))
put(p.claudeSettings, onSettings.replacingOccurrences(of: "\"model\":\"opus\"", with: "\"model\":\"sonnet\",\"theme\":\"light\""))
put(p.codexConfig, onToml + "\n[tui]\nnotifications = true\n")
feed.setEnabled(false)
ok("Off after an edit: every edit kept, Master's lines gone, their notify back, byte for byte", wait { !inst.claudeOn() && !inst.codexOn() }
   && get(p.claudeSettings) == ownSettings.replacingOccurrences(of: "\"model\":\"opus\"", with: "\"model\":\"sonnet\",\"theme\":\"light\"")
   && get(p.codexConfig) == ownToml + "\n[tui]\nnotifications = true\n")
ok("Off hides the orb: the feed shows no chat and says it is off", feed.chats.isEmpty && !feed.enabled)

// ---------- Gate 2 round 2 (fable 1): a CRLF config with their own notify, and a refused Off, through the real switch ----------
let crlfToml = "model = \"gpt-6\"\r\nnotify = [\"/Applications/Their Notify.app/Contents/MacOS/notify\", \"turn-ended\"]\r\n\r\n[tui]\r\nnotifications = true\r\n"
try! Data(crlfToml.utf8).write(to: p.codexConfig)
feed.setEnabled(true)
ok("r2 CRLF: On chains their notify", wait { inst.codexOn() && fm.isExecutableFile(atPath: p.hook.path) })
feed.setEnabled(false)
ok("r2 CRLF: Off gives the file back byte for byte and takes the script", wait { !inst.codexOn() && !fm.fileExists(atPath: p.hook.path) } && fm.contents(atPath: p.codexConfig.path) == Data(crlfToml.utf8))
feed.setEnabled(true)
ok("r2 refused Off: On", wait { inst.codexOn() && fm.isExecutableFile(atPath: p.hook.path) })
let crlfOn = fm.contents(atPath: p.codexConfig.path)!
try! (Data("\u{FEFF}".utf8) + crlfOn).write(to: p.codexConfig)   // another program rewrote it with a byte order mark
feed.setEnabled(false)
settle(0.5)
ok("r2 refused Off: the file is left alone and the script their notify runs through stays", fm.contents(atPath: p.codexConfig.path) == Data("\u{FEFF}".utf8) + crlfOn
   && fm.isExecutableFile(atPath: p.hook.path) && !fm.fileExists(atPath: p.inbox.path) && !fm.fileExists(atPath: p.sessions.path))
try! crlfOn.write(to: p.codexConfig)   // readable again
feed.stop(); settle(0.2)
feed = makeFeed(); hookUp(feed); feed.start()   // the next launch, the orb still Off
ok("r2 refused Off: the next launch tries Off again, gives the file back and takes the script", wait { !fm.fileExists(atPath: p.hook.path) } && fm.contents(atPath: p.codexConfig.path) == Data(crlfToml.utf8) && !feed.enabled)
put(p.codexConfig, ownToml)

// ---------- Q11: what switching the Orca plugin route on would do (the token set by hand, as the developer would) ----------
let sd = UserDefaults(suiteName: "master-orbit-live-test")!
sd.set("approved: agent:read, workspace:write", forKey: OrbitOrcaPlugin.switchKey)
feed.stop(); settle(0.2)
feed = makeFeed(); hookUp(feed); feed.start(); feed.setEnabled(true)
ok("Q11: a token for other access than today's list keeps it off", wait { inst.claudeOn() } && { settle(0.3); return !fm.fileExists(atPath: OrbitOrcaPlugin.folder(p).path) }())
feed.setEnabled(false); wait { !inst.claudeOn() }
sd.set(OrbitOrcaPlugin.approvalToken, forKey: OrbitOrcaPlugin.switchKey)
feed.stop(); settle(0.2)
feed = makeFeed(); hookUp(feed); feed.start(); feed.setEnabled(true)
ok("Q11: with the exact token, Master writes the plugin's two files (it still has to be loaded and approved in Orca by the developer)",
   wait { fm.fileExists(atPath: OrbitOrcaPlugin.folder(p).appendingPathComponent("main.mjs").path) } && get(OrbitOrcaPlugin.folder(p).appendingPathComponent("orca-plugin.json")) == OrbitOrcaPlugin.manifest())
settle(2)
let onCalls = rec.listCalls
put(p.inbox.appendingPathComponent("124.5.orca.poke"), "")
ok("Q11: on: a poke makes Master ask Orca's list at once", wait { rec.listCalls > onCalls } && !fm.fileExists(atPath: p.inbox.appendingPathComponent("124.5.orca.poke").path))
feed.setEnabled(false)
ok("Q11: the orb off takes the plugin's folder away with the script", wait { !fm.fileExists(atPath: OrbitOrcaPlugin.folder(p).path) && !inst.claudeOn() })
sd.removeObject(forKey: OrbitOrcaPlugin.switchKey)

// ---------- privacy: the log and the files ----------
let log = logLock.withLock { LOG.joined(separator: "\n") }
print(log.split(separator: "\n").map { "# log: \($0)" }.joined(separator: "\n"))
ok("the log has lines of Master's own and no chat's name, folder, search or snippet", !LOG.isEmpty && !NAMES.contains { log.contains($0) } && !log.contains("Fix sync bug") && !log.contains("shop") && !log.contains(A))
let hist = get(p.history) ?? ""
ok("History's file holds names and folders, never a chat's words", hist.contains("Fix sync bug") && hist.contains("\"shop\\\" $HOME site chat") && !hist.contains("zebra"), String(hist.prefix(300)))
ok("nothing of Orca's last messages was written anywhere", { () -> Bool in
  guard let e = fm.enumerator(at: home.appendingPathComponent("Library/PS"), includingPropertiesForKeys: nil) else { return true }
  for case let u as URL in e { if let d = try? Data(contentsOf: u), String(decoding: d, as: UTF8.self).contains("zebra") { return false } }
  return true }())
UserDefaults(suiteName: "master-orbit-live-test")!.removePersistentDomain(forName: "master-orbit-live-test")
try? fm.removeItem(at: home)
cleanup()
print("\(passed) Dynamic Orb live checks passed")
