// Stand ins for the Sleep screen unit test (tests/sleepscreen-test.sh): nothing real is read, shown or asked.
import Foundation
import AppKit
func masterLog(_ s: String) {}
enum UpdatePaths { static let test = true }
enum Protected { static var front = false; static func matches(_ bundleId: String?) -> Bool { bundleId == "test.protected" } }
final class LowPower { static let shared = LowPower(); func asleep(_ kind: String) -> Bool { false } }
enum TouchLock { static func evaluate(_ reason: String, _ done: @escaping (Bool, String) -> Void) { done(false, "fake") } }
final class DND {
  static let shared = DND()
  var sleepSilencesSounds = false
  func mutes(_ kind: String) -> Bool { sleepSilencesSounds && kind == "sounds" }
}
final class AlarmOutputLease {
  enum Owner { case sleepAlarm, sleepPreview }
  static let shared = AlarmOutputLease()
  private(set) var requests = 0
  func acquire(owner: Owner, volume: Float?, onPreempt: @escaping () -> Void, completion: @escaping (UUID, Bool) -> Void) -> UUID? {
    requests += 1
    return nil
  }
  func release(_ token: UUID) { fatalError("Test copies must never acquire or release the sound output") }
}
enum Sfx {
  struct Tone { let f: Double; let to: Double?; let dur: Double; let peak: Double; let wave: Int; let at: Double }
  static func wav(_ tones: [Tone]) -> Data { Data() }
}
/// V1.43: the volume, brightness and fonts, faked: a test never touches the real ones. The fakes record what they were
/// asked so the test can check that Loud and Bright white put everything back.
enum SleepHW {
  static var bright: Float? = 0.4
  static var calls: [String] = []
  static func fontDir() -> URL? { nil }
  static func screenLocked() -> Bool { false }
  static func sleepDisplays(_ done: @escaping (Bool) -> Void) { fatalError("Do not touch the displays") }
  static func setQuiet(_ quiet: Bool, done: @escaping (Bool) -> Void) { fatalError("Do not touch audio") }
  static func brightness(_ d: CGDirectDisplayID) -> Float? { bright }
  @discardableResult static func setBrightness(_ d: CGDirectDisplayID, _ v: Float) -> Bool { calls.append("bright \(v)"); bright = v; return true }
}
