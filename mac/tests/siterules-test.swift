import CoreGraphics
import Foundation

// The website rules without a window: made up titles, a made up clock, a made up app in front. The titles go through the same matching as in
// the app (tests/siterules-test.sh cuts it out of AreYouSure.swift), so a title that only mentions YouTube is tried here too.
var passed = 0, failed = 0
func ok(_ n: String, _ c: Bool, _ why: @autoclosure () -> String = "") { if c { passed += 1; print("ok - \(n)") } else { failed += 1; print("FAIL - \(n) \(why())") } }

/// A made up Mac: every second one look, as SiteRules.swift does it.
final class Mac {
  var core: SiteRulesCore
  var t: TimeInterval = 50_000, title: String? = nil, app = "com.brave.Browser"
  var call = false, recording = false, watcher = false, gone = false
  var card: SiteRulesCore.Card?, shows = true, reads = 0
  init(free: TimeInterval = 600, times: Int = 0) { core = SiteRulesCore(free: free, times: times) }
  func look() {
    let protected = app.contains("1password") || app.contains("signal"), browser = Match.isBrowser(app)
    var site: String?
    if browser && !protected { reads += 1; site = Match.site(in: title, sites: ["YouTube", "Netflix"]) }
    card = core.look(.init(site: site, browser: browser, call: call, recording: recording, protected: protected, watcher: watcher, gone: gone), now: t)
    if shows, let c = card { core.cameOut(c.site); card = c }
  }
  /// So many seconds, one look each. Gives the first second at which a card was out.
  @discardableResult func run(_ s: Int) -> Int? { var first: Int?; for i in 0..<max(1, s) { t += 1; look(); if card != nil && first == nil { first = i + 1 } }; return first }
  /// The same, but it stops at the second the card comes.
  func until(_ s: Int) -> Int? { for i in 0..<s { t += 1; look(); if card != nil { return i + 1 } }; return nil }
  func skip(_ s: TimeInterval) { t += s }
  func on(_ x: String?) { title = x; look() }
  func yes(_ x: String = "yes") -> Bool { guard let c = card else { return false }; let r = core.acknowledge(x, site: c.site, now: t); if r { look() }; return r }
  var secs: Int { Int(card?.seconds ?? -1) }
}
let YT = "Rain sounds for focus - YouTube - Brave", YT2 = "(3) How to bake bread - YouTube - Brave", NF = "Netflix", SHOP = "Maple Street Bakery - Brave"

// ---------- his ten minutes and two seconds ----------
do {
  let m = Mac(); m.on(YT)
  ok("nothing is asked at the start", m.card == nil)
  ok("nothing for ten minutes, then the card", m.run(700).map { $0 == 600 } ?? false)
  let n = Mac(); n.on(YT); n.run(602)
  ok("ten minutes and two seconds, exactly", n.secs == 602 && SiteRulesWords.spoken("YouTube", n.card!.seconds) == "You've been watching YouTube for 10 minutes 2 seconds", "\(n.secs)")
  n.run(1); ok("then three", n.secs == 603)
  ok("it never goes by itself: an hour later it is still there with the true time", n.run(3600) == 1 && n.secs == 4203, "\(n.secs)")
  ok("Netflix has its own words", { let k = Mac(); k.on(NF); k.run(600); return k.card?.site == "Netflix" }())
}
do {
  let m = Mac(); m.on(YT); m.run(607)
  ok("only yes counts", !m.yes("no") && !m.yes("") && !m.yes("yess") && !m.yes("ye") && !m.yes("oh yes") && !m.yes("yes yes") && m.card != nil)
  ok("yes, and it goes at once", m.yes() && m.card == nil)
  ok("then ten more minutes of quiet, and it comes with the whole time", m.run(700) == 600 && m.secs == 1307, "\(m.secs)")
  ok("again and again", { _ = m.yes(); return m.run(700) == 600 && m.secs == 1307 + 700 }(), "\(m.secs)")
}
ok("yes in every spelling a keyboard makes", ["yes", "Yes", "YES", "yEs", " yes", "yes ", "yes.", "Yes. ", "yes . ", "yes\n", "\u{00A0}yes\u{00A0}"].allSatisfy(SiteRulesWords.isYes))
ok("and nothing else", ["", " ", ".", "y", "ye", "yes!", "yes?", "yes, ok", "ja", "yep", "yes no", "y es", "eyes", "yes1"].allSatisfy { !SiteRulesWords.isYes($0) })

// ---------- away ----------
do {
  let m = Mac(); m.on(YT); m.run(400); m.on(SHOP); m.run(300); m.on(YT)
  ok("away for less than ten minutes: it goes on where it was", m.until(400) == 200 && m.secs == 600, "\(m.secs)")
  let n = Mac(); n.on(YT); n.run(400); n.on(SHOP); n.run(599); ok("still less, by a second", { n.on(YT); return n.run(300) == 200 }())
  let o = Mac(); o.on(YT); o.run(400); o.on(SHOP); o.run(600); ok("ten minutes away: from the start", { o.on(YT); return o.run(700) == 600 }())
  let p = Mac(); p.on(YT); p.run(400); p.app = "com.apple.finder"; p.look(); p.run(300)
  ok("another app in front is away too, and no title is read there", { let r = p.reads; p.run(20); p.app = "com.brave.Browser"; let same = r == p.reads; p.look(); return same && p.run(300) == 200 }())
}
do {
  let m = Mac(); m.on(YT); m.run(605); let t0 = m.core.times
  m.app = "com.apple.finder"; m.look()
  ok("he leaves the site while it is out: it goes in at once", m.card == nil)
  m.run(120); ok("and stays in", m.card == nil)
  m.app = "com.brave.Browser"; m.look()
  ok("back: it comes again by itself, a second later, not in the same moment", m.card == nil && m.until(5) == 1 && m.secs == 606, "\(m.secs)")
  ok("leaving was no yes, and the same card does not count twice", m.core.times == t0 && t0 == 1)
  m.app = "com.apple.finder"; m.look(); m.run(600); m.app = "com.brave.Browser"; m.look()
  ok("ten minutes away from a card that was out: free minutes again", m.card == nil && m.run(700) == 600)
  ok("that one is a new card", m.core.times == 2)
}
do {   // as in the app: nobody looks while another app is in front
  let m = Mac(); m.on(YT); m.run(605); m.app = "com.apple.finder"; m.look(); m.skip(30); m.app = "com.brave.Browser"; m.look()
  ok("back after half a minute in which nobody looked: a second later, as always", m.card == nil && m.until(10) == 1 && m.secs == 606, "\(m.secs)")
}
do {   // a page that loads: the title is missing for a second
  let m = Mac(); m.on(YT); m.run(605); m.on(nil)
  ok("a missing title for a second does not send the card away", m.card != nil)
  m.t += 1; m.look(); ok("and the time runs on", m.secs == 606)
  m.on(YT2); ok("the next video is the same site: nothing jumps", m.card != nil && m.secs == 606 && { m.run(1); return m.secs == 607 }(), "\(m.secs)")
  m.on(SHOP); m.run(2); ok("another page: gone within two seconds", m.card == nil)
  let n = Mac(); n.on(YT); n.run(300); n.on(SHOP); n.run(3); n.on(YT)
  let at = n.until(400); ok("three seconds on another page are not counted", at == 300, "\(at ?? -1)")
}
ok("a title that only mentions YouTube is not YouTube", { let m = Mac(); m.on("youtube - Google Search - Brave"); return m.run(1300) == nil }())
ok("YouTube Music and a shop called Netflix Prints are not", { let m = Mac(); m.on("Focus - YouTube Music - Brave"); let a = m.run(700); m.on("Netflix Prints - Brave"); return a == nil && m.run(700) == nil }())

// ---------- never ----------
func never(_ name: String, _ set: (Mac, Bool) -> Void) {
  let m = Mac(); m.on(YT); m.run(590); set(m, true); m.look()
  ok("\(name): never, however long", m.run(1200) == nil)
  set(m, false); m.look(); ok("\(name): over, but not in the first second", m.card == nil)
  let at = m.until(30); ok("\(name): a moment later, with the true time", at == Int(SiteRulesCore.moment) && m.secs == 590 + 1200 + 4, "\(at ?? -1) \(m.secs)")
  set(m, true); m.look(); ok("\(name): begins while it is out: in at once", m.card == nil)
  set(m, false); m.look(); m.run(10); ok("\(name): and out again after it, still the same card", m.card != nil && m.core.times == 1)
}
never("a call") { $0.call = $1 }
never("a recording") { $0.recording = $1 }
do {   // a film he has chosen: nothing during it, and it does not count
  let m = Mac(); m.on(YT); m.run(590); m.watcher = true; m.look(); ok("Watcher mode: never, however long", m.run(7200) == nil)
  m.watcher = false; m.look(); ok("after the film he begins with ten free minutes", m.until(900) == 600 && m.secs == 600 && m.core.times == 1, "\(m.secs)")
  m.watcher = true; m.look(); ok("Watcher mode begins while the card is out: in at once", m.card == nil); m.run(60); m.watcher = false; m.look()
  ok("and that card is over: ten minutes, then a new one", m.until(900) == 600 && m.core.times == 2, "\(m.secs) \(m.core.times)")
  let n = Mac(); n.on(NF); n.run(300); n.on(YT); n.run(10); n.watcher = true; n.look(); n.run(100); n.watcher = false; n.on(NF)
  ok("the film was on YouTube: the time on Netflix goes on where it was", n.until(400) == 300, "\(n.secs)")
}
do {
  let m = Mac(); m.on(YT); m.run(605); let r = m.reads
  m.app = "org.whispersystems.signal-desktop"; m.look(); ok("Signal in front: in at once, no title read", m.card == nil && m.reads == r)
  m.run(60); ok("nothing there, nothing read, nothing counted", m.card == nil && m.reads == r)
  m.app = "com.1password.1password"; m.run(60); m.app = "com.brave.Browser"; m.look()
  ok("back from both: a moment later, the time over them is not watching", m.until(30) == 4 && m.secs == 609, "\(m.secs)")
}
do {
  let m = Mac(); m.on(YT); m.run(595); m.call = true; m.look(); m.run(1); m.recording = true; m.look(); m.call = false; m.look()
  ok("one reason ends, another is still there: nothing", m.run(60) == nil); m.recording = false; m.look(); ok("the last one ends", m.run(30) == 4)
}

// ---------- asleep ----------
do {
  let m = Mac(); m.on(YT); m.run(590); m.gone = true; m.look(); m.skip(3600); m.gone = false; m.look()
  ok("an hour of sleep over the ten minutes: no card, free minutes again", m.card == nil && m.run(700) == 600)
  let n = Mac(); n.on(YT); n.run(590); n.skip(3600); n.look()
  ok("the same when nobody said that the Mac slept", n.card == nil && n.run(700) == 600)
  let o = Mac(); o.on(YT); o.run(590); o.gone = true; o.look(); o.skip(300); o.gone = false; o.look()
  ok("five minutes of sleep: it goes on where it was", o.until(60) == 10 && o.secs == 600, "\(o.secs)")
  let p = Mac(); p.on(YT); p.run(605); p.gone = true; p.look(); ok("the screen is locked while it is out: in", p.card == nil && p.run(60) == nil)
  p.gone = false; p.look(); ok("unlocked: not in the first second, then out, the lock not counted", p.card == nil && p.until(30) == 4 && p.secs == 609, "\(p.secs)")
}

// ---------- two sites, two tabs ----------
do {
  let m = Mac(); m.on(YT); m.run(300); for _ in 0..<150 { m.on(NF); m.run(1); m.on(YT); m.run(1) }
  ok("quick changes between two sites: each has its own time", m.run(400) == 150 && m.card?.site == "YouTube", "")
  m.on(NF); ok("the other one is not due", m.card == nil && m.run(100) == nil)
  let n = Mac(free: 300); n.on(YT); n.run(305); n.on(NF); n.run(300); ok("both due: the one in front speaks", n.card?.site == "Netflix" && n.secs == 300)
  _ = n.yes(); n.on(YT); ok("yes to one is no yes to the other", n.card == nil && n.until(5) == 1 && n.card?.site == "YouTube" && n.secs == 306, "\(n.secs)")
}
do {
  let m = Mac(); m.on(YT); m.run(200); m.on(YT2); m.run(200); m.on(YT)
  ok("two tabs of the same site are one time", m.run(400) == 200)
}

// ---------- the clock ----------
do {
  let m = Mac(); m.t = 86_400 - 300; m.on(YT); ok("midnight changes nothing", m.run(700) == 600)
  let n = Mac(); n.on(YT); n.run(300); n.t -= 3600; n.look(); ok("a clock put back an hour: nothing lost, nothing twice", n.until(700) == 300 && n.secs == 600, "\(n.secs)")
  let o = Mac(); o.on(YT); o.run(605); o.t -= 7200; o.look(); ok("put back while it is out: it stays, the time goes on", o.card != nil && o.secs == 605 && { o.run(1); return o.secs == 606 }())
}

// ---------- the first three times ----------
do {
  var times = 0, got: [Bool] = []
  for _ in 0..<5 { let m = Mac(times: times); m.on(YT); m.run(602); got.append(m.card!.offer); m.app = "com.apple.finder"; m.look(); m.app = "com.brave.Browser"; m.look(); m.run(3); got.append(m.card!.offer); times = m.core.times }   // each round is a new start of the app
  ok("Turn this off the first three times, over restarts, also when the card comes back", got == [true, true, true, true, true, true, false, false, false, false] && times == 5, "\(got) \(times)")
  let m = Mac(); var g2: [Bool] = []; m.on(YT); for _ in 0..<4 { m.run(600); g2.append(m.card!.offer); _ = m.yes() }
  ok("the same without a restart", g2 == [true, true, true, false], "\(g2)")
  let n = Mac(); n.on(YT); n.run(600); _ = n.yes(); n.on(NF); n.run(600); _ = n.yes(); n.on(YT); n.run(600); _ = n.yes(); n.on(NF); n.run(600)
  ok("for all sites together", n.core.times == 4 && n.card?.offer == false)
  let w = Mac(); w.shows = false; w.on(YT); w.run(700); ok("a card that waits for another card was not seen: not one of the three", w.card != nil && w.card!.offer && w.core.times == 0)
  ok("and cannot be answered", !w.yes())
}

// ---------- the free minutes ----------
do {
  let m = Mac(free: 300); m.on(YT); ok("five free minutes", m.run(700) == 300)
  m.core.setFree(1200); m.look(); ok("more minutes while it is out: it goes in", m.card == nil)
  ok("and comes when they are over, as a new one", m.run(700) == 500 && m.core.times == 2, "\(m.core.times)")
  m.core.forget(); m.look(); ok("switched off and on: from the start, the three times are kept", m.card == nil && m.run(1300) == 1200 && m.core.times == 3)
}

// ---------- what he has set today ----------
typealias P = SiteRulesPrefs
do {
  let red = P.carry(old: nil), off = P.carry(old: false), on = P.carry(old: true)
  ok("The developer, never touched: on, the new way", red.runs(.after, red: true) && !red.runs(.ask, red: true))
  ok("The developer, had changed something: on, the new way", on.runs(.after, red: true))
  ok("whoever turned it off keeps it off", !off.isOn(red: true) && !off.isOn(red: false))
  ok("one switch decides for a friend who never touched it", !red.isOn(red: false, friends: false) && red.isOn(red: false, friends: true) && !off.isOn(red: false, friends: true))
  ok("a friend who never touched it: as the switch says, and once chosen the new way", red.isOn(red: false) == P.friendsFromTheStart && { var p = red; p.take(["on": true]); return p.runs(.after, red: false) }())
  ok("a friend who had set up the question keeps the question", on.runs(.ask, red: false) && !on.runs(.after, red: false))
  ok("never both", [red, off, on].allSatisfy { p in [true, false].allSatisfy { r in !(p.runs(.ask, red: r) && p.runs(.after, red: r)) } })
  var p = red; p.take(["on": 1, "how": "never", "minutes": 7]); ok("odd words from the page change nothing", p == red)
  p.take(["how": "ask", "minutes": 20]); ok("real ones do", p.how == .ask && p.minutes == 20 && p.runs(.ask, red: true))
  p.times = 2; p.on = false
  let back = try! JSONDecoder().decode(P.self, from: JSONEncoder().encode(p)); ok("kept over a restart word for word", back == p)
}

// ---------- the words ----------
do {
  let w = SiteRulesWords.self
  ok("one minute, one second", w.spoken("YouTube", 61) == "You've been watching YouTube for 1 minute 1 second")
  ok("59 seconds to a whole minute", w.parts(659) == [.init(n: 10, unit: "minute"), .init(n: 59, unit: "second")] && w.parts(660) == [.init(n: 11, unit: "minute"), .init(n: 0, unit: "second")])
  ok("an hour and more", w.spoken("Netflix", 3725) == "You've been watching Netflix for 1 hour 2 minutes 5 seconds")
  ok("private mode: no name", w.spoken(nil, 600) == "You've been on this site for 10 minutes 0 seconds")
  ok("no dash anywhere in the words", [w.ack, w.turnOff, w.hint, w.offTitle, w.offLine, w.say("x"), w.say(nil)].allSatisfy { !$0.contains("\u{2014}") && !$0.contains("\u{2013}") })
}

// ---------- where it hangs ----------
do {
  typealias W = SiteRulesPlace
  let a = W.Screen(frame: CGRect(x: 0, y: 0, width: 1710, height: 1107), visible: CGRect(x: 0, y: 0, width: 1710, height: 1070), notch: CGRect(x: 755, y: 1070, width: 200, height: 37))
  let b = W.Screen(frame: CGRect(x: 1710, y: 0, width: 1920, height: 1080), visible: CGRect(x: 1710, y: 0, width: 1920, height: 1056), notch: nil)
  var bFull = b; bFull.visible = b.frame
  let isl = CGRect(x: 685, y: 1040, width: 340, height: 67)
  ok("he watches where the island is: out of the island", W.from(island: isl, islandNotch: 37, watching: a)! == (isl, 37))
  let o = W.from(island: isl, islandNotch: 37, watching: b)!
  ok("on the other screen: from the top of that one, in the middle, under its menu bar", o.rect.midX == b.frame.midX && o.rect.maxY == b.visible.maxY && o.clear == 0)
  ok("full screen on the other one: macOS shows nothing of ours there, so the island's screen", W.from(island: isl, islandNotch: 37, watching: bFull)! == (isl, 37))
  ok("the island is off: out of the notch", W.from(island: nil, islandNotch: 0, watching: a)! == (a.notch!, 37))
  ok("the island is off and there is no notch: from the top", W.from(island: nil, islandNotch: 0, watching: b)!.rect.maxY == b.visible.maxY)
  let size = CGSize(width: 540, height: 298), home = W.window(size: size, from: isl, screen: a.frame, pad: 40)
  ok("the window hangs from the island's top, in its middle", home.maxY == isl.maxY && home.midX == isl.midX)
  let low = W.window(size: size, from: CGRect(x: 1600, y: 20, width: 300, height: 30), screen: a.frame, pad: 40)
  ok("an island moved to a lower corner: the whole card is still on the screen", low.insetBy(dx: 40, dy: 0).maxX <= a.frame.maxX && low.minY + 80 >= a.frame.minY, "\(low)")
  ok("no screen at all: nowhere", W.from(island: nil, islandNotch: 0, watching: nil) == nil)
}

// ---------- many random days against a slow and simple reading of the rule ----------
/// The rule once more, as plainly as it can be said: write down every second, and look back over all of them each time.
struct Slow {
  var log: [(site: String?, quiet: Bool, film: Bool)] = [], yes: [String: Int] = [:]
  /// Seconds watched without ten minutes away in between, up to the end of the log.
  func watched(_ s: String, upTo end: Int) -> (secs: Int, start: Int) {
    var n = 0, miss = 0, start = end, i = end - 1
    while i >= 0 { if log[i].site == s && log[i].film { break }; if log[i].site == s { n += 1; miss = 0; start = i } else { miss += 1; if miss >= 600 { break } }; i -= 1 }
    return (n, start)
  }
  func card(free: Int) -> (String, Int)? {
    let n = log.count; guard n > 5, let s = log[n - 1].site, !log[max(0, n - 6)...].contains(where: { $0.quiet }) else { return nil }
    let w = watched(s, upTo: n), y = yes[s].map { $0 > w.start ? watched(s, upTo: $0).secs : 0 } ?? 0
    return w.secs - y >= free ? (s, w.secs) : nil
  }
}
struct Dice { var x: UInt64; mutating func next(_ n: Int) -> Int { x ^= x << 13; x ^= x >> 7; x ^= x << 17; return Int(x % UInt64(n)) } }
do {
  var wrong: [String] = [], cards = 0, compared = 0
  for day in 0..<60 {
    var d = Dice(x: UInt64(day + 1) &* 0x9E3779B97F4A7C15), slow = Slow(); let free = [120, 300, 600][d.next(3)], m = Mac(free: TimeInterval(free)); m.look()
    var left = 0, settled = 0
    for _ in 0..<5400 {
      if left == 0 {   // something new: which site, how long
        left = [3, 20, 90, 400, 700][d.next(5)] + d.next(40); settled = 0
        switch d.next(8) { case 0, 1, 2, 3: m.title = YT; case 4, 5: m.title = NF; default: m.title = SHOP }
        m.app = d.next(9) == 0 ? "org.whispersystems.signal-desktop" : d.next(9) == 0 ? "com.apple.finder" : "com.brave.Browser"
        m.call = d.next(12) == 0; m.watcher = d.next(20) == 0; m.gone = d.next(25) == 0
        m.look()   // the app looks at the moment something changes
      }
      left -= 1; settled += 1
      m.t += 1; m.look()
      let prot = m.app.contains("signal"), here = m.app == "com.brave.Browser" && !m.gone ? (m.title == YT ? "YouTube" : m.title == NF ? "Netflix" : nil) : nil
      slow.log.append((here, prot || m.call || m.watcher || m.gone, m.watcher))
      if settled > 6 {   // the few seconds after a change have rules of their own, checked one by one above
        compared += 1; let s = slow.card(free: free), c = m.card
        if s?.0 != c?.site || (c != nil && abs(Double(s!.1) - c!.seconds) > 0.01) { wrong.append("day \(day), second \(slow.log.count): slow \(s.map { "\($0)" } ?? "none"), quick \(c.map { "\($0)" } ?? "none")") }
      }
      if let c = m.card, d.next(80) == 0 { cards += 1; _ = m.yes(); slow.yes[c.site] = slow.log.count }
    }
  }
  ok("60 random days of 90 minutes, \(compared) seconds, \(cards) cards answered: the same as the slow way", wrong.isEmpty && cards > 100, wrong.prefix(4).joined(separator: "\n     "))
}
print("siterules-test: \(passed) passed, \(failed) failed")
exit(failed == 0 ? 0 : 1)
