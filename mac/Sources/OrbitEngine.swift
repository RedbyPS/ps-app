import Foundation
import CoreGraphics

// The Dynamic Orb moving (the developer, 11 Dec 2026): the approved prototype's frame loop as plain values. Every motion is one of the
// prototype's springs with the prototype's numbers, stepped 240 times a second inside each frame; step(now:) says whether
// anything still moves, so Orbit.swift stops its display link the moment everything rests (no work while idle).
// No window, no screen, no sound and no clock of its own: the time comes in, the sounds and the island's part go out through
// `fx`, the sizes of the drawn things come in through `measure`. tests/orbit-core-test.swift runs it on made up screens.
// Positions are in the orb's own space (OrbitCore.swift): the top left of its screen is 0,0, y grows downwards.

/// Which colour a spark has.
enum OrbInk: Equatable { case white, accent, tone(OrbTone) }
struct OrbParticle { var x: Double; var y: Double; var vx: Double; var vy: Double; var life: Double; var decay: Double; var r: Double; var ink: OrbInk }

enum OrbMode: Equatable { case hidden, idle, press, drag, fly, glide, launch, docked }

/// The shape a chat takes: the full pill (Branches, Straight branches), a card's cell (Grid), a slim capsule (Stack),
/// a small pill (Ring), a dot (Dots).
enum OrbFace: Int, CaseIterable { case pill, cell, capsule, mini, dot }
extension OrbLayout {
  var face: OrbFace {
    switch self {
    case .branches, .straight: return .pill
    case .grid: return .cell
    case .stack: return .capsule
    case .ring: return .mini
    case .dots: return .dot
    }
  }
  /// How strongly its lines are drawn and how curved they are (the prototype's LINEK and CURVE).
  var lineK: Double { switch self { case .branches, .straight: return 1; case .grid, .dots: return 0; case .stack: return 0.22; case .ring: return 0.38 } }
  var curve: Double { switch self { case .branches, .grid, .stack: return 1; case .straight, .ring, .dots: return 0 } }
  /// Its name in the settings' Layout list (the island's settings panel shows the list; here it names the tests).
  var title: String {
    switch self {
    case .branches: return "Branches"
    case .straight: return "Straight branches"
    case .grid: return "Grid"
    case .stack: return "Stack"
    case .ring: return "Ring"
    case .dots: return "Dots"
    }
  }
}

/// One chat as the orb draws it: a name, a state, and its springs.
final class OrbPill {
  var id: String
  var title: String
  /// Where it runs ("Claude Code", "Codex", "Orca", "Terminal"), and where a click opens it when that is known.
  var source: String
  var app: String?
  var tone: OrbTone
  var typing = false
  var draft = false
  /// Its size in the layout it is in (Grid and Stack give every chat one width), its own measured size, and the
  /// direction its branch leaves the circle.
  var w: CGFloat = 180, h: CGFloat = 44
  var natural = CGSize(width: 180, height: 44)
  var base: CGFloat = 0
  var closing = false, drawing = false, pendingDraw = false, sched = false, popped = false
  var then: (() -> Void)?
  var pos = OrbSpring(0, 230, 19), pop = OrbSpring(0, 260, 15), line = OrbSpring(1, 95, 17, eps: 0.002)
  var ox = OrbSpring(0, 170, 22, eps: 0.05), oy = OrbSpring(0, 170, 22, eps: 0.05)
  var tap = OrbSpring(1, 520, 24), hl = OrbSpring(0, 170, 20), hover = OrbSpring(0, 420, 36)
  /// A sent message flying along the branch into the circle (1 at the chat, 0 at the circle).
  var fly: OrbSpring?
  /// Where it rests (its target), and how its branch meets it: by a side edge (h) or by the top or bottom.
  var target: OrbRect?
  var att: (h: Bool, sx: CGFloat, sy: CGFloat)?
  /// This frame, worked out by pose(): the centre, the scale, how see through, the branch (8 numbers) and its end.
  var px: CGFloat = 0, py: CGFloat = 0, s: CGFloat = 0.4, alpha: CGFloat = 0, lift: CGFloat = 0
  var visible = false
  var curve: [CGFloat]?
  var end = CGPoint.zero
  var lineAlpha: CGFloat = 0, frac: CGFloat = 1
  /// Zero gravity (1.88 orbfix): the branch's soft elastic (its handles lag behind the chat's motion, the prototype's lx and
  /// ly) and how thin a stretched branch is drawn (1 at rest, down to 0.5).
  var lx = OrbSpring(0, 55, 6.5), ly = OrbSpring(0, 55, 6.5)
  var lpx: CGFloat?, lpy: CGFloat?
  var thin: CGFloat = 1
  /// Counts up whenever what it says changes (name, state, typing, draft, size), so the scene redraws its picture only then.
  var version = 0
  init(id: String, title: String, source: String, app: String?, tone: OrbTone) { self.id = id; self.title = title; self.source = source; self.app = app; self.tone = tone }
  /// The rectangle a click counts on, this frame.
  var hitRect: OrbRect { OrbRect(px - w * s / 2, py - lift - h * s / 2, w: w * s, h: h * s) }
}

final class OrbitEngine {
  // MARK: what it is told

  /// One chat from the feed: its name and state, never its words.
  struct Chat: Equatable { var id: String; var title: String; var source: String; var app: String?; var tone: OrbTone; var active = false; var typing = false; var draft = false }

  var zones: OrbZones { didSet { if zones != oldValue { needLayout = true; dirty = true } } }
  private(set) var prefs: OrbitPrefs
  /// Reduce motion or Low Power Mode: no sparks, no bloom, no trail, and the dots slow right down (the developer's Q9).
  var calm = false { didSet { if calm != oldValue { rebaseOrbit(was: oldValue); dirty = true } } }
  /// The size of a chat in a layout, of a card, and of a hint or a dot's name (the scene measures the real words).
  var measure: (OrbPill, OrbLayout) -> CGSize = { _, l in OrbitEngine.roughSize(l) }
  var cardSize: (OrbCardKind) -> CGSize = { $0 == .new ? CGSize(width: 292, height: 214) : CGSize(width: 292, height: 168) }
  var hintSize: (String) -> CGSize = { CGSize(width: CGFloat($0.count) * 6.3 + 22, height: 28) }
  var labelSize: (OrbPill) -> CGSize = { CGSize(width: CGFloat(max($0.title.count, $0.source.count + 10)) * 6.3 + 20, height: 42) }
  static func roughSize(_ l: OrbLayout) -> CGSize {
    switch l.face {
    case .pill: return CGSize(width: 180, height: 44)
    case .cell: return CGSize(width: 170, height: 42)
    case .capsule: return CGSize(width: 150, height: 30)
    case .mini: return CGSize(width: 120, height: 28)
    case .dot: return CGSize(width: 14, height: 14)
    }
  }

  // MARK: what it asks for (Orbit.swift answers; a test counts them)

  struct Fx {
    var sound: (OrbSfx) -> Void = { _ in }
    /// The choices changed by the orb itself (a new spot, tucked in, a card seen): keep them.
    var save: (OrbitPrefs) -> Void = { _ in }
    /// 0 to 1 as the dragged orb nears the island.
    var dockHover: (Double) -> Void = { _ in }
    /// Dropped on the island: the island takes it (the orb's rectangle now) and says when it has.
    var absorb: (OrbRect, @escaping () -> Void) -> Void = { _, done in done() }
    /// The first time: the island squeezes, swells and pops; the orb leaves when it says so, from the point it gives
    /// (nil: the island's left end).
    var popOut: (CGPoint, @escaping (CGPoint?) -> Void) -> Void = { _, go in go(nil) }
    /// The island's small blob while tucked in: on or off, and its colour.
    var blob: (Bool, OrbTone?) -> Void = { _, _ in }
    /// A chat was clicked: jump to it.
    var open: (String) -> Void = { _ in }
    /// The arrangement by hand changed (nil: nothing placed by hand any more): keep it across a restart. Asked only when
    /// it differs from what was last kept.
    var keepFree: (OrbFreeSaved?) -> Void = { _ in }
  }
  var fx = Fx()
  /// True where the island draws the orb's way into it itself (its own copy of the orb melting into the blob): then the
  /// real orb is hidden the moment it is dropped there. False (the proof pictures, a test): the orb glides in by itself.
  var islandDrawsAbsorb = false

  // MARK: the circle

  private(set) var x: CGFloat = 0, y: CGFloat = 0
  private var vx = 0.0, vy = 0.0
  private(set) var mode = OrbMode.hidden
  /// Meant to be on screen (the circle itself, not the island's blob).
  private(set) var shown = false
  /// Still drawn (it fades for a moment after `shown` ends).
  private(set) var orbOn = false
  private var placed = false
  private(set) var tucked = false
  private(set) var fanOff = false
  private(set) var docked: Bool
  var appear = OrbSpring(0, 210, 14), press = OrbSpring(1, 420, 22), sz: OrbSpring
  private var gx = OrbSpring(0, 150, 21, eps: 0.05), gy = OrbSpring(0, 150, 21, eps: 0.05)
  private(set) var dockK = OrbSpring(0, 220, 22)
  private var glideFrom = CGPoint.zero
  private var onGlide: (() -> Void)?
  private var samples: [OrbThrow.Sample] = []
  private var off = CGPoint.zero
  private var home: CGPoint?
  private var lastPos: CGPoint?
  private var overIsland = false
  private var nearness = 0.0
  /// Just dragged out of the island: it must leave the island's reach once before the island can take it again.
  private var armDock = true
  private(set) var trail = false
  /// On its way out of the island: it lands with the launch's own bounce.
  private var launching = false
  private(set) var bloomAt = -1e9
  /// The press that may become a hold: when and where it began.
  private var pressAt: Double?
  private var pressFrom = CGPoint.zero
  private(set) var settingsOpen = false
  /// This frame: the circle's drawn radius.
  private(set) var rr: CGFloat = 0

  // MARK: the chats, the card, the hint, the travelling glow

  private(set) var pills: [OrbPill] = []
  private(set) var particles: [OrbParticle] = []
  private(set) var activeId: String?
  struct Card { var vis = false; var kind = OrbCardKind.new; var s = OrbSpring(0, 240, 19); var rect: OrbRect?; var origin = CGPoint(x: 0, y: 0.5) }
  private(set) var card = Card()
  struct Hint { var text = ""; var s = OrbSpring(0, 520, 46); var rect = OrbRect(0, 0, w: 1, h: 1); var until = 0.0 }
  private(set) var hint = Hint()
  struct Travel { var from: OrbPill?; var to: OrbPill?; var s = OrbSpring(0, 62, 15, eps: 0.002); var on = false; var arrived = false }
  private(set) var travel = Travel()
  private(set) var firstRun: OrbFirstRun
  /// The layout it is in, the one it comes from, and how far the shapes have cross faded (0 to 1).
  private(set) var layout: OrbLayout
  private(set) var layoutWas: OrbLayout
  private(set) var morph = OrbSpring(1, 260, 30, eps: 0.001)
  /// Line strength and curve, moved between layouts (the prototype's LK and CURV).
  private var lk: OrbSpring, curv: OrbSpring
  /// Grid: the card behind the cells, its edges from the circle's centre (the prototype's GC), and which side the chips are on.
  private var gcL = OrbSpring(0, 170, 22, eps: 0.05), gcT = OrbSpring(0, 170, 22, eps: 0.05), gcR = OrbSpring(0, 170, 22, eps: 0.05), gcB = OrbSpring(0, 170, 22, eps: 0.05)
  private var gcA = OrbSpring(0, 160, 22)
  private(set) var chipRight = false
  /// Zero gravity (the developer's addition, 1.88 orbfix; OrbitFree.swift): chats placed by hand, and the chat under the pointer.
  private(set) var free = OrbFree()
  /// Kept across a restart (1.88 orbpersist): the arrangement from before Master started, for the chats that have not come back
  /// yet; what was last kept (so only a change is written); and when the first chats came (a kept chat not back
  /// `OrbFreeSaved.comeBack` seconds later, and not running, is gone).
  private(set) var kept: OrbFreeSaved?
  private var lastKept: OrbFreeSaved?
  private var keptFrom: Double?
  /// A press on a chat: where, and where the pointer sits on it (so it does not jump to the pointer when picked up).
  private var pillHold: (id: String, at: CGPoint, gx: CGFloat, gy: CGFloat)?
  private(set) var draggingPill = false
  /// Dots: how far round they have circled, and whether they stand still (the pointer on one, or a calm Mac).
  private var orbitBase = 0.0, orbitSince = 0.0
  private(set) var orbitPaused = false

  // MARK: time

  private(set) var now = 0.0
  private var last = 0.0
  private var gen = 0
  private var timers: [(at: Double, g: Int, fn: () -> Void)] = []
  private var needLayout = false
  private var dirty = true
  private var seed: UInt64 = 0x2545F4914F6CDD1D
  private var trailOwed = 0.0

  init(prefs: OrbitPrefs, zones: OrbZones) {
    self.prefs = prefs.cleaned()
    self.zones = zones
    sz = OrbSpring(prefs.size, 300, 32, eps: 0.05)
    docked = prefs.docked
    firstRun = OrbFirstRun.from(prefs)
    layout = prefs.layout; layoutWas = prefs.layout
    lk = OrbSpring(prefs.layout.lineK, 120, 20); curv = OrbSpring(prefs.layout.curve, 110, 19)
  }

  /// A number from 0 up to 1: the same run of them every time, so a frame can be drawn twice and come out the same.
  private func rnd() -> Double {
    seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17
    return Double(seed >> 11) / Double(1 << 53)
  }
  private func at(_ t: Double) { if t > now { now = t } }
  /// Runs `fn` this many seconds from now, inside a later step.
  func after(_ s: Double, _ fn: @escaping () -> Void) { timers.append((now + s, gen, fn)); dirty = true }
  /// When the next waiting step is due (Orbit.swift wakes the display link then), nil when none waits.
  var nextTimer: Double? { timers.map(\.at).min() }
  private func runTimers() {
    var i = 0
    while i < timers.count {
      let t = timers[i]
      if t.g != gen { timers.remove(at: i); continue }
      if now >= t.at { timers.remove(at: i); t.fn(); i = 0; continue }
      i += 1
    }
  }
  private func sound(_ s: OrbSfx) { fx.sound(s) }
  private func save() { fx.save(prefs) }

  var open: [OrbPill] { pills.filter { !$0.closing } }
  func pill(_ id: String?) -> OrbPill? { guard let id else { return nil }; return pills.first { $0.id == id && !$0.closing } }
  /// Half the circle's chosen width.
  var R0: CGFloat { CGFloat(prefs.size) / 2 }
  /// Where it rests, or is gliding to.
  var restPos: CGPoint { mode == .glide ? CGPoint(x: gx.t, y: gy.t) : CGPoint(x: x, y: y) }
  var tones: [OrbTone] { open.map(\.tone) }
  var holdProgress: Double { mode == .press ? OrbHold.progress(now - (pressAt ?? now)) : 0 }
  var holding: Bool { mode == .press }
  /// When the press that may become a hold began (the scene fills the ring from then).
  var holdStart: Double? { mode == .press ? pressAt : nil }
  /// How far the shapes have cross faded from the old layout's to the new one's, 0 to 1.
  var morphT: CGFloat { CGFloat(min(1, max(0, morph.x))) }
  /// How strongly the lines are drawn now and how curved, 0 to 1.
  var lineK: CGFloat { CGFloat(min(1, max(0, lk.x))) }
  var curveK: CGFloat { CGFloat(min(1, max(0, curv.x))) }
  private func safe(_ p: CGPoint) -> CGPoint { OrbGeo.safeCircle(p, radius: R0, zones: zones, air: layout.clearance) }
  private func settingsRingSpot(near p: CGPoint) -> CGPoint? {
    guard settingsOpen, layout == .ring,
          let spot = OrbGeo.ringPreviewSpot(near: p, boxes: open.map { OrbBox(id: $0.id, w: $0.natural.width, h: $0.natural.height) },
                                            radius: R0, length: CGFloat(prefs.branch), zones: zones),
          hypot(spot.x - p.x, spot.y - p.y) > 1 else { return nil }
    return spot
  }

  // MARK: - Dots circle slowly

  /// How far round the dots are now (radians). It only counts while the layout is Dots.
  /// Dots too many for their ring hang as a still column (OrbGeo.arrange): nothing circles then.
  private var dotColumn = false
  var orbit: Double { layout == .dots && !free.custom && !dotColumn ? orbitBase + (orbitPaused ? 0 : (now - orbitSince) * dotSpeedNow) : 0 }
  /// Radians a second the dots circle at now (slow on a calm Mac).
  var dotSpeedNow: Double { OrbGeo.dotSpeed(calm: calm) }
  /// The speed changed (calm came or went): the dots carry on from exactly where they are.
  private func rebaseOrbit(was: Bool) {
    guard !orbitPaused, layout == .dots else { return }
    orbitBase += (now - orbitSince) * OrbGeo.dotSpeed(calm: was); orbitSince = now
  }
  /// True while the dots are circling by themselves: the scene moves them without asking for frames.
  var orbiting: Bool { layout == .dots && shown && !docked && !orbitPaused && !tucked && !fanOff && !free.custom && !dotColumn }
  private func pauseOrbit() { guard !orbitPaused else { return }; orbitBase = orbit; orbitPaused = true }
  private func resumeOrbit() { guard orbitPaused else { return }; orbitSince = now; orbitPaused = false }
  private func turned(_ ox: Double, _ oy: Double, by a: Double) -> (Double, Double) { a == 0 ? (ox, oy) : (ox * cos(a) - oy * sin(a), ox * sin(a) + oy * cos(a)) }

  // MARK: - the layout

  private func layoutPills(stagger: Bool = false) {
    let list = open
    guard !list.isEmpty, shown, !docked else { return }
    let c = restPos
    if let cap = layout.sharedWidth {
      // grid cells and stack capsules share one width, sized to the longest name
      let mw = min(cap, list.map { $0.natural.width }.max() ?? 0)
      for p in list where p.w != mw || p.h != p.natural.height { p.w = mw; p.h = p.natural.height; p.version += 1 }
    } else {
      for p in list where p.w != p.natural.width || p.h != p.natural.height { p.w = p.natural.width; p.h = p.natural.height; p.version += 1 }
    }
    let boxes = list.map { OrbBox(id: $0.id, w: $0.w, h: $0.h) }
    guard let res = OrbGeo.arrange(layout, boxes, center: c, r: R0, len: CGFloat(prefs.branch), zones: zones, card: card.vis ? card.rect : nil) else { return }
    if res.chipRight != chipRight { chipRight = res.chipRight; for p in list { p.version += 1 } }
    dotColumn = layout == .dots && res.horiz == true
    if !free.custom, let k = kept, res.items.contains(where: { k.place($0.id) != nil }) {
      // kept from before Master restarted: the arrangement comes back round the circle where it is now (1.88 orbpersist)
      free.restore(res.items.map { (id: $0.id, x: $0.cx - c.x, y: $0.cy - c.y, w: $0.w, h: $0.h) }, from: k, now: now)
      orbitBase = 0; orbitSince = now
    }
    for (i, p) in res.items.enumerated() {
      guard let pl = pill(p.id) else { continue }
      if free.custom, free.bodies[p.id] != nil {   // placed by hand: stays where it was put; its place round the orb is the soft pull's
        free.resize(p.id, w: pl.w, h: pl.h); free.setHome(p.id, x: p.cx - c.x, y: p.cy - c.y)
        if pl.target == nil {                      // brought back from before a restart: its branch leaves as the layout's would
          pl.base = res.base[i]; pl.target = p.rect; pl.att = res.horiz.map { ($0, res.sx, res.sy) }
          if let b = free.bodies[p.id] { pl.ox.snap(Double(b.x)); pl.oy.snap(Double(b.y)) }
        }
        continue
      }
      var tx = Double(p.cx - c.x), ty = Double(p.cy - c.y)
      if free.custom {
        free.add(p.id, x: CGFloat(tx), y: CGFloat(ty), w: pl.w, h: pl.h, kept: kept)
        if let b = free.bodies[p.id] { tx = Double(b.x); ty = Double(b.y) }   // a kept chat back after the others: its kept place
      }
      pl.base = res.base[i]; pl.target = p.rect
      pl.att = res.horiz.map { ($0, res.sx, res.sy) }
      if pl.pos.x < 0.05 { pl.ox.snap(tx); pl.oy.snap(ty) }
      else if stagger { after(Double(i) * 0.045) { [weak pl] in pl?.ox.t = tx; pl?.oy.t = ty } }
      else { pl.ox.t = tx; pl.oy.t = ty }
    }
    if free.custom {
      // the arrangement by hand: everything is nudged clear of the notch, island, menu bar and Dock, then frozen
      gcA.t = 0; lk.t = max(layout.lineK, 0.65); curv.t = layout.curve; free.wake(now: now); dirty = true
      return
    }
    if let k = res.plate {
      let rel = (Double(k.l - c.x), Double(k.t - c.y), Double(k.r - c.x), Double(k.b - c.y))
      if gcA.x < 0.05 { gcL.snap(rel.0); gcT.snap(rel.1); gcR.snap(rel.2); gcB.snap(rel.3) } else { gcL.t = rel.0; gcT.t = rel.1; gcR.t = rel.2; gcB.t = rel.3 }
      gcA.t = 1
    } else { gcA.t = 0 }
    lk.t = layout.lineK; curv.t = layout.curve
    dirty = true
    // With settings open there may be no clean room for the chats: they fold into the circle until it closes.
    if settingsOpen && res.resid > 4000 { if !fanOff { fanOff = true; retractAll() } }
    else if fanOff { fanOff = false; if mode == .idle { fanOut() } }
  }
  /// Grid: the card behind the cells this frame (it folds into the circle with them), and how see through it is.
  var plate: (rect: OrbRect, alpha: CGFloat)? {
    guard gcA.x > 0.01, shown else { return nil }
    let list = open
    var pm = 0.0
    for c in list { pm += min(1.05, max(0, c.pos.x)) }
    pm = list.isEmpty ? 0 : pm / Double(list.count)
    let ga = min(1, max(0, gcA.x)) * min(1, max(0, pm * 1.4))
    guard ga > 0.01 else { return nil }
    let l = x + CGFloat(gcL.x * pm), t = y + CGFloat(gcT.x * pm), r = x + CGFloat(gcR.x * pm), b = y + CGFloat(gcB.x * pm)
    return (OrbRect(l: l, t: t, r: max(l + 1, r), b: max(t + 1, b)), CGFloat(ga))
  }

  private func setPos(_ c: OrbPill, _ v: Double) {
    if v == 0 { c.pos.tune(420, 34); c.pop.tune(420, 34) } else { c.pos.tune(230, 19); c.pop.tune(260, 15) }
    c.pos.t = v; c.pop.t = v
  }
  private func fanOut() {
    if tucked || fanOff || !shown || docked { return }
    let need = open.filter { $0.pos.t != 1 && !$0.pendingDraw && !$0.sched }
    for (i, c) in need.enumerated() {
      c.sched = true
      after(0.04 + Double(i) * 0.055) { [weak self, weak c] in
        guard let self, let c else { return }
        c.sched = false
        if c.closing || self.mode != .idle || self.tucked || self.fanOff { return }
        c.line.snap(1); c.drawing = false; self.setPos(c, 1); self.sound(.blip(i))
      }
    }
  }
  private func retractAll() {
    let list = open
    for (i, c) in list.enumerated() {
      after(Double(list.count - 1 - i) * 0.014) { [weak self, weak c] in
        guard let self, let c else { return }
        c.pendingDraw = false; c.drawing = false; c.line.snap(1); self.setPos(c, 0)
      }
    }
  }
  /// The draw on: a line grows out of the circle to where the chat will sit, then the chat pops open.
  private func drawOn(_ c: OrbPill, _ delay: Double, then: (() -> Void)? = nil) {
    c.pendingDraw = true
    after(delay) { [weak self, weak c] in
      guard let self, let c else { return }
      if c.closing || !self.shown || self.tucked || self.mode != .idle { c.pendingDraw = false; return }
      c.pendingDraw = false
      c.pos.snap(1); c.pop.snap(0); c.pop.tune(260, 15); c.line.snap(0); c.line.t = 1; c.drawing = true; c.popped = false; c.then = then
      self.sound(.draw)
    }
  }
  private func burst(_ bx: CGFloat, _ by: CGFloat, _ ink: OrbInk, _ n: Int = 12, _ sp0: Double = 60, _ sp1: Double = 150) {
    if calm { return }
    for _ in 0..<n {
      let a = rnd() * .pi * 2, s = sp0 + rnd() * (sp1 - sp0)
      particles.append(OrbParticle(x: Double(bx), y: Double(by), vx: cos(a) * s, vy: sin(a) * s, life: 1, decay: 1.6 + rnd(), r: 1 + rnd() * 1.6, ink: ink))
    }
  }

  // MARK: - the circle's moves

  private func glideTo(_ p: CGPoint, carry: Bool, k: Double = 150, c: Double = 21, then: (() -> Void)? = nil) {
    gx.tune(k, c); gy.tune(k, c)
    gx.snap(Double(x)); gy.snap(Double(y))
    gx.v = carry ? vx : 0; gy.v = carry ? vy : 0
    gx.t = Double(p.x); gy.t = Double(p.y); gx.wake(); gy.wake()
    glideFrom = CGPoint(x: x, y: y)
    mode = .glide
    onGlide = then ?? { [weak self] in self?.layoutPills(); self?.fanOut() }
    layoutPills()
    dirty = true
  }
  private func settle() {
    let s = safe(CGPoint(x: x, y: y))
    if launching { glideTo(s, carry: true, k: 110, c: 13) { [weak self] in self?.launchLanded() } } else { glideTo(s, carry: true) }
  }
  /// The spot it goes back to: where it last rested, else the best spot (bottom right).
  private func homeSpot() -> CGPoint {
    if let p = lastPos { return safe(p) }
    if let s = prefs.lastSpot { return OrbGeo.point(for: s, radius: R0, zones: zones, air: layout.clearance) }
    return OrbGeo.bestSpot(radius: R0, zones: zones, air: layout.clearance)
  }
  private func keepSpot() {
    guard !settingsOpen || home == nil else { return }
    let s = OrbGeo.spot(for: CGPoint(x: x, y: y), zones: zones)
    let tuckedIn = docked || parkedOut                    // out only because the island is away still counts as tucked in
    if prefs.lastSpot != s || prefs.docked != tuckedIn { prefs.lastSpot = s; prefs.docked = tuckedIn; save() }
  }

  private func spawnBranches(_ order: [OrbPill]) {
    for c in order { c.pos.snap(0); c.pop.snap(0); c.hl.snap(0) }
    var t = 0.48
    for (i, c) in order.enumerated() { drawOn(c, t); t += i == order.count - 1 ? 0 : 0.56 }
    after(t + 0.52) { [weak self] in if let self, let a = self.pill(self.activeId) { self.highlightArrive(a) } }
    after(t + 1.1) { [weak self] in self?.spawned() }
  }
  /// The branches are out: now the What's New card, or later the dock tip, if either is still due.
  private func spawned() {
    firstRun = firstRun.next(.spawned, tipSeen: prefs.dockHintSeen)
    if firstRun == .card { showCard(.new) } else if firstRun == .tip { after(1.6) { [weak self] in self?.showCard(.dock) } }
  }

  private func show() {
    guard !shown else { return }
    shown = true; orbOn = true; tucked = false
    let p = placed ? safe(CGPoint(x: x, y: y)) : homeSpot()
    placed = true; x = p.x; y = p.y; vx = 0; vy = 0; mode = .idle
    appear.snap(0); appear.tune(210, 14); press.snap(1); dockK.snap(0)
    after(0.03) { [weak self] in
      guard let self, self.shown else { return }
      self.appear.t = 1; self.sound(.bloom)
      if !self.calm { self.bloomAt = self.now; self.burst(self.x, self.y, .white, 16, 40, 120) }
    }
    if firstRun == .waiting { firstRun = .spawning; prefs.firstRunDone = true; prefs.docked = false; save() }   // no island to pop out of
    layoutPills()
    spawnBranches(open)
  }
  private func hide() {
    guard shown else { return }
    shown = false; mode = .hidden
    appear.t = 0; appear.tune(320, 30)
    pressAt = nil; trail = false; launching = false
    if overIsland || nearness > 0 { overIsland = false; nearness = 0; fx.dockHover(0) }
    retractAll(); dismissCard(quiet: true, tip: false)
    hint.s.t = 0
    after(0.4) { [weak self] in self?.appear.tune(210, 14) }
    dirty = true
  }

  /// The first time: the island squeezes, swells and pops the orb out; it flies to the best spot and draws its branches.
  private func popOut() {
    guard let from = OrbGeo.dockPoint(zones) else { docked = false; firstRun = .waiting; show(); return }   // no island here: it simply appears
    mode = .launch; tucked = false
    let tgt = OrbGeo.bestSpot(radius: R0, zones: zones, air: layout.clearance)
    for c in open { c.pos.snap(0); c.pop.snap(0); c.hl.snap(0) }
    fx.popOut(tgt) { [weak self] leave in
      guard let self, self.mode == .launch else { return }
      let from = leave ?? from
      self.firstRun = self.firstRun.next(.popped, tipSeen: self.prefs.dockHintSeen)
      self.docked = false; self.prefs.firstRunDone = true; self.prefs.docked = false; self.save()
      self.fx.blob(false, nil)
      self.shown = true; self.orbOn = true; self.placed = true
      self.x = from.x; self.y = from.y
      self.appear.snap(1); self.press.snap(1); self.dockK.snap(1); self.dockK.tune(140, 12); self.dockK.t = 0
      self.trail = !self.calm
      self.sound(.pop); self.sound(.whoosh(0.45)); self.burst(self.x, self.y + 8, .white, 16, 70, 180)
      self.glideTo(tgt, carry: false, k: 60, c: 12) { [weak self] in
        guard let self else { return }
        self.trail = false; self.sound(.land); self.press.kick(3); self.burst(self.x, self.y, .tone(.work), 12, 40, 120)
        self.lastPos = CGPoint(x: self.x, y: self.y); self.keepSpot()
        self.firstRun = self.firstRun.next(.landed, tipSeen: self.prefs.dockHintSeen)
        self.layoutPills(); self.spawnBranches(self.open)
      }
      self.gx.v = Double(tgt.x - self.x) * 0.6; self.gy.v = 520
    }
  }

  /// Dropped on the island (or chosen from its menu): the chats fold in, it shrinks and glides into the island.
  func dock(now t: Double, remember: Bool = true) {
    at(t)
    guard !docked, shown, let p = OrbGeo.dockPoint(zones) else { return }
    dismissCard(quiet: true, tip: false); hint.s.t = 0
    if remember {
      prefs.dockHintSeen = true
      firstRun = firstRun.next(.docked, tipSeen: true)
      if lastPos == nil { lastPos = CGPoint(x: x, y: y) }
      if let lp = lastPos { prefs.lastSpot = OrbGeo.spot(for: lp, zones: zones) }
    }
    retractAll(); travel.on = false
    docked = true; prefs.docked = true
    if remember { save() }
    pressAt = nil; launching = false; trail = false
    dockK.tune(210, 21); dockK.t = 1; press.t = 1
    var arrived = false, taken = false
    let finish = { [weak self] in
      guard let self, arrived, taken, self.docked else { return }
      self.shown = false; self.orbOn = false; self.appear.snap(0); self.mode = .docked
      self.fx.blob(self.open.count >= OrbRules.minChats, OrbRules.worst(self.tones))
      self.dirty = true
    }
    fx.absorb(OrbRect(around: CGPoint(x: x, y: y), radius: max(rr, 10))) { taken = true; finish() }
    if islandDrawsAbsorb {
      // the island shows the orb going in: the real one is gone from the screen at once and waits for the island's word
      orbOn = false; shown = false; appear.snap(0); mode = .docked
      sound(.dockIn)
      arrived = true; finish()
      dirty = true
      return
    }
    glideTo(p, carry: false, k: 200, c: 22) { [weak self] in
      guard let self else { return }
      self.mode = .docked
      self.sound(.dockIn); self.burst(p.x, p.y, .white, 10, 30, 90)
      arrived = true; finish()
    }
  }

  /// Out of the island (contract O12, O12b), the same way for a click on the blob and for a drag out: it leaves the island
  /// with a light trail, lands with a springy bounce and fans out. A click fires it along an arc to where it last rested.
  /// A drag out fires it along the drag with the drag's own speed: it flies, bounces off the edges and settles by the
  /// placement rules. `from`: where it leaves the island; `velocity`: points a second in this space (y down), nil for a click.
  func launch(from f: CGPoint?, velocity v: (vx: Double, vy: Double)?, now t: Double) {
    at(t)
    guard docked, mode != .launch, let p = f ?? OrbGeo.dockPoint(zones) ?? Optional(homeSpot()) else { return }
    docked = false; prefs.docked = false; save()
    fx.blob(false, nil)
    shown = true; orbOn = true; placed = true; tucked = false
    let bd = zones.bounds
    x = OrbMath.clamp(p.x, bd.l, bd.r); y = OrbMath.clamp(p.y, 0, bd.b)
    appear.snap(1); appear.tune(210, 14); press.snap(1); dockK.snap(1); dockK.tune(150, 12); dockK.t = 0
    for c in open { c.pos.snap(0); c.pop.snap(0); c.hl.snap(0) }
    trail = !calm; launching = true
    burst(x, y + 6, .white, 14, 60, 160)
    if let v {
      sound(.whoosh(0.3)); sound(.pop)
      let sp = hypot(v.vx, v.vy), k = sp > OrbThrow.maxSpeed ? OrbThrow.maxSpeed / sp : 1
      vx = v.vx * k; vy = v.vy * k
      mode = .fly
    } else {
      sound(.whoosh(0.55)); sound(.pop)
      let tgt = homeSpot()
      glideTo(tgt, carry: false, k: 64, c: 11.5) { [weak self] in self?.launchLanded() }
      gy.v = 620; gx.v = Double(tgt.x - x) * -0.35      // a sideways kick against the travel bends it into an arc
    }
    dirty = true
  }
  /// A press on the island's blob moved into a drag (contract O12b, the prototype's dragOut): the island has let the orb go,
  /// it is under the pointer now and follows it like any drag; let go, it is thrown with the drag's speed.
  func dragOut(at p: CGPoint, now t: Double) {
    at(t)
    guard docked, mode != .launch else { return }
    docked = false; prefs.docked = false; save()
    fx.blob(false, nil)
    shown = true; orbOn = true; placed = true; tucked = false
    let bd = zones.bounds, start = OrbGeo.dockPoint(zones)
    x = OrbMath.clamp(p.x, bd.l, bd.r); y = OrbMath.clamp(max(start?.y ?? p.y, p.y), 0, bd.b)
    appear.snap(1); appear.tune(210, 14); press.snap(1); dockK.snap(1); dockK.tune(150, 12); dockK.t = 0
    for c in open { c.pos.snap(0); c.pop.snap(0); c.hl.snap(0) }
    trail = !calm; launching = true
    burst(x, y + 6, .white, 14, 60, 160)
    sound(.dragOut)
    mode = .drag; press.t = 1.12; home = nil; armDock = false; overIsland = false; pressAt = nil
    off = .zero
    samples = [OrbThrow.Sample(t: now, x: x, y: y)]
    dirty = true
  }
  /// The drag out ended with this speed (points a second in this space, y down); nil: the speed of the drag as this
  /// engine saw it.
  func dragOutEnded(velocity v: (vx: Double, vy: Double)?, now t: Double) {
    at(t)
    guard mode == .drag else { return }
    if nearness != 0 { nearness = 0; fx.dockHover(0) }
    if overIsland { overIsland = false; mode = .idle; launching = false; trail = false; dock(now: now); return }
    guard let v else { throwIt(); return }
    press.t = 1
    let sp = hypot(v.vx, v.vy), k = sp > OrbThrow.maxSpeed ? OrbThrow.maxSpeed / sp : 1
    vx = v.vx * k; vy = v.vy * k
    if sp > 420 { sound(.whoosh(min(1, max(0, (sp - 420) / 2600)))) }
    if sp < OrbThrow.minSpeed { vx = 0; vy = 0; settle() } else { mode = .fly }
    dirty = true
  }

  /// The shared landing of every launch out of the island: a springy bounce, then the chats fan out.
  private func launchLanded() {
    trail = false; launching = false; press.kick(3.2); sound(.land)
    burst(x, y, .tone(.work), 12, 40, 120)
    lastPos = CGPoint(x: x, y: y); keepSpot()
    layoutPills(); fanOut()
  }
  /// The island is not there to be tucked into (switched off, sent away, hidden over a full screen app), or it is back.
  /// While it is away a tucked in orb stays out as a free orb where it last rested; the choice to be tucked in is kept,
  /// so when the island is back the orb goes back into it.
  func islandAway(_ away: Bool, now t: Double) {
    at(t)
    if away {
      guard docked, !parkedOut, mode != .launch, firstRun != .waiting else { return }
      parkedOut = true; docked = false
      fx.blob(false, nil)
      mode = .hidden
      refresh()
    } else {
      guard parkedOut else { return }
      parkedOut = false
      if shown, mode == .idle || mode == .glide, OrbGeo.dockPoint(zones) != nil { dock(now: now, remember: !settingsOpen) }
      else if !shown { docked = true; mode = .docked; refresh() }
    }
    dirty = true
  }
  /// Out only because the island is away (see islandAway).
  private(set) var parkedOut = false

  // MARK: - the active chat's glow, typing, drafts

  /// The glow moves from the old chat, through the circle, out to the new one.
  private func setActive(_ c: OrbPill?, anim: Bool = true) {
    let prev = pill(activeId)
    if let c, let prev, c === prev { return }
    activeId = c?.id
    let visible: (OrbPill?) -> Bool = { [self] p in p != nil && shown && !tucked && p!.pop.x > 0.5 }
    if !anim || !visible(c) {
      for p in pills { p.hl.t = p.id == activeId ? 1 : 0 }
      travel.on = false; dirty = true
      return
    }
    prev?.hl.t = 0
    travel.from = visible(prev) ? prev : nil; travel.to = c
    travel.s.snap(travel.from != nil ? 0 : 1); travel.s.t = 2; travel.on = true; travel.arrived = false
    sound(.hop)
    dirty = true
  }
  private func highlightArrive(_ c: OrbPill) {
    for p in pills where p !== c { p.hl.t = 0 }
    travel.from = nil; travel.to = c; travel.s.snap(1); travel.s.t = 2; travel.on = true; travel.arrived = false
    sound(.hop)
  }

  // MARK: - the chats

  func migrateChats(_ aliases: [String: String]) {
    kept = kept?.rekey(aliases)
    for old in aliases.keys.sorted() {
      guard let id = aliases[old] else { continue }
      free.rekey(old, to: id, now: now)
      if pillHold?.id == old { pillHold = nil; draggingPill = false }
      if let p = pill(old), pill(id) == nil { p.id = id }
      if activeId == old { activeId = id }
    }
    keepFree()
  }

  /// The feed's chats now. New ones draw on, changed ones change, missing ones fold away; then it shows or hides by the rule.
  func setChats(_ list: [Chat], now t: Double) {
    at(t)
    let ids = Set(list.map(\.id))
    if kept != nil, !list.isEmpty {
      // a kept chat that has not come back in time and is not running is gone: its entry goes
      if keptFrom == nil { keptFrom = now }
      if let f = keptFrom, now - f >= OrbFreeSaved.comeBack, let k = kept, !k.ids.isSubset(of: ids) { kept = k.keeping(k.ids.intersection(ids)); keepFree() }
    }
    for p in open where !ids.contains(p.id) { closeChat(p) }
    var added: [OrbPill] = []
    for ch in list {
      if let p = pill(ch.id) {
        if p.title != ch.title || p.source != ch.source || p.app != ch.app { p.title = ch.title; p.source = ch.source; p.app = ch.app; repaint(p) }
        let sent = (p.draft || p.typing) && !ch.draft && !ch.typing && ch.tone == .work
        if p.tone != ch.tone { setTone(p, ch.tone) }
        if p.typing != ch.typing || p.draft != ch.draft {
          p.typing = ch.typing; p.draft = ch.draft; p.version += 1; dirty = true
          if sent, shown, !tucked, p.pop.x > 0.5, p.curve != nil { var f = OrbSpring(1, 70, 15, eps: 0.003); f.t = 0; p.fly = f; sound(.send) }
        }
      } else {
        let p = OrbPill(id: ch.id, title: ch.title, source: ch.source, app: ch.app, tone: ch.tone)
        p.typing = ch.typing; p.draft = ch.draft
        p.natural = measure(p, layout); p.w = p.natural.width; p.h = p.natural.height
        pills.append(p); added.append(p)
      }
    }
    let wasShown = shown
    refresh()
    if shown && wasShown {
      layoutPills()
      if !tucked && mode == .idle { for (i, p) in added.enumerated() { drawOn(p, 0.06 + Double(i) * 0.12) } }
    }
    let a = list.first { $0.active }.flatMap { pill($0.id) }
    if a?.id != activeId { setActive(a) }
    needLayout = true; dirty = true
  }
  private func repaint(_ p: OrbPill) {
    p.version += 1
    let s = measure(p, layout)
    if s != p.natural { p.natural = s; needLayout = true }
    dirty = true
  }
  private func setTone(_ c: OrbPill, _ k: OrbTone) {
    let was = c.tone
    c.tone = k; repaint(c)
    if was != k && shown {
      if k == .need { sound(.need) } else if k == .done { sound(.done) }
      c.pop.kick(2.2)
    }
  }
  private func closeChat(_ c: OrbPill) {
    guard !c.closing else { return }
    c.closing = true; c.pendingDraw = false; c.drawing = false; c.line.snap(1); c.typing = false
    free.remove(c.id)
    if kept?.place(c.id) != nil { kept = kept?.keeping(kept!.ids.subtracting([c.id])) }
    keepFree()
    if pillHold?.id == c.id { pillHold = nil; draggingPill = false }
    setPos(c, 0)
    if activeId == c.id { activeId = nil }
    if travel.to === c || travel.from === c { travel.on = false }
    if shown && c.pop.x > 0.1 { sound(.fold) }
    dirty = true
  }

  /// Shows, hides or stays in the island by the rule (contract O5): on, and two or more chats running.
  private func refresh() {
    let n = open.count
    switch OrbRules.presence(enabled: prefs.enabled, chats: n, docked: docked, blocked: false) {
    case .off:
      if shown { hide() }
      fx.blob(false, nil)
    case .docked(let blob):
      if mode == .launch { return }
      if firstRun == .waiting, blob { firstRun = firstRun.next(.chats(n), tipSeen: prefs.dockHintSeen); popOut(); return }
      if mode != .glide { mode = .docked }
      fx.blob(blob, OrbRules.worst(tones))
    case .shown:
      if !shown { show() }
    }
  }

  /// The choices changed (the settings panel, live; the switch): colours, size, branch length, layout, on or off.
  func apply(_ p: OrbitPrefs, now t: Double) {
    at(t)
    let old = prefs
    var next = p.cleaned()
    // what only the orb itself knows stays the orb's: where it is and what it has shown
    next.docked = old.docked; next.lastSpot = old.lastSpot
    next.firstRunDone = old.firstRunDone; next.dockHintSeen = old.dockHintSeen || next.dockHintSeen; next.whatsNewSeen = old.whatsNewSeen || next.whatsNewSeen
    prefs = next
    sz.t = next.size
    if next.working != old.working || next.done != old.done || next.need != old.need { for c in pills { c.version += 1 } }
    if next.layout != layout { setLayout(next.layout) }
    if next.enabled != old.enabled { refresh() }
    needLayout = true; dirty = true
  }
  /// Another layout: every chat takes its new shape with a small pop, one after another, and flies to its new place while the
  /// lines fade and straighten or curve.
  private func setLayout(_ l: OrbLayout) {
    guard l != layout else { return }
    // the dots stop circling as they leave, and start from where they are as they come
    let turn = orbit
    if layout == .dots, turn != 0 {
      for c in pills {
        let (ax, ay) = turned(c.ox.x, c.oy.x, by: turn), (bx, by) = turned(c.ox.t, c.oy.t, by: turn), (cx, cy) = turned(c.ox.v, c.oy.v, by: turn)
        c.ox.snap(ax); c.oy.snap(ay); c.ox.t = bx; c.oy.t = by; c.ox.v = cx; c.oy.v = cy
        if cx != 0 || cy != 0 { c.ox.wake(); c.oy.wake() }
      }
    }
    if free.custom || kept != nil { exitFree() }
    layoutWas = morph.x > 0.5 ? layout : layoutWas
    layout = l
    orbitBase = 0; orbitSince = now; orbitPaused = false
    morph.snap(0); morph.t = 1
    sound(.whoosh(0.12)); sound(.blip(3))
    for (i, c) in open.enumerated() {
      c.natural = measure(c, l); c.version += 1
      c.tap.snap(0.62)
      after(Double(i) * 0.04) { [weak c] in c?.tap.t = 1 }
    }
    lk.t = l.lineK; curv.t = l.curve
    if l != .grid { gcA.t = 0 }
    needLayout = false
    if shown && !docked {
      let p = restPos
      let ring = settingsRingSpot(near: p)
      let s = ring ?? safe(p)
      if hypot(s.x - p.x, s.y - p.y) > 1, mode == .idle || (mode == .glide && !launching) {
        if settingsOpen, home == nil { home = p }
        glideTo(s, carry: false)
      } else { layoutPills(stagger: true) }
    }
    dirty = true
  }

  /// Use the panel's live frame as it opens and resizes, and give the orb its old place back on close.
  func settings(panel: OrbRect?, now t: Double) {
    at(t)
    if let panel {
      if !settingsOpen { dismissCard(quiet: true, tip: true); hint.s.t = 0 }
      settingsOpen = true
      zones.extra = [panel.inflate(14)]
      if shown, mode == .idle || (mode == .glide && !launching) {
        let p = restPos
        if let a = settingsRingSpot(near: p) ?? OrbGeo.aside(from: p, radius: R0, panel: panel, zones: zones) {
          if home == nil { home = p }
          glideTo(a, carry: false)
        } else { layoutPills() }
      }
    } else {
      guard settingsOpen else { return }
      settingsOpen = false
      zones.extra = []
      if fanOff { fanOff = false }
      if shown, mode == .idle || (mode == .glide && !launching) {
        if let h = home { glideTo(safe(h), carry: false) } else { layoutPills(); fanOut() }
      }
      home = nil
    }
    dirty = true
  }

  // MARK: - the cards

  private func placeCard() {
    let size = cardSize(card.kind)
    let pl = OrbGeo.placeCard(size: size, center: restPos, radius: R0, zones: zones, pills: open.compactMap(\.target))
    card.rect = pl.rect; card.origin = pl.origin
  }
  private func showCard(_ kind: OrbCardKind) {
    if kind == .dock && (docked || prefs.dockHintSeen) { firstRun = firstRun.next(.tipClosed, tipSeen: true); return }
    if kind == .new && prefs.whatsNewSeen { return }
    if !shown { return }                                   // it comes after the branches next draw out
    if mode != .idle || settingsOpen || card.vis { after(1.2) { [weak self] in self?.showCard(kind) }; return }
    card.kind = kind; card.vis = true
    placeCard(); layoutPills()
    card.s.snap(0); card.s.t = 1; sound(.blip(4))
    if kind == .new { prefs.whatsNewSeen = true } else { prefs.dockHintSeen = true }
    save()
  }
  /// `tip`: the dock tip may follow a closed What's New card (not when the orb is going away).
  private func dismissCard(quiet: Bool, tip: Bool = true) {
    guard card.vis else { return }
    card.vis = false; card.s.t = 0
    if !quiet { sound(.click) }
    needLayout = true; dirty = true
    if card.kind == .dock { firstRun = firstRun.next(.tipClosed, tipSeen: true); return }
    firstRun = firstRun.next(.cardClosed, tipSeen: prefs.dockHintSeen || docked)
    if tip, firstRun == .tip { after(2.7) { [weak self] in self?.showCard(.dock) } }
  }
  /// The card's cross or its button.
  func cardDismissed(now t: Double) { at(t); dismissCard(quiet: false) }
  /// The dock tip is up: an arrow points from the circle to the island (0 to 1 as the tip comes in).
  var tipArrow: CGFloat { card.kind == .dock && card.s.x > 0.02 && !docked && shown && mode == .idle ? CGFloat(min(1, max(0, card.s.x))) : 0 }

  // MARK: - the hint above the circle

  func showHint(_ text: String, now t: Double, seconds: Double = 1.7) {
    at(t)
    let size = hintSize(text), r = CGFloat(sz.x) / 2
    let W = zones.size.width
    var hx = shown ? x - size.width / 2 : W / 2 - size.width / 2
    var hy = shown ? y - r - size.height - 12 : (zones.top?.b ?? zones.mb) + 60
    if hy < zones.mb + 8 { hy = y + r + 12 }
    hx = OrbMath.clamp(hx, 8, W - size.width - 8)
    hint.text = text; hint.rect = OrbRect(hx, hy, w: size.width, h: size.height); hint.s.t = 1
    hint.until = now + seconds
    after(seconds) { [weak self] in if let self, self.now >= self.hint.until - 0.001 { self.hint.s.t = 0 } }
    dirty = true
  }

  // MARK: - the pointer on the circle: press, hold 1 second, drag, throw

  /// A click on the circle folds the chats in, or shows them again.
  func toggleTuck(now t: Double) {
    at(t)
    guard mode == .idle else { return }
    tucked.toggle()
    if tucked { retractAll(); sound(.fold); showHint(OrbWords.hintFolded, now: now) }
    else { layoutPills(); fanOut(); pill(activeId)?.hl.t = 1 }
    dirty = true
  }
  private func grab() {
    mode = .drag; press.t = 1.12; home = nil; lastPos = CGPoint(x: x, y: y); armDock = true
    pressAt = nil
    retractAll(); dismissCard(quiet: true); hint.s.t = 0
    samples = [OrbThrow.Sample(t: now, x: x, y: y)]
    sound(.lift)
    dirty = true
  }
  private func throwIt() {
    press.t = 1
    let v = OrbThrow.velocity(samples, now: now)
    vx = v.vx; vy = v.vy
    if v.speed > 420 { sound(.whoosh(min(1, max(0, (v.speed - 420) / 2600)))) }
    if v.speed < OrbThrow.minSpeed { vx = 0; vy = 0; settle() } else { mode = .fly }
    dirty = true
  }
  func orbDown(_ p: CGPoint, now t: Double) {
    at(t)
    guard shown else { return }
    off = CGPoint(x: p.x - x, y: p.y - y)
    pressFrom = p
    if mode == .fly || (mode == .glide && !trail) { launching = false; grab(); return }
    guard mode == .idle else { return }
    // press and hold for exactly OrbHold.seconds; the ring fills over the same time
    mode = .press; press.t = 0.93; pressAt = now
    after(OrbHold.seconds) { [weak self] in if let self, self.mode == .press, let a = self.pressAt, self.now - a >= OrbHold.seconds - 0.0005 { self.grab() } }
    dirty = true
  }
  func orbMove(_ p: CGPoint, now t: Double) {
    at(t)
    if mode == .press {
      if OrbHold.cancels(dx: p.x - pressFrom.x, dy: p.y - pressFrom.y) {
        mode = .idle; press.t = 1; pressAt = nil
        showHint(OrbWords.hintHoldStill, now: now)
      }
      return
    }
    guard mode == .drag else { return }
    let bd = zones.bounds, r = R0
    x = OrbMath.clamp(p.x - off.x, bd.l + r, bd.r - r); y = OrbMath.clamp(p.y - off.y, bd.t + r, bd.b - r)
    samples.append(OrbThrow.Sample(t: now, x: x, y: y))
    while samples.count > 2, now - samples[0].t > 0.09 { samples.removeFirst() }
    // over the Dynamic Island: it opens up to take the orb
    let c = CGPoint(x: x, y: y)
    var overI = OrbGeo.overIsland(c, radius: r, zones: zones), near = OrbGeo.dockNearness(c, radius: r, zones: zones)
    if !overI { armDock = true }
    if !armDock { overI = false; near = 0 }                // just dragged out of the island: it leaves before it can be taken again
    if overI != overIsland {
      overIsland = overI
      press.t = overI ? 0.82 : 1.12
      if overI { sound(.nearIsland) }
    }
    if abs(near - nearness) > 0.02 || (near == 0) != (nearness == 0) || (near == 1) != (nearness == 1) { nearness = near; fx.dockHover(near) }
    dirty = true
  }
  func orbUp(_ p: CGPoint, now t: Double) {
    at(t)
    if mode == .press {
      let held = now - (pressAt ?? now)
      mode = .idle; press.t = 1; pressAt = nil
      if OrbHold.release(after: held) == .click { toggleTuck(now: now) } else { showHint(OrbWords.hintKeepHolding, now: now) }
    } else if mode == .drag {
      if nearness != 0 { nearness = 0; fx.dockHover(0) }
      if overIsland { overIsland = false; mode = .idle; dock(now: now) } else { throwIt() }
    }
    dirty = true
  }
  /// A right click on the circle: true when its menu may open now (never mid drag or flight). A press in progress ends.
  func orbMenu(now t: Double) -> Bool {
    at(t)
    if mode == .drag || mode == .fly || mode == .launch || !shown { return false }
    if mode == .press { mode = .idle; press.t = 1; pressAt = nil; dirty = true }
    return true
  }

  // MARK: - the pointer on a chat

  func pillDown(_ id: String, now t: Double) { at(t); if let c = pill(id) { c.tap.t = 0.94; dirty = true } }
  /// Zero gravity: the press on a chat was at `p` (screen points, y down); a move of 5 points picks it up (no hold).
  func pillGrab(_ id: String, at p: CGPoint) {
    guard let c = pill(id) else { return }
    pillHold = (id, p, p.x - c.px, p.y - c.py)
  }
  /// The pointer moved while pressed on a chat: past 5 points it is picked up and follows the pointer, the others drift.
  func pillMove(_ id: String, to p: CGPoint, now t: Double) {
    at(t)
    guard let g = pillHold, g.id == id, let c = pill(id) else { return }
    if !draggingPill {
      guard hypot(p.x - g.at.x, p.y - g.at.y) >= OrbFree.pickUp, !c.closing, c.pop.x >= 0.6, mode == .idle, shown, !docked, !tucked else { return }
      startPillDrag(c)
    }
    free.moveDrag(to: CGPoint(x: p.x - g.gx - x, y: p.y - g.gy - y), t: t, orb: CGPoint(x: x, y: y), bounds: zones.bounds)
    applyFree()
    dirty = true
  }
  private func startPillDrag(_ c: OrbPill) {
    if !free.custom {
      // the arrangement as it is now becomes free (the dots stop circling where they are)
      let turn = orbit
      free.enter(open.map { p in let (tx, ty) = turned(p.ox.x, p.oy.x, by: turn); return (p.id, CGFloat(tx), CGFloat(ty), p.w, p.h) }, now: now)
      orbitBase = 0; orbitSince = now
      applyFree()
    }
    gcA.t = 0; lk.t = max(layout.lineK, 0.65)
    if free.startDrag(c.id, now: now) { sound(.blip(7)); burst(c.px, c.py, .tone(c.tone), 8, 30, 90) }   // pulled out of its cluster
    draggingPill = true
    c.tap.t = 1.06
    hint.s.t = 0
    sound(.lift)
  }
  /// Every free chat's spring is put exactly where zero gravity has it (offsets from the circle).
  private func applyFree() {
    for (id, b) in free.bodies { guard let c = pill(id) else { continue }; c.ox.snap(Double(b.x)); c.oy.snap(Double(b.y)) }
  }
  /// The circle's menu: Tidy up. Everything animates back into the chosen layout.
  func tidyUp(now t: Double) {
    at(t)
    let was = free.custom || kept != nil
    exitFree()
    if shown && !docked { layoutPills(stagger: true) }
    if was { sound(.whoosh(0.2)); sound(.blip(2)) } else { sound(.click) }
    dirty = true
  }
  private func exitFree() { free.exit(); draggingPill = false; pillHold = nil; orbitBase = 0; orbitSince = now; kept = nil; keepFree() }
  /// Master started: the arrangement kept from before (OrbFreeSaved.load; nil: none, or one that did not read back). It comes
  /// back, relative to the circle, as each of its chats shows again; until then the layout places them.
  func restoreFree(_ s: OrbFreeSaved?) { kept = s; lastKept = s; keptFrom = nil }
  /// Writes the arrangement (with the kept chats still to come back) when it differs from what is kept. Never mid drag.
  private func keepFree() {
    guard free.drag == nil else { return }
    let s = OrbFreeSaved.merge(free.saved, waiting: kept)
    if s != lastKept { lastKept = s; fx.keepFree(s) }
  }
  /// The button came up: a click when it is still on the chat (and it was not dragged).
  func pillUp(_ id: String, inside: Bool, now t: Double) {
    at(t)
    guard let c = pill(id) else { return }
    c.tap.t = 1; dirty = true
    let dragged = draggingPill && pillHold?.id == id
    pillHold = nil
    if dragged { draggingPill = false; free.endDrag(now: now); return }   // let go: it drifts to a stop where it is
    guard inside, c.pop.x >= 0.6 else { return }
    sound(.click); setActive(c)
    if c.draft { showHint(OrbWords.hintDraft, now: now) }
    fx.open(c.id)
  }
  /// The pointer is over this chat (nil: over none). Dots show the name then, and stand still while it is on one.
  func hover(_ id: String?, now t: Double) {
    at(t)
    for c in pills { let v: Double = c.id == id && !c.closing ? 1 : 0; if c.hover.t != v { c.hover.t = v; dirty = true } }
    if layout == .dots && !free.custom { if id != nil { pauseOrbit() } else { resumeOrbit() } }
  }
  /// Dots: where a dot's name shows while the pointer is on it: on the dot's outer side, away from the circle.
  func dotLabel(_ p: OrbPill) -> OrbRect {
    let size = labelSize(p), bd = zones.bounds, tx = p.px - x, ty = p.py - y, gap: CGFloat = 9
    var l = p.px - size.width / 2, t = p.py - p.h / 2 - gap - size.height
    if abs(tx) > abs(ty) * 1.2 { t = p.py - size.height / 2; l = tx < 0 ? p.px - p.w / 2 - gap - size.width : p.px + p.w / 2 + gap }
    else if ty > 0 { t = p.py + p.h / 2 + gap }
    return OrbRect(OrbMath.clamp(l, bd.l, bd.r - size.width), OrbMath.clamp(t, bd.t, bd.b - size.height), w: size.width, h: size.height)
  }

  enum Hit: Equatable { case none, orb, pill(String), cardClose, card }
  /// The card's cross and its button, inside the card (the scene knows where it drew them).
  var cardHot: (OrbCardKind, CGSize) -> [OrbRect] = { _, s in [OrbRect(0, 0, w: s.width, h: s.height)] }
  /// What is under a point: the card first, then the circle, then the chats (as they are stacked).
  func hit(_ p: CGPoint, now t: Double? = nil) -> Hit {
    if let t, orbiting { at(t); pose() }                   // the dots have moved on since the last frame
    if card.vis, card.s.x > 0.5, let r = card.rect, r.contains(p) {
      let local = CGPoint(x: p.x - r.l, y: p.y - r.t)
      return cardHot(card.kind, CGSize(width: r.w, height: r.h)).contains { $0.contains(local) } ? .cardClose : .card
    }
    if orbOn, shown, hypot(p.x - x, p.y - y) <= max(rr, 12) + 3 { return .orb }
    let under = pills.filter { !$0.closing && $0.visible && $0.pop.x > 0.6 && $0.hitRect.inflate(layout == .dots ? 9 : 0).contains(p) }
    // Dots get a bigger target than they look: where two targets meet, the dot nearest the point wins (Astra 1.89 finding 5)
    if layout == .dots, let c = under.min(by: { hypot($0.hitRect.midX - p.x, $0.hitRect.midY - p.y) < hypot($1.hitRect.midX - p.x, $1.hitRect.midY - p.y) }) { return .pill(c.id) }
    if let c = under.last { return .pill(c.id) }
    return .none
  }

  // MARK: - one frame

  /// Moves everything on to `t` (seconds, any steady clock). True while something still moves: the caller keeps its
  /// display link running. False: everything rests, and the next call is only needed at `nextTimer` or after a change.
  @discardableResult func step(now t: Double) -> Bool {
    let dt = min(0.05, max(0.0005, t - last))
    last = t; at(t)
    let n = max(1, Int((dt * 240).rounded(.up))), h = dt / Double(n)
    runTimers()
    if needLayout {
      needLayout = false
      if shown {
        if card.vis { placeCard() }
        if mode == .idle, let s = settingsRingSpot(near: restPos) {
          if home == nil { home = restPos }
          glideTo(s, carry: false)
        } else {
          layoutPills()
        }
        if mode == .idle {
          let s = safe(CGPoint(x: x, y: y))
          if hypot(s.x - x, s.y - y) > 1 { glideTo(s, carry: false) }
        }
      }
    }
    var act = dirty
    dirty = false
    if mode == .fly {
      var b = OrbThrow.Body(x: Double(x), y: Double(y), vx: vx, vy: vy)
      let hit = OrbThrow.step(&b, dt: dt, n: n, radius: Double(R0), bounds: zones.bounds)
      x = CGFloat(b.x); y = CGFloat(b.y); vx = b.vx; vy = b.vy
      if hit > 220 { sound(.thud(hit / 3200 * 0.07)); press.kick(-hit / 900) }
      if OrbThrow.stopped(b) { settle() }
      act = true
    }
    func run(_ s: inout OrbSpring) { if !s.rest { s.step(h, n); act = true } }
    run(&appear); run(&press); run(&sz); run(&dockK); run(&card.s); run(&travel.s); run(&hint.s); run(&morph); run(&lk); run(&curv)
    run(&gcL); run(&gcT); run(&gcR); run(&gcB); run(&gcA)
    if mode == .glide { run(&gx); run(&gy) }
    for c in pills {
      run(&c.pos); run(&c.pop); run(&c.line); run(&c.ox); run(&c.oy); run(&c.tap); run(&c.hl); run(&c.hover); run(&c.lx); run(&c.ly)
      if c.fly != nil { run(&c.fly!) }
    }
    // zero gravity: the drag, the drift and the ease to a stop (nothing to work out once it is frozen)
    if free.active, free.custom, shown, !docked, mode == .idle {
      let r = free.step(dt: dt, now: now, orb: CGPoint(x: x, y: y), r: R0, bounds: zones.bounds, obstacles: zones.obstacles(card: card.vis ? card.rect : nil))
      applyFree()
      if let (_, b) = r.stuck { sound(.pop); if let pb = pill(b) { burst(pb.px, pb.py, .white, 10, 30, 100) } }
      if r.moving { act = true } else { keepFree() }   // frozen: kept across a restart if it changed
    }
    if mode == .docked || mode == .launch, let p = OrbGeo.dockPoint(zones) { x = p.x; y = p.y }
    if mode == .glide {
      x = CGFloat(gx.x); y = CGFloat(gy.x)
      if gx.rest && gy.rest {
        mode = .idle; vx = 0; vy = 0
        let f = onGlide
        onGlide = nil
        f?()
        if mode == .idle && shown { keepSpot() }
      }
    }
    for i in stride(from: pills.count - 1, through: 0, by: -1) {
      let c = pills[i]
      if c.drawing && !c.popped && c.line.x > 0.84 {
        c.popped = true; c.pop.t = 1; sound(.pop)
        burst(x + CGFloat(c.ox.x), y + CGFloat(c.oy.x), .tone(c.tone), 12, 50, 160)
      }
      if c.drawing && c.line.rest { c.drawing = false; if let f = c.then { c.then = nil; f() } }
      if let f = c.fly, f.x < 0.04 { c.fly = nil; sound(.land); press.kick(2.6); burst(x, y, .tone(.work), 10, 40, 110) }
      if c.closing && c.pop.rest && c.pop.x == 0 { pills.remove(at: i); act = true }
    }
    if travel.on {
      if !travel.arrived && travel.s.x > 1.8 {
        travel.arrived = true
        if let to = travel.to, !to.closing, to.id == activeId { to.hl.t = 1; to.pop.kick(1.6) }
      }
      if travel.s.rest { travel.on = false; travel.from = nil }
    }
    if !shown && orbOn && appear.rest && appear.x == 0 { orbOn = false; act = true }
    // sparks: a growing branch sheds a few at its tip, the orb leaves a light trail on its way in or out of the island
    if !calm {
      if trail && orbOn {
        trailOwed += dt * 120
        while trailOwed >= 1 {
          trailOwed -= 1
          let pink = Int(trailOwed * 7) % 2 == 0
          particles.append(OrbParticle(x: Double(x) + (rnd() - 0.5) * 10, y: Double(y) + (rnd() - 0.5) * 10, vx: (rnd() - 0.5) * 30, vy: (rnd() - 0.5) * 30,
                                       life: 1, decay: 2 + rnd() * 1.4, r: 1 + rnd() * 1.6, ink: pink ? .accent : .white))
        }
      }
      for c in pills where c.drawing && c.line.x < 1 {
        guard let cv = c.curve, rnd() < 0.9 * dt * 60 else { continue }
        let tip = OrbMath.bez(cv, CGFloat(min(1, max(0, c.line.x))))
        let d = max(1, hypot(c.px - x, c.py - y)), ux = Double((c.px - x) / d), uy = Double((c.py - y) / d)
        particles.append(OrbParticle(x: Double(tip.x), y: Double(tip.y), vx: (rnd() - 0.5) * 40 - ux * 20, vy: (rnd() - 0.5) * 40 - uy * 20,
                                     life: 1, decay: 2.4 + rnd() * 1.5, r: 0.8 + rnd() * 1.3, ink: .tone(c.tone)))
      }
    }
    if !particles.isEmpty {
      let drag = pow(0.94, dt * 60)
      particles = particles.compactMap { p in
        var q = p
        q.life -= q.decay * dt
        if q.life <= 0 { return nil }
        q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= drag; q.vy *= drag
        return q
      }
      act = true
    }
    if now - bloomAt < 0.8 || travel.on || trail { act = true }
    pose()
    // the branch's soft elastic: its handles lag behind the chat's own motion (the prototype's lx and ly)
    for c in pills {
      // circling dots have no branch, and the window server moves them: nothing to bend, no frame to ask for
      if orbiting { c.lpx = nil; c.lpy = nil; if c.lx.x != 0 || c.ly.x != 0 { c.lx.snap(0); c.ly.snap(0) }; continue }
      if let lpx = c.lpx, let lpy = c.lpy, dt > 0 {
        let vx = Double(c.px - lpx) / dt, vy = Double(c.py - lpy) / dt
        let tx = Double(OrbMath.clamp(CGFloat(-vx * 0.05), -46, 46)), ty = Double(OrbMath.clamp(CGFloat(-vy * 0.05), -46, 46))
        if abs(tx - c.lx.t) > 0.01 { c.lx.t = tx }
        if abs(ty - c.ly.t) > 0.01 { c.ly.t = ty }
        if !c.lx.rest || !c.ly.rest { act = true }
      }
      c.lpx = c.px; c.lpy = c.py
    }
    return act
  }

  /// How far the bloom that greets the circle has got, 0 to 1 (nil: none now).
  var bloom: Double? { let k = (now - bloomAt) / 0.75; return k >= 0 && k < 1 ? k : nil }
  /// How big the circle is drawn against its full 88 point picture.
  var orbScale: CGFloat { max(0, OrbMath.lerp(CGFloat(sz.x) / 88, OrbGeo.dockSize / 88, CGFloat(dockK.x)) * CGFloat(appear.x) * CGFloat(press.x)) }
  /// 0 in the open, 1 as the island's small blob.
  var dockedLook: CGFloat { CGFloat(min(1, max(0, dockK.x))) }

  /// Where everything is this frame (the prototype's render and the geometry of its drawScene).
  private func pose() {
    rr = OrbMath.lerp(CGFloat(sz.x), OrbGeo.dockSize, CGFloat(dockK.x)) / 2 * CGFloat(max(0, appear.x)) * CGFloat(press.x)
    let gone = !shown && appear.x < 0.01
    let kc = curveK, turn = orbit
    for c in pills {
      let pop = CGFloat(c.pop.x), p = CGFloat(c.pos.x), hl = OrbMath.clamp(CGFloat(c.hl.x), 0, 1.2)
      let (ox, oy) = turned(c.ox.x, c.oy.x, by: turn)
      c.px = x + CGFloat(ox) * p; c.py = y + CGFloat(oy) * p
      c.curve = nil
      if pop <= 0.01 || gone { c.visible = false; c.s = 0.4; c.alpha = 0; c.lift = 0 }
      else {
        c.visible = true; c.lift = 3 * hl
        c.s = (0.4 + 0.6 * min(pop, 1.1)) * CGFloat(c.tap.x) * (1 + 0.035 * hl)
        c.alpha = OrbMath.clamp((pop - 0.08) * 1.8, 0, 1)
      }
      guard !gone, c.pos.x > 0.02, c.drawing || c.pop.x > 0.02 else { continue }
      let dx = c.px - x, dy = c.py - y, d = hypot(dx, dy)
      if d < rr + 6 { continue }
      let ux = dx / d, uy = dy / d, s = c.drawing ? 1 : c.s
      let hw = c.w * s / 2, hh = c.h * s / 2
      var side = c.att?.h ?? (abs(ux) > abs(uy))
      if side && abs(dx) < hw + 8 { side = false } else if !side && abs(dy) < hh + rr + 4 { side = true }
      var nx: CGFloat = 0, ny: CGFloat = 0, ex = c.px, ey = c.py
      if side { nx = OrbMath.sign1(dx); ex = c.px - nx * (hw - 1) } else { ny = OrbMath.sign1(dy); ey = c.py - ny * (hh - 1) }
      // curved and straight lines are one shape: straight ones start toward the end point, with their handles on the line
      let ed = max(hypot(ex - x, ey - y), 0.0001), vx2 = (ex - x) / ed, vy2 = (ey - y) / ed
      let qx = ux * kc + vx2 * (1 - kc), qy = uy * kc + vy2 * (1 - kc), ql = max(hypot(qx, qy), 0.0001)
      let sx = x + qx / ql * (rr - 1), sy = y + qy / ql * (rr - 1)
      let L = hypot(ex - sx, ey - sy)
      if L < 3 { continue }
      let bx = cos(c.base), by = sin(c.base), mx = bx * 0.5 + ux * 0.5, my = by * 0.5 + uy * 0.5
      let ex2 = CGFloat(c.lx.x), ey2 = CGFloat(c.ly.x), lag = 1 - kc   // the soft elastic; straight lines bend with it too
      let cc = [sx + mx * L * 0.4 + ex2 * 0.6, sy + my * L * 0.4 + ey2 * 0.6, ex - nx * L * 0.42 + ex2, ey - ny * L * 0.42 + ey2]
      let sl = [OrbMath.lerp(sx, ex, 1 / 3), OrbMath.lerp(sy, ey, 1 / 3), OrbMath.lerp(sx, ex, 2 / 3), OrbMath.lerp(sy, ey, 2 / 3)]
      c.curve = [sx, sy, OrbMath.lerp(sl[0], cc[0], kc) + ex2 * 0.6 * lag, OrbMath.lerp(sl[1], cc[1], kc) + ey2 * 0.6 * lag,
                 OrbMath.lerp(sl[2], cc[2], kc) + ex2 * lag, OrbMath.lerp(sl[3], cc[3], kc) + ey2 * lag, ex, ey]
      c.thin = OrbMath.clamp(170 / L, 0.5, 1)   // a stretched branch gets thinner
      c.end = CGPoint(x: ex, y: ey)
      c.lineAlpha = c.drawing ? 1 : OrbMath.clamp((CGFloat(c.pop.x) - 0.05) * 1.6, 0, 1)
      c.frac = OrbMath.clamp(CGFloat(c.line.x), 0, 1)
    }
  }

  // MARK: - the room the panel needs

  /// The rectangle everything drawn fits in right now, and whether the panel should simply travel with the circle
  /// (a drag or a flight: the circle keeps its place inside a panel that moves).
  func stage() -> (rect: OrbRect, attached: Bool) {
    let R = max(CGFloat(sz.x), CGFloat(prefs.size)) / 2, box = R * 1.6 + 46
    let c = CGPoint(x: x, y: y)
    if mode == .drag || mode == .fly { return (OrbRect(around: c, radius: trail ? 260 : box), true) }
    var r = OrbRect(around: c, radius: box)
    if mode == .glide { r = r.union(OrbRect(around: glideFrom, radius: box + 50)).union(OrbRect(around: CGPoint(x: gx.t, y: gy.t), radius: box + 50)) }
    for p in pills {
      // where it rests, with room for its shadow, its glow and the small swell as it lands; and where it is on the way
      if let t = p.target, p.pos.t > 0 || p.visible { r = r.union(OrbRect(c.x + CGFloat(p.ox.t) - t.w / 2, c.y + CGFloat(p.oy.t) - t.h / 2, w: t.w, h: t.h).inflate(56 + max(t.w, t.h) * 0.12)) }
      if p.visible { r = r.union(p.hitRect.inflate(44)) }
      if layout == .dots, p.hover.t > 0 || p.hover.x > 0.01 { r = r.union(dotLabel(p).inflate(26)) }
    }
    if gcA.x > 0.01 || gcA.t > 0 { r = r.union(OrbRect(l: c.x + CGFloat(min(gcL.x, gcL.t)), t: c.y + CGFloat(min(gcT.x, gcT.t)), r: c.x + CGFloat(max(gcR.x, gcR.t)), b: c.y + CGFloat(max(gcB.x, gcB.t))).inflate(60)) }
    if let cr = card.rect, card.vis || card.s.x > 0.001 { r = r.union(cr.inflate(72)) }
    if hint.s.x > 0.001 || hint.s.t > 0 { r = r.union(hint.rect.inflate(26)) }
    if tipArrow > 0, let isl = zones.island { r = r.union(OrbRect(around: CGPoint(x: isl.midX, y: isl.b + 12), radius: 30)) }
    return (r, false)
  }
}
