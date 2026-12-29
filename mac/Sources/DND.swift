import Foundation

// Master Do Not Disturb, the native half (the developer, 30 Oct 2026). The web page decides (web
// src/core/dnd.ts) and says what is muted right now as {type:"dnd", state:{on, until, mute}}
// (src/dnd.ts, main window only). This side holds what the Mac raises by itself: the pop-up cards
// (Toast.swift keeps a muted card and shows it when DND ends), card sounds (Sfx.swift), the 2 am follow
// up check (Reminders.swift) and the island's pop (Island.swift lights up instead). Master only: it never
// reads or changes macOS Focus or any system setting. VPN and leak alarms always come through.
// The last state is kept in defaults ("dnd.state", just on, until and which kinds), so a restart before
// the vault opens stays quiet; a self test copy never reads or writes it.
final class DND {
  static let shared = DND()
  private let lock = NSLock()
  private var on = false
  private var until: Date?
  private var mute: [String: Bool] = [:]
  private var sleepQuiet = false
  /// Master 1.88 Lullaby (LullSystem.swift): while a Lullaby sleep is open Master drops its own alerts and sounds (contract D4).
  private var lullQuiet = false
  /// Master 1.88 Gate 2 ruling (Astra 9, Fable 4): meeting reminders follow their own deadline, the wake time (LullCore meetQuiet).
  private var lullMeetQuiet = false
  private var moonRaw: [String: Any]?
  private var endTimer: Timer?
  private let test = ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil
  /// Called on the main thread whenever what is muted changes (on, off, a toggle, the end time passing).
  var onChange: [() -> Void] = []

  private init() {
    if !test, let d = UserDefaults.standard.dictionary(forKey: "dnd.state") { apply(d, save: false) }
  }

  /// Is it on right now (and its end time, if any, still ahead)?
  var active: Bool { lock.lock(); defer { lock.unlock() }; return activeLocked }
  private var activeLocked: Bool { on && (until.map { $0 > Date() } ?? true) }

  /// Is this distraction muted right now? Kinds as in src/core/dnd.ts: chats, mail, leads, meetings,
  /// gsquad (V1.43, used by the page only), island, sounds, vault, system, followup, phone.
  func mutes(_ kind: String) -> Bool {
    lock.lock(); defer { lock.unlock() }
    return (kind == "sounds" && (sleepQuiet || lullQuiet)) || (kind == "meetings" && lullMeetQuiet) || (activeLocked && mute[kind] == true)
  }
  /// Master 1.88 Gate 2 ruling: a meeting reminder's own sound follows the meetings deadline (the wake time), not the other
  /// Master alerts' (a Night light sleep: 4 hours later). The person's own Do Not Disturb still mutes it as "sounds".
  var mutesMeetingSound: Bool {
    lock.lock(); defer { lock.unlock() }
    return sleepQuiet || lullMeetQuiet || (activeLocked && mute["sounds"] == true)
  }
  var sleepSilencesSounds: Bool { lock.lock(); defer { lock.unlock() }; return sleepQuiet || lullQuiet }
  func setSleepQuiet(_ quiet: Bool) { lock.lock(); sleepQuiet = quiet; lock.unlock() }
  /// Master 1.88: a Lullaby sleep opened or ended (main thread). The meeting reminders and the rest hear it through onChange.
  func setLullQuiet(_ quiet: Bool) {
    lock.lock(); let was = lullQuiet; lullQuiet = quiet; lock.unlock()
    if was != quiet { onChange.forEach { $0() } }
  }
  var lullSilences: Bool { lock.lock(); defer { lock.unlock() }; return lullQuiet }
  func setLullMeetQuiet(_ quiet: Bool) {
    lock.lock(); let was = lullMeetQuiet; lullMeetQuiet = quiet; lock.unlock()
    if was != quiet { onChange.forEach { $0() } }
  }

  /// Which kind a pop-up card is (the same rules as cardKind in src/core/dnd.ts). nil: never muted.
  static func kind(id: String, tone: String?) -> String? {
    if id.hasPrefix("m:") { return "mail" }
    if id.hasPrefix("c:") { return "chats" }
    if id.hasPrefix("n:") { return "leads" }
    if id == "private-ask" || tone == "notes" || id == "net-vpn" || id.hasPrefix("nl:") { return nil }
    if id.hasPrefix("eod") || id.hasPrefix("ar:") || id.hasPrefix("hp:") || id.hasPrefix("net-") { return "system" }
    if id.count > 2, id.hasPrefix("m"), ["a:", "b:", "d:", "m:", "s:"].contains(String(id.dropFirst().prefix(2))) { return "meetings" }
    return nil
  }

  /// Master 1.80: the page's choice for the island's moon ({show, ask, words}, web core/dndisland.ts; IslandDndMoon.swift).
  /// nil from an older page.
  var moon: [String: Any]? { lock.lock(); defer { lock.unlock() }; return moonRaw }

  /// The card sounds Do Not Disturb mutes (never the Tab list's own hover and click sounds).
  /// The note- ones are the notification sounds the developer can pick per kind (V1.36, Sfx.swift, src/core/notelook.ts).
  /// Master 1.90: tlw-chime, the Timeline widgets island reminder (TimelineReminder.swift).
  static let cardSounds: Set<String> = ["chime", "meet-booked", "meet-alert", "meet-soon", "note-harp", "note-ding", "note-marimba", "note-drop", "note-twinkle", "tlw-chime"]

  /// From the main window page (main thread).
  func fromPage(_ d: [String: Any]) { apply(d, save: !test) }

  /// Self test only: set a state straight away.
  func testSet(on: Bool, until: Date? = nil, mute: [String: Bool]) {
    var d: [String: Any] = ["on": on, "mute": mute]
    if let until { d["until"] = until.timeIntervalSince1970 * 1000 }
    apply(d, save: false)
  }

  private func apply(_ d: [String: Any], save: Bool) {
    let newOn = (d["on"] as? Bool) == true
    let ms = (d["until"] as? Double) ?? Double((d["until"] as? Int) ?? 0)
    let newUntil = ms > 0 ? Date(timeIntervalSince1970: ms / 1000) : nil
    var newMute: [String: Bool] = [:]
    for (k, v) in (d["mute"] as? [String: Any]) ?? [:] where k.count <= 16 { newMute[k] = (v as? Bool) == true }
    let newMoon = DND.cleanMoon(d["moon"])
    lock.lock()
    let moonChanged = !DND.sameMoon(newMoon, moonRaw)
    let changed = newOn != on || newUntil != until || newMute != mute || moonChanged
    on = newOn; until = newUntil; mute = newMute; moonRaw = newMoon
    lock.unlock()
    if save {
      var keep: [String: Any] = ["on": newOn, "until": ms, "mute": newMute]
      if let newMoon { keep["moon"] = newMoon }
      UserDefaults.standard.set(keep, forKey: "dnd.state")
    }
    endTimer?.invalidate(); endTimer = nil
    if let u = newUntil, newOn, u > Date() {
      let t = Timer(fire: u.addingTimeInterval(0.2), interval: 0, repeats: false) { [weak self] _ in self?.fire() }
      RunLoop.main.add(t, forMode: .common)
      endTimer = t
    }
    if changed { masterLog("Master dnd: \(active ? "on" : "off")\(newUntil != nil && newOn ? " with an end time" : "")"); fire() }
  }
  private func fire() { onChange.forEach { $0() } }
  /// The moon's part, only plain values (so it can be kept in defaults): show, ask and the card's words.
  static func cleanMoon(_ v: Any?) -> [String: Any]? {
    guard let d = v as? [String: Any] else { return nil }
    var out: [String: Any] = ["show": (d["show"] as? Bool) != false, "ask": (d["ask"] as? Bool) == true]
    if let w = d["words"] as? [String: Any] {
      var words: [String: String] = [:]
      for k in ["title", "yes", "no"] { if let s = w[k] as? String { words[k] = String(s.prefix(120)) } }
      out["words"] = words
    }
    return out
  }
  static func sameMoon(_ a: [String: Any]?, _ b: [String: Any]?) -> Bool {
    switch (a, b) {
    case (nil, nil): return true
    case let (x?, y?): return NSDictionary(dictionary: x).isEqual(to: y)
    default: return false
    }
  }
}
