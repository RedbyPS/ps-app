// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/settings-off-stops.test.ts
// 24 Dec 2026: on the Mac, Off for Rewind and for Next task suggestions never reached the vault, so both kept writing. Now that Off arrives
// (tests/settings-saves.test.ts), this shows it stops them: the same real code (src/rewind.ts, src/core/timesave.ts), the same made up day, first
// on and writing, then off and not one write more, not even of what was already waiting. FICTIONAL data only.
import assert from "node:assert/strict";
import { bundle, fakeBrowser } from "./fakevault-bundle.ts";
fakeBrowser();
const wait = globalThis.setTimeout.bind(globalThis), G = globalThis as unknown as Record<string, unknown>;
G.setTimeout = (f: () => void, ms = 0) => wait(f, ms > 1000 ? 5 : ms);   // the app's long waits (20 s, 30 min) pass at once
G.navigator ??= { onLine: true };
const W = await bundle(["export * as RW from ROOT/src/rewind.ts;", "export * as TS from ROOT/src/core/timesave.ts;", "export * as A from ROOT/src/core/actions.ts;", "export { setFeatureContext } from ROOT/src/core/features.ts;"]) as { V: { F: { puts: number; opts: { kind: string }[]; snap: { docs: Map<string, { kind: string; data: Record<string, unknown> }> } }; load(d: object[], x?: object): void }; RW: Record<string, (...a: never[]) => Promise<unknown>>; TS: Record<string, (...a: never[]) => unknown>; A: { saveSettings(p: object): Promise<void>; setTodoDone(id: string, done: boolean, o?: object): Promise<unknown> }; setFeatureContext(a: string, m: undefined): void };
W.setFeatureContext("other", undefined);   // anyone signed in: every shared feature at its default
const { V, RW, TS, A } = W, now = new Date().toISOString(), today = now.slice(0, 10);
const rec = (id: string, kind: string, data: object) => ({ id, kind, ws: null, author: null, updatedAt: now, data });
const day = () => [rec("s", "settings", { ownerName: "Sam", autoLockMin: 15, autoReset: "off", theme: "system", timeEst: { est: true, track: true } }), rec("t1", "todo", { title: "Water the plants", type: "once", done: true, doneAt: now, order: 1, due: null, createdAt: today, source: "manual" }),
  rec("t2", "todo", { title: "Paint the fence", type: "once", done: false, order: 2, due: null, createdAt: today, source: "manual" }), rec("t3", "todo", { title: "Call the plumber", type: "once", done: false, order: 3, due: null, createdAt: today, source: "manual" }), rec("t4", "todo", { title: "Post the parcel", type: "once", done: false, order: 4, due: null, createdAt: today, source: "manual" })];
const wrote = (kind: string) => V.F.opts.filter((o) => o.kind === kind).length, settle = async (ms = 120) => { await new Promise((r) => wait(r, ms)); };

// ---------- Rewind ----------
V.load(day()); (RW.startRewind as () => unknown)(); await settle();
const first = wrote("rwd"); assert.ok(first > 0, "on: it writes the year record");
await (RW.rewindAddMoney as unknown as (l: unknown) => Promise<void>)([{ m: today.slice(0, 7), n: 1200, cur: "USD" }]); await settle();
await (RW.setRewindOn as unknown as (on: boolean) => Promise<void>)(false); await settle();   // what the main page runs when the Tab list says Off
assert.equal((V.F.snap.docs.get("s")!.data.rewind as { on: boolean }).on, false, "Off is in the record");
const atOff = wrote("rwd");
(RW.rewindActive as () => unknown)(); (RW.rewindAys as unknown as (t: object) => void)({ prompts: 5, passes: 2 });
await (RW.rewindAddMoney as unknown as (l: unknown) => Promise<void>)([{ m: today.slice(0, 7), n: 5000, cur: "USD" }]);
await A.saveSettings({ tmScale: 90 }); await settle(200);
assert.equal(wrote("rwd"), atOff, "off: nothing more is written, whatever happens");
console.log(`ok - Rewind: ${first} writes while on, 0 after Off`);
// Delete on the main page (the Tab list's own hand over is in settings-saves): the records go, and the start is now.
assert.ok([...V.F.snap.docs.values()].some((d) => d.kind === "rwd")); await (RW.deleteRewind as () => Promise<number>)();
assert.ok(![...V.F.snap.docs.values()].some((d) => d.kind === "rwd"), "every Rewind record is gone"); assert.ok(Date.parse((V.F.snap.docs.get("s")!.data.rewind as { since: string }).since) > Date.now() - 5000);
console.log("ok - Delete my Rewind data: every record gone");

// ---------- Next task suggestions ----------
const intel = () => (TS.intelOn as () => boolean)();
V.load(day()); assert.equal(intel(), true, "on: the recorder runs");
/** The runs the recorder holds (Time spent has its own switch and keeps its own record of the same kind). */
const runs = () => [...V.F.snap.docs.values()].filter((d) => d.kind === "ttime" && d.data.t === "runs").reduce((n, d) => n + Object.keys(d.data.r as object).length, 0); let ahead = 0; const Real = Date;
G.Date = class extends Real { constructor(...a: unknown[]) { super(...(a.length ? a : [Real.now() + ahead]) as []); } static now() { return Real.now() + ahead; } };
/** Start a task, work on it for twelve minutes, tick it: what the recorder keeps a run of. */
const work = async (id: string) => { await (TS.clockStart as unknown as (...a: unknown[]) => Promise<void>)(id, undefined, undefined, undefined, "t"); ahead += 12 * 60_000; await A.saveSettings({ tmScale: 80 + ahead / 720_000 }); await A.setTodoDone(id, true, { tap: true }); await settle(80); await (TS.timeIdle as () => Promise<void>)(); };
await work("t2"); const runsOn = runs(); assert.ok(runsOn > 0, "on: a run is kept");
await A.saveSettings({ intel: { on: false } }); assert.equal(intel(), false, "Off: the recorder says no");
const at = runs(); await work("t3"); await work("t4");
assert.equal(runs(), at, "off: not one run more");
console.log(`ok - Next task suggestions: ${runsOn} run(s) kept while on, 0 after Off`);
process.exit(0);
