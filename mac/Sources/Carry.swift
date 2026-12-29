import CryptoKit
import Foundation

// Master 1.88 carry187, the Mac's part (rules and why: CarryCore.swift). The developer's private build only (CarryCore.allowed): every
// other build never lists, reads or moves anything in Downloads, and never writes its keys. After an owner's unlock that
// reached the server, the main page asks once ({type:"carry:look"}); Master lists Downloads (only there, and only "Master backup
// YYYY-MM-DD.psbackup" files saved in the two weeks before this Mac first ran 1.88), and sends the newest one it has not
// offered before to the Tab list. When the page says the import of that file finished ({type:"carry:done", hash}), the
// same file, unchanged, goes to the Trash (never deleted). Off the main thread; a test copy never looks and keeps nothing.
final class Carry {
  static let shared = Carry(
    enabled: CarryCore.allowed(profile: Profile.current?.name, layer: Profile.layerName) && ProcessInfo.processInfo.environment["PS_SELFTEST"] == nil,
    defaults: .standard,
    downloads: { FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first },
    trash: { try FileManager.default.trashItem(at: $0, resultingItemURL: nil) },
    log: { masterLog($0) })

  /// The developer's private build, not a test copy. Off: every call below returns at once.
  let enabled: Bool
  private let defaults: UserDefaults
  private let downloads: () -> URL?
  private let trash: (URL) throws -> Void
  private let log: (String) -> Void
  private let q = DispatchQueue(label: "com.cincee.ps.carry", qos: .utility)
  private var found: [String: (url: URL, sid: String)] = [:]   // offered in this run: hash to file and the unlock that asked (q only)
  private var looking = false              // q only

  init(enabled: Bool, defaults: UserDefaults, downloads: @escaping () -> URL?, trash: @escaping (URL) throws -> Void, log: @escaping (String) -> Void) {
    self.enabled = enabled; self.defaults = defaults; self.downloads = downloads; self.trash = trash; self.log = log
  }

  /// At launch: the first launch of a build with this code is when 1.88 came (only files from before it are 1.87's).
  func launched(now: Double = Date().timeIntervalSince1970) {
    guard enabled else { return }
    q.async { [self] in
      if defaults.double(forKey: CarryCore.sinceDefault) <= 0 { defaults.set(now, forKey: CarryCore.sinceDefault) }
    }
  }

  /// The page's ask, from the unlock `sid`. `send` gets the file's hash and the Tab list's message (naming `sid`), on the
  /// main thread. Master 1.89 keep189 (Astra r5 7): the file counts as offered only once `delivered(hash, sid:)` says the main
  /// page, still in that same unlock, opened the import screen with it; until then every look offers it again.
  func look(sid: String, _ send: @escaping (String, String) -> Void) {
    guard enabled, CarryCore.validSid(sid) else { return }
    q.async { [self] in
      guard !looking else { return }
      looking = true
      defer { looking = false }
      let since = defaults.double(forKey: CarryCore.sinceDefault)
      guard since > 0, let dir = downloads(), let names = try? FileManager.default.contentsOfDirectory(atPath: dir.path) else { return }
      var seen: [CarryCore.Seen] = []
      for name in names where CarryCore.matches(name) {
        let url = dir.appendingPathComponent(name)
        guard let v = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]),
              v.isRegularFile == true, let size = v.fileSize, let at = v.contentModificationDate else { continue }
        seen.append(.init(name: name, size: size, mtime: at.timeIntervalSince1970))
      }
      let offered = defaults.stringArray(forKey: CarryCore.offeredKey) ?? []
      for name in CarryCore.candidates(seen, since: since) {
        let url = dir.appendingPathComponent(name)
        guard let data = try? Data(contentsOf: url), data.count <= CarryCore.maxBytes, let text = String(data: data, encoding: .utf8) else { continue }
        let hash = CarryCore.hex(SHA256.hash(data: data))
        if offered.contains(hash) { continue }
        if CarryCore.madeBy(text) != nil { continue }   // review fix 2 (Astra Low 1): made by a later Master, not 1.87
        guard let json = CarryCore.message(hash: hash, text: text, sid: sid) else { continue }
        found[hash] = (url, sid)
        log("Master carry: a 1.87 backup in Downloads is offered for import")
        DispatchQueue.main.async { send(hash, json) }
        return
      }
    }
  }

  /// The main page, in the unlock `sid` that asked, opened the import screen with the file (main.swift "carry:opened"):
  /// this file is not offered again. Any other unlock (a lock and another sign in since, another account) changes nothing.
  func delivered(_ hash: String, sid: String) {
    guard enabled, CarryCore.validHash(hash), CarryCore.validSid(sid) else { return }
    q.async { [self] in
      guard found[hash]?.sid == sid else { return }
      defaults.set(CarryCore.remember(defaults.stringArray(forKey: CarryCore.offeredKey) ?? [], hash), forKey: CarryCore.offeredKey)
    }
  }

  /// The page imported the offered file in full, in the unlock `sid` that asked: that file, still the same bytes, goes to
  /// the Trash.
  func done(_ hash: String, sid: String) {
    guard enabled, CarryCore.validHash(hash), CarryCore.validSid(sid) else { return }
    q.async { [self] in
      guard let f = found[hash], f.sid == sid else { return }
      found.removeValue(forKey: hash)
      let url = f.url
      guard let data = try? Data(contentsOf: url), CarryCore.hex(SHA256.hash(data: data)) == hash else { return }
      do { try trash(url); log("Master carry: the imported backup went to the Trash") }
      catch { log("Master carry: the imported backup could not go to the Trash") }
    }
  }

  /// Tests: waits until the work queued so far has run.
  func settle() { q.sync {} }
}
