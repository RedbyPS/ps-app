import Foundation

// Force Touch middle click inside Master (Master 1.90, the developer 14 Dec 2026: "one clear Master setting", no separate middle click
// app or permission). The pure rules, with no macOS calls, so they are unit tested (tests/middleclick-inproc-test.sh):
// - the Master switch (on by default for a Mac that never chose, an explicit off stays off: as since 16 Nov 2026),
// - which running app is a conflict (never two middle clicks at once),
// - which old "PS Middle Click" helper is Master's own to retire (exact bundle id AND its place inside a Master app),
// - what Master Settings shows (the bridge shape in ~/Projects/ps-handover-notes/v190/middle-click-inproc/interface.md),
// - the event types the two mouse taps listen to (never a keyboard type),
// - the post queue that checks 1Password and Signal again at the moment of delivery.
// MiddleClickController.swift runs the lifecycle; MiddleClick.swift wires it to macOS.
enum MiddleClickCore {
  /// The old helper Master shipped from V1.23 to 1.89 (PS.app/Contents/Library/LoginItems/PS Middle Click.app).
  static let helperID = "com.cincee.ps.middleclick"
  static let helperTail = "/Contents/Library/LoginItems/PS Middle Click.app"
  /// The standalone PSMiddleClicker app: while it runs Master yields (its known collision rule), never quits it.
  static let standaloneID = "com.cincee.psmiddleclicker"
  /// The third party Middle app, known only by this path (no bundle id is guessed). Never touched.
  static let middleAppPath = "/Applications/Middle.app"
  /// UserDefaults keys (Master's own domain, com.cincee.ps). "middleClick.on" is the same key 1.89 used, so a rollback
  /// to an older Master keeps the person's choice.
  static let onKey = "middleClick.on"
  static let retiredKey = "middleClick.retiredLoginItem"
  static let pressureSeenKey = "middleClick.pressureSeen"

  /// Master Settings' switch. stored: what UserDefaults holds for "middleClick.on". Never chosen: on.
  static func isOn(stored: Any?) -> Bool {
    if let b = stored as? Bool { return b }
    if let n = stored as? NSNumber { return n.boolValue }
    return true
  }

  // MARK: Event types (Quartz numbers). Mouse and trackpad pressure only, never the keyboard.

  /// The active click tap: left down, up, dragged; middle down, up, dragged (its own posts coming back).
  static let clickTypes: [UInt32] = [1, 2, 6, 25, 26, 27]
  /// The listen only pressure tap: gestures (Force Touch pressure arrives here on macOS 27), Quick Look, pressure.
  static let pressureTypes: [UInt32] = [29, 33, 34]
  /// Key down, key up, flags changed, system defined (media keys): none of these may ever be in a mask here.
  static let keyboardTypes: [UInt32] = [10, 11, 12, 14]
  static func mask(_ types: [UInt32]) -> UInt64 { types.reduce(UInt64(0)) { $0 | 1 << UInt64($1) } }

  // MARK: Running apps

  struct App: Equatable {
    var pid: Int32
    var bundleID: String?
    var path: String?
  }

  enum Conflict: String { case oldHelper, standalone, middleApp }

  /// Is this running old helper Master's own to retire? Fails closed (Master 1.90 review): only when its bundle id is exactly
  /// com.cincee.ps.middleclick AND its bundle path (standardized, symlinks resolved by the caller) is exactly the
  /// canonical embedded path of the Master that is running now, <this PS.app>/Contents/Library/LoginItems/PS Middle Click.app,
  /// even though that folder is gone after an update replaced the app in place (the real 1.89 to 1.90 case); or exactly
  /// that same place inside the previous build the updater moved aside, previousApp (UpdateJournal.previous, only
  /// when the journal says it installed THIS build: Updater.swift swapIn renames the old app, with its running helper
  /// inside, to <stage>/previous/Master-<build>). Every other copy (another Master copy's helper, a lookalike path, no path,
  /// the same id somewhere else) is never touched: Master shows "conflict" until it quits by itself.
  static func owns(_ a: App, ourApp: String, previousApp: String? = nil) -> Bool {
    guard a.bundleID == helperID, let p = a.path, !p.isEmpty else { return false }
    let run = normal(p)
    if run == normal(ourApp) + helperTail { return true }
    if let prev = previousApp, !prev.isEmpty, run == normal(prev) + helperTail { return true }
    return false
  }

  /// The previous build's app the updater moved aside, for owns(): only from a journal that says it installed THIS
  /// build (journalTo == mine) and names a previous path. A missing journal, or one for another build, gives nil.
  static func previousApp(journalTo: Int?, journalPrevious: String?, mine: Int) -> String? {
    guard let to = journalTo, to == mine, let p = journalPrevious, !p.isEmpty else { return nil }
    return p
  }

  static func normal(_ p: String) -> String {
    var s = p
    while s.count > 1 && s.hasSuffix("/") { s.removeLast() }
    return s
  }

  /// What stops Master from tapping, most direct first. Any old helper still running counts, ours or not.
  static func conflict(_ running: [App]) -> Conflict? {
    if running.contains(where: { $0.bundleID == helperID }) { return .oldHelper }
    if running.contains(where: { $0.bundleID == standaloneID }) { return .standalone }
    if running.contains(where: { $0.path.map(normal) == middleAppPath }) { return .middleApp }
    return nil
  }

  // MARK: Status for Master Settings

  /// The tap as MiddleClickTap reports it.
  enum TapState: Equatable { case none, starting, installed, failing, error }

  /// interface.md "Statuses", in this order: off, conflict, needsPermission, starting, error, on.
  static func status(on: Bool, trusted: Bool, conflict: Conflict?, retiring: Bool, tap: TapState) -> String {
    if !on { return "off" }
    if retiring { return "starting" }
    if conflict != nil { return "conflict" }
    if !trusted { return "needsPermission" }
    switch tap {
    case .installed: return "on"
    case .error: return "error"
    case .none, .starting, .failing: return "starting"
    }
  }

  /// Whether the tap may exist right now. Never while an old helper is being retired or any conflict runs.
  static func mayTap(on: Bool, trusted: Bool, conflict: Conflict?, retiring: Bool) -> Bool {
    on && trusted && conflict == nil && !retiring
  }

  /// psSettings.middleClick (interface.md). present is always false: there is no legacy helper inside, so an
  /// older web UI hides its card instead of showing its old helper words; engine says this is the in process one.
  /// `pane`: the System Settings name for this macOS (TabBlockedCore.paneName, Master 1.90 follow-up for 27.3); nil keeps
  /// the 27.0 rule below.
  static func settings(on: Bool, trusted: Bool, conflict: Conflict?, retiring: Bool, tap: TapState, macOS27: Bool, pane: String? = nil) -> [String: Any] {
    let st = status(on: on, trusted: trusted, conflict: conflict, retiring: retiring, tap: tap)
    return [
      "engine": "inProcess", "v": 2, "present": false,
      "on": on, "status": st, "trusted": trusted,
      "conflict": st == "conflict" ? (conflict?.rawValue ?? NSNull()) as Any : NSNull(),
      "pane": pane ?? (macOS27 ? "Device Control and Data Access" : "Accessibility"),
    ]
  }
}

/// The browser context a held press started in (Master 1.90 safety review): the window under the pointer, the app that
/// owns it and the app in front at that moment. Every held, deferred or synthesized event of that press is checked
/// against it again at the moment it would go out.
struct MiddleClickPress: Equatable {
  /// A new number for each held press, so two presses in the same window are never confused.
  var id: Int
  var window: UInt32
  var owner: Int32
  var front: Int32
  /// Who the owner process was at the press (for the release check): its bundle id and launch time.
  var ownerID: MiddleClickProcess?
  /// Where the left down of the press went in (Master 1.90 Gate 2): a button of it let go later goes there, never to
  /// wherever the pointer is by then.
  var x = 0.0
  var y = 0.0
}

/// One process instance: a pid alone can be reused, so its bundle id and launch time come with it.
struct MiddleClickProcess: Equatable {
  var pid: Int32
  var bundleID: String?
  var launched: Double?
}

extension MiddleClickCore {
  /// May an event go out now? protectedFront: 1Password or Signal in front (the developer's golden rule: never). press: the
  /// context its press started in (nil: an event of no held press, only the golden rule applies). front: the pid in
  /// front now. browserOwner: who owns the press's window now, if it is still an eligible browser window.
  /// The front app may be the same as at the press, or the browser itself (the replayed click brings it forward);
  /// any other app in front means focus moved, and nothing goes out.
  /// No press, or an unknown front (0) at the press or now, is a failed check: nothing goes out (safety review).
  static func mayDeliver(_ press: MiddleClickPress?, protectedFront: Bool, front: Int32, browserOwner: Int32?) -> Bool {
    if protectedFront { return false }
    guard let p = press, p.front > 0, p.owner > 0, front > 0 else { return false }
    guard front == p.front || front == p.owner else { return false }
    return browserOwner == p.owner
  }

  /// Is `now` still the same process as `then` (for posting the matching up straight to it)? Same pid, same bundle
  /// id, same known launch time, still running. Anything unknown is no: then the browser is gone or cannot be
  /// verified, and there is nothing to let go.
  static func sameProcess(_ then: MiddleClickProcess?, now: MiddleClickProcess?, terminated: Bool) -> Bool {
    guard let a = then, let b = now, !terminated, a.pid > 0, a.pid == b.pid else { return false }
    guard let id = a.bundleID, !id.isEmpty, id == b.bundleID else { return false }
    guard let la = a.launched, let lb = b.launched else { return false }
    return abs(la - lb) < 0.001
  }

  /// Gate 2 round 4 (finding 4): is the process holding the saved browser's pid now still that very browser? Asked
  /// fresh every time (a saved owner is never trusted across process lifetimes: the pid may have been reused). The
  /// live bundle id is read FIRST and compared with the saved one, which must be a recognized browser (recognized);
  /// anything else, such as 1Password or Signal now holding a reused pid, stops there: no launch date, no running
  /// state, nothing more is read. Only for the same browser id: still running, and the same launch time.
  static func verify(_ saved: MiddleClickProcess?, recognized: (String?) -> Bool, identity: MiddleClickIdentity) -> Bool {
    guard let s = saved, s.pid > 0, let id = s.bundleID, !id.isEmpty, recognized(id), !Protected.matches(id), s.launched != nil,
          let now = identity(s.pid) else { return false }
    guard now.bundleID() == id else { return false }   // before any other property
    guard !now.terminated() else { return false }
    return sameProcess(s, now: MiddleClickProcess(pid: s.pid, bundleID: id, launched: now.launched()), terminated: false)
  }
}

/// One process as the system describes it now (Master: NSRunningApplication, MiddleClickWindows.liveIdentity). Each
/// property is read only when asked, so the bundle id can be compared before anything else is read (round 4).
struct MiddleClickHandle {
  var bundleID: () -> String?
  var launched: () -> Double?
  var terminated: () -> Bool
}

/// Who holds a pid now (nil: nobody). Passed in so the test can count and stall what is asked.
typealias MiddleClickIdentity = (Int32) -> MiddleClickHandle?

extension MiddleClickCore {
  /// Gate 2 round 4 recheck (finding 1): a new physical down the click logic let through (no browser press) belongs to
  /// no earlier press. If the press before it still has posts out (flying: MiddleClickMachine.inFlight before this
  /// down) or was held, a middle press or passing through (before), that press is cut: what is still queued of it is dropped, so it can
  /// never arrive after this down, and a middle button of it that went out is let go in its own browser (its pid).
  /// nil: nothing to cut. Otherwise the buttons for MiddleClickPoster.cancel to let go (a queued up that is dropped
  /// lets its delivered down go anyway, through the poster's void).
  static func cut(_ input: MiddleClickMachine.Input, _ v: MiddleClickMachine.Verdict, before: MiddleClickMachine.State,
                  flying: Int) -> [MiddleClickRole.Button]? {
    guard case .leftDown = input, v == .pass else { return nil }
    guard flying > 0 || before == .holding || before == .middle || before == .passthrough else { return nil }
    switch before {
    case .middle: return [.middle]
    // Recheck 2 (MEDIUM): a down while passing through means the press's up was missed. A button of it the poster
    // sent (the replayed left down of a long press or drag, acknowledged or still in flight) is let go at that press's
    // verified browser pid (MiddleClickPoster.cancel, the bundle id first check); nothing if it cannot be verified.
    case .passthrough: return [.left, .middle]
    case .idle, .holding: return []
    }
  }
}

/// What a posted event does to a button, so a press cut short never leaves one down in the browser.
enum MiddleClickRole: Equatable {
  enum Button: Equatable { case left, middle }
  case down(Button), up(Button), other
}

/// The live input the taps may read (Master 1.90 Gate 2, finding 6): the real button state only. Passed in so the test can
/// make the read fail once 1Password or Signal is in front. Live: MiddleClickTap.liveInput. The pointer is never read:
/// every synthesized event is built from the saved press location (Gate 2 round 3, finding 4).
struct MiddleClickInput {
  /// Whether the left button (or trackpad click) is physically down right now (the HID state).
  var leftIsDown: () -> Bool
}

/// How a press in progress steps aside (switched off, quitting, the app stuck, a tap paused, or 1Password or Signal
/// in front).
enum MiddleClickStepAside: Equatable {
  /// The gate is open: give back what the press holds, as the real button now is (MiddleClickMachine.flush).
  case giveBack([MiddleClickMachine.Out])
  /// 1Password or Signal is in front (Master 1.90 Gate 2, finding 6): the press is abandoned with no live input read at
  /// all, nothing of it goes to the session, and these buttons of it that went out are let go in the browser
  /// (MiddleClickPoster.cancel: that browser's own verified pid, at the press location).
  case cancel(release: [MiddleClickRole.Button])

  /// The step aside, under the caller's lock (the one that guards the click logic and the gate). closed() and busy()
  /// are read under it. read() is the only live input read: made with the lock let go, and only when the gate admits
  /// it (Gate 2 round 2, finding 5: MiddleClickGate.admit, so the gate cannot close between the check and the read,
  /// and a worker paused before it that resumes after the gate closed reads nothing). Under the lock again the gate is
  /// read once more: closed by then, the reading is thrown away. step runs under the lock with the button state, nil
  /// meaning the gate is closed (MiddleClickMachine.stepAside). Nothing in progress: nothing is read, step never runs.
  /// gap: runs between the check and the read, with no lock held (the test pauses the worker there; Master passes nothing).
  static func run(lock: NSLock, gate: MiddleClickGate, closed: () -> Bool, busy: () -> Bool, read: () -> Bool,
                  gap: () -> Void = {}, step: (_ buttonDown: Bool?) -> Void) {
    lock.lock(); let go = busy(), shut = closed(); lock.unlock()
    guard go else { return }
    gap()
    let down: Bool? = shut ? nil : gate.admit(read)
    lock.lock(); defer { lock.unlock() }
    guard busy() else { return }
    step(closed() ? nil : down)
  }
}

/// Master 1.90 Gate 2 round 2 (finding 5): admission to every live read (the button state, an event's fields, the
/// pressure conversion, the window list), serialized with 1Password or Signal coming to the front. A read is let in
/// only while the gate is open, and none is let in once closing has begun; set(closed: true) waits for one already
/// in. So once it returns no live read is running and none starts until the gate opens again. A read is short (one field, one
/// conversion, one button state, one window list), so closing waits at most that long. Never call set from inside
/// admit (NSLock is not reentrant), and never call admit while holding a lock that the flip of set takes.
final class MiddleClickGate {
  /// The closed state alone, under its own leaf lock: reading it never waits for a read or a flip, so it may be read
  /// under the caller's lock (the one a flip takes) without a deadlock. Gate 2 round 3 (finding 3): several gates share
  /// one, so publishing it closes every one of them at once, before any of them waits for a read already in.
  /// Round 4: with a generation (how often closing began), Protected.swift's ProtectedClosure.
  typealias Closed = ProtectedClosure
  /// The middle click's one closed state: the tap's reads, its deliveries, the window list and its process lookups,
  /// and the middle click log. Gate 2 round 4 (finding 2): it is Protected's own, published in Protected's transition
  /// before any subscriber runs; MiddleClickTap.setFront publishes it again (harmless) and then waits for reads in.
  static let protected = Protected.closure

  private let lock = NSLock()
  let state: Closed
  init(state: Closed = Closed()) { self.state = state }

  /// Runs read while the gate is open, and keeps it from closing until read returns. Closed: nil, read never runs.
  func admit<T>(_ read: () -> T) -> T? {
    lock.lock(); defer { lock.unlock() }
    return closed ? nil : read()
  }

  /// Opens or closes the gate. Closing is seen by `closed` at once, so no new read is let in from this moment; then it
  /// waits for a read already let in, and flip runs (a section under the caller's lock that runs before flip gets
  /// that lock already sees the gate closed).
  @discardableResult
  func set<T>(closed c: Bool, _ flip: () -> T) -> T {
    state.set(c)
    lock.lock(); defer { lock.unlock() }
    return flip()
  }

  /// Whether the gate is closed (or closing) now, by the shared state. Never blocks on a read.
  var closed: Bool { state.value }
}

/// Posts what the click logic asked for, in order, on its own queue, and checks again at the moment each event
/// would go out (MiddleClickCore.mayDeliver): an event queued just before 1Password or Signal came to the front, or
/// before focus moved away from the browser the press started in, is dropped, never delivered. The press is then
/// void: onVoid runs (on the post queue) so the click logic forgets it.
/// A down of that press already delivered (the replayed left down, or the middle down) still gets its matching up,
/// so no button stays pressed in the browser: release(button, press) posts it to the browser's own pid (the Tap uses
/// CGEvent.postToPid with the press's owner), never to the session or to whatever is in front. A press void before
/// any down went out posts nothing. Generic over the event, so the test drives it without macOS.
/// Gate 2 round 4 (finding 1): send gets the press too, and the tap posts every event to that press's own browser
/// process (postToPid, the pid allowed just verified), never to the session: a 1Password or Signal coming forward
/// after the last check can never be what receives it. An event of no press is never sent.
final class MiddleClickPoster<E> {
  private let q: DispatchQueue
  private let allowed: (MiddleClickPress?) -> Bool
  private let send: (E, MiddleClickPress) -> Void
  /// Lets go a button whose down went out: the button, its press, and the very down event that was sent (1.92 round 3:
  /// the release is built from it, so it carries the same window as its down however long the wait).
  private let release: (MiddleClickRole.Button, MiddleClickPress, E) -> Void
  private let onVoid: (MiddleClickPress?) -> Void
  /// Gate 2 round 3 (finding 5): the protected gate. With one, the decision, the cancellation recheck and the send are
  /// one step inside its admission: none is admitted once closing has begun, and a closing that begins during the step
  /// is seen again right before the send (then nothing goes out). Round 4 (finding 7): the tap passes a delivery gate
  /// of its own (the shared closed state, its own lock), so a slow identity lookup or post never holds the tap's reads
  /// or the activation observer; what was admitted before a closing can only reach the verified browser (finding 1).
  private let gate: MiddleClickGate?
  /// Runs between the decision and the send (the test pauses there; Master passes nothing).
  private let gap: () -> Void
  private let mu = NSLock()
  private var droppedCount = 0
  /// Presses up to this id were cancelled (1Password or Signal came to the front): nothing of theirs goes out.
  private var cancelledThrough = 0
  // Post queue only: the press whose downs went out and are not yet matched by an up, each with the down that was sent.
  private var openPress: MiddleClickPress?
  private var open: [(button: MiddleClickRole.Button, down: E)] = []
  /// How many queued events were dropped at delivery (for the log and the test).
  var dropped: Int { mu.lock(); defer { mu.unlock() }; return droppedCount }

  init(queue: DispatchQueue, allowed: @escaping (MiddleClickPress?) -> Bool, send: @escaping (E, MiddleClickPress) -> Void,
       release: @escaping (MiddleClickRole.Button, MiddleClickPress, E) -> Void = { _, _, _ in },
       onVoid: @escaping (MiddleClickPress?) -> Void = { _ in }, gate: MiddleClickGate? = nil, gap: @escaping () -> Void = {}) {
    q = queue; self.allowed = allowed; self.send = send; self.release = release; self.onVoid = onVoid
    self.gate = gate; self.gap = gap
  }

  /// Post queue: decides and sends one event as one step (inside the gate's admission when there is a gate). False:
  /// nothing was sent (cancelled, not allowed, or 1Password or Signal coming to the front).
  private func deliver(_ e: E, _ press: MiddleClickPress?) -> Bool {
    let step = { () -> Bool in
      guard let p = press, !self.cancelled(press), self.allowed(press) else { return false }
      self.gap()
      guard self.gate?.closed != true, !self.cancelled(press) else { return false }   // closing began meanwhile
      self.send(e, p)   // to this press's own verified browser process only (round 4, finding 1)
      return true
    }
    guard let gate else { return step() }
    return gate.admit(step) ?? false
  }

  /// press: the context of the press these events belong to. Each event comes with what it does to a button.
  func post(_ evs: [(E, MiddleClickRole)], press: MiddleClickPress?) {
    guard !evs.isEmpty else { return }
    q.async {
      if let p = press, self.openPress?.id != p.id { self.openPress = p; self.open = [] }   // a new press
      var voided = false
      for (e, role) in evs {
        if voided || !self.deliver(e, press) {
          voided = true
          self.mu.lock(); self.droppedCount += 1; self.mu.unlock()
          continue
        }
        guard press != nil else { continue }
        switch role {
        case .down(let b): if !self.open.contains(where: { $0.button == b }) { self.open.append((b, e)) }
        case .up(let b): self.open.removeAll { $0.button == b }
        case .other: break
        }
      }
      guard voided else { return }
      if let p = press, self.openPress?.id == p.id {
        for o in self.open { self.release(o.button, p, o.down) }   // to the browser's own pid, never the front app
        self.open = []
      }
      self.onVoid(press)
    }
  }

  /// Master 1.90 Gate 2 (finding 6): 1Password or Signal came to the front while this press was held or a middle press.
  /// From now on nothing of it still queued goes out, whatever the check says at its turn (dropped like any void
  /// event). Then, in queue order, these buttons of it that went out are let go through release (the browser's own
  /// pid, at the press location); a button whose down never went out gets nothing. Never sends to the session.
  func cancel(_ press: MiddleClickPress?, release buttons: [MiddleClickRole.Button]) {
    guard let p = press else { return }
    mu.lock(); cancelledThrough = max(cancelledThrough, p.id); mu.unlock()
    q.async {
      guard self.openPress?.id == p.id else { return }
      for o in self.open where buttons.contains(o.button) { self.release(o.button, p, o.down) }
      self.open.removeAll { buttons.contains($0.button) }
    }
  }

  private func cancelled(_ press: MiddleClickPress?) -> Bool {
    guard let p = press else { return false }
    mu.lock(); defer { mu.unlock() }
    return p.id <= cancelledThrough
  }

  /// Waits until everything asked for so far has gone out (or was dropped), but never longer than `timeout` seconds
  /// (quitting Master must never hang on it). True: all out in time.
  @discardableResult
  func drain(timeout: Double = 0.2) -> Bool {
    let done = DispatchSemaphore(value: 0)
    q.async { done.signal() }
    return done.wait(timeout: .now() + timeout) == .success
  }
}
