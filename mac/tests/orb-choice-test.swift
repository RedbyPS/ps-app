// Run: bash tests/orb-choice-test.sh
// The Dynamic Orb's one time 1.90 choice (Sources/OrbChoiceCore.swift). Pure values only: no window, no defaults, no sound.
import Foundation

var pass = 0, fail = 0
func ok(_ name: String, _ cond: Bool) { if cond { pass += 1 } else { fail += 1; print("FAIL \(name)") } }
typealias C = OrbChoiceCore

// ---- version boundaries (the Nebula start scene's own rule) ----
ok("1.90 Nebula", C.applies(masterVersionName: "V1.90 · Nebula"))
ok("1.90 with no name", C.applies(masterVersionName: "V1.90"))
ok("1.90 friend's build", C.applies(masterVersionName: "V1.90 by Jan"))
ok("1.89 never", !C.applies(masterVersionName: "V1.89 · Stardust"))
ok("1.91 never, even named Nebula", !C.applies(masterVersionName: "V1.91 · Nebula"))
ok("2.00 never", !C.applies(masterVersionName: "V2.00 · Nebula") && !C.applies(masterVersionName: "V2.00"))
ok("1.9 and 1.900 are not 1.90", !C.applies(masterVersionName: "V1.9") && !C.applies(masterVersionName: "V1.900"))
ok("missing version: never on its own", !C.applies(masterVersionName: "") && !C.applies(masterVersionName: "Master"))
ok("missing version: the Nebula name decides, as at startup", C.applies(masterVersionName: "Master · Nebula")
   == CakeCore.isNebula(releaseName: "Nebula", version: ""))
for n in ["V1.89 · Stardust", "V1.90 · Nebula", "V1.91 · Nebula", "V2.00", "", "V1.90 by Jan"] {
  ok("same rule as CakeCore.isNebula for \(n)", C.applies(masterVersionName: n) == CakeCore.isNebula(releaseName: CakeCore.headline(n), version: HatchCore.versionText(n)))
}

// ---- a model Mac: the stored switch (nil: never set, read as on), the record, what was written ----
struct Mac {
  var stored: Bool?
  var rec: [String: Any]?
  var name = "V1.90 · Nebula"
  var setEnabledCalls: [Bool] = []
  var cards = 0
  var on: Bool { stored ?? true }
  /// OrbitFeed.setEnabled: stores only on a change.
  mutating func setEnabled(_ v: Bool) { setEnabledCalls.append(v); if v != on { stored = v } }
  /// OrbChoice.start, with `cut` stopping it right after the switch went on (before pending was written).
  mutating func launch(test: Bool = false, cut: Bool = false, now: Double = 1) {
    let r = C.decode(rec)
    switch C.launch(applies: C.applies(masterVersionName: name), testCopy: test, record: r, storedOn: on) {
    case .nothing: break
    case .settle(let a): if let d = C.answered(r, a, now: now) { rec = C.encode(d) }
    case .turnOnThenAsk(let t):
      let prior = on
      if t { setEnabled(true) }
      if cut { return }
      rec = C.encode(C.pending(prior: prior, now: now)); cards += 1
    case .ask: cards += 1
    }
  }
  mutating func answer(_ a: C.Answer, now: Double = 2) {
    guard let d = C.answered(C.decode(rec), a, now: now) else { return }
    rec = C.encode(d)
    if let v = C.switchTo(a) { setEnabled(v) }
  }
  mutating func settings(_ v: Bool) {
    let before = on
    setEnabled(v)
    guard v != before, let a = C.settingsAnswer(on: v, record: C.decode(rec), ownWrite: false), let d = C.answered(C.decode(rec), a, now: 3) else { return }
    rec = C.encode(d)
  }
  var state: C.State? { C.decode(rec)?.state }
  var answer: C.Answer? { C.decode(rec)?.answer }
}

// clean install, prior on, prior off
var clean = Mac(stored: nil); clean.launch()
ok("clean install: nothing written to the switch (already on), pending, one card", clean.setEnabledCalls.isEmpty && clean.on && clean.state == .pending && clean.cards == 1)
ok("clean install: prior recorded as on", C.decode(clean.rec)?.prior == true)
var wasOn = Mac(stored: true); wasOn.launch()
ok("prior on: no write, pending, card", wasOn.setEnabledCalls.isEmpty && wasOn.on && wasOn.state == .pending && wasOn.cards == 1)
var wasOff = Mac(stored: false); wasOff.launch()
ok("prior off: turned on once through setEnabled, pending, card", wasOff.setEnabledCalls == [true] && wasOff.on && wasOff.state == .pending && wasOff.cards == 1)
ok("prior off: prior recorded as off", C.decode(wasOff.rec)?.prior == false)

// repeated launches while pending
for _ in 0..<5 { wasOff.launch() }
ok("repeated 1.90 launches while pending: never turned on again, the card again each time", wasOff.setEnabledCalls == [true] && wasOff.cards == 6 && wasOff.state == .pending)
// switched off some other way while pending: settled, never turned on again
var other = Mac(stored: false); other.launch(); other.stored = false
other.launch()
ok("pending and found off: settled, no card, never re-enabled", other.state == .done && other.answer == .foundOff && other.cards == 1 && !other.on && other.setEnabledCalls == [true])
for _ in 0..<3 { other.launch() }
ok("found off: later launches do nothing", other.cards == 1 && !other.on && other.setEnabledCalls == [true])
// interrupted between turning on and writing pending
var cut = Mac(stored: false); cut.launch(cut: true)
ok("interrupted after turning on: no record yet, switch on", cut.rec == nil && cut.on)
cut.launch()
ok("next launch: nothing turned on again (already on), pending now", cut.setEnabledCalls == [true] && cut.state == .pending && cut.cards == 1)

// explicit Off
var off = Mac(stored: true); off.launch(); off.answer(.off)
ok("Turn it off: done, the ordinary Off", off.state == .done && off.answer == .off && off.setEnabledCalls == [false] && !off.on)
for _ in 0..<4 { off.launch() }
ok("Turn it off: stays off over later launches, no card", !off.on && off.cards == 1 && off.setEnabledCalls == [false])
var keep = Mac(stored: false); keep.launch(); keep.answer(.keep)
ok("Keep it on: done, nothing written to the switch", keep.state == .done && keep.on && keep.setEnabledCalls == [true])
var esc = Mac(stored: true); esc.launch(); esc.answer(.esc)
ok("Escape: done, left on", esc.state == .done && esc.answer == .esc && esc.on && esc.setEnabledCalls.isEmpty)
esc.answer(.off)
ok("a done record is never answered again", esc.answer == .esc && esc.on)
ok("switchTo: only Off writes", C.switchTo(.off) == false && C.switchTo(.keep) == nil && C.switchTo(.esc) == nil && C.switchTo(.settingsOff) == nil)

// a Settings toggle while pending is the answer
var set = Mac(stored: true); set.launch(); set.settings(false)
ok("Settings off while pending: the answer, off stays", set.state == .done && set.answer == .settingsOff && !set.on)
set.launch(); set.launch()
ok("Settings off: never turned on again, no card", !set.on && set.cards == 1)
var setOn = Mac(stored: false); setOn.launch(); setOn.settings(false); setOn.settings(true)
ok("Settings off then on: the first change answered it, on stays", setOn.state == .done && setOn.answer == .settingsOff && setOn.on)
ok("settingsAnswer: the choice's own write is not an answer", C.settingsAnswer(on: true, record: C.pending(prior: false, now: 0), ownWrite: true) == nil)
ok("settingsAnswer: nothing pending, nothing", C.settingsAnswer(on: false, record: nil, ownWrite: false) == nil
   && C.settingsAnswer(on: false, record: C.Record(state: .done, prior: true, answer: .keep, at: 0), ownWrite: false) == nil)
ok("settingsAnswer: on and off", C.settingsAnswer(on: true, record: C.pending(prior: true, now: 0), ownWrite: false) == .settingsOn
   && C.settingsAnswer(on: false, record: C.pending(prior: true, now: 0), ownWrite: false) == .settingsOff)

// other versions and test copies never touch anything
for n in ["V1.89 · Stardust", "V1.91 · Nebula", "V2.00", ""] {
  var m = Mac(stored: false, rec: nil, name: n); m.launch()
  ok("\(n.isEmpty ? "missing version" : n): nothing written, no card", m.rec == nil && m.setEnabledCalls.isEmpty && m.cards == 0 && !m.on)
}
var later = Mac(stored: false); later.launch(); later.name = "V1.91 · Nebula"; let saved = later.rec as NSDictionary?
later.launch()
ok("1.91 after a pending 1.90: record untouched, no card, never turned on again", (later.rec as NSDictionary?) == saved && later.cards == 1 && later.setEnabledCalls == [true])
var t = Mac(stored: false); t.launch(test: true)
ok("test copy: nothing at all", t.rec == nil && t.setEnabledCalls.isEmpty && t.cards == 0)

// the record
let p = C.pending(prior: false, now: 5)
ok("record round trip (pending)", C.decode(C.encode(p)) == p)
let d = C.Record(state: .done, prior: true, answer: .off, at: 7)
ok("record round trip (done)", C.decode(C.encode(d)) == d)
ok("record carries its version", C.encode(d)["v"] as? String == "1.90" && C.key == "orbit.choice.1.90")
ok("unreadable record is none", C.decode(nil) == nil && C.decode("x") == nil && C.decode(["state": "odd"]) == nil && C.decode(["state": "done"]) == nil)

// blocked presentation: waits, still pending
let free = C.Gate()
ok("nothing in the way: shows", C.blocked(free) == nil)
let gates: [(String, C.Gate)] = [
  ("1Password or Signal in front", C.Gate(protectedFront: true)), ("locked", C.Gate(locked: true)), ("private mode", C.Gate(privateOn: true)),
  ("Sleep mode or Sentry mode", C.Gate(sleepOrSentry: true)), ("Do Not Disturb", C.Gate(dnd: true)), ("a full screen app", C.Gate(fullScreen: true)),
  ("the start scene", C.Gate(startScene: true)), ("an update", C.Gate(updating: true)), ("another island card", C.Gate(stageBusy: true)),
  ("just launched", C.Gate(sinceLaunch: 1))]
for (why, g) in gates { ok("waits: \(why)", C.blocked(g) == why) }
ok("protected apps come first", C.blocked(C.Gate(protectedFront: true, locked: true, dnd: true, stageBusy: true)) == "1Password or Signal in front")
ok("retry: 2 s, or the rest of the launch settle", C.retry(C.Gate(locked: true)) == 2 && abs(C.retry(C.Gate(sinceLaunch: 1)) - 2) < 1e-9 && C.retry(C.Gate(sinceLaunch: 2.95)) >= 0.05)
var blockedMac = Mac(stored: false); blockedMac.launch()
ok("blocked presentation keeps it pending (a later launch asks again, never turns on again)", blockedMac.state == .pending)
blockedMac.launch()
ok("asked again after being held", blockedMac.cards == 2 && blockedMac.setEnabledCalls == [true])

// the words (drafts): pinned, no long dashes
let words = [C.title, C.body(app: "Master"), C.keep, C.off]
ok("words pinned", words == ["The Dynamic Orb is on", "Master 1.90 turned on the Dynamic Orb. Keep it on, or turn it off? You can change this any time in Settings.", "Keep it on", "Turn it off"])
ok("no em or en dashes", !words.joined().contains("\u{2014}") && !words.joined().contains("\u{2013}"))
ok("a friend's app name", C.body(app: "Jan's Master").hasPrefix("Jan's Master 1.90 turned on"))

// ---- Gate 2 round 2, finding 6: no diagnostic for 1Password or Signal (an injected log sink, the same type OrbChoice uses) ----
func run(_ looks: [C.Gate]) -> [String] {
  var lines: [String] = []
  var d = C.Diagnostics(log: { lines.append($0) })
  for g in looks { d.look(g) }
  return lines
}
let prot = C.Gate(protectedFront: true), lockedG = C.Gate(locked: true), dndG = C.Gate(dnd: true), clear = C.Gate()
ok("protected in front: nothing written", run([prot, prot, prot]).isEmpty)
ok("protected with other reasons too: nothing written", run([C.Gate(protectedFront: true, locked: true, dnd: true, stageBusy: true)]).isEmpty)
ok("other waits keep their one line each", run([lockedG, lockedG, dndG, clear]) == ["Master orb choice: waiting (locked)", "Master orb choice: waiting (Do Not Disturb)"])
ok("locked, then protected, then locked again: the line is not written again when they leave", run([lockedG, prot, prot, lockedG]) == ["Master orb choice: waiting (locked)"])
ok("waiting, then protected, then free: nothing at the protected moments", run([dndG, prot, clear]) == ["Master orb choice: waiting (Do Not Disturb)"])
// Every gate alone and in pairs, in sequences with protected periods put in anywhere: the lines are exactly those of the
// same sequence without them (so no line, and no line's timing, marks when 1Password or Signal was used).
let singles: [C.Gate] = [clear, lockedG, C.Gate(privateOn: true), C.Gate(sleepOrSentry: true), dndG, C.Gate(fullScreen: true),
                         C.Gate(startScene: true), C.Gate(updating: true), C.Gate(stageBusy: true), C.Gate(sinceLaunch: 1)]
var seqs = 0, same = 0, mention = 0
for a in singles { for b in singles { for c in singles {
  let base = [a, b, c]
  for mask in 1..<16 {
    var withP: [C.Gate] = []
    for (k, g) in base.enumerated() { if mask & (1 << k) != 0 { withP.append(prot); var pg = g; pg.protectedFront = true; withP.append(pg) }; withP.append(g) }
    if mask & 8 != 0 { withP.append(prot) }
    let l = run(withP)
    seqs += 1
    if l == run(base) { same += 1 }
    if l.contains(where: { $0.contains("1Password") || $0.contains("Signal") || $0.lowercased().contains("protected") }) { mention += 1 }
  }
}}}
ok("\(seqs) sequences: protected periods anywhere never change the lines", same == seqs && seqs == 15000)
ok("no line ever names 1Password, Signal or a protected app", mention == 0)

print("orb-choice: \(pass) passed, \(fail) failed")
exit(fail == 0 ? 0 : 1)
