// Unit tests for the Master 1.89 restart notice (Sources/RestartNoticeCore.swift). The helper's side is not made up by hand: the
// restart helper's own engine (Helper/RebootCore.swift, compiled as shipped) is driven through each story on a fictional
// clock, what it writes is kept the way rebootd keeps it, and the status Master would get is what the rules are asked about.
// Nothing real is touched: no helper is asked, nothing restarts, no window opens, no sound plays, and Master's own note of what
// it showed goes to a throwaway defaults suite, never to com.cincee.ps. Run: bash tests/restart-notice-test.sh
import Foundation

typealias C = RestartNoticeCore
setvbuf(stdout, nil, _IONBF, 0)
var passed = 0, failed = 0
func check(_ name: String, _ ok: Bool, _ detail: @autoclosure () -> String = "") {
  if ok { passed += 1; print("ok -", name) } else { failed += 1; let d = detail(); print("FAIL -", name, d.isEmpty ? "" : "(\(d))") }
}

// ---------- the helper, as rebootd runs it (no IOKit, no files) ----------
final class FakeHelper {
  var history: [HistoryEntry] = [], periods: [LockPeriod] = []
  var saved: RebootState?            // state.json
  var tried: String?                 // the "an automatic restart started in this boot" marker
  var config: RebootConfig
  var engine: RebootEngine!
  var boot: String
  var bootWall: Double               // the wall clock when this boot started
  var now = 0.0                      // continuous seconds since boot
  var clockShift = 0.0               // the clock was moved by this much since boot
  var restarted: String?             // the engine asked for a restart (why)
  var wall: Double { bootWall + now + clockShift }
  /// kern.boottime as Master reads it now (macOS moves it with the clock).
  var bootedAt: Double { bootWall + clockShift }
  init(boot: String, at: Double, config: RebootConfig) { self.boot = boot; bootWall = at; self.config = config }

  func run(_ acts: [RebootAction]) {
    for a in acts {
      switch a {
      case .save: saved = engine.state
      case .saveConfig: config = engine.config
      case .record(let e): history.append(e)
      case .period(let p): periods.append(p)
      case .markTried: tried = boot
      case .restart(let why): restarted = why
      default: break
      }
    }
  }
  /// rebootd starts (at boot, or once the disk is unlocked).
  func start(_ session: ConsoleSession) {
    var first: [RebootAction] = []
    engine = RebootEngine(config: config, loaded: saved, boot: boot, now: now, wall: wall, triedThisBoot: tried == boot, session: session, log: &first)
    run(first)
    step(.start, session)
  }
  func step(_ ev: RebootEvent, _ session: ConsoleSession) { run(engine.step(ev, session: session, now: now, wall: wall)) }
  func at(_ t: Double, _ session: ConsoleSession, _ ev: RebootEvent = .tick) { now = t; step(ev, session) }
  /// A Restart or Shut down asked through Master (rebootd's asked()).
  func asked(restart: Bool) {
    run(engine.explicitPower(restart: restart, now: now, wall: wall))
    history.append(HistoryEntry(at: wall, kind: restart ? "remote" : "shutdown", text: "\(restart ? "Restarted" : "Shut down"): asked"))
  }
  /// Sentry mode's restart (rebootd's checkSentry .fire).
  func sentryFired() {
    run(engine.explicitPower(restart: true, now: now, wall: wall))
    history.append(HistoryEntry(at: wall, kind: "sentry", text: "Restarted: Sentry mode was not unlocked in time"))
  }
  func setConfig(_ d: [String: Any], _ session: ConsoleSession) -> Bool {
    guard let c = RebootConfig.parse(d) else { return false }
    config = c
    run(engine.setConfig(c, now: now, wall: wall, session: session))
    return true
  }
  /// The Mac goes down and comes up `after` seconds later as another boot. The files stay; the engine is gone.
  func goDown(after: Double, as next: String) {
    bootWall = wall + after; clockShift = 0; now = 0; boot = next; engine = nil; restarted = nil
  }
  /// What Master gets from status() (rebootd's statusData), through JSON as over XPC.
  func status() -> [String: Any] {
    let d: [String: Any] = [
      "mode": engine.config.mode.rawValue, "minutes": engine.config.minutes, "bootedAt": bootedAt,
      "history": history.suffix(50).map { ["at": $0.at, "kind": $0.kind, "text": $0.text] },
      "periods": periods.suffix(3).reversed().map { ["lockedAt": $0.lockedAt, "endedAt": $0.endedAt, "ran": $0.ran, "end": $0.end] as [String: Any] },
    ]
    let data = try! JSONSerialization.data(withJSONObject: d)
    return try! JSONSerialization.jsonObject(with: data) as! [String: Any]
  }
}

let T0 = 1_797_000_000.0                       // some Thursday in December 2026
let active18 = RebootConfig(mode: .active, minutes: 18 * 60)
func facts(_ h: FakeHelper, seen: C.Seen = C.Seen(seeded: true), travelOn: Bool = false, travelSince: Double? = nil, live: Bool = true) -> C.Facts {
  let st = h.status()
  return C.Facts(helperLive: live, history: C.entries(st["history"]), periods: C.periods(st["periods"]), bootedAt: h.bootedAt, boot: h.boot,
                 seen: seen, travelOn: travelOn, travelSince: travelSince)
}
/// A Mac that is signed in, then locked at one hour of uptime.
func lockedMac(_ config: RebootConfig = active18, boot: String = "A") -> FakeHelper {
  let h = FakeHelper(boot: boot, at: T0, config: config)
  h.now = 2400; h.start(.unlocked)
  h.at(3600, .unlocked)
  h.at(3602, .locked)
  return h
}
/// The timer's own restart: it stays locked for the whole countdown, the helper restarts it, the person signs in 5 hours later.
func masterRestart(_ config: RebootConfig = active18, lateBy: Double = 4, downFor: Double = 35) -> (h: FakeHelper, at: Double) {
  let h = lockedMac(config)
  h.at(3600 + Double(config.effectiveMinutes) * 60 + lateBy, .locked)
  let at = h.wall
  h.at(h.now + 2, .locked)                      // the helper lives a moment longer while shutdown gets going
  h.goDown(after: downFor, as: "B")
  h.now = 5 * 3600; h.start(.unlocked)
  return (h, at)
}

// ---------- 1. the timer's own restart ----------
do {
  let h0 = lockedMac()
  h0.at(3600 + 18 * 3600 + 4, .locked)
  check("the shipped engine restarts a Mac that stayed locked for the set time", h0.restarted?.hasPrefix("auto reboot") == true)
  let (h, at) = masterRestart()
  let st = h.status()
  let kinds = C.entries(st["history"]).map { $0.kind }
  check("the helper's next start in another boot writes one history line of kind restart, dated when the restart began",
        kinds.filter { $0 == "restart" }.count == 1 && C.entries(st["history"]).first { $0.kind == "restart" }?.at == at, "\(kinds)")
  check("and its lock period ended as timer at that same moment", C.periods(st["periods"]).contains { $0.end == "timer" && $0.endedAt == at })
  let o = C.decide(facts(h))
  check("Master auto reboot: the card shows", o.why == .show && o.show?.at == at && o.consume == nil && !o.seed, "\(o)")
  check("it had been locked for 18 hours and a few seconds", o.show?.locked.map { abs($0 - (18 * 3600 + 4)) < 1 } == true, "\(String(describing: o.show?.locked))")
  check("the headline, word for word", C.line(app: "Master", locked: o.show?.locked) == "Master restarted your Mac after 18 hours of it being locked")
  // written down once it is on screen: never again, for this restart or in this boot
  let seen = C.seenShown(o.show!, seen: C.Seen(seeded: true), boot: h.boot)
  check("once shown, Master has written down this restart and this boot", seen == C.Seen(seeded: true, id: o.show!.id, boot: "B"))
  check("record already shown: no second card", C.decide(facts(h, seen: seen)).why == .shown)
  check("the same restart is not shown again after Master is opened again (only the restart is remembered)", C.decide(facts(h, seen: C.Seen(seeded: true, id: seen.id, boot: nil))).why == .shown)
  check("never two cards in one boot (only the boot is remembered)", C.decide(facts(h, seen: C.Seen(seeded: true, id: "1.000", boot: "B"))).why == .shown)
  check("an unreadable boot id never matches by itself", { var f = facts(h, seen: C.Seen(seeded: true, id: nil, boot: "")); f.boot = ""; return C.decide(f).why == .show }())
  check("the helper not answering yet: nothing is decided and nothing is written down",
        { let x = C.decide(facts(h, seen: C.Seen(), live: false)); return x.why == .noHelper && !x.seed && x.consume == nil && C.seenAfter(x, seen: C.Seen()) == nil }())
}

// ---------- 2. every other way a Mac restarts ----------
do {   // by hand, unlocked (Apple menu), no Master restart ever before
  let h = lockedMac()
  h.at(7200, .unlocked)
  h.goDown(after: 40, as: "B"); h.now = 120; h.start(.unlocked)
  check("manual restart: no card", C.decide(facts(h)).why == .noRecord)
}
do {   // an update restarts the Mac from the login window after a lock (macOS installs at night)
  let h = lockedMac()
  h.at(20_000, .locked)
  h.goDown(after: 600, as: "B"); h.now = 300; h.start(.unlocked)
  let o = C.decide(facts(h))
  check("update restart while locked: no card (the helper only notes that the lock ended with a new start)",
        o.why == .noRecord && C.periods(h.status()["periods"]).first?.end == "boot", "\(o)")
}
do {   // a crash (kernel panic) or a power loss in the middle of the countdown, one second before the deadline
  let h = lockedMac()
  h.at(3600 + 18 * 3600 - 1, .locked)
  check("one second before the deadline nothing is started", h.restarted == nil)
  h.goDown(after: 20, as: "B"); h.now = 60; h.start(.unlocked)
  check("crash or power loss just before the deadline: no card", C.decide(facts(h)).why == .noRecord)
}
do {   // Restart asked from the other Mac or the phone
  let h = lockedMac()
  h.at(9000, .locked); h.asked(restart: true)
  h.goDown(after: 30, as: "B"); h.now = 400; h.start(.unlocked)
  let o = C.decide(facts(h))
  check("remote Restart: no card (it was asked for; the helper writes remote, never restart)",
        o.why == .noRecord && C.entries(h.status()["history"]).last?.kind == "remote", "\(o)")
}
do {   // Shut down asked, switched on again later
  let h = lockedMac()
  h.at(9000, .locked); h.asked(restart: false)
  h.goDown(after: 8 * 3600, as: "B"); h.now = 200; h.start(.unlocked)
  check("Shut down, then switched on: no card", C.decide(facts(h)).why == .noRecord)
}
do {   // Sentry mode's own restart
  let h = lockedMac()
  h.at(9000, .locked); h.sentryFired()
  h.goDown(after: 30, as: "B"); h.now = 200; h.start(.unlocked)
  check("Sentry mode's restart: no card (not the auto reboot after lock)", C.decide(facts(h)).why == .noRecord)
}
do {   // Watch only never restarts
  let h = lockedMac(RebootConfig(mode: .watch, minutes: 18 * 60))
  h.at(3600 + 18 * 3600 + 4, .locked)
  check("Watch only: the engine restarts nothing", h.restarted == nil && h.history.last?.kind == "would")
  h.goDown(after: 3600, as: "B"); h.now = 200; h.start(.unlocked)
  check("Watch only, then a restart by hand: no card", C.decide(facts(h)).why == .noRecord)
}
do {   // the timer's restart is still under way: Master is asked in the SAME boot (it never is in practice: the Mac is locked)
  let h = lockedMac()
  h.at(3600 + 18 * 3600 + 4, .locked)
  check("a restart only just started in this boot is never announced (kind attempt, not restart)", C.decide(facts(h)).why == .noRecord)
}

// ---------- 3. a restart asked for, or a helper that gave up, after the timer's own try ----------
do {
  let h = lockedMac()
  h.at(3600 + 18 * 3600 + 4, .locked)             // the timer's try (it does not take: the Mac stays up)
  h.at(h.now + 100, .locked); h.asked(restart: true)   // then a Restart from the phone
  h.goDown(after: 30, as: "B"); h.now = 300; h.start(.unlocked)
  let o = C.decide(facts(h))
  check("a remote Restart right after the timer's own try: no card (the asked one brought it down)", o.why == .explicit, "\(o)")
}
do {
  let h = lockedMac()
  let dl = 3600 + 18 * 3600.0
  h.at(dl + 4, .locked); h.at(dl + 184, .locked); h.at(dl + 364, .locked)   // three tries, none takes
  h.at(dl + 544, .locked)                                                     // the helper gives up
  check("the shipped engine gives up after three tries", h.history.last?.kind == "gaveup" && h.engine.state.attempts == 3)
  h.at(dl + 560, .locked)
  h.goDown(after: 25, as: "B"); h.now = 300; h.start(.unlocked)               // the person holds the power button at the lock screen
  let o = C.decide(facts(h))
  check("the helper gave up and something else restarted the Mac soon after: no card", o.why == .gaveUp, "\(o)")
}
do {   // the second try takes: it is the one written down, with the three minutes more it was locked
  let h = lockedMac()
  let dl = 3600 + 18 * 3600.0
  h.at(dl + 4, .locked); h.at(dl + 6, .locked); h.at(dl + 184, .locked)
  let at = h.wall
  h.goDown(after: 30, as: "B"); h.now = 300; h.start(.unlocked)
  let o = C.decide(facts(h))
  check("the second try took: the card shows for that moment", o.why == .show && o.show?.at == at, "\(o)")
  check("and says the three minutes more", C.line(app: "Master", locked: o.show?.locked) == "Master restarted your Mac after 18 hours 3 minutes of it being locked", C.line(app: "Master", locked: o.show?.locked))
}

// ---------- 4. an older boot, and a boot nobody signed in to ----------
do {
  let (h, _) = masterRestart()
  h.at(6 * 3600, .unlocked)
  h.goDown(after: 45, as: "C"); h.now = 100; h.start(.unlocked)    // a restart by hand the next morning, card never seen
  let o = C.decide(facts(h))
  check("record from an older boot: no card", o.why == .olderBoot, "\(o)")
}
do {
  let h = lockedMac()
  h.at(3600 + 18 * 3600 + 4, .locked)
  h.goDown(after: 35, as: "B")                       // up again at the login window; the disk is locked, the helper cannot start
  h.now = 2 * 3600                                   // nobody signs in; the battery runs out
  h.bootWall = h.wall + 9 * 3600; h.now = 0; h.boot = "C"   // switched on again nine hours later
  h.now = 90; h.start(.unlocked)
  let o = C.decide(facts(h))
  check("Master restarted it, then it went down again before anyone signed in: this start is not Master's, no card", o.why == .olderBoot, "\(o)")
}
do {
  // masterRestart lets the helper live 2 s after the restart began, then the Mac is down for `downFor`
  let (h, at) = masterRestart(downFor: C.window - 3)
  check("this start 599 s after the restart began (just inside the window): shows", h.bootedAt - at == C.window - 1 && C.decide(facts(h)).why == .show)
  let (h2, at2) = masterRestart(downFor: C.window - 1)
  check("601 s after (just outside the window): no card", h2.bootedAt - at2 == C.window + 1 && C.decide(facts(h2)).why == .olderBoot)
}

// ---------- 5. Travel mode ----------
do {
  let (h, at) = masterRestart(RebootConfig(mode: .active, minutes: 120))
  let o = C.decide(facts(h, travelOn: true, travelSince: at - 5 * 3600))
  check("Travel mode was on at the restart: no card, and the restart is written down as dealt with", o.why == .travel && o.show == nil && o.consume?.at == at, "\(o)")
  let seen = C.seenAfter(o, seen: C.Seen(seeded: true))
  check("so it can never show later, even with Travel mode off again", seen != nil && C.decide(facts(h, seen: seen!)).why == .shown)
  check("no boot is written down for a card that never showed", seen?.boot == nil)
  check("Travel mode on with no start time written down counts as on at the restart", C.decide(facts(h, travelOn: true, travelSince: nil)).why == .travel)
  check("Travel mode switched on only after the restart: the card still shows", C.decide(facts(h, travelOn: true, travelSince: at + 3600)).why == .show)
  check("Travel mode off: shows", C.decide(facts(h, travelOn: false, travelSince: at - 100)).why == .show)
}

// ---------- 6. the first run of this code on a Mac (an update from 1.88, a fresh install) ----------
do {
  let (h, at) = masterRestart()
  let o = C.decide(facts(h, seen: C.Seen()))
  check("first run with a Master restart already in this boot: only noted, no card", o.why == .firstRun && o.show == nil && o.consume?.at == at && o.seed, "\(o)")
  let seen = C.seenAfter(o, seen: C.Seen())!
  check("noted: seeded, and that restart is dealt with", seen.seeded && seen.id == o.consume?.id && seen.boot == nil)
  check("and it stays quiet afterwards", C.decide(facts(h, seen: seen)).why == .shown)
  // the next Master restart after the update is announced
  h.at(6 * 3600, .unlocked); h.at(6 * 3600 + 2, .locked)
  h.at(6 * 3600 + 18 * 3600 + 3, .locked)
  check("the engine restarts again in the next boot", h.restarted != nil)
  h.goDown(after: 30, as: "C"); h.now = 4000; h.start(.unlocked)
  check("the next Master restart after the update shows", C.decide(facts(h, seen: seen)).why == .show)
  let clean = lockedMac(); clean.at(7200, .unlocked)
  let first = C.decide(facts(clean, seen: C.Seen()))
  check("first run with nothing to note: just seeded", first.why == .noRecord && first.seed && C.seenAfter(first, seen: C.Seen()) == C.Seen(seeded: true))
}

// ---------- 7. clock changes ----------
do {
  let (h, _) = masterRestart()
  h.clockShift = -3600
  check("the clock was moved back an hour after the restart: the line looks newer than this start, no card", C.decide(facts(h)).why == .clock)
  h.clockShift = 7200
  check("the clock was moved on two hours after the restart: it looks like an older boot, no card", C.decide(facts(h)).why == .olderBoot)
  h.clockShift = 3
  check("a small correction of the clock (3 s on): still shows", C.decide(facts(h)).why == .show)
  h.clockShift = -3
  check("a small correction of the clock (3 s back): still shows", C.decide(facts(h)).why == .show)
  var f = facts(h); f.bootedAt = 0
  check("a boot time that cannot be read: no card", C.decide(f).why == .clock)
}
do {   // the clock moves an hour on WHILE the Mac is locked (the countdown is continuous time, so it is still 18 hours)
  let h = lockedMac()
  h.at(40_000, .locked); h.clockShift = 3600; h.at(40_002, .locked)
  h.at(3600 + 18 * 3600 + 4, .locked)
  check("a clock change does not move the restart itself", h.restarted != nil)
  let at = h.wall
  h.at(h.now + 2, .locked)
  h.goDown(after: 35, as: "B"); h.now = 3600; h.start(.unlocked)
  let o = C.decide(facts(h))
  check("clock moved on during the lock: the card shows", o.why == .show && o.show?.at == at, "\(o)")
  check("and still says 18 hours (the helper's own count, not the two wall times)", o.show?.locked.map { C.lockedText($0) } == "18 hours", "\(String(describing: o.show?.locked))")
}

// ---------- 8. how long it was locked ----------
do {
  let (h, _) = masterRestart(RebootConfig(mode: .active, minutes: 18 * 60, testOnce: true))
  let o = C.decide(facts(h))
  check("the 5 minute test is the timer's own restart too: shows, 5 minutes", o.why == .show && o.show?.locked.map { C.lockedText($0) } == "5 minutes", "\(o)")
}
do {
  let (h, _) = masterRestart(RebootConfig(mode: .active, minutes: 750))
  check("a timer of 12 hours 30 minutes reads that way", C.line(app: "Master", locked: C.decide(facts(h)).show?.locked) == "Master restarted your Mac after 12 hours 30 minutes of it being locked")
}
do {   // Postpone from the phone: an hour more
  let h = lockedMac()
  h.at(50_000, .locked)
  let p = h.engine.postpone(from: "phone", now: h.now, wall: h.wall, session: .locked); h.run(p.actions)
  check("the shipped engine takes a Postpone", p.ok)
  h.at(3600 + 18 * 3600 + 4, .locked)
  check("postponed: nothing at the old deadline", h.restarted == nil)
  h.at(3600 + 19 * 3600 + 4, .locked)
  h.at(h.now + 2, .locked)
  h.goDown(after: 35, as: "B"); h.now = 3600; h.start(.unlocked)
  check("after a Postpone it says how long it really was locked", C.decide(facts(h)).show?.locked.map { C.lockedText($0) } == "19 hours")
}
do {   // the lock period is no longer among the three the helper lists
  let (h, at) = masterRestart()
  var f = facts(h); f.periods = [C.Period(endedAt: at + 9000, ran: 50, end: "unlock"), C.Period(endedAt: at + 8000, ran: 40, end: "unlock"), C.Period(endedAt: at + 7000, ran: 30, end: "unlock")]
  let o = C.decide(f)
  check("the lock period no longer listed: the card still shows, without a length", o.why == .show && o.show?.locked == nil)
  check("and the headline says so plainly", C.line(app: "Master", locked: nil) == "Master restarted your Mac after it stayed locked")
  check("a timer period from another restart is never borrowed", C.locked(for: at, in: [C.Period(endedAt: at - 5000, ran: 64_800, end: "timer")]) == nil
        && C.locked(for: at, in: [C.Period(endedAt: at + 60, ran: 64_800, end: "timer")]) == nil)
  check("a length that makes no sense is dropped", C.locked(for: at, in: [C.Period(endedAt: at, ran: 5, end: "timer")]) == nil
        && C.locked(for: at, in: [C.Period(endedAt: at, ran: 400 * 3600, end: "timer")]) == nil)
}
check("odd status values are dropped, not trusted", C.entries(["x"]).isEmpty && C.entries([["at": "soon", "kind": "restart"], ["at": 0, "kind": "restart"], ["kind": "restart"]]).isEmpty
      && C.periods([["endedAt": 1.0, "end": "timer"]]).isEmpty && C.entries(nil).isEmpty && C.periods(nil).isEmpty)

// ---------- 9. the words ----------
check("plain lengths", C.plain(minutes: 5) == "5 minutes" && C.plain(minutes: 10) == "10 minutes" && C.plain(minutes: 1) == "1 minute" && C.plain(minutes: 60) == "1 hour"
      && C.plain(minutes: 61) == "1 hour 1 minute" && C.plain(minutes: 1080) == "18 hours" && C.plain(minutes: 750) == "12 hours 30 minutes" && C.plain(minutes: 4320) == "72 hours"
      && C.plain(minutes: 0) == "1 minute")
check("locked time is whole minutes, never rounded up", C.lockedText(64_804) == "18 hours" && C.lockedText(64_859.9) == "18 hours" && C.lockedText(64_860) == "18 hours 1 minute"
      && C.lockedText(300) == "5 minutes" && C.lockedText(45_000) == "12 hours 30 minutes")
check("the headline with the app renamed", C.line(app: "Focus", locked: 64_800) == "Focus restarted your Mac after 18 hours of it being locked")

func cal(_ tz: String) -> Calendar { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: tz)!; return c }
func epoch(_ y: Int, _ mo: Int, _ d: Int, _ h: Int, _ mi: Int, _ c: Calendar) -> Double {
  c.date(from: DateComponents(year: y, month: mo, day: d, hour: h, minute: mi))!.timeIntervalSince1970
}
do {
  let tb = cal("Asia/Dubai"), gb = Locale(identifier: "en_GB"), us = Locale(identifier: "en_US")
  let at = epoch(2026, 12, 11, 3, 12, tb)
  func w(_ now: Double, _ l: Locale = gb, _ c: Calendar = tb) -> String { C.whenText(at: at, now: now, calendar: c, locale: l) }
  check("today: the time alone", w(epoch(2026, 12, 11, 10, 0, tb)) == "It happened at 03:12", w(epoch(2026, 12, 11, 10, 0, tb)))
  check("today, a 12 hour clock", w(epoch(2026, 12, 11, 10, 0, tb), us).replacingOccurrences(of: "\u{202F}", with: " ") == "It happened at 3:12 AM", w(epoch(2026, 12, 11, 10, 0, tb), us))
  check("today, one minute before midnight", w(epoch(2026, 12, 11, 23, 59, tb)) == "It happened at 03:12")
  check("yesterday, from just after midnight", w(epoch(2026, 12, 12, 0, 1, tb)) == "It happened yesterday at 03:12", w(epoch(2026, 12, 12, 0, 1, tb)))
  check("two days on: the weekday", w(epoch(2026, 12, 13, 9, 0, tb)) == "It happened on Friday at 03:12", w(epoch(2026, 12, 13, 9, 0, tb)))
  check("six days on: still the weekday", w(epoch(2026, 12, 17, 9, 0, tb)) == "It happened on Friday at 03:12")
  check("a week on: the date", w(epoch(2026, 12, 18, 9, 0, tb)) == "It happened on 11 December at 03:12", w(epoch(2026, 12, 18, 9, 0, tb)))
  check("a week on, United States order", w(epoch(2026, 12, 18, 9, 0, tb), us).replacingOccurrences(of: "\u{202F}", with: " ") == "It happened on December 11 at 3:12 AM", w(epoch(2026, 12, 18, 9, 0, tb), us))
  check("another year: the year too", w(epoch(2027, 1, 20, 9, 0, tb)) == "It happened on 11 December 2026 at 03:12", w(epoch(2027, 1, 20, 9, 0, tb)))
  // local time is the Mac's zone now: the same moment read in London is the evening before
  let ld = cal("Europe/London")
  check("local time follows the Mac's time zone (the same moment in London)", C.whenText(at: at, now: epoch(2026, 12, 11, 8, 0, ld), calendar: ld, locale: gb) == "It happened yesterday at 23:12",
        C.whenText(at: at, now: epoch(2026, 12, 11, 8, 0, ld), calendar: ld, locale: gb))
  // the clocks go forward in London on 28 March 2027: 23:30 the night before is still "yesterday", not two days ago
  let before = epoch(2027, 3, 27, 23, 30, ld)
  check("a clock change night counts days by the calendar", C.whenText(at: before, now: epoch(2027, 3, 28, 12, 0, ld), calendar: ld, locale: gb) == "It happened yesterday at 23:30")
  check("a moment the clock says is still ahead reads as today, never a negative day", C.whenText(at: at, now: at - 3600, calendar: tb, locale: gb) == "It happened at 03:12")
}

// ---------- 10. the timer: the same limits and lengths as Security ----------
check("the limits are the helper's own (10 minutes to 72 hours)", C.minMinutes == RebootConfig.minMinutes && C.maxMinutes == RebootConfig.maxMinutes)
do {
  let src = (try? String(contentsOfFile: (ProcessInfo.processInfo.environment["PS_MAC_DIR"] ?? ".") + "/Sources/AutoReboot.swift", encoding: .utf8)) ?? ""
  let list = C.choices.map(String.init).joined(separator: ", ")
  check("the lengths offered are Security's (AutoReboot.minuteChoices, read from the source)", src.contains("static let minuteChoices = [\(list)]"), list)
  check("and its range (AutoReboot.minuteRange)", src.contains("static let minuteRange = 10...(72 * 60)"))
}
check("every length offered is one the helper takes", C.choices.allSatisfy { RebootConfig.parse(["mode": "active", "minutes": $0]) != nil && C.allowed($0) })
check("outside the limits the helper takes nothing, and neither does the card", RebootConfig.parse(["mode": "active", "minutes": 9]) == nil && RebootConfig.parse(["mode": "active", "minutes": 4321]) == nil
      && !C.allowed(9) && !C.allowed(4321) && C.allowed(10) && C.allowed(4320))
check("longer: one step up Security's lengths", C.longer(1080) == 1440 && C.longer(10) == 30 && C.longer(2880) == 4320)
check("longer from a length that is not on the list goes to the next one that is", C.longer(750) == 1080 && C.longer(11) == 30)
check("72 hours is the top", C.longer(4320) == nil && C.longer(4000) == 4320)
check("shorter only ever goes back to where it stood when the card opened", C.shorter(1440, floor: 1080) == 1080 && C.shorter(1080, floor: 1080) == nil && C.shorter(720, floor: 1080) == nil
      && C.shorter(2160, floor: 1080) == 1440)
check("back down to a starting length that is not on the list", C.shorter(1080, floor: 750) == 750 && C.shorter(1440, floor: 750) == 1080 && C.shorter(750, floor: 750) == nil)
do {   // walking up from 18 hours reaches 72 hours in four presses and stops
  var m = 1080, steps = [Int]()
  while let n = C.longer(m) { m = n; steps.append(n) }
  check("up from 18 hours: 24, 36, 48, 72 hours, then no further", steps == [1440, 2160, 2880, 4320])
}

// ---------- 11. saving: the same settings the helper gets from Security, and the read back ----------
do {
  let h = lockedMac(); h.at(7200, .unlocked)
  check("the helper holds 18 hours", h.status()["minutes"] as? Int == 1080)
  // Security's path: Master sends {mode, minutes, testOnce} with setConfig, the helper answers its status
  check("the helper takes 24 hours", h.setConfig(["mode": "active", "minutes": 1440, "testOnce": false], .unlocked))
  let st = h.status()
  check("read back from the helper's status: it took", C.readBack(asked: 1440, effectiveMode: "active", effectiveMinutes: 1440, helperMode: st["mode"] as? String, helperMinutes: st["minutes"] as? Int) == .took)
  check("a status that still says the old length is not a yes", C.readBack(asked: 2160, effectiveMode: "active", effectiveMinutes: 2160, helperMode: st["mode"] as? String, helperMinutes: st["minutes"] as? Int) == nil)
  check("no answer is not a yes", C.readBack(asked: 1440, effectiveMode: "active", effectiveMinutes: 1440, helperMode: nil, helperMinutes: nil) == nil)
  check("another mode than Master sent is not a yes", C.readBack(asked: 1440, effectiveMode: "active", effectiveMinutes: 1440, helperMode: "watch", helperMinutes: 1440) == nil)
  // Travel mode lays its own shorter timer over the person's (TravelCore.effective): the helper gets 2 hours
  let eff = TravelCore.effective(mode: "active", minutes: 1440, travel: TravelState(on: true, since: 1, prefs: TravelPrefs(minutes: 120)))
  check("with Travel mode on Master sends the helper Travel mode's 2 hours", eff.mode == "active" && eff.minutes == 120 && h.setConfig(["mode": eff.mode, "minutes": eff.minutes, "testOnce": false], .unlocked))
  let st2 = h.status()
  check("read back then: saved, and held at 2 hours for now", C.readBack(asked: 1440, effectiveMode: eff.mode, effectiveMinutes: eff.minutes, helperMode: st2["mode"] as? String, helperMinutes: st2["minutes"] as? Int) == .held(120))
  check("an unlocked Mac is never restarted by a change of the timer", h.restarted == nil)
}
do {
  func s(_ helperMin: Int?, helperAt: Double, reasked: Double?, now: Double, asked: Int = 1440) -> C.SaveStep {
    C.saveStep(asked: asked, effectiveMode: "active", effectiveMinutes: asked, helperMode: helperMin == nil ? nil : "active", helperMinutes: helperMin, helperAt: helperAt, started: 100, reasked: reasked, now: now)
  }
  check("just sent: wait", s(1080, helperAt: 90, reasked: nil, now: 100.1) == .wait)
  check("the helper answered the settings: ask it once more by itself", s(1440, helperAt: 100.3, reasked: nil, now: 100.4) == .reask)
  check("asked again, no fresh answer yet: wait (the settings' own answer does not count as the read back)", s(1440, helperAt: 100.3, reasked: 100.4, now: 100.5) == .wait)
  check("the fresh status says 24 hours: confirmed", s(1440, helperAt: 100.6, reasked: 100.4, now: 100.7) == .done(.took))
  check("an old status that arrives late is not taken as a no: keep waiting", s(1080, helperAt: 100.6, reasked: 100.4, now: 100.7) == .wait)
  check("no answer at all in 8 s: not confirmed", s(nil, helperAt: 50, reasked: nil, now: 108.1) == .done(.unconfirmed(nil)))
  check("answers, but never the new length: not confirmed, with what the helper holds", s(1080, helperAt: 104, reasked: 100.4, now: 108.1) == .done(.unconfirmed(1080)))
  check("a yes that comes in on the last look still counts", s(1440, helperAt: 108, reasked: 100.4, now: 108.2) == .done(.took))
  check("the wait is 8 s, presses settle for under half a second", C.saveTimeout == 8 && C.saveDelay < 0.5 && C.saveLook <= 0.2)
}
check("what the line under the timer says", C.Status.hint.text == "Too soon? Make it longer here, up to 72 hours" && C.Status.top.text == "72 hours is the longest it goes"
      && C.Status.saving(1440).text == "Saving 24 hours" && C.Status.saved(1440).text == "Saved. Your Mac now restarts after 24 hours locked"
      && C.Status.held(1440, 120, .travel).text == "Saved as 24 hours. Travel mode keeps it at 2 hours for now"
      && C.Status.held(1440, 2160, .sleep).text == "Saved as 24 hours. Your sleep keeps it at 36 hours for now"
      && C.Status.unconfirmed(1440).text == "The restart helper has not confirmed 24 hours yet"
      && C.Status.helperOff.text == "The restart helper is not running, so this cannot be changed here"
      && C.Status.locked("Master").text == "Unlock Master to change this here")
check("the line after a save", C.status(after: .took, asked: 1440, hold: .travel) == .saved(1440) && C.status(after: .held(120), asked: 1440, hold: .travel) == .held(1440, 120, .travel)
      && C.status(after: .unconfirmed(1080), asked: 1440, hold: .sleep) == .unconfirmed(1440))
check("the line at rest", C.resting(minutes: 1080, helperOn: true, unlocked: true, app: "Master") == .hint && C.resting(minutes: 4320, helperOn: true, unlocked: true, app: "Master") == .top
      && C.resting(minutes: 1080, helperOn: false, unlocked: true, app: "Master") == .helperOff)
check("with Master itself locked the timer cannot be changed from the card (Security's own control is out of reach then too), and the card says so",
      C.resting(minutes: 1080, helperOn: true, unlocked: false, app: "Master") == .locked("Master") && !C.canChange(helperOn: true, unlocked: false)
      && !C.canChange(helperOn: false, unlocked: true) && C.canChange(helperOn: true, unlocked: true) && C.Status.locked("Master").lock && !C.Status.locked("Master").warn && !C.Status.locked("Master").good
      && C.resting(minutes: 1080, helperOn: false, unlocked: false, app: "Master") == .helperOff)
check("only a confirmed save gets the tick", C.Status.saved(1440).good && C.Status.held(1440, 120, .travel).good && !C.Status.saving(1440).good && !C.Status.unconfirmed(1440).good
      && C.Status.unconfirmed(1440).warn && C.Status.helperOff.warn && !C.Status.hint.warn && !C.Status.saved(1440).warn)
check("the other words", C.closeTitle == "Close" && C.timerLabel == "Restart after" && C.shorterHelp == "Shorter" && C.longerHelp == "Longer")
do {
  let all: [String] = [C.Status.hint, .top, .saving(1440), .saved(1440), .held(1440, 120, .travel), .held(1440, 120, .sleep), .unconfirmed(1440), .helperOff, .locked("Master")].map { $0.text }
    + [C.line(app: "Master", locked: 64_800), C.line(app: "Master", locked: nil), C.closeTitle, C.timerLabel, C.shorterHelp, C.longerHelp,
       C.whenText(at: T0, now: T0 + 86_400 * 9, calendar: cal("Asia/Dubai"), locale: Locale(identifier: "en_GB"))]
  check("no em or en dash and no Terminal in anything shown", all.allSatisfy { !$0.contains("\u{2014}") && !$0.contains("\u{2013}") && !$0.contains("Terminal") })
}

// ---------- 12. Master's own note of what it showed: a throwaway defaults suite, never com.cincee.ps ----------
do {
  let name = "master-restartnote-test-\(UUID().uuidString)"
  let d = UserDefaults(suiteName: name)!
  check("nothing written down yet: not seeded, nothing shown", C.readSeen(d) == C.Seen())
  let s = C.Seen(seeded: true, id: "1797068404.000", boot: "B")
  C.writeSeen(s, to: d)
  check("written and read back", C.readSeen(d) == s)
  C.writeSeen(C.Seen(seeded: true, id: nil, boot: nil), to: d)
  check("cleared values read as none", C.readSeen(d) == C.Seen(seeded: true))
  d.removePersistentDomain(forName: name)
  check("the throwaway suite is gone again", UserDefaults(suiteName: name)!.object(forKey: C.seededKey) == nil)
  check("the real Master settings were never opened by this test", UserDefaults.standard.object(forKey: C.idKey) == nil && Bundle.main.bundleIdentifier != "com.cincee.ps")
  check("the keys are Master's own, under one name", [C.seededKey, C.idKey, C.bootKey].allSatisfy { $0.hasPrefix("restartNote.") })
  check("the id is the restart's moment to the millisecond", C.Record(at: 1_797_068_404.0004, locked: nil).id == "1797068404.000")
}

// ---------- 13. the sound, and the small moves inside the card ----------
check("a sound only with Master's island sounds on, Do Not Disturb not muting sounds, and private mode off",
      C.sounds(islandSounds: true, dndMutes: false, privateOn: false) && !C.sounds(islandSounds: false, dndMutes: false, privateOn: false)
      && !C.sounds(islandSounds: true, dndMutes: true, privateOn: false) && !C.sounds(islandSounds: true, dndMutes: false, privateOn: true))
do {
  let tones = C.openTones(landAt: 1.0)
  check("the sound is soft: three short quiet tones, quieter than the check-in's landing note", tones.count == 3 && tones.allSatisfy { $0.peak <= 0.05 && $0.dur <= 0.25 && $0.wave == 0 } && C.openVolume <= 0.45
        && tones.map { $0.peak }.max()! < CheckInCore.backTones(landAt: 0.4).map { $0.peak }.max()!)
}
do {
  let a = C.swap(0, up: true), b = C.swap(1, up: true)
  check("the length swap starts on the old words and ends on the new, exactly in place", a.outAlpha == 1 && a.outShift == 0 && a.inAlpha == 0 && b.outAlpha == 0 && b.inAlpha == 1 && b.inShift == 0)
  var ok = true, prevIn = -1.0, prevOut = 2.0
  for i in 0...100 { let s = C.swap(Double(i) / 100, up: true); if s.inAlpha < prevIn - 1e-9 || s.outAlpha > prevOut + 1e-9 || abs(s.inShift) > C.swapTravel + 1e-9 || abs(s.outShift) > C.swapTravel + 1e-9 { ok = false }; prevIn = s.inAlpha; prevOut = s.outAlpha }
  check("it only ever fades one way and never travels more than 8 points", ok)
  check("longer goes up, shorter goes down", C.swap(0.5, up: true).outShift < 0 && C.swap(0.5, up: true).inShift > 0 && C.swap(0.5, up: false).outShift > 0 && C.swap(0.5, up: false).inShift < 0)
  check("past the ends it stays put (a spring's overshoot moves nothing)", C.swap(1.04, up: true) == b && C.swap(-0.2, up: true) == a)
  check("the tick draws in after the words begin and is whole at the end", C.tickDrawn(0.3) == 0 && C.tickDrawn(1) == 1 && C.tickDrawn(0.7) > 0 && C.tickDrawn(0.7) < 1)
  check("the card is one size", C.cardSize == CGSize(width: 440, height: 238))
}

// ---------- L9 (1.89 review): no timer while the Mac is locked or in private mode ----------
// The card used to look again every 20 s for as long as the Mac stayed locked or private mode stayed on. It now waits for
// the two events that end the wait (the Mac unlocked, private mode off) and is otherwise idle. Once only is unchanged.
do {
  let dir = ProcessInfo.processInfo.environment["PS_MAC_DIR"] ?? "."
  func code(_ f: String) -> String {   // the source without its comments, so a comment can never pass or fail a check
    let raw = (try? String(contentsOfFile: dir + "/Sources/" + f, encoding: .utf8)) ?? ""
    return raw.split(separator: "\n", omittingEmptySubsequences: false).map { l -> String in
      if let r = l.range(of: "//") { return String(l[..<r.lowerBound]) }; return String(l)
    }.joined(separator: "\n")
  }
  // The rule, for every mix of the four facts.
  check("L9: locked: no timer, wait for the unlock", C.wait(sinceLaunch: 60, locked: true, privateOn: false, stageBusy: false) == .event)
  check("L9: private mode: no timer, wait for it to go off", C.wait(sinceLaunch: 60, locked: false, privateOn: true, stageBusy: false) == .event)
  check("L9: locked with another card up: still no timer (the unlock comes first)", C.wait(sinceLaunch: 60, locked: true, privateOn: true, stageBusy: true) == .event)
  check("L9: unlocked, not private, stage free: it comes out now", C.wait(sinceLaunch: 60, locked: false, privateOn: false, stageBusy: false) == .now)
  check("L9: another card on the stage: a look a second, as before", C.wait(sinceLaunch: 60, locked: false, privateOn: false, stageBusy: true) == .after(1))
  check("L9: the first 3 s after launch still go to the start scene", C.wait(sinceLaunch: 1, locked: false, privateOn: false, stageBusy: false) == .after(2))
  var noLongTimer = true
  for up in [0.0, 2.9, 3, 10, 86_400] { for l in [false, true] { for p in [false, true] { for b in [false, true] {
    if case .after(let s) = C.wait(sinceLaunch: up, locked: l, privateOn: p, stageBusy: b), s > 3 { noLongTimer = false }
    if up >= 3, l || p, C.wait(sinceLaunch: up, locked: l, privateOn: p, stageBusy: b) != .event { noLongTimer = false }
  } } } }
  check("L9: no mix of facts ever asks for a timer longer than 3 s, and locked or private always waits on the event", noLongTimer)
  let rn = code("RestartNotice.swift"), ph = code("PrivateHold.swift")
  check("L9: the card sets no 20 s timer while the Mac is locked or in private mode", !rn.isEmpty && !rn.contains("later(20)"))
  check("L9: the locked and private mode wait comes from the tested rule, not a timer", rn.contains("Core.wait(") && rn.contains("case .event"))
  check("L9: the Mac unlocking brings the card back (com.apple.screenIsUnlocked)", rn.contains("\"com.apple.screenIsUnlocked\""))
  check("L9: private mode going off brings the card back", rn.contains("PrivateHold.shared.watchOff"))
  check("L9: private mode off tells those who wait for it (PrivateHold.set)", ph.contains("func watchOff(") && ph.contains("offWatchers.forEach"))

  // ---------- Gate 2 round 2, finding 6: no log line when 1Password or Signal comes to the front (BuildRules.swift) ----------
  // The source without comments (above), so a comment can never pass or fail a check.
  let lines = rn.split(separator: "\n").map(String.init)
  let logs = lines.filter { $0.contains("masterLog(") }
  check("F6: no log line in the restart notice names 1Password, Signal or a protected app",
        !logs.isEmpty && !logs.contains { $0.contains("1Password") || $0.contains("Signal") || $0.lowercased().contains("protected") })
  var inPC = false, pcBody: [String] = []
  for l in lines {
    if l.contains("func protectedChanged(") { inPC = true }
    if inPC { pcBody.append(l); if l == "  }" { break } }
  }
  let pc = pcBody.joined(separator: "\n")
  check("F6: protectedChanged writes nothing, and still hides the card, frees the queue and brings it back after",
        !pc.isEmpty && !pc.contains("masterLog(") && pc.contains("ci.hideNow()") && pc.contains("finishQueue()") && pc.contains("later(0.6)"))
  check("F6: the other lines are kept (opened, no card, shown, closed, the timer's two)", logs.count == 6)
}

print("\(passed) passed, \(failed) failed")
exit(failed == 0 ? 0 : 1)
