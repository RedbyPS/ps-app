import Carbon
import CoreGraphics
import Darwin

var passed = 0
var failed = 0
func check(_ name: String, _ ok: Bool) {
  print("\(ok ? "ok" : "FAIL") - \(name)")
  if ok { passed += 1 } else { failed += 1 }
}

func setting(_ enabled: Bool, _ parameters: [Int], type: String = "standard") -> [String: Any] {
  ["enabled": enabled, "value": ["type": type, "parameters": parameters]]
}

let fallback = SpotlightShortcut.configured(nil)
check("missing preference uses Command-Space", fallback?.matches(49, .maskCommand) == true)
check("plain Space remains available to Master", fallback?.matches(49, []) == false)
check("Finder search passes as an unrelated chord", fallback?.matches(49, [.maskCommand, .maskAlternate]) == false)
check("Caps Lock does not change the shortcut", fallback?.matches(49, [.maskCommand, .maskAlphaShift]) == true)
check("either side of Command works", fallback?.matches(49, CGEventFlags(rawValue: 0x100010)) == true)
check("disabled Spotlight entry stays disabled", SpotlightShortcut.configured(setting(false, [32, 49, 1048576])) == nil)
check("invalid key code does not reserve unrelated input", SpotlightShortcut.configured(setting(true, [32, 65535, 1048576])) == nil)
check("mouse preference does not become a key chord", SpotlightShortcut.configured(setting(true, [32, 49, 1048576], type: "mouse")) == nil)

let customFlags: CGEventFlags = [.maskCommand, .maskAlternate, .maskControl, .maskShift]
let custom = SpotlightShortcut.configured(setting(true, [0x00A7, kVK_ISO_Section, Int(customFlags.rawValue)]))
check("the configured ISO hardware key code identifies the shortcut", custom?.matches(Int64(kVK_ISO_Section), customFlags) == true)
check("the saved character is not treated as a key code", custom?.matches(0x00A7, customFlags) == false)
check("extra Fn does not match the same chord", custom?.matches(Int64(kVK_ISO_Section), customFlags.union(.maskSecondaryFn)) == false)
check("Carbon conflict uses the same four modifiers", custom?.matchesCarbon(key: kVK_ISO_Section, modifiers: UInt32(cmdKey | optionKey | controlKey | shiftKey)) == true)
check("an unrelated Carbon shortcut stays registered", custom?.matchesCarbon(key: kVK_ISO_Section, modifiers: UInt32(cmdKey | shiftKey)) == false)

let fnFlags: CGEventFlags = [.maskCommand, .maskSecondaryFn]
let fnChord = SpotlightShortcut.configured(setting(true, [65535, kVK_F13, Int(fnFlags.rawValue)]))
check("an explicitly configured Fn chord matches", fnChord?.matches(Int64(kVK_F13), fnFlags) == true)
check("bare Cmd-F13 is a different chord", fnChord?.matchesCarbon(key: kVK_F13, modifiers: UInt32(cmdKey)) == false)
check("NX system-defined event uses the separate tap mask", SpotlightSystem.systemDefined.rawValue == 14)
check("the standard F4 key is unrelated to the fallback shortcut", fallback?.matches(Int64(kVK_F4), []) == false)

var handoff = SpotlightHandoff()
check("no window polling when idle", !handoff.watching && !handoff.yielding)
handoff.watch(at: 0, shortcut: false)
handoff.sample(visible: false, at: 0.1)
check("an unrelated hardware event does not put the list away", handoff.watching && !handoff.yielding)
handoff.sample(visible: false, at: 0.81)
check("speculative checks stop when Spotlight never appears", !handoff.watching && !handoff.yielding)
handoff.watch(at: 1, shortcut: true)
check("a known Spotlight chord yields immediately", handoff.watching && handoff.yielding)
handoff.sample(visible: false, at: 1.1)
check("startup latency does not restore the list early", handoff.yielding)
handoff.sample(visible: false, at: 1.81)
check("a failed or unavailable opening releases the yield", !handoff.watching && !handoff.yielding)
handoff.watch(at: 2, shortcut: false)
handoff.sample(visible: true, at: 2.1)
check("native Spotlight visibility also starts a hardware handoff", handoff.watching && handoff.yielding)
handoff.sample(visible: false, at: 3)
check("a single missing window does not steal focus", handoff.yielding)
handoff.sample(visible: true, at: 3.1)
handoff.sample(visible: false, at: 4)
check("a visible sample resets the dismissal counter", handoff.yielding)
handoff.sample(visible: false, at: 4.1)
check("closing Spotlight restores normal routing", !handoff.watching && !handoff.yielding)
handoff.watch(at: 5, shortcut: false)
handoff.watch(at: 5.79, shortcut: true)
handoff.sample(visible: false, at: 5.9)
check("an actual shortcut gets the full launch window after an earlier hardware event", handoff.yielding)

var remoteHold = RSHold()
func remoteKey(down: Bool, armed: Bool) -> RSHold.Out {
  remoteHold.key(code: remoteHold.code, down: down, repeating: false, modifiers: false, armed: armed, up: false)
}
check("the ordinary remote screen hold is captured", remoteKey(down: true, armed: true).startTimer)
remoteHold.yieldPendingKey()
check("a pending remote screen hold does not open during Spotlight", remoteHold.fire() == nil)
check("an already captured remote hold release does not replay into Spotlight", remoteKey(down: false, armed: false).event == .swallow)
check("a new press of the remote key stays available for Spotlight typing", remoteKey(down: true, armed: false).event == .notMine)

// TabWatch hold routing across the Spotlight handoff and the watchdog (HeldKeys, used by main.swift's tap).
let slash: Int64 = 44, tab: Int64 = 48, space: Int64 = 49, letterA: Int64 = 0

// The / then . chord: / is down (pending), Spotlight opens before / goes up, then closes, then / goes up.
var chord = HeldKeys(state: HeldKeys.yielded(.pending), holdKey: slash)
check("Spotlight over a waiting chord keeps its first key", chord.state == .swallowUp)
check("its repeats stay out of Spotlight", chord.key(down: true, code: slash, repeating: true) == .swallow)
check("Spotlight typing passes meanwhile", chord.key(down: true, code: letterA, repeating: false) == .pass)
// Spotlight closed: normal routing (slashChord's swallowUp case) uses the same rule for the chord key.
check("after Spotlight closes its repeats are still swallowed", chord.key(down: true, code: slash, repeating: true) == .swallow)
check("after Spotlight closes its key up is swallowed", chord.key(down: false, code: slash, repeating: false) == .swallow)
check("close before key up returns the tap to idle", chord.state == .idle)
check("a later Tab press is then free to start a hold", chord.key(down: true, code: tab, repeating: false) == .pass && chord.state == .idle)

// The same chord with / let go while Spotlight is still open.
chord = HeldKeys(state: HeldKeys.yielded(.pending), holdKey: slash)
check("open during hold: repeats swallowed", chord.key(down: true, code: slash, repeating: true) == .swallow)
check("open during hold: key up swallowed", chord.key(down: false, code: slash, repeating: false) == .swallow)
check("open during hold: back to idle", chord.state == .idle)
check("a Right Option hold still waiting never opens under Spotlight", HeldKeys.yielded(.optPending) == .idle)
check("a list already shown keeps its hold under Spotlight", HeldKeys.yielded(.showing) == .showing)

// Tab held shows an unpinned list. The heartbeat is over a second old as Command goes down for Spotlight.
check("the watchdog keeps a hold that already shows the list", HeldKeys.stalled(.showing) == .showing)
check("the watchdog sends a waiting Tab on", HeldKeys.stalled(.pending) == .idle)
check("the watchdog drops a waiting modifier hold", HeldKeys.stalled(.optPending) == .idle)
var stale = HeldKeys(state: HeldKeys.stalled(.showing), holdKey: tab)
check("stale heartbeat: the Spotlight shortcut passes at once", stale.key(down: true, code: space, repeating: false) == .pass)
check("stale heartbeat: unrelated typing passes at once", stale.key(down: true, code: letterA, repeating: false) == .pass)
check("stale heartbeat: held Tab repeats never type", stale.key(down: true, code: tab, repeating: true) == .swallow)
check("stale heartbeat: the shortcut key up passes", stale.key(down: false, code: space, repeating: false) == .pass)
check("stale heartbeat: letting go of Tab queues the release", stale.key(down: false, code: tab, repeating: false) == .released)
check("stale heartbeat: the hold ended", stale.state == .idle)
check("stale heartbeat: a second Tab key up is not Master's", stale.key(down: false, code: tab, repeating: false) == .pass)

// Swallowed add and chord keys keep their key up whichever way keys are routed.
var add = HeldKeys(state: .idle, holdKey: tab, addKey: 18, dotKey: 47)
check("a swallowed add key's repeats stay Master's", add.key(down: true, code: 18, repeating: true) == .swallow)
check("a swallowed add key's key up stays Master's", add.key(down: false, code: 18, repeating: false) == .swallow && add.addKey == nil)
check("the chord's second key up stays Master's", add.key(down: false, code: 47, repeating: false) == .swallow && add.dotKey == nil)
check("each key up is swallowed only once", add.key(down: false, code: 18, repeating: false) == .pass)
var lost = HeldKeys(state: .showing, holdKey: tab)
check("a fresh press of the hold key (its key up was lost) passes", lost.key(down: true, code: tab, repeating: false) == .pass)
var sent = HeldKeys(state: .passUp, holdKey: tab)
check("a Tab already sent on lets its key up pass", sent.key(down: false, code: tab, repeating: false) == .pass && sent.state == .idle)

print("\(passed)/\(passed + failed) passed")
exit(failed == 0 ? 0 : 1)
