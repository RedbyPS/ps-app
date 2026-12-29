// Self test for Connect Claude or Codex on the island (Master 1.87, AssistLink.swift), in the island area (PS_SELFTEST_ONLY=island).
// A fake backend only: no Keychain, no claude or codex program, no network, a fictional key. The test copy never makes the real
// window (AssistLink.ensurePanel), so nothing is ever on screen or takes the keyboard.
//
// Frames: every transition (open, each step, a wrong key, an error, success, Escape, the way back after success) is drawn frame by
// frame at 60 per second from the same view the screen uses, at the same spring values SwiftUI passes through, with the card
// hanging from the notch and from the pill. Each frame is compared with the first: no pixel may change outside the card's own
// rectangle over the whole move. Pictures, GIFs and a summary go to <dir>/link-frames.
import AppKit
import ImageIO
import SwiftUI
import WebKit

final class AssistLinkFake: AssistLinkBackend {
  var logins: [AssistPick] = []
  var storeOK = true
  var verifyOK = true
  var checks = 0
  var stored: [(AssistPick, String)] = []
  var verified: [AssistPick] = []
  /// Master 1.88: with `slowSecond`, the first sign in is found at once and the whole check takes longer than the card waits.
  var slowSecond = false
  func checkLogins(each: @escaping (AssistPick) -> Void, _ done: @escaping ([AssistPick]) -> Void) {
    checks += 1; let l = logins
    if slowSecond, let first = l.first {
      DispatchQueue.main.async { each(first) }
      DispatchQueue.main.asyncAfter(deadline: .now() + AssistLinkRules.checkWait + 1.5) { done(l) }
      return
    }
    DispatchQueue.main.async { done(l) }
  }
  func store(_ p: AssistPick, key: String, _ done: @escaping (Bool) -> Void) { stored.append((p, key)); let ok = storeOK; DispatchQueue.main.async { done(ok) } }
  func verify(_ p: AssistPick, _ done: @escaping (Bool) -> Void) { verified.append(p); let ok = verifyOK; DispatchQueue.main.async { done(ok) } }
}

enum AssistLinkSelfTest {
  static let KEY = "sk-ant-api03-FICTIONALselftest0123456789abcdWXYZ"

  static func run(_ dir: String, _ done: @escaping () -> Void) {
    let L = AssistLink.shared
    let keep = L.backend
    let fake = AssistLinkFake()
    L.backend = fake
    L.testReset()
    var r: [(String, Bool)] = []
    func later(_ s: Double, _ f: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: f) }
    func finish() {
      r.append(("log-never-holds-the-key", L.log.allSatisfy { !$0.contains("FICTIONAL") && !$0.contains("sk-") && !$0.contains("WXYZ") }))
      r.append(("no-window-in-a-test-copy", !L.holdsKeyboard))
      r += frames(dir)
      L.backend = keep
      L.testReset()
      print("ASSIST LINK CHECK:", r.map { "\($0.0)=\($0.1 ? "ok" : "FAIL")" }.joined(separator: " "))
      done()
    }

    Protected.simulate(front: true, signal: false)
    L.open(nil, volume: 0) { true }
    r.append(("never-opens-over-1password-or-signal", !L.isUp && fake.checks == 0))
    Protected.simulate(front: false, signal: false)
    L.open(nil, volume: 0) { false }
    r.append(("never-opens-locked", !L.isUp))
    L.open(nil, volume: 0) { true }
    r.append(("opens-and-checks-sign-ins-first", L.flow.step == .checking && fake.checks == 1))
    r.append(("never-takes-the-keyboard-in-a-test-copy", !L.holdsKeyboard))
    later(0.15) {
      r.append(("no-sign-in-paste-step", L.flow.step == .paste))
      L.submitted("not a key")
      r.append(("wrong-key-stays-and-says-why", L.flow.step == .paste && L.flow.line == AssistLinkWords.badKey && !L.testPending))
      L.submitted("  " + KEY + "\n")
      r.append(("good-key-pick-step-claude-preselected", L.flow.step == .pick && L.flow.guess == .claude && L.testPending))
      let shown = L.model.look.flow.masked
      r.append(("card-shows-only-kind-and-last-four", shown == "sk-ant-" + AssistKeyFormat.dots + "WXYZ" && !shown.contains("FICTIONAL")))
      L.event(.pick(.claude))
      r.append(("key-forgotten-as-it-goes-to-the-keychain", !L.testPending && L.flow.step == .saving))
      later(0.15) {
        r.append(("stored-once-exact-key-under-claude", fake.stored.count == 1 && fake.stored[0].0 == .claude && fake.stored[0].1 == KEY))
        r.append(("done-is-a-key-receipt-not-a-sign-in", L.flow.step == .done && L.flow.savedKey && fake.verified.isEmpty))
        later(AssistLinkRules.doneHold + 0.25) {
          r.append(("done-goes-back-into-the-island", !L.isUp))
          fake.logins = [.claude]
          L.open(nil, volume: 0) { true }
          later(0.15) {
            r.append(("sign-in-found-step", L.flow.step == .found && L.flow.found == [.claude]))
            L.event(.useLogin(.claude))
            later(0.15) {
              r.append(("sign-in-is-its-own-receipt", L.flow.step == .done && !L.flow.savedKey && fake.verified == [.claude] && fake.stored.count == 1))
              r.append(("escape-on-done", L.escape() && !L.isUp))
              fake.logins = []
              L.open(nil, volume: 0) { true }
              later(0.15) {
                L.submitted(KEY)
                r.append(("key-held-until-pick", L.testPending))
                r.append(("escape-closes-and-forgets", L.escape() && !L.isUp && !L.testPending))
                r.append(("escape-unused-when-closed", !L.escape()))
                // Master 1.88 (review finding 2): the way back is still playing; 1Password or Signal now ends it at once.
                Protected.simulate(front: true, signal: true)
                r.append(("way-back-ends-at-once-for-1password-or-signal", !L.testTearing && L.log.last == "hidden"))
                Protected.simulate(front: false, signal: false)
                L.open(nil, volume: 0) { true }
                later(0.15) {
                  L.submitted(KEY)
                  Protected.simulate(front: true, signal: true)   // main.swift's Protected.onChange closes the card at once
                  r.append(("gone-at-once-for-1password-or-signal", !L.isUp && !L.testPending))
                  Protected.simulate(front: false, signal: false)
                  fake.storeOK = false
                  L.open(.chatgpt, volume: 0) { true }
                  later(0.15) {
                    L.submitted("FICTIONALplainkey0123456789abcdefLMNO")
                    r.append(("settings-hint-preselects-when-the-key-says-nothing", L.flow.guess == .chatgpt))
                    L.event(.pick(.chatgpt))
                    later(0.15) {
                      r.append(("save-failure-says-so", L.flow.step == .failed && L.flow.line == AssistLinkWords.saveFailed))
                      L.event(.retry)
                      r.append(("try-again-paste-step", L.flow.step == .paste))
                      _ = L.escape()
                      // Master 1.88 (review finding 8): Claude found at once, the Codex check slower than the card waits.
                      fake.logins = [.claude]; fake.slowSecond = true
                      later(0.5) {
                        L.open(nil, volume: 0) { true }
                        later(AssistLinkRules.checkWait + 0.4) {
                          r.append(("slow-second-check-still-offers-the-sign-in-found", L.flow.step == .found && L.flow.found == [.claude]))
                          _ = L.escape()
                          fake.slowSecond = false
                          later(1.6) { finish() }   // the slow fake's late answer lands on a closed card and is ignored
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  // MARK: - the Tab list's way out (the page's own animation, frozen at fixed times)

  /// The list's lift as Connect sends it away, at 0, 60, 120, 180 and 240 ms (CSS paused at each time). The window's own fade
  /// (main.swift connectLink) runs on top of this on screen; it is not in these pictures.
  static func listLeave(_ webView: WKWebView, _ dir: String, _ done: @escaping () -> Void) {
    let out = "\(dir)/link-frames/list-leave"
    try? FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
    let times = [0, 60, 120, 180, 240]
    func step(_ i: Int) {
      guard i < times.count else {
        webView.evaluateJavaScript("document.documentElement.classList.remove('as-leaving');var s=document.getElementById('as-leave-test');if(s)s.remove()") { _, _ in
          webView.evaluateJavaScript("JSON.stringify({leave: !!document.styleSheets && [...document.styleSheets].some(function(s){try{return [...s.cssRules].some(function(r){return String(r.cssText).indexOf('as-list-out')>=0})}catch(e){return false}})})") { v, _ in
            print("ASSIST LINK LIST LEAVE:", v ?? "nothing")
            done()
          }
        }
        return
      }
      let css = "html.as-leaving .tm-overlay .tm-inner,html.as-leaving .assist-link-offer{animation-play-state:paused!important;animation-delay:-\(times[i])ms!important}"
      let js = "document.documentElement.classList.add('as-leaving');var s=document.getElementById('as-leave-test');if(!s){s=document.createElement('style');s.id='as-leave-test';document.head.appendChild(s)};s.textContent=\(String(reflecting: css))"
      webView.evaluateJavaScript(js) { _, _ in
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
          SelfTest.snap(webView, "\(out)/list-\(String(format: "%03d", times[i]))ms.png") { step(i + 1) }
        }
      }
    }
    step(0)
  }

  // MARK: - frames

  struct Transition {
    var name: String
    var from: AssistLinkBox, to: AssistLinkBox
    var fromStep: AssistLinkStep, toStep: AssistLinkStep
    var fromFlow: AssistLinkFlow, flow: AssistLinkFlow
    var kind: AssistLinkKind
    var spring: AssistLinkSpring
    var length: Double
    var shake = false
    var tick = false
  }

  static let CW: CGFloat = 480, CH: CGFloat = 250

  static func frames(_ dir: String) -> [(String, Bool)] {
    let root = "\(dir)/link-frames"
    try? FileManager.default.createDirectory(atPath: root, withIntermediateDirectories: true)
    var r: [(String, Bool)] = []
    var summary: [[String: Any]] = []
    var fCheck = AssistLinkFlow(); _ = fCheck.send(.open(nil))
    var fPaste = fCheck; _ = fPaste.send(.checked([]))
    var fBad = fPaste; _ = fBad.send(.submit("not a key"))
    var fPick = fPaste; _ = fPick.send(.submit(KEY))
    var fSave = fPick; _ = fSave.send(.pick(.claude))
    var fDone = fSave; _ = fDone.send(.stored(.claude, true))
    var fFail = fSave; _ = fFail.send(.stored(.claude, false))
    let menuH: CGFloat = 24, notchH: CGFloat = 32
    for place in [AssistLinkPlace.notch, .pill] {
      let nh = place == .notch ? Double(notchH) : 0
      let py: CGFloat = place == .notch ? 0 : menuH + 6
      let island = place == .notch ? AssistLinkGeo.islandBox(w: 300, h: Double(notchH) + 30, place: .notch) : AssistLinkGeo.islandBox(w: 330, h: 34, place: .pill)
      func box(_ s: AssistLinkStep, _ f: AssistLinkFlow) -> AssistLinkBox { AssistLinkGeo.box(s, lineShown: !f.line.isEmpty, place: place, notchH: nh, islandW: island.w) }
      let O = AssistLinkMotion.open, S = AssistLinkMotion.step, C = AssistLinkMotion.close
      let list: [Transition] = [
        Transition(name: "1-open", from: island, to: box(.checking, fCheck), fromStep: .hidden, toStep: .checking, fromFlow: AssistLinkFlow(), flow: fCheck, kind: .open, spring: O, length: AssistLinkMotion.squeezeFor + O.settle),
        Transition(name: "2-step-paste", from: box(.checking, fCheck), to: box(.paste, fPaste), fromStep: .checking, toStep: .paste, fromFlow: fCheck, flow: fPaste, kind: .step, spring: S, length: S.settle),
        Transition(name: "3-wrong-key", from: box(.paste, fBad), to: box(.paste, fBad), fromStep: .paste, toStep: .paste, fromFlow: fBad, flow: fBad, kind: .step, spring: S, length: 0.4, shake: true),
        Transition(name: "4-step-pick", from: box(.paste, fPaste), to: box(.pick, fPick), fromStep: .paste, toStep: .pick, fromFlow: fPaste, flow: fPick, kind: .step, spring: S, length: S.settle),
        Transition(name: "5-step-saving", from: box(.pick, fPick), to: box(.saving, fSave), fromStep: .pick, toStep: .saving, fromFlow: fPick, flow: fSave, kind: .step, spring: S, length: S.settle),
        Transition(name: "6-success", from: box(.saving, fSave), to: box(.done, fDone), fromStep: .saving, toStep: .done, fromFlow: fSave, flow: fDone, kind: .step, spring: S, length: max(S.settle, 0.55), tick: true),
        Transition(name: "7-error", from: box(.saving, fSave), to: box(.failed, fFail), fromStep: .saving, toStep: .failed, fromFlow: fSave, flow: fFail, kind: .step, spring: S, length: S.settle),
        Transition(name: "8-escape-cancel", from: box(.pick, fPick), to: island, fromStep: .pick, toStep: .hidden, fromFlow: fPick, flow: fPick, kind: .close, spring: C, length: C.settle),
        Transition(name: "9-collapse-after-success", from: box(.done, fDone), to: island, fromStep: .done, toStep: .hidden, fromFlow: fDone, flow: fDone, kind: .close, spring: C, length: C.settle),
      ]
      for tr in list {
        let out = "\(root)/\(place.rawValue)-\(tr.name)"
        try? FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
        var imgs: [CGImage] = []
        var first: [UInt8] = [], w = 0, h = 0
        var area = (x0: Int.max, y0: Int.max, x1: -1, y1: -1)
        var worst: (x0: Int, y0: Int, x1: Int, y1: Int)?
        var inside = true
        var last: [UInt8] = []
        let count = Int((tr.length + 2.0 / 60) * 60) + 1
        for i in 0..<count {
          let t = Double(i) / 60
          var p = 1.0, sq = 0.0, rv = 1.0, shake: CGFloat = 0, tick: CGFloat = tr.tick ? 0 : 1
          if tr.kind == .open {
            let s = AssistLinkMotion.squeezeFor
            let e = min(1, t / s), eo = 1 - (1 - e) * (1 - e)
            p = t < s ? 0 : tr.spring.at(t - s)
            sq = t < s ? eo : 1 - tr.spring.at(t - s)
            rv = eo
          } else if tr.shake {
            shake = CGFloat(min(1, t / 0.36))
          } else {
            p = tr.spring.at(t)
          }
          if tr.tick { let x = max(0, min(1, (t - 0.12) / 0.38)); tick = CGFloat(1 - (1 - x) * (1 - x)) }
          let look = AssistLinkLook(from: tr.from, to: tr.to, fromStep: tr.fromStep, toStep: tr.toStep, fromFlow: tr.fromFlow, flow: tr.flow,
                                    kind: tr.kind, place: place, notchH: nh, growsUp: false, dx: 0)
          let m = AssistLinkModel(); m.shake = shake; m.tick = tick
          let v = ZStack(alignment: .topLeading) {
            backdrop(place, island: island, menuH: menuH, notchH: notchH)
            AssistLinkCard(look: look, p: p, squeeze: sq, reveal: rv, m: m, act: AssistLinkActions(), preview: KEY)
              .offset(x: (CW - CGFloat(AssistLinkGeo.panelW)) / 2, y: py)
          }.frame(width: CW, height: CH, alignment: .topLeading)
          guard let rep = render(v), let cg = rep.cgImage else { inside = false; continue }
          let px = rgba(cg)
          w = cg.width; h = cg.height
          let scale = Double(w) / Double(CW)
          // The card's rectangle at this value (with the squeeze when opening), in pixels, plus 2 points for edge smoothing.
          let from = tr.kind == .open ? AssistLinkGeo.squeezed(tr.from, sq) : tr.from
          let b = AssistLinkGeo.rect(AssistLinkGeo.morph(from, tr.to, p), dx: 0, growsUp: false)
          let ox = Double(CW) / 2 - AssistLinkGeo.panelW / 2 + b.x, oy = Double(py) + b.y
          area = (min(area.x0, Int(((ox - 2) * scale).rounded(.down))), min(area.y0, Int(((oy - 2) * scale).rounded(.down))),
                  max(area.x1, Int(((ox + b.w + 2) * scale).rounded(.up))), max(area.y1, Int(((oy + b.h + 2) * scale).rounded(.up))))
          // The island underneath is part of the moving area too (the card covers and uncovers it).
          let iw = island.w, ih = island.h
          let ix = Double(CW) / 2 - iw / 2, iy = Double(py)
          area = (min(area.x0, Int(((ix - 2) * scale).rounded(.down))), min(area.y0, Int(((iy - 2) * scale).rounded(.down))),
                  max(area.x1, Int(((ix + iw + 2) * scale).rounded(.up))), max(area.y1, Int(((iy + ih + 2) * scale).rounded(.up))))
          if i == 0 { first = px } else if let c = AssistLinkFrames.changed(first, px, w: w, h: h) {
            worst = worst.map { (min($0.x0, c.x0), min($0.y0, c.y0), max($0.x1, c.x1), max($0.y1, c.y1)) } ?? c
          }
          if !last.isEmpty, let c = AssistLinkFrames.changed(last, px, w: w, h: h) {
            worst = worst.map { (min($0.x0, c.x0), min($0.y0, c.y0), max($0.x1, c.x1), max($0.y1, c.y1)) } ?? c
          }
          last = px
          imgs.append(cg)
          if i % 2 == 0 || i == count - 1, let png = rep.representation(using: .png, properties: [:]) {
            try? png.write(to: URL(fileURLWithPath: "\(out)/f\(String(format: "%03d", i)).png"))
          }
        }
        if let wst = worst { inside = inside && AssistLinkFrames.inside(wst, area) }
        gif(imgs, "\(root)/\(place.rawValue)-\(tr.name).gif")
        // Sized to content: the settled card has no empty band taller than 24 points below the notch.
        var band = 0
        if tr.kind != .close, tr.toStep != .hidden, !last.isEmpty {
          let scale = Double(w) / Double(CW)
          let b = AssistLinkGeo.rect(tr.to, dx: 0, growsUp: false)
          let top = Double(py) + b.y + nh
          let bx = (Int(((Double(CW) / 2 - AssistLinkGeo.panelW / 2 + b.x) * scale).rounded(.up)), Int((top * scale).rounded(.up)),
                    Int(((Double(CW) / 2 - AssistLinkGeo.panelW / 2 + b.x + b.w) * scale).rounded(.down)) - 1, Int(((Double(py) + b.y + b.h) * scale).rounded(.down)) - 1)
          band = Int(Double(AssistLinkFrames.emptyBand(last, w: w, box: bx, inset: Int(14 * scale))) / scale)
        }
        let compact = band <= 24 && tr.to.h <= 156 && tr.to.w <= 372
        r.append(("frames-\(place.rawValue)-\(tr.name)-nothing-moves-outside-the-card", inside && imgs.count == count))
        r.append(("frames-\(place.rawValue)-\(tr.name)-compact", compact))
        summary.append(["placement": place.rawValue, "transition": tr.name, "frames": imgs.count, "seconds": Double(count - 1) / 60,
                        "pixels": [w, h], "animatedArea": [area.x0, area.y0, area.x1, area.y1],
                        "changedBox": worst.map { [$0.x0, $0.y0, $0.x1, $0.y1] } ?? [],
                        "changedInsideArea": inside, "cardEnd": [tr.to.w, tr.to.h], "emptyBandPoints": band])
      }
    }
    if let d = try? JSONSerialization.data(withJSONObject: summary, options: [.prettyPrinted, .sortedKeys]) {
      try? d.write(to: URL(fileURLWithPath: "\(root)/summary.json"))
    }
    return r
  }

  /// A fictional top of a screen: a wallpaper, the menu bar with made up menus, the camera notch, and the island at rest.
  @ViewBuilder static func backdrop(_ place: AssistLinkPlace, island: AssistLinkBox, menuH: CGFloat, notchH: CGFloat) -> some View {
    let bar = place == .notch ? notchH : menuH
    ZStack(alignment: .top) {
      LinearGradient(colors: [Color(red: 0.36, green: 0.55, blue: 0.86), Color(red: 0.93, green: 0.62, blue: 0.48)], startPoint: .topLeading, endPoint: .bottomTrailing)
      Color(white: 0.96).frame(height: bar)
      HStack {
        Text("File   Edit   View").font(.system(size: 12.5, weight: .medium)).foregroundColor(.black.opacity(0.85))
        Spacer()
        Text("Wed 9 Dec  21:30").font(.system(size: 12, weight: .medium)).foregroundColor(.black.opacity(0.85))
      }.padding(.horizontal, 10).frame(height: bar)
      if place == .notch {
        IslandShape(top: 0, bottom: CGFloat(island.bottom)).fill(Color.black).frame(width: CGFloat(island.w), height: CGFloat(island.h))
      } else {
        IslandShape(top: CGFloat(island.top), bottom: CGFloat(island.bottom)).fill(Color.black).frame(width: CGFloat(island.w), height: CGFloat(island.h))
          .padding(.top, menuH + 6)
      }
    }
    .frame(width: CW, height: CH)
  }

  /// Drawn in a parked window of its own, never shown (the screen check would catch a window ImageRenderer opens).
  static func render<V: View>(_ v: V) -> NSBitmapImageRep? {
    let pw = NSPanel(contentRect: NSRect(x: 0, y: 0, width: CW, height: CH), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    pw.alphaValue = 0
    let host = NSHostingView(rootView: v)
    host.frame = NSRect(x: 0, y: 0, width: CW, height: CH)
    pw.contentView = host
    host.layoutSubtreeIfNeeded()
    let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds)
    if let rep { host.cacheDisplay(in: host.bounds, to: rep) }
    pw.contentView = nil
    return rep
  }

  /// The picture as sRGB RGBA bytes, top row first.
  static func rgba(_ cg: CGImage) -> [UInt8] {
    let w = cg.width, h = cg.height
    var px = [UInt8](repeating: 0, count: w * h * 4)
    let cs = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
    px.withUnsafeMutableBytes { buf in
      if let ctx = CGContext(data: buf.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: cs,
                             bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) {
        ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
      }
    }
    return px
  }

  /// Every frame, played at a third of real speed so each step can be seen.
  static func gif(_ imgs: [CGImage], _ path: String) {
    guard !imgs.isEmpty, let d = CGImageDestinationCreateWithURL(URL(fileURLWithPath: path) as CFURL, "com.compuserve.gif" as CFString, imgs.count, nil) else { return }
    CGImageDestinationSetProperties(d, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary)
    for (i, img) in imgs.enumerated() {
      let delay = i == imgs.count - 1 ? 0.8 : 0.05
      CGImageDestinationAddImage(d, img, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: delay]] as CFDictionary)
    }
    CGImageDestinationFinalize(d)
  }
}
