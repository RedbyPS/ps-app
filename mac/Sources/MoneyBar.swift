import Cocoa
import ApplicationServices

// The converter at the search bar, the part that touches macOS. The rules are in MoneyCore.swift. Behind one switch, Features
// "spotlight-money": off, this file does nothing at all (no timer, no reading, no request, no key looked at).
//
// How it knows that Spotlight is open, however he opened it: the keyboard tap says THAT a key went down (never which), then one look at
// Spotlight's own windows (SpotlightSystem.visible, as the Tab list does). While it is open its field is read about thirty times a second
// through Accessibility, which Master has. The tap itself is never used to read text.
enum SpotlightField {
  private static var element: AXUIElement?
  private(set) static var bar: CGRect?   // the search bar, as Accessibility has it: from the top left of the first screen
  static func forget() { element = nil; bar = nil }

  static func read() -> MoneyField {
    guard AXIsProcessTrusted() else { return .unreadable("no Accessibility permission") }   // this call never asks for it
    guard let pid = NSRunningApplication.runningApplications(withBundleIdentifier: SpotlightSystem.bundleID).first?.processIdentifier else { return .unreadable("Spotlight is not running") }
    if let e = element { if let t = text(e) { return .text(t) }; element = nil }
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 0.1)
    guard let e = focused(app) ?? search(app) else { return .unreadable("no text field found") }
    AXUIElementSetMessagingTimeout(e, 0.1)
    guard let t = text(e) else { return .unreadable("the field gives no text") }
    element = e; bar = place(e); return .text(t)
  }
  private static func get(_ e: AXUIElement, _ k: String) -> CFTypeRef? { var v: CFTypeRef?; return AXUIElementCopyAttributeValue(e, k as CFString, &v) == .success ? v : nil }
  private static func isField(_ e: AXUIElement) -> Bool {
    guard let r = get(e, kAXRoleAttribute) as? String, [kAXTextFieldRole, kAXTextAreaRole, kAXComboBoxRole].contains(r) else { return false }
    return get(e, kAXSubroleAttribute) as? String != kAXSecureTextFieldSubrole
  }
  private static func text(_ e: AXUIElement) -> String? { get(e, kAXValueAttribute) as? String }
  private static func element(_ v: CFTypeRef?) -> AXUIElement? { guard let v, CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }; let e = v as! AXUIElement; AXUIElementSetMessagingTimeout(e, 0.1); return e }
  private static func focused(_ app: AXUIElement) -> AXUIElement? { element(get(app, kAXFocusedUIElementAttribute)).flatMap { isField($0) ? $0 : nil } }
  /// Not told which has the focus: the first text field in Spotlight's own window. A short walk with an end, in number and in time: every
  /// element has its own patience, six seconds unless it is told otherwise.
  private static func search(_ app: AXUIElement) -> AXUIElement? {
    var list = (get(app, kAXWindowsAttribute) as? [AXUIElement]) ?? [], seen = 0
    let end = ProcessInfo.processInfo.systemUptime + 0.2
    while !list.isEmpty, seen < 60, ProcessInfo.processInfo.systemUptime < end { let e = list.removeFirst(); seen += 1; AXUIElementSetMessagingTimeout(e, 0.05); if isField(e) { return e }; list += ((get(e, kAXChildrenAttribute) as? [AXUIElement]) ?? []).prefix(12) }
    return nil
  }
  private static func frame(_ e: AXUIElement) -> CGRect? {
    guard let p = get(e, kAXPositionAttribute), let s = get(e, kAXSizeAttribute), CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
    var o = CGPoint.zero, z = CGSize.zero
    return AXValueGetValue(p as! AXValue, .cgPoint, &o) && AXValueGetValue(s as! AXValue, .cgSize, &z) && z.width > 10 ? CGRect(origin: o, size: z) : nil
  }
  /// The bar around the field: its window when that begins close above the field, else the field with a little air.
  private static func place(_ e: AXUIElement) -> CGRect? {
    guard let f = frame(e) else { return nil }
    if let w = element(get(e, kAXWindowAttribute)).flatMap(frame), w.contains(CGPoint(x: f.midX, y: f.midY)), f.minY - w.minY <= 44 { return CGRect(x: w.minX, y: w.minY, width: w.width, height: f.maxY - w.minY + (f.minY - w.minY)) }
    return f.insetBy(dx: -44, dy: -16)
  }
}

final class MoneyBar {
  static let shared = MoneyBar(), feature = "spotlight-money"
  private static let returnKeys: Set<Int64> = [36, 76]
  // The tap's thread: plain values under a lock of their own, never held while anything else is waited for.
  private static let mu = NSLock()
  private static var on = false, keys = MoneyKeys(), ours: MoneySheet?
  private static let news: DispatchSourceUserDataOr = { let s = DispatchSource.makeUserDataOrSource(queue: MoneyBar.shared.q); s.setEventHandler { MoneyBar.shared.keyWentDown() }; s.resume(); return s }()

  let q = DispatchQueue(label: "ps.money", qos: .userInteractive)
  private var watch: MoneyWatch?, reader: MoneyReader?, fetch: MoneyFetch?, started = false, timer: DispatchSourceTimer?
  private var turn = false, last: [String: String] = [:], mine: [String] = []
  private var panel: NSPanel?, view: MoneySheetView?

  /// Main thread, at launch. A test copy never starts it.
  func start(test: Bool) {
    guard !test, !started else { return }
    started = true; Features.observers.append { [weak self] in self?.apply() }; apply()
  }
  private func apply() {
    let want = Features.on(Self.feature)
    Self.mu.lock(); let was = Self.on; Self.mu.unlock()
    guard want != was else { return }
    if want { _ = Self.news }
    q.async { [self] in want ? turnOn() : turnOff() }
  }
  /// The person's own currencies, from the page (Settings). Kept, so they are there on the next start before the page is.
  func setMine(_ v: Any?) {
    guard let list = MoneyKeys.clean(v) else { return }
    UserDefaults.standard.set(list, forKey: "money.mine"); q.async { [self] in mine = list }
  }
  private func turnOn() {
    if watch == nil {
      func file(_ n: String, _ e: String) -> Data? { Bundle.main.url(forResource: n, withExtension: e).flatMap { try? Data(contentsOf: $0) } }
      guard let js = file("money", "js"), let r = MoneyReader(script: String(decoding: js, as: UTF8.self)), let raw = file("money-rates", "json"), let given = try? JSONDecoder().decode(MoneyTable.self, from: raw), MoneyFetch.whole(given) else { masterLog("Master money: this build has no converter in it"); return }
      let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("PS/money", isDirectory: true)
      let f = MoneyFetch(file: dir.appendingPathComponent("rates.json"), given: given, queue: q)
      guard r.rates(f.table) else { masterLog("Master money: the table of rates cannot be read"); return }
      reader = r; fetch = f
      let d = UserDefaults.standard; last = d.dictionary(forKey: "money.last") as? [String: String] ?? [:]; mine = MoneyKeys.clean(d.stringArray(forKey: "money.mine")) ?? ["USD", "GBP", "EUR"]
      watch = MoneyWatch(.init(shut: { Protected.closure.value || !Self.isOn }, visible: SpotlightSystem.visible, field: SpotlightField.read,
                               read: { [unowned self] t in self.read(t) }, show: { [unowned self] s in self.show(s) }, say: { masterLog("Master money: \($0)") }))
    }
    Self.mu.lock(); Self.on = true; Self.mu.unlock()
    let t = DispatchSource.makeTimerSource(queue: q); t.schedule(deadline: .now() + 20, repeating: 1800, leeway: .seconds(300)); t.setEventHandler { [weak self] in self?.refresh() }; t.resume(); timer = t
  }
  private func turnOff() {
    Self.mu.lock(); Self.on = false; Self.mu.unlock()
    timer?.cancel(); timer = nil; _ = watch?.look(at: Self.now)   // shut: the sheet goes, nothing is read again
  }
  private static var isOn: Bool { mu.lock(); defer { mu.unlock() }; return on }
  private static var now: Double { ProcessInfo.processInfo.systemUptime }
  private func refresh() {
    let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"
    fetch?.refresh(now: Date().timeIntervalSince1970, today: f.string(from: Date())) { [weak self] new in
      guard let self, let t = self.fetch?.table else { return }
      if new { _ = self.reader?.rates(t); masterLog("Master money: new table of rates, \(t.gel.count) currencies, \(t.sources[0].date)") } else { masterLog("Master money: no good new table, the one from \(t.sources[0].date) stays") }
    }
  }

  // ---------- the queue ----------
  private func keyWentDown() { if let after = watch?.key(at: Self.now) { next(after) } }
  private func next(_ after: Double) { q.asyncAfter(deadline: .now() + after) { [weak self] in guard let self, let w = self.watch else { return }; let more = w.look(at: Self.now); if w.sheet != nil, let saw = w.sawAt { Self.mu.lock(); Self.keys.seen(at: saw); Self.mu.unlock() }; if let more { self.next(more) } else { SpotlightField.forget(); self.turn = false } } }
  private func read(_ text: String) -> MoneySheet? {
    let s = reader?.read(text, mine: mine, last: last, turn: turn)
    if s?.other == nil { turn = false }
    return s
  }
  private func show(_ s: MoneySheet?) {
    let bar = SpotlightField.bar
    DispatchQueue.main.async { [weak self] in self?.draw(s, bar: bar) }
  }
  private func act(_ a: MoneyKeys.Act, key: CGEvent?, at pressed: Double) {
    switch a {
    case .walk(let i): DispatchQueue.main.async { [weak self] in self?.view?.walk(to: i) }
    case .turn: q.async { [self] in guard let s = watch?.sheet else { return }; if let k = s.keep?.split(separator: "="), k.count == 2, !turn { last[String(k[0])] = String(k[1]); UserDefaults.standard.set(last, forKey: "money.last") } else { turn.toggle() }; _ = watch?.confirm() }
    case .copy: q.async { [self] in
      // Read once more: a key typed just before Return counts. No money any more: Return is Spotlight's, it gets it back.
      Self.mu.lock(); let i = Self.keys.index; Self.mu.unlock()
      guard let s = watch?.confirm(), i < s.rows.count else {
        if watch?.mayGiveBack(pressed: pressed, now: Self.now) == true { TabWatch.shared.giveBack(key, to: SpotlightSystem.bundleID) }
        return
      }
      let t = s.rows[i].copy
      DispatchQueue.main.async { [weak self] in guard !Protected.front else { return }; let p = NSPasteboard.general; p.clearContents(); p.setString(t, forType: .string); self?.view?.copied() }
    }
    }
  }

  // ---------- the tap's thread ----------
  /// The watchdog lets every key pass because the main thread hangs (TabWatch.mainStuck): nothing is held by us after that.
  static func passed() { mu.lock(); keys.forget(); mu.unlock() }
  /// TabWatch.handle asks this first for every key. True: the key is ours. Off or no sheet: one lock and a look at two values.
  static func takes(_ type: CGEventType, _ e: CGEvent) -> Bool {
    guard type == .keyDown || type == .keyUp else { return false }
    mu.lock(); defer { mu.unlock() }
    guard on, e.getIntegerValueField(.eventSourceUserData) != MAGIC else { return false }
    if type == .keyDown { news.or(data: 1) }
    let r = keys.key(down: type == .keyDown, code: e.getIntegerValueField(.keyboardEventKeycode), plain: e.flags.intersection([.maskCommand, .maskControl, .maskAlternate, .maskShift]).isEmpty, repeating: e.getIntegerValueField(.keyboardEventAutorepeat) != 0, now: now)
    if let a = r.act { shared.act(a, key: a == .copy ? e.copy() : nil, at: now) }
    return r.take
  }

  // ---------- the main thread ----------
  private func draw(_ s: MoneySheet?, bar: CGRect?) {
    guard let s, !Protected.front, let bar, let top = NSScreen.screens.first?.frame.maxY else { gone(); return }
    let b = CGRect(x: bar.minX, y: top - bar.maxY, width: bar.width, height: bar.height)   // from the top left to AppKit's bottom left
    guard let screen = NSScreen.screens.first(where: { $0.frame.contains(CGPoint(x: b.midX, y: b.midY)) }), let fit = MoneyPlace.fit(bar: b, screen: screen.visibleFrame, rows: s.rows.count) else { gone(); return }
    let p = panel ?? make(); panel = p
    // The window is as tall as it can get here, so a row more or less never moves it. It takes no clicks.
    let f = CGRect(x: fit.frame.minX, y: fit.frame.minY, width: fit.frame.width, height: MoneyPlace.fit(bar: b, screen: screen.visibleFrame, rows: 4)?.frame.height ?? fit.frame.height)
    if p.frame != f { p.setFrame(f, display: false) }
    view?.calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    Self.mu.lock(); Self.keys.show(s, rows: fit.rows, same: s.sameAs(Self.ours)); Self.ours = s; let i = Self.keys.index; Self.mu.unlock()
    if !p.isVisible { p.orderFrontRegardless() }
    view?.show(s, rows: fit.rows, pick: i)
  }
  private func gone() {
    Self.mu.lock(); Self.keys.show(nil, rows: 0, same: false); Self.ours = nil; Self.mu.unlock()
    view?.hide { [weak self] in self?.panel?.orderOut(nil) }   // no invisible window stays on the screen
  }
  /// 1Password or Signal came to the front (main.swift, Protected.onChange): off the screen in this very moment, nothing sinks away.
  func protectedChanged() { if Protected.front, panel != nil { gone(); panel?.orderOut(nil) } }
  private func make() -> NSPanel {
    let p = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = false; p.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 5); p.ignoresMouseEvents = true; p.hidesOnDeactivate = false; p.isReleasedWhenClosed = false
    p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]; p.animationBehavior = .none
    let v = MoneySheetView(frame: .zero); v.autoresizingMask = [.width, .height]; p.contentView = v; view = v; return p
  }
}
