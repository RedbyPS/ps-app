import AppKit

// The Dynamic Orb's dark menus (the developer's Q8, 1.88 orbfix): the circle's menu and a chat's menu as the approved prototype draws
// them (OrbitMenuView.swift), in place of the Mac's own menus. One small panel at a time, opened beside the click.
// The keyboard: the first item has it as it opens; up and down, Tab, Return, Enter, Space and Escape work as in a menu.
// VoiceOver reads it as a menu of menu items. A click anywhere else closes it (and goes on to where it was aimed).
// 1Password and Signal: it never opens while either is in front, closes at once when one comes to the front, never takes
// the keyboard then (canBecomeKey), and its Escape monitor looks at Protected.front before anything else. It never
// activates Master. Closed, it is ordered out and tucked to 1x1 (ScreenGuard, Mission Control).

final class OrbMenuPanel: NSPanel {
  override var canBecomeKey: Bool { !Protected.front }
  override var canBecomeMain: Bool { false }
  override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}

final class OrbMenu {
  static let shared = OrbMenu()
  private var panel: OrbMenuPanel?
  private let view = OrbMenuView(frame: NSRect(x: 0, y: 0, width: OrbMenus.minW, height: 100))
  private(set) var isOpen = false
  private var monitors: [Any] = []
  private var pick: ((String) -> Void)?
  /// Where the last menu was opened (screen points) and on which screen: History's Back opens the circle's menu there again.
  private(set) var lastAt = CGPoint.zero
  private(set) var lastScreen: NSScreen?
  private let test = IS_TEST_COPY

  private init() {
    view.mayKey = { !Protected.front }
    view.onPick = { [weak self] id in self?.chose(id) }
    view.onClose = { [weak self] in self?.close() }
  }

  /// Opens these lines beside `p` (screen points). `swap`: it comes in the place of History (Back), sliding in.
  func open(_ lines: [OrbMenuLine], at p: CGPoint, screen: NSScreen?, swap: Bool = false, sound: (() -> Void)? = nil, pick: @escaping (String) -> Void) {
    guard !Protected.front, !test || OrbitTest.on, let s = screen ?? NSScreen.main else { return }
    if isOpen { close(animated: false) }
    isOpen = true
    lastAt = p; lastScreen = s
    self.pick = pick
    let size = OrbMenuArt.size(lines)
    let place = OrbMenus.place(at: p, size: size, area: s.visibleFrame)
    let w = panel ?? {
      let w = OrbMenuPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
      w.isOpaque = false; w.backgroundColor = .clear; w.hasShadow = true
      w.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 2)
      w.hidesOnDeactivate = false; w.isReleasedWhenClosed = false
      w.collectionBehavior = IslandPlace.spaces
      w.contentView = view
      panel = w
      return w
    }()
    w.setFrame(place.frame, display: false)
    view.frame = NSRect(origin: .zero, size: size)
    view.animates = !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    view.set(lines, focusFirst: true)
    view.setAccessibilityLabel(lines.first?.title)
    w.alphaValue = 1
    w.orderFrontRegardless()
    if !test { w.makeKey() }                                 // the keyboard, without Master coming to the front (never a test copy's)
    w.makeFirstResponder(view)
    view.appear(fromRight: place.fromRight, fromTop: place.fromTop, swap: swap)
    if !swap { sound?() }                                    // the prototype's soft click as a menu opens
    DispatchQueue.main.asyncAfter(deadline: .now() + OrbMenus.grow + 0.02) { [weak self] in if self?.isOpen == true { self?.panel?.invalidateShadow() } }
    startMonitors()
    NSAccessibility.post(element: view, notification: .created)
  }
  /// The self test: its window and its lines.
  var testWindow: NSWindow? { panel }
  var testLines: [OrbMenuLine] { view.lines }
  /// The frame it has on screen now (History takes its place).
  var frame: NSRect? { isOpen ? panel?.frame : nil }

  private func chose(_ id: String) {
    guard isOpen, !Protected.front else { close(animated: false); return }
    let f = pick
    // History swaps in where the menu was: no fade out first
    close(animated: id != "history")
    f?(id)
  }

  /// Fades out (0.12 s), then ordered out and tucked to one point.
  func close(animated: Bool = true) {
    guard isOpen else { return }
    isOpen = false
    pick = nil
    stopMonitors()
    guard let w = panel else { return }
    if w.isKeyWindow { w.resignKey() }
    let gone = { [weak self] in
      guard let self, !self.isOpen, let w = self.panel else { return }
      w.orderOut(nil)
      w.setFrame(NSRect(x: w.frame.minX, y: w.frame.maxY - 1, width: 1, height: 1), display: false)
    }
    if animated && !Protected.front { view.disappear(gone) } else { gone() }
  }
  /// 1Password or Signal came to the front: gone at once.
  func protectedChanged() { if Protected.front { close(animated: false) } }

  // MARK: Escape from anywhere, a click anywhere else

  private func startMonitors() {
    stopMonitors()
    let down: NSEvent.EventTypeMask = [.leftMouseDown, .rightMouseDown, .otherMouseDown]
    if !test {   // a test copy never watches the real keyboard or mouse of other apps
      if let g = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown], handler: { [weak self] e in
        guard !Protected.front else { return }
        if e.keyCode == 53 { DispatchQueue.main.async { self?.close() } }                     // Escape while another app has the keys
      }) { monitors.append(g) }
      if let g = NSEvent.addGlobalMonitorForEvents(matching: down, handler: { [weak self] _ in
        guard !Protected.front else { return }
        DispatchQueue.main.async { self?.close() }                                            // a click in another app
      }) { monitors.append(g) }
    }
    if let l = NSEvent.addLocalMonitorForEvents(matching: down, handler: { [weak self] e in
      guard !Protected.front else { return e }
      if let self, self.isOpen, e.window !== self.panel { self.close() }                      // a click in another Master window
      return e
    }) { monitors.append(l) }
  }
  private func stopMonitors() { monitors.forEach(NSEvent.removeMonitor); monitors = [] }
}
