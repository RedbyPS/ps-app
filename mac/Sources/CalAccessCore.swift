import Foundation

// What Master does with macOS's answer about Calendar access (Master 1.72, Jan 21 Nov 2026: "Calendar access is off" with Open
// settings, although Calendar access is on in macOS settings and Master shows his calendar items). Pure, no EventKit, so
// tests/calaccess-test.swift runs it with plain numbers (EKAuthorizationStatus raw values).
//
// The cause: Master remembered that it had asked macOS once ("localCal.asked") and, from then on, read macOS's "not decided"
// as a refusal. But macOS only says "not decided" when it has NO answer for this copy of Master: the first time, after the
// privacy settings were reset, or after Master was signed with another key (a G Squad, own or the developer build replacing the other,
// as on Jan's Mac). A real "Don't Allow" is "denied" (2), which macOS keeps by itself and never asks again for, so Master's
// own memory was never needed. Now:
// - full access (3; "authorized" before macOS 14 is the same number): read.
// - denied (2), restricted (1), add only (4, macOS 14: may write, cannot read): access is really off. Only these show
//   "Calendar access is off" with the button to System Settings.
// - not decided (0): never "off". A click on the Calendar switch or the refresh icon asks macOS (it shows its question
//   only because it has no answer); anything else says "ask" and keeps the copy Master already has.
// - a number this Master does not know (a newer macOS): never "off" either, and no read (a read without access finds no
//   events, which would empty the meetings Master already shows); it says "ask", like not decided.
enum CalAccessCore {
  enum Decision: Equatable { case read, off, askMacOS, notAsked }

  static func decide(status raw: Int, ask: Bool) -> Decision {
    switch raw {
    case 3: return .read
    case 1, 2, 4: return .off
    case 0: return ask ? .askMacOS : .notAsked
    default: return .notAsked
    }
  }

  /// The status word the page gets for a decision that answers at once (core/localcal.ts LocalCalStatus).
  static func reply(_ d: Decision) -> String? {
    switch d {
    case .off: return "denied"
    case .notAsked: return "ask"
    case .read, .askMacOS: return nil
    }
  }
}

/// The main-thread Calendar bridge owns one request scope and one operation in that scope.
/// The page's token is echoed; the native generations also distinguish successive watches and reads.
struct CalReadScope {
  struct Session: Equatable {
    let token: String
    fileprivate let generation = UUID()
  }

  struct Work: Equatable {
    enum Kind { case permission, fetch }
    let session: Session
    let kind: Kind
    fileprivate let generation = UUID()
  }

  private(set) var account: String?
  private(set) var session: Session?
  private(set) var work: Work?
  private var retired: [String] = []

  static func token(_ value: Any?) -> String? {
    guard let text = value as? String, (1...128).contains(text.utf8.count),
          text.utf8.allSatisfy({ (33...126).contains($0) }) else { return nil }
    return text
  }

  @discardableResult
  mutating func accountChanged(_ value: Any?) -> Bool {
    let next = Self.token(value).flatMap { $0 == "ps-overlay" ? nil : $0 }
    guard next != account else { return false }
    invalidate()
    account = next
    return true
  }

  mutating func activate(_ token: String) -> Session? {
    guard account != nil, !retired.contains(token) else { return nil }
    if let session, session.token == token { return session }
    invalidate()
    let next = Session(token: token)
    session = next
    return next
  }

  mutating func invalidate() {
    if let session {
      retired.append(session.token)
      if retired.count > 64 { retired.removeFirst() }
    }
    session = nil
    work = nil
  }

  mutating func turnOff(_ value: Any?) -> Bool {
    if let value {
      guard let token = Self.token(value), session?.token == token else { return false }
    }
    invalidate()
    return true
  }

  /// Keep the token for the denied status, but invalidate the former watcher and every completion.
  mutating func permissionChanged(_ previous: Session) -> Session? {
    guard session == previous else { return nil }
    work = nil
    let next = Session(token: previous.token)
    session = next
    return next
  }

  mutating func begin(_ kind: Work.Kind, in session: Session) -> Work? {
    guard self.session == session, work == nil else { return nil }
    let next = Work(session: session, kind: kind)
    work = next
    return next
  }

  mutating func finish(_ completed: Work) -> Bool {
    guard session == completed.session, work == completed else { return false }
    work = nil
    return true
  }
}
