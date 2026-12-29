import AppKit

// 1.93 Grace: the quit question when a page could not prove its changes are saved (SaveFirstCore.decide said .ask).
// The words are in SaveFirstWords (pending the developer's approval). By then applicationShouldTerminate has already answered
// false, once, nothing was torn down and every page was thawed: Keep Master open just closes this; Quit anyway starts a
// NEW quit granted .discard (SaveFirstQuitDesk), so that one quit skips the question.
//
// An NSAlert, but never run with runModal or as a sheet: an app modal alert sits BELOW the Tab list and blocks the
// main thread's normal run loop (1 Nov 2026, the SecondConfirm lesson: it froze Master). Its window is shown on its own,
// above the Tab list (which it never hides: hiding the list could unmount a draft that is not saved), and its two buttons
// call back here. Return, Esc and the window's close all keep Master open.
// Golden rule: never shown, activated or kept up while 1Password or Signal is in front. It hides the moment one comes
// forward (main.swift's Protected.onChange calls protectedChanged), checks again every second as well, and comes back
// when neither is. A test copy's alert is invisible, click-through, off screen and never activates Master.
final class SaveFirstAlert: NSObject {
  static let shared = SaveFirstAlert()
  /// A test copy: invisible, click-through, off screen, never activates Master.
  var test = ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil

  private var alert: NSAlert?
  private var answer: ((Bool) -> Void)?
  private var watch: Timer?
  private var keys: Any?

  /// Whether the question is up (or waiting for 1Password or Signal to leave the front).
  var showing: Bool { alert != nil }

  /// Asks. `done(true)` is Quit anyway, `done(false)` Keep Master open; it runs once, on the main thread. Asked again while
  /// up (a second Cmd+Q that could not save either): the same alert stays, the newest `done` answers.
  func ask(_ done: @escaping (Bool) -> Void) {
    answer = done
    if alert != nil { present(); return }
    let a = NSAlert()
    a.alertStyle = .warning
    a.messageText = SaveFirstWords.quitTitle
    a.informativeText = SaveFirstWords.quitText
    let keep = a.addButton(withTitle: SaveFirstWords.keepOpen)   // the first button: the default, Return
    let quit = a.addButton(withTitle: SaveFirstWords.quitAnyway)
    keep.target = self; keep.action = #selector(keepOpen)
    quit.target = self; quit.action = #selector(quitAnyway)
    a.layout()
    let w = a.window
    w.level = SecondConfirm.level   // above the Tab list
    w.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    w.hidesOnDeactivate = false
    w.isReleasedWhenClosed = false
    alert = a
    // Esc keeps Master open (NSAlert gives Esc only to a button named Cancel).
    keys = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] e in
      guard let self, let w = self.alert?.window, e.window === w, e.keyCode == 53 else { return e }
      self.keepOpen()
      return nil
    }
    NotificationCenter.default.addObserver(self, selector: #selector(windowClosing(_:)), name: NSWindow.willCloseNotification, object: w)
    // Checks every second, in every run loop mode: 1Password or Signal in front hides it, gone again brings it back.
    let t = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.present() }
    t.tolerance = 0.3
    RunLoop.main.add(t, forMode: .common)
    watch = t
    present()
  }

  /// The app goes after all (a later quit could save): the question goes without an answer.
  func close() { finish(nil) }

  /// 1Password or Signal came to the front, or left it (Protected.onChange): hidden at once, or shown again.
  func protectedChanged() { present() }
  /// Whether the question is on screen now (tests).
  var visible: Bool { alert?.window.isVisible ?? false }

  private func present() {
    guard let w = alert?.window else { return }
    if test {   // invisible, click-through, off screen, never activates Master; the same rule decides whether it is ordered in
      w.alphaValue = 0; w.ignoresMouseEvents = true
      w.setFrameOrigin(NSPoint(x: -60000, y: 0))
    }
    switch SaveFirstAlertRule.action(visible: w.isVisible, protectedFront: Protected.front) {
    case .hide: w.orderOut(nil)   // golden rule: never over 1Password or Signal, never focus
    case .show:
      if test { w.orderFrontRegardless(); return }
      w.center()
      w.orderFrontRegardless()
      w.makeKey()
      if #available(macOS 14.0, *) { NSApp.activate() } else { NSApp.activate(ignoringOtherApps: true) }
    case .none: break
    }
  }

  @objc private func keepOpen() { finish(false) }
  @objc private func quitAnyway() { finish(true) }
  @objc private func windowClosing(_ n: Notification) { if alert != nil { finish(false) } }

  private func finish(_ quit: Bool?) {
    guard let a = alert else { return }
    alert = nil
    watch?.invalidate(); watch = nil
    if let k = keys { NSEvent.removeMonitor(k); keys = nil }
    NotificationCenter.default.removeObserver(self, name: NSWindow.willCloseNotification, object: a.window)
    a.window.orderOut(nil)
    let done = answer
    answer = nil
    if let quit { masterLog("Master quit: the unsaved question was answered: \(quit ? "Quit anyway" : "Keep Master open")"); done?(quit) }
  }

  /// Tests: the same as clicking a button.
  func press(quit: Bool) { if quit { quitAnyway() } else { keepOpen() } }
}
