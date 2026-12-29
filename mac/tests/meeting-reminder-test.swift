import Foundation

private enum Test {
  static var checks = 0
  static var failures = 0

  static func check(_ condition: @autoclosure () -> Bool, _ subject: String) {
    checks += 1
    if !condition() { failures += 1; print("FAIL: \(subject)") }
  }

  static func wait(_ condition: () -> Bool) -> Bool {
    let end = Date().addingTimeInterval(2)
    while !condition(), Date() < end {
      RunLoop.main.run(until: Date().addingTimeInterval(0.01))
    }
    return condition()
  }

  static func schedule() {
    typealias Rules = MeetingReminderRules
    let start = 1_800_000_000_000.0
    let due = start - 600_000
    let first: [String: Any] = ["id": "a", "start": start, "end": start + 900_000, "title": "  Team\n check-in ", "link": "https://meet.google.com/abc-defg-hij"]
    let second: [String: Any] = ["id": "b", "start": start + 30_000, "end": start + 600_000]
    let moved: [String: Any] = ["id": "a", "start": start + 3_600_000, "end": start + 4_200_000]
    let message: [String: Any] = ["version": 1, "enabled": true, "account": "account-01", "linkedPhoneAlarm": true,
                                  "events": [second, first, first, ["id": "bad", "start": start, "end": start - 1], moved]]
    let plan = MeetingReminderPlan.parse(message, now: due)!
    let event = plan.events[0]
    check(plan.events.map(\.key.id) == ["a", "b", "a"], "sort and dedupe exact occurrences, preserve moved start")
    check(event.title == "Team check-in", "title collapses whitespace")
    check(plan.account == "account-01" && plan.linkedPhoneAlarm, "final account bridge fields")
    check(plan.idleMinutes == 10 && plan.idleLeadMinutes == 10, "default idle and lead times")
    check(Rules.idleEligible(event, plan: plan, now: due, idleSeconds: 600), "ten minutes idle at the ten-minute boundary")
    check(!Rules.idleEligible(event, plan: plan, now: due - 1, idleSeconds: 601), "too early")
    // Master 1.90: the alarm starts once the idle threshold is reached anywhere up to the heads-up moment (was: only if idle at due).
    check(Rules.idleEligible(event, plan: plan, now: due + 30_000, idleSeconds: 609), "idle threshold reached after due rings (1.90)")
    check(!Rules.idleEligible(event, plan: plan, now: due + 30_000, idleSeconds: 599), "under the threshold after due does not ring")
    check(Rules.idleEligible(event, plan: plan, now: due + 30_000, idleSeconds: 630), "a brief late plan can recover qualifying idle time")
    check(Rules.idleEligible(event, plan: plan, now: start - 120_000, idleSeconds: 800), "catch-up allowed up to and including the heads-up moment (1.90)")
    check(!Rules.idleEligible(event, plan: plan, now: start - 119_999, idleSeconds: 800), "no idle alarm after the heads-up moment")
    check(Rules.headsUpEligible(event, plan: plan, now: start - 120_000, idleSeconds: 30), "active at two-minute boundary")
    check(!Rules.headsUpEligible(event, plan: plan, now: start - 120_001, idleSeconds: 30), "no early active card")
    check(!Rules.headsUpEligible(event, plan: plan, now: start - 30_000, idleSeconds: 700), "no active card while idle")
    check(!Rules.headsUpEligible(event, plan: plan, now: start, idleSeconds: 0), "premeeting stops at start")
    check(Rules.overlaps(event, plan.events[1]) && !Rules.overlaps(event, plan.events[2]), "overlap keeps a nearby second meeting separate from a later one")
    check(Rules.automaticLink(event.link) != nil, "recognized meeting URL")
    check(Rules.automaticLink(Rules.link("https://company.zoom.us/j/a")) != nil, "recognized provider subdomain")
    check(Rules.automaticLink(Rules.link("https://zoom.us/pricing")) == nil, "recognized host with a nonmeeting path stays manual")
    check(Rules.link("zoommtg://zoom.us/join") == nil, "reject native URL schemes")
    check(Rules.link("https://meet.google.com@elsewhere.example/a") == nil, "reject URL credentials")
    check(Rules.automaticLink(Rules.link("https://zoom.us.elsewhere.example/j/a")) == nil, "reject a provider lookalike")
    check(Rules.automaticLink(Rules.link("https://teams.microsoft.com:8443/l/meetup-join/a")) == nil, "reject an alternate port for auto-open")
    let quiet = MeetingReminderPlan.parse(message.merging(["alertMuted": true, "soundMuted": true, "dndUntil": due + 500]) { _, new in new }, now: due)!
    check(quiet.alertHeld(at: due) && quiet.soundHeld(at: due), "DND holds both alert and sound")
    check(!quiet.alertHeld(at: due + 500) && !quiet.soundHeld(at: due + 500), "finite DND ends")
    let indefinite = MeetingReminderPlan.parse(message.merging(["alertMuted": true, "dndUntil": 0]) { _, new in new }, now: due)!
    check(indefinite.alertHeld(at: start) && !indefinite.soundHeld(at: start), "indefinite DND across individual kinds")
    let next = MeetingReminderPlan.parse(message.merging(["events": [moved]]) { _, new in new }, now: due)!
    let dismiss: [String: Any] = ["version": 1, "account": plan.account, "id": "a", "start": start, "dismissedAt": due + 100]
    check(Rules.dismissEvent(dismiss, plan: plan, now: due + 200) == event, "accept explicit dismissal before playback can start")
    check(Rules.dismissEvent(dismiss, plan: next, now: due + 200) == nil, "dismissal does not affect rescheduled occurrence")
    check(Rules.dismissEvent(dismiss, plan: plan, now: start + 120_000) == nil, "dismissal expires at start plus two minutes")
    check(Rules.dismissEvent(dismiss.merging(["account": "other"]) { _, new in new }, plan: plan, now: due + 200) == nil, "ignore another account")
    check(Rules.dismissEvent(dismiss.merging(["dismissedAt": due - 31_000]) { _, new in new }, plan: plan, now: due + 200) == nil, "ignore false early dismissal")
    check(MeetingReminderPlan.parse(message.merging(["enabled": false, "account": NSNull()]) { _, new in new }, now: due) == nil, "lock invalidates every prior event")
    check(MeetingReminderPlan.parse(message.merging(["version": 2]) { _, new in new }, now: due) == nil, "reject unknown plan version")
  }

  /// Master 1.90 C (Jan's missed alarm): a per second walk through the controller's order with the pure rules: drop dismissed
  /// occurrences, start the idle alarm for the first eligible occurrence not yet handled, then the heads-up for an active Mac.
  /// `inputs`: the moments someone touched the Mac. Returns what happened, in order: ("ring" | "headsUp", id, ms before start).
  static func walk(_ plan: MeetingReminderPlan, inputs: [Double], from: Double, to: Double, dismissed: Set<MeetingReminderEvent.Key> = [],
                   step: Double = 1000) -> [(kind: String, id: String, before: Double)] {
    typealias Rules = MeetingReminderRules
    var handled: Set<MeetingReminderEvent.Key> = dismissed
    var out: [(kind: String, id: String, before: Double)] = []
    var ringUntil = 0.0
    var t = from
    while t <= to {
      let last = inputs.filter { $0 <= t }.max() ?? -Double.infinity
      let idle = (t - last) / 1000
      let events = plan.events.filter { $0.end > t && !dismissed.contains($0.key) }
      if t >= ringUntil, let e = Rules.idleCandidate(events, plan: plan, now: t, idleSeconds: idle, handled: { handled.contains($0.key) }) {
        // markAlarms: the chosen one and the overlapping ones eligible at the same moment.
        for o in events where o.key == e.key || (Rules.overlaps(o, e) && Rules.idleEligible(o, plan: plan, now: t, idleSeconds: idle)) { handled.insert(o.key) }
        out.append(("ring", e.key.id, e.start - t))
        ringUntil = min(t + Rules.ringLimit, e.start)
      }
      let near = events.filter { Rules.headsUpEligible($0, plan: plan, now: t, idleSeconds: idle) }
      if let first = near.first, !handled.contains(first.key) || !out.contains(where: { $0.kind == "headsUp" && $0.id == first.key.id }) {
        if !out.contains(where: { $0.kind == "headsUp" && $0.id == first.key.id }) { out.append(("headsUp", first.key.id, first.start - t)) }
        near.forEach { handled.insert($0.key) }
      }
      t += step
    }
    return out
  }

  static func idleAlarm() {
    typealias Rules = MeetingReminderRules
    let start = 1_800_000_000_000.0, minute = 60_000.0, day = 86_400_000.0
    let a = "mr:00000000000000c1", b = "mr:00000000000000c2", next = "mr:00000000000000c3"
    func plan(_ rows: [[String: Any]], linked: Bool = false, extra: [String: Any] = [:]) -> MeetingReminderPlan {
      MeetingReminderPlan.parse(["version": 1, "enabled": true, "account": "account-01", "linkedPhoneAlarm": linked, "events": rows]
        .merging(extra) { _, new in new }, now: start - 30 * minute)!
    }
    let one = plan([["id": a, "start": start, "end": start + 30 * minute, "title": "Weekly sync"]])
    let from = start - 30 * minute, to = start + minute
    /// Someone at the Mac (a touch every 20 s) until they walk away at `away`.
    func activeUntil(_ away: Double) -> [Double] { stride(from: start - 40 * minute, through: away, by: 20_000).map { $0 } + [away] }
    func label(_ r: [(kind: String, id: String, before: Double)]) -> [String] { r.map { "\($0.kind) \($0.id.suffix(2)) \(Int($0.before / 1000))" } }

    // Defaults: 10 min idle, 10 min lead, no linked phone.
    check(!one.linkedPhoneAlarm && one.idleMinutes == 10 && one.idleLeadMinutes == 10, "defaults, linked phone off")
    check(label(walk(one, inputs: activeUntil(start - 25 * minute), from: from, to: to)) == ["ring c1 600"], "idle awake Mac, no linked phone: rings once at 10 min")
    // The 12 to 20 minute hole (before 1.90: nothing at all) now rings once, as soon as the Mac is idle for 10 min.
    for away in [19.5, 19.0, 17.0, 15.0, 13.0, 12.5] {
      let got = label(walk(one, inputs: activeUntil(start - away * minute), from: from, to: to))
      check(got == ["ring c1 \(Int((away - 10) * 60))"], "last input \(away) min before: one ring at \(away - 10) min before, got \(got)")
    }
    check(label(walk(one, inputs: activeUntil(start - 12 * minute), from: from, to: to)) == ["ring c1 120"], "last input 12 min before: rings at the heads-up moment, once")
    // A recently active Mac: only the existing heads-up, never the idle ring.
    let active = stride(from: start - 30 * minute, through: start, by: 30_000).map { $0 }
    check(label(walk(one, inputs: active, from: from, to: to)) == ["headsUp c1 120"], "active Mac: the two minute heads-up only")
    for away in [11.5, 8.0, 3.0] {
      check(label(walk(one, inputs: activeUntil(start - away * minute), from: from, to: to)) == ["headsUp c1 120"], "last input \(away) min before: heads-up only")
    }
    // Activity inside the window resets the idle time.
    check(label(walk(one, inputs: activeUntil(start - 25 * minute) + [start - 11 * minute], from: from, to: to)) == ["headsUp c1 120"],
          "a touch inside the window postpones it past the heads-up: heads-up only")
    check(label(walk(one, inputs: activeUntil(start - 10.5 * minute) + [start - 9.5 * minute], from: from, to: to)) == ["headsUp c1 120"],
          "a touch after the lead with no 10 idle minutes left: heads-up only")
    // Away since well before, then back at the Mac after the lead: it rang at the lead, never again; at two minutes the
    // Mac counts as active, so the heads-up card follows (as before 1.90).
    check(label(walk(one, inputs: activeUntil(start - 25 * minute) + [start - 9.5 * minute], from: from, to: to)) == ["ring c1 600", "headsUp c1 120"],
          "rang at the lead, no second idle ring; back at the Mac: the heads-up as today")
    // No double ring around the boundary: someone active (a touch every 20 s) who walks away at any moment from 30 min
    // before to the start gets exactly one of the two (none only when they leave in the last 2 min, while still active).
    var single = true
    for s in stride(from: 30 * 60, through: 0, by: -5) {
      let away = start - Double(s) * 1000
      let inputs = stride(from: start - 40 * minute, through: away, by: 20_000).map { $0 } + [away]
      let r = walk(one, inputs: inputs, from: from, to: to, step: 1000)
      if r.count != 1 { single = false; print("boundary: walked away \(s) s before -> \(label(r))") }
    }
    check(single, "exactly one of the idle ring or the heads-up for any last input (no double, no hole)")
    for idle in stride(from: 0.0, through: 1200, by: 0.5) {
      for t in [start - 120_001, start - 120_000, start - 119_999] {
        let e = one.events[0]
        if Rules.idleEligible(e, plan: one, now: t, idleSeconds: idle) && Rules.headsUpEligible(e, plan: one, now: t, idleSeconds: idle) {
          check(false, "idle ring and heads-up both eligible at \(t - start), idle \(idle)")
        }
      }
    }
    // Once per occurrence: a ring's minute ends and the Mac is still idle, no second ring.
    let twice = walk(one, inputs: [start - 25 * minute], from: from, to: start - 2 * minute)
    check(twice.filter { $0.kind == "ring" }.count == 1, "still idle after the ring: no second ring")

    // Two meetings with the same title at the same time, and a dismissal (phone or Mac) of one: only that one is silent.
    let pair = plan([["id": a, "start": start, "end": start + 30 * minute, "title": "Weekly sync"],
                     ["id": b, "start": start, "end": start + 30 * minute, "title": "Weekly sync"]])
    check(label(walk(pair, inputs: [start - 25 * minute], from: from, to: to)) == ["ring c1 600"], "two at once: one ring for the set")
    // The earliest a dismissal is accepted: the lead minus 30 s (the phone's alarm or an open card).
    let phoneAck: [String: Any] = ["version": 1, "account": "account-01", "id": a, "start": start, "dismissedAt": start - 10 * minute - 30_000]
    let keyA = Rules.dismissEvent(phoneAck, plan: pair, now: start - 10 * minute)?.key ?? .init(id: "none", start: 0)
    check(keyA.id == a, "the phone's dismissal names the first meeting only")
    let afterAck = walk(pair, inputs: [start - 25 * minute], from: from, to: to, dismissed: [keyA])
    check(label(afterAck) == ["ring c2 600"], "dismissed one never rings; the same title meeting still rings once")
    check(label(walk(one, inputs: [start - 25 * minute], from: from, to: to, dismissed: [keyA])) == [], "a dismissed meeting rings nothing, not even late")

    // Recurring: today's occurrence dismissed, tomorrow's still rings at its own lead.
    let series = plan([["id": a, "start": start, "end": start + 30 * minute], ["id": next, "start": start + day, "end": start + day + 30 * minute]])
    let today = Rules.dismissEvent(["version": 1, "account": "account-01", "id": a, "start": start, "dismissedAt": start - 5 * minute],
                                   plan: series, now: start - 5 * minute) ?? series.events[1]
    check(today.key.id == a, "today's dismissal names today's occurrence")
    check(label(walk(series, inputs: [start - 25 * minute], from: from, to: to, dismissed: [today.key])) == [], "today's occurrence dismissed: silent")
    check(label(walk(series, inputs: [start + day - 25 * minute], from: start + day - 30 * minute, to: start + day + minute, dismissed: [today.key]))
          == ["ring c3 600"], "tomorrow's occurrence still rings once at 10 min")

    // Gates, as today: a plan the page turned off (reminders off, Low power with Keep reminders ringing off, a Lullaby quiet,
    // locked) is not a plan; Do Not Disturb holds; private mode is carried to the hold; a stale plan rings nothing.
    check(MeetingReminderPlan.parse(["version": 1, "enabled": false, "account": "account-01", "events": []], now: start) == nil, "plan off: nothing to ring")
    let dnd = plan([["id": a, "start": start, "end": start + 30 * minute]], extra: ["alertMuted": true, "dndUntil": start - 5 * minute])
    check(dnd.alertHeld(at: start - 10 * minute) && !dnd.alertHeld(at: start - 5 * minute), "Do Not Disturb holds until it ends")
    check(plan([["id": a, "start": start, "end": start + 30 * minute]], extra: ["privateMode": true]).privateMode, "private mode reaches the hold")
    check(Rules.planFresh(received: start, now: start + 149_999) && !Rules.planFresh(received: start, now: start + 150_000), "a plan older than 150 s is stale")
    check(!Rules.planFresh(received: start, now: start - 3_001), "a plan from the future is not trusted")

    // The timer wakes when the threshold will be reached, only inside the window.
    let e = one.events[0]
    check(Rules.idleReachedAt(e, plan: one, now: start - 15 * minute, idleSeconds: 120) == start - 7 * minute, "wake at the threshold (8 min after)")
    check(Rules.idleReachedAt(e, plan: one, now: start - 11 * minute, idleSeconds: 500) == start - 11 * minute + 100_000, "wake when the threshold is reached")
    check(Rules.idleReachedAt(e, plan: one, now: start - 12 * minute, idleSeconds: 700) == start - 10 * minute, "already idle enough before the lead: wake at the lead")
    check(Rules.idleReachedAt(e, plan: one, now: start - 5 * minute, idleSeconds: 0) == nil, "nothing to wake for past the heads-up moment")
    check(Rules.idleReachedAt(e, plan: one, now: start - 5 * minute, idleSeconds: 420) == start - 2 * minute, "the heads-up moment itself is included")

    // Relay only within two minutes of the lead (the page and the phone refuse later fires).
    check(Rules.relays(e, plan: one, at: start - 10 * minute) && Rules.relays(e, plan: one, at: start - 8 * minute - 1), "relay a ring at the lead")
    check(!Rules.relays(e, plan: one, at: start - 8 * minute) && !Rules.relays(e, plan: one, at: start - 5 * minute), "a later catch-up ring is Mac only")

    // Card words (drafts): the real minutes left, rounded up, and the inactive minutes.
    check(Rules.minutesLeftText(start: start, now: start - 10 * minute) == "Meeting in 10 minutes", "10 at the lead")
    check(Rules.minutesLeftText(start: start, now: start - 4 * minute - 1) == "Meeting in 5 minutes", "rounds up")
    check(Rules.minutesLeftText(start: start, now: start - 30_000) == "Meeting in 1 minute", "one minute")
    check(Rules.inactiveText(10) == "Your Mac has been inactive for 10 minutes.", "inactive line")
  }

  /// Master 1.90 Builder B: a phone Dismiss (GrapheneOS linked alarm or two minute heads-up, iPhone or browser card) arrives
  /// through the page as `meetingReminderDismiss`, parsed from the page's JSON text like main.swift does.
  static func phoneDismissals() {
    typealias Rules = MeetingReminderRules
    let start = 1_800_000_000_000.0
    let day = 86_400_000.0
    let today = "mr:00000000000000a1", sameTitle = "mr:00000000000000b1", tomorrow = "mr:00000000000000a2"
    let rows: [[String: Any]] = [
      ["id": today, "start": start, "end": start + 1_800_000, "title": "Weekly sync"],
      ["id": sameTitle, "start": start, "end": start + 1_800_000, "title": "Weekly sync"],
      ["id": tomorrow, "start": start + day, "end": start + day + 1_800_000, "title": "Weekly sync"],
    ]
    let plan = MeetingReminderPlan.parse(["version": 1, "enabled": true, "account": "account-01", "linkedPhoneAlarm": false, "events": rows],
                                         now: start - 900_000)!
    func wire(_ id: String, _ at: Int, start: Int = Int(start), account: String = "account-01", version: Int = 1) -> [String: Any] {
      // Integer JSON numbers, as the page sends them (Math.floor), read back the way main.swift reads every bridge message.
      let text = #"{"type":"meetingReminderDismiss","version":\#(version),"account":"\#(account)","id":"\#(id)","start":\#(start),"dismissedAt":\#(at)}"#
      return (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] ?? [:]
    }
    let headsUpAt = Int(start) - 120_000 + 3_000
    let hit = Rules.dismissEvent(wire(today, headsUpAt), plan: plan, now: Double(headsUpAt + 2_000))
    check(hit?.key == .init(id: today, start: start), "phone heads-up dismissal (integer JSON) names exactly that occurrence")
    check(hit?.key.id != sameTitle, "a same title meeting at the same time is not dismissed")
    check(Rules.dismissEvent(wire(tomorrow, headsUpAt + Int(day), start: Int(start + day)), plan: plan, now: Double(headsUpAt + 2_000) + day)?.key.id == tomorrow,
          "another occurrence of the series is its own dismissal")
    check(Rules.dismissEvent(wire(today, headsUpAt, start: Int(start + day)), plan: plan, now: Double(headsUpAt + 2_000)) == nil,
          "the series id at another start is not today's occurrence")
    check(Rules.dismissEvent(wire(today, headsUpAt), plan: plan, now: Double(headsUpAt + 2_000)) == hit, "a duplicate delivery names the same occurrence")
    check(Rules.dismissEvent(wire(today, headsUpAt), plan: plan, now: start + 119_999) == hit, "delayed delivery still lands before start plus two minutes")
    check(Rules.dismissEvent(wire(today, headsUpAt), plan: plan, now: start + 120_000) == nil, "stale delivery after start plus two minutes is ignored")
    let ringAt = Int(start) - 600_000 + 40_000
    check(Rules.dismissEvent(wire(today, ringAt), plan: plan, now: Double(ringAt + 1_000)) == hit, "a linked alarm dismissal names the same occurrence")
    check(Rules.dismissEvent(wire(today, headsUpAt), plan: plan, now: Double(headsUpAt - 30_000)) == hit, "a phone clock 30 s ahead is accepted")
    check(Rules.dismissEvent(wire(today, headsUpAt), plan: plan, now: Double(headsUpAt - 30_001)) == nil, "a phone clock more than 30 s ahead is refused")
    check(Rules.dismissEvent(wire(today, headsUpAt, account: "account-02"), plan: plan, now: Double(headsUpAt + 2_000)) == nil, "another account is ignored")
    check(Rules.dismissEvent(wire(today, headsUpAt, version: 2), plan: plan, now: Double(headsUpAt + 2_000)) == nil, "an unknown version is ignored")
    check(!plan.linkedPhoneAlarm && hit != nil, "receiving does not depend on Ring on linked phones")
  }
}

private final class FakeOutput {
  typealias Lease = AlarmOutputLease
  let first = Lease.Route(id: 1, uid: "A")
  let next = Lease.Route(id: 2, uid: "B")
  private let lock = NSLock()
  private var selected: Lease.Route?
  private var levels: [String: Lease.Level] = ["A": .init(volume: 0.28, muted: true), "B": .init(volume: 0.61, muted: false),
                                               "C": .init(volume: nil, muted: nil), "D": .init(volume: 0, muted: false),
                                               "E": .init(volume: 0.9, muted: true), "F": .init(volume: 0, muted: false),
                                               "G": .init(volume: 0.9, muted: true), "H": .init(volume: 0.9, muted: true),
                                               "I": .init(volume: 0, muted: nil), "J": .init(volume: 0.9, muted: true),
                                               "K": .init(volume: 0.9, muted: true), "L": .init(volume: 0, muted: false),
                                               "M": .init(volume: 0.64, muted: false), "N": .init(volume: nil, muted: true)]
  private let fixedVolume: Set<String> = ["E", "F", "M"]
  private var operations: [String] = []
  private var missingReadbacks = 0
  private var destinationAfterWrite: Lease.Route?

  init() { selected = first }
  func select(_ route: Lease.Route) { lock.withLock { selected = route } }
  func switchOnVolumeWrite(to route: Lease.Route) { lock.withLock { destinationAfterWrite = route } }
  func level(_ route: Lease.Route) -> Lease.Level {
    lock.withLock {
      if route.uid == "H", missingReadbacks > 0 {
        missingReadbacks -= 1
        return .init(volume: nil, muted: true)
      }
      return levels[route.uid] ?? .init()
    }
  }
  func manual(_ route: Lease.Route, _ value: Float) { lock.withLock { levels[route.uid]?.volume = value } }
  var writes: [String] { lock.withLock { operations } }
  var backend: Lease.Backend {
    Lease.Backend(route: { self.lock.withLock { self.selected } }, level: self.level, setVolume: { route, value in
      self.lock.withLock {
        guard self.levels[route.uid]?.volume != nil, !self.fixedVolume.contains(route.uid) else { return false }
        self.operations.append("\(route.uid):volume:\(value)")
        if value == 0.5, route.uid == "G" { self.levels[route.uid]?.volume = 0.73 }
        else if value == 0.5, route.uid == "K" { self.levels[route.uid]?.volume = 0.64 }
        else if value == 0.5, route.uid == "L" { self.levels[route.uid]?.volume = 0.15 }
        else { self.levels[route.uid]?.volume = value }
        if route.uid == "H", value == 0.5 { self.missingReadbacks = 2 }
        if let destination = self.destinationAfterWrite {
          self.selected = destination
          self.destinationAfterWrite = nil
        }
        return value != 0.5 || (route.uid != "K" && route.uid != "L")
      }
    }, setMute: { route, value in
      self.lock.withLock {
        guard self.levels[route.uid]?.muted != nil, route.uid != "J" else { return false }
        self.operations.append("\(route.uid):mute:\(value)")
        self.levels[route.uid]?.muted = value
        return true
      }
    })
  }
}

@main struct MeetingReminderTest {
  static func main() {
    Test.schedule()
    Test.phoneDismissals()
    Test.idleAlarm()
    lease()
    idleMeetingLevels()
    print("\(Test.checks - Test.failures)/\(Test.checks) meeting reminder and output lease checks passed")
    if Test.failures != 0 { exit(1) }
  }

  static func idleMeetingLevels() {
    let fake = FakeOutput()
    let lease = AlarmOutputLease(backend: fake.backend)
    func idleAlarm(stopped: @escaping () -> Void = {}) -> (token: UUID, readiness: AlarmOutputLease.PlaybackReadiness?) {
      var readiness: AlarmOutputLease.PlaybackReadiness?
      let token = lease.acquireIdleMeeting(onPreempt: stopped) { _, result in
        readiness = result
      }!
      Test.check(Test.wait { readiness != nil }, "idle meeting output attempt finishes")
      return (token, readiness)
    }

    let muted = idleAlarm()
    Test.check(muted.readiness == .ready && fake.level(fake.first).volume == 0.5 && fake.level(fake.first).muted == false,
               "an explicitly muted output rings unmuted at half volume")
    Test.check(fake.writes == ["A:volume:0.5", "A:mute:false"], "volume is written before lifting mute")
    lease.release(muted.token)
    Test.check(Test.wait { fake.level(fake.first).volume == 0.28 && fake.level(fake.first).muted == true },
               "dismiss restores the previously muted output and its prior volume")

    let zero = AlarmOutputLease.Route(id: 4, uid: "D")
    fake.select(zero)
    let fromZero = idleAlarm()
    Test.check(fromZero.readiness == .ready && fake.level(zero).volume == 0.5 && fake.level(zero).muted == false,
               "writable volume zero is treated as mute")
    lease.release(fromZero.token)
    Test.check(Test.wait { fake.level(zero).volume == 0 && fake.level(zero).muted == false },
               "release restores zero without changing mute")

    fake.select(fake.next)
    let audible = idleAlarm()
    Test.check(audible.readiness == .ready && fake.level(fake.next).volume == 1, "already audible output still uses the requested loud level")
    lease.release(audible.token)
    Test.check(Test.wait { fake.level(fake.next).volume == 0.61 }, "audible output is restored")

    fake.select(fake.first)
    var stopped = false
    _ = idleAlarm { stopped = true }
    fake.manual(fake.first, 0.35)
    fake.select(fake.next)
    Test.check(Test.wait { stopped && fake.level(fake.first).muted == true }, "a route switch stops the alarm and restores the original mute")
    Test.check(fake.level(fake.first).volume == 0.35, "a manual volume change while ringing wins")
    Test.check(fake.level(fake.next).volume == 0.61, "a replacement route is untouched")

    fake.select(fake.first)
    fake.switchOnVolumeWrite(to: fake.next)
    let changedDuringSetup = idleAlarm()
    Test.check(changedDuringSetup.readiness == .outputChanged, "a replacement during setup cannot authorize playback")
    Test.check(fake.level(fake.first).muted == true && fake.level(fake.next).volume == 0.61, "setup leaves the original mute and replacement gain alone")
    lease.release(changedDuringSetup.token)
    Test.check(Test.wait { fake.level(fake.first).volume == 0.35 }, "an output switch during setup still restores the original gain")

    let writes = fake.writes.count
    for route in [AlarmOutputLease.Route(id: 5, uid: "E"), .init(id: 6, uid: "F"), .init(id: 14, uid: "N")] {
      fake.select(route)
      let unsupported = idleAlarm()
      Test.check(unsupported.readiness == .quietOrUnverified, "a known silent output cannot play when the override is unavailable")
      lease.release(unsupported.token)
    }
    for route in [AlarmOutputLease.Route(id: 3, uid: "C"), .init(id: 13, uid: "M")] {
      fake.select(route)
      let fallback = idleAlarm()
      Test.check(fallback.readiness == .ready, "unknown output or audible fixed gain may play without an override")
      lease.release(fallback.token)
    }
    Test.check(fake.writes.count == writes, "fixed-volume outputs stay unchanged, including mute")

    let fallback = AlarmOutputLease.Route(id: 9, uid: "I")
    fake.select(fallback)
    let withoutMuteState = idleAlarm()
    Test.check(withoutMuteState.readiness == .ready && fake.level(fallback).volume == 0.5 && fake.level(fallback).muted == nil,
               "a device without a mute property can still raise writable zero to half")
    lease.release(withoutMuteState.token)
    Test.check(Test.wait { fake.level(fallback).volume == 0 }, "compare-and-restore works without a mute property")
    fake.manual(fallback, 0.42)
    let audibleWithoutMuteState = idleAlarm()
    Test.check(audibleWithoutMuteState.readiness == .ready && fake.level(fallback).volume == 1, "an audible device without a mute property uses the requested level")
    lease.release(audibleWithoutMuteState.token)
    Test.check(Test.wait { fake.level(fallback).volume == 0.42 }, "a device without a mute property regains its original level")

    let changedVolume: [(uid: String, volume: Float, failure: String)] = [
      ("G", 0.73, "half-volume readback mismatch"),
      ("H", 0.5, "missing half-volume readback"),
      ("J", 0.5, "muting control refuses the write"),
      ("K", 0.64, "volume control reports a failed partial write"),
    ]
    for (index, fault) in changedVolume.enumerated() {
      let route = AlarmOutputLease.Route(id: UInt32(index + 20), uid: fault.uid)
      fake.select(route)
      let partial = idleAlarm()
      Test.check(partial.readiness == .quietOrUnverified && fake.level(route).muted == true && fake.level(route).volume == fault.volume,
                 "keeps mute and blocks playback with \(fault.failure)")
      lease.release(partial.token)
      Test.check(Test.wait { fake.level(route).volume == 0.9 && fake.level(route).muted == true },
                 "restores partially applied gain after \(fault.failure)")
    }
    let failedZero = AlarmOutputLease.Route(id: 25, uid: "L")
    fake.select(failedZero)
    let partialFromZero = idleAlarm()
    Test.check(partialFromZero.readiness == .quietOrUnverified && fake.level(failedZero).volume == 0.15,
               "an unverified partial override from zero blocks playback")
    lease.release(partialFromZero.token)
    Test.check(Test.wait { fake.level(failedZero).volume == 0 && fake.level(failedZero).muted == false }, "partially applied gain restores to zero")

    fake.select(fake.first)
    var chimeReady = false
    let beforeChime = fake.writes.count
    let chime = lease.acquire(owner: .meeting, volume: nil) { _, _ in chimeReady = true }!
    Test.check(Test.wait { chimeReady } && fake.writes.count == beforeChime, "a heads-up leaves mute and output volume alone")
    lease.release(chime)
  }

  static func lease() {
    let fake = FakeOutput()
    let lease = AlarmOutputLease(backend: fake.backend)
    var meetingWasStopped = 0
    var meetingStarted = false
    let meeting = lease.acquire(owner: .meeting, volume: 1, onPreempt: { meetingWasStopped += 1 }) { _, full in
      meetingStarted = full && Thread.isMainThread
    }!
    Test.check(Test.wait { meetingStarted }, "completion on main after setting output")
    Test.check(fake.level(fake.first).volume == 1 && fake.level(fake.first).muted == false, "full volume and unmute")
    fake.manual(fake.first, 0.47)
    var sleepStarted = false
    let sleep = lease.acquire(owner: .sleepAlarm, volume: 0.8) { _, full in sleepStarted = full }!
    Test.check(meetingWasStopped == 1, "Sleep preempts Meeting synchronously")
    lease.release(meeting)
    Test.check(Test.wait { sleepStarted && fake.level(fake.first).volume == 0.8 }, "stale release cannot stop Sleep")
    Test.check(lease.acquire(owner: .meeting, volume: 1) { _, _ in fatalError("denied owner completed") } == nil, "Meeting cannot interrupt Sleep")
    fake.select(fake.next)
    Test.check(Test.wait { fake.level(fake.next).volume == 0.8 }, "Sleep alarm rebases its level after route changes")
    Test.check(fake.level(fake.first).volume == 0.47 && fake.level(fake.first).muted == true, "old route restores manual volume and prior mute")
    lease.release(sleep)
    lease.release(sleep)
    Test.check(Test.wait { fake.level(fake.next).volume == 0.61 }, "Sleep restores replacement output once")
    Test.check(fake.writes.filter { $0 == "B:volume:0.61" }.count == 1, "restore is idempotent")

    var previewStarted = false
    var previewStopped = false
    _ = lease.acquire(owner: .sleepPreview, volume: 1, onPreempt: { previewStopped = true }) { _, full in previewStarted = full }
    Test.check(Test.wait { previewStarted }, "preview starts")
    fake.select(fake.first)
    Test.check(Test.wait { previewStopped && fake.level(fake.next).volume == 0.61 }, "preview stops and restores on route change")
    Test.check(fake.level(fake.first).volume == 0.47, "preview does not raise replacement route")

    let fixed = AlarmOutputLease.Route(id: 3, uid: "C")
    fake.select(fixed)
    var unsupported = false
    let writes = fake.writes.count
    let fixedToken = lease.acquire(owner: .meeting, volume: 1) { _, available in unsupported = !available }!
    Test.check(Test.wait { unsupported }, "software can proceed on unsupported hardware")
    lease.release(fixedToken)
    Test.check(fake.writes.count == writes, "unsupported hardware gets no write")

    fake.select(fake.first)
    var routeMeetingStarted = false
    var routeMeetingStopped = false
    _ = lease.acquire(owner: .meeting, volume: 1, onPreempt: { routeMeetingStopped = true }) { _, full in routeMeetingStarted = full }
    Test.check(Test.wait { routeMeetingStarted }, "meeting starts on original route")
    fake.select(fake.next)
    Test.check(Test.wait { routeMeetingStopped && fake.level(fake.first).volume == 0.47 }, "meeting stops and restores original route")
    Test.check(fake.level(fake.next).volume == 0.61, "meeting leaves replacement route at its prior volume")

    fake.select(fake.first)
    var exitStarted = false
    _ = lease.acquire(owner: .meeting, volume: 1) { _, full in exitStarted = full }
    Test.check(Test.wait { exitStarted }, "meeting starts before normal termination")
    var finished = false
    lease.finishOnExit { finished = Thread.isMainThread }
    Test.check(!finished && Test.wait { finished }, "termination restore is asynchronous")
    Test.check(fake.level(fake.first).volume == 0.47 && fake.level(fake.first).muted == true, "normal termination drains restore")
    Test.check(lease.acquire(owner: .meeting, volume: 1) { _, _ in } == nil, "termination refuses new leases")
  }
}
