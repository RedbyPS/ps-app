// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/endday-flow.test.ts
// Ending the day, one honest flow (Master, 23 Dec 2026): what a screen that asked is told, what the island card says, and two mistakes in
// views/TaskMap.tsx that must not come back. The drawn page itself: tests/brave/ (off by default, a muted Brave). Fictional data.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bundle, fakeBrowser, root } from "./fakevault-bundle.ts";

const RealDate = Date, NOW = RealDate.parse("2026-12-02T09:30:00Z"), KEY = "2026-12-02T08:00:00.000Z";
class FakeDate extends RealDate { constructor(...a: unknown[]) { if (a.length === 0) super(NOW); else super(...(a as [string])); } static now() { return NOW; } }
(globalThis as { Date: DateConstructor }).Date = FakeDate as unknown as DateConstructor;
fakeBrowser(new Map([["ps-cd-since", String(RealDate.parse("2026-01-01T00:00:00Z"))]]));
const M = await bundle([
  "export { closeDay, endRun, eodBusy, eodGate, setEodLog, EOD_WORDS, _resetEndDayForTests } from ROOT/src/endday.ts;",
  "export { currentCard, dayView } from ROOT/src/daycount.ts;",
  "export { setFeatureContext } from ROOT/src/core/features.ts;",
  "export { setActiveProject, RED_PROJECT_URL } from ROOT/src/core/project.ts;",
]);
M.setActiveProject({ url: M.RED_PROJECT_URL, key: "fixture", custom: false, red: true, ref: "fixture", setupCode: null, schema: "public" });
M.setFeatureContext("red", {});
function start(rules: unknown[] = []) {
  M._resetEndDayForTests(); M.V.F.failPuts = false; M.V.F.hold = null;
  M.V.load([{ id: "settings-1", kind: "settings", ws: null, author: null, updatedAt: null, data: { tmHomeTz: "Asia/Dubai", countdown: { on: true, mode: "daily", at: "12:00", tz: "Asia/Dubai" }, autoReset: "off", rules } },
    { id: "d1", kind: "todo", ws: null, author: null, updatedAt: null, data: { title: "Fictional secret title", type: "daily", done: true, doneAt: "2026-12-02T06:00:00Z", order: 1, createdAt: "2026-11-20T00:00:00Z" } }]);
}
const RULE = [{ id: "r1", text: "Fictional secret rule", createdAt: "2026-11-01" }];
const card = () => M.currentCard(M.V.F.snap, M.dayView(M.V.F.snap, NOW), NOW);
let n = 0; const ok = async (name: string, f: () => unknown) => { await f(); n++; console.log("ok " + name); };

await ok("a screen hears the real result, and only then", async () => {
  start(); let let_go!: () => void; M.V.F.hold = () => new Promise<void>((r) => { let_go = r; });
  const run = M.endRun(M.closeDay({ via: "button" })); let heard: unknown = null; void run.done.then((r: unknown) => { heard = r; });
  await new Promise((r) => setTimeout(r, 30)); assert.equal(heard, null, "nothing said while the save is held"); assert.equal(M.eodBusy.get(), KEY);
  M.V.F.hold = null; let_go(); assert.deepEqual(await run.done, { ok: true, msg: null }); await Promise.resolve(); assert.equal(M.eodBusy.get(), null);
});
await ok("a failure comes with its words; a screen that let go leaves it to the list", async () => {
  start(); M.V.F.failPuts = true; let left = 0;
  const held = M.endRun(M.closeDay({ via: "button" }), () => { left++; }); held.hold();
  const r = await held.done; assert.equal(r.ok, false); assert.match(r.msg, /Your day did not end/); await new Promise((x) => setTimeout(x, 5)); assert.equal(left, 0);
  const gone = M.endRun(M.closeDay({ via: "button" }), () => { left++; }); gone.hold(); gone.letGo(); await gone.done; await new Promise((x) => setTimeout(x, 5)); assert.equal(left, 1);
  assert.deepEqual(await M.endRun(Promise.reject(new Error("x"))).done, { ok: false, msg: M.EOD_WORDS.failed });
});
await ok("the island card: with rules it says so and never that the day is ending; while it really saves it does", async () => {
  start(RULE); assert.equal(card().check, true); assert.equal(card().closing, false); assert.equal(card().note, undefined);
  M.eodGate.set(KEY); assert.equal(card().note, "Finish your rule check in Master."); assert.equal(card().closing, false);
  M.eodBusy.set(KEY); assert.equal(card().closing, true); assert.equal(card().note, "Ending your day…"); assert.equal(card().check, undefined); M.eodBusy.set(null);
  start(); assert.equal(card().check, undefined, "no rules: Yes ends the day as before");
});
await ok("the log lines carry times only", async () => {
  start(RULE); const lines: string[] = []; M.setEodLog((x: string) => lines.push(x)); await M.closeDay({ via: "button" }); M.setEodLog(null);
  assert.equal(lines.length, 2, lines.join()); for (const l of lines) { assert.match(l, /^end day: /); assert.doesNotMatch(l, /secret|r1|d1/); }
});
const tm = readFileSync(root + "src/views/TaskMap.tsx", "utf8"), host = tm.slice(tm.indexOf("function useEodHost"), tm.indexOf("// ---------- Add a task: a window"));
await ok("the list takes its place after it is drawn, never while (every second opening heard nothing in 1.80 to 1.93)", () => {
  assert.doesNotMatch(tm, /useState\(\(\) => \{ if \(\w+\) return false; \w+ = true/); assert.match(host, /useLayoutEffect\(\(\) => \{ setEodHosts\(\[\.\.\.eodHosts, me\]\)/);
});
await ok("neighbours have keys of their own (an equal pair left the question on the screen)", () => {
  assert.match(host, /<EndDayCard key=\{`ask\$\{/); assert.match(host, /<div key=\{`dawn\$\{/);
});
await ok("nothing on the list says it ended before the save: ticks and Ended wait for the result", () => {
  const press = tm.slice(tm.indexOf("function endDayNow("), tm.indexOf("/** End day once the rule book"));
  assert.doesNotMatch(press, /tickPend\.clear|clearPend\.clear|sfx\.done/); assert.match(press, /reset: true, waiting: true/); assert.match(tm, /useUndo\(\)\.filter\(\(x\) => !x\.waiting\)/);
});
console.log(`${n} passed, 0 failed`);
