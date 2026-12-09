import AppKit
import SwiftUI

private final class AssistLinkPanel: NSPanel {
  override var canBecomeKey: Bool { true }
  override var canBecomeMain: Bool { false }
  override func cancelOperation(_ sender: Any?) { AssistLink.shared.close() }
}

private final class AssistLinkState: ObservableObject {
  @Published var provider: AssistPick
  @Published var secret = ""
  @Published var busy = false
  @Published var saved = false
  @Published var savedKey = false
  @Published var error: String?
  init(_ provider: AssistPick) { self.provider = provider }
  var name: String { provider == .claude ? "Claude" : "Codex" }
}

private struct AssistLinkView: View {
  @ObservedObject var state: AssistLinkState
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let save: (Bool) -> Void
  let close: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 13) {
      HStack {
        Image(systemName: state.saved ? "checkmark.circle.fill" : "link.circle.fill")
          .font(.system(size: 29, weight: .semibold)).foregroundStyle(state.saved ? Color.mint : Color.cyan)
          .scaleEffect(state.saved ? 1.12 : 1)
        Text(state.saved ? (state.savedKey ? "API key saved" : "\(state.name) linked") : "Connect your AI").font(.title3.bold())
        Spacer()
        Button(action: close) { Image(systemName: "xmark.circle.fill").font(.title3) }
          .buttonStyle(.plain).accessibilityLabel("Close")
      }
      if state.saved {
        Text("Choose your preferred provider and model in Settings. Use Test there to check your connection.")
          .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        Button("Done", action: close).controlSize(.large).buttonStyle(.borderedProminent)
      } else {
        Picker("AI provider", selection: $state.provider) {
          Text("Claude").tag(AssistPick.claude)
          Text("Codex").tag(AssistPick.chatgpt)
        }
        .pickerStyle(.segmented)
        .onChange(of: state.provider) { _ in state.secret = ""; state.error = nil }
        Text("Use an existing \(state.name) login, or paste an API key. PS saves keys in this Mac’s Keychain.")
          .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        SecureField("Paste API key", text: $state.secret).textFieldStyle(.roundedBorder)
          .onSubmit { if !state.busy && !state.secret.isEmpty { save(true) } }
        HStack {
          Button("Use existing login") { save(false) }
          Spacer()
          Button(state.busy ? "Connecting…" : "Save key") { save(true) }.buttonStyle(.borderedProminent)
            .disabled(state.secret.isEmpty)
        }
        if let error = state.error { Text(error).font(.caption).foregroundStyle(.orange) }
      }
      Spacer(minLength: 0)
    }
    .padding(19)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .background {
      RoundedRectangle(cornerRadius: 24).fill(.regularMaterial)
        .overlay { RoundedRectangle(cornerRadius: 24).strokeBorder(.cyan.opacity(0.30), lineWidth: 1) }
    }
    .preferredColorScheme(.dark)
    .animation(reduceMotion ? nil : .spring(response: 0.42, dampingFraction: 0.76), value: state.saved)
    .disabled(state.busy)
    .onExitCommand(perform: close)
  }
}

final class AssistLink {
  static let shared = AssistLink()
  private var panel: NSPanel?
  private var state: AssistLinkState?
  private var watcher: Timer?

  func open(_ pick: AssistPick?, volume: Double, unlocked: @escaping () -> Bool) {
    guard unlocked(), !Protected.front, !PrivateHold.shared.on, !AutoApprove.screenLocked() else { return }
    if let panel { panel.orderFrontRegardless(); return }
    let anchor = Island.shared.shapeOnScreen()
    guard let screen = anchor.flatMap({ box in NSScreen.screens.first { $0.frame.intersects(box) } }) ?? NSScreen.main else { return }
    let safe = screen.visibleFrame.insetBy(dx: 14, dy: 12)
    let width = min(390, safe.width), height = min(266, safe.height)
    let x = anchor.map { $0.midX - width / 2 } ?? safe.maxX - width
    let y = anchor.map { $0.minY - height - 10 } ?? safe.maxY - height
    let bounds = NSRect(x: min(max(safe.minX, x), safe.maxX - width),
                        y: min(max(safe.minY, y), safe.maxY - height), width: width, height: height)
    let p = AssistLinkPanel(contentRect: bounds, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isFloatingPanel = true
    p.level = .floating
    p.backgroundColor = .clear
    p.isOpaque = false
    p.hidesOnDeactivate = false
    p.collectionBehavior = [.transient, .moveToActiveSpace]
    let flow = AssistLinkState(pick == .chatgpt ? .chatgpt : .claude)
    p.contentView = NSHostingView(rootView: AssistLinkView(state: flow, save: { [weak self, weak flow] useKey in
      guard let self, let flow, self.state === flow, !flow.busy, unlocked(), !Protected.front,
            !PrivateHold.shared.on, !AutoApprove.screenLocked() else { return }
      let secret = useKey ? flow.secret : nil
      flow.secret = ""
      flow.error = nil
      flow.busy = true
      AssistService.shared.connect(flow.provider, key: secret) { [weak self, weak flow] ok in
        guard let self, let flow, self.state === flow else { return }
        flow.busy = false
        flow.savedKey = useKey
        flow.saved = ok
        if ok { self.cue("hatch-chime", volume) }
        else { flow.error = useKey ? "Could not save this key. Check the value and try again." : "Install and sign in to \(flow.name), or use an API key." }
      }
    }, close: { [weak self] in self?.close() }))
    panel = p
    state = flow
    p.alphaValue = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 1 : 0
    p.orderFrontRegardless()
    Island.shared.moment(.featureIntro)
    cue("hatch-bloop", volume)
    NSAnimationContext.runAnimationGroup { context in
      context.duration = 0.24
      p.animator().alphaValue = 1
    }
    watcher = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
      if !unlocked() || Protected.front || PrivateHold.shared.on || AutoApprove.screenLocked() { self?.close() }
    }
  }

  private func cue(_ name: String, _ volume: Double) {
    guard !Protected.front, !PrivateHold.shared.on, !DND.shared.mutes("sounds") else { return }
    Sfx.shared.play(name, volume: volume)
  }

  func close() {
    watcher?.invalidate()
    watcher = nil
    state?.secret = ""
    state = nil
    panel?.orderOut(nil)
    panel = nil
  }
}
