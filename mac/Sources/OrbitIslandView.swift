import AppKit
import SwiftUI

// The Dynamic Orb's island side, the drawing (OrbitIslandCore.swift has the numbers, OrbitIsland.swift the windows and hooks).
// Everything here is a pure picture of the values it is handed, so the frame proofs (tests/orbit-island-frames.sh) draw the
// very frames the live windows show, without a window:
//  - OrbitOrbView: the orb as the approved prototype draws it (glow, state ring, dark core, number), melting into the docked
//    blob (the number goes, the urgency dot lights up);
//  - OrbitBubbleView: the docked blob, a small bubble of the island's own colour beside it with the little orb inside;
//  - OrbitIslandFx: the island's own drawn only motion (it opens up and shows its ring for an approaching orb, squashes as
//    the orb goes in, squeezes and swells before it lets the orb go). At rest it changes nothing of the island;
//  - OrbitStageView: the still stage window's picture: the orb's copy going into the island, the bubble pulled by a drag, and
//    the settings bloom (the island's shape growing into the centred panel, the prototype's renderSP);
//  - OrbitSettingsView: the panel in the island settings style: Colours (on or off, colours, sizes) and Layout (six layouts);
//  - OrbitChatsRow and OrbitChatsList: the slim "4 chats running" row at the foot of the open island and the list it opens into.

fileprivate typealias Core = OrbitIslandCore

extension Color {
  /// "#rrggbb" (either case); a soft white when it is not a colour.
  static func orbit(_ hex: String, _ alpha: Double = 1) -> Color {
    guard let c = OrbitIslandCore.rgb(hex) else { return Color.white.opacity(0.55 * alpha) }
    return Color(red: c.r, green: c.g, blue: c.b).opacity(alpha)
  }
  static let orbitAccent = Color.orbit(OrbitIslandCore.K.accent)
}

/// A box with its own top and bottom corners (a notch island is flat on top), growing into the panel's round ones.
struct OrbitMorphShape: Shape {
  var top: CGFloat
  var bottom: CGFloat
  var animatableData: AnimatablePair<CGFloat, CGFloat> { get { AnimatablePair(top, bottom) } set { top = newValue.first; bottom = newValue.second } }
  func path(in r: CGRect) -> Path {
    let t = max(0, min(top, r.height / 2, r.width / 2)), b = max(0, min(bottom, r.height / 2, r.width / 2))
    var p = Path()
    p.move(to: CGPoint(x: r.minX + t, y: r.minY))
    p.addLine(to: CGPoint(x: r.maxX - t, y: r.minY))
    if t > 0 { p.addArc(center: CGPoint(x: r.maxX - t, y: r.minY + t), radius: t, startAngle: .degrees(-90), endAngle: .degrees(0), clockwise: false) }
    p.addLine(to: CGPoint(x: r.maxX, y: r.maxY - b))
    if b > 0 { p.addArc(center: CGPoint(x: r.maxX - b, y: r.maxY - b), radius: b, startAngle: .degrees(0), endAngle: .degrees(90), clockwise: false) }
    p.addLine(to: CGPoint(x: r.minX + b, y: r.maxY))
    if b > 0 { p.addArc(center: CGPoint(x: r.minX + b, y: r.maxY - b), radius: b, startAngle: .degrees(90), endAngle: .degrees(180), clockwise: false) }
    p.addLine(to: CGPoint(x: r.minX, y: r.minY + t))
    if t > 0 { p.addArc(center: CGPoint(x: r.minX + t, y: r.minY + t), radius: t, startAngle: .degrees(180), endAngle: .degrees(270), clockwise: false) }
    p.closeSubpath()
    return p
  }
}

/// The Dynamic Orb's mark (the prototype's icon): a dot, a dashed ring round it and a small dot on the ring.
struct OrbitGlyph: View {
  var size: CGFloat
  var color: Color = .white
  var body: some View {
    let k = size / 24
    ZStack {
      Circle().stroke(color.opacity(0.7), style: StrokeStyle(lineWidth: 1.5 * k, dash: [3 * k, 3 * k])).frame(width: 17.2 * k, height: 17.2 * k)
      Circle().fill(color).frame(width: 8.4 * k, height: 8.4 * k)
      Circle().fill(color).frame(width: 3.8 * k, height: 3.8 * k).offset(x: 8.6 * k)
    }
    .frame(width: size, height: size)
  }
}

// MARK: - the orb and the docked blob

/// How many chats are in each state (the ring's parts and the number in the middle).
struct OrbitCounts: Equatable {
  var working = 0, done = 0, need = 0
  var total: Int { working + done + need }
}
/// What the orb looks like: its colours, its chats, and the state its glow and dot follow.
struct OrbitOrbLook: Equatable {
  var palette = OrbitIslandCore.Palette()
  var counts: OrbitCounts?
  var state: OrbitIslandCore.State?
  /// The worst state: the one told, else worked out from the counts.
  var urgent: OrbitIslandCore.State? { state ?? counts.flatMap { OrbitIslandCore.worst(working: $0.working, done: $0.done, need: $0.need) } }
  var urgentColor: Color { urgent.map { Color.orbit(palette.hex($0)) } ?? Color.white.opacity(0.55) }
}

/// The orb, drawn at the prototype's 88 points and scaled to `d`. `docked` 0: the orb with its number; 1: the docked blob (the
/// number gone, the urgency dot lit, the glow strong). `pulse`: the dot's own slow beat (1 at rest).
struct OrbitOrbView: View {
  var d: CGFloat
  var docked: Double
  var look: OrbitOrbLook
  var pulse: Double = 1
  var shadow = true
  private let B: CGFloat = 88
  var body: some View {
    let k = OrbitIslandCore.clamp(docked, 0, 1)
    ZStack {
      Circle()
        .fill(RadialGradient(colors: [look.urgentColor.opacity(0.5), look.urgentColor.opacity(0)], center: .center, startRadius: 0, endRadius: B * 0.84))
        .frame(width: B * 1.68, height: B * 1.68)
        .opacity(OrbitIslandCore.lerp(0.5, 0.95, k))
      Circle()
        .fill(RadialGradient(stops: [.init(color: Color.orbit("#3B2C40"), location: 0), .init(color: Color.orbit("#17121B"), location: 0.55), .init(color: Color.orbit("#0B090D"), location: 1)],
                             center: UnitPoint(x: 0.3, y: 0.18), startRadius: 0, endRadius: 84))
        .frame(width: 70, height: 70)
        .overlay(Circle().strokeBorder(LinearGradient(colors: [Color.white.opacity(0.2), Color.white.opacity(0)], startPoint: .top, endPoint: .center), lineWidth: 1))
        .shadow(color: .black.opacity(shadow ? 0.55 : 0), radius: 14, y: 12)
      ring
      Text("\(look.counts?.total ?? 0)")
        .font(.system(size: 28, weight: .heavy)).monospacedDigit().foregroundColor(.white)
        .opacity(look.counts == nil ? 0 : 1 - OrbitIslandCore.smooth(0, 0.5, k))
      Circle().fill(look.urgentColor)
        .frame(width: 34, height: 34)
        .shadow(color: look.urgentColor.opacity(0.9), radius: 11)
        .shadow(color: look.urgentColor.opacity(0.6), radius: 6)
        .scaleEffect(pulse)
        .opacity(OrbitIslandCore.smooth(0.2, 1, k))
    }
    .frame(width: B, height: B)
    .scaleEffect(d / B)
    .frame(width: d, height: d)
  }
  /// The ring: one part for each state in use (needs you, working, done), with small gaps; one colour when the counts are not known.
  @ViewBuilder private var ring: some View {
    let line: CGFloat = 7
    if let c = look.counts, c.total > 0 {
      let parts: [(Int, String)] = [(c.need, look.palette.need), (c.working, look.palette.working), (c.done, look.palette.done)].filter { $0.0 > 0 }
      let gap = c.total > 1 && parts.count > 0 ? 3.0 : 0.0
      ZStack {
        ForEach(Array(arcs(parts, total: c.total, gap: gap).enumerated()), id: \.offset) { _, a in
          Circle().inset(by: line / 2).trim(from: a.from, to: a.to).stroke(Color.orbit(a.hex), lineWidth: line).rotationEffect(.degrees(-90))
        }
      }
      .frame(width: B, height: B)
    } else {
      Circle().inset(by: line / 2).stroke(look.urgent == nil ? Color.white.opacity(0.2) : look.urgentColor, lineWidth: line).frame(width: B, height: B)
    }
  }
  private func arcs(_ parts: [(Int, String)], total: Int, gap: Double) -> [(from: CGFloat, to: CGFloat, hex: String)] {
    var out: [(CGFloat, CGFloat, String)] = [], a = 0.0
    for (n, hex) in parts {
      let span = Double(n) / Double(total) * 360
      out.append((CGFloat((a + gap / 2) / 360), CGFloat((a + span - gap / 2) / 360), hex))
      a += span
    }
    return out
  }
}

/// The docked blob: a small bubble of the island's own colour with the little orb in it. `orb`: the orb is in it (false while its
/// copy is still flying in).
struct OrbitBubbleView: View {
  var d: CGFloat
  var fill: Color
  var look: OrbitOrbLook
  var orb = true
  var pulse: Double = 1
  var body: some View {
    ZStack {
      Circle().fill(fill)
        .overlay(Circle().strokeBorder(Color.white.opacity(0.07), lineWidth: 1))
        .shadow(color: .black.opacity(0.35), radius: 5, y: 2)
      OrbitOrbView(d: OrbitIslandCore.blobSize(bubble: d), docked: 1, look: look, pulse: pulse, shadow: false).opacity(orb ? 1 : 0)
    }
    .frame(width: d, height: d)
  }
}

/// The docked blob's own little window: the bubble, budding and breathing (OrbitIslandCore.BubbleFx), its dot beating slowly
/// (the prototype's 1.8 s dotpulse, at most 30 times a second, still with Reduce motion or in Low Power Mode).
final class OrbitBubbleModel: ObservableObject {
  @Published var d: CGFloat = 30
  @Published var fill = Color.black
  @Published var look = OrbitOrbLook()
  @Published var scale: Double = 0
  @Published var alpha: Double = 0
  /// The orb is in the bubble (false while its copy flies in, and while the stage draws the bubble pulled by a drag).
  @Published var orb = true
  @Published var drawn = true
  @Published var still = false
  /// Frame proofs: the beat at a fixed moment (seconds).
  var at: Double?
  static func beat(_ t: Double) -> Double { 0.9 + 0.1 * cos(2 * Double.pi * t / 1.8) }   // 1 down to 0.8 and back
}
struct OrbitBubbleHost: View {
  @ObservedObject var m: OrbitBubbleModel
  var body: some View {
    ZStack {
      Color.clear
      if let at = m.at { bubble(OrbitBubbleModel.beat(at)) } else {
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: m.still || m.alpha < 0.05 || !m.drawn)) { tl in
          bubble(m.still ? 1 : OrbitBubbleModel.beat(tl.date.timeIntervalSinceReferenceDate))
        }
      }
    }
    .environment(\.colorScheme, .dark)
  }
  private func bubble(_ beat: Double) -> some View {
    OrbitBubbleView(d: m.d, fill: m.fill, look: m.look, orb: m.orb, pulse: beat)
      .scaleEffect(m.scale).opacity(m.drawn ? m.alpha : 0)
      .accessibilityLabel("Dynamic Orb, tucked into the island. Click to bring it out")
  }
}
/// The bubble's clicks, straight from AppKit (a press that moves is a drag out, one that does not is a click, right click its
/// menu). Only the round bubble itself takes them; everything round it goes to whatever is behind.
final class OrbitBubbleCatcher: NSView {
  var radius: CGFloat = 16
  var onDown: ((NSPoint) -> Void)?, onMove: ((NSPoint) -> Void)?, onUp: ((NSPoint) -> Void)?, onMenu: ((NSPoint) -> Void)?
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? {
    let p = convert(point, from: superview)
    return hypot(p.x - bounds.midX, p.y - bounds.midY) <= radius ? self : nil
  }
  override func mouseDown(with e: NSEvent) { onDown?(NSEvent.mouseLocation) }
  override func mouseDragged(with e: NSEvent) { onMove?(NSEvent.mouseLocation) }
  override func mouseUp(with e: NSEvent) { onUp?(NSEvent.mouseLocation) }
  override func rightMouseDown(with e: NSEvent) { onMenu?(NSEvent.mouseLocation) }
}

// MARK: - the island's own motion

/// The island's drawn only scale, lean and drop here ring. At rest: 1, 1, 0 and 0, and the island is drawn exactly as it is.
final class OrbitIslandLook: ObservableObject {
  @Published var sx: CGFloat = 1
  @Published var sy: CGFloat = 1
  @Published var dx: CGFloat = 0
  @Published var glow: Double = 0
  func set(_ fx: OrbitIslandCore.IslandFx, calm: Bool = false) {
    let nsx = calm ? 1 : CGFloat(fx.sx), nsy = calm ? 1 : CGFloat(fx.sy), ndx = calm ? 0 : CGFloat(fx.dx), ng = fx.glow
    if nsx != sx { sx = nsx }
    if nsy != sy { sy = nsy }
    if ndx != dx { dx = ndx }
    if ng != glow { glow = ng }
  }
}
/// On the island's own shape: it scales from its top centre (joined to the notch), leans the orb's way and shows the ring that
/// says "drop it here" (the prototype's .island.receive: 4 points out, 2 wide, a soft glow, in the accent colour).
struct OrbitIslandFx<S: Shape>: ViewModifier {
  @ObservedObject var look: OrbitIslandLook
  var outline: S
  func body(content: Content) -> some View {
    content
      .overlay(
        GeometryReader { g in
          outline.stroke(Color.orbitAccent.opacity(0.85), lineWidth: CGFloat(OrbitIslandCore.K.ringWidth))
            .shadow(color: Color.orbitAccent.opacity(0.6), radius: CGFloat(OrbitIslandCore.K.ringGlow) / 2)
            .scaleEffect(x: (g.size.width + 2 * CGFloat(OrbitIslandCore.K.ringOut)) / max(1, g.size.width), y: (g.size.height + 2 * CGFloat(OrbitIslandCore.K.ringOut)) / max(1, g.size.height))
        }
        .opacity(look.glow)
        .allowsHitTesting(false)
      )
      .scaleEffect(x: look.sx, y: look.sy, anchor: .top)
      .offset(x: look.dx)
  }
}

// MARK: - the stage

/// One frame of the orb's copy going into the island (OrbitIslandCore.Absorb), in the stage's own points.
struct OrbitAbsorbFrame: Equatable {
  var orb: CGPoint
  var d: CGFloat
  var docked: Double
  var shown: Bool
  var neck: [CGPoint]
  var neckW: CGFloat
  var sparks: [OrbitIslandCore.Particle]
  init(_ a: OrbitIslandCore.Absorb, origin: CGPoint) {
    orb = CGPoint(x: a.orb.x - origin.x, y: a.orb.y - origin.y)
    d = CGFloat(a.diameter); docked = a.docked; shown = a.orbShown
    if let n = a.neck { neck = [CGPoint(x: n.from.x - origin.x, y: n.from.y - origin.y), CGPoint(x: n.to.x - origin.x, y: n.to.y - origin.y)]; neckW = CGFloat(n.width) } else { neck = []; neckW = 0 }
    sparks = a.particles.map { var p = $0; p.x -= Double(origin.x); p.y -= Double(origin.y); return p }
  }
}
/// The bubble pulled by a drag: where it rests, how far it is stretched, and its size.
struct OrbitPullFrame: Equatable {
  var rest: CGPoint
  var offset: CGSize
  var d: CGFloat
  var scale: Double
}

final class OrbitStageModel: ObservableObject {
  @Published var size = CGSize(width: 1, height: 1)
  /// The whole stage's opacity (the cross fade with the real island, and the calm fade).
  @Published var shown: Double = 0
  @Published var look = OrbitOrbLook()
  @Published var fill = Color.black
  @Published var absorb: OrbitAbsorbFrame?
  @Published var pull: OrbitPullFrame?
  /// The settings bloom: 0 the island, 1 the panel.
  @Published var settings = false
  @Published var m: Double = 0
  @Published var morph = OrbitIslandCore.Morph(island: .zero, panel: CGRect(x: 0, y: 0, width: 1, height: 1), fromTop: 0, fromBottom: 0)
  /// The dim behind the panel (off in the frame proofs' "no dim" pass).
  @Published var dims = true
  let panel = OrbitSettingsModel()
}

struct OrbitStageView: View {
  @ObservedObject var m: OrbitStageModel
  var body: some View {
    ZStack(alignment: .topLeading) {
      Color.clear
      if m.settings { OrbitBloomLayer(t: m.m, morph: m.morph, fill: m.fill, dims: m.dims, panel: m.panel) }
      if let p = m.pull { OrbitPullLayer(f: p, fill: m.fill, look: m.look) }
      if let a = m.absorb { OrbitAbsorbLayer(f: a, look: m.look) }
    }
    .frame(width: m.size.width, height: m.size.height, alignment: .topLeading)
    .opacity(m.shown)
    .environment(\.colorScheme, .dark)
  }
}

/// The orb's copy on its way in: the neck that joins it to the bubble's spot as they meet, the orb itself, and the sparks.
struct OrbitAbsorbLayer: View {
  var f: OrbitAbsorbFrame
  var look: OrbitOrbLook
  var body: some View {
    ZStack(alignment: .topLeading) {
      Color.clear
      if f.shown, f.neck.count == 2 {
        Path { p in p.move(to: f.neck[0]); p.addLine(to: f.neck[1]) }
          .stroke(Color.orbit("#0B090D"), style: StrokeStyle(lineWidth: f.neckW, lineCap: .round))
      }
      if f.shown {
        OrbitOrbView(d: f.d, docked: f.docked, look: look).position(f.orb)
      }
      Canvas { ctx, _ in
        for s in f.sparks {
          let r = CGFloat(s.radius)
          ctx.fill(Path(ellipseIn: CGRect(x: CGFloat(s.x) - r, y: CGFloat(s.y) - r, width: 2 * r, height: 2 * r)), with: .color(Color.white.opacity(s.alpha)))
        }
      }
    }
    .allowsHitTesting(false)
  }
}
/// The bubble while a drag pulls it: it stays joined to its spot by a thinning thread of the island's colour.
struct OrbitPullLayer: View {
  var f: OrbitPullFrame
  var fill: Color
  var look: OrbitOrbLook
  var body: some View {
    let at = CGPoint(x: f.rest.x + f.offset.width, y: f.rest.y + f.offset.height)
    let len = hypot(f.offset.width, f.offset.height)
    ZStack(alignment: .topLeading) {
      Color.clear
      Path { p in p.move(to: f.rest); p.addLine(to: at) }
        .stroke(fill, style: StrokeStyle(lineWidth: max(3, f.d * 0.8 * (1 - min(1, len / 60) * 0.7)), lineCap: .round))
      Circle().fill(fill).frame(width: f.d * 0.62, height: f.d * 0.62).position(f.rest)
      OrbitBubbleView(d: f.d, fill: fill, look: look).scaleEffect(f.scale).position(at)
    }
    .allowsHitTesting(false)
  }
}

/// One frame of the settings bloom, a pure function of t (the prototype's renderSP): the panel's surface and things are laid
/// out at the panel's own place and shown through one shape that grows from exactly the island's rectangle into the panel's;
/// the island's black lies over it at first, the panel's things come in over the last part, and the screen dims behind.
struct OrbitBloomLayer: View {
  var t: Double
  var morph: OrbitIslandCore.Morph
  var fill: Color
  var dims: Bool
  var panel: OrbitSettingsModel
  var body: some View {
    let f = OrbitIslandCore.morph(t, morph)
    let shape = OrbitMorphShape(top: f.top, bottom: f.bottom)
    let P = morph.panel
    ZStack(alignment: .topLeading) {
      Color.orbit("#060408").opacity(dims ? OrbitIslandCore.K.dim * f.dim : 0).allowsHitTesting(false)
      GeometryReader { g in
        ZStack(alignment: .topLeading) {
          Color.clear
          ZStack(alignment: .topLeading) {
            Color.orbit(OrbitIslandCore.K.surface, 0.98)
            OrbitSettingsView(m: panel)
              .frame(width: P.width, height: P.height)
              .overlay(RoundedRectangle(cornerRadius: CGFloat(OrbitIslandCore.K.panelRadius), style: .continuous).strokeBorder(Color.white.opacity(0.13), lineWidth: 1))
              .opacity(f.content)
              .offset(x: P.minX - f.rect.minX, y: P.minY - f.rect.minY + f.rise)
            fill.opacity(f.skin).allowsHitTesting(false)
          }
          .frame(width: f.rect.width, height: f.rect.height, alignment: .topLeading)
          .clipShape(shape)
          .compositingGroup()
          .shadow(color: .black.opacity(0.5 * f.chrome), radius: 22, y: 22 * CGFloat(f.chrome))
          .offset(x: f.rect.minX, y: f.rect.minY)
        }
        .scaleEffect(x: f.sx, y: f.sy, anchor: UnitPoint(x: f.origin.x / max(1, g.size.width), y: f.origin.y / max(1, g.size.height)))
      }
    }
  }
}

// MARK: - the settings panel (the island settings style)

final class OrbitSettingsModel: ObservableObject {
  @Published var p = OrbitIslandCore.Prefs()
  /// 0 Colours, 1 Layout.
  @Published var tab = 0
  /// The state whose custom sliders are open.
  @Published var custom: OrbitIslandCore.State?
  @Published var hue = 30.0
  @Published var lit = 55.0
  /// The previews stand still (Reduce motion, Low Power Mode, the frame proofs).
  @Published var still = false
  /// The slider whose knob is held now (its label).
  @Published var holding: String?
  /// Every change, at once.
  var changed: (OrbitIslandCore.Prefs) -> Void = { _ in }
  var close: () -> Void = {}
  var click: () -> Void = {}

  func edit(_ f: (inout OrbitIslandCore.Prefs) -> Void) {
    var q = p
    f(&q)
    q = q.checked()
    guard q != p else { return }
    p = q
    changed(q)
  }
  func pick(_ s: OrbitIslandCore.State, _ hex: String) { click(); custom = nil; edit { $0.set(s, hex) } }
  func toggleCustom(_ s: OrbitIslandCore.State) {
    click()
    if custom == s { custom = nil; return }
    let c = OrbitIslandCore.customStart(p.hex(s))
    hue = c.hue; lit = c.lit; custom = s
  }
  func slide(_ s: OrbitIslandCore.State) { edit { $0.set(s, OrbitIslandCore.hslToHex(hue, OrbitIslandCore.customSat, lit)) } }
  func reset() { click(); custom = nil; edit { $0 = $0.reset() } }
}

struct OrbitSettingsView: View {
  @ObservedObject var m: OrbitSettingsModel
  private let dim = Color.white.opacity(0.52)
  var body: some View {
    VStack(spacing: 0) {
      header
      tabs
      ScrollView(.vertical, showsIndicators: false) {
        Group { if m.tab == 0 { OrbitLookPane(m: m) } else { OrbitLayoutPane(m: m) } }
          .padding(.horizontal, 20).padding(.top, 6).padding(.bottom, 16)
      }
      footer
    }
    .font(.system(size: 13))
    .foregroundColor(.white)
  }
  private var header: some View {
    HStack(spacing: 12) {
      OrbitGlyph(size: 20).frame(width: 34, height: 34)
        .background(RoundedRectangle(cornerRadius: 11, style: .continuous).fill(Color.orbitAccent.opacity(0.3)))
      VStack(alignment: .leading, spacing: 0) {
        Text("Dynamic Orb").font(.system(size: 19, weight: .heavy)).lineLimit(1)
        Text("Every change shows on the circle right away").font(.system(size: 11.5, weight: .medium)).foregroundColor(dim).lineLimit(1)
      }
      Spacer(minLength: 8)
      Button(action: { m.close() }) {
        Image(systemName: "xmark").font(.system(size: 11, weight: .bold)).foregroundColor(.white)
          .frame(width: 30, height: 30).background(Circle().fill(Color.white.opacity(0.08))).contentShape(Circle())
      }
      .buttonStyle(.plain).accessibilityLabel("Close settings")
    }
    .padding(.leading, 20).padding(.trailing, 18).padding(.top, 18).padding(.bottom, 10)
  }
  private var tabs: some View {
    HStack(spacing: 2) {
      tab("Colours", 0)
      tab("Layout", 1)
    }
    .padding(3)
    .background(RoundedRectangle(cornerRadius: 11, style: .continuous).fill(Color.white.opacity(0.06)))
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.horizontal, 20).padding(.bottom, 8)
  }
  private func tab(_ s: String, _ i: Int) -> some View {
    Button(action: { if m.tab != i { m.click(); m.custom = nil; m.tab = i } }) {
      Text(s).font(.system(size: 12.5, weight: .bold)).foregroundColor(m.tab == i ? .white : Color.white.opacity(0.58)).lineLimit(1)
        .padding(.horizontal, 16).frame(height: 28)
        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Color.white.opacity(m.tab == i ? 0.14 : 0)))
        .overlay(RoundedRectangle(cornerRadius: 7.5).inset(by: 0.5).stroke(Color.white.opacity(m.tab == i ? 0.12 : 0), style: StrokeStyle(lineWidth: 1, lineJoin: .round)))
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain).accessibilityAddTraits(m.tab == i ? .isSelected : [])
  }
  private var footer: some View {
    HStack(spacing: 10) {
      Button(action: { m.reset() }) {
        Text("Reset to defaults").font(.system(size: 12.5, weight: .semibold)).foregroundColor(.white).lineLimit(1)
          .padding(.horizontal, 13).frame(height: 30)
          .background(RoundedRectangle(cornerRadius: 15).fill(Color.white.opacity(0.05)))
          .overlay(RoundedRectangle(cornerRadius: 14.5).inset(by: 0.5).stroke(Color.white.opacity(0.16), style: StrokeStyle(lineWidth: 1, lineJoin: .round))).contentShape(Capsule())
      }.buttonStyle(.plain)
      Spacer()
      Button(action: { m.close() }) {
        Text("Done").font(.system(size: 13, weight: .bold)).foregroundColor(.white).lineLimit(1)
          .padding(.horizontal, 15).frame(height: 30).background(Capsule().fill(Color.orbitAccent)).contentShape(Capsule())
      }.buttonStyle(.plain)
    }
    .padding(.horizontal, 20).padding(.top, 12).padding(.bottom, 16)
    .overlay(alignment: .top) { Color.white.opacity(0.07).frame(height: 1) }
  }
}

/// One calm card of the panel (the island settings rows: a soft edge, a faint fill, room to breathe).
struct OrbitCard<V: View>: View {
  var title: String?
  var line: String?
  @ViewBuilder var content: () -> V
  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if let title {
        VStack(alignment: .leading, spacing: 1) {
          Text(title).font(.system(size: 13.5, weight: .heavy))
          if let line { Text(line).font(.system(size: 11.5, weight: .medium)).foregroundColor(Color.white.opacity(0.5)) }
        }
        .padding(.bottom, 4)
      }
      content()
    }
    .padding(14)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white.opacity(0.04)))
    .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.white.opacity(0.09), lineWidth: 1))
  }
}

struct OrbitLookPane: View {
  @ObservedObject var m: OrbitSettingsModel
  var body: some View {
    VStack(spacing: 12) {
      Button(action: { m.click(); m.edit { $0.enabled.toggle() } }) {
        HStack(spacing: 11) {
          VStack(alignment: .leading, spacing: 1) {
            Text("Dynamic Orb").font(.system(size: 13, weight: .bold))
            Text("Shows once two chats are running").font(.system(size: 11.5, weight: .medium)).foregroundColor(Color.white.opacity(0.5))
          }
          Spacer(minLength: 8)
          OrbitSwitch(on: m.p.enabled)
        }
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Color.white.opacity(0.04)))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.white.opacity(0.09), lineWidth: 1))
        .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Dynamic Orb").accessibilityValue(m.p.enabled ? "On" : "Off")
      OrbitCard(title: "Colours", line: "One for each state a chat can be in") {
        ForEach(OrbitIslandCore.State.allCases, id: \.rawValue) { s in OrbitColourRow(m: m, s: s) }
      }
      OrbitCard(title: "Size", line: "How big the circle is and how far the chats sit from it") {
        sizeRow("Circle size", m.p.size, OrbitIslandCore.sizeRange) { v in m.edit { $0.size = v } }
        sizeRow("Branch length", m.p.branch, OrbitIslandCore.branchRange) { v in m.edit { $0.branch = v } }
      }
    }
  }
  private func sizeRow(_ label: String, _ v: Double, _ r: ClosedRange<Double>, _ set: @escaping (Double) -> Void) -> some View {
    HStack(spacing: 10) {
      Text(label).font(.system(size: 12.5, weight: .semibold)).frame(width: 112, alignment: .leading)
      OrbitSlider(value: v, range: r, track: .accent, label: label, held: m.holding == label, hold: { m.holding = $0 ? label : nil }, set: set)
      Text(OrbitIslandCore.px(v)).font(.system(size: 12)).monospacedDigit().foregroundColor(Color.white.opacity(0.75)).frame(width: 54, alignment: .trailing)
    }
    .padding(.vertical, 5)
  }
}

/// One state's colour: its six presets, Custom, and under it the hue and brightness sliders.
struct OrbitColourRow: View {
  @ObservedObject var m: OrbitSettingsModel
  var s: OrbitIslandCore.State
  var body: some View {
    let cur = m.p.hex(s), known = OrbitIslandCore.isPreset(cur, s)
    VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .center, spacing: 10) {
        HStack(spacing: 7) {
          Circle().fill(Color.orbit(cur)).frame(width: 9, height: 9).shadow(color: Color.orbit(cur), radius: 4)
          Text(OrbitIslandCore.label(s)).font(.system(size: 12.5, weight: .semibold)).lineLimit(1)
        }
        .frame(width: 112, alignment: .leading)
        HStack(spacing: 7) {
          ForEach(OrbitIslandCore.presets(s), id: \.self) { hex in
            Button(action: { m.pick(s, hex) }) {
              Circle().fill(Color.orbit(hex)).frame(width: 28, height: 28)
                .overlay(Circle().strokeBorder(Color.white.opacity(0.22), lineWidth: 1))
                .overlay(Circle().stroke(Color.orbitAccent, lineWidth: 2).padding(-4).opacity(hex == cur ? 1 : 0))
                .contentShape(Circle())
            }
            .buttonStyle(.plain).accessibilityLabel("\(OrbitIslandCore.label(s)) colour \(hex)").accessibilityAddTraits(hex == cur ? .isSelected : [])
          }
          Button(action: { m.toggleCustom(s) }) {
            Text("Custom").font(.system(size: 12)).foregroundColor(.white).lineLimit(1)
              .padding(.horizontal, 11).frame(height: 28)
              .background(RoundedRectangle(cornerRadius: 14).fill(Color.orbit("#1B161F")))
              .overlay(alignment: .bottom) { Color.orbit(cur).frame(height: 3).opacity(known ? 0 : 1) }
              .clipShape(RoundedRectangle(cornerRadius: 14))
              .overlay(RoundedRectangle(cornerRadius: 13.5).inset(by: 0.5).stroke(Color.white.opacity(0.22), style: StrokeStyle(lineWidth: 1, lineJoin: .round)))
              .overlay(RoundedRectangle(cornerRadius: 18).stroke(Color.orbitAccent, style: StrokeStyle(lineWidth: 2, lineJoin: .round)).padding(-4).opacity(!known || m.custom == s ? 1 : 0))
              .contentShape(Capsule())
          }
          .buttonStyle(.plain)
        }
      }
      if m.custom == s {
        VStack(alignment: .leading, spacing: 8) {
          sliderRow("Hue", m.hue, OrbitIslandCore.hueRange, .hue) { m.hue = $0; m.slide(s) }
          sliderRow("Brightness", m.lit, OrbitIslandCore.litRange, .lit(Color.orbit(OrbitIslandCore.hslToHex(m.hue, 90, 50)))) { m.lit = $0; m.slide(s) }
          Text(cur.uppercased()).font(.system(size: 11.5)).monospacedDigit().foregroundColor(Color.white.opacity(0.6))
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color.black.opacity(0.25)))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.white.opacity(0.07), lineWidth: 1))
        .padding(.leading, 122)
      }
    }
    .padding(.vertical, 5)
  }
  private func sliderRow(_ label: String, _ v: Double, _ r: ClosedRange<Double>, _ track: OrbitSlider.Track, _ set: @escaping (Double) -> Void) -> some View {
    HStack(spacing: 10) {
      Text(label).font(.system(size: 11.5)).foregroundColor(Color.white.opacity(0.85)).frame(width: 70, alignment: .leading)
      OrbitSlider(value: v, range: r, track: track, label: "\(OrbitIslandCore.label(s)) \(label.lowercased())", held: m.holding == "\(s.rawValue) \(label)",
                  hold: { m.holding = $0 ? "\(s.rawValue) \(label)" : nil }, set: set)
    }
  }
}

/// The island settings switch: a 38 by 22 capsule, the accent colour when on, its white knob sliding across.
struct OrbitSwitch: View {
  var on: Bool
  var body: some View {
    ZStack(alignment: .leading) {
      Capsule().fill(on ? Color.orbitAccent : Color.white.opacity(0.16))
      Circle().fill(Color.white).frame(width: 18, height: 18).shadow(color: .black.opacity(0.35), radius: 1.5, y: 1).offset(x: on ? 18 : 2)
    }
    .frame(width: 38, height: 22)
    .animation(.spring(response: 0.28, dampingFraction: 0.72), value: on)
  }
}

/// A slider as the prototype draws it: a 6 point track (filled in the accent colour up to the knob, or the hue or brightness
/// run), an 18 point white knob. A press anywhere on it moves the knob there; it never needs the keyboard.
struct OrbitSlider: View {
  enum Track { case accent, hue, lit(Color) }
  var value: Double
  var range: ClosedRange<Double>
  var track: Track
  var label: String
  /// The knob is held (it grows a little). Kept by the panel's model: PS is built without SwiftUI's macros, so no @State.
  var held = false
  var hold: (Bool) -> Void = { _ in }
  var set: (Double) -> Void
  var body: some View {
    GeometryReader { g in
      let w = max(1, g.size.width - 18), f = CGFloat(OrbitIslandCore.sliderFraction(value, range))
      ZStack(alignment: .leading) {
        back(f).frame(height: 6).clipShape(Capsule()).padding(.horizontal, 0)
        Circle().fill(Color.white).frame(width: 18, height: 18).shadow(color: .black.opacity(0.45), radius: 3, y: 2)
          .scaleEffect(held ? 1.15 : 1).offset(x: f * w)
      }
      .frame(height: 24)
      .contentShape(Rectangle())
      .gesture(DragGesture(minimumDistance: 0, coordinateSpace: .local)
        .onChanged { d in
          if !held { hold(true) }
          let v = OrbitIslandCore.sliderValue(Double((d.location.x - 9) / w), range)
          if v != value { set(v) }
        }
        .onEnded { _ in hold(false) })
    }
    .frame(height: 24)
    .accessibilityElement().accessibilityLabel(label).accessibilityValue("\(Int(value.rounded()))")
  }
  @ViewBuilder private func back(_ f: CGFloat) -> some View {
    switch track {
    case .accent:
      GeometryReader { g in
        ZStack(alignment: .leading) {
          Color.white.opacity(0.14)
          Color.orbitAccent.frame(width: 9 + f * max(1, g.size.width - 18))
        }
      }
    case .hue:
      LinearGradient(colors: ["#FF3333", "#FFDD33", "#33FF66", "#33EEFF", "#3366FF", "#EE33FF", "#FF3333"].map { Color.orbit($0) }, startPoint: .leading, endPoint: .trailing)
    case .lit(let c):
      LinearGradient(colors: [Color.orbit("#111111"), c, .white], startPoint: .leading, endPoint: .trailing)
    }
  }
}

// MARK: - the Layout tab

struct OrbitLayoutPane: View {
  @ObservedObject var m: OrbitSettingsModel
  var body: some View {
    OrbitCard(title: "Layout", line: "How your chats sit around the orb. The orb on screen changes as you pick") {
      LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: 3), spacing: 10) {
        ForEach(OrbitIslandCore.Layout.allCases, id: \.rawValue) { l in card(l) }
      }
    }
  }
  private func card(_ l: OrbitIslandCore.Layout) -> some View {
    let on = m.p.layout == l
    return Button(action: { if !on { m.click(); m.edit { $0.layout = l } } }) {
      VStack(alignment: .leading, spacing: 5) {
        OrbitMiniView(layout: l, palette: m.p.palette, still: m.still)
          .aspectRatio(OrbitIslandCore.miniBox.width / OrbitIslandCore.miniBox.height, contentMode: .fit)
          .background(Color.black.opacity(0.38))
          .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
        Text(OrbitIslandCore.name(l)).font(.system(size: 12.5, weight: .bold)).lineLimit(1)
        Text(OrbitIslandCore.line(l)).font(.system(size: 11)).foregroundColor(Color.white.opacity(0.55)).lineLimit(2)
          .fixedSize(horizontal: false, vertical: true).frame(height: 28, alignment: .top)
      }
      .padding(9)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(on ? Color.orbitAccent.opacity(0.12) : Color.white.opacity(0.03)))
      .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(on ? Color.orbitAccent : Color.white.opacity(0.1), lineWidth: 1))
      .overlay(RoundedRectangle(cornerRadius: 17, style: .continuous).stroke(Color.orbitAccent.opacity(on ? 0.2 : 0), lineWidth: 3).padding(-1.5))
      .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
    .buttonStyle(.plain)
    .accessibilityLabel(OrbitIslandCore.name(l)).accessibilityAddTraits(on ? .isSelected : [])
  }
}

/// A layout in miniature (the prototype's thumbnails), in the colours picked now. Ring and Dots turn slowly round the circle
/// unless everything stands still (Reduce motion, Low Power Mode).
struct OrbitMiniView: View {
  var layout: OrbitIslandCore.Layout
  var palette: OrbitIslandCore.Palette
  var still: Bool
  var body: some View {
    if (layout == .dots || layout == .ring), !still {
      TimelineView(.animation(minimumInterval: 1.0 / 30)) { tl in
        let period = layout == .ring ? 14.0 : 7.0
        picture(tl.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: period) / period * 2 * Double.pi)
      }
    } else { picture(0) }
  }
  private func picture(_ turn: Double) -> some View {
    Canvas { ctx, size in
      let mini = OrbitIslandCore.mini(layout, in: size, turn: turn)
      let k = min(size.width / OrbitIslandCore.miniBox.width, size.height / OrbitIslandCore.miniBox.height)
      func col(_ s: OrbitIslandCore.State) -> Color { Color.orbit(palette.hex(s)) }
      let pill = Color.orbit("#2A2030")
      if let card = mini.card {
        ctx.fill(Path(roundedRect: card, cornerRadius: 9 * k), with: .color(Color.white.opacity(0.07)))
        ctx.stroke(Path(roundedRect: card, cornerRadius: 9 * k), with: .color(Color.white.opacity(0.14)), lineWidth: 1)
      }
      for l in mini.lines {
        var p = Path()
        p.move(to: l.from)
        p.addCurve(to: l.to, control1: l.c1, control2: l.c2)
        ctx.stroke(p, with: .color(col(l.state).opacity(layout == .ring ? 0.35 : 1)), style: StrokeStyle(lineWidth: (layout == .ring ? 1 : 1.4) * k, lineCap: .round))
      }
      for (i, r) in mini.chats.enumerated() {
        let c = col(mini.states[i])
        switch layout {
        case .dots:
          ctx.fill(Path(ellipseIn: r), with: .color(c))
        case .grid:
          ctx.fill(Path(roundedRect: r, cornerRadius: 5 * k), with: .color(Color.white.opacity(0.07)))
          ctx.fill(Path(ellipseIn: CGRect(x: r.minX + 3 * k, y: r.midY - 3 * k, width: 6 * k, height: 6 * k)), with: .color(c))
        case .stack:
          ctx.fill(Path(roundedRect: r, cornerRadius: 4 * k), with: .color(pill))
          ctx.fill(Path(roundedRect: CGRect(x: r.minX + 2 * k, y: r.minY + 2 * k, width: 2.5 * k, height: r.height - 4 * k), cornerRadius: k), with: .color(c))
        default:
          ctx.fill(Path(roundedRect: r, cornerRadius: r.height / 2), with: .color(pill))
          ctx.stroke(Path(roundedRect: r, cornerRadius: r.height / 2), with: .color(c), lineWidth: 1.2 * k)
        }
      }
      let o = CGRect(x: mini.orb.x - mini.orbR, y: mini.orb.y - mini.orbR, width: 2 * mini.orbR, height: 2 * mini.orbR)
      ctx.fill(Path(ellipseIn: o), with: .color(Color.orbit("#1C151F")))
      ctx.stroke(Path(ellipseIn: o), with: .color(col(.working)), lineWidth: 2 * k)
    }
  }
}

// MARK: - the chats in the expanded island (O14)

/// What the row and the list show: names and states only.
final class OrbitChatsModel: ObservableObject {
  @Published var chats: [OrbitIslandCore.Chat] = []
  @Published var palette = OrbitIslandCore.Palette()
  /// The Dynamic Orb is switched on (off: no row at all).
  @Published var on = true
  @Published var still = false
  var toggle: () -> Void = {}
  var open: (String) -> Void = { _ in }
  var close: (String) -> Void = { _ in }
  var rowShown: Bool { on && !chats.isEmpty }
}
/// One count: a small dot in the state's colour and how many chats are in it.
struct OrbitCountView: View {
  var n: Int
  var color: Color
  var label: String
  var body: some View {
    HStack(spacing: 4) {
      Circle().fill(color).frame(width: 7, height: 7).shadow(color: color, radius: 4)
      Text("\(n)").font(.system(size: 12, weight: .bold)).monospacedDigit().foregroundColor(.white)
    }
    .accessibilityElement().accessibilityLabel("\(label): \(n)")
  }
}
/// The slim row at the foot of the open island: "4 chats running", the orange, green and red counts, and a small arrow.
struct OrbitChatsRow: View {
  @ObservedObject var m: OrbitChatsModel
  var open: Bool
  var fg: Color = .white
  var body: some View {
    let n = OrbitIslandCore.counts(m.chats)
    Button(action: { m.toggle() }) {
      HStack(spacing: 10) {
        Text(OrbitIslandCore.running(m.chats.count)).font(.system(size: 12.5, weight: .semibold)).foregroundColor(fg).lineLimit(1)
        Spacer(minLength: 6)
        HStack(spacing: 8) {
          if n.working > 0 { OrbitCountView(n: n.working, color: Color.orbit(m.palette.working), label: OrbitIslandCore.label(.working)) }
          if n.done > 0 { OrbitCountView(n: n.done, color: Color.orbit(m.palette.done), label: OrbitIslandCore.label(.done)) }
          if n.need > 0 { OrbitCountView(n: n.need, color: Color.orbit(m.palette.need), label: OrbitIslandCore.label(.need)) }
        }
        Image(systemName: "chevron.down").font(.system(size: 9, weight: .bold)).foregroundColor(fg.opacity(0.7)).rotationEffect(.degrees(open ? 180 : 0))
      }
      .padding(.leading, 14).padding(.trailing, 12)
      .frame(height: OrbitIslandCore.rowH)
      .background(Capsule().fill(fg.opacity(0.07)))
      .overlay(RoundedRectangle(cornerRadius: 15).inset(by: 0.5).stroke(fg.opacity(0.1), style: StrokeStyle(lineWidth: 1, lineJoin: .round)))
      .contentShape(Capsule())
    }
    .buttonStyle(.plain)
  }
}
/// The list the open island turns into: the row on top (a click folds the list away again), the small heading, and each chat
/// with its state colour, where it runs, and a cross that closes the task (it folds away on the orb and goes to History).
struct OrbitChatsList: View {
  @ObservedObject var m: OrbitChatsModel
  var fg: Color = .white
  /// Frame proofs: the working spinner at a fixed moment (seconds).
  var at: Double?
  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      OrbitChatsRow(m: m, open: true, fg: fg)
      Text(OrbitIslandCore.listTitle.uppercased()).font(.system(size: 10.5, weight: .heavy)).kerning(0.6).foregroundColor(fg.opacity(0.5)).lineLimit(1)
        .padding(.horizontal, 6).frame(height: OrbitIslandCore.listHead, alignment: .center).padding(.top, OrbitIslandCore.rowGap)
      if m.chats.isEmpty {
        Text(OrbitIslandCore.listEmpty).font(.system(size: 12.5)).foregroundColor(fg.opacity(0.55)).padding(.horizontal, 8).frame(height: OrbitIslandCore.itemH)
      } else {
        ScrollView(.vertical, showsIndicators: m.chats.count > OrbitIslandCore.listMax) {
          VStack(spacing: 0) { ForEach(m.chats, id: \.id) { c in item(c) } }
        }
        .frame(height: CGFloat(min(OrbitIslandCore.listMax, m.chats.count)) * OrbitIslandCore.itemH)
      }
    }
  }
  private func item(_ c: OrbitIslandCore.Chat) -> some View {
    let col = Color.orbit(m.palette.hex(c.state))
    return HStack(spacing: 10) {
      ZStack {
        Circle().fill(col.opacity(0.2))
        if c.state == .working { OrbitSpinner(color: col, still: m.still, at: at).frame(width: 12, height: 12) }
        else { Circle().fill(col).frame(width: 9, height: 9).shadow(color: col, radius: 4) }
      }
      .frame(width: 22, height: 22)
      VStack(alignment: .leading, spacing: 1) {
        Text(c.title).font(.system(size: 12.5, weight: .semibold)).foregroundColor(fg).lineLimit(1).truncationMode(.tail)
        (Text("\(OrbitIslandCore.sourceName(c.source)) \u{00B7} ").foregroundColor(fg.opacity(0.55)) + Text(OrbitIslandCore.meta(c.state)).foregroundColor(col).fontWeight(.semibold))
          .font(.system(size: 10.5)).lineLimit(1)
      }
      Spacer(minLength: 4)
      Button(action: { m.close(c.id) }) {
        Image(systemName: "xmark").font(.system(size: 9.5, weight: .bold)).foregroundColor(fg)
          .frame(width: 26, height: 26).background(Circle().fill(fg.opacity(0.08))).contentShape(Circle())
      }
      .buttonStyle(.plain).accessibilityLabel("Remove \(c.title) from the orb").help("Remove from the orb")
    }
    .padding(.leading, 10).padding(.trailing, 6)
    .frame(height: OrbitIslandCore.itemH)
    .contentShape(Rectangle())
    .onTapGesture { m.open(c.id) }
  }
}
/// The small turning ring of a working chat (0.8 s a turn, at most 30 times a second, still with Reduce motion).
struct OrbitSpinner: View {
  var color: Color
  var still: Bool
  var at: Double?
  var body: some View {
    if let at { ring(at) } else if still { ring(0) } else {
      TimelineView(.animation(minimumInterval: 1.0 / 30)) { tl in ring(tl.date.timeIntervalSinceReferenceDate) }
    }
  }
  private func ring(_ t: Double) -> some View {
    ZStack {
      Circle().stroke(color.opacity(0.26), lineWidth: 2)
      Circle().trim(from: 0, to: 0.25).stroke(color, style: StrokeStyle(lineWidth: 2, lineCap: .round)).rotationEffect(.degrees(t.truncatingRemainder(dividingBy: 0.8) / 0.8 * 360))
    }
  }
}
