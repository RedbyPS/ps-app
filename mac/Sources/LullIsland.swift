import AppKit
import SwiftUI

// Master 1.88 Lullaby on the Mac island (the developer, 11 Dec 2026: "Clicking Sleep: the Dynamic Island morphs smoothly into a centred chooser
// (polished animation and sound)"). The page sends {type:"lull:open", card} (web src/core/lullaby.ts lullCard) and this
// opens the chooser out of the island on the 1.87 check-in stage (IslandCheckIn.swift: one still window, the island's own shape
// growing into a centred card on one spring, and back into the island with its landing bounce and the soft sound):
//  1. the mode: "Sleep" on the left, a vertical divider, "Sleep mode + Night light" on the right with a live preview of the
//     person's own sleep screen look (the plan's look, drawn by Sleep mode's own clock and face code, scaled down), picked at
//     the bottom;
//  2. how long (the card's durations) or a wake time (HH:MM, moved in 5 minute and 1 hour steps: the card never takes the
//     keyboard);
//  3. only when meetings start inside the sleep: each one, okay to miss it (Yes) or not (No: the wake time moves to 30 minutes
//     before it, rounded down to 5; a meeting too soon for that offers only Yes, or Escape to cancel);
//  4. the AI question, pre selected with the last answer;
//  5. only when the restart helper cannot hold the restart and a restart could land in this sleep: a warning with Set up and
//     Sleep anyway.
// Then the page hears islandAction "lull" with "go|<json>", "cancel" or "setup", nothing more. Every word comes in card.words.
// Escape cancels at every step with the bounce back and its sound. {type:"lull:close"} takes the chooser back without a word
// (the sleep started on another device). {type:"lull:woke", card} shows "You slept for X" with the recent nights in the same
// island card style; Escape or its close button bounce it back, and the page hears "lullWoke" shown and closed.
// Never over 1Password or Signal (it goes at once and the chooser counts as cancelled; the wake card comes back once they
// leave), never takes the keyboard or the focus, the stage tucks to 1x1 after close, and nothing here waits on the main thread
// (the restart helper's answer comes back on its own). Low Power Mode and Reduce motion keep the preview's clock still.
// Gate 2: (Astra 4) both cards belong to one unlock of one owner: the page names its session in lull:close (sid, or drop on
// a lock), a card opens only with one, carries the one it opened in, and is taken away, on screen, waiting or queued, the
// moment it changes or drops; go and setup name it (LullIslandCore "Gate 2"). (Astra 7) Sleep now pressed before the restart
// helper's answer is in waits for it (at most LullIslandCore.helperWait from the ask), then sends or shows the warning step;
// no answer by then counts as not answering.

enum LullAct: Equatable {
  case mode(String), how(String), mins(Int), at(Int), meet(String, Bool), ai(Bool)
  case next, back, cancel, go, setup
}

final class LullModel: ObservableObject {
  @Published var step: LullIslandCore.Step = .mode
  @Published var flow = LullIslandCore.Flow(pick: LullIslandCore.Pick())
  /// The last move was forward (the new step comes in from the right).
  @Published var forward = true
  /// The preview's clock stands still (Low Power Mode, Reduce motion).
  @Published var still = false
  /// Self test: a fixed moment for the rules and the preview's clock (nil: the real time).
  @Published var clock: Date?
  /// Gate 2 (Astra 7): Sleep now was pressed before the restart helper answered; it waits (dimmed) for the answer.
  @Published var held = false
  var nowMs: Double { (clock ?? Date()).timeIntervalSince1970 * 1000 }
}

// MARK: - the preview of the sleep screen (Sleep mode's own drawing, scaled down)

/** The person's sleep screen in miniature: the look's background, and the clock exactly as SleepScreen lays it out on a
 *  1512 by 982 point screen (SleepRules.clockPoints, dialPoints, the same font, weight, spacing, colours and brightness, the
 *  analogue face drawn by SleepDial itself), scaled to this box. It ticks with the clock (30 times a second for a sweeping
 *  second hand) unless `still`. */
final class LullPreviewNS: NSView {
  static let virtual = CGSize(width: 1512, height: 982)
  var look = SleepPlanN.Look() { didSet { if look != oldValue { needsLayout = true; needsDisplay = true } } }
  var still = false { didSet { if still != oldValue { retime() } } }
  var fixed: Date? { didSet { dial.at = fixed; needsDisplay = true; dial.needsDisplay = true } }
  private let dial = SleepDial(frame: .zero)
  private var timer: Timer?
  override var isFlipped: Bool { false }
  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    layer?.cornerRadius = 10
    layer?.masksToBounds = true
    dial.isHidden = true
    addSubview(dial)
  }
  required init?(coder: NSCoder) { nil }

  private var k: CGFloat { bounds.width / Self.virtual.width }
  /** The face's size and place in the virtual screen, as SleepScreen.layFace puts it (the clock and face only). */
  private func plan(_ time: String, _ ampm: String?) -> (clock: CGFloat, clockY: CGFloat, dial: CGFloat, dialY: CGFloat) {
    let L = look, W = Double(Self.virtual.width), H = Double(Self.virtual.height)
    let chars = time.count + (ampm == nil ? 0 : 2)
    var y: CGFloat = 6
    var clockPt = CGFloat(SleepRules.clockPoints(width: W, size: L.size, chars: chars, spacing: L.spacing))
    var clockY: CGFloat = 0, D: CGFloat = 0, dialY: CGFloat = 0
    if L.face == "analogue" {
      D = CGFloat(SleepRules.dialPoints(width: W, height: H, size: L.size))
      clockPt = max(22, min(56, D * 0.1))
      if L.digi { clockY = y; y += clockPt * 1.3 + 6 }
      dialY = y; y += D + 8
    } else {
      clockY = y; y += clockPt * 1.25
    }
    let base: CGFloat
    switch L.pos {
    case "top": base = max(130, CGFloat(H) - y - CGFloat(H) * 0.07)
    case "bottom": base = 130
    default: base = max(130, (CGFloat(H) - y) / 2 + CGFloat(H) * 0.04)
    }
    return (clockPt, base + clockY, D, base + dialY)
  }
  private func nowParts() -> (time: String, ampm: String?) {
    let d = fixed ?? Date(), cal = Calendar.current
    return SleepRules.clockText(hour: cal.component(.hour, from: d), minute: cal.component(.minute, from: d), second: cal.component(.second, from: d), h12: look.h12, secs: look.secs)
  }
  override func layout() {
    super.layout()
    let c = nowParts(), p = plan(c.time, c.ampm)
    dial.isHidden = look.face != "analogue"
    if look.face == "analogue" {
      let D = p.dial * k
      dial.look = look; dial.at = fixed; dial.calm = still
      dial.fontFor = { [weak self] size in SleepFonts.font(self?.look.font ?? "thin", size: size, weight: self?.look.weight ?? 0, dir: SleepHW.fontDir()) }
      dial.frame = NSRect(x: (bounds.width - D) / 2, y: p.dialY * k, width: D, height: D)
    }
  }
  override func draw(_ dirty: NSRect) {
    SleepScreen.color(look.bg, 1).setFill()
    bounds.fill()
    let c = nowParts(), p = plan(c.time, c.ampm)
    guard look.face != "analogue" || look.digi else { return }
    let size = max(4, p.clock * k)
    let f = SleepFonts.font(look.font, size: size, weight: look.weight, dir: SleepHW.fontDir())
    let kern = size * CGFloat(SleepFonts.baseSpacing(look.font) + look.spacing / 100)
    let s = SleepRules.clockString(time: c.time, ampm: c.ampm, font: f, ink: SleepScreen.color(look.ink, CGFloat(min(1, look.bright))), kern: kern)
    let h = (look.face == "analogue" ? p.clock * 1.3 : p.clock * 1.25) * k
    s.draw(in: NSRect(x: 0, y: p.clockY * k, width: bounds.width, height: h))
  }
  override func viewDidMoveToWindow() { super.viewDidMoveToWindow(); retime() }
  /** Ticks only while on screen and not still: once a second, or 30 times a second for a sweeping second hand. */
  private func retime() {
    timer?.invalidate(); timer = nil
    dial.calm = still
    guard window != nil, !still, fixed == nil else { return }
    let sweep = look.face == "analogue" && look.hand == "sweep"
    let t = Timer(timeInterval: sweep ? 1.0 / 30 : 1, repeats: true) { [weak self] _ in
      guard let self else { return }
      if self.look.face == "analogue" { self.dial.needsDisplay = true }
      if self.look.face != "analogue" || self.look.digi { self.needsDisplay = true }
    }
    RunLoop.main.add(t, forMode: .common)
    timer = t
  }
  func stop() { timer?.invalidate(); timer = nil }
  /// Self test: the clock is ticking.
  var ticking: Bool { timer != nil }
}

struct LullPreview: NSViewRepresentable {
  var look: SleepPlanN.Look
  var still: Bool
  var fixed: Date?
  func makeNSView(context: Context) -> LullPreviewNS { let v = LullPreviewNS(frame: .zero); v.look = look; v.fixed = fixed; v.still = still; return v }
  func updateNSView(_ v: LullPreviewNS, context: Context) { v.look = look; v.fixed = fixed; v.still = still }
  static func dismantleNSView(_ v: LullPreviewNS, coordinator: ()) { v.stop() }
}

// MARK: - the chooser

struct LullPill: View {
  var title: String
  var primary: Bool
  var on = true
  var action: () -> Void
  var body: some View {
    Button(action: action) {
      Text(title).font(.system(size: 12.5, weight: .bold)).foregroundColor(primary ? .black : .white).lineLimit(1)
        .padding(.horizontal, 16).padding(.vertical, 8)
        .background(Capsule().fill(primary ? Color.white : Color.clear))
        .overlay(Capsule().stroke(Color.white.opacity(primary ? 0 : 0.35), lineWidth: 1))
        .contentShape(Capsule())
        .opacity(on ? 1 : 0.35)
    }.buttonStyle(.plain).disabled(!on)
  }
}

struct LullChooserView: View {
  @ObservedObject var m: LullModel
  var card: LullIslandCore.Card
  var accent: Color
  var act: (LullAct) -> Void
  private var w: LullIslandCore.Words { card.words }
  private var look: SleepPlanN.Look { SleepPlanN.Look.parse(card.look) }
  private var now: Double { m.nowMs }
  private let dim = Color(white: 0.7)

  var body: some View {
    VStack(spacing: 0) {
      ZStack(alignment: .topLeading) {
        page.id(m.step)
          .transition(.asymmetric(insertion: .opacity.combined(with: .offset(x: m.forward ? 22 : -22)), removal: .opacity))
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      footer.padding(.top, 14)
    }
    .padding(.horizontal, 24).padding(.top, 20).padding(.bottom, 18)
  }

  @ViewBuilder private var page: some View {
    switch m.step {
    case .mode: modePage
    case .when: whenPage
    case .meetings: meetPage
    case .ai: aiPage
    case .helper: helperPage
    }
  }

  // ---------- 1. the mode ----------
  private var modePage: some View {
    VStack(alignment: .leading, spacing: 14) {
      Text(w["title"]).font(.system(size: 18, weight: .semibold)).foregroundColor(.white).lineLimit(1)
      HStack(alignment: .top, spacing: 0) {
        column("quiet")
        Rectangle().fill(Color.white.opacity(0.12)).frame(width: 1).padding(.vertical, 8).padding(.horizontal, 12)
        column("night")
      }
    }
  }
  private func column(_ mode: String) -> some View {
    let on = m.flow.pick.mode == mode
    let quiet = mode == "quiet"
    return Button(action: { act(.mode(mode)) }) {
      VStack(alignment: .leading, spacing: 8) {
        HStack(spacing: 8) {
          Image(systemName: quiet ? "moon.zzz.fill" : "moon.stars.fill").font(.system(size: 14, weight: .semibold)).foregroundColor(accent)
          Text(w[quiet ? "sleepTitle" : "nightTitle"]).font(.system(size: 15, weight: .semibold)).foregroundColor(.white).lineLimit(1)
          Spacer(minLength: 0)
          ZStack {
            Circle().stroke(Color.white.opacity(on ? 0 : 0.3), lineWidth: 1.2)
            if on { Circle().fill(accent); Image(systemName: "checkmark").font(.system(size: 8.5, weight: .heavy)).foregroundColor(.black) }
          }.frame(width: 16, height: 16)
        }
        ForEach(Array(w.list(quiet ? "sleepBullets" : "nightBullets").enumerated()), id: \.offset) { _, b in
          HStack(alignment: .firstTextBaseline, spacing: 7) {
            Circle().fill(Color.white.opacity(0.42)).frame(width: 4, height: 4).offset(y: -2)
            Text(b).font(.system(size: 12.5, weight: .regular)).foregroundColor(dim).lineLimit(2).fixedSize(horizontal: false, vertical: true)
          }
        }
        Spacer(minLength: 4)
        Group {
          if quiet { LullQuietPicture(accent: accent) } else { LullPreview(look: look, still: m.still, fixed: m.clock) }
        }
        .frame(height: 142)
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Color.white.opacity(0.12), lineWidth: 1))
      }
      .padding(12)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white.opacity(on ? 0.07 : 0.015)))
      .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(on ? accent.opacity(0.8) : Color.white.opacity(0.08), lineWidth: on ? 1.5 : 1))
      .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }.buttonStyle(.plain)
  }

  // ---------- 2. how long, or a wake time ----------
  private var whenPage: some View {
    let p = m.flow.pick
    let until = LullIslandCore.until(LullIslandCore.Flow(pick: p), now: now, tz: card.tz)
    return VStack(alignment: .leading, spacing: 14) {
      HStack {
        Text(w["howLong"]).font(.system(size: 18, weight: .semibold)).foregroundColor(.white).lineLimit(1)
        Spacer()
        HStack(spacing: 2) {
          tab(w["forTab"], on: p.how == "for") { act(.how("for")) }
          tab(w["untilTab"], on: p.how == "until") { act(.how("until")) }
        }
        .padding(3).background(Capsule().fill(Color.white.opacity(0.08)))
      }
      ZStack {
        if p.how == "for" {
          LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 4), spacing: 8) {
            ForEach(card.durations, id: \.self) { d in
              let on = p.mins == d
              Button(action: { act(.mins(d)) }) {
                Text(LullIslandCore.dur(d, w)).font(.system(size: 13, weight: .semibold)).monospacedDigit().foregroundColor(on ? .black : .white).lineLimit(1)
                  .frame(maxWidth: .infinity).frame(height: 34)
                  .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(on ? Color.white : Color.white.opacity(0.06)))
                  .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Color.white.opacity(on ? 0 : 0.1), lineWidth: 1))
                  .contentShape(Rectangle())
              }.buttonStyle(.plain)
            }
          }
          .transition(.opacity)
        } else {
          HStack(spacing: 14) {
            Spacer()
            unit(String(p.at.prefix(2)), up: { act(.at(60)) }, down: { act(.at(-60)) })
            Text(":").font(.system(size: 56, weight: .light)).foregroundColor(.white.opacity(0.6)).offset(y: -5)
            unit(String(p.at.suffix(2)), up: { act(.at(5)) }, down: { act(.at(-5)) })
            Spacer()
          }
          .frame(height: 160)
          .transition(.opacity)
        }
      }
      .frame(height: 160, alignment: .top)
      Spacer(minLength: 0)
      HStack(spacing: 8) {
        Image(systemName: "alarm").font(.system(size: 13, weight: .semibold)).foregroundColor(accent)
        Text(w.fill("wakeLine", ["time": LullIslandCore.timeText(until, tz: card.tz, h12: look.h12)])).font(.system(size: 14, weight: .medium))
          .foregroundColor(Color(white: 0.88)).monospacedDigit().lineLimit(1)
      }
    }
  }
  private func tab(_ s: String, on: Bool, _ f: @escaping () -> Void) -> some View {
    Button(action: f) {
      Text(s).font(.system(size: 12, weight: .bold)).foregroundColor(on ? .black : .white.opacity(0.8)).lineLimit(1)
        .padding(.horizontal, 14).padding(.vertical, 5)
        .background(Capsule().fill(on ? Color.white : Color.clear)).contentShape(Capsule())
    }.buttonStyle(.plain)
  }
  private func unit(_ s: String, up: @escaping () -> Void, down: @escaping () -> Void) -> some View {
    VStack(spacing: 2) {
      Button(action: up) { Image(systemName: "chevron.up").font(.system(size: 15, weight: .bold)).foregroundColor(.white.opacity(0.75)).frame(width: 64, height: 28).contentShape(Rectangle()) }.buttonStyle(.plain)
      Text(s).font(.system(size: 56, weight: .light)).monospacedDigit().foregroundColor(.white).frame(width: 84)
      Button(action: down) { Image(systemName: "chevron.down").font(.system(size: 15, weight: .bold)).foregroundColor(.white.opacity(0.75)).frame(width: 64, height: 28).contentShape(Rectangle()) }.buttonStyle(.plain)
    }
  }

  // ---------- 3. the meetings inside the sleep ----------
  private var meetPage: some View {
    let list = LullIslandCore.listed(card.meetings, m.flow, now: now, tz: card.tz)
    let n = LullIslandCore.inside(card.meetings, m.flow, now: now, tz: card.tz).count
    return VStack(alignment: .leading, spacing: 10) {
      Text(n == 1 ? w["meetTitleOne"] : w.fill("meetTitle", ["n": "\(n)"])).font(.system(size: 18, weight: .semibold)).foregroundColor(.white).lineLimit(1)
      Text(w["meetAsk"]).font(.system(size: 13, weight: .regular)).foregroundColor(dim).lineLimit(1)
      ScrollView(.vertical, showsIndicators: list.count > 4) {
        VStack(spacing: 8) { ForEach(list, id: \.key) { row($0) } }
      }
      .frame(maxHeight: 214)
      Spacer(minLength: 0)
      if let mv = m.flow.moved {
        HStack(spacing: 8) {
          Image(systemName: "alarm.fill").font(.system(size: 13, weight: .semibold)).foregroundColor(accent)
          Text(w.fill("meetMoved", ["time": LullIslandCore.timeText(mv, tz: card.tz, h12: look.h12)])).font(.system(size: 14, weight: .semibold))
            .foregroundColor(.white).monospacedDigit().lineLimit(1)
        }
        .transition(.opacity)
      }
    }
  }
  private func row(_ mt: LullIslandCore.Meeting) -> some View {
    let a = m.flow.answers[mt.key]
    let soon = LullIslandCore.tooSoon(mt, now: now)
    return HStack(spacing: 10) {
      Text(LullIslandCore.timeText(mt.start, tz: card.tz, h12: look.h12)).font(.system(size: 13, weight: .semibold)).monospacedDigit()
        .foregroundColor(Color(white: 0.6)).frame(width: 70, alignment: .leading)
      VStack(alignment: .leading, spacing: 2) {
        Text(mt.title).font(.system(size: 13.5, weight: .medium)).foregroundColor(.white).lineLimit(1)
        if soon { Text(w.fill("meetSoon", ["title": mt.title])).font(.system(size: 11.5, weight: .medium)).foregroundColor(Color(red: 1, green: 0.72, blue: 0.4)).lineLimit(1) }
      }
      Spacer(minLength: 6)
      choice(w["meetYes"], on: a == true) { act(.meet(mt.key, true)) }
      if !soon { choice(w["meetNo"], on: a == false) { act(.meet(mt.key, false)) } }
    }
    .padding(.horizontal, 12).padding(.vertical, 9)
    .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.white.opacity(0.05)))
  }
  private func choice(_ s: String, on: Bool, _ f: @escaping () -> Void) -> some View {
    Button(action: f) {
      Text(s).font(.system(size: 12, weight: .bold)).foregroundColor(on ? .black : .white).lineLimit(1)
        .padding(.horizontal, 12).padding(.vertical, 6)
        .background(Capsule().fill(on ? Color.white : Color.clear))
        .overlay(Capsule().stroke(Color.white.opacity(on ? 0 : 0.3), lineWidth: 1)).contentShape(Capsule())
    }.buttonStyle(.plain)
  }

  // ---------- 4. the AI question ----------
  private var aiPage: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text(w["aiTitle"]).font(.system(size: 18, weight: .semibold)).foregroundColor(.white).lineLimit(1)
      if !w["aiLine"].isEmpty { Text(w["aiLine"]).font(.system(size: 13, weight: .regular)).foregroundColor(dim).lineLimit(2).fixedSize(horizontal: false, vertical: true) }
      HStack(spacing: 12) {
        tile(w["aiYes"], icon: "bolt.fill", on: m.flow.pick.ai) { act(.ai(true)) }
        tile(w["aiNo"], icon: "moon.fill", on: !m.flow.pick.ai) { act(.ai(false)) }
      }
      .padding(.top, 8)
      Spacer(minLength: 0)
    }
  }
  private func tile(_ s: String, icon: String, on: Bool, _ f: @escaping () -> Void) -> some View {
    Button(action: f) {
      VStack(spacing: 10) {
        Image(systemName: icon).font(.system(size: 22, weight: .semibold)).foregroundColor(on ? accent : .white.opacity(0.6))
        Text(s).font(.system(size: 15, weight: .semibold)).foregroundColor(.white).lineLimit(1)
      }
      .frame(maxWidth: .infinity).frame(height: 176)
      .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white.opacity(on ? 0.08 : 0.02)))
      .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(on ? accent.opacity(0.8) : Color.white.opacity(0.1), lineWidth: on ? 1.5 : 1))
      .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }.buttonStyle(.plain)
  }

  // ---------- 5. the restart helper warning ----------
  private var helperPage: some View {
    VStack(alignment: .leading, spacing: 12) {
      HStack(spacing: 10) {
        Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 18, weight: .semibold)).foregroundColor(Color(red: 1, green: 0.72, blue: 0.3))
        Text(w["helperTitle"]).font(.system(size: 18, weight: .semibold)).foregroundColor(.white).lineLimit(2)
      }
      if !w["helperLine"].isEmpty { Text(w["helperLine"]).font(.system(size: 14, weight: .regular)).foregroundColor(Color(white: 0.78)).lineLimit(3).fixedSize(horizontal: false, vertical: true) }
      Spacer(minLength: 0)
      // A restart arrow over the moon: the Mac may restart in the night.
      ZStack {
        Circle().fill(Color(red: 1, green: 0.72, blue: 0.3).opacity(0.1)).frame(width: 128, height: 128)
        Circle().stroke(Color(red: 1, green: 0.72, blue: 0.3).opacity(0.28), lineWidth: 1).frame(width: 128, height: 128)
        Image(systemName: "arrow.clockwise").font(.system(size: 46, weight: .light)).foregroundColor(Color(red: 1, green: 0.72, blue: 0.3))
        Image(systemName: "moon.fill").font(.system(size: 15, weight: .semibold)).foregroundColor(accent).offset(x: 1, y: 1)
      }
      .frame(maxWidth: .infinity)
      Spacer(minLength: 0)
    }
  }

  // ---------- the buttons at the bottom ----------
  private var path: [LullIslandCore.Step] {
    var s: [LullIslandCore.Step] = [.mode]
    while let n = LullIslandCore.next(s.last!, m.flow, meetings: card.meetings, now: now, tz: card.tz), s.count < 6 { s.append(n) }
    if m.step == .helper && !s.contains(.helper) { s.append(.helper) }
    return s
  }
  private var footer: some View {
    let st = m.step
    let done = st != .meetings || LullIslandCore.meetingsDone(card.meetings, m.flow, now: now, tz: card.tz)
    return ZStack {
      HStack(spacing: 6) {
        ForEach(path, id: \.rawValue) { s in
          Capsule().fill(s == st ? accent : Color.white.opacity(0.22)).frame(width: s == st ? 16 : 6, height: 6)
        }
      }
      HStack(spacing: 10) {
        if st == .mode { LullPill(title: w["cancel"], primary: false) { act(.cancel) } } else { LullPill(title: w["back"], primary: false) { act(.back) } }
        Spacer()
        switch st {
        case .mode: LullPill(title: w["pick"], primary: true) { act(.next) }
        case .when, .meetings: LullPill(title: w["next"], primary: true, on: done) { act(.next) }
        case .ai: LullPill(title: w["go"], primary: true, on: !m.held) { act(.go) }
        case .helper:
          LullPill(title: w["helperSetup"], primary: false) { act(.setup) }
          LullPill(title: w["helperAnyway"], primary: true) { act(.go) }
        }
      }
    }
    .frame(height: 34)
  }
}

/** "Sleep": the screen stays as it is (a calm miniature desktop with a small moon on it). */
struct LullQuietPicture: View {
  var accent: Color
  var body: some View {
    ZStack(alignment: .topLeading) {
      LinearGradient(colors: [Color(red: 0.16, green: 0.2, blue: 0.32), Color(red: 0.3, green: 0.22, blue: 0.34)], startPoint: .topLeading, endPoint: .bottomTrailing)
      Color.white.opacity(0.1).frame(height: 7)
      RoundedRectangle(cornerRadius: 5, style: .continuous).fill(Color.white.opacity(0.13)).frame(width: 128, height: 82).offset(x: 18, y: 22)
      VStack(alignment: .leading, spacing: 6) {
        ForEach(0..<5, id: \.self) { i in Capsule().fill(Color.white.opacity(0.18)).frame(width: CGFloat([96, 80, 104, 70, 88][i]), height: 4) }
      }.offset(x: 30, y: 36)
      RoundedRectangle(cornerRadius: 5, style: .continuous).fill(Color.white.opacity(0.08)).frame(width: 92, height: 64).offset(x: 160, y: 52)
      ZStack {
        Circle().fill(Color.black.opacity(0.55)).frame(width: 34, height: 34)
        Image(systemName: "moon.fill").font(.system(size: 15, weight: .semibold)).foregroundColor(accent)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing).padding(10)
    }
  }
}

// MARK: - the wake card

struct LullWakeView: View {
  var c: LullIslandCore.WakeCard
  var accent: Color
  var close: () -> Void
  private static let dayFmt: DateFormatter = { let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.locale = Locale(identifier: "en_US_POSIX"); return f }()
  private static let wdFmt: DateFormatter = { let f = DateFormatter(); f.setLocalizedDateFormatFromTemplate("EEE"); return f }()
  static func dayLabel(_ s: String) -> String { dayFmt.date(from: s).map { wdFmt.string(from: $0) } ?? String(s.suffix(2)) }
  var body: some View {
    let bars = LullIslandCore.bars(c.nights)
    return VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 10) {
        Image(systemName: "sun.horizon.fill").font(.system(size: 16, weight: .semibold)).foregroundColor(Color(red: 1, green: 0.78, blue: 0.45))
        Text(c.title).font(.system(size: 17, weight: .semibold)).foregroundColor(.white).lineLimit(1)
      }
      .padding(.bottom, 8)
      ForEach(Array(c.lines.enumerated()), id: \.offset) { _, l in
        Text(l).font(.system(size: 13.5, weight: .medium)).foregroundColor(Color(white: 0.72)).monospacedDigit().lineLimit(1).frame(height: 22)
      }
      if !c.nights.isEmpty {
        HStack(alignment: .bottom, spacing: 0) {
          ForEach(Array(c.nights.enumerated()), id: \.offset) { i, n in
            VStack(spacing: 5) {
              RoundedRectangle(cornerRadius: 4, style: .continuous)
                .fill(i == c.nights.count - 1 ? accent : Color.white.opacity(n.mins > 0 ? 0.26 : 0.1))
                .frame(width: 26, height: max(4, 54 * CGFloat(bars[i])))
              Text(Self.dayLabel(n.day)).font(.system(size: 10.5, weight: .semibold)).foregroundColor(Color(white: 0.5)).lineLimit(1)
            }
            .frame(maxWidth: .infinity)
          }
        }
        .frame(height: 76, alignment: .bottom)
        .padding(.top, 12)
      }
      Spacer(minLength: 8)
      HStack { Spacer(); LullPill(title: c.close, primary: false, action: close) }
    }
    .padding(.horizontal, 22).padding(.vertical, 20)
  }
}

// MARK: - the controller

final class LullIsland {
  static let shared = LullIsland()
  let m = LullModel()
  /// The chooser's card while it is out (nil: none).
  private(set) var card: LullIslandCore.Card?
  /// The chooser is out and answering (false from the moment it starts going back).
  private(set) var isOpen = false
  /// Master 1.91: one number per chooser shown, so a lost stage only ever forgets the chooser it was shown for.
  private var shownNo = 0
  private var waiting: DispatchWorkItem?
  /// The restart helper's answer for this chooser (nil: not in yet; Sleep now then waits for it, Gate 2 Astra 7).
  private(set) var canHold: Bool?
  private var factsFor = ""
  /// When this chooser asked the helper (seconds since 1970), and Sleep now waiting for the answer.
  private var askedAt = 0.0
  private var goWait: DispatchWorkItem?
  /// Gate 2 (Astra 4): the page session now (nil: locked, no owner, or none heard yet), and the one each card opened in.
  private(set) var session: String?
  private var cardSession: String?
  private var wakeSession: String?
  /// The wake card the page wants up, the one on screen, and the ones already closed in this run.
  private var wakeWant: LullIslandCore.WakeCard?
  private(set) var wakeOpen: LullIslandCore.WakeCard?
  private var wakeDone = Set<String>()
  private var wakeQueue: String?
  private var wakeWait: DispatchWorkItem?
  private let test = ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil
  /// Set up on the helper warning: the Tab list opens on Security (main.swift openList with securityJS), because Security
  /// lives in the Tab list page while the page's answer to "setup" lands in the main page.
  var onSetup: (() -> Void)?
  static let securityJS = "window.dispatchEvent(new Event('ps-sentry-security'))"
  /// The same calm night lilac as the bedtime check-in.
  static var accent: Color { BedCheck.accent }

  /** The page's lull:open, lull:woke and lull:close (main.swift, from the main page and the Tab list). */
  func handle(_ type: String, _ msg: [String: Any]) -> Bool {
    // Gate 2 round 2 (Astra 5): a card opens only when its contents come from the current unlock (the sid it names).
    if type == "lull:open" || type == "lull:woke", !LullIslandCore.fromSession(msg["sid"], session) {
      masterLog("Master lullaby: \(type == "lull:open" ? "chooser" : "wake card") not opened (made in another unlock or for another owner)")
      return true
    }
    switch type {
    case "lull:open": fromPage(msg["card"])
    case "lull:woke": wokeFromPage(msg["card"])
    case "lull:close": closeFromPage(msg)
    default: return false
    }
    return true
  }

  // ---------- the chooser ----------
  func fromPage(_ v: Any?) {
    guard let c = LullIslandCore.card(v) else { return }
    // One chooser at a time; a second press while it is out changes nothing, except that the stage is looked at again: one that
    // never reached the screen is put back, or taken down so the next press opens a fresh chooser (Master 1.91, StageWatchCore).
    // A chooser still counted as out with no chooser on the stage at all is stale: it is forgotten and this press opens one.
    if isOpen {
      let ci = IslandCheckIn.shared
      if ci.isOpen && ci.kind == .lull { ci.lookAtStage("Sleep pressed again") }
      else { cancelHold(); isOpen = false; card = nil; cardSession = nil; canHold = nil; factsFor = ""; masterLog("Master lullaby: a chooser counted as out was not on the stage, forgotten") }
      if isOpen { return }
    }
    waiting?.cancel(); waiting = nil
    guard LullIslandCore.mayOpen(session: session) else { send("cancel"); masterLog("Master lullaby: chooser not opened (no unlocked owner in the vault)"); return }
    tryOpen(c, tries: 14, sid: session)
  }
  /** Opens now, or once the stage is free (a progress check-in or the wake card going back), for up to about 3 seconds. The
   *  person pressed Sleep, so a progress check-in steps aside; a bedtime card waits for its own buttons. */
  private func tryOpen(_ c: LullIslandCore.Card, tries: Int, sid: String?) {
    guard LullIslandCore.current(sid, session) else { masterLog("Master lullaby: chooser not opened (the vault locked or changed owner)"); return }
    if Protected.front || MacState.locked() { send("cancel"); masterLog("Master lullaby: chooser not opened (\(Protected.front ? "1Password or Signal in front" : "the Mac is locked"))"); return }
    let ci = IslandCheckIn.shared
    if ci.isOpen {
      if ci.kind == .progress { IslandProgress.shared.close(sound: false) }
      if ci.kind == .woke { closeWake(sound: false) }
      if ci.kind == .restart { RestartNotice.shared.stepAside() }   // Master 1.89: it comes back once the chooser has gone
      if ci.kind == .orbChoice { OrbChoice.shared.stepAside() }   // Master 1.90: the same, still pending
      guard tries > 0 else { send("cancel"); masterLog("Master lullaby: chooser not opened (the island card did not go)"); return }
      let w = DispatchWorkItem { [weak self] in self?.tryOpen(c, tries: tries - 1, sid: sid) }
      waiting = w
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.22, execute: w)
      return
    }
    show(c, sid: sid)
  }
  private func show(_ c: LullIslandCore.Card, sid: String?) {
    var tx = Transaction(); tx.disablesAnimations = true
    withTransaction(tx) {
      m.flow = LullIslandCore.Flow(pick: c.pick); m.step = .mode; m.forward = true; m.still = Self.still()
    }
    card = c
    cardSession = sid
    canHold = nil
    cancelHold()
    let view = LullChooserView(m: m, card: c, accent: Self.accent, act: { [weak self] a in self?.act(a) })
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    shownNo &+= 1
    let no = shownNo
    let ok = IslandCheckIn.shared.open(kind: .lull, card: LullIslandCore.chooserSize, calm: calm, standIn: true, content: AnyView(view),
                                       lost: { [weak self] in self?.stageLost(no) },
                                       esc: { [weak self] in self?.act(.cancel) }, double: {})
    guard ok else { card = nil; send("cancel"); masterLog("Master lullaby: chooser not opened (the island stage said no)"); return }
    isOpen = true
    masterLog("Master lullaby: chooser out (\(c.meetings.count) meetings ahead, picked \(c.pick.mode) \(c.pick.how))")
    if !calm { playOpen() }
    askFacts(c)
  }
  /** Asks the restart helper at once (not at the last step), so its answer is usually in long before Sleep now; when it is
   *  not, Sleep now waits for it (holdGo). Nothing blocks while it is on its way. */
  private func askFacts(_ c: LullIslandCore.Card) {
    factsFor = c.id
    askedAt = Date().timeIntervalSince1970
    let until = Date(timeIntervalSince1970: LullIslandCore.until(m.flow, now: m.nowMs, tz: c.tz) / 1000)
    Self.restartFacts(until: until) { [weak self] f in
      guard let self, self.isOpen, self.factsFor == c.id else { return }
      self.canHold = f.canHold
      masterLog("Master lullaby: restart helper \(f.canHold ? "can hold the restart" : "cannot hold the restart (\(f.gap ?? "unknown"))")")
      self.updateWarn()
      // Sleep now was pressed while this was on its way: it goes on now (to the warning step if the helper cannot hold).
      if self.goWait != nil { self.cancelHold(); self.act(.go) }
    }
  }
  /** Sleep now before the helper's answer: wait for it, at most helperWait from the ask; no answer by then is a no. */
  private func holdGo() {
    guard goWait == nil else { return }
    m.held = true
    let left = LullIslandCore.waitLeft(askedAt: askedAt, now: Date().timeIntervalSince1970)
    masterLog("Master lullaby: Sleep now waits for the restart helper (\(Int(left.rounded(.up))) s at most)")
    let w = DispatchWorkItem { [weak self] in
      guard let self, self.isOpen, self.goWait != nil else { return }
      self.goWait = nil
      self.m.held = false
      if self.canHold == nil {
        self.canHold = false
        masterLog("Master lullaby: restart helper did not answer in time (counts as not answering)")
        self.updateWarn()
      }
      self.act(.go)
    }
    goWait = w
    DispatchQueue.main.asyncAfter(deadline: .now() + left, execute: w)
  }
  private func cancelHold() {
    goWait?.cancel(); goWait = nil
    if m.held { m.held = false }
  }
  private func updateWarn() {
    guard let can = canHold else { m.flow.warn = nil; return }
    m.flow.warn = LullIslandCore.warns(canHold: can, rebootMode: AutoReboot.shared.mode, ai: m.flow.pick.ai, sentryRestartH: HelperAlert.shared.sentryRestartH)
  }

  /** The restart helper's facts for the warning step, from the Mac system half (LullSystem.restartFacts: the same fresh
   *  check Sentry uses, never blocking). */
  typealias RestartFacts = LullRestartFacts
  static func restartFacts(until: Date, done: @escaping (RestartFacts) -> Void) {
    LullSystem.shared.restartFacts(until: until, done: done)
  }

  /** A press in the chooser (internal for the self test, which presses as a person would). */
  func act(_ a: LullAct) {
    guard isOpen, let c = card else { return }
    // Gate 2 (Astra 4): a press on a chooser from another unlock or owner does nothing but take it away.
    guard LullIslandCore.current(cardSession, session) else { dropAll("the vault locked or changed owner"); return }
    if a != .go && goWait != nil { cancelHold() }   // any other press while Sleep now waits: it stops waiting
    let now = m.nowMs
    let ease = Animation.easeOut(duration: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 0.12 : 0.24)
    func newTime(_ f: (inout LullIslandCore.Pick) -> Void) {
      withAnimation(ease) { f(&m.flow.pick); m.flow.moved = nil; m.flow.answers = [:] }
      updateWarn()
    }
    switch a {
    case .mode(let s): withAnimation(ease) { m.flow.pick.mode = s }
    case .how(let h): newTime { $0.how = h }
    case .mins(let n): newTime { $0.mins = n; $0.how = "for" }
    case .at(let d): newTime { $0.at = LullIslandCore.stepAt($0.at, minutes: d); $0.how = "until" }
    case .meet(let k, let yes): withAnimation(ease) { m.flow = LullIslandCore.answer(m.flow, key: k, yes: yes, meetings: c.meetings, now: now, tz: c.tz) }
    case .ai(let b): withAnimation(ease) { m.flow.pick.ai = b }; updateWarn()
    case .next:
      if m.step == .meetings && !LullIslandCore.meetingsDone(c.meetings, m.flow, now: now, tz: c.tz) { return }
      if let n = LullIslandCore.next(m.step, m.flow, meetings: c.meetings, now: now, tz: c.tz) { to(n, forward: true) } else { act(.go) }
    case .back:
      if let b = LullIslandCore.back(m.step, m.flow, meetings: c.meetings, now: now, tz: c.tz) { to(b, forward: false) }
    case .go:
      updateWarn()
      switch LullIslandCore.onGo(step: m.step, canHold: canHold, warn: m.flow.warn) {
      case .helper: cancelHold(); to(.helper, forward: true); return
      case .wait: holdGo(); return
      case .send: cancelHold()
      }
      guard let j = LullIslandCore.goJSON(m.flow, meetings: c.meetings, now: now, tz: c.tz, sid: cardSession) else { return }
      send("go|\(j)")
      masterLog("Master lullaby: Sleep pressed (\(m.flow.pick.mode), \(LullIslandCore.skip(c.meetings, m.flow, now: now, tz: c.tz).count) meetings silenced, AI \(m.flow.pick.ai ? "yes" : "no"))")
      closeChooser(sound: true)
    case .cancel:
      send("cancel")
      masterLog("Master lullaby: chooser cancelled at step \(m.step.rawValue)")
      closeChooser(sound: true)
    case .setup:
      send(LullIslandCore.setupID(sid: cardSession))
      masterLog("Master lullaby: Set up pressed on the restart helper warning")
      closeChooser(sound: true)
      // Once it is back in the island, the Tab list comes up on Security (the stage never sits over the list).
      DispatchQueue.main.asyncAfter(deadline: .now() + CheckInCore.settle(CheckInCore.back, eps: 0.004) + 0.05) { [weak self] in self?.onSetup?() }
    }
  }
  private func to(_ s: LullIslandCore.Step, forward: Bool) {
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    var tx = Transaction(); tx.disablesAnimations = true
    withTransaction(tx) { m.forward = forward }
    withAnimation(calm ? .easeOut(duration: 0.14) : .spring(response: 0.36, dampingFraction: 0.9)) { m.step = s }
  }
  /** Master 1.91: the stage never reached the screen and was taken down (IslandCheckIn, StageWatchCore). Counts as cancelled, as
   *  when 1Password or Signal comes to the front: nothing changes, the page hears cancel, and a fresh Sleep press opens a new
   *  chooser. The island is already back. */
  private func stageLost(_ no: Int) {
    guard isOpen, no == shownNo else { return }
    waiting?.cancel(); waiting = nil
    cancelHold()
    isOpen = false; card = nil; cardSession = nil; canHold = nil; factsFor = ""
    send("cancel")
    masterLog("Master lullaby: chooser taken down (the island stage was not on screen)")
  }
  private func closeChooser(sound: Bool) {
    guard isOpen else { return }
    cancelHold()
    cardSession = nil
    isOpen = false
    IslandCheckIn.shared.close(sound: sound) { [weak self] in self?.card = nil }
  }
  /** {type:"lull:close"}: back into the island without a sound or a word to the page (the sleep started elsewhere).
   *  Gate 2 (Astra 4): with `sid` it also names the page session; with `drop` the vault locked or no owner is in it. A drop,
   *  or a session other than the one before, takes every chooser and wake card away at once (BedSession.step). */
  func closeFromPage(_ msg: [String: Any] = [:]) {
    let p = BedSession.parse(msg)
    if p.drop || p.sid != nil {
      let st = BedSession.step(current: session, sid: p.sid, drop: p.drop)
      session = st.next
      if st.drop { dropAll(p.drop ? "the vault locked" : "another unlock or owner"); return }
    }
    waiting?.cancel(); waiting = nil
    guard isOpen else { return }
    masterLog("Master lullaby: chooser closed by the page")
    closeChooser(sound: false)
  }

  /** Gate 2 (Astra 4): the vault locked or changed owner. The chooser (out, or waiting for the stage) and the wake card (on
   *  screen, waiting to show, or queued) go at once without a sound, and nothing of them is kept (no meeting titles, no
   *  nights). The page hears nothing: it already knows. The mute and the alerts are not touched (LullSystem). */
  func dropAll(_ why: String) {
    let ci = IslandCheckIn.shared
    let had = isOpen || card != nil || waiting != nil || wakeWant != nil || wakeOpen != nil || wakeQueue != nil
    waiting?.cancel(); waiting = nil
    cancelHold()
    if isOpen { isOpen = false; if ci.isOpen && ci.kind == .lull { ci.hideNow() } }
    card = nil; cardSession = nil; canHold = nil; factsFor = ""
    var tx = Transaction(); tx.disablesAnimations = true
    withTransaction(tx) { m.flow = LullIslandCore.Flow(pick: LullIslandCore.Pick()); m.step = .mode }
    wakeWait?.cancel(); wakeWait = nil
    if wakeOpen != nil { wakeOpen = nil; if ci.isOpen && ci.kind == .woke { ci.hideNow() } }
    wakeWant = nil; wakeSession = nil
    finishWakeQueue()
    if had { masterLog("Master lullaby: chooser and wake card taken away (\(why))") }
  }

  private func send(_ id: String) { Island.shared.onAction?("lull", id) }
  private func playOpen() {
    let land = CheckInCore.handOver + CheckInCore.settle(CheckInCore.out)
    let tones = LullIslandCore.openTones(landAt: land).map { Sfx.Tone(f: $0.f, to: $0.to, dur: $0.dur, peak: $0.peak, wave: $0.wave, at: $0.at) }
    BigIslandSound.play("lull-open", tones, 0.45)   // never in a test copy, never while Do Not Disturb mutes sounds
  }
  /** Low Power Mode (the Mac's, or Master's own Low power mode asleep) or Reduce motion: the preview's clock stands still. */
  static func still() -> Bool {
    ProcessInfo.processInfo.isLowPowerModeEnabled || LowPower.shared.on || NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
  }

  // ---------- the wake card ----------
  func wokeFromPage(_ v: Any?) {
    guard let c = LullIslandCore.wake(v), !wakeDone.contains(c.id), wakeOpen?.id != c.id else { return }
    guard LullIslandCore.mayOpen(session: session) else { masterLog("Master lullaby: wake card not kept (no unlocked owner in the vault)"); return }
    wakeWant = c
    wakeSession = session
    tryWake()
  }
  private func laterWake(_ s: Double) {
    wakeWait?.cancel()
    let w = DispatchWorkItem { [weak self] in self?.tryWake() }
    wakeWait = w
    DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w)
  }
  /** D5: on the next screen the person looks at: unlocked, not over 1Password or Signal, nothing else on the stage. */
  private func tryWake() {
    wakeWait?.cancel(); wakeWait = nil
    guard let c = wakeWant, wakeOpen == nil, wakeQueue == nil else { return }
    guard LullIslandCore.current(wakeSession, session) else { wakeWant = nil; wakeSession = nil; return }
    if Protected.front || MacState.locked() || IslandCheckIn.shared.isOpen || SleepScreen.shared.isUp { laterWake(1); return }
    let id = "lullWoke:\(c.id)"
    wakeQueue = id
    let o = IslandQueue.shared.enqueue(id: id, kind: "lullWoke", priority: .normal, ttl: 6 * 3600,
                                       show: { [weak self] in self?.showWake(c, queue: id) },
                                       visible: { [weak self] in self?.wakeOpen != nil }, close: nil,
                                       dropped: { [weak self] in if self?.wakeQueue == id { self?.wakeQueue = nil; self?.laterWake(60) } })
    if o == .showNow { showWake(c, queue: id) }
  }
  private func showWake(_ c: LullIslandCore.WakeCard, queue: String) {
    guard LullIslandCore.current(wakeSession, session) else { wakeWant = nil; wakeSession = nil; finishWakeQueue(); return }
    guard wakeWant == c, wakeOpen == nil, !Protected.front else { finishWakeQueue(); laterWake(2); return }
    let view = LullWakeView(c: c, accent: Self.accent, close: { [weak self] in self?.closeWake(sound: true) })
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    let ok = IslandCheckIn.shared.open(kind: .woke, card: LullIslandCore.wakeSize(c), calm: calm, standIn: true, content: AnyView(view),
                                       esc: { [weak self] in self?.closeWake(sound: true) }, double: {})
    guard ok else { finishWakeQueue(); laterWake(2); return }
    wakeOpen = c
    if !calm { playOpen() }
    send2("shown|\(c.id)")
    masterLog("Master lullaby: wake card shown")
  }
  /** Escape or Close: back into the island with the bounce and the sound. `sound` false: it steps aside for the chooser. */
  func closeWake(sound: Bool) {
    guard let c = wakeOpen else { return }
    wakeOpen = nil
    wakeDone.insert(c.id)
    if wakeWant?.id == c.id { wakeWant = nil }
    send2("closed|\(c.id)")
    masterLog("Master lullaby: wake card closed")
    IslandCheckIn.shared.close(sound: sound) { [weak self] in self?.finishWakeQueue() }
  }
  private func send2(_ id: String) { Island.shared.onAction?("lullWoke", id) }
  private func finishWakeQueue() { if let q = wakeQueue { wakeQueue = nil; IslandQueue.shared.finish(q) } }

  /** 1Password or Signal came to the front: the chooser goes at once and counts as cancelled (nothing changes); the wake card
   *  goes at once and comes back once they leave. Called before the stage hides itself (IslandProgress.protectedChanged). */
  func protectedChanged() {
    if Protected.front {
      waiting?.cancel(); waiting = nil
      if isOpen {
        cancelHold()
        isOpen = false; card = nil; cardSession = nil
        IslandCheckIn.shared.hideNow()
        send("cancel")
        masterLog("Master lullaby: chooser gone at once (1Password or Signal in front)")
      }
      if let c = wakeOpen {
        IslandCheckIn.shared.hideNow()
        wakeOpen = nil; wakeWant = c
        finishWakeQueue()
      }
    } else if wakeWant != nil, wakeOpen == nil {
      laterWake(0.6)
    }
  }
}
