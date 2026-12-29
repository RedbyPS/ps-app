import Foundation
// The phrase of "Are you sure" across the new name (1.94): settings saved before it, for the developer and for a friend.
var bad = 0
func check(_ name: String, _ ok: Bool, _ got: String = "") { if !ok { bad += 1 }; print((ok ? "ok   " : "FAIL ") + name + (ok ? "" : "  got: \(got)")) }
struct Saved: Codable { var phrase: String }
/// As AreYouSure.start does it: read what is saved, then what the card shows, then what the next save writes.
func open(_ phrase: String, red: Bool) -> (shown: String, next: String) {
  let saved = try! JSONEncoder().encode(Saved(phrase: phrase))
  var p = try! JSONDecoder().decode(Saved.self, from: saved); p.phrase = AysPhrase.loaded(p.phrase)
  return (AysPhrase.shown(p.phrase, red: red), try! JSONDecoder().decode(Saved.self, from: JSONEncoder().encode(p)).phrase)
}
let old = "I am sure, I swear on " + "P" + "S", new = "I am sure, I swear on Master", theirs = "Yes, I am absolutely sure"
var r = open(old, red: true); check("The developer, saved before 1.94: today's phrase", r.shown == new, r.shown); check("The developer: the next save writes today's", r.next == new, r.next)
r = open(old, red: false); check("a friend, saved before 1.94: the public phrase, never the developer's", r.shown == theirs, r.shown)
r = open(new, red: false); check("a friend, saved with 1.94: the public phrase", r.shown == theirs, r.shown)
r = open(new, red: true); check("The developer, saved with 1.94: unchanged", r.shown == new && r.next == new, r.shown)
for own in ["let me in", old.lowercased(), old + ".", old.uppercased(), "  " + old] { for red in [true, false] { r = open(own, red: red); check("somebody's own words stay (\(red ? "Owner" : "friend")): \(own)", r.shown == own && r.next == own, r.shown) } }
// the app really goes this way, and no second copy of the phrase can drift apart from this one
let src = try! String(contentsOfFile: CommandLine.arguments[1] + "/Sources/AreYouSure.swift", encoding: .utf8)
check("saved settings go through it when the app starts", src.contains("p.phrase = AysPhrase.loaded(p.phrase); prefs = p")); check("the card's words come from it", src.contains("AysPhrase.shown(p, red: Owner.red)")); check("no phrase of its own in AreYouSure.swift", !src.contains("= \"I am sure") && !src.contains("\"Yes, I am absolutely sure\""))
print(bad == 0 ? "ays-phrase: all good" : "ays-phrase: \(bad) FAIL"); exit(bad == 0 ? 0 : 1)
