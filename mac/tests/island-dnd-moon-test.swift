import Foundation
import CoreGraphics
// Run: bash tests/island-dnd-moon-test.sh. Master 1.80 the Do Not Disturb moon on the island (Sources/IslandDndMoonCore.swift).
// Fictional states only.
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
typealias C = IslandDndMoonCore
let here = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
func src(_ p: String) -> String { (try? String(contentsOfFile: "\(here)/\(p)", encoding: .utf8)) ?? "" }

// ---------- what the page says ----------
let fresh = C.from(["show": true, "ask": true, "words": ["title": "Show Do Not Disturb on your island?", "yes": "Yes", "no": "No"]])
ok("the page's first state: shown, asking, its words", fresh?.show == true && fresh?.ask == true && fresh?.title == "Show Do Not Disturb on your island?" && fresh?.yes == "Yes" && fresh?.no == "No")
ok("an older page that never sent it: nothing", C.from(nil) == nil && C.from("x") == nil)
ok("odd values: shown by default, never asking", C.from([:])?.show == true && C.from([:])?.ask == false)
ok("No: hidden, and a hidden moon never asks", C.from(["show": false, "ask": true])?.show == false && C.from(["show": false, "ask": true])?.ask == false)
ok("words are capped and kept on one line", (C.from(["words": ["title": String(repeating: "a", count: 300) + "\nb"]])?.title.count ?? 0) == 80)
ok("empty words fall back to the plain ones", C.from(["words": ["yes": "  ", "no": ""]])?.yes == "Yes" && C.from(["words": ["no": ""]])?.no == "No")

// ---------- Do Not Disturb on gives the moon ----------
let answered = C.from(["show": true, "ask": false])
let no = C.from(["show": false, "ask": false])
ok("Do Not Disturb on: the moon", C.visible(dndOn: true, moon: fresh) && C.visible(dndOn: true, moon: answered))
ok("Do Not Disturb off: no moon", !C.visible(dndOn: false, moon: fresh) && !C.visible(dndOn: false, moon: answered))
ok("No (or the switch off): no moon even with Do Not Disturb on", !C.visible(dndOn: true, moon: no))
ok("an older page: no moon", !C.visible(dndOn: true, moon: nil))

// ---------- the looks that draw it ----------
ok("the pill: drawn", C.drawable(inBar: false, expanded: false, popping: false, timerOn: false, editHint: false, pill: true, notchStyle: "slim"))
ok("Drop below the notch: drawn", C.drawable(inBar: false, expanded: false, popping: false, timerOn: false, editHint: false, pill: false, notchStyle: "drop"))
ok("the black band over a full screen app: drawn, even with news in it", C.drawable(inBar: true, expanded: false, popping: true, timerOn: false, editHint: false, pill: false, notchStyle: "slim"))
ok("Slim and Halo: not drawn (no room beside the camera)", !C.drawable(inBar: false, expanded: false, popping: false, timerOn: false, editHint: false, pill: false, notchStyle: "slim")
   && !C.drawable(inBar: false, expanded: false, popping: false, timerOn: false, editHint: false, pill: false, notchStyle: "halo"))
ok("open, a card, a timer or Edit mode's hint: not drawn", !C.drawable(inBar: false, expanded: true, popping: false, timerOn: false, editHint: false, pill: true, notchStyle: "drop")
   && !C.drawable(inBar: false, expanded: false, popping: true, timerOn: false, editHint: false, pill: true, notchStyle: "drop")
   && !C.drawable(inBar: false, expanded: false, popping: false, timerOn: true, editHint: false, pill: true, notchStyle: "drop")
   && !C.drawable(inBar: false, expanded: false, popping: false, timerOn: false, editHint: true, pill: true, notchStyle: "drop"))

// ---------- the first time card ----------
func hold(dnd: Bool = true, moon: C.In? = fresh, here: Bool = false, drawn: Bool = true, screen: Bool = true, prot: Bool = false, locked: Bool = false, test: Bool = false) -> C.Hold? {
  C.askHold(dndOn: dnd, moon: moon, askedHere: here, drawn: drawn, onScreen: screen, protectedFront: prot, locked: locked, test: test)
}
ok("asks the first time the moon is on screen", hold() == nil)
ok("shows once: never again on this Mac after it showed", hold(here: true) == .askedHere)
ok("shows once: never on any Mac once the page says it was asked or answered", hold(moon: answered) == .answered)
ok("No (or switched off) never asks", hold(moon: no) == .noMoon)
ok("Do Not Disturb off: no question", hold(dnd: false) == .noMoon)
ok("never over 1Password or Signal", hold(prot: true) == .protected)
ok("never while the Mac is locked", hold(locked: true) == .locked)
ok("never in a self test copy", hold(test: true) == .test)
ok("waits while the island is off screen or the moon is not drawn", hold(screen: false) == .notOnScreen && hold(drawn: false) == .notDrawn)
ok("an older page never asks", hold(moon: nil) == .noMoon)
ok("the answers the page knows", C.Answer.seen.rawValue == "seen" && C.Answer.yes.rawValue == "yes" && C.Answer.no.rawValue == "no" && C.Answer.closed.rawValue == "closed")
ok("an open card closes at once for 1Password or Signal, the lock, the island leaving, or Do Not Disturb ending",
   C.mustClose(protectedFront: true, locked: false, islandOnScreen: true, dndOn: true) && C.mustClose(protectedFront: false, locked: true, islandOnScreen: true, dndOn: true)
   && C.mustClose(protectedFront: false, locked: false, islandOnScreen: false, dndOn: true) && C.mustClose(protectedFront: false, locked: false, islandOnScreen: true, dndOn: false)
   && !C.mustClose(protectedFront: false, locked: false, islandOnScreen: true, dndOn: true))
ok("it goes by itself after a while (counted as closed, which keeps the moon)", C.askShowFor >= 10 && C.askShowFor <= 30)

// ---------- sounds ----------
ok("no sound on the first look", C.cue(was: nil, now: true, overlayShown: false, soundsOn: true, dndMutesSounds: false, privateOn: false) == nil)
ok("a soft sound as it goes (Do Not Disturb off)", C.cue(was: true, now: false, overlayShown: false, soundsOn: true, dndMutesSounds: false, privateOn: false) == "dnd-off")
ok("as it comes only when Do Not Disturb lets sounds through", C.cue(was: false, now: true, overlayShown: false, soundsOn: true, dndMutesSounds: false, privateOn: false) == "dnd-on"
   && C.cue(was: false, now: true, overlayShown: false, soundsOn: true, dndMutesSounds: true, privateOn: false) == nil)
ok("never while the Tab list is up (its own moon plays it), with the island's sounds off, or in private mode",
   C.cue(was: true, now: false, overlayShown: true, soundsOn: true, dndMutesSounds: false, privateOn: false) == nil
   && C.cue(was: true, now: false, overlayShown: false, soundsOn: false, dndMutesSounds: false, privateOn: false) == nil
   && C.cue(was: true, now: false, overlayShown: false, soundsOn: true, dndMutesSounds: false, privateOn: true) == nil)
ok("no change, no sound", C.cue(was: true, now: true, overlayShown: false, soundsOn: true, dndMutesSounds: false, privateOn: false) == nil)

// ---------- the float ----------
var lo = 0.0, hi = 0.0
for i in 0..<420 { let f = C.float(t: Double(i) * 0.01, size: 14, calm: false); lo = min(lo, f.dy); hi = max(hi, f.dy) }
ok("it floats a little, up and down, never more than 2 points", hi > 0.5 && lo < -0.5 && hi <= 2 && lo >= -2)
let a = C.float(t: 1, size: 14, calm: false), b = C.float(t: 1 + C.floatPeriod, size: 14, calm: false)
ok("one slow levitation every few seconds", abs(a.dy - b.dy) < 1e-9 && C.floatPeriod >= 3 && C.floatPeriod <= 6)
let calm = C.float(t: 1.3, size: 14, calm: true)
ok("Reduce motion: still", calm.dy == 0 && calm.tilt == 0)
ok("the glow breathes between 0.5 and 1", (0..<100).allSatisfy { let g = C.float(t: Double($0) * 0.05, size: 14, calm: false).glow; return g >= 0.5 && g <= 1 })
ok("Apple's Focus purple", abs(C.purple.r - 94.0 / 255) < 1e-9 && abs(C.purple.g - 92.0 / 255) < 1e-9 && abs(C.purple.b - 230.0 / 255) < 1e-9)

// ---------- the card's place and motion ----------
let screen = CGRect(x: 0, y: 0, width: 1512, height: 982)
let island = CGRect(x: 606, y: 982 - 32 - 30, width: 300, height: 62)
let f = C.cardFrame(island: island, screen: screen)
ok("the card hangs centred under the island", abs(f.midX - island.midX) <= 1)
ok("with a small gap under it", abs((f.maxY - C.cardMargin) - (island.minY - C.cardGap)) <= 1)
let edge = C.cardFrame(island: CGRect(x: 0, y: 900, width: 120, height: 34), screen: screen)
ok("kept on its screen near an edge", edge.minX + C.cardMargin >= screen.minX + 3)
let reduce = C.motion(reduce: true), full = C.motion(reduce: false)
ok("Reduce motion: it only fades", reduce.drop == 0 && reduce.startScale == 1 && full.drop < 0 && full.startScale < 1)

// ---------- hooks, words and the golden rules (read from the sources) ----------
let island$ = src("Sources/Island.swift"), moon$ = src("Sources/IslandDndMoon.swift"), dnd$ = src("Sources/DND.swift"), sfx$ = src("Sources/Sfx.swift")
ok("Island.swift: one update hook and the moon first in each closed row",
   island$.components(separatedBy: "IslandDndMoon.shared.update(islandOn:").count == 2 && island$.components(separatedBy: "IslandDndMoonMark(m: m").count == 5)
ok("the card's window: non activating, never key, on every desktop, ordered out when closed",
   moon$.contains("IslandPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel]") && moon$.contains("p.collectionBehavior = IslandPlace.spaces")
   && moon$.contains("self.win?.orderOut(nil)"))
ok("Esc only from Master's own windows (no global key monitor)", !moon$.contains("addGlobalMonitorForEvents") && moon$.contains("addLocalMonitorForEvents"))
ok("checks 1Password or Signal and the lock before asking and while open", moon$.contains("protectedFront: Protected.front") && moon$.contains("MacState.locked()"))
ok("the moon is drawn, not Apple's symbol", !moon$.contains("moon.fill") && moon$.contains("blendMode(.destinationOut)"))
ok("DND.swift carries the page's choice and keeps it across a restart", dnd$.contains("let newMoon = DND.cleanMoon(d[\"moon\"])") && dnd$.contains("keep[\"moon\"] = newMoon"))
ok("the two sounds, the web's numbers", sfx$.contains("\"dnd-on\": [Tone(f: 500, to: 1700, dur: 0.32") && sfx$.contains("\"dnd-off\": [Tone(f: 1600, to: 520, dur: 0.3"))
let all = moon$ + src("Sources/IslandDndMoonCore.swift")
ok("no dashes in the new code and words", !all.contains("\u{2013}") && !all.contains("\u{2014}"))

print("\n\(n - bad) of \(n) passed")
exit(bad == 0 ? 0 : 1)
