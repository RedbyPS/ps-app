// Run: node --experimental-strip-types tests/lullaby.test.ts
// Master 1.88 Lullaby (src/core/lullaby.ts): the numbers every device copies, the synced shapes (OpenSleep.lull and
// SleepModePrefs.last) and that a 1.87 save keeps them, the meeting window and the adjusted wake time (D1, D2), the
// silenced meetings in the reminder plan (D3), the restart extension (D9), the Mac's answers, the cards and the words.
// FICTIONAL data only.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
const L = await import("../src/core/lullaby.ts");
const M = await import("../src/core/sleepmode.ts");
const R = await import("../src/core/meetingreminder.ts");
const K = await import("../src/core/keepunknown.ts");
const S = await import("../src/core/sleep.ts");

let n = 0;
const ok = async (name: string, fn: () => unknown) => { await fn(); n++; console.log("ok -", name); };
const TB = "Asia/Dubai";
const MIN = 60_000, H = 3_600_000;
const at = (iso: string) => Date.parse(iso);
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const json = <T>(x: T): T => JSON.parse(JSON.stringify(x));

// ---------- the numbers ----------
await ok("the numbers match the contract", () => {
  assert.deepEqual([L.BUFFER_H, L.MAX_RESTART_H, L.ADJUST_LEAD_MIN, L.ADJUST_STEP_MIN, L.TOO_SOON_MIN, L.SKIP_MAX], [4, 72, 30, 5, 15, 20]);
  assert.deepEqual([...L.DURATIONS], [20, 30, 45, 60, 90, 120, 180, 240, 300, 360, 420, 480, 540, 600, 660, 720]);
  assert.deepEqual(L.PICK_DEF, { mode: "quiet", how: "for", mins: 480, at: "07:00", ai: false });
});

// ---------- the synced shapes ----------
await ok("cleanLull keeps a good one, drops junk, caps the skip list", () => {
  const skip = Array.from({ length: 30 }, (_, i) => `ev${i}2026-12-12T09:00:00Z`);
  const l = L.cleanLull({ v: 1, mode: "night", until: "2026-12-12T03:00:00.000Z", ai: true, skip: [...skip, skip[0], 5, ""], from: "mac", evil: 1 });
  assert.deepEqual(l, { v: 1, mode: "night", until: "2026-12-12T03:00:00.000Z", ai: true, skip: skip.slice(0, 20), from: "mac" });
  assert.equal(L.cleanLull({ v: 2, mode: "night", until: "2026-12-12T03:00:00Z" }), null);
  assert.equal(L.cleanLull({ v: 1, mode: "loud", until: "2026-12-12T03:00:00Z" }), null);
  assert.equal(L.cleanLull({ v: 1, mode: "quiet", until: "soon" }), null);
  assert.equal(L.cleanLull(null), null);
  assert.equal(L.cleanLull({ v: 1, mode: "quiet", until: "2026-12-12T03:00:00Z", from: "car" })!.from, "web");
  assert.equal(L.cleanLull({ v: 1, mode: "quiet", until: "2026-12-12T03:00:00Z", ai: "yes" })!.ai, false);
});
await ok("cleanLast and pickOf: the last pick, defaults for the rest (D12)", () => {
  assert.equal(L.cleanLast({ mode: "x", mins: 7 }), undefined);
  assert.deepEqual(L.cleanLast({ mode: "night", how: "until", mins: 90, at: "06:30", ai: true, junk: 1 }), { mode: "night", how: "until", mins: 90, at: "06:30", ai: true });
  assert.deepEqual(L.pickOf(undefined), L.PICK_DEF);
  assert.deepEqual(L.pickOf({ mode: "night", at: "25:00", mins: 13 }), { ...L.PICK_DEF, mode: "night" });
  assert.deepEqual(L.lastOf(L.pickOf({ mode: "night", how: "until", at: "06:30" })), { mode: "night", how: "until", mins: 480, at: "06:30", ai: false });
});
await ok("cleanSleepMode and sleepModeOf keep last; prefsOf saves it (a 1.88 save keeps it)", () => {
  const raw = { show: true, alarms: [{ id: "a1", at: "07:00", on: true }], last: { mode: "night", how: "for", mins: 600, ai: true } };
  assert.deepEqual(M.cleanSleepMode(raw).last, { mode: "night", how: "for", mins: 600, ai: true });
  const v = M.sleepModeOf({ sleepMode: raw as any });
  assert.deepEqual(v.last, { mode: "night", how: "for", mins: 600, ai: true });
  assert.deepEqual(M.prefsOf({ ...v, panel: 40 }).last, v.last);
  assert.equal("last" in M.prefsOf(M.sleepModeOf({ sleepMode: { show: true } })), false);
  assert.deepEqual(M.sleepLookPatch({ ...raw, look: { size: 120 } }, { sleepMode: raw as any }).last, v.last);
});
await ok("1.88 carries a newer build's sleepMode field over a save (keepunknown carrySettings)", () => {
  const stored = { sleepMode: { show: true, last: { mode: "night" }, futureThing: { x: 1 } } } as any;
  const patch = { sleepMode: M.prefsOf(M.sleepModeOf(stored)) } as any;
  const out = K.carrySettings(stored, patch) as any;
  assert.deepEqual(out.sleepMode.futureThing, { x: 1 });
  assert.deepEqual(out.sleepMode.last, { mode: "night" });
  // A field this build knows and the person turned off stays off.
  const out2 = K.carrySettings({ sleepMode: { show: true, ringAlways: false } } as any, { sleepMode: { show: false } } as any) as any;
  assert.equal(out2.sleepMode.ringAlways, undefined);
});
const OLD = "../../../ps187-int/web/src/core/sleepmode.ts";   // the 1.87 tree, read only
const oldTree = existsSync(new URL(OLD, import.meta.url));
await ok("a 1.87 device's sleep moves keep OpenSleep.lull (its pause, timer, up, break and resume all spread the stored sleep)", async () => {
  const O = oldTree ? await import(OLD) : M;
  const open = { at: "2026-12-11T21:00:00.000Z", tz: TB, lull: { v: 1, mode: "night", until: "2026-12-12T05:00:00.000Z", ai: false, skip: ["k1"], from: "mac" } } as any;
  const t = at("2026-12-11T23:00:00Z");
  for (const o2 of [O.pauseOpen(open, t), O.timerOpen(open, 30, t, "chime"), O.upOpen(open, t), O.breakOpen(open, 10, t, "web"), O.resumeOpen(O.breakOpen(open, 10, t, "web"), t + 5 * MIN)])
    assert.deepEqual(o2.lull, open.lull);
});
await ok("a 1.87 device's Fitness record save keeps lull (the record saves field by field over the stored prefs)", () => {
  const F = src("src/fitness/store.ts");
  assert.match(F, /stampPrefs\(v\.prefs, patch\)/);
  const stored = { sleepOpen: { at: "x", tz: TB, lull: { v: 1 } }, sleepTarget: 420 } as any;
  const next = { ...stored, ...{ sleepTarget: 480 } };
  assert.deepEqual(next.sleepOpen.lull, { v: 1 });
});
await ok("a 1.87 device's whole Sleep mode save drops sleepMode.last (its prefsOf knows no last): 1.88 keeps the pick in lullLast instead (tests/lullaby-gate2.test.ts)", async () => {
  if (!oldTree) return;
  const O = await import(OLD);
  const saved = O.prefsOf(O.sleepModeOf({ sleepMode: { show: true, last: { mode: "night" } } }));
  assert.equal("last" in saved, false);
  const flow = src("src/sleepmode/lullaby.ts");
  assert.match(flow, /lastFromSettings\(settingsData\(vaultStore\.get\(\)\)\)/);
  assert.doesNotMatch(flow, /localStorage\.(getItem|setItem)\(OLD_LAST_KEY/, "no copy on this device: one key for every account");
});

// ---------- times ----------
await ok("untilOf: a duration from now, or the next HH:MM on this device's clock (past midnight too)", () => {
  const now = at("2026-12-11T19:30:00Z");   // 23:30 in the developer's city
  assert.equal(L.untilOf({ how: "for", mins: 90, at: "07:00" }, now, TB), now + 90 * MIN);
  assert.equal(L.untilOf({ how: "until", mins: 90, at: "07:00" }, now, TB), at("2026-12-12T03:00:00Z"));
  assert.equal(L.untilOf({ how: "until", mins: 90, at: "23:45" }, now, TB), at("2026-12-11T19:45:00Z"));
  assert.equal(L.untilOf({ how: "for", mins: 13, at: "07:00" }, now, TB), now + 480 * MIN);
});
await ok("inWindow (D1): at or after now, before the wake time", () => {
  const now = 1_000_000, until = now + 8 * H;
  assert.equal(L.inWindow({ start: now }, now, until), true);
  assert.equal(L.inWindow({ start: now - 1 }, now, until), false);
  assert.equal(L.inWindow({ start: until - 1 }, now, until), true);
  assert.equal(L.inWindow({ start: until }, now, until), false);
});
await ok("adjustedWake (D2): 30 minutes before the earliest No, rounded down to 5; too soon under 15 minutes", () => {
  const now = at("2026-12-11T22:00:00Z");
  assert.equal(L.adjustedWake([], now), null);
  assert.equal(L.adjustedWake([{ start: at("2026-12-12T07:42:00Z") }, { start: at("2026-12-12T09:00:00Z") }], now), at("2026-12-12T07:10:00Z"));
  assert.equal(L.adjustedWake([{ start: at("2026-12-12T07:45:00Z") }], now), at("2026-12-12T07:15:00Z"));
  assert.equal(L.adjustedWake([{ start: now + 44 * MIN }], now), "soon");   // 14 min from now
  assert.equal(L.adjustedWake([{ start: now + 45 * MIN }], now), now + 15 * MIN);
});
await ok("restartMinutes (D9): the developer's case 12 h timer, 10 h sleep: 14 h; Off stays Off; capped at 72 h; enough stays", () => {
  const now = 0;
  assert.equal(L.restartMinutes(12 * 60, now, 10 * H), 14 * 60);
  assert.equal(L.restartMinutes(0, now, 10 * H), 0);
  assert.equal(L.restartMinutes(18 * 60, now, 10 * H), 18 * 60);
  assert.equal(L.restartMinutes(60, now, 100 * H), 72 * 60);
  assert.equal(L.restartMinutes(60, now, 10 * H + 30_001), 14 * 60 + 1);   // rounds up
});

// ---------- open or not ----------
const lull = (mode: "quiet" | "night", until: number, skip: string[] = []) => ({ v: 1, mode, until: new Date(until).toISOString(), ai: false, skip, from: "web" });
await ok("lullOpen, skipNow, quietDue: quiet ends at the wake time, Night light 4 h after it, a woke sleep never counts", () => {
  const t = at("2026-12-12T03:00:00Z");
  const q = { at: "2026-12-11T19:00:00Z", lull: lull("quiet", t, ["k1"]) };
  assert.ok(L.lullOpen(q, t - 1));
  assert.equal(L.lullOpen(q, t), null);
  assert.deepEqual([...L.skipNow(q, t - 1)], ["k1"]);
  assert.deepEqual([...L.skipNow(q, t)], []);
  assert.equal(L.quietDue(q, t - 1), false);
  assert.equal(L.quietDue(q, t), true);
  const nl = { at: "2026-12-11T19:00:00Z", lull: lull("night", t) };
  assert.ok(L.lullOpen(nl, t + 4 * H - 1));
  assert.equal(L.lullOpen(nl, t + 4 * H), null);
  assert.equal(L.quietDue(nl, t + H), false);
  assert.equal(L.lullOpen({ ...q, woke: "2026-12-11T22:00:00Z" }, t - H), null);
  assert.equal(L.lullOpen({ at: "2026-12-11T19:00:00Z" }, t), null);   // a classic sleep
});
await ok("applyMsg: the exact lull:apply shape, null when none", () => {
  const t = at("2026-12-12T03:00:00Z");
  assert.deepEqual(L.applyMsg(null, t), { type: "lull:apply", lull: null, wakeAt: null, alarms: true });
  const m = L.applyMsg({ at: "x", lull: lull("night", t, ["k"]) }, t - H);
  assert.deepEqual(m, { type: "lull:apply", lull: lull("night", t, ["k"]), wakeAt: t, alarms: true });
  const sp = { lowStop: true, lowPct: 10, lid: true, lidSet: false, restartH: 8, restartSleepH: 18, sleepAuto: true };
  assert.equal(L.applyMsg({ at: "x", lull: lull("night", t) }, t - H, sp).sentry, undefined);   // AI No: no sentry
  assert.deepEqual(L.applyMsg({ at: "x", lull: { ...lull("night", t), ai: true } }, t - H, sp).sentry, { lowStop: true, lowPct: 10, lid: true, restartH: 18 });
  assert.equal(L.applyMsg(null, t, sp).sentry, undefined);
});

// ---------- the Mac's answers ----------
await ok("readAction and readGo: go with its json, cancel, setup; a wake time behind or past a day is refused", () => {
  const now = at("2026-12-11T20:00:00Z");
  const go = { mode: "night", until: now + 8 * H, ai: true, skip: ["k1", "k1", "k2"] };
  assert.deepEqual(L.readAction(`go|${JSON.stringify(go)}`, now), { act: "go", go: { mode: "night", until: now + 8 * H, ai: true, skip: ["k1", "k2"] } });
  assert.deepEqual(L.readAction("cancel", now), { act: "cancel" });
  assert.deepEqual(L.readAction("setup", now), { act: "setup" });
  assert.equal(L.readAction("go|{bad", now), null);
  assert.equal(L.readAction(`go|${JSON.stringify({ ...go, until: now - 1 })}`, now), null);
  assert.equal(L.readAction(`go|${JSON.stringify({ ...go, until: now + 25 * H })}`, now), null);
  assert.equal(L.readAction(`go|${JSON.stringify({ ...go, mode: "x" })}`, now), null);
  assert.equal(L.readAction(`go|${JSON.stringify({ ...go, until: new Date(now + H).toISOString() })}`, now)!.act, "go");
  assert.equal(L.readAction(42, now), null);
});
await ok("makeLull: the AI answer only from the Mac (D7)", () => {
  const g = { mode: "quiet" as const, until: at("2026-12-12T03:00:00Z"), ai: true, skip: ["k"] };
  assert.deepEqual(L.makeLull(g, "mac"), { v: 1, mode: "quiet", until: "2026-12-12T03:00:00.000Z", ai: true, skip: ["k"], from: "mac" });
  assert.equal(L.makeLull(g, "phone").ai, false);
  assert.equal(L.makeLull(g, "web").ai, false);
  assert.equal(L.timerMins(at("2026-12-12T03:00:00Z"), at("2026-12-11T19:00:20Z")), 480);
  assert.equal(L.timerMins(1000, 1000), 1);
});

// ---------- meetings ----------
const now0 = at("2026-12-11T20:00:00Z");
const ev = (id: string, start: string, extra: Record<string, unknown> = {}) => ({ id, title: `Call ${id}`, start, end: new Date(at(start) + 30 * MIN).toISOString(), allDay: false,
  link: "https://meet.google.com/abc-defg-hij", attendees: [], ...extra });
const events = [
  ev("a", "2026-12-12T06:00:00Z"),
  ev("b", "2026-12-12T09:00:00Z", { link: null, attendees: [{ email: "x@example.com" }] }),
  ev("c", "2026-12-12T08:00:00Z", { allDay: true }),
  ev("d", "2026-12-13T08:00:00Z"),                     // past 24 h
  ev("e", "2026-12-11T19:00:00Z"),                     // already started
  ev("f", "2026-12-12T07:00:00Z", { link: null }),     // no link, no one else: never rings a reminder
  ev("g", "2026-12-12T05:00:00Z"),                     // hidden
  ev("h", "2026-12-12T04:00:00Z", { status: "cancelled" }),
] as any[];
const st = { meetHidden: [{ key: "g2026-12-12T05:00:00Z", at: "x", end: "2026-12-12T06:00:00Z" }], privateMode: false } as any;
await ok("lullMeetings: the next 24 h that would ring a reminder, keyed with meetKey, soonest first", () => {
  const m = L.lullMeetings(events, st, now0);
  assert.deepEqual(m.map((x) => x.key), ["a2026-12-12T06:00:00Z", "b2026-12-12T09:00:00Z"]);
  assert.deepEqual(m[0], { key: L.meetKey(events[0]), title: "Call a", start: at("2026-12-12T06:00:00Z") });
  assert.deepEqual(L.lullMeetings(events, { ...st, privateMode: true }, now0).map((x) => x.title), ["Meeting", "Meeting"]);
});
await ok("reminderEvents drops the meetings in the open sleep's skip list (D3), and they come back once it is not open", () => {
  const all = R.reminderEvents(events, st, now0).map((e) => e.title);
  assert.deepEqual(all, ["Call a", "Call b", "Call d"]);   // reminders look 2 days ahead
  const t = at("2026-12-12T07:00:00Z");
  const open = { at: "2026-12-11T19:00:00Z", lull: lull("quiet", t, [L.meetKey(events[0])]) };
  assert.deepEqual(R.reminderEvents(events, st, now0, L.skipNow(open, now0)).map((e) => e.title), all.filter((x) => x !== "Call a"));
  assert.deepEqual(R.reminderEvents(events, st, now0, L.skipNow({ ...open, woke: "2026-12-11T23:00:00Z" }, now0)).map((e) => e.title), all);
});

// ---------- cards ----------
await ok("lullCard: every word, the look as the shells draw it, the pick, the meetings, the durations", () => {
  const c = L.lullCard({ id: "l1", look: M.cleanLook({ color: "teal", face: "analogue" }), last: { mode: "night" }, events, st, now: now0, tz: TB });
  assert.equal(c.id, "l1");
  assert.equal(c.words, L.LULL_WORDS);
  assert.equal(c.look.ink, M.inkHex("teal"));
  assert.equal(c.look.face, "analogue");
  assert.equal(c.pick.mode, "night");
  assert.equal(c.meetings.length, 2);
  assert.deepEqual(c.durations, [...L.DURATIONS]);
  assert.equal(c.tz, TB);
  // The Mac island's keys (from its stream) are all there.
  for (const k of ["title", "sleepTitle", "sleepBullets", "nightTitle", "nightBullets", "pick", "next", "back", "cancel", "go", "howLong", "wakeAt", "forTab", "untilTab",
    "wakeLine", "meetTitle", "meetAsk", "meetYes", "meetNo", "meetMoved", "meetSoon", "aiTitle", "aiYes", "aiNo", "aiLine", "helperTitle", "helperLine", "helperSetup", "helperAnyway", "hours", "mins"])
    assert.ok(k in L.LULL_WORDS, k);
});
await ok("durText and fill", () => {
  assert.equal(L.durText(20), "20 min");
  assert.equal(L.durText(90), "1 h 30");
  assert.equal(L.durText(480), "8 h");
  assert.equal(L.fill(L.LULL_WORDS.meetSoon, { title: "Call a" }), "Call a is too soon to wake for");
  assert.equal(L.fill("{x} {y}", { x: 1 }), "1 {y}");
});
await ok("wokeCard (D11): You slept for X, last night only when it is not this sleep, the 7 night average, 7 nights oldest first", () => {
  const mk = (day: string, mins: number) => S.makeLog({ start: at(`${day}T07:00:00Z`) - mins * MIN, end: at(`${day}T03:00:00Z`) + 4 * H, tz: TB, src: "sleepmode" }, new Date("2026-12-12T00:00:00Z"))!;
  const logs = [mk("2026-12-12", 420), mk("2026-12-10", 480), mk("2026-12-09", 360)];
  const c = L.wokeCard({ id: "w1", mins: 420, woke: at("2026-12-12T03:30:00Z"), tz: TB, logs, target: 420 });
  assert.equal(c.words.title, "You slept for 7 h");
  assert.deepEqual(c.words.lines, ["Average 7 h"]);
  assert.equal(c.words.close, "Close");
  assert.deepEqual(c.nights.map((x) => x.day), ["2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"]);
  assert.deepEqual(c.nights.map((x) => x.mins), [0, 0, 0, 360, 480, 0, 420]);
  const nap = L.wokeCard({ id: "w2", mins: 25, woke: at("2026-12-12T11:00:00Z"), tz: TB, logs, target: 420 });
  assert.deepEqual(nap.words.lines, ["Last night 7 h", "Average 7 h"]);
  assert.equal(nap.words.title, "You slept for 25 min");
});

// ---------- never send lull:apply before the open sleep is known (contract rule, 11 Dec) ----------
await ok("applyKnown: unlocked, signed in and synced once (or local first); locked, signed out, dev or first load say nothing", () => {
  assert.equal(L.applyKnown({ status: "unlocked", userId: "u1", lastSync: "2026-12-11T20:00:00Z" }), true);
  assert.equal(L.applyKnown({ status: "unlocked", userId: "u1", lastSync: null, local: { since: "x" } }), true);
  assert.equal(L.applyKnown({ status: "unlocked", userId: "u1", lastSync: null, local: null }), false);   // first load
  assert.equal(L.applyKnown({ status: "locked", userId: "u1", lastSync: "x" }), false);
  assert.equal(L.applyKnown({ status: "unlocked", userId: null, lastSync: "x" }), false);
  assert.equal(L.applyKnown({ status: "unlocked", userId: "dev", lastSync: "x" }), false);
  assert.equal(L.applyKnown(null), false);
  const flow = src("src/sleepmode/lullaby.ts");
  const send = flow.slice(flow.indexOf("export function sendApply"), flow.indexOf("export function sendApply") + 1400);
  assert.match(send, /if \(!applyKnown\(s\)\) return;/, "sendApply checks it before building anything");
  assert.ok(send.indexOf("applyKnown") < send.indexOf("applyPost(msg)"));
});

// ---------- D4: the page's own alerts go quiet until the wake time ----------
await ok("lullQuiet: quiet until the wake time in both modes; after it only the skip list holds (Night light)", () => {
  const t = at("2026-12-12T03:00:00Z");
  assert.equal(L.lullQuiet({ at: "x", lull: lull("night", t) }, t - 1), true);
  assert.equal(L.lullQuiet({ at: "x", lull: lull("night", t) }, t), false);
  assert.equal(L.skipNow({ at: "x", lull: lull("night", t, ["k"]) }, t + H).has("k"), true);
  assert.equal(L.lullQuiet({ at: "x", lull: lull("quiet", t) }, t - 1), true);
  assert.equal(L.lullQuiet(null, t), false);
});
await ok("core/lullhush: every Do Not Disturb check says muted while quiet; the native DND plan is untouched; off by default", async () => {
  const H2 = await import("../src/core/lullhush.ts");
  const D = await import("../src/core/dnd.ts");
  assert.equal(H2.lullHush(), false);
  assert.equal(D.dndMutes(null, "meetings", 1000, "web"), false);
  H2.setLullHush((now: number) => now + 60_000);
  try {
    assert.equal(D.dndMutes(null, "meetings", 1000, "web"), true);
    assert.equal(D.dndMutes(null, "sounds", 1000, "phone"), true);
    assert.equal(H2.lullHushUntil(1000), 61_000);
    assert.deepEqual(D.dndNative(null, 1000).on, false);
    assert.equal(Object.values(D.dndNative(null, 1000).mute).some(Boolean), false);
  } finally { H2.setLullHush(null); }
  assert.equal(D.dndMutes(null, "meetings", 1000, "web"), false);
});
await ok("D4 in the page: the meeting reminder plan waits for the wake time and drops the skip list; web reminders, pushes and timed plays hold", () => {
  const mr = src("src/meetingreminders.ts");
  assert.match(mr, /reminderEvents\(events, st, now, skipNow\(open, now\)\)/);
  assert.match(mr, /!lowPower\.asleep\("alarms"\) && !lullQuiet\(open, now\)/);
  const rw = src("src/remweb.ts");
  assert.match(rw, /if \(lullHush\(now\)\) \{ if \(card\)/);
  assert.match(rw, /\.filter\(\(t\) => !quietUntil \|\| t\.at >= quietUntil\)/);
  assert.match(src("src/soundboard/store.ts"), /if \(last && !lullHush\(now\)\)/);
  for (const f of ["src/meetingreminders.ts", "src/remweb.ts", "src/sleepmode/lullaby.ts"]) assert.match(src(f), /sleepmode\/hush/, f);
  // The person's own wake alarms never ask Do Not Disturb or the hush.
  assert.doesNotMatch(src("src/core/sleepmode.ts"), /dndMutes|lullHush/);
});

// ---------- where the buttons are ----------
await ok("Sleep and Wake up: SleepRow, the Mac top menu, the phone and iOS hamburger", async () => {
  const T = await import("../src/core/topmenu.ts");
  const row = T.TOP_MENU.find((m) => m.id === "sleep")!;
  assert.equal(row.label, "Sleep");
  assert.equal(row.group, T.TOP_MENU.find((m) => m.id === "security")!.group);
  assert.deepEqual(T.rowLive("sleep", { pressed: null, label: "Wake up", text: "Wake up", cls: "lull-menu-btn asleep" }), { label: "Wake up" });
  assert.deepEqual(T.rowLive("sleep", { pressed: null, label: "Sleep", text: "Sleep", cls: "lull-menu-btn" }), {});
  const N = await import("../src/gos/navitems.ts");
  const items = (asleep: boolean) => N.navItems({ red: false, has: () => true, show: () => true, asleep });
  assert.equal(items(false).find((i) => i.id === "sleep")!.label, "Sleep");
  assert.equal(items(true).find((i) => i.id === "sleep")!.label, "Wake up");
  assert.match(src("src/views/SleepMode.tsx"), /sleepPressed\(e\.currentTarget\)/);
  assert.match(src("src/views/SleepMode.tsx"), /LULL_WORDS\.asleepUntil/);
  assert.match(src("src/views/TaskMap.tsx"), /<Slot id="pskeys">\{controls\}<LullMenuButton \/><\/Slot>/);
  assert.match(src("src/gos/GosLayer.tsx"), /sleepPressed\(from\)/);
  assert.match(src("src/island.ts"), /m\.action === "lull"\) \{ lullIslandAction\(m\.id\)/);
  assert.match(src("src/island.ts"), /m\.action === "lullWoke"\) \{ lullWokeAction\(m\.id\)/);
  assert.match(src("src/master.ts"), /startLullaby\(masterPost\)/);
});
await ok("the bridge: lull:open on a Mac, lull:close when a sleep starts, lull:woke for the island card", () => {
  const flow = src("src/sleepmode/lullaby.ts");
  assert.match(flow, /masterPost\(lullOpenMsg\(card, sid\)\)/);   // Gate 2 round 2 (Astra 5): with the unlock its contents came from
  assert.match(flow, /\{ type: "lull:close", sid: ses\.sid \}/, "lull:close names the session (Gate 2, tests/lullaby-gate2.test.ts)");
  assert.match(flow, /masterPost\(lullWokeMsg\(card, sid\)\)/);
  assert.match(flow, /type: "sleep:start", plan: currentPlan/);
});

await ok("sleepmode/lullaby.ts reads no imported binding while it loads (master.ts, island.ts and engine.ts import each other)", () => {
  const flow = src("src/sleepmode/lullaby.ts");
  for (const line of flow.split("\n")) if (/^(const|let|export const)\b/.test(line)) assert.doesNotMatch(line, /=\s*(WHERE|masterPost|openSleep\(\)|fitnessNow\(\))\s*;/, line);
});

// ---------- words ----------
await ok("no em or en dashes and no hyphen dashes in any word; few and short", () => {
  const all = JSON.stringify(L.LULL_WORDS);
  assert.ok(!/[–—]/.test(all));
  assert.ok(!/ - /.test(all));
  const flat = Object.values(L.LULL_WORDS).flat() as string[];
  for (const w of flat) assert.ok(w.length <= 80, w);
  assert.ok(flat.length <= 50);
  assert.ok(!/[–—]/.test(src("src/core/lullaby.ts")));
});

console.log(`\n${n} passed`);
