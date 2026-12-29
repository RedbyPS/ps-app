import Foundation

// The New Year scene's place among the start scenes and its timing (the rule for the days: NewYearCore.swift). Pure, tested in
// tests/newyear-test.sh. Apart from CakeCore.swift, so nothing that builds on that file needs to know about the New Year.
extension CakeCore {
  /// The New Year in the snow's place, from the same moment on: it covers the screen exactly as long, the night goes up in the same
  /// 1.3 s, and only at the first start of the year its last lights drift on for newYearAfterSeconds, over the open desktop, every
  /// click going through. A still picture (Reduce Motion, Low Power) is never held: it fades softly the moment the app is ready.
  static func withNewYear(_ picked: CakeScene, _ year: NewYearCore.Scene) -> CakeScene { picked == .snow && year != .none ? .newYear : picked }
  static let newYearAfterSeconds = 2.2
  static let newYearStillFadeSeconds = 0.5
  static func newYearMotion(reduceMotion: Bool, macLowPower: Bool, masterLowPower: Bool) -> SnowMotion {
    reduceMotion || macLowPower || masterLowPower ? .still : .full
  }
  static func newYearWait(_ step: MasterStep, motion: SnowMotion, first: Bool) -> Double {
    switch step {
    case .loading, .flying: return snowWait(step, motion: motion)
    case .landed: return (motion == .still ? newYearStillFadeSeconds : snowClearSeconds + (first ? newYearAfterSeconds : 0.35)) + masterSlack
    }
  }
}
