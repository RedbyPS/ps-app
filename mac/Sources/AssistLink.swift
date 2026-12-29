// Connect Claude or Codex on the Dynamic Island (Master 1.87). The rules are in AssistLinkCore.swift (tests/assist-link-test.sh);
// this is the part on screen: one small black card that grows out of the island's own shape, steps through the key, and goes
// back into the island. The Tab list's Connect sends {type:"assist:link", away:true}; main.swift lets the list animate out
// first (web src/core/assistlink.ts), then opens this.
//
// 1.86 opened a separate floating panel below the island. It sat under the Tab list (so Connect seemed to do nothing until
// the list was closed) and it was large. Now:
//  - one card above the island and the list, sized to each step's content, never the whole screen;
//  - every change is one number (0 at the old shape, 1 at the new) driven by a spring, so open, each step, success, an error,
//    Escape and the way back are one smooth morph, and nothing outside the card ever moves (AssistLinkSelfTest.swift proves it
//    with frame captures at the notch and the pill);
//  - the key is typed only into this Mac's own secure field, kept in memory just until the pick, saved only in the Keychain
//    (AssistService.connect), never logged, and shown only as its kind and last four;
//  - the window never activates Master, takes the keyboard only because the person clicked Connect in Master, gives it back on close,
//    and is gone at once when 1Password or Signal comes to the front (Protected.swift), in Private hold or when the Mac locks.
import AppKit
import SwiftUI

// MARK: - what it talks to (AssistService for real, a fake in the self test)

protocol AssistLinkBackend: AnyObject {
  /// Which of Claude and Codex are signed in on this Mac (the person's own claude and codex programs), off the main thread.
  /// `each`: a sign in the moment it is found (Master 1.88), before the slower check of the other one ends.
  func checkLogins(each: @escaping (AssistPick) -> Void, _ done: @escaping ([AssistPick]) -> Void)
  /// The key into this Mac's Keychain. Only a Boolean comes back.
  func store(_ p: AssistPick, key: String, _ done: @escaping (Bool) -> Void)
  /// A sign in verified once more and linked. Only a Boolean comes back.
  func verify(_ p: AssistPick, _ done: @escaping (Bool) -> Void)
}

final class AssistLinkLive: AssistLinkBackend {
  func checkLogins(each: @escaping (AssistPick) -> Void, _ done: @escaping ([AssistPick]) -> Void) { AssistService.shared.checkLogins(each: each, done) }
  func store(_ p: AssistPick, key: String, _ done: @escaping (Bool) -> Void) { AssistService.shared.connect(p, key: key, done: done) }
  func verify(_ p: AssistPick, _ done: @escaping (Bool) -> Void) { AssistService.shared.connect(p, key: nil, done: done) }
}

// MARK: - the look (a plain value, so the self test draws exactly what the screen draws)

enum AssistLinkKind: Equatable { case open, step, close }

struct AssistLinkLook: Equatable {
  var from = AssistLinkBox(w: 200, h: 34, top: 17, bottom: 17)
  var to = AssistLinkBox(w: 200, h: 34, top: 17, bottom: 17)
  var fromStep: AssistLinkStep = .hidden
  var toStep: AssistLinkStep = .hidden
  var fromFlow = AssistLinkFlow()
  var flow = AssistLinkFlow()
  var kind: AssistLinkKind = .open
  var place: AssistLinkPlace = .pill
  var notchH: Double = 0
  var growsUp = false
  var dx: Double = 0
}

final class AssistLinkModel: ObservableObject {
  @Published var look = AssistLinkLook()
  @Published var p: Double = 1          // 0 = the old shape, 1 = the new one
  @Published var squeeze: Double = 0    // the island breathing in before the card comes out
  @Published var reveal: Double = 0     // the card's black fading in over the island as it opens
  @Published var shake: CGFloat = 0
  @Published var tick: CGFloat = 0
  @Published var hover: String?
  @Published var focus = 0
  var reduce = false
  /// The secure field on screen (the Next button reads it once and empties it).
  weak var field: NSTextField?
}

struct AssistLinkActions {
  var submit: (String) -> Void = { _ in }
  var useLogin: (AssistPick) -> Void = { _ in }
  var useKey: () -> Void = {}
  var pick: (AssistPick) -> Void = { _ in }
  var retry: () -> Void = {}
  var close: () -> Void = {}
}

// MARK: - the secure field

/// The key box. A real secure field: what is typed shows as dots, and macOS keeps it out of other apps' reach while it has
/// the keyboard. Cmd+V, Cmd+A and Cmd+Z work here even though Master is never the active app (the panel never activates it).
final class AssistKeyTextField: NSSecureTextField {
  override func performKeyEquivalent(with e: NSEvent) -> Bool {
    guard e.type == .keyDown, e.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command,
          let ch = e.charactersIgnoringModifiers?.lowercased(), ["v", "a", "z"].contains(ch) else { return super.performKeyEquivalent(with: e) }
    if currentEditor() == nil { window?.makeFirstResponder(self) }
    guard let ed = currentEditor() else { return false }
    switch ch {
    case "v": ed.paste(nil)
    case "a": ed.selectAll(nil)
    default: ed.undoManager?.undo()
    }
    return true
  }
}

struct AssistKeyField: NSViewRepresentable {
  @ObservedObject var m: AssistLinkModel
  var submit: (String) -> Void
  var escape: () -> Void
  /// Self test pictures only: a fictional key, shown as the field shows any key (dots).
  var preview: String?
  func makeCoordinator() -> Coordinator { Coordinator(submit: submit, escape: escape) }
  func makeNSView(context: Context) -> NSTextField {
    let f = AssistKeyTextField(string: preview ?? "")
    f.isBordered = false
    f.drawsBackground = false
    f.focusRingType = .none
    f.textColor = .white
    f.font = NSFont.systemFont(ofSize: 13, weight: .medium)
    f.placeholderAttributedString = NSAttributedString(string: AssistLinkWords.placeholder, attributes: [
      .foregroundColor: NSColor.white.withAlphaComponent(0.42), .font: NSFont.systemFont(ofSize: 13, weight: .medium)])
    f.cell?.usesSingleLineMode = true
    f.cell?.isScrollable = true
    f.delegate = context.coordinator
    f.setAccessibilityLabel(AssistLinkWords.fieldLabel)
    if preview == nil { m.field = f }
    context.coordinator.lastFocus = m.focus - 1
    return f
  }
  func updateNSView(_ f: NSTextField, context: Context) {
    context.coordinator.submit = submit
    context.coordinator.escape = escape
    if context.coordinator.lastFocus != m.focus, preview == nil {
      context.coordinator.lastFocus = m.focus
      DispatchQueue.main.async { if f.window?.isKeyWindow == true { f.window?.makeFirstResponder(f) } }
    }
  }
  final class Coordinator: NSObject, NSTextFieldDelegate {
    var submit: (String) -> Void
    var escape: () -> Void
    var lastFocus = 0
    init(submit: @escaping (String) -> Void, escape: @escaping () -> Void) { self.submit = submit; self.escape = escape }
    func control(_ control: NSControl, textView: NSTextView, doCommandBy sel: Selector) -> Bool {
      if sel == #selector(NSResponder.insertNewline(_:)) {
        let raw = control.stringValue
        control.stringValue = ""
        submit(raw)
        return true
      }
      if sel == #selector(NSResponder.cancelOperation(_:)) { escape(); return true }
      return false
    }
  }
}

// MARK: - the card, drawn for one value of the morph

struct AssistLinkCard: View {
  let look: AssistLinkLook
  let p: Double
  let squeeze: Double
  let reveal: Double
  @ObservedObject var m: AssistLinkModel
  let act: AssistLinkActions
  var preview: String?

  static let ink = Color(red: 0.84, green: 0.91, blue: 1.0)       // the filled button (the Tab list's Connect colour)
  static let inkText = Color(red: 0.12, green: 0.19, blue: 0.32)
  static let warn = Color(red: 1.0, green: 0.72, blue: 0.42)

  var body: some View {
    let from = look.kind == .open ? AssistLinkGeo.squeezed(look.from, squeeze) : look.from
    let box = AssistLinkGeo.morph(from, look.to, p)
    let r = AssistLinkGeo.rect(box, dx: look.dx, growsUp: look.growsUp)
    let fill = look.kind == .open ? max(AssistLinkMotion.fill(p, closing: false), reveal) : look.kind == .close ? AssistLinkMotion.fill(p, closing: true) : 1
    let shape = IslandShape(top: CGFloat(box.top), bottom: CGFloat(box.bottom))
    return ZStack(alignment: .topLeading) {
      ZStack(alignment: look.growsUp ? .bottom : .top) {
        shape.fill(Color.black)
        if look.place != .notch { shape.stroke(Color.white.opacity(0.1), lineWidth: 1) }
        // The old step only fades: its key box (if any) is a dead copy that never takes the keyboard.
        if look.kind != .open { content(look.fromStep, look.fromFlow, live: false).opacity(AssistLinkMotion.oldWords(p)) }
        if look.kind != .close { content(look.toStep, look.flow, live: true).opacity(AssistLinkMotion.newWords(p)) }
      }
      // Pinned to the card's top (or bottom when it grows up): a taller old step must never push the new words off centre.
      .frame(width: CGFloat(r.w), height: CGFloat(r.h), alignment: look.growsUp ? .bottom : .top)
      .clipShape(shape)
      .opacity(fill)
      .offset(x: CGFloat(r.x), y: CGFloat(r.y))
    }
    .frame(width: CGFloat(AssistLinkGeo.panelW), height: CGFloat(AssistLinkGeo.panelH), alignment: .topLeading)
    .environment(\.colorScheme, .dark)
  }

  // MARK: each step's content, at its own size (the card clips it while it grows)

  @ViewBuilder func content(_ s: AssistLinkStep, _ f: AssistLinkFlow, live: Bool) -> some View {
    let c = AssistLinkGeo.content(s, lineShown: !f.line.isEmpty)
    stepBody(s, f, live: live)
      .frame(width: CGFloat(c.w), height: CGFloat(c.h), alignment: .topLeading)
      .padding(.top, CGFloat(AssistLinkGeo.contentTop(place: look.place, notchH: look.notchH)))
      .accessibilityElement(children: .contain)
      .accessibilityLabel(AssistLinkWords.cardLabel)
  }

  @ViewBuilder func stepBody(_ s: AssistLinkStep, _ f: AssistLinkFlow, live: Bool) -> some View {
    switch s {
    case .hidden:
      Color.clear
    case .checking, .saving:
      HStack(spacing: 10) {
        AssistDots(slow: m.reduce)
        Text(s == .checking ? AssistLinkWords.checking : f.savedKey ? AssistLinkWords.saving : AssistLinkWords.verifying)
          .font(.system(size: 13.5, weight: .semibold, design: .rounded)).foregroundColor(.white).lineLimit(1)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    case .done:
      HStack(spacing: 9) {
        SetupTickMark(size: 22, draw: m.tick)
        Text(f.linked.map { f.savedKey ? AssistLinkWords.savedKey($0) : AssistLinkWords.linked($0) } ?? "")
          .font(.system(size: 13.5, weight: .semibold, design: .rounded)).foregroundColor(.white).lineLimit(1)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    case .found:
      VStack(alignment: .leading, spacing: 12) {
        header(icon: "person.crop.circle.badge.checkmark", AssistLinkWords.found(f.found))
        HStack(spacing: 8) {
          ForEach(Array(f.found.enumerated()), id: \.element) { i, p in
            pill(AssistLinkWords.use(p), id: "use-\(p.rawValue)", main: i == 0, isDefault: i == 0) { act.useLogin(p) }
          }
          Spacer(minLength: 0)
          pill(AssistLinkWords.useKey, id: "use-key", main: false) { act.useKey() }
        }
      }
      .padding(.horizontal, 16).padding(.top, 13)
    case .paste:
      VStack(alignment: .leading, spacing: 9) {
        header(icon: "key.fill", AssistLinkWords.paste)
        HStack(spacing: 8) {
          AssistKeyField(m: m, submit: act.submit, escape: act.close, preview: live ? preview : (preview ?? ""))
            .frame(height: 20)
            .padding(.horizontal, 12).padding(.vertical, 5)
            .background(Capsule().fill(Color.white.opacity(0.11)))
            .modifier(SetupShake(amount: m.reduce ? 0 : m.shake))
          pill(AssistLinkWords.next, id: "next", main: true) {
            let raw = m.field?.stringValue ?? ""
            m.field?.stringValue = ""
            act.submit(raw)
          }
        }
        Text(f.line.isEmpty ? AssistLinkWords.pasteNote : f.line)
          .font(.system(size: 11.5, weight: .medium, design: .rounded))
          .foregroundColor(f.line.isEmpty ? Color.white.opacity(0.5) : AssistLinkCard.warn).lineLimit(1)
      }
      .padding(.horizontal, 16).padding(.top, 12)
    case .pick:
      VStack(alignment: .leading, spacing: 8) {
        header(icon: "key.fill", AssistLinkWords.pick)
        Text(f.masked).font(.system(size: 11.5, weight: .medium, design: .monospaced)).foregroundColor(Color.white.opacity(0.55)).lineLimit(1)
          .accessibilityHidden(true)
        HStack(spacing: 8) {
          ForEach([AssistPick.claude, .chatgpt], id: \.self) { p in
            pill(p == .claude ? AssistLinkWords.isClaude : AssistLinkWords.isCodex, id: "pick-\(p.rawValue)", main: f.guess == p,
                 isDefault: f.guess == p, label: AssistLinkWords.pickLabel(p, suggested: f.guess == p)) { act.pick(p) }
          }
          Spacer(minLength: 0)
        }
      }
      .padding(.horizontal, 16).padding(.top, 12)
    case .failed:
      VStack(alignment: .leading, spacing: 12) {
        HStack(spacing: 8) {
          Image(systemName: "exclamationmark.circle.fill").font(.system(size: 13, weight: .semibold)).foregroundColor(AssistLinkCard.warn)
          Text(f.line).font(.system(size: 13, weight: .semibold, design: .rounded)).foregroundColor(.white).lineLimit(1).minimumScaleFactor(0.85)
          Spacer(minLength: 0)
          closeButton
        }
        HStack(spacing: 8) {
          pill(AssistLinkWords.tryAgain, id: "retry", main: true, isDefault: true) { act.retry() }
          pill(AssistLinkWords.close, id: "close-text", main: false) { act.close() }
          Spacer(minLength: 0)
        }
      }
      .padding(.horizontal, 16).padding(.top, 13)
    }
  }

  private func header(icon: String, _ title: String) -> some View {
    HStack(spacing: 8) {
      Image(systemName: icon).font(.system(size: 12, weight: .semibold)).foregroundColor(AssistLinkCard.ink).accessibilityHidden(true)
      Text(title).font(.system(size: 14, weight: .semibold, design: .rounded)).foregroundColor(.white).lineLimit(1).minimumScaleFactor(0.85)
      Spacer(minLength: 0)
      closeButton
    }
  }

  private var closeButton: some View {
    Button(action: { act.close() }) {
      Image(systemName: "xmark").font(.system(size: 10, weight: .semibold))
        .foregroundColor(Color.white.opacity(m.hover == "close" ? 0.95 : 0.5))
        .frame(width: 22, height: 22)
        .background(Circle().fill(Color.white.opacity(m.hover == "close" ? 0.14 : 0)))
        .contentShape(Circle())
    }
    .buttonStyle(.plain)
    .help(AssistLinkWords.close)
    .accessibilityLabel(AssistLinkWords.close)
    .onHover { on in if on { m.hover = "close" } else if m.hover == "close" { m.hover = nil } }
  }

  @ViewBuilder private func pill(_ title: String, id: String, main: Bool, isDefault: Bool = false, label: String? = nil, _ action: @escaping () -> Void) -> some View {
    let hot = m.hover == id
    let b = Button(action: action) {
      Text(title).font(.system(size: 12.5, weight: .semibold, design: .rounded))
        .foregroundColor(main ? AssistLinkCard.inkText : Color.white.opacity(hot ? 0.95 : 0.8))
        .padding(.horizontal, 12).frame(height: 28)
        .background(Capsule().fill(main ? AssistLinkCard.ink.opacity(hot ? 1 : 0.92) : Color.white.opacity(hot ? 0.17 : 0.09)))
        .contentShape(Capsule())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label ?? title)
    .onHover { on in if on { m.hover = id } else if m.hover == id { m.hover = nil } }
    if isDefault { b.keyboardShortcut(.defaultAction) } else { b }
  }
}

/// The live card: SwiftUI springs the three numbers and the card is drawn for every value on the way.
struct AssistLinkMorph: ViewModifier, Animatable {
  var p: Double
  var squeeze: Double
  var reveal: Double
  let look: AssistLinkLook
  let m: AssistLinkModel
  let act: AssistLinkActions
  var animatableData: AnimatablePair<Double, AnimatablePair<Double, Double>> {
    get { AnimatablePair(p, AnimatablePair(squeeze, reveal)) }
    set { p = newValue.first; squeeze = newValue.second.first; reveal = newValue.second.second }
  }
  func body(content: Content) -> some View {
    AssistLinkCard(look: look, p: p, squeeze: squeeze, reveal: reveal, m: m, act: act)
  }
}

struct AssistLinkRoot: View {
  @ObservedObject var m: AssistLinkModel
  let act: AssistLinkActions
  var body: some View {
    Color.clear
      .frame(width: CGFloat(AssistLinkGeo.panelW), height: CGFloat(AssistLinkGeo.panelH))
      .modifier(AssistLinkMorph(p: m.p, squeeze: m.squeeze, reveal: m.reveal, look: m.look, m: m, act: act))
  }
}

// MARK: - the window (never activates Master; key only when the card may take the keyboard)

final class AssistLinkPanel: NSPanel {
  var keyable = false
  override var canBecomeKey: Bool { keyable }
  override var canBecomeMain: Bool { false }
  override func cancelOperation(_ sender: Any?) { _ = AssistLink.shared.escape() }
  override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}

// MARK: - the controller

final class AssistLink {
  static let shared = AssistLink()
  let model = AssistLinkModel()
  private(set) var flow = AssistLinkFlow()
  var backend: AssistLinkBackend = AssistLinkLive()
  let test = ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil
  private var panel: AssistLinkPanel?
  /// The cleaned key, in memory only between the paste step and the pick (never written anywhere but the Keychain).
  private var pending: String?
  private var volume: Double = 0
  private var unlocked: () -> Bool = { false }
  /// A Master window that had the keyboard before (Settings inside the list): it gets it back.
  private var keyBack: (() -> Bool)?
  private var returnTo: pid_t = 0
  private var watcher: Timer?
  private var monitors: [Any] = []
  private var gen = 0
  /// The way back into the island is playing: the step is already hidden but the window and its monitors are still up.
  private var tearing = false
  private var islandFrom = AssistLinkBox(w: 200, h: 34, top: 17, bottom: 17)
  /// Step names only, for the log and the self test: never a key, never part of one.
  private(set) var log: [String] = []

  var isUp: Bool { flow.visible }
  var holdsKeyboard: Bool { panel?.isKeyWindow == true }

  private var act: AssistLinkActions {
    AssistLinkActions(submit: { [weak self] raw in self?.submitted(raw) },
                      useLogin: { [weak self] p in self?.event(.useLogin(p)) },
                      useKey: { [weak self] in self?.event(.useKey) },
                      pick: { [weak self] p in self?.event(.pick(p)) },
                      retry: { [weak self] in self?.event(.retry) },
                      close: { [weak self] in _ = self?.escape() })
  }

  /// From the Tab list's Connect (after the list went) or Settings' Link button. `keyBack`: hand the keyboard back to that Master window.
  func open(_ pick: AssistPick?, volume: Double, pageReduce: Bool = false, keyBack: (() -> Bool)? = nil, unlocked: @escaping () -> Bool) {
    guard AssistLinkRules.mayOpen(unlocked: unlocked(), protectedFront: Protected.front, privateHold: PrivateHold.shared.on,
                                  screenLocked: !test && AutoApprove.screenLocked()) else { note("not opened"); return }
    if flow.visible { if !test, !Protected.front { panel?.orderFrontRegardless() }; return }
    gen += 1
    self.unlocked = unlocked
    self.volume = volume
    self.keyBack = keyBack
    model.reduce = AssistLinkRules.reduce(systemReduce: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion, pageReduce: pageReduce, lowPower: LowPower.shared.on)
    place()
    event(.open(pick))
  }

  /// At once, no animation: 1Password or Signal came to the front, Private hold, the Mac or the vault locked.
  func close() { event(.blocked) }

  /// Esc from the field, the panel, Master's own key monitor or the keyboard tap. True when the card used it.
  func escape() -> Bool {
    guard flow.visible else { return false }
    event(.escape)
    return true
  }

  // MARK: the steps

  func submitted(_ raw: String) {
    let clean = AssistKey.clean(raw)
    let old = flow.step
    let fx = flow.send(.submit(raw))
    if fx.contains(.keepSecret) { pending = clean }
    apply(fx, from: old)
  }

  func event(_ e: AssistLinkFlow.Event) {
    let old = flow.step
    apply(flow.send(e), from: old)
  }

  private func apply(_ fx: [AssistLinkFlow.Effect], from old: AssistLinkStep) {
    if flow.step != old { note("step \(flow.step.rawValue)") }
    if flow.visible && flow.step != old { show(flow.step, kind: old == .hidden ? .open : .step) }
    let g = gen
    for e in fx {
      switch e {
      case .checkLogins:
        backend.checkLogins(each: { [weak self] p in
          guard let self, self.gen == g else { return }
          self.event(.oneFound(p))
        }) { [weak self] picks in
          guard let self, self.gen == g else { return }
          self.event(.checked(picks))
        }
        after(AssistLinkRules.checkWait) { [weak self] in self?.event(.checkSlow) }
      case .verifyLogin(let p):
        note("verify \(p.rawValue)")
        backend.verify(p) { [weak self] ok in
          guard let self, self.gen == g else { return }
          self.event(.verified(p, ok))
        }
      case .keepSecret:
        break   // submitted() keeps it, before this runs
      case .storeKey(let p):
        let k = pending
        pending = nil
        note("store \(p.rawValue)")
        guard let k else { DispatchQueue.main.async { [weak self] in if self?.gen == g { self?.event(.stored(p, false)) } }; continue }
        backend.store(p, key: k) { [weak self] ok in
          guard let self, self.gen == g else { return }
          self.event(.stored(p, ok))
        }
      case .clearSecret:
        pending = nil
        model.field?.stringValue = ""
      case .takeKeyboard: takeKeyboard()
      case .giveBackKeyboard: giveBack()
      case .collapse:
        tearing = true
        show(.hidden, kind: .close)
        let wait = model.reduce ? AssistLinkMotion.reduceFor + 0.05 : AssistLinkMotion.close.settle
        after(test ? 0 : wait) { [weak self] in self?.finishHide() }
      case .hideNow: if old != .hidden || tearing { finishHide() }   // the card, or its way back still on screen
      case .holdThenSettle: after(AssistLinkRules.doneHold) { [weak self] in self?.event(.settled) }
      case .cue(let c):
        cue(c)
        if c == .done {
          model.tick = 0
          if test { model.tick = 1 } else { after(0.12) { [weak self] in guard let m = self?.model else { return }; withAnimation(.easeOut(duration: m.reduce ? 0.15 : 0.38)) { m.tick = 1 } } }
        }
      case .shake:
        model.field?.stringValue = ""
        if !model.reduce && !test { withAnimation(.linear(duration: 0.36)) { model.shake += 1 } }
      }
    }
    if flow.step == .paste && old != .paste { model.focus += 1 }
  }

  // MARK: the morph

  /// Where the card grows from: the island's shape now (the notch, the pill, or the moved pill), else a small pill under the menu bar.
  private func place() {
    var look = AssistLinkLook()
    let island = test ? nil : Island.shared.shapeOnScreen()
    let screen = island.flatMap { box in NSScreen.screens.first { $0.frame.intersects(box) } } ?? NSScreen.main
    let sf = screen?.frame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
    let vf = screen?.visibleFrame ?? sf
    let pf = AssistLinkGeo.panelFrame(island: island.map { (Double($0.minX), Double($0.minY), Double($0.width), Double($0.height)) },
                                      screen: (Double(sf.minX), Double(sf.minY), Double(sf.width), Double(sf.height)), menuBottom: Double(vf.maxY))
    if let r = island {
      look.place = r.maxY >= sf.maxY - 1 ? .notch : pf.growsUp ? .movedUp : .pill
      look.notchH = look.place == .notch ? Double(Island.shared.model.geo.notchH) : 0
      islandFrom = AssistLinkGeo.islandBox(w: Double(r.width), h: Double(r.height), place: look.place)
    } else {
      look.place = .none
      islandFrom = AssistLinkBox(w: 200, h: 34, top: 17, bottom: 17)
    }
    look.growsUp = pf.growsUp
    look.dx = pf.dx
    look.from = islandFrom; look.to = islandFrom
    model.look = look
    model.p = 1; model.squeeze = 0; model.reveal = 0; model.tick = 0
    guard ensurePanel() else { return }
    panel?.setFrame(NSRect(x: pf.x, y: pf.y, width: AssistLinkGeo.panelW, height: AssistLinkGeo.panelH), display: false)
  }

  /// One morph from what shows now to `step`'s card (or back into the island). The frame at 0 is exactly the frame before.
  private func show(_ step: AssistLinkStep, kind: AssistLinkKind) {
    var look = model.look
    look.fromStep = kind == .open ? .hidden : look.toStep
    look.fromFlow = look.flow
    look.from = kind == .open ? islandFrom : look.to
    look.to = kind == .close ? (currentIslandBox() ?? islandFrom) : AssistLinkGeo.box(step, lineShown: !flow.line.isEmpty, place: look.place, notchH: look.notchH,
                                                                                    islandW: islandFrom.w)
    look.toStep = kind == .close ? .hidden : step
    look.flow = flow
    look.kind = kind
    var t = Transaction(); t.disablesAnimations = true
    withTransaction(t) {
      model.look = look
      model.p = 0
      if kind == .open { model.squeeze = 0; model.reveal = 0 }
    }
    if kind == .open, let p = panel, !Protected.front {
      p.alphaValue = 1
      p.orderFrontRegardless()
      watch(true)
    }
    if test || panel == nil { model.p = 1; model.reveal = 1; return }
    let m = model, g = gen
    DispatchQueue.main.async {
      guard self.gen == g else { return }
      if m.reduce { withAnimation(.easeInOut(duration: AssistLinkMotion.reduceFor)) { m.p = 1; m.reveal = 1 }; return }
      let s = kind == .open ? AssistLinkMotion.open : kind == .close ? AssistLinkMotion.close : AssistLinkMotion.step
      if kind == .open {
        withAnimation(.easeOut(duration: AssistLinkMotion.squeezeFor)) { m.squeeze = 1; m.reveal = 1 }
        self.after(AssistLinkMotion.squeezeFor) { withAnimation(.spring(response: s.response, dampingFraction: s.damping)) { m.p = 1; m.squeeze = 0 } }
      } else {
        withAnimation(.spring(response: s.response, dampingFraction: s.damping)) { m.p = 1 }
      }
    }
    pointer()
  }

  /// The island's shape now, for the way back (it may have changed while the card was up).
  private func currentIslandBox() -> AssistLinkBox? {
    guard !test, let r = Island.shared.shapeOnScreen(), let p = panel else { return nil }
    let place = model.look.place
    guard place != .none, abs(r.midX - (p.frame.midX + CGFloat(model.look.dx))) < 2 else { return nil }   // moved meanwhile: back to where it came from
    return AssistLinkGeo.islandBox(w: Double(r.width), h: Double(r.height), place: place)
  }

  private func finishHide() {
    gen += 1
    tearing = false
    pending = nil
    model.field?.stringValue = ""
    watch(false)
    panel?.keyable = false
    panel?.orderOut(nil)
    var t = Transaction(); t.disablesAnimations = true
    withTransaction(t) { model.look = AssistLinkLook(); model.p = 1; model.squeeze = 0; model.reveal = 0; model.shake = 0; model.tick = 0; model.hover = nil }
    keyBack = nil
    note("hidden")
  }

  // MARK: the keyboard

  private func takeKeyboard() {
    guard let p = panel, p.isVisible, AssistLinkRules.mayTakeKeyboard(openedByClick: true, protectedFront: Protected.front, test: test) else { return }
    if returnTo == 0 {
      let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
      returnTo = pid == ProcessInfo.processInfo.processIdentifier ? 0 : pid
    }
    p.keyable = true
    p.makeKey()
  }
  /// The keyboard goes back: to the Master window it came from (Settings in the list), else to the app that was in front.
  private func giveBack() {
    defer { returnTo = 0 }
    guard let p = panel else { return }
    let was = p.isKeyWindow
    p.keyable = false
    if was { p.resignKey() }
    guard was, !Protected.front else { return }
    if keyBack?() == true { return }
    if returnTo > 0, let app = NSRunningApplication(processIdentifier: returnTo), !Protected.matches(app),
       NSWorkspace.shared.frontmostApplication?.processIdentifier == returnTo { app.activate(options: []) }
  }

  // MARK: the window, the pointer, Esc in any app, 1Password and Signal

  private func ensurePanel() -> Bool {
    if panel != nil { return true }
    guard !test, NSScreen.main != nil else { return false }
    let p = AssistLinkPanel(contentRect: NSRect(x: 0, y: 0, width: AssistLinkGeo.panelW, height: AssistLinkGeo.panelH),
                            styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isOpaque = false
    p.backgroundColor = .clear
    p.hasShadow = false
    p.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 5)   // above the island, the Tab list and the assistant's card
    p.hidesOnDeactivate = false
    p.isReleasedWhenClosed = false
    p.collectionBehavior = IslandPlace.spaces
    p.ignoresMouseEvents = true
    p.setAccessibilityLabel(AssistLinkWords.cardLabel)
    let host = IslandHost(rootView: AssistLinkRoot(m: model, act: act))
    host.frame = NSRect(x: 0, y: 0, width: AssistLinkGeo.panelW, height: AssistLinkGeo.panelH)
    p.contentView = host
    panel = p
    return true
  }

  private func watch(_ on: Bool) {
    if on && watcher == nil {
      let t = Timer(timeInterval: 0.5, repeats: true) { [weak self] _ in
        guard let self, self.flow.visible || self.tearing else { return }
        if !self.unlocked() || Protected.front || PrivateHold.shared.on || AutoApprove.screenLocked() { self.close() }
      }
      t.tolerance = 0.1
      RunLoop.main.add(t, forMode: .common)
      watcher = t
      startMonitors()
    } else if !on {
      watcher?.invalidate(); watcher = nil
      monitors.forEach { NSEvent.removeMonitor($0) }; monitors = []
    }
  }
  private func startMonitors() {
    guard monitors.isEmpty, !Protected.front, !test else { return }
    if let m = NSEvent.addGlobalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged], handler: { [weak self] _ in self?.pointer() }) { monitors.append(m) }
    if let m = NSEvent.addLocalMonitorForEvents(matching: [.mouseMoved], handler: { [weak self] e in self?.pointer(); return e }) { monitors.append(m) }
    // Esc while another app has the keyboard (the card gave it back on the done step): only Esc is looked at, never kept.
    // Master 1.88: 1Password or Signal in front is checked first, so a key typed there is never looked at, not even its code.
    if let m = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown], handler: { [weak self] e in
      guard !Protected.front, e.keyCode == 53 else { return }
      _ = self?.escape()
    }) { monitors.append(m) }
  }
  /// Clicks pass through everywhere except on the card itself.
  private func pointer() {
    guard let p = panel, p.isVisible else { return }
    let r = AssistLinkGeo.rect(model.look.to, dx: model.look.dx, growsUp: model.look.growsUp)
    let card = NSRect(x: p.frame.minX + CGFloat(r.x), y: p.frame.maxY - CGFloat(r.y + r.h), width: CGFloat(r.w), height: CGFloat(r.h))
    let over = flow.visible && card.contains(NSEvent.mouseLocation)
    if p.ignoresMouseEvents == over { p.ignoresMouseEvents = !over }
  }

  private func cue(_ c: AssistLinkCue) {
    guard !test, volume > 0, !Protected.front, !PrivateHold.shared.on, !DND.shared.mutes("sounds") else { return }
    switch c {
    case .open: Sfx.shared.play("hatch-bloop", volume: volume)
    case .done: Sfx.shared.play("hatch-chime", volume: volume)
    case .error: break
    }
  }

  private func after(_ s: Double, _ f: @escaping () -> Void) {
    let g = gen
    DispatchQueue.main.asyncAfter(deadline: .now() + s) { [weak self] in if self?.gen == g { f() } }
  }
  private func note(_ s: String) {
    log.append(s)
    if !test { masterLog("Master link: \(s)") }
  }

  // MARK: self test access (AssistLinkSelfTest.swift)

  var testPending: Bool { pending != nil }
  var testTearing: Bool { tearing }
  func testReset() { finishHide(); flow = AssistLinkFlow(); log = [] }
}

// The three dots of a check under way (they were the Settings assistant's; its card is gone).
struct AssistDots: View {
  var slow: Bool
  var body: some View {
    TimelineView(.animation) { t in
      let now = t.date.timeIntervalSinceReferenceDate
      HStack(spacing: 5) {
        ForEach(0..<3, id: \.self) { i in
          let ph = (now * (slow ? 0.6 : 1.5) - Double(i) * 0.18).truncatingRemainder(dividingBy: 1)
          let v = 0.5 + 0.5 * sin(ph * 2 * .pi)
          Circle().fill(Color.white).frame(width: 6, height: 6)
            .opacity(0.35 + 0.65 * v)
            .offset(y: slow ? 0 : CGFloat(-3 * v))
        }
      }
    }
  }
}
