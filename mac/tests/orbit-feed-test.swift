// Unit tests for the Dynamic Orb's feed (Sources/OrbitFeedCore.swift, Master 1.88). Everything happens in temp folders that
// stand in for a home folder: the real ~/.claude, ~/.codex and ~/Library/PS are never read or written, no window opens,
// nothing is sent, no Apple event goes to any app. Fictional chats only. Run: bash tests/orbit-feed-test.sh
import Foundation

setvbuf(stdout, nil, _IONBF, 0)
var passed = 0
func ok(_ name: String, _ cond: Bool, _ more: String = "") {
  if cond { passed += 1; print("ok - \(name)") } else { print("FAIL - \(name) \(more)"); exit(1) }
}
let fm = FileManager.default
func tempHome() -> OrbitPaths {
  let u = fm.temporaryDirectory.appendingPathComponent("orbit-test-\(UUID().uuidString)")
  try! fm.createDirectory(at: u, withIntermediateDirectories: true)
  return OrbitPaths(home: u.resolvingSymlinksInPath())
}
func put(_ url: URL, _ text: String) { try! fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true); try! text.write(to: url, atomically: true, encoding: .utf8) }
func get(_ url: URL) -> String? { try? String(contentsOf: url, encoding: .utf8) }
func obj(_ url: URL) -> NSDictionary? { (try? JSONSerialization.jsonObject(with: Data(contentsOf: url))) as? NSDictionary }
func same(_ a: Any?, _ b: Any?) -> Bool { guard let a, let b else { return false }; return (["x": a] as NSDictionary).isEqual(to: ["x": b]) }
/// Every file under a folder with its size and time (to prove nothing was written).
func listing(_ root: URL) -> [String] {
  guard let e = fm.enumerator(at: root, includingPropertiesForKeys: [.contentModificationDateKey, .fileSizeKey], options: []) else { return [] }
  var out: [String] = []
  for case let u as URL in e {
    let v = try? u.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
    out.append("\(u.path) \(v?.fileSize ?? -1) \(v?.contentModificationDate?.timeIntervalSince1970 ?? 0)")
  }
  return out.sorted()
}
/// Every regular file's text under a folder, joined (to look for words that must never be written).
func everything(_ root: URL) -> String {
  guard let e = fm.enumerator(at: root, includingPropertiesForKeys: nil) else { return "" }
  var out = ""
  for case let u as URL in e { if let d = try? Data(contentsOf: u) { out += u.path + "\n" + String(decoding: d, as: UTF8.self) + "\n" } }
  return out
}
@discardableResult func sh(_ args: [String], stdin: String = "", env: [String: String], exe: String = "/bin/sh") -> (code: Int32, out: String) {
  let p = Process()
  p.executableURL = URL(fileURLWithPath: exe)
  p.arguments = args
  p.environment = env
  let i = Pipe(), o = Pipe()
  p.standardInput = i; p.standardOutput = o; p.standardError = o
  try! p.run()
  i.fileHandleForWriting.write(Data(stdin.utf8)); try? i.fileHandleForWriting.close()
  let d = o.fileHandleForReading.readDataToEndOfFile()
  p.waitUntilExit()
  return (p.terminationStatus, String(decoding: d, as: UTF8.self))
}
/// Runs a program with no Claude Code above it in the process tree. These tests are themselves run from inside a Claude
/// Code chat, and the script ignores a chat that another chat started; so a shell starts a small parent (perl, which
/// stays the program's parent) and leaves at once, and that parent then belongs to launchd. Waits for it to finish and
/// returns the program's exit code.
@discardableResult func detached(_ argv: [String], stdinFile: URL? = nil, env: [String: String], spin: Bool = false) -> Int32 {
  let done = fm.temporaryDirectory.appendingPathComponent("orbit-done-\(UUID().uuidString)")
  var e = env; e["ORBIT_TEST_DONE"] = done.path
  let q = OrbitFeedCore.shQuote
  let perl = "/usr/bin/perl -e " + q("my $r = system(@ARGV); open(my $f, q{>}, $ENV{ORBIT_TEST_DONE}); print $f ($r >> 8); close $f;") + " " + argv.map(q).joined(separator: " ")
  let line = perl + " < " + q(stdinFile?.path ?? "/dev/null") + " > /dev/null 2>&1 &"
  let p = Process(); p.executableURL = URL(fileURLWithPath: "/bin/sh"); p.arguments = ["-c", line]; p.environment = e
  p.standardInput = FileHandle.nullDevice; p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
  try! p.run(); p.waitUntilExit()
  let end = Date().addingTimeInterval(15)
  while !fm.fileExists(atPath: done.path) && Date() < end { if spin { RunLoop.main.run(until: Date().addingTimeInterval(0.002)) } else { usleep(3_000) } }
  usleep(5_000)
  let code = Int32((try? String(contentsOf: done, encoding: .utf8)) ?? "") ?? -1
  try? fm.removeItem(at: done)
  return code
}
let T0 = Date(timeIntervalSince1970: 1_800_000_000)
func at(_ s: Double) -> Date { T0.addingTimeInterval(s) }
typealias Drop = OrbitFeedCore.Drop

// ---------- the script, run for real with made up events in a temp home ----------
let SECRETS = ["SECRET-PROMPT-WORDS", "SECRET-ANSWER-WORDS", "SECRET-TOOL-INPUT", "SECRET-TOOL-OUTPUT", "SECRET-TRANSCRIPT-PATH", "SECRET-NOTE-WORDS"]
func claudeEvent(_ id: String, _ event: String, cwd: String = "/Users/someone/Projects/shop site", _ more: [String: Any] = [:]) -> String {
  var o: [String: Any] = ["session_id": id, "transcript_path": "/Users/someone/.claude/projects/SECRET-TRANSCRIPT-PATH/\(id).jsonl", "cwd": cwd,
                          "permission_mode": "default", "hook_event_name": event]
  switch event {
  case "UserPromptSubmit": o["prompt"] = "SECRET-PROMPT-WORDS please fix the login page"
  case "PreToolUse", "PermissionRequest": o["tool_name"] = "Bash"; o["tool_input"] = ["command": "echo SECRET-TOOL-INPUT", "session_id": "WRONG-ID"]
  case "PostToolUse": o["tool_name"] = "Bash"; o["tool_input"] = ["command": "echo SECRET-TOOL-INPUT"]; o["tool_response"] = ["stdout": "SECRET-TOOL-OUTPUT"]
  case "Stop", "StopFailure": o["last_assistant_message"] = "SECRET-ANSWER-WORDS all done"; o["stop_hook_active"] = false
  case "Notification": o["message"] = "SECRET-NOTE-WORDS Claude needs your permission"; o["title"] = "SECRET-NOTE-WORDS"
  default: break
  }
  for (k, v) in more { o[k] = v }
  return String(decoding: try! JSONSerialization.data(withJSONObject: o), as: UTF8.self)
}
struct Hook {
  let p: OrbitPaths
  var env: [String: String]
  init(_ p: OrbitPaths, _ more: [String: String] = [:]) {
    self.p = p
    env = ["HOME": p.home.path, "PATH": "/usr/bin:/bin", "TERM_PROGRAM": "Apple_Terminal", "__CFBundleIdentifier": "com.apple.Terminal", "CLAUDE_CODE_ENTRYPOINT": "cli"]
    for (k, v) in more { env[k] = v }
  }
  @discardableResult func claude(_ json: String) -> Int32 {
    let fixture = fm.temporaryDirectory.appendingPathComponent("orbit-fixture-\(UUID().uuidString).json")
    try! Data(json.utf8).write(to: fixture)
    defer { try? fm.removeItem(at: fixture) }
    return detached(["/bin/sh", p.hook.path, "claude"], stdinFile: fixture, env: env)
  }
  func drops() -> [Drop] {
    let names = ((try? fm.contentsOfDirectory(atPath: p.inbox.path)) ?? []).filter { $0.hasSuffix(".drop") }.sorted()
    let withTime = names.map { n -> (String, Date) in
      (n, ((try? fm.attributesOfItem(atPath: p.inbox.appendingPathComponent(n).path))?[.modificationDate] as? Date) ?? Date())
    }.sorted { $0.1 < $1.1 }
    return withTime.compactMap { get(p.inbox.appendingPathComponent($0.0)).flatMap(OrbitFeedCore.parseDrop) }
  }
  func clearInbox() { for n in (try? fm.contentsOfDirectory(atPath: p.inbox.path)) ?? [] { try? fm.removeItem(at: p.inbox.appendingPathComponent(n)) } }
}

do {
  let p = tempHome(), inst = OrbitInstaller(p: p)
  try! inst.ensureScript()
  ok("the script is there and only this user can run it", fm.isExecutableFile(atPath: p.hook.path) && ((try? fm.attributesOfItem(atPath: p.hook.path))?[.posixPermissions] as? Int) == 0o700)
  ok("its inbox and its per chat files are private to this user", ((try? fm.attributesOfItem(atPath: p.inbox.path))?[.posixPermissions] as? Int) == 0o700
     && ((try? fm.attributesOfItem(atPath: p.sessions.path))?[.posixPermissions] as? Int) == 0o700)
  ok("the script is valid POSIX sh", sh(["-n", p.hook.path], env: ["PATH": "/usr/bin:/bin"]).code == 0)
  ok("the script says what it keeps and that nothing is sent", get(p.hook)!.contains("Never the prompt, the answer, a tool's input or the") && get(p.hook)!.contains("Nothing is sent anywhere."))
  let h = Hook(p)
  let id = "11111111-aaaa-4bbb-8ccc-000000000001"
  let folder = "/Users/someone/Projects/it's a \"shop\" $HOME site"
  ok("every event exits 0", h.claude(claudeEvent(id, "SessionStart", cwd: folder, ["source": "startup"])) == 0)
  var d = h.drops()
  ok("SessionStart leaves one file", d.count == 1 && d[0].event == "SessionStart" && d[0].sig == "start" && d[0].id == id && d[0].source == "startup")
  ok("the whole folder path is kept for opening the chat again, quotes, spaces and $ unharmed", d[0].cwd == folder)
  ok("the app it runs in, and how Claude Code was started, come from the environment", d[0].host == "com.apple.Terminal" && d[0].term == "Apple_Terminal" && d[0].entry == "cli")
  ok("the tool's process is found past the shells that ran the script (here the small parent that started it)", d[0].pid > 1 && d[0].pid != ProcessInfo.processInfo.processIdentifier, "\(d[0].pid)")
  h.claude(claudeEvent(id, "UserPromptSubmit", cwd: folder))
  h.claude(claudeEvent(id, "PreToolUse", cwd: folder))
  h.claude(claudeEvent(id, "PostToolUse", cwd: folder))
  h.claude(claudeEvent(id, "PreToolUse", cwd: folder))
  h.claude(claudeEvent(id, "PostToolUse", cwd: folder))
  d = h.drops()
  ok("a prompt writes one file; tool after tool while still working writes nothing more", d.count == 2 && d[1].event == "UserPromptSubmit" && d[1].sig == "working")
  h.claude(claudeEvent(id, "PermissionRequest", cwd: folder))
  h.claude(claudeEvent(id, "Notification", cwd: folder, ["notification_type": "permission_prompt"]))
  d = h.drops()
  ok("a permission question writes need once (the notification after it adds nothing)", d.count == 3 && d[2].sig == "need" && d[2].event == "PermissionRequest")
  h.claude(claudeEvent(id, "PostToolUse", cwd: folder))
  d = h.drops()
  ok("the approved tool finishing writes working again", d.count == 4 && d[3].sig == "working")
  h.claude(claudeEvent(id, "PreToolUse", cwd: folder, ["tool_name": "AskUserQuestion", "tool_input": ["questions": ["SECRET-TOOL-INPUT which colour?"]]]))
  d = h.drops()
  ok("AskUserQuestion writes need, flagged as a question", d.count == 5 && d[4].sig == "need" && d[4].ask)
  h.claude(claudeEvent(id, "PostToolUse", cwd: folder, ["tool_name": "AskUserQuestion"]))
  h.claude(claudeEvent(id, "Stop", cwd: folder, ["session_title": "Fix the \"login\" page \\ now"]))
  d = h.drops()
  ok("Stop writes done, with the chat's own title when it has one", d.count == 7 && d[6].sig == "done" && d[6].title == "Fix the \"login\" page \\ now", "\(d.last?.title ?? "")")
  h.claude(claudeEvent(id, "Stop", cwd: folder, ["session_title": "Fix the \"login\" page \\ now"]))
  ok("a second Stop with nothing new writes nothing", h.drops().count == 7)
  h.claude(claudeEvent(id, "Notification", cwd: folder, ["notification_type": "idle_prompt"]))
  h.claude(claudeEvent(id, "Notification", cwd: folder, ["notification_type": "auth_success"]))
  ok("an idle or sign in notification on a finished chat writes nothing", h.drops().count == 7)
  let stateFile = p.sessions.appendingPathComponent("claude.\(id)")
  ok("the per chat file holds the last state, the title and the last event", get(stateFile)!.hasPrefix("done working\nFix the \"login\" page \\ now\n") && get(stateFile)!.contains("\"event\":\"Stop\""))
  h.claude(claudeEvent(id, "SessionEnd", cwd: folder, ["reason": "prompt_input_exit"]))
  d = h.drops()
  ok("SessionEnd writes closed with its reason, and the per chat file goes", d.count == 8 && d[7].sig == "closed" && d[7].reason == "prompt_input_exit" && !fm.fileExists(atPath: stateFile.path))
  // privacy: nothing of the prompt, the answer, a tool's input or output, the transcript's path or a notification's words
  let all = everything(p.home)
  ok("privacy: no prompt, answer, tool input, tool output, transcript path or notification text is in any file", !SECRETS.contains { all.contains($0) })
  let written = everything(p.inbox) + everything(p.sessions)
  ok("privacy: the files hold only the fields the script names", d.allSatisfy { $0.title.isEmpty || $0.title == "Fix the \"login\" page \\ now" } && ["transcript", "\"prompt\"", "message", "tool_input", "tool_response", "tool_name", "permission_mode", "stop_hook_active"].allSatisfy { !written.contains($0) })
  ok("a tool's own session_id field is never mistaken for the chat's", !all.contains("WRONG-ID"))
  ok("every file the script wrote is private to this user", ((try? fm.contentsOfDirectory(atPath: p.inbox.path)) ?? []).allSatisfy {
    ((try? fm.attributesOfItem(atPath: p.inbox.appendingPathComponent($0).path))?[.posixPermissions] as? Int) == 0o600 })

  // StopFailure, Interrupt, a late idle notification
  h.clearInbox()
  let id2 = "22222222-aaaa-4bbb-8ccc-000000000002"
  h.claude(claudeEvent(id2, "UserPromptSubmit")); h.claude(claudeEvent(id2, "StopFailure", ["error": "rate_limit"]))
  d = h.drops()
  ok("StopFailure writes done", d.count == 2 && d[1].event == "StopFailure" && d[1].sig == "done")
  h.claude(claudeEvent(id2, "UserPromptSubmit")); h.claude(claudeEvent(id2, "Interrupt", ["source": "user", "reason": "stop"]))
  d = h.drops()
  ok("an interrupted turn (Esc) writes done", d.count == 4 && d[3].event == "Interrupt" && d[3].sig == "done")
  h.claude(claudeEvent(id2, "UserPromptSubmit")); h.claude(claudeEvent(id2, "Notification", ["notification_type": "idle_prompt"]))
  d = h.drops()
  ok("on an older Claude Code the idle notification ends a turn that was interrupted", d.count == 6 && d[5].sig == "idle" && get(p.sessions.appendingPathComponent("claude.\(id2)"))!.hasPrefix("done "))

  // sub agents
  h.clearInbox()
  let id3 = "33333333-aaaa-4bbb-8ccc-000000000003"
  h.claude(claudeEvent(id3, "UserPromptSubmit")); h.claude(claudeEvent(id3, "Stop"))
  h.claude(claudeEvent(id3, "PreToolUse", ["agent_id": "agent-7", "agent_type": "Explore"]))
  h.claude(claudeEvent(id3, "PostToolUse", ["agent_id": "agent-7", "agent_type": "Explore"]))
  ok("a background sub agent's tools after the turn ended write nothing (the chat stays done)", h.drops().count == 2)
  h.claude(claudeEvent(id3, "PermissionRequest", ["agent_id": "agent-7"]))
  h.claude(claudeEvent(id3, "PostToolUse", ["agent_id": "agent-7"]))
  d = h.drops()
  ok("a sub agent's permission question is need, and its answer puts the chat back where it was", d.count == 4 && d[2].sig == "need" && d[3].sig == "working" && d[3].sub
     && get(p.sessions.appendingPathComponent("claude.\(id3)"))!.hasPrefix("done done\n"))

  // what is never shown, and what is refused
  h.clearInbox()
  let sdk = Hook(p, ["CLAUDE_CODE_ENTRYPOINT": "sdk-cli"])
  sdk.claude(claudeEvent("44444444-aaaa-4bbb-8ccc-000000000004", "UserPromptSubmit"))
  ok("a chat a program runs by itself (claude -p) writes nothing", h.drops().isEmpty)
  let orcaChat = Hook(p, ["CLAUDE_CODE_ENTRYPOINT": "sdk-ts", "ORCA_AGENT_SESSION_ID": "0a0a0a0a-1111-4222-8333-444444444444", "ORCA_TERMINAL_HANDLE": "structworker_abc", "__CFBundleIdentifier": "com.stablyai.orca",
                          "ORCA_AGENT_HOOK_TOKEN": "SECRET-TOKEN"])
  orcaChat.claude(claudeEvent("55555555-aaaa-4bbb-8ccc-000000000005", "UserPromptSubmit"))
  d = h.drops()
  ok("a chat inside Orca is kept, with Orca's own id for it and nothing else of Orca's", d.count == 1 && d[0].orca == "0a0a0a0a-1111-4222-8333-444444444444" && d[0].handle == "structworker_abc" && d[0].host == "com.stablyai.orca"
     && !everything(p.home).contains("SECRET-TOKEN"))
  h.clearInbox()
  let aliasID = "aaaaaaa1-aaaa-4bbb-8ccc-000000000001"
  h.claude(claudeEvent(aliasID, "UserPromptSubmit"))
  orcaChat.claude(claudeEvent(aliasID, "PreToolUse"))
  d = h.drops()
  ok("a fresh Orca mark is written even when the cached event state did not change",
     d.count == 2 && d[1].orca == "0a0a0a0a-1111-4222-8333-444444444444" && d[1].sig == "working")
  h.clearInbox()
  h.claude(claudeEvent("../../etc/passwd", "UserPromptSubmit"))
  h.claude(claudeEvent("has space", "UserPromptSubmit"))
  h.claude("{not json")
  h.claude("")
  h.claude(claudeEvent("66666666-aaaa-4bbb-8ccc-000000000006", "SubagentStop"))
  ok("an id that is not an id, broken input and events Master does not use write nothing", h.drops().isEmpty && ((try? fm.contentsOfDirectory(atPath: p.sessions.path)) ?? []).allSatisfy { $0.hasPrefix("claude.") && !$0.contains("/") })
  let evil = Hook(p, ["__CFBundleIdentifier": "com.evil\"; rm -rf /", "TERM_PROGRAM": "x y"])
  evil.claude(claudeEvent("77777777-aaaa-4bbb-8ccc-000000000007", "UserPromptSubmit", cwd: "/tmp/a\nb\tc"))
  d = h.drops()
  ok("an odd environment or a folder with a line break cannot break the file", d.count == 1 && d[0].host.isEmpty && d[0].term.isEmpty && d[0].cwd == "/tmp/abc")

  // a chat started from inside another chat (an AI running `claude -p` in its shell): never shown, never mixed up with the outer one
  let fake = p.home.appendingPathComponent("bin/claude")
  try! fm.createDirectory(at: fake.deletingLastPathComponent(), withIntermediateDirectories: true)
  try! fm.createSymbolicLink(at: fake, withDestinationURL: URL(fileURLWithPath: "/bin/bash"))   // a process that ps calls claude (the real claude is a link too)
  let nestedId = "88888888-aaaa-4bbb-8ccc-000000000008", soloId = "99999999-aaaa-4bbb-8ccc-000000000009"
  func viaClaude(_ id: String, _ event: String, levels: Int, _ more: [String: Any] = [:]) {
    let fixture = p.home.appendingPathComponent("fixture-\(UUID().uuidString).json")
    put(fixture, claudeEvent(id, event, more))
    var cmd = "/bin/sh '\(p.hook.path)' claude < '\(fixture.path)'; :"
    for _ in 1..<levels { cmd = "'\(fake.path)' -c \(OrbitFeedCore.shQuote(cmd)); :" }
    var env = orcaChat.env; env["CLAUDE_CODE_ENTRYPOINT"] = "cli"
    detached([fake.path, "-c", cmd], env: env)
    try? fm.removeItem(at: fixture)
  }
  h.clearInbox()
  viaClaude(soloId, "UserPromptSubmit", levels: 1)
  d = h.drops()
  ok("a chat whose process is Claude Code with no other chat above it: written, with that process as its pid", d.count == 1 && d[0].id == soloId && d[0].pid != ProcessInfo.processInfo.processIdentifier && d[0].pid > 1)
  h.clearInbox()
  viaClaude(nestedId, "SessionStart", levels: 2, ["source": "startup"]); viaClaude(nestedId, "UserPromptSubmit", levels: 2); viaClaude(nestedId, "Stop", levels: 2)
  ok("a chat started from inside another chat writes nothing, though it carries the outer chat's Orca id", h.drops().isEmpty && get(p.sessions.appendingPathComponent("claude.\(nestedId)"))?.hasPrefix("skip") == true)
  viaClaude(nestedId, "SessionEnd", levels: 2, ["reason": "other"])
  ok("and leaves nothing behind when it ends", h.drops().isEmpty && !fm.fileExists(atPath: p.sessions.appendingPathComponent("claude.\(nestedId)").path))
  h.clearInbox()

  // the Dynamic Orb is off (no inbox): the script writes nothing at all
  let p2 = tempHome()
  try! fm.createDirectory(at: p2.dir, withIntermediateDirectories: true)
  try! Data(OrbitFeedCore.hookScript().utf8).write(to: p2.hook)
  let off = Hook(p2)
  ok("with the Dynamic Orb off (no inbox) the script writes nothing and still exits 0", off.claude(claudeEvent(id, "UserPromptSubmit")) == 0 && ((try? fm.contentsOfDirectory(atPath: p2.dir.path)) ?? []) == ["hook.sh"])

  // Codex: Master's script runs first, then the person's own notify program, with exactly what Codex gave
  let spy = p.home.appendingPathComponent("my notify.sh"), spyOut = p.home.appendingPathComponent("spy.txt")
  put(spy, "#!/bin/sh\nfor a in \"$@\"; do printf '%s\\n' \"$a\"; done > '\(spyOut.path)'\nexit 7\n")
  try! fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: spy.path)
  let note = #"{"type":"agent-turn-complete","thread-id":"019a-thread-0001","turn-id":"t1","cwd":"/Users/someone/Projects/api","input-messages":["SECRET-PROMPT-WORDS"],"last-assistant-message":"SECRET-ANSWER-WORDS"}"#
  h.clearInbox()
  let r = (code: detached(["/bin/sh", p.hook.path, "codex-notify", spy.path, "turn-ended", "two words", note], env: h.env), out: "")
  d = h.drops()
  ok("Codex: a completed turn writes done for the thread, with its folder", d.count == 1 && d[0].tool == "codex" && d[0].sig == "done" && d[0].id == "019a-thread-0001" && d[0].cwd == "/Users/someone/Projects/api")
  ok("Codex: the person's own notify program still runs, with its own words and Codex's note unchanged", get(spyOut) == "turn-ended\ntwo words\n\(note)\n" && r.code == 7)
  ok("Codex: nothing of the prompt or the answer is written by Master", !everything(p.inbox).contains("SECRET") && !everything(p.sessions).contains("SECRET"))
  try? fm.removeItem(at: spyOut)
  h.clearInbox()
  ok("Codex: with no notify program of the person's, the script just notes the turn", detached(["/bin/sh", p.hook.path, "codex-notify", note], env: h.env) == 0 && h.drops().count == 1 && !fm.fileExists(atPath: spyOut.path))
  h.clearInbox()
  detached(["/bin/sh", p.hook.path, "codex-notify", spy.path, "turn-ended", #"{"type":"something-else","thread-id":"019a-thread-0002"}"#], env: h.env)
  ok("Codex: another kind of note writes nothing, and their program still runs", h.drops().isEmpty && fm.fileExists(atPath: spyOut.path))
  ok("an unknown first word does nothing", sh([p.hook.path, "gemini"], stdin: "{}", env: h.env).code == 0)
}

// ---------- the state machine (contract O4) ----------
func drop(_ id: String, _ event: String, _ t: Double, sub: Bool = false, _ f: (inout Drop) -> Void = { _ in }) -> Drop {
  var d = Drop()
  d.tool = "claude"; d.id = id; d.event = event; d.at = at(t); d.sub = sub; d.cwd = "/Users/someone/Projects/shop-site"; d.host = "com.apple.Terminal"; d.tty = "ttys004"; d.pid = 4242
  switch event {
  case "SessionStart": d.sig = "start"; d.source = "startup"
  case "UserPromptSubmit", "PreToolUse", "PostToolUse": d.sig = "working"
  case "PermissionRequest": d.sig = "need"
  case "AskUserQuestion": d.event = "PreToolUse"; d.sig = "need"; d.ask = true
  case "Notification": d.sig = "need"; d.ntype = "permission_prompt"
  case "Idle": d.event = "Notification"; d.sig = "idle"; d.ntype = "idle_prompt"
  case "Stop", "StopFailure", "Interrupt": d.sig = "done"
  case "SessionEnd": d.sig = "closed"; d.reason = "prompt_input_exit"
  default: d.sig = ""
  }
  f(&d)
  return d
}
func states(_ b: OrbBook, _ t: Double) -> [String] { b.chats(now: at(t)).map { $0.state.rawValue } }

do {
  var b = OrbBook()
  b.apply(drop("s1", "SessionStart", 0), now: at(0))
  ok("a chat that was only opened is not on the orb yet", b.chats(now: at(0)).isEmpty)
  ok("the first prompt puts it on the orb, working", b.apply(drop("s1", "UserPromptSubmit", 1), now: at(1)) && states(b, 1) == ["working"])
  let c = b.chats(now: at(1))[0]
  ok("with no title of its own and no Orca, its name is its folder plus chat, never a prompt", c.title == "shop-site chat" && c.folder == "shop-site" && c.source == .claude && c.id == "claude:s1")
  b.apply(drop("s1", "PreToolUse", 2), now: at(2)); b.apply(drop("s1", "PostToolUse", 3), now: at(3))
  ok("more tools while working: still working, since the prompt", states(b, 3) == ["working"] && b.chats(now: at(3))[0].since == at(1) && b.chats(now: at(3))[0].updated == at(3))
  ok("permission then approve: need", b.apply(drop("s1", "PermissionRequest", 4), now: at(4)) && states(b, 4) == ["need"])
  ok("since is when the state began", b.chats(now: at(4))[0].since == at(4))
  ok("the notification that follows is still need, nothing new", !b.apply(drop("s1", "Notification", 5), now: at(5)) || states(b, 5) == ["need"])
  ok("permission then approve: the tool finishing is working again", b.apply(drop("s1", "PostToolUse", 6), now: at(6)) && states(b, 6) == ["working"])
  ok("AskUserQuestion: need", b.apply(drop("s1", "AskUserQuestion", 7), now: at(7)) && states(b, 7) == ["need"])
  ok("the answer: working", b.apply(drop("s1", "PostToolUse", 8), now: at(8)) && states(b, 8) == ["working"])
  ok("Stop: done", b.apply(drop("s1", "Stop", 9), now: at(9)) && states(b, 9) == ["done"])
  b.apply(drop("s1", "UserPromptSubmit", 10), now: at(10))
  ok("StopFailure: done", b.apply(drop("s1", "StopFailure", 11), now: at(11)) && states(b, 11) == ["done"])
  b.apply(drop("s1", "UserPromptSubmit", 12), now: at(12))
  ok("an interrupted turn: Interrupt is done", b.apply(drop("s1", "Interrupt", 13), now: at(13)) && states(b, 13) == ["done"])
  b.apply(drop("s1", "UserPromptSubmit", 14), now: at(14))
  ok("an interrupted turn on an older Claude Code: the idle notification is done", b.apply(drop("s1", "Idle", 80), now: at(80)) && states(b, 80) == ["done"])
  ok("an idle notification on a chat that needs an answer changes nothing", { var x = b; x.apply(drop("s1", "PermissionRequest", 81), now: at(81)); return !x.apply(drop("s1", "Idle", 150), now: at(150)) && states(x, 150) == ["need"] }())
  // sub agents
  ok("sub agents ignored: a background sub agent's tools do not make a finished chat working", !b.apply(drop("s1", "PreToolUse", 82, sub: true), now: at(82)) && states(b, 82) == ["done"])
  b.apply(drop("s1", "PermissionRequest", 83, sub: true), now: at(83))
  ok("a sub agent's permission question is need", states(b, 83) == ["need"])
  b.apply(drop("s1", "PostToolUse", 84, sub: true), now: at(84))
  ok("and its answer puts the chat back to done, where it was", states(b, 84) == ["done"])
  b.apply(drop("s1", "UserPromptSubmit", 85), now: at(85))
  b.apply(drop("s1", "PermissionRequest", 86, sub: true), now: at(86)); b.apply(drop("s1", "PostToolUse", 87, sub: true), now: at(87))
  ok("or back to working when it was working", states(b, 87) == ["working"])
  // SessionEnd
  ok("SessionEnd: closed, off the orb and into History", b.apply(drop("s1", "SessionEnd", 90), now: at(90)) && b.chats(now: at(90)).isEmpty && b.history().count == 1)
  let h = b.history()[0]
  ok("History keeps the name, the last state and when it closed", h.title == "shop-site chat" && h.state == .working && h.updated == at(90) && h.id == "claude:s1" && h.folder == "shop-site")
  ok("a late event for a closed chat that says closed again changes nothing", !b.apply(drop("s1", "SessionEnd", 91), now: at(91)) && b.history().count == 1)
  ok("Reopen for an ended Claude Code chat: a new Terminal window in its folder", b.reopen("claude:s1", now: at(95)) == .resume(agent: "claude", sessionId: "s1", cwd: "/Users/someone/Projects/shop-site"))
  ok("the row stays in History until the chat really reports", b.history().count == 1)
  b.apply(drop("s1", "SessionStart", 100) { $0.source = "resume"; $0.pid = 5151 }, now: at(100))
  ok("claude --resume reports: back on the orb, waiting, and out of History", states(b, 100) == ["done"] && b.history().isEmpty && b.rec("claude:s1")?.pid == 5151)
  // a chat that never showed leaves no trace
  b.apply(drop("s9", "SessionStart", 101), now: at(101)); b.apply(drop("s9", "SessionEnd", 102), now: at(102))
  ok("a chat opened and closed with no turn leaves nothing in History", b.history().isEmpty)
  // the process ends without a word
  b.apply(drop("s2", "UserPromptSubmit", 110) { $0.pid = 6001 }, now: at(110))
  ok("two chats", b.chats(now: at(110)).count == 2)
  ok("a process that ends without SessionEnd (a closed window, a crash) closes its chat", b.processEnded(6001, now: at(111)) && b.chats(now: at(111)).count == 1 && b.history().first?.id == "claude:s2")
  ok("the processes to watch are the chats' own", b.pids == [5151])
}

// /clear starts a different Claude session even in the same process.
do {
  for startFirst in [false, true] {
    var book = OrbBook()
    book.apply(drop("old", "UserPromptSubmit", 0) { $0.title = "Named by hand" }, now: at(0))
    let end = drop("old", "SessionEnd", 2) { $0.reason = "clear" }
    let start = drop("new", "SessionStart", 2) { $0.source = "clear" }
    for event in (startFirst ? [start, end] : [end, start]) { book.apply(event, now: at(2)) }
    book.apply(drop("new", "UserPromptSubmit", 3), now: at(3))
    book.apply(drop("old", "Stop", 4), now: at(4))
    ok("Claude clear keeps two identities in either event order", book.chats(now: at(4)).map(\.id) == ["claude:new"]
       && book.history().map(\.id) == ["claude:old"] && book.history().first?.title == "Named by hand")
  }
}

// Orca: its own list, one row for a chat both report, Orca's title wins
func orcaJSON(_ agents: [[String: Any]], truncated: Bool = false) -> Data {
  try! JSONSerialization.data(withJSONObject: ["id": "x", "ok": true, "result": ["agents": agents, "truncated": truncated, "hostScope": ["hostIds": ["local"]]], "_meta": ["runtimeId": "r"]])
}
func agent(_ id: String, _ kind: String, _ agent: String, _ state: String, _ title: String, _ t: Double, pane: String? = nil) -> [String: Any] {
  ["orcaSessionId": id, "kind": kind, "agent": agent, "state": state, "worktreeId": "w::/Users/someone", "workspace": "main", "repo": "shop", "hostId": "local",
   "paneKey": pane ?? "structured-agent-session-\(id):1", "title": title, "lastAssistantMessage": "SECRET-ANSWER-WORDS from Orca", "updatedAt": (T0.timeIntervalSince1970 + t) * 1000]
}
do {
  let raw = orcaJSON([agent("o1", "chat", "claude", "working", "Landing page redesign", 0), agent("o2", "chat", "codex", "blocked", "Fix sync bug", 0),
                      agent("o3", "chat", "codex", "waiting", "Research pricing", 0), agent("o4", "terminal", "gemini", "done", "Write proposal", 0, pane: "tab1:pane2"),
                      agent("old", "chat", "codex", "done", "Weeks ago", -90000)])
  let parsed = OrbitFeedCore.parseOrcaList(raw)!
  ok("Orca's list is read, whole", parsed.agents.count == 5 && parsed.whole)
  ok("privacy: each agent's last message is dropped while Orca's answer is read", !String(describing: parsed.agents).contains("SECRET") && Mirror(reflecting: parsed.agents[0]).children.allSatisfy { $0.label != "lastAssistantMessage" })
  ok("not Orca's answer: nothing", OrbitFeedCore.parseOrcaList(Data("{\"ok\":false}".utf8)) == nil && OrbitFeedCore.parseOrcaList(Data("oops".utf8)) == nil)
  var b = OrbBook()
  ok("Orca's chats show", b.applyOrca(parsed.agents, now: at(1)))
  let cs = b.chats(now: at(1))
  ok("states per the contract: working, blocked is need, waiting and done are done", cs.map { $0.state } == [.working, .need, .done, .done])
  ok("titles are Orca's; sources say the tool (another agent is Orca's)", cs.map { $0.title } == ["Landing page redesign", "Fix sync bug", "Research pricing", "Write proposal"] && cs.map { $0.source } == [.claude, .codex, .codex, .orca])
  ok("a finished chat Orca still lists from long ago is not on the orb and not in History", b.rec("orca:old") == nil && b.history().isEmpty)
  // the same chat reports through the script too
  var d = drop("claude-sid-1", "UserPromptSubmit", 2) { $0.orca = "o1"; $0.host = "com.stablyai.orca"; $0.tty = ""; $0.cwd = "/Users/someone/Projects/landing" }
  b.apply(d, now: at(2))
  ok("Orca merge: the script's report joins Orca's row, one row", b.chats(now: at(2)).count == 4 && b.chats(now: at(2))[0].id == "claude:claude-sid-1")
  ok("Orca merge: Orca's title wins over the folder", b.chats(now: at(2))[0].title == "Landing page redesign" && b.rec("claude:claude-sid-1")?.sessionId == "claude-sid-1" && b.rec("claude:claude-sid-1")?.hooked == true)
  d = drop("claude-sid-1", "PermissionRequest", 3) { $0.orca = "o1" }
  ok("Orca merge: the script is first with a new state", b.apply(d, now: at(3)) && b.chats(now: at(3))[0].state == .need)
  ok("Orca merge: Orca's older word does not undo it", !b.applyOrca(parsed.agents, now: at(3.5)) && b.chats(now: at(3.5))[0].state == .need)
  let later = OrbitFeedCore.parseOrcaList(orcaJSON([agent("o1", "chat", "claude", "working", "Landing page redesign v2", 6), agent("o2", "chat", "codex", "working", "Fix sync bug", 6),
                                                    agent("o3", "chat", "codex", "waiting", "Research pricing", 0)]))!
  ok("Orca merge: Orca's newer word counts (approved inside Orca), and a new title shows", b.applyOrca(later.agents, now: at(7)) && b.chats(now: at(7))[0].state == .working && b.chats(now: at(7))[0].title == "Landing page redesign v2")
  ok("gone from Orca's list: closed, into History", b.chats(now: at(7)).count == 3 && b.history().first?.title == "Write proposal")
  // Close task on a chat only Orca reports (Codex in Orca): what brings it back
  var z = b
  z.close("orca:o3", now: at(7))
  let asks = OrbitFeedCore.parseOrcaList(orcaJSON([agent("o1", "chat", "claude", "working", "Landing page redesign v2", 6), agent("o2", "chat", "codex", "working", "Fix sync bug", 6), agent("o3", "chat", "codex", "blocked", "Research pricing", 20)]))!
  var z1 = z; z1.applyOrca(asks.agents, now: at(21))
  ok("a closed Orca chat that starts to need an answer comes back", z1.chats(now: at(21)).contains { $0.id == "orca:o3" && $0.state == .need })
  let runs = OrbitFeedCore.parseOrcaList(orcaJSON([agent("o1", "chat", "claude", "working", "Landing page redesign v2", 6), agent("o2", "chat", "codex", "working", "Fix sync bug", 6), agent("o3", "chat", "codex", "working", "Research pricing", 20)]))!
  var z2 = z; z2.applyOrca(runs.agents, now: at(21))
  ok("and when a new prompt starts it (done to working)", z2.chats(now: at(21)).contains { $0.id == "orca:o3" && $0.state == .working })
  var z3 = b; z3.close("orca:o2", now: at(7))   // o2 is working when closed
  let ends = OrbitFeedCore.parseOrcaList(orcaJSON([agent("o1", "chat", "claude", "working", "Landing page redesign v2", 6), agent("o2", "chat", "codex", "done", "Fix sync bug", 20), agent("o3", "chat", "codex", "waiting", "Research pricing", 0)]))!
  z3.applyOrca(ends.agents, now: at(21))
  ok("but not when it merely finishes", !z3.chats(now: at(21)).contains { $0.id == "orca:o2" } && z3.history().first { $0.id == "orca:o2" }?.state == .done)
  b.apply(drop("claude-sid-1", "Stop", 8) { $0.orca = "o1"; $0.title = "My own name" }, now: at(8))
  ok("the actual Orca title takes precedence", b.chats(now: at(8))[0].title == "Landing page redesign v2")
  // a chat an AI starts from inside this one inherits its Orca marks: it must never take the row over or close it
  var n = b
  let stateBefore = n.chats(now: at(8))[0].state
  n.apply(drop("nested-sid", "SessionStart", 8.1) { $0.orca = "o1"; $0.pid = 777 }, now: at(8.1))
  n.apply(drop("nested-sid", "UserPromptSubmit", 8.2) { $0.orca = "o1"; $0.pid = 777 }, now: at(8.2))
  n.apply(drop("nested-sid", "Stop", 8.3) { $0.orca = "o1"; $0.pid = 777; $0.title = "Not mine" }, now: at(8.3))
  n.apply(drop("nested-sid", "SessionEnd", 8.4) { $0.orca = "o1"; $0.pid = 777 }, now: at(8.4))
  ok("a chat started from inside an Orca chat never takes its row, its title or its id, and never closes it", n.rec("claude:claude-sid-1")?.sessionId == "claude-sid-1" && n.chats(now: at(9)).count == 3
     && n.chats(now: at(9))[0].state == stateBefore && n.chats(now: at(9))[0].title == "Landing page redesign v2" && n.history().count == b.history().count)
  n.apply(drop("claude-sid-1", "SessionEnd", 9) { $0.orca = "o1"; $0.reason = "clear" }, now: at(9))
  n.apply(drop("claude-sid-2", "SessionStart", 9.1) { $0.orca = "o1"; $0.source = "clear" }, now: at(9.1))
  n.apply(drop("claude-sid-2", "UserPromptSubmit", 9.2) { $0.orca = "o1" }, now: at(9.2))
  n.applyOrca(later.agents, now: at(10))
  ok("Claude clear in Orca archives the old session and gives the new one the live alias",
     n.rec("claude:claude-sid-2")?.orcaId == "o1" && n.chats(now: at(13)).count == 3
     && n.history().contains { $0.id == "claude:claude-sid-1" })
  // a chat inside Orca that the script reports before Orca lists it waits a moment for its name
  var e = OrbBook()
  e.apply(drop("sid-x", "UserPromptSubmit", 0) { $0.orca = "o9"; $0.host = "com.stablyai.orca" }, now: at(0))
  ok("a chat inside Orca waits for Orca's name before it shows", e.chats(now: at(1)).isEmpty && e.expire(now: at(1)).next == at(OrbitFeedCore.orcaGrace))
  ok("and shows with its folder's name if Orca does not answer", e.chats(now: at(4)).count == 1 && e.chats(now: at(4))[0].title == "shop-site chat" && e.chats(now: at(4))[0].id == "claude:sid-x")
  e.applyOrca(OrbitFeedCore.parseOrcaList(orcaJSON([agent("o9", "chat", "claude", "working", "Named by Orca", 0)]))!.agents, now: at(5))
  ok("same row once Orca lists it", e.chats(now: at(5)).count == 1 && e.chats(now: at(5))[0].title == "Named by Orca")
  // a cut list closes nothing; Orca quitting takes its chats off the orb quietly
  ok("a cut list never closes a chat", !e.applyOrca([], whole: false, now: at(6)) && e.chats(now: at(6)).count == 1)
  var q = b
  ok("Orca quit: its chats leave the orb without filling History", q.orcaQuit(now: at(9)) && q.chats(now: at(9)).isEmpty && q.history().count == b.history().count)
  // a terminal agent in Orca: the script knows its pane, Orca its id
  var t = OrbBook()
  t.apply(drop("sid-t", "UserPromptSubmit", 0) { $0.pane = "tab7:pane1"; $0.host = "com.stablyai.orca" }, now: at(0))
  t.applyOrca(OrbitFeedCore.parseOrcaList(orcaJSON([agent("o7", "terminal", "claude", "working", "Terminal agent", 0, pane: "tab7:pane1")]))!.agents, now: at(1))
  ok("a terminal agent in Orca: the pane joins the two reports", t.chats(now: at(1)).count == 1 && t.rec("claude:sid-t")?.orcaId == "o7" && t.chats(now: at(1))[0].title == "Terminal agent")
  ok("it opens through Orca's terminal switch", OrbitFeedCore.openPlan(orcaId: "o7", orcaKind: "terminal", paneKey: "tab7:pane1", host: "com.stablyai.orca", term: "", tty: "ttys009") == .orcaTerminal(orcaId: "o7"))
  ok("a pane-only join keeps the Orca ID provisional (Orca's own report had no pill, so nothing moves)", t.rec("claude:sid-t")?.paneOrca == "o7" && t.takeMigrations().isEmpty)
  t.apply(drop("sid-t", "Stop", 2) { $0.pane = "tab7:pane1"; $0.host = "com.stablyai.orca"; $0.orca = "o7" }, now: at(2))
  ok("the hook's own Orca ID confirms it", t.rec("claude:sid-t")?.paneOrca == "" && t.rec("claude:sid-t")?.orcaId == "o7")
}

// Final review finding 3: a reused pane. Orca last saw chat A there; chat B starts in it within five seconds.
do {
  func list(_ agents: [[String: Any]]) -> [OrbitFeedCore.OrcaAgent] { OrbitFeedCore.parseOrcaList(orcaJSON(agents))!.agents }
  let pane = "tab9:pane1"
  func reused() -> OrbBook {
    var b = OrbBook()
    b.applyOrca(list([agent("pane-a", "terminal", "claude", "done", "Chat A title", 0, pane: pane)]), now: at(0))
    _ = b.takeMigrations()
    b.apply(drop("chat-b", "UserPromptSubmit", 2) { $0.pane = pane; $0.host = "com.stablyai.orca" }, now: at(2))
    return b
  }
  var b = reused()
  ok("reused pane: B's first hook without an Orca ID joins A's branch only provisionally",
     b.chats(now: at(2)).map(\.id) == ["claude:chat-b"] && b.rec("claude:chat-b")?.paneOrca == "pane-a" && b.takeMigrations() == ["orca:pane-a": "claude:chat-b"])
  b.apply(drop("chat-b", "Stop", 4) { $0.pane = pane; $0.host = "com.stablyai.orca"; $0.orca = "pane-b" }, now: at(4))
  let r = b.rec("claude:chat-b")
  ok("B's own Orca ID discards A's: no alias, title or placement of A stays on B",
     r?.orcaId == "pane-b" && r?.orcaAliases == ["pane-b"] && r?.orcaTitle == "" && r?.paneOrca == ""
     && b.takeMigrations() == ["orca:pane-b": "claude:chat-b"])
  b.applyOrca(list([agent("pane-a", "terminal", "claude", "done", "Chat A title", 5, pane: "tab9:pane2"),
                    agent("pane-b", "terminal", "claude", "done", "Chat B title", 5, pane: pane)]), now: at(5))
  ok("A's later Orca report never matches B; each keeps its own title and jump target",
     b.rec("claude:chat-b")?.orcaTitle == "Chat B title" && b.rec("claude:chat-b")?.orcaId == "pane-b"
     && b.rec("orca:pane-a")?.orcaTitle == "Chat A title" && b.chats(now: at(5)).count == 2)
  b.close("claude:chat-b", now: at(6))
  ok("B's History row carries only B's Orca ID", b.row("claude:chat-b")?.orcaId == "pane-b" && b.row("claude:chat-b")?.title == "Chat B title")

  var c = reused()
  c.apply(drop("chat-c", "Stop", 3) { $0.orca = "pane-a"; $0.pid = 5151; $0.tty = "ttys006" }, now: at(3))
  ok("another provider naming A's Orca ID discards B's provisional link; A's placement goes to that provider",
     c.rec("claude:chat-b")?.orcaId == "" && c.rec("claude:chat-b")?.orcaTitle == "" && c.rec("claude:chat-c")?.orcaId == "pane-a"
     && c.takeMigrations() == ["orca:pane-a": "claude:chat-c"])

  var h = reused()
  h.close("claude:chat-b", now: at(3))
  ok("History never keeps a provisional Orca ID or its title", h.row("claude:chat-b")?.orcaId == "" && h.row("claude:chat-b")?.title == "shop-site chat")

  // Final review delta: an Orca only Codex chat A closed into History, then Codex chat B's pane only TurnComplete
  // inside the reuse window must not take A's record, dismissal or History row.
  var d = OrbBook()
  d.applyOrca(list([agent("pane-cx", "terminal", "codex", "done", "Codex A title", 0, pane: pane)]), now: at(0))
  _ = d.takeMigrations()
  d.close("orca:pane-cx", now: at(1))
  let rowBefore = d.row("orca:pane-cx")
  d.apply(drop("thread-b", "TurnComplete", 2) { $0.tool = "codex"; $0.sig = "done"; $0.pane = pane; $0.host = "com.stablyai.orca" }, now: at(2))
  d.apply(drop("thread-b", "TurnComplete", 3) { $0.tool = "codex"; $0.sig = "done"; $0.pane = pane; $0.host = "com.stablyai.orca" }, now: at(3))
  ok("a pane only hook never takes a chat closed into History: its row stays and B is a chat of its own",
     rowBefore != nil && d.row("orca:pane-cx") != nil && d.rec("codex:thread-b")?.orcaId == "" && d.rec("codex:thread-b")?.dismissedAt == nil
     && d.takeMigrations().isEmpty)

  // the same with an Orca poll between B's two turn completions (Astra's confirmation round)
  var e = OrbBook()
  e.applyOrca(list([agent("pane-cx", "terminal", "codex", "done", "Codex A title", 0, pane: pane)]), now: at(0))
  _ = e.takeMigrations()
  e.close("orca:pane-cx", now: at(1))
  e.apply(drop("thread-b", "TurnComplete", 2) { $0.tool = "codex"; $0.sig = "done"; $0.pane = pane; $0.host = "com.stablyai.orca" }, now: at(2))
  e.applyOrca(list([agent("pane-cx", "terminal", "codex", "done", "Codex A title", 2.5, pane: pane)]), now: at(2.5))
  e.apply(drop("thread-b", "TurnComplete", 3) { $0.tool = "codex"; $0.sig = "done"; $0.pane = pane; $0.host = "com.stablyai.orca" }, now: at(3))
  ok("with an Orca poll in between, the closed chat's History row still stays and B stays its own",
     e.row("orca:pane-cx") != nil && e.rec("codex:thread-b")?.orcaId == "" && e.rec("codex:thread-b")?.dismissedAt == nil)

  // Astra's confirmation round 2: three more orders. A saved History row is only ever taken away by a proven identity.
  func reload(_ b: OrbBook) -> OrbBook { var r = OrbBook(); r.loadHistory(b.historyData()); return r }
  func codexB(_ t: Double) -> OrbitFeedCore.Drop { drop("thread-b", "TurnComplete", t) { $0.tool = "codex"; $0.sig = "done"; $0.pane = pane; $0.host = "com.stablyai.orca" } }
  var r1 = OrbBook()
  r1.applyOrca(list([agent("pane-cx", "terminal", "codex", "done", "Codex A title", 0, pane: pane)]), now: at(0))
  r1.close("orca:pane-cx", now: at(1))
  r1 = reload(r1)
  r1.apply(codexB(2), now: at(2))
  r1.applyOrca(list([agent("pane-cx", "terminal", "codex", "done", "Codex A title", 2.5, pane: pane)]), now: at(2.5))
  r1.apply(codexB(3), now: at(3))
  ok("History reloaded, B's pane only turns with A's poll between: A's saved row stays", r1.row("orca:pane-cx") != nil)

  var r2 = OrbBook()
  r2.apply(drop("chat-b2", "Stop", 0) { $0.pane = "tab4:pane2"; $0.host = "com.stablyai.orca" }, now: at(0))
  r2.close("claude:chat-b2", now: at(1))
  r2 = reload(r2)
  r2.applyOrca(list([agent("pane-a2", "terminal", "claude", "done", "Claude A title", 2, pane: "tab4:pane2")]), now: at(2))
  r2.apply(drop("chat-b2", "Stop", 3) { $0.pane = "tab4:pane2"; $0.host = "com.stablyai.orca" }, now: at(3))
  ok("History reloaded, A polled in B's pane, then B's pane only Stop: B's saved row stays", r2.row("claude:chat-b2") != nil)

  var r3 = OrbBook()
  r3.apply(drop("chat-b3", "Stop", 0) { $0.pane = "tab5:pane1"; $0.host = "com.stablyai.orca" }, now: at(0))
  r3.applyOrca(list([agent("pane-a3", "terminal", "claude", "done", "Claude A title", 1, pane: "tab5:pane1")]), now: at(1))
  r3.close("claude:chat-b3", now: at(2))
  r3.applyOrca(list([agent("pane-a3", "terminal", "claude", "working", "Claude A title", 5, pane: "tab5:pane1")]), now: at(5))
  ok("a provisionally joined pill closed, then only A reports working: B's saved row stays", r3.row("claude:chat-b3") != nil)

  var k = reused()
  k.apply(drop("chat-b", "Stop", 4) { $0.pane = pane; $0.orca = "orca_session_id:pane-a" }, now: at(4))
  ok("B's hook naming the same Orca ID confirms the link; A's placement is B's",
     k.rec("claude:chat-b")?.paneOrca == "" && k.rec("claude:chat-b")?.orcaId == "pane-a" && k.takeMigrations() == ["orca:pane-a": "claude:chat-b"])
}

// Regressions from the released Orb: partial lists, both feed orders, and old persisted rows.
do {
  let parsed = OrbitFeedCore.parseOrcaList(orcaJSON([
    ["orcaSessionId": NSNull(), "kind": "terminal"],
    agent("orca_session_id:stable", "chat", "codex", "working", "Orca title", 10),
    agent("distinct", "chat", "codex", "working", "Orca title", 10),
  ]))!
  ok("an Orca terminal without an ID cannot poison the list", parsed.whole && parsed.agents.count == 2)
  for hookFirst in [false, true] {
    var book = OrbBook()
    let hook = drop("thread", "TurnComplete", 11) { $0.tool = "codex"; $0.orca = "orca_session_id:stable"; $0.sig = "done" }
    if hookFirst { book.apply(hook, now: at(11)) }
    book.applyOrca(parsed.agents, now: at(11))
    if !hookFirst { book.apply(hook, now: at(11)) }
    let next = drop("thread", "TurnComplete", 15) { $0.tool = "codex"; $0.orca = "stable"; $0.sig = "done" }
    book.apply(next, now: at(15))
    ok("repeated Codex completion updates the same titled branch in either feed order",
       book.chats(now: at(15)).count == 2 && book.rec("orca:stable")?.state == .done
       && book.rec("orca:distinct")?.state == .working && book.chats(now: at(15)).allSatisfy { $0.title == "Orca title" })
  }
  var resumed = OrbBook()
  for id in ["first-chat", "second-chat"] {
    resumed.apply(drop("same-provider-thread", "TurnComplete", 10) { $0.tool = "codex"; $0.orca = id; $0.sig = "done" }, now: at(14))
  }
  ok("two Orca chats that resume the same Codex provider thread still have distinct primary keys",
     Set(resumed.chats(now: at(14)).map(\.id)) == ["orca:first-chat", "orca:second-chat"])
  var book = OrbBook()
  book.apply(drop("late-mark", "UserPromptSubmit", 1), now: at(1))
  book.applyOrca(OrbitFeedCore.parseOrcaList(orcaJSON([agent("late-orca", "chat", "claude", "working", "Actual title", 2)]))!.agents, now: at(2))
  book.apply(drop("late-mark", "Stop", 3) { $0.orca = "late-orca" }, now: at(3))
  ok("a late exact alias folds both live records and moves the old placement key",
     book.chats(now: at(3)).map(\.id) == ["claude:late-mark"] && book.chats(now: at(3)).first?.title == "Actual title"
     && book.takeMigrations()["orca:late-orca"] == "claude:late-mark")
  book.apply(drop("late-mark", "SessionEnd", 4) { $0.orca = "late-orca" }, now: at(4))
  ok("a hook process ending does not remove a chat Orca still lists", book.chats(now: at(4)).map(\.id) == ["claude:late-mark"])
  book.close("claude:late-mark", now: at(5))
  let current = book.hist[0]
  var old = current
  old.id = "orca:late-orca"; old.sessionId = ""; old.closedAt = at(6)
  var sameTitle = old
  sameTitle.id = "orca:unrelated"; sameTitle.orcaId = "unrelated"
  let encoder = JSONEncoder(); encoder.dateEncodingStrategy = .secondsSince1970
  var restored = OrbBook()
  restored.loadHistory(try! encoder.encode([old, current, sameTitle]))
  ok("restoring History merges proven duplicates and preserves another chat with the same name and folder",
     Set(restored.history().map(\.id)) == ["claude:late-mark", "orca:unrelated"]
     && restored.row("claude:late-mark")?.closedAt == at(6)
     && restored.takeMigrations()["orca:late-orca"] == "claude:late-mark")
}

// Close task, folding away by itself, History's cap, a restart
do {
  var b = OrbBook()
  b.apply(drop("k1", "UserPromptSubmit", 0), now: at(0)); b.apply(drop("k2", "UserPromptSubmit", 0) { $0.pid = 4343; $0.tty = "ttys005" }, now: at(0))
  ok("Close task: off the orb, into History, nothing is stopped", b.close("claude:k1", now: at(5)) && b.chats(now: at(5)).map { $0.id } == ["claude:k2"] && b.history().first?.id == "claude:k1" && b.rec("claude:k1") != nil)
  ok("Close task again and again does nothing more", !b.close("claude:k1", now: at(5.5)) && !b.close("claude:nope", now: at(5.5)) && b.history().count == 1)
  ok("a closed chat that carries on working stays closed", !b.apply(drop("k1", "PostToolUse", 6), now: at(6)) && b.chats(now: at(6)).count == 1)
  b.apply(drop("k1", "Stop", 7), now: at(7))
  ok("its row in History follows its state", b.history().first?.state == .done && b.chats(now: at(7)).count == 1)
  ok("Reopen while it still runs: straight back, the same as a click", b.reopen("claude:k1", now: at(8)) == .focus(id: "claude:k1") && b.chats(now: at(8)).count == 2 && b.history().isEmpty)
  b.close("claude:k1", now: at(9))
  ok("a new prompt in a closed chat brings it back by itself", b.apply(drop("k1", "UserPromptSubmit", 10), now: at(10)) && b.chats(now: at(10)).count == 2 && b.history().isEmpty)
  // closed while it works, then it needs an answer: it comes back (a question must not wait unseen)
  b.close("claude:k1", now: at(11))
  b.apply(drop("k1", "PostToolUse", 12), now: at(12))
  ok("a closed chat that starts to need an answer comes back by itself", b.apply(drop("k1", "PermissionRequest", 13), now: at(13)) && b.chats(now: at(13)).count == 2 && b.history().isEmpty)
  b.close("claude:k1", now: at(14))
  ok("closed while it already needs an answer: it stays closed, the answer and the end of the turn do not bring it back",
     !b.apply(drop("k1", "Notification", 15), now: at(15)) && b.apply(drop("k1", "PostToolUse", 16), now: at(16)) && b.chats(now: at(16)).count == 1 && b.history().first?.state == .working)
  b.apply(drop("k1", "Stop", 17), now: at(17))
  ok("its row in History shows it done", b.chats(now: at(17)).count == 1 && b.history().first?.state == .done)
  b.apply(drop("k1", "UserPromptSubmit", 18), now: at(18))
  // done and left alone
  b.apply(drop("k1", "Stop", 20), now: at(20))
  let ex = b.expire(now: at(30))
  ok("a finished chat says when it will fold away", !ex.changed && ex.next == at(20 + OrbitFeedCore.doneKeep))
  ok("Q4: done chats fold into History after 60 minutes untouched", OrbitFeedCore.doneKeep == 60 * 60 && !b.expire(now: at(20 + 59 * 60)).changed)
  let ex2 = b.expire(now: at(21 + OrbitFeedCore.doneKeep))
  ok("left alone that long it folds into History by itself; a working chat never does", ex2.changed && b.chats(now: at(21 + OrbitFeedCore.doneKeep)).map { $0.id } == ["claude:k2"] && b.history().first?.id == "claude:k1")
  ok("and comes back when it runs again", b.apply(drop("k1", "UserPromptSubmit", 5000), now: at(5000)) && b.chats(now: at(5000)).count == 2)
  b.apply(drop("k1", "PermissionRequest", 5001), now: at(5001))
  ok("a chat that needs an answer never folds away", !b.expire(now: at(90000)).changed && b.chats(now: at(90000)).contains { $0.state == .need })
  // History's cap
  var c = OrbBook()
  for i in 0..<60 { c.apply(drop("h\(i)", "UserPromptSubmit", Double(i)) { $0.pid = Int32(7000 + i) }, now: at(Double(i))); c.apply(drop("h\(i)", "SessionEnd", Double(i) + 0.5), now: at(Double(i) + 0.5)) }
  ok("History cap 50, newest first", c.history().count == 50 && c.history().first?.id == "claude:h59" && c.history().last?.id == "claude:h10")
  // History as a file, and a restart
  let data = c.historyData()
  let text = String(decoding: data, as: UTF8.self)
  ok("History's file holds names, states and folders, nothing else", text.contains("\"title\":\"shop-site chat\"") && text.contains("\"cwd\":\"\\/Users\\/someone\\/Projects\\/shop-site\"") && !text.contains("SECRET"))
  var r = OrbBook(); r.loadHistory(data)
  ok("History survives a restart", r.history().map { $0.id } == c.history().map { $0.id })
  var s = OrbBook()
  s.apply(drop("m1", "UserPromptSubmit", 0), now: at(0)); s.apply(drop("m1", "Stop", 1), now: at(1)); s.close("claude:m1", now: at(2))
  var s2 = OrbBook(); s2.loadHistory(s.historyData())
  s2.apply(drop("m1", "Stop", 1), now: at(50))   // Master started again and reads the chat's last event from its file
  ok("after a restart a chat that was closed by hand is still closed", s2.chats(now: at(50)).isEmpty && s2.history().count == 1 && s2.reopen("claude:m1", now: at(51)) == .focus(id: "claude:m1"))
  var s3 = OrbBook(); s3.loadHistory(s.historyData())
  s3.apply(drop("m1", "UserPromptSubmit", 60), now: at(60))
  ok("unless it ran again since", s3.chats(now: at(60)).count == 1 && s3.history().isEmpty)
  ok("a broken History file is ignored", { var x = OrbBook(); x.loadHistory(Data("nope".utf8)); return x.history().isEmpty }())
}

// the chat in front, typing and the draft dot (contract O8)
do {
  var b = OrbBook()
  b.apply(drop("t1", "UserPromptSubmit", 0), now: at(0)); b.apply(drop("t2", "UserPromptSubmit", 0) { $0.pid = 4343 }, now: at(0)); b.apply(drop("t1", "Stop", 1), now: at(1))
  ok("no chat is in front until one is", b.chats(now: at(1)).allSatisfy { !$0.active && !$0.draft && $0.typingAt == nil })
  ok("the chat in front is marked", b.setActive("claude:t1", now: at(2)) && b.chats(now: at(2)).map { $0.active } == [true, false])
  ok("nothing in front keeps the last one", !b.setActive(nil, now: at(3)) && b.chats(now: at(3))[0].active)
  ok("keys typed into a chat: typing now", b.typed("claude:t1", keys: 1, now: at(4)) && b.chats(now: at(4))[0].typingAt == at(4) && !b.chats(now: at(4))[0].draft)
  b.typed("claude:t1", keys: 4, now: at(5))
  ok("a few keys are a draft", b.chats(now: at(5))[0].draft)
  ok("typing in another chat moves the glow, the draft stays behind", b.typed("claude:t2", keys: 1, now: at(6)) && b.chats(now: at(6)).map { $0.active } == [false, true] && b.chats(now: at(6))[0].draft)
  ok("sending the prompt clears the draft", b.apply(drop("t1", "UserPromptSubmit", 7), now: at(7)) && !b.chats(now: at(7))[0].draft)
  b.typed("claude:t1", keys: 9, now: at(8)); b.apply(drop("t1", "Stop", 9), now: at(9))
  ok("Stop starts the count again", !b.chats(now: at(9))[0].draft)
  b.apply(drop("t1", "PermissionRequest", 10), now: at(10)); b.typed("claude:t1", keys: 5, now: at(11))
  ok("keys that answer a question are not a draft", !b.chats(now: at(11))[0].draft && b.chats(now: at(11))[0].typingAt == at(11))
  b.typed("claude:t2", keys: 5, now: at(12)); b.apply(drop("t2", "SessionEnd", 13), now: at(13))
  ok("SessionEnd clears everything of the chat", b.chats(now: at(13)).count == 1 && b.history().first.map { !$0.draft } == true)
  ok("keys for a chat that is not on the orb count for nothing", !b.typed("claude:nope", keys: 3, now: at(14)))
}

// parseDrop refuses what the script would never write
do {
  ok("a file that is not the script's is refused", OrbitFeedCore.parseDrop("hello") == nil && OrbitFeedCore.parseDrop("{\"tool\":\"gemini\",\"id\":\"a\",\"sig\":\"done\"}") == nil
     && OrbitFeedCore.parseDrop("{\"tool\":\"claude\",\"id\":\"../x\",\"sig\":\"done\"}") == nil && OrbitFeedCore.parseDrop("{\"tool\":\"claude\",\"id\":\"a\",\"sig\":\"explode\"}") == nil)
  let d = OrbitFeedCore.parseDrop("{\"tool\":\"claude\",\"id\":\"a\",\"sig\":\"done\",\"event\":\"Stop\",\"host\":\"com.1password.1password\",\"cwd\":\"relative/path\",\"tty\":\"evil;tty\",\"pid\":1,\"title\":\"A\\nB\",\"at\":1800000000}")!
  ok("1Password and Signal are dropped at the first read; a path that is not whole, an odd tty and pid 1 too", d.host.isEmpty && d.cwd.isEmpty && d.tty.isEmpty && d.pid == 0 && d.title == "A B")
  ok("the same match as Protected.swift", OrbitFeedCore.protected("com.agilebits.onepassword7") && OrbitFeedCore.protected("org.whispersystems.signal-desktop") && !OrbitFeedCore.protected("com.apple.Terminal"))
}

// ---------- names ----------
do {
  ok("title order: Orca's, then its own, then the folder", OrbitFeedCore.title(custom: "Mine", orca: "Orca's", cwd: "/a/proj", agent: "claude") == "Orca's"
     && OrbitFeedCore.title(custom: "", orca: "Orca's", cwd: "/a/proj", agent: "claude") == "Orca's" && OrbitFeedCore.title(custom: "", orca: "", cwd: "/a/proj", agent: "claude") == "proj chat")
  ok("a title that is only an id is never shown", OrbitFeedCore.title(custom: "0f3a9c2e-1b2c-4d5e-8f90-123456789abc", orca: "", cwd: "/a/proj", agent: "claude") == "proj chat")
  ok("a worktree gives its project's folder; no folder gives the tool's name", OrbitFeedCore.title(custom: "", orca: "", cwd: "/Users/x/Projects/shop/.claude/worktrees/dazzling-taussig-91586f", agent: "claude") == "shop chat"
     && OrbitFeedCore.title(custom: "", orca: "", cwd: "", agent: "claude") == "Claude chat" && OrbitFeedCore.title(custom: "", orca: "", cwd: "", agent: "codex") == "Codex chat")
  // 1.88 orbfix, the developer's wording rule: every terminal is the CLI
  ok("app names", OrbitFeedCore.appName(host: "com.apple.Terminal", orca: false) == "CLI" && OrbitFeedCore.appName(host: "com.googlecode.iterm2", orca: false) == "CLI"
     && OrbitFeedCore.appName(host: "x", orca: true) == "Orca" && OrbitFeedCore.appName(host: "com.anthropic.claudefordesktop", orca: false) == "Claude" && OrbitFeedCore.appName(host: "", orca: false, term: "ghostty") == "CLI")
  ok("tool names", OrbitFeedCore.agentName("claude") == "Claude Code" && OrbitFeedCore.agentName("codex") == "Codex" && OrbitFeedCore.agentName("gemini") == "Gemini")
  for (n, s) in [OrbitFeedCore.hookScript(), OrbitInstaller.codexComment, OrbitInstaller.codexKept].enumerated() {
    ok("no em or en dashes in what Master writes into other tools' files (\(n + 1) of 3)", !s.contains("\u{2013}") && !s.contains("\u{2014}"))
  }
}

// ---------- where a click goes, and the launch fallback's quoting (contract O10) ----------
do {
  typealias C = OrbitFeedCore
  ok("a Claude Code chat in Terminal opens by its tty", C.openPlan(orcaId: "", orcaKind: "", paneKey: "", host: C.terminalBundle, term: "Apple_Terminal", tty: "ttys004") == .terminalTab(tty: "ttys004"))
  ok("iTerm the same", C.openPlan(orcaId: "", orcaKind: "", paneKey: "", host: C.itermBundle, term: "iTerm.app", tty: "ttys011") == .itermTab(tty: "ttys011"))
  ok("an Orca chat brings Orca forward", C.openPlan(orcaId: "o1", orcaKind: "chat", paneKey: "", host: C.orcaBundle, term: "", tty: "") == .orcaChat)
  ok("another terminal or the Claude app comes forward", C.openPlan(orcaId: "", orcaKind: "", paneKey: "", host: "com.mitchellh.ghostty", term: "ghostty", tty: "ttys002") == .app(bundle: "com.mitchellh.ghostty")
     && C.openPlan(orcaId: "", orcaKind: "", paneKey: "", host: C.claudeAppBundle, term: "", tty: "") == .app(bundle: C.claudeAppBundle))
  ok("nothing known: the launch fallback", C.openPlan(orcaId: "", orcaKind: "", paneKey: "", host: "", term: "", tty: "") == .nowhere)
  ok("1Password or Signal is never an app to bring forward", C.openPlan(orcaId: "", orcaKind: "", paneKey: "", host: "com.1password.1password", term: "", tty: "") == .nowhere)
  ok("the focus scripts only take a tty", C.terminalFocusScript(tty: "ttys004")!.contains("is \"/dev/ttys004\"") && C.terminalFocusScript(tty: "x\" & (do shell script \"id\") & \"") == nil && C.itermFocusScript(tty: "../x") == nil)
  let shown = Data(#"{"ok":true,"result":{"orcaSessionId":"o7","kind":"terminal","places":[{"kind":"terminal","paneKey":"t:p"},{"kind":"chat","terminalHandle":"term_wrong"}]}}"#.utf8)
  let places = C.orcaTerminalPlaces(shown, session: "o7") ?? []
  ok("Orca agent show returns only terminal places for the requested session", places == [.init(handle: "", pane: "t:p")]
     && C.orcaTerminalPlaces(shown, session: "other") == nil)
  let listed = Data(#"{"ok":true,"result":{"terminals":[{"handle":"term_actual","tabId":"t","leafId":"p","connected":true},{"handle":"structworker_fake","tabId":"t","leafId":"p","connected":true},{"handle":"term_other","tabId":"t","leafId":"q","connected":true},{"handle":"term_asleep","tabId":"t","leafId":"p","connected":false}]}}"#.utf8)
  ok("a real live terminal handle is joined by exact tab and leaf", C.orcaTerminalHandles(listed, places: places) == ["term_actual"])
  let succeeded = Data(#"{"ok":true,"result":{"focus":{"handle":"term_actual","tabId":"t","navigated":true}}}"#.utf8)
  let superseded = Data(#"{"ok":true,"result":{"focus":{"handle":"term_actual","tabId":"t","navigated":false}}}"#.utf8)
  ok("Orca must confirm navigation to the requested handle before Master claims selection",
     C.orcaTerminalSwitched(succeeded, handle: "term_actual") && !C.orcaTerminalSwitched(succeeded, handle: "term_other")
     && !C.orcaTerminalSwitched(superseded, handle: "term_actual")
     && !C.orcaTerminalSwitched(Data(#"{"ok":true}"#.utf8), handle: "term_actual"))
  // the folder names nobody should have but somebody does
  let root = fm.temporaryDirectory.appendingPathComponent("orbit-quote-\(UUID().uuidString)").resolvingSymlinksInPath()
  let names = ["plain", "with space", "it's", "say \"hi\"", "cash $HOME $(whoami) `id`", "back\\slash", "semi;colon && echo no", "tab\tand 'both' \"kinds\" $x", "-dash first", "émoji 🚀 ünïcode"]
  for n in names {
    let dir = root.appendingPathComponent(n)
    try! fm.createDirectory(at: dir, withIntermediateDirectories: true)
    let cmd = C.resumeCommand(agent: "claude", sessionId: "11111111-aaaa-4bbb-8ccc-000000000001", cwd: dir.path, cwdExists: true)!
    ok("the command ends with the resume (\(n.prefix(12)))", cmd.hasSuffix(" && claude --resume 11111111-aaaa-4bbb-8ccc-000000000001"))
    // the same shell line with pwd in place of claude really lands in that folder
    let probe = cmd.replacingOccurrences(of: " && claude --resume 11111111-aaaa-4bbb-8ccc-000000000001", with: " && pwd -P")
    let r = sh(["-c", probe], env: ["PATH": "/usr/bin:/bin", "HOME": "/nonexistent"])
    let real = realpath(dir.path, nil).map { p -> String in defer { free(p) }; return String(cString: p) } ?? dir.path
    ok("safe quoting: the shell lands in the folder (\(n.prefix(12)))", r.code == 0 && r.out == real + "\n", r.out)
    // and the AppleScript literal gives the same command back (osascript only evaluates a string here: no app is told anything)
    let lit = sh(["-e", "return \(C.asQuote(cmd))"], env: ["PATH": "/usr/bin:/bin"], exe: "/usr/bin/osascript")
    ok("safe quoting: AppleScript hands Terminal exactly that command (\(n.prefix(12)))", lit.code == 0 && lit.out == cmd + "\n", lit.out)
    ok("one do script, nothing else", C.launchScript(command: cmd).components(separatedBy: "do script").count == 2 && C.launchScript(command: cmd).contains("do script \(C.asQuote(cmd))"))
  }
  try? fm.removeItem(at: root)
  // Gate 2 (Astra 5): no script brings its app forward by itself; Master's own activate step does, after its check
  ok("Astra 5 the tab and launch scripts never activate on their own", !C.launchScript(command: "claude --resume abc-1").contains("activate")
     && !C.terminalFocusScript(tty: "ttys004")!.contains("activate") && !C.itermFocusScript(tty: "ttys004")!.contains("activate"))
  ok("a folder that is gone: the chat is resumed without cd", C.resumeCommand(agent: "claude", sessionId: "abc-1", cwd: "/gone", cwdExists: false) == "claude --resume abc-1")
  ok("Codex resumes its own way", C.resumeCommand(agent: "codex", sessionId: "019a-thread", cwd: "/tmp", cwdExists: true) == "cd '/tmp' && codex resume 019a-thread")
  ok("an id that is not an id never reaches a shell", C.resumeCommand(agent: "claude", sessionId: "x; rm -rf ~", cwd: "/tmp", cwdExists: true) == nil && C.resumeCommand(agent: "claude", sessionId: "", cwd: "/tmp", cwdExists: true) == nil
     && C.resumeCommand(agent: "gemini", sessionId: "abc", cwd: "/tmp", cwdExists: true) == nil)
  ok("a folder name with a line break is never typed into Terminal", C.resumeCommand(agent: "claude", sessionId: "abc-1", cwd: "/tmp/a\nrm -rf x", cwdExists: true) == "claude --resume abc-1")
}

// ---------- switching on and off: Claude Code's settings with Orca's hooks and the person's own ----------
let ORCA_CMD = "if [ -z \"${HOME-}\" ]; then case \"${OSTYPE-}\" in msys*|cygwin*|win32*) printf '{}\\n'; fi; fi; /bin/sh \"$HOME/.orca/agent-hooks/claude-hook.sh\""
func orcaGroup(_ matcher: String?, timeout: Int = 10, async: Bool = false) -> [String: Any] {
  var h: [String: Any] = ["type": "command", "command": ORCA_CMD, "timeout": timeout]
  if async { h["async"] = true }
  var g: [String: Any] = ["hooks": [h]]
  if let matcher { g["matcher"] = matcher }
  return g
}
let SETTINGS: [String: Any] = [
  "model": "opus", "theme": "dark", "env": ["FOO": "bar"], "permissions": ["allow": ["Bash(ls)"], "deny": ["Read(~/Private/**)"]],
  "statusLine": ["type": "command", "command": "~/.claude/statusline.sh"],
  "hooks": [
    "PreToolUse": [["matcher": "*", "hooks": [["type": "command", "command": "/Users/someone/.claude/hooks/check-command.sh"]]], orcaGroup("*")],
    "Stop": [["hooks": [["type": "command", "command": "/opt/homebrew/bin/node /Users/someone/.claude/hooks/on-stop.mjs", "timeout": 10]]], orcaGroup(nil)],
    "SessionStart": [orcaGroup(nil)], "UserPromptSubmit": [orcaGroup(nil, async: true)], "StopFailure": [orcaGroup(nil)], "SubagentStart": [orcaGroup(nil)], "SubagentStop": [orcaGroup(nil)],
    "PostToolUse": [orcaGroup("*")], "PostToolUseFailure": [orcaGroup("*")], "PermissionRequest": [orcaGroup("*", timeout: 130)], "SessionEnd": [orcaGroup(nil)], "PostToolBatch": [orcaGroup(nil)],
  ],
]
func settingsText(_ o: [String: Any]) -> String { String(decoding: try! JSONSerialization.data(withJSONObject: o, options: [.prettyPrinted]), as: UTF8.self) }
func groups(_ url: URL, _ event: String) -> [[String: Any]] { ((obj(url)?["hooks"] as? [String: Any])?[event] as? [[String: Any]]) ?? [] }
func commands(_ url: URL, _ event: String) -> [String] { groups(url, event).flatMap { ($0["hooks"] as? [[String: Any]] ?? []).compactMap { $0["command"] as? String } } }

do {
  let p = tempHome(), i = OrbitInstaller(p: p)
  ok("no ~/.claude: Claude Code is not on this Mac, nothing is written", i.installClaude(interrupt: true) == .nothing && !fm.fileExists(atPath: p.claudeSettings.path))
  let before = settingsText(SETTINGS)
  put(p.claudeSettings, before)
  try! fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: p.claudeSettings.path)
  let was = obj(p.claudeSettings)!
  try! i.ensureScript()
  ok("the Dynamic Orb's hooks go in", i.installClaude(interrupt: true) == .done && i.claudeOn())
  ok("a backup of the file exactly as it was sits beside it", get(URL(fileURLWithPath: p.claudeSettings.path + ".ps-backup")) == before)
  ok("the file keeps its permissions", ((try? fm.attributesOfItem(atPath: p.claudeSettings.path))?[.posixPermissions] as? Int) == 0o600)
  let events = OrbitFeedCore.claudeEvents + ["Interrupt"]
  ok("the nine events of the contract, and Interrupt", OrbitFeedCore.claudeEvents == ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PermissionRequest", "Notification", "Stop", "StopFailure", "SessionEnd"])
  for ev in events {
    let mine = groups(p.claudeSettings, ev).flatMap { $0["hooks"] as? [[String: Any]] ?? [] }.filter { ($0["command"] as? String ?? "").contains("/Library/PS/orbit/hook.sh") }
    ok("\(ev): one line of Master's, async with a short timeout", mine.count == 1 && mine[0]["async"] as? Bool == true && mine[0]["timeout"] as? Int == 5 && mine[0]["type"] as? String == "command"
       && (mine[0]["command"] as? String) == "/bin/sh '\(p.hook.path)' claude")
  }
  let after = obj(p.claudeSettings)!
  ok("everything else in the settings is kept", ["model", "theme", "env", "permissions", "statusLine"].allSatisfy { same(after[$0], was[$0]) })
  // 1.88 orbfix: Master's group now goes in FRONT of each list as whole lines of its own (Claude Code runs an event's hooks
  // side by side, so the place changes nothing); the person's own keep their order among themselves
  ok("The developer's own hooks are still there, in their own order", commands(p.claudeSettings, "PreToolUse").filter { !$0.contains("/Library/PS/orbit/") }.first == "/Users/someone/.claude/hooks/check-command.sh"
     && commands(p.claudeSettings, "Stop").filter { !$0.contains("/Library/PS/orbit/") }.first == "/opt/homebrew/bin/node /Users/someone/.claude/hooks/on-stop.mjs")
  ok("Orca's hook entries are all still there, untouched", (was["hooks"] as! [String: Any]).allSatisfy { ev, v in
    let orig = v as! [[String: Any]]
    return orig.allSatisfy { g in groups(p.claudeSettings, ev).contains { same($0, g) } } })
  ok("events only Orca uses are not touched at all", same((after["hooks"] as! NSDictionary)["SubagentStart"], (was["hooks"] as! NSDictionary)["SubagentStart"]) && same((after["hooks"] as! NSDictionary)["PostToolBatch"], (was["hooks"] as! NSDictionary)["PostToolBatch"]))
  let once = get(p.claudeSettings)
  ok("switching on twice changes nothing", i.installClaude(interrupt: true) == .done && get(p.claudeSettings) == once)
  // an update: an older Master wrote a line of another shape; the new one replaces it, nothing doubles
  var old = SETTINGS
  var hooks = old["hooks"] as! [String: Any]
  hooks["Stop"] = (hooks["Stop"] as! [[String: Any]]) + [["hooks": [["type": "command", "command": "/bin/sh '\(p.hook.path)' claude", "timeout": 60]]]]
  hooks["SubagentStop"] = (hooks["SubagentStop"] as! [[String: Any]]) + [["hooks": [["type": "command", "command": "/bin/sh '\(p.hook.path)' claude"]]]]
  old["hooks"] = hooks
  put(p.claudeSettings, settingsText(old))
  ok("an update replaces Master's older lines, nothing doubles and none is left on an event Master no longer uses", i.installClaude(interrupt: true) == .done
     && commands(p.claudeSettings, "Stop").filter { $0.contains("/Library/PS/orbit/") }.count == 1 && commands(p.claudeSettings, "SubagentStop").allSatisfy { !$0.contains("/Library/PS/orbit/") })
  // Interrupt only where Claude Code has it
  ok("Interrupt is left out for a Claude Code that is known to be older", i.installClaude(interrupt: false) == .done && groups(p.claudeSettings, "Interrupt").isEmpty && i.claudeOn())
  ok("version rule", OrbitFeedCore.wantsInterrupt(claudeVersion: "2.1.341 (Claude Code)") && OrbitFeedCore.wantsInterrupt(claudeVersion: "2.1.335") && !OrbitFeedCore.wantsInterrupt(claudeVersion: "2.1.334 (Claude Code)")
     && !OrbitFeedCore.wantsInterrupt(claudeVersion: "1.0.98") && OrbitFeedCore.wantsInterrupt(claudeVersion: "3.0.0") && OrbitFeedCore.wantsInterrupt(claudeVersion: nil) && OrbitFeedCore.wantsInterrupt(claudeVersion: "no idea"))
  // off
  put(p.claudeSettings, before)
  _ = i.installClaude(interrupt: true)
  ok("Off takes the lines out", i.uninstallClaude() == .done && !i.claudeOn())
  ok("Off leaves the settings exactly as they were: Orca's and the developer's hooks all preserved", same(obj(p.claudeSettings), was))
  ok("Off twice does nothing", i.uninstallClaude() == .nothing)
  i.removeScript()
  ok("Off removes the script, its inbox and Master's folder when nothing else is in it", !fm.fileExists(atPath: p.hook.path) && !fm.fileExists(atPath: p.dir.path) && !fm.fileExists(atPath: p.home.appendingPathComponent("Library/PS").path))
  // settings Master cannot read are left alone
  put(p.claudeSettings, "{ // my notes\n  \"model\": \"opus\"\n}")
  if case .refused(let why) = i.installClaude(interrupt: true) { ok("settings Master cannot read are left alone, and it says so", get(p.claudeSettings) == "{ // my notes\n  \"model\": \"opus\"\n}" && why == "Master could not read ~/.claude/settings.json, so it left it alone.") }
  else { ok("settings Master cannot read are left alone", false) }
  // no settings file yet: Master makes one, and takes it away again
  try! fm.removeItem(at: p.claudeSettings)
  try! i.ensureScript()
  ok("no settings file: Master makes one", i.installClaude(interrupt: true) == .done && i.claudeOn())
  ok("and removes the file it made when nothing else is in it", i.uninstallClaude() == .done && !fm.fileExists(atPath: p.claudeSettings.path))
}

// AI chat finished cards and the Dynamic Orb in the same settings: each takes out only its own
do {
  let p = tempHome(), i = OrbitInstaller(p: p), a = AiInstaller(p: AiPaths(home: p.home))
  put(p.claudeSettings, settingsText(["model": "opus"]))
  try! i.ensureScript()
  ok("AI chat finished cards on", a.install(.claude) == .done(nil))
  ok("the Dynamic Orb on beside it", i.installClaude(interrupt: true) == .done && a.how(.claude) == "hook" && i.claudeOn())
  ok("both lines on Stop", commands(p.claudeSettings, "Stop").count == 2)
  ok("the Dynamic Orb off leaves the card's line", i.uninstallClaude() == .done && a.how(.claude) == "hook" && !i.claudeOn() && commands(p.claudeSettings, "Stop").count == 1)
  _ = i.installClaude(interrupt: true)
  ok("the card off leaves the Dynamic Orb's lines", a.uninstall(.claude) == .done(nil) && i.claudeOn() && a.how(.claude) == nil && commands(p.claudeSettings, "Stop").count == 1)
  ok("the card's own check never mistakes the Dynamic Orb's line for its own", !AiDoneCore.hasOurs(obj(p.claudeSettings) as! [String: Any], AiDoneCore.shape(.claude, paths: AiPaths(home: p.home))))
}

// ---------- Codex: the notify line, chained ----------
do {
  let p = tempHome(), i = OrbitInstaller(p: p)
  ok("no ~/.codex: nothing is written", i.installCodex() == .nothing && !fm.fileExists(atPath: p.codexConfig.path))
  let own = "notify = [\"/Users/someone/.codex/computer-use/Codex Computer Use.app/Contents/MacOS/SkyComputerUseClient\", \"turn-ended\"]"
  let toml = "# my Codex setup\nmodel = \"gpt-6\"\n\(own)\napproval_policy = \"on-request\"\n\n[projects.\"/Users/someone/shop\"]\ntrust_level = \"trusted\"\nnotify = [\"not\", \"top level\"]\n"
  put(p.codexConfig, toml)
  ok("their own notify is read", OrbitInstaller.codexNotify(toml) == .theirs(line: 2, args: ["/Users/someone/.codex/computer-use/Codex Computer Use.app/Contents/MacOS/SkyComputerUseClient", "turn-ended"]))
  ok("the Dynamic Orb's notify goes in", i.installCodex() == .done && i.codexOn())
  let out = get(p.codexConfig)!
  let lines = out.components(separatedBy: "\n")
  ok("in the same place, their own line kept in a comment and chained after Master's script", lines[2] == OrbitInstaller.codexComment && lines[3] == OrbitInstaller.codexKept + own
     && lines[4] == "notify = [\"/bin/sh\", \"\(p.hook.path)\", \"codex-notify\", \"/Users/someone/.codex/computer-use/Codex Computer Use.app/Contents/MacOS/SkyComputerUseClient\", \"turn-ended\"]")
  ok("the rest of the file is as it was, the table's own notify included", lines[0] == "# my Codex setup" && lines[1] == "model = \"gpt-6\"" && lines[5] == "approval_policy = \"on-request\"" && out.hasSuffix("notify = [\"not\", \"top level\"]\n"))
  ok("a backup of the file as it was sits beside it", get(URL(fileURLWithPath: p.codexConfig.path + ".ps-backup")) == toml)
  ok("switching on twice changes nothing", i.installCodex() == .done && get(p.codexConfig) == out)
  ok("AI chat finished cards still see a notify that is not theirs (and use Codex hooks, as before)", AiDoneCore.codexNotify(out) == .theirs)
  ok("Off puts their own line back exactly", i.uninstallCodex() == .done && get(p.codexConfig) == toml && !i.codexOn())
  ok("Off twice does nothing", i.uninstallCodex() == .nothing)
  // no notify at all
  let plain = "model = \"gpt-6\"\n\n[tui]\nnotifications = true\n"
  put(p.codexConfig, plain)
  ok("no notify: Master's goes at the top", i.installCodex() == .done && get(p.codexConfig) == OrbitInstaller.codexComment + "\nnotify = [\"/bin/sh\", \"\(p.hook.path)\", \"codex-notify\"]\n\n" + plain)
  ok("and Off leaves the file as it was", i.uninstallCodex() == .done && get(p.codexConfig) == plain)
  // single quotes, a trailing comment
  put(p.codexConfig, "notify = ['/usr/local/bin/my notify', 'a\"b']  # mine\n")
  ok("single quoted strings and a comment after are read and chained", i.installCodex() == .done && get(p.codexConfig)!.contains("\"codex-notify\", \"/usr/local/bin/my notify\", \"a\\\"b\"]"))
  ok("and come back exactly", i.uninstallCodex() == .done && get(p.codexConfig) == "notify = ['/usr/local/bin/my notify', 'a\"b']  # mine\n")
  // a notify Master cannot read is left alone
  let multi = "notify = [\n  \"a\",\n  \"b\"\n]\n"
  put(p.codexConfig, multi)
  if case .refused(let why) = i.installCodex() { ok("a notify over several lines is left alone, and Master says so", get(p.codexConfig) == multi && why == "Master could not read the notify line in ~/.codex/config.toml, so it left it alone.") }
  else { ok("a notify over several lines is left alone", false) }
  ok("only a one line list of strings counts", OrbitInstaller.tomlStrings("[\"a\", 'b c' ]") == ["a", "b c"] && OrbitInstaller.tomlStrings("[\"a\", 3]") == nil && OrbitInstaller.tomlStrings("\"a\"") == nil
     && OrbitInstaller.tomlStrings("[\"a\" \"b\"]") == nil && OrbitInstaller.tomlStrings("[\"unterminated]") == nil && OrbitInstaller.tomlStrings("[]") == [])
  // AI chat finished cards' own notify: chained like anyone's, and if that feature takes the line away Master cleans up after itself
  let a = AiInstaller(p: AiPaths(home: p.home))
  put(p.codexConfig, plain)
  ok("the card's own notify is on", a.install(.codex) == .done(nil) && a.how(.codex) == "notify")
  ok("the Dynamic Orb chains it", i.installCodex() == .done && i.codexOn() && a.how(.codex) == "notify")
  ok("the card off takes the line; the Dynamic Orb then starts clean with no leftovers", a.uninstall(.codex) == .done(nil) && i.installCodex() == .done && i.codexOn()
     && get(p.codexConfig)!.components(separatedBy: OrbitInstaller.codexComment).count == 2 && !get(p.codexConfig)!.contains(OrbitInstaller.codexKept))
  ok("and Off leaves no line of Master's", i.uninstallCodex() == .done && !get(p.codexConfig)!.contains("Library/PS/orbit") && !get(p.codexConfig)!.contains(OrbitInstaller.codexComment))
  // the chained line really runs the person's program (the script test above ran it by hand; this is the line Master writes)
  let spy = p.home.appendingPathComponent("spy.sh"), spyOut = p.home.appendingPathComponent("spy.out")
  put(spy, "#!/bin/sh\nprintf '%s|' \"$@\" > '\(spyOut.path)'\n")
  try! fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: spy.path)
  put(p.codexConfig, "notify = [\"\(spy.path)\", \"turn-ended\"]\n")
  try! i.ensureScript()
  _ = i.installCodex()
  if case .ours = OrbitInstaller.codexNotify(get(p.codexConfig)!) {} else { ok("installed", false) }
  let line = get(p.codexConfig)!.components(separatedBy: "\n").first { $0.hasPrefix("notify") }!
  let argv = OrbitInstaller.tomlStrings(String(line.dropFirst("notify = ".count)))!
  let payload = #"{"type":"agent-turn-complete","thread-id":"019a-thread-0009","cwd":"/tmp"}"#
  detached(argv + [payload], env: ["HOME": p.home.path, "PATH": "/usr/bin:/bin"])
  ok("the line Master writes runs Master's script and then their program with Codex's note", get(spyOut) == "turn-ended|\(payload)|" && ((try? fm.contentsOfDirectory(atPath: p.inbox.path)) ?? []).filter { $0.hasSuffix(".drop") }.count == 1)
}

// ---------- The developer's Q1 (1.88 orbfix): On, Off and On again, byte for byte, in a temp home ----------
// Fixture files written the way Claude Code and a person write them (not through JSONSerialization), so a re-render
// would show. Off must leave every line Master did not add exactly as it was, also after the person edited the file.
let CC_SETTINGS = """
{
  "model": "opus",
  "env": {
    "FOO": "bar \\"quoted\\" caf\\u00e9 /path"
  },
  "permissions": {
    "allow": [
      "Bash(ls)"
    ],
    "deny": [
      "Read(~/Private/**)"
    ]
  },
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "*",
        "hooks": [
          {
            "type": "command",
            "command": "/Users/someone/.claude/hooks/check-command.sh"
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "/opt/homebrew/bin/node /Users/someone/.claude/hooks/on-stop.mjs",
            "timeout": 10
          }
        ]
      },
      {
        "hooks": [
          {
            "type": "command",
            "command": "/bin/sh \\"$HOME/.orca/agent-hooks/claude-hook.sh\\"",
            "timeout": 10
          }
        ]
      }
    ]
  },
  "statusLine": {
    "type": "command",
    "command": "~/.claude/statusline.sh"
  },
  "alwaysThinkingEnabled": true,
  "feedbackSurveyRate": 0.0
}

"""
/// The lines of `a` with one occurrence of each of `b`'s lines taken out in order: what is left is what was added.
func linesOnlyAdded(_ before: String, _ after: String) -> Bool {
  let a = after.components(separatedBy: "\n"), b = before.components(separatedBy: "\n")
  var j = 0
  for line in a where j < b.count && line == b[j] { j += 1 }
  return j == b.count
}
func masterLinesOnly(_ before: String, _ after: String, _ p: OrbitPaths) -> Bool {
  // every line in `after` that is not one of the person's lines (in order) is a line of Master's group or event list
  let a = after.components(separatedBy: "\n"), b = before.components(separatedBy: "\n")
  var j = 0
  var extra: [String] = []
  for line in a { if j < b.count && line == b[j] { j += 1 } else { extra.append(line.trimmingCharacters(in: .whitespaces)) } }
  let allowed: Set<String> = Set(["{", "},", "}", "]", "],", "[", "\"hooks\": [", "{\"hooks\": [", "\"type\": \"command\",", "\"timeout\": 5,", "\"async\": true", "\"hooks\": {",
                              "\"command\": \(OrbJSONText.quote(p.claudeCommand)),"]).union(OrbitFeedCore.claudeEvents.map { "\"\($0)\": [" } + ["\"Interrupt\": ["])
  return j == b.count && extra.allSatisfy { allowed.contains($0) }
}
do {
  let p = tempHome(), i = OrbitInstaller(p: p)
  put(p.claudeSettings, CC_SETTINGS)
  try! i.ensureScript()
  ok("Q1 add: the hooks go into a file written as Claude Code writes it", i.installClaude(interrupt: true) == .done && i.claudeOn())
  let on1 = get(p.claudeSettings)!
  ok("Q1 add: not one of the person's lines changed, Master only added whole lines of its own", linesOnlyAdded(CC_SETTINGS, on1) && masterLinesOnly(CC_SETTINGS, on1, p), on1)
  ok("Q1 add: written in the file's own style (two spaces, \": \", keys in its own order)", on1.hasPrefix("{\n  \"model\": \"opus\",") && on1.contains("      {\n        \"hooks\": [\n          {\n            \"type\": \"command\",\n            \"command\": ")
     && !on1.contains("\" : "))
  ok("Q1 add: the settings mean exactly the structural answer (ten events, each once)", NSDictionary(dictionary: AiDoneCore.parseObject(on1)!).isEqual(to: OrbitInstaller.wanted(AiDoneCore.parseObject(CC_SETTINGS)!, events: OrbitFeedCore.claudeEvents + ["Interrupt"], entry: ["type": "command", "command": p.claudeCommand, "timeout": 5, "async": true])))
  ok("Q1 add is idempotent: On again writes nothing, byte for byte", i.installClaude(interrupt: true) == .done && get(p.claudeSettings) == on1)
  ok("Q1 remove: Off gives the file back byte for byte", i.uninstallClaude() == .done && get(p.claudeSettings) == CC_SETTINGS)
  ok("Q1 remove is idempotent: Off again changes nothing", i.uninstallClaude() == .nothing && get(p.claudeSettings) == CC_SETTINGS)
  ok("Q1 re-add: On again gives exactly the same file as the first On", i.installClaude(interrupt: true) == .done && get(p.claudeSettings) == on1)
  // the person edits the file while the Dynamic Orb is on: a value, a new key at the end, their own new hook on Stop
  // (after Master's), a new event of their own, and a new line inside Orca's group
  func edit(_ t: String) -> String {
    t.replacingOccurrences(of: "\"model\": \"opus\"", with: "\"model\": \"sonnet\"")
     .replacingOccurrences(of: "  \"feedbackSurveyRate\": 0.0\n}", with: "  \"feedbackSurveyRate\": 0.0,\n  \"includeCoAuthoredBy\": false\n}")
     .replacingOccurrences(of: "            \"command\": \"/bin/sh \\\"$HOME/.orca/agent-hooks/claude-hook.sh\\\"\",\n            \"timeout\": 10\n          }\n        ]\n      }\n    ]",
                           with: "            \"command\": \"/bin/sh \\\"$HOME/.orca/agent-hooks/claude-hook.sh\\\"\",\n            \"timeout\": 10\n          }\n        ]\n      },\n      {\n        \"hooks\": [\n          {\n            \"type\": \"command\",\n            \"command\": \"say done\"\n          }\n        ]\n      }\n    ],\n    \"Elicitation\": [\n      {\n        \"hooks\": [\n          {\n            \"type\": \"command\",\n            \"command\": \"echo mine\"\n          }\n        ]\n      }\n    ]")
  }
  let edited = edit(get(p.claudeSettings)!)
  ok("Q1 the edit applies (fixture check)", edited != on1 && edited.contains("say done") && edited.contains("Elicitation") && edited.contains("sonnet") && AiDoneCore.parseObject(edited) != nil, edited)
  put(p.claudeSettings, edited)
  ok("Q1 edited in between: still on, and On again writes nothing", i.claudeOn() && i.installClaude(interrupt: true) == .done && get(p.claudeSettings) == edited)
  ok("Q1 edited in between: Off takes out only Master's lines and keeps every edit, byte for byte", i.uninstallClaude() == .done && get(p.claudeSettings) == edit(CC_SETTINGS), get(p.claudeSettings) ?? "")
  ok("Q1 edited in between: On again, then Off again, gives the edited file back byte for byte", i.installClaude(interrupt: true) == .done && linesOnlyAdded(edit(CC_SETTINGS), get(p.claudeSettings)!)
     && i.uninstallClaude() == .done && get(p.claudeSettings) == edit(CC_SETTINGS))
  // an older Master line inside a group of the person's own (shape Master never writes now): only that one entry goes
  let shared = "{\n  \"hooks\": {\n    \"Stop\": [\n      {\n        \"hooks\": [\n          {\n            \"type\": \"command\",\n            \"command\": \"say hi\"\n          },\n          {\n            \"type\": \"command\",\n            \"command\": \"/bin/sh '\(p.hook.path)' claude\"\n          }\n        ]\n      }\n    ]\n  }\n}\n"
  put(p.claudeSettings, shared)
  ok("Q1 Master's entry inside someone's group: Off takes out only that entry and its comma", i.uninstallClaude() == .done
     && get(p.claudeSettings) == "{\n  \"hooks\": {\n    \"Stop\": [\n      {\n        \"hooks\": [\n          {\n            \"type\": \"command\",\n            \"command\": \"say hi\"\n          }\n        ]\n      }\n    ]\n  }\n}\n", get(p.claudeSettings) ?? "")
  // other styles: four spaces, tabs, " : " (JSONSerialization's), one line, an empty object, a file with no hooks key
  for (name, text) in [("four spaces", "{\n    \"model\": \"opus\",\n    \"hooks\": {\n        \"Stop\": [\n            {\n                \"hooks\": [\n                    {\n                        \"type\": \"command\",\n                        \"command\": \"say hi\"\n                    }\n                ]\n            }\n        ]\n    }\n}\n"),
                       ("tabs", "{\n\t\"model\": \"opus\"\n}"),
                       ("space colon space", settingsText(["model": "opus", "hooks": ["Stop": [["hooks": [["type": "command", "command": "say hi"]]]]]])),
                       ("one line", "{\"model\":\"opus\",\"hooks\":{\"Stop\":[{\"hooks\":[{\"type\":\"command\",\"command\":\"say hi\"}]}]}}"),
                       ("empty object", "{}\n"), ("empty object, no line end", "{}"), ("only hooks, empty", "{\n  \"hooks\": {}\n}\n"),
                       ("unicode and escapes", "{\n  \"title\": \"\u{1F680} na\\u00efve \\\\ \\/ \\t\",\n  \"n\": [1, 2.50, -3e2, null, false]\n}\n")] {
    put(p.claudeSettings, text)
    let was = AiDoneCore.parseObject(text)!
    ok("Q1 \(name): On adds only lines of Master's", i.installClaude(interrupt: true) == .done && i.claudeOn() && (linesOnlyAdded(text, get(p.claudeSettings)!) || name == "one line" || name.contains("empty")), get(p.claudeSettings) ?? "")
    if name == "one line" { ok("Q1 one line: stays one line", !get(p.claudeSettings)!.contains("\n") && get(p.claudeSettings)!.hasPrefix("{\"model\":\"opus\",\"hooks\":{")) }
    if name == "four spaces" { ok("Q1 four spaces: Master's lines use four too", get(p.claudeSettings)!.contains("\n        \"SessionStart\": [\n            {\n                \"hooks\": [\n                    {\n                        \"type\": \"command\",")) }
    if name == "tabs" { ok("Q1 tabs: Master's lines use tabs too", get(p.claudeSettings)!.contains("\n\t\"hooks\": {\n\t\t\"SessionStart\": [\n\t\t\t{\n\t\t\t\t\"hooks\": [")) }
    if name == "space colon space" { ok("Q1 \" : \": Master's lines use it too", get(p.claudeSettings)!.contains("\"type\" : \"command\"")) }
    let on = get(p.claudeSettings)!
    ok("Q1 \(name): idempotent", i.installClaude(interrupt: true) == .done && get(p.claudeSettings) == on)
    let off = i.uninstallClaude()
    // Gate 2 (Astra 3): an empty container that was there before stays too, so every fixture comes back exactly
    ok("Q1 \(name): Off gives it back byte for byte", off == .done && get(p.claudeSettings) == text, get(p.claudeSettings) ?? "")
    ok("Q1 \(name): and it still means what it meant", NSDictionary(dictionary: AiDoneCore.parseObject(get(p.claudeSettings))!).isEqual(to: was))
    ok("Q1 \(name): On again, the same as the first On", i.installClaude(interrupt: true) == .done && get(p.claudeSettings) == on)
    _ = i.uninstallClaude()
  }
  // the text edit refuses what it cannot do safely; the file is then still written right (the structural way)
  ok("Q1 a key twice: the text edit stands back", OrbJSONText.removing("{\"hooks\":{},\"hooks\":{}}", marker: OrbitFeedCore.marker) == nil && OrbJSONText.parse(Array("{\"a\":1,}".utf8)) == nil
     && OrbJSONText.parse(Array("[1 2]".utf8)) == nil && OrbJSONText.parse(Array("{\"a\":\"\\u00e9\\ud83d\\ude80\"}".utf8))?.children.first?.string == "\u{e9}\u{1F680}")
}

// Codex: add, remove, re-add, byte for byte, with edits in between
do {
  let p = tempHome(), i = OrbitInstaller(p: p)
  try! fm.createDirectory(at: p.codexDir, withIntermediateDirectories: true)
  let own = "notify = [\"/Users/someone/bin/ding\", \"turn-ended\"]"
  let toml = "# mine\nmodel = \"gpt-6\"\n\(own)\n\n[tui]\nnotifications = true\n"
  put(p.codexConfig, toml)
  ok("Q1 Codex add: chained in place", i.installCodex() == .done && i.codexOn())
  let on1 = get(p.codexConfig)!
  ok("Q1 Codex add: every other line kept", linesOnlyAdded(toml.replacingOccurrences(of: own + "\n", with: ""), on1))
  ok("Q1 Codex add is idempotent", i.installCodex() == .done && get(p.codexConfig) == on1)
  ok("Q1 Codex remove: their notify line back, the file byte for byte", i.uninstallCodex() == .done && get(p.codexConfig) == toml)
  ok("Q1 Codex remove is idempotent", i.uninstallCodex() == .nothing && get(p.codexConfig) == toml)
  ok("Q1 Codex re-add: the same as the first", i.installCodex() == .done && get(p.codexConfig) == on1)
  let edited = on1.replacingOccurrences(of: "model = \"gpt-6\"", with: "model = \"gpt-7\"\nmodel_reasoning_effort = \"high\"") + "[projects.\"/x\"]\ntrust_level = \"trusted\"\n"
  put(p.codexConfig, edited)
  ok("Q1 Codex edited in between: Off keeps every edit and puts their notify back", i.uninstallCodex() == .done
     && get(p.codexConfig) == toml.replacingOccurrences(of: "model = \"gpt-6\"", with: "model = \"gpt-7\"\nmodel_reasoning_effort = \"high\"") + "[projects.\"/x\"]\ntrust_level = \"trusted\"\n", get(p.codexConfig) ?? "")
  // a file that starts with a blank line and has no notify (before 1.88 orbfix, Off took that blank line away)
  for text in ["\n# starts blank\nmodel = \"gpt-6\"\n", "model = \"gpt-6\"", "\n\n", "[tui]\nx = 1\n"] {
    put(p.codexConfig, text)
    ok("Q1 Codex no notify \(text.debugDescription): add, idempotent, remove byte for byte, re-add the same", i.installCodex() == .done && { let a = get(p.codexConfig)!; return i.installCodex() == .done && get(p.codexConfig) == a
      && i.uninstallCodex() == .done && get(p.codexConfig) == text && i.installCodex() == .done && get(p.codexConfig) == a }(), get(p.codexConfig) ?? "")
    _ = i.uninstallCodex()
  }
}

// ---------- Launch in CLI (the developer's addition, 1.88 orbfix): a command nothing can be put into ----------
do {
  let L = OrbLaunch.self
  let good = "0f8d2c1e-5b7a-4c3e-9d21-6a7b8c9d0e1f"
  ok("LC: a real session id passes, Codex's too", L.validId(good) && L.validId("019a2b3c-thread_7") && L.validId("a"))
  let hostileIds = ["", "x; rm -rf ~", "$(id)", "`id`", "--resume", "-rf", "a b", "a\nb", "a\tb", "\u{fc}ber", "../x", "a|b", "a&b", "a>b", "a'b", "a\"b", "a$b", "a\\b",
                    String(repeating: "a", count: 65), "_lead", "x\u{0}y", "\u{FF41}"]
  ok("LC: every hostile id is refused (\(hostileIds.count) of them), so no command is ever built from one", hostileIds.allSatisfy { !L.validId($0) && L.command(agent: "claude", sessionId: $0, cwd: "/tmp") == nil })
  ok("LC: only Claude Code and Codex", L.command(agent: "gemini", sessionId: good, cwd: "/tmp") == nil && L.command(agent: "orca", sessionId: good, cwd: "/tmp") == nil)
  ok("LC: the exact command: the folder in single quotes, then the resume", L.command(agent: "claude", sessionId: good, cwd: "/Users/someone/Projects/shop site") == "cd '/Users/someone/Projects/shop site' && claude --resume \(good)"
     && L.command(agent: "codex", sessionId: "019a-t", cwd: "/tmp/x") == "cd '/tmp/x' && codex resume 019a-t")
  ok("LC: a folder that is not a plain absolute path is never typed (no cd at all)", L.command(agent: "claude", sessionId: good, cwd: "relative/x") == "claude --resume \(good)"
     && L.command(agent: "claude", sessionId: good, cwd: "/tmp/a\nrm -rf ~") == "claude --resume \(good)" && L.command(agent: "claude", sessionId: good, cwd: "/tmp/a\rb") == "claude --resume \(good)"
     && L.command(agent: "claude", sessionId: good, cwd: "/tmp/a\u{0}b") == "claude --resume \(good)" && L.command(agent: "claude", sessionId: good, cwd: "") == "claude --resume \(good)")
  // the commands run for real in /bin/sh with a fake claude that writes down where it ran and what it got: hostile folders
  let root = fm.temporaryDirectory.appendingPathComponent("orbit-launch-\(UUID().uuidString)").resolvingSymlinksInPath()
  let bin = root.appendingPathComponent("bin"), out = root.appendingPathComponent("out.txt"), pwned = root.appendingPathComponent("pwned")
  try! fm.createDirectory(at: bin, withIntermediateDirectories: true)
  put(bin.appendingPathComponent("claude"), "#!/bin/sh\nprintf '%s\\n' \"$PWD\" > '\(out.path)'\nfor a in \"$@\"; do printf '[%s]' \"$a\" >> '\(out.path)'; done\n")
  try! fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: bin.appendingPathComponent("claude").path)
  let folders = ["x'; touch \(pwned.path); echo '", "$(touch \(pwned.path))", "`touch \(pwned.path)`", "a\"b\" && touch \(pwned.path) #", "semi; touch \(pwned.path)", "it's \\ back", "-n", "space and\ttab", "\u{1F680} ok"]
  var landed = 0
  for f in folders {
    let dir = root.appendingPathComponent("f").appendingPathComponent(f)
    try! fm.createDirectory(at: dir, withIntermediateDirectories: true)
    let cmd = L.command(agent: "claude", sessionId: good, cwd: dir.path)!
    try? fm.removeItem(at: out)
    let pr = Process(); pr.executableURL = URL(fileURLWithPath: "/bin/sh"); pr.arguments = ["-c", cmd]
    pr.environment = ["PATH": bin.path + ":/usr/bin:/bin", "HOME": root.path]
    try! pr.run(); pr.waitUntilExit()
    let got = get(out) ?? ""
    if got == dir.path + "\n[--resume][\(good)]" { landed += 1 } else { print("# \(f.debugDescription): \(got.debugDescription)") }
  }
  ok("LC: nine hostile folder names: the shell lands in exactly that folder and claude gets exactly --resume and the id; nothing else ran", landed == folders.count && !fm.fileExists(atPath: pwned.path))
  // the AppleScript the CLI app gets carries the command back exactly
  let cmd3 = L.command(agent: "claude", sessionId: good, cwd: root.appendingPathComponent("f").appendingPathComponent(folders[3]).path)!
  let line = OrbitFeedCore.launchScript(command: cmd3).split(separator: "\n").first { $0.contains("do script") }.map(String.init) ?? ""
  // read the AppleScript string literal back as AppleScript does: it must end where the line ends and give the command exactly
  var lit = "", esc = false, closedAt: String.Index?
  let body = line[line.index(after: line.firstIndex(of: "\"")!)...]
  for i in body.indices { let ch = body[i]; if esc { lit.append(ch); esc = false } else if ch == "\\" { esc = true } else if ch == "\"" { closedAt = i; break } else { lit.append(ch) } }
  ok("LC: the do script line quotes the command for AppleScript: read back it is exactly the command, and nothing follows it", lit == cmd3 && closedAt.map { body[body.index(after: $0)...].trimmingCharacters(in: .whitespaces).isEmpty } == true)
  // the card's facts
  let card = OrbLaunch.Card(id: "claude:\(good)", title: "Fix sync bug", agent: "claude", folder: "/Users/someone/Projects/shop site", sessionId: good,
                            transcript: "/Users/someone/.claude/projects/-Users-someone-Projects-shop-site/\(good).jsonl", lastRan: Date(timeIntervalSince1970: 1_797_000_000),
                            firstOpened: Date(timeIntervalSince1970: 1_796_900_000), messages: 42, failure: .folderMissing)
  let tz = TimeZone(secondsFromGMT: 4 * 3600)!
  let lines = L.lines(card, home: "/Users/someone", tz: tz)
  ok("LC: the card's lines: name, tool, folder, last ran with its time zone, session id, transcript, messages, first opened", lines.map(\.0) == ["Name", "Tool", "Folder", "Last ran", "Session id", "Transcript", "Messages", "First opened"]
     && lines[0].1 == "Fix sync bug" && lines[1].1 == "Claude Code" && lines[2].1 == "~/Projects/shop site" && lines[3].1 == "11 Dec 2026, 18:40 GMT+4" && lines[4].1 == good
     && lines[5].1 == "~/.claude/projects/-Users-someone-Projects-shop-site/\(good).jsonl" && lines[6].1 == "42" && lines[7].1 == "10 Dec 2026, 14:53 GMT+4", "\(lines)")
  ok("LC: what the buttons copy: the session file's path, and the exact launch command", card.copyPath == card.transcript && card.command == "cd '/Users/someone/Projects/shop site' && claude --resume \(good)")
  var bare = card; bare.transcript = nil; bare.lastRan = nil; bare.messages = nil; bare.firstOpened = nil; bare.sessionId = ""; bare.agent = "orca"
  ok("LC: what is not known says so, and Copy path falls back to the folder", L.lines(bare, home: "/x", tz: tz).filter { $0.1 == "Not known" }.count == 5 && bare.copyPath == bare.folder && bare.command == nil && bare.tool == "Orca")
  ok("LC: the reasons, in plain words", [OrbLaunch.Failure.notFound, .noSession, .stillRunning, .cliMissing("Codex"), .folderMissing, .sessionMissing, .permissionOff, .didNotStart].map(\.reason) == [
      "Master cannot find this chat any more.", "Master has no session id for this chat, so it cannot start it again.", "It is still running, so Master will not start it twice. Open it where it runs.",
      "Codex is not installed on this Mac.", "Its folder is not on this Mac any more.", "Its session file is gone, so it cannot be resumed.",
      "Master may not control the CLI app. Allow it in System Settings, Privacy and Security, Automation.", "The CLI app did not start it."])
  // finding the session file and counting its messages (local, read only)
  let p = tempHome()
  let cwd = "/Users/someone/Projects/shop.site"
  let enc = p.claudeProjects.appendingPathComponent("-Users-someone-Projects-shop-site")
  put(enc.appendingPathComponent("\(good).jsonl"), [#"{"type":"summary","summary":"zebra"}"#, #"{"type":"user","message":{"role":"user","content":"zebra one"}}"#,
      #"{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"zebra two"}]}}"#, #"{"type":"user","message":{"role":"user","content":"a \"type\":\"user\" inside"}}"#,
      #"{"type":"assistant","message":{"role":"assistant","content":"z"}}"#, #"{"type":"system","content":"x"}"#].joined(separator: "\n") + "\n")
  let found = L.transcript(agent: "claude", sessionId: good, cwd: cwd, paths: p)
  ok("LC: Claude Code's session file is found under its folder's name", found?.path == enc.appendingPathComponent("\(good).jsonl").path)
  ok("LC: and in any project folder when the folder was renamed", L.transcript(agent: "claude", sessionId: good, cwd: "/elsewhere", paths: p) != nil && L.transcript(agent: "claude", sessionId: "nope-1", cwd: cwd, paths: p) == nil)
  ok("LC: its messages are counted by their own type marker (4 here: 2 of yours, 2 of the AI's), never read for words", found.flatMap { L.messageCount($0, agent: "claude") } == 4)
  let cx = p.codexSessions.appendingPathComponent("2026/12/11/rollout-2026-12-11T10-00-00-019a-thread.jsonl")
  put(cx, [#"{"type":"session_meta","payload":{"id":"019a-thread"}}"#, #"{"type":"response_item","payload":{"type":"message","role":"user","content":[]}}"#,
           #"{"type":"response_item","payload":{"type":"message","role":"assistant","content":[]}}"#, #"{"type":"response_item","payload":{"type":"function_call","role":"assistant"}}"#].joined(separator: "\n"))
  ok("LC: Codex's session file is found by its id in its dated folders; its messages counted the same way (2)", L.transcript(agent: "codex", sessionId: "019a-thread", cwd: "", paths: p)?.resolvingSymlinksInPath().path == cx.resolvingSymlinksInPath().path
     && L.messageCount(cx, agent: "codex") == 2 && L.transcript(agent: "codex", sessionId: "019a-other", cwd: "", paths: p) == nil)
  ok("LC: when it was made and last written", L.times(cx).last != nil && L.times(cx).first != nil)
  ok("LC: the words on the buttons and the title", L.unableTitle == "Unable to launch" && L.copyPath == "Copy path" && L.copyCommand == "Copy launch command" && L.tryAgain == "Try Launch in CLI again" && L.copied == "Copied")
  try? fm.removeItem(at: root); try? fm.removeItem(at: p.home)
}

// ---------- The developer's wording rule (1.88 orbfix): the CLI, never Terminal, in anything the person reads ----------
do {
  let C = OrbitFeedCore.self
  ok("CLI: every terminal is called the CLI; IDEs and apps keep their names", [C.terminalBundle, C.itermBundle, "com.mitchellh.ghostty", "dev.warp.Warp-Stable", "net.kovidgoyal.kitty", ""].allSatisfy { C.appName(host: $0, orca: false) == "CLI" }
     && C.appName(host: "", orca: false, term: "Apple_Terminal") == "CLI" && C.appName(host: "", orca: true) == "Orca" && C.appName(host: "com.microsoft.VSCode", orca: false) == "VS Code"
     && C.appName(host: C.claudeAppBundle, orca: false) == "Claude" && C.appName(host: "com.openai.codex", orca: false) == "Codex")
  ok("CLI: the permission hint says the CLI app", C.Words.terminalBlocked == "Master may not control the CLI app. Allow it in System Settings, Privacy and Security, Automation."
     && !C.Words.all.joined().contains("Terminal") && !C.hookScript().contains("Terminal"))
}

// ---------- The developer's Q11 (1.88 orbfix): the Orca plugin route, prepared and OFF ----------
do {
  let P = OrbitOrcaPlugin.self
  ok("Q11: off unless the exact token for today's access list is set by hand", !P.on(nil) && !P.on("") && !P.on("yes") && !P.on("approved: agent:read, workspace:write") && P.on("approved: agent:read")
     && P.approvalToken == "approved: agent:read" && P.switchKey == "orbit.orcaPlugin")
  let m = (try? JSONSerialization.jsonObject(with: Data(P.manifest().utf8))) as? [String: Any]
  ok("Q11: the manifest asks Orca for exactly the access list, one event, a worker", m?["execution"] as? String == "trusted-worker" && m?["manifestVersion"] as? Int == 2 && m?["main"] as? String == "main.mjs"
     && (m?["capabilities"] as? [[String: String]])?.map { $0["kind"]! } == ["agent:read"] && ((m?["contributes"] as? [String: Any])?["events"] as? [[String: String]])?.map { $0["on"]! } == ["agent.status.changed"])
  let w = P.worker(inbox: "/Users/some one/Library/PS/orbit/inbox").split(separator: "\n").filter { !$0.hasPrefix("//") }.joined(separator: "\n")   // the code, not its comment
  ok("Q11: the worker writes one empty file per change and reads nothing of the chat", w.contains("writeFileSync(join(inbox, `${Date.now() / 1000}.orca.poke`), '')") && !w.contains("title") && !w.contains("state,") && !w.contains("fetch(")
     && w.contains("const inbox = '/Users/some one/Library/PS/orbit/inbox'") && w.components(separatedBy: "writeFileSync(").count == 2)
  let p = tempHome()
  try! P.write(p)
  ok("Q11: written only on request, into Master's own folder", fm.fileExists(atPath: P.folder(p).appendingPathComponent("main.mjs").path) && P.folder(p).path.hasSuffix("/Library/PS/orbit/orca-plugin"))
  OrbitInstaller(p: p).removeScript()
  ok("Q11: the orb off removes it with the script", !fm.fileExists(atPath: P.folder(p).path))
  ok("Q11: the later access (focus, Resume, workspace, history) is listed for the developer and not prepared", P.laterAccess.map(\.kind) == ["workspace:read", "workspace:write", "agent:launch", "history:read"]
     && !P.manifest().contains("workspace:") && !P.manifest().contains("agent:launch"))
}

// ---------- History's search (contract O9) ----------
func jl(_ o: [String: Any]) -> String { String(decoding: try! JSONSerialization.data(withJSONObject: o, options: [.withoutEscapingSlashes]), as: UTF8.self) }
func claudeLine(_ sid: String, _ role: String, _ content: Any, cwd: String = "/Users/someone/Projects/shop-site", t: String = "2027-01-15T10:00:00.000Z", side: Bool = false) -> String {
  jl(["type": role, "sessionId": sid, "cwd": cwd, "timestamp": t, "isSidechain": side, "uuid": UUID().uuidString, "message": ["role": role, "content": content]])
}
func touch(_ url: URL, daysAgo: Double, now: Date) { try! fm.setAttributes([.modificationDate: now.addingTimeInterval(-daysAgo * 86400)], ofItemAtPath: url.path) }
do {
  typealias S = OrbitSearchCore
  let p = tempHome()
  let now = Date()
  let proj = p.claudeProjects.appendingPathComponent("-Users-someone-Projects-shop-site")
  let s1 = "aaaaaaaa-1111-4222-8333-000000000001", s2 = "aaaaaaaa-1111-4222-8333-000000000002", s3 = "aaaaaaaa-1111-4222-8333-000000000003", s4 = "aaaaaaaa-1111-4222-8333-000000000004"
  put(proj.appendingPathComponent("\(s1).jsonl"), [
    claudeLine(s1, "user", "Please make the hero headline shorter and move the signup button above the fold."),
    claudeLine(s1, "assistant", [["type": "text", "text": "Swapped the stock photo for a real product screenshot. The price table still wraps on mobile, fixing that next."], ["type": "tool_use", "id": "t1", "name": "Bash", "input": ["command": "grep -r zebracrossing ."]]]),
    claudeLine(s1, "user", [["type": "tool_result", "tool_use_id": "t1", "content": "zebracrossing appears only in tool output"]]),
    jl(["type": "custom-title", "customTitle": "Landing page redesign", "sessionId": s1]),
  ].joined(separator: "\n") + "\n")
  put(proj.appendingPathComponent("\(s2).jsonl"), [
    claudeLine(s2, "user", "<system-reminder>the word headline is in a reminder here</system-reminder>Notes edited offline overwrite newer edits after reconnecting."),
    claudeLine(s2, "assistant", "Added a version check before the merge step. Can you confirm the wording on the conflict banner?", t: "2027-01-16T09:30:00.000Z"),
  ].joined(separator: "\n") + "\n")
  put(proj.appendingPathComponent("\(s3).jsonl"), claudeLine(s3, "assistant", "This old chat also mentions the headline, a long time ago.") + "\n")
  put(proj.appendingPathComponent(s1).appendingPathComponent("subagents/agent-1.jsonl"), claudeLine(s1, "assistant", "A sub agent wrote headline here.", side: true) + "\n")
  put(proj.appendingPathComponent("\(s4).jsonl"), claudeLine(s4, "assistant", "A side chain line with headline.", side: true) + "\n")
  let codexId = "019a2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b"
  put(p.codexSessions.appendingPathComponent("2027/01/15/rollout-2027-01-15T10-00-00-\(codexId).jsonl"), [
    jl(["timestamp": "2027-01-15T10:00:00.000Z", "type": "session_meta", "payload": ["id": codexId, "cwd": "/Users/someone/Projects/api server"]]),
    jl(["timestamp": "2027-01-15T10:00:05.000Z", "type": "event_msg", "payload": ["type": "user_message", "message": "Raise the upload timeout and mock the slow network call."]]),
    jl(["timestamp": "2027-01-15T10:01:00.000Z", "type": "response_item", "payload": ["type": "message", "role": "assistant", "content": [["type": "output_text", "text": "The upload test failed one run in ten because of a timeout. Headline number: 3 retries."]]]]),
  ].joined(separator: "\n") + "\n")
  let orcaCodexId = "019a2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4c"
  put(p.orcaCodexSessions.appendingPathComponent("2027/01/16/rollout-2027-01-16T08-00-00-\(orcaCodexId).jsonl"), [
    jl(["type": "session_meta", "payload": ["id": orcaCodexId, "cwd": "/Users/someone/Projects/pricing"]]),
    jl(["type": "event_msg", "payload": ["type": "agent_message", "message": "Most charge per seat with a yearly discount near 20 percent."]]),
  ].joined(separator: "\n") + "\n")
  touch(proj.appendingPathComponent("\(s1).jsonl"), daysAgo: 1, now: now)
  touch(proj.appendingPathComponent("\(s2).jsonl"), daysAgo: 2, now: now)
  touch(proj.appendingPathComponent("\(s3).jsonl"), daysAgo: 45, now: now)
  touch(p.codexSessions.appendingPathComponent("2027/01/15/rollout-2027-01-15T10-00-00-\(codexId).jsonl"), daysAgo: 3, now: now)
  put(p.history, "[]")
  let known = [S.Known(id: "claude:\(s2)", agent: "claude", sessionId: s2, title: "Fix sync bug", folder: "shop-site", when: now.addingTimeInterval(-3600), resumable: true, history: true),
               S.Known(id: "orca:o5", agent: "codex", sessionId: "", title: "Summarise call notes", folder: "ledger", when: now.addingTimeInterval(-7200), resumable: false, history: true)]
  func search(_ q: String, limits: S.Limits = .standard, token: OrbSearchToken = OrbSearchToken(), known k: [S.Known]? = nil) -> (hits: [OrbHit], batches: Int, merger: S.Merger) {
    var hits: [OrbHit] = [], batches = 0
    let m = S.Merger(limit: limits.totalHits)
    S.run(query: q, paths: p, known: k ?? known, codex: true, now: now, token: token, merger: m, limits: limits, rest: {}) { hits += $0; batches += 1 }
    return (hits, batches, m)
  }
  let before = listing(p.home)
  var r = search("headline")
  ok("the words in the chats are found: Claude Code (2 chats) and Codex", Set(r.hits.map { $0.id }) == ["claude:\(s1)", "codex:\(codexId)"], "\(r.hits.map { $0.id })")
  let h1 = r.hits.first { $0.id == "claude:\(s1)" }!
  ok("the snippet is the line around the hit, about 80 characters, the hit marked", h1.snippet!.hasPrefix("Please make the hero headline shorter and move the signup button") && h1.snippet!.hasSuffix("…") && !h1.snippet!.contains("fold.")
     && h1.range.map { String(h1.snippet![$0]) } == "headline" && h1.snippet!.count == 21 + 8 + 46 + 1, h1.snippet ?? "")
  ok("the chat's own title is used when it has one; its folder's name; it can be opened again", h1.title == "Landing page redesign" && h1.folder == "shop-site" && h1.resumable && h1.source == .claude)
  ok("a reminder the app put into a prompt, a sub agent's transcript, a side chain and a chat older than 30 days are not searched", !r.hits.contains { $0.id == "claude:\(s2)" || $0.id == "claude:\(s3)" || $0.id == "claude:\(s4)" })
  let hc = r.hits.first { $0.id == "codex:\(codexId)" }!
  ok("Codex: case does not matter, the name is its folder plus chat, the dots say there is more", hc.snippet == "… in ten because of a timeout. Headline number: 3 retries." && hc.range.map { String(hc.snippet![$0]) } == "Headline" && hc.title == "api server chat" && hc.folder == "api server" && hc.source == .codex, hc.snippet ?? "")
  ok("how to open a hit again is remembered while the search is open (id and folder, in memory)", r.merger.resume(for: "claude:\(s1)") == S.Resume(agent: "claude", sessionId: s1, cwd: "/Users/someone/Projects/shop-site", orcaId: "")
     && r.merger.resume(for: "codex:\(codexId)")?.cwd == "/Users/someone/Projects/api server")
  ok("words only in a tool's output are not found", search("zebracrossing").hits.isEmpty)
  r = search("conflict banner")
  ok("a hit in a chat the orb knows carries that chat's id and title", r.hits.count == 1 && r.hits[0].id == "claude:\(s2)" && r.hits[0].title == "Fix sync bug" && r.hits[0].snippet!.contains("conflict banner") && r.hits[0].when == AiDoneCore.date("2027-01-16T09:30:00.000Z"))
  r = search("yearly discount")
  ok("the Codex inside Orca keeps its chats elsewhere: found too", r.hits.count == 1 && r.hits[0].id == "codex:\(orcaCodexId)" && r.hits[0].folder == "pricing")
  r = search("call notes")
  ok("History rows match by title with no snippet", r.hits.count == 1 && r.hits[0].id == "orca:o5" && r.hits[0].snippet == nil && !r.hits[0].resumable)
  ok("and by folder name", search("LEDGER").hits.map { $0.id } == ["orca:o5"])
  ok("a title match comes first, then the words, each chat once", { let x = search("sync"); return x.hits.first?.id == "claude:\(s2)" && x.hits.filter { $0.id == "claude:\(s2)" }.count == 1 }())
  ok("one letter only looks at titles and folders, never into every file", search("e").hits.allSatisfy { $0.snippet == nil })
  ok("an empty search finds nothing", search("   ").hits.isEmpty && search("").hits.isEmpty)
  ok("quotes and backslashes in the search are fine", search("\"hero\\").hits.isEmpty && search("fold.").hits.count == 1)
  // nothing is written, anywhere
  ok("nothing is written, cached or indexed: every file is as it was, and there is no new one", listing(p.home) == before)
  // cancellable
  let dead = OrbSearchToken(); dead.cancel()
  ok("a cancelled search hands over nothing", search("headline", token: dead).hits.isEmpty)
  let mid = OrbSearchToken()
  var got = 0
  S.run(query: "headline", paths: p, known: known, codex: true, now: now, token: mid, merger: S.Merger(limit: 200), limits: S.Limits(batchSeconds: 0, batchHits: 1), rest: {}) { got += $0.count; mid.cancel() }
  ok("cancelling on a key press stops it between files", got == 1)
  var ran = false
  mid.whenCancelled { ran = true }
  ok("a cancelled token says so at once to whoever asks", ran && mid.cancelled)
  // bounded
  var tight = S.Limits(); tight.batchHits = 1; tight.batchSeconds = 100
  ok("hits come in batches (40 at most, here 1) and more follow", search("headline", limits: tight).batches == 2)
  var cap = S.Limits(); cap.totalHits = 1
  ok("a search stops at its cap", search("headline", limits: cap).hits.count == 1)
  var slow = S.Limits(); slow.totalSeconds = -1
  ok("and when its time is up", search("headline", limits: slow).hits.isEmpty)
  var none = S.Limits(); none.totalBytes = -1
  ok("and when it has read enough", search("headline", limits: none).hits.isEmpty)
  ok("the standard bounds are the contract's: 200 ms of work or 40 hits a batch, 30 days", S.Limits.standard.batchSeconds == 0.2 && S.Limits.standard.batchHits == 40 && S.Limits.standard.days == 30)
  // the byte search itself
  let hay = Array("xxHEADline.. headLINE headlin headline".utf8)
  hay.withUnsafeBytes { b in
    let n = S.needle("HeadLine")
    ok("letters match in either case, from where it is told", S.find(b, n, from: 0) == 2 && S.find(b, n, from: 3) == 13 && S.find(b, n, from: 14) == 30 && S.find(b, n, from: 31) == nil && S.find(b, S.needle("zzz"), from: 0) == nil)
  }
  ok("the search words are looked for as they sit in a JSON line", S.needle("a\"b") == Array("a\\\"b".utf8) && S.needle("é") == Array("é".utf8))
  ok("a snippet with nothing before or after has no dots", S.snippet("headline", "headline")?.text == "headline" && S.snippet("a\nb headline\tc", "headline")?.text == "a b headline c" && S.snippet("nothing", "x y") == nil)
  // Orca's own history
  let orca = Data(#"{"ok":true,"result":{"kind":"results","hits":[{"agent":"claude","sessionId":"aaaaaaaa-1111-4222-8333-000000000001","title":"Landing page redesign","cwd":"/Users/someone/Projects/shop-site","updatedAt":"2027-01-15T10:00:00.000Z","evidence":{"snippet":"make the hero headline shorter","role":"user","timestamp":"2027-01-15T09:00:00.000Z"},"structuredSession":{"sessionId":"0a0a0a0a-1111-4222-8333-444444444444"},"source":{"presence":"present","filePath":"/x/y.jsonl"}},{"agent":"codex","sessionId":"019a-zz","title":"","cwd":"/Users/someone/Projects/pricing","updatedAt":"2027-01-10T10:00:00.000Z","evidence":{"snippet":"no match shown"}}]}}"#.utf8)
  let of = S.parseOrcaSearch(orca, query: "headline")
  ok("Orca's history: its hits become rows, an Orca chat by Orca's id", of.count == 2 && of[0].hit.id == "orca:0a0a0a0a-1111-4222-8333-444444444444" && of[0].hit.title == "Landing page redesign" && of[0].hit.range.map { String(of[0].hit.snippet![$0]) } == "headline"
     && of[1].hit.id == "codex:019a-zz" && of[1].hit.title == "pricing chat" && of[1].hit.range == nil)
  let m = S.Merger(limit: 10)
  let a = m.take(of), b2 = m.take([S.Found(hit: h1, resume: S.Resume(agent: "claude", sessionId: s1, cwd: "", orcaId: ""))])
  ok("a chat found by Orca and by its transcript shows once", a.count == 2 && b2.isEmpty)
  ok("not Orca's answer: nothing", S.parseOrcaSearch(Data("{}".utf8), query: "x").isEmpty)
}

// ---------- Gate 2 (Astra 2): Codex's config read as TOML, every spelling of notify, the whole new file checked ----------
/// Python's own TOML reader as a second opinion on what Master writes (nil when this Mac has no python3 with tomllib).
func pythonReadsToml(_ text: String) -> Bool? {
  guard fm.isExecutableFile(atPath: "/usr/bin/env") else { return nil }
  let r = sh(["python3", "-I", "-c", "import sys\ntry:\n import tomllib\nexcept Exception:\n sys.exit(3)\ntomllib.loads(sys.stdin.read())"], stdin: text, env: ["PATH": (ProcessInfo.processInfo.environment["PATH"] ?? "") + ":/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin"], exe: "/usr/bin/env")
  return r.code == 3 || r.code == 127 ? nil : r.code == 0
}
do {
  let p = tempHome(), i = OrbitInstaller(p: p)
  try! fm.createDirectory(at: p.codexDir, withIntermediateDirectories: true)
  try! i.ensureScript()
  let chain = { (args: [String]) in Toml.Value.arr((["/bin/sh", p.hook.path, "codex-notify"] + args).map { .str($0) }) }
  var py = 0
  // the person's own notify in each spelling TOML has for the same key
  for own in ["\"notify\" = [\"/usr/bin/true\"]", "'notify' = [\"/usr/bin/true\"]", "\"no\\u0074ify\" = [\"/usr/bin/true\"]", "  notify   =   [ \"/usr/bin/true\" ]  # mine", "notify=[\"/usr/bin/true\",]"] {
    let toml = "model = \"gpt-6\"\n\(own)\n\n[tui]\nnotifications = true\n"
    put(p.codexConfig, toml)
    ok("Astra 2 \(own): their notify is found under that spelling", OrbitInstaller.codexNotify(toml) == .theirs(line: 1, args: ["/usr/bin/true"]))
    ok("Astra 2 \(own): On chains it", i.installCodex() == .done && i.codexOn())
    let out = get(p.codexConfig)!
    ok("Astra 2 \(own): the new file reads as TOML with exactly one notify, Master's, chaining theirs, and nothing else changed",
       Toml.parse(out) != nil && Toml.sameBut(toml, out, notify: chain(["/usr/bin/true"])) && out.components(separatedBy: "\n").filter { $0.hasPrefix("notify") || $0.hasPrefix("\"") || $0.hasPrefix("'") }.count == 1, out)
    if let r = pythonReadsToml(out) { py += 1; ok("Astra 2 \(own): Python's TOML reader agrees", r, out) }
    ok("Astra 2 \(own): Off gives the file back byte for byte", i.uninstallCodex() == .done && get(p.codexConfig) == toml && !i.codexOn())
  }
  print("  (Python's tomllib cross checked \(py) files)")
  // what Master cannot chain is never written: the file stays byte for byte
  try? fm.removeItem(atPath: p.codexConfig.path + ".ps-backup")
  let leaveAlone = [
    ("a notify table", "model = \"m\"\n[notify]\nprogram = \"x\"\n"),
    ("a notify array of tables", "[[notify]]\nprogram = \"x\"\n"),
    ("dotted keys under notify", "notify.program = \"x\"\n"),
    ("a notify that is not a list of strings", "notify = [\"a\", 1]\n"),
    ("a notify over several lines", "notify = [\n  \"a\",\n]\n"),
    ("not valid TOML (a key twice)", "model = \"a\"\nmodel = \"b\"\n"),
    ("not valid TOML (the same notify twice in two spellings)", "notify = [\"a\"]\n\"notify\" = [\"b\"]\n"),
    ("not valid TOML (an unclosed string)", "model = \"a\n"),
    ("not plain text TOML (a byte order mark)", "\u{FEFF}model = \"a\"\n"),
  ]
  for (what, toml) in leaveAlone {
    put(p.codexConfig, toml)
    let r = i.installCodex()
    if case .refused = r {} else { ok("Astra 2 \(what): refused", false, "\(r)") }
    ok("Astra 2 \(what): left byte for byte, nothing written beside it", fm.contents(atPath: p.codexConfig.path) == Data(toml.utf8) && !fm.fileExists(atPath: p.codexConfig.path + ".ps-backup"))
  }
  // a notify line inside a multi line string, and a [table] line inside one, are text, not TOML: the real notify is found
  let tricky = "prompt = \"\"\"\nnotify = [\"inside a string\"]\n[not.a.table]\n\"\"\"\nnotify = ['/usr/local/bin/mine']\n[tui]\nnotify = [\"not top level\"]\n"
  put(p.codexConfig, tricky)
  ok("Astra 2 multi line string: the real top level notify is the one chained", OrbitInstaller.codexNotify(tricky) == .theirs(line: 4, args: ["/usr/local/bin/mine"]) && i.installCodex() == .done
     && Toml.sameBut(tricky, get(p.codexConfig)!, notify: chain(["/usr/local/bin/mine"])) && get(p.codexConfig)!.hasPrefix("prompt = \"\"\"\nnotify = [\"inside a string\"]\n[not.a.table]\n\"\"\"\n"))
  if let r = pythonReadsToml(get(p.codexConfig)!) { ok("Astra 2 multi line string: Python's TOML reader agrees", r) }
  ok("Astra 2 multi line string: Off gives it back byte for byte", i.uninstallCodex() == .done && get(p.codexConfig) == tricky)
  // no notify, but the file is not TOML Master can read: nothing goes in front of it
  put(p.codexConfig, "model = \"a\"\nmodel = \"b\"\n")
  ok("Astra 2 no notify in a file that is not valid TOML: nothing is added", i.installCodex() != .done && get(p.codexConfig) == "model = \"a\"\nmodel = \"b\"\n")
  // a program argument with a control character: Master's line escapes it, so the file still reads
  let ctl = "notify = [\"/usr/bin/printf\", \"a\\u0001b\\tc\"]\n"
  put(p.codexConfig, ctl)
  ok("Astra 2 an argument with a control character: chained and still valid TOML", i.installCodex() == .done && Toml.sameBut(ctl, get(p.codexConfig)!, notify: chain(["/usr/bin/printf", "a\u{01}b\tc"])))
  ok("Astra 2 and back byte for byte", i.uninstallCodex() == .done && get(p.codexConfig) == ctl)
  // Off when the file changed into something Master cannot read back: left alone
  put(p.codexConfig, "notify = [\"/usr/bin/true\"]\n")
  _ = i.installCodex()
  let broken = get(p.codexConfig)! + "model = \"a\"\nmodel = \"b\"\n"
  put(p.codexConfig, broken)
  if case .refused = i.uninstallCodex() {} else { ok("Astra 2 Off on a file that is no longer valid TOML: refused", false) }
  ok("Astra 2 Off on a file that is no longer valid TOML: left byte for byte", get(p.codexConfig) == broken)
  let edited = broken.replacingOccurrences(of: "model = \"b\"\n", with: "").replacingOccurrences(of: OrbitInstaller.codexKept + "notify = [\"/usr/bin/true\"]", with: OrbitInstaller.codexKept + "something else")
  put(p.codexConfig, edited)
  if case .refused = i.uninstallCodex() {} else { ok("Astra 2 Off when the kept line is no longer a notify: refused", false) }
  ok("Astra 2 Off when the kept line is no longer a notify: left byte for byte", get(p.codexConfig) == edited)
  // AI chat finished cards read the same way: a quoted notify is theirs, never a second one in front
  let a = AiInstaller(p: AiPaths(home: p.home))
  put(p.codexConfig, "\"notify\" = [\"/usr/bin/true\"]\n")
  ok("Astra 2 AI chat finished cards: a quoted notify is the person's own", AiDoneCore.codexNotify("\"notify\" = [\"/usr/bin/true\"]\n") == .theirs && a.install(.codex) == .done(AiDoneCore.codexTrustNote)
     && get(p.codexConfig) == "\"notify\" = [\"/usr/bin/true\"]\n")
  _ = a.uninstall(.codex)
  try? fm.removeItem(at: p.home)
}

// ---------- Gate 2 (Astra 3, Fable 1): links stay links, empty containers and spacing stay, a change in between wins ----------
do {
  let p = tempHome(), i = OrbitInstaller(p: p)
  try! fm.createDirectory(at: p.claudeDir, withIntermediateDirectories: true)
  try! fm.createDirectory(at: p.codexDir, withIntermediateDirectories: true)
  try! i.ensureScript()
  // Astra's fixtures, each through On and Off twice
  for original in ["{\"theme\":\"dark\",\"hooks\":{}}", "{\"hooks\":{\"Stop\":[]}}", "{ \n }", "{\"theme\":\"dark\"}", "{\n  \"hooks\": {\n  },\n  \"x\": 1\n}\n",
                   "{\n  \"hooks\": {\n    \"Stop\": [ ],\n    \"Notification\": []\n  }\n}\n", "{\n\t\"hooks\": {\t}\n}", "{}", "{\n}\n"] {
    put(p.claudeSettings, original)
    var first: String?
    for round in 1...2 {
      ok("Astra 3 \(original.debugDescription) round \(round): On", i.installClaude(interrupt: true) == .done && i.claudeOn())
      let on = get(p.claudeSettings)!
      if first == nil { first = on }
      ok("Astra 3 \(original.debugDescription) round \(round): the same On every time", on == first)
      ok("Astra 3 \(original.debugDescription) round \(round): Off gives every byte back, empty containers and spacing too", i.uninstallClaude() == .done && get(p.claudeSettings) == original, get(p.claudeSettings) ?? "")
    }
  }
  // the person adds their own line to an event list Master made: Off takes only Master's, the list stays with theirs
  put(p.claudeSettings, "{\n  \"model\": \"opus\"\n}\n")
  _ = i.installClaude(interrupt: false)
  var o = obj(p.claudeSettings) as! [String: Any], h = o["hooks"] as! [String: Any]
  h["Stop"] = (h["Stop"] as! [Any]) + [["hooks": [["type": "command", "command": "say done"]]]]
  o["hooks"] = h
  put(p.claudeSettings, settingsText(o))
  ok("Astra 3 a list Master made that now holds the person's line too: Off keeps it with theirs", i.uninstallClaude() == .done && commands(p.claudeSettings, "Stop") == ["say done"] && groups(p.claudeSettings, "SessionStart").isEmpty)
  // Master's record of what it made is lost: Off keeps every container (harmless empty lists), never one of the person's
  put(p.claudeSettings, "{\n  \"model\": \"opus\"\n}\n")
  _ = i.installClaude(interrupt: false)
  try? fm.removeItem(at: p.dir.appendingPathComponent("made.json"))
  ok("Astra 3 with no record of what Master made: Off takes Master's lines and keeps every container", i.uninstallClaude() == .done && !i.claudeOn()
     && (obj(p.claudeSettings)?["hooks"] as? [String: Any])?.values.allSatisfy { ($0 as? [Any])?.isEmpty == true } == true)
  // the person took Master's lines out by hand: the record goes, their empty lists stay theirs
  put(p.claudeSettings, "{\n  \"model\": \"opus\"\n}\n")
  _ = i.installClaude(interrupt: false)
  put(p.claudeSettings, "{\n  \"model\": \"opus\",\n  \"hooks\": {\n    \"Stop\": []\n  }\n}\n")
  ok("Astra 3 Master's lines taken out by hand: Off has nothing to do", i.uninstallClaude() == .nothing && !fm.fileExists(atPath: p.dir.appendingPathComponent("made.json").path))
  ok("Astra 3 and On then Off later keeps that empty list as theirs", i.installClaude(interrupt: false) == .done && i.uninstallClaude() == .done && get(p.claudeSettings) == "{\n  \"model\": \"opus\",\n  \"hooks\": {\n    \"Stop\": []\n  }\n}\n")

  // a settings file that is a symbolic link into a dotfiles folder (absolute and relative links), On and Off twice
  let dots = p.home.appendingPathComponent("dotfiles")
  try! fm.createDirectory(at: dots, withIntermediateDirectories: true)
  for relative in [false, true] {
    let target = dots.appendingPathComponent(relative ? "claude-rel.json" : "claude.json")
    let original = "{\n  \"theme\": \"light\",\n  \"hooks\": {}\n}\n"
    put(target, original)
    try! fm.setAttributes([.posixPermissions: 0o640], ofItemAtPath: target.path)
    try? fm.removeItem(at: p.claudeSettings)
    try! fm.createSymbolicLink(atPath: p.claudeSettings.path, withDestinationPath: relative ? "../dotfiles/claude-rel.json" : target.path)
    let dest = try! fm.destinationOfSymbolicLink(atPath: p.claudeSettings.path)
    for round in 1...2 {
      ok("Fable 1 Claude link (\(relative ? "relative" : "absolute")) round \(round): On", i.installClaude(interrupt: true) == .done && i.claudeOn())
      ok("Fable 1 Claude link round \(round): still the same link after On, and its target has Master's lines",
         (try? fm.destinationOfSymbolicLink(atPath: p.claudeSettings.path)) == dest && get(target)!.contains("/Library/PS/orbit/hook.sh"))
      let bak = p.claudeSettings.path + ".ps-backup"
      ok("Fable 1 Claude link round \(round): the backup holds the contents, not a link", (try? fm.destinationOfSymbolicLink(atPath: bak)) == nil && get(URL(fileURLWithPath: bak)) == original)
      ok("Fable 1 Claude link round \(round): the target keeps its permissions", ((try? fm.attributesOfItem(atPath: target.path))?[.posixPermissions] as? Int) == 0o640)
      ok("Fable 1 Claude link round \(round): Off, still the link, the target byte for byte", i.uninstallClaude() == .done && (try? fm.destinationOfSymbolicLink(atPath: p.claudeSettings.path)) == dest && get(target) == original)
    }
  }
  // the same for Codex's config.toml
  let tomlTarget = dots.appendingPathComponent("codex.toml"), ownToml = "model = \"gpt-6\"\n\"notify\" = [\"/usr/bin/true\"]\n"
  put(tomlTarget, ownToml)
  try! fm.createSymbolicLink(atPath: p.codexConfig.path, withDestinationPath: tomlTarget.path)
  for round in 1...2 {
    ok("Fable 1 Codex link round \(round): On keeps the link and writes its target", i.installCodex() == .done && (try? fm.destinationOfSymbolicLink(atPath: p.codexConfig.path)) == tomlTarget.path && get(tomlTarget)!.contains("codex-notify"))
    ok("Fable 1 Codex link round \(round): Off, still the link, the target byte for byte", i.uninstallCodex() == .done && (try? fm.destinationOfSymbolicLink(atPath: p.codexConfig.path)) == tomlTarget.path && get(tomlTarget) == ownToml)
  }
  try! fm.removeItem(at: p.codexConfig)
  // a target Master may not write (a read only store): refused, nothing changed, no backup made
  let store = p.home.appendingPathComponent("store")
  try! fm.createDirectory(at: store, withIntermediateDirectories: true)
  let ro = store.appendingPathComponent("settings.json"), roText = "{\n  \"theme\": \"ro\"\n}\n"
  put(ro, roText)
  try! fm.setAttributes([.posixPermissions: 0o444], ofItemAtPath: ro.path)
  try! fm.setAttributes([.posixPermissions: 0o555], ofItemAtPath: store.path)
  try? fm.removeItem(at: p.claudeSettings); try? fm.removeItem(atPath: p.claudeSettings.path + ".ps-backup")
  try! fm.createSymbolicLink(atPath: p.claudeSettings.path, withDestinationPath: ro.path)
  if case .refused = i.installClaude(interrupt: true) {} else { ok("Fable 1 a read only target: refused", false) }
  ok("Fable 1 a read only target: left alone, still a link, no backup", get(ro) == roText && (try? fm.destinationOfSymbolicLink(atPath: p.claudeSettings.path)) == ro.path && !fm.fileExists(atPath: p.claudeSettings.path + ".ps-backup"))
  try! fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: store.path)
  try! fm.setAttributes([.posixPermissions: 0o644], ofItemAtPath: ro.path)
  // a link to nowhere: left alone (Master does not put a file where the person's link points at nothing)
  try! fm.removeItem(at: p.claudeSettings)
  try! fm.createSymbolicLink(atPath: p.claudeSettings.path, withDestinationPath: dots.appendingPathComponent("gone.json").path)
  if case .refused = i.installClaude(interrupt: true) {} else { ok("Astra 3 a link to nowhere: refused", false) }
  ok("Astra 3 a link to nowhere: still that link, nothing made", (try? fm.destinationOfSymbolicLink(atPath: p.claudeSettings.path)) != nil && !fm.fileExists(atPath: dots.appendingPathComponent("gone.json").path))
  // a second hard link: writing would split them, so it is left alone
  try! fm.removeItem(at: p.claudeSettings)
  let twin = dots.appendingPathComponent("twin.json"), twinText = "{\n  \"theme\": \"twin\"\n}\n"
  put(twin, twinText)
  try! fm.linkItem(at: twin, to: p.claudeSettings)
  if case .refused = i.installClaude(interrupt: true) {} else { ok("Astra 3 a hard linked file: refused", false) }
  ok("Astra 3 a hard linked file: both names still the same file, unchanged", get(twin) == twinText && get(p.claudeSettings) == twinText
     && ((try? fm.attributesOfItem(atPath: twin.path))?[.referenceCount] as? Int) == 2)
  try! fm.removeItem(at: p.claudeSettings)
  // a change made between Master's read and its write: nothing is written
  let ai = AiInstaller(p: AiPaths(home: p.home))
  put(p.claudeSettings, "{\"a\": 1}")
  let readByMaster = ai.read(p.claudeSettings)
  put(p.claudeSettings, "{\"a\": 2}")   // the person (or Claude Code) saves in between
  ok("Astra 3 a change between read and write: the write is refused and their save stays", (try? ai.write("{\"a\": 1, \"ps\": true}", to: p.claudeSettings, ifStill: readByMaster)) == nil && get(p.claudeSettings) == "{\"a\": 2}")
  try? fm.removeItem(at: p.claudeSettings)
  put(p.claudeSettings, "{\"theirs\": 1}")   // Master read no file, then one appeared
  ok("Astra 3 a file that appeared between read and write: refused, theirs stays", (try? ai.write("{}", to: p.claudeSettings, ifStill: .some(nil))) == nil && get(p.claudeSettings) == "{\"theirs\": 1}")
  // settings that are not plain UTF-8 text: never written over
  try? fm.removeItem(at: p.claudeSettings)
  try! Data([0x7b, 0xff, 0x7d]).write(to: p.claudeSettings)
  if case .refused = i.installClaude(interrupt: true) {} else { ok("Astra 3 settings that are not UTF-8: refused", false) }
  ok("Astra 3 settings that are not UTF-8: left byte for byte", fm.contents(atPath: p.claudeSettings.path) == Data([0x7b, 0xff, 0x7d]))
  try? fm.removeItem(at: p.home)
}

// ---------- Gate 2 round 2 (fable 1, 3): CRLF, mixed endings and a BOM, a refused Off, the cards Off under the orb ----------
// Every check compares bytes (Data), not decoded text, so a lost carriage return or byte order mark shows.
do {
  let p = tempHome(), i = OrbitInstaller(p: p), a = AiInstaller(p: AiPaths(home: p.home))
  try! fm.createDirectory(at: p.codexDir, withIntermediateDirectories: true)
  func putB(_ url: URL, _ text: String) { try! fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true); try! Data(text.utf8).write(to: url) }
  func bytes(_ url: URL) -> Data? { fm.contents(atPath: url.path) }
  let spy = p.home.appendingPathComponent("their notify.sh"), spyOut = p.home.appendingPathComponent("spy.out")
  putB(spy, "#!/bin/sh\nprintf '%s|' \"$@\" > '\(spyOut.path)'\n")
  try! fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: spy.path)
  let payload = #"{"type":"agent-turn-complete","thread-id":"019a-thread-crlf","cwd":"/tmp"}"#
  /// Runs the config's top level notify line exactly as Codex would: its words, then Codex's note. The exit code.
  func runNotify() -> Int32 {
    try? fm.removeItem(at: spyOut)
    guard let t = get(p.codexConfig), let line = t.components(separatedBy: "\n").first(where: { $0.hasPrefix("notify") }) else { return -2 }
    let bare = line.hasSuffix("\r") ? String(line.dropLast()) : line
    guard let argv = OrbitInstaller.tomlStrings(String(bare.dropFirst("notify = ".count))) else { return -3 }
    return detached(argv + [payload], env: ["HOME": p.home.path, "PATH": "/usr/bin:/bin"])
  }
  let theirRan = { get(spyOut) == "turn-ended|\(payload)|" }
  let own = "notify = [\"\(spy.path)\", \"turn-ended\"]"
  // 1. CRLF with the person's own notify: On, Off, On, Off, byte for byte, and their program runs all along
  let crlf = "# my Codex setup\r\nmodel = \"gpt-6\"\r\n\(own)\r\n\r\n[tui]\r\nnotifications = true\r\n"
  putB(p.codexConfig, crlf)
  try! i.ensureScript()
  ok("r2 CRLF own notify: On chains it", i.installCodex() == .done && i.codexOn())
  let on1 = bytes(p.codexConfig)
  ok("r2 CRLF own notify: with the orb On their program runs through Master's line", runNotify() == 0 && theirRan())
  let off1 = i.uninstallCodex()
  ok("r2 CRLF own notify: Off is done, not refused", off1 == .done, "\(off1)")
  ok("r2 CRLF own notify: Off gives the file back byte for byte", bytes(p.codexConfig) == Data(crlf.utf8))
  ok("r2 CRLF own notify: after Off their own line runs their program", runNotify() == 0 && theirRan())
  ok("r2 CRLF own notify: On again writes the same bytes as the first On", i.installCodex() == .done && bytes(p.codexConfig) == on1)
  ok("r2 CRLF own notify: Off again, byte for byte", i.uninstallCodex() == .done && bytes(p.codexConfig) == Data(crlf.utf8) && i.uninstallCodex() == .nothing)
  // 2. CRLF with no notify of theirs
  let crlfPlain = "model = \"gpt-6\"\r\n\r\n[tui]\r\nnotifications = true\r\n"
  for text in [crlfPlain, "\r\n" + crlfPlain, "model = \"gpt-6\"\r\n"] {
    putB(p.codexConfig, text)
    ok("r2 CRLF no notify \(text.debugDescription): On, Off, On, Off byte for byte", i.installCodex() == .done && { let a1 = bytes(p.codexConfig); return i.uninstallCodex() == .done && bytes(p.codexConfig) == Data(text.utf8)
      && i.installCodex() == .done && bytes(p.codexConfig) == a1 && i.uninstallCodex() == .done && bytes(p.codexConfig) == Data(text.utf8) }())
  }
  // 3. mixed endings: the notify line CRLF in an LF file, and LF in a CRLF file, with and without their notify
  for text in ["model = \"gpt-6\"\n\(own)\r\n[tui]\nnotifications = true\n", "model = \"gpt-6\"\r\n\(own)\n[tui]\r\nnotifications = true\r\n",
               "# x\r\nmodel = \"gpt-6\"\n\r\n[tui]\r\nnotifications = true\n", "\(own)\r\nmodel = \"gpt-6\"\n"] {
    putB(p.codexConfig, text)
    ok("r2 mixed endings \(text.debugDescription): On, Off, On, Off byte for byte", i.installCodex() == .done && { let a1 = bytes(p.codexConfig); return i.uninstallCodex() == .done && bytes(p.codexConfig) == Data(text.utf8)
      && i.installCodex() == .done && bytes(p.codexConfig) == a1 && i.uninstallCodex() == .done && bytes(p.codexConfig) == Data(text.utf8) }())
  }
  // 4. a tool turns the whole file to CRLF while the orb is On: Off still takes exactly Master's lines and puts theirs back
  let lf = "# my Codex setup\nmodel = \"gpt-6\"\n\(own)\n\n[tui]\nnotifications = true\n"
  putB(p.codexConfig, lf)
  ok("r2 converted to CRLF while On: On", i.installCodex() == .done)
  putB(p.codexConfig, get(p.codexConfig)!.replacingOccurrences(of: "\n", with: "\r\n"))
  ok("r2 converted to CRLF while On: Off takes Master's lines, comments included, and theirs comes back", i.uninstallCodex() == .done && bytes(p.codexConfig) == Data(lf.replacingOccurrences(of: "\n", with: "\r\n").utf8), get(p.codexConfig)?.debugDescription ?? "")
  putB(p.codexConfig, "model = \"gpt-6\"\n")
  ok("r2 converted to CRLF while On, no notify of theirs: On", i.installCodex() == .done)
  putB(p.codexConfig, get(p.codexConfig)!.replacingOccurrences(of: "\n", with: "\r\n"))
  ok("r2 converted to CRLF while On, no notify of theirs: Off leaves no line or blank line of Master's", i.uninstallCodex() == .done && bytes(p.codexConfig) == Data("model = \"gpt-6\"\r\n".utf8), get(p.codexConfig)?.debugDescription ?? "")
  // 5. a byte order mark: the file is left alone at On and at Off, byte for byte
  for text in ["\u{FEFF}model = \"gpt-6\"\n\(own)\n", "\u{FEFF}model = \"gpt-6\"\r\n\(own)\r\n", "\u{FEFF}model = \"gpt-6\"\n"] {
    putB(p.codexConfig, text)
    let on = i.installCodex()
    if case .refused = on {} else { ok("r2 BOM \(text.debugDescription): On is refused", false, "\(on)") }
    ok("r2 BOM \(text.debugDescription): left byte for byte at On and Off", bytes(p.codexConfig) == Data(text.utf8) && i.uninstallCodex() == .nothing && bytes(p.codexConfig) == Data(text.utf8))
  }
  // 6. a refused Off never takes the script their notify runs through; the next Off that works takes it
  putB(p.codexConfig, lf)
  try! i.ensureScript()
  ok("r2 refused Off: On", i.installCodex() == .done && runNotify() == 0 && theirRan())
  let onText = get(p.codexConfig)!
  putB(p.codexConfig, "\u{FEFF}" + onText)   // another program rewrote it with a byte order mark: Master cannot read it as TOML
  let refused = i.uninstallCodex()
  if case .refused = refused {} else { ok("r2 refused Off: refused", false, "\(refused)") }
  i.removeScript(after: [.nothing, refused])
  ok("r2 refused Off: the script stays, so their own notify still runs through Master's line", fm.isExecutableFile(atPath: p.hook.path) && runNotify() == 0 && theirRan())
  ok("r2 refused Off: nothing is noted while Off (the inbox and per chat files are gone)", !fm.fileExists(atPath: p.inbox.path) && !fm.fileExists(atPath: p.sessions.path))
  putB(p.codexConfig, onText + "[projects.\"/x\"]\ntrust_level = \"trusted\"\n")   // read normally again: an edited kept comment instead
  putB(p.codexConfig, get(p.codexConfig)!.replacingOccurrences(of: OrbitInstaller.codexKept + own, with: OrbitInstaller.codexKept + "my old notify was here"))
  let refused2 = i.uninstallCodex()
  if case .refused = refused2 {} else { ok("r2 refused Off (kept comment edited): refused", false, "\(refused2)") }
  i.removeScript(after: [refused2, .nothing])
  ok("r2 refused Off (kept comment edited): the script stays", fm.isExecutableFile(atPath: p.hook.path) && runNotify() == 0 && theirRan())
  putB(p.codexConfig, onText)
  i.removeScript(after: [.nothing, .nothing])
  ok("r2 a file that still runs the script keeps it even when nothing was refused", fm.isExecutableFile(atPath: p.hook.path))
  let later = i.uninstallCodex()
  i.removeScript(after: [.nothing, later])
  ok("r2 the next Off that works takes the script and gives the file back", later == .done && !fm.fileExists(atPath: p.hook.path) && bytes(p.codexConfig) == Data(lf.utf8))
  // 7. fable 3: the cards Off while the orb chains their notify takes only the cards' own lines
  let base = "model = \"gpt-6\"\n\n[tui]\nnotifications = true\n"
  for text in [base, base.replacingOccurrences(of: "\n", with: "\r\n")] {
    putB(p.codexConfig, text)
    ok("r2 cards then orb \(text.debugDescription): both On", a.install(.codex) == .done(nil) && i.installCodex() == .done && i.codexOn() && a.how(.codex) == "notify")
    ok("r2 cards Off under the orb: done, the orb still On", a.uninstall(.codex) == .done(nil) && i.codexOn() && a.how(.codex) == nil)
    let mid = get(p.codexConfig)!
    ok("r2 cards Off under the orb: no line of the cards' is left, and the orb's line no longer runs their script",
       !mid.contains(AiDoneCore.codexComment) && !mid.contains(AiDoneCore.marker) && !mid.contains(OrbitInstaller.codexKept), mid.debugDescription)
    try? fm.removeItem(at: p.dir); try! i.ensureScript()
    ok("r2 cards Off under the orb: the orb's line still runs and notes the turn", runNotify() == 0 && ((try? fm.contentsOfDirectory(atPath: p.inbox.path)) ?? []).filter { $0.hasSuffix(".drop") }.count == 1)
    ok("r2 cards Off then orb Off: the file byte for byte as before either", i.uninstallCodex() == .done && bytes(p.codexConfig) == Data(text.utf8), get(p.codexConfig)?.debugDescription ?? "")
    // the other order still gives the original back
    putB(p.codexConfig, text)
    ok("r2 cards then orb, orb Off first then cards Off: byte for byte", a.install(.codex) == .done(nil) && i.installCodex() == .done && i.uninstallCodex() == .done
       && a.uninstall(.codex) == .done(nil) && bytes(p.codexConfig) == Data(text.utf8), get(p.codexConfig)?.debugDescription ?? "")
  }
  // the cards' Off with their own notify chained by the orb (cards used Codex hooks): the orb's line is never touched
  putB(p.codexConfig, lf)
  ok("r2 their notify, orb On, cards On then Off: the orb's line stays as it was", i.installCodex() == .done && { let o = bytes(p.codexConfig); return a.install(.codex) == .done(AiDoneCore.codexTrustNote)
     && a.uninstall(.codex) == .done(nil) && bytes(p.codexConfig) == o }() && i.uninstallCodex() == .done && bytes(p.codexConfig) == Data(lf.utf8))
  ok("r2 the cards know the orb's marks", AiDoneCore.orbitMarker == OrbitFeedCore.marker && AiDoneCore.orbitComment == OrbitInstaller.codexComment && AiDoneCore.orbitKept == OrbitInstaller.codexKept)
  try? fm.removeItem(at: p.home)
}

// ---------- Gate 2 round 3 (astra 5, fable r2 4): another editor strips the comments while the orb is On ----------
// Master's kept copy of the person's notify is a comment. A tool that rewrites config.toml without comments loses it, but
// Master's own line still holds their command after "codex-notify": Off puts it back from there, or, when Master's line is not
// in a shape it can read the command from, Off leaves the working chain (and the script it runs through) alone.
do {
  let p = tempHome(), i = OrbitInstaller(p: p), a = AiInstaller(p: AiPaths(home: p.home))
  try! fm.createDirectory(at: p.codexDir, withIntermediateDirectories: true)
  func putB(_ url: URL, _ text: String) { try! fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true); try! Data(text.utf8).write(to: url) }
  func bytes(_ url: URL) -> Data? { fm.contents(atPath: url.path) }
  /// Every comment line gone, as a tool that reads and writes TOML without comments leaves the file.
  func stripped(_ t: String) -> String {
    t.components(separatedBy: "\n").filter { !AiDoneCore.withoutCR($0).trimmingCharacters(in: .whitespaces).hasPrefix("#") }.joined(separator: "\n")
  }
  let spy = p.home.appendingPathComponent("their notify.sh"), spyOut = p.home.appendingPathComponent("spy.out")
  putB(spy, "#!/bin/sh\nprintf '%s|' \"$@\" > '\(spyOut.path)'\n")
  try! fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: spy.path)
  let payload = #"{"type":"agent-turn-complete","thread-id":"019a-thread-r3","cwd":"/tmp"}"#
  func runNotify() -> Int32 {
    try? fm.removeItem(at: spyOut)
    guard let t = get(p.codexConfig), let line = t.components(separatedBy: "\n").first(where: { $0.hasPrefix("notify") }) else { return -2 }
    guard let argv = OrbitInstaller.tomlStrings(String(AiDoneCore.withoutCR(line).dropFirst("notify = ".count))) else { return -3 }
    return detached(argv + [payload], env: ["HOME": p.home.path, "PATH": "/usr/bin:/bin"])
  }
  let theirRan = { get(spyOut) == "turn-ended|\(payload)|" }
  let own = "notify = [\"\(spy.path)\", \"turn-ended\"]"
  func notifyOf(_ t: String?) -> Toml.Value? { t.flatMap { OrbitInstaller.notifyValue($0) } }

  // 1. LF and CRLF: comments stripped while On; Off brings their command back byte for byte, twice over
  let lf = "# my Codex setup\nmodel = \"gpt-6\"\n\(own)\n\n[tui]\nnotifications = true\n"
  for (name, text) in [("LF", lf), ("CRLF", lf.replacingOccurrences(of: "\n", with: "\r\n"))] {
    putB(p.codexConfig, text)
    try! i.ensureScript()
    ok("r3 \(name) comments stripped: On chains their notify", i.installCodex() == .done && runNotify() == 0 && theirRan())
    putB(p.codexConfig, stripped(get(p.codexConfig)!))
    ok("r3 \(name) comments stripped: Master's line still runs their program", !get(p.codexConfig)!.contains(OrbitInstaller.codexKept) && runNotify() == 0 && theirRan())
    let off = i.uninstallCodex()
    ok("r3 \(name) comments stripped: Off is done", off == .done, "\(off)")
    ok("r3 \(name) comments stripped: their notify comes back, byte for byte as the stripped file had it", bytes(p.codexConfig) == Data(stripped(text).utf8), get(p.codexConfig)?.debugDescription ?? "")
    ok("r3 \(name) comments stripped: nothing of Master's is left", !get(p.codexConfig)!.contains(OrbitFeedCore.marker) && !get(p.codexConfig)!.contains(OrbitInstaller.codexComment))
    i.removeScript(after: [.nothing, off])
    ok("r3 \(name) comments stripped: after Off their own line runs their program without Master", !fm.fileExists(atPath: p.hook.path) && runNotify() == 0 && theirRan())
    let back = get(p.codexConfig)!
    try! i.ensureScript()
    ok("r3 \(name) comments stripped: On and Off again, byte for byte", i.installCodex() == .done && i.uninstallCodex() == .done && get(p.codexConfig) == back && i.uninstallCodex() == .nothing)
  }

  // 2. stripped and reordered (a tool that sorts keys): their command comes back where the notify now is
  let sorted = "model = \"gpt-6\"\n\(own)\napproval_policy = \"on-request\"\n\n[tui]\nnotifications = true\n"
  for crlf in [false, true] {
    let text = crlf ? sorted.replacingOccurrences(of: "\n", with: "\r\n") : sorted
    putB(p.codexConfig, text)
    try! i.ensureScript()
    ok("r3 reordered crlf=\(crlf): On", i.installCodex() == .done)
    let nl = crlf ? "\r\n" : "\n"   // the tool writes the whole file back with one line ending
    var lines = stripped(get(p.codexConfig)!).components(separatedBy: "\n").map(AiDoneCore.withoutCR)
    let ps = lines.remove(at: 1)   // model, Master's line, approval_policy: Master's line goes to the end of the top level
    lines.insert(ps, at: 2)
    lines.swapAt(0, 1)             // approval_policy, model, notify
    putB(p.codexConfig, lines.joined(separator: nl))
    ok("r3 reordered crlf=\(crlf): Off is done", i.uninstallCodex() == .done)
    let want = ["approval_policy = \"on-request\"", "model = \"gpt-6\"", own, "", "[tui]", "notifications = true", ""].joined(separator: nl)
    ok("r3 reordered crlf=\(crlf): their notify is back in its new place, every other byte as the tool left it", bytes(p.codexConfig) == Data(want.utf8), get(p.codexConfig)?.debugDescription ?? "")
    ok("r3 reordered crlf=\(crlf): and runs their program", runNotify() == 0 && theirRan())
  }

  // 3. reordered with the comments kept but left behind: Master's two comments go, their notify comes back at the notify
  putB(p.codexConfig, sorted)
  ok("r3 comments left behind: On", i.installCodex() == .done)
  do {
    var lines = get(p.codexConfig)!.components(separatedBy: "\n")   // model, Master comment, kept, Master line, approval_policy
    let ps = lines.remove(at: 3); lines.insert(ps, at: 4)
    putB(p.codexConfig, lines.joined(separator: "\n"))
    ok("r3 comments left behind: Off is done", i.uninstallCodex() == .done)
    let t = get(p.codexConfig) ?? ""
    ok("r3 comments left behind: their notify back, no comment of Master's left", t == "model = \"gpt-6\"\napproval_policy = \"on-request\"\n\(own)\n\n[tui]\nnotifications = true\n", t.debugDescription)
  }

  // 4. spellings Master does not write itself: single quotes, a quoted key, a quote and a control character in a word
  for mine in ["notify = ['/usr/local/bin/my notify', 'a\"b']", "\"notify\" = [\"\(spy.path)\", \"turn-ended\"]", "notify = [\"/usr/bin/printf\", \"a\\u0001b\\tc\\\\d\"]"] {
    let text = "model = \"gpt-6\"\n\(mine)\n\n[tui]\nnotifications = true\n"
    putB(p.codexConfig, text)
    ok("r3 \(mine): On", i.installCodex() == .done)
    putB(p.codexConfig, stripped(get(p.codexConfig)!))
    ok("r3 \(mine): Off after comments stripped is done", i.uninstallCodex() == .done)
    let t = get(p.codexConfig) ?? ""
    ok("r3 \(mine): the same command and words come back, the rest of the file as it was", Toml.sameBut(text, t, notify: notifyOf(text)) && notifyOf(t) == notifyOf(text) && !t.contains(OrbitFeedCore.marker), t.debugDescription)
  }

  // 5. no notify of theirs: comments stripped, Off takes Master's line and invents nothing
  for text in ["model = \"gpt-6\"\n\n[tui]\nnotifications = true\n", "model = \"gpt-6\"\r\n\r\n[tui]\r\nnotifications = true\r\n"] {
    putB(p.codexConfig, text)
    ok("r3 no notify of theirs \(text.debugDescription): On", i.installCodex() == .done)
    putB(p.codexConfig, stripped(get(p.codexConfig)!))
    ok("r3 no notify of theirs \(text.debugDescription): Off leaves no notify and the file as it was", i.uninstallCodex() == .done && bytes(p.codexConfig) == Data(text.utf8) && notifyOf(get(p.codexConfig)) == nil, get(p.codexConfig)?.debugDescription ?? "")
  }

  // 6. Master's line in a shape it cannot read the command from, and no kept copy: Off leaves the working chain alone
  putB(p.codexConfig, lf)
  try! i.ensureScript()
  ok("r3 unreadable chain: On", i.installCodex() == .done)
  let odd = stripped(get(p.codexConfig)!).replacingOccurrences(of: "notify = [\"/bin/sh\", ", with: "notify = [\"/bin/sh\", \"-e\", ")
  putB(p.codexConfig, odd)
  ok("r3 unreadable chain: the edited line still runs their program", runNotify() == 0 && theirRan())
  let refused = i.uninstallCodex()
  if case .refused = refused {} else { ok("r3 unreadable chain: Off is refused", false, "\(refused)") }
  i.removeScript(after: [.nothing, refused])
  ok("r3 unreadable chain: the file byte for byte, the script kept, their program still runs", bytes(p.codexConfig) == Data(odd.utf8) && fm.isExecutableFile(atPath: p.hook.path) && runNotify() == 0 && theirRan())
  for bad in [["/bin/sh", p.hook.path, "codex-notify", spy.path, p.hook.path], ["/bin/sh", p.hook.path, "codex", spy.path], ["/bin/zsh", p.hook.path, "codex-notify", spy.path]] {
    let t = "notify = [" + bad.map(AiDoneCore.tomlString).joined(separator: ", ") + "]\nmodel = \"gpt-6\"\n"
    ok("r3 unreadable chain \(bad.count) words: Off with no kept copy is refused and the file left as it was", OrbitInstaller.codexRemoving(t) == nil)
  }
  ok("r3 the command after codex-notify is the person's", OrbitInstaller.chained(["/bin/sh", p.hook.path, "codex-notify", spy.path, "turn-ended"]) == [spy.path, "turn-ended"]
     && OrbitInstaller.chained(["/bin/sh", p.hook.path, "codex-notify"]) == [] && OrbitInstaller.chained(["/bin/sh", "/tmp/hook.sh", "codex-notify", "x"]) == nil)

  // 7. the cards' notify chained by the orb, comments stripped: the orb's Off gives the cards' line back, still working
  let base = "model = \"gpt-6\"\n\n[tui]\nnotifications = true\n"
  putB(p.codexConfig, base)
  ok("r3 cards then orb, comments stripped: both On", a.install(.codex) == .done(nil) && i.installCodex() == .done)
  let cardsValue = OrbitInstaller.chained(OrbitInstaller.notifyValue(get(p.codexConfig)!).flatMap { if case .arr(let v) = $0 { return v.compactMap { if case .str(let s) = $0 { return s }; return nil } }; return nil } ?? [])
  putB(p.codexConfig, stripped(get(p.codexConfig)!))
  ok("r3 cards then orb, comments stripped: the orb's Off gives the cards' notify back", i.uninstallCodex() == .done && a.how(.codex) == "notify" && !get(p.codexConfig)!.contains(OrbitFeedCore.marker)
     && notifyOf(get(p.codexConfig)) == cardsValue.map { .arr($0.map { .str($0) }) }, get(p.codexConfig)?.debugDescription ?? "")
  ok("r3 cards then orb, comments stripped: then the cards' Off takes their own line", a.uninstall(.codex) == .done(nil) && notifyOf(get(p.codexConfig)) == nil)
  try? fm.removeItem(at: p.home)
}

// ORBIT_EVIDENCE=<folder>: leaves what the installer does to the made up settings there, and the script as Master writes it
if let dir = ProcessInfo.processInfo.environment["ORBIT_EVIDENCE"], !dir.isEmpty {
  let out = URL(fileURLWithPath: dir)
  let p = tempHome(), i = OrbitInstaller(p: p)
  put(p.claudeSettings, CC_SETTINGS)   // 1.88 orbfix: a file written as Claude Code writes it, so the byte for byte Off shows
  put(p.codexConfig, "# my Codex setup\nmodel = \"gpt-6\"\nnotify = [\"/Users/someone/.codex/computer-use/Codex Computer Use.app/Contents/MacOS/SkyComputerUseClient\", \"turn-ended\"]\n\n[tui]\nnotifications = true\n")
  try! i.ensureScript()
  put(out.appendingPathComponent("settings-before.json"), get(p.claudeSettings)!)
  put(out.appendingPathComponent("config-before.toml"), get(p.codexConfig)!)
  _ = i.installClaude(interrupt: true); _ = i.installCodex()
  let home = p.home.path
  put(out.appendingPathComponent("settings-after-install.json"), get(p.claudeSettings)!.replacingOccurrences(of: home, with: "~"))
  put(out.appendingPathComponent("config-after-install.toml"), get(p.codexConfig)!.replacingOccurrences(of: home, with: "~"))
  put(out.appendingPathComponent("hook.sh"), get(p.hook)!)
  _ = i.uninstallClaude(); _ = i.uninstallCodex()
  put(out.appendingPathComponent("settings-after-off.json"), get(p.claudeSettings)!)
  put(out.appendingPathComponent("config-after-off.toml"), get(p.codexConfig)!)
  try? fm.removeItem(at: p.home)
}
print("\(passed) Dynamic Orb feed checks passed")
