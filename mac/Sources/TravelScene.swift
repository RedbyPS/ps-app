import AppKit
import SwiftUI

// Travel mode's two scenes (Master 1.80, the developer 1 Dec 2026; the rules are TravelCore.swift, the switch is Travel.swift):
//  1. In the middle of the screen: a plane lifts off and flies off the screen with its contrails, then "Travel mode
//     activated" comes up letter by letter out of a soft blur, with a ring of light and a shimmer across the words.
//  2. Then the Dynamic Island: a black capsule grows out of the island, a shield locks, and "Maximum security mode has
//     been engaged" writes itself in; it holds, then goes back into the island.
// Rich sounds with both (TravelCore.tones). Reduced motion: the same words and sounds, only fades.
//
// Windows: each scene is its own borderless, non activating panel that ignores the mouse and never becomes key (so it
// never takes focus from anything, 1Password and Signal included). It is ordered out the moment its scene ends (at most a
// few seconds): never an invisible window left on screen (ScreenGuard.swift, Mission Control). The island card waits its
// turn in the island queue (IslandQueue.swift) like every other card. Island.swift is not changed: the card only reads
// where the island is (Island.timerAnchor). Test copies never show either scene.
final class TravelScene {
  static let shared = TravelScene()
  private var center: NSPanel?
  private var island: NSPanel?
  private var calm: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
  private var runId = 0

  func activate(volume: Double) {
    guard !IS_TEST_COPY else { masterLog("travel: test copy, scenes skipped"); return }
    runId += 1
    let id = runId
    let calm = self.calm
    let screen = TravelScene.mouseScreen()
    close(center); center = nil
    let p = TravelScene.panel(frame: screen.frame, level: NSWindow.Level(rawValue: NSWindow.Level.statusBar.rawValue + 2))
    p.contentView = NSHostingView(rootView: TravelCenterView(start: Date(), calm: calm, size: screen.frame.size))
    p.orderFrontRegardless()
    center = p
    let play = { (n: String) in if volume > 0 { Travel.shared.play(n) } }
    if calm { play("travel-activated") } else {
      play("travel-takeoff")
      DispatchQueue.main.asyncAfter(deadline: .now() + 1.45) { if self.runId == id { play("travel-activated") } }
    }
    let total = calm ? TravelCore.sceneSecondsCalm : TravelCore.sceneSeconds
    DispatchQueue.main.asyncAfter(deadline: .now() + total) { [weak self] in
      guard let self, self.runId == id else { return }
      self.close(self.center); self.center = nil
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + (calm ? 1.2 : TravelCore.islandAfter)) { [weak self] in
      guard let self, self.runId == id else { return }
      IslandQueue.shared.enqueue(id: "travel:island", kind: "travel", priority: .high, ttl: 30,
                                 show: { [weak self] in self?.showIsland(id: id, play: play) },
                                 visible: { [weak self] in self?.island?.isVisible ?? false })
    }
  }

  private func showIsland(id: Int, play: @escaping (String) -> Void) {
    guard runId == id, !Protected.front else { IslandQueue.shared.finish("travel:island"); return }
    let calm = self.calm
    let a = Island.shared.timerAnchor()
    let scr = a?.screen ?? TravelScene.mouseScreen().frame
    let w = min(TravelIslandView.width, scr.width - 40)
    let from = a?.shape.size ?? CGSize(width: 36, height: 12)
    let winW = w + 40, winH = TravelIslandView.height + 40
    let top = a.map { $0.shape.maxY } ?? (scr.maxY - (NSScreen.main.map { $0.frame.maxY - $0.visibleFrame.maxY } ?? 24) - 6)
    let midX = a?.shape.midX ?? scr.midX
    var frame = NSRect(x: midX - winW / 2, y: top - winH, width: winW, height: winH)
    frame.origin.x = min(max(frame.minX, scr.minX), scr.maxX - winW)
    let level = a.map { NSWindow.Level(rawValue: $0.panel.level.rawValue + 1) } ?? NSWindow.Level(rawValue: NSWindow.Level.statusBar.rawValue + 1)
    close(island)
    let p = TravelScene.panel(frame: frame, level: level)
    p.contentView = NSHostingView(rootView: TravelIslandView(start: Date(), calm: calm, from: from, width: w))
    p.orderFrontRegardless()
    island = p
    play("travel-island")
    let total = TravelCore.islandHold + (calm ? 0.4 : 0.6)
    DispatchQueue.main.asyncAfter(deadline: .now() + total) { [weak self] in
      guard let self else { return }
      if self.island === p { self.close(p); self.island = nil }
      IslandQueue.shared.finish("travel:island")
    }
  }

  private func close(_ p: NSPanel?) {
    guard let p else { return }
    p.orderOut(nil)
    p.contentView = nil
  }

  static func mouseScreen() -> NSScreen {
    let m = NSEvent.mouseLocation
    return NSScreen.screens.first { NSMouseInRect(m, $0.frame, false) } ?? NSScreen.main ?? NSScreen.screens[0]
  }

  static func panel(frame: NSRect, level: NSWindow.Level) -> NSPanel {
    let p = TravelPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.level = level
    p.isOpaque = false
    p.backgroundColor = .clear
    p.hasShadow = false
    p.ignoresMouseEvents = true
    p.hidesOnDeactivate = false
    p.isReleasedWhenClosed = false
    p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient, .ignoresCycle]
    return p
  }
}

/// Never key, never main: it only shows.
final class TravelPanel: NSPanel {
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }
}

// ---------- easing ----------
private func clamp01(_ x: Double) -> Double { min(max(x, 0), 1) }
private func easeOut(_ x: Double) -> Double { 1 - pow(1 - clamp01(x), 3) }
private func easeIn(_ x: Double) -> Double { let c = clamp01(x); return c * c * c }
private func easeInOut(_ x: Double) -> Double { let c = clamp01(x); return c < 0.5 ? 4 * c * c * c : 1 - pow(-2 * c + 2, 3) / 2 }
/// A little overshoot as it settles.
private func easeBack(_ x: Double) -> Double { let c = clamp01(x) - 1, s = 1.6; return 1 + (s + 1) * c * c * c + s * c * c }
private func span(_ t: Double, _ a: Double, _ b: Double) -> Double { clamp01((t - a) / (b - a)) }

// ---------- 1. the middle of the screen ----------
struct TravelCenterView: View {
  let start: Date
  let calm: Bool
  let size: CGSize

  var body: some View {
    TimelineView(.animation) { tl in
      let t = tl.date.timeIntervalSince(start)
      ZStack {
        backdrop(t)
        if calm { calmPlane(t) } else { contrails(t); plane(t); ring(t) }
        words(t)
      }
      .frame(width: size.width, height: size.height)
    }
    .environment(\.colorScheme, .dark)
  }

  /// A soft dark glow behind the scene, so the white reads on any background.
  private func backdrop(_ t: Double) -> some View {
    let end = calm ? TravelCore.sceneSecondsCalm : TravelCore.sceneSeconds
    let o = min(span(t, 0, 0.35), 1 - span(t, end - 0.55, end - 0.05)) * 0.55
    return RadialGradient(colors: [Color.black.opacity(o), Color.black.opacity(o * 0.35), .clear], center: .center, startRadius: 0, endRadius: max(size.width, size.height) * 0.55)
  }

  // The flight: from the middle, along a curve, off the top right of the screen, getting bigger as it climbs past.
  private func point(_ u: Double) -> CGPoint {
    let c = CGPoint(x: size.width / 2, y: size.height / 2 + 40)
    let p1 = CGPoint(x: c.x + size.width * 0.18, y: c.y + 30)
    let p2 = CGPoint(x: size.width + 260, y: -260)
    let a = 1 - u
    return CGPoint(x: a * a * c.x + 2 * a * u * p1.x + u * u * p2.x, y: a * a * c.y + 2 * a * u * p1.y + u * u * p2.y)
  }
  private func flight(_ t: Double) -> Double { easeIn(span(t, 0.35, 1.55)) }
  private func plane(_ t: Double) -> some View {
    let u = flight(t)
    let p = point(u), q = point(min(1, u + 0.01))
    let heading = atan2(q.y - p.y, q.x - p.x)
    let appear = easeBack(span(t, 0, 0.4))
    let scale = 0.55 + 0.45 * appear + 0.9 * u
    return Image(systemName: "airplane")
      .font(.system(size: 92, weight: .bold))
      .foregroundStyle(.white)
      .shadow(color: .white.opacity(0.55), radius: 18)
      .shadow(color: Color(red: 0.55, green: 0.75, blue: 1).opacity(0.5), radius: 34)
      .rotationEffect(.radians(u < 0.002 ? -0.12 * appear : heading))
      .scaleEffect(scale)
      .opacity(span(t, 0, 0.2))
      .position(p)
  }
  /// Two fading white lines behind the plane.
  private func contrails(_ t: Double) -> some View {
    let u = flight(t)
    let fade = 1 - span(t, 1.6, 2.6)
    return Canvas { ctx, _ in
      guard u > 0.01, fade > 0 else { return }
      for side in [-1.0, 1.0] {
        var path = Path()
        let steps = 24
        for k in 0...steps {
          let v = max(0, u - Double(k) * 0.012)
          let p = point(v), q = point(min(1, v + 0.01))
          let ang = atan2(q.y - p.y, q.x - p.x) + .pi / 2
          let off = side * (10 + 18 * v)
          let pt = CGPoint(x: p.x + cos(ang) * off, y: p.y + sin(ang) * off)
          if k == 0 { path.move(to: pt) } else { path.addLine(to: pt) }
        }
        ctx.stroke(path, with: .linearGradient(Gradient(colors: [.white.opacity(0.75 * fade), .white.opacity(0)]),
                                               startPoint: point(u), endPoint: point(max(0, u - 0.3))),
                   style: StrokeStyle(lineWidth: 3 + 4 * u, lineCap: .round, lineJoin: .round))
      }
    }
  }
  /// A ring of light as the words land.
  private func ring(_ t: Double) -> some View {
    let r = span(t, 1.55, 2.5)
    return Circle()
      .stroke(Color.white.opacity(0.45 * (1 - r)), lineWidth: 2.5)
      .frame(width: 120 + 520 * easeOut(r), height: 120 + 520 * easeOut(r))
      .position(x: size.width / 2, y: size.height / 2)
      .opacity(r > 0 && r < 1 ? 1 : 0)
  }
  private func calmPlane(_ t: Double) -> some View {
    Image(systemName: "airplane")
      .font(.system(size: 80, weight: .bold))
      .foregroundStyle(.white)
      .shadow(color: .white.opacity(0.4), radius: 14)
      .opacity(min(span(t, 0, 0.3), 1 - span(t, 0.6, 0.9)))
      .position(x: size.width / 2, y: size.height / 2 - 70)
  }
  /// "Travel mode activated", letter by letter out of a blur, then a light passing across it.
  private func words(_ t: Double) -> some View {
    let text = Array(TravelCore.activatedWords)
    let t0 = calm ? 0.5 : 1.45
    let end = calm ? TravelCore.sceneSecondsCalm : TravelCore.sceneSeconds
    let out = span(t, end - 0.6, end - 0.1)
    return HStack(spacing: 0) {
      ForEach(Array(text.enumerated()), id: \.offset) { i, ch in
        let k = calm ? span(t, t0, t0 + 0.4) : easeOut(span(t, t0 + Double(i) * 0.032, t0 + Double(i) * 0.032 + 0.55))
        Text(String(ch))
          .font(.system(size: 56, weight: .heavy, design: .rounded))
          .foregroundStyle(.white)
          .opacity(k)
          .blur(radius: calm ? 0 : (1 - k) * 12)
          .offset(y: calm ? 0 : (1 - k) * 26)
          .scaleEffect(calm ? 1 : 1.25 - 0.25 * k)
      }
    }
    .overlay(shimmer(t, from: t0 + 0.75).mask(
      HStack(spacing: 0) { ForEach(Array(text.enumerated()), id: \.offset) { _, ch in Text(String(ch)).font(.system(size: 56, weight: .heavy, design: .rounded)) } }
    ))
    .shadow(color: .black.opacity(0.5), radius: 16)
    .shadow(color: Color(red: 0.55, green: 0.75, blue: 1).opacity(0.35), radius: 30)
    .opacity(1 - out)
    .scaleEffect(calm ? 1 : 1 + 0.06 * easeIn(out))
    .position(x: size.width / 2, y: size.height / 2 + 40)
  }
  private func shimmer(_ t: Double, from: Double) -> some View {
    let s = calm ? 0 : easeInOut(span(t, from, from + 0.9))
    return GeometryReader { g in
      LinearGradient(colors: [.clear, Color.white.opacity(0.9), .clear], startPoint: .leading, endPoint: .trailing)
        .frame(width: g.size.width * 0.35)
        .offset(x: -g.size.width * 0.4 + g.size.width * 1.45 * s)
        .opacity(s > 0 && s < 1 ? 1 : 0)
    }
  }
}

// ---------- 2. the island ----------
struct TravelIslandView: View {
  static let width: CGFloat = 430, height: CGFloat = 56
  let start: Date
  let calm: Bool
  let from: CGSize
  let width: CGFloat

  var body: some View {
    TimelineView(.animation) { tl in
      let t = tl.date.timeIntervalSince(start)
      let hold = TravelCore.islandHold
      let grow = calm ? span(t, 0, 0.25) : easeBack(span(t, 0, 0.5))
      let shrink = calm ? span(t, hold, hold + 0.35) : easeInOut(span(t, hold, hold + 0.5))
      let k = grow * (1 - shrink)
      let w = from.width + (width - from.width) * k
      let h = from.height + (TravelIslandView.height - from.height) * k
      let content = calm ? min(span(t, 0.15, 0.4), 1 - span(t, hold - 0.2, hold)) : min(span(t, 0.3, 0.6), 1 - span(t, hold - 0.3, hold))
      ZStack {
        RoundedRectangle(cornerRadius: h / 2, style: .continuous)
          .fill(Color.black)
          .overlay(RoundedRectangle(cornerRadius: h / 2, style: .continuous).stroke(Color.white.opacity(0.10 * k), lineWidth: 0.8))
          .shadow(color: Color(red: 0.3, green: 0.9, blue: 0.6).opacity(0.35 * k * pulse(t)), radius: 18)
          .frame(width: max(w, 1), height: max(h, 1))
        HStack(spacing: 12) {
          shield(t)
          letters(t)
          Spacer(minLength: 0)
        }
        .padding(.horizontal, 16)
        .frame(width: max(w, 1), height: max(h, 1))
        .clipShape(RoundedRectangle(cornerRadius: h / 2, style: .continuous))
        .opacity(content)
      }
      .frame(width: width + 40, height: TravelIslandView.height + 40, alignment: .top)
    }
    .environment(\.colorScheme, .dark)
  }
  private func pulse(_ t: Double) -> Double { calm ? 0.6 : 0.6 + 0.4 * sin(t * 4) }
  /// A shield that locks: it springs in, its lock drops into place, a green ring goes out from it.
  private func shield(_ t: Double) -> some View {
    let s = calm ? 1 : easeBack(span(t, 0.35, 0.75))
    let r = span(t, 0.55, 1.4)
    return ZStack {
      Circle().stroke(Color(red: 0.3, green: 0.9, blue: 0.6).opacity(calm ? 0 : 0.6 * (1 - r)), lineWidth: 1.5)
        .frame(width: 26 + 30 * easeOut(r), height: 26 + 30 * easeOut(r))
      Image(systemName: "lock.shield.fill")
        .font(.system(size: 22, weight: .semibold))
        .foregroundStyle(Color(red: 0.36, green: 0.95, blue: 0.62), .white)
        .scaleEffect(s)
        .offset(y: calm ? 0 : -6 * (1 - easeOut(span(t, 0.45, 0.7))))
    }
    .frame(width: 30, height: 30)
  }
  /// "Maximum security mode has been engaged", written in a letter at a time.
  private func letters(_ t: Double) -> some View {
    let text = Array(TravelCore.islandWords)
    return HStack(spacing: 0) {
      ForEach(Array(text.enumerated()), id: \.offset) { i, ch in
        let k = calm ? span(t, 0.2, 0.5) : easeOut(span(t, 0.55 + Double(i) * 0.018, 0.55 + Double(i) * 0.018 + 0.3))
        Text(String(ch))
          .font(.system(size: 14.5, weight: .semibold, design: .rounded))
          .foregroundStyle(.white)
          .opacity(k)
          .blur(radius: calm ? 0 : (1 - k) * 4)
          .offset(x: calm ? 0 : (1 - k) * 6)
      }
    }
    .lineLimit(1)
    .fixedSize()
  }
}
