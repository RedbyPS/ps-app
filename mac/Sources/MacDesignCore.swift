import Foundation

// 2.00 (the developer, 23 Dec 2026: "make it so you can toggle it on and off ... if they don't like the new design they can go back to
// the old design"): the choice between the two Mac designs, as the shell keeps it. The switch itself is the Tab list's
// (web src/master/mac/on.ts): the page sends {type:"macDesign", on: true | false} at its start and at each change.
// The shell keeps the answer on this Mac, passes a change on to its other pages with the same message, and draws the Dynamic
// Island and the corner cards by it (MacLook.swift). Pure: no window, no page, nothing saved (tests/mac-design-test.sh).
enum MacDesignCore {
  static let type = "macDesign"
  /// This Mac's kept choice (UserDefaults, true: the new design), and the build's flag (Info.plist, written by build.sh).
  static let key = "mac.design.new", flagKey = "MasterMacDesign"

  /// Is there a new design in this build at all? The same rule as the page's MAC_SWITCH: from version 1.94 by itself, "1" in an
  /// earlier version, "0" takes the design and the choice away. No: the app is 1.93, whatever was kept or a page says.
  static func exists(version: String?, flag: String?) -> Bool {
    if let flag, !flag.isEmpty { return flag == "1" }
    let v = version ?? "", name = v.first == "V" ? v.dropFirst() : v[...]
    guard let dot = name.firstIndex(of: "."), let major = Int(name[..<dot]) else { return false }
    let after = name[name.index(after: dot)...].prefix { $0.isASCII && $0.isNumber }
    return !after.isEmpty && (major > 1 || (major == 1 && after.count == 2 && (Int(after) ?? 0) >= 94))
  }
  /// What to draw from the first moment of a start, before any page is up: the kept choice, else the new design.
  static func start(exists: Bool, kept: Any?) -> Bool { exists && (bool(kept) ?? true) }

  /// The choice in a message, or nil for one that does not count: only the app's own two pages may say it (the main page and
  /// the Tab list), from the page itself and never a frame in it, with a real true or false.
  static func choice(_ msg: [String: Any], exists: Bool, ownPage: Bool, mainFrame: Bool) -> Bool? {
    guard exists, ownPage, mainFrame, msg["type"] as? String == type else { return nil }
    return bool(msg["on"])
  }
  /// The same message for the other pages. They take it and never send it back.
  static func json(_ on: Bool) -> String { #"{"type":"\#(type)","on":\#(on)}"# }

  /// A real true or false: never 1, "true" or a missing value.
  private static func bool(_ v: Any?) -> Bool? {
    guard let n = v as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { return nil }
    return n.boolValue
  }
}

/// The choice on this Mac. Main thread, like everything that draws.
final class MacDesign {
  static let shared = MacDesign()
  let exists: Bool
  private(set) var on: Bool
  private let store: UserDefaults?

  /// store nil: nothing is read or kept (a self test copy, so a test never changes the real choice).
  init(version: String? = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
       flag: String? = Bundle.main.object(forInfoDictionaryKey: MacDesignCore.flagKey) as? String,
       store: UserDefaults? = ProcessInfo.processInfo.environment["PS_SELFTEST"] == nil ? .standard : nil) {
    self.store = store
    exists = MacDesignCore.exists(version: version, flag: flag)
    on = MacDesignCore.start(exists: exists, kept: store?.object(forKey: MacDesignCore.key))
  }
  /// A page's word. Kept every time it counts (also the first, so a later start agrees with the pages); the new choice comes
  /// back only when it changed.
  func heard(_ msg: [String: Any], ownPage: Bool, mainFrame: Bool) -> Bool? {
    guard let next = MacDesignCore.choice(msg, exists: exists, ownPage: ownPage, mainFrame: mainFrame) else { return nil }
    store?.set(next, forKey: MacDesignCore.key)
    guard next != on else { return nil }
    on = next
    return next
  }
}
