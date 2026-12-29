import AppKit

// The Dynamic Orb's History panel (right click the circle, History; contract O9): the chats that were closed, newest first,
// with a search field on top. Typing filters as you type: after 120 ms of rest the feed searches chat names, folder names and
// the words of the chats themselves (OrbitFeed.search, on its own queue, cancelled by the next key), and the hits come in as
// they are found, each with the line that holds the words. A click on a row, or Return on the first, reopens that chat.
//
// Privacy: this panel is the ONE place any of a chat's words are shown, and only back to the person who typed them, in this
// panel. Nothing found is kept: the rows and their snippets live in memory only while the panel is open and are dropped the
// moment it closes; nothing is written, logged, synced or sent.
// 1Password and Signal: it never opens while either is in front and closes at once when one comes to the front; its key
// monitor looks at Protected.front before anything else. It is the only Dynamic Orb surface that takes the keyboard, as a
// panel that never activates Master, and only while it is open; Escape or a click anywhere else closes it. Once closed it is
// ordered out and tucked to 1x1 (ScreenGuard, Mission Control).

final class OrbHistoryPanel: NSPanel {
  override var canBecomeKey: Bool { !Protected.front }
  override var canBecomeMain: Bool { false }
  override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}

final class OrbitHistory {
  static let shared = OrbitHistory()
  private var panel: OrbHistoryPanel?
  private let view = OrbHistoryView(frame: NSRect(x: 0, y: 0, width: OrbHistory.width, height: 120))
  private(set) var isOpen = false
  private var monitors: [Any] = []
  private var token: OrbSearchToken?
  private var debounce: DispatchWorkItem?
  private var query = ""
  /// The hits of the search that is running, in the order they are shown (dropped on close).
  private var found: [OrbHistoryRow] = []
  private var anchor = CGPoint.zero
  private var topY: CGFloat = 0
  private var screenFrame = CGRect.zero
  private let test = IS_TEST_COPY

  private init() {
    view.onQuery = { [weak self] q in self?.typed(q) }
    view.onPick = { [weak self] id in self?.pick(id) }
    view.onResize = { [weak self] h, animated in self?.resize(list: h, animated: animated) }
    view.onBack = { [weak self] in self?.goBack() }
  }
  /// Q8 (1.88 orbfix): what Back does (the circle's menu again, where History was opened from).
  private var backTo: (() -> Void)?
  private func goBack() {
    guard isOpen, !Protected.front else { return }
    let b = backTo
    close()
    b?()
  }

  // MARK: rows

  private static let clock: DateFormatter = { let f = DateFormatter(); f.dateFormat = "HH:mm"; return f }()
  private static let day: DateFormatter = { let f = DateFormatter(); f.dateFormat = "d MMM"; return f }()
  /// The rows of History itself (closed chats, newest first): names and states only.
  /// `launch`: a click on the row starts it again in the CLI (Launch in CLI, the developer's 1.88 orbfix addition): its badge says so.
  static func rows(_ history: [OrbChat], query: String = "", now: Date = Date(), agent: (String) -> String, app: (String) -> String, launch: (String) -> Bool = { _ in false }) -> [OrbHistoryRow] {
    history.compactMap { c in
      guard OrbHistory.matches(title: c.title, q: query) else { return nil }
      let a = app(c.id)
      return OrbHistoryRow(id: c.id, title: c.title, sub: OrbWords.closedAt(agent(c.id), clock.string(from: c.updated)), badge: launch(c.id) ? OrbWords.launchInCLI : a == "Orca" ? nil : a, snippet: nil,
                           titleHits: OrbHistory.hits(in: c.title, of: query), ago: OrbWords.ago(now.timeIntervalSince(c.updated)), tone: Orbit.tone(c.state) ?? .done)
    }
  }
  /// One hit of a search as a row: the line that holds the words, with where they are.
  static func row(_ h: OrbHit, query: String, now: Date = Date(), agent: (String) -> String, app: (String) -> String) -> OrbHistoryRow {
    var snippetHits: [(Int, Int)] = []
    if let s = h.snippet {
      if let r = h.range, r.lowerBound >= s.startIndex, r.upperBound <= s.endIndex { snippetHits = [(s.distance(from: s.startIndex, to: r.lowerBound), s.distance(from: r.lowerBound, to: r.upperBound))] }
      else { snippetHits = OrbHistory.hits(in: s, of: query) }
    }
    let old = now.timeIntervalSince(h.when) > 20 * 3600
    let a = app(h.id), where_ = h.folder.map { " · \($0)" } ?? ""
    return OrbHistoryRow(id: h.id, title: h.title, sub: OrbWords.closedAt(agent(h.id), old ? day.string(from: h.when) : clock.string(from: h.when)) + where_, badge: h.resumable && (h.source == .claude || h.source == .codex) ? OrbWords.launchInCLI : a == "Orca" ? nil : a,
                         snippet: h.snippet, titleHits: OrbHistory.hits(in: h.title, of: query), snippetHits: snippetHits, ago: OrbWords.ago(now.timeIntervalSince(h.when)), tone: .done)
  }

  // MARK: open and close

  /// Opens beside the circle (`near`, screen points) and takes the keyboard for its search field. `menuAt`: it comes in
  /// the place of the circle's dark menu opened at that point (Q8: the prototype's swap), and `back` is what Back does.
  func open(near c: CGPoint, radius: CGFloat, screen: NSScreen?, colours: [OrbTone: String], menuAt: CGPoint? = nil, back: (() -> Void)? = nil) {
    guard !Protected.front, !test || OrbitTest.on, let s = screen ?? NSScreen.main else { return }
    if isOpen { close() }
    isOpen = true
    anchor = c; screenFrame = s.visibleFrame
    view.look = OrbHistoryLook(colours: colours)
    view.animates = !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    let p = panel ?? {
      let p = OrbHistoryPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
      p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = true
      p.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 2)
      p.hidesOnDeactivate = false; p.isReleasedWhenClosed = false
      p.collectionBehavior = IslandPlace.spaces
      p.setAccessibilityLabel(OrbWords.historyTitle)
      p.contentView = view
      panel = p
      return p
    }()
    query = ""; found = []
    view.clear()
    // beside the circle, on the side with room, kept on the screen; the list grows downwards from there
    backTo = back
    let w = OrbHistory.width, full = OrbHistoryView.height(list: OrbHistory.maxListHeight)
    var x = c.x + radius + 8
    if x + w > screenFrame.maxX - 8 { x = c.x - radius - 8 - w }
    x = min(max(x, screenFrame.minX + 8), screenFrame.maxX - 8 - w)
    topY = min(max(c.y + 60, screenFrame.minY + 8 + full), screenFrame.maxY - 8)
    if let m = menuAt {
      // where the menu was, placed again for History's size (the prototype's openMenuPlace)
      let f = OrbMenus.place(at: m, size: CGSize(width: w, height: full), area: screenFrame).frame
      x = f.minX; topY = f.maxY
    }
    let h0 = OrbHistoryView.height(list: 0)
    p.setFrame(NSRect(x: x, y: topY - h0, width: w, height: h0), display: false)
    view.frame = NSRect(x: 0, y: 0, width: w, height: h0)
    view.layoutSubtreeIfNeeded()
    view.set(OrbitHistory.rows(OrbitFeed.shared.history, agent: OrbitFeed.shared.agentName(for:), app: OrbitFeed.shared.appName(for:), launch: OrbitFeed.shared.launchesInCLI), query: "", first: true)
    p.alphaValue = 0
    p.orderFrontRegardless()
    if !test { p.makeKey() }                                 // the keyboard, without Master coming to the front (never a test copy's)
    p.makeFirstResponder(view.field)
    NSAnimationContext.runAnimationGroup { c in c.duration = menuAt == nil ? 0.12 : OrbMenus.swap; p.animator().alphaValue = 1 }
    startMonitors()
    masterLog("Master orb: History open")
  }

  /// The self test: its window, the rows it shows, the Back button, and typing into the search field (the field's own
  /// change handler, as a key typed there calls it; a test copy never takes the keyboard).
  var testWindow: NSWindow? { panel }
  var testRows: [OrbHistoryRow] { view.rows }
  var testBack: NSView { view.back }
  func testType(_ q: String) { view.field.stringValue = q; view.onQuery?(q) }

  /// At once: the search stops, everything found is dropped, the window is ordered out and tucked to one point.
  func close() {
    guard isOpen else { return }
    isOpen = false
    debounce?.cancel(); debounce = nil
    token?.cancel(); token = nil
    stopMonitors()
    query = ""; found = []
    backTo = nil
    view.clear()                                             // the snippets are gone with the panel
    guard let p = panel else { return }
    if p.isKeyWindow { p.resignKey() }
    p.orderOut(nil)
    p.setFrame(NSRect(x: p.frame.minX, y: p.frame.maxY - 1, width: 1, height: 1), display: false)
  }
  /// 1Password or Signal came to the front: gone at once.
  func protectedChanged() { if Protected.front { close() } }

  private func resize(list h: CGFloat, animated: Bool) {
    guard let p = panel, isOpen else { return }
    let total = OrbHistoryView.height(list: h)
    let f = NSRect(x: p.frame.minX, y: topY - total, width: OrbHistory.width, height: total)
    if animated {
      NSAnimationContext.runAnimationGroup { c in c.duration = OrbHistory.grow; c.timingFunction = CAMediaTimingFunction(controlPoints: 0.3, 1.15, 0.5, 1); p.animator().setFrame(f, display: true) }
    } else { p.setFrame(f, display: true) }
  }

  // MARK: typing and searching

  private func typed(_ q: String) {
    guard isOpen, !Protected.front else { close(); return }
    debounce?.cancel()
    token?.cancel(); token = nil                             // each key stops the search before it
    let w = DispatchWorkItem { [weak self] in self?.search(q) }
    debounce = w
    DispatchQueue.main.asyncAfter(deadline: .now() + OrbHistory.debounce, execute: w)
  }
  private func search(_ q: String) {
    guard isOpen, !Protected.front else { return }
    query = q; found = []
    let feed = OrbitFeed.shared
    let own = OrbitHistory.rows(feed.history, query: q, agent: feed.agentName(for:), app: feed.appName(for:), launch: feed.launchesInCLI)
    view.set(own, query: q)
    guard !q.isEmpty else { return }
    found = own
    // the words inside the chats: read by the feed on its own queue, a batch at a time, only for this panel
    token = feed.search(q) { [weak self] hits in
      DispatchQueue.main.async {
        guard let self, self.isOpen, self.query == q, !Protected.front else { return }
        for h in hits {
          let r = OrbitHistory.row(h, query: q, agent: feed.agentName(for:), app: feed.appName(for:))
          if let i = self.found.firstIndex(where: { $0.id == r.id }) { if self.found[i].snippet == nil { var m = r; m.sub = self.found[i].sub; m.tone = self.found[i].tone; self.found[i] = m } }
          else { self.found.append(r) }
        }
        self.view.set(self.found, query: q)
      }
    }
  }
  private func pick(_ id: String) {
    guard isOpen, !Protected.front else { return }
    close()
    OrbitFeed.shared.reopen(id)                              // on the feed's own queue; its note says where it opened
  }

  // MARK: Escape, Return, a click anywhere else

  private func startMonitors() {
    stopMonitors()
    if let l = NSEvent.addLocalMonitorForEvents(matching: [.keyDown], handler: { [weak self] e in
      guard !Protected.front else { self?.close(); return e }
      guard let self, self.isOpen, e.window === self.panel else { return e }
      if e.keyCode == 53 { self.close(); return nil }                                         // Escape
      if e.keyCode == 36 || e.keyCode == 76 { if let id = self.view.firstRow { self.pick(id) }; return nil }   // Return, Enter
      return e
    }) { monitors.append(l) }
    let down: NSEvent.EventTypeMask = [.leftMouseDown, .rightMouseDown, .otherMouseDown]
    if !test, let g = NSEvent.addGlobalMonitorForEvents(matching: down, handler: { [weak self] _ in   // never in a test copy
      guard !Protected.front else { return }
      DispatchQueue.main.async { self?.close() }                                              // a click in another app
    }) { monitors.append(g) }
    if let l = NSEvent.addLocalMonitorForEvents(matching: down, handler: { [weak self] e in
      guard !Protected.front else { return e }
      if let self, self.isOpen, e.window !== self.panel { self.close() }                      // a click in another Master window
      return e
    }) { monitors.append(l) }
  }
  private func stopMonitors() { monitors.forEach(NSEvent.removeMonitor); monitors = [] }
}
