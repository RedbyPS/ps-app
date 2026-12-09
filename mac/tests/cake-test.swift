import Foundation
// Run: bash tests/cake-test.sh. The rules of the Cake boot animation and logo reveal (Sources/CakeCore.swift).
var n = 0, bad = 0
func ok(_ name: String, _ c: Bool) { n += 1; if c { print("ok - \(name)") } else { bad += 1; print("FAIL - \(name)") } }

// 1. random, never the same one twice in a row
for last in 1...3 {
  var seen = Set<Int>()
  for i in 0..<100 { let s = CakeCore.pick(last: last, roll: Double(i) / 100); seen.insert(s.rawValue) }
  ok("after scene \(last) never scene \(last) again", !seen.contains(last))
  ok("after scene \(last) both others can come", seen.count == 2)
}
var first = Set<Int>()
for i in 0..<100 { first.insert(CakeCore.pick(last: nil, roll: Double(i) / 100).rawValue) }
ok("the first start can be any of the three", first == [1, 2, 3])
ok("an unknown last one (0, 7) leaves all three", Set((0..<30).map { CakeCore.pick(last: 7, roll: Double($0) / 30).rawValue }) == [1, 2, 3]
   && Set((0..<30).map { CakeCore.pick(last: 0, roll: Double($0) / 30).rawValue }) == [1, 2, 3])
ok("a roll of 1 or more stays in range", CakeCore.pick(last: 1, roll: 1).rawValue == 3 && CakeCore.pick(last: nil, roll: 5).rawValue == 3)
ok("a broken roll stays in range", CakeCore.pick(last: 2, roll: .nan).rawValue == 1 && CakeCore.pick(last: 2, roll: -4).rawValue == 1)
// a long run of starts with the system random: no repeat ever, and every scene shows up
var last: Int? = nil, repeats = 0, count = [0, 0, 0, 0]
for _ in 0..<3000 { let s = CakeCore.pick(last: last, roll: Double.random(in: 0..<1)).rawValue; if s == last { repeats += 1 }; count[s] += 1; last = s }
ok("3000 starts: never the same twice in a row", repeats == 0)
ok("3000 starts: each scene plays roughly a third", count[1...3].allSatisfy { $0 > 800 && $0 < 1200 })
ok("the names", CakeScene.nightDrive.name == "Night drive" && CakeScene.harborLights.name == "Harbor lights" && CakeScene.citySwarm.name == "City swarm")
// An expanded island on a display above and left of the primary changes both local axes.
let secondScreen = CGRect(x: -1280, y: 300, width: 1280, height: 800)
let rest = CGRect(x: -1260, y: 1030, width: 270, height: 30)
let localRest = CGRect(x: 65, y: 6, width: 270, height: 30)
let current = CGRect(x: 45, y: 40, width: 310, height: 110)
let expanded = CakeCore.LiquidAim.revealRect(rest: rest, localRest: localRest, current: current)
let placement = CakeCore.LiquidAim(screen: secondScreen, shape: expanded).options
ok("Liquid addresses the expanded native center on the second display", placement["target"] as? [String: Double] == ["x": 0, "y": 74, "w": 310, "h": 110])
ok("Liquid approaches from inside the display", (placement["from"] as? [String: Double])?["x"] ?? 0 > 0)
ok("no visible island gives Liquid no destination", CakeCore.LiquidAim(screen: secondScreen, shape: nil).options.isEmpty)
ok("a shape elsewhere cannot become a target on this screen", CakeCore.LiquidAim(screen: secondScreen, shape: CGRect(x: 10, y: 500, width: 320, height: 30)).options.isEmpty)
ok("Liquid plays on every ordinary startup of its release", (0..<40).allSatisfy { CakeCore.pick(last: CakeScene.liquid.rawValue, roll: Double($0) / 40, releaseName: "Liquid") == .liquid })
ok("Liquid is locked to the water scene for this update", (0..<40).allSatisfy { CakeCore.pick(last: nil, roll: Double($0) / 40, afterUpdate: true, releaseName: "Liquid") == .liquid })
ok("Sandstorm and Snowstorm can each be selected by a named update",
   CakeCore.pick(last: nil, roll: 0, afterUpdate: true, releaseName: "Sandstorm") == .sandstorm
     && CakeCore.pick(last: nil, roll: 0, afterUpdate: true, releaseName: "Snowstorm") == .snowstorm)
ok("an unnamed update cycles the standard restored scenes without repeating the last",
   Set((0..<40).map { CakeCore.pick(last: CakeScene.liquid.rawValue, roll: Double($0) / 40, afterUpdate: true) }) == [.hatch, .stardust])
ok("a normal startup still chooses from the three original scenes", Set((0..<30).map { CakeCore.pick(last: nil, roll: Double($0) / 30) }) == [.nightDrive, .harborLights, .citySwarm])
ok("Sandstorm and Snowstorm stay selected across ordinary launches",
   (0..<40).allSatisfy { roll in
     CakeCore.pick(last: CakeScene.sandstorm.rawValue, roll: Double(roll) / 40, releaseName: "Sandstorm") == .sandstorm
       && CakeCore.pick(last: CakeScene.snowstorm.rawValue, roll: Double(roll) / 40, releaseName: "snowstorm") == .snowstorm
   })
let snowy = SnowstormWeather.afterScene(nil, release: "PS 2.01")
let kept = snowy.answered(release: "PS 2.01", choice: .keep)
let off = kept.answered(release: "PS 2.01", choice: .off)
ok("the Snowstorm effect offers snow once and can be kept or turned off",
   snowy.choice == .offer && kept.choice == .keep && off.choice == .off)
ok("an old popup cannot change the current Snowstorm, and a replay cannot enable snow again",
   kept.answered(release: "PS 2.00", choice: .off) == kept && SnowstormWeather.afterScene(off, release: "PS 2.01") == off)

// 2. fixed speed: each scene's own length, the same every time
ok("Night drive is 6.0 s", CakeCore.seconds(.nightDrive) == 6.0)
ok("Harbor lights and City swarm are 5.4 s", CakeCore.seconds(.harborLights) == 5.4 && CakeCore.seconds(.citySwarm) == 5.4)
ok("the logo reveal is 6.4 s", CakeCore.revealSeconds == 6.4)
ok("the safety end leaves room for the whole hold", CakeScene.allCases.allSatisfy { CakeCore.maxSeconds(.boot($0)) > CakeCore.seconds($0) + CakeCore.holdMax + CakeCore.fadeSeconds })
ok("the reveal's safety end is short", CakeCore.maxSeconds(.reveal) < 12)

// 3. the end: signed in, signed out, still loading (the calm loop holds)
ok("signed in and the island knows its task: the island", CakeCore.ending(signedIn: true, islandKnown: true, signedOut: false, locked: false, held: 0) == .island)
ok("signed in but the island not told yet: hold", CakeCore.ending(signedIn: true, islandKnown: false, signedOut: false, locked: false, held: 1) == .hold)
ok("signed out: the Sign in window", CakeCore.ending(signedIn: false, islandKnown: false, signedOut: true, locked: false, held: 0) == .signIn)
ok("signed out with the island told: still the Sign in window", CakeCore.ending(signedIn: false, islandKnown: true, signedOut: true, locked: false, held: 0) == .signIn)
ok("Remember me still opening: hold", CakeCore.ending(signedIn: false, islandKnown: true, signedOut: false, locked: false, held: 3) == .hold)
ok("Touch ID locked: the island, no Sign in window", CakeCore.ending(signedIn: false, islandKnown: true, signedOut: false, locked: true, held: 0) == .island)
ok("held too long: it ends anyway with the island", CakeCore.ending(signedIn: false, islandKnown: false, signedOut: false, locked: false, held: CakeCore.holdMax) == .island)
ok("just under the longest hold: still holds", CakeCore.ending(signedIn: false, islandKnown: false, signedOut: false, locked: false, held: CakeCore.holdMax - 0.1) == .hold)

// 4. Esc skips both
ok("Esc skips every boot animation", CakeScene.allCases.allSatisfy { CakeCore.skippable(.boot($0)) })
ok("Esc skips the logo reveal", CakeCore.skippable(.reveal))

// 5. start and update launches use the same rule
ok("plays on an ordinary launch and a relaunch after an update", CakeCore.playBoot(on: true, test: false, install: false))
ok("the Start animation switch off", !CakeCore.playBoot(on: false, test: false, install: false))
ok("never in a test copy or the install screen", !CakeCore.playBoot(on: true, test: true, install: false) && !CakeCore.playBoot(on: true, test: false, install: true))
ok("the last scene key is separate from the old updater key", CakeCore.lastKey != HatchCore.playedKey)

// 6. the release name and the version beneath it
ok("the headline follows the release instead of staying fixed", CakeCore.headline("V1.78 · Lighthouse") == "Lighthouse" &&
   CakeCore.headline("V1.79 · Solstice") == "Solstice")
ok("the maker does not appear in the headline", CakeCore.headline("V1.74 by Jan · Aurora") == "Aurora")
ok("a two-word release name keeps the space", CakeCore.headline("V1.82 · On Cue") == "On Cue")
ok("malformed release names fall back to the app initials", ["On  Cue", "On\tCue", "On Cue\n", "A Very Long Release Name"].allSatisfy { CakeCore.headline("V1.82 · " + $0) == "PS" })
ok("unnamed builds use the app initials", CakeCore.headline("V1.79") == "PS" && CakeCore.headline("V1.79 · <script>") == "PS")
ok("the version line reads the running version", CakeCore.versionLine("V1.73 · Something") == "PS 1.73" && CakeCore.versionLine("1.80") == "PS 1.80")
ok("no version known: just PS", CakeCore.versionLine("") == "PS")
ok("the notch shape at the top edge, a pill lower down", CakeCore.notchShaped(["x": 757, "y": 0, "w": 196, "h": 34]) && !CakeCore.notchShaped(["x": 40, "y": 900, "w": 270, "h": 30]) && CakeCore.notchShaped(nil))

print("\n\(n - bad)/\(n) passed")
exit(bad == 0 ? 0 : 1)
