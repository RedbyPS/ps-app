// Master 1.90 Nebula: the meeting end check. When a take that was started from a calendar meeting reaches that meeting's end in the
// calendar, the island asks once: "Want to finish the recording?" Yes stops and saves (the normal Stop, once). Anything else leaves
// the recording as it is. Pure rules only: Foundation, no clock of its own, no window, no recorder. ScreenRecEndCheck.swift is the
// thin part that feeds it the island's calendar plan and the recorder's state; tests/screenrec-endcheck-test.sh checks every rule.
//
// The calendar plan is the island's own `meets` list (web core/islandaway.ts islandMeetings): the same normalized events for Google
// Calendar and the Mac's calendars, raw event id, start and end, sent with every page sync (at least once a minute). A take is
// linked to an occurrence (id and start) only when it began from Record Audio or Record Video on that meeting, or from Yes on the
// calendar record question. Contract: ~/Projects/ps-handover-notes/v190/meeting-recording/audio-editor-contract.md.
import Foundation

/// One calendar occurrence: the raw event id and its start in ms (the title is never used: two meetings with one title stay apart).
struct SROccurrence: Hashable {
  var id: String
  var startMs: Double

  /// Ids are compared on their first 120 characters (the island's meeting row keeps that much, its plan keeps up to 200).
  static let idKeep = 120
  static func clean(_ id: String) -> String { String(id.prefix(idKeep)) }

  /// The meeting buttons' key "<id>|<start ms>" (SRMeetingKey.make).
  static func fromMeetingKey(_ k: String) -> SROccurrence? {
    guard let bar = k.lastIndex(of: "|"), let ms = Double(k[k.index(after: bar)...]), ms.isFinite else { return nil }
    let id = String(k[..<bar])
    return id.isEmpty ? nil : SROccurrence(id: clean(id), startMs: ms)
  }
  /// The calendar record question's key "cal:" + id + the start as the calendar wrote it (web core/screenrecmeet.ts liveMeeting).
  /// The start is one of four ISO lengths; the id is whatever comes before it. An "app:" key (no calendar) is never an occurrence.
  static func fromAskKey(_ k: String) -> SROccurrence? {
    guard k.hasPrefix("cal:") else { return nil }
    let body = String(k.dropFirst(4))
    for n in [29, 25, 24, 20] where body.count > n {
      let tail = String(body.suffix(n))
      let c = Array(tail)   // exactly YYYY-MM-DDT first (the date parser alone also takes a five digit year)
      guard c.count > 10, c[0...3].allSatisfy(\.isNumber), c[4] == "-", c[7] == "-", c[10] == "T" else { continue }
      if let d = SRMeetingKey.date(tail) {
        let id = String(body.dropLast(n))
        return id.isEmpty ? nil : SROccurrence(id: clean(id), startMs: (d.timeIntervalSince1970 * 1000).rounded())
      }
    }
    return nil
  }
}

/// One event of the island's plan, in ms.
struct SRPlanEvent: Equatable { var id: String; var startMs: Double; var endMs: Double }

enum SREndMatch {
  /// The take's occurrence in a plan: the same id with the same start (within a second); otherwise, if exactly one event has that id,
  /// the same occurrence moved. Several with that id and none at the start: unknown (nil).
  static func find(_ o: SROccurrence, in plan: [SRPlanEvent]) -> SRPlanEvent? {
    let same = plan.filter { SROccurrence.clean($0.id) == o.id }
    if let exact = same.first(where: { abs($0.startMs - o.startMs) < 1000 }) { return exact }
    return same.count == 1 ? same[0] : nil
  }
}

/// The take as the end check knows it: its file name (unique per take), when it started (ms) and its occurrence.
struct SREndTake: Equatable {
  var token: String
  var startedMs: Double
  var occ: SROccurrence
  var key: String { "\(token)|\(occ.id)|\(Int64(occ.startMs))" }
}

struct SREndCheckCore {
  /// Not asked in a take's first two minutes (a take begun just before the end is not asked at once).
  static let minRunMs: Double = 120_000
  /// A first ask may come up to 20 minutes after the end (private mode, a protected app or a sleep held it); none after that.
  static let windowMs: Double = 20 * 60_000
  /// A card dropped unseen is offered once more, only until 5 minutes after the end.
  static let retryWindowMs: Double = 5 * 60_000
  static let retries = 1
  /// The end must have been confirmed by a plan received no earlier than 5 minutes before it (the page syncs every minute).
  static let confirmMs: Double = 5 * 60_000
  /// A blocked ask (private mode, a protected app in front, the gate) looks again after this long.
  static let recheckMs: Double = 15_000
  /// A plan time more than a minute ahead of the clock means the clock went back: wait for a new plan.
  static let clockSlackMs: Double = 60_000

  enum Decision: Equatable { case none, wait(untilMs: Double), deliver(key: String) }
  enum Closed: Equatable { case answered, gone, dropped, privateMode }

  private(set) var take: SREndTake?
  private(set) var endMs: Double?
  private(set) var confirmedMs: Double?
  private(set) var removed = false
  /// Keys asked (shown, then answered, closed, timed out): never asked again.
  private(set) var asked: Set<String> = []
  /// The key on the island or waiting in its queue right now.
  private(set) var inFlight: String?
  /// That prompt's own short opaque id, carried in its buttons' action ids through the bridge (SREndWords.card): an answer counts only
  /// for the prompt it came from. A new one for every prompt (also for the retry of the same take and occurrence).
  private(set) var inFlightTok: String?
  private var lastTok: String?
  private var shown = false
  private var tries: [String: Int] = [:]

  /// The take running or paused now (nil when idle or unlinked). A different take starts from nothing.
  mutating func takeChanged(_ t: SREndTake?) {
    guard t != take else { return }
    take = t; endMs = nil; confirmedMs = nil; removed = false; inFlight = nil; inFlightTok = nil; shown = false
  }

  /// A plan arrived (the island's meets, in ms) at `receivedMs`.
  mutating func plan(_ events: [SRPlanEvent], receivedMs: Double) {
    guard let t = take else { return }
    if let ev = SREndMatch.find(t.occ, in: events) {
      endMs = ev.endMs; confirmedMs = receivedMs; removed = false
    } else if let e = endMs, receivedMs < e {
      removed = true        // gone from a plan that still lists everything not yet over: the meeting was removed or cancelled
    }
    // After the end the plan drops ended events by design: that is not a removal, the known end stays.
  }

  /// The time the ask is due, when known.
  var dueMs: Double? {
    guard let t = take, let e = endMs, !removed, t.startedMs < e else { return nil }
    return max(e, t.startedMs + SREndCheckCore.minRunMs)
  }

  /// One look. `live`: the same take is recording or paused. `blocked`: private mode, a protected app in front or the gate closed.
  mutating func evaluate(nowMs: Double, live: Bool, blocked: Bool) -> Decision {
    guard let t = take, live, inFlight == nil, !asked.contains(t.key), let e = endMs, let c = confirmedMs, let due = dueMs else { return .none }
    if c > nowMs + SREndCheckCore.clockSlackMs { endMs = nil; confirmedMs = nil; return .none }   // the clock went back: wait for a new plan
    if nowMs < due { return .wait(untilMs: due) }
    let limit = (tries[t.key] ?? 0) > 0 ? SREndCheckCore.retryWindowMs : SREndCheckCore.windowMs
    if nowMs > e + limit { return .none }
    if c < e - SREndCheckCore.confirmMs { return .none }    // never confirmed near its end (a stale plan): never on a guess
    if blocked { return .wait(untilMs: nowMs + SREndCheckCore.recheckMs) }
    inFlight = t.key; shown = false
    var tok = SREndCheckCore.mintTok()
    while tok == lastTok { tok = SREndCheckCore.mintTok() }
    inFlightTok = tok; lastTok = tok
    return .deliver(key: t.key)
  }
  /// Six random letters and digits: short enough for the bridge (an action id is cut to 20), never the take or the meeting.
  static func mintTok() -> String { String((0..<6).map { _ in Array("abcdefghijklmnopqrstuvwxyz0123456789").randomElement()! }) }
  /// The pending prompt's key, only when `tok` is that prompt's own id (an answer from an earlier prompt: nil).
  func prompt(_ tok: String) -> String? { inFlightTok != nil && tok == inFlightTok ? inFlight : nil }

  /// The card came on screen.
  mutating func didShow(_ key: String) { if key == inFlight { shown = true } }
  /// The card left. Dropped by the queue or taken down by private mode before it was ever seen: may come once more. Anything else
  /// (No, the x, Esc, timeout, going away, answered): never again for this take and occurrence.
  mutating func closed(_ key: String, _ why: Closed) {
    guard key == inFlight else { return }
    inFlight = nil; inFlightTok = nil
    if !shown, why == .dropped || why == .privateMode, (tries[key] ?? 0) < SREndCheckCore.retries {
      tries[key, default: 0] += 1
    } else {
      asked.insert(key)
    }
    shown = false
  }
  /// Yes was pressed on the card with `key`: true only when it is still this take, live, and its occurrence was not removed. A Yes
  /// from an earlier take, or after the take ended, never stops anything.
  mutating func yes(_ key: String, current: SREndTake?, live: Bool) -> Bool {
    let up = key == inFlight
    defer { if up { inFlight = nil; inFlightTok = nil }; asked.insert(key) }
    guard up, let c = current, c.key == key, c == take, live, !removed else { return false }   // a late click on a card already gone: nothing
    return true
  }
  /// The card to take down when the take ended or changed (nil: nothing on screen).
  func stale(current: SREndTake?, live: Bool) -> String? {
    guard let k = inFlight else { return nil }
    return current?.key == k && live ? nil : k
  }
}

/// The card's id in the recorder's queue and its words (private draft, Rule Zero: audio-editor-copy-draft.md).
enum SREndWords {
  static let cardId = "sr:end"
  /// On screen this long, then taken down like the x: the recording stays as it was, and it is not asked again.
  static let life: TimeInterval = 120
  static let title = "Want to finish the recording?"
  /// `tok`: the prompt's own id (SREndCheckCore.inFlightTok), in the action ids "yes.<tok>" and "no.<tok>" (the words stay Yes and No).
  static func card(meeting: String?, tok: String) -> SRCard {
    let m = (meeting ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    return SRCard(id: cardId, title: title, sub: m.isEmpty ? nil : String(m.prefix(120)), body: nil,
                  actions: [("yes." + tok, SRWords.yes), ("no." + tok, SRWords.no)], sticky: true)   // ScreenRecEndCheck takes it down after `life`
  }
  /// An action id back from the bridge: Yes or No, and the prompt it came from (anything else: nil, nothing happens).
  static func parse(_ action: String) -> (yes: Bool, tok: String)? {
    guard let dot = action.firstIndex(of: ".") else { return nil }
    let verb = action[..<dot], tok = String(action[action.index(after: dot)...])
    guard !tok.isEmpty, verb == "yes" || verb == "no" else { return nil }
    return (verb == "yes", tok)
  }
  static let all: [String] = [title]
}

/// A stop the person chose (the orb panel's Stop and save, the controls card's, the island menu's Stop recording, the page's Record
/// button, Yes on the end card) is marked just before it, for that take's file. The audio editor opens only after such a stop. Never
/// marked: Test recording's own stop, a writer failure, the disk stop, "Resources are high", the gate closing, quitting. Main thread.
enum SRStopIntent {
  private static var file: String?
  private static var at: Date?
  static let life: TimeInterval = 600
  static func mark(_ fileName: String?) { file = fileName; at = Date() }
  /// True once for the take that was just saved, when its stop was marked (and not too long ago).
  static func take(_ fileName: String, now: Date = Date()) -> Bool {
    defer { file = nil; at = nil }
    guard let f = file, let a = at else { return false }
    return f == fileName && now.timeIntervalSince(a) < life && now >= a
  }
}

/// What the glue does with the recorder, kept here so the tests run it against the real SRController with a fake capture.
enum SREndAct {
  /// The live take as the end check sees it: recording or paused, with a file name, a start time and a calendar occurrence.
  static func currentTake(_ s: SRSnapshot, occ: SROccurrence?) -> SREndTake? {
    guard s.isRecording, let f = s.fileName, let at = s.startedAt, let o = occ else { return nil }
    return SREndTake(token: f, startedMs: (at.timeIntervalSince1970 * 1000).rounded(), occ: o)
  }
  /// Yes on the card with `key`, the decision only: the take to stop when it is still the same take recording or paused (the core
  /// records the answer here and is finished with it). Nothing is stopped here.
  static func decideYes(_ core: inout SREndCheckCore, key: String, current: SREndTake?) -> SREndTake? {
    guard core.yes(key, current: current, live: current != nil), let c = current else { return nil }
    return c
  }
  /// Yes, the stop: the normal stop, once, for the take the core accepted, checked once more against the recorder. Called with no
  /// access to the core open: the recorder tells its observer synchronously (SRController.set, onChange), and the observer comes back
  /// into the end check (ScreenRec.swift onChange, ScreenRecIsland.recorderChanged, ScreenRecEndCheck.recorderChanged).
  /// `markDeliberate` runs just before the stop (the editor may follow a deliberate stop of an audio take). True when it stopped.
  @discardableResult
  static func stop(_ take: SREndTake, controller: SRController, markDeliberate: (String) -> Void) -> Bool {
    let s = controller.snapshot
    guard s.isRecording, s.fileName == take.token else { return false }
    markDeliberate(take.token)
    controller.stop()
    return true
  }
}

/// The end check's state and its answers, owned by ScreenRecEndCheck (the glue adds only its timers, the macOS notices and the app's
/// gates). Every entry finishes its change to the core before it calls the recorder or the router, so the recorder's synchronous
/// observer can come back in at any point. Main thread. tests/screenrec-endcheck-test.sh runs it with the real brain and recorder.
final class SREndRun {
  private(set) var core = SREndCheckCore()
  var brain: () -> SRIslandBrain? = { nil }
  /// Private mode, a protected app in front (where the island would not show), the recorder switched off: the card waits.
  var blocked: () -> Bool = { true }
  var markDeliberate: (String) -> Void = { _ in }

  private func occurrence(_ key: String?) -> SROccurrence? {
    guard let k = key else { return nil }
    return SROccurrence.fromMeetingKey(k) ?? SROccurrence.fromAskKey(k)
  }
  func currentTake() -> SREndTake? {
    guard let b = brain() else { return nil }
    return SREndAct.currentTake(b.controller.snapshot, occ: occurrence(b.takeMeetingKey))
  }
  func plan(_ events: [SRPlanEvent], receivedMs: Double) { core.plan(events, receivedMs: receivedMs) }

  /// The recorder changed: a new take, a stop, a pause. A card for a take that ended comes down.
  func recorderChanged() {
    let cur = currentTake()
    if let stale = core.stale(current: cur, live: cur != nil), let b = brain(), b.router.isOpen(SREndWords.cardId) {
      b.router.retract(SREndWords.cardId); b.router.answered(SREndWords.cardId)
      core.closed(stale, .answered)
    }
    core.takeChanged(cur)
  }
  /// One look. `.deliver`: the card went to the recorder's queue with its own prompt id. `.wait`: the glue looks again then.
  func evaluate(nowMs: Double) -> SREndCheckCore.Decision {
    guard let b = brain() else { return .none }
    let cur = currentTake()
    core.takeChanged(cur)
    let d = core.evaluate(nowMs: nowMs, live: cur != nil, blocked: blocked())
    if case .deliver = d, let tok = core.inFlightTok { b.router.submit(SREndWords.card(meeting: b.meetingName, tok: tok), sound: nil) }
    return d
  }
  /// The card's turn came: checked once more just before it is drawn. nil: it is dropped unseen; else the key it shows for.
  func mayShow() -> String? {
    guard let k = core.inFlight else { return nil }
    let cur = currentTake()
    guard cur?.key == k, !blocked() else { core.closed(k, .dropped); return nil }
    core.didShow(k)
    return k
  }
  /// On screen for its whole life with no answer: taken down, recording untouched, never asked again for this take and meeting.
  func timedOut(_ k: String) {
    guard core.inFlight == k, let b = brain() else { return }
    if b.router.isOpen(SREndWords.cardId) { b.router.retract(SREndWords.cardId); b.router.answered(SREndWords.cardId) }
    core.closed(k, .gone)
  }
  /// A button on the end card, as the bridge brought it (Toast "action": the id cut to 40, the action to 20; main.swift sends "sr:" ids
  /// to ScreenRecIsland.cardAction). The answer must come from the prompt pending now, checked BEFORE the card is consumed or anything
  /// stops: a late answer from an earlier prompt (another take, or the same take asked again) does nothing at all. True when it stopped.
  @discardableResult
  func cardAction(_ action: String) -> Bool {
    guard let b = brain(), let a = SREndWords.parse(action), let k = core.prompt(a.tok) else { return false }
    b.router.answered(SREndWords.cardId)
    guard a.yes else { core.closed(k, .answered); return false }
    let cur = currentTake()
    guard let take = SREndAct.decideYes(&core, key: k, current: cur) else { return false }   // the core is finished with here
    return SREndAct.stop(take, controller: b.controller, markDeliberate: markDeliberate)   // may come back into recorderChanged
  }
  /// The card left without a button (Esc, the x, a timeout, going away) or never made it (dropped, private mode).
  func cardClosed(_ why: SRCardRouter.Why) {
    guard let k = core.inFlight else { return }
    core.closed(k, why == .gone ? .gone : why == .dropped ? .dropped : .privateMode)
  }
}
