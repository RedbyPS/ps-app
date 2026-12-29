// Unit tests for the Claude widget connector's Mac side (Sources/WidgetConnCore.swift, Sources/WidgetConnSocket.swift),
// Master 1.91. Keys, hashes and the relay signature (the same vectors as web workers/widget-relay), every frame, the
// relay address, the page's answer, and the real Unix socket in a scratch folder (private folder, 0600 socket, one line in,
// one out, refuses to replace anything that is not its own socket). Then source checks: the task API's listener stays
// 127.0.0.1 only and its key is never touched by the widget code. No network, no Keychain, no Master, no page.
import Darwin
import Foundation

var failures = 0, passes = 0
func check(_ c: Bool, _ name: String) { if c { passes += 1 } else { failures += 1; print("FAIL - \(name)") } }

// MARK: keys
let t1 = WidgetConnCore.newToken()!, t2 = WidgetConnCore.newToken()!
check(t1.hasPrefix("psw_") && t1.utf8.count == 47 && WidgetConnCore.validToken(t1), "a new key is psw_ and 43 base64url characters")
check(t1 != t2, "two keys differ")
check(Set((0..<200).map { _ in WidgetConnCore.newToken()! }).count == 200, "200 keys, all different")
check(!WidgetConnCore.validToken("ps_abcdefghijklmnopqrstuvwxyz0123456789ABCD"), "a task API key is not a connector key")
check(!WidgetConnCore.validToken("psw_" + String(repeating: "A", count: 42)) && !WidgetConnCore.validToken("psw_" + String(repeating: "+", count: 43)), "length and alphabet checked")
let fixed = "psw_" + String(repeating: "A", count: 43)
check(WidgetConnCore.sha256hex(fixed) == "dacc4ff6d84d09c7383111b4b703e86e1606c5712be81e88efbdb2347ed9e5f8", "SHA-256 matches the relay's (workers/widget-relay test vector)")
check(WidgetConnCore.tail(t1) == String(t1.suffix(4)), "tail is the last 4")

// MARK: the relay signature (the same vectors as workers/widget-relay/test/relay.test.js)
let KEY = "test-widget-bridge-key-" + "0123456789" + "abcdefghijklmnop"
check(WidgetConnCore.validBridgeKey(KEY), "the test bridge key is valid")
check(!WidgetConnCore.validBridgeKey("short") && !WidgetConnCore.validBridgeKey(KEY + " x"), "too short or with a space: refused")
check(WidgetConnCore.bridgeSignature(key: KEY, time: 1_764_000_000, method: "GET", path: "/bridge/0123456789abcdef0123456789abcdef") == "1rMTkUJ5UHrTzdG79a7NuLW9D4_w05GuFrEdtDXyigQ", "signature vector 1")
check(WidgetConnCore.bridgeSignature(key: KEY, time: 1_764_000_000, method: "get", path: "/bridge/fedcba9876543210fedcba9876543210") == "Njyf99NlOzuYN4Jh4irCe7qIn-DdGhZfhoGY4TzzbRA", "signature vector 2")

// MARK: the relay address
check(WidgetConnCore.relayURL("https://ps-widget-relay.example.workers.dev")?.absoluteString == "https://ps-widget-relay.example.workers.dev", "https host")
check(WidgetConnCore.relayURL(" https://Relay.Example.com/ ")?.absoluteString == "https://relay.example.com", "trimmed, lower case, slash dropped")
check(WidgetConnCore.relayURL("https://relay.example.com:443") != nil, "port 443 is fine")
for bad in ["http://relay.example.com", "https://relay.example.com:8443", "https://relay.example.com/mcp", "https://relay.example.com?x=1",
            "https://user:pw@relay.example.com", "wss://relay.example.com", "relay.example.com", "https://", "https://bad host.com", "ftp://x.com"] {
  check(WidgetConnCore.relayURL(bad) == nil, "refused: \(bad)")
}
let relay = WidgetConnCore.relayURL("https://relay.example.com")!
check(WidgetConnCore.bridgeURL(relay, room: "0123456789abcdef0123456789abcdef")?.absoluteString == "wss://relay.example.com/bridge/0123456789abcdef0123456789abcdef", "the bridge is wss on the same host")
check(WidgetConnCore.bridgeURL(relay, room: "NOTHEX") == nil, "a bad room: no bridge")

// MARK: frames from the relay
let id24 = "0123456789abcdef01234567", h64 = String(repeating: "a", count: 64)
func frame(_ o: [String: Any]) -> String { String(data: try! JSONSerialization.data(withJSONObject: o), encoding: .utf8)! }
check(WidgetConnCore.relayCall(frame(["t": "req", "id": id24, "auth": h64, "body": "{}"])) == .init(id: id24, auth: h64, body: "{}"), "a call")
check(WidgetConnCore.relayCall(frame(["t": "req", "id": id24, "auth": h64, "body": "{}", "key": fixed])) == nil, "an extra field (even a key): refused")
check(WidgetConnCore.relayCall(frame(["t": "req", "id": id24, "auth": fixed, "body": "{}"])) == nil, "a raw key instead of its hash: refused")
check(WidgetConnCore.relayCall(frame(["t": "req", "id": "x", "auth": h64, "body": "{}"])) == nil, "a bad id")
check(WidgetConnCore.relayCall(frame(["t": "res", "id": id24, "auth": h64, "body": "{}"])) == nil, "not a call")
check(WidgetConnCore.relayCall(frame(["t": "req", "id": id24, "auth": h64, "body": String(repeating: "x", count: 16 * 1024 + 1)])) == nil, "over 16 KB")
check(WidgetConnCore.relayCall("not json") == nil && WidgetConnCore.relayCall("ping") == nil && WidgetConnCore.relayCall("pong") == nil, "not JSON, ping, pong")
let ans = WidgetConnCore.relayAnswer(id: id24, status: 200, body: ["jsonrpc": "2.0", "id": 1, "result": [:] as [String: Any]])!
let ansObj = try! JSONSerialization.jsonObject(with: Data(ans.utf8)) as! [String: Any]
check(ansObj["t"] as? String == "res" && ansObj["id"] as? String == id24 && ansObj["status"] as? Int == 200, "an answer frame")
check(WidgetConnCore.relayAnswer(id: id24, status: 202, body: NSNull()) != nil, "a 202 with no body")

// MARK: this Mac's frames
if case .call(let auth, let body) = WidgetConnCore.localCall(Data(frame(["key": fixed, "body": "{\"jsonrpc\":\"2.0\"}"]).utf8)) {
  check(auth == WidgetConnCore.sha256hex(fixed) && body == "{\"jsonrpc\":\"2.0\"}", "a local call: the key becomes its hash")
} else { check(false, "a local call parses") }
if case .call(let auth, _) = WidgetConnCore.localCall(Data(frame(["key": "ps_notours", "body": "{}"]).utf8)) { check(auth == nil, "a bad key goes on as no key (refused by the page)") } else { check(false, "bad key still a call") }
check(WidgetConnCore.localCall(Data(frame(["key": fixed, "body": "{}", "via": "relay"]).utf8)) == .bad(400), "a local call cannot say it came through the relay")
check(WidgetConnCore.localCall(Data(frame(["key": fixed, "body": String(repeating: "x", count: 16 * 1024 + 1)]).utf8)) == .bad(413), "over 16 KB")
check(WidgetConnCore.localCall(Data("nope".utf8)) == .bad(400), "not JSON")
let la = WidgetConnCore.localAnswer(status: 401, body: ["error": "unauthorized"])
check(la.last == 0x0a && String(data: la, encoding: .utf8)!.contains("\"status\":401"), "an answer is one line")

// MARK: the page
let toPage = WidgetConnCore.toPage(id: id24, via: "relay", auth: h64, body: "{}")
check(toPage["type"] as? String == "widget:req" && Set(toPage.keys) == ["type", "id", "via", "auth", "body"], "to the page: the hash, never a key")
check(WidgetConnCore.pageAnswer(["id": id24, "status": 200, "body": ["a": 1]])?.status == 200, "the page's answer")
check(WidgetConnCore.pageAnswer(["id": id24, "status": 999, "body": NSNull()])?.status == 503, "an odd status is 503")
check(WidgetConnCore.pageAnswer(["id": "short", "status": 200]) == nil, "a bad id is dropped")
check(WidgetConnCore.newId().utf8.count == 24 && WidgetConnCore.isHex(WidgetConnCore.newId(), 24), "ids are 24 hex")

// MARK: the socket path
let p = WidgetConnCore.socketPaths(support: URL(fileURLWithPath: "/Users/someone/Library/Application Support"))!
check(p.socket == "/Users/someone/Library/Application Support/PS/widget/mcp.sock", "the socket's path")
check(WidgetConnCore.socketPaths(support: URL(fileURLWithPath: "/" + String(repeating: "x", count: 100))) == nil, "too long: none")

// MARK: the real Unix socket, in a scratch folder
let scratch = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : NSTemporaryDirectory()
let folder = scratch + "/w", path = folder + "/mcp.sock"
func connectAndSend(_ path: String, _ line: String) -> String? {
  let s = socket(AF_UNIX, SOCK_STREAM, 0)
  guard s >= 0 else { return nil }
  defer { close(s) }
  var addr = sockaddr_un(); addr.sun_family = sa_family_t(AF_UNIX)
  let b = Array(path.utf8)
  withUnsafeMutableBytes(of: &addr.sun_path) { q in for (i, x) in b.enumerated() { q[i] = x }; q[b.count] = 0 }
  addr.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
  let r = withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(s, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
  guard r == 0 else { return nil }
  let d = Array(line.utf8); _ = d.withUnsafeBytes { send(s, $0.baseAddress!, d.count, 0) }
  var out = [UInt8](), buf = [UInt8](repeating: 0, count: 4096)
  while true { let n = recv(s, &buf, buf.count, 0); if n <= 0 { break }; out += buf[0..<n] }
  return String(decoding: out, as: UTF8.self)
}
var got: [String] = []
let server = WidgetConnSocket(folder: folder, path: path) { line, reply in
  got.append(String(decoding: line, as: UTF8.self))
  switch WidgetConnCore.localCall(line) {
  case .call(let auth, _): reply(WidgetConnCore.localAnswer(status: auth == nil ? 401 : 200, body: ["ok": auth != nil]))
  case .bad(let s): reply(WidgetConnCore.localAnswer(status: s, body: ["error": "bad request"]))
  }
}
check(server.start() == nil, "the socket opens")
var st = stat()
check(lstat(folder, &st) == 0 && (st.st_mode & 0o777) == 0o700, "its folder is 0700")
check(lstat(path, &st) == 0 && (st.st_mode & S_IFMT) == S_IFSOCK && (st.st_mode & 0o777) == 0o600, "the socket is 0600")
let r1 = connectAndSend(path, frame(["key": fixed, "body": "{}"]) + "\n") ?? ""
check(r1.contains("\"status\":200") && r1.hasSuffix("\n"), "one line in, one line out")
check(!got.isEmpty, "the handler got the line")
let r2 = connectAndSend(path, frame(["key": "nope", "body": "{}"]) + "\n") ?? ""
check(r2.contains("\"status\":401"), "a bad key: 401")
let r3 = connectAndSend(path, "\n") ?? ""
check(r3.contains("\"status\":400"), "an empty line: 400")
server.stop()
check(lstat(path, &st) != 0, "stop removes its socket")
check(connectAndSend(path, "{}\n") == nil, "stopped: nothing answers")
// Something else at the socket's place is never removed or replaced.
FileManager.default.createFile(atPath: path, contents: Data("keep me".utf8))
let s2 = WidgetConnSocket(folder: folder, path: path) { _, reply in reply(Data()) }
check(s2.start() != nil, "a file at the path: refused")
check((try? String(contentsOfFile: path, encoding: .utf8)) == "keep me", "and left alone")
unlink(path)
symlink("/tmp", path)
check(WidgetConnSocket(folder: folder, path: path) { _, r in r(Data()) }.start() != nil, "a link at the path: refused")
unlink(path)
// A folder that is a link is refused.
let linkFolder = scratch + "/lf"
symlink(scratch, linkFolder)
check(WidgetConnSocket(folder: linkFolder, path: linkFolder + "/mcp.sock") { _, r in r(Data()) }.start() != nil, "a linked folder: refused")
unlink(linkFolder)
// A stale socket of ours (left by a crash) is replaced.
let s3 = WidgetConnSocket(folder: folder, path: path) { _, reply in reply(WidgetConnCore.localAnswer(status: 200, body: ["n": 3])) }
check(s3.start() == nil, "fresh start")
let s4 = WidgetConnSocket(folder: folder, path: path) { _, reply in reply(WidgetConnCore.localAnswer(status: 200, body: ["n": 4])) }
check(s4.start() == nil, "a stale socket of ours is replaced")
check((connectAndSend(path, "{\"body\":\"{}\"}\n") ?? "").contains("\"n\":4"), "the new one answers")
s3.stop(); s4.stop()

// MARK: round 1 review (10): a new key's request and answer carry the nonce and the unlock
let goodMint: [String: Any] = ["type": "widget:mint", "via": "relay", "nonce": String(repeating: "ab", count: 16), "sid": "11111111-1111-4111-8111-111111111111"]
let mintReq = WidgetConnCore.mintRequest(goodMint)
check(mintReq == WidgetConnCore.Mint(via: "relay", nonce: String(repeating: "ab", count: 16), sid: "11111111-1111-4111-8111-111111111111"), "a mint request with its nonce and unlock")
var noNonce = goodMint; noNonce["nonce"] = nil
var badSid = goodMint; badSid["sid"] = "not-an-unlock"
var badVia = goodMint; badVia["via"] = "task-api"
check(WidgetConnCore.mintRequest(noNonce) == nil && WidgetConnCore.mintRequest(badSid) == nil && WidgetConnCore.mintRequest(badVia) == nil
      && WidgetConnCore.mintRequest(["type": "widget:mint", "via": "local"]) == nil, "no nonce, no unlock or another way in: no key made")
let mintAns = WidgetConnCore.minted(mintReq!, token: fixed)
check(mintAns["nonce"] as? String == mintReq!.nonce && mintAns["sid"] as? String == mintReq!.sid && mintAns["hash"] as? String == WidgetConnCore.sha256hex(fixed)
      && Set(mintAns.keys) == ["type", "via", "hash", "tail", "nonce", "sid"] && !mintAns.values.contains { ($0 as? String) == fixed }, "the answer carries both back, and never the key")

// MARK: round 1 review (12): a slow reader never holds the thread that answers
func connectNoRead(_ path: String, _ line: String) -> Int32? {
  let s = socket(AF_UNIX, SOCK_STREAM, 0)
  guard s >= 0 else { return nil }
  var addr = sockaddr_un(); addr.sun_family = sa_family_t(AF_UNIX)
  let b = Array(path.utf8)
  withUnsafeMutableBytes(of: &addr.sun_path) { q in for (i, x) in b.enumerated() { q[i] = x }; q[b.count] = 0 }
  addr.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
  let r = withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(s, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
  guard r == 0 else { close(s); return nil }
  let d = Array(line.utf8); _ = d.withUnsafeBytes { send(s, $0.baseAddress!, d.count, 0) }
  return s
}
func readAll(_ s: Int32) -> Int {
  var n = 0, buf = [UInt8](repeating: 0, count: 65_536)
  while true { let k = recv(s, &buf, buf.count, 0); if k <= 0 { break }; n += k }
  close(s); return n
}
let big = String(repeating: "x", count: 3_000_000)   // far more than the socket's buffer: a reader that does not read blocks a send
for how in ["page answer", "failure path", "a reply from any thread"] {
  let gotReply = DispatchSemaphore(value: 0)
  var held: ((Data) -> Void)?
  let slow = WidgetConnSocket(folder: folder, path: path) { _, reply in held = reply; gotReply.signal() }
  check(slow.start() == nil, "\(how): the socket opens")
  guard let c = connectNoRead(path, "{\"body\":\"{}\"}\n") else { check(false, "\(how): connected"); continue }
  check(gotReply.wait(timeout: .now() + 3) == .success, "\(how): the handler got the line")
  let t0 = Date()
  // This thread stands for the main thread: the page's answer and the closed socket's 503 both answer from it.
  if how == "page answer" { slow.answer(held!, status: 200, body: ["text": big]) }
  else if how == "failure path" { WidgetConnSocket.answer(held!, status: 503, body: ["error": big]) }
  else { held!(WidgetConnCore.localAnswer(status: 200, body: ["text": big])) }   // the socket's reply itself writes on its own queue
  let took = Date().timeIntervalSince(t0)
  check(took < 0.5, "\(how): the answering thread is free at once (\(String(format: "%.3f", took)) s), not held by the slow reader")
  Thread.sleep(forTimeInterval: 0.3)   // the reader is still not reading
  let n = readAll(c)
  check(n > 3_000_000, "\(how): the whole answer still arrives once the reader reads (\(n) bytes)")
  slow.stop()
}

// MARK: source checks: the task API's listener and key are untouched
if CommandLine.arguments.count > 1, let all = try? String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8) {
  let files = all.components(separatedBy: "\n//@@FILE ")
  func file(_ name: String) -> String { files.first { $0.hasPrefix(name + "\n") } ?? "" }
  let widget = ["Sources/WidgetConn.swift", "Sources/WidgetConnCore.swift", "Sources/WidgetConnSocket.swift"].map(file).joined()
  check(!widget.isEmpty, "the widget sources were read")
  let code = widget.split(separator: "\n").filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }.joined(separator: "\n")
  for bad in ["TaskApiKeychain", "com.cincee.ps.taskapi", "47836", "TaskApiCore.port", "api-key", "TaskApi.shared", "AF_INET", "inet_addr", "sockaddr_in("] {
    check(!code.contains(bad), "the widget code never uses \(bad)")
  }
  let taskApi = file("Sources/TaskApi.swift")
  check(taskApi.contains("addr.sin_addr.s_addr = inet_addr(\"127.0.0.1\")"), "the task API still binds 127.0.0.1 only")
  check(taskApi.contains("guard peer.sin_addr.s_addr == inet_addr(\"127.0.0.1\")"), "and still checks each peer is 127.0.0.1")
  check(!taskApi.contains("Widget"), "the task API has no widget code in it")
  check(file("Sources/TaskApiCore.swift").contains("static let port: UInt16 = 47836"), "its port is unchanged")
  check(widget.contains("if test || relayUrl == nil { return }   // never set up: the Keychain is not touched"), "never set up: start() does not touch the Keychain")
  check(widget.contains("private var wantRelay = false, wantLocal = false"), "nothing is wanted until the page says so")
  check(widget.contains("let should = wantRelay && relayUrl != nil && bridgeKey != nil && room != nil"), "the relay opens only when wanted and fully set up")
  check(widget.contains("if wantLocal && local == nil"), "the socket opens only when wanted")
  // Round 1 review (10, 12)
  check(widget.contains("let m = WidgetConnCore.mintRequest(msg), !mintNonces.contains(m.nonce)"), "a key is made only for a request with a fresh nonce and an unlock")
  check(widget.contains("toMain(WidgetConnCore.minted(m, token: t))"), "and its answer carries both back")
  check(widget.contains("private var mintNonces = Set<String>()") && !widget.contains("mintNonces = Array("), "round 2: a nonce is never forgotten in a run (no short memory)")
  check(widget.contains("self.toPage(via: \"local\", auth: auth, body: body) { s, b in sock.answer(reply, status: s, body: b) }"), "the page's answer is encoded and written off the main thread")
  check(widget.contains("guard let self, let sock = self.local else { WidgetConnSocket.answer(reply, status: 503, body: WidgetConnCore.unavailable); return }"), "the failure path too")
  check(!widget.contains("{ s, b in reply(WidgetConnCore.localAnswer("), "no answer is encoded on the main thread")
  let mainSrc = file("Sources/main.swift")
  check(mainSrc.contains("WidgetConn.shared.handle(type, msg, fromMain: fromMain, fromOverlay: fromOverlay)"), "main.swift routes widget:* to WidgetConn")
} else { check(false, "the sources file was given") }

print(failures == 0 ? "ALL OK (\(passes) checks)" : "\(failures) FAILED, \(passes) passed")
exit(failures == 0 ? 0 : 1)
