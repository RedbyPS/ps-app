import AppKit
import SwiftUI

// Master 1.77 progress check-ins and task timers on screen. The rules, numbers and words are IslandProgressCore.swift (tested);
// this draws them.
//
// Master 1.87 (the developer, 9 Dec 2026: "Today it is glitchy and a plain black box lands in the middle of the screen"): the check-in is the
// island itself morphing into a centred card on the shared stage (IslandCheckIn.swift): one still window, one shape growing from
// the island's own spot on one spring, so there is no separate black box, no window flying across the screen and no flicker.
// The card names the task ("You've been working on <task> for 30 minutes"), shows the time left or Time's up when the task has an
// expected time, and Last time, Quickest and Average when it has earlier times (each line only with data). Escape or a double click
// anywhere sends it back into the island with a bounce and a soft sound; after its time it goes back by itself, silently.
// Reduce motion (and a check-in let through Do Not Disturb): the card fades in and out in the middle, the island stays. It never
// takes the keyboard or the focus, never shows over 1Password or Signal, and asks the shared island queue (IslandQueue) first,
// so it is never on top of another card.
//
// The timer looks: ProgressMark beside the task's name (the ring, the sand timer, the time left) and ProgressLine under it (the
// line), on the closed island and the open one, only for the island's task while its expected time runs.

// MARK: - the timer looks beside the task

// Master 1.80: the timer and stopwatch beside the task are IslandTimerDock.swift (IslandClockSlot, on the island's far right, with
// 20 designs). Only the Line design stays here, under the task's name, because it belongs to the words.

/** The Line timer design: under the task's name, from full width to nothing (it shrinks to its left end). */
struct ProgressLine: View {
  @ObservedObject var m: IslandModel
  @ObservedObject var c = IslandTimerDock.shared
  var color: Color
  var body: some View {
    if let k = c.clock, c.showsHere(m), k.shows == .timer, k.timer == "line" {
      TimelineView(.periodic(from: .now, by: 1)) { ctx in
        let f = IslandClockCore.left(k, now: ctx.date.timeIntervalSince1970)
        GeometryReader { g in
          Capsule().fill(color).frame(width: max(0, g.size.width * CGFloat(f)), height: 2)
            .animation(.linear(duration: 1), value: f)
        }
        .frame(height: 2)
      }
      .allowsHitTesting(false)
    }
  }
}

/** A ring that empties anticlockwise: the arc runs clockwise from the top, so its end goes back towards the top as time passes. */
struct ProgressRing: View {
  var frac: Double
  var color: Color
  var line: CGFloat
  var body: some View {
    ZStack {
      Circle().stroke(color.opacity(0.22), lineWidth: line)
      Circle().trim(from: 0, to: CGFloat(frac)).stroke(color, style: StrokeStyle(lineWidth: line, lineCap: .round))
        .rotationEffect(.degrees(-90))
        .animation(.linear(duration: 1), value: frac)
    }
  }
}

/** An hourglass: upside down for its first moments (the page's start), then it turns over on a spring and the top runs into the
 *  bottom. Driven by the clock (IslandProgressCore.turnsOver), so a redraw never turns it again. */
struct SandTimer: View {
  var frac: Double
  var turn: Bool
  var color: Color
  var body: some View {
    ZStack {
      SandGlass().stroke(color, style: StrokeStyle(lineWidth: 1.2, lineCap: .round, lineJoin: .round))
      SandFill(top: true, amount: CGFloat(turn ? 1 - frac : frac)).fill(color)
      SandFill(top: false, amount: CGFloat(turn ? frac : 1 - frac)).fill(color)
    }
    .rotationEffect(.degrees(turn ? 180 : 0))
    .animation(NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? nil : .spring(response: 0.6, dampingFraction: 0.6), value: turn)
  }
}
struct SandGlass: Shape {
  func path(in r: CGRect) -> Path {
    var p = Path()
    let x0 = r.minX, x1 = r.maxX, y0 = r.minY, y1 = r.maxY, mx = r.midX, my = r.midY
    p.move(to: CGPoint(x: x0, y: y0)); p.addLine(to: CGPoint(x: x1, y: y0))
    p.move(to: CGPoint(x: x0, y: y1)); p.addLine(to: CGPoint(x: x1, y: y1))
    p.move(to: CGPoint(x: x0 + r.width * 0.12, y: y0))
    p.addQuadCurve(to: CGPoint(x: mx - r.width * 0.06, y: my), control: CGPoint(x: x0 + r.width * 0.12, y: my - r.height * 0.12))
    p.addQuadCurve(to: CGPoint(x: x0 + r.width * 0.12, y: y1), control: CGPoint(x: x0 + r.width * 0.12, y: my + r.height * 0.12))
    p.move(to: CGPoint(x: x1 - r.width * 0.12, y: y0))
    p.addQuadCurve(to: CGPoint(x: mx + r.width * 0.06, y: my), control: CGPoint(x: x1 - r.width * 0.12, y: my - r.height * 0.12))
    p.addQuadCurve(to: CGPoint(x: x1 - r.width * 0.12, y: y1), control: CGPoint(x: x1 - r.width * 0.12, y: my + r.height * 0.12))
    return p
  }
}
/** The sand in one bulb: a triangle to the neck, as deep as `amount` (0 to 1). The top drains from its surface, the bottom fills up. */
struct SandFill: Shape {
  var top: Bool
  var amount: CGFloat
  var animatableData: CGFloat { get { amount } set { amount = newValue } }
  func path(in r: CGRect) -> Path {
    let a = max(0, min(1, amount)), half = r.height / 2 - 1.5, w = r.width * 0.62
    var p = Path()
    guard a > 0.01 else { return p }
    if top {
      let neck = CGPoint(x: r.midX, y: r.midY - 0.5), h = half * a, y = neck.y - h, hw = w / 2 * a
      p.move(to: CGPoint(x: r.midX - hw, y: y)); p.addLine(to: CGPoint(x: r.midX + hw, y: y)); p.addLine(to: neck); p.closeSubpath()
    } else {
      let base = r.maxY - 1.5, h = half * a, hw = w / 2
      p.move(to: CGPoint(x: r.midX - hw, y: base)); p.addLine(to: CGPoint(x: r.midX + hw, y: base))
      p.addLine(to: CGPoint(x: r.midX + hw * (1 - a), y: base - h)); p.addLine(to: CGPoint(x: r.midX - hw * (1 - a), y: base - h)); p.closeSubpath()
    }
    return p
  }
}

// MARK: - the card (Master 1.87)

/** What the card says: the sentence with the task's name, the time left line, the history lines, and the one question. */
struct ProgressCardView: View {
  var lines: IslandProgressCore.Lines
  var title: String
  /** The length of time in the sentence ("30 minutes"), set in white. */
  var time: String
  var progress: ProgressIn?
  var words: ProgressWords
  var accent: Color
  var answer: (String) -> Void
  private let dim = Color(white: 0.7)

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .top, spacing: 12) {
        sentence.font(.system(size: 17, weight: .regular)).lineSpacing(2).lineLimit(4)
          .fixedSize(horizontal: false, vertical: true)
        Spacer(minLength: 0)
        mark
      }
      if let s = lines.sub {
        Text(s).font(.system(size: 13, weight: .bold)).foregroundColor(accent).lineLimit(1).padding(.top, 7)
      }
      if !lines.hist.isEmpty {
        Rectangle().fill(Color.white.opacity(0.1)).frame(height: 1).padding(.top, 13).padding(.bottom, 3)
        ForEach(Array(lines.hist.enumerated()), id: \.offset) { _, r in
          HStack(spacing: 8) {
            Text(r.label).foregroundColor(Color(white: 0.58))
            Spacer(minLength: 8)
            Text(r.value).foregroundColor(Color(white: 0.95)).monospacedDigit()
          }
          .font(.system(size: 13, weight: .medium)).lineLimit(1).frame(height: 22)
        }
      }
      if let a = lines.ask {
        Text(a).font(.system(size: 13.5, weight: .semibold)).foregroundColor(.white).lineLimit(2).padding(.top, 12)
        HStack(spacing: 8) {
          Button(action: { answer("on") }) {
            Text(words.turnOn).font(.system(size: 12.5, weight: .bold)).foregroundColor(.black)
              .padding(.horizontal, 14).padding(.vertical, 6).background(Capsule().fill(Color.white))
          }.buttonStyle(.plain)
          Button(action: { answer("off") }) {
            Text(words.notNow).font(.system(size: 12.5, weight: .bold)).foregroundColor(.white)
              .padding(.horizontal, 14).padding(.vertical, 6).background(Capsule().stroke(Color.white.opacity(0.35), lineWidth: 1))
          }.buttonStyle(.plain)
        }
        .padding(.top, 8)
        Text(words.askNote).font(.system(size: 11, weight: .medium)).foregroundColor(Color(white: 0.55)).lineLimit(1).padding(.top, 6)
      }
    }
    .padding(.horizontal, 22).padding(.vertical, 20)
  }

  /** "You've been working on <task, white and bold> for <time, white>". A page's older words with no task in them: the task as
   *  the headline, then the words. */
  private var sentence: Text {
    if let p = lines.parts, let task = p.task {
      return around(p.before) + Text(task).fontWeight(.semibold).foregroundColor(.white) + around(p.after)
    }
    return Text(title).fontWeight(.bold).foregroundColor(.white) + Text("\n") + around(lines.main)
  }
  private func around(_ s: String) -> Text {
    guard !time.isEmpty, let r = s.range(of: time) else { return Text(s).foregroundColor(dim) }
    return Text(String(s[..<r.lowerBound])).foregroundColor(dim) + Text(time).fontWeight(.semibold).foregroundColor(.white)
      + Text(String(s[r.upperBound...])).foregroundColor(dim)
  }

  /** The task's timer in the card's corner, in the look picked (the Line look has none here). */
  @ViewBuilder private var mark: some View {
    if let p = progress, p.on, p.est > 0, p.look != "line" {
      TimelineView(.periodic(from: .now, by: 1)) { ctx in
        let now = ctx.date.timeIntervalSince1970
        if p.look == "sand" { SandTimer(frac: IslandProgressCore.frac(p, now: now), turn: false, color: accent).frame(width: 17, height: 22) }
        else if p.look == "text" { Text(IslandProgressCore.leftShort(IslandProgressCore.left(p, now: now) ?? 0)).font(.system(size: 15, weight: .bold).monospacedDigit()).foregroundColor(accent) }
        else { ProgressRing(frac: IslandProgressCore.frac(p, now: now), color: accent, line: 3).frame(width: 22, height: 22) }
      }
    }
  }
}

// MARK: - the check-in: when it comes, and the stage

final class IslandProgress {
  static let shared = IslandProgress()
  private var p: ProgressIn?
  private var timer: Timer?
  private var work: [DispatchWorkItem] = []
  private var queueId: String?
  private(set) var isOpen = false
  /// The buzzes already shown or skipped (kept for a restart, so the same check-in never comes twice).
  private var done = Set<String>(UserDefaults.standard.stringArray(forKey: "island.progress.done") ?? [])
  /// Master 1.80 diagnostics: the last reason a due check-in waited (logged once per change, never a title or an id).
  private var lastGate: String?
  private var waitingKey: String?
  private let offerKey = "island.progress.askedAt"

  /** The page's part of the island state (nil: nothing to count). */
  func update(_ next: ProgressIn?) {
    if let p, next?.id != p.id || next?.quiet == true || next?.priv == true { hideImmediately() }   // Master 1.80: private mode puts an open card away
    // Master 1.80 diagnostics: when counting starts, stops or changes task (numbers only, never a title or an id).
    if (next == nil) != (p == nil) || next?.id != p?.id {
      masterLog(next.map { "Master island check-in: counting, every \($0.every) min, expected time \($0.est > 0 ? "set" : "none"), \($0.on ? "on" : $0.ask ? "first card due" : "off")\($0.quiet ? ", held by Do Not Disturb" : $0.through && DND.shared.mutes("island") ? ", through Do Not Disturb" : "")\($0.priv ? ", held by private mode" : "")" } ?? "Master island check-in: nothing to count")
    }
    p = next
    if next == nil { timer?.invalidate(); timer = nil; return }
    if timer == nil {
      let poll = Timer(timeInterval: IslandProgressCore.poll, repeats: true) { [weak self] _ in self?.check() }
      RunLoop.main.add(poll, forMode: .common)
      timer = poll
    }
    check()
  }

  private func mark(_ keys: [String]) {
    for k in keys { done.insert(k) }
    if done.count > 96 { done = Set(done.sorted().suffix(64)) }
    UserDefaults.standard.set(Array(done), forKey: "island.progress.done")
  }

  /** Is a buzz due, and may it show now? Not shown: tried again at the next look, until the grace has passed. */
  private func check() {
    guard let p, !isOpen, ProcessInfo.processInfo.environment["PS_SELFTEST"] == nil else { return }
    let now = Date().timeIntervalSince1970
    guard let b = IslandProgressCore.due(p, now: now, done: done) else {
      if waitingKey != nil { masterLog("Master island check-in: skipped, still held \(Int(IslandProgressCore.grace / 60)) min after it was due (\(lastGate ?? "unknown"))") }
      waitingKey = nil; lastGate = nil
      return
    }
    if b.kind == .offer && !IslandProgressCore.askAgain(lastShown: UserDefaults.standard.object(forKey: offerKey) as? Double, now: now) { mark(b.keys); return }
    let gate = IslandProgressCore.blocked(blockNow(p, now: now))
    if waitingKey != b.keys[0] || gate != lastGate {
      masterLog(IslandProgressCore.gateLine(gate, kind: b.kind, late: now - p.since - Double(b.minutes) * 60))
      waitingKey = b.keys[0]; lastGate = gate
    }
    if gate != nil { return }
    waitingKey = nil; lastGate = nil
    let id = "progress:\(b.keys[0])"
    let o = IslandQueue.shared.enqueue(id: id, kind: "progress", priority: .normal, ttl: 60,
                                       show: { [weak self] in self?.show(p, b, queue: id) },
                                       visible: { [weak self] in self?.isOpen == true },
                                       close: { [weak self] in self?.close(sound: false) },
                                       dropped: nil)
    if o == .showNow { show(p, b, queue: id) }
  }

  private func blockNow(_ p: ProgressIn, now: Double) -> IslandProgressCore.Block {
    if Protected.front { return IslandProgressCore.Block(hidden: true) }
    let isl = Island.shared, st = isl.model.st
    return IslandProgressCore.Block(
      islandOff: st.mode == "off",
      away: isl.awayNow,
      hidden: isl.shapeOnScreen() == nil,
      meeting: IslandAwayCore.current(st.meets, now: now)?.real == true,
      priv: p.priv || st.priv,   // Master 1.80: private mode holds check-ins (the page's flag, or the island state's own)
      quiet: IslandProgressCore.dndHolds(p, macMutes: DND.shared.mutes("island")),
      idle: MacState.locked() || isl.progressScreenAsleep,
      takeover: isl.model.timerOn || isl.model.popping != nil || isl.model.dragging || isl.model.editing || BigIslandWindow.shared.isOpen,
      busy: IslandQueue.shared.activeId != nil || IslandCheckIn.shared.isOpen)
  }

  func protectedChanged() {
    if Protected.front { hideImmediately() }
    else { check() }
    BedCheck.shared.protectedChanged()   // Master 1.87: the bedtime check-in on the same stage
    LullIsland.shared.protectedChanged()   // Master 1.88: the Sleep chooser and the wake card on the same stage
    RestartNotice.shared.protectedChanged()   // Master 1.89: the restart notice on the same stage (it comes back after)
    OrbChoice.shared.protectedChanged()   // Master 1.90: the Dynamic Orb's one time choice on the same stage (it comes back after)
    IslandCheckIn.shared.protectedChanged()   // and the stage itself, whatever is on it: gone at once
  }

  /** Settings, Dynamic Island, Progress check-ins, Show me: one sample check-in now, on this Mac (never saved, nothing counted). */
  func test(look: String, title: String?) {
    guard !isOpen, !Protected.front, !MacState.locked() else { return }
    let now = Date().timeIntervalSince1970
    let t = title ?? Island.shared.model.st.task.map { $0.title } ?? "Your task"
    let p = ProgressIn(id: "test", title: t, since: now - 30 * 60, roundMs: now * 1000, every: 30, est: 45,
                       look: IslandProgressCore.looks.contains(look) ? look : "ring", on: true, ask: false, quiet: false, through: false)
    let b = IslandProgressCore.Buzz(kind: .check, keys: [], minutes: 30, left: 15 * 60)
    let id = "progress:test:\(Int(now))"
    let o = IslandQueue.shared.enqueue(id: id, kind: "progress", priority: .normal, ttl: 30, show: { [weak self] in self?.show(p, b, queue: id) },
                                       visible: { [weak self] in self?.isOpen == true }, close: { [weak self] in self?.close(sound: false) })
    if o == .showNow { show(p, b, queue: id) }
  }

  // ---------- on screen ----------
  private func after(_ s: Double, _ f: @escaping () -> Void) {
    let w = DispatchWorkItem(block: f); work.append(w)
    DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w)
  }
  private func cancelAll() { work.forEach { $0.cancel() }; work = [] }

  /** The card for a buzz: its words, its size and its view (also drawn by the self test). */
  static func card(_ p: ProgressIn, _ b: IslandProgressCore.Buzz, accent: Color, answer: @escaping (String) -> Void) -> (size: CGSize, view: AnyView) {
    let lines = IslandProgressCore.lines(p, b)
    let view = ProgressCardView(lines: lines, title: p.title, time: IslandProgressCore.durWords(max(1, b.minutes)), progress: p, words: p.words,
                                accent: accent, answer: answer)
    return (IslandProgressCore.cardSize(lines), AnyView(view))
  }

  private func show(_ p: ProgressIn, _ b: IslandProgressCore.Buzz, queue: String) {
    let isl = Island.shared
    guard !Protected.front, !MacState.locked(), !isl.progressScreenAsleep, !IslandCheckIn.shared.isOpen,
          isl.shapeOnScreen() != nil else { IslandQueue.shared.finish(queue); return }
    if !b.keys.isEmpty {
      guard self.p?.id == p.id, self.p?.roundMs == p.roundMs else { IslandQueue.shared.finish(queue); return }
      mark(b.keys)
    }
    cancelAll()
    // Master 1.80: let through Do Not Disturb, it comes calmly (no flight), as with Reduce motion.
    let calm = IslandProgressCore.calm(reduceMotion: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion, through: p.through,
                                       dndOn: DND.shared.mutes("island"))
    let accent = isl.model.st.notchLook.tinted ? isl.model.st.notchLook.accent : Color(red: 0.93, green: 0.31, blue: 0.53)
    let c = Self.card(p, b, accent: accent) { [weak self] a in
      Island.shared.onAction?("progressAsk", p.on && a == "off" ? "disable" : a)
      self?.close(sound: true)
    }
    if b.kind == .offer { UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: offerKey) }
    let opened = IslandCheckIn.shared.open(kind: .progress, card: c.size, calm: calm, content: c.view,
                                           esc: { [weak self] in self?.close(sound: true) },
                                           double: { [weak self] in self?.close(sound: true) })
    guard opened else { IslandQueue.shared.finish(queue); return }
    isOpen = true; queueId = queue
    if p.on && p.ask { isl.onAction?("progressAsk", "on") }
    // A little longer to read when it has history lines; the question waits longer still.
    let hold = p.ask ? IslandProgressCore.askShowFor : IslandProgressCore.showFor + (p.hist == nil ? 0 : 3)
    after(hold + (calm ? 0.3 : CheckInCore.settle(CheckInCore.out))) { [weak self] in self?.close(sound: false) }
  }

  /** Back into the island. `sound`: the person dismissed it (Escape, a double click, an answer); a time out is silent. */
  func close(sound: Bool) {
    guard isOpen else { return }
    cancelAll()
    IslandCheckIn.shared.close(sound: sound) { [weak self] in self?.gone() }
  }

  private func hideImmediately() {
    guard isOpen else { return }
    cancelAll()
    IslandCheckIn.shared.hideNow()
    gone()
  }
  private func gone() {
    isOpen = false
    if let q = queueId { queueId = nil; IslandQueue.shared.finish(q) }
  }
}
