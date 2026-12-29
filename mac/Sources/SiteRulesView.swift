import SwiftUI

// 2.00 website rules: how the card looks and moves (the film of 24 Dec 2026, preview-mac/public/site.js, the same springs and sizes). The
// island breathes in, drops and widens; while it opens the time runs up from nothing to now and a red line goes round its edge once. The
// button becomes the box he types in, at the same place. Drawn only, nothing decided here: SiteRulesCard.swift says what to show.
// Needs no other file of the app than SiteRulesCore.swift, so tests/siterules-frames.sh draws it off screen.

final class SiteRulesModel: ObservableObject {
  enum Phase { case ask, typing, yes, bye }
  @Published var phase = Phase.ask
  @Published var name: String?                  // nil: the site's name is not shown
  @Published var offer = false
  @Published var seconds: TimeInterval = 0      // whole seconds
  @Published var draft = ""
  /// The shape: 0 the island's own size, 1 open. Height and width go on springs of their own.
  @Published var tall: CGFloat = 0
  @Published var wide: CGFloat = 0
  /// 1 while the words are in; each comes a little after the one before.
  @Published var words = false
  /// The time runs up to now while this goes from 0 to 1, and the red line goes round.
  @Published var run: Double = 0
  @Published var ring: CGFloat = 0
  @Published var ringShown = true
  @Published var short = false                  // the last sentence needs less room
  @Published var over: String?
  @Published var focus = 0
  // Where it comes from.
  @Published var closed = CGSize(width: 200, height: 37)
  /// So far down the camera reaches, or the black bar of a full screen app: nothing is written there.
  @Published var clear: CGFloat = 37
  @Published var rounded = false                // hangs free (the pill): round at the top too
  var calm = false
  var plain = false                             // "New design" off: white and pink, as the island has it there
  var press: () -> Void = {}, turnOff: () -> Void = {}, typed: (String) -> Void = { _ in }, enter: () -> Void = {}, esc: () -> Void = {}

  var ink: Color { plain ? Color(white: 0.96) : Color(red: 0.984, green: 0.961, blue: 0.957) }
  var dim: Color { plain ? Color(white: 0.72) : Color(red: 0.81, green: 0.757, blue: 0.749) }
  var line: Color { plain ? Color(red: 0.929, green: 0.31, blue: 0.529) : Color(red: 1, green: 0.29, blue: 0.24) }
  var floor: Color { plain ? .black : Color(red: 0.078, green: 0.016, blue: 0.02) }

  static let width: CGFloat = 460, body: CGFloat = 181, shortBody: CGFloat = 109
  var openH: CGFloat { clear + (short ? SiteRulesModel.shortBody : SiteRulesModel.body) }
  var size: CGSize { CGSize(width: closed.width + (SiteRulesModel.width - closed.width) * wide, height: closed.height + (openH - closed.height) * tall) }
  var radius: CGFloat { let c = min(18, closed.height / 2); return c + (34 - c) * max(0, min(1, tall)) }
  /// Room for the spring that goes past its end, and for the shadow.
  static let pad: CGFloat = 40
  var window: CGSize { CGSize(width: max(SiteRulesModel.width, closed.width) + 2 * SiteRulesModel.pad, height: clear + SiteRulesModel.body + 2 * SiteRulesModel.pad) }
}

/// The island's outline: flat where it hangs from the top, round below. `open`: without the top edge, for the red line.
struct SiteRulesShape: Shape {
  var radius: CGFloat, rounded: Bool, open = false
  var animatableData: CGFloat { get { radius } set { radius = newValue } }
  func path(in r: CGRect) -> Path {
    let b = max(0, min(radius, min(r.width, r.height) / 2)), t = rounded ? b : 0
    var p = Path()
    p.move(to: CGPoint(x: r.minX + t, y: r.minY))
    if t > 0 { p.addArc(center: CGPoint(x: r.minX + t, y: r.minY + t), radius: t, startAngle: .degrees(270), endAngle: .degrees(180), clockwise: true) }
    p.addLine(to: CGPoint(x: r.minX, y: r.maxY - b))
    p.addArc(center: CGPoint(x: r.minX + b, y: r.maxY - b), radius: b, startAngle: .degrees(180), endAngle: .degrees(90), clockwise: true)
    p.addLine(to: CGPoint(x: r.maxX - b, y: r.maxY))
    p.addArc(center: CGPoint(x: r.maxX - b, y: r.maxY - b), radius: b, startAngle: .degrees(90), endAngle: .degrees(0), clockwise: true)
    p.addLine(to: CGPoint(x: r.maxX, y: r.minY + t))
    if t > 0 { p.addArc(center: CGPoint(x: r.maxX - t, y: r.minY + t), radius: t, startAngle: .degrees(0), endAngle: .degrees(270), clockwise: true) }
    if !open || rounded { p.closeSubpath() }
    return p
  }
}

/// "10 minutes 2 seconds". Every digit has a place of its own, all equally wide; a place opens or closes softly, from the middle of the line,
/// only when the number of digits changes. In between only the digit itself rolls. While it runs up to now, each number already has as many
/// digits as it ends with.
struct SiteRulesTime: View, Animatable {
  var seconds: TimeInterval
  var run: Double
  var calm: Bool
  var ink: Color
  var animatableData: Double { get { run } set { run = newValue } }

  /// The digits of one number from the right, nil where there is no place.
  static func digits(_ n: Int, places: Int, zeros: Bool) -> [Int?] {
    var out: [Int?] = [], x = n
    for i in 0..<max(places, 1) { out.append(i == 0 || x > 0 || zeros ? x % 10 : nil); x /= 10 }
    return out
  }
  var body: some View {
    let running = run < 1 && !calm, end = SiteRulesWords.parts(seconds), now = running ? seconds * run : seconds
    // The parts of the end, also while it runs: an hour is there from the start then.
    let s = Int(now), nums = end.count == 3 ? [s / 3600, s / 60 % 60, s % 60] : [s / 60, s % 60]
    let size: CGFloat = end.count == 3 ? 27 : 36, h = size * 4 / 3
    HStack(spacing: 0) {
      ForEach(Array(end.enumerated()), id: \.element.unit) { i, p in
        let last = i == end.count - 1, places = max(2, String(p.n).count), fill = last ? 2 : String(p.n).count
        let d = SiteRulesTime.digits(nums[i], places: places, zeros: false), full = SiteRulesTime.digits(nums[i], places: places, zeros: true)
        ForEach(Array((0..<places).reversed()), id: \.self) { j in
          SiteRulesDigit(n: running && j < fill ? full[j] : d[j], w: size * 0.61, h: h, roll: !running && !calm)
        }
        // At the end of the line the s keeps its room, so 1 second and 2 seconds stand at the same place. In the middle that would be a hole.
        (nums[i] == 1 && !last ? Text(p.unit) : Text(p.unit) + Text("s").foregroundColor(nums[i] == 1 ? .clear : ink)).padding(.leading, size * 0.24).padding(.trailing, last ? 0 : size * 0.24)
      }
    }
    .font(.system(size: size, weight: .bold)).foregroundColor(ink).lineLimit(1).fixedSize().frame(height: h)
  }
}
struct SiteRulesDigit: View {
  let n: Int?
  let w: CGFloat, h: CGFloat, roll: Bool
  var body: some View {
    ZStack {
      if let n {
        Text(String(n)).monospacedDigit().fixedSize().id(n)
          .transition(.asymmetric(insertion: .offset(y: h * 0.62).combined(with: .opacity), removal: .offset(y: -h * 0.62).combined(with: .opacity)))
      }
    }
    .frame(width: n == nil ? 0 : w, height: h).clipped()
    .animation(roll ? .easeInOut(duration: 0.28) : nil, value: n)
  }
}

/// The box itself: an AppKit field nobody sees, for the keyboard. The letters are drawn above it, each comes with a small jump.
struct SiteRulesField: NSViewRepresentable {
  @ObservedObject var m: SiteRulesModel
  func makeNSView(context: Context) -> NSTextField {
    let f = NSTextField()
    f.isBordered = false; f.drawsBackground = false; f.focusRingType = .none; f.textColor = .clear
    f.cell?.usesSingleLineMode = true; f.cell?.isScrollable = true
    f.delegate = context.coordinator
    f.setAccessibilityLabel(SiteRulesWords.hint)
    return f
  }
  func updateNSView(_ f: NSTextField, context: Context) {
    if f.stringValue != m.draft { f.stringValue = m.draft }
    guard context.coordinator.focus != m.focus else { return }
    context.coordinator.focus = m.focus
    DispatchQueue.main.async {
      guard let w = f.window, w.canBecomeKey else { return }
      w.makeFirstResponder(f)
      (f.currentEditor() as? NSTextView)?.insertionPointColor = .clear
    }
  }
  func makeCoordinator() -> Coord { Coord(m) }
  final class Coord: NSObject, NSTextFieldDelegate {
    let m: SiteRulesModel
    var focus = 0
    init(_ m: SiteRulesModel) { self.m = m }
    func controlTextDidChange(_ n: Notification) { if let f = n.object as? NSTextField { m.typed(f.stringValue); if f.stringValue != m.draft { f.stringValue = m.draft } } }
    func control(_ c: NSControl, textView: NSTextView, doCommandBy sel: Selector) -> Bool {
      if sel == #selector(NSResponder.insertNewline(_:)) { m.enter(); return true }
      if sel == #selector(NSResponder.cancelOperation(_:)) { m.esc(); return true }
      if sel == #selector(NSResponder.insertTab(_:)) || sel == #selector(NSResponder.insertBacktab(_:)) { return true }   // the keyboard stays in the box
      return false
    }
  }
}

struct SiteRulesView: View {
  @ObservedObject var m: SiteRulesModel
  private func come(_ after: Double) -> Animation { m.words ? (m.calm ? .easeOut(duration: 0.15) : .timingCurve(0.215, 0.61, 0.355, 1, duration: 0.38).delay(after)) : .easeOut(duration: 0.12) }

  var body: some View {
    let s = m.size
    ZStack(alignment: .top) {
      Color.clear
      ZStack(alignment: .top) {
        SiteRulesShape(radius: m.radius, rounded: m.rounded).fill(Color.black)
          .shadow(color: .black.opacity(0.35 * Double(max(0, min(1, m.tall)))), radius: 14, y: 6)
        inside.frame(width: SiteRulesModel.width, height: m.clear + SiteRulesModel.body, alignment: .top)
          .frame(width: s.width, height: s.height, alignment: .top)
          .clipShape(SiteRulesShape(radius: m.radius, rounded: m.rounded))
        SiteRulesShape(radius: m.radius, rounded: m.rounded, open: true).trim(from: 0, to: m.ring)
          .stroke(m.line, style: StrokeStyle(lineWidth: 3, lineCap: .round))
          .opacity(m.ringShown && !m.calm && m.ring > 0 ? 1 : 0)
      }
      .frame(width: s.width, height: s.height)
    }
    .frame(width: m.window.width, height: m.window.height, alignment: .top)
    .environment(\.colorScheme, .dark)
  }

  private var inside: some View {
    ZStack(alignment: .top) {
      VStack(spacing: 0) {
        Text(SiteRulesWords.say(m.name)).font(.system(size: 17, weight: .semibold)).foregroundColor(m.dim).lineLimit(1).truncationMode(.middle).padding(.horizontal, 24).frame(height: 22)
          .offset(y: m.words || m.calm ? 0 : -10).opacity(m.words ? 1 : 0).animation(come(0.08), value: m.words)
        SiteRulesTime(seconds: m.seconds, run: m.run, calm: m.calm, ink: m.ink).frame(height: 48).padding(.top, 4)
          .scaleEffect(m.words || m.calm ? 1 : 0.72).offset(y: m.words || m.calm ? 0 : -16)
          .animation(m.words && !m.calm ? .spring(response: 0.46, dampingFraction: 0.6).delay(0.05) : .easeOut(duration: 0.12), value: m.words)
          .opacity(m.words ? 1 : 0).animation(come(0.05), value: m.words)
        buttons.frame(height: 46).padding(.top, 20)
          .offset(y: m.words || m.calm ? 0 : 14).opacity(m.words ? 1 : 0).animation(come(0.22), value: m.words)
      }
      .padding(.top, m.clear + 17)
      .opacity(m.phase == .bye ? 0 : 1)
      VStack(spacing: 8) {
        Text(SiteRulesWords.offTitle).font(.system(size: 24, weight: .bold)).foregroundColor(m.ink)
        Text(SiteRulesWords.offLine).font(.system(size: 17, weight: .semibold)).foregroundColor(m.dim)
      }
      .lineLimit(1).padding(.top, m.clear + 22)
      .opacity(m.phase == .bye && m.words ? 1 : 0).offset(y: m.phase == .bye || m.calm ? 0 : 8)
      .accessibilityHidden(m.phase != .bye)
    }
    .accessibilityElement(children: .contain)
  }

  private var buttons: some View {
    let ask = m.phase == .ask, two = ask && m.offer
    return HStack(spacing: 12) {
      Button(action: { if ask { m.press() } }) {
        ZStack {
          RoundedRectangle(cornerRadius: 14, style: .continuous).fill(m.ink.opacity(ask || m.phase == .yes ? (m.over == "ack" && ask ? 0.88 : 1) : 0.1))
          RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(m.ink.opacity(m.phase == .typing ? 0.75 : 0), lineWidth: 2)
          Text(SiteRulesWords.ack).font(.system(size: 17, weight: .semibold)).foregroundColor(m.floor).opacity(ask ? 1 : 0)
          Text(SiteRulesWords.hint).font(.system(size: 17, weight: .semibold)).foregroundColor(m.ink).opacity(m.phase == .typing && m.draft.isEmpty ? 0.72 : 0)
          letters.foregroundColor(m.phase == .yes ? m.floor : m.ink)
          if m.phase == .typing { SiteRulesField(m: m).padding(.horizontal, 14).padding(.top, 14).opacity(0.02) }
        }
        .frame(width: ask ? 204 : 250, height: 46).contentShape(Rectangle())
      }
      .buttonStyle(SiteRulesPress())
      .onHover { h in m.over = h ? "ack" : (m.over == "ack" ? nil : m.over) }
      .accessibilityLabel(ask ? SiteRulesWords.ack : SiteRulesWords.hint)
      if two {
        Button(action: m.turnOff) {
          Text(SiteRulesWords.turnOff).font(.system(size: 17, weight: .semibold)).foregroundColor(m.ink).frame(width: 160, height: 46)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(m.ink.opacity(m.over == "off" ? 0.2 : 0.13))).contentShape(Rectangle())
        }
        .buttonStyle(SiteRulesPress())
        .onHover { h in m.over = h ? "off" : (m.over == "off" ? nil : m.over) }
        .transition(m.calm ? .opacity : .opacity.combined(with: .offset(x: 14)))
      }
    }
  }
  private var letters: some View {
    HStack(spacing: 0) {
      ForEach(Array(m.draft.enumerated()), id: \.offset) { _, c in
        Text(String(c)).font(.system(size: 22, weight: .bold)).transition(m.calm ? .opacity : .scale(scale: 0.5).combined(with: .opacity))
      }
      if m.phase == .typing && !m.draft.isEmpty {
        TimelineView(.periodic(from: .now, by: 0.53)) { t in
          RoundedRectangle(cornerRadius: 1).fill(m.line).frame(width: 2, height: 24)
            .opacity(m.calm || Int(t.date.timeIntervalSinceReferenceDate / 0.53) % 2 == 0 ? 1 : 0)
        }
        .padding(.leading, 2)
      }
    }
    .animation(m.calm ? nil : .spring(response: 0.26, dampingFraction: 0.62), value: m.draft)
  }
}
struct SiteRulesPress: ButtonStyle {
  func makeBody(configuration c: Configuration) -> some View { c.label.scaleEffect(c.isPressed ? 0.96 : 1).animation(.easeOut(duration: 0.12), value: c.isPressed) }
}
