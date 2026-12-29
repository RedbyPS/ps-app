// Run: node --experimental-strip-types tests/due-group.test.ts
// Master 1.90 (the developer, 15 Dec 2026): the Mac shows Priority 1 alarms due at the same moment on ONE card, as the phone rings them as one
// alarm (ps-gos GymClock priority batch). The Mac does it from the plan it already gets (ps-mac Sources/RemMath.swift groupable and
// groupKey: `one`, `ring`, a "p" + 11 id, and the same `date`, `at` and `tz`), and its one typed yes sends the usual remAct done
// once per task. Nothing in src changes. This pins the parts of the plan and of applyAct that the Mac relies on. Fictional tasks.
import assert from "node:assert/strict";
const R = await import("../src/core/remind.ts");
const D = await import("../src/core/duealerts.ts");

let n = 0;
const ok = (name: string, fn: () => unknown) => { fn(); n++; console.log("ok -", name); };
const TB = "Asia/Dubai";
const tb = (day: string, hm: string) => Date.parse(`${day}T${hm}:00+04:00`);
const M = 60_000, H = 60 * M;
const end = tb("2026-12-15", "00:00");
const ctx = { now: tb("2026-12-14", "23:00"), tz: TB, dayEndAfter: () => end, dayEndAtOrBefore: () => end - 24 * H };
type DueTask = import("../src/core/duealerts.ts").DueTask;
const p1 = (id: string, dueAt = end): DueTask => ({ id, title: `Fictional ${id}`, kind: "p1", dueAt, start: dueAt - 24 * H });
const FOUR = ["ta", "tb", "tc", "td"].map((id) => p1(id));
// The Mac's rule, as in Sources/RemMath.swift.
const P1_ID = /^p[a-z0-9]{11}$/;
type Item = import("../src/core/remind.ts").PlanItem;
const groupable = (i: Item) => i.one === true && i.ring === true && P1_ID.test(i.id);
const key = (i: Item) => `${i.date}|${i.at}|${i.tz}`;

ok("four Priority 1 tasks due together: four Mac items with one key", () => {
  const { items } = D.dueP1Items(FOUR, null, true, ctx, { lead: 50 });
  assert.equal(items.length, 4);
  assert.ok(items.every(groupable));
  assert.equal(new Set(items.map(key)).size, 1);
  assert.equal(key(items[0]), `2026-12-14|23:10|${TB}`);
  assert.equal(new Set(items.map((i) => i.id)).size, 4, "each keeps its own occurrence id");
  assert.deepEqual(items.map((i) => i.task), ["ta", "tb", "tc", "td"]);
  assert.ok(items.every((i) => i.word === "yes" && i.click === false && i.open === ""));
});
ok("the phone's rings for them share one moment and day (its priority batch)", () => {
  const { items, rings } = D.dueP1Items(FOUR, null, true, ctx, { lead: 50 });
  assert.equal(new Set(rings.map((r) => `${r.at}|${r.day}`)).size, 1);
  assert.deepEqual(rings.map((r) => r.id), items.map((i) => i.id), "the same ids on both devices");
  assert.ok(rings.every((r) => r.one && P1_ID.test(r.id)));
});
ok("a different moment is a different key", () => {
  const { items } = D.dueP1Items([...FOUR, p1("te", end - 40 * M)], null, true, ctx, { lead: 50 });
  assert.equal(new Set(items.map(key)).size, 2);
  assert.equal(items.filter((i) => i.at === "22:30").length, 1);
});
ok("another lead moves all four together", () => {
  const { items } = D.dueP1Items(FOUR, null, true, ctx, { lead: 60 });
  assert.equal(new Set(items.map(key)).size, 1);
  assert.equal(items[0].at, "23:00");
});
ok("the P1 plan item keeps its keys (no new field for the Mac)", () => {
  const { items } = D.dueP1Items(FOUR, null, true, ctx, { lead: 50 });
  assert.deepEqual(Object.keys(items[0]).sort(), ["accent", "at", "bg", "click", "date", "days", "done", "id", "ink", "later", "on", "one", "open", "pill",
    "ring", "snooze", "snoozeUntil", "sound", "stateAt", "task", "text", "tz", "until", "vol", "word", "yes"].sort());
});
ok("nags are never groupable", () => {
  const dated = [{ id: "tf", title: "Fictional tf", kind: "dated" as const, dueAt: end }, { id: "tg", title: "Fictional tg", kind: "dated" as const, dueAt: end }];
  const nags = D.dueNagItems(dated, null, true, ctx);
  assert.equal(nags.length, 2);
  assert.ok(nags.every((i) => !groupable(i) && i.id.startsWith("n")));
});
ok("list reminders, alarms and reminders on tasks are never groupable", () => {
  const rec = { ...R.emptyRemind(), list: [
    R.cleanReminder({ id: "ab12cd34", at: "23:10", until: "23:20", alarm: true })!,
    R.cleanReminder({ id: "ef56gh78", at: "23:10", until: "23:40" })!,
    R.cleanReminder({ id: "ij90kl12", at: "23:10", until: "23:40", task: "ta", date: "2026-12-14" })!,
  ] };
  const plan = R.remPlan(rec, true, { tasks: new Map(), now: ctx.now, deviceTz: TB });
  assert.equal(plan.items.length, 3);
  assert.ok(plan.items.every((i) => !groupable(i)));
  assert.match(R.freshId(rec, () => 0.5), /^[a-z0-9]{8}$/, "made ids are 8 long, never a P1 id");
});
ok("one remAct done per task: four answers kept, each on its own id and day", () => {
  const { items } = D.dueP1Items(FOUR, null, true, ctx, { lead: 50 });
  const at = tb("2026-12-14", "23:11");
  let rec = R.emptyRemind();
  for (const i of items) rec = R.applyAct(rec, { type: "remAct", id: i.id, act: "done", day: i.date, at, by: "mac" }) ?? rec;
  assert.equal(Object.keys(rec.auto ?? {}).length, 4);
  for (const i of items) assert.deepEqual(rec.auto![i.id], { done: "2026-12-14", at, by: "mac" });
  // The next plan carries them: the Mac's card stays closed and the phone's rings stop.
  const next = D.dueP1Items(FOUR, rec, true, { ...ctx, now: at + M }, { lead: 50 });
  assert.ok(next.items.every((i) => i.done === "2026-12-14" && i.stateAt === at));
  assert.equal(next.rings.length, 0);
});
ok("an older answer replayed never undoes a newer one", () => {
  const { items } = D.dueP1Items(FOUR, null, true, ctx, { lead: 50 });
  const at = tb("2026-12-14", "23:11");
  const rec = R.applyAct(R.emptyRemind(), { id: items[0].id, act: "done", day: "2026-12-14", at, by: "phone" })!;
  assert.equal(R.applyAct(rec, { id: items[0].id, act: "done", day: "2026-12-14", at: at - 5 * M, by: "mac" }), null);
  assert.equal(R.applyAct(rec, { id: items[0].id, act: "done", day: "2026-12-14", at, by: "mac" }), null, "the same answer twice changes nothing");
});
ok("acknowledging the four never ticks their tasks", () => {
  const { items } = D.dueP1Items(FOUR, null, true, ctx, { lead: 50 });
  assert.ok(items.every((i) => D.autoTask(items, i.id) === null));
});

console.log(`\n${n} passed`);
