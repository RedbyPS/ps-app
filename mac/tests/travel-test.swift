// Unit tests for Travel mode (Sources/TravelCore.swift, Master 1.80) and the restart helper's engine run with Travel mode's
// settings (Helper/RebootCore.swift, as shipped). Fictional clock, nothing real is touched. Run: bash tests/travel-test.sh
import Foundation

var passed = 0
func check(_ name: String, _ ok: Bool) {
  if ok { passed += 1; print("ok -", name) } else { print("FAIL -", name); exit(1) }
}

// ---------- the approved words, exactly ----------
check("button words", TravelCore.buttonWords == "Travel mode")
check("activation words", TravelCore.activatedWords == "Travel mode activated")
check("island words", TravelCore.islandWords == "Maximum security mode has been engaged")

// ---------- on ----------
let off = TravelState()
check("new installations keep both radios available by default", !off.on && off.prefs.minutes == 120 && !off.prefs.wifi && !off.prefs.bluetooth)
check("turning on needs no password", !TravelCore.needsAuth(off, .turnOn))
let on1 = TravelCore.apply(off, .turnOn, authed: false, now: 1000)!
check("activation sets the restart timer without taking either radio", on1.state.on && on1.state.since == 1000 && on1.state.took == TravelTook()
      && on1.actions == [.save, .pushReboot, .sceneOn])
let bluetoothOnly = TravelState(prefs: TravelPrefs(minutes: 120, wifi: true, bluetooth: true))
let onBluetooth = TravelCore.apply(bluetoothOnly, .turnOn, authed: false, now: 11)!
check("activation ignores older Wi-Fi choices and honours Bluetooth, after the helper",
      onBluetooth.state.took == TravelTook() && onBluetooth.actions == [.save, .pushReboot, .bluetoothOff, .sceneOn])
check("on again: no second scene or radio call", TravelCore.apply(on1.state, .turnOn, authed: false, now: 2000)!.actions.isEmpty)

// ---------- ownership and recovery ----------
check("off needs the password while on", TravelCore.needsAuth(onBluetooth.state, .turnOff))
check("off without authentication is refused", TravelCore.apply(onBluetooth.state, .turnOff, authed: false, now: 12) == nil)
let took = TravelCore.takeBluetooth(onBluetooth.state, since: 11, radio: "on")!
check("only known-on Bluetooth is taken in the current activation", took.took.bluetooth && !took.took.wifi
      && TravelCore.takeBluetooth(onBluetooth.state, since: 10, radio: "on") == nil
      && TravelCore.takeBluetooth(onBluetooth.state, since: 11, radio: "off") == nil
      && TravelCore.takeBluetooth(onBluetooth.state, since: 11, radio: "unknown") == nil)
let off2 = TravelCore.apply(took, .turnOff, authed: true, now: 2000)!
check("off keeps ownership even through restart until restore succeeds", !off2.state.on && off2.state.since == nil
      && off2.state.took.bluetooth && TravelCore.decode(TravelCore.encode(off2.state)) == off2.state
      && off2.actions == [.save, .pushReboot, .restoreRadios, .sceneOff])
check("off during a queued activation still queues a restore", TravelCore.apply(onBluetooth.state, .turnOff, authed: true, now: 12)!.actions.contains(.restoreRadios))
check("off again retries pending recovery without a new password", !TravelCore.needsAuth(off2.state, .turnOff)
      && TravelCore.apply(off2.state, .turnOff, authed: false, now: 3)!.actions == [.restoreRadios])
let restored = TravelCore.radioBackOn(off2.state, wifi: false)
check("after verified restore, off again does nothing", TravelCore.apply(restored, .turnOff, authed: false, now: 3)!.actions.isEmpty)
let backOn = TravelCore.radioBackOn(took, wifi: false)
check("verified manual restore clears ownership without leaving Travel mode", backOn.on && !backOn.took.bluetooth)
let legacy = Data(#"{"on":true,"since":915,"prefs":{"minutes":240,"wifi":true,"bluetooth":true},"took":{"wifi":true,"bluetooth":false}}"#.utf8)
let legacyActive = TravelCore.decode(legacy)
check("1.80 active state keeps radio ownership and the timer, drops the Wi-Fi-off preference", legacyActive.on && legacyActive.since == 915
      && legacyActive.prefs == TravelPrefs(minutes: 240, bluetooth: true) && legacyActive.took == TravelTook(wifi: true))
let legacyOff = TravelCore.apply(legacyActive, .turnOff, authed: true, now: 916)!
check("1.80 ownership is retained after off and retried after interruption", legacyOff.state.took.wifi
      && TravelCore.decode(TravelCore.encode(legacyOff.state)).took.wifi && legacyOff.actions.contains(.restoreRadios))
let partial = Data(#"{"on":false,"prefs":{"minutes":240,"future":23},"took":{"wifi":true},"other":"keep"}"#.utf8)
let partialState = TravelCore.decode(partial)
let written = (try? JSONSerialization.jsonObject(with: TravelCore.encode(TravelCore.radioBackOn(partialState, wifi: true), over: partial))) as? [String: Any]
check("partial state keeps recovery evidence and updates preserve unknown keys", partialState.took.wifi && partialState.prefs.minutes == 240
      && written?["other"] as? String == "keep" && (written?["prefs"] as? [String: Any])?["future"] as? Int == 23)
let markerless = TravelCore.decode(Data(#"{"on":false,"prefs":{"minutes":240,"wifi":true,"bluetooth":false},"took":{"wifi":false,"bluetooth":false}}"#.utf8))
check("markerless 1.80 off state never assumes the user's Wi-Fi choice", !markerless.took.wifi
      && TravelCore.apply(markerless, .turnOff, authed: false, now: 916)!.actions.isEmpty)
// A waiting 5 minute test rides along only while the helper gets the person's own settings unchanged.
check("no Travel mode: a waiting test is kept (as 1.79)", TravelCore.keepsPendingTest(mode: "watch", minutes: 480, travel: off) && TravelCore.keepsPendingTest(mode: "active", minutes: 480, travel: off))
check("Travel mode over Watch only or Off: the waiting test is dropped (never a real restart after 5 minutes)", !TravelCore.keepsPendingTest(mode: "watch", minutes: 480, travel: on1.state) && !TravelCore.keepsPendingTest(mode: "off", minutes: 480, travel: on1.state))
check("Travel mode over a shorter Active timer changes nothing, so the test stays", TravelCore.keepsPendingTest(mode: "active", minutes: 60, travel: on1.state))
check("Travel mode shortening an Active timer: dropped", !TravelCore.keepsPendingTest(mode: "active", minutes: 480, travel: on1.state))
check("a test by hand: allowed without Travel mode, and in Active with it; refused over Watch only or Off", TravelCore.testAllowed(mode: "watch", travel: off) && TravelCore.testAllowed(mode: "active", travel: on1.state)
      && !TravelCore.testAllowed(mode: "watch", travel: on1.state) && !TravelCore.testAllowed(mode: "off", travel: on1.state))

// ---------- the timer ----------
var longer = on1.state.prefs; longer.minutes = 240
var shorter = on1.state.prefs; shorter.minutes = 60
check("a longer timer while on needs the password", TravelCore.needsAuth(on1.state, .prefs(longer)) && TravelCore.apply(on1.state, .prefs(longer), authed: false, now: 3) == nil)
check("a shorter timer while on does not, and tells the helper", !TravelCore.needsAuth(on1.state, .prefs(shorter))
      && TravelCore.apply(on1.state, .prefs(shorter), authed: false, now: 3)!.actions == [.save, .pushReboot])
check("a longer timer while off needs nothing and does not touch the helper", !TravelCore.needsAuth(off, .prefs(longer)) && TravelCore.apply(off, .prefs(longer), authed: false, now: 3)!.actions == [.save])
var lessRadios = on1.state.prefs; lessRadios.bluetooth = false
check("changing the radios picked needs no password (it weakens no timer)", !TravelCore.needsAuth(on1.state, .prefs(lessRadios)))
check("the timer is kept between 10 minutes and 24 hours", TravelCore.clean(TravelPrefs(minutes: 3)).minutes == 10 && TravelCore.clean(TravelPrefs(minutes: 99999)).minutes == 1440)
check("page prefs: odd values ignored", TravelCore.prefs(from: ["minutes": 5, "wifi": "yes"], over: TravelPrefs()) == TravelPrefs()
      && TravelCore.prefs(from: ["minutes": 240, "bluetooth": false], over: TravelPrefs()) == TravelPrefs(minutes: 240, bluetooth: false))

// ---------- what the helper gets ----------
check("off: the person's own settings, untouched", TravelCore.effective(mode: "watch", minutes: 1080, travel: off) == ("watch", 1080))
check("on over Watch only: Active, 2 h", TravelCore.effective(mode: "watch", minutes: 1080, travel: on1.state) == ("active", 120))
check("on over Off: Active, 2 h", TravelCore.effective(mode: "off", minutes: 1080, travel: on1.state) == ("active", 120))
check("on over a longer Active: 2 h", TravelCore.effective(mode: "active", minutes: 1080, travel: on1.state) == ("active", 120))
check("on over a shorter Active: the shorter one stays (never made longer)", TravelCore.effective(mode: "active", minutes: 30, travel: on1.state) == ("active", 30))
check("Postpone from another device and removing the helper: refused while on", !TravelCore.postponeAllowed(on1.state) && !TravelCore.removeAllowed(on1.state)
      && TravelCore.postponeAllowed(off) && TravelCore.removeAllowed(off))

// ---------- saved and read back ----------
check("saved and read back", TravelCore.decode(TravelCore.encode(on1.state)) == on1.state)
check("unreadable: off", TravelCore.decode(Data("{".utf8)) == TravelState() && TravelCore.decode(nil) == TravelState())
let page = TravelCore.pageState(on1.state, wifi: "off", bluetooth: "unknown", helper: "on", note: nil)
check("the page's state", page["on"] as? Bool == true && page["minutes"] as? Int == 120 && (page["radios"] as? [String: String])?["wifi"] == "off" && page["since"] as? Double == 1000)

// ---------- the restart helper's engine, with Travel mode's settings (as shipped) ----------
let eff = TravelCore.effective(mode: "watch", minutes: 1080, travel: on1.state)
func engine(_ boot: String = "b", start: Double = 4000) -> RebootEngine {
  var a: [RebootAction] = []
  return RebootEngine(config: RebootConfig(mode: RebootMode(rawValue: eff.mode)!, minutes: eff.minutes), loaded: nil, boot: boot, now: start, wall: 1_800_000_000, log: &a)
}
func restarts(_ e: RebootEngine, from: Double, to: Double, _ session: (Double) -> ConsoleSession) -> [Double] {
  var out: [Double] = [], t = from
  while t < to {
    for x in e.step(.tick, session: session(t), now: t, wall: 1_800_000_000 + t - 4000) { if case .restart = x { out.append(t) } }
    t += 30
  }
  return out
}
do {   // armed on lock: unlocked, then locked for good -> a restart about 2 h after the lock
  let e = engine()
  _ = e.step(.start, session: .unlocked, now: 4000, wall: 1_800_000_000)
  let lockAt = 5000.0
  let r = restarts(e, from: 4030, to: lockAt + 3 * 3600) { $0 < lockAt ? .unlocked : .locked }
  let first = (r.first ?? -1) - lockAt
  check("timer armed on lock: restarts about 2 h after the lock", first >= 7200 - 31 && first <= 7200 + 31)
}
do {   // unlock cancels: locked 1 h 50 min, unlocked, locked again -> the countdown starts again from the second lock
  let e = engine()
  _ = e.step(.start, session: .unlocked, now: 4000, wall: 1_800_000_000)
  let lock1 = 5000.0, unlock = lock1 + 110 * 60, lock2 = unlock + 600
  let r = restarts(e, from: 4030, to: lock2 + 3 * 3600) { t in t < lock1 ? .unlocked : t < unlock ? .locked : t < lock2 ? .unlocked : .locked }
  check("unlock cancels: no restart before 2 h after the next lock", (r.first ?? .infinity) >= lock2 + 7200 - 31)
  check("and the next lock counts its own 2 h", ((r.first ?? 0) - lock2) <= 7200 + 31)
}
do {   // Before First Unlock: a new boot, locked, never unlocked -> no restart ever (no boot loop)
  let e = engine("b2")
  _ = e.step(.start, session: .locked, now: 4000, wall: 1_800_000_000)
  check("no restart in Before First Unlock (10 h locked after a boot, never unlocked)", restarts(e, from: 4030, to: 4000 + 10 * 3600) { _ in .noUser }.isEmpty)
}
do {   // rebootd has no record of a sign in this boot: no restart even after an unlock it saw
  let e = engine()
  e.signInSeen = false
  _ = e.step(.start, session: .unlocked, now: 4000, wall: 1_800_000_000)
  check("no restart without rebootd's own sign in record", restarts(e, from: 4030, to: 5000 + 4 * 3600) { $0 < 5000 ? .unlocked : .locked }.isEmpty)
}
do {   // never an unlocked Mac
  let e = engine()
  _ = e.step(.start, session: .unlocked, now: 4000, wall: 1_800_000_000)
  check("an unlocked Mac is never restarted", restarts(e, from: 4030, to: 4000 + 6 * 3600) { _ in .unlocked }.isEmpty)
}

// ---------- the native files keep their promises ----------
let dir = ProcessInfo.processInfo.environment["PS_MAC_DIR"] ?? "."
let travel = (try? String(contentsOfFile: "\(dir)/Sources/Travel.swift", encoding: .utf8)) ?? ""
let scene = (try? String(contentsOfFile: "\(dir)/Sources/TravelScene.swift", encoding: .utf8)) ?? ""
let reboot = (try? String(contentsOfFile: "\(dir)/Sources/AutoReboot.swift", encoding: .utf8)) ?? ""
check("test copies never perform radio actions or read either radio", travel.components(separatedBy: "guard !IS_TEST_COPY else { return }").count == 3)
check("radios run off the main thread", travel.contains("radioQ.async"))
check("no Touch ID sheet over 1Password or Signal", travel.contains("if Protected.front { note = \"protected\""))
check("Bluetooth is looked up at run time (no crash where it is missing)", travel.contains("dlsym($0, \"IOBluetoothPreferenceSetControllerPowerState\")"))
check("nothing touches VPN, firewall or routes", !travel.contains("NEVPN") && !travel.contains("pfctl") && !travel.contains("route ") && !travel.contains("networksetup"))
check("the scenes never take focus and ignore the mouse", scene.contains("ignoresMouseEvents = true") && scene.contains("canBecomeKey: Bool { false }") && !scene.contains("makeKey"))
check("the scenes are ordered out when they end", scene.contains("p.orderOut(nil)"))
check("AutoReboot sends the effective settings", reboot.contains("let cfg: [String: Any] = [\"mode\": eff.mode, \"minutes\": eff.minutes"))
check("AutoReboot refuses Postpone and Remove while on", reboot.contains("TravelCore.postponeAllowed(Travel.stateNow())") && reboot.contains("TravelCore.removeAllowed(Travel.stateNow())"))
check("AutoReboot refuses settings from another device and a Watch only test while Travel mode is on",
      reboot.contains("guard TravelCore.postponeAllowed(Travel.stateNow()) else { masterLog(\"reboot: settings from") && reboot.contains("guard TravelCore.testAllowed(mode: mode, travel: Travel.stateNow())"))
check("only explicit enable or legacy recovery can change Wi-Fi power", travel.contains("setPower(true)") && !travel.contains("setPower(false)") && !travel.contains("setPower(on)"))
check("recovery reads current ownership on the serial queue and clears it only after success",
      travel.contains("let took = Travel.stateNow().took") && travel.contains("if problem == nil { clearOwnership(wifi: wifi) }")
      && travel.contains("if s.took.wifi || (!s.on && s.took.bluetooth)"))
let remote = (try? String(contentsOfFile: "\(dir)/Sources/RemoteCommand.swift", encoding: .utf8)) ?? ""
check("settings from another device are answered with the refusal, not an OK", remote.contains("return done(false, TravelCore.refusedSettings)") && !TravelCore.refusedSettings.isEmpty)
check("a waiting test rides along only with unchanged settings", reboot.contains("TravelCore.keepsPendingTest(mode: mode, minutes: minutes, travel: Travel.stateNow())"))
check("no dashes in the words", ![TravelCore.buttonWords, TravelCore.activatedWords, TravelCore.islandWords].joined().contains { $0 == "\u{2014}" || $0 == "\u{2013}" })

print("travel: \(passed) passed")
