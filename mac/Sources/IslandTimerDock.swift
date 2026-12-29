import AppKit
import SwiftUI
import AVFoundation

// Master 1.80 island timers (the developer, 1 Dec 2026). The rules and numbers are IslandClockCore.swift (tested); this draws them.
//
//  - IslandClockSlot: on the closed island, the clock sits on the far right while a task is being worked on.
//  - IslandClockHover: the open island's bottom right: the clock (its grey bar above it on hover, to pull it out), or "Turn on
//    timer" when none is on; a click turns one on with a pop, a burst and a sound.
//  - IslandClockEdge: the Island bar design, along the island's bottom edge.
//  - ClockMenu: right click the clock for a small menu: Show animations, the 10 timers, the 10 stopwatches, Turn off. One click
//    switches. Hovering a design plays its 5 second sample.
//  - ClockDockWindow: the clock off the island, anywhere on the screen. Drag its grey bar; right click the bar for Reset to default.
//
// Every window here is small (never the screen's size), a non activating panel that never takes the keyboard or the focus,
// ordered out when not shown (never left invisible on screen: ScreenGuard.swift, Mission Control), and gone while 1Password or
// Signal is in front or the Mac is locked. Sounds are made from tones (Sfx.wav), only with the island's sounds on and Do Not
// Disturb letting sounds through. Reduce motion: no overshoot, no bursts, no stretch; the samples still play (they are the content).
// Island.swift only calls in here (the slot in the rows, the hover row, the edge bar and update), so its own code stays as it was.

// MARK: - sounds

enum ClockSound {
  typealias T = Sfx.Tone
  static let specs: [String: [T]] = [
    // Turn on: a bright rising sparkle into a soft bell.
    "clock-on": [T(f: 660, to: 1320, dur: 0.12, peak: 0.07, wave: 0, at: 0), T(f: 1568, to: nil, dur: 0.18, peak: 0.06, wave: 0, at: 0.09),
                 T(f: 2093, to: nil, dur: 0.22, peak: 0.05, wave: 0, at: 0.15), T(f: 2637, to: nil, dur: 0.5, peak: 0.04, wave: 0, at: 0.21),
                 T(f: 1200, to: 3200, dur: 0.25, peak: 0.03, wave: 3, at: 0)],
    // Pulled out of the island: a whoosh up and a soft pop.
    "clock-pull": [T(f: 300, to: 2800, dur: 0.32, peak: 0.07, wave: 3, at: 0), T(f: 420, to: 980, dur: 0.12, peak: 0.08, wave: 0, at: 0.12),
                   T(f: 1760, to: nil, dur: 0.16, peak: 0.03, wave: 0, at: 0.22)],
    // Back on the island: a gulp and a small bell.
    "clock-home": [T(f: 900, to: 260, dur: 0.18, peak: 0.07, wave: 0, at: 0), T(f: 1318.5, to: nil, dur: 0.4, peak: 0.04, wave: 0, at: 0.16)],
    // Let go somewhere on the screen.
    "clock-land": [T(f: 340, to: 200, dur: 0.1, peak: 0.12, wave: 0, at: 0), T(f: 1200, to: 900, dur: 0.03, peak: 0.03, wave: 1, at: 0)],
    // The menu opens; a design is picked; Turn off.
    "clock-menu": [T(f: 1400, to: 700, dur: 0.2, peak: 0.04, wave: 3, at: 0), T(f: 784, to: nil, dur: 0.14, peak: 0.05, wave: 0, at: 0.03),
                   T(f: 1175, to: nil, dur: 0.18, peak: 0.04, wave: 0, at: 0.08)],
    "clock-pick": [T(f: 1046.5, to: nil, dur: 0.09, peak: 0.06, wave: 1, at: 0), T(f: 1568, to: nil, dur: 0.16, peak: 0.05, wave: 0, at: 0.05)],
    "clock-off": [T(f: 988, to: 494, dur: 0.22, peak: 0.05, wave: 0, at: 0)],
    "clock-show": [T(f: 523.25, to: nil, dur: 0.1, peak: 0.04, wave: 0, at: 0), T(f: 659.25, to: nil, dur: 0.1, peak: 0.04, wave: 0, at: 0.06),
                   T(f: 783.99, to: nil, dur: 0.1, peak: 0.04, wave: 0, at: 0.12), T(f: 1046.5, to: nil, dur: 0.3, peak: 0.04, wave: 0, at: 0.18)],
  ]
  private static var players: [String: AVAudioPlayer] = [:]
  static var allowed: Bool {
    (UserDefaults.standard.object(forKey: HatchCore.soundsKey) as? Bool) != false && !DND.shared.mutes("sounds")
      && ProcessInfo.processInfo.environment["PS_SELFTEST"] == nil
  }
  static func play(_ name: String, volume: Float = 0.6) {
    guard allowed, let tones = specs[name] else { return }
    if players[name] == nil { players[name] = try? AVAudioPlayer(data: Sfx.wav(tones)); players[name]?.prepareToPlay() }
    guard let p = players[name] else { return }
    p.volume = volume; p.currentTime = 0; p.play()
  }
}

private var calmNow: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

// MARK: - the faces (20 designs)

/** A pie slice from the top, clockwise, `frac` of the circle. */
struct PieSlice: Shape {
  var frac: Double
  var animatableData: Double { get { frac } set { frac = newValue } }
  func path(in r: CGRect) -> Path {
    var p = Path()
    let c = CGPoint(x: r.midX, y: r.midY), rad = min(r.width, r.height) / 2
    guard frac > 0.001 else { return p }
    p.move(to: c)
    p.addArc(center: c, radius: rad, startAngle: .degrees(-90), endAngle: .degrees(-90 + 360 * min(1, frac)), clockwise: false)
    p.closeSubpath()
    return p
  }
}

/** One design drawn at one moment. `left`: 1 to 0 of the expected time (timers). `secs`: seconds left (Time left) or spent
 *  (stopwatches). Value changes glide over a second, so a once a second redraw still moves smoothly. */
struct ClockFace: View {
  var design: String
  var left: Double
  var secs: Double
  var size: CGFloat
  var color: Color
  var glide: Double = 1
  private var lin: Animation? { glide > 0 ? .linear(duration: glide) : nil }

  var body: some View {
    let d = size
    switch design {
    // ---------- timers ----------
    case "cw": ProgressRing(frac: left, color: color, line: max(1.6, d / 6.5)).scaleEffect(x: -1, y: 1).frame(width: d, height: d)
    case "sand": SandTimer(frac: left, turn: false, color: color).frame(width: d * 0.78, height: d)
    case "text": numberText(IslandClockCore.leftShort(secs))
    case "line":
      ZStack(alignment: .leading) {
        Capsule().fill(color.opacity(0.2)).frame(width: d * 1.6, height: 2)
        Capsule().fill(color).frame(width: d * 1.6 * CGFloat(left), height: 2).animation(lin, value: left)
      }.frame(width: d * 1.6, height: d)
    case "bar":
      ZStack(alignment: .leading) {
        Capsule().fill(color.opacity(0.2)).frame(width: d * 1.8, height: max(3, d / 5))
        Capsule().fill(color).frame(width: d * 1.8 * CGFloat(left), height: max(3, d / 5)).animation(lin, value: left)
      }.frame(width: d * 1.8, height: d)
    case "pie":
      ZStack {
        Circle().stroke(color.opacity(0.35), lineWidth: 1)
        PieSlice(frac: left).fill(color).padding(d * 0.12).animation(lin, value: left)
      }.frame(width: d, height: d)
    case "dot":
      ZStack {
        Circle().stroke(color.opacity(0.22), lineWidth: 1)
        Circle().fill(color).frame(width: d * CGFloat(max(0.1, left.squareRoot())), height: d * CGFloat(max(0.1, left.squareRoot())))
          .animation(lin, value: left)
      }.frame(width: d, height: d)
    case "battery":
      let bars = Int((left * 5).rounded(.up))
      HStack(spacing: 1) {
        HStack(spacing: 1) {
          ForEach(0..<5, id: \.self) { i in
            RoundedRectangle(cornerRadius: 1).fill(i < bars ? color : color.opacity(0.12))
              .animation(.easeOut(duration: 0.4), value: bars)
          }
        }
        .padding(1.5)
        .overlay(RoundedRectangle(cornerRadius: 2.5).stroke(color.opacity(0.8), lineWidth: 1))
        .frame(width: d * 1.15, height: d * 0.62)
        RoundedRectangle(cornerRadius: 1).fill(color.opacity(0.8)).frame(width: 1.8, height: d * 0.26)
      }.frame(height: d)
    case "candle": Candle(left: left, color: color, size: d, glide: glide)
    // ---------- stopwatches ----------
    case "digits": numberText(IslandClockCore.digits(secs))
    case "words": numberText(IslandClockCore.spentShort(secs))
    case "sweep":
      ZStack {
        Circle().stroke(color.opacity(0.7), lineWidth: 1.2)
        Capsule().fill(color.opacity(0.55)).frame(width: 1.4, height: d * 0.26).offset(y: -d * 0.13)
          .rotationEffect(.degrees(secs / 3600 * 360)).animation(lin, value: secs)
        Capsule().fill(color).frame(width: 1.1, height: d * 0.4).offset(y: -d * 0.2)
          .rotationEffect(.degrees(secs / 60 * 360)).animation(lin, value: secs)
        Circle().fill(color).frame(width: 2.6, height: 2.6)
        Capsule().fill(color).frame(width: d * 0.22, height: 1.6).offset(y: -d * 0.62)
      }.frame(width: d, height: d)
    case "orbit":
      ZStack {
        Circle().stroke(color.opacity(0.22), lineWidth: 1)
        Circle().fill(color).frame(width: d * 0.24, height: d * 0.24).offset(y: -d / 2 + d * 0.06)
          .rotationEffect(.degrees(secs / 60 * 360)).animation(lin, value: secs)
        Text("\(Int(secs / 60))").font(.system(size: d * 0.42, weight: .heavy).monospacedDigit()).foregroundColor(color).minimumScaleFactor(0.5)
      }.frame(width: d, height: d)
    case "fill":
      let f = secs.truncatingRemainder(dividingBy: 3600) / 3600
      ZStack {
        Circle().stroke(color.opacity(0.18), lineWidth: max(1.6, d / 6.5))
        Circle().trim(from: 0, to: CGFloat(f)).stroke(color, style: StrokeStyle(lineWidth: max(1.6, d / 6.5), lineCap: .round))
          .rotationEffect(.degrees(-90)).animation(f < 0.002 ? nil : lin, value: f)
      }.frame(width: d, height: d)
    case "pulse":
      let beat = Int(secs) % 2 == 0
      HStack(spacing: 4) {
        Circle().fill(color).frame(width: d * 0.42, height: d * 0.42).scaleEffect(beat ? 1 : 0.62).opacity(beat ? 1 : 0.55)
          .shadow(color: color.opacity(beat ? 0.7 : 0), radius: 3)
          .animation(calmNow ? nil : .spring(response: 0.3, dampingFraction: 0.45), value: beat)
        numberText(IslandClockCore.spentShort(secs))
      }
    case "ticks":
      let lit = Int(secs.truncatingRemainder(dividingBy: 3600) / 300) + 1
      ZStack {
        ForEach(0..<12, id: \.self) { i in
          Capsule().fill(i < lit ? color : color.opacity(0.18)).frame(width: 1.6, height: d * 0.2)
            .offset(y: -d * 0.38).rotationEffect(.degrees(Double(i) * 30))
            .animation(.easeOut(duration: 0.35), value: lit)
        }
      }.frame(width: d, height: d)
    case "stack":
      let n = Int(secs.truncatingRemainder(dividingBy: 3600) / 600) + 1
      VStack(spacing: 1) {
        ForEach((0..<6).reversed(), id: \.self) { i in
          RoundedRectangle(cornerRadius: 1).fill(i < n ? color : color.opacity(0.12)).frame(width: d * 0.62, height: max(1.5, (d - 5) / 6))
            .scaleEffect(i < n ? 1 : 0.85).animation(calmNow ? nil : .spring(response: 0.35, dampingFraction: 0.55), value: n)
        }
      }.frame(width: d * 0.7, height: d)
    case "flip": FlipMinutes(minutes: Int(secs / 60), color: color, size: d)
    case "comet":
      ZStack {
        Circle().stroke(color.opacity(0.12), lineWidth: 1)
        Circle().trim(from: 0, to: 0.32)
          .stroke(AngularGradient(gradient: Gradient(colors: [color.opacity(0), color]), center: .center, startAngle: .degrees(0), endAngle: .degrees(115)),
                  style: StrokeStyle(lineWidth: max(1.8, d / 7), lineCap: .round))
          .rotationEffect(.degrees(secs / 10 * 360 - 90)).animation(lin, value: secs)
      }.frame(width: d, height: d)
    // ring, and anything unknown
    default: ProgressRing(frac: left, color: color, line: max(1.6, d / 6.5)).frame(width: d, height: d)
    }
  }
  private func numberText(_ s: String) -> some View {
    Text(s).font(.system(size: max(9.5, size - 2), weight: .bold).monospacedDigit()).foregroundColor(color).fixedSize()
  }
}

/** A candle that burns down: the wax shrinks with the time left; the flame flickers by the clock (no @State: built without
 *  SwiftUI's macros). Still under Reduce motion. */
struct Candle: View {
  var left: Double
  var color: Color
  var size: CGFloat
  var glide: Double
  var body: some View {
    let h = size * (0.18 + 0.62 * CGFloat(left))
    TimelineView(.animation(minimumInterval: 1 / 20, paused: calmNow || left <= 0)) { ctx in
      let t = ctx.date.timeIntervalSinceReferenceDate
      let f = calmNow ? 0 : CGFloat(sin(t * 17) * 0.6 + sin(t * 29) * 0.4)
      VStack(spacing: 0) {
        Spacer(minLength: 0)
        Ellipse().fill(LinearGradient(colors: [Color(red: 1, green: 0.85, blue: 0.4), Color(red: 1, green: 0.45, blue: 0.15)], startPoint: .top, endPoint: .bottom))
          .frame(width: size * 0.2, height: size * 0.3)
          .scaleEffect(x: 1 - 0.1 * f, y: 1 + 0.12 * f, anchor: .bottom)
          .opacity(left > 0 ? 1 : 0)
        RoundedRectangle(cornerRadius: 1.5).fill(color).frame(width: size * 0.34, height: h).animation(glide > 0 ? .linear(duration: glide) : nil, value: h)
      }
    }
    .frame(width: size * 0.5, height: size)
  }
}

/** Minutes on two small cards; a change flips the top card over. */
struct FlipMinutes: View {
  var minutes: Int
  var color: Color
  var size: CGFloat
  var body: some View {
    let s = String(format: "%02d", minutes % 100)
    HStack(spacing: 1.5) {
      ForEach(Array(s.enumerated()), id: \.offset) { i, ch in
        Text(String(ch)).font(.system(size: size * 0.62, weight: .heavy).monospacedDigit()).foregroundColor(.black)
          .frame(width: size * 0.48, height: size * 0.82)
          .background(RoundedRectangle(cornerRadius: 2).fill(color))
          .overlay(Rectangle().fill(Color.black.opacity(0.35)).frame(height: 0.7))
          .id("\(i)-\(ch)")
          .transition(calmNow ? .opacity : .asymmetric(insertion: .modifier(active: FlipFx(angle: -90), identity: FlipFx(angle: 0)),
                                                       removal: .modifier(active: FlipFx(angle: 90), identity: FlipFx(angle: 0))))
      }
    }
    .animation(.easeInOut(duration: 0.35), value: s)
    .frame(height: size)
  }
}
struct FlipFx: ViewModifier {
  var angle: Double
  func body(content: Content) -> some View { content.rotation3DEffect(.degrees(angle), axis: (x: 1, y: 0, z: 0), anchor: .center, perspective: 0.6).opacity(abs(angle) > 80 ? 0 : 1) }
}

/** A design from a live clock, or its 5 second sample from `sampleFrom`, or (neither) a still picture of it. */
struct LiveFace: View {
  var design: String
  var clock: ClockIn?
  var sampleFrom: Date?
  var size: CGFloat
  var color: Color
  var body: some View {
    let timer = IslandClockCore.isTimer(design)
    if let s = sampleFrom, Date().timeIntervalSince(s) < IslandClockCore.sampleFor + 0.3 {
      TimelineView(.animation(minimumInterval: 1 / 30)) { ctx in
        let t = ctx.date.timeIntervalSince(s)
        let l = IslandClockCore.sampleLeft(t)
        ClockFace(design: design, left: l, secs: timer ? l * 45 * 60 : IslandClockCore.sampleElapsed(t), size: size, color: color, glide: 0)
      }
    } else if let c = clock {
      TimelineView(.periodic(from: .now, by: 1)) { ctx in
        let now = ctx.date.timeIntervalSince1970
        ClockFace(design: design, left: IslandClockCore.left(c, now: now),
                  secs: timer ? IslandClockCore.leftSecs(c, now: now) ?? 0 : IslandClockCore.elapsed(c, now: now), size: size, color: color)
      }
    } else {
      ClockFace(design: design, left: 0.66, secs: timer ? 16 * 60 : 22 * 60 + 14, size: size, color: color, glide: 0)
    }
  }
}

// MARK: - the turn on pop and the burst

/** Springs the clock in from nothing, with a ring and sparks flying out (Reduce motion: a fade). Driven by the time since `born`. */
struct ClockPop: ViewModifier {
  var born: Date
  var color: Color
  func body(content: Content) -> some View {
    let fresh = Date().timeIntervalSince(born) < 1.2
    if !fresh { content } else {
      TimelineView(.animation(minimumInterval: 1 / 60, paused: !fresh)) { ctx in
        let t = ctx.date.timeIntervalSince(born), calm = calmNow
        let k = IslandClockCore.pop(t, reduce: calm)
        content
          .scaleEffect(calm ? 1 : CGFloat(max(0.01, k)))
          .rotationEffect(.degrees(calm ? 0 : (1 - min(1, k)) * -120))
          .opacity(calm ? min(1, t / 0.25) : 1)
          .background(
            ZStack {
              if !calm && t < 0.9 {
                Circle().stroke(color, lineWidth: 1.5).scaleEffect(CGFloat(0.4 + t * 2.4)).opacity(max(0, 0.9 - t))
                ForEach(0..<8, id: \.self) { i in
                  Circle().fill(color).frame(width: 2.6, height: 2.6)
                    .offset(y: -CGFloat(4 + t * 34)).rotationEffect(.degrees(Double(i) * 45 + t * 40)).opacity(max(0, 0.9 - t * 1.1))
                }
              }
            }
            .allowsHitTesting(false)
          )
      }
    }
  }
}

// MARK: - the pointer (right click, drag, hover), for views that live in non activating panels

/** A transparent view over a SwiftUI view that hears left and right clicks, drags and the pointer entering and leaving, with no
 *  focus needed (its own tracking area is always active). */
struct ClockMouse: NSViewRepresentable {
  var onLeft: (() -> Void)? = nil
  var onRight: ((NSEvent, NSView) -> Void)? = nil
  var onPress: ((NSEvent) -> Void)? = nil
  var onHover: ((Bool) -> Void)? = nil
  /// Master 1.91: the wheel or two fingers over it (the End day card's snooze length). Without it, scrolling passes on as before.
  var onScroll: ((NSEvent) -> Void)? = nil
  final class V: NSView {
    var owner: ClockMouse?
    private var down: NSPoint?
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func updateTrackingAreas() {
      super.updateTrackingAreas()
      trackingAreas.forEach(removeTrackingArea)
      addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }
    override func mouseEntered(with e: NSEvent) { owner?.onHover?(true) }
    override func mouseExited(with e: NSEvent) { owner?.onHover?(false) }
    override func mouseDown(with e: NSEvent) {
      down = NSEvent.mouseLocation
      if let p = owner?.onPress { p(e) }
    }
    override func mouseUp(with e: NSEvent) {
      defer { down = nil }
      guard let d = down else { return }
      let m = NSEvent.mouseLocation
      if hypot(m.x - d.x, m.y - d.y) < IslandClockCore.dragStart { owner?.onLeft?() }
    }
    override func rightMouseDown(with e: NSEvent) { if let r = owner?.onRight { r(e, self) } else { super.rightMouseDown(with: e) } }
    override func scrollWheel(with e: NSEvent) { if let s = owner?.onScroll { s(e) } else { super.scrollWheel(with: e) } }
  }
  func makeNSView(context: Context) -> V { let v = V(); v.owner = self; return v }
  func updateNSView(_ v: V, context: Context) { v.owner = self }
}

// MARK: - the model

final class IslandTimerDock: ObservableObject {
  static let shared = IslandTimerDock()
  /// What the page sent (with this Mac's own change on top until the page says it back).
  @Published private(set) var clock: ClockIn?
  /// When the clock was turned on or came home (the pop plays from then).
  @Published var bornAt = Date.distantPast
  /// Being dragged by its grey bar: it is out of the island while the pointer holds it.
  @Published var pulling = false
  /// The pointer is on the open island's clock or the clock's own window: its grey bar shows.
  @Published var barShown = false
  private(set) var islandOn = true
  private var pending: [String: Any]?
  private var pendingAt = Date.distantPast
  private var lastWasShowing = false

  /** The island state's `clock` (nil: no task being worked on, the island off, or the feature off). */
  func update(_ raw: Any?, islandOn: Bool) {
    self.islandOn = islandOn
    var next = islandOn && Features.on("island-progress") ? IslandClockCore.from(raw) : nil   // Master 1.80, the same feature as the check-ins
    // This Mac's own change shows at once and holds until the page has had time to save it and send it back.
    if let p = pending, Date().timeIntervalSince(pendingAt) < 4, var n = next { apply(p, to: &n); next = n } else { pending = nil }
    if next != clock { clock = next }
    let showing = clock?.shows != nil
    if showing != lastWasShowing { masterLog("Master island timer: \(showing ? "showing" : "not showing")\(clock?.dock != nil ? ", off the island" : "")"); lastWasShowing = showing }
    ClockDockWindow.shared.sync()
  }
  /** The clock beside the island's own task, on the island (not off it, not being dragged out). */
  func showsHere(_ m: IslandModel) -> Bool {
    guard let c = clock, c.shows != nil, c.dock == nil, !pulling, let t = m.st.task, t.id == c.id, !t.dim, m.ticked == nil else { return false }
    return true
  }
  /** The open island has a clock row: a task is being worked on (its clock, or Turn on timer). */
  func hoverRow(_ m: IslandModel) -> Bool {
    guard let c = clock, let t = m.st.task, t.id == c.id, !t.dim, m.ticked == nil else { return false }
    return true
  }
  static let hoverRowH: CGFloat = 38   // the row (30) and the open island's row spacing (8)

  /** A change from this Mac: shown at once, then saved by the page (src/island.ts "clock", core/islandclock.ts clockChange). */
  func change(_ o: [String: Any]) {
    pending = o; pendingAt = Date()
    if var c = clock { apply(o, to: &c); clock = c }
    Island.shared.onAction?("clock", IslandClockCore.json(o))
    ClockDockWindow.shared.sync()
  }
  private func apply(_ o: [String: Any], to c: inout ClockIn) {
    if let on = o["on"] as? Bool { c.on = on }
    if let k = o["kind"] as? String { c.kind = k }
    if let t = o["timer"] as? String, IslandClockCore.isTimer(t) { c.timer = t }
    if let w = o["watch"] as? String, IslandClockCore.isWatch(w) { c.watch = w }
    if o.keys.contains("dock") { c.dock = IslandClockCore.dock(o["dock"]) }
    if o["on"] != nil || o["kind"] != nil {
      if c.on == false { c.shows = nil }
      else if c.on == true { c.shows = c.kind == "timer" && c.est > 0 ? .timer : .watch }
    }
  }

  // ---------- the actions ----------
  func turnOn() {
    ClockSound.play("clock-on")
    bornAt = Date()
    change(IslandClockCore.turnOn)
  }
  func pick(_ k: String) {
    guard let o = IslandClockCore.pick(k) else { return }
    ClockSound.play("clock-pick")
    if clock?.shows == nil { bornAt = Date() }
    change(o)
  }
  func turnOff() { ClockSound.play("clock-off"); change(IslandClockCore.turnOff) }
  func resetHome() {
    guard clock?.dock != nil else { return }
    ClockDockWindow.shared.flyHome { [weak self] in
      ClockSound.play("clock-home")
      self?.bornAt = Date()
      self?.change(IslandClockCore.reset)
    }
  }
  /** The bar's own small menu (right click): Reset to default. */
  func barMenu(_ e: NSEvent, _ v: NSView) {
    let t = IslandMenuTarget()
    let menu = NSMenu()
    menu.autoenablesItems = false
    let it = NSMenuItem(title: clock?.words.reset ?? ClockWords().reset, action: #selector(IslandMenuTarget.run(_:)), keyEquivalent: "")
    it.target = t
    it.isEnabled = clock?.dock != nil
    t.actions[it] = { [weak self] in self?.resetHome() }
    menu.addItem(it)
    NSMenu.popUpContextMenu(menu, with: e, for: v)
    _ = t
  }

  // ---------- the drag by the grey bar ----------
  private var monitor: Any?
  private var start: NSPoint?
  private var out = false
  /** A press on the grey bar (on the island or on the clock's own window): a drag follows the pointer from here. */
  func press() {
    guard clock?.shows != nil, monitor == nil else { return }
    start = NSEvent.mouseLocation; out = false
    monitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDragged, .leftMouseUp]) { [weak self] e in
      self?.track(e)
      return e
    }
  }
  private func track(_ e: NSEvent) {
    let m = NSEvent.mouseLocation
    if e.type == .leftMouseUp { finish(at: m); return }
    guard let s = start else { return }
    if !pulling {
      guard hypot(m.x - s.x, m.y - s.y) >= IslandClockCore.dragStart else { return }
      pulling = true; barShown = false
      let fromIsland = clock?.dock == nil
      ClockDockWindow.shared.beginDrag(at: m, pulledOut: fromIsland)
      if fromIsland { ClockSound.play("clock-pull") }
    }
    ClockDockWindow.shared.drag(to: m)
  }
  private func finish(at m: NSPoint) {
    if let mon = monitor { NSEvent.removeMonitor(mon) }
    monitor = nil; start = nil
    guard pulling else { return }
    let island = Island.shared.restShape()
    if IslandClockCore.backOnIsland(center: m, island: island) {
      ClockDockWindow.shared.flyHome { [weak self] in
        ClockSound.play("clock-home")
        self?.bornAt = Date()
        self?.pulling = false
        self?.change(IslandClockCore.reset)
      }
      return
    }
    let spot = IslandClockCore.spot(center: ClockDockWindow.shared.faceCenter(), visible: ClockDockWindow.shared.visible())
    ClockSound.play("clock-land")
    pulling = false
    change(IslandClockCore.moved(spot))
    ClockDockWindow.shared.endDrag()
  }
}

// MARK: - on the island

/** The closed island's far right: the clock while a task is being worked on (the Line and Island bar designs draw along the island). */
struct IslandClockSlot: View {
  @ObservedObject var m: IslandModel
  @ObservedObject var d = IslandTimerDock.shared
  var color: Color
  var size: CGFloat
  var body: some View {
    if d.showsHere(m), let c = d.clock, let k = c.design, !IslandClockCore.drawnOnIsland(k) {
      LiveFace(design: k, clock: c, size: max(11, size), color: color)
        .modifier(ClockPop(born: d.bornAt, color: color))
        .overlay(ClockMouse(onRight: { e, _ in ClockMenu.shared.open(at: NSEvent.mouseLocation, event: e) }))
        .accessibilityLabel(c.shows == .timer ? "Time left on this task" : "Time spent on this task")
        .transition(calmNow ? .opacity : .scale(scale: 0.3).combined(with: .opacity))
    }
  }
}

/** The Island bar design: along the bottom edge of the island, from full width to nothing. */
struct IslandClockEdge: View {
  @ObservedObject var m: IslandModel
  @ObservedObject var d = IslandTimerDock.shared
  var color: Color
  var body: some View {
    if d.showsHere(m), let c = d.clock, c.design == "bar" {
      TimelineView(.periodic(from: .now, by: 1)) { ctx in
        let f = IslandClockCore.left(c, now: ctx.date.timeIntervalSince1970)
        GeometryReader { g in
          VStack { Spacer(minLength: 0)
            Capsule().fill(color).frame(width: max(0, g.size.width * CGFloat(f)), height: 2.5).animation(.linear(duration: 1), value: f)
          }
        }
      }
      .padding(.horizontal, 16).padding(.bottom, 2.5)
      .allowsHitTesting(false)
      .transition(.opacity)
    }
  }
}

/** The open island's bottom right: the clock with its time and the grey bar to pull it out, or Turn on timer. */
struct IslandClockHover: View {
  @ObservedObject var m: IslandModel
  @ObservedObject var d = IslandTimerDock.shared
  var fg: Color
  var dim: Color
  var accent: Color
  var body: some View {
    HStack(spacing: 0) {
      Spacer(minLength: 0)
      if d.showsHere(m), let c = d.clock, let k = c.design {
        VStack(spacing: 3) {
          Capsule().fill(Color.white.opacity(d.barShown ? 0.55 : 0)).frame(width: 26, height: 3)
            .overlay(ClockMouse(onRight: { e, v in d.barMenu(e, v) }, onPress: { _ in d.press() }))
            .frame(width: 44, height: 7).contentShape(Rectangle())
            .help(c.words.drag)
          HStack(spacing: 7) {
            LiveFace(design: k, clock: c, size: 17, color: accent)
            TimelineView(.periodic(from: .now, by: 1)) { ctx in
              let now = ctx.date.timeIntervalSince1970
              Text(c.shows == .timer ? IslandClockCore.leftShort(IslandClockCore.leftSecs(c, now: now) ?? 0) : IslandClockCore.digits(IslandClockCore.elapsed(c, now: now)))
                .font(.system(size: 12, weight: .bold).monospacedDigit()).foregroundColor(fg)
            }
          }
          .padding(.horizontal, 10).padding(.vertical, 3)
          .background(Capsule().fill(fg.opacity(0.1)))
          .modifier(ClockPop(born: d.bornAt, color: accent))
          .overlay(ClockMouse(onRight: { e, _ in ClockMenu.shared.open(at: NSEvent.mouseLocation, event: e) }))
        }
        .background(ClockMouse(onHover: { h in withAnimation(.easeOut(duration: 0.15)) { d.barShown = h } }))
        .transition(.opacity)
      } else if d.clock?.shows == nil {
        Button(action: { d.turnOn() }) {
          HStack(spacing: 5) {
            Image(systemName: "timer").font(.system(size: 11, weight: .bold))
            Text(d.clock?.words.turnOn ?? ClockWords().turnOn).font(.system(size: 12, weight: .bold))
          }
          .foregroundColor(fg).padding(.horizontal, 11).padding(.vertical, 5)
          .background(Capsule().fill(accent.opacity(0.22)))
          .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .overlay(ClockMouse(onLeft: { d.turnOn() }, onRight: { e, _ in ClockMenu.shared.open(at: NSEvent.mouseLocation, event: e) }))
        .transition(.opacity)
      }
    }
    .frame(height: IslandTimerDock.hoverRowH - 8)
  }
}

// MARK: - the clock off the island

/** The clock's own small window: a little black pill with the clock and its time, and the grey bar above it on hover. */
struct DockView: View {
  @ObservedObject var d = IslandTimerDock.shared
  @ObservedObject var w = ClockDockWindow.shared
  var body: some View {
    let accent = Color(red: 0.93, green: 0.31, blue: 0.53)
    VStack(spacing: 4) {
      Capsule().fill(Color(white: 0.6).opacity(d.barShown || w.dragging ? 0.9 : 0)).frame(width: 28, height: 3.5)
        .frame(width: 60, height: 10).contentShape(Rectangle())
        .overlay(ClockMouse(onRight: { e, v in d.barMenu(e, v) }, onPress: { _ in d.press() }))
        .help(d.clock?.words.drag ?? "")
      if let c = d.clock, let k = c.design {
        HStack(spacing: 6) {
          LiveFace(design: k, clock: c, size: 16, color: accent)
          TimelineView(.periodic(from: .now, by: 1)) { ctx in
            let now = ctx.date.timeIntervalSince1970
            Text(c.shows == .timer ? IslandClockCore.leftShort(IslandClockCore.leftSecs(c, now: now) ?? 0) : IslandClockCore.digits(IslandClockCore.elapsed(c, now: now)))
              .font(.system(size: 11.5, weight: .bold).monospacedDigit()).foregroundColor(.white).fixedSize()
          }
        }
        .padding(.horizontal, 10).frame(height: 30)
        .background(Capsule().fill(Color.black))
        .overlay(Capsule().stroke(Color.white.opacity(0.12), lineWidth: 1))
        .shadow(color: .black.opacity(0.35), radius: 6, y: 2)
        .modifier(PullStretch(at: w.pulledAt))
        .overlay(ClockMouse(onRight: { e, _ in ClockMenu.shared.open(at: NSEvent.mouseLocation, event: e) }))
      }
    }
    .frame(width: IslandClockCore.dockSize.width, height: IslandClockCore.dockSize.height, alignment: .top)
    .background(ClockMouse(onHover: { h in withAnimation(.easeOut(duration: 0.15)) { d.barShown = h } }))
    .environment(\.colorScheme, .dark)
  }
}

/** The pull out: the pill stretches toward the pointer, snaps back with a wobble, and sparks fly off (Reduce motion: none). */
struct PullStretch: ViewModifier {
  var at: Date
  func body(content: Content) -> some View {
    let fresh = Date().timeIntervalSince(at) < 0.9
    if !fresh || calmNow { content } else {
      TimelineView(.animation(minimumInterval: 1 / 60, paused: !fresh)) { ctx in
        let t = ctx.date.timeIntervalSince(at)
        let s = exp(-5 * t) * cos(t * 16)
        content
          .scaleEffect(x: CGFloat(1 + 0.28 * s), y: CGFloat(1 - 0.2 * s))
          .background(
            ZStack {
              ForEach(0..<10, id: \.self) { i in
                Circle().fill(Color.white).frame(width: 2.4, height: 2.4)
                  .offset(x: CGFloat(cos(Double(i) * 0.63) * (8 + t * 60)), y: CGFloat(sin(Double(i) * 0.63) * (4 + t * 30)))
                  .opacity(max(0, 0.85 - t * 1.1))
              }
            }
            .allowsHitTesting(false)
          )
      }
    }
  }
}

final class ClockDockWindow: ObservableObject {
  static let shared = ClockDockWindow()
  @Published var dragging = false
  @Published var pulledAt = Date.distantPast
  private var win: IslandPanel?
  private var guardTimer: Timer?
  private var flying = false
  /// While dragged: where the pointer holds the window, from the window's bottom left.
  private var grab = CGPoint(x: IslandClockCore.dockSize.width / 2, y: IslandClockCore.dockSize.height - 6)

  private func ensure() -> IslandPanel {
    if let w = win { return w }
    let p = IslandPanel(contentRect: NSRect(origin: .zero, size: IslandClockCore.dockSize), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = false
    p.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 2)   // with the island
    p.hidesOnDeactivate = false; p.isReleasedWhenClosed = false
    p.collectionBehavior = IslandPlace.spaces
    p.setAccessibilityLabel("Task timer")
    p.contentView = IslandHost(rootView: DockView())
    win = p
    return p
  }
  /** The screen the island is on: its visible area (below the menu bar, above the Dock). */
  func visible() -> CGRect {
    let s = NSScreen.screens.first { $0.frame.contains(Island.shared.timerAnchor()?.shape.origin ?? .zero) } ?? NSScreen.main ?? NSScreen.screens.first
    return s?.visibleFrame ?? CGRect(x: 0, y: 0, width: 1440, height: 900)
  }
  /** The clock pill's centre on screen (the window's lower part, under the grey bar). */
  func faceCenter() -> CGPoint {
    guard let f = win?.frame else { return NSEvent.mouseLocation }
    return CGPoint(x: f.midX, y: f.minY + 15)
  }
  /** Shown only off the island, with a clock to show, the island on, never over 1Password or Signal, never while locked. */
  private var allowed: Bool { !Protected.front && !MacState.locked() && IslandTimerDock.shared.islandOn }

  func sync() {
    let d = IslandTimerDock.shared
    // Never over 1Password or Signal, not even mid drag or mid flight home: gone first, back when they have gone
    // (Island.protectedChanged calls this again then).
    if Protected.front { hide(); return }
    guard !flying else { return }
    if dragging { return }
    guard let c = d.clock, c.shows != nil, let spot = c.dock, allowed else { hide(); return }
    let w = ensure()
    let f = IslandClockCore.frame(for: spot, visible: visible(), size: IslandClockCore.dockSize)
    if w.frame != f { w.setFrame(f, display: true) }
    if !w.isVisible { w.alphaValue = 1; w.orderFrontRegardless() }
    watch()
  }
  private func hide() {
    guard let w = win, w.isVisible else { return }
    w.orderOut(nil)
    guardTimer?.invalidate(); guardTimer = nil
  }
  /** While shown: looks once a second for 1Password or Signal in front and the lock screen (gone at once). */
  private func watch() {
    guard guardTimer == nil else { return }
    let t = Timer(timeInterval: 1, repeats: true) { [weak self] _ in
      guard let self else { return }
      if !self.allowed, (!self.dragging || Protected.front) { self.hide() } else if self.allowed, self.win?.isVisible != true { self.sync() }
    }
    RunLoop.main.add(t, forMode: .common)
    guardTimer = t
  }

  func beginDrag(at m: NSPoint, pulledOut: Bool) {
    let w = ensure()
    dragging = true
    if pulledOut { pulledAt = Date() }
    let f = NSRect(x: m.x - grab.x, y: m.y - grab.y, width: IslandClockCore.dockSize.width, height: IslandClockCore.dockSize.height)
    w.setFrame(f, display: true)
    w.alphaValue = 1
    if allowed { w.orderFrontRegardless() }
    watch()
  }
  func drag(to m: NSPoint) {
    guard let w = win else { return }
    let v = visible().union(NSScreen.screens.first { $0.frame.contains(m) }?.visibleFrame ?? .zero)
    var o = NSPoint(x: m.x - grab.x, y: m.y - grab.y)
    o.x = min(max(o.x, v.minX), v.maxX - w.frame.width); o.y = min(max(o.y, v.minY), v.maxY - w.frame.height)
    w.setFrameOrigin(o)
  }
  func endDrag() {
    dragging = false
    sync()   // the spot is already this Mac's (IslandTimerDock.change); the page saves it and sends it back
  }
  /** Back to the island's top right: it glides there and shrinks into it, then the island's own clock pops in. */
  func flyHome(_ done: @escaping () -> Void) {
    guard let w = win, w.isVisible, let island = Island.shared.restShape() else { dragging = false; hide(); done(); return }
    flying = true
    let target = NSRect(x: island.maxX - 40 - IslandClockCore.dockSize.width / 2, y: island.maxY - IslandClockCore.dockSize.height + 6,
                        width: IslandClockCore.dockSize.width, height: IslandClockCore.dockSize.height)
    NSAnimationContext.runAnimationGroup({ ctx in
      ctx.duration = calmNow ? 0.15 : 0.42
      ctx.timingFunction = CAMediaTimingFunction(controlPoints: 0.45, 0, 0.2, 1)
      if !calmNow { w.animator().setFrame(target, display: true) }
      w.animator().alphaValue = 0
    }, completionHandler: { [weak self] in
      guard let self else { return }
      self.flying = false; self.dragging = false
      w.orderOut(nil); w.alphaValue = 1
      self.guardTimer?.invalidate(); self.guardTimer = nil
      done()
    })
  }
}

// MARK: - the right click menu: Show animations, 10 timers, 10 stopwatches, Turn off

final class ClockMenuModel: ObservableObject {
  @Published var openedAt = Date.distantPast
  @Published var sampleAll: Date?
  @Published var hover: String?
  @Published var hoverAt = Date.distantPast
  @Published var shown = false
}

struct ClockMenuView: View {
  @ObservedObject var mm: ClockMenuModel
  @ObservedObject var d = IslandTimerDock.shared
  static let tileW: CGFloat = 62, tileH: CGFloat = 54, cols = 5, pad: CGFloat = 12
  static var size: CGSize { CGSize(width: CGFloat(cols) * tileW + pad * 2, height: 336) }
  var body: some View {
    let accent = Color(red: 0.93, green: 0.31, blue: 0.53)
    let words = d.clock?.words ?? ClockWords()
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        Button(action: { ClockSound.play("clock-show"); mm.sampleAll = Date(); let at = mm.sampleAll
          DispatchQueue.main.asyncAfter(deadline: .now() + IslandClockCore.sampleFor + 0.4) { if mm.sampleAll == at { mm.sampleAll = nil } } }) {
          HStack(spacing: 5) {
            Image(systemName: "play.fill").font(.system(size: 9, weight: .bold))
            Text(words.show).font(.system(size: 11.5, weight: .bold))
          }
          .foregroundColor(.black).padding(.horizontal, 11).padding(.vertical, 5).background(Capsule().fill(Color.white))
        }.buttonStyle(.plain)
        Spacer()
      }
      section(words.timers, IslandClockCore.timers, base: 0, accent: accent)
      section(words.watches, IslandClockCore.watches, base: 10, accent: accent)
      HStack {
        Spacer()
        if d.clock?.shows != nil {
          Button(action: { d.turnOff(); ClockMenu.shared.close() }) {
            Text(words.off).font(.system(size: 11.5, weight: .bold)).foregroundColor(.white)
              .padding(.horizontal, 12).padding(.vertical, 5).background(Capsule().stroke(Color.white.opacity(0.3), lineWidth: 1))
          }.buttonStyle(.plain)
        } else {
          Button(action: { d.turnOn(); ClockMenu.shared.close() }) {
            Text(words.turnOn).font(.system(size: 11.5, weight: .bold)).foregroundColor(.black)
              .padding(.horizontal, 12).padding(.vertical, 5).background(Capsule().fill(accent))
          }.buttonStyle(.plain)
        }
      }
    }
    .padding(ClockMenuView.pad)
    .frame(width: ClockMenuView.size.width, height: ClockMenuView.size.height, alignment: .top)
    .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(Color(white: 0.07).opacity(0.97)))
    .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(Color.white.opacity(0.12), lineWidth: 1))
    .scaleEffect(mm.shown || calmNow ? 1 : 0.86, anchor: .top)
    .opacity(mm.shown ? 1 : 0)
    .environment(\.colorScheme, .dark)
  }

  func section(_ title: String, _ list: [(k: String, name: String)], base: Int, accent: Color) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(title.uppercased()).font(.system(size: 9.5, weight: .heavy)).kerning(0.8).foregroundColor(Color(white: 0.55))
      LazyVGrid(columns: Array(repeating: GridItem(.fixed(ClockMenuView.tileW), spacing: 0), count: ClockMenuView.cols), spacing: 4) {
        ForEach(Array(list.enumerated()), id: \.offset) { i, x in tile(x.k, x.name, index: base + i, accent: accent) }
      }
    }
  }

  func tile(_ k: String, _ name: String, index: Int, accent: Color) -> some View {
    let current = d.clock.map { $0.shows != nil && $0.design == k } ?? false
    let sample: Date? = mm.hover == k ? mm.hoverAt : mm.sampleAll
    return VStack(spacing: 3) {
      LiveFace(design: k, clock: nil, sampleFrom: sample, size: 18, color: current ? accent : .white)
        .frame(height: 24)
      Text(name).font(.system(size: 8.5, weight: .semibold)).foregroundColor(Color(white: current ? 1 : 0.7)).lineLimit(1).minimumScaleFactor(0.7)
    }
    .frame(width: ClockMenuView.tileW - 4, height: ClockMenuView.tileH)
    .background(RoundedRectangle(cornerRadius: 10).fill(Color.white.opacity(mm.hover == k ? 0.1 : 0.04)))
    .overlay(RoundedRectangle(cornerRadius: 10).stroke(current ? accent : Color.clear, lineWidth: 1.4))
    .overlay(ClockMouse(onLeft: { d.pick(k); DispatchQueue.main.asyncAfter(deadline: .now() + 0.22) { ClockMenu.shared.close() } },
                        onHover: { h in
                          if h { mm.hover = k; mm.hoverAt = Date() } else if mm.hover == k { mm.hover = nil }
                        }))
    .opacity(mm.shown ? 1 : 0)
    .offset(y: mm.shown || calmNow ? 0 : 6)
    .animation(calmNow ? .easeOut(duration: 0.15) : .spring(response: 0.36, dampingFraction: 0.72).delay(Double(index) * 0.012), value: mm.shown)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(name)
    .accessibilityAddTraits(.isButton)
  }
}

final class ClockMenu {
  static let shared = ClockMenu()
  let mm = ClockMenuModel()
  private var win: IslandPanel?
  private var monitors: [Any] = []
  private(set) var isOpen = false

  private func ensure() -> IslandPanel {
    if let w = win { return w }
    let p = IslandPanel(contentRect: NSRect(origin: .zero, size: ClockMenuView.size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = true
    p.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 3)   // above the island and the clock
    p.hidesOnDeactivate = false; p.isReleasedWhenClosed = false
    p.collectionBehavior = IslandPlace.spaces
    p.setAccessibilityLabel("Timer designs")
    p.contentView = IslandHost(rootView: ClockMenuView(mm: mm))
    win = p
    return p
  }

  /** Opens under the pointer, kept on its screen. Never over 1Password or Signal, never while locked. */
  func open(at pt: NSPoint, event: NSEvent? = nil) {
    guard !Protected.front, !MacState.locked(), IslandTimerDock.shared.clock != nil else { return }
    if isOpen { close(); return }
    let w = ensure()
    let s = ClockMenuView.size
    let v = (NSScreen.screens.first { $0.frame.contains(pt) } ?? NSScreen.main)?.visibleFrame ?? CGRect(x: 0, y: 0, width: 1440, height: 900)
    var f = NSRect(x: pt.x - s.width / 2, y: pt.y - s.height - 10, width: s.width, height: s.height)
    f.origin.x = min(max(f.minX, v.minX + 6), v.maxX - s.width - 6)
    f.origin.y = min(max(f.minY, v.minY + 6), v.maxY - s.height - 6)
    w.setFrame(f, display: true)
    mm.shown = false; mm.sampleAll = nil; mm.hover = nil; mm.openedAt = Date()
    w.orderFrontRegardless()
    isOpen = true
    ClockSound.play("clock-menu")
    DispatchQueue.main.async { [weak self] in withAnimation(calmNow ? .easeOut(duration: 0.12) : .spring(response: 0.32, dampingFraction: 0.74)) { self?.mm.shown = true } }
    watch()
  }

  func close() {
    guard isOpen, let w = win else { return }
    isOpen = false
    monitors.forEach { NSEvent.removeMonitor($0) }; monitors = []
    withAnimation(.easeIn(duration: 0.12)) { mm.shown = false }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.14) { [weak self] in
      guard let self, !self.isOpen else { return }
      w.orderOut(nil)
      self.mm.sampleAll = nil; self.mm.hover = nil
    }
  }

  /** A click anywhere else, Esc, or 1Password or Signal coming to the front closes it. Nothing is swallowed. */
  private func watch() {
    guard monitors.isEmpty else { return }
    if let g = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown, .keyDown], handler: { [weak self] e in
      if Protected.front, e.type == .keyDown { return }   // Master 1.88: a key with 1Password or Signal in front is never read or kept
      DispatchQueue.main.async { if e.type != .keyDown || e.keyCode == 53 { self?.close() } }
    }) { monitors.append(g) }
    if let l = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown, .keyDown], handler: { [weak self] e in
      if Protected.front, e.type == .keyDown { return e }   // Master 1.88: a key with 1Password or Signal in front is never read
      if e.type == .keyDown { if e.keyCode == 53 { self?.close() }; return e }
      if e.window !== self?.win { DispatchQueue.main.async { self?.close() } }
      return e
    }) { monitors.append(l) }
    let t = Timer(timeInterval: 0.5, repeats: true) { [weak self] tm in
      guard let self, self.isOpen else { tm.invalidate(); return }
      if Protected.front || MacState.locked() { self.close() }
    }
    RunLoop.main.add(t, forMode: .common)
  }
}
