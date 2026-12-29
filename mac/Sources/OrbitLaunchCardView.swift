import SwiftUI

// The Unable to launch card drawn (the developer's addition, 1.88 orbfix): what the island morphs into when Launch in CLI cannot
// start a chat. The 1.87 check-in stage (IslandCheckIn.swift) does the morph out of the island and the bounce back; this is
// only the card's face: the title, the plain reason, the chat's own local facts and three buttons. It knows nothing of the
// feed, files or other apps (the owner, OrbitLaunchCard.swift, does what the buttons say), so tests/orbit-launch-card.sh
// draws it into pictures with no window.

/// The card's small changing state (no @State: Master is built without SwiftUI's macros).
final class OrbLaunchCardModel: ObservableObject {
  /// Which button just copied (it says Copied for a moment); -1 none.
  @Published var copied = -1
  /// The button under the pointer; -1 none.
  @Published var hover = -1
}

struct OrbLaunchCardView: View {
  var card: OrbLaunch.Card
  var home: String
  var tz: TimeZone = .current
  @ObservedObject var m: OrbLaunchCardModel
  var copyPath: () -> Void
  var copyCommand: () -> Void
  var tryAgain: () -> Void

  static let size = CGSize(width: 540, height: 352)

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 10) {
        Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 15, weight: .semibold)).foregroundColor(Color(red: 1, green: 0.62, blue: 0.1))
        Text(OrbLaunch.unableTitle).font(.system(size: 17, weight: .semibold)).foregroundColor(.white).lineLimit(1)
      }
      Text(card.failure.reason).font(.system(size: 13.5, weight: .medium)).foregroundColor(Color(white: 0.76)).lineLimit(2)
        .fixedSize(horizontal: false, vertical: true).padding(.top, 6)
      Rectangle().fill(Color.white.opacity(0.09)).frame(height: 1).padding(.vertical, 12)
      VStack(alignment: .leading, spacing: 0) {
        ForEach(Array(OrbLaunch.lines(card, home: home, tz: tz).enumerated()), id: \.offset) { _, l in
          HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(l.0).font(.system(size: 11.5, weight: .semibold)).foregroundColor(Color(white: 0.5)).frame(width: 92, alignment: .leading).lineLimit(1)
            Text(l.1).font(.system(size: 12.5, weight: .medium)).foregroundColor(Color(white: 0.9)).lineLimit(1).truncationMode(.middle)
              .frame(maxWidth: .infinity, alignment: .leading)
          }
          .frame(height: 22)
          .accessibilityElement(children: .combine)
        }
      }
      Spacer(minLength: 10)
      HStack(spacing: 8) {
        pill(0, m.copied == 0 ? OrbLaunch.copied : OrbLaunch.copyPath, primary: false, enabled: card.copyPath != nil) { copyPath(); flash(0) }
        pill(1, m.copied == 1 ? OrbLaunch.copied : OrbLaunch.copyCommand, primary: false, enabled: card.command != nil) { copyCommand(); flash(1) }
        Spacer(minLength: 0)
        pill(2, OrbLaunch.tryAgain, primary: true, enabled: true, action: tryAgain)
      }
    }
    .padding(.horizontal, 22).padding(.vertical, 20)
    .frame(width: Self.size.width, height: Self.size.height, alignment: .topLeading)
  }
  /// A rounded button in the island's card style: the accent filled for the main one, a faint white for the others.
  private func pill(_ i: Int, _ title: String, primary: Bool, enabled: Bool, action: @escaping () -> Void) -> some View {
    let over = m.hover == i && enabled
    return Button(action: action) {
      Text(title).font(.system(size: 12.5, weight: .semibold)).foregroundColor(.white.opacity(enabled ? 1 : 0.4)).lineLimit(1)
        .padding(.horizontal, 14).frame(height: 30)
        .background(Capsule().fill(primary ? Color(red: 0xec / 255, green: 0x4e / 255, blue: 0x86 / 255).opacity(over ? 1 : 0.9) : Color.white.opacity(over ? 0.16 : 0.1)))
        .overlay(Capsule().stroke(Color.white.opacity(primary ? 0 : 0.12), lineWidth: 1))
        .contentShape(Capsule())
    }
    .buttonStyle(.plain)
    .disabled(!enabled)
    .onHover { [m] on in if on { m.hover = i } else if m.hover == i { m.hover = -1 } }
    .accessibilityLabel(title)
  }
  private func flash(_ i: Int) {
    m.copied = i
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.4) { [m] in if m.copied == i { m.copied = -1 } }
  }
}
