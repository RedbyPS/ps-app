import AppKit
import SwiftUI

final class MeetingReminderWindow {
  typealias Event = MeetingReminderEvent
  enum Mode: Equatable { case headsUp, idle }
  enum Action { case join, copy, dismiss, manual, allow }

  fileprivate struct Content: Equatable {
    let mode: Mode
    let events: [Event]
    var selected: Event
    let status: String
    /// Master 1.90: the idle card's first line counts the real minutes left, and its second line says how long the Mac has
    /// been inactive (MeetingReminderRules.minutesLeftText and inactiveText).
    let live: Bool
    let inactive: Int?
    let ask: Bool
    var size: CGSize { CGSize(width: 356, height: (ask ? 198 : 128) + (inactive == nil ? 0 : 18)) }
  }

  fileprivate final class Model: ObservableObject {
    @Published var content: Content?
    @Published var copied: Event.Key?
    var perform: ((Event.Key, Action) -> Void)?
    var selectionChanged: (() -> Void)?
  }

  private final class Panel: NSPanel {
    var escape: (() -> Void)?
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
    override func cancelOperation(_ sender: Any?) { escape?() }
    override func keyDown(with event: NSEvent) {
      if event.keyCode == 53 { escape?() } else { super.keyDown(with: event) }
    }
  }

  private static let id = "meeting-reminder"
  private let model = Model()
  private var panel: Panel?
  private var copyReset: DispatchWorkItem?
  var selectedKey: Event.Key? { model.content?.selected.key }
  var isVisible: Bool { panel?.isVisible == true }

  func show(_ mode: Mode, events: [Event], selected: Event, status: String, live: Bool = false, inactive: Int? = nil, ask: Bool,
            selectionChanged: @escaping () -> Void,
            action: @escaping (Event.Key, Action) -> Void) {
    let content = Content(mode: mode, events: events, selected: selected, status: status, live: live, inactive: inactive, ask: ask)
    if model.content != content { model.content = content }
    model.perform = action
    model.selectionChanged = selectionChanged
    if panel == nil {
      let p = Panel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
      p.isFloatingPanel = true
      p.becomesKeyOnlyIfNeeded = true
      p.level = NSWindow.Level(rawValue: NSWindow.Level.statusBar.rawValue - 1)
      p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient, .ignoresCycle]
      p.backgroundColor = .clear
      p.isOpaque = false
      p.hasShadow = true
      p.hidesOnDeactivate = false
      p.isReleasedWhenClosed = false
      let host = IslandHost(rootView: MeetingReminderCard(model: model))
      // The island positions the panel. SwiftUI's ideal size must not resize it during a content update.
      host.sizingOptions = []
      p.contentView = host
      p.escape = { [weak self] in
        guard let self, let key = self.selectedKey else { return }
        self.model.perform?(key, .dismiss)
      }
      panel = p
    }
    place()
  }

  func showCopied(for key: Event.Key) {
    copyReset?.cancel()
    model.copied = key
    let reset = DispatchWorkItem { [weak self] in self?.model.copied = nil }
    copyReset = reset
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.8, execute: reset)
  }

  func hide() {
    guard model.content != nil else { return }
    // A hold or vault lock clears the view immediately, even while an entrance is animating.
    model.content = nil
    model.perform = nil
    model.selectionChanged = nil
    model.copied = nil
    copyReset?.cancel()
    panel?.orderOut(nil)
    panel?.alphaValue = 0
    IslandColumn.shared.leave(Self.id)
  }

  private func place() {
    guard let content = model.content, let panel else { return }
    let size = content.size
    let column = IslandColumn.shared
    // A ringing alarm needs immediate Dismiss access. It can use the same corner as other Master cards.
    if content.mode == .headsUp, !DND.shared.mutes("island"),
       let target = column.frame(id: Self.id, kind: "meeting-reminder", size: size, window: panel, replace: { [weak self] in self?.place() }) {
      column.put(panel, target)
      return
    }
    column.leave(Self.id)
    let existing = panel.isVisible ? panel.screen : nil
    guard let visible = (existing ?? NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main)?.visibleFrame else { return }
    let target = CGRect(x: visible.maxX - size.width - 16, y: visible.maxY - size.height - 12, width: size.width, height: size.height)
    if panel.isVisible {
      if panel.frame != target { panel.setFrame(target, display: true) }
      return
    }
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    panel.setFrame(target.offsetBy(dx: 0, dy: calm ? 0 : 14), display: false)
    panel.alphaValue = 0
    panel.orderFrontRegardless()
    NSAnimationContext.runAnimationGroup { context in
      context.duration = calm ? 0.12 : 0.30
      context.timingFunction = CAMediaTimingFunction(controlPoints: 0.17, 0.83, 0.25, 1)
      panel.animator().setFrame(target, display: true)
      panel.animator().alphaValue = 1
    }
  }
}

private struct MeetingReminderCard: View {
  @ObservedObject var model: MeetingReminderWindow.Model
  @Environment(\.accessibilityReduceMotion) private var reducedMotion
  private typealias Content = MeetingReminderWindow.Content

  var body: some View {
    ZStack {
      if let data = model.content { card(data) }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .environment(\.colorScheme, .dark)
  }

  private func color(_ data: Content) -> Color {
    data.mode == .idle ? Color(red: 1, green: 0.75, blue: 0.46) : Color(red: 0.47, green: 0.89, blue: 1)
  }

  private func card(_ data: Content) -> some View {
    let accent = color(data)
    return VStack(alignment: .leading, spacing: 11) {
      HStack(spacing: 12) {
        Button { act(data, .copy) } label: { lens(accent, idle: data.mode == .idle) }
          .buttonStyle(.plain)
          .disabled(data.selected.link == nil)
          .accessibilityLabel("Copy meeting link")
          .help("Copy meeting link")
        VStack(alignment: .leading, spacing: 3) {
          status(data, accent: accent)
          Text(data.selected.title).font(.system(size: 17, weight: .semibold, design: .rounded))
            .foregroundStyle(.white).lineLimit(1).truncationMode(.tail)
            .help(data.selected.title)
          if let minutes = data.inactive {
            Text(MeetingReminderRules.inactiveText(minutes)).font(.system(size: 11, weight: .medium))
              .foregroundStyle(.white.opacity(0.72)).lineLimit(1)
          }
        }.frame(maxWidth: .infinity, alignment: .leading)
        countdown(data, accent: accent)
      }
      HStack(spacing: 7) {
        Button("Join") { act(data, .join) }
          .buttonStyle(.plain).font(.system(size: 12, weight: .bold))
          .foregroundStyle(.black).padding(.horizontal, 13).frame(minHeight: 29)
          .background(accent, in: Capsule())
          .disabled(data.selected.link == nil).opacity(data.selected.link == nil ? 0.35 : 1)
        Button(model.copied == data.selected.key ? "Copied" : "Copy Link") { act(data, .copy) }
          .buttonStyle(.plain).font(.system(size: 12, weight: .semibold))
          .foregroundStyle(.white).padding(.horizontal, 10).frame(minHeight: 29)
          .background(.white.opacity(0.10), in: Capsule())
          .disabled(data.selected.link == nil).opacity(data.selected.link == nil ? 0.35 : 1)
        Spacer(minLength: 0)
        if data.events.count > 1 {
          Button { next(data) } label: { Image(systemName: "chevron.right").frame(width: 28, height: 28) }
            .buttonStyle(.plain).foregroundStyle(accent).background(.white.opacity(0.08), in: Circle())
            .accessibilityLabel("Next meeting").help("Next meeting")
        }
        Button("Dismiss") { act(data, .dismiss) }
          .buttonStyle(.plain).font(.system(size: 12, weight: .semibold))
          .foregroundStyle(.white.opacity(0.82)).padding(.horizontal, 5).frame(minHeight: 29)
      }
      if data.ask {
        Divider().overlay(.white.opacity(0.12))
        Text("Open future meeting links when the two-minute reminder appears?")
          .font(.system(size: 11, weight: .medium)).foregroundStyle(.white.opacity(0.84))
          .fixedSize(horizontal: false, vertical: true)
        HStack(spacing: 14) {
          Button("Keep manual") { act(data, .manual) }
          Button("Allow auto-open") { act(data, .allow) }.foregroundStyle(accent)
        }.buttonStyle(.plain).font(.system(size: 11, weight: .semibold))
      }
    }
    .padding(16)
    .frame(width: data.size.width, height: data.size.height, alignment: .topLeading)
    .background {
      RoundedRectangle(cornerRadius: 25, style: .continuous)
        .fill(LinearGradient(colors: [accent.opacity(0.19), .clear], startPoint: .topLeading, endPoint: .bottomTrailing))
        .background(.black.opacity(0.96), in: RoundedRectangle(cornerRadius: 25, style: .continuous))
    }
    .overlay {
      RoundedRectangle(cornerRadius: 25, style: .continuous)
        .strokeBorder(LinearGradient(colors: [accent.opacity(0.55), .white.opacity(0.13), accent.opacity(0.21)],
                                     startPoint: .topLeading, endPoint: .bottomTrailing))
        .allowsHitTesting(false)
    }
    .accessibilityElement(children: .contain)
  }

  private func lens(_ accent: Color, idle: Bool) -> some View {
    let calm = reducedMotion || NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    return TimelineView(.animation(minimumInterval: 1 / 24, paused: calm)) { context in
      let phase = calm ? 0.45 : (1 - cos(context.date.timeIntervalSinceReferenceDate * .pi / 1.35)) / 2
      ZStack {
        Circle().fill(accent.opacity(0.12 + phase * 0.1))
        Circle().strokeBorder(accent.opacity(0.22 + phase * 0.37), lineWidth: 1)
          .scaleEffect(0.82 + phase * 0.14)
        Image(systemName: idle ? "bell.fill" : "video.fill")
          .font(.system(size: 16, weight: .semibold)).foregroundStyle(accent)
      }
    }.frame(width: 46, height: 46)
  }

  @ViewBuilder private func status(_ data: Content, accent: Color) -> some View {
    if data.live {
      TimelineView(.periodic(from: .now, by: 1)) { context in
        Text(MeetingReminderRules.minutesLeftText(start: data.selected.start, now: context.date.timeIntervalSince1970 * 1000))
          .font(.system(size: 11, weight: .semibold, design: .rounded)).foregroundStyle(accent)
      }
    } else {
      Text(data.status).font(.system(size: 11, weight: .semibold, design: .rounded)).foregroundStyle(accent)
    }
  }

  private func countdown(_ data: Content, accent: Color) -> some View {
    TimelineView(.periodic(from: .now, by: 1)) { context in
      let left = max(0, Int(ceil(data.selected.start / 1000 - context.date.timeIntervalSince1970)))
      let progress = min(1, Double(left) / (data.mode == .headsUp ? 120 : 720))
      ZStack {
        Capsule().strokeBorder(accent.opacity(0.18), lineWidth: 1)
        Capsule().trim(from: 0, to: progress).stroke(accent.opacity(0.65), lineWidth: 1)
        Text(String(format: "%d:%02d", left / 60, left % 60))
          .font(.system(size: 12, weight: .bold, design: .rounded)).monospacedDigit().foregroundStyle(accent)
      }
      .frame(width: 56, height: 28)
      .accessibilityLabel("Starts in \(left / 60) minutes and \(left % 60) seconds")
    }
  }

  private func act(_ data: Content, _ action: MeetingReminderWindow.Action) {
    model.perform?(data.selected.key, action)
  }

  private func next(_ data: Content) {
    guard let i = data.events.firstIndex(of: data.selected) else { return }
    var next = data
    next.selected = data.events[(i + 1) % data.events.count]
    model.content = next
    model.selectionChanged?()
  }
}
