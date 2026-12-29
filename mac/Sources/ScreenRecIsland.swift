import AppKit
import SwiftUI
import Darwin

// Screen recorder, the island side on screen (Master 1.60, pull request 12b). The rules are in ScreenRecIslandCore.swift (tested without
// recording, without windows, without sounds); this file only reads real macOS and draws.
//
// OFF means off: while the person has not said yes (or the feature is off in this build) NO timer in here runs. sync() starts the
// meeting look (every 10 seconds, only while the gate is open, "ask to record meetings" is on and nothing is recording) and the
// performance watch (every 4 seconds, only while a recording runs). Both stop again the moment the gate closes.
//
// Cards (the meeting question, "Resources are high", Saved, the controls) go through Toast.showCard, which already queues every card
// under the island one at a time (IslandColumn, IslandQueue). Master 1.90: the recording orb (red, the running time beside it) sits INSIDE
// the island at the trailing end of its row (IslandView draws SROrbSlot; the rules are in ScreenRecOrbCore.swift), and a tap opens the
// recorder panel under the island (Pause or Resume, Stop and save). Until 1.89 it was a small black capsule of its own beside the island;
// that capsule is only left for layouts with no row for the orb (SROrbSide). Private mode: the orb and the panel are put away, no card is
// shown and no sound plays; held cards come out when it goes off.
//
// Privacy (rule 7): window owners are read only to find Zoom, Teams, FaceTime or a browser's Google Meet window. 1Password and Signal
// are filtered out by name BEFORE anything else about the window is asked, and nothing read here is kept or sent anywhere.
final class ScreenRecIsland {
  static let shared = ScreenRecIsland()
  private(set) var brain: SRIslandBrain?
  private weak var capture: SRRealCapture?
  private var meetTimer: Timer?, perfTimer: Timer?
  private var page: (name: String?, key: String?, privateAsk: Bool, at: Date, attendees: [String])?
  private var memSource: DispatchSourceMemoryPressure?
  private var mem: SRMemory = .normal
  private var cpuPrev: (busy: UInt64, total: UInt64)?
  private var lastState: SRRunState = .off
  private var countTimer: Timer?
  let part = SROrbModel()   // Master 1.90: the recording orb inside the island (the old capsule's name kept for the count in)
  private var reduceMotion: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

  /// Called once by ScreenRec.start(). Builds the brain and reads nothing from macOS.
  func attach(controller: SRController, capture: SRRealCapture) {
    guard brain == nil else { return }
    self.capture = capture
    let b = SRIslandBrain(controller: controller, queue: SRRealQueue())   // every card goes through the shared island queue (PR 6)
    b.reduceMotion = { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
    b.privateOn = { PrivateHold.shared.on }
    b.dndMutesSounds = { DND.shared.mutes("sounds") }
    b.adjuster = capture
    b.diskBytesPerHour = {
      let s = controller.settings, scr = ScreenRec.screenInfoNow()
      return SRMath.bytesPerHour(s, screenW: scr.width, screenH: scr.height)
    }
    b.screenH = { ScreenRec.screenInfoNow().height }
    b.emit = { [weak self] card, sound in self?.show(card, sound: sound) }
    b.router.retract = { id in Toast.shared.retractCard(id) }
    Toast.onCardGone = { id in DispatchQueue.main.async { ScreenRecIsland.shared.cardGone(id) } }
    brain = b
    b.onMoment = { [weak self] m in self?.noteMoment(m) }   // Master 1.90: the orb's short end sign
    b.onCardClosed = { id, why in if id == SREndWords.cardId { ScreenRecEndCheck.shared.cardClosed(why) } }   // Master 1.90: the meeting end check
    PrivateHold.shared.watch { [weak self] in self?.brain?.privateChanged(); self?.syncPart(); ScreenRecCloud.shared.syncRing(); ScreenRecEndCheck.shared.evaluate(); AudioEditHub.shared.gateChanged() }
  }

  // ----- the recorder or the switches changed -----
  func recorderChanged() {
    guard let b = brain else { return }
    let s = b.controller.snapshot.state
    b.recorderChanged()
    ScreenRecEndCheck.shared.recorderChanged(); AudioEditHub.shared.recorderChanged(s)   // Master 1.90: the end check and the editor
    if s == .recording, lastState != .recording, lastState != .paused {
      if let n = SRPrivacy.chime("start", privateOn: PrivateHold.shared.on, soundsOn: b.controller.settings.sounds, dndMutes: DND.shared.mutes("sounds")) { Sfx.shared.play(n, volume: 0.55) }
      part.born = Date()
    }
    lastState = s
    sync()
    syncPart()
    // 12c: the cloud side learns the recorder state (uploads never run during a recording) and picks up a finished file
    let who = page.flatMap { $0.name != nil && $0.name == b.meetingName && Date().timeIntervalSince($0.at) < 600 ? $0.attendees : nil } ?? []
    ScreenRecCloud.shared.recorderChanged(state: s, meeting: b.meetingName, attendees: who)
  }

  /// Starts and stops the two clocks. Nothing runs while the gate is closed.
  func sync() {
    guard let b = brain else { return }
    let on = b.controller.gateOpen
    let looking = on && b.controller.settings.askMeetings && b.controller.snapshot.state == .idle
    if looking, meetTimer == nil {
      let t = Timer(timeInterval: 10, repeats: true) { [weak self] _ in self?.meetingLook() }
      t.tolerance = 3; RunLoop.main.add(t, forMode: .common); meetTimer = t
    } else if !looking { meetTimer?.invalidate(); meetTimer = nil }
    // The sampler runs for every recording: the disk stop never depends on the Performance watch switch. Only the quiet adjust and the
    // question (CPU, heat, memory, frame gaps) are behind the switch, and only then are those read.
    let watching = on && (b.controller.snapshot.state == .recording || b.controller.snapshot.state == .paused)
    if watching, perfTimer == nil {
      if b.controller.settings.perfWatch { startMemory() }
      let t = Timer(timeInterval: SRThresholds.sampleEvery, repeats: true) { [weak self] _ in self?.sample() }
      t.tolerance = 1; RunLoop.main.add(t, forMode: .common); perfTimer = t
    } else if watching, b.controller.settings.perfWatch { startMemory() }
    else if !watching, perfTimer != nil {
      perfTimer?.invalidate(); perfTimer = nil; memSource?.cancel(); memSource = nil; cpuPrev = nil; mem = .normal
    }
    if !on { part.hide(); countTimer?.invalidate(); countTimer = nil; part.count = nil }
    ScreenRecCloud.shared.sync()   // 12c: the cloud queue and its timers follow the same gate
  }

  /// The feature may have been switched off (Settings, From the squad) or the person said No: stop and save a recording, cancel a start and a count in.
  func gateChanged() {
    guard let b = brain else { return }
    b.gateChanged()
    if !b.controller.gateOpen { countTimer?.invalidate(); countTimer = nil; part.count = nil }
    sync(); syncPart()
  }

  // ----- the page says a meeting is on (src/meetwatch.ts) -----
  func pageMeeting(_ m: [String: Any]) {
    guard brain?.controller.gateOpen == true else { return }
    let name = (m["name"] as? String).flatMap { $0.isEmpty ? nil : String($0.prefix(120)) }
    // 12c: who is on the call (email addresses from the calendar entry), kept only to match the recording to a client afterwards
    let who = ((m["attendees"] as? [String]) ?? []).filter { $0.contains("@") && $0.count < 200 }.prefix(20).map { String($0).lowercased() }
    page = (name, (m["key"] as? String).map { String($0.prefix(120)) }, m["privateAsk"] as? Bool == true, Date(), who)
    if name != nil { meetingLook() }
  }

  // ----- the meeting look -----
  private func meetingLook() {
    guard let b = brain, b.controller.gateOpen, b.controller.settings.askMeetings else { return }
    var f = SRMeetingFacts()
    var pending = false
    if let p = page, Date().timeIntervalSince(p.at) < 90 { f.calendarName = p.name; f.calendarKey = p.key; pending = p.privateAsk }
    // The private mode question comes first: the page says so (privateAsk) from the start of the meeting, and the record question is
    // never asked earlier than that. If it is still on the island or queued, the record question waits too.
    if IslandQueue.shared.isActive("private-ask") || IslandQueue.shared.isWaiting("private-ask") { pending = true }
    if f.calendarName == nil {
      f.appWindows = Self.meetingWindows()
      f.micInUse = !f.appWindows.isEmpty && Mic.inUse   // last known state from the audio queue, never waits on Core Audio
    }
    b.meetingTick(f, privateAskPending: pending)
  }

  /// The meeting apps with a window open. Owner names only; a blocked app is dropped on its name before anything else is asked.
  static func meetingWindows() -> [String] {
    guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return [] }
    var out = Set<String>()
    for w in list {
      guard let owner = w[kCGWindowOwnerName as String] as? String else { continue }
      if SRMeetingApps.isBlocked(owner: owner) { continue }
      if let app = SRMeetingApps.classify(owner: owner, title: { w[kCGWindowName as String] as? String }) { out.insert(app) }
    }
    return out.sorted()
  }
  // ----- the performance watch's sampler (every few seconds, only while recording) -----
  private func startMemory() {
    guard memSource == nil else { return }
    let src = DispatchSource.makeMemoryPressureSource(eventMask: [.normal, .warning, .critical], queue: .main)
    src.setEventHandler { [weak self, weak src] in
      guard let e = src?.data else { return }
      self?.mem = e.contains(.critical) ? .critical : e.contains(.warning) ? .warning : .normal
    }
    memSource = src
    src.activate()
  }
  private func cpuBusy() -> Double {
    var info = host_cpu_load_info()
    var count = mach_msg_type_number_t(MemoryLayout<host_cpu_load_info>.size / MemoryLayout<integer_t>.size)
    let r = withUnsafeMutablePointer(to: &info) { $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { host_statistics(mach_host_self(), HOST_CPU_LOAD_INFO, $0, &count) } }
    guard r == KERN_SUCCESS else { return 0 }
    let t = info.cpu_ticks
    let busy = UInt64(t.0) + UInt64(t.1) + UInt64(t.3), total = busy + UInt64(t.2)
    defer { cpuPrev = (busy, total) }
    guard let p = cpuPrev, total > p.total else { return 0 }
    return Double(busy - p.busy) / Double(total - p.total)
  }
  private func sample() {
    guard let b = brain else { return }
    let perf = b.controller.settings.perfWatch
    // The disk read (and the battery read) run off the main thread; the rest is cheap and only read when the watch switch is on.
    let th: SRThermal = { switch ProcessInfo.processInfo.thermalState { case .nominal: return .nominal; case .fair: return .fair; case .serious: return .serious; default: return .critical } }()
    let cpu = perf ? cpuBusy() : 0, memNow = mem, drop = perf ? (capture?.takeDropRatio() ?? 0) : 0
    let low = ProcessInfo.processInfo.isLowPowerModeEnabled
    ScreenRec.shared.freeBytesAsync { [weak self] free in
      guard let self, let b = self.brain else { return }
      let p = perf ? PowerWatch.readNow() : nil
      b.perfTick(SRSample(cpu: cpu, thermal: perf ? th : .nominal, memory: perf ? memNow : .normal, diskFree: free, onBattery: p?.onBattery ?? false, batteryPct: p?.pct, lowPower: perf ? low : false, dropRatio: drop))
    }
  }

  // ----- cards -----
  /// A card's turn has come (the island queue says so): it goes to Toast, with its sound.
  private func show(_ c: SRCard, sound: String?) {
    // Master 1.90: the end card is checked once more just before it is drawn; dropped unseen when its take or meeting changed.
    if c.id == SREndWords.cardId, !ScreenRecEndCheck.shared.mayShow() { brain?.router.answered(c.id); return }
    var actions = c.actions
    if c.id == SRCards.savedId, AudioEditHub.shared.canEdit(fileName: c.sub) { actions.append(("edit", AEWords.edit)) }   // Master 1.90: the way back to the editor
    var d: [String: Any] = ["id": c.id, "title": c.title, "sticky": c.sticky, "actions": actions.map { ["id": $0.id, "label": $0.label] }]
    if let s = c.sub { d["sub"] = s }
    if let bd = c.body { d["body"] = bd }
    Toast.shared.showCard(d)
    if let n = sound { Sfx.shared.play(n, volume: 0.55) }
  }
  /// A button on one of our cards (Toast.onAction routes "sr:" ids here). The card is finished in the island queue, except the chip, which re-shows it.
  func cardAction(_ id: String, _ action: String) {
    if SRMeetingCards.owns(id) { meetingCardAction(id, action); return }   // Master 1.90: Record Audio and Record Video (ScreenRecMeeting.swift)
    guard let b = brain else { return }
    // Master 1.90: the meeting end check's card, the Saved card's Edit, and a deliberate Stop and save on the controls card
    if id == SREndWords.cardId { ScreenRecEndCheck.shared.action(action); return }   // its prompt id is checked before the card is consumed
    if id == SRCards.savedId, action == "edit" { b.router.answered(id); AudioEditHub.shared.openLast(); return }
    if id == SRCards.menuId, action == "stop" { SRStopIntent.mark(b.controller.snapshot.fileName) }
    let next = b.answer(cardId: id, action: action)
    if next != .reshow { b.router.answered(id) }
    switch next {
    case .countIn(let n): countIn(n)
    case .reveal: ScreenRec.shared.handle(["op": "reveal"])
    case .play: ScreenRec.shared.playLast()
    case .mic: ScreenRec.shared.cycleMic()
    case .stopNow, .reshow, .none: break
    }
  }
  /// A card of ours closed without a button (the x, a timeout, a swipe, Esc): the question is a No, and the island queue moves on.
  func cardGone(_ id: String) { brain?.cardGone(id) }

  /// The short count in (3, 2, 1) on the island part, then the recording starts. Skipped in private mode and with reduced motion (n is 0 then:
  /// the brain asks the system setting, so there is no count in animation at all). A cancel (feature off, No) stops it.
  func countIn(_ n: Int) {
    guard let b = brain else { return }
    countTimer?.invalidate()
    guard n > 0 else { _ = b.startAfterCountIn(); return }
    var left = n
    part.count = left; syncPart()
    if let s = SRPrivacy.chime("start", privateOn: PrivateHold.shared.on, soundsOn: b.controller.settings.sounds, dndMutes: DND.shared.mutes("sounds")) { Sfx.shared.play(s, volume: 0.4) }
    countTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] t in
      guard let self else { t.invalidate(); return }
      left -= 1
      if !b.countInPending { t.invalidate(); self.part.count = nil; self.syncPart(); return }   // cancelled: nothing starts
      if left <= 0 { t.invalidate(); self.part.count = nil; _ = b.startAfterCountIn(); self.recorderChanged(); return }
      self.part.count = left; self.syncPart()
    }
  }

  /// The island menu's "Start recording" or "Stop recording", only while the gate is open.
  func menuAction() -> (title: String, run: () -> Void)? {
    guard let b = brain, b.controller.gateOpen else { return nil }
    if PrivateHold.shared.on { return nil }   // private mode: not even the menu says that a recording is going on
    if b.controller.snapshot.isRecording { return ("Stop recording", { SRStopIntent.mark(b.controller.snapshot.fileName); b.controller.stop() }) }
    guard b.controller.snapshot.state == .idle else { return nil }
    return ("Start recording", { ScreenRec.shared.handle(["op": "start"]) })   // a refusal lands in snapshot.error and shows on the button
  }

  // ----- the recording orb (Master 1.90: inside the island, at the trailing end of its row; until 1.89 a capsule of its own beside it) -----
  private var tracker = SRPartTracker()
  private var ending = SROrbEnding()
  private var endWork: DispatchWorkItem?
  let panel = SROrbPanel()
  /// Contract A2: the folder the take is saved in, read from the capture side (ScreenRec.shared.saveFolderName).
  private var saveFolderName: String? { ScreenRec.shared.saveFolderName }

  /// Draws the orb in the island (or beside it in a layout with no row for it), or takes it away (private mode, not recording,
  /// island off or hidden), and folds the panel away when it may no longer be open.
  func syncPart() {
    guard let b = brain else { return }
    let counting = part.count != nil
    let snap = b.controller.snapshot
    let priv = PrivateHold.shared.on
    let anchor = Island.shared.timerAnchor()
    ending.state(snap.state, counting: counting)
    let back = tracker.view(snap, now: Date(), privateOn: priv, name: b.meetingName)?.comesBack ?? false   // back after private mode: a soft fade
    let face = SROrbCore.face(SROrbCore.Input(snap: snap, count: part.count, end: ending.end, endAt: ending.at, now: Date(), privateOn: priv,
                                              islandShown: anchor != nil, gateOpen: b.controller.gateOpen, reduceMotion: reduceMotion))
    part.tap = { [weak self] in self?.orbTapped() }
    part.more = { [weak self] in self?.openControlsCard() }
    part.act = { [weak self] a in self?.panelAction(a) }
    part.apply(face, snap: snap, counting: counting, mode: SROrbCore.modeWord(b.controller.activeSettings.mode), meeting: SROrbCore.meetingWord(b.meetingName),
               folder: SROrbCore.folderWord(saveFolderName), note: snap.folderNote, soft: back)
    // A layout with no row for the orb (the island in the menu bar, the slim or halo notch): the small black capsule beside the island, as before.
    let inRow = face != nil && Island.shared.model.recOrbPlace(in: Island.shared.model.shapeRect(), textW: part.textW) != nil
    if let a = anchor, face != nil, !inRow { side.show(anchor: a, model: part) } else { side.hide() }
    if panel.isOpen {
      if let why = SROrbCore.mustClose(state: snap.state, counting: counting, privateOn: priv, islandShown: anchor != nil, gateOpen: b.controller.gateOpen,
                                       protectedFront: Protected.front, islandOverProtected: BuildRules.now.islandOverProtected, locked: false) { panel.close(why) }
      else if let a = anchor, let o = orbOnScreen(a) { panel.follow(anchor: a, orb: o) }
    }
    // The end sign (Saved, Did not start, Stopped) goes by itself; the existing card stays as long as it always did.
    endWork?.cancel(); endWork = nil
    if face?.tappable == false, let u = ending.until {
      let w = DispatchWorkItem { [weak self] in self?.syncPart() }
      endWork = w
      DispatchQueue.main.asyncAfter(deadline: .now() + max(0.05, u.timeIntervalSinceNow + 0.05), execute: w)
    }
  }
  private let side = SROrbSide()
  /// The brain's moments (saved, did not start, stopped): the orb's short end sign. Drawn on the next turn, never inside the brain's call.
  private func noteMoment(_ m: SRMoment) {
    ending.moment(m, now: Date(), privateOn: PrivateHold.shared.on)
    if case .saved(let f) = m, let b = brain {   // Master 1.90: a saved audio take may open the editor (AudioEditorPanel.swift AudioEditHub)
      AudioEditHub.shared.saved(fileName: f, mode: b.controller.activeSettings.mode, url: ScreenRec.shared.lastFileURL, meeting: b.meetingName)
    }
    DispatchQueue.main.async { [weak self] in self?.syncPart() }
  }
  /// The orb on screen (bottom left origin): in the island's row, or the side capsule's.
  func orbOnScreen(_ a: (shape: NSRect, bubbleY: CGFloat, screen: CGRect, panel: NSWindow)) -> NSRect? {
    let md = Island.shared.model, r = md.shapeRect()
    if let p = md.recOrbPlace(in: r, textW: part.textW) {
      return NSRect(x: a.shape.minX + (p.slot.minX - r.minX), y: a.shape.maxY - (p.slot.maxY - r.minY), width: p.slot.width, height: p.slot.height)
    }
    return side.frame
  }
  /// The pointer is on the orb: the island does not open under it (Island.refreshMouse), so the orb stays where the tap lands.
  func orbHit(_ at: NSPoint) -> Bool {
    guard part.face?.tappable == true, let a = Island.shared.timerAnchor(), let r = orbOnScreen(a) else { return false }
    return r.insetBy(dx: -2, dy: -2).contains(at)
  }
  /// A tap on the orb opens the recorder panel, a second tap closes it. Option click (or VoiceOver's More controls) opens the old
  /// controls card instead, which still has Switch mic. Nothing here starts anything, asks for anything or changes a setting.
  private func orbTapped() {
    guard let b = brain else { return }
    if NSEvent.modifierFlags.contains(.option) { openControlsCard(); return }
    let snap = b.controller.snapshot, counting = part.count != nil
    let anchor = Island.shared.timerAnchor()
    let may = SROrbCore.panelMayOpen(state: snap.state, counting: counting, privateOn: PrivateHold.shared.on, islandShown: anchor != nil, gateOpen: b.controller.gateOpen)
      && IslandRules.show(protectedFront: Protected.front, rules: BuildRules.now)
    let open = SROrbCore.tap(panelOpen: panel.isOpen, mayOpen: may)
    if panel.isOpen, !open { panel.close(.secondTap); return }
    guard open, let a = anchor, let o = orbOnScreen(a) else { return }
    b.dropControls()   // one control surface at a time
    panel.open(anchor: a, orb: o, model: part, reduceMotion: reduceMotion) { [weak self] at in self?.orbHit(at) ?? false }
    part.panelOpen = true
  }
  private func openControlsCard() {
    panel.close(.controlsCard)
    brain?.openControls()
  }
  /// Pause, Resume, Stop and save: the same SRController calls as the old controls card (and the island menu's Stop recording).
  private func panelAction(_ a: SROrbAction) {
    guard let b = brain else { return }
    if a == .stop { SRStopIntent.mark(b.controller.snapshot.fileName) }   // Master 1.90: a stop the person chose (the editor may follow)
    SROrbCore.run(a, on: b.controller)
  }
}

// ---------- the orb's model: what the island row, the side capsule and the panel draw ----------
final class SROrbModel: ObservableObject {
  @Published private(set) var face: SROrbFace?
  @Published private(set) var snap = SRSnapshot()
  @Published private(set) var counting = false
  @Published private(set) var mode = SROrbWords.screenAndAudio
  @Published private(set) var meeting: String?
  @Published private(set) var folder = SROrbCore.folderWord(nil)
  @Published private(set) var note: String?
  @Published private(set) var textW: CGFloat = 0
  @Published private(set) var soft = false
  @Published var panelOpen = false
  @Published var count: Int?            // the count in, 3, 2, 1 (ScreenRecIsland.countIn sets it and redraws)
  @Published var panelShown = false     // the panel's card is drawn (its grow and fold animate this)
  @Published var growX: Double = 0.9    // where across the panel it grows from: under the orb
  var born = Date()
  var tap: () -> Void = {}
  var more: () -> Void = {}
  var act: (SROrbAction) -> Void = { _ in }
  var actions: [SROrbAction] { SROrbCore.actions(state: snap.state, counting: counting) }
  var head: String { SROrbCore.head(state: snap.state, counting: counting) }

  func apply(_ f: SROrbFace?, snap s: SRSnapshot, counting c: Bool, mode md: String, meeting mt: String?, folder fd: String, note nt: String?, soft sf: Bool) {
    if face != f { face = f }
    if snap != s { snap = s }
    if counting != c { counting = c }
    if mode != md { mode = md }
    if meeting != mt { meeting = mt }
    if folder != fd { folder = fd }
    if note != nt { note = nt }
    if sf { soft = true } else if f == nil { soft = false }
    let w = f.map { Self.measure($0, snap: s) } ?? 0
    if textW != w { textW = w }
  }
  /// Kept for the gate and the old callers: the orb goes.
  func hide() { if face != nil { face = nil; textW = 0 }; ScreenRecIsland.shared.panel.close(.gateClosed) }
  static let font = NSFont.systemFont(ofSize: 12, weight: .heavy)
  static let softFont = NSFont.systemFont(ofSize: 11.5, weight: .semibold)
  /// The words' width: the live time is measured on a fixed pattern (it never jitters as the seconds change), the rest as written.
  static func measure(_ f: SROrbFace, snap: SRSnapshot) -> CGFloat {
    let s: String
    if f.liveTimer { s = snap.elapsed(now: Date()) >= 3000 ? "0:00:00" : "00:00" } else { s = f.text }
    let w = (s as NSString).size(withAttributes: [.font: f.softText ? softFont : font]).width
    return ceil(min(w, 130)) + 2
  }
}

// ---------- the orb itself (inside the island row, and the side capsule) ----------
/// Islandview draws this at the trailing end of its row (Island.swift, the one hook beside dockedOrb).
struct SROrbSlot: View {
  @ObservedObject var m: SROrbModel
  let place: SROrbCore.Place
  let ink: Color
  @ViewBuilder static func at(_ place: SROrbCore.Place?, in shape: CGRect, m: SROrbModel, ink: Color) -> some View {
    if let place, m.face != nil {
      SROrbSlot(m: m, place: place, ink: ink)
        .frame(width: place.slot.width, height: place.slot.height)
        .offset(x: place.slot.minX - shape.minX, y: place.slot.minY - shape.minY)
    }
  }
  var body: some View {
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    if let f = m.face {
      TimelineView(.periodic(from: .now, by: 1)) { ctx in
        let e = m.snap.elapsed(now: ctx.date)
        let label = f.liveTimer ? (f.glyph == .pause ? SROrbWords.paused(SROrbCore.spoken(e)) : SROrbWords.recording(SROrbCore.spoken(e))) : f.label
        Button(action: { m.tap() }) {
          HStack(spacing: 6) {
            if place.textW > 0 {
              Text(f.liveTimer ? SRSnapshot.timerText(e) : f.text)
                .font(f.softText ? .system(size: 11.5, weight: .semibold) : .system(size: 12, weight: .heavy)).monospacedDigit()
                .foregroundColor(ink.opacity(f.dimText ? 0.55 : f.softText ? 0.8 : 1)).lineLimit(1).fixedSize()
                .frame(width: place.textW, alignment: .trailing)
            }
            SROrbBall(face: f, d: place.d, calm: calm)
          }
          .frame(width: place.slot.width, height: place.slot.height, alignment: .trailing)
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!f.tappable)
        .accessibilityLabel(label)
        .accessibilityHint(SROrbCore.hint(f, panelOpen: m.panelOpen) ?? "")
        .accessibilityAction(named: SROrbWords.moreControls) { if f.tappable { m.more() } }
      }
      .transition(calm || m.soft ? .opacity : .scale(scale: 0.3, anchor: .trailing).combined(with: .opacity))
    }
  }
}

/// The red ball and its signs. Recording: a gentle breath and a soft ring (none with Reduce Motion). Paused: a hollow ring and two
/// bars, still. Saving: a turning arc (three still dots with Reduce Motion). Saved: a green tick. A problem: an amber mark.
struct SROrbBall: View {
  let face: SROrbFace
  let d: CGFloat
  let calm: Bool
  static let red = Color(red: 1, green: 0.27, blue: 0.23)   // the recorder's red since 1.60
  static let deep = Color(red: 0.78, green: 0.12, blue: 0.09)
  static let green = Color(red: 0.19, green: 0.82, blue: 0.35), amber = Color(red: 1, green: 0.84, blue: 0.04)
  var body: some View {
    ZStack {
      switch face.glyph {
      case .count:
        redBall
        Text("\(face.digit ?? 0)").font(.system(size: d * 0.52, weight: .heavy)).monospacedDigit().foregroundColor(.white)
          .id(face.digit).transition(calm ? .opacity : .scale(scale: 0.4).combined(with: .opacity))
      case .dot:
        TimelineView(.animation(minimumInterval: 1 / 30, paused: calm || !face.pulse)) { ctx in
          let ph = (ctx.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 2.4)) / 2.4
          let breath = face.pulse && !calm ? 0.9 + 0.1 * (0.5 + 0.5 * sin(ph * 2 * .pi)) : 1
          ZStack {
            if face.pulse && !calm {
              Circle().stroke(Self.red.opacity(0.75 * max(0, 1 - ph / 0.7)), lineWidth: 1.5).scaleEffect(1 + 0.32 * min(1, ph / 0.7))
            }
            redBall.brightness(breath - 1)
          }
        }
      case .pause:
        Circle().fill(Color(white: 0.11)).overlay(Circle().stroke(Self.red, lineWidth: 1.5))
        HStack(spacing: d * 0.12) { ForEach(0..<2, id: \.self) { _ in RoundedRectangle(cornerRadius: 1).fill(Color.white).frame(width: max(2, d * 0.1), height: d * 0.38) } }
      case .spin:
        Circle().fill(Color(white: 0.11)).overlay(Circle().stroke(Color.white.opacity(0.25), lineWidth: 1.5))
        if calm {
          Text("...").font(.system(size: d * 0.42, weight: .heavy)).foregroundColor(.white).offset(y: -d * 0.12)
        } else {
          TimelineView(.animation(minimumInterval: 1 / 30)) { ctx in
            Circle().trim(from: 0, to: 0.28).stroke(Color.white, style: StrokeStyle(lineWidth: 2, lineCap: .round)).padding(d * 0.14)
              .rotationEffect(.degrees(ctx.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 0.9) / 0.9 * 360))
          }
        }
      case .check:
        Circle().fill(Color(white: 0.11)).overlay(Circle().stroke(Self.green, lineWidth: 1.5))
        Image(systemName: "checkmark").font(.system(size: d * 0.42, weight: .bold)).foregroundColor(Self.green)
      case .alert:
        Circle().fill(Color(white: 0.11)).overlay(Circle().stroke(Self.amber, lineWidth: 1.5))
        Text("!").font(.system(size: d * 0.56, weight: .black)).foregroundColor(Self.amber)
      }
    }
    .frame(width: d, height: d)
    .accessibilityHidden(true)
  }
  private var redBall: some View {
    Circle().fill(RadialGradient(colors: [Color(red: 1, green: 0.61, blue: 0.57), Self.red, Self.deep], center: UnitPoint(x: 0.36, y: 0.3), startRadius: 0, endRadius: d * 0.62))
      .overlay(Circle().stroke(Color.white.opacity(0.28), lineWidth: 0.5))
      .shadow(color: Self.red.opacity(0.45), radius: 4)
  }
}

/// Layouts with no row for the orb (the island in the menu bar, the slim or halo notch): the orb and its words in a small black
/// capsule beside the island, where the old capsule was. Still the one badge for the take.
final class SROrbSide {
  private var win: IslandPanel?
  private(set) var frame: NSRect?
  static let h: CGFloat = 24, gap: CGFloat = 6, margin: CGFloat = 2
  func show(anchor a: (shape: NSRect, bubbleY: CGFloat, screen: CGRect, panel: NSWindow), model m: SROrbModel) {
    let w = ceil(18 + (m.textW > 0 ? 6 + m.textW : 0) + 18)   // the orb (18), the words, 9 in on each side
    let win = window(level: a.panel.level, m: m)
    let leftRoom = a.shape.minX - Self.gap - (a.screen.minX + 4), rightRoom = a.screen.maxX - 4 - (a.shape.maxX + Self.gap)
    let f: CGRect
    if w <= leftRoom { f = CGRect(x: a.shape.minX - Self.gap - w, y: a.bubbleY, width: w, height: Self.h) }
    else if w <= rightRoom { f = CGRect(x: a.shape.maxX + Self.gap, y: a.bubbleY, width: w, height: Self.h) }
    else { f = CGRect(x: max(a.screen.minX + 4, min(a.shape.maxX - w, a.screen.maxX - 4 - w)), y: a.shape.minY - Self.gap - Self.h, width: w, height: Self.h) }
    frame = f
    let full = f.insetBy(dx: -Self.margin, dy: -Self.margin).integral
    if win.frame != full { win.setFrame(full, display: true) }
    if !win.isVisible { win.orderFrontRegardless() }
  }
  func hide() { frame = nil; if let w = win, w.isVisible { w.orderOut(nil) } }
  private func window(level: NSWindow.Level, m: SROrbModel) -> IslandPanel {
    if let w = win { if w.level != level { w.level = level }; return w }
    let p = IslandPanel(contentRect: NSRect(x: 0, y: 0, width: 80, height: 28), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = false; p.level = level
    p.hidesOnDeactivate = false; p.isReleasedWhenClosed = false; p.collectionBehavior = IslandPlace.spaces
    p.contentView = IslandHost(rootView: SROrbSideView(m: m))
    if ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil { p.alphaValue = 0 }
    win = p
    return p
  }
}
struct SROrbSideView: View {
  @ObservedObject var m: SROrbModel
  var body: some View {
    GeometryReader { g in
      let d: CGFloat = 18, w = max(d, g.size.width - 2 * SROrbSide.margin - 18)
      if let p = SROrbCore.place(row: CGRect(x: 0, y: 0, width: w, height: SROrbSide.h), padding: 0, textW: m.textW) {
        SROrbSlot(m: m, place: SROrbCore.Place(orb: CGRect(x: p.orb.minX, y: (SROrbSide.h - d) / 2, width: d, height: d), slot: p.slot, textW: p.textW), ink: .white)
          .frame(width: w, height: SROrbSide.h)
          .padding(.horizontal, 9)
          .background(Capsule().fill(Color.black))
          .overlay(Capsule().stroke(Color.white.opacity(0.14), lineWidth: 0.8))
          .padding(SROrbSide.margin)
      }
    }
    .environment(\.colorScheme, .dark)
  }
}

// ---------- the recorder panel: glass and ink, hangs from the island under the orb ----------
/// Its own small window that never becomes key (IslandPanel), so it never takes the keyboard from anyone, 1Password and Signal
/// included. A click anywhere else closes it through mouse only monitors that never swallow anything. Esc closes it through the
/// existing keyboard tap (main.swift, beside the Tab list's Esc; the tap is off while 1Password or Signal is in front): the panel has
/// no key monitor of its own (Gate 2 round 3). Ordered out when closed (Mission Control shows nothing of it). Same window kind and
/// sharing as the old capsule had.
final class SROrbPanel {
  // Esc from the keyboard tap's thread: true while the panel is open.
  private static let upLock = NSLock()
  private static var upFlag = false
  static var upNow: Bool { upLock.lock(); defer { upLock.unlock() }; return upFlag }
  private static func markUp(_ v: Bool) { upLock.lock(); upFlag = v; upLock.unlock() }
  /// Esc from the keyboard tap (main.swift): the open panel closes. The Esc itself is left for the app in front.
  static func escFromTap() { DispatchQueue.main.async { ScreenRecIsland.shared.panel.close(.esc) } }
  private(set) var isOpen = false
  private var win: IslandPanel?
  private var monitors: [Any] = []
  private var watch: Timer?
  private var onOrb: (NSPoint) -> Bool = { _ in false }
  private weak var m: SROrbModel?
  private(set) var lastClose: SROrbCore.Close?
  static let margin: CGFloat = 18

  func open(anchor a: (shape: NSRect, bubbleY: CGFloat, screen: CGRect, panel: NSWindow), orb: NSRect, model: SROrbModel, reduceMotion calm: Bool, onOrb: @escaping (NSPoint) -> Bool) {
    guard !isOpen else { return }
    isOpen = true; m = model; self.onOrb = onOrb; lastClose = nil
    SROrbPanel.markUp(true)
    let w = window(level: a.panel.level, m: model)
    place(w, anchor: a, orb: orb)
    model.panelShown = false
    w.orderFrontRegardless()
    DispatchQueue.main.async { withAnimation(calm ? .easeOut(duration: 0.18) : .spring(response: 0.45, dampingFraction: 0.74)) { model.panelShown = true } }
    startWatching()
  }
  func follow(anchor a: (shape: NSRect, bubbleY: CGFloat, screen: CGRect, panel: NSWindow), orb: NSRect) {
    guard isOpen, let w = win else { return }
    if w.level != a.panel.level { w.level = a.panel.level }
    place(w, anchor: a, orb: orb)
  }
  func close(_ why: SROrbCore.Close) {
    guard isOpen else { return }
    isOpen = false; lastClose = why
    SROrbPanel.markUp(false)
    stopWatching()
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    m?.panelOpen = false
    withAnimation(calm ? .easeOut(duration: 0.16) : .easeIn(duration: 0.2)) { m?.panelShown = false }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.24) { [weak self] in
      guard let self, !self.isOpen else { return }
      self.win?.orderOut(nil)
    }
  }
  private func place(_ w: IslandPanel, anchor a: (shape: NSRect, bubbleY: CGFloat, screen: CGRect, panel: NSWindow), orb: NSRect) {
    guard let m else { return }
    let lines = m.note.map { max(1, Int(ceil(Double($0.count) / 44))) } ?? 0
    let h = SROrbCore.panelH(actions: m.actions.count, noteLines: lines)
    let f = SROrbCore.panelFrame(islandShape: a.shape, orb: orb, screen: a.screen, h: h)
    m.growX = SROrbCore.growFrom(panel: f, orb: orb)
    let full = f.insetBy(dx: -Self.margin, dy: -Self.margin).integral
    if w.frame != full { w.setFrame(full, display: true) }
  }
  private func startWatching() {
    guard monitors.isEmpty else { return }
    // mouse only: no key is ever delivered to these monitors (Esc comes through the keyboard tap, SROrbPanel.escFromTap)
    if let g = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown], handler: { [weak self] _ in
      DispatchQueue.main.async { self?.close(.clickAway) }
    }) { monitors.append(g) }
    if let l = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown], handler: { [weak self] e in
      guard let self, e.window !== self.win else { return e }
      if self.onOrb(NSEvent.mouseLocation) { return e }   // the orb's own tap closes it (a second tap)
      DispatchQueue.main.async { self.close(.clickAway) }
      return e
    }) { monitors.append(l) }
    let t = Timer(timeInterval: 0.5, repeats: true) { [weak self] tm in
      guard let self, self.isOpen else { tm.invalidate(); return }
      if MacState.locked() { self.close(.locked) }
      else if Protected.front, !BuildRules.now.islandOverProtected { self.close(.protectedFront) }
    }
    RunLoop.main.add(t, forMode: .common); watch = t
  }
  private func stopWatching() { monitors.forEach { NSEvent.removeMonitor($0) }; monitors = []; watch?.invalidate(); watch = nil }
  private func window(level: NSWindow.Level, m: SROrbModel) -> IslandPanel {
    if let w = win { if w.level != level { w.level = level }; return w }
    let p = IslandPanel(contentRect: NSRect(x: 0, y: 0, width: SROrbCore.panelW, height: 200), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = false; p.level = level
    p.hidesOnDeactivate = false; p.isReleasedWhenClosed = false; p.collectionBehavior = IslandPlace.spaces
    p.contentView = IslandHost(rootView: SROrbPanelView(m: m))
    if ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil { p.alphaValue = 0 }
    win = p
    return p
  }
}

struct SROrbPanelView: View {
  @ObservedObject var m: SROrbModel
  private let dim = Color(white: 0.96).opacity(0.62)
  var body: some View {
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    ZStack(alignment: .top) {
      if m.panelShown {
        card(calm: calm)
          .transition(calm ? .opacity : .scale(scale: 0.12, anchor: UnitPoint(x: m.growX, y: 0)).combined(with: .opacity))
      }
    }
    .padding(SROrbPanel.margin)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    .environment(\.colorScheme, .dark)
  }
  private func card(calm: Bool) -> some View {
    let paused = m.snap.state == .paused
    let shape = RoundedRectangle(cornerRadius: 22, style: .continuous)
    return VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 8) {
        Circle().fill(paused ? Color.clear : SROrbBall.red).overlay(Circle().stroke(SROrbBall.red, lineWidth: paused ? 1.5 : 0)).frame(width: 9, height: 9)
        Text(m.head).font(.system(size: 13, weight: .bold)).lineLimit(1).fixedSize()
        Spacer(minLength: 8)
        if let n = m.meeting { Text(n).font(.system(size: 12.5)).foregroundColor(dim).lineLimit(1).truncationMode(.tail) }
      }
      .frame(height: 18)
      TimelineView(.periodic(from: .now, by: 1)) { ctx in
        Text(m.counting ? "\(m.count ?? 0)" : SRSnapshot.timerText(m.snap.state == .stopping ? 0 : m.snap.elapsed(now: ctx.date)))
          .font(.system(size: 38, weight: .bold)).monospacedDigit()
          .foregroundColor(Color(white: 0.96).opacity(paused ? 0.55 : 1))
          .accessibilityLabel(m.counting ? SROrbWords.count(m.count ?? 0) : SROrbCore.spoken(m.snap.elapsed(now: ctx.date)))
      }
      .frame(height: 44, alignment: .leading)
      HStack(spacing: 12) {
        Text(m.mode).fontWeight(.semibold).foregroundColor(Color(white: 0.96))
        Text(m.folder).foregroundColor(dim).lineLimit(1).truncationMode(.middle)
      }
      .font(.system(size: 12)).frame(height: 16)
      if let n = m.note { Text(n).font(.system(size: 12)).foregroundColor(SROrbBall.amber).fixedSize(horizontal: false, vertical: true) }
      if !m.actions.isEmpty {
        HStack(spacing: 8) { ForEach(m.actions, id: \.self) { a in button(a) } }.frame(height: 36)
      }
      Text(SROrbWords.escCloses).font(.system(size: 11)).foregroundColor(Color(white: 0.96).opacity(0.42)).frame(maxWidth: .infinity).frame(height: 14)
    }
    .padding(EdgeInsets(top: 14, leading: 16, bottom: 16, trailing: 16))
    .frame(width: SROrbCore.panelW, alignment: .leading)
    .background(shape.fill(Color(white: 0.06).opacity(0.72)))
    .background(shape.fill(.ultraThinMaterial))
    .overlay(shape.stroke(Color.white.opacity(0.12), lineWidth: 1))
    .shadow(color: .black.opacity(0.55), radius: 16, y: 8)
    .foregroundColor(Color(white: 0.96))
    .accessibilityElement(children: .contain)
    .accessibilityLabel(SROrbWords.panel)
  }
  @ViewBuilder private func button(_ a: SROrbAction) -> some View {
    let stop = a == .stop
    Button(action: { m.act(a) }) {
      HStack(spacing: 7) {
        switch a {
        case .pause: HStack(spacing: 3) { ForEach(0..<2, id: \.self) { _ in RoundedRectangle(cornerRadius: 1).frame(width: 2.5, height: 10) } }
        case .resume: Image(systemName: "play.fill").font(.system(size: 10, weight: .bold))
        case .stop: RoundedRectangle(cornerRadius: 2).frame(width: 9, height: 9)
        }
        Text(a == .pause ? SRWords.pause : a == .resume ? SRWords.resume : SRWords.stop).font(.system(size: 13.5, weight: .bold)).lineLimit(1).fixedSize()
      }
      .foregroundColor(.white)
      .frame(maxWidth: .infinity, minHeight: 36)
      .background(Capsule().fill(stop ? SROrbBall.red : Color.white.opacity(0.14)))
      .contentShape(Capsule())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(a == .pause ? SROrbWords.pauseLabel : a == .resume ? SROrbWords.resumeLabel : SROrbWords.stopLabel)
  }
}

/// Where the orb goes in the island's own row: the docked Dynamic Orb's row (IslandModel.orbitPlacement), its trailing end.
extension IslandModel {
  func recOrbPlace(in shape: CGRect, textW: CGFloat) -> SROrbCore.Place? {
    guard !inBar else { return nil }
    let row: CGRect
    let padding: CGFloat
    if pill {
      row = CGRect(x: shape.minX, y: shape.minY + (expanded ? 6 : 0), width: shape.width, height: min(pillH, shape.height))
      padding = expanded ? 16 : st.pillLook.compact ? (trimmed ? 12 : 10) : (trimmed ? 16 : 12)
    } else {
      let parts = notchParts()
      row = CGRect(x: shape.midX - parts.bodyW / 2, y: shape.minY + parts.neckH + (expanded ? 6 : 0), width: parts.bodyW, height: min(30, parts.bodyH))
      padding = expanded ? 16 : trimmed ? 14 : 12
    }
    return SROrbCore.place(row: row, padding: padding, textW: SROrbCore.showsText(expanded: expanded) ? textW : 0)
  }
}

/// The shared island queue (IslandQueue.swift) as the recorder's cards use it.
final class SRRealQueue: SRQueueAPI {
  func enqueue(id: String, ttl: TimeInterval?, show: @escaping () -> Void, visible: @escaping () -> Bool, close: @escaping () -> Void, dropped: @escaping () -> Void) -> IslandQueueCore.Outcome {
    IslandQueue.shared.enqueue(id: id, kind: "screenrec", priority: .normal, ttl: ttl, show: show, visible: visible, close: close, dropped: dropped)
  }
  func finish(_ id: String) { IslandQueue.shared.finish(id) }
}
