import Foundation

// Master 1.90 the Dynamic Orb's one time choice (the developer, 15 Dec 2026: 1.90 turns the Dynamic Orb on once, on the first launch of every
// Mac installation, also where its switch was Off, then asks whether to leave it on or turn it off). Pure values only:
// tests/orb-choice-test.sh checks them on any Mac. OrbChoice.swift reads the Mac and carries them out.
//
//  - Which build: exactly 1.90, by the Nebula start scene's own rule (CakeCore.isNebula on MasterVersion.name: the version number
//    decides alone, the release name only when there is no valid number). 1.89, 1.91 and 2.00 never run it.
//  - The switch: the stored one (OrbitFeed's orbit.prefs "enabled", written only by OrbitFeed.setEnabled, the same path as
//    Settings), never the orb's passing on screen state.
//  - Once: a record under its own versioned key. Turned on first, then marked pending, so a launch cut short in between only
//    turns on again what is already on; once pending it is never turned on again by itself. Answered (the card, Escape, or
//    the switch changed in Settings while it waited) it is done for good: later launches, wakes and 1.90 patch updates do
//    nothing.
//  - The card waits, still pending, while it cannot safely show (see Gate) and comes back later; nothing about it is a new
//    animation or sound (the 1.87 check-in stage's own way out of the island, closed silently).
enum OrbChoiceCore {
  /// The record (UserDefaults, Master's own domain). Versioned: a later one time question never reads this one as its own.
  static let key = "orbit.choice.1.90"

  /// Runs on this build: Master 1.90 by the Nebula rule (`name` is MasterVersion.name, "V1.90 · Nebula").
  static func applies(masterVersionName name: String) -> Bool {
    CakeCore.isNebula(releaseName: CakeCore.headline(name), version: HatchCore.versionText(name))
  }

  enum State: String { case pending, done }
  /// How it was settled: a button, Escape (left as it is: on), the switch in Settings while it waited, or found Off on a later
  /// launch while still pending (switched off by some other way: left off, never turned on again).
  enum Answer: String { case keep, off, esc, settingsOn, settingsOff, foundOff }
  struct Record: Equatable {
    var state: State
    /// The stored switch before 1.90 turned it on (true for a clean install, where it was never set).
    var prior: Bool
    var answer: Answer?
    var at: Double
  }
  static func decode(_ v: Any?) -> Record? {
    guard let d = v as? [String: Any], let s = (d["state"] as? String).flatMap(State.init(rawValue:)) else { return nil }
    let a = (d["answer"] as? String).flatMap(Answer.init(rawValue:))
    if s == .done && a == nil { return nil }
    return Record(state: s, prior: d["prior"] as? Bool ?? true, answer: s == .done ? a : nil, at: (d["at"] as? NSNumber)?.doubleValue ?? 0)
  }
  static func encode(_ r: Record) -> [String: Any] {
    var d: [String: Any] = ["state": r.state.rawValue, "prior": r.prior, "at": r.at, "v": "1.90"]
    if let a = r.answer { d["answer"] = a.rawValue }
    return d
  }

  /// What a launch does.
  enum Plan: Equatable {
    case nothing
    /// First 1.90 launch: switch on (only when it is stored Off), mark pending, then ask.
    case turnOnThenAsk(turnOn: Bool)
    /// Pending from an earlier launch: ask again, never switch on again.
    case ask
    /// Pending, but the stored switch is Off now: settled as it is, no card.
    case settle(Answer)
  }
  static func launch(applies: Bool, testCopy: Bool, record: Record?, storedOn: Bool) -> Plan {
    guard applies, !testCopy else { return .nothing }
    switch record?.state {
    case .done?: return .nothing
    case .pending?: return storedOn ? .ask : .settle(.foundOff)
    case nil: return .turnOnThenAsk(turnOn: !storedOn)
    }
  }
  static func pending(prior: Bool, now: Double) -> Record { Record(state: .pending, prior: prior, answer: nil, at: now) }
  /// The answer, only for a pending record (a done one is never written over; nil: nothing to write).
  static func answered(_ r: Record?, _ a: Answer, now: Double) -> Record? {
    guard let r, r.state == .pending else { return nil }
    return Record(state: .done, prior: r.prior, answer: a, at: now)
  }
  /// The stored switch changed while the choice waited: the person's answer, unless it was the choice's own write.
  static func settingsAnswer(on: Bool, record: Record?, ownWrite: Bool) -> Answer? {
    guard !ownWrite, record?.state == .pending else { return nil }
    return on ? .settingsOn : .settingsOff
  }
  /// What an answer does to the switch: Off takes the ordinary disable path (OrbitFeed.setEnabled(false)); the rest change nothing.
  static func switchTo(_ a: Answer) -> Bool? { a == .off ? false : nil }

  /// Why the card cannot come out now (looked at again a moment later, the choice still pending), in this order, or nil.
  struct Gate: Equatable {
    var protectedFront = false, locked = false, privateOn = false, sleepOrSentry = false, dnd = false, fullScreen = false
    var startScene = false, updating = false, stageBusy = false
    var sinceLaunch: Double = 60
  }
  static let afterLaunch = 3.0
  static func blocked(_ g: Gate) -> String? {
    let order: [(String, Bool)] = [("1Password or Signal in front", g.protectedFront), ("locked", g.locked), ("private mode", g.privateOn),
                                   ("Sleep mode or Sentry mode", g.sleepOrSentry), ("Do Not Disturb", g.dnd), ("a full screen app", g.fullScreen),
                                   ("the start scene", g.startScene), ("an update", g.updating), ("another island card", g.stageBusy),
                                   ("just launched", g.sinceLaunch < afterLaunch)]
    return order.first { $0.1 }?.0
  }
  /// The wait's diagnostics (Gate 2 round 2, finding 6; BuildRules.swift: no log line when 1Password or Signal comes to the
  /// front). One line when the reason it waits changes, and nothing at all while 1Password or Signal is in front: that wait
  /// writes nothing and never counts as a change, so the line before it is not written again when they leave (no timestamp
  /// marks when one was used). `log` is masterLog in OrbChoice.swift; the tests pass their own.
  struct Diagnostics {
    var log: (String) -> Void
    private(set) var lastGate: String?
    init(log: @escaping (String) -> Void) { self.log = log }
    /// Each look (OrbChoice.tryShow): the gate as it is now.
    mutating func look(_ g: Gate) {
      guard let why = blocked(g) else { lastGate = nil; return }
      if g.protectedFront { return }
      if why != lastGate { lastGate = why; log("Master orb choice: waiting (\(why))") }
    }
  }

  /// Seconds to the next look while it waits.
  static func retry(_ g: Gate) -> Double { blocked(g) == "just launched" ? max(0.1, afterLaunch - g.sinceLaunch) : 2 }

  // ---------- the words (drafts for the developer: tests/orb-choice-test.sh pins them, the report has them) ----------
  static let title = "The Dynamic Orb is on"
  static func body(app: String) -> String { "\(app) 1.90 turned on the Dynamic Orb. Keep it on, or turn it off? You can change this any time in Settings." }
  static let keep = "Keep it on"
  static let off = "Turn it off"
}
