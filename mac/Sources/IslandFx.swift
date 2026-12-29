import SwiftUI
import AppKit

// Master 1.87 (the developer): rain, snow and lightning inside the Dynamic Island (the numbers are IslandFxCore.swift; the page's
// own drawing of the same effects is web views/LookFx.tsx). Island.swift puts this layer over the island's
// background and under its words, and clips it to the island's own shape, so nothing is ever drawn outside it.
// Cheap on purpose:
//  - nothing at all (no view, no timeline) unless an effect is picked and IslandModel.fxRun says it may move (on screen,
//    not away or hidden, no Low Power Mode, no Reduce motion);
//  - rain and snow: one Canvas, at most 30 frames a second, at most 28 drops, three paths a frame, no state kept;
//  - lightning: redrawn only at the moments a bolt changes (about four a second while a bolt is due, none between).

/// When the effects started (one clock for every redraw, so the lightning's steps line up).
enum IslandFxClock { static let start = Date() }

struct IslandFxLayer: View {
  let fx: IslandFxIn
  let run: Bool
  /// The words' colour: rain and snow take it, as the Tab list's rain takes the look's text colour.
  let ink: Color
  /// Self test: the frame at this moment (seconds), drawn once without a timeline.
  var at: Double?

  var body: some View {
    if fx.kind == .none || (!run && at == nil) {
      Color.clear.frame(width: 0, height: 0)
    } else if let t = at {
      IslandFxCanvas(fx: fx, ink: ink, t: t)
    } else if fx.kind == .lightning {
      TimelineView(BoltSchedule(start: IslandFxClock.start)) { c in
        IslandFxCanvas(fx: fx, ink: ink, t: c.date.timeIntervalSince(IslandFxClock.start))
      }
    } else {
      TimelineView(.animation(minimumInterval: IslandFxCore.frameInterval, paused: false)) { c in
        IslandFxCanvas(fx: fx, ink: ink, t: c.date.timeIntervalSince(IslandFxClock.start))
      }
    }
  }
}

/// The lightning's timeline: now, then only the moments any bolt changes (IslandFxCore.boltChanges).
struct BoltSchedule: TimelineSchedule {
  let start: Date
  func entries(from d: Date, mode: TimelineScheduleMode) -> AnySequence<Date> {
    let start = self.start
    return AnySequence { () -> AnyIterator<Date> in
      var t = d.timeIntervalSince(start), first = true
      return AnyIterator {
        if first { first = false; return d }
        guard let next = IslandFxCore.boltChanges(after: t, count: 1).first else { return nil }
        t = next
        return start.addingTimeInterval(next + 0.001)
      }
    }
  }
}

struct IslandFxCanvas: View {
  let fx: IslandFxIn
  let ink: Color
  let t: Double
  var body: some View {
    Canvas(rendersAsynchronously: false) { g, size in
      let w = Double(size.width), h = Double(size.height)
      switch fx.kind {
      case .rain, .snow:
        let s = IslandFxCore.spec(fx.kind, w: w, h: h)
        let drops = (0..<s.drops).map { (IslandFxCore.seed($0, 0), IslandFxCore.drop($0, t: t, w: w, h: h, spec: s)) }
        // Near, middle and far drops: one path each, as the Tab list's rain draws them.
        for layer in 0..<3 {
          let lo = Double(layer) / 3, hi = Double(layer + 1) / 3, mid = (lo + hi) / 2
          var p = Path()
          for (z, d) in drops where z >= lo && z < hi {
            if s.snow { p.addEllipse(in: CGRect(x: d.x - d.len, y: d.y - d.len, width: d.len * 2, height: d.len * 2)) }
            else { p.move(to: CGPoint(x: d.x, y: d.y)); p.addLine(to: CGPoint(x: d.x - d.len * s.slant, y: d.y - d.len)) }
          }
          let a = s.alpha.0 + (s.alpha.1 - s.alpha.0) * mid
          if s.snow { g.fill(p, with: .color(ink.opacity(a))) }
          else { g.stroke(p, with: .color(ink.opacity(a)), style: StrokeStyle(lineWidth: s.width * (0.55 + 0.7 * mid), lineCap: .round)) }
        }
      case .lightning:
        let c = islandHex(fx.bolt) ?? .white
        let flash = IslandFxCore.flashAlpha(t: t)
        if flash > 0 {
          g.fill(Path(CGRect(origin: .zero, size: size)), with: .radialGradient(Gradient(colors: [c.opacity(flash), c.opacity(0)]),
                 center: CGPoint(x: w / 2, y: 0), startRadius: 0, endRadius: max(w, h) * 0.7))
        }
        var glow = g
        glow.addFilter(.shadow(color: c, radius: 3))
        for (b, pts) in IslandFxCore.boltPaths.enumerated() {
          let a = IslandFxCore.boltAlpha(b, t: t)
          guard a > 0, let first = pts.first else { continue }
          var p = Path()
          p.move(to: CGPoint(x: first.0 / 100 * w, y: first.1 / 40 * h))
          for q in pts.dropFirst() { p.addLine(to: CGPoint(x: q.0 / 100 * w, y: q.1 / 40 * h)) }
          glow.stroke(p, with: .color(c.opacity(a)), style: StrokeStyle(lineWidth: 1.6, lineCap: .round, lineJoin: .round))
        }
      case .none:
        break
      }
    }
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }
}
