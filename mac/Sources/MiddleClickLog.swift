import Foundation

// The middle click engine's own small log, ~/Library/Logs/PS/middleclick.log (never sent anywhere), as the helper
// had its own. Only what the engine did ("middle click sent", "tap switched back on"), never what is on screen.
// Master 1.90 safety review: the tap callbacks and everything under the engine's lock only ENQUEUE a line here (a serial
// background queue does the file work), and never call masterLog, whose file write is synchronous. Past 1 MB the log
// moves to middleclick.previous.log (one kept).
enum MiddleClickLog {
  static let q = DispatchQueue(label: "ps.middleclick.log", qos: .utility)
  static let url = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/PS/middleclick.log")
  private static let previous = url.deletingLastPathComponent().appendingPathComponent("middleclick.previous.log")
  /// A self test copy writes nothing.
  static var muted = ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil
  private static let stamp: DateFormatter = {
    let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd HH:mm:ss.SSS"; return f
  }()

  /// Waits until every line written so far is on disk (at quit), but never longer than `timeout` seconds: a stalled
  /// file write never holds up quit or an update restart (Master 1.90 Gate 2, finding 10). True: all on disk in time.
  @discardableResult
  static func flush(timeout: Double) -> Bool {
    let done = DispatchSemaphore(value: 0)
    q.async { done.signal() }
    return done.wait(timeout: .now() + max(0, timeout)) == .success
  }

  /// Gate 2 round 2 (finding 6): while 1Password or Signal is in front nothing is written, so no line and no
  /// timestamp ever marks the moment one of them came forward or was used (BuildRules). MiddleClickTap.setFront keeps
  /// it, inside the gate's own flip. Gate 2 round 4 (finding 2): write also reads the shared closed state that
  /// Protected's own transition publishes before any subscriber runs, so it is silent from that first moment.
  private static let quietMu = NSLock()
  private static var quietNow = false
  static func setQuiet(_ q: Bool) { quietMu.lock(); quietNow = q; quietMu.unlock() }
  static var quiet: Bool { quietMu.lock(); defer { quietMu.unlock() }; return quietNow }
  /// Where lines go instead of the file (the test's injected sink). nil in Master: the file.
  static var sink: ((String) -> Void)? = nil

  fileprivate static func write(_ s: String) {
    guard !quiet, !MiddleClickGate.protected.value else { return }   // round 4 (finding 2): Protected's own closure too
    if let sink { sink(s); return }
    guard !muted else { return }
    let now = Date()
    q.async {
      let line = "\(stamp.string(from: now))  \(s)\n"
      let fm = FileManager.default
      try? fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
      if let size = (try? fm.attributesOfItem(atPath: url.path))?[.size] as? Int, size > 1_000_000 {
        try? fm.removeItem(at: previous)
        try? fm.moveItem(at: url, to: previous)
      }
      if let h = try? FileHandle(forWritingTo: url) {
        h.seekToEndOfFile(); h.write(Data(line.utf8)); try? h.close()
      } else {
        try? Data(line.utf8).write(to: url)
      }
    }
  }
}

/// Any thread, never blocks: hands the line to the log queue.
func middleClickLog(_ s: String) { MiddleClickLog.write(s) }
