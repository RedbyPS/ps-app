import AppKit

// The Dynamic Orb's History list drawn (contract O9): a search field on top and the closed chats under it, each with its
// state's dot, its name, where it ran and when it closed, and, while searching, the line of the chat that holds the words
// with the hit marked. Rows come in one after another, rows that stay slide to their new place, rows that no longer match
// fade where they stood, and the list grows or shrinks softly (the prototype's renderHist, with its timings).
// This file is only the view: it knows nothing of the feed, of files or of other apps, so tests/orbit-frames.swift draws it
// into pictures with no window. OrbitHistory.swift owns the panel, the typing, the search and what a click does.

struct OrbHistoryLook {
  var colours: [OrbTone: String] = [.work: OrbitPrefs.defaults.work, .done: OrbitPrefs.defaults.done, .need: OrbitPrefs.defaults.need]
}

/// One row: drawn once per change, moved and faded by its layer.
final class OrbHistoryRowView: NSView {
  var row: OrbHistoryRow { didSet { if row != oldValue { needsDisplay = true } } }
  var look: OrbHistoryLook { didSet { needsDisplay = true } }
  var hot = false { didSet { if hot != oldValue { needsDisplay = true } } }
  init(row: OrbHistoryRow, look: OrbHistoryLook) { self.row = row; self.look = look; super.init(frame: .zero); wantsLayer = true; toolTip = OrbWords.historyRowTip }
  required init?(coder: NSCoder) { fatalError("not used") }
  override var isFlipped: Bool { true }

  static let textX: CGFloat = 27, rightPad: CGFloat = 10
  /// The row's words with every hit marked.
  static func marked(_ text: String, _ hits: [(Int, Int)], size: CGFloat, weight: CGFloat, color: CGColor) -> NSAttributedString {
    let m = NSMutableAttributedString(attributedString: OrbPaint.text(text, size, weight, color))
    let count = text.count
    for (start, len) in hits where start >= 0 && len > 0 && start + len <= count {
      let a = text.index(text.startIndex, offsetBy: start), b = text.index(a, offsetBy: len)
      let r = NSRange(a..<b, in: text)
      m.addAttributes([.backgroundColor: NSColor(cgColor: OrbPaint.color(OrbPaint.accent, 0.45)) ?? .systemPink, .foregroundColor: NSColor.white], range: r)
    }
    return m
  }
  private static func snippetText(_ row: OrbHistoryRow) -> NSAttributedString? {
    guard let s = row.snippet, !s.isEmpty else { return nil }
    let m = NSMutableAttributedString(attributedString: marked(s, row.snippetHits, size: 11, weight: 400, color: OrbPaint.white(0.66)))
    let ps = NSMutableParagraphStyle(); ps.minimumLineHeight = 14.85; ps.maximumLineHeight = 14.85; ps.lineBreakMode = .byWordWrapping
    m.addAttribute(.paragraphStyle, value: ps, range: NSRange(location: 0, length: m.length))
    return m
  }
  /// How tall a row is at this width: its name and one line under it, and up to two lines of the chat when searching.
  static func height(_ row: OrbHistoryRow, width: CGFloat) -> CGFloat {
    guard let sn = snippetText(row) else { return OrbHistory.rowHeight }
    let agoW = OrbPaint.width(OrbPaint.text(row.ago, 11.5, 400, OrbPaint.white(0.45)))
    let h = sn.boundingRect(with: CGSize(width: width - textX - rightPad - agoW - 14, height: 400), options: [.usesLineFragmentOrigin]).height
    return OrbHistory.rowHeight + 3 + min(2, max(1, (h / 14.85).rounded(.up))) * 14.85 + 2
  }
  override func draw(_ dirty: NSRect) {
    guard let ctx = NSGraphicsContext.current?.cgContext else { return }
    let b = bounds
    if hot { ctx.addPath(OrbPaint.pill(b.insetBy(dx: 0, dy: 1), 7)); ctx.setFillColor(OrbPaint.white(0.1)); ctx.fillPath() }
    let sc = OrbPaint.rgb(look.colours[row.tone] ?? OrbitPrefs.defaults.done)
    ctx.setFillColor(OrbPaint.color(sc)); ctx.fillEllipse(in: CGRect(x: 10, y: 12, width: 8, height: 8))
    let ago = OrbPaint.text(row.ago, 11.5, 400, OrbPaint.white(0.45)), agoW = OrbPaint.width(ago)
    OrbPaint.draw(ago, x: b.width - OrbHistoryRowView.rightPad, y: 8, lineH: 16, right: true, in: ctx)
    let maxW = b.width - OrbHistoryRowView.textX - OrbHistoryRowView.rightPad - agoW - 14
    OrbPaint.draw(OrbHistoryRowView.marked(row.title, row.titleHits, size: 13, weight: 600, color: OrbPaint.white(1)), x: OrbHistoryRowView.textX, y: 7, lineH: 16, maxW: maxW, in: ctx)
    // the line under the name has the row's whole width (the time on the right is on the name's line)
    let sub = OrbPaint.text(row.sub, 11, 400, OrbPaint.white(0.5))
    let badgeText = row.badge.map { OrbPaint.text($0, 9.5, 750, OrbPaint.white(0.85)) }
    let subMax = b.width - OrbHistoryRowView.textX - OrbHistoryRowView.rightPad - (badgeText.map { OrbPaint.width($0) + 16 } ?? 0)
    OrbPaint.draw(sub, x: OrbHistoryRowView.textX, y: 23, lineH: 14, maxW: subMax, in: ctx)
    if let t = badgeText {
      // where it reopens when that is not Orca
      let x = OrbHistoryRowView.textX + min(subMax, OrbPaint.width(sub)) + 6
      let r = CGRect(x: x, y: 24, width: OrbPaint.width(t) + 10, height: 13)
      ctx.addPath(OrbPaint.pill(r, 5)); ctx.setFillColor(OrbPaint.white(0.12)); ctx.fillPath()
      OrbPaint.draw(t, x: r.minX + 5, y: r.minY, lineH: 13, in: ctx)
    }
    if let sn = OrbHistoryRowView.snippetText(row) {
      NSGraphicsContext.saveGraphicsState()
      sn.draw(with: CGRect(x: OrbHistoryRowView.textX, y: OrbHistory.rowHeight, width: maxW, height: 2 * 14.85 + 1), options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine])
      NSGraphicsContext.restoreGraphicsState()
    }
  }
}

/// Q8 (1.88 orbfix): History's Back button, the prototype's `.mhead .mi`: a chevron in a 30 point item with the menu's soft
/// wash under the pointer. It takes the person back to the circle's menu, where History was opened from.
final class OrbBackButton: NSButton {
  static let size = CGSize(width: 30, height: 30)
  private var over = false { didSet { if over != oldValue { needsDisplay = true } } }
  override init(frame: NSRect) {
    super.init(frame: frame)
    isBordered = false; title = ""; setButtonType(.momentaryChange); focusRingType = .default
    toolTip = OrbWords.historyBack
    setAccessibilityLabel(OrbWords.historyBack)
    addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
  }
  required init?(coder: NSCoder) { fatalError("not used") }
  override var isFlipped: Bool { true }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
  override func mouseEntered(with e: NSEvent) { over = true }
  override func mouseExited(with e: NSEvent) { over = false }
  override func draw(_ dirty: NSRect) {
    guard let ctx = NSGraphicsContext.current?.cgContext else { return }
    if over || isHighlighted { ctx.addPath(OrbPaint.pill(bounds, OrbMenus.itemRadius)); ctx.setFillColor(OrbMenuArt.wash); ctx.fillPath() }
    OrbMenuArt.icon(ctx, .back, at: CGPoint(x: (bounds.width - OrbMenus.iconSize) / 2, y: (bounds.height - OrbMenus.iconSize) / 2), size: OrbMenus.iconSize, color: OrbPaint.white(0.85))
  }
}

/// The whole list: the heading (Back and the title), the search field and the rows.
final class OrbHistoryView: NSView, NSTextFieldDelegate {
  // the prototype's .mhead: 2 points above, a 30 point Back item, 4 below
  static let pad: CGFloat = 5, headH: CGFloat = 36, fieldH: CGFloat = 32
  let field = NSTextField(string: "")
  let back = OrbBackButton(frame: NSRect(origin: .zero, size: OrbBackButton.size))
  /// Back was pressed (or chosen with VoiceOver or the keyboard).
  var onBack: (() -> Void)?
  private let scroll = NSScrollView(), doc = OrbFlipView()
  private let emptyLabel = NSTextField(labelWithString: "")
  private var rowViews: [String: OrbHistoryRowView] = [:]
  private var slots: [OrbHistory.Slot] = []
  private(set) var rows: [OrbHistoryRow] = []
  private(set) var listHeight: CGFloat = 0
  var look = OrbHistoryLook()
  /// The typed words changed; a row was chosen; the list wants another height (the panel follows it).
  var onQuery: ((String) -> Void)?
  var onPick: ((String) -> Void)?
  var onResize: ((CGFloat, Bool) -> Void)?
  /// False in the proof pictures and under Reduce motion: every change is at once.
  var animates = true

  override var isFlipped: Bool { true }
  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    field.isBordered = false; field.drawsBackground = false; field.focusRingType = .none
    field.font = OrbPaint.font(12.5, 400); field.textColor = .white
    field.placeholderAttributedString = OrbPaint.text(OrbWords.searchPlaceholder, 12.5, 400, OrbPaint.white(0.42))
    field.setAccessibilityLabel(OrbWords.searchAria)
    field.delegate = self
    field.cell?.usesSingleLineMode = true; field.cell?.isScrollable = true; field.cell?.wraps = false
    addSubview(field)
    back.target = self; back.action = #selector(backPressed)
    addSubview(back)
    field.nextKeyView = back; back.nextKeyView = field
    scroll.drawsBackground = false; scroll.hasVerticalScroller = true; scroll.autohidesScrollers = true; scroll.scrollerStyle = .overlay
    scroll.documentView = doc; scroll.borderType = .noBorder
    doc.wantsLayer = true
    addSubview(scroll)
    emptyLabel.font = OrbPaint.font(12.5, 400); emptyLabel.textColor = NSColor(white: 1, alpha: 0.6)
    emptyLabel.lineBreakMode = .byWordWrapping; emptyLabel.maximumNumberOfLines = 3; emptyLabel.isHidden = true
    doc.addSubview(emptyLabel)
    addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
  }
  required init?(coder: NSCoder) { fatalError("not used") }
  @objc private func backPressed() { onBack?() }

  /// The view's height for a list this tall.
  static func height(list: CGFloat) -> CGFloat { pad + headH + fieldH + 6 + list + pad }
  private var listWidth: CGFloat { bounds.width - OrbHistoryView.pad * 2 }

  override func layout() {
    super.layout()
    let p = OrbHistoryView.pad
    back.frame = NSRect(x: p + 2, y: p + 2, width: OrbBackButton.size.width, height: OrbBackButton.size.height)
    field.frame = NSRect(x: p + 4 + 10 + 14 + 7, y: p + OrbHistoryView.headH + 8, width: bounds.width - (p + 4) * 2 - 10 - 14 - 7 - 10, height: 17)
    scroll.frame = NSRect(x: p, y: p + OrbHistoryView.headH + OrbHistoryView.fieldH + 6, width: listWidth, height: max(0, bounds.height - (p + OrbHistoryView.headH + OrbHistoryView.fieldH + 6) - p))
  }
  override func draw(_ dirty: NSRect) {
    guard let ctx = NSGraphicsContext.current?.cgContext else { return }
    let b = bounds, path = OrbPaint.pill(b, 12)
    ctx.addPath(path); ctx.setFillColor(OrbPaint.gray(32, 25, 36, 0.97)); ctx.fillPath()
    ctx.addPath(OrbPaint.pill(b.insetBy(dx: 0.5, dy: 0.5), 11.5)); ctx.setStrokeColor(OrbPaint.white(0.13)); ctx.setLineWidth(1); ctx.strokePath()
    let p = OrbHistoryView.pad
    // after the Back item (2 points in, 30 wide) and the prototype's 4 point gap
    OrbPaint.draw(OrbPaint.text(OrbWords.historyTitle, 12.5, 700, OrbPaint.white(1)), x: p + 2 + OrbBackButton.size.width + 4, y: p + 2, lineH: OrbBackButton.size.height, in: ctx)
    // the search field: a dark well with a magnifying glass, ringed in the accent while it has the keyboard
    let f = CGRect(x: p + 4, y: p + OrbHistoryView.headH, width: b.width - (p + 4) * 2, height: OrbHistoryView.fieldH)
    ctx.addPath(OrbPaint.pill(f, 9)); ctx.setFillColor(OrbPaint.black(0.3)); ctx.fillPath()
    ctx.addPath(OrbPaint.pill(f.insetBy(dx: -1.5, dy: -1.5), 10.5)); ctx.setStrokeColor(OrbPaint.color(OrbPaint.accent, 0.22)); ctx.setLineWidth(3); ctx.strokePath()
    ctx.addPath(OrbPaint.pill(f.insetBy(dx: 0.5, dy: 0.5), 8.5)); ctx.setStrokeColor(OrbPaint.color(OrbPaint.accent, 0.7)); ctx.setLineWidth(1); ctx.strokePath()
    ctx.setStrokeColor(OrbPaint.white(0.6)); ctx.setLineWidth(1.6); ctx.setLineCap(.round)
    let g = CGPoint(x: f.minX + 10, y: f.midY - 7)
    ctx.strokeEllipse(in: CGRect(x: g.x + 1.5, y: g.y + 1.5, width: 8.6, height: 8.6))
    ctx.move(to: CGPoint(x: g.x + 9.4, y: g.y + 9.4)); ctx.addLine(to: CGPoint(x: g.x + 12.2, y: g.y + 12.2)); ctx.strokePath()
  }

  /// The rows for the words typed (`query` only chooses the words of an empty list). `first`: the list as it opens.
  func set(_ next: [OrbHistoryRow], query: String, first: Bool = false) {
    let w = listWidth
    let lay = OrbHistory.slots(next, heightOf: { OrbHistoryRowView.height($0, width: w) })
    let changes = OrbHistory.changes(old: slots, new: lay.slots)
    let move = animates && !first
    let empty = next.isEmpty
    emptyLabel.stringValue = query.isEmpty ? OrbWords.historyEmpty : OrbWords.historyNoMatch(query)
    emptyLabel.isHidden = !empty
    let emptyH: CGFloat = 56
    if empty { emptyLabel.frame = NSRect(x: 12, y: 12, width: w - 24, height: emptyH - 20) }
    // rows that no longer match fade where they stood
    for (id, v) in rowViews where changes[id] == .leave {
      rowViews[id] = nil
      if move { NSAnimationContext.runAnimationGroup({ c in c.duration = OrbHistory.leave; c.timingFunction = CAMediaTimingFunction(name: .easeIn); v.animator().alphaValue = 0 }, completionHandler: { v.removeFromSuperview() }) }
      else { v.removeFromSuperview() }
    }
    for (i, r) in next.enumerated() {
      let slot = lay.slots[i], f = NSRect(x: 0, y: slot.y, width: w, height: slot.h)
      if let v = rowViews[r.id] {
        v.row = r; v.look = look
        // rows that stay slide from where they were to where they are now
        if move, v.frame != f { NSAnimationContext.runAnimationGroup { c in c.duration = OrbHistory.slide; c.timingFunction = CAMediaTimingFunction(controlPoints: 0.3, 1.25, 0.5, 1); v.animator().frame = f } } else { v.frame = f }
      } else {
        let v = OrbHistoryRowView(row: r, look: look)
        v.frame = f
        doc.addSubview(v)
        rowViews[r.id] = v
        if move, case .enter(let order)? = changes[r.id] {
          // new rows come in one after another, from a little below
          v.alphaValue = 0
          v.frame = f.offsetBy(dx: 0, dy: 7)
          DispatchQueue.main.asyncAfter(deadline: .now() + Double(order) * OrbHistory.stagger) {
            NSAnimationContext.runAnimationGroup { c in c.duration = OrbHistory.enter; c.timingFunction = CAMediaTimingFunction(controlPoints: 0.3, 1.4, 0.5, 1); v.animator().alphaValue = 1; v.animator().frame = f }
          }
        }
      }
    }
    rows = next; slots = lay.slots
    let content = empty ? emptyH : lay.content, h = empty ? emptyH : lay.height
    doc.frame = NSRect(x: 0, y: 0, width: w, height: max(content, h))
    if h != listHeight { listHeight = h; onResize?(h, move) }
  }
  /// Everything it showed is dropped (the snippets live only while the panel is open).
  func clear() {
    for v in rowViews.values { v.removeFromSuperview() }
    rowViews = [:]; rows = []; slots = []; listHeight = 0
    field.stringValue = ""
    emptyLabel.isHidden = true
  }
  var firstRow: String? { rows.first?.id }

  func controlTextDidChange(_ n: Notification) { onQuery?(field.stringValue.trimmingCharacters(in: .whitespaces)) }
  private func row(at p: NSPoint) -> OrbHistoryRowView? {
    let q = doc.convert(p, from: self)
    return rowViews.values.first { $0.frame.contains(q) && $0.alphaValue > 0.5 }
  }
  override func mouseMoved(with e: NSEvent) { let over = row(at: convert(e.locationInWindow, from: nil)); for v in rowViews.values { v.hot = v === over } }
  override func mouseExited(with e: NSEvent) { for v in rowViews.values { v.hot = false } }
  override func mouseUp(with e: NSEvent) { if let v = row(at: convert(e.locationInWindow, from: nil)) { onPick?(v.row.id) } }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}
final class OrbFlipView: NSView { override var isFlipped: Bool { true } }
