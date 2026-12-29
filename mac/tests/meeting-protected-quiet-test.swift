import Foundation

// Master 1.90 Gate 2 round 3 (finding 2): the real MeetingReminders (Sources/MeetingReminders.swift) with in-memory stand
// ins for its app dependencies. masterLog is the in-memory log sink. The activation callback is replayed as main.swift's
// Protected.onChange calls it (MeetingReminders.shared.contextChanged()). No app, window, sound or input is used.

var logged: [String] = []
func masterLog(_ s: String) { logged.append(s) }

enum Protected {
  static var front = false
  static var onChange: (() -> Void)?
  /// What Protected.set does on an app activation: the flag, then the callback (main.swift wires it).
  static func activate(protected p: Bool) { front = p; onChange?() }
}
final class DND {
  static let shared = DND()
  var onChange: [() -> Void] = []
  var meetingsMuted = false
  func mutes(_ kind: String) -> Bool { kind == "meetings" && meetingsMuted }
  var mutesMeetingSound: Bool { false }
}
final class PrivateHold {
  static let shared = PrivateHold()
  var on = false
  func watch(_ f: @escaping () -> Void) {}
}
final class SleepScreen { static let shared = SleepScreen(); var isUp = false }
final class Sfx {
  struct Tone { let f: Double; let to: Double?; let dur: Double; let peak: Double; let wave: Int; let at: Double }
  static func wav(_ tones: [Tone]) -> Data { Data() }
}
final class MeetingReminderWindow {
  typealias Event = MeetingReminderEvent
  enum Mode: Equatable { case headsUp, idle }
  enum Action { case join, copy, dismiss, manual, allow }
  var selectedKey: Event.Key? { nil }
  var isVisible: Bool { false }
  func show(_ mode: Mode, events: [Event], selected: Event, status: String, live: Bool = false, inactive: Int? = nil, ask: Bool,
            selectionChanged: @escaping () -> Void, action: @escaping (Event.Key, Action) -> Void) {}
  func showCopied(for key: Event.Key) {}
  func hide() {}
}

var failures = 0
func check(_ ok: Bool, _ what: String) { print(ok ? "ok    \(what)" : "FAIL  \(what)"); if !ok { failures += 1 } }

guard ProcessInfo.processInfo.environment["PS_SELFTEST"] == nil else { print("FAIL  run without PS_SELFTEST"); exit(1) }
Protected.onChange = { MeetingReminders.shared.contextChanged() }   // as main.swift's Protected.onChange does

// Private mode off, a meeting inside its idle alarm window, the reminder held by Do Not Disturb (so nothing samples
// the activity clock in this test).
let now = Date().timeIntervalSince1970 * 1000
let plan: [String: Any] = [
  "version": MeetingReminderPlan.version, "enabled": true, "account": "account-a",
  "events": [["id": "event-1", "start": now + 5 * 60_000, "end": now + 35 * 60_000]],
  "idleMinutes": 10, "idleLeadMinutes": 10, "privateMode": false,
]
DND.shared.meetingsMuted = true
MeetingReminders.shared.receive(plan, unlocked: true)
check(logged.contains { $0.contains("held: Do Not Disturb") }, "before: the ordinary held reason is logged (\(logged))")

logged.removeAll()
Protected.activate(protected: true)    // 1Password or Signal comes to the front
check(logged.isEmpty, "while protected: nothing is logged (\(logged))")
MeetingReminders.shared.contextChanged()
check(logged.isEmpty, "while protected, again: nothing is logged (\(logged))")
Protected.activate(protected: false)   // back to another app, still under Do Not Disturb
check(logged.isEmpty, "after: no reason change was remembered, so nothing marks the protected spell (\(logged))")

print(failures == 0 ? "ALL OK" : "\(failures) FAILED")
exit(failures == 0 ? 0 : 1)
