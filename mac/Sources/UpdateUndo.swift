import Foundation

// 1.93 Grace (native review round 2, finding 1): an app update installs the new web files before it swaps the app. When a
// later check refuses (a page could not prove its changes are saved), the previous install must still work: the web
// files go back exactly as they were. Before the install, every file the new build would REPLACE with different bytes is
// copied aside, and every file it would ADD is listed; undoing puts index.html back first (so the old build is the one
// that loads), then the other replaced files, then removes the added ones. Files with the same bytes are left alone.
// Updater queue only (file work, never the main thread). Tested in tests/update-undo-test.sh with temporary folders.
enum UpdateWebUndo {
  struct Plan: Codable, Equatable {
    var replaced: [String] = []   // relative paths, backed up under the backup folder
    var added: [String] = []      // relative paths the install creates
  }
  static let planName = "undo-plan.json"

  /// Every regular file under `root`, as relative paths.
  static func files(_ root: URL) -> [String] {
    let base = root.standardizedFileURL.path
    var out: [String] = []
    let e = FileManager.default.enumerator(at: root, includingPropertiesForKeys: [.isDirectoryKey])
    while let u = e?.nextObject() as? URL {
      if (try? u.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true { continue }
      out.append(String(u.standardizedFileURL.path.dropFirst(base.count + 1)))
    }
    return out.sorted()
  }

  /// Before installing `src` over `dest`: copies aside what would change, lists what would be added. Throws on any failure
  /// (then nothing may be installed).
  @discardableResult
  static func snapshot(src: URL, dest: URL, backup: URL) throws -> Plan {
    let fm = FileManager.default
    try? fm.removeItem(at: backup)
    try fm.createDirectory(at: backup, withIntermediateDirectories: true)
    var plan = Plan()
    for rel in files(src) {
      let to = dest.appendingPathComponent(rel)
      guard fm.fileExists(atPath: to.path) else { plan.added.append(rel); continue }
      if fm.contentsEqual(atPath: to.path, andPath: src.appendingPathComponent(rel).path) { continue }
      let b = backup.appendingPathComponent(rel)
      try fm.createDirectory(at: b.deletingLastPathComponent(), withIntermediateDirectories: true)
      try fm.copyItem(at: to, to: b)
      plan.replaced.append(rel)
    }
    let d = try JSONEncoder().encode(plan)
    try d.write(to: backup.appendingPathComponent(planName), options: .atomic)
    return plan
  }

  /// Puts `dest` back as it was before the install the backup was made for. Round 3: every file is tried (one failure
  /// never skips the rest), and anything that could not be put back or removed is thrown, never reported as restored.
  static func restore(backup: URL, dest: URL) throws {
    let fm = FileManager.default
    guard let d = fm.contents(atPath: backup.appendingPathComponent(planName).path) else { throw UndoError("no undo plan") }
    let plan = try JSONDecoder().decode(Plan.self, from: d)
    let order = plan.replaced.filter { $0 == "index.html" } + plan.replaced.filter { $0 != "index.html" }
    var notBack: [String] = [], notGone: [String] = []
    for rel in order {
      let to = dest.appendingPathComponent(rel)
      let tmp = to.deletingLastPathComponent().appendingPathComponent(".\(to.lastPathComponent).undo")
      try? fm.removeItem(at: tmp)
      do {
        try fm.copyItem(at: backup.appendingPathComponent(rel), to: tmp)
        guard rename(tmp.path, to.path) == 0 else { try? fm.removeItem(at: tmp); notBack.append(rel); continue }
      } catch { notBack.append(rel) }
    }
    for rel in plan.added {
      let u = dest.appendingPathComponent(rel)
      guard fm.fileExists(atPath: u.path) else { continue }
      do { try fm.removeItem(at: u) } catch { notGone.append(rel) }
      if fm.fileExists(atPath: u.path), !notGone.contains(rel) { notGone.append(rel) }
    }
    var why: [String] = []
    if !notBack.isEmpty { why.append("could not put back \(notBack.joined(separator: ", "))") }
    if !notGone.isEmpty { why.append("could not remove the added \(notGone.joined(separator: ", "))") }
    if !why.isEmpty { throw UndoError(why.joined(separator: "; ")) }
  }

  struct UndoError: Error, CustomStringConvertible {
    let description: String
    init(_ s: String) { description = s }
  }
}

/// What putting an app update back does, in order, for what it had done so far (Updater.undoAll): the helper is stopped
/// first (it would SIGTERM this Master 15 s later), then the journal is put back, then the app is swapped back, then the web
/// files are restored. Pure, so each refusal point is tested.
enum UpdateUndoPlan {
  enum Action: Equatable { case stopHelper, restoreJournal, swapBack, restoreWeb }
  static func actions(webBackup: Bool, swapped: Bool, helper: Bool, journal: Bool) -> [Action] {
    var a: [Action] = []
    if helper { a.append(.stopHelper) }
    if journal { a.append(.restoreJournal) }
    if swapped { a.append(.swapBack) }
    if webBackup { a.append(.restoreWeb) }
    return a
  }
}

/// The guarded steps of an app update (Updater.runAppInstall): before each step a fresh page round (main thread); only
/// when it says yes does the step's work run (updater queue). A no ends the chain with `refused`, a thrown error with
/// `failed`; both on the main thread, and Updater then puts back what was done. No page guard at all (no app delegate)
/// answers no: the update never goes on unguarded. Pure sequencing; the hops are injected.
final class UpdateGuardChain {
  struct Step { let name: String; let work: () throws -> Void }
  private let guardStep: (String, @escaping (Bool) -> Void) -> Void
  private let onWork: (@escaping () -> Void) -> Void
  private let onMain: (@escaping () -> Void) -> Void
  init(guardStep: @escaping (String, @escaping (Bool) -> Void) -> Void,
       onWork: @escaping (@escaping () -> Void) -> Void, onMain: @escaping (@escaping () -> Void) -> Void) {
    self.guardStep = guardStep; self.onWork = onWork; self.onMain = onMain
  }
  func run(_ steps: [Step], then: @escaping () -> Void, refused: @escaping (String) -> Void, failed: @escaping (String) -> Void) {
    guard let s = steps.first else { return then() }
    guardStep(s.name) { [self] ok in
      guard ok else { return refused(s.name) }
      onWork { [self] in
        do { try s.work() } catch { let why = "\(error)"; return onMain { failed(why) } }
        onMain { [self] in run(Array(steps.dropFirst()), then: then, refused: refused, failed: failed) }
      }
    }
  }
}

/// Round 3 (native review round 2, finding 4): the update journal is written and read back, or the write throws (it used
/// to drop every error, and the helper then started without a journal it could read). Removing one that should not be
/// there throws when it stays.
enum UpdateJournalFile {
  static func write(_ data: Data, to url: URL) throws {
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try data.write(to: url, options: .atomic)
    guard FileManager.default.contents(atPath: url.path) == data else { throw UpdateWebUndo.UndoError("the journal did not read back") }
  }
  static func remove(_ url: URL) throws {
    let fm = FileManager.default
    guard fm.fileExists(atPath: url.path) else { return }
    try fm.removeItem(at: url)
    if fm.fileExists(atPath: url.path) { throw UpdateWebUndo.UndoError("the journal is still there") }
  }
}

/// Round 3: before a restart's teardown is approved, the handoff must be usable: the helper still running a moment after
/// it started (it exits at once on a journal it cannot read), and the journal on disk exactly the one written for it.
enum UpdateHandoffCheck {
  /// nil: usable. Otherwise why not.
  static func problem(helperRunning: Bool, journalBack: Data?, written: Data) -> String? {
    if !helperRunning { return "the helper stopped right after it started" }
    guard let back = journalBack else { return "the journal could not be read" }
    if back != written { return "the journal on disk is not the one written for the helper" }
    return nil
  }
}

/// Round 3: runs a put back plan (UpdateUndoPlan) with the real operations injected. Every action runs (a failure never
/// skips the rest); the problems come back, empty only when everything is back. A helper that did not stop is a problem,
/// never treated as harmless.
enum UpdateUndoRunner {
  struct Ops {
    var stopHelper: () -> Bool
    var restoreJournal: () throws -> Void
    var swapBack: () throws -> Void
    var restoreWeb: () throws -> Void
  }
  static func run(_ plan: [UpdateUndoPlan.Action], _ ops: Ops) -> [String] {
    var problems: [String] = []
    for a in plan {
      switch a {
      case .stopHelper: if !ops.stopHelper() { problems.append("the helper did not stop") }
      case .restoreJournal: do { try ops.restoreJournal() } catch { problems.append("journal: \(error)") }
      case .swapBack: do { try ops.swapBack() } catch { problems.append("app: \(error)") }
      case .restoreWeb: do { try ops.restoreWeb() } catch { problems.append("web files: \(error)") }
      }
    }
    return problems
  }
}

/// Closeout (native review round 3): what the panel says when an update stops. Only words that already ship: the title
/// "Update stopped", the reason (a step's existing error text, or "Could not save. Try again."), and " Nothing was
/// changed." ONLY when everything was put back. After a partial put back that clause would be false, so it is left out,
/// and the Tab list page (whose error line always adds it, web MacUpdate.tsx) is not given the error state.
enum UpdateStopWords {
  static let title = "Update stopped"
  static let unchanged = "Nothing was changed."
  /// The panel's line for a reason.
  static func sub(_ reason: String, partial: Bool) -> String {
    let said = "\(reason.prefix(1).uppercased())\(reason.dropFirst())"
    if partial { return said.hasSuffix(".") ? said : said + "." }
    return "\(said). \(unchanged)"
  }
  /// Whether the Tab list page may show the error (it adds "Nothing was changed." itself).
  static func pageMayShowError(partial: Bool) -> Bool { !partial }
}
