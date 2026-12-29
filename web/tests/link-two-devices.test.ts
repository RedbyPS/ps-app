// Master 1.89 link (the developer, 11 Dec 2026: "phone and Mac always linked"): proof with two devices.
// Two REAL vault clients, the Mac's page (the "ps" build) and the phone's page (the "gos" build), each with the REAL
// supabase-js and realtime-js, its own storage and its own network, signed in to one account on a LOCAL stand in for
// the Supabase project (tests/support/linkfake.ts: PostgREST, GoTrue and Realtime in this process, a delay on every
// hop). No real server, no socket on any interface, FICTIONAL data only. Real timers.
//
// 1. A change made on one device reaches the other within seconds while both are online: measured both ways, p95
//    asserted under 3 s, the numbers printed.
// 2. The failure cases: an expired session, a dropped socket, a socket that stays open but silent, the laptop asleep
//    and awake again, offline then online, the phone shell's own live link saying down, a refused login, and a break
//    that lasts 10 minutes (the card).
// Silent: no audio, no browser, nothing left running.
// Run: node --experimental-strip-types tests/link-two-devices.test.ts
// LINK_ROOT=<another web tree> LINK_BASE=1 measures the same change on a tree without the link engine (1.88).
import assert from "node:assert/strict";
import { build } from "esbuild";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import * as C from "../src/core/crypto.ts";
import { RED_PROJECT_URL } from "../src/core/project.ts";
import { fakeSupabase, type FakeNet } from "./support/linkfake.ts";

const here = new URL("..", import.meta.url).pathname;
const root = process.env.LINK_ROOT ? process.env.LINK_ROOT.replace(/\/?$/, "/") : here;
const BASE = process.env.LINK_BASE === "1";   // a tree without core/linkwatch.ts: only the arrival time is measured
const user = "11111111-2222-4333-8444-555555555555", pass = "fixture only, opens no account";
const KEY = "sb_publishable_fictional_link_fixture_key";
const at = "2026-01-01T00:00:00.000Z";
const OFFLINE = "Offline. Changes are saved on this device and will sync.";

async function bundle(mode: "ps" | "gos") {
  const { outputFiles } = await build({ absWorkingDir: root, nodePaths: [here + "node_modules"], stdin: { resolveDir: root, contents: `
    export * as vault from "./src/core/vault";
    export { addTodo } from "./src/core/actions";
    ${BASE ? "" : `export * as link from "./src/core/linkwatch";
    export * as health from "./src/core/linkhealth";
    export * as phone from "./src/linkphone";
    export * as beat from "./src/devicebeat";
    ${mode === "ps" ? `export * as ps from "./src/master";` : ""}`}
  ` }, bundle: true, format: "cjs", platform: "browser", write: false, logLevel: "silent", jsx: "automatic",
    loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty" },
    // The phone shell is not here: its bridge is a stand in that records what the page posts and lets the test speak as the shell.
    plugins: BASE ? [] : [{ name: "shell-stand-in", setup(b) {
      b.onResolve({ filter: /gos\/bridge$/ }, (a) => (a.importer.endsWith("linkphone.ts") ? { path: "shell-stand-in", namespace: "stub" } : null));
      b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ loader: "ts", contents: `
        export const GOS = ${mode === "gos"};
        const w = globalThis as any;
        export function gosPost(m: object) { (w.__shellPosts ||= []).push(m); }
        export function onShell(f: (m: Record<string, unknown>) => void) { (w.__shellSays ||= []).push(f); return () => {}; }
      ` }));
    } }],
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({ MODE: mode, DEV: false, BASE_URL: "/client/", VITE_SUPABASE_URL: RED_PROJECT_URL, VITE_SUPABASE_KEY: KEY }),
      __MASTER_VERSION__: JSON.stringify({ name: "V1.89", build: "fixture" }),
      __MASTER_BUILD__: JSON.stringify({ flavour: null, core: null, profile: null, features: JSON.parse(readFileSync(root + (existsSync(root + "core-root/features.json") ? "core-root/features.json" : "../features.json"), "utf8")).features, own: null }),
      __MASTER_WHATSNEW__: '""', __WEB_SRC__: '""', __WEB_BUILT__: '""' },
  });
  return new vm.Script(outputFiles[0].text, { filename: `link-${mode}.cjs` });
}

function database() {
  const stores = new Map<string, Map<string, unknown>>();
  const map = (name: string) => { if (!stores.has(name)) stores.set(name, new Map()); return stores.get(name)!; };
  return { map, open(name: string) {
    const m = map(name);
    const request = { onsuccess: () => {}, onupgradeneeded: null, result: { close() {}, objectStoreNames: { contains: () => true }, createObjectStore() {}, transaction() {
      const tx = { oncomplete: () => {}, onerror: () => {}, objectStore: () => ({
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
/** Wait until `ok()` (polled every 5 ms) or `ms` pass. Returns how long it took, or -1. */
async function until(ok: () => boolean, ms: number): Promise<number> {
  const t0 = performance.now();
  while (performance.now() - t0 < ms) { if (ok()) return performance.now() - t0; await wait(5); }
  return ok() ? performance.now() - t0 : -1;
}

// One clock for the whole world (the server and both devices), so "ten minutes later" needs no ten minutes.
let clock = 0;
class FixtureDate extends Date {
  constructor(...a: unknown[]) { if (a.length === 0) super(Date.now() + clock); else super(...(a as [string])); }
  static now() { return Date.now() + clock; }
}

const scripts = { ps: await bundle("ps"), gos: await bundle("gos") };

async function world(role = "owner") {
  const login = await C.loginEmail(user);
  const { authPassword, kek } = await C.deriveFromPassphrase(pass, user, undefined, true);
  const raw = C.b64url(new Uint8Array(await crypto.subtle.exportKey("raw", kek)));
  const vk = await C.newAesKey();
  const kp = await C.newInboxKeypair();
  const keys = { user_id: user, wrapped_vk: await C.wrapKey(kek, vk, C.aad.vk), wrapped_vk_prev: null, public_key: kp.publicKey, wrapped_private_key: await C.encryptBytes(vk, kp.privatePkcs8, C.aad.priv) };
  const server = fakeSupabase({ user, keys, now: () => FixtureDate.now(), role });
  server.s.password = authPassword;
  const devices: Awaited<ReturnType<typeof device>>[] = [];

  async function device(who: "mac" | "phone") {
    const idb = database();
    const net: FakeNet & { userAgent: string; language: string } = { onLine: true, frozen: false, thaw: null, userAgent: who === "mac" ? "Macintosh" : "Android", language: "en-GB" };
    const values = new Map<string, string>();
    const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k), key: () => null, length: 0, clear: () => values.clear() };
    const ev = new EventTarget();
    const el = () => ({ style: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, dataset: {}, setAttribute() {}, appendChild() {}, remove() {}, addEventListener() {} });
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible", hidden: false, querySelector: () => null, querySelectorAll: () => [], createElement: el, head: el(), body: el(), documentElement: el() });
    const module = { exports: {} as Record<string, any> };
    // Real timers. While the device sleeps they are held, and they all run at once when it wakes (as a frozen page's do).
    const timers = new Set<ReturnType<typeof setTimeout>>(), ticks = new Set<ReturnType<typeof setInterval>>();
    const held = new Map<unknown, () => void>();
    let wakeUp: (() => void) | null = null;
    const run = (key: unknown, f: () => void) => { if (net.frozen) held.set(key, f); else { try { f(); } catch { /* as a page: one failed callback does not stop the rest */ } } };
    const quiet = { ...console, warn() {}, error() {}, log() {} };
    const context = vm.createContext({ module, exports: module.exports, require: createRequire(import.meta.url), console: quiet,
      URL, URLSearchParams, TextEncoder, TextDecoder, ArrayBuffer, Uint8Array, DataView, Event, EventTarget, structuredClone, crypto, atob, btoa, performance, Date: FixtureDate,
      Headers, Request, Response, AbortController, AbortSignal, Blob, FormData, ReadableStream, DOMException, WebSocket: server.socketFor(who, net), queueMicrotask,
      navigator: net, indexedDB: idb, localStorage: storage, sessionStorage: storage, location: new URL(who === "mac" ? "ps://app/client/" : "https://appassets.androidplatform.net/client/"), document: doc,
      webkit: { messageHandlers: {} },
      setTimeout: (f: (...a: unknown[]) => void, ms?: number, ...a: unknown[]) => { const t = setTimeout(() => { timers.delete(t); run(t, () => f(...a)); }, ms); timers.add(t); t.unref(); return t; },
      clearTimeout: (t: ReturnType<typeof setTimeout>) => { clearTimeout(t); timers.delete(t); held.delete(t); },
      setInterval: (f: () => void, ms?: number) => { const t = setInterval(() => run(t, f), ms); ticks.add(t); t.unref(); return t; },
      clearInterval: (t: ReturnType<typeof setInterval>) => { clearInterval(t); ticks.delete(t); held.delete(t); },
      requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
      addEventListener: ev.addEventListener.bind(ev), removeEventListener: ev.removeEventListener.bind(ev), dispatchEvent: ev.dispatchEvent.bind(ev),
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      fetch: server.fetchFor(who, net),
    });
    context.window = context; context.globalThis = context; context.self = context;
    scripts[who === "mac" ? "ps" : "gos"].runInContext(context);
    const page = module.exports;
    // Each device had synced before (its own saved copy), as the developer's have.
    idb.map("cincee-vault").set(`${login}:meta`, { login, userId: user, role: "owner", primary: true, red: role === "red", keys, wsKeys: [], cursor: null, lastSync: at });
    idb.map("cincee-vault").set(`${login}:rows`, {});
    const d = {
      who, page, v: page.vault, link: page.link, health: page.health, net, ev, doc, context,
      unlock: () => (who === "mac" ? page.vault.unlockRemembered(user, authPassword, raw) : page.vault.unlockOnDevice(user, authPassword, raw)) as Promise<void>,
      snap: () => page.vault.vaultStore.get() as { status: string; online: boolean; lastSync: string | null; syncError: string | null; pendingCount: number; docs: Map<string, { kind: string; data: any }> },
      view: () => plain(page.link.linkStore.get().view) as { state: string; why: string; card: boolean; mending: boolean; other: { role: string; name: string; at: number; here: boolean } | null },
      words: () => plain(page.health.linkWords(page.link.linkStore.get().view, FixtureDate.now())) as { line: string; detail: string; action: { id: string; label: string } | null; tone: string },
      card: () => plain(page.health.linkCard(page.link.linkStore.get().view, FixtureDate.now())) as { id: string; title: string; sub: string; actions: { id: string; label: string }[] } | null,
      debug: () => page.link.linkDebug() as { chan: string; echoMissed: number; tries: number; mends: number; subTries: number; noAck: boolean; heard: number; peers: number },
      /** The lid closes: nothing runs, nothing is sent, and the far end forgets the socket without this device seeing it close. */
      sleep() { net.frozen = true; net.thaw = new Promise<void>((r) => { wakeUp = r; }); server.silenceSockets(who); },
      /** The lid opens: held timers fire late, and the shell tells the page (master.ts "wake" calls reconnect). */
      wake() { net.frozen = false; wakeUp?.(); wakeUp = null; net.thaw = null; const late = [...held.values()]; held.clear(); late.forEach((f) => { try { f(); } catch { /* next */ } }); if (who === "mac") page.vault.reconnect(); },
      offline() { net.onLine = false; ev.dispatchEvent(new Event("offline")); server.dropSockets(who); },
      online() { net.onLine = true; ev.dispatchEvent(new Event("online")); },
      stop() { try { page.vault.lock(); } catch { /* already locked */ } timers.forEach(clearTimeout); ticks.forEach(clearInterval); timers.clear(); ticks.clear(); held.clear(); },
    };
    devices.push(d);
    return d;
  }
  return { server, device, stop: () => devices.forEach((d) => d.stop()) };
}
type World = Awaited<ReturnType<typeof world>>;
type Device = Awaited<ReturnType<World["device"]>>;

/** Both devices unlocked, synced, live channel joined, and each knows the other. */
async function pair(role = "owner") {
  const w = await world(role);
  const mac = await w.device("mac"), phone = await w.device("phone");
  if (!BASE) { mac.link.setLinkIdentity("macfixture001", "Fictional MacBook"); phone.link.setLinkIdentity("phonefixture1", "Fictional Pixel"); }
  // As the developer's devices are set: Remember me on the Mac, Stay signed in on the phone (neither locks by itself after idle time).
  mac.v.setMasterKeepOpen(true); phone.v.setMasterKeepOpen(true);
  await Promise.all([mac.unlock(), phone.unlock()]);
  assert.equal(mac.snap().status, "unlocked"); assert.equal(phone.snap().status, "unlocked");
  if (!BASE) {
    assert.ok(await until(() => mac.debug().chan === "up" && phone.debug().chan === "up", 6_000) >= 0, `live channels joined (mac ${mac.debug().chan}, phone ${phone.debug().chan})`);
    assert.ok(await until(() => mac.view().other?.role === "phone" && phone.view().other?.role === "mac", 6_000) >= 0, "each device knows the other");
  } else await wait(1500);
  return { w, mac, phone, server: w.server };
}
let n = 0;
/** A fictional task made on `from`; how long until `to` shows it (ms), or -1. */
async function change(from: Device, to: Device, limit = 6_000): Promise<number> {
  const t0 = performance.now();
  const id = await from.page.addTodo({ title: `Fictional task ${++n}`, due: null, type: "once" });
  const took = await until(() => to.snap().docs.has(id), limit);
  return took < 0 ? -1 : performance.now() - t0;
}
const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]; };

let passed = 0, failed = 0;
const numbers: Record<string, unknown> = {};
const only = process.env.LINK_ONLY || "";   // run only the checks whose name holds this
const check = async (name: string, f: () => Promise<void>) => {
  if (only && !name.includes(only)) return;
  const t0 = performance.now();
  try { await f(); passed++; console.log(`ok - ${name} (${((performance.now() - t0) / 1000).toFixed(1)} s)`); }
  catch (e) { failed++; console.log(`not ok - ${name}\n    ${String((e as Error).message || e).split("\n").slice(0, 8).join("\n    ")}`); }
};
/** A plain copy: values made inside a device's page have that page's own Object, which a strict compare would refuse. */
const plain = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)) as T);

if (BASE) {
  // A tree without the link engine: how long the same change takes there (its paced check is every 25 s).
  await check("base tree: a change made on the Mac reaches the phone (measured only)", async () => {
    const { w, mac, phone } = await pair();
    const times: number[] = [];
    for (let i = 0; i < 3; i++) { await wait(700 + i * 4_000); times.push(await change(i % 2 ? phone : mac, i % 2 ? mac : phone, 40_000)); }
    numbers.base = times.map((t) => Math.round(t));
    console.log(`    base arrival ms: ${numbers.base}`);
    assert.ok(times.every((t) => t > 0), "each change arrived in the end");
    w.stop();
  });
} else {

await check("a change on one device reaches the other within seconds, both ways (p95 under 3 s, real timers)", async () => {
  const { w, mac, phone, server } = await pair();
  const m2p: number[] = [], p2m: number[] = [];
  for (let i = 0; i < 40; i++) {
    // A change at any moment, each device's own changes more than the 5 s pace apart (review M3): this measures a lone
    // change. A busy stretch is the next check.
    await wait(2_200 + Math.floor(Math.random() * 400));
    const toPhone = i % 2 === 0;
    const t = await change(toPhone ? mac : phone, toPhone ? phone : mac);
    assert.ok(t > 0, `change ${i + 1} (${toPhone ? "Mac to phone" : "phone to Mac"}) arrived`);
    (toPhone ? m2p : p2m).push(t);
  }
  const all = [...m2p, ...p2m];
  const row = (xs: number[]) => ({ n: xs.length, p50: Math.round(pct(xs, 0.5)), p95: Math.round(pct(xs, 0.95)), max: Math.round(Math.max(...xs)), min: Math.round(Math.min(...xs)) });
  numbers.latency = { macToPhone: row(m2p), phoneToMac: row(p2m), all: row(all), restDelayMs: 40, socketDelayMs: 25 };
  console.log(`    Mac to phone ms: ${JSON.stringify(row(m2p))}\n    phone to Mac ms: ${JSON.stringify(row(p2m))}\n    all ms:          ${JSON.stringify(row(all))}`);
  assert.ok(pct(all, 0.95) < 3_000, `p95 ${Math.round(pct(all, 0.95))} ms is under 3 s`);
  assert.ok(pct(m2p, 0.95) < 3_000 && pct(p2m, 0.95) < 3_000, "each direction too");
  // Quiet and healthy throughout: one line, no action, no card.
  for (const d of [mac, phone]) { assert.equal(d.view().state, "ok"); assert.equal(d.view().card, false); assert.equal(d.words().action, null); }
  assert.match(mac.words().line, /^Synced just now · Phone seen just now$/);
  assert.match(phone.words().line, /^Synced just now · Mac seen just now$/);
  // What travelled: the "look now" is tiny and carries nothing readable.
  const looks = server.s.wsLog.filter((m) => m.dir === "in" && m.user === "link" && m.t === "s");
  assert.ok(looks.length >= 20 && looks.length <= 40, `one look now per saved burst (${looks.length} for 40 changes)`);
  numbers.lookNowBytes = Math.round(looks.reduce((a, m) => a + m.bytes, 0) / looks.length);
  w.stop();
});

// Review M3: "look now" is paced. A busy stretch on the Mac sends at most one per 5 s, every change still reaches the
// phone within seconds of the last, and once the phone is gone (closed) the Mac sends none at all.
await check("a busy stretch: at most one look now per 5 s, every change on the phone within seconds; none once the phone is gone", async () => {
  const { w, mac, phone, server } = await pair();
  const ws0 = server.s.wsLog.length, rest0 = server.s.log.length;
  const ids: string[] = [];
  const t0 = performance.now();
  for (let i = 0; i < 30; i++) { ids.push(await mac.page.addTodo({ title: `Fictional busy task ${i + 1}`, due: null, type: "once" })); await wait(400); }
  const span = performance.now() - t0;
  const got = await until(() => ids.every((id) => phone.snap().docs.has(id)), 12_000);
  assert.ok(got >= 0, "every change reached the phone");
  assert.ok(got < 5_000 + 2_000, `the last within the pace and a download of the last save (${Math.round(got)} ms)`);
  const looks = server.s.wsLog.slice(ws0).filter((m) => m.user === "link" && m.t === "s");
  const sent = looks.filter((m) => m.dir === "in" && m.who === "mac"), told = looks.filter((m) => m.dir === "out" && m.who === "phone");
  const most = Math.ceil(span / 5_000) + 1;
  assert.ok(sent.length >= 2 && sent.length <= most, `${sent.length} look now messages for 30 changes in ${(span / 1000).toFixed(1)} s (at most ${most})`);
  const pulls = server.s.log.slice(rest0).filter((r) => r.who === "phone");
  numbers.busyStretch = { changes: 30, seconds: Math.round(span / 100) / 10, lookNow: sent.length, lastArrivalAfterLastChangeMs: Math.round(got),
    bytesPerLookNow: { sent: Math.round(sent.reduce((a, m) => a + m.bytes, 0) / sent.length), toTheOtherDevice: Math.round(told.reduce((a, m) => a + m.bytes, 0) / Math.max(1, told.length)) },
    phoneRequests: pulls.length, phoneRequestBytes: pulls.reduce((a, r) => a + r.bytes, 0) };
  // The phone is closed. Once it has not been heard for longer than the beat, the Mac's saves send nothing.
  phone.stop();
  clock += 7 * 60_000; mac.link.linkTick(); await wait(300);
  const ws1 = server.s.wsLog.length;
  for (let i = 0; i < 5; i++) { await mac.page.addTodo({ title: `Fictional task, nobody else here ${i + 1}`, due: null, type: "once" }); await wait(500); }
  await wait(6_000);
  assert.equal(server.s.wsLog.slice(ws1).filter((m) => m.user === "link" && m.t === "s").length, 0, "no look now while no other device is here");
  assert.equal(mac.view().state, "ok");
  w.stop();
});

await check("the developer's account (its inbox channel too) links the same way", async () => {
  const { w, mac, phone } = await pair("red");
  const a = await change(mac, phone), b = await change(phone, mac);
  assert.ok(a > 0 && a < 3_000 && b > 0 && b < 3_000, `arrived in ${Math.round(a)} and ${Math.round(b)} ms`);
  w.stop();
});

await check("what goes over the wire: a sealed hello, a tiny echo, nothing readable; nothing at all while idle", async () => {
  const { w, mac, phone, server } = await pair();
  await wait(600);   // the answers to the two hellos land
  const hello = server.s.wsLog.filter((m) => m.dir === "in" && m.user === "link" && (m.t === "h" || m.t === "b"));
  assert.ok(hello.length >= 2 && hello.length <= 4, `a hello each, and an answer (${hello.length})`);
  numbers.helloBytes = Math.round(hello.reduce((a, m) => a + m.bytes, 0) / hello.length);
  // Idle for 4 s: not one link message, not one request.
  const ws0 = server.s.wsLog.length, rest0 = server.s.log.length;
  await wait(4_000);
  assert.equal(server.s.wsLog.slice(ws0).filter((m) => m.user === "link").length, 0, `no link traffic while idle (${JSON.stringify(server.s.wsLog.slice(ws0).filter((m) => m.user === "link"))})`);
  assert.equal(server.s.log.length, rest0, "no requests while idle");
  // Five quiet minutes later the watchdog sends its one echo, and the server acknowledges it.
  clock += 5 * 60_000 + 1_000;
  const ws1 = server.s.wsLog.length;
  mac.link.linkTick();
  assert.ok(await until(() => server.s.wsLog.slice(ws1).some((m) => m.dir === "in" && m.who === "mac" && m.t === "e"), 2_000) >= 0, "the echo went out");
  await wait(200);
  const echo = server.s.wsLog.slice(ws1).filter((m) => m.user === "link" && m.t === "e");
  numbers.echoBytes = { sent: echo.find((m) => m.dir === "in")!.bytes, toEachOtherDevice: echo.find((m) => m.dir === "out")?.bytes ?? 0 };
  assert.equal(mac.debug().echoMissed, 0); assert.equal(mac.debug().chan, "up");
  // The phone heard it: that is how "Mac seen just now" stays true while both are open.
  assert.equal(phone.view().other?.here, true);
  w.stop();
});

await check("expired session: every login ends on the server; both devices sign in again silently and the change still lands", async () => {
  const { w, mac, phone, server } = await pair();
  const before = server.s.signIns;
  server.endLogins();
  const t = await change(mac, phone, 20_000);
  assert.ok(t > 0, "the change made right after the logins ended reached the phone");
  numbers.expiredSessionMs = Math.round(t);
  assert.ok(server.s.signIns > before, "signed in again with the held login");
  assert.ok(await until(() => mac.view().state === "ok" && !mac.snap().syncError && mac.snap().pendingCount === 0, 8_000) >= 0, "the Mac is healthy again");
  assert.ok(await until(() => phone.view().state === "ok" && !phone.snap().syncError, 8_000) >= 0, "the phone is healthy again");
  assert.equal(mac.view().card, false); assert.equal(phone.view().card, false);
  // And the link is as fast as before.
  assert.ok(await until(() => mac.debug().chan === "up" && phone.debug().chan === "up", 8_000) >= 0, "live channels are up again");
  const again = await change(phone, mac);
  assert.ok(again > 0 && again < 3_000, `the next change took ${Math.round(again)} ms`);
  w.stop();
});

await check("dropped socket: both sockets are cut; the live channel comes back by itself and a change made meanwhile lands", async () => {
  const { w, mac, phone, server } = await pair();
  server.s.realtimeUp = false;            // no socket can open for a moment (the VPN reconnecting)
  server.dropSockets();
  assert.ok(await until(() => mac.debug().chan !== "up" && phone.debug().chan !== "up", 3_000) >= 0, "both devices saw the socket go");
  const id = await mac.page.addTodo({ title: "Fictional task made while the socket was down", due: null, type: "once" });
  await wait(1_500);
  server.s.realtimeUp = true;
  const back = await until(() => mac.debug().chan === "up" && phone.debug().chan === "up", 20_000);
  assert.ok(back >= 0, "both live channels are up again");
  numbers.droppedSocketBackMs = Math.round(back);
  // The phone missed the "look now": coming back, it looks once by itself.
  assert.ok(await until(() => phone.snap().docs.has(id), 5_000) >= 0, "the change made meanwhile reached the phone");
  assert.notEqual(phone.view().state, "broken"); assert.equal(phone.view().card, false);
  const again = await change(mac, phone);
  assert.ok(again > 0 && again < 3_000, `the next change took ${Math.round(again)} ms`);
  w.stop();
});

await check("socket open but silent: the watchdog's echo gets no answer, the socket is replaced, the link works again", async () => {
  const { w, mac, phone, server } = await pair();
  assert.equal(server.silenceSockets("phone"), 1);
  const id = await mac.page.addTodo({ title: "Fictional task the silent socket never announced", due: null, type: "once" });
  await wait(1_200);
  assert.equal(phone.debug().chan, "up", "the phone still believes it is connected");
  assert.equal(phone.snap().docs.has(id), false, "and heard nothing");
  // Five quiet minutes: the watchdog asks for proof.
  clock += 5 * 60_000 + 1_000;
  const t0 = performance.now();
  phone.link.linkTick();
  assert.ok(await until(() => phone.debug().echoMissed > 0 || phone.debug().chan !== "up", 12_000) >= 0, "the echo was missed");
  const back = await until(() => phone.debug().chan === "up" && server.socketsOf("phone").length === 1, 15_000);
  assert.ok(back >= 0, "a fresh socket, joined");
  numbers.silentSocketMs = Math.round(performance.now() - t0);
  assert.ok(await until(() => phone.snap().docs.has(id), 5_000) >= 0, "the missed change is there");
  const again = await change(mac, phone);
  assert.ok(again > 0 && again < 3_000, `the next change took ${Math.round(again)} ms`);
  assert.equal(phone.view().card, false);
  w.stop();
});

await check("laptop sleep and wake: two hours asleep, a change made on the phone meanwhile is on the Mac seconds after the lid opens", async () => {
  const { w, mac, phone, server } = await pair();
  mac.sleep();
  const id = await phone.page.addTodo({ title: "Fictional task made while the Mac slept", due: null, type: "once" });
  assert.ok(await until(() => [...server.s.records.keys()].includes(id), 3_000) >= 0, "the phone saved it");
  phone.doc.visibilityState = "hidden"; (phone.doc as { hidden: boolean }).hidden = true; phone.doc.dispatchEvent(new Event("visibilitychange"));   // the phone goes into a pocket
  clock += 2 * 3_600_000;                 // two hours: every login in hand has run out
  const t0 = performance.now();
  mac.wake();
  const got = await until(() => mac.snap().docs.has(id), 10_000);
  assert.ok(got >= 0, "the change is on the Mac");
  numbers.wakeToChangeMs = Math.round(got);
  assert.ok(got < 5_000, `within seconds of waking (${Math.round(got)} ms)`);
  // The socket from before the sleep looks open and is dead: it is replaced without anyone asking.
  const live = await until(() => mac.debug().chan === "up" && server.socketsOf("mac").length === 1, 20_000);
  assert.ok(live >= 0, "a fresh socket, joined");
  numbers.wakeToLiveMs = Math.round(performance.now() - t0);
  assert.equal(mac.view().card, false); assert.notEqual(mac.view().state, "broken");
  // The phone comes back to the front: linked again, and fast again.
  phone.doc.visibilityState = "visible"; (phone.doc as { hidden: boolean }).hidden = false; phone.doc.dispatchEvent(new Event("visibilitychange"));
  assert.ok(await until(() => phone.debug().chan === "up" && phone.view().state === "ok" && !phone.snap().syncError, 15_000) >= 0, "the phone is healthy");
  const again = await change(phone, mac);
  assert.ok(again > 0 && again < 3_000, `the next change took ${Math.round(again)} ms`);
  w.stop();
});

await check("offline then online: calm words while offline, never broken, and the change waiting on the Mac lands when the phone is back", async () => {
  const { w, mac, phone } = await pair();
  phone.offline();
  assert.ok(await until(() => phone.view().state === "offline", 2_000) >= 0, "the phone says offline");
  assert.equal(phone.words().line, OFFLINE); assert.equal(phone.words().action, null); assert.equal(phone.view().card, false);
  const id = await mac.page.addTodo({ title: "Fictional task made while the phone was offline", due: null, type: "once" });
  const mine = await phone.page.addTodo({ title: "Fictional task made on the phone with no network", due: null, type: "once" });
  await wait(1_500);
  clock += 3 * 3_600_000;                 // three hours offline is not a broken link
  phone.link.linkTick();
  assert.equal(phone.view().state, "offline"); assert.equal(phone.view().card, false);
  const t0 = performance.now();
  phone.online();
  const got = await until(() => phone.snap().docs.has(id), 10_000);
  assert.ok(got >= 0 && got < 5_000, `the Mac's change reached the phone ${Math.round(got)} ms after it came online`);
  assert.ok(await until(() => mac.snap().docs.has(mine), 10_000) >= 0, "the phone's own change reached the Mac");
  numbers.onlineToBothWaysMs = Math.round(performance.now() - t0);
  assert.ok(await until(() => phone.view().state === "ok" && phone.debug().chan === "up", 15_000) >= 0, "healthy and live again");
  assert.equal(phone.view().card, false);
  w.stop();
});

await check("the phone shell's live link (live:state): asked for, down is said calmly and mended by handing it the login, never a card", async () => {
  const { w, phone } = await pair();
  const posts = () => (phone.context.__shellPosts || []) as { type: string; access?: string }[];
  const say = (m: Record<string, unknown>) => (phone.context.__shellSays as ((m: Record<string, unknown>) => void)[]).forEach((f) => f(m));
  phone.page.phone.startLinkPhone();
  assert.ok(posts().some((m) => m.type === "live:get"), "the page asks the shell for its live link state");
  // An older shell never answers: the page's own channel decides, and it is healthy.
  assert.equal(phone.view().state, "ok");
  // Up: nothing changes.
  say({ type: "live:state", up: true, since: FixtureDate.now() - 60_000, lastEventAt: FixtureDate.now() - 5_000, mode: "service" });
  assert.equal(phone.view().state, "ok");
  // Down for a minute, with Instant notifications on (the first 15 s after an unlock are never judged).
  clock += 20_000;
  const before = posts().length;
  say({ type: "live:state", up: false, since: FixtureDate.now() - 60_000, lastEventAt: 0, mode: "service" });
  assert.equal(phone.view().state, "slow"); assert.equal(phone.view().why, "native"); assert.equal(phone.view().card, false);
  assert.equal(phone.words().line, "Synced just now · Mac seen just now · instant notifications are reconnecting");
  assert.equal(phone.words().action, null);
  // The silent try hands the shell the current login (its link connects with it) and asks again.
  assert.ok(await until(() => posts().slice(before).some((m) => m.type === "session" && typeof m.access === "string" && m.access.split(".").length === 3), 6_000) >= 0, "the shell was handed the login");
  assert.ok(posts().slice(before).some((m) => m.type === "live:get"));
  // Ten minutes of it is still not a card: the page itself syncs.
  clock += 11 * 60_000; phone.link.linkTick();
  assert.equal(phone.view().card, false); assert.notEqual(phone.view().state, "broken");
  say({ type: "live:state", up: true, since: FixtureDate.now(), lastEventAt: 0, mode: "service" });
  assert.ok(await until(() => phone.view().state === "ok", 8_000) >= 0, "up again: healthy");
  // Instant notifications off is the person's choice, not a fault (C4).
  say({ type: "live:state", up: false, since: FixtureDate.now() - 3_600_000, lastEventAt: 0, mode: "off" });
  assert.equal(phone.view().state, "ok");
  w.stop();
});

await check("last seen survives the two never being open together: one tiny record per Mac and phone, hourly at most and only when used", async () => {
  const { w, mac, phone, server } = await pair();
  const linkdevs = (d: Device) => [...d.snap().docs.values()].filter((x) => x.kind === "linkdev").map((x) => x.data as { dev: string; kind: string; name: string; seen: string });
  mac.page.beat.startDeviceBeat(); phone.page.beat.startDeviceBeat();
  await Promise.all([mac.v.sync(), phone.v.sync()]);
  assert.ok(await until(() => linkdevs(mac).length === 1 && linkdevs(phone).length === 1 && server.s.records.size === 2, 12_000) >= 0, "each device wrote its own record");
  // Bookkeeping, so no "look now" goes out for it: the other device has it with its next ordinary check.
  await wait(600);
  assert.equal(server.s.wsLog.filter((m) => m.user === "link" && m.t === "s").length, 0, "no look now for a last seen record");
  await Promise.all([mac.v.sync(), phone.v.sync()]);
  assert.ok(await until(() => linkdevs(mac).length === 2 && linkdevs(phone).length === 2, 8_000) >= 0, `each has the other's (mac ${linkdevs(mac).length}, phone ${linkdevs(phone).length})`);
  assert.deepEqual(linkdevs(mac).map((r) => r.kind).sort(), ["mac", "phone"]);
  const rows = server.s.records.size;
  const wrote = server.s.log.filter((r) => r.path === "/rest/v1/records" && r.method === "POST");
  numbers.lastSeenRecordBytes = { up: Math.round(wrote.reduce((a, r) => a + r.bytes, 0) / wrote.length) };
  // The server holds ciphertext only: no device name or kind in the clear.
  for (const r of server.s.records.values()) assert.ok(!/Android|Mac|phone|linkdev/i.test(JSON.stringify(r)), "nothing readable on the server");
  // The phone is closed. A Mac opened later, alone, still says when the phone was last seen.
  phone.stop();
  const mac2 = await w.device("mac");
  mac2.v.setMasterKeepOpen(true);
  await mac2.unlock();
  assert.ok(await until(() => mac2.view().other?.role === "phone", 8_000) >= 0, "the Mac knows the phone from its record");
  assert.match(mac2.words().line, /^Synced just now · Phone seen just now$/);
  // An hour on, not used: the idle Mac writes nothing. Used: one more record, the same one updated (never a second).
  clock += 61 * 60_000;
  await mac.v.sync(); await wait(4_500);
  assert.equal(server.s.records.size, rows, "no new record");
  const idle = server.s.log.filter((r) => r.who === "mac" && r.path === "/rest/v1/records" && r.method === "POST").length;
  await mac.page.addTodo({ title: "Fictional task (the Mac is in use)", due: null, type: "once" });
  await wait(900); await mac.v.sync();
  assert.ok(await until(() => Date.parse(linkdevs(mac).find((r) => r.kind === "mac")!.seen) > FixtureDate.now() - 60_000, 8_000) >= 0, "used: the Mac's record moved on");
  assert.equal(linkdevs(mac).filter((r) => r.kind === "mac").length, 1, "one record per device");
  const sends = server.s.log.filter((r) => r.who === "mac" && r.path === "/rest/v1/records" && r.method === "POST").length - idle;
  assert.ok(sends >= 1 && sends <= 2, `the task and the record (in one send or two), nothing more (${sends})`);
  w.stop();
});

await check("a server that never lets the live channel join (a project without the topic's rule): left alone after three fresh sockets, nothing said", async () => {
  const w = await world();
  w.server.s.refuseLive = true;
  const mac = await w.device("mac"), phone = await w.device("phone");
  mac.v.setMasterKeepOpen(true); phone.v.setMasterKeepOpen(true);
  await Promise.all([mac.unlock(), phone.unlock()]);
  assert.ok(await until(() => mac.debug().chan === "down", 8_000) >= 0, "the join was refused");
  clock += 20_000; mac.link.linkTick();
  assert.equal(mac.view().state, "slow", "said calmly at first");
  // The silent tries go on (2 s doubling to a minute); every fifth brings a fresh socket; after three of those it is left alone.
  // (Steps under 30 s: a longer jump would read as the laptop having slept, which starts the count again.)
  for (let i = 0; i < 160 && mac.debug().chan !== "none"; i++) { clock += 25_000; mac.link.linkTick(); await wait(260); }
  assert.equal(mac.debug().chan, "none", "left alone");
  assert.equal(mac.debug().subTries, 3);
  assert.equal(mac.view().state, "ok"); assert.equal(mac.view().card, false); assert.equal(mac.words().action, null);
  const opened = w.server.s.opened.mac;
  for (let i = 0; i < 12; i++) { clock += 25_000; mac.link.linkTick(); await wait(200); }
  assert.equal(w.server.s.opened.mac, opened, "no more sockets are opened for it");
  // Nothing is lost: the ordinary check still carries every change, as before 1.89.
  const id = await mac.page.addTodo({ title: "Fictional task with no live channel", due: null, type: "once" });
  await wait(900); await phone.v.sync();
  assert.ok(await until(() => phone.snap().docs.has(id), 5_000) >= 0, "the change arrived with the ordinary check");
  w.stop();
});

await check("a server that delivers but never acknowledges: one fresh socket to be sure, then the watchdog stops asking; nothing said, still seconds", async () => {
  const w = await world();
  w.server.s.noAck = true;
  const mac = await w.device("mac"), phone = await w.device("phone");
  mac.link.setLinkIdentity("macfixture001", "Fictional MacBook"); phone.link.setLinkIdentity("phonefixture1", "Fictional Pixel");
  mac.v.setMasterKeepOpen(true); phone.v.setMasterKeepOpen(true);
  await Promise.all([mac.unlock(), phone.unlock()]);
  assert.ok(await until(() => mac.debug().noAck && phone.debug().noAck && mac.debug().chan === "up" && phone.debug().chan === "up", 60_000) >= 0, "both settled: no acknowledgements here");
  assert.equal(w.server.s.opened.mac, 2, "the Mac replaced its socket once, to be sure"); assert.equal(w.server.s.opened.phone, 2);
  assert.equal(mac.view().state, "ok"); assert.equal(mac.words().action, null);
  // Later echoes replace nothing.
  for (let i = 0; i < 3; i++) { clock += 5 * 60_000 + 1_000 - 280_000; mac.link.linkTick(); await wait(200); clock += 280_000; mac.link.linkTick(); await wait(9_000); }
  assert.equal(w.server.s.opened.mac, 2, "no socket replaced again"); assert.equal(mac.debug().chan, "up"); assert.equal(mac.view().state, "ok");
  const t = await change(mac, phone);
  assert.ok(t > 0 && t < 3_000, `a change still lands in ${Math.round(t)} ms`);
  w.stop();
});

await check("a break that lasts: calm words at once, the card after 10 minutes online, Sign in again mends it, and it all clears", async () => {
  const { w, mac, phone, server } = await pair();
  const started = performance.now();
  server.s.up = false;                    // the server cannot be reached though the Mac is online (a VPN that blocks)
  server.dropSockets();
  void mac.v.sync();
  // The library itself tries a failed read three more times (1, 2 and 4 s apart) before it gives up.
  assert.ok(await until(() => !!mac.snap().syncError, 15_000) >= 0, "the sync failed");
  assert.equal(mac.view().state, "ok"); assert.equal(mac.view().mending, true, "inside the first 15 s: mended silently, nothing shown");
  clock += 20_000; mac.link.linkTick();
  assert.equal(mac.view().state, "broken"); assert.equal(mac.view().card, false);
  assert.equal(mac.words().line, "Mac and phone are not syncing");
  assert.deepEqual(mac.words().action, { id: "signin", label: "Sign in again" });
  assert.equal(mac.card(), null, "no card yet");
  clock += 10 * 60_000; mac.link.linkTick();
  assert.equal(mac.view().card, true);
  const card = mac.card()!;
  assert.equal(card.title, "Mac and phone are not syncing"); assert.deepEqual(card.actions.map((a) => a.label), ["Sign in again", "Dismiss"]);
  // The tries kept going all along, spaced out (never a storm): 2 s doubling to a minute.
  const mends = mac.debug().mends, secs = (performance.now() - started) / 1000;
  assert.ok(mends >= 2, `it kept trying (${mends} tries)`);
  assert.ok(mends <= 4 + secs / 2, `spaced out: ${mends} tries in ${secs.toFixed(0)} s`);
  numbers.brokenTries = { tries: mends, seconds: Math.round(secs) };
  // The server is back and the developer presses Sign in again.
  server.s.up = true;
  const before = server.s.signIns;
  await mac.link.linkAct("signin");
  assert.ok(server.s.signIns > before, "signed in again");
  assert.ok(await until(() => mac.view().state === "ok" && !mac.view().card && mac.debug().chan === "up", 15_000) >= 0, "healthy, the card gone");
  assert.equal(mac.card(), null);
  assert.ok(await until(() => phone.debug().chan === "up" && phone.view().state === "ok", 20_000) >= 0, "the phone mended itself too");
  const again = await change(mac, phone);
  assert.ok(again > 0 && again < 3_000, `the next change took ${Math.round(again)} ms`);
  w.stop();
});

// Review open point (findings-fable.md, "What I could not check"): the "Master is open" presence channel (src/master.ts
// joinPresence) lives on the same client, and the link closes that client's socket to replace it (core/vault.ts
// linkResubscribe). Does the presence come back by itself? Checked with the real src/master.ts on the Mac's page and the
// server's own presence list (what the website reads), after the watchdog replaces a silent socket and after a wake.
await check("the Master is open presence (src/master.ts) comes back after the link replaces the socket: watchdog and wake", async () => {
  const { w, mac, server } = await pair();
  const topic = `realtime:ps-presence:${user}`;
  const shown = () => [...(server.s.presence.get(topic)?.values() ?? [])].filter((v) => v.meta.app === "ps" && !v.core.closed && !v.core.silent).length;
  mac.page.ps.startMasterBridge();
  mac.page.ps.startMasterPresence();
  (mac.context.__ps as { apply(m: unknown): void }).apply({ type: "tap", on: true });   // the shell: Tab watching is on
  assert.ok(await until(() => shown() === 1, 5_000) >= 0, "Master shows itself as open");
  // 1. The socket goes silent; the watchdog replaces it.
  server.silenceSockets("mac");
  assert.equal(shown(), 0, "the server no longer has it (its socket is dead)");
  clock += 5 * 60_000 + 1_000; mac.link.linkTick();
  assert.ok(await until(() => mac.debug().chan === "up" && server.socketsOf("mac").length === 1 && mac.debug().echoMissed === 0, 20_000) >= 0, "a fresh socket, joined");
  const back1 = await until(() => shown() === 1, 10_000);
  numbers.presenceBackAfterWatchdogMs = Math.round(back1);
  assert.ok(back1 >= 0, "the presence is back on the fresh socket after the watchdog");
  // 2. The laptop sleeps and wakes; the link replaces the socket again.
  mac.sleep(); clock += 2 * 3_600_000; mac.wake();
  assert.ok(await until(() => mac.debug().chan === "up" && server.socketsOf("mac").length === 1, 20_000) >= 0, "a fresh socket after the wake");
  const back2 = await until(() => shown() === 1, 10_000);
  numbers.presenceBackAfterWakeMs = Math.round(back2);
  assert.ok(back2 >= 0, "the presence is back after the wake");
  assert.equal([...(server.s.presence.get(topic)?.values() ?? [])].filter((v) => v.meta.app === "ps").length, 1, "exactly one, never two");
  w.stop();
});

// Second review M13 (findings-astra.md): the Mac's hourly beat must not erase a field a newer build put in its record,
// and its clean up must not delete a fresh record of a kind of device it does not know (a newer client's).
await check("the device beat keeps a newer build's field and leaves a fresh record of an unknown kind alone (review M13)", async () => {
  const { w, mac, phone, server } = await pair();
  const linkdevs = (d: Device) => [...d.snap().docs.entries()].filter(([, x]) => x.kind === "linkdev").map(([id, x]) => ({ id, data: x.data as Record<string, unknown> }));
  mac.page.beat.startDeviceBeat();
  await mac.v.sync();
  assert.ok(await until(() => linkdevs(mac).some((r) => r.data.kind === "mac"), 12_000) >= 0, "the Mac wrote its record");
  const own = linkdevs(mac).find((r) => r.data.kind === "mac")!;
  // A newer build on this Mac (or another device) added a field, and wrote a record of a kind 1.89 does not know.
  const two = new Date(FixtureDate.now() - 2 * 3_600_000).toISOString();
  await mac.v.put("linkdev", { ...own.data, seen: two, future: { fixture: "kept" } }, { id: own.id, ws: null });
  const watch = await phone.v.put("linkdev", { dev: "watchfixture1", kind: "watch", name: "Fictional Watch", seen: new Date(FixtureDate.now()).toISOString() }, { ws: null });
  await wait(900); await Promise.all([mac.v.sync(), phone.v.sync()]); await mac.v.sync();
  assert.ok(await until(() => linkdevs(mac).some((r) => r.id === watch), 8_000) >= 0, "the Mac has the unknown kind's record");
  // The Mac is used, so its beat is due (its record reads two hours old): it writes and cleans up.
  await mac.page.addTodo({ title: "Fictional task (the Mac is in use)", due: null, type: "once" });
  await wait(900); await mac.v.sync();
  assert.ok(await until(() => { const r = linkdevs(mac).find((x) => x.id === own.id); return !!r && Date.parse(String(r.data.seen)) > FixtureDate.now() - 60_000; }, 10_000) >= 0, "the beat ran (the record moved on)");
  await wait(1_000);
  const after = linkdevs(mac).find((x) => x.id === own.id)!;
  assert.deepEqual(plain(after.data).future, { fixture: "kept" }, `the newer build's field is kept (${JSON.stringify(after.data)})`);
  assert.ok(linkdevs(mac).some((r) => r.id === watch), "the fresh record of an unknown kind is still there");
  assert.equal(server.s.records.get(watch)?.deleted, false, "and not deleted on the server");
  w.stop();
});

await check("the server refuses the login (a new passphrase elsewhere): said at once with the existing words, Lock is the action, no storm", async () => {
  const { w, mac, server } = await pair();
  server.s.password = "changed on another device";
  server.endLogins();
  await mac.page.addTodo({ title: "Fictional task", due: null, type: "once" });
  assert.ok(await until(() => mac.view().state === "broken" && mac.view().why === "refused", 10_000) >= 0, "broken: refused");
  assert.equal(mac.words().detail, "Signed out on the server. Lock and unlock to reconnect.");
  assert.deepEqual(mac.words().action, { id: "lock", label: "Lock" });
  assert.ok(mac.snap().pendingCount >= 1, "the change is kept on this device");
  const tries = server.s.signIns;
  clock += 5 * 60_000; mac.link.linkTick(); await wait(1_500);
  assert.equal(server.s.signIns, tries, "a refused login is never sent again");
  await mac.link.linkAct("lock");
  assert.equal(mac.snap().status, "locked"); assert.equal(mac.view().state, "hidden");
  w.stop();
});

}

console.log(`link-two-devices: ${passed} passed, ${failed} failed`);
if (process.env.LINK_NUMBERS) writeFileSync(process.env.LINK_NUMBERS, JSON.stringify(numbers, null, 2));
console.log(`numbers: ${JSON.stringify(numbers)}`);
process.exit(failed ? 1 : 0);
