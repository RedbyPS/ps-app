import SwiftUI

// Master 1.89 the restart notice's face (RestartNotice.swift opens it out of the island on the 1.87 check-in stage, in the same
// card style as the Sleep chooser and the wake card). Three things: what happened ("Master restarted your Mac after X of it
// being locked" and when), the timer with one press to make it longer (the same lengths and limits as Security), and Close.
// Nothing here knows the app: it draws what RestartNoticeModel holds and calls back, so tests/restart-notice-frames.sh draws
// these very views offscreen. Every move inside the card (the length changing, the line under it, the tick drawing in) is a
// pure function of one number (RestartNoticeCore.swap, tickDrawn), which the live card runs on a spring and the frame proofs
// step by hand. Every piece sits at a fixed place (Layout), so a change of the length or of the line under it can only ever
// touch its own strip of the card.

final class RestartNoticeModel: ObservableObject {
  @Published var line = ""
  @Published var when = ""
  /// The length shown: `valueFrom` leaves and `valueTo` comes in as valueT goes 0 to 1 (at rest 1, only `valueTo` shows).
  @Published var valueFrom = ""
  @Published var valueTo = ""
  @Published var valueUp = true
  @Published var valueT: Double = 1
  /// The line under the timer, changing the same way.
  @Published var statusFrom = RestartNoticeCore.Status.hint
  @Published var statusTo = RestartNoticeCore.Status.hint
  @Published var statusT: Double = 1
  @Published var canLonger = true
  @Published var canShorter = false
  /// Reduce motion: the words change in place, nothing slides.
  @Published var calm = false
}

/// A tick's two strokes, drawn from its short arm.
struct RestartTickShape: Shape {
  func path(in r: CGRect) -> Path {
    var p = Path()
    p.move(to: CGPoint(x: r.minX + r.width * 0.06, y: r.minY + r.height * 0.56))
    p.addLine(to: CGPoint(x: r.minX + r.width * 0.38, y: r.minY + r.height * 0.88))
    p.addLine(to: CGPoint(x: r.minX + r.width * 0.96, y: r.minY + r.height * 0.16))
    return p
  }
}

/// One line of words changing into another, a pure function of t.
struct RestartSwapText: View, Animatable {
  var t: Double
  var from: String
  var to: String
  var up: Bool
  var calm: Bool
  var animatableData: Double { get { t } set { t = newValue } }
  var body: some View {
    let s = RestartNoticeCore.swap(t, up: up), k: CGFloat = calm ? 0 : 1
    ZStack(alignment: .leading) {
      word(from).opacity(s.outAlpha).offset(y: CGFloat(s.outShift) * k)
      word(to).opacity(s.inAlpha).offset(y: CGFloat(s.inShift) * k)
    }
  }
  private func word(_ s: String) -> some View {
    Text(s).font(.system(size: 19, weight: .semibold)).monospacedDigit().foregroundColor(.white).lineLimit(1).fixedSize()
  }
}

/// The line under the timer changing, with the tick drawing itself once a save is confirmed. A pure function of t.
struct RestartStatusLine: View, Animatable {
  var t: Double
  var from: RestartNoticeCore.Status
  var to: RestartNoticeCore.Status
  var calm: Bool
  var animatableData: Double { get { t } set { t = newValue } }
  var body: some View {
    let s = RestartNoticeCore.swap(t, up: true), k: CGFloat = calm ? 0 : 1
    ZStack(alignment: .leading) {
      row(from, drawn: 1).opacity(s.outAlpha).offset(y: CGFloat(s.outShift) * k)
      row(to, drawn: RestartNoticeCore.tickDrawn(t)).opacity(s.inAlpha).offset(y: CGFloat(s.inShift) * k)
    }
  }
  private func row(_ st: RestartNoticeCore.Status, drawn: Double) -> some View {
    HStack(spacing: 7) {
      if st.good {
        ZStack {
          Circle().fill(RestartNoticeView.green.opacity(0.18))
          RestartTickShape().trim(from: 0, to: CGFloat(drawn))
            .stroke(RestartNoticeView.green, style: StrokeStyle(lineWidth: 1.8, lineCap: .round, lineJoin: .round))
            .frame(width: 8, height: 7)
        }
        .frame(width: 16, height: 16)
      } else if st.warn {
        Image(systemName: "exclamationmark.circle.fill").font(.system(size: 13, weight: .semibold)).foregroundColor(RestartNoticeView.amber)
          .frame(width: 16, height: 16)
      } else if st.lock {
        Image(systemName: "lock.fill").font(.system(size: 11, weight: .semibold)).foregroundColor(Color(white: 0.6))
          .frame(width: 16, height: 16)
      }
      Text(st.text).font(.system(size: 12.5, weight: .medium)).monospacedDigit()
        .foregroundColor(st.good ? Color(white: 0.9) : st.warn ? Color(white: 0.82) : Color(white: 0.58))
        .lineLimit(1).minimumScaleFactor(0.85)
    }
  }
}

/// Close: the island cards' quiet outlined pill (the look of the wake card's Close), with truly round ends and its outline
/// drawn inside its own bounds, so it is whole and even at every size.
struct RestartClosePill: View {
  var title: String
  var action: () -> Void
  var body: some View {
    Button(action: action) {
      Text(title).font(.system(size: 12.5, weight: .bold)).foregroundColor(.white).lineLimit(1)
        .padding(.horizontal, 16).frame(height: RestartNoticeView.Layout.footer.height)
        .background(Capsule(style: .circular).strokeBorder(Color.white.opacity(0.35), lineWidth: 1))
        .contentShape(Capsule(style: .circular))
    }
    .buttonStyle(RestartStepStyle())
  }
}

/// The buttons' press: a soft squeeze. The minus and the plus are dimmed when there is nowhere further to go.
struct RestartStepStyle: ButtonStyle {
  func makeBody(configuration c: Configuration) -> some View {
    c.label.scaleEffect(c.isPressed ? 0.9 : 1).opacity(c.isPressed ? 0.8 : 1).animation(.easeOut(duration: 0.12), value: c.isPressed)
  }
}

struct RestartNoticeView: View {
  @ObservedObject var m: RestartNoticeModel
  var longer: () -> Void
  var shorter: () -> Void
  var close: () -> Void
  /// A calm warm amber for what happened (the restart helper's own colour on the Sleep chooser), green for a confirmed save.
  static let amber = Color(red: 1, green: 0.74, blue: 0.36)
  static let green = Color(red: 0.42, green: 0.9, blue: 0.62)

  /// Where each piece sits in the card (top left origin, points). The frame proofs hold every change to these strips.
  enum Layout {
    static let card = RestartNoticeCore.cardSize
    static let side: CGFloat = 22
    static let inner = card.width - side * 2
    static let header = CGRect(x: side, y: 20, width: inner, height: 62)
    static let timer = CGRect(x: side, y: 94, width: inner, height: 62)
    static let status = CGRect(x: side, y: 166, width: inner, height: 20)
    static let footer = CGRect(x: side, y: card.height - 18 - 31, width: inner, height: 31)
    /// The length's own strip inside the timer box (its words, with room for their slide).
    static let value = CGRect(x: side + 14, y: timer.minY + 27, width: 230, height: 30)
    /// The minus and the plus, at the right of the timer box.
    static let stepSize: CGFloat = 34, stepGap: CGFloat = 10
    static let steps = CGRect(x: timer.maxX - 14 - stepSize * 2 - stepGap, y: timer.midY - stepSize / 2, width: stepSize * 2 + stepGap, height: stepSize)
    /// How far the words of a strip may reach outside it while they slide.
    static let slide = CGFloat(RestartNoticeCore.swapTravel) + 2
  }

  var body: some View {
    ZStack(alignment: .topLeading) {
      header.frame(width: Layout.header.width, height: Layout.header.height, alignment: .topLeading)
        .offset(x: Layout.header.minX, y: Layout.header.minY)
      timer.frame(width: Layout.timer.width, height: Layout.timer.height)
        .offset(x: Layout.timer.minX, y: Layout.timer.minY)
      RestartStatusLine(t: m.statusT, from: m.statusFrom, to: m.statusTo, calm: m.calm)
        .frame(width: Layout.status.width, height: Layout.status.height, alignment: .leading)
        .offset(x: Layout.status.minX, y: Layout.status.minY)
      RestartClosePill(title: RestartNoticeCore.closeTitle, action: close)
        .frame(width: Layout.footer.width, height: Layout.footer.height, alignment: .trailing)
        .offset(x: Layout.footer.minX, y: Layout.footer.minY)
    }
    .frame(width: Layout.card.width, height: Layout.card.height, alignment: .topLeading)
  }

  private var header: some View {
    HStack(alignment: .top, spacing: 13) {
      ZStack {
        Circle().fill(Self.amber.opacity(0.13))
        Circle().strokeBorder(Self.amber.opacity(0.3), lineWidth: 1)
        Image(systemName: "arrow.clockwise").font(.system(size: 17, weight: .semibold)).foregroundColor(Self.amber)
      }
      .frame(width: 40, height: 40)
      VStack(alignment: .leading, spacing: 5) {
        Text(m.line).font(.system(size: 16, weight: .semibold)).foregroundColor(.white)
          .lineLimit(2).minimumScaleFactor(0.8).fixedSize(horizontal: false, vertical: true)
        Text(m.when).font(.system(size: 13, weight: .medium)).monospacedDigit().foregroundColor(Color(white: 0.62)).lineLimit(1)
      }
      Spacer(minLength: 0)
    }
  }

  private var timer: some View {
    ZStack(alignment: .topLeading) {
      RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white.opacity(0.06))
      RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.white.opacity(0.09), lineWidth: 1)
      Text(RestartNoticeCore.timerLabel).font(.system(size: 11.5, weight: .semibold)).foregroundColor(Color(white: 0.55)).lineLimit(1)
        .offset(x: 14, y: 10)
      RestartSwapText(t: m.valueT, from: m.valueFrom, to: m.valueTo, up: m.valueUp, calm: m.calm)
        .frame(width: Layout.value.width, height: Layout.value.height, alignment: .leading)
        .offset(x: Layout.value.minX - Layout.timer.minX, y: Layout.value.minY - Layout.timer.minY)
      HStack(spacing: Layout.stepGap) {
        step("minus", on: m.canShorter, primary: false, help: RestartNoticeCore.shorterHelp, action: shorter)
        step("plus", on: m.canLonger, primary: true, help: RestartNoticeCore.longerHelp, action: longer)
      }
      .frame(width: Layout.steps.width, height: Layout.steps.height)
      .offset(x: Layout.steps.minX - Layout.timer.minX, y: Layout.steps.minY - Layout.timer.minY)
    }
  }
  private func step(_ icon: String, on: Bool, primary: Bool, help: String, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      ZStack {
        Circle().fill(primary ? Color.white : Color.white.opacity(0.1))
        if !primary { Circle().strokeBorder(Color.white.opacity(0.22), lineWidth: 1) }
        Image(systemName: icon).font(.system(size: 13, weight: .bold)).foregroundColor(primary ? .black : .white)
      }
      .frame(width: Layout.stepSize, height: Layout.stepSize)
      .contentShape(Circle())
      .opacity(on ? 1 : 0.28)
      .animation(.easeOut(duration: 0.18), value: on)   // it wakes softly when there is somewhere to go
    }
    .buttonStyle(RestartStepStyle()).disabled(!on).help(help).accessibilityLabel(help)
  }
}
