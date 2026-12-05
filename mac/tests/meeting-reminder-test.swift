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
    check(!Rules.idleEligible(event, plan: plan, now: due + 30_000, idleSeconds: 609), "active at due never becomes a late idle alarm")
    check(Rules.idleEligible(event, plan: plan, now: due + 30_000, idleSeconds: 630), "a brief late plan can recover qualifying idle time")
    check(!Rules.idleEligible(event, plan: plan, now: due + 120_000, idleSeconds: 800), "no catch-up after grace window")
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
