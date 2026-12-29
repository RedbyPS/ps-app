import Foundation

// Master 1.87 one tick sound everywhere (the developer: "ticking a task anywhere must play the same tick sound as the Tab list"). The rules for the
// Mac's half, plain values only (tests/tick-sound-test.sh). The page's copy is web src/core/ticksound.ts tickSoundDecide;
// TickSound.swift plays what this decides. The choice comes from the page with the island's state ({"tick": {"name", "vol"}},
// core/ticksound.ts tickIsland): the Tab list's tick sound and volume, nothing when Off or muted. A tick sound from a page carries the
// task's id ({"type":"sfx","name":"done-pop","vol":0.4,"tick":"<id>"}), so the island and its page never play one tick twice.
enum TickSoundCore {
  /** The tick sounds Sfx.swift has (the same names as core/ticksound.ts nativeTickName). "done" is Classic. */
  static let names: Set<String> = ["done", "done-pop", "done-sparkle", "done-marimba", "done-rise", "done-bell"]
  /** One tick never plays twice: the same key within this long is the same tick heard twice (the page's TICK_ONCE_MS). */
  static let onceSeconds = 1.2

  struct Choice: Equatable { let name: String; let volume: Double }
  /** The page's choice from the island's state; nil when Off, muted, missing (an older page) or unreadable. */
  static func choice(_ v: Any?) -> Choice? {
    guard let d = v as? [String: Any], let name = d["name"] as? String, names.contains(name) else { return nil }
    guard let vol = (d["vol"] as? NSNumber)?.doubleValue, vol.isFinite, vol > 0 else { return nil }
    return Choice(name: name, volume: min(1, vol))
  }

  enum Verdict: String { case play, off, protectedFront, again, notTick }
  /** May this tick sound play now? `played`: when each key last played (TickSound keeps it). */
  static func decide(name: String?, volume: Double, key: String?, protectedFront: Bool, now: Double, played: [String: Double]) -> Verdict {
    guard let name else { return .off }
    guard names.contains(name) else { return .notTick }
    guard volume.isFinite, volume > 0 else { return .off }
    if protectedFront { return .protectedFront }
    if let key, !key.isEmpty, let last = played[key], now - last >= 0, now - last < onceSeconds { return .again }
    return .play
  }
  /** What is kept after a verdict: a play keeps its time, an untick forgets the key (its next tick is a new one). Kept small. */
  static func remember(_ played: [String: Double], key: String?, verdict: Verdict?, now: Double) -> [String: Double] {
    guard let key, !key.isEmpty else { return played }
    var p = played
    if verdict == nil { p[key] = nil; return p }   // an untick
    guard verdict == .play else { return p }
    p[key] = now
    if p.count > 200 { p = p.filter { now - $0.value < onceSeconds } }
    if p.count > 200 { p = Dictionary(uniqueKeysWithValues: p.sorted { $0.value > $1.value }.prefix(200).map { ($0.key, $0.value) }) }
    return p
  }
}
