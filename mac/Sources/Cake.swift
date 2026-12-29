import AppKit
import WebKit

// Master Cake: the boot animation (every start) and the logo reveal (from Settings). The rules: CakeCore.swift; the
// drawing: ui/cake.html (the approved demo's Mac view, ported 1 to 1 at 1710 x 1112, scaled to cover other screens).
// One window over the island's screen, BELOW the menu bar and the island and above every app and the Dock, so Master's real
// menu bar and real island float over the scene, as on the demo. It never becomes key and never activates Master; it takes a
// click (as its skip) so nothing behind the scene is clicked blind. Never while 1Password or Signal is in front.
//
// The boot animation:
//  - atLaunch: the release's scene, or the ordinary rotation (CakeCore.pick). The island is held off at once (it does
//    not exist at first) and the island queue's turn is taken, so no card comes out in the middle.
//  - The page plays the scene at its fixed speed and builds the island in neon round the island's real place, then asks
//    {type:"built"}. The Mac answers when Master is ready (CakeCore.ending): signed in and the island knows its task, or
//    signed out. Until then the page holds its calm loop. Then the real island is born out of the neon (Island.hatchBorn)
//    and the page settles the glow into it.
//  - After the scene's own length the scene fades away ({type:"exit"}). Signed out: the Sign in window rises in during
//    the fade. Signed in: the "Master is active" pop-up comes as at every start.
//  - Esc or a click: the scene fades at once and the island comes back (signed out: the Sign in window).
// The logo reveal: the same window, the scene from card 4 of the demo, then it fades away. The real island is there all
// along (the bolts come out of it); at the end the page lights a neon edge round it.
// Master 1.91 Dr. Vogel (ui/master.html): the same window and the same hand off, with three differences. The window is ordered
// in only once the page has drawn its first frame ({type:"shown"}), so a page that cannot load never leaves anything on
// screen. Each step has a short wait (CakeCore.masterWait): past it the scene is taken away and the start goes on. The developer's
// logo is read off the main thread and given to the page as a data URL (the page reads its pixels to lift the paper off).
// The Master release (ui/snow.html): the snow scene, wired exactly as the Master scene (first frame, short waits, the logo off the
// main thread). Its pictures are the developer's logo (snow-logo.webp, the same picture compressed) and where the M is in it (snow-matte.webp).
// The New Year (ui/newyear.html, from 1 January): the snow's own wiring with another picture. NewYear.shared says which one this start gets.
final class CakePanel: NSPanel {
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }
}

final class Cake: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
  static let shared = Cake()
  private let test = ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil
  weak var app: App?

  private var win: CakePanel?
  private var web: WKWebView?
  private var ready = false
  private var waiting: [String] = []
  private var monitors: [Any] = []
  private(set) var kind: CakeKind?
  private var playing = false
  private var startedAt: Date?
  private var waitSince: Date?
  private var waitTimer: Timer?
  private var holdTimer: Timer?
  private var safety: DispatchWorkItem?
  private var islandBack = true
  private var ending: CakeCore.Ending?
  private var fromLaunch = false
  private var successfulUpdate = false
  private var skipping = false
  private var liquidAim: CakeCore.LiquidAim?
  private var masterGuard: DispatchWorkItem?
  private var masterQuiet = false
  private var snowMotion = CakeCore.SnowMotion.full
  /// This start's New Year scene, .none on every other day, and whether it came on screen (if not, NewYear gives the mark back).
  private var newYear = NewYearCore.Scene.none
  private var newYearShown = false
  /// The scenes that are ordered in only on their first drawn frame, with a short wait at each step.
  private var onFirstFrame: Bool { kind == .boot(.master) || snowLike }
  private var snowLike: Bool { kind == .boot(.snow) || kind == .boot(.newYear) }
  private static let snowstormWeatherKey = "cake.snowstorm.weather"
  /// Run when the boot animation is over (main.swift: the "Master is active" pop-up of every start).
  private var after: (() -> Void)?
  static let queueId = "cake"

  // MARK: the boot animation

  var launchOn: Bool {
    get { HatchCore.launchOn(UserDefaults.standard.object(forKey: HatchCore.launchKey)) }
    set { UserDefaults.standard.set(newValue, forKey: HatchCore.launchKey) }
  }

  /// Every start of Master (main.swift), with the update rotation after a successful relaunch. True when it plays;
  /// `then` runs once it is over (never when it does not play: the caller does that itself).
  @discardableResult func atLaunch(app: App, then: (() -> Void)? = nil) -> Bool {
    playBoot(app: app, on: launchOn, atStartup: true, afterUpdate: Updater.shared.updatedThisRun, then: then)
  }

  @discardableResult func afterWebUpdate(app: App) -> Bool {
    playBoot(app: app, on: launchOn, atStartup: false, afterUpdate: true)
  }

  func replayBoot(app: App) {
    guard !Updater.shared.busy, !Protected.front else { return }
    playBoot(app: app, on: true, atStartup: false, replay: true)
  }

  @discardableResult private func playBoot(app: App, on: Bool, atStartup: Bool, afterUpdate: Bool = false, replay: Bool = false, then: (() -> Void)? = nil) -> Bool {
    guard kind == nil, CakeCore.playBoot(on: on, test: test, install: INSTALL_MODE) else { return false }
    self.app = app
    fromLaunch = atStartup
    successfulUpdate = afterUpdate
    let d = UserDefaults.standard
    let lastKey = afterUpdate ? CakeCore.lastUpdateKey : CakeCore.lastKey
    let version = MasterVersion.name
    let picked = CakeCore.pick(last: d.object(forKey: lastKey) as? Int, roll: Double.random(in: 0..<1),
                              afterUpdate: afterUpdate, releaseName: CakeCore.headline(version), version: HatchCore.versionText(version))
    newYear = picked == .snow ? NewYear.shared.start(replay: replay) : .none
    newYearShown = false
    let scene = CakeCore.withNewYear(picked, newYear)
    if CakeCore.remembers(scene) { d.set(scene.rawValue, forKey: lastKey) }
    masterLog("Master cake: boot \(scene.rawValue) \(scene.name)")
    kind = .boot(scene)
    after = then
    take()
    return true
  }

  // MARK: the logo reveal

  /// Settings > About and updates > Replay the logo reveal. Never while another scene is on screen, or over 1Password or Signal.
  func replayReveal() {
    guard !test, !INSTALL_MODE, kind == nil, !Protected.front else { return }
    masterLog("Master cake: reveal replay")
    kind = .reveal
    take()
  }

  // MARK: the turn, 1Password and Signal

  /// Takes the island queue's turn (no card or What's new in the middle) and, for the boot animation, holds the island off.
  private func take() {
    if case .boot = kind { holdIsland() }
    let o = IslandQueue.shared.enqueue(id: Cake.queueId, kind: "cake", priority: .high, ttl: nil,
                                       show: { [weak self] in self?.whenClear() }, visible: { [weak self] in self?.kind != nil },
                                       dropped: { [weak self] in self?.end() })
    if case .showNow = o { whenClear() }
  }
  private func whenClear() {
    guard kind != nil else { return }
    if HatchCore.mayShow(protectedFront: Protected.front) { start(); return }
    if waitSince == nil { waitSince = Date() }
    waitTimer?.invalidate()
    waitTimer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
      guard let self, let since = self.waitSince else { return }
      if HatchCore.mayShow(protectedFront: Protected.front) { self.start() }
      else if Date().timeIntervalSince(since) > CakeCore.startWait { masterLog("Master cake: 1Password or Signal stayed in front, skipped"); self.end() }
    }
  }
  private func start() {
    waitTimer?.invalidate(); waitTimer = nil; waitSince = nil
    guard let k = kind, !playing, let sc = screenNow() else { if !playing { end() }; return }
    ensure(sc)
    playing = true; startedAt = Date(); ending = nil
    var o = opts(sc)
    switch k {
    case .boot(let s):
      o["mode"] = "boot"; o["scene"] = s.rawValue; o["afterUpdate"] = successfulUpdate
      if s == .nebula {
        let quiet = nebulaQuiet()
        o["quiet"] = quiet
        o["seconds"] = CakeCore.seconds(s, afterUpdate: successfulUpdate, quiet: quiet)
        if let orb = Orbit.shared.launchLook().page(screen: sc.frame) { o["orb"] = orb }
      }
      if s == .master {
        // The names from the running copy: its own name (AppName), the release name and the version (MasterVersion.name).
        masterQuiet = nebulaQuiet()
        o["quiet"] = masterQuiet
        o["app"] = AppName.current
        o["version"] = HatchCore.versionText(MasterVersion.name)
      }
      if s == .snow {
        snowMotion = CakeCore.snowMotion(reduceMotion: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,
                                         macLowPower: ProcessInfo.processInfo.isLowPowerModeEnabled, masterLowPower: LowPower.shared.asleep("backgrounds"))
        o["motion"] = snowMotion.rawValue
        o["cover"] = CakeCore.snowCoverSeconds
        o["app"] = AppName.current
        o["version"] = HatchCore.versionText(MasterVersion.name)
      }
      if s == .newYear {
        snowMotion = CakeCore.newYearMotion(reduceMotion: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,
                                            macLowPower: ProcessInfo.processInfo.isLowPowerModeEnabled, masterLowPower: LowPower.shared.asleep("backgrounds"))
        o["motion"] = snowMotion.rawValue
        o["cover"] = CakeCore.snowCoverSeconds
        o["first"] = newYear == .full
      }
      if s == .stardust, let url = Bundle.main.url(forResource: "hatch-icon", withExtension: "png"),
         let data = try? Data(contentsOf: url) {
        o["iconData"] = "data:image/png;base64," + data.base64EncodedString()
      }
    case .reveal: o["mode"] = "reveal"
    }
    call("play", o)
    if onFirstFrame { guardMaster(.loading) } else { present() }
    startEsc()
    safety?.cancel()
    let w = DispatchWorkItem { [weak self] in if self?.playing == true { masterLog("Master cake: the scene reached its longest, ended"); self?.end() } }
    safety = w
    DispatchQueue.main.asyncAfter(deadline: .now() + CakeCore.maxSeconds(k), execute: w)
    if k == .boot(.master) { sendMasterLogo() }   // last: a missing logo ends the scene at once, with nothing left set up
    if k == .boot(.snow) { sendSnowLogo() }     // last, the same
    if k == .boot(.newYear) { sendSnowLogo() }  // last, the same two pictures
  }

  /// 1Password or Signal came to the front or went (main.swift Protected.onChange): never over them, the scene ends at once.
  func protectedChanged() {
    if Protected.front { stopEsc(); if playing { end() } }
    else if kind != nil, !playing, waitSince != nil { whenClear() }
  }

  // MARK: Master ready? (the boot animation's end)

  private func endingNow() -> CakeCore.Ending {
    guard fromLaunch, let a = app else { return .island }
    let st = a.popupStage()
    return CakeCore.ending(signedIn: a.vaultUnlocked, islandKnown: Island.shared.pageStates > 0, signedOut: st == .signedOut,
                           locked: st == .locked, held: startedAt.map { Date().timeIntervalSince($0) } ?? 0)
  }
  /// The page built the island in neon. Answers at once when Master is ready, else when it gets ready (the page holds its loop).
  private func whenReady(_ complete: @escaping (CakeCore.Ending) -> Void) {
    holdTimer?.invalidate(); holdTimer = nil
    let e = endingNow()
    if e != .hold { complete(e); return }
    masterLog("Master cake: holding for Master to be ready")
    holdTimer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] tm in
      guard let self, self.playing else { tm.invalidate(); return }
      let e = self.endingNow()
      if e != .hold { tm.invalidate(); self.holdTimer = nil; complete(e) }
    }
  }
  // The held panel is ordered out. Its resting shape supplies visibility and the global
  // anchor. Apply the current shape's local offset so an expanded island is born at
  // exactly the center that Island.hatchBorn scales around.
  private func currentLiquidAim() -> CakeCore.LiquidAim? {
    guard let sc = screenNow() else { return nil }
    if win?.frame != sc.frame { win?.setFrame(sc.frame, display: true) }
    let island = Island.shared
    let shape = island.restShape().map { rest in
      CakeCore.LiquidAim.revealRect(rest: rest, localRest: island.model.restRect(), current: island.model.shapeRect())
    }
    return CakeCore.LiquidAim(screen: sc.frame, shape: shape)
  }

  private func aimLiquid() {
    whenReady { [weak self] _ in
      guard let self else { return }
      self.liquidAim = self.currentLiquidAim()
      self.call("aimed", self.liquidAim?.options ?? [:])
    }
  }

  private func built() {
    guardMaster(nil)   // Master 1.91: the page asked; the wait for Master to be ready is bounded by holdMax (CakeCore.ending)
    whenReady { [weak self] e in
      guard let self else { return }
      if self.kind == .boot(.liquid), let aimed = self.liquidAim {
        let latest = self.currentLiquidAim()
        if latest != aimed {
          self.liquidAim = latest
          self.call("land", ["retry": latest?.options ?? [:]])
          return
        }
      }
      self.land(e)
    }
  }

  /// The real island is born out of the neon outline (or will not show: switched off, nothing on it).
  private func land(_ e: CakeCore.Ending) {
    ending = e
    islandBack = true
    let real = Island.shared.hatchBorn(blob: CakeCore.LiquidAim.birthDiameter)
    var a: [String: Any] = ["real": real, "signIn": e == .signIn]
    if real, let sc = screenNow(), let r = HatchCore.pageRect(Island.shared.shapeOnScreen(), screen: sc.frame) {
      a["target"] = r; a["notch"] = CakeCore.notchShaped(r)
    }
    if kind == .boot(.nebula), let sc = screenNow(), let orb = Orbit.shared.launchLook().page(screen: sc.frame) { a["orb"] = orb }
    call("land", a)
    guardMaster(.landed)
  }
  /// The scene starts to fade: what comes next comes up under it.
  private func exiting() {
    win?.ignoresMouseEvents = true
    if successfulUpdate, case .boot(.snowstorm) = kind {
      let next = SnowstormWeather.afterScene(snowstormWeather, release: CakeCore.versionLine(MasterVersion.name))
      if next != snowstormWeather { snowstormWeather = next; app?.sendSettings() }
    }
    if case .boot = kind { afterBoot() }
  }

  private(set) var snowstormWeather: SnowstormWeather? {
    get {
      UserDefaults.standard.data(forKey: Self.snowstormWeatherKey)
        .flatMap { try? JSONDecoder().decode(SnowstormWeather.self, from: $0) }
    }
    set { UserDefaults.standard.set(newValue.flatMap { try? JSONEncoder().encode($0) }, forKey: Self.snowstormWeatherKey) }
  }

  func answerSnowstorm(release: String, choice: String) {
    guard let current = snowstormWeather, let answer = SnowstormWeather.Choice(rawValue: choice) else { return }
    snowstormWeather = current.answered(release: release, choice: answer)
  }
  private func afterBoot() {
    let e = ending ?? endingNow()
    if e == .signIn { after = nil; app?.showSignIn(rise: true) }
    let f = after; after = nil
    f?()
  }

  // MARK: Esc and clicks

  func skip() {
    guard playing, !skipping, let k = kind, CakeCore.skippable(k) else { return }
    skipping = true
    masterLog("Master cake: skipped")
    if case .boot = kind {
      holdTimer?.invalidate(); holdTimer = nil
      if ending == nil { ending = endingNow() == .signIn ? .signIn : .island }
    }
    call("skip")
    exiting()
    releaseIsland()
    let run = startedAt
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
      if let self, self.playing, self.skipping, self.startedAt == run { self.end() }
    }
  }

  // MARK: the end

  private func end() {
    if kind != nil { masterLog("Master cake: scene over") }
    let wasBoot: Bool = { if case .boot = kind { return true }; return false }()
    let pending = after; after = nil
    safety?.cancel(); safety = nil
    masterGuard?.cancel(); masterGuard = nil
    waitTimer?.invalidate(); waitTimer = nil; waitSince = nil
    holdTimer?.invalidate(); holdTimer = nil
    stopEsc()
    win?.orderOut(nil)
    releaseIsland()
    let had = kind != nil
    kind = nil; playing = false; startedAt = nil; ending = nil; fromLaunch = false; successfulUpdate = false; liquidAim = nil; skipping = false
    masterQuiet = false
    if newYear == .full, !newYearShown { NewYear.shared.unseen() }   // 1Password in front, a page that did not load: the next start is the first
    newYear = .none
    if had { IslandQueue.shared.finish(Cake.queueId) }
    if wasBoot { pending?() }   // never shown (1Password, a stuck page): the pop-up of every start still comes
    let w = win, v = web
    win = nil; web = nil; ready = false; waiting = []
    DispatchQueue.main.async {
      v?.configuration.userContentController.removeScriptMessageHandler(forName: "cake"); v?.navigationDelegate = nil
      w?.orderOut(nil); w?.contentView = nil
    }
  }

  // MARK: the island

  /// The island does not exist at the start of a boot animation: held off at once, with no pinch (the scene builds it).
  private func holdIsland() { islandBack = false; Island.shared.hatchHold(true) }
  private func releaseIsland() { guard !islandBack else { return }; islandBack = true; Island.shared.hatchHold(false) }

  // MARK: the window

  private func screenNow() -> NSScreen? { IslandGeo.read().1 ?? NSScreen.main ?? NSScreen.screens.first }
  private func opts(_ sc: NSScreen) -> [String: Any] {
    let version = MasterVersion.name
    var o: [String: Any] = ["reduce": NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,
                            "headline": CakeCore.headline(version), "ver": CakeCore.versionLine(version)]
    if kind == .boot(.liquid) {
      // Use the saved position only to orient the opening water. Confirm a visible
      // destination once Master has supplied its state and again just before revealing it.
      let island = Island.shared
      let hint = HatchCore.pageRect(island.shapeOnScreen() ?? island.startShape(), screen: sc.frame)
      o["from"] = IslandStartCore.approach(hint, screen: sc.frame.size)
    } else if kind == .boot(.nebula) {
      for (k, v) in nebulaAimNow(sc) { o[k] = v }
    } else if onFirstFrame {
      // The bird never flies to the island: the real island is born at the reveal (land), where it really is.
    } else {
      for (k, v) in aimNow(sc) { o[k] = v }
    }
    o["shown"] = Island.shared.shapeOnScreen() != nil   // the reveal: the bolts and the neon edge need the real island on screen
    return o
  }
  /// Where the island is or will be, as of now, its shape (notch or pill) and the side the pieces come in from.
  /// Master 1.74 (the developer, 22 Nov 2026: it was built at the top centre although his island was moved): before the page has
  /// told the island anything, Island.startShape() still knows its place (the last rest, or the kept spot from settings).
  /// The page asks again just before it builds ({type:"aim"}), and glides the outline onto the real island if it moved.
  private func aimNow(_ sc: NSScreen) -> [String: Any] {
    let t = HatchCore.aim(shown: HatchCore.pageRect(Island.shared.shapeOnScreen(), screen: sc.frame),
                          rest: HatchCore.pageRect(Island.shared.restShape(), screen: sc.frame),
                          spot: HatchCore.pageRect(Island.shared.startShape(), screen: sc.frame),
                          fallback: fallbackTarget(sc))
    return ["target": t, "notch": CakeCore.notchShaped(t), "from": IslandStartCore.approach(t, screen: sc.frame.size)]
  }
  /// Master 1.90 Nebula: the same places, read only, but never the made up fallback (CakeCore.nebulaAim). Empty: not known yet,
  /// the page keeps the island it formed at the centre and flies once the real island is born ({type:"built"} answer).
  private func nebulaAimNow(_ sc: NSScreen) -> [String: Any] {
    let island = Island.shared
    guard let t = CakeCore.nebulaAim(shown: HatchCore.pageRect(island.shapeOnScreen(), screen: sc.frame),
                                     rest: HatchCore.pageRect(island.restShape(), screen: sc.frame),
                                     spot: HatchCore.pageRect(island.startShape(), screen: sc.frame)) else { return [:] }
    return ["target": t, "notch": CakeCore.notchShaped(t)]
  }
  private func nebulaQuiet() -> Bool {
    CakeCore.quiet(reduceMotion: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,
                   macLowPower: ProcessInfo.processInfo.isLowPowerModeEnabled, masterLowPower: LowPower.shared.asleep("backgrounds"))
  }
  /// Where the island will be when it is not on screen yet (the page has not told it anything at a start): round the
  /// camera notch, or a pill just below the top centre. The demo's island is 196 x 34 round the notch.
  private func fallbackTarget(_ sc: NSScreen) -> [String: Double] {
    let w = Double(sc.frame.width), notch = Double(sc.safeAreaInsets.top)
    return notch > 0 ? ["x": w / 2 - 98, "y": 0, "w": 196, "h": max(notch, 34)] : ["x": w / 2 - 135, "y": 6, "w": 270, "h": 30]
  }
  private func ensure(_ sc: NSScreen) {
    if let w = win { if w.frame != sc.frame { w.setFrame(sc.frame, display: false) }; return }
    let p = CakePanel(contentRect: sc.frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isOpaque = false
    p.backgroundColor = .clear
    p.hasShadow = false
    // The boot animation: over the apps and the Dock, under the menu bar and the island (nothing else of Master is up yet).
    // A scene at launch stays under the menu bar. A preview also sits above the Tab list when Settings is open.
    p.level = fromLaunch ? NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue - 1) : .statusBar
    p.hidesOnDeactivate = false
    p.isReleasedWhenClosed = false
    p.collectionBehavior = IslandPlace.spaces
    p.ignoresMouseEvents = true
    let label: String = { if case .reveal = kind { return "Logo reveal" }; return "Start animation" }()
    p.setAccessibilityLabel(label)
    let c = WKWebViewConfiguration()
    c.websiteDataStore = .nonPersistent()
    c.preferences.isFraudulentWebsiteWarningEnabled = false
    c.userContentController.add(self, name: "cake")
    let v = ClickThroughWebView(frame: NSRect(origin: .zero, size: sc.frame.size), configuration: c)
    v.setValue(false, forKey: "drawsBackground")
    v.navigationDelegate = self
    v.autoresizingMask = [.width, .height]
    p.contentView = v
    p.setFrame(sc.frame, display: false)
    win = p; web = v; ready = false
    let res = Bundle.main.resourceURL!
    let page: String
    if kind == .boot(.nebula) { page = "nebula.html" }
    else if kind == .boot(.master) { page = "master.html" }
    else if kind == .boot(.snow) { page = "snow.html" }
    else if kind == .boot(.newYear) { page = "newyear.html" }
    else if case .boot(let scene) = kind, scene.isUpdate { page = "update-scenes.html" }
    else { page = "cake.html" }
    v.loadFileURL(res.appendingPathComponent(page), allowingReadAccessTo: res)
  }
  private func present() {
    guard let p = win, HatchCore.mayShow(protectedFront: Protected.front) else { return }
    p.ignoresMouseEvents = false   // the scene covers the screen: a click skips it, it never reaches an app it hides
    p.orderFrontRegardless()
  }

  private func call(_ fn: String, _ arg: Any? = nil) {
    var a = ""
    if let arg, let d = try? JSONSerialization.data(withJSONObject: arg, options: [.fragmentsAllowed]), let j = String(data: d, encoding: .utf8) { a = j }
    send(js: "window.__cake&&window.__cake.\(fn)(\(a))")
  }
  private func send(js: String) {
    if ready { web?.evaluateJavaScript(js, completionHandler: nil) } else { waiting.append(js) }
  }

  // MARK: Master 1.91 Dr. Vogel

  /// The developer's logo (master-logo.png, the bytes as supplied), read and encoded on a background queue, then handed to the page.
  /// Base64 is only letters, digits, + / and =, so it goes into the call as it is. Not there or unreadable: the scene ends.
  private func sendMasterLogo() {
    guard let url = Bundle.main.url(forResource: "master-logo", withExtension: "png") else {
      masterLog("Master cake: the Master logo is missing, ended"); end(); return
    }
    let run = startedAt
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let js = (try? Data(contentsOf: url)).map { "window.__cake&&window.__cake.logo(\"data:image/png;base64,\($0.base64EncodedString())\")" }
      DispatchQueue.main.async {
        guard let self, self.playing, self.startedAt == run, self.kind == .boot(.master) else { return }
        guard let js else { masterLog("Master cake: the Master logo could not be read, ended"); self.end(); return }
        self.send(js: js)
      }
    }
  }
  /// The snow scene's two pictures, the same way: read and encoded on a background queue, then handed to the page.
  private func sendSnowLogo() {
    let urls = ["snow-logo", "snow-matte"].compactMap { Bundle.main.url(forResource: $0, withExtension: "webp") }
    guard urls.count == 2 else { masterLog("Master cake: the snow scene's logo is missing, ended"); end(); return }
    let run = startedAt
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let data = urls.compactMap { try? Data(contentsOf: $0) }.map { "\"data:image/webp;base64,\($0.base64EncodedString())\"" }
      DispatchQueue.main.async {
        guard let self, self.playing, self.startedAt == run, self.snowLike else { return }
        guard data.count == 2 else { masterLog("Master cake: the snow scene's logo could not be read, ended"); self.end(); return }
        self.send(js: "window.__cake&&window.__cake.logo(\(data[0]),\(data[1]))")
      }
    }
  }
  /// The short fallback for each step (CakeCore.masterWait, snowWait). Only ever ends the run it was set for.
  private func guardMaster(_ step: CakeCore.MasterStep?) {
    masterGuard?.cancel(); masterGuard = nil
    guard let step, playing, onFirstFrame else { return }
    let wait = kind == .boot(.snow) ? CakeCore.snowWait(step, motion: snowMotion)
      : kind == .boot(.newYear) ? CakeCore.newYearWait(step, motion: snowMotion, first: newYear == .full) : CakeCore.masterWait(step, quiet: masterQuiet)
    let run = startedAt
    let w = DispatchWorkItem { [weak self] in
      guard let self, self.playing, self.startedAt == run else { return }
      masterLog("Master cake: the page did not answer in time (\(step)), ended")
      self.end()
    }
    masterGuard = w
    DispatchQueue.main.asyncAfter(deadline: .now() + wait, execute: w)
  }

  func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.webView === web, message.frameInfo.isMainFrame,
          let s = message.body as? String, let o = try? JSONSerialization.jsonObject(with: Data(s.utf8)) as? [String: Any], let t = o["type"] as? String else { return }
    switch t {
    case "ready":
      ready = true
      for js in waiting { web?.evaluateJavaScript(js, completionHandler: nil) }
      waiting = []
    case "aim":
      guard playing, !skipping else { return }
      if kind == .boot(.liquid) { aimLiquid() }
      else if kind == .boot(.nebula) { call("aimed", screenNow().map(nebulaAimNow) ?? [:]) }
      else if let sc = screenNow() { call("aimed", aimNow(sc)) } else { call("aimed", [String: Any]()) }   // Master 1.74
    case "shown":   // Master 1.91 Dr. Vogel: the first frame is drawn, so the window may come in (never an empty one)
      guard playing, !skipping, onFirstFrame else { return }
      newYearShown = true
      present()
      guardMaster(.flying)
    case "built": if playing, !skipping, case .boot = kind { built() }
    case "exit": if playing { exiting() }
    case "done":
      if snowLike, let n = o["frames"] as? Int, let worst = o["worst"] as? Int { masterLog("Master cake: \(kind == .boot(.snow) ? "snow" : "New Year"), \(n) frames, longest gap \(worst) ms") }
      if playing { end() }
    case "click": skip()
    case "sfx":
      let soundsOn = (UserDefaults.standard.object(forKey: HatchCore.soundsKey) as? Bool) != false
      if playing, successfulUpdate, case .boot(let scene) = kind, scene.isUpdate, !Protected.front,
         HatchCore.sounds(islandSounds: soundsOn, dndMutes: DND.shared.mutes("sounds"), privateOn: PrivateHold.shared.on),
         let name = HatchCore.sound(o["name"]) {
        Sfx.shared.play(name, volume: HatchCore.volume)
      }
    case "error": masterLog("Master cake: the page stopped (\(String(describing: o["why"] ?? "").prefix(120)))"); end()
    default: break
    }
  }
  func webView(_ webView: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    decisionHandler(a.request.url?.isFileURL == true ? .allow : .cancel)
  }
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { masterLog("Master cake: page process ended"); end() }

  // MARK: Esc (the window never takes the keyboard: it listens, as Hatch and the big island do)

  private func startEsc() {
    guard monitors.isEmpty, !Protected.front else { return }
    if let l = NSEvent.addLocalMonitorForEvents(matching: [.keyDown], handler: { [weak self] e in
      guard !Protected.front else { return e }   // Master 1.88: 1Password or Signal in front: passed on, never read
      if e.keyCode == 53, self?.playing == true { self?.skip() }
      return e   // never swallowed (EscAlways.swift)
    }) { monitors.append(l) }
    if let g = NSEvent.addGlobalMonitorForEvents(matching: [.keyDown], handler: { [weak self] e in
      guard !Protected.front else { return }   // Master 1.88: 1Password or Signal in front: dropped at once, never read
      if e.keyCode == 53 { DispatchQueue.main.async { if self?.playing == true && !Protected.front { self?.skip() } } }
    }) { monitors.append(g) }
  }
  private func stopEsc() { monitors.forEach { NSEvent.removeMonitor($0) }; monitors = [] }
}
