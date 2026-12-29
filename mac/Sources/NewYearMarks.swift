import Foundation

// The New Year's one switch and the years this Mac has seen (NewYear.swift uses it). No window and nothing on screen, so all of it is
// tested outside the app (tests/newyear-test.sh). The mark is written before the scene is shown, so two starts can never both be the
// first, and it is given back if the scene never came on screen. If it cannot be kept, the scene may come again; no start ever waits.
final class NewYearMarks {
  let exists: Bool, trying: Bool, store: UserDefaults?
  private var taken: Int?
  init(version: String?, flag: String?, trying: Bool, store: UserDefaults?) {
    exists = NewYearCore.exists(version: version, flag: flag); self.trying = trying; self.store = store
  }

  /// The scene for this start. replay: from Settings, which changes no mark and shows the whole one while it is the season.
  func start(replay: Bool, now: Date = Date()) -> NewYearCore.Scene {
    taken = nil   // what an earlier start took is settled: a replay that never shows must not give that one back
    guard exists else { return .none }
    if trying { return .full }
    let day = NewYearCore.day(now, TimeZone.current)
    if replay { return NewYearCore.scene(day, seen: []) }
    let raw = store?.string(forKey: NewYearCore.seenKey), scene = NewYearCore.scene(day, seen: NewYearCore.read(raw))
    if scene == .full, let y = day?.y { store?.set(NewYearCore.adding(raw, y), forKey: NewYearCore.seenKey); taken = y }
    return scene
  }
  /// The whole scene never came on screen: the next start is the first one again.
  func unseen() {
    guard let y = taken else { return }
    taken = nil
    store?.set(NewYearCore.dropping(store?.string(forKey: NewYearCore.seenKey), y), forKey: NewYearCore.seenKey)
  }
}
