import AppKit
import QuartzCore

// The Dynamic Orb's dark menus drawn (the developer's Q8, 1.88 orbfix): the approved prototype's `.menu` in place of the Mac's own
// menus, for the circle's menu and a chat's menu. A dark rounded card (rgba(32, 25, 36), a faint white edge, 12 point
// corners), a heading in small capitals, items 30 points tall with the prototype's line pictures, the faint words on the
// right (`.k`: the History count, "in Orca"), a thin line between groups and Close task in red. The item under the pointer or
// the keyboard gets the prototype's soft white wash.
// This file is only the picture and the view: it knows nothing of the feed, the orb or other apps, so
// tests/orbit-frames.swift draws it into pictures with no window. OrbitMenu.swift owns the panel, the keyboard's way out,
// the clicks outside and what an item does.

enum OrbMenuArt {
  static let fg = OrbPaint.white(1), danger = OrbPaint.gray(0xff, 0x8f, 0x8f), keyAlpha: CGFloat = 0.45
  static let fill = OrbPaint.gray(32, 25, 36, 0.97), edge = OrbPaint.white(0.13), wash = OrbPaint.white(0.1), line = OrbPaint.white(0.1)

  static func title(_ l: OrbMenuLine) -> NSAttributedString {
    switch l.kind {
    case .head: return OrbPaint.text(l.title.uppercased(), 11, 700, OrbPaint.white(0.5), kern: 0.55)   // .mh: capitals, .05em apart
    case .item: return OrbPaint.text(l.title, 13, 400, l.danger ? danger : fg)
    case .sep: return NSAttributedString()
    }
  }
  static func key(_ l: OrbMenuLine) -> NSAttributedString? { l.key.map { OrbPaint.text($0, 11.5, 400, OrbPaint.white(keyAlpha)) } }
  static func textW(_ l: OrbMenuLine) -> (CGFloat, CGFloat) { (OrbPaint.width(title(l)), key(l).map(OrbPaint.width) ?? 0) }
  static func size(_ lines: [OrbMenuLine]) -> CGSize { CGSize(width: OrbMenus.width(lines, textW: textW), height: OrbMenus.height(lines)) }

  /// The whole menu with its top left at 0,0 (the context is flipped, as the prototype's page is).
  static func paint(_ ctx: CGContext, size: CGSize, lines: [OrbMenuLine], hot: Int?) {
    let b = CGRect(origin: .zero, size: size), M = OrbMenus.self
    ctx.addPath(OrbPaint.pill(b, M.radius)); ctx.setFillColor(fill); ctx.fillPath()
    ctx.addPath(OrbPaint.pill(b.insetBy(dx: 0.5, dy: 0.5), M.radius - 0.5)); ctx.setStrokeColor(edge); ctx.setLineWidth(1); ctx.strokePath()
    for (i, l) in lines.enumerated() {
      let y = M.top(lines, i), h = M.lineH(l)
      switch l.kind {
      case .sep:
        ctx.setFillColor(line); ctx.fill(CGRect(x: M.pad + 6, y: y + 4, width: size.width - M.pad * 2 - 12, height: 1))
      case .head:
        OrbPaint.draw(title(l), x: M.pad + M.side, y: y + 1, lineH: h - 1, maxW: size.width - (M.pad + M.side) * 2, in: ctx)
      case .item:
        let r = CGRect(x: M.pad, y: y, width: size.width - M.pad * 2, height: h)
        if hot == i { ctx.addPath(OrbPaint.pill(r, M.itemRadius)); ctx.setFillColor(wash); ctx.fillPath() }
        let c = l.danger ? danger : fg
        if let ic = l.icon { icon(ctx, ic, at: CGPoint(x: r.minX + M.side, y: r.midY - M.iconSize / 2), size: M.iconSize, color: c.copy(alpha: 0.85) ?? c) }
        let tx = r.minX + M.side + M.iconSize + M.gap
        var room = r.maxX - M.side - tx
        if let k = key(l) {
          let kw = OrbPaint.width(k)
          OrbPaint.draw(k, x: r.maxX - M.side, y: y, lineH: h, right: true, in: ctx)
          room -= kw + M.keyGap
        }
        OrbPaint.draw(title(l), x: tx, y: y, lineH: h, maxW: max(20, room), in: ctx)
      }
    }
  }

  /// The prototype's ICON drawings (16 point SVGs), at `size` with their top left at `o`.
  static func icon(_ ctx: CGContext, _ i: OrbMenuIcon, at o: CGPoint, size: CGFloat, color: CGColor) {
    let k = size / 16
    ctx.saveGState()
    ctx.translateBy(x: o.x, y: o.y); ctx.scaleBy(x: k, y: k)
    ctx.setStrokeColor(color); ctx.setFillColor(color); ctx.setLineCap(.round); ctx.setLineJoin(.round)
    func stroke(_ w: CGFloat, _ build: (CGMutablePath) -> Void) { let p = CGMutablePath(); build(p); ctx.setLineWidth(w); ctx.addPath(p); ctx.strokePath() }
    func seg(_ p: CGMutablePath, _ pts: [(CGFloat, CGFloat)]) { p.move(to: CGPoint(x: pts[0].0, y: pts[0].1)); for q in pts.dropFirst() { p.addLine(to: CGPoint(x: q.0, y: q.1)) } }
    switch i {
    case .history:
      stroke(1.5) { $0.addEllipse(in: CGRect(x: 8 - 6.2, y: 8 - 6.2, width: 12.4, height: 12.4)) }
      stroke(1.5) { seg($0, [(8, 4.6), (8, 8), (10.3, 9.6)]) }
    case .settings:
      stroke(1.5) { seg($0, [(2.5, 5), (13.5, 5)]); seg($0, [(2.5, 11), (13.5, 11)]) }
      for c in [CGPoint(x: 6, y: 5), CGPoint(x: 10.5, y: 11)] {
        let r = CGRect(x: c.x - 1.9, y: c.y - 1.9, width: 3.8, height: 3.8)
        ctx.setFillColor(OrbPaint.gray(0x22, 0x1a, 0x25)); ctx.fillEllipse(in: r)
        ctx.setLineWidth(1.5); ctx.strokeEllipse(in: r)
      }
    case .open:
      stroke(1.5) { seg($0, [(6.5, 3.5), (3.5, 3.5), (3.5, 12.5), (12.5, 12.5), (12.5, 9.5)]); seg($0, [(9, 3), (13, 3), (13, 7)]); seg($0, [(13, 3), (7.5, 8.5)]) }
    case .close:
      stroke(1.6) { seg($0, [(4.5, 4.5), (11.5, 11.5)]); seg($0, [(11.5, 4.5), (4.5, 11.5)]) }
    case .dock:
      ctx.setLineWidth(1.4); ctx.addPath(OrbPaint.pill(CGRect(x: 2, y: 2.5, width: 12, height: 5), 2.5)); ctx.strokePath()
      stroke(1.4) { seg($0, [(8, 13.5), (8, 9.5)]); seg($0, [(6, 11.5), (8, 9.5), (10, 11.5)]) }
    case .tuck:
      ctx.fillEllipse(in: CGRect(x: 8 - 2.6, y: 8 - 2.6, width: 5.2, height: 5.2))
      ctx.setLineDash(phase: 0, lengths: [2, 2]); ctx.setLineCap(.butt)
      stroke(1.4) { $0.addEllipse(in: CGRect(x: 2, y: 2, width: 12, height: 12)) }
      ctx.setLineDash(phase: 0, lengths: [])
    case .tidy:
      stroke(1.6) { seg($0, [(2.5, 4), (9.5, 4)]); seg($0, [(2.5, 8), (13.5, 8)]); seg($0, [(2.5, 12), (7.5, 12)]) }
      let p = CGMutablePath()
      seg(p, [(11.5, 2.5), (12.5, 4), (14, 4.5), (12.5, 5), (11.5, 6.5), (10.5, 5), (9, 4.5), (10.5, 4)]); p.closeSubpath()
      ctx.addPath(p); ctx.fillPath()
    case .back:
      stroke(1.7) { seg($0, [(10, 3.5), (5.5, 8), (10, 12.5)]) }
    case .launch:
      // a prompt in a window: the CLI (Launch in CLI)
      ctx.setLineWidth(1.4); ctx.addPath(OrbPaint.pill(CGRect(x: 2, y: 3, width: 12, height: 10), 2.2)); ctx.strokePath()
      stroke(1.5) { seg($0, [(5, 6.5), (7, 8.2), (5, 9.9)]); seg($0, [(8.5, 10), (11, 10)]) }
    }
    ctx.restoreGState()
  }
}

/// One item as VoiceOver sees it: a menu item with its words, pressed like a click.
final class OrbMenuAXItem: NSAccessibilityElement {
  var press: () -> Void = {}
  override func accessibilityPerformPress() -> Bool { press(); return true }
}

/// The menu as a view: a layer hosting view with one picture layer, so it can grow out of a corner and fade as the
/// prototype's does. Mouse and keys come here; what an item does is the owner's (`onPick`, `onClose`).
final class OrbMenuView: NSView {
  let card = OrbDrawLayer()
  private(set) var lines: [OrbMenuLine] = []
  private(set) var hot: Int?
  var onPick: ((String) -> Void)?
  var onClose: (() -> Void)?
  /// False in the proof pictures and under Reduce motion: no growing, only the fade.
  var animates = true
  private var ax: [NSAccessibilityElement] = []

  override init(frame: NSRect) {
    super.init(frame: frame)
    let root = CALayer()
    layer = root; wantsLayer = true          // layer hosting: the card is this view's own layer to move
    card.anchorPoint = CGPoint(x: 0, y: 1)
    root.addSublayer(card)
    card.paint = { [weak self] ctx, size in guard let self else { return }; OrbMenuArt.paint(ctx, size: size, lines: self.lines, hot: self.hot) }
    addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    setAccessibilityElement(true)
    setAccessibilityRole(.menu)
  }
  required init?(coder: NSCoder) { fatalError("not used") }

  /// New lines (the view is sized by the owner to OrbMenuArt.size). `focusFirst`: the first item takes the keyboard, as the
  /// prototype's does on opening.
  func set(_ next: [OrbMenuLine], focusFirst: Bool) {
    lines = next
    hot = focusFirst ? OrbMenus.step(next, from: nil, by: 1) : nil
    CATransaction.begin(); CATransaction.setDisableActions(true)
    card.anchorPoint = CGPoint(x: 0, y: 1); card.position = CGPoint(x: 0, y: bounds.height)
    card.bounds = CGRect(origin: .zero, size: bounds.size)
    card.transform = CATransform3DIdentity; card.opacity = 1
    CATransaction.commit()
    card.setNeedsDisplay()
    buildAX()
  }
  private func setHot(_ i: Int?) {
    guard i != hot else { return }
    hot = i
    card.setNeedsDisplay()
    if let i, let e = ax.first(where: { ($0 as? OrbMenuAXItem)?.accessibilityIdentifier() == "\(i)" }) { NSAccessibility.post(element: e, notification: .focusedUIElementChanged) }
  }

  // MARK: growing out of the corner nearest the click, and the swap History comes in by

  /// The card grows out of that corner (layer space: y up) and fades in; `swap`: it slides in from the side instead.
  func appear(fromRight: Bool, fromTop: Bool, swap: Bool) {
    let M = OrbMenus.self
    CATransaction.begin(); CATransaction.setDisableActions(true)
    card.anchorPoint = CGPoint(x: fromRight ? 1 : 0, y: fromTop ? 1 : 0)
    card.position = CGPoint(x: fromRight ? bounds.width : 0, y: fromTop ? bounds.height : 0)
    CATransaction.commit()
    let fade = CABasicAnimation(keyPath: "opacity"); fade.fromValue = 0; fade.toValue = 1
    guard animates else { fade.duration = M.fadeIn; card.add(fade, forKey: "in"); return }
    if swap {
      let slide = CABasicAnimation(keyPath: "transform"); slide.fromValue = CATransform3DMakeTranslation(M.swapSlide, 0, 0); slide.toValue = CATransform3DIdentity
      let g = CAAnimationGroup(); g.animations = [fade, slide]; g.duration = M.swap
      g.timingFunction = CAMediaTimingFunction(controlPoints: M.swapCurve.0, M.swapCurve.1, M.swapCurve.2, M.swapCurve.3)
      card.add(g, forKey: "in")
      return
    }
    fade.duration = M.fadeIn
    let grow = CABasicAnimation(keyPath: "transform"); grow.fromValue = CATransform3DMakeScale(M.startScale, M.startScale, 1); grow.toValue = CATransform3DIdentity
    grow.duration = M.grow; grow.timingFunction = CAMediaTimingFunction(controlPoints: M.growCurve.0, M.growCurve.1, M.growCurve.2, M.growCurve.3)
    card.add(fade, forKey: "in"); card.add(grow, forKey: "grow")
  }
  func disappear(_ done: @escaping () -> Void) {
    CATransaction.begin()
    CATransaction.setCompletionBlock(done)
    let fade = CABasicAnimation(keyPath: "opacity"); fade.fromValue = 1; fade.toValue = 0; fade.duration = OrbMenus.fadeOut
    card.opacity = 0
    card.add(fade, forKey: "out")
    CATransaction.commit()
  }

  // MARK: the mouse

  private func index(_ e: NSEvent) -> Int? {
    let p = convert(e.locationInWindow, from: nil)
    guard bounds.contains(p), p.x >= OrbMenus.pad, p.x <= bounds.width - OrbMenus.pad, let i = OrbMenus.line(at: bounds.height - p.y, in: lines), lines[i].kind == .item else { return nil }
    return i
  }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func mouseMoved(with e: NSEvent) { setHot(index(e)) }
  override func mouseExited(with e: NSEvent) { setHot(nil) }
  override func mouseDown(with e: NSEvent) {}
  override func mouseUp(with e: NSEvent) { if let i = index(e) { onPick?(lines[i].id) } }
  override func rightMouseUp(with e: NSEvent) { if let i = index(e) { onPick?(lines[i].id) } }

  // MARK: the keyboard (only while its panel is key, which it never is over 1Password or Signal)

  override var acceptsFirstResponder: Bool { true }
  /// Up and down (and Tab, Shift Tab) move between items, Return, Enter or Space choose, Escape closes.
  static func keyAction(_ code: UInt16, shift: Bool) -> (move: Int?, pick: Bool, close: Bool) {
    switch code {
    case 125: return (1, false, false)                 // down
    case 126: return (-1, false, false)                // up
    case 48: return (shift ? -1 : 1, false, false)     // Tab
    case 36, 76, 49: return (nil, true, false)         // Return, Enter, Space
    case 53: return (nil, false, true)                 // Escape
    default: return (nil, false, false)
    }
  }
  func handleKey(_ code: UInt16, shift: Bool) -> Bool {
    let a = OrbMenuView.keyAction(code, shift: shift)
    if let d = a.move { setHot(OrbMenus.step(lines, from: hot, by: d)); return true }
    if a.pick { if let h = hot, lines.indices.contains(h), lines[h].kind == .item { onPick?(lines[h].id) }; return true }
    if a.close { onClose?(); return true }
    return false
  }
  /// Set by the owner: false while 1Password or Signal is in front (looked at before a key's code is read).
  var mayKey: () -> Bool = { true }
  override func keyDown(with e: NSEvent) {
    guard mayKey() else { return }
    if !handleKey(e.keyCode, shift: e.modifierFlags.contains(.shift)) { super.keyDown(with: e) }
  }
  override func cancelOperation(_ sender: Any?) { if mayKey() { onClose?() } }

  // MARK: VoiceOver: a menu of menu items, each with its words and the words on its right

  private func buildAX() {
    ax = lines.enumerated().compactMap { i, l -> NSAccessibilityElement? in
      guard l.kind != .sep else { return nil }
      let top = OrbMenus.top(lines, i), h = OrbMenus.lineH(l)
      let r = NSRect(x: 0, y: bounds.height - top - h, width: bounds.width, height: h)
      if l.kind == .head {
        let e = NSAccessibilityElement()
        e.setAccessibilityRole(.staticText); e.setAccessibilityLabel(l.title); e.setAccessibilityParent(self); e.setAccessibilityFrameInParentSpace(r)
        return e
      }
      let e = OrbMenuAXItem()
      e.setAccessibilityRole(.menuItem); e.setAccessibilityLabel(l.key.map { "\(l.title), \($0)" } ?? l.title)
      e.setAccessibilityParent(self); e.setAccessibilityFrameInParentSpace(r); e.setAccessibilityIdentifier("\(i)")
      let id = l.id
      e.press = { [weak self] in self?.onPick?(id) }
      return e
    }
    setAccessibilityChildren(ax)
  }
}
