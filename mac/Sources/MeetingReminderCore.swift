import Foundation

struct MeetingReminderEvent: Equatable {
  struct Key: Hashable { let id: String; let start: Double }
  let key: Key
  let end: Double
  let title: String
  let link: URL?

  var start: Double { key.start }
}

struct MeetingReminderPlan {
  static let version = 1
  let account: String
  let events: [MeetingReminderEvent]
  let idleMinutes: Double
  let idleLeadMinutes: Double
  let privateMode: Bool
  let alertMuted: Bool
  let soundMuted: Bool
  let dndUntil: Double
  let sound: Bool
  let volume: Double
  let linkedPhoneAlarm: Bool

  static func parse(_ message: [String: Any], now: Double) -> Self? {
    guard message["version"] as? Int == version, message["enabled"] as? Bool == true,
          let account = message["account"] as? String, (1...160).contains(account.utf8.count),
          let rows = message["events"] as? [[String: Any]] else { return nil }
    var unique: [MeetingReminderEvent.Key: MeetingReminderEvent] = [:]
    for row in rows.prefix(300) {
      guard let id = row["id"] as? String, (1...512).contains(id.utf8.count),
            let start = number(row["start"]), let end = number(row["end"]),
            end > max(now, start), end - start <= 12 * 3_600_000, start < now + 9 * 86_400_000 else { continue }
      let key = MeetingReminderEvent.Key(id: id, start: start)
      let title = (row["title"] as? String ?? "").split(whereSeparator: \.isWhitespace).joined(separator: " ")
      if unique[key] == nil {
        unique[key] = MeetingReminderEvent(key: key, end: end, title: title.isEmpty ? "Meeting" : String(title.prefix(120)),
                                           link: MeetingReminderRules.link(row["link"] as? String))
      }
    }
    return Self(account: account, events: unique.values.sorted { ($0.start, $0.key.id) < ($1.start, $1.key.id) },
                idleMinutes: minutes(message["idleMinutes"], fallback: 10, range: 2...60),
                idleLeadMinutes: minutes(message["idleLeadMinutes"], fallback: 10, range: 3...60),
                privateMode: message["privateMode"] as? Bool == true, alertMuted: message["alertMuted"] as? Bool == true,
                soundMuted: message["soundMuted"] as? Bool == true, dndUntil: number(message["dndUntil"]) ?? 0,
                sound: message["sound"] as? Bool != false, volume: min(1, max(0, number(message["volume"]) ?? 0.4)),
                linkedPhoneAlarm: message["linkedPhoneAlarm"] as? Bool == true)
  }

  private static func number(_ value: Any?) -> Double? {
    guard let number = (value as? NSNumber)?.doubleValue, number.isFinite else { return nil }
    return number
  }

  private static func minutes(_ value: Any?, fallback: Double, range: ClosedRange<Double>) -> Double {
    guard let number = number(value), range.contains(number) else { return fallback }
    return number
  }

  func alertHeld(at now: Double) -> Bool { alertMuted && (dndUntil == 0 || now < dndUntil) }
  func soundHeld(at now: Double) -> Bool { soundMuted && (dndUntil == 0 || now < dndUntil) }
}

enum MeetingReminderRules {
  static let activeLead = 120_000.0
  static let idleWindow = 120_000.0
  static let planLifetime = 150_000.0
  static let ringLimit = 60_000.0
  static let retryDelay = 8_000.0
  static let attempts = 3

  enum AutoOpen: String { case ask, never, allow }

  static func link(_ raw: String?) -> URL? {
    guard let raw, raw.utf8.count <= 2048, !raw.contains("\\"),
          !raw.unicodeScalars.contains(where: { CharacterSet.whitespacesAndNewlines.contains($0) || CharacterSet.controlCharacters.contains($0) }),
          let parts = URLComponents(string: raw), parts.scheme?.lowercased() == "https", let host = parts.host,
          !host.isEmpty, !host.hasSuffix("."), parts.user == nil, parts.password == nil else { return nil }
    return parts.url
  }

  /// Only recognized meeting services may auto-open. Other calendar URLs still have explicit Join and Copy Link.
  static func automaticLink(_ url: URL?) -> URL? {
    guard let url, let host = url.host?.lowercased(), url.port == nil || url.port == 443,
          !url.path.isEmpty, url.path != "/" else { return nil }
    let path = url.path
    let zoom = (host == "zoom.us" || host.hasSuffix(".zoom.us")) && ["/j/", "/my/", "/wc/join/"].contains { path.hasPrefix($0) }
    let meet = host == "meet.google.com" && path.range(of: #"^/[a-z]{3}-[a-z]{4}-[a-z]{3}/?$"#, options: [.regularExpression, .caseInsensitive]) != nil
    let teams = (host == "teams.microsoft.com" || host == "teams.live.com") && ["/l/meetup-join/", "/meet/"].contains { path.hasPrefix($0) }
    let whereby = (host == "whereby.com" || host.hasSuffix(".whereby.com"))
      && path.range(of: #"^/[a-z0-9_-]+/?$"#, options: [.regularExpression, .caseInsensitive]) != nil
    return zoom || meet || teams || whereby ? url : nil
  }

  static func idleDue(_ event: MeetingReminderEvent, _ plan: MeetingReminderPlan) -> Double {
    event.start - plan.idleLeadMinutes * 60_000
  }

  /// The last moment the idle alarm may start: the two minute heads-up moment, included (Master 1.90).
  static func idleDeadline(_ event: MeetingReminderEvent, _ plan: MeetingReminderPlan) -> Double {
    event.start - activeLead
  }

  /// Master 1.90 (Jan's missed alarm): the idle alarm starts as soon as the Mac has had no input for the idle threshold,
  /// anywhere from the lead up to and including two minutes before the start. Before 1.90 the Mac had to be idle for the
  /// whole threshold already at the lead, while the heads-up needs it active at two minutes before, so a last input 12 to
  /// 20 minutes before a meeting (defaults) got neither. Input resets the idle time, so an active Mac never qualifies, and
  /// at the same moment exactly one of this and `headsUpEligible` can hold (idle at or over the threshold, or under it).
  static func idleEligible(_ event: MeetingReminderEvent, plan: MeetingReminderPlan, now: Double, idleSeconds: Double) -> Bool {
    now >= idleDue(event, plan) && now <= idleDeadline(event, plan) && idleSeconds >= plan.idleMinutes * 60
  }

  /// When the idle time reaches the threshold if nothing is touched, while that is still inside the window; nil otherwise.
  static func idleReachedAt(_ event: MeetingReminderEvent, plan: MeetingReminderPlan, now: Double, idleSeconds: Double) -> Double? {
    let at = max(now + max(0, plan.idleMinutes * 60 - idleSeconds) * 1000, idleDue(event, plan))
    return at <= idleDeadline(event, plan) && at > now ? at : nil
  }

  /// The occurrence the idle alarm may start for now: the first eligible one not already handled. `handled` is the
  /// occurrence's own record (rang, audio unavailable, heads-up shown, or dismissed on any device), so it rings at most once.
  static func idleCandidate(_ events: [MeetingReminderEvent], plan: MeetingReminderPlan, now: Double, idleSeconds: Double,
                            handled: (MeetingReminderEvent) -> Bool) -> MeetingReminderEvent? {
    events.first { idleEligible($0, plan: plan, now: now, idleSeconds: idleSeconds) && !handled($0) }
  }

  /// A plan the page has not renewed for `planLifetime` (or one from the future) rings nothing.
  static func planFresh(received: Double, now: Double) -> Bool { now - received < planLifetime && now >= received - 3000 }

  /// Only an alarm that started within two minutes of the lead is relayed (the page and the phone refuse later ones).
  static func relays(_ event: MeetingReminderEvent, plan: MeetingReminderPlan, at: Double) -> Bool {
    at >= idleDue(event, plan) && at < idleDue(event, plan) + idleWindow
  }

  /// The idle card's first line: the real minutes left, rounded up (10 at the lead).
  static func minutesLeftText(start: Double, now: Double) -> String {
    let minutes = max(1, Int(ceil((start - now) / 60_000)))
    return minutes == 1 ? "Meeting in 1 minute" : "Meeting in \(minutes) minutes"
  }

  /// The idle card's second line. The idle threshold is at least 2 minutes, so it is always plural.
  static func inactiveText(_ minutes: Int) -> String { "Your Mac has been inactive for \(max(2, minutes)) minutes." }

  static func headsUpEligible(_ event: MeetingReminderEvent, plan: MeetingReminderPlan, now: Double, idleSeconds: Double) -> Bool {
    return now >= event.start - activeLead && now < event.start && idleSeconds < plan.idleMinutes * 60
  }

  static func overlaps(_ first: MeetingReminderEvent, _ second: MeetingReminderEvent) -> Bool {
    first.start < second.end && second.start < first.end
  }

  static func dismissEvent(_ message: [String: Any], plan: MeetingReminderPlan, now: Double) -> MeetingReminderEvent? {
    guard message["version"] as? Int == MeetingReminderPlan.version, message["account"] as? String == plan.account,
          let id = message["id"] as? String, let start = message["start"] as? Double, start.isFinite,
          let at = message["dismissedAt"] as? Double, at.isFinite, now < start + activeLead,
          at <= min(now + 30_000, start + activeLead), at >= start - plan.idleLeadMinutes * 60_000 - 30_000 else { return nil }
    return plan.events.first { $0.key == MeetingReminderEvent.Key(id: id, start: start) }
  }
}
