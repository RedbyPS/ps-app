import Foundation

// PS Cake (the developer, 21 Nov 2026), the rules of the boot animation and the logo reveal, pure values only (tests/cake-test.sh).
// Cake.swift owns the window and ui/cake.html draws it. The developer's rules, from his own words:
//  1. A boot animation on every start of PS (quit and open again, a Mac restart): Liquid, Sandstorm and Snowstorm play for their named releases. Other releases pick one of three, never the
//     same one twice in a row. 1 Night drive (6.0 s), 2 Harbor lights (5.4 s), 3 City swarm (5.4 s). Each ends by building
//     the Dynamic Island in neon at the island's real place.
//  2. Fixed speed: never tied to how long PS takes to load. Ready early: it still plays at its own pace. Still loading at
//     the end: it holds on its calm loop (the neon outline glowing, the scene slowed) until PS is ready, never slower or faster.
//  3. Esc or a click skips the animation.
//  4. It ends on the REAL island: signed in, the neon outline settles into PS's real island (Island.hatchBorn) with the
//     current task, no sign in box. Signed out: the same, then the Sign in window rises in.
//  5. The logo reveal is available on demand from Settings, About and updates.
//  6. Named updates select their scene. Other updates rotate (same Settings switch).
//  7. Reduce Motion: a quiet fade. Ordinary startup uses the silent Cake scenes.

/// Three ordinary startup scenes and five update scenes.
enum CakeScene: Int, CaseIterable {
  case nightDrive = 1, harborLights, citySwarm
  case hatch = 5, stardust, liquid, sandstorm, snowstorm
  var isUpdate: Bool { rawValue >= Self.hatch.rawValue }
  var name: String { ["", "Night drive", "Harbor lights", "City swarm", "", "Hatch", "Stardust", "Liquid", "Sandstorm", "Snowstorm"][rawValue] }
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
          title.range(of: #"\A[A-Za-z]+(?: [A-Za-z]+)*\z"#, options: .regularExpression) != nil else { return "PS" }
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
    }
  }
  static let revealSeconds = 6.4
  /// The scene fades away in this long at its end (after its fixed length, and after PS is ready).
  static let fadeSeconds = 0.6
  /// The longest the calm loop holds for PS to be ready; then the scene ends anyway (the island comes as soon as it can).
  static let holdMax = 20.0
  /// A scene that could not begin within this (1Password or Signal stayed in front) is not played late.
  static let startWait = 20.0

  /// Themed releases use their scene for ordinary launches as well as updates.
  static func pick(last: Int?, roll: Double, afterUpdate: Bool = false, releaseName: String = "") -> CakeScene {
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

  /// "V1.73 · Something" as "PS 1.73", the line under the headline (the running version, never a fixed number).
  static func versionLine(_ name: String) -> String {
    let v = HatchCore.versionText(name)
    return v.isEmpty ? "PS" : "PS " + v
  }

  /// The island's place as the page sees it, and whether it is the notch shape (top edge) or a pill (moved, or a Mac with
  /// no notch). The outline is drawn a few points larger than it.
  static func notchShaped(_ r: [String: Double]?) -> Bool { (r?["y"] ?? 0) <= 1 }
}
