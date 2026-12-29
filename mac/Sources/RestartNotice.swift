import AppKit
import SwiftUI

// Master 1.89 the restart notice (the developer, 11 Dec 2026: tell me when Master restarted my Mac). When the restart helper's own timer (Auto
// reboot: the Mac stayed locked for the set time) restarted this Mac, the first time Master opens or the Tab list comes up after
// that restart an island card says "Master restarted your Mac after X of it being locked" and when, offers the timer right there
// (the same lengths, limits and helper path as Security's "Restart after"), and has Close.
//
// The rules are RestartNoticeCore.swift (tested: tests/restart-notice-test.sh), the face is RestartNoticeView.swift (drawn
// offscreen frame by frame: tests/restart-notice-frames.sh). This file only reads the Mac and carries things out:
//  - It reads what the helper already reports (AutoReboot.helper: its history and lock periods), this boot's start
//    (kern.boottime) and boot id, Travel mode's state, and Master's own note of what it showed. The helper is not changed and
//    is asked nothing new.
//  - The card comes out of the island on the 1.87 check-in stage (IslandCheckIn: one still window, the island's own shape
//    growing into a centred card on one spring, and back with its landing bounce), through the shared island queue, so it is
//    never on top of another card or of the start scene.
//  - Never over 1Password or Signal: nothing opens while either is in front, it goes at once when one comes to the front and
//    comes back when they have gone (it was not closed by the person). It never takes the keyboard or the focus. It also
//    waits while the Mac is locked, in private mode, and while Sleep mode or Sentry mode is up (locked or private: no timer,
//    the unlock and private mode off events bring it back).
//  - Once per restart: the moment the card is on screen Master writes that restart and this boot down (its own defaults; a self
//    test copy keeps the note in memory and never touches the real ones).
//  - The timer: a press changes Master's own setting exactly as Security does (AutoReboot.minutes, which sends setConfig to the
//    helper), then Master asks the helper for its status once more and only says "Saved" when that fresh answer holds the new
//    length. Nothing here waits on the main thread: it looks again every 0.15 s for at most 8 s. Like Security's own control
//    it works only while Master is unlocked (the Tab list, where Security lives, opens only then); locked, the card says so.
//  - Sound: one soft sound as it opens and the stage's own soft landing sound on Close, only with Master's island sounds on,
//    never while Do Not Disturb mutes sounds, never in private mode, never in a test copy.
final class RestartNotice {
  static let shared = RestartNotice()
  typealias Core = RestartNoticeCore
  let m = RestartNoticeModel()

  /// The helper has answered once in this run and the question is settled (a restart always starts another run).
  private var decided = false
  /// The restart to tell about, until the person closes the card.
  private var want: Core.Record?
  private(set) var isOpen = false
  private var queueId: String?
  private var retry: DispatchWorkItem?
  private var started = false
  private let launched = ProcessInfo.processInfo.systemUptime

  /// The length the card shows, and where the timer stood when the card first opened (the card never goes under it).
  private var minutes = 0
  private var floor = 0
  /// A press not sent yet, a save on its way, and what the last saves came to.
  private var saveWork: DispatchWorkItem?
  private var saving: (asked: Int, started: Double, reasked: Double?)?
  private var lookWork: DispatchWorkItem?
  private var confirmed: Int?
  private var unconfirmed: Int?

  /// Master itself is unlocked (main.swift: the vault). Security's control is reachable only then, so the card's is too.
  var masterUnlocked: () -> Bool = { false }
  /// While the card is out: one look a second at whether its control may be used (Master unlocking, the helper going).
  private var gateWork: DispatchWorkItem?
  private var gateWas = false

  /// A self test copy's note of what it showed (never the real defaults).
  private var memorySeen = Core.Seen()
  private func readSeen() -> Core.Seen { IS_TEST_COPY ? memorySeen : Core.readSeen(UserDefaults.standard) }
  private func writeSeen(_ s: Core.Seen) { if IS_TEST_COPY { memorySeen = s } else { Core.writeSeen(s, to: UserDefaults.standard) } }

  // MARK: this boot

  private static func sysctlString(_ name: String) -> String {
    var size = 0
    guard sysctlbyname(name, nil, &size, nil, 0) == 0, size > 0 else { return "" }
    var buf = [CChar](repeating: 0, count: size)
    guard sysctlbyname(name, &buf, &size, nil, 0) == 0 else { return "" }
    return String(cString: buf)
  }
  /// kern.boottime: when this Mac started, wall seconds (0 when it cannot be read: then nothing shows).
  private static func bootedAt() -> Double {
    var tv = timeval(), size = MemoryLayout<timeval>.size
    guard sysctlbyname("kern.boottime", &tv, &size, nil, 0) == 0 else { return 0 }
    return Double(tv.tv_sec) + Double(tv.tv_usec) / 1e6
  }

  // MARK: deciding

  /// At launch (main.swift, after AutoReboot.start): Master opening is the first of the two moments.
  func start() {
    guard !started else { return }
    started = true
    AutoReboot.shared.observe { [weak self] in self?.helperChanged() }
    // The two events that end a wait while locked or in private mode (no timer runs meanwhile). The unlock is looked at a
    // second later, as the session's locked flag can lag the notification.
    DistributedNotificationCenter.default().addObserver(forName: .init("com.apple.screenIsUnlocked"), object: nil, queue: .main) { [weak self] _ in
      DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self?.waitEnded() }
    }
    PrivateHold.shared.watchOff { [weak self] in self?.waitEnded() }
    check("Master opened")
  }
  /// The Tab list came up (main.swift showOverlay): the second moment. Asks the helper afresh when it has not answered yet.
  func tabShown() {
    guard started, !decided || want != nil else { return }
    // Only a helper macOS lists as on is asked (a Mac without the helper has nothing to tell, and is never asked on a Tab press).
    let a = AutoReboot.shared
    if !decided, a.helper.isEmpty, a.helperState == "on" { a.refresh() }
    check("the Tab list")
  }
  /// The Mac was unlocked or private mode went off: a card that waited for it comes out now (once only still holds: tryShow
  /// does nothing when no card is due, one is out, or one is queued).
  private func waitEnded() { if want != nil, !isOpen, queueId == nil { tryShow() } }
  private func helperChanged() {
    check("the helper answered")
    // A save the helper had not confirmed in time, confirmed now.
    if isOpen, saving == nil, let n = unconfirmed, n == minutes, let r = readBackNow(asked: n) { finished(r, asked: n) }
  }

  private func check(_ at: String) {
    if decided { if want != nil { tryShow() }; return }
    let a = AutoReboot.shared, h = a.helper
    let live = !h.isEmpty && (h["safeMode"] as? Bool) != true && a.helperState == "on"
    guard live else { return }                                      // nothing is read or decided until the helper answers
    let travel = Travel.stateNow(), seen = readSeen()
    let f = Core.Facts(helperLive: live, history: Core.entries(h["history"]), periods: Core.periods(h["periods"]), bootedAt: Self.bootedAt(),
                       boot: Self.sysctlString("kern.bootsessionuuid"), seen: seen, travelOn: travel.on, travelSince: travel.since)
    let o = Core.decide(f)
    guard o.why != .noHelper else { return }
    decided = true
    if let s = Core.seenAfter(o, seen: seen) { writeSeen(s) }
    if let r = o.show {
      masterLog("Master restart notice: the restart helper's timer restarted this Mac\(r.locked.map { " after \(Core.lockedText($0)) locked" } ?? ""); the card comes out (\(at))")
      want = r
      tryShow()
    } else {
      masterLog("Master restart notice: no card (\(o.why.rawValue))")
    }
  }

  // MARK: showing

  private func later(_ s: Double) {
    retry?.cancel()
    let w = DispatchWorkItem { [weak self] in self?.tryShow() }
    retry = w
    DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w)
  }

  /// On the next screen the person looks at: unlocked, not over 1Password or Signal, nothing else on the stage.
  private func tryShow() {
    retry?.cancel(); retry = nil
    guard let rec = want, !isOpen, queueId == nil else { return }
    if Protected.front { return }                                   // protectedChanged brings it back once they have gone
    // The start scene takes the island's turn first. Locked or in private mode: no timer, the unlock or private mode off
    // event (start) brings it back. Another card on the stage: a look a second.
    let busy = IslandCheckIn.shared.isOpen || SleepScreen.shared.isUp || Sentry.shared.isUp || Island.shared.hatchHeld
    switch Core.wait(sinceLaunch: ProcessInfo.processInfo.systemUptime - launched, locked: MacState.locked(), privateOn: PrivateHold.shared.on, stageBusy: busy) {
    case .after(let s): later(s); return
    case .event: return
    case .now: break
    }
    let id = "restartNote:\(rec.id)"
    queueId = id
    let o = IslandQueue.shared.enqueue(id: id, kind: "restartNote", priority: .normal, ttl: nil,
                                       show: { [weak self] in self?.show(rec, queue: id) },
                                       visible: { [weak self] in self?.isOpen == true },
                                       close: { [weak self] in self?.close() },
                                       dropped: { [weak self] in if self?.queueId == id { self?.queueId = nil; self?.later(30) } })
    if o == .showNow { show(rec, queue: id) }
  }

  private func show(_ rec: Core.Record, queue: String) {
    guard want == rec, !isOpen, !Protected.front, !MacState.locked(), !PrivateHold.shared.on, !SleepScreen.shared.isUp, !Sentry.shared.isUp else {
      finishQueue(); if !Protected.front { later(2) }; return
    }
    let a = AutoReboot.shared
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    minutes = a.minutes
    floor = floor == 0 ? minutes : min(floor, minutes)
    let rest: Core.Status = confirmed == minutes && minutes != floor ? .saved(minutes) : resting
    let text = Core.plain(minutes: minutes)
    var tx = Transaction(); tx.disablesAnimations = true
    withTransaction(tx) {
      m.line = Core.line(app: AppName.brief, locked: rec.locked)
      m.when = Core.whenText(at: rec.at, now: Date().timeIntervalSince1970, calendar: .current, locale: .current)
      m.valueFrom = text; m.valueTo = text; m.valueUp = true; m.valueT = 1
      m.statusFrom = rest; m.statusTo = rest; m.statusT = 1
      m.calm = calm
    }
    buttons()
    let view = RestartNoticeView(m: m, longer: { [weak self] in self?.press(longer: true) }, shorter: { [weak self] in self?.press(longer: false) },
                                 close: { [weak self] in self?.close() })
    let ok = IslandCheckIn.shared.open(kind: .restart, card: Core.cardSize, calm: calm, standIn: true, content: AnyView(view),
                                       esc: { [weak self] in self?.close() }, double: {})
    guard ok else { finishQueue(); later(2); return }
    isOpen = true
    watchGate()
    writeSeen(Core.seenShown(rec, seen: readSeen(), boot: Self.sysctlString("kern.bootsessionuuid")))   // once per restart, from now
    if !calm && soundsOn { playOpen() }
    masterLog("Master restart notice: card shown")
  }

  /// Close or Escape: back into the island with the bounce (and its soft sound when Master's sounds are on). It does not return.
  func close() {
    guard isOpen else { return }
    sendPending(watch: false)
    stopLooking()
    isOpen = false; want = nil
    masterLog("Master restart notice: closed")
    let ci = IslandCheckIn.shared
    if ci.isOpen && ci.kind == .restart { ci.close(sound: soundsOn) { [weak self] in self?.finishQueue() } } else { finishQueue() }
  }

  /// The Sleep chooser was asked for (LullIsland.tryOpen): the card steps aside without a sound and comes back afterwards.
  func stepAside() {
    guard isOpen else { return }
    sendPending(watch: false)
    stopLooking()
    isOpen = false
    let ci = IslandCheckIn.shared
    if ci.isOpen && ci.kind == .restart { ci.close(sound: false) { [weak self] in self?.finishQueue(); self?.later(1.5) } } else { finishQueue(); later(1.5) }
  }

  /// 1Password or Signal came to the front: gone at once, back once they have left. Called before the stage hides itself
  /// (IslandProgress.protectedChanged).
  func protectedChanged() {
    if Protected.front {
      retry?.cancel(); retry = nil
      guard isOpen else { return }
      sendPending(watch: false)
      stopLooking()
      isOpen = false
      let ci = IslandCheckIn.shared
      if ci.isOpen && ci.kind == .restart { ci.hideNow() }
      finishQueue()
      // Nothing written (BuildRules.swift: no log line when 1Password or Signal comes to the front; Gate 2 round 2, finding 6).
    } else if want != nil, !isOpen {
      later(0.6)
    }
  }

  private func finishQueue() { if let q = queueId { queueId = nil; IslandQueue.shared.finish(q) } }

  // MARK: sound

  private var soundsOn: Bool {
    !IS_TEST_COPY && Core.sounds(islandSounds: (UserDefaults.standard.object(forKey: HatchCore.soundsKey) as? Bool) != false,
                                 dndMutes: DND.shared.mutes("sounds"), privateOn: PrivateHold.shared.on)
  }
  private func playOpen() {
    let land = CheckInCore.handOver + CheckInCore.settle(CheckInCore.out)
    let tones = Core.openTones(landAt: land).map { Sfx.Tone(f: $0.f, to: $0.to, dur: $0.dur, peak: $0.peak, wave: $0.wave, at: $0.at) }
    BigIslandSound.play("restart-note-open", tones, Core.openVolume)   // never in a test copy, never while Do Not Disturb mutes sounds
  }

  // MARK: the timer

  /// The helper is on and answering, and Master is unlocked: the timer can be changed from here, as it could in Security.
  private var helperOn: Bool { let a = AutoReboot.shared; return !a.helper.isEmpty && a.helperState == "on" }
  private var canChange: Bool { Core.canChange(helperOn: helperOn, unlocked: masterUnlocked()) }
  private var resting: Core.Status { Core.resting(minutes: minutes, helperOn: helperOn, unlocked: masterUnlocked(), app: AppName.brief) }
  /// While the card is out, once a second: Master was unlocked or locked, or the helper went. The buttons and the resting line
  /// follow (a save on its way, or its result, is left alone).
  private func watchGate() {
    gateWork?.cancel(); gateWork = nil
    guard isOpen else { return }
    let can = canChange
    if can != gateWas {
      gateWas = can
      buttons()
      let s = m.statusTo
      if saveWork == nil && saving == nil && (s == .hint || s == .top || s == .helperOff || s.lock) { setStatus(resting) }
    }
    let w = DispatchWorkItem { [weak self] in self?.watchGate() }
    gateWork = w
    DispatchQueue.main.asyncAfter(deadline: .now() + 1, execute: w)
  }
  private func buttons() {
    let can = canChange
    gateWas = can
    let up = can && Core.longer(minutes, choices: AutoReboot.minuteChoices) != nil
    let down = can && Core.shorter(minutes, floor: floor, choices: AutoReboot.minuteChoices) != nil
    if m.canLonger != up { m.canLonger = up }
    if m.canShorter != down { m.canShorter = down }
  }
  private var spring: Animation {
    m.calm ? .easeOut(duration: 0.14) : .spring(response: Core.swapSpring.response, dampingFraction: Core.swapSpring.damping)
  }
  /// The old words are set in place with no animation, and the move starts on the next turn (the same order as the stage's
  /// own opening), so it always runs from the start.
  private func swapValue(to n: Int, up: Bool) {
    var tx = Transaction(); tx.disablesAnimations = true
    withTransaction(tx) { m.valueFrom = m.valueTo; m.valueTo = Core.plain(minutes: n); m.valueUp = up; m.valueT = 0 }
    DispatchQueue.main.async { [weak self] in guard let self else { return }; withAnimation(self.spring) { self.m.valueT = 1 } }
  }
  private func setStatus(_ s: Core.Status) {
    guard s != m.statusTo else { return }
    var tx = Transaction(); tx.disablesAnimations = true
    withTransaction(tx) { m.statusFrom = m.statusTo; m.statusTo = s; m.statusT = 0 }
    DispatchQueue.main.async { [weak self] in guard let self else { return }; withAnimation(self.spring) { self.m.statusT = 1 } }
  }

  /// The plus or the minus (internal so a later self test can press as a person would).
  func press(longer up: Bool) {
    guard isOpen, !Protected.front, canChange else { return }
    let list = AutoReboot.minuteChoices
    guard let next = up ? Core.longer(minutes, choices: list) : Core.shorter(minutes, floor: floor, choices: list),
          AutoReboot.minuteRange.contains(next), Core.allowed(next) else { return }
    minutes = next
    unconfirmed = nil
    lookWork?.cancel(); lookWork = nil; saving = nil   // an older save on its way is overtaken by this press
    swapValue(to: next, up: up)
    setStatus(.saving(next))
    buttons()
    saveWork?.cancel()
    let w = DispatchWorkItem { [weak self] in self?.saveWork = nil; self?.save(next, watch: true) }
    saveWork = w
    DispatchQueue.main.asyncAfter(deadline: .now() + Core.saveDelay, execute: w)
  }

  /// A press still waiting to be sent goes now (the card is closing or stepping aside).
  private func sendPending(watch: Bool) {
    guard let w = saveWork else { return }
    w.cancel(); saveWork = nil
    save(minutes, watch: watch)
  }
  private func stopLooking() { lookWork?.cancel(); lookWork = nil; saving = nil; gateWork?.cancel(); gateWork = nil }

  /// Sends the length the way Security does: Master's own setting, which AutoReboot hands to the helper with setConfig.
  private func save(_ n: Int, watch: Bool) {
    let a = AutoReboot.shared
    guard AutoReboot.minuteRange.contains(n) else { return }
    if n == a.minutes {   // nothing to send: back where Master's setting already is
      if watch { setStatus(n == confirmed && n != floor ? .saved(n) : resting) }
      return
    }
    masterLog("Master restart notice: restart timer \(a.minutes) -> \(n) min, from the card")
    let t0 = Date().timeIntervalSince1970
    a.minutes = n
    guard watch else { return }
    saving = (n, t0, nil)
    look()
  }

  private func readBackNow(asked: Int) -> Core.Saved? {
    let a = AutoReboot.shared, eff = a.effective, h = a.helper
    return Core.readBack(asked: asked, effectiveMode: eff.mode, effectiveMinutes: eff.minutes,
                         helperMode: h["mode"] as? String, helperMinutes: (h["minutes"] as? NSNumber)?.intValue)
  }

  /// One look while a save is on its way (RestartNoticeCore.saveStep has the rules). Never blocks: it comes back by itself.
  private func look() {
    lookWork = nil
    guard isOpen, let s = saving else { saving = nil; return }
    let a = AutoReboot.shared, eff = a.effective, h = a.helper, now = Date().timeIntervalSince1970
    let step = Core.saveStep(asked: s.asked, effectiveMode: eff.mode, effectiveMinutes: eff.minutes, helperMode: h["mode"] as? String,
                             helperMinutes: (h["minutes"] as? NSNumber)?.intValue, helperAt: a.helperAt.timeIntervalSince1970,
                             started: s.started, reasked: s.reasked, now: now)
    switch step {
    case .done(let r): saving = nil; finished(r, asked: s.asked); return
    case .reask: saving?.reasked = now; a.refresh()   // the read back: the helper's status, asked for by itself
    case .wait: break
    }
    let w = DispatchWorkItem { [weak self] in self?.look() }
    lookWork = w
    DispatchQueue.main.asyncAfter(deadline: .now() + Core.saveLook, execute: w)
  }

  private func finished(_ r: Core.Saved, asked: Int) {
    switch r {
    case .took, .held: confirmed = asked; unconfirmed = nil
    case .unconfirmed: unconfirmed = asked
    }
    masterLog("Master restart notice: restart timer \(asked) min, \(r == .took ? "the helper confirmed it" : r == .unconfirmed(nil) ? "the helper did not answer in time" : "read back: \(r)")")
    guard isOpen, asked == minutes else { return }
    setStatus(Core.status(after: r, asked: asked, hold: Travel.stateNow().on ? .travel : .sleep))
    buttons()
  }
}
