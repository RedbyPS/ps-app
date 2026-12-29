// Tests for Sources/UpdateUndo.swift (1.93 Grace round 2). Files only in PS_TEST_DIR (a temporary folder).
import Foundation

var failed = 0, passed = 0
func check(_ ok: Bool, _ name: String) { if ok { passed += 1; print("ok -", name) } else { failed += 1; print("FAIL -", name) } }
let fm = FileManager.default
let root = URL(fileURLWithPath: ProcessInfo.processInfo.environment["PS_TEST_DIR"]!)
func write(_ u: URL, _ s: String) { try! fm.createDirectory(at: u.deletingLastPathComponent(), withIntermediateDirectories: true); try! s.write(to: u, atomically: true, encoding: .utf8) }
func read(_ u: URL) -> String? { try? String(contentsOf: u, encoding: .utf8) }

// The web files: back up, install (a plain overlay copy, as UpdateFiles.installWeb places files), refuse, restore.
do {
  let dest = root.appendingPathComponent("web"), src = root.appendingPathComponent("staged"), backup = root.appendingPathComponent("undo")
  write(dest.appendingPathComponent("index.html"), "old index")
  write(dest.appendingPathComponent("assets/a-111.js"), "old chunk")
  write(dest.appendingPathComponent("assets/shared.css"), "same")
  write(dest.appendingPathComponent("sounds/tick.mp3"), "old tick")
  write(dest.appendingPathComponent("version.json"), "{\"v\":1}")
  write(src.appendingPathComponent("index.html"), "new index")
  write(src.appendingPathComponent("assets/b-222.js"), "new chunk")
  write(src.appendingPathComponent("assets/shared.css"), "same")
  write(src.appendingPathComponent("sounds/tick.mp3"), "new tick")
  write(src.appendingPathComponent("version.json"), "{\"v\":2}")
  write(src.appendingPathComponent("fonts/new.woff2"), "font")
  let plan = try! UpdateWebUndo.snapshot(src: src, dest: dest, backup: backup)
  check(Set(plan.replaced) == ["index.html", "sounds/tick.mp3", "version.json"], "only files with different bytes are backed up: \(plan.replaced)")
  check(Set(plan.added) == ["assets/b-222.js", "fonts/new.woff2"], "new files are listed: \(plan.added)")
  check(!fm.fileExists(atPath: backup.appendingPathComponent("assets/shared.css").path), "an identical file is not copied")
  for rel in UpdateWebUndo.files(src) {   // the install
    let to = dest.appendingPathComponent(rel)
    try? fm.createDirectory(at: to.deletingLastPathComponent(), withIntermediateDirectories: true)
    try? fm.removeItem(at: to); try! fm.copyItem(at: src.appendingPathComponent(rel), to: to)
  }
  check(read(dest.appendingPathComponent("index.html")) == "new index", "installed")
  try! UpdateWebUndo.restore(backup: backup, dest: dest)
  check(read(dest.appendingPathComponent("index.html")) == "old index" && read(dest.appendingPathComponent("sounds/tick.mp3")) == "old tick"
        && read(dest.appendingPathComponent("version.json")) == "{\"v\":1}", "a refusal after the web files: every replaced file is back")
  check(!fm.fileExists(atPath: dest.appendingPathComponent("assets/b-222.js").path) && !fm.fileExists(atPath: dest.appendingPathComponent("fonts/new.woff2").path),
        "the added files are gone")
  check(read(dest.appendingPathComponent("assets/a-111.js")) == "old chunk" && read(dest.appendingPathComponent("assets/shared.css")) == "same",
        "the old build's own files are untouched: the previous install works")
  check(UpdateWebUndo.files(dest) == ["assets/a-111.js", "assets/shared.css", "index.html", "sounds/tick.mp3", "version.json"], "exactly the files from before")
  check((try? UpdateWebUndo.restore(backup: root.appendingPathComponent("nothing"), dest: dest)) == nil, "no plan: restoring refuses (never guesses)")
}

// Round 3: failures are injected; nothing that is not back is reported as back.
do {
  let dest = root.appendingPathComponent("web2"), src = root.appendingPathComponent("staged2"), backup = root.appendingPathComponent("undo2")
  write(dest.appendingPathComponent("index.html"), "old index")
  write(dest.appendingPathComponent("locked/keep.txt"), "kept")
  write(src.appendingPathComponent("index.html"), "new index")
  write(src.appendingPathComponent("locked/new.js"), "new")
  try! UpdateWebUndo.snapshot(src: src, dest: dest, backup: backup)
  for rel in UpdateWebUndo.files(src) {
    let to = dest.appendingPathComponent(rel)
    try? fm.removeItem(at: to); try! fm.copyItem(at: src.appendingPathComponent(rel), to: to)
  }
  let locked = dest.appendingPathComponent("locked")
  try! fm.setAttributes([.posixPermissions: 0o555], ofItemAtPath: locked.path)   // the added file cannot be removed
  var thrown = ""
  do { try UpdateWebUndo.restore(backup: backup, dest: dest) } catch { thrown = "\(error)" }
  try! fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: locked.path)
  check(thrown.contains("could not remove the added locked/new.js"), "an added file that cannot be removed is reported, never called restored: \(thrown)")
  check(read(dest.appendingPathComponent("index.html")) == "old index", "the rest was still put back (one failure never skips the others)")
}
do {
  let ro = root.appendingPathComponent("readonly")
  try! fm.createDirectory(at: ro, withIntermediateDirectories: true)
  try! fm.setAttributes([.posixPermissions: 0o555], ofItemAtPath: ro.path)
  check((try? UpdateJournalFile.write(Data("{}".utf8), to: ro.appendingPathComponent("journal.json"))) == nil, "a journal that cannot be written throws")
  let blocker = root.appendingPathComponent("afile"); write(blocker, "x")
  check((try? UpdateJournalFile.write(Data("{}".utf8), to: blocker.appendingPathComponent("journal.json"))) == nil, "a journal whose folder cannot be made throws")
  let good = root.appendingPathComponent("work/journal.json")
  check((try? UpdateJournalFile.write(Data("{\"a\":1}".utf8), to: good)) != nil && fm.contents(atPath: good.path) == Data("{\"a\":1}".utf8), "a good write reads back")
  try! fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: ro.path)
  write(ro.appendingPathComponent("journal.json"), "{}")
  try! fm.setAttributes([.posixPermissions: 0o555], ofItemAtPath: ro.path)
  check((try? UpdateJournalFile.remove(ro.appendingPathComponent("journal.json"))) == nil, "a journal that cannot be removed throws (never reported as gone)")
  try! fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: ro.path)
  check((try? UpdateJournalFile.remove(root.appendingPathComponent("none.json"))) != nil, "no journal to remove: fine")
}
do {
  let w = Data("journal".utf8)
  check(UpdateHandoffCheck.problem(helperRunning: true, journalBack: w, written: w) == nil, "helper running and its journal on disk: the handoff is usable")
  check(UpdateHandoffCheck.problem(helperRunning: false, journalBack: w, written: w) != nil, "a helper that exited at once (an unreadable journal): not usable")
  check(UpdateHandoffCheck.problem(helperRunning: true, journalBack: nil, written: w) != nil, "no journal on disk: not usable")
  check(UpdateHandoffCheck.problem(helperRunning: true, journalBack: Data("other".utf8), written: w) != nil, "another journal on disk: not usable")
}
do {
  struct Bad: Error, CustomStringConvertible { let description: String }
  var ran: [String] = []
  let all = UpdateUndoPlan.actions(webBackup: true, swapped: true, helper: true, journal: true)
  let problems = UpdateUndoRunner.run(all, .init(
    stopHelper: { ran.append("helper"); return false },
    restoreJournal: { ran.append("journal"); throw Bad(description: "read only") },
    swapBack: { ran.append("swap") },
    restoreWeb: { ran.append("web"); throw Bad(description: "could not remove the added x") }))
  check(ran == ["helper", "journal", "swap", "web"], "every step still runs after a failure: \(ran)")
  check(problems.contains("the helper did not stop") && problems.contains { $0.hasPrefix("journal:") } && problems.contains { $0.contains("could not remove the added x") }
        && problems.count == 3, "a helper that did not stop, a journal and an added file not removed are all reported: \(problems)")
  let fine = UpdateUndoRunner.run(all, .init(stopHelper: { true }, restoreJournal: {}, swapBack: {}, restoreWeb: {}))
  check(fine.isEmpty, "only when everything is back: no problem")
}

// Closeout: the panel line after a stop (only words that already ship).
check(UpdateStopWords.title == "Update stopped" && UpdateStopWords.unchanged == "Nothing was changed.", "the shipping title and clause")
check(UpdateStopWords.sub("the web files changed while they waited", partial: false) == "The web files changed while they waited. Nothing was changed.",
      "everything put back: the line as it ships")
check(UpdateStopWords.sub("the web files changed while they waited", partial: true) == "The web files changed while they waited.",
      "a partial put back: the same reason without \"Nothing was changed.\"")
check(UpdateStopWords.sub("Could not save. Try again.", partial: true) == "Could not save. Try again.", "a refusal not all put back: the shipping refusal line alone")
check(!UpdateStopWords.sub("x", partial: true).contains("Nothing was changed") && !UpdateStopWords.pageMayShowError(partial: true) && UpdateStopWords.pageMayShowError(partial: false),
      "a partial put back never says nothing changed, and the page (which adds the clause) gets no error state")
do {
  // Undo with injected failures, end to end through the words: any problem makes it partial.
  let all = UpdateUndoPlan.actions(webBackup: true, swapped: true, helper: false, journal: false)
  let p = UpdateUndoRunner.run(all, .init(stopHelper: { true }, restoreJournal: {}, swapBack: {},
                                          restoreWeb: { throw UpdateWebUndo.UndoError("could not remove the added assets/x.js") }))
  check(!p.isEmpty && UpdateStopWords.sub("Could not save. Try again.", partial: !p.isEmpty) == "Could not save. Try again.",
        "an added file left behind: reported, and the panel does not say nothing changed")
}

// What a refusal puts back, at each point.
typealias P = UpdateUndoPlan
check(P.actions(webBackup: false, swapped: false, helper: false, journal: false).isEmpty, "refused before the web files: nothing to put back")
check(P.actions(webBackup: true, swapped: false, helper: false, journal: false) == [.restoreWeb], "refused before the swap: the web files go back")
check(P.actions(webBackup: true, swapped: true, helper: false, journal: false) == [.swapBack, .restoreWeb], "refused at the restart (before the helper): the app is swapped back, then the web files")
check(P.actions(webBackup: true, swapped: true, helper: true, journal: true) == [.stopHelper, .restoreJournal, .swapBack, .restoreWeb],
      "the helper could not finish starting: the helper stops first (it would end this Master), then the journal, the app, the web files")

// The guarded steps.
final class Run {
  var guards: [String] = [], work: [String] = [], result = ""
  var flags = (web: false, swapped: false)
  let chain: UpdateGuardChain
  init(answers: [String: Bool], failAt: String? = nil, noDelegate: Bool = false) {
    var g: [String] = []
    var w: [String] = []
    let box = Box()
    chain = UpdateGuardChain(guardStep: { name, done in
      g.append(name); box.guards = g
      if noDelegate { return done(false) }   // what Updater does with no app delegate
      done(answers[name] ?? true)
    }, onWork: { $0() }, onMain: { $0() })
    let steps: [UpdateGuardChain.Step] = ["before the files", "before the web files", "before the swap"].map { n in
      .init(name: n, work: { w.append(n); box.work = w; if n == failAt { throw NSError(domain: "t", code: 1) } })
    }
    chain.run(steps, then: { box.result = "restart" }, refused: { box.result = "refused: \($0)" }, failed: { _ in box.result = "failed" })
    guards = box.guards; work = box.work; result = box.result
  }
  final class Box { var guards: [String] = [], work: [String] = [], result = "" }
}
do {
  let r = Run(answers: [:])
  check(r.guards == ["before the files", "before the web files", "before the swap"] && r.work.count == 3 && r.result == "restart", "all proven: three rounds, three steps, then the restart")
  let v1 = Run(answers: ["before the files": false])
  check(v1.work.isEmpty && v1.result == "refused: before the files", "veto at the first round: nothing runs")
  let v2 = Run(answers: ["before the web files": false])
  check(v2.work == ["before the files"] && v2.result == "refused: before the web files", "veto before the web files: only the checks ran (nothing to put back)")
  let v3 = Run(answers: ["before the swap": false])
  check(v3.work == ["before the files", "before the web files"] && v3.result == "refused: before the swap", "veto before the swap: the web files were in (they go back)")
  let f = Run(answers: [:], failAt: "before the web files")
  check(f.work == ["before the files", "before the web files"] && f.result == "failed", "a failing step stops the chain")
  let nd = Run(answers: [:], noDelegate: true)
  check(nd.work.isEmpty && nd.result == "refused: before the files", "no app delegate: the update waits, no step runs unguarded")
}

print("\(passed) passed, \(failed) failed")
exit(failed == 0 ? 0 : 1)
