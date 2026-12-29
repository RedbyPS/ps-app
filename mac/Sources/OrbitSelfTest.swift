import AppKit
import CryptoKit

// Self test area "orbit" (PS_SELFTEST_ONLY=orbit, main.swift): the Dynamic Orb in a test copy, Master 1.88. Until now its proof
// was offline renders (tests/orbit-*); this drives the live orb, its island, menus, History and the Unable to launch card.
//
// What it never does: no real hook, no real file of the developer's, no real Terminal, Orca or clipboard, no keyboard, no sound.
//  - The feed is the real OrbitFeed in a temp home inside the test folder (OrbitTest.feed): its hooks go into that home's own
//    .claude and .codex (the real ~/.claude/settings.json and ~/.codex/config.toml are fingerprinted before and after and must
//    not change), every program, Apple event and app activation is recorded instead of done (OrbitFx), Orca is not there.
//  - The chats are fixtures: drop files written into the temp inbox, exactly as the hook script writes them, plus a History
//    file and session files in the temp home. All fictional.
//  - Mouse events go straight to the test copy's own parked windows (NSWindow.sendEvent, or the app's own queue for a
//    button that tracks); the pointer the orb reads is OrbitTest.pointer. Nothing is posted to the system, so the developer's pointer
//    and keyboard are never touched. Escape is sent through the app (NSApp.sendEvent), never typed.
//  - The orb's settings and its kept arrangement live in a suite of the test's own (OrbitTest.defaults), never com.cincee.ps.
//  - Sounds: Orbit.play only writes the name down in a test copy (OrbitTest.heard).
// Pictures: orbit-*.png in the test folder.

enum OrbitTest {
  /// This test copy runs the orbit area.
  static let on = IS_TEST_COPY && ProcessInfo.processInfo.environment["PS_SELFTEST_ONLY"] == "orbit"
  /// The pointer the orb, its card and the check-in stage read (screen points, Cocoa), nil: the real one.
  static var pointer: NSPoint?
  static var mouse: NSPoint { pointer ?? NSEvent.mouseLocation }
  /// What Copy path and Copy launch command would have put on the clipboard (a test copy never touches it).
  static var clipboard: [String] = []
  /// The orb's sounds, written down instead of played.
  static var heard: [String] = []
  static let suite = "master-selftest-orbit"
  static let defaults: UserDefaults = UserDefaults(suiteName: suite) ?? UserDefaults()
  static let dir = URL(fileURLWithPath: ProcessInfo.processInfo.environment["PS_SELFTEST"] ?? NSTemporaryDirectory())
  static let home = dir.appendingPathComponent("orbit-home", isDirectory: true)

  /// Every outside effect of the feed, recorded (any thread).
  final class Rec {
    let lock = NSLock()
    var runs: [[String]] = [], scripts: [String] = [], activated: [String] = [], asked: [(String, Bool)] = []
    var may: OSStatus = noErr
    var answer: String? = "ok"
    var claude = true, codex = true
    func sync<T>(_ f: () -> T) -> T { lock.lock(); defer { lock.unlock() }; return f() }
  }
  static let rec = Rec()

  /// The developer's real files, fingerprinted before the feed ever starts (read only): size, time and a hash, or "none".
  static var realBefore: [String: String] = [:]
  static let realFiles = [".claude/settings.json", ".codex/config.toml"]
  static func fingerprint(_ rel: String) -> String {
    let u = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(rel)
    guard let a = try? FileManager.default.attributesOfItem(atPath: u.path), let d = FileManager.default.contents(atPath: u.path) else { return "none" }
    let t = (a[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0
    return "\(d.count) \(t) " + SHA256.hash(data: d).map { String(format: "%02x", $0) }.joined().prefix(16)
  }
  /// The orb's keys in the real com.cincee.ps defaults (read only), before and after.
  static var realKeysBefore: [String: Data?] = [:]
  static func realKeys() -> [String: Data?] {
    var out: [String: Data?] = [:]
    for k in [OrbitFeed.prefsKey, OrbFreeSaved.key] {
      let o = UserDefaults.standard.object(forKey: k)
      out[k] = o.flatMap { ($0 as? Data) ?? ($0 as? String).map { Data($0.utf8) } ?? (try? PropertyListSerialization.data(fromPropertyList: $0, format: .binary, options: 0)) }
    }
    return out
  }

  // ---------- the fixtures (fictional) ----------
  static let sidA = "aaaaaaaa-1111-4111-8111-00000000000a", sidB = "bbbbbbbb-2222-4222-8222-00000000000b"
  static let sidC = "cccccccc-3333-4333-8333-00000000000c", sidD = "dddddddd-4444-4444-8444-00000000000d"
  static let sidH1 = "11111111-aaaa-4aaa-8aaa-000000000001", sidH3 = "33333333-aaaa-4aaa-8aaa-000000000003"
  static let sidH4 = "44444444-aaaa-4aaa-8aaa-000000000004", sidH5 = "55555555-aaaa-4aaa-8aaa-000000000005"
  static var folderA: String { home.appendingPathComponent("Projects/sync app").path }
  static var folderB: String { home.appendingPathComponent("Projects/plans").path }
  static var folderH1: String { home.appendingPathComponent("Projects/release notes").path }
  static var folderGone: String { home.appendingPathComponent("Projects/moved away").path }
  static func claudeTranscript(_ cwd: String, _ sid: String) -> URL {
    let enc = cwd.map { $0 == "/" || $0 == "." ? "-" : String($0) }.joined()
    return home.appendingPathComponent(".claude/projects").appendingPathComponent(enc).appendingPathComponent(sid + ".jsonl")
  }
  static func put(_ u: URL, _ text: String) {
    try? FileManager.default.createDirectory(at: u.deletingLastPathComponent(), withIntermediateDirectories: true)
    try? text.write(to: u, atomically: true, encoding: .utf8)
  }
  static func transcriptLines(_ words: [String]) -> String {
    let iso = ISO8601DateFormatter(); iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    var t = Date().addingTimeInterval(-3600)
    return words.enumerated().map { i, w -> String in
      t = t.addingTimeInterval(120)
      let o: [String: Any] = i % 2 == 0
        ? ["type": "user", "timestamp": iso.string(from: t), "message": ["role": "user", "content": w]]
        : ["type": "assistant", "timestamp": iso.string(from: t), "message": ["role": "assistant", "content": [["type": "text", "text": w]]]]
      return String(decoding: (try? JSONSerialization.data(withJSONObject: o)) ?? Data(), as: UTF8.self)
    }.joined(separator: "\n") + "\n"
  }

  /// The orbit area's feed: the real feed in the temp home, every outside effect recorded. Called once, when the feed is
  /// first made (Master starting), so the fixtures and the fingerprints are in place before it starts.
  static func feed() -> OrbitFeed {
    let fm = FileManager.default
    for f in realFiles { realBefore[f] = fingerprint(f) }
    realKeysBefore = realKeys()
    defaults.removePersistentDomain(forName: suite)
    try? fm.removeItem(at: home)
    // the tools are "installed" in the temp home only, each with a settings file of its own
    put(home.appendingPathComponent(".claude/settings.json"), "{\n  \"model\": \"fixture\"\n}\n")
    put(home.appendingPathComponent(".codex/config.toml"), "model = \"fixture\"\n")
    for d in [folderA, folderB, folderH1, home.appendingPathComponent("Projects/lost session").path, home.appendingPathComponent("Projects/review").path] {
      try? fm.createDirectory(atPath: d, withIntermediateDirectories: true)
    }
    put(claudeTranscript(folderA, sidA), transcriptLines(["Please plan the zebra crossing fix for the sync app", "Here is a plan for the zebra crossing fix", "Go ahead"]))
    put(claudeTranscript(folderH1, sidH1), transcriptLines(["Write the release notes for the fictional app", "Done, the notes are in NOTES.md"]))
    // History (closed chats), newest first by closedAt: each one a way Launch in CLI can end
    let now = Date().timeIntervalSince1970
    func h(_ id: String, _ agent: String, _ title: String, _ cwd: String, _ sid: String, ago: Double) -> [String: Any] {
      ["id": id, "agent": agent, "title": title, "state": "done", "folder": (cwd as NSString).lastPathComponent, "cwd": cwd, "sessionId": sid, "orcaId": "", "paneKey": "",
       "orcaKind": "", "host": "", "since": now - ago - 600, "closedAt": now - ago, "alive": false]
    }
    let hist = [h("claude:\(sidH1)", "claude", "Write release notes", folderH1, sidH1, ago: 1800),
                h("claude:nosession", "claude", "Old spike", folderH1, "", ago: 3600),
                h("claude:\(sidH3)", "claude", "Moved project", folderGone, sidH3, ago: 5400),
                h("claude:\(sidH4)", "claude", "Lost session", home.appendingPathComponent("Projects/lost session").path, sidH4, ago: 7200),
                h("codex:\(sidH5)", "codex", "Codex review", home.appendingPathComponent("Projects/review").path, sidH5, ago: 9000)]
    put(OrbitPaths(home: home).history, String(decoding: (try? JSONSerialization.data(withJSONObject: hist)) ?? Data("[]".utf8), as: UTF8.self))
    let f = OrbitFeed(home: home, test: false)
    f.fx.watchApps = false
    f.fx.defaults = defaults
    f.fx.orcaCLI = { nil }                                                  // no Orca: it is never asked or brought forward
    f.fx.run = { path, args, _ in
      rec.sync { rec.runs.append([path] + args) }
      if path.hasSuffix("/claude"), args == ["--version"] { return (0, Data("2.1.341 (Claude Code)\n".utf8)) }
      if args.first == "-lc", args.count > 1 {                              // "is claude (codex) on the PATH?"
        let on = rec.sync { args[1].contains("command -v claude") ? rec.claude : args[1].contains("command -v codex") ? rec.codex : false }
        return (on ? 0 : 1, Data())
      }
      return nil                                                            // anything else: as if it could not start
    }
    f.fx.osascript = { s, _ in rec.sync { rec.scripts.append(s); return rec.answer } }
    f.fx.automation = { b, ask in rec.sync { rec.asked.append((b, ask)); return rec.may } }
    f.fx.isRunning = { b in b == OrbitFeedCore.terminalBundle }             // as if the CLI app ran: nothing is started
    f.fx.activate = { b in rec.sync { rec.activated.append(b) } }
    masterLog("Master orbit: self test feed in its own temp home")
    return f
  }

  /// One chat event as the hook script writes it into the inbox (a name, an id, a state; never a chat's words).
  static func drop(_ n: Int, tool: String, sid: String, sig: String, event: String, title: String, cwd: String, pid: Int32 = 0) {
    let o: [String: Any] = ["tool": tool, "id": sid, "sig": sig, "event": event, "title": title, "cwd": cwd, "pid": Int(pid), "at": Date().timeIntervalSince1970]
    let line = String(decoding: (try? JSONSerialization.data(withJSONObject: o)) ?? Data(), as: UTF8.self)
    let name = "\(Int(Date().timeIntervalSince1970)).\(n).drop"
    let tmp = home.appendingPathComponent("Library/PS/orbit/.\(name)")
    put(tmp, line + "\n")
    try? FileManager.default.createDirectory(at: OrbitPaths(home: home).inbox, withIntermediateDirectories: true)
    try? FileManager.default.moveItem(at: tmp, to: OrbitPaths(home: home).inbox.appendingPathComponent(name))
  }
}

extension SelfTest {
  static func orbitCheck(_ a: App, _ dir: String, _ done: @escaping () -> Void) {
    var r: [(String, Bool)] = []
    var notes: [String] = []
    let O = Orbit.shared, feed = OrbitFeed.shared, T = OrbitTest.self, rec = OrbitTest.rec
    var evn = 7000
    func later(_ s: Double, _ f: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: f) }
    func check(_ name: String, _ ok: Bool, _ info: String = "") { r.append((name, ok)); if !ok || !info.isEmpty { notes.append("\(name): \(info)") } }
    func now() -> Double { CACurrentMediaTime() }
    /// Waits for `cond` (polled every 50 ms) up to `max` seconds, then calls back with whether it came.
    func wait(_ max: Double, _ cond: @escaping () -> Bool, _ f: @escaping (Bool) -> Void) {
      let end = Date().addingTimeInterval(max)
      func poll() { if cond() { f(true) } else if Date() > end { f(false) } else { later(0.05, poll) } }
      poll()
    }
    var steps: [(String, (@escaping () -> Void) -> Void)] = []
    func step(_ name: String, _ f: @escaping (@escaping () -> Void) -> Void) { steps.append((name, f)) }
    func run(_ i: Int) {
      guard i < steps.count else { return finish() }
      print("  ORBIT STEP: \(steps[i].0)")
      steps[i].1 { later(0.15) { run(i + 1) } }
    }

    // ---------- the pointer and events into the test copy's own parked windows ----------
    func E() -> OrbitEngine? { O.testEngine }
    func screen(_ p: CGPoint) -> NSPoint { OrbZones.toScreen(p, frame: O.testScreenFrame) }
    func send(_ w: NSWindow?, _ t: NSEvent.EventType, at s: NSPoint, clicks: Int = 1) {
      guard let w else { return }
      T.pointer = s
      let f = Island.unparked(w.frame)
      evn += 1
      if let e = NSEvent.mouseEvent(with: t, location: NSPoint(x: s.x - f.minX, y: s.y - f.minY), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                    windowNumber: w.windowNumber, context: nil, eventNumber: evn, clickCount: clicks, pressure: t == .leftMouseUp || t == .rightMouseUp ? 0 : 1) { w.sendEvent(e) }
    }
    /// Through the app (its local monitors see it, as a click would), for a button that tracks the mouse or a click outside.
    func appClick(_ w: NSWindow?, at s: NSPoint, post: Bool) {
      guard let w else { return }
      T.pointer = s
      let f = Island.unparked(w.frame), loc = NSPoint(x: s.x - f.minX, y: s.y - f.minY)
      for t in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
        evn += 1
        guard let e = NSEvent.mouseEvent(with: t, location: loc, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: w.windowNumber,
                                         context: nil, eventNumber: evn, clickCount: 1, pressure: t == .leftMouseUp ? 0 : 1) else { continue }
        if post { NSApp.postEvent(e, atStart: false) } else { NSApp.sendEvent(e) }
      }
    }
    /// Escape through the app (its local monitors hear it); never typed, never posted to the system.
    func escape(_ w: NSWindow?) {
      guard let w else { return }
      // a test copy window that is key (the Tab list's overlay can be) would get the Escape after the monitors: give it up first
      if let k = NSApp.keyWindow { notes.append("key window given up before Escape: \(type(of: k))"); k.resignKey() }
      if let e = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: w.windowNumber,
                                  context: nil, characters: "\u{1b}", charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53) { NSApp.sendEvent(e) }
    }
    func pillAt(_ id: String) -> NSPoint? { E()?.pill(id).map { screen(CGPoint(x: $0.px, y: $0.py)) } }
    func orbAt() -> NSPoint? { E().map { screen(CGPoint(x: $0.x, y: $0.y)) } }
    /// Drags along engine points, a step every 16 ms (as a real drag sends them), then calls back.
    func dragPath(_ pts: [CGPoint], _ f: @escaping () -> Void) {
      var i = 0
      func next() {
        guard i < pts.count else { return f() }
        send(O.testPanel, .leftMouseDragged, at: screen(pts[i])); i += 1
        later(0.016, next)
      }
      next()
    }
    func line(_ a: CGPoint, _ b: CGPoint, _ n: Int) -> [CGPoint] { (1...n).map { k in CGPoint(x: a.x + (b.x - a.x) * CGFloat(k) / CGFloat(n), y: a.y + (b.y - a.y) * CGFloat(k) / CGFloat(n)) } }
    func offsets() -> [String: CGPoint] {
      guard let e = E() else { return [:] }
      return Dictionary(uniqueKeysWithValues: e.open.map { ($0.id, CGPoint(x: $0.px - e.x, y: $0.py - e.y)) })
    }
    func dist(_ a: CGPoint, _ b: CGPoint) -> CGFloat { hypot(a.x - b.x, a.y - b.y) }
    /// The window's layers drawn into a picture (CALayer.render: the orb's own layers, no window server).
    func picture(_ w: NSWindow?, _ name: String) -> NSBitmapImageRep? {
      guard let v = w?.contentView, v.bounds.width > 2, v.bounds.height > 2,
            let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(v.bounds.width * 2), pixelsHigh: Int(v.bounds.height * 2), bitsPerSample: 8, samplesPerPixel: 4,
                                       hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return nil }
      rep.size = v.bounds.size
      NSGraphicsContext.saveGraphicsState()
      if let ctx = NSGraphicsContext(bitmapImageRep: rep) {
        NSGraphicsContext.current = ctx
        if let l = v.layer { l.render(in: ctx.cgContext) } else { v.displayIgnoringOpacity(v.bounds, in: ctx) }
      }
      NSGraphicsContext.restoreGraphicsState()
      try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: "\(dir)/orbit-\(name).png"))
      return rep
    }
    /// A SwiftUI window (the check-in stage) drawn as the view draws itself.
    func viewPicture(_ w: NSWindow?, _ name: String) {
      guard let v = w?.contentView, v.bounds.width > 2, let b = v.bitmapImageRepForCachingDisplay(in: v.bounds) else { return }
      v.cacheDisplay(in: v.bounds, to: b)
      try? b.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: "\(dir)/orbit-\(name).png"))
    }
    /// Mean brightness (0 to 1) of the opaque pixels: the dark menus are dark.
    func darkness(_ rep: NSBitmapImageRep?) -> Double? {
      guard let rep else { return nil }
      var sum = 0.0, n = 0
      for y in stride(from: 0, to: rep.pixelsHigh, by: 3) { for x in stride(from: 0, to: rep.pixelsWide, by: 3) {
        guard let c = rep.colorAt(x: x, y: y), c.alphaComponent > 0.8 else { continue }
        sum += Double(0.2126 * c.redComponent + 0.7152 * c.greenComponent + 0.0722 * c.blueComponent); n += 1
      } }
      return n > 50 ? sum / Double(n) : nil
    }
    /// Every window of the test copy that is on screen right now is parked far off it (ScreenGuard).
    var parkedOk = true, parkedSeen = 0
    func parkSample(_ tag: String) {
      for w in NSApp.windows where w.isVisible && w.frame.width > 1 {
        parkedSeen += 1
        if w.frame.minX >= ScreenGuard.parkX / 2 { parkedOk = false; notes.append("on screen at \(tag): \(type(of: w)) \(w.frame)") }
      }
    }
    func clickMenuItem(_ id: String) -> Bool {
      guard OrbMenu.shared.isOpen, let w = OrbMenu.shared.testWindow, let v = w.contentView else { return false }
      let lines = OrbMenu.shared.testLines
      guard let i = lines.firstIndex(where: { $0.kind == .item && $0.id == id }) else { return false }
      let inView = NSPoint(x: v.bounds.midX, y: v.bounds.height - (OrbMenus.top(lines, i) + OrbMenus.lineH(lines[i]) / 2))
      let s = w.convertPoint(toScreen: v.convert(inView, to: nil))
      let f = w.frame, u = Island.unparked(f), real = NSPoint(x: s.x - f.minX + u.minX, y: s.y - f.minY + u.minY)
      send(w, .leftMouseDown, at: real); send(w, .leftMouseUp, at: real)
      return true
    }
    func rightClick(_ s: NSPoint?) { guard let s else { return }; send(O.testPanel, .rightMouseDown, at: s); send(O.testPanel, .rightMouseUp, at: s) }

    print("ORBIT CHECK:")
    // The orb moves by the display's own clock (a display link): with the screen locked or the display asleep no frame comes,
    // so nothing that moves can be checked. Said plainly, at the start and the end, rather than read as the orb's fault.
    func screenState() -> String {
      let locked = (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool ?? false
      return "screen \(locked ? "LOCKED" : "unlocked"), display \(CGDisplayIsAsleep(CGMainDisplayID()) != 0 ? "ASLEEP" : "awake")"
    }
    print("  ORBIT SCREEN AT START: \(screenState())")
    if Protected.front { notes.append("1Password or Signal is in front on this Mac at the start: the orb steps aside (correctly)") }

    // ---------- 0. the feed lives in the test's own temp home; the island is up ----------
    step("temp home and island") { next in
      check("feed-uses-the-test-home", feed.home.standardizedFileURL.path == T.home.standardizedFileURL.path, feed.home.path)
      let base: [String: Any] = ["mode": "notch", "private": false, "task": ["id": "t1", "title": "Send Lumi Botanics the homepage draft", "dim": false], "more": 1,
                                 "tasks": [["id": "t1", "title": "Send Lumi Botanics the homepage draft"], ["id": "t2", "title": "Invoice Northwind Silk for October"]],
                                 "mail": 2, "leads": 1, "event": NSNull()]
      Island.shared.fromPage(base)
      wait(4, { FileManager.default.fileExists(atPath: OrbitPaths(home: T.home).hook.path) && OrbitInstaller(p: OrbitPaths(home: T.home)).claudeOn() }) { hooked in
        let settings = (try? String(contentsOf: T.home.appendingPathComponent(".claude/settings.json"), encoding: .utf8)) ?? ""
        check("hooks-go-into-the-temp-home-only", hooked && settings.contains(OrbitFeedCore.marker))
        check("island-up-to-dock-into", OrbitIsland.dockRect() != nil)
        let e = E()
        check("first-launch-waits-in-the-island", e?.docked == true && e?.shown == false && e?.firstRun == .waiting, "docked=\(e?.docked ?? false) shown=\(e?.shown ?? false)")
        next()
      }
    }
    // ---------- 1. fixture chats arrive through the inbox; first run: out of the island, the card ----------
    step("fixture chats and first run") { next in
      T.drop(1, tool: "claude", sid: T.sidA, sig: "working", event: "UserPromptSubmit", title: "Fix sync bug", cwd: T.folderA)
      T.drop(2, tool: "claude", sid: T.sidB, sig: "done", event: "Stop", title: "Draft the plan", cwd: T.folderB)
      T.drop(3, tool: "codex", sid: T.sidC, sig: "need", event: "agent-turn-complete", title: "Review the island fit", cwd: T.folderA)
      T.drop(4, tool: "claude", sid: T.sidD, sig: "working", event: "UserPromptSubmit", title: "Tidy the docs", cwd: T.folderB, pid: getpid())   // "still runs"
      wait(6, { feed.chats.count == 4 }) { got in
        check("feed-reads-four-fixture-chats", got, "\(feed.chats.map { "\($0.title):\($0.state.rawValue)" })")
        let states = Set(feed.chats.map(\.state))
        check("three-states-orange-green-red", states == [.working, .done, .need])
        wait(9, { (E()?.card.vis == true && E()?.card.kind == .new) }) { carded in
          let e = E()
          check("pops-out-of-the-island-by-itself", e?.docked == false && e?.shown == true && O.testPanel?.isVisible == true)
          check("first-run-card-meet-dynamic-orb", carded, "firstRun=\(String(describing: e?.firstRun)) card=\(e?.card.vis ?? false)")
          check("a-branch-for-each-chat", (e?.open.count ?? 0) == 4 && (e?.open.allSatisfy { $0.visible } ?? false))
          parkSample("first run")
          _ = picture(O.testPanel, "first-run-card")
          // Got it (the card's own button, found where the orb's hit test says it is), then the dock tip's
          func dismiss(_ left: Int, _ f: @escaping () -> Void) {
            guard left > 0, let e = E(), e.card.vis, let cr = e.card.rect else { return f() }
            var at: CGPoint?
            for y in stride(from: cr.t, to: cr.b, by: 3) { for x in stride(from: cr.l, to: cr.r, by: 3) where at == nil { if e.hit(CGPoint(x: x, y: y), now: now()) == .cardClose { at = CGPoint(x: x, y: y) } } }
            guard let p = at else { notes.append("no Got it found on the \(e.card.kind.rawValue) card"); return f() }
            let kind = e.card.kind
            send(O.testPanel, .leftMouseDown, at: screen(p)); send(O.testPanel, .leftMouseUp, at: screen(p))
            wait(2.5, { E()?.card.vis != true || E()?.card.kind != kind }) { _ in later(0.4) { dismiss(left - 1, f) } }
          }
          dismiss(3) {
            let e = E()
            check("got-it-closes-the-card-and-the-tip", e?.card.vis != true && e?.prefs.whatsNewSeen == true, "firstRun=\(String(describing: e?.firstRun))")
            next()
          }
        }
      }
    }
    // ---------- 2. six layouts ----------
    var branchesShape: [String: CGPoint] = [:]
    step("six layouts") { next in
      var shapes: [OrbLayout: [String: CGPoint]] = [:]
      var okAll = true
      func one(_ i: Int) {
        let all = OrbLayout.allCases
        guard i < all.count, let e = E() else {
          // each layout puts the chats somewhere else
          var differ = true
          for (x, a) in shapes { for (y, b) in shapes where x.rawValue < y.rawValue {
            let d = a.keys.reduce(CGFloat(0)) { $0 + dist(a[$1] ?? .zero, b[$1] ?? .zero) }
            if d < 24 { differ = false; notes.append("\(x.rawValue) and \(y.rawValue) put the chats in the same places") }
          } }
          check("six-layouts-each-its-own-arrangement", shapes.count == 6 && differ)
          check("six-layouts-each-holds-its-rule", okAll)
          var p = E()?.prefs ?? OrbitPrefs(); p.layout = .branches; O.testLive(p)
          return later(1.6) { branchesShape = offsets(); next() }
        }
        let L = all[i]
        var p = e.prefs; p.layout = L
        O.testLive(p)
        later(1.8) {
          guard let e = E() else { return one(i + 1) }
          let pills = e.open, off = offsets()
          shapes[L] = off
          let d = pills.map { hypot($0.px - e.x, $0.py - e.y) }
          let spread = (d.max() ?? 0) - (d.min() ?? 0)
          let xs = pills.map(\.px), ys = pills.map(\.py)
          func groups(_ v: [CGFloat]) -> Int { var g: [CGFloat] = []; for x in v.sorted() where !g.contains(where: { abs($0 - x) < 2 }) { g.append(x) }; return g.count }
          var ok: Bool
          var why = ""
          switch L {
          case .branches: ok = e.curveK > 0.9 && e.lineK > 0.9; why = "curve \(e.curveK) line \(e.lineK)"
          case .straight: ok = e.curveK < 0.1 && e.lineK > 0.9; why = "curve \(e.curveK) line \(e.lineK)"
          case .grid: ok = groups(xs) <= 2 && groups(ys) <= 2 && Set(pills.map { "\(Int($0.w))x\(Int($0.h))" }).count == 1; why = "cols \(groups(xs)) rows \(groups(ys))"
          case .stack: ok = groups(xs) == 1 && groups(ys) == 4; why = "x groups \(groups(xs)) y groups \(groups(ys))"
          case .ring: ok = spread < 4; why = "radius spread \(spread)"
          case .dots: ok = spread < 4 && pills.allSatisfy { max($0.w, $0.h) <= 26 }; why = "radius spread \(spread) sizes \(pills.map { Int(max($0.w, $0.h)) })"
          }
          ok = ok && pills.count == 4 && pills.allSatisfy { $0.visible && $0.alpha > 0.5 } && e.layout == L
          if !ok { okAll = false; notes.append("layout \(L.rawValue): \(why)") }
          r.append(("layout-\(L.rawValue)", ok))
          _ = picture(O.testPanel, "layout-\(L.rawValue)")
          one(i + 1)
        }
      }
      one(0)
    }
    // ---------- 3. zero gravity: a chat picked up with no hold, the others drift, the soft pull home; it settles ----------
    var dragged = "", other = ""
    step("zero gravity drag and the soft pull") { next in
      guard let e = E(), e.open.count == 4 else { check("zero-gravity-drag", false, "no chats"); return next() }
      let P = e.open[0]
      let Q = e.open.dropFirst().min { dist(CGPoint(x: $0.px, y: $0.py), CGPoint(x: P.px, y: P.py)) < dist(CGPoint(x: $1.px, y: $1.py), CGPoint(x: P.px, y: P.py)) }!
      dragged = P.id; other = Q.id
      let orb0 = CGPoint(x: e.x, y: e.y)
      let start = CGPoint(x: P.px, y: P.py), others0 = Dictionary(uniqueKeysWithValues: e.open.filter { $0.id != P.id }.map { ($0.id, CGPoint(x: $0.px, y: $0.py)) })
      send(O.testPanel, .leftMouseDown, at: screen(start))
      // next to Q, its edge on Q's but its middle clear of it: Q is pushed, nothing sticks
      let beside = CGPoint(x: Q.px, y: Q.py + Q.h / 2 + P.h / 2 - 6)
      dragPath(line(start, CGPoint(x: start.x + 3, y: start.y), 2) + line(CGPoint(x: start.x + 3, y: start.y), beside, 24)) {
        later(0.5) {
          guard let e = E(), let p = e.pill(P.id) else { return next() }
          check("picked-up-with-no-hold", e.draggingPill && e.free.custom)
          check("dragged-chat-follows-the-pointer", dist(CGPoint(x: p.px, y: p.py), beside) < 6, "\(Int(p.px)),\(Int(p.py)) vs \(Int(beside.x)),\(Int(beside.y))")
          let drift = others0.map { id, s in e.pill(id).map { dist(CGPoint(x: $0.px, y: $0.py), s) } ?? 0 }.max() ?? 0
          check("others-drift-in-zero-gravity", drift > 3 && dist(CGPoint(x: e.x, y: e.y), orb0) < 0.5, "most drift \(Int(drift))")
          check("no-stick-when-only-touching", e.draggingPill && e.free.cluster(of: P.id) == nil)
          // away from everything, still held: the pushed ones are pulled softly back towards their own place
          func home(_ id: String) -> CGFloat { guard let b = E()?.free.bodies[id] else { return 0 }; return hypot(b.x - b.hx, b.y - b.hy) }
          let ids = Array(others0.keys), d1 = ids.map(home)
          let far = CGPoint(x: e.x + (e.x - beside.x) * 0.2, y: e.y + 170 * (beside.y > e.y ? -1 : 1))
          dragPath(line(beside, far, 20)) {
            later(1.6) {
              let d2 = ids.map(home)
              let pulled = zip(d1, d2).contains { $0 - $1 > 2 } && zip(d1, d2).allSatisfy { $1 <= $0 + 1.5 }
              check("soft-pull-home-while-dragging", pulled && (d1.max() ?? 0) > 3, "from home \(d1.map { Int($0) }) to \(d2.map { Int($0) })")
              send(O.testPanel, .leftMouseUp, at: screen(far))
              // let go: everything eases to a stop and freezes; the display link stops (no work while it rests)
              wait(5, { !O.testTicking }) { rested in
                let a1 = offsets()
                later(0.6) {
                  let a2 = offsets(), moved = a1.keys.map { dist(a1[$0] ?? .zero, a2[$0] ?? .zero) }.max() ?? 99
                  check("let-go-settles-and-freezes", rested && moved < 0.5 && !O.testTicking, "moved \(moved) after rest")
                  _ = picture(O.testPanel, "zero-gravity-settled")
                  next()
                }
              }
            }
          }
        }
      }
    }
    // ---------- 4. clusters ----------
    step("clusters") { next in
      guard let e = E(), let p = e.pill(dragged), let q = e.pill(other) else { check("clusters", false); return next() }
      let s = CGPoint(x: p.px, y: p.py), onto = CGPoint(x: q.px, y: q.py)
      send(O.testPanel, .leftMouseDown, at: screen(s))
      dragPath(line(s, CGPoint(x: s.x + 4, y: s.y), 2) + line(CGPoint(x: s.x + 4, y: s.y), onto, 26)) {
        later(0.5) {
          guard let e = E() else { return next() }
          let k = e.free.cluster(of: dragged)
          check("dropped-on-another-they-stick", k != nil && k == e.free.cluster(of: other))
          let q0 = e.pill(other).map { CGPoint(x: $0.px, y: $0.py) } ?? .zero
          let to = CGPoint(x: onto.x + 60, y: onto.y + 20)
          dragPath(line(onto, to, 14)) {
            later(0.5) {
              let q1 = E()?.pill(other).map { CGPoint(x: $0.px, y: $0.py) } ?? .zero
              check("a-cluster-moves-as-one", abs(q1.x - q0.x - 60) < 6 && abs(q1.y - q0.y - 20) < 6, "moved \(Int(q1.x - q0.x)),\(Int(q1.y - q0.y))")
              send(O.testPanel, .leftMouseUp, at: screen(to))
              wait(5, { !O.testTicking }) { _ in
                // picking one up pulls it free
                guard let e = E(), let m = e.pill(other) else { return next() }
                let ms = CGPoint(x: m.px, y: m.py)
                let hit = e.hit(ms, now: now())
                guard case .pill(let grabbed) = hit else { check("picking-one-pulls-it-free", false, "\(hit)"); return next() }
                send(O.testPanel, .leftMouseDown, at: screen(ms))
                let away = CGPoint(x: ms.x - 40, y: ms.y + 120)
                dragPath(line(ms, CGPoint(x: ms.x, y: ms.y + 6), 2) + line(CGPoint(x: ms.x, y: ms.y + 6), away, 20)) {
                  send(O.testPanel, .leftMouseUp, at: screen(away))
                  later(0.4) {
                    check("picking-one-pulls-it-free", E()?.free.cluster(of: grabbed) == nil)
                    // stick them again for the restart check
                    guard let e = E(), let a1 = e.pill(dragged), let b1 = e.pill(other) else { return next() }
                    let s2 = CGPoint(x: a1.px, y: a1.py), t2 = CGPoint(x: b1.px, y: b1.py)
                    send(O.testPanel, .leftMouseDown, at: screen(s2))
                    dragPath(line(s2, CGPoint(x: s2.x + 4, y: s2.y), 2) + line(CGPoint(x: s2.x + 4, y: s2.y), t2, 22)) {
                      send(O.testPanel, .leftMouseUp, at: screen(t2))
                      wait(5, { !O.testTicking }) { _ in _ = picture(O.testPanel, "cluster"); next() }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    // ---------- 5. the arrangement survives a restart (orbpersist), in the test's own suite ----------
    step("restart keeps the arrangement") { next in
      later(0.4) {
        let kept = OrbFreeSaved.load(T.defaults), before = offsets()
        let clustersBefore = E()?.free.clusters.count ?? 0
        check("arrangement-kept-when-it-settles", kept != nil && Set(kept?.places.map(\.id) ?? []) == Set(before.keys), "kept \(kept?.places.count ?? 0) of \(before.count)")
        O.testRestart()
        wait(6, { (E()?.open.count ?? 0) == 4 && !O.testTicking }) { _ in
          later(0.5) {
            let after = offsets()
            let worst = before.keys.map { dist(before[$0] ?? .zero, after[$0] ?? CGPoint(x: 9999, y: 9999)) }.max() ?? 999
            check("restart-keeps-the-arrangement", kept != nil && before.count == 4 && clustersBefore > 0 && worst < 3 && (E()?.free.clusters.count ?? 0) == clustersBefore, "worst \(Int(worst)) pt, clusters \(E()?.free.clusters.count ?? -1) of \(clustersBefore)")
            _ = picture(O.testPanel, "after-restart")
            next()
          }
        }
      }
    }
    // ---------- 6. the dark menu, Tidy up ----------
    step("dark menu and Tidy up") { next in
      rightClick(orbAt())
      wait(1.5, { OrbMenu.shared.isOpen }) { open in
        let lines = OrbMenu.shared.testLines
        check("right-click-opens-the-dark-menu", open && lines.first?.title == "DYNAMIC ORB · 4 CHATS", lines.first?.title ?? "none")
        check("menu-offers-history-settings-tidy", ["history", "settings", "tidy"].allSatisfy { id in lines.contains { $0.id == id } } && lines.first { $0.id == "tidy" }?.key == nil)
        later(0.35) {
          let pic = picture(OrbMenu.shared.testWindow, "menu-circle")
          let dk = darkness(pic)
          check("the-menu-is-dark", (dk ?? 1) < 0.3, "brightness \(dk.map { String(format: "%.2f", $0) } ?? "none")")
          check("menu-never-takes-the-keyboard-in-a-test-copy", OrbMenu.shared.testWindow?.isKeyWindow == false && !NSApp.isActive)
          parkSample("menu")
          let hadKept = OrbFreeSaved.load(T.defaults) != nil
          let clicked = clickMenuItem("tidy")
          wait(4, { !(E()?.free.custom ?? true) && !O.testTicking }) { _ in
            later(0.8) {
              let now1 = offsets()
              let worst = branchesShape.keys.map { dist(branchesShape[$0] ?? .zero, now1[$0] ?? CGPoint(x: 9999, y: 0)) }.max() ?? 999
              check("tidy-up-back-into-the-layout", clicked && worst < 4, "worst \(Int(worst)) pt")
              check("tidy-up-clears-the-kept-arrangement", hadKept && clicked && OrbFreeSaved.load(T.defaults) == nil)
              rightClick(orbAt())
              wait(1.5, { OrbMenu.shared.isOpen }) { reopened in
                check("menu-says-already-tidy", OrbMenu.shared.testLines.first { $0.id == "tidy" }?.key == OrbWords.menuTidyAlready)
                // Escape (the menu's own key handling, as the keyboard would send it to it)
                if let w = OrbMenu.shared.testWindow, let ev = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: w.windowNumber, context: nil, characters: "\u{1b}", charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53) { w.sendEvent(ev) }
                wait(1, { !OrbMenu.shared.isOpen }) { closed in check("escape-closes-the-menu", reopened && closed); next() }
              }
            }
          }
        }
      }
    }
    // ---------- 7. a chat's menu, Launch in CLI with the exact command ----------
    step("chat menu and Launch in CLI") { next in
      let A = "claude:\(T.sidA)"
      rightClick(pillAt(A))
      wait(1.5, { OrbMenu.shared.isOpen }) { open in
        let lines = OrbMenu.shared.testLines
        check("chat-menu-open-launch-close", open && lines.first?.title == "Fix sync bug" && lines.contains { $0.id == "open" } && lines.last?.id == "close" && lines.last?.danger == true,
              lines.map { "\($0.id):\($0.title):\($0.key ?? "")" }.joined(separator: ","))
        _ = picture(OrbMenu.shared.testWindow, "menu-chat")
        let scripts0 = rec.sync { rec.scripts.count }
        let viaMenu = lines.contains { $0.id == "launch" }
        if viaMenu { _ = clickMenuItem("launch") } else { OrbMenu.shared.close(animated: false); feed.launchCLI(A); notes.append("no Launch in CLI item for an open chat: called as the menu would") }
        wait(4, { rec.sync { rec.scripts.count } > scripts0 }) { ran in
          // Gate 2 (Astra 5): the do script is picked by what it is (round 2 finding 9: Master's own activate step is native now)
          let script = rec.sync { rec.scripts.dropFirst(scripts0).first { $0.contains("do script") } } ?? ""
          let cmd = "cd '\(T.folderA)' && claude --resume \(T.sidA)"             // written out by hand: the exact command
          check("launch-in-cli-runs-the-exact-command", ran && script.contains("do script \"\(cmd)\"") && script.contains("tell application id \"com.apple.Terminal\""), script.replacingOccurrences(of: "\n", with: " | "))
          check("launch-asks-macos-only-on-the-click", rec.sync { rec.asked.last.map { $0.0 == OrbitFeedCore.terminalBundle && $0.1 } ?? false })
          wait(2, { OrbToast.shared.testWindow?.isVisible == true }) { toast in
            check("launching-note-shows", toast && OrbToast.shared.shownTitle == "Fix sync bug" && OrbToast.shared.shownApp == OrbitFeedCore.cliName, "\(OrbToast.shared.shownTitle) in \(OrbToast.shared.shownApp)")
            parkSample("toast")
            later(2.8) { next() }
          }
        }
      }
    }
    // ---------- 8. Close task, History, search, Back ----------
    step("History, search and Back") { next in
      let B = "claude:\(T.sidB)"
      rightClick(pillAt(B))
      wait(1.5, { OrbMenu.shared.isOpen }) { _ in
        _ = clickMenuItem("close")
        wait(3, { feed.history.first?.id == B && feed.chats.count == 3 }) { closed in
          check("close-task-folds-it-into-history", closed)
          rightClick(orbAt())
          wait(1.5, { OrbMenu.shared.isOpen }) { _ in
            let menuAt = OrbMenu.shared.lastAt
            _ = clickMenuItem("history")
            wait(2, { OrbitHistory.shared.isOpen && !OrbitHistory.shared.testRows.isEmpty }) { open in
              let rows = OrbitHistory.shared.testRows
              check("history-opens-newest-first", open && rows.first?.title == "Draft the plan" && rows.count == 6, rows.map(\.title).joined(separator: ", "))
              check("history-badges-launch-in-cli", rows.first { $0.title == "Write release notes" }?.badge == OrbWords.launchInCLI)
              later(0.3) {
                _ = picture(OrbitHistory.shared.testWindow, "history")
                parkSample("history")
                OrbitHistory.shared.testType("zebra")
                wait(4, { OrbitHistory.shared.testRows.contains { ($0.snippet ?? "").localizedCaseInsensitiveContains("zebra") } }) { found in
                  let hit = OrbitHistory.shared.testRows.first { ($0.snippet ?? "").localizedCaseInsensitiveContains("zebra") }
                  check("search-finds-words-inside-a-chat", found && hit?.title == "Fix sync bug", hit.map { "\($0.title): \($0.snippet ?? "")" } ?? "none")
                  _ = picture(OrbitHistory.shared.testWindow, "history-search")
                  OrbitHistory.shared.testType("release")
                  wait(3, { OrbitHistory.shared.testRows.first?.title == "Write release notes" }) { titled in
                    check("search-matches-titles", titled, OrbitHistory.shared.testRows.map(\.title).joined(separator: ", "))
                    // Back: a real click on its button (through the app's queue: the button tracks the mouse)
                    let b = OrbitHistory.shared.testBack, w = OrbitHistory.shared.testWindow
                    if let w {
                      let c = w.convertPoint(toScreen: b.convert(NSPoint(x: b.bounds.midX, y: b.bounds.midY), to: nil))
                      let f = w.frame, u = Island.unparked(f)
                      appClick(w, at: NSPoint(x: c.x - f.minX + u.minX, y: c.y - f.minY + u.minY), post: true)
                    }
                    wait(2, { !OrbitHistory.shared.isOpen && OrbMenu.shared.isOpen }) { back in
                      check("back-returns-to-the-menu", back && OrbMenu.shared.lastAt == menuAt)
                      _ = clickMenuItem("history")
                      wait(2, { OrbitHistory.shared.isOpen }) { wasOpen in
                        escape(OrbitHistory.shared.testWindow)
                        wait(1, { !OrbitHistory.shared.isOpen }) { gone in check("escape-closes-history", wasOpen && gone); next() }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    // ---------- 9. the Unable to launch card: every reason, Copy buttons, Try again, Escape and a click outside ----------
    step("Unable to launch card") { next in
      let H1 = "claude:\(T.sidH1)", D = "claude:\(T.sidD)"
      typealias Case = (name: String, id: String, want: OrbLaunch.Failure, set: () -> Void, reset: () -> Void)
      let cases: [Case] = [
        ("not-found", "claude:no-such-chat", .notFound, {}, {}),
        ("no-session", "claude:nosession", .noSession, {}, {}),
        ("still-running", D, .stillRunning, {}, {}),
        ("claude-not-installed", H1, .cliMissing("Claude Code"), { rec.sync { rec.claude = false } }, { rec.sync { rec.claude = true } }),
        ("codex-not-installed", "codex:\(T.sidH5)", .cliMissing("Codex"), { rec.sync { rec.codex = false } }, { rec.sync { rec.codex = true } }),
        ("folder-gone", "claude:\(T.sidH3)", .folderMissing, {}, {}),
        ("session-file-gone", "claude:\(T.sidH4)", .sessionMissing, {}, {}),
        ("may-not-control-the-cli", H1, .permissionOff, { rec.sync { rec.may = OSStatus(errAEEventNotPermitted) } }, { rec.sync { rec.may = noErr } }),
        ("cli-did-not-start-it", H1, .didNotStart, { rec.sync { rec.answer = nil } }, { rec.sync { rec.answer = "ok" } })]
      func cardUp(_ want: OrbLaunch.Failure) -> Bool { OrbitLaunchCard.shared.card?.failure == want && IslandCheckIn.shared.isOpen && IslandCheckIn.shared.kind == .launch }
      func one(_ i: Int) {
        guard i < cases.count else { return next() }
        let c = cases[i]
        c.set()
        feed.launchCLI(c.id)
        wait(4, { cardUp(c.want) }) { up in
          check("unable-card-\(c.name)", up, "card \(OrbitLaunchCard.shared.card.map { $0.failure.log } ?? "none")")
          later(1.3) {   // the morph out of the island has settled
            viewPicture(IslandCheckIn.shared.window, "unable-\(c.name)")
            parkSample("card")
            func fold(_ how: String, _ f: @escaping () -> Void) {
              if how == "escape" { escape(IslandCheckIn.shared.window) }
              else if let card = IslandCheckIn.shared.cardOnScreen { appClick(O.testPanel, at: NSPoint(x: card.minX - 160, y: card.minY - 120), post: false) }
              wait(2.5, { !IslandCheckIn.shared.isOpen && OrbitLaunchCard.shared.card == nil }) { gone in check("unable-card-\(c.name)-folds-back-on-\(how)", gone); c.reset(); later(0.3, f) }
            }
            if c.want == .didNotStart, let card = IslandCheckIn.shared.cardOnScreen, let w = IslandCheckIn.shared.window {
              // the card's own buttons, clicked where they are drawn (bottom row: 22 in, 20 up, 30 tall, 8 apart)
              let font = NSFont.systemFont(ofSize: 12.5, weight: .semibold)
              func width(_ s: String) -> CGFloat { 28 + ceil((s as NSString).size(withAttributes: [.font: font]).width) }
              let y = card.minY + 20 + 15, w0 = width(OrbLaunch.copyPath), w1 = width(OrbLaunch.copyCommand), w2 = width(OrbLaunch.tryAgain)
              let path = T.claudeTranscript(T.folderH1, T.sidH1).path, cmd = "cd '\(T.folderH1)' && claude --resume \(T.sidH1)"
              let realCount = NSPasteboard.general.changeCount
              appClick(w, at: NSPoint(x: card.minX + 22 + w0 / 2, y: y), post: true)
              later(0.5) {
                check("copy-path-copies-the-session-file", T.clipboard.last == path, T.clipboard.last ?? "nothing")
                appClick(w, at: NSPoint(x: card.minX + 22 + w0 + 8 + w1 / 2, y: y), post: true)
                later(0.5) {
                  check("copy-launch-command-copies-the-exact-command", T.clipboard.last == cmd, T.clipboard.last ?? "nothing")
                  check("real-clipboard-never-touched", NSPasteboard.general.changeCount == realCount)
                  viewPicture(w, "unable-copied")
                  let tries = rec.sync { rec.scripts.count }
                  appClick(w, at: NSPoint(x: card.maxX - 22 - w2 / 2, y: y), post: true)
                  wait(5, { rec.sync { rec.scripts.count } > tries && cardUp(.didNotStart) }) { again in
                    check("try-again-launches-again", again)
                    later(1.3) { fold("escape") { one(i + 1) } }
                  }
                }
              }
            } else {
              fold(i % 2 == 0 ? "escape" : "click-outside") { one(i + 1) }
            }
          }
        }
      }
      one(0)
    }
    // ---------- 10. into the island and out again ----------
    step("dock into the island and out") { next in
      guard let e = E(), let c = orbAt() else { check("dock", false); return next() }
      // a press that moves before the second is up does not pick it up
      send(O.testPanel, .leftMouseDown, at: c)
      later(0.25) {
        send(O.testPanel, .leftMouseDragged, at: NSPoint(x: c.x + 24, y: c.y))
        later(0.1) {
          check("no-hold-no-drag", E()?.mode == .idle && E()?.x == e.x)
          send(O.testPanel, .leftMouseUp, at: NSPoint(x: c.x + 24, y: c.y))
          later(0.6) {
            guard let e = E(), let c = orbAt(), let isl = e.zones.island else { check("hold-then-drop-on-island-docks", false, "no island zone"); return next() }
            send(O.testPanel, .leftMouseDown, at: c)
            later(1.15) {
              check("hold-one-second-picks-it-up", E()?.mode == .drag || E()?.mode == .press, "\(String(describing: E()?.mode))")
              let from = CGPoint(x: e.x, y: e.y), to = CGPoint(x: (isl.l + isl.r) / 2, y: (isl.t + isl.b) / 2)
              dragPath(line(from, to, 30)) {
                later(0.2) {
                  send(O.testPanel, .leftMouseUp, at: screen(to))
                  wait(4, { E()?.docked == true && OrbitIsland.blobCentre() != nil }) { docked in
                    check("dropped-on-the-island-it-tucks-in", docked && O.testPanel?.isVisible != true, "mode \(String(describing: E()?.mode))")
                    parkSample("docked")
                    OrbitIsland.onBlobClick?()
                    wait(4, { E()?.docked == false && E()?.shown == true && O.testPanel?.isVisible == true && E()?.mode == .idle }) { out in
                      check("blob-click-brings-it-out", out)
                      _ = picture(O.testPanel, "out-again")
                      next()
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    // ---------- 11. never over 1Password or Signal (simulated) ----------
    step("1Password and Signal") { next in
      rightClick(orbAt())
      wait(1.5, { OrbMenu.shared.isOpen }) { menuUp in
        let shownBefore = O.testPanel?.isVisible == true
        Protected.simulate(front: true, signal: false)
        later(0.3) {
          check("1password-front-everything-steps-aside", shownBefore && menuUp && O.testPanel?.isVisible != true && !OrbMenu.shared.isOpen && O.blocked)
          let scripts0 = rec.sync { rec.scripts.count }
          rightClick(T.pointer)
          feed.launchCLI("claude:\(T.sidA)")
          later(1.0) {
            check("1password-front-no-menu-no-launch-no-card", shownBefore && !OrbMenu.shared.isOpen && rec.sync { rec.scripts.count } == scripts0 && !IslandCheckIn.shared.isOpen)
            Protected.simulate(front: false, signal: false)
            wait(2, { O.testPanel?.isVisible == true }) { back in
              check("back-when-1password-goes", back)
              Protected.simulate(front: true, signal: true)
              later(0.3) {
                check("signal-front-it-steps-aside", back && O.testPanel?.isVisible != true && O.blocked)
                Protected.simulate(front: false, signal: false)
                wait(2, { O.testPanel?.isVisible == true }) { back2 in check("back-when-signal-goes", back2); next() }
              }
            }
          }
        }
      }
    }

    func finish() {
      T.pointer = nil
      // nothing outside the test copy: no program but the PATH and version questions, never Terminal or Orca brought forward
      let runs = rec.sync { rec.runs }
      let strange = runs.filter { !($0.count >= 2 && $0[1] == "-lc") && $0.last != "--version" }
      // Round 2 finding 9: Launch in CLI's checked native step brings the CLI app forward through fx.activate (recorded here,
      // never done), where it was an activate script before. Orca and every other app: never.
      check("no-program-started-terminal-and-orca-untouched", strange.isEmpty && rec.sync { rec.activated.allSatisfy { $0 == OrbitFeedCore.terminalBundle } }, strange.map { $0.joined(separator: " ") }.joined(separator: "; "))
      for f in T.realFiles { check("real-\(f.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ".", with: ""))-untouched", T.fingerprint(f) == T.realBefore[f], "\(T.realBefore[f] ?? "?") -> \(T.fingerprint(f))") }
      check("real-com-cincee-ps-orb-keys-untouched", T.realKeys() == T.realKeysBefore)
      check("every-orb-window-off-screen", parkedOk && parkedSeen > 5, "\(parkedSeen) windows seen")
      check("silent-sounds-only-written-down", !T.heard.isEmpty, "\(T.heard.count) asked: \(Set(T.heard).sorted().prefix(8).joined(separator: ","))")
      print("  ORBIT SCREEN AT END: \(screenState())")
      if screenState().contains("LOCKED") || screenState().contains("ASLEEP") {
        // not passes, and not the orb's fault: they could not run without display frames
        print("  ORBIT NOT RUN (no display frames, screen locked or asleep): " + r.filter { !$0.1 }.map(\.0).joined(separator: " "))
      }
      print("ORBIT CHECK:", r.map { "\($0.0)=\($0.1 ? "ok" : "FAIL")" }.joined(separator: " "))
      print("ORBIT NOTES:", notes.joined(separator: " | "))
      // put everything away: the test's own suite and temp home go, the windows are closed
      OrbMenu.shared.close(animated: false); OrbitHistory.shared.close(); OrbitLaunchCard.shared.close(sound: false); OrbToast.shared.hide()
      feed.stop()
      T.defaults.removePersistentDomain(forName: T.suite)
      later(0.6, done)
    }
    run(0)
  }
}
