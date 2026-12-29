// Master 1.88 cal401: the developer's Mac said "Could not reach Google Calendar, updated 11 h ago" after the 1.87 update. Master relaunched
// before the network was up, the remembered sign in opened the vault from its saved copy with no Supabase login, and
// nothing signed in again, so sync stopped and calendar-inbox answered every refresh with 401.
// Real vault in the Master (Mac) build; IndexedDB, the network and Supabase are fictional. FICTIONAL data only.
// Run: node --experimental-strip-types tests/cal401-resignin.test.ts
// CAL401_ROOT=<another web tree> runs the same checks on that tree (the 1.87 tree fails them).
import assert from "node:assert/strict";
import { build } from "esbuild";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import * as C from "../src/core/crypto.ts";
import { RED_PROJECT_URL } from "../src/core/project.ts";

const root = process.env.CAL401_ROOT ? process.env.CAL401_ROOT.replace(/\/?$/, "/") : new URL("..", import.meta.url).pathname;
const user = "fictional-cal-owner", pass = "fixture only, opens no account";
const at = "2026-01-01T00:00:00.000Z";

async function bundle() {
  const { outputFiles } = await build({ absWorkingDir: root, stdin: { resolveDir: root, contents: `
    export * as vault from "./src/core/vault";
    export { calStatusFrom } from "./src/core/calstatus";
  ` }, bundle: true, format: "cjs", platform: "node", write: false, logLevel: "silent", jsx: "automatic",
    loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty" },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({ MODE: "ps", DEV: false, BASE_URL: "/client/", VITE_SUPABASE_URL: RED_PROJECT_URL, VITE_SUPABASE_KEY: "sb_publishable_fictional_cal401_fixture" }),
      __MASTER_VERSION__: JSON.stringify({ name: "V1.88", build: "fixture" }),
      __MASTER_BUILD__: JSON.stringify({ flavour: null, core: null, profile: null, features: JSON.parse(readFileSync(root + (existsSync(root + "core-root/features.json") ? "core-root/features.json" : "../features.json"), "utf8")).features, own: null }),
      __MASTER_WHATSNEW__: '""', __WEB_SRC__: '""', __WEB_BUILT__: '""' },
    plugins: [{ name: "supabase-fixture", setup(b) {
      b.onResolve({ filter: /^@supabase\/supabase-js$/ }, () => ({ path: "supabase", namespace: "fixture" }));
      b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: "export const createClient = () => globalThis.fixtureServer;" }));
    } }],
  });
  return new vm.Script(outputFiles[0].text, { filename: "cal401.cjs" });
}

function database() {
  const stores = new Map<string, Map<string, unknown>>();
  const map = (name: string) => { if (!stores.has(name)) stores.set(name, new Map()); return stores.get(name)!; };
  return { map, open(name: string) {
    const m = map(name);
    const request = { onsuccess: () => {}, result: { close() {}, transaction() {
      const tx = { oncomplete: () => {}, objectStore: () => ({
        get(key: string) { const q = { onsuccess: () => {}, result: structuredClone(m.get(key)) }; queueMicrotask(() => q.onsuccess()); return q; },
        put(value: unknown, key: string) { m.set(key, structuredClone(value)); return {}; },
        delete(key: string) { m.delete(key); },
      }) };
      queueMicrotask(() => tx.oncomplete());
      return tx;
    } } };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
}

const wait = (ms = 0) => new Promise<void>((done) => setTimeout(done, ms));
async function until(check: () => boolean, what: string) {
  for (let i = 0; !check() && i < 200; i++) await wait(5);
  assert.ok(check(), what);
}

/** The vault project, as the Mac sees it. `up`: whether a request reaches it (navigator.onLine is separate: it can say
 *  online while the VPN is still connecting). Every request records whether it carried this account's login. */
function fakeServer(net: { onLine: boolean }, keys: unknown) {
  const s = { up: false, session: null as null | { user: { id: string } }, password: "", signIns: 0, revokeNext: false,
    invokes: [] as { name: string; withLogin: boolean; status: number }[], rpcs: [] as { name: string; withLogin: boolean }[] };
  const ok = (data: unknown) => ({ data, error: null });
  const down = () => ({ data: null, error: new Error("TypeError: Load failed") });
  const sb = {
    auth: {
      onAuthStateChange() {},
      async getSession() { return ok({ session: s.session }); },
      async signInWithPassword(o: { email: string; password: string }) {
        s.signIns++;
        if (!s.up || !net.onLine) return { data: { user: null, session: null }, error: new Error("Load failed") };
        if (o.password !== s.password) return { data: { user: null, session: null }, error: new Error("Invalid login credentials") };
        s.session = { user: { id: user } };
        return ok({ user: { id: user }, session: s.session });
      },
      async signOut() { s.session = null; },
    },
    channel() { return { on() { return this; }, subscribe() { return this; }, send() {} }; }, removeChannel() {},
    async rpc(name: string) {
      s.rpcs.push({ name, withLogin: !!s.session });
      if (!s.up) return down();
      if (name === "vault_role") return ok(s.session ? "red" : "client");   // the publishable key alone is nobody's owner
      if (name === "vault_probe") return s.session ? ok({ r: "0", rfp: "0", i: "0", k: "0" }) : ok(null);
      return ok(null);
    },
    from(name: string) {
      const chain = (data: unknown) => {
        const q: Record<string, unknown> = {};
        for (const f of ["select", "order", "range", "gt", "eq", "limit"]) q[f] = () => q;
        q.in = async () => s.up ? ok([]) : down();
        q.maybeSingle = async () => s.up ? ok(data) : down();
        q.then = (done: (o: unknown) => void) => done(s.up ? ok(data ?? []) : down());
        q.delete = () => q; q.upsert = () => q; q.update = () => q; q.insert = () => q; q.single = q.maybeSingle;
        return q;
      };
      return chain(name === "user_keys" ? keys : null);
    },
    functions: {
      async invoke(name: string) {
        if (!s.up) { s.invokes.push({ name, withLogin: !!s.session, status: 0 }); return { data: null, error: new Error("Failed to send a request to the Edge Function") }; }
        const status = !s.session || s.revokeNext ? 401 : 200;
        s.revokeNext = false;
        s.invokes.push({ name, withLogin: !!s.session, status });
        if (status === 401) return { data: null, error: Object.assign(new Error("Edge Function returned a non-2xx status code"), { context: { status: 401 } }) };
        return ok({ ok: true, lastOk: "2026-01-01T00:05:00.000Z", connected: true });
      },
    },
  };
  return { s, sb };
}

const code = await bundle();
let clock = 0;
class FixtureDate extends Date { static now() { return Date.now() + clock; } }

async function mac() {
  const login = await C.loginEmail(user);
  const { authPassword, kek } = await C.deriveFromPassphrase(pass, user, undefined, true);
  const raw = C.b64url(new Uint8Array(await crypto.subtle.exportKey("raw", kek)));
  const vk = await C.newAesKey();
  const kp = await C.newInboxKeypair();
  const keys = { wrapped_vk: await C.wrapKey(kek, vk, C.aad.vk), public_key: kp.publicKey, wrapped_private_key: await C.encryptBytes(vk, kp.privatePkcs8, C.aad.priv) };
  const idb = database();
  const net = { onLine: true, userAgent: "Macintosh" };
  const server = fakeServer(net, keys);
  server.s.password = authPassword;
  const values = new Map<string, string>();
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k) };
  const ev = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible", querySelector: () => null, querySelectorAll: () => [], documentElement: { classList: { add() {}, contains: () => false, toggle() {} }, dataset: {} } });
  const module = { exports: {} as Record<string, any> };
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const context = vm.createContext({ module, exports: module.exports, require: createRequire(import.meta.url), console,
    URL, URLSearchParams, TextEncoder, TextDecoder, ArrayBuffer, Uint8Array, Event, EventTarget, structuredClone, crypto, atob, btoa, performance, Date: FixtureDate,
    navigator: net, indexedDB: idb, localStorage: storage, sessionStorage: storage, location: new URL("ps://app/client/"), document: doc,
    fixtureServer: server.sb, webkit: { messageHandlers: {} },
    setTimeout: (f: () => void, ms: number) => { const t = setTimeout(f, ms); timers.add(t); return t.unref(); }, clearTimeout,
    setInterval: () => 0, clearInterval: () => {},
    addEventListener: ev.addEventListener.bind(ev), removeEventListener: ev.removeEventListener.bind(ev), dispatchEvent: ev.dispatchEvent.bind(ev),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    fetch: (url: unknown) => { throw new Error(`No external fetch: ${url}`); },
  });
  context.window = context;
  code.runInContext(context);
  const page = module.exports;
  // The saved copy from before the update (the Mac had synced earlier).
  idb.map("cincee-vault").set(`${login}:meta`, { login, userId: user, role: "owner", primary: true, red: true, keys, wsKeys: [], cursor: at, lastSync: at });
  idb.map("cincee-vault").set(`${login}:rows`, {});
  return { page, server: server.s, net, authPassword, raw, ev, stop: () => timers.forEach(clearTimeout) };
}

let passed = 0, failed = 0;
const check = async (name: string, f: () => Promise<void>) => {
  try { await f(); passed++; console.log(`ok - ${name}`); }
  catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).message || e).split("\n")[0]}`); }
};

await check("after an update relaunch with the network still coming up, the vault opens offline and signs in again once the server answers", async () => {
  const m = await mac();
  const v = m.page.vault;
  // The relaunch: navigator says online, but the VPN is not up yet, so the sign in never reaches the server.
  await v.unlockRemembered(user, m.authPassword, m.raw);
  assert.equal(v.vaultStore.get().status, "unlocked");
  assert.equal(m.server.session, null, "no login yet");
  // The network comes up: the online event (or the next paced sync, a wake, a Tab hold) syncs.
  m.server.up = true;
  clock += 31_000;
  m.ev.dispatchEvent(new Event("online"));
  await until(() => m.server.session !== null, "the vault signed in again with the held login once the server answered");
  await v.sync();
  assert.equal(v.vaultStore.get().syncError, null, "sync works again");
  assert.ok(m.server.rpcs.some((r) => r.name === "vault_probe" && r.withLogin), "the probe went out with the account's login");
  // The Meetings refresh now reaches Google Calendar.
  const r = await v.refreshCalendar();
  assert.equal(r.ok, true);
  assert.equal(r.error, undefined);
  assert.ok(m.server.invokes.length > 0 && m.server.invokes.every((i) => i.withLogin), "calendar-inbox only ever asked with the login");
  assert.equal(v.vaultStore.get().role, "owner", "the role check never judged the publishable key alone");
  m.stop();
});

await check("an owner only function is never called without the login, and the line says Offline, not Could not reach Google Calendar", async () => {
  const m = await mac();
  const v = m.page.vault;
  await v.unlockRemembered(user, m.authPassword, m.raw);
  const r = await v.refreshCalendar();   // still offline: tried to sign in just now, not again for 30 s
  assert.equal(m.server.invokes.filter((i) => !i.withLogin).length, 0, "no calendar-inbox call without the login");
  assert.equal(m.page.calStatusFrom(r, Date.now()).error, "Offline");
  m.stop();
});

await check("a 401 from calendar-inbox signs in again once and asks again", async () => {
  const m = await mac();
  const v = m.page.vault;
  m.server.up = true;
  await v.unlockRemembered(user, m.authPassword, m.raw);
  assert.ok(m.server.session, "signed in at unlock");
  const before = m.server.signIns;
  m.server.revokeNext = true;   // the server no longer takes the login it held (revoked, expired)
  clock += 31_000;
  const r = await v.refreshCalendar();
  assert.equal(r.ok, true, "the second ask, with a fresh login, worked");
  assert.equal(m.server.signIns, before + 1, "one new sign in");
  assert.deepEqual(m.server.invokes.map((i) => i.status), [401, 200]);
  m.stop();
});

await check("a login the server refuses (new passphrase elsewhere) reads Sign in again, and is not retried", async () => {
  const m = await mac();
  const v = m.page.vault;
  await v.unlockRemembered(user, m.authPassword, m.raw);   // offline open
  m.server.password = "changed on another device";
  m.server.up = true;
  clock += 31_000;
  await v.sync();
  assert.equal(v.vaultStore.get().syncError, "Signed out on the server. Lock and unlock to reconnect.");
  const r = await v.refreshCalendar();
  assert.equal(m.page.calStatusFrom(r, Date.now()).error, "Sign in again");
  const tries = m.server.signIns;
  clock += 120_000;
  await v.sync(); await v.refreshCalendar();
  assert.equal(m.server.signIns, tries, "a refused login is not sent again");
  assert.equal(m.server.invokes.filter((i) => !i.withLogin).length, 0);
  m.stop();
});

await check("calendar status words: a 401 or a missing login reads Sign in again; other failures are unchanged", async () => {
  const m = await mac();
  const from = (error: string) => m.page.calStatusFrom({ ok: false, error }, 0).error;
  assert.equal(from("unauthorized"), "Sign in again");
  assert.equal(from("Unauthorized"), "Sign in again");
  assert.equal(from("http 401"), "Sign in again");
  assert.equal(from("Offline"), "Offline");
  assert.equal(from("feed 404"), "Google refused the calendar link");
  assert.equal(from("Edge Function returned a non-2xx status code"), "Could not reach Google Calendar");
  m.stop();
});

console.log(`cal401: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
