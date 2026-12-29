// Run: node --experimental-strip-types tests/clients-live.test.ts
// 2.00: the last stage ticked in the Clients screen left the project "In build" for ever; the project page (core/actions.ts setStage) made
// it live. Both now ask core/clientwork.ts pipelineAfter. FICTIONAL data only.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const root = new URL("..", import.meta.url).pathname;
const dir = realpathSync(mkdtempSync(join(tmpdir(), "master-zzf-live-")));
const vaultShim = join(dir, "vault.ts"), actShim = join(dir, "actions.ts"), servicesShim = join(dir, "services.ts"), entry = join(dir, "entry.ts"), out = join(dir, "out.mjs");
writeFileSync(vaultShim, `
export const DB = new Map();
export const STATE = { local: null };
export const NEEDS_SYNC = "This needs sync.";
export const vaultStore = { get: () => STATE };
export function doc(id) { return DB.get(id); }
export function docs(kind) { return [...DB.values()].filter((d) => d.kind === kind); }
export async function put(kind, data, o = {}) { const id = o.id ?? "x" + DB.size; DB.set(id, { id, kind, data, ws: null }); return id; }
export async function remove(id) { DB.delete(id); }
`);
writeFileSync(actShim, `
import { DB } from ${JSON.stringify(vaultShim)};
export const HISTORY = [];
export function tabListsNow() { return { ranked: [] }; } export async function setLevelTag() {}
export const privOf = () => undefined;
export async function updateProject(id, patch) { const d = DB.get(id); if (!d) return; d.data = typeof patch === "function" ? patch(structuredClone(d.data)) : { ...d.data, ...patch }; }
export async function updatePrivate(id, patch, text) { if (text) HISTORY.push([id, text]); } export async function toggleTodo() {} export async function setTodoDone() {}
export async function updateTodo() {} export async function deleteTodo() {} export async function addTodo() { return "t"; }
export async function addClient() { return "c"; } export async function addProject() { return "p"; } export async function updateClient() {}
`);
writeFileSync(servicesShim, `
export async function addCrmActivity() {}
export async function removeCrmActivity() {}
export async function removeCrmDoc() {}
export function crmProjectDocs() { return []; }
export async function addDraftReminder() {}
`);
writeFileSync(entry, `export * from ${JSON.stringify(root + "src/core/clientsact.ts")}; export { DB } from ${JSON.stringify(vaultShim)}; export { HISTORY } from ${JSON.stringify(actShim)};`);
await build({
  plugins: [{ name: "shims", setup(b) {
    b.onResolve({ filter: /^\.\/vault$/ }, (a) => a.importer.endsWith("clientsact.ts") ? { path: vaultShim } : undefined);
    b.onResolve({ filter: /^\.\/actions$/ }, (a) => a.importer.endsWith("clientsact.ts") ? { path: actShim } : undefined);
    b.onResolve({ filter: /^\.\/(?:crmstore|nlremind)$/ }, (a) => a.importer.endsWith("clientsact.ts") ? { path: servicesShim } : undefined);
  } }],
  entryPoints: [entry], outfile: out, bundle: true, format: "esm", platform: "node", logLevel: "silent",
  define: { "import.meta.env": JSON.stringify({ MODE: "test", DEV: false }) },
});
const M = await import(pathToFileURL(out).href);
const { cleanClientsOp } = await import("../src/core/clientsop.ts");

const P = "1c8e2d0f-aaaa-4bbb-8ccc-9dddeeeeffff", DAY = "2026-12-23";
const st = (key: string, name: string) => ({ key, name, start: null, due: null, doneAt: null as string | null, previews: [] });
const three = () => [st("aaaa1111aaaa", "Plan"), st("bbbb2222bbbb", "Build"), st("cccc3333cccc", "Launch")];
const project = (more: object = {}) => { M.HISTORY.length = 0; M.DB.set(P, { id: P, kind: "project", data: { title: "Website", type: "custom", pipeline: "in_build", clientVisible: false, stages: three(), current: 0, ...more } }); };
const now = () => M.DB.get(P).data;
let n = 0, bad = 0;
const ok = async (name: string, fn: () => unknown) => { try { await fn(); n++; console.log("ok -", name); } catch (e) { bad++; console.log("FAIL -", name, "|", (e as Error).message.split("\n")[0]); } };

await ok("the last stage done: the project is live, with a line in its history", async () => {
  project(); await M.stageDone(P, 3, DAY);
  assert.equal(now().pipeline, "live"); assert.equal(now().current, 3); assert.deepEqual(M.HISTORY, [[P, "All stages done"]]);
});
await ok("a stage before the last: still being built, no line", async () => {
  project(); await M.stageDone(P, 2, DAY);
  assert.equal(now().pipeline, "in_build"); assert.deepEqual(M.HISTORY, []);
});
await ok("a retainer goes on as CRO, and so does a project that is CRO already", async () => {
  project({ type: "cro_retainer" }); await M.stageDone(P, 3, DAY); assert.equal(now().pipeline, "cro");
  project({ pipeline: "cro" }); await M.stageDone(P, 3, DAY); assert.equal(now().pipeline, "cro");
});
await ok("a finished project stays finished", async () => { project({ pipeline: "finished" }); await M.stageDone(P, 3, DAY); assert.equal(now().pipeline, "finished"); });
await ok("no stages: nothing goes live", async () => {
  project({ stages: [] }); await M.stageDone(P, 0, DAY); await M.stageDone(P, 1, DAY);
  assert.equal(now().pipeline, "in_build"); assert.deepEqual(M.HISTORY, []);
});
await ok("opened again it stays live, as on the project page", async () => { project(); await M.stageDone(P, 3, DAY); await M.stageDone(P, 2, DAY); assert.equal(now().pipeline, "live"); assert.equal(now().current, 2); });
await ok("who can see the project does not change", async () => { project(); await M.stageDone(P, 3, DAY); assert.equal(now().clientVisible, false); });
await ok("from the Tab list, through the main window: the same", async () => {
  project(); const sent: unknown[] = [];
  M.setClientsRelay((op: unknown) => sent.push(JSON.parse(JSON.stringify(op))));
  await M.stageDone(P, 3, DAY); M.setClientsRelay(null);
  assert.equal(now().pipeline, "in_build"); assert.equal(sent.length, 1);
  await M.runClientsOp(cleanClientsOp(sent[0])); assert.equal(now().pipeline, "live");
});
await ok("one rule for both screens", () => {
  const rd = (f: string) => readFileSync(new URL(`../src/core/${f}`, import.meta.url), "utf8");
  for (const f of ["actions.ts", "clientsact.ts"]) assert.match(rd(f), /pipelineAfter\(/, f);
  assert.doesNotMatch(rd("actions.ts"), /"cro_retainer" \? "cro"/);
});
console.log(`clients-live: ${n} passed, ${bad} failed`);
if (bad) process.exit(1);
