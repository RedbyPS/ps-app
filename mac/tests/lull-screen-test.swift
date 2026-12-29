// Master 1.88 Gate 2 round 2 finding 7, the chain behind an unattended Night light screen: LullEngine (the wake time and the
// 4 h hold), what LullSystem hands the Sleep screen (soundBack) and DND's switches as the screen and LullSystem set them.
import Foundation

var checks = 0, fails = 0
func check(_ name: String, _ ok: Bool) { checks += 1; if !ok { fails += 1; print("FAIL: \(name)") } }
let H = 3_600_000.0, M = 60_000.0, T0 = 1_800_000_000_000.0

func apply(_ e: LullEngine, _ mode: String?, until: Double, now: Double) -> [LullAction] {
  var d: [String: Any] = ["type": "lull:apply", "alarms": true]
  if let mode { d["lull"] = ["v": 1, "mode": mode, "until": ISO8601DateFormatter().string(from: Date(timeIntervalSince1970: until / 1000)), "ai": false]; d["wakeAt"] = until }
  else { d["lull"] = NSNull() }
  return e.apply(LullApplyN.parse(d), LullFacts(now: now, locked: false, onBattery: false, rebootMode: "off", rebootMinutes: 720))
}
/// What LullSystem.run does with the switches, and what the Sleep screen does with its own quiet (SleepHW.setQuiet).
func run(_ a: [LullAction]) {
  for x in a {
    if case .alerts(let on) = x { DND.shared.setLullQuiet(on) }
    if case .meetings(let on) = x { DND.shared.setLullMeetQuiet(on) }
  }
}

let U = T0 + 8 * H
let e = LullEngine(state: LullState())
run(apply(e, "night", until: U, now: T0))
DND.shared.setSleepQuiet(true)   // the Night light screen opens: its own quiet (mixer taps, Master sounds)
check("in the sleep: no sound back, meeting sound and Master sounds held", !e.soundBack(T0 + H) && DND.shared.mutesMeetingSound && DND.shared.mutes("sounds") && DND.shared.mutes("meetings"))

// The wake time passes. Nobody presses Wake up: the alarm rings and stops, the screen stays up.
run(e.step(LullFacts(now: U + M, locked: false, onBattery: false, rebootMode: "off", rebootMinutes: 720)))
check("at the wake time LullSystem tells the screen the Mac's sound is back", e.soundBack(U + M))
// The screen's gate (SleepRules.QuietGate) lets its own quiet go: SleepHW.setQuiet(false).
DND.shared.setSleepQuiet(false)
check("a meeting reminder not on the skip list may sound at the wake time", !DND.shared.mutesMeetingSound && !DND.shared.mutes("meetings"))
check("every other Master alert and sound keeps the 4 h hold", DND.shared.mutes("sounds") && DND.shared.sleepSilencesSounds && DND.shared.lullSilences)

run(e.step(LullFacts(now: U + 4 * H + M, locked: false, onBattery: false, rebootMode: "off", rebootMinutes: 720)))
check("4 h after the wake time the other Master alerts come back too", !DND.shared.mutes("sounds") && !DND.shared.lullSilences)
run(apply(e, nil, until: 0, now: U + 4 * H + 2 * M))
check("the page closing the sleep says nothing more to the screen (its gate keeps the sound back)", !e.soundBack(U + 4 * H + 2 * M))

// A quiet Lullaby sleep: the same wake time for everything.
let q = LullEngine(state: LullState())
run(apply(q, "quiet", until: U, now: T0))
check("quiet: sound back at the wake time", !q.soundBack(U - M) && q.soundBack(U))
// No Lullaby sleep at all: an ordinary Sleep mode screen never gets its sound back early.
check("no Lullaby sleep: nothing back", !LullEngine(state: LullState()).soundBack(U))

print("\(checks - fails)/\(checks) Lullaby screen sound checks passed")
exit(fails == 0 ? 0 : 1)
