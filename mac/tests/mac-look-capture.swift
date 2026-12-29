// ---------- 2.00: the Dynamic Island in both Mac designs, drawn off screen (tests/mac-look-capture.sh) ----------
// Appended to a copy of Sources/main.swift cut before its launch code, as tests/island-fit-capture.swift is: the island's own
// views draw fictional data into PNG files. No window is made or shown, the app never runs, no sound, no network, nothing of the
// person's is read (PS_SELFTEST). Built with MACLOOK for a tree that has the new design; without it for 1.94 (8751118).
import SwiftUI
let INSTALL_MODE = false
var testLockFD: Int32 = -1
setvbuf(stdout, nil, _IONBF, 0)
let capOut = CommandLine.arguments[1], capTag = CommandLine.arguments[2]   // tag: old | new
_ = NSApplication.shared
NSApp.setActivationPolicy(.prohibited)
_ = Features.handle("features", ["on": [DayCore.feature: true, "island-task-only": true, "low-power": true]])

let capNotch = IslandGeo.make(frame: CGRect(x: 0, y: 0, width: 1512, height: 982), visible: CGRect(x: 0, y: 70, width: 1512, height: 982 - 70 - 38), inset: 38,
                              left: CGRect(x: 0, y: 944, width: 663, height: 38), right: CGRect(x: 849, y: 944, width: 663, height: 38))
let capExt = IslandGeo.make(frame: CGRect(x: 0, y: 0, width: 1920, height: 1080), visible: CGRect(x: 0, y: 80, width: 1920, height: 1080 - 80 - 24), inset: 0, left: nil, right: nil)
let capSmall = IslandGeo.make(frame: CGRect(x: 0, y: 0, width: 1280, height: 720), visible: CGRect(x: 0, y: 140, width: 1280, height: 720 - 140 - 24), inset: 0, left: nil, right: nil)
// As the page sends them (src/core/islandlook.ts) when nobody picked a colour.
let capNotchLook: [String: Any] = ["style": "drop", "icon": false, "tinted": false, "fg": "#f2f2f2", "dim": "#808080", "accent": "#bfbfbf", "glow": "#8ab4ff", "mail": "#ed4f87", "lead": "#61a6fa", "done": "#33d499", "chat": "#d97857"]
let capPillLook: [String: Any] = ["style": "classic", "size": "regular", "icon": false, "bg": "#000000", "bg2": "#000000", "glass": 0, "fg": "#f2f2f2", "dim": "#808080", "accent": "#bfbfbf", "mail": "#ed4f87", "lead": "#61a6fa", "done": "#33d499", "chat": "#d97857"]
func capTasks(_ t: [String], dim: Bool = false) -> [[String: Any]] { t.enumerated().map { ["id": "t\($0.offset)", "title": $0.element, "dim": dim] } }
let capTwo = ["Fix the checkout button on the bike shop site", "Call the accountant about the year end"]

/// One picture. The times are set as it draws, half a second off a whole one, so two runs show the same clock.
@MainActor func cap(_ name: String, _ g: IslandGeo = capNotch, mode: String = "notch", open: Bool = false, tasks: [String] = capTwo, dim: Bool = false, taskOnly: Bool = false,
                    mail: Int = 2, leads: Int = 0, more: Int = 1, day: Bool = true, notch: [String: Any] = [:], pill: [String: Any] = [:], extra: [String: Any] = [:],
                    spot: CGPoint? = nil, meet: Bool = false, _ then: (IslandModel) -> Void = { _ in }) {
  let now = Date().timeIntervalSince1970 * 1000
  let m = IslandModel()
  #if MACLOOK
  m.newLook = capTag == "new"
  #endif
  var d: [String: Any] = ["mode": mode, "tasks": capTasks(tasks, dim: dim), "mail": mail, "leads": leads, "more": more, "taskOnly": taskOnly,
                          "notch": capNotchLook.merging(notch) { $1 }, "pill": capPillLook.merging(pill) { $1 }]
  d["task"] = capTasks(tasks, dim: dim).first
  d.merge(extra) { $1 }
  m.st = IslandState.from(d)
  if day { m.st.day = DayIn(end: now + (15 * 3600 + 48 * 60 + 9) * 1000 + 600) }
  m.geo = g
  if let s = spot { m.free = true; m.growUp = IslandPlace.opensUp(s); m.movedLayout = IslandPlace.moved(s, g, pillW: m.pillW, pillH: m.pillH) }
  if meet { m.tshow = TShow(middle: .task, right: .meet(mode: "in", m: TMeet(id: "m1", title: "Bakery menu review", start: now + 34 * 60_000 + 600, end: now + 64 * 60_000, from: now, link: "https://meet.google.com/abc"))) }
  m.hovering = open
  then(m)
  let W = IslandModel.panelW, H = min(IslandModel.panelH, 420), r = m.shapeRect()
  let v = ZStack(alignment: .topLeading) {
    Color(red: 0.20, green: 0.22, blue: 0.26)
    IslandView(m: m).frame(width: W, height: IslandModel.panelH)
  }.frame(width: W, height: H, alignment: .topLeading).clipped().environment(\.colorScheme, .dark)
  let h = NSHostingView(rootView: v)
  h.frame = NSRect(x: 0, y: 0, width: W, height: H)
  h.layoutSubtreeIfNeeded()
  RunLoop.current.run(until: Date().addingTimeInterval(0.1))
  h.layoutSubtreeIfNeeded()
  // Always two pixels a point, whatever screen the Mac has.
  guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(W) * 2, pixelsHigh: Int(H) * 2, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { print("FAIL no picture for \(name)"); exit(1) }
  rep.size = h.bounds.size
  h.cacheDisplay(in: h.bounds, to: rep)
  try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "\(capOut)/\(capTag)-\(name).png"))
  print("\(name): \(Int(r.width))x\(Int(r.height)) at \(Int(r.minX)),\(Int(r.minY))\(r.maxY > IslandModel.panelH ? " CUT" : "")")
}

MainActor.assumeIsolated {
  cap("closed"); cap("open", open: true)
  cap("closed-taskonly", taskOnly: true); cap("open-taskonly", open: true, taskOnly: true)
  cap("open-meeting", open: true, taskOnly: true, meet: true)
  cap("open-full", open: true, tasks: ["Write the launch email", "Send the March invoice to the framing shop and ask when the second half of it is due", "Book the dentist", "Plan the week"], taskOnly: true, mail: 4, leads: 3, meet: true)
  cap("closed-leads", mail: 2, leads: 3); cap("closed-more", mail: 0); cap("closed-next", dim: true); cap("open-next", open: true, dim: true)
  cap("open-right", open: true, extra: ["tickSide": "right"]); cap("closed-right", extra: ["tickSide": "right"])
  cap("open-none", open: true, tasks: [], day: false); cap("closed-none", tasks: [])
  cap("closed-private", extra: ["private": true]); cap("open-private", open: true, extra: ["private": true])
  cap("done") { $0.ticked = $0.st.task; $0.tickedAt = Date(timeIntervalSinceNow: 5) }
  cap("open-done", open: true, tasks: [capTwo[1]]) { $0.ticked = IslandTask(id: "x", title: capTwo[0]); $0.tickedAt = Date(timeIntervalSinceNow: 5) }
  for k in ["mail", "lead", "chat"] { cap("news-\(k)") { $0.popping = IslandEvent(id: "e", kind: k, title: "Nora Finch", sub: "This looks lovely. Could the cinnamon buns move to the top of the page, above the menu and the opening hours?", url: nil) } }
  cap("glow") { $0.glowing = true }
  cap("lowpower", open: true, extra: ["lp": ["names": ["Screen time", "Network"]]]); cap("lowpower-card", extra: ["lp": ["names": ["Screen time", "Network"]]]) { $0.lpOpen = true }
  cap("slim", notch: ["style": "slim"]); cap("halo", notch: ["style": "halo"])
  cap("bar") { $0.fs = .bar }; cap("bar-taskonly", taskOnly: true) { $0.fs = .bar }
  cap("pill", capExt, mode: "pill"); cap("pill-open", capExt, mode: "pill", open: true); cap("pill-taskonly", capExt, mode: "pill", taskOnly: true)
  cap("pill-compact", capExt, mode: "pill", pill: ["size": "compact"]); cap("pill-compact-open", capExt, mode: "pill", open: true, pill: ["size": "compact"])
  cap("pill-up", capExt, mode: "pill", open: true, spot: CGPoint(x: 0.3, y: 0.3))
  cap("small-scroll", capSmall, mode: "pill", open: true, tasks: ["One", "Two", "Three", "Four"], leads: 1, spot: CGPoint(x: 0.5, y: 0.5), meet: true)
  // His own picks: each still wins.
  cap("own-accent", notch: ["tinted": true, "accent": "#1fe0ff", "glow": "#1fe0ff"]); cap("own-accent-open", open: true, notch: ["tinted": true, "accent": "#1fe0ff", "glow": "#1fe0ff"])
  cap("own-fill", open: true, notch: ["fill": "#f4f1ea", "fg": "#121216", "dim": "#5d5c5e", "accent": "#4b4a4b", "mail": "#ed4f87", "lead": "#121216"])
  // A text colour with no Background does nothing around the notch in 1.94 either (NotchTones.from).
  cap("own-text", open: true, notch: ["fg": "#ffd21f", "dim": "#807010"])
  cap("own-pill-gradient", capExt, mode: "pill", pill: ["style": "gradient", "bg": "#1d2b53", "bg2": "#111930", "fg": "#ffffff", "dim": "#8e95a9", "accent": "#ffffff"])
  cap("own-pill-outline", capExt, mode: "pill", pill: ["style": "outline", "bg": "#0c0c0f", "bg2": "#0c0c0f", "fg": "#ffffff", "dim": "#868687", "accent": "#3dff7a", "edge": "#3dff7a"])
  cap("own-pill-fill", capExt, mode: "pill", open: true, pill: ["bg": "#0f4c3a", "bg2": "#0f4c3a", "fg": "#ffffff", "dim": "#a9beb8", "accent": "#ffffff"])
}
print("captured \(capTag)")
exit(0)
