// Master 1.92 review round 2 (Astra, NO GO): (1) a CRM one-off made repeating must keep both its own number and its neighbour's when their
// order values tie; (2) Completed and Scheduled Edit keep one-offs on the 1.91 editor (no false number), repeats get their real one.
// REAL app modules bundled with tests/fakevault-bundle.ts (only storage in memory; its put runs the real write normaliser, as
// core/vault.ts put does); the Completed check renders the real views/Completed.tsx. FICTIONAL data, no network.
// Run: node --experimental-strip-types tests/repeat-priority-v192-r3.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bundle, fakeBrowser } from "./fakevault-bundle.ts";

const g = globalThis as Record<string, any>;
fakeBrowser(new Map());
Object.assign(g, { setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, requestAnimationFrame: (f: () => void) => setTimeout(f, 0),
  cancelAnimationFrame: () => {}, removeEventListener: () => {}, dispatchEvent: () => true, history: { replaceState() {} }, innerWidth: 1280, innerHeight: 800, sessionStorage: g.localStorage });
g.CustomEvent ??= class { type: string; detail: unknown; constructor(t: string, o?: { detail?: unknown }) { this.type = t; this.detail = o?.detail; } };

const M = await bundle([
  "export { Completed } from ROOT/src/views/Completed.tsx;",
  "export { tabListsNow } from ROOT/src/core/actions.ts;",
  "export { editClientTodo } from ROOT/src/core/clientsact.ts;",
  "export { repeatPatch } from ROOT/src/core/clientwork.ts;",
  "export * as P from ROOT/src/core/prio.ts;",
  "export * as R from ROOT/src/core/repeatp1.ts;",
  "export { writeDailyPriority } from ROOT/src/core/repeat.ts;",
  "export { createElement } from 'react';",
  "export { renderToStaticMarkup } from 'react-dom/server';",
], { react: true });
const { P, R } = M;
R.setRepeatP1Gate(() => true);
M.V.F.beforePut = (kind: string, data: Record<string, unknown>) => {
  if (kind !== "todo") return;
  const n = M.writeDailyPriority({ ...data });
  for (const k of Object.keys(data)) if (!(k in n)) delete data[k];
  Object.assign(data, n);
};

const TODAY = new Date().toLocaleDateString("en-CA");
const todo = (id: string, data: Record<string, unknown>) => ({ id, kind: "todo", ws: null, author: null, updatedAt: null, data: { title: id, type: "once", done: false, order: 0, ...data } });
const get = (id: string) => M.V.F.snap.docs.get(id);
const numOf = (id: string) => P.prioNumbers(M.tabListsNow().ranked.map((d: any) => ({ id: d.id, p1: d.data.p1 === true, unranked: d.data.unranked === true, prioGroup: d.data.prioGroup ?? null }))).get(id) ?? null;
const clientDocs = () => [
  { id: "cl", kind: "client", ws: null, author: null, updatedAt: null, data: { ws: "w1", name: "Fictional Florist" } },
  { id: "pj", kind: "project", ws: null, author: null, updatedAt: null, data: { clientWs: "w1", title: "Site" } },
];
const daily = () => ({ ...M.repeatPatch([0, 1, 2, 3, 4, 5, 6], TODAY), doOn: null, deadline: null });

const tests: [string, () => unknown][] = [];
const ok = (name: string, fn: () => unknown) => tests.push([name, fn]);

// ---------- 1. tied orders ----------
for (const [how, extra] of [["no priority sent (the CRM editor's unchanged field)", {}], ["the shown priority sent (Make it an Every day task too)", { priority: 2 }]] as const) {
  ok(`1. two untagged one-offs on the same order, the first a client task at P2, made repeating with ${how}: P2 and P3 stay as they were`, async () => {
    M.V.load([todo("a", { p1: true, order: 0 }), todo("co", { order: 0, clientId: "cl", projectId: "pj" }), todo("z", { order: 0 }), ...clientDocs()]);
    assert.deepEqual([numOf("co"), numOf("z")], [2, 3], "before");
    await M.editClientTodo("co", { ...daily(), ...extra });
    assert.equal(get("co").data.type, "daily");
    assert.ok(get("co").data.prioGroup);
    assert.deepEqual([numOf("co"), numOf("z")], [2, 3], "after (56dc4623: 3 and 2)");
  });
  // Closeout (Astra r3): the renumber fallback is gone. With no order between its tied neighbours only the converted task is written,
  // as 1.91 wrote it: no number, Every day. The others keep their orders (tests/repeat-priority-v192-closeout.test.ts).
  ok(`1. three on one order, the client task in the middle at P3, ${how}: only it is written, saved as in 1.91 (no number), the others unchanged`, async () => {
    M.V.load([todo("x", { order: 0 }), todo("co", { order: 0, clientId: "cl", projectId: "pj" }), todo("z", { order: 0 }), ...clientDocs()]);
    assert.deepEqual([numOf("x"), numOf("co"), numOf("z")], [2, 3, 4], "before");
    M.V.F.opts.length = 0;
    await M.editClientTodo("co", { ...daily(), ...(Object.keys(extra).length ? { priority: 3 } : {}) });
    assert.deepEqual(M.V.F.opts.map((o: { id: string }) => o.id), ["co"], "one write, the converted task");
    assert.deepEqual([numOf("x"), numOf("co"), numOf("z")], [2, null, 3], "after");
    assert.deepEqual([get("x").data.order, get("z").data.order], [0, 0]);
    assert.equal(get("co").data.type, "daily");
    assert.equal(get("co").data.prioGroup, undefined);
  });
}
ok("1. distinct orders: the order is kept as it was (no needless write), the number too", async () => {
  M.V.load([todo("a", { p1: true, order: 0 }), todo("co", { order: 1, clientId: "cl", projectId: "pj" }), todo("z", { order: 2 }), ...clientDocs()]);
  await M.editClientTodo("co", daily());
  assert.equal(get("co").data.order, 1);
  assert.deepEqual([numOf("co"), numOf("z")], [2, 3]);
});

// ---------- 2. Completed (and Scheduled) Edit ----------
const now = new Date().toISOString();
const completedHtml = (d: any, ranked: any[]) => M.renderToStaticMarkup(M.createElement(M.Completed, {
  list: [d], back: [], history: [d], open: [], keep: "7d", editing: d.id, onEdit() {}, clients: [], ranked,
})).replace(/<svg[\s\S]*?<\/svg>/g, "");
const picker = (h: string) => /aria-label="Priority number" value="(\d+)"/.exec(h)?.[1] ?? null;
ok("2. Completed, Edit open on a ticked one-off with no priority and nothing else ranked: no number control, as in 1.91 (56dc4623: P4)", () => {
  const d = todo("u", { unranked: true, done: true, doneAt: now });
  M.V.load([d]);
  const h = completedHtml(get("u"), M.tabListsNow().ranked);
  assert.ok(h.includes("tm-editor"), "the editor is open");
  assert.equal(picker(h), null);
  assert.ok(!h.includes("tm-p1-switch"), "no Priority 1 switch either, as in 1.91");
});
ok("2. Completed, Edit open on a ticked one-off in a task group: no number control", () => {
  M.V.load([todo("gt", { group: "grp1", done: true, doneAt: now })]);
  assert.equal(picker(completedHtml(get("gt"), M.tabListsNow().ranked)), null);
});
ok("2. Completed, Edit open on a ticked numbered repeat: the picker shows its real number", () => {
  M.V.load([todo("rr", { type: "daily", prioGroup: "fixed-3", dailyRank: true, done: true, doneAt: now })]);
  const h = completedHtml(get("rr"), M.tabListsNow().ranked);
  assert.equal(picker(h), "3");
});
ok("2. Scheduled hands Edit the list for repeats only, as Completed", () => {
  for (const f of ["Scheduled", "Completed"]) {
    const src = readFileSync(new URL(`../src/views/${f}.tsx`, import.meta.url), "utf8");
    assert.ok(src.includes('ranked={ranked && d.data.type === "daily" && canBeP1(d.data) ? ranked : undefined}'), f);
    assert.ok(!src.includes('d.data.type === "once" || canBeP1(d.data)'), f);
  }
});
ok("no em or en dashes in the files changed in round 3", () => {
  for (const f of ["src/core/prio.ts", "src/core/clientsact.ts", "src/views/Completed.tsx", "src/views/Scheduled.tsx", "tests/repeat-priority-v192-r3.test.ts"])
    assert.ok(!/[\u2013\u2014]/.test(readFileSync(new URL(`../${f}`, import.meta.url), "utf8")), f);
});

let passed = 0;
for (const [name, fn] of tests) {
  try { await fn(); passed++; console.log(`ok - ${name}`); }
  catch (e) { console.log(`not ok - ${name}`); console.log(e); process.exitCode = 1; }
}
console.log(`repeat priority 1.92 round 3: ${passed} of ${tests.length} passed`);
process.exit(process.exitCode ?? 0);
