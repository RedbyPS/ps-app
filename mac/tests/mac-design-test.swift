import Foundation
// The choice between the two Mac designs (Sources/MacDesignCore.swift): the default by version, what is kept, and who may say it.
// Pure values, settings kept in memory; no window, no page, Master is never started.
var passed = 0
func ok(_ name: String, _ good: Bool) { if good { passed += 1; print("ok - \(name)") } else { print("FAIL - \(name)"); exit(1) } }

// ---------- by version ----------
for v in ["1.94", "V1.94", "1.99", "2.00", "2.01", "V2.00", "3.10", "10.00"] { ok("\(v): the new design exists", MacDesignCore.exists(version: v, flag: nil)) }
for v in ["1.93", "V1.93", "1.9", "1.", "1.07", "0.99", "", "2", "?", "two.00", "-2.00"] { ok("\"\(v)\": no new design", !MacDesignCore.exists(version: v, flag: nil)) }
ok("no version: no new design", !MacDesignCore.exists(version: nil, flag: nil))
ok("flag 1 brings it to 1.93", MacDesignCore.exists(version: "1.93", flag: "1"))
ok("flag 0 takes it out", !MacDesignCore.exists(version: "1.94", flag: "0"))
ok("an empty flag is no flag", MacDesignCore.exists(version: "2.00", flag: "") && !MacDesignCore.exists(version: "1.93", flag: ""))
ok("an odd flag is not a yes", !MacDesignCore.exists(version: "1.94", flag: "yes"))

// ---------- the first moment of a start ----------
ok("nothing kept, 2.00: new", MacDesignCore.start(exists: true, kept: nil))
ok("nothing kept, 1.93: old", !MacDesignCore.start(exists: false, kept: nil))
ok("kept old wins", !MacDesignCore.start(exists: true, kept: false))
ok("kept new", MacDesignCore.start(exists: true, kept: true))
ok("kept new, but a build without it: old", !MacDesignCore.start(exists: false, kept: true))
ok("something odd kept: as nothing kept", MacDesignCore.start(exists: true, kept: "old") && MacDesignCore.start(exists: true, kept: 0))

// ---------- who may say it ----------
let yes: [String: Any] = ["type": "macDesign", "on": true], no: [String: Any] = ["type": "macDesign", "on": false]
func say(_ m: [String: Any], exists: Bool = true, own: Bool = true, frame: Bool = true) -> Bool? { MacDesignCore.choice(m, exists: exists, ownPage: own, mainFrame: frame) }
ok("our own page: on", say(yes) == true)
ok("our own page: off", say(no) == false)
ok("another page: not heard", say(yes, own: false) == nil && say(no, own: false) == nil)
ok("a frame inside our page: not heard", say(no, frame: false) == nil)
ok("a build without the design: not heard", say(yes, exists: false) == nil)
for (n, v) in [("1", 1 as Any), ("0", 0), ("\"true\"", "true"), ("null", NSNull()), ("a list", [true])] { ok("on: \(n) is not an answer", say(["type": "macDesign", "on": v]) == nil) }
ok("on missing is not an answer", say(["type": "macDesign"]) == nil)
ok("another message is not an answer", say(["type": "island", "on": true]) == nil)
// As it really arrives: text from the page.
func parsed(_ s: String) -> [String: Any] { (try? JSONSerialization.jsonObject(with: Data(s.utf8)) as? [String: Any]) ?? [:] }
ok("from text: true", say(parsed(#"{"type":"macDesign","on":true}"#)) == true)
ok("from text: 1 is not true", say(parsed(#"{"type":"macDesign","on":1}"#)) == nil)
ok("what we pass on is the page's own message", say(parsed(MacDesignCore.json(true))) == true && say(parsed(MacDesignCore.json(false))) == false && MacDesignCore.json(true) == #"{"type":"macDesign","on":true}"#)

// ---------- kept on this Mac, passed on only when it changed ----------
/// Settings that live in this test only: nothing is written to the Mac.
final class Box: UserDefaults {
  var d: [String: Any] = [:]
  override func object(forKey k: String) -> Any? { d[k] }
  override func set(_ v: Any?, forKey k: String) { d[k] = v }
  override func set(_ v: Bool, forKey k: String) { d[k] = v }
}
let box = Box()
func start(_ v: String = "1.94", _ flag: String? = nil) -> MacDesign { MacDesign(version: v, flag: flag, store: box) }
let a = start()
ok("first start: new, nothing kept by itself", a.on && box.object(forKey: MacDesignCore.key) == nil)
ok("the page agrees: kept, nothing to pass on", a.heard(yes, ownPage: true, mainFrame: true) == nil && box.object(forKey: MacDesignCore.key) as? Bool == true)
ok("switched off: passed on once", a.heard(no, ownPage: true, mainFrame: true) == false && !a.on)
ok("the other page says the same at its start: not passed on again", a.heard(no, ownPage: true, mainFrame: true) == nil)
ok("another page cannot change it", a.heard(yes, ownPage: false, mainFrame: true) == nil && !a.on && box.object(forKey: MacDesignCore.key) as? Bool == false)
ok("the next start is right before any page is up", !start().on)
ok("an update keeps it", !start("2.01").on)
let old = start("1.93")
ok("1.93 on the same Mac: old, and it leaves the kept choice alone", !old.on && old.heard(yes, ownPage: true, mainFrame: true) == nil && !old.on && box.object(forKey: MacDesignCore.key) as? Bool == false)
let b = start()
for i in 1...20 { let on = i % 2 == 1; ok("switch \(i)", b.heard(on ? yes : no, ownPage: true, mainFrame: true) == on && b.on == on && start().on == on) }
let t = MacDesign(version: "2.00", flag: nil, store: nil)
ok("a self test copy keeps nothing", t.heard(no, ownPage: true, mainFrame: true) == false && !t.on)

// ---------- how the app uses it, read as text (the app is never started) ----------
let root = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
func src(_ f: String) -> String { (try? String(contentsOfFile: root + "/Sources/" + f, encoding: .utf8)) ?? "" }
func body(_ s: String, _ from: String, _ to: String) -> String { guard let a = s.range(of: from), let b = s.range(of: to, range: a.upperBound..<s.endIndex) else { return "" }; return String(s[a.lowerBound..<b.lowerBound]) }
let route = body(src("main.swift"), "case MacDesignCore.type:", "case \"noteLook\"")
ok("main.swift asks: our two pages, the page itself", route.contains("ownPage: message.webView === main || fromOverlay, mainFrame: message.frameInfo.isMainFrame"))
ok("main.swift passes a change on, never back", route.contains("if fromOverlay { sendToMain(word) } else { sendToOverlay(word) }") && route.contains("secondWin.send(word)"))
for (f, name) in [("Island.swift", "island"), ("Toast.swift", "cards"), ("NotesCard.swift", "notes card")] {
  let b = body(src(f), "func designChanged(_ on: Bool)", "\n  }\n")
  ok("the \(name): no window made, shown, moved to the front or given the keyboard", !b.isEmpty && !["orderFront", "makeKey", "Panel(", "setUp()", "activate", "loadHTMLString", "keyable"].contains { b.contains($0) })
}
ok("the island starts from the kept choice", src("Island.swift").contains("@Published var newLook = MacDesign.shared.on"))
print("mac-design-test: \(passed) passed")
