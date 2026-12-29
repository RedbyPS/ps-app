import AppKit
import SwiftUI

// Master 1.90 the Dynamic Orb's one time choice (OrbChoiceCore.swift has the rules and is tested: tests/orb-choice-test.sh).
// On the first 1.90 launch the stored switch is turned on through OrbitFeed.setEnabled (the Settings path; only when it was
// Off), the choice is marked pending, and one plain card asks "Keep it on" or "Turn it off". This file reads the Mac and
// carries that out:
//  - The card is the Orb's own kind of card on the 1.87 check-in stage (IslandCheckIn: out of the island, or a stand-in pill
//    when the island is not on screen), through the shared island queue, so it is never on top of another card. No new
//    animation or sound: the stage's own way out, Reduce Motion's calm fade, and closed silently like the Unable to launch card.
//  - It waits, still pending, while 1Password or Signal is in front, the Mac is locked, private mode, Sleep mode or Sentry mode
//    is up, Do Not Disturb mutes the island, a full screen app is in front, the start scene plays, an update runs, or another
//    card is out; it looks again every 2 s (a few flags, nothing about other apps is read). It goes at once when 1Password or
//    Signal comes to the front, steps aside for the Sleep chooser, and comes back after.
//  - It never takes the keyboard or the focus (the stage is a panel that never activates Master), and stays until answered (no time
//    out, so VoiceOver has all the time it needs); its buttons carry their words as accessibility labels.
//  - Turn it off: the answer is written first, then OrbitFeed.setEnabled(false), the ordinary Off. Keep it on and Escape change
//    nothing. The switch changed in Settings while it waits is the answer (the card goes silently). Nothing else of the orb's is
//    touched: its other prefs, chats and History, docking, place, plugins and permissions stay as they are.
//  - Never in a test copy: nothing is read, written or shown there.
final class OrbChoice {
  static let shared = OrbChoice()
  typealias Core = OrbChoiceCore

  private(set) var isOpen = false
  private var started = false
  private var record: Core.Record?
  private var queueId: String?
  private var retry: DispatchWorkItem?
  private var ownWrite = false
  /// The wait's lines (OrbChoiceCore.Diagnostics): never one while 1Password or Signal is in front (Gate 2 round 2, finding 6).
  private var diag = Core.Diagnostics(log: { masterLog($0) })
  private let launched = ProcessInfo.processInfo.systemUptime

  private func read() -> Core.Record? { Core.decode(UserDefaults.standard.dictionary(forKey: Core.key)) }
  private func write(_ r: Core.Record) { record = r; UserDefaults.standard.set(Core.encode(r), forKey: Core.key) }

  /// At launch (main.swift, right after OrbitFeed.shared.start()).
  func start() {
    dispatchPrecondition(condition: .onQueue(.main))
    guard !started else { return }
    started = true
    let feed = OrbitFeed.shared
    let applies = Core.applies(masterVersionName: MasterVersion.name)
    let rec = IS_TEST_COPY ? nil : read()
    let stored = feed.readEnabled()
    let plan = Core.launch(applies: applies, testCopy: IS_TEST_COPY, record: rec, storedOn: stored)
    guard plan != .nothing else { return }
    record = rec
    // Settings (the page's switch, or the orb's own settings panel) while it waits: that is the answer.
    let was = feed.onEnabled
    feed.onEnabled = { [weak self] on in was?(on); self?.switchChanged(on) }
    let now = Date().timeIntervalSince1970
    switch plan {
    case .nothing: return
    case .settle(let a):
      if let r = Core.answered(rec, a, now: now) { write(r) }
      masterLog("Master orb choice: settled (\(a.rawValue)), no card")
      return
    case .turnOnThenAsk(let turnOn):
      if turnOn { ownWrite = true; feed.setEnabled(true); ownWrite = false }   // the Settings path: stored, hooks as Settings would
      write(Core.pending(prior: stored, now: now))                            // pending from here: never turned on by itself again
      masterLog("Master orb choice: 1.90 turned the Dynamic Orb on\(turnOn ? " (it was off)" : " (it was on already)"), the card waits for its moment")
    case .ask:
      masterLog("Master orb choice: still pending from an earlier launch, the card waits for its moment")
    }
    tryShow()
  }

  private var pending: Bool { record?.state == .pending }

  private func switchChanged(_ on: Bool) {
    guard let a = Core.settingsAnswer(on: on, record: record, ownWrite: ownWrite) else { return }
    settle(a, sound: false)
  }

  // MARK: showing

  private func later(_ s: Double) {
    retry?.cancel()
    let w = DispatchWorkItem { [weak self] in self?.tryShow() }
    retry = w
    DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w)
  }

  private func gateNow() -> Core.Gate {
    Core.Gate(protectedFront: Protected.front, locked: MacState.locked(), privateOn: PrivateHold.shared.on,
              sleepOrSentry: SleepScreen.shared.isUp || Sentry.shared.isUp, dnd: DND.shared.mutes("island"),
              fullScreen: Island.shared.model.fullScreen, startScene: Cake.shared.kind != nil || Island.shared.hatchHeld,
              updating: Updater.shared.busy, stageBusy: IslandCheckIn.shared.isOpen,
              sinceLaunch: ProcessInfo.processInfo.systemUptime - launched)
  }

  private func tryShow() {
    retry?.cancel(); retry = nil
    guard pending, !isOpen, queueId == nil else { return }
    let g = gateNow()
    diag.look(g)
    if Core.blocked(g) != nil {
      later(Core.retry(g))
      return
    }
    let id = "orbChoice:1.90"
    queueId = id
    let o = IslandQueue.shared.enqueue(id: id, kind: "orbChoice", priority: .normal, ttl: nil,
                                       show: { [weak self] in self?.show(queue: id) },
                                       visible: { [weak self] in self?.isOpen == true },
                                       close: { [weak self] in self?.answer(.esc) },
                                       dropped: { [weak self] in if self?.queueId == id { self?.queueId = nil; self?.later(30) } })
    if o == .showNow { show(queue: id) }
  }

  private func show(queue: String) {
    guard pending, !isOpen, Core.blocked(gateNow()) == nil else { finishQueue(); if pending { later(2) }; return }
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    let view = OrbChoiceView(line: Core.body(app: AppName.brief), keep: { [weak self] in self?.answer(.keep) },
                             off: { [weak self] in self?.answer(.off) })
    let ok = IslandCheckIn.shared.open(kind: .orbChoice, card: OrbChoiceView.size, calm: calm, standIn: true, content: AnyView(view),
                                       esc: { [weak self] in self?.answer(.esc) }, double: {})
    guard ok else { finishQueue(); later(2); return }
    isOpen = true
    masterLog("Master orb choice: card shown")
  }

  /// A button or Escape.
  private func answer(_ a: Core.Answer) {
    guard isOpen, pending else { return }
    settle(a, sound: false)
  }

  /// Written first (durable), then the ordinary Off if that was the answer, then the card goes silently.
  private func settle(_ a: Core.Answer, sound: Bool) {
    guard let r = Core.answered(record, a, now: Date().timeIntervalSince1970) else { return }
    write(r)
    retry?.cancel(); retry = nil
    masterLog("Master orb choice: answered (\(a.rawValue))")
    if let on = Core.switchTo(a) { ownWrite = true; OrbitFeed.shared.setEnabled(on); ownWrite = false }
    let wasOpen = isOpen
    isOpen = false
    let ci = IslandCheckIn.shared
    if wasOpen, ci.isOpen, ci.kind == .orbChoice { ci.close(sound: sound) { [weak self] in self?.finishQueue() } } else { finishQueue() }
  }

  /// The Sleep chooser was asked for (LullIsland.tryOpen): the card steps aside silently, still pending, and comes back after.
  func stepAside() {
    guard isOpen else { return }
    isOpen = false
    let ci = IslandCheckIn.shared
    if ci.isOpen && ci.kind == .orbChoice { ci.close(sound: false) { [weak self] in self?.finishQueue(); self?.later(1.5) } } else { finishQueue(); later(1.5) }
  }

  /// 1Password or Signal came to the front: gone at once, still pending; it comes back once they have left. Called before the
  /// stage hides itself (IslandProgress.protectedChanged).
  func protectedChanged() {
    guard Protected.front else { if pending, !isOpen, queueId == nil { later(0.6) }; return }
    retry?.cancel(); retry = nil
    guard isOpen else { return }
    isOpen = false
    let ci = IslandCheckIn.shared
    if ci.isOpen && ci.kind == .orbChoice { ci.hideNow() }
    finishQueue()
    later(2)
    // Nothing written (BuildRules.swift: no log line when 1Password or Signal comes to the front; Gate 2 round 2, finding 6).
  }

  private func finishQueue() { if let q = queueId { queueId = nil; IslandQueue.shared.finish(q) } }
}

/// The card's face: the title, one line, and two buttons in the island card style (the same as the Unable to launch card's).
struct OrbChoiceView: View {
  var line: String
  var keep: () -> Void
  var off: () -> Void
  static let size = CGSize(width: 440, height: 168)
  @ObservedObject var m = OrbChoiceModel()

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(OrbChoiceCore.title).font(.system(size: 17, weight: .semibold)).foregroundColor(.white).lineLimit(1)
        .accessibilityAddTraits(.isHeader)
      Text(line).font(.system(size: 13.5, weight: .medium)).foregroundColor(Color(white: 0.76)).lineLimit(3)
        .fixedSize(horizontal: false, vertical: true).padding(.top, 6)
      Spacer(minLength: 12)
      HStack(spacing: 8) {
        Spacer(minLength: 0)
        pill(0, OrbChoiceCore.off, primary: false, action: off)
        pill(1, OrbChoiceCore.keep, primary: true, action: keep)
      }
    }
    .padding(.horizontal, 22).padding(.vertical, 20)
    .frame(width: Self.size.width, height: Self.size.height, alignment: .topLeading)
  }
  private func pill(_ i: Int, _ title: String, primary: Bool, action: @escaping () -> Void) -> some View {
    let over = m.hover == i
    return Button(action: action) {
      Text(title).font(.system(size: 12.5, weight: .semibold)).foregroundColor(.white).lineLimit(1)
        .padding(.horizontal, 14).frame(height: 30)
        .background(Capsule().fill(primary ? Color(red: 0xec / 255, green: 0x4e / 255, blue: 0x86 / 255).opacity(over ? 1 : 0.9) : Color.white.opacity(over ? 0.16 : 0.1)))
        .overlay(Capsule().stroke(Color.white.opacity(primary ? 0 : 0.12), lineWidth: 1))
        .contentShape(Capsule())
    }
    .buttonStyle(.plain)
    .onHover { [m] on in if on { m.hover = i } else if m.hover == i { m.hover = -1 } }
    .accessibilityLabel(title)
  }
}
/// The button under the pointer (no @State: Master is built without SwiftUI's macros).
final class OrbChoiceModel: ObservableObject { @Published var hover = -1 }
