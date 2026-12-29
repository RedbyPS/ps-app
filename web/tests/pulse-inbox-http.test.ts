// Run: node --experimental-strip-types tests/pulse-inbox-http.test.ts
// Master 1.89 gospush, review fixes 2 (Astra High 7): a phone background check whose inbox read failed over HTTP must say
// so in pulse:done, so the phone's shell wakes the page again. Until this fix the vault cleared its inbox retry before
// the read and never set it again when the read failed: the check said ok, named no inbox part and no retry, and the
// shell then ignored inbox only changes (new mail) until a forced wake or the 6 hour look.
//
// The REAL page: the vault, the GOS bridge (startGos, its "pulse" handler, pulse:done) and REAL supabase-js, in GOS mode,
// cold and locked between checks as a headless check is. The project is a fictional PostgREST and GoTrue served over
// real HTTP on 127.0.0.1 by this process (http.createServer): the page's requests to the project go to it, and an inbox
// read fails with a real HTTP 503. FICTIONAL account and data only.
// Silent: no audio, no browser, no window, nothing left running (the server closes and the page's timers stop at the end).
//
// Two ways to run:
//  - plain: the page side checks below.
//  - with --shell: the page and the server for the phone's own test (ps-gos PulseInboxHttpTest), which plays the shell
//    with the phone's real code: its vault_probe call over HTTP to this server, its pulse:done reading and its wake
//    selection (Background.kt Pulse). One JSON line per command on stdin, one JSON answer per line on stdout.
// PULSE_ROOT=<another web tree>: the build under test (the base, to see the checks fail there).
import assert from "node:assert/strict";
import { build } from "esbuild";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import vm from "node:vm";
import * as C from "../src/core/crypto.ts";
import { RED_PROJECT_URL } from "../src/core/project.ts";

const here = new URL("..", import.meta.url).pathname;
const root = process.env.PULSE_ROOT ? process.env.PULSE_ROOT.replace(/\/?$/, "/") : here;
const SHELL = process.argv.includes("--shell");
const KEY = "sb_publishable_fictional_pulse_inbox_fixture_key";
const say = (...a: unknown[]) => { if (SHELL) process.stderr.write(a.map(String).join(" ") + "\n"); else console.log(...a); };

// ---------- the account (fictional) ----------
const USER = "31111111-2222-4333-8444-555555555555";
const pass = "fixture only, opens no account";
const email = await C.loginEmail(USER);
const { authPassword, kek } = await C.deriveFromPassphrase(pass, USER, undefined, true);
const kekRaw = C.b64url(new Uint8Array(await crypto.subtle.exportKey("raw", kek)));
const vk = await C.newAesKey();
const kp = await C.newInboxKeypair();
const keysRow = { user_id: USER, wrapped_vk: await C.wrapKey(kek, vk, C.aad.vk), wrapped_vk_prev: null, public_key: kp.publicKey,
  wrapped_private_key: await C.encryptBytes(vk, kp.privatePkcs8, C.aad.priv) };

// ---------- the project, over HTTP ----------
type InboxRow = { id: string; source: string; sealed: string; created_at: string };
const s = { inbox: [] as InboxRow[], records: new Map<string, { id: string; ct: string; deleted: boolean; updated_at: string }>(),
  tokens: new Set<string>(), tick: 0,
  /** "list": the inbox list read answers 503; "payload": the list works, the read of the sealed packages answers 503. */
  fail: null as null | "list" | "payload",
  /** every request: what was asked and how it was answered */
  log: [] as { method: string; path: string; query: string; status: number }[],
  /** inbox ids whose sealed package was handed to the page (a 200 answer that carried it) */
  delivered: new Set<string>(),
  /** runs (once) when the page asks for sealed packages, before the answer: something on the page asks the server again */
  onPayload: null as null | (() => Promise<void>) };
const stamp = () => new Date(Date.parse("2026-12-12T09:00:00.000Z") + ++s.tick * 1000).toISOString();
const md5ish = (t: string) => { let h = 0; for (const ch of t) h = (h * 31 + ch.charCodeAt(0)) | 0; return (h >>> 0).toString(16); };
function probe() {
  const recs = [...s.records.values()].sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id));
  const r = recs.length ? recs[recs.length - 1].updated_at : null;
  return { r, rfp: md5ish(recs.map((x) => `${x.id}|${x.updated_at}|${x.deleted}`).join(",")), i: md5ish(s.inbox.map((x) => x.id).sort().join(",")), k: md5ish("") };
}
const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function session() {
  const iat = Math.floor(Date.now() / 1000), exp = iat + 3600;
  const token = `${b64u({ alg: "HS256", typ: "JWT" })}.${b64u({ sub: USER, role: "authenticated", aud: "authenticated", exp, iat, n: s.tokens.size })}.c2ln`;
  s.tokens.add(token);
  return { access_token: token, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "fixture-refresh",
    user: { id: USER, aud: "authenticated", role: "authenticated", email, app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00.000Z" } };
}
async function serve(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url || "/", "http://fixture");
  const method = (req.method || "GET").toUpperCase(), path = url.pathname;
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const body = Buffer.concat(chunks).toString("utf8");
  const send = (status: number, out: unknown) => {
    s.log.push({ method, path, query: url.search, status, at: Date.now() } as any);
    res.writeHead(status, { "content-type": "application/json" });
    res.end(status === 204 ? undefined : JSON.stringify(out));
  };
  if (path === "/auth/v1/token") {
    const b = JSON.parse(body || "{}");
    const ok = url.searchParams.get("grant_type") === "refresh_token" ? b.refresh_token === "fixture-refresh" : b.email === email && b.password === authPassword;
    return ok ? send(200, session()) : send(400, { code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials" });
  }
  if (path.startsWith("/auth/v1/")) return send(204, null);
  if (path.startsWith("/functions/v1/")) return send(200, { ok: true });
  if (!path.startsWith("/rest/v1/")) return send(404, {});
  const table = path.slice("/rest/v1/".length);
  const token = (req.headers.authorization || "").replace(/^Bearer /, "");
  if (!s.tokens.has(token)) return send(401, { code: "42501", message: `permission denied for ${table}` });
  const single = String(req.headers.accept || "").includes("vnd.pgrst.object");
  const rows = (list: unknown[]) => single ? (list.length ? send(200, list[0]) : send(406, { code: "PGRST116", message: "no rows" })) : send(200, list);
  if (table === "rpc/vault_probe") return send(200, probe());
  if (table === "rpc/vault_role") return send(200, "red");
  if (table.startsWith("rpc/")) return send(200, null);
  if (table === "user_keys") return rows(method === "GET" ? [keysRow] : []);
  if (table === "inbox") {
    if (method !== "GET") { const id = (url.searchParams.get("id") || "").replace(/^eq\./, ""); s.inbox = s.inbox.filter((x) => x.id !== id); return send(204, null); }
    const sel = url.searchParams.get("select") || "";
    if (sel.includes("sealed")) {
      if (s.fail === "payload") return send(503, { code: "503", message: "fixture: the inbox is not answering" });
      const hook = s.onPayload; s.onPayload = null;
      if (hook) await hook();
      const want = (url.searchParams.get("id") || "").replace(/^in\.\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, ""));
      const out = s.inbox.filter((x) => want.includes(x.id));
      out.forEach((x) => s.delivered.add(x.id));
      return send(200, out);
    }
    if (s.fail === "list") return send(503, { code: "503", message: "fixture: the inbox is not answering" });
    return send(200, s.inbox.map(({ id, source, created_at }) => ({ id, source, created_at })));
  }
  if (table === "records") {
    if (method === "POST") {
      const list = JSON.parse(body) as { id: string; ct: string; deleted: boolean }[];
      const back = list.map((r) => { const row = { id: r.id, ct: r.ct, deleted: r.deleted, updated_at: stamp() }; s.records.set(r.id, row); return row; });
      return rows(back.map(({ ct: _ct, ...r }) => ({ ...r, workspace_id: null, author_id: USER })));
    }
    const all = [...s.records.values()].sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id)).map((r) => ({ ...r, workspace_id: null, author_id: USER }));
    if (url.searchParams.get("id")) { const want = (url.searchParams.get("id") || "").replace(/^in\.\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, "")); return rows(all.filter((r) => want.includes(r.id))); }
    const gt = (url.searchParams.get("updated_at") || "").replace(/^gt\./, "");
    return rows(all.filter((r) => !gt || r.updated_at > gt).map(({ id, updated_at, deleted }) => ({ id, updated_at, deleted })));
  }
  return rows([]);
}
const server = createServer((req, res) => { serve(req, res).catch(() => { res.writeHead(500); res.end("{}"); }); });
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const projectOrigin = new URL(RED_PROJECT_URL).origin;
let mailN = 0;
async function newMail() {
  const id = `fixture-inbox-${++mailN}`;
  s.inbox.push({ id, source: "gmail", created_at: stamp(), sealed: await C.sealTo(kp.publicKey, { kind: "gmail", account: "fixture-account@example.invalid", id: `fixture-mail-${mailN}`, to: "fixture-account@example.invalid",
    threadId: `fixture-thread-${mailN}`, from: "Fixture Sender <sender@example.invalid>", subject: `Fixture subject ${mailN}`, snippet: "Fictional words only.", date: stamp() }) });
  return id;
}

// ---------- the page (GOS mode), as a headless background check runs it ----------
const { outputFiles } = await build({ absWorkingDir: root, nodePaths: [here + "node_modules"], stdin: { resolveDir: root, contents: `
    export * as vault from "./src/core/vault";
    export { startGos } from "./src/gos/bridge";
  ` }, bundle: true, format: "cjs", platform: "browser", write: false, logLevel: "silent", jsx: "automatic",
  loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty", ".jpg": "empty", ".woff2": "empty" },
  define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({ MODE: "gos", DEV: false, BASE_URL: "/client/", VITE_SUPABASE_URL: RED_PROJECT_URL, VITE_SUPABASE_KEY: KEY }),
    __MASTER_VERSION__: JSON.stringify({ name: "V1.89", build: "fixture" }),
    __MASTER_BUILD__: JSON.stringify({ flavour: null, core: null, profile: null, features: JSON.parse(readFileSync(root + (existsSync(root + "core-root/features.json") ? "core-root/features.json" : "../features.json"), "utf8")).features, own: null }),
    __MASTER_WHATSNEW__: '""', __WEB_SRC__: '""', __WEB_BUILT__: '""' },
});

const posted: Record<string, unknown>[] = [];
const timers = new Set<ReturnType<typeof setTimeout>>();
let alive = true;
const values = new Map<string, string>();
const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, String(v)); }, removeItem: (k: string) => { values.delete(k); }, key: () => null, length: 0, clear: () => values.clear() };
const stores = new Map<string, Map<string, unknown>>();
const idb = { open(name: string) {
  if (!stores.has(name)) stores.set(name, new Map());
  const m = stores.get(name)!;
  const request = { onsuccess: () => {}, onerror: () => {}, onupgradeneeded: null, result: { close() {}, objectStoreNames: { contains: () => true }, createObjectStore() {}, transaction() {
    const tx = { oncomplete: () => {}, onerror: () => {}, objectStore: () => ({
      get(key: string) { const q = { onsuccess: () => {}, onerror: () => {}, result: structuredClone(m.get(key)) }; queueMicrotask(() => q.onsuccess()); return q; },
      put(value: unknown, key: string) { m.set(key, structuredClone(value)); return {}; },
      delete(key: string) { m.delete(key); return {}; },
    }) };
    queueMicrotask(() => tx.oncomplete());
    return tx;
  } } };
  queueMicrotask(() => request.onsuccess());
  return request;
} };
const ev = new EventTarget();
const el = (): any => ({ style: { setProperty() {}, removeProperty() {} }, classList: { add() {}, remove() {}, contains: () => false, toggle() {} }, dataset: {}, setAttribute() {}, removeAttribute() {}, appendChild() {}, remove() {}, addEventListener() {}, removeEventListener() {} });
const doc = Object.assign(new EventTarget(), { visibilityState: "hidden", hidden: true, querySelector: () => null, querySelectorAll: () => [], createElement: el, head: el(), body: el(), documentElement: el() });
/** Realtime never connects in a background check here (the shell's own link is not under test). */
class NoSocket { static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3; readyState = 0; binaryType = "arraybuffer";
  onopen = null; onclose = null; onerror = null; onmessage = null; url: string; constructor(url: string) { this.url = url; } send() {} close() { this.readyState = 3; } addEventListener() {} removeEventListener() {} }
const net = { onLine: true, userAgent: "Android", language: "en-GB" };
const port = { postMessage(m: string) { try { posted.push(JSON.parse(m)); } catch { /* not JSON */ } }, onmessage: null as null | ((e: { data: string }) => void) };
const quiet = { ...console, log() {}, info() {}, debug() {}, warn() {}, error() {} };
const module = { exports: {} as Record<string, any> };
const context = vm.createContext({ module, exports: module.exports, require: createRequire(import.meta.url), console: quiet,
  URL, URLSearchParams, TextEncoder, TextDecoder, ArrayBuffer, Uint8Array, DataView, Event, EventTarget, structuredClone, crypto, atob, btoa, performance, Date,
  Headers, Request, Response, AbortController, AbortSignal, Blob, FormData, ReadableStream, WebSocket: NoSocket, queueMicrotask,
  navigator: net, indexedDB: idb, localStorage: storage, sessionStorage: storage, location: new URL("https://appassets.androidplatform.net/client/"), document: doc,
  gosNative: port, Notification: undefined,
  setTimeout: (f: () => void, ms: number) => { const t = setTimeout(() => { timers.delete(t); if (alive) f(); }, ms); timers.add(t); return t; },
  clearTimeout: (t: ReturnType<typeof setTimeout>) => { timers.delete(t); clearTimeout(t); },
  setInterval: () => 0, clearInterval: () => {}, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
  addEventListener: ev.addEventListener.bind(ev), removeEventListener: ev.removeEventListener.bind(ev), dispatchEvent: ev.dispatchEvent.bind(ev),
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  // The page asks the project; this process answers it over real HTTP.
  fetch: (input: string | URL | Request, init?: RequestInit) => {
    if (!alive) return new Promise<Response>(() => {});
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return fetch(href.startsWith(projectOrigin) ? BASE + href.slice(projectOrigin.length) : href, init);
  },
});
context.window = context; context.globalThis = context; context.self = context;
new vm.Script(outputFiles[0].text, { filename: "pulse-inbox-http.cjs" }).runInContext(context);
const page = module.exports;
page.startGos();
const tell = (m: Record<string, unknown>) => port.onmessage?.({ data: JSON.stringify(m) });
tell({ type: "hello", version: "1.89", visible: false, remembered: true });

/** One background check, as the shell asks for it (Pulse.runOnce -> WebHost.pulse): the page opens with the remembered
 *  keys, syncs, waits, locks and answers pulse:done. Answers that message and the sign in tokens it handed over. */
async function pulse() {
  const from = posted.length;
  tell({ type: "pulse", username: USER, auth: authPassword, kek: kekRaw, keep: false });
  for (let i = 0; i < 3000; i++) {
    const done = posted.slice(from).find((m) => m.type === "pulse:done");
    if (done) return { done, sessions: posted.slice(from).filter((m) => m.type === "session").map((m) => m.access ?? null) };
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("no pulse:done within 30 s");
}
async function stop() { alive = false; timers.forEach((t) => clearTimeout(t)); timers.clear(); await new Promise<void>((r) => server.close(() => r())); server.closeAllConnections?.(); }
const inboxReads = () => s.log.filter((l) => l.path === "/rest/v1/inbox" && l.method === "GET");

if (SHELL) {
  // ---------- the page and server for ps-gos PulseInboxHttpTest ----------
  const out = (o: unknown) => process.stdout.write(JSON.stringify(o) + "\n");
  out({ ready: true, base: BASE, key: KEY });
  for await (const line of createInterface({ input: process.stdin })) {
    const c = JSON.parse(line) as { cmd: string; fail?: null | "list" | "payload"; id?: string };
    try {
      if (c.cmd === "pulse") out(await pulse());
      else if (c.cmd === "fail") { s.fail = c.fail ?? null; out({ ok: true }); }
      else if (c.cmd === "mail") out({ id: await newMail() });
      else if (c.cmd === "delivered") out({ delivered: s.delivered.has(String(c.id)) });
      else if (c.cmd === "bye") { out({ ok: true }); break; }
      else out({ error: `unknown ${c.cmd}` });
    } catch (e) { out({ error: String((e as Error).message || e) }); }
  }
  await stop();
  process.exit(0);
}

// ---------- the page side checks ----------
let n = 0, bad = 0;
const check = async (name: string, f: () => Promise<void>) => {
  try { await f(); n++; say("ok -", name); } catch (e) { bad++; say("not ok -", name, "\n   ", String((e as Error).message).split("\n").slice(0, 6).join("\n    ")); }
};

await check("a check whose inbox list read answers HTTP 503 says retry (the reviewer's cold page)", async () => {
  await newMail();
  s.fail = "list";
  const before = inboxReads().length;
  const { done } = await pulse();
  const tried = inboxReads().slice(before);
  assert.ok(tried.length >= 1 && tried.every((l) => l.status === 503), "the page tried the inbox and the server refused it over HTTP");
  assert.equal(done.ok, true, "the rest of the check worked");
  assert.deepEqual(Object.keys(done.probe as object).sort(), ["k", "r", "rfp"].filter((k) => k !== "r" || (done.probe as Record<string, unknown>).r), "no inbox part: it was not read");
  assert.equal(done.retry, true, "pulse:done says a part must be read again");
});

await check("a check whose sealed package read answers HTTP 503 says retry", async () => {
  s.fail = "payload";
  const { done } = await pulse();
  assert.ok(inboxReads().some((l) => l.status === 503 && l.query.includes("sealed")));
  assert.equal(done.ok, true);
  assert.equal((done.probe as Record<string, unknown>).i, undefined, "no inbox part");
  assert.equal(done.retry, true);
});

await check("once the inbox answers, the check reads the package, names the inbox part and says no retry", async () => {
  s.fail = null;
  const { done } = await pulse();
  assert.ok(s.delivered.has("fixture-inbox-1"), "the sealed package reached the page");
  assert.equal(done.ok, true);
  assert.equal((done.probe as Record<string, unknown>).i, probe().i, "the inbox part, as the server has it now");
  assert.equal("retry" in done, false);
});

await check("a failure on the next check is said again (the flag is not lost after one good read)", async () => {
  await newMail();
  s.fail = "list";
  const { done } = await pulse();
  assert.equal(done.retry, true);
  s.fail = null;
  const again = await pulse();
  assert.equal("retry" in again.done, false);
  assert.ok(s.delivered.has("fixture-inbox-2"));
});

await check("a download that replaces the check's own while it reads the inbox is waited for (the automatic Reset asks again)", async () => {
  await newMail();
  // The automatic End day Reset asks for a fresh copy (core/actions.ts resetTodos: freshCopy(0)) while the check's pull
  // is reading the inbox: the vault replaces that pull. The check must report what the replacement brought in.
  s.onPayload = async () => { void page.vault.freshCopy(0); await new Promise((r) => setTimeout(r, 30)); };
  const { done } = await pulse();
  assert.equal(s.onPayload, null, "the replacement happened during the inbox read");
  assert.ok(s.delivered.has("fixture-inbox-3"));
  const named = (done.probe as Record<string, unknown>).i === probe().i;
  assert.ok(named || done.retry === true, `the inbox is named or a retry is said: ${JSON.stringify(done)}`);
});

await stop();
say(`\n${n} checks passed${bad ? `, ${bad} failed` : ""}`);
if (bad) process.exitCode = 1;
