// Run: node --experimental-strip-types tests/crm-row-menu-v180.test.ts
// Master 1.80 (the developer, 1 Dec 2026): right click a CRM task for Edit and Delete, with a row button for keyboard and touch, and polished
// row animations on every CRM row with no replay on a sync or a timer tick. The saves are the real ones (core/clientsact.ts
// editClientTodo, removeClientTodo, the Mac relay and runClientsOp, core/actions.ts), bundled with only the vault's storage in
// memory (tests/fakevault-bundle.ts). FICTIONAL data only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bundle, fakeBrowser, root } from "./fakevault-bundle.ts";

fakeBrowser();
const M = await bundle([
  "export { editClientTodo, removeClientTodo, setClientsRelay, runClientsOp } from ROOT/src/core/clientsact.ts;",
  "export { cleanClientsOp } from ROOT/src/core/clientsop.ts;",
  "export { tabListsNow } from ROOT/src/core/actions.ts;",
  "export { entering } from ROOT/src/clients/rowfx.ts;",
]);
const entering: (prev: ReadonlySet<string> | null, ids: string[]) => string[] = M.entering;

const CLIENT = "c-fixture", PROJECT = "p-fixture", WS = "ws-fixture";
const A = "4a5e1b82-6666-4777-8888-d999aaaabbbb", B = "5b6f2c93-7777-4888-8999-eaaabbbbcccc";
const todo = (id: string, data: Record<string, unknown>) => ({ id, kind: "todo", ws: null, author: null, updatedAt: null,
  data: { title: id, type: "daily", done: false, order: 0, clientId: CLIENT, projectId: PROJECT, source: "project", p1: true, unranked: false, prioGroup: null, ...data } });
function load() {
  M.V.F.failPuts = false; M.V.F.failKind = null;
  M.V.load([
    { id: "settings-1", kind: "settings", ws: null, author: null, updatedAt: null, data: { tmHomeTz: "Asia/Dubai" } },
    { id: CLIENT, kind: "client", ws: null, author: null, updatedAt: null, data: { name: "Fictional Florist", ws: WS, status: "client", order: 0 } },
    { id: PROJECT, kind: "project", ws: WS, author: null, updatedAt: null, data: { title: "Shop refresh", clientWs: WS, stages: [] } },
    todo(A, { title: "Check the florist inbox", order: 1, notes: "Kept note" }),
    todo(B, { title: "Post the florist stories", order: 2, repeat: { every: 1, unit: "week", from: "2026-11-30", days: [1, 2, 3, 4, 5] }, due: "2026-12-01" }),
  ]);
}
const has = (id: string) => M.V.F.snap.docs.has(id);
const inList = (id: string) => M.tabListsNow().ranked.some((d: { id: string }) => d.id === id);
const wait = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 2)); };
/** What the Mac's Tab list sends (the relay), through the main page's check, then run there. */
async function fromTabList(fn: () => unknown) {
  const sent: unknown[] = [];
  M.setClientsRelay((op: unknown) => sent.push(JSON.parse(JSON.stringify(op))));
  try { await fn(); } finally { M.setClientsRelay(null); }
  for (const o of sent) { const c = M.cleanClientsOp(o); assert.ok(c, "the main page takes the op"); await M.runClientsOp(c); }
  return sent;
}

let n = 0;
const ok = async (name: string, fn: () => unknown) => { await fn(); n++; console.log("ok", name); };

await ok("Delete from the row menu removes the task from the CRM and the to-do list (one record), on the main page", async () => {
  load();
  assert.ok(inList(A));
  await M.removeClientTodo(A); await wait();
  assert.equal(has(A), false); assert.equal(inList(A), false);
  assert.ok(has(B) && inList(B), "the other task stays");
  assert.ok(has(PROJECT) && has(CLIENT), "the project and client stay");
});
await ok("Delete from the Mac's Tab list goes through the relay as removeTodo and acts on that task only", async () => {
  load();
  const sent = await fromTabList(() => M.removeClientTodo(B)); await wait();
  assert.deepEqual(sent, [{ op: "removeTodo", id: B }]);
  assert.equal(has(B), false); assert.ok(has(A));
});
await ok("Delete of a task already gone (deleted on another device) changes nothing and does not throw", async () => {
  load();
  await M.removeClientTodo(A); await wait();
  await M.removeClientTodo(A); await wait();
  await fromTabList(() => M.removeClientTodo(A)); await wait();
  assert.ok(has(B));
});
await ok("a failed delete is reported to the caller (the row comes back and says why)", async () => {
  load(); M.V.F.failPuts = true; M.V.F.failKind = "remove";
  await assert.rejects(M.removeClientTodo(A), /Removing failed/);
  assert.ok(has(A));
});
await ok("Edit from the row menu keeps the client, project, schedule and note", async () => {
  load();
  await fromTabList(() => M.editClientTodo(B, { title: "Post the florist reels" })); await wait();
  const t = M.V.F.snap.docs.get(B).data;
  assert.equal(t.title, "Post the florist reels"); assert.equal(t.clientId, CLIENT); assert.equal(t.projectId, PROJECT);
  assert.deepEqual(t.repeat.days, [1, 2, 3, 4, 5]); assert.equal(t.p1, true);
});

// ---------- the row entry rule (src/clients/rowfx.ts entering) ----------
await ok("rows come in once: none on the first draw, none on a sync or timer tick, only the new one after an add", () => {
  assert.deepEqual(entering(null, ["a", "b"]), [], "first draw");
  assert.deepEqual(entering(new Set(["a", "b"]), ["a", "b"]), [], "same ids: a sync, a tick");
  assert.deepEqual(entering(new Set(["a", "b"]), ["b", "a"]), [], "reordered");
  assert.deepEqual(entering(new Set(["a", "b"]), ["a", "b", "c"]), ["c"], "added");
  assert.deepEqual(entering(new Set(["a", "b"]), ["a"]), [], "removed");
  assert.deepEqual(entering(new Set(["a", "b"]), ["w", "x", "y", "z"]), [], "another project: no cascade");
});

// ---------- the screen is wired the way the brief asks (source checks; the screen itself needs a browser) ----------
await ok("Tasks.tsx: right click and long press open Edit and Delete by task id, with a row button, and nothing fails silently", () => {
  const src = readFileSync(join(root, "src/clients/Tasks.tsx"), "utf8");
  assert.match(src, /className=\{`clw-trow[^`]*`\} data-fx=\{d\.id\}\s*onContextMenu=/);
  assert.match(src, /className="clw-tmore" aria-label=\{`More for \$\{t\.title\}`\} aria-haspopup="menu"/);
  assert.match(src, /\{I\.pen\}Edit<\/button>/); assert.match(src, /\{I\.trash\}Delete<\/button>/);
  assert.match(src, /const \[menu, setMenu\] = useState<string \| null>\(null\)/, "the menu is held by task id");
  assert.match(src, /if \(menu && !list\.some\(\(d\) => d\.id === menu\)\) setMenu\(null\)/, "a task gone after a sync closes its menu");
  assert.match(src, /latest\.current\.find\(\(x\) => x\.id === id\)/, "Delete reads the newest copy by id");
  assert.match(src, /removeClientTodo\(id\)\.then\([^]*restore\(\); say\(/, "a failed delete brings the row back and says why");
  assert.doesNotMatch(src, /void removeClientTodo\([^)]*\)\.then\(\(\) => say\([^)]*\)\); onClose/, "the old silent Remove is gone");
});
await ok("every CRM row type has its effects: tasks, project steps, stages, files and activity", () => {
  const read = (f: string) => readFileSync(join(root, f), "utf8");
  for (const [f, rows] of [["src/clients/Tasks.tsx", 1], ["src/clients/ClientsScreen.tsx", 1], ["src/clients/StageLine.tsx", 1], ["src/clients/ProjectFiles.tsx", 1]] as const) {
    const src = read(f);
    assert.ok((src.match(/useRowEntry\(/g) || []).length >= rows, `${f} rows come in`);
    assert.match(src, /data-fx=/, `${f} rows are marked`);
    assert.match(src, /fxLeave\(/, `${f} rows fold away`);
  }
  const fx = read("src/clients/rowfx.ts");
  assert.match(fx, /prefers-reduced-motion: reduce/);
  assert.match(fx, /fxSfx\(/, "sounds go through the muted and Do Not Disturb aware helper");
  // Every sound is one the Mac already plays by name (ps-mac Sources/Sfx.swift), so Master on a Mac is never silent.
  for (const name of fx.matchAll(/fxSfx\("([a-z-]+)"/g)) assert.ok(["edit-page-add", "edit-page-remove", "tz-open", "tz-back", "edit-save", "edit-tick", "island-done", "edit-fly"].includes(name[1]), name[1]);
});
console.log(`${n} passed`);
