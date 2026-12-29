import Foundation

/// "Are you sure": which phrase lets someone straight in, and who sees which one. Pure; tests/ays-phrase-test.sh.
enum AysPhrase {
  /// The developer's own. Other people never see it (publicOne).
  static let today = "I am sure, I swear on Master"
  static let until193 = "I am sure, I swear on PS"   // old name: the developer's phrase until 1.93, still in settings saved then
  static let publicOne = "Yes, I am absolutely sure"

  /// What saved settings mean now. Only the exact old default moves on: that one the app put there. Anything else, even the same words with
  /// other capitals or a full stop, somebody typed in Settings, so it is theirs and stays. It works as typed: capitals and signs at the end
  /// do not count when the card compares (AreYouSure.norm).
  static func loaded(_ saved: String) -> String { saved == until193 ? today : saved }
  static func shown(_ phrase: String, red: Bool) -> String { !red && phrase == today ? publicOne : phrase }
}
