import CryptoKit
import Foundation

// Website rules, second step (24 Dec 2026): the wider list. NOT SWITCHED ON: no other file of the app uses this one yet, and Settings shows no
// switch for it. Pure: no window, no network, nothing kept. What is still open is in siterules/report.md.
//
// An address goes in and a kind comes out. The address is looked at and dropped; it is never kept, logged, counted or sent.
//  - Entertainment: a short list of our own, by hand (SiteList.shows). A big public list calls shops and work tools "entertainment", and a wrong
//    hit hurts more than a missing one.
//  - Adult: a public list, packed into short numbers (SitePack), so not one name of it can be read in the app or its files. A hit has no name:
//    the rule gets the same word for all of them (SiteHit.key), so the name cannot reach the card, Screen time, a log, the vault or a friend.

/// What a page is, as far as the rules need it.
struct SiteHit: Equatable {
  enum Kind: String { case entertainment, adult }
  var kind: Kind
  /// Only for entertainment. Adult: nil, always; the card then says "You've been on this site for".
  var name: String?
  /// What the rule counts under (SiteRulesCore). All adult sites are one, so changing between them starts nothing new and tells nothing apart.
  var key: String { kind == .adult ? "\u{0}private" : name ?? "" }
}

enum SiteAddress {
  /// The host of a web page's address: small letters, no port, no user name, no "www.". nil for everything that is not a web site (a file, the
  /// browser's own pages, an address made of numbers, a name without a dot).
  static func host(_ address: String?) -> String? {
    guard var s = address?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty, s.count <= 4096 else { return nil }
    if let r = s.range(of: "://") {
      guard ["http", "https"].contains(s[..<r.lowerBound].lowercased()) else { return nil }
      s = String(s[r.upperBound...])
    } else if s.prefix(12).contains(":"), let c = s.firstIndex(of: ":"), !s[s.index(after: c)...].prefix(1).allSatisfy(\.isNumber) { return nil }   // about:blank, data:, mailto:
    s = String(s.prefix { !"/?#\\".contains($0) })
    if let at = s.lastIndex(of: "@") { s = String(s[s.index(after: at)...]) }
    if s.hasPrefix("[") { return nil }
    s = String(s.prefix { $0 != ":" }).lowercased()
    while s.hasSuffix(".") { s.removeLast() }
    if s.hasPrefix("www.") { s.removeFirst(4) }
    let labels = s.split(separator: ".", omittingEmptySubsequences: false)
    guard labels.count >= 2, s.count <= 253, labels.allSatisfy({ !$0.isEmpty && $0.count <= 63 && !$0.contains(" ") }), !labels.last!.allSatisfy(\.isNumber) else { return nil }
    return s
  }
  /// The host itself, then without its first part, and so on, down to two parts: "a.b.example.com", "b.example.com", "example.com".
  /// Whole parts only, so "essex.example" is never read as something inside it.
  static func steps(_ host: String) -> [String] {
    var parts = host.split(separator: ".").map(String.init), out: [String] = []
    while parts.count >= 2 { out.append(parts.joined(separator: ".")); parts.removeFirst() }
    return out
  }
}

/// A list of hosts as sorted numbers of 8 bytes. File: "MSL1", the day it was made (yyyymmdd, 4 bytes), how many (4 bytes), then the numbers, all
/// little endian. Read in place, so it costs no memory to speak of; a look is about twenty comparisons.
struct SitePack {
  static let magic = Array("MSL1".utf8)
  let day: Int, count: Int
  private let data: Data

  static func number(_ host: String) -> UInt64 { SHA256.hash(data: Data(host.utf8)).prefix(8).reduce(0) { $0 << 8 | UInt64($1) } }
  static func pack(_ hosts: [String], day: Int) -> Data {
    let n = Array(Set(hosts.map(number))).sorted()
    var d = Data(magic)
    func put<T: FixedWidthInteger>(_ v: T) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }
    put(UInt32(day)); put(UInt32(n.count)); n.forEach { put($0) }
    return d
  }
  /// nil for a file that is damaged, cut off or not one of these: then the rule has no list and does nothing.
  init?(_ file: Data) {
    let d = file.startIndex == 0 ? file : Data(file)
    guard d.count >= 12, Array(d.prefix(4)) == SitePack.magic else { return nil }
    func u32(_ at: Int) -> Int { d.withUnsafeBytes { Int(UInt32(littleEndian: $0.loadUnaligned(fromByteOffset: at, as: UInt32.self))) } }
    let n = u32(8)
    guard d.count == 12 + n * 8 else { return nil }
    day = u32(4); count = n; data = d
  }
  func has(_ host: String) -> Bool {
    let want = SitePack.number(host)
    return data.withUnsafeBytes { p in
      var lo = 0, hi = count - 1
      while lo <= hi {
        let mid = (lo + hi) / 2, v = UInt64(littleEndian: p.loadUnaligned(fromByteOffset: 12 + mid * 8, as: UInt64.self))
        if v == want { return true }
        if v < want { lo = mid + 1 } else { hi = mid - 1 }
      }
      return false
    }
  }
}

struct SiteList {
  var adult: SitePack?
  /// Sites he says are none of these. They win over everything.
  var never: Set<String> = []

  /// Entertainment, by hand: places people go to watch, scroll or play. A site belongs here only when that is all it is for. No shops, no news,
  /// no search, no mail, no maps, nothing people also work with.
  static let shows: [String: String] = [
    "youtube.com": "YouTube", "youtu.be": "YouTube", "netflix.com": "Netflix", "primevideo.com": "Prime Video", "disneyplus.com": "Disney+", "hulu.com": "Hulu", "max.com": "Max", "hbomax.com": "Max",
    "paramountplus.com": "Paramount+", "peacocktv.com": "Peacock", "crunchyroll.com": "Crunchyroll", "tubitv.com": "Tubi", "pluto.tv": "Pluto TV", "plex.tv": "Plex", "dailymotion.com": "Dailymotion",
    "rumble.com": "Rumble", "kick.com": "Kick", "twitch.tv": "Twitch", "tiktok.com": "TikTok", "9gag.com": "9GAG", "imgur.com": "Imgur", "miniclip.com": "Miniclip", "poki.com": "Poki", "crazygames.com": "CrazyGames",
  ]
  /// Parts of those sites that are work: the studio, the help and the API of a video site.
  static let work: Set<String> = ["studio.youtube.com", "music.youtube.com", "support.youtube.com", "developers.youtube.com", "help.netflix.com", "jobs.netflix.com", "ads.tiktok.com", "seller.tiktok.com", "business.tiktok.com", "developers.tiktok.com", "dev.twitch.tv", "dashboard.twitch.tv"]

  /// The one question. `address`: of the page in front; it is not kept. nil: none of our business.
  func look(_ address: String?) -> SiteHit? {
    guard let h = SiteAddress.host(address) else { return nil }
    let steps = SiteAddress.steps(h)
    if steps.contains(where: { never.contains($0) || SiteList.work.contains($0) }) { return nil }
    for s in steps { if let n = SiteList.shows[s] { return SiteHit(kind: .entertainment, name: n) } }
    if let a = adult, steps.contains(where: a.has) { return SiteHit(kind: .adult, name: nil) }
    return nil
  }
}

/// A web site kept as an app of its own (Brave, Chrome, Edge: "com.brave.Browser.app.<letters>", Safari: "com.apple.Safari.WebApp.<number>") has
/// the site's name as its app name. Screen time takes app names (ScreenTime.setCurrent), and from there it goes into this Mac's file, the vault,
/// the Rewind and the timeline. So such an app has to be looked at there first: an adult one is not counted and has no name.
enum SiteApps {
  static func isWebApp(_ id: String?) -> Bool {
    guard let id else { return false }
    if id.hasPrefix("com.apple.Safari.WebApp.") { return true }
    guard let r = id.range(of: ".app."), r.upperBound < id.endIndex else { return false }
    return ["com.brave.Browser", "com.google.Chrome", "com.microsoft.edgemac", "com.vivaldi.Vivaldi", "com.operasoftware.Opera", "org.chromium.Chromium"].contains { id[..<r.lowerBound].hasPrefix($0) }
  }
  /// May Screen time count this app under its name? `address`: the page the app opens (its Info.plist says it), nil when it does not say.
  /// A web app that does not say what it is keeps its time but not its name.
  enum Count: Equatable { case asItIs, withoutName, not }
  static func count(id: String?, address: String?, list: SiteList) -> Count {
    guard isWebApp(id) else { return .asItIs }
    guard SiteAddress.host(address) != nil else { return .withoutName }
    return list.look(address)?.kind == .adult ? .not : .asItIs
  }
}
