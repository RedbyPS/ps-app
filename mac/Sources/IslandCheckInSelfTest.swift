import AppKit
import SwiftUI
import ImageIO
import UniformTypeIdentifiers

// Master 1.87 self test of the check-ins out of the island (island area, called at the end of Island.selfTest). Two parts:
//  1. The frames: every frame of the morph is a pure function of t (IslandCheckInCore), so this draws the very frames the
//     animation shows, at 60 a second, over a fictional desktop (gradient, menu bar, a window with lines of text) on a fictional
//     1512x982 screen: out of a notch island, out of a floating pill, and the bedtime card out of the stand-in pill. Each frame is
//     compared with the desktop before it opened: nothing may change outside the morph's own area (the shape and its shadow) and
//     the island, and no dark pixel may appear outside the shape at that moment (no separate black box). The card's words must be
//     there at the end of the way out, and the last frame of the way back must be the desktop again. PNGs, a union of every
//     changed pixel, GIFs and the bounce back sound (as a WAV file, never played) are saved to the run folder.
//  2. The live stage in this test copy (parked off screen by ScreenGuard, never activated, never key): it does not open while
//     1Password or Signal is in front (simulated), opens and closes on its springs, is ordered out and tucked to 1x1 after close,
//     goes at once when 1Password or Signal comes to the front, and the bedtime card's buttons and yes box tell the page only
//     which button was used (nothing ends the day).
// No network, no sound played, no real keyboard (the yes box's key window is skipped in a test copy), no real window of the developer's.

struct TestPlace {
  var name: String
  var notch: Bool
  var menuBar: CGFloat
  var island: CGRect          // screen points, bottom left origin
  var top: CGFloat
  var bottom: CGFloat
}

struct TestDesk: View {
  var place: TestPlace
  var islandOpacity: Double
  var W: CGFloat, H: CGFloat
  var body: some View {
    let il = CGRect(x: place.island.minX, y: H - place.island.maxY, width: place.island.width, height: place.island.height)
    ZStack(alignment: .topLeading) {
      LinearGradient(colors: [Color(red: 0.36, green: 0.55, blue: 0.86), Color(red: 0.93, green: 0.62, blue: 0.48)], startPoint: .topLeading, endPoint: .bottomTrailing)
      // A fictional document window with lines of text, where the card lands (so a stray change there would show).
      RoundedRectangle(cornerRadius: 12).fill(Color(white: 0.985)).frame(width: 760, height: 520).offset(x: 376, y: 190)
      VStack(alignment: .leading, spacing: 9) {
        Text("Lumi Botanics homepage, draft 3").font(.system(size: 20, weight: .bold)).foregroundColor(Color(white: 0.15))
        ForEach(0..<14, id: \.self) { i in
          Text("Section \(i + 1): the hero, the proof, the offer and the frequently asked questions, written for busy readers.")
            .font(.system(size: 13)).foregroundColor(Color(white: 0.35)).lineLimit(1)
        }
      }.frame(width: 700, alignment: .leading).offset(x: 406, y: 220)
      Color(white: 0.96).frame(width: W, height: place.menuBar)
      HStack {
        Text("Master   File   Edit   View   Window   Help").font(.system(size: 13, weight: .medium)).foregroundColor(.black.opacity(0.85))
        Spacer()
        Text("Wed 9 Dec  22:41").font(.system(size: 12.5, weight: .medium)).foregroundColor(.black.opacity(0.85))
      }.padding(.horizontal, 18).frame(width: W, height: place.menuBar)
      ZStack {
        IslandShape(top: place.top, bottom: place.bottom).fill(Color.black)
        if place.notch {   // beside the camera: a dot and the time, as the notch look shows them
          HStack {
            Circle().fill(Color(red: 0.93, green: 0.31, blue: 0.53)).frame(width: 9, height: 9)
            Spacer()
            Text("30m").font(.system(size: 10, weight: .bold)).foregroundColor(.white)
          }.padding(.horizontal, 6)
        } else {
          Text("Send Lumi Botanics the homepage draft").font(.system(size: 11.5, weight: .semibold)).foregroundColor(.white).lineLimit(1).padding(.horizontal, 14)
        }
      }
      .frame(width: il.width, height: il.height)
      .offset(x: il.minX, y: il.minY)
      .opacity(islandOpacity)
    }
    .frame(width: W, height: H, alignment: .topLeading)
    .clipped()
  }
}

struct TestCamera: View {
  var W: CGFloat
  var body: some View { IslandShape(top: 0, bottom: 10).fill(Color.black).frame(width: 185, height: 32).offset(x: (W - 185) / 2) }
}

struct TestFrame: View {
  var place: TestPlace
  var islandOpacity: Double
  var stage: CGRect?          // screen points, bottom left origin
  var t: Double
  var shown: Double
  var morph: CheckInCore.Morph
  var content: AnyView
  var W: CGFloat, H: CGFloat
  var body: some View {
    ZStack(alignment: .topLeading) {
      TestDesk(place: place, islandOpacity: islandOpacity, W: W, H: H)
      if let s = stage {
        MorphLayer(t: t, morph: morph, content: content)
          .frame(width: s.width, height: s.height, alignment: .topLeading)
          .opacity(shown)
          .environment(\.colorScheme, .dark)
          .offset(x: s.minX, y: H - s.maxY)
      }
      if place.notch { TestCamera(W: W) }   // the hardware: above every window
    }
    .frame(width: W, height: H, alignment: .topLeading)
    .clipped()
  }
}

extension IslandCheckIn {
  static func selfTest(_ dir: String, _ done: @escaping () -> Void) {
    var r: [(String, Bool)] = []
    var info: [String] = []
    let W: CGFloat = 1512, H: CGFloat = 982
    let screen = CGRect(x: 0, y: 0, width: W, height: H)
    let out = "\(dir)/checkin"
    try? FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
    let places = [
      TestPlace(name: "notch", notch: true, menuBar: 37, island: CGRect(x: W / 2 - 120, y: H - 37, width: 240, height: 37), top: 0, bottom: 12),
      TestPlace(name: "pill", notch: false, menuBar: 24, island: CGRect(x: W / 2 - 115, y: H - 24 - 6 - 34, width: 230, height: 34), top: 17, bottom: 17),
      TestPlace(name: "bed-standin", notch: false, menuBar: 24, island: CheckInCore.standIn(screen: screen, menuBar: 24), top: 16, bottom: 16),
    ]
    // The progress card: fictional task, 30 minutes in, with all three history lines.
    let nowS = Date().timeIntervalSince1970
    let pd: [String: Any] = ["id": "t1", "title": "Send Lumi Botanics the homepage draft", "since": (nowS - 30 * 60) * 1000, "round": nowS * 1000, "every": 30, "est": 45,
                             "look": "ring", "on": true, "ask": false, "quiet": false, "hist": ["last": 42, "quick": 31, "avg": 38]]
    let p = IslandProgressCore.from(pd)
    let b = IslandProgressCore.Buzz(kind: .check, keys: [], minutes: 30, left: 15 * 60)
    let progress = p.map { IslandProgress.card($0, b, accent: Color(red: 0.93, green: 0.31, blue: 0.53)) { _ in } }
    let bedDict: [String: Any] = ["key": "2026-12-09T22:30:00.000Z", "title": "You've been going to bed late", "line": "42 minutes past your bedtime on average, the last 4 nights",
                                  "know": "I know what I'm doing", "bed": "I will go to bed right now", "type": "Type yes to carry on", "hint": "yes"]
    let bedCard = CheckInCore.bed(bedDict)
    let bedModel = BedModel()
    r.append(("cards-built", progress != nil && bedCard != nil))
    guard let progress, let bedCard else { live(r, info, done); return }
    let bedView = AnyView(BedCardView(c: bedCard, m: bedModel, accent: BedCheck.accent, know: {}, bed: {}, submit: {}))

    // One parked, never shown panel draws every frame (ImageRenderer would open a window of its own).
    let pw = NSPanel(contentRect: NSRect(x: 0, y: 0, width: W, height: H), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    pw.alphaValue = 0
    let host = NSHostingView(rootView: AnyView(EmptyView()))
    host.frame = NSRect(x: 0, y: 0, width: W, height: H)
    pw.contentView = host
    func render(_ v: AnyView) -> NSBitmapImageRep? {
      host.rootView = v
      host.layoutSubtreeIfNeeded()
      guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(W), pixelsHigh: Int(H), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
                                       isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: Int(W) * 4, bitsPerPixel: 32) else { return nil }
      rep.size = NSSize(width: W, height: H)
      host.cacheDisplay(in: host.bounds, to: rep)
      return rep
    }
    func save(_ rep: NSBitmapImageRep, _ name: String) {
      if let png = rep.representation(using: .png, properties: [:]) { try? png.write(to: URL(fileURLWithPath: "\(out)/\(name).png")) }
    }
    struct Seq { var place: TestPlace; var content: AnyView; var size: CGSize }
    let seqs = [Seq(place: places[0], content: progress.view, size: progress.size),
                Seq(place: places[1], content: progress.view, size: progress.size),
                Seq(place: places[2], content: bedView, size: CheckInCore.bedSize)]
    let step = 1.0 / 60
    let outEnd = CheckInCore.settle(CheckInCore.out) + 2 * step, backEnd = CheckInCore.settle(CheckInCore.back, eps: 0.004)
    let fadeIn = CheckInCore.handOver
    func easeOut(_ x: Double) -> Double { let c = min(1, max(0, x)); return 1 - (1 - c) * (1 - c) }

    var si = 0, warmed = false
    func nextSeq() {
      guard si < seqs.count else {
        pw.contentView = nil
        live(r, info, done)
        return
      }
      let sq = seqs[si]; si += 1
      let pl = sq.place
      let cardR = CheckInCore.middle(of: screen, size: sq.size)
      let stage = CheckInCore.stage(island: pl.island, card: cardR)
      let morph = CheckInCore.Morph(from: CheckInCore.local(pl.island, in: stage), to: CheckInCore.local(cardR, in: stage), fromTop: pl.top, fromBottom: pl.bottom)
      let stageTL = CGPoint(x: stage.minX, y: H - stage.maxY)
      func tl(_ x: CGRect) -> CGRect { x.offsetBy(dx: stageTL.x, dy: stageTL.y) }   // stage local to screen top left
      let allowed = tl(morph.area(0, CheckInCore.maxOver)).union(CGRect(x: pl.island.minX, y: H - pl.island.maxY, width: pl.island.width, height: pl.island.height).insetBy(dx: -2, dy: -2))
      let islandTL = CGRect(x: pl.island.minX, y: H - pl.island.maxY, width: pl.island.width, height: pl.island.height)
      // The first render of a fresh hosting view can come out before SwiftUI has laid the new root out (the whole
      // fictional desktop drawn offset), which made the first sequence's reference frame wrong. Render it once, let the
      // run loop turn, then start the sequence for real.
      if !warmed {
        warmed = true; si -= 1
        _ = render(AnyView(TestFrame(place: pl, islandOpacity: 1, stage: nil, t: 0, shown: 0, morph: morph, content: AnyView(EmptyView()), W: W, H: H)))
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { nextSeq() }
        return
      }
      guard let ref = render(AnyView(TestFrame(place: pl, islandOpacity: 1, stage: nil, t: 0, shown: 0, morph: morph, content: AnyView(EmptyView()), W: W, H: H))), let refData = ref.bitmapData else {
        r.append(("\(pl.name):render", false)); DispatchQueue.main.async { nextSeq() }; return
      }
      save(ref, "\(pl.name)-0-before")
      let Wi = Int(W), Hi = Int(H), bpr = ref.bytesPerRow
      var changed = [Bool](repeating: false, count: Wi * Hi)
      var outside = 0, boxes = 0, maxJump: CGFloat = 0, maxStep: CGFloat = 0, lastBox: CGRect? = nil, joinedEarly = true
      var gif: [CGImage] = []
      let crop = stage.intersection(screen).insetBy(dx: -24, dy: -24).intersection(screen)
      let cropTL = CGRect(x: crop.minX, y: H - crop.maxY, width: crop.width, height: crop.height).integral
      // frames: (phase, s, t, shown, island opacity)
      var frames: [(String, Double, Double, Double, Double)] = []
      var s = 0.0
      while s <= outEnd + fadeIn { frames.append(("out", s, s < fadeIn ? 0 : CheckInCore.tOut(s - fadeIn), easeOut(s / fadeIn), 1 - easeOut(s / fadeIn))); s += step }
      for i in 0..<20 { frames.append(("hold", Double(i) * step, 1, 1, 0)) }
      s = 0
      while s <= backEnd { frames.append(("back", s, CheckInCore.tBack(s), 1, 0)); s += step }
      frames.append(("after", 0, 0, 0, 1))
      let keep: Set<Int> = {
        var k = Set<Int>()
        for (i, f) in frames.enumerated() where f.0 == "out" && [0, 3, 6, 9, 12, 15, 18, 24, 30, 42].contains(Int((f.1 / step).rounded())) { k.insert(i) }
        if let i = frames.lastIndex(where: { $0.0 == "out" }) { k.insert(i) }
        for (i, f) in frames.enumerated() where f.0 == "back" && [0, 4, 8, 12, 16].contains(Int((f.1 / step).rounded())) { k.insert(i) }
        if let i = frames.lastIndex(where: { $0.0 == "back" }) { k.insert(i) }
        k.insert(frames.count - 1)
        return k
      }()
      var fi = 0
      var textOk = false, liftExact = false, afterSame = false
      // Lift off: t 0 with the stage fully drawn covers exactly the island, nothing else.
      if let lift = render(AnyView(TestFrame(place: pl, islandOpacity: 1, stage: stage, t: 0, shown: 1, morph: morph, content: sq.content, W: W, H: H))), let d = lift.bitmapData {
        var bad = 0
        let zone = islandTL.insetBy(dx: -1.5, dy: -1.5)
        for y in 0..<Hi { for x in 0..<Wi {
          let o = y * bpr + x * 4
          if max(abs(Int(d[o]) - Int(refData[o])), abs(Int(d[o + 1]) - Int(refData[o + 1])), abs(Int(d[o + 2]) - Int(refData[o + 2]))) > 6,
             !zone.contains(CGPoint(x: CGFloat(x) + 0.5, y: CGFloat(y) + 0.5)) { bad += 1 }
        } }
        liftExact = bad == 0
        info.append("\(pl.name)-liftoff-stray=\(bad)")
        save(lift, "\(pl.name)-1-liftoff-t0")
      }
      func one() {
        guard fi < frames.count else { finishSeq(); return }
        let f = frames[fi]
        let isAfter = f.0 == "after"
        let v = TestFrame(place: pl, islandOpacity: f.4, stage: isAfter ? nil : stage, t: f.2, shown: f.3, morph: morph, content: sq.content, W: W, H: H)
        if let rep = render(AnyView(v)), let d = rep.bitmapData {
          let shapeTL = tl(morph.at(f.2).rect).insetBy(dx: -2, dy: -2)
          var minX = Int.max, minY = Int.max, maxX = -1, maxY = -1, same = true
          // The drawn shape against the geometry (frames where only the shape is dark: the island handed over, fully shown).
          let measure = !isAfter && f.3 >= 0.999 && f.4 <= 0.001
          let cam = CGRect(x: (W - 185) / 2, y: 0, width: 185, height: 32).insetBy(dx: -1, dy: -1)
          for y in 0..<Hi { for x in 0..<Wi {
            let o = y * bpr + x * 4
            let dr = abs(Int(d[o]) - Int(refData[o])), dg = abs(Int(d[o + 1]) - Int(refData[o + 1])), db = abs(Int(d[o + 2]) - Int(refData[o + 2]))
            guard max(dr, dg, db) > 6 else { continue }
            same = false
            changed[y * Wi + x] = true
            let pt = CGPoint(x: CGFloat(x) + 0.5, y: CGFloat(y) + 0.5)
            if !allowed.contains(pt) { outside += 1 }
            let dark = d[o] < 28 && d[o + 1] < 28 && d[o + 2] < 28
            let refDark = refData[o] < 28 && refData[o + 1] < 28 && refData[o + 2] < 28
            if dark && !refDark, !shapeTL.contains(pt) { boxes += 1 }
          } }
          if measure {
            for y in 0..<Hi { for x in 0..<Wi {
              let o = y * bpr + x * 4
              guard d[o] < 50 && d[o + 1] < 50 && d[o + 2] < 50 else { continue }
              let pt = CGPoint(x: CGFloat(x) + 0.5, y: CGFloat(y) + 0.5)
              if pl.notch && cam.contains(pt) { continue }
              // Only what was clearly light before and turned dark (text, and text edges darkened a little by the card's soft
              // shadow, are not the shape), and the island's own spot (hidden in these frames, so anything dark there is the shape).
              let wasLight = refData[o] >= 90 && refData[o + 1] >= 90 && refData[o + 2] >= 90
              if !wasLight && !islandTL.contains(pt) { continue }
              minX = min(minX, x); minY = min(minY, y); maxX = max(maxX, x); maxY = max(maxY, y)
            } }
            if maxX >= 0 {
              let box = CGRect(x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1)
              let g = tl(morph.at(f.2).rect).intersection(CGRect(x: 0, y: 0, width: W, height: H))
              let e = max(abs(box.minX - g.minX), abs(box.maxX - g.maxX), abs(box.minY - g.minY), abs(box.maxY - g.maxY))
              maxJump = max(maxJump, e)
              if let lb = lastBox { maxStep = max(maxStep, abs(box.midX - lb.midX), abs(box.midY - lb.midY), abs(box.width - lb.width), abs(box.height - lb.height)) }
              lastBox = box
              if f.0 == "out" && f.2 < 0.3 { joinedEarly = joinedEarly && box.minY <= islandTL.maxY + 1 }
            }
          }
          if f.0 == "hold" && fi == frames.firstIndex(where: { $0.0 == "hold" }) {
            // The card's words are there: light pixels inside the card.
            let c = tl(morph.at(1).rect).insetBy(dx: 10, dy: 10)
            var light = 0
            for y in Int(c.minY)..<Int(c.maxY) { for x in Int(c.minX)..<Int(c.maxX) {
              let o = y * bpr + x * 4
              if d[o] > 190 && d[o + 1] > 190 && d[o + 2] > 190 { light += 1 }
            } }
            textOk = light > 150
            info.append("\(pl.name)-card-light-px=\(light)")
            save(rep, "\(pl.name)-3-card")
          }
          if isAfter { afterSame = same }
          if keep.contains(fi) { save(rep, "\(pl.name)-\(f.0 == "out" ? "2" : f.0 == "back" ? "4" : "5")-\(f.0)-\(String(format: "%03d", Int((f.1 * 1000).rounded())))ms") }
          if fi % 2 == 0, let cg = rep.cgImage?.cropping(to: cropTL) { gif.append(cg) }
        }
        fi += 1
        DispatchQueue.main.async { one() }   // a breath for the run loop between frames
      }
      func finishSeq() {
        r.append(("\(pl.name):liftoff-covers-only-the-island", liftExact))
        r.append(("\(pl.name):nothing-changes-outside-the-morph", outside == 0))
        r.append(("\(pl.name):no-black-box", boxes == 0))
        r.append(("\(pl.name):words-on-the-card", textOk))
        r.append(("\(pl.name):drawn-shape-follows-the-morph-every-frame", lastBox != nil && maxJump <= 3))
        r.append(("\(pl.name):stays-joined-to-the-island-as-it-starts", joinedEarly))
        r.append(("\(pl.name):after-close-the-screen-is-as-before", afterSame))
        info.append("\(pl.name)-frames=\(frames.count) outside=\(outside) box=\(boxes) shape-vs-morph=\(Int(maxJump))pt biggest-change-per-60th=\(Int(maxStep))pt")
        // Every pixel that ever changed, in red, with the allowed area's edge in blue.
        if let u = ref.copy() as? NSBitmapImageRep, let d = u.bitmapData {
          for y in 0..<Hi { for x in 0..<Wi where changed[y * Wi + x] {
            let o = y * bpr + x * 4
            d[o] = 235; d[o + 1] = 40; d[o + 2] = 40
          } }
          let a = allowed.intersection(CGRect(x: 0, y: 0, width: W, height: H)).integral
          for x in Int(a.minX)..<Int(a.maxX) { for y in [Int(a.minY), Int(a.maxY) - 1] where y >= 0 && y < Hi { let o = y * bpr + x * 4; d[o] = 30; d[o + 1] = 90; d[o + 2] = 255 } }
          for y in Int(a.minY)..<Int(a.maxY) { for x in [Int(a.minX), Int(a.maxX) - 1] where x >= 0 && x < Wi { let o = y * bpr + x * 4; d[o] = 30; d[o + 1] = 90; d[o + 2] = 255 } }
          save(u, "\(pl.name)-6-every-changed-pixel")
        }
        let url = URL(fileURLWithPath: "\(out)/\(pl.name)-out-and-back.gif") as CFURL
        if let dst = CGImageDestinationCreateWithURL(url, UTType.gif.identifier as CFString, gif.count, nil) {
          CGImageDestinationSetProperties(dst, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary)
          for g in gif { CGImageDestinationAddImage(dst, g, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: 2 * step]] as CFDictionary) }
          CGImageDestinationFinalize(dst)
        }
        DispatchQueue.main.async { nextSeq() }
      }
      DispatchQueue.main.async { one() }
    }
    // The bedtime card's yes box (drawn once at full size).
    bedModel.typing = true; bedModel.text = "ye"
    if let rep = render(AnyView(bedView.frame(width: CheckInCore.bedSize.width, height: CheckInCore.bedSize.height).background(Color.black).environment(\.colorScheme, .dark))) {
      save(rep, "bed-typing-box")
    }
    bedModel.typing = false; bedModel.text = ""
    // The bounce back sound, written out (never played).
    let land = CheckInCore.settle(CheckInCore.back, eps: 0.004)
    let tones = CheckInCore.backTones(landAt: land).map { Sfx.Tone(f: $0.f, to: $0.to, dur: $0.dur, peak: $0.peak, wave: $0.wave, at: $0.at) }
    try? Sfx.wav(tones).write(to: URL(fileURLWithPath: "\(out)/bounce-back-sound.wav"))
    DispatchQueue.main.async { nextSeq() }
  }

  // ---------- 2. the live stage, parked in this test copy ----------
  private static func live(_ r0: [(String, Bool)], _ info0: [String], _ done: @escaping () -> Void) {
    var r = r0, info = info0
    let c = shared
    let isl = Island.shared
    let keepAction = isl.onAction
    var got: [String] = []
    isl.onAction = { a, id in got.append("\(a):\(id)") }
    func later(_ s: Double, _ f: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: f) }
    let size = CGSize(width: 400, height: 170)
    let card = AnyView(Text("Fictional check-in").foregroundColor(.white).padding(24))
    func finishAll() {
      isl.onAction = keepAction
      BedCheck.shared.testHold = false
      Protected.simulate(front: false, signal: false)
      print("CHECKIN CHECK:", r.map { "\($0.0)=\($0.1 ? "ok" : "FAIL")" }.joined(separator: " "), info.joined(separator: " "), "(info)")
      done()
    }
    // a. not over 1Password or Signal
    Protected.simulate(front: true, signal: false)
    let blocked = !c.open(kind: .progress, card: size, calm: false, standIn: true, content: card, esc: {}, double: {})
    Protected.simulate(front: false, signal: false)
    r.append(("live:not-over-1password-or-signal", blocked && !c.isOpen))
    // b. out and back
    let opened = c.open(kind: .progress, card: size, calm: false, standIn: true, content: card, esc: {}, double: {})
    let stageSize = c.window?.frame.size ?? .zero
    later(0.05) {
      let w = c.window as? CheckInPanel
      r.append(("live:opens", opened && c.isOpen && w?.isVisible == true && stageSize.width > 300 && stageSize.height > 200))
      r.append(("live:never-key-never-active", w?.isKeyWindow == false && w?.canBecomeKey == false && !NSApp.isActive))
      w?.takesKeys = true
      Protected.simulate(front: true, signal: false)
      let keyOver = w?.canBecomeKey == true
      Protected.simulate(front: false, signal: false)
      w?.takesKeys = false
      r.append(("live:yes-box-never-takes-keys-over-1password-or-signal", !keyOver))
      // Protected.simulate above hid it at once (Island.protectedChanged reaches the stage).
      r.append(("live:goes-at-once-for-1password-or-signal", !c.isOpen && w?.isVisible != true && (w.map { $0.frame.width <= 1 && $0.frame.height <= 1 } ?? true)))
      let again = c.open(kind: .progress, card: size, calm: false, standIn: true, content: card, esc: {}, double: {})
      later(CheckInCore.settle(CheckInCore.out) + 0.15) {
        r.append(("live:settles-as-the-card", again && c.isOpen && abs(c.m.t - 1) < 0.001 && c.m.shown == 1))
        var back = false
        c.close(sound: true) { back = true }
        later(CheckInCore.settle(CheckInCore.back, eps: 0.004) + 0.35) {
          let w2 = c.window
          r.append(("live:back-into-the-island", back && !c.isOpen && !isl.model.buzzOut))
          r.append(("live:after-close-ordered-out-and-1x1", w2?.isVisible != true && (w2.map { $0.frame.width <= 1 && $0.frame.height <= 1 } ?? true)))
          info.append("live-after-close-frame=\(w2.map { "\(Int($0.frame.width))x\(Int($0.frame.height))" } ?? "none")")
          bedPart()
        }
      }
    }
    // d. Master 1.88 (review finding 3): the card belongs to one unlock of one owner
    func sessionPart() {
      let bc = BedCheck.shared
      let key3 = "2026-12-11T22:30:00.000Z", key4 = "2026-12-12T22:30:00.000Z"
      func cardDict(_ k: String) -> [String: Any] { ["key": k, "title": "You've been going to bed late", "line": "42 minutes past your bedtime on average, the last 4 nights",
                                                     "know": "I know what I'm doing", "bed": "I will go to bed right now", "type": "Type yes to carry on", "hint": "yes"] }
      bc.fromPage(cardDict(key3), sid: "selftest-a")
      later(1.2) {
        let up3 = bc.open?.key == key3 && c.isOpen
        r.append(("bed:shown-receipt-names-its-session", got.contains("bedCheck:shown|\(key3)|selftest-a")))
        bc.fromPage(NSNull(), sid: "selftest-a")
        r.append(("bed:a-null-card-in-the-same-session-still-never-closes-it", bc.open?.key == key3))
        bc.fromPage(NSNull(), drop: true)   // the vault locked
        r.append(("bed:vault-lock-takes-it-away-at-once", up3 && bc.open == nil && !c.isOpen && bc.session == nil))
        bc.fromPage(cardDict(key4), sid: "selftest-b")
        later(1.2) {
          let up4 = bc.open?.key == key4
          Protected.simulate(front: true, signal: false)
          later(0.5) {
            bc.fromPage(NSNull(), sid: "selftest-c")   // another owner (or a new unlock) while it was held for 1Password
            Protected.simulate(front: false, signal: false)
            later(2.0) {
              r.append(("bed:held-card-never-returns-after-an-owner-change", up4 && bc.open == nil && !c.isOpen))
              bc.fromPage(NSNull(), drop: true)
              finishAll()
            }
          }
        }
      }
    }
    // c. the bedtime card through its controller
    func bedPart() {
      guard Features.on(DayCore.feature) else { info.append("bed-live=skipped-day-countdown-feature-off"); finishAll(); return }
      let bc = BedCheck.shared
      bc.testHold = true   // Master 1.88: the test plays the page; the test copy's page's own resend each minute waits
      let key1 = "2026-12-09T22:30:00.000Z", key2 = "2026-12-10T22:30:00.000Z"
      func cardDict(_ k: String) -> [String: Any] { ["key": k, "title": "You've been going to bed late", "line": "42 minutes past your bedtime on average, the last 4 nights",
                                                     "know": "I know what I'm doing", "bed": "I will go to bed right now", "type": "Type yes to carry on", "hint": "yes"] }
      bc.fromPage(NSNull())
      r.append(("bed:none-shows-nothing", bc.open == nil))
      if MacState.locked() {
        // The Mac is locked (nobody there): the card must wait, and the buttons cannot be tried now (a run while unlocked does).
        bc.fromPage(cardDict(key1))
        later(1.2) {
          r.append(("bed:waits-while-the-mac-is-locked", bc.open == nil && !c.isOpen && got.isEmpty))
          info.append("bed-live=mac-locked-buttons-not-tried")
          finishAll()
        }
        return
      }
      bc.fromPage(cardDict(key1))
      later(1.2) {
        r.append(("bed:shows-and-marks-it-shown", bc.open?.key == key1 && c.isOpen && c.kind == .bed && got.contains("bedCheck:shown|\(key1)")))
        bc.fromPage(NSNull())
        r.append(("bed:a-null-card-never-closes-it", bc.open?.key == key1))
        // Gate 2 round 2: 1Password in front hides it; the page's null resend meanwhile must not cancel it; it comes back.
        Protected.simulate(front: true, signal: false)
        later(0.5) {
        r.append(("bed:hides-for-1password", bc.open == nil))
        bc.fromPage(NSNull())
        Protected.simulate(front: false, signal: false)
        later(2.0) {
        r.append(("bed:comes-back-after-1password-despite-a-null-resend", bc.open?.key == key1 && c.isOpen))
        bc.escape()
        r.append(("bed:escape-outside-the-box-keeps-it", bc.open?.key == key1 && !bc.m.typing))
        bc.know()
        r.append(("bed:know-asks-for-yes", bc.m.typing && bc.open?.key == key1))
        bc.m.text = "no"; bc.submit()
        bc.m.text = "y"; bc.submit()
        r.append(("bed:anything-but-yes-keeps-it", bc.open?.key == key1 && c.isOpen && bc.m.wrong == 2 && bc.m.text.isEmpty))
        bc.escape()
        r.append(("bed:escape-in-the-box-goes-back-to-the-buttons", !bc.m.typing && bc.open?.key == key1))
        bc.know(); bc.m.text = " Yes "; bc.submit()
        later(CheckInCore.settle(CheckInCore.back, eps: 0.004) + 0.4) {
          r.append(("bed:yes-closes-it", bc.open == nil && !c.isOpen && got.contains("bedCheck:know|\(key1)")))
          bc.fromPage(cardDict(key1))
          later(0.6) {
            r.append(("bed:answered-never-again", bc.open == nil && !c.isOpen))
            bc.fromPage(cardDict(key2))
            later(1.2) {
              let up = bc.open?.key == key2
              bc.close("bed")
              later(CheckInCore.settle(CheckInCore.back, eps: 0.004) + 0.4) {
                r.append(("bed:going-to-bed-closes-it", up && bc.open == nil && !c.isOpen && got.contains("bedCheck:bed|\(key2)")))
                r.append(("bed:tells-the-page-only-which-button", got.allSatisfy { $0.hasPrefix("bedCheck:") }))
                let w = c.window
                r.append(("bed:after-close-ordered-out-and-1x1", w?.isVisible != true && (w.map { $0.frame.width <= 1 && $0.frame.height <= 1 } ?? true)))
                info.append("bed-actions=\(got.count)")
                sessionPart()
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
