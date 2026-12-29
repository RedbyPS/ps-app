import AppKit
import SwiftUI

// Master 1.91 Master Intelligence on the Mac: the suggestion card and its evidence view (pinned bridge, version 1:
// ~/Projects/ps-handover-notes/v191/intel-bridge-contract.md). The rules are IntelCore.swift (tested: tests/intel-core-test.sh);
// this runs them with the island queue, the check-in morph stage and the wall clock.
//
//  - The card: through the shared island queue (kind intel, priority low, 20 s wait limit), out of the island and just under it
//    on the check-in stage (IslandCheckIn, kind .intel). Every word is the page's: title, line, the optional note, Yes (only when
//    the page gives one), No, and "Show me how you know". Accessibility uses the same strings. No and Escape dismiss it.
//  - The evidence view: after "how", the card goes back into the island and the island grows into the centred evidence view on
//    its current screen (kind .intelEvidence): every row sent (day, order, minutes), scrolling if needed, then the gap, the
//    agreement, the provenance and the qualifier lines, and the page's Close. Close, Escape or a double click take it back.
//  - Gates, before and while it is up (the way back into the island too), and again at every press, before the evidence view
//    opens and right before Gym opens: 1Password or Signal in front, the screen locked, no visible island (off, hidden, away,
//    nothing on it; never a stand-in pill and never another display), Do Not Disturb muting the island, private mode, another
//    check-in on the stage. Then it goes at once and the page hears "dropped" (or nothing more, if it already answered). The
//    vault locking, a sign out or another account: gone at once with no answer. intelCancel: gone at once, no sound, no answer.
//    A gate closing is never logged, counted or named.
//  - Reduce Motion: a fade in place. Never takes the keyboard (Escape comes through the stage's existing observe-only monitor),
//    never activates Master, the mouse only over the card, and the stage is tucked to 1x1 once closed (IslandCheckIn, ScreenGuard).
//  - Nothing else: no network, no content in the log (reasons only), no telemetry, no writes. Only the answers.

/** The suggestion card's drawing. Every string is the page's. */
struct IntelCardView: View {
  var c: IntelCore.Card
  var press: (IntelCore.Press) -> Void
  static let titleFont = NSFont.systemFont(ofSize: 15, weight: .semibold)
  static let lineFont = NSFont.systemFont(ofSize: 13, weight: .regular)
  static let noteFont = NSFont.systemFont(ofSize: 11.5, weight: .medium)
  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(c.title).font(Font(Self.titleFont as CTFont)).foregroundColor(.white).fixedSize(horizontal: false, vertical: true)
      Text(c.line).font(Font(Self.lineFont as CTFont)).foregroundColor(Color(white: 0.78)).fixedSize(horizontal: false, vertical: true).padding(.top, 6)
      if let n = c.note {
        Text(n).font(Font(Self.noteFont as CTFont)).foregroundColor(Color(white: 0.56)).fixedSize(horizontal: false, vertical: true).padding(.top, 6)
      }
      Spacer(minLength: 12)
      HStack(spacing: 10) {
        if let y = c.buttons.yes {
          Button(action: { press(.yes) }) {
            Text(y).font(.system(size: 12.5, weight: .bold)).foregroundColor(.black).lineLimit(1)
              .padding(.horizontal, 16).padding(.vertical, 8)
              .background(Capsule().fill(Color.white)).contentShape(Capsule())
          }.buttonStyle(.plain).accessibilityLabel(y)
        }
        Button(action: { press(.no) }) {
          Text(c.buttons.no).font(.system(size: 12.5, weight: .bold)).foregroundColor(.white).lineLimit(1)
            .padding(.horizontal, 16).padding(.vertical, 8)
            .background(Capsule().stroke(Color.white.opacity(0.35), lineWidth: 1)).contentShape(Capsule())
        }.buttonStyle(.plain).accessibilityLabel(c.buttons.no)
      }
      .frame(height: 34, alignment: .leading)
      Button(action: { press(.how) }) {
        Text(c.buttons.how).font(.system(size: 12, weight: .semibold)).foregroundColor(Color(white: 0.72)).underline().lineLimit(1)
          .contentShape(Rectangle())
      }.buttonStyle(.plain).accessibilityLabel(c.buttons.how).padding(.top, 8).frame(height: 18 + 8, alignment: .bottomLeading)
    }
    .padding(IntelCore.cardPad)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .accessibilityElement(children: .contain)
    .accessibilityLabel(c.title)
  }
}

/** The evidence view's drawing: every row sent, then the four lines. Every string is the page's. */
struct IntelEvidenceView: View {
  var c: IntelCore.Card
  var close: () -> Void
  var body: some View {
    let e = c.evidence
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .center, spacing: 12) {
        Text(e.title).font(.system(size: 17, weight: .semibold)).foregroundColor(.white).lineLimit(1)
        Spacer(minLength: 8)
        Button(action: close) {
          Text(e.close).font(.system(size: 12.5, weight: .bold)).foregroundColor(.white).lineLimit(1)
            .padding(.horizontal, 14).padding(.vertical, 6)
            .background(Capsule().stroke(Color.white.opacity(0.35), lineWidth: 1)).contentShape(Capsule())
        }.buttonStyle(.plain).accessibilityLabel(e.close)
      }
      .padding(.bottom, 12)
      ScrollView(.vertical, showsIndicators: true) {
        VStack(alignment: .leading, spacing: 16) {
          ForEach(Array(e.groups.enumerated()), id: \.offset) { _, g in
            VStack(alignment: .leading, spacing: 5) {
              Text(g.head).font(.system(size: 12.5, weight: .semibold)).foregroundColor(Color(white: 0.92)).fixedSize(horizontal: false, vertical: true)
              ForEach(Array(g.rows.enumerated()), id: \.offset) { _, r in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                  Text(r.day).foregroundColor(Color(white: 0.62)).frame(width: 96, alignment: .leading).lineLimit(1)
                  Text(r.order).foregroundColor(Color(white: 0.84)).lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
                  Text(r.min).foregroundColor(.white).monospacedDigit().lineLimit(1)
                }
                .font(.system(size: 12, weight: .regular))
                .accessibilityElement(children: .combine)
              }
              if let m = g.more { Text(m).font(.system(size: 11.5, weight: .medium)).foregroundColor(Color(white: 0.55)) }
            }
          }
          Rectangle().fill(Color.white.opacity(0.12)).frame(height: 1)
          VStack(alignment: .leading, spacing: 7) {
            Text(e.gap).font(.system(size: 13, weight: .semibold)).foregroundColor(.white)
            Text(e.agree).font(.system(size: 13, weight: .regular)).foregroundColor(Color(white: 0.85))
            Text(e.provenance).font(.system(size: 11.5, weight: .regular)).foregroundColor(Color(white: 0.6))
            Text(e.qualifier).font(.system(size: 11.5, weight: .regular)).italic().foregroundColor(Color(white: 0.6))
          }
          .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.bottom, 4)
      }
    }
    .padding(22)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .accessibilityElement(children: .contain)
    .accessibilityLabel(e.title)
  }
}

final class IntelCard {
  static let shared = IntelCard()
  private var engine = IntelCore.Engine()
  /// To the main page: an intelAnswer (in order, tried again while the page loads: App.sendCardAction).
  private var post: (String) -> Void = { _ in }
  /// Opens the Tab list and runs IntelCore.gymJS there (App.openList(then:)).
  private var openGym: () -> Void = {}
  private var unlocked: () -> Bool = { false }
  private var timer: DispatchWorkItem?
  private var watch: Timer?
  private var started = false
  /// The page's account for the open vault ("sleep:account"); a change takes any card away.
  private var account: String?

  private var nowMs: Double { Date().timeIntervalSince1970 * 1000 }

  /** Once, at launch (main.swift). */
  func start(post: @escaping (String) -> Void, openGym: @escaping () -> Void, unlocked: @escaping () -> Bool) {
    guard !started else { return }
    started = true
    self.post = post; self.openGym = openGym; self.unlocked = unlocked
    let dn = DistributedNotificationCenter.default()
    dn.addObserver(forName: Notification.Name("com.apple.screenIsLocked"), object: nil, queue: .main) { [weak self] _ in self?.gateChanged() }
    let ws = NSWorkspace.shared.notificationCenter
    ws.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: .main) { [weak self] _ in self?.gateChanged() }
    DND.shared.onChange.append { [weak self] in self?.gateChanged() }
    PrivateHold.shared.watch { [weak self] in self?.gateChanged() }
  }

  /** The moment's gates, read live. */
  func env() -> IntelCore.Env {
    var e = IntelCore.Env()
    let isl = Island.shared, ci = IslandCheckIn.shared
    e.vaultUnlocked = unlocked()
    e.protectedFront = Protected.front
    e.screenLocked = MacState.locked()
    e.islandOff = isl.model.st.mode == "off" || isl.awayNow
    e.noAnchor = IslandCheckIn.islandNow() == nil   // the real island only, no stand-in (IntelCore.hold spawning)
    e.dndIsland = DND.shared.mutes("island")
    e.privateOn = PrivateHold.shared.on
    e.otherStage = (ci.isOpen && ci.kind != .intel && ci.kind != .intelEvidence) || DayCardWindow.shared.isOpen
    e.reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    return e
  }
  private func urgentAhead() -> Bool {
    IntelCore.behindUrgent(IslandQueue.shared.priorities(except: engine.pid.map(IntelCore.queueId)))
  }

  // ---------- from the page and the system ----------
  /** intelCard, intelCancel, intelDone or intelGym from the main vault window (main.swift). */
  func fromPage(_ msg: [String: Any]) {
    guard let m = IntelCore.decode(msg) else { masterLog("Master intel: a message was ignored (another version, or not well formed)"); return }
    switch m {
    case .card(let c): run(engine.receive(c, env: env(), urgentAhead: urgentAhead()))
    case .cancel(let p): run(engine.cancel(p))
    case .done(let p, let ok): run(engine.done(p, ok: ok))
    case .gym(let p):
      // The gates are read again at this very moment, right before the Tab list opens; a stale or late pid opens nothing.
      // Nothing is logged either way.
      if engine.gym(p, now: nowMs, env: env()) { openGym() }
    }
  }
  /** 1Password or Signal, Do Not Disturb, private mode, a lock or the island changed: looks again now. */
  func gateChanged() { run(engine.gate(env: env(), urgentAhead: urgentAhead())) }
  /** The vault locked or signed out (App.vaultUnlocked). */
  func vaultClosed() { run(engine.vaultGone()) }
  /** The page's account for the open vault ("sleep:account"). */
  func accountNow(_ a: String?) {
    let was = account
    account = a
    if was != a { run(engine.vaultGone()) }
  }

  private func turn(_ pid: String) { run(engine.turn(pid, env: env())) }
  private func press(_ b: IntelCore.Press, _ pid: String) { run(engine.press(b, pid: pid, env: env(), now: nowMs)) }   // gates first
  private func escape() { run(engine.escape(env: env())) }
  private func doubleClick() { run(engine.doubleClick(env: env())) }
  private func closedBack(_ pid: String) { run(engine.closedBack(pid, env: env())) }

  // ---------- the effects ----------
  private func ours(_ ci: IslandCheckIn) -> Bool { ci.isOpen && (ci.kind == .intel || ci.kind == .intelEvidence) }

  private func run(_ fx: [IntelCore.Effect]) {
    for e in fx {
      switch e {
      case .enqueue(let c): enqueue(c)
      case .finishQueue(let id): IslandQueue.shared.finish(id)
      case .openCard(let c, let calm): openCard(c, calm: calm)
      case .openEvidence(let c, let calm): openEvidence(c, calm: calm)
      case .close(let sound):
        guard let pid = engine.pid else { break }
        let ci = IslandCheckIn.shared
        if ours(ci) { ci.close(sound: sound) { [weak self] in self?.closedBack(pid) } }
        else { DispatchQueue.main.async { [weak self] in self?.closedBack(pid) } }
      case .hideNow:
        let ci = IslandCheckIn.shared
        if ours(ci) { ci.hideNow() }   // never another card's
      case .answer(let json): post(json)
      case .startTimer(let s): arm(s)
      case .stopTimer: timer?.cancel(); timer = nil
      case .log(let s): masterLog("Master intel: \(s)")
      }
    }
    watching()
  }

  private func enqueue(_ c: IntelCore.Card) {
    let pid = c.pid
    let o = IslandQueue.shared.enqueue(id: IntelCore.queueId(pid), kind: IntelCore.queueKind, priority: IntelCore.priority, ttl: IntelCore.waitLimit,
                                       show: { [weak self] in self?.turn(pid) },
                                       visible: { [weak self] in self?.engine.pid == pid && self?.engine.onStage == true },
                                       close: { [weak self] in self?.escape() },
                                       dropped: { [weak self] in guard let self else { return }; self.run(self.engine.queueDropped(pid)) })
    if o == .showNow { DispatchQueue.main.async { [weak self] in self?.turn(pid) } }
  }

  /** The card's size from its measured words at the card's width. */
  private func cardSize(_ c: IntelCore.Card) -> CGSize {
    let w = IntelCore.cardWidth - IntelCore.cardPad * 2
    func h(_ s: String, _ f: NSFont) -> CGFloat {
      ceil((s as NSString).boundingRect(with: NSSize(width: w, height: 2000), options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: [.font: f]).height)
    }
    return IntelCore.cardSize(title: h(c.title, IntelCardView.titleFont), line: h(c.line, IntelCardView.lineFont), note: c.note.map { h($0, IntelCardView.noteFont) })
  }

  private func openCard(_ c: IntelCore.Card, calm: Bool) {
    let pid = c.pid, size = cardSize(c)
    let view = IntelCardView(c: c, press: { [weak self] b in self?.press(b, pid) })
    // standIn false: with no visible island it does not open at all (dropped), never a pill somewhere else.
    let ok = !Protected.front && IslandCheckIn.islandNow() != nil
      && IslandCheckIn.shared.open(kind: .intel, card: size, calm: calm, standIn: false, content: AnyView(view),
                                                           place: { island, screen in IntelCore.cardRect(island: island, screen: screen, size: size) },
                                                           esc: { [weak self] in self?.escape() }, double: {})
    run(engine.opened(pid, ok: ok))
  }

  private func openEvidence(_ c: IntelCore.Card, calm: Bool) {
    let pid = c.pid
    // The island's own screen only: with no visible island it does not open (dropped), never on another display.
    guard !Protected.front, let island = IslandCheckIn.islandNow() else { run(engine.opened(pid, ok: false)); return }
    let screen = island.screen
    let view = IntelEvidenceView(c: c, close: { [weak self] in self?.press(.close, pid) })
    let ok = IslandCheckIn.shared.open(kind: .intelEvidence, card: IntelCore.evidenceSize(screen: screen), calm: calm, standIn: false,
                                                           content: AnyView(view),
                                                           place: { _, s in IntelCore.evidenceRect(screen: s) },
                                                           esc: { [weak self] in self?.escape() }, double: { [weak self] in self?.doubleClick() })
    run(engine.opened(pid, ok: ok))
  }

  /** The card's (or the evidence view's) own time: it waits while the mouse rests on it. */
  private func arm(_ s: Double) {
    timer?.cancel()
    guard let pid = engine.pid else { return }
    let w = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.timer = nil
      if let r = IslandCheckIn.shared.cardOnScreen, r.contains(NSEvent.mouseLocation) { self.arm(1); return }
      self.run(self.engine.timedOut(pid, env: self.env()))
    }
    timer = w
    DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w)
  }

  /** While a card waits or is up: a light look twice a second (the island going away, a lock with no notice, an urgent card
   *  joining the queue, the stage taken away by another part). Off as soon as nothing is pending. */
  private func watching() {
    if engine.phase == .idle { watch?.invalidate(); watch = nil; return }
    guard watch == nil else { return }
    let t = Timer(timeInterval: 0.5, repeats: true) { [weak self] _ in
      guard let self else { return }
      if self.engine.phase == .idle { self.watch?.invalidate(); self.watch = nil; return }
      self.gateChanged()
      if let pid = self.engine.pid, [.card, .evidence, .toEvidence, .closing].contains(self.engine.phase), !self.ours(IslandCheckIn.shared) {
        self.run(self.engine.stageGone(pid))
      }
    }
    t.tolerance = 0.1
    RunLoop.main.add(t, forMode: .common)
    watch = t
  }
}
