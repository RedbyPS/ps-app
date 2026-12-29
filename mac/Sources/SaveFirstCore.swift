import Foundation

// Master 1.74: an edit made just before Master quits or reloads a page is saved first (the developer, 22 Nov 2026: "on update it
// sometimes deletes the updates I made recently"). Quit (an app update and its relaunch, the Hatch scene's restart, Quit in
// the menu) and the reload for a new web build first ask each page to save: the box being typed in, a save still waiting,
// and a save on its way to storage (web core/savenow.ts, window.__psSaveNow).
//
// 1.93 Grace (recovery-1.93-design.md sections 3, 4 and R6; design review section 4; native review round 2): nothing
// destructive happens unless every page PROVES its changes are on this Mac's disk. Unknown never authorises. One round,
// in the web contract's order (grace/recovery 618ddbd5, tests/grace-hooks.test.ts):
//  1. freeze: window.__psFreeze(true) on every surface (the Tab list, the Reply window, the Second Computer window and
//     the main page): keys, pointers, paste and drop held, new vault writes and queued Tab list bridge writes gated,
//     nothing unmounted;
//  2. save: window.__psSaveNow() (every live editor flushed, a mini task waiting for Enter included), the other surfaces
//     first, then the main page, which holds the vault and receives their writes;
//  3. check: window.__psAllSaved() on every surface.
// Each answer is read with the page's edit count (window.__psEditGen) and its identity (a token Master keeps on that page's
// window, gone when it reloads). Go only when every answer is a real true, the edit count did not move between the save
// and the check, the identity is the same in all three steps (and, for the later steps of an app update, the count and
// identity are those of the update's first round). Anything else: quit asks
// (SaveFirstAlert), a reload waits, Cmd+R and an update refuse, and every surface is thawed (window.__psFreeze(false)).
// Nothing is hidden or reset before a go. Wired in main.swift (savePagesFirst) and Updater.swift. Tested in
// tests/savefirst-test.sh.
enum SaveFirstCore {
  /// The page's identity: a token Master leaves on that page's window. A reloaded page has a new window, so a new token.
  static let epochJS = "(window.__psNativeEpoch || (window.__psNativeEpoch = Date.now().toString(36) + '.' + Math.random().toString(36).slice(2)))"
  static let genJS = "(typeof window.__psEditGen === 'function' ? window.__psEditGen() : null)"
  /// Step 2 (null: no hook).
  static let js = "return typeof window.__psSaveNow === 'function' ? [await window.__psSaveNow(), \(genJS), \(epochJS)] : null"
  /// Step 1 (null: no hook). Idempotent: the later rounds of an update ask it again.
  static let freezeJS = "return typeof window.__psFreeze === 'function' ? [window.__psFreeze(owner, true), \(genJS), \(epochJS)] : null"
  /// Step 3 (null: no hook). Synchronous, no side effects.
  static let checkJS = "return typeof window.__psAllSaved === 'function' ? [window.__psAllSaved(owner), \(genJS), \(epochJS)] : null"
  /// After a refusal (and after a reload, for a surface that was not reloaded): inputs and bridge writes come back.
  static let thawJS = "if (typeof window.__psFreeze === 'function') window.__psFreeze(owner, false); return true"
  // Round 3 (native review round 2, finding 2; web contract grace/recovery 38ce231c): every freeze has an owner, the
  // round's token (SaveFirstGate), passed to the page as the JS argument `owner`. __psFreeze(owner, true) answers whether
  // that owner holds a freeze after the call; __psFreeze(owner, false) removes only that owner's; __psAllSaved(owner) is
  // also false once that owner's freeze no longer holds, so a round that lost its freeze never goes on.

  /// Seconds for the save step, all surfaces (the page itself gives up after 3).
  static let limit: Double = 4
  /// Seconds the other surfaces may take before the main page is asked anyway (it holds the vault and must still save).
  static let pageLimit: Double = 1.8
  /// Seconds for the freeze step, and for the check step.
  static let freezeLimit: Double = 0.8
  static let checkLimit: Double = 0.8
  /// The decision's own safety net in applicationShouldTerminate (every limit above ends before it).
  static let decisionNet: Double = 6.5
  /// Round 3: how long a quit may wait for another round to give the gate back (a round ends within decisionNet).
  static let gateWait: Double = 7
  /// Every surface that can hold an edit, in order: the ones whose writes travel to the main page first, the main last.
  static let order = ["overlay", "reply", "second", "main"]
  static let main = "main"

  /// One answer from a page.
  enum Reply: Equatable {
    case yes, no
    /// The hook is not on the page (an older web build, or a page still starting).
    case missing
    /// An answer that is not a boolean.
    case other
    /// The call failed: a JS error, or the page went away.
    case error
    /// No answer yet, or none in time.
    case silent
  }
  /// A page's edit count: a number, no hook, or something else.
  enum Gen: Equatable { case value(Double), missing, bad }

  /// One answer: yes or no, the page's edit count and its identity, read in the same turn.
  struct Answer: Equatable {
    var reply: Reply
    var gen: Gen
    var epoch: String?
    static let silent = Answer(reply: .silent, gen: .missing, epoch: nil)
  }

  /// Only a real JS boolean counts: 1 or "true" is .other.
  static func reply(of v: Any) -> Reply {
    if v is NSNull { return .other }
    guard let n = v as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { return .other }
    return n.boolValue ? .yes : .no
  }
  static func gen(of v: Any) -> Gen {
    if v is NSNull { return .missing }
    guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite else { return .bad }
    return .value(n.doubleValue)
  }

  /// What a call to the page came back with: [answer, edit count, identity], or null when the hook is missing.
  static func answer(_ r: Result<Any, Error>) -> Answer {
    switch r {
    case .failure: return Answer(reply: .error, gen: .bad, epoch: nil)
    case .success(let v):
      if v is NSNull { return Answer(reply: .missing, gen: .missing, epoch: nil) }
      guard let a = v as? [Any], a.count == 3 else { return Answer(reply: .other, gen: .bad, epoch: nil) }
      let e = (a[2] as? String).flatMap { $0.isEmpty ? nil : $0 }
      return Answer(reply: reply(of: a[0]), gen: gen(of: a[1]), epoch: e)
    }
  }

  /// Whether a web view holds one of Master's own pages (none yet, or about:blank: nothing there to save).
  static func hasPage(_ url: String?) -> Bool { url?.hasPrefix("ps://app/") ?? false }

  /// One page's answers in a round.
  struct PageAnswer: Equatable {
    var save = Answer.silent, freeze = Answer.silent, check = Answer.silent
    /// The main page: its save was asked after every other surface answered, so it covers their last writes.
    var covered = true
  }
  /// What a passed round proves about one page: its edit count and identity. An update's later rounds must find them
  /// unchanged (no edit, no reload since).
  struct Binding: Equatable { var gen: Double; var epoch: String }

  enum Verdict: Equatable { case go, ask }

  /// Go only when every page proved it: three real trues, the main page covering the others, the edit count unchanged
  /// from the save to the check (the freeze's own count may be lower: the save flushes editors), one identity in all
  /// three steps, and (bound) the same pages with the same count and identity as the first round. No page at all:
  /// nothing to save. There is no other exception.
  /// Round 3: the check (__psAllSaved(owner)) also proves the page is still frozen by this round's owner, and
  /// (surfacesNow) the surfaces that hold a page at the check must be exactly the round's: a window opened during the
  /// round refuses it.
  static func decide(_ pages: [String: PageAnswer], bound: [String: Binding]? = nil, surfacesNow: Set<String>? = nil) -> Verdict {
    if let bound, Set(bound.keys) != Set(pages.keys) { return .ask }   // a surface came or went since the first round
    if let now = surfacesNow, now != Set(pages.keys) { return .ask }    // a surface came or went during this round
    for (name, a) in pages {
      guard a.save.reply == .yes, a.freeze.reply == .yes, a.check.reply == .yes, a.covered else { return .ask }
      guard case .value(let g) = a.save.gen, a.check.gen == .value(g), case .value = a.freeze.gen else { return .ask }
      guard let e = a.save.epoch, a.freeze.epoch == e, a.check.epoch == e else { return .ask }
      if let b = bound?[name], b != Binding(gen: g, epoch: e) { return .ask }
    }
    return .go
  }
  /// The binding a passed round gives (nil unless it passed).
  static func binding(_ pages: [String: PageAnswer]) -> [String: Binding]? {
    guard decide(pages) == .go else { return nil }
    var b: [String: Binding] = [:]
    for (n, a) in pages { if case .value(let g) = a.save.gen, let e = a.save.epoch { b[n] = Binding(gen: g, epoch: e) } }
    return b
  }

  /// Seconds before an automatic reload that was refused tries again (the 20 s update tick never asks sooner).
  static let reloadRetry: Double = 60
}

/// The words of the quit question and of a refused reload or update, in one place. Approved by the developer (v4 packet, 19 Dec
/// 2026), byte for byte: change them here only, and only with his yes.
enum SaveFirstWords {
  static let quitTitle = "Some changes may not be saved"
  static let quitText = "If you quit now, changes that are not saved on this Mac yet can be lost."
  /// The default button (Return, Esc and closing it do the same).
  static let keepOpen = "Keep Master open"
  static let quitAnyway = "Quit anyway"
  /// Cmd+R and Relaunch to finish, refused: the line that already ships (TzPeople.tsx, App.tsx Refresh).
  static let couldNotSave = "Could not save. Try again."
}

/// Whether the quit question is shown or hidden (SaveFirstAlert.present): hidden the moment 1Password or Signal is in
/// front, shown again when neither is, left alone otherwise.
enum SaveFirstAlertRule {
  enum Action: Equatable { case show, hide, none }
  static func action(visible: Bool, protectedFront: Bool) -> Action {
    if protectedFront { return visible ? .hide : .none }
    return visible ? .none : .show
  }
}

/// Round 3 (native review round 2, finding 2): destructive rounds never overlap. A quit, a manual or automatic reload
/// and an app update (from its first round to its restart or its refusal) each hold the gate, with an owner token, for
/// the whole round and its destructive step. Only the holder's token releases it. A reload or an update that finds it
/// taken waits for its next try; a quit waits its turn (bounded by its safety net). Main thread only.
final class SaveFirstGate {
  enum Owner: String { case quit, reload, autoReload, overlayReload, update }
  private(set) var holder: (owner: Owner, token: String)?
  private var waiting: [(owner: Owner, id: Int, got: (String) -> Void)] = []
  private var nextId = 0
  private let makeToken: () -> String
  init(makeToken: @escaping () -> String = { UUID().uuidString }) { self.makeToken = makeToken }
  var busy: Bool { holder != nil }

  /// The gate now, or nil when taken.
  func tryAcquire(_ o: Owner) -> String? {
    guard holder == nil else { return nil }
    let t = makeToken()
    holder = (o, t)
    return t
  }
  /// The gate as soon as it is free (now, if it is). Returns an id that cancel() takes.
  @discardableResult
  func acquire(_ o: Owner, _ got: @escaping (String) -> Void) -> Int {
    nextId += 1
    if let t = tryAcquire(o) { got(t); return nextId }
    waiting.append((o, nextId, got))
    return nextId
  }
  /// A waiter that no longer wants it (a quit whose safety net answered).
  func cancel(_ id: Int) { waiting.removeAll { $0.id == id } }
  /// Only the holder's own token releases; the next waiter gets it.
  func release(_ token: String) {
    guard holder?.token == token else { return }
    holder = nil
    guard !waiting.isEmpty else { return }
    let w = waiting.removeFirst()
    let t = makeToken()
    holder = (w.owner, t)
    w.got(t)
  }
  func holds(_ token: String) -> Bool { holder?.token == token }
}

/// One round of asking the pages (see SaveFirstCore). Pure bookkeeping: the caller asks the pages and drives the timers.
///  - Freeze: every surface at once; the save only when every one answered true.
///  - Save: every surface but the main page at once; the main page when they all answered, or after `pageLimit`. Asked
///    before they all answered, its answer does not cover their last writes: once they have, it is asked once more
///    (never while its first save still runs: the page would hand a second ask the first one's promise).
///  - Check only when every save proved itself.
///  - Late answers (from an older ask, an older step, or after the decision) change nothing. `done` runs exactly once.
final class SaveFirstRun {
  enum Phase: Equatable { case freezing, saving, checking, decided }
  let pages: [String]
  let bound: [String: SaveFirstCore.Binding]?
  private(set) var phase = Phase.freezing
  private(set) var answers: [String: SaveFirstCore.PageAnswer] = [:]
  /// Pages a freeze was sent to (the caller thaws every surface after a refusal).
  private(set) var freezeSent = Set<String>()
  private var saveStarted = false
  private var askSave: ((String, Int) -> Void)?
  private var askFreeze: ((String, Int) -> Void)?
  private var askCheck: ((String, Int) -> Void)?
  private var done: ((SaveFirstCore.Verdict, [String: SaveFirstCore.Binding]?) -> Void)?
  private var latest: [String: Int] = [:]
  private var waiting = Set<String>()
  private var covers: [Int: Bool] = [:]
  private var stepAsks: [String: Int] = [:]
  private var seq = 0
  private var reasked = false
  private var started = false
  /// Round 3: the surfaces that hold a page now, read once more when the check is in (a window opened during the round
  /// refuses it). nil: not checked (tests of the bookkeeping alone).
  var surfacesNow: (() -> Set<String>)?
  /// Run when the save step, and the check step, go out (the caller starts their time limits; the freeze's starts with
  /// start()).
  var onSave: () -> Void = {}
  var onCheck: () -> Void = {}

  init(pages: [String], bound: [String: SaveFirstCore.Binding]? = nil,
       askSave: @escaping (String, Int) -> Void, askFreeze: @escaping (String, Int) -> Void, askCheck: @escaping (String, Int) -> Void,
       done: @escaping (SaveFirstCore.Verdict, [String: SaveFirstCore.Binding]?) -> Void) {
    self.pages = SaveFirstCore.order.filter { pages.contains($0) }
    self.bound = bound
    self.askSave = askSave; self.askFreeze = askFreeze; self.askCheck = askCheck; self.done = done
    for p in self.pages { answers[p] = SaveFirstCore.PageAnswer() }
  }

  private var feeders: [String] { pages.filter { $0 != SaveFirstCore.main } }
  private var hasMain: Bool { pages.contains(SaveFirstCore.main) }
  private var feedersAnswered: Bool { feeders.allSatisfy { latest[$0] != nil && !waiting.contains($0) } }

  func start() {
    guard phase == .freezing, !started else { return }
    started = true
    guard !pages.isEmpty else { return finish() }
    for p in pages { seq += 1; stepAsks[p] = seq }
    freezeSent = Set(pages)
    for p in pages { askFreeze?(p, stepAsks[p]!) }
  }

  /// A page answered the freeze.
  func froze(_ page: String, _ n: Int, _ a: SaveFirstCore.Answer) {
    guard phase == .freezing, stepAsks[page] == n else { return }
    stepAsks[page] = nil
    answers[page]?.freeze = a
    guard stepAsks.isEmpty else { return }
    guard answers.values.allSatisfy({ $0.freeze.reply == .yes }) else { return finish() }
    phase = .saving
    saveStarted = true
    onSave()
    if feeders.isEmpty { ask(SaveFirstCore.main) } else { feeders.forEach(ask) }
  }
  /// The freeze's time (SaveFirstCore.freezeLimit) ran out.
  func freezeTimedOut() { if phase == .freezing && started { finish() } }

  private func ask(_ p: String) {
    seq += 1
    latest[p] = seq
    waiting.insert(p)
    answers[p]?.save = .silent
    if p == SaveFirstCore.main { covers[seq] = feedersAnswered }
    askSave?(p, seq)
  }

  /// The other surfaces' share of the time (SaveFirstCore.pageLimit, from onSave) ran out: the main page is asked anyway.
  func pageTimedOut() {
    guard phase == .saving, saveStarted, hasMain, latest[SaveFirstCore.main] == nil else { return }
    ask(SaveFirstCore.main)
  }

  /// A page answered the save.
  func saved(_ page: String, _ n: Int, _ a: SaveFirstCore.Answer) {
    guard phase == .saving, latest[page] == n, waiting.contains(page) else { return }
    waiting.remove(page)
    answers[page]?.save = a
    if page == SaveFirstCore.main { answers[page]?.covered = covers[n] ?? false }
    if hasMain {
      if latest[SaveFirstCore.main] == nil { if feedersAnswered { ask(SaveFirstCore.main) } }
      else { reaskIfUncovered() }
    }
    if waiting.isEmpty && latest.count == pages.count { afterSaving() }
  }

  private func reaskIfUncovered() {
    guard !reasked, feedersAnswered, let a = answers[SaveFirstCore.main], !a.covered, !waiting.contains(SaveFirstCore.main),
          latest[SaveFirstCore.main] != nil else { return }
    reasked = true
    ask(SaveFirstCore.main)
  }

  /// The save's whole time (SaveFirstCore.limit, from onSave) ran out: decide with what came in.
  func timedOut() { if phase == .saving && saveStarted { afterSaving() } }

  private func afterSaving() {
    guard phase == .saving else { return }
    let proven = answers.values.allSatisfy { $0.save.reply == .yes && $0.covered }
    guard proven else { return finish() }
    phase = .checking
    stepAsks = [:]
    for p in pages { seq += 1; stepAsks[p] = seq }
    onCheck()
    for p in pages { askCheck?(p, stepAsks[p]!) }
  }

  /// A page answered the check.
  func checked(_ page: String, _ n: Int, _ a: SaveFirstCore.Answer) {
    guard phase == .checking, stepAsks[page] == n else { return }
    stepAsks[page] = nil
    answers[page]?.check = a
    if stepAsks.isEmpty { finish() }
  }
  /// The check's time (SaveFirstCore.checkLimit) ran out.
  func checkTimedOut() { if phase == .checking { finish() } }

  private func finish() {
    guard phase != .decided else { return }
    phase = .decided
    let d = done
    askSave = nil; askFreeze = nil; askCheck = nil; done = nil   // nothing is asked or answered after this
    let v = SaveFirstCore.decide(answers, bound: bound, surfacesNow: surfacesNow?())
    d?(v, v == .go ? SaveFirstCore.binding(answers) : nil)
  }
  var verdict: SaveFirstCore.Verdict? { phase == .decided ? SaveFirstCore.decide(answers, bound: bound) : nil }
}

/// One quit request (applicationShouldTerminate returned .terminateLater): exactly ONE AppKit reply. First the decision
/// (nothing is torn down yet, so Keep Master open leaves the meeting bridge, alarms, reminders and a recording running);
/// only on .go does the teardown start, and only its end (or its own give up) answers true. Anything else answers false,
/// once: the alert then offers Quit anyway, which is a NEW quit request, authorised.
final class SaveFirstQuit {
  enum Step: Equatable { case deciding, teardown, replied(Bool) }
  private(set) var step = Step.deciding
  private var reply: ((Bool) -> Void)?
  /// The decision said go: tear down (bridges, reminders, alarm audio, the recording), then call tornDown().
  var onTeardown: () -> Void = {}
  /// Answered false: show the question (or, for an update's restart, put the update back).
  var onAsk: () -> Void = {}
  init(reply: @escaping (Bool) -> Void) { self.reply = reply }
  var finished: Bool { if case .replied = step { return true }; return false }

  func decided(_ v: SaveFirstCore.Verdict) {
    guard step == .deciding else { return }
    if v == .go { step = .teardown; onTeardown() } else { answer(false); onAsk() }
  }
  /// The decision's own safety net: still deciding means unknown, never permission.
  func decisionTimedOut() { if step == .deciding { answer(false); onAsk() } }
  /// The teardown finished, or its six second give up passed (as in 1.74): only now may Master go.
  func tornDown() { if step == .teardown { answer(true) } }

  private func answer(_ ok: Bool) {
    step = .replied(ok)
    let r = reply
    reply = nil
    r?(ok)
  }
}

/// An app update's restart (a quit request granted .update), as one transaction with ONE terminal decision shared by
/// AppKit and this Mac's own release (closeout, native review round 3): the bound round, then the helper, then the
/// teardown. `committed` runs only once the quit was decided go AND its teardown ended, right before the true reply (the
/// local caller hears "ok" then, never earlier). `vetoed` runs once on any no, including the safety net firing while the
/// helper is still starting; a late helper success after that changes nothing (the quit already answered false).
final class SaveFirstRestart {
  private let q: SaveFirstQuit
  private let launch: (@escaping (Bool) -> Void) -> Void
  init(quit: SaveFirstQuit, launch: @escaping (@escaping (Bool) -> Void) -> Void,
       teardown: @escaping (@escaping () -> Void) -> Void, committed: @escaping () -> Void, vetoed: @escaping () -> Void) {
    q = quit
    self.launch = launch
    quit.onTeardown = { [unowned quit] in teardown { if quit.step == .teardown { committed() }; quit.tornDown() } }
    quit.onAsk = { vetoed() }
  }
  /// The restart's bound page round answered.
  func roundDone(_ v: SaveFirstCore.Verdict) {
    guard q.step == .deciding else { return }   // the safety net already answered
    guard v == .go else { return q.decided(.ask) }
    launch { [q] ok in q.decided(ok ? .go : .ask) }
  }
  /// The safety net: still deciding (even with the helper starting) is a no.
  func timedOut() { q.decisionTimedOut() }
}

/// Where quit requests come in (applicationShouldTerminate): one at a time. A grant is used by exactly the next request:
/// .discard is Quit anyway (the person chose to lose what is not saved: no question); .update is an app update's restart,
/// which must still prove a fresh round bound to the update's first one, and is put back (not asked) when it cannot.
final class SaveFirstQuitDesk {
  enum Grant: Equatable { case discard, update }
  enum Start { case cancel, decide(SaveFirstQuit), discard(SaveFirstQuit), update(SaveFirstQuit) }
  private(set) var current: SaveFirstQuit?
  var grant: Grant?
  /// A new quit request. `.cancel`: one is still under way (deciding or tearing down), so this one answers
  /// .terminateCancel and the first keeps its single reply.
  func request(reply: @escaping (Bool) -> Void) -> Start {
    if let c = current, !c.finished { return .cancel }
    let g = grant
    grant = nil
    let q = SaveFirstQuit(reply: reply)
    current = q
    switch g {
    case .discard?: return .discard(q)
    case .update?: return .update(q)
    case nil: return .decide(q)
    }
  }
}

/// An automatic reload refused because a page could not prove it saved: it waits for the update tick, never sooner than
/// SaveFirstCore.reloadRetry after the refusal (no tight retry, no question).
struct SaveFirstRetry {
  private(set) var notBefore: Double = 0
  func may(_ now: Double) -> Bool { now >= notBefore }
  mutating func refused(_ now: Double) { notBefore = now + SaveFirstCore.reloadRetry }
  mutating func clear() { notBefore = 0 }
}


/// Runs its job once, on the first call: the pages answered, or the time ran out.
final class SaveFirstOnce {
  private var job: (() -> Void)?
  init(_ job: @escaping () -> Void) { self.job = job }
  var done: Bool { job == nil }
  func fire() {
    guard let j = job else { return }
    job = nil
    j()
  }
}

/// Several things that must all finish before one job runs (the pages saving, a screen recording ending), each counted once.
final class SaveFirstAll {
  private var left: Set<String>
  private let once: SaveFirstOnce
  init(_ parts: [String], then job: @escaping () -> Void) {
    left = Set(parts)
    once = SaveFirstOnce(job)
    if left.isEmpty { once.fire() }
  }
  func finished(_ part: String) {
    guard left.remove(part) != nil, left.isEmpty else { return }
    once.fire()
  }
  /// The time ran out: the job runs now, whatever is left.
  func giveUp() { once.fire() }
  var done: Bool { once.done }
}
