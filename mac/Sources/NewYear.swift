import AppKit

// The New Year on this Mac (24 Dec 2026, for 1 January): which start-up scene a start gets (Cake.swift plays it), the mark that is
// kept, and the small moment on the island for an app that is open at midnight. The rule is NewYearCore.swift.
//  - ONE switch: in the build by itself from version 2.00, or by the page's flag VITE_NEW_YEAR (1 or 0) that build.sh writes into the
//    app. Without it nothing here runs: no timer, no mark, every start as before.
//  - The mark is written before the scene is shown, and given back if it never came on screen. If it cannot be kept, the scene may come
//    again; it never stops a start.
//  - At midnight itself: the island says "Happy New Year" for four seconds, a thin line of light goes round it once. Silent, nothing to
//    click, his work is never covered. Not in a call or a recording, not over 1Password or Signal, not in private mode, Do Not Disturb,
//    Sentry, sleep, a locked or sleeping screen, a full screen app or while a card is out. Then it does not come later either: the scene
//    at the next start is the celebration.
//  - To try it before 1 January without touching the clock: a build made with NEW_YEAR_TRY=1 (Info.plist MasterNewYearTry). It plays the whole
//    scene at every start, and the moment on the island 20 seconds after it. A release build never has that key (release checks: build.sh).
final class NewYear {
  static let shared = NewYear()
  static let words = "Happy New Year"
  static let momentSeconds = 4.0
  /// The switch and the kept years (NewYearMarks.swift). No store in a self test copy, so a test never changes the real ones.
  private let marks = NewYearMarks(version: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
                                   flag: Bundle.main.object(forInfoDictionaryKey: NewYearCore.flagKey) as? String,
                                   trying: Bundle.main.object(forInfoDictionaryKey: "MasterNewYearTry") as? String == "1",
                                   store: ProcessInfo.processInfo.environment["PS_SELFTEST"] == nil ? .standard : nil)
  private var timer: Timer?
  private var lastLook = Date()
  private var watching = false
  private var asleep = false

  /// In a call or a recording a start keeps the snow, and the first one of the year waits for a better moment.
  func start(replay: Bool) -> NewYearCore.Scene {
    if !replay, Mic.inUse || ScreenRec.shared.controller?.snapshot.isRecording == true { return .none }
    return marks.start(replay: replay)
  }
  func unseen() { marks.unseen() }

  // MARK: the moment on the island

  /// Once, at launch (main.swift).
  func watch() {
    guard marks.exists, !watching, marks.store != nil else { return }
    watching = true
    if marks.trying { Timer.scheduledTimer(withTimeInterval: 20, repeats: false) { [weak self] _ in self?.say() } }
    let ws = NSWorkspace.shared.notificationCenter
    ws.addObserver(forName: NSWorkspace.screensDidSleepNotification, object: nil, queue: .main) { [weak self] _ in self?.asleep = true }
    ws.addObserver(forName: NSWorkspace.screensDidWakeNotification, object: nil, queue: .main) { [weak self] _ in self?.asleep = false }
    ws.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in self?.look() }
    for n in [Notification.Name.NSSystemClockDidChange, .NSSystemTimeZoneDidChange] {
      NotificationCenter.default.addObserver(forName: n, object: nil, queue: .main) { [weak self] _ in self?.look() }
    }
    lastLook = Date()
    arm()
  }
  /// Set for the next 1 January here, and looked at again whenever the Mac wakes or its clock or zone changes.
  private func arm() {
    timer?.invalidate(); timer = nil
    var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone.current
    guard let next = c.nextDate(after: Date(), matching: DateComponents(month: 1, day: 1, hour: 0, minute: 0, second: 0), matchingPolicy: .nextTime) else { return }
    let t = Timer(fire: next.addingTimeInterval(0.05), interval: 0, repeats: false) { [weak self] _ in self?.look() }
    timer = t
    RunLoop.main.add(t, forMode: .common)
  }
  private func look() {
    NSTimeZone.resetSystemTimeZone()
    let now = Date(), was = lastLook
    lastLook = now
    defer { arm() }
    let raw = marks.store?.string(forKey: NewYearCore.saidKey), zone = TimeZone.current
    guard NewYearCore.isMoment(was: was, now: now, zone: zone, said: NewYearCore.read(raw), busy: false), let y = NewYearCore.day(now, zone)?.y else { return }
    marks.store?.set(NewYearCore.adding(raw, y), forKey: NewYearCore.saidKey)   // once, also when something speaks against it now
    if let why = busy() { masterLog("Master New Year: nothing on the island (\(why))") } else { say() }
  }
  /// Why the island keeps quiet right now, or nil. The same signs the island's other cards go by.
  private func busy() -> String? {
    let isl = Island.shared, now = Date().timeIntervalSince1970
    if Protected.front { return "protected" }
    if Mic.inUse { return "call" }
    if ScreenRec.shared.controller?.snapshot.isRecording == true { return "recording" }
    if IslandAwayCore.current(isl.model.st.meets, now: now)?.real == true { return "meeting" }
    if PrivateHold.shared.on || isl.model.st.priv { return "private" }
    if DND.shared.mutes("island") || DND.shared.lullSilences { return "quiet" }
    if let w = IslandIntroCore.blocked(IslandIntro.facts()), w != "off" { return w }
    if MacState.locked() || asleep { return "locked" }
    if Cake.shared.kind != nil || IslandCheckIn.shared.isOpen || DayCardWindow.shared.isOpen || IslandQueue.shared.activeId != nil { return "card" }
    if isl.shapeOnScreen() == nil { return "no island" }
    return nil
  }
  private func say() { SetupIsland.shared.newYear(Self.words, seconds: Self.momentSeconds) }
}
