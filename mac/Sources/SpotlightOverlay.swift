import Cocoa
import Carbon

struct SpotlightShortcut: Equatable {
  static let modifiers: CGEventFlags = [.maskCommand, .maskControl, .maskAlternate, .maskShift, .maskSecondaryFn]
  static let defaultChord = Self(key: Int64(kVK_Space), flags: .maskCommand)
  let key: Int64
  let flags: CGEventFlags

  func matches(_ code: Int64, _ actual: CGEventFlags) -> Bool {
    code == key && actual.intersection(Self.modifiers) == flags
  }

  func matchesCarbon(key code: Int, modifiers: UInt32) -> Bool {
    var actual = CGEventFlags()
    if modifiers & UInt32(cmdKey) != 0 { actual.insert(.maskCommand) }
    if modifiers & UInt32(controlKey) != 0 { actual.insert(.maskControl) }
    if modifiers & UInt32(optionKey) != 0 { actual.insert(.maskAlternate) }
    if modifiers & UInt32(shiftKey) != 0 { actual.insert(.maskShift) }
    return matches(Int64(code), actual)
  }

  /// ID 64 is Show Spotlight search. ID 65 is Finder search. Use the recorded virtual key
  /// rather than translating the accompanying character through the current input source.
  static func configured(_ entry: Any?) -> Self? {
    guard let entry else { return defaultChord }
    guard let entry = entry as? [String: Any], entry["enabled"] as? Bool == true,
          let value = entry["value"] as? [String: Any], value["type"] as? String == "standard",
          let p = value["parameters"] as? [Int], p.count == 3, (0...127).contains(p[1]),
          let flags = UInt64(exactly: p[2]) else { return nil }
    return Self(key: Int64(p[1]), flags: CGEventFlags(rawValue: flags).intersection(modifiers))
  }

  static func read() -> Self? {
    let domain = "com.apple.symbolichotkeys" as CFString
    CFPreferencesAppSynchronize(domain)
    let keys = CFPreferencesCopyAppValue("AppleSymbolicHotKeys" as CFString, domain) as? [String: Any]
    return configured(keys?["64"])
  }
}

/// A shortcut, system event or key focus loss can start a handoff.
/// Once open, keep yielding until it leaves. A disabled or unavailable invocation times out.
struct SpotlightHandoff {
  private var deadline: TimeInterval?
  private var misses = 0
  private(set) var yielding = false
  var watching: Bool { deadline != nil || yielding }

  mutating func watch(at now: TimeInterval, shortcut: Bool) {
    if !watching || deadline != nil { deadline = now + 0.8 }
    if shortcut { yielding = true }
  }

  mutating func sample(visible: Bool, at now: TimeInterval) {
    if visible {
      yielding = true
      deadline = nil
      misses = 0
    } else if let deadline {
      if now >= deadline { self = Self() }
    } else if yielding {
      misses += 1
      if misses == 2 { self = Self() }
    }
  }
}

enum SpotlightSystem {
  static let bundleID = "com.apple.Spotlight"
  // NX_SYSDEFINED uses event type 14. Let the OS interpret hardware keys. F4 as an ordinary
  // function key, brightness keys and other system events must keep their existing behavior.
  static let systemDefined = CGEventType(rawValue: UInt32(NSEvent.EventType.systemDefined.rawValue))!
  static let queue = DispatchQueue(label: "ps.spotlight", qos: .userInitiated)

  /// Spotlight can take key focus as an agent without becoming the frontmost application.
  /// Query on-screen windows only for its own connection. Never enumerate other apps' windows.
  private typealias FindProcess = @convention(c) (pid_t, UnsafeMutablePointer<ProcessSerialNumber>) -> Int32
  private typealias MainConnection = @convention(c) () -> Int32
  private typealias FindConnection = @convention(c) (Int32, UnsafePointer<ProcessSerialNumber>, UnsafeMutablePointer<Int32>) -> Int32
  private typealias FindWindows = @convention(c) (Int32, Int32, Int32, UnsafeMutablePointer<CGWindowID>, UnsafeMutablePointer<Int32>) -> Int32
  private static let symbols = UnsafeMutableRawPointer(bitPattern: -2)
  private static let findProcess = dlsym(symbols, "GetProcessForPID").map { unsafeBitCast($0, to: FindProcess.self) }
  private static let connection = dlsym(symbols, "CGSMainConnectionID").map { unsafeBitCast($0, to: MainConnection.self) }
  private static let findConnection = dlsym(symbols, "CGSGetConnectionIDForPSN").map { unsafeBitCast($0, to: FindConnection.self) }
  private static let findWindows = dlsym(symbols, "CGSGetOnScreenWindowList").map { unsafeBitCast($0, to: FindWindows.self) }

  static func visible() -> Bool {
    guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).first else { return false }
    guard let findProcess, let connection, let findConnection, let findWindows else { return app.isActive }
    var psn = ProcessSerialNumber()
    var owner: Int32 = 0
    let caller = connection()
    guard findProcess(app.processIdentifier, &psn) == noErr,
          findConnection(caller, &psn, &owner) == 0, owner > 0, owner != caller else { return app.isActive }
    var ids = [CGWindowID](repeating: 0, count: 16)
    var count: Int32 = 0
    guard findWindows(caller, owner, Int32(ids.count), &ids, &count) == 0 else { return app.isActive }
    guard count > 0 else { return false }
    let numbers = ids.prefix(Int(count)).filter { $0 != kCGNullWindowID }.map { NSNumber(value: $0) }
    guard let windows = CGWindowListCreateDescriptionFromArray(numbers as CFArray) as? [[String: Any]] else { return app.isActive }
    return windows.contains { info in
      guard info[kCGWindowOwnerPID as String] as? pid_t == app.processIdentifier,
            let bounds = info[kCGWindowBounds as String] as? [String: CGFloat] else { return false }
      return (bounds["Width"] ?? 0) > 2 && (bounds["Height"] ?? 0) > 2 && (info[kCGWindowAlpha as String] as? Double ?? 1) > 0.01
    }
  }
}

/// TabWatch's hold state (main.swift). Plain values, so the routing below is tested without a keyboard tap.
enum TabHoldState { case idle, pending, showing, swallowUp, passUp, optPending, optShowing }

/// The keys a Tab overlay hold already took: the key holding the list (Tab, a hold key or a chord's first key),
/// a swallowed add key (Tab+1) and a chord's second key. Their repeats and key up stay Master's whichever way keys are
/// routed (handed to Spotlight, the watchdog while main is busy, or Spotlight closed before the key went up), and
/// letting go ends the hold as usual. Every other key passes at once. Tap thread, under TabWatch's lock.
struct HeldKeys {
  var state: TabHoldState
  var holdKey: Int64
  var addKey: Int64?
  var dotKey: Int64?
  /// released: the hold that showed the list ended (hide it unless pinned, as on any release).
  enum Out: Equatable { case pass, swallow, released }

  /// Spotlight takes over: a hold still waiting never opens, and its key stays Master's until it goes up.
  static func yielded(_ state: TabHoldState) -> TabHoldState {
    switch state {
    case .pending: return .swallowUp
    case .optPending: return .idle
    default: return state
    }
  }
  /// Main busy for over a second: a hold still waiting goes out at once (TabWatch sends its key on), one already
  /// holding the list keeps its keys.
  static func stalled(_ state: TabHoldState) -> TabHoldState {
    state == .pending || state == .optPending ? .idle : state
  }

  mutating func key(down: Bool, code: Int64, repeating: Bool) -> Out {
    if down {
      // A fresh press means its key up was lost: it is typing.
      guard repeating else { return .pass }
      let held = (code == holdKey && (state == .showing || state == .swallowUp)) || code == addKey || code == dotKey
      return held ? .swallow : .pass
    }
    if code == addKey { addKey = nil; return .swallow }
    if code == dotKey { dotKey = nil; return .swallow }
    guard code == holdKey else { return .pass }
    switch state {
    case .showing: state = .idle; return .released
    case .swallowUp: state = .idle; return .swallow
    case .passUp: state = .idle; return .pass
    default: return .pass
    }
  }
}
