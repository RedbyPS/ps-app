import AppKit
import SwiftUI
import WebKit
import ImageIO
import UniformTypeIdentifiers

// Master 1.88 self test of the Lullaby chooser and wake card out of the island (LullIsland.swift), area "lullaby"
// (PS_SELFTEST_ONLY=lullaby, main.swift). A fixture card with fictional meetings, zero network, every window parked off screen and
// never activated, no sound played (the open and back sounds are written as WAV files), no real keyboard. Two parts:
//  1. The frames. Every frame of the morph is a pure function of t (IslandCheckInCore), so this draws the very frames the
//     animation shows, at 60 a second, over the 1.87 check-in test's fictional desktop on a fictional 1512 by 982 screen, out of a
//     notch island and out of a floating pill: the chooser out, each step at rest (mode, how long, a wake time, the meetings, the
//     moved wake time, the AI question, the helper warning), the Escape bounce back, and the wake card out and back. Each frame
//     is compared with the desktop before it opened (nothing may change outside the morph's own area, no dark box outside the
//     shape) and each step with the step before it (nothing may change outside the card). The preview is drawn at two moments a
//     second apart and a minute apart: only the preview's own box changes. PNGs, every changed pixel, GIFs and the sounds are
//     saved to <run>/lullaby.
//  2. The live stage in this test copy: not over 1Password or Signal, opens out of the island, never key, the steps in order with
//     the meetings and the helper warning, go tells the page {mode, until, ai, skip}, cancel and Set up say only that, the page's
//     lull:close takes it back without a word, 1Password in front takes it away at once (cancelled), tucked to 1x1 after every
//     close, the wake card shows, steps aside for 1Password and comes back, and closes once for good. Low Power Mode keeps the
//     preview still.

extension LullIsland {
  /** The fixture card: the page's own words (core/lullaby.ts LULL_WORDS as of commit 76207d7), a fixed night in the developer's city and
   *  fictional meetings. */
  static func fixtureCard(id: String = "selftest1", look: [String: Any]? = nil) -> [String: Any] {
    var cal = Calendar(identifier: .gregorian); cal.timeZone = TimeZone(identifier: "Asia/Dubai")!
    let now = cal.date(from: DateComponents(year: 2026, month: 12, day: 11, hour: 23, minute: 10))!.timeIntervalSince1970 * 1000
    let H = 3_600_000.0
    let words: [String: Any] = [
      "button": "Sleep", "wakeButton": "Wake up", "title": "Time to sleep", "sleepTitle": "Sleep",
      "sleepBullets": ["Your screen stays as it is", "Master goes quiet on every device", "No alarm unless your own alarms ring"],
      "nightTitle": "Sleep mode + Night light",
      "nightBullets": ["Full screen clock in your own look", "Your alarm rings at the wake time", "Master goes quiet on every device"],
      "pick": "Choose", "next": "Next", "back": "Back", "cancel": "Cancel", "go": "Sleep now", "howLong": "How long?", "wakeAt": "Wake at",
      "forTab": "For", "untilTab": "Until", "wakeLine": "Wake at {time}", "meetTitle": "{n} meetings while you sleep",
      "meetTitleOne": "1 meeting while you sleep", "meetAsk": "Okay to miss it?", "meetYes": "Yes, silence it", "meetNo": "No",
      "meetMoved": "Wake at {time} instead", "meetSoon": "{title} is too soon to wake for", "aiTitle": "Is AI working in the background?",
      "aiYes": "Yes", "aiNo": "No", "aiLine": "Yes keeps your Mac awake if the charger goes.",
      "helperTitle": "Your restart timer cannot be moved", "helperLine": "The Master helper is not working, so your Mac may restart while you sleep.",
      "helperSetup": "Set up", "helperAnyway": "Sleep anyway", "hours": "{n} h", "mins": "{n} min", "close": "Close",
    ]
    let lk: [String: Any] = look ?? ["size": 100, "font": "thin", "h12": false, "secs": true, "ink": "#e7a35e", "bright": 0.78, "bg": "#050302", "pos": "center",
                                     "text": "#e7a35e", "weight": 0, "spacing": 0, "face": "digital", "dial": "ticks", "hand": "sweep",
                                     "faceInk": "#e7a35e", "handInk": "#e7a35e", "tickInk": "#e7a35e", "digi": true, "sentry": "left"]
    return ["id": id, "words": words, "look": lk, "pick": ["mode": "night", "how": "for", "mins": 480, "at": "07:00", "ai": false],
            "meetings": [["key": "cal1|lumi", "title": "Lumi Botanics call", "start": now + 2 * H + 50 * 60_000],
                         ["key": "cal1|standup", "title": "Morning standup", "start": now + 6 * H + 50 * 60_000],
                         ["key": "cal1|late", "title": "Design review", "start": now + 10 * H]],
            "now": now, "tz": "Asia/Dubai", "durations": LullIslandCore.durations]
  }
  static let analogueLook: [String: Any] = ["size": 100, "font": "serif", "h12": true, "secs": false, "ink": "#9fb8ff", "bright": 0.9, "bg": "#0a0f1f",
                                            "pos": "center", "text": "#9fb8ff", "weight": 0, "spacing": 0, "face": "analogue", "dial": "numbers",
                                            "hand": "sweep", "faceInk": "#9fb8ff", "handInk": "#ffd27a", "tickInk": "#9fb8ff", "digi": true, "sentry": "left"]

  static func selfTest(_ dir: String, page: WKWebView?, hideList: @escaping () -> Void, _ done: @escaping () -> Void) {
    var r: [(String, Bool)] = []
    var info: [String] = []
    let W: CGFloat = 1512, H: CGFloat = 982
    let screen = CGRect(x: 0, y: 0, width: W, height: H)
    let out = "\(dir)/lullaby"
    try? FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
    let places = [
      TestPlace(name: "notch", notch: true, menuBar: 37, island: CGRect(x: W / 2 - 120, y: H - 37, width: 240, height: 37), top: 0, bottom: 12),
      TestPlace(name: "pill", notch: false, menuBar: 24, island: CGRect(x: W / 2 - 115, y: H - 24 - 6 - 34, width: 230, height: 34), top: 17, bottom: 17),
    ]
    guard let card = LullIslandCore.card(fixtureCard()), let wake = LullIslandCore.wake(["id": "w-selftest", "words": ["title": "You slept for 7 h 32", "lines": ["Last night 6 h 50", "Average 7 h 05"], "close": "Close"],
                                                                         "nights": [["day": "2026-12-06", "mins": 410], ["day": "2026-12-07", "mins": 445], ["day": "2026-12-08", "mins": 0],
                                                                                    ["day": "2026-12-09", "mins": 380], ["day": "2026-12-10", "mins": 470], ["day": "2026-12-11", "mins": 425],
                                                                                    ["day": "2026-12-12", "mins": 452]]]) else {
      r.append(("fixtures", false)); live(r, info, page, hideList, done); return
    }
    // A model of its own for the frames (the live part uses the shared one).
    let fm = LullModel()
    fm.clock = Date(timeIntervalSince1970: card.now / 1000)
    fm.flow = LullIslandCore.Flow(pick: card.pick)
    fm.still = true
    let chooser = AnyView(LullChooserView(m: fm, card: card, accent: accent, act: { _ in }))
    let wakeView = AnyView(LullWakeView(c: wake, accent: accent, close: {}))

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
    let Wi = Int(W), Hi = Int(H)
    /** Pixels that differ between two frames (any channel by more than 6), their count outside `allowed`, and their bounds. */
    func diff(_ a: NSBitmapImageRep, _ b: NSBitmapImageRep, allowed: CGRect, mark: inout [Bool]) -> (changed: Int, outside: Int, box: CGRect?) {
      guard let d = a.bitmapData, let e = b.bitmapData else { return (0, Int.max, nil) }
      let bpr = a.bytesPerRow
      var n = 0, o = 0, minX = Int.max, minY = Int.max, maxX = -1, maxY = -1
      for y in 0..<Hi { for x in 0..<Wi {
        let i = y * bpr + x * 4
        guard max(abs(Int(d[i]) - Int(e[i])), abs(Int(d[i + 1]) - Int(e[i + 1])), abs(Int(d[i + 2]) - Int(e[i + 2]))) > 6 else { continue }
        n += 1; mark[y * Wi + x] = true
        if !allowed.contains(CGPoint(x: CGFloat(x) + 0.5, y: CGFloat(y) + 0.5)) { o += 1 }
        minX = min(minX, x); minY = min(minY, y); maxX = max(maxX, x); maxY = max(maxY, y)
      } }
      return (n, o, maxX < 0 ? nil : CGRect(x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1))
    }
    func markPicture(_ ref: NSBitmapImageRep, _ mark: [Bool], _ allowed: CGRect, _ name: String) {
      guard let u = ref.copy() as? NSBitmapImageRep, let d = u.bitmapData else { return }
      let bpr = u.bytesPerRow
      for y in 0..<Hi { for x in 0..<Wi where mark[y * Wi + x] { let o = y * bpr + x * 4; d[o] = 235; d[o + 1] = 40; d[o + 2] = 40 } }
      let a = allowed.intersection(CGRect(x: 0, y: 0, width: W, height: H)).integral
      for x in Int(a.minX)..<Int(a.maxX) { for y in [Int(a.minY), Int(a.maxY) - 1] where y >= 0 && y < Hi { let o = y * bpr + x * 4; d[o] = 30; d[o + 1] = 90; d[o + 2] = 255 } }
      for y in Int(a.minY)..<Int(a.maxY) { for x in [Int(a.minX), Int(a.maxX) - 1] where x >= 0 && x < Wi { let o = y * bpr + x * 4; d[o] = 30; d[o + 1] = 90; d[o + 2] = 255 } }
      save(u, name)
    }
    func light(_ rep: NSBitmapImageRep, in c: CGRect) -> Int {
      guard let d = rep.bitmapData else { return 0 }
      var n = 0
      for y in Int(c.minY)..<Int(c.maxY) { for x in Int(c.minX)..<Int(c.maxX) { let o = y * rep.bytesPerRow + x * 4; if d[o] > 190 && d[o + 1] > 190 && d[o + 2] > 190 { n += 1 } } }
      return n
    }

    /** One run out of the island and back: out, the pages at rest (each a change to the model), then back. */
    struct Page { var name: String; var set: () -> Void }
    struct Seq { var name: String; var place: TestPlace; var content: AnyView; var size: CGSize; var pages: [Page] }
    func pages(full: Bool) -> [Page] {
      let c = card
      func flow(_ f: (inout LullIslandCore.Flow) -> Void) { var g = LullIslandCore.Flow(pick: c.pick); f(&g); fm.flow = g }
      var list = [Page(name: "1-mode", set: { fm.step = .mode; flow { _ in } })]
      guard full else { return list }
      list += [
        Page(name: "1-mode-sleep-picked", set: { fm.step = .mode; flow { $0.pick.mode = "quiet" } }),
        Page(name: "2-how-long", set: { fm.step = .when; flow { _ in } }),
        Page(name: "2-wake-time", set: { fm.step = .when; flow { $0.pick.how = "until"; $0.pick.at = "07:30" } }),
        Page(name: "3-meetings", set: { fm.step = .meetings; flow { _ in } }),
        Page(name: "3-meetings-moved", set: {
          fm.step = .meetings
          var g = LullIslandCore.Flow(pick: c.pick)
          g = LullIslandCore.answer(g, key: "cal1|lumi", yes: true, meetings: c.meetings, now: c.now, tz: c.tz)
          g = LullIslandCore.answer(g, key: "cal1|standup", yes: false, meetings: c.meetings, now: c.now, tz: c.tz)
          fm.flow = g
        }),
        Page(name: "4-ai", set: { fm.step = .ai; flow { $0.pick.ai = true } }),
        Page(name: "5-helper", set: { fm.step = .helper; flow { $0.warn = true } }),
      ]
      return list
    }
    let seqs = [Seq(name: "chooser-notch", place: places[0], content: chooser, size: LullIslandCore.chooserSize, pages: pages(full: true)),
                Seq(name: "chooser-pill", place: places[1], content: chooser, size: LullIslandCore.chooserSize, pages: pages(full: false)),
                Seq(name: "wake-notch", place: places[0], content: wakeView, size: LullIslandCore.wakeSize(wake), pages: []),
                Seq(name: "wake-pill", place: places[1], content: wakeView, size: LullIslandCore.wakeSize(wake), pages: [])]
    let step = 1.0 / 60
    let outEnd = CheckInCore.settle(CheckInCore.out) + 2 * step, backEnd = CheckInCore.settle(CheckInCore.back, eps: 0.004)
    let fadeIn = CheckInCore.handOver
    func easeOut(_ x: Double) -> Double { let c = min(1, max(0, x)); return 1 - (1 - c) * (1 - c) }

    var si = 0, warmed = false
    func nextSeq() {
      guard si < seqs.count else { previewPart() ; return }
      let sq = seqs[si]; si += 1
      let pl = sq.place
      let cardR = CheckInCore.middle(of: screen, size: sq.size)
      let stage = CheckInCore.stage(island: pl.island, card: cardR)
      let morph = CheckInCore.Morph(from: CheckInCore.local(pl.island, in: stage), to: CheckInCore.local(cardR, in: stage), fromTop: pl.top, fromBottom: pl.bottom)
      let stageTL = CGPoint(x: stage.minX, y: H - stage.maxY)
      func tl(_ x: CGRect) -> CGRect { x.offsetBy(dx: stageTL.x, dy: stageTL.y) }
      let islandTL = CGRect(x: pl.island.minX, y: H - pl.island.maxY, width: pl.island.width, height: pl.island.height)
      let allowed = tl(morph.area(0, CheckInCore.maxOver)).union(islandTL.insetBy(dx: -2, dy: -2))
      let cardTL = tl(morph.at(1).rect)
      if !warmed {
        warmed = true; si -= 1
        _ = render(AnyView(TestFrame(place: pl, islandOpacity: 1, stage: nil, t: 0, shown: 0, morph: morph, content: AnyView(EmptyView()), W: W, H: H)))
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { nextSeq() }
        return
      }
      sq.pages.first?.set()
      guard let ref = render(AnyView(TestFrame(place: pl, islandOpacity: 1, stage: nil, t: 0, shown: 0, morph: morph, content: AnyView(EmptyView()), W: W, H: H))) else {
        r.append(("\(sq.name):render", false)); DispatchQueue.main.async { nextSeq() }; return
      }
      save(ref, "\(sq.name)-0-before")
      var mark = [Bool](repeating: false, count: Wi * Hi)
      var outside = 0, boxes = 0
      var gif: [CGImage] = []
      let crop = stage.intersection(screen).insetBy(dx: -24, dy: -24).intersection(screen)
      let cropTL = CGRect(x: crop.minX, y: H - crop.maxY, width: crop.width, height: crop.height).integral
      // (phase, s, t, shown, island opacity, page index)
      var frames: [(String, Double, Double, Double, Double, Int)] = []
      var s = 0.0
      while s <= outEnd + fadeIn { frames.append(("out", s, s < fadeIn ? 0 : CheckInCore.tOut(s - fadeIn), easeOut(s / fadeIn), 1 - easeOut(s / fadeIn), sq.pages.isEmpty ? -1 : 0)); s += step }
      for (pi, _) in sq.pages.enumerated() { frames.append(("page", 0, 1, 1, 0, pi)) }
      if sq.pages.isEmpty { frames.append(("page", 0, 1, 1, 0, -1)) }
      s = 0
      while s <= backEnd { frames.append(("back", s, CheckInCore.tBack(s), 1, 0, sq.pages.count - 1)); s += step }
      frames.append(("after", 0, 0, 0, 1, -1))
      let keepOut: Set<Int> = [0, 6, 12, 18, 24, 36]
      var fi = 0, lastPage: NSBitmapImageRep?, pageOutside = 0, pageOk = true, textOk = true, afterSame = false
      var curPage = -2
      func one() {
        guard fi < frames.count else { finishSeq(); return }
        let f = frames[fi]
        if f.5 >= 0 && f.5 != curPage { curPage = f.5; sq.pages[f.5].set() }
        // A page change lands on the next run loop turn (the model publishes), so a page frame is drawn one turn later.
        DispatchQueue.main.async {
          let isAfter = f.0 == "after"
          let v = TestFrame(place: pl, islandOpacity: f.4, stage: isAfter ? nil : stage, t: f.2, shown: f.3, morph: morph, content: sq.content, W: W, H: H)
          if let rep = render(AnyView(v)) {
            let shapeTL = tl(morph.at(f.2).rect).insetBy(dx: -2, dy: -2)
            let dd = diff(rep, ref, allowed: allowed, mark: &mark)
            outside += dd.outside
            // No dark box outside the shape (the stage never draws a black rectangle of its own).
            if let d = rep.bitmapData, let e = ref.bitmapData, dd.changed > 0, let bx = dd.box {
              for y in Int(bx.minY)..<Int(bx.maxY) { for x in Int(bx.minX)..<Int(bx.maxX) {
                let o = y * rep.bytesPerRow + x * 4
                let dark = d[o] < 28 && d[o + 1] < 28 && d[o + 2] < 28, refDark = e[o] < 28 && e[o + 1] < 28 && e[o + 2] < 28
                if dark && !refDark && !shapeTL.contains(CGPoint(x: CGFloat(x) + 0.5, y: CGFloat(y) + 0.5)) { boxes += 1 }
              } }
            }
            if f.0 == "page" {
              let name = f.5 >= 0 ? sq.pages[f.5].name : "card"
              let lp = light(rep, in: cardTL.insetBy(dx: 10, dy: 10))
              textOk = textOk && lp > 150
              info.append("\(sq.name)-\(name)-light-px=\(lp)")
              save(rep, "\(sq.name)-3-\(name)")
              if let lr = lastPage {
                var m2 = [Bool](repeating: false, count: Wi * Hi)
                let pd = diff(rep, lr, allowed: cardTL.insetBy(dx: -1, dy: -1), mark: &m2)
                pageOutside += pd.outside
                pageOk = pageOk && pd.changed > 0
                info.append("\(sq.name)-\(name)-vs-previous-step changed=\(pd.changed) outside-card=\(pd.outside)")
              }
              lastPage = rep
            }
            if isAfter { afterSame = dd.changed == 0 }
            let ms = Int((f.1 * 1000).rounded()), idx = Int((f.1 / step).rounded())
            if (f.0 == "out" && keepOut.contains(idx)) || (f.0 == "back" && [0, 6, 12].contains(idx)) || (f.0 == "out" && fi + 1 < frames.count && frames[fi + 1].0 != "out")
                || (f.0 == "back" && fi + 1 < frames.count && frames[fi + 1].0 != "back") {
              save(rep, "\(sq.name)-\(f.0 == "out" ? "2" : "4")-\(f.0)-\(String(format: "%03d", ms))ms")
            }
            if isAfter { save(rep, "\(sq.name)-5-after") }
            if (f.0 != "page" && fi % 2 == 0) || f.0 == "page", let cg = rep.cgImage?.cropping(to: cropTL) {
              gif.append(cg); if f.0 == "page" { for _ in 0..<40 { gif.append(cg) } }   // each step held for a moment in the GIF
            }
          }
          fi += 1
          DispatchQueue.main.async { one() }
        }
      }
      func finishSeq() {
        r.append(("\(sq.name):nothing-changes-outside-the-morph", outside == 0))
        r.append(("\(sq.name):no-black-box", boxes == 0))
        r.append(("\(sq.name):words-on-the-card", textOk))
        r.append(("\(sq.name):after-the-bounce-back-the-screen-is-as-before", afterSame))
        if sq.pages.count > 1 {
          r.append(("\(sq.name):each-step-changes-only-inside-the-card", pageOutside == 0 && pageOk))
        }
        info.append("\(sq.name)-frames=\(frames.count) outside=\(outside) box=\(boxes) steps-outside-card=\(pageOutside)")
        markPicture(ref, mark, allowed, "\(sq.name)-6-every-changed-pixel")
        let url = URL(fileURLWithPath: "\(out)/\(sq.name)-out-steps-back.gif") as CFURL
        if let dst = CGImageDestinationCreateWithURL(url, UTType.gif.identifier as CFString, gif.count, nil) {
          CGImageDestinationSetProperties(dst, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary)
          for g in gif { CGImageDestinationAddImage(dst, g, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: 2 * step]] as CFDictionary) }
          CGImageDestinationFinalize(dst)
        }
        DispatchQueue.main.async { nextSeq() }
      }
      DispatchQueue.main.async { one() }
    }

    /** The preview is live: drawn a second apart and a minute apart, only its own box changes (the rest of the card holds
     *  still). Also the analogue face and the Low Power Mode still picture. */
    func previewPart() {
      let pl = places[0]
      let cardR = CheckInCore.middle(of: screen, size: LullIslandCore.chooserSize)
      let stage = CheckInCore.stage(island: pl.island, card: cardR)
      let morph = CheckInCore.Morph(from: CheckInCore.local(pl.island, in: stage), to: CheckInCore.local(cardR, in: stage), fromTop: pl.top, fromBottom: pl.bottom)
      let cardTL = CGRect(x: cardR.minX, y: H - cardR.maxY, width: cardR.width, height: cardR.height)
      // The preview's box: the lower part of the right hand column.
      let right = CGRect(x: cardTL.midX, y: cardTL.minY + 150, width: cardTL.width / 2, height: cardTL.height - 150 - 52)
      fm.step = .mode; fm.flow = LullIslandCore.Flow(pick: card.pick)
      let t0 = Date(timeIntervalSince1970: card.now / 1000)
      var shots: [NSBitmapImageRep] = []
      var k = 0
      let moments = [t0, t0.addingTimeInterval(1), t0.addingTimeInterval(61)]
      func shot() {
        guard k < moments.count else { judge(); return }
        fm.clock = moments[k]; k += 1
        DispatchQueue.main.async {
          if let rep = render(AnyView(TestFrame(place: pl, islandOpacity: 0, stage: stage, t: 1, shown: 1, morph: morph, content: chooser, W: W, H: H))) {
            shots.append(rep); save(rep, "preview-\(k)-digital")
          }
          DispatchQueue.main.async { shot() }
        }
      }
      func colourful(_ rep: NSBitmapImageRep, in c: CGRect) -> Int {
        guard let d = rep.bitmapData else { return 0 }
        var n = 0
        for y in Int(c.minY)..<Int(c.maxY) { for x in Int(c.minX)..<Int(c.maxX) { let o = y * rep.bytesPerRow + x * 4; if Int(d[o + 2]) > 140 && Int(d[o + 2]) > Int(d[o]) + 30 { n += 1 } } }
        return n
      }
      func judge() {
        if shots.count == 3 {
          var m1 = [Bool](repeating: false, count: Wi * Hi), m2 = m1
          let a = diff(shots[1], shots[0], allowed: right, mark: &m1), b = diff(shots[2], shots[0], allowed: right, mark: &m2)
          r.append(("preview:ticks-each-second-only-inside-its-box", a.changed > 0 && a.outside == 0))
          r.append(("preview:a-minute-later-only-inside-its-box", b.changed > 0 && b.outside == 0))
          info.append("preview-1s changed=\(a.changed) outside=\(a.outside) box=\(a.box.map { "\(Int($0.minX)),\(Int($0.minY)) \(Int($0.width))x\(Int($0.height))" } ?? "none")")
          markPicture(shots[0], m2, right, "preview-changed-pixels-a-minute-later")
        } else { r.append(("preview:rendered", false)) }
        // The analogue face in another look, drawn by Sleep mode's own SleepDial.
        guard let c2 = LullIslandCore.card(fixtureCard(id: "selftest2", look: analogueLook)) else { r.append(("preview:analogue-card", false)); afterFrames(); return }
        fm.clock = t0
        let v2 = AnyView(LullChooserView(m: fm, card: c2, accent: accent, act: { _ in }))
        DispatchQueue.main.async {
          if let rep = render(AnyView(TestFrame(place: pl, islandOpacity: 0, stage: stage, t: 1, shown: 1, morph: morph, content: v2, W: W, H: H))) {
            save(rep, "preview-analogue")
            r.append(("preview:analogue-face-drawn", light(rep, in: right) > 0 || colourful(rep, in: right) > 200))
            info.append("preview-analogue-colour-px=\(colourful(rep, in: right))")
          }
          afterFrames()
        }
      }
      shot()
    }
    func afterFrames() {
      pw.contentView = nil
      // The sounds, written out (never played).
      let land = CheckInCore.settle(CheckInCore.back, eps: 0.004)
      let back = CheckInCore.backTones(landAt: land).map { Sfx.Tone(f: $0.f, to: $0.to, dur: $0.dur, peak: $0.peak, wave: $0.wave, at: $0.at) }
      try? Sfx.wav(back).write(to: URL(fileURLWithPath: "\(out)/escape-bounce-back-sound.wav"))
      let open = LullIslandCore.openTones(landAt: CheckInCore.handOver + CheckInCore.settle(CheckInCore.out)).map { Sfx.Tone(f: $0.f, to: $0.to, dur: $0.dur, peak: $0.peak, wave: $0.wave, at: $0.at) }
      try? Sfx.wav(open).write(to: URL(fileURLWithPath: "\(out)/open-sound.wav"))
      live(r, info, page, hideList, done)
    }
    DispatchQueue.main.async { nextSeq() }
  }

  // ---------- 2. the live stage, parked in this test copy ----------
  private static func live(_ r0: [(String, Bool)], _ info0: [String], _ page: WKWebView?, _ hideList: @escaping () -> Void, _ done: @escaping () -> Void) {
    var r = r0, info = info0
    let L = shared, ci = IslandCheckIn.shared
    let isl = Island.shared
    let keepAction = isl.onAction
    var got: [String] = []
    isl.onAction = { a, id in got.append("\(a):\(id)") }
    // Gate 2 (Astra 4): the page's main window names its session; this test copy stands in for it.
    let sid = "selftestlull"
    L.closeFromPage(["sid": sid])
    let ar = AutoReboot.shared
    let keepMode = ar.mode
    let dirOut = (ProcessInfo.processInfo.environment["PS_SELFTEST"] ?? NSTemporaryDirectory()) + "/lullaby"
    func later(_ s: Double, _ f: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: f) }
    let outT = CheckInCore.settle(CheckInCore.out) + 0.3, backT = CheckInCore.settle(CheckInCore.back, eps: 0.004) + 0.35
    func tucked() -> Bool { let w = ci.window; return w?.isVisible != true && (w.map { $0.frame.width <= 1 && $0.frame.height <= 1 } ?? true) }
    func finishAll() {
      isl.onAction = keepAction
      Protected.simulate(front: false, signal: false)
      ar.testShow("test"); ar.mode = keepMode
      L.m.clock = nil
      print("LULLABY CHECK:", r.map { "\($0.0)=\($0.1 ? "ok" : "FAIL")" }.joined(separator: " "), info.joined(separator: " "), "(info)")
      done()
    }
    if MacState.locked() {
      // Locked (nobody there): nothing may open, and the steps cannot be tried now (a run while unlocked does).
      L.fromPage(fixtureCard(id: "locked"))
      r.append(("live:never-opens-while-locked", !L.isOpen && got == ["lull:cancel"]))
      info.append("live=mac-locked-steps-not-tried")
      finishAll(); return
    }
    // a. never over 1Password or Signal
    Protected.simulate(front: true, signal: false)
    L.fromPage(fixtureCard(id: "p1"))
    Protected.simulate(front: false, signal: false)
    r.append(("live:not-over-1password-or-signal", !L.isOpen && !ci.isOpen && got == ["lull:cancel"]))
    got = []
    // b. out, the steps in order, the helper warning (helper not set up, Auto reboot Active), go
    ar.testShow("off"); ar.mode = "active"
    // The rules run at the fixture's own moment (its meetings are fixed in time).
    L.m.clock = Date(timeIntervalSince1970: ((fixtureCard()["now"] as? Double) ?? 0) / 1000)
    L.fromPage(fixtureCard(id: "live1"))
    later(outT) {
      let w = ci.window as? CheckInPanel
      r.append(("live:opens-out-of-the-island", L.isOpen && ci.isOpen && ci.kind == .lull && w?.isVisible == true && abs(ci.m.t - 1) < 0.001))
      r.append(("live:never-key-never-active", w?.isKeyWindow == false && w?.canBecomeKey == false && !NSApp.isActive))
      r.append(("live:pre-selected-from-the-card", L.m.step == .mode && L.m.flow.pick.mode == "night" && L.m.flow.pick.mins == 480 && L.m.flow.pick.ai == false))
      r.append(("live:helper-asked-at-once", L.canHold == false && L.m.flow.warn == true))
      L.act(.mode("quiet")); L.act(.next)
      r.append(("live:step-2-how-long", L.m.step == .when && L.m.flow.pick.mode == "quiet"))
      L.act(.next)
      r.append(("live:step-3-meetings-inside-the-sleep", L.m.step == .meetings))
      L.act(.next)
      r.append(("live:meetings-need-an-answer-each", L.m.step == .meetings))
      L.act(.meet("cal1|lumi", true)); L.act(.meet("cal1|standup", false))
      let moved = L.m.flow.moved
      L.act(.next)
      r.append(("live:no-moves-the-wake-time-then-step-4", moved != nil && L.m.step == .ai))
      L.act(.back)
      r.append(("live:back-goes-back", L.m.step == .meetings))
      L.act(.next); L.act(.ai(false))
      r.append(("live:ai-no-with-auto-reboot-active-still-warns", L.m.flow.warn == true))
      L.act(.go)
      r.append(("live:step-5-the-helper-warning", L.m.step == .helper && L.isOpen && got.isEmpty))
      L.act(.go)
      let goMsg = got.first ?? ""
      var goOk = false
      if goMsg.hasPrefix("lull:go|"), let o = (try? JSONSerialization.jsonObject(with: Data(goMsg.dropFirst(8).utf8))) as? [String: Any] {
        let iso = ISO8601DateFormatter(); iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let until = (o["until"] as? String).flatMap { iso.date(from: $0) }.map { $0.timeIntervalSince1970 * 1000 }
        goOk = o["mode"] as? String == "quiet" && o["ai"] as? Bool == false && o["skip"] as? [String] == ["cal1|lumi"] && until == moved && o["how"] as? String == "for" && o["mins"] as? Int == 480 && o["sid"] as? String == sid && o.count == 7
        info.append("go=\(String(goMsg.dropFirst(8)))")
      }
      r.append(("live:go-tells-the-page-mode-until-ai-skip", goOk && got.count == 1))
      later(backT) {
        r.append(("live:after-go-back-in-the-island-and-1x1", !L.isOpen && !ci.isOpen && tucked() && !isl.model.buzzOut))
        got = []
        // c. Escape (the stage's Escape rule for this kind) cancels, Set up says only setup
        ar.testShow("test"); ar.mode = keepMode
        L.fromPage(fixtureCard(id: "live2"))
        later(outT) {
          r.append(("live:no-warning-when-the-helper-holds", L.canHold == true && L.m.flow.warn == false))
          r.append(("live:escape-closes-this-kind", CheckInCore.closesOnEsc(ci.kind) && ci.kind == .lull))
          L.act(.next); L.act(.cancel)
          r.append(("live:escape-at-step-2-cancels", got == ["lull:cancel"] && !L.isOpen))
          later(backT) {
            r.append(("live:after-cancel-1x1", tucked()))
            got = []
            L.fromPage(fixtureCard(id: "live3"))
            later(outT) {
              L.fromPage(fixtureCard(id: "live3b"))
              r.append(("live:a-second-press-changes-nothing", L.card?.id == "live3"))
              L.closeFromPage()
              later(backT) {
                r.append(("live:page-close-takes-it-back-without-a-word", !L.isOpen && !ci.isOpen && got.isEmpty && tucked()))
                // d. 1Password comes to the front while it is out: gone at once, cancelled
                L.fromPage(fixtureCard(id: "live4"))
                later(outT) {
                  Protected.simulate(front: true, signal: false)
                  r.append(("live:1password-takes-it-away-at-once", !L.isOpen && !ci.isOpen && got == ["lull:cancel"] && tucked()))
                  Protected.simulate(front: false, signal: false)
                  got = []
                  // e. Low Power Mode keeps the preview still
                  let pv = LullPreviewNS(frame: NSRect(x: 0, y: 0, width: 200, height: 112))
                  pv.still = true
                  r.append(("live:still-preview-never-ticks", !pv.ticking))
                  info.append("still-now=\(LullIsland.still())")
                  setupPart()
                }
              }
            }
          }
        }
      }
    }
    // e2. Set up on the helper warning: the page hears "setup" only, and the Tab list comes up on Security
    func setupPart() {
      ar.testShow("off"); ar.mode = "active"
      var setupCalled = false
      let keepSetup = L.onSetup
      L.onSetup = { setupCalled = true; keepSetup?() }
      L.fromPage(fixtureCard(id: "live5"))
      later(outT) {
        L.act(.next); L.act(.next); L.act(.meet("cal1|lumi", true)); L.act(.meet("cal1|standup", true)); L.act(.next); L.act(.go)
        let atHelper = L.m.step == .helper
        L.act(.setup)
        r.append(("setup:tells-the-page-setup-only", atHelper && got == ["lull:setup|\(sid)"] && !L.isOpen))
        later(backT + 2.6) {
          r.append(("setup:opens-the-tab-list-after-the-bounce", setupCalled && tucked()))
          L.onSetup = keepSetup
          ar.testShow("test"); ar.mode = keepMode
          guard let pg = page else { info.append("setup-security=no-page"); got = []; e2ePart(); return }
          pg.evaluateJavaScript("!!document.querySelector('.sec-win, [role=dialog][aria-label=Security]')") { v, _ in
            r.append(("setup:security-shows-in-the-tab-list", (v as? Bool) == true))
            // A picture of the Tab list page at that moment (the page is parked off screen; WebKit draws it anyway).
            pg.takeSnapshot(with: nil) { img, _ in
              if let img, let t = img.tiffRepresentation, let rep = NSBitmapImageRep(data: t), let png = rep.representation(using: .png, properties: [:]) {
                try? png.write(to: URL(fileURLWithPath: "\(dirOut)/setup-opens-security.png"))
              }
              hideList()
              got = []
              later(1.0) { e2ePart() }
            }
          }
        }
      }
    }
    // e3. End to end: the real Sleep button in the Tab list page sends the real card, and the chooser comes out of the island
    func e2ePart() {
      L.m.clock = nil
      let webDir = ProcessInfo.processInfo.environment["PS_SELFTEST_WEB"] ?? ""
      let assets = (try? FileManager.default.contentsOfDirectory(atPath: webDir + "/assets")) ?? []
      let lullWeb = assets.filter { $0.hasSuffix(".js") }.contains { (try? String(contentsOfFile: webDir + "/assets/" + $0, encoding: .utf8))?.contains("lull:open") == true }
      guard let pg = page, lullWeb else { info.append("e2e=skipped-web-build-has-no-lullaby"); wakePart(); return }
      pg.evaluateJavaScript("(() => { const b = document.querySelector('.slp-btn'); if (!b || b.classList.contains('busy')) return 'none'; b.click(); return 'clicked'; })()") { v, _ in
        let clicked = (v as? String) == "clicked"
        info.append("e2e-sleep-button=\((v as? String) ?? "error")")
        later(outT + 1.0) {
          let c = L.card
          r.append(("e2e:the-tab-list-sleep-button-opens-the-island-chooser", clicked && L.isOpen && ci.kind == .lull && c != nil && !(c?.words.s.isEmpty ?? true)))
          info.append("e2e-card=\(c.map { "\($0.words.s.count)words,\($0.durations.count)durations,\($0.meetings.count)meetings,pick=\($0.pick.mode)/\($0.pick.how)" } ?? "none")")
          L.act(.cancel)
          later(backT) {
            r.append(("e2e:escape-cancels-back-into-the-island", !L.isOpen && !ci.isOpen && got.contains("lull:cancel") && tucked()))
            hideList()
            got = []
            later(0.6) { wakePart() }
          }
        }
      }
    }
    // f. the wake card
    func wakePart() {
      let wd: [String: Any] = ["id": "w1", "words": ["title": "You slept for 7 h 32", "lines": ["Average 7 h 05"], "close": "Close"], "nights": [["day": "2026-12-11", "mins": 452]]]
      L.wokeFromPage(wd)
      later(outT) {
        r.append(("wake:shows-and-tells-the-page", L.wakeOpen?.id == "w1" && ci.isOpen && ci.kind == .woke && got == ["lullWoke:shown|w1"]))
        Protected.simulate(front: true, signal: false)
        later(0.4) {
          r.append(("wake:steps-aside-for-1password", L.wakeOpen == nil && !ci.isOpen && tucked()))
          Protected.simulate(front: false, signal: false)
          later(2.2) {
            r.append(("wake:comes-back-after", L.wakeOpen?.id == "w1" && ci.isOpen))
            L.closeWake(sound: true)
            later(backT) {
              r.append(("wake:close-bounces-back-and-tells-the-page", L.wakeOpen == nil && !ci.isOpen && got.last == "lullWoke:closed|w1" && tucked()))
              L.wokeFromPage(wd)
              later(0.8) {
                r.append(("wake:closed-never-again", L.wakeOpen == nil && !ci.isOpen))
                r.append(("live:tells-the-page-only-lull-and-lullWoke", got.allSatisfy { $0.hasPrefix("lull:") || $0.hasPrefix("lullWoke:") }))
                info.append("wake-actions=\(got.joined(separator: ","))")
                finishAll()
              }
            }
          }
        }
      }
    }
  }
}
