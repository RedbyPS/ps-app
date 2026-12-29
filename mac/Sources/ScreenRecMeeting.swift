import AppKit
import SwiftUI

// Record Audio and Record Video beside Join (Master 1.90): the island's meeting row (Island.swift meetRow) and the opened meeting panel
// (IslandTimers.swift meetBig). The rules and words are in ScreenRecMeetingCore.swift; this file reads the real values once per click
// and reuses the recorder's own path: SRIslandBrain.beginMeetingStart, the existing count in, startAfterCountIn, SRController.start.
//
// Only a click starts anything. Permissions are READ with the existing preflight reads (never requested here), and only while the person
// has opted in. Recorder settings and System Settings open only from a card's button. Join, Copy Link and the bubble never come here.

extension ScreenRecIsland {
  /// What the rule needs right now. Permissions and the folder are read only when asked for (a click with the gate open).
  func meetingInput(_ kind: SRMeetingKind, meeting mt: TMeet, reads: Bool) -> SRMeetingStartIn {
    var i = SRMeetingStartIn()
    i.kind = kind
    i.meeting = SRMeetingRef(id: mt.id, title: mt.title, start: mt.start, end: mt.end)
    i.nowMs = Date().timeIntervalSince1970 * 1000
    i.privateOn = PrivateHold.shared.on
    i.protectedFront = Protected.front
    i.reduceMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    guard let b = brain else { i.featureBuilt = false; return i }
    let c = b.controller
    i.featureBuilt = c.featureOn()
    i.gateOpen = c.gateOpen
    i.state = c.snapshot.state
    i.countInPending = b.countInPending
    i.meetingNameInFlight = b.meetingName
    i.settings = c.settings
    if reads, c.gateOpen {
      i.screenPerm = c.perms.screen()   // CGPreflightScreenCaptureAccess: a read, never a request
      i.micPerm = c.perms.mic()         // AVCaptureDevice.authorizationStatus: a read, never a request
      let f = c.folders()               // the cached read (the disk is read off the main thread)
      let scr = c.screenInfo()
      let s = SRMeetingStart.choice(kind, c.settings).apply(to: c.settings)
      i.folder = SRFolder.plan(custom: f.custom, fallback: f.fallback, needed: SRFolder.needed(s, screenW: scr.width, screenH: scr.height))
    }
    return i
  }

  /// Whether Record Audio and Record Video show beside Join for this meeting.
  func meetingButtonsShown(_ mt: TMeet) -> Bool { SRMeetingStart.showButtons(meetingInput(.audio, meeting: mt, reads: false)) }

  /// A click on Record Audio or Record Video. Called only from those two buttons (Island.meetRow, IslandTimers.meetBig).
  func recordMeeting(_ kind: SRMeetingKind, meeting mt: TMeet) {
    guard let b = brain else { return }
    let out = SRMeetingStart.decide(meetingInput(kind, meeting: mt, reads: true))
    switch out {
    case .ignore: return
    case .alreadyBusy: b.openControls()   // a take is running: its controls (a count in or a start already shows on the island)
    case .start(let choice, _, let note):
      guard case .countIn(let n) = b.beginMeetingStart(name: mt.title, key: SRMeetingKey.make(id: mt.id, startMs: mt.start), choice: choice) else { return }
      if note != nil, let c = SRMeetingCards.card(out) { meetingCard(c, warn: false) }   // the fallback folder, said once, no sound
      countIn(n)
    default:
      if let c = SRMeetingCards.card(out) { meetingCard(c, warn: true) }
    }
  }

  /// Our cards go through the recorder's own router (the island queue), with the recorder's own warning chime: sounds setting,
  /// Do Not Disturb and private mode decide it (SRPrivacy.chime).
  private func meetingCard(_ c: SRCard, warn: Bool) {
    guard let b = brain else { return }
    let snd = warn ? SRPrivacy.chime("warn", privateOn: PrivateHold.shared.on, soundsOn: b.controller.settings.sounds, dndMutes: DND.shared.mutes("sounds")) : nil
    b.router.submit(c, sound: snd)
  }

  /// A button on one of our cards (cardAction sends "sr:m-" ids here). Settings open only from this click.
  func meetingCardAction(_ id: String, _ action: String) {
    brain?.router.answered(id)
    switch SRMeetingCards.act(action) {
    case .openSettings: (NSApp.delegate as? App)?.openList(then: SRMeetingCards.settingsJS)   // the Tab list's Settings, Screen recording
    case .privacy(let pane): ScreenRec.openPrivacy(pane)                                       // System Settings, Privacy (a click only)
    case .none: break
    }
  }

  /// The opened meeting panel's "Saves to" line. Folder states are read only while the gate is open (the cached read).
  func meetingFolderLine() -> (text: String, warn: Bool) {
    guard let c = brain?.controller else { return (SRMeetingWords.savesTo(SRMeetingWords.defaultFolder), false) }
    guard c.gateOpen else { return SRMeetingFolder.line(folderName: c.settings.folderName, custom: nil, fallback: SRFolderState(exists: true, writable: true, freeBytes: .max), needed: 0) }
    let f = c.folders(), scr = c.screenInfo()
    return SRMeetingFolder.line(folderName: c.settings.folderName, custom: f.custom, fallback: f.fallback, needed: SRFolder.needed(c.settings, screenW: scr.width, screenH: scr.height))
  }
}

/// While the meeting row or the opened meeting is on screen, the island is redrawn (with its own spring) when the buttons come or go.
/// Driven by the events that change them: every recorder change (ScreenRec's controller onChange), a count in beginning or ending
/// (SRIslandBrain.onCountChanged) and private mode coming on (PrivateHold.watch). Private mode going off and 1Password or Signal
/// coming or going have no hook this side can reach, so a 1 second look covers those two, only while the row or the panel shows,
/// and it redraws only when the answer really changed. Nothing runs while neither shows.
final class SRMeetingButtons {
  static let shared = SRMeetingButtons()
  private var showing = 0
  private var timer: Timer?
  private var last: [Bool?] = []
  private var hooked = false
  func appeared() {
    showing += 1
    last = current()
    if !hooked, let b = ScreenRecIsland.shared.brain {
      hooked = true
      b.onCountChanged = { [weak self] in self?.refresh() }
      PrivateHold.shared.watch { [weak self] in self?.refresh() }
    }
    guard timer == nil else { return }
    let t = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.refresh() }
    t.tolerance = 0.3; RunLoop.main.add(t, forMode: .common); timer = t
  }
  func disappeared() {
    showing = max(0, showing - 1)
    if showing == 0 { timer?.invalidate(); timer = nil; last = [] }
  }
  private func current() -> [Bool?] {
    let m = Island.shared.model
    return [m.hoverMeet.map { ScreenRecIsland.shared.meetingButtonsShown($0.mt) }, m.meetOpen.map { ScreenRecIsland.shared.meetingButtonsShown($0) }]
  }
  /// Called on every event above: cheap, and nothing happens unless the row or the panel shows and its answer changed.
  func refresh() {
    guard showing > 0 else { return }
    let now = current()
    guard now != last else { return }
    last = now
    withAnimation(SRMeetingLayout.anim(reduceMotion: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion)) { Island.shared.model.objectWillChange.send() }
  }
}

/// Record Audio and Record Video: a red dot and the full words on a soft chip, real Buttons with their own accessibility labels.
/// The action is the caller's (the meeting row and the opened meeting call recordMeeting there).
struct SRMeetingRecordButtons: View {
  var fg: Color
  var big: Bool
  var action: (SRMeetingKind) -> Void
  static let red = Color(red: 1.0, green: 0.36, blue: 0.38)
  var body: some View {
    HStack(spacing: 8) { one(.audio); one(.video) }
  }
  private func one(_ k: SRMeetingKind) -> some View {
    Button(action: { action(k) }) {
      HStack(spacing: 5) {
        Circle().fill(SRMeetingRecordButtons.red).frame(width: 6, height: 6)
        Text(SRMeetingWords.label(k)).font(.system(size: big ? 12 : 11, weight: .semibold)).foregroundColor(fg).fixedSize()
      }
      .padding(.horizontal, big ? 11 : 8).padding(.vertical, big ? 5 : 4)
      .background(Capsule().fill(fg.opacity(0.12)))
      .contentShape(Capsule())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(SRMeetingWords.axLabel(k))
    .help(SRMeetingWords.axLabel(k))
  }
}

/// "Saves to PS Recordings  Change", or the fallback in short (amber) when the chosen folder cannot be used.
struct SRMeetingSavesLine: View {
  var fg: Color
  var dim: Color
  var change: () -> Void
  var body: some View {
    let l = ScreenRecIsland.shared.meetingFolderLine()
    return HStack(spacing: 6) {
      Image(systemName: "folder").font(.system(size: 11, weight: .semibold)).foregroundColor(dim).accessibilityHidden(true)
      Text(l.text).font(.system(size: 11.5, weight: .medium)).foregroundColor(l.warn ? Color(red: 1, green: 0.75, blue: 0.35) : dim)
        .lineLimit(1).truncationMode(.middle)
      Button(SRMeetingWords.change, action: change).buttonStyle(.plain).font(.system(size: 11.5, weight: .semibold)).foregroundColor(fg)
        .accessibilityLabel(SRMeetingWords.axChange).help(SRMeetingWords.axChange)
    }
  }
}
