import AppKit
import SwiftUI

// Master 1.80 the Do Not Disturb moon on the island (the developer, 1 Dec 2026), the drawing and the first time card. The rules are in
// IslandDndMoonCore.swift; the page's half is web src/core/dndisland.ts (the choice rides inside the Do Not Disturb
// state, DND.swift `moon`). Hooks in Island.swift are kept to one line each: Island.update calls `update`, and each closed row
// starts with IslandDndMoonMark.
// - The moon: Apple's Focus purple crescent, drawn here (a circle with a round bite, not Apple's symbol), floating slowly with
//   a soft glow and a small shadow under it. It springs in and out with the island's own animation, and a soft sound when it
//   comes or goes while the Tab list is not up (the Tab list's own moon plays it then). Reduce motion: still, and it fades.
// - The card: its own small non activating panel just under the island (never key, never full screen, ordered out when
//   closed, on every desktop like the island). It drops out of the island with a spring and a soft sound, and goes back up
//   into it. It never shows over 1Password or Signal, while locked, or in a self test copy, and closes at once if one of those
//   turns up, if the island leaves the screen or Do Not Disturb ends (closing counts as Yes). Nothing here waits on the main
//   thread: a 1 second check runs only while the card is open.
final class IslandDndMoon: ObservableObject {
  static let shared = IslandDndMoon()
  typealias Core = IslandDndMoonCore

  /// The moon shows in the island's closed rows (Do Not Disturb on, the choice on, the island on).
  @Published private(set) var visible = false
  private var moon: Core.In?
  private var islandOn = false
  private var started = false
  private var was: Bool?
  private var askedHere = false
  private let test = ProcessInfo.processInfo.environment["PS_SELFTEST"] != nil
  private let card = DndAskCard()

  /// From Island.update (every island state from the page). The choice comes with the Do Not Disturb state (DND.swift moon).
  func update(islandOn on: Bool) {
    if !started {
      started = true
      DND.shared.onChange.append { [weak self] in self?.refresh() }
    }
    islandOn = on
    refresh()
  }
  /// The Do Not Disturb state changed (on, off, its end time, or the page's choice inside it).
  func refresh() {
    moon = Core.from(DND.shared.moon)
    let now = islandOn && Core.visible(dndOn: DND.shared.active, moon: moon)
    if now != visible {
      let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
      withAnimation(calm ? .easeInOut(duration: 0.25) : .spring(response: 0.5, dampingFraction: 0.62)) { visible = now }
    }
    let overlay = (NSApp.delegate as? App)?.shown == true
    let sounds = (UserDefaults.standard.object(forKey: HatchCore.soundsKey) as? Bool) != false
    if let c = Core.cue(was: was, now: now, overlayShown: overlay, soundsOn: sounds && !test, dndMutesSounds: DND.shared.mutes("sounds"), privateOn: PrivateHold.shared.on) {
      Sfx.shared.play(c, volume: 0.5)
    }
    was = now
    if card.isOpen, Core.mustClose(protectedFront: Protected.front, locked: false, islandOnScreen: true, dndOn: now) { card.close(.closed) }
    // Give the island a breath to draw its new row before the card hangs from it.
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) { [weak self] in self?.maybeAsk() }
  }

  /// 1Password or Signal came to the front (Island.protectedChanged): the question goes at once, as its own look would
  /// within a second. Nothing about either app is read here.
  func protectedChanged() {
    if Protected.front, card.isOpen { card.close(.closed) }
  }

  /// Is the moon drawn in the island's current look?
  static func drawn(_ m: IslandModel) -> Bool {
    Core.drawable(inBar: m.inBar, expanded: m.expanded, popping: m.popping != nil, timerOn: m.timerOn,
                  editHint: m.editing && !m.hasNews, pill: m.pill, notchStyle: m.notchStyle)
  }

  /// The first time card, once, when the moon is on screen for the first time.
  private func maybeAsk() {
    // The cheap checks first: almost always one of these says no, and the lock check is never made then.
    guard !card.isOpen, !askedHere, !test, moon?.ask == true, visible, DND.shared.active else { return }
    let isl = Island.shared
    let hold = Core.askHold(dndOn: DND.shared.active, moon: moon, askedHere: askedHere, drawn: visible && IslandDndMoon.drawn(isl.model),
                            onScreen: isl.shapeOnScreen() != nil && isl.model.hasContent, protectedFront: Protected.front,
                            locked: MacState.locked(), test: test)
    guard hold == nil, let shape = isl.shapeOnScreen(), let m = moon else { return }
    askedHere = true
    isl.onAction?("dndIsland", Core.Answer.seen.rawValue)
    masterLog("Master dnd moon: asked once on the island")
    card.open(m, under: shape) { a in Island.shared.onAction?("dndIsland", a.rawValue) }
    if (UserDefaults.standard.object(forKey: HatchCore.soundsKey) as? Bool) != false, !DND.shared.mutes("sounds"), !PrivateHold.shared.on {
      Sfx.shared.play("dnd-on", volume: 0.4)
    }
  }
}

// MARK: - the moon

/// The crescent, drawn: a purple disc with a round bite out of its top right (Core.bite), cut with destinationOut.
struct DndCrescent: View {
  var size: CGFloat
  var body: some View {
    let c = IslandDndMoonCore.self
    ZStack {
      Circle().fill(LinearGradient(colors: [Color(red: c.pale.r, green: c.pale.g, blue: c.pale.b),
                                            Color(red: c.light.r, green: c.light.g, blue: c.light.b),
                                            Color(red: c.purple.r, green: c.purple.g, blue: c.purple.b)],
                                   startPoint: .topLeading, endPoint: .bottomTrailing))
      Circle().fill(Color.black)
        .frame(width: size * c.bite.scale, height: size * c.bite.scale)
        .offset(x: size * c.bite.dx, y: size * c.bite.dy)
        .blendMode(.destinationOut)
    }
    .frame(width: size, height: size)
    .compositingGroup()
  }
}

/// The moon at the island's far left: floats slowly (a TimelineView at most 30 times a second, paused with Reduce motion),
/// a purple glow that breathes with it and a small shadow under it. Nothing while Do Not Disturb is off or the moon is not
/// drawn in this look. Its own box never changes size while it floats, so the task beside it never moves.
struct IslandDndMoonMark: View {
  @ObservedObject var m: IslandModel
  @ObservedObject var d = IslandDndMoon.shared
  var size: CGFloat
  var gap: CGFloat = 0

  var body: some View {
    if d.visible && IslandDndMoon.drawn(m) {
      let calm = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
      let c = IslandDndMoonCore.self
      let purple = Color(red: c.light.r, green: c.light.g, blue: c.light.b)
      TimelineView(.animation(minimumInterval: 1.0 / 30, paused: calm)) { tl in
        let f = c.float(t: tl.date.timeIntervalSinceReferenceDate, size: Double(size), calm: calm)
        ZStack {
          Ellipse().fill(Color(red: 0.08, green: 0.06, blue: 0.25).opacity(0.55 - 0.2 * (f.glow - 0.75) * 4))
            .frame(width: size * (0.7 - 0.1 * (f.glow - 0.75) * 4), height: max(1.5, size * 0.14))
            .blur(radius: 1)
            .offset(y: size * 0.56)
          Circle().fill(RadialGradient(colors: [purple.opacity(0.42 * f.glow), purple.opacity(0)], center: .center, startRadius: 0, endRadius: size * 0.8))
            .frame(width: size * 1.6, height: size * 1.6)
            .offset(y: CGFloat(f.dy))
          DndCrescent(size: size)
            .rotationEffect(.degrees(f.tilt - 8))
            .shadow(color: purple.opacity(0.85 * f.glow), radius: size * 0.18)
            .shadow(color: Color(red: c.purple.r, green: c.purple.g, blue: c.purple.b).opacity(0.5 * f.glow), radius: size * 0.45)
            .offset(y: CGFloat(f.dy))
        }
        .frame(width: size, height: size)
      }
      .frame(width: size + 2, height: size + 2)
      .padding(.trailing, gap)
      .opacity(m.opacity)
      .transition(calm ? .opacity : .scale(scale: 0.3, anchor: .center).combined(with: .opacity))
      .accessibilityLabel("Do Not Disturb is on")
    }
  }
}

// MARK: - the first time card

final class DndAskModel: ObservableObject {
  @Published var words = IslandDndMoonCore.In()
  @Published var shown = false
  @Published var reduce = false
  var answer: (IslandDndMoonCore.Answer) -> Void = { _ in }
}

struct DndAskView: View {
  @ObservedObject var m: DndAskModel
  var body: some View {
    let c = IslandDndMoonCore.self
    let mo = c.motion(reduce: m.reduce)
    let purple = Color(red: c.purple.r, green: c.purple.g, blue: c.purple.b)
    ZStack(alignment: .top) {
      Color.clear
      VStack(alignment: .leading, spacing: 10) {
        HStack(spacing: 9) {
          DndCrescent(size: 15).rotationEffect(.degrees(-8))
            .shadow(color: Color(red: c.light.r, green: c.light.g, blue: c.light.b).opacity(0.8), radius: 4)
          Text(m.words.title).font(.system(size: 13, weight: .semibold)).foregroundColor(.white).lineLimit(2).fixedSize(horizontal: false, vertical: true)
          Spacer(minLength: 0)
          Button(action: { m.answer(.closed) }) {
            Image(systemName: "xmark").font(.system(size: 9, weight: .bold)).foregroundColor(Color.white.opacity(0.6))
              .frame(width: 20, height: 20).background(Circle().fill(Color.white.opacity(0.1)))
          }
          .buttonStyle(.plain).accessibilityLabel("Close")
        }
        HStack(spacing: 8) {
          Button(action: { m.answer(.no) }) {
            Text(m.words.no).font(.system(size: 12.5, weight: .semibold)).foregroundColor(.white)
              .frame(maxWidth: .infinity).frame(height: 28).background(Capsule().fill(Color.white.opacity(0.14)))
          }
          .buttonStyle(.plain)
          Button(action: { m.answer(.yes) }) {
            Text(m.words.yes).font(.system(size: 12.5, weight: .bold)).foregroundColor(.white)
              .frame(maxWidth: .infinity).frame(height: 28).background(Capsule().fill(purple))
              .shadow(color: purple.opacity(0.6), radius: 6)
          }
          .buttonStyle(.plain)
        }
      }
      .padding(.horizontal, 14).padding(.vertical, 12)
      .frame(width: c.cardSize.width, height: c.cardSize.height)
      .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Color.black))
      .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(Color.white.opacity(0.12), lineWidth: 0.8))
      .shadow(color: .black.opacity(0.45), radius: 14, y: 6)
      .scaleEffect(m.shown ? 1 : CGFloat(mo.startScale), anchor: .top)
      .offset(y: m.shown ? 0 : CGFloat(mo.drop))
      .opacity(m.shown ? 1 : 0)
      .padding(.top, c.cardMargin)
    }
    .frame(width: c.cardSize.width + c.cardMargin * 2, height: c.cardSize.height + c.cardMargin * 2)
    .environment(\.colorScheme, .dark)
  }
}

final class DndAskCard {
  private var win: IslandPanel?
  private let m = DndAskModel()
  private(set) var isOpen = false
  private var closing = false
  private var work: [DispatchWorkItem] = []
  private var check: Timer?
  private var monitors: [Any] = []
  private var done: (IslandDndMoonCore.Answer) -> Void = { _ in }

  private func ensure() -> IslandPanel {
    if let w = win { return w }
    let p = IslandPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = false
    p.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 3)   // just above the island
    p.hidesOnDeactivate = false; p.isReleasedWhenClosed = false
    p.collectionBehavior = IslandPlace.spaces
    p.setAccessibilityLabel("Do Not Disturb on your island")
    p.contentView = IslandHost(rootView: DndAskView(m: m))
    win = p
    return p
  }
  private func after(_ s: Double, _ f: @escaping () -> Void) {
    let w = DispatchWorkItem(block: f); work.append(w)
    DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w)
  }

  func open(_ words: IslandDndMoonCore.In, under shape: NSRect, answer: @escaping (IslandDndMoonCore.Answer) -> Void) {
    let screen = NSScreen.screens.first { $0.frame.intersects(shape) }?.frame ?? NSScreen.main?.frame ?? shape
    let w = ensure()
    done = answer
    isOpen = true; closing = false
    m.reduce = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    m.words = words; m.shown = false
    m.answer = { [weak self] a in self?.close(a) }
    w.setFrame(IslandDndMoonCore.cardFrame(island: shape, screen: screen), display: true)
    w.ignoresMouseEvents = false
    w.orderFrontRegardless()
    let mo = IslandDndMoonCore.motion(reduce: m.reduce)
    DispatchQueue.main.async { [weak self] in
      withAnimation(self?.m.reduce == true ? .easeOut(duration: mo.inDur) : .spring(response: mo.inDur, dampingFraction: 0.68)) { self?.m.shown = true }
    }
    after(IslandDndMoonCore.askShowFor) { [weak self] in self?.close(.closed) }
    // While open only: close at once for 1Password or Signal in front, a lock, or the island leaving the screen.
    let t = Timer(timeInterval: 1, repeats: true) { [weak self] _ in
      guard let self, self.isOpen, !self.closing else { return }
      if IslandDndMoonCore.mustClose(protectedFront: Protected.front, locked: MacState.locked(), islandOnScreen: Island.shared.shapeOnScreen() != nil, dndOn: DND.shared.active) {
        self.close(.closed)
      }
    }
    RunLoop.main.add(t, forMode: .common); check = t
    // Esc closes it, only from Master's own windows (a local monitor: it never sees keys typed in other apps).
    if let l = NSEvent.addLocalMonitorForEvents(matching: [.keyDown], handler: { [weak self] e in
      guard !Protected.front else { return e }   // Master 1.88: 1Password or Signal in front: passed on, never read
      if e.keyCode == 53, self?.isOpen == true { self?.close(.closed) }
      return e
    }) { monitors.append(l) }
  }

  /// Answered or closed: the answer goes to the page, the card goes back up into the island and the window is ordered out.
  func close(_ a: IslandDndMoonCore.Answer) {
    guard isOpen, !closing else { return }
    closing = true
    work.forEach { $0.cancel() }; work = []
    check?.invalidate(); check = nil
    monitors.forEach { NSEvent.removeMonitor($0) }; monitors = []
    done(a)
    win?.ignoresMouseEvents = true
    let mo = IslandDndMoonCore.motion(reduce: m.reduce)
    withAnimation(.easeIn(duration: mo.outDur)) { m.shown = false }
    DispatchQueue.main.asyncAfter(deadline: .now() + mo.outDur + 0.05) { [weak self] in
      guard let self else { return }
      self.win?.orderOut(nil)
      self.isOpen = false; self.closing = false
    }
  }
}
