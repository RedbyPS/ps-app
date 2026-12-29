// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/laterstart.test.ts
// "Log in and create a password later" (core/laterstart.ts): when the Mac's Sign in form shows it, and what one click does.
// Fakes only: an in memory device store and key holder standing in for IndexedDB and the Keychain, fictional names, no
// network, no Keychain, no app.
import assert from "node:assert/strict";
import * as C from "../src/core/crypto.ts";
import { LATER_WORDS, laterStarter, showLater, type LaterView } from "../src/core/laterstart.ts";
import { createLocalVault, openLocalVault, readHead, type HolderGet, type KeyHolder, type KV } from "../src/core/localstore.ts";

const tests: [string, () => Promise<void>][] = [];
const ok = (name: string, fn: () => Promise<void>) => tests.push([name, fn]);

function memKV(): KV & { m: Map<string, unknown>; writes: number } {
  const m = new Map<string, unknown>();
  const copy = (v: unknown) => { try { return structuredClone(v); } catch { return v; } };
  const kv = {
    m, writes: 0,
    async get<T>(k: string) { return copy(m.get(k)) as T | undefined; },
    async set(k: string, v: unknown) { kv.writes++; m.set(k, copy(v)); },
    async setMany(e: [string, unknown][]) { kv.writes++; for (const [k, v] of e) m.set(k, copy(v)); },
    async del(k: string) { kv.writes++; m.delete(k); },
  };
  return kv;
}
/** The Mac's Keychain item, kept in `box` so a new holder (the app after a restart) finds the same key. */
function keychain(box: { key: CryptoKey | null }): KeyHolder {
  return {
    name: "keychain",
    async get(): Promise<HolderGet> { return box.key ? { status: "ok", kek: box.key } : { status: "missing" }; },
    async create() { if (box.key) throw new Error("a key is already there"); box.key = await C.newAesKey(); return box.key; },
    async forget() { box.key = null; },
  };
}
/** One fictional Mac: its store, its Keychain, its last signed in username and the vault's status. */
function mac(o: { lastUser?: string } = {}) {
  const kv = memKV(), box = { key: null as CryptoKey | null };
  const d = { kv, box, lastUser: o.lastUser ?? "", status: "locked", starts: 0, custom: false };
  const canStart = async () => !d.custom && !d.lastUser && !(await readHead(kv));   // localfirst.ts canStartHere
  const start = async () => {                                                         // localfirst.ts startNow
    d.starts++;
    const { head } = await createLocalVault(kv, [keychain(box)], "");
    d.status = "unlocked";
    return void head;
  };
  return { d, canStart, start, starter: () => laterStarter({ status: () => d.status, canStart, start }) };
}
const view = (p: Partial<LaterView> = {}): LaterView => ({ platform: "mac", canStart: true, mode: "unlock", creating: false, ...p });

ok("words: the approved draft wording, no dashes", async () => {
  assert.equal(LATER_WORDS.go, "Log in and create a password later");
  for (const w of Object.values(LATER_WORDS)) assert.ok(!/[\u2013\u2014]/.test(w), w);
});

ok("shown: only on the Mac's sign in of a device that could Start now", async () => {
  assert.equal(showLater(view()), true);
  assert.equal(showLater(view({ canStart: null })), false, "still checking");
  assert.equal(showLater(view({ canStart: false })), false, "used before, data here or own project linked");
  assert.equal(showLater(view({ mode: "recover" })), false, "recovery key form");
  assert.equal(showLater(view({ mode: "setup" })), false, "setup code form");
  assert.equal(showLater(view({ creating: true })), false, "Create account of a linked project");
  assert.equal(showLater(view({ platform: "phone" })), false, "phone app: no Turn on sync yet");
  assert.equal(showLater(view({ platform: "web" })), false, "iPhone web app: its Connect screen has Start now");
  assert.equal(showLater(view({ platform: null })), false, "website");
});

ok("click: a fresh Mac starts its encrypted list, and it opens again after a restart", async () => {
  const m = mac();
  assert.equal(await m.starter().run(), "started");
  assert.equal(m.d.starts, 1);
  const head = await readHead(m.d.kv);
  assert.ok(head && head.state === "local" && head.wraps.keychain, "head with a Keychain wrap");
  // Restart: a new app, a new holder object, the same store and Keychain item.
  const again = await openLocalVault(m.d.kv, [keychain(m.d.box)]);
  assert.equal(again.status, "ok");
  if (again.status === "ok") assert.equal(again.head.id, head!.id);
  // After the restart the button is gone: canStartHere says no, and a click starts nothing.
  assert.equal(await m.canStart(), false);
  m.d.status = "locked";
  assert.equal(await m.starter().run(), "gone");
  assert.equal(m.d.starts, 1);
});

ok("many clicks and Enter while it runs: one start", async () => {
  const m = mac();
  const s = m.starter();
  const all = await Promise.all([s.run(), s.run(), s.run(), s.run(), s.run()]);
  assert.deepEqual(all, ["started", "started", "started", "started", "started"]);
  assert.equal(m.d.starts, 1);
  assert.equal(s.running(), false);
});

ok("busy: a sign in already running, or one that started during the check, starts nothing", async () => {
  const m = mac();
  m.d.status = "busy";
  assert.equal(await m.starter().run(), "busy");
  const n = mac();
  const s = laterStarter({ status: () => n.d.status, canStart: async () => { n.d.status = "busy"; return n.canStart(); }, start: n.start });
  assert.equal(await s.run(), "busy");
  assert.equal(m.d.starts + n.d.starts, 0);
  assert.equal(m.d.kv.writes + n.d.kv.writes, 0);
});

ok("an account was used here (the developer's Mac and every signed in Mac): nothing is written", async () => {
  const m = mac({ lastUser: "fictional-sam" });
  assert.equal(await m.starter().run(), "gone");
  assert.equal(m.d.kv.writes, 0);
  assert.equal(m.d.box.key, null);
});

ok("a project of the person's own is linked: no start, the chosen project stays", async () => {
  const m = mac();
  m.d.custom = true;
  assert.equal(await m.starter().run(), "gone");
  assert.equal(m.d.kv.writes, 0);
});

ok("a saved copy on this device is never replaced", async () => {
  const m = mac();
  await createLocalVault(m.d.kv, [keychain(m.d.box)], "Fictional Robin");
  const before = JSON.stringify([...m.d.kv.m.entries()]);
  assert.equal(await m.starter().run(), "gone");
  assert.equal(JSON.stringify([...m.d.kv.m.entries()]), before);
  // Even past the check, the store itself refuses a second vault.
  await assert.rejects(createLocalVault(m.d.kv, [keychain(m.d.box)], ""), /already data on this device/);
});

ok("a failed start says so, clears, and can be tried again", async () => {
  const m = mac();
  let fail = true;
  const s = laterStarter({ status: () => m.d.status, canStart: m.canStart, start: async () => { if (fail) throw new Error("This device could not keep a key safe, so nothing was saved."); await m.start(); } });
  await assert.rejects(s.run(), /could not keep a key safe/);
  assert.equal(s.running(), false);
  fail = false;
  assert.equal(await s.run(), "started");
});

let n = 0;
for (const [name, fn] of tests) {
  try { await fn(); n++; console.log(`ok ${name}`); }
  catch (e) { console.error(`FAIL ${name}\n`, e); process.exitCode = 1; }
}
console.log(`${n} of ${tests.length} passed`);
