import AppKit
import SwiftUI

// The Unable to launch card (the developer's addition, 1.88 orbfix): when Launch in CLI cannot start a chat, the Dynamic Island
// morphs into this card on the 1.87 check-in stage (IslandCheckIn.swift) and says why, with the chat's own local facts
// (OrbLaunch.Card, read from local files only; nothing leaves the Mac). Its buttons copy the session file's path or the
// exact launch command, or try Launch in CLI again. Escape or a click outside it folds it back into the island with the
// bounce. Never over 1Password or Signal: it does not open while either is in front, goes at once when one comes to the
// front, and its mouse monitors look at Protected.front first. It never takes the keyboard (Escape comes through the
// check-in stage's own monitors, which look at Protected.front first).

final class OrbitLaunchCard {
  static let shared = OrbitLaunchCard()
  private(set) var card: OrbLaunch.Card?
  private var monitors: [Any] = []
  private let test = ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil

  /// Opens the card for this chat (in place of one already out for another chat).
  func show(_ c: OrbLaunch.Card) {
    guard !Protected.front, !test || OrbitTest.on else { return }
    if card != nil { close(sound: false) { [weak self] in self?.show(c) }; return }
    let view = OrbLaunchCardView(card: c, home: NSHomeDirectory(), m: OrbLaunchCardModel(),
                                 copyPath: { OrbitLaunchCard.copy(c.copyPath) },
                                 copyCommand: { OrbitLaunchCard.copy(c.command) },
                                 tryAgain: { [weak self] in self?.close(sound: false) { OrbitFeed.shared.launchCLI(c.id) } })
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    let ok = IslandCheckIn.shared.open(kind: .launch, card: OrbLaunchCardView.size, calm: calm, standIn: true, content: AnyView(view),
                                       esc: { [weak self] in self?.close(sound: true) }, double: {})
    guard ok else { masterLog("Master orb: the Unable to launch card could not open (another card is out)"); return }
    card = c
    startMonitors()
    masterLog("Master orb: Unable to launch card out (\(c.failure.log))")
  }
  /// Back into the island with the bounce (`sound`: the person dismissed it).
  func close(sound: Bool, then: (() -> Void)? = nil) {
    guard card != nil else { then?(); return }
    card = nil
    stopMonitors()
    if IslandCheckIn.shared.isOpen && IslandCheckIn.shared.kind == .launch { IslandCheckIn.shared.close(sound: false, then: then) } else { then?() }   // Master 1.89: the orb's card closes silently
  }
  /// 1Password or Signal came to the front: the stage hides itself at once (IslandCheckIn); this forgets the card.
  func protectedChanged() { if Protected.front, card != nil { card = nil; stopMonitors() } }

  /// The clipboard, on a click of Copy path or Copy launch command (this Mac only).
  static func copy(_ s: String?) {
    guard let s, !s.isEmpty, !Protected.front else { return }
    if IS_TEST_COPY { OrbitTest.clipboard.append(s); return }   // a test copy never touches the real clipboard
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(s, forType: .string)
  }

  // a click anywhere outside the card folds it back (and goes on to where it was aimed)
  private func startMonitors() {
    stopMonitors()
    let outside: () -> Void = { [weak self] in
      guard let self, self.card != nil, let r = IslandCheckIn.shared.cardOnScreen, !r.contains(OrbitTest.mouse) else { return }
      self.close(sound: true)
    }
    let down: NSEvent.EventTypeMask = [.leftMouseDown, .rightMouseDown, .otherMouseDown]
    if !test, let g = NSEvent.addGlobalMonitorForEvents(matching: down, handler: { _ in   // never in a test copy
      guard !Protected.front else { return }
      DispatchQueue.main.async { outside() }
    }) { monitors.append(g) }
    if let l = NSEvent.addLocalMonitorForEvents(matching: down, handler: { e in
      guard !Protected.front else { return e }
      outside()
      return e
    }) { monitors.append(l) }
  }
  private func stopMonitors() { monitors.forEach(NSEvent.removeMonitor); monitors = [] }
}
