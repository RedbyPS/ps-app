import Cocoa
import Carbon   // IsSecureEventInputEnabled (rarely says yes for other apps on macOS 27, see MiddleClickPauseCalm)

// The Force Touch middle click's mouse taps, inside Master since 1.90 (the developer, 14 Dec 2026: under Master's own Accessibility
// permission, no separate helper). Vendored from the engine that powered the "PS Middle Click" helper and the
// standalone PSMiddleClicker (~/Projects/middle-click at 167969a, Sources/Tap.swift); the click rules, browser only
// holding, drag replay, pressure handling, watchdog and pause rules are the same. What changed for Master:
// - Never relaunches anything (the helper started a fresh copy of itself; inside Master that would be Master): a tap that
//   cannot be made, or keeps timing out, is retried with bounded backoff and then stands down
//   (MiddleClickTapRecovery). MiddleClick.swift decides when the taps may exist at all (switch, permission, conflicts).
// - Mouse and pressure event types only (MiddleClickCore.clickTypes, pressureTypes), never a keyboard type. Master's
//   keyboard tap (TabWatch, main.swift) is a separate tap on its own thread and lock: neither ever waits on the other.
// - 1Password and Signal (Master's Protected rules, the developer's golden rule): the taps are switched off while one is in front,
//   and every callback reads the gate FIRST and passes the event untouched without looking at it further. Every
//   held, deferred or synthesized event is checked again at the moment it would go out (MiddleClickPoster): the
//   front app and the browser window of its press must still hold. If not, nothing goes out, the press is forgotten,
//   and a down of that press that already went out gets its up posted to the browser's own pid only.
// - Gate 2 (finding 6): once the gate is closed nothing live is read, not the button state and not the pointer. A
//   held or middle press is abandoned (MiddleClickStepAside), its queued events are cancelled, and a middle down that
//   went out is let go at the press location, posted to that same verified browser process only.
// - The callbacks only read event fields, the window cache and one lock that nobody holds across a call into
//   macOS, and only enqueue log lines (MiddleClickLog). No masterLog, no file work, no main thread wait.
// - The taps run on their own threads with their own run loops; AppKit conversion only on the pressure thread.
//
// Safety (unchanged from the engine):
// - Main thread silent for over 1.5 s: every event passes straight through until it is back.
// - macOS switched a tap off (too slow, or secure input): it is switched back on at once, and a click held at that
//   moment is given back as the real button now is (still down: the down; already up: a whole click).
//   A timeout rebuilds both taps; a "user input" pause only switches them back on and rebuilds once after 10 s with
//   no pause (MiddleClickPauseCalm). Browser clicks that stop carrying pressure rebuild them too (MiddleClickTapHealth).
// - Only browser windows at the normal level hold a press (MiddleClickWindows); Mission Control, the Dock, Spaces,
//   the menu bar, sheets holding a save or open panel and every other app get their clicks straight through.
//   Mission Control and Dock swipes (Quartz 30 to 32) are not tapped at all.

final class MiddleClickTap {
  static let shared = MiddleClickTap()
  /// The window cache this tap reads (its gate shares the cache's closed state: Gate 2 round 3, finding 3).
  let windows: MiddleClickWindows
  init(windows: MiddleClickWindows = .shared) {
    self.windows = windows
    gate = MiddleClickGate(state: windows.closedState)
    deliveryGate = MiddleClickGate(state: windows.closedState)
  }

  /// Marks events Master posts for the middle click ("PSMC"), so they pass when they come back. Not the helper's mark,
  /// so an old helper's or PSMiddleClicker's events are never taken for Master's own.
  private let MAGIC: Int64 = 0x5053_4D43
  private let mu = NSLock()
  private var m = MiddleClickMachine()
  private var held: CGEvent?
  /// 1.92 (Firefox): the admitted copy of the current and the previous press's own left down, by press id (under the
  /// lock). make() builds a press's middle down and a made middle up from it (MiddleClickTap.retyped); it only ever
  /// builds for those two presses. Round 3: a button that went out is let go from the very down the poster sent
  /// (MiddleClickPoster keeps it with the open button), never from this cache, so nothing here waits for the poster.
  private var templates: [Int: CGEvent] = [:]
  private var holdGen = 0
  private var pressGen = 0
  /// The context of the press being held or turned into a middle press (under the lock).
  private var press: MiddleClickPress?
  private let holdQ = DispatchQueue(label: "ps.middleclick.hold", qos: .userInteractive)
  private lazy var poster = MiddleClickPoster<Out>(
    queue: DispatchQueue(label: "ps.middleclick.post", qos: .userInteractive),
    allowed: { [unowned self] p in self.mayDeliver(p) },
    send: { [unowned self] o, p in o.ev.postToPid(pid_t(p.owner)); self.delivered(); self.noteDelivery(o, p) },   // round 4: the verified browser only
    release: { [unowned self] b, p, down in self.release(b, p, down) },   // 1.92 round 3: from the down that was sent
    onVoid: { [unowned self] p in self.voided(p) },
    gate: deliveryGate)   // decision, recheck and send as one admitted step (round 3), on its own lock (round 4)

  /// 1.92 round 2 (review finding 2): an event on its way, with how it was built, so the delivery line describes this
  /// very event and not whatever press was built last.
  struct Out {
    let ev: CGEvent
    let built: Built
    enum Built { case pressDown, realEvent, made }
  }
  private(set) var tap: CFMachPort?
  private var pressureTap: CFMachPort?
  private var loops: [CFRunLoop] = []
  private var health = MiddleClickTapHealth(seenBefore: UserDefaults.standard.bool(forKey: MiddleClickCore.pressureSeenKey))

  // Main thread only.
  private var recovery = MiddleClickTapRecovery()
  private var calm = MiddleClickPauseCalm()
  private var wanted = false
  private var retryGen = 0
  /// What Master Settings shows about the tap. onState runs on main when it changes.
  private(set) var state: MiddleClickCore.TapState = .none {
    didSet { if state != oldValue { onState?() } }
  }
  var onState: (() -> Void)?

  // Kept up to date on main, read by the tap threads and the post queue under the lock.
  private var beat = ProcessInfo.processInfo.systemUptime
  private var stalled = false
  private var protectedFront = false
  private var frontPID: Int32 = 0
  private var sawPressure = false
  private var pressLog = MiddleClickPressLog()
  /// Gate 2 round 2 (finding 5): admission to every live read, serialized with the gate closing (MiddleClickGate).
  let gate: MiddleClickGate
  /// Gate 2 round 4 (finding 7): admission to each delivery (the identity lookup, the recheck and the post). The same
  /// shared closed state, but its own lock: a slow lookup or post never holds a tap read or the activation observer,
  /// and nothing waits for it to close. What it let in before a closing goes only to the press's own verified browser
  /// process (finding 1), so it can never reach 1Password or Signal.
  let deliveryGate: MiddleClickGate
  /// Who holds a pid now (the delivery and release check). Passed in so the test can stall and count it.
  var identity: MiddleClickIdentity = MiddleClickWindows.liveIdentity
  /// Presses dropped because 1Password or Signal came forward (under the lock): their releases and voids log nothing.
  private var quietThrough = 0
  /// Under the lock: 1Password or Signal is in front, or the gate is closing for it right now (its flip may be waiting
  /// for this lock). Every section under the lock that reads anything live checks this, not protectedFront alone.
  private var shut: Bool { protectedFront || gate.closed }
  /// The only live input read (button state). Never called once the gate is closed (MiddleClickStepAside).
  var input = MiddleClickTap.liveInput

  var installed: Bool { tap != nil }

  // MARK: Main thread

  /// The main thread says it is alive (every 0.4 s).
  func heartbeat() {
    mu.lock()
    beat = ProcessInfo.processInfo.systemUptime
    let was = stalled; stalled = false
    mu.unlock()
    if was { middleClickLog("main thread back, handling clicks again") }
  }

  /// The app in front changed (main, from the NSWorkspace observer, at once). protected: 1Password or Signal.
  func setFront(pid: Int32, protected p: Bool) {
    // Gate 2 round 2: the flags change inside the gate, so no live read is in progress or starts once it is closed,
    // and the middle click log is silent from that moment (findings 5 and 6). Round 3 (finding 3): the shared closed
    // state is published first, for the tap and the window list together, before waiting for any read already in.
    gate.state.set(p)
    let was: Bool = gate.set(closed: p) {
      MiddleClickLog.setQuiet(p)
      mu.lock(); let w = protectedFront; protectedFront = p; frontPID = pid; mu.unlock()
      return w
    }
    windows.setProtectedFront(p)
    guard p != was else { return }
    if p { flush() }   // the gate is closed: the press is abandoned with nothing live read (MiddleClickStepAside)
    applyEnabled()
  }

  /// MiddleClick.swift: whether the taps may exist (switched on, Master trusted, no conflict, no old helper left).
  func setWanted(_ w: Bool) {
    guard w != wanted else { return }
    wanted = w
    if w {
      recovery.reset()
      install()
    } else {
      flush()
      tearDown()
      retryGen += 1
      state = .none
      middleClickLog("taps removed (switched off, no permission, or another middle click app is running)")
    }
  }

  /// Something changed that may make the taps possible again (permission back, wake, unlock): try from the start.
  func reset() {
    recovery.reset()
    if wanted && tap == nil { retryGen += 1; install() }
  }

  /// At quit: gives back anything held and waits for it at most 200 ms (quitting Master never hangs here). The tap
  /// threads are only told to stop (CFRunLoopStop), never waited for.
  func shutdown() {
    wanted = false
    retryGen += 1
    flush()
    if !poster.drain(timeout: 0.2) { middleClickLog("quit: the last posts were still queued after 200 ms, not waited for") }
    tearDown()
  }

  private func applyEnabled() {
    mu.lock(); let run = !protectedFront, ts = taps; mu.unlock()
    for t in ts { CGEvent.tapEnable(tap: t, enable: run) }
  }

  /// Both taps, for switching on and off together (read under the lock off main).
  private var taps: [CFMachPort] { [tap, pressureTap].compactMap { $0 } }

  /// Every 2 s: switch the taps back on if macOS turned one off (then make them again once calm).
  func check() {
    guard wanted else { return }
    let now = ProcessInfo.processInfo.systemUptime
    if calm.check(at: now, secure: MiddleClickTap.secureInputOn) {
      middleClickLog("no pause for a while, making the taps again")
      rebuild("after the pause ended")
      return
    }
    if state == .failing, recovery.error(at: now) { state = .error }
    guard tap != nil else { return }
    mu.lock(); let run = !protectedFront, ts = taps; mu.unlock()
    var off = false
    for t in ts where run && !CGEvent.tapIsEnabled(tap: t) {
      CGEvent.tapEnable(tap: t, enable: true)
      off = true
    }
    if off, calm.paused(at: now, secure: MiddleClickTap.secureInputOn) {
      middleClickLog("a tap was found off, switched back on; made again once there is no pause for \(Int(calm.wait)) s")
    }
  }

  /// Secure input is on for some app, when macOS says so (only whether it is on: never which app).
  static var secureInputOn: Bool {
    if IsSecureEventInputEnabled() { return true }
    guard let d = CGSessionCopyCurrentDictionary() as? [String: Any] else { return false }
    return d["kCGSSessionSecureInputPID"] != nil
  }

  /// Main thread: macOS paused the taps (the tap thread already switched them back on).
  private func paused(timeout: Bool) {
    guard wanted else { return }
    if timeout {
      middleClickLog("macOS paused the tap (timeout: an answer took too long), switched back on")
      switch recovery.timedOut(at: ProcessInfo.processInfo.systemUptime) {
      case .standDown:
        middleClickLog("macOS timed the tap out \(MiddleClickTapRecovery.stormLimit) times within 10 minutes: the taps stand down until something changes")
        flush(); tearDown(); retryGen += 1
        state = .error
      case .rebuild(let after):
        scheduleRebuild("after macOS paused them", atLeast: after ?? 0)
      }
      return
    }
    // Never a rebuild straight away: new taps made while this lasts are paused at once (MiddleClickPauseCalm).
    if calm.paused(at: ProcessInfo.processInfo.systemUptime, secure: MiddleClickTap.secureInputOn) {
      middleClickLog("macOS paused the taps (user input), switched back on; made again once there is no pause for \(Int(calm.wait)) s")
    }
  }

  private func scheduleRebuild(_ why: String, atLeast: Double) {
    mu.lock(); let wait = health.paused(at: ProcessInfo.processInfo.systemUptime); mu.unlock()
    guard let wait else { return }
    let gen = retryGen
    DispatchQueue.main.asyncAfter(deadline: .now() + max(wait, atLeast)) {
      guard gen == self.retryGen else { return }
      self.rebuild(why)
    }
  }

  /// Main thread: the deaf rule asked for a rebuild. Not while a pause lasts.
  private func deafRebuild() {
    if calm.waiting {
      mu.lock(); health.cancel(); mu.unlock()
      return
    }
    rebuild("pressure went quiet")
  }

  /// Main thread: tears both taps down and makes them again. Anything held is given back first.
  private func rebuild(_ why: String) {
    guard wanted else { return }
    flush()
    tearDown()
    mu.lock(); health.rebuilt(at: ProcessInfo.processInfo.systemUptime); mu.unlock()
    calm.rebuilt(at: ProcessInfo.processInfo.systemUptime)
    middleClickLog("rebuilding the taps (\(why))")
    install()
  }

  private func tearDown() {
    mu.lock()
    let old = taps, oldLoops = loops
    tap = nil; pressureTap = nil; loops = []
    mu.unlock()
    for t in old { CGEvent.tapEnable(tap: t, enable: false); CFMachPortInvalidate(t) }
    for l in oldLoops { CFRunLoopStop(l) }   // the old tap threads end
  }

  private func makeTap(_ at: CGEventTapLocation, _ types: [UInt32], listenOnly: Bool) -> CFMachPort? {
    CGEvent.tapCreate(tap: at, place: .headInsertEventTap, options: listenOnly ? .listenOnly : .defaultTap,
                      eventsOfInterest: CGEventMask(MiddleClickCore.mask(types)), callback: { _, type, event, ref in
      Unmanaged<MiddleClickTap>.fromOpaque(ref!).takeUnretainedValue().handle(type, event)
    }, userInfo: Unmanaged.passUnretained(self).toOpaque())
  }

  /// Two taps, each on its own thread, feeding the same click logic:
  /// - Clicks: an active tap at the annotated session level (the click carries the window under the pointer there).
  /// - Pressure: a LISTEN ONLY tap at the session level (macOS never waits on it, so no gesture is ever held up).
  private func install() {
    guard wanted, tap == nil else { return }
    if state != .error { state = .starting }
    let clicks = makeTap(.cgAnnotatedSessionEventTap, MiddleClickCore.clickTypes, listenOnly: false)
    let pressure = makeTap(.cgSessionEventTap, MiddleClickCore.pressureTypes, listenOnly: true)
    guard let clicks, let pressure else {
      for t in [clicks, pressure].compactMap({ $0 }) { CFMachPortInvalidate(t) }
      couldNotMake(clicks: clicks != nil, pressure: pressure != nil)
      return
    }
    mu.lock(); tap = clicks; pressureTap = pressure; mu.unlock()
    run(clicks, "Master middle click clicks")
    run(pressure, "Master middle click pressure")
    applyEnabled()
    middleClickLog("taps installed (clicks: active, annotated session level; pressure: listen only, session level)")
    if let secs = recovery.installed(at: ProcessInfo.processInfo.systemUptime) {
      middleClickLog("the taps are back after \(Int(secs)) s of failing")
    }
    state = .installed
  }

  private func run(_ port: CFMachPort, _ name: String) {
    let src = CFMachPortCreateRunLoopSource(nil, port, 0)
    let t = Thread { [weak self] in
      guard let self, let rl = CFRunLoopGetCurrent() else { return }
      self.mu.lock()
      let current = self.tap === port || self.pressureTap === port   // not already torn down again
      if current { self.loops.append(rl) }
      self.mu.unlock()
      if current, let src { CFRunLoopAddSource(rl, src, .commonModes) }
      CFRunLoopRun()   // returns when stopped, or with no sources left
    }
    t.name = name
    t.qualityOfService = .userInteractive
    t.start()
  }

  /// Main thread: the taps could not be made. Bounded backoff, never a relaunch (MiddleClickTapRecovery).
  private func couldNotMake(clicks: Bool, pressure: Bool) {
    let now = ProcessInfo.processInfo.systemUptime
    let locked = MiddleClickTap.screenLocked
    switch recovery.failed(at: now, locked: locked) {
    case .none: break
    case .logFirst:
      middleClickLog("could not create the mouse taps (clicks \(clicks ? "made" : "failed"), pressure \(pressure ? "made" : "failed"), "
        + "trusted=\(AXIsProcessTrusted()), screen locked=\(locked)), trying again with a growing wait")
    case .logStill(let s):
      middleClickLog("still cannot create the mouse taps (\(s) s now, screen locked=\(locked))")
    case .giveUp:
      middleClickLog("could not create the mouse taps after \(MiddleClickTapRecovery.maxTries) tries: stopped trying until the switch, the permission, a wake or an unlock")
    }
    state = recovery.error(at: now) ? .error : .failing
    guard let wait = recovery.nextWait else { return }
    retryGen += 1
    let gen = retryGen
    DispatchQueue.main.asyncAfter(deadline: .now() + wait) {
      guard gen == self.retryGen, self.wanted, self.tap == nil else { return }
      self.install()
    }
  }

  /// Screen locked, or this login is not the one on screen (then macOS may refuse new taps).
  static var screenLocked: Bool {
    guard let d = CGSessionCopyCurrentDictionary() as? [String: Any] else { return false }
    if (d[kCGSessionOnConsoleKey as String] as? Bool) == false { return true }
    return (d["CGSSessionScreenIsLocked"] as? Bool) == true
  }

  // MARK: Tap threads

  private func handle(_ type: CGEventType, _ e: CGEvent) -> Unmanaged<CGEvent>? {
    // Golden rule first: with 1Password or Signal in front nothing is looked at, not even which event this is.
    mu.lock(); let gateClosed = protectedFront; mu.unlock()
    if gateClosed { return Unmanaged.passUnretained(e) }
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
      mu.lock(); let st = m.state; mu.unlock()
      flush()
      if st != .idle { middleClickLog("tap paused mid press (\(st)), click given back") }
      mu.lock(); let run = !protectedFront, ts = taps; mu.unlock()
      if run { for t in ts { CGEvent.tapEnable(tap: t, enable: true) } }
      let timeout = type == .tapDisabledByTimeout
      DispatchQueue.main.async { self.paused(timeout: timeout) }   // what next is decided on main
      return Unmanaged.passUnretained(e)
    }
    let raw = type.rawValue
    if raw == 29 || raw == 33 || raw == 34 { pressure(type, e); return Unmanaged.passUnretained(e) }
    let now = ProcessInfo.processInfo.systemUptime
    // Click path: reads event fields and the window cache only (no AppKit, no WindowServer calls), and only while the
    // gate admits it (Gate 2 round 2, finding 5): closed meanwhile, the event passes untouched, not looked at.
    // Round 3 (finding 4): everything later steps need from the event is taken here, in the admitted snapshot: the
    // click pressure field and a copy (held, replayed, located from); after this the live event is never read again.
    guard let snap = gate.admit({ () -> Snapshot in
      let own = e.getIntegerValueField(.eventSourceUserData) == MAGIC
      guard !own, let found = input(type, e) else { return Snapshot(own: own) }
      let click = type == .leftMouseDown ? e.getDoubleValueField(.mouseEventPressure) : nil
      return Snapshot(own: false, found: found, copy: e.copy(), clickPressure: click)
    }) else { return Unmanaged.passUnretained(e) }
    let own = snap.own, found = snap.found
    mu.lock()

    if own {
      _ = m.handle(.ownEvent, at: now)
      mu.unlock()
      return Unmanaged.passUnretained(e)
    }
    if shut || now - beat > 1.5 {
      let busy = m.state != .idle || m.inFlight > 0
      if now - beat > 1.5 && !stalled { stalled = true; middleClickLog("main thread silent for over 1.5 s, every click passes straight through") }
      mu.unlock()
      if busy { flush() }   // asks the real button state with the lock let go
      return Unmanaged.passUnretained(e)
    }
    defer { mu.unlock() }

    guard let (input, ctx) = found, let copy = snap.copy else { return Unmanaged.passUnretained(e) }
    let before = m.state
    let prior = press   // posts asked for together with a new hold belong to the press before it
    let flying = m.inFlight
    if let click = snap.clickPressure { pressLog.clickPressure = click }
    let v = m.handle(input, at: now)
    // Round 4 recheck (finding 1): a down let through untouched cuts the press before it (MiddleClickCore.cut).
    if let p = prior, let r = MiddleClickCore.cut(input, v, before: before, flying: flying) {
      if before == .holding { held = nil; holdGen += 1 }   // its held down never went out
      poster.cancel(p, release: r)
    }
    if let n = pressLog.note(input, quartz: type.rawValue, before: before, after: m.state, at: now),
       health.pressEnded(pressures: n, at: now) {
      middleClickLog("\(MiddleClickTapHealth.dryLimit) browser clicks in a row had no pressure at all, the pressure tap looks deaf")
      DispatchQueue.main.async { self.deafRebuild() }
    }
    if case .leftDown(let x, let y, _) = input, m.state == .holding {
      held = copy.copy()
      holdGen += 1
      pressGen += 1
      press = ctx.map { MiddleClickPress(id: pressGen, window: $0.window, owner: $0.owner.pid, front: frontPID, ownerID: $0.owner,
                                         x: x, y: y) }
      if let d = held { keepTemplate(d) }   // round 3: the admitted held down itself (never changed), no extra copy
      let gen = holdGen
      holdQ.asyncAfter(deadline: .now() + m.holdLimit + 0.01) { [weak self] in self?.holdTimer(gen) }
    }
    switch v {
    case .pass: return Unmanaged.passUnretained(e)
    case .drop: return nil
    case .post(let outs):
      post(outs, copy, before: before, press: prior)
      return nil
    }
  }

  /// What the click path takes from an event while the gate admits it (Gate 2 round 3, finding 4).
  private struct Snapshot {
    var own: Bool
    var found: (MiddleClickMachine.Input, (window: UInt32, owner: MiddleClickProcess)?)? = nil
    var copy: CGEvent? = nil
    var clickPressure: Double? = nil
  }

  /// The listen only pressure tap. Near zero cost unless a browser click is being held right now.
  private func pressure(_ type: CGEventType, _ e: CGEvent) {
    let now = ProcessInfo.processInfo.systemUptime
    mu.lock()
    let want = !shut && now - beat <= 1.5 && m.wantsPressure
    mu.unlock()
    // The conversion reads the event only while the gate admits it (Gate 2 round 2, finding 5).
    guard want, let found = gate.admit({ input(type, e) }) ?? nil else { return }
    let converted = found.0   // not named input: older Swift (6.3) calls that a circular reference with input(_:_:) above
    mu.lock(); defer { mu.unlock() }
    guard !shut, m.wantsPressure else { return }   // the press ended (or the gate closed) while converting
    let before = m.state
    var v = m.handle(converted, at: now)
    // Round 3 (should fix 3): no middle down can be built without the press's own left down, so none starts: the press
    // stays an ordinary left press (its held down goes out, its drags and up follow), never orphan middle events.
    if v == .post([.middleDown]), downOf(press) == nil {
      v = .post(m.keepLeft())
      middleClickLog("middle click not started: the press's own left down was not kept, the press stays a left click")
    }
    pressLog.note(converted, quartz: type.rawValue, before: before, after: m.state, at: now)
    if case .post(let outs) = v { post(outs, nil, before: before) }
  }

  private func holdTimer(_ gen: Int) {
    mu.lock(); defer { mu.unlock() }
    guard gen == holdGen, !shut else { return }
    let before = m.state
    if case .post(let outs) = m.handle(.tick, at: ProcessInfo.processInfo.systemUptime) { post(outs, nil, before: before) }
  }

  private var lastSystemLog = 0.0
  private var diagLeft = 12
  /// The window under the pointer, and its owner when this press may become a middle click (a known browser window).
  private func holdable(_ e: CGEvent) -> (ok: Bool, ctx: (window: UInt32, owner: MiddleClickProcess)?) {
    let id = CGWindowID(truncatingIfNeeded: e.getIntegerValueField(.mouseEventWindowUnderMousePointer))
    let kind = id == 0 ? nil : windows.kind(id)
    if diagLeft > 0 {   // the first clicks after a start: the raw window fields, to check the tap level
      diagLeft -= 1
      let can = e.getIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent)
      middleClickLog("check: window under pointer \(id), can handle \(can), kind \(kind.map { "\($0)" } ?? "unknown")")
    }
    if kind == nil { windows.refresh() }
    switch kind {
    case .browser:
      guard let owner = windows.browserProcess(id), owner.pid > 0 else { return (false, nil) }
      return (true, (UInt32(id), owner))
    case .systemUI(let layer): noteSystem("system UI under the pointer (window level \(layer))"); return (false, nil)
    case nil: noteSystem(id == 0 ? "no window under the pointer" : "a window not known yet"); return (false, nil)
    case .other: return (false, nil)
    }
  }
  /// One log line at most every 2 s.
  private func noteSystem(_ why: String) {
    let now = ProcessInfo.processInfo.systemUptime
    if now - lastSystemLog < 2 { return }
    lastSystemLog = now
    middleClickLog("click passed straight through: \(why)")
  }

  /// Steps aside (lock NOT held). Asks the real button state only when a press is in progress, with the lock let go,
  /// and never while 1Password or Signal is in front: then the press is abandoned, its queued events are cancelled and
  /// a middle down that went out is let go in its browser (MiddleClickStepAside, MiddleClickPoster.cancel).
  private func flush() {
    MiddleClickStepAside.run(lock: mu, gate: gate, closed: { shut }, busy: { m.state != .idle || m.inFlight > 0 },
                             read: input.leftIsDown) { down in
      let before = m.state, p = press
      switch m.stepAside(buttonDown: down) {
      case .giveBack(let outs):
        post(outs, nil, before: before)
      case .cancel(let buttons):
        held = nil
        holdGen += 1   // its hold timer does nothing now
        if let p { quietThrough = max(quietThrough, p.id) }   // its releases and voids log nothing (Gate 2 round 2)
        poster.cancel(p, release: buttons)   // no log line: nothing marks that 1Password or Signal came forward
      }
    }
  }

  /// The real input: the left button (or trackpad click) physically down right now. Never the pointer (round 3).
  static let liveInput = MiddleClickInput(leftIsDown: { CGEventSource.buttonState(.hidSystemState, button: .left) })

  private func input(_ type: CGEventType, _ e: CGEvent) -> (MiddleClickMachine.Input, (window: UInt32, owner: MiddleClickProcess)?)? {
    let p = e.location
    switch type.rawValue {
    case CGEventType.leftMouseDown.rawValue:
      let h = holdable(e)
      return (.leftDown(x: p.x, y: p.y, holdable: h.ok), h.ctx)
    case CGEventType.leftMouseDragged.rawValue: return (.leftDragged(x: p.x, y: p.y), nil)
    case CGEventType.leftMouseUp.rawValue: return (.leftUp, nil)
    case 29, 33, 34:
      // Gesture carriers: only Force Touch pressure and Look Up matter, all else passes untouched.
      guard let ns = NSEvent(cgEvent: e) else { return nil }
      switch ns.type {
      case .pressure:
        if !sawPressure {
          sawPressure = true
          UserDefaults.standard.set(true, forKey: MiddleClickCore.pressureSeenKey)   // the deaf rule may act after a restart too
          middleClickLog("first Force Touch pressure event seen (Quartz type \(type.rawValue))")
        }
        return (.pressure(stage: ns.stage, pressure: Double(ns.pressure), transition: Double(ns.stageTransition)), nil)
      case .quickLook:
        return (.quickLook, nil)
      default:
        return nil
      }
    default: return nil   // a real middle button from a mouse: untouched
    }
  }

  /// Builds an event to send, and what it does to a button. current: the admitted copy of the event as it came in.
  /// p: the press the event belongs to; a synthesized middle event goes where that press went in, never where the
  /// pointer is now (Gate 2 round 3, finding 4: nothing live is read here).
  private func make(_ o: MiddleClickMachine.Out, from current: CGEvent?, press p: MiddleClickPress?) -> (CGEvent, MiddleClickRole, Out.Built)? {
    let pressAt = p.map { CGPoint(x: $0.x, y: $0.y) }
    switch o {
    case .current:
      guard let ev = current?.copy() else { return nil }
      switch ev.type {
      case .leftMouseDown: return (ev, .down(.left), .realEvent)
      case .leftMouseUp: return (ev, .up(.left), .realEvent)
      default: return (ev, .other, .realEvent)
      }
    case .held:
      return held?.copy().map { ($0, .down(.left), .realEvent) }
    case .heldUp:
      guard let ev = held?.copy() else { return nil }
      ev.type = .leftMouseUp
      return (ev, .up(.left), .realEvent)
    case .middleDown:
      // 1.92: the press's own left down retyped. Round 2: without it no down is invented (none would carry a window).
      guard let own = downOf(p), let ev = MiddleClickTap.retyped(own, .otherMouseDown) else {
        if !shut { middleClickLog("middle down not sent: the press's own left down was not kept") }
        return nil
      }
      return (ev, .down(.middle), .pressDown)
    case .middleDrag, .middleUp:
      // Round 3: real drags and the real lift, retyped, with their own window and location (as since 1.90).
      guard let ev = current?.copy() else { return nil }
      toMiddle(ev, up: o == .middleUp)
      return (ev, o == .middleUp ? .up(.middle) : .other, .realEvent)
    case .middleUpSynth:
      if let own = downOf(p), let ev = MiddleClickTap.retyped(own, .otherMouseUp) { return (ev, .up(.middle), .pressDown) }   // 1.92
      if !shut { middleClickLog("middle up made new: the press's own left down was not kept") }
      guard let at = pressAt else { return nil }
      guard let ev = MiddleClickTap.synthMiddle(down: false, at: at, window: MiddleClickTap.windowOf(held ?? current, press: p)) else { return nil }
      return (ev, .up(.middle), .made)
    }
  }

  /// 1.92 (the developer, 18 Dec, build 2612172151: one firm press on a Firefox tab, "middle down posted ... (its window set)" and
  /// "middle up posted", the tab stayed open). Posted to the pid, an event reaches the browser's AppKit exactly as
  /// built: the window server never routes it. AppKit takes the event's window, and the point inside that window, from
  /// fields of its own that only the window server or AppKit fill: fields 91 and 92 are not them. Measured offline: read
  /// back through NSEvent(cgEvent:), the 1.91 made middle down has window number 0 (tests/middleclick-inproc-lifecycle
  /// .swift). Suspected, not observed: Firefox then dispatched no middle down to the tab, so its up made no click. The
  /// real left down and up of a press come from the annotated session tap with all of
  /// that already filled in (the held left clicks given back to a browser are posted the same way and are not reported
  /// broken; the delivery line below shows it for each middle event), so
  /// a middle button event of a press is now that real event retyped: the same window, point in it, flags and event
  /// number, only the button changed. Exactly how the middle up has always been made from the real left up.
  static func retyped(_ source: CGEvent, _ type: CGEventType) -> CGEvent? {
    guard let ev = source.copy() else { return nil }
    ev.type = type
    let middle = type == .otherMouseDown || type == .otherMouseUp || type == .otherMouseDragged
    ev.setIntegerValueField(.mouseEventButtonNumber, value: middle ? 2 : 0)
    ev.setIntegerValueField(.mouseEventClickState, value: 1)
    return ev
  }
  /// Lock held: the admitted left down of press p, nil if it is not kept (then every caller logs that).
  private func downOf(_ p: MiddleClickPress?) -> CGEvent? {
    guard let p else { return nil }
    return templates[p.id]
  }

  /// Lock held, at a new browser press (pressGen is its id): keeps its left down and the previous press's (make() may
  /// still let that one's middle button go in this same step), nothing older.
  private func keepTemplate(_ d: CGEvent) {
    templates = templates.filter { $0.key >= pressGen - 1 }
    templates[pressGen] = d
  }

  /// Master 1.90 follow-up (the developer, 16 Dec: firm presses in Firefox and Brave reached stage 2, "middle click sent", no tab
  /// closed). Since Gate 2 round 4 every event goes straight to the browser's pid (postToPid), so it never passes the
  /// window server's hit test, and nothing fills in which window it is for. A copied real event keeps its window (the
  /// middle up made from the real left up); a made one had none (the middle down, and a synthesized up). A made middle
  /// button event now carries the press's own window, as the real one would have, and only that window.
  /// 1.92: only a fallback now (no left down of the press kept); fields 91 and 92 alone do not give AppKit a window.
  static func synthMiddle(down: Bool, at: CGPoint, window: UInt32) -> CGEvent? {
    guard let ev = CGEvent(mouseEventSource: nil, mouseType: down ? .otherMouseDown : .otherMouseUp, mouseCursorPosition: at, mouseButton: .center) else { return nil }
    ev.setIntegerValueField(.mouseEventButtonNumber, value: 2)
    ev.setIntegerValueField(.mouseEventClickState, value: 1)
    stampWindow(ev, window: window)
    return ev
  }
  /// The window a press went into: the real event's own field first, else the press's recorded window. 0: unknown.
  static func windowOf(_ ev: CGEvent?, press p: MiddleClickPress?) -> UInt32 {
    let w = ev.map { UInt32(truncatingIfNeeded: $0.getIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent)) } ?? 0
    if w != 0 { return w }
    let u = ev.map { UInt32(truncatingIfNeeded: $0.getIntegerValueField(.mouseEventWindowUnderMousePointer)) } ?? 0
    return u != 0 ? u : (p?.window ?? 0)
  }
  static func stampWindow(_ ev: CGEvent, window: UInt32) {
    guard window != 0 else { return }
    ev.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: Int64(window))
    ev.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: Int64(window))
  }

  /// Post queue, right after a middle button event really went to the browser's pid: one line, so the log tells a
  /// conversion ("middle click sent") from an actual post. Nothing while 1Password or Signal is in front.
  private func noteDelivery(_ o: Out, _ p: MiddleClickPress) {
    let ev = o.ev
    guard ev.type == .otherMouseDown || ev.type == .otherMouseUp, !quietFor(p) else { return }
    let w = ev.getIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent)
    middleClickLog("middle \(ev.type == .otherMouseDown ? "down" : "up") posted to the browser's process (\(w != 0 ? "its window set" : "no window"))")
    // 1.92: the window the browser's own AppKit reads (not field 92), compared with the press's own window, and how
    // this very event was built (round 2, finding 2: carried with the event). No window number or name is logged.
    let appKit = NSEvent(cgEvent: ev)?.windowNumber ?? 0
    let match = appKit == 0 ? "NO window" : UInt32(truncatingIfNeeded: appKit) == p.window ? "the press's window" : "ANOTHER window than the press's"
    let how: String
    switch o.built {
    case .pressDown: how = "the press's own left down retyped"
    case .realEvent: how = "the real event retyped"
    case .made: how = "made new"
    }
    middleClickLog("middle \(ev.type == .otherMouseDown ? "down" : "up") for the browser's AppKit: \(match), \(how)")
  }

  private func toMiddle(_ ev: CGEvent, up: Bool) {
    ev.type = up ? .otherMouseUp : .otherMouseDragged
    ev.setIntegerValueField(.mouseEventButtonNumber, value: 2)
    ev.setIntegerValueField(.mouseEventClickState, value: 1)
  }

  /// Lock held: builds the events now (they read `held`) and hands them to the post queue, which posts them in order
  /// with no lock held, each checked again at delivery. Every post carries the most recent press's context: posts
  /// only happen for a press or within half a second after one (an event lined up behind that press's own posts),
  /// so they can never be delivered across a changed front. No press known: nothing goes out (mayDeliver).
  private func post(_ outs: [MiddleClickMachine.Out], _ current: CGEvent?, before: MiddleClickMachine.State, press p: MiddleClickPress? = nil) {
    let pr = p ?? press
    let evs = outs.compactMap { make($0, from: current, press: pr) }
    guard !evs.isEmpty else { return }
    for (ev, _, _) in evs { ev.setIntegerValueField(.eventSourceUserData, value: MAGIC) }
    poster.post(evs.map { (Out(ev: $0.0, built: $0.2), $0.1) }, press: pr)
  }

  /// Post queue, inside the delivery gate's admission: may this event go out now (MiddleClickCore.mayDeliver), to the
  /// very same browser process the press started in (pid, bundle id, launch time: Gate 2 round 3, finding 5)?
  func mayDeliver(_ p: MiddleClickPress?) -> Bool {
    mu.lock(); let prot = shut, front = frontPID; mu.unlock()
    let owner = p.flatMap { windows.browserOwner(CGWindowID($0.window)) }
    guard MiddleClickCore.mayDeliver(p, protectedFront: prot, front: front, browserOwner: owner), let p else { return false }
    return sameBrowser(p)
  }

  /// The press's browser is still the very same process (never a reused pid): the owner a press started in only.
  /// Round 4 (finding 4): asked fresh each time, the live bundle id compared with the saved browser's first.
  private func sameBrowser(_ p: MiddleClickPress) -> Bool {
    MiddleClickCore.verify(p.ownerID, recognized: MiddleClickWindows.isBrowser, identity: identity)
  }

  /// Post queue: an event just went into the browser's own queue. Posted to its pid it never passes the tap again, so
  /// the click logic hears it here (as it heard its own events come back), and later clicks are not held behind it.
  private func delivered() {
    mu.lock(); _ = m.handle(.ownEvent, at: ProcessInfo.processInfo.systemUptime); mu.unlock()
  }

  /// Post queue: a down of a void press went out; its up goes to that browser's own pid only (never the session,
  /// never whatever is in front), so no button stays pressed there. Only if that pid is still the very same browser
  /// process (bundle id and launch time, not terminated); otherwise nothing is posted. At the press location: no live
  /// input is read here (this also runs while 1Password or Signal is in front).
  /// 1.92 round 3: down is the very event the poster sent for this button (it keeps it with the open button), so the
  /// release is that down retyped: the same window and point in it for AppKit, at the press location (Gate 2: never
  /// the pointer now), however many presses came meanwhile. Nothing is made from a point any more.
  private func release(_ b: MiddleClickRole.Button, _ p: MiddleClickPress, _ down: Out) {
    let quiet = quietFor(p)
    guard sameBrowser(p) else {
      if !quiet { middleClickLog("a button of a dropped press was not let go: its browser is gone or cannot be verified") }
      return
    }
    guard let ev = MiddleClickTap.retyped(down.ev, b == .left ? .leftMouseUp : .otherMouseUp) else {
      if !quiet { middleClickLog("a button of a dropped press was not let go: its sent down could not be copied") }
      return
    }
    ev.setIntegerValueField(.eventSourceUserData, value: MAGIC)
    MiddleClickTap.stampWindow(ev, window: p.window)   // straight to the pid: no hit test fills it in
    ev.postToPid(pid_t(p.owner))
    if !quiet { middleClickLog("a \(b == .left ? "left" : "middle") button of a dropped press was let go in the browser it went to") }
  }

  /// Gate 2 round 2 (finding 6): a press dropped because 1Password or Signal came forward, or anything while one is in
  /// front, logs nothing (no line or timestamp marks that moment).
  private func quietFor(_ p: MiddleClickPress?) -> Bool {
    mu.lock(); defer { mu.unlock() }
    return shut || (p.map { $0.id <= quietThrough } ?? false)
  }

  /// Post queue: the press could not go out (focus moved, or 1Password or Signal came to the front): forget it.
  private func voided(_ p: MiddleClickPress?) {
    mu.lock()
    if p == nil || press?.id == p?.id {
      m.abandon()
      held = nil
      holdGen += 1   // its hold timer does nothing now
    }
    mu.unlock()
    if !quietFor(p) { middleClickLog("a held press was dropped at delivery (the browser it started in is no longer the context)") }
  }
}

/// The debug log for each press (local file only, no screen content): every pressure stage change, and one line per
/// press saying what it became. This is how a real trackpad test is read back.
struct MiddleClickPressLog {
  private var active = false
  private var start = 0.0
  private var stages: [Int] = []
  private var pressures = 0
  private var carriers: [UInt32: Int] = [:]
  private var lastStage = -1
  /// The left down event's own pressure field (a press with 0 pressure events may simply be a tap).
  var clickPressure = -1.0

  /// Returns, when a browser click (held for a firm press) just ended, how many pressure events it had.
  @discardableResult
  mutating func note(_ i: MiddleClickMachine.Input, quartz: UInt32, before: MiddleClickMachine.State, after: MiddleClickMachine.State, at t: Double) -> Int? {
    switch i {
    case .leftDown(_, _, let ok):
      if before == .holding || !ok { break }   // given back, or not a browser window: not logged
      active = true; start = t; stages = []; pressures = 0; carriers = [:]; lastStage = -1
    case .pressure(let st, let p, let tr):
      if active { pressures += 1; carriers[quartz, default: 0] += 1 }
      if st != lastStage {
        lastStage = st
        if active { stages.append(st) }
        middleClickLog(String(format: "pressure stage %d (pressure %.2f, towards next %.2f)%@", st, p, tr, active ? "" : " outside a press"))
      }
      if before == .holding && after == .middle { middleClickLog("middle click sent") }
    case .leftUp:
      guard active else { break }
      active = false
      let result: String
      switch before {
      case .holding: result = "normal click"
      case .middle: result = "MIDDLE CLICK"
      case .passthrough: result = "normal (drag or long press)"
      case .idle: result = "untouched"
      }
      let via = carriers.map { "Quartz \($0.key) x\($0.value)" }.sorted().joined(separator: ", ")
      let path = stages.isEmpty ? "none" : stages.map(String.init).joined(separator: ">")
      middleClickLog(String(format: "press %.0f ms: stages %@, %d pressure events%@, click pressure %.2f, %@", (t - start) * 1000, path, pressures,
                            via.isEmpty ? "" : " (\(via))", clickPressure, result))
      return before == .holding || before == .middle ? pressures : nil
    default:
      break
    }
    return nil
  }
}
