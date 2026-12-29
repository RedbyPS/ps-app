import Foundation

// Master 1.88 (review finding 3): the bedtime card belongs to one unlock of one owner (web src/core/bedcheck.ts
// bedMessage). Each {type:"bedCheck"} names its session; "drop" means the vault locked or no owner is in it. A drop, or a
// session other than the one the Mac's card came from, takes away every card at once: the one on screen, one waiting, and
// one held for 1Password or Signal. A page from before 1.88 names no session: nothing changes for it.
enum BedSession {
  struct Step: Equatable {
    /// Take away every card now.
    var drop: Bool
    /// The session from now on.
    var next: String?
  }
  static func step(current: String?, sid: String?, drop: Bool) -> Step {
    if drop { return Step(drop: true, next: nil) }
    guard let sid, !sid.isEmpty, sid.count <= 64 else { return Step(drop: false, next: current) }
    return Step(drop: current != nil && current != sid, next: sid)
  }
  /// The page's message: (session id, drop).
  static func parse(_ msg: [String: Any]) -> (sid: String?, drop: Bool) {
    ((msg["sid"] as? String).flatMap { $0.isEmpty || $0.count > 64 ? nil : $0 }, (msg["drop"] as? Bool) == true)
  }
  /// The shown receipt: with the session it came from, so the page marks it only for that unlock of that owner.
  static func shown(_ key: String, session: String?) -> String { session.map { "shown|\(key)|\($0)" } ?? "shown|\(key)" }
}
