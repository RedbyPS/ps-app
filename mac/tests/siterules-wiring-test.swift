import Foundation

// The website rules as the app joins them: the app's own engine and the card's own steps on a made up Mac. Made up are the app in front, the
// titles, the clock, the microphone, the screen sharing, the island's queue, the keyboard and where the choices are kept. No window opens.
var passed = 0, failed = 0
func ok(_ n: String, _ c: Bool, _ why: @autoclosure () -> String = "") { if c { passed += 1; print("ok - \(n)") } else { failed += 1; print("FAIL - \(n) \(why())") } }

final class World {
  // what is there
  var t: TimeInterval = 9000, app = "com.brave.Browser", title: String? = "Rain sounds for focus - YouTube - Brave"
  var watcher = false, sharing = false, mic = false, rec = false, gone = false, shut = false, late = false, dropped = 0, onTitle: () -> Void = {}, red = true, sites = ["YouTube", "Netflix"]
  // what was asked and kept
  var titleReads: [String] = [], sharingAsked = 0, saved: Data?
  // the card's side
  var flow = SiteRulesFlow(), queued = false, islandFree = true, out = false, keys = false, seconds = -1, answers: [String] = [], bye = false, left = 0
  lazy var engine: SiteRulesEngine = make(SiteRulesPrefs.carry(old: nil))
  func make(_ p: SiteRulesPrefs) -> SiteRulesEngine {
    let e = SiteRulesEngine(prefs: p, eyes: .init(title: { [unowned self] _ in titleReads.append(app); onTitle(); return title }, watcher: { [unowned self] in watcher },
                                                  sharing: { [unowned self] in sharingAsked += 1; return sharing }, now: { [unowned self] in t }, shut: { [unowned self] in shut }, late: { [unowned self] in late }),
                            sites: { [unowned self] in sites }, red: { [unowned self] in red }, save: { [unowned self] p in saved = try? JSONEncoder().encode(p) })
    e.onCard = { [unowned self, unowned e] c, _ in
      guard SiteRulesFlow.counts(card: c != nil, protected: shut, about: e.pid, front: 7) else { dropped += 1; return }   // as SiteRules.swift passes it on
      if let c { seconds = Int(c.seconds) }; run(flow.on(.card(c))) }
    return e
  }
  /// The app was closed and opened: only what was kept is left.
  func restart(old: Bool? = nil) { flow = SiteRulesFlow(); out = false; queued = false; keys = false; bye = false; engine = make(saved.flatMap { try? JSONDecoder().decode(SiteRulesPrefs.self, from: $0) } ?? .carry(old: old)) }
  var seen: SiteRulesEngine.Seen { .init(app: app, pid: 7, call: mic, recording: rec, gone: gone, typing: keys) }
  /// As SiteRules.swift: at once when another app comes to the front, then each second while a browser is there.
  func look() { engine.look(seen) }
  func run(_ s: Int) { for _ in 0..<s { t += 1; if engine.watches(app) { engine.tick(seen) } } }
  func front(_ id: String) { app = id; look() }
  func does(_ e: SiteRulesFlow.Event) { run(flow.on(e)) }
  func run(_ fx: [SiteRulesFlow.Effect]) {
    for f in fx { switch f {
      case .queue: queued = true; if islandFree { does(.turn) }
      case .leaveQueue: queued = false; left += 1
      case .open: out = true
      case .cameOut(let s): engine.cameOut(s)
      case .takeKeys: keys = true
      case .giveKeys: keys = false
      case .answer(let typed, let site): answers.append(site); engine.answer(typed, site)
      case .turnOff: bye = true; engine.turnOff()
      case .close, .drop: out = false; bye = false; queued = false
    } }
  }
  func yes() { does(.press); for i in 1...3 { does(.type(String("yes".prefix(i)))) }; does(.enter) }
}

// ---------- the whole way ----------
do {
  let w = World(); w.look(); w.run(599)
  ok("nothing for ten minutes", !w.out && !w.queued)
  w.run(3); ok("ten minutes and two seconds: out, with the true time", w.out && w.seconds == 602, "\(w.seconds)")
  ok("the keyboard is the browser's until he presses the button", !w.keys)
  w.does(.type("hello")); w.does(.enter); ok("keys before that go nowhere here", w.flow.step == .ask && w.out)
  w.does(.press); ok("I acknowledge: now it has the keyboard", w.keys && w.flow.step == .typing(""))
  w.does(.type("no")); w.does(.enter); ok("no: nothing happens, no scolding", w.out && w.keys && w.answers.isEmpty)
  w.does(.type("Yes. ")); w.does(.enter); ok("yes: in, the keyboard back, the rule knows", !w.out && !w.keys && w.answers == ["YouTube"])
  w.run(590); ok("quiet again", !w.out); w.run(20); ok("and ten minutes later again", w.out && w.seconds >= 1202, "\(w.seconds)")
}
do {
  let w = World(); w.look(); w.run(605); w.does(.press); w.front("com.apple.finder")
  ok("he leaves while he types: in, the keyboard not left behind", !w.out && !w.keys && w.answers.isEmpty)
  w.run(30); w.front("com.brave.Browser"); w.run(3); ok("back: out again, at the button, not in the box", w.out && w.flow.step == .ask && !w.keys)
  w.does(.press); w.does(.lostKeys); ok("a click beside it: the box is a button again", w.out && w.flow.step == .ask)
  w.does(.press); w.does(.esc); ok("Esc in the box: the keyboard goes back, the card stays", w.out && !w.keys && w.flow.step == .ask)
  w.does(.esc); ok("Esc does not send it away", w.out)
}
do {   // another card is out
  let w = World(); w.islandFree = false; w.look(); w.run(605)
  ok("another card is out: it waits, and that is not one of the three", w.queued && !w.out && w.saved == nil)
  w.front("com.apple.finder"); ok("he leaves meanwhile: it does not come for nothing", !w.queued && w.left == 1)
  w.front("com.brave.Browser"); w.run(5); ok("back: it waits again", w.queued && !w.out); w.does(.turn); ok("its turn: out", w.out && w.seconds >= 600)
  let v = World(); v.islandFree = false; v.look(); v.run(605); v.does(.hide); v.does(.turn); ok("a turn that comes too late lets the island go", !v.out && v.left == 2)
}

// ---------- Turn this off ----------
do {
  let w = World(); w.look(); w.run(605); ok("the first time it can be turned off there", w.flow.offer)
  w.does(.off); ok("off: it says so once and is kept", w.bye && w.out && !w.engine.running && w.saved != nil)
  w.run(3); ok("the rule's silence does not cut the last sentence off", w.out); w.does(.byeOver); ok("then in", !w.out)
  w.run(3000); ok("off is off", !w.out); w.restart(); w.look(); w.run(3000); ok("also after a restart", !w.out)
  w.engine.change(["on": true]); w.look(); w.run(590); ok("on again in Settings: free minutes first", !w.out); w.run(15); ok("then the card", w.out)
}
do {
  let w = World(); var got: [Bool] = []
  for _ in 0..<5 { w.look(); w.run(605); got.append(w.flow.offer); w.front("com.apple.finder"); w.front("com.brave.Browser"); w.run(3); got.append(w.flow.offer); w.restart() }
  ok("three times, over restarts of the app", got == [true, true, true, true, true, true, false, false, false, false], "\(got)")
  w.look(); w.run(605); w.does(.off); ok("later the button is not there and a stray press does nothing", w.engine.running && !w.bye)
}

// ---------- never ----------
func never(_ name: String, _ set: (World, Bool) -> Void) {
  let w = World(); set(w, true); w.look(); w.run(2000); ok("\(name): never", !w.out && !w.queued)
  set(w, false); w.look(); w.run(1); ok("\(name): over, not in the first second", !w.out); w.run(9); ok("\(name): a moment later", w.out)
  set(w, true); w.look(); w.run(6); ok("\(name): begins while it is out: in", !w.out)
}
never("the microphone of a call") { $0.mic = $1 }
never("a meeting in the calendar") { $0.engine.setMeeting($1) }
never("Master records") { $0.rec = $1 }
never("the screen is shared") { $0.sharing = $1 }
do {
  let w = World(); w.watcher = true; w.look(); w.run(2000); ok("Watcher mode: never", !w.out && !w.queued)
  w.watcher = false; w.look(); w.run(590); ok("Watcher mode: over, the film does not count", !w.out); w.run(20); ok("Watcher mode: ten minutes after it", w.out)
  w.watcher = true; w.look(); w.run(6); ok("Watcher mode: begins while it is out: in", !w.out)
}
do {
  let w = World(); w.look(); w.run(605); let r = w.titleReads.count
  for id in ["org.whispersystems.signal-desktop", "com.1password.1password", "com.agilebits.onepassword7"] {
    w.front(id); w.run(20); ok("\(id): in, and not one title read", !w.out && w.titleReads.count == r); w.app = "com.brave.Browser"
  }
  ok("no title was ever read with one of them in front", w.titleReads.allSatisfy { $0 == "com.brave.Browser" })
  let v = World(); v.look(); v.run(605); v.gone = true; v.look(); let n = v.titleReads.count; v.run(20); ok("asleep or locked: in, nothing read", !v.out && v.titleReads.count == n)
  let z = World(); z.app = "us.zoom.xos"; z.look(); ok("no title of another app is read", z.titleReads.isEmpty)
}
do {
  let w = World(); w.look(); w.run(500); ok("the screen sharing is not asked for before it matters", w.sharingAsked == 0); w.run(160); ok("then at most every five seconds", w.sharingAsked > 0 && w.sharingAsked <= 14, "\(w.sharingAsked)")
  let v = World(); v.title = "Maple Street Bakery - Brave"; v.look(); v.titleReads = []; v.run(100); ok("on other pages it looks every other second", v.titleReads.count == 50, "\(v.titleReads.count)")
  v.title = "Meet - abc defg hij - Brave"; v.look(); v.run(700); ok("a Meet tab is a call, not a site", !v.out)
  let u = World(); u.look(); u.run(605); u.title = "Meet - abc defg hij - Brave"; u.run(60); ok("a call in another tab: in", !u.out); u.title = "Rain sounds for focus - YouTube - Brave"
  u.run(3); ok("back from the call: not at once", !u.out); u.run(4); ok("a moment later", u.out)
  let g = World(); g.title = "How to use Google Meet - YouTube - Brave"; g.look(); g.run(605); ok("a video about Google Meet is a video", g.out)
}

// ---------- the choices ----------
do {
  let w = World(); w.saved = nil; w.restart(old: false); w.look(); w.run(3000); ok("Are you sure was off: stays off", !w.out && !w.engine.running && !w.engine.prefs.runs(.ask, red: true))
  let f = World(); f.red = false; f.restart(); f.look(); f.run(3000); ok("a friend who never touched it: on from the start (2.00)", f.out && f.engine.json()["on"] as? Bool == true)
  f.engine.change(["on": true]); f.look(); f.run(605); ok("then it works for them too", f.out)
  let g = World(); g.red = false; g.restart(old: true); ok("a friend with the question keeps the question", g.engine.prefs.runs(.ask, red: false) && !g.engine.running && g.engine.json()["how"] as? String == "ask")
  let h = World(); h.look(); h.run(605); h.engine.change(["how": "ask"]); ok("the other way chosen while it is out: in", !h.out && h.engine.prefs.runs(.ask, red: true)); h.run(3000); ok("never both", !h.out)
  let q = World(); q.look(); q.run(590); q.engine.change(["on": false]); q.engine.change(["on": true]); q.look(); q.run(590)
  ok("off and on again in one breath: free minutes from the start", !q.out); q.run(15); ok("then the card, with the new time", q.out && q.seconds < 620, "\(q.seconds)")
  let m = World(); m.engine.change(["minutes": 5]); m.look(); m.run(305); ok("five free minutes", m.out && m.seconds == 305); m.yes(); m.restart(); ok("kept over a restart", m.engine.prefs.minutes == 5 && m.engine.json()["minutes"] as? Int == 5)
  let k = World(); k.engine.change(["minutes": 7, "on": "yes"]); ok("a value nobody offers is not kept", k.saved == nil && k.engine.prefs.minutes == 10)
  let s = World(); s.look(); s.run(605); s.sites = ["Netflix"]; s.run(3); ok("YouTube taken off the list: in", !s.out)
}
do {   // what is kept and what is not
  let w = World(); w.look(); w.run(605); w.yes(); let text = w.saved.flatMap { String(data: $0, encoding: .utf8) } ?? ""
  ok("what is kept: the choices and how often it came, no title, no site, no time", !text.isEmpty && !text.contains("YouTube") && !text.contains("Rain") && !text.lowercased().contains("second"), text)
}

// ---------- the app's own lines ----------
let root = CommandLine.arguments[1]
// ---------- the reader's findings of 24 December: a slow browser, and 1Password or Signal in that very moment ----------
do {
  let w = World(); w.look(); w.run(605); let r = w.titleReads.count
  w.shut = true; w.look(); ok("an old look worked off while Signal is in front: no title is read, the card goes", w.titleReads.count == r && !w.out)
  w.shut = false; w.run(12); ok("Signal gone again: it comes back", w.out)
  w.onTitle = { w.shut = true }; w.look(); ok("Signal came while the browser answered: that look brings no card", !w.out); w.onTitle = {}
}
do {
  let w = World(); w.look(); w.run(605); w.does(.press); w.title = nil; w.run(20)
  ok("while he types yes the browser may say no name: the card and the keyboard stay", w.out && w.keys && w.flow.step == .typing(""))
  w.title = "Maple Street Bakery - Brave"; w.run(3); ok("another page still takes it away", !w.out && !w.keys)
  let v = World(); v.look(); v.run(605); v.title = nil; v.run(5); ok("without the box no name means gone, as before", !v.out)
}
do {   // a browser that answers too late says nothing, neither yes nor no
  let w = World(); w.look(); w.run(605); w.title = nil; w.late = true; w.run(3); ok("no answer for some seconds: the card stays", w.out)
  w.run(6); ok("no answer for long: it goes", !w.out)
  let x = World(); x.look(); x.run(605); x.title = nil; x.run(1); x.late = true; x.run(12); ok("it said there is no title, and then nothing: the old site does not come back", !x.out)
  let v = World(); var n = 0; v.look(); v.onTitle = { n += 1; let x = n % 3 == 0; v.late = x; v.title = x ? nil : "Rain sounds for focus - YouTube - Brave" }; v.run(599); ok("every third answer too late: ten minutes stay ten minutes", !v.out); v.run(6); ok("and the card comes", v.out && v.seconds >= 600 && v.seconds <= 606, "\(v.seconds)")
  let before = v.left; v.run(300); ok("and stays out", v.out && v.left == before)
  let u = World(); u.look(); u.run(605); u.title = nil; u.look(); u.does(.press); u.run(20); ok("a look without a title just before he presses: the box keeps the keyboard", u.out && u.keys)
}
do {
  typealias F = SiteRulesFlow
  ok("a card counts only for the app it was about, and never with 1Password or Signal in front", F.counts(card: true, protected: false, about: 7, front: 7) && !F.counts(card: true, protected: true, about: 7, front: 7) && !F.counts(card: true, protected: false, about: 7, front: 9))
  ok("no card always counts", F.counts(card: false, protected: true, about: 7, front: 9))
  ok("the three keys of yes on a Russian and a Georgian keyboard", ["нуы", "НУЫ", "ყეს", " нуы."].allSatisfy(SiteRulesWords.isYes) && !SiteRulesWords.isYes("да") && !SiteRulesWords.isYes("нет"))
}

func src(_ f: String) -> String { (try? String(contentsOfFile: root + "/Sources/" + f, encoding: .utf8)) ?? "" }
func code(_ s: String) -> String { s.split(separator: "\n", omittingEmptySubsequences: false).map { l in l.range(of: "// ").map { String(l[..<$0.lowerBound]) } ?? String(l) }.joined(separator: "\n") }
let glue = code(src("SiteRules.swift")), engine = code(src("SiteRulesEngine.swift")), ays = src("AreYouSure.swift"), app = src("main.swift"), isl = src("Island.swift")
func comes(_ a: String, before b: String) -> Bool { guard let x = app.range(of: a), let y = app.range(of: b) else { return false }; return x.lowerBound < y.lowerBound }
ok("the switch: nothing starts, no message is taken and Settings hears nothing without it", glue.contains("guard SiteRules.built, engine == nil") && glue.contains("func handle(_ msg: [String: Any]) {\n    guard SiteRules.built else { return }") && glue.contains("SiteRules.built && !shown.isEmpty ?"))
ok("Are you sure asks the rules only when they are there", ays.contains("private var runs: Bool { rule?() ?? prefs.on }") && !ays.contains("guard prefs.on") && glue.components(separatedBy: "AreYouSure.shared.obey {").count == 2)
ok("main.swift: started after Are you sure, told of meetings, Settings, the owner and protected apps", comes("AreYouSure.shared.start(", before: "SiteRules.shared.start()")
   && ["SiteRules.shared.setMeeting(", "SiteRules.shared.handle(msg)", "SiteRules.shared.ownerChanged()", "SiteRules.shared.protectedChanged()", "d[\"siteRules\"] = s", "SiteRulesCard.shared.escape()"].allSatisfy { app.components(separatedBy: $0).count == 2 })
ok("the island stays still under it and takes it along", isl.contains("|| SiteRulesCard.shared.isOpen ||") && isl.contains("SiteRulesCard.shared.follow()"))
ok("it grows out of an island at rest, through the one queue, and lets the queue go", glue.contains("Island.shared.settle()") && glue.contains("IslandQueue.shared.enqueue(") && glue.contains("private func drop() {") && glue.contains("IslandQueue.shared.finish(openId)\n  }\n}"))
ok("the card never takes the keyboard by itself: only takeKeys makes it key", glue.components(separatedBy: "makeKey").count == 2 && glue.components(separatedBy: "keyable = true").count == 2 && !glue.contains("NSApp.activate"))
ok("sleep, the lock and protected apps take it away at once", glue.contains("if on { SiteRulesCard.shared.hideNow() }") && glue.contains("if Protected.front { SiteRulesCard.shared.hideNow() }") && ["willSleepNotification", "screensDidSleepNotification", "screenIsLocked"].allSatisfy(glue.contains))
ok("a late card is asked about the app in front and about 1Password and Signal", glue.contains("guard SiteRulesFlow.counts(card: card != nil, protected: Protected.front || Protected.closure.value, about: about, front: NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0) else { return }") && glue.contains("let about = e.pid; DispatchQueue.main.async"))
ok("the app says when a browser was late, and the card knows whom it is about", glue.contains("self?.late = t.late; return t.title }") && glue.contains("late: { [weak self] in self?.late == true })") && glue.contains("setTime(c.seconds, at); self.about = about }"))
ok("in another browser the look decides, in any other app the card goes", glue.contains("guard about != 0, app?.processIdentifier != about, !AreYouSure.isBrowser(app?.bundleIdentifier) else { return }"))
ok("1Password or Signal in front takes the older question off the screen at once, and no second question goes to the browser", app.contains("      AreYouSure.shared.protectedChanged()") && ays.contains("panel?.orderOut(nil); dim?.orderOut(nil)\n    q.async { self.check() }") && ays.contains("if Protected.closure.value { return (nil, false) }"))
ok("another app in front: the card goes in at once", glue.contains("SiteRulesCard.shared.frontChanged(); self?.look()") && glue.contains("about = 0; run(flow.on(.card(nil))); sync()"))
ok("the keyboard is given back after yes, and the rule is heard again", glue.contains("case .giveKeys: giveKeys()") && glue.contains("DispatchQueue.main.async { then(); self.publish(); self.look() }"))
ok("the engine is told that he is typing", glue.contains("typing: SiteRulesCard.shared.isTyping)"))
ok("a box without the keyboard is noticed after a third of a second", glue.contains("    after(0.3) { [weak self] in"))
ok("a card that is closing goes at once too", glue.contains("func hideNow() { run(flow.on(.hide)); if win != nil { drop() } }"))
ok("the engine asks about them itself, before and after the title", glue.contains("shut: { Protected.closure.value }") && engine.components(separatedBy: "eyes.shut()").count == 3)
ok("the box takes the keyboard never over them, and hands it to none of them", glue.contains("guard let p = win, !Protected.front else { run(flow.on(.lostKeys)); return }") && glue.contains("!Protected.matches(app),") && glue.contains("p.keyable = false\n    guard had else { return }\n    p.resignKey()"))
ok("a click beside the box and a box without the keyboard are noticed", glue.contains("func windowDidResignKey(") && glue.contains("p.delegate = self") && glue.contains("self.isTyping, !p.isKeyWindow else { return }"))
ok("after a yes it listens again, and a card that waits can leave the queue", glue.contains("func answered() { deaf = false }") && glue.contains("case .leaveQueue: IslandQueue.shared.finish(turnId)"))
ok("a browser that does not answer is waited for a second, not six, and late is not the same as no title", ays.contains("AXUIElementSetMessagingTimeout(w as! AXUIElement, 1)") && ays.contains("AXUIElementSetMessagingTimeout(app, 1)") && ays.components(separatedBy: "== .cannotComplete").count == 3)
ok("Are you sure never comes over them either", ays.contains("if testDir == nil, Protected.closure.value {") && ays.contains("testDir != nil || !Protected.front else { return }"))
ok("no key is watched and no sound is made", !glue.contains("addGlobalMonitor") && !glue.contains("addLocalMonitor") && !["Sfx", "NSSound", "BigIslandSound", "AVAudio"].contains(where: glue.contains))
ok("no title or site in a log, nothing sent anywhere", !glue.contains("masterLog") && !engine.contains("masterLog") && !["URLSession", "sendToMain", "getaddrinfo", "CFHost", "NWConnection"].contains { glue.contains($0) || engine.contains($0) })
ok("over a full screen app it is put on screen anew, as the island is", glue.contains("if Island.shared.fullScreenNow != full {") && glue.contains("p.collectionBehavior = IslandPlace.spaces"))
ok("after his yes nothing the rule said before counts", glue.contains("guard !deaf else { return }") && glue.contains("{ SiteRulesCard.shared.answered() }"))
ok("titles are asked off the main thread only", glue.contains("q.async { [weak self] in\n      e.look(s)") && glue.contains("self.q.async { e.tick(s); DispatchQueue.main.async { self.ticking = false } }") && glue.contains("!self.ticking else { return }") && !glue.contains("q.sync"))
print("siterules-wiring-test: \(passed) passed, \(failed) failed")
exit(failed == 0 ? 0 : 1)
