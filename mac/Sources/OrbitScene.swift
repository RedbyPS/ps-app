import AppKit
import QuartzCore

// The Dynamic Orb drawn (the developer, 11 Dec 2026): Core Animation layers for everything OrbitEngine.swift moves. The circle, each chat
// (in all six layouts' shapes), the What's New card and the hint are layers whose pictures are drawn once and then only moved,
// scaled and faded by the compositor; the branches, sparks and glows that change shape every frame are one canvas layer that is
// redrawn only while something moves. Things that move by themselves for as long as they show (spinners, the red ping, the
// typing bead, the light running along a working branch, the dots circling) are Core Animation animations: the window server
// plays them, so Master does no work for them and its display link stays stopped while the orb rests.
// No window here: tests/orbit-frames.swift builds this same layer tree with no window at all and draws it into pictures with
// CALayer.render(in:), which ignores animations, so `still` gives those self moving parts a fixed moment instead.
// The look is the approved prototype's (ps-handover-notes/orbit-prototype/dist/index.html): its colours, sizes, radii and shadows.

/// A layer that never animates by itself: every change is the engine's spring, frame by frame.
class OrbQuietLayer: CALayer {
  override func action(forKey event: String) -> CAAction? { nil }
}
final class OrbQuietShape: CAShapeLayer {
  override func action(forKey event: String) -> CAAction? { nil }
}
/// A layer with a picture drawn by a closure, with the top left as 0,0 (as the prototype's page has it).
final class OrbDrawLayer: OrbQuietLayer {
  var paint: ((CGContext, CGSize) -> Void)?
  override init() { super.init(); needsDisplayOnBoundsChange = true; contentsScale = 2 }
  override init(layer: Any) { super.init(layer: layer) }
  required init?(coder: NSCoder) { fatalError("not used") }
  override func draw(in ctx: CGContext) {
    ctx.saveGState()
    ctx.translateBy(x: 0, y: bounds.height); ctx.scaleBy(x: 1, y: -1)
    paint?(ctx, bounds.size)
    ctx.restoreGState()
  }
}

enum OrbPaint {
  static let accent = (r: CGFloat(0xec) / 255, g: CGFloat(0x4e) / 255, b: CGFloat(0x86) / 255)
  static func rgb(_ hex: String) -> (r: CGFloat, g: CGFloat, b: CGFloat) { OrbColor.parse(hex) ?? (1, 1, 1) }
  static func color(_ c: (r: CGFloat, g: CGFloat, b: CGFloat), _ a: CGFloat = 1) -> CGColor { CGColor(srgbRed: c.r, green: c.g, blue: c.b, alpha: a) }
  static func white(_ a: CGFloat) -> CGColor { CGColor(srgbRed: 1, green: 1, blue: 1, alpha: a) }
  static func black(_ a: CGFloat) -> CGColor { CGColor(srgbRed: 0, green: 0, blue: 0, alpha: a) }
  static func gray(_ r: Int, _ g: Int, _ b: Int, _ a: CGFloat = 1) -> CGColor { CGColor(srgbRed: CGFloat(r) / 255, green: CGFloat(g) / 255, blue: CGFloat(b) / 255, alpha: a) }
  /// CSS color-mix(in srgb, c p%, white at alpha w): the mix of a solid colour with a faint white.
  static func mix(_ c: (r: CGFloat, g: CGFloat, b: CGFloat), _ p: CGFloat, whiteAlpha w: CGFloat) -> CGColor {
    let a = p + (1 - p) * w
    guard a > 0 else { return white(0) }
    return CGColor(srgbRed: (c.r * p + (1 - p) * w) / a, green: (c.g * p + (1 - p) * w) / a, blue: (c.b * p + (1 - p) * w) / a, alpha: a)
  }
  /// A CSS font weight (400 to 900) as the system font's.
  static func font(_ size: CGFloat, _ css: CGFloat) -> NSFont {
    let stops: [(CGFloat, CGFloat)] = [(400, 0), (500, 0.23), (600, 0.3), (700, 0.4), (800, 0.56), (900, 0.62)]
    var w: CGFloat = 0
    for i in 1..<stops.count where css >= stops[i - 1].0 { let (a, b) = (stops[i - 1], stops[i]); w = a.1 + (b.1 - a.1) * min(1, (css - a.0) / (b.0 - a.0)) }
    return NSFont.systemFont(ofSize: size, weight: NSFont.Weight(rawValue: w))
  }
  static func text(_ s: String, _ size: CGFloat, _ weight: CGFloat, _ color: CGColor, kern: CGFloat = 0) -> NSAttributedString {
    NSAttributedString(string: s, attributes: [.font: font(size, weight), .foregroundColor: NSColor(cgColor: color) ?? .white, .kern: kern])
  }
  static func width(_ s: NSAttributedString) -> CGFloat { ceil(s.size().width * 100) / 100 }
  /// Draws one line of text with its line box's top at y (the box is `lineH` tall), cut with an ellipsis at `maxW`.
  static func draw(_ s: NSAttributedString, x: CGFloat, y: CGFloat, lineH: CGFloat, maxW: CGFloat? = nil, right: Bool = false, in ctx: CGContext) {
    let size = s.size()
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: true)
    let top = y + (lineH - size.height) / 2
    if let m = maxW, size.width > m {
      let p = NSMutableParagraphStyle(); p.lineBreakMode = .byTruncatingTail; p.alignment = right ? .right : .left
      let t = NSMutableAttributedString(attributedString: s); t.addAttribute(.paragraphStyle, value: p, range: NSRange(location: 0, length: t.length))
      t.draw(with: CGRect(x: right ? x - m : x, y: top, width: m, height: size.height + 2), options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine])
    } else { s.draw(at: CGPoint(x: right ? x - size.width : x, y: top)) }
    NSGraphicsContext.restoreGraphicsState()
  }
  /// A CSS box shadow for the next fill: offsets and blur are in points whatever the layer's scale (Core Graphics counts
  /// them in pixels of the picture, with y upwards).
  static func shadow(_ ctx: CGContext, dx: CGFloat = 0, dy: CGFloat, blur: CGFloat, _ color: CGColor) {
    let k = hypot(ctx.ctm.a, ctx.ctm.b)
    ctx.setShadow(offset: CGSize(width: dx * k, height: -dy * k), blur: blur * k, color: color)
  }
  static func pill(_ r: CGRect, _ radius: CGFloat) -> CGPath { CGPath(roundedRect: r, cornerWidth: min(radius, r.width / 2, r.height / 2), cornerHeight: min(radius, r.width / 2, r.height / 2), transform: nil) }
  static func linear(_ ctx: CGContext, _ colors: [CGColor], _ stops: [CGFloat], from a: CGPoint, to b: CGPoint) {
    guard let g = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: colors as CFArray, locations: stops) else { return }
    ctx.drawLinearGradient(g, start: a, end: b, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
  }
  static func radial(_ ctx: CGContext, _ colors: [CGColor], _ stops: [CGFloat], center c: CGPoint, radius r: CGFloat) {
    guard let g = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: colors as CFArray, locations: stops) else { return }
    ctx.drawRadialGradient(g, startCenter: c, startRadius: 0, endCenter: c, endRadius: r, options: [])
  }
  /// The prototype's glowDot: a white core in a soft halo of the colour.
  static func glowDot(_ ctx: CGContext, _ p: CGPoint, _ r: CGFloat, _ c: (r: CGFloat, g: CGFloat, b: CGFloat), _ a: CGFloat) {
    guard a > 0.003 else { return }
    radial(ctx, [white(0.95 * a), color(c, 0.85 * a), color(c, 0)], [0, 0.25, 1], center: p, radius: r * 3.2)
  }
  /// A shadow that falls inside a shape (CSS inset): drawn by a frame round the shape, clipped to the shape.
  static func inset(_ ctx: CGContext, _ path: CGPath, dx: CGFloat = 0, dy: CGFloat, blur: CGFloat, _ color: CGColor) {
    ctx.saveGState()
    ctx.addPath(path); ctx.clip()
    shadow(ctx, dx: dx, dy: dy, blur: blur, color)
    let box = path.boundingBox.insetBy(dx: -60, dy: -60)
    ctx.addRect(box); ctx.addPath(path)
    ctx.setFillColor(color.copy(alpha: 1) ?? color)
    ctx.fillPath(using: .evenOdd)
    ctx.restoreGState()
  }
  /// The tick of a finished chat (the prototype's 16 point drawing), in a box of this size at this corner.
  static func check(_ ctx: CGContext, at o: CGPoint, size: CGFloat, _ color: CGColor) {
    let k = size / 16
    ctx.saveGState()
    ctx.setStrokeColor(color); ctx.setLineWidth(2.2 * k); ctx.setLineCap(.round); ctx.setLineJoin(.round)
    ctx.move(to: CGPoint(x: o.x + 3.5 * k, y: o.y + 8.5 * k)); ctx.addLine(to: CGPoint(x: o.x + 6.5 * k, y: o.y + 11.5 * k)); ctx.addLine(to: CGPoint(x: o.x + 12.5 * k, y: o.y + 4.5 * k))
    ctx.strokePath()
    ctx.restoreGState()
  }
}

/// One chat's layers: a picture per shape in use (the old layout's fades out as the new one's fades in), the active glow over
/// it, and the small parts that move by themselves (the spinner, the red ping, Stack's pulsing bar, the dot's name).
final class OrbPillLayer: OrbQuietLayer {
  struct Face {
    /// Everything of one shape, so the whole shape fades as one when the layout changes.
    let box = OrbQuietLayer()
    let body = OrbDrawLayer(), glow = OrbDrawLayer()
    let spin = OrbDrawLayer(), ping = OrbQuietShape(), bar = OrbQuietLayer(), rim = OrbQuietShape()
    var key = ""
  }
  var faces: [OrbFace: Face] = [:]
  let label = OrbDrawLayer()
  var labelKey = ""
  static let pad: CGFloat = 46
}

final class OrbitScene {
  let root = OrbQuietLayer()
  private let engine: OrbitEngine
  /// The part of the screen (in the orb's space) the root layer covers: the panel's rectangle.
  private(set) var stage = OrbRect(0, 0, w: 1, h: 1)
  /// Pictures for the proof: a fixed moment (seconds) for the parts that otherwise move by themselves. nil: live.
  var still: Double?
  /// False under Reduce motion or Low Power Mode: the self moving parts rest.
  var motion = true { didSet { if motion != oldValue { perpetualKey = "" } } }
  var scale: CGFloat = 2 { didSet { if scale != oldValue { rescale(root) } } }

  private let canvas = OrbDrawLayer(), plate = OrbDrawLayer(), pillsBox = OrbQuietLayer(), ornaments = OrbQuietLayer()
  private let orb = OrbQuietLayer(), orbGlow = OrbDrawLayer(), orbRing = OrbDrawLayer(), orbSpin = OrbDrawLayer(), orbCore = OrbDrawLayer()
  private let orbNum = OrbDrawLayer(), orbTuck = OrbDrawLayer(), orbDot = OrbDrawLayer(), holdTrack = OrbQuietShape(), holdFill = OrbQuietShape()
  private let card = OrbDrawLayer(), hint = OrbDrawLayer()
  private let tipDash = OrbQuietShape(), tipHead = OrbQuietShape(), tipRunner = OrbDrawLayer()
  private var pillLayers: [String: OrbPillLayer] = [:]
  private var beads: [String: OrbQuietLayer] = [:], runners: [String: OrbDrawLayer] = [:]
  private var orbKey = "", cardKey = "", hintKey = "", plateKey = "", perpetualKey = "", holdKey = ""
  private var cardButtons: [OrbCardKind: [OrbRect]] = [:]
  private var cardSizes: [OrbCardKind: CGSize] = [:]

  init(engine: OrbitEngine) {
    self.engine = engine
    root.masksToBounds = false
    for l in [plate, canvas, ornaments, pillsBox, orb, card, hint] as [CALayer] { root.addSublayer(l) }
    for l in [tipDash, tipHead, tipRunner] as [CALayer] { ornaments.addSublayer(l) }
    for l in [orbGlow, orbRing, orbSpin, orbCore, orbNum, orbTuck, orbDot, holdTrack, holdFill] as [CALayer] { orb.addSublayer(l) }
    orb.bounds = CGRect(x: 0, y: 0, width: 88, height: 88)
    buildOrb()
    canvas.paint = { [unowned self] ctx, _ in self.paintCanvas(ctx) }
    engine.measure = { [unowned self] p, l in self.measure(p, l) }
    engine.cardSize = { [unowned self] k in self.cardSize(k) }
    engine.hintSize = { [unowned self] s in self.hintSize(s) }
    engine.labelSize = { [unowned self] p in self.labelSize(p) }
    engine.cardHot = { [unowned self] k, _ in _ = self.cardSize(k); return self.cardButtons[k] ?? [] }
  }
  private func rescale(_ l: CALayer) { if l is OrbDrawLayer { l.contentsScale = scale; l.setNeedsDisplay() }; if let s = l as? CAShapeLayer { s.contentsScale = scale }; l.sublayers?.forEach(rescale) }

  private var prefs: OrbitPrefs { engine.prefs }
  private func tone(_ t: OrbTone) -> (r: CGFloat, g: CGFloat, b: CGFloat) { OrbPaint.rgb(prefs.colour(t)) }
  /// A point of the orb's space in the root layer (bottom left origin).
  private func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x - stage.l, y: stage.h - (y - stage.t)) }

  // MARK: - sizes the engine asks for

  private func titleText(_ p: OrbPill, _ size: CGFloat = 12.5) -> NSAttributedString { OrbPaint.text(p.title, size, 660, OrbPaint.white(1)) }
  private func metaText(_ p: OrbPill) -> NSAttributedString {
    let m = NSMutableAttributedString(attributedString: OrbPaint.text("\(p.source) · ", 10.5, 400, OrbPaint.white(0.55)))
    m.append(OrbPaint.text(OrbWords.meta(p.tone), 10.5, 650, OrbPaint.color(tone(p.tone))))
    return m
  }
  static let titleCap: CGFloat = 260
  func measure(_ p: OrbPill, _ layout: OrbLayout) -> CGSize {
    let tw = min(OrbitScene.titleCap, OrbPaint.width(titleText(p))), mw = OrbPaint.width(metaText(p))
    switch layout.face {
    case .pill: return CGSize(width: ceil(1 + 8 + 24 + 9 + max(tw, mw) + 14 + 1), height: 44)
    case .cell: return CGSize(width: ceil(1 + 7 + 24 + 9 + max(tw, mw) + 10 + 1), height: 42)
    case .capsule: return CGSize(width: ceil(1 + 16 + tw + 14 + 1), height: 30)
    case .mini: return CGSize(width: ceil(1 + 5 + 18 + 6 + min(200, OrbPaint.width(titleText(p, 11.5))) + 11 + 1), height: 28)
    case .dot: return CGSize(width: 14, height: 14)
    }
  }
  func hintSize(_ s: String) -> CGSize { CGSize(width: ceil(OrbPaint.width(OrbPaint.text(s, 12, 400, OrbPaint.white(1))) + 22), height: 28) }
  func labelSize(_ p: OrbPill) -> CGSize { CGSize(width: ceil(max(min(OrbitScene.titleCap, OrbPaint.width(titleText(p))), OrbPaint.width(metaText(p))) + 20), height: 41) }

  // MARK: - the card's words, laid out once per kind

  private struct CardLayout { var size: CGSize; var paras: [(NSAttributedString, CGRect)]; var tag: (NSAttributedString, CGRect); var title: (NSAttributedString, CGFloat); var button: (NSAttributedString, CGRect); var close: CGRect }
  private var cardLayouts: [String: CardLayout] = [:]
  private func cardLayout(_ k: OrbCardKind) -> CardLayout {
    let key = "\(k.rawValue)|\(prefs.working)|\(prefs.done)|\(prefs.need)"
    if let l = cardLayouts[key] { return l }
    let words = OrbWords.card(k), W: CGFloat = 292, inner = W - 32
    let tag = OrbPaint.text(words.tag.uppercased(), 10.5, 800, OrbPaint.gray(0xff, 0xd3, 0xe3), kern: 10.5 * 0.07)
    let tagRect = CGRect(x: 16, y: 16, width: OrbPaint.width(tag) + 16, height: 20)
    var y = tagRect.maxY + 10
    let title = OrbPaint.text(words.title, 16, 800, OrbPaint.white(1), kern: -0.16)
    let titleY = y
    y += 21.6 + 6
    let ps = NSMutableParagraphStyle(); ps.minimumLineHeight = 18.125; ps.maximumLineHeight = 18.125; ps.lineBreakMode = .byWordWrapping
    var paras: [(NSAttributedString, CGRect)] = []
    for line in words.body {
      let m = NSMutableAttributedString()
      var rest = Substring(line)
      // "{work}", "{done}" and "{need}" become a dot of that state's colour
      while let open = rest.firstIndex(of: "{"), let close = rest[open...].firstIndex(of: "}") {
        m.append(OrbPaint.text(String(rest[..<open]), 12.5, 400, OrbPaint.white(0.8)))
        if let t = OrbTone(rawValue: String(rest[rest.index(after: open)..<close])) { m.append(OrbPaint.text("\u{25CF}", 9.5, 400, OrbPaint.color(tone(t)))) }
        rest = rest[rest.index(after: close)...]
      }
      m.append(OrbPaint.text(String(rest), 12.5, 400, OrbPaint.white(0.8)))
      m.addAttribute(.paragraphStyle, value: ps, range: NSRange(location: 0, length: m.length))
      let h = ceil(m.boundingRect(with: CGSize(width: inner, height: 2000), options: [.usesLineFragmentOrigin]).height / 18.125) * 18.125
      paras.append((m, CGRect(x: 16, y: y, width: inner, height: h)))
      y += h + 6
    }
    y += 10 - 6 + 6
    let btn = OrbPaint.text(words.button, 13, 750, OrbPaint.white(1))
    let bw = OrbPaint.width(btn) + 30
    let btnRect = CGRect(x: W - 16 - bw, y: y, width: bw, height: 30)
    y += 30 + 14
    let l = CardLayout(size: CGSize(width: W, height: ceil(y)), paras: paras, tag: (tag, tagRect), title: (title, titleY), button: (btn, btnRect), close: CGRect(x: W - 36, y: 10, width: 26, height: 26))
    cardLayouts[key] = l
    cardButtons[k] = [OrbRect(l.close.minX, l.close.minY, w: 26, h: 26), OrbRect(btnRect.minX, btnRect.minY, w: btnRect.width, h: btnRect.height)]
    return l
  }
  func cardSize(_ k: OrbCardKind) -> CGSize { cardLayout(k).size }

  // MARK: - one frame: the engine's state onto the layers

  /// The panel's rectangle changed (or not): the root layer covers it.
  func setStage(_ r: OrbRect) {
    stage = r
    root.bounds = CGRect(x: 0, y: 0, width: r.w, height: r.h)
    canvas.frame = root.bounds; pillsBox.frame = root.bounds; ornaments.frame = root.bounds
  }
  func sync() {
    syncOrb(); syncPlate(); syncPills(); syncCard(); syncHint(); syncOrnaments()
    canvas.setNeedsDisplay()
    syncPerpetual()
  }

  // MARK: the circle

  private func buildOrb() {
    let c = CGPoint(x: 44, y: 44)
    orbGlow.bounds = CGRect(x: 0, y: 0, width: 148, height: 148); orbGlow.position = c
    for l in [orbRing, orbSpin, orbNum, orbTuck, orbDot] { l.bounds = CGRect(x: 0, y: 0, width: 88, height: 88); l.position = c }
    orbCore.bounds = CGRect(x: 0, y: 0, width: 88 + 120, height: 88 + 120); orbCore.position = c
    orbDot.bounds = CGRect(x: 0, y: 0, width: 88 + 80, height: 88 + 80)
    orbSpin.paint = { ctx, _ in
      // the prototype's conic sweep on the ring: clear, rising to white at 84 percent of the turn, gone at the end
      ctx.setLineWidth(6.5); ctx.setLineCap(.butt)
      let n = 90
      for i in 0..<n {
        let f = (CGFloat(i) + 0.5) / CGFloat(n)
        let a: CGFloat = f < 0.62 ? 0 : f < 0.84 ? 0.65 * (f - 0.62) / 0.22 : 0.65 * (1 - (f - 0.84) / 0.16)
        guard a > 0.004 else { continue }
        let a0 = -CGFloat.pi / 2 + CGFloat(i) / CGFloat(n) * 2 * .pi, a1 = -CGFloat.pi / 2 + (CGFloat(i + 1) / CGFloat(n)) * 2 * .pi + 0.004
        ctx.setStrokeColor(OrbPaint.white(a))
        ctx.addArc(center: CGPoint(x: 44, y: 44), radius: 40.75, startAngle: a0, endAngle: a1, clockwise: false)
        ctx.strokePath()
      }
    }
    orbCore.paint = { ctx, s in
      let o = (s.width - 88) / 2
      let circle = CGPath(ellipseIn: CGRect(x: o + 9, y: o + 9, width: 70, height: 70), transform: nil)
      ctx.saveGState()
      OrbPaint.shadow(ctx, dy: 12, blur: 28, OrbPaint.black(0.55))
      ctx.addPath(circle); ctx.setFillColor(OrbPaint.gray(0x17, 0x12, 0x1b)); ctx.fillPath()
      ctx.restoreGState()
      ctx.saveGState()
      ctx.addPath(circle); ctx.clip()
      OrbPaint.radial(ctx, [OrbPaint.gray(0x3b, 0x2c, 0x40), OrbPaint.gray(0x17, 0x12, 0x1b), OrbPaint.gray(0x0b, 0x09, 0x0d)], [0, 0.55, 1], center: CGPoint(x: o + 9 + 21, y: o + 9 + 12.6), radius: 84)
      ctx.restoreGState()
      OrbPaint.inset(ctx, circle, dy: -8, blur: 16, OrbPaint.black(0.5))
      OrbPaint.inset(ctx, circle, dy: 1, blur: 0.6, OrbPaint.white(0.2))
    }
    orbTuck.paint = { ctx, _ in
      ctx.setFillColor(OrbPaint.white(0.55))
      for i in 0..<3 { ctx.fillEllipse(in: CGRect(x: 35 + CGFloat(i) * 7, y: 88 - 13 - 4, width: 4, height: 4)) }
    }
    // press and hold: a ring outside the circle that fills over the hold, from the top, clockwise
    let ring = CGMutablePath()
    ring.addArc(center: c, radius: 52.5, startAngle: .pi / 2, endAngle: .pi / 2 - 2 * .pi, clockwise: true)
    for l in [holdTrack, holdFill] {
      l.bounds = orb.bounds; l.position = c; l.path = ring; l.fillColor = nil; l.strokeColor = OrbPaint.white(1); l.lineWidth = 3.75; l.lineCap = .round; l.opacity = 0
      l.shadowColor = OrbPaint.white(1); l.shadowOpacity = 0.55; l.shadowRadius = 4; l.shadowOffset = .zero
    }
    holdFill.strokeEnd = 0
  }
  private func syncOrb() {
    let e = engine
    orb.isHidden = !e.orbOn
    guard e.orbOn else { return }
    orb.position = pt(e.x, e.y)
    orb.setAffineTransform(CGAffineTransform(scaleX: e.orbScale, y: e.orbScale))
    let tones = e.tones, count = tones.count
    let urgent = OrbRules.worst(tones)
    let key = "\(tones.map(\.rawValue).joined())|\(prefs.working)|\(prefs.done)|\(prefs.need)"
    if key != orbKey {
      orbKey = key
      let glowC = tone(urgent ?? .done), ring = OrbRules.ring(tones), cols = Dictionary(uniqueKeysWithValues: OrbTone.allCases.map { ($0, tone($0)) })
      orbGlow.paint = { ctx, s in OrbPaint.radial(ctx, [OrbPaint.color(glowC, 0.5), OrbPaint.color(glowC, 0)], [0, 1], center: CGPoint(x: s.width / 2, y: s.height / 2), radius: s.width / 2) }
      orbRing.paint = { ctx, _ in
        ctx.setLineWidth(6.5); ctx.setLineCap(.butt)
        if ring.isEmpty { ctx.setStrokeColor(OrbPaint.white(0.2)); ctx.strokeEllipse(in: CGRect(x: 3.25, y: 3.25, width: 81.5, height: 81.5)); return }
        for seg in ring {
          ctx.setStrokeColor(OrbPaint.color(cols[seg.tone]!))
          ctx.addArc(center: CGPoint(x: 44, y: 44), radius: 40.75, startAngle: CGFloat(seg.from - 90) * .pi / 180, endAngle: CGFloat(seg.to - 90) * .pi / 180, clockwise: false)
          ctx.strokePath()
        }
      }
      orbNum.paint = { ctx, _ in
        let t = NSAttributedString(string: "\(count)", attributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: 28, weight: NSFont.Weight(rawValue: 0.5)), .foregroundColor: NSColor.white, .kern: -0.56])
        OrbPaint.draw(t, x: 44 - t.size().width / 2 + 0.28, y: 44 - 14, lineH: 28, in: ctx)
      }
      let dotC = count > 0 ? OrbPaint.color(tone(urgent ?? .done)) : OrbPaint.white(0.55)
      orbDot.paint = { ctx, s in
        let o = (s.width - 88) / 2, r = CGRect(x: o + 27, y: o + 27, width: 34, height: 34)
        OrbPaint.shadow(ctx, dy: 0, blur: 22, dotC)
        ctx.setFillColor(dotC); ctx.fillEllipse(in: r.insetBy(dx: -6, dy: -6).insetBy(dx: 6, dy: 6)); ctx.fillEllipse(in: r)
      }
    }
    let docked = e.dockedLook
    orbNum.opacity = Float(1 - docked); orbDot.opacity = Float(docked)
    orbGlow.opacity = Float(0.5 + 0.45 * docked)
    orbTuck.opacity = e.tucked || e.fanOff ? 1 : 0
    orbSpin.opacity = tones.contains(.work) ? 0.55 : 0
    // the hold ring: live it fills by an animation from the moment of the press; in a picture, by the time held
    let holding = e.holding
    holdTrack.opacity = holding ? 0.2 : 0
    holdFill.opacity = holding ? 0.95 : 0
    let hk = holding ? "on\(e.holdStart ?? 0)" : "off"
    if still != nil { holdFill.removeAllAnimations(); holdFill.strokeEnd = CGFloat(e.holdProgress); holdKey = "" }
    else if hk != holdKey {
      holdKey = hk
      holdFill.removeAnimation(forKey: "hold")
      if holding {
        let done = CGFloat(e.holdProgress)
        holdFill.strokeEnd = 1
        let a = CABasicAnimation(keyPath: "strokeEnd")
        a.fromValue = done; a.toValue = 1; a.duration = max(0.01, OrbHold.seconds * Double(1 - done)); a.timingFunction = CAMediaTimingFunction(name: .linear)
        holdFill.add(a, forKey: "hold")
      } else { holdFill.strokeEnd = 0 }
    }
  }

  // MARK: Grid's card

  private func syncPlate() {
    guard let p = engine.plate else { plate.isHidden = true; return }
    plate.isHidden = false
    let pad: CGFloat = 50
    let b = CGRect(x: 0, y: 0, width: p.rect.w + pad * 2, height: p.rect.h + pad * 2)
    if plate.bounds.size != b.size { plate.bounds = b }
    plate.position = pt(p.rect.midX, p.rect.midY)
    plate.opacity = Float(p.alpha)
    if plateKey != "set" {
      plateKey = "set"
      plate.paint = { ctx, s in
        let r = CGRect(x: 50, y: 50, width: s.width - 100, height: s.height - 100), path = OrbPaint.pill(r, 16)
        ctx.saveGState()
        OrbPaint.shadow(ctx, dy: 10, blur: 26, OrbPaint.black(0.45))
        ctx.addPath(path); ctx.setFillColor(OrbPaint.gray(28, 21, 32, 0.94)); ctx.fillPath()
        ctx.restoreGState()
        ctx.addPath(OrbPaint.pill(r.insetBy(dx: 0.5, dy: 0.5), 15.5)); ctx.setStrokeColor(OrbPaint.white(0.12)); ctx.setLineWidth(1); ctx.strokePath()
      }
    }
  }

  // MARK: the chats

  private func syncPills() {
    let e = engine
    let alive = Set(e.pills.map(\.id))
    for (id, l) in pillLayers where !alive.contains(id) { l.removeFromSuperlayer(); pillLayers[id] = nil }
    let m = e.morphT, to = e.layout.face, from = e.layoutWas.face
    for (z, p) in e.pills.enumerated() {
      let l = pillLayers[p.id] ?? { let n = OrbPillLayer(); pillsBox.addSublayer(n); pillLayers[p.id] = n; return n }()
      l.zPosition = CGFloat(z) + (p.id == e.free.drag ? 1000 : 0)   // a chat being dragged rides on top
      l.isHidden = !p.visible
      guard p.visible else { continue }
      l.position = pt(p.px, p.py - p.lift)
      l.setAffineTransform(CGAffineTransform(scaleX: p.s, y: p.s))
      l.opacity = Float(p.alpha)
      let hl = OrbMath.clamp(CGFloat(p.hl.x), 0, 1)
      for face in OrbFace.allCases {
        let want: CGFloat = face == to ? (from == to ? 1 : m) : face == from ? 1 - m : 0
        if want <= 0.004 { l.faces[face]?.box.isHidden = true; continue }
        let f = l.faces[face] ?? makeFace(l, face)
        f.box.isHidden = false
        // the shape that is going keeps the size it had; the one that is coming has the new one
        let size = face == to ? CGSize(width: p.w, height: p.h) : measure(p, e.layoutWas)
        paintFace(l, face, p, size)
        f.box.opacity = Float(want)
        f.glow.opacity = Float(hl)
        f.rim.opacity = Float(CGFloat(min(1, max(0, p.hover.x))) * (1 - hl) * (face == .dot ? 0 : 1))
      }
      // Dots: the name beside the dot while the pointer is on it
      let showLabel = to == .dot && p.hover.x > 0.01
      l.label.isHidden = !showLabel
      if showLabel {
        if l.label.superlayer == nil { root.addSublayer(l.label) }
        let r = e.dotLabel(p), k = "\(p.version)|\(r.w)"
        l.label.bounds = CGRect(x: 0, y: 0, width: r.w + 60, height: r.h + 60)
        if k != l.labelKey { l.labelKey = k; l.label.paint = labelPaint(p, r) }
        let h = CGFloat(min(1, max(0, p.hover.x)))
        l.label.position = pt(r.midX, r.midY + (1 - h) * 4 * (r.midY < p.py ? 1 : -1))
        l.label.opacity = Float(h)
        l.label.zPosition = 500
      } else if l.label.superlayer != nil { l.label.removeFromSuperlayer(); l.labelKey = "" }
    }
  }
  private func makeFace(_ l: OrbPillLayer, _ face: OrbFace) -> OrbPillLayer.Face {
    let f = OrbPillLayer.Face()
    l.addSublayer(f.box)
    for s in [f.body, f.glow, f.bar, f.rim, f.ping, f.spin] as [CALayer] { f.box.addSublayer(s) }
    f.ping.fillColor = nil; f.rim.fillColor = nil; f.rim.lineWidth = 1; f.rim.opacity = 0
    for s in [f.body, f.glow, f.spin] { s.contentsScale = scale }
    l.faces[face] = f
    return f
  }
  /// Where the state icon's middle is in a face of this size, and how big it is.
  private func icon(_ face: OrbFace, _ size: CGSize) -> (c: CGPoint, d: CGFloat)? {
    switch face {
    case .pill: return (CGPoint(x: 1 + 8 + 12, y: size.height / 2), 24)
    case .mini: return (CGPoint(x: 1 + 5 + 9, y: size.height / 2), 18)
    case .cell: return (CGPoint(x: engine.chipRight ? size.width - 1 - 7 - 12 : 1 + 7 + 12, y: size.height / 2), 24)
    case .capsule, .dot: return nil
    }
  }
  private func paintFace(_ l: OrbPillLayer, _ face: OrbFace, _ p: OrbPill, _ size: CGSize) {
    guard var f = l.faces[face] else { return }
    let key = "\(p.version)|\(size.width)x\(size.height)|\(prefs.working)\(prefs.done)\(prefs.need)|\(engine.chipRight)"
    guard key != f.key else { return }
    f.key = key
    l.faces[face] = f
    let pad = OrbPillLayer.pad, w = size.width, h = size.height
    let box = CGRect(x: 0, y: 0, width: w + pad * 2, height: h + pad * 2)
    for s in [f.body, f.glow] { s.bounds = box; s.position = .zero }
    let sc = tone(p.tone), title = p.title, tn = p.tone, typing = p.typing, draft = p.draft && !p.typing, chipR = engine.chipRight
    let meta = metaText(p), ic = icon(face, size)
    let radius: CGFloat = face == .cell ? 12 : face == .capsule ? 9 : h / 2
    let rect = CGRect(x: pad, y: pad, width: w, height: h)
    f.body.paint = { ctx, _ in
      let path = OrbPaint.pill(rect, radius)
      if face == .dot {
        ctx.saveGState()
        OrbPaint.shadow(ctx, dy: 0, blur: 12, OrbPaint.color(sc))
        ctx.setFillColor(OrbPaint.color(sc)); ctx.fillEllipse(in: rect)
        ctx.restoreGState()
        ctx.setStrokeColor(OrbPaint.gray(10, 8, 12, 0.6)); ctx.setLineWidth(2); ctx.strokeEllipse(in: rect.insetBy(dx: 1, dy: 1))
        return
      }
      if face == .cell {
        ctx.addPath(path); ctx.setFillColor(OrbPaint.white(0.05)); ctx.fillPath()
        ctx.addPath(OrbPaint.pill(rect.insetBy(dx: 0.5, dy: 0.5), radius - 0.5)); ctx.setStrokeColor(OrbPaint.white(0.09)); ctx.setLineWidth(1); ctx.strokePath()
      } else {
        ctx.saveGState()
        if face == .capsule { OrbPaint.shadow(ctx, dy: 6, blur: 16, OrbPaint.black(0.35)) } else { OrbPaint.shadow(ctx, dy: 8, blur: 22, OrbPaint.black(0.42)) }
        ctx.addPath(path); ctx.setFillColor(OrbPaint.gray(30, 23, 34, 0.95)); ctx.fillPath()
        ctx.restoreGState()
        ctx.saveGState()
        ctx.addPath(path); ctx.clip()
        ctx.clear(rect)
        OrbPaint.linear(ctx, [OrbPaint.gray(40, 31, 44, 0.95), OrbPaint.gray(21, 16, 25, 0.95)], [0, 1], from: CGPoint(x: 0, y: rect.minY), to: CGPoint(x: 0, y: rect.maxY))
        ctx.restoreGState()
        OrbPaint.inset(ctx, path, dy: 1, blur: 0.5, OrbPaint.white(0.08))
        ctx.addPath(OrbPaint.pill(rect.insetBy(dx: 0.5, dy: 0.5), radius - 0.5)); ctx.setStrokeColor(OrbPaint.mix(sc, 0.4, whiteAlpha: 0.1)); ctx.setLineWidth(1); ctx.strokePath()
      }
      // the state icon: a soft disc of the colour with a spinner (drawn by its own turning layer), a tick or a question mark
      if let ic {
        let c = CGPoint(x: pad + ic.c.x, y: pad + ic.c.y), d = ic.d, k = d / 24
        ctx.setFillColor(OrbPaint.color(sc, 0.18)); ctx.fillEllipse(in: CGRect(x: c.x - d / 2, y: c.y - d / 2, width: d, height: d))
        if tn == .done { OrbPaint.check(ctx, at: CGPoint(x: c.x - 7 * k, y: c.y - 7 * k), size: 14 * k, OrbPaint.color(sc)) }
        if tn == .need {
          let q = OrbPaint.text("?", d == 24 ? 14 : 11, 850, OrbPaint.color(sc))
          OrbPaint.draw(q, x: c.x - q.size().width / 2, y: c.y - d / 2, lineH: d, in: ctx)
        }
        if tn == .work { ctx.setStrokeColor(OrbPaint.color(sc, 0.26)); ctx.setLineWidth(d == 24 ? 2 : 1.6); let r = (d == 24 ? 14 : 10) / 2 - (d == 24 ? 1 : 0.8); ctx.strokeEllipse(in: CGRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2)) }
      }
      // the words
      switch face {
      case .pill:
        let x = pad + 42, maxW = w - 42 - 15, y0 = pad + (h - 28.45) / 2
        OrbPaint.draw(OrbPaint.text(title, 12.5, 660, OrbPaint.white(1)), x: x, y: y0, lineH: 14.375, maxW: maxW, in: ctx)
        OrbPaint.draw(meta, x: x, y: y0 + 14.375 + 2, lineH: 12.075, maxW: maxW, in: ctx)
      case .cell:
        let maxW = w - 1 - 7 - 24 - 9 - 10 - 1, y0 = pad + (h - 28.45) / 2
        let x = chipR ? pad + w - 1 - 7 - 24 - 9 : pad + 1 + 7 + 24 + 9
        OrbPaint.draw(OrbPaint.text(title, 12.5, 660, OrbPaint.white(1)), x: x, y: y0, lineH: 14.375, maxW: maxW, right: chipR, in: ctx)
        OrbPaint.draw(meta, x: x, y: y0 + 14.375 + 2, lineH: 12.075, maxW: maxW, right: chipR, in: ctx)
      case .capsule:
        OrbPaint.draw(OrbPaint.text(title, 12.5, 660, OrbPaint.white(1)), x: pad + 17, y: pad + (h - 14.375) / 2, lineH: 14.375, maxW: w - 17 - 15, in: ctx)
      case .mini:
        OrbPaint.draw(OrbPaint.text(title, 11.5, 660, OrbPaint.white(1)), x: pad + 1 + 5 + 18 + 6, y: pad + (h - 13.225) / 2, lineH: 13.225, maxW: w - 30 - 12, in: ctx)
      case .dot: break
      }
      // the small tag on its top edge: typing (with three dots), or a draft waiting
      if typing || draft {
        let t = OrbPaint.text(typing ? OrbWords.typing : OrbWords.draft, 9.5, 750, OrbPaint.white(0.85), kern: 0.19)
        let bw = OrbPaint.width(t) + 14 + (typing ? 4 + 13 : 0) + 2
        let b = CGRect(x: pad + w - 12 - bw, y: pad - 8, width: bw, height: 16)
        ctx.addPath(OrbPaint.pill(b, 8)); ctx.setFillColor(OrbPaint.gray(0x23, 0x1b, 0x27)); ctx.fillPath()
        ctx.addPath(OrbPaint.pill(b.insetBy(dx: 0.5, dy: 0.5), 7.5)); ctx.setStrokeColor(OrbPaint.white(0.16)); ctx.setLineWidth(1); ctx.strokePath()
        OrbPaint.draw(t, x: b.minX + 8, y: b.minY, lineH: 16, in: ctx)
        if typing { ctx.setFillColor(OrbPaint.white(0.6)); for i in 0..<3 { ctx.fillEllipse(in: CGRect(x: b.maxX - 8 - 13 + CGFloat(i) * 5, y: b.midY - 1.5, width: 3, height: 3)) } }
      }
    }
    // the active chat: its border in full colour, a soft ring and a glow of the colour (a cell is tinted instead, a
    // capsule only takes the border, a dot glows wider)
    f.glow.paint = { ctx, _ in
      let path = OrbPaint.pill(rect, radius)
      switch face {
      case .cell:
        ctx.addPath(path); ctx.setFillColor(OrbPaint.mix(sc, 0.16, whiteAlpha: 0.04)); ctx.fillPath()
      case .capsule:
        ctx.addPath(OrbPaint.pill(rect.insetBy(dx: 0.5, dy: 0.5), radius - 0.5)); ctx.setStrokeColor(OrbPaint.color(sc)); ctx.setLineWidth(1); ctx.strokePath()
      case .dot:
        ctx.saveGState()
        ctx.addRect(rect.insetBy(dx: -40, dy: -40)); ctx.addEllipse(in: rect); ctx.clip(using: .evenOdd)
        OrbPaint.shadow(ctx, dy: 0, blur: 18, OrbPaint.color(sc))
        ctx.setFillColor(OrbPaint.color(sc)); ctx.fillEllipse(in: rect.insetBy(dx: -4, dy: -4)); ctx.fillEllipse(in: rect.insetBy(dx: -2, dy: -2))
        ctx.restoreGState()
      case .pill, .mini:
        ctx.saveGState()
        ctx.addRect(rect.insetBy(dx: -44, dy: -44)); ctx.addPath(path); ctx.clip(using: .evenOdd)
        OrbPaint.shadow(ctx, dy: 16, blur: 34, OrbPaint.black(0.3))
        ctx.addPath(path); ctx.setFillColor(OrbPaint.black(1)); ctx.fillPath()
        OrbPaint.shadow(ctx, dy: 0, blur: 26, OrbPaint.color(sc, 0.38))
        ctx.addPath(path); ctx.setFillColor(OrbPaint.color(sc)); ctx.fillPath()
        ctx.restoreGState()
        ctx.addPath(OrbPaint.pill(rect.insetBy(dx: -1.5, dy: -1.5), radius + 1.5)); ctx.setStrokeColor(OrbPaint.color(sc, 0.22)); ctx.setLineWidth(3); ctx.strokePath()
        ctx.addPath(OrbPaint.pill(rect.insetBy(dx: 0.5, dy: 0.5), radius - 0.5)); ctx.setStrokeColor(OrbPaint.color(sc)); ctx.setLineWidth(1); ctx.strokePath()
      }
    }
    // the rim that lights up under the pointer
    f.rim.bounds = box; f.rim.position = .zero
    f.rim.path = OrbPaint.pill(CGRect(x: pad + 0.5, y: box.height - pad - h + 0.5, width: w - 1, height: h - 1), radius - 0.5); f.rim.strokeColor = OrbPaint.color(sc, 0.75)
    // the spinner of a working chat: a quarter arc in the colour, turning (the faint full ring is in the picture)
    f.spin.isHidden = !(tn == .work && ic != nil)
    f.ping.isHidden = true; f.bar.isHidden = true
    if let ic, tn == .work {
      let d: CGFloat = ic.d == 24 ? 14 : 10, lw: CGFloat = ic.d == 24 ? 2 : 1.6
      f.spin.bounds = CGRect(x: 0, y: 0, width: d, height: d)
      f.spin.position = CGPoint(x: ic.c.x - w / 2, y: h / 2 - ic.c.y)
      f.spin.paint = { ctx, s in
        ctx.setStrokeColor(OrbPaint.color(sc)); ctx.setLineWidth(lw); ctx.setLineCap(.butt)
        ctx.addArc(center: CGPoint(x: s.width / 2, y: s.height / 2), radius: s.width / 2 - lw / 2, startAngle: -.pi * 3 / 4, endAngle: -.pi / 4, clockwise: false)
        ctx.strokePath()
      }
    }
    // a chat that needs an answer: a ring that spreads out from its icon and fades, again and again
    if let ic, tn == .need {
      f.ping.isHidden = false
      f.ping.bounds = CGRect(x: 0, y: 0, width: ic.d, height: ic.d); f.ping.position = CGPoint(x: ic.c.x - w / 2, y: h / 2 - ic.c.y)
      f.ping.path = CGPath(ellipseIn: CGRect(x: -1, y: -1, width: ic.d + 2, height: ic.d + 2), transform: nil); f.ping.strokeColor = OrbPaint.color(sc); f.ping.lineWidth = 2
    }
    if face == .dot {
      // the active dot's ring (shown with its glow)
      f.ping.isHidden = false
      f.ping.bounds = CGRect(x: 0, y: 0, width: 14, height: 14); f.ping.position = .zero
      f.ping.path = CGPath(ellipseIn: CGRect(x: -4, y: -4, width: 22, height: 22), transform: nil); f.ping.strokeColor = OrbPaint.color(sc); f.ping.lineWidth = 2
    }
    if face == .capsule {
      // Stack's colour bar on the left edge, with a soft glow; it pulses while the chat works
      f.bar.isHidden = false
      f.bar.bounds = CGRect(x: 0, y: 0, width: 3, height: h - 14); f.bar.position = CGPoint(x: -w / 2 + 6 + 1.5, y: 0)
      f.bar.cornerRadius = 1.5; f.bar.backgroundColor = OrbPaint.color(sc)
      f.bar.shadowColor = OrbPaint.color(sc); f.bar.shadowOpacity = 1; f.bar.shadowRadius = 4; f.bar.shadowOffset = .zero
    }
    perpetualKey = ""
  }
  private func labelPaint(_ p: OrbPill, _ r: OrbRect) -> (CGContext, CGSize) -> Void {
    let title = titleText(p), meta = metaText(p)
    return { ctx, s in
      let b = CGRect(x: 30, y: 30, width: r.w, height: r.h), path = OrbPaint.pill(b, 9)
      ctx.saveGState()
      OrbPaint.shadow(ctx, dy: 8, blur: 18, OrbPaint.black(0.45))
      ctx.addPath(path); ctx.setFillColor(OrbPaint.gray(20, 16, 22, 0.96)); ctx.fillPath()
      ctx.restoreGState()
      ctx.addPath(OrbPaint.pill(b.insetBy(dx: 0.5, dy: 0.5), 8.5)); ctx.setStrokeColor(OrbPaint.white(0.14)); ctx.setLineWidth(1); ctx.strokePath()
      OrbPaint.draw(title, x: b.minX + 10, y: b.minY + 6, lineH: 14.375, maxW: b.width - 20, in: ctx)
      OrbPaint.draw(meta, x: b.minX + 10, y: b.minY + 6 + 14.375 + 2, lineH: 12.075, maxW: b.width - 20, in: ctx)
    }
  }

  // MARK: the card and the hint

  private func syncCard() {
    let c = engine.card
    guard let r = c.rect, c.vis || c.s.x > 0.001 else { card.isHidden = true; return }
    card.isHidden = false
    let lay = cardLayout(c.kind), pad: CGFloat = 70
    let key = "\(c.kind.rawValue)|\(prefs.working)\(prefs.done)\(prefs.need)"
    if key != cardKey {
      cardKey = key
      card.bounds = CGRect(x: 0, y: 0, width: lay.size.width + pad * 2, height: lay.size.height + pad * 2)
      card.paint = { ctx, _ in
        let b = CGRect(x: pad, y: pad, width: lay.size.width, height: lay.size.height), path = OrbPaint.pill(b, 18), acc = OrbPaint.accent
        ctx.saveGState()
        OrbPaint.shadow(ctx, dy: 24, blur: 60, OrbPaint.black(0.5))
        ctx.addPath(path); ctx.setFillColor(OrbPaint.gray(24, 18, 27, 0.94)); ctx.fillPath()
        ctx.restoreGState()
        ctx.saveGState()
        ctx.addPath(path); ctx.clip()
        // a soft wash of the accent from the top left corner
        ctx.translateBy(x: b.minX, y: b.minY); ctx.scaleBy(x: b.width * 1.2, y: b.height * 0.9)
        OrbPaint.radial(ctx, [OrbPaint.color(acc, 0.26), OrbPaint.color(acc, 0)], [0, 0.7], center: .zero, radius: 1)
        ctx.restoreGState()
        ctx.addPath(OrbPaint.pill(b.insetBy(dx: 0.5, dy: 0.5), 17.5)); ctx.setStrokeColor(OrbPaint.mix(acc, 0.45, whiteAlpha: 0.1)); ctx.setLineWidth(1); ctx.strokePath()
        ctx.translateBy(x: pad, y: pad)
        ctx.addPath(OrbPaint.pill(lay.tag.1, 10)); ctx.setFillColor(OrbPaint.color(acc, 0.3)); ctx.fillPath()
        OrbPaint.draw(lay.tag.0, x: lay.tag.1.minX + 8, y: lay.tag.1.minY, lineH: 20, in: ctx)
        OrbPaint.draw(lay.title.0, x: 16, y: lay.title.1, lineH: 21.6, in: ctx)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: true)
        for (t, r) in lay.paras { t.draw(with: r, options: [.usesLineFragmentOrigin]) }
        NSGraphicsContext.restoreGraphicsState()
        ctx.addPath(OrbPaint.pill(lay.button.1, 15)); ctx.setFillColor(OrbPaint.color(acc)); ctx.fillPath()
        OrbPaint.draw(lay.button.0, x: lay.button.1.midX - lay.button.0.size().width / 2, y: lay.button.1.minY, lineH: 30, in: ctx)
        ctx.setFillColor(OrbPaint.white(0.08)); ctx.fillEllipse(in: lay.close)
        ctx.setStrokeColor(OrbPaint.white(0.9)); ctx.setLineWidth(1.4); ctx.setLineCap(.round)
        ctx.move(to: CGPoint(x: lay.close.midX - 4, y: lay.close.midY - 4)); ctx.addLine(to: CGPoint(x: lay.close.midX + 4, y: lay.close.midY + 4))
        ctx.move(to: CGPoint(x: lay.close.midX + 4, y: lay.close.midY - 4)); ctx.addLine(to: CGPoint(x: lay.close.midX - 4, y: lay.close.midY + 4))
        ctx.strokePath()
      }
    }
    // it grows from the corner nearest the circle
    let s = CGFloat(c.s.x), o = c.origin, B = card.bounds
    card.anchorPoint = CGPoint(x: (pad + o.x * r.w) / B.width, y: 1 - (pad + o.y * r.h) / B.height)
    card.position = pt(r.l + o.x * r.w, r.t + o.y * r.h)
    let k = 0.9 + 0.1 * min(s, 1.05)
    card.setAffineTransform(CGAffineTransform(scaleX: k, y: k))
    card.opacity = Float(OrbMath.clamp(s * 1.4, 0, 1))
  }
  private func syncHint() {
    let h = engine.hint
    guard h.s.x > 0.001 else { hint.isHidden = true; return }
    hint.isHidden = false
    let pad: CGFloat = 30, text = h.text, r = h.rect
    if text != hintKey {
      hintKey = text
      hint.bounds = CGRect(x: 0, y: 0, width: r.w + pad * 2, height: r.h + pad * 2)
      hint.paint = { ctx, s in
        let b = CGRect(x: pad, y: pad, width: s.width - pad * 2, height: s.height - pad * 2), path = OrbPaint.pill(b, 10)
        ctx.saveGState()
        OrbPaint.shadow(ctx, dy: 10, blur: 24, OrbPaint.black(0.4))
        ctx.addPath(path); ctx.setFillColor(OrbPaint.gray(20, 16, 22, 0.95)); ctx.fillPath()
        ctx.restoreGState()
        ctx.addPath(OrbPaint.pill(b.insetBy(dx: 0.5, dy: 0.5), 9.5)); ctx.setStrokeColor(OrbPaint.white(0.13)); ctx.setLineWidth(1); ctx.strokePath()
        OrbPaint.draw(OrbPaint.text(text, 12, 400, OrbPaint.white(1)), x: b.minX + 11, y: b.minY, lineH: b.height, in: ctx)
      }
    }
    hint.position = pt(r.midX, r.midY)
    hint.opacity = Float(min(1, max(0, h.s.x)))
  }

  // MARK: - the canvas: branches, glows and sparks (the prototype's drawScene)

  private func ink(_ i: OrbInk) -> (r: CGFloat, g: CGFloat, b: CGFloat) {
    switch i { case .white: return (1, 1, 1); case .accent: return OrbPaint.accent; case .tone(let t): return tone(t) }
  }
  private func paintCanvas(_ ctx: CGContext) {
    let e = engine
    ctx.translateBy(x: -stage.l, y: -stage.t)
    let cx = e.x, cy = e.y
    // the bloom when the circle appears
    if let bk = e.bloom {
      let ease = 1 - pow(1 - bk, 3), rad = CGFloat(e.sz.x) / 2 * CGFloat(0.5 + 2.6 * ease), a = CGFloat(pow(1 - bk, 2))
      OrbPaint.radial(ctx, [OrbPaint.white(0.35 * a), OrbPaint.color(OrbPaint.accent, 0.28 * a), OrbPaint.color(OrbPaint.accent, 0)], [0, 0.45, 1], center: CGPoint(x: cx, y: cy), radius: rad)
      ctx.setStrokeColor(OrbPaint.white(0.35 * a)); ctx.setLineWidth(1.2)
      ctx.strokeEllipse(in: CGRect(x: cx - rad * 0.8, y: cy - rad * 0.8, width: rad * 1.6, height: rad * 1.6))
    }
    let lk = e.lineK
    // zero gravity: chats stuck together share a soft dashed outline (the prototype's)
    for k in e.free.clusters {
      var hr: CGRect?, pm: CGFloat = 1
      for id in e.free.members(k) {
        guard let c = e.pill(id) else { continue }
        let q = CGRect(x: c.px - c.w * c.s / 2, y: c.py - c.lift - c.h * c.s / 2, width: c.w * c.s, height: c.h * c.s)
        hr = hr.map { $0.union(q) } ?? q; pm = min(pm, CGFloat(c.pop.x))
      }
      guard let r = hr, pm >= 0.1 else { continue }
      let h2 = r.insetBy(dx: -7, dy: -7), a = OrbMath.clamp(pm, 0, 1)
      ctx.saveGState()
      ctx.addPath(OrbPaint.pill(h2, 20)); ctx.setFillColor(OrbPaint.white(0.05 * a)); ctx.fillPath()
      ctx.addPath(OrbPaint.pill(h2, 20)); ctx.setStrokeColor(OrbPaint.white(0.18 * a)); ctx.setLineWidth(1); ctx.setLineDash(phase: 0, lengths: [4, 5]); ctx.strokePath()
      ctx.restoreGState()
    }
    if e.shown || e.appear.x > 0.01 {
      for c in e.pills {
        guard let cv = c.curve else { continue }
        let col = tone(c.tone), hl = OrbMath.clamp(CGFloat(c.hl.x), 0, 1.2), a = c.lineAlpha
        let seg = c.frac < 1 ? OrbMath.splitL(cv, c.frac) : cv
        let end = c.end
        if lk > 0.01 {
          let path = CGMutablePath()
          path.move(to: CGPoint(x: seg[0], y: seg[1])); path.addCurve(to: CGPoint(x: seg[6], y: seg[7]), control1: CGPoint(x: seg[2], y: seg[3]), control2: CGPoint(x: seg[4], y: seg[5]))
          ctx.setLineCap(.round)
          ctx.addPath(path); ctx.setStrokeColor(OrbPaint.color(col, a * lk * (0.16 + 0.3 * hl))); ctx.setLineWidth((6 + 5 * hl) * c.thin); ctx.strokePath()
          ctx.saveGState()
          ctx.addPath(path); ctx.setLineWidth((1.6 + 1.3 * hl) * max(0.7, c.thin)); ctx.replacePathWithStrokedPath(); ctx.clip()
          OrbPaint.linear(ctx, [OrbPaint.white((0.18 + 0.4 * hl) * a * lk), OrbPaint.color(col, 0.95 * a * lk)], [0, 1], from: CGPoint(x: cv[0], y: cv[1]), to: end)
          ctx.restoreGState()
        }
        if c.drawing && c.frac < 1 {
          // the light at the tip of a growing branch
          OrbPaint.glowDot(ctx, CGPoint(x: seg[6], y: seg[7]), 2.6, col, 1)
          continue
        }
        // the end of the branch: a draft's hollow dot, or the plain dot (the typing bead has its own pulsing layer)
        if c.typing { if still != nil { paintBead(ctx, end, col, a) } }
        else if c.draft && c.fly == nil {
          ctx.setFillColor(OrbPaint.gray(0x1b, 0x15, 0x1e, a)); ctx.fillEllipse(in: CGRect(x: end.x - 4, y: end.y - 4, width: 8, height: 8))
          ctx.setStrokeColor(OrbPaint.white(0.9 * a)); ctx.setLineWidth(1.6); ctx.strokeEllipse(in: CGRect(x: end.x - 4, y: end.y - 4, width: 8, height: 8))
          ctx.setFillColor(OrbPaint.white(0.9 * a)); ctx.fillEllipse(in: CGRect(x: end.x - 1.4, y: end.y - 1.4, width: 2.8, height: 2.8))
        } else if c.fly == nil && lk > 0.01 {
          let r = 2.6 + hl
          ctx.setFillColor(OrbPaint.color(col, a * lk)); ctx.fillEllipse(in: CGRect(x: end.x - r, y: end.y - r, width: r * 2, height: r * 2))
        }
        // a picture also shows the light that runs out along a working branch (live it is its own layer)
        if let t = still, c.tone == .work, !c.typing, a > 0.9, lk > 0.3, e.mode == .idle, motion {
          let k = CGFloat((t / 1.5 + Double(runnerPhase(c))).truncatingRemainder(dividingBy: 1)), q = OrbMath.bez(cv, k)
          OrbPaint.glowDot(ctx, q, 1.5, col, sin(k * .pi) * 0.7 * lk)
        }
        // a sent message flies along the branch into the circle
        if let f = c.fly {
          let u = OrbMath.clamp(CGFloat(f.x), 0, 1)
          for i in stride(from: 6, through: 0, by: -1) {
            let q = OrbMath.bez(cv, OrbMath.clamp(u + CGFloat(i) * 0.03, 0, 1))
            OrbPaint.glowDot(ctx, q, 2.4 - CGFloat(i) * 0.2, tone(.work), (1 - CGFloat(i) / 7) * 0.9)
          }
        }
      }
      // the glow travelling from the old chat, through the circle, out to the new one
      let tr = e.travel
      if tr.on {
        let u = CGFloat(tr.s.x), col = tr.to.map { tone($0.tone) } ?? (1, 1, 1)
        for i in stride(from: 7, through: 0, by: -1) {
          let uu = u - CGFloat(i) * 0.035
          var q: CGPoint?
          if uu < 1, let cv = tr.from?.curve { q = OrbMath.bez(cv, OrbMath.clamp(1 - uu, 0, 1)) }
          else if uu >= 1, let cv = tr.to?.curve { q = OrbMath.bez(cv, OrbMath.clamp(uu - 1, 0, 1)) }
          if let q { OrbPaint.glowDot(ctx, q, 2.8 - CGFloat(i) * 0.22, col, (1 - CGFloat(i) / 8) * 0.95) }
        }
      }
    }
    // a soft light on the orb while it flies in or out of the island
    if e.trail { OrbPaint.glowDot(ctx, CGPoint(x: cx, y: cy), 4, OrbPaint.accent, 0.35) }
    // sparks
    for p in e.particles {
      let c = ink(p.ink), r = CGFloat(p.r * (0.5 + p.life * 0.5))
      ctx.setFillColor(OrbPaint.color(c, CGFloat(p.life) * 0.9))
      ctx.fillEllipse(in: CGRect(x: CGFloat(p.x) - r, y: CGFloat(p.y) - r, width: r * 2, height: r * 2))
    }
  }
  /// The typing bead at a moment: a ring that spreads and fades round a white dot with the colour at its heart.
  private func paintBead(_ ctx: CGContext, _ at: CGPoint, _ col: (r: CGFloat, g: CGFloat, b: CGFloat), _ a: CGFloat) {
    let p = CGFloat(0.5 + 0.5 * sin((still ?? 0) / 0.17))
    ctx.setStrokeColor(OrbPaint.color(col, a * 0.35 * (1 - p))); ctx.setLineWidth(1.5)
    let rr = 5 + 7 * p
    ctx.strokeEllipse(in: CGRect(x: at.x - rr, y: at.y - rr, width: rr * 2, height: rr * 2))
    let w = 3.2 + 1.6 * p, k = 2 + p
    ctx.setFillColor(OrbPaint.white(a)); ctx.fillEllipse(in: CGRect(x: at.x - w, y: at.y - w, width: w * 2, height: w * 2))
    ctx.setFillColor(OrbPaint.color(col, a)); ctx.fillEllipse(in: CGRect(x: at.x - k, y: at.y - k, width: k * 2, height: k * 2))
  }
  private func runnerPhase(_ c: OrbPill) -> CGFloat {
    let i = engine.pills.firstIndex { $0 === c } ?? 0
    return (CGFloat(i + 1) * 0.37).truncatingRemainder(dividingBy: 1)
  }

  // MARK: - the dock tip's arrow, from the circle up to the island

  private func tipGeometry() -> (path: CGPath, head: CGPath, s: CGPoint, m: CGPoint, e: CGPoint)? {
    let e = engine
    guard e.tipArrow > 0, let isl = e.zones.island else { return nil }
    let ex = isl.midX, ey = isl.b + 12
    let dx = ex - e.x, dy = ey - e.y, d = max(1, hypot(dx, dy)), r0 = CGFloat(e.sz.x) / 2 + 12
    let sx = e.x + dx / d * r0, sy = e.y + dy / d * r0, bow = min(120, d * 0.18)
    let mx = (sx + ex) / 2 - dy / d * bow, my = (sy + ey) / 2 + dx / d * bow
    let path = CGMutablePath()
    path.move(to: pt(sx, sy)); path.addQuadCurve(to: pt(ex, ey), control: pt(mx, my))
    let tx = ex - mx, ty = ey - my, tl = max(1, hypot(tx, ty)), ux = tx / tl, uy = ty / tl
    let head = CGMutablePath()
    head.move(to: pt(ex - ux * 11 - uy * 8, ey - uy * 11 + ux * 8)); head.addLine(to: pt(ex, ey)); head.addLine(to: pt(ex - ux * 11 + uy * 8, ey - uy * 11 - ux * 8))
    return (path, head, CGPoint(x: sx, y: sy), CGPoint(x: mx, y: my), CGPoint(x: ex, y: ey))
  }
  private var tipPath: CGPath?
  private func syncOrnaments() {
    guard let g = tipGeometry() else { tipDash.isHidden = true; tipHead.isHidden = true; tipRunner.isHidden = true; tipPath = nil; return }
    let a = Float(engine.tipArrow)
    tipPath = g.path
    for l in [tipDash, tipHead] { l.isHidden = false; l.frame = root.bounds; l.fillColor = nil; l.lineCap = .round; l.lineJoin = .round }
    tipDash.path = g.path; tipDash.strokeColor = OrbPaint.white(0.5); tipDash.lineWidth = 2.4; tipDash.lineDashPattern = [2, 10]; tipDash.opacity = a
    tipHead.path = g.head; tipHead.strokeColor = OrbPaint.color(OrbPaint.accent, 0.95); tipHead.lineWidth = 2.6; tipHead.opacity = a
    tipRunner.isHidden = false
    if tipRunner.paint == nil {
      tipRunner.bounds = CGRect(x: 0, y: 0, width: 20, height: 20)
      tipRunner.paint = { ctx, s in OrbPaint.glowDot(ctx, CGPoint(x: s.width / 2, y: s.height / 2), 2.6, OrbPaint.accent, 1) }
    }
    if let t = still {
      let k = CGFloat((t / 1.5).truncatingRemainder(dividingBy: 1)), u = 1 - k
      tipDash.lineDashPhase = CGFloat(t * 1000 / 24)
      tipRunner.position = pt(u * u * g.s.x + 2 * u * k * g.m.x + k * k * g.e.x, u * u * g.s.y + 2 * u * k * g.m.y + k * k * g.e.y)
      tipRunner.opacity = a * Float(sin(k * .pi))
    }
  }

  // MARK: - the parts that move by themselves

  /// Spinners, the breathing glow, the red ping, Stack's bar, the typing bead, the light along a working branch, the dots'
  /// circling and the tip's arrow. Live they are Core Animation animations, set up once per change (never per frame); in a
  /// picture they are put at the `still` moment. Under Reduce motion or Low Power Mode they rest.
  private func syncPerpetual() {
    let e = engine
    if let t = still { stillPerpetual(t); return }
    let rest = e.mode == .idle && e.lineK > 0.3
    let key = "\(motion)|\(e.tones.map(\.rawValue).joined())|\(e.layout.rawValue)|\(e.morphT == 1)|\(rest)|\(e.orbiting)|\(e.activeId ?? "")|\(e.pills.map { "\($0.id)\($0.version)\($0.visible)\($0.typing)\(Int($0.px))\(Int($0.py))\($0.pop.rest)" }.joined())|\(e.tipArrow > 0)|\(Int(e.x)),\(Int(e.y))|\(e.orbitPaused)"
    guard key != perpetualKey else { return }
    perpetualKey = key
    func loop(_ l: CALayer, _ k: String, _ on: Bool, _ make: () -> CAAnimation) {
      if on && motion { if l.animation(forKey: k) == nil { let a = make(); a.repeatCount = .infinity; a.isRemovedOnCompletion = false; l.add(a, forKey: k) } } else { l.removeAnimation(forKey: k) }
    }
    func turn(_ seconds: Double) -> CAAnimation {
      let a = CABasicAnimation(keyPath: "transform.rotation.z"); a.fromValue = 0; a.toValue = -2 * Double.pi; a.duration = seconds; a.timingFunction = CAMediaTimingFunction(name: .linear); return a
    }
    func ping(_ seconds: Double) -> CAAnimation {
      let s = CABasicAnimation(keyPath: "transform.scale"); s.fromValue = 1; s.toValue = 1.85
      let o = CABasicAnimation(keyPath: "opacity"); o.fromValue = 0.8; o.toValue = 0
      let g = CAAnimationGroup(); g.animations = [s, o]; g.duration = seconds; g.timingFunction = CAMediaTimingFunction(name: .easeOut); return g
    }
    let tones = e.tones
    loop(orbSpin, "spin", tones.contains(.work)) { turn(2.6) }
    loop(orbGlow, "breathe", tones.contains(.need)) {
      let s = CABasicAnimation(keyPath: "transform.scale"); s.fromValue = 1; s.toValue = 1.12
      let o = CABasicAnimation(keyPath: "opacity"); o.fromValue = 0.5; o.toValue = 0.95
      let g = CAAnimationGroup(); g.animations = [s, o]; g.duration = 0.8; g.autoreverses = true; g.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut); return g
    }
    var liveBeads = Set<String>(), liveRunners = Set<String>()
    for p in e.pills {
      guard let l = pillLayers[p.id] else { continue }
      for (face, f) in l.faces {
        let on = p.visible && !f.box.isHidden
        loop(f.spin, "spin", on && p.tone == .work && !f.spin.isHidden) { turn(0.8) }
        if face == .dot {
          f.ping.opacity = 0
          loop(f.ping, "ping", on && p.id == e.activeId) { ping(1.3) }
        } else {
          f.ping.opacity = 0
          loop(f.ping, "ping", on && p.tone == .need && !f.ping.isHidden) { ping(1.5) }
        }
        loop(f.bar, "pulse", on && face == .capsule && p.tone == .work) {
          let o = CABasicAnimation(keyPath: "opacity"); o.fromValue = 1; o.toValue = 0.4; o.duration = 0.6; o.autoreverses = true; o.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut); return o
        }
      }
      // the typing bead at the branch's end
      if p.typing && p.visible && p.curve != nil && p.pop.rest && motion {
        liveBeads.insert(p.id)
        let b = beads[p.id] ?? makeBead(p.id)
        b.position = pt(p.end.x, p.end.y)
        let col = tone(p.tone)
        (b.sublayers?[0] as? CAShapeLayer)?.strokeColor = OrbPaint.color(col)
        b.sublayers?[2].backgroundColor = OrbPaint.color(col)
      }
      // the light that runs out along a working branch, only while everything rests
      if rest && motion && p.tone == .work && !p.typing && p.visible && p.pop.rest && p.lineAlpha > 0.9, let cv = p.curve {
        liveRunners.insert(p.id)
        let r = runners[p.id] ?? makeRunner(p.id)
        let col = tone(p.tone), lk = e.lineK
        r.paint = { ctx, s in OrbPaint.glowDot(ctx, CGPoint(x: s.width / 2, y: s.height / 2), 1.5, col, 1) }
        let path = CGMutablePath()
        path.move(to: pt(cv[0], cv[1])); path.addCurve(to: pt(cv[6], cv[7]), control1: pt(cv[2], cv[3]), control2: pt(cv[4], cv[5]))
        r.removeAllAnimations()
        let m = CAKeyframeAnimation(keyPath: "position"); m.path = path; m.calculationMode = .paced
        let o = CAKeyframeAnimation(keyPath: "opacity"); o.values = [0, 0.7 * lk, 0]; o.keyTimes = [0, 0.5, 1]
        let g = CAAnimationGroup(); g.animations = [m, o]; g.duration = 1.5; g.repeatCount = .infinity; g.timeOffset = 1.5 * Double(runnerPhase(p)); g.isRemovedOnCompletion = false
        r.opacity = 0
        r.add(g, forKey: "run")
      }
    }
    for (id, b) in beads where !liveBeads.contains(id) { b.removeFromSuperlayer(); beads[id] = nil }
    for (id, r) in runners where !liveRunners.contains(id) { r.removeFromSuperlayer(); runners[id] = nil }
    // Dots circle the orb by themselves while nothing else moves
    for p in e.pills {
      guard let l = pillLayers[p.id] else { continue }
      // Q9: also on a calm Mac (Low Power Mode, Reduce motion), only slowly; a change of speed starts the circle again
      // from where the dot is
      let turn = 2 * Double.pi / e.dotSpeedNow
      if e.orbiting && e.mode == .idle && p.visible && p.pop.rest && p.ox.rest && p.oy.rest && e.morphT == 1 {
        if let a = l.animation(forKey: "orbit"), a.duration != turn { l.removeAnimation(forKey: "orbit") }
        if l.animation(forKey: "orbit") == nil {
          let c = pt(e.x, e.y), R = hypot(p.px - e.x, p.py - e.y), a0 = atan2(-(p.py - e.y), p.px - e.x)
          let path = CGMutablePath()
          path.addArc(center: c, radius: R, startAngle: a0, endAngle: a0 - 2 * .pi, clockwise: true)
          let m = CAKeyframeAnimation(keyPath: "position"); m.path = path; m.calculationMode = .paced; m.duration = turn
          m.repeatCount = .infinity; m.isRemovedOnCompletion = false
          l.add(m, forKey: "orbit")
        }
      } else { l.removeAnimation(forKey: "orbit") }
    }
    // the tip's arrow: its dashes flow toward the island and a light runs along it
    let tipOn = !tipDash.isHidden
    loop(tipDash, "flow", tipOn) { let a = CABasicAnimation(keyPath: "lineDashPhase"); a.fromValue = 0; a.toValue = -12; a.duration = 0.288; a.timingFunction = CAMediaTimingFunction(name: .linear); return a }
    tipRunner.removeAllAnimations()
    if tipOn && motion, let path = tipPath {
      let m = CAKeyframeAnimation(keyPath: "position"); m.path = path; m.calculationMode = .paced
      let o = CAKeyframeAnimation(keyPath: "opacity"); o.values = [0, engine.tipArrow, 0]; o.keyTimes = [0, 0.5, 1]
      let g = CAAnimationGroup(); g.animations = [m, o]; g.duration = 1.5; g.repeatCount = .infinity; g.isRemovedOnCompletion = false
      tipRunner.opacity = 0
      tipRunner.add(g, forKey: "run")
    } else { tipRunner.opacity = 0 }
  }
  private func makeBead(_ id: String) -> OrbQuietLayer {
    let b = OrbQuietLayer()
    b.bounds = CGRect(x: 0, y: 0, width: 2, height: 2)
    let ring = OrbQuietShape(); ring.path = CGPath(ellipseIn: CGRect(x: -4, y: -4, width: 10, height: 10), transform: nil); ring.fillColor = nil; ring.lineWidth = 1.5; ring.bounds = b.bounds; ring.position = CGPoint(x: 1, y: 1)
    let white = OrbQuietLayer(); white.bounds = CGRect(x: 0, y: 0, width: 6.4, height: 6.4); white.cornerRadius = 3.2; white.backgroundColor = OrbPaint.white(1); white.position = CGPoint(x: 1, y: 1)
    let dot = OrbQuietLayer(); dot.bounds = CGRect(x: 0, y: 0, width: 4, height: 4); dot.cornerRadius = 2; dot.position = CGPoint(x: 1, y: 1)
    for l in [ring, white, dot] as [CALayer] { b.addSublayer(l) }
    func pulse(_ l: CALayer, scale: CGFloat, fade: (Float, Float)?) {
      let s = CABasicAnimation(keyPath: "transform.scale"); s.fromValue = 1; s.toValue = scale
      var list: [CAAnimation] = [s]
      if let fade { let o = CABasicAnimation(keyPath: "opacity"); o.fromValue = fade.0; o.toValue = fade.1; list.append(o) }
      let g = CAAnimationGroup(); g.animations = list; g.duration = 0.534; g.autoreverses = true; g.repeatCount = .infinity
      g.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut); g.isRemovedOnCompletion = false
      l.add(g, forKey: "pulse")
    }
    pulse(ring, scale: 2.4, fade: (0.35, 0)); pulse(white, scale: 1.5, fade: nil); pulse(dot, scale: 1.5, fade: nil)
    ornaments.addSublayer(b)
    beads[id] = b
    return b
  }
  private func makeRunner(_ id: String) -> OrbDrawLayer {
    let r = OrbDrawLayer()
    r.bounds = CGRect(x: 0, y: 0, width: 12, height: 12); r.contentsScale = scale; r.opacity = 0
    ornaments.addSublayer(r)
    runners[id] = r
    return r
  }
  /// A picture: every self moving part at one fixed moment (CALayer.render(in:) draws no animations).
  private func stillPerpetual(_ t: Double) {
    let e = engine, tones = e.tones
    let on = motion
    orbSpin.setAffineTransform(CGAffineTransform(rotationAngle: on ? -CGFloat(t / 2.6 * 2 * .pi) : 0))
    if tones.contains(.need) && on {
      let k = CGFloat(0.5 - 0.5 * cos(t / 1.6 * 2 * .pi))
      orbGlow.setAffineTransform(CGAffineTransform(scaleX: 1 + 0.12 * k, y: 1 + 0.12 * k)); orbGlow.opacity = Float(0.5 + 0.45 * k)
    } else { orbGlow.setAffineTransform(.identity) }
    for p in e.pills {
      guard let l = pillLayers[p.id] else { continue }
      for (face, f) in l.faces {
        f.spin.setAffineTransform(CGAffineTransform(rotationAngle: on ? -CGFloat(t / 0.8 * 2 * .pi) : 0))
        let period = face == .dot ? 1.3 : 1.5
        let showPing = on && !f.ping.isHidden && (face == .dot ? p.id == e.activeId : p.tone == .need)
        let k = CGFloat((t / period).truncatingRemainder(dividingBy: 1)), eased = 1 - pow(1 - k, 2)
        f.ping.setAffineTransform(CGAffineTransform(scaleX: 1 + 0.85 * eased, y: 1 + 0.85 * eased))
        f.ping.opacity = showPing ? Float(0.8 * (1 - eased)) : 0
        f.bar.opacity = face == .capsule && p.tone == .work && on ? Float(0.7 + 0.3 * cos(t / 1.2 * 2 * .pi)) : 1
      }
    }
    for (_, b) in beads { b.removeFromSuperlayer() }
    beads = [:]
    for (_, r) in runners { r.removeFromSuperlayer() }
    runners = [:]
  }
}

// MARK: - the note at the top of the screen when a chat is opened ("Opening Fix sync bug in Orca")

enum OrbToastLook {
  /// The words and where each part sits: used on screen (Orbit.swift, OrbToast) and by the proof pictures.
  static func layout(title: String, app: String, fallback: Bool) -> (size: CGSize, paint: (CGContext, CGSize) -> Void, tick: CGPoint) {
    // Launch in CLI (the developer's addition, 1.88 orbfix): a chat started again in the CLI says so ("Launching ... in CLI")
    let w = fallback ? OrbWords.launching(title) : OrbWords.opening(title, app: app.isEmpty ? nil : app)
    let text = NSMutableAttributedString(attributedString: OrbPaint.text(w.lead, 12.5, 400, OrbPaint.white(1)))
    text.append(OrbPaint.text(String(w.title.prefix(60)), 12.5, 700, OrbPaint.white(1)))
    text.append(OrbPaint.text(w.tail, 12.5, 400, OrbPaint.white(1)))
    let tw = min(520, OrbPaint.width(text)), terminal = app != "Orca"
    let size = CGSize(width: ceil(7 + 28 + 10 + tw + 10 + 18 + 14), height: 42)
    let paint: (CGContext, CGSize) -> Void = { ctx, s in
      let pad = (s.width - size.width) / 2, b = CGRect(x: pad, y: (s.height - size.height) / 2, width: size.width, height: size.height), path = OrbPaint.pill(b, 21)
      ctx.saveGState()
      OrbPaint.shadow(ctx, dy: 18, blur: 40, OrbPaint.black(0.5))
      ctx.addPath(path); ctx.setFillColor(OrbPaint.gray(18, 14, 20, 0.94)); ctx.fillPath()
      ctx.restoreGState()
      ctx.addPath(OrbPaint.pill(b.insetBy(dx: 0.5, dy: 0.5), 20.5)); ctx.setStrokeColor(OrbPaint.white(0.12)); ctx.setLineWidth(1); ctx.strokePath()
      // the app's tile: Orca's blue, or a dark terminal
      let tile = CGRect(x: b.minX + 7, y: b.minY + 7, width: 28, height: 28)
      ctx.saveGState()
      ctx.addPath(OrbPaint.pill(tile, 9)); ctx.clip()
      if terminal { OrbPaint.linear(ctx, [OrbPaint.gray(0x3a, 0x3a, 0x40), OrbPaint.gray(0x12, 0x12, 0x16)], [0, 1], from: tile.origin, to: CGPoint(x: tile.maxX, y: tile.maxY)) }
      else { OrbPaint.linear(ctx, [OrbPaint.gray(0x2a, 0x7b, 0xff), OrbPaint.gray(0x11, 0xa7, 0xc7)], [0, 1], from: tile.origin, to: CGPoint(x: tile.maxX, y: tile.maxY)) }
      ctx.restoreGState()
      ctx.setLineCap(.round); ctx.setLineJoin(.round); ctx.setLineWidth(1.5)
      if terminal {
        ctx.setStrokeColor(OrbPaint.gray(0x7d, 0xff, 0x9a))
        ctx.move(to: CGPoint(x: tile.minX + 8, y: tile.minY + 10)); ctx.addLine(to: CGPoint(x: tile.minX + 12, y: tile.minY + 14)); ctx.addLine(to: CGPoint(x: tile.minX + 8, y: tile.minY + 18)); ctx.strokePath()
        ctx.setStrokeColor(OrbPaint.white(1)); ctx.move(to: CGPoint(x: tile.minX + 14, y: tile.minY + 19)); ctx.addLine(to: CGPoint(x: tile.minX + 20, y: tile.minY + 19)); ctx.strokePath()
      } else {
        ctx.setStrokeColor(OrbPaint.white(1))
        ctx.move(to: CGPoint(x: tile.minX + 6, y: tile.minY + 17))
        ctx.addCurve(to: CGPoint(x: tile.minX + 14, y: tile.minY + 14), control1: CGPoint(x: tile.minX + 10, y: tile.minY + 17), control2: CGPoint(x: tile.minX + 10, y: tile.minY + 12))
        ctx.addCurve(to: CGPoint(x: tile.minX + 22, y: tile.minY + 12), control1: CGPoint(x: tile.minX + 18, y: tile.minY + 17), control2: CGPoint(x: tile.minX + 18, y: tile.minY + 12))
        ctx.strokePath()
      }
      OrbPaint.draw(text, x: tile.maxX + 10, y: b.minY, lineH: b.height, maxW: 520, in: ctx)
    }
    return (size, paint, CGPoint(x: size.width - 14 - 9, y: size.height / 2))
  }
}
