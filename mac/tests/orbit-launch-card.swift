// The Unable to launch card drawn offline (tests/orbit-launch-card.sh). Made up chats only.
import AppKit
import SwiftUI

setvbuf(stdout, nil, _IONBF, 0)
let dest = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : NSTemporaryDirectory()
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }

let sid = "0f8d2c1e-5b7a-4c3e-9d21-6a7b8c9d0e1f"
let base = OrbLaunch.Card(id: "claude:\(sid)", title: "Fix sync bug", agent: "claude", folder: "/Users/someone/Projects/shop site", sessionId: sid,
                          transcript: "/Users/someone/.claude/projects/-Users-someone-Projects-shop-site/\(sid).jsonl",
                          lastRan: Date(timeIntervalSince1970: 1_797_000_000), firstOpened: Date(timeIntervalSince1970: 1_796_900_000), messages: 42, failure: .folderMissing)
var cases: [(String, OrbLaunch.Card)] = []
cases.append(("folder-missing", base))
var c2 = base; c2.failure = .cliMissing("Claude Code"); cases.append(("cli-missing", c2))
var c3 = base; c3.failure = .permissionOff; cases.append(("permission-off", c3))
var c4 = base; c4.failure = .sessionMissing; c4.transcript = nil; c4.messages = nil; c4.firstOpened = nil; c4.lastRan = nil; cases.append(("session-missing", c4))
var c5 = OrbLaunch.Card(id: "codex:019a-t", title: "Compare hosting costs", agent: "codex", folder: "/Users/someone/Projects/hosting", sessionId: "019a2b3c-77aa-7cc1-9a0b-1d2e3f405162",
                        transcript: "/Users/someone/.codex/sessions/2026/12/10/rollout-2026-12-10T09-12-44-019a2b3c-77aa-7cc1-9a0b-1d2e3f405162.jsonl",
                        lastRan: Date(timeIntervalSince1970: 1_796_950_000), firstOpened: Date(timeIntervalSince1970: 1_796_940_000), messages: 18, failure: .didNotStart)
cases.append(("did-not-start-codex", c5))
var c6 = OrbLaunch.Card(id: "x", title: "", agent: "", folder: "", sessionId: "", transcript: nil, lastRan: nil, firstOpened: nil, messages: nil, failure: .notFound); cases.append(("not-found", c6))
_ = c6

let tz = TimeZone(secondsFromGMT: 4 * 3600)!
@MainActor func render() {
for (name, c) in cases {
  let face = OrbLaunchCardView(card: c, home: "/Users/someone", tz: tz, m: OrbLaunchCardModel(), copyPath: {}, copyCommand: {}, tryAgain: {})
  // on the island's own black card shape, as the stage draws it (rounded 28), over a desktop colour
  let scene = ZStack {
    LinearGradient(colors: [Color(red: 0.06, green: 0.04, blue: 0.08), Color(red: 0.16, green: 0.07, blue: 0.13)], startPoint: .topLeading, endPoint: .bottomTrailing)
    RoundedRectangle(cornerRadius: 28, style: .continuous).fill(Color.black).frame(width: OrbLaunchCardView.size.width, height: OrbLaunchCardView.size.height)
      .shadow(color: .black.opacity(0.5), radius: 30, y: 16)
    face
  }.frame(width: OrbLaunchCardView.size.width + 80, height: OrbLaunchCardView.size.height + 80)
  let r = ImageRenderer(content: scene); r.scale = 2
  guard let img = r.cgImage, let d = NSBitmapImageRep(cgImage: img).representation(using: .png, properties: [:]) else { ok("\(name): drawn", false); continue }
  try? d.write(to: URL(fileURLWithPath: dest + "/launch-card-\(name).png"))
  ok("\(name): drawn (\(img.width) x \(img.height))", img.width == Int((OrbLaunchCardView.size.width + 80) * 2))
}
}
MainActor.assumeIsolated { render() }
// the words it shows
ok("the title and the buttons, word for word", OrbLaunch.unableTitle == "Unable to launch" && OrbLaunch.copyPath == "Copy path" && OrbLaunch.copyCommand == "Copy launch command" && OrbLaunch.tryAgain == "Try Launch in CLI again")
ok("nothing shown says Terminal", cases.allSatisfy { c in !c.1.failure.reason.contains("Terminal") && !OrbLaunch.lines(c.1, home: "/Users/someone").contains { $0.0.contains("Terminal") || $0.1.contains("Terminal") } })
print("\(n - bad) of \(n) passed, pictures in \(dest)")
exit(bad == 0 ? 0 : 1)
