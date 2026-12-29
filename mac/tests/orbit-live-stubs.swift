// The few pieces of Master that Sources/OrbitFeed.swift touches, stood in for tests/orbit-live-test.sh: a log that is kept
// in memory (so the test can read every line), the 1Password and Signal flag, and no Low power mode. Nothing here opens
// a window, asks macOS anything or reads a key.
import Cocoa

let IS_TEST_COPY = false
let logLock = NSLock()
var LOG: [String] = []
func masterLog(_ s: String) { logLock.lock(); LOG.append(s); logLock.unlock() }
enum Protected {
  static var front = false
  static func matches(_ id: String?) -> Bool { OrbitFeedCore.protected(id ?? "") }
}
enum AutoApprove {
  static func automation(_ bundleId: String, ask: Bool) -> OSStatus { fatalError("the live test never asks macOS anything") }
}
struct LowPowerState {}
final class LowPower {
  static let shared = LowPower()
  func onChange(_ fn: @escaping (LowPowerState) -> Void) { fn(LowPowerState()) }
  func asleep(_ id: String) -> Bool { false }
}
/// The self test's orbit area (Sources/OrbitSelfTest.swift) is not part of this test: the feed is the plain one.
enum OrbitTest {
  static let on = false
  static func feed() -> OrbitFeed { OrbitFeed() }
}
