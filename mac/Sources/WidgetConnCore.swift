// The Claude widget connector (Master 1.91, local build only: nothing deployed, nothing registered in Claude), the rules on the
// Mac's side. Pure: no sockets, no Keychain, no windows, so tests/widgetconn-test.sh checks every rule on its own.
// The tool schema and what each call may do are in the web layer (web core/widgetconn.ts): this side only carries
// calls to the main page and back, and makes and hashes keys.
//
// Two ways in (WidgetConn.swift), both off until switched on in Settings, Claude widget:
//  - the relay (the phone widget): Master keeps ONE outbound WebSocket to the person's own relay (web
//    workers/widget-relay), signed with the bridge key; the relay sends {t:"req", id, auth, body} down it, auth being the
//    SHA-256 of the connector key (the key itself never reaches the Mac), and Master answers {t:"res", id, status, body}.
//  - this Mac (Claude Desktop and Claude Code): tools/ps-widget-mcp.mjs connects to a Unix socket in a private folder
//    (Application Support/PS/widget, 0700; the socket 0600; the peer must be this user) and sends one line,
//    {"key": "psw_...", "body": "<JSON-RPC>"}; Master hashes the key here and answers one line, {"status": n, "body": ...}.
// Neither touches the task API (TaskApi.swift): not its 127.0.0.1:47836 listener, not its key, not its Keychain item.
// Nothing here ever logs a body or a key.
import CryptoKit
import Foundation
import Security

enum WidgetConnCore {
  static let tokenPrefix = "psw_"
  static let maxBody = 16 * 1024          // one JSON-RPC message
  static let maxFrame = 64 * 1024         // one frame from the relay or the local socket
  static let maxAnswer = 256 * 1024       // one answer from the page
  static let answerWait = 10.0            // seconds the page has to answer (the relay waits 12)
  static let ping = 25.0                  // seconds between keepalive pings on the relay socket
  static let socketFolder = "widget", socketName = "mcp.sock"

  // MARK: connector keys
  private static let b64url = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_".utf8)
  /// "psw_" and 43 base64url characters: 32 bytes (256 bits) from the system's secure random source.
  static func newToken() -> String? {
    var b = [UInt8](repeating: 0, count: 32)
    guard SecRandomCopyBytes(kSecRandomDefault, b.count, &b) == errSecSuccess else { return nil }
    return tokenPrefix + base64url(Data(b))
  }
  static func validToken(_ s: String) -> Bool {
    s.utf8.count == 47 && s.hasPrefix(tokenPrefix) && s.utf8.dropFirst(4).allSatisfy { b64url.contains($0) }
  }
  static func sha256hex(_ s: String) -> String { SHA256.hash(data: Data(s.utf8)).map { String(format: "%02x", $0) }.joined() }
  static func tail(_ s: String) -> String { String(s.suffix(4)) }
  static func base64url(_ d: Data) -> String {
    d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
  }
  static func isHex(_ s: String, _ n: Int) -> Bool { s.utf8.count == n && s.utf8.allSatisfy { ($0 >= 48 && $0 <= 57) || ($0 >= 97 && $0 <= 102) } }
  /// A request id for the page (core: [a-z0-9]{8,40}) and the relay (24 hex).
  static func newId() -> String {
    var b = [UInt8](repeating: 0, count: 12)
    _ = SecRandomCopyBytes(kSecRandomDefault, b.count, &b)
    return b.map { String(format: "%02x", $0) }.joined()
  }

  // MARK: the relay
  /// The relay's address as typed: https only, a host, port 443 (or none), no path, query, user or fragment.
  static func relayURL(_ s: String) -> URL? {
    let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
    guard t.utf8.count <= 200, let u = URLComponents(string: t), u.scheme?.lowercased() == "https", let h = u.host, !h.isEmpty,
          h.range(of: #"^[A-Za-z0-9.-]+$"#, options: .regularExpression) != nil,
          u.port == nil || u.port == 443, u.user == nil, u.password == nil, u.query == nil, u.fragment == nil,
          u.path.isEmpty || u.path == "/" else { return nil }
    return URL(string: "https://\(h.lowercased())")
  }
  static func validRoom(_ s: String) -> Bool { isHex(s, 32) }
  /// The bridge key typed into Master (the same as the Worker's PS_WIDGET_BRIDGE_KEY secret): 32 to 256 visible characters.
  static func validBridgeKey(_ s: String) -> Bool {
    (32...256).contains(s.utf8.count) && s.unicodeScalars.allSatisfy { $0.value > 0x20 && $0.value < 0x7f }
  }
  static func bridgePath(_ room: String) -> String { "/bridge/\(room)" }
  static func bridgeURL(_ relay: URL, room: String) -> URL? {
    guard validRoom(room), let h = relay.host else { return nil }
    return URL(string: "wss://\(h)\(bridgePath(room))")
  }
  /// HMAC-SHA256 of "ps-widget-v1\n<time>\n<METHOD>\n<path>\n<sha256 of the empty body>" with the bridge key, base64url
  /// (web workers/widget-relay sign(): the same test vectors). A 1.77 relay signature has another label.
  static func bridgeSignature(key: String, time: Int, method: String, path: String) -> String {
    let msg = "ps-widget-v1\n\(time)\n\(method.uppercased())\n\(path)\n\(sha256hex(""))"
    let mac = HMAC<SHA256>.authenticationCode(for: Data(msg.utf8), using: SymmetricKey(data: Data(key.utf8)))
    return base64url(Data(mac))
  }
  struct Call: Equatable { var id: String; var auth: String; var body: String }
  /// A call from the relay: exactly {t:"req", id: 24 hex, auth: 64 hex, body: text up to 16 KB}. Anything else: nil.
  static func relayCall(_ text: String) -> Call? {
    guard text.utf8.count <= maxFrame, let d = text.data(using: .utf8),
          let o = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any], Set(o.keys) == ["t", "id", "auth", "body"],
          o["t"] as? String == "req", let id = o["id"] as? String, isHex(id, 24),
          let auth = o["auth"] as? String, isHex(auth, 64), let body = o["body"] as? String, body.utf8.count <= maxBody else { return nil }
    return Call(id: id, auth: auth, body: body)
  }
  static func relayAnswer(id: String, status: Int, body: Any) -> String? {
    let o: [String: Any] = ["t": "res", "id": id, "status": status, "body": body]
    guard JSONSerialization.isValidJSONObject(o), let d = try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]), d.count <= maxAnswer else { return nil }
    return String(data: d, encoding: .utf8)
  }

  // MARK: this Mac (the Unix socket)
  /// One line from the local shim: {"key": "psw_...", "body": "<JSON-RPC text>"}. The key is hashed here and dropped.
  enum Local: Equatable { case call(auth: String?, body: String), bad(Int) }
  static func localCall(_ line: Data) -> Local {
    guard line.count <= maxFrame, let o = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any],
          Set(o.keys).isSubset(of: ["key", "body"]), let body = o["body"] as? String else { return .bad(400) }
    if body.utf8.count > maxBody { return .bad(413) }
    let key = o["key"] as? String
    return .call(auth: key.flatMap { validToken($0) ? sha256hex($0) : nil }, body: body)
  }
  static func localAnswer(status: Int, body: Any) -> Data {
    let o: [String: Any] = ["status": status, "body": body]
    var d = (try? JSONSerialization.data(withJSONObject: o, options: [.sortedKeys])) ?? Data(#"{"status":503,"body":{"error":"unavailable"}}"#.utf8)
    d.append(0x0a)
    return d
  }
  /// The socket's folder and path under Application Support (nil when the path is too long for a Unix socket).
  static func socketPaths(support: URL) -> (folder: String, socket: String)? {
    let folder = support.appendingPathComponent("PS", isDirectory: true).appendingPathComponent(socketFolder, isDirectory: true).path
    let sock = folder + "/" + socketName
    return sock.utf8.count < 104 ? (folder, sock) : nil
  }

  // MARK: a new key (round 1 review 10)
  /// The page's request for a new key: {type:"widget:mint", via, nonce: 32 hex (one use), sid: the vault unlock it was made in
  /// (a UUID)}. Anything else: nil, no key is made. The answer carries nonce and sid back unchanged; the page registers the
  /// key only when that unlock is still the open one.
  struct Mint: Equatable { var via: String; var nonce: String; var sid: String }
  static func mintRequest(_ msg: [String: Any]) -> Mint? {
    guard let via = msg["via"] as? String, via == "relay" || via == "local", let nonce = msg["nonce"] as? String, isHex(nonce, 32),
          let sid = msg["sid"] as? String, sid.utf8.count == 36, sid.utf8.allSatisfy({ $0 == 45 || ($0 >= 48 && $0 <= 57) || ($0 >= 97 && $0 <= 102) }) else { return nil }
    return Mint(via: via, nonce: nonce, sid: sid)
  }
  static func minted(_ m: Mint, token: String) -> [String: Any] {
    ["type": "widget:minted", "via": m.via, "hash": sha256hex(token), "tail": tail(token), "nonce": m.nonce, "sid": m.sid]
  }

  // MARK: the page
  static func toPage(id: String, via: String, auth: String?, body: String) -> [String: Any] {
    ["type": "widget:req", "id": id, "via": via, "auth": auth ?? NSNull(), "body": body]
  }
  /// The page's answer: the id, a sane status and the body (JSON, or null for 202).
  static func pageAnswer(_ msg: [String: Any]) -> (id: String, status: Int, body: Any)? {
    guard let id = msg["id"] as? String, isHex(id, 24) else { return nil }
    let s = (msg["status"] as? Int) ?? 503
    let status = (200...599).contains(s) ? s : 503
    let body = msg["body"] ?? NSNull()
    guard body is NSNull || JSONSerialization.isValidJSONObject(body) else { return (id, 503, unavailable) }
    return (id, status, body)
  }
  static let unavailable: [String: Any] = ["error": "unavailable"]
}
