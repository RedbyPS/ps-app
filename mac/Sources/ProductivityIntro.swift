import AppKit
import WebKit

private final class ProductivityIntroView: WKWebView {
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

/// A small, nonactivating feature preview. The isolated page sees a feature id,
/// never the vault, and the main page commits choices to the account that opened it.
final class ProductivityIntro: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
  private static let order = ["plan-today", "map-blocks", "resume-context", "smart-views"]
  private static let queueID = "productivity-feature"
  private weak var app: App?
  private var account: String?
  private var pending: [String] = []
  private var quiet = false
  private var timer: Timer?
  private var last = ProcessInfo.processInfo.systemUptime
  private var activity: TimeInterval = 0
  private var previous: String?
  private var frameURL: URL?
  private var panel: NSPanel?
  private var web: WKWebView?
  private var currentID: String?
  private var deadline: TimeInterval = 0
  private var request: String?

  init(app: App) { self.app = app }

  func plan(_ message: [String: Any]) {
    let own = (message["account"] as? String).flatMap { $0.isEmpty || $0.count > 128 ? nil : $0 }
    if account != own {
      dismiss()
      activity = 0
      previous = nil
      last = ProcessInfo.processInfo.systemUptime
    }
    account = own
    let wanted = Set(message["features"] as? [String] ?? [])
    pending = own == nil ? [] : Self.order.filter(wanted.contains)
    quiet = message["quiet"] as? Bool != false
    if let currentID, !pending.contains(currentID) || quiet { dismiss() }
    if pending.isEmpty {
      timer?.invalidate()
      timer = nil
    } else if timer == nil {
      last = ProcessInfo.processInfo.systemUptime
      timer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in self?.tick() }
    }
  }

  private func canPresent() -> Bool {
    guard let app, !app.selfTest, app.vaultUnlocked, !quiet, !Protected.front,
          !PrivateHold.shared.on, !AutoApprove.screenLocked() else { return false }
    return IslandIntroCore.blocked(IslandIntro.facts()) == nil && !DND.shared.mutes("island")
  }

  private func tick() {
    let now = ProcessInfo.processInfo.systemUptime
    let elapsed = now - last
    last = now
    if panel != nil {
      if !canPresent() || now >= deadline { dismiss() }
      return
    }
    guard account != nil, !pending.isEmpty, !quiet, app?.vaultUnlocked == true, !Protected.front, elapsed <= 12,
          AutoApprove.idleSeconds() <= 30 else { return }
    activity += elapsed
    guard activity >= 600, canPresent() else { return }
    let start = previous.flatMap { Self.order.firstIndex(of: $0) }.map { $0 + 1 } ?? 0
    let order = Array(Self.order[start...]) + Array(Self.order[..<start])
    guard let id = order.first(where: pending.contains) else { return }
    let turn = IslandQueue.shared.enqueue(id: Self.queueID, kind: "intro", priority: .low, ttl: 20,
                                          show: { [weak self] in self?.present(id) },
                                          visible: { [weak self] in self?.panel != nil },
                                          dropped: { [weak self] in self?.dismiss(finishTurn: false) })
    if case .showNow = turn { present(id) }
  }

  private func present(_ id: String) {
    guard panel == nil else { return }
    let anchor = Island.shared.shapeOnScreen()
    let screen = anchor.flatMap { box in NSScreen.screens.first { $0.frame.intersects(box) } } ?? NSScreen.main
    guard let app, canPresent(), pending.contains(id), let screen,
          let url = URL(string: "ps://app/client/productivity-intro?feature=" + id) else {
      IslandQueue.shared.finish(Self.queueID)
      return
    }
    let safe = screen.visibleFrame.insetBy(dx: 12, dy: 10)
    let width = min(364, safe.width), height = min(350, safe.height)
    let proposedX = anchor.map { $0.midX - width / 2 } ?? safe.maxX - width
    let proposedY = anchor.map { $0.minY - height - 10 } ?? safe.maxY - height
    let bounds = NSRect(x: min(max(safe.minX, proposedX), safe.maxX - width),
                        y: min(max(safe.minY, proposedY), safe.maxY - height), width: width, height: height)
    let p = NSPanel(contentRect: bounds, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isFloatingPanel = true
    p.level = .floating
    p.backgroundColor = .clear
    p.isOpaque = false
    p.hasShadow = false
    p.hidesOnDeactivate = false
    p.collectionBehavior = [.transient, .moveToActiveSpace]
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.setURLSchemeHandler(app.files, forURLScheme: "ps")
    config.userContentController.add(self, name: "ps")
    let v = ProductivityIntroView(frame: NSRect(origin: .zero, size: bounds.size), configuration: config)
    v.setValue(false, forKey: "drawsBackground")
    v.navigationDelegate = self
    p.contentView = v
    panel = p
    web = v
    frameURL = url
    currentID = id
    previous = id
    activity = 0
    deadline = ProcessInfo.processInfo.systemUptime + 45
    v.load(URLRequest(url: url))
  }

  func dismiss(finishTurn: Bool = true) {
    panel?.orderOut(nil)
    web?.configuration.userContentController.removeScriptMessageHandler(forName: "ps")
    web = nil
    panel = nil
    currentID = nil
    frameURL = nil
    request = nil
    if finishTurn { IslandQueue.shared.finish(Self.queueID) }
  }

  func result(_ msg: [String: Any]) {
    guard let request, msg["request"] as? String == request else { return }
    self.request = nil
    if msg["ok"] as? Bool == true { dismiss() }
    else { web?.evaluateJavaScript("window.__psProductivityIntroResult?.(false)", completionHandler: nil) }
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame, message.webView === web, let text = message.body as? String, text.utf8.count <= 256,
          let msg = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any], let type = msg["type"] as? String else { return }
    switch type {
    case "productivity:introReady":
      if canPresent() { panel?.orderFrontRegardless() } else { dismiss() }
    case "productivity:introClose":
      dismiss()
    case "productivity:introAnswer":
      guard request == nil, canPresent(), let account, let currentID, pending.contains(currentID), let on = msg["on"] as? Bool else { return }
      let id = UUID().uuidString
      guard let data = try? JSONSerialization.data(withJSONObject: [
        "type": "productivity:introSave", "account": account, "request": id, "id": currentID, "on": on
      ]), let json = String(data: data, encoding: .utf8) else { return }
      request = id
      app?.sendToMain(json)
    default: break
    }
  }

  func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    decisionHandler(action.targetFrame?.isMainFrame == true && frameURL != nil && action.request.url == frameURL ? .allow : .cancel)
  }

  func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { dismiss() }
  func webViewWebContentProcessDidTerminate(_ view: WKWebView) { dismiss() }
}
