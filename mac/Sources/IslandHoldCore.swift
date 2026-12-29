import CoreGraphics
import Foundation

// 2.00 (the developer, 24 Dec 2026: he moves the mouse up to press Acknowledged, the island opens under the mouse and the button moves away):
// while a card hangs from the island, the pointer does not make the island grow. Pure, so tests/island-hold-test.sh checks it.
enum IslandHoldCore {
  /// free: nothing hangs there. slow: cards that may stay for hours (client emails, finished chats, the notes of a call). still: a card
  /// that asks something and goes when it is answered.
  enum Hold: Equatable { case free, slow, still }
  static func hold(asks: Bool, stays: Bool) -> Hold { asks ? .still : stays ? .slow : .free }
  /// The pop up whose turn it is (IslandQueue): the notes of a call stay all through it, everything else asks.
  static func asks(kind: String?) -> Bool { kind != nil && !stays(kind: kind) }
  static func stays(kind: String?) -> Bool { kind == "notes" }

  /// How long the pointer has to rest on the island before it opens; nil: it does not open. The pill opens at once and the notch after a
  /// short rest, as always, when nothing hangs from it. With cards that stay, only a pointer that really rests there opens it.
  static let slowRest: TimeInterval = 0.6
  static func rest(_ h: Hold, pill: Bool, intent: TimeInterval) -> TimeInterval? {
    switch h {
    case .free: return pill ? 0 : intent
    case .slow: return slowRest
    case .still: return nil
    }
  }
  /// May the card go to its new place now? Not from under a pointer that is on it, whatever made the island change (a mail that pops, a
  /// longer task). It is asked again a moment later.
  static func mayMove(card: CGRect, pointer: CGPoint, shown: Bool) -> Bool { !shown || !card.contains(pointer) }
  static let again: TimeInterval = 0.4
}
