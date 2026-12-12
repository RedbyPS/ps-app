import AppKit
import AVFoundation
import CoreGraphics
import CryptoKit
import UniformTypeIdentifiers

/// Schedules the calendar snapshot in memory. No EventKit permission or second calendar read.
final class MeetingReminders {
  static let shared = MeetingReminders()
  typealias Event = MeetingReminderEvent
  typealias Rules = MeetingReminderRules
  private enum Mark: String { case alarm, alarmUnavailable, headsUp, dismissed, opened }
  private struct Attempt { var count: Int; var againAt: Double }
  private struct Ring {
    let request: UUID
    let key: Event.Key
    let stopAt: Double
    var token: UUID?
    var player: AVAudioPlayer?
  }

  var toPage: (([String: Any], Double) -> Void)?
  var beforePicker: (() -> Void)?
  private var plan: MeetingReminderPlan?
  private var received = 0.0
  private var startNotBefore = 0.0
  private var attempts: [Event.Key: Attempt] = [:]
  private var ring: Ring?
  private var idleCard: (key: Event.Key, until: Double, status: String)?
  private var chime: (key: Event.Key, player: AVAudioPlayer, token: UUID)?
  private var timer: DispatchWorkItem?
  private var screenLocked = false
  private var systemSleeping = false
  private var sessionInactive = false
  private var picker: NSOpenPanel?
  private var soundGeneration = UUID()
  private var suppressChoice: Set<Event.Key> = []
  private let soundQueue = DispatchQueue(label: "ps.meeting-sound", qos: .userInitiated)
  private let test = ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil
  private let card = MeetingReminderWindow()
  private let defaults = UserDefaults.standard
  private let marksKey = "meetingReminders.history"
  private let autoKey = "meetingReminders.autoOpen"
  private let soundKey = "meetingReminders.soundName"
  private lazy var marks = test ? [:] : defaults.dictionary(forKey: marksKey) as? [String: Double] ?? [:]
  private var now: Double { Date().timeIntervalSince1970 * 1000 }

  private init() {
    guard !test else { return }
    // These session signals contain no input or app data.
    screenLocked = (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool == true
    let ws = NSWorkspace.shared.notificationCenter
    ws.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: .main) { [weak self] _ in
      self?.systemSleeping = true
      self?.evaluate()
    }
    ws.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in
      self?.systemSleeping = false
      self?.evaluate()
    }
    ws.addObserver(forName: NSWorkspace.sessionDidResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
      self?.sessionInactive = true
      self?.evaluate()
    }
    ws.addObserver(forName: NSWorkspace.sessionDidBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
      self?.sessionInactive = false
      self?.evaluate()
    }
    let dn = DistributedNotificationCenter.default()
    dn.addObserver(forName: .init("com.apple.screenIsLocked"), object: nil, queue: .main) { [weak self] _ in
      self?.screenLocked = true
      self?.evaluate()
    }
    dn.addObserver(forName: .init("com.apple.screenIsUnlocked"), object: nil, queue: .main) { [weak self] _ in
      self?.screenLocked = false
      self?.evaluate()
    }
    NotificationCenter.default.addObserver(forName: .NSSystemClockDidChange, object: nil, queue: .main) { [weak self] _ in self?.evaluate() }
    DND.shared.onChange.append { [weak self] in self?.evaluate() }
    PrivateHold.shared.watch { [weak self] in self?.evaluate() }
  }

  func receive(_ message: [String: Any], unlocked: Bool) {
    guard !test, message["version"] as? Int == MeetingReminderPlan.version else { return }
    let incoming = unlocked ? MeetingReminderPlan.parse(message, now: now) : nil
    if incoming == nil || plan?.account != incoming?.account { clear() }
    plan = incoming
    received = now
    // A refresh sends the complete plan followed by any already synced dismissals.
    startNotBefore = received + 120
    let keys = Set(incoming?.events.map(\.key) ?? [])
    attempts = attempts.filter { keys.contains($0.key) }
    suppressChoice.formIntersection(keys)
    if let idleCard, !keys.contains(idleCard.key) { self.idleCard = nil }
    if let chime, !keys.contains(chime.key) { stopChime() }
    if let selected = card.selectedKey, !keys.contains(selected) { card.hide() }
    evaluate()
  }

  func clear() {
    plan = nil
    timer?.cancel()
    timer = nil
    stopRing()
    stopChime()
    idleCard = nil
    attempts.removeAll()
    suppressChoice.removeAll()
    card.hide()
  }

  func contextChanged() { evaluate() }
  func wantsBridgeDelivery(for account: String) -> Bool { !test && plan?.account == account }

  private var privateOrProtected: Bool { Protected.front || PrivateHold.shared.on || plan?.privateMode == true }
  private var sleeping: Bool { systemSleeping || sessionInactive }
  private var autoOpen: Rules.AutoOpen { Rules.AutoOpen(rawValue: defaults.string(forKey: autoKey) ?? "") ?? .ask }
  private var audioAllowed: Bool {
    guard let plan else { return false }
    // PS 1.88 Gate 2 ruling: a Lullaby sleep holds this sound only until the wake time, like the reminder itself.
    return plan.sound && plan.volume > 0 && !plan.soundHeld(at: now) && !DND.shared.mutesMeetingSound
  }
  private var actionable: Bool {
    guard let plan else { return false }
    return !test && !sleeping && !screenLocked && !privateOrProtected && !SleepScreen.shared.isUp
      && !plan.alertHeld(at: now) && !DND.shared.mutes("meetings") && now - received < Rules.planLifetime
  }

  private func evaluate() {
    timer?.cancel()
    timer = nil
    guard !test, let plan else { return }
    let now = self.now
    guard now - received < Rules.planLifetime, now >= received - 3000 else { clear(); return }
    // Never sample the activity clock while a protected app is frontmost.
    let held = privateOrProtected || sleeping || plan.alertHeld(at: now) || DND.shared.mutes("meetings")
    guard !held else {
      stopRing()
      stopChime()
      card.hide()
      schedule([received + Rules.planLifetime, plan.dndUntil], now: now)
      return
    }
    let idle = CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: CGEventType(rawValue: ~0)!)
    let events = plan.events.filter { $0.end > now && !has(.dismissed, event: $0, account: plan.account) }
    if let ring {
      if !audioAllowed || now >= ring.stopAt || !events.contains(where: { $0.key == ring.key && now < $0.start - Rules.activeLead }) {
        stopRing()
        if let idleCard, idleCard.key == ring.key, idleCard.status == "Meeting alarm" {
          self.idleCard = (idleCard.key, idleCard.until, "Meeting reminder")
        }
      } else if ring.player?.isPlaying == false {
        stopRing()
        idleCard = (ring.key, idleCard?.until ?? ring.stopAt, "Meeting alarm interrupted")
      }
    }
    if !audioAllowed || screenLocked || SleepScreen.shared.isUp { stopChime() }
    if now < startNotBefore {
      schedule([startNotBefore], now: now)
      return
    }

    let early = events.filter { Rules.idleEligible($0, plan: plan, now: now, idleSeconds: idle) }
    if ring == nil, idleCard?.until ?? 0 <= now,
       let event = early.first(where: { !has(.alarm, event: $0, account: plan.account) && !has(.alarmUnavailable, event: $0, account: plan.account) }) {
      if !audioAllowed {
        markAlarms(event, in: early, plan: plan)
        idleCard = (event.key, Rules.idleDeadline(event, plan), "Meeting reminder")
      } else if attempts[event.key]?.againAt ?? 0 <= now {
        beginRing(event, plan: plan)
      }
    }
    let near = screenLocked ? [] : events.filter { Rules.headsUpEligible($0, plan: plan, now: now, idleSeconds: idle) }
    if actionable, let first = near.first {
      let selected = card.selectedKey.flatMap { key in near.first { $0.key == key } } ?? first
      present(.headsUp, events: near, selected: selected, text: "Starting soon")
      if card.isVisible, !has(.headsUp, event: first, account: plan.account) {
        near.forEach { mark(.headsUp, event: $0, account: plan.account) }
        if audioAllowed { beginChime(first, level: plan.volume) }
        // One browser opening per overlapping set, and only after a previous explicit local opt-in.
        if autoOpen == .allow, !suppressChoice.contains(first.key), !has(.opened, event: first, account: plan.account),
           let link = Rules.automaticLink(first.link) {
          events.filter { Rules.overlaps($0, first) }.forEach { mark(.opened, event: $0, account: plan.account) }
          openBrowser(link)
        }
      }
    } else if actionable, let alarm = idleCard, alarm.until > now,
              let selected = events.first(where: { $0.key == alarm.key && $0.start > now }) {
      let collisions = events.filter { $0.key == selected.key || ($0.start > now && Rules.overlaps($0, selected) && $0.start - now <= plan.idleLeadMinutes * 60_000) }
      present(.idle, events: collisions, selected: collisions.first(where: { $0.key == card.selectedKey }) ?? selected, text: alarm.status)
    } else {
      card.hide()
    }
    let deadlines = events.flatMap { [Rules.idleDue($0, plan), Rules.idleDeadline($0, plan), $0.start - Rules.activeLead, $0.start, $0.end] }
    let needsCheck = ring != nil || !near.isEmpty || !early.isEmpty || events.contains { now >= $0.start - Rules.activeLead && now < $0.start }
    schedule(deadlines + [received + Rules.planLifetime, plan.dndUntil, idleCard?.until ?? 0, ring?.stopAt ?? 0,
                          attempts.values.map(\.againAt).filter { $0 > now }.min() ?? 0, needsCheck ? now + 1000 : 0], now: now)
  }

  private func schedule(_ dates: [Double], now: Double) {
    guard let next = dates.filter({ $0 > now }).min() else { return }
    let work = DispatchWorkItem { [weak self] in self?.evaluate() }
    timer = work
    DispatchQueue.main.asyncAfter(deadline: .now() + max(0.025, (next - now) / 1000), execute: work)
  }

  private func beginRing(_ event: Event, plan: MeetingReminderPlan) {
    let start = now
    let count = (attempts[event.key]?.count ?? 0) + 1
    attempts[event.key] = Attempt(count: count, againAt: start + Rules.retryDelay)
    let request = UUID()
    ring = Ring(request: request, key: event.key, stopAt: min(start + Rules.ringLimit, event.start - Rules.activeLead))
    let custom = defaults.string(forKey: soundKey) != nil ? soundFile : nil
    soundQueue.async { [weak self] in
      let player = Self.makeAlarm(custom)
      DispatchQueue.main.async { [weak self] in
        guard let self, self.ring?.request == request else { return }
        self.startPreparedRing(event, plan: plan, player: player)
      }
    }
  }

  private func startPreparedRing(_ event: Event, plan: MeetingReminderPlan, player: AVAudioPlayer?) {
    let deadline = Rules.idleDeadline(event, plan)
    guard !privateOrProtected, !sleeping, audioAllowed, now < deadline,
          self.plan?.events.contains(where: { $0.key == event.key }) == true else {
      stopRing()
      evaluate()
      return
    }
    guard let player, let token = AlarmOutputLease.shared.acquireIdleMeeting(onPreempt: { [weak self] in
      guard let self else { return }
      if self.ring?.player != nil {
        self.idleCard = (event.key, self.idleCard?.until ?? self.now, "Meeting alarm interrupted")
      }
      self.stopRing()
      self.evaluate()
    }, completion: { [weak self] token, output in
      guard let self, self.ring?.token == token else { return }
      let firedAt = self.now
      guard let latest = self.plan, latest.account == plan.account, !self.privateOrProtected, !self.sleeping,
            firedAt < deadline, firedAt < (self.ring?.stopAt ?? 0), self.audioAllowed,
            !latest.alertHeld(at: firedAt), !DND.shared.mutes("meetings"),
            let current = latest.events.first(where: { $0.key == event.key }),
            !self.has(.dismissed, event: current, account: latest.account) else {
        self.stopRing()
        self.evaluate()
        return
      }
      let idle = CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: CGEventType(rawValue: ~0)!)
      guard Rules.idleEligible(current, plan: latest, now: firedAt, idleSeconds: idle) else {
        self.stopRing()
        self.evaluate()
        return
      }
      guard output == .ready, player.play(), player.isPlaying else {
        player.stop()
        self.failedAlarm(current, plan: latest)
        self.evaluate()
        return
      }
      self.ring?.player = player
      let playingAt = self.now
      let expires = min(playingAt + Rules.idleWindow, current.start - Rules.activeLead)
      self.markAlarms(current, in: latest.events.filter { Rules.idleEligible($0, plan: latest, now: playingAt, idleSeconds: idle) }, plan: latest)
      self.idleCard = (current.key, expires, "Meeting alarm")
      if latest.linkedPhoneAlarm {
        self.send("meetingReminderFired", event: current, account: latest.account, field: "firedAt", at: playingAt, expires: expires)
      }
      self.evaluate()
    }) else { failedAlarm(event, plan: plan); evaluate(); return }
    ring?.token = token
  }

  private func failedAlarm(_ event: Event, plan: MeetingReminderPlan) {
    stopRing()
    if (attempts[event.key]?.count ?? 0) >= Rules.attempts {
      mark(.alarmUnavailable, event: event, account: plan.account)
      idleCard = (event.key, Rules.idleDeadline(event, plan), "Alarm audio unavailable")
    }
  }

  private func markAlarms(_ selected: Event, in events: [Event], plan: MeetingReminderPlan) {
    mark(.alarm, event: selected, account: plan.account)
    events.filter { $0.key != selected.key && Rules.overlaps($0, selected) }.forEach { mark(.alarm, event: $0, account: plan.account) }
  }

  private func stopRing() {
    guard let current = ring else { return }
    ring = nil
    current.player?.stop()
    if let token = current.token { AlarmOutputLease.shared.release(token) }
  }

  private func beginChime(_ event: Event, level: Double) {
    guard ring == nil, chime == nil, let player = try? AVAudioPlayer(data: Self.headsUpWav) else { return }
    player.volume = Float(level)
    guard let token = AlarmOutputLease.shared.acquire(owner: .meeting, volume: nil, onPreempt: { [weak self] in
      self?.stopChime()
    }, completion: { [weak self] token, _ in
      guard let self, self.chime?.token == token else { return }
      guard self.actionable, self.audioAllowed, player.play() else { self.stopChime(); return }
      DispatchQueue.main.asyncAfter(deadline: .now() + player.duration + 0.1) { [weak self] in
        if self?.chime?.token == token { self?.stopChime() }
      }
    }) else { return }
    chime = (event.key, player, token)
  }

  private func stopChime() {
    guard let current = chime else { return }
    chime = nil
    current.player.stop()
    AlarmOutputLease.shared.release(current.token)
  }

  func remoteDismiss(_ message: [String: Any]) {
    guard !test, let plan, let event = Rules.dismissEvent(message, plan: plan, now: now) else { return }
    applyDismiss(event, account: plan.account)
    evaluate()
  }

  private func applyDismiss(_ event: Event, account: String) {
    mark(.dismissed, event: event, account: account)
    if ring?.key == event.key { stopRing() }
    if idleCard?.key == event.key { idleCard = nil }
    if chime?.key == event.key { stopChime() }
    attempts[event.key] = nil
  }

  private func present(_ mode: MeetingReminderWindow.Mode, events: [Event], selected: Event, text: String) {
    let ask = mode == .headsUp && autoOpen == .ask && !suppressChoice.contains(selected.key)
      && Rules.automaticLink(selected.link) != nil
    card.show(mode, events: events, selected: selected, status: text, ask: ask,
              selectionChanged: { [weak self] in self?.evaluate() }, action: { [weak self] key, action in
      self?.act(key, action)
    })
  }

  private func act(_ key: Event.Key, _ action: MeetingReminderWindow.Action) {
    guard actionable, let plan, let event = plan.events.first(where: { $0.key == key }), event.end > now,
          !has(.dismissed, event: event, account: plan.account) else { evaluate(); return }
    switch action {
    case .dismiss:
      let at = now
      applyDismiss(event, account: plan.account)
      if plan.linkedPhoneAlarm && at < event.start + Rules.activeLead,
         at >= Rules.idleDue(event, plan) - 30_000 {
        send("meetingReminderDismissed", event: event, account: plan.account, field: "dismissedAt", at: at,
             expires: event.start + Rules.activeLead)
      }
    case .join:
      if let url = event.link { openBrowser(url) }
    case .copy:
      if let url = event.link { Self.copy(url); card.showCopied(for: key) }
    case .manual, .allow:
      suppressChoice.formUnion(plan.events.filter { Rules.overlaps($0, event) }.map(\.key))
      setAuto(action == .allow ? .allow : .never)
    }
    evaluate()
  }

  private func send(_ type: String, event: Event, account: String, field: String, at: Double, expires: Double) {
    guard at < expires else { return }
    toPage?(["type": type, "version": MeetingReminderPlan.version, "account": account,
             "id": event.key.id, "start": event.start, field: at], expires)
  }

  private func digest(_ mark: Mark, _ event: Event, _ account: String) -> String {
    let components = [mark.rawValue, account, event.key.id, String(event.start)]
    let message = components.map { "\($0.utf8.count):\($0)" }.joined()
    return SHA256.hash(data: Data(message.utf8)).map { String(format: "%02x", $0) }.joined()
  }

  private func has(_ mark: Mark, event: Event, account: String) -> Bool {
    (marks[digest(mark, event, account)] ?? 0) > now
  }

  private func mark(_ mark: Mark, event: Event, account: String) {
    let now = self.now
    marks = marks.filter { $0.value > now }
    marks[digest(mark, event, account)] = max(event.end, event.start + Rules.activeLead)
    if !test { defaults.set(marks, forKey: marksKey) }
  }

  static func copy(_ url: URL) {
    guard !Protected.front, !PrivateHold.shared.on, ProcessInfo.processInfo.environment["PS_SELFTEST"] == nil else { return }
    let pasteboard = NSPasteboard.general
    pasteboard.clearContents()
    pasteboard.setString(url.absoluteString, forType: .string)
  }

  private func openBrowser(_ url: URL) {
    guard actionable, let neutral = URL(string: "https://example.com"),
          let browser = NSWorkspace.shared.urlForApplication(toOpen: neutral) else { return }
    NSWorkspace.shared.open([url], withApplicationAt: browser, configuration: NSWorkspace.OpenConfiguration())
  }

  var onPreferences: (([String: Any]) -> Void)?
  private func setAuto(_ choice: Rules.AutoOpen) {
    defaults.set(choice.rawValue, forKey: autoKey)
    preferences()
  }

  func preferences(error: String? = nil) {
    guard !test else { return }
    var data: [String: Any] = ["supported": true, "autoOpen": autoOpen.rawValue,
                               "customSound": (FileManager.default.fileExists(atPath: soundFile.path) ? defaults.string(forKey: soundKey) : nil) as Any? ?? NSNull()]
    if let error { data["error"] = error }
    onPreferences?(data)
  }

  func settings(_ type: String, _ message: [String: Any], unlocked: Bool) {
    guard !test else { return }
    if type == "meetingReminders:get" { preferences(); return }
    guard unlocked, !Protected.front else { return }
    if type == "meetingReminders:autoOpen", let raw = message["choice"] as? String, let choice = Rules.AutoOpen(rawValue: raw) {
      setAuto(choice)
    } else if type == "meetingReminders:sound" {
      switch message["op"] as? String {
      case "choose": chooseSound()
      case "clear":
        soundGeneration = UUID()
        let file = soundFile
        soundQueue.async { try? FileManager.default.removeItem(at: file) }
        defaults.removeObject(forKey: soundKey)
        preferences()
      default: break
      }
    }
  }

  private var soundFile: URL {
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("PS/meeting-alarm", isDirectory: false)
  }

  private func chooseSound() {
    guard picker == nil else { return }
    beforePicker?()
    let panel = NSOpenPanel()
    panel.message = "Choose a sound for meeting alarms"
    panel.allowedContentTypes = [.audio]
    panel.allowsMultipleSelection = false
    picker = panel
    panel.begin { [weak self] result in
      guard let self else { return }
      self.picker = nil
      guard result == .OK, let source = panel.url, !Protected.front else { return }
      self.importSound(source)
    }
  }

  private func importSound(_ source: URL) {
    let generation = UUID()
    soundGeneration = generation
    let destination = soundFile
    soundQueue.async {
      let audio = try? source.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
      // Read the selected file once. AVAudioPlayer can validate bytes without selecting an output.
      guard audio?.isRegularFile == true, let count = audio?.fileSize, (1...20_000_000).contains(count),
            let bytes = try? Data(contentsOf: source), bytes.count <= 20_000_000,
            let player = try? AVAudioPlayer(data: bytes), player.duration.isFinite, player.duration > 0 else {
        DispatchQueue.main.async { [weak self] in
          if self?.soundGeneration == generation { self?.preferences(error: "Choose a playable audio file under 20 MB.") }
        }
        return
      }
      DispatchQueue.main.async { [weak self] in
        guard let self, self.soundGeneration == generation, !Protected.front else { return }
        self.soundQueue.async {
          let saved = (try? FileManager.default.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)) != nil
            && (try? bytes.write(to: destination, options: .atomic)) != nil
          DispatchQueue.main.async { [weak self] in
            guard let self, self.soundGeneration == generation else { return }
            if saved { self.defaults.set(String(source.lastPathComponent.prefix(120)), forKey: self.soundKey) }
            self.preferences(error: saved ? nil : "PS could not save the alarm sound.")
          }
        }
      }
    }
  }

  private static func makeAlarm(_ custom: URL?) -> AVAudioPlayer? {
    let bytes = custom.flatMap { try? Data(contentsOf: $0) }
    let player = bytes.flatMap { try? AVAudioPlayer(data: $0) } ?? (try? AVAudioPlayer(data: alarmWav))
    player?.numberOfLoops = -1
    return player
  }

  private static let alarmWav = Sfx.wav([
    .init(f: 440, to: 660, dur: 0.40, peak: 0.64, wave: 1, at: 0),
    .init(f: 880, to: nil, dur: 0.46, peak: 0.22, wave: 0, at: 0),
    .init(f: 523.25, to: 784, dur: 0.48, peak: 0.66, wave: 1, at: 0.38),
    .init(f: 1046.5, to: nil, dur: 0.49, peak: 0.22, wave: 0, at: 0.38),
    .init(f: 659.25, to: 880, dur: 0.70, peak: 0.66, wave: 1, at: 0.78),
    .init(f: 1318.5, to: nil, dur: 0.80, peak: 0.22, wave: 0, at: 0.78),
    .init(f: 1, to: nil, dur: 2.5, peak: 0, wave: 0, at: 1.05),
  ])
  private static let headsUpWav = Sfx.wav([
    .init(f: 587.33, to: nil, dur: 0.46, peak: 0.11, wave: 0, at: 0),
    .init(f: 880, to: nil, dur: 0.59, peak: 0.14, wave: 0, at: 0.13),
    .init(f: 1174.66, to: nil, dur: 0.80, peak: 0.11, wave: 0, at: 0.29),
    .init(f: 2349.32, to: nil, dur: 0.44, peak: 0.026, wave: 0, at: 0.29),
  ])
}
