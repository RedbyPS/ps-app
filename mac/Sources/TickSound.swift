import Foundation
import WebKit

// Master 1.87 THE native tick sound (TickSoundCore.swift has the rules). Every task tick the Mac hears goes through here:
//  - taskTicked(id): a tick made on the Mac itself, the moment its green tick shows: the island's tick (Island.swift) and a row ticked in
//    Welcome back, the check-in after being away (BigIsland.swift). Any new check-in card that ticks a task calls this too.
//  - fromPage(name:volume:key:): a tick sound a page asks for (main.swift "sfx" with a tick name: the Tab list, Dimension X, cards).
// It plays the Tab list's own choice and volume (sent by the page with the island's state), never while 1Password or Signal is in front
// (Protected.swift; only that flag is read), never twice for one tick, and Sfx.play keeps the sleep quiet and the self test log.
// An untick plays nothing and forgets the task, so its next tick plays again. Ticks that come by sync never reach here.
final class TickSound {
  static let shared = TickSound()
  private(set) var choice: TickSoundCore.Choice?
  private var played: [String: Double] = [:]
  /** Self test: what was decided, in order ("play:done-pop:<id>", "protectedFront::<id>"). */
  private(set) var log: [String] = []
  func clearLog() { log = []; played = [:] }

  /** The island's state from the page (main thread): the tick sound for the Mac's own ticks. */
  func fromIsland(_ st: [String: Any]) { choice = TickSoundCore.choice(st["tick"]) }

  /** A task ticked on the Mac itself (the island, Welcome back). False when it stayed silent. */
  @discardableResult func taskTicked(_ id: String) -> Bool { play(name: choice?.name, volume: choice?.volume ?? 0, key: id) }
  /** A task unticked on the Mac (Welcome back's row ticked off again, the island's Undo): silent, and its next tick is new. */
  func taskUnticked(_ id: String) { played = TickSoundCore.remember(played, key: id, verdict: nil, now: now()) }
  /** Welcome back's row ticked (the sound as its green tick shows) or ticked off again (silent). BigIsland.swift. */
  func rowToggled(_ id: String, on: Bool) { if on { taskTicked(id) } else { taskUnticked(id) } }
  /** A tick sound a page asked for (it already checked the setting and the volume). */
  @discardableResult func fromPage(name: String, volume: Double, key: String?) -> Bool { play(name: name, volume: volume, key: key) }

  private func now() -> Double { ProcessInfo.processInfo.systemUptime }
  private func play(name: String?, volume: Double, key: String?) -> Bool {
    let t = now()
    let v = TickSoundCore.decide(name: name, volume: volume, key: key, protectedFront: Protected.front, now: t, played: played)
    played = TickSoundCore.remember(played, key: key, verdict: v, now: t)
    if Sfx.shared.testOnly { log.append("\(v.rawValue):\(name ?? ""):\(key ?? "")") }
    guard v == .play, let name else { return false }
    Sfx.shared.play(name, volume: volume)
    return true
  }

  /// Self test, PS_SELFTEST_ONLY=island (main.swift, before the island's own checks): a real click on an open task's tick in the parked
  /// Tab list. Its page decides (ui/ticksfx.ts) and asks Master by name with the task's id, so exactly one tick sound plays here.
  func tabListCheck(_ overlay: WKWebView, _ done: @escaping () -> Void) {
    clearLog(); Sfx.shared.clearPlayLog()
    let js = "(function(){var b=document.querySelector('.tm-tick[aria-pressed=\"false\"]');if(!b)return 'none';b.click();return b.getAttribute('aria-label')||'?';})()"
    overlay.evaluateJavaScript(js) { v, _ in
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
        let plays = self.log.filter { $0.hasPrefix("play:done") && !$0.hasSuffix(":") }
        let ticks = Sfx.shared.playLog.filter { TickSoundCore.names.contains($0) }.count
        let clicked = (v as? String).map { $0 != "none" } == true
        // The real Mac's front app is read as always (Protected.swift): with 1Password or Signal really in front the tick must be silent.
        let ok = clicked && (Protected.front ? (ticks == 0 && self.log.count == 1 && self.log[0].hasPrefix("protectedFront:")) : (plays.count == 1 && ticks == 1))
        print("TICK SOUND TAB CHECK: \(ok ? "ok" : "FAIL") protected-front=\(Protected.front) clicked=\(v ?? "nothing") decided=\(self.log) played=\(Sfx.shared.playLog)")
        self.clearLog()
        done()
      }
    }
  }

  // ---------- self test (Island.swift selfTest, PS_SELFTEST_ONLY=island): the sound is only written down (Sfx.testOnly) ----------
  /// `tick` and `untick` are the island's own (the real green tick and its Undo). Run after the Tab list's first tick in the run.
  func selfCheck(tick: (String) -> Void, untick: () -> Void) -> [(String, Bool)] {
    var r: [(String, Bool)] = []
    let keep = choice, wasFront = Protected.front, wasSignal = Protected.signalFront
    if wasFront { Protected.simulate(front: false, signal: false) }   // the real front app is put back below
    fromIsland(["tick": ["name": "done-pop", "vol": 0.4]])
    clearLog(); Sfx.shared.clearPlayLog()
    tick("tick-sound-1")
    r.append(("tick-sound-island-plays-choice", Sfx.shared.playLog == ["done-pop"]))
    fromPage(name: "done-pop", volume: 0.4, key: "tick-sound-1")      // the same tick heard from a page too
    r.append(("tick-sound-once-per-tick", Sfx.shared.playLog == ["done-pop"]))
    untick()
    r.append(("tick-sound-undo-silent", Sfx.shared.playLog == ["done-pop"]))
    rowToggled("tick-sound-w1", on: true)
    r.append(("tick-sound-welcome-row", Sfx.shared.playLog == ["done-pop", "done-pop"]))
    rowToggled("tick-sound-w1", on: false)
    r.append(("tick-sound-welcome-off-silent", Sfx.shared.playLog.count == 2))
    rowToggled("tick-sound-w1", on: true)
    r.append(("tick-sound-welcome-retick", Sfx.shared.playLog.count == 3))
    Protected.simulate(front: true, signal: false)
    taskTicked("tick-sound-2"); fromPage(name: "done", volume: 0.4, key: "tick-sound-3")
    Protected.simulate(front: false, signal: false)
    r.append(("tick-sound-protected-silent", Sfx.shared.playLog.count == 3 && log.filter { $0.hasPrefix("protectedFront:") }.count == 2))
    fromIsland(["tick": NSNull()])                                       // Off or muted on the page
    taskTicked("tick-sound-4")
    r.append(("tick-sound-off-silent", Sfx.shared.playLog.count == 3))
    print("TICK SOUND ISLAND:", log.joined(separator: " "), "played=\(Sfx.shared.playLog)")
    choice = keep
    if wasFront { Protected.simulate(front: true, signal: wasSignal) }
    clearLog()
    return r
  }
}
