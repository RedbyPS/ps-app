import Foundation
import CoreGraphics

// Master 1.90: the developer saw the Dynamic Orb disappear on a screen switch. Which kind of switch is not known, so every path the
// code has for one is covered: a desktop change, a full screen app, another display. Pure values, no windows:
// tests/orb-rejoin-test.sh checks it on any Mac.
//
// What the code did (Orbit.swift before 1.90), read from the code:
//  - A desktop change (and going into or out of a full screen app, which is a desktop change too) placed the orb again,
//    and the panel was ordered in only when it was not visible (`!isVisible`). macOS can leave a panel that joins every
//    desktop visible but off the desktop in front (the island's own bug, Master 1.71, IslandRejoinCore.swift). Nothing in
//    that path ordered such a panel in again (setting its frame does not), and the display link (OrbTicker) stops once
//    everything rests, so nothing looked again by itself; only hiding the panel and showing it again would order it in.
//  - A display added, removed or rearranged: the panel's frame was set again only when its rectangle on the screen
//    changed. The same rectangle on another screen (or on the same screen moved in the global space) kept the old global
//    frame, which can be on a display that is gone. The display link also stayed on the screen it was started on.
//
// Now the orb has the island's watchdog (IslandRejoinCore, shared: settle, put back once, then a new window a few times
// an hour at most, a few lines in ps.log), and the frame is set again whenever the screen under it changed.
// It never shows an orb the rest of the code hides: nothing is looked at unless the orb is drawn (`orbOn`: never while
// tucked in the island, which owns it then) and its panel is ordered in, and nothing while it steps aside (1Password or
// Signal in front, Sleep, Lullaby, Sentry, the screen saver, the lock screen) or while the pointer holds it (then it
// looks again when the pointer lets go: Orbit.followAfterRelease). Which screen the orb lives on is unchanged (Orbit.pickScreen).

/// The display the orb lives on (Orbit.pickScreen chooses it, by the island's rule).
struct OrbDisplay: Equatable {
  /// The display's number (NSScreenNumber), so the same display is known again when its frame changes.
  var id: UInt32
  /// Its frame in the global screen space.
  var frame: CGRect
}

enum OrbScreenCore {
  /// The orb's screen is now another display, or the same display moved or resized in the global space: the panel's
  /// global frame and the display link were made for the old one.
  static func moved(from old: OrbDisplay?, to new: OrbDisplay?) -> Bool { old != new }

  /// The panel's frame must be set again: what is drawn changed (`rect` against `placed`), the screen it was placed on
  /// changed (the same rectangle on another screen is another place), or it is ordered out.
  /// Before Master 1.90 this was `rect != placed || !visible`, which kept a stale frame after a display change.
  static func needsFrame<R: Equatable>(rect: R, placed: R?, screen: CGRect, placedOn: CGRect?, visible: Bool) -> Bool {
    rect != placed || screen != placedOn || !visible
  }

  /// What the frame code itself does about showing the panel: order it in only when it is ordered out. A panel that is
  /// ordered in but missing from the desktop in front is the watchdog's (`rejoinInput`), never a second order in here.
  static func orderIn(visible: Bool) -> Bool { !visible }

  /// The watchdog's view of the orb's panel.
  /// - panelVisible / onActiveSpace: NSWindow.isVisible and isOnActiveSpace.
  /// - orbOn: the engine draws the circle (false while it rests in the island: the island owns it then, no double show).
  /// - blocked: Orbit.isBlocked (1Password or Signal in front, Sleep, Lullaby, Sentry, the screen saver, the lock screen).
  /// - held: the pointer has it (pressed, held, dragged, or a chat picked up).
  static func rejoinInput(panelVisible: Bool, onActiveSpace: Bool, orbOn: Bool, blocked: Bool, held: Bool, now: Double) -> IslandRejoinCore.Input {
    IslandRejoinCore.Input(visible: panelVisible && orbOn && !blocked, onActiveSpace: onActiveSpace, dragging: held, paused: blocked, now: now)
  }
}
