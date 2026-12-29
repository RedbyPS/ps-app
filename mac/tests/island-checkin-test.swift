import Foundation
import CoreGraphics
// Run: bash tests/island-checkin-test.sh. Master 1.87 check-ins out of the island (Sources/IslandCheckInCore.swift). The page's side
// is web src/core/checkin.ts and src/core/bedcheck.ts (tests/checkin.test.ts, tests/bedcheck.test.ts).
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
typealias C = CheckInCore
func near(_ a: CGFloat, _ b: CGFloat, _ e: CGFloat = 0.01) -> Bool { abs(a - b) <= e }
func near(_ a: CGRect, _ b: CGRect) -> Bool { near(a.minX, b.minX) && near(a.minY, b.minY) && near(a.width, b.width) && near(a.height, b.height) }

// 1. the morph: one shape from the island to the card
let screen = CGRect(x: 0, y: 0, width: 1512, height: 982)
let notchIsland = CGRect(x: 1512 / 2 - 110, y: 982 - 37, width: 220, height: 37)   // under the notch: flat on top
let pillIsland = CGRect(x: 1512 / 2 - 90, y: 982 - 24 - 6 - 32, width: 180, height: 32)
let card = C.middle(of: screen, size: CGSize(width: 400, height: 170))
for (name, isl, top, bottom) in [("notch", notchIsland, CGFloat(0), CGFloat(12)), ("pill", pillIsland, CGFloat(16), CGFloat(16))] {
  let st = C.stage(island: isl, card: card)
  let m = C.Morph(from: C.local(isl, in: st), to: C.local(card, in: st), fromTop: top, fromBottom: bottom)
  let f0 = m.at(0), f1 = m.at(1)
  ok("\(name): t 0 is exactly the island (same place, same size, same corners), no words, no chrome",
     near(f0.rect, C.local(isl, in: st)) && f0.top == top && f0.bottom == bottom && f0.content == 0 && f0.chrome == 0)
  ok("\(name): t 1 is exactly the card, round all over, words and chrome full",
     near(f1.rect, C.local(card, in: st)) && near(f1.top, C.cardRadius) && near(f1.bottom, C.cardRadius) && f1.content == 1 && f1.chrome == 1)
  ok("\(name): the stage holds the island and the card with room for the shadow, and never moves",
     st.contains(isl.insetBy(dx: -40, dy: 0).intersection(screen)) && st.contains(card.insetBy(dx: -C.shadowReach, dy: -C.shadowReach)))
  let all = m.area(0, C.maxOver)
  ok("\(name): every frame stays inside its area, and the area inside the stage", (0...104).allSatisfy { all.contains(m.at(Double($0) / 100).rect) }
     && CGRect(origin: .zero, size: st.size).contains(m.area(0, 1, shadow: 0)))
  var grows = true
  for i in 1...100 { if m.at(Double(i) / 100).rect.width < m.at(Double(i - 1) / 100).rect.width - 0.001 { grows = false } }
  ok("\(name): it only grows on the way out (no jump: each step is small)", grows && (1...100).allSatisfy {
    let a = m.at(Double($0 - 1) / 100).rect, b = m.at(Double($0) / 100).rect
    return abs(a.midX - b.midX) < 12 && abs(a.midY - b.midY) < 12 && abs(a.width - b.width) < 12 })
  ok("\(name): it stays joined to the island as it starts (the far edge lags), then gathers into the card",
     (0...30).allSatisfy { m.at(Double($0) / 100).rect.minY <= f0.rect.maxY } && m.at(0.6).rect.height > f1.rect.height && m.at(0.5).rect.maxY > f0.rect.maxY + 100)
  ok("\(name): the corners by the island stay the island's while joined", abs(m.at(0.2).top - top) < 1)
  ok("\(name): a little overshoot past the card, never below the island", m.at(1.2).rect == m.at(C.maxOver).rect && m.at(-0.3).rect == f0.rect
     && m.at(C.maxOver).rect.width > f1.rect.width)
  ok("\(name): corners never more than half the side", (0...104).allSatisfy { let f = m.at(Double($0) / 100); return f.top <= f.rect.height / 2 + 0.001 && f.bottom <= f.rect.height / 2 + 0.001 })
}
ok("the words come in only near the end, smoothly", C.Morph(from: .zero, to: CGRect(x: 0, y: 0, width: 10, height: 10), fromTop: 0, fromBottom: 0).at(0.5).content == 0
   && C.smooth(0.5) == 0.5 && C.smooth(-1) == 0 && C.smooth(2) == 1)
ok("local: screen points to the stage's top left", C.local(CGRect(x: 110, y: 880, width: 10, height: 20), in: CGRect(x: 100, y: 500, width: 600, height: 400)) == CGRect(x: 10, y: 0, width: 10, height: 20))
ok("the card opens in the middle, a little above the centre", abs(card.midX - screen.midX) < 1 && card.midY > screen.midY && card.maxY < screen.maxY - 60)
let si = C.standIn(screen: screen)
ok("the stand-in pill sits at the top centre under the menu bar", abs(si.midX - screen.midX) < 1 && si.maxY <= screen.maxY - 24 && si.height == 32)

// 2. the springs
ok("out: starts at 0, overshoots a little, settles at 1", C.tOut(0) == 0 && (1...200).map { C.tOut(Double($0) / 200) }.max()! > 1 && (1...200).map { C.tOut(Double($0) / 200) }.max()! < C.maxOver + 0.02
   && abs(C.tOut(3) - 1) < 0.001)
ok("back: ends in the island and never shrinks past it by more than a hair", abs(C.tBack(3)) < 0.001 && (0...300).allSatisfy { C.tBack(Double($0) / 200) > -0.01 })
let so = C.settle(C.out), sb = C.settle(C.back)
ok("settle times are short and the back is quicker", so > 0.4 && so < 1.6 && sb > 0.2 && sb < so && abs(1 - C.spring(C.out, so)) <= 0.002)

// 3. dismissing
ok("progress: Escape and a double click close it; a single click does not",
   C.closesOnEsc(.progress) && C.closesOnDoubleClick(.progress, clicks: 2) && !C.closesOnDoubleClick(.progress, clicks: 1) && !C.closesOnDoubleClick(.progress, clicks: 3))
ok("bedtime: neither Escape nor a double click closes it (only its two buttons)", !C.closesOnEsc(.bed) && !C.closesOnDoubleClick(.bed, clicks: 2))

// 4. the sound
let tones = C.backTones(landAt: 0.4)
ok("the bounce back sound: a soft swoop down, then the landing note on the landing", tones.count == 3 && tones[0].to! < tones[0].f && tones[1].at == 0.4 && tones.allSatisfy { $0.peak <= 0.12 && $0.at >= 0 }
   && C.backTones(landAt: 0.05)[0].at == 0)

// 5. the yes gate
ok("only yes passes: any case, spaces around", C.isYes("yes") && C.isYes(" YES ") && C.isYes("Yes\n") && !C.isYes("y") && !C.isYes("yes!") && !C.isYes("yess") && !C.isYes("") && !C.isYes("no") && !C.isYes("ye s"))

// 6. the bedtime card from the page
let good: [String: Any] = ["key": "2026-12-09T22:30:00.000Z", "title": "You've been going to bed late", "line": "42 minutes past your bedtime on average, the last 4 nights",
                           "know": "I know what I'm doing", "bed": "I will go to bed right now", "type": "Type yes to carry on", "hint": "yes", "nights": 4, "avgMin": 42]
let bc = C.bed(good)
ok("read from the page", bc == C.BedCard(key: "2026-12-09T22:30:00.000Z", title: "You've been going to bed late", line: "42 minutes past your bedtime on average, the last 4 nights",
                                        know: "I know what I'm doing", bed: "I will go to bed right now", type: "Type yes to carry on", hint: "yes"))
var noLine = good; noLine["line"] = ""
var badKey = good; badKey["key"] = "tonight"
var noKey = good; noKey["key"] = nil
ok("none, a bad key, or no line to say: nothing shows", C.bed(nil) == nil && C.bed(NSNull()) == nil && C.bed(badKey) == nil && C.bed(noKey) == nil && C.bed(noLine) == nil)
var older = good; older["know"] = nil; older["bed"] = 7
ok("missing words fall back to the same defaults", C.bed(older)?.know == "I know what I'm doing" && C.bed(older)?.bed == "I will go to bed right now")
var nl = good; nl["title"] = "a\nb"
ok("a newline never breaks the card", C.bed(nl)?.title == "a b" && C.bed(["key": "2026-12-09T22:30:00Z", "line": "x"]) != nil)
let words = [bc!.title, bc!.line, bc!.know, bc!.bed, bc!.type, bc!.hint].joined()
ok("no em or en dashes", !words.contains { $0 == "\u{2013}" || $0 == "\u{2014}" })

// 7. read as text (the windows need a screen to run)
let root = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
func src(_ f: String) -> String { (try? String(contentsOfFile: root + "/Sources/" + f, encoding: .utf8)) ?? "" }
let stage = src("IslandCheckIn.swift"), bedSrc = src("BedCheck.swift"), mainSrc = src("main.swift")
ok("the stage never becomes key over 1Password or Signal, and only after the yes box asks", stage.contains("override var canBecomeKey: Bool { takesKeys && !Protected.front }")
   && stage.contains("guard isOpen, !Protected.front, let w = win else { return }") && stage.contains(".nonactivatingPanel"))
ok("after close it is ordered out and tucked to one point (ScreenGuard, Mission Control)", stage.contains("w.orderOut(nil)") && stage.contains("width: 1, height: 1"))
ok("the window never moves while it plays (one still stage)", stage.components(separatedBy: "setFrame(").count == 3)
ok("the SwiftUI frame never sets the window's size limits (so it can tuck to 1x1)", stage.contains("host.sizingOptions = []"))
ok("the shape takes the island's place before it moves (the hand over, then the spring)", stage.contains("self.after(CheckInCore.handOver)") && C.handOver > 0 && C.handOver <= 0.15)
ok("bedtime: Escape only leaves the yes box; the buttons tell the page; nothing ends the day", bedSrc.contains("guard m.typing else { return }") && bedSrc.contains("\"bedCheck\", \"\\(how)|\\(c.key)\"")
   && !bedSrc.contains("resetTodos") && !bedSrc.contains("dayEnd") && bedSrc.contains("close(sound: true)"))
ok("bedtime: only yes closes the box's way out", bedSrc.contains("if CheckInCore.isYes(m.text) { close(\"know\"); return }"))
ok("bedtime: waits for the End day card, and steps aside for 1Password or Signal", bedSrc.contains("DayCardWindow.shared.isOpen || Protected.front") && bedSrc.contains("func protectedChanged()"))
ok("the page's message reaches it", mainSrc.contains("case \"bedCheck\" where fromMain:") && mainSrc.contains("BedCheck.shared.fromPage(msg[\"card\"], sid: bs.sid, drop: bs.drop)"))   // Master 1.88: with its session

print("\n\(n - bad) of \(n) passed")
exit(bad == 0 ? 0 : 1)
