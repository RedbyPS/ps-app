import Foundation
// Run: bash tests/screenrec-orb-test.sh. The recording orb and its panel (Sources/ScreenRecOrbCore.swift, Master 1.90). Pure values, a fake
// recorder that FAILS the test if anything but pause, resume or stop is called, a fake capture and fake permissions that fail on any
// start or request made from the orb. Nothing records, no permission is asked, no window opens, no sound plays.
setvbuf(stdout, nil, _IOLBF, 0)
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
let T0 = Date(timeIntervalSince1970: 1_765_700_000)
func at(_ s: Double) -> Date { T0.addingTimeInterval(s) }

// ---------- fakes ----------
/// The orb's recorder, with every OTHER door of SRController too: any of those is a failure.
final class StrictRecorder: SROrbRecorder {
  var snapshot = SRSnapshot()
  var calls: [String] = []
  var forbidden: [String] = []
  func pause() { calls.append("pause") }
  func resume() { calls.append("resume") }
  func stop(then: (() -> Void)?) { calls.append("stop"); then?() }
  // never reachable from the orb or the panel
  func start(meeting: String? = nil, tweak: ((SRSettings) -> SRSettings)? = nil) { forbidden.append("start") }
  func askScreen() { forbidden.append("askScreen") }
  func askMic() { forbidden.append("askMic") }
  func setEnabled(_ on: Bool) { forbidden.append("setEnabled") }
  func update(_ s: SRSettings) { forbidden.append("update") }
  func switchMic(_ uid: String?) { forbidden.append("switchMic") }
}
final class FailPerms: SRPermissionsAPI {
  var asked = 0
  func screen() -> SRPerm { .granted }
  func mic() -> SRPerm { .granted }
  func requestScreen() { asked += 1 }
  func requestMic(_ done: @escaping (Bool) -> Void) { asked += 1; done(true) }
}
final class CountCapture: SRCaptureAPI {
  var started = 0, stopped = 0, paused = 0, resumed = 0, mic = 0
  var holdStop = false, pendingStop: (() -> Void)?
  func start(_ plan: SRPlan, done: @escaping (Error?) -> Void) { started += 1; done(nil) }
  func pause() { paused += 1 }
  func resume() { resumed += 1 }
  func switchMic(_ uid: String?) { mic += 1 }
  func stop(done: @escaping () -> Void) { stopped += 1; if holdStop { pendingStop = done } else { done() } }
}

let allStates: [SRRunState] = [.off, .idle, .starting, .recording, .paused, .stopping]
func snap(_ s: SRRunState, started: Double? = 0, pausedAt: Double? = nil, pausedTotal: Double = 0) -> SRSnapshot {
  SRSnapshot(state: s, startedAt: started.map(at), pausedTotal: pausedTotal, pausedAt: pausedAt.map(at))
}
func input(_ s: SRSnapshot, now: Double = 724, count: Int? = nil, end: SROrbEnd? = nil, endAt: Double? = nil, priv: Bool = false, island: Bool = true, gate: Bool = true, calm: Bool = false) -> SROrbCore.Input {
  SROrbCore.Input(snap: s, count: count, end: end, endAt: endAt.map(at), now: at(now), privateOn: priv, islandShown: island, gateOpen: gate, reduceMotion: calm)
}

// ---------- every state ----------
let rec = SROrbCore.face(input(snap(.recording)))
ok("recording: red dot", rec?.glyph == .dot)
ok("recording: pulses", rec?.pulse == true)
ok("recording: the running time beside it", rec?.text == "12:04" && rec?.liveTimer == true)
ok("recording: VoiceOver says the time in words", rec?.label == "Recording, 12 minutes 4 seconds")
ok("recording: a button", rec?.tappable == true)
let pau = SROrbCore.face(input(snap(.paused, pausedAt: 724), now: 800))
ok("paused: a different glyph", pau?.glyph == .pause && pau?.glyph != rec?.glyph)
ok("paused: NOT pulsing", pau?.pulse == false)
ok("paused: the time stands still at the pause", pau?.text == "12:04")
ok("paused: the time dims", pau?.dimText == true)
ok("paused: VoiceOver says paused", pau?.label == "Recording paused at 12 minutes 4 seconds" && pau!.label.lowercased().contains("paused"))
for k in [3, 2, 1] {
  let c = SROrbCore.face(input(snap(.idle, started: nil), count: k))
  ok("count in \(k): the digit on the orb", c?.glyph == .count && c?.digit == k)
  ok("count in \(k): the existing words and VoiceOver", c?.text == SRWords.countIn && c?.label == "Recording starts in \(k)")
  ok("count in \(k): no pulse", c?.pulse == false)
}
let starting = SROrbCore.face(input(snap(.starting, started: nil)))
ok("starting: the dot at 0:00, still", starting?.glyph == .dot && starting?.text == "0:00" && starting?.pulse == false)
let saving = SROrbCore.face(input(snap(.stopping)))
ok("stopping: saving", saving?.glyph == .spin && saving?.text == "Saving" && saving?.label == "Saving the recording" && saving?.pulse == false)
ok("idle with no end: no orb", SROrbCore.face(input(snap(.idle, started: nil))) == nil)
ok("off: no orb", SROrbCore.face(input(snap(.off, started: nil))) == nil)
let saved = SROrbCore.face(input(snap(.idle, started: nil), now: 101, end: .saved, endAt: 100))
ok("saved: a tick and the existing word", saved?.glyph == .check && saved?.text == SRWords.savedTitle && saved?.label == "Recording saved")
ok("saved: not a button (the existing Saved card has Play and Show in Finder)", saved?.tappable == false)
ok("saved: gone after a few seconds", SROrbCore.face(input(snap(.idle, started: nil), now: 104, end: .saved, endAt: 100)) == nil)
let failed = SROrbCore.face(input(snap(.idle, started: nil), now: 101, end: .startFailed, endAt: 100))
ok("did not start: amber mark, existing title for VoiceOver", failed?.glyph == .alert && failed?.text == "Did not start" && failed?.label == SRWords.failTitle && failed?.tappable == false)
let stopped = SROrbCore.face(input(snap(.idle, started: nil), now: 101, end: .stopped, endAt: 100))
ok("writer stopped: amber mark, existing title", stopped?.glyph == .alert && stopped?.label == SRWords.stoppedTitle)
let disk = SROrbCore.face(input(snap(.off, started: nil), now: 101, end: .disk, endAt: 100))
ok("disk stop: amber mark, existing title", disk?.glyph == .alert && disk?.label == SRWords.diskTitle)
ok("a problem sign stays a little longer than saved", SROrbCore.endShowFor(.stopped) > SROrbCore.endShowFor(.saved))
ok("hint opens, then closes", SROrbCore.hint(rec!, panelOpen: false) == "Opens the recorder controls" && SROrbCore.hint(rec!, panelOpen: true) == "Closes the recorder controls")
ok("no hint on an end sign", SROrbCore.hint(saved!, panelOpen: false) == nil)

// ---------- spoken time ----------
ok("spoken: seconds", SROrbCore.spoken(4) == "4 seconds" && SROrbCore.spoken(1) == "1 second" && SROrbCore.spoken(0) == "0 seconds")
ok("spoken: minutes", SROrbCore.spoken(60) == "1 minute" && SROrbCore.spoken(724) == "12 minutes 4 seconds")
ok("spoken: hours", SROrbCore.spoken(3600) == "1 hour" && SROrbCore.spoken(3720) == "1 hour 2 minutes")

// ---------- private mode, the island, the gate, Reduce Motion ----------
for s in allStates {
  ok("private mode, \(s.rawValue): nothing", SROrbCore.face(input(snap(s), priv: true)) == nil)
  ok("island not shown, \(s.rawValue): nothing", SROrbCore.face(input(snap(s), island: false)) == nil)
  ok("gate closed, \(s.rawValue): nothing", SROrbCore.face(input(snap(s), gate: false)) == nil)
}
ok("private mode: no count in either", SROrbCore.face(input(snap(.idle, started: nil), count: 3, priv: true)) == nil)
ok("private mode: no end sign either", SROrbCore.face(input(snap(.idle, started: nil), now: 101, end: .saved, endAt: 100, priv: true)) == nil)
ok("Reduce Motion: no pulse", SROrbCore.face(input(snap(.recording), calm: true))?.pulse == false)
ok("Reduce Motion: still the same orb", SROrbCore.face(input(snap(.recording), calm: true))?.glyph == .dot)
ok("Reduce Motion and private mode: no count in at all (existing rule)", SRCountIn.seconds(privateOn: false, reduceMotion: true) == 0 && SRCountIn.seconds(privateOn: true, reduceMotion: false) == 0)
ok("private mode: the panel may not open", !SROrbCore.panelMayOpen(state: .recording, counting: false, privateOn: true, islandShown: true, gateOpen: true))
ok("private mode: an open panel folds", SROrbCore.mustClose(state: .recording, counting: false, privateOn: true, islandShown: true, gateOpen: true, protectedFront: false, islandOverProtected: true, locked: false) == .privateMode)

// ---------- the panel's buttons ----------
ok("recording: Pause, Stop and save", SROrbCore.actions(state: .recording, counting: false) == [.pause, .stop])
ok("paused: Resume, Stop and save", SROrbCore.actions(state: .paused, counting: false) == [.resume, .stop])
ok("count in: no buttons", SROrbCore.actions(state: .idle, counting: true).isEmpty)
for s: SRRunState in [.off, .idle, .starting, .stopping] { ok("\(s.rawValue): no buttons", SROrbCore.actions(state: s, counting: false).isEmpty) }
ok("only three actions exist at all", SROrbAction.allCases == [.pause, .resume, .stop])
ok("panel head words", SROrbCore.head(state: .recording, counting: false) == "Recording" && SROrbCore.head(state: .paused, counting: false) == "Paused"
   && SROrbCore.head(state: .stopping, counting: false) == "Saving" && SROrbCore.head(state: .idle, counting: true) == SRWords.countIn)
ok("mode: screen and audio, never webcam", SROrbCore.modeWord(.screenAndAudio) == "Screen and audio" && !SROrbCore.modeWord(.screenAndAudio).lowercased().contains("webcam"))
ok("mode: audio only", SROrbCore.modeWord(.audioOnly) == "Audio only")
ok("folder: the default when not known (c82aa29 has no saveFolderName)", SROrbCore.folderWord(nil) == "Saves to PS Recordings" && SROrbCore.folderWord("  ") == "Saves to PS Recordings")
ok("folder: the capture side's name when known", SROrbCore.folderWord("Client calls") == "Saves to Client calls")
ok("meeting: name or nothing", SROrbCore.meetingWord("Design review") == "Design review" && SROrbCore.meetingWord(" ") == nil && SROrbCore.meetingWord(nil) == nil)

// ---------- NO start path from the orb or the panel: a strict fake ----------
for s in allStates {
  for counting in [false, true] {
    let r = StrictRecorder(); r.snapshot = snap(s)
    // every tap, every button, whatever the state: the orb's whole surface
    _ = SROrbCore.tap(panelOpen: false, mayOpen: SROrbCore.panelMayOpen(state: s, counting: counting, privateOn: false, islandShown: true, gateOpen: true))
    _ = SROrbCore.tap(panelOpen: true, mayOpen: true)
    for a in SROrbAction.allCases { SROrbCore.run(a, on: r) }
    for a in SROrbCore.actions(state: s, counting: counting) { SROrbCore.run(a, on: r) }
    ok("\(s.rawValue)\(counting ? " counting" : ""): nothing but pause, resume, stop", r.forbidden.isEmpty && r.calls.allSatisfy { ["pause", "resume", "stop"].contains($0) })
  }
}
do {
  let r = StrictRecorder(); r.snapshot = snap(.recording)
  ok("pause only while recording", SROrbCore.run(.pause, on: r) && r.calls == ["pause"])
  ok("resume refused while recording", !SROrbCore.run(.resume, on: r) && r.calls == ["pause"])
  r.snapshot = snap(.paused, pausedAt: 10)
  ok("resume while paused", SROrbCore.run(.resume, on: r) && r.calls.last == "resume")
  ok("pause refused while paused", !SROrbCore.run(.pause, on: r))
  r.snapshot = snap(.idle, started: nil)
  ok("stop refused when nothing records", !SROrbCore.run(.stop, on: r) && !r.calls.contains("stop"))
  r.snapshot = snap(.paused, pausedAt: 10)
  var thenRan = false
  ok("stop while paused, with then", SROrbCore.run(.stop, on: r, then: { thenRan = true }) && r.calls.last == "stop" && thenRan)
}
// The real SRController behind the same surface: the take is started by the TEST (the meeting card or the question in real life), then
// only the orb's calls run. Nothing starts again, nothing is asked, no setting changes.
do {
  let cap = CountCapture(), perms = FailPerms()
  var st = SRSettings(); st.enabled = true
  let ctl = SRController(settings: st, featureOn: { true }, perms: perms, capture: cap)
  var clock = at(0); ctl.now = { clock }
  _ = ctl.start(meeting: "Design review")
  let before = (cap.started, perms.asked, ctl.settings.enabled, ctl.settings.mode, ctl.settings.micUID, ctl.settings.askMeetings)
  clock = at(30); SROrbCore.run(.pause, on: ctl)
  ok("real controller: pause through the orb", ctl.snapshot.state == .paused && cap.paused == 1)
  clock = at(40); SROrbCore.run(.resume, on: ctl)
  ok("real controller: resume through the orb", ctl.snapshot.state == .recording && cap.resumed == 1 && ctl.snapshot.pausedTotal == 10)
  for a in SROrbAction.allCases { SROrbCore.run(a, on: ctl) }
  ok("real controller: stop and save through the orb", ctl.snapshot.state == .idle && cap.stopped == 1)
  for a in SROrbAction.allCases { SROrbCore.run(a, on: ctl) }   // idle now: everything refused
  let after = (cap.started, perms.asked, ctl.settings.enabled, ctl.settings.mode, ctl.settings.micUID, ctl.settings.askMeetings)
  ok("real controller: the orb never started capture", after.0 == before.0 && cap.started == 1)
  ok("real controller: the orb never asked for a permission", after.1 == 0)
  ok("real controller: the orb never changed a setting", after.2 == before.2 && after.3 == before.3 && after.4 == before.4 && after.5 == before.5)
  ok("real controller: the orb never switched the mic", cap.mic == 0)
}

// ---------- opening and closing ----------
ok("tap opens when it may", SROrbCore.tap(panelOpen: false, mayOpen: true))
ok("tap does nothing when it may not", !SROrbCore.tap(panelOpen: false, mayOpen: false))
ok("a second tap closes", !SROrbCore.tap(panelOpen: true, mayOpen: true))
ok("the panel may open while counting in, starting, running or saving", [SRRunState.starting, .recording, .paused, .stopping].allSatisfy {
  SROrbCore.panelMayOpen(state: $0, counting: false, privateOn: false, islandShown: true, gateOpen: true) } && SROrbCore.panelMayOpen(state: .idle, counting: true, privateOn: false, islandShown: true, gateOpen: true))
ok("not after the take ended (the Saved card carries it)", !SROrbCore.panelMayOpen(state: .idle, counting: false, privateOn: false, islandShown: true, gateOpen: true))
ok("not with the island off or hidden", !SROrbCore.panelMayOpen(state: .recording, counting: false, privateOn: false, islandShown: false, gateOpen: true))
func mc(_ s: SRRunState = .recording, counting: Bool = false, priv: Bool = false, island: Bool = true, gate: Bool = true, prot: Bool = false, over: Bool = false, locked: Bool = false) -> SROrbCore.Close? {
  SROrbCore.mustClose(state: s, counting: counting, privateOn: priv, islandShown: island, gateOpen: gate, protectedFront: prot, islandOverProtected: over, locked: locked)
}
ok("stays open while recording", mc() == nil && mc(.paused) == nil && mc(.stopping) == nil && mc(.idle, counting: true) == nil)
ok("folds when the take ends", mc(.idle) == .takeEnded && mc(.off) == .takeEnded)
ok("folds when the island goes", mc(island: false) == .islandGone)
ok("folds when the gate closes", mc(gate: false) == .gateClosed)
ok("folds over 1Password or Signal where the island does not stay (the developer's build)", mc(prot: true, over: false) == .protectedFront)
ok("follows the island's own rule where it stays over them", mc(prot: true, over: true) == nil)
ok("folds on lock", mc(locked: true) == .locked)
ok("the panel never takes the keyboard (focus stays with the app that had it)", SROrbCore.panelTakesKeyboard == false)

// ---------- one control surface, one badge ----------
ok("opening the panel closes the old controls card", SROrbCore.open(.panel, current: .controlsCard) == (.panel, .controlsCard))
ok("opening the controls card closes the panel", SROrbCore.open(.controlsCard, current: .panel) == (.controlsCard, .panel))
ok("nothing to close when nothing is open", SROrbCore.open(.panel, current: .none).close == nil)
ok("one badge per take", SROrbCore.badges(face: rec) == 1 && SROrbCore.badges(face: nil) == 0)
for s in allStates {
  ok("never two badges, \(s.rawValue)", SROrbCore.badges(face: SROrbCore.face(input(snap(s)))) <= 1)
}
ok("island off: the Tab list Record button is the path", SROrbCore.path(islandShown: false, privateOn: false, recording: true) == .tabListRecordButton)
ok("island on: the orb is the path", SROrbCore.path(islandShown: true, privateOn: false, recording: true) == .orb)
ok("private mode: no path shows anything", SROrbCore.path(islandShown: true, privateOn: true, recording: true) == .none)

// ---------- where it sits ----------
let pillRow = CGRect(x: 75, y: 0, width: 330, height: 34)
let p = SROrbCore.place(row: pillRow, padding: 12, textW: 36)!
ok("pill: 24 like the docked Dynamic Orb", p.d == 24)
ok("pill: at the trailing end, 12 in", p.orb.maxX == pillRow.maxX - 12)
ok("pill: centred in the row", p.orb.midY == pillRow.midY)
ok("pill: the words to the orb's left", p.slot.minX == p.orb.minX - 6 - 36 && p.slot.maxX == p.orb.maxX)
ok("pill: the content gives way by the slot and a gap", p.trailingSpace == p.slot.width + 6)
let dynD = min(24, (pillRow.height * 0.75).rounded(.down)), dyn = CGRect(x: pillRow.minX + 12, y: pillRow.midY - dynD / 2, width: dynD, height: dynD)
ok("never on the docked Dynamic Orb (leading end)", SROrbCore.apart(dyn, p.slot))
ok("compact pill: 21", SROrbCore.place(row: CGRect(x: 0, y: 0, width: 270, height: 28), padding: 10, textW: 30)?.d == 21)
ok("notch body row: 22", SROrbCore.place(row: CGRect(x: 0, y: 32, width: 300, height: 30), padding: 12, textW: 30)?.d == 22)
ok("no row (slim or halo notch, menu bar): no place, the side capsule takes it", SROrbCore.place(row: CGRect(x: 0, y: 32, width: 300, height: 0), padding: 12, textW: 30) == nil)
ok("open island: orb only, no words", !SROrbCore.showsText(expanded: true) && SROrbCore.showsText(expanded: false))
ok("orb only: the slot is the orb", SROrbCore.place(row: pillRow, padding: 16, textW: 0)?.slot.width == 24)
// long titles: the time keeps its width, the title gives way
let long = SROrbCore.place(row: CGRect(x: 0, y: 0, width: 270, height: 28), padding: 10, textW: 40)!
ok("long title: the time keeps its whole width", long.textW == 40 && long.slot.width == 21 + 6 + 40)

// ---------- the panel's place ----------
let screen = CGRect(x: 0, y: 0, width: 1512, height: 982), shape = CGRect(x: 591, y: 940, width: 330, height: 34)
let h = SROrbCore.panelH(actions: 2, noteLines: 0)
let orbScr = CGRect(x: 885, y: 945, width: 24, height: 24)
let pf = SROrbCore.panelFrame(islandShape: shape, orb: orbScr, screen: screen, h: h)
ok("panel: under the island", pf.maxY == shape.minY - SROrbCore.panelGap)
ok("panel: its right edge just past the orb", pf.maxX == orbScr.maxX + 12)
ok("panel: grows from under the orb", SROrbCore.growFrom(panel: pf, orb: orbScr) > 0.8 && SROrbCore.growFrom(panel: pf, orb: orbScr) <= 1)
let edge = SROrbCore.panelFrame(islandShape: CGRect(x: 1180, y: 940, width: 330, height: 34), orb: CGRect(x: 1480, y: 945, width: 24, height: 24), screen: screen, h: h)
ok("panel: kept on the screen", edge.maxX <= screen.maxX - 8 && edge.minX >= screen.minX)
ok("panel: shorter with no buttons, taller with a folder note", SROrbCore.panelH(actions: 0, noteLines: 0) < h && SROrbCore.panelH(actions: 2, noteLines: 2) > h)

// ---------- the end sign ----------
var e = SROrbEnding()
e.moment(.saved(fileName: "x.mov"), now: at(100))
ok("a Saved moment: the tick", e.end == .saved && e.until == at(103.5))
e.moment(.controls(paused: false), now: at(101))
ok("the controls card is not an end", e.end == .saved && e.at == at(100))
e.state(.idle, counting: false)
ok("idle keeps the sign", e.end == .saved)
e.state(.idle, counting: true)
ok("a new count in clears it", e.end == nil && e.until == nil)
e.moment(.startFailed(why: "no"), now: at(5)); ok("did not start noted", e.end == .startFailed)
e.state(.recording, counting: false); ok("a new take clears it", e.end == nil)
e.moment(.diskStop(why: "full"), now: at(6)); ok("disk stop noted", e.end == .disk)
e.moment(.stopped(why: "drive"), now: at(7)); ok("writer stop noted", e.end == .stopped)

// ---------- the brain's moments reach the orb; the controls card steps aside ----------
do {
  let cap = CountCapture(), perms = FailPerms()
  var st = SRSettings(); st.enabled = true
  let ctl = SRController(settings: st, featureOn: { true }, perms: perms, capture: cap)
  let brain = SRIslandBrain(controller: ctl)
  var moments: [SRMoment] = []
  var retracted: [String] = []
  brain.onMoment = { moments.append($0) }
  brain.router.retract = { retracted.append($0) }
  ctl.onChange = { [weak brain] _ in brain?.recorderChanged() }
  _ = ctl.start(meeting: "Design review")
  brain.openControls()
  ok("the old controls card still opens (Option click, More controls)", brain.controlsOpen)
  brain.dropControls()
  ok("opening the panel takes the controls card down", !brain.controlsOpen && retracted.contains(SRCards.menuId))
  ok("the controls card still routes to the same controller", { brain.openControls(); _ = brain.answer(cardId: SRCards.menuId, action: "pause"); return ctl.snapshot.state == .paused }())
  ctl.stop()
  ok("a stop's Saved moment reaches the orb", moments.contains { if case .saved = $0 { return true }; return false })
  ok("the orb's hook never draws: the card still goes through the queue", brain.localQueue != nil)
  var priv = true
  brain.privateOn = { priv }
  moments = []
  _ = ctl.start(meeting: "Design review"); ctl.stop()
  ok("private mode: the moment is still noted (the orb shows nothing itself)", moments.count == 1)
  priv = false
  // the island menu's Stop recording and the panel's Stop and save are the same call
  _ = ctl.start(meeting: "Design review")
  let menu = StrictRecorder(); menu.snapshot = ctl.snapshot
  SROrbCore.run(.stop, on: menu)
  ok("Stop and save is the island menu's stop()", menu.calls == ["stop"])
  ctl.stop()
  ok("no permission was asked by any of it", perms.asked == 0)
}

// ---------- a moment in private mode never shows its sign later; the held card still comes out ----------
do {
  let cap = CountCapture(), perms = FailPerms()
  var st = SRSettings(); st.enabled = true
  let ctl = SRController(settings: st, featureOn: { true }, perms: perms, capture: cap)
  let brain = SRIslandBrain(controller: ctl)
  var priv = false, clock = at(0)
  var cards: [SRCard] = []
  var ending = SROrbEnding()
  brain.now = { clock }; ctl.now = { clock }; brain.localQueue?.now = { clock }; brain.router.now = { clock }
  brain.privateOn = { priv }
  brain.emit = { c, _ in cards.append(c) }
  brain.onMoment = { m in ending.moment(m, now: clock, privateOn: priv) }   // exactly as ScreenRecIsland.noteMoment
  ctl.onChange = { [weak brain] _ in brain?.recorderChanged() }
  _ = ctl.start(meeting: "Design review")
  priv = true; brain.privateChanged()
  clock = at(60); ctl.stop()
  ok("private mode: the Saved card is held, not shown", !cards.contains { $0.id == SRCards.savedId })
  ok("private mode: the orb noted no sign", ending.end == nil)
  clock = at(61); priv = false; brain.privateChanged()
  ok("private mode off: the held Saved card comes out as today", cards.contains { $0.id == SRCards.savedId })
  let f = SROrbCore.face(SROrbCore.Input(snap: ctl.snapshot, end: ending.end, endAt: ending.at, now: clock))
  ok("private mode off: no tick appears for the moment that came in private mode", f == nil)
  ok("the released card did not set a sign either (it is not a new moment)", ending.end == nil)
}

// ---------- words ----------
let words = SROrbWords.all + [SROrbWords.count(3), SROrbWords.recording("1 second"), SROrbWords.paused("1 second")]
ok("no dashes in any word", words.allSatisfy { !$0.contains("\u{2014}") && !$0.contains("\u{2013}") })
ok("no webcam anywhere", words.allSatisfy { !$0.lowercased().contains("webcam") })
ok("reused words stay the existing ones", SRWords.pause == "Pause" && SRWords.resume == "Resume" && SRWords.stop == "Stop and save" && SRWords.countIn == "Recording starts in")

print("\(n - bad) of \(n) passed")
exit(bad == 0 ? 0 : 1)
