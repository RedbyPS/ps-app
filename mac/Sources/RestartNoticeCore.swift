// Master 1.89 the restart notice, the pure rules (the developer, 11 Dec 2026: tell me when Master restarted my Mac). No AppKit, no helper, no
// clock of its own, no sound played, so every case is unit tested (tests/restart-notice-test.sh). RestartNotice.swift reads
// the Mac and shows the card; RestartNoticeView.swift draws it.
//
// What it is: when the restart helper's own timer (Auto reboot: the Mac stayed locked for the set time, Helper/RebootCore.swift)
// restarted this Mac, the first time Master opens or the Tab list comes up after that restart an island card says
// "Master restarted your Mac after X of it being locked", when it happened, and lets the person make the timer longer right there.
//
// How a Master restart is told from every other one, with NO change to the helper (it is pinned: a change would cost every
// person a new approval):
//  - Just before its timer restarts the Mac the helper writes down a pending restart. When it next starts in ANOTHER boot it
//    turns that into one history line of kind "restart" (RebootEngine.init), with the moment the restart was started. Nothing
//    else ever writes that kind: a Restart asked from the other Mac or the phone is "remote", a Shut down is "shutdown",
//    Sentry mode's is "sentry", Watch only's is "would", and a normal restart, an update, a crash or a power loss write
//    nothing at all.
//  - That line stays in the helper's history for good, so it must also belong to THIS boot: this Mac's start (kern.boottime)
//    has to come after it and within a short window of it. A line from an older boot, or one the clock has since been moved
//    past, is left alone (never a wrong card; at worst a missed one).
//  - A "remote", "shutdown" or "sentry" line, or "gaveup" (the helper's own tries did not take), between that line and this
//    start means something else brought the Mac down in the end: no card.
//  - Travel mode's shorter timer is the person's own choice made by hand: no card while it was on at the restart.
//  - Once per restart: Master writes down the line it showed and the boot it showed it in (its own defaults). The first time this
//    code runs on a Mac it only notes what is there, so an update never announces a restart from before it.
// How long it was locked comes from the helper's lock period that ended as "timer" at the same moment (its `ran`, counted in
// continuous time, so a clock change cannot bend it).
import Foundation
import CoreGraphics

enum RestartNoticeCore {
  // MARK: what the helper says (its status: history and periods, RebootdXPC.status)

  struct Entry: Equatable { var at: Double; var kind: String }
  struct Period: Equatable { var endedAt: Double; var ran: Double; var end: String }

  /// The helper's `history` as Master gets it ([{at, kind, text}]); anything odd is dropped.
  static func entries(_ v: Any?) -> [Entry] {
    guard let a = v as? [[String: Any]] else { return [] }
    return a.compactMap { d in
      guard let at = (d["at"] as? NSNumber)?.doubleValue, at.isFinite, at > 0, let k = d["kind"] as? String else { return nil }
      return Entry(at: at, kind: k)
    }
  }
  /// The helper's `periods` ([{lockedAt, endedAt, ran, end}], the last three).
  static func periods(_ v: Any?) -> [Period] {
    guard let a = v as? [[String: Any]] else { return [] }
    return a.compactMap { d in
      guard let e = (d["endedAt"] as? NSNumber)?.doubleValue, let r = (d["ran"] as? NSNumber)?.doubleValue, let end = d["end"] as? String,
            e.isFinite, r.isFinite else { return nil }
      return Period(endedAt: e, ran: r, end: end)
    }
  }

  // MARK: the decision

  /// One restart the helper's timer made.
  struct Record: Equatable {
    /// Wall seconds: when the helper started the restart.
    var at: Double
    /// Seconds the Mac had been locked by then (nil: the helper no longer lists that lock period).
    var locked: Double?
    /// What Master writes down once it has shown (or passed over) this restart.
    var id: String { String(format: "%.3f", at) }
  }

  /// What Master wrote down before (its own defaults; a temp suite in tests).
  struct Seen: Equatable {
    /// This code has run here before with the helper answering (false: an update or a fresh install).
    var seeded = false
    var id: String?
    /// The boot (kern.bootsessionuuid) the last card was shown in: never a second card in one boot.
    var boot: String?
  }

  struct Facts {
    /// The helper is on and its status is in (not Safe Mode).
    var helperLive: Bool
    var history: [Entry]
    var periods: [Period]
    /// kern.boottime, wall seconds (0: could not be read).
    var bootedAt: Double
    /// kern.bootsessionuuid ("" when it could not be read).
    var boot: String
    var seen: Seen
    var travelOn: Bool
    /// Wall seconds when Travel mode came on (nil: not written down).
    var travelSince: Double?
  }

  enum Why: String {
    case show
    /// The helper has not answered yet (asked again later; nothing is decided).
    case noHelper
    /// No restart by the timer in the helper's history at all.
    case noRecord
    /// The newest one belongs to an older boot (this Mac has started again since, some other way).
    case olderBoot
    /// It is dated after this Mac started (the clock was moved back, or a boot time Master could not read).
    case clock
    /// A Restart or Shut down that was asked for, or Sentry mode's, came after it and before this start.
    case explicit
    /// The helper's own tries did not take; something else restarted the Mac later.
    case gaveUp
    case shown
    /// The first run of this code on this Mac: only noted, never announced.
    case firstRun
    /// Travel mode was on: its timer is the person's own choice.
    case travel
  }

  struct Outcome: Equatable {
    var why: Why
    /// The card to show (only with .show).
    var show: Record?
    /// A restart to write down as dealt with, without a card (firstRun, travel).
    var consume: Record?
    /// Write down that this code has run here.
    var seed = false
  }

  /// The Mac's start has to come within this many seconds of the restart. The helper asks shutdown, forces it through the
  /// kernel 60 s later, and tries again every 180 s (each try is written down as the new moment), so a real one is far inside.
  static let window: Double = 600
  /// A lock period belongs to the restart when it ended at the same moment (the same clock reading, give or take a save).
  static let periodSlack: Double = 2
  /// Looking back this far for the period of an earlier try (three tries, 180 s apart).
  static let periodBack: Double = 900

  static func decide(_ f: Facts) -> Outcome {
    guard f.helperLive else { return Outcome(why: .noHelper) }
    let seed = !f.seen.seeded
    guard let newest = f.history.filter({ $0.kind == "restart" }).max(by: { $0.at < $1.at }) else { return Outcome(why: .noRecord, seed: seed) }
    guard f.bootedAt > 0, f.bootedAt > newest.at else { return Outcome(why: .clock, seed: seed) }
    guard f.bootedAt - newest.at <= window else { return Outcome(why: .olderBoot, seed: seed) }
    let between = f.history.filter { $0.at > newest.at && $0.at <= f.bootedAt }
    if between.contains(where: { ["remote", "shutdown", "sentry"].contains($0.kind) }) { return Outcome(why: .explicit, seed: seed) }
    if between.contains(where: { $0.kind == "gaveup" }) { return Outcome(why: .gaveUp, seed: seed) }
    let rec = Record(at: newest.at, locked: locked(for: newest.at, in: f.periods))
    if f.seen.id == rec.id || (!f.boot.isEmpty && f.seen.boot == f.boot) { return Outcome(why: .shown, seed: seed) }
    if seed { return Outcome(why: .firstRun, consume: rec, seed: true) }
    if f.travelOn && (f.travelSince ?? 0) <= rec.at { return Outcome(why: .travel, consume: rec) }
    return Outcome(why: .show, show: rec)
  }

  /// How long the Mac had been locked when the timer restarted it: the lock period that ended as "timer" at that moment (or,
  /// when only an earlier try's period is listed, the newest one shortly before it). nil when there is none, or it makes no sense.
  static func locked(for at: Double, in periods: [Period]) -> Double? {
    let timer = periods.filter { $0.end == "timer" && $0.endedAt <= at + periodSlack && $0.endedAt >= at - periodBack }
    guard let p = timer.max(by: { $0.endedAt < $1.endedAt }) else { return nil }
    // The longest a countdown can be: 72 hours and 12 hours of Postpone, plus the three tries.
    guard p.ran >= 60, p.ran <= Double(maxMinutes) * 60 + 12 * 3600 + periodBack else { return nil }
    return p.ran + max(0, at - p.endedAt)
  }

  /// What Master keeps after an outcome (nil: nothing changes).
  static func seenAfter(_ o: Outcome, seen: Seen) -> Seen? {
    var s = seen
    if o.seed { s.seeded = true }
    if let c = o.consume { s.id = c.id }   // not the boot: nothing was shown in it
    return s == seen ? nil : s
  }
  /// What Master keeps once the card is on screen: this restart, and this boot.
  static func seenShown(_ r: Record, seen: Seen, boot: String) -> Seen {
    var s = seen
    s.seeded = true; s.id = r.id; s.boot = boot.isEmpty ? seen.boot : boot
    return s
  }

  // MARK: Master's own note of what it showed

  static let seededKey = "restartNote.seeded", idKey = "restartNote.shownId", bootKey = "restartNote.shownBoot"
  static func readSeen(_ d: UserDefaults) -> Seen {
    Seen(seeded: d.bool(forKey: seededKey), id: d.string(forKey: idKey), boot: d.string(forKey: bootKey))
  }
  static func writeSeen(_ s: Seen, to d: UserDefaults) {
    d.set(s.seeded, forKey: seededKey)
    if let id = s.id { d.set(id, forKey: idKey) } else { d.removeObject(forKey: idKey) }
    if let b = s.boot { d.set(b, forKey: bootKey) } else { d.removeObject(forKey: bootKey) }
  }

  // MARK: the words

  /// "5 minutes", "1 hour", "18 hours", "12 hours 30 minutes": whole minutes, never rounded up.
  static func plain(minutes m: Int) -> String {
    let n = max(1, m), h = n / 60, r = n % 60
    let hs = h == 1 ? "1 hour" : "\(h) hours", ms = r == 1 ? "1 minute" : "\(r) minutes"
    return h == 0 ? ms : r == 0 ? hs : "\(hs) \(ms)"
  }
  static func lockedText(_ seconds: Double) -> String { plain(minutes: Int((max(0, seconds) / 60).rounded(.down))) }

  /// The card's headline. `app`: what the app is called here (AppName.brief).
  static func line(app: String, locked: Double?) -> String {
    guard let l = locked else { return "\(app) restarted your Mac after it stayed locked" }
    return "\(app) restarted your Mac after \(lockedText(l)) of it being locked"
  }

  /// When it happened, in local time: the time alone for today, with the day when it was not today.
  static func whenText(at: Double, now: Double, calendar: Calendar, locale: Locale) -> String {
    let d = Date(timeIntervalSince1970: at), n = Date(timeIntervalSince1970: now)
    let tf = DateFormatter(); tf.locale = locale; tf.calendar = calendar; tf.timeZone = calendar.timeZone; tf.dateStyle = .none; tf.timeStyle = .short
    let time = tf.string(from: d)
    let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: d), to: calendar.startOfDay(for: n)).day ?? 0
    if days <= 0 { return "It happened at \(time)" }
    if days == 1 { return "It happened yesterday at \(time)" }
    let df = DateFormatter(); df.locale = locale; df.calendar = calendar; df.timeZone = calendar.timeZone
    if days < 7 { df.setLocalizedDateFormatFromTemplate("EEEE"); return "It happened on \(df.string(from: d)) at \(time)" }
    let sameYear = calendar.component(.year, from: d) == calendar.component(.year, from: n)
    df.setLocalizedDateFormatFromTemplate(sameYear ? "dMMMM" : "dMMMMy")
    return "It happened on \(df.string(from: d)) at \(time)"
  }

  static let closeTitle = "Close"
  /// The label over the timer, the same words as Security's own control.
  static let timerLabel = "Restart after"
  static let shorterHelp = "Shorter", longerHelp = "Longer"

  // MARK: the timer (the same limits and lengths as Security: AutoReboot.minuteRange and minuteChoices)

  static let minMinutes = 10, maxMinutes = 72 * 60
  /// The lengths offered, as Security offers them (AutoReboot.minuteChoices; the test holds the two lists together).
  static let choices = [10, 30, 60, 120, 240, 480, 720, 1080, 1440, 2160, 2880, 4320]

  /// The next longer length (nil at the top).
  static func longer(_ m: Int, choices c: [Int] = choices) -> Int? { c.sorted().first { $0 > m && $0 <= maxMinutes } }
  /// One step back down, never under `floor` (where the timer stood when the card opened: the card only ever makes it longer).
  static func shorter(_ m: Int, floor: Int, choices c: [Int] = choices) -> Int? {
    guard m > floor else { return nil }
    return max(floor, c.sorted().last { $0 < m } ?? floor)
  }
  static func allowed(_ m: Int) -> Bool { m >= minMinutes && m <= maxMinutes }

  // MARK: saving and the read back

  /// What a save came to.
  enum Saved: Equatable {
    /// The helper answered with the new length.
    case took
    /// The helper has Master's settings, but another mode holds its own length for now (minutes).
    case held(Int)
    /// No matching answer in time (the helper's own length, when it said one).
    case unconfirmed(Int?)
  }
  enum Hold: Equatable { case travel, sleep }

  /// One fresh status from the helper against what Master asked for. `effective`: what Master sends the helper (the person's own
  /// settings, or Travel mode's or a Lullaby sleep's laid over them, AutoReboot.effective). nil: it does not match (yet).
  static func readBack(asked: Int, effectiveMode: String, effectiveMinutes: Int, helperMode: String?, helperMinutes: Int?) -> Saved? {
    guard let hm = helperMinutes, let mode = helperMode, mode == effectiveMode, hm == effectiveMinutes else { return nil }
    return effectiveMinutes == asked ? .took : .held(effectiveMinutes)
  }

  /// Seconds a save waits for the helper before it says so.
  static let saveTimeout: Double = 8
  /// Seconds after the last press before the new length is sent (several quick presses are one save).
  static let saveDelay: Double = 0.45
  /// Seconds between looks while a save is on its way.
  static let saveLook: Double = 0.15

  enum SaveStep: Equatable { case wait, reask, done(Saved) }
  /// One look while a save is on its way. The settings go to the helper on the same path Security uses (setConfig), whose
  /// answer is the helper's status; then Master asks for the status once more by itself (`reask`), and only an answer that came
  /// in after that ask, with the new length in it, counts as confirmed. All times are wall seconds.
  static func saveStep(asked: Int, effectiveMode: String, effectiveMinutes: Int, helperMode: String?, helperMinutes: Int?,
                       helperAt: Double, started: Double, reasked: Double?, now: Double) -> SaveStep {
    if let r = reasked, helperAt > r,
       let s = readBack(asked: asked, effectiveMode: effectiveMode, effectiveMinutes: effectiveMinutes, helperMode: helperMode, helperMinutes: helperMinutes) {
      return .done(s)
    }
    if now - started > saveTimeout { return .done(.unconfirmed(helperAt > started ? helperMinutes : nil)) }
    if reasked == nil && helperAt > started { return .reask }
    return .wait
  }

  /// The line under the timer.
  enum Status: Equatable {
    case hint
    case top
    case saving(Int)
    case saved(Int)
    case held(Int, Int, Hold)
    case unconfirmed(Int)
    case helperOff
    /// Master itself is locked (its name here): Security's own control is out of reach then, and so is this one.
    case locked(String)

    var text: String {
      switch self {
      case .hint: return "Too soon? Make it longer here, up to \(RestartNoticeCore.plain(minutes: RestartNoticeCore.maxMinutes))"
      case .top: return "\(RestartNoticeCore.plain(minutes: RestartNoticeCore.maxMinutes)) is the longest it goes"
      case .saving(let m): return "Saving \(RestartNoticeCore.plain(minutes: m))"
      case .saved(let m): return "Saved. Your Mac now restarts after \(RestartNoticeCore.plain(minutes: m)) locked"
      case .held(let m, let h, let why):
        return "Saved as \(RestartNoticeCore.plain(minutes: m)). \(why == .travel ? "Travel mode" : "Your sleep") keeps it at \(RestartNoticeCore.plain(minutes: h)) for now"
      case .unconfirmed(let m): return "The restart helper has not confirmed \(RestartNoticeCore.plain(minutes: m)) yet"
      case .helperOff: return "The restart helper is not running, so this cannot be changed here"
      case .locked(let app): return "Unlock \(app) to change this here"
      }
    }
    /// A green tick (saved), an amber mark (not confirmed, helper off), or nothing.
    var good: Bool { if case .saved = self { return true }; if case .held = self { return true }; return false }
    var warn: Bool { if case .unconfirmed = self { return true }; return self == .helperOff }
    /// A small padlock.
    var lock: Bool { if case .locked = self { return true }; return false }
  }
  /// The line once nothing is on its way. `helperOn`: the helper is on and answering. `unlocked`: Master itself is unlocked
  /// (the Tab list, where Security lives, opens only then). `app`: what Master is called here.
  static func resting(minutes: Int, helperOn: Bool, unlocked: Bool, app: String) -> Status {
    !helperOn ? .helperOff : !unlocked ? .locked(app) : minutes >= maxMinutes ? .top : .hint
  }
  /// A card is due but cannot come out yet: what to wait for. `.now`: go ahead. `.after(s)`: look again in s seconds (the
  /// start scene's first 3 s, or another card on the stage, both short). `.event`: the Mac is locked or private mode is on;
  /// no timer runs, the Mac unlocking or private mode going off brings it back (1.89 review L9).
  enum Wait: Equatable { case now, after(Double), event }
  static func wait(sinceLaunch up: Double, locked: Bool, privateOn: Bool, stageBusy: Bool) -> Wait {
    if up < 3 { return .after(3 - up) }
    if locked || privateOn { return .event }
    return stageBusy ? .after(1) : .now
  }
  /// The timer can be changed from the card only where Security could change it: the helper answering and Master unlocked.
  static func canChange(helperOn: Bool, unlocked: Bool) -> Bool { helperOn && unlocked }
  static func status(after s: Saved, asked: Int, hold: Hold) -> Status {
    switch s {
    case .took: return .saved(asked)
    case .held(let h): return .held(asked, h, hold)
    case .unconfirmed: return .unconfirmed(asked)
    }
  }

  // MARK: the card

  static let cardSize = CGSize(width: 440, height: 238)
  /// Sounds follow Master's island sound switch, Do Not Disturb and private mode (the same rule as the island's other sounds).
  static func sounds(islandSounds: Bool, dndMutes: Bool, privateOn: Bool) -> Bool { islandSounds && !dndMutes && !privateOn }

  /// A soft rise as the card comes out of the island and two quiet notes as it lands (the check-in sounds' style, made in code).
  static func openTones(landAt: Double) -> [CheckInCore.Tone] {
    [CheckInCore.Tone(f: 440, to: 740, dur: 0.2, peak: 0.04, wave: 0, at: 0.02),
     CheckInCore.Tone(f: 659, to: nil, dur: 0.2, peak: 0.05, wave: 0, at: max(0.2, landAt * 0.55)),
     CheckInCore.Tone(f: 988, to: nil, dur: 0.24, peak: 0.032, wave: 0, at: max(0.27, landAt * 0.55 + 0.08))]
  }
  static let openVolume = 0.4

  // MARK: the small moves inside the card (pure functions of one number, so the frame proofs draw the very frames shown)

  /// The length changing: the old words leave and the new ones come in from the side they are going to.
  struct Swap: Equatable {
    var outAlpha: Double, outShift: Double, inAlpha: Double, inShift: Double
  }
  static let swapTravel = 8.0
  static func swap(_ t: Double, up: Bool) -> Swap {
    let k = min(1, max(0, t)), dir = up ? -1.0 : 1.0
    let leave = CheckInCore.smooth(k / 0.5), come = CheckInCore.smooth((k - 0.3) / 0.7)
    return Swap(outAlpha: 1 - leave, outShift: dir * swapTravel * leave, inAlpha: come, inShift: -dir * swapTravel * (1 - come))
  }
  /// The spring the swaps and the tick run on.
  static let swapSpring = CheckInCore.Spring(response: 0.36, damping: 0.86)
  /// How much of the tick is drawn at `t` (it starts once the words have begun to come in).
  static func tickDrawn(_ t: Double) -> Double { CheckInCore.smooth((t - 0.35) / 0.65) }
}
