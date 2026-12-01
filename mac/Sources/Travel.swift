// Travel mode on a Mac (PS 1.80 "Altitude", the developer 1 Dec 2026). The rules are TravelCore.swift; the scenes (the plane in the
// middle of the screen, then the island card) are TravelScene.swift; the page's half is web src/views/Travel.tsx
// and src/core/travel.ts. macOS only, every build (the developer's private, the G Squad, Jan's).
//
// Bridge (from PS's own pages only):
//   travel:get                      the state, with the radios and the restart helper read fresh
//   travel:on {vol}                 turn it on (vol: the page's sound volume, 0 to 1)
//   travel:off                      turn it off: Touch ID or the Mac password first (LocalAuthentication)
//   travel:prefs {minutes?, wifi?, bluetooth?}   a longer timer while on asks for the password too
//   travel:radio {which: "wifi"|"bluetooth"}     switch one radio back on (no password)
//   travel:sfx {name, vol}          one of Travel mode's own sounds (TravelCore.tones)
// The state goes to both pages as window.__psTravel({...}) (TravelCore.pageState).
//
// Radios (the one approved exception to "never touch network settings", the developer 1 Dec 2026; nothing else is touched: no VPN,
// no firewall, no routes, no interface binding):
//  - Wi-Fi: CoreWLAN, CWInterface.setPower (documented, public).
//  - Bluetooth: macOS has NO public API to switch Bluetooth power. PS uses IOBluetooth's private
//    IOBluetoothPreferenceSetControllerPowerState (the call the open source blueutil has used for years), looked up at
//    run time with dlsym, so a macOS without it is told plainly ("could not be switched off") and never crashes. Every
//    call is checked afterwards by reading the power state back. Bluetooth needs PS's Bluetooth permission
//    (NSBluetoothAlwaysUsageDescription); macOS asks the first time. Not verified on real hardware by the build agent
//    (the rules forbid switching the developer's radios); see ~/Projects/ps-handover-notes/v180-travel.md.
//  - Every radio call runs off the main thread, after the helper already has its settings.
// Test copies (IS_TEST_COPY): no radio is ever read or switched, no Touch ID sheet (PS_SELFTEST_TOUCHID fakes it as
// TouchLock does), the state lives in memory only, and AutoReboot never talks to the real helper anyway.
import AVFoundation
import Cocoa
import CoreBluetooth
import CoreWLAN
import LocalAuthentication

final class Travel {
  static let shared = Travel()
  /// Sends JavaScript to both pages (main.swift sets it).
  var deliver: ((String) -> Void)?
  /// Puts the Tab list away before a Touch ID or password sheet (it would sit under the list otherwise).
  var beforeAuth: (() -> Void)?
  private let radioQ = DispatchQueue(label: "ps.travel.radios", qos: .userInitiated)
  private var note: String?
  private var radioState = (wifi: "unknown", bluetooth: "unknown")
  private var asking = false
  /// The page's sound volume (0 to 1), from its last message. 0 is silent.
  private var volume = 0.4

  // ---------- the state (this Mac only, never synced: the timer is this Mac's own) ----------
  private static let key = "travel.state"
  private static var testState = TravelState()
  /// What AutoReboot lays over the person's own settings. Cheap, main thread.
  static func stateNow() -> TravelState {
    if IS_TEST_COPY { return testState }
    return TravelCore.decode(UserDefaults.standard.data(forKey: key))
  }
  private func save(_ s: TravelState) {
    if IS_TEST_COPY { Travel.testState = s; return }
    UserDefaults.standard.set(TravelCore.encode(s), forKey: Travel.key)
  }

  func start() {
    let s = Travel.stateNow()
    if s.on { psLog("travel: on since a previous run (\(s.prefs.minutes) min restart, wifi \(s.prefs.wifi), bluetooth \(s.prefs.bluetooth))") }
    readRadios()
  }

  // ---------- the bridge ----------
  func handle(_ type: String, _ msg: [String: Any]) -> Bool {
    guard type.hasPrefix("travel:") else { return false }
    if let v = (msg["vol"] as? NSNumber)?.doubleValue, v.isFinite { volume = min(max(v, 0), 1) }
    switch type {
    case "travel:get": readRadios(); send()
    case "travel:on": change(.turnOn)
    case "travel:off": change(.turnOff)
    case "travel:prefs": change(.prefs(TravelCore.prefs(from: msg, over: Travel.stateNow().prefs)))
    case "travel:radio":
      let wifi = (msg["which"] as? String) == "wifi"
      guard wifi || (msg["which"] as? String) == "bluetooth" else { break }
      save(TravelCore.radioBackOn(Travel.stateNow(), wifi: wifi))
      psLog("travel: \(wifi ? "Wi-Fi" : "Bluetooth") back on, asked in Settings")
      radios(on: true, wifi: wifi, bluetooth: !wifi)
    case "travel:sfx":
      if let n = msg["name"] as? String { play(n) }
    default: break
    }
    return true
  }

  // ---------- a change ----------
  private func change(_ c: TravelChange) {
    let s = Travel.stateNow()
    if TravelCore.needsAuth(s, c) {
      authorize(c == .turnOff ? TravelCore.authReason : TravelCore.authReasonLonger) { [weak self] ok, why in
        guard let self else { return }
        if !ok { psLog("travel: \(c == .turnOff ? "turn off" : "longer timer") not allowed (\(why.prefix(60)))"); self.note = "not-allowed"; self.send(); return }
        self.run(c, authed: true)
      }
      return
    }
    run(c, authed: false)
  }

  private func run(_ c: TravelChange, authed: Bool) {
    guard let r = TravelCore.apply(Travel.stateNow(), c, authed: authed, now: Date().timeIntervalSince1970) else { return }
    note = nil
    for a in r.actions {
      switch a {
      case .save: save(r.state)
      case .pushReboot:
        // First, before any radio call: the helper has its new timer no matter what the radios do.
        AutoReboot.shared.push()
        psLog("travel: \(r.state.on ? "on" : "off"), the restart helper told (\(r.state.on ? "\(r.state.prefs.minutes) min locked" : "own settings back"))")
      case .radiosOff(let w, let b): radios(on: false, wifi: w, bluetooth: b)
      case .radiosOn(let w, let b): radios(on: true, wifi: w, bluetooth: b, restore: true)
      case .sceneOn:
        beforeAuth?()   // the Tab list steps aside so the plane and the island are seen
        TravelScene.shared.activate(volume: soundVolume())
      case .sceneOff: play("travel-off")
      }
    }
    send()
  }

  // ---------- Touch ID or the Mac password ----------
  private func authorize(_ reason: String, _ done: @escaping (Bool, String) -> Void) {
    guard !asking else { return }
    // Never a sheet over 1Password or Signal (it would take focus from them).
    if Protected.front { note = "protected"; send(); return }
    asking = true
    beforeAuth?()
    let finish: (Bool, String) -> Void = { ok, why in DispatchQueue.main.async { self.asking = false; done(ok, why) } }
    if IS_TEST_COPY {
      let mode = ProcessInfo.processInfo.environment["PS_SELFTEST_TOUCHID"] ?? "fail"
      DispatchQueue.global().asyncAfter(deadline: .now() + 0.1) { finish(mode != "fail", mode == "fail" ? "cancelled (fake)" : "") }
      return
    }
    // Its own context, kept alive until the answer (as SleepScreen does).
    let c = LAContext()
    c.localizedCancelTitle = "Not now"
    var e: NSError?
    guard c.canEvaluatePolicy(.deviceOwnerAuthentication, error: &e) else { finish(false, e?.localizedDescription ?? "cannot ask"); return }
    c.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { ok, err in
      withExtendedLifetime(c) { finish(ok, err?.localizedDescription ?? "") }
    }
  }

  // ---------- the radios (off the main thread) ----------
  /// Radio queue only: what the last Travel mode activation in this run found ON and switched off itself (nil before one,
  /// and again once restored). The restore goes by this, on the same serial queue as the activation's own reads, so a
  /// Travel mode off that was decided before those reads ran still never switches on a radio that was off before.
  private var switchedHere: (wifi: Bool, bluetooth: Bool)?

  private func radios(on: Bool, wifi: Bool, bluetooth: Bool, restore: Bool = false) {
    guard !IS_TEST_COPY else { psLog("travel: test copy, radios left alone (\(on ? "on" : "off") wifi \(wifi) bluetooth \(bluetooth))"); return }
    radioQ.async {
      var wifi = wifi, bluetooth = bluetooth
      if restore, let mine = self.switchedHere { wifi = wifi && mine.wifi; bluetooth = bluetooth && mine.bluetooth }
      if restore { self.switchedHere = nil }
      // Switching off (Travel mode coming on): a radio the person had already switched off is read first, so turning
      // Travel mode off later never switches on something it did not switch off (TravelCore.alreadyOff). Bluetooth
      // reads "unknown" until PS is allowed to use it, and then counts as Travel mode's, as before.
      let wasOffW = !on && wifi && TravelRadios.wifiState() == "off"
      let wasOffB = !on && bluetooth && TravelRadios.bluetoothState() == "off"
      if !on { self.switchedHere = (wifi && !wasOffW, bluetooth && !wasOffB) }
      // Written down at once, before the switching below (Bluetooth can take seconds): turning Travel mode off needs
      // Touch ID or the password first, so it can never be decided on the note from before this one.
      if wasOffW || wasOffB {
        DispatchQueue.main.async {
          let s = Travel.stateNow(), n = TravelCore.alreadyOff(s, wifi: wasOffW, bluetooth: wasOffB)
          if n != s { self.save(n); psLog("travel: already off before, left to you later: wifi \(wasOffW), bluetooth \(wasOffB)") }
        }
      }
      var problems: [String] = []
      if wifi, let p = TravelRadios.setWiFi(on) { problems.append(p) }
      if bluetooth, let p = TravelRadios.setBluetooth(on) { problems.append(p) }
      let w = TravelRadios.wifiState(), b = TravelRadios.bluetoothState()
      DispatchQueue.main.async {
        self.radioState = (w, b)
        for p in problems { psLog("travel: \(p)") }
        if !problems.isEmpty { self.note = on ? "radio-on-failed" : "radio-off-failed" }
        psLog("travel: radios now wifi \(w), bluetooth \(b)")
        self.send()
      }
    }
  }
  private func readRadios() {
    guard !IS_TEST_COPY else { return }
    radioQ.async {
      let w = TravelRadios.wifiState(), b = TravelRadios.bluetoothState()
      DispatchQueue.main.async { if (w, b) != self.radioState { self.radioState = (w, b); self.send() } }
    }
  }

  // ---------- to the pages ----------
  func send() {
    let d = TravelCore.pageState(Travel.stateNow(), wifi: radioState.wifi, bluetooth: radioState.bluetooth, helper: AutoReboot.shared.helperState, note: note)
    guard let data = try? JSONSerialization.data(withJSONObject: d), let json = String(data: data, encoding: .utf8) else { return }
    deliver?("window.__psTravel && window.__psTravel(\(json))")
  }

  // ---------- sounds ----------
  private var players: [String: AVAudioPlayerBox] = [:]
  /// The page's volume, silent in Do Not Disturb (sounds) and in a test copy.
  func soundVolume() -> Double { DND.shared.mutes("sounds") ? 0 : volume }
  func play(_ name: String) {
    let v = soundVolume()
    guard v > 0, let tones = TravelCore.tones[name] else { return }
    if IS_TEST_COPY { return }
    let box = players[name] ?? AVAudioPlayerBox(Sfx.wav(tones.map { Sfx.Tone(f: $0.f, to: $0.to, dur: $0.dur, peak: $0.peak, wave: $0.wave, at: $0.at) }))
    players[name] = box
    box.play(volume: v)
  }
}

/// Two players per sound, so a quick repeat overlaps instead of cutting the first.
final class AVAudioPlayerBox {
  private let list: [AVAudioPlayer]
  private var i = 0
  init(_ data: Data) { list = (0..<2).compactMap { _ in let p = try? AVAudioPlayer(data: data); p?.prepareToPlay(); return p } }
  func play(volume: Double) {
    guard !list.isEmpty else { return }
    let p = list[i % list.count]; i += 1
    p.volume = Float(volume); p.currentTime = 0; p.play()
  }
}

/// The radios themselves. Background queue only. Every function answers nil (done) or one plain line (what went wrong).
enum TravelRadios {
  // Wi-Fi: CoreWLAN.
  static func setWiFi(_ on: Bool) -> String? {
    guard let i = CWWiFiClient.shared().interface() else { return on ? nil : "this Mac has no Wi-Fi" }
    do { try i.setPower(on) } catch { return "Wi-Fi could not be switched \(on ? "on" : "off"): \((error as NSError).localizedDescription)" }
    return i.powerOn() == on ? nil : "Wi-Fi did not switch \(on ? "on" : "off")"
  }
  static func wifiState() -> String {
    guard let i = CWWiFiClient.shared().interface() else { return "none" }
    return i.powerOn() ? "on" : "off"
  }

  // Bluetooth: IOBluetooth's private preference call (there is no public one), looked up at run time.
  private typealias SetPower = @convention(c) (Int32) -> Void
  private typealias GetPower = @convention(c) () -> Int32
  private static let lib: UnsafeMutableRawPointer? = dlopen("/System/Library/Frameworks/IOBluetooth.framework/IOBluetooth", RTLD_LAZY)
  private static let setFn: SetPower? = lib.flatMap { dlsym($0, "IOBluetoothPreferenceSetControllerPowerState") }.map { unsafeBitCast($0, to: SetPower.self) }
  private static let getFn: GetPower? = lib.flatMap { dlsym($0, "IOBluetoothPreferenceGetControllerPowerState") }.map { unsafeBitCast($0, to: GetPower.self) }
  /// macOS's answer about PS and Bluetooth, without asking anything.
  static var allowed: CBManagerAuthorization { CBManager.authorization }
  static func setBluetooth(_ on: Bool) -> String? {
    if allowed == .denied || allowed == .restricted { return "Bluetooth: PS is not allowed to use Bluetooth (System Settings, Privacy & Security, Bluetooth)" }
    guard let set = setFn, let get = getFn else { return "Bluetooth: this macOS has no way for apps to switch it \(on ? "on" : "off")" }
    set(on ? 1 : 0)
    // The controller takes a moment: look again for up to 3 s.
    for _ in 0..<15 { if (get() != 0) == on { return nil }; usleep(200_000) }
    return "Bluetooth did not switch \(on ? "on" : "off")"
  }
  static func bluetoothState() -> String {
    // Never read before PS was allowed: reading would make macOS ask, and the page only asks for the state.
    guard allowed == .allowedAlways, let get = getFn else { return "unknown" }
    return get() != 0 ? "on" : "off"
  }
}
