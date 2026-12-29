// One Claude completion, one presentation (Master 1.90, the developer's Stardust screenshot: the Dynamic Island opened with a finished
// chat AND the orange "done" card dropped under it for the same chat). The page sends one finished chat twice, as the island's
// event and as a tone "done" card, both with the chat card's id ("c:..."); the island and the card used to meet only by a
// timing window (Island.popOrGlow: a card born out of the island in time makes it glow instead of opening). Now they meet by
// that id. While the island is there and the card would come out of it, the island's presentation is the one:
//  - the event first (the usual order): the done card with its id is held until the island says what it did. It opened: the
//    card is never drawn and its occurrence is marked, so a resend, a restart or a Space or display change never brings it
//    back. It only glowed (Do Not Disturb, a card born just before, Master starting): the held card is drawn after all.
//  - the card first: a done card with that id drawn a moment ago is taken back quietly, and the island opens.
//  - the island off, hidden for good or not there (1Password or Signal in front, no spot), or the card going to the top right:
//    the card as before. Other kinds of card, and a chat with another id, are never touched.
// The occurrence is the card's id and rev (its finish time and any Remind me in), so a reminded chat comes back as before.
// Pure values only (tests/done-once-test.sh): no window, no clock of its own, no sound.
import Foundation

struct DoneOnce {
  /// An island event claims the done card with its id for this long (the page sends both within half a second).
  static let claimFor: Double = 5
  /// A held card is drawn anyway if the island said nothing by then.
  static let holdFor: Double = 3
  enum Act: Equatable { case show, hold, drop }
  struct Held: Equatable { var json: String; var occ: String; var at: Double; var cardAt: String? }

  /// Gate 2 round 2 finding 11: a claim belongs to ONE completion (occ), the first done card that meets it (held, dropped or
  /// taken back). The same chat finishing again within claimFor is another occurrence: its card is never dropped by the
  /// first one's claim.
  private(set) var claims: [String: (at: Double, opened: Bool, occ: String?)] = [:]
  private(set) var held: [String: Held] = [:]
  /// Done cards drawn on the island's stack lately: id -> (when, occurrence), for the card first order.
  private(set) var drawn: [String: (at: Double, occ: String)] = [:]

  /// The occurrence key of a done card: its id and rev (the finish time and any Remind me in), else its time.
  static func occ(id: String, rev: String?, at: String?) -> String { "done:\(id)|\(rev ?? at ?? "")" }

  /// A tone "done" card arrives. home: it would come out of the island (the island is there and this kind goes to it).
  mutating func card(id: String, occ: String, json: String, cardAt: String?, home: Bool, now: Double) -> Act {
    prune(now)
    guard home else { return .show }
    if let c = claims[id], c.occ == nil || c.occ == occ {
      claims[id] = (c.at, c.opened, occ)
      if c.opened { return .drop }
      held[id] = Held(json: json, occ: occ, at: now, cardAt: cardAt)
      return .hold
    }
    drawn[id] = (now, occ)
    return .show
  }
  /// The island got a chat event it may open for (not quiet). Returns the occurrence of a done card with this id drawn a
  /// moment ago, which the caller takes back quietly (the island opens instead), or nil.
  mutating func event(id: String, now: Double) -> String? {
    prune(now)
    guard let d = drawn.removeValue(forKey: id) else { claims[id] = (now, false, nil); return nil }
    claims[id] = (now, false, d.occ)
    return d.occ
  }
  /// The island opened for it: the held card is dropped. Returns its occurrence to mark, or nil when none was held.
  mutating func opened(id: String, now: Double) -> String? {
    if let c = claims[id] { claims[id] = (c.at, true, c.occ) }
    return held.removeValue(forKey: id)?.occ
  }
  /// The island only glowed: no claim any more, and the held card (if any) is drawn now.
  mutating func glowed(id: String) -> Held? {
    claims[id] = nil
    return held.removeValue(forKey: id)
  }
  /// Held cards the island said nothing about in time: drawn now.
  mutating func due(now: Double) -> [(id: String, held: Held)] {
    let late = held.filter { now - $0.value.at >= DoneOnce.holdFor }.sorted { $0.value.at < $1.value.at }
    for (id, _) in late { held[id] = nil; claims[id] = nil }
    return late.map { (id: $0.key, held: $0.value) }
  }
  private mutating func prune(_ now: Double) {
    claims = claims.filter { now - $0.value.at < DoneOnce.claimFor }
    drawn = drawn.filter { now - $0.value.at < DoneOnce.claimFor }
  }
}
