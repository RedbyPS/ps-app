import CoreGraphics
import Foundation

var passed = 0, failed = 0
func ok(_ n: String, _ c: Bool) { if c { passed += 1; print("ok - \(n)") } else { failed += 1; print("FAIL - \(n)") } }
typealias C = IslandHoldCore

ok("nothing hangs there: as in 1.94, the pill at once and the notch after its short rest", C.rest(C.hold(asks: false, stays: false), pill: true, intent: 0.2) == 0 && C.rest(.free, pill: false, intent: 0.2) == 0.2)
ok("a card that asks something: the pointer never opens the island, pill or notch", C.rest(C.hold(asks: true, stays: false), pill: true, intent: 0.2) == nil && C.rest(.still, pill: false, intent: 0.2) == nil)
ok("asking wins over cards that stay", C.hold(asks: true, stays: true) == .still)
ok("cards that stay: only a pointer that rests there opens it, longer than the notch asks", C.rest(C.hold(asks: false, stays: true), pill: true, intent: 0.2) == C.slowRest && C.slowRest > 0.4)
ok("every kind of pop up asks, but the notes of a call stay", ["reminders", "helper", "tabblocked", "update", "welcome", "progress", "bed", "squad", "anything new"].allSatisfy { C.asks(kind: $0) && !C.stays(kind: $0) } && !C.asks(kind: "notes") && C.stays(kind: "notes") && !C.asks(kind: nil) && !C.stays(kind: nil))

let card = CGRect(x: 600, y: 900, width: 340, height: 120)
ok("a card never moves from under the pointer", !C.mayMove(card: card, pointer: CGPoint(x: 700, y: 950), shown: true))
ok("beside it, or before it shows, it may", C.mayMove(card: card, pointer: CGPoint(x: 100, y: 950), shown: true) && C.mayMove(card: card, pointer: CGPoint(x: 700, y: 950), shown: false))

// The time left card as the developer had it: the card hangs 8 points under the island. Opening under the pointer made the island 190 points taller.
func top(_ islandHeight: CGFloat) -> CGFloat { 1112 - 38 - islandHeight - 8 }
let rest: CGFloat = 30, open: CGFloat = 220
ok("before: the button went \(Int(open - rest)) points down when the island opened", top(rest) - top(open) == open - rest)
let opened = C.rest(C.hold(asks: true, stays: false), pill: false, intent: 0.2) != nil
ok("now: it stays where it was", top(opened ? open : rest) == top(rest))

// Where it is used.
let root = CommandLine.arguments[1]
func src(_ f: String) -> String { (try? String(contentsOfFile: root + "/Sources/" + f, encoding: .utf8)) ?? "" }
let isl = src("Island.swift")
ok("the pointer asks the rule before the island opens", isl.contains("IslandHoldCore.rest(hold, pill: model.pill, intent: IslandModel.hoverIntent)"))
ok("no other line opens it for the pointer", isl.components(separatedBy: "withAnimation(anim) { model.hovering = true }").count == 2)
for w in ["DayCardWindow", "SquadIsland", "BigIslandWindow", "StandAskWindow", "IslandCheckIn", "LullIsland"] { ok("\(w) counts as a card that asks", isl.contains("\(w).shared.isOpen")) }
ok("cards in the island's stack count as cards that stay", isl.contains("Toast.shared.islandCardsUp") && src("Toast.swift").contains("var islandCardsUp: Bool"))
for (f, n) in [("DayCountdown.swift", 1), ("SquadIsland.swift", 1), ("BigIsland.swift", 1), ("IslandBubble.swift", 1)] { ok("\(f): the island is at rest before the card comes", src(f).components(separatedBy: "Island.shared.settle()").count == n + 1) }
ok("the time left card and the stand up question ask before they move", src("DayCountdown.swift").contains("Island.shared.mayMove(w, inset: DayCardView.pad") && src("IslandBubble.swift").contains("Island.shared.mayMove(w, inset: StandAskView.pad"))
print("island-hold-test: \(passed) passed, \(failed) failed")
exit(failed == 0 ? 0 : 1)
