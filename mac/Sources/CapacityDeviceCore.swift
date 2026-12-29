import Foundation

// Master capacity warnings (followups/master-capacity/design.md section 2, "Device disk"): the main page or the Tab list
// asks how much space is left on the volume that holds this app's own data, and Master answers with three numbers in bytes.
// Read only. One volume only: the one under the Application Support folder, read with URLResourceValues (the same keys
// as SecondHost.swift SecondStat.freeGB). Master never lists or reads other volumes, asks for no permission or entitlement
// and shows no prompt. The read runs off the main thread and is done at most once every 30 minutes; every other
// question in between gets the kept answer. The gates are the Kept versions relay's (KeptRelayCore.swift): only while
// the vault is unlocked, never in a test copy, only from the sending page's top frame, and the answer goes back only to
// the page that asked. Nothing here looks at 1Password or Signal.
enum CapacityDeviceCore {
  static let type = "capacity:device"
  static let replyType = "capacity:device:reply"
  /// A request carries nothing but its type, so anything larger is not one.
  static let maxRequestBytes = 256
  /// At most one real read every 30 minutes.
  static let window: TimeInterval = 30 * 60
  /// A failed read is tried again no sooner than a minute later (no storm while a page keeps asking).
  static let failWindow: TimeInterval = 60

  enum Reply: Equatable { case toMain, toOverlay }

  /// Which page gets the answer, or nil when the question is dropped.
  static func route(type: String, fromOverlay: Bool, fromMain: Bool, unlocked: Bool, selfTest: Bool, bytes: Int, mainFrame: Bool = false) -> Reply? {
    guard type == Self.type, unlocked, !selfTest, mainFrame, bytes <= maxRequestBytes, fromOverlay != fromMain else { return nil }
    return fromOverlay ? .toOverlay : .toMain
  }

  /// One read of the app's own volume. asOf is milliseconds since 1970 (the pages' Date.now()).
  struct Reading: Equatable {
    var available: Int64
    var total: Int64
    var asOf: Double
  }

  /// A raw read made into a Reading, or nil when it makes no sense (missing, zero total, negative, more free than total).
  static func reading(available: Int64?, total: Int?, at date: Date) -> Reading? {
    guard let available, let total, total > 0, available >= 0, available <= Int64(total) else { return nil }
    return Reading(available: available, total: Int64(total), asOf: (date.timeIntervalSince1970 * 1000).rounded())
  }

  /// Whether the kept answer still holds at `now`. A good reading lasts 30 minutes, a failed one a minute; a clock that
  /// went backwards makes it stale, so a wrong clock never keeps an old number forever.
  static func fresh(readAt: Date?, ok: Bool, now: Date) -> Bool {
    guard let readAt else { return false }
    let age = now.timeIntervalSince(readAt)
    return age >= 0 && age < (ok ? window : failWindow)
  }

  /// The answer the page gets: {"type":"capacity:device:reply","available":..,"total":..,"asOf":..}, bytes and
  /// milliseconds, or the same three as null when this Mac could not say.
  static func replyJSON(_ r: Reading?) -> String {
    let body: [String: Any] = [
      "type": replyType,
      "available": r.map { NSNumber(value: $0.available) } ?? NSNull(),
      "total": r.map { NSNumber(value: $0.total) } ?? NSNull(),
      "asOf": r.map { NSNumber(value: $0.asOf) } ?? NSNull(),
    ]
    guard let d = try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys]), let s = String(data: d, encoding: .utf8) else {
      return #"{"asOf":null,"available":null,"total":null,"type":"capacity:device:reply"}"#
    }
    return s
  }
}

/// The reader: one read at a time, off the main thread, kept for the window above. Answers always arrive on main.
final class CapacityDevice {
  static let shared = CapacityDevice()

  /// The folder whose volume is measured: this user's Application Support (where Master keeps its own data).
  var folder: () -> URL? = { FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first }
  /// The raw read (swapped in tests). Only the two volume keys of that one folder's volume.
  var read: (URL) -> (available: Int64?, total: Int?) = { url in
    let v = try? url.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey, .volumeTotalCapacityKey])
    return (v?.volumeAvailableCapacityForImportantUsage, v?.volumeTotalCapacity)
  }
  var now: () -> Date = { Date() }

  private let queue = DispatchQueue(label: "com.cincee.ps.capacity-device", qos: .utility)
  private var kept: CapacityDeviceCore.Reading?
  private var readAt: Date?
  private var lastOK = false
  private var waiting: [(String) -> Void] = []   // touched on main only

  /// The answer as JSON, on main: the kept one while it is fresh, else after one new read (questions that arrive while a
  /// read runs wait for that same read).
  func request(_ done: @escaping (String) -> Void) {
    if CapacityDeviceCore.fresh(readAt: readAt, ok: lastOK, now: now()) {
      let json = CapacityDeviceCore.replyJSON(kept)
      DispatchQueue.main.async { done(json) }
      return
    }
    waiting.append(done)
    guard waiting.count == 1 else { return }
    let folder = self.folder, read = self.read, now = self.now
    queue.async { [weak self] in
      let at = now()
      let raw = folder().map(read)
      let r = CapacityDeviceCore.reading(available: raw?.available, total: raw?.total, at: at)
      DispatchQueue.main.async {
        guard let self else { return }
        self.readAt = at; self.lastOK = r != nil; self.kept = r
        let json = CapacityDeviceCore.replyJSON(r)
        let all = self.waiting; self.waiting = []
        all.forEach { $0(json) }
      }
    }
  }
}
