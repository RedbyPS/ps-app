// The Dynamic Orb's feed, Master's side (Master 1.88). The rules, the script and the file work are in OrbitFeedCore.swift; this
// runs them and is the only thing the orb's view talks to:
// - chats and history are main thread snapshots; onChange is called on main, at most once a frame.
// - Everything else runs on queues of its own. Nothing here blocks the main thread: reading files, `orca`, `osascript`
//   and `claude --version` all run off it, each with a short time limit.
// - Event driven, no timer: the script's files (a folder watch), Orca's own state files (FSEvents, then one
//   `orca agent list --json`, never more than once a second and slower while nothing changes), a chat's process ending
//   (a kernel notice), the app in front (NSWorkspace) and keys counted by Master's keyboard tap (OrbitKeys below).
// - While the Dynamic Orb is on its hooks are in Claude Code's and Codex's settings; Off takes them out again.
// - 1Password and Signal: the keyboard tap is off while one is in front, OrbitKeys checks the flag first anyway, their
//   bundle ids are dropped at the first read, and History's search never runs or answers while one is in front.
// One plain log line per event of Master's own (on, off, an open), never a chat's name, a folder, a search or a snippet.
// A self test copy never touches any of it (no hooks, no files, no watch).
import Cocoa
import CoreServices

/// What a click did, for the orb's toast ("Opening <title> in <app>", with "not an Orca chat" when `fallback`) or a
/// one line hint (`text`).
struct OrbNote {
  enum Kind { case opening, hint }
  let kind: Kind
  let id: String
  let title: String
  let app: String
  let fallback: Bool
  let text: String
}

/// Contract O8: Master's keyboard tap tells the Dynamic Orb THAT a key went down, never which. One flag read and one
/// atomic add on the tap's thread, only while a chat app is in front and never while 1Password or Signal is.
enum OrbitKeys {
  /// A chat app is in front (set on the main thread when the app in front changes; false while the orb is off).
  static var mappedFront = false
  private static let source: DispatchSourceUserDataAdd = {
    let s = DispatchSource.makeUserDataAddSource(queue: OrbitFeed.shared.q)
    s.setEventHandler { OrbitFeed.shared.keys(Int(s.data)) }
    s.resume()
    return s
  }()
  /// Main thread, once: the counter is made ready here so the tap's thread never has to.
  static func prime() { _ = source }
  /// TabWatch.handleLocked calls this for a key down. No key code is read here or passed in.
  @inline(__always) static func down() {
    guard !Protected.front, mappedFront else { return }
    source.add(data: 1)
  }
}

/// Runs a program off the main thread with a time limit. nil when it could not start, ran too long or said too much.
enum OrbitProc {
  static func run(_ path: String, _ args: [String], timeout: TimeInterval, max: Int = 16 << 20) -> (code: Int32, out: Data)? {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: path)
    p.arguments = args
    p.environment = ["HOME": NSHomeDirectory(), "PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "LANG": "en_US.UTF-8"]
    let pipe = Pipe()
    p.standardOutput = pipe; p.standardError = FileHandle.nullDevice; p.standardInput = FileHandle.nullDevice
    let lock = NSLock(), eof = DispatchSemaphore(value: 0)
    var data = Data(), over = false
    pipe.fileHandleForReading.readabilityHandler = { h in
      let d = h.availableData
      if d.isEmpty { h.readabilityHandler = nil; eof.signal(); return }
      lock.lock(); if data.count + d.count <= max { data.append(d) } else { over = true }; lock.unlock()
    }
    do { try p.run() } catch { pipe.fileHandleForReading.readabilityHandler = nil; return nil }
    let deadline = Date().addingTimeInterval(timeout)
    if eof.wait(timeout: .now() + timeout) == .timedOut { p.terminate(); pipe.fileHandleForReading.readabilityHandler = nil; return nil }
    while p.isRunning && Date() < deadline { usleep(5_000) }
    if p.isRunning { p.terminate(); return nil }
    lock.lock(); defer { lock.unlock() }
    return over ? nil : (p.terminationStatus, data)
  }
  static func osascript(_ script: String, timeout: TimeInterval = 4) -> String? {
    guard let r = run("/usr/bin/osascript", ["-e", script], timeout: timeout), r.code == 0 else { return nil }
    return String(decoding: r.out, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
  }
}

/// Everything the feed does outside its own files, in one place, so tests/orbit-live-test.sh can run the real feed in a
/// temp home with none of it happening (no program started, no Apple event sent, no app brought forward).
struct OrbitFx {
  var run: (_ path: String, _ args: [String], _ timeout: TimeInterval) -> (code: Int32, out: Data)? = { OrbitProc.run($0, $1, timeout: $2) }
  var osascript: (_ script: String, _ timeout: TimeInterval) -> String? = { OrbitProc.osascript($0, timeout: $1) }
  /// May Master send Apple events to this app? `ask` true is the one place macOS's own question can come up (a click).
  var automation: (_ bundle: String, _ ask: Bool) -> OSStatus = { AutoApprove.automation($0, ask: $1) }
  var isRunning: (_ bundle: String) -> Bool = { !NSRunningApplication.runningApplications(withBundleIdentifier: $0).isEmpty }
  /// Brings an app forward. Called on main right after the feed's own check (Gate 2: no second hop in between).
  var activate: (_ bundle: String) -> Void = { bundle in
    let go = {
      guard !Protected.front, !Protected.matches(bundle) else { return }
      NSRunningApplication.runningApplications(withBundleIdentifier: bundle).first?.activate(options: [.activateIgnoringOtherApps])
    }
    if Thread.isMainThread { go() } else { DispatchQueue.main.async(execute: go) }
  }
  /// Orca's own command line tool, inside the Orca app.
  var orcaCLI: () -> String? = {
    let app = NSRunningApplication.runningApplications(withBundleIdentifier: OrbitFeedCore.orcaBundle).first?.bundleURL ?? NSWorkspace.shared.urlForApplication(withBundleIdentifier: OrbitFeedCore.orcaBundle)
    guard let p = app?.appendingPathComponent("Contents/Resources/bin/orca").path, FileManager.default.isExecutableFile(atPath: p) else { return nil }
    return p
  }
  /// Follow the app in front and Orca starting and quitting (NSWorkspace). Off in the live test, which says so itself.
  var watchApps = true
  var defaults = UserDefaults.standard
}

final class OrbitFeed {
  /// The self test's orbit area (OrbitSelfTest.swift) gets the real feed in a temp home with every outside effect recorded;
  /// every other test copy gets the feed that does nothing.
  static let shared = OrbitTest.on ? OrbitTest.feed() : OrbitFeed()
  var fx = OrbitFx()
  init(home: URL = FileManager.default.homeDirectoryForCurrentUser, test: Bool = IS_TEST_COPY) {
    paths = OrbitPaths(home: home)
    self.test = test
  }

  // MARK: the contract (names fixed between the 1.88 streams)

  /// The open chats, a main thread snapshot.
  private(set) var chats: [OrbChat] = []
  /// Closed chats, newest first. Each carries its last state (its dot's colour) and, as `updated`, when it closed.
  private(set) var history: [OrbChat] = []
  /// Called on main when chats or history changed, at most once a frame.
  var onChange: (([OrbChat]) -> Void)?
  var onMigrate: (([String: String]) -> Void)?
  /// The same for a second reader (the expanded island's list beside the orb): each adds itself, none replaces another.
  func observe(_ f: @escaping ([OrbChat]) -> Void) { dispatchPrecondition(condition: .onQueue(.main)); watchers.append(f) }
  private var watchers: [([OrbChat]) -> Void] = []
  private func tell(_ c: [OrbChat]) { onChange?(c); watchers.forEach { $0(c) } }

  // MARK: added beside the contract

  /// On main: what a click did (the toast) or a hint to show.
  var onNote: ((OrbNote) -> Void)?
  /// On main: the Dynamic Orb was switched on or off (Settings on the page).
  var onEnabled: ((Bool) -> Void)?
  /// On main: {type:"orbit:state"} is due for the page (main.swift sends it).
  var onState: (() -> Void)?
  /// The switch (UserDefaults orbit.prefs, "enabled", on unless switched off). Main thread.
  private(set) var enabled = true
  /// Main: for each chat and History row, the app it opens in and the tool that runs it (names for the orb's menus).
  private var facts: [String: (app: String, agent: String, launch: Bool)] = [:]

  static let prefsKey = "orbit.prefs"
  fileprivate let q = DispatchQueue(label: "Master orbit feed", qos: .utility)
  private let actQ = DispatchQueue(label: "Master orbit actions", qos: .userInitiated)
  private let orcaQ = DispatchQueue(label: "Master orbit orca", qos: .utility)
  private let searchQ = DispatchQueue(label: "Master orbit search", qos: .utility, attributes: .concurrent)
  private let test: Bool
  private let paths: OrbitPaths
  /// The home its files live in (the self test checks it is the test's own).
  var home: URL { paths.home }
  private var installer: OrbitInstaller { OrbitInstaller(p: paths) }

  // on q
  private var book = OrbBook()
  private var running = false
  private var inboxWatch: DispatchSourceFileSystemObject?
  private var procWatch: [Int32: DispatchSourceProcess] = [:]
  private var orcaStream: FSEventStreamRef?
  private var orcaBusy = false, orcaAgain = false, orcaLast = 0.0, orcaGap = 1.0, orcaWait: DispatchWorkItem?
  private var orcaKey = ""
  private var orcaCLI: String?
  private var expiry: DispatchWorkItem?
  private var flushDue = false
  private var lastChats: [OrbChat] = [], lastHistory: [OrbChat] = [], lastHistoryData = Data()
  private var frontBundle = ""
  private var ttySeen: [String: Double] = [:]
  private var keysWaiting = 0, keysAt = 0.0, keysDue = false
  private var lowPower = false
  /// Q11: the Orca plugin route, read once at start (OrbitOrcaPlugin: off unless the developer set the approved token by hand).
  private var orcaPlugin = false
  private var noteAt: [String: Double] = [:]
  // main
  private var lastFront = ""
  private var started = false
  private var observers: [NSObjectProtocol] = []
  private var searching: OrbSearchToken?
  private var merger: OrbitSearchCore.Merger?
  // any thread
  private let mu = NSLock()
  /// Gate 2 (Astra 5): a click's work (finding its chat, starting the CLI app, waiting for macOS's question) can take
  /// seconds. Each click is a Job; 1Password or Signal coming forward, or the orb switched off, cancels every Job at once
  /// (the generation moves on), and each step that switches a pane, asks macOS or brings an app forward checks first.
  struct Job { let gen: Int; let front: String }
  private var jobGen = 0   // under mu
  private var hosts: Set<String> = []

  /// Terminals and AI apps whose keys may count for a chat (plus every app a chat was seen running in).
  static let chatApps: Set<String> = [OrbitFeedCore.terminalBundle, OrbitFeedCore.itermBundle, OrbitFeedCore.orcaBundle, OrbitFeedCore.claudeAppBundle,
                                      "com.mitchellh.ghostty", "dev.warp.Warp-Stable", "net.kovidgoyal.kitty", "org.alacritty", "com.github.wez.wezterm",
                                      "com.microsoft.VSCode", "com.openai.codex", "dev.zed.Zed"]

  // MARK: start and stop

  /// Reads the switch; while it is on, puts the hooks in place and starts listening. Safe to call more than once.
  func start() {
    dispatchPrecondition(condition: .onQueue(.main))
    guard !started else { return }
    started = true
    guard !test else { enabled = readEnabled(); return }
    enabled = readEnabled()
    if fx.watchApps {
      let nc = NSWorkspace.shared.notificationCenter
      observers.append(nc.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] n in
        self?.frontApp((n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)?.bundleIdentifier)
      })
      observers.append(nc.addObserver(forName: NSWorkspace.didTerminateApplicationNotification, object: nil, queue: .main) { [weak self] n in
        guard (n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)?.bundleIdentifier == OrbitFeedCore.orcaBundle else { return }
        self?.orcaQuit()
      })
      observers.append(nc.addObserver(forName: NSWorkspace.didLaunchApplicationNotification, object: nil, queue: .main) { [weak self] n in
        guard (n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)?.bundleIdentifier == OrbitFeedCore.orcaBundle else { return }
        self?.orcaStarted(after: 2)
      })
      OrbitKeys.prime()
    }
    LowPower.shared.onChange { [weak self] _ in
      guard let self else { return }
      let asleep = LowPower.shared.asleep("orbit")   // Low power mode: Orca is asked less often, a search stops sooner
      self.q.async { self.lowPower = asleep }
    }
    let cli = fx.orcaCLI()
    let on = enabled
    let plugin = OrbitOrcaPlugin.on(fx.defaults.string(forKey: OrbitOrcaPlugin.switchKey))
    q.async { [self] in
      orcaCLI = cli
      orcaPlugin = plugin
      if on { bringUp() } else { takeDown(log: false) }
    }
    if fx.watchApps { frontApp(NSWorkspace.shared.frontmostApplication?.bundleIdentifier) }
  }
  /// Main: Orca quit. Its chats leave the orb quietly and come back from its list when it runs again.
  func orcaQuit() { q.async { [self] in orcaCLI = nil; stopOrcaWatch(); if book.orcaQuit(now: Date()) { changed() } } }
  /// Main: Orca started (its list is asked once it has had a moment to come up).
  func orcaStarted(after seconds: Double) {
    let cli = fx.orcaCLI()
    q.asyncAfter(deadline: .now() + seconds) { [self] in orcaCLI = cli; if running { watchOrca(); orcaDue() } }
  }

  /// Stops listening (Master is quitting). The hooks stay: they belong to the switch, not to this run.
  func stop() {
    dispatchPrecondition(condition: .onQueue(.main))
    guard started else { return }
    started = false
    observers.forEach { NSWorkspace.shared.notificationCenter.removeObserver($0) }
    observers = []
    OrbitKeys.mappedFront = false
    cancelJobs()
    searching?.cancel()
    q.async { [self] in quiet() }
  }

  // MARK: the switch

  private func prefs() -> [String: Any] {
    let d = fx.defaults
    let data = d.data(forKey: OrbitFeed.prefsKey) ?? (d.string(forKey: OrbitFeed.prefsKey).map { Data($0.utf8) })
    return data.flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] } ?? [:]
  }
  func readEnabled() -> Bool { prefs()["enabled"] as? Bool ?? true }
  /// From the page ({type:"orbit:set", enabled}) or the orb's own settings. Only this one field of the orb's prefs is
  /// written; the rest (colours, size, where it sits) stays as the view left it.
  func setEnabled(_ on: Bool) {
    dispatchPrecondition(condition: .onQueue(.main))
    guard on != enabled else { onState?(); return }
    enabled = on
    if !test {
      var p = prefs()
      p["enabled"] = on
      if let d = try? JSONSerialization.data(withJSONObject: p, options: [.sortedKeys]) { fx.defaults.set(d, forKey: OrbitFeed.prefsKey) }
      q.async { [self] in if on { bringUp() } else { takeDown(log: true) } }
      if fx.watchApps { frontApp(NSWorkspace.shared.frontmostApplication?.bundleIdentifier) } else { frontApp(lastFront) }
    }
    if !on { cancelJobs(); searching?.cancel(); chats = []; tell(chats) }
    onEnabled?(on)
    onState?()
  }
  /// {type:"orbit:state", enabled, chats}: the count only, never a name.
  func stateJSON() -> String { "{\"type\":\"orbit:state\",\"enabled\":\(enabled ? "true" : "false"),\"chats\":\(enabled ? chats.count : 0)}" }

  // MARK: on q: up and down

  private func bringUp() {
    guard !running else { return }
    running = true
    let i = installer
    do { try i.ensureScript() } catch { masterLog("Master orbit: the script could not be written, nothing was changed"); running = false; return }
    if orcaPlugin { try? OrbitOrcaPlugin.write(paths) } else { OrbitOrcaPlugin.remove(paths) }   // Q11: off unless approved
    // which Claude Code is installed decides one event (Interrupt); asking it runs off this queue
    let found = i.claudeFound
    actQ.async { [weak self] in
      let v = found ? self?.claudeVersion() : nil
      self?.q.async {
        guard let self, self.running else { return }
        var said: [String] = []
        if i.claudeFound { said.append("claude \(OrbitFeed.word(i.installClaude(interrupt: OrbitFeedCore.wantsInterrupt(claudeVersion: v))))") }
        if i.codexFound { said.append("codex \(OrbitFeed.word(i.installCodex()))") }
        masterLog("Master orbit: on (\(said.isEmpty ? "no AI tool found" : said.joined(separator: ", ")))")
      }
    }
    book = OrbBook()
    if let d = try? Data(contentsOf: paths.history) { book.loadHistory(d); lastHistoryData = d }
    restore()
    watchInbox()
    scanInbox()
    watchOrca()
    orcaDue()
    changed()
  }
  private static func word(_ o: OrbitInstaller.Outcome) -> String { switch o { case .done: return "hooks in place"; case .nothing: return "nothing to do"; case .refused: return "left alone" } }

  private func quiet() {
    running = false
    inboxWatch?.cancel(); inboxWatch = nil
    procWatch.values.forEach { $0.cancel() }; procWatch = [:]
    stopOrcaWatch()
    orcaWait?.cancel(); orcaWait = nil
    expiry?.cancel(); expiry = nil
  }
  private func takeDown(log: Bool) {
    cancelJobs()
    quiet()
    let i = installer
    let a = i.uninstallClaude(), b = i.uninstallCodex()
    i.removeScript(after: [a, b])   // Gate 2 r2: a refused Off keeps the script a chained notify runs through
    if log || a == .done || b == .done { masterLog("Master orbit: off (claude \(OrbitFeed.word(a)), codex \(OrbitFeed.word(b)))") }
    book = OrbBook()
    lastChats = []
    mu.lock(); hosts = []; mu.unlock()
    DispatchQueue.main.async { [self] in if !enabled { chats = []; tell(chats); onState?() } }
  }

  /// Master started: each chat's last event is in its own small file. A chat whose process is gone closes at once.
  private func restore() {
    let fm = FileManager.default
    var drops: [(OrbitFeedCore.Drop, URL)] = []
    for name in (try? fm.contentsOfDirectory(atPath: paths.sessions.path)) ?? [] where !name.hasPrefix(".") {
      let url = paths.sessions.appendingPathComponent(name)
      guard let text = try? String(contentsOf: url, encoding: .utf8), let line = text.split(separator: "\n", omittingEmptySubsequences: false).dropFirst(3).first,
            let d = OrbitFeedCore.parseDrop(String(line)) else { try? fm.removeItem(at: url); continue }
      if d.pid <= 1 && Date().timeIntervalSince(d.at) > 86400 { try? fm.removeItem(at: url); continue }   // nothing says it still runs
      drops.append((d, url))
    }
    let now = Date()
    for (d, _) in drops.sorted(by: { $0.0.at < $1.0.at }) { book.apply(d, now: now) }
    watchProcesses()
  }

  // MARK: on q: the script's files

  private func watchInbox() {
    guard inboxWatch == nil else { return }
    let fd = Darwin.open(paths.inbox.path, O_EVTONLY)
    guard fd >= 0 else { return }
    let w = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: [.write, .delete, .rename], queue: q)
    w.setEventHandler { [weak self] in
      guard let self else { return }
      if w.data.contains(.delete) || w.data.contains(.rename) { w.cancel(); self.inboxWatch = nil; return }
      self.scanInbox()
    }
    w.setCancelHandler { Darwin.close(fd) }
    w.resume()
    inboxWatch = w
  }

  private func scanInbox() {
    guard running else { return }
    let fm = FileManager.default
    let all = ((try? fm.contentsOfDirectory(atPath: paths.inbox.path)) ?? []).filter { !$0.hasPrefix(".") }
    // Q11: a poke from Master's Orca plugin (prepared, off until the developer approves it) carries nothing; while the route is off it
    // is thrown away unread, while on it only means "ask Orca's list now"
    let pokes = all.filter { $0.hasSuffix(".poke") }
    if !pokes.isEmpty {
      pokes.forEach { try? fm.removeItem(at: paths.inbox.appendingPathComponent($0)) }
      if orcaPlugin { orcaDue() }
    }
    let names = all.filter { $0.hasSuffix(".drop") }
    guard !names.isEmpty else { return }
    // in the order they were written: the second in the name, then the file's own time
    let files = names.map { n -> (String, Double, Double) in
      let t = ((try? fm.attributesOfItem(atPath: paths.inbox.appendingPathComponent(n).path))?[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0
      return (n, Double(n.split(separator: ".").first ?? "") ?? 0, t)
    }.sorted { $0.1 != $1.1 ? $0.1 < $1.1 : $0.2 < $1.2 }
    let now = Date()
    var any = false, askOrca = false
    for (name, _, _) in files {
      let url = paths.inbox.appendingPathComponent(name)
      defer { try? fm.removeItem(at: url) }
      guard let size = (try? fm.attributesOfItem(atPath: url.path))?[.size] as? Int, size < 16384,
            let text = try? String(contentsOf: url, encoding: .utf8), let d = OrbitFeedCore.parseDrop(text) else { continue }
      if book.apply(d, now: now) { any = true }
      if !d.orca.isEmpty || !d.pane.isEmpty || d.host == OrbitFeedCore.orcaBundle { askOrca = true }
      // a prompt just sent from the app in front: that is the chat the person is in
      if d.event == "UserPromptSubmit", !d.sub, d.orca.isEmpty, d.pane.isEmpty, let r = book.recs.first(where: { $0.sessionId == d.id && $0.hooked }),
         !frontBundle.isEmpty, r.host == frontBundle, book.setActive(r.id, now: now) { any = true }
    }
    noteHosts()
    watchProcesses()
    if askOrca { orcaDue() }
    if any { changed() }
  }

  // MARK: on q: a chat's process ending (no timer: the kernel says so)

  private func watchProcesses() {
    let want = book.pids
    for (pid, w) in procWatch where !want.contains(pid) { w.cancel(); procWatch[pid] = nil }
    for pid in want where procWatch[pid] == nil {
      if kill(pid, 0) != 0 && errno == ESRCH { processEnded(pid); continue }
      let w = DispatchSource.makeProcessSource(identifier: pid, eventMask: .exit, queue: q)
      w.setEventHandler { [weak self] in self?.processEnded(pid) }
      w.resume()
      procWatch[pid] = w
      if kill(pid, 0) != 0 && errno == ESRCH { processEnded(pid) }   // it ended while the watch was being set
    }
  }
  private func processEnded(_ pid: Int32) {
    procWatch[pid]?.cancel(); procWatch[pid] = nil
    for r in book.recs where r.pid == pid && !r.sessionId.isEmpty {
      try? FileManager.default.removeItem(at: paths.sessions.appendingPathComponent("\(r.agent == "codex" ? "codex" : "claude").\(r.sessionId)"))
    }
    if book.processEnded(pid, now: Date()) { changed() }
  }

  // MARK: on q: Orca

  private var orcaDir: URL { paths.home.appendingPathComponent("Library/Application Support/orca") }
  /// Orca's own state files: a change in one of these is the only reason Master asks Orca anything.
  static func orcaStateFile(_ path: String) -> Bool {
    let name = (path as NSString).lastPathComponent
    return name.hasPrefix("agent-session-domain.db") || (name.hasPrefix("last-status.db") && path.contains("/agent-hooks/"))
  }
  private func watchOrca() {
    guard orcaStream == nil, orcaCLI != nil, FileManager.default.fileExists(atPath: orcaDir.path) else { return }
    var ctx = FSEventStreamContext(version: 0, info: Unmanaged.passUnretained(self).toOpaque(), retain: nil, release: nil, copyDescription: nil)
    let cb: FSEventStreamCallback = { _, info, _, paths, _, _ in
      guard let info else { return }
      let me = Unmanaged<OrbitFeed>.fromOpaque(info).takeUnretainedValue()
      let list = (unsafeBitCast(paths, to: NSArray.self) as? [String]) ?? []
      if list.contains(where: OrbitFeed.orcaStateFile) { me.orcaDue() }
    }
    // latency 0.75 s: FSEvents itself holds a burst of writes back and hands them over together
    guard let s = FSEventStreamCreate(nil, cb, &ctx, [orcaDir.path] as CFArray, FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 0.75,
                                      UInt32(kFSEventStreamCreateFlagFileEvents | kFSEventStreamCreateFlagUseCFTypes)) else { return }
    FSEventStreamSetDispatchQueue(s, q)
    FSEventStreamStart(s)
    orcaStream = s
  }
  private func stopOrcaWatch() {
    guard let s = orcaStream else { return }
    FSEventStreamStop(s); FSEventStreamInvalidate(s); FSEventStreamRelease(s)
    orcaStream = nil
  }
  /// Orca's files changed (or a chat inside Orca reported): ask Orca for its list, never more than once a second, and
  /// less often while the answer stays the same (1, 2, 4, 8 seconds; in Low power mode 5 to 30).
  private func orcaDue() {
    guard running, orcaCLI != nil else { return }
    if orcaBusy { orcaAgain = true; return }
    let now = ProcessInfo.processInfo.systemUptime
    let gap = lowPower ? max(orcaGap, 5) : orcaGap
    let wait = orcaLast + gap - now
    if wait > 0 {
      if orcaWait == nil {
        let w = DispatchWorkItem { [weak self] in self?.orcaWait = nil; self?.orcaDue() }
        orcaWait = w
        q.asyncAfter(deadline: .now() + wait, execute: w)
      }
      return
    }
    guard let cli = orcaCLI else { return }
    orcaBusy = true; orcaAgain = false; orcaLast = now
    orcaQ.async { [weak self] in
      let r = self?.fx.run(cli, ["agent", "list", "--json"], 3)
      let parsed = r.flatMap { $0.code == 0 ? OrbitFeedCore.parseOrcaList($0.out) : nil }
      self?.q.async { self?.orcaAnswered(parsed) }
    }
  }
  private func orcaAnswered(_ parsed: (agents: [OrbitFeedCore.OrcaAgent], whole: Bool)?) {
    orcaBusy = false
    guard running else { return }
    if let parsed {
      let key = parsed.agents.map { "\($0.orcaSessionId)|\($0.state)|\($0.title)" }.sorted().joined(separator: "\n")
      if key == orcaKey { orcaGap = min(orcaGap * 2, lowPower ? 30 : 8) } else { orcaGap = 1; orcaKey = key }
      if book.applyOrca(parsed.agents, whole: parsed.whole, now: Date()) { changed() }
      noteHosts()
    } else {
      orcaGap = min(orcaGap * 2, 30)
      once("orca") { masterLog("Master orbit: Orca did not answer, its chats keep their last state") }
    }
    if orcaAgain { orcaAgain = false; orcaDue() }
  }
  /// A log line at most once a minute per kind (on q).
  private func once(_ kind: String, _ f: () -> Void) {
    let now = ProcessInfo.processInfo.systemUptime
    if now - (noteAt[kind] ?? -1e9) > 60 { noteAt[kind] = now; f() }
  }

  // MARK: on q: handing changes to the main thread, History's file, the next fold

  private func changed() {
    guard !flushDue else { return }
    flushDue = true
    q.asyncAfter(deadline: .now() + .milliseconds(12)) { [weak self] in self?.flush() }   // one hand over a frame
  }
  private func flush() {
    flushDue = false
    guard running else { return }
    let now = Date()
    let e = book.expire(now: now)
    expiry?.cancel(); expiry = nil
    if let next = e.next {
      let w = DispatchWorkItem { [weak self] in self?.changed() }
      expiry = w
      q.asyncAfter(deadline: .now() + max(0.05, next.timeIntervalSince(now) + 0.02), execute: w)
    }
    let c = book.chats(now: now), h = book.history(), migrations = book.takeMigrations()
    let data = book.historyData()
    if data != lastHistoryData {
      lastHistoryData = data
      try? data.write(to: paths.history, options: .atomic)
      try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: paths.history.path)
    }
    guard c != lastChats || h != lastHistory || !migrations.isEmpty else { return }
    lastChats = c; lastHistory = h
    var f: [String: (app: String, agent: String, launch: Bool)] = [:]
    let can = { (agent: String, sid: String) in (agent == "claude" || agent == "codex") && OrbLaunch.validId(sid) }
    for r in book.hist { f[r.id] = (OrbitFeedCore.appName(host: r.host, orca: !r.orcaId.isEmpty || !r.paneKey.isEmpty), OrbitFeedCore.agentName(r.agent == "orca" ? "" : r.agent), can(r.agent, r.sessionId) && !r.alive) }
    for r in book.recs { f[r.id] = (OrbitFeedCore.appName(host: r.host, orca: r.inOrca, term: r.term), OrbitFeedCore.agentName(r.agent == "orca" ? "" : r.agent), can(r.agent, r.sessionId) && !OrbitFeed.alive(r.pid)) }
    DispatchQueue.main.async { [self] in
      guard enabled else { return }
      let count = chats.count
      chats = c; history = h; facts = f
      if !migrations.isEmpty { onMigrate?(migrations) }
      tell(c)
      if c.count != count { onState?() }
    }
  }
  private func noteHosts() {
    let h = Set(book.recs.compactMap { $0.host.isEmpty || OrbitFeedCore.protected($0.host) ? nil : $0.host })
    mu.lock(); let same = h == hosts; hosts = h; mu.unlock()
    if !same { DispatchQueue.main.async { [self] in frontApp(lastFront) } }
  }

  // MARK: the app in front, the chat in front, typing (contract O8)

  /// Main: the app in front changed. 1Password and Signal are dropped here, before anything is kept.
  func frontApp(_ bundle: String?) {
    let b = Protected.matches(bundle) ? "" : (bundle ?? "")
    lastFront = b
    mu.lock(); let known = hosts; mu.unlock()
    OrbitKeys.mappedFront = enabled && !test && !b.isEmpty && (OrbitFeed.chatApps.contains(b) || known.contains(b))
    guard enabled, !test else { return }
    q.async { [self] in
      frontBundle = b
      resolveActive(ask: true)
    }
  }
  /// Main: the app in front now, as the feed sees it (1Password and Signal read as "").
  private func frontNow() -> String {
    let b = fx.watchApps ? NSWorkspace.shared.frontmostApplication?.bundleIdentifier : lastFront
    return Protected.matches(b) ? "" : (b ?? "")
  }
  /// Main: a click starts a Job.
  private func newJob() -> Job { mu.lock(); defer { mu.unlock() }; return Job(gen: jobGen, front: frontNow()) }
  /// Any thread: every Job so far is cancelled.
  func cancelJobs() { mu.lock(); jobGen += 1; mu.unlock() }
  /// Any thread: the Job still stands (not cancelled, and neither 1Password nor Signal is in front).
  private func live(_ j: Job) -> Bool { mu.lock(); let g = jobGen; mu.unlock(); return g == j.gen && !Protected.front }
  /// Main: the Job may bring `bundle` forward: it stands, the orb is on, and the app in front is still the one the click
  /// was made over (or already that app).
  private func mayActivate(_ j: Job, _ bundle: String) -> Bool {
    guard live(j), enabled, !test, !OrbitFeedCore.protected(bundle) else { return false }
    let now = frontNow()
    return now == j.front || now == bundle
  }

  /// Main, from Protected.onChange: 1Password or Signal came to the front (or left). Search stops at once, and every
  /// click still at work is cancelled (Gate 2).
  func protectedChanged() {
    if Protected.front { cancelJobs(); OrbitKeys.mappedFront = false; searching?.cancel(); searching = nil; merger = nil }
    else { frontApp(fx.watchApps ? NSWorkspace.shared.frontmostApplication?.bundleIdentifier : lastFront) }
  }

  private func mine(_ r: OrbBook.Rec, _ bundle: String) -> Bool {
    if bundle == OrbitFeedCore.orcaBundle { return r.inOrca }
    if r.inOrca { return false }
    if !r.host.isEmpty { return r.host == bundle }
    return bundle == OrbitFeedCore.terminalBundle && !r.tty.isEmpty
  }
  private static func atime(_ tty: String) -> Double? {
    var st = stat()
    guard !tty.isEmpty, stat("/dev/\(tty)", &st) == 0 else { return nil }
    return Double(st.st_atimespec.tv_sec) + Double(st.st_atimespec.tv_nsec) / 1e9
  }
  /// On q: which chat is in the window in front. One chat of that app: that one. Terminal, when macOS already lets
  /// Master ask it (never a question from here): the selected tab's tty. Else the chat last typed in, else the newest.
  private func resolveActive(ask: Bool) {
    guard running, !frontBundle.isEmpty else { return }
    let now = Date()
    let mineNow = book.recs.filter { book.visible($0, now: now) && mine($0, frontBundle) }
    guard !mineNow.isEmpty else { return }
    for r in mineNow where !r.tty.isEmpty { if let a = OrbitFeed.atime(r.tty) { ttySeen[r.tty] = a } }
    if mineNow.count == 1 { if book.setActive(mineNow[0].id, now: now) { changed() }; return }
    if ask, frontBundle == OrbitFeedCore.terminalBundle {
      actQ.async { [weak self] in
        guard let self, self.fx.automation(OrbitFeedCore.terminalBundle, false) == noErr, let tty = self.fx.osascript(OrbitFeedCore.terminalFrontTtyScript, 2), tty.hasPrefix("/dev/") else { return }
        self.q.async { [weak self] in
          guard let self, self.frontBundle == OrbitFeedCore.terminalBundle, let r = self.book.recs.first(where: { "/dev/\($0.tty)" == tty }) else { return }
          if self.book.setActive(r.id, now: Date()) { self.changed() }
        }
      }
    }
    let best = mineNow.max { a, b in
      let x = max(OrbitFeed.atime(a.tty) ?? 0, (a.touched ?? a.updated).timeIntervalSince1970), y = max(OrbitFeed.atime(b.tty) ?? 0, (b.touched ?? b.updated).timeIntervalSince1970)
      return x < y
    }
    if let best, book.setActive(best.id, now: now) { changed() }
  }

  /// On q, from the keyboard tap's counter: `n` keys went down while a chat app was in front. At most 10 times a second.
  func keys(_ n: Int) {
    guard running, n > 0 else { return }
    keysWaiting += n
    let now = ProcessInfo.processInfo.systemUptime
    if now - keysAt >= 0.1 { typed() }
    else if !keysDue {
      keysDue = true
      q.asyncAfter(deadline: .now() + max(0.01, 0.1 - (now - keysAt))) { [weak self] in self?.keysDue = false; self?.typed() }
    }
  }
  /// Which chat the keys went to: the terminal whose last input time just moved (a terminal's device file says when
  /// it last got input; nothing of what was typed is in it), else the chat in front of the app in front.
  private func typed() {
    let n = keysWaiting
    keysWaiting = 0
    keysAt = ProcessInfo.processInfo.systemUptime
    guard running, n > 0, !frontBundle.isEmpty else { return }
    let now = Date()
    let mineNow = book.recs.filter { book.visible($0, now: now) && mine($0, frontBundle) }
    guard !mineNow.isEmpty else { return }
    var target: OrbBook.Rec?
    var newest = 0.0
    for r in mineNow where !r.tty.isEmpty {
      guard let a = OrbitFeed.atime(r.tty) else { continue }
      let was = ttySeen[r.tty]
      ttySeen[r.tty] = a
      if let was, a > was, now.timeIntervalSince1970 - a < 2, a > newest { newest = a; target = r }
    }
    if target == nil {
      // chats with no terminal of their own (Orca's chats, the Claude app): the one in front, else the only one, else the newest
      let soft = mineNow.filter { $0.tty.isEmpty }
      target = soft.first { $0.id == book.activeId } ?? (soft.count == 1 ? soft[0] : soft.max { ($0.touched ?? $0.updated) < ($1.touched ?? $1.updated) })
    }
    if let t = target, book.typed(t.id, keys: n, now: now) { changed() }
  }

  // MARK: actions (contract: never on the main thread, never a process stopped)

  private func say(_ kind: OrbNote.Kind, _ id: String, title: String = "", app: String = "", fallback: Bool = false, text: String = "") {
    DispatchQueue.main.async { [self] in onNote?(OrbNote(kind: kind, id: id, title: title, app: app, fallback: fallback, text: text)) }
  }
  /// Any thread: brings an app forward on main, only when the Job may (mayActivate, checked in the same main block). Gate 2
  /// round 2 finding 9: the CLI app and iTerm too, natively: no separate activate script whose activation could land
  /// after 1Password or Signal came forward or the orb went off.
  private func activate(_ bundle: String, _ job: Job) {
    guard !OrbitFeedCore.protected(bundle) else { return }
    let go = { [self] in
      guard mayActivate(job, bundle) else { masterLog("Master orbit: open, the click no longer stands, nothing brought forward"); return }
      fx.activate(bundle)
    }
    if Thread.isMainThread { go() } else { DispatchQueue.main.async(execute: go) }
  }
  private func isRunning(_ bundle: String) -> Bool { fx.isRunning(bundle) }
  private static func alive(_ pid: Int32) -> Bool { pid > 1 && (kill(pid, 0) == 0 || errno == EPERM) }

  /// The app a chat opens in, as the orb says it ("Open in Orca", "Opening ... in Terminal"). Main thread.
  func appName(for id: String) -> String { facts[id]?.app ?? OrbitFeedCore.cliName }
  /// Launch in CLI is what a click (History) or the menu item does for this chat: Claude Code or Codex with a session id,
  /// and no longer running where it ran. Main thread.
  func launchesInCLI(_ id: String) -> Bool { facts[id]?.launch ?? false }
  /// The tool that runs a chat, as the orb says it under its name ("Claude Code", "Codex", "Orca"). Main thread.
  func agentName(for id: String) -> String { facts[id]?.agent ?? "Claude Code" }

  /// Jump to a chat: its Orca terminal, its Terminal or iTerm tab, else its app. When it cannot be reached where it
  /// ran, a new Terminal window with its resume command (contract O10).
  func open(_ id: String, job given: Job? = nil) {
    guard enabled, !test, !Protected.front else { return }
    let job = given ?? newJob()
    guard live(job) else { return }
    q.async { [self] in
      guard live(job), let r = book.rec(id) else { return }
      let title = book.chat(r).title
      let plan = OrbitFeedCore.openPlan(orcaId: r.orcaId, orcaKind: r.orcaKind, paneKey: r.paneKey, host: r.host, term: r.term, tty: r.tty)
      let cli = orcaCLI
      actQ.async { [self] in
        var reached = false, app = OrbitFeedCore.appName(host: r.host, orca: r.inOrca, term: r.term), how = "nowhere"
        // Gate 2 (Astra 5): each step that switches a pane, asks macOS or brings an app forward checks the Job first
        guard live(job) else { return }
        switch plan {
        case .orcaTerminal(let orcaId):
          how = "orca terminal"
          // A reported terminal place stays live even when no handle is found for it. Only an answer with no place
          // confirms the session is gone; no answer while Orca still lists it does not.
          var hasLivePlace = false, gone = false
          var reported: [OrbitFeedCore.OrcaTerminal]?
          if let cli, let shown = fx.run(cli, ["agent", "show", "orca_session_id:\(orcaId)", "--json"], 3), shown.code == 0 {
            reported = OrbitFeedCore.orcaTerminalPlaces(shown.out, session: orcaId)
            gone = reported?.isEmpty == true
          }
          if let cli, let places = reported, !places.isEmpty {
            hasLivePlace = true
            guard live(job) else { return }
            var handles = places.map(\.handle).filter { !$0.isEmpty }
            if handles.isEmpty, let listed = fx.run(cli, ["terminal", "list", "--limit", "500", "--json"], 3), listed.code == 0 {
              handles = OrbitFeedCore.orcaTerminalHandles(listed.out, places: places)
            }
            guard live(job) else { return }
            let previous = OrbitFeedCore.terminalHandle(r.handle)
            let handle = handles.contains(previous) ? previous : handles.first
            if let handle, let sw = fx.run(cli, ["terminal", "switch", "--terminal", handle, "--json"], 3),
               sw.code == 0, OrbitFeedCore.orcaTerminalSwitched(sw.out, handle: handle) { reached = true }
          }
          if reached { activate(OrbitFeedCore.orcaBundle, job) }
          else {
            guard live(job) else { return }
            launch(id: id, title: title, agent: r.agent, sessionId: r.sessionId, cwd: r.cwd, orca: true,
                   why: how, alive: hasLivePlace || (!gone && r.orcaListed) || OrbitFeed.alive(r.pid), explicit: true, job: job)
            return
          }
        case .orcaChat:
          if isRunning(OrbitFeedCore.orcaBundle) {
            activate(OrbitFeedCore.orcaBundle, job)
            if live(job) { say(.hint, id, text: OrbitFeedCore.Words.orcaSelect) }
          } else {
            launch(id: id, title: title, agent: r.agent, sessionId: r.sessionId, cwd: r.cwd, orca: true,
                   why: "orca chat", alive: OrbitFeed.alive(r.pid), explicit: true, job: job)
          }
          return
        case .terminalTab(let tty):
          how = "terminal tab"; app = OrbitFeedCore.cliName
          if isRunning(OrbitFeedCore.terminalBundle), let s = OrbitFeedCore.terminalFocusScript(tty: tty) {
            // the first click ever: macOS asks here whether Master may control Terminal, and waits for the answer
            guard live(job) else { return }
            let may = fx.automation(OrbitFeedCore.terminalBundle, true)
            guard live(job) else { return }
            if may == OSStatus(errAEEventNotPermitted) { say(.hint, id, text: OrbitFeedCore.Words.terminalBlocked); masterLog("Master orbit: open, Terminal may not be controlled"); return }
            if may == noErr, fx.osascript(s, 4) == "ok" { reached = true; activate(OrbitFeedCore.terminalBundle, job) }
            else if OrbitFeed.alive(r.pid) { activate(OrbitFeedCore.terminalBundle, job); reached = true }   // it runs there, in a tab Master cannot pick (tmux)
          }
        case .itermTab(let tty):
          how = "iterm tab"; app = OrbitFeedCore.cliName
          if isRunning(OrbitFeedCore.itermBundle), let s = OrbitFeedCore.itermFocusScript(tty: tty) {
            guard live(job) else { return }
            let may = fx.automation(OrbitFeedCore.itermBundle, true)
            guard live(job) else { return }
            if may == noErr, fx.osascript(s, 4) == "ok" { reached = true; activate(OrbitFeedCore.itermBundle, job) }
            else if OrbitFeed.alive(r.pid) { activate(OrbitFeedCore.itermBundle, job); reached = true }
          }
        case .app(let bundle):
          how = "app"
          if isRunning(bundle) && (r.pid <= 1 || OrbitFeed.alive(r.pid)) { activate(bundle, job); reached = true }
        case .nowhere: break
        }
        guard live(job) else { return }
        if reached {
          say(.opening, id, title: title, app: app)
          masterLog("Master orbit: open (\(how))")
          q.async { [self] in if book.setActive(id, now: Date()) { changed() } }
        } else {
          launch(id: id, title: title, agent: r.agent, sessionId: OrbitFeed.alive(r.pid) ? "" : r.sessionId, cwd: r.cwd, orca: r.inOrca, why: how, job: job)
        }
      }
    }
  }

  /// On main: Launch in CLI could not start a chat; the island shows the card (OrbitLaunchCard.swift).
  var onLaunchFailed: ((OrbLaunch.Card) -> Void)?
  /// Launch in CLI (a chat's menu, the card's Try again): a new window of the CLI app in the chat's folder running its
  /// resume command. Only on a click. Anything in the way ends in the Unable to launch card.
  func launchCLI(_ id: String) {
    guard enabled, !test, !Protected.front else { return }
    let job = newJob()
    q.async { [self] in
      guard live(job) else { return }
      if let r = book.rec(id) {
        let title = book.chat(r).title, alive = OrbitFeed.alive(r.pid)
        actQ.async { [self] in launch(id: id, title: title, agent: r.agent, sessionId: r.sessionId, cwd: r.cwd, orca: r.inOrca, why: "menu", alive: alive, explicit: true, job: job) }
      } else if let h = book.row(id) {
        actQ.async { [self] in launch(id: id, title: h.title, agent: h.agent, sessionId: h.sessionId, cwd: h.cwd, orca: !h.orcaId.isEmpty, why: "menu", alive: false, explicit: true, job: job) }
      } else {
        actQ.async { [self] in if live(job) { failed(.notFound, id: id, title: "", agent: "", sessionId: "", cwd: "") } }
      }
    }
  }

  /// Close task: the chat folds into History. Nothing is told to the chat and no process is touched.
  func closeTask(_ id: String) {
    guard !test else { return }
    q.async { [self] in if book.close(id, now: Date()) { changed() } }
  }

  /// Reopen a closed chat: one that still runs comes back and opens; an ended Claude Code or Codex chat starts again
  /// in a new Terminal window in its folder; a chat only Orca knows brings Orca forward, and the orb says so.
  func reopen(_ id: String) {
    guard enabled, !test, !Protected.front else { return }
    let found = merger?.resume(for: id)
    let job = newJob()
    q.async { [self] in
      guard live(job) else { return }
      let title = book.row(id)?.title ?? book.rec(id).map { book.chat($0).title } ?? ""
      switch book.reopen(id, now: Date()) {
      case .focus:
        changed()
        DispatchQueue.main.async { [self] in open(id, job: job) }
      case .resume(let agent, let sid, let cwd):
        actQ.async { [self] in launch(id: id, title: title, agent: agent, sessionId: sid, cwd: cwd, orca: false, why: "reopen", explicit: true, job: job) }
      case .orca:
        activate(OrbitFeedCore.orcaBundle, job)
        say(.hint, id, text: OrbitFeedCore.Words.orcaReopen)
      case .none:
        // a search hit the orb never had as a chat: what the search found says how to open it
        guard let f = found else { say(.hint, id, text: OrbitFeedCore.Words.cannotReopen); return }
        if let r = book.recs.first(where: { !$0.sessionId.isEmpty && $0.sessionId == f.sessionId && $0.agent == f.agent }) { let rid = r.id; DispatchQueue.main.async { [self] in open(rid, job: job) }; return }
        if f.agent == "claude" || f.agent == "codex" { actQ.async { [self] in launch(id: id, title: title, agent: f.agent, sessionId: f.sessionId, cwd: f.cwd, orca: !f.orcaId.isEmpty, why: "search", explicit: true, job: job) } }
        else if !f.orcaId.isEmpty { activate(OrbitFeedCore.orcaBundle, job); say(.hint, id, text: OrbitFeedCore.Words.orcaReopen) }
        else { say(.hint, id, text: OrbitFeedCore.Words.cannotReopen) }
      }
    }
  }

  /// On actQ. Launch in CLI (contract O10, the developer's 1.88 orbfix addition): one AppleScript `do script` to the CLI app, a new
  /// window in the chat's own folder running `claude --resume <id>` or `codex resume <id>` (OrbLaunch.command: a checked
  /// id and a single quoted folder, nothing else). `explicit`: the person asked for it (the menu, History, the card's Try
  /// again), so anything in the way ends in the Unable to launch card. Not explicit (a click on a chat Master could not reach
  /// where it runs): a chat that still runs, or one only Orca knows, gets the old hint and is never started twice.
  private func launch(id: String, title: String, agent: String, sessionId: String, cwd: String, orca: Bool, why: String, alive: Bool = false, explicit: Bool = false, job: Job) {
    guard live(job) else { return }
    if !explicit && (sessionId.isEmpty || !(agent == "claude" || agent == "codex")) {
      if orca { activate(OrbitFeedCore.orcaBundle, job); say(.hint, id, text: OrbitFeedCore.Words.orcaReopen) } else { say(.hint, id, text: OrbitFeedCore.Words.cannotReopen) }
      masterLog("Master orbit: open (\(why)), not reachable")
      return
    }
    // a cancelled click shows no card either (Gate 2): nothing of Master's comes up over 1Password or Signal
    let fail = { [self] (f: OrbLaunch.Failure) in if live(job) { failed(f, id: id, title: title, agent: agent, sessionId: sessionId, cwd: cwd) } }
    if alive { fail(.stillRunning); return }
    guard (agent == "claude" || agent == "codex"), OrbLaunch.validId(sessionId) else { fail(.noSession); return }
    if !onPath(agent) { fail(.cliMissing(OrbitFeedCore.agentName(agent))); return }
    var isDir: ObjCBool = false
    guard OrbLaunch.validFolder(cwd), FileManager.default.fileExists(atPath: cwd, isDirectory: &isDir), isDir.boolValue else { fail(.folderMissing); return }
    guard OrbLaunch.transcript(agent: agent, sessionId: sessionId, cwd: cwd, paths: paths) != nil else { fail(.sessionMissing); return }
    guard let cmd = OrbLaunch.command(agent: agent, sessionId: sessionId, cwd: cwd) else { fail(.noSession); return }
    // the CLI app is started if it is not running (macOS can only ask about an app that runs), then one `do script`
    guard live(job) else { return }
    if !isRunning(OrbitFeedCore.terminalBundle) {
      _ = fx.run("/usr/bin/open", ["-g", "-b", OrbitFeedCore.terminalBundle], 5)
      var n = 0
      while !isRunning(OrbitFeedCore.terminalBundle) && n < 40 && live(job) { usleep(100_000); n += 1 }
    }
    guard live(job) else { return }
    let may = fx.automation(OrbitFeedCore.terminalBundle, true)   // the one question macOS ever asks for this
    guard live(job) else { return }
    if may == OSStatus(errAEEventNotPermitted) { fail(.permissionOff); return }
    if may == noErr, fx.osascript(OrbitFeedCore.launchScript(command: cmd), 8) != nil {
      activate(OrbitFeedCore.terminalBundle, job)   // the new window comes forward only if the click still stands
      guard live(job) else { return }
      say(.opening, id, title: title, app: OrbitFeedCore.cliName, fallback: true)
      masterLog("Master orbit: launch in CLI (\(why)), a new window")
    } else { fail(.didNotStart) }
  }
  /// On actQ: the card's facts, from the chat's own local files only (its session file is found, timed and its messages
  /// counted, never read for words), then the card on main.
  private func failed(_ f: OrbLaunch.Failure, id: String, title: String, agent: String, sessionId: String, cwd: String) {
    let t = (agent == "claude" || agent == "codex") ? OrbLaunch.transcript(agent: agent, sessionId: sessionId, cwd: cwd, paths: paths) : nil
    let times = t.map(OrbLaunch.times)
    let card = OrbLaunch.Card(id: id, title: title, agent: agent, folder: cwd, sessionId: OrbLaunch.validId(sessionId) ? sessionId : "", transcript: t?.path,
                              lastRan: times?.last, firstOpened: times?.first, messages: t.flatMap { OrbLaunch.messageCount($0, agent: agent) }, failure: f)
    masterLog("Master orbit: launch in CLI (\(f.log))")
    DispatchQueue.main.async { [self] in onLaunchFailed?(card) }
  }

  /// Is a tool on the person's own PATH? Asked of their login shell (Master's own PATH is the bare system one).
  private func onPath(_ tool: String) -> Bool {
    let shell = ProcessInfo.processInfo.environment["SHELL"].flatMap { FileManager.default.isExecutableFile(atPath: $0) ? $0 : nil } ?? "/bin/zsh"
    guard let r = fx.run(shell, ["-lc", "command -v \(tool) >/dev/null 2>&1"], 3) else { return false }
    return r.code == 0
  }
  /// Codex in one of the places it installs itself (a quick look, for search results; a click asks the shell).
  private func codexLikely() -> Bool {
    let home = paths.home.path
    return ["\(home)/.local/bin/codex", "/opt/homebrew/bin/codex", "/usr/local/bin/codex", "\(home)/.npm-global/bin/codex"].contains { FileManager.default.isExecutableFile(atPath: $0) }
  }
  /// "2.1.341 (Claude Code)", from the places Claude Code installs itself. nil when it is not found or does not answer.
  private func claudeVersion() -> String? {
    let home = paths.home.path
    for p in ["\(home)/.local/bin/claude", "/opt/homebrew/bin/claude", "/usr/local/bin/claude", "\(home)/.claude/local/claude", "\(home)/.npm-global/bin/claude"] where FileManager.default.isExecutableFile(atPath: p) {
      if let r = fx.run(p, ["--version"], 3), r.code == 0, r.out.count < 4096 {
        let text = String(decoding: r.out, as: UTF8.self)
        if OrbitFeedCore.version(text) != nil { return text }
      }
    }
    return nil
  }

  // MARK: History's search (contract O9)

  /// Searches the chats' titles, folders and words as typed, from local transcripts read at this moment, newest
  /// first. `each` is called on main with each batch. Nothing is kept: cancel the token (a new key, History closed)
  /// and what was found is dropped. Never runs or answers while 1Password or Signal is in front.
  @discardableResult func search(_ query: String, each: @escaping ([OrbHit]) -> Void) -> OrbSearchToken {
    dispatchPrecondition(condition: .onQueue(.main))
    searching?.cancel()
    let token = OrbSearchToken()
    guard !Protected.front, enabled, !test else { token.cancel(); return token }
    let m = OrbitSearchCore.Merger(limit: OrbitSearchCore.Limits.standard.totalHits)
    searching = token; merger = m
    token.whenCancelled { [weak self] in DispatchQueue.main.async { if let self, self.searching === token { self.searching = nil; self.merger = nil } } }
    let p = paths
    q.async { [self] in
      let now = Date()
      var known = book.hist.map { OrbitSearchCore.Known(id: $0.id, agent: $0.agent, sessionId: $0.sessionId, title: $0.title, folder: $0.folder, when: $0.closedAt,
                                                        resumable: $0.alive || (($0.agent == "claude" || $0.agent == "codex") && !$0.sessionId.isEmpty), history: true) }
      known += book.recs.filter { $0.dismissedAt == nil }.map { OrbitSearchCore.Known(id: $0.id, agent: $0.agent, sessionId: $0.sessionId, title: book.chat($0).title,
                                                                                    folder: OrbitFeedCore.folder($0.cwd), when: $0.updated, resumable: true, history: false) }
      let cli = orcaCLI
      var limits = OrbitSearchCore.Limits.standard
      if lowPower { limits.totalSeconds = 1.5 }
      let hand = { (hits: [OrbHit]) in
        DispatchQueue.main.async { guard !token.cancelled, !Protected.front else { return }; each(hits) }
      }
      searchQ.async {
        guard !Protected.front else { token.cancel(); return }
        let codex = self.codexLikely()
        OrbitSearchCore.run(query: query, paths: p, known: known, codex: codex, now: now, token: token, merger: m, limits: limits, deliver: hand)
      }
      // Orca's own history, from its index, beside the files
      if let cli, query.trimmingCharacters(in: .whitespacesAndNewlines).count >= 2 {
        searchQ.async {
          guard !token.cancelled, !Protected.front else { return }
          let since = ISO8601DateFormatter().string(from: now.addingTimeInterval(-limits.days * 86400))
          guard let r = self.fx.run(cli, ["search", "--query", query, "--scope", "conversation", "--sort", "newest", "--limit", "40", "--since", since, "--json"], 3), r.code == 0, !token.cancelled else { return }
          let hits = m.take(OrbitSearchCore.parseOrcaSearch(r.out, query: query.trimmingCharacters(in: .whitespacesAndNewlines)))
          if !hits.isEmpty { hand(hits) }
        }
      }
    }
    return token
  }
}
