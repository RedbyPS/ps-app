import Foundation
// Run: bash tests/tick-sound-test.sh. The Mac's half of the one tick sound (Sources/TickSoundCore.swift, Master 1.87). The page's copy of
// the same rules is web src/core/ticksound.ts (tests/ticksound-everywhere.test.ts).
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }
typealias K = TickSoundCore
let T = 1000.0
let here = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."

// 1. the page's choice (core/ticksound.ts tickIsland)
ok("read: name and volume", K.choice(["name": "done-pop", "vol": 0.4]) == K.Choice(name: "done-pop", volume: 0.4))
ok("Off or muted on the page: nothing", K.choice(NSNull()) == nil && K.choice(nil) == nil && K.choice(["name": "done", "vol": 0]) == nil)
ok("an older page (no tick in the island's state): nothing, as in 1.86", K.choice([String: Any]()["tick"]) == nil)
ok("never a name Master has no tick sound for", K.choice(["name": "meet-alert", "vol": 0.4]) == nil && K.choice(["name": 3, "vol": 0.4]) == nil)
ok("volume capped at full, bad volumes refused", K.choice(["name": "done", "vol": 7])?.volume == 1 && K.choice(["name": "done", "vol": "x"]) == nil
   && K.choice(["name": "done", "vol": Double.nan]) == nil && K.choice(["name": "done", "vol": -1]) == nil)
ok("the six sounds, the same names as the page (nativeTickName)", K.names == ["done", "done-pop", "done-sparkle", "done-marimba", "done-rise", "done-bell"])

// 2. the decision
func d(_ name: String? = "done", vol: Double = 0.4, key: String? = "t1", prot: Bool = false, now: Double = T, played: [String: Double] = [:]) -> K.Verdict {
  K.decide(name: name, volume: vol, key: key, protectedFront: prot, now: now, played: played)
}
ok("a tick with the setting on plays", K.names.allSatisfy { d($0) == .play })
ok("Off (no choice) or volume 0: silent", d(nil) == .off && d(vol: 0) == .off && d(vol: .nan) == .off)
ok("1Password or Signal in front: silent", d(prot: true) == .protectedFront)
ok("not a tick sound: left alone", d("meet-alert") == .notTick)
ok("the same tick twice: once", d(played: ["t1": T - 0.2]) == .again && d(played: ["t1": T - K.onceSeconds]) == .play && d(key: "t2", played: ["t1": T]) == .play)
ok("no key: no once check", d(key: nil, played: ["t1": T]) == .play && d(key: "", played: ["": T]) == .play)
ok("a clock going backwards never blocks", d(played: ["t1": T + 50]) == .play)

// 3. what is kept
func steps(_ s: [(String?, Bool, Double)]) -> [K.Verdict?] {   // (key, untick, now)
  var p: [String: Double] = [:]
  return s.map { key, untick, now in
    if untick { p = K.remember(p, key: key, verdict: nil, now: now); return nil }
    let v = d(key: key, now: now, played: p); p = K.remember(p, key: key, verdict: v, now: now); return v
  }
}
ok("tick, the island's page hears it too: one sound", steps([("t1", false, T), ("t1", false, T + 0.05)]) == [.play, .again])
ok("tick, untick, tick again: two sounds, the untick silent", steps([("t1", false, T), ("t1", true, T + 0.2), ("t1", false, T + 0.4)]) == [.play, nil, .play])
ok("a silent tick does not use up the next", K.remember([:], key: "t1", verdict: .protectedFront, now: T).isEmpty)
var big: [String: Double] = [:]
for i in 0..<500 { big = K.remember(big, key: "k\(i)", verdict: .play, now: T + Double(i)) }
ok("the kept list stays small", big.count <= 200 && big["k499"] != nil)

// 4. the wiring (source checks)
func src(_ p: String) -> String { (try? String(contentsOfFile: "\(here)/Sources/\(p)", encoding: .utf8)) ?? "" }
ok("the island's tick plays it, its Undo forgets it", src("Island.swift").contains("TickSound.shared.taskTicked(t.id)") && src("Island.swift").contains("TickSound.shared.taskUnticked(t.id)"))
ok("Welcome back's rows play it as the green tick shows", src("BigIsland.swift").contains("TickSound.shared.rowToggled(id, on: !was)"))
ok("a page's tick sound goes through it, the choice comes with the island's state",
   src("main.swift").contains("TickSoundCore.names.contains(name) { TickSound.shared.fromPage(") && src("main.swift").contains("TickSound.shared.fromIsland(st)"))
ok("it checks only whether 1Password or Signal is in front", src("TickSound.swift").contains("protectedFront: Protected.front"))
ok("the tones are Sfx.swift's (every name has one)", K.names.allSatisfy { src("Sfx.swift").contains("\"\($0)\": [Tone(") })
ok("no dashes", !(src("TickSound.swift") + src("TickSoundCore.swift")).contains(where: { $0 == "\u{2013}" || $0 == "\u{2014}" }))

print("\n\(n - bad) of \(n) passed")
exit(bad == 0 ? 0 : 1)
