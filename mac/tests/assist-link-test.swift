import Foundation
// Run: bash tests/assist-link-test.sh. Fictional keys only; nothing real is ever called.
setvbuf(stdout, nil, _IONBF, 0)
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }

let CLAUDE = "sk-ant-api03-FICTIONALfictional0123456789abcdWXYZ"
let OPENAI = "sk-proj-FICTIONALfictional0123456789abcdQRST"
let OTHER = "FICTIONALplainkey0123456789abcdefLMNO"

// ---- the key's guess: a pre-selection only
ok("guess: sk-ant- is Claude", AssistKeyFormat.guess(CLAUDE) == .claude)
ok("guess: sk-proj- is Codex", AssistKeyFormat.guess(OPENAI) == .chatgpt)
ok("guess: plain sk- is Codex", AssistKeyFormat.guess("sk-FICTIONAL0123456789abcdef") == .chatgpt)
ok("guess: sk-svcacct- is Codex", AssistKeyFormat.guess("sk-svcacct-FICTIONAL0123456789") == .chatgpt)
ok("guess: spaces and line ends around it do not matter", AssistKeyFormat.guess("  \n" + CLAUDE + "\n") == .claude)
ok("guess: anything else is no guess", AssistKeyFormat.guess(OTHER) == nil && AssistKeyFormat.guess("") == nil && AssistKeyFormat.guess("ant-sk-x") == nil)

// ---- the mask: the kind and the last four, never more
let mC = AssistKeyFormat.masked(CLAUDE), mO = AssistKeyFormat.masked(OPENAI), mX = AssistKeyFormat.masked(OTHER)
ok("mask: Claude shows its kind and last four", mC == "sk-ant-" + AssistKeyFormat.dots + "WXYZ")
ok("mask: OpenAI shows its kind and last four", mO == "sk-proj-" + AssistKeyFormat.dots + "QRST")
ok("mask: an unknown kind shows dots and last four", mX == AssistKeyFormat.dots + "LMNO")
ok("mask: an invalid key shows only dots", AssistKeyFormat.masked("short") == AssistKeyFormat.dots && AssistKeyFormat.masked(CLAUDE + " x") == AssistKeyFormat.dots)
ok("mask: never more than 4 characters of the secret part", [mC, mO, mX].allSatisfy { m in
  let body = m.replacingOccurrences(of: AssistKeyFormat.dots, with: "|").split(separator: "|").last.map(String.init) ?? ""
  return body.count <= 4 })
ok("mask: no 8 characters of the key's body in a row", [(CLAUDE, mC), (OPENAI, mO), (OTHER, mX)].allSatisfy { k, m in
  let body = String(k.dropFirst(8))
  return (0...(body.count - 8)).allSatisfy { i in !m.contains(String(body.dropFirst(i).prefix(8))) } })

// ---- the steps
var f = AssistLinkFlow()
ok("starts hidden", f.step == .hidden && !f.visible)
ok("open: checks sign ins first, takes the keyboard, a soft cue", f.send(.open(nil)) == [.cue(.open), .takeKeyboard, .checkLogins] && f.step == .checking)
ok("open twice: nothing more", f.send(.open(nil)) == [] && f.step == .checking)
_ = f.send(.checked([]))
ok("no sign in: straight to the paste step", f.step == .paste && f.found.isEmpty)
ok("a late check answer is ignored", f.send(.checked([.claude])) == [] && f.step == .paste)
ok("a wrong paste: stays, says why, shakes, forgets it", f.send(.submit("not a key")) == [.clearSecret, .shake] && f.step == .paste && f.line == AssistLinkWords.badKey && f.shakes == 1)
ok("a good paste: keep it, guess, mask, then pick", f.send(.submit(CLAUDE)) == [.keepSecret] && f.step == .pick && f.guess == .claude && f.masked == mC && f.line.isEmpty)
ok("the flow never stores the key itself", !String(describing: f).contains("FICTIONAL"))
ok("apple is never a pick", f.send(.pick(.apple)) == [] && f.step == .pick)
ok("pick: store under that provider and forget the copy", f.send(.pick(.chatgpt)) == [.storeKey(.chatgpt), .clearSecret] && f.step == .saving && f.linked == .chatgpt && f.savedKey)
ok("a sign in answer does not finish a key save (separate receipts)", f.send(.verified(.chatgpt, true)) == [] && f.step == .saving)
ok("a receipt for another provider is ignored", f.send(.stored(.claude, true)) == [] && f.step == .saving)
ok("stored: done, keyboard back, hold then settle", f.send(.stored(.chatgpt, true)) == [.cue(.done), .giveBackKeyboard, .holdThenSettle] && f.step == .done && f.savedKey && f.linked == .chatgpt)
ok("settled: back into the island", f.send(.settled) == [.clearSecret, .giveBackKeyboard, .collapse] && f.step == .hidden)

var g = AssistLinkFlow()
_ = g.send(.open(nil)); _ = g.send(.checked([.chatgpt, .apple, .claude]))
ok("sign ins found: a step of their own, Claude then Codex, never apple", g.step == .found && g.found == [.claude, .chatgpt])
ok("use a sign in that was not found: nothing", { var h = AssistLinkFlow(); _ = h.send(.open(nil)); _ = h.send(.checked([.claude])); return h.send(.useLogin(.chatgpt)) == [] }())
ok("use a sign in: verified again, as a sign in receipt", g.send(.useLogin(.claude)) == [.verifyLogin(.claude)] && g.step == .saving && !g.savedKey)
ok("a key receipt does not finish a sign in", g.send(.stored(.claude, true)) == [] && g.step == .saving)
ok("the sign in failed: says so, error cue", g.send(.verified(.claude, false)) == [.cue(.error)] && g.step == .failed && g.line == AssistLinkWords.loginFailed)
ok("try again: the paste step, field cleared, keyboard", g.send(.retry) == [.clearSecret, .takeKeyboard] && g.step == .paste)
var u = AssistLinkFlow(); _ = u.send(.open(nil)); _ = u.send(.checked([.claude]))
ok("or use a key instead of the sign in", u.send(.useKey) == [.clearSecret, .takeKeyboard] && u.step == .paste)
_ = u.send(.submit(OTHER))
ok("no guess: nothing pre-selected", u.step == .pick && u.guess == nil)
ok("no guess from the key: Settings' own Link button decides", { var v = AssistLinkFlow(); _ = v.send(.open(.chatgpt)); _ = v.send(.checked([])); _ = v.send(.submit(OTHER)); return v.guess == .chatgpt }())
ok("the key's shape wins over the hint", { var v = AssistLinkFlow(); _ = v.send(.open(.chatgpt)); _ = v.send(.checked([])); _ = v.send(.submit(CLAUDE)); return v.guess == .claude }())
_ = u.send(.pick(.claude))
ok("the key was not saved: says so", u.send(.stored(.claude, false)) == [.cue(.error)] && u.step == .failed && u.line == AssistLinkWords.saveFailed)

var s = AssistLinkFlow(); _ = s.send(.open(nil))
ok("a slow check never holds the card", s.send(.checkSlow) == [] && s.step == .paste)

for step in ["checking", "paste", "pick", "saving", "failed", "found", "done"] {
  var e = AssistLinkFlow(); _ = e.send(.open(nil))
  switch step {
  case "paste": _ = e.send(.checked([]))
  case "pick": _ = e.send(.checked([])); _ = e.send(.submit(CLAUDE))
  case "saving": _ = e.send(.checked([])); _ = e.send(.submit(CLAUDE)); _ = e.send(.pick(.claude))
  case "failed": _ = e.send(.checked([])); _ = e.send(.submit(CLAUDE)); _ = e.send(.pick(.claude)); _ = e.send(.stored(.claude, false))
  case "found": _ = e.send(.checked([.claude]))
  case "done": _ = e.send(.checked([])); _ = e.send(.submit(CLAUDE)); _ = e.send(.pick(.claude)); _ = e.send(.stored(.claude, true))
  default: break
  }
  var x = e
  ok("Escape on \(step): forgets the key, keyboard back, back into the island", x.send(.escape) == [.clearSecret, .giveBackKeyboard, .collapse] && x.step == .hidden)
  var b = e
  ok("1Password or Signal in front on \(step): gone at once", b.send(.blocked) == [.clearSecret, .giveBackKeyboard, .hideNow] && b.step == .hidden)
}
var hidden = AssistLinkFlow()
ok("Escape while hidden: not used", hidden.send(.escape) == [] && hidden.send(.close) == [])
ok("blocked while hidden: forgets and ends any way back still playing", hidden.send(.blocked) == [.clearSecret, .hideNow])
// Master 1.88 (review finding 2): Escape or settled starts the way back with the step already hidden; 1Password or Signal coming
// forward during it must still end it at once (window out, monitors gone), not wait for the animation.
for start in ["escape", "settled"] {
  var c = AssistLinkFlow(); _ = c.send(.open(nil)); _ = c.send(.checked([]))
  if start == "escape" { _ = c.send(.escape) } else { _ = c.send(.submit(CLAUDE)); _ = c.send(.pick(.claude)); _ = c.send(.stored(.claude, true)); _ = c.send(.settled) }
  ok("1Password or Signal during the way back after \(start): gone at once", c.step == .hidden && c.send(.blocked).contains(.hideNow))
}

// Master 1.88 (review finding 8): a sign in found at once is not hidden by a slow check of the other one
var s8 = AssistLinkFlow(); _ = s8.send(.open(nil))
ok("one sign in found while the other is checked: still checking", s8.send(.oneFound(.claude)) == [] && s8.step == .checking && s8.found == [.claude])
ok("apple is never found", s8.send(.oneFound(.apple)) == [] && s8.found == [.claude])
_ = s8.send(.checkSlow)
ok("the wait runs out: the sign in already found is offered, not the paste step", s8.step == .found && s8.found == [.claude])
ok("the slow check's late answer is ignored", s8.send(.checked([.claude, .chatgpt])) == [] && s8.found == [.claude])
var s8b = AssistLinkFlow(); _ = s8b.send(.open(nil)); _ = s8b.send(.oneFound(.chatgpt)); _ = s8b.send(.oneFound(.claude))
ok("both found one by one: Claude then Codex", s8b.found == [.claude, .chatgpt])
var s8c = AssistLinkFlow(); _ = s8c.send(.open(nil)); _ = s8c.send(.checkSlow)
ok("nothing found by the wait: the paste step as before", s8c.step == .paste && s8c.send(.oneFound(.claude)) == [] && s8c.step == .paste)

// ---- rules
// Master 1.88 (review finding 7): the assistant's Off switch governs the Mac's way in too
ok("a link message that says the assistant is On may open", AssistLinkRules.pageSaysOn(["type": "assist:link", "on": true, "vol": 0.4]))
ok("a link message without the switch, or with it Off, never opens", !AssistLinkRules.pageSaysOn(["type": "assist:link", "vol": 0.4])
   && !AssistLinkRules.pageSaysOn(["type": "assist:link", "on": false]) && !AssistLinkRules.pageSaysOn(["type": "assist:link", "on": "true"]))
ok("opens only unlocked, never over 1Password or Signal, Private hold or a locked screen",
   AssistLinkRules.mayOpen(unlocked: true, protectedFront: false, privateHold: false, screenLocked: false)
   && !AssistLinkRules.mayOpen(unlocked: false, protectedFront: false, privateHold: false, screenLocked: false)
   && !AssistLinkRules.mayOpen(unlocked: true, protectedFront: true, privateHold: false, screenLocked: false)
   && !AssistLinkRules.mayOpen(unlocked: true, protectedFront: false, privateHold: true, screenLocked: false)
   && !AssistLinkRules.mayOpen(unlocked: true, protectedFront: false, privateHold: false, screenLocked: true))
ok("the keyboard: only after a click in Master, never over 1Password or Signal, never in a test copy",
   AssistLinkRules.mayTakeKeyboard(openedByClick: true, protectedFront: false, test: false)
   && !AssistLinkRules.mayTakeKeyboard(openedByClick: false, protectedFront: false, test: false)
   && !AssistLinkRules.mayTakeKeyboard(openedByClick: true, protectedFront: true, test: false)
   && !AssistLinkRules.mayTakeKeyboard(openedByClick: true, protectedFront: false, test: true))
ok("the list goes first, faster under Reduce Motion", AssistLinkRules.listOut(reduce: false) == 0.24 && AssistLinkRules.listOut(reduce: true) == 0.12)
ok("Low Power Mode counts as Reduce Motion", AssistLinkRules.reduce(systemReduce: false, pageReduce: false, lowPower: true) && !AssistLinkRules.reduce(systemReduce: false, pageReduce: false, lowPower: false))

// ---- shapes: compact, sized to content, never the whole screen
let steps = AssistLinkStep.allCases.filter { $0 != .hidden }
ok("every card fits its window with room for the spring", steps.allSatisfy { st in [AssistLinkPlace.notch, .pill].allSatisfy { pl in
  let b = AssistLinkGeo.box(st, lineShown: true, place: pl, notchH: 38); return b.w <= AssistLinkGeo.panelW - 30 && b.h <= AssistLinkGeo.panelH - 30 } })
ok("no card is taller than 156 points even under the tallest notch", steps.allSatisfy { AssistLinkGeo.box($0, lineShown: true, place: .notch, notchH: 38).h <= 156 })
ok("no card is wider than 372 points", steps.allSatisfy { AssistLinkGeo.box($0, lineShown: true, place: .pill, notchH: 0).w <= 372 })
ok("small steps are small (checking, saving, done)", [AssistLinkStep.checking, .saving, .done].allSatisfy { AssistLinkGeo.content($0, lineShown: false).h <= 48 })
ok("the error line adds one line only", AssistLinkGeo.content(.paste, lineShown: true).h - AssistLinkGeo.content(.paste, lineShown: false).h <= 20)
ok("notch: flush with the top of the screen, round at the bottom", { let b = AssistLinkGeo.box(.paste, lineShown: false, place: .notch, notchH: 32); return b.top == 0 && b.bottom == 24 && b.h == 94 + 32 }())
ok("pill: round all round", { let b = AssistLinkGeo.box(.checking, lineShown: false, place: .pill, notchH: 0); return b.top == 24 && b.bottom == 24 }())
ok("a small card is never narrower than a wider island under it", AssistLinkGeo.box(.saving, lineShown: false, place: .notch, notchH: 32, islandW: 300).w == 300)
ok("a narrow island leaves the small card at its own width", AssistLinkGeo.box(.done, lineShown: false, place: .pill, notchH: 0, islandW: 200).w == 288)
ok("a very wide island never stretches a card past 372 points", AssistLinkGeo.box(.checking, lineShown: false, place: .pill, notchH: 0, islandW: 520).w == 372)
let isl = AssistLinkGeo.islandBox(w: 300, h: 62, place: .notch), card = AssistLinkGeo.box(.paste, lineShown: false, place: .notch, notchH: 32)
ok("morph: starts at the island and ends at the card", AssistLinkGeo.morph(isl, card, 0) == isl && AssistLinkGeo.morph(isl, card, 1) == card)
ok("morph: an overshoot stays sane", { let m = AssistLinkGeo.morph(card, isl, 1.2); return m.w >= 8 && m.h >= 8 && m.bottom <= m.h / 2 && m.top >= 0 }())
ok("squeeze: a breath in, anchored at the top", { let q = AssistLinkGeo.squeezed(isl, 1); return q.w < isl.w && q.h < isl.h && q.w > isl.w * 0.9 && q.top == isl.top }())
ok("rect: hangs from the window's top, centred", { let r = AssistLinkGeo.rect(card, dx: 0, growsUp: false); return r.y == 0 && abs(r.x + r.w / 2 - AssistLinkGeo.panelW / 2) < 0.001 }())
ok("rect: grows up from the bottom when the island was moved low", { let r = AssistLinkGeo.rect(card, dx: 0, growsUp: true); return r.y + r.h == AssistLinkGeo.panelH }())
ok("rect: never leaves the window", { let r = AssistLinkGeo.rect(card, dx: 999, growsUp: false); return r.x + r.w <= AssistLinkGeo.panelW && r.x >= 0 }())
let scr = (x: 0.0, y: 0.0, w: 1512.0, h: 982.0)
let top = AssistLinkGeo.panelFrame(island: (606, 920, 300, 62), screen: scr, menuBottom: 945)
ok("window: hangs from a top island, centred on it", !top.growsUp && top.y + AssistLinkGeo.panelH == 982 && abs(top.x + AssistLinkGeo.panelW / 2 - 756) < 0.001 && top.dx == 0)
let low = AssistLinkGeo.panelFrame(island: (100, 40, 330, 34), screen: scr, menuBottom: 945)
ok("window: a low island grows up and stays on screen", low.growsUp && low.y == 40 && low.x >= 4)
let none = AssistLinkGeo.panelFrame(island: nil, screen: scr, menuBottom: 945)
ok("window: no island, under the menu bar, centred", !none.growsUp && none.y + AssistLinkGeo.panelH <= 945 && abs(none.x + AssistLinkGeo.panelW / 2 - 756) < 0.001)
let edge = AssistLinkGeo.panelFrame(island: (1400, 920, 100, 34), screen: scr, menuBottom: 945)
ok("window: an island near the edge keeps the window on screen", edge.x + AssistLinkGeo.panelW <= 1512 - 4 + 0.001 && edge.dx > 0)
ok("the window covers under a fifth of a small screen", AssistLinkGeo.panelW * AssistLinkGeo.panelH < 0.2 * 1280 * 800)

// ---- motion
ok("spring: starts at 0, settles at 1", AssistLinkMotion.open.at(0) == 0 && abs(AssistLinkMotion.open.at(3) - 1) < 0.001)
ok("spring: the open overshoots a little, under 10 percent", { let peak = stride(from: 0.0, through: 1.5, by: 1.0 / 120).map { AssistLinkMotion.open.at($0) }.max()!; return peak > 1.0 && peak < 1.1 }())
ok("spring: closing barely overshoots", stride(from: 0.0, through: 1.5, by: 1.0 / 120).map { AssistLinkMotion.close.at($0) }.max()! < 1.01)
ok("spring: settles within a second", AssistLinkMotion.open.settle < 1 && AssistLinkMotion.step.settle < 1 && AssistLinkMotion.close.settle < 1)
ok("reduce: eased, no overshoot, done in 0.2 s", AssistLinkMotion.eased(0) == 0 && AssistLinkMotion.eased(0.2) == 1 && stride(from: 0.0, through: 0.3, by: 0.01).allSatisfy { AssistLinkMotion.eased($0) <= 1 })
ok("fill: fades in on the way out, fades out on the way back", AssistLinkMotion.fill(0, closing: false) == 0 && AssistLinkMotion.fill(0.2, closing: false) == 1 && AssistLinkMotion.fill(1, closing: true) == 0 && AssistLinkMotion.fill(0.5, closing: true) == 1)
ok("words: never both fully there at once", stride(from: 0.0, through: 1.0, by: 0.05).allSatisfy { AssistLinkMotion.oldWords($0) + AssistLinkMotion.newWords($0) <= 1.0001 })

// ---- frame checks
let w = 6, h = 4
var a = [UInt8](repeating: 0, count: w * h * 4), b2 = a
ok("frames: the same picture has no change", AssistLinkFrames.changed(a, b2, w: w, h: h) == nil)
b2[(2 * w + 3) * 4 + 1] = 200; b2[(1 * w + 1) * 4] = 9
let c = AssistLinkFrames.changed(a, b2, w: w, h: h)
ok("frames: the box of what changed", c.map { $0 == (1, 1, 3, 2) } == true)
b2[(1 * w + 1) * 4] = 2
ok("frames: a tiny difference is ignored", AssistLinkFrames.changed(a, b2, w: w, h: h).map { $0 == (3, 2, 3, 2) } == true)
ok("frames: inside", AssistLinkFrames.inside((1, 1, 3, 2), (0, 0, 5, 3)) && !AssistLinkFrames.inside((0, 0, 5, 3), (1, 1, 3, 2)))
a[(2 * w + 2) * 4] = 255
ok("frames: an empty band is found", AssistLinkFrames.emptyBand(a, w: w, box: (0, 0, 5, 3), inset: 0) == 2)

// ---- words
ok("the task title is the one the developer asked for", AssistLinkWords.title == "Enter Claude or Codex API key")
ok("no dashes in any line", AssistLinkWords.all.allSatisfy { !$0.contains("\u{2014}") && !$0.contains("\u{2013}") })
ok("every line is short", AssistLinkWords.all.allSatisfy { !$0.isEmpty && $0.count <= 60 })
ok("no line mentions 1Password or Signal", AssistLinkWords.all.allSatisfy { !$0.lowercased().contains("1password") && !$0.lowercased().contains("signal") })
ok("the two pick buttons say what they are", AssistLinkWords.isClaude == "This is Claude" && AssistLinkWords.isCodex == "This is Codex")

print("\(n - bad)/\(n) passed")
exit(bad == 0 ? 0 : 1)
