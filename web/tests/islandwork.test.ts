// Run: node --experimental-strip-types tests/islandwork.test.ts
// Master 1.80 (the developer, 1 Dec 2026: "Show me works. Real tasks still seem not to trigger the card"). What the island is told about the task
// being worked on, driven the way the app drives it: Start and Working on through the writer's own rule (core/actions.ts
// setWorkingOn uses workingNext), the Time spent clock (core/timeest.ts startClock and stopClock, the live record), the island's
// task (core/island.ts islandState), then core/islandwork.ts as src/island.ts calls it, then the check-in rules the Mac runs
// (buzzDue, the same as ps-mac IslandProgressCore.swift). A controlled clock and fictional tasks only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const W = await import("../src/core/islandwork.ts");
const P = await import("../src/core/islandprogress.ts");
const C = await import("../src/core/islandclock.ts");
const T = await import("../src/core/timeest.ts");
const I = await import("../src/core/island.ts");

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok - " + name); };
const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 1, 18, 0);

// ---------- a tiny Master: fictional tasks, settings, the Time spent live record, and the check-in clock ----------
function world(o: { track?: boolean; est?: Record<string, number>; island?: object; clock?: object; dnd?: object; priv?: boolean } = {}) {
  const todos = new Map<string, any>([
    ["tWrite", { title: "Draft the garden plan", type: "once", done: false, order: 1, priority: 1, ...(o.est?.tWrite ? { est: o.est.tWrite } : {}) }],
    ["tCall", { title: "Sort the seed packets", type: "once", done: false, order: 2, priority: 1, ...(o.est?.tCall ? { est: o.est.tCall } : {}) }],
  ]);
  const st: any = { workingIds: [], island: { mode: "pill", idle: "next", ...(o.island ?? {}) }, timeEst: { track: o.track !== false },
    ...(o.clock ? { islandClock: o.clock } : {}), ...(o.dnd ? { dnd: o.dnd } : {}), ...(o.priv ? { privateMode: true } : {}) };
  let live = T.emptyLive();
  const clock = P.localProgressClock();
  return {
    st, todos,
    /** Start (from a task's menu) or the Working on click, as setWorkingOn does: the list, then the task's clock. */
    work(id: string, now: number, active?: boolean) {
      const ids = st.workingIds as string[];
      const start = active ?? !ids.includes(id);
      st.workingIds = W.workingNext(ids, id, start, active); st.workingOn = st.workingIds[0] ?? null;
      if (o.track !== false) live = (start ? T.startClock(live, id, todos.get(id).title, now) : T.stopClock(live, id, now)) ?? live;
    },
    stop(id: string, now: number) { this.work(id, now, false); },
    /** What src/island.ts sends at `now`. */
    sent(now: number, quiet = false) {
      const doc = (id: string) => (todos.has(id) ? { kind: "todo", data: todos.get(id) } : undefined);
      const docs = [...todos].map(([id, data]) => ({ id, kind: "todo", data }));
      const shown = I.islandState({ todos: docs as never, settings: st, today: "2026-12-01", mail: 0, leads: 0, event: null, now, taskOnly: true });
      const starts = clock("acct-1", W.activeIds(st, doc), now);
      return W.islandWork({ st, doc, liveRecs: [{ id: "live1", data: live }], shown, sessionStarts: starts, now, progressOn: true, teOn: true, quiet });
    },
  };
}
/** The Mac's poll every 5 seconds from `from` to `to`: every check-in it would show (blocked: never). */
function macRun(w: ReturnType<typeof world>, from: number, to: number, blocked = (_t: number) => false) {
  const done = new Set<string>(), out: { at: number; words: string; kind: string }[] = [];
  for (let t = from; t <= to; t += 5_000) {
    const p = w.sent(t).progress;
    if (!p) continue;
    const b = P.buzzDue(p, t, done);
    if (!b || blocked(t)) continue;
    b.keys.forEach((k) => done.add(k));
    out.push({ at: Math.round((t - from) / MIN), words: P.buzzWords(p, b).main, kind: b.kind });
  }
  return out;
}

ok("Start puts the task first, so the island names it; Working on adds it last; Stop takes it off", () => {
  assert.deepEqual(W.workingNext([], "a", true, true), ["a"]);
  assert.deepEqual(W.workingNext(["b"], "a", true, true), ["a", "b"]);
  assert.deepEqual(W.workingNext(["b"], "a", true), ["b", "a"]);
  assert.deepEqual(W.workingNext(["a", "b"], "a", false), ["b"]);
  assert.match(readFileSync(new URL("../src/core/actions.ts", import.meta.url), "utf8"), /const next = workingNext\(ids, id, start, active\)/);
});

ok("Start on a task with NO expected time: check-ins at 30 minutes, 1 hour and 1 hour 30 minutes, on the named task", () => {
  const w = world();
  w.work("tWrite", T0, true);
  const got = macRun(w, T0, T0 + 95 * MIN);
  assert.deepEqual(got.map((x) => x.at), [30, 60, 90]);
  assert.deepEqual(got.map((x) => x.words), ["You've been working on Draft the garden plan for 30 minutes", "You've been working on Draft the garden plan for 1 hour", "You've been working on Draft the garden plan for 1 hour 30 minutes"]);
  assert.equal(w.sent(T0 + MIN).progress!.title, "Draft the garden plan");
  assert.equal(w.sent(T0 + MIN).progress!.est, 0, "never an invented estimate");
});

ok("Working on (the click) with Time spent off counts from the task's own local clock", () => {
  const w = world({ track: false });
  w.work("tWrite", T0);
  const got = macRun(w, T0, T0 + 65 * MIN);
  assert.deepEqual(got.map((x) => x.at), [30, 60]);
});

ok("a task with an expected time: check-ins and Time's up, and the timer counts down", () => {
  const w = world({ est: { tWrite: 45 } });
  w.work("tWrite", T0, true);
  const got = macRun(w, T0, T0 + 65 * MIN);
  assert.deepEqual(got.map((x) => [x.at, x.kind]), [[30, "check"], [45, "up"], [60, "check"]]);
  assert.equal(got[1].words, "You've been working on Draft the garden plan for 45 minutes");
  const c = w.sent(T0 + 10 * MIN).clock!;
  assert.equal(c.show, "timer"); assert.equal(c.est, 45); assert.equal(c.since, T0);
});

ok("the first real check-in asks Yes or No; the answer is kept; closing it keeps them on", () => {
  const w = world();
  w.work("tWrite", T0, true);
  const p = w.sent(T0 + 30 * MIN).progress!;
  assert.equal(p.ask, true);
  assert.equal(P.buzzWords(p, P.buzzDue(p, T0 + 30 * MIN)!).ask, "Keep check-ins on?");
  // The card appears: the Mac records "on" (IslandProgress.swift), so closing it with Esc leaves them on and never asks again.
  w.st.island = { ...w.st.island, ...P.progressAskPatch("on", w.st.island) };
  assert.equal(w.sent(T0 + 31 * MIN).progress!.ask, false);
  assert.equal(macRun(w, T0 + 36 * MIN, T0 + 62 * MIN).length, 1, "the next one still comes");
  // No: switched off and remembered.
  w.st.island = { ...w.st.island, ...P.progressAskPatch("disable", w.st.island) };
  assert.equal(w.sent(T0 + 70 * MIN).progress, null);
  assert.equal(I.islandPrefs(w.st.island).progress.on, false);
});

ok("Stop: nothing more; switching tasks: the new task starts again from its own first check-in", () => {
  const w = world();
  w.work("tWrite", T0, true);
  w.stop("tWrite", T0 + 20 * MIN);
  assert.equal(w.sent(T0 + 21 * MIN).progress, null);
  w.work("tCall", T0 + 20 * MIN, true);
  const got = macRun(w, T0 + 20 * MIN, T0 + 55 * MIN);
  assert.deepEqual(got.map((x) => x.at), [30]);
  assert.equal(w.sent(T0 + 50 * MIN).progress!.title, "Sort the seed packets");
});

ok("the explicit interval and Off are kept", () => {
  const w = world({ island: { progress: { on: true, every: 45 } } });
  w.work("tWrite", T0, true);
  assert.deepEqual(macRun(w, T0, T0 + 95 * MIN).map((x) => x.at), [45, 90]);
  const off = world({ island: { progress: { on: false } } });
  off.work("tWrite", T0, true);
  assert.equal(off.sent(T0 + 30 * MIN).progress, null);
  assert.ok(off.sent(T0 + 30 * MIN).clock, "the timer display is its own choice");
});

// Master 1.80 (the developer, 1 Dec 2026): check-ins and the island timer stay on in Do Not Disturb. The only automatic holds are a meeting on now
// and private mode; DND holds them only with "Hold island check-ins" switched on (Do Not Disturb settings). The Mac's gate
// (IslandProgressCore.blocked, the same order as buzzBlocked) is run here with what the page sends.
const DND = { on: true, until: 0, mute: { island: true, sounds: true } };
/** The Mac's 5 second poll through its gate: quiet and priv from the page, a meeting on now from `meeting`. */
function macGate(w: ReturnType<typeof world>, from: number, to: number, o: { dndOn?: boolean; meeting?: boolean } = {}) {
  const done = new Set<string>(), out: { at: number; calm: boolean }[] = [];
  for (let t = from; t <= to; t += 5_000) {
    const p = w.sent(t, o.dndOn === true).progress;
    if (!p) continue;
    const b = P.buzzDue(p, t, done);
    if (!b) continue;
    const why = P.buzzBlocked({ islandOff: false, away: false, hidden: false, meeting: o.meeting === true, priv: p.priv, quiet: p.quiet, idle: false, takeover: false, busy: false });
    if (why) continue;
    b.keys.forEach((k) => done.add(k));
    out.push({ at: Math.round((t - from) / MIN), calm: p.through && o.dndOn === true });
  }
  return out;
}

ok("Do Not Disturb on (island pop muted): the check-in still comes, calmly (the 1 Dec root cause is gone by default)", () => {
  const w = world({ dnd: DND });
  w.work("tWrite", T0, true);
  const p = w.sent(T0 + 30 * MIN, true).progress!;
  assert.equal(p.quiet, false); assert.equal(p.through, true); assert.equal(p.priv, false);
  assert.equal(C.clockPrefs(undefined).dndHold, false, "the hold switch is off by default");
  assert.deepEqual(macGate(w, T0, T0 + 35 * MIN, { dndOn: true }), [{ at: 30, calm: true }]);
  assert.ok(w.sent(T0 + 30 * MIN, true).clock, "the island timer stays on too");
});

ok("a meeting on now: no check-in", () => {
  const w = world({ dnd: DND });
  w.work("tWrite", T0, true);
  assert.deepEqual(macGate(w, T0, T0 + 40 * MIN, { dndOn: true, meeting: true }), []);
  assert.deepEqual(macGate(w, T0, T0 + 40 * MIN, { meeting: true }), []);
});

ok("private mode: no check-in (the timer still shows)", () => {
  const w = world({ priv: true });
  w.work("tWrite", T0, true);
  const p = w.sent(T0 + 30 * MIN).progress!;
  assert.equal(p.priv, true);
  assert.deepEqual(macGate(w, T0, T0 + 40 * MIN), []);
  assert.ok(w.sent(T0 + 30 * MIN).clock);
});

ok("Hold island check-ins switched on in the Do Not Disturb settings: none while DND is on, back as soon as it is off", () => {
  const w = world({ dnd: DND, clock: { dndHold: true } });
  w.work("tWrite", T0, true);
  const p = w.sent(T0 + 30 * MIN, true).progress!;
  assert.equal(p.quiet, true); assert.equal(p.through, false);
  assert.deepEqual(macGate(w, T0, T0 + 40 * MIN, { dndOn: true }), []);
  assert.deepEqual(macGate(w, T0, T0 + 35 * MIN), [{ at: 30, calm: false }], "DND off: it comes as usual");
});

ok("the Hold island check-ins switch lives in the Do Not Disturb settings (Mac), not under the island timer", () => {
  const dnd = readFileSync(new URL("../src/views/DndSettings.tsx", import.meta.url), "utf8");
  assert.match(dnd, /\{MASTER_MAC && !PHONE && <HoldCheckIns st=\{st\} \/>\}/);
  assert.match(dnd, /\{MASTER_MAC && !PHONE && <DndIslandSwitch st=\{st\} \/>\}/, "next to the moon on the island switch");
  // Saved through the Tab list's own save: on a Mac this screen opens in the Tab list, which may not write settings itself
  // (src/master.ts setMirrorWriter refuses the kind). The main page's cleanLooks carries the key's other fields (clockWrite).
  assert.match(dnd, /taskMapActions\.looks\(\{ islandClock: \{ dndHold: !hold \} \}\)/);
  assert.doesNotMatch(dnd, /saveSettings/, "never a settings write of its own from the Tab list");
  const ps = readFileSync(new URL("../src/master.ts", import.meta.url), "utf8");
  assert.match(ps, /const c = clockChange\(p\.islandClock\); if \(c\) o\.islandClock = clockWrite\(settings\(vaultStore\.get\(\)\)\?\.data\.islandClock, c\);/, "the main page keeps the key's other fields");
  assert.equal(C.clockChange({ dndHold: true })?.dndHold, true, "the bridge lets the hold through");
  assert.equal(C.clockChange({ dndHold: false })?.dndHold, false);
  assert.match(dnd, /role="switch" aria-checked=\{hold\}/);
  const clock = readFileSync(new URL("../src/views/IslandClockSettings.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(clock, /\.through\b|save\(\{ through/);
});

ok("a check-in held a moment (another card out) still names the step, not the late minute", () => {
  const w = world();
  w.work("tWrite", T0, true);
  const got = macRun(w, T0, T0 + 40 * MIN, (t) => t < T0 + 33 * MIN);
  assert.deepEqual(got.map((x) => x.at), [33]);
  assert.equal(got[0].words, "You've been working on Draft the garden plan for 30 minutes");
});

ok("a page reload in the same Master run keeps the task's local clock (sessionStorage), sign out clears it", () => {
  let kept: unknown = null;
  const keep = { load: () => kept, save: (v: unknown) => { kept = JSON.parse(JSON.stringify(v)); } };
  const a = P.localProgressClock(keep);
  a("acct-1", ["tWrite"], T0);
  const b = P.localProgressClock(keep);   // the page again
  assert.equal(b("acct-1", ["tWrite"], T0 + 10 * MIN).get("tWrite"), T0);
  assert.equal(b("acct-2", ["tWrite"], T0 + 11 * MIN).get("tWrite"), T0 + 11 * MIN, "another account starts again");
  b(null, [], T0 + 12 * MIN);
  assert.equal(kept, null);
  assert.ok(!JSON.stringify(kept ?? "").includes("garden"), "never a title");
});

ok("the island's stopwatch: any task, also with no expected time, once a stopwatch is on", () => {
  const w = world({ clock: { on: true, kind: "watch", watch: "flip" } });
  w.work("tWrite", T0, true);
  const c = w.sent(T0 + 5 * MIN).clock!;
  assert.equal(c.show, "watch"); assert.equal(c.watch, "flip"); assert.equal(c.since, T0); assert.equal(c.est, 0);
  const d = world();
  d.work("tWrite", T0, true);
  assert.equal(d.sent(T0 + 5 * MIN).clock!.show, null, "by default nothing on a task with no expected time: Turn on timer");
  assert.equal(world().sent(T0).clock, null, "no task being worked on: no clock");
});

ok("a dimmed next up task is not being worked on: no check-ins, no clock", () => {
  const w = world();
  const out = w.sent(T0 + 40 * MIN);
  assert.equal(out.progress, null); assert.equal(out.clock, null);
});

ok("no task titles in the clock part (the Mac names the task from the island's own state)", () => {
  const w = world({ clock: { on: true } });
  w.work("tWrite", T0, true);
  assert.ok(!JSON.stringify(w.sent(T0 + MIN).clock).includes("garden"));
});

ok("src/island.ts sends both parts and saves the clock's changes from the Mac", () => {
  const s = readFileSync(new URL("../src/island.ts", import.meta.url), "utf8");
  assert.match(s, /m\.action === "clock"/);
  assert.match(s, /clockWrite\(st\?\.islandClock, change\)/);
  assert.match(s, /sessionStorage/);
  void C;
});
console.log(`\n${n} passed`);
