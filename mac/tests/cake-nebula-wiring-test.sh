#!/bin/bash
# Master 1.90 Nebula: every boot path goes through the one selection (CakeCore.pick) and the Nebula scene is wired to the real
# saved island, the real readiness hand off, skip and the quiet fade. Reads the sources only: nothing is built or started.
set -uo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
n=0; bad=0
has() { n=$((n + 1)); if grep -qF -- "$2" "$HERE/$1"; then echo "ok - $3"; else bad=$((bad + 1)); echo "FAIL - $3 ($1: $2)"; fi; }
count() { n=$((n + 1)); local c; c=$(cat "${@:3}" | grep -cF -- "$1"); if [ "$c" = "$2" ]; then echo "ok - $1 appears $2 time(s)"; else bad=$((bad + 1)); echo "FAIL - $1 appears $c time(s), want $2"; fi; }
check() { n=$((n + 1)); if eval "$1"; then echo "ok - $2"; else bad=$((bad + 1)); echo "FAIL - $2"; fi; }
cd "$HERE"

# The boot paths: a start or relaunch (also after an app update), a web update, the Settings replay. One selection for all.
has Sources/main.swift 'Cake.shared.atLaunch(app: self' "every start and relaunch plays through Cake.atLaunch"
has Sources/Updater.swift 'Cake.shared.afterWebUpdate(app: app)' "a web update plays through Cake.afterWebUpdate"
has Sources/main.swift 'Cake.shared.replayBoot(app: self)' "the Settings replay plays through Cake.replayBoot"
has Sources/Cake.swift 'playBoot(app: app, on: launchOn, atStartup: true, afterUpdate: Updater.shared.updatedThisRun, then: then)' "atLaunch: the update flag from the relaunch after an app update"
has Sources/Cake.swift 'playBoot(app: app, on: launchOn, atStartup: false, afterUpdate: true)' "afterWebUpdate: the update flag"
count 'CakeCore.pick(' 1 Sources/*.swift
check "! grep -qE 'Hatch\.shared\.atLaunch|Hatch\.shared\.play' Sources/*.swift" "the retired Hatch start scene is never started"
check "[ \"\$(grep -lE '\"(cake|update-scenes|nebula)\.html\"' Sources/*.swift)\" = 'Sources/Cake.swift' ]" "only Cake.swift loads a boot scene page"
has Sources/Cake.swift 'releaseName: CakeCore.headline(version), version: HatchCore.versionText(version))' "the selection reads the running version's name and number"
has Sources/Cake.swift 'let version = MasterVersion.name' "from MasterVersion.name (the app and web version, the newer)"
has Sources/Cake.swift 'if CakeCore.remembers(scene) { d.set(scene.rawValue, forKey: lastKey) }' "Nebula leaves the last played keys alone"
has Sources/Cake.swift 'guard kind == nil, CakeCore.playBoot(on: on, test: test, install: INSTALL_MODE) else { return false }' "the animation switch, test copies and the install screen still decide first"

# The scene itself
has Sources/Cake.swift 'if kind == .boot(.nebula) { page = "nebula.html" }' "Nebula loads its own page"
has build.sh 'cp "$HERE/ui/nebula.html" "$APP/Contents/Resources/"' "the page is bundled"
has Sources/Cake.swift 'o["seconds"] = CakeCore.seconds(s, afterUpdate: successfulUpdate, quiet: quiet)' "brief at a start, fuller after a successful update, the quiet fade"
has Sources/Cake.swift 'o["quiet"] = quiet' "the quiet fade is passed to the page"
has Sources/Cake.swift 'macLowPower: ProcessInfo.processInfo.isLowPowerModeEnabled, masterLowPower: LowPower.shared.asleep("backgrounds"))' "Low Power: the Mac's and Master's own"
has Sources/Cake.swift 'CakeCore.quiet(reduceMotion: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,' "Reduce Motion"
has Sources/Cake.swift '} else if kind == .boot(.nebula) {' "the first aim for Nebula is its own (no fallback)"
has Sources/Cake.swift 'else if kind == .boot(.nebula) { call("aimed", screenNow().map(nebulaAimNow) ?? [:]) }' "the page's aim question is answered with the real place"
has Sources/Cake.swift 'guard let t = CakeCore.nebulaAim(shown: HatchCore.pageRect(island.shapeOnScreen(), screen: sc.frame),' "the real island on screen"
has Sources/Cake.swift 'rest: HatchCore.pageRect(island.restShape(), screen: sc.frame),' "its rest place"
has Sources/Cake.swift 'spot: HatchCore.pageRect(island.startShape(), screen: sc.frame)) else { return [:] }' "its saved start spot, else nothing"
check "! sed -n '/func nebulaAimNow/,/^  }/p' Sources/Cake.swift | grep -q fallbackTarget" "Nebula never aims at the hard coded notch fallback"
has Sources/Cake.swift 'let real = Island.shared.hatchBorn(blob: CakeCore.LiquidAim.birthDiameter)' "the real island is born at landing"
has Sources/Cake.swift 'if real, let sc = screenNow(), let r = HatchCore.pageRect(Island.shared.shapeOnScreen(), screen: sc.frame) {' "landing sends the real island's place"
has Sources/Cake.swift 'case "built": if playing, !skipping, case .boot = kind { built() }' "built waits for Master to be ready (calm hold, holdMax)"
has Sources/Cake.swift 'if playing, successfulUpdate, case .boot(let scene) = kind, scene.isUpdate, !Protected.front,' "sounds only for update scenes (Nebula is not one)"
has Sources/Cake.swift 'if e.keyCode == 53, self?.playing == true { self?.skip() }' "Esc skips every scene"
has Sources/Cake.swift 'if e.keyCode == 53 { DispatchQueue.main.async { if self?.playing == true && !Protected.front { self?.skip() } } }' "with another app in front only Esc skips (what he types there is not meant for us), never over 1Password or Signal"
check "[ \"\$(sed -n '/private func startEsc/,/^  }/p' Sources/Cake.swift | grep -c 'skip()')\" = 2 ] && [ \"\$(sed -n '/private func startEsc/,/^  }/p' Sources/Cake.swift | grep -c 'keyCode == 53')\" = 2 ] && ! sed -n '/private func startEsc/,/^  }/p' Sources/Cake.swift | grep -q 'kind'" "no other key ends any scene: it would also land in the app he cannot see behind it, or in his password"
has Sources/Cake.swift 'case "click": skip()' "a click skips"
has Sources/Cake.swift 'if HatchCore.mayShow(protectedFront: Protected.front) { start(); return }' "never over 1Password or Signal"
has Sources/Cake.swift 'else if Date().timeIntervalSince(since) > CakeCore.startWait {' "the late start rule"

# The Dynamic Orb: read only
ORB="$(sed -n '/^extension Orbit {/,/^}/p' Sources/Orbit.swift)"
check "[ -n \"\$ORB\" ]" "Orbit.launchLook exists"
check "! printf '%s' \"\$ORB\" | grep -qE 'prefs *=|prefs\.[a-zA-Z]+ *=[^=]|UserDefaults|keep\(|save|\.set|kick\(|place|setEnabled|engine\?*\.[a-zA-Z]+\('" "launchLook changes nothing (no prefs, defaults, placement or engine calls)"
has Sources/Cake.swift 'if let orb = Orbit.shared.launchLook().page(screen: sc.frame) { o["orb"] = orb }' "the scene's orb ends where the real orb is"

check "perl -CSD -ne 'exit 1 if /[\x{2013}\x{2014}]/' ui/nebula.html tests/cake-nebula-page-test.mjs tests/cake-nebula-wiring-test.sh" "no em or en dashes in the new files"

echo; echo "$((n - bad))/$n passed"
[ "$bad" = 0 ]
