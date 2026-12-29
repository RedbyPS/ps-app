import Foundation
import SwiftUI

// Record Audio and Record Video on the island's meeting row and the opened meeting panel (Master 1.90). The pure rules, every word and
// the cards. Nothing here reads macOS, draws, records or asks for a permission: ScreenRecMeeting.swift reads the real values once per
// click and does what the answer says. Tested in tests/screenrec-meeting-test.sh.
//
// One click records THAT meeting now, after the usual 3, 2, 1 count in (none in private mode or with Reduce Motion), through the same
// SRIslandBrain start as the record question's Yes. Nothing is scheduled for later. Join, Copy Link and the bubble never record.

/// Which button: audio only (an .m4a with no video track), or the screen and audio (a .mov, the person's saved preset).
enum SRMeetingKind: String, CaseIterable, Equatable { case audio, video }

/// The meeting a button belongs to (the island's TMeet, without the island). Times in milliseconds, as the page sends them.
struct SRMeetingRef: Equatable {
  var id: String
  var title: String
  var start: Double
  var end: Double
}

/// What the rule needs, read once at the click.
struct SRMeetingStartIn: Equatable {
  var featureBuilt = true            // screen recording is in this build (Features.on(SR_FEATURE))
  var gateOpen = true                // the build AND the person's own opt in
  var privateOn = false
  var protectedFront = false         // 1Password or Signal in front
  var reduceMotion = false
  var state: SRRunState = .idle      // the recorder now
  var countInPending = false         // a count in is running (this click's twin, or the record question's Yes)
  var meetingNameInFlight: String?   // the name the brain holds for the take in flight
  var meeting = SRMeetingRef(id: "", title: "", start: 0, end: 0)
  var nowMs: Double = 0
  var kind: SRMeetingKind = .audio
  var settings = SRSettings()
  /// Read only preflight answers, read only while the gate is open (nil otherwise: nothing is read).
  var screenPerm: SRPerm?
  var micPerm: SRPerm?
  /// SRFolder.plan from the cached folder reads (nil while the gate is closed, or not known yet).
  var folder: SRFolderPlan?
}

enum SRMeetingStartOut: Equatable {
  case ignore
  case alreadyBusy(sameMeeting: Bool)
  case needsOptIn
  case problem(String)
  case needsPermission(String)   // "screen" or "mic"
  case noRoom
  case start(choice: SRAskChoice, countIn: Int, folderNote: String?)
}

enum SRMeetingStart {
  /// The one shot choice for this take. Audio: audio only. Video: the saved preset, as screen and audio. Applied to this start only,
  /// exactly like the record question's chip: the saved mode and preset never change. (A Custom mix records as Calls, as the
  /// record question's Yes does today.)
  static func choice(_ kind: SRMeetingKind, _ s: SRSettings) -> SRAskChoice {
    if kind == .audio { return .audioOnly }
    var screen = s; screen.mode = .screenAndAudio
    return SRAskChoice.from(screen)
  }
  static func ended(_ m: SRMeetingRef, nowMs: Double) -> Bool { m.end > 0 && nowMs >= m.end }
  static func busy(_ i: SRMeetingStartIn) -> Bool {
    if i.countInPending { return true }
    switch i.state { case .starting, .recording, .paused, .stopping: return true; default: return false }
  }
  /// The buttons beside Join: in the build, not private, nothing protected in front, the meeting not over, and no take counting in,
  /// starting, running or stopping. Shown whether or not the person opted in (the click then explains).
  static func showButtons(_ i: SRMeetingStartIn) -> Bool {
    i.featureBuilt && !i.privateOn && !i.protectedFront && !i.meeting.id.isEmpty && !ended(i.meeting, nowMs: i.nowMs) && !busy(i)
  }

  /// The rule, in the contract's order (1 to 7).
  static func decide(_ i: SRMeetingStartIn) -> SRMeetingStartOut {
    // 1. A stale click where the buttons are hidden does nothing.
    if !i.featureBuilt || i.privateOn || i.protectedFront || i.meeting.id.isEmpty || ended(i.meeting, nowMs: i.nowMs) { return .ignore }
    // 2. Never a second start: a double click, a count in, or another take.
    if busy(i) { return .alreadyBusy(sameMeeting: i.meetingNameInFlight != nil && i.meetingNameInFlight == i.meeting.title) }
    // 3. Not opted in: explained, never switched on here, macOS never asked.
    if !i.gateOpen { return .needsOptIn }
    let c = choice(i.kind, i.settings)
    let s = c.apply(to: i.settings)
    // 4. Nothing to record (audio only with the mic and the computer sound off).
    if let p = SRNeeds.problem(s) { return .problem(p) }
    // 5. What this take needs, from the read only preflight answers. Audio only with the computer sound off never needs the screen.
    if SRNeeds.screen(s) && i.screenPerm != .granted { return .needsPermission("screen") }
    if SRNeeds.mic(s) && i.micPerm != .granted { return .needsPermission("mic") }
    // 6. No room, even in the default folder.
    if i.folder?.noRoom == true { return .noRoom }
    // 7. Start now, after the usual count in.
    return .start(choice: c, countIn: SRCountIn.seconds(privateOn: i.privateOn, reduceMotion: i.reduceMotion), folderNote: i.folder?.reason?.words)
  }
}

// SRMeetingKey and SRStartOrigin live in ScreenRecIslandCore.swift, beside the brain that uses them (its tests compile it alone).

/// Every visible and accessibility word of this feature (drafts for the developer, Rule Zero). SRWords stays as it is.
enum SRMeetingWords {
  static let recordAudio = "Record Audio", recordVideo = "Record Video"
  static let axRecordAudio = "Record audio of this meeting", axRecordVideo = "Record video of this meeting"
  static let defaultFolder = "PS Recordings"
  static func savesTo(_ folder: String) -> String { "Saves to \(folder)" }
  static let change = "Change", axChange = "Change the recordings folder"
  /// The fallback in short, on the opened meeting panel (the full words are SRFallbackReason.words).
  static func fallbackLine(_ r: SRFallbackReason) -> String {
    switch r {
    case .missing: return "Folder not found. Saves to PS Recordings"
    case .notWritable: return "Folder cannot be used. Saves to PS Recordings"
    case .nearlyFull: return "Folder nearly full. Saves to PS Recordings"
    }
  }
  static let offTitle = "Recording is off"
  /// The real place: Settings, the "Screen recording" group, the switch "Record sales meetings and client calls" (web
  /// core/settingsindex.ts and core/screenrec.ts SR_WORDS.on).
  static let offBody = "Turn it on in Master Settings, Screen recording, Record sales meetings and client calls. Nothing is recorded until you do."
  static let openSettings = "Open recording settings"
  static let openPrivacy = "Open System Settings"
  static let ok = "OK"
  static let folderTitle = "Saving to PS Recordings"
  static func label(_ k: SRMeetingKind) -> String { k == .audio ? recordAudio : recordVideo }
  static func axLabel(_ k: SRMeetingKind) -> String { k == .audio ? axRecordAudio : axRecordVideo }
  static let all: [String] = [recordAudio, recordVideo, axRecordAudio, axRecordVideo, defaultFolder, savesTo(defaultFolder), change, axChange,
                              fallbackLine(.missing), fallbackLine(.notWritable), fallbackLine(.nearlyFull), offTitle, offBody, openSettings, openPrivacy, ok, folderTitle]
}

/// The cards of this feature. Ids start with "sr:" so the existing routes take them (main.swift sends "sr:" button clicks to
/// ScreenRecIsland.cardAction, Toast finishes "sr:" cards and leaves their sound to the recorder); "sr:m-" marks them as ours.
/// Long words go in the body (the card page cuts the sub line to one line).
enum SRMeetingCards {
  static let prefix = "sr:m-"
  static let offId = "sr:m-off", permId = "sr:m-perm", problemId = "sr:m-problem", roomId = "sr:m-room", folderId = "sr:m-folder"
  static func owns(_ id: String) -> Bool { id.hasPrefix(prefix) }
  /// Opens Settings at the Screen recording group, through the page's existing opener (as the stand up's See settings does).
  static let settingsJS = "(window.__psOpenSettings && window.__psOpenSettings('screenrec'))"

  enum Act: Equatable { case openSettings, privacy(String), none }
  static func act(_ action: String) -> Act {
    switch action {
    case "settings": return .openSettings
    case "privacy-screen": return .privacy("screen")
    case "privacy-mic": return .privacy("mic")
    default: return .none
    }
  }
  /// The card for a refused click (nil: nothing to show), and its sound kind for SRPrivacy.chime.
  static func card(_ out: SRMeetingStartOut) -> SRCard? {
    switch out {
    case .needsOptIn:
      return SRCard(id: offId, title: SRMeetingWords.offTitle, sub: nil, body: SRMeetingWords.offBody, actions: [("settings", SRMeetingWords.openSettings)])
    case .needsPermission(let p):
      return SRCard(id: permId, title: SRWords.failTitle, sub: nil, body: SRRefusal.permission(p).words,
                    actions: [(p == "mic" ? "privacy-mic" : "privacy-screen", SRMeetingWords.openPrivacy), ("ok", SRMeetingWords.ok)])
    case .problem(let w):
      return SRCard(id: problemId, title: SRWords.failTitle, sub: nil, body: w, actions: [("settings", SRMeetingWords.openSettings), ("ok", SRMeetingWords.ok)])
    case .noRoom:
      return SRCard(id: roomId, title: SRWords.failTitle, sub: nil, body: SRRefusal.noRoom.words, actions: [("ok", SRMeetingWords.ok)])
    case .start(_, _, let note?):
      return SRCard(id: folderId, title: SRMeetingWords.folderTitle, sub: nil, body: note, actions: [("ok", SRMeetingWords.ok)], sticky: false)
    default: return nil
    }
  }
}

/// The opened meeting panel's "Saves to" line: the chosen folder's name, or the fallback in short when the cached read says the chosen
/// folder cannot be used. `custom` is nil when there is no read yet (or the gate is closed): the chosen name shows, never a guess.
enum SRMeetingFolder {
  static func line(folderName: String?, custom: SRFolderState?, fallback: SRFolderState, needed: Int64) -> (text: String, warn: Bool) {
    guard let name = folderName else { return (SRMeetingWords.savesTo(SRMeetingWords.defaultFolder), false) }
    guard let c = custom else { return (SRMeetingWords.savesTo(name), false) }
    if let r = SRFolder.plan(custom: c, fallback: fallback, needed: needed).reason { return (SRMeetingWords.fallbackLine(r), true) }
    return (SRMeetingWords.savesTo(name), false)
  }
}

/// Heights and motion. Hidden buttons keep today's heights exactly (the meeting row 38, the opened meeting 62).
enum SRMeetingLayout {
  static let rowHidden: CGFloat = 38, rowShown: CGFloat = 68
  static let bigHidden: CGFloat = 62, bigShown: CGFloat = 122
  static func rowH(record: Bool) -> CGFloat { record ? rowShown : rowHidden }
  static func bigH(record: Bool) -> CGFloat { record ? bigShown : bigHidden }
  /// The island's own motion (Island.anim): its spring, or a short fade with Reduce Motion.
  static func anim(reduceMotion: Bool) -> Animation { reduceMotion ? .easeInOut(duration: 0.18) : .spring(response: 0.38, dampingFraction: 0.74) }
  /// The row's title lines up with the buttons under it: the camera (26) and the gap (11).
  static let rowIndent: CGFloat = 37
}
