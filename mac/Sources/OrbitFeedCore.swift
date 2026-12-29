// The Dynamic Orb's feed, the pure part (Master 1.88). Foundation only, no AppKit, so tests/orbit-feed-test.sh can build it
// with AiDoneCore.swift alone. OrbitFeed.swift runs it. The orb itself (the circle, its branches, History, the cards)
// is drawn elsewhere and only reads OrbitFeed's chats and history.
//
// What the orb knows about a chat, and nothing more: an id, which tool runs it, a name, one of three states (working,
// done and waiting, needs an answer), when that started, the folder it runs in (the whole path stays in local files so
// a closed chat can be opened again; only the folder's NAME is ever shown) and where to find its window. Never a
// prompt, an answer, a tool's input or anything from a transcript. Nothing here is synced or sent: no vault, no
// network. The one place a chat's words are read is History's search box (OrbitSearchCore below), at the moment of
// searching, to show a line back to the person who typed the search; nothing of it is kept or written.
//
// How a state gets to Master with no server, port or timer:
// 1. While the Dynamic Orb is on, Master writes a small shell script (hookScript) to ~/Library/PS/orbit/hook.sh and adds
//    lines that run it to Claude Code's own settings (~/.claude/settings.json), through the same code as AI chat
//    finished cards (AiInstaller in AiDoneCore.swift): everything already there stays, Orca's hooks and the person's
//    own included, and a copy of the file as it was is kept beside it (<file>.ps-backup). Off takes exactly those
//    lines out again, and the script and its folder.
// 2. Claude Code runs the script on its events. The script keeps the event's name, the chat's id, its folder, its own
//    title when it has one, which terminal it runs in and Orca's own markers, and throws the rest away before anything
//    is written. A file goes into ~/Library/PS/orbit/inbox only when the chat's state changes (a tiny file per chat
//    in ~/Library/PS/orbit/sessions remembers the last one), and when a prompt is sent (that clears the draft dot).
// 3. Master watches the inbox folder (OrbitFeed.swift) and runs each file through OrbBook below.
// Codex outside Orca: its `notify` program in ~/.codex/config.toml is the only signal it gives, when a turn completes.
// A notify that is already there (Codex Computer Use has one) is kept: Master's script runs first and then runs it, with
// exactly what Codex gave. Chats inside Orca (Codex and the rest) come from Orca's own list (`orca agent list`).
import Foundation

// MARK: - what the orb reads (the names are fixed between the 1.88 streams: add, never rename)

enum OrbState: String, Codable { case working, done, need, closed }
enum OrbSource: String, Codable { case claude, codex, orca, terminal }
struct OrbChat: Codable, Equatable {
  let id: String; var source: OrbSource; var title: String; var state: OrbState
  var since: Date; var updated: Date; var folder: String?; var active: Bool; var typingAt: Date?; var draft: Bool
}
/// One search result in History. `range` is where the typed words sit inside `snippet`.
struct OrbHit {
  let id: String; let source: OrbSource; let title: String; let folder: String?; let when: Date
  let snippet: String?; let range: Range<String.Index>?; let resumable: Bool
}

// MARK: - where everything lives, from one home folder (a temp folder in the tests)

struct OrbitPaths {
  let home: URL
  var dir: URL { home.appendingPathComponent("Library/PS/orbit") }
  var hook: URL { dir.appendingPathComponent("hook.sh") }
  var inbox: URL { dir.appendingPathComponent("inbox") }
  var sessions: URL { dir.appendingPathComponent("sessions") }
  var history: URL { dir.appendingPathComponent("history.json") }
  var claudeDir: URL { home.appendingPathComponent(".claude") }
  var claudeSettings: URL { home.appendingPathComponent(".claude/settings.json") }
  var claudeProjects: URL { home.appendingPathComponent(".claude/projects") }
  var codexDir: URL { home.appendingPathComponent(".codex") }
  var codexConfig: URL { home.appendingPathComponent(".codex/config.toml") }
  var codexSessions: URL { home.appendingPathComponent(".codex/sessions") }
  /// Orca's own Codex home (Codex inside Orca keeps its sessions there, not in ~/.codex).
  var orcaCodexSessions: URL { home.appendingPathComponent("Library/Application Support/orca/codex-runtime-home/home/sessions") }
  /// The command line Claude Code runs (the path quoted for the shell it runs hooks with).
  var claudeCommand: String { "/bin/sh '\(hook.path.replacingOccurrences(of: "'", with: "'\\''"))' claude" }
}

enum OrbitFeedCore {
  /// What marks a line Master added for the Dynamic Orb: the script's place, which nothing else uses.
  static let marker = "/Library/PS/orbit/hook.sh"
  static let historyMax = 50
  /// A chat that is done and has been left alone this long folds away into History by itself (it comes back when it
  /// runs again). Orca lists finished chats for weeks; without this the orb would grow a branch for each of them.
  static let doneKeep: TimeInterval = 60 * 60
  /// A chat inside Orca waits this long for Orca's own name before it shows with its folder's name.
  static let orcaGrace: TimeInterval = 3
  /// Keys typed into a chat before the draft dot shows (one key is an Enter on a question, not a draft).
  static let draftKeys = 3
  static let orcaBundle = "com.stablyai.orca"
  static let terminalBundle = "com.apple.Terminal"
  static let itermBundle = "com.googlecode.iterm2"
  static let claudeAppBundle = "com.anthropic.claudefordesktop"

  /// The few lines the feed itself says to the person (the orb shows them as a hint beside the circle).
  enum Words {
    static let codexMissing = "Codex is not installed on this Mac, so this chat cannot be opened again here."
    static let orcaReopen = "Orca is in front. Open this chat again from its history there."
    static let orcaSelect = "Select this chat in Orca."
    static let cannotReopen = "This chat cannot be opened again from here."
    static let terminalBlocked = "Master may not control the CLI app. Allow it in System Settings, Privacy and Security, Automation."   // The developer: never "Terminal" (1.88 orbfix)
    static let all = [codexMissing, orcaReopen, orcaSelect, cannotReopen, terminalBlocked]
  }

  // MARK: - the script

  /// The Claude Code events the script is registered for. Interrupt (Esc ends the turn; Stop does not run then) only
  /// exists from Claude Code 2.1.335, so it is added only when the installed Claude Code is known to have it or its
  /// version is unknown (an unknown event name is skipped by Claude Code with a settings warning, never an error).
  static let claudeEvents = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PermissionRequest", "Notification", "Stop", "StopFailure", "SessionEnd"]
  static let interruptEvent = "Interrupt"
  static let interruptSince = [2, 1, 335]

  /// "2.1.341 (Claude Code)" -> [2, 1, 341]; nil when it is not a version.
  static func version(_ text: String) -> [Int]? {
    guard let m = text.range(of: #"\d+\.\d+\.\d+"#, options: .regularExpression) else { return nil }
    return text[m].split(separator: ".").compactMap { Int($0) }
  }
  /// Register Interrupt? Yes unless the installed Claude Code is known to be older than the event.
  static func wantsInterrupt(claudeVersion: String?) -> Bool {
    guard let v = claudeVersion.flatMap(version), v.count == 3 else { return true }
    for (a, b) in zip(v, interruptSince) where a != b { return a > b }
    return true
  }

  /// The hook script. POSIX sh, macOS's own plutil and ps only (a friend's Mac may have no node or python).
  static func hookScript() -> String {
    #"""
    #!/bin/sh
    # Added by Master (Settings, Dynamic Orb). Tells Master on this Mac what state an AI chat is in: working, done, needs an
    # answer or closed. It keeps only the event's name, the chat's id, its folder, its own title if it has one and
    # which CLI it runs in, in files only you can read. Never the prompt, the answer, a tool's input or the
    # transcript. Nothing is sent anywhere. Switching the Dynamic Orb off in Master removes this file and the lines that run it.
    mode="$1"
    base="$HOME/Library/PS/orbit"
    raw=""
    case "$mode" in
      claude) raw="$(cat)" ;;
      codex-notify) for raw in "$@"; do :; done; shift ;;   # Codex gives its note as the last word; the rest is your own notify program
      *) exit 0 ;;
    esac
    get() { printf '%s' "$raw" | /usr/bin/plutil -extract "$1" raw -o - - 2>/dev/null; }
    ok() { case "$1" in ''|*[!A-Za-z0-9_.:-]*) return 1 ;; esac; [ "${#1}" -le 160 ]; }
    esc() { printf '%s' "$1" | LC_ALL=C tr -d '\000-\037\177' | LC_ALL=C sed 's/\\/\\\\/g; s/"/\\"/g'; }
    note() {
      [ -d "$base/inbox" ] && [ -d "$base/sessions" ] || return 0
      sub=0; ask=0; ntype=""; reason=""; src=""
      if [ "$mode" = codex-notify ]; then
        [ "$(get type)" = agent-turn-complete ] || return 0
        tool=codex; ev=TurnComplete; id="$(get thread-id)"
      else
        # a chat another program runs by itself (no person in it) is not shown, unless Orca lists it
        case "${CLAUDE_CODE_ENTRYPOINT:-}" in sdk-*|mcp|*github-action*) [ -n "${ORCA_AGENT_SESSION_ID:-}${ORCA_PANE_KEY:-}" ] || return 0 ;; esac
        tool=claude; ev="$(get hook_event_name)"; id="$(get session_id)"
      fi
      case "$id" in ''|*[!A-Za-z0-9_-]*) return 0 ;; esac
      [ "${#id}" -le 64 ] || return 0
      case "$ev" in
        SessionStart) sig=start; src="$(get source)"; ok "$src" || src="" ;;
        UserPromptSubmit) sig=working ;;
        PreToolUse) if [ "$(get tool_name)" = AskUserQuestion ]; then sig=need; ask=1; else sig=working; fi ;;
        PostToolUse|PostToolUseFailure) sig=working ;;
        PermissionRequest) sig=need ;;
        Notification) ntype="$(get notification_type)"
          case "$ntype" in
            permission_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input) sig=need ;;
            elicitation_complete|elicitation_response) sig=working ;;
            idle_prompt) sig=idle ;;
            *) return 0 ;;
          esac ;;
        Stop|StopFailure|Interrupt|TurnComplete) sig=done ;;
        SessionEnd) sig=closed; reason="$(get reason)"; ok "$reason" || reason="" ;;
        *) return 0 ;;
      esac
      [ "$tool" = claude ] && [ -n "$(get agent_id)" ] && sub=1   # a tool a sub agent runs
      sf="$base/sessions/$tool.$id"
      cur=""; prev=""; otitle=""; facts=""
      if [ -f "$sf" ]; then { read -r cur prev; IFS= read -r otitle; IFS= read -r facts; } < "$sf" 2>/dev/null; fi
      # a chat that another chat started (see below): nothing of it is ever written
      if [ "$cur" = skip ]; then [ "$sig" = closed ] && rm -f "$sf"; return 0; fi
      st="$sig"
      case "$sig" in
        start) case "$cur" in working|need|done) st="$cur" ;; esac ;;
        working) if [ "$sub" = 1 ]; then [ "$cur" = need ] || return 0; st="${prev:-working}"; fi ;;
        need) [ "$cur" = need ] || prev="$cur" ;;
        idle) [ "$cur" = working ] || return 0; st=done ;;
      esac
      case "$prev" in working|done) ;; *) prev=working ;; esac
      title="$otitle"
      case "$ev" in PreToolUse|PostToolUse|PostToolUseFailure|TurnComplete) ;; *) title="$(get session_title | LC_ALL=C tr -d '\000-\037\177' | head -c 300)" ;; esac
      oldfacts="$facts"
      if [ -z "$facts" ] || [ "$ev" = SessionStart ]; then
        # which process and terminal the chat runs in: up from this script past the shells that ran it
        p="$PPID"; tty=""; n=0
        while [ "$n" -lt 5 ]; do
          set -- $(/bin/ps -o ppid=,tty=,comm= -p "$p" 2>/dev/null)
          [ "$#" -ge 3 ] || break
          tty="$2"
          case "${3##*/}" in sh|bash|zsh|dash|-sh|-bash|-zsh|env) p="$1"; n=$((n+1)) ;; *) break ;; esac
        done
        # A chat started from inside another chat (an AI running `claude -p` or `codex exec` in its own shell) is that
        # chat's own work, not a chat of yours: when a process above this one is Claude Code or Codex, it is never
        # shown. It also carries the outer chat's Orca marks, which must not be taken for its own.
        anc="${1:-0}"; n=0
        while [ "$n" -lt 12 ]; do
          case "$anc" in ''|*[!0-9]*|0|1) break ;; esac
          set -- $(/bin/ps -o ppid=,comm= -p "$anc" 2>/dev/null)
          [ "$#" -ge 2 ] || break
          case "${2##*/}" in claude|claude.exe|codex)
            umask 077; printf 'skip skip\n\n\n\n' > "$sf"; return 0 ;;
          esac
          anc="$1"; n=$((n+1))
        done
        case "$p" in ''|*[!0-9]*) p=0 ;; esac
        case "$tty" in tty*) ok "$tty" || tty="" ;; *) tty="" ;; esac
        cwd="$(get cwd)"; [ "${#cwd}" -le 1000 ] || cwd=""
        host="${__CFBundleIdentifier:-}"; ok "$host" || host=""
        term="${TERM_PROGRAM:-}"; ok "$term" || term=""
        entry="${CLAUDE_CODE_ENTRYPOINT:-}"; ok "$entry" || entry=""
        facts="\"cwd\":\"$(esc "$cwd")\",\"tty\":\"$tty\",\"pid\":$p,\"host\":\"$host\",\"term\":\"$term\",\"entry\":\"$entry\""
      else
        # 1.88 cached Orca marks with process facts. Read them from this event instead.
        facts="${facts%%,\"orca\"*}"
      fi
      oid="${ORCA_AGENT_SESSION_ID:-}"; ok "$oid" || oid=""
      pane="${ORCA_PANE_KEY:-}"; ok "$pane" || pane=""
      handle="${ORCA_TERMINAL_HANDLE:-}"; ok "$handle" || handle=""
      identity="\"orca\":\"$oid\",\"pane\":\"$pane\",\"handle\":\"$handle\""
      if [ "$st" = "$cur" ] && [ "$ev" != UserPromptSubmit ] && [ "$ev" != SessionStart ] && [ "$ev" != TurnComplete ] && [ "$title" = "$otitle" ]; then
        case "$oldfacts" in *,"$identity") return 0 ;; esac
      fi
      ok "$ntype" || ntype=""
      umask 077
      now="$(date +%s)"
      line="{\"v\":1,\"tool\":\"$tool\",\"event\":\"$ev\",\"sig\":\"$sig\",\"id\":\"$id\",\"sub\":$sub,\"ask\":$ask,\"ntype\":\"$ntype\",\"reason\":\"$reason\",\"source\":\"$src\",\"title\":\"$(esc "$title")\",$facts,$identity,\"at\":$now}"
      tmp="$base/inbox/.$$.tmp"
      printf '%s\n' "$line" > "$tmp" && mv -f "$tmp" "$base/inbox/$now.$$.drop"
      if [ "$st" = closed ]; then rm -f "$sf"; return 0; fi
      tmp="$base/sessions/.$$.tmp"
      { printf '%s %s\n' "$st" "$prev"; printf '%s\n' "$title"; printf '%s\n' "$facts,$identity"; printf '%s\n' "$line"; } > "$tmp" && mv -f "$tmp" "$sf"
    }
    note || true
    # your own Codex notify program, exactly as Codex would have run it
    if [ "$mode" = codex-notify ] && [ "$#" -gt 1 ]; then exec "$@"; fi
    exit 0

    """#
  }

  // MARK: - a file the script left

  /// One event as the script wrote it. Every field is a name, an id or a number: there is no field for words.
  struct Drop: Equatable {
    var tool = "claude"            // claude | codex
    var event = ""                 // the event's name
    var sig = ""                   // start | working | need | idle | done | closed
    var id = ""                    // the tool's own id for the chat (what --resume takes)
    var sub = false                // a tool run by a sub agent
    var ask = false                // the AskUserQuestion tool
    var ntype = ""                 // Notification: its kind
    var reason = ""                // SessionEnd: why
    var source = ""                // SessionStart: startup, resume, clear, compact
    var title = ""                 // the chat's own title, when it has one
    var cwd = ""                   // the folder it runs in (the whole path: local files only, never shown)
    var tty = ""                   // "ttys003", "" when it has no terminal
    var pid: Int32 = 0             // the tool's process
    var host = ""                  // the app it runs in (its bundle id), when macOS says
    var term = ""                  // TERM_PROGRAM
    var entry = ""                 // how Claude Code was started (cli, claude-desktop, ...)
    var orca = ""                  // Orca's id for the chat
    var pane = ""                  // Orca's pane
    var handle = ""                // Orca's terminal handle
    var at = Date(timeIntervalSince1970: 0)
  }
  static let sigs: Set<String> = ["start", "working", "need", "idle", "done", "closed"]

  static func token(_ v: Any?, max: Int = 160, extra: String = "_.:-") -> String {
    guard let s = v as? String, !s.isEmpty, s.count <= max, s.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || extra.contains($0)) }) else { return "" }
    return s
  }
  /// One line, no control characters, at most `max` characters.
  static func oneLine(_ s: String, max: Int = 120) -> String {
    let t = s.unicodeScalars.map { CharacterSet.controlCharacters.contains($0) || CharacterSet.newlines.contains($0) ? " " : String($0) }.joined()
    return String(t.split(whereSeparator: { $0 == " " }).joined(separator: " ").prefix(max))
  }
  /// The apps Master never looks at (the same match as Protected.swift, which this file cannot use: it has no AppKit).
  static func protected(_ bundleId: String) -> Bool {
    let id = bundleId.lowercased()
    return id.contains("1password") || id.contains("agilebits") || id.contains("whispersystems") || id.contains("signal")
  }

  static func parseDrop(_ text: String) -> Drop? {
    guard let line = text.split(separator: "\n").first,
          let o = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any] else { return nil }
    var d = Drop()
    d.tool = token(o["tool"])
    guard d.tool == "claude" || d.tool == "codex" else { return nil }
    d.id = token(o["id"], max: 64, extra: "_-")
    d.sig = token(o["sig"])
    guard !d.id.isEmpty, sigs.contains(d.sig) else { return nil }
    d.event = token(o["event"])
    d.sub = (o["sub"] as? Int ?? 0) != 0
    d.ask = (o["ask"] as? Int ?? 0) != 0
    d.ntype = token(o["ntype"]); d.reason = token(o["reason"]); d.source = token(o["source"])
    d.title = oneLine(o["title"] as? String ?? "")
    d.cwd = String((o["cwd"] as? String ?? "").prefix(1024))
    if !d.cwd.hasPrefix("/") { d.cwd = "" }
    d.tty = token(o["tty"], max: 32, extra: "")
    if !d.tty.hasPrefix("tty") { d.tty = "" }
    d.pid = Int32(clamping: o["pid"] as? Int ?? 0)
    if d.pid < 2 { d.pid = 0 }
    d.host = token(o["host"]); if protected(d.host) { d.host = "" }
    d.term = token(o["term"]); d.entry = token(o["entry"])
    d.orca = orcaId(o["orca"]); d.pane = token(o["pane"], max: 200); d.handle = token(o["handle"], max: 200)
    d.at = Date(timeIntervalSince1970: (o["at"] as? Double) ?? Double(o["at"] as? Int ?? 0))
    return d
  }

  static func orcaId(_ value: Any?) -> String {
    let raw = token(value, max: 100)
    let prefix = "orca_session_id:"
    return token(raw.hasPrefix(prefix) ? String(raw.dropFirst(prefix.count)) : raw, max: 80, extra: "_-")
  }

  static func chatId(agent: String, session: String, orca: String) -> String {
    if agent == "claude" && !session.isEmpty { return "claude:\(session)" }
    if !orca.isEmpty { return "orca:\(orca)" }
    return "\(agent):\(session)"
  }

  // MARK: - a chat's name

  /// The folder's NAME for a chat (a worktree gives its project's folder; a scratch space or an id gives nothing).
  static func folder(_ cwd: String) -> String? {
    let n = AiDoneCore.chatFolder(cwd)
    return n.isEmpty ? nil : n
  }
  static func agentName(_ agent: String) -> String {
    switch agent { case "claude": return "Claude Code"; case "codex": return "Codex"; case "": return "Orca"
    default: return agent.prefix(1).uppercased() + agent.dropFirst() }
  }
  /// Master 1.90 (the developer, 15 Dec 2026: a pill said only "Claude chat"): Orca's actual title, then the chat's own title, then its
  /// folder, as before; a title that only names the tool, a shell or a new terminal ("Claude Code", "✳ Claude Code",
  /// "Terminal 2", "zsh") says nothing about the chat and falls through. With nothing trustworthy and the chat's start known,
  /// the label says when it started (startedTitle). Never an id, a path or any of the chat's words.
  static func title(custom: String, orca: String, cwd: String, agent: String, started: Date? = nil,
                    tz: TimeZone = .current, locale: Locale = .current) -> String {
    if let t = trusted(orca, agent: agent) { return t }
    if let t = trusted(custom, agent: agent) { return t }
    if let f = folder(cwd) { return f + " chat" }
    let name = (agent == "claude" ? "Claude" : agentName(agent)) + " chat"
    guard let started else { return name }
    let f = DateFormatter(); f.locale = locale; f.timeZone = tz; f.dateStyle = .none; f.timeStyle = .short
    return startedTitle(name, time: f.string(from: started))
  }
  /// The fallback's words (a draft for the developer's approval): "Claude chat, started 14:05".
  static func startedTitle(_ name: String, time: String) -> String { "\(name), started \(time)" }
  /// A name worth showing: usable (one line, never an id) and not generic.
  static func trusted(_ s: String, agent: String) -> String? {
    guard let t = AiDoneCore.usable(s), !generic(t, agent: agent) else { return nil }
    return t
  }
  /// Only the tool's, Orca's or a shell's own name, a new or numbered terminal, or the orb's own bare label.
  static func generic(_ s: String, agent: String) -> Bool {
    let core = String(s.drop { !$0.isLetter && !$0.isNumber }).trimmingCharacters(in: .whitespaces).lowercased()
    if core.isEmpty { return true }
    var names: Set<String> = ["claude", "claude code", "codex", "orca", "terminal", "shell", "zsh", "bash", "fish", "sh", "chat", "agent",
                              "new chat", "new session", "new terminal", "new tab", "untitled", "claude chat", "codex chat", "orca chat"]
    names.insert(agent.lowercased()); names.insert(agentName(agent).lowercased()); names.insert(agentName(agent).lowercased() + " chat")
    if names.contains(core) { return true }
    let bare = core.replacingOccurrences(of: #"\s*\(?\d+\)?$"#, with: "", options: .regularExpression)
    return bare != core && names.contains(bare)
  }
  static func source(agent: String) -> OrbSource { agent == "claude" ? .claude : agent == "codex" ? .codex : .orca }
  /// The app a chat opens in, as the orb says it ("Open in Orca", "in CLI"). The developer's rule (1.88 orbfix): every terminal
  /// (Terminal, iTerm, Ghostty, Warp and the rest) is called the CLI; IDEs and apps keep their names.
  static let cliName = "CLI"
  static func appName(host: String, orca: Bool, term: String = "") -> String {
    if orca { return "Orca" }
    switch host {
    case claudeAppBundle: return "Claude"
    case "com.microsoft.VSCode": return "VS Code"
    case "com.openai.codex": return "Codex"
    case "dev.zed.Zed": return "Zed"
    default: break
    }
    return term == "vscode" && host.isEmpty ? "VS Code" : cliName
  }

  // MARK: - Orca's own list (`orca agent list --json`)

  /// One agent as Orca lists it. Orca's answer also carries each agent's last message: this type has no place for
  /// it, so it is dropped while the answer is read and never reaches Master's memory as a value.
  struct OrcaAgent: Decodable, Equatable {
    let orcaSessionId: String
    let kind: String
    let agent: String
    let state: String
    let paneKey: String
    let title: String
    let updatedAt: Double?

    private enum Field: String, CodingKey { case orcaSessionId, kind, agent, state, paneKey, title, updatedAt }
    init(from decoder: Decoder) throws {
      let o = try? decoder.container(keyedBy: Field.self)
      func text(_ field: Field) -> String? { try? o?.decode(String.self, forKey: field) }
      orcaSessionId = OrbitFeedCore.orcaId(text(.orcaSessionId))
      kind = OrbitFeedCore.token(text(.kind))
      let name = OrbitFeedCore.token(text(.agent))
      agent = name.isEmpty ? "orca" : name
      state = OrbitFeedCore.token(text(.state))
      paneKey = OrbitFeedCore.token(text(.paneKey), max: 200)
      title = OrbitFeedCore.oneLine(text(.title) ?? "")
      updatedAt = try? o?.decode(Double.self, forKey: .updatedAt)
    }
  }
  private struct OrcaReply<Result: Decodable>: Decodable { let ok: Bool; let result: Result? }
  private static func orcaResult<T: Decodable>(_ data: Data, as type: T.Type) -> T? {
    guard let r = try? JSONDecoder().decode(OrcaReply<T>.self, from: data), r.ok else { return nil }
    return r.result
  }

  /// A terminal without an ID has not reported yet. One such row must not discard the rest of the list.
  static func parseOrcaList(_ data: Data) -> (agents: [OrcaAgent], whole: Bool)? {
    struct List: Decodable { let agents: [OrcaAgent]; let truncated: Bool? }
    guard let r = orcaResult(data, as: List.self) else { return nil }
    return (r.agents.filter { !$0.orcaSessionId.isEmpty }, r.truncated != true)
  }

  /// Contract O4: working -> working, blocked -> need, waiting or done -> done.
  static func orcaState(_ s: String) -> OrbState? {
    switch s { case "working": return .working; case "blocked": return .need; case "waiting", "done": return .done; default: return nil }
  }

  struct OrcaTerminal: Equatable { var handle: String; var pane: String }
  static func terminalHandle(_ value: Any?) -> String {
    let h = token(value, max: 200, extra: "_-")
    return h.hasPrefix("term_") && h.count > 5 ? h : ""
  }

  /// Join only terminal places for this session. A structured worker selector is not a terminal handle.
  static func orcaTerminalPlaces(_ data: Data, session: String) -> [OrcaTerminal]? {
    struct Show: Decodable {
      struct Place: Decodable { let orcaSessionId, kind, terminalHandle, handle, paneKey: String? }
      let orcaSessionId, kind: String
      let places: [Place]
    }
    guard let r = orcaResult(data, as: Show.self), orcaId(r.orcaSessionId) == session, r.kind == "terminal" else { return nil }
    return r.places.compactMap { p in
      guard p.kind == "terminal", p.orcaSessionId == nil || orcaId(p.orcaSessionId) == session else { return nil }
      let handle = terminalHandle(p.terminalHandle ?? p.handle)
      let pane = token(p.paneKey, max: 200)
      return handle.isEmpty && pane.isEmpty ? nil : OrcaTerminal(handle: handle, pane: pane)
    }
  }

  /// Orca's documented pane key is tabId:leafId. Match it exactly against the runtime's live handles.
  static func orcaTerminalHandles(_ data: Data, places: [OrcaTerminal]) -> [String] {
    struct List: Decodable {
      struct Terminal: Decodable { let handle, tabId, leafId: String?; let connected, orphaned: Bool? }
      let terminals: [Terminal]
    }
    guard let rows = orcaResult(data, as: List.self)?.terminals else { return [] }
    return rows.compactMap { row in
      guard row.connected == true, row.orphaned != true else { return nil }
      let handle = terminalHandle(row.handle), tab = token(row.tabId), leaf = token(row.leafId)
      guard !handle.isEmpty, !tab.isEmpty, !leaf.isEmpty,
            places.contains(where: { $0.pane == "\(tab):\(leaf)" }) else { return nil }
      return handle
    }
  }

  static func orcaTerminalSwitched(_ data: Data, handle: String) -> Bool {
    struct Switch: Decodable {
      struct Focus: Decodable { let handle: String; let navigated: Bool }
      let focus: Focus
    }
    guard let focus = orcaResult(data, as: Switch.self)?.focus else { return false }
    return focus.handle == handle && focus.navigated
  }

  // MARK: - opening a chat: the scripts (Terminal and iTerm by their tty; the launch fallback, contract O10)

  /// A word for /bin/sh: single quotes, with a quote inside written as '\''. Folders with spaces, quotes or $ stay whole.
  static func shQuote(_ s: String) -> String { "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'" }
  /// A string inside an AppleScript "..." literal.
  static func asQuote(_ s: String) -> String { "\"" + s.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") + "\"" }

  /// Selects the Terminal tab whose terminal is `tty` and brings its window forward. Prints ok or none.
  static func terminalFocusScript(tty: String) -> String? {
    let t = token(tty, max: 32, extra: "")
    guard t.hasPrefix("tty") else { return nil }
    return """
    tell application id "com.apple.Terminal"
      repeat with w in windows
        repeat with t in tabs of w
          if (tty of t) is "/dev/\(t)" then
            set selected tab of w to t
            set frontmost of w to true
            return "ok"
          end if
        end repeat
      end repeat
      return "none"
    end tell
    """
  }
  /// The same for iTerm: the session whose terminal is `tty`.
  static func itermFocusScript(tty: String) -> String? {
    let t = token(tty, max: 32, extra: "")
    guard t.hasPrefix("tty") else { return nil }
    return """
    tell application id "com.googlecode.iterm2"
      repeat with w in windows
        repeat with t in tabs of w
          repeat with s in sessions of t
            if (tty of s) is "/dev/\(t)" then
              select w
              select t
              select s
              return "ok"
            end if
          end repeat
        end repeat
      end repeat
      return "none"
    end tell
    """
  }
  /// The tty of Terminal's selected tab in its front window (only asked when macOS already lets Master talk to Terminal).
  static let terminalFrontTtyScript = """
  tell application id "com.apple.Terminal"
    if (count of windows) is 0 then return ""
    return tty of selected tab of front window
  end tell
  """

  /// The command a new Terminal window runs to bring a chat back: in its own folder when that is still there.
  /// nil when the id is not one a tool gave (nothing made up ever reaches a shell).
  static func resumeCommand(agent: String, sessionId: String, cwd: String, cwdExists: Bool) -> String? {
    OrbLaunch.command(agent: agent, sessionId: sessionId, cwd: cwdExists ? cwd : "")   // the strict rule (Launch in CLI, 1.88 orbfix)
  }
  /// One AppleScript `do script` to Terminal: a new window running `command` (contract O10: one Automation question at most, ever).
  /// Gate 2 (Astra 5): no script that selects a tab or starts a window brings its app forward by itself. Master does that
  /// as its own step, natively, in the same main thread block that checks the click still stands (round 2 finding 9: no
  /// activate script any more): the orb is on, neither 1Password nor Signal is in front, and the app in front is still
  /// the one the click was made over.
  static func launchScript(command: String) -> String {
    """
    tell application id "com.apple.Terminal"
      do script \(asQuote(command))
    end tell
    """
  }

  /// Where a click on a chat goes.
  enum OpenPlan: Equatable {
    case orcaTerminal(orcaId: String)      // `orca agent show`, then `orca terminal switch --terminal <handle>`
    case orcaChat                          // Orca has no supported structured pane focus API
    case terminalTab(tty: String)          // Terminal's tab by its tty
    case itermTab(tty: String)             // iTerm's session by its tty
    case app(bundle: String)               // any other app: it comes forward
    case nowhere                           // nothing known: the launch fallback
  }
  static func openPlan(orcaId: String, orcaKind: String, paneKey: String, host: String, term: String, tty: String) -> OpenPlan {
    if !orcaId.isEmpty || !paneKey.isEmpty || host == orcaBundle {
      if orcaKind == "terminal", !orcaId.isEmpty { return .orcaTerminal(orcaId: orcaId) }
      return .orcaChat
    }
    let h = protected(host) ? "" : host
    if (h == terminalBundle || (h.isEmpty && term == "Apple_Terminal")), !tty.isEmpty { return .terminalTab(tty: tty) }
    if (h == itermBundle || (h.isEmpty && term == "iTerm.app")), !tty.isEmpty { return .itermTab(tty: tty) }
    if !h.isEmpty { return .app(bundle: h) }
    if !tty.isEmpty { return .terminalTab(tty: tty) }
    return .nowhere
  }
}

// MARK: - the chats and History (the state machine, contract O4)

/// Every chat the orb knows, and History. A value: OrbitFeed.swift keeps one on its own queue and hands snapshots to
/// the main thread; the tests drive one directly. `now` always comes from outside.
struct OrbBook {
  struct Rec: Equatable {
    var id: String                 // the orb's id for the chat (never shown)
    var agent: String              // claude, codex, or what Orca calls it
    var sessionId = ""             // the tool's own id, what --resume takes ("" when only Orca knows the chat)
    var orcaId = "", paneKey = "", orcaKind = "", orcaTitle = "", handle = ""
    var orcaAliases = Set<String>()
    var paneOrca = ""              // an Orca ID joined only by a shared pane: no History or placement moves until a hook names it
    var paneMoves = Set<String>()  // the old ids whose placement moves only once that Orca ID is confirmed
    var customTitle = ""
    var titleAt = Date.distantPast // Master 1.90: when the chat's own title was last set (an older event never undoes a newer name)
    var cwd = ""
    var state = OrbState.done
    var preNeed = OrbState.working
    var since: Date
    var updated: Date
    var firstSeen: Date
    var seq = 0
    var tty = "", host = "", term = "", entry = ""
    var pid: Int32 = 0
    var hooked = false             // it reports through the script
    var orcaListed = false         // Orca lists it now
    var shown = false              // it has had a turn (a chat that was only opened is not on the orb yet)
    var dismissedAt: Date?         // closed by the person or folded away: in History until it runs again
    var dismissedState = OrbState.done
    var providerEnded = false     // the hook ended, though Orca may still list the chat
    var draftKeys = 0
    var typingAt: Date?
    var touched: Date?             // when the person last typed in it or it became the chat in front
    var inOrca: Bool { !orcaId.isEmpty || !paneKey.isEmpty || host == OrbitFeedCore.orcaBundle }
  }
  struct Hist: Codable, Equatable {
    var id: String
    var agent: String
    var title: String
    var state: OrbState            // its last state (the colour of its dot)
    var folder: String?
    var cwd: String
    var sessionId: String
    var orcaId: String
    var paneKey: String
    var orcaKind: String
    var host: String
    var since: Date
    var closedAt: Date
    var alive: Bool                // only put away: its process still runs, Reopen brings its window forward
  }
  /// What Reopen has to do for a History row.
  enum ReopenPlan: Equatable {
    case focus(id: String)                                         // still running: the same as a click on it
    case resume(agent: String, sessionId: String, cwd: String)     // a new Terminal window, `claude --resume <id>`
    case orca                                                      // only Orca knows it: Orca comes forward
    case none
  }

  private(set) var recs: [Rec] = []
  private(set) var hist: [Hist] = []
  private(set) var activeId: String?
  private var seq = 0
  private var migrations: [String: String] = [:]
  private var knownMigrations: [String: String] = [:]
  private var cleared = Set<String>()

  // MARK: reading

  func visible(_ r: Rec, now: Date) -> Bool {
    guard r.shown, r.dismissedAt == nil else { return false }
    if r.inOrca && !r.orcaListed && now.timeIntervalSince(r.firstSeen) < OrbitFeedCore.orcaGrace { return false }
    return true
  }
  func chat(_ r: Rec) -> OrbChat {
    OrbChat(id: r.id, source: OrbitFeedCore.source(agent: r.agent),
            title: OrbitFeedCore.title(custom: r.customTitle, orca: r.orcaTitle, cwd: r.cwd, agent: r.agent, started: r.firstSeen), state: r.state,
            since: r.since, updated: r.updated, folder: OrbitFeedCore.folder(r.cwd), active: r.id == activeId, typingAt: r.typingAt,
            draft: r.draftKeys >= OrbitFeedCore.draftKeys)
  }
  /// The open chats, in the order they first showed (a branch never jumps place because its state changed).
  func chats(now: Date) -> [OrbChat] { recs.filter { visible($0, now: now) }.sorted { $0.seq < $1.seq }.map(chat) }
  /// History, newest first. Each row carries its LAST state (the colour of its dot) and, as `updated`, when it closed.
  func history() -> [OrbChat] {
    hist.map { OrbChat(id: $0.id, source: OrbitFeedCore.source(agent: $0.agent), title: $0.title, state: $0.state, since: $0.since,
                       updated: $0.closedAt, folder: $0.folder, active: false, typingAt: nil, draft: false) }
  }
  func rec(_ id: String) -> Rec? { recs.first { $0.id == id } }
  func row(_ id: String) -> Hist? { hist.first { $0.id == id } }
  /// Every process a chat runs in (OrbitFeed.swift is told when one ends, with no timer).
  var pids: Set<Int32> { Set(recs.compactMap { $0.pid > 1 ? $0.pid : nil }) }

  // MARK: History

  private mutating func file(_ r: Rec, at: Date, alive: Bool) {
    // A record joined only by a pane is not proven to be the chat a saved row names: it never replaces that row.
    if !r.paneOrca.isEmpty && hist.contains(where: { $0.id == r.id }) { return }
    let r = OrbBook.proven(r)
    hist.removeAll { $0.id == r.id }
    let h = Hist(id: r.id, agent: r.agent, title: OrbitFeedCore.title(custom: r.customTitle, orca: r.orcaTitle, cwd: r.cwd, agent: r.agent, started: r.firstSeen),
                 state: r.state == .closed ? .done : r.state, folder: OrbitFeedCore.folder(r.cwd), cwd: r.cwd, sessionId: r.sessionId,
                 orcaId: r.orcaId, paneKey: r.paneKey, orcaKind: r.orcaKind, host: r.host, since: r.firstSeen, closedAt: at, alive: alive)
    hist.insert(h, at: 0)
    if hist.count > OrbitFeedCore.historyMax { hist.removeLast(hist.count - OrbitFeedCore.historyMax) }
  }
  /// History as a file (names and states only, and each chat's folder so it can be opened again).
  func historyData() -> Data {
    let e = JSONEncoder(); e.dateEncodingStrategy = .secondsSince1970; e.outputFormatting = [.sortedKeys]
    return (try? e.encode(hist)) ?? Data("[]".utf8)
  }
  mutating func loadHistory(_ data: Data) {
    let d = JSONDecoder(); d.dateDecodingStrategy = .secondsSince1970
    guard let h = try? d.decode([Hist].self, from: data) else { return }
    hist = h.sorted { $0.closedAt > $1.closedAt }.map { var x = $0; x.alive = false; x.orcaId = OrbitFeedCore.orcaId(x.orcaId); return x }
    reconcileHistory()
    hist = Array(hist.prefix(OrbitFeedCore.historyMax))
  }

  /// The feed forwards proven ID changes to the saved layout before it publishes new pills.
  mutating func takeMigrations() -> [String: String] {
    let result = migrations.mapValues { destination in
      var seen = Set<String>(), id = destination
      while let next = migrations[id], seen.insert(id).inserted { id = next }
      return id
    }.filter { $0.key != $0.value }
    migrations.removeAll()
    return result
  }

  private mutating func migrate(_ from: String, to: String) {
    guard from != to else { return }
    if knownMigrations[from] != to {
      knownMigrations[from] = to
      migrations[from] = to
    }
    if activeId == from { activeId = to }
  }

  private mutating func reconcileHistory(_ live: Rec? = nil) {
    // Index only provider identities. An old Orca-only row can be folded when it has one known provider.
    let known = hist.compactMap { row in
      row.sessionId.isEmpty || row.orcaId.isEmpty ? nil : (row.agent, row.sessionId, row.orcaId)
    } + (live.map { [($0.agent, $0.sessionId, $0.orcaId)] } ?? [])
    var rows: [Hist] = []
    for var row in hist {
      let old = row.id
      let peers = known.filter { $0.0 == row.agent && $0.2 == row.orcaId && !$0.1.isEmpty }
      if !row.orcaId.isEmpty, row.sessionId.isEmpty, Set(peers.map { $0.1 }).count == 1 {
        row.sessionId = peers[0].1
      }
      if row.agent == "codex", row.orcaId.isEmpty, !row.sessionId.isEmpty {
        let peers = Set(known.filter { $0.0 == row.agent && $0.1 == row.sessionId && !$0.2.isEmpty }.map { $0.2 })
        if peers.count == 1 { row.orcaId = peers.first! }
      }
      if let live, !live.sessionId.isEmpty, row.agent == live.agent, row.sessionId == live.sessionId,
         row.orcaId.isEmpty || row.orcaId == live.orcaId {
        if !live.orcaId.isEmpty { row.orcaId = live.orcaId }
        if let t = OrbitFeedCore.trusted(live.orcaTitle, agent: live.agent) { row.title = t }   // Master 1.90: never a generic Orca title over a real name
        if row.paneKey.isEmpty { row.paneKey = live.paneKey }
        if row.orcaKind.isEmpty { row.orcaKind = live.orcaKind }
      }
      if !row.sessionId.isEmpty || !row.orcaId.isEmpty {
        row.id = OrbitFeedCore.chatId(agent: row.agent, session: row.sessionId, orca: row.orcaId)
      }
      migrate(old, to: row.id)
      if let i = rows.firstIndex(where: { $0.id == row.id }) {
        rows[i].since = min(rows[i].since, row.since)
        if rows[i].cwd.isEmpty { rows[i].cwd = row.cwd; rows[i].folder = row.folder }
        if rows[i].sessionId.isEmpty { rows[i].sessionId = row.sessionId }
        if rows[i].orcaId.isEmpty { rows[i].orcaId = row.orcaId }
        if rows[i].orcaKind.isEmpty { rows[i].orcaKind = row.orcaKind }
        if rows[i].paneKey.isEmpty { rows[i].paneKey = row.paneKey }
      } else { rows.append(row) }
    }
    hist = rows
  }

  /// Resolve two reports only after matching a provider ID or an Orca ID. Keep the older branch's order.
  private mutating func bind(_ matching: [Int], to id: String, pane: String = "") -> Int? {
    guard let main = matching.first else { return nil }
    var r = recs[main]
    for index in matching.dropFirst() {
      let other = recs[index]
      if r.paneOrca.isEmpty { r.paneOrca = other.paneOrca }
      r.paneMoves.formUnion(other.paneMoves)
      if other.seq < r.seq { r.seq = other.seq }
      r.firstSeen = min(r.firstSeen, other.firstSeen)
      if other.updated > r.updated {
        r.state = other.state; r.preNeed = other.preNeed; r.since = other.since; r.updated = other.updated
      }
      if r.orcaId.isEmpty { r.orcaId = other.orcaId }
      r.orcaAliases.formUnion(other.orcaAliases)
      if r.orcaTitle.isEmpty { r.orcaTitle = other.orcaTitle }
      if r.orcaKind.isEmpty { r.orcaKind = other.orcaKind }
      if r.paneKey.isEmpty { r.paneKey = other.paneKey }
      if r.dismissedAt == nil || (other.dismissedAt ?? .distantPast) > r.dismissedAt! {
        r.dismissedAt = other.dismissedAt; r.dismissedState = other.dismissedState
      }
      r.touched = [r.touched, other.touched].compactMap { $0 }.max()
      r.shown = r.shown || other.shown
      r.orcaListed = r.orcaListed || other.orcaListed
    }
    // The placement follows at once, also for a pane link (Astra 1.89 delta: holding it back dropped the saved hand
    // placement when the old pill folded away). The Orca ID, title and History stay provisional until a hook names it.
    for i in matching { migrate(recs[i].id, to: id) }
    if !pane.isEmpty { r.paneOrca = pane }
    r.id = id
    recs[main] = r
    for i in matching.dropFirst().sorted(by: >) { recs.remove(at: i) }
    return recs.firstIndex { $0.id == id }
  }

  // A terminal pane can be reused. It is a current location hint only, never a persisted identity.
  private func sameTerminal(_ r: Rec, pane: String, agent: String, at: Date) -> Bool {
    !pane.isEmpty && r.paneKey == pane && r.agent == agent &&
      (r.orcaKind.isEmpty || r.orcaKind == "terminal") && !r.providerEnded &&
      abs(r.updated.timeIntervalSince(at)) <= 5
  }

  /// A record as History may keep it: an Orca ID joined only by a pane is left out.
  private static func proven(_ r: Rec) -> Rec {
    guard !r.paneOrca.isEmpty, r.orcaId == r.paneOrca else { return r }
    var r = r
    r.orcaId = ""; r.orcaTitle = ""; r.orcaKind = ""
    return r
  }
  /// A hook named the Orca ID a pane suggested: the held placement moves happen now.
  private mutating func confirmPane(_ k: Int) {
    let from = recs[k].paneMoves
    recs[k].paneOrca = ""; recs[k].paneMoves = []
    for old in from { migrate(old, to: recs[k].id) }
    reconcileHistory(recs[k])
  }
  /// An exact ID contradicts the pane: the other chat's Orca ID, title and placement are let go, nothing migrated.
  private mutating func dropPane(_ k: Int) {
    let o = recs[k].paneOrca
    recs[k].paneOrca = ""; recs[k].paneMoves = []
    recs[k].orcaAliases.remove(o)
    if recs[k].orcaId == o { recs[k].orcaId = ""; recs[k].orcaTitle = ""; recs[k].orcaKind = ""; recs[k].orcaListed = false }
    let id = OrbitFeedCore.chatId(agent: recs[k].agent, session: recs[k].sessionId, orca: recs[k].orcaId)
    if id != recs[k].id, !recs.contains(where: { $0.id == id }) {
      if activeId == recs[k].id { activeId = id }
      recs[k].id = id
    }
  }

  // MARK: changes

  private mutating func add(_ r: Rec) -> Int {
    var r = r
    seq += 1; r.seq = seq
    recs.append(r)
    return recs.count - 1
  }
  private mutating func set(_ i: Int, _ s: OrbState, at: Date) {
    if recs[i].state != s { recs[i].state = s; recs[i].since = at }
    if at > recs[i].updated { recs[i].updated = at }
  }
  /// Out of History and back on the orb (it ran again, or the person reopened it).
  private mutating func bringBack(_ i: Int) {
    recs[i].dismissedAt = nil
    // Astra 1.89 delta: only a proven identity takes a saved History row away (a pane link may be another chat).
    if recs[i].paneOrca.isEmpty { hist.removeAll { $0.id == recs[i].id } }
  }
  /// The chat is over: into History (unless it never showed), its record goes.
  private mutating func end(_ i: Int, at: Date) {
    let r = recs[i]
    if r.dismissedAt != nil {
      if r.paneOrca.isEmpty, let h = hist.firstIndex(where: { $0.id == r.id }) { hist[h].alive = false; hist[h].state = r.state }
    } else if r.shown { file(r, at: at, alive: false) }
    if activeId == r.id { activeId = nil }
    recs.remove(at: i)
  }
  /// A chat seen again after Master started: a row in History for it decides whether it is still put away.
  private mutating func meetHistory(_ i: Int, newTurn: Bool, at: Date) {
    guard recs[i].paneOrca.isEmpty, let h = hist.first(where: { $0.id == recs[i].id }) else { return }
    if (newTurn && at > h.closedAt) || at.timeIntervalSince(h.closedAt) > 1.5 && recs[i].state == .working { hist.removeAll { $0.id == h.id }; return }
    recs[i].dismissedAt = h.closedAt
    recs[i].dismissedState = h.state
    if let k = hist.firstIndex(where: { $0.id == h.id }) { hist[k].alive = true }
  }

  /// One event from the script. True when something the orb shows may have changed.
  @discardableResult mutating func apply(_ d: OrbitFeedCore.Drop, now: Date) -> Bool {
    let before = snapshotKey(now)
    let providerKey = "\(d.tool):\(d.id)"
    if d.sig == "start" { cleared.remove(providerKey) }
    if cleared.contains(providerKey) { return false }
    var oid = OrbitFeedCore.orcaId(d.orca)
    if !oid.isEmpty {
      for k in recs.indices where !recs[k].paneOrca.isEmpty {
        let mine = recs[k].agent == d.tool && recs[k].sessionId == d.id, named = recs[k].paneOrca == oid
        if mine && named { confirmPane(k) } else if mine || named { dropPane(k) }
      }
    }
    let providerMatches = recs.indices.filter {
      let r = recs[$0]
      return r.agent == d.tool && r.sessionId == d.id &&
        (d.tool == "claude" || oid.isEmpty || r.orcaId.isEmpty || r.orcaId == oid)
    }
    if oid.isEmpty && providerMatches.count > 1 { return false }
    let sid = providerMatches.first(where: { recs[$0].orcaId == oid }) ?? providerMatches.first
    if oid.isEmpty, let sid { oid = recs[sid].orcaId }
    // Only a hook's own Orca ID ties the provider to an Orca session. A shared pane stays a provisional link.
    var pane = sid.map { recs[$0].paneOrca == oid ? oid : "" } ?? ""
    if oid.isEmpty, sid == nil {
      // Never onto a chat closed into History: an unproven pane link must not take its row (or bring it back and drop it).
      let matches = recs.filter { $0.orcaListed && $0.orcaKind == "terminal" && $0.sessionId.isEmpty && $0.dismissedAt == nil && sameTerminal($0, pane: d.pane, agent: d.tool, at: d.at) }
      if matches.count == 1 { oid = matches[0].orcaId; pane = oid }
    }
    var orca = oid.isEmpty ? nil : recs.firstIndex { $0.orcaId == oid || $0.orcaAliases.contains(oid) }
    if let i = orca, !recs[i].sessionId.isEmpty, recs[i].sessionId != d.id {
      // A new Claude session may take the same Orca pane after /clear. Keep the old chat in History.
      guard d.tool == recs[i].agent else { return false }
      if d.tool == "codex" && recs[i].orcaKind != "terminal" && !d.orca.isEmpty {
        guard d.at >= recs[i].updated else { return false }
      } else {
        guard d.sig == "start", d.source == "clear" || d.source == "resume" else { return false }
        cleared.insert("\(recs[i].agent):\(recs[i].sessionId)")
        recs[i].orcaId = ""; recs[i].paneKey = ""; recs[i].orcaKind = ""; recs[i].orcaAliases.removeAll()
        if let h = hist.firstIndex(where: { $0.id == recs[i].id }) {
          hist[h].orcaId = ""; hist[h].paneKey = ""; hist[h].orcaKind = ""
        }
        end(i, at: d.at)
        return apply(d, now: now) || before != snapshotKey(now)
      }
    }
    if let i = orca, recs[i].agent != d.tool && recs[i].agent != "orca" { orca = nil; oid = ""; pane = "" }
    if sid == nil, orca == nil, d.tool == "claude", d.sig == "start", d.source == "clear", d.pid > 1,
       let old = recs.firstIndex(where: { $0.agent == "claude" && $0.hooked && $0.pid == d.pid && $0.orcaId.isEmpty }) {
      cleared.insert("claude:\(recs[old].sessionId)")
      end(old, at: d.at)
      return apply(d, now: now) || before != snapshotKey(now)
    }
    let id = OrbitFeedCore.chatId(agent: d.tool, session: d.id, orca: oid)
    let existing = [sid, orca].compactMap { $0 }
    let matches = existing.enumerated().filter { existing.firstIndex(of: $0.element) == $0.offset }.map(\.element)
    let found = bind(matches, to: id, pane: pane)
    let fresh = found == nil
    if fresh && d.sig == "closed" { return false }
    let i = found ?? add(Rec(id: id, agent: d.tool, since: d.at, updated: d.at, firstSeen: d.at))
    if !oid.isEmpty {
      if recs[i].orcaId.isEmpty || d.at >= recs[i].updated { recs[i].orcaId = oid }
      recs[i].orcaAliases.insert(oid)
      migrate("orca:\(oid)", to: id)
      if !pane.isEmpty { recs[i].paneOrca = pane }
    }
    // Master 1.90 (the developer: a pill said only "Claude chat"): the chat's own title belongs to its provider session. Another session
    // on the same record (a new Codex session in one Orca chat) starts with none; an event with no title (the hook sends one
    // only when the provider gives it) never blanks a known name; an older event never undoes a newer one (a late drop).
    if !recs[i].sessionId.isEmpty && recs[i].sessionId != d.id { recs[i].customTitle = ""; recs[i].titleAt = .distantPast }
    recs[i].sessionId = d.id
    recs[i].agent = d.tool
    recs[i].hooked = true
    if !d.cwd.isEmpty && recs[i].cwd.isEmpty { recs[i].cwd = d.cwd }
    if !d.title.isEmpty && d.at >= recs[i].titleAt { recs[i].customTitle = d.title; recs[i].titleAt = d.at }
    if !d.tty.isEmpty { recs[i].tty = d.tty }
    if d.pid > 1 { recs[i].pid = d.pid }
    if !d.host.isEmpty { recs[i].host = d.host }
    if !d.term.isEmpty { recs[i].term = d.term }
    if !d.entry.isEmpty { recs[i].entry = d.entry }
    if !d.pane.isEmpty { recs[i].paneKey = d.pane }
    if !d.handle.isEmpty { recs[i].handle = d.handle }

    if fresh || matches.count > 1 || hist.contains(where: { $0.id == id || ($0.orcaId == oid && !oid.isEmpty) }) {
      reconcileHistory(OrbBook.proven(recs[i]))
    }
    // The hook records whole seconds. A late event can supply identity without rewinding newer state.
    if !fresh && d.at.addingTimeInterval(1) < recs[i].updated { return before != snapshotKey(now) }
    recs[i].providerEnded = d.sig == "closed"

    var newTurn = false
    let wasDone = recs[i].state == .done && recs[i].shown
    let stateWas = recs[i].state
    switch d.sig {
    case "start":
      // a chat only opened is not on the orb yet; one opened again with its past (--resume) is, waiting for the person
      if d.source == "resume" { if !recs[i].shown { recs[i].state = .done; recs[i].since = d.at }; recs[i].shown = true; newTurn = true }
      if d.at > recs[i].updated { recs[i].updated = d.at }
    case "working":
      if d.sub {
        if recs[i].state == .need { set(i, recs[i].preNeed, at: d.at) }   // the question a sub agent asked was answered
      } else {
        if d.event == "UserPromptSubmit" { recs[i].draftKeys = 0; newTurn = true }
        set(i, .working, at: d.at); recs[i].shown = true
      }
    case "need":
      if recs[i].state != .need { recs[i].preNeed = recs[i].shown && recs[i].state == .done ? .done : .working }
      set(i, .need, at: d.at); recs[i].shown = true
    case "idle":
      if recs[i].state == .working && recs[i].shown { set(i, .done, at: d.at) }
    case "done":
      if d.tool == "codex" && (wasDone || fresh) { newTurn = true }   // Codex only says when a turn completes: a second one is a new turn
      set(i, .done, at: d.at); recs[i].shown = true; recs[i].draftKeys = 0
    case "closed":
      if recs[i].orcaListed {
        recs[i].pid = 0
        if d.reason != "clear" { set(i, .done, at: d.at) }
      } else {
        if d.reason == "clear" { cleared.insert(providerKey) }
        end(i, at: d.at)
        return before != snapshotKey(now)
      }
    default: return false
    }
    if fresh { meetHistory(i, newTurn: newTurn, at: d.at) }
    else if recs[i].dismissedAt != nil {
      // Closed by hand (or folded away) while it still runs: its later events only colour its row in History. It comes
      // back on the orb by itself for two things only: a new prompt, or the moment it starts to need an answer.
      if newTurn || (recs[i].state == .need && stateWas != .need) { bringBack(i) }
      else if recs[i].paneOrca.isEmpty, let h = hist.firstIndex(where: { $0.id == recs[i].id }) { hist[h].state = recs[i].state }
    }
    if recs[i].shown && recs[i].dismissedAt == nil && recs[i].paneOrca.isEmpty { hist.removeAll { $0.id == recs[i].id } }
    return before != snapshotKey(now)
  }

  /// Orca's own list. `whole` false (a cut list) never closes a chat.
  @discardableResult mutating func applyOrca(_ list: [OrbitFeedCore.OrcaAgent], whole: Bool = true, now: Date) -> Bool {
    let before = snapshotKey(now)
    let seen = Set(list.map(\.orcaSessionId))
    var reported = Set<String>(), routed = Set<String>()
    let ordered = list.sorted { ($0.updatedAt ?? 0) > ($1.updatedAt ?? 0) }
    for a in ordered {
      guard let st = OrbitFeedCore.orcaState(a.state), reported.insert(a.orcaSessionId).inserted else { continue }
      let at = a.updatedAt.map { Date(timeIntervalSince1970: $0 / 1000) } ?? now
      let oid = a.orcaSessionId
      let direct = recs.firstIndex { $0.orcaId == oid || $0.orcaAliases.contains(oid) }
      var peer: Int?, byPane = false
      // Never a pane join onto a chat closed into History: its row and dismissal stay its own (Astra 1.89 delta).
      if a.kind == "terminal", direct.map({ recs[$0].sessionId.isEmpty && recs[$0].dismissedAt == nil }) ?? true,
         !ordered.contains(where: { $0.kind == "terminal" && $0.paneKey == a.paneKey && $0.orcaSessionId != oid }) {
        let candidates = recs.indices.filter {
          recs[$0].hooked && recs[$0].orcaId.isEmpty && recs[$0].dismissedAt == nil && sameTerminal(recs[$0], pane: a.paneKey, agent: a.agent, at: at)
        }
        if candidates.count == 1 { peer = candidates[0]; byPane = true }
      }
      let agent = peer.map { recs[$0].agent } ?? (direct.flatMap { recs[$0].hooked ? recs[$0].agent : nil } ?? a.agent)
      let saved = Set(hist.filter { $0.orcaId == oid && $0.agent == agent && !$0.sessionId.isEmpty }.map(\.sessionId))
      let provider = (peer ?? direct).map { recs[$0].sessionId } ?? ""
      let sid = provider.isEmpty && saved.count == 1 ? saved.first! : provider
      let id = OrbitFeedCore.chatId(agent: agent, session: sid, orca: oid)
      if peer == nil { peer = recs.firstIndex { $0.id == id } }
      // A hook record found only by its pane stays provisional until a hook names this Orca ID.
      let found = bind(peer == direct ? [direct].compactMap { $0 } : [peer, direct].compactMap { $0 }, to: id, pane: byPane ? oid : "")
      if found == nil && st == .done && now.timeIntervalSince(at) > OrbitFeedCore.doneKeep { continue }
      let i = found ?? add(Rec(id: id, agent: agent, since: at, updated: at, firstSeen: now))
      recs[i].orcaAliases.insert(oid)
      guard routed.insert(id).inserted else { continue }
      recs[i].orcaId = oid
      if recs[i].sessionId.isEmpty { recs[i].sessionId = sid }
      recs[i].orcaListed = true
      recs[i].orcaKind = a.kind
      if !a.paneKey.isEmpty { recs[i].paneKey = a.paneKey }
      if !a.title.isEmpty {
        recs[i].orcaTitle = a.title
        if recs[i].paneOrca != oid, let t = OrbitFeedCore.trusted(a.title, agent: recs[i].agent), let h = hist.firstIndex(where: { $0.id == id }) { hist[h].title = t }
      }
      if !recs[i].hooked { recs[i].agent = a.agent }
      if found == nil || (peer != nil && peer != direct) {
        if found == nil { recs[i].state = st; recs[i].shown = true }
        reconcileHistory(OrbBook.proven(recs[i]))
        if found == nil || recs[i].dismissedAt == nil { meetHistory(i, newTurn: false, at: at) }
      }
      // Both report (Claude inside Orca): the script is first by a second or so. Orca's word counts when it is newer.
      let newer = at.timeIntervalSince(recs[i].updated) >= (recs[i].hooked ? 1.5 : 0)
      if newer && (recs[i].state != st || !recs[i].shown) {
        let ran = st == .working && recs[i].state == .done   // done to working: a new prompt
        let asks = st == .need && recs[i].state != .need
        if asks { recs[i].preNeed = recs[i].state == .done ? .done : .working }
        set(i, st, at: at); recs[i].shown = true
        if recs[i].dismissedAt != nil {
          if (ran || asks) && at > recs[i].dismissedAt! { bringBack(i) }
          else if recs[i].paneOrca.isEmpty, let h = hist.firstIndex(where: { $0.id == recs[i].id }) { hist[h].state = st }
        }
      } else if !recs[i].hooked && at > recs[i].updated { recs[i].updated = at }
    }
    // gone from Orca's list: closed (contract O4)
    if whole {
      for r in recs where r.orcaListed && r.orcaAliases.isDisjoint(with: seen) {
        if let i = recs.firstIndex(where: { $0.id == r.id }) {
          if recs[i].hooked && recs[i].pid > 1 { recs[i].orcaListed = false } else { end(i, at: now) }
        }
      }
    }
    return before != snapshotKey(now)
  }

  /// Orca quit: its chats are not running any more. They leave the orb quietly (they are not closed chats) and come
  /// back from Orca's list when it runs again.
  @discardableResult mutating func orcaQuit(now: Date) -> Bool {
    let before = snapshotKey(now)
    for r in recs where r.inOrca { if activeId == r.id { activeId = nil } }
    let gone = Set(recs.filter { $0.inOrca && $0.dismissedAt != nil }.map(\.id))
    for k in hist.indices where gone.contains(hist[k].id) { hist[k].alive = false }
    recs.removeAll { $0.inOrca }
    return before != snapshotKey(now)
  }

  /// The process a chat ran in ended and its script never said so (a closed window, a crash): closed.
  @discardableResult mutating func processEnded(_ pid: Int32, now: Date) -> Bool {
    let before = snapshotKey(now)
    while let i = recs.firstIndex(where: { $0.pid == pid && pid > 1 }) {
      if recs[i].orcaListed { recs[i].pid = 0; recs[i].providerEnded = true }
      else { end(i, at: now) }
    }
    return before != snapshotKey(now)
  }

  /// Close task (right click on a chat, or the X in the expanded island's list): into History. The chat itself is never
  /// touched and never stopped. Safe to call again and again (a second call does nothing).
  @discardableResult mutating func close(_ id: String, now: Date) -> Bool {
    guard let i = recs.firstIndex(where: { $0.id == id && $0.dismissedAt == nil }) else { return false }
    recs[i].dismissedAt = now
    recs[i].dismissedState = recs[i].state
    recs[i].draftKeys = 0; recs[i].typingAt = nil
    file(recs[i], at: now, alive: true)
    if activeId == id { activeId = nil }
    return true
  }

  /// Reopen from History: a chat that still runs comes straight back; one that ended is started again by OrbitFeed
  /// and leaves History when its script reports (so a start that fails leaves the row where it was).
  mutating func reopen(_ id: String, now: Date) -> ReopenPlan {
    if let i = recs.firstIndex(where: { $0.id == id }) {
      if recs[i].dismissedAt != nil { bringBack(i); recs[i].shown = true; recs[i].touched = now }
      return .focus(id: id)
    }
    guard let h = hist.first(where: { $0.id == id }) else { return .none }
    if (h.agent == "claude" || h.agent == "codex") && !h.sessionId.isEmpty { return .resume(agent: h.agent, sessionId: h.sessionId, cwd: h.cwd) }
    if !h.orcaId.isEmpty || !h.paneKey.isEmpty { return .orca }
    return .none
  }

  /// Chats that are done and were left alone for doneKeep fold into History. Returns when to look again (nil: never).
  mutating func expire(now: Date) -> (changed: Bool, next: Date?) {
    let before = snapshotKey(now)
    var next: Date?
    func sooner(_ d: Date) { if next == nil || d < next! { next = d } }
    for r in recs where r.shown && r.dismissedAt == nil {
      if r.inOrca && !r.orcaListed {
        let due = r.firstSeen.addingTimeInterval(OrbitFeedCore.orcaGrace)
        if due > now { sooner(due) }
      }
      guard r.state == .done else { continue }
      let last = max(r.updated, r.touched ?? r.updated)
      let due = last.addingTimeInterval(OrbitFeedCore.doneKeep)
      if due <= now, let i = recs.firstIndex(where: { $0.id == r.id }) {
        recs[i].dismissedAt = now; recs[i].dismissedState = .done; recs[i].draftKeys = 0; recs[i].typingAt = nil
        file(recs[i], at: now, alive: true)
        if activeId == r.id { activeId = nil }
      } else if due > now { sooner(due) }
    }
    return (before != snapshotKey(now), next)
  }

  /// The chat in the window in front (contract O8). nil keeps the last one: the glow stays where the person last was.
  @discardableResult mutating func setActive(_ id: String?, now: Date) -> Bool {
    guard let id, id != activeId, let i = recs.firstIndex(where: { $0.id == id && $0.dismissedAt == nil && $0.shown }) else { return false }
    activeId = id
    recs[i].touched = now
    return true
  }
  /// Keys went to this chat (how many, never which). Answering a question is not a draft.
  @discardableResult mutating func typed(_ id: String, keys: Int, now: Date) -> Bool {
    guard keys > 0, let i = recs.firstIndex(where: { $0.id == id && $0.dismissedAt == nil && $0.shown }) else { return false }
    recs[i].typingAt = now
    recs[i].touched = now
    if recs[i].state != .need { recs[i].draftKeys = min(recs[i].draftKeys + keys, 1_000_000) }
    if activeId != id { activeId = id }
    return true
  }

  private func snapshotKey(_ now: Date) -> [OrbChat] { chats(now: now) + history() }
}

// MARK: - switching the Dynamic Orb's hooks on and off (file work only, through AiInstaller's own write)

struct OrbitInstaller {
  let p: OrbitPaths
  private var fm: FileManager { .default }
  private var ai: AiInstaller { AiInstaller(p: AiPaths(home: p.home)) }

  static let codexComment = "# Added by PS: Dynamic Orb. Switch it off in PS Settings to remove it."
  static let codexKept = "# PS kept your own notify here, it still runs: "
  enum Outcome: Equatable { case done, nothing, refused(String) }

  /// The script, its inbox and its per chat files, written fresh every time (a newer Master may have a newer script).
  func ensureScript() throws {
    for d in [p.dir, p.inbox, p.sessions] {
      try fm.createDirectory(at: d, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
      try? fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: d.path)
    }
    let text = OrbitFeedCore.hookScript()
    if ai.read(p.hook) != text { try Data(text.utf8).write(to: p.hook, options: .atomic) }
    try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: p.hook.path)
  }
  private func isDir(_ u: URL) -> Bool { var d: ObjCBool = false; return fm.fileExists(atPath: u.path, isDirectory: &d) && d.boolValue }
  var claudeFound: Bool { isDir(p.claudeDir) }
  var codexFound: Bool { isDir(p.codexDir) }

  // Claude Code

  private func entry() -> [String: Any] { ["type": "command", "command": p.claudeCommand, "timeout": 5, "async": true] }
  /// The containers Master itself made in Claude Code's settings (`hooks`, and event lists in it), so Off takes out only
  /// those when they are empty again; one that was there before, even an empty one, stays exactly as it was (Gate 2).
  /// Kept beside the script (orbit/made.json), by the settings file's path. Only what still holds a line of Master's counts.
  struct Made: Equatable {
    var hooks = false, events: Set<String> = []
    func keep(_ ev: String?) -> Bool { ev.map { !events.contains($0) } ?? !hooks }
    /// What is still Master's: a container that holds none of Master's lines any more is the person's now.
    func live(_ o: [String: Any]) -> Made {
      let h = o["hooks"] as? [String: Any] ?? [:]
      let mine = Set(h.keys.filter { ev in (h[ev] as? [Any] ?? []).contains { item in
        AiDoneCore.isOurs(item, marker: OrbitFeedCore.marker) || ((item as? [String: Any])?["hooks"] as? [Any] ?? []).contains { AiDoneCore.isOurs($0, marker: OrbitFeedCore.marker) } } })
      return Made(hooks: hooks && !mine.isEmpty, events: events.intersection(mine))
    }
  }
  private var madeFile: URL { p.dir.appendingPathComponent("made.json") }
  func made(_ url: URL) -> Made {
    let all = (try? JSONSerialization.jsonObject(with: Data(contentsOf: madeFile))) as? [String: Any] ?? [:]
    let m = all[url.path] as? [String: Any] ?? [:]
    return Made(hooks: m["hooks"] as? Bool ?? false, events: Set(m["events"] as? [String] ?? []))
  }
  func setMade(_ url: URL, _ m: Made) {
    var all = (try? JSONSerialization.jsonObject(with: Data(contentsOf: madeFile))) as? [String: Any] ?? [:]
    all[url.path] = m == Made() ? nil : ["hooks": m.hooks, "events": m.events.sorted()]
    if all.isEmpty { try? fm.removeItem(at: madeFile); return }
    try? fm.createDirectory(at: p.dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    try? Data(AiDoneCore.render(all).utf8).write(to: madeFile, options: .atomic)
  }

  /// The settings with Master's lines for exactly these events (every older line of Master's taken out first).
  static func wanted(_ o: [String: Any], events: [String], entry: [String: Any], made: Made? = nil) -> [String: Any] {
    var out = AiDoneCore.removing(o, marker: OrbitFeedCore.marker, keepEmpty: made.map { m in { m.keep($0) } })
    var hooks = out["hooks"] as? [String: Any] ?? [:]
    for ev in events { hooks[ev] = ([["hooks": [entry]]] as [Any]) + (hooks[ev] as? [Any] ?? []) }   // in front (OrbJSONText.inserting)
    out["hooks"] = hooks
    return out
  }
  /// Master's lines are already exactly right: one on each wanted event, as Master writes it, and none anywhere else. Then
  /// nothing is written, even when another tool's line now sits after Master's (no churn at every launch).
  static func exact(_ o: [String: Any], events: [String], entry: [String: Any]) -> Bool {
    let hooks = o["hooks"] as? [String: Any] ?? [:]
    for (ev, v) in hooks {
      let mine = (v as? [Any] ?? []).flatMap { item -> [Any] in
        if AiDoneCore.isOurs(item, marker: OrbitFeedCore.marker) { return [item] }
        return ((item as? [String: Any])?["hooks"] as? [Any] ?? []).filter { AiDoneCore.isOurs($0, marker: OrbitFeedCore.marker) }
      }
      if events.contains(ev) {
        guard mine.count == 1, let d = mine[0] as? [String: Any], NSDictionary(dictionary: d).isEqual(to: entry) else { return false }
        guard (v as? [Any] ?? []).contains(where: { (($0 as? [String: Any])?["hooks"] as? [Any])?.contains(where: { AiDoneCore.isOurs($0, marker: OrbitFeedCore.marker) }) == true }) else { return false }
      } else if !mine.isEmpty { return false }
    }
    return events.allSatisfy { hooks[$0] != nil }
  }
  /// The settings text with Master's lines for `events`, every other byte as it was (OrbJSONText), and the containers Master
  /// made for them. nil (Gate 2): the text edit cannot be made or would not give exactly `want`; Master then leaves the
  /// file alone (it is never written whole any more).
  static func addingText(_ text: String, events: [String], command: String, want: [String: Any], made: Made = Made()) -> (text: String, made: Made)? {
    let blank = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty   // no file yet (or an empty one): OrbJSONText.adding starts it
    guard let clean = blank ? text : OrbJSONText.removing(text, marker: OrbitFeedCore.marker, made: made),
          let out = OrbJSONText.adding(clean, events: events, command: command, timeout: 5),
          let back = AiDoneCore.parseObject(out), NSDictionary(dictionary: back).isEqual(to: want),
          let before = AiDoneCore.parseObject(clean) else { return nil }
    let had = before["hooks"] as? [String: Any]
    let present = Set(had?.keys.map { $0 } ?? [])
    return (out, Made(hooks: made.hooks || had == nil, events: made.events.intersection(present).union(events.filter { !present.contains($0) })))
  }
  /// The settings text with exactly Master's lines taken out, every other byte as it was. nil: no safe text edit.
  static func removingText(_ text: String, want: [String: Any], made: Made = Made()) -> String? {
    guard let out = OrbJSONText.removing(text, marker: OrbitFeedCore.marker, made: made), let back = AiDoneCore.parseObject(out),
          NSDictionary(dictionary: back).isEqual(to: want) else { return nil }
    return out
  }
  func claudeOn() -> Bool {
    guard let o = AiDoneCore.parseObject(ai.read(p.claudeSettings)) else { return false }
    return AiDoneCore.hasOurs(o, .grouped(event: "Stop", matcher: nil, entry: [:]), marker: OrbitFeedCore.marker)
  }
  /// On (and after an update): the lines are there for every event, nothing else in the file is touched. The file is
  /// read once; when it changed before Master writes, or the edit cannot keep every other byte, it is left alone (Gate 2).
  func installClaude(interrupt: Bool) -> Outcome {
    guard claudeFound else { return .nothing }
    let text = ai.read(p.claudeSettings)
    if text == nil && fm.fileExists(atPath: p.claudeSettings.path) { return .refused("Master could not read \(ai.display(p.claudeSettings)), so it left it alone.") }
    guard let o = AiDoneCore.parseObject(text) else { return .refused("Master could not read \(ai.display(p.claudeSettings)), so it left it alone.") }
    let events = OrbitFeedCore.claudeEvents + (interrupt ? [OrbitFeedCore.interruptEvent] : [])
    let m = made(p.claudeSettings).live(o)
    let out = OrbitInstaller.wanted(o, events: events, entry: entry(), made: m)
    if NSDictionary(dictionary: out).isEqual(to: o) || OrbitInstaller.exact(o, events: events, entry: entry()) { return .done }
    guard let edit = OrbitInstaller.addingText(text ?? "", events: events, command: p.claudeCommand, want: out, made: m) else { return .refused("Master could not change Claude Code's settings. Nothing was changed.") }
    do { try ai.write(edit.text, to: p.claudeSettings, ifStill: text); setMade(p.claudeSettings, edit.made); return .done }
    catch { return .refused("Master could not change Claude Code's settings. Nothing was changed.") }
  }
  func uninstallClaude() -> Outcome {
    guard let text = ai.read(p.claudeSettings) else {
      return fm.fileExists(atPath: p.claudeSettings.path) ? .refused("Master could not read \(ai.display(p.claudeSettings)), so it left it alone.") : .nothing
    }
    guard let o = AiDoneCore.parseObject(text) else { return .refused("Master could not read \(ai.display(p.claudeSettings)), so it left it alone.") }
    let m = made(p.claudeSettings).live(o)
    let out = AiDoneCore.removing(o, marker: OrbitFeedCore.marker, keepEmpty: { m.keep($0) })
    if NSDictionary(dictionary: out).isEqual(to: o) { setMade(p.claudeSettings, Made()); return .nothing }
    if ai.created(p.claudeSettings) && out.isEmpty && ai.realFile(p.claudeSettings) == p.claudeSettings {
      guard ai.read(p.claudeSettings) == text else { return .refused("Master could not change Claude Code's settings. Nothing was changed.") }
      try? fm.removeItem(at: p.claudeSettings); ai.setCreated(p.claudeSettings, false); setMade(p.claudeSettings, Made()); ai.tidy(); return .done
    }
    guard let edit = OrbitInstaller.removingText(text, want: out, made: m) else { return .refused("Master could not change Claude Code's settings. Nothing was changed.") }
    do { try ai.write(edit, to: p.claudeSettings, ifStill: text); setMade(p.claudeSettings, Made()); return .done }
    catch { return .refused("Master could not change Claude Code's settings. Nothing was changed.") }
  }

  // Codex: the top level notify in config.toml, chained

  /// A one line TOML array of strings ("a", 'b'), or nil when it is anything else (Master then leaves the line alone).
  static func tomlStrings(_ value: String) -> [String]? {
    var s = Substring(value.trimmingCharacters(in: .whitespaces))
    guard s.hasPrefix("["), let close = s.lastIndex(of: "]") else { return nil }
    let tail = s[s.index(after: close)...].trimmingCharacters(in: .whitespaces)
    guard tail.isEmpty || tail.hasPrefix("#") else { return nil }
    s = s[s.index(after: s.startIndex)..<close]
    var out: [String] = []
    var i = s.startIndex
    func skipSpace() { while i < s.endIndex, s[i] == " " || s[i] == "\t" { i = s.index(after: i) } }
    while true {
      skipSpace()
      if i == s.endIndex { break }
      let q = s[i]
      guard q == "\"" || q == "'" else { return nil }
      i = s.index(after: i)
      var cur = ""
      var closed = false
      while i < s.endIndex {
        let c = s[i]
        if c == q { closed = true; i = s.index(after: i); break }
        if q == "\"" && c == "\\" {
          let n = s.index(after: i)
          guard n < s.endIndex else { return nil }
          switch s[n] { case "\"": cur.append("\""); case "\\": cur.append("\\"); case "n": cur.append("\n"); case "t": cur.append("\t"); default: return nil }
          i = s.index(after: n)
          continue
        }
        cur.append(c); i = s.index(after: i)
      }
      guard closed else { return nil }
      out.append(cur)
      skipSpace()
      if i == s.endIndex { break }
      guard s[i] == "," else { return nil }
      i = s.index(after: i)
    }
    return out
  }
  enum CodexNotify: Equatable { case none, ours, theirs(line: Int, args: [String]), unreadable }
  /// The top level `notify` of a config.toml, read as TOML (Gate 2): every spelling of the key counts ("notify",
  /// 'notify', notify), a line inside a multi line string never does. A file that is not valid TOML, a notify that is a
  /// table, or one over several lines is unreadable, and Master leaves the file alone.
  static func codexNotify(_ toml: String) -> CodexNotify {
    guard let doc = Toml.parse(toml) else { return .unreadable }
    guard let v = doc.root["notify"] else { return .none }
    guard case .arr(let items) = v, let at = doc.top.first(where: { $0.key == ["notify"] }), at.first == at.last else { return .unreadable }
    var args: [String] = []
    for it in items { guard case .str(let a) = it else { return .unreadable }; args.append(a) }
    if args.contains(where: { $0.contains(OrbitFeedCore.marker) }) { return .ours }
    guard !args.isEmpty, !args.contains(where: { $0.contains("\n") }) else { return .unreadable }
    return .theirs(line: at.first, args: args)
  }
  /// The top level notify as a TOML value, nil when there is none (or the text is not TOML).
  static func notifyValue(_ toml: String) -> Toml.Value? { Toml.parse(toml)?.root["notify"] }
  func codexLine(chaining args: [String]) -> String {
    "notify = [" + (["/bin/sh", p.hook.path, "codex-notify"] + args).map(AiDoneCore.tomlString).joined(separator: ", ") + "]"
  }
  /// Master's lines that lost their notify (someone took the line out): they go, so Master can start clean.
  static func withoutOrphans(_ toml: String) -> String {
    var lines = toml.components(separatedBy: "\n")
    var i = 0
    while i < lines.count {
      if AiDoneCore.withoutCR(lines[i]) == codexComment {
        var j = i + 1
        if j < lines.count, lines[j].hasPrefix(codexKept) { j += 1 }
        let has = j < lines.count && lines[j].trimmingCharacters(in: .whitespaces).hasPrefix("notify") && lines[j].contains(OrbitFeedCore.marker)
        if !has { lines.removeSubrange(i..<j); continue }
      }
      i += 1
    }
    return lines.joined(separator: "\n")
  }
  /// The config with Master's notify: in place of the person's own (kept in a comment and still run), else at the top.
  /// nil: nothing to do, or nothing Master may write. Gate 2: the whole proposed file is read as TOML first and must hold
  /// exactly what the old one held, with only the top level notify changed to Master's; else the file is left alone.
  func codexAdding(_ toml: String) -> String? {
    guard Toml.parse(toml) != nil else { return nil }
    let clean = OrbitInstaller.withoutOrphans(toml)
    let out: String, notify: Toml.Value?
    switch OrbitInstaller.codexNotify(clean) {
    case .ours, .unreadable:
      if clean == toml { return nil }
      out = clean; notify = OrbitInstaller.notifyValue(toml)
    case .none:
      let head = OrbitInstaller.codexComment + "\n" + codexLine(chaining: []) + "\n"
      out = clean.isEmpty ? head : head + "\n" + clean   // always Master's own blank line, so Off never takes one of theirs
      notify = .arr(["/bin/sh", p.hook.path, "codex-notify"].map { .str($0) })
    case .theirs(let n, let args):
      var lines = clean.components(separatedBy: "\n")
      let own = lines[n]
      lines.replaceSubrange(n...n, with: [OrbitInstaller.codexComment, OrbitInstaller.codexKept + own, codexLine(chaining: args)])
      out = lines.joined(separator: "\n")
      notify = .arr((["/bin/sh", p.hook.path, "codex-notify"] + args).map { .str($0) })
    }
    return Toml.sameBut(toml, out, notify: notify) ? out : nil
  }
  /// The config with exactly Master's lines taken out and the person's own notify back as it was. nil (Gate 2): the result
  /// would not read as TOML holding exactly the old file with the person's own notify back (or none); left alone.
  static func codexRemoving(_ toml: String) -> String? {
    if !toml.contains(OrbitFeedCore.marker) && !toml.contains(codexComment) { return toml }   // nothing of Master's: nothing to read
    guard Toml.parse(toml) != nil else { return nil }
    let clean = withoutOrphans(toml)
    var lines = clean.components(separatedBy: "\n")
    guard case .ours = codexNotify(clean), let i = Toml.parse(clean)?.top.first(where: { $0.key == ["notify"] })?.first else {
      return clean == toml || Toml.sameBut(toml, clean, notify: notifyValue(toml)) ? clean : nil
    }
    var from = i, own: String?
    // Gate 2 r2 (fable 1): a CRLF file's lines end in a carriage return here. It is set aside to read the kept line and
    // to know Master's own lines, and the kept line goes back with it, so the file comes back byte for byte.
    if from > 0, lines[from - 1].hasPrefix(codexKept) { own = String(lines[from - 1].dropFirst(codexKept.count)); from -= 1 }
    if from > 0, AiDoneCore.withoutCR(lines[from - 1]) == codexComment { from -= 1 }
    // Gate 2 r3 (astra 5): no kept line (another editor dropped the comments, or moved Master's line away from them). The
    // person's command is still in Master's own line, after "codex-notify": it goes back as their notify. When Master's line is
    // not in the shape Master writes, the command cannot be told apart, so the working chain is left alone (refused).
    if own == nil {
      guard case .arr(let items)? = notifyValue(clean) else { return nil }
      let words = items.compactMap { v -> String? in if case .str(let s) = v { return s }; return nil }
      guard words.count == items.count, let theirs = chained(words) else { return nil }
      if !theirs.isEmpty {
        let near = from > 0 ? lines[from - 1] : (i + 1 < lines.count ? lines[i + 1] : "")
        let cr = lines[i].hasSuffix("\r") || near.hasSuffix("\r")   // Master writes its lines without one; theirs had the file's
        own = "notify = [" + theirs.map(AiDoneCore.tomlString).joined(separator: ", ") + "]" + (cr ? "\r" : "")
      }
    }
    lines.replaceSubrange(from...i, with: own.map { [$0] } ?? [])
    if own == nil && from == 0 && lines.first.map(AiDoneCore.withoutCR) == "" && lines.count > 1 { lines.removeFirst() }   // the blank line Master put after its two
    let out = lines.joined(separator: "\n")
    let back: Toml.Value? = own.flatMap { notifyValue(AiDoneCore.withoutCR($0)) }
    if own != nil && back == nil { return nil }   // the kept line is not a notify any more: Master cannot tell what to put back
    return Toml.sameBut(toml, out, notify: back) ? out : nil
  }
  /// The person's command in Master's notify, the words after "codex-notify" ([] when Master chained nothing). nil when the
  /// line is not exactly the shape codexLine writes (/bin/sh, Master's script, codex-notify, then words without Master's).
  static func chained(_ words: [String]) -> [String]? {
    guard words.count >= 3, words[0] == "/bin/sh", words[1].hasSuffix(OrbitFeedCore.marker), words[2] == "codex-notify" else { return nil }
    let rest = Array(words[3...])
    return rest.contains(where: { $0.contains(OrbitFeedCore.marker) || $0.contains("\n") }) ? nil : rest
  }
  func codexOn() -> Bool { OrbitInstaller.codexNotify(ai.read(p.codexConfig) ?? "") == .ours }
  func installCodex() -> Outcome {
    guard codexFound else { return .nothing }
    let was = ai.read(p.codexConfig)
    if was == nil && fm.fileExists(atPath: p.codexConfig.path) { return .refused("Master could not read the notify line in \(ai.display(p.codexConfig)), so it left it alone.") }
    let toml = was ?? ""
    guard let out = codexAdding(toml) else { return OrbitInstaller.codexNotify(toml) == .ours ? .done : .refused("Master could not read the notify line in \(ai.display(p.codexConfig)), so it left it alone.") }
    do { try ai.write(out, to: p.codexConfig, ifStill: was); return OrbitInstaller.codexNotify(out) == .ours ? .done : .refused("Master could not read the notify line in \(ai.display(p.codexConfig)), so it left it alone.") }
    catch { return .refused("Master could not change Codex's settings. Nothing was changed.") }
  }
  func uninstallCodex() -> Outcome {
    guard let toml = ai.read(p.codexConfig) else {
      return fm.fileExists(atPath: p.codexConfig.path) ? .refused("Master could not change Codex's settings. Nothing was changed.") : .nothing
    }
    guard let out = OrbitInstaller.codexRemoving(toml) else { return .refused("Master could not change Codex's settings. Nothing was changed.") }
    if out == toml { return .nothing }
    if ai.created(p.codexConfig) && out.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && ai.realFile(p.codexConfig) == p.codexConfig {
      guard ai.read(p.codexConfig) == toml else { return .refused("Master could not change Codex's settings. Nothing was changed.") }
      try? fm.removeItem(at: p.codexConfig); ai.setCreated(p.codexConfig, false); ai.tidy(); return .done
    }
    do { try ai.write(out, to: p.codexConfig, ifStill: toml); return .done }
    catch { return .refused("Master could not change Codex's settings. Nothing was changed.") }
  }

  /// Off: the script, its inbox and its per chat files go. History stays (it is the person's list of closed chats).
  /// Gate 2 r2 (fable 1): the script stays while an Off was refused or a settings file still runs it (or cannot be
  /// read), because a Codex notify of the person's that Master chained runs through it. Its inbox and per chat files still
  /// go, so nothing is noted while Off. The next launch with the orb Off tries Off again (OrbitFeed.start).
  func removeScript(after outcomes: [Outcome] = []) {
    OrbitOrcaPlugin.remove(p)
    if !scriptStillRun(after: outcomes) { try? fm.removeItem(at: p.hook) }
    try? fm.removeItem(at: p.inbox)
    try? fm.removeItem(at: p.sessions)
    if ((try? fm.contentsOfDirectory(atPath: p.dir.path)) ?? ["x"]).isEmpty { try? fm.removeItem(at: p.dir) }
    let ps = p.dir.deletingLastPathComponent()
    if ((try? fm.contentsOfDirectory(atPath: ps.path)) ?? ["x"]).isEmpty { try? fm.removeItem(at: ps) }
  }
  /// An Off was refused, or Claude Code's settings or Codex's config still name the script (or cannot be read).
  func scriptStillRun(after outcomes: [Outcome]) -> Bool {
    if outcomes.contains(where: { if case .refused = $0 { return true }; return false }) { return true }
    for u in [p.claudeSettings, p.codexConfig] where fm.fileExists(atPath: u.path) {
      guard let text = ai.read(u) else { return true }
      if text.contains(OrbitFeedCore.marker) { return true }
    }
    return false
  }
}

// MARK: - Claude Code's settings edited as text (1.88 orbfix, the developer: Off leaves every other line byte for byte)

/// Adds and takes out the Dynamic Orb's hook lines in a JSON settings file AS TEXT, so every byte Master did not add stays
/// exactly as the person (or Claude Code) wrote it: their indentation, key order, spacing and escapes. Master's own lines
/// are written in the file's own style (indent, `": "` or `" : "`, one line or pretty), as whole lines of their own in
/// front of a list's first item. Taking out is the exact inverse of adding: Master's lines go together with the comma and
/// line break Master put after them, so On then Off
/// gives the file back byte for byte, also when the person edited other lines in between. A container Master's line was
/// the only thing in (an event list, `hooks`) goes as a whole, as AiDoneCore.removing does.
/// Every result is checked against the structural answer (AiDoneCore.adding / removing) by the caller.
enum OrbJSONText {
  final class Node {
    enum Kind { case object, array, string(String), other }
    let kind: Kind; let start: Int; var end: Int
    var keys: [String] = [], keyStarts: [Int] = [], keyEnds: [Int] = [], children: [Node] = []
    init(_ kind: Kind, _ start: Int, _ end: Int = 0) { self.kind = kind; self.start = start; self.end = end }
    var isObject: Bool { if case .object = kind { return true }; return false }
    var isArray: Bool { if case .array = kind { return true }; return false }
    var string: String? { if case .string(let s) = kind { return s }; return nil }
    /// The one member of that name (nil when there is none or more than one: Master then leaves the file alone).
    func member(_ k: String) -> Int? { let i = keys.indices.filter { keys[$0] == k }; return i.count == 1 ? i[0] : nil }
    func hasDuplicate(_ k: String) -> Bool { keys.filter { $0 == k }.count > 1 }
    /// Where child j starts in the text: its key for an object member, itself for an array item.
    func childStart(_ j: Int) -> Int { isObject ? keyStarts[j] : children[j].start }
  }

  private static let ws: Set<UInt8> = [0x20, 0x09, 0x0a, 0x0d]
  private struct Parser {
    let b: [UInt8]; var i = 0
    mutating func skip() { while i < b.count, OrbJSONText.ws.contains(b[i]) { i += 1 } }
    mutating func value() -> Node? {
      skip()
      guard i < b.count else { return nil }
      switch b[i] {
      case UInt8(ascii: "{"):
        let n = Node(.object, i); i += 1; skip()
        if i < b.count, b[i] == UInt8(ascii: "}") { i += 1; n.end = i; return n }
        while true {
          skip()
          guard i < b.count, b[i] == UInt8(ascii: "\"") else { return nil }
          let ks = i
          guard let k = string() else { return nil }
          let ke = i
          skip()
          guard i < b.count, b[i] == UInt8(ascii: ":") else { return nil }
          i += 1
          guard let v = value() else { return nil }
          n.keys.append(k); n.keyStarts.append(ks); n.keyEnds.append(ke); n.children.append(v)
          skip()
          guard i < b.count else { return nil }
          if b[i] == UInt8(ascii: ",") { i += 1; continue }
          if b[i] == UInt8(ascii: "}") { i += 1; n.end = i; return n }
          return nil
        }
      case UInt8(ascii: "["):
        let n = Node(.array, i); i += 1; skip()
        if i < b.count, b[i] == UInt8(ascii: "]") { i += 1; n.end = i; return n }
        while true {
          guard let v = value() else { return nil }
          n.children.append(v)
          skip()
          guard i < b.count else { return nil }
          if b[i] == UInt8(ascii: ",") { i += 1; continue }
          if b[i] == UInt8(ascii: "]") { i += 1; n.end = i; return n }
          return nil
        }
      case UInt8(ascii: "\""):
        let s = i
        guard let str = string() else { return nil }
        return Node(.string(str), s, i)
      default:
        let s = i
        while i < b.count, !OrbJSONText.ws.contains(b[i]), ![UInt8(ascii: ","), UInt8(ascii: "]"), UInt8(ascii: "}")].contains(b[i]) { i += 1 }
        return i > s ? Node(.other, s, i) : nil
      }
    }
    /// A JSON string at b[i] (the opening quote), decoded; i ends after the closing quote.
    mutating func string() -> String? {
      i += 1
      var out = [UInt8]()
      var pendingHigh: UInt32?
      func put(_ s: UInt32) { if let u = Unicode.Scalar(s) { out.append(contentsOf: Array(String(Character(u)).utf8)) } }
      while i < b.count {
        let c = b[i]
        if c == UInt8(ascii: "\"") { i += 1; return String(decoding: out, as: UTF8.self) }
        if c == UInt8(ascii: "\\") {
          guard i + 1 < b.count else { return nil }
          let e = b[i + 1]; i += 2
          switch e {
          case UInt8(ascii: "n"): out.append(0x0a)
          case UInt8(ascii: "t"): out.append(0x09)
          case UInt8(ascii: "r"): out.append(0x0d)
          case UInt8(ascii: "b"): out.append(0x08)
          case UInt8(ascii: "f"): out.append(0x0c)
          case UInt8(ascii: "u"):
            guard i + 4 <= b.count, let v = UInt32(String(decoding: b[i..<(i + 4)], as: UTF8.self), radix: 16) else { return nil }
            i += 4
            if (0xD800...0xDBFF).contains(v) { pendingHigh = v; continue }
            if (0xDC00...0xDFFF).contains(v), let h = pendingHigh { put(0x10000 + ((h - 0xD800) << 10) + (v - 0xDC00)); pendingHigh = nil; continue }
            put(v)
          default: out.append(e)   // \" \\ \/
          }
          pendingHigh = nil
          continue
        }
        out.append(c); i += 1
      }
      return nil
    }
  }
  /// The whole text as one JSON value (nil when it is not exactly one valid value).
  static func parse(_ b: [UInt8]) -> Node? {
    var p = Parser(b: b)
    guard let v = p.value() else { return nil }
    p.skip()
    return p.i == b.count ? v : nil
  }

  /// How the file writes itself, so Master's lines look like the rest.
  struct Style { var compact: Bool; var unit: String; var colon: String }
  static func style(_ b: [UInt8], _ root: Node) -> Style {
    let inner = Array(b[root.start..<root.end])
    let compact = !inner.contains(0x0a) && !root.children.isEmpty
    var unit = "  "
    if let first = root.children.indices.first {
      var k = root.keyStarts[first] - 1
      while k > root.start, b[k] == 0x20 || b[k] == 0x09 { k -= 1 }
      if b[k] == 0x0a { let u = String(decoding: b[(k + 1)..<root.keyStarts[first]], as: UTF8.self); if !u.isEmpty { unit = u } }
    }
    var colon = compact ? ":" : ": "
    func findColon(_ n: Node) -> String? {
      if n.isObject, let j = n.children.indices.first { return String(decoding: b[n.keyEnds[j]..<n.children[j].start], as: UTF8.self) }
      for c in n.children { if let s = findColon(c) { return s } }
      return nil
    }
    if let c = findColon(root), c.contains(":"), c.allSatisfy({ $0 == ":" || $0 == " " || $0 == "\t" }) { colon = c }
    return Style(compact: compact, unit: unit, colon: colon)
  }

  static func quote(_ s: String) -> String {
    var o = "\""
    for u in s.unicodeScalars {
      switch u {
      case "\"": o += "\\\""
      case "\\": o += "\\\\"
      case "\n": o += "\\n"
      case "\r": o += "\\r"
      case "\t": o += "\\t"
      default: if u.value < 0x20 { o += String(format: "\\u%04x", u.value) } else { o.unicodeScalars.append(u) }
      }
    }
    return o + "\""
  }
  /// Master's hook group, `{"hooks": [ {type, command, timeout, async} ]}`, at indentation 0 in the file's style.
  static func group(command: String, timeout: Int, style s: Style) -> String {
    let pairs = [("type", quote("command")), ("command", quote(command)), ("timeout", String(timeout)), ("async", "true")]
    if s.compact { return "{" + quote("hooks") + s.colon + "[{" + pairs.map { quote($0.0) + s.colon + $0.1 }.joined(separator: ",") + "}]}" }
    let u = s.unit
    let entry = pairs.map { u + u + u + quote($0.0) + s.colon + $0.1 }.joined(separator: ",\n")
    return "{\n" + u + quote("hooks") + s.colon + "[\n" + u + u + "{\n" + entry + "\n" + u + u + "}\n" + u + "]\n}"
  }

  /// The leading spaces and tabs of the line that holds byte `at`.
  private static func lineIndent(_ b: [UInt8], _ at: Int) -> String {
    var s = at
    while s > 0, b[s - 1] != 0x0a { s -= 1 }
    var e = s
    while e < b.count, b[e] == 0x20 || b[e] == 0x09 { e += 1 }
    return String(decoding: b[s..<e], as: UTF8.self)
  }
  /// `text` (written at indentation 0) put in FRONT of the first child of container `c`, spaced as the file spaces
  /// that child. So Master adds whole lines of its own and never changes one of the person's lines (appending would have
  /// to add a comma to the line before). Claude Code runs every hook of an event side by side, so the place in the list
  /// changes nothing about when Master's line runs.
  /// Into an empty container Master's text goes in front of the spacing that is already inside it, which stays byte for
  /// byte (Gate 2), so taking Master's text out again gives the container back exactly (see `cleared`). A container Master
  /// makes itself is made as `[\n]` or `{\n}`, so its lines come out as before.
  static func inserting(_ b: [UInt8], into c: Node, _ text: String, style s: Style) -> [UInt8] {
    if c.children.isEmpty {
      let inside = b[(c.start + 1)..<(c.end - 1)]
      let li = lineIndent(b, c.start)
      let inner: String
      if s.compact { inner = text }
      else if inside.contains(0x0a) { inner = "\n" + li + s.unit + text.replacingOccurrences(of: "\n", with: "\n" + li + s.unit) }
      else { inner = text.replacingOccurrences(of: "\n", with: "\n" + li) }
      return Array(b[..<(c.start + 1)]) + Array(inner.utf8) + Array(b[(c.start + 1)...])
    }
    let at = c.childStart(0)
    let sep = String(decoding: b[(c.start + 1)..<at], as: UTF8.self)
    let indent = sep.split(separator: "\n", omittingEmptySubsequences: false).last.map(String.init) ?? ""
    let piece = (sep.contains("\n") ? text.replacingOccurrences(of: "\n", with: "\n" + indent) : text) + "," + sep
    return Array(b[..<at]) + Array(piece.utf8) + Array(b[at...])
  }

  /// Byte ranges that take the children `drop` out of container `c` (at least one child stays): a child after a kept
  /// one goes with the comma and spacing before it, a leading run goes with the comma and spacing after it.
  static func cuts(_ c: Node, drop: Set<Int>) -> [Range<Int>] {
    guard let firstKept = c.children.indices.first(where: { !drop.contains($0) }) else { return [] }
    var out: [Range<Int>] = []
    if firstKept > 0 { out.append(c.childStart(0)..<c.childStart(firstKept)) }
    for j in (firstKept + 1)..<c.children.count where drop.contains(j) { out.append(c.children[j - 1].end..<c.children[j].end) }
    return out
  }
  static func applying(_ b: [UInt8], cuts: [Range<Int>]) -> [UInt8]? {
    let sorted = cuts.sorted { $0.lowerBound < $1.lowerBound }
    for (a, c) in zip(sorted, sorted.dropFirst()) where a.upperBound > c.lowerBound { return nil }
    var out = b
    for r in sorted.reversed() { out.removeSubrange(r) }
    return out
  }

  /// The byte range that empties container `c` of all its children and keeps the spacing after the last one (what
  /// was inside it before Master put its text in front): the inverse of `inserting` into an empty container.
  static func cleared(_ c: Node) -> Range<Int> { (c.start + 1)..<(c.children.last?.end ?? (c.start + 1)) }

  static func isOurs(_ n: Node, marker: String) -> Bool {
    guard n.isObject, let j = n.member("command") else { return false }
    return n.children[j].string?.contains(marker) == true
  }

  /// The text with every hook line carrying `marker` taken out (only those). nil: not one JSON object, or a shape Master
  /// cannot edit safely (a key twice); the caller then leaves the file alone. `made` (Gate 2): an event list or `hooks`
  /// that Master's lines leave empty goes only when Master made it; one that was there before stays, with its own spacing.
  /// nil: every container left empty goes (before Gate 2).
  static func removing(_ text: String, marker: String, made: OrbitInstaller.Made? = nil) -> String? {
    let b = Array(text.utf8)
    guard let root = parse(b), root.isObject else { return nil }
    if root.hasDuplicate("hooks") { return nil }
    guard let h = root.member("hooks") else { return text }
    let hooks = root.children[h]
    guard hooks.isObject else { return text }
    var all: [Range<Int>] = []
    var dropEvents = Set<Int>()
    for (ei, ev) in hooks.children.enumerated() where ev.isArray {
      var dropGroups = Set<Int>()
      for (gi, item) in ev.children.enumerated() {
        if isOurs(item, marker: marker) { dropGroups.insert(gi); continue }
        guard item.isObject else { continue }
        if item.hasDuplicate("hooks") { return nil }
        guard let hi = item.member("hooks"), item.children[hi].isArray else { continue }
        let inner = item.children[hi]
        let mine = Set(inner.children.indices.filter { isOurs(inner.children[$0], marker: marker) })
        if mine.isEmpty { continue }
        if mine.count == inner.children.count { dropGroups.insert(gi) } else { all += cuts(inner, drop: mine) }
      }
      if dropGroups.isEmpty { continue }
      if dropGroups.count == ev.children.count {
        if made?.keep(hooks.keys[ei]) == true { all.append(cleared(ev)) } else { dropEvents.insert(ei) }
      } else { all += cuts(ev, drop: dropGroups) }
    }
    if !dropEvents.isEmpty {
      if dropEvents.count == hooks.children.count {
        if made?.keep(nil) == true { all.append(cleared(hooks)) }
        else if root.children.count == 1 { all.append(made == nil ? (root.start + 1)..<(root.end - 1) : cleared(root)) } else { all += cuts(root, drop: [h]) }
      } else { all += cuts(hooks, drop: dropEvents) }
    }
    if all.isEmpty { return text }
    guard let out = applying(b, cuts: all) else { return nil }
    return String(decoding: out, as: UTF8.self)
  }

  /// The text (with none of Master's lines in it) with one Master group at the front of each event's list. A missing `hooks`
  /// or event list is added at the front of its object. nil: a shape Master cannot edit safely.
  static func adding(_ text: String, events: [String], command: String, timeout: Int) -> String? {
    var b = Array((text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "{\n}\n" : text).utf8)
    guard let first = parse(b), first.isObject else { return nil }
    let s = style(b, first)
    let groupText = group(command: command, timeout: timeout, style: s)
    for ev in events.reversed() {   // each goes in front, so the new event lists end up in the contract's order
      guard var root = parse(b), root.isObject, !root.hasDuplicate("hooks") else { return nil }
      if root.member("hooks") == nil {
        b = inserting(b, into: root, quote("hooks") + s.colon + (s.compact ? "{}" : "{\n}"), style: s)
        guard let r = parse(b) else { return nil }
        root = r
      }
      guard let h = root.member("hooks"), root.children[h].isObject else { return nil }
      var hooks = root.children[h]
      if hooks.hasDuplicate(ev) { return nil }
      if hooks.member(ev) == nil {
        b = inserting(b, into: hooks, quote(ev) + s.colon + (s.compact ? "[]" : "[\n]"), style: s)
        guard let r = parse(b), let h2 = r.member("hooks") else { return nil }
        hooks = r.children[h2]
      }
      guard let e = hooks.member(ev), hooks.children[e].isArray else { return nil }
      b = inserting(b, into: hooks.children[e], groupText, style: s)
    }
    return String(decoding: b, as: UTF8.self)
  }
}

// MARK: - Launch in CLI, and the Unable to launch card (the developer's addition, 1.88 orbfix)

/// A chat that cannot open in the app it ran in (Orca, an IDE, a closed window) can be started again in the CLI: a new
/// window of the CLI app (macOS Terminal) in the chat's own folder, running `claude --resume <id>` or `codex resume <id>`.
/// Only on a click. Safety: the command is built from a session id checked against a strict character set and a folder
/// path in single quotes, and from nothing else, so nothing can be put into the shell through either.
/// When it cannot start (the chat is gone, its folder or session file is gone, the tool is not installed, Master may not
/// control the CLI app, the window did not start), the island opens a card that says why, with the chat's own local facts.
/// Everything here is read from local files only; nothing leaves the Mac.
enum OrbLaunch {
  /// A session id as Claude Code and Codex make them (UUIDs and the like): 1 to 64 of A to Z, a to z, 0 to 9, `-` and
  /// `_`, starting with a letter or a digit (so it can never read as an option).
  static func validId(_ s: String) -> Bool {
    guard (1...64).contains(s.count), let f = s.unicodeScalars.first, CharacterSet.alphanumerics.contains(f), f.isASCII else { return false }
    return s.unicodeScalars.allSatisfy { $0.isASCII && (CharacterSet.alphanumerics.contains($0) || $0 == "-" || $0 == "_") }
  }
  /// A folder that may go into the command: an absolute path with no line break, no NUL and no control character but a
  /// tab (harmless inside single quotes).
  static func validFolder(_ s: String) -> Bool {
    s.hasPrefix("/") && s.count <= 1024 && !s.unicodeScalars.contains { $0 != "\t" && (CharacterSet.controlCharacters.contains($0) || CharacterSet.newlines.contains($0)) }
  }
  /// The exact command the CLI app runs (and "Copy launch command" copies): `cd '<folder>' && claude --resume <id>`.
  /// nil: not a tool Master can resume, or an id that is not one a tool gave.
  static func command(agent: String, sessionId: String, cwd: String) -> String? {
    guard validId(sessionId) else { return nil }
    let run: String
    switch agent { case "claude": run = "claude --resume \(sessionId)"; case "codex": run = "codex resume \(sessionId)"; default: return nil }
    guard validFolder(cwd) else { return run }
    return "cd \(OrbitFeedCore.shQuote(cwd)) && \(run)"
  }

  enum Failure: Equatable {
    case notFound, noSession, stillRunning, cliMissing(String), folderMissing, sessionMissing, permissionOff, didNotStart
    /// The short plain reason on the card.
    var reason: String {
      switch self {
      case .notFound: return "Master cannot find this chat any more."
      case .noSession: return "Master has no session id for this chat, so it cannot start it again."
      case .stillRunning: return "It is still running, so Master will not start it twice. Open it where it runs."
      case .cliMissing(let tool): return "\(tool) is not installed on this Mac."
      case .folderMissing: return "Its folder is not on this Mac any more."
      case .sessionMissing: return "Its session file is gone, so it cannot be resumed."
      case .permissionOff: return OrbitFeedCore.Words.terminalBlocked
      case .didNotStart: return "The CLI app did not start it."
      }
    }
    var log: String {
      switch self {
      case .notFound: return "not found"; case .noSession: return "no session id"; case .stillRunning: return "still running"; case .cliMissing: return "tool not installed"
      case .folderMissing: return "folder missing"; case .sessionMissing: return "session file missing"; case .permissionOff: return "may not control the CLI app"; case .didNotStart: return "did not start"
      }
    }
  }

  /// What the card shows about a chat: its own local facts only.
  struct Card: Equatable {
    var id: String
    var title: String
    var agent: String
    var folder: String
    var sessionId: String
    var transcript: String?
    var lastRan: Date?
    var firstOpened: Date?
    var messages: Int?
    var failure: Failure
    var tool: String { OrbitFeedCore.agentName(agent == "orca" ? "" : agent) }
    var command: String? { OrbLaunch.command(agent: agent, sessionId: sessionId, cwd: folder) }
    /// What "Copy path" copies: the session file when there is one, else the chat's folder.
    var copyPath: String? { transcript ?? (folder.isEmpty ? nil : folder) }
  }
  static let unableTitle = "Unable to launch"
  static let copyPath = "Copy path", copyCommand = "Copy launch command", tryAgain = "Try Launch in CLI again", copied = "Copied", notKnown = "Not known"
  static let labels = (name: "Name", tool: "Tool", folder: "Folder", lastRan: "Last ran", session: "Session id", transcript: "Transcript", messages: "Messages", first: "First opened")
  /// "11 Dec 2026, 14:02 GMT+4": a date and time with its time zone.
  static func dateText(_ d: Date, tz: TimeZone = .current) -> String {
    let f = DateFormatter(); f.locale = Locale(identifier: "en_GB"); f.timeZone = tz; f.dateFormat = "d MMM yyyy, HH:mm"
    return f.string(from: d) + " " + (tz.abbreviation(for: d) ?? tz.identifier)
  }
  /// A path as the card shows it: the home folder as ~.
  static func shown(_ path: String, home: String) -> String { path == home ? "~" : path.hasPrefix(home + "/") ? "~" + path.dropFirst(home.count) : path }
  /// The card's lines, in order: name, tool, folder, last ran, session id, transcript, messages, first opened.
  static func lines(_ c: Card, home: String, tz: TimeZone = .current) -> [(String, String)] {
    let L = labels
    return [(L.name, c.title), (L.tool, c.tool), (L.folder, c.folder.isEmpty ? notKnown : shown(c.folder, home: home)),
            (L.lastRan, c.lastRan.map { dateText($0, tz: tz) } ?? notKnown), (L.session, c.sessionId.isEmpty ? notKnown : c.sessionId),
            (L.transcript, c.transcript.map { shown($0, home: home) } ?? notKnown), (L.messages, c.messages.map(String.init) ?? notKnown),
            (L.first, c.firstOpened.map { dateText($0, tz: tz) } ?? notKnown)]
  }

  // reading the session file (local, read only; its words are never kept)

  /// Claude Code keeps a chat in ~/.claude/projects/<its folder with / and . as ->/<id>.jsonl; Codex in
  /// ~/.codex/sessions/<year>/<month>/<day>/rollout-<time>-<id>.jsonl (and Orca's own Codex home). nil: not found.
  static func transcript(agent: String, sessionId: String, cwd: String, paths p: OrbitPaths) -> URL? {
    guard validId(sessionId) else { return nil }
    let fm = FileManager.default
    if agent == "claude" {
      let enc = cwd.map { $0 == "/" || $0 == "." ? "-" : String($0) }.joined()
      let direct = p.claudeProjects.appendingPathComponent(enc).appendingPathComponent(sessionId + ".jsonl")
      if fm.fileExists(atPath: direct.path) { return direct }
      for dir in ((try? fm.contentsOfDirectory(at: p.claudeProjects, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])) ?? []).prefix(4000) {
        let u = dir.appendingPathComponent(sessionId + ".jsonl")
        if fm.fileExists(atPath: u.path) { return u }
      }
      return nil
    }
    guard agent == "codex" else { return nil }
    for root in [p.codexSessions, p.orcaCodexSessions] {
      guard let e = fm.enumerator(at: root, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles]) else { continue }
      var seen = 0
      for case let u as URL in e {
        seen += 1
        if seen > 200_000 { break }
        if e.level > 4 { e.skipDescendants(); continue }
        if u.lastPathComponent.hasSuffix("-\(sessionId).jsonl") { return u }
      }
    }
    return nil
  }
  /// How many messages (the person's and the AI's) the session file holds. Lines are only counted, by the record's own
  /// type marker; nothing of what they say is kept. At most 64 MB is read; nil when it cannot be read.
  static func messageCount(_ url: URL, agent: String) -> Int? {
    guard let h = try? FileHandle(forReadingFrom: url) else { return nil }
    defer { try? h.close() }
    let marks: [Data] = agent == "codex" ? [Data(#""role":"user""#.utf8), Data(#""role":"assistant""#.utf8)] : [Data(#""type":"user""#.utf8), Data(#""type":"assistant""#.utf8)]
    let codexMsg = Data(#""type":"message""#.utf8)
    var n = 0, read = 0, carry = Data()
    while read < 64 << 20, let chunk = try? h.read(upToCount: 1 << 20), !chunk.isEmpty {
      read += chunk.count
      var buf = carry + chunk
      while let nl = buf.firstIndex(of: 0x0a) {
        let line = buf[buf.startIndex..<nl]
        if (agent != "codex" || line.range(of: codexMsg) != nil) && marks.contains(where: { line.range(of: $0) != nil }) { n += 1 }
        buf = buf[(nl + 1)...]
      }
      carry = Data(buf)
      if carry.count > 8 << 20 { carry = Data() }   // one line that long is not a message line worth reading on
    }
    if !carry.isEmpty, (agent != "codex" || carry.range(of: codexMsg) != nil), marks.contains(where: { carry.range(of: $0) != nil }) { n += 1 }
    return n
  }
  /// When the session file was made and last written.
  static func times(_ url: URL) -> (first: Date?, last: Date?) {
    let v = try? url.resourceValues(forKeys: [.creationDateKey, .contentModificationDateKey])
    return (v?.creationDate, v?.contentModificationDate)
  }
}

// MARK: - the Orca plugin route (the developer's Q11, 1.88 orbfix): prepared, OFF until the developer approves its access list

/// A small Orca plugin that tells Master the moment an Orca chat changes state, so Master asks Orca's own list at once (today Master
/// waits for Orca's state file to change). It writes one EMPTY file into Master's inbox per change: no title, no state, no
/// prompt, nothing of the chat. Master then does what it does already (`orca agent list`).
///
/// OFF: no code path turns it on. It runs only when ALL of these are true, and Master itself does none of them:
/// 1. The developer has approved the access list below (Gate 1).
/// 2. The key `orbit.orcaPlugin` in Master's defaults (domain com.cincee.ps) holds exactly `approvalToken`. Nothing in Master
///    writes that key; it is set by hand: `defaults write com.cincee.ps orbit.orcaPlugin "approved: agent:read"`.
///    A different access list gives a different token, so an old yes never covers new access.
/// 3. The Dynamic Orb is on. Master then writes the plugin's two files to ~/Library/PS/orbit/orca-plugin (only then).
/// 4. In Orca: Settings, Plugins, "Turn on plugins", then the folder loaded and its fingerprint approved by the developer in
///    Orca's own prompt (`orca plugin dev load ~/Library/PS/orbit/orca-plugin`, then `--approve <fingerprint>`).
/// Until then a `.poke` file that turns up in the inbox is thrown away unread.
enum OrbitOrcaPlugin {
  /// The access this prepared plugin asks Orca for, with Orca's own words for it.
  static let access: [(kind: String, orca: String)] = [("agent:read", "Get notified when agent status changes")]
  /// Permissions considered in the earlier report. The current API can focus real terminals only.
  /// It requires broad workspace:write, and exposes no structured chat focus operation.
  static let laterAccess: [(kind: String, orca: String)] = [
    ("workspace:read", "Read your projects and workspaces (names, branches, paths and agent status) and the terminals in them, and get notified when they change"),
    ("workspace:write", "Open and rename your workspaces, hide projects from the sidebar or show them again, focus their terminals, open their files in Orca, and run its built-in commands"),
    ("agent:launch", "Start and resume agents in your workspaces, local and SSH"),
    ("history:read", "Read the list of your past agent sessions on this computer"),
  ]
  static let switchKey = "orbit.orcaPlugin"
  static var approvalToken: String { "approved: " + access.map(\.kind).joined(separator: ", ") }
  /// On only with the exact token for today's access list (absent, empty, an older or wider token: off).
  static func on(_ stored: String?) -> Bool { stored == approvalToken }
  static let id = "ps-dynamic-orb"

  static func manifest() -> String {
    let caps = access.map { "    { \"kind\": \"\($0.kind)\" }" }.joined(separator: ",\n")
    return """
    {
      "manifestVersion": 2,
      "execution": "trusted-worker",
      "id": "\(id)",
      "name": "PS Dynamic Orb",
      "version": "1.0.0",
      "description": "Tells PS on this Mac when a chat changes state, so the Dynamic Orb shows it at once. It sends nothing of the chat.",
      "engines": { "orca": ">=1.4.246" },
      "main": "main.mjs",
      "capabilities": [
    \(caps)
      ],
      "contributes": { "events": [{ "on": "agent.status.changed" }] }
    }

    """
  }
  /// The worker: one empty file per change into Master's inbox, nothing else.
  static func worker(inbox: String) -> String {
    let quoted = "'" + inbox.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "'", with: "\\'") + "'"
    return """
    // Added by PS (Dynamic Orb). Tells PS that an Orca chat changed state, so PS asks Orca's own list at once.
    // It writes one empty file and nothing else: no title, no state, no prompt, nothing of the chat.
    import { writeFileSync } from 'node:fs'
    import { join } from 'node:path'
    const inbox = \(quoted)
    export default function activate(orca) {
      return orca.events.on('agent.status.changed', () => {
        try { writeFileSync(join(inbox, `${Date.now() / 1000}.orca.poke`), '') } catch {}
      })
    }

    """
  }
  static func folder(_ p: OrbitPaths) -> URL { p.dir.appendingPathComponent("orca-plugin") }
  /// Only while it is on: the plugin's two files, so the developer can load them into Orca. Off: the folder goes.
  static func write(_ p: OrbitPaths) throws {
    let d = folder(p), fm = FileManager.default
    try fm.createDirectory(at: d, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    try Data(manifest().utf8).write(to: d.appendingPathComponent("orca-plugin.json"), options: .atomic)
    try Data(worker(inbox: p.inbox.path).utf8).write(to: d.appendingPathComponent("main.mjs"), options: .atomic)
  }
  static func remove(_ p: OrbitPaths) { try? FileManager.default.removeItem(at: folder(p)) }
}

// MARK: - History's search (contract O9): the ONE place a chat's words are read

/// Says stop to a running search (a new key was typed, History closed, 1Password or Signal came to the front).
final class OrbSearchToken {
  private let lock = NSLock()
  private var stopped = false
  private var onCancel: [() -> Void] = []
  var cancelled: Bool { lock.lock(); defer { lock.unlock() }; return stopped }
  func cancel() {
    lock.lock(); let was = stopped; stopped = true; let run = onCancel; onCancel = []; lock.unlock()
    if !was { run.forEach { $0() } }
  }
  /// Runs once when the search is cancelled (at once when it already was).
  func whenCancelled(_ f: @escaping () -> Void) {
    lock.lock(); let was = stopped; if !was { onCancel.append(f) }; lock.unlock()
    if was { f() }
  }
}

/// Reads local transcripts at the moment of searching, newest first, and hands back one line per chat that has the
/// typed words. Nothing is indexed, cached, copied, written or logged: every byte read here is dropped when its file
/// is done, and what the orb gets is a title, a folder's name and about 80 characters around the hit. The tests check
/// that no file is written and that this code has no log call.
enum OrbitSearchCore {
  struct Limits {
    var batchSeconds = 0.2          // hand over what was found after this much work,
    var batchHits = 40              // or this many hits, and carry on after
    var totalHits = 200             // then stop: this many chats found,
    var totalSeconds = 6.0          // this much work done,
    var totalBytes = 4 << 30        // or this much read
    var days = 30.0                 // chats touched in the last 30 days
    var linesPerFile = 40           // lines looked into per file before it is left (a word only in tool output)
    var lineBytes = 8 << 20         // a longer line is a pasted file or a picture, not a sentence
    static let standard = Limits()
  }
  static let before = 30, after = 46   // characters kept around the hit (the approved prototype's numbers)

  /// A chat the orb already knows (open or in History): its own title and id are used for a hit in its transcript.
  struct Known { var id: String; var agent: String; var sessionId: String; var title: String; var folder: String?; var when: Date; var resumable: Bool; var history: Bool }
  /// What a hit needs to be opened again; kept in memory only while History's search is open.
  struct Resume: Equatable { var agent: String; var sessionId: String; var cwd: String; var orcaId: String }
  struct Found { var hit: OrbHit; var resume: Resume }
  struct Source { var url: URL; var agent: String; var modified: Date; var size: Int }

  // the hit and its 80 characters

  /// The text around the first place `q` is in `text` (case and accents ignored), on one line, with where it sits.
  static func snippet(_ text: String, _ q: String) -> (text: String, range: Range<String.Index>)? {
    guard !q.isEmpty, let r = text.range(of: q, options: [.caseInsensitive, .diacriticInsensitive]) else { return nil }
    let from = text.index(r.lowerBound, offsetBy: -before, limitedBy: text.startIndex) ?? text.startIndex
    let to = text.index(r.upperBound, offsetBy: after, limitedBy: text.endIndex) ?? text.endIndex
    let flat = { (s: Substring) in String(s.map { $0.isNewline || $0 == "\t" ? " " : $0 }) }
    let head = (from > text.startIndex ? "…" : "") + flat(text[from..<r.lowerBound])
    let mid = flat(text[r])
    let out = head + mid + flat(text[r.upperBound..<to]) + (to < text.endIndex ? "…" : "")
    let a = out.index(out.startIndex, offsetBy: head.count)
    return (out, a..<out.index(a, offsetBy: mid.count))
  }

  // a fast look through a file's bytes for the typed words (ASCII letters in either case), before any line is parsed

  /// The query as it sits inside a JSON string, lowercased: the bytes to look for.
  static func needle(_ q: String) -> [UInt8] {
    guard let d = try? JSONSerialization.data(withJSONObject: [q], options: [.withoutEscapingSlashes]) else { return [] }
    let s = String(decoding: d, as: UTF8.self).dropFirst(2).dropLast(2)
    return Array(s.utf8).map { $0 >= 65 && $0 <= 90 ? $0 + 32 : $0 }
  }
  static func find(_ hay: UnsafeRawBufferPointer, _ needle: [UInt8], from: Int) -> Int? {
    let n = needle.count
    guard n > 0, hay.count >= n, from >= 0, let raw = hay.baseAddress else { return nil }
    let base = raw.assumingMemoryBound(to: UInt8.self)
    let first = needle[0], alt: UInt8 = first >= 97 && first <= 122 ? first - 32 : first
    let last = hay.count - n
    var i = from
    var a = -1, b = -1   // the next place each form of the first letter is (-2: no more)
    while i <= last {
      if a != -2 && a < i { a = memchr(base + i, Int32(first), last - i + 1).map { base.distance(to: $0.assumingMemoryBound(to: UInt8.self)) } ?? -2 }
      if alt == first { b = -2 } else if b != -2 && b < i { b = memchr(base + i, Int32(alt), last - i + 1).map { base.distance(to: $0.assumingMemoryBound(to: UInt8.self)) } ?? -2 }
      let at = a == -2 ? b : b == -2 ? a : min(a, b)
      if at < 0 { return nil }
      var k = 1
      while k < n { var c = base[at + k]; if c >= 65 && c <= 90 { c += 32 }; if c != needle[k] { break }; k += 1 }
      if k == n { return at }
      i = at + 1
    }
    return nil
  }
  static func lineBounds(_ hay: UnsafeRawBufferPointer, at: Int) -> (Int, Int) {
    let base = hay.baseAddress!.assumingMemoryBound(to: UInt8.self)
    var s = at; while s > 0 && base[s - 1] != 10 { s -= 1 }
    let e = memchr(base + at, 10, hay.count - at).map { base.distance(to: $0.assumingMemoryBound(to: UInt8.self)) } ?? hay.count
    return (s, e)
  }

  // what a person or the AI said in one transcript line (never a tool's input or output)

  static func claudeText(_ d: [String: Any]) -> String? {
    let type = d["type"] as? String
    guard type == "user" || type == "assistant", d["isSidechain"] as? Bool != true, d["isMeta"] as? Bool != true,
          let msg = d["message"] as? [String: Any] else { return nil }
    var text = ""
    if let s = msg["content"] as? String { text = s }
    else if let blocks = msg["content"] as? [Any] {
      text = blocks.compactMap { b -> String? in
        guard let b = b as? [String: Any], b["type"] as? String == "text" else { return nil }
        return b["text"] as? String
      }.joined(separator: "\n")
    }
    if type == "user" { text = AiDoneCore.promptText(text) }
    return text.isEmpty ? nil : text
  }
  static func codexText(_ d: [String: Any]) -> String? {
    guard let p = d["payload"] as? [String: Any] else { return nil }
    let type = p["type"] as? String
    var text = "", user = false
    if type == "user_message" || type == "agent_message" { text = p["message"] as? String ?? ""; user = type == "user_message" }
    else if type == "message", let role = p["role"] as? String, role == "user" || role == "assistant", let c = p["content"] as? [Any] {
      text = c.compactMap { ($0 as? [String: Any])?["text"] as? String }.joined(separator: "\n"); user = role == "user"
    }
    if user { text = AiDoneCore.promptText(text) }
    return text.isEmpty ? nil : text
  }
  static func uuidTail(_ name: String) -> String {
    let stem = (name as NSString).deletingPathExtension
    guard stem.count >= 36 else { return "" }
    let t = String(stem.suffix(36))
    return t.range(of: #"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"#, options: .regularExpression) != nil ? t : ""
  }

  /// One transcript: the first line a person or the AI wrote that has the words. nil: none (or cancelled).
  static func scan(_ src: Source, query: String, limits: Limits, token: OrbSearchToken) -> (text: String, range: Range<String.Index>, sessionId: String, cwd: String, when: Date, title: String)? {
    guard let data = try? Data(contentsOf: src.url, options: [.mappedIfSafe]), !data.isEmpty else { return nil }
    let nd = needle(query)
    guard !nd.isEmpty else { return nil }
    return data.withUnsafeBytes { (buf: UnsafeRawBufferPointer) -> (String, Range<String.Index>, String, String, Date, String)? in
      var from = 0, tries = 0
      while tries < limits.linesPerFile, !token.cancelled, let at = find(buf, nd, from: from) {
        let (s, e) = lineBounds(buf, at: at)
        from = e + 1; tries += 1
        guard e - s <= limits.lineBytes,
              let d = (try? JSONSerialization.jsonObject(with: Data(bytesNoCopy: UnsafeMutableRawPointer(mutating: buf.baseAddress! + s), count: e - s, deallocator: .none))) as? [String: Any],
              let text = src.agent == "claude" ? claudeText(d) : codexText(d), let sn = snippet(text, query) else { continue }
        var sid = "", cwd = "", title = ""
        if src.agent == "claude" {
          sid = OrbitFeedCore.token(d["sessionId"], max: 64, extra: "_-")
          if sid.isEmpty { sid = OrbitFeedCore.token((src.url.lastPathComponent as NSString).deletingPathExtension, max: 64, extra: "_-") }
          cwd = d["cwd"] as? String ?? ""
          // the chat's own title, when the person gave it one (its newest "custom-title" record)
          let mark = Array(#""type":"custom-title""#.utf8)
          var t = 0, lastAt = -1
          while !token.cancelled, let m = find(buf, mark, from: t) { lastAt = m; t = m + mark.count }
          if lastAt >= 0 {
            let (ts, te) = lineBounds(buf, at: lastAt)
            if te - ts < 65536, let o = (try? JSONSerialization.jsonObject(with: Data(bytesNoCopy: UnsafeMutableRawPointer(mutating: buf.baseAddress! + ts), count: te - ts, deallocator: .none))) as? [String: Any] {
              title = OrbitFeedCore.oneLine(o["customTitle"] as? String ?? "")
            }
          }
        } else {
          sid = uuidTail(src.url.lastPathComponent)
          // Codex says the folder once, in its first line
          let (_, fe) = lineBounds(buf, at: 0)
          if fe < 1 << 20, let o = (try? JSONSerialization.jsonObject(with: Data(bytesNoCopy: UnsafeMutableRawPointer(mutating: buf.baseAddress!), count: fe, deallocator: .none))) as? [String: Any] {
            cwd = (o["payload"] as? [String: Any])?["cwd"] as? String ?? ""
          }
        }
        guard !sid.isEmpty else { return nil }
        let when = AiDoneCore.date(d["timestamp"]) ?? src.modified
        return (sn.text, sn.range, sid, cwd.hasPrefix("/") ? cwd : "", when, title)
      }
      return nil
    }
  }

  /// The transcript files touched in the last `days`, newest first: Claude Code's, Codex's and the Codex inside Orca.
  /// Sub agents' own transcripts (in folders under a chat) are left out.
  static func sources(_ p: OrbitPaths, now: Date, days: Double, token: OrbSearchToken) -> [Source] {
    let fm = FileManager.default
    let keys: [URLResourceKey] = [.contentModificationDateKey, .fileSizeKey, .isRegularFileKey]
    let floor = now.addingTimeInterval(-days * 86400)
    var out: [Source] = []
    func take(_ u: URL, _ agent: String) {
      guard u.pathExtension == "jsonl", let v = try? u.resourceValues(forKeys: Set(keys)), v.isRegularFile == true,
            let m = v.contentModificationDate, m >= floor, let size = v.fileSize, size > 0 else { return }
      out.append(Source(url: u, agent: agent, modified: m, size: size))
    }
    for dir in (try? fm.contentsOfDirectory(at: p.claudeProjects, includingPropertiesForKeys: [.contentModificationDateKey], options: [.skipsHiddenFiles])) ?? [] {
      if token.cancelled { return [] }
      if let m = (try? dir.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate, m < floor { continue }   // no chat touched in it
      for f in (try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles])) ?? [] { take(f, "claude") }
    }
    for root in [p.codexSessions, p.orcaCodexSessions] {
      guard let e = fm.enumerator(at: root, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles]) else { continue }
      for case let u as URL in e {
        if token.cancelled { return [] }
        if e.level > 5 { e.skipDescendants(); continue }
        take(u, "codex")
      }
    }
    return out.sorted { $0.modified > $1.modified }
  }

  /// Orca's own history, from `orca search --json` (Orca's index; nothing is read from its files by Master).
  static func parseOrcaSearch(_ data: Data, query: String) -> [Found] {
    guard let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], o["ok"] as? Bool == true,
          let r = o["result"] as? [String: Any], let hits = r["hits"] as? [[String: Any]] else { return [] }
    return hits.compactMap { h in
      let agent = OrbitFeedCore.token(h["agent"]), sid = OrbitFeedCore.token(h["sessionId"], max: 64, extra: "_-")
      guard !agent.isEmpty, !sid.isEmpty else { return nil }
      let cwd = (h["cwd"] as? String).flatMap { $0.hasPrefix("/") ? $0 : nil } ?? ""
      let orcaId = OrbitFeedCore.token((h["structuredSession"] as? [String: Any])?["sessionId"], max: 80)
      let ev = h["evidence"] as? [String: Any]
      let raw = OrbitFeedCore.oneLine(ev?["snippet"] as? String ?? "", max: 200)
      let sn = snippet(raw, query)
      let when = AiDoneCore.date(ev?["timestamp"]) ?? AiDoneCore.date(h["updatedAt"]) ?? Date(timeIntervalSince1970: 0)
      let title = OrbitFeedCore.title(custom: "", orca: h["title"] as? String ?? "", cwd: cwd, agent: agent)
      let id = orcaId.isEmpty ? "\(agent):\(sid)" : "orca:\(orcaId)"
      let hit = OrbHit(id: id, source: OrbitFeedCore.source(agent: agent), title: title, folder: OrbitFeedCore.folder(cwd), when: when,
                       snippet: sn?.text ?? (raw.isEmpty ? nil : raw), range: sn?.range, resumable: agent == "claude" || agent == "codex")
      return Found(hit: hit, resume: Resume(agent: agent, sessionId: sid, cwd: cwd, orcaId: orcaId))
    }
  }

  /// Takes hits from the transcript scan and from Orca (two threads), each chat once, and remembers how to open them.
  final class Merger {
    private let lock = NSLock()
    private var seen = Set<String>()
    private var resume: [String: Resume] = [:]
    private var count = 0
    let limit: Int
    init(limit: Int) { self.limit = limit }
    func take(_ found: [Found]) -> [OrbHit] {
      lock.lock(); defer { lock.unlock() }
      var out: [OrbHit] = []
      for f in found where count < limit {
        let key = f.resume.sessionId.isEmpty ? f.hit.id : "\(f.resume.agent):\(f.resume.sessionId)"
        if seen.contains(key) || seen.contains(f.hit.id) { continue }
        seen.insert(key); seen.insert(f.hit.id)
        resume[f.hit.id] = f.resume
        out.append(f.hit); count += 1
      }
      return out
    }
    func resume(for id: String) -> Resume? { lock.lock(); defer { lock.unlock() }; return resume[id] }
    var full: Bool { lock.lock(); defer { lock.unlock() }; return count >= limit }
  }

  /// One search, to its end or until cancelled, on the calling thread (OrbitFeed.swift gives it a queue of its own).
  /// First the chats the orb knows by title and folder, then the transcripts newest first. `deliver` gets each batch.
  static func run(query: String, paths: OrbitPaths, known: [Known], codex: Bool, now: Date, token: OrbSearchToken, merger: Merger,
                  limits: Limits = .standard, clock: () -> Double = { ProcessInfo.processInfo.systemUptime },
                  rest: () -> Void = { usleep(15_000) }, deliver: ([OrbHit]) -> Void) {
    let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !q.isEmpty, !token.cancelled else { return }
    func has(_ s: String?) -> Bool { s?.range(of: q, options: [.caseInsensitive, .diacriticInsensitive]) != nil }
    // 1. History rows by their title or folder (no file is opened for these)
    let named = known.filter { $0.history && (has($0.title) || has($0.folder)) }.map { k in
      Found(hit: OrbHit(id: k.id, source: OrbitFeedCore.source(agent: k.agent), title: k.title, folder: k.folder, when: k.when, snippet: nil, range: nil, resumable: k.resumable),
            resume: Resume(agent: k.agent, sessionId: k.sessionId, cwd: "", orcaId: ""))
    }
    let first = merger.take(named)
    if !first.isEmpty, !token.cancelled { deliver(first) }
    // 2. the words in the chats themselves: two letters at least, or every file would match
    guard q.count >= 2 else { return }
    let bySession = Dictionary(known.filter { !$0.sessionId.isEmpty }.map { ("\($0.agent):\($0.sessionId)", $0) }, uniquingKeysWith: { a, _ in a })
    let started = clock()
    var batchStart = started, pending: [Found] = [], bytes = 0
    func flush() {
      let hits = merger.take(pending); pending = []
      if !hits.isEmpty, !token.cancelled { deliver(hits) }
      rest()
      batchStart = clock()
    }
    for src in sources(paths, now: now, days: limits.days, token: token) {
      if token.cancelled { return }
      if merger.full || clock() - started > limits.totalSeconds || bytes > limits.totalBytes { break }
      bytes += src.size
      if let f = scan(src, query: q, limits: limits, token: token) {
        let k = bySession["\(src.agent):\(f.sessionId)"]
        let title = k?.title ?? OrbitFeedCore.title(custom: f.title, orca: "", cwd: f.cwd, agent: src.agent)
        let hit = OrbHit(id: k?.id ?? "\(src.agent):\(f.sessionId)", source: OrbitFeedCore.source(agent: src.agent), title: title,
                         folder: k?.folder ?? OrbitFeedCore.folder(f.cwd), when: f.when, snippet: f.text, range: f.range,
                         resumable: src.agent == "claude" || (src.agent == "codex" && codex))
        pending.append(Found(hit: hit, resume: Resume(agent: src.agent, sessionId: f.sessionId, cwd: f.cwd, orcaId: "")))
      }
      if pending.count >= limits.batchHits || clock() - batchStart >= limits.batchSeconds { flush() }
    }
    if !token.cancelled { flush() }
  }
}
