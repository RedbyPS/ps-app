import SwiftUI

// 2.00: the Dynamic Island in the new Mac design (approved by the developer on 23 Dec 2026), drawn only while MacDesign is on
// (IslandModel.newLook). Island.swift asks this file in a few places, each behind newLook; with the old design on none of it
// runs and the island is 1.94's.
// It changes how the island looks, never what it does: the same black out of the notch, the same places, widths, hover, drag,
// clicks and timers. New: bigger words, a red ring to tick, one plain count, and thin lines between plain rows when it opens.
// The person's own island look still wins: only a colour nobody picked is swapped (the page sends the same few defaults for
// those, web src/core/islandlook.ts pillTones and notchTones).
enum MacLook {
  static let ink = islandHex("#FBF5F4")!, dim = islandHex("#B9AAA8")!, red = islandHex("#E3291F")!, coral = islandHex("#FF9A90")!, floor = islandHex("#140405")!

  /// A colour the page sent because nobody picked one, or this side's own starting value: the new design's colour instead.
  private static func swap(_ c: Color, _ hex: String, _ own: Color, _ to: Color) -> Color { c == islandHex(hex) || c == own ? to : c }

  static func notch(_ t: NotchTones) -> NotchTones {
    var n = t; let o = NotchTones()
    if !t.tinted { n.glow = red }                       // Halo with no colour picked
    guard t.fill == nil else { return n }               // a Background was picked: every word was worked out for it
    n.fg = swap(t.fg, "#f2f2f2", o.fg, ink); n.dim = swap(t.dim, "#808080", o.dim, dim)
    if !t.tinted { n.accent = red }
    n.mail = coral; n.lead = coral; n.chat = coral; n.done = red
    return n
  }
  static func pill(_ t: PillTones) -> PillTones {
    guard t.style == "classic", t.bg == .black || t.bg == islandHex("#000000") else { return t }   // a look or a Background was picked
    var n = t; let o = PillTones()
    n.fg = swap(t.fg, "#f2f2f2", o.fg, ink); n.dim = swap(t.dim, "#808080", o.dim, dim)
    n.accent = swap(t.accent, "#bfbfbf", o.accent, red)
    n.mail = coral; n.lead = coral; n.chat = coral; n.done = red
    return n
  }
}

/// A row of the open island in the new design, with its height: the same list sizes the island and draws it.
struct NewIslandRow: Identifiable {
  enum Kind { case priv, none, task(IslandTask), left, meet(String, TMeet), mail, leads, undo(IslandTask), clock, chats }
  var id: String
  var h: CGFloat
  var kind: Kind
}
extension IslandModel {
  /// 32 and the list's gap of 8 make the approved picture's 40; IslandFitCore closes the gaps up when room is short, as ever.
  static let newRowH: CGFloat = 32
  /// What the open island shows, top to bottom: the tasks first, then the plain rows (time left, the meeting, the counts).
  var newRows: [NewIslandRow] {
    let H = IslandModel.newRowH
    var r: [NewIslandRow] = []
    if st.priv && !rows.isEmpty { r.append(NewIslandRow(id: "priv", h: IslandModel.privH, kind: .priv)) }
    if rows.isEmpty && ticked == nil { r.append(NewIslandRow(id: "none", h: H, kind: .none)) }
    r += rows.map { NewIslandRow(id: "t:" + $0.id, h: H, kind: .task($0)) }
    if clocksAny || st.lp != nil { r.append(NewIslandRow(id: "left", h: H, kind: .left)) }
    if let hm = hoverMeet { r.append(NewIslandRow(id: "meet", h: IslandModel.meetRowH(record: ScreenRecIsland.shared.meetingButtonsShown(hm.mt)), kind: .meet(hm.mode, hm.mt))) }
    if st.mail > 0 { r.append(NewIslandRow(id: "mail", h: H, kind: .mail)) }
    if st.leads > 0 { r.append(NewIslandRow(id: "leads", h: H, kind: .leads)) }
    if undoable, let t = ticked { r.append(NewIslandRow(id: "undo", h: IslandModel.undoH, kind: .undo(t))) }
    if IslandTimerDock.shared.hoverRow(self) { r.append(NewIslandRow(id: "clock", h: IslandTimerDock.hoverRowH - 8, kind: .clock)) }
    if OrbitIslandHub.shared.rowExtra > 0 { r.append(NewIslandRow(id: "chats", h: OrbitIslandHub.shared.rowExtra, kind: .chats)) }
    return r
  }
}

extension IslandView {
  // ---------- closed ----------
  /// The task's line around the notch and in the pill: the ring, the words, the count. Only the task when closed (Master 1.74)
  /// keeps its own rule: then it is the words alone, in the middle.
  @ViewBuilder var newClosedRow: some View {
    let small = m.pill && pt.compact, size: CGFloat = small ? 12.5 : 14, ring: CGFloat = small ? 16 : 19, h = m.pill ? m.pillH : 30
    VStack(spacing: 0) {
      if !m.pill { Color.clear.frame(height: m.geo.notchH) }
      Group {
        if m.trimmed { taskOnlyRow(size: size) } else {
          HStack(spacing: 7) {
            IslandDndMoonMark(m: m, size: size)
            if m.st.tickLeft { tickOrUndo(size: ring) }
            iconMark(size: size - 2); titleText(size: size)
            Spacer(minLength: 4)
            newCounts
            if !m.st.tickLeft { tickOrUndo(size: ring) }
            IslandClockSlot(m: m, color: accent, size: size + 2)
          }
          .opacity(m.opacity)
        }
      }
      .padding(.horizontal, small ? 12 : 14)
      .frame(height: h)
    }
  }
  /// The counts beside the task: client emails as one plain number, lead replies with their arrow. A click opens the email
  /// panel as before. With neither, how many more tasks there are.
  @ViewBuilder var newCounts: some View {
    if m.st.lp != nil { leafMark(small: true) }
    if m.st.mail > 0 { newCount(m.st.mail, via: IslandMailOpen.gmail) }
    if m.st.leads > 0 { badge("arrowshape.turn.up.left.fill", m.st.leads, leadC, small: true, via: IslandMailOpen.instantly) }
    if m.st.mail == 0 && m.st.leads == 0 { moreText }
  }
  func newCount(_ n: Int, via: String) -> some View {
    Button(action: { m.openMail(via) }) {
      Text("\(n)").font(.system(size: 12, weight: .bold)).monospacedDigit().foregroundColor(onInk)
        .padding(.horizontal, 5).frame(minWidth: 20, minHeight: 20).background(Capsule().fill(fg)).contentShape(Capsule()).fixedSize()
    }
    .buttonStyle(.plain)
    .help(IslandMailOpen.hover(via: via, n: n))
  }
  /// What reads on a plate in the words' own colour: the island behind it.
  var onInk: Color { usePill ? (pt.bg == .black ? MacLook.floor : pt.bg) : nt.fill ?? MacLook.floor }

  // ---------- open ----------
  func newTaskList(_ f: IslandFitCore.Fit) -> some View {
    let rows = m.newRows, first = rows.first?.id
    return VStack(alignment: .leading, spacing: f.gap) {
      ForEach(rows) { r in
        newRow(r).frame(maxWidth: .infinity, minHeight: r.h, maxHeight: r.h, alignment: r.id == "chats" ? .top : .center)
          // The meeting draws its own line, and the chats row has its own outline.
          .overlay(alignment: .top) { if r.id != first && r.id != "meet" && r.id != "chats" { Rectangle().fill(fg.opacity(0.13)).frame(height: 1).offset(y: f.scroll ? 0 : -(f.gap + 1) / 2) } }   // scrolling: inside its row, so a row hidden at rest takes its line along
          .transition(.opacity)
      }
    }
    .padding(.horizontal, 16).padding(.top, f.padTop).padding(.bottom, f.padBottom)
  }
  @ViewBuilder private func newRow(_ r: NewIslandRow) -> some View {
    switch r.kind {
    case .priv: privateBanner
    case .none: Text("Nothing marked as working").font(.system(size: 15, weight: .medium)).foregroundColor(dimC).frame(maxWidth: .infinity, alignment: .leading)
    case .task(let t): newTaskRow(t)
    case .left:
      HStack(spacing: 10) {
        if m.st.lp != nil { leafMark(small: false) }
        if m.st.day?.end != nil, m.ticked == nil, !m.privateShown { newLabel("Left today") }
        Spacer(minLength: 0)
        WorkClock(m: m, color: fg)
        DayClocks(m: m, color: fg, size: 15)
      }
    case .meet(let mode, let mt): meetRow(mode, mt)
    case .mail: newCountRow("Client emails", m.st.mail, via: IslandMailOpen.gmail)
    case .leads: newCountRow("Lead replies", m.st.leads, via: IslandMailOpen.instantly)
    case .undo(let t): undoRow(t)
    case .clock: IslandClockHover(m: m, fg: fg, dim: dimC, accent: accent)
    case .chats: OrbitIslandRow(m: m, fg: fg)
    }
  }
  private func newLabel(_ s: String) -> some View { Text(s).font(.system(size: 15, weight: .medium)).foregroundColor(dimC).lineLimit(1) }
  /// A long title takes two smaller lines, as it always had two.
  private func newTaskRow(_ t: IslandTask) -> some View {
    let c = t.dim ? dimC : fg
    return HStack(spacing: 9) {
      if m.st.tickLeft { tickButton(t, size: 19, hit: 24) }
      VStack(alignment: .leading, spacing: 0) {
        if t.dim { Text("NEXT UP").font(.system(size: 9.5, weight: .heavy)).kerning(0.8).foregroundColor(dimC) }
        ViewThatFits(in: .horizontal) {
          Text(t.title).font(.system(size: 15, weight: .semibold)).lineLimit(1)
          Text(t.title).font(.system(size: 13, weight: .semibold)).lineLimit(t.dim ? 1 : 2)
        }
        .foregroundColor(c)
      }
      Spacer(minLength: 0)
      // What the closed island shows at the end of its line stays there when it opens.
      if !m.trimmed, m.st.mail > 0, t.id == m.rows.first?.id { newCount(m.st.mail, via: IslandMailOpen.gmail) }
      if !m.st.tickLeft { tickButton(t, size: 19, hit: 24) }
    }
  }
  private func newCountRow(_ label: String, _ n: Int, via: String) -> some View {
    Button(action: { m.openMail(via) }) {
      HStack(spacing: 10) {
        newLabel(label)
        Spacer(minLength: 0)
        Text("\(n)").font(.system(size: 15, weight: .bold)).monospacedDigit().foregroundColor(fg)
      }
      .frame(maxHeight: .infinity).contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .help(IslandMailOpen.hover(via: via, n: n))
  }
}
