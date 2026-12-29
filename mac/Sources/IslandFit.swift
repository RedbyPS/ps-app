import AppKit
import SwiftUI

/// The open island's list when it is taller than the room even closed up (Master 1.88 islandfit, IslandFitCore.fit): it
/// scrolls inside the island, with a soft fade at each edge that has more to see (IslandFitCore.fades). At rest the
/// island ends on a whole row, so nothing is cut through its middle; the fade below says there is more. After a scroll it
/// settles on a row boundary (IslandFitSettle, IslandFitCore.rest), never at whatever offset the swipe stopped. Gate 2
/// round 2 finding 11: at rest a row cut by either edge is hidden whole (IslandFitCore.band), so only whole rows show;
/// while the list moves every row shows.
struct IslandFitScroll<Content: View>: View {
  let fit: IslandFitCore.Fit
  @ViewBuilder let content: () -> Content
  /// How far it has scrolled (no @State: built without SwiftUI's macros). Its own object, never the island's model, so a
  /// scroll redraws only this list and never re-places the island or its cards.
  @ObservedObject var at = IslandFitScrolled.shared

  var body: some View {
    let f = IslandFitCore.fades(offset: at.offset, content: fit.content, view: fit.height)
    let b = at.resting ? IslandFitCore.band(offset: at.offset, fit: fit) : (top: 0, bottom: fit.height)
    ScrollView(.vertical, showsIndicators: true) {
      content()
        .background(GeometryReader { g in
          Color.clear.preference(key: IslandFitOffset.self, value: -g.frame(in: .named(islandFitSpace)).minY)
        })
        .background(IslandFitSettle(stops: fit.stops))
    }
    .coordinateSpace(name: islandFitSpace)
    .onPreferenceChange(IslandFitOffset.self) { v in if abs(at.offset - v) > 0.25 { at.offset = v } }
    .frame(height: fit.height)
    .mask(IslandFitMask(top: f.top, bottom: f.bottom))
    .mask(IslandFitBand(top: b.top, bottom: max(0, fit.height - b.bottom)).animation(.easeOut(duration: IslandFitSettleView.glide), value: [b.top, b.bottom]))
  }
}

/// Round 2 finding 11: hides `top` points at the island's top edge and `bottom` points at its bottom edge (rows an edge
/// would cut at rest), opaque between.
struct IslandFitBand: View {
  var top: CGFloat
  var bottom: CGFloat
  var body: some View {
    VStack(spacing: 0) {
      Color.clear.frame(height: top)
      Color.black
      Color.clear.frame(height: bottom)
    }
  }
}

private let islandFitSpace = "islandFitScroll"

/// Gate 2 (Astra 14): settles the open list on a row boundary after a scroll (IslandFitCore.stops and rest). A plain
/// AppKit view inside the list, so it works from macOS 13: it finds the list's NSScrollView and, when a trackpad swipe
/// ends (after its momentum and any rubber band) or a mouse wheel has been still for a moment, glides the list to the
/// next row boundary the way it moved. It only listens; it draws nothing and takes no clicks.
struct IslandFitSettle: NSViewRepresentable {
  let stops: [CGFloat]
  func makeNSView(context: Context) -> IslandFitSettleView { let v = IslandFitSettleView(); v.stops = stops; return v }
  func updateNSView(_ v: IslandFitSettleView, context: Context) { v.stops = stops }
}

final class IslandFitSettleView: NSView {
  var stops: [CGFloat] = [0]
  private weak var sv: NSScrollView?
  /// Where the list last rested (the scroll's direction is measured from it), a swipe in progress, and our own glide.
  private var from: CGFloat = 0, live = false, gliding = false
  private var wait: DispatchWorkItem?, timer: Timer?
  /// How long a mouse wheel must be still before the list settles, and how long the glide takes.
  static let still: TimeInterval = 0.18, glide: TimeInterval = 0.16

  override func hitTest(_ point: NSPoint) -> NSView? { nil }
  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    attach(window != nil ? enclosingScrollView : nil)
  }
  /// Listens to `s`, the list's scroll view (nil: stops listening). tests/island-fit-settle-test.swift calls it on a scroll
  /// view with no window.
  func attach(_ s: NSScrollView?) {
    NotificationCenter.default.removeObserver(self)
    wait?.cancel(); wait = nil; timer?.invalidate(); timer = nil
    sv = s; live = false; gliding = false
    guard let s else { return }
    from = offset(s); resting(true)
    let nc = NotificationCenter.default
    nc.addObserver(self, selector: #selector(began), name: NSScrollView.willStartLiveScrollNotification, object: s)
    nc.addObserver(self, selector: #selector(ended), name: NSScrollView.didEndLiveScrollNotification, object: s)
    s.contentView.postsBoundsChangedNotifications = true
    nc.addObserver(self, selector: #selector(moved), name: NSView.boundsDidChangeNotification, object: s.contentView)
  }
  deinit { NotificationCenter.default.removeObserver(self); wait?.cancel(); timer?.invalidate() }

  /// Points down the list (the clip view is flipped, as SwiftUI's list is), and the list's real end in the window.
  private func offset(_ s: NSScrollView) -> CGFloat { s.contentView.bounds.origin.y + s.contentInsets.top }
  private func end(_ s: NSScrollView) -> CGFloat? {
    guard let doc = s.documentView else { return nil }
    let shown = s.contentView.bounds.height - s.contentInsets.top - s.contentInsets.bottom
    return max(0, doc.frame.height - shown)
  }

  @objc private func began() { live = true; gliding = false; wait?.cancel(); wait = nil; timer?.invalidate(); timer = nil; resting(false) }
  @objc private func ended() { live = false; settle() }
  /// A mouse wheel (or anything else that moves the list outside a swipe): settle once it has been still a moment.
  @objc private func moved() {
    guard !live, !gliding else { return }
    if let s = sv, abs(offset(s) - from) > 0.5 { resting(false) }
    wait?.cancel()
    let w = DispatchWorkItem { [weak self] in self?.settle() }
    wait = w
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.still, execute: w)
  }

  private func settle() {
    wait?.cancel(); wait = nil
    guard let s = sv, !live else { return }
    let o = offset(s)
    let to = IslandFitCore.rest(o, from: from, stops: stops, end: end(s))
    from = to
    guard abs(to - o) > 0.5 else { resting(true); return }
    glide(s, to: NSPoint(x: s.contentView.bounds.origin.x, y: to - s.contentInsets.top))
  }
  /// Round 2 finding 11: the list is at rest (only whole rows show) or moving (every row shows).
  private func resting(_ on: Bool) { if IslandFitScrolled.shared.resting != on { IslandFitScrolled.shared.resting = on } }

  /// The glide: an ease out over `glide` seconds, its own short timer (any run loop mode, so it also runs while a menu
  /// tracks), each step one bounds change. A new swipe stops it where it is; it always ends exactly on the boundary.
  private func glide(_ s: NSScrollView, to at: NSPoint) {
    timer?.invalidate()
    gliding = true
    let start = s.contentView.bounds.origin, t0 = CACurrentMediaTime()
    let t = Timer(timeInterval: 1.0 / 60, repeats: true) { [weak self, weak s] t in
      guard let self, let s, !self.live else { t.invalidate(); self?.gliding = false; return }
      let p = min(1, (CACurrentMediaTime() - t0) / Self.glide), e = 1 - pow(1 - p, 3)
      s.contentView.setBoundsOrigin(p >= 1 ? at : NSPoint(x: at.x, y: start.y + (at.y - start.y) * e))
      s.reflectScrolledClipView(s.contentView)
      if p >= 1 { t.invalidate(); self.timer = nil; self.gliding = false; self.resting(true) }
    }
    RunLoop.main.add(t, forMode: .common)
    timer = t
  }
}

/// The open list's scroll (one island, one list).
final class IslandFitScrolled: ObservableObject {
  static let shared = IslandFitScrolled()
  @Published var offset: CGFloat = 0
  /// Round 2 finding 11: the list is at rest (IslandFitSettleView): rows an edge would cut are hidden whole.
  @Published var resting = true
}

/// How far the list has scrolled down (points).
struct IslandFitOffset: PreferenceKey {
  static var defaultValue: CGFloat = 0
  static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}

/// Opaque in the middle, a soft edge (IslandFitCore.fade points) at the top and the bottom as strong as `top`/`bottom`.
struct IslandFitMask: View {
  var top: CGFloat
  var bottom: CGFloat
  var body: some View {
    VStack(spacing: 0) {
      LinearGradient(colors: [.black.opacity(1 - top), .black], startPoint: .top, endPoint: .bottom).frame(height: IslandFitCore.fade)
      Color.black
      LinearGradient(colors: [.black, .black.opacity(1 - bottom)], startPoint: .top, endPoint: .bottom).frame(height: IslandFitCore.fade)
    }
  }
}
