// Connect Claude or Codex on the Dynamic Island (Master 1.87), the rules only: no windows, no Keychain, no sounds, no clock.
// tests/assist-link-test.sh checks every part with fakes. AssistLink.swift draws it and talks to AssistService.
//
// The developer, 9 Dec 2026: clicking Connect in the Tab list must play one smooth move: the list animates out by itself, then the island
// grows out of its own shape into a small card that walks the person through the key, step by step. The flow stays simple:
// paste the key, then one click on "This is Claude" or "This is Codex" (the likely one is already picked from the key's
// shape). Existing sign ins are checked first. The key goes only into this Mac's Keychain; saving the key and a verified
// sign in stay two separate receipts. The full key is never logged and never shown: the card shows its kind and last four.
// The card is sized to its content, never covers the screen, and never takes focus or shows over 1Password or Signal.
import Foundation

// MARK: - the words (no em or en dashes, short and plain)

enum AssistLinkWords {
  /// The Tab list task and the card's name (the page says the same: web src/core/assistlink.ts LINK_WORDS.title).
  static let title = "Enter Claude or Codex API key"
  static let checking = "Looking for Claude or Codex"
  static let paste = "Paste your API key"
  static let pasteNote = "Saved only in this Mac's Keychain"
  static let placeholder = "API key"
  static let fieldLabel = "API key, hidden as you type"
  static let next = "Next"
  static let pick = "Which one is this key for?"
  static let isClaude = "This is Claude"
  static let isCodex = "This is Codex"
  static let useKey = "Use an API key"
  static let saving = "Saving to your Keychain"
  static let verifying = "Checking your sign in"
  static let badKey = "That does not look like an API key"
  static let saveFailed = "The key was not saved. Try again."
  static let loginFailed = "That sign in did not work. Use an API key instead."
  static let tryAgain = "Try again"
  static let close = "Close"
  static let cardLabel = "Connect Claude or Codex"
  static func name(_ p: AssistPick) -> String { p == .claude ? "Claude" : p == .chatgpt ? "Codex" : "Apple's AI" }
  static func use(_ p: AssistPick) -> String { "Use \(name(p))" }
  static func found(_ picks: [AssistPick]) -> String {
    let names = picks.map(name)
    return names.count > 1 ? "\(names[0]) and \(names[1]) are signed in" : "\(names.first ?? "Claude") is signed in on this Mac"
  }
  static func savedKey(_ p: AssistPick) -> String { "\(name(p)) key saved" }
  static func linked(_ p: AssistPick) -> String { "\(name(p)) linked" }
  static func pickLabel(_ p: AssistPick, suggested: Bool) -> String { (p == .claude ? isClaude : isCodex) + (suggested ? ", suggested" : "") }

  static var all: [String] {
    [title, checking, paste, pasteNote, placeholder, fieldLabel, next, pick, isClaude, isCodex, useKey, saving, verifying, badKey, saveFailed,
     loginFailed, tryAgain, close, cardLabel, use(.claude), use(.chatgpt), found([.claude]), found([.chatgpt]), found([.claude, .chatgpt]),
     savedKey(.claude), savedKey(.chatgpt), linked(.claude), linked(.chatgpt), pickLabel(.claude, suggested: true), pickLabel(.chatgpt, suggested: false)]
  }
}

// MARK: - the key: a guess from its shape, and the only way the card ever shows it

enum AssistKeyFormat {
  /// Anthropic keys start "sk-ant-"; OpenAI keys start "sk-" ("sk-proj-", "sk-svcacct-", older plain "sk-"). Anything else: no guess,
  /// and the person picks. Only a pre-selection: the person always confirms with one click.
  static func guess(_ raw: String) -> AssistPick? {
    let k = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if k.hasPrefix("sk-ant-") { return .claude }
    if k.hasPrefix("sk-") { return .chatgpt }
    return nil
  }
  /// What the card shows of a key: its known kind and the last four characters, never more ("sk-ant-...wXyZ" as dots).
  /// Anything that is not a valid key shows only dots.
  static func masked(_ raw: String) -> String {
    guard let k = AssistKey.clean(raw) else { return dots }
    let head = ["sk-ant-", "sk-proj-", "sk-svcacct-", "sk-"].first { k.hasPrefix($0) } ?? ""
    return head + dots + String(k.suffix(4))
  }
  static let dots = "\u{2022}\u{2022}\u{2022}\u{2022}"
}

// MARK: - the steps

enum AssistLinkStep: String, Equatable, CaseIterable { case hidden, checking, found, paste, pick, saving, done, failed }

/// The flow as a small state machine. It never holds the key: `submit` gets the pasted text once, keeps only its guess, its
/// masked form and whether it is valid, and asks the controller (by an effect) to keep or forget the real value.
struct AssistLinkFlow: Equatable {
  private(set) var step: AssistLinkStep = .hidden
  /// Providers whose sign in was verified on this Mac (the check runs first).
  private(set) var found: [AssistPick] = []
  /// The pre-selected provider on the pick step (from the key's shape), or nil.
  private(set) var guess: AssistPick?
  private(set) var masked = ""
  /// An error line on the paste step or the failed step.
  private(set) var line = ""
  /// What the done step names, and how: a saved key (true) or a verified sign in (false). Two receipts, never mixed.
  private(set) var linked: AssistPick?
  private(set) var savedKey = false
  /// Bumps each time a wrong key is pasted (the field shakes once per bump).
  private(set) var shakes = 0
  /// The provider Settings asked to link (its own Link button), used on the pick step when the key's shape says nothing.
  private(set) var hint: AssistPick?

  enum Event: Equatable {
    case open(AssistPick?)
    case checked([AssistPick])
    /// Master 1.88 (review finding 8): one sign in found while the other is still being checked.
    case oneFound(AssistPick)
    case checkSlow
    case useLogin(AssistPick)
    case useKey
    case submit(String)
    case pick(AssistPick)
    case stored(AssistPick, Bool)
    case verified(AssistPick, Bool)
    case retry
    case escape
    case close
    case blocked
    case settled
  }
  enum Effect: Equatable {
    case checkLogins
    case verifyLogin(AssistPick)
    case keepSecret          // the controller keeps the cleaned key in memory until the pick
    case storeKey(AssistPick)
    case clearSecret
    case takeKeyboard
    case giveBackKeyboard
    case collapse
    case hideNow             // 1Password or Signal came to the front, the Mac locked: gone at once, no animation
    case holdThenSettle
    case cue(AssistLinkCue)
    case shake
  }

  var visible: Bool { step != .hidden }

  mutating func send(_ e: Event) -> [Effect] {
    switch (step, e) {
    case (.hidden, .open(let h)):
      self = AssistLinkFlow()
      hint = h == .apple ? nil : h
      step = .checking
      return [.cue(.open), .takeKeyboard, .checkLogins]
    case (.checking, .checked(let picks)):
      found = AssistPick.allCases.filter { $0 != .apple && picks.contains($0) }
      step = found.isEmpty ? .paste : .found
      return []
    case (.checking, .oneFound(let p)) where p != .apple:
      found = AssistPick.allCases.filter { $0 != .apple && ($0 == p || found.contains($0)) }
      return []
    case (.checking, .checkSlow):
      // Master 1.88 (review finding 8): a sign in already found is offered even if the other check is still slow.
      step = found.isEmpty ? .paste : .found
      return []
    case (.found, .useLogin(let p)) where found.contains(p):
      step = .saving; linked = p; savedKey = false
      return [.verifyLogin(p)]
    case (.found, .useKey), (.failed, .retry):
      step = .paste; line = ""
      return [.clearSecret, .takeKeyboard]
    case (.paste, .submit(let raw)):
      guard AssistKey.clean(raw) != nil else {
        line = AssistLinkWords.badKey; shakes += 1
        return [.clearSecret, .shake]
      }
      guess = AssistKeyFormat.guess(raw) ?? hint
      masked = AssistKeyFormat.masked(raw)
      line = ""
      step = .pick
      return [.keepSecret]
    case (.pick, .pick(let p)) where p != .apple:
      step = .saving; linked = p; savedKey = true
      return [.storeKey(p), .clearSecret]
    case (.saving, .stored(let p, let ok)) where savedKey && p == linked:
      return finish(ok, failLine: AssistLinkWords.saveFailed)
    case (.saving, .verified(let p, let ok)) where !savedKey && p == linked:
      return finish(ok, failLine: AssistLinkWords.loginFailed)
    case (.done, .settled):
      step = .hidden
      return [.clearSecret, .giveBackKeyboard, .collapse]
    case (_, .escape), (_, .close):
      guard visible else { return [] }
      step = .hidden
      return [.clearSecret, .giveBackKeyboard, .collapse]
    case (_, .blocked):
      // Master 1.88: hidden may still mean the way back into the island is playing (Escape, or settled after done), with the
      // window and its monitors up until it lands. 1Password or Signal ends that at once too, whatever the step says.
      guard visible else { return [.clearSecret, .hideNow] }
      step = .hidden
      return [.clearSecret, .giveBackKeyboard, .hideNow]
    default:
      return []   // a late answer from a step already left, or a click that does not belong to this step
    }
  }

  private mutating func finish(_ ok: Bool, failLine: String) -> [Effect] {
    if ok { step = .done; line = ""; return [.cue(.done), .giveBackKeyboard, .holdThenSettle] }
    step = .failed; line = failLine
    return [.cue(.error)]
  }
}

enum AssistLinkCue: String, Equatable { case open, done, error }

// MARK: - when it may open, when it may take the keyboard

enum AssistLinkRules {
  /// Opens only from a click in Master (the list's Connect or Settings), with the vault open, never in a test copy's real panel,
  /// never over 1Password or Signal, Private hold or a locked screen.
  static func mayOpen(unlocked: Bool, protectedFront: Bool, privateHold: Bool, screenLocked: Bool) -> Bool {
    unlocked && !protectedFront && !privateHold && !screenLocked
  }
  /// Master 1.88 (review finding 7): the page sends the link message only while the assistant is switched On and says so; a message
  /// without that (an older page, or anything else) never opens the card.
  static func pageSaysOn(_ msg: [String: Any]) -> Bool { msg["on"] as? Bool == true }
  /// The card's own field takes the keyboard only after a click in Master opened it, never over 1Password or Signal, never in a test copy.
  static func mayTakeKeyboard(openedByClick: Bool, protectedFront: Bool, test: Bool) -> Bool {
    openedByClick && !protectedFront && !test
  }
  /// The list goes first (web src/core/assistlink.ts LEAVE_MS and LEAVE_SOFT_MS), then the island grows.
  static func listOut(reduce: Bool) -> TimeInterval { reduce ? 0.12 : 0.24 }
  /// Low Power Mode counts as Reduce Motion here: fades only, no squeeze, no overshoot, no shake.
  static func reduce(systemReduce: Bool, pageReduce: Bool, lowPower: Bool) -> Bool { systemReduce || pageReduce || lowPower }
  /// The login check never holds the card: after this long the paste step shows anyway, and a late answer is ignored.
  static let checkWait: TimeInterval = 6
  /// How long "Claude key saved" stays before the card goes back into the island.
  static let doneHold: TimeInterval = 1.5
}

// MARK: - the shape: sized to its content, grown out of the island's own shape

/// A card's size and corner radii (points). `top` is 0 when it hangs from the notch (flush with the top of the screen).
struct AssistLinkBox: Equatable {
  var w: Double
  var h: Double
  var top: Double
  var bottom: Double
}

enum AssistLinkPlace: String, Equatable { case notch, pill, movedUp, none }

enum AssistLinkGeo {
  /// The window the card lives in (fixed while it is up, so nothing outside the card ever moves).
  static let panelW: Double = 420, panelH: Double = 200
  static let maxW: Double = 372
  static let maxContentH: Double = 118
  /// The content's own size per step (without the notch band on top).
  static func content(_ s: AssistLinkStep, lineShown: Bool) -> (w: Double, h: Double) {
    switch s {
    case .hidden: return (0, 0)
    case .checking, .saving, .done: return (288, 48)
    case .found: return (maxW, 94)
    case .paste: return (maxW, 94)   // a wrong key says so in the note's place: the card keeps its size
    case .pick: return (maxW, 98)
    case .failed: return (maxW, 86)
    }
  }
  /// The card for a step: the content plus the notch band when it hangs from the notch. A pill card is round all round.
  /// It is never narrower than the island under it (up to the widest card), so the island never peeks out at its sides.
  static func box(_ s: AssistLinkStep, lineShown: Bool, place: AssistLinkPlace, notchH: Double, islandW: Double = 0) -> AssistLinkBox {
    let c = content(s, lineShown: lineShown)
    let w = min(maxW, max(c.w, islandW))
    if place == .notch {
      let h = c.h + notchH
      return AssistLinkBox(w: w, h: h, top: 0, bottom: min(24, h / 2))
    }
    let r = min(24, c.h / 2)
    return AssistLinkBox(w: w, h: c.h, top: r, bottom: r)
  }
  /// Where the content starts below the card's top (the camera's band in notch mode).
  static func contentTop(place: AssistLinkPlace, notchH: Double) -> Double { place == .notch ? notchH : 0 }
  /// The island's own shape as the card's starting and ending box.
  static func islandBox(w: Double, h: Double, place: AssistLinkPlace) -> AssistLinkBox {
    place == .notch ? AssistLinkBox(w: w, h: h, top: 0, bottom: min(15, h / 2)) : AssistLinkBox(w: w, h: h, top: h / 2, bottom: h / 2)
  }

  /// The box between two boxes. `p` may pass 1 a little (a spring's overshoot); sizes never go below a sliver.
  static func morph(_ a: AssistLinkBox, _ b: AssistLinkBox, _ p: Double) -> AssistLinkBox {
    func l(_ x: Double, _ y: Double) -> Double { x + (y - x) * p }
    let w = max(8, l(a.w, b.w)), h = max(8, l(a.h, b.h))
    return AssistLinkBox(w: w, h: h, top: max(0, min(l(a.top, b.top), h / 2)), bottom: max(0, min(l(a.bottom, b.bottom), h / 2)))
  }
  /// The squeeze before the card comes out: the island breathes in a little (anchored at its top edge).
  static func squeezed(_ a: AssistLinkBox, _ s: Double) -> AssistLinkBox {
    AssistLinkBox(w: a.w * (1 - 0.06 * s), h: a.h * (1 - 0.18 * s), top: a.top, bottom: a.bottom)
  }

  /// The card's rectangle in the window, top left origin. It hangs from the window's top edge (or stands on its bottom edge
  /// when the island was moved to the lower half), centred on the island unless that would leave the window.
  static func rect(_ b: AssistLinkBox, dx: Double, growsUp: Bool) -> (x: Double, y: Double, w: Double, h: Double) {
    let room = max(0, (panelW - b.w) / 2)
    let off = max(-room, min(room, dx))
    return (panelW / 2 + off - b.w / 2, growsUp ? panelH - b.h : 0, b.w, b.h)
  }

  /// The window's frame on screen (bottom left origin, points) for the island's shape, and which way the card grows.
  /// No island on screen: the card grows from a small pill under the menu bar, centred. Always inside the screen.
  static func panelFrame(island: (x: Double, y: Double, w: Double, h: Double)?, screen: (x: Double, y: Double, w: Double, h: Double),
                         menuBottom: Double) -> (x: Double, y: Double, growsUp: Bool, dx: Double) {
    let a = island ?? (screen.x + screen.w / 2 - 100, menuBottom - 6 - 34, 200, 34)
    let growsUp = a.y + a.h / 2 < screen.y + screen.h / 2
    let cx = a.x + a.w / 2
    let x = max(screen.x + 4, min(screen.x + screen.w - panelW - 4, cx - panelW / 2))
    var y = growsUp ? a.y : a.y + a.h - panelH
    y = max(screen.y, min(screen.y + screen.h - panelH, y))
    return (x, y, growsUp, cx - (x + panelW / 2))
  }
}

// MARK: - the motion (one number, 0 at the old shape and 1 at the new one)

struct AssistLinkSpring: Equatable {
  var response: Double
  var damping: Double
  /// Where SwiftUI's spring(response:dampingFraction:) is after `t` seconds (it starts at 0 and settles at 1). The self test
  /// samples the same curve frame by frame for its pictures.
  func at(_ t: Double) -> Double {
    guard t > 0 else { return 0 }
    let w0 = 2 * Double.pi / response, z = min(damping, 0.999)
    let wd = w0 * (1 - z * z).squareRoot()
    return 1 - exp(-z * w0 * t) * (cos(wd * t) + (z * w0 / wd) * sin(wd * t))
  }
  /// When it is still within half a hundredth of the end for good.
  var settle: Double { -log(0.005) / ((2 * Double.pi / response) * min(damping, 0.999)) }
}

enum AssistLinkMotion {
  static let squeezeFor: TimeInterval = 0.09
  static let open = AssistLinkSpring(response: 0.44, damping: 0.76)
  static let step = AssistLinkSpring(response: 0.36, damping: 0.84)
  static let close = AssistLinkSpring(response: 0.32, damping: 0.92)
  static let reduceFor: TimeInterval = 0.2
  /// Under Reduce Motion (and Low Power Mode) the progress eases with no overshoot.
  static func eased(_ t: Double) -> Double {
    let x = max(0, min(1, t / reduceFor))
    return x * x * (3 - 2 * x)
  }
  /// The card's fill: it fades in over the first part of the way out of the island and fades out at the end of the way back,
  /// so the island's own look (any colour) never jumps.
  static func fill(_ p: Double, closing: Bool) -> Double {
    closing ? max(0, min(1, (1 - p) / 0.18)) : max(0, min(1, p / 0.14))
  }
  /// The old step's words fade out over the first 40 percent, the new step's come in over the last 55 percent.
  static func oldWords(_ p: Double) -> Double { max(0, min(1, 1 - p / 0.4)) }
  static func newWords(_ p: Double) -> Double { max(0, min(1, (p - 0.45) / 0.55)) }
}

// MARK: - frame checks (pure: two pictures in, where they differ out)

enum AssistLinkFrames {
  /// The smallest rectangle (pixels, top left origin) holding every pixel that differs by more than `tol` in any channel,
  /// or nil when the two pictures are the same. Both are RGBA, row by row, `w` by `h`.
  static func changed(_ a: [UInt8], _ b: [UInt8], w: Int, h: Int, tol: Int = 2) -> (x0: Int, y0: Int, x1: Int, y1: Int)? {
    guard a.count == b.count, a.count >= w * h * 4 else { return (0, 0, w - 1, h - 1) }
    var x0 = Int.max, y0 = Int.max, x1 = -1, y1 = -1
    for y in 0..<h {
      let row = y * w * 4
      for x in 0..<w {
        let i = row + x * 4
        if abs(Int(a[i]) - Int(b[i])) > tol || abs(Int(a[i + 1]) - Int(b[i + 1])) > tol || abs(Int(a[i + 2]) - Int(b[i + 2])) > tol || abs(Int(a[i + 3]) - Int(b[i + 3])) > tol {
          x0 = min(x0, x); y0 = min(y0, y); x1 = max(x1, x); y1 = max(y1, y)
        }
      }
    }
    return x1 < 0 ? nil : (x0, y0, x1, y1)
  }
  /// True when `inner` lies inside `outer` (both inclusive pixel boxes).
  static func inside(_ inner: (x0: Int, y0: Int, x1: Int, y1: Int), _ outer: (x0: Int, y0: Int, x1: Int, y1: Int)) -> Bool {
    inner.x0 >= outer.x0 && inner.y0 >= outer.y0 && inner.x1 <= outer.x1 && inner.y1 <= outer.y1
  }
  /// The tallest run of rows inside a card that are all one flat colour (an empty band), in pixels. The card is sized to its
  /// content when this stays small.
  static func emptyBand(_ px: [UInt8], w: Int, box: (x0: Int, y0: Int, x1: Int, y1: Int), inset: Int) -> Int {
    var best = 0, run = 0
    let xa = box.x0 + inset, xb = box.x1 - inset
    guard xb > xa, box.y1 >= box.y0 else { return 0 }
    for y in box.y0...box.y1 {
      let base = (y * w + xa) * 4
      var flat = true
      for x in xa...xb {
        let i = (y * w + x) * 4
        if abs(Int(px[i]) - Int(px[base])) > 6 || abs(Int(px[i + 1]) - Int(px[base + 1])) > 6 || abs(Int(px[i + 2]) - Int(px[base + 2])) > 6 { flat = false; break }
      }
      run = flat ? run + 1 : 0
      best = max(best, run)
    }
    return best
  }
}
