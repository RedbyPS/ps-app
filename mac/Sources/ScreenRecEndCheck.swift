import AppKit

// Master 1.90 Nebula: the meeting end check, the thin part. ScreenRecEndCheckCore.swift has every rule and its tests; this file only feeds
// it the island's calendar plan (Island.swift, one line where page state arrives), the recorder's take and the moments that matter
// (wake, the clock changing, the screens waking), and turns its answer into the recorder's own card through the recorder's own queue.
// It never stops anything by itself: only Yes on the card, through the same stop as every other Stop and save.
final class ScreenRecEndCheck {
  static let shared = ScreenRecEndCheck()
  /// The state and every answer (ScreenRecEndCheckCore.swift SREndRun); this file adds the timers, the macOS notices and the gates.
  private let run = SREndRun()
  private var timer: Timer?
  private var lifeTimer: Timer?
  private var watching = false
  private var lastPlanAt = 0.0

  private var nowMs: Double { (Date().timeIntervalSince1970 * 1000).rounded() }

  init() {
    run.brain = { ScreenRecIsland.shared.brain }
    // Private mode, a protected app in front (where the island would not show), the recorder switched off: the card waits.
    run.blocked = {
      guard let b = ScreenRecIsland.shared.brain else { return true }
      return PrivateHold.shared.on || !b.controller.gateOpen || !IslandRules.show(protectedFront: Protected.front, rules: BuildRules.now)
    }
    run.markDeliberate = { SRStopIntent.mark($0) }
  }

  /// The page's island state arrived with its meetings (`meets`, seconds): the calendar plan, every sync (at least once a minute).
  func planSeen(_ meets: [IslandMeet]) {
    watch()
    lastPlanAt = nowMs
    run.plan(meets.map { SRPlanEvent(id: $0.id, startMs: ($0.start * 1000).rounded(), endMs: ($0.end * 1000).rounded()) }, receivedMs: lastPlanAt)
    evaluate()
  }

  /// The recorder changed (ScreenRecIsland.recorderChanged): a new take, a stop, a pause. A card for a take that ended comes down.
  /// Also reached synchronously from inside the stop that Yes makes (SREndRun.cardAction finished with the core before it).
  func recorderChanged() {
    watch()
    run.recorderChanged()
    evaluate()
  }

  /// One look: deliver now, or look again at the time the core says (never later than a minute from now).
  func evaluate() {
    timer?.invalidate(); timer = nil
    if case .wait(let until) = run.evaluate(nowMs: nowMs) {
      let secs = min(60, max(1, (until - nowMs) / 1000))
      timer = Timer.scheduledTimer(withTimeInterval: secs, repeats: false) { [weak self] _ in self?.evaluate() }
    }
  }

  /// The card's turn came (ScreenRecIsland.show): checked once more just before it is drawn. False: it is dropped unseen.
  func mayShow() -> Bool {
    guard let k = run.mayShow() else { return false }
    lifeTimer?.invalidate()
    lifeTimer = Timer.scheduledTimer(withTimeInterval: SREndWords.life, repeats: false) { [weak self] _ in self?.run.timedOut(k) }
    return true
  }
  /// Yes or No on the card, as the bridge brought it (with its prompt's id). Yes stops the same take once; No changes nothing.
  func action(_ action: String) { run.cardAction(action) }
  /// The card left without a button (Esc, the x, a timeout, going away) or never made it (dropped, private mode).
  func cardClosed(_ why: SRCardRouter.Why) {
    guard run.core.inFlight != nil else { return }
    run.cardClosed(why)
    evaluate()
  }

  /// Wake, a changed clock or time zone, the screens waking: one more look (the core works on wall clock times).
  private func watch() {
    guard !watching else { return }
    watching = true
    let ws = NSWorkspace.shared.notificationCenter, nc = NotificationCenter.default
    for name in [NSWorkspace.didWakeNotification, NSWorkspace.screensDidWakeNotification, NSWorkspace.sessionDidBecomeActiveNotification] {
      ws.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in self?.evaluate() }
    }
    for name in [Notification.Name.NSSystemClockDidChange, .NSSystemTimeZoneDidChange, NSApplication.didChangeScreenParametersNotification] {
      nc.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in self?.evaluate() }
    }
  }
}
