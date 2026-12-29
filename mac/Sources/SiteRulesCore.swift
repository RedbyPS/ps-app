import CoreGraphics
import Foundation

// 2.00 website rules (the developer, 24 Dec 2026): ten free minutes on YouTube or Netflix, then the Dynamic Island comes out and says how long it has
// been, with the seconds running, until he presses "I acknowledge" and types yes. This is the rule alone: no window, no clock of its own,
// no AppKit, and nothing is kept but how often it came. In goes what is in front and the time, out comes nothing or the card with its true
// time. SiteRules.swift asks it, SiteRulesCard.swift draws it, tests/siterules-test.sh checks it.
struct SiteRulesCore {
  // ---------- the numbers ----------
  /// Away from a site this long: it begins again with free minutes.
  static let away: TimeInterval = 10 * 60
  /// The first cards, all sites together, have "Turn this off".
  static let offers = 3
  /// What came due in a call comes this long after it, never in its first second.
  static let moment: TimeInterval = 4
  /// Back on a site whose card waits: it comes out again once he is really there.
  static let back: TimeInterval = 1
  /// The browser is in front but its title is missing (a page is loading): so long the card stays and the time runs.
  static let blip: TimeInterval = 1.6
  /// Two looks further apart than this: nobody looked in between (the Mac slept, the app hung). That is not watching.
  static let gap: TimeInterval = 6

  /// One look at the Mac. `site`: which of his sites is in front, nil when none is. The flags say why nothing may come out.
  struct Look: Equatable {
    var site: String?
    var browser = true      // a browser is in front, whatever it shows
    var call = false        // a call or a meeting
    var recording = false   // a recording, or the screen is shared
    var protected = false   // 1Password or Signal in front: nothing was read
    var watcher = false     // Watcher mode: he has chosen a film
    var gone = false        // asleep, locked, the lid shut, Sleep mode, Sentry mode
    /// The time runs on in a call and a recording. A film in Watcher mode is his own choice: after it he begins with free minutes. Over a
    /// protected app, asleep or locked he is away from the site.
    var here: String? { protected || gone || !browser ? nil : site }
    var quiet: Bool { call || recording || protected || watcher || gone }
  }
  /// What should hang from the island. `seconds`: the whole time watched at the moment of the look; it runs on by itself.
  struct Card: Equatable { var site: String; var seconds: TimeInterval; var offer: Bool }

  private struct Watch {
    var seconds: TimeInterval = 0
    var from: TimeInterval = 0   // what he had watched at his last yes
    var last: TimeInterval       // seen in front the last time
    var out = false              // this card has been on screen: it is one of the three
    var offer = false
  }
  private(set) var free: TimeInterval
  /// How many cards he has seen, all sites together. The caller keeps it over a restart.
  private(set) var times: Int
  private var watches: [String: Watch] = [:]
  private var front: String?                 // in front at the last look
  private var since: TimeInterval = 0        // and there without a break since then
  private var lastLook: TimeInterval?
  private var loading: String?               // was in front, and since then only a browser without a title of his sites
  private var wasQuiet = false
  private var holdUntil: TimeInterval = 0

  init(free: TimeInterval, times: Int = 0) { self.free = free; self.times = max(0, times) }

  // ---------- one look ----------
  /// now: seconds that run on during sleep. Should they jump back, nothing is counted twice and nothing is lost.
  mutating func look(_ l: Look, now: TimeInterval) -> Card? {
    if let before = lastLook, now < before { shift(now - before) }
    // Nobody looked although one of his sites was in front: the Mac slept. With another app in front nobody has to look, so that says nothing.
    let missed = front != nil && lastLook.map { now - $0 > SiteRulesCore.gap } ?? false
    lastLook = now
    // The time since the last look belongs to what was in front then.
    if let f = front, !missed, var w = watches[f] { w.seconds += now - w.last; w.last = now; watches[f] = w }
    watches = watches.filter { now - $0.value.last < SiteRulesCore.away }

    let here = l.here
    if let s = here {
      var w = watches[s] ?? Watch(last: now)
      let loaded = loading == s && !missed && now - w.last <= SiteRulesCore.blip
      if loaded { w.seconds += now - w.last }
      if missed || (front != s && !loaded) { since = now }
      w.last = now
      watches[s] = l.watcher ? Watch(last: now) : w   // the film does not count, and what came before it is over
    }
    // Only a title went missing: remember whose it was. Anything else ends that at once.
    if here != nil || !l.browser || l.protected || l.gone || missed { loading = nil } else if let f = front { loading = f }
    front = here

    if missed { holdUntil = now + SiteRulesCore.moment }
    if l.quiet { wasQuiet = true } else if wasQuiet { wasQuiet = false; holdUntil = now + SiteRulesCore.moment }
    return l.quiet || now < holdUntil ? nil : card(now)
  }

  private func due(_ w: Watch) -> Bool { w.seconds >= w.from + free }
  private func card(_ now: TimeInterval) -> Card? {
    if let s = front {
      guard let w = watches[s], due(w), now - since >= (w.out ? SiteRulesCore.back : 0) else { return nil }
      return Card(site: s, seconds: w.seconds, offer: w.out ? w.offer : times < SiteRulesCore.offers)
    }
    guard let s = loading, let w = watches[s], w.out, due(w), now - w.last <= SiteRulesCore.blip else { return nil }
    return Card(site: s, seconds: w.seconds + now - w.last, offer: w.offer)
  }
  private mutating func shift(_ d: TimeInterval) {
    for k in watches.keys { watches[k]!.last += d }
    since += d; holdUntil += d
  }

  // ---------- what the card did ----------
  /// The card is on screen (it may have waited for another one before). The first time counts as one of the three; the same card coming back
  /// does not count again.
  mutating func cameOut(_ site: String) {
    guard var w = watches[site], due(w), !w.out else { return }
    w.out = true; w.offer = times < SiteRulesCore.offers
    times += 1
    watches[site] = w
  }
  /// What he typed. Only yes counts; then he has his free minutes again. True: the card goes.
  mutating func acknowledge(_ typed: String, site: String, now: TimeInterval) -> Bool {
    guard SiteRulesWords.isYes(typed), var w = watches[site], w.out, due(w) else { return false }
    let run = now - w.last
    w.from = w.seconds + (front == site && run > 0 && run <= SiteRulesCore.gap ? run : 0)
    w.out = false; w.offer = false
    watches[site] = w
    return true
  }
  /// Another number of free minutes. A card that is no longer due is a new one when it comes.
  mutating func setFree(_ s: TimeInterval) {
    free = s
    for k in watches.keys where !due(watches[k]!) { watches[k]!.out = false }
  }
  /// Switched off, or another way chosen: everything watched so far is forgotten.
  mutating func forget() { self = SiteRulesCore(free: free, times: times) }
}

// ---------- the words ----------
enum SiteRulesWords {
  static let ack = "I acknowledge", turnOff = "Turn this off", hint = "Type yes, then Return"
  static let offTitle = "Website rules are off", offLine = "Turn them on again in Settings, Website rules"
  /// `site` nil: private mode, and later the sites whose name is never shown.
  static func say(_ site: String?) -> String { site.map { "You've been watching \($0) for" } ?? "You've been on this site for" }
  struct Part: Equatable { var n: Int; var unit: String; var one: Bool { n == 1 } }
  /// 602: 10 minutes, 2 seconds. From an hour on three parts.
  static func parts(_ seconds: TimeInterval) -> [Part] {
    let s = Int(max(0, seconds)), h = s / 3600
    let m = Part(n: s / 60 % 60, unit: "minute"), x = Part(n: s % 60, unit: "second")
    return h > 0 ? [Part(n: h, unit: "hour"), m, x] : [m, x]
  }
  /// The whole sentence, for VoiceOver.
  static func spoken(_ site: String?, _ seconds: TimeInterval) -> String {
    say(site) + " " + parts(seconds).map { "\($0.n) \($0.unit)\($0.one ? "" : "s")" }.joined(separator: " ")
  }
  /// "yes" in any case, with spaces around it and spaces or full stops after it. Nothing else.
  /// The same three keys on a Russian or a Georgian keyboard count too.
  static let yes: Set<String> = ["yes", "нуы", "ყეს"]
  static func isYes(_ typed: String) -> Bool {
    var t = typed.trimmingCharacters(in: .whitespacesAndNewlines)
    while let c = t.last, c == "." || c.isWhitespace { t.removeLast() }
    return yes.contains(t.lowercased())
  }
}

// ---------- the choices, kept on this Mac ----------
/// `on` and `how` are nil until somebody chooses. Then it depends on whose Mac it is and on what "Are you sure" was set to before.
struct SiteRulesPrefs: Codable, Equatable {
  /// after: some free minutes, then the island. ask: today's question at the start (AreYouSure.swift).
  enum How: String, Codable { case after, ask }
  var on: Bool?
  var how: How?
  var minutes = 10
  /// How many cards he has seen (SiteRulesCore.times).
  var times = 0
  /// "Are you sure" had been set up by hand here and was on when the rules came.
  var asked = false

  static let choices = [5, 10, 15, 20, 30, 45, 60]
  /// The one switch for everybody but the developer: do the rules run from the first start for a friend who never chose? On for friends too (2.00).
  static let friendsFromTheStart = true
  /// The first start with the rules. `old`: was "Are you sure" on, when it had ever been changed here; nil when nobody touched it.
  /// Whoever turned it off keeps it off. The sites, the phrase and the times stay where they are, in "Are you sure" itself.
  static func carry(old: Bool?) -> SiteRulesPrefs { SiteRulesPrefs(on: old == false ? false : nil, asked: old == true) }
  /// The developer: on, the new way. A friend: friendsFromTheStart; one who had set up the question keeps the question.
  func isOn(red: Bool, friends: Bool = SiteRulesPrefs.friendsFromTheStart) -> Bool { on ?? (red || asked || friends) }
  func way(red: Bool) -> How { how ?? (asked && !red ? .ask : .after) }
  func runs(_ h: How, red: Bool) -> Bool { isOn(red: red) && way(red: red) == h }

  /// A message from Settings. Only real values count.
  mutating func take(_ msg: [String: Any]) {
    if let b = msg["on"] as? NSNumber, CFGetTypeID(b) == CFBooleanGetTypeID() { on = b.boolValue }
    if let h = (msg["how"] as? String).flatMap(How.init) { how = h }
    if let m = msg["minutes"] as? Int, SiteRulesPrefs.choices.contains(m) { minutes = m }
  }
}

/// Where the card hangs. The island's own place, unless he watches on another screen: then the top of that one. A full screen app on a screen
/// without the island is the one place macOS lets no window of a Dock app in (IslandPlace.swift), so there the island's screen is used.
enum SiteRulesPlace {
  struct Screen: Equatable { var frame: CGRect; var visible: CGRect; var notch: CGRect?; var hasMenuBar: Bool { frame.maxY - visible.maxY > 4 } }
  /// What the card grows out of, and how far down the camera reaches into it. `island`: its shape on screen, nil when it is off or hidden.
  static func from(island: CGRect?, islandNotch: CGFloat, watching: Screen?) -> (rect: CGRect, clear: CGFloat)? {
    if let i = island {
      guard let w = watching, !w.frame.intersects(i), w.hasMenuBar else { return (i, islandNotch) }
    }
    guard let w = watching else { return nil }
    if let n = w.notch { return (n, n.height) }
    return (CGRect(x: w.frame.midX - 90, y: min(w.visible.maxY, w.frame.maxY) - 6, width: 180, height: 6), 0)
  }
  /// The window: its top on the top of what it grows out of, centred, all of the card on the screen. `pad`: the empty room at its sides and
  /// below (an island moved to the bottom or a corner).
  static func window(size: CGSize, from: CGRect, screen: CGRect, pad: CGFloat) -> CGRect {
    let left: CGFloat = screen.minX - pad + 8, right: CGFloat = screen.maxX - size.width + pad - 8, low: CGFloat = screen.minY - 2 * pad + 8
    let x: CGFloat = max(left, min(from.midX - size.width / 2, right)), y: CGFloat = max(from.maxY - size.height, low)
    return CGRect(x: x, y: y, width: size.width, height: size.height).integral
  }
}

// ---------- the card's steps ----------
/// What the card does, one step at a time, without a window: SiteRulesCard.swift does what comes back. The box takes the keyboard only after
/// "I acknowledge", so nothing he types into a search box ever lands in it.
struct SiteRulesFlow: Equatable {
  enum Step: Equatable { case hidden, waiting, ask, typing(String), bye }
  enum Event: Equatable {
    case card(SiteRulesCore.Card?)   // the rule's word, each second
    case turn                        // the island is free: no other card is out
    case press, type(String), enter, off, esc
    case lostKeys                    // he clicked beside it: the keyboard is the browser's already
    case byeOver
    case hide                        // 1Password or Signal, the lock, sleep: gone at once, nothing plays
  }
  enum Effect: Equatable { case queue, leaveQueue, open, cameOut(String), takeKeys, giveKeys, answer(String, String), turnOff, close, drop }
  static let longest = 12
  /// May what the rule said still count? A card may not: with 1Password or Signal in front, or when another app came to the front than the one
  /// it was about (the look had waited behind a slow browser). "No card" always counts.
  static func counts(card: Bool, protected: Bool, about: pid_t, front: pid_t) -> Bool { !card || (!protected && about == front) }
  private(set) var step = Step.hidden
  private(set) var site = ""
  private(set) var offer = false

  mutating func on(_ e: Event) -> [Effect] {
    let typing: Bool; if case .typing = step { typing = true } else { typing = false }
    switch (e, step) {
    case (.card(let c?), .hidden): site = c.site; offer = c.offer; step = .waiting; return [.queue]
    case (.card(let c?), .waiting): site = c.site; offer = c.offer; return []
    case (.card(let c?), .ask), (.card(let c?), .typing):
      guard c.site != site else { return [] }
      site = c.site; offer = c.offer; step = .ask   // straight from one site that waits for a yes to another
      return (typing ? [.giveKeys] : []) + [.cameOut(site)]
    case (.card(nil), .waiting): step = .hidden; return [.leaveQueue]
    case (.card(nil), .ask), (.card(nil), .typing): step = .hidden; return (typing ? [.giveKeys] : []) + [.close]
    case (.turn, .waiting): step = .ask; return [.open, .cameOut(site)]
    case (.turn, _): return [.leaveQueue]
    case (.press, .ask): step = .typing(""); return [.takeKeys]
    case (.type(let s), .typing): step = .typing(String(s.prefix(SiteRulesFlow.longest))); return []
    case (.enter, .typing(let s)):
      guard SiteRulesWords.isYes(s) else { return [] }
      step = .hidden; return [.answer(s, site), .giveKeys, .close]
    case (.off, .ask): guard offer else { return [] }; step = .bye; return [.turnOff]
    case (.esc, .typing): step = .ask; return [.giveKeys]
    case (.lostKeys, .typing): step = .ask; return []
    case (.byeOver, .bye), (.esc, .bye): step = .hidden; return [.close]
    case (.hide, .hidden): return []
    case (.hide, .waiting): step = .hidden; return [.leaveQueue]
    case (.hide, _): step = .hidden; return (typing ? [.giveKeys] : []) + [.drop]
    default: return []
    }
  }
}
