import CoreGraphics
import Foundation
// Run: bash tests/island-ghostbar-test.sh. The island's grey bar (Sources/IslandGhostBarCore.swift, Master 1.80).
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
typealias C = IslandGhostBarCore

// 1. the page's choice
ok("tab, always, never from the page", C.show("tab") == .tab && C.show("always") == .always && C.show("never") == .never)
ok("none sent (signed out, locked, an older page) or odd: nil, so no bar", C.show(nil) == nil && C.show("loud") == nil && C.show(3) == nil)

// 2. when it shows
func i(_ bar: C.Show? = .tab, on: Bool = false, prot: Bool = false, held: Bool = false, overlay: Bool = true, covered: Bool = false) -> C.Input {
  C.Input(bar: bar, islandOnScreen: on, protectedFront: prot, held: held, overlay: overlay, covered: covered)
}
ok("off, Tab list up: the bar, full", C.look(i()) == .full)
ok("off, Tab list down: no bar by default", C.look(i(overlay: false)) == .none)
ok("off, Tab list down, Always faint: a faint bar", C.look(i(.always, overlay: false)) == .faint)
ok("Always faint in the Tab list: full", C.look(i(.always)) == .full)
ok("Hidden (Turn off and hide the bar): never, not even in the Tab list", C.look(i(.never)) == .none && C.look(i(.never, overlay: false)) == .none)
ok("the island on screen: no bar (its own grey line is there)", C.look(i(on: true)) == .none && C.look(i(.always, on: true, overlay: false)) == .none)
ok("locked or signed out (no choice sent): no bar", C.look(i(nil)) == .none)
ok("1Password or Signal in front: no bar", C.look(i(prot: true)) == .none && C.look(i(.always, prot: true, overlay: false)) == .none)
ok("a scene, Edit mode or a drag has the island: no bar", C.look(i(held: true)) == .none)
ok("lock, Sleep or Sentry screen: no bar", C.look(i(.always, overlay: false, covered: true)) == .none)

// 3. the menus
ok("off: Turn on first, then Hide the bar and Settings", C.menu(off: true, hidden: false) == [.turnOn, .separator, .hideBar, .settings])
ok("on but hidden: Show it now, Turn off, Turn off and hide the bar, Settings", C.menu(off: false, hidden: true) == [.showNow, .turnOff, .turnOffHide, .separator, .settings])
ok("on with nothing to show: Turn off, with or without the bar", C.menu(off: false, hidden: false) == [.turnOff, .turnOffHide, .separator, .settings])
ok("the island's own menu gains the two Turn off items", C.islandItems == [.turnOff, .turnOffHide])
ok("the words", C.title(.turnOn) == "Turn on" && C.title(.turnOff) == "Turn off" && C.title(.turnOffHide) == "Turn off and hide the bar"
   && C.title(.hideBar) == "Hide the bar" && C.title(.showNow) == "Show it now" && C.title(.settings) == "Settings")
let words = [C.Item.turnOn, .showNow, .turnOff, .turnOffHide, .hideBar, .settings].map(C.title).joined()
ok("no dashes in the words", !words.contains("\u{2013}") && !words.contains("\u{2014}"))
ok("answers to the page", C.answer(.turnOff, lastOn: nil)! == ("islandMode", "off") && C.answer(.turnOffHide, lastOn: nil)! == ("islandMode", "offHide")
   && C.answer(.hideBar, lastOn: nil)! == ("islandBar", "never"))
ok("Show it now and Settings stay on the Mac", C.answer(.showNow, lastOn: nil) == nil && C.answer(.settings, lastOn: nil) == nil)

// 4. the mode Turn on goes back to
ok("Turn on: the mode this Mac last had on", C.answer(.turnOn, lastOn: "pill")! == ("islandMode", "on|pill") && C.answer(.turnOn, lastOn: "notch")! == ("islandMode", "on|notch"))
ok("never known, or odd: around the notch", C.onMode(nil) == "notch" && C.onMode("off") == "notch" && C.onMode("x") == "notch")
ok("remembered: an on mode that changed", C.remember("pill", was: "notch") == "pill" && C.remember("notch", was: nil) == "notch")
ok("not remembered: off, the same, or odd", C.remember("off", was: "pill") == nil && C.remember("pill", was: "pill") == nil && C.remember("x", was: nil) == nil)

// 5. where it sits
let scr = CGRect(x: 0, y: 0, width: 1512, height: 982)
let homeNotch = C.homePoint(screen: scr, notch: true, notchH: 32, menuH: 24, pill: false)
ok("home around the notch: top centre, 5 points under the notch", homeNotch == CGPoint(x: 756, y: 982 - 32 - 5))
let homePill = C.homePoint(screen: scr, notch: true, notchH: 32, menuH: 24, pill: true)
ok("home as the pill: the pill's grey line under the notch", homePill == CGPoint(x: 756, y: 982 - 32 - 6 - 4.75))
ok("a screen with no notch: the pill under the menu bar", C.homePoint(screen: scr, notch: false, notchH: 0, menuH: 24, pill: false) == CGPoint(x: 756, y: 982 - 24 - 6 - 4.75))
let moved = C.spot(CGPoint(x: 300, y: 200), in: scr, home: false)
ok("a moved island: its line as a fraction of the screen", abs(moved.x - 300 / 1512) < 1e-9 && abs(moved.y - 200 / 982) < 1e-9 && !moved.home)
let p = C.point(moved, screen: scr, notch: true, notchH: 32, menuH: 24, pill: false)
ok("back to the same point on the same screen", abs(p.x - 300) < 0.001 && abs(p.y - 200) < 0.001)
let big = CGRect(x: 0, y: 0, width: 3024, height: 1964)
let p2 = C.point(moved, screen: big, notch: true, notchH: 32, menuH: 24, pill: false)
ok("the same spot on a bigger screen", abs(p2.x - 600) < 0.001 && abs(p2.y - 400) < 0.001)
ok("at home stays home (worked out from the screen each time)", C.spot(CGPoint(x: 5, y: 5), in: scr, home: true) == C.homeSpot
   && C.point(C.homeSpot, screen: scr, notch: true, notchH: 32, menuH: 24, pill: false) == homeNotch)
let corner = C.point(C.Spot(home: false, x: 0, y: 0), screen: scr, notch: true, notchH: 32, menuH: 24, pill: false)
ok("a spot at the very edge is kept clear of it", corner.x >= 36 && corner.y >= 12)
ok("written down only when it really moved", C.changed(nil, moved) && !C.changed(moved, moved) && C.changed(moved, C.homeSpot)
   && !C.changed(moved, C.Spot(home: false, x: moved.x + 0.0005, y: moved.y)))
ok("odd kept values: home", C.decode(nil) == nil && C.decode([1.0]) == nil && C.decode([0, Double.nan, 0.5]) == nil && C.decode("x") == nil)
ok("kept values are clamped to the screen", C.decode([0.0, 2.0, -1.0]) == C.Spot(home: false, x: 1, y: 0))

// 6. kept across a restart: written, then read by a fresh reader (a throwaway defaults domain, never Master's own)
let suite = "master-test-ghostbar-\(UUID().uuidString)"
if let d = UserDefaults(suiteName: suite) {
  ok("nothing kept yet: home", C.load(from: d) == C.homeSpot)
  C.save(moved, to: d)
  d.synchronize()
  let fresh = UserDefaults(suiteName: suite)!
  ok("after a restart: the moved spot", C.load(from: fresh) == moved)
  C.save(C.homeSpot, to: d)
  ok("put back at the top: home after a restart too", C.load(from: UserDefaults(suiteName: suite)!) == C.homeSpot)
  d.set("pill", forKey: C.lastOnKey)
  ok("the last on mode is kept too", C.onMode(UserDefaults(suiteName: suite)!.string(forKey: C.lastOnKey)) == "pill")
  d.removePersistentDomain(forName: suite)
} else { ok("a throwaway defaults domain", false) }

// 7. animation and sound rules
ok("Turn on waits for the bar's stretch and pinch; none with reduced motion", C.turnOnLead(reduceMotion: false) > 0.2 && C.turnOnLead(reduceMotion: true) == 0)
ok("an unanswered Turn on or off goes back within a few seconds", C.answerWaitS > 1 && C.answerWaitS <= 5)
ok("sounds: the island's switch, Do Not Disturb and private mode", C.sounds(islandSounds: true, dndMutes: false, privateOn: false)
   && !C.sounds(islandSounds: false, dndMutes: false, privateOn: false) && !C.sounds(islandSounds: true, dndMutes: true, privateOn: false)
   && !C.sounds(islandSounds: true, dndMutes: false, privateOn: true))

print("\n\(n - bad) of \(n) passed")
exit(bad == 0 ? 0 : 1)
