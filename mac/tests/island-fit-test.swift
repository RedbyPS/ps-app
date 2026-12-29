import Foundation
import CoreGraphics
// Run: bash tests/island-fit-test.sh. How tall the open Dynamic Island is (Sources/IslandFitCore.swift, Master 1.88 islandfit):
// as tall as what it shows up to the room on the screen, then closed up, then scrolling with a soft fade. Pure values and
// the sources read as text: no window opens, Master is never started.
//
// The developer's case (11 Dec 2026, Master 1.87, fictional data here): the mail count, a timer line, four tasks and an ongoing meeting.
// Its open list was 296 points and the island's window only 270, so the window's edge cut the meeting row in half.
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool, _ info: String = "") { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)\(info.isEmpty ? "" : " (\(info))")") } }
typealias F = IslandFitCore

// The open list's rows as Island.swift listRows gives them (IslandModel.badgeH, IslandCloseCore.lineH, rowH, meetRowH ...).
let badge: CGFloat = 26, line: CGFloat = 22, row: CGFloat = 34, meet: CGFloat = 38, undo: CGFloat = 26, clock: CGFloat = 30, priv: CGFloat = 34
let red: [CGFloat] = [badge, line, row, row, row, row, meet]
/// 1.87's open list height (Island.swift expandedH until 1.87): 18, plus every row with an 8 point gap.
func old187(badges: Bool, line l: Bool, rows: Int, meet m: Bool, undo u: Bool = false, clock c: Bool = false) -> CGFloat {
  18 + (badges ? 34 : 0) + CGFloat(max(rows, 1)) * 42 + (u ? 34 : 0) + (m ? 46 : 0) + (l ? 30 : 0) + (c ? 38 : 0)
}

// Screens, Cocoa points (bottom left origin): the developer's 14 inch MacBook Pro (notch 38, Dock 70 at the bottom), a 13 inch Air
// (notch 33), a 1080p external with no notch (menu bar 24, Dock 80), and a small 1280 x 720 display with a big Dock.
struct Screen { var name: String; var h: CGFloat; var top: CGFloat; var dock: CGFloat; var notch: Bool }
let pro14 = Screen(name: "14 inch Pro", h: 982, top: 38, dock: 70, notch: true)
let air13 = Screen(name: "13 inch Air", h: 956, top: 33, dock: 64, notch: true)
let ext = Screen(name: "1080p external", h: 1080, top: 24, dock: 80, notch: false)
let small = Screen(name: "1280 x 720", h: 720, top: 24, dock: 140, notch: false)

/// Home at the top centre: the window's top is the screen's top. Around the notch the list starts below the notch;
/// the pill 6 points below the menu bar or notch.
func homeRoom(_ s: Screen, panelH: CGFloat, pill: Bool) -> CGFloat {
  let band = F.safeBand(frameMaxY: s.h, top: s.top, visibleMinY: s.dock)
  return F.room(edge: pill ? s.top + 6 : s.top, up: false, panelH: panelH, panelTop: s.h, safeTop: band.top, safeBottom: band.bottom)
}

// 1. what it shows: the same height as 1.87 gave whenever it fits (no new look), and exactly the rows' height
ok("The developer's case: 296 points, as 1.87 sized it", F.listH(red, gap: F.gap, top: F.padTop, bottom: F.padBottom) == old187(badges: true, line: true, rows: 4, meet: true))
for (rows, b, l, m, u, c) in [(1, false, false, false, false, false), (2, true, false, false, false, false), (4, true, true, true, true, true), (3, false, true, false, false, true)] {
  var list: [CGFloat] = []
  if b { list.append(badge) }; if l { list.append(line) }; list += Array(repeating: row, count: rows); if m { list.append(meet) }; if u { list.append(undo) }; if c { list.append(clock) }
  ok("\(rows) rows, badges \(b), line \(l), meeting \(m), undo \(u), clock \(c): the 1.87 height", F.listH(list, gap: F.gap, top: F.padTop, bottom: F.padBottom) == old187(badges: b, line: l, rows: rows, meet: m, undo: u, clock: c))
}
let roomy = F.fit(red, room: 1000)
ok("room to spare: the island is exactly as tall as its rows (no empty space), no scroll", roomy.height == 296 && !roomy.scroll && roomy.gap == F.gap && roomy.content == roomy.height)
ok("an empty list (Nothing marked as working) is one row", F.fit([row], room: 1000).height == F.padTop + row + F.padBottom)

// 2. the window: the developer's open island fits inside it at the notch and as the pill on every screen here (FAILS on 1.87: 270)
for s in [pro14, air13, ext, small] {
  let notchTotal = s.top + F.listH(red, gap: F.gap, top: F.padTop, bottom: F.padBottom)
  let pillTotal = s.top + 6 + F.listH(red, gap: F.gap, top: F.padTop, bottom: F.padBottom)
  if s.notch { ok("\(s.name): the window holds the developer's open island around the notch (\(Int(notchTotal)) of \(Int(IslandPlace.panelH)))", notchTotal <= IslandPlace.panelH) }
  ok("\(s.name): the window holds the developer's open island as the pill (\(Int(pillTotal)) of \(Int(IslandPlace.panelH)))", pillTotal <= IslandPlace.panelH)
}
// The most the open list ever shows: counts, timers line, four tasks, meeting, Undo and the clock row.
let most: [CGFloat] = [badge, line, row, row, row, row, meet, undo, clock]
ok("the window holds the most the open list ever shows, as the pill below a 38 point notch", 38 + 6 + F.listH(most, gap: F.gap, top: F.padTop, bottom: F.padBottom) <= IslandPlace.panelH)
ok("the private mode list (3 rows and its line) is never taller than 4 rows", F.listH([priv, row, row, row], gap: F.gap, top: 0, bottom: 0) <= F.listH([row, row, row, row], gap: F.gap, top: 0, bottom: 0))

// 3. the room: the window's edge and the screen's safe edge (notch, menu bar, Dock), from the island's fixed edge
let H = IslandPlace.panelH
for s in [pro14, air13, ext, small] {
  for pill in [false, true] where pill || s.notch {
    let r = homeRoom(s, panelH: H, pill: pill)
    let top = pill ? s.top + 6 : s.top
    ok("\(s.name) \(pill ? "pill" : "notch"): the room never passes the window's foot", top + r <= H + 0.01, "\(top + r)")
    ok("\(s.name) \(pill ? "pill" : "notch"): the room stops above the Dock with a margin", s.h - top - r >= s.dock + F.screenMargin - 0.01)
  }
}
ok("The developer's 14 inch Pro around the notch: room for his whole list (no scroll, no squeeze)", F.fit(red, room: homeRoom(pro14, panelH: H, pill: false)).height == 296)
ok("1.87's window was too small for it: 270 less the notch leaves less than 296", 270 - pro14.top < 296)
ok("the Dock: a taller Dock gives less room", homeRoom(Screen(name: "", h: 720, top: 24, dock: 300, notch: false), panelH: H, pill: true) < homeRoom(Screen(name: "", h: 720, top: 24, dock: 80, notch: false), panelH: H, pill: true))
ok("the Dock hidden (visible frame down to the bottom): the window is the limit", homeRoom(Screen(name: "", h: 1080, top: 24, dock: 0, notch: false), panelH: H, pill: true) == H - 30)
// A moved island (G Squad): opening downwards from its top edge, or upwards from its bottom edge in the lower half.
let s1080 = F.safeBand(frameMaxY: 1080, top: 24, visibleMinY: 80)
ok("moved, opening down near the Dock: stops above it", F.room(edge: 6, up: false, panelH: H, panelTop: 300, safeTop: s1080.top, safeBottom: s1080.bottom) == 300 - 88 - 6)
ok("moved, opening down high up: the window is the limit", F.room(edge: 6, up: false, panelH: H, panelTop: 1000, safeTop: s1080.top, safeBottom: s1080.bottom) == H - 6)
ok("moved, opening up from the window's foot: the window is the limit", F.room(edge: H - 6, up: true, panelH: H, panelTop: 600, safeTop: s1080.top, safeBottom: s1080.bottom) == H - 6)
ok("moved, opening up near the menu bar: stops below it", F.room(edge: H - 6, up: true, panelH: H, panelTop: 1080, safeTop: s1080.top, safeBottom: s1080.bottom) == (H - 6) - (1080 - (1080 - 24 - 8)))
let sNotch = F.safeBand(frameMaxY: 982, top: 38, visibleMinY: 70)
ok("moved, opening up below the notch: stops below the notch", F.room(edge: H - 6, up: true, panelH: H, panelTop: 982, safeTop: sNotch.top, safeBottom: sNotch.bottom) == (H - 6) - (38 + 8))
ok("no screen known (infinite band): the window only", F.room(edge: 30, up: false, panelH: H, panelTop: 0, safeTop: .infinity, safeBottom: -.infinity) == H - 30 && F.room(edge: H - 6, up: true, panelH: H, panelTop: 0, safeTop: .infinity, safeBottom: -.infinity) == H - 6)
ok("never below zero", F.room(edge: 500, up: false, panelH: H, panelTop: 100, safeTop: 0, safeBottom: 90) == 0)

// 4. closing up: a little short of room, the gaps shrink first (only as far as needed), nothing scrolls
let squeeze = F.fit(red, room: 270)
ok("short by a little: no scroll", !squeeze.scroll)
ok("short by a little: fits the room", squeeze.height <= 270, "\(squeeze.height)")
ok("short by a little: the gaps closed up, never below the least", squeeze.gap < F.gap && squeeze.gap >= F.tightGap)
ok("short by a little: still as tall as its rows (content == height)", squeeze.content == squeeze.height)
ok("closed up only as far as needed: one more point of gap would not fit", F.listH(red, gap: squeeze.gap + 1, top: F.tightPadTop, bottom: F.tightPadBottom) > 270)
let tightest = F.listH(red, gap: F.tightGap, top: F.tightPadTop, bottom: F.tightPadBottom)
ok("exactly the closed up height: fits without scrolling", !F.fit(red, room: tightest).scroll && F.fit(red, room: tightest).height == tightest)

// 5. scrolling: past the closed up height it scrolls, ends on a whole row and is never taller than the room
let scrollAt = F.fit(red, room: tightest - 1)
ok("one point short of closed up: it scrolls", scrollAt.scroll)
for room in stride(from: CGFloat(60), through: 400, by: 7) {
  let long = Array(repeating: row, count: 12) + [meet]
  let f = F.fit(long, room: room)
  // Round 2 finding 11: or, when the meeting row is taller than the rows that fit first, tall enough for it (the room
  // allowing), the row below then hidden whole at rest (IslandFitCore.band)
  let forTallest = abs(f.height - min(room, F.tightPadTop + long.max()! + F.tightPadBottom)) < 0.01 && F.band(offset: 0, fit: f).top == 0
  ok("12 tasks and a meeting in \(Int(room)): scrolls, fits, whole rows only", f.scroll && f.height <= room + 0.5 && f.content > f.height && (wholeRows(long, f) || forTallest))
  ok("12 tasks and a meeting in \(Int(room)): no large empty space (less than a row and a gap left over)", room - f.height < max(row, meet) + F.tightGap + 0.5 || f.height == F.tightPadTop + row + F.tightPadBottom)
}
/// The shown part of a scrolling list is its padding and the first k rows with their gaps, for some k.
func wholeRows(_ rows: [CGFloat], _ f: F.Fit) -> Bool {
  var h = f.padTop
  for (i, r) in rows.enumerated() {
    h += (i > 0 ? f.gap : 0) + r
    if abs(h + f.padBottom - f.height) < 0.01 { return true }
  }
  return false
}
ok("too small for even one row: still the first row (the window never cuts it, the room is only short)", F.fit(red, room: 10).height == F.tightPadTop + badge + F.tightPadBottom)

// 6. the soft fade: the top only once something has scrolled under it, the bottom while more is below
let fa = F.fades(offset: 0, content: 500, view: 200)
ok("at the top: no top fade, a full bottom fade", fa.top == 0 && fa.bottom == 1)
let fb = F.fades(offset: 300, content: 500, view: 200)
ok("at the end: a full top fade, no bottom fade", fb.top == 1 && fb.bottom == 0)
let fc = F.fades(offset: 4, content: 500, view: 200)
ok("just started: the top fade comes in softly", fc.top > 0 && fc.top < 1)
ok("macOS's rubber band past either end never goes outside 0 to 1", F.fades(offset: -30, content: 500, view: 200).top == 0 && F.fades(offset: 330, content: 500, view: 200).bottom == 0)

// 8. Gate 2 (Astra 14): after a scroll the list comes to rest on a row boundary (IslandFitCore.stops and rest), never at
// whatever offset the swipe stopped, with rows of different heights. The developer's case in a 120 point room: the island shows the
// counts, the timers line and one task (106 points) and scrolls the rest.
let small120 = F.fit(red, room: 120)
ok("The developer's case in 120 points: scrolls, 106 tall, 258 of list", small120.scroll && small120.height == 106 && small120.content == 258, "\(small120.height) \(small120.content)")
ok("its resting offsets are each row's top less the padding, as uneven as the rows, then the list's end", small120.stops == [0, 29, 54, 91, 128, 152], "\(small120.stops)")
/// Each row's top in the list (points down from the list's top), at the fit's gap and padding.
func tops(_ rows: [CGFloat], _ f: F.Fit) -> [CGFloat] {
  var y = f.padTop, t: [CGFloat] = []
  for (i, r) in rows.enumerated() { if i > 0 { y += f.gap }; t.append(y); y += r }
  return t
}
/// At rest at `o`: no row is cut by the top edge beyond the sliver the first rest shows (padTop less the gap), and the
/// first row in view starts exactly padTop below the edge, or the list is at its end with the last row whole.
func clean(_ rows: [CGFloat], _ f: F.Fit, at o: CGFloat) -> Bool {
  let t = tops(rows, f), end = f.content - f.height
  if abs(o - end) < 0.01 { return abs(t[t.count - 1] + rows[rows.count - 1] + f.padBottom - (o + f.height)) < 0.01 }
  guard let i = t.firstIndex(where: { $0 >= o - 0.01 }) else { return false }
  let startsRight = abs(t[i] - o - f.padTop) < 0.01
  let above = i > 0 ? max(0, t[i - 1] + rows[i - 1] - o) : 0
  return startsRight && above <= f.padTop - f.gap + 0.01
}
ok("The developer's case: every resting offset shows a whole row at the top (and the end the last row whole)", small120.stops.allSatisfy { clean(red, small120, at: $0) })
// A swipe that stops part way: it settles on the next row boundary the way it moved, never back, never past it.
ok("a mouse wheel notch down from the top (10 points): settles on the next row (29), not back at 0", F.rest(10, from: 0, stops: small120.stops) == 29)
ok("a notch up from 29 (to 19): settles back on 0", F.rest(19, from: 29, stops: small120.stops) == 0)
ok("a swipe from 29 that stops at 100 (part way into the row at 91): on to 128", F.rest(100, from: 29, stops: small120.stops) == 128)
ok("a swipe up from 152 that stops at 60: back to 54", F.rest(60, from: 152, stops: small120.stops) == 54)
ok("within half a point of a row boundary: stays on it", F.rest(54.4, from: 29, stops: small120.stops) == 54 && F.rest(90.6, from: 128, stops: small120.stops) == 91)
ok("the rubber band past the top settles at the top", F.rest(-30, from: 29, stops: small120.stops) == 0)
ok("the rubber band past the end settles at the end", F.rest(152 + 40, from: 128, stops: small120.stops) == 152)
ok("the list a point shorter in the window (the counts at their natural height): never rests past its real end", F.rest(150.5, from: 128, stops: small120.stops, end: 151) == 151 && F.rest(200, from: 128, stops: small120.stops, end: 151) == 151)
ok("not scrolling: the only rest is the top", F.fit(red, room: 1000).stops == [0] && F.fit(red, room: 270).stops == [0])
// Every offset a swipe can stop at, from every rest, on lists of rows of many heights in many rooms.
var lcg: UInt32 = 188
func next(_ n: Int) -> Int { lcg = lcg &* 1664525 &+ 1013904223; return Int(lcg >> 8) % n }
let heights: [CGFloat] = [22, 26, 30, 34, 38, 46, 25.5]
var swept = 0, sweepBad: [String] = []
for _ in 0..<60 {
  let rows = (0..<(3 + next(14))).map { _ in heights[next(heights.count)] }
  let room = CGFloat(50 + next(250))
  let f = F.fit(rows, room: room)
  guard f.scroll else { continue }
  let s = f.stops, end = f.content - f.height, t = tops(rows, f)
  // the stops: ascending from 0 to the end, every row's top less the padding before the end (none skipped), all clean
  let rowStops = t.map { $0 - f.padTop }.filter { $0 < end - 0.5 }
  if s.first != 0 || s.last != end || s != rowStops + [end] || zip(s, s.dropFirst()).contains(where: { $0 >= $1 }) { sweepBad.append("stops \(rows) room \(room): \(s)") }
  if !s.allSatisfy({ clean(rows, f, at: $0) }) { sweepBad.append("cut at rest \(rows) room \(room)") }
  for from in s {
    for o in stride(from: -20, through: end + 20, by: 0.5) {
      swept += 1
      let r = F.rest(o, from: from, stops: s)
      let c = min(max(o, 0), end)
      guard s.contains(r) else { sweepBad.append("off a stop: \(o) from \(from) -> \(r)"); continue }
      if s.contains(where: { abs($0 - c) <= 0.5 }) { if abs(r - c) > 0.5 { sweepBad.append("left a stop: \(o) -> \(r)") }; continue }
      // the next stop the way it moved: down (c past where it rested) the first stop below c, up the last above it
      let want = c > from ? s.first(where: { $0 > c })! : s.last(where: { $0 < c })!
      if r != want { sweepBad.append("\(rows) from \(from) at \(o): \(r), want \(want)") }
    }
  }
}
ok("rows of different heights, 60 lists: every swipe that stops part way settles on the next row boundary the way it moved (\(swept) offsets)", sweepBad.isEmpty && swept > 10000, sweepBad.prefix(3).joined(separator: "; "))

// 7. the island draws it so (the views need a window to run, so the sources are read as text)
let root = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
let island = (try? String(contentsOfFile: root + "/Sources/Island.swift", encoding: .utf8)) ?? ""
let fit = (try? String(contentsOfFile: root + "/Sources/IslandFit.swift", encoding: .utf8)) ?? ""
func body(_ from: String, _ to: String) -> String {
  guard let a = island.range(of: from), let b = island.range(of: to, range: a.upperBound..<island.endIndex) else { return "" }
  return String(island[a.lowerBound..<b.lowerBound])
}
let expandedH = body("func expandedH() -> CGFloat {", "func listRows()")
ok("expandedH sizes the task list by IslandFitCore (no uncapped sum)", expandedH.contains("listFit().height") && !expandedH.contains("rowsH"))
let rowsFn = body("func listRows() -> [CGFloat] {", "func listRoom()")
for (what, key) in [("the counts", "IslandModel.badgeH"), ("the timers line", "IslandCloseCore.lineH"), ("the private line", "IslandModel.privH"), ("the tasks", "IslandModel.rowH"), ("the meeting", "IslandModel.meetRowH"), ("Undo", "IslandModel.undoH"), ("the clock row", "IslandTimerDock.hoverRowH - 8")] {
  ok("listRows counts \(what)", rowsFn.contains(key))
}
let view = body("var tasksExpanded: some View {", "/// Master 1.66: the meeting kept in the open island")
ok("the view draws the gaps and padding the fit chose", view.contains("spacing: f.gap") && view.contains(".padding(.top, f.padTop).padding(.bottom, f.padBottom)"))
ok("the view draws each row at the height listRows counts (the counts at their natural height, under badgeH)", view.contains(".frame(height: IslandCloseCore.lineH)") && view.contains(".frame(height: IslandModel.rowH)") && view.contains(".frame(height: IslandModel.undoH)"))
ok("the view scrolls only when the fit says so", view.contains("if f.scroll { IslandFitScroll(fit: f)"))
ok("the notch stays put above the list (never scrolls under the camera)", view.contains("if !m.pill { Color.clear.frame(height: m.geo.notchH) }"))
ok("the scroll is masked by the soft fade and is exactly the fit's height", fit.contains(".mask(IslandFitMask(") && fit.contains(".frame(height: fit.height)") && fit.contains("IslandFitCore.fades("))
ok("the scroll settles on a row boundary after a swipe or a wheel (IslandFitSettle, IslandFitCore.rest)", fit.contains(".background(IslandFitSettle(stops: fit.stops))") && fit.contains("IslandFitCore.rest(") && fit.contains("didEndLiveScrollNotification") && fit.contains("boundsDidChangeNotification") && fit.contains("reflectScrolledClipView"))
ok("the settle view only listens (takes no clicks)", fit.contains("override func hitTest(_ point: NSPoint) -> NSView? { nil }"))
ok("the room reads the Dock (the visible frame's bottom)", body("func listRoom() -> CGFloat {", "func listFit()").contains("g.visibleMinY"))

// 9. Gate 2 round 2 finding 11: at rest both edges of what shows fall between rows (IslandFitCore.band), uneven rows
// included: every row is whole or hidden, the band never empty, the first row shown at the top. The developer's case first.
/// The rows cut by either edge of what shows at `o` (none is right).
func cutRows(_ rows: [CGFloat], _ f: F.Fit, at o: CGFloat) -> [Int] {
  let b = F.band(offset: o, fit: f), t = tops(rows, f)
  return rows.indices.filter { i in
    guard rows[i] <= f.height - f.padTop - f.padBottom + 0.01 else { return false }   // a room too small for it: shown as it is
    let a = t[i] - o, z = a + rows[i]
    return !((a >= b.top - 0.01 && z <= b.bottom + 0.01) || z <= b.top + 0.01 || a >= b.bottom - 0.01)
  }
}
func showsSome(_ rows: [CGFloat], _ f: F.Fit, at o: CGFloat) -> Bool {
  let b = F.band(offset: o, fit: f), t = tops(rows, f)
  return rows.indices.contains { i in
    let a = t[i] - o, z = a + rows[i]
    if rows[i] > f.height - f.padTop - f.padBottom + 0.01 { return z > b.top && a < b.bottom }   // too tall for the room: shown as it is
    return a >= b.top - 0.01 && z <= b.bottom + 0.01
  }
}
ok("R2 finding 11 the developer's case at 54: the row 136 to 170 the viewport ends inside (at 160) is hidden whole, and the row cut at the top",
   F.band(offset: 54, fit: small120) == (top: 5, bottom: 82) && cutRows(red, small120, at: 54).isEmpty, "\(F.band(offset: 54, fit: small120))")
ok("R2 finding 11 the developer's case: at every rest both edges fall between rows", (small120.stops + [small120.content - small120.height]).allSatisfy { cutRows(red, small120, at: $0).isEmpty && showsSome(red, small120, at: $0) })
ok("R2 finding 11 not scrolling: everything shows", F.band(offset: 0, fit: F.fit(red, room: 1000)) == (top: 0, bottom: F.fit(red, room: 1000).height))
ok("R2 finding 11 a row too tall for the room is never hidden (it could never show whole)", { let f = F.fit([20, 120, 20], room: 60); return f.height == 60 && F.band(offset: 0, fit: f).bottom == f.height && F.band(offset: 23, fit: f) == (top: 5, bottom: 60) }())
ok("R2 finding 11 the island is tall enough for its tallest row when the room allows", { let f = F.fit([25.5, 46, 30, 26, 22], room: 88); return f.scroll && f.height == 64 && cutRows([25.5, 46, 30, 26, 22], f, at: 0).isEmpty }())
var bandBad: [String] = [], bandSwept = 0
for _ in 0..<200 {
  let rows = (0..<(3 + next(14))).map { _ in heights[next(heights.count)] }
  let room = CGFloat(50 + next(250))
  let f = F.fit(rows, room: room)
  guard f.scroll else { continue }
  for o in f.stops + [f.content - f.height] {
    bandSwept += 1
    if !cutRows(rows, f, at: o).isEmpty || !showsSome(rows, f, at: o) { bandBad.append("\(rows) room \(room) at \(o): cut \(cutRows(rows, f, at: o))") }
  }
  if F.band(offset: 0, fit: f).top != 0 { bandBad.append("\(rows) room \(room): the first row hidden") }
}
ok("R2 finding 11 \(bandSwept) resting places on 200 random lists: both edges between rows, something always shows", bandBad.isEmpty, bandBad.prefix(3).joined(separator: " | "))

print("\n\(n - bad)/\(n) passed")
exit(bad == 0 ? 0 : 1)
