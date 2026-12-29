import Foundation

// Tab blocked alert (Master 1.70, the developer 19 Nov 2026: "When Master sees Tab being held but the Tab overlay can't open, the island
// pops out with a fancy animation. It names the app that has taken over the Tab key and shows a few short steps to fix
// it."). The rules and the words only, with no macOS calls, so tests/tab-blocked-test.swift runs them offline.
// TabBlocked.swift asks macOS, watches for the hold and draws the card.
//
// When Master is blind to Tab (the keyboard tap hears nothing):
//  - Secure Input: an app has macOS Secure Input on (a password box), so macOS hands Master no keys. On 19 Nov it was
//    DuckDuckGo with a password box in front: Master said nothing, because a password box in the app in front was taken as
//    normal (SecureInputCore.stuck). The holder is named; 1Password and Signal never are ("a password app", no icon).
//  - Permission: Master lost its keyboard permission (not trusted), or macOS passes it no keys although it is (deaf).
// Never while: the switch is off, the Tab overlay is off, plain Tab is not one of the hold keys, the list is up or kept,
// Sleep mode or Sentry mode is up, Master's own window is in front, the app in front is on the ignore list, 1Password or
// Signal is in front (golden rule: Master reads nothing there, not even whether Tab is down), or Master itself holds Secure Input.
//
// How the hold is seen (TabBlocked.swift has the reasons):
//  - hotkey: SafePeek's plain Tab hotkey (a Carbon hotkey: macOS does the matching in the window server and tells Master only
//    "Tab went down" and "Tab came up"). Armed now also while the app in front holds Secure Input.
//  - keyState: the existing fallback for permission trouble while Secure Input is off.
// The first signal to see Tab held for `holdFor` fires the card, once per hold, rate limited.

enum TabBlockedCause: String, Equatable {
  case secureInput
  case permission
}

/// What Master knows right now (plain values).
struct TabBlockedFacts: Equatable {
  var on = true               // Settings: "Tell me when Tab is blocked"
  var enabled = true          // the Tab overlay is on
  var holdsTab = true         // plain Tab is one of the hold keys
  var trusted = true          // macOS lets Master see keys (AXIsProcessTrusted)
  var canPost = true          // macOS permits handing a quick Tab back to this app
  var deaf = false            // trusted, yet a fresh keyboard tap gets no keys while you type (TabWatch.deafCheck)
  var secureOn = false        // some app has Secure Input on
  var holderIsMe = false      // Master's own Sign in window holds it (you are typing the passphrase)
  var protectedFront = false  // 1Password or Signal is in front
  var shown = false           // the list is up
  var kept = false            // Keep overlay
  var sleepUp = false         // Sleep mode or Sentry mode
  var appActive = false       // Master's own Sign in window is in front
  var frontIgnored = false    // the app in front is on Master's "leave the key alone" list
  var testCopy = false
}

/// The card's words (no em or en dashes; the tests check).
struct TabBlockedText: Equatable {
  var title: String
  var line: String
  var steps: [String]
  var button: TabBlockedAction? // nil: only OK
}

enum TabBlockedAction: String, Equatable {
  case settings = "Open Settings"
  case useTab = "Use Tab with Master"
}

/// Master 1.90 (the developer, 13 Dec 2026): the card after Master restored Hold Tab by itself in an app approved before, which turned
/// Secure Input on again. Once per episode (SafePeekCore.FrontConsents). Two choices, plus its x and Esc (Keep).
struct TabRestoredText: Equatable {
  var title: String
  var line: String
  var steps: [String]
  var give: String        // "Give Tab to {app}": Master leaves Tab to that app
  var keep: String        // "Keep Tab with Master": the card goes, Hold Tab keeps working
  var giveHint: String    // VoiceOver hints
  var keepHint: String
  var label: String       // VoiceOver: the card as a whole
}

enum TabRestoredAction: String, Equatable {
  case give, keep
}

/// Who holds Secure Input, as the card says it.
enum TabBlockedHolder: Equatable {
  case app(String)            // a name Master may say
  case secureEntry(String)    // a terminal with Secure Keyboard Entry switched on in its own menu (it stays on)
  case lockScreen
  case passwordApp            // 1Password or Signal: never named, no icon
  case unknown
}

/// What the card remembers between shows.
struct TabBlockedMemo: Equatable {
  var lastShown = -Double.greatestFiniteMagnitude
  var closedKey: String?
  var closedAt = -Double.greatestFiniteMagnitude
}

enum TabBlockedCore {
  /// Tab held this long (seconds) with the list not up: the card. The list itself opens after 0.18 s (HOLD_SECONDS).
  static let holdFor: Double = 0.5
  /// The key state poll's beat while Master is blind (seconds). Only while blind, so a Mac where nothing is wrong never polls.
  static let pollEvery: Double = 0.08
  /// No two cards closer than this (seconds).
  static let gap: Double = 3
  /// Closed with Esc, its x or OK: the same cause and app stay quiet this long (seconds). Short on purpose: a hold
  /// that does nothing for long is the silence this card exists to end.
  static let quietAfterClose: Double = 10
  /// "Tab works again" stays this long, then goes by itself (seconds).
  static let fixedFor: Double = 2.5
  /// The app in front must hold Secure Input this long before SafePeek takes Tab to watch for a hold (seconds).
  static let frontAfter: Double = 2
  /// The name of the pane in System Settings, Privacy and Security. macOS 27 renamed Accessibility: its own English
  /// string for ACCESSIBILITY (SecurityPrivacyExtension.appex, checked on 27.2.1) is the one below, as Installer.axPane.
  /// macOS 27.3 splits that pane into System & App Protection Override and Accessibility (Apple's 27.3 release notes,
  /// 192585326; support article 149699). On a 27.3 Mac (26C62) the same ACCESSIBILITY string now reads "System & App
  /// Protection Override", and the assistive apps list is a new key (ACCESSIBILITY_APPS, "Accessibility", anchor
  /// Privacy_AccessibilityApps), so Master's pane is the override one (DRAFT words, pending the developer; v191/macos273-report.md).
  static func paneName(macOSMajor: Int, minor: Int = 0) -> String {
    if macOSMajor > 27 || (macOSMajor == 27 && minor >= 3) { return splitPanes }
    return macOSMajor >= 27 ? "Device Control and Data Access" : "Accessibility"
  }
  static func paneName(_ v: OperatingSystemVersion) -> String { paneName(macOSMajor: v.majorVersion, minor: v.minorVersion) }
  /// DRAFT (macOS 27.3 and later): the system's own name for the ACCESSIBILITY pane, read on macOS 27.3 (26C62).
  static let splitPanes = "System & App Protection Override"
  /// The pane that holds system audio capture (the mixer): "Screen Recording" on macOS 13, "Screen & System Audio
  /// Recording" from macOS 14 (Apple's Mac User Guide, Change Privacy & Security settings, versions 13, 14, 15, 26, 27).
  static func audioPaneName(macOSMajor: Int) -> String { macOSMajor >= 14 ? "Screen & System Audio Recording" : "Screen Recording" }

  /// Why Master is blind to Tab right now, or nil when it is not (or the card must stay out of the way).
  static func blind(_ f: TabBlockedFacts) -> TabBlockedCause? {
    guard f.on, f.enabled, f.holdsTab, !f.testCopy else { return nil }
    if f.protectedFront || f.shown || f.kept || f.sleepUp || f.appActive || f.frontIgnored { return nil }
    if f.holderIsMe && f.secureOn { return nil }
    if !f.trusted || !f.canPost { return .permission }
    if f.secureOn { return .secureInput }
    if f.deaf { return .permission }
    return nil
  }

  static func pollForHold(_ f: TabBlockedFacts) -> Bool { !f.secureOn && blind(f) == .permission }

  /// Terminals whose app menu has "Secure Keyboard Entry": while it is ticked they hold Secure Input all the time.
  static let secureEntryApps: Set<String> = ["com.apple.Terminal", "com.googlecode.iterm2", "com.mitchellh.ghostty"]

  /// The holder from SecureInputCore.label's answer ("the lock screen", "a password app", "another app" or a name).
  static func holder(label: String, appName: String, bundleId: String? = nil) -> TabBlockedHolder {
    switch label {
    case "the lock screen": return .lockScreen
    case "a password app": return .passwordApp
    case "another app", "", appName: return .unknown
    default: return bundleId.map { secureEntryApps.contains($0) } == true ? .secureEntry(label) : .app(label)
    }
  }

  /// Rate limit: true when a card may come up now for `key` (the cause and the holder).
  static func allow(key: String, now: Double, memo: TabBlockedMemo, up: Bool) -> Bool {
    if up { return false }
    if now - memo.lastShown < gap { return false }
    if memo.closedKey == key && now - memo.closedAt < quietAfterClose { return false }
    return true
  }
  static func shown(_ m: TabBlockedMemo, now: Double) -> TabBlockedMemo { var m = m; m.lastShown = now; return m }
  static func closed(_ m: TabBlockedMemo, key: String, now: Double) -> TabBlockedMemo { var m = m; m.closedKey = key; m.closedAt = now; return m }

  /// The key the rate limit and the log use. Never a protected app's name: the holder is already neutral by then.
  static func key(_ cause: TabBlockedCause, _ h: TabBlockedHolder?) -> String {
    switch (cause, h) {
    case (.permission, _): return "permission"
    case (_, .app(let n)?), (_, .secureEntry(let n)?): return "secure:" + n
    case (_, .lockScreen?): return "secure:lock"
    case (_, .passwordApp?): return "secure:password"
    default: return "secure:unknown"
    }
  }

  /// The card's words.
  static func text(_ cause: TabBlockedCause, holder: TabBlockedHolder?, appName: String, pane: String,
                   offer: Bool = false, unavailable: Bool = false) -> TabBlockedText {
    let hides = "which hides your keys from \(appName)."
    let again = "Then hold Tab again."
    switch cause {
    case .permission:
      let title: String
      switch holder {
      case .app(let n)?, .secureEntry(let n)?: title = "\(n) is blocking Tab"
      default: title = "\(appName) can't see the Tab key"
      }
      return TabBlockedText(title: title,
                            line: "macOS turned off its keyboard permission.",
                            steps: ["Click Open Settings.", "Find \(appName) in \(pane).", "Turn it off, then on again."],
                            button: .settings)
    case .secureInput:
      let offerSteps = ["Allow \(appName) to listen for a plain Tab hold here.", "Then hold Tab to open \(appName).", "Quick taps go to your app when macOS allows it."]
      let unavailableSteps = ["\(appName) couldn't register the Tab shortcut.", "Switch apps or leave the secure field, then hold Tab."]
      let button: TabBlockedAction? = offer ? .useTab : nil
      switch holder ?? .unknown {
      case .app(let n):
        return TabBlockedText(title: "\(n) is blocking Tab", line: "It turned on Secure Input, \(hides)",
                              steps: unavailable ? unavailableSteps : offer ? offerSteps :
                                ["Click outside the password box in \(n).", "Or switch to another app.", again], button: button)
      case .secureEntry(let n):
        return TabBlockedText(title: "\(n) is blocking Tab", line: "Its Secure Keyboard Entry is on, \(hides)",
                              steps: unavailable ? unavailableSteps : offer ? offerSteps :
                                ["Switch to another app.", again], button: button)
      case .passwordApp:
        return TabBlockedText(title: "A password app is blocking Tab", line: "It turned on Secure Input, \(hides)",
                              steps: ["Click outside the password box in your password app.", "Or lock it or quit it.", again], button: nil)
      case .lockScreen:
        return TabBlockedText(title: "macOS is blocking Tab", line: "The lock screen left Secure Input on, \(hides)",
                              steps: ["Lock your Mac with Control Command Q.", "Unlock it with your password.", again], button: nil)
      case .unknown:
        return TabBlockedText(title: "Another app is blocking Tab", line: "Secure Input is on, \(hides)",
                              steps: ["Click outside any password box.", "Or lock your Mac with Control Command Q, then unlock it.", again], button: nil)
      }
    }
  }

  static let ok = "OK"
  static let fixed = "Tab works again"
  static let closeHelp = "Close (Esc)"
  static let closeLabel = "Close"

  /// Master 1.90: the restored card's words. `app` is the approved app's own name (never 1Password or Signal: they are
  /// never approved), `appName` Master's short name. A long app name reads "this app" on the buttons so they fit.
  static func restoredText(app: String, appName: String) -> TabRestoredText {
    let name = app.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "this app" : String(app.prefix(40))
    let short = name.count <= 18 ? name : "this app"
    let title = "\(appName) restored Hold Tab in \(name)"
    // True on both ways back: Secure Input off and on again, or the shortcut refused by macOS and registered again.
    let line = "Secure Input is on in \(name). \(appName) restored the Hold Tab shortcut automatically."
    return TabRestoredText(title: title, line: line,
                           steps: ["Hold Tab to open \(appName) here.", "Quick taps go to \(name) when macOS allows it."],
                           give: "Give Tab to \(short)", keep: "Keep Tab with \(appName)",
                           giveHint: "\(appName) stops listening for Tab in \(name) until it quits or you switch the Tab overlay off and on.",
                           keepHint: "Closes this card. Hold Tab keeps working in \(name).",
                           label: "\(title). \(line)")
  }

  /// Log lines. The holder part is the card's own wording, so 1Password and Signal are never in the log.
  static func logShow(_ cause: TabBlockedCause, holder: TabBlockedHolder?, signal: String) -> String {
    let who: String
    switch holder {
    case .app(let n)?, .secureEntry(let n)?: who = n
    case .lockScreen?: who = "the lock screen"
    case .passwordApp?: who = "a password app"
    default: who = cause == .permission ? "no permission" : "an unknown app"
    }
    return "Master tab blocked: Tab held \(holdFor) s and the list could not open (\(cause.rawValue), \(who), seen by \(signal)), showing the card"
  }
}

/// One hold of Tab, sample by sample: true once per hold, when it has been down `after` seconds without a break.
struct TabHoldClock {
  private(set) var since: Double?
  private(set) var fired = false
  mutating func step(down: Bool, now: Double, after: Double = TabBlockedCore.holdFor) -> Bool {
    guard down else { since = nil; fired = false; return false }
    if since == nil { since = now }
    if !fired, let s = since, now - s >= after { fired = true; return true }
    return false
  }
  mutating func reset() { since = nil; fired = false }
}
