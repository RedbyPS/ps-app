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
ok("PS 1.91: a word may end in one full stop (Dr. Vogel), nothing else new", CakeCore.headline("V1.91 · Dr. Vogel") == "Dr. Vogel"
   && ["Dr.. Vogel", ".Vogel", "Dr . Vogel", "Dr.Vogel.", "Dr. Vogel!"].allSatisfy { CakeCore.headline("V1.91 · \($0)") == "PS" })
ok("malformed release names fall back to the app initials", ["On  Cue", "On\tCue", "On Cue\n", "A Very Long Release Name"].allSatisfy { CakeCore.headline("V1.82 · " + $0) == "PS" })
ok("unnamed builds use the app initials", CakeCore.headline("V1.79") == "PS" && CakeCore.headline("V1.79 · <script>") == "PS")
ok("the version line reads the running version", CakeCore.versionLine("V1.73 · Something") == "PS 1.73" && CakeCore.versionLine("1.80") == "PS 1.80")
ok("no version known: just PS", CakeCore.versionLine("") == "PS")
ok("the notch shape at the top edge, a pill lower down", CakeCore.notchShaped(["x": 757, "y": 0, "w": 196, "h": 34]) && !CakeCore.notchShaped(["x": 40, "y": 900, "w": 270, "h": 30]) && CakeCore.notchShaped(nil))

// 7. PS 1.90 Nebula: one scene for every boot of 1.90, other releases exactly as before
// The 1.89 rule, frozen here, so every other release can be compared with it value for value.
func pick189(last: Int?, roll: Double, afterUpdate: Bool, releaseName: String) -> CakeScene {
  let launchThemes: [CakeScene] = [.liquid, .sandstorm, .snowstorm]
  if let scene = launchThemes.first(where: { $0.name.caseInsensitiveCompare(releaseName) == .orderedSame }) { return scene }
  if afterUpdate, let scene = [CakeScene.hatch, .stardust, .liquid, .sandstorm, .snowstorm].first(where: { $0.name.caseInsensitiveCompare(releaseName) == .orderedSame }) {
    return scene
  }
  let rotation: [CakeScene] = afterUpdate ? [.hatch, .stardust, .liquid] : [.nightDrive, .harborLights, .citySwarm]
  let all = rotation.filter { $0.rawValue != last }
  let r = roll.isFinite ? min(max(roll, 0), 0.999_999) : 0
  return all[Int(r * Double(all.count))]
}
// What PSVersion.name gives on each build path (UpdateCore.swift show()): the private and the G Squad shared release
// ("V1.90 · Nebula"), a build whose keyword came from the numerology list or is missing, a friend's layer, a bare number.
let nebulaNames = ["V1.90 · Nebula", "V1.90 · nebula", "V1.90 · NEBULA", "V1.90", "V1.90 · Fulfilment", "V1.90 · Legacy",
                   "V1.90 by Jan · Nebula", "V1.90 by the G Squad · Nebula", "V1.90 by Jan", "1.90", "V1.90 · <bad>",
                   "V1.90 · Stardust", "V1.90 · Time To Scale"]
let lasts: [Int?] = [nil, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 99, Int.max]
let rolls: [Double] = [0, 0.1, 0.25, 1.0 / 3, 0.5, 2.0 / 3, 0.75, 0.999_999, 1, 5, -4, .nan, .infinity, -.infinity]
var nebulaMisses: [String] = []
for name in nebulaNames {
  for last in lasts { for roll in rolls { for afterUpdate in [false, true] {
    let s = CakeCore.pick(last: last, roll: roll, afterUpdate: afterUpdate, releaseName: CakeCore.headline(name),
                          version: HatchCore.versionText(name))
    if s != .nebula { nebulaMisses.append("\(name) last \(String(describing: last)) roll \(roll) update \(afterUpdate): \(s.name)") }
  } } }
}
ok("1.90 Nebula: every metadata variant, last scene, roll and start or update picks Nebula (\(nebulaNames.count * lasts.count * rolls.count * 2) cases)",
   nebulaMisses.isEmpty)
if !nebulaMisses.isEmpty { print(nebulaMisses.prefix(5).joined(separator: "\n")) }
ok("1.90 Nebula never picks a legacy scene from history", CakeScene.allCases.allSatisfy { last in
  CakeCore.pick(last: last.rawValue, roll: 0.5, afterUpdate: false, releaseName: "PS", version: "1.90") == .nebula
    && CakeCore.pick(last: last.rawValue, roll: 0.5, afterUpdate: true, releaseName: "PS", version: "1.90") == .nebula })
ok("a known version other than 1.90 named Nebula is not Nebula (2.00, 1.91, 1.89)", [("2.00", false), ("1.91", true), ("1.89", false)].allSatisfy { v, u in
  (0..<30).allSatisfy { i in CakeCore.pick(last: nil, roll: Double(i) / 30, afterUpdate: u, releaseName: "Nebula", version: v) != .nebula } })
ok("version 1.90 with an empty or another name is Nebula", ["", "PS", "Stardust", "Liquid", "Snowstorm", "Fulfilment"].allSatisfy {
  CakeCore.pick(last: nil, roll: 0.3, releaseName: $0, version: "1.90") == .nebula && CakeCore.pick(last: 7, roll: 0.9, afterUpdate: true, releaseName: $0, version: "1.90") == .nebula })
ok("no valid version: the name Nebula picks it (fallback only)", ["", "1.9", "1.900", "190", "1.9a", "abc", "271530"].allSatisfy { v in
  [false, true].allSatisfy { u in CakeCore.pick(last: 1, roll: 0.5, afterUpdate: u, releaseName: "nebula", version: v) == .nebula } })
ok("no valid version and no Nebula name: the usual rotation", ["", "1.9", "1.900"].allSatisfy { v in
  CakeCore.pick(last: 1, roll: 0.5, releaseName: "PS", version: v) == pick189(last: 1, roll: 0.5, afterUpdate: false, releaseName: "PS") })
ok("only exactly 1.90 counts as the version", !CakeCore.isNebula(releaseName: "", version: "1.9") && !CakeCore.isNebula(releaseName: "", version: "1.900")
   && !CakeCore.isNebula(releaseName: "", version: "11.90") && !CakeCore.isNebula(releaseName: "", version: "1.09") && CakeCore.isNebula(releaseName: "", version: "1.90"))
ok("the version reads 1.90 from every 1.90 name", ["V1.90 · Nebula", "V1.90 by Jan · Nebula", "V1.90", "1.90"].allSatisfy { HatchCore.versionText($0) == "1.90" })
var otherDiffs: [String] = []
// PS 1.92: from 1.91 on the Vogel scene is chosen by the version (section 8); every name below 1.91 or with no valid
// version still picks exactly as 1.89 did. Worked out here on its own, not with CakeCore's code.
func vogelVersion(_ v: String) -> Bool {
  guard v.range(of: #"\A[0-9]+\.[0-9]{2}\z"#, options: .regularExpression) != nil, let d = Double(v) else { return false }
  return d >= 1.91
}
let otherNames = ["V1.89 · Stardust", "V1.85 · Liquid", "V1.86 · Sandstorm", "V1.91 · Snowstorm", "V1.88 · Orbit", "V1.87 · Hush",
                  "V2.00 · Time To Scale", "V2.00", "V1.91", "V1.19", "V19.0", "V1.900", "V11.90 · Glow", "V1.09 · Completion",
                  "1 Dec 10:00", "build 7", "", "V1.91 · Hatch", "V1.92 · Stardust",
                  // a known version other than 1.90 wins over the name Nebula, and 1.9 or 1.900 are never read as 1.90
                  "V2.00 · Nebula", "V1.91 · Nebula", "V1.89 · Nebula", "V2.00 by Jan · Nebula", "V1.9", "V1.900", "V1.9 · Stardust", "V1.900 · Glow"]
for name in otherNames {
  for last in lasts { for roll in rolls { for afterUpdate in [false, true] {
    let release = CakeCore.headline(name), version = HatchCore.versionText(name)
    let now = CakeCore.pick(last: last, roll: roll, afterUpdate: afterUpdate, releaseName: release, version: version)
    let before = vogelVersion(version) ? CakeScene.vogel : pick189(last: last, roll: roll, afterUpdate: afterUpdate, releaseName: release)
    if now != before { otherDiffs.append("\(name) last \(String(describing: last)) roll \(roll) update \(afterUpdate): \(now.name) was \(before.name)") }
  } } }
}
ok("every other release picks exactly as 1.89 did, or Vogel from 1.91 on (\(otherNames.count * lasts.count * rolls.count * 2) cases)", otherDiffs.isEmpty)
if !otherDiffs.isEmpty { print(otherDiffs.prefix(5).joined(separator: "\n")) }
ok("the old call without a version still behaves as 1.89", (0..<30).allSatisfy { i in
  [false, true].allSatisfy { u in CakeCore.pick(last: 2, roll: Double(i) / 30, afterUpdate: u) == pick189(last: 2, roll: Double(i) / 30, afterUpdate: u, releaseName: "") } })
ok("Nebula is in neither rotation", (0..<300).allSatisfy { i in
  [false, true].allSatisfy { u in CakeCore.pick(last: nil, roll: Double(i) / 300, afterUpdate: u, releaseName: "Stardust", version: "1.89") != .nebula } })
ok("Nebula leaves the last played keys alone; every other scene is remembered (but 1.91 Vogel, section 8)",
   !CakeCore.remembers(.nebula) && CakeScene.allCases.filter { $0 != .nebula && $0 != .vogel }.allSatisfy(CakeCore.remembers))
ok("an old saved last scene of Nebula (10) leaves a rotating release all three", Set((0..<30).map { CakeCore.pick(last: 10, roll: Double($0) / 30, releaseName: "Glow", version: "1.89") }) == [.nightDrive, .harborLights, .citySwarm])
ok("Nebula's name and number", CakeScene.nebula.name == "Nebula" && CakeScene.nebula.rawValue == 10 && CakeScene(rawValue: 10) == .nebula)
ok("Nebula is silent: it is not an update scene, the only scenes allowed to ask for a sound", !CakeScene.nebula.isUpdate
   && [CakeScene.hatch, .stardust, .liquid, .sandstorm, .snowstorm].allSatisfy(\.isUpdate) && [CakeScene.nightDrive, .harborLights, .citySwarm].allSatisfy { !$0.isUpdate })
ok("Nebula is brief at a start or relaunch, as the preview's 0.87 s", CakeCore.seconds(.nebula, afterUpdate: false, quiet: false) == 0.85)
ok("Nebula after a successful update is the fuller sequence, as the preview's 5.86 s", CakeCore.seconds(.nebula, afterUpdate: true, quiet: false) == 5.8)
ok("Nebula with Reduce Motion or Low Power is the quiet 180 ms fade, start or update",
   CakeCore.seconds(.nebula, afterUpdate: false, quiet: true) == 0.18 && CakeCore.seconds(.nebula, afterUpdate: true, quiet: true) == 0.18)
ok("every other scene keeps its own length whatever the entry", CakeScene.allCases.filter { $0 != .nebula }.allSatisfy { s in
  [false, true].allSatisfy { u in [false, true].allSatisfy { q in CakeCore.seconds(s, afterUpdate: u, quiet: q) == CakeCore.seconds(s) } } })
ok("Nebula's safety end leaves room for the fuller sequence, the whole hold and the fade",
   CakeCore.maxSeconds(.boot(.nebula)) >= CakeCore.nebulaUpdateSeconds + CakeCore.holdMax + CakeCore.fadeSeconds)
ok("quiet: Reduce Motion, the Mac's Low Power Mode or PS's own Low Power",
   !CakeCore.quiet(reduceMotion: false, macLowPower: false, psLowPower: false) && CakeCore.quiet(reduceMotion: true, macLowPower: false, psLowPower: false)
     && CakeCore.quiet(reduceMotion: false, macLowPower: true, psLowPower: false) && CakeCore.quiet(reduceMotion: false, macLowPower: false, psLowPower: true))
ok("Nebula skips with Esc or a click like every scene", CakeCore.skippable(.boot(.nebula)))
ok("Nebula still ends through the same readiness rule (hold until ready, at most holdMax)",
   CakeCore.ending(signedIn: true, islandKnown: false, signedOut: false, locked: false, held: 2) == .hold
     && CakeCore.ending(signedIn: false, islandKnown: false, signedOut: false, locked: false, held: CakeCore.holdMax) == .island)
// The island's real place, never a made up one
let shownR = ["x": 1200.0, "y": 40, "w": 220, "h": 34], restR = ["x": 60.0, "y": 700, "w": 270, "h": 30], spotR = ["x": 80.0, "y": 10, "w": 200, "h": 30]
ok("Nebula aims at the island on screen first", CakeCore.nebulaAim(shown: shownR, rest: restR, spot: spotR) == shownR)
ok("then its rest place, then its saved start spot", CakeCore.nebulaAim(shown: nil, rest: restR, spot: spotR) == restR && CakeCore.nebulaAim(shown: nil, rest: nil, spot: spotR) == spotR)
ok("with no real place known Nebula has no target (never the hard coded notch fallback)", CakeCore.nebulaAim(shown: nil, rest: nil, spot: nil) == nil)
// The Dynamic Orb, read only
let mainScreen = CGRect(x: 0, y: 0, width: 1512, height: 982)
ok("an orb kept in the island tells the page to dock it", CakeCore.OrbLook(docked: true, centre: nil, diameter: 0).page(screen: mainScreen)?["docked"] as? Bool == true)
let outOrb = CakeCore.OrbLook(docked: false, centre: CGPoint(x: 1400, y: 120), diameter: 56).page(screen: mainScreen)
ok("an orb out at its own spot is given in the page's top left points",
   outOrb?["x"] as? Double == 1400 && outOrb?["y"] as? Double == 862 && outOrb?["d"] as? Double == 56)
let leftScreen = CGRect(x: -1280, y: 300, width: 1280, height: 800)
let leftOrb = CakeCore.OrbLook(docked: false, centre: CGPoint(x: -1000, y: 400), diameter: 40).page(screen: leftScreen)
ok("an orb on a display left of and above the primary", leftOrb?["x"] as? Double == 280 && leftOrb?["y"] as? Double == 700)
ok("an orb on another display, not drawn, or with no size gives the page nothing",
   CakeCore.OrbLook(docked: false, centre: CGPoint(x: 1400, y: 120), diameter: 56).page(screen: leftScreen) == nil
     && CakeCore.OrbLook.none.page(screen: mainScreen) == nil
     && CakeCore.OrbLook(docked: false, centre: CGPoint(x: 10, y: 10), diameter: 0).page(screen: mainScreen) == nil)

// 8. PS 1.91 Dr. Vogel: one scene for the release named Dr. Vogel, every other release exactly as before
let vogelNames = ["V1.91 · Dr. Vogel", "V1.91 · dr. vogel", "V1.91 · DR. VOGEL", "V1.91 by Jan · Dr. Vogel",
                  "V1.91 by the G Squad · Dr. Vogel", "V2.00 · Dr. Vogel", "Dr. Vogel"]
var vogelMisses: [String] = []
for name in vogelNames where name != "Dr. Vogel" {
  for last in lasts { for roll in rolls { for afterUpdate in [false, true] {
    let s = CakeCore.pick(last: last, roll: roll, afterUpdate: afterUpdate, releaseName: CakeCore.headline(name), version: HatchCore.versionText(name))
    if s != .vogel { vogelMisses.append("\(name) last \(String(describing: last)) roll \(roll) update \(afterUpdate): \(s.name)") }
  } } }
}
ok("1.91 Dr. Vogel: every maker, case, last scene, roll and start or update picks Vogel (\((vogelNames.count - 1) * lasts.count * rolls.count * 2) cases)", vogelMisses.isEmpty)
if !vogelMisses.isEmpty { print(vogelMisses.prefix(5).joined(separator: "\n")) }
ok("the headline reads Dr. Vogel from the running version's metadata", CakeCore.headline("V1.91 · Dr. Vogel") == "Dr. Vogel"
   && CakeCore.headline("V1.91 by Jan · Dr. Vogel") == "Dr. Vogel" && HatchCore.versionText("V1.91 · Dr. Vogel") == "1.91")
ok("no valid version: only the name Dr. Vogel picks it (not Vogel, Dr Vogel, Dr. Vogels)", ["Vogel", "Dr Vogel", "Dr. Vogels", "Dr. Vogel.", "PS", ""].allSatisfy { r in
  ["", "1.9", "1.900", "191", "abc"].allSatisfy { v in [false, true].allSatisfy { u in (0..<30).allSatisfy { i in CakeCore.pick(last: nil, roll: Double(i) / 30, afterUpdate: u, releaseName: r, version: v) != .vogel } } } }
   && ["", "1.9", "1.900"].allSatisfy { v in CakeCore.pick(last: nil, roll: 0.5, releaseName: "dr. vogel", version: v) == .vogel })
// 8b. PS 1.92 Click and Repeat (coordinator, option B): from 1.91 on the version decides, whatever the release is called.
let laterNames = ["V1.92 · Click and Repeat", "V1.92 by Jan · Click and Repeat", "V1.92 by the G Squad · Click and Repeat", "V1.92",
                  "V1.91 · Hatch", "V1.93 · Stardust", "V2.00 · Time To Scale", "V2.00", "V11.90 · Glow", "V1.91 · Nebula", "V1.92 · Snowstorm"]
var laterMisses: [String] = []
for name in laterNames {
  for last in lasts { for roll in rolls { for afterUpdate in [false, true] {
    let s = CakeCore.pick(last: last, roll: roll, afterUpdate: afterUpdate, releaseName: CakeCore.headline(name), version: HatchCore.versionText(name))
    if s != .vogel { laterMisses.append("\(name) last \(String(describing: last)) roll \(roll) update \(afterUpdate): \(s.name)") }
  } } }
}
ok("1.91 and later: every name, maker, last scene, roll and start or update picks Vogel (\(laterNames.count * lasts.count * rolls.count * 2) cases)", laterMisses.isEmpty)
if !laterMisses.isEmpty { print(laterMisses.prefix(5).joined(separator: "\n")) }
ok("1.92 shows its own name and number in the Vogel scene", CakeCore.headline("V1.92 · Click and Repeat") == "Click and Repeat"
   && HatchCore.versionText("V1.92 · Click and Repeat") == "1.92" && CakeCore.headline("V1.92 by Jan · Click and Repeat") == "Click and Repeat")
ok("before 1.91 never Vogel, even named Dr. Vogel (1.89, 1.85, 1.09, 0.99)", ["1.89", "1.85", "1.09", "0.99", "00.91"].allSatisfy { v in
  [false, true].allSatisfy { u in (0..<30).allSatisfy { i in CakeCore.pick(last: nil, roll: Double(i) / 30, afterUpdate: u, releaseName: "Dr. Vogel", version: v) != .vogel } } })
ok("isVogel by the version: 1.91, 1.92, 1.99, 2.00, 01.91, 10.00 yes; 1.90, 1.89, 0.91 no", ["1.91", "1.92", "1.99", "2.00", "01.91", "10.00", "99999.00", "123456789012345678901234.00"].allSatisfy { CakeCore.isVogel(releaseName: "", version: $0) }
   && !["1.90", "1.89", "0.91", "00.99", "1.00"].contains { CakeCore.isVogel(releaseName: "Dr. Vogel", version: $0) })
ok("1.90 stays Nebula even if it were named Dr. Vogel", CakeCore.pick(last: nil, roll: 0.5, releaseName: CakeCore.headline("V1.90 · Dr. Vogel"), version: "1.90") == .nebula)
// Older releases keep their scenes: every name the 1.90 tests checked against the frozen 1.89 rule still matches it.
ok("no older release name picks Vogel (before 1.91, 1.90, or no valid version)", (otherNames.filter { !vogelVersion(HatchCore.versionText($0)) } + nebulaNames).allSatisfy { name in
  [false, true].allSatisfy { u in CakeCore.pick(last: nil, roll: 0.4, afterUpdate: u, releaseName: CakeCore.headline(name), version: HatchCore.versionText(name)) != .vogel } })
ok("Nebula still plays for every 1.90 name", nebulaNames.allSatisfy { CakeCore.pick(last: 3, roll: 0.2, releaseName: CakeCore.headline($0), version: HatchCore.versionText($0)) == .nebula })
ok("Vogel's name and number, silent, out of both rotations", CakeScene.vogel.rawValue == 11 && CakeScene(rawValue: 11) == .vogel && CakeScene.vogel.name == "Vogel"
   && !CakeScene.vogel.isUpdate && !CakeCore.remembers(.vogel))
ok("an old saved last scene of Vogel (11) leaves a rotating release all three", Set((0..<30).map { CakeCore.pick(last: 11, roll: Double($0) / 30, releaseName: "Glow", version: "1.89") }) == [.nightDrive, .harborLights, .citySwarm])
// The preview's timing (flight.js: 625, 1530, 285, 120, 1400, 240 ms)
ok("Vogel flaps 625 ms, is off the screen at 1530 ms (the page asks then)", CakeCore.vogelFlapSeconds == 0.625 && CakeCore.vogelOffscreenSeconds == 1.53
   && CakeCore.seconds(.vogel) == 1.53 && [false, true].allSatisfy { u in [false, true].allSatisfy { q in CakeCore.seconds(.vogel, afterUpdate: u, quiet: q) == 1.53 } })
ok("the pink lifts in 285 ms, the sweep starts 120 ms later and lasts 1400 ms, the quiet fade 240 ms", CakeCore.vogelLiftSeconds == 0.285
   && CakeCore.vogelReturnDelay == 0.12 && CakeCore.vogelSweepSeconds == 1.4 && CakeCore.vogelQuietLiftSeconds == 0.24)
// Readiness ordering: never a reveal before PS is ready, never before the bird is off the screen
ok("not ready: no reveal at all (the bird keeps waiting off screen)", CakeCore.vogelReveal(ready: nil, quiet: false) == nil && CakeCore.vogelReveal(ready: nil, quiet: true) == nil
   && CakeCore.vogelReveal(ready: .nan, quiet: false) == nil && CakeCore.vogelReveal(ready: .infinity, quiet: false) == nil)
ok("ready before the bird is off the screen: the reveal waits for 1.53 s", [0, 0.2, 0.9, 1.52].allSatisfy { CakeCore.vogelReveal(ready: $0, quiet: false) == 1.53 })
ok("ready later: the reveal is the moment PS is ready", [1.53, 1.71, 4, 19.9].allSatisfy { CakeCore.vogelReveal(ready: $0, quiet: false) == $0 })
ok("quiet: the reveal is the moment PS is ready, no flight to wait for", CakeCore.vogelReveal(ready: 0.05, quiet: true) == 0.05 && CakeCore.vogelReveal(ready: -1, quiet: true) == 0)
ok("Vogel ends through the same readiness rule (signed in and the island told, signed out, at most holdMax)",
   CakeCore.ending(signedIn: true, islandKnown: true, signedOut: false, locked: false, held: 1.6) == .island
     && CakeCore.ending(signedIn: true, islandKnown: false, signedOut: false, locked: false, held: 5) == .hold
     && CakeCore.ending(signedIn: false, islandKnown: false, signedOut: true, locked: false, held: 1.6) == .signIn
     && CakeCore.ending(signedIn: false, islandKnown: false, signedOut: false, locked: false, held: CakeCore.holdMax) == .island)
// The short fallback: an unavailable or slow page never leaves the launch screen up
ok("the page must draw its first frame within 3 s (nothing is on screen before it)", CakeCore.vogelWait(.loading, quiet: false) == 3 && CakeCore.vogelWait(.loading, quiet: true) == 3)
ok("then it must ask if PS is ready within 2 s of the bird leaving (quiet: 2 s)", abs(CakeCore.vogelWait(.flying, quiet: false) - 3.53) < 1e-9 && CakeCore.vogelWait(.flying, quiet: true) == 2)
ok("after the reveal it must be gone within its own tail and 2 s", abs(CakeCore.vogelWait(.landed, quiet: false) - (0.12 + 1.4 + 1.84 + 2)) < 1e-9
   && abs(CakeCore.vogelWait(.landed, quiet: true) - (0.24 + 1.84 + 2)) < 1e-9)
ok("every step's wait is short (under 6 s), the PS hold bounded by holdMax", [CakeCore.VogelStep.loading, .flying, .landed].allSatisfy { s in
  [false, true].allSatisfy { CakeCore.vogelWait(s, quiet: $0) < 6 } } && CakeCore.holdMax == 20)
ok("the safety end still covers the longest hold and the whole tail", CakeCore.maxSeconds(.boot(.vogel)) > CakeCore.holdMax + CakeCore.vogelTail(quiet: false)
   && CakeCore.maxSeconds(.boot(.vogel)) > CakeCore.holdMax + CakeCore.vogelTail(quiet: true))
ok("Vogel skips with Esc or a click like every scene", CakeCore.skippable(.boot(.vogel)))

print("\n\(n - bad)/\(n) passed")
exit(bad == 0 ? 0 : 1)
