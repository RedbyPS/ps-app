// tests/done-once-test.sh: Sources/DoneOnceCore.swift. Fictional ids and titles only.
import Foundation

var fails = 0
func check(_ name: String, _ ok: Bool) { print("\(name)=\(ok ? "ok" : "FAIL")"); if !ok { fails += 1 } }
let A = "c:chat-aaaa", B = "c:chat-bbbb"
let occA = DoneOnce.occ(id: A, rev: "2026-12-15T16:00:00.000Z|", at: "2026-12-15T16:00:00.000Z")
let occB = DoneOnce.occ(id: B, rev: "2026-12-15T16:00:01.000Z|", at: "2026-12-15T16:00:01.000Z")
let json = "{\"tone\":\"done\",\"title\":\"You are working inside Orca\"}"

// 1. Same occurrence, the event first (the usual order): the card waits, the island opens, the card is never drawn.
do {
  var d = DoneOnce()
  check("event-first-no-takeback", d.event(id: A, now: 0) == nil)
  check("event-first-card-held", d.card(id: A, occ: occA, json: json, cardAt: "t", home: true, now: 0.1) == .hold)
  check("event-first-opened-marks", d.opened(id: A, now: 0.8) == occA)
  check("event-first-nothing-due", d.due(now: 10).isEmpty)
  // The same card sent again within the claim (a forced resend): dropped (the caller also marks it).
  check("event-first-resend-dropped", d.card(id: A, occ: occA, json: json, cardAt: "t", home: true, now: 1.5) == .drop)
}
// 2. Same occurrence, the card first: drawn, then taken back when the event comes; the island opens.
do {
  var d = DoneOnce()
  check("card-first-drawn", d.card(id: A, occ: occA, json: json, cardAt: "t", home: true, now: 0) == .show)
  check("card-first-takeback", d.event(id: A, now: 0.2) == occA)
  check("card-first-opened-nothing-held", d.opened(id: A, now: 0.2) == nil)
  check("card-first-no-second-takeback", d.event(id: A, now: 0.3) == nil)
}
// 3. Same title, different ids (two chats): only the island's own id is touched; the other one alerts as its card.
do {
  var d = DoneOnce()
  _ = d.event(id: A, now: 0)
  check("other-id-shows", d.card(id: B, occ: occB, json: json, cardAt: "t", home: true, now: 0.1) == .show)
  check("own-id-held", d.card(id: A, occ: occA, json: json, cardAt: "t", home: true, now: 0.1) == .hold)
  check("other-id-not-taken-back", d.opened(id: A, now: 0.8) == occA && d.held.isEmpty)
}
// 4. The island unavailable (off, hidden, not there) or this kind sent to the top right: the card as before.
do {
  var d = DoneOnce()
  _ = d.event(id: A, now: 0)
  check("island-unavailable-shows", d.card(id: A, occ: occA, json: json, cardAt: "t", home: false, now: 0.1) == .show)
  var e = DoneOnce()
  check("no-event-shows", e.card(id: A, occ: occA, json: json, cardAt: "t", home: true, now: 0) == .show)
}
// 5. Do Not Disturb (or a card born just before, or Master starting): the island only glows, so the held card is drawn after all.
do {
  var d = DoneOnce()
  _ = d.event(id: A, now: 0)
  _ = d.card(id: A, occ: occA, json: json, cardAt: "2026-12-15T16:00:00.000Z", home: true, now: 0.1)
  let h = d.glowed(id: A)
  check("glow-draws-held", h?.json == json && h?.occ == occA && h?.cardAt == "2026-12-15T16:00:00.000Z")
  check("glow-clears-claim", d.card(id: A, occ: occA, json: json, cardAt: "t", home: true, now: 0.2) == .show)
}
// 6. The island says nothing in time: the held card is drawn, never lost.
do {
  var d = DoneOnce()
  _ = d.event(id: A, now: 0)
  _ = d.card(id: A, occ: occA, json: json, cardAt: "t", home: true, now: 0.1)
  check("due-not-yet", d.due(now: 2).isEmpty)
  let late = d.due(now: 3.2)
  check("due-draws", late.count == 1 && late[0].id == A && late[0].held.json == json)
}
// 7. A later finish of the same chat (same id, minutes later): the old claim is gone, its card alerts.
do {
  var d = DoneOnce()
  _ = d.event(id: A, now: 0)
  _ = d.opened(id: A, now: 0.8)
  let occA2 = DoneOnce.occ(id: A, rev: "2026-12-15T16:10:00.000Z|", at: "2026-12-15T16:10:00.000Z")
  check("later-finish-shows", d.card(id: A, occ: occA2, json: json, cardAt: "t", home: true, now: 600) == .show)
  check("later-finish-new-occurrence", occA2 != occA)
}
// 8. Remind me in: the occurrence includes the remind, so a reminded chat comes back as a card (not the marked one).
do {
  let reminded = DoneOnce.occ(id: A, rev: "2026-12-15T16:00:00.000Z|2026-12-15T16:05:00.000Z", at: "2026-12-15T16:00:00.000Z")
  check("remind-new-occurrence", reminded != occA)
  check("occ-falls-back-to-time", DoneOnce.occ(id: A, rev: nil, at: "x") == "done:c:chat-aaaa|x")
}
// 9. Gate 2 round 2 finding 11: the same chat finishes twice within the claim window, the second card before its event.
do {
  var d = DoneOnce()
  let occ1 = DoneOnce.occ(id: A, rev: "2026-12-15T16:00:00.000Z|", at: nil), occ2 = DoneOnce.occ(id: A, rev: "2026-12-15T16:00:02.000Z|", at: nil)
  _ = d.event(id: A, now: 0)
  check("rapid-first-held", d.card(id: A, occ: occ1, json: json, cardAt: "t1", home: true, now: 0.1) == .hold)
  check("rapid-first-opened", d.opened(id: A, now: 0.8) == occ1)
  check("rapid-first-resend-still-dropped", d.card(id: A, occ: occ1, json: json, cardAt: "t1", home: true, now: 1.5) == .drop)
  check("rapid-second-card-first-shows", d.card(id: A, occ: occ2, json: json, cardAt: "t2", home: true, now: 2.0) == .show)
  check("rapid-second-event-takes-its-own-card", d.event(id: A, now: 2.2) == occ2)
  // While the first is still held (pending), a second occurrence never replaces it and is not held for the first claim.
  var e = DoneOnce()
  _ = e.event(id: A, now: 0)
  _ = e.card(id: A, occ: occ1, json: json, cardAt: "t1", home: true, now: 0.1)
  check("pending-second-shows", e.card(id: A, occ: occ2, json: json, cardAt: "t2", home: true, now: 0.2) == .show)
  check("pending-first-still-held", e.held[A]?.occ == occ1 && e.opened(id: A, now: 0.8) == occ1)
}
print(fails == 0 ? "done-once: all passed" : "done-once: \(fails) FAILED")
exit(fails == 0 ? 0 : 1)
