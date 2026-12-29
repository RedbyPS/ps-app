import Cocoa
import ServiceManagement

// Force Touch middle click (the developer, 31 Oct 2026; inside Master since 1.90, the developer 14 Dec 2026: "one clear Master setting" under
// Master's own Accessibility permission, no separate middle click app, login item or permission).
// A firm trackpad press over a browser window becomes a middle click (a link opens in a new background tab, a press
// on a tab closes it). The engine runs IN this process: MiddleClickTap.swift (the mouse and pressure taps, on their
// own threads), MiddleClickMachine.swift (the click logic), MiddleClickWindows.swift and MiddleClickPanelHost.swift
// (which windows qualify), MiddleClickRecovery.swift (pauses and failures, never a relaunch). The lifecycle rules are
// in MiddleClickController.swift and MiddleClickCore.swift; this file is the real host that wires them to macOS.
//
// Until 1.89 Master shipped the engine as a helper app, "PS Middle Click.app" (com.cincee.ps.middleclick) in
// Contents/Library/LoginItems, with its own Accessibility row. A 1.90 build contains no helper, never launches or
// registers it, and on start retires only its own old helper (MiddleClickController). Master never asks macOS for a
// permission here and never asks for the old helper's: the Settings button opens Master's own Privacy & Security page.
// The bridge shape: ~/Projects/ps-handover-notes/v190/middle-click-inproc/interface.md (engine "inProcess").
// Info.plist PSMiddleClickInProcess = true marks such a build (for Jan's watcher and the export checks).
// A self test copy never starts a tap, never retires anything and never touches the login item.
final class MiddleClick: MiddleClickHost {
  static let shared = MiddleClick()

  var onChange: (() -> Void)?
  private var test = false
  private var controller: MiddleClickController?
  /// The handle of each app runningApps() reported, by pid: quits only ever go through these.
  private var handles: [Int32: NSRunningApplication] = [:]

  static var macOS27: Bool { ProcessInfo.processInfo.isOperatingSystemAtLeast(OperatingSystemVersion(majorVersion: 27, minorVersion: 0, patchVersion: 0)) }
  /// The System Settings name for this macOS, the same rule as the Tab card and the installer (27.3 split).
  static var pane: String { TabBlockedCore.paneName(ProcessInfo.processInfo.operatingSystemVersion) }

  /// A bundle path as the rules compare it: standardized, symlinks resolved.
  static func canonical(_ url: URL) -> String { url.standardizedFileURL.resolvingSymlinksInPath().path }

  func start(testDir: String?) {
    test = testDir != nil
    guard !test else { return }
    let ourApp = MiddleClick.canonical(Bundle.main.bundleURL)
    let mine = MasterVersion.mine
    let j = UpdateJournal.read()
    let prev = MiddleClickCore.previousApp(journalTo: j?.to, journalPrevious: j?.previous, mine: mine)
      .map { MiddleClick.canonical(URL(fileURLWithPath: $0)) }
    let c = MiddleClickController(host: self, ourApp: ourApp, previousApp: prev, build: String(mine))
    controller = c
    MiddleClickTap.shared.onState = { [weak self] in self?.changed() }

    // The app in front: told to the tap at once (golden rule, and the delivery check's front app).
    let ws = NSWorkspace.shared.notificationCenter
    setFront(NSWorkspace.shared.frontmostApplication)
    ws.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: nil) { [weak self] n in
      self?.setFront(n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)
      MiddleClickWindows.shared.refresh()
    }
    ws.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: nil) { _ in MiddleClickWindows.shared.refresh() }
    // Conflicts come and go: an old helper, PSMiddleClicker, the Middle app.
    for name in [NSWorkspace.didLaunchApplicationNotification, NSWorkspace.didTerminateApplicationNotification] {
      ws.addObserver(forName: name, object: nil, queue: .main) { [weak self] n in
        guard let a = n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication, MiddleClick.matters(a) else { return }
        self?.controller?.appsChanged()
      }
    }
    // A wake or an unlock may make taps possible again: try from the start (bounded retries).
    for name in [NSWorkspace.didWakeNotification, NSWorkspace.screensDidWakeNotification, NSWorkspace.sessionDidBecomeActiveNotification] {
      ws.addObserver(forName: name, object: nil, queue: .main) { _ in MiddleClickTap.shared.reset() }
    }
    DistributedNotificationCenter.default().addObserver(forName: .init("com.apple.screenIsUnlocked"), object: nil, queue: .main) { _ in MiddleClickTap.shared.reset() }

    // The tap's watchdog: main says it is alive every 0.4 s (the tap steps aside after 1.5 s of silence).
    let beat = Timer(timeInterval: 0.4, repeats: true) { _ in MiddleClickTap.shared.heartbeat() }
    beat.tolerance = 0.1
    RunLoop.main.add(beat, forMode: .common)
    // Every 2 s: a tap macOS switched off goes back on, the window cache stays fresh, the permission is read.
    let check = Timer(timeInterval: 2, repeats: true) { [weak self] _ in
      MiddleClickTap.shared.check()
      MiddleClickWindows.shared.refresh(minAge: 2)
      self?.controller?.tick()
    }
    check.tolerance = 0.5
    RunLoop.main.add(check, forMode: .common)
    MiddleClickWindows.shared.refresh()
    c.start()
  }

  /// Master quits: anything held is given back, with a bounded wait (never hangs the quit). The whole wait, posts and log
  /// together, is at most 200 ms: the log gets only what the posts left of it (Gate 2, finding 10).
  func stop() {
    guard !test, controller != nil else { return }
    let start = ProcessInfo.processInfo.systemUptime
    MiddleClickTap.shared.shutdown()
    MiddleClickLog.flush(timeout: 0.2 - (ProcessInfo.processInfo.systemUptime - start))
  }

  private func setFront(_ app: NSRunningApplication?) {
    MiddleClickTap.shared.setFront(pid: app?.processIdentifier ?? 0, protected: Protected.matches(app))
  }

  /// The apps this feature cares about (by bundle id, or the Middle app by its exact path).
  private static func matters(_ a: NSRunningApplication) -> Bool {
    a.bundleIdentifier == MiddleClickCore.helperID || a.bundleIdentifier == MiddleClickCore.standaloneID
      || a.bundleURL.map(canonical) == MiddleClickCore.middleAppPath
  }

  /// From the page: {op:"set", on} or the legacy {op:"accessibility"}.
  func handle(_ msg: [String: Any]) {
    if test {   // a self test copy: the switch only, nothing started
      if msg["op"] as? String == "set", let v = msg["on"] as? Bool { stored = v }
      return
    }
    controller?.handle(msg)
  }

  /// psSettings.middleClick (interface.md).
  func settingsJSON() -> [String: Any] {
    if let c = controller { return c.settings(macOS27: MiddleClick.macOS27, pane: MiddleClick.pane) }
    return MiddleClickCore.settings(on: MiddleClickCore.isOn(stored: stored), trusted: AXIsProcessTrusted(), conflict: nil,
                                    retiring: false, tap: .none, macOS27: MiddleClick.macOS27, pane: MiddleClick.pane)
  }

  // MARK: MiddleClickHost

  func after(_ seconds: Double, _ run: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: run) }

  func runningApps() -> [MiddleClickCore.App] {
    var out: [MiddleClickCore.App] = []
    for a in NSWorkspace.shared.runningApplications where !a.isTerminated && MiddleClick.matters(a) {
      handles[a.processIdentifier] = a
      out.append(MiddleClickCore.App(pid: a.processIdentifier, bundleID: a.bundleIdentifier, path: a.bundleURL.map(MiddleClick.canonical)))
    }
    return out
  }

  func isRunning(_ a: MiddleClickCore.App) -> Bool {
    guard let h = handles[a.pid] else { return false }
    return !h.isTerminated
  }

  /// Only ever an old helper, through the very handle runningApps() saw, re-checked here.
  @discardableResult func terminate(_ a: MiddleClickCore.App) -> Bool {
    guard let h = handles[a.pid], !h.isTerminated, h.bundleIdentifier == MiddleClickCore.helperID else { return false }
    return h.terminate()
  }

  @discardableResult func forceTerminate(_ a: MiddleClickCore.App) -> Bool {
    guard let h = handles[a.pid], !h.isTerminated, h.bundleIdentifier == MiddleClickCore.helperID else { return false }
    return h.forceTerminate()
  }

  func unregisterOldLoginItem() -> String? {
    let s = SMAppService.loginItem(identifier: MiddleClickCore.helperID)
    do { try s.unregister(); return nil } catch { return error.localizedDescription }
  }

  func trusted() -> Bool { AXIsProcessTrusted() }
  func setTap(_ on: Bool) { MiddleClickTap.shared.setWanted(on) }
  var tapState: MiddleClickCore.TapState { MiddleClickTap.shared.state }
  /// Master's existing permission shortcut (the Tab permission button): opens the page, no prompt.
  func openPermission() { TabWatch.shared.askPermission(force: true) }
  func log(_ s: String) { masterLog(s) }
  func changed() { onChange?() }

  var stored: Any? {
    get { UserDefaults.standard.object(forKey: MiddleClickCore.onKey) }
    set { UserDefaults.standard.set(newValue, forKey: MiddleClickCore.onKey) }
  }
  var retiredFor: String? {
    get { UserDefaults.standard.string(forKey: MiddleClickCore.retiredKey) }
    set { UserDefaults.standard.set(newValue, forKey: MiddleClickCore.retiredKey) }
  }

  // MARK: Self test

  /// Self test line (native only, nothing is started): this build carries no helper, says it is in process, and the
  /// status logic maps each case right.
  static func selfCheck() -> String {
    var r: [(String, Bool)] = []
    let helper = Bundle.main.bundleURL.appendingPathComponent("Contents/Library/LoginItems/PS Middle Click.app")
    r.append(("noHelper", !FileManager.default.fileExists(atPath: helper.path)))
    r.append(("marker", Bundle.main.object(forInfoDictionaryKey: "PSMiddleClickInProcess") as? Bool == true))
    func st(_ on: Bool, _ t: Bool, _ c: MiddleClickCore.Conflict?, _ ret: Bool, _ tap: MiddleClickCore.TapState) -> String {
      MiddleClickCore.status(on: on, trusted: t, conflict: c, retiring: ret, tap: tap)
    }
    r.append(("statusOff", st(false, true, nil, false, .installed) == "off"))
    r.append(("statusOn", st(true, true, nil, false, .installed) == "on"))
    r.append(("statusNeedsPermission", st(true, false, nil, false, .none) == "needsPermission"))
    r.append(("statusConflict", st(true, true, .standalone, false, .none) == "conflict"))
    r.append(("statusStarting", st(true, true, nil, true, .none) == "starting"))
    r.append(("statusError", st(true, true, nil, false, .error) == "error"))
    let s = MiddleClickCore.settings(on: true, trusted: true, conflict: nil, retiring: false, tap: .installed, macOS27: true)
    r.append(("engine", s["engine"] as? String == "inProcess" && s["present"] as? Bool == false))
    return "MIDDLECLICK CHECK: " + r.map { "\($0.0)=\($0.1 ? "ok" : "FAIL")" }.joined(separator: " ")
  }
}
