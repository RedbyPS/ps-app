import Foundation
import CoreGraphics

// Master 1.90: the End day card on every desktop (the developer, 15 Dec 2026: the End day now? card showed for a moment on a desktop
// switch, then fell behind or went before it could be clicked). Pure values only: tests/dayspace-test.sh checks them.
//
// From the code (DayCountdown.swift, DayCardWindow): the card's window is made once and kept for the life of Master, with the
// island's own every desktop behaviour (IslandPlace.spaces). It was ordered in only when a card showed, and nothing looked
// at it again: no desktop, screen, wake or unlock notice, and the page's minute resend returns early for the same open
// card. The island had the same window state go wrong (IslandRejoinCore.swift: macOS can stop keeping one window on every
// desktop after a wake, unlock or lock, and reordering that same window does not mend it), and its watchdog never covered
// the card. A card window left on the old desktop slides away with it on a switch: seen for a moment, then gone.
// Over a full screen app the island steps out of the Dock and orders its own window in again (Island.setPresence); the
// card's window was not ordered in again then. And on a screen change the card kept its old frame unless the island moved.
//
// Now (DayCardWindow.followSpace): the island's watchdog, as it is (settle, put back once, then a new window at most
// every 30 s and 4 an hour), with the card's own name in the lines; one put back when the island steps in or out of the
// Dock; and the card placed again from the real island (or the stand-in place) when its screen changed or went.
// Nothing here answers, snoozes, closes or opens a card.
enum DayCardSpaceCore {
  /// The card is meant to be on screen: open, its window ordered in, and not on its way back into the island.
  static func watched(open: Bool, windowVisible: Bool, closing: Bool) -> Bool { open && windowVisible && !closing }

  /// Sentry mode, the Sleep mode screen or the lock screen is over everything: nothing is looked at or ordered in.
  static func paused(held: Bool, locked: Bool) -> Bool { held || locked }

  /// The watchdog's input for the card (never dragged: the card cannot be moved by hand).
  static func input(open: Bool, windowVisible: Bool, closing: Bool, onActiveSpace: Bool, held: Bool, locked: Bool, now: Double) -> IslandRejoinCore.Input {
    IslandRejoinCore.Input(visible: watched(open: open, windowVisible: windowVisible, closing: closing), onActiveSpace: onActiveSpace,
                           dragging: false, paused: paused(held: held, locked: locked), now: now)
  }

  /// The island stepped out of the Dock for a full screen app, or back in, and put its own window back then: the open card,
  /// missing from the desktop in front, is put back once with it (once per change, so it can never loop).
  static func nudge(presenceChanged: Bool, watched: Bool, onActiveSpace: Bool, paused: Bool) -> Bool {
    presenceChanged && watched && !onActiveSpace && !paused
  }

  /// The watchdog's lines carry the card's own name.
  static let who = "Master day card"
  static func lines(_ logs: [String]) -> [String] {
    logs.map { $0.hasPrefix("Master island:") ? who + ":" + $0.dropFirst("Master island:".count) : $0 }
  }

  /// Where the open card goes after a desktop or screen change, or nil to leave it where it is.
  ///  - Under the real island (not the stand-in) while the island is on screen: just below it, wherever it is now.
  ///  - Else (the stand-in's place, or the island went after the card came out): it stays put, unless the screen it was
  ///    placed on is gone, moved or resized; then it goes to the same place on the screen in use now.
  static func placeAgain(open: Bool, closing: Bool, standIn: Bool, anchored: Bool, current: CGRect, target: CGRect,
                         placedOn: CGRect?, screens: [CGRect]) -> CGRect? {
    guard open, !closing, current != target else { return nil }
    if !standIn && anchored { return target }
    if let s = placedOn, screens.contains(s) { return nil }
    return target
  }
}
