import Foundation
// Run: bash tests/audio-editor-gate-test.sh. Gate 2 round 2 finding 7: the audio editor never comes on screen in private mode or with a
// protected app in front, in either build profile, also when the file's inspection finishes late (AudioEditEngine.swift AEOpener, the
// one way AudioEditorPanel.swift's AudioEditHub presents). Pure values: the inspection and the main queue are run by hand here, no file,
// no window, no sound.
setvbuf(stdout, nil, _IOLBF, 0)
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }

let take = URL(fileURLWithPath: "/nowhere/2026-12-15 Design review.m4a")
let info = AEMediaInfo(duration: 40, tracks: [AETrackInfo(channels: 1, sampleRate: 48_000, bitsPerSecond: 64_000)])
final class World {
  var privateOn = false, protectedFront = false
  var background: [() -> Void] = [], main: [() -> Void] = []
  var presented: [AEMediaInfo?] = []
  var readable = true
  let o = AEOpener()
  init() {
    o.privateOn = { [unowned self] in self.privateOn }
    o.protectedFront = { [unowned self] in self.protectedFront }
    o.inspect = { [unowned self] _ in self.readable ? info : nil }
    o.background = { [unowned self] f in self.background.append(f) }
    o.main = { [unowned self] f in self.main.append(f) }
  }
  /// The hub's open, as AudioEditorPanel.swift has it: no open at all while the gate is closed, else through the opener.
  func open(quiet: Bool = true) {
    guard o.gateOpen else { return }
    o.open(take, quietIfUnreadable: quiet) { [unowned self] i in self.presented.append(i) }
  }
  /// The inspection finishes (late), then the main queue runs its answer.
  func inspected() { let b = background; background = []; b.forEach { $0() } }
  func mainRuns() { let m = main; main = []; m.forEach { $0() } }
  /// What main.swift's Protected.onChange and the PrivateHold watcher do.
  func change(privateOn p: Bool? = nil, protectedFront f: Bool? = nil) {
    if let p { privateOn = p }; if let f { protectedFront = f }
    o.gateChanged()
  }
}

for (profile, rules) in [("The developer's build", BuildRules.table["red"]!), ("the shared build", BuildRules.table["public"]!)] {
  // the island's own rule differs between the two builds; the editor's must not
  ok("\(profile): the island over a protected app is \(rules.islandOverProtected ? "allowed" : "not allowed") (the island's rule, unchanged)",
     IslandRules.show(protectedFront: true, rules: rules) == rules.islandOverProtected)
  ok("\(profile): never opens by itself over a protected app", !AEOpen.auto(audioOnly: true, fileMatches: true, deliberate: true, privateOn: false, protectedFront: true))

  var w = World(); w.protectedFront = true
  w.open(); w.inspected(); w.mainRuns()
  ok("\(profile): a protected app in front: nothing is even inspected, nothing drawn", w.presented.isEmpty)

  w = World()
  w.open()
  ok("\(profile): gate open: the file is being inspected off the main thread", w.background.count == 1 && w.presented.isEmpty)
  w.change(protectedFront: true)
  w.inspected(); w.mainRuns()
  ok("\(profile): a protected app came to the front while the file was inspected: not drawn when the inspection finishes late", w.presented.isEmpty)

  w = World(); w.open(); w.inspected()
  w.protectedFront = true             // no notice yet: the answer is already waiting on the main queue
  w.mainRuns()
  ok("\(profile): asked again at the very moment it would be drawn (protected app in front): not drawn", w.presented.isEmpty)

  w = World(); w.open()
  w.change(protectedFront: true); w.change(protectedFront: false)
  w.inspected(); w.mainRuns()
  ok("\(profile): the gate closed and opened again during the inspection: that presentation stays cancelled", w.presented.isEmpty)

  w = World(); w.open()
  w.change(privateOn: true)
  w.inspected(); w.mainRuns()
  ok("\(profile): private mode came on during the inspection: not drawn", w.presented.isEmpty)

  w = World(); w.open(); w.inspected(); w.privateOn = true; w.mainRuns()
  ok("\(profile): private mode on at the moment it would be drawn: not drawn", w.presented.isEmpty)

  w = World(); w.privateOn = true; w.open(quiet: false); w.inspected(); w.mainRuns()
  ok("\(profile): the Saved card's Edit or the menu in private mode: nothing", w.presented.isEmpty)
  w.change(privateOn: false); w.protectedFront = true; w.open(quiet: false); w.inspected(); w.mainRuns()
  ok("\(profile): the Saved card's Edit or the menu with a protected app in front: nothing", w.presented.isEmpty)

  var brought = 0
  w = World(); w.protectedFront = true; w.o.front { brought += 1 }
  w.protectedFront = false; w.privateOn = true; w.o.front { brought += 1 }
  ok("\(profile): an editor already open is not brought to the front over a protected app or in private mode", brought == 0)
  w.privateOn = false; w.o.front { brought += 1 }
  ok("\(profile): and is brought to the front when the gate is open", brought == 1)

  w = World(); w.open(); w.inspected(); w.mainRuns()
  ok("\(profile): gate open throughout: drawn once, with the file's details", w.presented.count == 1 && w.presented[0] == info)
}

var w = World(); w.readable = false; w.open(quiet: true); w.inspected(); w.mainRuns()
ok("an unreadable take after a stop: quiet, nothing drawn", w.presented.isEmpty)
w = World(); w.readable = false; w.open(quiet: false); w.inspected(); w.mainRuns()
ok("an unreadable take from Edit: the editor says so (drawn with no details)", w.presented.count == 1 && w.presented[0] == nil)
w = World(); w.open(); w.open(); w.inspected(); w.mainRuns()
ok("two opens while inspecting: only the newest is drawn", w.presented.count == 1)

// ---------- Gate 2 round 3 finding 8: the gate closing hides an editor being drawn or already drawn, keeping its edits ----------
// The hub's answer as AudioEditorPanel.swift has it: the window is made, AEOpener.hideShown is set to its hide(), and show() gets
// mayReveal bound to this presentation's ticket. The window here does what AudioEditorWindow does with those (the .sh checks those
// lines): show orders the panel in at alpha 0 and starts the island's morph, the morph's end asks mayReveal before the content shows,
// hide() orders out the panel and the morph (the morph cancelled) and stops playing, front() brings it back. The gate closes the way
// the production observers do it (the PrivateHold watcher and Protected.onChange call AudioEditHub.gateChanged, which calls
// AEOpener.gateChanged).
final class Edits { var cuts = [3.0, 7.5] }
final class FakeEditorWindow {
  let model = Edits()
  var onScreen = false, morphing = false, contentShown = false, hides = 0
  private var mayReveal: () -> Bool = { false }
  func show(fromIsland: Bool, mayReveal: @escaping () -> Bool) { self.mayReveal = mayReveal; onScreen = true; morphing = fromIsland; contentShown = !fromIsland }
  func morphEnds() { guard morphing, mayReveal() else { morphing = false; return }; morphing = false; contentShown = true }
  func hide() { hides += 1; onScreen = false; morphing = false; contentShown = false }
  func front() { onScreen = true; contentShown = true }
}
final class Hub {
  let w = World()
  var editor: FakeEditorWindow?
  func open(fromIsland: Bool = true) {
    guard w.o.gateOpen else { return }
    w.o.open(take, quietIfUnreadable: true) { [unowned self] _ in
      let e = FakeEditorWindow()
      self.editor = e
      self.w.o.hideShown = { [weak e] in e?.hide() }
      let t = self.w.o.current
      e.show(fromIsland: fromIsland, mayReveal: { [unowned self] in self.w.o.mayReveal(t) })
    }
    w.inspected(); w.mainRuns()
  }
}
do {
  let h = Hub(); h.open()
  let e = h.editor!
  ok("the island's morph has started, the content not yet shown", e.onScreen && e.morphing && !e.contentShown)
  h.w.change(privateOn: true)                     // private mode starts during the 0.45 s morph
  ok("private mode starting mid morph: the panel and the morph go at once", e.hides == 1 && !e.onScreen && !e.morphing)
  e.morphEnds()
  ok("the morph's end reveals nothing (the presentation is no longer current)", !e.contentShown && !e.onScreen)
  h.w.change(privateOn: false); e.morphEnds()
  ok("private mode off again: still nothing revealed by the old morph", !e.contentShown && !e.onScreen)
  h.w.o.front { e.front() }
  ok("Edit or the menu brings the same editor back, its edits kept", e.onScreen && e.contentShown && e.model.cuts == [3.0, 7.5] && h.editor === e)
}
do {
  let h = Hub(); h.open(); let e = h.editor!; e.morphEnds()
  ok("gate open throughout: the morph reveals the editor", e.contentShown)
  h.w.change(privateOn: true)
  ok("private mode starting while the editor is open: hidden at once, edits kept", !e.onScreen && !e.contentShown && e.hides == 1 && e.model.cuts == [3.0, 7.5])
  h.w.o.front { e.front() }
  ok("and not brought back while private mode is on", !e.onScreen)
  h.w.change(privateOn: false); h.w.change(protectedFront: true)
  ok("a protected app coming to the front while it is hidden: it stays hidden", !e.onScreen)
  h.w.change(protectedFront: false); h.w.o.front { e.front() }
  ok("both gates open again: Edit brings it back", e.onScreen && e.contentShown)
  h.w.change(protectedFront: true)
  ok("a protected app coming to the front while it is open: hidden at once", !e.onScreen && !e.contentShown && e.hides == 3)
}
do {
  let h = Hub(); h.open(); let e = h.editor!
  h.w.protectedFront = true                       // no notice yet when the morph ends
  e.morphEnds()
  ok("the morph's end asks the gate itself: a protected app in front, nothing revealed", !e.contentShown)
}

print(bad == 0 ? "\(n) of \(n) passed" : "\(bad) of \(n) FAILED")
exit(bad == 0 ? 0 : 1)
