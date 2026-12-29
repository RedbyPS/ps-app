import Cocoa

// Master 1.90: vendored from the engine (~/Projects/middle-click 167969a, Sources/MiddleClickWindows.swift), in process.
// Changes for Master (safety review, 14 Dec 2026): each window's owner pid is looked at FIRST, and 1Password or Signal
// (Master's own Protected rules) are skipped before any other field of their windows (level, frame, on screen) is read;
// they stay unknown, so their clicks pass straight through. No scan runs while one of them is in front. Each known
// browser window keeps its owner pid, for the delivery check (MiddleClickCore.mayDeliver).
//
// Which windows a firm press may turn into a middle click (31 Oct 2026, the developer: clicks in Mission
// Control did not work). Only a browser window at the normal window level qualifies. Everything
// else gets its clicks straight through, untouched and undelayed: Mission Control, the Dock,
// Spaces, Launchpad, the menu bar, Notification Center, Control Center, system dialogs, every
// other app, and any window not known yet.
//
// The tap never asks WindowServer anything (that could stall the click it is handling). Each
// mouse event already says which window is under the pointer (a public event field), and this
// cache, filled on a background queue, says what that window is.
// V1.72 (21 Nov 2026): a browser window holding one of Apple's own panels, such as Brave's save box
// sheet, is not a browser window for this purpose (MiddleClickPanelHost.swift says why and how).
// 1Password and Signal windows are skipped (never in the cache), never logged by name.

final class MiddleClickWindows {
  /// Shares the tap's closed state (Gate 2 round 3, finding 3): the moment 1Password or Signal comes forward, a queued
  /// refresh lists nothing, even while the tap's own gate still waits for a read.
  static let shared = MiddleClickWindows(closed: MiddleClickGate.protected)

  /// What a window is, for the tap's purpose.
  enum Kind: Equatable {
    case browser
    case systemUI(layer: Int)   // above the normal window level: menu bar, Dock, Mission Control...
    case other                  // another app's window (1Password and Signal are never in the cache)
  }

  static let browsers = [
    "com.brave.browser", "com.google.chrome", "com.apple.safari", "com.apple.safaritechnologypreview",
    "company.thebrowser.browser", "company.thebrowser.dia", "org.mozilla.firefox", "com.microsoft.edgemac",
    "com.vivaldi.vivaldi", "com.operasoftware.opera", "com.kagi.kagimacos", "org.chromium.chromium",
    "app.zen-browser.zen",
    "com.duckduckgo.macos.browser",   // 1.93: DuckDuckGo (the developer, 19 Dec 2026: a firm press did nothing there)
  ]
  init(queue: DispatchQueue = DispatchQueue(label: "ps.middleclick.windows", qos: .userInitiated),
       list: @escaping () -> [[String: Any]] = MiddleClickWindows.systemList,
       closed: MiddleClickGate.Closed = MiddleClickGate.Closed(),
       identity: @escaping MiddleClickIdentity = MiddleClickWindows.liveIdentity, afterList: @escaping () -> Void = {}) {
    q = queue; self.list = list; gate = MiddleClickGate(state: closed); self.identity = identity; self.afterList = afterList
  }

  /// Who holds a pid now, through AppKit. Nothing is read until asked (MiddleClickHandle).
  static let liveIdentity: MiddleClickIdentity = { pid in
    guard let a = NSRunningApplication(processIdentifier: pid_t(pid)) else { return nil }
    return MiddleClickHandle(bundleID: { a.bundleIdentifier }, launched: { a.launchDate?.timeIntervalSince1970 }, terminated: { a.isTerminated })
  }

  static func systemList() -> [[String: Any]] {
    CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
  }

  /// Brave, Chrome and Edge ship Beta, Dev and Canary builds as longer ids, so a prefix match. 1.93 Grace (native review
  /// round 2): ids added for one exact app match only that id, never a longer one.
  static let exactOnly: Set<String> = ["com.duckduckgo.macos.browser"]
  static func isBrowser(_ bundleId: String?) -> Bool {
    guard let id = bundleId?.lowercased() else { return false }
    return browsers.contains { id == $0 || (!exactOnly.contains($0) && id.hasPrefix($0 + ".")) }
  }

  private let q: DispatchQueue
  /// The window list (CGWindowListCopyWindowInfo). Passed in so the test can see whether it is ever asked.
  private let list: () -> [[String: Any]]
  /// Gate 2 round 2 (finding 5): the window list is asked only while this admits it; 1Password or Signal coming to
  /// the front closes it, waiting for a list already being made. A refresh queued before that lists nothing.
  private let gate: MiddleClickGate
  /// The process lookups of a scan (Gate 2 round 4, finding 3: each one admitted by the gate on its own).
  private let identity: MiddleClickIdentity
  /// Runs after the window list came back, before any lookup (the test pauses there; Master passes nothing).
  private let afterList: () -> Void
  /// The closed state this cache's gate shares (MiddleClickTap's gate uses the same one).
  var closedState: MiddleClickGate.Closed { gate.state }
  private let mu = NSLock()
  private var kinds: [CGWindowID: Kind] = [:]
  /// The owner process of each known browser window (pid, bundle id, launch time).
  private var owners: [CGWindowID: MiddleClickProcess] = [:]
  /// Round 4 recheck (MEDIUM): the closing generation the published kinds and owners were scanned under. A closing
  /// that began after the scan's last check (a different lock) makes them stale: reads then see nothing.
  private var cacheGen = 0
  /// Under mu: the cache is from the current closing generation (reading the leaf state under mu never waits).
  private var current: Bool { cacheGen == gate.state.generation }
  /// True while 1Password or Signal is in front (MiddleClick.swift keeps it): no scan at all then.
  private var protectedFront = false
  private var lastRefresh = 0.0
  private var pending = false
  /// Browser windows that hold a system panel right now (MiddleClickPanelHost), for the one log line each.
  private var panelHosts = Set<UInt32>()

  /// MiddleClickTap thread: what the window is, nil if not known yet. Never blocks for more than the lock.
  func kind(_ id: CGWindowID) -> Kind? {
    mu.lock(); defer { mu.unlock() }
    return current ? kinds[id] : nil
  }

  /// Tap thread or post queue: the owner pid of a browser window, nil if it is not a known browser window now.
  func browserOwner(_ id: CGWindowID) -> Int32? { browserProcess(id)?.pid }
  /// The same, with the owner's bundle id and launch time (read on the cache's own queue, never on the tap thread).
  func browserProcess(_ id: CGWindowID) -> MiddleClickProcess? {
    mu.lock(); defer { mu.unlock() }
    guard current, kinds[id] == .browser else { return nil }
    return owners[id]
  }

  /// Main thread (from the front app observer): 1Password or Signal in front, so no scan runs. Closing waits for a
  /// window list already being made, and a refresh still queued lists nothing (Gate 2 round 2, finding 5).
  func setProtectedFront(_ p: Bool) { gate.set(closed: p) { mu.lock(); protectedFront = p; mu.unlock() } }

  /// Any thread: refresh soon, on the background queue (at most one waiting at a time).
  /// minAge: skip if the last refresh is younger than this. Nothing while 1Password or Signal is in front.
  func refresh(minAge: Double = 0) {
    mu.lock()
    let now = ProcessInfo.processInfo.systemUptime
    if protectedFront || pending || now - lastRefresh < minAge { mu.unlock(); return }
    pending = true
    mu.unlock()
    q.async { self.load() }
  }

  private func load() {
    // Every window (V1.72): the on screen ones are sorted as before; the rest only matter when they
    // belong to an AppKit panel service (MiddleClickPanelHost), whose window need not be on screen itself.
    // Gate 2 round 2 (finding 5): the gate is checked again here, at the start of the listing, and holds the listing.
    // Round 4 (finding 3): so is every process lookup, each on its own, and only while no closing has begun since this
    // scan started (the generation). Refused once: the whole scan is thrown away, nothing more is asked or published.
    let start = gate.state.generation
    func admitted<T>(_ read: () -> T) -> T? { gate.admit { gate.state.generation == start ? read() : nil } ?? nil }
    func discard() { mu.lock(); pending = false; mu.unlock() }
    guard let list = admitted(self.list) else { return discard() }
    afterList()
    // Round 4 (finding 4): no pid is remembered from an earlier scan (a pid outlives its process: it may be reused).
    var seenApps: [pid_t: App] = [:]
    var browserWins: [(id: UInt32, frame: CGRect)] = []
    var panels: [CGRect] = []
    var fresh: [CGWindowID: Kind] = [:]
    var freshOwners: [CGWindowID: MiddleClickProcess] = [:]
    for w in list {
      // The owner first: 1Password and Signal are dropped here, before anything else about their windows is read.
      guard let pid = w[kCGWindowOwnerPID as String] as? Int else { continue }
      let p = pid_t(pid)
      guard let app = seenApps[p] ?? admitted({ MiddleClickWindows.appInfo(identity(Int32(p))) }) else { return discard() }
      seenApps[p] = app
      if app.protected { continue }
      guard let num = w[kCGWindowNumber as String] as? Int else { continue }
      let layer = w[kCGWindowLayer as String] as? Int ?? 0
      let on = w[kCGWindowIsOnscreen as String] as? Bool ?? false
      if !on && layer != 0 { continue }
      if app.panelService && layer == 0, let f = MiddleClickWindows.frame(w) { panels.append(f) }
      guard on else { continue }
      if layer != 0 { fresh[CGWindowID(num)] = .systemUI(layer: layer); continue }
      fresh[CGWindowID(num)] = app.kind
      if app.kind == .browser {
        freshOwners[CGWindowID(num)] = MiddleClickProcess(pid: p, bundleID: app.bundleID, launched: app.launched)
        if let f = MiddleClickWindows.frame(w) { browserWins.append((UInt32(num), f)) }
      }
    }
    let hosts = MiddleClickPanelHost.hosts(browserWins, panels: panels)
    for id in hosts { fresh[CGWindowID(id)] = .other }
    mu.lock()
    // Round 4 (finding 3): a closing began since the scan started (even one already over): nothing is published.
    guard gate.state.generation == start, !gate.closed else { pending = false; mu.unlock(); return }
    let new = hosts.subtracting(panelHosts)
    panelHosts = hosts
    kinds = fresh
    owners = freshOwners
    cacheGen = start
    lastRefresh = ProcessInfo.processInfo.systemUptime
    pending = false
    mu.unlock()
    // One line per sheet, no names: what the window is for is not looked at.
    for id in new.sorted() { middleClickLog("browser window \(id) holds a system panel (a save or open box), its clicks pass straight through") }
  }

  private static func frame(_ w: [String: Any]) -> CGRect? {
    guard let b = w[kCGWindowBounds as String] as? NSDictionary else { return nil }
    return CGRect(dictionaryRepresentation: b as CFDictionary)
  }

  /// What an app is, for the tap: its kind, and whether it is an AppKit panel service (MiddleClickPanelHost).
  struct App: Equatable {
    var kind: Kind; var panelService = false; var protected = false
    /// Kept for browsers only (the release check): bundle id and launch time.
    var bundleID: String? = nil; var launched: Double? = nil
  }

  /// Master's own Protected rules (Protected.swift): only the bundle id is read, never a name or a window. launched is asked
  /// only for an app already identified as a browser (Gate 2 round 3, finding 6): never for 1Password, Signal or any
  /// other app (BuildRules: no timing of a protected process is read).
  static func appInfo(bundleID id: String?, launched: @autoclosure () -> Double? = nil) -> App {
    if Protected.matches(id) { return App(kind: .other, protected: true) }   // golden rule: skipped, never looked at further
    let browser = isBrowser(id)
    return App(kind: browser ? .browser : .other, panelService: MiddleClickPanelHost.isPanelService(id),
               bundleID: browser ? id : nil, launched: browser ? launched() : nil)
  }
  static func appInfo(_ h: MiddleClickHandle?) -> App {
    appInfo(bundleID: h?.bundleID(), launched: h?.launched())   // bundle id first; the date only if a browser
  }
}
