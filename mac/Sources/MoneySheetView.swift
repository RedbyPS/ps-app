import Cocoa

// The sheet itself (the approved preview, currency-preview in the web tree, drawn with Core Animation): it rises out of the bar, the amount he
// typed rolls into the result, the large currency is a lens that the arrows move through the rows. Only transforms and opacity move, so Core
// Animation does the work and the main thread only sets values. With Reduce Motion everything stands at once.
final class MoneySheetView: NSView {
  static let floor = NSColor(srgbRed: 20 / 255, green: 4 / 255, blue: 5 / 255, alpha: 1), ink = NSColor(srgbRed: 251 / 255, green: 245 / 255, blue: 244 / 255, alpha: 1)
  static let dim = NSColor(srgbRed: 185 / 255, green: 170 / 255, blue: 168 / 255, alpha: 1), coral = NSColor(srgbRed: 1, green: 154 / 255, blue: 144 / 255, alpha: 1), red = NSColor(srgbRed: 227 / 255, green: 41 / 255, blue: 31 / 255, alpha: 1)
  static let H: CGFloat = 92, soft = CAMediaTimingFunction(controlPoints: 0.16, 0.84, 0.24, 1)
  private let sheet = CALayer(), back = CALayer(), light = CAGradientLayer(), rowsLayer = CALayer(), said = CATextLayer(), other = CATextLayer(), line = CATextLayer()
  private var rows: [String: Row] = [:], shown: MoneySheet?, pick = 0, count = 0
  private(set) var isUp = false
  /// All the way down. Called back while it still sinks, it turns round where it is instead of starting again.
  private var down = true
  var calm = false
  private var scale: CGFloat { window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2 }

  // ---------- one number, a column for every sign, named by its place ----------
  private final class Digits {
    struct Column { let layer: CALayer, strip: CALayer, digit: Bool; var gone = false }
    let layer = CALayer(); private var columns: [String: Column] = [:]; private(set) var width: CGFloat = 1
    static let font = NSFont.monospacedDigitSystemFont(ofSize: 92, weight: .semibold)
    static let digit = ceil(("0" as NSString).size(withAttributes: [.font: font]).width), comma = ceil(("," as NSString).size(withAttributes: [.font: font]).width), dot = ceil(("." as NSString).size(withAttributes: [.font: font]).width)
    private static var pictures: [String: CGImage] = [:]
    /// The signs under each other, drawn once for the whole app.
    static func picture(_ signs: String, _ w: CGFloat, _ scale: CGFloat) -> CGImage? {
      let key = "\(signs)@\(scale)"; if let p = pictures[key] { return p }
      let n = signs.count, size = CGSize(width: w, height: H * CGFloat(n))
      guard let c = CGContext(data: nil, width: Int(size.width * scale), height: Int(size.height * scale), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
      c.scaleBy(x: scale, y: scale); NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = NSGraphicsContext(cgContext: c, flipped: false)
      for (i, ch) in signs.enumerated() {
        let t = String(ch) as NSString, a: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: ink], s = t.size(withAttributes: a)
        t.draw(at: CGPoint(x: (w - s.width) / 2, y: size.height - H * CGFloat(i + 1) + (H - s.height) / 2), withAttributes: a)
      }
      NSGraphicsContext.restoreGraphicsState(); let p = c.makeImage(); pictures[key] = p; return p
    }
    func set(_ text: String, scale: CGFloat, move: (CALayer, String, CGFloat, Double) -> Void, now: Bool) {
      let whole = text.prefix { $0 != "." }, dotAt = whole.count; var place = whole.filter(\.isNumber).count, x: CGFloat = 0, seen = Set<String>(), nth = 0
      for (i, ch) in text.enumerated() {
        let isDigit = ch.isNumber, key: String
        if ch == "," { key = "c\(place)" } else if ch == "." { key = "p" } else if i > dotAt { key = "f\(i - dotAt)" } else { place -= 1; key = "d\(place)" }
        let w = isDigit ? Digits.digit : ch == "," ? Digits.comma : Digits.dot, signs = isDigit ? "0123456789" : String(ch)
        var fresh = false
        if columns[key] == nil {
          let l = CALayer(), s = CALayer(); l.masksToBounds = true; l.anchorPoint = .zero; l.bounds = CGRect(x: 0, y: 0, width: w, height: H); l.position = CGPoint(x: x, y: -H / 2); l.opacity = 0
          s.anchorPoint = .zero; s.contents = Digits.picture(signs, w, scale); s.contentsScale = scale; s.minificationFilter = .trilinear; s.bounds = CGRect(x: 0, y: 0, width: w, height: H * CGFloat(signs.count)); s.position = CGPoint(x: 0, y: H - s.bounds.height)
          l.addSublayer(s); layer.addSublayer(l); columns[key] = Column(layer: l, strip: s, digit: isDigit); fresh = true
        }
        columns[key]!.gone = false; let c = columns[key]!; seen.insert(key)
        if fresh || now { c.layer.removeAllAnimations(); c.layer.position.x = x; c.layer.opacity = now ? 1 : 0 } else { move(c.layer, "position.x", x, 0.42) }
        if !now { move(c.layer, "opacity", 1, 0.2) }
        if isDigit, let v = ch.wholeNumberValue {
          let y = H - c.strip.bounds.height + H * CGFloat(v)   // the strip's bottom: digit v in the window
          if now { c.strip.removeAllAnimations(); c.strip.position.y = y } else { move(c.strip, "position.y", y, 0.36 + 0.035 * Double(min(8, nth))) }
          nth += 1
        }
        x += w
      }
      for (k, c) in columns where !seen.contains(k) && !c.gone {
        columns[k]!.gone = true
        if now { c.layer.removeFromSuperlayer(); columns[k] = nil; continue }
        move(c.layer, "opacity", 0, 0.2)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.24) { [weak self] in if self?.columns[k]?.gone == true { c.layer.removeFromSuperlayer(); self?.columns[k] = nil } }
      }
      width = max(1, x)
    }
  }
  private final class Row {
    let layer = CALayer(), digits = Digits(), name = CALayer(), first = CATextLayer(), copied = CATextLayer(); var nameWidth: CGFloat = 0
  }

  // ---------- setting up ----------
  override init(frame: NSRect) {
    super.init(frame: frame); wantsLayer = true; layer?.masksToBounds = true
    quiet {
      sheet.anchorPoint = .zero; layer?.addSublayer(sheet); for l in [back, light, rowsLayer] { l.anchorPoint = .zero; sheet.addSublayer(l) }
      back.backgroundColor = Self.floor.cgColor; back.cornerRadius = 20; back.cornerCurve = .continuous; back.maskedCorners = [.layerMinXMaxYCorner, .layerMaxXMaxYCorner]
      light.type = .radial; light.colors = [Self.red.withAlphaComponent(0.62).cgColor, Self.red.withAlphaComponent(0).cgColor]; light.startPoint = CGPoint(x: 0.5, y: 0); light.endPoint = CGPoint(x: 0.96, y: 1); light.opacity = 0.55
      for (t, c) in [(said, Self.ink), (other, Self.coral), (line, Self.dim)] { style(t, 13, .regular, c); sheet.addSublayer(t) }
      line.alignmentMode = .right; said.truncationMode = .end
    }
  }
  required init?(coder: NSCoder) { nil }
  override var isFlipped: Bool { false }
  private func style(_ t: CATextLayer, _ size: CGFloat, _ w: NSFont.Weight, _ c: NSColor) { t.font = NSFont.monospacedDigitSystemFont(ofSize: size, weight: w); t.fontSize = size; t.foregroundColor = c.cgColor; t.contentsScale = scale; t.isWrapped = false }
  private func quiet(_ f: () -> Void) { CATransaction.begin(); CATransaction.setDisableActions(true); f(); CATransaction.commit() }
  private func wide(_ s: String, _ size: CGFloat, _ w: NSFont.Weight) -> CGFloat { ceil((s as NSString).size(withAttributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: size, weight: w)]).width) + 2 }

  /// From where it is on the screen right now to its new place, so a key in the middle of a movement never makes it jump.
  private func move(_ l: CALayer, _ key: String, _ to: CGFloat, _ time: Double, spring: Bool = false) {
    let now = (l.presentation() ?? l).value(forKeyPath: key) as? CGFloat ?? to
    quiet { l.setValue(to, forKeyPath: key) }
    guard !calm, abs(now - to) > 0.001 else { l.removeAnimation(forKey: key); return }
    let a: CABasicAnimation
    if spring { let s = CASpringAnimation(keyPath: key); s.mass = 1; s.stiffness = 210; s.damping = 25; s.duration = s.settlingDuration; a = s } else { a = CABasicAnimation(keyPath: key); a.duration = time; a.timingFunction = Self.soft }
    a.fromValue = now; a.toValue = to; l.add(a, forKey: key)
  }

  /// Flat on purpose (depth stays 1): "transform.scale" also scales the depth, and a layer with depth is left out of a drawing into a picture.
  private func size(_ l: CALayer, _ z: CGFloat, _ time: Double, now: Bool) {
    let from = (l.presentation() ?? l).transform, to = CATransform3DMakeScale(z, z, 1)
    quiet { l.transform = to }
    guard !now, !calm, abs(from.m11 - z) > 0.0005 else { l.removeAnimation(forKey: "size"); return }
    let a = CABasicAnimation(keyPath: "transform"); a.duration = time; a.timingFunction = Self.soft; a.fromValue = NSValue(caTransform3D: from); a.toValue = NSValue(caTransform3D: to); l.add(a, forKey: "size")
  }

  // ---------- what it shows ----------
  func show(_ s: MoneySheet, rows n: Int, pick p: Int) {
    let opening = down, list = Array(s.rows.prefix(n)), full = CGFloat(MoneyPlace.height(rows: n))
    if opening { quiet { rows.values.forEach { $0.layer.removeFromSuperlayer() }; rows = [:]; sheet.removeAllAnimations(); sheet.position = CGPoint(x: 0, y: -full - 6) } }
    shown = s; count = n; pick = min(p, max(0, n - 1))
    for (code, r) in rows where !list.contains(where: { $0.code == code }) { rows[code] = nil; move(r.layer, "opacity", 0, 0.2); DispatchQueue.main.asyncAfter(deadline: .now() + 0.24) { r.layer.removeFromSuperlayer() } }
    var made = Set<String>()
    for r in list where rows[r.code] == nil { quiet { rows[r.code] = make(r) }; made.insert(r.code) }
    quiet {
      sheet.bounds = CGRect(origin: .zero, size: CGSize(width: bounds.width, height: bounds.height)); rowsLayer.bounds = sheet.bounds; light.bounds = CGRect(x: 0, y: 0, width: bounds.width, height: 130); back.bounds = CGRect(x: 0, y: 0, width: bounds.width, height: bounds.height + 30)
    }
    if opening { quiet { back.position = CGPoint(x: 0, y: full - back.bounds.height) } } else { move(back, "position.y", full - back.bounds.height, 0.44) }
    arrange(fresh: made)
    for r in list { rows[r.code]!.digits.set(r.text, scale: scale, move: { self.move($0, $1, $2, $3) }, now: calm) ; move(rows[r.code]!.layer, "opacity", 1, 0.2) }
    arrange(fresh: []); words()
    isUp = true; down = false
    if opening { move(sheet, "position.y", 0, 0.5, spring: true) } else { move(sheet, "position.y", 0, 0.3) }
  }
  func walk(to p: Int) { guard isUp else { return }; pick = p; arrange(fresh: []); words() }
  func hide(_ done: @escaping () -> Void) {
    guard isUp else { done(); return }
    isUp = false
    move(sheet, "position.y", -CGFloat(MoneyPlace.height(rows: count)) - 6, 0.24)
    DispatchQueue.main.asyncAfter(deadline: .now() + (calm ? 0 : 0.26)) { [weak self] in if let self, !self.isUp { self.down = true; done() } }
  }
  /// The small sign after Return.
  func copied() {
    guard isUp, let s = shown, pick < s.rows.count, let r = rows[s.rows[pick].code] else { return }
    move(r.name, "sublayerTransform.translation.y", 26, 0.36)
    if !calm { let a = CABasicAnimation(keyPath: "opacity"); a.fromValue = 1; a.toValue = 0.55; a.duration = 0.7; light.add(a, forKey: "flash") }
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self, weak r] in if let r { self?.move(r.name, "sublayerTransform.translation.y", 0, 0.36) } }
  }

  private func make(_ r: MoneySheet.Row) -> Row {
    let o = Row(); o.layer.anchorPoint = .zero; o.layer.opacity = 0
    o.digits.layer.anchorPoint = .zero; o.digits.set(r.start, scale: scale, move: { _, _, _, _ in }, now: true); o.layer.addSublayer(o.digits.layer)
    o.nameWidth = max(wide(r.name, 21, .semibold), wide("Copied", 21, .semibold))
    o.name.anchorPoint = CGPoint(x: 1, y: 0.5); o.name.bounds = CGRect(x: 0, y: 0, width: o.nameWidth, height: 26); o.name.masksToBounds = true
    for (t, words, y, c) in [(o.first, r.name, CGFloat(0), Self.ink), (o.copied, "Copied", CGFloat(-26), Self.coral)] { style(t, 21, .semibold, c); t.string = words; t.alignmentMode = .right; t.frame = CGRect(x: 0, y: y, width: o.nameWidth, height: 26); o.name.addSublayer(t) }
    o.layer.addSublayer(o.name); rowsLayer.addSublayer(o.layer); return o
  }
  private func arrange(fresh: Set<String>) {
    guard let s = shown else { return }
    var at = CGFloat(MoneyPlace.edge + MoneyPlace.foot); let side: CGFloat = 28
    for (i, r) in s.rows.prefix(count).enumerated() {
      guard let row = rows[r.code] else { continue }
      let large = i == pick, h = CGFloat(large ? MoneyPlace.big : MoneyPlace.small), y = at + h / 2; at += h
      let room = bounds.width - 2 * side - 28 - row.nameWidth, z = large ? min(1, room / row.digits.width) : min(0.3, room / row.digits.width)
      let set = { (l: CALayer, k: String, v: CGFloat) in if fresh.contains(r.code) { self.quiet { l.setValue(v, forKeyPath: k) } } else { self.move(l, k, v, 0.44) } }
      quiet { row.digits.layer.position.x = side; row.name.position.x = bounds.width - side }
      let new = fresh.contains(r.code)
      size(row.digits.layer, z, 0.44, now: new); size(row.name, large ? 1 : 0.76, 0.44, now: new)
      set(row.layer, "position.y", y); set(row.digits.layer, "opacity", large ? 1 : 0.7); set(row.name, "opacity", large ? 1 : 0.7)
    }
  }
  private func words() {
    guard let s = shown, pick < s.rows.count else { return }
    quiet {
      let y = CGFloat(MoneyPlace.edge) + 8, h: CGFloat = 18, right = wide(s.rows[pick].line, 13, .regular), tab = s.other.map { "Tab: \($0)" }
      line.string = s.rows[pick].line; line.frame = CGRect(x: bounds.width - 28 - right, y: y, width: right, height: h)
      other.string = tab ?? ""; let o = tab.map { wide($0, 13, .regular) } ?? 0, room = bounds.width - 56 - right - 14 - (o > 0 ? o + 14 : 0), w = min(max(0, room), wide(s.said, 13, .regular))
      said.string = s.said; said.frame = CGRect(x: 28, y: y, width: w, height: h); other.frame = CGRect(x: 28 + w + 14, y: y, width: o, height: h)
    }
  }
}
