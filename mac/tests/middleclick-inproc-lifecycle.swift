import Foundation
import CoreGraphics
import AppKit   // 1.92: NSEvent(cgEvent:) reads an event back as the browser's AppKit would (nothing is posted)

// Master 1.90 Force Touch middle click in process, part 2: everything new around the ported engine. Deterministic and
// offline: no event tap, no permission, no real app is touched. A mock host plays macOS (running apps, quits, the
// login item, the permission) on a virtual clock; the post queue runs on a private serial queue held still while the
// context changes; the rest reads the sources.

private let root = ProcessInfo.processInfo.environment["PS_MAC_DIR"] ?? "."
private func src(_ f: String) -> String { (try? String(contentsOfFile: "\(root)/\(f)", encoding: .utf8)) ?? "" }
private func section(_ s: String, _ a: String, _ b: String) -> String {
  guard let r1 = s.range(of: a), let r2 = s.range(of: b, range: r1.upperBound..<s.endIndex) else { return "" }
  return String(s[r1.lowerBound..<r2.lowerBound])
}
private func before(_ s: String, _ a: String, _ b: String) -> Bool {
  guard let x = s.range(of: a), let y = s.range(of: b) else { return false }
  return x.lowerBound < y.lowerBound
}

typealias Core = MiddleClickCore
let OUR = "/Applications/Master app.app"
let HELPER_AT_OURS = OUR + Core.helperTail

// MARK: - Mock host

final class MockHost: MiddleClickHost {
  enum Quit { case onTerminate, onForce, never }
  var apps: [Core.App] = []
  var quitRule: [Int32: Quit] = [:]
  var trustedNow = false
  var unregisterError: String? = nil
  var stored: Any? = nil
  var retiredFor: String? = nil
  var tapState: Core.TapState = .none
  var tapWanted = false
  var tapStarts = 0
  var violations: [String] = []
  var terminated: [Int32] = [], forced: [Int32] = [], unregisters = 0, permissionOpens = 0
  var logs: [String] = []
  var changes = 0
  // virtual clock
  var now = 0.0
  var timers: [(at: Double, run: () -> Void)] = []

  func after(_ seconds: Double, _ run: @escaping () -> Void) { timers.append((now + seconds, run)) }
  func advance(_ seconds: Double) {
    let end = now + seconds
    while let i = timers.indices.min(by: { timers[$0].at < timers[$1].at }), timers[i].at <= end {
      let t = timers.remove(at: i); now = t.at; t.run()
    }
    now = end
  }
  func runningApps() -> [Core.App] { apps }
  func isRunning(_ a: Core.App) -> Bool { apps.contains(a) }
  func terminate(_ a: Core.App) -> Bool {
    terminated.append(a.pid)
    if quitRule[a.pid] == .onTerminate { apps.removeAll { $0 == a } }
    return quitRule[a.pid] != .never
  }
  func forceTerminate(_ a: Core.App) -> Bool {
    forced.append(a.pid)
    if quitRule[a.pid] == .onForce || quitRule[a.pid] == .onTerminate { apps.removeAll { $0 == a } }
    return quitRule[a.pid] != .never
  }
  func unregisterOldLoginItem() -> String? { unregisters += 1; return unregisterError }
  func trusted() -> Bool { trustedNow }
  func setTap(_ on: Bool) {
    if on && !tapWanted {
      tapStarts += 1
      // never two middle clicks: no other translator may be running when Master's own tap starts
      if Core.conflict(apps) != nil { violations.append("tap started while \(Core.conflict(apps)!) runs") }
      if !trustedNow { violations.append("tap started without permission") }
      if !Core.isOn(stored: stored) { violations.append("tap started while switched off") }
      tapState = .installed
    }
    if !on { tapState = .none }
    tapWanted = on
  }
  func openPermission() { permissionOpens += 1 }
  func log(_ s: String) { logs.append(s) }
  func changed() { changes += 1 }
}

func helper(_ pid: Int32, _ path: String?, id: String = Core.helperID) -> Core.App { Core.App(pid: pid, bundleID: id, path: path) }
let standalone = Core.App(pid: 700, bundleID: Core.standaloneID, path: "/Applications/PSMiddleClicker.app")
let middleApp = Core.App(pid: 800, bundleID: nil, path: Core.middleAppPath)

func controller(_ h: MockHost, previous: String? = nil, build: String = "2612141200") -> MiddleClickController {
  MiddleClickController(host: h, ourApp: OUR, previousApp: previous, build: build)
}

func runLifecycleTests() {

  // MARK: Ownership (fails closed)

  test("ownership: only this Master's own embedded helper path, even after an in place replace") {
    check(Core.owns(helper(1, HELPER_AT_OURS), ourApp: OUR), "the canonical path of the running Master (the folder is gone after the update: still ours)")
    check(Core.owns(helper(1, HELPER_AT_OURS + "/"), ourApp: OUR + "/"), "trailing slashes do not matter")
    check(!Core.owns(helper(1, "/Users/x/Old/PS.app" + Core.helperTail), ourApp: OUR), "a missing arbitrary host path: not ours")
    check(!Core.owns(helper(1, "/Applications/Master copy.app" + Core.helperTail), ourApp: OUR), "a helper inside another (live) Master copy: not ours")
    check(!Core.owns(helper(1, "/tmp/PS Middle Click.app"), ourApp: OUR), "a suffix only lookalike: not ours")
    check(!Core.owns(helper(1, "/Applications/Evil.app/Contents/MacOS/x"), ourApp: OUR), "the id spoofed elsewhere: not ours")
    check(!Core.owns(helper(1, HELPER_AT_OURS, id: "com.cincee.ps.middleclick.x"), ourApp: OUR), "another id at our path: not ours")
    check(!Core.owns(helper(1, nil), ourApp: OUR) && !Core.owns(helper(1, ""), ourApp: OUR), "no path: not ours")
    check(!Core.owns(helper(1, NSHomeDirectory() + "/.Trash/Master-20261214-120000.app" + Core.helperTail), ourApp: OUR), "a Trash copy: not ours")
  }

  test("ownership: the journal bound previous build (Updater.swift swapIn moves the old app aside)") {
    let prevApp = "/Applications/.ps-update/stage/previous/Master-2612101000"
    let prev = Core.previousApp(journalTo: 2612141200, journalPrevious: prevApp, mine: 2612141200)
    check(prev == prevApp, "a journal that installed THIS build names the previous app")
    check(Core.owns(helper(2, prevApp + Core.helperTail), ourApp: OUR, previousApp: prev), "its helper is ours")
    let other = Core.previousApp(journalTo: 2612131111, journalPrevious: prevApp, mine: 2612141200)
    check(other == nil && !Core.owns(helper(2, prevApp + Core.helperTail), ourApp: OUR, previousApp: other), "a journal for another build: not ours")
    let none = Core.previousApp(journalTo: nil, journalPrevious: nil, mine: 2612141200)
    check(none == nil && !Core.owns(helper(2, prevApp + Core.helperTail), ourApp: OUR, previousApp: none), "no journal: not ours")
    check(Core.previousApp(journalTo: 2612141200, journalPrevious: "", mine: 2612141200) == nil, "an empty previous path: none")
  }

  // MARK: Retiring the old helper

  test("retire: present, quits politely, then (and only then) the tap starts") {
    let h = MockHost(); h.trustedNow = true
    h.apps = [helper(41, HELPER_AT_OURS)]; h.quitRule[41] = .onTerminate
    let c = controller(h); c.start()
    check(h.unregisters == 1 && h.retiredFor == "2612141200", "the old login item is unregistered once for this build")
    check(h.terminated == [41] && h.forced.isEmpty, "asked to quit by its own handle, not forced")
    check(c.status == "starting" && !h.tapWanted, "no tap while retiring")
    h.advance(0.3)
    check(h.tapWanted && h.tapStarts == 1 && c.status == "on", "the tap starts after it has quit: \(c.status)")
    check(h.violations.isEmpty, "never two middle clicks: \(h.violations)")
    check(h.permissionOpens == 0, "no permission asked or opened")
    let h2 = MockHost(); h2.trustedNow = true; h2.retiredFor = "2612141200"
    controller(h2).start()
    check(h2.unregisters == 0, "the same build never tries the login item again")
  }

  test("retire: absent, the tap starts at once; the login item is still tidied once") {
    let h = MockHost(); h.trustedNow = true
    let c = controller(h); c.start()
    check(h.unregisters == 1 && h.terminated.isEmpty, "nothing to quit")
    check(h.tapWanted && h.tapStarts == 1 && c.status == "on", "on at once: \(c.status)")
  }

  test("retire: refuses to quit politely, made to quit through its own handle") {
    let h = MockHost(); h.trustedNow = true
    h.apps = [helper(42, HELPER_AT_OURS)]; h.quitRule[42] = .onForce
    let c = controller(h); c.start()
    h.advance(2.9)
    check(h.forced.isEmpty && !h.tapWanted, "waits 3 s first, no tap")
    h.advance(0.5)
    check(h.forced == [42], "then one forced quit by its handle")
    h.advance(0.3)
    check(h.tapWanted && h.tapStarts == 1 && h.violations.isEmpty, "the tap after it is gone")
  }

  test("retire: refuses to quit at all, conflict and no tap until it quits by itself") {
    let h = MockHost(); h.trustedNow = true
    h.apps = [helper(43, HELPER_AT_OURS)]; h.quitRule[43] = .never
    let c = controller(h); c.start()
    h.advance(6)
    check(h.forced == [43] && h.terminated == [43], "one polite and one forced try, no more")
    check(c.status == "conflict" && c.conflict == .oldHelper && !h.tapWanted, "conflict oldHelper, no tap: \(c.status)")
    let s = c.settings(macOS27: true)
    check(s["conflict"] as? String == "oldHelper", "the page is told why")
    h.advance(60); c.tick()
    check(h.terminated == [43] && h.forced == [43], "never another try in a loop")
    h.apps = []; c.appsChanged()
    check(h.tapWanted && h.tapStarts == 1 && c.status == "on" && h.violations.isEmpty, "it quit: Master takes over once")
  }

  test("retire: the login item cannot be unregistered, logged once, nothing else changes") {
    let h = MockHost(); h.trustedNow = true; h.unregisterError = "Operation not permitted"
    let c = controller(h); c.start()
    check(h.logs.filter { $0.contains("not unregistered") }.count == 1, "one line: \(h.logs)")
    check(h.tapWanted && c.status == "on" && h.permissionOpens == 0, "the tap still starts; permissions untouched")
  }

  test("retire: a helper Master does not own is never touched") {
    let h = MockHost(); h.trustedNow = true
    let foreign = helper(44, "/Applications/Master copy.app" + Core.helperTail)
    h.apps = [foreign]
    let c = controller(h); c.start()
    h.advance(10)
    check(h.terminated.isEmpty && h.forced.isEmpty, "never asked to quit, never forced")
    check(c.status == "conflict" && !h.tapWanted, "conflict, no tap")
    h.apps = []; c.appsChanged()
    check(h.tapWanted && h.tapStarts == 1, "it quit by itself: Master takes over")
  }

  test("retire: our old helper starting again later is retired again, bounded") {
    let h = MockHost(); h.trustedNow = true
    let c = controller(h); c.start()
    check(h.tapStarts == 1, "on")
    h.apps = [helper(45, HELPER_AT_OURS)]; h.quitRule[45] = .onTerminate
    c.appsChanged()
    check(!h.tapWanted, "the tap goes away before anything else (never two at once)")
    h.advance(0.3)
    check(h.tapWanted && h.tapStarts == 2 && h.violations.isEmpty, "back on after it quit")
    for i in 0..<5 { h.apps = [helper(Int32(50 + i), HELPER_AT_OURS)]; h.quitRule[Int32(50 + i)] = .never; c.appsChanged(); h.advance(6) }
    check(c.retires <= MiddleClickController.maxRetires, "at most \(MiddleClickController.maxRetires) retires a run: \(c.retires)")
    check(!h.tapWanted && h.violations.isEmpty, "a helper still there: no tap")
  }

  // MARK: Other translators

  test("standalone PSMiddleClicker: Master yields, never quits it, takes over once when it quits") {
    let h = MockHost(); h.trustedNow = true; h.apps = [standalone]
    let c = controller(h); c.start()
    check(c.status == "conflict" && c.conflict == .standalone && !h.tapWanted, "conflict standalone: \(c.status)")
    check(h.terminated.isEmpty && h.forced.isEmpty, "never quit")
    h.apps = [standalone, middleApp]; c.appsChanged()
    h.apps = [middleApp]; c.appsChanged()
    check(!h.tapWanted && c.conflict == .middleApp, "a second conflict still running keeps it waiting")
    h.apps = []; c.appsChanged()
    check(h.tapWanted && h.tapStarts == 1 && h.violations.isEmpty, "both gone: on, once")
  }

  test("Middle app (by its exact path): conflict, never touched, takeover when it quits") {
    let h = MockHost(); h.trustedNow = true; h.apps = [middleApp]
    let c = controller(h); c.start()
    check(c.status == "conflict" && c.conflict == .middleApp && !h.tapWanted && h.terminated.isEmpty, "conflict middleApp")
    check(Core.conflict([Core.App(pid: 1, bundleID: "com.example.middle", path: "/Users/x/Applications/Middle.app")]) == nil, "no guess: another path is not it")
    h.apps = []; c.appsChanged()
    check(h.tapWanted && h.tapStarts == 1, "on")
  }

  test("conflict ends without a quit notice: the 2 s tick takes over") {
    let h = MockHost(); h.trustedNow = true; h.apps = [standalone]
    let c = controller(h); c.start()
    h.apps = []          // the notice was missed
    c.tick()
    check(h.tapWanted && h.tapStarts == 1, "on at the next tick")
  }

  // MARK: The switch and the permission

  test("switch: never chosen is on, an explicit off stays off, only a click writes it") {
    check(Core.isOn(stored: nil) && !Core.isOn(stored: false) && Core.isOn(stored: true) && !Core.isOn(stored: NSNumber(value: false)), "the rule")
    let h = MockHost(); h.trustedNow = true; h.stored = false
    let c = controller(h); c.start()
    check(c.status == "off" && !h.tapWanted && h.tapStarts == 0, "off stays off")
    check(h.stored as? Bool == false, "start never writes it")
    c.handle(["op": "set", "on": true])
    check(h.tapWanted && c.status == "on" && h.stored as? Bool == true, "on by a click")
    c.handle(["op": "set", "on": false])
    check(!h.tapWanted && c.status == "off" && h.stored as? Bool == false, "off by a click")
    let fresh = MockHost(); fresh.trustedNow = true
    let f = controller(fresh); f.start()
    check(f.status == "on" && fresh.stored == nil, "a Mac that never chose: on, nothing written")
  }

  test("switch off: the old helper is still retired (it would click while Master says off)") {
    let h = MockHost(); h.trustedNow = true; h.stored = false
    h.apps = [helper(46, HELPER_AT_OURS)]; h.quitRule[46] = .onTerminate
    controller(h).start()
    check(h.terminated == [46], "retired")
    h.advance(1)
    check(!h.tapWanted && h.tapStarts == 0, "and no tap")
  }

  test("permission: not trusted is needsPermission, no prompt, no tap; trusted later starts it") {
    let h = MockHost(); h.trustedNow = false
    let c = controller(h); c.start()
    check(c.status == "needsPermission" && !h.tapWanted && h.permissionOpens == 0, "waits quietly: \(c.status)")
    h.advance(10); c.tick()
    check(!h.tapWanted && h.permissionOpens == 0, "still nothing asked")
    h.trustedNow = true; c.tick()
    check(h.tapWanted && h.tapStarts == 1 && c.status == "on", "allowed: on by itself")
    h.trustedNow = false; c.tick()
    check(!h.tapWanted && c.status == "needsPermission", "taken away: tap removed")
  }

  test("permission button: the legacy op opens Master's own page, and nothing else") {
    let h = MockHost(); h.trustedNow = false
    let c = controller(h); c.start()
    c.handle(["op": "accessibility"])
    check(h.permissionOpens == 1 && !h.tapWanted && h.terminated.isEmpty, "Master's own page, once")
    let mc = src("Sources/MiddleClick.swift")
    check(section(mc, "func openPermission()", "\n").contains("TabWatch.shared.askPermission(force: true)"), "the existing Tab permission shortcut")
    let ask = section(src("Sources/main.swift"), "func askPermission(force: Bool) {", "func start()")
    check(section(ask, "if force {", "} else {").contains("Privacy_Accessibility") && !section(ask, "if force {", "} else {").contains("AXIsProcessTrustedWithOptions"),
          "with force it only opens the page: no prompt")
    check(src("Sources/main.swift").contains("case \"tab:permission\" where fromMain || fromOverlay:"), "tab:permission is the bridge message")
  }

  // MARK: Settings shape (interface.md)

  test("settings: engine inProcess and present false in every status") {
    let cases: [(Bool, Bool, Core.Conflict?, Bool, Core.TapState, String)] = [
      (false, true, nil, false, .none, "off"), (true, true, nil, false, .installed, "on"),
      (true, false, nil, false, .none, "needsPermission"), (true, true, .standalone, false, .none, "conflict"),
      (true, true, .middleApp, false, .none, "conflict"), (true, true, .oldHelper, false, .none, "conflict"),
      (true, true, nil, true, .none, "starting"), (true, true, nil, false, .starting, "starting"),
      (true, true, nil, false, .failing, "starting"), (true, true, nil, false, .error, "error"),
      (true, false, .standalone, false, .none, "conflict"), (false, false, .standalone, false, .none, "off"),
    ]
    for (on, t, c, r, tap, want) in cases {
      let s = Core.settings(on: on, trusted: t, conflict: c, retiring: r, tap: tap, macOS27: true)
      check(s["status"] as? String == want, "\(want): got \(s["status"] ?? "nil")")
      check(s["engine"] as? String == "inProcess" && s["v"] as? Int == 2 && s["present"] as? Bool == false, "\(want): engine, v, present")
      check((s["conflict"] as? String) == (want == "conflict" ? c?.rawValue : nil), "\(want): conflict only with status conflict")
      check(s["on"] as? Bool == on && s["trusted"] as? Bool == t, "\(want): on and trusted")
    }
    check(Core.settings(on: true, trusted: true, conflict: nil, retiring: false, tap: .installed, macOS27: false)["pane"] as? String == "Accessibility", "older macOS: Accessibility")
    check(Core.settings(on: true, trusted: true, conflict: nil, retiring: false, tap: .installed, macOS27: true)["pane"] as? String == "Device Control and Data Access", "macOS 27 name")
    check(Core.settings(on: true, trusted: true, conflict: nil, retiring: false, tap: .installed, macOS27: true, pane: "System & App Protection Override")["pane"] as? String
          == "System & App Protection Override", "macOS 27.3: the pane passed in (TabBlockedCore.paneName) wins over the 27.0 rule")
  }

  // MARK: Event masks

  test("masks: mouse and pressure only, never a keyboard type") {
    for k in Core.keyboardTypes {
      check(Core.mask(Core.clickTypes) & (1 << UInt64(k)) == 0, "click mask has no type \(k)")
      check(Core.mask(Core.pressureTypes) & (1 << UInt64(k)) == 0, "pressure mask has no type \(k)")
    }
    check(Core.clickTypes == [1, 2, 6, 25, 26, 27] && Core.pressureTypes == [29, 33, 34], "the engine's own types, unchanged")
    check(!Core.clickTypes.contains(where: { (30...32).contains($0) }) && !Core.pressureTypes.contains(where: { (30...32).contains($0) }), "Mission Control and Dock swipes untapped")
    let tap = src("Sources/MiddleClickTap.swift")
    check(tap.contains("makeTap(.cgAnnotatedSessionEventTap, MiddleClickCore.clickTypes, listenOnly: false)")
          && tap.contains("makeTap(.cgSessionEventTap, MiddleClickCore.pressureTypes, listenOnly: true)"), "the taps use exactly these")
    check(!tap.contains("keyDown") && !tap.contains("keyUp") && !tap.contains("flagsChanged"), "no keyboard type in the tap")
  }

  // MARK: Recovery: bounded, never a relaunch

  test("recovery: failing taps log once, say error after 30 s, back off to 60 s, give up after 40 tries") {
    var r = MiddleClickTapRecovery()
    var t = 0.0, lines: [MiddleClickTapRecovery.Action] = [], waits: [Double] = []
    while let w = r.nextWait, t < 5000 {
      let a = r.failed(at: t)
      if a != .none { lines.append(a) }
      guard let next = r.nextWait else { break }
      waits.append(w); t += next
      if t >= 30 && t < 31 { check(r.error(at: t), "error by 30 s") }
    }
    check(lines.first == .logFirst && lines.contains(.giveUp), "first line, then give up: \(lines)")
    check(lines.filter { if case .logStill = $0 { return true } else { return false } }.count <= 10, "few still lines")
    check(r.tries == MiddleClickTapRecovery.maxTries && r.nextWait == nil && r.gaveUp, "gave up after \(MiddleClickTapRecovery.maxTries) tries")
    check(waits.prefix(4) == [2, 2, 4, 8] || waits.prefix(4) == [2, 4, 8, 16], "doubling: \(Array(waits.prefix(6)))")
    check(waits.allSatisfy { $0 <= MiddleClickTapRecovery.retryMax }, "never more than 60 s apart")
    check(r.error(at: t), "error while given up")
    r.reset()
    check(r.nextWait == 2 && !r.error(at: t) && !r.gaveUp, "reset: from the start")
    check(r.failed(at: t) == .logFirst, "a new episode logs once again")
    check(r.installed(at: t + 5) == 5 && !r.error(at: t + 6), "made: all clear")
  }

  test("recovery: a locked screen never counts towards giving up or error") {
    var r = MiddleClickTapRecovery()
    _ = r.failed(at: 0, locked: true)
    for i in 1...100 { _ = r.failed(at: Double(i) * 10, locked: true) }
    check(!r.gaveUp && r.tries == 0 && !r.error(at: 1000.5), "locked 1000 s: not given up, no error")
    _ = r.failed(at: 1010)
    check(!r.error(at: 1020), "unlocked: the 30 s start again")
  }

  test("recovery: timeouts rebuild, then wait longer, then stand down; never a relaunch") {
    var r = MiddleClickTapRecovery()
    check(r.timedOut(at: 0) == .rebuild(after: nil), "one: the usual rebuild")
    check(r.timedOut(at: 200) == .rebuild(after: nil), "another later: the usual rebuild")
    check(r.timedOut(at: 250) == .rebuild(after: nil), "two within 2 minutes: the usual rebuild")
    check(r.timedOut(at: 260) == .rebuild(after: 10), "three within 2 minutes: wait 10 s")
    check(r.timedOut(at: 280) == .rebuild(after: 20), "and again: 20 s")
    var q = MiddleClickTapRecovery()
    var outs: [MiddleClickTapRecovery.Timeout] = []
    for i in 0..<10 { outs.append(q.timedOut(at: Double(i) * 30)) }
    check(outs.last == .standDown && q.stoodDown && q.nextWait == nil && q.error(at: 300), "10 within 10 minutes: stand down: \(outs)")
    q.reset()
    check(q.timedOut(at: 1000) == .rebuild(after: nil) && !q.stoodDown, "reset: normal again")
    let all = ["MiddleClick.swift", "MiddleClickController.swift", "MiddleClickCore.swift", "MiddleClickLog.swift", "MiddleClickMachine.swift",
               "MiddleClickPanelHost.swift", "MiddleClickRecovery.swift", "MiddleClickTap.swift", "MiddleClickWindows.swift"]
      .map { src("Sources/\($0)") }.joined()
    check(!all.isEmpty, "sources read")
    for bad in ["openApplication", "NSApp.terminate", "exit(", "SelfRestart", "createsNewApplicationInstance", "--replaces", "Process()",
                "AXIsProcessTrustedWithOptions", "kAXTrustedCheckOptionPrompt", "com.cincee.ps.middleclick.ask", "killall", "pkill", "tccutil",
                "SMAppService.mainApp", ".register()"] {
      check(!all.contains(bad), "no \(bad) anywhere in the middle click sources")
    }
  }

  // MARK: Delivery: 1Password and Signal, focus, verified releases

  test("delivery rule: golden rule, unknown context, focus, window") {
    let p = MiddleClickPress(id: 1, window: 10, owner: 200, front: 300)
    check(Core.mayDeliver(p, protectedFront: false, front: 300, browserOwner: 200), "same front, same browser window")
    check(Core.mayDeliver(p, protectedFront: false, front: 200, browserOwner: 200), "the browser itself came forward (our replay)")
    check(!Core.mayDeliver(p, protectedFront: true, front: 300, browserOwner: 200), "1Password or Signal in front: never")
    check(!Core.mayDeliver(p, protectedFront: false, front: 400, browserOwner: 200), "focus moved to another app: no")
    check(!Core.mayDeliver(p, protectedFront: false, front: 300, browserOwner: nil), "the window is no longer an eligible browser window: no")
    check(!Core.mayDeliver(p, protectedFront: false, front: 300, browserOwner: 201), "another process owns it now: no")
    check(!Core.mayDeliver(nil, protectedFront: false, front: 300, browserOwner: 200), "no press context: no")
    check(!Core.mayDeliver(p, protectedFront: false, front: 0, browserOwner: 200), "unknown front now: no")
    check(!Core.mayDeliver(MiddleClickPress(id: 1, window: 10, owner: 200, front: 0), protectedFront: false, front: 300, browserOwner: 200), "unknown front at the press: no")
  }

  test("release check: the very same browser process, or nothing") {
    let a = MiddleClickProcess(pid: 200, bundleID: "com.brave.Browser", launched: 1000)
    check(Core.sameProcess(a, now: a, terminated: false), "same")
    check(!Core.sameProcess(a, now: MiddleClickProcess(pid: 200, bundleID: "com.brave.Browser", launched: 2000), terminated: false), "reused pid (another launch)")
    check(!Core.sameProcess(a, now: MiddleClickProcess(pid: 200, bundleID: "com.other", launched: 1000), terminated: false), "reused pid (another app)")
    check(!Core.sameProcess(MiddleClickProcess(pid: 200, bundleID: "com.brave.Browser", launched: nil), now: a, terminated: false), "no launch date then")
    check(!Core.sameProcess(a, now: MiddleClickProcess(pid: 200, bundleID: "com.brave.Browser", launched: nil), terminated: false), "no launch date now")
    check(!Core.sameProcess(a, now: a, terminated: true), "terminated")
    check(!Core.sameProcess(a, now: nil, terminated: true) && !Core.sameProcess(nil, now: a, terminated: false), "gone, or never known")
  }

  /// The post queue with the real click logic in front of it: what the browser receives, what is released to which pid.
  final class Rig {
    var m = MiddleClickMachine()
    let q = DispatchQueue(label: "test.post")
    var front: Int32 = 300
    var protectedFront = false
    var windowOwner: Int32? = 200
    var got: [String] = []
    var released: [(String, Int32)] = []
    var voids = 0
    var t = 0.0
    var press = MiddleClickPress(id: 1, window: 10, owner: 200, front: 300)
    lazy var poster = MiddleClickPoster<String>(queue: q,
      allowed: { [unowned self] p in Core.mayDeliver(p, protectedFront: self.protectedFront, front: self.front, browserOwner: self.windowOwner) },
      send: { [unowned self] e, _ in self.got.append(e) },
      release: { [unowned self] b, p, _ in self.released.append((b == .left ? "L up" : "M up", p.owner)) },
      onVoid: { [unowned self] _ in self.voids += 1; self.m.abandon() })
    static func role(_ o: MiddleClickMachine.Out, _ cur: String?) -> (String, MiddleClickRole) {
      switch o {
      case .held: return ("L down", .down(.left))
      case .heldUp: return ("L up", .up(.left))
      case .middleDown: return ("M down", .down(.middle))
      case .middleUp, .middleUpSynth: return ("M up", .up(.middle))
      case .middleDrag: return ("M drag", .other)
      case .current: return (cur ?? "?", cur == "L up" ? .up(.left) : cur == "L down" ? .down(.left) : .other)
      }
    }
    /// Feeds one input; posts go to the poster (held still while `hold` is true).
    func send(_ i: MiddleClickMachine.Input, _ cur: String? = nil, dt: Double = 0.01) {
      t += dt
      if case .post(let outs) = m.handle(i, at: t) { poster.post(outs.map { Rig.role($0, cur) }, press: press) }
    }
    func tick(_ at: Double) { t = at; if case .post(let outs) = m.handle(.tick, at: t) { poster.post(outs.map { Rig.role($0, nil) }, press: press) } }
    func flush(down: Bool) { poster.post(m.flush(buttonDown: down).map { Rig.role($0, nil) }, press: press) }
    func held(_ change: () -> Void, _ act: () -> Void) { q.suspend(); act(); change(); q.resume(); _ = poster.drain(timeout: 2) }
    func drain() { _ = poster.drain(timeout: 2) }
  }

  test("delivery: every held or synthesized path, protected front or focus moved before delivery: nothing goes out") {
    typealias Path = (String, (Rig) -> Void)
    let paths: [Path] = [
      ("plain click replay", { r in r.send(.leftDown(x: 0, y: 0)); r.send(.leftUp, "L up") }),
      ("drag replay", { r in r.send(.leftDown(x: 0, y: 0)); r.send(.leftDragged(x: 30, y: 0), "L drag") }),
      ("long press give back", { r in r.send(.leftDown(x: 0, y: 0)); r.tick(1) }),
      ("middle down", { r in r.send(.leftDown(x: 0, y: 0)); r.send(.pressure(stage: 2, pressure: 0.2, transition: 0)) }),
      ("flush while held (button down)", { r in r.send(.leftDown(x: 0, y: 0)); r.flush(down: true) }),
      ("flush while held (button up)", { r in r.send(.leftDown(x: 0, y: 0)); r.flush(down: false) }),
    ]
    for (name, path) in paths {
      for (what, change) in [("protected front", { (r: Rig) in r.protectedFront = true }), ("focus moved", { (r: Rig) in r.front = 999 }),
                             ("window gone", { (r: Rig) in r.windowOwner = nil })] {
        let r = Rig()
        r.held({ change(r) }) { path(r) }
        check(r.got.isEmpty, "\(name), \(what): nothing delivered (\(r.got))")
        check(r.released.isEmpty, "\(name), \(what): nothing to let go, no down went out")
        check(r.voids == 1 && r.m.state == .idle, "\(name), \(what): the press is forgotten")
      }
      let ok = Rig()   // the same path with nothing changed is delivered
      path(ok); ok.drain()
      check(!ok.got.isEmpty, "\(name): delivered when the context holds (\(ok.got))")
    }
  }

  test("delivery: the browser coming forward because of our own replay is fine") {
    let r = Rig()
    r.held({ r.front = 200 }) { r.send(.leftDown(x: 0, y: 0)); r.send(.leftUp, "L up") }
    check(r.got == ["L down", "L up"] && r.voids == 0, "\(r.got)")
  }

  test("delivery: protected front after the middle down: no drag goes out, the middle up goes to the browser's pid only") {
    let r = Rig()
    r.send(.leftDown(x: 0, y: 0)); r.send(.pressure(stage: 2, pressure: 0.2, transition: 0)); r.drain()
    check(r.got == ["M down"], "middle down delivered: \(r.got)")
    r.held({ r.protectedFront = true }) { r.send(.leftDragged(x: 9, y: 9), "L drag"); r.send(.leftUp, "L up") }
    check(r.got == ["M down"], "nothing more into the session: \(r.got)")
    check(r.released.count == 1 && r.released[0].0 == "M up" && r.released[0].1 == 200, "one middle up, to the browser's pid: \(r.released)")
    check(r.m.state == .idle, "forgotten")
  }

  test("delivery: focus moved after a replayed left down: its left up goes to the browser's pid only") {
    let r = Rig()
    r.send(.leftDown(x: 0, y: 0)); r.tick(1); r.drain()   // long press: the held down went out
    check(r.got == ["L down"], "\(r.got)")
    // the replayed down is still in flight, so the next drag lines up behind it (posted); focus moves before it goes
    r.held({ r.front = 999 }) { r.send(.leftDragged(x: 20, y: 0), "L drag"); r.flush(down: false) }
    check(r.got == ["L down"], "nothing more delivered: \(r.got)")
    check(r.released.map { $0.0 } == ["L up"] && r.released.allSatisfy { $0.1 == 200 }, "one left up to pid 200: \(r.released)")
  }

  test("delivery: an abandoned press with no down out posts nothing at all, not even an up") {
    let r = Rig()
    r.held({ r.protectedFront = true }) { r.send(.leftDown(x: 0, y: 0)); r.send(.pressure(stage: 2, pressure: 0.2, transition: 0)) }
    check(r.got.isEmpty && r.released.isEmpty, "\(r.got) \(r.released)")
  }

  test("delivery: events with no press context never go out") {
    var got = 0
    let p = MiddleClickPoster<Int>(queue: DispatchQueue(label: "t2"), allowed: { Core.mayDeliver($0, protectedFront: false, front: 300, browserOwner: 200) },
                                   send: { _, _ in got += 1 })
    p.post([(1, .down(.left)), (2, .up(.left))], press: nil); _ = p.drain(timeout: 2)
    check(got == 0 && p.dropped == 2, "dropped: \(p.dropped)")
  }

  test("stop: the drain waits at most its bound, never hangs") {
    let q = DispatchQueue(label: "t3")
    let p = MiddleClickPoster<Int>(queue: q, allowed: { _ in true }, send: { _, _ in })
    let gate = DispatchSemaphore(value: 0)
    q.async { _ = gate.wait(timeout: .now() + 3) }   // something stuck on the post queue
    let t0 = Date()
    let done = p.drain(timeout: 0.2)
    let took = Date().timeIntervalSince(t0)
    check(!done && took < 0.6, "returned in \(took) s without waiting it out")
    gate.signal()
    check(p.drain(timeout: 2), "a free queue drains")
  }

  // MARK: Gate 2 finding 6: 1Password or Signal comes to the front mid press, nothing live is read

  /// The tap's step aside with mocked input readers: each read made while the gate is closed is a failure.
  /// The same MiddleClickStepAside.run, MiddleClickMachine.stepAside and MiddleClickPoster.cancel the tap uses.
  final class GateRig {
    let mu = NSLock()
    var m = MiddleClickMachine()
    var gate = false   // protectedFront, under mu
    var held = true    // the tap's held event
    let q = DispatchQueue(label: "test.gate.post")
    var got: [String] = []
    var released: [(String, Int32, Double, Double)] = []
    var buttonReads = 0, pointerReads = 0, readsWhileClosed: [String] = []
    var buttonDown = true
    var duringRead: (() -> Void)? = nil
    /// Runs once, in the step aside's gap: after its gate check, before its read, no lock held (a worker paused there).
    var onGap: (() -> Void)? = nil
    /// The tap's admission gate (MiddleClickGate), closed the way MiddleClickTap.setFront closes it.
    let admission = MiddleClickGate()
    var t = 0.0
    var press = MiddleClickPress(id: 7, window: 10, owner: 200, front: 300, ownerID: nil, x: 40, y: 50)
    func closed() -> Bool { mu.lock(); defer { mu.unlock() }; return gate }
    lazy var input = MiddleClickInput(
      leftIsDown: { [unowned self] in
        self.buttonReads += 1
        if self.gate { self.readsWhileClosed.append("button") }   // no lock: the tap may read with mu held
        self.duringRead?()
        return self.buttonDown })   // round 3: there is no pointer reader at all (pointerReads stays 0)
    lazy var poster = MiddleClickPoster<String>(queue: q,
      allowed: { [unowned self] p in Core.mayDeliver(p, protectedFront: self.closed(), front: 300, browserOwner: 200) },
      send: { [unowned self] e, _ in self.got.append(e) },
      release: { [unowned self] b, p, _ in
        self.released.append((b == .left ? "L up" : "M up", p.owner, p.x, p.y))
        middleClickLog("a button of a dropped press was let go in the browser it went to") },   // as the tap would without its quiet check
      onVoid: { [unowned self] _ in
        self.mu.lock(); self.m.abandon(); self.mu.unlock()
        middleClickLog("a held press was dropped at delivery") })
    /// Builds what the tap's make() builds: a synthesized middle up goes to the press location (round 3: no pointer).
    func make(_ o: MiddleClickMachine.Out, _ cur: String?) -> (String, MiddleClickRole) { Rig.role(o, cur) }
    func send(_ i: MiddleClickMachine.Input, _ cur: String? = nil) {
      mu.lock(); defer { mu.unlock() }
      if gate { return }   // the tap's callbacks pass everything untouched once the gate is closed
      t += 0.01
      if case .post(let outs) = m.handle(i, at: t) { poster.post(outs.map { make($0, cur) }, press: press) }
    }
    /// MiddleClickTap.flush, step for step.
    func flush() {
      MiddleClickStepAside.run(lock: mu, gate: admission, closed: { gate || admission.closed },
                               busy: { m.state != .idle || m.inFlight > 0 },
                               read: input.leftIsDown, gap: { if let g = onGap { onGap = nil; g() } }) { down in
        switch m.stepAside(buttonDown: down) {
        case .giveBack(let outs): poster.post(outs.map { make($0, nil) }, press: press)
        case .cancel(let buttons): held = false; poster.cancel(press, release: buttons)
        }
      }
    }
    /// MiddleClickTap.setFront(protected: true): the gate closes (its flag set inside the admission gate), then the
    /// step aside.
    func closeGate(_ inside: () -> Void = {}) { admission.set(closed: true) { inside(); mu.lock(); gate = true; mu.unlock() } }
    func protectedComesForward() { closeGate(); flush() }
    func drain() { _ = poster.drain(timeout: 2) }
  }

  test("gate 2: held press, 1Password or Signal comes forward: abandoned, no button or pointer read, nothing out") {
    let r = GateRig()
    r.send(.leftDown(x: 40, y: 50)); r.drain()
    check(r.m.state == .holding, "held")
    r.protectedComesForward(); r.drain()
    check(r.buttonReads == 0 && r.pointerReads == 0 && r.readsWhileClosed.isEmpty, "no live input read: button \(r.buttonReads), pointer \(r.pointerReads)")
    check(r.got.isEmpty && r.released.isEmpty, "nothing delivered, nothing to let go: \(r.got) \(r.released)")
    check(r.m.state == .idle && !r.held, "the press is forgotten")
    r.send(.leftUp, "L up"); r.drain()
    check(r.got.isEmpty, "the real up passes untouched, nothing posted: \(r.got)")
  }

  test("gate 2: converted press, 1Password or Signal comes forward: the middle up goes to the browser's pid at the press location") {
    let r = GateRig()
    r.send(.leftDown(x: 40, y: 50)); r.send(.pressure(stage: 2, pressure: 0.2, transition: 0)); r.drain()
    check(r.got == ["M down"] && r.m.state == .middle, "middle down delivered: \(r.got)")
    r.protectedComesForward(); r.drain()
    check(r.buttonReads == 0 && r.pointerReads == 0 && r.readsWhileClosed.isEmpty, "no live input read: \(r.readsWhileClosed)")
    check(r.got == ["M down"], "nothing more into the session: \(r.got)")
    check(r.released.count == 1 && r.released[0].0 == "M up" && r.released[0].1 == 200 && r.released[0].2 == 40 && r.released[0].3 == 50,
          "one middle up, to pid 200, at the press location (40, 50), not the pointer: \(r.released)")
    check(r.m.state == .idle && !r.held, "the press is forgotten")
    r.send(.leftDragged(x: 70, y: 70), "L drag"); r.send(.leftUp, "L up"); r.drain()
    check(r.got == ["M down"] && r.released.count == 1, "nothing after: \(r.got) \(r.released)")
  }

  test("gate 2: converted press with its middle down still queued: cancelled, nothing out, nothing to let go") {
    let r = GateRig()
    r.q.suspend()
    r.send(.leftDown(x: 40, y: 50)); r.send(.pressure(stage: 2, pressure: 0.2, transition: 0))
    r.protectedComesForward()
    r.q.resume(); r.drain()
    check(r.buttonReads == 0 && r.pointerReads == 0, "no live input read")
    check(r.got.isEmpty && r.released.isEmpty, "the queued middle down never goes out, no up for it: \(r.got) \(r.released)")
    check(r.poster.dropped == 1 && r.m.state == .idle, "dropped: \(r.poster.dropped)")
  }

  test("gate 2: queued events of a cancelled press stay dropped even if the front changes back before their turn") {
    let r = GateRig()
    r.q.suspend()
    r.send(.leftDown(x: 40, y: 50)); r.send(.leftUp, "L up")   // a plain click replay, queued
    r.protectedComesForward()
    r.mu.lock(); r.gate = false; r.mu.unlock()                  // back to the browser before the queue runs
    r.q.resume(); r.drain()
    check(r.got.isEmpty, "the cancelled press's replay never goes out: \(r.got)")
  }

  test("gate 2 round 2: 1Password or Signal comes forward during a read: closing waits for it, then the reading is thrown away") {
    let r = GateRig()
    r.send(.leftDown(x: 40, y: 50)); r.send(.pressure(stage: 2, pressure: 0.2, transition: 0)); r.drain()
    var order: [String] = []
    let olock = NSLock()
    func note(_ s: String) { olock.lock(); order.append(s); olock.unlock() }
    let closerDone = DispatchSemaphore(value: 0)
    r.duringRead = {   // the activation observer on another thread, while the read is in progress
      Thread { r.closeGate { note("gate closed") }; closerDone.signal() }.start()
      let until = Date().addingTimeInterval(3)
      while !r.admission.closed && Date() < until { Thread.sleep(forTimeInterval: 0.005) }   // closing has begun
      Thread.sleep(forTimeInterval: 0.1)   // the closer has every chance to finish now; the read in progress holds it
      note("read finished")
    }
    r.flush(); r.drain()
    check(closerDone.wait(timeout: .now() + 3) == .success, "the closer finished")
    check(order == ["read finished", "gate closed"], "the gate closed only after the read let in before it ended: \(order)")
    check(r.buttonReads == 1 && r.readsWhileClosed.isEmpty, "read once, while open")
    check(r.pointerReads == 0, "no pointer read for a synthesized up")
    check(r.got == ["M down"] && r.released.count == 1 && r.released[0].2 == 40 && r.released[0].3 == 50, "cancelled, let go at the press location: \(r.got) \(r.released)")
  }

  test("gate 2 round 2: a step aside paused before its read, resumed after the gate closed, reads nothing") {
    for converted in [false, true] {
      let r = GateRig()
      r.send(.leftDown(x: 40, y: 50))
      if converted { r.send(.pressure(stage: 2, pressure: 0.2, transition: 0)) }
      r.drain()
      let closerDone = DispatchSemaphore(value: 0)
      // The ordinary flush (a tap pause, quit, switched off) checked the gate (open) and let its lock go; it pauses
      // there while the activation observer closes the gate on another thread; then it resumes.
      r.onGap = {
        Thread { r.closeGate(); closerDone.signal() }.start()
        _ = closerDone.wait(timeout: .now() + 3)   // the gate is closed and its flag flipped
        closerDone.signal()
      }
      let worker = DispatchSemaphore(value: 0)
      Thread { r.flush(); worker.signal() }.start()
      check(worker.wait(timeout: .now() + 3) == .success && closerDone.wait(timeout: .now() + 3) == .success, "no deadlock")
      r.drain()
      let what = converted ? "converted" : "held"
      check(r.buttonReads == 0 && r.pointerReads == 0 && r.readsWhileClosed.isEmpty, "\(what): no button or pointer read after the gate closed (\(r.buttonReads), \(r.pointerReads))")
      check(r.m.state == .idle && !r.held, "\(what): the press is abandoned")
      check(converted ? (r.got == ["M down"] && r.released.count == 1 && r.released[0].2 == 40) : (r.got.isEmpty && r.released.isEmpty),
            "\(what): nothing into the session; a middle down let go at the press location: \(r.got) \(r.released)")
    }
  }

  test("gate 2 round 2: the admission gate: a reader let in holds closing off; once closed, a resumed reader reads nothing") {
    let g = MiddleClickGate()
    var reads = 0
    let go = DispatchSemaphore(value: 0), done = DispatchSemaphore(value: 0)
    // A tap thread paused just before reading an event's fields or converting a pressure event.
    Thread { _ = go.wait(timeout: .now() + 3); let v = g.admit { () -> Int in reads += 1; return 1 }; check(v == nil, "closed: nil"); done.signal() }.start()
    g.set(closed: true) {}
    go.signal()
    check(done.wait(timeout: .now() + 3) == .success && reads == 0, "the resumed reader read nothing: \(reads)")
    g.set(closed: false) {}
    check(g.admit { 5 } == 5, "open again: read")
  }

  test("gate 2 round 2: a window refresh queued before 1Password or Signal came forward lists no windows") {
    let q = DispatchQueue(label: "test.windows")
    var lists = 0
    let w = MiddleClickWindows(queue: q, list: { lists += 1; return [] })
    q.suspend()
    w.refresh()                    // queued while the gate was open
    w.setProtectedFront(true)      // the gate closes before it runs
    q.resume(); q.sync {}
    check(lists == 0, "the queued refresh listed nothing: \(lists)")
    w.refresh(); q.sync {}
    check(lists == 0, "no refresh while closed")
    w.setProtectedFront(false)
    w.refresh(); q.sync {}
    check(lists == 1, "open again: one listing (the dropped refresh did not leave one pending): \(lists)")
  }

  test("gate 2 round 2: closing waits for a window listing already under way") {
    let q = DispatchQueue(label: "test.windows2")
    var order: [String] = []
    let olock = NSLock()
    func note(_ s: String) { olock.lock(); order.append(s); olock.unlock() }
    let entered = DispatchSemaphore(value: 0)
    let w = MiddleClickWindows(queue: q, list: { entered.signal(); Thread.sleep(forTimeInterval: 0.15); note("listed"); return [] })
    w.refresh()
    check(entered.wait(timeout: .now() + 3) == .success, "listing started")
    w.setProtectedFront(true); note("closed")
    q.sync {}
    check(order == ["listed", "closed"], "closing returned only after the listing: \(order)")
  }

  test("gate 2 round 2 finding 6: with 1Password or Signal in front the middle click log emits nothing") {
    var lines: [String] = []
    let lk = NSLock()
    MiddleClickLog.sink = { s in lk.lock(); lines.append(s); lk.unlock() }
    defer { MiddleClickLog.sink = nil; MiddleClickLog.setQuiet(false) }
    // The quiet switch MiddleClickTap.setFront flips inside the gate, then the protected step aside of a converted
    // press, its cancelled middle up and a void, as the tap logs them.
    let r = GateRig()
    r.send(.leftDown(x: 40, y: 50)); r.send(.pressure(stage: 2, pressure: 0.2, transition: 0)); r.drain()
    MiddleClickLog.setQuiet(true)
    middleClickLog("anything at all while it is in front")
    r.protectedComesForward(); r.drain()
    let w = MiddleClickWindows(queue: DispatchQueue(label: "test.windows3"), list: { [] })
    w.setProtectedFront(true); w.refresh()
    _ = MiddleClickLog.flush(timeout: 1)
    check(lines.isEmpty, "silent: \(lines)")
    MiddleClickLog.setQuiet(false)
    middleClickLog("back in a browser")
    check(lines == ["back in a browser"], "the sink is the production path: \(lines)")
  }

  test("gate 2 round 2 audit: every live read in the tap is admitted by the gate; no protected transition is logged") {
    let tap = src("Sources/MiddleClickTap.swift")
    let sf = section(tap, "func setFront(pid: Int32, protected p: Bool) {", "func setWanted(")
    check(sf.contains("let was: Bool = gate.set(closed: p) {") && before(sf, "MiddleClickLog.setQuiet(p)", "protectedFront = p")
          && before(sf, "gate.set(closed: p)", "if p { flush() }"), "setFront(): the flags flip inside the gate, the log goes quiet first")
    let h = section(tap, "private func handle(_ type: CGEventType, _ e: CGEvent) -> Unmanaged<CGEvent>? {", "private func pressure(")
    let adm = section(h, "guard let snap = gate.admit(", "}) else { return Unmanaged.passUnretained(e) }")
    check(adm.contains("e.getIntegerValueField(.eventSourceUserData)") && adm.contains("input(type, e)"), "handle(): event fields read inside admit")
    check(h.components(separatedBy: "input(type, e)").count == 2 && h.components(separatedBy: "getIntegerValueField(.eventSourceUserData)").count == 2,
          "no other unlocked event read in handle()")
    check(before(h, "getDoubleValueField", "if shut || now - beat > 1.5") && before(h, "e.copy()", "if shut || now - beat > 1.5")
          && tap.contains("private var shut: Bool { protectedFront || gate.closed }"),
          "round 3: no event read under the lock at all, every one is in the admitted snapshot")
    let pr = section(tap, "private func pressure(_ type: CGEventType, _ e: CGEvent) {", "private func holdTimer(")
    check(pr.contains("guard want, let found = gate.admit({ input(type, e) }) ?? nil else { return }") && pr.components(separatedBy: "input(type, e)").count == 2,
          "pressure(): the conversion inside admit")
    let fl = section(tap, "private func flush() {", "static let liveInput")
    check(fl.contains("MiddleClickStepAside.run(lock: mu, gate: gate,") && !fl.contains("gap:"), "flush(): the button read admitted by the gate, no test pause")
    check(!fl.contains("middleClickLog"), "flush(): no line when 1Password or Signal comes forward mid press")
    let rel = section(tap, "private func release(", "private func voided(")
    check(rel.contains("let quiet = quietFor(p)") && rel.components(separatedBy: "middleClickLog(").count == 4
          && rel.components(separatedBy: "if !quiet { middleClickLog(").count == 4, "release(): logs only when not a protected drop")
    let vo = section(tap, "private func voided(", "struct MiddleClickPressLog")
    check(vo.contains("if !quietFor(p) { middleClickLog(") && vo.components(separatedBy: "middleClickLog(").count == 2, "voided(): the same")
    let core = src("Sources/MiddleClickCore.swift")
    check(section(core, "static func run(lock: NSLock, gate: MiddleClickGate", "\n  }\n").contains("let down: Bool? = shut ? nil : gate.admit(read)"), "run(): the read only through admit")
    let win = src("Sources/MiddleClickWindows.swift")
    check(section(win, "private func load() {", "var seenApps").contains("guard let list = admitted(self.list) else")
          && section(win, "private func load() {", "var seenApps").contains("func admitted<T>(_ read: () -> T) -> T? { gate.admit {"), "load(): the listing admitted at its start")
    check(win.components(separatedBy: "CGWindowListCopyWindowInfo(").count == 2 && section(win, "static func systemList()", "/// Brave").contains("CGWindowListCopyWindowInfo("),
          "the window list is made only through systemList")
    check(win.contains("func setProtectedFront(_ p: Bool) { gate.set(closed: p) {"), "setProtectedFront(): closes the listing gate")
    let log = src("Sources/MiddleClickLog.swift")
    check(before(section(log, "fileprivate static func write(", "q.async"), "guard !quiet, !MiddleClickGate.protected.value else { return }", "if let sink"),
          "the log checks quiet (and, round 4, Protected's own closure) first")
  }

  test("gate 2: gate open, the step aside is unchanged (button read once, held click given back)") {
    let r = GateRig()
    r.send(.leftDown(x: 40, y: 50)); r.buttonDown = false
    r.flush(); r.drain()
    check(r.buttonReads == 1 && r.got == ["L down", "L up"] && r.released.isEmpty, "\(r.buttonReads) \(r.got)")
    let s = GateRig()
    s.send(.leftDown(x: 40, y: 50)); s.send(.pressure(stage: 2, pressure: 0.2, transition: 0))
    s.flush(); s.drain()
    check(s.got == ["M down", "M up"] && s.pointerReads == 0, "a middle press gets its synthesized up with the gate open, from the press location: \(s.got)")
    let idle = GateRig(); idle.flush(); idle.protectedComesForward()
    check(idle.buttonReads == 0 && idle.pointerReads == 0, "nothing in progress: nothing read")
  }

  test("gate 2 audit: the tap steps aside through the same gated path and reads nothing live after the gate closes") {
    let tap = src("Sources/MiddleClickTap.swift")
    let fl = section(tap, "private func flush() {", "static let liveInput")
    check(fl.contains("MiddleClickStepAside.run(lock: mu, gate: gate, closed: { shut }") && fl.contains("read: input.leftIsDown")
          && fl.contains("m.stepAside(buttonDown: down)") && fl.contains("poster.cancel(p, release: buttons)"), "flush(): the gated step aside")
    check(!fl.contains("buttonState") && !fl.contains("CGEvent(source"), "flush() reads nothing live itself")
    let live = section(tap, "static let liveInput", "private func input(")
    check(tap.components(separatedBy: "buttonState(").count == 2 && live.contains("buttonState("), "the button state is read only through liveInput")
    check(!tap.contains("CGEvent(source: nil)") && !tap.contains("pointer()") && !live.contains("pointer"), "the pointer is never read (round 3, finding 4)")
    let sf = section(tap, "func setFront(pid: Int32, protected p: Bool) {", "func setWanted(")
    check(before(sf, "protectedFront = p", "if p { flush() }"), "setFront(): the gate closes before the step aside")
    let rel = section(tap, "private func release(", "private func voided(")
    check(rel.contains("MiddleClickTap.retyped(down.ev,") && !rel.contains("input.") && !rel.contains("CGEvent(source") && !rel.contains("CGEvent(mouseEventSource"),
          "releases from the sent down (at the press location), nothing live read, nothing made from a point")
    let h = section(tap, "private func handle(_ type: CGEventType, _ e: CGEvent) -> Unmanaged<CGEvent>? {", "private func pressure(")
    check(h.contains("if case .leftDown(let x, let y, _) = input, m.state == .holding {") && h.contains("x: x, y: y)"), "the press keeps where it went in (from the snapshot)")
  }

  test("gate 2 finding 10: quitting never waits on a stalled middle click log beyond the 200 ms budget") {
    let gate = DispatchSemaphore(value: 0)
    MiddleClickLog.q.async { _ = gate.wait(timeout: .now() + 3) }   // a stalled file write on the log queue
    let t0 = Date()
    let done = MiddleClickLog.flush(timeout: 0.2)
    let took = Date().timeIntervalSince(t0)
    check(!done && took < 0.6, "returned in \(took) s without waiting it out")
    let t1 = Date()
    check(!MiddleClickLog.flush(timeout: -0.1) && Date().timeIntervalSince(t1) < 0.1, "no budget left: no wait at all")
    gate.signal()
    check(MiddleClickLog.flush(timeout: 2), "a free log queue flushes")
    let stop = section(src("Sources/MiddleClick.swift"), "func stop() {", "\n  }")
    check(stop.contains("MiddleClickLog.flush(timeout: 0.2 - (ProcessInfo.processInfo.systemUptime - start))") && before(stop, "let start", "shutdown()"),
          "stop(): the log gets only what the posts left of the 200 ms")
    check(!src("Sources/MiddleClickLog.swift").contains("q.sync"), "the log is never waited on without a bound")
  }

  // MARK: Gate 2 round 3

  test("gate 2 round 3 finding 3: through MiddleClickTap.setFront, a tap read held and a window refresh queued: the refresh lists nothing") {
    let q = DispatchQueue(label: "test.r3.windows")
    var lists = 0
    let w = MiddleClickWindows(queue: q, list: { lists += 1; return [] })
    let tap = MiddleClickTap(windows: w)
    defer { tap.setFront(pid: 1, protected: false); MiddleClickLog.setQuiet(false) }
    let inRead = DispatchSemaphore(value: 0), letGo = DispatchSemaphore(value: 0), readDone = DispatchSemaphore(value: 0)
    Thread { _ = tap.gate.admit { inRead.signal(); _ = letGo.wait(timeout: .now() + 5) }; readDone.signal() }.start()   // a tap read in progress
    check(inRead.wait(timeout: .now() + 3) == .success, "the tap read is in")
    q.suspend()
    w.refresh()                                                    // a refresh queued before the activation
    let fronted = DispatchSemaphore(value: 0)
    Thread { tap.setFront(pid: 4242, protected: true); fronted.signal() }.start()   // Signal comes to the front
    let until = Date().addingTimeInterval(3)
    while !w.closedState.value && Date() < until { Thread.sleep(forTimeInterval: 0.005) }
    check(fronted.wait(timeout: .now() + 0.1) == .timedOut, "setFront is still waiting for the tap read")
    q.resume(); q.sync {}                                          // the queued refresh runs while it waits
    check(lists == 0, "the queued refresh listed no windows: \(lists)")
    letGo.signal()
    check(fronted.wait(timeout: .now() + 3) == .success && readDone.wait(timeout: .now() + 3) == .success, "setFront finished after the read")
    check(tap.gate.state === w.closedState && MiddleClickTap.shared.gate.state === MiddleClickWindows.shared.closedState
          && MiddleClickWindows.shared.closedState === MiddleClickGate.protected, "one shared closed state in Master")
  }

  test("gate 2 round 3 finding 6: the launch date is asked only for an app already identified as a browser") {
    var calls = 0
    func launched() -> Double? { calls += 1; return 7 }
    for id in ["com.1password.1password", "com.agilebits.onepassword7", "org.whispersystems.signal-desktop", "com.apple.finder", nil] as [String?] {
      let a = MiddleClickWindows.appInfo(bundleID: id, launched: launched())
      check(a.launched == nil, "\(id ?? "no id"): no launch date kept")
    }
    check(calls == 0, "never asked for 1Password, Signal, another app or an unknown one: \(calls)")
    let b = MiddleClickWindows.appInfo(bundleID: "com.brave.Browser", launched: launched())
    check(calls == 1 && b.launched == 7 && b.kind == .browser, "asked once for a browser: \(calls)")
    let win = src("Sources/MiddleClickWindows.swift")
    check(win.contains("static func appInfo(bundleID id: String?, launched: @autoclosure () -> Double? = nil) -> App {")
          && before(section(win, "static func appInfo(bundleID id: String?", "static func appInfo(_ h: MiddleClickHandle?)"), "if Protected.matches(id) { return", "launched()")
          && section(win, "static func appInfo(_ h: MiddleClickHandle?) -> App {", "\n  }").contains("appInfo(bundleID: h?.bundleID(), launched: h?.launched())"),
          "the pid path passes the date unevaluated; the protected check comes first")
  }

  test("gate 2 round 3 finding 5: a post paused between its decision and its send while 1Password or Signal comes forward: nothing is sent") {
    let gate = MiddleClickGate()
    let q = DispatchQueue(label: "test.r3.post")
    var sent: [String] = [], released: [(String, Int32)] = [], voids = 0, order: [String] = []
    let lk = NSLock()
    func note(_ s: String) { lk.lock(); order.append(s); lk.unlock() }
    var pauseOnce = true
    let closerDone = DispatchSemaphore(value: 0)
    let press = MiddleClickPress(id: 9, window: 10, owner: 200, front: 300, ownerID: nil, x: 40, y: 50)
    let poster = MiddleClickPoster<String>(queue: q,
      allowed: { p in Core.mayDeliver(p, protectedFront: gate.closed, front: 300, browserOwner: 200) },   // the decision: all clear
      send: { e, _ in sent.append(e); note("sent \(e)") },
      release: { b, p, _ in released.append((b == .left ? "L up" : "M up", p.owner)) },
      onVoid: { _ in voids += 1 },
      gate: gate,
      gap: {
        guard pauseOnce else { return }
        pauseOnce = false
        // The queue passed its focus check and is suspended; the activation observer starts closing the gate.
        Thread { gate.set(closed: true) { note("gate closed") }; closerDone.signal() }.start()
        let until = Date().addingTimeInterval(3)
        while !gate.closed && Date() < until { Thread.sleep(forTimeInterval: 0.005) }
        Thread.sleep(forTimeInterval: 0.05)
        note("resumed")
      })
    poster.post([("L down", .down(.left)), ("L up", .up(.left))], press: press)   // a replayed click
    _ = poster.drain(timeout: 3)
    check(closerDone.wait(timeout: .now() + 3) == .success, "the closer finished")
    check(sent.isEmpty, "nothing reached the session: \(sent)")
    check(order == ["resumed", "gate closed"], "closing waited for the admitted step, which then sent nothing: \(order)")
    check(voids == 1 && released.isEmpty && poster.dropped == 2, "the press is void; no down went out, so nothing to let go")
    poster.post([("M down", .down(.middle))], press: MiddleClickPress(id: 10, window: 10, owner: 200, front: 300, ownerID: nil))
    _ = poster.drain(timeout: 3)
    check(sent.isEmpty, "once closed, no post is admitted at all: \(sent)")
    gate.set(closed: false) {}
    poster.post([("L down", .down(.left))], press: MiddleClickPress(id: 11, window: 10, owner: 200, front: 300, ownerID: nil))
    _ = poster.drain(timeout: 3)
    check(sent == ["L down"], "open again: delivered as before: \(sent)")
  }

  test("gate 2 round 3 finding 5 audit: the tap delivers through the admitted step, verified as the press's own browser") {
    let tap = src("Sources/MiddleClickTap.swift")
    check(tap.contains("onVoid: { [unowned self] p in self.voided(p) },\n    gate: deliveryGate)")
          && tap.contains("deliveryGate = MiddleClickGate(state: windows.closedState)"), "the tap's poster is built with a gate on the shared closed state (round 4: its own lock)")
    let md = section(tap, "func mayDeliver(_ p: MiddleClickPress?) -> Bool {", "private func sameBrowser(")
    check(md.contains("MiddleClickCore.mayDeliver(p, protectedFront: prot, front: front, browserOwner: owner), let p else { return false }")
          && md.contains("return sameBrowser(p)"), "the decision includes the browser's identity (pid, bundle id, launch time)")
    check(tap.contains("send: { [unowned self] o, p in o.ev.postToPid(pid_t(p.owner)); self.delivered(); self.noteDelivery(o, p) },") && !tap.contains(".post(tap:"),
          "round 4 (finding 1): replays go only to the press's verified browser pid, never to the session")
    let core = src("Sources/MiddleClickCore.swift")
    let dl = section(core, "private func deliver(_ e: E, _ press: MiddleClickPress?) -> Bool {", "\n  }\n")
    check(before(dl, "self.allowed(press)", "self.gap()") && before(dl, "self.gap()", "guard self.gate?.closed != true, !self.cancelled(press)")
          && before(dl, "guard self.gate?.closed != true", "self.send(e, p)") && dl.contains("return gate.admit(step) ?? false"),
          "decide, recheck closing and cancellation, then send, all in one admission")
  }

  test("gate 2 round 3 finding 4 audit: synthesized events from the saved press only; the event is read only in the snapshot") {
    let tap = src("Sources/MiddleClickTap.swift")
    func h0(_ t: String) -> String { section(t, "private func handle(_ type: CGEventType, _ e: CGEvent) -> Unmanaged<CGEvent>? {", "private struct Snapshot") }
    let mk = section(tap, "private func make(_ o: MiddleClickMachine.Out, from current: CGEvent?, press p: MiddleClickPress?)", "private func toMiddle(")
    check(mk.contains("let pressAt = p.map { CGPoint(x: $0.x, y: $0.y) }") && before(section(mk, "case .middleUpSynth:", "\n  }\n"), "downOf(p)", "guard let at = pressAt else { return nil }")
          && section(mk, "case .middleDown:", "case .middleDrag").contains("guard let own = downOf(p), let ev = MiddleClickTap.retyped(own, .otherMouseDown) else {")
          && !section(mk, "case .middleDown:", "case .middleDrag").contains("current"), "middle down and synthesized up: the saved press only (its kept down, its location)")
    check(h0(tap).contains("if let d = held { keepTemplate(d) }") && h0(tap).contains("held = copy.copy()"), "1.92: the kept left down of a press is the snapshot's copy, never the live event")
    check(!tap.contains("pointerNow") && !tap.contains("input.pointer"), "no pointer read left")
    let h = section(tap, "private func handle(_ type: CGEventType, _ e: CGEvent) -> Unmanaged<CGEvent>? {", "private struct Snapshot")
    let after = h.components(separatedBy: "}) else { return Unmanaged.passUnretained(e) }").last ?? ""
    for read in ["e.get", "e.copy()", "e.location", "post(outs, e,"] { check(!after.contains(read), "handle(): no \(read) after the snapshot") }
    let snap = section(h, "guard let snap = gate.admit(", "}) else { return Unmanaged.passUnretained(e) }")
    check(snap.contains("e.getDoubleValueField(.mouseEventPressure)") && snap.contains("copy: e.copy()") && snap.contains("input(type, e)"), "the snapshot takes them")
    check(h.contains("held = copy.copy()") && h.contains("x: x, y: y)") && h.contains("post(outs, copy, before: before, press: prior)"), "held, the press location and replays come from the snapshot")
  }

  // MARK: Gate 2 round 4

  test("gate 2 round 4 finding 1: 1Password or Signal comes forward at the final send boundary: the event reaches only the press's own browser") {
    // An in-memory recipient: an event posted to a pid lands in that pid's queue; a session post would land in the app
    // in front at that moment. The poster is the tap's (MiddleClickPoster with the tap's delivery gate), the tap's send is
    // postToPid(p.owner) (audited below and in the finding 5 audit), and the real MiddleClickTap.setFront closes the gate.
    let w = MiddleClickWindows(queue: DispatchQueue(label: "test.r4.f1.windows"), list: { [] })
    let tap = MiddleClickTap(windows: w)
    tap.setFront(pid: 300, protected: false)
    defer { tap.setFront(pid: 300, protected: false); MiddleClickLog.setQuiet(false) }
    let brave = MiddleClickProcess(pid: 200, bundleID: "com.brave.Browser", launched: 1000)
    let press = MiddleClickPress(id: 21, window: 10, owner: 200, front: 300, ownerID: brave, x: 40, y: 50)
    for session in [false, true] {   // true: the round 3 wiring (a session post), to show the boundary is real
      var front: Int32 = 300
      var inbox: [Int32: [String]] = [:]
      var voids = 0, fired = false, closedInTime = false
      var poster: MiddleClickPoster<String>!
      poster = MiddleClickPoster<String>(queue: DispatchQueue(label: "test.r4.f1.post"),
        allowed: { p in Core.mayDeliver(p, protectedFront: tap.deliveryGate.closed, front: front, browserOwner: 200) },
        send: { e, p in
          if !fired {   // every check has passed; right at the send, Signal comes forward and the press is cancelled
            fired = true
            front = 4242
            let done = DispatchSemaphore(value: 0)
            Thread { tap.setFront(pid: 4242, protected: true); done.signal() }.start()
            closedInTime = done.wait(timeout: .now() + 2) == .success   // the observer never waits for a delivery
            poster.cancel(p, release: [.left])                           // as the tap's flush cancels a held press
          }
          inbox[session ? front : p.owner, default: []].append(e)        // the tap: ev.postToPid(pid_t(p.owner))
        },
        release: { b, p, _ in inbox[p.owner, default: []].append(b == .left ? "L up (release)" : "M up (release)") },
        onVoid: { _ in voids += 1 },
        gate: tap.deliveryGate)
      poster.post([("L down", .down(.left)), ("L up", .up(.left))], press: press)   // a replayed click
      _ = poster.drain(timeout: 3)
      check(closedInTime, "session \(session): the activation observer finished during the send")
      if session {
        check(inbox[4242] == ["L down"], "the round 3 session post would have reached the app in front: \(inbox)")
        tap.setFront(pid: 300, protected: false)
        continue
      }
      check(inbox[4242] == nil, "nothing reached 1Password or Signal: \(inbox)")
      check(inbox[200] == ["L down", "L up (release)"], "the down went to the verified browser, its up let go there: \(inbox)")
      check(voids == 1 && poster.dropped == 1, "the rest of the press was cancelled at the boundary: \(voids) \(poster.dropped)")
      tap.setFront(pid: 300, protected: false)
    }
    let tapSrc = src("Sources/MiddleClickTap.swift"), core = src("Sources/MiddleClickCore.swift")
    check(tapSrc.contains("send: { [unowned self] o, p in o.ev.postToPid(pid_t(p.owner)); self.delivered(); self.noteDelivery(o, p) },") && !tapSrc.contains(".post(tap:")
          && tapSrc.components(separatedBy: "postToPid(").count == 3, "the tap posts only to the press's browser pid (send and release), never to the session")
    let dl = section(core, "private func deliver(_ e: E, _ press: MiddleClickPress?) -> Bool {", "\n  }\n")
    check(dl.contains("guard let p = press, !self.cancelled(press), self.allowed(press) else { return false }") && dl.contains("self.send(e, p)"),
          "the poster sends only with the press that was just allowed")
  }

  test("gate 2 round 4 finding 2: Protected's own transition closes the middle click before any subscriber and before MiddleClick's observer") {
    var lines: [String] = []
    let lk = NSLock()
    MiddleClickLog.sink = { s in lk.lock(); lines.append(s); lk.unlock() }
    var lists = 0
    let wq = DispatchQueue(label: "test.r4.f2.windows")
    let w = MiddleClickWindows(queue: wq, list: { lists += 1; return [] }, closed: MiddleClickGate.protected, identity: { _ in nil })
    let tap = MiddleClickTap(windows: w)
    let old = Protected.onChange
    Protected.onChange = nil
    Protected.set("com.brave.Browser"); tap.setFront(pid: 300, protected: false)
    defer {
      Protected.onChange = nil
      Protected.set("com.brave.Browser"); tap.setFront(pid: 300, protected: false)
      Protected.onChange = old; MiddleClickLog.sink = nil; MiddleClickLog.setQuiet(false)
    }
    check(!MiddleClickGate.protected.value, "a browser in front: open")
    var seen: [String: Bool] = [:]
    Protected.onChange = {
      // main.swift's subscribers run here, before MiddleClick's own observer has called setFront.
      seen["closed"] = MiddleClickGate.protected.value
      seen["tap read refused"] = tap.gate.admit { true } == nil
      seen["delivery refused"] = tap.deliveryGate.admit { true } == nil
      w.refresh(); wq.sync {}                   // a background refresh in this very moment
      middleClickLog("a line in this moment")   // and a log line
    }
    Protected.set("org.whispersystems.signal-desktop")   // the production transition, as the activation observer calls it
    check(seen == ["closed": true, "tap read refused": true, "delivery refused": true], "inside the first subscriber: \(seen)")
    check(lists == 0, "the refresh listed no windows: \(lists)")
    _ = MiddleClickLog.flush(timeout: 1)
    check(lines.isEmpty, "the log was silent from the first moment: \(lines)")
    tap.setFront(pid: 4242, protected: true)   // MiddleClick's observer, later: harmless
    w.refresh(); wq.sync {}
    check(MiddleClickGate.protected.value && lists == 0, "still closed after the second path")
    Protected.onChange = nil
    Protected.set("com.brave.Browser"); tap.setFront(pid: 300, protected: false)
    check(!MiddleClickGate.protected.value, "open again with a browser in front")
    Protected.set("com.1password.1password")   // start() initializes through this same transition
    check(MiddleClickGate.protected.value, "1Password in front at the start: closed")
    let p = src("Sources/Protected.swift")
    let st = section(p, "static func start() {", "\n  }")
    check(before(st, "set(NSWorkspace.shared.frontmostApplication?.bundleIdentifier)", "addObserver") && st.contains("{ n in\n      set("),
          "start() and the observer both go through set()")
    let sb = section(p, "static func set(_ id: String?) {", "\n  }")
    check(before(sb, "closure.set(f)", "guard f != front") && before(sb, "closure.set(f)", "onChange?()"), "set(): the closure is published before anything else")
    check(MiddleClickGate.protected === Protected.closure && MiddleClickWindows.shared.closedState === Protected.closure
          && MiddleClickTap.shared.gate.state === Protected.closure && MiddleClickTap.shared.deliveryGate.state === Protected.closure,
          "Master's tap, its deliveries, its window list and its log share Protected's own closure")
  }

  test("gate 2 round 4 finding 3: a scan paused after its window list while 1Password or Signal comes forward asks no process and publishes nothing") {
    for reopen in [false, true] {
      let who = R4Who()
      who.table = [200: ("com.brave.Browser", 1000), 4242: ("org.whispersystems.signal-desktop", 5)]
      let q = DispatchQueue(label: "test.r4.f3.\(reopen)")
      var once = true
      var wref: MiddleClickWindows? = nil
      let w = MiddleClickWindows(queue: q, list: { [r4Window(10, pid: 200), r4Window(11, pid: 4242)] }, identity: who.identity, afterList: {
        guard once, let w = wref else { return }
        once = false
        // Paused after the window list: the activation observer closes the gates completely (and, reopen: a browser is
        // back in front before the scan goes on).
        w.setProtectedFront(true)
        if reopen { w.setProtectedFront(false) }
      })
      wref = w
      w.refresh(); q.sync {}
      check(who.asked.isEmpty && who.dateReads.isEmpty, "reopen \(reopen): no process asked after the closing: \(who.asked) \(who.dateReads)")
      check(w.kind(10) == nil && w.kind(11) == nil && w.browserProcess(10) == nil, "reopen \(reopen): nothing published")
      if !reopen { w.refresh(); q.sync {}; check(who.asked.isEmpty, "no scan while closed"); w.setProtectedFront(false) }
      w.refresh(); q.sync {}   // open: the next scan is as before
      check(w.kind(10) == .browser && w.browserProcess(10) == MiddleClickProcess(pid: 200, bundleID: "com.brave.Browser", launched: 1000),
            "reopen \(reopen): the next scan publishes the browser window")
      check(w.kind(11) == nil && who.dateReads == [200], "Signal's window is never kept and its date never read: \(who.dateReads)")
    }
    let win = src("Sources/MiddleClickWindows.swift")
    let load = section(win, "private func load() {", "private static func frame(")
    check(load.contains("guard let app = seenApps[p] ?? admitted({ MiddleClickWindows.appInfo(identity(Int32(p))) }) else { return discard() }")
          && !win.contains("NSRunningApplication(processIdentifier: pid)") && win.components(separatedBy: "NSRunningApplication(").count == 2,
          "every process lookup of a scan is admitted on its own; the only AppKit lookup is the identity provider")
    check(before(load, "guard gate.state.generation == start, !gate.closed else { pending = false; mu.unlock(); return }", "kinds = fresh"),
          "the generation is checked before the cache is published")
  }

  test("gate 2 round 4 finding 4: a browser's pid reused by 1Password or Signal: the bundle id is compared first and no launch date is read") {
    let brave = MiddleClickProcess(pid: 200, bundleID: "com.brave.Browser", launched: 1000)
    let who = R4Who()
    func verify(_ p: MiddleClickProcess?) -> Bool { Core.verify(p, recognized: MiddleClickWindows.isBrowser, identity: who.identity) }
    for prot in ["org.whispersystems.signal-desktop", "com.1password.1password", "com.agilebits.onepassword7"] {
      who.table[200] = (prot, 5)
      check(!verify(brave), "\(prot) now holds the pid: no")
    }
    who.table[200] = ("com.apple.finder", 5); check(!verify(brave), "another app holds it: no")
    who.table[200] = nil; check(!verify(brave), "nobody holds it: no")
    check(who.dateReads.isEmpty && who.termReads.isEmpty, "no launch date and no running state read for any of them: \(who.dateReads) \(who.termReads)")
    who.table[200] = ("com.brave.Browser", 2000); check(!verify(brave), "the same browser id, another launch: no")
    who.table[200] = ("com.brave.Browser", 1000); check(verify(brave), "the very same browser: yes")
    let asked = who.asked.count
    check(!verify(MiddleClickProcess(pid: 200, bundleID: "org.whispersystems.signal-desktop", launched: 1)) && !verify(MiddleClickProcess(pid: 200, bundleID: "com.apple.finder", launched: 1))
          && who.asked.count == asked, "a saved owner that is not a recognized browser is never even looked up")

    // Through the tap's delivery decision: window 10's cached owner is still pid 200, which Signal holds now.
    let scan = R4Who(); scan.table[200] = ("com.brave.Browser", 1000)
    let q = DispatchQueue(label: "test.r4.f4.windows")
    let w = MiddleClickWindows(queue: q, list: { [r4Window(10, pid: 200)] }, identity: scan.identity)
    w.refresh(); q.sync {}
    let tap = MiddleClickTap(windows: w)
    tap.setFront(pid: 300, protected: false)
    let live = R4Who(); live.table[200] = ("org.whispersystems.signal-desktop", 5)
    tap.identity = live.identity
    let press = MiddleClickPress(id: 3, window: 10, owner: 200, front: 300, ownerID: brave, x: 1, y: 1)
    check(!tap.mayDeliver(press) && live.dateReads.isEmpty && live.termReads.isEmpty, "delivery refused with no date read: \(live.dateReads)")
    live.table[200] = ("com.brave.Browser", 1000)
    check(tap.mayDeliver(press) && live.dateReads == [200], "the same browser still delivers")
    // The window cache: a later scan never trusts the pid from an earlier one.
    scan.table[200] = ("org.whispersystems.signal-desktop", 5)
    let datesBefore = scan.dateReads.count
    w.refresh(); q.sync {}
    check(w.kind(10) == nil && w.browserProcess(10) == nil && scan.dateReads.count == datesBefore,
          "the reused pid's window is dropped as protected, its date never read")
    let tapSrc = src("Sources/MiddleClickTap.swift")
    check(section(tapSrc, "private func release(", "private func voided(").contains("guard sameBrowser(p) else {")
          && section(tapSrc, "private func sameBrowser(", "private func delivered(").contains("MiddleClickCore.verify(p.ownerID")
          && !tapSrc.contains("NSRunningApplication("), "delivery and release both verify through the bundle id first check; no other lookup in the tap")
    let core = src("Sources/MiddleClickCore.swift")
    let v = section(core, "static func verify(_ saved: MiddleClickProcess?", "\n  }\n")
    check(before(v, "now.bundleID() == id", "now.terminated()") && before(v, "now.bundleID() == id", "now.launched()"), "verify(): the bundle id before anything else")
  }

  test("gate 2 round 4 finding 7: a slow identity lookup in a delivery leaves the tap's reads and the activation observer free") {
    let scan = R4Who(); scan.table[200] = ("com.brave.Browser", 1000)
    let q = DispatchQueue(label: "test.r4.f7.windows")
    let w = MiddleClickWindows(queue: q, list: { [r4Window(10, pid: 200)] }, identity: scan.identity)
    w.refresh(); q.sync {}
    let tap = MiddleClickTap(windows: w)
    tap.setFront(pid: 300, protected: false)
    defer { tap.setFront(pid: 300, protected: false); MiddleClickLog.setQuiet(false) }
    let slow = R4Who(); slow.table[200] = ("com.brave.Browser", 1000)
    let stall = DispatchSemaphore(value: 0)
    slow.stall = stall
    tap.identity = slow.identity
    let brave = MiddleClickProcess(pid: 200, bundleID: "com.brave.Browser", launched: 1000)
    var inbox: [Int32: [String]] = [:], voids = 0
    // The tap's poster as the tap builds it: its delivery gate, its own decision; an in-memory recipient by pid.
    let poster = MiddleClickPoster<String>(queue: DispatchQueue(label: "test.r4.f7.post"),
      allowed: { p in tap.mayDeliver(p) },
      send: { e, p in inbox[p.owner, default: []].append(e) },
      onVoid: { _ in voids += 1 },
      gate: tap.deliveryGate)
    poster.post([("M down", .down(.middle))], press: MiddleClickPress(id: 5, window: 10, owner: 200, front: 300, ownerID: brave, x: 1, y: 1))
    check(slow.entered.wait(timeout: .now() + 3) == .success, "the delivery's identity lookup is under way, stalled")
    let t0 = Date()
    check(tap.gate.admit({ 7 }) == 7 && Date().timeIntervalSince(t0) < 0.2, "a tap read is let in at once")
    let fronted = DispatchSemaphore(value: 0)
    Thread { tap.setFront(pid: 4242, protected: true); fronted.signal() }.start()
    check(fronted.wait(timeout: .now() + 1) == .success, "the activation observer finished without waiting for the lookup")
    check(tap.deliveryGate.admit({ true }) == nil && tap.gate.admit({ true }) == nil, "once closed nothing new is admitted, read or delivery")
    stall.signal()
    _ = poster.drain(timeout: 3)
    check(inbox.isEmpty && voids == 1, "the stalled step saw the closing at its recheck: nothing sent: \(inbox)")
  }

  // MARK: Gate 2 round 4 recheck

  /// The tap's click path with two in-memory recipients: what MiddleClickTap.handle does with one physical event (the
  /// real machine, MiddleClickCore.cut and the real poster). A passed event goes to WindowServer, which gives it to
  /// the app under the pointer; a posted one goes to its press's browser pid (the tap: ev.postToPid(p.owner)).
  final class TwoApps {
    var m = MiddleClickMachine()
    let q = DispatchQueue(label: "test.r4b.post")
    let lk = NSLock()
    var inbox: [Int32: [String]] = [:]
    var press: MiddleClickPress? = nil
    var gen = 0
    var t = 0.0
    func put(_ pid: Int32, _ e: String) { lk.lock(); inbox[pid, default: []].append(e); lk.unlock() }
    lazy var poster = MiddleClickPoster<String>(queue: q,
      allowed: { p in Core.mayDeliver(p, protectedFront: false, front: 300, browserOwner: 200) },
      send: { [unowned self] e, p in
        self.put(p.owner, e)
        self.lk.lock(); _ = self.m.handle(.ownEvent, at: self.t); self.lk.unlock()   // as the tap's delivered()
      },
      release: { [unowned self] b, p, _ in self.put(p.owner, b == .left ? "L up (release)" : "M up (release)") },
      onVoid: { [unowned self] p in self.lk.lock(); if self.press?.id == p?.id { self.m.abandon() }; self.lk.unlock() })
    /// One physical event. under: the app whose window is under the pointer (browser 200, or another app).
    func physical(_ i: MiddleClickMachine.Input, _ name: String, under: Int32) {
      lk.lock()
      t += 0.01
      let before = m.state, prior = press, flying = m.inFlight
      let v = m.handle(i, at: t)
      if case .leftDown(let x, let y, _) = i, m.state == .holding {   // a new browser press of window 10 (pid 200)
        gen += 1
        press = MiddleClickPress(id: gen, window: 10, owner: 200, front: 300, ownerID: nil, x: x, y: y)
      }
      lk.unlock()
      if let p = prior, let r = Core.cut(i, v, before: before, flying: flying) { poster.cancel(p, release: r) }
      switch v {
      case .pass: put(under, name)
      case .drop: break
      case .post(let outs): poster.post(outs.map { Rig.role($0, name) }, press: prior)
      }
    }
    /// The hold timer, as MiddleClickTap.holdTimer: its posts carry the press being held.
    func tick(_ at: Double) {
      lk.lock(); t = at; let v = m.handle(.tick, at: t), p = press; lk.unlock()
      if case .post(let outs) = v { poster.post(outs.map { Rig.role($0, nil) }, press: p) }
    }
    func drain() { _ = poster.drain(timeout: 3) }
  }

  test("gate 2 round 4 recheck finding 1: a replay still queued, then a down in another app: that down never reaches the first browser") {
    // A: a plain browser click whose replay is still queued, then a click in another app (pid 777).
    let a = TwoApps()
    a.physical(.leftDown(x: 10, y: 10), "L down", under: 200)
    a.q.suspend()
    a.physical(.leftUp, "L up", under: 200)                                   // the replay is queued, not out yet
    a.physical(.leftDown(x: 500, y: 500, holdable: false), "new L down", under: 777)
    a.physical(.leftUp, "new L up", under: 777)
    a.q.resume(); a.drain()
    check(a.inbox[777] == ["new L down", "new L up"], "the other app gets its own click, untouched: \(a.inbox)")
    check(!(a.inbox[200] ?? []).contains { $0.hasPrefix("new") }, "nothing of it reached the first browser: \(a.inbox)")
    check(a.inbox[200] == nil, "the queued replay was dropped rather than sent after it: \(a.inbox)")
    check(a.m.state == .idle && a.m.inFlight == 0, "nothing left held or lined up")

    // B: a press still held (nothing out), then a second down in another app (the explicit second-down path).
    let b = TwoApps()
    b.physical(.leftDown(x: 10, y: 10), "L down", under: 200)
    b.physical(.leftDown(x: 500, y: 500, holdable: false), "new L down", under: 777)
    b.physical(.leftUp, "new L up", under: 777)
    b.drain()
    check(b.inbox[777] == ["new L down", "new L up"] && b.inbox[200] == nil, "second down passes to its own app, nothing to the browser: \(b.inbox)")

    // C: a middle press out in the browser, then a down in another app.
    let c = TwoApps()
    c.physical(.leftDown(x: 10, y: 10), "L down", under: 200)
    c.physical(.pressure(stage: 2, pressure: 0.2, transition: 0), "pressure", under: 200)
    c.drain()
    c.physical(.leftDown(x: 500, y: 500, holdable: false), "new L down", under: 777)
    c.physical(.leftUp, "new L up", under: 777)
    c.drain()
    check(c.inbox[777] == ["new L down", "new L up"], "the other app gets its click: \(c.inbox)")
    check(c.inbox[200] == ["M down", "M up (release)"], "the browser gets only its own middle press, let go at its pid: \(c.inbox)")

    // D: the same with a replay still queued and the next down in the browser itself (a browser press): kept, in order.
    let d = TwoApps()
    d.physical(.leftDown(x: 10, y: 10), "L down", under: 200)
    d.q.suspend()
    d.physical(.leftUp, "L up", under: 200)
    d.physical(.leftDown(x: 12, y: 10), "L down", under: 200)
    d.physical(.leftUp, "L up", under: 200)
    d.q.resume(); d.drain()
    check(d.inbox[200] == ["L down", "L up", "L down", "L up"] && d.inbox[777] == nil, "a double click in the browser is unchanged: \(d.inbox)")

    // E (recheck 2): a long press gave its left down to the browser (acknowledged), its up was missed, and the next
    // down lands in another app: the browser gets exactly one matching up at its pid, the other app only its own click.
    let e = TwoApps()
    e.physical(.leftDown(x: 10, y: 10), "L down", under: 200)
    e.tick(1.0); e.drain()                                                   // long press: the held down went out
    check(e.inbox[200] == ["L down"] && e.m.state == .passthrough && e.m.inFlight == 0, "acknowledged long press: \(e.inbox) \(e.m.inFlight)")
    e.physical(.leftDown(x: 500, y: 500, holdable: false), "new L down", under: 777)   // the up was missed
    e.physical(.leftUp, "new L up", under: 777)
    e.drain()
    check(e.inbox[200] == ["L down", "L up (release)"], "the browser's left button is let go once, at its pid: \(e.inbox)")
    check(e.inbox[777] == ["new L down", "new L up"], "the other app gets only its own click: \(e.inbox)")

    // F: the same with the long press's left down (and a drag behind it) still in flight when the next down comes: the
    // queued replay is dropped, so the browser gets no down and no up; the other app only its own click.
    let f = TwoApps()
    f.physical(.leftDown(x: 10, y: 10), "L down", under: 200)
    f.q.suspend()
    f.tick(1.0)                                                              // the held down is queued, not out
    f.physical(.leftDragged(x: 60, y: 10), "L drag", under: 200)             // lined up behind it
    check(f.m.state == .passthrough && f.m.inFlight == 2, "in flight: \(f.m.inFlight)")
    f.physical(.leftDown(x: 500, y: 500, holdable: false), "new L down", under: 777)
    f.physical(.leftUp, "new L up", under: 777)
    f.q.resume(); f.drain()
    check(f.inbox[200] == nil && f.inbox[777] == ["new L down", "new L up"], "nothing unmatched in the browser: \(f.inbox)")

    // G: delivered down, then a drag in flight: one up for the browser, from the void or the cut, never both.
    let g = TwoApps()
    g.physical(.leftDown(x: 10, y: 10), "L down", under: 200)
    g.physical(.leftDragged(x: 60, y: 10), "L drag", under: 200)             // given back: down and drag go out
    g.drain()
    g.q.suspend()
    g.lk.lock(); g.t += 0.01; _ = g.m.handle(.tick, at: g.t); g.lk.unlock()  // nothing: passing through
    g.poster.post([("L drag", .other)], press: g.press)                      // one more of it still queued
    g.physical(.leftDown(x: 500, y: 500, holdable: false), "new L down", under: 777)
    g.physical(.leftUp, "new L up", under: 777)
    g.q.resume(); g.drain()
    check(g.inbox[200] == ["L down", "L drag", "L up (release)"], "exactly one matching up at the browser's pid: \(g.inbox)")
    check(g.inbox[777] == ["new L down", "new L up"], "the other app gets only its own click: \(g.inbox)")

    let mach = src("Sources/MiddleClickMachine.swift")
    check(!mach.contains("return .post([.held, .current])\n      case .ownEvent") && !mach.contains("return .post([.middleUpSynth, .current])"),
          "no path bundles a new down with the press before it")
    let tap = src("Sources/MiddleClickTap.swift")
    let h = section(tap, "private func handle(_ type: CGEventType, _ e: CGEvent) -> Unmanaged<CGEvent>? {", "private struct Snapshot")
    check(before(h, "let flying = m.inFlight", "let v = m.handle(input, at: now)")
          && h.contains("if let p = prior, let r = MiddleClickCore.cut(input, v, before: before, flying: flying) {") && h.contains("poster.cancel(p, release: r)")
          && before(h, "poster.cancel(p, release: r)", "case .pass: return Unmanaged.passUnretained(e)"), "the tap cuts the press before a passed down, then lets it through")
  }

  test("gate 2 round 4 recheck MEDIUM: a window cache from before a closing is never read") {
    let who = R4Who(); who.table[200] = ("com.brave.Browser", 1000)
    let q = DispatchQueue(label: "test.r4b.cache")
    let w = MiddleClickWindows(queue: q, list: { [r4Window(10, pid: 200)] }, identity: who.identity)
    w.refresh(); q.sync {}
    check(w.kind(10) == .browser && w.browserOwner(10) == 200, "published")
    w.setProtectedFront(true)   // a closing (as if it began after the scan's last check)
    check(w.kind(10) == nil && w.browserProcess(10) == nil, "closed: the earlier cache is not read")
    w.setProtectedFront(false)
    check(w.kind(10) == nil && w.browserOwner(10) == nil, "open again: still stale until a new scan")
    w.refresh(); q.sync {}
    check(w.kind(10) == .browser && w.browserOwner(10) == 200, "a new scan publishes under the new generation")
    let win = src("Sources/MiddleClickWindows.swift")
    check(before(section(win, "private func load() {", "private static func frame("), "guard gate.state.generation == start", "cacheGen = start")
          && win.contains("return current ? kinds[id] : nil") && win.contains("guard current, kinds[id] == .browser else { return nil }"),
          "the cache carries its generation; both reads check it")
  }

  // MARK: Pid delivery carries the window (Master 1.90 follow-up, the developer 16 Dec: Firefox and Brave, stage 2, no tab closed)
  // Events are built in memory only: none is posted, no tap, no input.

  test("pid delivery: a made middle down or up carries the press's window, as a real one would") {
    let at = CGPoint(x: 140, y: 90)
    // the cause, shown: a middle event made from a point alone has no window (the old .middleDown)
    let bare = CGEvent(mouseEventSource: nil, mouseType: .otherMouseDown, mouseCursorPosition: at, mouseButton: .center)!
    check(bare.getIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent) == 0
          && bare.getIntegerValueField(.mouseEventWindowUnderMousePointer) == 0, "a middle down made from a point has no window: posted to a pid, nothing fills it in")
    // the real left down of a press in a browser window 4242
    let left = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: at, mouseButton: .left)!
    left.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: 4242)
    left.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: 4242)
    let press = MiddleClickPress(id: 1, window: 4242, owner: 200, front: 200, ownerID: nil, x: Double(at.x), y: Double(at.y))
    check(MiddleClickTap.windowOf(left, press: press) == 4242, "the window comes from the real event first")
    for down in [true, false] {
      let ev = MiddleClickTap.synthMiddle(down: down, at: at, window: MiddleClickTap.windowOf(left, press: press))!
      check(ev.type == (down ? .otherMouseDown : .otherMouseUp) && ev.getIntegerValueField(.mouseEventButtonNumber) == 2
            && ev.getIntegerValueField(.mouseEventClickState) == 1 && ev.location == at, "made middle \(down ? "down" : "up"): middle button, one click, at the press")
      check(ev.getIntegerValueField(.mouseEventWindowUnderMousePointer) == 4242
            && ev.getIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent) == 4242, "made middle \(down ? "down" : "up"): the press's window, both fields")
    }
    // no real event: the press's recorded window; nothing known: no window is invented
    check(MiddleClickTap.windowOf(nil, press: press) == 4242, "without the real event, the press's recorded window")
    let none = MiddleClickTap.synthMiddle(down: true, at: at, window: MiddleClickTap.windowOf(nil, press: nil))!
    check(none.getIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent) == 0, "no window known: none is made up")
    // the middle up copied from the real left up keeps its window (unchanged path)
    let up = left.copy()!; up.type = .otherMouseUp; up.setIntegerValueField(.mouseEventButtonNumber, value: 2)
    check(up.getIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent) == 4242, "a copied real event keeps its window")
  }

  test("pid delivery wiring: both made middle events and the dropped-press release carry the window; a real post is logged") {
    let tap = src("Sources/MiddleClickTap.swift")
    check(!tap.contains("MiddleClickTap.synthMiddle(down: true")
          && tap.contains("MiddleClickTap.synthMiddle(down: false, at: at, window: MiddleClickTap.windowOf(held ?? current, press: p))"), "1.92 round 2: no middle down is made new; a made up keeps the window fields")
    check(!tap.contains("CGEvent(mouseEventSource: nil, mouseType: .otherMouseDown, mouseCursorPosition: at, mouseButton: .center) else { return nil }\n      if let held"), "the windowless middle down is gone")
    check(tap.contains("MiddleClickTap.stampWindow(ev, window: p.window)   // straight to the pid"), "a dropped press's release carries its window")
    check(tap.contains("o.ev.postToPid(pid_t(p.owner)); self.delivered(); self.noteDelivery(o, p)"), "the post line logs a real post right after it")
    check(tap.contains("guard ev.type == .otherMouseDown || ev.type == .otherMouseUp, !quietFor(p) else { return }"), "the post line is silent while 1Password or Signal is in front, and only for middle events")
  }

  // MARK: 1.92 Firefox: what the browser's AppKit reads from a pid posted event (the developer, 18 Dec: tab stayed open)
  // Events are built and read back in memory only: none is posted, no tap, no input, no window is made.

  test("1.92 pid delivery: AppKit has no window for a made middle down; a press's own left down retyped keeps it") {
    let at = CGPoint(x: 300, y: 50)
    // the cause, shown: the 1.91 made middle down carries fields 91 and 92, and AppKit still reads window number 0
    let made = MiddleClickTap.synthMiddle(down: true, at: at, window: 4242)!
    check(made.getIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent) == 4242, "1.91 made down: field 92 set (the log said its window set)")
    check(NSEvent(cgEvent: made)?.windowNumber == 0, "1.91 made down: AppKit reads window number 0 (measured; that the browser then dispatched no down is suspected, not observed)")
    // a left down that carries its window for AppKit, as the real one from the annotated session tap does
    let left = NSEvent.mouseEvent(with: .leftMouseDown, location: NSPoint(x: 200, y: 775), modifierFlags: [.option], timestamp: 7,
                                  windowNumber: 4242, context: nil, eventNumber: 31, clickCount: 1, pressure: 1)!.cgEvent!
    left.location = at
    left.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: 4242)
    left.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: 4242)
    let src = NSEvent(cgEvent: left)!
    check(src.windowNumber == 4242, "the source left down has its AppKit window")
    for (t, nsType, button) in [(CGEventType.otherMouseDown, NSEvent.EventType.otherMouseDown, 2), (.otherMouseUp, .otherMouseUp, 2), (.leftMouseUp, .leftMouseUp, 0)] {
      let ev = MiddleClickTap.retyped(left, t)!
      let n = NSEvent(cgEvent: ev)!
      check(n.type == nsType && n.buttonNumber == button && n.clickCount == 1, "retyped \(t.rawValue): the button and one click")
      check(n.windowNumber == 4242 && n.locationInWindow == src.locationInWindow && ev.location == at, "retyped \(t.rawValue): the same window and point in it for AppKit, and on screen")
      check(n.modifierFlags.contains(.option) && n.eventNumber == src.eventNumber && ev.timestamp == left.timestamp, "retyped \(t.rawValue): flags, event number and time of the real press")
      check(ev.getIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent) == 4242, "retyped \(t.rawValue): field 92 too (the existing log line)")
    }
    check(left.type == .leftMouseDown && left.getIntegerValueField(.mouseEventButtonNumber) == 0, "the kept left down itself is never changed (a copy is retyped)")
  }

  test("1.92 pid delivery wiring: the middle down, a made middle up and a dropped press's release are the press's own left down") {
    let tap = src("Sources/MiddleClickTap.swift")
    let mk = section(tap, "private func make(_ o: MiddleClickMachine.Out", "static func retyped(")
    let md = section(mk, "case .middleDown:", "case .middleDrag")
    check(md.contains("MiddleClickTap.retyped(own, .otherMouseDown)") && !md.contains("synthMiddle") && md.contains("middleClickLog(\"middle down not sent: the press's own left down was not kept\")"),
          "make(): the middle down is only ever the press's own left down; missing, it is logged and none is invented")
    let mu = section(mk, "case .middleDrag, .middleUp:", "case .middleUpSynth:")
    check(mu.contains("guard let ev = current?.copy() else { return nil }") && mu.contains("toMiddle(ev, up: o == .middleUp)") && !mu.contains("MiddleClickTap.retyped") && !mu.contains("downOf"),
          "round 3: a real drag and the real lift are the real events retyped, with their own window and location")
    check(before(section(mk, "case .middleUpSynth:", "\n  }\n"), "MiddleClickTap.retyped(own, .otherMouseUp)", "MiddleClickTap.synthMiddle(down: false")
          && section(mk, "case .middleUpSynth:", "\n  }\n").contains("middleClickLog(\"middle up made new: the press's own left down was not kept\")"), "make(): a made middle up likewise, logged when missing")
    check(tap.contains("if let d = held { keepTemplate(d) }") && tap.contains("templates = templates.filter { $0.key >= pressGen - 1 }") && !tap.contains("downQueued")
          && !tap.contains("templateCap") && !tap.contains("settled("), "round 3: the template cache holds the current and previous press only; no cap, no settle")
    let rel = section(tap, "private func release(_ b: MiddleClickRole.Button, _ p: MiddleClickPress, _ down: Out) {", "private func quietFor(")
    check(before(rel, "guard sameBrowser(p)", "MiddleClickTap.retyped(down.ev, b == .left ? .leftMouseUp : .otherMouseUp)") && !rel.contains("downOf("),
          "release(): verified first, then the very down the poster sent, retyped (never the template cache)")
    check(tap.contains("release: { [unowned self] b, p, down in self.release(b, p, down) }"), "the poster hands release the sent down")
    check(!rel.contains("input.") && !rel.contains("buttonState") && !rel.contains("mouseLocation"), "release(): still no live input read")
    let nd = section(tap, "private func noteDelivery(", "private func toMiddle(")
    check(nd.contains("NSEvent(cgEvent: ev)?.windowNumber") && before(nd, "!quietFor(p) else { return }", "NSEvent(cgEvent: ev)"), "the delivery line reports AppKit's window, and is silent while 1Password or Signal is in front")
    check(nd.contains("switch o.built {") && !tap.contains("retypedDown") && nd.contains("== p.window ?"), "round 2 (finding 2): provenance travels with the event; AppKit's window is compared with the press's window")
    check(tap.contains("send: { [unowned self] o, p in o.ev.postToPid(pid_t(p.owner)); self.delivered(); self.noteDelivery(o, p) }"), "delivery is still to the verified browser's pid only")
  }

  // MARK: 1.92 round 2 (Astra r1 blocker): a delayed recovery up keeps the window of its down
  // The real tap and poster (the test copy only sends its posts to MiddleClickTestPost, a recording sink), fake browser
  // identities and windows. Nothing is posted, no tap is made, no input is read.

  test("1.92 round 2: a delayed recovery up of a Firefox middle press has the AppKit window and point of its down") {
    r2DelayedRecovery(braveClicks: 2)
  }

  test("1.92 round 3: the same with 70 clicks while the poster is held: the recovery up still has the down's window") {
    r2DelayedRecovery(braveClicks: 70)
  }

  test("1.92 round 3: a middle press dragged from x 30 to 150 and lifted at 180: the up is the real lift, where it lifted") {
    let FF: Int32 = 100
    let scan = R4Who(); scan.table[FF] = ("org.mozilla.firefox", 1000)
    let wq = DispatchQueue(label: "test.r3.drag.windows")
    let w = MiddleClickWindows(queue: wq, list: { [r4Window(10, pid: 100)] }, identity: scan.identity)
    w.refresh(); wq.sync {}
    let tap = MiddleClickTap(windows: w)
    tap.identity = scan.identity
    tap.setFront(pid: FF, protected: false)
    let lk = NSLock()
    var got: [CGEvent] = []
    MiddleClickTestPost.set { ev, _ in lk.lock(); got.append(ev.copy()!); lk.unlock() }
    defer { MiddleClickTestPost.set(nil) }
    let gesture = unsafeBitCast(UInt32(29), to: CGEventType.self)
    func feed(_ t: CGEventType, _ e: CGEvent) { tap.heartbeat(); _ = tap.handle(t, e) }
    feed(.leftMouseDown, r2Mouse(.leftMouseDown, window: 10, x: 30))
    feed(gesture, MiddleClickTestPost.pressureEvent(stage: 2))
    feed(.leftMouseDragged, r2Mouse(.leftMouseDragged, window: 10, x: 90))
    feed(.leftMouseDragged, r2Mouse(.leftMouseDragged, window: 10, x: 150))
    feed(.leftMouseUp, r2Mouse(.leftMouseUp, window: 10, x: 180))
    let until = Date().addingTimeInterval(3)
    var evs: [CGEvent] = []
    repeat { lk.lock(); evs = got; lk.unlock(); if evs.count >= 4 { break }; Thread.sleep(forTimeInterval: 0.01) } while Date() < until
    check(evs.map { $0.type } == [.otherMouseDown, .otherMouseDragged, .otherMouseDragged, .otherMouseUp], "down, two middle drags, up: \(evs.map { $0.type.rawValue })")
    if evs.count == 4, let d = NSEvent(cgEvent: evs[0]), let u = NSEvent(cgEvent: evs[3]) {
      check(evs[0].location.x == 30 && d.locationInWindow.x == 30, "the down where it went in (x 30)")
      check(evs[3].location.x == 180 && u.locationInWindow.x == 180, "the up where the finger lifted (x 180), not where it went down: \(evs[3].location.x)")
      check(u.windowNumber == 10 && u.buttonNumber == 2 && u.clickCount == 1, "the up: the lift's own AppKit window, middle button, one click")
    }
  }

  test("1.92 round 3 (should fix 3): templates are the admitted down, at most two kept; a failed one leaves nothing behind") {
    let FF: Int32 = 100
    let scan = R4Who(); scan.table[FF] = ("org.mozilla.firefox", 1000)
    let wq = DispatchQueue(label: "test.r3.fault.windows")
    let w = MiddleClickWindows(queue: wq, list: { [r4Window(10, pid: 100)] }, identity: scan.identity)
    w.refresh(); wq.sync {}
    let tap = MiddleClickTap(windows: w)
    tap.identity = scan.identity
    tap.setFront(pid: FF, protected: false)
    let lk = NSLock()
    var got: [CGEvent] = [], lines: [String] = []
    MiddleClickTestPost.set { ev, _ in lk.lock(); got.append(ev.copy()!); lk.unlock() }
    MiddleClickLog.sink = { l in lk.lock(); lines.append(l); lk.unlock() }
    defer { MiddleClickTestPost.set(nil); MiddleClickLog.sink = nil; MiddleClickTestPost.failTemplate = false }
    let gesture = unsafeBitCast(UInt32(29), to: CGEventType.self)
    func feed(_ t: CGEventType, _ e: CGEvent) { tap.heartbeat(); _ = tap.handle(t, e) }
    func drain(_ n: Int) {
      let until = Date().addingTimeInterval(3)
      while Date() < until { lk.lock(); let c = got.count; lk.unlock(); if c >= n { break }; Thread.sleep(forTimeInterval: 0.01) }
    }
    for _ in 0..<70 { feed(.leftMouseDown, r2Mouse(.leftMouseDown, window: 10, x: 40)); feed(.leftMouseUp, r2Mouse(.leftMouseUp, window: 10, x: 40)) }
    drain(140)
    check(tap.testTemplateIDs.count == 2, "70 drained clicks: only the current and previous press's template kept: \(tap.testTemplateIDs)")
    // the fault: no template is kept for new presses
    MiddleClickTestPost.failTemplate = true
    for _ in 0..<70 { feed(.leftMouseDown, r2Mouse(.leftMouseDown, window: 10, x: 40)); feed(.leftMouseUp, r2Mouse(.leftMouseUp, window: 10, x: 40)) }
    drain(280)
    lk.lock(); let n = got.count, lefts = got.allSatisfy { $0.type == .leftMouseDown || $0.type == .leftMouseUp }; lk.unlock()
    check(n == 280 && lefts, "with the fault, 70 more clicks still go out whole as left clicks: \(n)")
    check(tap.testTemplateIDs.count <= 2, "and nothing is left behind (no id table at all): \(tap.testTemplateIDs)")
    // a firm press with the fault: no middle event at all, the ordinary left press is kept (down, drag, up)
    lk.lock(); got = []; lk.unlock()
    feed(.leftMouseDown, r2Mouse(.leftMouseDown, window: 10, x: 30))
    feed(gesture, MiddleClickTestPost.pressureEvent(stage: 2))
    // once the held down is out, a later left event may also pass straight to macOS (handle returns it): count both
    tap.heartbeat(); let dragPassed = tap.handle(.leftMouseDragged, r2Mouse(.leftMouseDragged, window: 10, x: 31)) != nil
    tap.heartbeat(); let upPassed = tap.handle(.leftMouseUp, r2Mouse(.leftMouseUp, window: 10, x: 31)) != nil
    Thread.sleep(forTimeInterval: 0.2)
    _ = MiddleClickLog.flush(timeout: 1)
    lk.lock(); let firm = got.map { $0.type }, said = lines; lk.unlock()
    check(!firm.contains(.otherMouseDown) && !firm.contains(.otherMouseDragged) && !firm.contains(.otherMouseUp), "no orphan middle event: \(firm.map { $0.rawValue })")
    check(firm.first == .leftMouseDown, "the held left down went out first: \(firm.map { $0.rawValue })")
    check((dragPassed || firm.contains(.leftMouseDragged)) && (upPassed || firm.last == .leftMouseUp) && firm.count == 1 + (dragPassed ? 0 : 1) + (upPassed ? 0 : 1),
          "its drag and up follow as left events (posted behind it, or straight through): \(firm.map { $0.rawValue }), passed \(dragPassed) \(upPassed)")
    check(said.contains("middle click not started: the press's own left down was not kept, the press stays a left click")
          && !said.contains("middle click sent"), "the log says the middle click did not start")
  }

  test("1.92 round 2: an undisturbed firm press, then 70 ordinary clicks: matching ends, truthful lines") {
    let FF: Int32 = 100
    let scan = R4Who(); scan.table[FF] = ("org.mozilla.firefox", 1000)
    let wq = DispatchQueue(label: "test.r2b.windows")
    let w = MiddleClickWindows(queue: wq, list: { [r4Window(10, pid: 100)] }, identity: scan.identity)
    w.refresh(); wq.sync {}
    let tap = MiddleClickTap(windows: w)
    tap.identity = scan.identity
    tap.setFront(pid: FF, protected: false)
    let lk = NSLock()
    var got: [CGEvent] = [], lines: [String] = []
    MiddleClickTestPost.set { ev, _ in lk.lock(); got.append(ev.copy()!); lk.unlock() }
    MiddleClickLog.sink = { l in lk.lock(); lines.append(l); lk.unlock() }
    defer { MiddleClickTestPost.set(nil); MiddleClickLog.sink = nil }
    func mouse(_ t: NSEvent.EventType, window: Int) -> CGEvent {
      let e = NSEvent.mouseEvent(with: t, location: NSPoint(x: 40, y: 60), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                 windowNumber: window, context: nil, eventNumber: 7, clickCount: 1, pressure: 1)!.cgEvent!
      e.location = CGPoint(x: 300, y: 50)
      e.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: Int64(window))
      e.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: Int64(window))
      return e
    }
    let gesture = unsafeBitCast(UInt32(29), to: CGEventType.self)
    func feed(_ t: CGEventType, _ e: CGEvent) { tap.heartbeat(); _ = tap.handle(t, e) }
    func settle(_ n: Int) {
      let until = Date().addingTimeInterval(3)
      while Date() < until { lk.lock(); let c = got.count; lk.unlock(); if c >= n { break }; Thread.sleep(forTimeInterval: 0.01) }
    }
    feed(.leftMouseDown, mouse(.leftMouseDown, window: 10))
    feed(gesture, MiddleClickTestPost.pressureEvent(stage: 2))
    feed(.leftMouseUp, mouse(.leftMouseUp, window: 10))
    settle(2)
    lk.lock(); let pair = got; lk.unlock()
    check(pair.count == 2 && pair.map { $0.type } == [.otherMouseDown, .otherMouseUp], "the firm press: a middle down and up")
    if pair.count == 2, let d = NSEvent(cgEvent: pair[0]), let u = NSEvent(cgEvent: pair[1]) {
      check(d.windowNumber == 10 && u.windowNumber == 10 && u.locationInWindow == d.locationInWindow, "both ends: the press's AppKit window and point")
    }
    _ = MiddleClickLog.flush(timeout: 1)
    lk.lock(); let appKit = lines.filter { $0.contains("for the browser's AppKit") }; lk.unlock()
    check(appKit == ["middle down for the browser's AppKit: the press's window, the press's own left down retyped",
                     "middle up for the browser's AppKit: the press's window, the real event retyped"], "the delivery lines describe each event: \(appKit)")
    for _ in 0..<70 {   // 70 ordinary clicks, each a press the poster settles: no template is ever dropped unsettled
      feed(.leftMouseDown, mouse(.leftMouseDown, window: 10))
      feed(.leftMouseUp, mouse(.leftMouseUp, window: 10))
    }
    settle(2 + 140)
    _ = MiddleClickLog.flush(timeout: 1)
    lk.lock(); let n = got.count; lk.unlock()
    check(n == 142, "every click went out: \(n)")
    check(lines.filter { $0.contains("was not kept") }.isEmpty, "no template was ever missing")
  }

  // MARK: Source audits (what cannot run offline)

  test("tap audit: the golden rule gate is the first thing each callback does") {
    let tap = src("Sources/MiddleClickTap.swift")
    let h = section(tap, "private func handle(_ type: CGEventType, _ e: CGEvent) -> Unmanaged<CGEvent>? {", "private func pressure(")
    let body = h.components(separatedBy: "\n").dropFirst().filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") && !$0.trimmingCharacters(in: .whitespaces).isEmpty }
    check(body.count > 2 && body[0].contains("mu.lock(); let gateClosed = protectedFront; mu.unlock()") && body[1].contains("if gateClosed { return Unmanaged.passUnretained(e) }"),
          "handle(): gate first, pass untouched: \(Array(body.prefix(2)))")
    check(before(h, "if gateClosed", "tapDisabledByTimeout") && before(h, "if gateClosed", "input(type, e)") && before(h, "if gateClosed", "middleClickLog")
          && before(h, "if gateClosed", "getIntegerValueField"), "nothing reads the event, the cache or the log before it")
    let pr = section(tap, "private func pressure(_ type: CGEventType, _ e: CGEvent) {", "private func holdTimer(")
    check(before(pr, "!shut", "input(type, e)") && pr.contains("guard !shut, m.wantsPressure"), "pressure(): gate before converting, again before any change")
    check(section(tap, "private func holdTimer(", "private var lastSystemLog").contains("guard gen == holdGen, !shut"), "hold timer: gate")
    check(tap.contains("send: { [unowned self] o, p in o.ev.postToPid(pid_t(p.owner)); self.delivered(); self.noteDelivery(o, p) },") && !tap.contains(".post(tap:"),
          "round 4: nothing reaches the session; every posted event goes to the verified browser's pid through the checked post queue")
    let rel = section(tap, "private func release(", "private func voided(")
    check(rel.contains("ev.postToPid(pid_t(p.owner))") && !rel.contains("post(tap:") && rel.contains("guard sameBrowser(p) else {")
          && section(tap, "private func sameBrowser(", "private func delivered(").contains("MiddleClickCore.verify(p.ownerID, recognized: MiddleClickWindows.isBrowser, identity: identity)"),
          "releases: verified (bundle id first, round 4), to the browser's pid only")
  }

  test("tap audit: no synchronous logging or file work on the tap path or under the lock") {
    let tap = src("Sources/MiddleClickTap.swift")
    for bad in ["masterLog(", "FileHandle", ".write(to:", "Data(contentsOf", "contentsOfFile", "NSLog(", "print(", ".sync {", "Thread.sleep", "waitUntilExit"] {
      check(!tap.contains(bad), "MiddleClickTap.swift has no \(bad)")
    }
    let win = src("Sources/MiddleClickWindows.swift"), mach = src("Sources/MiddleClickMachine.swift"), rec = src("Sources/MiddleClickRecovery.swift")
    for (n, s) in [("windows", win), ("machine", mach), ("recovery", rec)] {
      check(!s.contains("masterLog(") && !s.contains("FileHandle") && !s.contains(".write(to:"), "\(n): no file work")
    }
    let log = src("Sources/MiddleClickLog.swift")
    check(section(log, "fileprivate static func write(", "\n}\n").contains("q.async {") && before(log, "q.async {", "FileHandle(forWritingTo"), "the log only enqueues; files are written on its own queue")
    check(!src("Sources/MiddleClickController.swift").contains("FileHandle"), "the controller logs through the host (main thread only)")
  }

  test("window audit: 1Password and Signal are dropped before any other window field; no scan while in front") {
    let win = src("Sources/MiddleClickWindows.swift")
    let load = section(win, "private func load() {", "private static func frame(")
    check(before(load, "kCGWindowOwnerPID", "kCGWindowNumber") && before(load, "if app.protected { continue }", "kCGWindowLayer")
          && before(load, "if app.protected { continue }", "kCGWindowIsOnscreen") && before(load, "if app.protected { continue }", "MiddleClickWindows.frame(w)"),
          "owner first, protected skipped before level, on screen or frame")
    check(!win.contains("kCGWindowName") && !win.contains("kCGWindowOwnerName") && !win.contains("proc_pidpath"), "never a window name, owner name or path")
    check(section(win, "func refresh(minAge: Double = 0) {", "private func load()").contains("if protectedFront || pending"), "no scan while 1Password or Signal is in front")
    check(MiddleClickWindows.appInfo(bundleID: "com.1password.1password").protected && MiddleClickWindows.appInfo(bundleID: "org.whispersystems.signal-desktop").protected,
          "Master's Protected rules mark them")
    check(!MiddleClickWindows.appInfo(bundleID: "com.1password.1password").panelService && MiddleClickWindows.appInfo(bundleID: "com.1password.1password").bundleID == nil,
          "nothing else about them is kept")
    check(MiddleClickWindows.appInfo(bundleID: "com.brave.Browser", launched: 5).kind == .browser && MiddleClickWindows.appInfo(bundleID: "com.brave.Browser", launched: 5).launched == 5,
          "a browser keeps its id and launch time for the release check")
    check(load.contains("MiddleClickPanelHost.hosts(browserWins, panels: panels)") && load.contains("for id in hosts { fresh[CGWindowID(id)] = .other }"), "save box sheets pass straight through")
  }

  test("Master wiring audit: start, quit, settings, bridge, self test copies") {
    let main = src("Sources/main.swift"), mc = src("Sources/MiddleClick.swift")
    check(main.contains("MiddleClick.shared.start(testDir: ProcessInfo.processInfo.environment[\"PS_SELFTEST\"])"), "started with the self test flag")
    check(section(mc, "func start(testDir: String?) {", "let ourApp").contains("guard !test else { return }"), "a self test copy starts nothing and retires nothing")
    check(section(main, "func applicationWillTerminate(", "\n  }").contains("MiddleClick.shared.stop()"), "quit gives back anything held")
    check(main.contains("d[\"middleClick\"] = MiddleClick.shared.settingsJSON()"), "psSettings.middleClick")
    check(main.contains("case \"middleClick\" where fromMain || fromOverlay:"), "the middleClick message, main or overlay page only")
    check(mc.contains("Protected.matches(app)") && mc.contains("didActivateApplicationNotification, object: nil, queue: nil"), "the front app reaches the tap at once, by Master's Protected rules")
    check(mc.contains("SMAppService.loginItem(identifier: MiddleClickCore.helperID)") && mc.contains("try s.unregister()"), "only the old login item, unregistered, never registered")
    check(section(mc, "func terminate(_ a:", "func unregisterOldLoginItem").contains("h.bundleIdentifier == MiddleClickCore.helperID"), "quits only ever an old helper, by its handle")
  }
}

// MARK: - Round 4 helpers

/// A mock identity provider (who holds a pid): counts what is asked, can stall a lookup.
final class R4Who {
  let lk = NSLock()
  var table: [Int32: (String?, Double?)] = [:]
  var asked: [Int32] = [], dateReads: [Int32] = [], termReads: [Int32] = []
  var stall: DispatchSemaphore? = nil
  let entered = DispatchSemaphore(value: 0)
  lazy var identity: MiddleClickIdentity = { [unowned self] pid in
    self.lk.lock(); self.asked.append(pid); let e = self.table[pid]; let st = self.stall; self.lk.unlock()
    if let st { self.entered.signal(); _ = st.wait(timeout: .now() + 5) }
    guard let e else { return nil }
    return MiddleClickHandle(bundleID: { e.0 },
                             launched: { [unowned self] in self.lk.lock(); self.dateReads.append(pid); self.lk.unlock(); return e.1 },
                             terminated: { [unowned self] in self.lk.lock(); self.termReads.append(pid); self.lk.unlock(); return false })
  }
}

/// One on screen window at the normal level, as CGWindowListCopyWindowInfo describes it (owner pid first).
func r4Window(_ num: Int, pid: Int) -> [String: Any] {
  ["kCGWindowOwnerPID": pid, "kCGWindowNumber": num, "kCGWindowLayer": 0, "kCGWindowIsOnscreen": true]
}

// MARK: - 1.92 round 2: the test copy's seams (tests/middleclick-inproc-test.sh puts them into a copy of the tap)

/// Where the test copy of MiddleClickTap sends what Master would post to a pid. Nothing set: dropped (never posted).
enum MiddleClickTestPost {
  private static let lk = NSLock()
  private static var sink: ((CGEvent, Int32) -> Void)? = nil
  static func set(_ s: ((CGEvent, Int32) -> Void)?) { lk.lock(); sink = s; lk.unlock() }
  /// Round 3 fault injection: the tap keeps no template for new presses while this is true.
  static var failTemplate = false
  static func post(_ ev: CGEvent, _ pid: Int32) { lk.lock(); let s = sink; lk.unlock(); s?(ev, pid) }
  /// A test made pressure event: a gesture carrier marked in its user data with the stage.
  private static let mark: Int64 = 0x7E57_0000
  static func pressureEvent(stage: Int) -> CGEvent {
    let e = CGEvent(source: nil)!
    e.setIntegerValueField(.eventSourceUserData, value: mark + Int64(stage))
    return e
  }
  static func pressure(_ type: CGEventType, _ e: CGEvent) -> MiddleClickMachine.Input? {
    let v = e.getIntegerValueField(.eventSourceUserData)
    guard type.rawValue == 29, v & ~0xFF == mark else { return nil }
    return .pressure(stage: Int(v & 0xFF), pressure: 0.5, transition: 0)
  }
}

/// 1.92 rounds 2 and 3: a left button event as the annotated session tap hands it over: the AppKit window and the
/// point in it (x in the window equals x on screen here, y 60 in the window, 50 on screen), and fields 91 and 92.
func r2Mouse(_ t: NSEvent.EventType, window: Int, x: Double, y: Double = 50) -> CGEvent {
  let e = NSEvent.mouseEvent(with: t, location: NSPoint(x: x, y: 60), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                             windowNumber: window, context: nil, eventNumber: 7, clickCount: 1, pressure: 1)!.cgEvent!
  e.location = CGPoint(x: x, y: y)
  e.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: Int64(window))
  e.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: Int64(window))
  return e
}

/// The reviewer's delayed poster sequence through the real tap and poster: a Firefox firm press whose middle down the
/// sink holds, its physical up queued, focus to Brave, braveClicks ordinary Brave clicks, then the sink resumes. The
/// Firefox up fails its focus check and is let go by the recovery path: it must carry the down's AppKit window and point.
func r2DelayedRecovery(braveClicks: Int) {
  let FF: Int32 = 100, BR: Int32 = 200
  let scan = R4Who(); scan.table[FF] = ("org.mozilla.firefox", 1000); scan.table[BR] = ("com.brave.Browser", 2000)
  let wq = DispatchQueue(label: "test.r2.windows")
  let w = MiddleClickWindows(queue: wq, list: { [r4Window(10, pid: 100), r4Window(20, pid: 200)] }, identity: scan.identity)
  w.refresh(); wq.sync {}
  let tap = MiddleClickTap(windows: w)
  tap.identity = scan.identity
  tap.setFront(pid: FF, protected: false)
  let lk = NSLock()
  var got: [(ev: CGEvent, pid: Int32)] = []
  var paused = false
  let reached = DispatchSemaphore(value: 0), resume = DispatchSemaphore(value: 0)
  MiddleClickTestPost.set { ev, pid in
    lk.lock(); got.append((ev.copy()!, pid)); let first = !paused && ev.type == .otherMouseDown; if first { paused = true }; lk.unlock()
    if first { reached.signal(); _ = resume.wait(timeout: .now() + 5) }   // the sink holds the poster at the Firefox middle down
  }
  defer { resume.signal(); MiddleClickTestPost.set(nil) }
  let gesture = unsafeBitCast(UInt32(29), to: CGEventType.self)
  func feed(_ t: CGEventType, _ e: CGEvent) { tap.heartbeat(); _ = tap.handle(t, e) }
  feed(.leftMouseDown, r2Mouse(.leftMouseDown, window: 10, x: 300))
  feed(gesture, MiddleClickTestPost.pressureEvent(stage: 1))
  feed(gesture, MiddleClickTestPost.pressureEvent(stage: 2))
  check(reached.wait(timeout: .now() + 3) == .success, "the Firefox middle down reached the sink, which holds the poster")
  feed(.leftMouseUp, r2Mouse(.leftMouseUp, window: 10, x: 300))   // the physical up, queued behind it
  tap.setFront(pid: BR, protected: false)   // focus moves to Brave
  for _ in 0..<braveClicks {   // ordinary Brave clicks admitted meanwhile, each a new press
    feed(.leftMouseDown, r2Mouse(.leftMouseDown, window: 20, x: 600))
    feed(.leftMouseUp, r2Mouse(.leftMouseUp, window: 20, x: 600))
  }
  resume.signal()
  var ff: [CGEvent] = [], br: [CGEventType] = []
  let until = Date().addingTimeInterval(5)
  repeat {
    lk.lock(); ff = got.filter { $0.pid == FF }.map { $0.ev }; br = got.filter { $0.pid == BR }.map { $0.ev.type }; lk.unlock()
    if ff.count >= 2 && br.count >= 2 * braveClicks { break }
    Thread.sleep(forTimeInterval: 0.02)
  } while Date() < until
  check(ff.map { $0.type } == [.otherMouseDown, .otherMouseUp], "Firefox got its middle down and exactly one middle up: \(ff.map { $0.type.rawValue })")
  if ff.count == 2, let d = NSEvent(cgEvent: ff[0]), let u = NSEvent(cgEvent: ff[1]) {
    check(d.windowNumber == 10 && d.buttonNumber == 2, "the down: AppKit window 10, middle button")
    check(u.windowNumber == d.windowNumber, "the recovery up after \(braveClicks) clicks: the same AppKit window as the down (down \(d.windowNumber), up \(u.windowNumber))")
    check(u.locationInWindow == d.locationInWindow && ff[1].location == ff[0].location && u.buttonNumber == 2, "the recovery up: the same point, at the press location, middle button")
  }
  let expected = Array(repeating: [CGEventType.leftMouseDown, .leftMouseUp], count: braveClicks).flatMap { $0 }
  check(br == expected, "Brave's \(braveClicks) clicks went out, in order (\(br.count) events)")
}
