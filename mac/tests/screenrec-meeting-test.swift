import Foundation
// Run: bash tests/screenrec-meeting-test.sh. Record Audio and Record Video beside Join (Master 1.90, Sources/ScreenRecMeetingCore.swift and the
// brain's beginMeetingStart). Fake capture, fake permissions, fake clock: nothing records, no permission is asked, no window, no sound.
setvbuf(stdout, nil, _IOLBF, 0)
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
let T0 = Date(timeIntervalSince1970: 1_797_242_400)   // fictional
func at(_ s: Double) -> Date { T0.addingTimeInterval(s) }
let nowMs = T0.timeIntervalSince1970 * 1000

final class FakePerms: SRPermissionsAPI {
  var asked = 0
  var scr: SRPerm = .granted, m: SRPerm = .granted
  func screen() -> SRPerm { scr }
  func mic() -> SRPerm { m }
  func requestScreen() { asked += 1 }
  func requestMic(_ done: @escaping (Bool) -> Void) { asked += 1; done(true) }
}
final class FakeCapture: SRCaptureAPI {
  var started = 0, stopped = 0
  var plans: [SRPlan] = []
  func start(_ plan: SRPlan, done: @escaping (Error?) -> Void) { started += 1; plans.append(plan); done(nil) }
  func pause() {}
  func resume() {}
  func switchMic(_ uid: String?) {}
  func stop(done: @escaping () -> Void) { stopped += 1; done() }
}
final class Box { var cards: [(SRCard, String?)] = []; var clock = T0; var priv = false; var reduce = false; var retracted: [String] = [] }
struct Rig { let cap: FakeCapture; let perms: FakePerms; let ctl: SRController; let brain: SRIslandBrain; let box: Box }
func rig(enabled: Bool = true, tweak: (inout SRSettings) -> Void = { _ in }) -> Rig {
  var s = SRSettings(); s.enabled = enabled; tweak(&s)
  let cap = FakeCapture(), perms = FakePerms(), b = Box()
  let ctl = SRController(settings: s, featureOn: { true }, perms: perms, capture: cap)
  let brain = SRIslandBrain(controller: ctl)
  brain.now = { b.clock }; ctl.now = { b.clock }
  brain.privateOn = { b.priv }; brain.reduceMotion = { b.reduce }
  brain.localQueue?.now = { b.clock }; brain.router.now = { b.clock }
  brain.emit = { c, snd in b.cards.append((c, snd)) }
  brain.router.retract = { id in b.retracted.append(id) }
  ctl.onChange = { [weak brain] _ in brain?.recorderChanged() }
  return Rig(cap: cap, perms: perms, ctl: ctl, brain: brain, box: b)
}

// A meeting in 12 minutes, 30 minutes long ("Weekly sync with Sam", fictional).
let sam = SRMeetingRef(id: "evt-sam-1", title: "Weekly sync with Sam", start: nowMs + 12 * 60_000, end: nowMs + 42 * 60_000)
func input(_ kind: SRMeetingKind = .audio, _ f: (inout SRMeetingStartIn) -> Void = { _ in }) -> SRMeetingStartIn {
  var i = SRMeetingStartIn()
  i.meeting = sam; i.nowMs = nowMs; i.kind = kind
  i.settings.enabled = true
  i.screenPerm = .granted; i.micPerm = .granted
  i.folder = SRFolderPlan(useDefault: false, reason: nil, noRoom: false)
  f(&i)
  return i
}
func d(_ i: SRMeetingStartIn) -> SRMeetingStartOut { SRMeetingStart.decide(i) }

// ---- 1. ignored where the buttons are hidden ----
ok("1: not in this build: ignored", d(input { $0.featureBuilt = false }) == .ignore)
ok("1: private mode: ignored", d(input { $0.privateOn = true }) == .ignore)
ok("1: 1Password or Signal in front: ignored", d(input { $0.protectedFront = true }) == .ignore)
ok("1: the meeting has ended: ignored", d(input { $0.nowMs = sam.end }) == .ignore)
ok("1: a meeting with no id: ignored", d(input { $0.meeting.id = "" }) == .ignore)
ok("1: a meeting on now (started, not ended) is not ignored", d(input { $0.nowMs = sam.start + 60_000 }) != .ignore)

// ---- 2. busy ----
for st in [SRRunState.starting, .recording, .paused, .stopping] {
  ok("2: \(st.rawValue): already busy, no second start", d(input { $0.state = st }) == .alreadyBusy(sameMeeting: false))
}
ok("2: a count in running: already busy", d(input { $0.countInPending = true }) == .alreadyBusy(sameMeeting: false))
ok("2: the same meeting's take: sameMeeting", d(input { $0.state = .recording; $0.meetingNameInFlight = sam.title }) == .alreadyBusy(sameMeeting: true))

// ---- 3 to 7 ----
ok("3: not opted in: needsOptIn", d(input { $0.gateOpen = false; $0.screenPerm = nil; $0.micPerm = nil; $0.folder = nil }) == .needsOptIn)
let nothing: (inout SRMeetingStartIn) -> Void = { $0.settings.micOn = false; $0.settings.computerSound = false }
ok("4: audio only with no mic and no computer sound: the existing words", d(input(.audio, nothing)) == .problem("Pick the mic or the computer sound to record."))
ok("5: video without screen permission", d(input(.video) { $0.screenPerm = .unknown }) == .needsPermission("screen"))
ok("5: audio without the mic permission", d(input(.audio) { $0.micPerm = .denied }) == .needsPermission("mic"))
ok("5: audio with the computer sound needs the screen permission (ScreenCaptureKit carries it)", d(input(.audio) { $0.screenPerm = .unknown }) == .needsPermission("screen"))
ok("5: audio only with the computer sound off needs NO screen permission", d(input(.audio) { $0.settings.computerSound = false; $0.screenPerm = .denied }) == .start(choice: .audioOnly, countIn: 3, folderNote: nil))
ok("6: no room even in the default folder", d(input { $0.folder = SRFolderPlan(useDefault: true, reason: .nearlyFull, noRoom: true) }) == .noRoom)
ok("7: audio starts as audio only, after the 3 second count in", d(input(.audio)) == .start(choice: .audioOnly, countIn: 3, folderNote: nil))
ok("7: video starts with the saved preset as screen and audio", d(input(.video) { $0.settings = SRPresets.apply(.sharp, to: $0.settings); $0.settings.mode = .audioOnly }) == .start(choice: .sharp, countIn: 3, folderNote: nil))
ok("7: Reduce Motion skips the count in", d(input { $0.reduceMotion = true }) == .start(choice: .audioOnly, countIn: 0, folderNote: nil))
ok("7: a missing folder falls back, with the existing words", d(input { $0.folder = SRFolderPlan(useDefault: true, reason: .missing, noRoom: false) }) == .start(choice: .audioOnly, countIn: 3, folderNote: SRFallbackReason.missing.words))

// ---- the order ----
ok("order: private mode before busy", d(input { $0.privateOn = true; $0.state = .recording }) == .ignore)
ok("order: busy before not opted in", d(input { $0.gateOpen = false; $0.countInPending = true }) == .alreadyBusy(sameMeeting: false))
ok("order: not opted in before nothing to record and permissions", d(input(.audio) { nothing(&$0); $0.gateOpen = false; $0.micPerm = .denied }) == .needsOptIn)
ok("order: nothing to record before permissions", d(input(.audio) { nothing(&$0); $0.micPerm = .denied; $0.screenPerm = .denied }) == .problem("Pick the mic or the computer sound to record."))
ok("order: screen before mic", d(input(.video) { $0.micPerm = .denied; $0.screenPerm = .denied }) == .needsPermission("screen"))
ok("order: permissions before no room", d(input { $0.micPerm = .denied; $0.folder = SRFolderPlan(useDefault: true, reason: nil, noRoom: true) }) == .needsPermission("mic"))
ok("order: an ended meeting is ignored even when not opted in", d(input { $0.gateOpen = false; $0.nowMs = sam.end + 1 }) == .ignore)

// ---- the buttons ----
ok("buttons: shown idle", SRMeetingStart.showButtons(input()))
ok("buttons: shown when not opted in (the click explains)", SRMeetingStart.showButtons(input { $0.gateOpen = false }))
ok("buttons: hidden in private mode", !SRMeetingStart.showButtons(input { $0.privateOn = true }))
ok("buttons: hidden over 1Password or Signal", !SRMeetingStart.showButtons(input { $0.protectedFront = true }))
ok("buttons: hidden once the meeting ended", !SRMeetingStart.showButtons(input { $0.nowMs = sam.end }))
ok("buttons: hidden when not in the build", !SRMeetingStart.showButtons(input { $0.featureBuilt = false }))
ok("buttons: hidden while counting in", !SRMeetingStart.showButtons(input { $0.countInPending = true }))
for st in [SRRunState.starting, .recording, .paused, .stopping] { ok("buttons: hidden while \(st.rawValue)", !SRMeetingStart.showButtons(input { $0.state = st })) }

// ---- the brain: one click, a double click, the count in ----
do {
  let r = rig()
  let key = SRMeetingKey.make(id: sam.id, startMs: sam.start)
  ok("click: the count in begins (3)", r.brain.beginMeetingStart(name: sam.title, key: key, choice: .audioOnly) == .countIn(3))
  ok("click: nothing starts before the count in ends", r.cap.started == 0 && r.ctl.snapshot.state == .idle)
  ok("click: the origin is the meeting card while counting in", r.brain.startOrigin == .meetingCard)
  ok("double click: the second is busy", r.brain.beginMeetingStart(name: sam.title, key: key, choice: .audioOnly) == .none)
  var i = input(); i.countInPending = r.brain.countInPending; i.state = r.ctl.snapshot.state; i.meetingNameInFlight = r.brain.meetingName
  ok("double click: decide says already busy for the same meeting", d(i) == .alreadyBusy(sameMeeting: true))
  ok("count in over: one start", r.brain.startAfterCountIn() == nil && r.cap.started == 1 && r.ctl.snapshot.state == .recording)
  ok("the file is named after the meeting, audio only", r.cap.plans.last?.fileName.hasSuffix("Weekly sync with Sam.m4a") == true && r.cap.plans.last?.mode == .audioOnly)
  ok("the origin stays the meeting card while recording", r.brain.startOrigin == .meetingCard)
  ok("the meeting name is the title (for the orb)", r.brain.meetingName == sam.title)
  ok("a third click while recording starts nothing", r.brain.beginMeetingStart(name: sam.title, key: key, choice: .audioOnly) == .none && r.cap.started == 1)
  r.ctl.stop()
  ok("after the stop: idle, origin cleared", r.ctl.snapshot.state == .idle && r.brain.startOrigin == nil)
  ok("no permission was ever asked", r.perms.asked == 0)
}
do {
  let r = rig(); r.box.reduce = true
  ok("Reduce Motion: no count in", r.brain.beginMeetingStart(name: sam.title, key: "x|1", choice: .audioOnly) == .countIn(0))
}
do {
  let r = rig(); r.box.priv = true
  ok("private mode: the brain's count in is 0 too (never reached: decide ignores)", r.brain.beginMeetingStart(name: sam.title, key: "x|1", choice: .audioOnly) == .countIn(0))
}

// ---- busy with another take ----
do {
  let r = rig()
  _ = r.ctl.start(meeting: "Other call")
  ok("another take from the page: recording", r.ctl.snapshot.state == .recording)
  ok("another take: its origin reads as the page", r.brain.startOrigin == .page)
  ok("another take: the meeting card starts nothing", r.brain.beginMeetingStart(name: sam.title, key: "x|1", choice: .audioOnly) == .none && r.cap.started == 1)
  var i = input(); i.state = r.ctl.snapshot.state; i.meetingNameInFlight = "Other call"
  ok("another take: decide says busy, not the same meeting", d(i) == .alreadyBusy(sameMeeting: false))
}

// ---- the same meeting's record question ----
let askStart = "2026-12-14T10:00:00Z"
let askStartMs = SRMeetingKey.date(askStart)!.timeIntervalSince1970 * 1000
do {
  let r = rig()
  let facts = SRMeetingFacts(calendarName: sam.title, calendarKey: sam.id + askStart, appWindows: [], micInUse: false)
  ok("the record question is asked for the meeting", r.brain.meetingTick(facts, privateAskPending: false) && r.brain.openAsk != nil)
  ok("its card is on screen", r.brain.router.isOpen(SRCards.askId))
  _ = r.brain.beginMeetingStart(name: sam.title, key: SRMeetingKey.make(id: sam.id, startMs: askStartMs), choice: .audioOnly)
  ok("the click closes the same meeting's question (answered yes)", r.brain.openAsk == nil && !r.brain.router.isOpen(SRCards.askId) && r.box.retracted == [SRCards.askId])
  ok("the question's closing is not a No and the count in is ours", r.brain.countInPending && r.brain.startOrigin == .meetingCard)
  _ = r.brain.startAfterCountIn(); r.ctl.stop()
  ok("not asked again for that meeting after the take", !r.brain.meetingTick(facts, privateAskPending: false))
}
do {
  let r = rig()
  let facts = SRMeetingFacts(calendarName: "Another call", calendarKey: "evt-other" + askStart, appWindows: [], micInUse: false)
  _ = r.brain.meetingTick(facts, privateAskPending: false)
  _ = r.brain.beginMeetingStart(name: sam.title, key: SRMeetingKey.make(id: sam.id, startMs: askStartMs), choice: .audioOnly)
  ok("another meeting's question is left alone", r.brain.openAsk != nil && r.box.retracted.isEmpty)
}
ok("key: the same id and start", SRMeetingKey.same(askKey: "cal:e1" + askStart, meetingKey: SRMeetingKey.make(id: "e1", startMs: askStartMs)))
ok("key: the same start written with an offset", SRMeetingKey.same(askKey: "cal:e12026-12-14T14:00:00+04:00", meetingKey: SRMeetingKey.make(id: "e1", startMs: askStartMs)))
ok("key: milliseconds in the start", SRMeetingKey.same(askKey: "cal:e12026-12-14T10:00:00.000Z", meetingKey: SRMeetingKey.make(id: "e1", startMs: askStartMs)))
ok("key: an id that starts the same is another meeting", !SRMeetingKey.same(askKey: "cal:e12" + askStart, meetingKey: SRMeetingKey.make(id: "e1", startMs: askStartMs)))
ok("key: another start of the same series is another meeting", !SRMeetingKey.same(askKey: "cal:e1" + "2026-12-21T10:00:00Z", meetingKey: SRMeetingKey.make(id: "e1", startMs: askStartMs)))
ok("key: an app question is never a calendar meeting", !SRMeetingKey.same(askKey: "app:Zoom", meetingKey: SRMeetingKey.make(id: "e1", startMs: askStartMs)))
ok("key: no id", !SRMeetingKey.same(askKey: "cal:" + askStart, meetingKey: SRMeetingKey.make(id: "", startMs: askStartMs)))
do {
  let r = rig()
  let facts = SRMeetingFacts(calendarName: sam.title, calendarKey: sam.id + askStart, appWindows: [], micInUse: false)
  _ = r.brain.meetingTick(facts, privateAskPending: false)
  _ = r.brain.answer(cardId: SRCards.askId, action: "yes")
  ok("the question's own Yes: origin ask", r.brain.startOrigin == .ask)
  _ = r.brain.startAfterCountIn()
  ok("the question's own Yes: origin ask while recording", r.brain.startOrigin == .ask)
}

// ---- video one shot never changes the saved mode or preset ----
do {
  let r = rig { $0 = SRPresets.apply(.tiny, to: $0); $0.mode = .audioOnly }
  let saved = r.ctl.settings
  let c = SRMeetingStart.choice(.video, saved)
  ok("video: the saved preset (Tiny) as screen and audio", c == .tiny)
  _ = r.brain.beginMeetingStart(name: sam.title, key: "x|1", choice: c); _ = r.brain.startAfterCountIn()
  ok("video: this take is screen and audio, a .mov", r.cap.plans.last?.mode == .screenAndAudio && r.cap.plans.last?.fileName.hasSuffix(".mov") == true)
  ok("video: the saved mode and preset are unchanged", r.ctl.settings == saved && r.ctl.settings.mode == .audioOnly)
  r.ctl.stop()
}
do {
  let r = rig { $0 = SRPresets.apply(.sharp, to: $0) }
  let saved = r.ctl.settings
  _ = r.brain.beginMeetingStart(name: sam.title, key: "x|1", choice: SRMeetingStart.choice(.audio, saved)); _ = r.brain.startAfterCountIn()
  ok("audio: this take is audio only, no video track", r.cap.plans.last?.mode == .audioOnly && r.cap.plans.last?.fileName.hasSuffix(".m4a") == true)
  ok("audio: the saved screen and audio mode and Sharp are unchanged", r.ctl.settings == saved && r.ctl.settings.mode == .screenAndAudio)
}
do {
  let r = rig { $0.computerSound = false }
  r.perms.scr = .denied
  _ = r.brain.beginMeetingStart(name: sam.title, key: "x|1", choice: .audioOnly)
  ok("audio only, computer sound off, no screen permission: it records", r.brain.startAfterCountIn() == nil && r.cap.started == 1)
}

// ---- a refused start shows the existing card ----
do {
  let r = rig()
  _ = r.brain.beginMeetingStart(name: sam.title, key: "x|1", choice: .calls)
  r.perms.scr = .denied   // taken away during the count in
  ok("refused at the start: permission", r.brain.startAfterCountIn() == .permission("screen") && r.cap.started == 0)
  ok("refused at the start: the existing Recording did not start card", r.box.cards.last?.0.id == SRCards.failId && r.box.cards.last?.0.title == SRWords.failTitle)
  ok("refused at the start: no origin left behind", r.brain.startOrigin == nil)
}

// ---- the gate closes during the count in ----
do {
  let r = rig()
  _ = r.brain.beginMeetingStart(name: sam.title, key: "x|1", choice: .audioOnly)
  r.ctl.setEnabled(false); r.brain.gateChanged()
  ok("gate closed during the count in: cancelled", !r.brain.countInPending && r.brain.startOrigin == nil)
  ok("gate closed during the count in: nothing starts", r.brain.startAfterCountIn() == .off && r.cap.started == 0)
}
do {
  let r = rig(enabled: false)
  ok("not opted in: the brain never begins", r.brain.beginMeetingStart(name: sam.title, key: "x|1", choice: .audioOnly) == .none && !r.brain.countInPending)
}
do {
  let r = rig()
  _ = r.brain.beginMeetingStart(name: sam.title, key: "x|1", choice: .audioOnly)
  r.box.priv = true; r.brain.privateChanged()
  ok("private mode on during the count in: cancelled, nothing starts", r.brain.startAfterCountIn() == .off && r.cap.started == 0)
}

// ---- cards ----
let outs: [SRMeetingStartOut] = [.needsOptIn, .needsPermission("screen"), .needsPermission("mic"), .problem("Pick the mic or the computer sound to record."), .noRoom,
                                 .start(choice: .audioOnly, countIn: 3, folderNote: SRFallbackReason.missing.words)]
for o in outs {
  guard let c = SRMeetingCards.card(o) else { ok("card for \(o)", false); continue }
  ok("card \(c.id): ours, routed by the existing sr: prefix", SRMeetingCards.owns(c.id) && c.id.hasPrefix("sr:"))
  ok("card \(c.id): fits Toast.showCard", c.id.count <= 40 && c.title.count <= 160 && (c.sub ?? "").count <= 200 && (c.body ?? "").count <= 600 && c.actions.count <= 3
     && c.actions.allSatisfy { $0.id.count <= 20 && $0.label.count <= 24 && !$0.label.isEmpty })
  ok("card \(c.id): the long words are in the body, not the one line sub", c.sub == nil && c.body != nil)
}
ok("card: not opted in", SRMeetingCards.card(.needsOptIn)?.title == "Recording is off" && SRMeetingCards.card(.needsOptIn)?.actions.map { $0.label } == ["Open recording settings"])
ok("card: permission uses the existing words and title", SRMeetingCards.card(.needsPermission("mic"))?.body == SRRefusal.permission("mic").words && SRMeetingCards.card(.needsPermission("mic"))?.title == SRWords.failTitle)
ok("card: permission opens the right pane", SRMeetingCards.card(.needsPermission("mic"))?.actions.first?.id == "privacy-mic" && SRMeetingCards.card(.needsPermission("screen"))?.actions.first?.id == "privacy-screen")
ok("card: no room uses the existing words", SRMeetingCards.card(.noRoom)?.body == SRRefusal.noRoom.words)
ok("card: the folder fallback is not sticky", SRMeetingCards.card(.start(choice: .audioOnly, countIn: 3, folderNote: "x"))?.sticky == false)
ok("card: no card for a plain start, busy or ignore", SRMeetingCards.card(.start(choice: .audioOnly, countIn: 3, folderNote: nil)) == nil && SRMeetingCards.card(.alreadyBusy(sameMeeting: true)) == nil && SRMeetingCards.card(.ignore) == nil)
ok("card: the recorder's own ids are not ours", !SRMeetingCards.owns(SRCards.askId) && !SRMeetingCards.owns(SRCards.failId) && !SRMeetingCards.owns(SRCards.menuId))
ok("act: settings, privacy panes, OK", SRMeetingCards.act("settings") == .openSettings && SRMeetingCards.act("privacy-mic") == .privacy("mic") && SRMeetingCards.act("privacy-screen") == .privacy("screen") && SRMeetingCards.act("ok") == .none && SRMeetingCards.act("chip") == .none)
ok("settings open the Screen recording group through the existing opener", SRMeetingCards.settingsJS == "(window.__psOpenSettings && window.__psOpenSettings('screenrec'))")
do {
  let r = rig()
  r.brain.router.submit(SRMeetingCards.card(.needsOptIn)!, sound: nil)
  ok("our card goes through the recorder's router and queue", r.brain.router.isOpen(SRMeetingCards.offId) && r.box.cards.last?.0.id == SRMeetingCards.offId)
  r.brain.router.answered(SRMeetingCards.offId)
  ok("answered: the queue moves on", !r.brain.router.isOpen(SRMeetingCards.offId))
  r.brain.router.submit(SRMeetingCards.card(.noRoom)!, sound: nil); r.brain.cardGone(SRMeetingCards.roomId)
  ok("closed with the x: finished, nothing else changes", !r.brain.router.isOpen(SRMeetingCards.roomId) && !r.brain.countInPending)
}

// ---- the Saves to line ----
let okF = SRFolderState(exists: true, writable: true, freeBytes: 100_000_000_000)
ok("folder: none chosen", SRMeetingFolder.line(folderName: nil, custom: nil, fallback: okF, needed: 1).text == "Saves to PS Recordings")
ok("folder: chosen, not read yet (never a guess)", SRMeetingFolder.line(folderName: "Client calls", custom: nil, fallback: okF, needed: 1) == ("Saves to Client calls", false))
ok("folder: chosen and fine", SRMeetingFolder.line(folderName: "Client calls", custom: okF, fallback: okF, needed: 1) == ("Saves to Client calls", false))
ok("folder: chosen and missing", SRMeetingFolder.line(folderName: "Client calls", custom: SRFolderState(exists: false, writable: false, freeBytes: 0), fallback: okF, needed: 1) == ("Folder not found. Saves to PS Recordings", true))
ok("folder: not writable", SRMeetingFolder.line(folderName: "X", custom: SRFolderState(exists: true, writable: false, freeBytes: 9), fallback: okF, needed: 1).text == "Folder cannot be used. Saves to PS Recordings")
ok("folder: nearly full", SRMeetingFolder.line(folderName: "X", custom: SRFolderState(exists: true, writable: true, freeBytes: 0), fallback: okF, needed: 1).text == "Folder nearly full. Saves to PS Recordings")

// ---- words and layout ----
ok("words: the labels", SRMeetingWords.label(.audio) == "Record Audio" && SRMeetingWords.label(.video) == "Record Video")
ok("words: the accessibility labels", SRMeetingWords.axLabel(.audio) == "Record audio of this meeting" && SRMeetingWords.axLabel(.video) == "Record video of this meeting")
ok("words: no dashes of any kind", SRMeetingWords.all.allSatisfy { !$0.contains("-") && !$0.contains("\u{2013}") && !$0.contains("\u{2014}") })
ok("words: the opt in names the real Settings place", SRMeetingWords.offBody.contains("Screen recording") && SRMeetingWords.offBody.contains("Record sales meetings and client calls"))
ok("layout: hidden heights are today's (row 38, opened meeting 62)", SRMeetingLayout.rowH(record: false) == 38 && SRMeetingLayout.bigH(record: false) == 62)
ok("layout: shown heights (row 68, opened meeting 122)", SRMeetingLayout.rowH(record: true) == 68 && SRMeetingLayout.bigH(record: true) == 122)

print("\(n - bad) of \(n) pass")
exit(bad == 0 ? 0 : 1)
