import AppKit
import SwiftUI
import WebKit

// Stand-ins for the big files the website rules touch, each line as it is written there (tests/siterules-compile-test.sh checks that those lines
// still stand in them). So the rules' own files can be compiled in seconds, without the whole app.
final class ClickThroughWebView: WKWebView {}
func masterLog(_ s: String) {}
enum Mic { static var inUse: Bool { false } }
enum Owner { static var red: Bool { true } }
final class PrivateHold { static let shared = PrivateHold(); var on: Bool { false } }
enum MacState { static func screenSharing() -> Bool { false } }
final class SleepScreen { static let shared = SleepScreen(); private(set) var isUp = false }
final class Sentry { static let shared = Sentry(); var engaged: Bool { false } }
final class Afk { static let shared = Afk(); var watching: Date? { nil } }
enum SRRunState: String { case off, idle, starting, recording, paused, stopping }
struct SRSnapshot { var state: SRRunState = .idle }
final class SRController { private(set) var snapshot = SRSnapshot() }
final class ScreenRec { static let shared = ScreenRec(); private(set) var controller: SRController! }
enum APCore { static func isCall(micRunning: Bool, runningSince: Double?, now: Double) -> Bool { false } }
final class IslandHost<C: View>: NSHostingView<C> {}
final class IslandModel: ObservableObject { var geo = IslandGeo(); var inBar: Bool { false }; var pill: Bool { false } }
final class Island {
  static let shared = Island()
  let model = IslandModel()
  var fullScreenNow: Bool { false }
  func settle() {}
  func swell(_ big: Bool) {}
  func moment(_ m: IslandMoment) {}
  func shapeOnScreen() -> NSRect? { nil }
  func mayMove(_ w: NSWindow, inset: CGFloat, shown: Bool, again: @escaping () -> Void) -> Bool { true }
}
