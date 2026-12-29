// AI chat finished cards, the pure part (V1.53, the developer 12 Nov 2026: every Master user gets the "Claude finished" card, and
// other AI tools too). Foundation only, no AppKit, so tests/aidone-test.sh can build it alone. AiDone.swift runs it.
//
// How a card gets to Master without any server or key:
// 1. Settings, AI chat finished cards, On for a tool: Master writes a small shell script (hookScript) to
//    ~/Library/PS/ai-done/hook.sh and adds one line that runs it to that tool's own settings. Everything already in
//    those settings stays; a copy of the file as it was is kept beside it (<file>.ps-backup) before every change.
// 2. The tool finishes a chat and runs the script. The script keeps only which tool, the chat's id, its folder and,
//    for Claude Code, where its transcript is, in a file in ~/Library/PS/ai-done/inbox that only this user can read.
//    Never the prompt or the answer: the script picks those few fields out of what the tool passes (plutil) and
//    throws the rest away. It sends nothing anywhere.
// 3. Master on the Mac picks the file up (AiDone.swift), works out the chat's name and, for Claude Code, whether the chat
//    is really finished (the hold rules of the developer's own hook, ~/.claude/hooks/ps-chat-done.mts, ported in
//    claudeTranscript below), and hands the page {tool, id, chat, at}. The page keeps it in the encrypted settings
//    like any finished chat (web src/aidone.ts); the file is deleted once the page has it.
// Off takes out exactly the lines Master added (found by the script's path), and the script and its folder when no tool
// uses them. A settings file Master made itself (there was none) is removed again when nothing else is in it.
//
// Which tools (checked 12 Nov 2026 against each tool's own documentation):
// - Claude Code (the terminal and the Claude app's Code tab): ~/.claude/settings.json, hooks.Stop.
// - OpenAI Codex CLI: ~/.codex/config.toml top level `notify` (runs on agent-turn-complete, no trust step). When the
//   person already has their own notify program, Master leaves it alone and uses ~/.codex/hooks.json, hooks.Stop
//   instead, which Codex runs only once the person trusts it in Codex (/hooks).
// - Gemini CLI: ~/.gemini/settings.json, hooks.AfterAgent (timeout in milliseconds).
// - Cursor (its agent, and cursor-agent): ~/.cursor/hooks.json, version 1, hooks.stop, only when status is completed.
// - The ChatGPT app and the Claude app's own chats have no hook or any other way to say a reply finished, so Master
//   cannot show a card for them (and never watches their windows to guess).
// The developer's Mac: his own Claude Code hook (ps-chat-done.mts, a sealed package to his vault) is found and left alone, so
// Claude Code shows "On through your own hook" and nothing is doubled.
import Foundation

enum AiTool: String, CaseIterable {
  case claude, codex, gemini, cursor
  var name: String {
    switch self { case .claude: return "Claude Code"; case .codex: return "Codex"; case .gemini: return "Gemini CLI"; case .cursor: return "Cursor" }
  }
}

/// Where everything lives, from one home folder (a temp folder in the tests).
struct AiPaths {
  let home: URL
  var dir: URL { home.appendingPathComponent("Library/PS/ai-done") }
  var hook: URL { dir.appendingPathComponent("hook.sh") }
  var inbox: URL { dir.appendingPathComponent("inbox") }
  var state: URL { dir.appendingPathComponent("state.json") }
  var claudeSettings: URL { home.appendingPathComponent(".claude/settings.json") }
  var codexConfig: URL { home.appendingPathComponent(".codex/config.toml") }
  var codexHooks: URL { home.appendingPathComponent(".codex/hooks.json") }
  var geminiSettings: URL { home.appendingPathComponent(".gemini/settings.json") }
  var cursorHooks: URL { home.appendingPathComponent(".cursor/hooks.json") }
  /// The folder each tool keeps its settings in: the tool counts as on this Mac when it is there.
  func toolDir(_ t: AiTool) -> URL {
    switch t { case .claude: return home.appendingPathComponent(".claude"); case .codex: return home.appendingPathComponent(".codex")
    case .gemini: return home.appendingPathComponent(".gemini"); case .cursor: return home.appendingPathComponent(".cursor") }
  }
  /// The command line that runs the script for a tool (the path quoted for the shell the tools run it with).
  func command(_ t: AiTool) -> String { "/bin/sh '\(hook.path.replacingOccurrences(of: "'", with: "'\\''"))' \(t.rawValue)" }
}

enum AiDoneCore {
  /// What marks a line Master added: the script's place, which nothing else uses.
  static let marker = "/Library/PS/ai-done/hook.sh"
  /// The developer's own Claude Code hook (a sealed package straight to his vault): found, never touched.
  static let ownHookMark = "ps-chat-done"
  static let codexComment = "# Added by PS: AI chat finished cards. Switch it off in PS Settings to remove it."
  /// The Dynamic Orb's marks in config.toml (equal to OrbitFeedCore.marker, OrbitInstaller.codexComment and codexKept;
  /// orbit-feed-test checks it). When the orb chains the cards' notify, the cards' Off takes only the cards' part.
  static let orbitMarker = "/Library/PS/orbit/hook.sh"
  static let orbitComment = "# Added by PS: Dynamic Orb. Switch it off in PS Settings to remove it."
  static let orbitKept = "# PS kept your own notify here, it still runs: "

  // MARK: - the script

  /// The hook script. POSIX sh and macOS's own plutil only (a friend's Mac may have no node or python).
  static func hookScript() -> String {
    #"""
    #!/bin/sh
    # Added by Master (Settings, AI chat finished cards). Tells Master on this Mac that an AI chat finished.
    # It keeps only which tool, the chat's id, its folder and (Claude Code) where its transcript is, in a file only
    # you can read, for Master to pick up. Never the prompt or the answer. Nothing is sent anywhere.
    # Switching the setting off in Master removes this file and the line that runs it.
    tool="$1"
    case "$tool" in claude|codex|gemini|cursor) ;; *) exit 0 ;; esac
    dir="$HOME/Library/PS/ai-done/inbox"
    if [ -d "$dir" ]; then
      if [ "$tool" = codex ] && [ -n "$2" ]; then raw="$2"; else raw="$(cat)"; fi
      get() { printf '%s' "$raw" | /usr/bin/plutil -extract "$1" raw -o - - 2>/dev/null | tr -d '\r\n' | head -c 600; }
      ok=1; id=""; cwd=""; tp=""
      case "$tool" in
        claude) [ "$(get hook_event_name)" = Stop ] || ok=0; [ "$(get stop_hook_active)" = true ] && ok=0
                id="$(get session_id)"; cwd="$(get cwd)"; tp="$(get transcript_path)" ;;
        codex)  if [ "$(get type)" = agent-turn-complete ]; then id="$(get thread-id)"
                elif [ "$(get hook_event_name)" = Stop ]; then [ "$(get stop_hook_active)" = true ] && ok=0; id="$(get session_id)"
                else ok=0; fi
                cwd="$(get cwd)" ;;
        gemini) [ "$(get hook_event_name)" = AfterAgent ] || ok=0; [ "$(get stop_hook_active)" = true ] && ok=0
                id="$(get session_id)"; cwd="$(get cwd)" ;;
        cursor) [ "$(get status)" = completed ] || ok=0
                id="$(get conversation_id)"; cwd="$(get workspace_roots.0)" ;;
      esac
      if [ "$ok" = 1 ] && [ -n "$id" ]; then
        umask 077
        now="$(date +%s)"; f="$dir/.$tool.$$.tmp"
        { printf 'tool=%s\n' "$tool"; printf 'id=%s\n' "$id"; printf 'cwd=%s\n' "$cwd"; printf 'transcript=%s\n' "$tp"; printf 'at=%s\n' "$now"; } > "$f" \
          && mv -f "$f" "$dir/$tool.$now.$$.drop"
      fi
    fi
    [ "$tool" = codex ] && [ -n "$2" ] || printf '{}\n'
    exit 0

    """#
  }

  // MARK: - JSON settings (Claude Code, Codex hooks.json, Gemini CLI, Cursor)

  enum Shape { case grouped(event: String, matcher: String?, entry: [String: Any]), flat(event: String, entry: [String: Any]) }

  /// What Master adds to a tool's JSON settings, by tool.
  static func shape(_ t: AiTool, codexHooks: Bool = false, paths: AiPaths) -> Shape {
    let cmd = paths.command(t)
    switch t {
    case .claude: return .grouped(event: "Stop", matcher: nil, entry: ["type": "command", "command": cmd, "timeout": 10])
    case .codex: return .grouped(event: "Stop", matcher: nil, entry: ["type": "command", "command": cmd, "timeout": 10])
    case .gemini: return .grouped(event: "AfterAgent", matcher: "*", entry: ["name": "ps-ai-done", "type": "command", "command": cmd, "timeout": 5000])
    case .cursor: return .flat(event: "stop", entry: ["command": cmd, "timeout": 5])
    }
  }

  /// `marker`: the Dynamic Orb (OrbitFeedCore.swift) adds and removes its own lines through the same code, by its own script's place.
  static func isOurs(_ v: Any, marker: String = AiDoneCore.marker) -> Bool { ((v as? [String: Any])?["command"] as? String)?.contains(marker) == true }

  /// Parses a settings file: nil text (no file) is an empty object; anything that is not a JSON object is nil
  /// (comments, a typo): Master then leaves the file alone.
  static func parseObject(_ text: String?) -> [String: Any]? {
    guard let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return [:] }
    return (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any]
  }

  static func render(_ o: [String: Any]) -> String {
    let d = (try? JSONSerialization.data(withJSONObject: o, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])) ?? Data("{}".utf8)
    return String(decoding: d, as: UTF8.self) + "\n"
  }

  /// True when the settings already run Master's script for this shape's event.
  static func hasOurs(_ o: [String: Any], _ s: Shape, marker: String = AiDoneCore.marker) -> Bool {
    let hooks = o["hooks"] as? [String: Any] ?? [:]
    let ours = { (v: Any) in isOurs(v, marker: marker) }
    switch s {
    case .grouped(let ev, _, _): return (hooks[ev] as? [Any] ?? []).contains { (($0 as? [String: Any])?["hooks"] as? [Any] ?? []).contains(where: ours) }
    case .flat(let ev, _): return (hooks[ev] as? [Any] ?? []).contains(where: ours)
    }
  }

  /// The developer's own Claude Code hook in these settings.
  static func hasOwnHook(_ o: [String: Any]) -> Bool {
    let hooks = o["hooks"] as? [String: Any] ?? [:]
    return (hooks["Stop"] as? [Any] ?? []).contains { (($0 as? [String: Any])?["hooks"] as? [Any] ?? []).contains {
      ((($0 as? [String: Any])?["command"] as? String) ?? "").contains(ownHookMark) } }
  }

  /// The settings with Master's line added at the end of that event's list. Everything else stays as it was.
  static func adding(_ o: [String: Any], _ s: Shape, cursorVersion: Bool = false, marker: String = AiDoneCore.marker) -> [String: Any] {
    if hasOurs(o, s, marker: marker) { return o }
    var o = o
    var hooks = o["hooks"] as? [String: Any] ?? [:]
    switch s {
    case .grouped(let ev, let matcher, let entry):
      var list = hooks[ev] as? [Any] ?? []
      var group: [String: Any] = ["hooks": [entry]]
      if let matcher { group["matcher"] = matcher }
      list.append(group)
      hooks[ev] = list
    case .flat(let ev, let entry):
      var list = hooks[ev] as? [Any] ?? []
      list.append(entry)
      hooks[ev] = list
    }
    o["hooks"] = hooks
    if cursorVersion && o["version"] == nil { o["version"] = 1 }
    return o
  }

  /// The settings with every line Master added taken out (only those). A group or event list left empty by that goes too,
  /// unless `keepEmpty` says it was there before Master (the event's name, nil for `hooks` itself): then it stays, empty.
  static func removing(_ o: [String: Any], marker: String = AiDoneCore.marker, keepEmpty: ((String?) -> Bool)? = nil) -> [String: Any] {
    guard var hooks = o["hooks"] as? [String: Any] else { return o }
    let isOurs = { (v: Any) in AiDoneCore.isOurs(v, marker: marker) }
    var changed = false
    for (ev, v) in hooks {
      guard let list = v as? [Any] else { continue }
      var out: [Any] = []
      var touched = false
      for item in list {
        if isOurs(item) { touched = true; continue }                       // flat (Cursor)
        if var g = item as? [String: Any], let inner = g["hooks"] as? [Any], inner.contains(where: isOurs) {
          touched = true
          let kept = inner.filter { !isOurs($0) }
          if kept.isEmpty { continue }
          g["hooks"] = kept
          out.append(g)
          continue
        }
        out.append(item)
      }
      guard touched else { continue }
      changed = true
      if out.isEmpty && keepEmpty?(ev) != true { hooks.removeValue(forKey: ev) } else { hooks[ev] = out }
    }
    guard changed else { return o }
    var o = o
    if hooks.isEmpty && keepEmpty?(nil) != true { o.removeValue(forKey: "hooks") } else { o["hooks"] = hooks }
    return o
  }

  /// Nothing left but what Master put there itself (Cursor's version number): a file Master made can go again.
  static func isEmptyAfterRemove(_ o: [String: Any], cursor: Bool) -> Bool {
    o.isEmpty || (cursor && o.count == 1 && o["version"] != nil)
  }

  // MARK: - Codex config.toml, the top level notify

  static func tomlString(_ s: String) -> String {
    var o = "\""
    for u in s.unicodeScalars {
      switch u {
      case "\\": o += "\\\\"
      case "\"": o += "\\\""
      case "\t": o += "\\t"
      default: if u.value < 0x20 || u.value == 0x7f { o += String(format: "\\u%04X", u.value) } else { o.unicodeScalars.append(u) }
      }
    }
    return o + "\""
  }
  static func codexNotifyLine(_ p: AiPaths) -> String { "notify = [\(tomlString("/bin/sh")), \(tomlString(p.hook.path)), \(tomlString("codex"))]" }

  /// The top level `notify` in a config.toml: none, Master's own, or the person's own (left alone). Read as TOML, so a
  /// quoted key is the same key; a file that is not valid TOML counts as theirs, so Master never writes into it.
  enum CodexNotify: Equatable { case none, ours, theirs }
  static func codexNotify(_ toml: String) -> CodexNotify {
    guard let doc = Toml.parse(toml) else { return .theirs }
    guard let v = doc.root["notify"] else { return .none }
    if case .arr(let a) = v, a.contains(where: { if case .str(let s) = $0 { return s.contains(marker) }; return false }) { return .ours }
    return .theirs
  }
  /// Master's notify put at the very top of the file (always top level), with a comment saying who added it.
  static func addingNotify(_ toml: String, _ p: AiPaths) -> String {
    let head = codexComment + "\n" + codexNotifyLine(p) + "\n"
    return toml.isEmpty ? head : head + (toml.hasPrefix("\n") ? "" : "\n") + toml
  }
  /// A line without the carriage return a CRLF file leaves on it when split at "\n" (the line goes back with it).
  static func withoutCR(_ line: String) -> String { line.hasSuffix("\r") ? String(line.dropLast()) : line }
  private static func notifyIndex(_ lines: [String]) -> Int? {
    lines.firstIndex(where: { let t = $0.trimmingCharacters(in: .whitespaces); return t.hasPrefix("notify") && t.contains(marker) })
  }
  /// The file with exactly the lines Master added taken out (its notify, its comment and the blank line it left).
  /// Gate 2 r2 (fable 3): when that notify is the Dynamic Orb's line chaining the cards' own, only the cards' part goes:
  /// the chained words, the orb's kept copy of the cards' line and the cards' comment. The orb's line stays and runs.
  static func removingNotify(_ toml: String) -> String {
    var lines = toml.components(separatedBy: "\n")
    guard let i = notifyIndex(lines) else { return toml }
    if lines[i].contains(orbitMarker) {
      guard let line = orbitUnchained(lines[i]) else { return toml }
      lines[i] = line
      var at = i
      if at > 0 && withoutCR(lines[at - 1]).hasPrefix(orbitKept) && lines[at - 1].contains(marker) { lines.remove(at: at - 1); at -= 1 }
      if at > 1 && withoutCR(lines[at - 1]) == orbitComment && withoutCR(lines[at - 2]) == codexComment { lines.remove(at: at - 2) }
      return lines.joined(separator: "\n")
    }
    lines.remove(at: i)
    var at = i
    if i > 0 && withoutCR(lines[i - 1]) == codexComment { lines.remove(at: i - 1); at = i - 1 }
    if at == 0 && lines.first.map(withoutCR) == "" && lines.count > 1 { lines.removeFirst() }   // the blank line Master put after its two
    return lines.joined(separator: "\n")
  }
  /// The Dynamic Orb's notify line without the cards' notify chained after it, nil when it is not exactly that.
  static func orbitUnchained(_ line: String) -> String? {
    guard case .arr(let items)? = Toml.parse(withoutCR(line))?.root["notify"] else { return nil }
    let words = items.compactMap { v -> String? in if case .str(let s) = v { return s }; return nil }
    guard words.count == items.count, words.count > 3, words[1].hasSuffix(orbitMarker), words[2] == "codex-notify",
          words.dropFirst(3).contains(where: { $0.contains(marker) }) else { return nil }
    return "notify = [" + words.prefix(3).map(tomlString).joined(separator: ", ") + "]" + (line.hasSuffix("\r") ? "\r" : "")
  }
  /// The top level notify `removingNotify` leaves: none, or the Dynamic Orb's own when it chained the cards'.
  static func notifyAfterRemoving(_ toml: String) -> Toml.Value? {
    let lines = toml.components(separatedBy: "\n")
    guard let i = notifyIndex(lines), lines[i].contains(orbitMarker), let line = orbitUnchained(lines[i]) else { return nil }
    return Toml.parse(withoutCR(line))?.root["notify"]
  }

  // MARK: - a file the script left

  struct Drop: Equatable { var tool: AiTool; var id: String; var cwd: String; var transcript: String; var at: Date }
  static func parseDrop(_ text: String) -> Drop? {
    var f: [String: String] = [:]
    for line in text.split(separator: "\n") {
      guard let eq = line.firstIndex(of: "=") else { continue }
      f[String(line[..<eq])] = String(line[line.index(after: eq)...])
    }
    guard let tool = f["tool"].flatMap(AiTool.init(rawValue:)) else { return nil }
    let id = String((f["id"] ?? "").filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }.prefix(36))
    guard !id.isEmpty else { return nil }
    let at = Double(f["at"] ?? "").map { Date(timeIntervalSince1970: $0) } ?? Date()
    return Drop(tool: tool, id: id, cwd: f["cwd"] ?? "", transcript: f["transcript"] ?? "", at: at)
  }

  /// A folder's last part: the chat's name for tools that have no names of their own.
  static func folderName(_ cwd: String) -> String {
    let n = (cwd as NSString).lastPathComponent
    return n.isEmpty || n == "/" ? "" : n
  }

  // MARK: - a chat's name, never a raw id (V1.56)
  // The developer, 13 Nov 2026: friends' cards showed "a random looking id" where the chat's name should be. Two causes, both
  // fixed here. Claude Code no longer writes the prompt's words into its "last-prompt" records (only an id), so a chat
  // with no title record fell straight through to its folder; and in the Claude app's Code tab that folder is a
  // worktree with a made up name and a hex tail ("dazzling-taussig-91586f"). The developer never saw it: his own hook names his
  // chats, and nearly every chat on his Mac has a title record. The order now: the chat's title (the transcript's
  // newest, else the Claude app's own, else the tool's own index), its first prompt shortened, the folder, and never
  // an id: a worktree gives its project's folder, a folder that is only an id or a scratch space gives nothing, and
  // the card then says "A Claude chat".

  /// The first `words` words of a prompt, on one line.
  static func shortPrompt(_ s: String, words: Int = 8) -> String {
    s.split(whereSeparator: { $0.isWhitespace }).prefix(words).joined(separator: " ")
  }
  /// A prompt as the person typed it: the app's and the tool's own tags (<system-reminder>, <ide_opened_file>,
  /// <command-name> and the like, with what is inside them) taken out. Empty when nothing of theirs is left.
  static func promptText(_ s: String) -> String {
    var t = s
    if let re = try? NSRegularExpression(pattern: #"<([A-Za-z][\w:-]*)(?:\s[^>]*)?>[\s\S]*?</\1>"#) {
      t = re.stringByReplacingMatches(in: t, range: NSRange(t.startIndex..., in: t), withTemplate: " ")
    }
    if let re = try? NSRegularExpression(pattern: #"</?[A-Za-z][\w:-]*(?:\s[^>]*)?/?>"#) {
      t = re.stringByReplacingMatches(in: t, range: NSRange(t.startIndex..., in: t), withTemplate: " ")
    }
    t = t.trimmingCharacters(in: .whitespacesAndNewlines)
    if t.hasPrefix("# AGENTS.md") || t.hasPrefix("Caveat: ") || t.contains(subMark) { return "" }
    return t
  }
  /// Looks like an id rather than a name (the developer, 13 Nov 2026: friends saw "a long jumble of letters and numbers"):
  /// a UUID anywhere; only hex digits and dashes (8 or more); an id with its kind in front ("session_01Prc...",
  /// "local_50ec...", "msg_..."); or one long word of letters and numbers that keeps switching between them. A name
  /// with a space in it is a name ("Fix the login page", "V1.48 Sentry mode").
  static func idLike(_ s: String) -> Bool {
    let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
    if t.range(of: #"[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}"#, options: .regularExpression) != nil { return true }
    if t.contains(where: { $0.isWhitespace }) { return false }
    if t.count >= 8 && t.range(of: #"^[0-9a-fA-F_-]+$"#, options: .regularExpression) != nil && t.contains(where: { $0.isNumber }) { return true }
    if t.range(of: #"^(?i:session|sess|local|msg|toolu|req|agent|task|thread|chat|conv|conversation|run|cse|bridge)[_-][A-Za-z0-9_-]{8,}$"#, options: .regularExpression) != nil { return true }
    guard t.count >= 14, t.range(of: #"^[A-Za-z0-9_-]+$"#, options: .regularExpression) != nil else { return false }
    let digits = t.filter { $0.isNumber }.count
    var flips = 0, last: Bool?
    for ch in t where ch.isLetter || ch.isNumber { let n = ch.isNumber; if let l = last, l != n { flips += 1 }; last = n }
    let upperInside = t.dropFirst().filter { $0.isUppercase }.count
    return digits >= 3 && (flips >= 4 || (upperInside >= 3 && flips >= 2))
  }
  /// The folder a card may show for a chat: a worktree gives its project's folder ("web", not
  /// "dazzling-taussig-91586f"), the Claude app's scratch spaces and folders that are only an id give "".
  static func chatFolder(_ cwd: String) -> String {
    var path = cwd
    while path.count > 1 && path.hasSuffix("/") { path.removeLast() }
    for mark in ["/.claude/worktrees/", "/.codex/worktrees/", "/.cursor/worktrees/"] {
      if let r = path.range(of: mark) { path = String(path[..<r.lowerBound]); break }
    }
    if path.contains("/Library/Application Support/") || path.contains("/scratch-workspaces/") { return "" }
    let n = folderName(path)
    if n.isEmpty || n.hasPrefix(".") || idLike(n) || n.range(of: #"^scratch-\d{4}-\d{2}-\d{2}"#, options: .regularExpression) != nil { return "" }
    if n == (NSHomeDirectory() as NSString).lastPathComponent && path == NSHomeDirectory() { return "" }   // the home folder is no name
    return n
  }
  /// A name a card may show: one line, at most 120 characters, never an id.
  static func usable(_ s: String?) -> String? {
    guard let s else { return nil }
    let t = s.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    return t.isEmpty || idLike(t) ? nil : String(t.prefix(120))
  }

  /// The Claude app's own title for a Code tab chat (what its sidebar shows): its session files under
  /// ~/Library/Application Support/Claude/claude-code-sessions name the Claude Code session they run. Only files
  /// touched in the last two days are read, and only one that mentions the session is parsed.
  static func claudeAppTitle(sessionId: String, appSupport: URL, now: Date = Date()) -> String? {
    guard !sessionId.isEmpty else { return nil }
    let root = appSupport.appendingPathComponent("Claude/claude-code-sessions")
    let fm = FileManager.default
    guard let e = fm.enumerator(at: root, includingPropertiesForKeys: [.contentModificationDateKey, .isRegularFileKey], options: [.skipsHiddenFiles]) else { return nil }
    var recent: [(URL, Date)] = []
    for case let u as URL in e {
      if e.level > 3 { e.skipDescendants(); continue }
      guard u.pathExtension == "json", u.lastPathComponent.hasPrefix("local_"),
            let v = try? u.resourceValues(forKeys: [.contentModificationDateKey, .isRegularFileKey]), v.isRegularFile == true,
            let m = v.contentModificationDate, now.timeIntervalSince(m) < 2 * 86400 else { continue }
      recent.append((u, m))
    }
    let needle = Data("\"\(sessionId)\"".utf8)
    for (u, _) in recent.sorted(by: { $0.1 > $1.1 }).prefix(400) {
      guard let d = try? Data(contentsOf: u, options: .mappedIfSafe), d.count < 20_000_000, d.range(of: needle) != nil,
            let o = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] else { continue }
      if o["cliSessionId"] as? String == sessionId || o["lastAssistantCliSessionId"] as? String == sessionId, let t = usable(o["title"] as? String) { return t }
    }
    return nil
  }

  /// Codex's own name for a thread (~/.codex/session_index.jsonl, the newest line for it), else its first prompt
  /// shortened, from the thread's rollout file under ~/.codex/sessions.
  static func codexName(threadId: String, home: URL) -> String? {
    guard !threadId.isEmpty else { return nil }
    let codex = home.appendingPathComponent(".codex")
    if let text = try? String(contentsOf: codex.appendingPathComponent("session_index.jsonl"), encoding: .utf8) {
      var name: String?
      for line in text.split(separator: "\n") where line.contains(threadId) {
        if let o = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any], o["id"] as? String == threadId,
           let n = usable(o["thread_name"] as? String) { name = n }
      }
      if let name { return name }
    }
    let fm = FileManager.default
    guard let e = fm.enumerator(at: codex.appendingPathComponent("sessions"), includingPropertiesForKeys: nil, options: [.skipsHiddenFiles]) else { return nil }
    for case let u as URL in e where u.pathExtension == "jsonl" && u.lastPathComponent.hasSuffix("\(threadId).jsonl") {
      guard let text = try? String(contentsOf: u, encoding: .utf8) else { return nil }
      return codexFirstPrompt(text.split(separator: "\n"))
    }
    return nil
  }
  /// A Codex rollout's first prompt from the person, shortened (the instructions and context Codex adds are skipped).
  static func codexFirstPrompt<S: Sequence>(_ lines: S) -> String? where S.Element: StringProtocol {
    for raw in lines {
      let line = String(raw)
      guard line.contains("\"user_message\"") || (line.contains("\"role\":\"user\"") && line.contains("\"input_text\"")),
            let d = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any], let p = d["payload"] as? [String: Any] else { continue }
      var text = ""
      if p["type"] as? String == "user_message" { text = p["message"] as? String ?? "" }
      else if p["type"] as? String == "message", p["role"] as? String == "user", let c = p["content"] as? [Any] {
        text = c.compactMap { ($0 as? [String: Any])?["text"] as? String }.joined(separator: "\n")
      }
      if let n = usable(shortPrompt(promptText(text))) { return n }
    }
    return nil
  }

  /// Gemini CLI's saved chat (~/.gemini/tmp/<project>/chats/*.json) for this session: its first prompt, shortened.
  static func geminiName(sessionId: String, home: URL, now: Date = Date()) -> String? {
    guard !sessionId.isEmpty else { return nil }
    let fm = FileManager.default
    guard let e = fm.enumerator(at: home.appendingPathComponent(".gemini/tmp"), includingPropertiesForKeys: [.contentModificationDateKey], options: [.skipsHiddenFiles]) else { return nil }
    let needle = Data(sessionId.utf8)
    for case let u as URL in e where u.pathExtension == "json" && u.deletingLastPathComponent().lastPathComponent == "chats" {
      guard let m = (try? u.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate, now.timeIntervalSince(m) < 2 * 86400,
            let d = try? Data(contentsOf: u), d.count < 50_000_000, d.range(of: needle) != nil,
            let o = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any], o["sessionId"] as? String == sessionId,
            let msgs = o["messages"] as? [[String: Any]] else { continue }
      for msg in msgs where msg["type"] as? String == "user" {
        let c = msg["content"]
        let text = (c as? String) ?? ((c as? [Any])?.compactMap { ($0 as? [String: Any])?["text"] as? String }.joined(separator: "\n") ?? "")
        if let n = usable(shortPrompt(promptText(text))) { return n }
      }
      return nil
    }
    return nil
  }

  // MARK: - Claude Code's transcript: the chat's name, and whether work it started is still running
  // A port of readTranscript in the developer's ~/.claude/hooks/ps-chat-done.mts (30 and 31 Oct 2026). Same rules: a turn that
  // ends while background agents, background Bash commands or workflows it started are still running shows nothing;
  // the later turn that ends once they are done shows the card. Work over 4 hours old with no end no longer holds.
  // A chat another session started (a sub chat) shows nothing.

  static let staleSeconds: TimeInterval = 4 * 3600
  static let tools = ["Agent", "Task", "Bash", "Workflow", "SendMessage", "TaskStop"]
  static let subMark = "You are a session started from another session"

  /// turn (V1.57): the id of the person's last real prompt ("" when there is none). A chat that ends turn after turn by
  /// itself (its background work reporting in, another session's message, a timer) keeps the same turn, and the page
  /// shows one card for it (web core/chatdone.ts sameFinish). The developer, 13 Nov 2026: the bubble kept coming back
  /// "every like 15 seconds even when there is no chat that finished".
  struct ClaudeInfo: Equatable { var chat: String; var running: Int; var stale: Int; var sub: Bool; var turn: String = "" }

  static func textOf(_ c: Any?) -> String {
    if let s = c as? String { return s }
    if let a = c as? [Any] { return a.map { (($0 as? [String: Any])?["text"] as? String) ?? "" }.joined(separator: "\n") }
    return ""
  }
  static func first(_ pattern: String, _ s: String) -> String? {
    guard let re = try? NSRegularExpression(pattern: pattern), let m = re.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)),
          m.numberOfRanges > 1, let r = Range(m.range(at: 1), in: s) else { return nil }
    return String(s[r])
  }
  static func date(_ v: Any?) -> Date? {
    guard let s = v as? String else { return nil }
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let d = f.date(from: s) { return d }
    f.formatOptions = [.withInternetDateTime]
    return f.date(from: s)
  }

  static func claudeTranscript<S: Sequence>(_ lines: S, cwd: String, now: Date = Date(), appTitle: String? = nil, sessionId: String = "") -> ClaudeInfo where S.Element: StringProtocol {
    var title = "", aiTitle = "", agent = "", prompt = "", firstAsk = "", sub = false, turn = ""
    var live: [String: Date] = [:]
    var calls: [String: String] = [:]
    for raw in lines {
      let line = String(raw)
      let named = line.contains("\"custom-title\"") || line.contains("\"agent-name\"") || line.contains("\"last-prompt\"") || line.contains("\"ai-title\"")
      let jobs = line.contains("<task-notification>") || line.contains("in background") || line.contains("moved to the background")
        || line.contains("Async agent launched") || line.contains("async_launched") || line.contains("backgroundTaskId") || line.contains("resumedAgentId")
        || line.contains("Successfully stopped task")
        || (line.contains("\"tool_use\"") && tools.contains { line.contains("\"name\":\"\($0)\"") })
      let marked = !sub && line.contains(subMark)
      // The person's first prompt (V1.56): the name when there is no title, now that "last-prompt" holds no words.
      let asks = line.contains("\"type\":\"user\"") && !line.contains("\"tool_result\"")
      if !named && !jobs && !marked && !asks { continue }
      guard let d = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any] else { continue }   // a line still being written
      let type = d["type"] as? String ?? ""
      let side = d["isSidechain"] as? Bool == true
      let msg = d["message"] as? [String: Any]
      let content = msg?["content"]
      if marked && !side {
        let toolResult = (content as? [Any])?.contains { ($0 as? [String: Any])?["type"] as? String == "tool_result" } == true
        if type == "attachment" || type == "queue-operation" || (type == "user" && !toolResult) { sub = true }
      }
      if asks && type == "user" && !side && d["isMeta"] as? Bool != true && msg?["role"] as? String == "user" {
        let words = promptText(textOf(content))
        if firstAsk.isEmpty { firstAsk = shortPrompt(words) }
        // The person's own prompt (V1.57): words of theirs or a picture, typed by a person (Claude Code marks what
        // the app or another session put in with another origin), never a summary of an earlier part of the chat.
        let picture = (content as? [Any])?.contains { ($0 as? [String: Any])?["type"] as? String == "image" } == true
        let by = (d["origin"] as? [String: Any])?["kind"] as? String
        if (by == nil || by == "human") && d["isCompactSummary"] as? Bool != true && (!words.isEmpty || picture),
           let id = (d["promptId"] as? String) ?? (d["uuid"] as? String), !id.isEmpty {
          turn = String(id.filter { $0.isLetter || $0.isNumber || $0 == "-" }.prefix(40))
        }
      }
      if type == "ai-title", let t = d["aiTitle"] as? String, !t.isEmpty { aiTitle = t }   // Claude Code's own title (V1.56): terminal chats too
      if type == "custom-title", let t = d["customTitle"] as? String, !t.isEmpty { title = t }
      else if type == "agent-name", let t = d["agentName"] as? String, !t.isEmpty { agent = t }
      else if type == "last-prompt", let t = d["lastPrompt"] as? String, !t.isEmpty, prompt.isEmpty { prompt = t }
      if !jobs || side { continue }
      let at = date(d["timestamp"]) ?? now
      // A job finishing: the notification Claude Code queues and then hands to the chat. Only these records count.
      let att = d["attachment"] as? [String: Any]
      let note: String = type == "queue-operation" ? (d["content"] as? String ?? "")
        : type == "attachment" && att?["type"] as? String == "queued_command" ? (att?["prompt"] as? String ?? "")
        : type == "user" && msg?["role"] as? String == "user" ? textOf(content) : ""
      if note.hasPrefix("<task-notification>"), let id = first(#"<task-id>([\w-]+)</task-id>"#, note),
         let status = first(#"<status>(\w+)</status>"#, note), status != "running" { live.removeValue(forKey: id) }
      guard let blocks = content as? [Any] else { continue }
      if type == "assistant" {
        for b in blocks { if let b = b as? [String: Any], b["type"] as? String == "tool_use", let name = b["name"] as? String, tools.contains(name), let id = b["id"] as? String { calls[id] = name } }
      }
      if type != "user" { continue }
      let results = blocks.compactMap { $0 as? [String: Any] }.filter { $0["type"] as? String == "tool_result" }
      for b in results {
        guard let useId = b["tool_use_id"] as? String, let tool = calls[useId] else { continue }
        let r = results.count == 1 ? d["toolUseResult"] as? [String: Any] : nil
        let t = textOf(b["content"])
        var j = r
        if tool == "SendMessage" || tool == "TaskStop", let parsed = try? JSONSerialization.jsonObject(with: Data(t.utf8), options: [.fragmentsAllowed]) {
          j = parsed as? [String: Any]
        }
        var id: String?
        switch tool {
        case "Agent", "Task": id = r != nil ? (r?["status"] as? String == "async_launched" ? r?["agentId"] as? String : nil) : first(#"^Async agent launched successfully[\s\S]*?agentId: (\w+)"#, t)
        case "Bash": id = r != nil ? r?["backgroundTaskId"] as? String : first(#"^Command (?:running in background with ID: |was moved to the background \(ID: )(\w+)"#, t)
        case "Workflow": id = r != nil ? (r?["status"] as? String == "async_launched" ? r?["taskId"] as? String : nil) : first(#"^Workflow launched in background\. Task ID: (\w+)"#, t)
        case "SendMessage": id = j?["resumedAgentId"] as? String
        default: id = nil
        }
        if let id, !id.isEmpty { live[id] = at }
        if tool == "TaskStop", let m = j?["message"] as? String, let stopped = first(#"^Successfully stopped task: (\w+)"#, m) { live.removeValue(forKey: stopped) }
      }
    }
    let ages = live.values.map { now.timeIntervalSince($0) }
    // The person renamed it, Claude Code titled it, the Claude app's sidebar, the agent name, the first prompt, then the
    // folder. Nothing that is, or holds, the chat's own id.
    let names: [String?] = [title, aiTitle, appTitle, agent, firstAsk, shortPrompt(promptText(prompt)), chatFolder(cwd)]
    let own = sessionId.count >= 6 ? sessionId : nil
    let name = names.lazy.compactMap { usable($0) }.first { n in own.map { !n.contains($0) } ?? true } ?? "A Claude chat"
    return ClaudeInfo(chat: name, running: ages.filter { $0 < staleSeconds }.count, stale: ages.filter { $0 >= staleSeconds }.count, sub: sub, turn: turn)
  }

  // MARK: - what a file becomes

  /// turn: the person's last prompt (Claude Code only, "" otherwise), so the page knows a repeat from news (V1.57).
  enum Verdict: Equatable { case card(tool: AiTool, id: String, chat: String, at: Date, turn: String = ""), held(Int), skipped(String) }

  /// A file the script left, turned into a card (or why not). `lines` reads a Claude Code transcript; `named` is the
  /// tool's own name for the chat when it keeps one (the Claude app's title, Codex's thread name, Gemini's first prompt).
  static func verdict(_ d: Drop, now: Date = Date(), lines: (String) -> [Substring]?, named: (Drop) -> String? = { _ in nil }) -> Verdict {
    if now.timeIntervalSince(d.at) > 3 * 3600 { return .skipped("too old") }   // the card would have gone by now
    if d.tool == .claude {
      let info = claudeTranscript(d.transcript.isEmpty ? [] : (lines(d.transcript) ?? []), cwd: d.cwd, now: now, appTitle: named(d), sessionId: d.id)
      if info.sub { return .skipped("a sub chat") }
      if info.running > 0 { return .held(info.running) }
      return .card(tool: .claude, id: d.id, chat: info.chat, at: d.at, turn: info.turn)
    }
    let mine = { (n: String?) -> String? in usable(n).flatMap { d.id.count >= 6 && $0.contains(d.id) ? nil : $0 } }
    let name = mine(named(d)) ?? mine(chatFolder(d.cwd)) ?? "A \(d.tool.name) chat"
    return .card(tool: d.tool, id: d.id, chat: name, at: d.at)
  }
  /// The tool's own name for a chat, from this Mac's files (AiDone.swift; the tests pass temp folders).
  static func toolName(_ d: Drop, home: URL, appSupport: URL, now: Date = Date()) -> String? {
    switch d.tool {
    case .claude: return claudeAppTitle(sessionId: d.id, appSupport: appSupport, now: now)
    case .codex: return codexName(threadId: d.id, home: home)
    case .gemini: return geminiName(sessionId: d.id, home: home, now: now)
    case .cursor: return nil   // Cursor keeps its chats in a database of its own: the workspace folder names them
    }
  }
}

// MARK: - switching a tool on and off (file work only, run from AiDone.swift on its own queue; the tests use temp folders)

struct AiInstaller {
  let p: AiPaths
  private var fm: FileManager { .default }

  /// What Master made itself (a file that was not there), so Off can take it away again. Kept in state.json.
  private func state() -> [String: Any] { (try? JSONSerialization.jsonObject(with: Data(contentsOf: p.state))) as? [String: Any] ?? [:] }
  private func saveState(_ s: [String: Any]) {
    if s.isEmpty { try? fm.removeItem(at: p.state); return }
    try? fm.createDirectory(at: p.dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])   // the Dynamic Orb may be the only one on
    try? Data(AiDoneCore.render(s).utf8).write(to: p.state, options: .atomic)
  }
  func created(_ url: URL) -> Bool { (state()["created"] as? [String] ?? []).contains(url.path) }
  func setCreated(_ url: URL, _ on: Bool) {
    var s = state()
    var list = (s["created"] as? [String] ?? []).filter { $0 != url.path }
    if on { list.append(url.path) }
    s["created"] = list.isEmpty ? nil : list
    saveState(s)
  }

  func read(_ url: URL) -> String? { try? String(contentsOf: url, encoding: .utf8) }
  /// Why a write was not made (nothing was touched).
  struct LeftAlone: Error {}
  /// The real file a settings path stands for: a symbolic link (a dotfiles folder) is followed, so the link stays a link
  /// and its target is what changes. nil: a link that leads nowhere or round in a loop (Master then leaves it alone).
  func realFile(_ url: URL) -> URL? {
    var u = url
    for _ in 0..<32 {
      guard let dest = try? fm.destinationOfSymbolicLink(atPath: u.path) else { return u }
      u = URL(fileURLWithPath: dest, relativeTo: u.deletingLastPathComponent()).standardizedFileURL
    }
    return nil
  }
  /// Writes a tool's settings file: a copy of its contents as they were first (<file>.ps-backup), the same permissions
  /// after. Gate 2: the file keeps what it is. A symbolic link stays a link and its target is written; a file with a
  /// second hard link, a target Master may not write (a read only store) or a file that is not plain UTF-8 text is left
  /// alone. `ifStill`: the text the change was made from (nil: there was no file); when the file no longer holds
  /// exactly those bytes (someone saved it in between), nothing is written.
  /// Not private: the Dynamic Orb's hooks go in and out through this same write (OrbitFeedCore.swift, OrbitInstaller).
  func write(_ text: String, to url: URL, ifStill was: String?? = .none) throws {
    guard let real = realFile(url) else { throw LeftAlone() }
    let isLink = real.path != url.path
    let exists = fm.fileExists(atPath: real.path)
    let raw = exists ? fm.contents(atPath: real.path) : nil
    if exists {
      guard let raw, let now = String(data: raw, encoding: .utf8), Data(now.utf8) == raw else { throw LeftAlone() }
      if case .some(let w) = was, w.map({ Data($0.utf8) }) != raw { throw LeftAlone() }
      let attrs = try fm.attributesOfItem(atPath: real.path)
      guard attrs[.type] as? FileAttributeType == .typeRegular, (attrs[.referenceCount] as? Int ?? 1) <= 1,
            fm.isWritableFile(atPath: real.path), fm.isWritableFile(atPath: real.deletingLastPathComponent().path) else { throw LeftAlone() }
      let bak = URL(fileURLWithPath: url.path + ".ps-backup")
      try? fm.removeItem(at: bak)
      try raw.write(to: bak)
      let perms = attrs[.posixPermissions]
      if let perms { try? fm.setAttributes([.posixPermissions: perms], ofItemAtPath: bak.path) }
      try Data(text.utf8).write(to: real, options: .atomic)
      if let perms { try? fm.setAttributes([.posixPermissions: perms], ofItemAtPath: real.path) }
    } else {
      if case .some(.some) = was { throw LeftAlone() }   // it was there when Master read it: someone took it away
      if isLink { throw LeftAlone() }                    // a link to nowhere: not Master's to fill
      if (try? fm.destinationOfSymbolicLink(atPath: url.path)) != nil { throw LeftAlone() }
      try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
      try Data(text.utf8).write(to: url, options: .atomic)
      setCreated(url, true)
    }
  }

  func found(_ t: AiTool) -> Bool {
    var dir: ObjCBool = false
    return fm.fileExists(atPath: p.toolDir(t).path, isDirectory: &dir) && dir.boolValue
  }

  /// The developer's own Claude Code hook is there (Master leaves Claude Code alone).
  func ownClaudeHook() -> Bool { AiDoneCore.parseObject(read(p.claudeSettings)).map(AiDoneCore.hasOwnHook) ?? false }

  /// Where a tool runs Master's script now, if anywhere. Codex: "notify" or "hooks".
  func how(_ t: AiTool) -> String? {
    switch t {
    case .claude: return AiDoneCore.parseObject(read(p.claudeSettings)).map { AiDoneCore.hasOurs($0, AiDoneCore.shape(.claude, paths: p)) } == true ? "hook" : nil
    case .gemini: return AiDoneCore.parseObject(read(p.geminiSettings)).map { AiDoneCore.hasOurs($0, AiDoneCore.shape(.gemini, paths: p)) } == true ? "hook" : nil
    case .cursor: return AiDoneCore.parseObject(read(p.cursorHooks)).map { AiDoneCore.hasOurs($0, AiDoneCore.shape(.cursor, paths: p)) } == true ? "hook" : nil
    case .codex:
      if AiDoneCore.codexNotify(read(p.codexConfig) ?? "") == .ours { return "notify" }
      return AiDoneCore.parseObject(read(p.codexHooks)).map { AiDoneCore.hasOurs($0, AiDoneCore.shape(.codex, paths: p)) } == true ? "hooks" : nil
    }
  }

  /// The script and its inbox, written fresh every time (a newer Master may have a newer script).
  func ensureScript() throws {
    try fm.createDirectory(at: p.inbox, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    try? fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: p.dir.path)
    try? fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: p.inbox.path)
    let text = AiDoneCore.hookScript()
    if read(p.hook) != text { try Data(text.utf8).write(to: p.hook, options: .atomic) }
    try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: p.hook.path)
  }

  enum Outcome: Equatable { case done(String?), refused(String) }

  /// On: the script, then one line in the tool's settings. Returns a line for Settings when there is one to say.
  func install(_ t: AiTool) -> Outcome {
    if t == .claude && ownClaudeHook() { return .refused("On through your own hook. Master leaves it alone.") }
    do {
      try ensureScript()
      switch t {
      case .claude, .gemini, .cursor:
        let url = t == .claude ? p.claudeSettings : t == .gemini ? p.geminiSettings : p.cursorHooks
        let text = read(url)
        guard let o = AiDoneCore.parseObject(text) else { return .refused("Master could not read \(display(url)), so it left it alone.") }
        let s = AiDoneCore.shape(t, paths: p)
        if !AiDoneCore.hasOurs(o, s) { try write(AiDoneCore.render(AiDoneCore.adding(o, s, cursorVersion: t == .cursor)), to: url, ifStill: text) }
        return .done(nil)
      case .codex:
        let was = read(p.codexConfig)
        if was == nil && fm.fileExists(atPath: p.codexConfig.path) { return .refused("Master could not read \(display(p.codexConfig)), so it left it alone.") }
        let toml = was ?? ""
        switch AiDoneCore.codexNotify(toml) {
        case .ours: return .done(nil)
        case .none:
          // Gate 2: written only when the whole new file reads back as TOML with nothing else changed
          let out = AiDoneCore.addingNotify(toml, p)
          guard Toml.sameBut(toml, out, notify: .arr(["/bin/sh", p.hook.path, "codex"].map { .str($0) })) else { return .refused("Master could not change Codex's settings. Nothing was changed.") }
          try write(out, to: p.codexConfig, ifStill: was)
          return .done(nil)
        case .theirs:
          // Their own notify program stays; Codex's hooks need the person to trust them once.
          let text = read(p.codexHooks)
          guard let o = AiDoneCore.parseObject(text) else { return .refused("Master could not read \(display(p.codexHooks)), so it left it alone.") }
          let s = AiDoneCore.shape(.codex, paths: p)
          if !AiDoneCore.hasOurs(o, s) { try write(AiDoneCore.render(AiDoneCore.adding(o, s)), to: p.codexHooks, ifStill: text) }
          return .done(AiDoneCore.codexTrustNote)
        }
      }
    } catch {
      return .refused("Master could not change \(t.name)'s settings. Nothing was changed.")
    }
  }

  /// Off: exactly the lines Master added, a file Master made that is empty again, and the script when no tool uses it.
  func uninstall(_ t: AiTool) -> Outcome {
    var bad: URL?
    func strip(_ url: URL, cursor: Bool = false) {
      guard let text = read(url) else { return }
      guard let o = AiDoneCore.parseObject(text) else { bad = url; return }
      let out = AiDoneCore.removing(o)
      guard !(NSDictionary(dictionary: out).isEqual(to: o)) else { return }
      if created(url) && AiDoneCore.isEmptyAfterRemove(out, cursor: cursor) {
        try? fm.removeItem(at: url); setCreated(url, false)
      } else { do { try write(AiDoneCore.render(out), to: url, ifStill: text) } catch { bad = url } }
    }
    switch t {
    case .claude: strip(p.claudeSettings)
    case .gemini: strip(p.geminiSettings)
    case .cursor: strip(p.cursorHooks, cursor: true)
    case .codex:
      if let toml = read(p.codexConfig), AiDoneCore.codexNotify(toml) == .ours {
        let out = AiDoneCore.removingNotify(toml)
        if created(p.codexConfig) && out.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { try? fm.removeItem(at: p.codexConfig); setCreated(p.codexConfig, false) }
        else if Toml.sameBut(toml, out, notify: AiDoneCore.notifyAfterRemoving(toml)) { do { try write(out, to: p.codexConfig, ifStill: toml) } catch { bad = p.codexConfig } }
        else { bad = p.codexConfig }   // the edit would not read back as the same file: left alone
      }
      strip(p.codexHooks)
    }
    tidy()
    if let bad { return .refused("Master could not read \(display(bad)), so it left it alone.") }
    return .done(nil)
  }

  /// No tool runs the script any more: the script, the empty inbox and Master's folders go too.
  func tidy() {
    guard AiTool.allCases.allSatisfy({ how($0) == nil }) else { return }
    try? fm.removeItem(at: p.hook)
    if ((try? fm.contentsOfDirectory(atPath: p.inbox.path)) ?? []).isEmpty { try? fm.removeItem(at: p.inbox) }
    if (state()["created"] as? [String] ?? []).isEmpty { try? fm.removeItem(at: p.state) }
    for d in [p.dir, p.dir.deletingLastPathComponent()] where ((try? fm.contentsOfDirectory(atPath: d.path)) ?? ["x"]).isEmpty { try? fm.removeItem(at: d) }
  }

  /// A path as a person reads it (~/.gemini/settings.json).
  func display(_ url: URL) -> String { url.path.hasPrefix(p.home.path + "/") ? "~" + url.path.dropFirst(p.home.path.count) : url.lastPathComponent }
}

extension AiDoneCore {
  static let codexTrustNote = "On. You already have a notify program in Codex, so Master used a Codex hook instead: type /hooks in Codex once and trust it."
}

// MARK: - TOML read whole (Gate 2: Master edits config.toml only when the whole new file reads back as TOML)

/// A strict TOML 1.0 reader, the rules of Python's tomllib ported: Master reads a whole config.toml with it before and
/// after an edit, and writes only when the new file is valid TOML and holds exactly what the old one held apart from the
/// top level notify. Every spelling of a key is the same key here ("notify", 'notify', notify), so a quoted notify is
/// found like a bare one. Anything this reader does not accept is never edited (Master leaves the file byte for byte).
/// Pure: no file, no log.
enum Toml {
  /// A value as read. Numbers and dates keep their text (Master only compares them, never does sums with them).
  indirect enum Value: Equatable { case str(String), num(String), bool(Bool), date(String), arr([Value]), table([String: Value]) }
  /// A key = value of the top level (before the first table) and the lines it spans (0 based, first and last).
  struct Entry: Equatable { let key: [String]; let first: Int; let last: Int }
  struct Doc { var root: [String: Value]; var top: [Entry] }

  /// The whole text as TOML, nil when it is not valid TOML 1.0.
  static func parse(_ text: String) -> Doc? {
    var p = Reader(Array(text.replacingOccurrences(of: "\r\n", with: "\n").unicodeScalars))
    return p.document()
  }
  /// `after` reads as TOML and holds exactly what `before` holds apart from the top level notify, which is `notify` in
  /// it (nil: no top level notify at all).
  static func sameBut(_ before: String, _ after: String, notify: Value?) -> Bool {
    guard var a = parse(before)?.root, var b = parse(after)?.root else { return false }
    let got = b.removeValue(forKey: "notify")
    a.removeValue(forKey: "notify")
    return a == b && got == notify
  }

  private final class Table { var items: [String: Node] = [:] }
  private enum Node { case value(Value), table(Table), list([Table]) }
  private final class Flag { var flags = Set<Int>(), deep = Set<Int>(), nested: [String: Flag] = [:] }
  /// tomllib's flags: frozen (an inline table or array: nothing may add to it) and explicit (a table made by a header
  /// or by dotted keys of an earlier section: it may not be opened again).
  private struct Flags {
    static let frozen = 0, explicit = 1
    var root = Flag(), pending: [([String], Int)] = []
    mutating func addPending(_ k: [String], _ f: Int) { pending.append((k, f)) }
    mutating func finalize() { for (k, f) in pending { set(k, f, deep: false) }; pending = [] }
    func unsetAll(_ k: [String]) {
      var c = root
      for x in k.dropLast() { guard let n = c.nested[x] else { return }; c = n }
      c.nested.removeValue(forKey: k.last!)
    }
    func set(_ k: [String], _ f: Int, deep: Bool) {
      var c = root
      for x in k { if c.nested[x] == nil { c.nested[x] = Flag() }; c = c.nested[x]! }
      if deep { c.deep.insert(f) } else { c.flags.insert(f) }
    }
    func has(_ k: [String], _ f: Int) -> Bool {
      guard !k.isEmpty else { return false }
      var c = root
      for x in k.dropLast() { guard let n = c.nested[x] else { return false }; if n.deep.contains(f) { return true }; c = n }
      guard let n = c.nested[k.last!] else { return false }
      return n.flags.contains(f) || n.deep.contains(f)
    }
  }
  private static func nest(_ root: Table, _ key: [String], lists: Bool = true) -> Table? {
    var c = root
    for k in key {
      if c.items[k] == nil { c.items[k] = .table(Table()) }
      switch c.items[k]! {
      case .table(let t): c = t
      case .list(let l): guard lists, let last = l.last else { return nil }; c = last
      case .value: return nil
      }
    }
    return c
  }
  private static func value(_ t: Table) -> Value {
    .table(t.items.mapValues { n in
      switch n { case .value(let v): return v; case .table(let x): return value(x); case .list(let l): return .arr(l.map(value)) }
    })
  }

  private struct Bad: Error {}
  private struct Reader {
    let s: [Unicode.Scalar]
    var i = 0
    var lineStarts: [Int] = [0]
    init(_ s: [Unicode.Scalar]) {
      self.s = s
      for (n, c) in s.enumerated() where c == "\n" { lineStarts.append(n + 1) }
    }
    func line(_ at: Int) -> Int {
      var lo = 0, hi = lineStarts.count - 1
      while lo < hi { let m = (lo + hi + 1) / 2; if lineStarts[m] <= at { lo = m } else { hi = m - 1 } }
      return lo
    }
    var c: Unicode.Scalar? { i < s.count ? s[i] : nil }
    func at(_ k: Int) -> Unicode.Scalar? { k < s.count ? s[k] : nil }
    func starts(_ t: String, _ k: Int? = nil) -> Bool {
      var j = k ?? i
      for u in t.unicodeScalars { guard j < s.count, s[j] == u else { return false }; j += 1 }
      return true
    }
    static func ctrl(_ u: Unicode.Scalar) -> Bool { u.value < 0x20 || u.value == 0x7f }
    static func bare(_ u: Unicode.Scalar) -> Bool { u.isASCII && (CharacterSet.alphanumerics.contains(u) || u == "-" || u == "_") }
    static func hex(_ u: Unicode.Scalar) -> Bool { u.isASCII && CharacterSet(charactersIn: "0123456789abcdefABCDEF").contains(u) }
    static func digit(_ u: Unicode.Scalar?) -> Bool { u.map { $0.value >= 0x30 && $0.value <= 0x39 } ?? false }
    mutating func ws() { while let x = c, x == " " || x == "\t" { i += 1 } }
    mutating func wsNl() { while let x = c, x == " " || x == "\t" || x == "\n" { i += 1 } }
    mutating func comment() throws {
      guard c == "#" else { return }
      i += 1
      while let x = c, x != "\n" { if Reader.ctrl(x) && x != "\t" { throw Bad() }; i += 1 }
    }
    mutating func arrayGap() throws { while true { let b = i; wsNl(); try comment(); if i == b { return } } }

    mutating func document() -> Doc? {
      let out = Table()
      var flags = Flags()
      var header: [String] = []
      var top: [Entry] = []
      do {
        while true {
          ws()
          guard let x = c else { break }
          if x == "\n" { i += 1; continue }
          if Reader.bare(x) || x == "\"" || x == "'" {
            let start = i
            let key = try keyValue(out, &flags, header)
            if header.isEmpty { top.append(Entry(key: key, first: line(start), last: line(i - 1))) }
            ws()
          } else if x == "[" {
            flags.finalize()
            if at(i + 1) == "[" { header = try list(out, &flags) } else { header = try table(out, &flags) }
            ws()
          } else if x != "#" { throw Bad() }
          try comment()
          guard let y = c else { break }
          if y != "\n" { throw Bad() }
          i += 1
        }
      } catch { return nil }
      guard case .table(let root) = Toml.value(out) else { return nil }
      return Doc(root: root, top: top)
    }
    mutating func table(_ out: Table, _ flags: inout Flags) throws -> [String] {
      i += 1; ws()
      let key = try self.key()
      if flags.has(key, Flags.explicit) || flags.has(key, Flags.frozen) { throw Bad() }
      flags.set(key, Flags.explicit, deep: false)
      guard Toml.nest(out, key) != nil else { throw Bad() }
      guard c == "]" else { throw Bad() }
      i += 1
      return key
    }
    mutating func list(_ out: Table, _ flags: inout Flags) throws -> [String] {
      i += 2; ws()
      let key = try self.key()
      if flags.has(key, Flags.frozen) { throw Bad() }
      flags.unsetAll(key)
      flags.set(key, Flags.explicit, deep: false)
      guard let parent = Toml.nest(out, Array(key.dropLast())) else { throw Bad() }
      let last = key.last!
      if let e = parent.items[last] {
        guard case .list(var l) = e else { throw Bad() }
        l.append(Table()); parent.items[last] = .list(l)
      } else { parent.items[last] = .list([Table()]) }
      guard starts("]]") else { throw Bad() }
      i += 2
      return key
    }
    mutating func keyValue(_ out: Table, _ flags: inout Flags, _ header: [String]) throws -> [String] {
      let (key, v) = try pair()
      let parent = header + key.dropLast()
      for n in 1..<max(key.count, 1) {
        let cont = header + key.prefix(n)
        if flags.has(cont, Flags.explicit) { throw Bad() }
        flags.addPending(cont, Flags.explicit)
      }
      if flags.has(parent, Flags.frozen) { throw Bad() }
      guard let nest = Toml.nest(out, parent), nest.items[key.last!] == nil else { throw Bad() }
      if case .arr = v { flags.set(header + key, Flags.frozen, deep: true) }
      if case .table = v { flags.set(header + key, Flags.frozen, deep: true) }
      nest.items[key.last!] = .value(v)
      return key
    }
    mutating func pair() throws -> ([String], Value) {
      let key = try self.key()
      guard c == "=" else { throw Bad() }
      i += 1; ws()
      return (key, try value())
    }
    mutating func key() throws -> [String] {
      var k = [try keyPart()]
      ws()
      while c == "." { i += 1; ws(); k.append(try keyPart()); ws() }
      return k
    }
    mutating func keyPart() throws -> String {
      guard let x = c else { throw Bad() }
      if Reader.bare(x) { var o = ""; while let y = c, Reader.bare(y) { o.unicodeScalars.append(y); i += 1 }; return o }
      if x == "'" { return try literal() }
      if x == "\"" { i += 1; return try basic(multi: false) }
      throw Bad()
    }
    mutating func literal() throws -> String {
      i += 1
      var o = ""
      while let x = c {
        if x == "'" { i += 1; return o }
        if x == "\n" || (Reader.ctrl(x) && x != "\t") { throw Bad() }
        o.unicodeScalars.append(x); i += 1
      }
      throw Bad()
    }
    mutating func basic(multi: Bool) throws -> String {
      var o = ""
      while true {
        guard let x = c else { throw Bad() }
        if x == "\"" {
          if !multi { i += 1; return o }
          if starts("\"\"\"") { i += 3; return o }
          o.unicodeScalars.append(x); i += 1; continue
        }
        if x == "\\" { o += try escape(multi: multi); continue }
        if Reader.ctrl(x) && x != "\t" && !(multi && x == "\n") { throw Bad() }
        o.unicodeScalars.append(x); i += 1
      }
    }
    mutating func escape(multi: Bool) throws -> String {
      let e = at(i + 1)
      i += 2
      if multi, let e, e == " " || e == "\t" || e == "\n" {
        if e != "\n" {
          ws()
          guard let x = c else { return "" }
          if x != "\n" { throw Bad() }
          i += 1
        }
        wsNl()
        return ""
      }
      switch e {
      case "b": return "\u{08}"
      case "t": return "\t"
      case "n": return "\n"
      case "f": return "\u{0c}"
      case "r": return "\r"
      case "\"": return "\""
      case "\\": return "\\"
      case "u", "U":
        let n = e == "u" ? 4 : 8
        guard i + n <= s.count, s[i..<(i + n)].allSatisfy(Reader.hex) else { throw Bad() }
        var t = ""; t.unicodeScalars.append(contentsOf: s[i..<(i + n)])
        i += n
        guard let v = UInt32(t, radix: 16), let u = Unicode.Scalar(v) else { throw Bad() }
        return String(Character(u))
      default: throw Bad()
      }
    }
    mutating func multiline(literal: Bool) throws -> String {
      i += 3
      if c == "\n" { i += 1 }
      var o: String
      let q: Unicode.Scalar = literal ? "'" : "\""
      if literal {
        o = ""
        while true {
          guard let x = c else { throw Bad() }
          if starts("'''") { i += 3; break }
          if Reader.ctrl(x) && x != "\t" && x != "\n" { throw Bad() }
          o.unicodeScalars.append(x); i += 1
        }
      } else { o = try basic(multi: true) }
      if c != q { return o }
      i += 1; o.unicodeScalars.append(q)
      if c != q { return o }
      i += 1; o.unicodeScalars.append(q)
      return o
    }
    mutating func value() throws -> Value {
      guard let x = c else { throw Bad() }
      if x == "\"" { if starts("\"\"\"") { return .str(try multiline(literal: false)) }; i += 1; return .str(try basic(multi: false)) }
      if x == "'" { if starts("'''") { return .str(try multiline(literal: true)) }; return .str(try literal()) }
      if x == "t", starts("true") { i += 4; return .bool(true) }
      if x == "f", starts("false") { i += 5; return .bool(false) }
      if x == "[" { return try array() }
      if x == "{" { return try inline() }
      if let d = date() { return .date(d) }
      if let t = time() { i += t.count; return .date(t) }
      if let n = number() { return .num(n) }
      for w in ["inf", "nan", "+inf", "-inf", "+nan", "-nan"] where starts(w) { i += w.count; return .num(w) }
      throw Bad()
    }
    mutating func array() throws -> Value {
      i += 1
      var a: [Value] = []
      try arrayGap()
      if c == "]" { i += 1; return .arr(a) }
      while true {
        a.append(try value())
        try arrayGap()
        if c == "]" { i += 1; return .arr(a) }
        guard c == "," else { throw Bad() }
        i += 1
        try arrayGap()
        if c == "]" { i += 1; return .arr(a) }
      }
    }
    mutating func inline() throws -> Value {
      i += 1
      let t = Table()
      let flags = Flags()
      ws()
      if c == "}" { i += 1; return Toml.value(t) }
      while true {
        let (key, v) = try pair()
        if flags.has(key, Flags.frozen) { throw Bad() }
        guard let nest = Toml.nest(t, Array(key.dropLast()), lists: false), nest.items[key.last!] == nil else { throw Bad() }
        nest.items[key.last!] = .value(v)
        ws()
        if c == "}" { i += 1; return Toml.value(t) }
        guard c == "," else { throw Bad() }
        switch v { case .arr, .table: flags.set(key, Flags.frozen, deep: true); default: break }
        i += 1; ws()
      }
    }
    /// The digits of a run like [0-9](_?[0-9])* (allowed: `ok`) from k; nil when there is none.
    func run(_ k: Int, _ ok: (Unicode.Scalar) -> Bool) -> Int? {
      guard let x = at(k), ok(x) else { return nil }
      var j = k + 1
      while true {
        if let y = at(j), ok(y) { j += 1; continue }
        if at(j) == "_", let y = at(j + 1), ok(y) { j += 2; continue }
        return j
      }
    }
    func fixed(_ k: Int, _ n: Int) -> Int? {
      guard k + n <= s.count, s[k..<(k + n)].allSatisfy({ Reader.digit($0) }) else { return nil }
      var t = ""; t.unicodeScalars.append(contentsOf: s[k..<(k + n)]); return Int(t)
    }
    /// HH:MM:SS(.fraction) at k: its end, or nil.
    func timeEnd(_ k: Int) -> Int? {
      guard let h = fixed(k, 2), h < 24, at(k + 2) == ":", let m = fixed(k + 3, 2), m < 60, at(k + 5) == ":", let sec = fixed(k + 6, 2), sec < 60 else { return nil }
      var j = k + 8
      if at(j) == ".", Reader.digit(at(j + 1)) { j += 1; while Reader.digit(at(j)) { j += 1 } }
      return j
    }
    func time() -> String? {
      guard let e = timeEnd(i) else { return nil }
      var t = ""; t.unicodeScalars.append(contentsOf: s[i..<e]); return t
    }
    mutating func date() -> String? {
      guard let y = fixed(i, 4), at(i + 4) == "-", let mo = fixed(i + 5, 2), at(i + 7) == "-", let d = fixed(i + 8, 2) else { return nil }
      guard y >= 1, (1...12).contains(mo), d >= 1 else { return nil }
      let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
      let days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1]
      guard d <= days else { return nil }
      var j = i + 10
      if let sep = at(j), sep == "T" || sep == "t" || sep == " ", let e = timeEnd(j + 1) {
        j = e
        if let z = at(j), z == "Z" || z == "z" { j += 1 }
        else if let z = at(j), z == "+" || z == "-", let oh = fixed(j + 1, 2), oh < 24, at(j + 3) == ":", let om = fixed(j + 4, 2), om < 60 { j += 6 }
      }
      var t = ""; t.unicodeScalars.append(contentsOf: s[i..<j]); i = j
      return t
    }
    mutating func number() -> String? {
      let start = i
      var j = i
      if at(j) == "0", let b = at(j + 1), b == "x" || b == "o" || b == "b" {
        let radix = b == "x" ? 16 : b == "o" ? 8 : 2
        let ok = { (u: Unicode.Scalar) -> Bool in u.isASCII && Int(String(Character(u)), radix: radix) != nil }
        if let e = run(j + 2, ok) {
          var t = ""; t.unicodeScalars.append(contentsOf: s[(j + 2)..<e])
          guard UInt64(t.replacingOccurrences(of: "_", with: ""), radix: radix).map({ $0 <= UInt64(Int64.max) }) == true else { return nil }
          i = e; var o = ""; o.unicodeScalars.append(contentsOf: s[start..<e]); return o
        }
      }
      if let x = at(j), x == "+" || x == "-" { j += 1 }
      guard let x = at(j), Reader.digit(x) else { return nil }
      if x == "0" { j += 1 } else { j = run(j, { Reader.digit($0) })! }
      var float = false
      if at(j) == ".", let e = run(j + 1, { Reader.digit($0) }) { j = e; float = true }
      if let x = at(j), x == "e" || x == "E" {
        var k = j + 1
        if let y = at(k), y == "+" || y == "-" { k += 1 }
        if let e = run(k, { Reader.digit($0) }) { j = e; float = true }
      }
      var o = ""; o.unicodeScalars.append(contentsOf: s[start..<j])
      if !float { guard Int64(o.replacingOccurrences(of: "_", with: "")) != nil else { return nil } }
      i = j
      return o
    }
  }
}
