// Master 1.90 Nebula: the audio recording editor, its rules. Pure values only (Foundation): no AVFoundation, no window, no clock.
// Non destructive: the original file is never written. An edit is a trim (start and end), any number of removed parts and one
// volume (gain). One list of KEPT ranges (in the original's time) drives both playback and export, so they always agree on the
// offsets, the order and the gain. AudioEditEngine.swift reads and writes the media; AudioEditorPanel.swift draws.
// Tests: tests/audio-edit-test.sh (rules) and tests/audio-edit-media-test.sh (real synthetic M4A files).
import Foundation

struct AERange: Equatable, Codable {
  var start: Double
  var end: Double
  var length: Double { max(0, end - start) }
  func contains(_ t: Double) -> Bool { t >= start && t < end }
}

/// What can be undone: the trim, the removed parts and the volume.
struct AEState: Equatable, Codable {
  var trimStart: Double
  var trimEnd: Double
  var cuts: [AERange] = []
  var gainDb: Int = 0
}

enum AEGain {
  static let range = -12...12
  static func clamp(_ db: Int) -> Int { min(range.upperBound, max(range.lowerBound, db)) }
  static func linear(_ db: Int) -> Float { Float(pow(10.0, Double(clamp(db)) / 20.0)) }
  /// "0 dB", "+6 dB", "\u{2212}6 dB" (a real minus sign, never a dash).
  static func text(_ db: Int) -> String { db == 0 ? "0 dB" : db > 0 ? "+\(db) dB" : "\u{2212}\(-db) dB" }
  /// One sample after the gain: clipped at full scale only, nothing else.
  @inline(__always) static func apply(_ x: Float, _ k: Float) -> Float { max(-1, min(1, x * k)) }
}

enum AETime {
  /// 0:04, 12:04, 1:02:03 (no hours below an hour).
  static func text(_ secs: Double) -> String {
    let t = Int(max(0, secs).rounded(.down))
    let h = t / 3600, m = (t % 3600) / 60, s = t % 60
    return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
  }
  /// For VoiceOver: "12 minutes 4 seconds".
  static func spoken(_ secs: Double) -> String {
    let t = Int(max(0, secs).rounded(.down)), h = t / 3600, m = (t % 3600) / 60, s = t % 60
    var p: [String] = []
    if h > 0 { p.append(h == 1 ? "1 hour" : "\(h) hours") }
    if m > 0 { p.append(m == 1 ? "1 minute" : "\(m) minutes") }
    if s > 0 || p.isEmpty { p.append(s == 1 ? "1 second" : "\(s) seconds") }
    return p.joined(separator: " ")
  }
}

struct AEModel {
  let duration: Double
  /// Shortest file the edit may leave, and the smallest part that counts as a removal.
  static let minKeep: Double = 1, minCut: Double = 0.05
  /// Zoom: the narrowest view is 2 seconds.
  static let minSpan: Double = 2
  static let undoDepth = 200

  private(set) var state: AEState
  let initial: AEState
  private var undos: [AEState] = []
  private var redos: [AEState] = []
  private var dragFrom: AEState?
  var view: AERange
  var selection: AERange?
  /// Where playing or scrubbing is, in the original's time (always inside the kept ranges once set through setHead).
  private(set) var head: Double

  init(duration: Double) {
    let d = max(0, duration)
    self.duration = d
    state = AEState(trimStart: 0, trimEnd: d)
    initial = state
    view = AERange(start: 0, end: d)
    head = 0
  }

  var canUndo: Bool { !undos.isEmpty }
  var canRedo: Bool { !redos.isEmpty }
  /// Something to save (or to lose on Close).
  var edited: Bool { state != initial }

  // ---------- derived ----------
  /// The kept ranges in order, the removed parts inside the trim closed up.
  var kept: [AERange] {
    var out: [AERange] = []
    var at = state.trimStart
    for c in state.cuts.sorted(by: { $0.start < $1.start }) {
      let a = max(c.start, state.trimStart), b = min(c.end, state.trimEnd)
      guard b > a else { continue }
      if a > at { out.append(AERange(start: at, end: a)) }
      at = max(at, b)
    }
    if state.trimEnd > at { out.append(AERange(start: at, end: state.trimEnd)) }
    return out
  }
  var editedLength: Double { kept.reduce(0) { $0 + $1.length } }
  /// The original's time t in the new file (nil: t was removed or trimmed away).
  func editedTime(_ t: Double) -> Double? {
    var acc = 0.0
    for r in kept { if r.contains(t) || (t == r.end && r.end == state.trimEnd) { return acc + (t - r.start) }; acc += r.length }
    return nil
  }
  /// A time in the new file back to the original's time.
  func originalTime(_ e: Double) -> Double {
    var left = max(0, e)
    for r in kept { if left < r.length { return r.start + left }; left -= r.length }
    return kept.last?.end ?? state.trimStart
  }
  /// Playing and scrubbing never land in a removed part: the next kept moment at or after t (nil: past the end).
  func nextKept(_ t: Double) -> Double? {
    for r in kept { if t < r.start { return r.start }; if t < r.end { return t } }
    return nil
  }
  /// True when t is inside a removed part or outside the trim.
  func isRemoved(_ t: Double) -> Bool { editedTime(t) == nil }

  // ---------- the playhead and the selection ----------
  mutating func setHead(_ t: Double) {
    let c = min(max(t, 0), duration)
    head = nextKept(c) ?? (kept.last?.end ?? c)
  }
  /// Arrow keys: by seconds in the NEW file's time, so removed parts are stepped over.
  mutating func moveHead(by secs: Double) {
    let e = (editedTime(head) ?? 0) + secs
    head = originalTime(min(max(0, e), editedLength))
  }
  mutating func select(_ a: Double, _ b: Double) {
    let lo = min(max(0, min(a, b)), duration), hi = min(max(0, max(a, b)), duration)
    selection = hi - lo >= AEModel.minCut ? AERange(start: lo, end: hi) : nil
  }
  /// Shift with the arrow keys: grows or shrinks the selection from the playhead.
  mutating func extendSelection(by secs: Double) {
    let anchor = selection.map { abs($0.start - head) < abs($0.end - head) ? $0.end : $0.start } ?? head
    moveHead(by: secs)
    select(anchor, head)
  }

  // ---------- edits (each one undoable) ----------
  private mutating func commit(_ f: (inout AEState) -> Void) {
    var s = state
    f(&s)
    s = normalized(s)
    guard s != state else { return }
    undos.append(state); if undos.count > AEModel.undoDepth { undos.removeFirst() }
    redos.removeAll()
    state = s
    keepHeadInside()
  }
  private func normalized(_ s: AEState) -> AEState {
    var o = s
    o.trimStart = min(max(0, o.trimStart), duration)
    o.trimEnd = min(max(0, o.trimEnd), duration)
    if o.trimEnd - o.trimStart < AEModel.minKeep { o.trimEnd = min(duration, o.trimStart + AEModel.minKeep); o.trimStart = max(0, o.trimEnd - AEModel.minKeep) }
    // cuts: inside the trim, merged, never the whole kept time
    var cs = o.cuts.map { AERange(start: max($0.start, o.trimStart), end: min($0.end, o.trimEnd)) }.filter { $0.length >= AEModel.minCut }.sorted { $0.start < $1.start }
    var merged: [AERange] = []
    for c in cs { if let l = merged.last, c.start <= l.end { merged[merged.count - 1].end = max(l.end, c.end) } else { merged.append(c) } }
    cs = merged
    o.cuts = cs
    o.gainDb = AEGain.clamp(o.gainDb)
    return o
  }
  private mutating func keepHeadInside() {
    if let s = selection, kept.allSatisfy({ $0.end <= s.start || $0.start >= s.end }) { selection = nil }
    setHead(head)
  }

  /// Dragging a trim handle: one undo step for the whole drag.
  mutating func beginDrag() { if dragFrom == nil { dragFrom = state } }
  mutating func endDrag() {
    guard let from = dragFrom else { return }
    dragFrom = nil
    if from != state { undos.append(from); if undos.count > AEModel.undoDepth { undos.removeFirst() }; redos.removeAll() }
  }
  /// A move of a trim handle (inside a drag it is not its own undo step).
  mutating func setTrimStart(_ t: Double) { trimEdit { $0.trimStart = min(t, $0.trimEnd - AEModel.minKeep) } }
  mutating func setTrimEnd(_ t: Double) { trimEdit { $0.trimEnd = max(t, $0.trimStart + AEModel.minKeep) } }
  private mutating func trimEdit(_ f: (inout AEState) -> Void) {
    if dragFrom != nil { var s = state; f(&s); s = normalized(s); if s != state { state = s; keepHeadInside() } } else { commit(f) }
  }
  /// Remove selection: at an edge it becomes a trim, inside it is a removed part. Never removes everything that is left.
  mutating func removeSelection() {
    guard let sel = selection else { return }
    let a = max(sel.start, state.trimStart), b = min(sel.end, state.trimEnd)
    guard b - a >= AEModel.minCut else { selection = nil; return }
    let after = kept.reduce(0.0) { $0 + max(0, $1.length - max(0, min($1.end, b) - max($1.start, a))) }
    guard after >= AEModel.minKeep else { return }
    commit { s in
      if a <= s.trimStart + AEModel.minCut { s.trimStart = b }
      else if b >= s.trimEnd - AEModel.minCut { s.trimEnd = a }
      else { s.cuts.append(AERange(start: a, end: b)) }
    }
    selection = nil
    setHead(a)
  }
  /// Brings back one removed part (its VoiceOver action).
  mutating func restoreCut(_ index: Int) { guard state.cuts.indices.contains(index) else { return }; commit { $0.cuts.remove(at: index) } }
  mutating func setGain(_ db: Int) { commit { $0.gainDb = db } }

  mutating func undo() { guard let p = undos.popLast() else { return }; redos.append(state); state = p; keepHeadInside() }
  mutating func redo() { guard let n = redos.popLast() else { return }; undos.append(state); state = n; keepHeadInside() }

  // ---------- zoom ----------
  /// factor 2: twice as close; 0.5: twice as far. Around `at` (the playhead), clamped to the file.
  mutating func zoom(by factor: Double, around at: Double? = nil) {
    guard factor > 0, duration > 0 else { return }
    let w = view.length, c = min(max(at ?? (view.start + w / 2), 0), duration)
    let nw = min(duration, max(min(AEModel.minSpan, duration), w / factor))
    var s = c - (c - view.start) * (nw / max(w, 1e-9))
    s = max(0, min(duration - nw, s))
    view = AERange(start: s, end: s + nw)
  }
  mutating func showAll() { view = AERange(start: 0, end: duration) }
  var canZoomIn: Bool { view.length > min(AEModel.minSpan, duration) + 1e-9 }
  var canZoomOut: Bool { view.length < duration - 1e-9 }
  /// A point on the waveform (0 to width) to the original's time, and back.
  func time(atX x: Double, width: Double) -> Double { view.start + (width > 0 ? min(max(x, 0), width) / width : 0) * view.length }
  func x(at t: Double, width: Double) -> Double { view.length > 0 ? (t - view.start) / view.length * width : 0 }

  /// What playback and export both use.
  var exportPlan: AEExportPlan { AEExportPlan(ranges: kept, gainDb: state.gainDb) }
}

struct AEExportPlan: Equatable {
  var ranges: [AERange]
  var gainDb: Int
  var gain: Float { AEGain.linear(gainDb) }
  var length: Double { ranges.reduce(0) { $0 + $1.length } }
}

// ---------- the waveform: peaks only, memory bounded ----------
/// Min and max per bucket for the whole file, at a rate chosen so even a very long take stays small (at most `maxBuckets`).
struct AEPeaks {
  static let maxBuckets = 2_000_000
  static func bucketsPerSecond(duration: Double) -> Double { max(1, min(100, Double(maxBuckets) / max(duration, 1))) }
  var rate: Double
  var mins: [Float]
  var maxs: [Float]
  var duration: Double { Double(mins.count) / rate }
  /// The columns to draw for `view` at `width` points: min and max over the buckets under each column.
  func columns(_ view: AERange, width: Int) -> [(Float, Float)] {
    guard width > 0, !mins.isEmpty, view.length > 0 else { return [] }
    var out: [(Float, Float)] = []
    out.reserveCapacity(width)
    for x in 0..<width {
      let a = view.start + view.length * Double(x) / Double(width), b = view.start + view.length * Double(x + 1) / Double(width)
      var i0 = Int((a * rate).rounded(.down)), i1 = Int((b * rate).rounded(.up))
      i0 = max(0, min(mins.count - 1, i0)); i1 = max(i0 + 1, min(mins.count, i1))
      var lo: Float = 0, hi: Float = 0
      for i in i0..<i1 { lo = min(lo, mins[i]); hi = max(hi, maxs[i]) }
      out.append((lo, hi))
    }
    return out
  }
}

/// Folds decoded samples into peaks a block at a time (the engine feeds it off the main thread).
struct AEPeakBuilder {
  let rate: Double
  let sampleRate: Double
  private var perBucket: Double
  private var count = 0.0
  private var lo: Float = 0, hi: Float = 0
  private(set) var mins: [Float] = []
  private(set) var maxs: [Float] = []
  init(duration: Double, sampleRate: Double) {
    rate = AEPeaks.bucketsPerSecond(duration: duration)
    self.sampleRate = sampleRate
    perBucket = sampleRate / rate
    let cap = Int((duration * rate).rounded(.up)) + 2
    mins.reserveCapacity(min(cap, AEPeaks.maxBuckets + 2)); maxs.reserveCapacity(min(cap, AEPeaks.maxBuckets + 2))
  }
  /// Mono frames (already mixed): each one is one moment of the file.
  mutating func add(_ frames: UnsafeBufferPointer<Float>) {
    for v in frames {
      lo = min(lo, v); hi = max(hi, v); count += 1
      if count >= perBucket { mins.append(lo); maxs.append(hi); lo = 0; hi = 0; count -= perBucket }
    }
  }
  func finish() -> AEPeaks {
    var m = mins, x = maxs
    if count > 0 { m.append(lo); x.append(hi) }
    return AEPeaks(rate: rate, mins: m, maxs: x)
  }
}

// ---------- saving: the name, the original, the room ----------
enum AESave {
  /// "2026-12-15 Design review.m4a" gives "2026-12-15 Design review edited.m4a".
  static func suggestedName(for original: URL) -> String { original.deletingPathExtension().lastPathComponent + " edited.m4a" }
  /// The chosen place is the original itself (refused: the original is never written).
  static func isOriginal(_ dest: URL, _ original: URL) -> Bool {
    dest.standardizedFileURL.resolvingSymlinksInPath().path.lowercased() == original.standardizedFileURL.resolvingSymlinksInPath().path.lowercased()
  }
  /// The export's workspace must never be the chosen folder or anywhere inside it, where a sync client may write (Gate 2 round 4
  /// recheck, findings 2 and 3). Both paths already resolved (realpath). Compared without case, so a doubt refuses rather than allows.
  static func isOutside(_ workspace: String, of folder: String) -> Bool {
    let w = workspace.lowercased(), f = folder.lowercased()
    let fs = f.hasSuffix("/") ? f : f + "/"
    return w != f && !(w + "/").hasPrefix(fs)
  }
  /// Room needed: the new file at the original's bit rate, plus a margin.
  static func bytesNeeded(seconds: Double, bitsPerSecond: Double) -> Int64 { Int64(seconds * max(bitsPerSecond, 64_000) / 8 * 1.2) + 2_000_000 }
  /// Bad names are refused before anything is written: always ends in .m4a.
  static func m4a(_ u: URL) -> URL { u.pathExtension.lowercased() == "m4a" ? u : u.appendingPathExtension("m4a") }
}

/// When the editor opens by itself after a take saved: an audio only take, its own file (an .m4a), after a stop the person chose,
/// never in private mode, never over a protected app. Video, failed, empty or automatic stops: the existing Saved and error cards only.
/// The protected app rule is the editor's own, the same in every build (the island's shared build exception never applies here).
enum AEOpen {
  static func auto(audioOnly: Bool, fileMatches: Bool, deliberate: Bool, privateOn: Bool, protectedFront: Bool) -> Bool {
    audioOnly && fileMatches && deliberate && !privateOn && !protectedFront
  }
  /// Kept for the Saved card's Edit and the menu: every audio only take that saved as its own .m4a.
  static func remember(audioOnly: Bool, fileMatches: Bool) -> Bool { audioOnly && fileMatches }
}

enum AEFailure: Equatable {
  case noSpace, noAccess, original, unreadable, other(String)
  /// Gate 2 round 3: the chosen name is already taken (the export never replaces a file).
  case exists
}

/// The editor's words (private draft, Rule Zero: ~/Projects/ps-handover-notes/v190/meeting-recording/audio-editor-copy-draft.md).
enum AEWords {
  static let title = "Edit recording", audioOnly = "Audio only"
  static let position = "Position", length = "Length", of = "of", selected = "Selected"
  static let play = "Play", pause = "Pause", remove = "Remove selection", undo = "Undo", redo = "Redo"
  static let zoomIn = "Zoom in", zoomOut = "Zoom out", showAll = "Show all", volume = "Volume"
  static let keep = "The original recording stays as it is.", close = "Close", save = "Save as new file"
  static let hint = "Space plays or pauses. Delete removes the selection. Command Z undoes."
  static let reading = "Reading the recording", saving = "Saving"
  static func savedAs(_ name: String) -> String { "Saved as \(name)" }
  static let showInFinder = "Show in Finder"
  static let failSpace = "Master could not save the file: there is not enough space on that disk. Your edits are still here."
  static let failAccess = "Master could not save the file: it cannot write to that folder. Pick another folder. Your edits are still here."
  static let failOriginal = "Pick a new name. Saving over the original recording is not allowed."
  static let failOther = "Master could not save the file. Your edits are still here."
  /// NEW in Gate 2 round 3 (private draft, pending the developer's approval with the editor's other words): the chosen name is already taken.
  static let failExists = "Pick a new name. Master saves edits as a new file and never replaces one that is already there. Your edits are still here."
  static let unreadable = "Master could not read this recording. The file is still in its folder."
  static let closeAsk = "Close without saving?", closeBody = "Your edits will be lost. The original recording stays as it is."
  static let closeYes = "Close", closeNo = "Keep editing"
  static let edit = "Edit", menuEdit = "Edit last recording"
  static let axStart = "Start of the new file", axEnd = "End of the new file"
  static let axWave = "Waveform. Use the arrow keys to move, Shift with the arrow keys to select."
  static let axRestore = "Bring back this part"
  static func failure(_ f: AEFailure) -> String {
    switch f { case .noSpace: return failSpace; case .noAccess: return failAccess; case .original: return failOriginal; case .unreadable: return unreadable; case .other: return failOther; case .exists: return failExists }
  }
  static let all: [String] = [title, audioOnly, position, length, of, selected, play, pause, remove, undo, redo, zoomIn, zoomOut, showAll, volume,
    keep, close, save, hint, reading, saving, savedAs("x"), showInFinder, failSpace, failAccess, failOriginal, failOther, failExists, unreadable,
    closeAsk, closeBody, closeYes, closeNo, edit, menuEdit, axStart, axEnd, axWave, axRestore]
}
