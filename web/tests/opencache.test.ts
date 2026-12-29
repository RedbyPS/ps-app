// Run: node --experimental-strip-types tests/opencache.test.ts
// Master 1.80 gos-perf: opening the vault and the rebuild after a sync (core/opencache.ts, core/vault.ts rebuildDocs).
// The rules first, then a timing of the old way (one decrypt after another, everything again after a sync) against the
// new one, with real WebCrypto AES-256-GCM on a FICTIONAL vault of made up records. The timing is this Mac's Node, not a
// phone: it shows the shape of the change, not the phone's numbers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const { OpenCache, mapPool, sameDoc } = await import("../src/core/opencache.ts");
const C = await import("../src/core/crypto.ts");

let n = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => { await fn(); n++; console.log("ok -", name); };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- OpenCache ----------
await ok("an entry is used only for the same sealed text, workspace and key object", () => {
  const k1 = {}, k2 = {};
  const c = new OpenCache<object>();
  c.set("a", "ct1", null, k1, { kind: "todo", data: { t: 1 } });
  assert.deepEqual(c.get("a", "ct1", null, k1), { kind: "todo", data: { t: 1 } });
  assert.equal(c.get("a", "ct2", null, k1), undefined, "a new sealed copy opens again");
  assert.equal(c.get("a", "ct1", "ws1", k1), undefined, "another workspace never reuses it");
  assert.equal(c.get("a", "ct1", null, k2), undefined, "another key (a new unlock) never reuses it");
  assert.equal(c.get("b", "ct1", null, k1), undefined);
});
await ok("keepOnly drops records that left the vault, clear drops all", () => {
  const k = {};
  const c = new OpenCache<object>();
  for (const id of ["a", "b", "c"]) c.set(id, id, null, k, { kind: "todo", data: id });
  c.keepOnly(new Set(["b"]));
  assert.equal(c.size, 1);
  assert.ok(c.get("b", "b", null, k));
  c.clear();
  assert.equal(c.size, 0);
});

// ---------- mapPool ----------
await ok("mapPool keeps the input order and never runs more than the limit at once", async () => {
  let running = 0, most = 0;
  const out = await mapPool([30, 5, 20, 1, 10, 2, 8], 3, async (ms, i) => {
    running++; most = Math.max(most, running);
    await wait(ms);
    running--;
    return `${i}:${ms}`;
  });
  assert.deepEqual(out, ["0:30", "1:5", "2:20", "3:1", "4:10", "5:2", "6:8"]);
  assert.equal(most, 3);
});
await ok("mapPool on an empty list, a limit of 0 or more than the items", async () => {
  assert.deepEqual(await mapPool([], 8, async (x) => x), []);
  assert.deepEqual(await mapPool([1, 2], 0, async (x) => x * 2), [2, 4]);
  assert.deepEqual(await mapPool([1, 2], 50, async (x) => x * 2), [2, 4]);
});
await ok("mapPool fails like a plain loop when one step throws", async () => {
  await assert.rejects(mapPool([1, 2, 3], 2, async (x) => { if (x === 2) throw new Error("boom"); return x; }), /boom/);
});

// ---------- sameDoc ----------
await ok("sameDoc keeps the earlier object only when every field is the same", () => {
  const data = { title: "Fictional task" };
  const a = { id: "x", ws: null, kind: "todo", data, author: "u", updatedAt: "t1", pending: false };
  assert.equal(sameDoc(a, { ...a }), a);
  assert.equal(sameDoc(undefined, a), a);
  for (const change of [{ data: { ...data } }, { updatedAt: "t2" }, { pending: true }, { ws: "w" }, { author: "v" }, { kind: "settings" }]) {
    const b = { ...a, ...change };
    assert.equal(sameDoc(a, b), b, JSON.stringify(change));
  }
});

// ---------- the vault uses it ----------
await ok("core/vault.ts: rebuildDocs opens through the cache a few at a time, and lock clears it", () => {
  const v = readFileSync(new URL("../src/core/vault.ts", import.meta.url), "utf8");
  const rb = v.slice(v.indexOf("async function rebuildDocs("), v.indexOf("// ---------- unlock / lock ----------"));
  assert.match(rb, /await mapPool\(list, \d+, \(\[r\]\) => decryptRow\(r, true, current\)\)/);
  assert.match(rb, /sameDoc\(snap\.docs\.get\(d\.id\)/);
  assert.match(rb, /const current = \(\) => meta === account && active\?\.\(\) !== false;/, "a lock or replaced pull never puts the old documents back");
  const lk = v.slice(v.indexOf("export function lock()"), v.indexOf("export async function signOutAndForget"));
  assert.match(lk, /opened\.clear\(\)/, "no opened copy outlives a lock");
  // Master 1.80 merge: ios and gos-perf each added a cache; ONE is left, inside the one decrypt function.
  assert.doesNotMatch(v, /rowcache|PlainCache|openRow/, "no second decrypt cache");
  assert.equal(v.match(/new OpenCache</g)?.length, 1, "one cache");
  const or = v.slice(v.indexOf("async function decryptRow("), v.indexOf("// A record's kind must match its scope"));
  assert.match(or, /cached \? opened\.get\(/, "only rebuildDocs reads the cache; merges always decrypt fresh");
  assert.match(or, /C\.aad\.record\(r\.id, r\.workspace_id\)/, "the same record bound AAD as before");
  assert.match(or, /if \(cached && key === \(r\.workspace_id \? WKS\.get\(r\.workspace_id\) : VK\)\) opened\.set/, "kept only while the key is still the vault's");
  assert.match(or, /scopeOk\(p\.kind, r\)/, "the scope rule runs on every rebuild, cached or not");
});

// ---------- timing on a fictional vault ----------
await ok("timing: a fictional vault opens faster, and a sync that changed 5 records opens 5", async () => {
  const N = 3000;
  const vk = await C.importAesRaw(C.randomBytes(32));
  const rows: { id: string; ct: string; ws: null }[] = [];
  for (let i = 0; i < N; i++) {
    const id = `fict-${i}`;
    const data = { title: `Fictional task ${i}`, notes: "x".repeat(200 + (i % 7) * 120), done: i % 3 === 0, order: i };
    rows.push({ id, ct: await C.encryptJson(vk, { kind: "todo", data }, C.aad.record(id, null)), ws: null });
  }
  let decrypts = 0;
  const open = async (r: { id: string; ct: string }) => { decrypts++; return C.decryptJson(vk, r.ct, C.aad.record(r.id, null)); };
  // the old way: one after another, everything every time
  const t0 = performance.now();
  for (const r of rows) await open(r);
  const oldFirst = performance.now() - t0;
  // the new way
  const cache = new OpenCache<CryptoKey>();
  const viaCache = async (r: { id: string; ct: string }) => {
    const hit = cache.get(r.id, r.ct, null, vk);
    if (hit) return hit;
    const p = await open(r) as { kind: string; data: unknown };
    cache.set(r.id, r.ct, null, vk, p);
    return p;
  };
  decrypts = 0;
  const t1 = performance.now();
  const first = await mapPool(rows, 12, viaCache);
  const newFirst = performance.now() - t1;
  assert.equal(decrypts, N);
  assert.equal((first[42] as { data: { title: string } }).data.title, "Fictional task 42");
  // a sync changed 5 records
  for (const i of [3, 99, 500, 1200, 2999]) rows[i] = { ...rows[i], ct: await C.encryptJson(vk, { kind: "todo", data: { title: `Changed ${i}` } }, C.aad.record(rows[i].id, null)) };
  decrypts = 0;
  const t2 = performance.now();
  const again = await mapPool(rows, 12, viaCache);
  const newSync = performance.now() - t2;
  assert.equal(decrypts, 5, "only the changed records are opened again");
  assert.equal((again[500] as { data: { title: string } }).data.title, "Changed 500");
  assert.equal(again[42], first[42], "an unchanged record keeps the same object");
  const t3 = performance.now();
  for (const r of rows) await open(r);
  const oldSync = performance.now() - t3;
  console.log(`   ${N} fictional records, this Mac: open old ${oldFirst.toFixed(0)} ms, new ${newFirst.toFixed(0)} ms; rebuild after a 5 record sync old ${oldSync.toFixed(0)} ms, new ${newSync.toFixed(1)} ms`);
  assert.ok(newSync < oldSync / 5, "the rebuild after a small sync is far cheaper");
});

console.log(`\n${n} passed`);
