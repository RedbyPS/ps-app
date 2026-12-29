// Master 1.92 closeout (Astra final retest, NO GO on the round 3 renumber fallback): a CRM one-off made repeating writes ONLY that record.
// When an order strictly between its neighbours exists it takes it (core/prio.ts keepPlace); with exactly tied neighbours it is saved
// as 1.91 (rel/v191-vogel-web 9c55e28e) saved it: no number, Every day. REAL app modules (tests/fakevault-bundle.ts, storage in memory,
// its put runs the real write normaliser). FICTIONAL data, no network.
// Run: node --experimental-strip-types tests/repeat-priority-v192-closeout.test.ts
import assert from "node:assert/strict";
import { bundle, fakeBrowser } from "./fakevault-bundle.ts";

const g = globalThis as Record<string, any>;
fakeBrowser(new Map());
Object.assign(g, { setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, requestAnimationFrame: (f: () => void) => setTimeout(f, 0),
  cancelAnimationFrame: () => {}, removeEventListener: () => {}, dispatchEvent: () => true, history: { replaceState() {} }, innerWidth: 1280, innerHeight: 800, sessionStorage: g.localStorage });

const M = await bundle([
  "export { tabListsNow } from ROOT/src/core/actions.ts;",
  "export { editClientTodo } from ROOT/src/core/clientsact.ts;",
  "export { crmStore } from ROOT/src/core/crmstore.ts;",
  "export { handleCrmApi } from ROOT/src/core/crmapi.ts;",
  "export { tabLists } from ROOT/src/core/groups.ts;",
  "export { repeatPatch } from ROOT/src/core/clientwork.ts;",
  "export { DEFAULT_SCOPES } from ROOT/src/core/taskapi.ts;",
  "export * as P from ROOT/src/core/prio.ts;",
  "export * as R from ROOT/src/core/repeatp1.ts;",
  "export { writeDailyPriority } from ROOT/src/core/repeat.ts;",
]);
const { P, R } = M;
R.setRepeatP1Gate(() => true);
let failNext = false;
M.V.F.beforePut = (kind: string, data: Record<string, unknown>) => {
  if (kind !== "todo") return;
  if (failNext) { failNext = false; throw new Error("Saving failed: the fixture refused it."); }
  const n = M.writeDailyPriority({ ...data });
  for (const k of Object.keys(data)) if (!(k in n)) delete data[k];
  Object.assign(data, n);
};

const day = (n: number) => { const x = new Date(); x.setDate(x.getDate() + n); return x.toLocaleDateString("en-CA"); };
const TODAY = day(0), DUE = day(5);
const todo = (id: string, data: Record<string, unknown>) => ({ id, kind: "todo", ws: null, author: null, updatedAt: null, data: { title: id, type: "once", done: false, order: 0, ...data } });
const get = (id: string) => M.V.F.snap.docs.get(id);
const todos = () => [...M.V.F.snap.docs.values()].filter((d: any) => d.kind === "todo");
const numsOn = (date?: string) => { const ranked = date ? M.tabLists(todos(), [], date).ranked : M.tabListsNow().ranked;
  return P.prioNumbers(ranked.map((d: any) => ({ id: d.id, p1: d.data.p1 === true, unranked: d.data.unranked === true, prioGroup: d.data.prioGroup ?? null }))); };
const clientDocs = () => [
  { id: "cl", kind: "client", ws: null, author: null, updatedAt: null, data: { ws: "w1", name: "Fictional Florist" } },
  { id: "pj", kind: "project", ws: null, author: null, updatedAt: null, data: { clientWs: "w1", title: "Site" } },
];
const toDaily = () => ({ ...M.repeatPatch([0, 1, 2, 3, 4, 5, 6], TODAY), doOn: null, deadline: null });
const scopes = () => ({ ...M.DEFAULT_SCOPES, crm: true, lists: true, read: true });
const apiPriority = async (id: string) => {
  const r = await M.handleCrmApi("GET", ["projects", "pj", "tasks", id], { method: "GET", path: "" }, scopes(),
    { crm: M.crmStore, todos, settings: () => ({}), today: () => TODAY, now: () => Date.now(), remind: () => null });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return (r.body as { task: { priority: number | null } }).task.priority;
};
// The reviewer's fixture: three shown untagged one-offs on order 10, the client task in the middle, and a weekly client repeat waiting
// for its day with a level tag of its own on order 5.
const fixture = () => [
  todo("x", { order: 10 }), todo("co", { order: 10, clientId: "cl", projectId: "pj" }), todo("z", { order: 10 }),
  todo("w", { type: "daily", order: 5, clientId: "cl", projectId: "pj", prioGroup: "lw", repeat: { every: 1, unit: "week", from: DUE }, due: DUE }),
  ...clientDocs(),
];
const snapshot = () => JSON.stringify(todos().map((d: any) => [d.id, d.data]));

const tests: [string, () => unknown][] = [];
const ok = (name: string, fn: () => unknown) => tests.push([name, fn]);

ok("the reviewer's four tasks: converting the middle one writes only it; the waiting weekly task keeps P2 and order 5 (d5b860d4: P5)", async () => {
  M.V.load(fixture());
  const shown = numsOn();
  assert.deepEqual([shown.get("x"), shown.get("co"), shown.get("z")], [2, 3, 4], "before");
  assert.equal(await apiPriority("w"), 2, "before: the waiting task is P2 (CRM GET)");
  assert.equal(numsOn(DUE).get("w"), 2, "before: P2 on its day");
  M.V.F.opts.length = 0;
  await M.editClientTodo("co", toDaily());
  assert.deepEqual(M.V.F.opts.map((o: { id: string }) => o.id), ["co"], "no other record written");
  assert.deepEqual(["x", "z", "w"].map((id) => get(id).data.order), [10, 10, 5]);
  assert.equal(await apiPriority("w"), 2, "after: still P2 (CRM GET)");
  assert.equal(numsOn(DUE).get("w"), 2, "after: still P2 on its day");
  const after = numsOn();
  assert.deepEqual([after.get("x"), after.get("z")], [2, 3]);
  // No order between its tied neighbours: saved as 1.91 saved this conversion, a repeating task with no number (Every day).
  assert.equal(get("co").data.type, "daily");
  assert.equal(get("co").data.prioGroup, undefined);
  assert.equal(after.get("co"), undefined);
  assert.ok(M.tabListsNow().daily.some((d: any) => d.id === "co"), "in Every day");
});
ok("the same with the shown priority sent (Make it an Every day task too): one write, the same result", async () => {
  M.V.load(fixture());
  M.V.F.opts.length = 0;
  await M.editClientTodo("co", { ...toDaily(), priority: 3 });
  assert.deepEqual(M.V.F.opts.map((o: { id: string }) => o.id), ["co"]);
  assert.deepEqual(["x", "z", "w"].map((id) => get(id).data.order), [10, 10, 5]);
  assert.equal(await apiPriority("w"), 2);
  assert.equal(get("co").data.prioGroup, undefined);
});
ok("a failed final write changes nothing, and the retry saves the same result as one uninterrupted conversion", async () => {
  M.V.load(fixture());
  const before = snapshot(), puts = M.V.F.puts;
  failNext = true;
  await assert.rejects(() => M.editClientTodo("co", toDaily()));
  assert.equal(M.V.F.puts, puts, "nothing committed");
  assert.equal(snapshot(), before, "every record as it was (d5b860d4: two peers renumbered, the task P4 after)");
  assert.equal(numsOn().get("co"), 3, "still the P3 one-off");
  await M.editClientTodo("co", toDaily());
  const retried = snapshot();
  M.V.load(fixture());
  await M.editClientTodo("co", toDaily());
  const strip = (s: string) => s.replace(/"(updatedAt|createdAt)":"[^"]*"/g, "");
  assert.equal(strip(retried), strip(snapshot()), "the retry equals a clean conversion");
  assert.equal(await apiPriority("w"), 2);
});
ok("room between its neighbours (two tied): one write, the converted task keeps P2 and its neighbour P3", async () => {
  M.V.load([todo("a", { p1: true, order: 0 }), todo("co", { order: 0, clientId: "cl", projectId: "pj" }), todo("z", { order: 0 }), ...clientDocs()]);
  M.V.F.opts.length = 0;
  await M.editClientTodo("co", toDaily());
  assert.deepEqual(M.V.F.opts.map((o: { id: string }) => o.id), ["co"]);
  const n = numsOn();
  assert.deepEqual([n.get("co"), n.get("z")], [2, 3]);
  assert.equal(get("z").data.order, 0);
  assert.ok(get("co").data.prioGroup);
});

let passed = 0;
for (const [name, fn] of tests) {
  try { await fn(); passed++; console.log(`ok - ${name}`); }
  catch (e) { console.log(`not ok - ${name}`); console.log(e); process.exitCode = 1; }
}
console.log(`repeat priority 1.92 closeout: ${passed} of ${tests.length} passed`);
process.exit(process.exitCode ?? 0);
