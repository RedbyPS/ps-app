// ---------- Master 1.88 islandfit: offline frame captures of the open Dynamic Island (tests/island-fit-capture.sh) ----------
// Appended to a copy of Sources/main.swift cut before its launch code, so the island's own views (IslandView, IslandModel)
// draw with fictional data into PNG files with ImageRenderer. No window is made or shown, the app never runs (no
// NSApplication.run, activation policy prohibited), nothing is read from the developer's settings (PS_SELFTEST keeps Features in
// memory), no network. Builds against the 1.87 tree too (it only uses what 1.87 has), for the before pictures.
import SwiftUI

// What main.swift's cut launch code defined, as a capture needs it: never the installer, no self test lock.
let INSTALL_MODE = false
var testLockFD: Int32 = -1

setvbuf(stdout, nil, _IONBF, 0)
let capOut = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
let capTag = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : "after"
_ = NSApplication.shared
NSApp.setActivationPolicy(.prohibited)
_ = Features.handle("features", ["on": [DayCore.feature: true, "island-task-only": true]])
let capNow = Date().timeIntervalSince1970 * 1000

/// Screens (Cocoa points): a 14 inch MacBook Pro (notch 38, Dock 70) and a 1080p external (no notch, menu bar 24, Dock 80).
func capNotchGeo() -> IslandGeo {
  IslandGeo.make(frame: CGRect(x: 0, y: 0, width: 1512, height: 982), visible: CGRect(x: 0, y: 70, width: 1512, height: 982 - 70 - 38), inset: 38,
                 left: CGRect(x: 0, y: 944, width: 663, height: 38), right: CGRect(x: 849, y: 944, width: 663, height: 38))
}
/// A small 1280 x 720 display with a big Dock (140): where the room really runs short.
func capSmallGeo() -> IslandGeo {
  IslandGeo.make(frame: CGRect(x: 0, y: 0, width: 1280, height: 720), visible: CGRect(x: 0, y: 140, width: 1280, height: 720 - 140 - 24), inset: 0, left: nil, right: nil)
}
func capExtGeo() -> IslandGeo {
  IslandGeo.make(frame: CGRect(x: 0, y: 0, width: 1920, height: 1080), visible: CGRect(x: 0, y: 80, width: 1920, height: 1080 - 80 - 24), inset: 0, left: nil, right: nil)
}

let capRed = ["Write the launch email", "Write the launch email", "Book the dentist for Friday", "Send the March invoice to Northwind"]
/// The developer's case, fictional: the mail count, the day countdown line, four tasks (two named alike, as his were) and an
/// ongoing meeting with 10 minutes left.
func capModel(_ g: IslandGeo, mode: String, tasks: [String] = capRed, mail: Int = 4, line: Bool = true, meet: Bool = true,
              spot: CGPoint? = nil, priv: Bool = false) -> IslandModel {
  let m = IslandModel()
  var st = IslandState()
  st.mode = mode
  st.tasks = tasks.enumerated().map { IslandTask(id: "t\($0.offset)", title: $0.element, dim: false) }
  st.task = st.tasks.first
  st.mail = mail
  st.priv = priv
  st.taskOnly = true
  if line { st.day = DayIn(end: capNow + (3 * 3600 + 19 * 60 + 2) * 1000) }
  m.st = st
  m.geo = g
  if meet { m.tshow = TShow(middle: .task, right: .meet(mode: "now", m: TMeet(id: "m1", title: "Language lesson - Sam R.", start: capNow - 50 * 60_000, end: capNow + 10 * 60_000 + 30_000, from: capNow - 60 * 60_000, link: nil))) }
  if let s = spot { m.free = true; m.growUp = IslandPlace.opensUp(s); m.movedLayout = IslandPlace.moved(s, g, pillW: m.pillW, pillH: m.pillH) }
  m.hovering = true
  return m
}

/// One frame: the island's window exactly as macOS shows it (clipped at its edge, outlined dashed), on a plain desktop,
/// the Dock's top as a line where it falls inside the window, and a caption.
let capCanvasH: CGFloat = 560
@MainActor func capRender(_ m: IslandModel, _ name: String, caption: String, closed: Bool = false, hosted: Bool = true, scrollTo: CGFloat? = nil, resting: Bool = true) {
  if closed { m.hovering = false }
  IslandFitScrolled.shared.resting = resting   // round 2 finding 11: at rest only whole rows show, moving every row shows
  let v = capFrame(m, caption: caption)
  let r = m.shapeRect(), W = IslandModel.panelW, H = IslandModel.panelH
  let path = "\(capOut)/\(capTag)-\(name).png"
  var rep: NSBitmapImageRep?
  if hosted {
    // The list that scrolls is AppKit's own scroll view inside SwiftUI, which ImageRenderer leaves blank: an NSHostingView
    // with no window draws it instead (never put in a window, never on screen).
    let h = NSHostingView(rootView: v)
    h.frame = NSRect(x: 0, y: 0, width: W, height: capCanvasH)
    h.layoutSubtreeIfNeeded()
    IslandFitScrolled.shared.offset = 0
    if let y = scrollTo, let sv = capScrollView(h) { sv.contentView.scroll(to: NSPoint(x: 0, y: y)); sv.reflectScrolledClipView(sv.contentView); h.layoutSubtreeIfNeeded() }
    RunLoop.current.run(until: Date().addingTimeInterval(0.15))   // the scroll's offset reaches the fade
    // With no window the scroll's offset never reaches the island's fades and band by itself: hand it over as the list would.
    // (No animation: with no window SwiftUI's animations never advance, so a picture would show where one starts.)
    if let y = scrollTo, IslandFitScrolled.shared.offset != y {
      var t = Transaction(); t.disablesAnimations = true
      withTransaction(t) { IslandFitScrolled.shared.offset = y }
      RunLoop.current.run(until: Date().addingTimeInterval(0.15))
    }
    h.layoutSubtreeIfNeeded()
    if let b = h.bitmapImageRepForCachingDisplay(in: h.bounds) { h.cacheDisplay(in: h.bounds, to: b); rep = b }
  } else {
    let ren = ImageRenderer(content: v)
    ren.scale = 2
    rep = ren.cgImage.map { NSBitmapImageRep(cgImage: $0) }
  }
  guard let rep else { print("no image for", name); return }
  try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path))
  print("saved \(path)  island \(Int(r.width))x\(Int(r.height)) at y \(Int(r.minY)), window \(Int(W))x\(Int(H))\(r.maxY > H ? "  CUT" : "")")
}
func capScrollView(_ v: NSView) -> NSScrollView? {
  if let s = v as? NSScrollView { return s }
  for c in v.subviews { if let s = capScrollView(c) { return s } }
  return nil
}
@MainActor func capFrame(_ m: IslandModel, caption: String) -> some View {
  let W = IslandModel.panelW, H = IslandModel.panelH, canvasH = capCanvasH
  let r = m.shapeRect()
  let panelTop = m.movedLayout?.frame.maxY ?? m.geo.frame.maxY
  let dockY = panelTop - (m.geo.frame.minY + capDockH(m.geo))
  let v = ZStack(alignment: .topLeading) {
    Color(red: 0.20, green: 0.22, blue: 0.26)
    if m.movedLayout == nil {
      Rectangle().fill(Color(white: 0.30)).frame(width: W, height: m.geo.notch ? m.geo.notchH : m.geo.menuH)   // the menu bar
    }
    if dockY > 0 && dockY < canvasH {
      Rectangle().fill(Color(red: 0.95, green: 0.45, blue: 0.35).opacity(0.8)).frame(width: W, height: 1.5).offset(y: dockY)
      Text("top of the Dock").font(.system(size: 9, weight: .semibold)).foregroundColor(Color(red: 0.95, green: 0.6, blue: 0.5)).offset(x: 4, y: dockY + 3)
    }
    IslandView(m: m).frame(width: W, height: H).clipped()   // the window's edge
    Rectangle().stroke(style: StrokeStyle(lineWidth: 1, dash: [5, 4])).foregroundColor(Color.white.opacity(0.45)).frame(width: W, height: H)
    Text("\(capTag): \(caption)\nwindow \(Int(W)) x \(Int(H)), island \(Int(r.width)) x \(Int(r.height)) at y \(Int(r.minY))\(r.maxY > H ? ", CUT by the window at \(Int(H))" : "")")
      .font(.system(size: 10.5, weight: .medium)).foregroundColor(.white.opacity(0.85)).padding(6)
      .frame(width: W, alignment: .leading).offset(y: canvasH - 40)
  }
  .frame(width: W, height: canvasH, alignment: .topLeading)
  .environment(\.colorScheme, .dark)
  return v
}
/// The Dock's height on these screens (the visible frame's bottom; IslandGeo has kept it only since 1.88).
func capDockH(_ g: IslandGeo) -> CGFloat { g.frame.width == 1512 ? 70 : g.frame.width == 1280 ? 140 : 80 }

MainActor.assumeIsolated {
  let notch = capNotchGeo(), ext = capExtGeo(), small = capSmallGeo()
  // The developer's case: around the notch, the pill below the notch, the pill on a screen with no notch, and moved (G Squad).
  capRender(capModel(notch, mode: "notch"), "red-notch", caption: "The developer's case around the notch (14 inch, notch 38)")
  capRender(capModel(notch, mode: "pill"), "red-pill-notch-screen", caption: "The developer's case as the pill below the notch")
  capRender(capModel(ext, mode: "pill"), "red-pill", caption: "The developer's case as the pill (1080p, no notch)")
  capRender(capModel(ext, mode: "pill", spot: CGPoint(x: 0.3, y: 0.8)), "red-moved", caption: "The developer's case, island moved (opens down)")
  capRender(capModel(ext, mode: "pill", spot: CGPoint(x: 0.3, y: 0.3)), "red-moved-up", caption: "The developer's case, island moved low (opens up)")
  // What already fit in 1.87 (two tasks and the mail count): it must look exactly as it did.
  capRender(capModel(notch, mode: "notch", tasks: Array(capRed.suffix(2)), mail: 1, line: false, meet: false), "fits187-notch", caption: "two tasks around the notch (fit in 1.87 too)")
  capRender(capModel(ext, mode: "pill", tasks: Array(capRed.suffix(2)), mail: 1, line: false, meet: false), "fits187-pill", caption: "two tasks as the pill (fit in 1.87 too)")
  // Closed, for the frame diffs: opening changes nothing outside the island.
  capRender(capModel(notch, mode: "notch"), "red-notch-closed", caption: "closed around the notch", closed: true)
  capRender(capModel(ext, mode: "pill"), "red-pill-closed", caption: "closed pill (1080p)", closed: true)
  capRender(capModel(ext, mode: "pill", spot: CGPoint(x: 0.3, y: 0.3)), "red-moved-up-closed", caption: "closed, moved low", closed: true)
  // Short of room above a big Dock on a small screen: first the gaps close up, then it scrolls with the soft fade.
  capRender(capModel(small, mode: "pill", spot: CGPoint(x: 0.5, y: 0.55)), "small-compact", caption: "small screen, moved above a big Dock: gaps close up")
  capRender(capModel(small, mode: "pill", spot: CGPoint(x: 0.5, y: 0.5)), "small-scroll", caption: "lower still: whole rows, scrolls, soft fade below", hosted: true)
  capRender(capModel(small, mode: "pill", spot: CGPoint(x: 0.5, y: 0.5)), "small-scroll-mid", caption: "the same, scrolled 20 points: soft fade at both edges", hosted: true, scrollTo: 20, resting: false)
  capRender(capModel(small, mode: "pill", spot: CGPoint(x: 0.5, y: 0.5)), "small-scroll-end", caption: "the same, scrolled to its end (40 points): fade on top only", hosted: true, scrollTo: 40)
  capRender(capModel(small, mode: "pill", spot: CGPoint(x: 0.5, y: 0.5)), "small-scroll-closed", caption: "the same, closed", closed: true)
  // Gate 2 round 2 finding 11: at a resting offset (the second stop), at rest and while moving.
  let smallStop = capModel(small, mode: "pill", spot: CGPoint(x: 0.5, y: 0.5)).listFit().stops.dropFirst().first ?? 0
  capRender(capModel(small, mode: "pill", spot: CGPoint(x: 0.5, y: 0.5)), "small-scroll-rest", caption: "at rest on its next stop (\(Int(smallStop)) points): only whole rows, both edges", hosted: true, scrollTo: smallStop)
  capRender(capModel(small, mode: "pill", spot: CGPoint(x: 0.5, y: 0.5)), "small-scroll-moving", caption: "the same offset while it moves: every row shows", hosted: true, scrollTo: smallStop, resting: false)
  capRender(capModel(notch, mode: "notch", tasks: capRed + ["Call the bank", "Plan the week"]), "long-notch", caption: "six working tasks (the island shows four) around the notch")
}
