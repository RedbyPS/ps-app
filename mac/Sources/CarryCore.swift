import Foundation

// Master 1.88 carry187: a 1.87 "Export my data" file brought into 1.88 after its first unlock. 1.87 could drop new tasks the
// server refused for want of a login (web tests/recover-import.test.ts), and the only copy left was the running
// 1.87 page's list, which Settings, Export my data saves. 1.87 saved that file with its Save panel, which opens on
// Downloads with the name "Master backup YYYY-MM-DD.psbackup" (web core/backup.ts backupFileName, main.swift
// download(_:decideDestinationUsing:)). 1.88 looks there, and only there, for that exact name, and hands the newest file it
// has not offered before to the Tab list, which opens the existing import screen with it chosen (web
// core/carry.ts). The page imports it with the safe import (only records the server never had, same account only); a
// file imported in full goes to the Trash. The rules (pure, tested in tests/carry-test.sh); Carry.swift does the work.
enum CarryCore {
  /// The developer's private build only (coordinator, 11 Dec 2026): listing Downloads can make macOS ask for Downloads access, so no
  /// other build ever looks. The developer's private build: its layer profile is "red" (Resources/build-layer.json, written by
  /// build.sh from ps-layer/profile.json), or an assembled build whose profile is "red". The G Squad build (profile
  /// "gsquad"), Jan's ("jan"), the public export and a self test copy (neither file) never do.
  static func allowed(profile: String?, layer: String?) -> Bool {
    if let profile { return profile == "red" }
    return layer == "red"
  }
  /// UserDefaults: when this Mac first ran a build with this code (seconds). Only a file saved before that can be a 1.87 one.
  static let sinceDefault = "carry187.since"
  /// UserDefaults: the SHA-256 of every file already offered (offered once per file).
  static let offeredKey = "carry187.offered"
  /// Master 1.89 review fix 2 (Astra Low 1): no age limit any more. The first launch of this build is not when 1.87 ended (a Mac
  /// can run 1.88 for weeks first), so a cut off tied to it could hide the genuine 1.87 rescue export. Every unstamped file
  /// saved before that launch is tried, newest first, each offered once; at most this many per look.
  static let maxTried = 50
  /// The import screen's own limit for a picked file (web views/LocalFirst.tsx picked).
  static let maxBytes = 150_000_000
  static let keepOffered = 50

  /// Exactly the name 1.87 gave the file ("PS backup 2026-12-11.psbackup"): nothing renamed, numbered or hidden.
  static func matches(_ name: String) -> Bool {
    name.range(of: #"^PS backup [0-9]{4}-[0-9]{2}-[0-9]{2}\.psbackup$"#, options: .regularExpression) != nil
  }

  struct Seen: Equatable { let name: String; let size: Int; let mtime: Double }
  /// The files to try, newest first: the right name, a size the import screen takes, saved before `since` (any age).
  /// Nothing when `since` is unknown.
  static func candidates(_ files: [Seen], since: Double) -> [String] {
    guard since > 0 else { return [] }
    return Array(files.filter { matches($0.name) && $0.size > 0 && $0.size <= maxBytes && $0.mtime <= since }
      .sorted { $0.mtime != $1.mtime ? $0.mtime > $1.mtime : $0.name > $1.name }.map(\.name).prefix(maxTried))
  }

  /// Master 1.89 review fix 2 (Astra Low 1): the Master version a backup names as the one that wrote it (web
  /// core/backup.ts `made`, outside the sealed part), or nil. 1.87 and 1.88 never wrote it, so a file that names any
  /// version is never a 1.87 rescue export and is not offered. Only a version name counts.
  static func madeBy(_ text: String) -> String? {
    guard let d = text.data(using: .utf8), let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
          let m = o["made"] as? String, m.range(of: #"^V[0-9]{1,3}\.[0-9]{1,3}$"#, options: .regularExpression) != nil else { return nil }
    return m
  }
  static func validHash(_ s: String) -> Bool { s.range(of: #"^[0-9a-f]{64}$"#, options: .regularExpression) != nil }
  /// Master 1.89 keep189 (Astra r5 7): the id of the unlock that asked (web core/vault.ts unlockToken), new at every
  /// unlock. It travels with the offer, and only that same unlock can take the file or have it counted as offered.
  static func validSid(_ s: String) -> Bool { s.range(of: #"^[A-Za-z0-9_-]{1,64}$"#, options: .regularExpression) != nil }
  static func hex<S: Sequence>(_ bytes: S) -> String where S.Element == UInt8 { bytes.map { String(format: "%02x", $0) }.joined() }

  /// The offered list with `hash` added (each once, the newest kept).
  static func remember(_ list: [String], _ hash: String) -> [String] {
    Array((list.filter { $0 != hash && validHash($0) } + [hash]).suffix(keepOffered))
  }

  /// The message for the Tab list (web core/carry.ts cleanCarry), naming the unlock that asked.
  static func message(hash: String, text: String, sid: String) -> String? {
    guard validHash(hash), validSid(sid), !text.isEmpty, text.utf8.count <= maxBytes,
          let d = try? JSONSerialization.data(withJSONObject: ["type": "carry:file", "hash": hash, "text": text, "sid": sid]) else { return nil }
    return String(data: d, encoding: .utf8)
  }
}
