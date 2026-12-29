import AppKit
import AVFoundation
import SwiftUI
import UniformTypeIdentifiers

// Master 1.90 Nebula: the audio recording editor, the part that draws. After a stop the person chose (SRStopIntent) of an audio only take
// that saved well, the island stretches into this panel: the waveform, trim handles, removed parts, zoom, volume, Undo, playback that
// jumps over removed parts, and Save as new file through macOS's own Save dialog. The rules are AudioEditCore.swift; the media work is
// AudioEditEngine.swift, always off the main thread. The original recording is only read. Words: AEWords (private draft, Rule Zero).

// ---------- the hub: when the editor opens, and the way back to it ----------
final class AudioEditHub {
  static let shared = AudioEditHub()
  /// The last audio only take that saved, for the Saved card's Edit and the island menu's Edit last recording.
  private(set) var last: (url: URL, meeting: String?)?
  private var editor: AudioEditorWindow?
  /// Gate 2 round 2: private mode and the protected front, asked again just before every presentation (AudioEditEngine.swift AEOpener).
  private let opener: AEOpener = {
    let o = AEOpener()
    o.privateOn = { PrivateHold.shared.on }
    o.protectedFront = { Protected.front }
    return o
  }()
  /// Private mode or the app in front changed: a closed gate cancels an editor still waiting to be drawn and hides one already drawn
  /// (its morph included), keeping its edits.
  func gateChanged() { opener.gateChanged() }

  /// The recorder said Saved (ScreenRecIsland, the brain's .saved moment). The original is closed and kept by now.
  func saved(fileName: String, mode: SRMode, url: URL?, meeting: String?) {
    let deliberate = SRStopIntent.take(fileName)
    let audio = mode == .audioOnly, matches = url.map { $0.lastPathComponent == fileName && $0.pathExtension.lowercased() == "m4a" } ?? false
    guard AEOpen.remember(audioOnly: audio, fileMatches: matches), let u = url else { return }   // video keeps its own flow
    last = (u, meeting)
    // Only after a stop the person chose, never in private mode, never over a protected app (the island would not show there either).
    guard AEOpen.auto(audioOnly: audio, fileMatches: matches, deliberate: deliberate, privateOn: PrivateHold.shared.on,
                      protectedFront: Protected.front) else { return }
    open(u, meeting: meeting, fromIsland: true, quietIfUnreadable: true)
  }
  var canEditLast: Bool { last.map { FileManager.default.fileExists(atPath: $0.url.path) } ?? false }
  /// The Saved card shows Edit only when it is about that same audio take (a video's Saved card never offers an older audio take).
  func canEdit(fileName: String?) -> Bool { fileName != nil && last?.url.lastPathComponent == fileName && canEditLast }
  /// The Saved card's Edit, the island menu's Edit last recording.
  func openLast() { guard let l = last, canEditLast else { return }; open(l.url, meeting: l.meeting, fromIsland: false, quietIfUnreadable: false) }
  /// One item in the island's right click menu (Island.swift buildMenu), only while the last audio take can be edited.
  func addMenuItem(_ menu: NSMenu, _ t: IslandMenuTarget) {
    guard canEditLast, opener.gateOpen else { return }
    let it = NSMenuItem(title: AEWords.menuEdit, action: #selector(IslandMenuTarget.run(_:)), keyEquivalent: "")
    it.target = t
    t.actions[it] = { [weak self] in self?.openLast() }
    menu.addItem(it)
  }
  /// A recording starts: the editor stops playing at once (nothing of ours is ever recorded as computer sound).
  func recorderChanged(_ s: SRRunState) { if s == .starting || s == .recording { editor?.model.stopPlayback() } }

  private func open(_ url: URL, meeting: String?, fromIsland: Bool, quietIfUnreadable: Bool) {
    guard opener.gateOpen else { return }   // private mode or a protected app in front: no editor (the Saved card offers it later)
    if let e = editor, e.isOpen {
      if e.model.url == url { opener.front { e.front() }; return }
      if e.model.hasUnsavedEdits { opener.front { e.front() }; return }   // never throws away edits to open another take
      e.close()
    }
    // inspected off the main thread; drawn only if the gate is still open then and did not close meanwhile (AEOpener)
    opener.open(url, quietIfUnreadable: quietIfUnreadable) { [weak self] info in   // empty, too short or unreadable: the Saved card says the rest
      guard let self else { return }
      let w = AudioEditorWindow(url: url, info: info, meeting: meeting)
      w.onClosed = { [weak self, weak w] in if self?.editor === w { self?.editor = nil; self?.opener.hideShown = nil } }
      self.editor = w
      self.opener.hideShown = { [weak w] in w?.hide() }   // the gate closing hides it, morph included (AEOpener.gateChanged)
      let t = self.opener.current
      w.show(fromIsland: fromIsland, mayReveal: { [weak self] in self?.opener.mayReveal(t) ?? false })
    }
  }
}

// ---------- the editor's state ----------
final class AEEditorModel: ObservableObject {
  enum Saving: Equatable { case idle, saving(Double), saved(URL), failed(AEFailure) }
  let url: URL
  let info: AEMediaInfo?
  let meeting: String?
  @Published var m: AEModel
  @Published private(set) var peaks: AEPeaks?
  @Published private(set) var loading: Double = 0
  @Published private(set) var playing = false
  @Published private(set) var saving: Saving = .idle
  @Published var askClose = false
  /// The waveform's drag, kept here (plain values, not drawn): 0 the start handle, 1 the end handle, 2 a selection.
  var drag: Int?
  var anchor = 0.0
  var moved = false
  private var savedState: AEState?
  private let readCancel = AECancel()
  private var exportCancel: AECancel?
  private var player: AEPlayer?
  private var tick: Timer?
  var unreadable: Bool { info == nil }

  init(url: URL, info: AEMediaInfo?, meeting: String?) {
    self.url = url; self.info = info; self.meeting = meeting
    m = AEModel(duration: info?.duration ?? 1)
  }
  var hasUnsavedEdits: Bool { m.edited && savedState != m.state }

  /// The waveform, off the main thread, a step at a time; the panel is usable while it reads.
  func load() {
    guard let info else { return }
    let c = readCancel, u = url
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let p = try? AEWaveform.read(u, duration: info.duration, cancel: c, progress: { v in DispatchQueue.main.async { self?.loading = v } })
      DispatchQueue.main.async { self?.peaks = p; if p == nil, !c.isCancelled { self?.loading = 1 } }
    }
  }

  // ----- playback (never in the background: stopped when the panel closes or a recording starts) -----
  func togglePlay() { playing ? stopPlayback() : startPlayback() }
  func startPlayback() {
    guard info != nil else { return }
    do {
      if player == nil { player = try AEPlayer(url: url, plan: m.exportPlan); player?.onEnded = { [weak self] in self?.stopPlayback() } }
      player?.update(m.exportPlan)
      if m.editedTime(m.head).map({ $0 >= m.editedLength - 0.05 }) ?? true { m.setHead(m.state.trimStart) }
      try player?.play(from: m.editedTime(m.head) ?? 0)
      playing = true
      tick?.invalidate()
      tick = Timer.scheduledTimer(withTimeInterval: 1.0 / 20, repeats: true) { [weak self] _ in
        guard let self, let p = self.player, self.playing else { return }
        self.m.setHead(self.m.originalTime(p.position))
      }
    } catch { playing = false }
  }
  func stopPlayback() { tick?.invalidate(); tick = nil; player?.stop(); playing = false }
  /// An edit while playing: playing goes on from the same moment with the new edit.
  private func edited() {
    player?.update(m.exportPlan)
    if playing { stopPlayback(); startPlayback() }
    if case .saved = saving { saving = .idle }
    if case .failed = saving { saving = .idle }
  }
  func seek(_ t: Double) { m.setHead(t); if playing { stopPlayback(); startPlayback() } }

  // ----- edits -----
  func edit(_ f: (inout AEModel) -> Void) { var x = m; f(&x); m = x; edited() }

  // ----- saving: macOS's own Save dialog, then the export off the main thread -----
  func save(in window: NSWindow?) {
    guard let info else { return }
    if case .saving = saving { return }
    stopPlayback()
    let panel = NSSavePanel()
    panel.directoryURL = url.deletingLastPathComponent()
    panel.nameFieldStringValue = AESave.suggestedName(for: url)
    panel.allowedContentTypes = [UTType.mpeg4Audio]
    panel.canCreateDirectories = true
    panel.isExtensionHidden = false
    NSApp.activate(ignoringOtherApps: true)   // the person pressed Save: the dialog needs Master in front to type a name
    let done: (NSApplication.ModalResponse) -> Void = { [weak self] r in
      guard let self, r == .OK, let chosen = panel.url else { return }   // Cancel: nothing written, the edits stay
      let target = AEDest.capture(chosen)   // what is at that name as the dialog returned: a taken name is refused, nothing is replaced
      if AESave.isOriginal(target.url, self.url) { self.saving = .failed(.original); return }
      let plan = self.m.exportPlan, state = self.m.state, c = AECancel()
      self.exportCancel = c
      self.saving = .saving(0)
      let scoped = chosen.startAccessingSecurityScopedResource()
      DispatchQueue.global(qos: .userInitiated).async { [weak self] in
        defer { if scoped { chosen.stopAccessingSecurityScopedResource() } }
        guard let self else { return }
        let r: Result<URL, AEError>
        do { r = .success(try AEExport.run(original: self.url, info: info, plan: plan, to: target, cancel: c,
                                            progress: { p in DispatchQueue.main.async { if case .saving = self.saving { self.saving = .saving(p) } } })) }
        catch let e as AEError { r = .failure(e) } catch { r = .failure(.failed(.other("?"))) }
        DispatchQueue.main.async {
          switch r {
          case .success(let u): self.saving = .saved(u); self.savedState = state
          case .failure(.cancelled): self.saving = .idle
          case .failure(.failed(let f)): self.saving = .failed(f)
          case .failure: self.saving = .failed(.other("?"))
          }
        }
      }
    }
    if let w = window { panel.beginSheetModal(for: w, completionHandler: done) } else { done(panel.runModal()) }
  }
  /// Offscreen frame proofs only (tests/audio-editor-frames.sh): shows a save state without saving anything.
  func frameSaving(_ s: Saving) { saving = s }
  func revealSaved() { if case .saved(let u) = saving { NSWorkspace.shared.activateFileViewerSelecting([u]) } }
  func shutDown() { readCancel.cancel(); exportCancel?.cancel(); stopPlayback(); player?.shutDown(); player = nil }
}

// ---------- the window, and the island stretching into it ----------
final class AEPanel: NSPanel {
  override var canBecomeKey: Bool { true }
  var onKey: ((NSEvent) -> Bool)?
  var onEsc: (() -> Void)?
  override func keyDown(with e: NSEvent) { if onKey?(e) != true { super.keyDown(with: e) } }
  override func cancelOperation(_ sender: Any?) { onEsc?() }
}

final class AudioEditorWindow {
  static let size = NSSize(width: 920, height: 470)
  let model: AEEditorModel
  private var panel: AEPanel?
  private var morph: NSWindow?
  var onClosed: () -> Void = {}
  var isOpen: Bool { panel != nil }

  init(url: URL, info: AEMediaInfo?, meeting: String?) { model = AEEditorModel(url: url, info: info, meeting: meeting) }

  func front() { guard let p = panel else { return }; p.alphaValue = 1; p.orderFrontRegardless() }
  /// The gate closed (private mode, a protected app in front): the island's morph and the panel go first, the morph is cancelled,
  /// then playing goes silent without waiting on a read of the take (AEPlayer.stop; Gate 2 round 4 finding 6). The model and its edits
  /// stay; front() brings it back (Edit, the menu).
  func hide() {
    morph?.orderOut(nil); morph?.close(); morph = nil
    panel?.alphaValue = 0; panel?.orderOut(nil)
    model.stopPlayback()
  }

  /// Shows the panel. From the island: a black shape grows out of the island's own outline into the panel (0.45 s); with Reduce
  /// Motion a plain fade. The panel comes to the front without taking the keyboard from the app in front (a click gives it focus).
  /// `mayReveal`: asked again just before the morph reveals the content (the same presentation, the gate still open).
  func show(fromIsland: Bool, mayReveal: @escaping () -> Bool) {
    let anchor = Island.shared.timerAnchor()
    let screen = anchor?.screen ?? NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
    let vis = NSScreen.screens.first { $0.frame.contains(screen.origin) }?.visibleFrame ?? screen
    let s = AudioEditorWindow.size
    let top = (anchor?.shape.minY ?? vis.maxY) - 18
    let frame = NSRect(x: (anchor?.shape.midX ?? vis.midX) - s.width / 2, y: max(vis.minY + 12, top - s.height), width: s.width, height: s.height)
      .offsetBy(dx: 0, dy: 0)
    let p = AEPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isFloatingPanel = false; p.level = .normal; p.hidesOnDeactivate = false; p.isMovableByWindowBackground = true
    p.backgroundColor = .clear; p.isOpaque = false; p.hasShadow = true; p.isReleasedWhenClosed = false
    p.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]
    p.setAccessibilityTitle(AEWords.title)
    p.contentView = NSHostingView(rootView: AEEditorView(model: model, onClose: { [weak self] in self?.close() }, window: { [weak p] in p }))
    p.onKey = { [weak self] e in self?.key(e) ?? false }
    p.onEsc = { [weak self] in guard let self else { return }; if self.model.askClose { self.model.askClose = false } else { self.requestClose() } }
    panel = p
    model.load()
    let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    p.alphaValue = 0
    p.orderFrontRegardless()
    guard fromIsland, !calm, let a = anchor else {
      NSAnimationContext.runAnimationGroup { c in c.duration = calm ? 0.2 : 0.25; p.animator().alphaValue = 1 }
      return
    }
    let w = NSWindow(contentRect: a.shape, styleMask: .borderless, backing: .buffered, defer: false)
    w.isOpaque = false; w.backgroundColor = .clear; w.hasShadow = false; w.ignoresMouseEvents = true; w.isReleasedWhenClosed = false
    w.level = a.panel.level
    let v = NSView(frame: NSRect(origin: .zero, size: a.shape.size)); v.wantsLayer = true
    v.layer?.backgroundColor = NSColor.black.cgColor; v.layer?.cornerRadius = min(22, a.shape.height / 2); v.autoresizingMask = [.width, .height]
    w.contentView = v
    w.orderFrontRegardless()
    morph = w
    NSAnimationContext.runAnimationGroup({ c in
      c.duration = 0.45
      c.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.9, 0.25, 1)
      w.animator().setFrame(frame, display: true)
      v.animator().layer?.cornerRadius = 22
    }, completionHandler: { [weak self] in
      // the gate closed during the morph (hide() cancelled it) or this presentation is no longer current: nothing is revealed
      guard let self, self.morph === w, mayReveal() else { w.orderOut(nil); w.close(); return }
      NSAnimationContext.runAnimationGroup({ c in c.duration = 0.18; p.animator().alphaValue = 1; w.animator().alphaValue = 0 },
                                           completionHandler: { [weak self] in w.orderOut(nil); w.close(); if self?.morph === w { self?.morph = nil } })
    })
  }

  /// Close: asks first when there are edits not saved; playing stops; nothing keeps running.
  func requestClose() { if model.hasUnsavedEdits { model.askClose = true } else { close() } }
  func close() {
    model.shutDown()
    morph?.orderOut(nil); morph?.close(); morph = nil
    guard let p = panel else { return }
    panel = nil
    p.orderOut(nil); p.close()
    onClosed()
  }

  /// The keys, only while the panel has the keyboard (after a click on it).
  private func key(_ e: NSEvent) -> Bool {
    let cmd = e.modifierFlags.contains(.command), shift = e.modifierFlags.contains(.shift), opt = e.modifierFlags.contains(.option)
    let step = opt ? 10.0 : 1.0
    switch e.keyCode {
    case 49: model.togglePlay(); return true                                                  // Space
    case 51, 117: model.edit { $0.removeSelection() }; return true                           // Delete, forward delete
    case 123: model.edit { shift ? $0.extendSelection(by: -step) : $0.moveHead(by: -step) }; return true   // left
    case 124: model.edit { shift ? $0.extendSelection(by: step) : $0.moveHead(by: step) }; return true     // right
    default: break
    }
    guard cmd, let ch = e.charactersIgnoringModifiers?.lowercased() else { return false }
    switch ch {
    case "z": model.edit { shift ? $0.redo() : $0.undo() }; return true
    case "=", "+": model.m.zoom(by: 2, around: model.m.head); return true
    case "-": model.m.zoom(by: 0.5, around: model.m.head); return true
    case "0": model.m.showAll(); return true
    case "s": model.save(in: panel); return true
    case "w": requestClose(); return true
    default: return false
    }
  }
}

// ---------- the view ----------
struct AEEditorView: View {
  @ObservedObject var model: AEEditorModel
  var onClose: () -> Void
  var window: () -> NSWindow?
  private let ink = Color(white: 0.95), dim = Color(white: 0.95).opacity(0.62)

  var body: some View {
    ZStack {
      RoundedRectangle(cornerRadius: 22).fill(Color(red: 0.086, green: 0.09, blue: 0.11).opacity(0.96))
        .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.white.opacity(0.12), lineWidth: 1))
      VStack(alignment: .leading, spacing: 0) {
        head
        if model.unreadable {
          Text(AEWords.unreadable).foregroundColor(Color(red: 1, green: 0.84, blue: 0.04)).padding(.top, 30)
          Spacer()
        } else {
          AEWaveView(model: model).frame(height: 150).padding(.top, 10)
          ruler
          AEMiniView(model: model).frame(height: 22).padding(.top, 8)
          readouts.padding(.top, 12)
          tools.padding(.top, 12)
          banner
          Spacer(minLength: 8)
        }
        foot
        Text(AEWords.hint).font(.system(size: 11)).foregroundColor(dim).padding(.top, 8)
      }
      .padding(EdgeInsets(top: 16, leading: 18, bottom: 14, trailing: 18))
      if model.askClose { closeAsk }
    }
    .environment(\.colorScheme, .dark)
    .accessibilityElement(children: .contain)
    .accessibilityLabel(AEWords.title)
  }

  private var head: some View {
    VStack(alignment: .leading, spacing: 2) {
      HStack(spacing: 10) {
        Circle().fill(Color(red: 1, green: 0.27, blue: 0.23)).frame(width: 12, height: 12).accessibilityHidden(true)
        Text(AEWords.title).font(.system(size: 17, weight: .bold)).foregroundColor(ink)
        Text(model.url.lastPathComponent).foregroundColor(dim).lineLimit(1).truncationMode(.middle)
        Spacer()
        Button(action: { requestClose() }) { Image(systemName: "xmark").font(.system(size: 11, weight: .bold)).frame(width: 26, height: 26).background(Circle().fill(Color(white: 0.17))) }
          .buttonStyle(.plain).foregroundColor(dim).accessibilityLabel(AEWords.close)
      }
      Text([model.meeting, AEWords.audioOnly].compactMap { $0 }.joined(separator: "   ")).foregroundColor(dim).padding(.leading, 22)
    }
  }
  private var ruler: some View {
    HStack {
      ForEach(0..<5, id: \.self) { i in
        Text(AETime.text(model.m.view.start + Double(i) / 4 * model.m.view.length)).font(.system(size: 11).monospacedDigit()).foregroundColor(dim)
        if i < 4 { Spacer() }
      }
    }.padding(.top, 4).accessibilityHidden(true)
  }
  private var readouts: some View {
    HStack(spacing: 22) {
      readout(AEWords.position, AETime.text(model.m.editedTime(model.m.head) ?? 0))
      readout(AEWords.length, "\(AETime.text(model.m.editedLength)) \(AEWords.of) \(AETime.text(model.m.duration))")
      readout(AEWords.selected, AETime.text(model.m.selection?.length ?? 0))
    }
  }
  private func readout(_ k: String, _ v: String) -> some View {
    HStack(spacing: 6) { Text(k).foregroundColor(dim); Text(v).fontWeight(.semibold).foregroundColor(ink).monospacedDigit() }
      .accessibilityElement(children: .combine)
  }
  private var tools: some View {
    HStack(spacing: 8) {
      tool(model.playing ? AEWords.pause : AEWords.play, on: true) { model.togglePlay() }.frame(minWidth: 78)
      tool(AEWords.remove, on: model.m.selection != nil) { model.edit { $0.removeSelection() } }
      tool(AEWords.undo, on: model.m.canUndo) { model.edit { $0.undo() } }
      tool(AEWords.redo, on: model.m.canRedo) { model.edit { $0.redo() } }
      tool(AEWords.zoomOut, on: model.m.canZoomOut) { model.m.zoom(by: 0.5, around: model.m.head) }
      tool(AEWords.zoomIn, on: model.m.canZoomIn) { model.m.zoom(by: 2, around: model.m.head) }
      tool(AEWords.showAll, on: model.m.canZoomOut) { model.m.showAll() }
      Spacer()
      Text(AEWords.volume).foregroundColor(dim)
      Slider(value: Binding(get: { Double(model.m.state.gainDb) }, set: { v in let d = Int(v.rounded()); if d != model.m.state.gainDb { model.edit { $0.setGain(d) } } }),
             in: Double(AEGain.range.lowerBound)...Double(AEGain.range.upperBound), step: 1)
        .frame(width: 120).accessibilityLabel(AEWords.volume).accessibilityValue(AEGain.text(model.m.state.gainDb))
      Text(AEGain.text(model.m.state.gainDb)).fontWeight(.semibold).monospacedDigit().foregroundColor(ink).frame(width: 52, alignment: .trailing).accessibilityHidden(true)
    }
  }
  private func tool(_ title: String, on: Bool, _ act: @escaping () -> Void) -> some View {
    Button(action: act) { Text(title).font(.system(size: 13, weight: .semibold)).lineLimit(1).fixedSize().padding(.horizontal, 11).padding(.vertical, 7)
      .background(RoundedRectangle(cornerRadius: 10).fill(Color(white: 0.155))).overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.white.opacity(0.12))) }
      .buttonStyle(.plain).foregroundColor(ink).disabled(!on).opacity(on ? 1 : 0.38)
  }
  @ViewBuilder private var banner: some View {
    switch model.saving {
    case .idle: EmptyView()
    case .saving(let p):
      VStack(alignment: .leading, spacing: 6) {
        Text(AEWords.saving).foregroundColor(Color(red: 0.62, green: 0.8, blue: 1))
        ProgressView(value: p).progressViewStyle(.linear)
      }.padding(.top, 12)
    case .saved(let u):
      HStack { Text(AEWords.savedAs(u.lastPathComponent)).foregroundColor(Color(red: 0.19, green: 0.82, blue: 0.35)); Spacer()
        Button(AEWords.showInFinder) { model.revealSaved() }.buttonStyle(.plain).foregroundColor(ink) }
        .padding(10).background(RoundedRectangle(cornerRadius: 10).fill(Color(red: 0.19, green: 0.82, blue: 0.35).opacity(0.12))).padding(.top, 12)
    case .failed(let f):
      Text(AEWords.failure(f)).foregroundColor(Color(red: 1, green: 0.84, blue: 0.04)).padding(10).frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 10).fill(Color(red: 1, green: 0.84, blue: 0.04).opacity(0.12))).padding(.top, 12)
    }
  }
  private var foot: some View {
    HStack(spacing: 10) {
      Text(AEWords.keep).foregroundColor(dim)
      Spacer()
      Button(AEWords.close) { requestClose() }.buttonStyle(AEPill(fill: Color(white: 0.17)))
      if !model.unreadable {
        Button(AEWords.save) { model.save(in: window()) }.buttonStyle(AEPill(fill: Color(red: 0.04, green: 0.52, blue: 1)))
          .disabled({ if case .saving = model.saving { return true }; return false }())
      }
    }.padding(.top, 14)
  }
  private var closeAsk: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(AEWords.closeAsk).font(.system(size: 16, weight: .bold)).foregroundColor(ink)
      Text(AEWords.closeBody).foregroundColor(dim)
      HStack(spacing: 10) {
        Button(AEWords.closeYes) { model.askClose = false; onClose() }.buttonStyle(AEPill(fill: Color(red: 1, green: 0.27, blue: 0.23)))
        Button(AEWords.closeNo) { model.askClose = false }.buttonStyle(AEPill(fill: Color(white: 0.14)))
      }.padding(.top, 8)
    }
    .padding(18).frame(width: 380).background(RoundedRectangle(cornerRadius: 22).fill(Color.black))
    .accessibilityElement(children: .contain).accessibilityAddTraits(.isModal)
  }
  private func requestClose() { if model.hasUnsavedEdits { model.askClose = true } else { onClose() } }
}

struct AEPill: ButtonStyle {
  var fill: Color
  func makeBody(configuration: Configuration) -> some View {
    configuration.label.font(.system(size: 13, weight: .bold)).padding(.horizontal, 18).padding(.vertical, 9)
      .background(Capsule().fill(fill.opacity(configuration.isPressed ? 0.75 : 1))).foregroundColor(.white)
  }
}

/// The waveform: drag a white handle to trim, drag across to select, click to move the playhead. Removed parts are struck through.
struct AEWaveView: View {
  @ObservedObject var model: AEEditorModel

  var body: some View {
    GeometryReader { g in
      let w = g.size.width, h = g.size.height
      ZStack {
        RoundedRectangle(cornerRadius: 12).fill(Color(red: 0.07, green: 0.075, blue: 0.094))
        if let p = model.peaks {
          Canvas { ctx, size in draw(ctx, size, p) }
        } else {
          VStack(spacing: 8) {
            Text(AEWords.reading).foregroundColor(Color.white.opacity(0.62))
            ProgressView(value: model.loading).frame(width: 240)
          }
        }
      }
      .clipShape(RoundedRectangle(cornerRadius: 12))
      .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.white.opacity(0.12)))
      .contentShape(Rectangle())
      .gesture(DragGesture(minimumDistance: 0).onChanged { v in changed(v, w) }.onEnded { v in ended(v, w) })
      .accessibilityElement()
      .accessibilityLabel(AEWords.axWave)
      .accessibilityValue("\(AEWords.position) \(AETime.spoken(model.m.editedTime(model.m.head) ?? 0))")
      .accessibilityAdjustableAction { d in model.edit { $0.moveHead(by: d == .increment ? 1 : -1) } }
      .accessibilityActions {
        ForEach(Array(model.m.state.cuts.enumerated()), id: \.offset) { i, c in
          Button("\(AEWords.axRestore), \(AETime.text(c.start))") { model.edit { $0.restoreCut(i) } }
        }
      }
      .overlay(alignment: .topLeading) { handle(0, w, h) }
      .overlay(alignment: .topLeading) { handle(1, w, h) }
    }
  }

  /// The trim handles are their own VoiceOver elements: up and down move them a second.
  private func handle(_ k: Int, _ w: Double, _ h: Double) -> some View {
    let t = k == 0 ? model.m.state.trimStart : model.m.state.trimEnd
    return Color.clear.frame(width: 14, height: 36).offset(x: model.m.x(at: t, width: w) - 7, y: h / 2 - 18)
      .accessibilityElement().accessibilityLabel(k == 0 ? AEWords.axStart : AEWords.axEnd)
      .accessibilityValue(AETime.spoken(t))
      .accessibilityAdjustableAction { d in
        let s = d == .increment ? 1.0 : -1.0
        model.edit { k == 0 ? $0.setTrimStart($0.state.trimStart + s) : $0.setTrimEnd($0.state.trimEnd + s) }
      }
  }

  private func changed(_ v: DragGesture.Value, _ w: Double) {
    let t = model.m.time(atX: v.location.x, width: w)
    if model.drag == nil {
      let t0 = model.m.time(atX: v.startLocation.x, width: w), px = model.m.view.length / max(w, 1) * 9
      model.moved = false
      if abs(t0 - model.m.state.trimStart) < px { model.drag = 0; model.m.beginDrag() }
      else if abs(t0 - model.m.state.trimEnd) < px { model.drag = 1; model.m.beginDrag() }
      else { model.drag = 2; model.anchor = t0 }
    }
    if abs(v.translation.width) > 2 { model.moved = true }
    switch model.drag {                   // inside a drag the edit is applied as it moves, playback picks it up when it ends
    case 0: model.m.setTrimStart(t)
    case 1: model.m.setTrimEnd(t)
    default: if model.moved { model.m.select(model.anchor, t) }
    }
  }
  private func ended(_ v: DragGesture.Value, _ w: Double) {
    if model.drag == 0 || model.drag == 1 { model.edit { $0.endDrag() } }
    else if !model.moved { model.m.selection = nil; model.seek(model.m.time(atX: v.location.x, width: w)) }
    model.drag = nil
  }

  private func draw(_ ctx: GraphicsContext, _ size: CGSize, _ p: AEPeaks) {
    let m = model.m, w = size.width, h = size.height, mid = h / 2
    let k = AEGain.linear(m.state.gainDb)
    let cols = p.columns(m.view, width: max(1, Int(w / 2)))
    for (i, c) in cols.enumerated() {
      let x = Double(i) * 2, t = m.time(atX: x + 1, width: w)
      let kept = !m.isRemoved(t)
      let hi = min(1, Double(c.1) * Double(k)), lo = max(-1, Double(c.0) * Double(k))
      let clip = kept && (hi >= 0.999 || lo <= -0.999)
      let color = !kept ? Color.white.opacity(0.22) : clip ? Color(red: 1, green: 0.84, blue: 0.04) : Color(white: 0.91)
      let y0 = mid - hi * (mid - 8), y1 = mid - lo * (mid - 8)
      ctx.fill(Path(CGRect(x: x, y: y0, width: 1.4, height: max(1, y1 - y0))), with: .color(color))
    }
    for c in m.state.cuts {
      let a = m.x(at: c.start, width: w), b = m.x(at: c.end, width: w)
      ctx.fill(Path(CGRect(x: a, y: 0, width: b - a, height: h)), with: .color(Color(red: 1, green: 0.27, blue: 0.23).opacity(0.14)))
      var hatch = Path()
      var s = a - h
      while s < b { hatch.move(to: CGPoint(x: s, y: h)); hatch.addLine(to: CGPoint(x: s + h, y: 0)); s += 8 }
      ctx.drawLayer { l in l.clip(to: Path(CGRect(x: a, y: 0, width: b - a, height: h))); l.stroke(hatch, with: .color(Color(red: 1, green: 0.27, blue: 0.23).opacity(0.45)), lineWidth: 1) }
    }
    let ts = m.x(at: m.state.trimStart, width: w), te = m.x(at: m.state.trimEnd, width: w)
    ctx.fill(Path(CGRect(x: 0, y: 0, width: max(0, ts), height: h)), with: .color(.black.opacity(0.45)))
    ctx.fill(Path(CGRect(x: te, y: 0, width: max(0, w - te), height: h)), with: .color(.black.opacity(0.45)))
    if let s = m.selection {
      let a = m.x(at: s.start, width: w), b = m.x(at: s.end, width: w)
      ctx.fill(Path(CGRect(x: a, y: 0, width: b - a, height: h)), with: .color(Color(red: 0.04, green: 0.52, blue: 1).opacity(0.28)))
      for x in [a, b] { ctx.fill(Path(CGRect(x: x - 1, y: 0, width: 2, height: h)), with: .color(Color(red: 0.04, green: 0.52, blue: 1))) }
    }
    for x in [ts, te] {
      ctx.fill(Path(CGRect(x: x - 2, y: 0, width: 4, height: h)), with: .color(.white))
      ctx.fill(Path(roundedRect: CGRect(x: x - 7, y: mid - 18, width: 14, height: 36), cornerRadius: 5), with: .color(.white))
    }
    let hx = m.x(at: m.head, width: w)
    ctx.fill(Path(CGRect(x: hx - 1, y: 0, width: 2, height: h)), with: .color(Color(red: 1, green: 0.27, blue: 0.23)))
  }
}

/// The strip under the waveform: the whole recording, and where the view is when zoomed. A click there moves the view.
struct AEMiniView: View {
  @ObservedObject var model: AEEditorModel
  var body: some View {
    GeometryReader { g in
      Canvas { ctx, size in
        guard let p = model.peaks else { return }
        let m = model.m, w = size.width, h = size.height, whole = AERange(start: 0, end: m.duration)
        for (i, c) in p.columns(whole, width: max(1, Int(w / 2))).enumerated() {
          let t = whole.length * Double(i * 2) / w, amp = Double(max(abs(c.0), abs(c.1))) * (h / 2 - 2)
          ctx.fill(Path(CGRect(x: Double(i) * 2, y: h / 2 - amp, width: 1.2, height: max(1, amp * 2))), with: .color(m.isRemoved(t) ? Color.white.opacity(0.2) : Color(white: 0.85)))
        }
        let a = m.view.start / m.duration * w, b = m.view.end / m.duration * w
        ctx.stroke(Path(roundedRect: CGRect(x: a + 1, y: 1, width: max(4, b - a - 2), height: h - 2), cornerRadius: 4), with: .color(.white), lineWidth: 1.5)
      }
      .background(RoundedRectangle(cornerRadius: 7).fill(Color(red: 0.07, green: 0.075, blue: 0.094)))
      .clipShape(RoundedRectangle(cornerRadius: 7))
      .contentShape(Rectangle())
      .onTapGesture { } // a plain tap is ignored; a drag moves the view
      .gesture(DragGesture(minimumDistance: 0).onChanged { v in
        let m = model.m, c = v.location.x / max(g.size.width, 1) * m.duration, half = m.view.length / 2
        let s = max(0, min(m.duration - m.view.length, c - half))
        model.m.view = AERange(start: s, end: s + m.view.length)
      })
      .accessibilityHidden(true)
    }
  }
}
