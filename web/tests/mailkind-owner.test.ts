// Run: node --experimental-strip-types tests/mailkind-owner.test.ts
// Master 1.89 review Astra M9: a mail verdict belongs to the owner whose page asked for it. The real src/mailkind.ts is bundled
// with a stand in vault (two owners on one Mac, A and B) and driven through the reviewer's scenarios: an Instantly verdict
// waiting in its 1.5 s batch while A locks and B opens, and a late answer from the Mac arriving after the switch. Nothing of
// A's may be written into B's vault or read from B's page; A's result is kept for A and saved when A opens again.
// FICTIONAL data only. No network, no model, no sound.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const root = new URL("..", import.meta.url).pathname;
const dir = realpathSync(mkdtempSync(join(tmpdir(), "ps-mailkind-owner-")));
const vaultShim = join(dir, "vault.ts"), actShim = join(dir, "actions.ts"), entry = join(dir, "entry.ts"), out = join(dir, "out.mjs");
writeFileSync(vaultShim, `
export const STATE = { status: "locked", role: null, userId: null, lastSync: null, local: null, docs: new Map() };
export const WRITES = [];
const subs = new Set();
export const vaultStore = { get: () => STATE, subscribe(f) { subs.add(f); return () => subs.delete(f); } };
export function open(owner, docs = []) { STATE.status = "unlocked"; STATE.role = "owner"; STATE.userId = owner; STATE.lastSync = "2026-12-12T09:00:00.000Z"; STATE.docs = new Map(docs.map((d) => [d.id, d])); subs.forEach((f) => f()); }
export function lock() { STATE.status = "locked"; STATE.role = null; STATE.userId = null; STATE.docs = new Map(); subs.forEach((f) => f()); }
export function doc(id) { return STATE.docs.get(id); }
export async function put(kind, data, o = {}) {
  if (o.expectedAccount != null && (STATE.status !== "unlocked" || STATE.userId !== o.expectedAccount)) throw new Error("Vault changed.");
  WRITES.push({ into: STATE.userId, kind, id: o.id, data });
  const id = o.id ?? "x" + WRITES.length; STATE.docs.set(id, { id, kind, data, ws: null }); return id;
}
`);
writeFileSync(actShim, `
import { STATE, WRITES } from ${JSON.stringify(vaultShim)};
export const SETTINGS = new Map();
export async function saveSettings(change, expectedAccount) {
  await new Promise((r) => setTimeout(r, 1));
  if (expectedAccount != null && (STATE.status !== "unlocked" || STATE.userId !== expectedAccount)) throw new Error("Vault changed.");
  if (STATE.status !== "unlocked") throw new Error("Locked.");
  const cur = SETTINGS.get(STATE.userId);
  const p = typeof change === "function" ? change(cur) : change;
  if (!p) return;
  SETTINGS.set(STATE.userId, { ...(cur || {}), ...p });
  WRITES.push({ into: STATE.userId, kind: "settings", data: p });
}
`);
writeFileSync(entry, `export * from ${JSON.stringify(root + "src/mailkind.ts")}; export { STATE, WRITES, open, lock } from ${JSON.stringify(vaultShim)}; export { SETTINGS } from ${JSON.stringify(actShim)};`);
await build({
  plugins: [{ name: "shims", setup(b) {
    b.onResolve({ filter: /^\.\/core\/vault$/ }, (a) => a.importer.endsWith("src/mailkind.ts") ? { path: vaultShim } : undefined);
    b.onResolve({ filter: /^\.\/core\/actions$/ }, (a) => a.importer.endsWith("src/mailkind.ts") ? { path: actShim } : undefined);
  } }],
  entryPoints: [entry], outfile: out, bundle: true, format: "esm", platform: "node", logLevel: "silent",
  define: { "import.meta.env": JSON.stringify({ MODE: "ps", DEV: false }) },
});
// The page's surroundings: storage that survives, the window's timers.
const store = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, String(v)); }, removeItem: (k: string) => { store.delete(k); } };
(globalThis as Record<string, unknown>).window = globalThis;
const M = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });

let n = 0;
const ok = async (name: string, fn: () => unknown) => { await fn(); n++; console.log("ok -", name); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Msg = { type: string; id: string; client: boolean; cloud: boolean };
const posted: Msg[] = [];
const post = (m: object) => { posted.push(m as Msg); };
const lead = (email: string) => ({ key: `n:${email}`, check: true, kind: "human" as const, rules: "human" as const, client: false, from: "omar@atlasgoods.example", name: "Omar", subject: "Re: Spring order", opening: "Thanks, the samples arrived." });
const answer = (id: string, kind = "human", by = "apple") => M.kindMessage({ type: "mailkind:result", id, kind, by });
const intoB = () => M.WRITES.filter((w: { into: string }) => w.into === "B");
const reply = (id: string, mid: string) => ({ id, kind: "reply", ws: null, data: { clientId: "c1", account: "sam@gmail.example", threadId: "t-" + id, lastKey: mid, from: "maya@northwindsilk.example", subject: "Re: The homepage", opening: "Hi Sam", date: "2026-12-12T09:00:00.000Z" } });

await ok("an Instantly verdict waiting in its batch while A locks and B opens: nothing is written into B, it is saved into A when A opens again", async () => {
  M._kindState.reset(); M.WRITES.length = 0; posted.length = 0;
  M.open("A");
  M.kindHold(post, lead("e1"), true, Date.now());
  assert.equal(posted.length, 1, "A asked");
  answer(posted[0].id);                       // the Mac: a person (worth a save: the rules said human too, but a model confirmed it)
  M.lock(); M.open("B");                       // inside the 1.5 s batch
  await sleep(1800);
  assert.deepEqual(intoB(), [], "B's vault got nothing of A's");
  assert.equal(M.SETTINGS.get("B")?.mailKind, undefined);
  M.lock(); M.open("A");
  M.saveKinds();
  await sleep(1800);
  const a = M.SETTINGS.get("A")?.mailKind as { v?: Record<string, { k: string; by: string }> } | undefined;
  assert.equal(a?.v?.e1?.k, "human", "A's result reached A's own settings");
  assert.equal(a?.v?.e1?.by, "apple");
});

await ok("a late answer from the Mac after the switch: B's page never reads it and nothing is written into B; A keeps it", async () => {
  M._kindState.reset(); M.WRITES.length = 0; posted.length = 0;
  M.open("A", [reply("r1", "mid:x1")]);
  M.kindHold(post, { key: "m:mid:x1", check: true, kind: "human", rules: "human", client: false, from: "maya@northwindsilk.example", subject: "Re: The homepage", opening: "Hi Sam" }, true, Date.now());
  M.kindHold(post, lead("e2"), true, Date.now());
  const [askGmail, askLead] = posted;
  M.lock();
  M.open("B", [reply("rB", "mid:x1")]);       // B holds a record for the same message
  answer(askGmail.id, "auto", "apple");
  answer(askLead.id, "auto", "claude");
  M.saveKinds();
  await sleep(1800);
  assert.deepEqual(intoB(), [], "no write into B");
  assert.equal(M.localKind("m:mid:x1"), undefined, "B's page does not see A's answer");
  assert.equal(M.localKind("n:e2"), undefined);
  M.lock(); M.open("A", [reply("r1", "mid:x1")]);
  assert.equal(M.localKind("m:mid:x1")?.kind, "auto", "A's page has it");
  M.saveKinds();
  await sleep(1800);
  const toA = M.WRITES.filter((w: { into: string }) => w.into === "A");
  assert.ok(toA.some((w: { kind: string; id: string; data: { kind?: string } }) => w.kind === "reply" && w.id === "r1" && w.data.kind === "auto"), "A's own record got A's answer");
  assert.equal((M.SETTINGS.get("A")?.mailKind as { v?: Record<string, { k: string }> } | undefined)?.v?.e2?.k, "auto");
});

await ok("B asks for itself: an ask A made for the same email never stands in for B's, and A's answer never answers B's", async () => {
  M._kindState.reset(); M.WRITES.length = 0; posted.length = 0;
  M.open("A");
  M.kindHold(post, lead("e3"), true, Date.now());
  M.lock(); M.open("B");
  M.kindHold(post, lead("e3"), true, Date.now());
  assert.equal(posted.length, 2, "B sent its own check");
  assert.notEqual(posted[0].id, posted[1].id, "each ask carries its own owner's token");
  answer(posted[0].id, "auto", "apple");      // A's answer arrives
  assert.equal(M.localKind("n:e3"), undefined, "it is not B's answer");
  answer(posted[1].id, "human", "apple");
  assert.equal(M.localKind("n:e3")?.kind, "human", "B's own answer is B's");
});

await ok("the Mac's cache is kept per owner on disk, and the shared cache of earlier builds is dropped", async () => {
  const keys = [...store.keys()].filter((k) => k.startsWith("ps-mailkind"));
  assert.ok(!keys.includes("ps-mailkind"), "no cache shared by every owner");
  assert.ok(keys.some((k) => k.endsWith(":A")) && keys.some((k) => k.endsWith(":B")), keys.join(","));
});

console.log(`\n${n} passed`);
