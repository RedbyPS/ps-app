import Foundation

// The table of rates: the WHOLE table, at most four times a day, never what he asked for. Three public addresses without a key, each asked with
// the same plain question every time, so nobody can learn anything from them but that somebody wants all rates. Through the Mac's normal network,
// so through his VPN like everything. The rules (who is believed, what happens to a strange jump) are in MoneyCore.swift, MoneyRates.join.
final class MoneyFetch {
  static let bank = "https://nbg.gov.ge/gw/api/ct/monetarypolicy/currencies/en/json/"
  static let wide = "https://api.frankfurter.dev/v2/rates?base=usd"
  static let check = "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json"
  private let file: URL, given: MoneyTable, q: DispatchQueue, get: (String, @escaping (Data?) -> Void) -> Void
  private(set) var table: MoneyTable
  private var tried: Double?, got: Double?, busy = false

  /// file: the last good table. given: the one the app came with.
  init(file: URL, given: MoneyTable, queue: DispatchQueue, get: @escaping (String, @escaping (Data?) -> Void) -> Void = MoneyFetch.ask) {
    self.file = file; self.given = given; q = queue; self.get = get
    let kept = (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(MoneyTable.self, from: $0) }.flatMap { Self.whole($0) ? $0 : nil }
    let newer = kept.map { ($0.sources[0].date) >= given.sources[0].date } ?? false
    table = newer ? kept! : given
    if newer, let at = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.modificationDate] as? Date { got = at.timeIntervalSince1970 }
  }
  static func whole(_ t: MoneyTable) -> Bool { t.gel["GEL"] == 1 && (t.gel["USD"] ?? 0) > 0 && t.gel.count >= 40 && !t.sources.isEmpty && t.gel.values.allSatisfy { $0.isFinite && $0 > 0 } }

  /// On the queue. done(true): there is a new table.
  func refresh(now: Double, today: String, _ done: @escaping (Bool) -> Void) {
    guard !busy, MoneyRates.due(at: now, tried: tried, got: got) else { return }
    busy = true; tried = now
    var a: Data?, b: Data?, c: Data?; let g = DispatchGroup()
    for (url, put) in [(Self.bank, { a = $0 }), (Self.wide, { b = $0 }), (Self.check, { c = $0 })] as [(String, (Data?) -> Void)] { g.enter(); get(url) { d in self.q.async { put(d); g.leave() } } }
    g.notify(queue: q) { [self] in
      busy = false
      let r = MoneyRates.join(bank: a.flatMap(MoneyRates.bank), wide: b.flatMap(MoneyRates.wide), check: c.flatMap(MoneyRates.check), old: table, codes: Set(given.gel.keys), today: today)
      guard let t = r.table, Self.whole(t) else { done(false); return }
      table = t; got = now
      try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
      if let d = try? JSONEncoder().encode(t) { try? d.write(to: file, options: .atomic) }
      done(true)
    }
  }
  private static let session: URLSession = {
    let c = URLSessionConfiguration.ephemeral; c.timeoutIntervalForRequest = 10; c.timeoutIntervalForResource = 20; c.httpShouldSetCookies = false; c.httpCookieAcceptPolicy = .never; c.waitsForConnectivity = false
    c.httpAdditionalHeaders = ["User-Agent": "rates", "Accept": "application/json"]; return URLSession(configuration: c)
  }()
  static func ask(_ url: String, _ done: @escaping (Data?) -> Void) {
    guard let u = URL(string: url) else { done(nil); return }
    session.dataTask(with: u) { d, r, _ in done((r as? HTTPURLResponse)?.statusCode == 200 ? d : nil) }.resume()
  }
}
