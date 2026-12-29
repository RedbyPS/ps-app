// Screen recorder, the recording orb inside the island and its recorder panel (Master 1.90 Nebula). Pure rules, Foundation only: no
// window, no clock of its own, no sound, no capture. tests/screenrec-orb-test.sh checks every rule with a fake recorder that FAILS
// the test if anything but pause, resume or stop is called. ScreenRecIsland.swift is the thin part that draws.
//
// What lives here:
//  - what the orb shows for each recorder state (count in, recording, paused, saving, saved, did not start, stopped), whether it
//    pulses, and what VoiceOver says;
//  - which buttons the panel has (Pause or Resume, Stop and save, nothing else: never start, never a permission, never a setting);
//  - when the panel may open and when it folds away (Esc, a second tap, a click away, the take ends, private mode, the island gone);
//  - one control surface at a time (the panel or the old controls card), and one badge per take (the old capsule is gone);
//  - where the orb sits: the docked Dynamic Orb's mirror at the TRAILING end of the island row (OrbitIslandCore.bubble keeps the
//    leading end), with the running time beside it while the island is closed;
//  - the island off path: no orb, and the Tab list's existing Record button keeps Pause, Resume and Stop and save.
// Private mode shows nothing (no orb, no panel). Reduce Motion: no pulse, no spring, plain fades (the count in itself is already
// skipped by SRCountIn).
import Foundation

// ---------- the recorder as the orb sees it ----------
/// Everything the orb and its panel may call on the recorder. Nothing else is reachable from here (contract section 2).
protocol SROrbRecorder: AnyObject {
  var snapshot: SRSnapshot { get }
  func pause()
  func resume()
  func stop(then: (() -> Void)?)
}
extension SRController: SROrbRecorder {}

enum SROrbAction: String, CaseIterable, Equatable { case pause, resume, stop }

/// How a take ended, from the brain's own moments (SRIslandBrain.onMoment): the orb shows a short sign, the existing card says the rest.
enum SROrbEnd: Equatable { case saved, startFailed, stopped, disk }

enum SROrbGlyph: String, Equatable { case count, dot, pause, spin, check, alert }

/// What the orb draws for one moment.
struct SROrbFace: Equatable {
  var glyph: SROrbGlyph
  var digit: Int? = nil
  /// The words beside the orb (the running time is drawn live from the snapshot while recording or paused).
  var text: String
  var softText = false
  var dimText = false
  var pulse = false
  /// VoiceOver.
  var label: String
  /// A button that opens the panel (the end signs are not).
  var tappable: Bool
  /// The time beside the orb is the live timer.
  var liveTimer = false
}

// ---------- words (private draft, Rule Zero: ~/Projects/ps-handover-notes/v190/meeting-recording/orb-copy-draft.md) ----------
enum SROrbWords {
  static let saving = "Saving"
  static let didNotStart = "Did not start"
  static let stoppedShort = "Stopped"
  static let screenAndAudio = "Screen and audio", audioOnly = "Audio only"
  static let defaultFolder = "PS Recordings"
  static func savesTo(_ folder: String) -> String { "Saves to \(folder)" }
  static let escCloses = "Esc closes"
  // VoiceOver
  static func count(_ n: Int) -> String { "\(SRWords.countIn) \(n)" }
  static func recording(_ spoken: String) -> String { "Recording, \(spoken)" }
  static func paused(_ spoken: String) -> String { "Recording paused at \(spoken)" }
  static let savingLabel = "Saving the recording"
  static let savedLabel = "Recording saved"
  static let hintOpen = "Opens the recorder controls", hintClose = "Closes the recorder controls"
  static let panel = "Recorder controls"
  static let pauseLabel = "Pause recording", resumeLabel = "Resume recording", stopLabel = "Stop and save the recording"
  static let moreControls = "More controls"
  static let all: [String] = [saving, didNotStart, stoppedShort, screenAndAudio, audioOnly, defaultFolder, savesTo(defaultFolder), escCloses,
                              savingLabel, savedLabel, hintOpen, hintClose, panel, pauseLabel, resumeLabel, stopLabel, moreControls]
}

enum SROrbCore {
  // ----- the time, said out loud -----
  static func spoken(_ secs: TimeInterval) -> String {
    let t = Int(max(0, secs)), h = t / 3600, m = (t % 3600) / 60, s = t % 60
    func p(_ n: Int, _ w: String) -> String { "\(n) \(w)\(n == 1 ? "" : "s")" }
    if h > 0 { return m > 0 ? "\(p(h, "hour")) \(p(m, "minute"))" : p(h, "hour") }
    if m > 0 { return s > 0 ? "\(p(m, "minute")) \(p(s, "second"))" : p(m, "minute") }
    return p(s, "second")
  }

  // ----- the orb -----
  /// How long the end sign stays on the orb (the existing card stays as long as it always did).
  static func endShowFor(_ e: SROrbEnd) -> TimeInterval { e == .saved ? 3.5 : 5 }

  struct Input: Equatable {
    var snap: SRSnapshot
    /// The count in on the island (ScreenRecIsland.part.count): 3, 2, 1, or nil.
    var count: Int? = nil
    var end: SROrbEnd? = nil
    var endAt: Date? = nil
    var now: Date
    var privateOn = false
    /// The island is on screen (Island.timerAnchor is not nil): off, hidden by its grab line, or stepped aside over 1Password or
    /// Signal means no orb, exactly as the old capsule.
    var islandShown = true
    var gateOpen = true
    var reduceMotion = false
  }

  /// What the orb shows, or nil (private mode, the island not shown, the gate closed, nothing running).
  static func face(_ i: Input) -> SROrbFace? {
    guard i.gateOpen, i.islandShown, !i.privateOn else { return nil }
    if let n = i.count, n > 0 {
      return SROrbFace(glyph: .count, digit: n, text: SRWords.countIn, softText: true, label: SROrbWords.count(n), tappable: true)
    }
    let e = i.snap.elapsed(now: i.now)
    switch i.snap.state {
    case .starting:
      return SROrbFace(glyph: .dot, text: SRSnapshot.timerText(0), label: SROrbWords.recording(spoken(0)), tappable: true)
    case .recording:
      return SROrbFace(glyph: .dot, text: SRSnapshot.timerText(e), pulse: !i.reduceMotion, label: SROrbWords.recording(spoken(e)), tappable: true, liveTimer: true)
    case .paused:
      return SROrbFace(glyph: .pause, text: SRSnapshot.timerText(e), dimText: true, label: SROrbWords.paused(spoken(e)), tappable: true, liveTimer: true)
    case .stopping:
      return SROrbFace(glyph: .spin, text: SROrbWords.saving, softText: true, label: SROrbWords.savingLabel, tappable: true)
    case .idle, .off:
      guard let end = i.end, let at = i.endAt, i.now.timeIntervalSince(at) < endShowFor(end), i.now >= at else { return nil }
      switch end {
      case .saved: return SROrbFace(glyph: .check, text: SRWords.savedTitle, softText: true, label: SROrbWords.savedLabel, tappable: false)
      case .startFailed: return SROrbFace(glyph: .alert, text: SROrbWords.didNotStart, softText: true, label: SRWords.failTitle, tappable: false)
      case .stopped: return SROrbFace(glyph: .alert, text: SROrbWords.stoppedShort, softText: true, label: SRWords.stoppedTitle, tappable: false)
      case .disk: return SROrbFace(glyph: .alert, text: SROrbWords.stoppedShort, softText: true, label: SRWords.diskTitle, tappable: false)
      }
    }
  }
  static func hint(_ f: SROrbFace, panelOpen: Bool) -> String? { f.tappable ? (panelOpen ? SROrbWords.hintClose : SROrbWords.hintOpen) : nil }

  // ----- the panel -----
  /// A take is counting in, starting, running or saving: the panel may be open. Afterwards the existing Saved card (or the
  /// problem card) carries it, so the panel folds away and there is never a second "Saved".
  static func takeLive(state: SRRunState, counting: Bool) -> Bool {
    counting || state == .starting || state == .recording || state == .paused || state == .stopping
  }
  static func panelMayOpen(state: SRRunState, counting: Bool, privateOn: Bool, islandShown: Bool, gateOpen: Bool) -> Bool {
    gateOpen && islandShown && !privateOn && takeLive(state: state, counting: counting)
  }
  /// The panel's buttons. Only these three exist anywhere in the orb or the panel.
  static func actions(state: SRRunState, counting: Bool) -> [SROrbAction] {
    if counting { return [] }
    switch state {
    case .recording: return [.pause, .stop]
    case .paused: return [.resume, .stop]
    default: return []
    }
  }
  /// A panel button: the same calls as the existing controls card (SRIslandBrain.answer menuId). True when it was done.
  @discardableResult static func run(_ a: SROrbAction, on r: SROrbRecorder, then: (() -> Void)? = nil) -> Bool {
    switch (a, r.snapshot.state) {
    case (.pause, .recording): r.pause(); return true
    case (.resume, .paused): r.resume(); return true
    case (.stop, .recording), (.stop, .paused): r.stop(then: then); return true
    default: return false
    }
  }
  static func head(state: SRRunState, counting: Bool) -> String {
    if counting { return SRWords.countIn }
    switch state {
    case .paused: return SRWords.paused
    case .stopping: return SROrbWords.saving
    default: return SRWords.recording
    }
  }
  static func modeWord(_ m: SRMode) -> String { m == .audioOnly ? SROrbWords.audioOnly : SROrbWords.screenAndAudio }
  /// The save folder's name (capture's ScreenRec.saveFolderName, contract A2) or the default folder's when not known.
  static func folderWord(_ name: String?) -> String {
    let n = (name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    return SROrbWords.savesTo(n.isEmpty ? SROrbWords.defaultFolder : String(n.prefix(60)))
  }
  static func meetingWord(_ name: String?) -> String? {
    let n = (name ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    return n.isEmpty ? nil : String(n.prefix(60))
  }

  // ----- opening and closing -----
  enum Close: Equatable { case esc, secondTap, clickAway, takeEnded, privateMode, islandGone, protectedFront, locked, gateClosed, controlsCard }
  /// A tap on the orb: opens the panel when it may, closes it when it is open. Never anything else.
  static func tap(panelOpen: Bool, mayOpen: Bool) -> Bool { panelOpen ? false : mayOpen }
  /// Should an open panel fold away now? (nil: it stays.) Checked on every recorder, island or private mode change.
  static func mustClose(state: SRRunState, counting: Bool, privateOn: Bool, islandShown: Bool, gateOpen: Bool, protectedFront: Bool, islandOverProtected: Bool, locked: Bool) -> Close? {
    if privateOn { return .privateMode }
    if !gateOpen { return .gateClosed }
    if protectedFront && !islandOverProtected { return .protectedFront }
    if locked { return .locked }
    if !islandShown { return .islandGone }
    if !takeLive(state: state, counting: counting) { return .takeEnded }
    return nil
  }
  /// The panel never takes the keyboard (its window cannot become key), so nothing has to be given back after it closes: the app
  /// that had the keyboard keeps it, 1Password and Signal included. Esc reaches it through a key monitor that never reads a key
  /// while 1Password or Signal is in front.
  static let panelTakesKeyboard = false

  // ----- one control surface, one badge -----
  enum Surface: Equatable { case none, panel, controlsCard }
  /// Opening one closes the other: the panel and the old controls card are never on screen together.
  static func open(_ want: Surface, current: Surface) -> (show: Surface, close: Surface?) {
    (want, current != .none && current != want ? current : nil)
  }
  /// Badges for one take on screen: only the orb (the old capsule beside the island is gone).
  static func badges(face: SROrbFace?) -> Int { face == nil ? 0 : 1 }
  /// Where the controls are for a person who cannot see the orb.
  enum Path: Equatable { case orb, tabListRecordButton, none }
  static func path(islandShown: Bool, privateOn: Bool, recording: Bool) -> Path {
    guard recording, !privateOn else { return .none }   // private mode: nothing anywhere says a recording runs (existing rule)
    return islandShown ? .orb : .tabListRecordButton
  }

  // ----- where the orb sits -----
  struct Place: Equatable {
    var orb: CGRect          // the orb itself
    var slot: CGRect         // the orb and the words beside it (the button)
    var textW: CGFloat       // 0 when only the orb shows
    var trailingSpace: CGFloat { slot.width + 6 }
    var d: CGFloat { orb.width }
  }
  /// The orb's size in a row: the docked Dynamic Orb's own rule (OrbitIslandCore.bubble), min(24, 0.75 of the row).
  static func diameter(rowH: CGFloat) -> CGFloat { min(24, (rowH * 0.75).rounded(.down)) }
  /// The words beside the orb show only while the island is closed (open, the panel has the time). The task title gives way, the time never.
  static func showsText(expanded: Bool) -> Bool { !expanded }
  /// The orb at the trailing end of the island row, `padding` in from the edge, with `textW` of words to its left.
  static func place(row: CGRect, padding: CGFloat, textW: CGFloat) -> Place? {
    guard row.height >= 20, row.width > 0 else { return nil }
    let d = diameter(rowH: row.height)
    let w = d + (textW > 0 ? 6 + textW : 0)
    let orb = CGRect(x: row.maxX - padding - d, y: row.midY - d / 2, width: d, height: d)
    let slot = CGRect(x: row.maxX - padding - w, y: row.midY - row.height / 2, width: w, height: row.height)
    return Place(orb: orb, slot: slot, textW: textW > 0 ? textW : 0)
  }
  /// The docked Dynamic Orb and the recording orb never overlap: leading end and trailing end of the same row.
  static func apart(_ a: CGRect, _ b: CGRect) -> Bool { !a.intersects(b) }

  // ----- the panel's place and size -----
  static let panelW: CGFloat = 310
  static let panelGap: CGFloat = 8
  /// The panel's height for what it shows (fixed rows, so it is the same every time).
  static func panelH(actions: Int, noteLines: Int) -> CGFloat {
    14 + 18 + 10 + 44 + 10 + 16 + (noteLines > 0 ? 10 + CGFloat(noteLines) * 16 : 0) + (actions > 0 ? 10 + 36 : 0) + 10 + 14 + 16
  }
  /// Under the island (bottom left origin, screen points), right edge a little past the orb, kept on the screen.
  static func panelFrame(islandShape s: CGRect, orb: CGRect, screen: CGRect, h: CGFloat) -> CGRect {
    let x = max(screen.minX + 8, min(orb.maxX + 12 - panelW, screen.maxX - 8 - panelW))
    return CGRect(x: x, y: s.minY - panelGap - h, width: panelW, height: h)
  }
  /// Where in the panel (0 to 1 across) it grows from: under the orb.
  static func growFrom(panel p: CGRect, orb: CGRect) -> Double { Double(max(0, min(1, (orb.midX - p.minX) / max(1, p.width)))) }
}

/// The end sign on the orb: noted from the brain's moments, cleared by the next take.
struct SROrbEnding {
  private(set) var end: SROrbEnd?
  private(set) var at: Date?
  /// `privateOn`: a moment that comes while private mode is on is dropped here (the orb shows nothing then, and its sign must not
  /// appear afterwards either); the brain still holds the card itself and it comes out when private mode goes off, as always.
  mutating func moment(_ m: SRMoment, now: Date, privateOn: Bool = false) {
    if privateOn { return }
    switch m {
    case .saved: end = .saved
    case .startFailed: end = .startFailed
    case .stopped: end = .stopped
    case .diskStop: end = .disk
    default: return
    }
    at = now
  }
  /// A new take (counting in, starting, running) clears the last sign.
  mutating func state(_ s: SRRunState, counting: Bool) {
    if counting || s == .starting || s == .recording || s == .paused { end = nil; at = nil }
  }
  /// When the sign should go (the island redraws then), or nil.
  var until: Date? { guard let e = end, let a = at else { return nil }; return a.addingTimeInterval(SROrbCore.endShowFor(e)) }
}
