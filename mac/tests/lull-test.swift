// Master 1.88 Lullaby, the Mac's half: LullCore.swift's rules, the restart helper's own engine (Helper/RebootCore.swift,
// compiled as shipped) driven with the settings LullEngine gives it, and AlarmOutputLease's Lullaby reads, mutes and
// restores on a fake set of outputs. No real output, power source, assertion, helper or Sentry mode is touched.
import Foundation

var checks = 0, fails = 0
func check(_ name: String, _ ok: Bool) {
  checks += 1
  if !ok { fails += 1; print("FAIL: \(name)") }
}
let H = 3_600_000.0, M = 60_000.0
let T0 = 1_800_000_000_000.0   // a fixed wall clock, ms

func facts(_ now: Double, locked: Bool = false, battery: Bool? = false, mode: String = "active", minutes: Int = 720, engaged: Bool = false,
           left: Double? = nil, travel: Bool = false) -> LullFacts {
  LullFacts(now: now, locked: locked, onBattery: battery, rebootMode: mode, rebootMinutes: minutes, sentryEngaged: engaged,
            helperLeftMin: left, travel: travel)
}
func msg(_ mode: String?, until: Double, ai: Bool = false, sentry: [String: Any]? = nil) -> LullApplyN {
  var d: [String: Any] = ["type": "lull:apply", "alarms": true]
  if let mode {
    d["lull"] = ["v": 1, "mode": mode, "until": iso(until), "ai": ai, "skip": [], "from": "mac"]
    d["wakeAt"] = until
  } else { d["lull"] = NSNull(); d["wakeAt"] = NSNull() }
  if let sentry { d["sentry"] = sentry }
  return LullApplyN.parse(d)
}
func iso(_ ms: Double) -> String {
  let f = ISO8601DateFormatter(); f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  return f.string(from: Date(timeIntervalSince1970: ms / 1000))
}
func lv(_ uid: String, _ v: Float?, _ m: Bool?) -> LullLevel { LullLevel(uid: uid, volume: v, muted: m) }
func full(_ u: String) -> LullRestored { LullRestored(uid: u, volume: true, muted: true) }
func mutes(_ a: [LullAction]) -> [String] { a.compactMap { if case .mute(let u) = $0 { return u }; return nil }.flatMap { $0 } }
func restores(_ a: [LullAction]) -> [LullLevel] { a.compactMap { if case .restore(let l) = $0 { return l }; return nil }.flatMap { $0 } }
func engages(_ a: [LullAction]) -> [(Bool, Double)] { a.compactMap { if case .engage(let l, let s) = $0 { return (l, s) }; return nil } }

// ================= 1. the numbers and rules, the same as core/lullaby.ts =================
check("numbers", LullRules.bufferH == 4 && LullRules.maxRestartH == 72 && LullRules.adjustLeadMin == 30 && LullRules.adjustStepMin == 5
      && LullRules.tooSoonMin == 15 && LullRules.skipMax == 20)
check("durations: 20, 30, 45, 60, 90, then 2 h to 12 h", LullRules.durations == [20, 30, 45, 60, 90, 120, 180, 240, 300, 360, 420, 480, 540, 600, 660, 720])
check("D9: 12 h timer, 10 h sleep: 14 h", LullRules.restartMinutes(720, now: T0, until: T0 + 10 * H) == 840)
check("D9: a timer that already covers it stays", LullRules.restartMinutes(1080, now: T0, until: T0 + 10 * H) == 1080)
check("D9: Off stays Off", LullRules.restartMinutes(0, now: T0, until: T0 + 10 * H) == 0)
check("D9: never past 72 h", LullRules.restartMinutes(720, now: T0, until: T0 + 70 * H) == 4320)
check("D9: whole minutes rounded up", LullRules.restartMinutes(10, now: T0, until: T0 + 30_001) == 4 * 60 + 1)
check("D1: in the window from now, before the wake time", LullRules.inWindow(start: T0, now: T0, until: T0 + H) && !LullRules.inWindow(start: T0 + H, now: T0, until: T0 + H)
      && !LullRules.inWindow(start: T0 - 1, now: T0, until: T0 + H))
check("D2: 30 min before, rounded down to 5 min", LullRules.adjustedWake([T0 + 3 * H + 7 * M], now: T0) == .at(T0 + 2 * H + 35 * M))
check("D2: too soon under 15 min", LullRules.adjustedWake([T0 + 44 * M], now: T0) == .soon && LullRules.adjustedWake([], now: T0) == .none)

// The page's own file, when it is there (PS_LULL_TS): its numbers read from the text, its rules' answers from node.
if let path = ProcessInfo.processInfo.environment["PS_LULL_TS"], let ts = try? String(contentsOfFile: path, encoding: .utf8) {
  for (k, v) in [("BUFFER_H", 4), ("MAX_RESTART_H", 72), ("ADJUST_LEAD_MIN", 30), ("ADJUST_STEP_MIN", 5), ("TOO_SOON_MIN", 15), ("SKIP_MAX", 20)] {
    check("core/lullaby.ts \(k) = \(v)", ts.contains("export const \(k) = \(v);"))
  }
  check("core/lullaby.ts DURATIONS", ts.contains("export const DURATIONS: readonly number[] = [20, 30, 45, 60, 90, ...Array.from({ length: 11 }, (_, i) => (i + 2) * 60)];"))
  if let out = ProcessInfo.processInfo.environment["PS_LULL_TS_OUT"], let d = FileManager.default.contents(atPath: out),
     let rows = (try? JSONSerialization.jsonObject(with: d)) as? [[String: Any]] {
    var same = !rows.isEmpty
    for r in rows {
      let t = (r["t"] as! NSNumber).intValue, now = (r["now"] as! NSNumber).doubleValue, until = (r["until"] as! NSNumber).doubleValue
      if LullRules.restartMinutes(t, now: now, until: until) != (r["restart"] as! NSNumber).intValue { same = false; print("  restartMinutes differs: \(r)") }
      let first = (r["first"] as! NSNumber).doubleValue
      let swift: Any = { switch LullRules.adjustedWake([first], now: now) { case .none: return "none"; case .soon: return "soon"; case .at(let a): return a } }()
      if "\(swift)" != "\(r["adjusted"]!)" && !((swift as? Double).map { $0 == (r["adjusted"] as? NSNumber)?.doubleValue } ?? false) { same = false; print("  adjustedWake differs: \(r) swift \(swift)") }
    }
    check("restartMinutes and adjustedWake give the page's answers (\(rows.count) cases from node)", same)
  } else { print("  (node answers not given: skipped)") }
} else { print("  (PS_LULL_TS not set: the page's file was not compared)") }

// ================= 2. lull:apply =================
do {
  let q = msg("quiet", until: T0 + 8 * H)
  check("apply: a quiet sleep", q.lull == LullApplyN.Lull(mode: "quiet", until: T0 + 8 * H, ai: false) && q.sentry == nil)
  let n = msg("night", until: T0 + 8 * H, ai: true, sentry: ["lowStop": true, "lowPct": 10, "lid": false, "restartH": 12])
  check("apply: Night light, AI Yes, the person's Sentry settings", n.lull?.mode == "night" && n.lull?.ai == true && n.sentry == LullApplyN.Sentry(lid: false, restartH: 12, lowStop: true, lowPct: 10))
  check("apply: restartH not offered keeps 18 h", LullApplyN.parse(["lull": ["v": 1, "mode": "quiet", "until": iso(T0)], "wakeAt": T0, "sentry": ["restartH": 5]]).sentry?.restartH == 18)
  check("apply: null is no sleep", msg(nil, until: 0).lull == nil)
  check("apply: no wakeAt reads until", LullApplyN.parse(["lull": ["v": 1, "mode": "quiet", "until": iso(T0 + H)]]).lull?.until == T0 + H)
  check("apply: wakeAt wins over until", LullApplyN.parse(["lull": ["v": 1, "mode": "quiet", "until": iso(T0 + H)], "wakeAt": T0 + 2 * H]).lull?.until == T0 + 2 * H)
  check("apply: anything else is no sleep", LullApplyN.parse(["lull": ["v": 2, "mode": "quiet", "until": iso(T0)]]).lull == nil
        && LullApplyN.parse(["lull": ["v": 1, "mode": "loud", "until": iso(T0)]]).lull == nil && LullApplyN.parse(["lull": ["v": 1, "mode": "quiet", "until": "soon"]]).lull == nil
        && LullApplyN.parse(["lull": "x"]).lull == nil)
}

// ================= 3. the silence (D4, D10) =================
do {
  let e = LullEngine(state: LullState())
  let U = T0 + 8 * H
  var a = e.apply(msg("quiet", until: U), facts(T0))
  check("no audio is read before a sleep is known", !LullEngine(state: LullState()).needsAudio(T0))
  check("a sleep: Master alerts quiet", a.contains(.alerts(true)) && a.first == .save)
  check("the outputs need reading while muted", e.needsAudio(T0))
  let before = [lv("A", 0.5, false), lv("B", 0.3, true), lv("C", nil, nil)]
  a = e.audio(before, now: T0)
  check("levels kept (saved) BEFORE the mute", a == [.save, .mute(["A", "B"])] && e.state.kept == [lv("A", 0.5, false), lv("B", 0.3, true)])
  check("an output with no volume and no mute is left alone", !mutes(a).contains("C"))
  _ = e.didMute(["A", "B"])
  check("muting shows", e.muting && e.state.muted == ["A", "B"])
  // The person unmutes A and turns it up during the sleep: Master leaves it (once per sleep), the kept level stays.
  a = e.audio([lv("A", 0.9, false), lv("B", 0.3, true)], now: T0 + H)
  check("the person's own change during the sleep wins until the end", a.isEmpty && e.state.kept.first == lv("A", 0.5, false))
  // AirPods come: kept and muted too.
  a = e.audio([lv("A", 0.9, false), lv("B", 0.3, true), lv("P", 0.6, false)], now: T0 + 2 * H)
  check("an output that comes during the sleep is kept and muted", a == [.save, .mute(["P"])])
  _ = e.didMute(["P"])
  // The page sends the same sleep each minute: nothing new.
  a = e.apply(msg("quiet", until: U), facts(T0 + 3 * H))
  check("the same sleep again changes nothing", a.isEmpty && e.audio([lv("A", 0, true), lv("B", 0, true), lv("P", 0, true)], now: T0 + 3 * H).isEmpty)
  // A crash: the state comes back from its bytes; nothing is read again as "before".
  let e2 = LullEngine(state: LullState.decode(e.state.encode()))
  check("relaunch: the kept levels and muted outputs come back exactly", e2.state == e.state)
  a = e2.step(facts(T0 + 3 * H))
  check("relaunch with no message yet (unknown is not null): still quiet, nothing restored", a.contains(.alerts(true)) && restores(e2.audio([lv("A", 0, true), lv("B", 0, true), lv("P", 0, true)], now: T0 + 3 * H)).isEmpty)
  // The wake time by itself (no page): every kept level back; P has gone (headphones off).
  a = e2.audio([lv("A", 0.2, true), lv("B", 0, true)], now: U)
  check("at the wake time by itself: the levels from before go back exactly", restores(a) == [lv("A", 0.5, false), lv("B", 0.3, true)] && e2.state.muted.isEmpty)
  _ = e2.didRestore([full("A"), full("B")])
  check("a gone output waits for its return", e2.state.kept == [lv("P", 0.6, false)] && e2.needsAudio(U + H))
  a = e2.audio([lv("A", 0.2, true), lv("P", 0, true)], now: U + 2 * H)
  check("it is put back when it comes back", restores(a) == [lv("P", 0.6, false)])
  _ = e2.didRestore([full("P")])
  check("then nothing is left to read", !e2.needsAudio(U + 2 * H) && e2.state.kept.isEmpty)
  // Gate 2 finding 11: a late reconnect. 12 h after the wake time the level is no longer given up: it waits (no 30 s
  // tick, the device list and the next look instead), across a restart, and goes back when the output comes back.
  let e3 = LullEngine(state: LullState(mode: "quiet", until: U, closed: true, kept: [lv("X", 0.4, false)]))
  check("late: within 12 h the tick keeps looking", e3.ticks(U + 11 * H))
  a = e3.audio([], now: U + 12 * H + 1)
  check("late: 12 h after the wake time it is still kept (before: given up)", e3.state.kept == [lv("X", 0.4, false)] && a.isEmpty)
  check("late: no tick any more, but every look still reads", !e3.ticks(U + 12 * H + 1) && e3.busy(U + 12 * H + 1) && e3.needsAudio(U + 12 * H + 1))
  let e4 = LullEngine(state: LullState.decode(e3.state.encode()))
  a = e4.audio([lv("X", 0, true)], now: U + 40 * H)
  check("late: after a relaunch, back 40 h later when it reconnects", restores(a) == [lv("X", 0.4, false)])
  _ = e4.didRestore([full("X")])
  check("late: then nothing is kept", e4.state.kept.isEmpty && !e4.busy(U + 40 * H))
}
do {
  // Gate 2 finding 11: a one off refusal. Each property is let go only once it is confirmed back.
  let U = T0 + 8 * H
  let e = LullEngine(state: LullState())
  _ = e.apply(msg("quiet", until: U), facts(T0)); _ = e.audio([lv("A", 0.4, false), lv("B", 0.7, nil)], now: T0); _ = e.didMute(["A", "B"])
  var a = e.audio([lv("A", 0.4, true), lv("B", 0, nil)], now: U)
  check("refusal: both asked back", restores(a) == [lv("A", 0.4, false), lv("B", 0.7, nil)])
  a = e.didRestore([LullRestored(uid: "A", volume: true, muted: false), LullRestored(uid: "B", volume: false, muted: true)])
  check("refusal: only what was confirmed is let go, the rest saved", a == [.save] && e.state.kept == [lv("A", nil, false), lv("B", 0.7, nil)])
  let r = LullEngine(state: LullState.decode(e.state.encode()))
  a = r.audio([lv("A", 0.4, true), lv("B", 0, nil)], now: U + M)
  check("refusal: kept across a restart and asked again, only what is still to do", restores(a) == [lv("A", nil, false), lv("B", 0.7, nil)])
  _ = r.didRestore([full("A"), full("B")])
  check("refusal: confirmed the second time: nothing kept", r.state.kept.isEmpty)
  check("refusal: a restore of an output that is not there lets nothing go", e.didRestore([]).isEmpty && e.state.kept.count == 2)
}
do {
  // Null from the page before the wake time (Wake up pressed, or ended on the phone): back at once.
  let e = LullEngine(state: LullState())
  let U = T0 + 8 * H
  _ = e.apply(msg("night", until: U), facts(T0)); _ = e.audio([lv("A", 0.4, false)], now: T0); _ = e.didMute(["A"])
  let a = e.apply(msg(nil, until: 0), facts(T0 + H))
  check("null: alerts back", a.contains(.alerts(false)))
  check("null: the level from before at once", restores(e.audio([lv("A", 0, true)], now: T0 + H)) == [lv("A", 0.4, false)])
  // A crash between keeping and muting: the next look mutes without reading again.
  let c = LullEngine(state: LullState(mode: "quiet", until: U, closed: false, kept: [lv("A", 0.4, false)]))
  check("crash after keeping, before muting: muted, the kept level is not taken again", c.audio([lv("A", 0.4, false)], now: T0) == [.mute(["A"])] && c.state.kept == [lv("A", 0.4, false)])
  // The wake time moved later during the sleep: same sleep, nothing taken again.
  let m = LullEngine(state: LullState())
  _ = m.apply(msg("quiet", until: U), facts(T0)); _ = m.audio([lv("A", 0.4, false)], now: T0); _ = m.didMute(["A"])
  _ = m.apply(msg("quiet", until: U + H), facts(T0 + H))
  check("a later wake time keeps the level from before", m.audio([lv("A", 0, true)], now: T0 + H).isEmpty && m.state.kept == [lv("A", 0.4, false)])
  // Already muted before the sleep: it stays muted after.
  let k = LullEngine(state: LullState())
  _ = k.apply(msg("quiet", until: U), facts(T0)); _ = k.audio([lv("A", 0.4, true)], now: T0); _ = k.didMute(["A"])
  check("muted before, muted after", restores(k.audio([lv("A", 0.4, true)], now: U)) == [lv("A", 0.4, true)])
}
do {
  // Night light: Master alerts stay quiet 4 h past the wake time (the page's lullOpen), the outputs come back at the wake time.
  let e = LullEngine(state: LullState())
  let U = T0 + 8 * H
  _ = e.apply(msg("night", until: U), facts(T0))
  check("Night light: open until 4 h after the wake time, muted until the wake time", e.open(U + 3 * H) && !e.open(U + 4 * H) && e.hush(U - 1) && !e.hush(U))
  let q = LullEngine(state: LullState())
  _ = q.apply(msg("quiet", until: U), facts(T0))
  check("quiet: over at the wake time", q.open(U - 1) && !q.open(U))
  let a = q.step(facts(U))
  check("quiet: alerts back at the wake time by itself", a.contains(.alerts(false)))
}

// ================= 3b. Coordinator ruling (Gate 2 Astra 9, Fable 4): the deadlines, the page's numbers =================
do {
  let U = T0 + 8 * H
  let n = LullEngine(state: LullState())
  var a = n.apply(msg("night", until: U), facts(T0))
  check("Night light: meeting reminders and other alerts quiet from the start", a.contains(.alerts(true)) && a.contains(.meetings(true)))
  a = n.step(facts(U - M))
  check("Night light: still both before the wake time", !a.contains(.meetings(false)) && !a.contains(.alerts(false)))
  a = n.step(facts(U))
  check("Night light nobody woke from: meeting reminders back at the wake time (before: 4 h later)", a.contains(.meetings(false)) && !a.contains(.alerts(false))
        && !n.meetQuiet(U) && n.open(U))
  a = n.step(facts(U + 4 * H - M))
  check("Night light: every other Master alert still quiet until the wake time plus 4 h", !a.contains(.alerts(false)) && n.open(U + 4 * H - M))
  a = n.step(facts(U + 4 * H))
  check("Night light: the other alerts back at the wake time plus 4 h", a.contains(.alerts(false)))
  let q = LullEngine(state: LullState())
  _ = q.apply(msg("quiet", until: U), facts(T0))
  a = q.step(facts(U))
  check("quiet: everything back at the wake time", a.contains(.alerts(false)) && a.contains(.meetings(false)))
  let w = LullEngine(state: LullState())
  _ = w.apply(msg("night", until: U), facts(T0))
  a = w.apply(msg(nil, until: 0), facts(T0 + H))
  check("Wake up before the wake time: everything back at once", a.contains(.alerts(false)) && a.contains(.meetings(false)))
  check("the Mac's sound back at the wake time (the hush)", !n.hush(U) && n.hush(U - 1))
}
do {
  // The wiring of the ruling (source): DND's meetings kind and the meeting reminder's own sound follow the meetings switch.
  let dir = ProcessInfo.processInfo.environment["PS_MAC_DIR"] ?? "."
  func src(_ f: String) -> String { (try? String(contentsOfFile: dir + "/Sources/" + f, encoding: .utf8)) ?? "" }
  let dnd = src("DND.swift"), rem = src("MeetingReminders.swift"), sys = src("LullSystem.swift")
  check("ruling wiring: DND mutes meetings on the meetings switch, sounds on the alerts one",
        dnd.contains(#"(kind == "sounds" && (sleepQuiet || lullQuiet)) || (kind == "meetings" && lullMeetQuiet)"#)
        && dnd.contains("return sleepQuiet || lullMeetQuiet || (activeLocked && mute[\"sounds\"] == true)"))
  check("ruling wiring: the meeting reminder's sound follows the meetings deadline", rem.contains("!plan.soundHeld(at: now) && !DND.shared.mutesMeetingSound")
        && !rem.contains("!plan.soundHeld(at: now) && !DND.shared.mutes(\"sounds\")"))
  check("ruling wiring: LullSystem sets the meetings switch", sys.contains("case .meetings(let on):") && sys.contains("DND.shared.setLullMeetQuiet(on)"))
}

// ================= 4. the restart timer, the rules (D9) =================
do {
  let U = T0 + 10 * H
  var e = LullEngine(state: LullState())
  var a = e.apply(msg("quiet", until: U), facts(T0, minutes: 720))
  check("Active 12 h, 10 h sleep: the helper gets 14 h", a.contains(.pushReboot) && e.rebootMinutes(mode: "active", minutes: 720) == 840)
  check("the person's own setting is not written: only laid over", e.state.ext == 840)
  a = e.apply(msg("quiet", until: U), facts(T0 + M, minutes: 720))
  check("the same sleep each minute: nothing sent again", !a.contains(.pushReboot) && e.rebootMinutes(mode: "active", minutes: 720) == 840)
  check("Watch only and Off are never stretched", e.rebootMinutes(mode: "watch", minutes: 720) == 720 && e.rebootMinutes(mode: "off", minutes: 720) == 720)
  check("a longer own timer chosen during the sleep wins", e.rebootMinutes(mode: "active", minutes: 1440) == 1440)
  a = e.apply(msg(nil, until: 0), facts(T0 + 9 * H, locked: true, minutes: 720))
  check("sleep over while locked: the longer deadline stays", !a.contains(.pushReboot) && e.state.extEnding && e.rebootMinutes(mode: "active", minutes: 720) == 840)
  a = e.step(facts(T0 + 9 * H + M, locked: true, minutes: 720))
  check("still locked: still the longer one", !a.contains(.pushReboot))
  a = e.step(facts(T0 + 11 * H, locked: false, minutes: 720))
  check("the next unlock: the person's own timer back", a.contains(.pushReboot) && e.rebootMinutes(mode: "active", minutes: 720) == 720 && e.state.ext == nil)
  e = LullEngine(state: LullState())
  a = e.apply(msg("quiet", until: T0 + 8 * H), facts(T0, minutes: 1080))
  check("18 h already covers 8 h + 4 h: nothing changes", !a.contains(.pushReboot) && e.state.ext == nil)
  e = LullEngine(state: LullState())
  _ = e.apply(msg("quiet", until: T0 + 70 * H), facts(T0, minutes: 720))
  check("72 h at most", e.rebootMinutes(mode: "active", minutes: 720) == 4320)
  e = LullEngine(state: LullState())
  a = e.apply(msg("quiet", until: U), facts(T0, mode: "watch"))
  check("Watch only: nothing sent", !a.contains(.pushReboot) && e.state.ext == nil)
  e = LullEngine(state: LullState())
  _ = e.apply(msg("quiet", until: U), facts(T0))
  a = e.step(facts(U + 4 * H, locked: true))
  check("sleep plus 4 h over by itself while locked: waits for the unlock", !a.contains(.pushReboot) && e.state.extEnding)
  e = LullEngine(state: LullState())
  _ = e.apply(msg("quiet", until: U), facts(T0, locked: true))
  a = e.apply(msg("quiet", until: T0 + 2 * H), facts(T0 + H, locked: true))
  check("an earlier wake time while locked never brings the deadline nearer", !a.contains(.pushReboot) && e.state.ext == 840)
  a = e.step(facts(T0 + H + M, locked: false))
  check("at the unlock it may shrink to what the sleep needs", a.contains(.pushReboot) && e.rebootMinutes(mode: "active", minutes: 720) == 720)
  let back = LullEngine(state: LullState.decode(LullEngine(state: LullState(mode: "quiet", until: U, closed: false, ext: 840, extFor: U)).state.encode()))
  check("relaunch: the longer timer is still laid over (no restore on launch)", back.rebootMinutes(mode: "active", minutes: 720) == 840 && !back.step(facts(T0 + H, locked: true)).contains(.pushReboot))
  check("a damaged saved state is dropped", LullState.decode(Data("{\"v\":1,\"until\":0,\"ext\":99999,\"closed\":true,\"ai\":false,\"kept\":[],\"muted\":[],\"extFor\":0,\"extEnding\":false,\"sentryFor\":0}".utf8)) == LullState()
        && LullState.decode(Data("junk".utf8)) == LullState())
  check("status words", LullEngine.restartWord(mode: "off", helperOK: true, minutes: 720, sent: 720) == "off"
        && LullEngine.restartWord(mode: "active", helperOK: false, minutes: 720, sent: 840) == "helper"
        && LullEngine.restartWord(mode: "active", helperOK: true, minutes: 720, sent: 840) == "extended"
        && LullEngine.restartWord(mode: "active", helperOK: true, minutes: 720, sent: 720) == "fine"
        && LullEngine.restartWord(mode: "watch", helperOK: false, minutes: 720, sent: 720) == "fine")
  let f = LullRestartFacts.make(gap: nil, mode: "active", minutes: 720, now: T0, until: U)
  check("facts: helper fine, 14 h", f.canHold && f.gap == nil && f.restart == "extended" && f.minutes == 840)
  for g in ["notSetUp", "needsOk", "notAnswering", "missing"] {
    let x = LullRestartFacts.make(gap: g, mode: "active", minutes: 720, now: T0, until: U)
    check("facts: \(g) cannot hold", !x.canHold && x.gap == g && x.restart == "helper")
  }
  check("facts: an older helper still holds it", LullRestartFacts.make(gap: "older", mode: "active", minutes: 720, now: T0, until: U).canHold)
  check("facts: Off", LullRestartFacts.make(gap: nil, mode: "off", minutes: 720, now: T0, until: U) == LullRestartFacts(canHold: true, gap: nil, restart: "off", minutes: nil))
  check("facts: Travel mode wins, nothing stretched", LullRestartFacts.make(gap: nil, mode: "active", minutes: 720, now: T0, until: U, travel: true).minutes == nil)
}

// ================= 4b. Gate 2 finding 1: an older lock period's countdown, the helper's own deadline =================
do {
  // Round 2 finding 1: what the helper keeps is never under T (Master may be gone at the next unlock and lock): T + 1.
  check("renew: 12 h, 1 h left, a 2 h sleep: the countdown again, T + 1 (never under T)", LullRules.renewMinutes(720, left: 60, now: T0, until: T0 + 2 * H, travel: false) == 721)
  check("renew: a countdown that covers the sleep plus 4 h stays", LullRules.renewMinutes(720, left: 361, now: T0, until: T0 + 2 * H, travel: false) == nil)
  check("renew: not counting (unlocked, Before First Unlock, restarted in this boot): nothing", LullRules.renewMinutes(720, left: nil, now: T0, until: T0 + 2 * H, travel: false) == nil)
  check("renew: Travel mode keeps its timer", LullRules.renewMinutes(720, left: 60, now: T0, until: T0 + 2 * H, travel: true) == nil)
  check("renew: Off stays Off", LullRules.renewMinutes(0, left: 60, now: T0, until: T0 + 2 * H, travel: false) == nil)
  check("renew: exactly T needed is still a change the helper sees; at the 72 h most T itself (the countdown started again)",
        LullRules.renewMinutes(360, left: 30, now: T0, until: T0 + 2 * H, travel: false) == 361
        && LullRules.renewMinutes(4320, left: 30, now: T0, until: T0 + 68 * H, travel: false) == 4320)
  check("renew: a few minutes needed still gets T + 1", LullRules.renewMinutes(720, left: 1, now: T0, until: T0 - 4 * H + 3 * M, travel: false) == 721)
  let U = T0 + 2 * H
  var e = LullEngine(state: LullState())
  var a = e.apply(msg("quiet", until: U), facts(T0, locked: true, left: 60))
  check("engine: locked 11 h of 12, a 2 h sleep: the helper gets T + 1 from now", a.contains(.pushReboot) && e.rebootMinutes(mode: "active", minutes: 720) == 721
        && e.state.ext == 721 && e.state.extOwn == 720 && e.renewed)
  check("engine: the status says extended", LullEngine.restartWord(mode: "active", helperOK: true, minutes: 720, sent: 721) == "extended"
        && LullEngine.restartWord(mode: "active", helperOK: true, minutes: 4320, sent: 4320, renewed: true) == "extended")
  a = e.step(facts(T0 + M, locked: true, left: 720))
  check("engine: once, not again each look", !a.contains(.pushReboot) && !a.contains(.renewReboot) && e.rebootMinutes(mode: "active", minutes: 720) == 721)
  check("engine: Watch only never gets it", e.rebootMinutes(mode: "watch", minutes: 720) == 720)
  a = e.step(facts(T0 + H, locked: false))
  check("engine: an unlock brings the own 12 h back (it covers the rest)", a.contains(.pushReboot) && e.rebootMinutes(mode: "active", minutes: 720) == 720 && e.state.ext == nil && e.state.extOwn == nil)
  e = LullEngine(state: LullState())
  a = e.apply(msg("quiet", until: U), facts(T0, locked: true, left: 60, travel: true))
  check("engine: Travel mode on: nothing laid over", !a.contains(.pushReboot) && e.state.ext == nil)
  e = LullEngine(state: LullState())
  a = e.apply(msg("quiet", until: U), facts(T0, locked: false, left: 60))
  check("engine: unlocked: the helper counts afresh anyway, nothing laid over", !a.contains(.pushReboot) && e.state.ext == nil)
  e = LullEngine(state: LullState())
  a = e.apply(msg("quiet", until: U), facts(T0, locked: true, mode: "watch", left: 60))
  check("engine: Watch only: nothing laid over", !a.contains(.pushReboot) && e.state.ext == nil)
  e = LullEngine(state: LullState())
  _ = e.apply(msg("quiet", until: U), facts(T0, locked: true, left: 60))
  a = e.apply(msg(nil, until: 0), facts(U, locked: true, left: 240))
  check("engine: the sleep over while locked: the renewal holds to its end (wake plus 4 h)", !a.contains(.pushReboot) && e.state.extEnding && e.rebootMinutes(mode: "active", minutes: 720) == 721)
  let back = LullEngine(state: LullState.decode(e.state.encode()))
  check("engine: a relaunch keeps the renewal", back.rebootMinutes(mode: "active", minutes: 720) == 721)
  // Round 2 finding 1: a state saved by the earlier stage build (a renewal under T) is never sent as it is.
  let stage = LullEngine(state: LullState.decode(Data("{\"v\":1,\"mode\":\"quiet\",\"until\":\(U),\"closed\":false,\"ai\":false,\"kept\":[],\"muted\":[],\"ext\":360,\"extOwn\":720,\"extFor\":\(U),\"extEnding\":false,\"extHeld\":false,\"sentryFor\":0}".utf8)))
  check("engine: a stage state with a renewal under T gives the helper T", stage.state.ext == 360 && stage.rebootMinutes(mode: "active", minutes: 720) == 720)
  // At the 72 h most T + 1 is not allowed: the same settings, the countdown started again (renewReboot), once.
  e = LullEngine(state: LullState())
  a = e.apply(msg("quiet", until: U), facts(T0, locked: true, minutes: 4320, left: 60))
  check("engine: 72 h, an old lock, a sleep: the countdown starts again, the settings stay 72 h", a.contains(.renewReboot) && !a.contains(.pushReboot)
        && e.rebootMinutes(mode: "active", minutes: 4320) == 4320 && e.state.ext == nil && e.renewed)
  a = e.step(facts(T0 + M, locked: true, minutes: 4320, left: 60))
  check("engine: a helper that has not taken it yet is not asked again within 5 minutes", !a.contains(.renewReboot))
  a = e.step(facts(T0 + 6 * M, locked: true, minutes: 4320, left: 4319))
  check("engine: once it has, never again", !a.contains(.renewReboot))
  a = e.step(facts(T0 + 7 * M, locked: false, minutes: 4320))
  check("engine: an unlock changes nothing at the 72 h most", !a.contains(.pushReboot) && !a.contains(.renewReboot) && !e.renewed)
  check("engine: a 1.88 state saved before this fix still reads", LullState.decode(Data("{\"v\":1,\"until\":0,\"closed\":true,\"ai\":false,\"kept\":[],\"muted\":[],\"extFor\":0,\"extEnding\":false,\"extHeld\":false,\"sentryFor\":0}".utf8)) == LullState())
}

// ================= 5. the restart timer, the helper's own engine (no restart sooner than the person's own, never BFU) =====
// Continuous seconds since boot (the helper's clock) start at 2 h; Master's wall ms follow them unless a clock change says not.
struct Sim {
  let own: Int                       // the person's own minutes (Active)
  var helper: RebootEngine
  var base: RebootEngine             // the same Mac with no Lullaby at all
  var lull = LullEngine(state: LullState())
  var t = 7200.0                     // helper continuous seconds
  var skew = 0.0                     // ms: a wall clock change
  var locked = false
  var restartAt: Double?, baseAt: Double?
  var unlockedRestart = false
  init(own: Int, boot: String = "boot-1") {
    self.own = own
    var log: [RebootAction] = []
    helper = RebootEngine(config: RebootConfig(mode: .active, minutes: own), loaded: nil, boot: boot, now: 7200, wall: 7200, session: .unlocked, log: &log)
    base = RebootEngine(config: RebootConfig(mode: .active, minutes: own), loaded: nil, boot: boot, now: 7200, wall: 7200, session: .unlocked, log: &log)
    _ = helper.step(.start, session: .unlocked, now: 7200, wall: 7200); _ = base.step(.start, session: .unlocked, now: 7200, wall: 7200)
  }
  var wallMs: Double { T0 + (t - 7200) * 1000 + skew }
  var session: ConsoleSession { locked ? .locked : .unlocked }
  /// What AutoReboot.push does: the effective settings, the same ones again change nothing in the helper.
  mutating func push() {
    let eff = lull.rebootMinutes(mode: "active", minutes: own)
    _ = helper.setConfig(RebootConfig(mode: .active, minutes: eff), now: t, wall: t, session: session)
  }
  /// What AutoReboot.renewCountdown does (round 2 finding 1): one minute less and the settings again, in that order.
  mutating func renew() {
    let eff = lull.rebootMinutes(mode: "active", minutes: own)
    _ = helper.setConfig(RebootConfig(mode: .active, minutes: eff - 1), now: t, wall: t, session: session)
    push()
  }
  mutating func run(_ acts: [LullAction]) { if acts.contains(.pushReboot) { push() }; if acts.contains(.renewReboot) { renew() } }
  /// What AutoReboot.helperLeftMin reads from the helper's status: its deadline while it counts toward a restart.
  var left: Double? { helper.counting && helper.mode == .active && locked ? (helper.deadline - t) / 60 : nil }
  mutating func page(_ m: LullApplyN) { run(lull.apply(m, facts(wallMs, locked: locked, minutes: own, left: left))) }
  mutating func look() { run(lull.step(facts(wallMs, locked: locked, minutes: own, left: left))) }
  /// `ps` false: Master is not running (quit, or not started again yet), so it never hears this lock or unlock.
  mutating func set(locked l: Bool, ps: Bool = true) {
    locked = l
    note(helper.step(.tick, session: session, now: t, wall: t), base.step(.tick, session: session, now: t, wall: t))
    if ps { look() }   // Master hears the lock or unlock
  }
  mutating func note(_ a: [RebootAction], _ b: [RebootAction]) {
    if restartAt == nil, a.contains(where: { if case .restart = $0 { return true }; return false }) { restartAt = t; if !locked { unlockedRestart = true } }
    if baseAt == nil, b.contains(where: { if case .restart = $0 { return true }; return false }) { baseAt = t }
  }
  /// Minutes pass, a tick each minute in the helper, a look each minute in Master (the page's minute or LullSystem's tick).
  mutating func pass(_ minutes: Int, ps: Bool = true) {
    for _ in 0..<minutes {
      t += 60
      note(helper.step(.tick, session: session, now: t, wall: t), base.step(.tick, session: session, now: t, wall: t))
      if ps { look() }
    }
  }
  /// Master crashes and starts again: the state from its bytes, the alerts and power decided again from scratch.
  mutating func crash() { lull = LullEngine(state: LullState.decode(lull.state.encode())); look() }
  /// rebootd is killed and launchd starts it again (same boot): its saved state and config.
  mutating func helperRestart() {
    var log: [RebootAction] = []
    helper = RebootEngine(config: helper.config, loaded: helper.state, boot: helper.state.boot, now: t, wall: t, session: session, log: &log)
    note(helper.step(.start, session: session, now: t, wall: t), [])
  }
  /// The restart is never sooner than the same Mac with the person's own setting, and never while unlocked.
  func fair() -> Bool { !unlockedRestart && (baseAt.map { b in restartAt.map { $0 >= b } ?? true } ?? true) }
}
do {
  // 12 h timer, a 10 h sleep pressed unlocked, then locked all night and never unlocked.
  var s = Sim(own: 720)
  s.page(msg("quiet", until: s.wallMs + 10 * H))
  s.set(locked: true)
  s.pass(10 * 60)
  s.page(msg(nil, until: 0))   // the quiet sleep ends at its wake time (the page's null) while locked
  s.pass(5 * 60)
  check("helper: locked all night, the restart comes at 14 h, not 12 h", s.restartAt.map { abs($0 - (7200 + 60 + 14 * 3600)) <= 120 } == true && s.baseAt.map { abs($0 - (7200 + 60 + 12 * 3600)) <= 120 } == true)
  check("helper: never sooner than the person's own", s.fair())
}
do {
  // The sleep ends while locked, the person unlocks later: the own 12 h starts at that unlock (as it would anyway).
  var s = Sim(own: 720)
  s.page(msg("night", until: s.wallMs + 8 * H))
  s.set(locked: true)
  s.pass(8 * 60)
  s.page(msg(nil, until: 0))
  s.pass(60)
  s.set(locked: false)
  check("helper: the unlock brings the own 12 h back", s.helper.config.minutes == 720)
  s.pass(5); s.set(locked: true); s.pass(13 * 60)
  check("helper: then 12 h after that unlock, the same as with no Lullaby", s.restartAt != nil && s.restartAt == s.baseAt && s.fair())
}
do {
  // Master crashes twice and the helper restarts mid sleep: the longer deadline holds.
  var s = Sim(own: 720)
  s.page(msg("quiet", until: s.wallMs + 10 * H))
  s.set(locked: true)
  s.pass(3 * 60); s.crash()
  s.pass(2 * 60, ps: false)   // Master gone a while
  s.crash(); s.helperRestart()
  s.pass(4 * 60); s.helperRestart(); s.pass(8 * 60)
  check("helper: Master crashes and a helper restart never bring it sooner", s.fair() && (s.restartAt ?? 0) >= 7200 + 14 * 3600)
}
do {
  // The clock jumps 12 h ahead while locked: Master thinks the sleep is over, the helper counts continuous time.
  var s = Sim(own: 720)
  s.page(msg("quiet", until: s.wallMs + 10 * H))
  s.set(locked: true)
  s.pass(60); s.skew = 12 * H; s.pass(60); s.skew = -6 * H; s.pass(16 * 60)
  // A clock put back 6 h makes Master see 18 h still to cover: the timer only ever grows while locked (later, never sooner).
  check("helper: clock changes never bring it sooner", s.fair() && (s.restartAt.map { $0 >= 7200 + 14 * 3600 - 60 } ?? true))
  s.pass(30 * 60)
  check("helper: and the restart still comes (never held off for good)", s.restartAt != nil && s.restartAt! <= 7200 + 72 * 3600 + 120)
}
do {
  // Started from the phone while this Mac had been locked for 2 h already.
  var s = Sim(own: 720)
  s.set(locked: true); s.pass(120)
  s.page(msg("quiet", until: s.wallMs + 10 * H))
  s.pass(20 * 60)
  check("helper: a sleep started while locked only moves it later", s.fair() && s.restartAt != nil && s.baseAt != nil && s.restartAt! > s.baseAt!)
}
do {
  // Gate 2 finding 1, the reviewer's case: a 12 h setting, the Mac locked 11 h ago, a 2 h quiet sleep started on another
  // device. Before: the helper restarted 60 minutes into the sleep. Now: not before the wake time plus 4 h.
  var s = Sim(own: 720)
  s.set(locked: true); s.pass(11 * 60)
  let start = s.t
  s.page(msg("quiet", until: s.wallMs + 2 * H))
  s.pass(2 * 60)
  s.page(msg(nil, until: 0))   // the quiet sleep ends at its wake time while locked
  s.pass(11 * 60)
  check("helper: 12 h, 11 h old lock, 2 h sleep: no restart inside the sleep plus 4 h", s.restartAt.map { $0 >= start + 6 * 3600 - 60 } ?? false)
  // Round 2 finding 1: the countdown started again keeps the person's own 12 h (plus the minute that makes it a change).
  check("helper: and it still comes, the own setting after the sleep started", s.restartAt.map { $0 <= start + 721 * 60 + 180 } ?? false)
  check("helper: never sooner than the person's own", s.fair())
}
do {
  // The same with a Postpone from the phone: the helper's own deadline (1 h + 1 h) still ends inside the sleep plus 4 h.
  var s = Sim(own: 720)
  s.set(locked: true); s.pass(11 * 60)
  _ = s.helper.postpone(from: "phone", now: s.t, wall: s.t, session: .locked)
  let start = s.t
  s.page(msg("quiet", until: s.wallMs + 2 * H))
  s.pass(13 * 60)
  check("helper: a postponed countdown is counted with its Postpone, and the sleep is still covered", s.restartAt.map { $0 >= start + 6 * 3600 - 60 } ?? false)
}
for own in [720, 4320] {
  // Gate 2 round 2 finding 1: a renewal for an older lock period, then Master absent across an unlock and a new lock. The
  // helper keeps whatever it was last given; the next lock period must never get less than the person's own setting.
  var s = Sim(own: own)
  s.set(locked: true); s.pass(own - 60)
  s.page(msg("quiet", until: s.wallMs + 2 * H))
  s.pass(30)
  check("helper (\(own) min): the renewal covers the sleep", s.restartAt == nil)
  s.set(locked: false, ps: false)   // Master quit: it never hears this unlock
  s.pass(10, ps: false)
  let relock = s.t
  s.set(locked: true, ps: false)    // nor this new lock
  s.pass(own + 120, ps: false)
  check("helper (\(own) min): Master absent across unlock and relock, the next lock still gets the own setting", s.restartAt.map { $0 >= relock + Double(own) * 60 } ?? false)
  check("helper (\(own) min): what the helper keeps is never under the own setting", s.helper.config.minutes >= own)
  check("helper (\(own) min): never sooner than the person's own", s.fair())
}
do {
  // Locked 2 h of 12, a 2 h sleep: the countdown already covers it, so nothing changes (the restart at the own 12 h).
  var s = Sim(own: 720)
  s.set(locked: true); s.pass(120)
  s.page(msg("quiet", until: s.wallMs + 2 * H))
  s.pass(12 * 60)
  check("helper: an older countdown that covers the sleep is left exactly as it was", s.restartAt != nil && s.restartAt == s.baseAt && s.helper.config.minutes == 720)
}
do {
  // Before First Unlock: a new boot with the longer settings and nobody signed in never restarts.
  var log: [RebootAction] = []
  let old = RebootEngine(config: RebootConfig(mode: .active, minutes: 840), loaded: nil, boot: "b1", now: 7200, wall: 7200, session: .unlocked, log: &log)
  _ = old.step(.start, session: .unlocked, now: 7200, wall: 7200)
  let fresh = RebootEngine(config: RebootConfig(mode: .active, minutes: 840), loaded: old.state, boot: "b2", now: 60, wall: 1e9, session: .noUser, log: &log)
  var any = false
  var t = 60.0
  for _ in 0..<(100 * 60) { t += 60; if fresh.step(.tick, session: .locked, now: t, wall: 1e9 + t).contains(where: { if case .restart = $0 { return true }; return false }) { any = true } }
  check("helper: Before First Unlock never restarts, whatever the settings", !any)
}
do {
  // Fuzz: random nights. Locks, unlocks, sleeps started and ended (on time, early, on the phone), Master crashes, helper
  // restarts, clock jumps. Never a restart sooner than the person's own setting, never one while unlocked.
  var rng = SystemRandomNumberGenerator()
  var bad = 0, runs = 0, restarts = 0
  for _ in 0..<300 {
    runs += 1
    let own = [10, 60, 240, 720, 1080, 2880].randomElement(using: &rng)!
    var s = Sim(own: own)
    for _ in 0..<30 {
      switch Int.random(in: 0..<9, using: &rng) {
      case 0: s.page(msg(["quiet", "night"].randomElement(using: &rng)!, until: s.wallMs + Double(Int.random(in: 20...4320, using: &rng)) * M, ai: Bool.random(using: &rng)))
      case 1: s.page(msg(nil, until: 0))
      case 2: s.set(locked: !s.locked, ps: Bool.random(using: &rng))
      case 3: s.crash()
      case 4: s.helperRestart()
      case 5: s.skew += Double(Int.random(in: -24...24, using: &rng)) * H
      default: s.pass(Int.random(in: 1...600, using: &rng), ps: Bool.random(using: &rng))
      }
      if s.restartAt != nil || s.baseAt != nil { break }
    }
    if s.restartAt == nil && s.baseAt == nil { s.set(locked: true); s.pass(80 * 60) }
    if s.restartAt != nil { restarts += 1 }
    if !s.fair() { bad += 1 }
  }
  check("helper fuzz: \(runs) random nights (\(restarts) restarts), never sooner than the own setting, never unlocked", bad == 0)
}

// ================= 6. AI Yes and No (D7, D8) =================
do {
  let U = T0 + 10 * H
  let e = LullEngine(state: LullState())
  var a = e.apply(msg("quiet", until: U, ai: true, sentry: ["lid": false, "restartH": 8]), facts(T0, battery: false))
  check("AI Yes on mains: the mains only keep awake, no Sentry", a.contains(.hold(true)) && engages(a).isEmpty)
  a = e.step(facts(T0 + H, battery: true))
  let g = engages(a)
  check("mains lost: keep awake let go and Sentry at once, the person's lid", a.contains(.hold(false)) && g.count == 1 && g[0].0 == false)
  check("its restart if not unlocked stretched by the D9 rule (8 h -> sleep + 4 h)", abs(g[0].1 - (U + 4 * H - (T0 + H)) / 1000) < 61)
  _ = e.engaged()
  check("once per sleep", engages(e.step(facts(T0 + 2 * H, battery: true))).isEmpty)
  a = e.step(facts(T0 + 3 * H, battery: false))
  check("mains back: keep awake again", a.contains(.hold(true)))
  check("a second cut in the same sleep: no second Sentry", engages(e.step(facts(T0 + 4 * H, battery: true))).isEmpty)
  check("the 20 percent stop gives way while it is open", e.aiOn(T0 + 4 * H))
  check("mains again before the wake time: kept awake", e.step(facts(U - M, battery: false)).contains(.hold(true)))
  a = e.step(facts(U, battery: false))
  check("the sleep over: keep awake let go", a.contains(.hold(false)) && !e.aiOn(U))
  let n = LullEngine(state: LullState())
  a = n.apply(msg("night", until: U, ai: false), facts(T0, battery: true))
  check("AI No: no keep awake, no Sentry, even on battery", !a.contains(.hold(true)) && engages(a).isEmpty && !n.aiOn(T0) && n.open(T0))
  let d = LullEngine(state: LullState())
  a = d.apply(msg("quiet", until: U, ai: true), facts(T0, battery: true))
  check("Yes started on battery: Sentry at once; an older page: lid on, Sleep mode's 18 h", engages(a).first.map { $0.0 == true && $0.1 == 18 * 3600 } == true)
  let w = LullEngine(state: LullState())
  a = w.apply(msg("quiet", until: U, ai: true), facts(T0, battery: true, engaged: true))
  check("Sentry mode already on: not asked again", engages(a).isEmpty)
  check("restart Off stays Off", LullEngine.sentryRestartSecs(hours: 0, now: T0, until: U) == 0 && LullEngine.sentryRestartSecs(hours: 24, now: T0, until: U) == 24 * 3600
        && LullEngine.sentryRestartSecs(hours: 8, now: T0, until: T0 + 80 * H) == 72 * 3600)
  let desk = LullEngine(state: LullState())
  a = desk.apply(msg("quiet", until: U, ai: true), facts(T0, battery: nil))
  check("a Mac with no battery: the keep awake only (always mains)", a.contains(.hold(true)) && engages(a).isEmpty)
  check("nothing runs before a sleep (D12)", !LullEngine(state: LullState()).busy(T0) && LullEngine(state: LullState()).step(facts(T0)) == [.alerts(false), .meetings(false), .hold(false)])
}

// ================= 6b. Gate 2 finding 6: the no battery stop ends with its sleep =================
do {
  let U = T0 + 6 * H
  let e = LullEngine(state: LullState())
  var a = e.apply(msg("quiet", until: U, ai: true, sentry: ["lid": true, "restartH": 8, "lowStop": true, "lowPct": 15]), facts(T0, battery: false))
  check("the person's own battery stop rides with the AI Yes sleep", e.state.sentry?.lowStop == true && e.state.sentry?.lowPct == 15)
  a = e.step(facts(T0 + H, battery: true))
  check("mains lost: Sentry mode for this sleep", engages(a).count == 1 && !a.contains(.sentryOver))
  _ = e.engaged()
  a = e.step(facts(T0 + 2 * H, battery: true, engaged: true))
  check("while the sleep is open: the exception holds", !a.contains(.sentryOver))
  a = e.apply(msg(nil, until: 0), facts(T0 + 3 * H, locked: true, battery: true, engaged: true))
  check("Wake up on another device: Sentry mode is told the sleep is over", a.contains(.sentryOver))
  a = e.step(facts(T0 + 3 * H + M, locked: true, battery: true, engaged: true))
  check("told once", !a.contains(.sentryOver))
  let t = LullEngine(state: LullState())
  _ = t.apply(msg("quiet", until: U, ai: true), facts(T0, battery: true))
  _ = t.engaged()
  check("the wake time passing by itself ends it too", t.step(facts(U, battery: true, engaged: true)).contains(.sentryOver))
  let n = LullEngine(state: LullState())
  _ = n.apply(msg("quiet", until: U, ai: true), facts(T0, battery: true))
  _ = n.engaged()
  check("AI no longer Yes ends it too", n.apply(msg("quiet", until: U, ai: false), facts(T0 + H, battery: true, engaged: true)).contains(.sentryOver))
  let h = LullEngine(state: LullState())
  check("no Lullaby Sentry mode in this sleep: nothing to tell (a Sentry mode started by hand)",
        !h.apply(msg("quiet", until: U, ai: false), facts(T0, battery: true, engaged: true)).contains(.sentryOver)
        && !h.apply(msg(nil, until: 0), facts(T0 + H, battery: true, engaged: true)).contains(.sentryOver))
  let o = LullApplyN.parse(["type": "lull:apply", "lull": ["v": 1, "mode": "quiet", "until": iso(U), "ai": true], "wakeAt": U, "sentry": ["lid": false, "restartH": 8]])
  check("an older page without the battery stop: the default comes back", o.sentry?.lowStop == nil && o.sentry?.lowPct == nil)
  check("a saved 1.88 Sentry setting without the battery stop still reads",
        (try? JSONDecoder().decode(LullApplyN.Sentry.self, from: Data(#"{"lid":true,"restartH":18}"#.utf8))) == LullApplyN.Sentry())
}

// ================= 7. AlarmOutputLease: the reads, mutes and restores on a fake set of outputs =================
final class Outputs {
  typealias L = AlarmOutputLease
  private let lock = NSLock()
  var levels: [String: L.Level] = ["S": .init(volume: 0.5, muted: false), "H": .init(volume: 0.3, muted: true), "V": .init(volume: 0.8, muted: nil)]
  var order = ["S", "H", "V"]
  var ops: [String] = []
  var selected = "S"
  /// Gate 2 finding 11: writes refused once (a one off backend refusal), or always.
  var refuseOnce: Set<String> = [], refuseVolume: Set<String> = []
  /// Round 2 finding 10: the output takes a write (the setter says yes) and goes before the readback: the write does not
  /// stick and nothing can be read until it is back (`gone` cleared: it reconnects, still as it was).
  var vanishOnWrite: Set<String> = [], gone: Set<String> = []
  var watching: (() -> Void)?
  func route(_ u: String) -> L.Route { L.Route(id: UInt32(order.firstIndex(of: u) ?? 99) + 1, uid: u) }
  func get(_ u: String) -> L.Level { lock.withLock { levels[u] ?? .init() } }
  var backend: L.Backend {
    L.Backend(route: { self.lock.withLock { self.route(self.selected) } },
              level: { r in self.lock.withLock { self.gone.contains(r.uid) ? .init() : self.levels[r.uid] ?? .init() } },
              setVolume: { r, v in self.lock.withLock { if self.vanishOnWrite.contains(r.uid) { self.gone.insert(r.uid); return true }; guard self.levels[r.uid]?.volume != nil, !self.refuseVolume.contains(r.uid), self.refuseOnce.remove("\(r.uid):v") == nil else { return false }; self.ops.append("\(r.uid):v\(v)"); self.levels[r.uid]?.volume = v; return true } },
              setMute: { r, m in self.lock.withLock { if self.vanishOnWrite.contains(r.uid) { self.gone.insert(r.uid); return true }; guard self.levels[r.uid]?.muted != nil, self.refuseOnce.remove("\(r.uid):m") == nil else { return false }; self.ops.append("\(r.uid):m\(m)"); self.levels[r.uid]?.muted = m; return true } },
              outputs: { self.lock.withLock { self.order.map(self.route) } },
              watchOutputs: { f in self.lock.withLock { self.watching = f }; return { self.lock.withLock { self.watching = nil } } })
  }
}
func wait(_ c: () -> Bool) -> Bool {
  let end = Date().addingTimeInterval(3)
  while !c() && Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) }
  return c()
}
do {
  let o = Outputs()
  let lease = AlarmOutputLease(backend: o.backend)
  var read: [AlarmOutputLease.Kept]?
  lease.lullRead { read = $0 }
  check("lease: every output and its level", wait { read != nil } && read! == [.init(uid: "S", volume: 0.5, muted: false), .init(uid: "H", volume: 0.3, muted: true), .init(uid: "V", volume: 0.8, muted: nil)])
  var muted: [String]?
  lease.lullMute(["S", "H", "V"]) { muted = $0 }
  check("lease: muted (volume 0 where there is no mute), an already muted one left as it is", wait { muted != nil } && Set(muted!) == ["S", "H", "V"]
        && o.get("S").muted == true && o.get("S").volume == 0.5 && o.get("H").muted == true && o.get("V").volume == 0 && !o.ops.contains("H:mtrue"))
  // The wake alarm rings through the mute at its own loudness, then the mute is back.
  var rang = false
  let token = lease.acquire(owner: .sleepAlarm, volume: 0.7) { _, ok in rang = ok }
  check("lease: the wake alarm rings through the mute at its loudness", wait { rang } && o.get("S").muted == false && o.get("S").volume == 0.7)
  // Wake up pressed while it rings: the restore waits for the alarm, then puts back the level from before exactly.
  var back: [AlarmOutputLease.Restored]?
  lease.lullRestore([.init(uid: "S", volume: 0.5, muted: false), .init(uid: "H", volume: 0.3, muted: true), .init(uid: "V", volume: 0.8, muted: nil)]) { back = $0 }
  RunLoop.main.run(until: Date().addingTimeInterval(0.2))
  check("lease: a restore waits while an alarm holds the output", back == nil && o.get("S").volume == 0.7)
  lease.release(token!)
  check("lease: after the alarm's own restore, every level from before exactly", wait { back != nil } && back!.map(\.uid) == ["S", "H", "V"] && back!.allSatisfy { $0.volume && $0.muted }
        && o.get("S").volume == 0.5 && o.get("S").muted == false && o.get("H").volume == 0.3 && o.get("H").muted == true && o.get("V").volume == 0.8)
  let sIdx = o.ops.lastIndex(of: "S:v0.5"), sMute = o.ops.lastIndex(of: "S:mfalse")
  check("lease: the volume goes back before the unmute (never louder than kept)", sIdx != nil && sMute != nil && sIdx! < sMute!)
  o.order = ["S"]
  var gone: [AlarmOutputLease.Restored]?
  lease.lullRestore([.init(uid: "P", volume: 0.2, muted: false)]) { gone = $0 }
  check("lease: an output that is not there is reported as not there", wait { gone != nil } && gone!.isEmpty)
}
do {
  // Gate 2 finding 11: a one off refusal right after reconnecting, confirmed per property by reading back.
  let o = Outputs()
  o.levels = ["S": .init(volume: 0.2, muted: true)]; o.order = ["S"]
  let lease = AlarmOutputLease(backend: o.backend)
  o.refuseOnce = ["S:m"]
  var r1: [AlarmOutputLease.Restored]?
  lease.lullRestore([.init(uid: "S", volume: 0.5, muted: false)]) { r1 = $0 }
  check("lease refusal: the volume back and confirmed, the refused unmute reported as not done (before: reported done)",
        wait { r1 != nil } && r1! == [.init(uid: "S", volume: true, muted: false)] && o.get("S").volume == 0.5 && o.get("S").muted == true)
  var r2: [AlarmOutputLease.Restored]?
  o.ops = []
  lease.lullRestore([.init(uid: "S", volume: nil, muted: false)]) { r2 = $0 }
  check("lease refusal: the second try puts the mute back and confirms it, the volume left alone",
        wait { r2 != nil } && r2! == [.init(uid: "S", volume: true, muted: true)] && o.get("S").muted == false && o.ops == ["S:mfalse"])
  // The volume refused: the unmute waits (never louder than kept); a kept mute that was on still goes on.
  o.levels = ["S": .init(volume: 0.9, muted: true), "H": .init(volume: 0.9, muted: false)]; o.order = ["S", "H"]; o.refuseVolume = ["S", "H"]
  var r3: [AlarmOutputLease.Restored]?
  lease.lullRestore([.init(uid: "S", volume: 0.5, muted: false), .init(uid: "H", volume: 0.3, muted: true)]) { r3 = $0 }
  check("lease refusal: a refused volume holds the unmute back, a mute still goes on",
        wait { r3 != nil } && r3! == [.init(uid: "S", volume: false, muted: false), .init(uid: "H", volume: false, muted: true)]
        && o.get("S").muted == true && o.get("H").muted == true)
  // Late reconnect: the device list is watched while asked, and only then.
  var heard = 0
  lease.lullWatchOutputs(true) { heard += 1 }
  o.watching?()
  check("lease: the device list change is heard on the main thread", wait { heard == 1 })
  lease.lullWatchOutputs(false) {}
  check("lease: and no longer watched once nothing waits", o.watching == nil)
}

do {
  // Round 2 finding 10: the setter takes the write and the output goes before the readback. An unknown readback is not
  // a confirmation: the kept level stays (saved), and it is put back when the output reconnects still muted.
  let o = Outputs()
  o.levels = ["S": .init(volume: 0.2, muted: true)]; o.order = ["S"]; o.vanishOnWrite = ["S"]
  let lease = AlarmOutputLease(backend: o.backend)
  let e = LullEngine(state: LullState(mode: "quiet", until: T0, closed: true, kept: [lv("S", 0.5, false)]))
  var r1: [AlarmOutputLease.Restored]?
  lease.lullRestore([.init(uid: "S", volume: 0.5, muted: false)]) { r1 = $0 }
  check("lease unknown readback: neither property is reported back (before: both were)", wait { r1 != nil } && r1! == [.init(uid: "S", volume: false, muted: false)])
  _ = e.didRestore((r1 ?? []).map { LullRestored(uid: $0.uid, volume: $0.volume, muted: $0.muted) })
  check("lease unknown readback: the saved level is kept", e.state.kept == [lv("S", 0.5, false)])
  // It reconnects, still muted at 0.2: the next look puts the kept level back and confirms it.
  o.vanishOnWrite = []; o.gone = []
  check("lease unknown readback: it came back still muted", o.get("S").volume == 0.2 && o.get("S").muted == true)
  let again = e.audio([lv("S", 0.2, true)], now: T0 + M)
  var r2: [AlarmOutputLease.Restored]?
  lease.lullRestore(restores(again).map { .init(uid: $0.uid, volume: $0.volume, muted: $0.muted) }) { r2 = $0 }
  check("lease unknown readback: on reconnect it is tried again and confirmed", restores(again) == [lv("S", 0.5, false)] && wait { r2 != nil }
        && r2! == [.init(uid: "S", volume: true, muted: true)] && o.get("S").volume == 0.5 && o.get("S").muted == false)
  _ = e.didRestore((r2 ?? []).map { LullRestored(uid: $0.uid, volume: $0.volume, muted: $0.muted) })
  check("lease unknown readback: only then let go", e.state.kept.isEmpty)
  // Only the mute's readback unknown: the volume is let go, the mute stays kept.
  o.levels = ["S": .init(volume: 0.5, muted: true)]
  let mOnly = LullEngine(state: LullState(mode: "quiet", until: T0, closed: true, kept: [lv("S", 0.5, false)]))
  o.vanishOnWrite = ["S"]
  var r3: [AlarmOutputLease.Restored]?
  lease.lullRestore([.init(uid: "S", volume: 0.5, muted: false)]) { r3 = $0 }
  check("lease unknown readback, mute only: the volume confirmed, the mute not", wait { r3 != nil } && r3! == [.init(uid: "S", volume: true, muted: false)])
  _ = mOnly.didRestore((r3 ?? []).map { LullRestored(uid: $0.uid, volume: $0.volume, muted: $0.muted) })
  check("lease unknown readback, mute only: the mute stays kept", mOnly.state.kept == [lv("S", nil, false)])
}

print("\(checks - fails)/\(checks) Lullaby checks passed")
exit(fails == 0 ? 0 : 1)
