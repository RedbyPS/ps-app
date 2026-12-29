// Master 1.92 review round 1 (Astra, NO GO on 8d86c578): one regression check per blocker, run on the REAL app modules bundled with
// tests/fakevault-bundle.ts (only the vault's storage is an in memory stand in; its put runs the real write normaliser, core/repeat.ts
// writeDailyPriority, as core/vault.ts put does). The editor checks render the real views/TaskMap.tsx Editor to HTML.
// FICTIONAL data only, no network. Run: node --experimental-strip-types tests/repeat-priority-v192-r2.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bundle, fakeBrowser } from "./fakevault-bundle.ts";

const g = globalThis as Record<string, any>;
fakeBrowser(new Map());
Object.assign(g, { setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, requestAnimationFrame: (f: () => void) => setTimeout(f, 0),
  cancelAnimationFrame: () => {}, removeEventListener: () => {}, dispatchEvent: () => true, history: { replaceState() {} }, innerWidth: 1280, innerHeight: 800, sessionStorage: g.localStorage });
g.CustomEvent ??= class { type: string; detail: unknown; constructor(t: string, o?: { detail?: unknown }) { this.type = t; this.detail = o?.detail; } };

const M = await bundle([
  "export { Editor } from ROOT/src/views/TaskMap.tsx;",
  "export { setTodoOrder, updateTodo, setTodoDone, tabListsNow } from ROOT/src/core/actions.ts;",
  "export { editClientTodo } from ROOT/src/core/clientsact.ts;",
  "export { crmStore } from ROOT/src/core/crmstore.ts;",
  "export { handleCrmApi } from ROOT/src/core/crmapi.ts;",
  "export { tabLists, planMove } from ROOT/src/core/groups.ts;",
  "export * as P from ROOT/src/core/prio.ts;",
  "export * as R from ROOT/src/core/repeatp1.ts;",
  "export { writeDailyPriority } from ROOT/src/core/repeat.ts;",
  "export { typedEdit } from ROOT/src/core/typedprio.ts;",
  "export { repeatPatch } from ROOT/src/core/clientwork.ts;",
  "export { DEFAULT_SCOPES } from ROOT/src/core/taskapi.ts;",
  "export { createElement } from 'react';",
  "export { renderToStaticMarkup } from 'react-dom/server';",
], { react: true });
const { P, R } = M;
R.setRepeatP1Gate(() => true);
// The real vault's put runs the write normaliser (core/vault.ts put); the stand in runs it the same way, in place.
M.V.F.beforePut = (kind: string, data: Record<string, unknown>) => {
  if (kind !== "todo") return;
  const n = M.writeDailyPriority({ ...data });
  for (const k of Object.keys(data)) if (!(k in n)) delete data[k];
  Object.assign(data, n);
};

const TODAY = new Date().toLocaleDateString("en-CA");
const plus = (n: number) => { const x = new Date(); x.setDate(x.getDate() + n); return x.toLocaleDateString("en-CA"); };
const todo = (id: string, data: Record<string, unknown>) => ({ id, kind: "todo", ws: null, author: null, updatedAt: null, data: { title: id, type: "once", done: false, order: 0, ...data } });
const get = (id: string) => M.V.F.snap.docs.get(id);
const lists = () => M.tabListsNow();
const where = (id: string) => { const l = lists(); return l.p1.some((d: any) => d.id === id) ? "p1" : l.prio.some((d: any) => d.id === id) ? "prio" : l.daily.some((d: any) => d.id === id) ? "daily" : "none"; };
const numOf = (id: string) => P.prioNumbers(lists().ranked.map((d: any) => ({ id: d.id, p1: d.data.p1 === true, unranked: d.data.unranked === true, prioGroup: d.data.prioGroup ?? null }))).get(id) ?? null;
const html = (el: unknown) => M.renderToStaticMarkup(el).replace(/<svg[\s\S]*?<\/svg>/g, "");
const pickerValue = (h: string) => /aria-label="Priority number" value="(\d+)"/.exec(h)?.[1] ?? null;
const rankedItems = () => lists().ranked.map((d: any) => ({ id: d.id, ...d.data }));
let k = 0;
const tag = () => `rt${++k}`;

const tests: [string, () => unknown][] = [];
const ok = (name: string, fn: () => unknown) => tests.push([name, fn]);

// A list with Priority 1, a P2 level of two, a lone P3 and a numbered repeat at P4 (marked, its own tag).
const base = () => [
  todo("a", { p1: true, order: 0 }),
  todo("b", { order: 1, prioGroup: "lb" }), todo("b2", { order: 2, prioGroup: "lb" }),
  todo("c", { order: 3 }),
  todo("r", { type: "daily", order: 4, prioGroup: "lr", dailyRank: true }),
  todo("e", { type: "daily", order: 9 }),
];

// ---------- 1. a drag inside Priorities ----------
ok("1. drag inside Priorities, outside any box (levelAfterMove gives no level): the repeat keeps a number and stays in Priorities", async () => {
  M.V.load(base());
  assert.equal(where("r"), "prio"); assert.equal(numOf("r"), 4);
  // TaskMap.tsx Section onEnd (kind prio): the repeat let go between b2 and c, outside the P2 box.
  const next = ["b", "b2", "r", "c"];
  const tags = new Map(next.map((id) => [id, get(id).data.prioGroup ?? null]));
  const level = P.levelAfterMove(next, "r", tags, null);
  assert.equal(level, null, "the handler sends no level here");
  await M.setTodoOrder(["a", ...next], undefined, { id: "r", prioGroup: level });
  assert.equal(where("r"), "prio", "still in Priorities (8d86c578: Every day)");
  assert.equal(get("r").data.dailyRank, true);
  assert.ok(get("r").data.prioGroup, "a level tag of its own");
  assert.equal(numOf("r"), 3, "its own level where it was let go: P3, c moves to P4");
  assert.equal(numOf("c"), 4);
});
ok("1. drag inside Priorities ON a lone task (dropOnto): it joins that level and stays numbered", async () => {
  M.V.load(base());
  const next = ["b", "b2", "c", "r"];
  const tags = new Map(next.map((id) => [id, get(id).data.prioGroup ?? null]));
  const j = P.dropOnto(next, "r", "c", tags, new Set(), tag);
  if (j.pair) await M.updateTodo(j.pair.id, { prioGroup: j.pair.prioGroup });
  await M.setTodoOrder(["a", ...j.next], undefined, { id: "r", prioGroup: j.prioGroup });
  assert.equal(where("r"), "prio");
  assert.equal(numOf("r"), 3); assert.equal(numOf("c"), 3);
  assert.equal(get("r").data.dailyRank, true);
});
ok("1. an explicit move still takes the number off: to the top with no Priority 1 yet (Priority 1), and to Every day", async () => {
  M.V.load(base().filter((d) => d.id !== "a"));
  await M.setTodoOrder(["r", "b", "b2", "c"], { id: "r", on: true }, { id: "r", prioGroup: null });
  assert.equal(where("r"), "p1"); assert.equal(get("r").data.dailyRank, undefined);
  M.V.load(base());
  const moves = M.planMove(lists(), { ids: ["r"], to: "daily", index: 0 });
  for (const m of moves) await M.updateTodo(m.id, m.patch);
  assert.equal(where("r"), "daily"); assert.equal(get("r").data.dailyRank, undefined);
});

// ---------- 2. Undo of a priority or type edit ----------
/** The editor's Save and Undo (views/TaskMap.tsx ListTaskEditor): the patch, the changed and before fields, Undo with onlyIf. */
async function saveThenUndo(id: string, patch0: Record<string, unknown>) {
  const t = get(id).data;
  const patch = R.withRankUndo(t, patch0);
  const before: Record<string, unknown> = {}, changed: Record<string, unknown> = {};
  for (const key of Object.keys(patch)) {
    if (JSON.stringify(t[key] ?? null) === JSON.stringify(patch[key] ?? null)) continue;
    changed[key] = patch[key]; before[key] = t[key] ?? (key === "p1" || key === "unranked" ? false : null);
  }
  await M.updateTodo(id, changed);
  const saved = { ...get(id).data };
  await M.updateTodo(id, before, changed);
  return saved;
}
ok("2. a numbered repeat made Priority 1, then Undo: back to its number in Priorities", async () => {
  M.V.load(base());
  const saved = await saveThenUndo("r", { p1: true, group: null, order: 0.5, prioGroup: null, unranked: false });
  assert.equal(saved.p1, true); assert.equal(saved.dailyRank, undefined);
  assert.equal(get("r").data.dailyRank, true, "the mark is back (8d86c578: lost, the task went to Every day)");
  assert.equal(get("r").data.prioGroup, "lr");
  assert.equal(where("r"), "prio"); assert.equal(numOf("r"), 4);
});
ok("2. a numbered repeat made a one-off, then Undo: a numbered repeat again", async () => {
  M.V.load(base());
  await saveThenUndo("r", { type: "once", repeat: null, due: null });
  assert.equal(get("r").data.type, "daily"); assert.equal(get("r").data.dailyRank, true); assert.equal(where("r"), "prio");
});
ok("2. a patch that keeps the number names nothing new", () => {
  const t = get("r").data;
  assert.deepEqual(R.withRankUndo(t, { title: "renamed" }), { title: "renamed" });
  assert.deepEqual(R.withRankUndo({ type: "daily" }, { p1: true }), { p1: true }, "no mark: nothing to keep");
});

// ---------- 3. a client task with no project ----------
const editorHtml = (id: string, ranked = lists().ranked) => html(M.createElement(M.Editor, { d: get(id), clients: [], onDone() {}, ranked }));
ok("3. a client task with no project: Edit shows its repeat number and saves a new one", async () => {
  M.V.load([...base(), todo("cr", { type: "daily", clientId: "client-1", order: 3.5, prioGroup: "fixed-4" })]);
  assert.equal(where("cr"), "prio");
  const h = editorHtml("cr");
  assert.equal(pickerValue(h), String(numOf("cr")), "the picker shows its number (8d86c578: no picker, Give it a priority hidden)");
  const e = R.repeatLevelEdit({ ...get("cr").data, id: "cr" }, rankedItems(), 2, tag);
  assert.ok(e);
  await M.updateTodo("cr", { ...e.patch, group: null });
  if (e.pair) await M.updateTodo(e.pair.id, { prioGroup: e.pair.prioGroup });
  assert.equal(numOf("cr"), 2);
  const off = R.repeatLevelEdit({ ...get("cr").data, id: "cr" }, rankedItems(), null, tag);
  await M.updateTodo("cr", off.patch);
  assert.equal(where("cr"), "daily", "No priority");
});
ok("3. Priority 1 switched off in Edit on a client task with no project is saved (8d86c578 kept it on Priority 1)", () => {
  const src = readFileSync(new URL("../src/views/TaskMap.tsx", import.meta.url), "utf8");
  assert.ok(!src.includes("} else if (!want && t.p1 && !t.clientId) patch.p1 = false;"));
  assert.ok(src.includes("} else if (!want && t.p1) patch.p1 = false;"));
  assert.ok(!/\{!p1 && type === "daily" && !t\.clientId/.test(src), "the picker is not hidden for client tasks");
  const menu = readFileSync(new URL("../src/views/TaskMenu.tsx", import.meta.url), "utf8");
  assert.ok(menu.includes('inRanked && (!daily || p1able) && !done'), "the right click Priority menu offers it too");
});

// ---------- 4. the CRM editor: a one-off made repeating keeps its number ----------
const clientDocs = () => [
  { id: "cl", kind: "client", ws: null, author: null, updatedAt: null, data: { ws: "w1", name: "Fictional Florist" } },
  { id: "pj", kind: "project", ws: null, author: null, updatedAt: null, data: { clientWs: "w1", title: "Site" } },
];
ok("4. an untagged client one-off showing P2, made repeating with no priority sent (the CRM editor's unchanged field): still P2", async () => {
  M.V.load([todo("a", { p1: true, order: 0 }), todo("co", { order: 1, clientId: "cl", projectId: "pj" }), todo("z", { order: 2 }), ...clientDocs()]);
  assert.equal(numOf("co"), 2); assert.equal(get("co").data.prioGroup, undefined, "no tag: a level of one");
  await M.editClientTodo("co", { ...M.repeatPatch([0, 1, 2, 3, 4, 5, 6], TODAY), doOn: null, deadline: null });
  assert.equal(get("co").data.type, "daily");
  assert.ok(get("co").data.prioGroup, "its tag, made in place (8d86c578: none, so Every day)");
  assert.equal(where("co"), "prio"); assert.equal(numOf("co"), 2); assert.equal(numOf("z"), 3);
});
ok("4. Make it an Every day task too (priority sent as it shows): still P2", async () => {
  M.V.load([todo("a", { p1: true, order: 0 }), todo("co", { order: 1, clientId: "cl", projectId: "pj" }), todo("z", { order: 2 }), ...clientDocs()]);
  await M.editClientTodo("co", { ...M.repeatPatch([0, 1, 2, 3, 4, 5, 6], TODAY), priority: 2, doOn: null, deadline: null });
  assert.equal(where("co"), "prio"); assert.equal(numOf("co"), 2);
});

// ---------- 5. the Overdue editor ----------
ok("5. an overdue weekly P2 opened from the Overdue card: Edit shows P2, not the top of the range", () => {
  const due = plus(-7);
  M.V.load([todo("o", { type: "daily", repeat: { every: 1, unit: "week", from: plus(-14) }, due, prioGroup: "fixed-2", dailyRank: true, order: 1 })]);
  const shown = lists().ranked;
  assert.equal(shown.some((d: any) => d.id === "o"), false, "on the Overdue card, not the list (core/groups.ts)");
  assert.equal(pickerValue(editorHtml("o", shown)), "2", "8d86c578 showed 4");
  assert.deepEqual(P.editLevel(get("o"), shown), { current: 2, max: 4 });
});
// Round 3 (Astra r2): Scheduled and Completed hand Edit the list for repeats only; one-offs keep the 1.91 editor there
// (tests/repeat-priority-v192-r3.test.ts renders Completed). editLevel itself still resolves an off-list one-off's number.
ok("5. the same for a scheduled one-off at P3 (editLevel); Scheduled and Completed hand Edit the list for repeats", () => {
  M.V.load([todo("x", { order: 0, prioGroup: "fixed-2" }), todo("s", { order: 1, prioGroup: "fixed-3", done: true })]);
  assert.deepEqual(P.editLevel(get("s"), lists().ranked), { current: 3, max: 4 });
  for (const f of ["Scheduled", "Completed"]) assert.ok(readFileSync(new URL(`../src/views/${f}.tsx`, import.meta.url), "utf8").includes("ranked={ranked && d.data.type === \"daily\" && canBeP1(d.data) ? ranked : undefined}"), f);
});

// ---------- 6. Dimension X ----------
ok("6. Dimension X: an Every day P4 alone on the board reads P4, as in the Tab list (8d86c578: P2)", () => {
  M.V.load([todo("r4", { type: "daily", order: 0, prioGroup: "fixed-4", dailyRank: true })]);
  assert.equal(numOf("r4"), 4);
  const rows = [{ key: "k-r4", id: "r4" }];
  assert.equal(P.rowNumbers(rows, new Map([["r4", get("r4").data]])).get("k-r4"), 4);
  assert.equal(P.prioNumbers([{ id: "k-r4", p1: false, unranked: false }]).get("k-r4"), 2, "control: without its tag, as the board counted in 1.91");
  const src = readFileSync(new URL("../src/views/DimensionX.tsx", import.meta.url), "utf8");
  assert.ok(src.includes("prioGroup: d.data.prioGroup ?? null"), "the board's copy carries the tag");
});
ok("6. Dimension X: a repeating P1 renamed with a typed P3 lands at P3 in Priorities, marked (8d86c578: Every day)", async () => {
  M.V.load([todo("a", { p1: true, order: 0 }), todo("b", { order: 1 }), todo("c", { order: 2 }), todo("rp", { type: "daily", p1: true, order: 0.5 })]);
  const at = M.typedEdit(rankedItems(), "rp", 3);
  await M.updateTodo("rp", { title: "renamed", ...R.typedLevelPatch(get("rp").data, at, tag) });
  if (at.pair) await M.updateTodo(at.pair.id, { prioGroup: at.pair.prioGroup });
  assert.equal(where("rp"), "prio"); assert.equal(numOf("rp"), 3); assert.equal(get("rp").data.dailyRank, true);
  assert.deepEqual(R.typedLevelPatch({ type: "once" }, { p1: false, order: 2, prioGroup: null }, tag), { p1: false, order: 2, unranked: false, prioGroup: null }, "a one-off as before");
});

// ---------- 7. the CRM API answers the saved number ----------
const scopes = () => ({ ...M.DEFAULT_SCOPES, crm: true, lists: true, edit: true, add: true, read: true, done: true });
const apiStore = () => ({ crm: M.crmStore, todos: () => [...M.V.F.snap.docs.values()].filter((d: any) => d.kind === "todo"), settings: () => ({}),
  today: () => TODAY, now: () => Date.now(), remind: () => null, saveRemind: async () => {} });
const api = (method: string, sub: string | null, body?: unknown) => M.handleCrmApi(method, ["projects", "pj", "tasks", ...(sub ? [sub] : [])], { method, path: "", body }, scopes(), apiStore());
ok("7. CRM API: a client P4 repeat ticked, and one waiting for next week, answer P4 (8d86c578: null)", async () => {
  M.V.load([todo("a", { p1: true, order: 0 }), todo("w", { type: "daily", order: 1, clientId: "cl", projectId: "pj", prioGroup: "fixed-4" }),
    todo("wk", { type: "daily", order: 2, clientId: "cl", projectId: "pj", prioGroup: "fixed-4", repeat: { every: 1, unit: "week", from: plus(5) }, due: plus(5) }), ...clientDocs()]);
  const r1 = await api("PATCH", "w", { done: true });
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.equal(get("w").data.done, true, "saved ticked");
  assert.equal((r1.body as any).task.priority, 4);
  assert.equal(((await api("GET", "w")).body as any).task.priority, 4);
  assert.equal(where("wk"), "none", "waiting for its day");
  assert.equal(((await api("GET", "wk")).body as any).task.priority, 4);
});
ok("7. CRM API: priority 3 on a daily task is saved (the record, the list) and read back as 3", async () => {
  M.V.load([todo("a", { p1: true, order: 0 }), todo("b", { order: 1 }), todo("c", { order: 2 }), todo("d", { order: 3 }),
    todo("w", { type: "daily", order: 9, clientId: "cl", projectId: "pj" }), ...clientDocs()]);
  const r = await api("PATCH", "w", { priority: 3 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(get("w").data.prioGroup, "the saved record has its level");
  assert.equal(where("w"), "prio"); assert.equal(numOf("w"), 3);
  assert.equal((r.body as any).task.priority, 3);
  assert.equal(((await api("GET", "w")).body as any).task.priority, 3);
});

// ---------- should fix ----------
ok("the right click Priority menu offers the picker's whole range", () => {
  const menu = readFileSync(new URL("../src/views/TaskMenu.tsx", import.meta.url), "utf8");
  assert.ok(menu.includes("levelPick(ranked, at.id).max - 1"));
  assert.ok(!menu.includes("Math.min(8, Math.max(1, topLevel))"));
});
ok("no em or en dashes in the files changed in round 2", () => {
  for (const f of ["src/core/actions.ts", "src/core/repeatp1.ts", "src/core/prio.ts", "src/core/clientsact.ts", "src/core/crmapi.ts", "src/views/TaskMap.tsx",
    "src/views/TaskMenu.tsx", "src/views/DimensionX.tsx", "src/views/Scheduled.tsx", "src/views/Completed.tsx", "tests/repeat-priority-v192-r2.test.ts"])
    assert.ok(!/[\u2013\u2014]/.test(readFileSync(new URL(`../${f}`, import.meta.url), "utf8")), f);
});

let passed = 0;
for (const [name, fn] of tests) {
  try { await fn(); passed++; console.log(`ok - ${name}`); }
  catch (e) { console.log(`not ok - ${name}`); console.log(e); process.exitCode = 1; }
}
console.log(`repeat priority 1.92 round 2: ${passed} of ${tests.length} passed`);
process.exit(process.exitCode ?? 0);
