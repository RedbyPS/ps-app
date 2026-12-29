import Foundation

// The Force Touch middle click's lifecycle inside Master (Master 1.90). Foundation only: everything it does to macOS goes
// through MiddleClickHost, so tests/middleclick-inproc-test.sh drives it with a mock (retire present, absent,
// refusing to quit, unregister failing; the standalone app; off stays off; permission later; tap ordering).
// MiddleClick.swift is the real host. Main thread only.
//
// Rules:
// - At every start (on or off) Master first retires ITS OWN old helper "PS Middle Click" (MiddleClickCore.owns: exact
//   bundle id and this Master's own embedded path, or the journal-bound previous build): its old login item is
//   unregistered where macOS lets it (once per Master build), then the helper is asked to quit by its own handle, waited
//   for (3 s), made to quit by its own handle if still there (as 1.89's MiddleClick.replace did), waited for again
//   (2 s). Only then may the tap start, so there are never two middle clicks. A helper still there, or one Master does
//   not own, is never touched further: "conflict", no tap, until it quits by itself.
// - Permissions are never asked for or changed: no prompt, no request to re-allow the old helper. The Master Settings
//   button opens Master's own Privacy & Security page (the existing Tab permission shortcut).
// - The standalone PSMiddleClicker running: Master yields (no tap), never quits it, takes over when it quits.
//   The third party Middle app at /Applications/Middle.app running: the same, never touched.
// - The switch (UserDefaults middleClick.on, as since 16 Nov 2026): never chosen = on, an explicit off stays off.
//   Only the person's own click writes it.
protocol MiddleClickHost: AnyObject {
  func after(_ seconds: Double, _ run: @escaping () -> Void)
  /// Every running app that matters here: old helpers, PSMiddleClicker, the Middle app (by path).
  func runningApps() -> [MiddleClickCore.App]
  /// That same process (its own handle) is still running.
  func isRunning(_ a: MiddleClickCore.App) -> Bool
  /// A polite quit through its own handle. False: macOS said no.
  @discardableResult func terminate(_ a: MiddleClickCore.App) -> Bool
  /// A forced quit through its own handle (only an owned old helper that did not quit politely).
  @discardableResult func forceTerminate(_ a: MiddleClickCore.App) -> Bool
  /// SMAppService.loginItem(identifier: com.cincee.ps.middleclick).unregister(). nil: done; else what macOS said.
  func unregisterOldLoginItem() -> String?
  /// AXIsProcessTrusted() for Master itself: never a prompt.
  func trusted() -> Bool
  /// Whether the tap may exist (MiddleClickTap.setWanted).
  func setTap(_ on: Bool)
  var tapState: MiddleClickCore.TapState { get }
  /// Opens Master's own Privacy & Security page (no prompt, no other app's row).
  func openPermission()
  func log(_ s: String)
  /// Master Settings should be sent again.
  func changed()
  /// UserDefaults middleClick.on (nil: never chosen).
  var stored: Any? { get set }
  /// The Master build the old login item was last unregistered for.
  var retiredFor: String? { get set }
}

final class MiddleClickController {
  static let graceWait = 3.0
  static let forceWait = 2.0
  static let pollEvery = 0.25
  /// An owned old helper that starts again later is retired again at most this many times per run.
  static let maxRetires = 3

  private let host: MiddleClickHost
  private let ourApp: String
  private let previousApp: String?
  private let build: String
  private(set) var retiring = false
  private(set) var conflict: MiddleClickCore.Conflict?
  private(set) var trusted = false
  private(set) var retires = 0
  private var started = false
  private var loggedForeign = Set<Int32>()

  /// ourApp: this Master's bundle path (standardized). previousApp: the journal-bound previous build, if any.
  init(host: MiddleClickHost, ourApp: String, previousApp: String?, build: String) {
    self.host = host; self.ourApp = ourApp; self.previousApp = previousApp; self.build = build
  }

  var on: Bool { MiddleClickCore.isOn(stored: host.stored) }

  /// Once at Master start (never in a self test copy).
  func start() {
    guard !started else { return }
    started = true
    trusted = host.trusted()
    retire()
  }

  /// From the page: {op:"set", on} or the legacy {op:"accessibility"} (an older web; Master's own page, nothing else).
  func handle(_ msg: [String: Any]) {
    switch msg["op"] as? String {
    case "set":
      guard let v = msg["on"] as? Bool, v != on else { return }
      host.stored = v
      host.log("Master middle click: switched \(v ? "on" : "off")")
      apply()
    case "accessibility":
      host.log("Master middle click: opening Master's own Privacy & Security page (legacy button)")
      host.openPermission()
    default: break
    }
  }

  /// Every 2 s from main: the permission may have come or gone; while a conflict lasts it is checked again too (the
  /// app quit notice is the fast path, this the fallback, so Master takes over within 2 s at the latest).
  func tick() {
    guard started else { return }
    let t = host.trusted()
    if t != trusted {
      trusted = t
      host.log(t ? "Master middle click: Master has its Accessibility permission, the tap may start" : "Master middle click: Master lost its Accessibility permission, the tap is removed")
      if !retiring { apply() }
      return
    }
    if conflict != nil && !retiring { apply() }
  }

  /// An app started or quit (NSWorkspace): conflicts may have come or gone; an owned old helper that started
  /// again is retired again (bounded).
  func appsChanged() {
    guard started, !retiring else { return }
    let owned = host.runningApps().filter { MiddleClickCore.owns($0, ourApp: ourApp, previousApp: previousApp) }
    if !owned.isEmpty && retires < MiddleClickController.maxRetires { retire(); return }
    apply()
  }

  /// What Master Settings shows (interface.md).
  func settings(macOS27: Bool, pane: String? = nil) -> [String: Any] {
    MiddleClickCore.settings(on: on, trusted: trusted, conflict: conflict, retiring: retiring, tap: host.tapState, macOS27: macOS27, pane: pane)
  }
  var status: String { MiddleClickCore.status(on: on, trusted: trusted, conflict: conflict, retiring: retiring, tap: host.tapState) }

  // MARK: Retiring the old helper

  private func retire() {
    retiring = true
    retires += 1
    host.setTap(false)   // never while an old helper may still be running
    host.changed()
    if host.retiredFor != build {
      host.retiredFor = build
      if let err = host.unregisterOldLoginItem() {
        host.log("Master middle click: the old helper's login item was not unregistered (\(err)); left as it is, permissions untouched")
      } else {
        host.log("Master middle click: the old helper's login item is unregistered")
      }
    }
    let running = host.runningApps()
    let owned = running.filter { MiddleClickCore.owns($0, ourApp: ourApp, previousApp: previousApp) }
    for a in running where a.bundleID == MiddleClickCore.helperID && !owned.contains(a) && !loggedForeign.contains(a.pid) {
      loggedForeign.insert(a.pid)
      host.log("Master middle click: an old PS Middle Click helper that is not this Master's own is running (pid \(a.pid)); not touched, no tap until it quits")
    }
    guard !owned.isEmpty else { finish(); return }
    for a in owned {
      host.log("Master middle click: asking this Master's old helper (pid \(a.pid)) to quit")
      if !host.terminate(a) { host.log("Master middle click: macOS did not pass the quit to the old helper (pid \(a.pid))") }
    }
    wait(owned, steps: Int(MiddleClickController.graceWait / MiddleClickController.pollEvery), forced: false)
  }

  private func wait(_ apps: [MiddleClickCore.App], steps: Int, forced: Bool) {
    host.after(MiddleClickController.pollEvery) { [weak self] in
      guard let self else { return }
      let left = apps.filter { self.host.isRunning($0) }
      if left.isEmpty {
        self.host.log("Master middle click: the old helper has quit")
        self.finish()
      } else if steps > 1 {
        self.wait(left, steps: steps - 1, forced: forced)
      } else if !forced {
        for a in left where a.bundleID == MiddleClickCore.helperID {
          self.host.log("Master middle click: the old helper (pid \(a.pid)) did not quit in \(Int(MiddleClickController.graceWait)) s, making it quit (its own handle)")
          self.host.forceTerminate(a)
        }
        self.wait(left, steps: Int(MiddleClickController.forceWait / MiddleClickController.pollEvery), forced: true)
      } else {
        self.host.log("Master middle click: the old helper is still running; Master does not start its own tap while it runs")
        self.finish()
      }
    }
  }

  private func finish() {
    retiring = false
    apply()
  }

  /// Decides whether the tap may exist now, and tells the page.
  private func apply() {
    if retiring { host.setTap(false); host.changed(); return }
    let was = conflict
    conflict = MiddleClickCore.conflict(host.runningApps())
    if conflict != was {
      host.log(conflict.map { "Master middle click: another middle click is running (\($0.rawValue)), Master's tap waits" } ?? "Master middle click: no other middle click running any more")
    }
    host.setTap(MiddleClickCore.mayTap(on: on, trusted: trusted, conflict: conflict, retiring: retiring))
    host.changed()
  }
}
