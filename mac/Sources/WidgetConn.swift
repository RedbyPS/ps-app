// The Claude widget connector, the part that runs on the Mac (Master 1.91, local build only: nothing deployed, nothing registered).
// Rules: WidgetConnCore.swift. The ONE tool schema and every check on a call: web core/widgetconn.ts, run by the
// main page (src/widgetconn.ts). Settings: views/WidgetConn.tsx.
// - The page says which ways in may be open ({type:"widget:state", relay, local, room}): only while the vault is open, the
//   connector is on and that way in is on. Locked, signed out or another account: the page closes both, so a call fails
//   closed at the door (the relay answers 503 when no Mac is connected; the socket is gone).
// - The relay: ONE outbound WebSocket to the relay address typed in Settings (https only), signed with the bridge key kept
//   in this Mac's Keychain (its own item, never the task API's). Reconnects with a growing wait while wanted.
// - This Mac: the Unix socket (WidgetConnSocket.swift) in Application Support/PS/widget.
// - Each call goes to the main page as {type:"widget:req"} with only the key's SHA-256; no answer in 10 s: 503.
// - A new connector key is made here, put on the clipboard (marked concealed) once, and only its SHA-256 goes to the page.
// Keychain and socket work never runs on the main thread. Never a body, a key or a task in the log.
import AppKit
import Foundation
import Security

/// The bridge key for the relay: this Mac's Keychain only, its own item (never the task API key's item).
enum WidgetConnKeychain {
  static let service = "com.cincee.ps.widgetconn"
  static var account: String { "relay-\(Remember.account)" }
  private static var base: [String: Any] { [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account] }
  static func read() -> String? {
    var q = base; q[kSecReturnData as String] = true; q[kSecMatchLimit as String] = kSecMatchLimitOne
    var out: CFTypeRef?
    guard KeychainQuiet.run({ SecItemCopyMatching(q as CFDictionary, &out) }) == errSecSuccess, let d = out as? Data,
          let s = String(data: d, encoding: .utf8), WidgetConnCore.validBridgeKey(s) else { return nil }
    return s
  }
  @discardableResult static func write(_ key: String) -> Bool {
    guard WidgetConnCore.validBridgeKey(key) else { return false }
    let d = Data(key.utf8)
    if KeychainQuiet.run({ SecItemUpdate(base as CFDictionary, [kSecValueData as String: d] as CFDictionary) }) == errSecSuccess { return true }
    var q = base
    q[kSecValueData as String] = d
    q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    q[kSecAttrSynchronizable as String] = false
    q[kSecAttrLabel as String] = "Master Claude widget relay key (this Mac only)"   // 1.91: new in 1.91, so it says Master; service and account stay
    return KeychainQuiet.run { SecItemAdd(q as CFDictionary, nil) } == errSecSuccess
  }
  static func remove() { _ = KeychainQuiet.run { SecItemDelete(base as CFDictionary) } }
}

final class WidgetConn: NSObject, URLSessionWebSocketDelegate {
  static let shared = WidgetConn()
  weak var app: App?

  private let test = IS_TEST_COPY
  private let q = DispatchQueue(label: "ps.widgetconn", qos: .utility)   // the Keychain, the sockets
  private static let urlKey = "widgetConn.relayUrl"
  // Main thread.
  private var wantRelay = false, wantLocal = false
  private var room: String?
  private var relayUrl: URL?
  private var keySaved = false
  private var bridgeKey: String?          // read from the Keychain on q, held for this run while the relay is wanted
  private var relayState = "off"          // off, notSetUp, connecting, connected, retrying
  private var localState = "off"          // off, on, error
  private var localError: String?
  private var pending: [String: (Int, Any) -> Void] = [:]
  private var local: WidgetConnSocket?
  private var task: URLSessionWebSocketTask?
  private var session: URLSession?
  private var gen = 0
  private var wait = 2.0
  private var settingsSoon = false
  private var mintNonces = Set<String>()   // round 1 review (10), round 2 (MEDIUM): every nonce asked for in this run makes one key, never again

  func start() {
    relayUrl = UserDefaults.standard.string(forKey: Self.urlKey).flatMap(WidgetConnCore.relayURL)
    if test || relayUrl == nil { return }   // never set up: the Keychain is not touched
    q.async { [self] in
      let k = WidgetConnKeychain.read()
      DispatchQueue.main.async { [self] in bridgeKey = k; keySaved = k != nil; apply() }
    }
  }

  /// A page message starting with "widget:". True when it was one of ours.
  func handle(_ type: String, _ msg: [String: Any], fromMain: Bool, fromOverlay: Bool) -> Bool {
    guard type.hasPrefix("widget:") else { return false }
    switch type {
    case "widget:state" where fromMain:
      wantRelay = msg["relay"] as? Bool == true
      wantLocal = msg["local"] as? Bool == true
      room = (msg["room"] as? String).flatMap { WidgetConnCore.validRoom($0) ? $0 : nil }
      apply()
      return true
    case "widget:res" where fromMain:
      if let a = WidgetConnCore.pageAnswer(msg), let done = pending.removeValue(forKey: a.id) { done(a.status, a.body) }
      return true
    case "widget:mint" where fromMain || fromOverlay:
      // Round 1 review (10): the request names a one use nonce and the unlock it was made in; both go back with the hash.
      guard !test, let m = WidgetConnCore.mintRequest(msg), !mintNonces.contains(m.nonce), let t = WidgetConnCore.newToken() else { NSSound.beep(); break }
      mintNonces.insert(m.nonce)   // taken now: the answer below carries this request's own way in and unlock
      copy(t)
      toMain(WidgetConnCore.minted(m, token: t))
      masterLog("Master widget: a new \(m.via) key made and copied")
    case "widget:relaySet" where fromMain || fromOverlay:
      let s = (msg["url"] as? String) ?? ""
      relayUrl = s.isEmpty ? nil : WidgetConnCore.relayURL(s)
      UserDefaults.standard.set(relayUrl?.absoluteString, forKey: Self.urlKey)
      reconnect()
    case "widget:relayKey" where fromMain || fromOverlay:
      guard !test, let k = msg["key"] as? String, WidgetConnCore.validBridgeKey(k) else { NSSound.beep(); break }
      q.async { [self] in
        let ok = WidgetConnKeychain.write(k)
        DispatchQueue.main.async { [self] in bridgeKey = k; keySaved = ok; masterLog("Master widget: relay key saved (\(ok ? "Keychain" : "this run only"))"); reconnect() }
      }
    case "widget:relayKeyRemove" where fromMain || fromOverlay:
      if test { break }
      q.async { [self] in
        WidgetConnKeychain.remove()
        DispatchQueue.main.async { [self] in bridgeKey = nil; keySaved = false; reconnect() }
      }
    default: break
    }
    app?.sendSettings()
    return true
  }

  /// Settings, Claude widget (main.swift sendSettings): never a key.
  func settingsJSON() -> [String: Any] {
    ["relayUrl": relayUrl?.absoluteString ?? NSNull(), "relayKeySaved": keySaved, "relay": relayState, "local": localState,
     "localError": localError ?? NSNull(), "socket": local?.path ?? NSNull()]
  }

  // MARK: open and close what is wanted (main thread)
  private func apply() {
    if test { return }
    // This Mac's socket.
    if wantLocal && local == nil {
      let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      if let p = WidgetConnCore.socketPaths(support: support) {
        let s = WidgetConnSocket(folder: p.folder, path: p.socket) { [weak self] line, reply in self?.localLine(line, reply) }
        local = s; localState = "on"; localError = nil
        q.async { [weak self] in
          let problem = s.start()
          DispatchQueue.main.async { guard let self, self.local === s else { return }
            if let problem { self.local = nil; self.localState = "error"; self.localError = problem }
            masterLog("Master widget: this Mac's socket \(problem == nil ? "open" : "not open")")
            self.soonSettings()
          }
        }
      } else { localState = "error"; localError = "The widget socket's path is too long." }
    } else if !wantLocal, let s = local {
      local = nil; localState = "off"; localError = nil
      q.async { s.stop() }
      failPending()
      masterLog("Master widget: this Mac's socket closed")
    }
    // The relay.
    let should = wantRelay && relayUrl != nil && bridgeKey != nil && room != nil
    if !should { closeRelay(wantRelay ? "notSetUp" : "off") } else if task == nil { openRelay() }
    soonSettings()
  }
  private func reconnect() { closeRelay("off"); wait = 2; apply() }

  private func openRelay() {
    guard let url = relayUrl, let room, let key = bridgeKey, let ws = WidgetConnCore.bridgeURL(url, room: room) else { return }
    gen += 1
    let my = gen
    let t = Int(Date().timeIntervalSince1970)
    var req = URLRequest(url: ws, timeoutInterval: 15)
    req.setValue(String(t), forHTTPHeaderField: "X-PS-Time")
    req.setValue(WidgetConnCore.bridgeSignature(key: key, time: t, method: "GET", path: WidgetConnCore.bridgePath(room)), forHTTPHeaderField: "X-PS-Sign")
    let cfg = URLSessionConfiguration.ephemeral   // no cookies, no cache, nothing kept
    cfg.urlCache = nil; cfg.httpCookieStorage = nil
    let s = URLSession(configuration: cfg, delegate: self, delegateQueue: nil)
    let task = s.webSocketTask(with: req)
    task.maximumMessageSize = WidgetConnCore.maxFrame
    session = s; self.task = task; relayState = "connecting"
    task.resume()
    receive(task, my)
    pingLater(task, my)
  }
  private func closeRelay(_ state: String) {
    gen += 1
    task?.cancel(with: .goingAway, reason: nil); task = nil
    session?.invalidateAndCancel(); session = nil
    relayState = state
  }
  private func retry(_ my: Int) {
    guard my == gen else { return }
    closeRelay("retrying")
    let w = wait
    wait = min(60, wait * 2)
    let mine = gen
    DispatchQueue.main.asyncAfter(deadline: .now() + w) { [weak self] in
      guard let self, self.gen == mine, self.task == nil, self.relayState == "retrying" else { return }
      self.apply()
    }
    soonSettings()
  }
  private func receive(_ t: URLSessionWebSocketTask, _ my: Int) {
    t.receive { [weak self] r in
      DispatchQueue.main.async {
        guard let self, my == self.gen else { return }
        switch r {
        case .failure: self.retry(my)
        case .success(let m):
          if self.relayState != "connected" { self.relayState = "connected"; self.wait = 2; self.soonSettings(); masterLog("Master widget: relay connected") }
          if case .string(let text) = m, let call = WidgetConnCore.relayCall(text) {
            self.toPage(via: "relay", auth: call.auth, body: call.body) { status, body in
              guard my == self.gen, let a = WidgetConnCore.relayAnswer(id: call.id, status: status, body: body) else { return }
              t.send(.string(a)) { _ in }
            }
          }
          self.receive(t, my)
        }
      }
    }
  }
  private func pingLater(_ t: URLSessionWebSocketTask, _ my: Int) {
    DispatchQueue.main.asyncAfter(deadline: .now() + WidgetConnCore.ping) { [weak self] in
      guard let self, my == self.gen else { return }
      t.send(.string("ping")) { _ in }   // the relay's room answers "pong" without waking (ignored here)
      self.pingLater(t, my)
    }
  }
  func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
    DispatchQueue.main.async { [weak self] in
      guard let self, webSocketTask === self.task else { return }
      self.relayState = "connected"; self.wait = 2; self.soonSettings()
    }
  }

  // MARK: a call (any thread in, main thread on)
  /// Round 1 review (12): the answer is encoded, written and closed on the socket's own connection queue, the failure path
  /// too (WidgetConnSocket.answer), so a slow reader never holds the main thread.
  private func localLine(_ line: Data, _ reply: @escaping (Data) -> Void) {
    switch WidgetConnCore.localCall(line) {
    case .bad(let s): reply(WidgetConnCore.localAnswer(status: s, body: ["error": "bad request"]))
    case .call(let auth, let body):
      DispatchQueue.main.async { [weak self] in
        guard let self, let sock = self.local else { WidgetConnSocket.answer(reply, status: 503, body: WidgetConnCore.unavailable); return }
        self.toPage(via: "local", auth: auth, body: body) { s, b in sock.answer(reply, status: s, body: b) }
      }
    }
  }
  /// Main thread: hands one call to the main page; `done` runs once, with the page's answer or 503.
  private func toPage(via: String, auth: String?, body: String, _ done: @escaping (Int, Any) -> Void) {
    let id = WidgetConnCore.newId()
    guard let main = app?.main, let d = try? JSONSerialization.data(withJSONObject: WidgetConnCore.toPage(id: id, via: via, auth: auth, body: body)),
          let json = String(data: d, encoding: .utf8) else { done(503, WidgetConnCore.unavailable); return }
    pending[id] = done
    main.callAsyncJavaScript("if (!window.__ps) return false; window.__ps.apply(JSON.parse(m)); return true", arguments: ["m": json], in: nil, in: .page) { [weak self] res in
      if case .success(let v) = res, (v as? Bool) == true { return }
      self?.pending.removeValue(forKey: id)?(503, WidgetConnCore.unavailable)
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + WidgetConnCore.answerWait) { [weak self] in
      self?.pending.removeValue(forKey: id)?(503, WidgetConnCore.unavailable)
    }
  }
  private func failPending() { let p = pending; pending = [:]; for (_, f) in p { f(503, WidgetConnCore.unavailable) } }

  private func toMain(_ o: [String: Any]) {
    guard let d = try? JSONSerialization.data(withJSONObject: o), let json = String(data: d, encoding: .utf8), let main = app?.main else { return }
    main.callAsyncJavaScript("if (window.__ps) window.__ps.apply(JSON.parse(m))", arguments: ["m": json], in: nil, in: .page) { _ in }
  }
  private func copy(_ s: String) {
    let pb = NSPasteboard.general
    pb.clearContents()
    pb.declareTypes([.string, NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType")], owner: nil)
    pb.setString(s, forType: .string)
    pb.setString("", forType: NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType"))   // clipboard managers: do not keep this
  }
  private func soonSettings() {
    if settingsSoon { return }
    settingsSoon = true
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.settingsSoon = false; self?.app?.sendSettings() }
  }

  // MARK: the update hands the relay key to the new build (UpdateHandoff.swift)
  static func handoffCollect() -> String? { WidgetConnKeychain.read() }
  @discardableResult static func handoffSave(_ k: String?) -> Bool { guard let k, WidgetConnCore.validBridgeKey(k) else { return false }; return WidgetConnKeychain.write(k) }
}
