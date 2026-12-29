import Foundation

// 2.00 website rules, the part that looks: which app is in front, the title of a browser's front window, and whether anything speaks against
// a card. It gives the rule (SiteRulesCore.swift) one look and passes on what comes out. No AppKit, so tests/siterules-wiring-test.sh runs
// this very file on a made up Mac. Everything here runs on one queue of its own, never on the main thread.
//
// The title is matched and dropped in the same line: never kept, logged or sent. Nothing is read while 1Password or Signal is in front.
final class SiteRulesEngine {
  /// What the main thread knows without asking anybody.
  struct Seen { var app: String?; var pid: pid_t = 0; var call = false; var recording = false; var gone = false
    var typing = false }   // the card's box has the keyboard
  /// What has to be asked, off the main thread.
  struct Eyes {
    var title: (pid_t) -> String?
    var watcher: () -> Bool
    var sharing: () -> Bool
    var now: () -> TimeInterval
    /// Is 1Password or Signal in front at this very moment? A look may have waited behind a slow browser.
    var shut: () -> Bool = { false }
    /// Did the browser not answer the last question about its title in time? No answer is no news.
    var late: () -> Bool = { false }
  }
  private let eyes: Eyes
  private let sites: () -> [String], red: () -> Bool, save: (SiteRulesPrefs) -> Void
  /// The card, or nil, after each look, with the moment it is true for.
  var onCard: (SiteRulesCore.Card?, TimeInterval) -> Void = { _, _ in }
  private(set) var prefs: SiteRulesPrefs
  private var core: SiteRulesCore
  private var meeting = false
  private var lastSharing: (at: TimeInterval, on: Bool)?
  private var idle = false, skipped = false
  /// The browser the look that is being worked off was about.
  private(set) var pid: pid_t = 0
  private var lastSite: String?      // of the last look that got an answer
  private var answered = -Double.infinity
  /// A browser that does not answer is taken to show what it showed, for this long.
  static let silence: TimeInterval = 4

  init(prefs: SiteRulesPrefs, eyes: Eyes, sites: @escaping () -> [String], red: @escaping () -> Bool, save: @escaping (SiteRulesPrefs) -> Void) {
    self.prefs = prefs; self.eyes = eyes; self.sites = sites; self.red = red; self.save = save
    core = SiteRulesCore(free: TimeInterval(prefs.minutes * 60), times: prefs.times)
  }

  var running: Bool { prefs.runs(.after, red: red()) }
  /// Is a look every second needed with this app in front? Only for a browser, and only while the rule runs.
  func watches(_ app: String?) -> Bool { running && AreYouSure.isBrowser(app) && !Protected.matches(app) }

  /// Each second while a browser is in front. With none of his sites there, every other second is enough.
  func tick(_ s: Seen) {
    if idle && !skipped { skipped = true; return }
    skipped = false
    look(s)
  }
  func look(_ s: Seen) {
    let now = eyes.now()
    pid = s.pid
    guard running else { core.forget(); idle = true; onCard(nil, now); return }
    var l = SiteRulesCore.Look(site: nil)
    l.protected = Protected.matches(s.app) || eyes.shut(); l.gone = s.gone
    l.browser = !l.protected && AreYouSure.isBrowser(s.app)
    l.recording = s.recording
    l.call = meeting || s.call || AreYouSure.meetingApps.contains(s.app ?? "")
    var titled = false
    if l.browser && !l.gone {
      let title = eyes.title(s.pid); titled = title != nil
      if eyes.shut() { l.protected = true; l.browser = false; idle = false; onCard(core.look(l, now: now), now); return }   // they came while the browser answered: this look is worth nothing
      // A call in a tab. A video about Google Meet is still a video: only a title that begins like a call's is one there.
      // While he types yes some browsers may not name their front window. No title at all then is no other page.
      let silent = title == nil && eyes.late() && now - answered <= SiteRulesEngine.silence
      let site = title == nil && (s.typing || silent) ? lastSite : AreYouSure.site(in: title, sites: sites()), meet = AreYouSure.isMeetTab(title) && (site == nil || title?.lowercased().hasPrefix("meet") == true)
      if meet { l.call = true } else { l.site = site }
      l.watcher = l.site != nil && eyes.watcher()
    }
    if titled || !l.browser || l.gone { lastSite = l.site; answered = now }   // a look without a title wipes nothing
    else if !eyes.late() { answered = -Double.infinity }   // it did answer, and there is no title: a late answer after that proves nothing
    var card = core.look(l, now: now)
    if card != nil, sharingNow(now) { l.recording = true; card = core.look(l, now: now) }
    idle = l.site == nil && card == nil
    onCard(card, now)
  }
  /// Is the screen shared? Asked only when a card is about to come or is out, at most every five seconds.
  private func sharingNow(_ now: TimeInterval) -> Bool {
    if let s = lastSharing, now >= s.at, now - s.at < 5 { return s.on }
    let on = eyes.sharing(); lastSharing = (now, on); return on
  }
  /// The calendar says so (the main window tells it).
  func setMeeting(_ on: Bool) { meeting = on }

  // ---------- from the card ----------
  func cameOut(_ site: String) {
    core.cameOut(site)
    if core.times != prefs.times { prefs.times = core.times; save(prefs) }
  }
  @discardableResult func answer(_ typed: String, _ site: String) -> Bool { core.acknowledge(typed, site: site, now: eyes.now()) }
  func turnOff() { change(["on": false]) }

  // ---------- from Settings ----------
  func change(_ msg: [String: Any]) {
    let was = running, old = prefs
    prefs.take(msg)
    guard prefs != old else { return }
    save(prefs)
    if prefs.minutes != old.minutes { core.setFree(TimeInterval(prefs.minutes * 60)) }
    if running != was { core.forget() }
    if !running { onCard(nil, eyes.now()) }
  }
  /// What Settings shows. `sites` are those of "Are you sure": one list for both ways.
  func json() -> [String: Any] {
    ["on": prefs.isOn(red: red()), "how": prefs.way(red: red()).rawValue, "minutes": prefs.minutes, "choices": SiteRulesPrefs.choices]
  }
}
