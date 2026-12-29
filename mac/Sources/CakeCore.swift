import Foundation

// Master Cake (the developer, 21 Nov 2026), the rules of the boot animation and the logo reveal, pure values only (tests/cake-test.sh).
// Cake.swift owns the window and ui/cake.html draws it. The developer's rules, from his own words:
//  1. A boot animation on every start of Master (quit and open again, a Mac restart): Liquid, Sandstorm and Snowstorm play for their named releases. Other releases pick one of three, never the
//     same one twice in a row. 1 Night drive (6.0 s), 2 Harbor lights (5.4 s), 3 City swarm (5.4 s). Each ends by building
//     the Dynamic Island in neon at the island's real place.
//  2. Fixed speed: never tied to how long Master takes to load. Ready early: it still plays at its own pace. Still loading at
//     the end: it holds on its calm loop (the neon outline glowing, the scene slowed) until Master is ready, never slower or faster.
//  3. Esc or a click skips the animation.
//  4. It ends on the REAL island: signed in, the neon outline settles into Master's real island (Island.hatchBorn) with the
//     current task, no sign in box. Signed out: the same, then the Sign in window rises in.
//  5. The logo reveal is available on demand from Settings, About and updates.
//  6. Named updates select their scene. Other updates rotate (same Settings switch).
//  7. Reduce Motion: a quiet fade. Ordinary startup uses the silent Cake scenes.
//  8. Master 1.90 Nebula (13 Dec 2026: "just keep it at the one animation for the next release, the snowy space themed
//     one"): every boot of 1.90 plays the Nebula scene (ui/nebula.html), brief at a start, fuller after an update. Silent.
//  9. Master 1.91 Dr. Vogel (17 Dec 2026, the developer approved the preview and said "Release."): every boot of the release named
//     Dr. Vogel plays the Master scene (ui/master.html, the preview's flight.js ported 1 to 1). The developer's logo flaps at the
//     centre, flies down left off the screen, waits there for Master to be ready (the same rule, ending()), then sweeps close
//     across the bottom from left to right as the app appears, and the app's name, the release name and the version show.
//     Reduce Motion and Low Power: calm, no flight. Silent.
// 10. Master 1.92 Click and Repeat (18 Dec 2026, the 1.92 coordinator, option B): the Master scene stays the boot scene from
//     1.91 on, whatever the release is called, so 1.92 shows Master, Click and Repeat and 1.92 in the same scene. A valid
//     version decides (1.91 or later), as for Nebula; only a build with no valid version falls back to the name Dr. Vogel.
// 11. The Master release (the developer, 23 Dec 2026: "For the startup animation, do a snowey themed one instead now"): from 1.94 on the
//     snow scene (ui/snow.html) plays wherever the Master scene did, by the same rule (the version, any name). Snow at night,
//     the M comes through it, a little snow settles on it, and one gust carries it away into the app. Silent. Reduce Motion:
//     one still picture and a short fade. Low Power (the Mac's or Master's own): fewer flakes and half the frames.
// 12. The New Year (2.00, for 1 January): from local midnight on the New Year scene (ui/newyear.html) takes the snow's place, whole at the
//     first start of the year and as long as the snow until 7 January. The rule is NewYearCore.swift, the one switch NewYear.swift.
//     Only where the snow would have played; everything else about the start stays the snow's. Reduce Motion and Low Power: a still picture.

/// Three ordinary startup scenes, five update scenes, the 1.90 Nebula scene, the 1.91 Master scene, the snow and the New Year.
enum CakeScene: Int, CaseIterable {
  case nightDrive = 1, harborLights, citySwarm
  case hatch = 5, stardust, liquid, sandstorm, snowstorm
  case nebula = 10
  case master = 11
  case snow = 12
  case newYear = 13
  var isUpdate: Bool { rawValue >= Self.hatch.rawValue && self != .nebula && self != .master && self != .snow && self != .newYear }
  var name: String { ["", "Night drive", "Harbor lights", "City swarm", "", "Hatch", "Stardust", "Liquid", "Sandstorm", "Snowstorm", "Nebula", "Master", "Snow", "New Year"][rawValue] }
}

enum CakeKind: Equatable { case boot(CakeScene), reveal }

struct SnowstormWeather: Codable, Equatable {
  enum Choice: String, Codable { case offer, keep, off }
  let release: String
  let choice: Choice

  static func afterScene(_ previous: Self?, release: String) -> Self {
    if let previous, previous.release == release { return previous }
    return Self(release: release, choice: .offer)
  }

  func answered(release: String, choice: Choice) -> Self {
    guard self.release == release, self.choice != .off, choice == .off || (self.choice == .offer && choice == .keep) else { return self }
    return Self(release: release, choice: choice)
  }
}

enum CakeCore {
  struct LiquidAim: Equatable {
    static let birthDiameter: CGFloat = 30
    let screen: CGRect
    let shape: CGRect?

    // Island's local rectangles grow down from the panel's top. Its global rest
    // rectangle grows up from the bottom of the display.
    static func revealRect(rest: CGRect, localRest: CGRect, current: CGRect) -> CGRect {
      CGRect(x: rest.minX + current.minX - localRest.minX,
             y: rest.maxY + localRest.minY - current.maxY, width: current.width, height: current.height)
    }

    var options: [String: Any] {
      guard let target = HatchCore.pageRect(shape, screen: screen) else { return [:] }
      return ["target": target, "from": IslandStartCore.approach(target, screen: screen.size),
              "diameter": Self.birthDiameter]
    }
  }

  /// The release name from the running version's metadata, with a fallback for unnamed builds.
  static func headline(_ name: String) -> String {
    guard let title = name.components(separatedBy: " · ").dropFirst().first, title.count <= 20,
          title.range(of: #"\A[A-Za-z]+\.?(?: [A-Za-z]+\.?)*\z"#, options: .regularExpression) != nil else { return "Master" }   // Master 1.91: "Dr. Vogel"
    return title
  }
  /// The boot animation played last on this Mac (UserDefaults), so the next start picks another one.
  static let lastKey = "cake.boot.last"
  static let lastUpdateKey = "cake.update.last"
  /// Each scene's own length on the animation clock, from the demo (the developer approved these). Nothing ever scales them.
  static func seconds(_ s: CakeScene) -> Double {
    switch s {
    case .nightDrive: return 6.0
    case .harborLights, .citySwarm: return 5.4
    case .hatch, .stardust, .liquid, .sandstorm, .snowstorm: return 19
    case .nebula: return nebulaUpdateSeconds
    case .master: return masterOffscreenSeconds
    case .snow, .newYear: return snowCoverSeconds
    }
  }
  /// Master 1.90 Nebula, from the approved preview (v189q animation-preview): a start or relaunch is brief, a successful update
  /// plays the fuller sequence of the same scene, Reduce Motion and Low Power a quiet fade at the saved places.
  static let nebulaBriefSeconds = 0.85
  static let nebulaUpdateSeconds = 5.8
  static let nebulaQuietSeconds = 0.18
  /// The length the page plays this boot at (it holds its calm loop past it until Master is ready, as every scene does).
  static func seconds(_ s: CakeScene, afterUpdate: Bool, quiet: Bool) -> Double {
    guard s == .nebula else { return seconds(s) }
    return quiet ? nebulaQuietSeconds : afterUpdate ? nebulaUpdateSeconds : nebulaBriefSeconds
  }
  static let revealSeconds = 6.4
  /// The scene fades away in this long at its end (after its fixed length, and after Master is ready).
  static let fadeSeconds = 0.6
  /// The longest the calm loop holds for Master to be ready; then the scene ends anyway (the island comes as soon as it can).
  static let holdMax = 20.0
  /// A scene that could not begin within this (1Password or Signal stayed in front) is not played late.
  static let startWait = 20.0

  /// Master 1.90 Nebula only (not a rule for later releases). `version` is the running version's number (HatchCore.versionText
  /// of MasterVersion.name, "1.90" on every 1.90 build: private, shared, a friend's "V1.90 by Jan"). A valid version
  /// ("1.90", digits, a dot, two digits) decides alone: 1.90 is Nebula whatever its name, any other number never is, even
  /// one named Nebula. Only with no valid version (missing or unreadable, so "1.9" and "1.900" never pass as 1.90) does the
  /// release name Nebula pick it.
  static func isNebula(releaseName: String, version: String) -> Bool {
    if version.range(of: #"\A[0-9]+\.[0-9]{2}\z"#, options: .regularExpression) != nil { return version == "1.90" }
    return releaseName.caseInsensitiveCompare("Nebula") == .orderedSame
  }

  /// Nebula, Master and Snow are not part of either rotation: they leave the last played keys as they were, so a later release
  /// rotates on from the scenes played before 1.90 and an older build reading the keys sees only values it knows.
  static func remembers(_ s: CakeScene) -> Bool { s != .nebula && s != .master && s != .snow && s != .newYear }
  /// Nebula's quiet fade: Reduce Motion, the Mac's Low Power Mode, or Master's own Low Power (the same calm the Dynamic Orb keeps).
  static func quiet(reduceMotion: Bool, macLowPower: Bool, masterLowPower: Bool) -> Bool { reduceMotion || macLowPower || masterLowPower }

  /// Themed releases use their scene for ordinary launches as well as updates.
  static func pick(last: Int?, roll: Double, afterUpdate: Bool = false, releaseName: String = "", version: String = "") -> CakeScene {
    // Master 1.90 Nebula: the one scene, whatever was played last, the roll, or a start versus an update.
    if isNebula(releaseName: releaseName, version: version) { return .nebula }
    // The Master release (1.94) and later: the snow scene, in Master's place and by Master's rule.
    if isSnow(version: version) { return .snow }
    // Master 1.91 and later (1.92: by the version, any name), the one scene, whatever was played last, the roll, or a start versus an update.
    if isMaster(releaseName: releaseName, version: version) { return .master }
    let launchThemes: [CakeScene] = [.liquid, .sandstorm, .snowstorm]
    if let scene = launchThemes.first(where: { $0.name.caseInsensitiveCompare(releaseName) == .orderedSame }) { return scene }
    if afterUpdate, let scene = CakeScene.allCases.first(where: { $0.isUpdate && $0.name.caseInsensitiveCompare(releaseName) == .orderedSame }) {
      return scene
    }
    let rotation: [CakeScene] = afterUpdate ? [.hatch, .stardust, .liquid] : [.nightDrive, .harborLights, .citySwarm]
    let all = rotation.filter { $0.rawValue != last }
    let r = roll.isFinite ? min(max(roll, 0), 0.999_999) : 0
    return all[Int(r * Double(all.count))]
  }

  /// Master 1.91 and every later release (1.92). `version` is HatchCore.versionText of MasterVersion.name. A valid version (digits,
  /// a dot, two digits) decides alone: 1.91 or later is Master whatever its name (any maker), any earlier number never is.
  /// Only with no valid version does the release name Dr. Vogel (CakeCore.headline, any case) pick it, as 1.91 did.
  static let masterRelease = "Dr. Vogel"
  static func isMaster(releaseName: String, version: String = "") -> Bool {
    if version.range(of: #"\A[0-9]+\.[0-9]{2}\z"#, options: .regularExpression) != nil {
      let parts = version.split(separator: "."), major = parts[0].drop { $0 == "0" }, minor = Int(parts[1]) ?? 0
      return major.count > 1 || (major == "1" && minor >= 91) || (major.count == 1 && major > "1")
    }
    return releaseName.caseInsensitiveCompare(masterRelease) == .orderedSame
  }

  /// 1.94 and every later release, by the version alone. No valid version: never (that build keeps the older rules).
  static func isSnow(version: String) -> Bool {
    guard isMaster(releaseName: "", version: version) else { return false }
    return !["1.91", "1.92", "1.93"].contains(String(version.drop { $0 == "0" }))
  }
  /// The snow scene's timing. It covers the screen for snowCoverSeconds at least and until Master is ready, then one gust clears it.
  /// THE ONE NUMBER TO CHANGE. The developer chose 2.3 after seeing both (23 Dec 2026: "I like the 2.3 second one not 1.5 secs"). The page is
  /// told it and fits the M's arrival and the settling snow to it. All of it, 3.6 s, is shorter than Master's 4.9 s.
  static let snowCoverSeconds = 2.3
  static let snowClearSeconds = 1.3
  static let snowStillFadeSeconds = 0.24
  enum SnowMotion: String { case full, light, still }
  static func snowMotion(reduceMotion: Bool, macLowPower: Bool, masterLowPower: Bool) -> SnowMotion {
    reduceMotion ? .still : macLowPower || masterLowPower ? .light : .full
  }
  /// The same short fallback as the Master scene (MasterStep): what the Mac waits for before it takes the scene away itself.
  static func snowWait(_ step: MasterStep, motion: SnowMotion) -> Double {
    switch step {
    case .loading: return masterShowWait
    case .flying: return (motion == .still ? 0 : snowCoverSeconds) + masterSlack
    case .landed: return (motion == .still ? snowStillFadeSeconds : snowClearSeconds) + masterSlack
    }
  }

  /// Master 1.91 Dr. Vogel, the approved preview's timing (v191/vogel-boot-preview/site/flight.js, milliseconds there).
  /// The bird flaps at the centre until it turns (625 ms), and is off the screen down left at departureEnd (1530 ms): the
  /// page asks then whether Master is ready ({type:"built"}). It waits off screen (the pink stays) until Master is ready, the
  /// reveal: the pink lifts in 285 ms as the app appears, 120 ms later the bird sweeps across the bottom in 1400 ms.
  static let masterFlapSeconds = 0.625
  static let masterOffscreenSeconds = 1.53
  static let masterLiftSeconds = 0.285
  static let masterReturnDelay = 0.12
  static let masterSweepSeconds = 1.4
  /// Reduce Motion or Low Power: the bird stays still at the centre, no flight; the pink and the bird fade in 240 ms.
  static let masterQuietLiftSeconds = 0.24
  /// Then the app's name, the release name and the version: in 240 ms, held 1.2 s, then the page fades in 0.4 s.
  static let masterNameSeconds = 0.24 + 1.2 + 0.4
  /// The reveal on the page's clock: never before the bird is off the screen, never before Master is ready (nil: not ready,
  /// the bird keeps waiting off screen). Quiet: as soon as Master is ready.
  static func masterReveal(ready: Double?, quiet: Bool) -> Double? {
    guard let ready, ready.isFinite else { return nil }
    return quiet ? max(0, ready) : max(masterOffscreenSeconds, ready)
  }
  /// From the reveal to the page's end.
  static func masterTail(quiet: Bool) -> Double {
    (quiet ? masterQuietLiftSeconds : masterReturnDelay + masterSweepSeconds) + masterNameSeconds
  }
  /// The short fallback: what the Mac waits for at each step before it takes the scene away itself (cleanly: the window
  /// goes, the island comes back, the Sign in window or the start pop-up follows). Nothing is ever on screen before the
  /// page has drawn its first frame, so a page that cannot load or is slow never leaves a launch screen up.
  enum MasterStep: Equatable { case loading, flying, landed }
  static let masterShowWait = 3.0
  static let masterSlack = 2.0
  static func masterWait(_ step: MasterStep, quiet: Bool) -> Double {
    switch step {
    case .loading: return masterShowWait                                                      // the page, the logo, the first frame
    case .flying: return (quiet ? 0 : masterOffscreenSeconds) + masterSlack                    // until the page asks if Master is ready
    case .landed: return masterTail(quiet: quiet) + masterSlack                                // until the page is done
    }
  }

  /// The same scene rules apply to regular starts and starts after updates.
  static func playBoot(on: Bool, test: Bool, install: Bool) -> Bool { on && !test && !install }

  /// How the boot animation ends, asked once the island is built in neon (and again while it holds).
  enum Ending: Equatable { case island, signIn, hold }
  /// signedIn: the vault is open. islandKnown: the page has told the island what to show (its task). signedOut: no
  /// Remember me (or it ran out), the Sign in window is what comes next. locked: Touch ID lock, the island shows.
  /// held: seconds the calm loop has held so far.
  static func ending(signedIn: Bool, islandKnown: Bool, signedOut: Bool, locked: Bool, held: Double) -> Ending {
    if signedIn && islandKnown { return .island }
    if signedOut && !signedIn { return .signIn }
    if locked { return .island }
    return held >= holdMax ? .island : .hold
  }

  /// Every scene is skippable: Esc or a click. The developer, 21 Nov 2026: Esc skips the boot animation and the logo reveal.
  static func skippable(_ k: CakeKind) -> Bool { true }
  /// The longest a scene may stay on screen once it has started, whatever happens (a page that never answers).
  static func maxSeconds(_ k: CakeKind) -> Double {
    switch k {
    case .boot(let s): return seconds(s) + holdMax + fadeSeconds + 4
    case .reveal: return revealSeconds + fadeSeconds + 4
    }
  }

  /// "V1.73 · Something" as "Master 1.73", the line under the headline (the running version, never a fixed number).
  static func versionLine(_ name: String) -> String {
    let v = HatchCore.versionText(name)
    return v.isEmpty ? "Master" : "Master " + v
  }

  /// The island's place as the page sees it, and whether it is the notch shape (top edge) or a pill (moved, or a Mac with
  /// no notch). The outline is drawn a few points larger than it.
  static func notchShaped(_ r: [String: Double]?) -> Bool { (r?["y"] ?? 0) <= 1 }

  /// Master 1.90 Nebula: where the island flies to is only ever a place the island really has (on screen now, its rest, or its
  /// saved start spot). Never the made up notch fallback: with none known the scene waits for the real one at landing.
  static func nebulaAim(shown: [String: Double]?, rest: [String: Double]?, spot: [String: Double]?) -> [String: Double]? {
    shown ?? rest ?? spot
  }

  /// The Dynamic Orb as the Nebula scene draws its end (read only, nothing is ever changed): kept in the island, out at its
  /// own spot (centre, bottom left origin, points), or not on screen (switched off, fewer than two chats, stepped aside).
  struct OrbLook: Equatable {
    let docked: Bool
    let centre: CGPoint?
    let diameter: CGFloat
    static let none = OrbLook(docked: false, centre: nil, diameter: 0)
    /// The page's view of it: {"docked": true}, {"x","y","d"} in the page's top left coordinates, or nothing.
    func page(screen s: CGRect) -> [String: Any]? {
      if docked { return ["docked": true] }
      guard let c = centre, diameter > 0, diameter.isFinite, s.contains(c) else { return nil }
      return ["x": Double(c.x - s.minX), "y": Double(s.maxY - c.y), "d": Double(diameter)]
    }
  }
}
