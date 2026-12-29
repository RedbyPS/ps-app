import Foundation

// Master 1.91 the island stage's own watch (the developer, 17 Dec 2026: "Sometimes Sleep does not appear after an explicit Sleep click", the
// island then invisible except its grey grab line, and only a restart cleared it). Pure values only, no window:
// tests/island-stage-watch-test.sh checks it on any Mac.
//
// What happened: the Sleep chooser opened on the check-in stage (IslandCheckIn.swift: "island check-in lull card out" and
// "lullaby chooser out" both logged), and the real island faded out under it (IslandModel.buzzOut), but the stage itself never
// reached the desktop in front. The stage is ONE window made once and used for every card for as long as Master runs, with the same
// every desktop behaviour as the island's own window. The island's window and the Dynamic Orb's panel already have a watchdog
// for exactly this (IslandRejoinCore.swift: macOS can stop counting a window as being on every desktop after a wake, an unlock
// or a screen lock, and only a new window mends it, which is why only a relaunch helped). The stage had none, so the chooser
// stayed logically open (a second Sleep press "changes nothing" while one is out) and the island stayed faded out behind a stage
// nobody could see, until a restart made new windows.
//
// Now, while the Sleep chooser is out (opened, not yet closing), its stage is looked at a moment after it is ordered in, after a
// desktop change, after a screens change and when Sleep is pressed again. Only the Sleep chooser (kind lull, with its owner's
// lost hook): every other card on the stage keeps its reviewed behaviour, untouched.
//  - Seen (ordered in, on the desktop in front, on a screen that exists): nothing to do, nothing written.
//  - Missing just after it was ordered in, put back or replaced: macOS gets its moment (settle) and it is looked at again.
//  - Missing: put back once on the same window, then once on a new window, as the island's watchdog does.
//  - Still missing, or its screen is gone (a new window cannot mend that): given up, within about two seconds of the chooser
//    opening. The stage goes at once with no sound, the island comes back (buzzOut cleared), and the chooser's own open state
//    goes with it (counted as cancelled), so a fresh Sleep press opens a new chooser.
//  - Gates first (read): while 1Password or Signal is in front (the stage is already going at once), under the lock screen,
//    Sleep mode or Sentry mode, or in a test copy (whose windows are parked off screen on purpose), no window or screen field is
//    even read, and nothing is done. Nothing while it is closing either.
//  - Every look is bound to the chooser it was started for (token): a late look never touches a newer chooser.
//  - In private mode it never puts the stage back or makes it a new window (nothing is brought onto the screen then): a missing
//    stage is only given up, which takes things away and shows nothing new.
// Bounded: at most one put back and one new window per chooser, then it stops. No timer runs while the stage is seen or closed.
struct StageWatchCore: Equatable {
  /// How long macOS gets after the stage is ordered in, put back or replaced before it is judged again (as IslandRejoinCore).
  static let settle = 0.6
  /// Put backs on the same window, then new windows, per chooser.
  static let maxRejoins = 1
  static let maxRebuilds = 1

  enum Action: Equatable { case none, wait, rejoin, rebuild, giveUp }
  struct Decision: Equatable {
    var action: Action
    /// Lines for ps.log (most often none).
    var logs: [String] = []
    /// Look again in this many seconds (nil: nothing to look at again).
    var recheckIn: Double?
  }
  struct Input: Equatable {
    /// The chooser this look was started for (StageWatchCore.opened).
    var token: Int
    /// The chooser is out on the stage and is not on its way back.
    var open: Bool
    var closing: Bool
    /// The stage's window is ordered in (NSWindow.isVisible).
    var ordered: Bool
    var onActiveSpace: Bool
    /// Its frame is on a screen that exists now.
    var onScreen: Bool
    var now: Double
    /// Private mode: nothing may be brought onto the screen, so a missing stage is given up, never put back.
    var noShow: Bool = false
  }
  /** The gates come before any read: gated (1Password or Signal in front, locked, Sleep mode, Sentry mode, a test copy), the
   *  window and screen fields are never read and there is nothing to look at. */
  static func read(gated: Bool, _ fields: () -> Input) -> Input? { gated ? nil : fields() }

  private(set) var missingSince: Double?
  private(set) var checks = 0
  private(set) var rejoins = 0
  private(set) var rebuilds = 0
  private(set) var lastFix = -Double.infinity
  private(set) var gaveUp = false
  private(set) var token = 0

  /// A chooser was just ordered in on the stage: a fresh watch bound to it, and macOS gets its moment.
  mutating func opened(now: Double, token: Int) { self = StageWatchCore(); lastFix = now; self.token = token }

  mutating func step(_ i: Input, why: String) -> Decision {
    if i.token != token || !i.open || i.closing || gaveUp { return Decision(action: .none, recheckIn: nil) }
    if i.ordered && i.onActiveSpace && i.onScreen {
      defer { missingSince = nil; checks = 0 }
      guard let since = missingSince else { return Decision(action: .none, recheckIn: nil) }
      let secs = Int((i.now - since).rounded())
      let made = rebuilds == 0 ? "" : ", on a new window"
      return Decision(action: .none, logs: ["Master island check-in: stage back on this desktop after \(checks) checks in \(secs) s\(made)"], recheckIn: nil)
    }
    // Missing. Just ordered in, put back or replaced: macOS has not had its moment yet.
    if i.now - lastFix < StageWatchCore.settle {
      if missingSince != nil { checks += 1 }
      return Decision(action: .wait, recheckIn: StageWatchCore.settle - (i.now - lastFix) + 0.05)
    }
    checks += 1
    var lines: [String] = []
    if missingSince == nil {
      missingSince = i.now
      lines.append("Master island check-in: stage not on screen (\(why)\(i.onScreen ? "" : ", its screen is gone"))")
    }
    // Its screen is gone: neither putting it back nor a new window can bring it to a screen that is not there.
    let mend = i.onScreen && !i.noShow
    if mend && rejoins < StageWatchCore.maxRejoins {
      rejoins += 1
      lastFix = i.now
      return Decision(action: .rejoin, logs: lines, recheckIn: StageWatchCore.settle + 0.05)
    }
    if mend && rebuilds < StageWatchCore.maxRebuilds {
      rebuilds += 1
      lastFix = i.now
      lines.append("Master island check-in: stage still not on screen after putting it back, making it a new window")
      return Decision(action: .rebuild, logs: lines, recheckIn: StageWatchCore.settle + 0.05)
    }
    gaveUp = true
    lines.append("Master island check-in: stage given up after \(checks) checks, the island is back")
    return Decision(action: .giveUp, logs: lines, recheckIn: nil)
  }
}
