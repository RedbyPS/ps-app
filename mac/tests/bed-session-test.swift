import Foundation
// Run: bash tests/bed-session-test.sh. Master 1.88 (review finding 3): the bedtime card belongs to one unlock of one owner.
setvbuf(stdout, nil, _IONBF, 0)
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }

ok("a page from before 1.88 (no session, no drop): nothing changes", BedSession.step(current: nil, sid: nil, drop: false) == .init(drop: false, next: nil))
ok("the first session: kept, nothing dropped", BedSession.step(current: nil, sid: "a1", drop: false) == .init(drop: false, next: "a1"))
ok("the same session: nothing dropped", BedSession.step(current: "a1", sid: "a1", drop: false) == .init(drop: false, next: "a1"))
ok("another owner or another unlock: every card from before goes", BedSession.step(current: "a1", sid: "b2", drop: false) == .init(drop: true, next: "b2"))
ok("the vault locked: every card goes and no session is left", BedSession.step(current: "a1", sid: nil, drop: true) == .init(drop: true, next: nil))
ok("a drop with no session yet still clears whatever is there", BedSession.step(current: nil, sid: nil, drop: true).drop)
ok("a message without a session keeps the one there is", BedSession.step(current: "a1", sid: nil, drop: false) == .init(drop: false, next: "a1"))
ok("an empty or oversized session id is ignored", BedSession.step(current: "a1", sid: "", drop: false).next == "a1"
   && BedSession.step(current: "a1", sid: String(repeating: "x", count: 65), drop: false).next == "a1")
let p = BedSession.parse(["type": "bedCheck", "card": NSNull(), "sid": "a1"])
ok("parse: the session id", p.sid == "a1" && !p.drop)
let d = BedSession.parse(["type": "bedCheck", "card": NSNull(), "drop": true])
ok("parse: drop", d.sid == nil && d.drop)
ok("parse: drop must be true, not a string", !BedSession.parse(["drop": "true"]).drop)
ok("the shown receipt names its session", BedSession.shown("2026-12-09T23:00:00.000Z", session: "a1") == "shown|2026-12-09T23:00:00.000Z|a1")
ok("the shown receipt from a page without sessions stays as in 1.87", BedSession.shown("2026-12-09T23:00:00.000Z", session: nil) == "shown|2026-12-09T23:00:00.000Z")

// wired in: the page's message reaches BedCheck with its session, and the controller drops, rechecks and binds the receipt
let here = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
let bc = (try? String(contentsOfFile: here + "/Sources/BedCheck.swift", encoding: .utf8)) ?? ""
let mainSrc = (try? String(contentsOfFile: here + "/Sources/main.swift", encoding: .utf8)) ?? ""
ok("main passes the session and the drop", mainSrc.contains("BedCheck.shared.fromPage(msg[\"card\"], sid: bs.sid, drop: bs.drop)"))
ok("a drop hides the card on screen at once and forgets the waiting and held ones",
   bc.contains("if st.drop { dropAll() }") && bc.range(of: #"private func dropAll\(\) \{[^}]*want = nil; resume = nil"#, options: .regularExpression) != nil
   && bc.contains("IslandCheckIn.shared.hideNow()"))
ok("every gate is checked again just before it shows", bc.contains("guard want == c, open == nil, !Protected.front, !MacState.locked(), !DayCardWindow.shared.isOpen,"))
ok("the shown receipt carries the session", bc.contains("BedSession.shown(c.key, session: session)"))
ok("an answered card going back is never held for after 1Password or Signal", bc.contains("if !answered.contains(c.key) { want = c; resume = c }"))
print("\(n - bad)/\(n) passed")
exit(bad == 0 ? 0 : 1)
