import SwiftUI

// Master 1.90 Timeline widgets: the two cards' drawing, SwiftUI only (no window, no clock, no sound), so the offline frame proof
// (tests/timeline-card-frames.sh) draws the very views Master shows. The Island reminder's card (TimelineReminder.swift puts it on the
// check-in stage, IslandCheckIn.swift) and the Keep on desktop card (TimelineDesk.swift puts it in its own panel). Every word is
// the page's, laid out by TlwCore (TimelineReminderCore.swift); the only words of the Mac's own are the desktop card's Hide from
// desktop and Move {title} (accessibility and tooltip).

final class TlwCardModel: ObservableObject {
  @Published var breathe = false
}

extension Color {
  /** "#RRGGBB" (already checked by TlwCore), else a soft gold. */
  init(tlwHex s: String) {
    var v: UInt64 = 0
    let ok = s.count == 7 && Scanner(string: String(s.dropFirst())).scanHexInt64(&v)
    let n = ok ? v : 0xE8C468
    self.init(red: Double((n >> 16) & 0xFF) / 255, green: Double((n >> 8) & 0xFF) / 255, blue: Double(n & 0xFF) / 255)
  }
}

/** The progress ring with the timelines' hourglass, in the timeline's colour. */
struct TlwRing: View {
  var colour: Color
  var progress: Double?
  var size: CGFloat
  var glow: Double
  var body: some View {
    ZStack {
      Circle().stroke(colour.opacity(0.2), lineWidth: size * 0.065)
      if let p = progress {
        Circle().trim(from: 0, to: CGFloat(max(0.02, p)))
          .stroke(colour, style: StrokeStyle(lineWidth: size * 0.065, lineCap: .round))
          .rotationEffect(.degrees(-90))
      }
      Image(systemName: "hourglass").font(.system(size: size * 0.32, weight: .semibold)).foregroundColor(colour)
    }
    .frame(width: size, height: size)
    .shadow(color: colour.opacity(glow), radius: size * 0.18)
  }
}

/** The card's words, laid out by TlwCore.layout (sizes shrink before anything is cut; one line each, never wrapped). */
struct TlwCardView: View {
  var item: TlwCore.Item
  var layout: TlwCore.Layout
  @ObservedObject var m: TlwCardModel
  var tap: () -> Void
  var body: some View {
    let c = Color(tlwHex: item.colour), w = item.words
    HStack(alignment: .center, spacing: layout.gap) {
      TlwRing(colour: c, progress: item.progress, size: layout.ring, glow: m.breathe ? 0.55 : 0.25)
      VStack(alignment: .leading, spacing: 2) {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
          Text(w.big).font(.system(size: layout.big, weight: .heavy)).monospacedDigit().foregroundColor(.white)
          if !w.unit.isEmpty { Text(w.unit).font(.system(size: layout.unit, weight: .bold)).foregroundColor(.white) }
        }
        .lineLimit(1)
        .scaleEffect(m.breathe ? TlwCore.breatheScale : 1, anchor: .leading)
        if !w.line.isEmpty {
          Text(w.line).font(.system(size: layout.line, weight: .semibold)).foregroundColor(Color(white: 0.86)).lineLimit(1).truncationMode(.tail)
        }
        if !w.more.isEmpty {
          Text(w.more).font(.system(size: layout.more, weight: .bold)).foregroundColor(c).lineLimit(1).truncationMode(.tail)
        }
      }
      .frame(width: layout.textWidth, alignment: .leading)
    }
    .padding(.horizontal, layout.pad)
    .frame(width: layout.size.width, height: layout.size.height, alignment: .leading)
    .contentShape(Rectangle())
    .onTapGesture(perform: tap)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(w.say)
    .accessibilityAddTraits(.isButton)
  }
}

final class TlwDeskModel: ObservableObject {
  @Published var card: TlwCore.DeskCard
  @Published var hover = false
  init(_ c: TlwCore.DeskCard) { card = c }
}

struct TlwDeskView: View {
  @ObservedObject var m: TlwDeskModel
  var drag: (Bool) -> Void
  var hide: () -> Void
  var body: some View {
    let c = m.card, col = Color(tlwHex: c.colour)
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 8) {
        ZStack {
          Circle().fill(col.opacity(0.22))
          Image(systemName: "hourglass").font(.system(size: 11, weight: .semibold)).foregroundColor(col)
        }
        .frame(width: 24, height: 24)
        if !c.kind.isEmpty { Text(c.kind.uppercased()).font(.system(size: 10.5, weight: .heavy)).kerning(0.6).foregroundColor(col).lineLimit(1) }
        Spacer(minLength: 4)
        Image(systemName: "arrow.up.and.down.and.arrow.left.and.right").font(.system(size: 10, weight: .bold)).foregroundColor(Color(white: 0.75))
          .frame(width: 24, height: 24).background(Circle().fill(Color.white.opacity(0.1)))
          .opacity(m.hover ? 1 : 0)
          .accessibilityLabel("Move \(c.title)")
        Button(action: hide) {
          Image(systemName: "display").font(.system(size: 10.5, weight: .bold)).foregroundColor(.black)
            .frame(width: 24, height: 24).background(Circle().fill(col))
        }
        .buttonStyle(.plain)
        .opacity(m.hover ? 1 : 0)
        .help("Hide from desktop")
        .accessibilityLabel("Hide from desktop")
      }
      Text(c.title).font(.system(size: 13.5, weight: .semibold)).foregroundColor(.white).lineLimit(1).truncationMode(.tail).padding(.top, 8)
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Text(c.big).font(.system(size: 34, weight: .heavy)).monospacedDigit().foregroundColor(.white)
        if !c.unit.isEmpty { Text(c.unit).font(.system(size: 15, weight: .bold)).foregroundColor(Color(white: 0.78)) }
      }
      .lineLimit(1).padding(.top, 1)
      if !c.more.isEmpty {
        HStack(spacing: 5) {
          ForEach(Array(c.more.components(separatedBy: ", ").prefix(3).enumerated()), id: \.offset) { _, s in
            Text(s).font(.system(size: 11, weight: .bold)).foregroundColor(col).lineLimit(1)
              .padding(.horizontal, 7).padding(.vertical, 2).background(Capsule().fill(col.opacity(0.16)))
          }
        }
      }
      Spacer(minLength: 6)
      GeometryReader { g in
        ZStack(alignment: .leading) {
          Capsule().fill(Color.white.opacity(0.1))
          if let p = c.progress { Capsule().fill(col).frame(width: max(4, g.size.width * CGFloat(p))) }
        }
      }
      .frame(height: 4)
      HStack(spacing: 4) {
        Text(c.date).font(.system(size: 11, weight: .medium)).foregroundColor(Color(white: 0.6)).lineLimit(1)
        Spacer(minLength: 4)
        if !c.rem.isEmpty {
          Image(systemName: "bell.fill").font(.system(size: 8.5, weight: .bold)).foregroundColor(col)
          Text(c.rem).font(.system(size: 11, weight: .bold)).foregroundColor(col).lineLimit(1)
        }
      }
      .padding(.top, 7)
    }
    .padding(14)
    .frame(width: TlwCore.deskSize.width, height: TlwCore.deskSize.height, alignment: .topLeading)
    .background(
      RoundedRectangle(cornerRadius: 18, style: .continuous)
        .fill(LinearGradient(colors: [col.opacity(0.2), Color(white: 0.07).opacity(0.94)], startPoint: .topLeading, endPoint: .bottomTrailing))
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Color.black.opacity(0.72)))
    )
    .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(col.opacity(0.4), lineWidth: 1))
    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    .contentShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    .gesture(DragGesture(minimumDistance: 2, coordinateSpace: .global).onChanged { _ in drag(false) }.onEnded { _ in drag(true) })
    .accessibilityElement(children: .contain)
    .accessibilityLabel(c.title)
    .environment(\.colorScheme, .dark)
  }
}
