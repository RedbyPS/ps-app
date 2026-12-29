// Master 1.88 Lullaby on a Mac: what the Mac does while a Lullaby sleep is open (the rules: LullCore.swift; the island's
// chooser and wake card: the lull-island stream). The page (web src/core/lullaby.ts applyMsg) sends
//   lull:apply {lull, wakeAt, alarms, sentry?}   on every change of the open sleep's lull, at page start, each minute
// and this answers the main page with {type:"lullStatus", muted, restart, sentry} (only for its log and lines).
//
// - Silence: AlarmOutputLease reads and mutes every output on its own queue, only while no alarm holds the output, and
//   puts each level back exactly after (LullCore has which and when). The levels are in UserDefaults ("lull.state")
//   before anything is muted, so a crash, quit or update restart still puts them back: at the wake time by itself, on a
//   lull:apply null, or at the next launch once the saved wake time has passed. Nothing is restored on launch just
//   because the page has not spoken yet (unknown is not null).
// - Master's own alerts and sounds: DND's lull switch while the page counts the sleep as open (meeting reminders, card
//   sounds, the reminder rings, Soundboard timed plays). Sleep mode's own wake alarms ring through as always.
// - Restart timer: AutoReboot.effective lays LullEngine's minutes over the person's own (Travel mode is laid over that
//   and wins); the helper is never changed for this, it gets ordinary settings through setConfig.
// - AI Yes: a "no idle system sleep" assertion only while on mains (released the moment the power source says battery,
//   and read again every 30 s and on every power change); on battery Sentry mode engages once for the sleep (under the
//   Night light screen when it is up, else the usual cover), with no battery stop for that sleep only (Sentry.lullEnded
//   puts the person's own back when it ends; Gate 2 finding 6).
// - Facts for the chooser's warning step: restartFacts(until:done:).
// Nothing new runs until the page sends a Lullaby sleep: no timer, no power watch, no audio read (contract D12).
// Test copies (IS_TEST_COPY): the rules run, but no output is read or changed, no assertion is held, no state is written.
import Cocoa
import IOKit.pwr_mgt
import IOKit.ps

final class LullSystem {
  static let shared = LullSystem()
  private let test = IS_TEST_COPY
  private static let key = "lull.state"
  private let engine: LullEngine
  /// Hands {type:"lullStatus",...} to the main page (main.swift sendToMain).
  var deliver: ((String) -> Void)?

  private var tick: Timer?
  private var started = false
  private var reading = false
  private var lastStatus: String?
  /// Battery or mains, read on `q` (nil: unknown, or a Mac with no battery).
  private var onBattery: Bool?
  private var powerSource: CFRunLoopSource?
  /// When an engage was last asked (s): one ask in flight at a time.
  private var engageAsked: Double = 0
  /// Power reads and the keep awake (never on the main thread).
  private let q = DispatchQueue(label: "ps.lull", qos: .utility)
  private var assertion: IOPMAssertionID?   // q only
  /// The keep awake is wanted (main thread's view of `assertion`).
  private var holding = false
  /// Gate 2 finding 1: the last unlock heard; a helper status from before it says nothing about the lock period now.
  private var unlockedAt = Date.distantPast

  private init() {
    let saved = IS_TEST_COPY ? nil : UserDefaults.standard.data(forKey: LullSystem.key)
    engine = LullEngine(state: LullState.decode(saved))
  }
  private static func nowMs() -> Double { Date().timeIntervalSince1970 * 1000 }

  // MARK: what the rest of Master reads

  /// The minutes the restart helper gets for the person's own setting (AutoReboot.effective; Travel mode goes on top).
  func rebootMinutes(mode: String, minutes: Int) -> Int { engine.rebootMinutes(mode: mode, minutes: minutes) }
  /// A Lullaby sleep answered Yes is open: the Night light 20 percent stop never ends it (SleepScreen.lullKeepsOn).
  var aiKeepsOn: Bool { engine.aiOn(LullSystem.nowMs()) }
  /// A Lullaby sleep is open: its AI answer decides Sentry mode, not "Start AI mode with Sleep mode" (SleepSentry).
  var decides: Bool { engine.open(LullSystem.nowMs()) }

  // MARK: start, the bridge

  /// At launch, before AutoReboot.start. Picks up a sleep Master was in when it quit, crashed or restarted.
  func start() {
    guard !started else { return }
    started = true
    // Round 2 finding 7: the Night light screen gives the Mac's sound back at the wake time (it asks each second while up).
    SleepScreen.shared.lullSoundBack = { [weak self] in self?.engine.soundBack(LullSystem.nowMs()) == true }
    let dn = DistributedNotificationCenter.default()
    dn.addObserver(forName: .init("com.apple.screenIsUnlocked"), object: nil, queue: .main) { [weak self] _ in
      self?.unlockedAt = Date()
      // The session dictionary says unlocked a moment after the notification.
      DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self?.wake("unlock") }
    }
    NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in self?.wake("wake") }
    NotificationCenter.default.addObserver(forName: .NSSystemClockDidChange, object: nil, queue: .main) { [weak self] _ in self?.wake("clock") }
    let s = engine.state
    if engine.busy(LullSystem.nowMs()) {
      masterLog("Master lull: launch with a saved \(s.mode ?? "none") sleep\(s.closed ? " (over)" : ""), \(s.kept.count) level\(s.kept.count == 1 ? "" : "s") kept\(s.ext.map { ", restart \($0) min" } ?? "")\(s.extEnding ? " until the next unlock" : "")")
      readPower()
      wake("launch")
    }
  }

  /// From main.swift's message switch. True when the message was this one's.
  func handle(_ type: String, _ msg: [String: Any], fromMain: Bool) -> Bool {
    guard type == "lull:apply" else { return false }
    // The main window page only (like dnd): a Tab list page with an older copy of the sleep must never flip the mute.
    guard fromMain else { return true }
    let m = LullApplyN.parse(msg)
    let before = engine.state
    let acts = engine.apply(m, facts())
    if engine.state.mode != before.mode || engine.state.until != before.until || engine.state.closed != before.closed || engine.state.ai != before.ai {
      masterLog("Master lull: \(m.lull.map { "\($0.mode) sleep until \(LullSystem.clock($0.until)), AI \($0.ai ? "yes" : "no")\(m.sentry == nil ? "" : ", Sentry settings came")" } ?? "no Lullaby sleep")")
    }
    run(acts)
    if m.lull?.ai == true { readPower() }
    audio()
    keepTicking()
    status(force: true)
    return true
  }

  /// An unlock, a wake from sleep, a clock change, the launch, a tick, a power change: look again.
  private func wake(_ why: String) {
    guard engine.busy(LullSystem.nowMs()) || holding || tick != nil else { return }
    run(engine.step(facts()))
    audio()
    keepTicking()
    status()
  }

  private func facts() -> LullFacts {
    let now = LullSystem.nowMs()
    return LullFacts(now: now, locked: test ? false : RemoteCommand.screenLocked(), onBattery: onBattery,
                     rebootMode: AutoReboot.shared.mode, rebootMinutes: AutoReboot.shared.minutes, sentryEngaged: Sentry.shared.engaged,
                     helperLeftMin: test ? nil : AutoReboot.shared.helperLeftMin(nowMs: now, after: unlockedAt), travel: Travel.stateNow().on)
  }

  /// Every 30 s while a sleep is open or something is still to be put back (Gate 2 finding 11: a level still waiting 12 h
  /// after the wake time waits for its output in the device list instead); none otherwise.
  private func keepTicking() {
    if !test { AlarmOutputLease.shared.lullWatchOutputs(!engine.state.kept.isEmpty) { [weak self] in self?.wake("outputs") } }
    let want = engine.ticks(LullSystem.nowMs())
    if want && tick == nil {
      let t = Timer(timeInterval: 30, repeats: true) { [weak self] _ in self?.readPower(); self?.wake("tick") }
      t.tolerance = 5
      RunLoop.main.add(t, forMode: .common)
      tick = t
    } else if !want, let t = tick {
      t.invalidate(); tick = nil
      watchPower(false)
    }
  }

  // MARK: carrying out

  private func run(_ acts: [LullAction]) {
    for a in acts {
      switch a {
      case .save:
        if !test { UserDefaults.standard.set(engine.state.encode(), forKey: LullSystem.key) }
      case .mute(let uids):
        guard !test else { continue }
        masterLog("Master lull: muting \(uids.count) output\(uids.count == 1 ? "" : "s") (levels kept first)")
        AlarmOutputLease.shared.lullMute(uids) { [weak self] ok in
          guard let self else { return }
          if ok.count != uids.count { masterLog("Master lull: \(uids.count - ok.count) output\(uids.count - ok.count == 1 ? "" : "s") could not be muted") }
          self.run(self.engine.didMute(ok))
          self.status()
        }
      case .restore(let levels):
        guard !test else { continue }
        masterLog("Master lull: putting back the level of \(levels.count) output\(levels.count == 1 ? "" : "s")")
        AlarmOutputLease.shared.lullRestore(levels.map { AlarmOutputLease.Kept(uid: $0.uid, volume: $0.volume, muted: $0.muted) }) { [weak self] done in
          guard let self else { return }
          let left = done.filter { !$0.volume || !$0.muted }.count
          if left > 0 { masterLog("Master lull: \(left) output\(left == 1 ? "" : "s") did not take the level back yet, kept to try again") }
          self.run(self.engine.didRestore(done.map { LullRestored(uid: $0.uid, volume: $0.volume, muted: $0.muted) }))
          self.keepTicking()
          self.status()
        }
      case .pushReboot:
        masterLog("Master lull: auto reboot for the helper now \(engine.rebootMinutes(mode: AutoReboot.shared.mode, minutes: AutoReboot.shared.minutes)) min (own \(AutoReboot.shared.mode) \(AutoReboot.shared.minutes) min)")
        AutoReboot.shared.push()
      case .renewReboot:
        // Round 2 finding 1: the helper keeps the person's own minutes; only its countdown starts again from now.
        masterLog("Master lull: the helper's countdown starts again from now for the sleep (own \(AutoReboot.shared.mode) \(AutoReboot.shared.minutes) min, kept)")
        AutoReboot.shared.renewCountdown()
      case .hold(let on):
        hold(on)
      case .engage(let lid, let secs):
        engage(lid: lid, secs: secs)
      case .sentryOver:
        if let p = Sentry.shared.lullEnded() { SleepSentry.shared.planChanged(p) }
      case .meetings(let on):
        masterLog("Master lull: meeting reminders \(on ? "quiet" : "back")")
        DND.shared.setLullMeetQuiet(on)
      case .alerts(let on):
        masterLog("Master lull: Master alerts and sounds \(on ? "quiet" : "back")")
        DND.shared.setLullQuiet(on)
        if on {
          Sfx.shared.stopForSleep()
          Reminders.shared.stopForSleep()
          Soundboard.shared.stopRing("lull")
        }
      }
    }
  }

  /// Reads every output on the output queue (when no alarm holds it), then lets the rules decide.
  private func audio() {
    guard !test, !reading, engine.needsAudio(LullSystem.nowMs()) else { return }
    reading = true
    AlarmOutputLease.shared.lullRead { [weak self] list in
      guard let self else { return }
      self.reading = false
      self.run(self.engine.audio(list.map { LullLevel(uid: $0.uid, volume: $0.volume, muted: $0.muted) }, now: LullSystem.nowMs()))
      self.keepTicking()
      self.status()
    }
  }

  // MARK: AI Yes

  /// The mains only keep awake: "no idle system sleep" (the display may sleep), held only while the power source says
  /// mains; macOS drops it with the process. Never in a test copy.
  private func hold(_ on: Bool) {
    holding = on
    watchPower(on || engine.aiOn(LullSystem.nowMs()))
    guard !test else { return }
    q.async { [self] in
      if on, assertion == nil {
        var id: IOPMAssertionID = 0
        if IOPMAssertionCreateWithName(kIOPMAssertionTypePreventUserIdleSystemSleep as CFString, IOPMAssertionLevel(kIOPMAssertionLevelOn),
                                       "Master Lullaby: AI is working (on the charger only)" as CFString, &id) == kIOReturnSuccess {
          assertion = id
          masterLog("Master lull: keep awake on (mains only)")
        }
      } else if !on, let a = assertion {
        IOPMAssertionRelease(a); assertion = nil
        masterLog("Master lull: keep awake off")
      }
    }
  }

  /// Power changes heard at once while an AI Yes sleep is open (and the 30 s read as a fallback).
  private func watchPower(_ on: Bool) {
    if on, powerSource == nil, !test {
      if let src = IOPSNotificationCreateRunLoopSource({ _ in DispatchQueue.main.async { LullSystem.shared.readPower() } }, nil)?.takeRetainedValue() {
        CFRunLoopAddSource(CFRunLoopGetMain(), src, .defaultMode)
        powerSource = src
      }
    } else if !on, let src = powerSource {
      CFRunLoopRemoveSource(CFRunLoopGetMain(), src, .defaultMode)
      powerSource = nil
    }
  }

  private func readPower() {
    guard engine.aiOn(LullSystem.nowMs()) || holding || powerSource != nil else { return }
    let read = test ? SentrySystem.test.power : SentrySystem.real.power
    q.async {
      let pw = read()
      let battery: Bool? = pw.pct == nil && !pw.onBattery ? nil : pw.onBattery
      DispatchQueue.main.async { [weak self] in
        guard let self, self.onBattery != battery else { return }
        self.onBattery = battery
        masterLog("Master lull: power \(battery == true ? "battery" : battery == false ? "mains" : "unknown")")
        self.wake("power")
      }
    }
  }

  private func engage(lid: Bool, secs: Double) {
    let now = Date().timeIntervalSince1970
    if Sentry.shared.engaged { run(engine.engaged()); return }
    // One ask a minute at most: a refusal (1Password or Signal in front, a panel up) is tried again on a later look.
    guard now - engageAsked > 60 else { return }
    var p = SentryPlanN(lowStop: false, lowPct: SentryRules.lowMin, lid: lid, restartH: secs > 0 ? SentryRules.restartHours.last ?? 72 : 0)
    p.restartSecs = secs
    // Gate 2 finding 6: tied to this sleep; the person's own battery stop comes back when it ends (an older page: the default).
    let own = engine.state.sentry, def = SentryPlanN()
    p.lull = SentryPlanN.LullTie(lowStop: own?.lowStop ?? def.lowStop, lowPct: own?.lowPct ?? def.lowPct)
    if SleepScreen.shared.isUp {
      // The Night light screen keeps its clock and alarms: Sentry goes under it. An alarm with Sleep mode off waits for Stop.
      guard SleepScreen.shared.plan?.alarmOnly != true, SleepSentry.shared.engageForLull(p) else { return }
    } else {
      Sentry.shared.startForLull(p)
    }
    engageAsked = now
    masterLog("Master lull: on battery in an AI Yes sleep, Sentry mode asked (lid \(lid ? "on" : "off"), no battery stop, restart \(secs > 0 ? "after \(Int(secs / 60)) min" : "off"))")
    DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in
      guard let self else { return }
      // The sleep may have ended while Sentry mode was engaging: look again at once (its exception ends then).
      if Sentry.shared.engaged { self.run(self.engine.engaged()); self.run(self.engine.step(self.facts())); self.status() }
      else { masterLog("Master lull: Sentry mode did not engage yet, trying again on the next look") }
    }
  }

  // MARK: status, facts

  private func status(force: Bool = false) {
    let ar = AutoReboot.shared
    let helperOK = ar.helperState == "on" && !ar.helper.isEmpty && ar.lastError == nil
    let eff = ar.effective.minutes
    let word = LullEngine.restartWord(mode: ar.mode, helperOK: helperOK, minutes: ar.minutes, sent: eff,
                                      renewed: engine.renewed && eff == engine.rebootMinutes(mode: ar.mode, minutes: ar.minutes))
    let d: [String: Any] = ["type": "lullStatus", "muted": engine.muting, "restart": word, "sentry": Sentry.shared.engaged]
    guard let data = try? JSONSerialization.data(withJSONObject: d, options: [.sortedKeys]), let j = String(data: data, encoding: .utf8) else { return }
    if !force && j == lastStatus { return }
    lastStatus = j
    deliver?(j)
  }

  /// For the chooser's warning step (the island stream): asks macOS and the helper fresh (AutoReboot.check, a few
  /// seconds at most, never blocking), then says whether the helper can hold the restart for a sleep until `until`.
  /// Main thread in and out.
  func restartFacts(until: Date, done: @escaping (LullRestartFacts) -> Void) {
    dispatchPrecondition(condition: .onQueue(.main))
    AutoReboot.shared.check {
      let ar = AutoReboot.shared
      done(LullRestartFacts.make(gap: ar.lastGap, mode: ar.mode, minutes: ar.minutes, now: LullSystem.nowMs(),
                                 until: until.timeIntervalSince1970 * 1000, travel: Travel.stateNow().on))
    }
  }

  /// Master is quitting: the keep awake goes with the process; the mute and the restart stay for the next launch (D10).
  func quitting() {
    guard holding else { return }
    q.sync { if let a = assertion { IOPMAssertionRelease(a); assertion = nil } }
  }

  private static func clock(_ ms: Double) -> String {
    let f = DateFormatter(); f.dateFormat = "HH:mm"
    return f.string(from: Date(timeIntervalSince1970: ms / 1000))
  }
}
