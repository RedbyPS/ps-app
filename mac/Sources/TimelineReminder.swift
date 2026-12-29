import AppKit
import SwiftUI

// Master 1.90 Timeline widgets: the Island reminder (task_3eef71ca57a6, interface.md 4 to 7). At the local time the person chose,
// the real Dynamic Island squeezes in a breath, then grows into the countdown card on the same stage as the other check-ins
// (IslandCheckIn.swift): "4 months until Sam and Alex's wedding", the number breathing gently, then it folds back into the island
// on its own. A click on the card or Escape folds it back at once with the soft bounce back sound.
//
// The page (web src/tlwatch.ts) sends the list every minute and on change ({type:"tlw:next"}); every word and number
// is the page's. The rules are TimelineReminderCore.swift (tested: tests/timeline-reminder-test.sh); this runs them with the wall
// clock, the island queue (IslandQueue, priority low, never interrupting another card), the check-in stage and the sound.
//  - Seen only once really on screen: "shown" goes to the page when the words are in (t 0.95) or the calm fade has finished, and
//    this Mac's own ledger (UserDefaults tlw.shown.<wid>) keeps it, so a refresh, a reopen or a restart never shows it twice, and
//    a widget never shows twice on one local day. Queued, held, dropped or closed early: nothing is marked.
//  - Holds (never through them, never marked): 1Password or Signal in front (an open card goes at once), the screen locked or
//    asleep, Sentry, the Sleep screen or a Lullaby sleep, Do Not Disturb muting the island, private mode, another card out.
//  - Reduce Motion and Low power: no squeeze, no spring, no breathing, a short fade at its place; the island stays.
//  - Wake, a time zone change or a clock change: asks the page for a fresh list ({type:"tlw:get"}) and looks again.
//  - The chime: once per card as it starts to grow, only where the island's own sounds may play (its sound switch, Do Not
//    Disturb, Sleep quiet, private mode); a test copy only writes the name down (Sfx.testOnly) and otherwise never plays it.
// Never takes the keyboard, never activates Master, the mouse only over the card, and the stage is ordered out and tucked to 1x1
// when it closes (IslandCheckIn, ScreenGuard): nothing invisible is left over the screen.

final class TimelineReminder {
  static let shared = TimelineReminder()
  private let test = ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil
  private var engine: TlwCore.Engine
  private let model = TlwCardModel()
  /// To the main page: {type:"tlw:get"} (wake, time zone or clock change, a native restart).
  private var post: ((String) -> Void)?
  private var wakeTimer: Timer?
  private var retry: DispatchWorkItem?
  /// The card's own timers (the squeeze, shown, breathing, hold): all cancelled when it goes.
  private var work: [DispatchWorkItem] = []
  private var screenAsleep = false
  private var lastAsk = Date.distantPast
  private var started = false
  /// The ledger keys written to UserDefaults (so a pruned mark is removed too).
  private var saved = Set<String>()

  private init() {
    var l = TlwCore.Ledger()
    if !test {
      l = TlwCore.Ledger.load(UserDefaults.standard.dictionaryRepresentation())
      saved = Set(l.shown.keys)
      l.prune(before: TlwCore.dayString(Date(), minusDays: 35))
    }
    engine = TlwCore.Engine(ledger: l)
    if !test { save() }
  }

  private var nowMs: Double { Date().timeIntervalSince1970 * 1000 }

  /** Once, at launch (main.swift): the system's clock, time zone, sleep and lock events, and the first ask. */
  func start(post: @escaping (String) -> Void) {
    guard !started else { return }
    started = true
    self.post = post
    let ws = NSWorkspace.shared.notificationCenter
    ws.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in self?.woke() }
    ws.addObserver(forName: NSWorkspace.screensDidWakeNotification, object: nil, queue: .main) { [weak self] _ in self?.screenAsleep = false; self?.woke() }
    ws.addObserver(forName: NSWorkspace.screensDidSleepNotification, object: nil, queue: .main) { [weak self] _ in self?.screenAsleep = true; self?.mustHide() }
    ws.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: .main) { [weak self] _ in self?.mustHide() }
    for n in [Notification.Name.NSSystemTimeZoneDidChange, Notification.Name.NSSystemClockDidChange] {
      // Planned for the old clock or zone: nothing fires until the page's fresh list arrives (TlwCore.Engine.clockChanged).
      NotificationCenter.default.addObserver(forName: n, object: nil, queue: .main) { [weak self] _ in self?.clockChanged() }
    }
    let dn = DistributedNotificationCenter.default()
    dn.addObserver(forName: Notification.Name("com.apple.screenIsLocked"), object: nil, queue: .main) { [weak self] _ in self?.mustHide() }
    dn.addObserver(forName: Notification.Name("com.apple.screenIsUnlocked"), object: nil, queue: .main) { [weak self] _ in self?.later(1) }
    ask()
  }

  private func clockChanged() {
    lastAsk = .distantPast   // the ask goes now, whatever was asked a moment ago
    run(engine.clockChanged())
  }
  private func woke() {
    ask()
    later(1)
  }
  /** Asks the page for both lists now (at most every 2 s). */
  private func ask() {
    guard Date().timeIntervalSince(lastAsk) > 2 else { return }
    lastAsk = Date()
    post?(#"{"type":"tlw:get"}"#)
  }

  /** The moment's gates and looks, read live. */
  func env() -> TlwCore.Env {
    var e = TlwCore.Env()
    e.protectedFront = Protected.front
    e.screenLocked = MacState.locked()
    e.screenAsleep = screenAsleep
    e.sentry = Sentry.shared.engaged
    e.sleepScreen = SleepScreen.shared.isUp
    e.lullQuiet = DND.shared.lullSilences
    e.dndIsland = DND.shared.mutes("island")
    e.privateOn = PrivateHold.shared.on
    e.otherCard = (IslandCheckIn.shared.isOpen && IslandCheckIn.shared.kind != .timeline) || DayCardWindow.shared.isOpen
    e.reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    e.lowPower = LowPower.shared.asleep("looks") || ProcessInfo.processInfo.isLowPowerModeEnabled
    e.islandSounds = (UserDefaults.standard.object(forKey: HatchCore.soundsKey) as? Bool) != false
    e.dndSounds = DND.shared.mutes("sounds")
    e.sleepSilences = DND.shared.sleepSilencesSounds
    return e
  }

  // ---------- from the page ----------
  /** {type:"tlw:next"} from the main vault window. Anything malformed is ignored whole. */
  func fromPage(_ msg: [String: Any]) {
    guard let n = TlwCore.next(msg) else { masterLog("Master timeline reminder: a list was ignored (not well formed)"); return }
    run(engine.receive(n, now: nowMs, env: env()))
  }

  /** 1Password or Signal came to the front or left (main.swift Protected.onChange). */
  func protectedChanged() {
    if Protected.front { mustHide() } else { later(0.6) }
  }
  private func mustHide() { run(engine.mustHide(now: nowMs, env: env())) }
  private func pump() { run(engine.pump(now: nowMs, env: env())) }
  private func later(_ s: Double) {
    retry?.cancel()
    let w = DispatchWorkItem { [weak self] in self?.retry = nil; self?.pump() }
    retry = w
    DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w)
  }

  // ---------- the effects ----------
  private func run(_ fx: [TlwCore.Effect]) {
    for e in fx {
      switch e {
      case .enqueue(let it): enqueue(it)
      case .finishQueue(let id): IslandQueue.shared.finish(id)
      case .chime: chime()
      case .open(let it, let calm): open(it, calm: calm)
      case .close(let sound): close(sound: sound)
      case .hideNow:
        cancelWork(); unbreathe(); unsqueeze()
        if IslandCheckIn.shared.isOpen && IslandCheckIn.shared.kind == .timeline { IslandCheckIn.shared.hideNow() }   // never another card
      case .send(let id): Island.shared.onAction?("tlw", id)
      case .saveLedger: save()
      case .wakeAt(let ms): arm(ms)
      case .retryIn(let s): later(s)
      case .ask: ask()
      case .log(let s): masterLog("Master timeline reminder: \(s)")
      }
    }
  }

  private func enqueue(_ it: TlwCore.Item) {
    let id = TlwCore.queueId(it.key), key = it.key
    let ttl = max(1, (it.until - nowMs) / 1000)
    let o = IslandQueue.shared.enqueue(id: id, kind: "timeline", priority: .low, ttl: ttl,
                                       show: { [weak self] in self?.turn(key) },
                                       visible: { [weak self] in self?.engine.current?.key == key },
                                       close: { [weak self] in self?.personClosed(key) },
                                       dropped: { [weak self] in self?.queueDropped(key) })
    if o == .showNow { DispatchQueue.main.async { [weak self] in self?.turn(key) } }
  }
  private func turn(_ key: String) { run(engine.turn(key, now: nowMs, env: env())) }
  private func queueDropped(_ key: String) { run(engine.queueDropped(key, now: nowMs, env: env())) }
  private func personClosed(_ key: String) { run(engine.personClosed(key)) }

  private func after(_ s: Double, _ f: @escaping () -> Void) {
    let w = DispatchWorkItem(block: f); work.append(w)
    DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w)
  }
  private func cancelWork() { work.forEach { $0.cancel() }; work = [] }

  private func chime() {
    if test && !Sfx.shared.testOnly { return }   // a test copy never makes a sound; with testOnly it only writes the name down
    Sfx.shared.play(TlwCore.chimeName, volume: TlwCore.chimeVolume)   // Sfx: silent in Sleep quiet and when Do Not Disturb mutes card sounds
  }

  /** The island breathes in (the existing squeeze, IslandMotionCore), then the card grows out of it. */
  private func squeeze() {
    withAnimation(.spring(response: 0.12, dampingFraction: 0.85)) { Island.shared.model.swell = CGFloat(IslandMotionCore.squeeze) }
  }
  private func unsqueeze() {
    guard Island.shared.model.swell != 0 else { return }
    withAnimation(.spring(response: 0.2, dampingFraction: 0.8)) { Island.shared.model.swell = 0 }
  }
  private func unbreathe() {
    var tx = Transaction(); tx.disablesAnimations = true
    withTransaction(tx) { model.breathe = false }
  }

  private func open(_ it: TlwCore.Item, calm: Bool) {
    cancelWork(); unbreathe()
    let key = it.key
    let view = TlwCardView(item: it, layout: TlwCore.layout(it.words), m: model, tap: { [weak self] in self?.personClosed(key) })
    let go = { [weak self] in
      guard let self else { return }
      self.unsqueeze()
      guard !Protected.front else { self.mustHide(); return }
      let ok = IslandCheckIn.shared.open(kind: .timeline, card: TlwCore.cardSize, calm: calm, standIn: true, content: AnyView(view),
                                         place: { island, screen in TlwCore.cardRect(island: island, screen: screen) },
                                         esc: { [weak self] in self?.personClosed(key) }, double: {})
      self.run(self.engine.opened(key, ok: ok))
      guard ok else { return }
      self.after(TlwCore.shownAfter(calm: calm)) { [weak self] in guard let self else { return }; self.run(self.engine.wordsIn(key)) }
      self.after(TlwCore.settledAfter(calm: calm)) { [weak self] in
        guard let self else { return }
        if !calm { withAnimation(.easeInOut(duration: TlwCore.breathePeriod / 2).repeatForever(autoreverses: true)) { self.model.breathe = true } }
        self.after(TlwCore.hold) { [weak self] in self?.holdOver(key) }
      }
    }
    if calm || IslandCheckIn.islandNow() == nil { go(); return }
    squeeze()
    after(TlwCore.squeezeFor, go)
  }

  /** The hold ran out: folds back on its own, unless the mouse rests on the card (it waits while you read). */
  private func holdOver(_ key: String) {
    if let r = IslandCheckIn.shared.cardOnScreen, r.contains(NSEvent.mouseLocation) {
      after(0.4) { [weak self] in self?.holdOver(key) }
      return
    }
    run(engine.holdOver(key))
  }

  private func close(sound: Bool) {
    guard let key = engine.current?.key else { return }
    cancelWork()
    unbreathe()
    let back = { [weak self] in
      guard let self else { return }
      self.run(self.engine.gone(key, now: self.nowMs, env: self.env()))
    }
    guard IslandCheckIn.shared.isOpen, IslandCheckIn.shared.kind == .timeline else { back(); return }
    IslandCheckIn.shared.close(sound: sound) { back() }
  }

  /** The next slot, to the second (at most 30 minutes ahead; the page's minute list and wake look again anyway). */
  private func arm(_ ms: Double) {
    wakeTimer?.invalidate()
    let at = min(Date(timeIntervalSince1970: ms / 1000 + 0.05), Date().addingTimeInterval(30 * 60))
    let t = Timer(fire: max(at, Date().addingTimeInterval(0.05)), interval: 0, repeats: false) { [weak self] _ in self?.wakeTimer = nil; self?.pump() }
    t.tolerance = 0.2
    RunLoop.main.add(t, forMode: .common)
    wakeTimer = t
  }

  private func save() {
    guard !test else { return }
    let d = UserDefaults.standard
    for (wid, key) in engine.ledger.shown where d.string(forKey: TlwCore.ledgerKey(wid)) != key { d.set(key, forKey: TlwCore.ledgerKey(wid)) }
    for wid in saved where engine.ledger.shown[wid] == nil { d.removeObject(forKey: TlwCore.ledgerKey(wid)) }
    saved = Set(engine.ledger.shown.keys)
  }
}
