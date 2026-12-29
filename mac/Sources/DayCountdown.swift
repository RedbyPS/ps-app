import AppKit
import SwiftUI

// The day countdown on the Mac (Master 1.70; the rules are DayCountdownCore.swift and web src/core/daycount.ts):
//  - DayClocks: inside the island's task area, right of the task name: the task's own Priority 1 timer on the left, the day countdown on
//    the right. Each ticks by itself once a second (no loop of ours). Lively near zero: a glow, then warmer, then a small rumble in the
//    last 3 minutes, a slow heartbeat at zero. Reduce Motion: colours only.
//  - DayCardWindow: "End day now?" (Yes, Give me 15 more mins) and "You have 4h 12m left" (Acknowledged) come out of the island. With
//    the island off or not on screen, a stand-in island grows at the top, the card drops out of it, and the stand-in goes straight
//    after. Esc is 15 more mins on the first and Acknowledged on the second. Held while Sentry mode or the Sleep mode screen is up.
//    The answer goes to the page, which saves it in the vault, so the card goes on every device (and a card answered on the phone or
//    the website closes here when the page sends no card).
//    Master 1.91 (the developer, 17 Dec 2026): with a 1.91 page, the pointer on "Give me 15 more mins" lets the wheel and two fingers on a
//    trackpad change it in 5 minute steps (5 minutes to 4 hours, DaySnoozeCore); a click snoozes for the length shown,
//    scrolling never does, and Esc stays 15. VoiceOver adjusts it (increment and decrement). No key is ever read for it: the
//    Esc watch is exactly as before, and the arrow keys go to the app in front untouched (the card never takes focus, so it
//    never has the keyboard). The length stays while the same card is up (the page's minute re-send) and starts at 15 on
//    every new card. An older page's card keeps its fixed 15.
// Master never looks at 1Password or Signal: the Esc watch drops every key at once while either is in front (Protected.front), and no
// window here ever takes focus.

// ---------- in the island ----------
struct DayClocks: View {
  @ObservedObject var m: IslandModel
  var color: Color
  var size: CGFloat = 11
  var body: some View {
    if Features.on(DayCore.feature), let d = m.st.day, m.ticked == nil, !m.privateShown {
      HStack(spacing: 6) {
        if let p = d.p1 { DayP1Tick(deadline: p, size: size, color: color) }
        if let e = d.end { DayTick(d: d, end: e, size: size, base: islandHex(d.color) ?? color) }
      }
      .fixedSize()
      .transition(.opacity)
    }
  }
}

private let dayWarm = Color(red: 1.0, green: 0.66, blue: 0.32), dayHot = Color(red: 1.0, green: 0.42, blue: 0.38)
private func dayRoll(_ t: Text) -> some View {
  Group { if #available(macOS 14.0, *) { t.contentTransition(.numericText(countsDown: true)) } else { t } }
}

/// The shown task's own Priority 1 timer: 24 hours from when it became Priority 1, then Missed (nothing else changes on the task).
struct DayP1Tick: View {
  var deadline: Double
  var size: CGFloat
  var color: Color
  var body: some View {
    TimelineView(.periodic(from: .now, by: 1)) { ctx in
      let left = deadline - ctx.date.timeIntervalSince1970 * 1000
      dayRoll(Text(left > 0 ? TimersCore.clock(left) : DayCore.wMissed))
        .font(.system(size: size, weight: .bold)).monospacedDigit()
        .foregroundColor(left > 0 ? (left < 2 * 3_600_000 ? dayWarm : color) : dayHot)
        .padding(.horizontal, 5).padding(.vertical, 1)
        .background(Capsule().fill(color.opacity(0.13)))
        .lineLimit(1).fixedSize()
    }
    .accessibilityLabel("Priority 1 time left")
  }
}

/// The day countdown.
struct DayTick: View {
  var d: DayIn
  var end: Double
  var size: CGFloat
  var base: Color
  var body: some View {
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    TimelineView(.periodic(from: .now, by: 1)) { ctx in
      let left = d.zero ? 0 : max(0, end - ctx.date.timeIntervalSince1970 * 1000)
      let st = d.lively ? DayCore.stage(left, zero: d.zero) : 0
      let c = st >= 3 ? dayHot : st == 2 ? dayWarm : base
      dayRoll(Text(TimersCore.clock(left)))
        .font(.system(size: size, weight: .bold, design: .rounded)).monospacedDigit()
        .foregroundColor(c)
        .shadow(color: st >= 1 ? c.opacity(st >= 2 ? 0.85 : 0.55) : .clear, radius: st >= 1 ? 4 : 0)
        .modifier(DayMotion(rumble: st == 3 && !d.zero && !calm, beat: d.zero && !calm))
        .lineLimit(1).fixedSize()
        .animation(.easeInOut(duration: 0.8), value: st)
    }
    .modifier(DaySpot())
    .accessibilityLabel("Time left today")
  }
}
/// Where the day countdown is on the island, so a right click on it opens the island's menu (Island.dragEvent). Gone with it.
struct DaySpot: ViewModifier {
  final class Tag: ObservableObject { let id = UUID() }
  @StateObject private var tag = Tag()
  func body(content: Content) -> some View {
    let id = tag.id
    return content.background(GeometryReader { g in
      let r = g.frame(in: .global)
      Color.clear
        .onAppear { Island.shared.daySpots[id] = r }
        .onChange(of: r) { Island.shared.daySpots[id] = $0 }
        .onDisappear { Island.shared.daySpots[id] = nil }
    })
  }
}
/// The rumble (a small shake, transform only) and the heartbeat at zero. Paused (no frames at all) while neither is on.
struct DayMotion: ViewModifier {
  var rumble: Bool
  var beat: Bool
  func body(content: Content) -> some View {
    TimelineView(.animation(minimumInterval: 1 / 30, paused: !rumble && !beat)) { ctx in
      let t = ctx.date.timeIntervalSinceReferenceDate
      let x = rumble ? sin(t * 53) * 0.9 + sin(t * 31) * 0.4 : 0, y = rumble ? cos(t * 47) * 0.6 : 0
      let k = beat ? DayMotion.beat(t) : 1
      content.offset(x: x, y: y).scaleEffect(k)
    }
  }
  /// Two quick beats every 1.4 s.
  static func beat(_ t: Double) -> CGFloat {
    let p = t.truncatingRemainder(dividingBy: 1.4) / 1.4
    if p < 0.12 { return 1 + 0.07 * sin(p / 0.12 * .pi) }
    if p > 0.24 && p < 0.36 { return 1 + 0.04 * sin((p - 0.24) / 0.12 * .pi) }
    return 1
  }
}

// ---------- the card out of the island ----------
final class DayCardModel: ObservableObject {
  @Published var card: DayCard?
  @Published var open = false
  /// The stand-in island (the real one is not on screen) and whether it shows.
  @Published var standIn = false
  @Published var standInShown = false
  /// Master 1.91: the snooze length on the card that is up, and whether the pointer is on the snooze button.
  @Published var snooze = DaySnoozeState()
  @Published var snoozeOver = false
}

struct DayCardView: View {
  @ObservedObject var m: DayCardModel
  var answer: (String) -> Void
  /// Master 1.91: the snooze button's wheel, arrows (VoiceOver's adjust) and click.
  var snooze: (DaySnoozeInput) -> Void = { _ in }
  static let w: CGFloat = 300, h: CGFloat = 108, pad: CGFloat = 24, gap: CGFloat = 8
  private let accent = Color(red: 0.93, green: 0.31, blue: 0.53)
  var body: some View {
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    VStack(spacing: DayCardView.gap) {
      if m.standIn {
        Capsule().fill(Color.black)
          .overlay(Circle().fill(accent).frame(width: 7, height: 7).shadow(color: accent, radius: 5))
          .frame(width: CGFloat(DayCore.standInW), height: CGFloat(DayCore.standInH))
          .scaleEffect(x: m.standInShown ? 1 : 0.3, y: m.standInShown ? 1 : 0.5, anchor: .top)
          .opacity(m.standInShown ? 1 : 0)
          .shadow(color: .black.opacity(0.5), radius: 10, y: 4)
      }
      if let c = m.card {
        card(c)
          .scaleEffect(x: m.open ? 1 : (calm ? 1 : 0.55), y: m.open ? 1 : (calm ? 1 : 0.2), anchor: .top)
          .offset(y: m.open || calm ? 0 : -30)
          .opacity(m.open ? 1 : 0)
          .blur(radius: m.open || calm ? 0 : 5)
      }
      Spacer(minLength: 0)
    }
    .padding(DayCardView.pad)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
  }
  private func card(_ c: DayCard) -> some View {
    VStack(spacing: 12) {
      Group {
        if c.kind == .rem, let end = c.end {
          TimelineView(.periodic(from: .now, by: 15)) { ctx in
            Text(DayCore.remindTitle(end - ctx.date.timeIntervalSince1970 * 1000))
          }
        } else { Text(c.title) }
      }
      .font(.system(size: 16, weight: .bold)).monospacedDigit().foregroundColor(.white).lineLimit(1).minimumScaleFactor(0.8)
      if let note = c.note {
        Text(note).font(.system(size: 12)).foregroundColor(.white.opacity(0.8))
          .multilineTextAlignment(.center).lineLimit(2)
      }
      HStack(spacing: 8) {
        if c.kind == .end {
          button(c.yes, main: true) { answer("yes") }
          if c.pick != nil { snoozePicker() } else { button(c.snooze, main: false) { answer("snooze") } }
        } else {
          button(c.ack, main: true) { answer("ack") }
        }
      }
      .disabled(c.closing)
    }
    .padding(.horizontal, 16).padding(.vertical, 15)
    .frame(width: DayCardView.w)
    .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Color(white: 0.055)))
    .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(Color.white.opacity(0.1), lineWidth: 1))
    .shadow(color: .black.opacity(0.55), radius: 18, y: 8)
  }
  private func button(_ t: String, main: Bool, _ f: @escaping () -> Void) -> some View {
    Button(action: f) {
      Text(t).font(.system(size: 13, weight: .bold)).lineLimit(1).fixedSize()
        .padding(.horizontal, 15).padding(.vertical, 8)
        .background(Capsule().fill(main ? accent : Color.white.opacity(0.12)))
        .foregroundColor(.white)
    }
    .buttonStyle(.plain)
  }
  // Master 1.91: the snooze button that changes its length. The transparent ClockMouse on top hears the pointer, the wheel and
  // the click with no focus needed (this card never takes focus); the button under it is what VoiceOver reads and adjusts.
  private func snoozePicker() -> some View {   // Master 1.91
    let mins = m.snooze.mins
    return Button(action: { snooze(.click) }) {
      HStack(spacing: 5) {
        Text(DaySnoozeCore.words(mins)).monospacedDigit()
        Image(systemName: "chevron.up.chevron.down").font(.system(size: 9, weight: .bold)).opacity(m.snoozeOver ? 0.95 : 0.5)
      }
      .font(.system(size: 13, weight: .bold)).lineLimit(1).fixedSize()
      .padding(.horizontal, 13).padding(.vertical, 8)
      .background(Capsule().fill(Color.white.opacity(m.snoozeOver ? 0.2 : 0.12)))
      .foregroundColor(.white)
    }
    .buttonStyle(.plain)
    .overlay(ClockMouse(onLeft: { snooze(.click) }, onHover: { h in withAnimation(.easeOut(duration: 0.12)) { m.snoozeOver = h } },
                        onScroll: { e in
                          let dy = e.isDirectionInvertedFromDevice ? -e.scrollingDeltaY : e.scrollingDeltaY
                          snooze(.scroll(dy: Double(dy), precise: e.hasPreciseScrollingDeltas, momentum: e.momentumPhase != []))
                        })
      .accessibilityHidden(true))
    .accessibilityLabel(DaySnoozeCore.label)
    .accessibilityValue(DaySnoozeCore.spoken(mins))
    .accessibilityAdjustableAction { d in snooze(.arrow(up: d == .increment)) }
  }
}

final class DayCardWindow {
  static let shared = DayCardWindow()
  let m = DayCardModel()
  private var win: IslandPanel?
  private var monitors: [Any] = []
  private var closing: DispatchWorkItem?
  private var standInAway: DispatchWorkItem?
  private var waiting: DispatchWorkItem?
  private var closeResponse: DispatchWorkItem?
  /// The card the page wants up now (nil: none). Shown at once, or as soon as Sentry mode or the Sleep mode screen ends.
  private var want: DayCard?
  /// Legacy optimistic answers, snoozes and reminder acknowledgements are held across a stale resend.
  private var answered: [String: Date] = [:]
  private let test = ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil
  var isOpen: Bool { m.open }
  /// Yes with rules to check: the Tab list on the rule page, for that end of day. False: it may not open now.
  var onRules: ((String) -> Bool)?
  private var rulesUp = false
  /// The list has gone. With 1Password or Signal in front the card keeps waiting: protectedChanged() asks again once they have gone.
  func listHidden() { if rulesUp, !Protected.front { rulesUp = false; tryShow() } }
  /// 1Password or Signal came to the front (main.swift, Protected.onChange): off the screen in this very moment, without the way back into
  /// the island. Nothing is answered. It comes back when they have gone. listUp: the Tab list is showing now.
  func protectedChanged(listUp: Bool) {
    if Protected.front { waiting?.cancel(); waiting = nil; win?.orderOut(nil); return }
    if rulesUp, !listUp { rulesUp = false }
    guard let c = want, !rulesUp, closing == nil else { return }
    if m.open, c.same(m.card), let w = win { if !w.isVisible { w.orderFrontRegardless(); followSpaceSoon("1Password or Signal has gone") } } else { tryShow() }
  }
  /// Master 1.90 (DayCardSpaceCore.swift): the island's every desktop watchdog for the card's window, the screen it was placed
  /// on, and the island's Dock state last seen.
  private var rejoin = IslandRejoinCore()
  private var rejoinCheck: DispatchWorkItem?
  private var placedOn: CGRect?
  private var seenPresence: IslandPlace.Presence?
  private var watching = false

  /// From the page ({type:"dayCard", card}). The page sends it again each minute; the same card changes nothing.
  func fromPage(_ v: Any?) {
    guard Features.on(DayCore.feature) else { want = nil; close(); return }
    let c = DayCard.from(v)
    answered = answered.filter { Date().timeIntervalSince($0.value) < 120 }
    if let c, answered[c.key] != nil { return }
    want = c
    guard let c else { close(); return }
    if !c.same(m.card) || (!c.closing && c.note != nil) { clearCloseResponse() }
    if m.open, c.same(m.card) {
      // A refresh can resend the question before the web view has received the click.
      if closeResponse != nil, !c.closing, c.note == nil { return }
      let keep = DaySnoozeCore.forCard(m.snooze, card: c, refresh: true)   // Master 1.91: the same card keeps its length
      if keep != m.snooze { m.snooze = keep }   // Master 1.91
      if m.card != c {
        m.card = c
        win?.setFrame(frame(standIn: m.standIn), display: true)
      }
      return
    }
    tryShow()
  }

  private func tryShow() {
    waiting?.cancel(); waiting = nil
    guard let c = want, !rulesUp, !Protected.front else { return }   // never over 1Password or Signal: protectedChanged() asks again
    if DayCore.held(sentry: Sentry.shared.engaged, sleepScreen: SleepScreen.shared.isUp) {
      let w = DispatchWorkItem { [weak self] in self?.tryShow() }
      waiting = w
      DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: w)
      return
    }
    show(c)
  }

  private func screenFrame() -> CGRect { (NSScreen.main ?? NSScreen.screens.first)?.frame ?? CGRect(x: 0, y: 0, width: 1440, height: 900) }

  /// Where the window goes: hanging below the island (or above it when it sits low), or from the stand-in at the top of the screen.
  private func frame(standIn: Bool) -> NSRect { placement(standIn: standIn).frame }
  /// The frame and the screen it is worked out on (kept as placedOn, so a screen change can tell that screen went or moved).
  private func placement(standIn: Bool) -> (frame: NSRect, screen: CGRect) {
    let extra = standIn ? CGFloat(DayCore.standInH) + DayCardView.gap : 0
    let noteHeight: CGFloat = m.card?.note == nil ? 0 : 46
    let W = DayCardView.w + 2 * DayCardView.pad, H = DayCardView.h + noteHeight + extra + 2 * DayCardView.pad
    if !standIn, let a = Island.shared.timerAnchor() {
      var x = a.shape.midX - W / 2
      x = max(a.screen.minX, min(x, a.screen.maxX - W))
      var y = a.shape.minY - 8 + DayCardView.pad - H
      if y < a.screen.minY { y = a.shape.maxY + 8 - DayCardView.pad }
      return (NSRect(x: x, y: y, width: W, height: H).integral, a.screen)
    }
    let s = screenFrame()
    return (NSRect(x: s.midX - W / 2, y: s.maxY - 3 + DayCardView.pad - H, width: W, height: H).integral, s)   // the stand-in's top 3 pt below the top of the screen
  }

  /// The card's window: also made again when macOS no longer keeps the old one on every desktop (rebuildPanel).
  private func makePanel() -> IslandPanel {
    let p = IslandPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isOpaque = false
    p.backgroundColor = .clear
    p.hasShadow = false
    p.hidesOnDeactivate = false
    p.isReleasedWhenClosed = false
    p.collectionBehavior = IslandPlace.spaces
    p.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 2)
    p.contentView = IslandHost(rootView: DayCardView(m: m, answer: { [weak self] in self?.answer($0) }, snooze: { [weak self] in self?.snoozeInput($0) }))
    if test { p.alphaValue = 0 }
    return p
  }

  private func show(_ c: DayCard) {
    closing?.cancel(); closing = nil
    standInAway?.cancel(); standInAway = nil
    Island.shared.settle()   // 2.00: it hangs from the island at rest
    let real = Island.shared.timerAnchor() != nil
    let standIn = DayCore.needsStandIn(islandOnScreen: real)
    if win == nil { win = makePanel() }
    watch()
    guard let w = win else { return }
    if let a = Island.shared.timerAnchor() { w.level = a.panel.level }
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    let wasOpen = m.open
    m.snooze = DaySnoozeCore.forCard(m.snooze, card: c, refresh: wasOpen && c.same(m.card))   // Master 1.91: a new card starts at 15
    m.snoozeOver = false
    m.card = c
    m.standIn = standIn
    if !wasOpen { m.open = false; m.standInShown = false }
    let place = placement(standIn: standIn)
    w.setFrame(place.frame, display: true)
    placedOn = place.screen
    // Master 1.90: ordered in fresh, it joins every desktop again first (the same window is kept for the life of Master).
    if !w.isVisible { w.collectionBehavior = []; w.collectionBehavior = IslandPlace.spaces }
    w.orderFrontRegardless()
    rejoin.shown(now: Date().timeIntervalSince1970)   // macOS gets its moment before the every desktop check judges it
    seenPresence = Island.shared.presence
    masterLog("Master day countdown: card \(c.kind.rawValue)\(standIn ? " (stand-in island)" : "")")
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      if standIn {
        withAnimation(calm ? .easeOut(duration: 0.2) : .spring(response: 0.45, dampingFraction: 0.62)) { self.m.standInShown = true }
      } else {
        Island.shared.swell(true)   // the island lets the card drop out of it
      }
      withAnimation(calm ? .easeOut(duration: 0.25) : .spring(response: 0.55, dampingFraction: 0.66).delay(standIn ? 0.22 : 0.08)) { self.m.open = true }
      // Island switched off (or not on screen): the stand-in goes straight after the card is out.
      if standIn {
        let away = DispatchWorkItem { [weak self] in
          withAnimation(calm ? .easeOut(duration: 0.2) : .spring(response: 0.38, dampingFraction: 0.85)) { self?.m.standInShown = false }
        }
        self.standInAway = away
        DispatchQueue.main.asyncAfter(deadline: .now() + DayCore.standInStays + (calm ? 0 : 0.22), execute: away)
      }
      self.followSpace("shown")   // Master 1.90: open now; looked at again once macOS has had its moment
    }
    startEsc()
  }

  /// The island moved or changed size: the card stays just below it.
  func follow() {
    // Master 1.90: the island stepped out of the Dock for a full screen app, or back in (it put its own window back then).
    if m.open, seenPresence != nil, seenPresence != Island.shared.presence { followSpace("island moved over or off a full screen app") }
    guard m.open, !m.standIn, let w = win, Island.shared.timerAnchor() != nil else { return }
    let p = placement(standIn: false)
    if w.frame != p.frame {
      guard Island.shared.mayMove(w, inset: DayCardView.pad, shown: m.open, again: { [weak self] in self?.follow() }) else { return }   // 2.00: not from under the pointer
      w.setFrame(p.frame, display: true)
    }
    placedOn = p.screen
  }

  // ---------- every desktop and every screen (Master 1.90, DayCardSpaceCore.swift) ----------
  /// Desktop, screen, wake and unlock notices. Only looked at while a card is open; registered once, with the first card.
  private func watch() {
    guard !watching else { return }
    watching = true
    let ws = NSWorkspace.shared.notificationCenter
    ws.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
      self?.placeAgain(); self?.followSpace("desktop change")
    }
    NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
      self?.placeAgain(); self?.followSpace("screens changed")
    }
    ws.addObserver(forName: NSWorkspace.screensDidWakeNotification, object: nil, queue: .main) { [weak self] _ in self?.followSpaceSoon("screens woke") }
    DistributedNotificationCenter.default().addObserver(forName: .init("com.apple.screenIsUnlocked"), object: nil, queue: .main) { [weak self] _ in
      self?.followSpaceSoon("unlock")
    }
  }
  /// The open card after a desktop or screen change: below the real island wherever it is now, or, when it hangs from the
  /// stand-in's place (or the island went), the same place on the screen in use when its own screen went or moved.
  private func placeAgain() {
    guard let w = win else { return }
    let p = placement(standIn: m.standIn)
    guard let f = DayCardSpaceCore.placeAgain(open: m.open, closing: closing != nil, standIn: m.standIn, anchored: Island.shared.timerAnchor() != nil,
                                              current: w.frame, target: p.frame, placedOn: placedOn, screens: NSScreen.screens.map(\.frame)) else { return }
    w.setFrame(f, display: true)
    placedOn = p.screen
  }
  /// Cheap check (IslandRejoinCore, the island's own): only when the open card shows but is missing from the desktop in
  /// front is it put back, once; still missing a moment later, it gets a new window, a few an hour at most. It looks again
  /// by itself until it is back. Nothing while the card is closed, held, closing, or under Sentry, Sleep mode or the lock
  /// screen. Never answers, snoozes, closes or reopens a card, and never changes what it says.
  private func followSpace(_ why: String) {
    guard let w = win, !Protected.front else { return }   // hidden on purpose, not lost
    let now = Date().timeIntervalSince1970
    let held = DayCore.held(sentry: Sentry.shared.engaged, sleepScreen: SleepScreen.shared.isUp), locked = MacState.locked()
    let presence = Island.shared.presence
    let shown = DayCardSpaceCore.watched(open: m.open, windowVisible: w.isVisible, closing: closing != nil)
    if DayCardSpaceCore.nudge(presenceChanged: seenPresence != nil && seenPresence != presence, watched: shown, onActiveSpace: w.isOnActiveSpace,
                              paused: DayCardSpaceCore.paused(held: held, locked: locked)) {
      joinAllSpaces(w)
      rejoin.shown(now: now)
    }
    if shown { seenPresence = presence }
    let d = rejoin.step(DayCardSpaceCore.input(open: m.open, windowVisible: w.isVisible, closing: closing != nil, onActiveSpace: w.isOnActiveSpace,
                                               held: held, locked: locked, now: now), why: why)
    DayCardSpaceCore.lines(d.logs).forEach { masterLog($0) }
    switch d.action {
    case .none, .wait: break
    case .rejoin: joinAllSpaces(w)
    case .rebuild: rebuildPanel()
    }
    rejoinCheck?.cancel(); rejoinCheck = nil
    guard let wait = d.recheckIn else { return }
    let work = DispatchWorkItem { [weak self] in self?.rejoinCheck = nil; self?.followSpace("check") }
    rejoinCheck = work
    DispatchQueue.main.asyncAfter(deadline: .now() + wait, execute: work)
  }
  /// A moment after an unlock or the screens waking: macOS puts its desktops back first.
  private func followSpaceSoon(_ why: String) {
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.followSpace(why) }
  }
  /// The island's put back (Island.joinAllSpaces): every desktop again (cleared and set, so AppKit really tells macOS),
  /// then, if the open card shows but is not on the desktop in front, ordered out and straight back in there. Same window,
  /// size, place and level; it never becomes key and Master never activates.
  private func joinAllSpaces(_ w: IslandPanel) {
    w.collectionBehavior = []
    w.collectionBehavior = IslandPlace.spaces
    guard m.open, closing == nil, IslandPlace.rejoin(visible: w.isVisible, onActiveSpace: w.isOnActiveSpace, dragging: false) else { return }
    w.orderOut(nil)
    w.orderFrontRegardless()
  }
  /// The island's new window (Island.rebuildPanel): macOS stopped keeping the old one on every desktop and putting it back
  /// did not mend that. Same card, model, place, size and level; the old one out and closed. Never in a test copy.
  private func rebuildPanel() {
    guard let old = win, !test, m.open, closing == nil else { return }
    let p = makePanel()
    p.level = old.level
    p.setFrame(old.frame, display: false)
    p.alphaValue = old.alphaValue
    old.orderOut(nil)
    old.contentView = nil
    old.close()
    win = p
    rejoin.shown(now: Date().timeIntervalSince1970)
    p.orderFrontRegardless()
  }

  /// Master 1.91: the snooze button's input (DaySnoozeCore): the wheel and arrows only change the length; a click snoozes for it.
  private func snoozeInput(_ i: DaySnoozeInput) {
    guard m.open, closing == nil, let c = m.card, !c.closing, let p = c.pick else { return }
    var s = m.snooze
    let commit = DaySnoozeCore.step(&s, i, pick: p)
    if s != m.snooze { m.snooze = s }
    if let mins = commit { answer(i == .esc ? "esc" : "snooze", mins: mins) }
  }

  private func answer(_ act: String, mins: Int? = nil) {
    guard m.open, let c = m.card, !c.closing, let a = DayCore.answer(c, act, mins: mins) else { return }
    if act == "yes", c.check {
      // The rules come first: the page notes which end of day waits, and the Tab list opens on them. Over 1Password or Signal
      // nothing opens and nothing takes the keyboard: the page's note on this card says to finish the check.
      Island.shared.onAction?(a.action, a.id)
      let up = onRules?(c.key) == true
      // The rules are up: this card steps back into the island, out of the way (and out of the way of Esc, which would snooze). It
      // comes back when the list goes, if the day still has not ended.
      if up { rulesUp = true; close() }
      masterLog("Master day countdown: \(a.action) \(act), rules first\(up ? "" : " (the list stays away)")")
      return
    }
    if act == "yes", c.confirmsClose {
      var busy = c
      busy.closing = true
      busy.note = "Ending your day…"
      m.card = busy
      win?.setFrame(frame(standIn: m.standIn), display: true)
      let timeout = DispatchWorkItem { [weak self] in
        guard let self, var current = self.m.card, current.same(c) else { return }
        self.closeResponse = nil
        current.closing = false
        current.note = "Master did not confirm the day ended. Try again."
        self.m.card = current
      }
      closeResponse = timeout
      DispatchQueue.main.asyncAfter(deadline: .now() + 40, execute: timeout)
      Island.shared.onAction?(a.action, a.id)
      masterLog("Master day countdown: \(a.action) \(act)")
      return
    }
    answered[c.key] = Date()
    Island.shared.onAction?(a.action, a.id)
    masterLog("Master day countdown: \(a.action) \(act)")
    want = nil
    close()
  }
  private func clearCloseResponse() { closeResponse?.cancel(); closeResponse = nil }

  /// Back up into the island and gone.
  func close() {
    waiting?.cancel(); waiting = nil
    clearCloseResponse()
    guard m.open || win?.isVisible == true, closing == nil else { return }
    stopEsc()
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    let real = !m.standIn
    withAnimation(calm ? .easeOut(duration: 0.18) : .spring(response: 0.36, dampingFraction: 0.86)) { m.open = false; m.standInShown = false }
    if real { DispatchQueue.main.asyncAfter(deadline: .now() + 0.18) { Island.shared.swell(false) } }
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.closing = nil
      if !self.m.open { self.win?.orderOut(nil); self.m.card = nil }
    }
    closing = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.45, execute: work)
  }

  private func startEsc() {
    guard monitors.isEmpty else { return }
    if let l = NSEvent.addLocalMonitorForEvents(matching: [.keyDown], handler: { [weak self] e in
      if !Protected.front, e.keyCode == 53, self?.m.open == true { self?.answer("esc") }
      return e   // never swallowed: the same Esc still backs out of the Tab list (EscAlways.swift)
    }) { monitors.append(l) }
    if let g = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown], handler: { [weak self] e in
      guard !Protected.front else { return }   // 1Password or Signal in front: dropped at once, never read
      if e.keyCode == 53 { DispatchQueue.main.async { self?.answer("esc") } }
    }) { monitors.append(g) }
  }
  private func stopEsc() { monitors.forEach { NSEvent.removeMonitor($0) }; monitors = [] }
}
