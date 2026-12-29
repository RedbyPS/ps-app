// Master 1.92: repeating tasks take the whole priority range (the developer: "Every day tasks only allow Priority 1 or No priority").
// Pure checks: Add (quick add's options), Edit (levelMove), sections and numbers (core/groups.ts tabLists, core/prio.ts),
// a Reset round, Completed, the write normaliser (core/repeat.ts writeDailyPriority), old records, the CRM API and the
// Priority 1 clocks (never on a numbered repeat). Run: node --experimental-strip-types tests/repeat-priority-v192.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tabLists, planMove } from "../src/core/groups.ts";
import type { Doc, Todo } from "../src/core/model.ts";
import { levelMove, levelPick, placeInLevel, prioNumbers, taskPriority } from "../src/core/prio.ts";
import { addShape, quickDefaults, repeatRank } from "../src/core/quickadd.ts";
import { readDailyPriority, resetPatch, writeDailyPriority } from "../src/core/repeat.ts";
import { REPEAT_NO_RANK, isRepeatListed, isRepeatRanked, repeatRankPatch, setRepeatP1Gate } from "../src/core/repeatp1.ts";
import { isCompleted, cleanTodoData } from "../src/core/completed.ts";
import { p1Deadline } from "../src/core/daycount.ts";
import { handleCrmApi } from "../src/core/crmapi.ts";
import { DEFAULT_SCOPES, type ApiStore } from "../src/core/taskapi.ts";

let passed = 0;
const tests: [string, () => void | Promise<void>][] = [];
const ok = (name: string, fn: () => void | Promise<void>) => tests.push([name, fn]);

const T = "2026-12-18";
const doc = (id: string, data: Partial<Todo>): Doc<Todo> => ({ id, kind: "todo", ws: null, author: null, updatedAt: null, data: { title: id, type: "once", done: false, order: 0, ...data } as Todo });
// The one-off list the developer sees: P1, then P2 (fixed), P3 (alone), P4 (fixed): levelPick's max is then 5.
const base = () => [
  doc("a", { p1: true, order: 0 }),
  doc("b", { prioGroup: "fixed-2", order: 1 }),
  doc("c", { order: 2 }),
  doc("d", { prioGroup: "fixed-4", order: 3 }),
];
const items = (l: Doc<Todo>[]) => l.map((d) => ({ id: d.id, ...d.data }));
const nums = (l: Doc<Todo>[]) => prioNumbers(l.map((d) => ({ id: d.id, p1: d.data.p1 === true, unranked: d.data.unranked === true, prioGroup: d.data.prioGroup ?? null })));
let n = 0;
const tag = () => `lt${++n}`;
/** Add task's numbered repeat (views/TaskMap.tsx AddTaskWindow add): the same steps, on plain data. */
function addRepeat(all: Doc<Todo>[], id: string, rplace: number | null | undefined, kind: "daily" | "repeat" = "daily", p1 = false) {
  const o = { ...quickDefaults(T), kind, p1, rplace };
  const sh = addShape(o, true);
  const ranked = tabLists(all, [], T).ranked;
  const max = levelPick(items(ranked)).max;
  const rn = sh.type === "daily" && !sh.p1 ? repeatRank(o, true) : null;
  const rlv = rn != null ? placeInLevel(items(ranked), Math.min(rn, max), tag) : null;
  const rp = rlv ? repeatRankPatch(rlv, tag) : null;
  const out = all.map((d) => (rlv?.pair && d.id === rlv.pair.id ? doc(d.id, { ...d.data, prioGroup: rlv.pair.prioGroup }) : d));
  const data: Partial<Todo> = { type: sh.type, p1: sh.p1, ...(kind === "repeat" ? { repeat: { every: 1, unit: "week", from: T }, due: T } : {}),
    ...(rp ? { order: rp.order, prioGroup: rp.prioGroup, dailyRank: true } : { order: 99 }) };
  return [...out, doc(id, writeDailyPriority(data as Todo))];
}
const section = (all: Doc<Todo>[], id: string, today = T) => {
  const l = tabLists(all, [], today);
  return l.p1.some((d) => d.id === id) ? "p1" : l.prio.some((d) => d.id === id) ? "prio" : l.daily.some((d) => d.id === id) ? "daily" : "none";
};
const numberOf = (all: Doc<Todo>[], id: string, today = T) => nums(tabLists(all, [], today).ranked).get(id) ?? null;

setRepeatP1Gate(() => true);

// ---------- Add ----------
ok("Add: Every day and Repeat at P2, P3 and the highest number land in Priorities with that number", () => {
  for (const kind of ["daily", "repeat"] as const) {
    const max = levelPick(items(tabLists(base(), [], T).ranked)).max;
    assert.equal(max, 5, "P2, P3 and P4 are taken: the highest pick is P5");
    for (const want of [2, 3, max]) {
      const all = addRepeat(base(), "r", want, kind);
      assert.equal(section(all, "r"), "prio", `${kind} P${want}: Priorities`);
      assert.equal(numberOf(all, "r"), want, `${kind} P${want}: its number`);
      assert.equal(taskPriority(all.find((d) => d.id === "r")!, tabLists(all, [], T).ranked), want, `${kind} P${want}: the editors read it back`);
      const r = all.find((d) => d.id === "r")!.data;
      assert.equal(r.dailyRank, true);
      assert.ok(typeof r.prioGroup === "string" && r.prioGroup, "always a level tag, also for a level of its own at the end");
      assert.equal(r.p1, false);
    }
  }
  // The one-offs keep their numbers (a repeat joining P3 makes c and r one P3 group, nothing moves down).
  const all = addRepeat(base(), "r", 3);
  assert.deepEqual(["b", "c", "d"].map((id) => numberOf(all, id)), [2, 3, 4]);
});
ok("Add: Priority 1 and no priority stay as before", () => {
  const p1 = addRepeat(base(), "r", undefined, "daily", true);
  assert.equal(section(p1, "r"), "p1");
  assert.equal(p1.find((d) => d.id === "r")!.data.dailyRank, undefined);
  assert.equal(repeatRank({ ...quickDefaults(T), kind: "daily", p1: true, rplace: 3 }, true), null, "Priority 1 wins over a number");
  const none = addRepeat(base(), "r", undefined);
  assert.equal(section(none, "r"), "daily");
  assert.equal(numberOf(none, "r"), null);
  assert.equal(repeatRank(quickDefaults(T), true), null, "a one-off never takes the repeat number");
  assert.equal(repeatRank({ ...quickDefaults(T), kind: "daily", rplace: 3 }, false), null, "switch off: no number, as in 1.91");
  assert.equal(repeatRank({ ...quickDefaults(T), kind: "daily" }, true), null, "a repeating task starts with no priority");
  assert.equal(quickDefaults(T).place, 2, "the one-off default is still Priority 2");
});

// ---------- Edit ----------
ok("Edit: an Every day task given P3, then P2, then the highest, then No priority", () => {
  let all = [...base(), doc("r", { type: "daily", order: 50 })];
  const edit = (level: number | null) => {
    const ranked = tabLists(all, [], T).ranked;
    if (level === null) { all = all.map((d) => (d.id === "r" ? doc("r", writeDailyPriority({ ...d.data, ...REPEAT_NO_RANK } as Todo)) : d)); return; }
    const e = levelMove(items(ranked), "r", level, tag);
    assert.ok(e, `P${level} moves it`);
    all = all.map((d) => (d.id === "r" ? doc("r", writeDailyPriority({ ...d.data, ...repeatRankPatch(e, tag) } as Todo)) : e.pair && d.id === e.pair.id ? doc(d.id, { ...d.data, prioGroup: e.pair.prioGroup }) : d));
  };
  edit(3); assert.equal(section(all, "r"), "prio"); assert.equal(numberOf(all, "r"), 3);
  edit(2); assert.equal(numberOf(all, "r"), 2);
  const max = levelPick(items(tabLists(all, [], T).ranked), "r").max;
  edit(max); assert.equal(numberOf(all, "r"), max);
  edit(null);
  assert.equal(section(all, "r"), "daily");
  const r = all.find((d) => d.id === "r")!.data;
  assert.equal(r.dailyRank, undefined, "the mark goes with the number");
  assert.equal(r.prioGroup, null);
});
ok("Edit: Priority 1 on a numbered repeat takes the number off; the one-offs keep theirs", () => {
  const all = addRepeat(base(), "r", 3);
  const r = all.find((d) => d.id === "r")!;
  const p1 = writeDailyPriority({ ...r.data, p1: true, prioGroup: null } as Todo);
  assert.equal(p1.dailyRank, undefined);
  const next = all.map((d) => (d.id === "r" ? doc("r", p1) : d));
  assert.equal(section(next, "r"), "p1");
  assert.deepEqual(["b", "c", "d"].map((id) => numberOf(next, id)), [2, 3, 4]);
});

// ---------- a repeat round ----------
ok("Rollover: a numbered repeat keeps its number through tick, Reset and the next round; P1 and none as before", () => {
  for (const want of [2, 3, 5, null, "p1"] as const) {
    let all = addRepeat(base(), "r", want === "p1" ? undefined : want, "repeat", want === "p1");
    const before = { ...all.find((d) => d.id === "r")!.data };
    const shown = want === "p1" ? "p1" : want === null ? "daily" : "prio";
    assert.equal(section(all, "r"), shown, `${want}: shown on its day`);
    // Ticked: a listed repeat leaves the list and shows in Completed (as a repeating Priority 1 task did in 1.83).
    all = all.map((d) => (d.id === "r" ? doc("r", { ...d.data, done: true, doneAt: `${T}T10:00:00Z` }) : d));
    const done = all.find((d) => d.id === "r")!.data;
    assert.equal(isCompleted(done, Date.parse(`${T}T00:00:00Z`)), want !== null, `${want}: Completed`);
    if (want !== null) assert.equal(section(all, "r"), "none", `${want}: off the list once ticked`);
    // The Reset unticks it and moves it to next week's round.
    const p = resetPatch(done, T)!;
    assert.equal(p.due, "2026-12-25");
    all = all.map((d) => (d.id === "r" ? doc("r", writeDailyPriority({ ...d.data, ...p } as Todo)) : d));
    const after = all.find((d) => d.id === "r")!.data;
    for (const k of ["p1", "prioGroup", "dailyRank", "unranked", "order"] as const) assert.deepEqual(after[k], before[k], `${want}: ${k} kept through the Reset`);
    assert.equal(section(all, "r", T), "none", `${want}: waits out of sight until its next day`);
    assert.equal(section(all, "r", "2026-12-25"), shown, `${want}: back on its day`);
    if (typeof want === "number") assert.equal(numberOf(all, "r", "2026-12-25"), want, `P${want}: the same number`);
  }
});
ok("Every day rollover: an Every day P4 stays P4 after the Reset", () => {
  let all = addRepeat(base(), "r", 4);
  all = all.map((d) => (d.id === "r" ? doc("r", { ...d.data, done: true, doneAt: `${T}T10:00:00Z` }) : d));
  const p = resetPatch(all.find((d) => d.id === "r")!.data, T)!;
  all = all.map((d) => (d.id === "r" ? doc("r", writeDailyPriority({ ...d.data, ...p } as Todo)) : d));
  assert.equal(section(all, "r"), "prio");
  assert.equal(numberOf(all, "r"), 4);
});

// ---------- old records and the switch ----------
ok("Old records read exactly as before: daily with no priority, daily P1 (dailyP1), and a tag left on a one-off made repeating", () => {
  const plain = { type: "daily", title: "Gym", done: false, order: 5 } as Todo;
  assert.deepEqual(writeDailyPriority(plain), plain, "nothing written on a plain daily");
  assert.deepEqual(readDailyPriority(plain), plain);
  const oldP1 = { type: "daily", title: "Pay", done: false, order: 6, dailyP1: true } as Todo;
  assert.equal(readDailyPriority(oldP1).p1, true, "a 1.83 P1 daily still reads as P1");
  const stale = { type: "daily", title: "Was P3", done: true, doneAt: `${T}T09:00:00Z`, order: 7, prioGroup: "fixed-3" } as Todo;
  const all = [...base(), doc("plain", plain), doc("old", readDailyPriority(oldP1)), doc("stale", stale)];
  assert.equal(section(all, "plain"), "daily");
  assert.equal(section(all, "old"), "p1");
  assert.equal(section(all, "stale"), "daily", "an old tag with no mark stays in Every day, ticked, as in 1.91");
  assert.equal(isCompleted(stale, 0), false);
  assert.equal(isRepeatRanked(stale), false);
  assert.deepEqual(writeDailyPriority(stale), stale, "nothing new is written on it");
});
ok("Switch off (Repeating tasks in Priority 1): a numbered repeat shows in Every day, its fields kept", () => {
  const all = addRepeat(base(), "r", 3);
  setRepeatP1Gate(() => false);
  try {
    assert.equal(section(all, "r"), "daily");
    assert.equal(isRepeatListed(all.find((d) => d.id === "r")!.data), false);
  } finally { setRepeatP1Gate(() => true); }
  assert.equal(section(all, "r"), "prio");
});
ok("The mark only stays on a repeating task with a number", () => {
  const r = { type: "daily", title: "r", done: false, order: 1, prioGroup: "lx", dailyRank: true } as Todo;
  assert.equal(writeDailyPriority(r).dailyRank, true);
  for (const [why, p] of [["one-off", { type: "once" }], ["Priority 1", { p1: true }], ["no tag", { prioGroup: null }], ["no priority", { unranked: true }], ["taken off", { dailyRank: null }]] as const) {
    assert.equal(writeDailyPriority({ ...r, ...p } as Todo).dailyRank, undefined, why);
  }
  assert.equal(cleanTodoData({ ...r }).dailyRank, true, "Undo of a delete brings it back numbered");
  assert.equal(isRepeatRanked({ ...r, clientId: "c1" }), false, "a client's repeat keeps its own rule (core/groups.ts clientDaily)");
});

// ---------- sections and drags ----------
ok("Sort: the numbered repeat sits among the one-offs by its number, P1 group first, Every day untouched", () => {
  let all = addRepeat(base(), "r", 3);
  all = [...all, doc("e", { type: "daily", order: 1 })];
  const l = tabLists(all, [], T);
  assert.deepEqual(l.ranked.map((d) => d.id), ["a", "b", "c", "r", "d"]);
  assert.deepEqual(l.daily.map((d) => d.id), ["e"]);
});
ok("Drag: a numbered repeat dragged to Every day leaves its level", () => {
  const all = addRepeat(base(), "r", 3);
  const out = planMove(tabLists(all, [], T), { ids: ["r"], to: "daily", index: 0 });
  const p = out.find((x) => x.id === "r")!.patch;
  assert.equal(p.prioGroup, null);
  assert.equal(p.dailyRank, null);
  const moved = all.map((d) => (d.id === "r" ? doc("r", writeDailyPriority({ ...d.data, ...p } as Todo)) : d));
  assert.equal(section(moved, "r"), "daily");
});

// ---------- the Priority 1 clocks ----------
ok("No Priority 1 clock or alarm on a numbered repeat; a repeating P1 keeps its clock", () => {
  const now = Date.parse(`${T}T12:00:00Z`);
  const p3 = addRepeat(base(), "r", 3, "repeat").find((d) => d.id === "r")!.data;
  assert.equal(p1Deadline(p3, now, "UTC"), null);
  const p1 = addRepeat(base(), "r", undefined, "repeat", true).find((d) => d.id === "r")!.data;
  assert.equal(p1Deadline(p1, now, "UTC"), Date.parse(`${T}T00:00:00Z`) + 24 * 3600_000);
  const due = readFileSync(new URL("../src/core/duealerts.ts", import.meta.url), "utf8");
  assert.match(due, /if \(t\.type === "daily" && t\.p1 === true\)/, "the repeating Priority 1 alarm still asks for p1");
});

// ---------- the CRM API ----------
ok("CRM API: a daily task takes priority 1 to 500 and null, as a one-off does", async () => {
  const project = { id: "p1x", kind: "project", ws: null, author: null, updatedAt: null, data: { clientWs: "w1", title: "Site" } } as unknown as Doc<never>;
  const client = { id: "c1", kind: "client", ws: null, author: null, updatedAt: null, data: { ws: "w1", name: "Acme" } } as unknown as Doc<never>;
  const task = doc("t1", { type: "daily", clientId: "c1", projectId: "p1x" });
  const edits: unknown[] = [], adds: unknown[] = [];
  const crm = new Proxy({
    clients: () => [client], projects: () => [project], recordExists: () => false,
    editTask: async (_id: string, p: unknown) => { edits.push(p); }, addTask: async (_c: string, _p: string, p: unknown) => { adds.push(p); return "t2"; },
  } as Record<string, unknown>, { get: (o, k) => (k in o ? o[k as string] : () => { throw new Error(`not used: ${String(k)}`); }) });
  const store = { crm, todos: () => [task], settings: () => ({}), today: () => T, now: () => Date.parse(`${T}T12:00:00Z`), remind: () => null } as unknown as ApiStore;
  const scopes = { ...DEFAULT_SCOPES, crm: true, lists: true, edit: true, add: true, read: true };
  for (const priority of [1, 2, 3, 7, 500, null]) {
    const r = await handleCrmApi("PATCH", ["projects", "p1x", "tasks", "t1"], { method: "PATCH", path: "", body: { priority } }, scopes, store);
    assert.equal(r.status, 200, `priority ${priority}: ${JSON.stringify(r.body)}`);
  }
  assert.deepEqual(edits.map((p) => (p as { priority: unknown }).priority), [1, 2, 3, 7, 500, null]);
  const add = await handleCrmApi("POST", ["projects", "p1x", "tasks"], { method: "POST", path: "", body: { title: "Weekly", type: "daily", priority: 4 } }, scopes, store);
  assert.equal(add.status, 201, JSON.stringify(add.body));
  assert.equal((adds[0] as { priority: number }).priority, 4);
  const bad = await handleCrmApi("PATCH", ["projects", "p1x", "tasks", "t1"], { method: "PATCH", path: "", body: { priority: 0 } }, scopes, store);
  assert.equal(bad.status, 400, "the range check is unchanged");
  const src = readFileSync(new URL("../src/core/crmapi.ts", import.meta.url), "utf8");
  assert.ok(!src.includes("must be 1 or null"), "the daily clamp is gone");
});
ok("A client's repeat reads its real number (1.91 read every numbered client repeat as 2)", () => {
  const all = [...base(), doc("cr", { type: "daily", clientId: "c1", prioGroup: "fixed-4", order: 3.5 })];
  assert.equal(section(all, "cr"), "prio");
  assert.equal(taskPriority(all.find((d) => d.id === "cr")!, tabLists(all, [], T).ranked), 4);
  assert.equal(taskPriority(doc("cn", { type: "daily", clientId: "c1" }), tabLists(all, [], T).ranked), null);
});
ok("The CRM Tasks column and clientsact no longer clamp a repeat to 1 or 2", () => {
  const tasks = readFileSync(new URL("../src/clients/Tasks.tsx", import.meta.url), "utf8");
  const act = readFileSync(new URL("../src/core/clientsact.ts", import.meta.url), "utf8");
  assert.ok(!/d\.priority !== 1 && d\.priority !== 2/.test(tasks));
  assert.ok(!/priority === 1 \|\| priority === 2 \? priority/.test(tasks));
  assert.ok(!/type === "daily" && priority !== 2/.test(act));
});
ok("No em or en dashes in the changed files", () => {
  for (const f of ["src/core/repeatp1.ts", "src/core/repeat.ts", "src/core/quickadd.ts", "src/core/groups.ts", "src/core/completed.ts", "src/core/prio.ts", "src/core/clientsact.ts", "src/clients/Tasks.tsx", "src/views/TaskMap.tsx", "src/views/TaskMenu.tsx", "src/master.ts", "tests/repeat-priority-v192.test.ts"]) {
    assert.ok(!/[\u2013\u2014]/.test(readFileSync(new URL(`../${f}`, import.meta.url), "utf8")), f);
  }
});

for (const [name, fn] of tests) {
  try { await fn(); passed++; console.log(`ok - ${name}`); }
  catch (e) { console.log(`not ok - ${name}`); console.log(e); process.exitCode = 1; }
}
console.log(`repeat priority 1.92: ${passed} of ${tests.length} passed`);
