import Foundation

// 1.93 Grace (recovery-1.93-design.md section 4, the Kept versions screen): the Tab list asks the main page, which holds
// the vault, for the screen's rows, and the main page answers. Master only passes the text on, like the Clients relay
// (crm:request and crm:reply in main.swift): Tab list to main page, main page to Tab list, only while the vault is
// unlocked, never in a test copy, at most 64 KB each. The pages send projections only (titles, reasons, dates), never
// keys or sealed text; Master does not read or keep what passes. Nothing here looks at 1Password or Signal.
enum KeptRelayCore {
  static let maxBytes = 64 * 1024
  enum Route: Equatable { case toMain, toOverlay }

  /// Where a kept: message goes, or nil when it goes nowhere.
  /// 1.93 Grace round 2: only from the sending page's top frame, and only a JSON object whose type is the one routed.
  static func route(type: String, fromOverlay: Bool, fromMain: Bool, unlocked: Bool, selfTest: Bool, bytes: Int, mainFrame: Bool = false) -> Route? {
    guard unlocked, !selfTest, mainFrame, bytes <= maxBytes, fromOverlay != fromMain else { return nil }
    switch type {
    case "kept:request" where fromOverlay: return .toMain
    case "kept:reply" where fromMain: return .toOverlay
    default: return nil
    }
  }
}
