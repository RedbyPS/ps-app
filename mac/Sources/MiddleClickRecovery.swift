import Foundation

// When the mouse taps cannot be made, or macOS keeps pausing them (Master 1.90, in process). Pure, unit tested in
// tests/middleclick-inproc-test.sh. Vendored from the engine's Recovery.swift (~/Projects/middle-click at 167969a)
// with one rule changed on purpose: the helper started a fresh copy of ITSELF after 30 s of failing; inside Master that
// would mean relaunching Master, which a mouse tap problem must never do. So instead:
// - One log line when the failing starts, then one every 5 minutes while it goes on. Never one per try.
// - Tries back off: 2 s, 4 s, 8 s ... at most 60 s apart. After 30 s of failing in a row (screen unlocked) Master Settings
//   says "error". After 40 failed tries in a row Master stops trying by itself (gave up) until something changes: the
//   switch, the permission coming back, the Mac waking or the screen unlocking (reset()).
// - While the screen is locked or this login is not the one on screen, taps may not be made at all: those tries do
//   not count, and the 30 s start again once it is back.
// - macOS timing the tap out: rebuilt as before (MiddleClickTapHealth). 3 times within 2 minutes: the rebuild waits,
//   10 s, doubling to 5 minutes while it goes on. 10 times within 10 minutes: the taps stand down (removed, "error")
//   until reset(). Never a relaunch.
struct MiddleClickTapRecovery {
  static let errorAfter = 30.0
  static let stillEvery = 300.0
  static let firstRetry = 2.0
  static let retryMax = 60.0
  static let maxTries = 40
  static let timeoutLimit = 3
  static let timeoutWindow = 120.0
  static let stormLimit = 10
  static let stormWindow = 600.0
  static let calmFirst = 10.0
  static let calmMax = 300.0

  enum Action: Equatable {
    case none
    case logFirst                  // the first failure: one line
    case logStill(seconds: Int)    // still failing (every 5 minutes): one line
    case giveUp                    // too many tries: stop until reset()
  }
  enum Timeout: Equatable {
    case rebuild(after: Double?)   // nil: the usual rebuild (MiddleClickTapHealth decides when)
    case standDown                 // remove the taps, "error", until reset()
  }

  private(set) var failingSince: Double?
  private(set) var tries = 0
  private(set) var gaveUp = false
  private(set) var stoodDown = false
  private var lastLog = 0.0
  private var timeouts: [Double] = []
  private var calmGap = MiddleClickTapRecovery.calmFirst

  /// A try to make the taps failed. now: seconds since boot. locked: screen locked or this login not on screen.
  mutating func failed(at now: Double, locked: Bool = false) -> Action {
    guard let since = failingSince else {
      failingSince = now; lastLog = now
      if !locked { tries = 1 }
      return .logFirst
    }
    if locked { failingSince = now; return stillLine(now, since) }   // the 30 s start again once unlocked
    tries += 1
    if tries >= MiddleClickTapRecovery.maxTries && !gaveUp { gaveUp = true; return .giveUp }
    return stillLine(now, since)
  }

  private mutating func stillLine(_ now: Double, _ since: Double) -> Action {
    guard now - lastLog >= MiddleClickTapRecovery.stillEvery else { return .none }
    lastLog = now
    return .logStill(seconds: Int(now - since))
  }

  /// How long to wait before the next try (2 s doubling, at most 60 s). nil: no more tries until reset().
  var nextWait: Double? {
    if gaveUp || stoodDown { return nil }
    let n = max(tries, 1)
    return min(MiddleClickTapRecovery.firstRetry * pow(2, Double(n - 1)), MiddleClickTapRecovery.retryMax)
  }

  /// Master Settings says "error": failing for 30 s in a row, given up, or stood down.
  func error(at now: Double) -> Bool {
    if gaveUp || stoodDown { return true }
    guard let s = failingSince else { return false }
    return now - s >= MiddleClickTapRecovery.errorAfter
  }

  /// The taps were made: all clear except the timeout history. Returns how long it had failed, nil if it had not.
  @discardableResult
  mutating func installed(at now: Double) -> Double? {
    defer { failingSince = nil; tries = 0; gaveUp = false }
    return failingSince.map { now - $0 }
  }

  /// Something changed (switch, permission back, wake, unlock): try again from the start.
  mutating func reset() {
    failingSince = nil; tries = 0; gaveUp = false; stoodDown = false
    timeouts = []; calmGap = MiddleClickTapRecovery.calmFirst
  }

  /// macOS paused a tap for a slow answer.
  mutating func timedOut(at now: Double) -> Timeout {
    timeouts = timeouts.filter { now - $0 < MiddleClickTapRecovery.stormWindow } + [now]
    if timeouts.count >= MiddleClickTapRecovery.stormLimit { stoodDown = true; return .standDown }
    let recent = timeouts.filter { now - $0 < MiddleClickTapRecovery.timeoutWindow }.count
    guard recent >= MiddleClickTapRecovery.timeoutLimit else { calmGap = MiddleClickTapRecovery.calmFirst; return .rebuild(after: nil) }
    let wait = calmGap
    calmGap = min(calmGap * 2, MiddleClickTapRecovery.calmMax)
    return .rebuild(after: wait)
  }
}

/// "User input" pauses (V1.69, 19 Nov 2026). macOS pauses every tap with "user input" when secure
/// input comes on (a password field, a password manager, Terminal's Secure Keyboard Entry), and it
/// pauses each NEW tap the moment it is made while that lasts. A tap that was paused and switched back
/// on keeps handing over clicks, but the pressure tap stays deaf (1 Nov 2026), so presses then carry
/// 0 pressure events and no firm press can become a middle click.
///
/// V1.65 (SecureInputPause) only waited while IsSecureEventInputEnabled() said yes. On macOS 27 it
/// almost never does for another app's secure input (1 time in about 400 pauses on 18 and 19 Nov), so
/// the helper went on making new taps every 5 s, each one paused at once (deaf) for as long as it
/// lasted: 12 minutes after Master 1.67 started on 19 Nov at 01:01.
///
/// Now it does not need to see secure input at all:
/// - A pause only switches the taps back on. They are made again once, after 10 s with no pause.
/// - If the new taps are paused at once (within 2 s), the condition is still on: the wait doubles
///   (10, 20, 40, then 60 s at most) instead of a new try every 5 s. A rebuild that holds for 2 s
///   brings the wait back to 10 s.
/// - When secure input can be seen (macOS sometimes says so), the taps are made again within 2 s of
///   it ending.
/// One log line per episode, never one per pause.
struct MiddleClickPauseCalm {
  static let calm = 10.0
  static let echoWindow = 2.0
  static let waitMax = 60.0

  private(set) var waiting = false
  private(set) var wait = MiddleClickPauseCalm.calm
  private var lastPause = -Double.infinity
  private var lastRebuild = -Double.infinity
  private var sawSecure = false

  /// macOS paused the taps (or a tap was found off). True when this opens an episode (one log line).
  mutating func paused(at t: Double, secure: Bool) -> Bool {
    if t - lastRebuild < MiddleClickPauseCalm.echoWindow, lastPause < lastRebuild {   // the fresh taps were paused at once
      wait = min(wait * 2, MiddleClickPauseCalm.waitMax)
    }
    let first = !waiting
    waiting = true
    lastPause = t
    if secure { sawSecure = true }
    return first
  }

  /// Every 2 s. True: make the taps again now (once per episode).
  mutating func check(at t: Double, secure: Bool) -> Bool {
    guard waiting else {
      if lastRebuild > lastPause, t - lastRebuild >= MiddleClickPauseCalm.echoWindow { wait = MiddleClickPauseCalm.calm }   // the last rebuild held
      return false
    }
    if secure { sawSecure = true; return false }
    guard sawSecure || t - lastPause >= wait else { return false }
    waiting = false
    sawSecure = false
    return true
  }

  /// Any rebuild (after calm, a timeout, or deaf pressure): for telling an echo pause from a new one.
  mutating func rebuilt(at t: Double) { lastRebuild = t }
}
