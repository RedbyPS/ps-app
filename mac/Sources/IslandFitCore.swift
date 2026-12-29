import CoreGraphics

// Master 1.88 islandfit: how tall the open Dynamic Island is. Plain numbers, no windows and no screens, so
// tests/island-fit-test.swift checks every rule on any Mac without putting anything on the developer's screen.
//
// The developer, 11 Dec 2026 (Master 1.87, his live Mac): the open island with the mail count, a timer, four tasks and an ongoing
// meeting was cut through the middle of the meeting row. The cause: the island's window is a fixed size
// (IslandPlace.panelH, 270 points until 1.87), and the open island's height (IslandModel.expandedH) only ever grew as
// rows were added (the meeting row in 1.66, the timers line in 1.74, the clock row in 1.80) with nothing capping it.
// From about 270 points down the window's own edge cut the island straight across, wherever a row happened to be.
//
// Now the open island:
//  1. is exactly as tall as what it shows (the same gaps as before), when that fits;
//  2. when it does not, first closes up the gaps between rows (down to tightGap) and its padding;
//  3. when even that does not fit, shows as many whole rows as fit and scrolls the rest inside the island, with a soft
//     fade at the edge that has more to see (never a row cut by the island's edge at rest: Gate 2 round 2 finding 11,
//     at rest a row either edge would cut is hidden whole, so both edges of what shows fall between rows; `band`).
// What fits ("room") is measured from the island's fixed edge (its top, or its bottom when a moved island opens
// upwards) to the window's edge and to the screen's safe edge: above the Dock (the visible frame) at the bottom, below
// the menu bar or the camera notch at the top, each with a small margin.

enum IslandFitCore {
  /// The open island's gaps and padding as they always were (the list's padding: 10 on top, 16 below, which is the
  /// 18 + 8 per row the open island has been sized by since V1.44).
  static let gap: CGFloat = 8, padTop: CGFloat = 10, padBottom: CGFloat = 16
  /// Closed up: the least gap between rows and the least padding.
  static let tightGap: CGFloat = 3, tightPadTop: CGFloat = 8, tightPadBottom: CGFloat = 10
  /// The soft edge while it scrolls, and the least gap to the Dock or the menu bar.
  static let fade: CGFloat = 16, screenMargin: CGFloat = 8

  struct Fit: Equatable {
    /// The open island's list: its height on screen (the shape gets this; around the notch the notch is added above it).
    var height: CGFloat
    var gap: CGFloat
    var padTop: CGFloat
    var padBottom: CGFloat
    /// Taller than the room even closed up: it scrolls inside the island.
    var scroll: Bool
    /// The whole list's height at this gap (scrolling: taller than `height`).
    var content: CGFloat
    /// Scrolling: where the list may come to rest (IslandFitCore.stops). Not scrolling: only the top.
    var stops: [CGFloat] = [0]
    /// Scrolling: each row's place down the list (points from the list's top), for what shows at rest (`band`).
    var spans: [Span] = []
  }
  struct Span: Equatable { var top: CGFloat; var bottom: CGFloat }

  /// A list's height: its rows (each one's own height) with `gap` between them, and its padding.
  static func listH(_ rows: [CGFloat], gap: CGFloat, top: CGFloat, bottom: CGFloat) -> CGFloat {
    top + rows.reduce(0, +) + gap * CGFloat(max(0, rows.count - 1)) + bottom
  }

  /// How the open island shows these rows in `room` points.
  static func fit(_ rows: [CGFloat], room: CGFloat) -> Fit {
    let full = listH(rows, gap: gap, top: padTop, bottom: padBottom)
    if full <= room + 0.5 { return Fit(height: full, gap: gap, padTop: padTop, padBottom: padBottom, scroll: false, content: full) }
    // Closed up: the gaps shrink only as far as needed (whole points), with the tighter padding.
    let sum = rows.reduce(0, +), n = CGFloat(max(0, rows.count - 1))
    let pads = tightPadTop + tightPadBottom
    var g = tightGap
    if n > 0 { g = min(gap, max(tightGap, ((room - pads - sum) / n).rounded(.down))) }
    let tight = listH(rows, gap: g, top: tightPadTop, bottom: tightPadBottom)
    if tight <= room + 0.5 { return Fit(height: tight, gap: g, padTop: tightPadTop, padBottom: tightPadBottom, scroll: false, content: tight) }
    // Scrolls: the island shows as many whole rows as fit (always the first), so at rest no row is cut by its edge.
    var h = tightPadTop, shown = 0
    for r in rows {
      let next = h + (shown > 0 ? tightGap : 0) + r
      if shown > 0 && next + tightPadBottom > room + 0.5 { break }
      h = next; shown += 1
    }
    // Round 2 finding 11: tall enough to show any one row whole at rest, as far as the room allows.
    let tallest = tightPadTop + (rows.max() ?? 0) + tightPadBottom
    let height = max(h + tightPadBottom, min(tallest, room))
    var f = Fit(height: height, gap: tightGap, padTop: tightPadTop, padBottom: tightPadBottom, scroll: true, content: tight)
    f.stops = stops(rows, f)
    f.spans = spans(rows, f)
    return f
  }

  /// Each row's top and bottom down the list at this fit's gap and padding (as the island lays the list out).
  static func spans(_ rows: [CGFloat], _ f: Fit) -> [Span] {
    var out: [Span] = [], y = f.padTop
    for (i, r) in rows.enumerated() {
      if i > 0 { y += f.gap }
      out.append(Span(top: y, bottom: y + r)); y += r
    }
    return out
  }

  /// Gate 2 round 2 finding 11: what a scrolled island shows at rest at `offset`, in points down from its top edge
  /// (0...height). The island's height is fixed while it scrolls and the rows are uneven, so at most resting places one
  /// edge or the other falls inside a row: that row is hidden whole (the band ends at its edge), and every row that shows
  /// is whole at both edges. A row too tall to show whole with the padding (a room smaller than the row) is never hidden:
  /// it could never show otherwise.
  static func band(offset: CGFloat, fit f: Fit) -> (top: CGFloat, bottom: CGFloat) {
    guard f.scroll else { return (0, f.height) }
    var top: CGFloat = 0, bottom = f.height
    for s in f.spans where s.bottom - s.top <= f.height - f.padTop - f.padBottom + 0.01 {
      let a = s.top - offset, z = s.bottom - offset
      if a < -0.01 && z > 0.01 { top = max(top, min(f.height, z)) }                        // cut by the top edge
      if a < f.height - 0.01 && z > f.height + 0.01 { bottom = min(bottom, max(0, a)) }   // cut by the bottom edge
    }
    return (top, max(top, bottom))
  }

  /// Gate 2 (Astra 14): where a scrolled list comes to rest, in points down the list. At each stop a row starts exactly
  /// `padTop` below the island's top edge, as the first row does before any scroll (the row above shows at most its last
  /// `padTop - gap` points, under the top fade), and the last stop is the list's end (the last row whole, `padBottom` above
  /// the bottom edge). Each row is its own height, so the stops are as uneven as the rows. Ascending, first 0.
  static func stops(_ rows: [CGFloat], _ f: Fit) -> [CGFloat] {
    let end = max(0, f.content - f.height)
    var s: [CGFloat] = [], y = f.padTop
    for (i, r) in rows.enumerated() {
      if i > 0 { y += f.gap }
      if y - f.padTop < end - 0.5 { s.append(y - f.padTop) }
      y += r
    }
    if s.isEmpty || end > s[s.count - 1] + 0.5 { s.append(end) }
    return s
  }

  /// Where the list settles after a scroll that left it at `offset`, having started at rest at `from`: on the stop there
  /// (within half a point), else on the next stop the way it moved (down: the next below, up: the next above), so one
  /// notch of a mouse wheel always moves a whole row and never springs back. Past either end (macOS's rubber band) it
  /// settles on that end. `end` is the list's real end in the window when known (it never rests past it).
  static func rest(_ offset: CGFloat, from: CGFloat, stops: [CGFloat], end: CGFloat? = nil) -> CGFloat {
    var s = stops.isEmpty ? [0] : stops
    if let end { s = s.filter { $0 < end - 0.5 }; s.append(max(0, end)) }
    let lo = s[0], hi = s[s.count - 1]
    let o = min(max(offset, lo), hi)
    if let near = s.first(where: { abs($0 - o) <= 0.5 }) { return near }
    if o > from { return s.first(where: { $0 > o }) ?? hi }
    return s.last(where: { $0 < o }) ?? lo
  }

  /// The room for the open island from its fixed edge, in the window's points (top left origin, as SwiftUI draws):
  /// down from `edge` to the window's foot and the screen's safe foot, or (`up`, a moved island in the lower half) up
  /// from it to the window's top and the safe top. Screen numbers are Cocoa's (bottom left origin): `panelTop` is the
  /// window's top edge on screen, `safeTop` the lowest the menu bar or notch reaches less the margin, `safeBottom` the
  /// top of the Dock (the visible frame's bottom) plus the margin.
  static func room(edge: CGFloat, up: Bool, panelH: CGFloat, panelTop: CGFloat, safeTop: CGFloat, safeBottom: CGFloat) -> CGFloat {
    if up {
      let limit = max(0, panelTop - safeTop)
      return max(0, edge - limit)
    }
    let limit = min(panelH, panelTop - safeBottom)
    return max(0, limit - edge)
  }

  /// The safe band on a screen (Cocoa points): below the menu bar or the camera notch, above the Dock.
  static func safeBand(frameMaxY: CGFloat, top: CGFloat, visibleMinY: CGFloat) -> (top: CGFloat, bottom: CGFloat) {
    (frameMaxY - top - screenMargin, visibleMinY + screenMargin)
  }

  /// How strong each soft edge is (0 none, 1 full) for a scroll at `offset` points down a `content` tall list shown in
  /// `view` points: the top fades in as soon as anything has scrolled under it, the bottom while more is below.
  static func fades(offset: CGFloat, content: CGFloat, view: CGFloat) -> (top: CGFloat, bottom: CGFloat) {
    let down = max(0, offset), left = max(0, content - view - down)
    return (min(1, down / fade), min(1, left / fade))
  }
}
