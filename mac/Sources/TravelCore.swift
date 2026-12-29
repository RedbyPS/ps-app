// Travel mode, the pure rules (Master 1.80 "Altitude", the developer 1 Dec 2026). No AppKit, no radios, no helper, no clock of its own,
// so every case is unit tested (tests/travel-test.sh, which also drives the restart helper's own RebootEngine with the
// config these rules give it). Travel.swift carries out what the rules return; TravelScene.swift draws the animations.
//
// What Travel mode is (macOS only, every build):
//  - Wi-Fi stays available. Bluetooth stays available by default and can be switched off by choice. Travel mode
//    makes the restart helper (Helper/rebootd.swift, the auto reboot machinery) restart the Mac after 2 hours locked
//    (editable). After that restart the Mac is in Before First Unlock: the disk stays encrypted until the password is
//    typed. The helper never restarts an unlocked Mac and never restarts in Before First Unlock (no boot loop); unlocking
//    resets its countdown. It does this on its own, with Master quit or crashed.
//  - The helper's code is NOT changed for this: Travel mode only lays its own timer over the person's auto reboot
//    settings (effective below), so the pinned, already approved helper keeps working (tools/helper-pin.sh).
//  - Radios are switched off AFTER the helper has its new settings: a radio call can never delay the restart.
//  - The person may switch a single radio back on at any time (Control Centre, or Settings, Travel mode). No password.
//  - Turning Travel mode off, a longer timer, removing the restart helper and a Postpone all weaken the protection: off and
//    a longer timer ask for the Mac password or Touch ID on this Mac (LocalAuthentication); removing the helper and a
//    Postpone from another device are refused while it is on.
import Foundation

struct TravelPrefs: Equatable, Codable {
  /// Minutes locked before the restart (2 hours by default).
  var minutes = TravelCore.defaultMinutes
  // Keep decoding the old field. Existing web builds also expect it in pageState.
  var wifi = false
  var bluetooth = false
}

/// Restore ownership. Wi-Fi is a receipt from 1.80 only. Keep both flags until the radio is verified on.
struct TravelTook: Equatable, Codable {
  var wifi = false
  var bluetooth = false
}

struct TravelState: Equatable, Codable {
  var on = false
  /// Wall seconds when it came on.
  var since: Double?
  var prefs = TravelPrefs()
  var took = TravelTook()
}

enum TravelChange: Equatable {
  case turnOn
  case turnOff
  case prefs(TravelPrefs)
}

enum TravelAction: Equatable {
  /// Write the state down (UserDefaults on this Mac; never synced, a timer is this Mac's own).
  case save
  /// Send the effective auto reboot settings to the restart helper. Always BEFORE any radio call.
  case pushReboot
  case bluetoothOff
  case restoreRadios
  /// The activation scenes: the plane in the middle of the screen, then the island card.
  case sceneOn
  case sceneOff
}

enum TravelCore {
  static let defaultMinutes = 120
  /// The lengths offered in Settings. The helper accepts 10 minutes to 72 hours (RebootConfig).
  static let minuteChoices = [30, 60, 120, 240, 480, 720]
  static let minuteRange = 10...(24 * 60)

  /// The approved words (the developer, 1 Dec 2026): changed by nobody, not even the punctuation.
  static let buttonWords = "Travel mode"
  static let activatedWords = "Travel mode activated"
  static let islandWords = "Maximum security mode has been engaged"
  /// The reason macOS shows in its Touch ID or password sheet.
  static let authReason = "turn off Travel mode"
  static let authReasonLonger = "give Travel mode a longer restart timer"

  // ---------- what a change needs ----------

  /// True when the change weakens the protection while Travel mode is on, so it needs the Mac password or Touch ID.
  static func needsAuth(_ s: TravelState, _ c: TravelChange) -> Bool {
    guard s.on else { return false }
    switch c {
    case .turnOn: return false
    case .turnOff: return true
    case .prefs(let p): return clean(p).minutes > s.prefs.minutes
    }
  }

  /// Applies a change. nil: refused (it needs authentication and did not have it). The actions are in the order they
  /// must run: save, then the helper, then the radios, then the scenes.
  static func apply(_ s: TravelState, _ c: TravelChange, authed: Bool, now: Double) -> (state: TravelState, actions: [TravelAction])? {
    if needsAuth(s, c) && !authed { return nil }
    var n = s
    n.prefs = clean(s.prefs)
    switch c {
    case .turnOn:
      if s.on { return (s, []) }   // already on: nothing again (no second scene, no second radio call)
      n.on = true; n.since = now
      var a: [TravelAction] = [.save, .pushReboot]
      if s.took.wifi || (s.took.bluetooth && !s.prefs.bluetooth) { a.append(.restoreRadios) }
      if s.prefs.bluetooth { a.append(.bluetoothOff) }
      a.append(.sceneOn)
      return (n, a)
    case .turnOff:
      if !s.on { return (s, s.took.wifi || s.took.bluetooth ? [.restoreRadios] : []) }
      n.on = false; n.since = nil
      // Always queue the restore behind any disable already in progress.
      return (n, [.save, .pushReboot, .restoreRadios, .sceneOff])
    case .prefs(let p):
      n.prefs = clean(p)
      if n == s { return (s, []) }
      return (n, n.on && n.prefs.minutes != s.prefs.minutes ? [.save, .pushReboot] : [.save])
    }
  }

  /// A late activation must never take ownership in a different session. Unknown or already-off Bluetooth stays alone.
  static func takeBluetooth(_ s: TravelState, since: Double?, radio: String) -> TravelState? {
    guard s.on, s.since == since, radio == "on" else { return nil }
    var n = s; n.took.bluetooth = true
    return n
  }

  /// Verified on, from recovery or from the person's own choice. Travel mode gives up ownership.
  static func radioBackOn(_ s: TravelState, wifi: Bool) -> TravelState {
    var n = s
    if wifi { n.took.wifi = false } else { n.took.bluetooth = false }
    return n
  }

  // ---------- the restart helper ----------

  /// The auto reboot settings the helper gets: the person's own, or, while Travel mode is on, Active with the shorter of
  /// the two timers. Travel mode never makes the person's own timer longer or switches it off.
  static func effective(mode: String, minutes: Int, travel: TravelState) -> (mode: String, minutes: Int) {
    guard travel.on else { return (mode, minutes) }
    let t = clamp(travel.prefs.minutes)
    if mode == "active" { return ("active", min(minutes, t)) }
    return ("active", t)
  }
  /// A 5 minute test still waiting in the helper (its testOnce) rides along only while the helper gets the person's own
  /// settings unchanged. Laid over Watch only or Off, Travel mode's Active would turn that log only test into a real
  /// restart after 5 minutes locked, so there it is dropped (a test asked for by hand is still sent as asked).
  static func keepsPendingTest(mode: String, minutes: Int, travel: TravelState) -> Bool {
    effective(mode: mode, minutes: minutes, travel: travel) == (mode, minutes)
  }
  /// The 5 minute test asked for by hand: not while Travel mode is on over Watch only or Off. There the helper runs
  /// Active, so the test would be a real restart, while the person's own mode says it only logs.
  static func testAllowed(mode: String, travel: TravelState) -> Bool { !travel.on || mode == "active" }
  /// A Postpone from another Mac or the phone (a signed command): refused while Travel mode is on (it would weaken the
  /// timer without a password typed on this Mac).
  static func postponeAllowed(_ s: TravelState) -> Bool { !s.on }
  /// Removing the restart helper (Security): refused while Travel mode is on.
  static func removeAllowed(_ s: TravelState) -> Bool { !s.on }
  static let refusedPostpone = "Travel mode is on on this Mac, so its restart cannot be postponed."
  static let refusedRemove = "Turn Travel mode off first."
  static let refusedSettings = "Travel mode is on on this Mac, so its auto reboot cannot be changed from another device."

  // ---------- reading and writing ----------

  static func clamp(_ m: Int) -> Int { min(max(m, minuteRange.lowerBound), minuteRange.upperBound) }
  static func clean(_ p: TravelPrefs) -> TravelPrefs { TravelPrefs(minutes: clamp(p.minutes), bluetooth: p.bluetooth) }

  /// The page's prefs change ({minutes?, bluetooth?}) on top of the current ones. Old Wi-Fi writes are ignored.
  static func prefs(from msg: [String: Any], over p: TravelPrefs) -> TravelPrefs {
    var n = p
    if let m = (msg["minutes"] as? NSNumber)?.intValue, minuteRange.contains(m) { n.minutes = m }
    if let b = msg["bluetooth"] as? Bool { n.bluetooth = b }
    return clean(n)
  }

  static func decode(_ d: Data?) -> TravelState {
    guard let d, let raw = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] else { return TravelState() }
    let on = raw["on"] as? Bool ?? false
    let p = raw["prefs"] as? [String: Any] ?? [:]
    let took = raw["took"] as? [String: Any] ?? [:]
    let prefs = TravelPrefs(minutes: clamp(p["minutes"] as? Int ?? defaultMinutes), bluetooth: p["bluetooth"] as? Bool ?? false)
    return TravelState(on: on, since: on ? raw["since"] as? Double : nil, prefs: prefs,
                       took: TravelTook(wifi: took["wifi"] as? Bool ?? false, bluetooth: took["bluetooth"] as? Bool ?? false))
  }
  static func encode(_ s: TravelState, over saved: Data? = nil) -> Data {
    var raw = saved.flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] } ?? [:]
    var prefs = raw["prefs"] as? [String: Any] ?? [:]
    var took = raw["took"] as? [String: Any] ?? [:]
    raw["on"] = s.on; raw["since"] = s.since
    prefs["minutes"] = s.prefs.minutes; prefs["wifi"] = false; prefs["bluetooth"] = s.prefs.bluetooth
    took["wifi"] = s.took.wifi; took["bluetooth"] = s.took.bluetooth
    raw["prefs"] = prefs; raw["took"] = took
    return (try? JSONSerialization.data(withJSONObject: raw)) ?? Data()
  }

  /// What the page gets (window.__psTravel). radios: "on", "off" or "unknown" each; helper: AutoReboot's state.
  static func pageState(_ s: TravelState, wifi: String, bluetooth: String, helper: String, note: String?) -> [String: Any] {
    var d: [String: Any] = ["v": 1, "on": s.on, "minutes": s.prefs.minutes, "wifi": s.prefs.wifi, "bluetooth": s.prefs.bluetooth,
                            "radios": ["wifi": wifi, "bluetooth": bluetooth], "helper": helper]
    if let t = s.since { d["since"] = t }
    if let note { d["note"] = note }
    return d
  }

  // ---------- the sounds (Sfx.wav tones; web src/core/travel.ts TRAVEL_TONES has the same numbers) ----------
  struct Tone { let f: Double; let to: Double?; let dur: Double; let peak: Double; let wave: Int; let at: Double }
  static let tones: [String: [Tone]] = [
    // The button pressed: a deep soft press with a bright edge.
    "travel-press": [Tone(f: 240, to: 150, dur: 0.12, peak: 0.16, wave: 0, at: 0), Tone(f: 1600, to: 1200, dur: 0.04, peak: 0.04, wave: 1, at: 0)],
    // The plane takes off: a jet's rising rush with a low rumble under it, then the air it leaves behind.
    "travel-takeoff": [Tone(f: 220, to: 2600, dur: 1.3, peak: 0.11, wave: 3, at: 0), Tone(f: 82, to: 46, dur: 1.2, peak: 0.12, wave: 0, at: 0),
                       Tone(f: 2600, to: 700, dur: 0.9, peak: 0.05, wave: 3, at: 1.0)],
    // "Travel mode activated": a wide bright chord that blooms as the words land.
    "travel-activated": [Tone(f: 523.25, to: nil, dur: 0.9, peak: 0.07, wave: 0, at: 0), Tone(f: 659.25, to: nil, dur: 0.9, peak: 0.06, wave: 0, at: 0.06),
                         Tone(f: 783.99, to: nil, dur: 1.0, peak: 0.06, wave: 0, at: 0.12), Tone(f: 1046.5, to: nil, dur: 1.2, peak: 0.05, wave: 0, at: 0.18),
                         Tone(f: 2093, to: nil, dur: 0.5, peak: 0.015, wave: 0, at: 0.2)],
    // The island engages: a low lock thud, two metal clicks, then a high shimmer.
    "travel-island": [Tone(f: 140, to: 60, dur: 0.35, peak: 0.2, wave: 0, at: 0), Tone(f: 2400, to: 1800, dur: 0.03, peak: 0.05, wave: 2, at: 0.05),
                      Tone(f: 2900, to: 2200, dur: 0.03, peak: 0.05, wave: 2, at: 0.13), Tone(f: 1318.5, to: nil, dur: 0.7, peak: 0.05, wave: 0, at: 0.22),
                      Tone(f: 1975.5, to: nil, dur: 0.9, peak: 0.04, wave: 0, at: 0.3), Tone(f: 600, to: 3200, dur: 0.6, peak: 0.03, wave: 3, at: 0.22)],
    // Travel mode off: a soft landing, falling.
    "travel-off": [Tone(f: 1046.5, to: 784, dur: 0.3, peak: 0.06, wave: 0, at: 0), Tone(f: 659.25, to: 523.25, dur: 0.45, peak: 0.06, wave: 0, at: 0.14),
                   Tone(f: 1800, to: 300, dur: 0.5, peak: 0.03, wave: 3, at: 0.05)],
    // The button lands where the person dropped it (the 1.80 card).
    "travel-place": [Tone(f: 330, to: 196, dur: 0.12, peak: 0.16, wave: 0, at: 0), Tone(f: 1318.5, to: nil, dur: 0.3, peak: 0.05, wave: 0, at: 0.05),
                     Tone(f: 1975.5, to: nil, dur: 0.4, peak: 0.035, wave: 0, at: 0.1)],
    // A small menu or a setting.
    "travel-tick": [Tone(f: 1900, to: 1500, dur: 0.025, peak: 0.05, wave: 1, at: 0)],
  ]
  /// Seconds from the press to the island card (the middle of the screen scene runs first).
  static let islandAfter = 3.0
  static let sceneSeconds = 4.1, sceneSecondsCalm = 2.2
  static let islandHold = 3.4
}
