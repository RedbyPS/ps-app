import AppKit
import SwiftUI

// Master 1.87 bedtime check-in on the Mac (the developer, 9 Dec 2026). The page decides when (web src/core/bedcheck.ts: the third
// snooze of "End day now?" in one evening, and 3 or more late evenings in a row) and sends {type:"bedCheck", card}. This shows it
// out of the island on the same stage as the progress check-in (IslandCheckIn.swift): "You've been going to bed late", by how much
// on average, and two buttons:
//  - "I know what I'm doing": a box asks to type yes; only yes closes the card (any case, spaces around). Escape there goes back
//    to the two buttons. The box is the one moment the card takes the keyboard, after that click, and never over 1Password or
//    Signal.
//  - "I will go to bed right now": closes the card.
// Both bounce back into the island with the soft sound. Neither ends the day or changes anything: the page only hears which one
// (islandAction "bedCheck"), and marks the card shown for tonight when it appears, so no other Mac shows it again.
// Escape (outside the box) and a double click do not close it: the two buttons are the only ways out. With the island not on
// screen it grows from a small stand-in pill at the top centre. 1Password or Signal in front: it goes at once and comes back when
// they leave. It waits while the End day card is still going back into the island, Sentry mode or the Sleep mode screen is up,
// the Mac is locked, or another check-in is out.

final class BedModel: ObservableObject {
  @Published var typing = false
  @Published var text = ""
  /// Counts wrong answers: the box gives a small shake for each.
  @Published var wrong = 0
}

struct BedShake: GeometryEffect {
  var n: CGFloat
  var animatableData: CGFloat { get { n } set { n = newValue } }
  func effectValue(size: CGSize) -> ProjectionTransform {
    ProjectionTransform(CGAffineTransform(translationX: 6 * sin(n * .pi * 6), y: 0))
  }
}

struct BedCardView: View {
  var c: CheckInCore.BedCard
  @ObservedObject var m: BedModel
  var accent: Color
  var know: () -> Void
  var bed: () -> Void
  var submit: () -> Void
  @FocusState private var focused: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 10) {
        Image(systemName: "moon.stars.fill").font(.system(size: 16, weight: .semibold)).foregroundColor(accent)
        Text(c.title).font(.system(size: 17, weight: .semibold)).foregroundColor(.white).lineLimit(1)
      }
      Text(c.line).font(.system(size: 13.5, weight: .regular)).foregroundColor(Color(white: 0.72)).lineLimit(2)
        .fixedSize(horizontal: false, vertical: true).padding(.top, 8)
      Spacer(minLength: 10)
      ZStack(alignment: .bottomLeading) {
        if m.typing {
          VStack(alignment: .leading, spacing: 7) {
            Text(c.type).font(.system(size: 12.5, weight: .semibold)).foregroundColor(Color(white: 0.85))
            TextField(c.hint, text: $m.text)
              .textFieldStyle(.plain).font(.system(size: 14, weight: .medium)).foregroundColor(.white)
              .padding(.horizontal, 12).padding(.vertical, 7)
              .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(Color.white.opacity(0.08)))
              .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).stroke(accent.opacity(0.65), lineWidth: 1))
              .focused($focused)
              .onSubmit(submit)
              .modifier(BedShake(n: CGFloat(m.wrong)))
              .frame(width: 220)
          }
          .transition(.opacity)
          .onAppear { DispatchQueue.main.async { focused = true } }
        } else {
          HStack(spacing: 10) {
            Button(action: know) {
              Text(c.know).font(.system(size: 12.5, weight: .bold)).foregroundColor(.white).lineLimit(1)
                .padding(.horizontal, 14).padding(.vertical, 8)
                .background(Capsule().stroke(Color.white.opacity(0.35), lineWidth: 1))
                .contentShape(Capsule())
            }.buttonStyle(.plain)
            Button(action: bed) {
              Text(c.bed).font(.system(size: 12.5, weight: .bold)).foregroundColor(.black).lineLimit(1)
                .padding(.horizontal, 14).padding(.vertical, 8)
                .background(Capsule().fill(Color.white))
                .contentShape(Capsule())
            }.buttonStyle(.plain)
          }
          .transition(.opacity)
        }
      }
      .frame(height: 56, alignment: .bottomLeading)
    }
    .padding(.horizontal, 22).padding(.vertical, 20)
  }
}

final class BedCheck {
  static let shared = BedCheck()
  let m = BedModel()
  /// The card the page wants up (nil: none waiting).
  private var want: CheckInCore.BedCard?
  /// The card on screen now.
  private(set) var open: CheckInCore.BedCard?
  /// Closed by a button in this run: the page's resend never brings these back.
  private var answered = Set<String>()
  private var waiting: DispatchWorkItem?
  private var queueId: String?
  /// A card that was on screen and went away for 1Password or Signal, not answered: it comes back once they leave, whatever
  /// the page sends meanwhile (its null "already shown" resend each minute must not cancel it). Cleared when it is shown
  /// again or answered, and by a card for another evening.
  private var resume: CheckInCore.BedCard?
  /// Master 1.88: the page session (one unlock of one owner) the cards above came from (BedSessionCore.swift). Nil: none, or a page
  /// from before 1.88.
  private(set) var session: String?
  /// Self test only: the test copy's own page does not speak while the test plays the page's part.
  var testHold = false
  /// A calm night lilac for the moon and the box's edge.
  static let accent = Color(red: 0.66, green: 0.62, blue: 1.0)

  /** From the page ({type:"bedCheck", card}). It sends again each minute; a card already up or answered changes nothing, and
   *  none (null) never closes an open card: only its two buttons do. None does cancel a card still waiting (Gate 2, 9 Dec
   *  2026): it is no longer due, the countdown went off, or the vault locked, so it never opens later with stale figures. */
  func fromPage(_ v: Any?, sid: String? = nil, drop: Bool = false) {
    guard Features.on(DayCore.feature) else { return }
    // Master 1.88 (review finding 3): the vault locked, or another owner or another unlock: every card from before goes at once.
    let st = BedSession.step(current: session, sid: sid, drop: drop)
    if st.drop { dropAll() }
    session = st.next
    if drop { return }
    guard let c = CheckInCore.bed(v) else { withdraw(); return }
    if answered.contains(c.key) || open?.key == c.key { return }
    if resume?.key != c.key { resume = nil }
    want = c
    tryShow()
  }

  /** The page no longer wants a card: one that is waiting (for its moment or in the island queue) is cancelled. A card
   *  that was already shown and only stepped aside for 1Password or Signal is not: it was never answered (Gate 2 round 2). */
  private func withdraw() {
    want = resume
    guard open == nil, resume == nil else { return }
    waiting?.cancel(); waiting = nil
    finishQueue()
  }

  /** The vault locked or its owner changed: the card on screen goes at once (no sound, no bounce), and none waiting or held
   *  for 1Password or Signal ever comes back. */
  private func dropAll() {
    waiting?.cancel(); waiting = nil
    want = nil; resume = nil
    if open != nil {
      IslandCheckIn.shared.hideNow()
      open = nil
      masterLog("Master bedtime check-in: taken away (vault locked or owner changed)")
    }
    m.typing = false; m.text = ""
    finishQueue()
  }

  private func later(_ s: Double) {
    let w = DispatchWorkItem { [weak self] in self?.tryShow() }
    waiting = w
    DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w)
  }

  private func tryShow() {
    waiting?.cancel(); waiting = nil
    guard let c = want, open == nil, queueId == nil else { return }
    if DayCardWindow.shared.isOpen || Protected.front || MacState.locked() || IslandCheckIn.shared.isOpen
        || DayCore.held(sentry: Sentry.shared.engaged, sleepScreen: SleepScreen.shared.isUp) { later(1); return }
    let id = "bed:\(c.key)"
    // A queue entry that expires or is refused (queue full) must not leave its id behind, or no later evening could ask
    // again until Master restarts (Gate 2, 9 Dec 2026). The card still wanted then asks again a little later.
    queueId = id
    let o = IslandQueue.shared.enqueue(id: id, kind: "bed", priority: .normal, ttl: 3600,
                                       show: { [weak self] in self?.show(c, queue: id) },
                                       visible: { [weak self] in self?.open != nil }, close: nil,
                                       dropped: { [weak self] in self?.queueDropped(id) })
    if o == .showNow { show(c, queue: id) }
  }

  private func show(_ c: CheckInCore.BedCard, queue: String) {
    // Master 1.88: every gate again at the moment it would show (the queue may call this much later).
    guard want == c, open == nil, !Protected.front, !MacState.locked(), !DayCardWindow.shared.isOpen,
          !DayCore.held(sentry: Sentry.shared.engaged, sleepScreen: SleepScreen.shared.isUp) else { finishQueue(); if want != nil { later(2) }; return }
    m.typing = false; m.text = ""; m.wrong = 0
    let view = BedCardView(c: c, m: m, accent: Self.accent,
                           know: { [weak self] in self?.know() },
                           bed: { [weak self] in self?.close("bed") },
                           submit: { [weak self] in self?.submit() })
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    let ok = IslandCheckIn.shared.open(kind: .bed, card: CheckInCore.bedSize, calm: calm, standIn: true, content: AnyView(view),
                                       esc: { [weak self] in self?.escape() }, double: {})
    guard ok else { finishQueue(); later(2); return }
    open = c; resume = nil
    Island.shared.onAction?("bedCheck", BedSession.shown(c.key, session: session))
    masterLog("Master bedtime check-in: shown")
  }

  // know, submit, escape and close are internal for the self test (IslandCheckInSelfTest.swift), which presses them as a person would.
  func know() {
    withAnimation(.easeOut(duration: 0.18)) { m.typing = true }
    IslandCheckIn.shared.takeKeys()
  }
  func submit() {
    if CheckInCore.isYes(m.text) { close("know"); return }
    m.text = ""
    withAnimation(.linear(duration: 0.36)) { m.wrong += 1 }
  }
  /** Escape: back from the box to the two buttons. The card stays. */
  func escape() {
    guard m.typing else { return }
    withAnimation(.easeOut(duration: 0.18)) { m.typing = false }
    m.text = ""
    IslandCheckIn.shared.releaseKeys()
  }
  func close(_ how: String) {
    guard let c = open else { return }
    answered.insert(c.key)
    if want?.key == c.key { want = nil }
    resume = nil
    Island.shared.onAction?("bedCheck", "\(how)|\(c.key)")
    masterLog("Master bedtime check-in: closed (\(how == "know" ? "typed yes" : "going to bed"))")
    IslandCheckIn.shared.close(sound: true) { [weak self] in self?.open = nil; self?.finishQueue() }
  }
  private func finishQueue() { if let q = queueId { queueId = nil; IslandQueue.shared.finish(q) } }
  /** The queue dropped this card's entry (it waited an hour, or the queue was full): forget it and, if a card is still
   *  wanted, ask again in a minute (tryShow checks the moment again). */
  private func queueDropped(_ id: String) {
    guard queueId == id, open == nil else { return }
    queueId = nil
    if want != nil { later(60) }
  }

  /** 1Password or Signal came to the front: the card goes at once and comes back once they leave (it was not answered). */
  func protectedChanged() {
    if Protected.front {
      guard let c = open else { return }
      IslandCheckIn.shared.hideNow()
      open = nil; m.typing = false; m.text = ""
      // Master 1.88: a card answered and already going back into the island never comes back.
      if !answered.contains(c.key) { want = c; resume = c }
      finishQueue()
    } else if want != nil, open == nil {
      later(0.6)
    }
  }
}
