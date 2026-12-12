import Foundation
import CoreGraphics

// The Dynamic Orb's island side, the numbers (the developer, 11 Dec 2026: "Drag onto the Dynamic Island to dock (blob on the island,
// branches fold in); drag out restores the last spot", "the island squeezes, swells and pops the orb out", "Settings: the Dynamic
// Island morphs into a centred settings panel"). Pure values only (tests/orbit-island-test.sh): no window, no clock of its own,
// no sound played. OrbitIslandView.swift draws them, OrbitIsland.swift owns the windows and the hooks into the island.
//
// Everything here is ported from the approved prototype (ps-handover-notes/orbit-prototype/dist/index.html), with its own
// names in the comments: its Spring class stepped at 240 Hz, the island's two springs ISL (its size) and ISQ (its squash), the
// docked orb's dockK, the glide of dock(), popOut()'s squeeze, swell and pop, and the settings bloom SP.m with renderSP's shape.
// Points are in a top left origin space (x right, y down), as the stage window and the island's own panel draw them.
// Every frame is a pure function of the state after a number of steps, so the frame proofs draw the very frames the live
// animation shows.

enum OrbitIslandCore {
  static func clamp(_ v: Double, _ a: Double, _ b: Double) -> Double { max(a, min(b, v)) }
  static func lerp(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }
  static func smooth(_ a: Double, _ b: Double, _ x: Double) -> Double { let t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }

  // MARK: - the prototype's spring

  /// A damped spring (the prototype's Spring class): stiffness k, damping c, unit mass, stepped at 240 Hz inside each frame.
  struct Spring: Equatable {
    var x: Double
    var v = 0.0
    var k: Double
    var c: Double
    var eps: Double
    private(set) var t: Double
    private(set) var rest = true
    init(_ x: Double, _ k: Double, _ c: Double, eps: Double = 0.002) { self.x = x; t = x; self.k = k; self.c = c; self.eps = eps }
    mutating func aim(_ to: Double) { if to != t { t = to; rest = false } }
    mutating func snap(_ to: Double) { x = to; t = to; v = 0; rest = true }
    mutating func kick(_ dv: Double) { v += dv; rest = false }
    mutating func tune(_ k: Double, _ c: Double) { self.k = k; self.c = c }
    mutating func step(_ h: Double, _ n: Int) {
      guard !rest else { return }
      for _ in 0..<n { let a = -k * (x - t) - c * v; v += a * h; x += v * h }
      if abs(x - t) < eps && abs(v) < eps * 20 { x = t; v = 0; rest = true }
    }
  }
  /// One frame's time cut into 240 Hz steps (the prototype's frame(): dt held between 0.5 and 50 ms).
  static func slices(_ dt: Double) -> (h: Double, n: Int) {
    let d = clamp(dt, 0.0005, 0.05)
    let n = max(1, Int((d * 240).rounded(.up)))
    return (d / Double(n), n)
  }

  // MARK: - the prototype's numbers

  enum K {
    /// ISL, the island's own size spring, and ISQ, its squash when the orb goes in or comes out.
    static let islK = 380.0, islC = 14.0, isqK = 320.0, isqC = 11.0
    /// Over the island while dragged: it opens up to take the orb (ISL.tune(300, 16), 1.08).
    static let hoverK = 300.0, hoverC = 16.0, hoverScale = 1.08
    /// The ring round the island that says "drop it here" (.island.receive::after: 4 points out, 2 points wide, a 26 point glow).
    static let ringOut = 4.0, ringWidth = 2.0, ringGlow = 26.0
    /// popOut(): squeeze to 0.9 (230, 21), 320 ms later swell to 1.1 (170, 15), at 600 ms pop back to 1 (380, 14) with a squash kick.
    static let squeezeTo = 0.9, squeezeK = 230.0, squeezeC = 21.0, swellAt = 0.32, swellTo = 1.1, swellK = 170.0, swellC = 15.0, popAt = 0.6, popKick = 2.6
    /// dock(): the orb glides in (200, 22) while it shrinks (210, 21); on arrival the island squashes (2.4) and bumps (1.2).
    static let dockGlideK = 200.0, dockGlideC = 22.0, dockK = 210.0, dockC = 21.0, dockSquash = 2.4, dockBump = 1.2
    /// undock() and leaveIsland(): a click squeezes the island to 0.9 (300, 16) for 160 ms; as the orb leaves it holds 0.92 for
    /// 170 ms, then springs back (380, 13) with a squash the other way (2.6).
    static let clickTo = 0.9, clickHold = 0.16, leaveTo = 0.92, leaveHold = 0.17, leaveK = 380.0, leaveC = 13.0, leaveKick = 2.6
    /// The settings bloom SP.m: out of the island (125, 13.5), back into it (260, 30); then the island lands (0.92, a kick of 1.5).
    static let openK = 125.0, openC = 13.5, closeK = 260.0, closeC = 30.0, landFrom = 0.92, landKick = 1.5
    /// The docked orb is 20 points across in the prototype's 32 point island; the orb's drawing is laid out at 88.
    static let blob = 20.0, blobIsland = 32.0, design = 88.0
    /// The settings panel (computePanel): 580 wide, 14 under the island, 42 percent of the spare room above it. The prototype's
    /// 540 points of height grew by the on and off switch's row and the two tabs (Look, Layout).
    static let panelW = 580.0, panelH = 620.0, panelGap = 14.0, panelLift = 0.42, panelRadius = 22.0
    /// The dim behind the panel (#dim: rgba(6, 4, 8, 0.4)).
    static let dim = 0.4
    /// The developer's Q7 (1.88 orbfix): a click outside the settings panel only closes it. The dim takes the click, as the
    /// prototype's #dim does, so it never reaches what is under it. false: the 1.88 Orbit way (it closes and passes through).
    static let swallowOutside = true
    static let accent = "#EC4E86", surface = "#161016"
  }

  // MARK: - states and colours

  /// What a chat is doing, the three states the orb shows (OrbState without closed).
  enum State: String, CaseIterable { case working, done, need }
  /// The docked blob's colour follows the worst state: needs you, then working, then done. Nil with no chat.
  static func worst(_ s: [State]) -> State? { s.contains(.need) ? .need : s.contains(.working) ? .working : s.contains(.done) ? .done : nil }
  static func worst(working: Int, done: Int, need: Int) -> State? { need > 0 ? .need : working > 0 ? .working : done > 0 ? .done : nil }

  struct RGB: Equatable { var r: Double; var g: Double; var b: Double }
  /// "#rrggbb" in either case, else nil.
  static func rgb(_ hex: String) -> RGB? {
    guard hex.count == 7, hex.hasPrefix("#"), let n = UInt32(hex.dropFirst(), radix: 16) else { return nil }
    return RGB(r: Double((n >> 16) & 0xff) / 255, g: Double((n >> 8) & 0xff) / 255, b: Double(n & 0xff) / 255)
  }
  static func hex(_ c: RGB) -> String {
    func p(_ v: Double) -> Int { Int((clamp(v, 0, 1) * 255).rounded()) }
    return String(format: "#%02X%02X%02X", p(c.r), p(c.g), p(c.b))
  }
  /// A colour to store: upper case "#RRGGBB", or nil when it is not a colour.
  static func tidy(_ hex: String) -> String? { rgb(hex).map { OrbitIslandCore.hex($0) } }
  /// The prototype's hexToHsl: hue in degrees, saturation and lightness in percent.
  static func hexToHsl(_ hex: String) -> (h: Double, s: Double, l: Double)? {
    guard let c = rgb(hex) else { return nil }
    let mx = max(c.r, c.g, c.b), mn = min(c.r, c.g, c.b), l = (mx + mn) / 2
    var h = 0.0, s = 0.0
    if mx != mn {
      let d = mx - mn
      s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
      h = mx == c.r ? (c.g - c.b) / d + (c.g < c.b ? 6 : 0) : mx == c.g ? (c.b - c.r) / d + 2 : (c.r - c.g) / d + 4
      h *= 60
    }
    return (h, s * 100, l * 100)
  }
  /// The prototype's hslToHex.
  static func hslToHex(_ h: Double, _ s: Double, _ l: Double) -> String {
    let s = s / 100, l = l / 100
    func f(_ n: Double) -> Double {
      let k = (n + h / 30).truncatingRemainder(dividingBy: 12), a = s * min(l, 1 - l)
      return l - a * max(-1, min(k - 3, 9 - k, 1))
    }
    return hex(RGB(r: f(0), g: f(8), b: f(4)))
  }

  /// The three state colours in use.
  struct Palette: Equatable {
    var working = def.working, done = def.done, need = def.need
    func hex(_ s: State) -> String { s == .working ? working : s == .done ? done : need }
  }

  // MARK: - what the settings panel edits

  /// The part of the orb's settings the panel shows (OrbitPrefs carries the rest untouched).
  struct Prefs: Equatable {
    var enabled = true
    var working = "#FF9F1A", done = "#34D27B", need = "#FF4D5E"
    var size = 56.0, branch = 120.0
    var layout = Layout.branches
    var palette: Palette { Palette(working: working, done: done, need: need) }
    func hex(_ s: State) -> String { palette.hex(s) }
    mutating func set(_ s: State, _ hex: String) {
      guard let h = OrbitIslandCore.tidy(hex) else { return }
      switch s { case .working: working = h; case .done: done = h; case .need: need = h }
    }
    /// Colours tidied and sizes held inside their sliders, whatever came in.
    func checked() -> Prefs {
      var p = self
      p.working = OrbitIslandCore.tidy(working) ?? OrbitIslandCore.def.working
      p.done = OrbitIslandCore.tidy(done) ?? OrbitIslandCore.def.done
      p.need = OrbitIslandCore.tidy(need) ?? OrbitIslandCore.def.need
      p.size = OrbitIslandCore.clamp(size.isFinite ? size : OrbitIslandCore.def.size, sizeRange.lowerBound, sizeRange.upperBound)
      p.branch = OrbitIslandCore.clamp(branch.isFinite ? branch : OrbitIslandCore.def.branch, branchRange.lowerBound, branchRange.upperBound)
      return p
    }
    /// "Reset to defaults": the colours, sizes and layout of the prototype's DEF. On or off stays as it is.
    func reset() -> Prefs { var p = Prefs(); p.enabled = enabled; return p }
  }
  /// The prototype's DEF.
  static let def = Prefs()
  /// The prototype's PRESETS, six for each state.
  static func presets(_ s: State) -> [String] {
    switch s {
    case .working: return ["#FF9F1A", "#FFC21F", "#FF7A3D", "#8AB4FF", "#A35BFF", "#1FE0FF"]
    case .done: return ["#34D27B", "#3DFF7A", "#1FE0FF", "#8AB4FF", "#F4F1EA", "#A35BFF"]
    case .need: return ["#FF4D5E", "#FF2E3E", "#FF3DC8", "#FFD21F", "#FF7A9C", "#A35BFF"]
    }
  }
  static func label(_ s: State) -> String { s == .working ? "Working" : s == .done ? "Done" : "Needs you" }
  static func isPreset(_ hex: String, _ s: State) -> Bool { presets(s).contains((tidy(hex) ?? "").uppercased()) }
  static let sizeRange = 40.0...88.0, branchRange = 70.0...220.0, hueRange = 0.0...360.0, litRange = 30.0...78.0
  /// The custom colour is always this saturated (the prototype's hslToHex(hue, 90, brightness)).
  static let customSat = 90.0
  static func px(_ v: Double) -> String { "\(Int(v.rounded())) px" }
  /// A slider: the whole number under a point along its track, and back.
  static func sliderValue(_ fraction: Double, _ r: ClosedRange<Double>) -> Double { (r.lowerBound + (r.upperBound - r.lowerBound) * clamp(fraction, 0, 1)).rounded() }
  static func sliderFraction(_ v: Double, _ r: ClosedRange<Double>) -> Double { clamp((v - r.lowerBound) / (r.upperBound - r.lowerBound), 0, 1) }
  /// The custom sliders' start for a colour: its hue, and its brightness held inside the slider.
  static func customStart(_ hex: String) -> (hue: Double, lit: Double) {
    guard let c = hexToHsl(hex) else { return (30, 55) }
    return (c.h.rounded(), clamp(c.l.rounded(), litRange.lowerBound, litRange.upperBound))
  }

  // MARK: - where the orb docks

  struct DockIn: Equatable {
    /// The island's resting shape on screen, or nil while it is not on screen (off, nothing to show, hidden by its line, away).
    var shape: CGRect?
    /// Over a full screen app the island sits in the black bar or drops under the menu bar: no docking there.
    var fullScreen = false
    var protectedFront = false
    /// A card has taken the island's place (a check-in, the Sleep chooser, the orb's own settings).
    var cardOut = false
    /// Sleep mode or the lock screen is over everything, or the start scene holds the island off.
    var covered = false
  }
  /// The island's frame to drop the orb on, or nil when there is no island to dock into right now.
  static func dockRect(_ i: DockIn) -> CGRect? {
    guard let s = i.shape, s.width > 1, s.height > 1, !i.fullScreen, !i.protectedFront, !i.cardOut, !i.covered else { return nil }
    return s
  }
  /// The ring and the opening up show from here on; the soft "it will take it" tone plays once each time the orb comes this near.
  static func receives(was: Bool, _ p: Double) -> Bool { was ? p >= 0.5 : p >= 0.85 }

  // MARK: - the docked blob: a small bubble of the island's own black beside it

  /// The docked orb sits beside the island as its own small bubble (the island's rows, its hover view and its clicks stay
  /// exactly as they are, and the bubble can always be clicked or dragged, also while the island is open).
  struct BubbleIn: Equatable {
    /// The island's shape on screen where its animation ends (it follows the island's edge as it opens), nil when it is not showing.
    var island: CGRect?
    /// Where the island rests when it does show (the bubble waits there alone while the island has nothing to show).
    var home: CGRect
    /// The island's closed row inside its shape: its top (the notch's height on a notch island) and its height.
    var rowTop: CGFloat
    var rowH: CGFloat
    var screen: CGRect
    /// Off, away, hidden by its line, over a full screen app, 1Password or Signal in front, a card in the island's place, asleep.
    var hidden = false
  }
  struct BubblePlace: Equatable {
    var centre: CGPoint
    var d: CGFloat
    /// -1 left of the island, 1 right of it, 0 alone.
    var side: Int
  }
  static let bubbleGap: CGFloat = 6
  /// The bubble's size beside a row this high, and the little orb inside it (20 in the prototype's 32 point island).
  static func bubbleSize(row h: CGFloat) -> CGFloat { max(22, min(30, (h - 4).rounded())) }
  static func blobSize(bubble d: CGFloat) -> CGFloat { max(13, (d * CGFloat(K.blob / K.blobIsland)).rounded()) }
  static func bubble(_ i: BubbleIn) -> BubblePlace? {
    guard !i.hidden else { return nil }
    let d = bubbleSize(row: i.rowH)
    guard let s = i.island else {
      return BubblePlace(centre: CGPoint(x: i.home.midX, y: i.home.minY + i.rowTop + min(i.rowH, max(1, i.home.height - i.rowTop)) / 2), d: d, side: 0)
    }
    let y = s.minY + i.rowTop + i.rowH / 2
    let left = s.minX - bubbleGap - d / 2
    if left - d / 2 >= i.screen.minX + 4 { return BubblePlace(centre: CGPoint(x: left, y: y), d: d, side: -1) }
    return BubblePlace(centre: CGPoint(x: s.maxX + bubbleGap + d / 2, y: y), d: d, side: 1)
  }

  /// A press on the bubble that moves past this is a drag, not a click (O12).
  static let dragStart = 16.0
  /// While it is dragged the bubble stretches after the pointer like a drop on a thread: half way at first, then less and less.
  static func pull(_ dx: Double, _ dy: Double) -> (x: Double, y: Double) {
    let len = (dx * dx + dy * dy).squareRoot()
    guard len > 0.01 else { return (0, 0) }
    let out = len <= dragStart ? len * 0.5 : min(46, dragStart * 0.5 + (len - dragStart) * 0.3)
    return (dx / len * out, dy / len * out)
  }
  /// How hard the island is squeezed while the bubble is pulled (0 to 1 at 90 points).
  static func pullSqueeze(_ dx: Double, _ dy: Double) -> Double { clamp((dx * dx + dy * dy).squareRoot() / 90, 0, 1) }
  /// The drag's momentum when the bubble is let go (the prototype's throwIt): over the last 90 ms, nothing if the hand had
  /// stopped for 60 ms, never over 4200 points a second.
  static func flingVelocity(_ samples: [(t: Double, x: Double, y: Double)], now: Double) -> (dx: Double, dy: Double) {
    let s = samples.filter { now - $0.t <= 0.09 }
    guard s.count > 1, let a = s.first, let b = s.last, now - b.t < 0.06, b.t - a.t > 0.008 else { return (0, 0) }
    var vx = (b.x - a.x) / (b.t - a.t), vy = (b.y - a.y) / (b.t - a.t)
    let sp = (vx * vx + vy * vy).squareRoot(), cap = 4200.0
    if sp > cap { vx *= cap / sp; vy *= cap / sp }
    return (vx, vy)
  }

  // MARK: - the island's own motion (drawn only: its real size never changes)

  /// The island's size (ISL), squash (ISQ) and its drop here ring, stepped each frame while anything moves.
  struct IslandFx: Equatable {
    var isl = Spring(1, K.islK, K.islC)
    var isq = Spring(0, K.isqK, K.isqC)
    /// The ring's opacity follows how near the orb is (the prototype's 0.2 s fade).
    var ring = Spring(0, 620, 50, eps: 0.004)
    /// Sideways towards the orb, in points (signed).
    var lean = Spring(0, K.hoverK, 30, eps: 0.01)
    var rest: Bool { isl.rest && isq.rest && ring.rest && lean.rest }
    /// The drawn scale, anchored at the island's top centre (the prototype's transform origin 50% 0), held to sane bounds.
    var sx: Double { OrbitIslandCore.clamp(isl.x * (1 + isq.x), 0.75, 1.3) }
    var sy: Double { OrbitIslandCore.clamp(isl.x * (1 - isq.x), 0.75, 1.3) }
    var glow: Double { OrbitIslandCore.clamp(ring.x, 0, 1) }
    var dx: Double { OrbitIslandCore.clamp(lean.x, -6, 6) }
    mutating func step(_ dt: Double) {
      let (h, n) = OrbitIslandCore.slices(dt)
      isl.step(h, n); isq.step(h, n); ring.step(h, n); lean.step(h, n)
    }
    /// The orb is p near (0 far, 1 over the island), `side` from -1 (left of the island) to 1 (right of it).
    mutating func hover(_ p: Double, side: Double = 0) {
      let q = OrbitIslandCore.clamp(p, 0, 1)
      isl.tune(K.hoverK, K.hoverC); isl.aim(1 + (K.hoverScale - 1) * q)
      ring.aim(q)
      lean.aim(3 * q * OrbitIslandCore.clamp(side, -1, 1))
    }
    /// The orb went in.
    mutating func absorbed() { calm(); isq.kick(K.dockSquash); isl.kick(K.dockBump) }
    /// The bubble is being pulled (0 to 1): the island draws in a little, towards it.
    mutating func pulled(_ q: Double, side: Double) { ring.aim(0); isl.tune(K.hoverK, K.hoverC); isl.aim(1 - (1 - K.squeezeTo) * OrbitIslandCore.clamp(q, 0, 1)); lean.aim(3 * q * OrbitIslandCore.clamp(side, -1, 1)) }
    mutating func squeeze() { ring.aim(0); lean.aim(0); isl.tune(K.squeezeK, K.squeezeC); isl.aim(K.squeezeTo) }
    mutating func swell() { isl.tune(K.swellK, K.swellC); isl.aim(K.swellTo) }
    /// The first run's pop: back to its size with a squash.
    mutating func pop() { calm(); isq.kick(K.popKick) }
    /// A click on the blob: it draws in before it lets go.
    mutating func press() { ring.aim(0); lean.aim(0); isl.tune(K.hoverK, K.hoverC); isl.aim(K.clickTo) }
    /// The orb leaves (a click or a drag out): held a little small, then `settle` springs it back.
    mutating func leave() { ring.aim(0); lean.aim(0); isl.tune(K.hoverK, K.hoverC); isl.aim(K.leaveTo) }
    mutating func settle() { isl.tune(K.leaveK, K.leaveC); isl.aim(1); isq.kick(-K.leaveKick) }
    /// The settings panel is back in the island: it lands a little small and springs out (ISL.snap(0.92), kick 1.5).
    mutating func landed() { calm(); isl.snap(K.landFrom); isl.aim(1); isl.kick(K.landKick) }
    /// Back to rest on its own spring (a pull let go without a throw).
    mutating func ease() { calm() }
    /// At rest at once (the island left the screen, 1Password or Signal came to the front).
    mutating func stop() { isl.snap(1); isq.snap(0); ring.snap(0); lean.snap(0); isl.tune(K.islK, K.islC) }
    private mutating func calm() { isl.tune(K.islK, K.islC); isl.aim(1); ring.aim(0); lean.aim(0) }
  }

  /// The bubble's own motion: it grows out of the island's side, breathes with the island, stretches after the pointer.
  struct BubbleFx: Equatable {
    /// 0 gone, 1 there (the prototype's appear spring, 210 and 14: a small bounce as it buds).
    var appear = Spring(0, 210, 14)
    /// Its size with the island's breaths (squeeze 0.9, swell 1.1) and its own bump when the orb lands in it.
    var size = Spring(1, K.islK, K.islC)
    var px = Spring(0, 420, 26, eps: 0.02), py = Spring(0, 420, 26, eps: 0.02)
    var rest: Bool { appear.rest && size.rest && px.rest && py.rest }
    var scale: Double { OrbitIslandCore.clamp(appear.x, 0, 1.3) * OrbitIslandCore.clamp(size.x, 0.6, 1.4) }
    var alpha: Double { OrbitIslandCore.clamp(appear.x * 1.6, 0, 1) }
    mutating func step(_ dt: Double) {
      let (h, n) = OrbitIslandCore.slices(dt)
      appear.step(h, n); size.step(h, n); px.step(h, n); py.step(h, n)
    }
    mutating func show(_ on: Bool) { if on { appear.tune(210, 14) } else { appear.tune(320, 30) }; appear.aim(on ? 1 : 0) }
    mutating func set(_ on: Bool) { appear.snap(on ? 1 : 0) }
    mutating func landed() { size.tune(K.islK, K.islC); size.aim(1); size.kick(K.dockBump * 2.4) }
    mutating func squeeze() { size.tune(K.squeezeK, K.squeezeC); size.aim(K.squeezeTo - 0.04) }
    mutating func swell() { size.tune(K.swellK, K.swellC); size.aim(K.swellTo + 0.06) }
    /// The orb leaves: the bubble is gone with it (the flying orb is the orb view's from here).
    mutating func let_go() { size.snap(1); appear.snap(0); px.snap(0); py.snap(0) }
    mutating func pull(_ x: Double, _ y: Double) { px.snap(x); py.snap(y) }
    mutating func back() { px.aim(0); py.aim(0); size.tune(K.islK, K.islC); size.aim(1) }
  }

  // MARK: - sparks

  /// A small fixed random row, so the same run draws the same sparks (the frame proofs are repeatable).
  struct Rng: Equatable {
    var s: UInt64
    mutating func next() -> Double {
      s = s &* 6364136223846793005 &+ 1442695040888963407
      return Double((s >> 33) & 0x7fff_ffff) / Double(0x8000_0000)
    }
  }
  struct Particle: Equatable {
    var x: Double, y: Double, vx: Double, vy: Double
    var life = 1.0
    var decay: Double, r: Double
    /// As drawn (the prototype's sparks): fading and shrinking with its life.
    var alpha: Double { OrbitIslandCore.clamp(life, 0, 1) * 0.9 }
    var radius: Double { r * (0.5 + OrbitIslandCore.clamp(life, 0, 1) * 0.5) }
  }

  // MARK: - the orb going into the island (the prototype's dock())

  /// A copy of the orb glides from where it was dropped into the bubble's spot while it shrinks to the blob; a neck joins them as
  /// they meet (it melts in). On arrival the island squashes, the bubble bumps and a few sparks fly.
  struct Absorb: Equatable {
    let orbSize: Double
    let blobSize: Double
    private(set) var time = 0.0
    private(set) var anchor: CGPoint
    let from: CGPoint
    private(set) var gx: Spring
    private(set) var gy: Spring
    /// dockK: 0 the orb at its own size, 1 the blob.
    private(set) var k = Spring(0, K.dockK, K.dockC)
    /// The orb is in: `done` is due, the bubble shows from now on.
    private(set) var arrived = false
    private(set) var particles: [Particle] = []
    private var rng: Rng

    init(from: CGPoint, anchor: CGPoint, orbSize: Double, blobSize: Double = K.blob, seed: UInt64 = 7) {
      self.from = from; self.anchor = anchor; self.orbSize = max(8, orbSize); self.blobSize = max(4, blobSize)
      gx = Spring(Double(from.x), K.dockGlideK, K.dockGlideC, eps: 0.05); gy = Spring(Double(from.y), K.dockGlideK, K.dockGlideC, eps: 0.05)
      gx.aim(Double(anchor.x)); gy.aim(Double(anchor.y))
      k.aim(1)
      rng = Rng(s: seed)
    }
    var orb: CGPoint { CGPoint(x: gx.x, y: gy.x) }
    /// The prototype's lerp(size, 20, dockK).
    var diameter: Double { max(4, OrbitIslandCore.lerp(orbSize, blobSize, k.x)) }
    var docked: Double { OrbitIslandCore.clamp(k.x, 0, 1) }
    var orbShown: Bool { !arrived }
    /// Nothing left to draw: the stage can go.
    var over: Bool { arrived && particles.isEmpty }
    /// The neck between the bubble's spot and the orb while they are close.
    var neck: (from: CGPoint, to: CGPoint, width: Double)? {
      guard orbShown else { return nil }
      let o = orb, d = Double(hypot(o.x - anchor.x, o.y - anchor.y)), reach = blobSize * 3.4
      guard d > 1, d < reach else { return nil }
      let w = blobSize * 0.72 * pow(1 - d / reach, 1.4)
      return w > 0.6 ? (anchor, o, w) : nil
    }
    /// One frame on. `anchor`: the bubble's spot now (the island may still be settling). True in the step where it arrives.
    mutating func step(_ dt: Double, fx: inout IslandFx, bubble: inout BubbleFx, anchor a: CGPoint? = nil) -> Bool {
      let (h, n) = OrbitIslandCore.slices(dt)
      let d = h * Double(n)
      var landed = false
      if let a, a != anchor { anchor = a; if !arrived { gx.aim(Double(a.x)); gy.aim(Double(a.y)) } }
      if !arrived {
        gx.step(h, n); gy.step(h, n); k.step(h, n)
        if gx.rest && gy.rest {
          arrived = true; landed = true
          fx.absorbed(); bubble.set(true); bubble.landed()
          for _ in 0..<10 {
            let ang = rng.next() * 2 * Double.pi, s = 30 + rng.next() * 60
            particles.append(Particle(x: Double(anchor.x), y: Double(anchor.y), vx: cos(ang) * s, vy: sin(ang) * s, decay: 1.6 + rng.next(), r: 1 + rng.next() * 1.6))
          }
        }
      }
      let drag = pow(0.94, d * 60)
      var i = particles.count - 1
      while i >= 0 {
        particles[i].life -= particles[i].decay * d
        if particles[i].life <= 0 { particles.remove(at: i) } else {
          particles[i].x += particles[i].vx * d; particles[i].y += particles[i].vy * d
          particles[i].vx *= drag; particles[i].vy *= drag
        }
        i -= 1
      }
      time += d
      return landed
    }
    /// Every point this can draw on (the orb with its glow, the neck, the sparks), for the stage and the frame diffs.
    static func area(from: CGPoint, anchor: CGPoint, orbSize: Double) -> CGRect {
      let m = CGFloat(max(72, orbSize * 0.9 + 24))
      return CGRect(x: min(anchor.x, from.x), y: min(anchor.y, from.y), width: abs(from.x - anchor.x), height: abs(from.y - anchor.y)).insetBy(dx: -m, dy: -m)
    }
  }

  // MARK: - the orb leaving the island (O12 launch, the first run's pop out)

  /// The island's side of every way out: it squeezes (the first run also swells), then lets the orb go. From the hand over on,
  /// the flight is the orb view's (the arc, the trail, the landing, the whoosh).
  struct Launch: Equatable {
    enum Kind: Equatable {
      case click      // one click on the bubble: a 160 ms squeeze, then off (the prototype's undock)
      case first      // the first run: squeeze, 320 ms later swell, off at 600 ms (the prototype's popOut)
      case drag       // dragged out: off at once, the orb is under the pointer from now on (the prototype's dragOut)
    }
    enum Cue: Equatable { case squeeze, swell, release }
    let kind: Kind
    private(set) var time = 0.0
    private(set) var released = false
    /// The island is itself again (after a click or a drag it holds a little small for 170 ms first).
    private(set) var over = false
    private var squeezed = false, swelled = false
    init(_ kind: Kind) { self.kind = kind }
    var releaseAt: Double { kind == .first ? K.popAt : kind == .click ? K.clickHold : 0 }
    mutating func step(_ dt: Double, fx: inout IslandFx, bubble: inout BubbleFx) -> [Cue] {
      var cues: [Cue] = []
      let (h, n) = OrbitIslandCore.slices(dt)
      if kind != .drag, !squeezed {
        squeezed = true
        if kind == .first { fx.squeeze() } else { fx.press() }
        bubble.squeeze(); cues.append(.squeeze)
      }
      if kind == .first, !swelled, time >= K.swellAt { swelled = true; fx.swell(); bubble.swell(); cues.append(.swell) }
      if !released, time >= releaseAt {
        released = true
        if kind == .first { fx.pop(); over = true } else { fx.leave() }
        bubble.let_go(); cues.append(.release)
      } else if released, !over, time >= releaseAt + K.leaveHold { over = true; fx.settle() }
      time += h * Double(n)
      return cues
    }
  }
  // MARK: - everything that moves, stepped together

  /// The island's motion, the bubble's, the orb's copy going in, a way out and the settings bloom: one frame at a time, the
  /// same for the live windows (OrbitIsland.swift) and the frame proofs.
  struct Scene: Equatable {
    enum Event: Equatable {
      case absorbed            // the orb is in the island: the blob shows, the caller's `done`
      case absorbOver          // its last spark has gone: the stage can go
      case squeeze, swell      // the island's breaths before it lets the orb go (their sounds)
      case released            // the orb leaves now: the hand over to the orb view
      case bloomOpen           // the settings panel has settled
      case bloomClosed         // the settings panel is back in the island (the island lands)
    }
    var fx = IslandFx()
    var bubble = BubbleFx()
    private(set) var absorb: Absorb?
    private(set) var launch: Launch?
    private(set) var bloom = Bloom()
    /// Nothing moves: the clock can stop.
    var rest: Bool { fx.rest && bubble.rest && absorb == nil && launch == nil && !bloom.moving }
    var bloomValue: Double { bloom.value }
    var bloomPhase: Bloom.Phase { bloom.phase }

    mutating func startAbsorb(from: CGPoint, anchor: CGPoint, orbSize: Double, blobSize: Double, seed: UInt64 = 7) {
      absorb = Absorb(from: from, anchor: anchor, orbSize: orbSize, blobSize: blobSize, seed: seed)
      launch = nil
    }
    mutating func startLaunch(_ k: Launch.Kind) { launch = Launch(k); absorb = nil }
    mutating func openBloom() { bloom.open() }
    mutating func closeBloom() { bloom.close() }
    mutating func jumpBloom(open: Bool) { bloom.jump(open: open) }
    /// Everything at rest at once (1Password or Signal in front, the island gone): the bubble as told, nothing else left.
    mutating func stop(bubbleOn: Bool) { fx.stop(); bubble = BubbleFx(); bubble.set(bubbleOn); absorb = nil; launch = nil; bloom.jump(open: false) }

    mutating func step(_ dt: Double, anchor: CGPoint? = nil) -> [Event] {
      var out: [Event] = []
      if var a = absorb {
        if a.step(dt, fx: &fx, bubble: &bubble, anchor: anchor) { out.append(.absorbed) }
        if a.over { absorb = nil; out.append(.absorbOver) } else { absorb = a }
      }
      if var l = launch {
        for c in l.step(dt, fx: &fx, bubble: &bubble) {
          switch c { case .squeeze: out.append(.squeeze); case .swell: out.append(.swell); case .release: out.append(.released) }
        }
        launch = l.over ? nil : l
      }
      if bloom.moving {
        let was = bloom.phase
        if bloom.step(dt) { fx.landed(); out.append(.bloomClosed) } else if was == .opening, bloom.phase == .open { out.append(.bloomOpen) }
      }
      fx.step(dt); bubble.step(dt)
      return out
    }
  }

  /// How far round its shape the island's own motion draws: the swell (8 percent, more at the pop), the ring and its glow.
  static func islandReach(_ shape: CGRect) -> CGRect {
    let gx = shape.width * 0.16 + CGFloat(K.ringOut + K.ringWidth + K.ringGlow) + 8, gy = shape.height * 0.3 + CGFloat(K.ringOut + K.ringWidth + K.ringGlow) + 8
    return shape.insetBy(dx: -gx, dy: -gy)
  }

  // MARK: - the layouts (O11, O13: the Layout tab)

  /// OrbLayout's values, in the Layout tab's order. Branches is the default.
  enum Layout: String, CaseIterable { case branches, straight, grid, stack, ring, dots }
  static func name(_ l: Layout) -> String {
    switch l {
    case .branches: return "Branches"
    case .straight: return "Straight branches"
    case .grid: return "Grid"
    case .stack: return "Stack"
    case .ring: return "Ring"
    case .dots: return "Dots"
    }
  }
  static func line(_ l: Layout) -> String {
    switch l {
    case .branches: return "Curved branches out to each chat"
    case .straight: return "Even straight lines, all one length"
    case .grid: return "A tidy card with a cell per chat"
    case .stack: return "A slim list hanging from the orb"
    case .ring: return "Chats spaced evenly around the orb"
    case .dots: return "Minimal dots in orbit, names on hover"
    }
  }
  /// A layout's mini preview: the prototype's THUMB drawings, laid out in its 120 by 72 box and scaled to fit.
  struct Mini: Equatable {
    struct Line: Equatable { var from: CGPoint; var c1: CGPoint; var c2: CGPoint; var to: CGPoint; var state: State }
    var orb: CGPoint
    var orbR: CGFloat
    /// Each chat's shape and state (a pill, a cell, a capsule or a dot).
    var chats: [CGRect]
    var states: [State]
    /// The lines from the circle (Branches curved, Straight branches straight, Ring faint spokes).
    var lines: [Line]
    /// The card behind the cells (Grid).
    var card: CGRect?
  }
  static let miniBox = CGSize(width: 120, height: 72)
  /// `turn`: how far Ring and Dots have turned round the circle (radians; they turn slowly while the panel is open).
  static func mini(_ l: Layout, in s: CGSize, turn: Double = 0) -> Mini {
    let k = min(s.width / miniBox.width, s.height / miniBox.height)
    let ox = (s.width - miniBox.width * k) / 2, oy = (s.height - miniBox.height * k) / 2
    func P(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: ox + CGFloat(x) * k, y: oy + CGFloat(y) * k) }
    func R(_ x: Double, _ y: Double, _ w: Double, _ h: Double) -> CGRect { CGRect(x: ox + CGFloat(x) * k, y: oy + CGFloat(y) * k, width: CGFloat(w) * k, height: CGFloat(h) * k) }
    let three: [State] = [.working, .done, .need], four: [State] = [.working, .done, .need, .working], five: [State] = [.working, .done, .need, .working, .done]
    switch l {
    case .branches:
      let ys = [16.0, 36, 56]
      return Mini(orb: P(96, 36), orbR: 8 * k, chats: ys.map { R(12, $0 - 5, 44, 10) }, states: three,
                  lines: ys.enumerated().map { Mini.Line(from: P(88, 36), c1: P(74, 36), c2: P(70, $1), to: P(56, $1), state: three[$0]) }, card: nil)
    case .straight:
      let ends: [(Double, Double, Double, Double)] = [(89, 32, 58, 14), (88, 36, 54, 36), (89, 40, 58, 58)]
      return Mini(orb: P(96, 36), orbR: 8 * k, chats: [R(14, 9, 44, 10), R(10, 31, 44, 10), R(14, 53, 44, 10)], states: three,
                  lines: ends.enumerated().map { Mini.Line(from: P($1.0, $1.1), c1: P($1.0, $1.1), c2: P($1.2, $1.3), to: P($1.2, $1.3), state: three[$0]) }, card: nil)
    case .grid:
      return Mini(orb: P(100, 58), orbR: 8 * k, chats: [R(18, 14, 35, 17), R(57, 14, 35, 17), R(18, 35, 35, 17), R(57, 35, 35, 17)], states: four, lines: [], card: R(12, 8, 86, 50))
    case .stack:
      return Mini(orb: P(18, 16), orbR: 8 * k, chats: (0..<4).map { R(32, 9 + 15 * Double($0), 76, 11) }, states: four, lines: [], card: nil)
    case .ring:
      let at = (0..<5).map { i -> (Double, Double) in let a = -Double.pi / 2 + Double(i) * 2 * Double.pi / 5 + turn; return (60 + cos(a) * 30, 36 + sin(a) * 24) }
      return Mini(orb: P(60, 36), orbR: 8 * k, chats: at.map { R($0.0 - 9, $0.1 - 3.5, 18, 7) }, states: five,
                  lines: at.enumerated().map { Mini.Line(from: P(60, 36), c1: P(60, 36), c2: P($1.0, $1.1), to: P($1.0, $1.1), state: five[$0]) }, card: nil)
    case .dots:
      let at = (0..<5).map { i -> (Double, Double) in let a = Double(i) * 2 * Double.pi / 5 + turn; return (60 + cos(a) * 17, 36 + sin(a) * 17) }
      return Mini(orb: P(60, 36), orbR: 9 * k, chats: at.map { R($0.0 - 2.8, $0.1 - 2.8, 5.6, 5.6) }, states: five, lines: [], card: nil)
    }
  }

  // MARK: - the chats in the expanded island (O14)

  /// The slim row at the foot of the open island, and the list it opens into. Names and states only, never a chat's words.
  struct Chat: Equatable { var id: String; var title: String; var source: String; var state: State }
  /// The row's words (the prototype's): "No chats running", "1 chat running", "4 chats running".
  static func running(_ n: Int) -> String { n <= 0 ? "No chats running" : n == 1 ? "1 chat running" : "\(n) chats running" }
  /// A chat's state as the list says it (the prototype's META).
  static func meta(_ s: State) -> String { s == .working ? "Working" : s == .done ? "Done, your turn" : "Needs an answer" }
  /// Where a chat runs, as the list names it.
  static func sourceName(_ raw: String) -> String {
    switch raw { case "claude": return "Claude Code"; case "codex": return "Codex"; case "orca": return "Orca"; default: return "CLI" }   // The developer: never "Terminal"
  }
  static let listTitle = "Chats PS thinks you are working on", listEmpty = "No chats running right now."
  static func counts(_ chats: [Chat]) -> (working: Int, done: Int, need: Int) {
    (chats.filter { $0.state == .working }.count, chats.filter { $0.state == .done }.count, chats.filter { $0.state == .need }.count)
  }
  /// The row is 32 high with 8 above it; the list shows up to four chats (more scroll), under its small heading.
  static let rowH: CGFloat = 32, rowGap: CGFloat = 8, itemH: CGFloat = 36, listHead: CGFloat = 24, listMax = 4
  /// How much taller the open island is for the row (nothing with the orb off or no chat running).
  static func rowExtra(on: Bool, chats: Int) -> CGFloat { on && chats > 0 ? rowH + rowGap : 0 }
  /// The open island's height while it shows the list: the row, the heading and the chats (an empty line with none).
  static func listHeight(chats: Int) -> CGFloat { 10 + rowH + rowGap + listHead + CGFloat(max(1, min(listMax, chats))) * itemH + 10 }

  // MARK: - the settings bloom (the prototype's computePanel and renderSP)

  /// Where the panel opens on a screen this size: centred, under the top zone (the menu bar, the notch and an island at home).
  static func panelRect(screen: CGSize, zoneBottom: CGFloat) -> CGRect {
    let pw = min(CGFloat(K.panelW), screen.width - 24), top = zoneBottom + CGFloat(K.panelGap), avail = screen.height - 14 - top
    let ph = max(120, min(CGFloat(K.panelH), avail)), pt = top + max(0, (avail - ph) * CGFloat(K.panelLift))
    return CGRect(x: ((screen.width - pw) / 2).rounded(), y: pt.rounded(), width: pw.rounded(), height: ph.rounded())
  }
  /// The top zone's lower edge for a screen: the menu bar, or an island resting at the top centre (then the panel opens under it).
  static func zoneBottom(island: CGRect?, screen: CGSize, menuBar: CGFloat) -> CGFloat {
    guard let i = island, i.minY < menuBar + 60, i.maxX > screen.width / 2 - 290, i.minX < screen.width / 2 + 290 else { return menuBar }
    return max(menuBar, i.maxY)
  }
  struct Morph: Equatable {
    /// The island and the panel in the stage (top left origin), and the island's corners (a notch island is flat on top).
    var island: CGRect
    var panel: CGRect
    var fromTop: CGFloat
    var fromBottom: CGFloat
  }
  struct MorphFrame: Equatable {
    /// The one shape: the island's rectangle growing into the panel's, and its corners.
    var rect: CGRect
    var top: CGFloat
    var bottom: CGFloat
    /// Past 1 the whole shape swells a touch from the island's top centre (the bloom's overshoot).
    var sx: CGFloat
    var sy: CGFloat
    var origin: CGPoint
    /// The island's black over the panel's surface, gone by the time the panel is half grown.
    var skin: Double
    /// The panel's own things: in over the last part, rising 10 points into place.
    var content: Double
    var rise: CGFloat
    /// The panel's edge and shadow.
    var chrome: Double
    var dim: Double
  }
  static func morph(_ m: Double, _ g: Morph) -> MorphFrame {
    let mc = clamp(m, 0, 1), hx = 1 - pow(1 - mc, 1.6)
    let I = g.island, P = g.panel
    let t = lerp(Double(I.minY), Double(P.minY), mc), b = lerp(Double(I.maxY), Double(P.maxY), mc)
    let l = lerp(Double(I.minX), Double(P.minX), hx), r = lerp(Double(I.maxX), Double(P.maxX), hx)
    let rect = CGRect(x: l, y: t, width: max(1, r - l), height: max(1, b - t))
    let half = min(rect.width, rect.height) / 2
    let o = max(0, m - 1), ci = smooth(0.62, 1, mc)
    return MorphFrame(rect: rect, top: min(half, CGFloat(lerp(Double(g.fromTop), K.panelRadius, mc))), bottom: min(half, CGFloat(lerp(Double(g.fromBottom), K.panelRadius, mc))),
                      sx: CGFloat(1 + o * 0.22), sy: CGFloat(1 + o * 0.12), origin: CGPoint(x: I.midX, y: I.minY),
                      skin: 1 - smooth(0.2, 0.8, mc), content: ci, rise: CGFloat((1 - ci) * 10), chrome: smooth(0.05, 0.6, mc), dim: smooth(0, 0.8, mc))
  }
  /// The most the bloom's spring overshoots (125, 13.5 from rest: about 9 percent), with room to spare.
  static let morphOver = 1.12
  /// The panel's soft shadow reaches this far (22 down, 44 of blur).
  static let shadowReach: CGFloat = 72
  /// Every point any frame of the bloom can touch (the frame diffs check that nothing but the even dim changes outside it).
  static func morphArea(_ g: Morph) -> CGRect {
    var u = g.island.union(g.panel)
    let f = morph(morphOver, g)
    let big = CGRect(x: f.origin.x + (f.rect.minX - f.origin.x) * f.sx, y: f.origin.y + (f.rect.minY - f.origin.y) * f.sy, width: f.rect.width * f.sx, height: f.rect.height * f.sy)
    u = u.union(big)
    return u.insetBy(dx: -shadowReach, dy: -shadowReach)
  }
  /// The bloom's one number (SP.m): 0 the island, 1 the panel.
  struct Bloom: Equatable {
    enum Phase: Equatable { case closed, opening, open, closing }
    private(set) var m = Spring(0, 170, 17, eps: 0.001)
    private(set) var phase = Phase.closed
    mutating func open() { m.tune(K.openK, K.openC); m.aim(1); phase = .opening }
    mutating func close() { m.tune(K.closeK, K.closeC); m.aim(0); phase = .closing }
    /// With no motion (Reduce motion): there or gone at once.
    mutating func jump(open: Bool) { m.snap(open ? 1 : 0); phase = open ? .open : .closed }
    /// One frame on. True in the step where it lands back in the island.
    mutating func step(_ dt: Double) -> Bool {
      let (h, n) = OrbitIslandCore.slices(dt)
      m.step(h, n)
      if phase == .opening, m.rest { phase = .open }
      if phase == .closing, m.rest { phase = .closed; return true }
      return false
    }
    var value: Double { m.x }
    var moving: Bool { !m.rest }
  }

  // MARK: - sounds (the prototype's tones, made in code like the island's other sounds)

  /// wave: 0 a sine, 1 a triangle, 3 a hiss (Sfx.wav). `to`: the pitch it slides to.
  struct Tone: Equatable { let f: Double; let to: Double?; let dur: Double; let peak: Double; let wave: Int; let at: Double }
  private static func tone(_ f0: Double, _ f1: Double, _ dur: Double, _ vol: Double, wave: Int = 0, at: Double = 0) -> Tone {
    Tone(f: f0, to: f1 == f0 ? nil : f1, dur: dur, peak: vol, wave: wave, at: at)
  }
  private static func hiss(_ f0: Double, _ f1: Double, _ dur: Double, _ vol: Double, at: Double = 0) -> Tone { Tone(f: f0, to: f1, dur: dur, peak: vol, wave: 3, at: at) }
  private static let popTones = [tone(520, 1040, 0.12, 0.045), tone(1040, 1560, 0.1, 0.018, at: 0.035)]
  enum Sound: String, CaseIterable { case receive, absorb, press, drag, squeeze, swell, pop, open, close, click, list }
  static func tones(_ s: Sound) -> [Tone] {
    switch s {
    case .receive: return [tone(620, 930, 0.09, 0.025)]                                        // over the island: it will take it
    case .absorb: return [tone(560, 250, 0.18, 0.045), tone(1100, 1500, 0.08, 0.018, at: 0.07)]  // dock(): in
    case .press: return [tone(420, 300, 0.14, 0.03)]                                           // undock(): a click's squeeze
    case .drag: return [tone(360, 620, 0.12, 0.035)]                                           // dragOut(): it comes out under the pointer
    case .list: return [tone(752.64, 1091.33, 0.12, 0.04)]                                     // the chats list opens (the prototype's blip(2))
    case .squeeze: return [tone(440, 300, 0.24, 0.035)]                                        // popOut(): breathing in
    case .swell: return [tone(240, 520, 0.26, 0.035)]                                          // and swelling
    case .pop: return popTones                                                                 // it lets the orb go (the whoosh is the orb view's)
    case .open: return [tone(300, 620, 0.26, 0.045), hiss(600, 2400, 0.3, 0.02)]               // openSettings()
    case .close: return [tone(620, 300, 0.24, 0.04)]                                           // closeSettings()
    case .click: return [tone(1300, 760, 0.04, 0.05, wave: 1), tone(170, 150, 0.05, 0.05)]     // a press in the panel
    }
  }
}
