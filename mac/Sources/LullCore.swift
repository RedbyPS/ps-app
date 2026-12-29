// Master 1.88 Lullaby, the Mac's half of a Lullaby sleep: the pure rules (LullSystem.swift carries out what they return).
// No AppKit, no Core Audio, no IOKit, no helper and no clock of its own, so tests/lull-test.sh checks every case while
// someone uses the Mac (with the restart helper's own engine, Helper/RebootCore.swift, compiled as shipped).
// The page (web src/core/lullaby.ts, the source of every number here) sends lull:apply on every change of the
// open sleep's lull, at page start and each minute while one is open; null means no Lullaby sleep. Idempotent.
//
// What the Mac does while a Lullaby sleep is open (contract D4, D7 to D10):
//  - Silence: every output Master sees is muted, each once per sleep (the person's own change during the sleep then wins), and
//    its exact level from before (volume and mute) is written down BEFORE it is muted, so a crash, quit or restart still
//    puts it back. At the wake time (by itself, page or not) or when the page says the sleep is over, every kept level
//    goes back exactly; an output that is not there then is put back when it shows up again (Gate 2 finding 11: however
//    late, each property kept until it is confirmed back, across reconnects and restarts).
//    The person's own wake alarms ring through the mute at their usual loudness (AlarmOutputLease, as in 1.87); Master's
//    own sounds and alerts stay quiet (DND's lull switch) while the page counts the sleep as open, except meeting
//    reminders, back at the wake time (coordinator ruling, Gate 2 Astra 9 and Fable 4: DND's lull meetings switch).
//  - Restart timer (D9): Auto reboot On (Active) with T minutes and a sleep that needs more: the helper is given
//    min(needed, 72 h), laid over the person's own setting (never written into it), until the sleep plus the 4 hour
//    buffer is over; then T comes back, but only at an unlock (a locked Mac keeps the longer deadline until then). Off
//    and Watch only stay as they are. The helper's own engine restarts its countdown from now on any change, so a change
//    can only ever move the restart later than the person's own setting would (tests/lull-test.swift drives it).
//    Gate 2 finding 1: a sleep that starts in an older lock period whose countdown (Postpone included) would end inside
//    the sleep plus the buffer has that countdown started again from now, by a change the helper sees. Round 2 finding
//    1: what the helper keeps is never under T, because Master may not be there at the next unlock and lock to bring T
//    back: it gets T + 1 (or, at the 72 h most, T + 1 is not allowed: T - 1 and T again at once, so it keeps T). Never
//    in Travel mode, Before First Unlock or after this boot's restart (the helper is not counting then).
//  - AI answered Yes (D7, D8): on mains power a keep awake that holds only on the charger; on battery Sentry mode engages
//    at once, once per sleep, with the person's lid setting, no battery stop, and its restart if not unlocked stretched
//    by the same rule as D9. Answered No: Sentry mode never starts by itself for this sleep. Gate 2 finding 6: the no
//    battery stop is for that sleep only; when it ends (or AI is no longer Yes) the person's own battery stop is back on
//    that Sentry mode, which otherwise stays exactly as it is (the lock and its unlock). A Sentry mode the person started
//    keeps its own rules.
import Foundation

/// The numbers and rules both sides copy (core/lullaby.ts; tests/lull-test.swift checks they match).
enum LullRules {
  static let bufferH = 4, maxRestartH = 72, adjustLeadMin = 30, adjustStepMin = 5, tooSoonMin = 15, skipMax = 20
  /// The durations offered, minutes: 20, 30, 45, 60, 90, then 2 h to 12 h in hours.
  static let durations: [Int] = [20, 30, 45, 60, 90] + (2...12).map { $0 * 60 }
  static let minMs = 60_000.0, hourMs = 3_600_000.0
  /// A kept level whose output is not there is given up this many hours after the wake time.
  static let keepAfterH = 12.0

  /// D1: a meeting is inside when it starts at or after the moment Sleep is confirmed and before the wake time.
  static func inWindow(start: Double, now: Double, until: Double) -> Bool { start >= now && start < until }
  enum Adjusted: Equatable { case none, soon, at(Double) }
  /// D2: 30 minutes before the earliest meeting answered No, rounded down to 5 minutes; too soon under 15 minutes.
  static func adjustedWake(_ starts: [Double], now: Double) -> Adjusted {
    guard let first = starts.min() else { return .none }
    let step = Double(adjustStepMin) * minMs
    let at = ((first - Double(adjustLeadMin) * minMs) / step).rounded(.down) * step
    return at - now < Double(tooSoonMin) * minMs ? .soon : .at(at)
  }
  /// D9: the restart timer for this sleep, minutes, from the person's own T (0: Off stays Off). ms times.
  static func restartMinutes(_ t: Int, now: Double, until: Double) -> Int {
    guard t > 0 else { return 0 }
    let needed = Int(((until + Double(bufferH) * hourMs - now) / minMs).rounded(.up))
    return needed > t ? min(needed, maxRestartH * 60) : t
  }
  /// Gate 2 finding 1: the minutes from now to the wake time plus the buffer (what the sleep needs covered). ms times.
  static func neededMinutes(now: Double, until: Double) -> Int {
    Int(((until + Double(bufferH) * hourMs - now) / minMs).rounded(.up))
  }
  /// Gate 2 finding 1: an older lock period's countdown (postponements included) that ends before the sleep plus the
  /// buffer. The helper starts its countdown again from now on any change of settings, so it is given a value it sees as
  /// a change. Round 2 finding 1: that value is what the helper keeps for every later lock period too (Master may be gone at
  /// the next unlock and lock), so it is never under T: T + 1, which covers the sleep (needed is at most T here). At the
  /// 72 h most T + 1 is not allowed: T itself, meaning the countdown is started again with T (LullAction.renewReboot).
  /// Nil: the countdown already covers it. `left`: the helper's own minutes left (nil: not counting, so nothing to
  /// stretch). Never while Travel mode is on.
  static func renewMinutes(_ t: Int, left: Double?, now: Double, until: Double, travel: Bool) -> Int? {
    guard t > 0, !travel, let left else { return nil }
    let needed = neededMinutes(now: now, until: until)
    guard left < Double(needed), needed <= t else { return nil }   // longer than T: restartMinutes stretches it already
    return t < maxRestartH * 60 ? t + 1 : t
  }
}

/// lull:apply, checked. `lull` nil: no Lullaby sleep (also for anything that does not read as one).
struct LullApplyN: Equatable {
  struct Lull: Equatable { var mode: String; var until: Double; var ai: Bool }
  /// The person's Sentry settings for an AI Yes sleep (core/sentry.ts SentryPlan; restartH is Sleep mode's own time).
  /// Gate 2 finding 6: lowStop and lowPct, the person's own battery stop, come back when the sleep ends (nil: an older page).
  struct Sentry: Equatable, Codable { var lid = true; var restartH = 18; var lowStop: Bool?; var lowPct: Int? }
  var lull: Lull?
  var sentry: Sentry?

  static let restartHours = [0, 1, 2, 4, 8, 12, 18, 24, 48, 72]   // SentryRules.restartHours
  static func parse(_ msg: [String: Any]) -> LullApplyN {
    var out = LullApplyN()
    guard let l = msg["lull"] as? [String: Any], (l["v"] as? NSNumber)?.intValue == 1,
          let mode = l["mode"] as? String, mode == "quiet" || mode == "night" else { return out }
    let iso = (l["until"] as? String).flatMap(LullApplyN.isoMs)
    let wake = (msg["wakeAt"] as? NSNumber)?.doubleValue
    guard let until = wake.flatMap({ $0.isFinite && $0 > 0 ? $0 : nil }) ?? iso else { return out }
    out.lull = Lull(mode: mode, until: until, ai: (l["ai"] as? Bool) == true)
    if let s = msg["sentry"] as? [String: Any] {
      var p = Sentry()
      if let b = s["lid"] as? Bool { p.lid = b }
      if let n = (s["restartH"] as? NSNumber)?.intValue, restartHours.contains(n) { p.restartH = n }
      if let b = s["lowStop"] as? Bool { p.lowStop = b }
      if let n = (s["lowPct"] as? NSNumber)?.doubleValue, n.isFinite { p.lowPct = max(5, min(50, Int(n.rounded()))) }   // SentryRules.lowMin, lowMax
      out.sentry = p
    }
    return out
  }
  static func isoMs(_ s: String) -> Double? {
    guard s.count <= 40 else { return nil }
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let d = f.date(from: s) { return d.timeIntervalSince1970 * 1000 }
    f.formatOptions = [.withInternetDateTime]
    return f.date(from: s).map { $0.timeIntervalSince1970 * 1000 }
  }
}

/// One output's level from before Master muted it (AlarmOutputLease.Kept on the wire to the output queue).
struct LullLevel: Codable, Equatable {
  var uid: String
  var volume: Float?
  var muted: Bool?
}

/// Gate 2 finding 11: what a restore confirmed on one output, per property (AlarmOutputLease.Restored).
struct LullRestored: Equatable {
  var uid: String
  var volume: Bool
  var muted: Bool
}

/// What the Mac remembers (UserDefaults "lull.state"; this Mac's own, never synced). Every time is ms since 1970.
struct LullState: Codable, Equatable {
  var v = 1
  /// The sleep as last known: its mode ("quiet" or "night"; nil: none ever), wake time and AI answer.
  var mode: String?
  var until: Double = 0
  var ai = false
  /// The person's Sentry settings sent with an AI Yes sleep (nil: an older page).
  var sentry: LullApplyN.Sentry?
  /// The page said it is over (or nothing is open).
  var closed = true
  /// Levels from before Master muted, each property kept until it is confirmed back on its output (Gate 2 finding 11: for
  /// as long as it takes, across reconnects and restarts).
  var kept: [LullLevel] = []
  /// Outputs Master muted in this sleep, each once.
  var muted: [String] = []
  /// Auto reboot minutes laid over the person's own while it covers the sleep (nil: none), and the wake time it was
  /// worked out for.
  var ext: Int?
  var extFor: Double = 0
  /// The sleep is over: the person's own timer comes back at the next unlock.
  var extEnding = false
  /// Gate 2 finding 1: `ext` starts an older lock period's countdown again for the sleep (T + 1, worked out against the
  /// person's own minutes: this). Nil: an ordinary stretch.
  var extOwn: Int?
  /// The wake time moved earlier while locked, so the longer timer was kept as it was: worked out again at the unlock.
  var extHeld = false
  /// The wake time Sentry mode already engaged for (once per sleep).
  var sentryFor: Double = 0

  static func decode(_ d: Data?) -> LullState {
    guard let d, let s = try? JSONDecoder().decode(LullState.self, from: d), s.v == 1, s.until.isFinite,
          s.ext.map({ $0 >= 10 && $0 <= LullRules.maxRestartH * 60 }) ?? true else { return LullState() }
    return s
  }
  func encode() -> Data { (try? JSONEncoder().encode(self)) ?? Data() }
}

/// What the rules ask LullSystem to do.
enum LullAction: Equatable {
  case save                                  // write the state down now (before any mute that follows)
  case mute([String])                        // mute these outputs (volume 0 where mute cannot be set)
  case restore([LullLevel])                  // put these levels back exactly
  case pushReboot                            // the effective auto reboot changed: tell the helper
  case renewReboot                           // the same settings, but the helper's countdown starts again from now (round 2 finding 1)
  case hold(Bool)                            // the mains only keep awake (AI Yes)
  case engage(lid: Bool, restartSecs: Double) // AI Yes on battery: Sentry mode now, no battery stop
  case sentryOver                            // that sleep is over: Sentry mode's no battery stop ends (Gate 2 finding 6)
  case alerts(Bool)                          // Master alerts and its own sounds dropped (D4)
  case meetings(Bool)                        // meeting reminders (and their sound) dropped (Gate 2 ruling: until the wake time)
}

/// What LullSystem sees at the moment of a step.
struct LullFacts {
  var now: Double
  var locked: Bool
  /// nil: unknown or no battery (a desktop Mac is always on mains).
  var onBattery: Bool?
  /// The person's own auto reboot setting ("off", "watch", "active") and minutes.
  var rebootMode: String
  var rebootMinutes: Int
  var sentryEngaged = false
  /// Gate 2 finding 1: the helper's own countdown, minutes left (its deadline, postponements included), only while it is
  /// counting toward a restart; nil otherwise (unlocked, Before First Unlock, already restarted in this boot, unknown).
  var helperLeftMin: Double? = nil
  /// Travel mode is on: its shorter timer wins and nothing is stretched (TravelCore.effective).
  var travel = false
}

final class LullEngine {
  private(set) var state: LullState
  /// What the last step decided, so only changes go out.
  private var alertsOn: Bool?, holdOn: Bool?, meetOn: Bool?
  /// Gate 2 finding 6: the sleep (its sentryFor) whose Sentry mode was told the sleep is over.
  private var releasedFor: Double = 0
  /// Round 2 finding 1: when the helper's countdown was last started again with the same settings (renewReboot; once in
  /// 5 minutes at most, while a helper that does not answer still shows the old countdown), and that it was.
  private var renewedAt = -Double.infinity
  private(set) var renewed = false
  init(state: LullState) { self.state = state }

  // ---------- windows (the page's lullOpen: a quiet sleep is over at its wake time, Night light 4 h after) ----------
  private var known: Bool { !state.closed && state.mode != nil }
  /// Master alerts and the AI answer count while this is true (the same as the page: lullAlertsUntil).
  func open(_ now: Double) -> Bool { known && now < state.until + (state.mode == "night" ? Double(LullRules.bufferH) * LullRules.hourMs : 0) }
  /// The outputs stay muted until the wake time.
  func hush(_ now: Double) -> Bool { known && now < state.until }
  /// Coordinator ruling (Gate 2 Astra 9, Fable 4; the page's lullMeetUntil): meeting reminders for meetings not on the skip
  /// list come back at the wake time in both modes (the page's plan already leaves the skipped ones out until the sleep
  /// ends or the wake time plus 4 h); every other Master alert follows `open` (Night light: the wake time plus 4 h).
  func meetQuiet(_ now: Double) -> Bool { known && now < state.until }
  /// Round 2 finding 7: the wake time of the sleep the page counts as open has passed, so the Mac's sound is back (also
  /// on a Night light screen nobody woke from: SleepScreen's own quiet lets go; Master alerts keep `open`'s 4 hour hold).
  func soundBack(_ now: Double) -> Bool { known && now >= state.until }
  /// The restart timer covers the sleep plus the buffer.
  func covers(_ now: Double) -> Bool { known && now < state.until + Double(LullRules.bufferH) * LullRules.hourMs }
  func aiOn(_ now: Double) -> Bool { open(now) && state.ai }
  /// Something is still to do or watch (an unlock, a wake, a clock or output change looks again; nothing otherwise).
  func busy(_ now: Double) -> Bool { known || !state.kept.isEmpty || state.ext != nil }
  /// LullSystem keeps its 30 s tick only while true. Gate 2 finding 11: a kept level still waiting 12 hours after the wake
  /// time is not given up; it waits without the tick, for its output to come back (the device list) or the next look.
  func ticks(_ now: Double) -> Bool { known || state.ext != nil || (!state.kept.isEmpty && now <= state.until + LullRules.keepAfterH * LullRules.hourMs) }

  // ---------- the page ----------
  /// lull:apply. Then `step` with the same facts.
  func apply(_ m: LullApplyN, _ f: LullFacts) -> [LullAction] {
    var out: [LullAction] = []
    if let l = m.lull {
      let same = known && state.mode == l.mode && state.until == l.until
      if !same {
        if !known { state.muted = [] }   // a new sleep mutes every output once again
        state.mode = l.mode; state.until = l.until; state.closed = false
        out.append(.save)
      }
      if state.ai != l.ai { state.ai = l.ai; out.append(.save) }
      if let s = m.sentry, s != state.sentry { state.sentry = s; out.append(.save) }
    } else if !state.closed {
      state.closed = true
      out.append(.save)
    }
    return dedupe(out + step(f))
  }

  /// Everything but the audio (which needs the outputs read first: `audio`). Called on every apply, the tick, an unlock,
  /// a wake, a power change and at launch.
  func step(_ f: LullFacts) -> [LullAction] {
    var out: [LullAction] = []
    let alerts = open(f.now)
    if alertsOn != alerts { alertsOn = alerts; out.append(.alerts(alerts)) }
    let meet = meetQuiet(f.now)
    if meetOn != meet { meetOn = meet; out.append(.meetings(meet)) }
    out += reboot(f)
    out += power(f)
    return out
  }

  // ---------- the restart timer (D9) ----------
  /// The minutes the helper gets for the person's own setting (Travel mode is laid over this afterwards). Round 2 finding
  /// 1: never under them (the helper keeps it for later lock periods, Master there or not).
  static func rebootMinutes(mode: String, minutes: Int, ext: Int?) -> Int {
    guard mode == "active", let e = ext, e > minutes else { return minutes }
    return min(e, LullRules.maxRestartH * 60)
  }
  func rebootMinutes(mode: String, minutes: Int) -> Int { LullEngine.rebootMinutes(mode: mode, minutes: minutes, ext: state.ext) }

  private func reboot(_ f: LullFacts) -> [LullAction] {
    let before = rebootMinutes(mode: f.rebootMode, minutes: f.rebootMinutes)
    var changed = false, renew = false
    if !f.locked { renewed = false }
    if covers(f.now) && f.rebootMode == "active" {
      // A renewal is for the lock period it was made in: an unlock starts the person's own countdown, which covers it.
      if state.ext == nil || state.extFor != state.until || state.extEnding || (state.extHeld && !f.locked) || (state.extOwn != nil && !f.locked) {
        let m = LullRules.restartMinutes(f.rebootMinutes, now: f.now, until: state.until)
        var next: Int? = m > f.rebootMinutes ? m : nil
        // Gate 2 finding 1: the helper's countdown from an older lock period would end inside the sleep plus 4 h.
        var own: Int? = nil
        if next == nil, f.locked, let r = LullRules.renewMinutes(f.rebootMinutes, left: f.helperLeftMin, now: f.now, until: state.until, travel: f.travel) {
          renew = true
          if r > f.rebootMinutes { next = r; own = f.rebootMinutes }
        }
        // While locked a deadline is never brought nearer (it only grows); the next unlock works it out again.
        var held = false
        if f.locked, let old = state.ext, old > (next ?? 0) { next = old; own = state.extOwn; held = true }
        if next != state.ext || own != state.extOwn || state.extFor != state.until || state.extEnding || held != state.extHeld {
          state.ext = next; state.extOwn = own; state.extFor = state.until; state.extEnding = false; state.extHeld = held; changed = true
        }
      }
    } else if state.ext != nil {
      if f.locked {
        if !state.extEnding { state.extEnding = true; changed = true }
      } else {
        state.ext = nil; state.extOwn = nil; state.extEnding = false; state.extHeld = false; state.extFor = 0; changed = true
      }
    }
    var out: [LullAction] = changed ? [.save] : []
    if rebootMinutes(mode: f.rebootMode, minutes: f.rebootMinutes) != before { out.append(.pushReboot); if renew { renewed = true } }
    else if renew, f.now - renewedAt >= 5 * LullRules.minMs {
      // Round 2 finding 1: the countdown needs starting again, but the settings the helper keeps do not change (the 72 h
      // most, or a longer timer already held): the same settings, sent so the helper sees a change and then T again.
      renewedAt = f.now; renewed = true
      out.append(.renewReboot)
    }
    return out
  }

  // ---------- AI Yes (D7, D8) ----------
  private func power(_ f: LullFacts) -> [LullAction] {
    var out: [LullAction] = []
    let ai = aiOn(f.now)
    let hold = ai && f.onBattery != true
    if holdOn != hold { holdOn = hold; out.append(.hold(hold)) }
    if ai, f.onBattery == true, !f.sentryEngaged, state.sentryFor != state.until {
      let s = state.sentry ?? LullApplyN.Sentry()
      out.append(.engage(lid: s.lid, restartSecs: LullEngine.sentryRestartSecs(hours: s.restartH, now: f.now, until: state.until)))
    }
    // Gate 2 finding 6: the sleep Sentry mode engaged for is over (or AI is no longer Yes): its exception ends with it.
    // Sentry mode itself knows whether it was this sleep's (a Sentry mode the person started keeps its own rules).
    if !ai, f.sentryEngaged, state.sentryFor != 0, releasedFor != state.sentryFor {
      releasedFor = state.sentryFor
      out.append(.sentryOver)
    }
    return out
  }
  /// Sentry mode's restart if not unlocked for this sleep, seconds after engaging: the person's own hours (0: Off stays
  /// Off) stretched by the D9 rule.
  static func sentryRestartSecs(hours: Int, now: Double, until: Double) -> Double {
    Double(LullRules.restartMinutes(hours * 60, now: now, until: until)) * 60
  }
  /// Sentry mode engaged for this sleep (never again in it, whatever the power does next).
  func engaged() -> [LullAction] {
    guard state.sentryFor != state.until else { return [] }
    state.sentryFor = state.until
    return [.save]
  }

  // ---------- the silence (D4, D10) ----------
  /// `present`: every output now with its live level (read on the output queue when no alarm holds it). Returns what to
  /// do: keep the levels not kept yet (`.save` first), then mute what is not muted in this sleep yet; or, once the sleep
  /// is over, put every kept level back on the outputs that are there.
  func audio(_ present: [LullLevel], now: Double) -> [LullAction] {
    if hush(now) {
      var out: [LullAction] = []
      let new = present.filter { p in !state.kept.contains { $0.uid == p.uid } && !state.muted.contains(p.uid) && (p.volume != nil || p.muted != nil) }
      if !new.isEmpty { state.kept += new; out.append(.save) }
      let mute = present.map(\.uid).filter { u in state.kept.contains { $0.uid == u } && !state.muted.contains(u) }
      if !mute.isEmpty { out.append(.mute(mute)) }
      return out
    }
    var out: [LullAction] = []
    if !state.muted.isEmpty { state.muted = []; out.append(.save) }
    let back = state.kept.filter { k in present.contains { $0.uid == k.uid } }
    if !back.isEmpty { out.append(.restore(back)) }
    // Gone outputs wait for their return (Gate 2 finding 11: however late; only the 30 s tick stops, see ticks).
    return out
  }
  /// The outputs muted (mute or volume 0 worked).
  func didMute(_ uids: [String]) -> [LullAction] {
    let new = uids.filter { !state.muted.contains($0) }
    guard !new.isEmpty else { return [] }
    state.muted += new
    return [.save]
  }
  /// What a restore confirmed. Gate 2 finding 11: only a property confirmed back is let go; one the output refused (once,
  /// or while it was going) stays kept, saved, and is tried again at the next look.
  func didRestore(_ done: [LullRestored]) -> [LullAction] {
    var changed = false
    for r in done {
      guard let i = state.kept.firstIndex(where: { $0.uid == r.uid }) else { continue }
      var k = state.kept[i]
      if r.volume && k.volume != nil { k.volume = nil; changed = true }
      if r.muted && k.muted != nil { k.muted = nil; changed = true }
      if k.volume == nil && k.muted == nil { state.kept.remove(at: i); changed = true } else { state.kept[i] = k }
    }
    return changed ? [.save] : []
  }
  /// The outputs need reading (and so the output queue's time): only while muted or something is to be put back.
  func needsAudio(_ now: Double) -> Bool { hush(now) || !state.kept.isEmpty }
  var muting: Bool { !state.muted.isEmpty }

  // ---------- status (lullStatus) ----------
  /// "extended" | "fine" | "off" | "helper" (contract): what the restart timer does for this sleep.
  /// `renewed`: the helper got a countdown started again for the sleep (Gate 2 finding 1), with `sent` equal to `minutes`
  /// at the 72 h most (round 2 finding 1).
  static func restartWord(mode: String, helperOK: Bool, minutes: Int, sent: Int, renewed: Bool = false) -> String {
    if mode == "off" { return "off" }
    if mode != "active" { return "fine" }   // Watch only never restarts
    if !helperOK { return "helper" }
    return sent > minutes || renewed ? "extended" : "fine"
  }

  private func dedupe(_ a: [LullAction]) -> [LullAction] {
    var out: [LullAction] = []
    for x in a where !(x == .save && out.contains(.save)) { out.append(x) }
    // A save must stay before anything that depends on it: move the single save to the front.
    if let i = out.firstIndex(of: .save), i > 0 { out.remove(at: i); out.insert(.save, at: 0) }
    return out
  }
}

/// The facts for the chooser's warning step (LullSystem.restartFacts; the island stream calls it).
struct LullRestartFacts: Equatable {
  /// The helper will hold the restart (it is on and answering, an older helper included: it takes settings as always).
  let canHold: Bool
  /// HelperCheckCore.gap: nil, "notSetUp", "needsOk", "notAnswering", "missing", "older".
  let gap: String?
  /// What lullStatus.restart would say if the sleep started now.
  let restart: String
  /// The auto reboot length Master would set for this sleep (nil: no change).
  let minutes: Int?

  /// `travel`: Travel mode is on, so its shorter timer wins and nothing is stretched (TravelCore.effective).
  static func make(gap: String?, mode: String, minutes: Int, now: Double, until: Double, travel: Bool = false) -> LullRestartFacts {
    let can = gap == nil || gap == "older"
    let want = mode == "active" && !travel ? LullRules.restartMinutes(minutes, now: now, until: until) : minutes
    let ext = want > minutes ? want : nil
    return LullRestartFacts(canHold: can, gap: gap, restart: LullEngine.restartWord(mode: mode, helperOK: can, minutes: minutes, sent: ext ?? minutes), minutes: ext)
  }
}
