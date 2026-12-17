// Tests for the widget relay Worker (node --test). No network, no Cloudflare: the room's sockets and the Durable Object
// binding are fakes in this file. The end to end test through the real shared tool rules is tests/widgetconn.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sign, sha256hex, verify, handle, answerOf, rate, Room, MAX_PER_MINUTE, MAX_BODY } from "../src/index.js";

// Fictional keys, built from plain parts so a secret scanner does not take them for real ones.
const KEY = `test-widget-bridge-key-${"0123456789"}${"abcdefghijklmnop"}`;
const TOKEN = `psw_${"A".repeat(43)}`;
const NOW = 1_764_000_000;
const R = "0123456789abcdef0123456789abcdef";

async function signedBridge(path, t = NOW, key = KEY, headers = { Upgrade: "websocket" }) {
  return new Request(`https://ps-widget-relay.example.workers.dev${path}`, { headers: { "X-PS-Time": String(t), "X-PS-Sign": await sign(key, t, "GET", path), ...headers } });
}
const mcp = (body, headers = {}) => new Request(`https://ps-widget-relay.example.workers.dev/mcp/${R}`, {
  method: "POST", headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers }, body,
});

test("signature: the same vectors as ps-mac tests/widgetconn-test.swift", async () => {
  assert.equal(await sign(KEY, NOW, "GET", `/bridge/${R}`), "1rMTkUJ5UHrTzdG79a7NuLW9D4_w05GuFrEdtDXyigQ");
  assert.equal(await sign(KEY, NOW, "get", "/bridge/fedcba9876543210fedcba9876543210"), "Njyf99NlOzuYN4Jh4irCe7qIn-DdGhZfhoGY4TzzbRA");
  assert.equal(await sha256hex(TOKEN), "dacc4ff6d84d09c7383111b4b703e86e1606c5712be81e88efbdb2347ed9e5f8");
  // The 1.77 relay's label is different, so a 1.77 signature never opens this bridge.
  assert.notEqual(await sign(KEY, NOW, "POST", "/creds"), "ygD2z_GEt6sFQPCz3KKzW8A5xYwM_r3i8n2EUgWvy5c");
});

test("verify: right key, right path and time only", async () => {
  const r = await signedBridge(`/bridge/${R}`);
  assert.equal(await verify(r, KEY, NOW), true);
  assert.equal(await verify(r, KEY, NOW + 121), false, "too late");
  assert.equal(await verify(r, KEY.replace("t", "T"), NOW), false, "another key");
  assert.equal(await verify(r, "short", NOW), false);
  const moved = new Request(`https://x/bridge/fedcba9876543210fedcba9876543210`, { headers: { "X-PS-Time": String(NOW), "X-PS-Sign": r.headers.get("X-PS-Sign") } });
  assert.equal(await verify(moved, KEY, NOW), false, "signed for another room");
});

function rooms() {
  const seen = [];
  return { seen, idFromName: (n) => ({ n }), get: (id) => ({ fetch: async (r) => { seen.push([id.n, new URL(r.url).pathname, r.method === "POST" ? await r.text() : null]); return new Response("{}", { status: 200 }); } }) };
}

test("front door: /mcp needs a well formed bearer key and passes on only its SHA-256", async () => {
  const ROOMS = rooms();
  const env = { PS_WIDGET_BRIDGE_KEY: KEY, ROOMS };
  const ok = await handle(mcp('{"jsonrpc":"2.0","id":1,"method":"ping"}'), env, NOW);
  assert.equal(ok.status, 200);
  assert.equal(ROOMS.seen.length, 1);
  const [room, path, sent] = ROOMS.seen[0];
  assert.equal(room, R); assert.equal(path, `/${R}/call`);
  const call = JSON.parse(sent);
  assert.deepEqual(Object.keys(call).sort(), ["auth", "body"]);
  assert.equal(call.auth, await sha256hex(TOKEN));
  assert.ok(!sent.includes(TOKEN), "the key itself never goes to the Mac");
  // No key, a bad key, a key in the address, Basic auth: 401 with WWW-Authenticate, and nothing passed on.
  for (const h of [{ Authorization: "" }, { Authorization: "Bearer nope" }, { Authorization: `Basic ${TOKEN}` }, { Authorization: `Bearer ${TOKEN}x` }]) {
    const r = await handle(mcp("{}", h), env, NOW);
    assert.equal(r.status, 401); assert.equal(r.headers.get("WWW-Authenticate"), "Bearer");
  }
  const q = await handle(new Request(`https://x/mcp/${R}?key=${TOKEN}`, { method: "POST", headers: { Authorization: `Bearer ${TOKEN}` }, body: "{}" }), env, NOW);
  assert.equal(q.status, 400);
  assert.equal(ROOMS.seen.length, 1);
  // GET (no SSE stream), DELETE (no sessions): 405 Allow POST.
  for (const m of ["GET", "DELETE", "PUT"]) {
    const r = await handle(new Request(`https://x/mcp/${R}`, { method: m, headers: { Authorization: `Bearer ${TOKEN}` } }), env, NOW);
    assert.equal(r.status, 405); assert.equal(r.headers.get("Allow"), "POST");
  }
  const big = await handle(mcp("x".repeat(MAX_BODY + 1)), env, NOW);
  assert.equal(big.status, 413);
  assert.equal((await handle(new Request("https://x/mcp/NOTHEX", { method: "POST" }), env, NOW)).status, 404);
  assert.equal((await handle(new Request("https://x/.well-known/oauth-protected-resource"), env, NOW)).status, 404);
  assert.equal((await handle(mcp("{}"), { ROOMS }, NOW)).status, 503, "no bridge key set: not set up");
  // Never any CORS header: a web page can never read an answer.
  assert.equal(ok.headers.get("Access-Control-Allow-Origin"), null);
  assert.equal(q.headers.get("Cache-Control"), "no-store");
});

test("front door: the bridge needs a signed WebSocket", async () => {
  const ROOMS = rooms();
  const env = { PS_WIDGET_BRIDGE_KEY: KEY, ROOMS };
  assert.equal((await handle(await signedBridge(`/bridge/${R}`), env, NOW)).status, 200);
  assert.deepEqual(ROOMS.seen.map((s) => s[1]), [`/${R}/bridge`]);
  assert.equal((await handle(new Request(`https://x/bridge/${R}`, { headers: { Upgrade: "websocket" } }), env, NOW)).status, 401);
  assert.equal((await handle(await signedBridge(`/bridge/${R}`, NOW - 600), env, NOW)).status, 401);
  assert.equal((await handle(await signedBridge(`/bridge/${R}`, NOW, KEY, {}), env, NOW)).status, 426);
  assert.equal(ROOMS.seen.length, 1);
});

test("answerOf: only {t:res, id, status, body}", () => {
  const id = "0123456789abcdef01234567";
  assert.deepEqual(answerOf(JSON.stringify({ t: "res", id, status: 200, body: { a: 1 } })), { id, status: 200, body: { a: 1 } });
  assert.equal(answerOf(JSON.stringify({ t: "req", id, status: 200 })), null);
  assert.equal(answerOf(JSON.stringify({ t: "res", id: "x", status: 200 })), null);
  assert.equal(answerOf(JSON.stringify({ t: "res", id, status: 99 })), null);
  assert.equal(answerOf("not json"), null);
});

test("rate: 60 calls a minute per room", () => {
  let s = null;
  for (let i = 0; i < MAX_PER_MINUTE; i++) { s = rate(s, 1000 + i); assert.ok(s); }
  assert.equal(rate(s, 2000), null);
  assert.ok(rate(s, 1000 + 60_001));
});

class FakeWS {
  constructor(onSend) { this.sent = []; this.closed = null; this.onSend = onSend; }
  send(t) { this.sent.push(t); this.onSend?.(t, this); }
  close(c, r) { this.closed = [c, r]; }
}
class FakeCtx {
  constructor() { this.sockets = []; }
  acceptWebSocket(ws, tags) { ws.tags = tags; this.sockets.push(ws); }
  getWebSockets(tag) { return this.sockets.filter((w) => w.tags.includes(tag) && !w.closed); }
  setWebSocketAutoResponse() {}
  get storage() { throw new Error("the relay must never touch storage"); }
}
function room(onSend) {
  const ctx = new FakeCtx(), r = new Room(ctx, {});
  r.pair = () => [{ client: true }, new FakeWS(onSend)];
  r.upgrade = () => new Response("upgraded", { status: 200 });
  return { ctx, r };
}
const call = (auth = "a".repeat(64), body = '{"jsonrpc":"2.0","id":1,"method":"ping"}') => new Request(`https://room/${R}/call`, { method: "POST", body: JSON.stringify({ auth, body }) });

test("room: no Mac connected is 503 (fails closed), the same answer as locked", async () => {
  const { r } = room();
  const res = await r.fetch(call());
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: "unavailable" });
});

test("room: a call goes down the Mac's socket and its answer comes back", async () => {
  let me;
  const { r } = room((text, ws) => {
    const f = JSON.parse(text);
    assert.deepEqual(Object.keys(f).sort(), ["auth", "body", "id", "t"]);
    queueMicrotask(() => r.webSocketMessage(ws, JSON.stringify({ t: "res", id: f.id, status: 200, body: { jsonrpc: "2.0", id: 1, result: {} } })));
  });
  me = r;
  await me.fetch(new Request(`https://room/${R}/bridge`));
  const res = await me.fetch(call());
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { jsonrpc: "2.0", id: 1, result: {} });
});

test("room: a 202 has no body; a 401 says WWW-Authenticate", async () => {
  let status = 202;
  const { r } = room((text, ws) => { const f = JSON.parse(text); queueMicrotask(() => r.webSocketMessage(ws, JSON.stringify({ t: "res", id: f.id, status, body: status === 401 ? { error: "unauthorized" } : null }))); });
  await r.fetch(new Request(`https://room/${R}/bridge`));
  const a = await r.fetch(call());
  assert.equal(a.status, 202); assert.equal(await a.text(), "");
  status = 401;
  const b = await r.fetch(call());
  assert.equal(b.status, 401); assert.equal(b.headers.get("WWW-Authenticate"), "Bearer");
});

test("room: the Mac going away mid call fails it closed at once; a replaced socket cannot answer", async () => {
  const { ctx, r } = room();
  await r.fetch(new Request(`https://room/${R}/bridge`));
  const first = ctx.sockets[0];
  const p = r.fetch(call());
  await new Promise((res) => setImmediate(res));
  const id = JSON.parse(first.sent[0]).id;
  // A new Mac socket replaces the old one: the old one's call fails closed, and its late answer is dropped.
  await r.fetch(new Request(`https://room/${R}/bridge`));
  assert.deepEqual(first.closed, [4000, "replaced"]);
  assert.equal((await p).status, 503);
  r.webSocketMessage(first, JSON.stringify({ t: "res", id, status: 200, body: {} }));
  // A call on the new socket, closed before it answers.
  const second = ctx.getWebSockets("mac")[0];
  const q = r.fetch(call());
  await new Promise((res) => setImmediate(res));
  // Another socket answering this call's id is ignored.
  r.webSocketMessage(first, JSON.stringify({ t: "res", id: JSON.parse(second.sent[0]).id, status: 200, body: { stolen: true } }));
  r.webSocketClose(second, 1006);
  assert.equal((await q).status, 503);
});

test("room: over 60 calls a minute is 429", async () => {
  const { r } = room();
  for (let i = 0; i < MAX_PER_MINUTE; i++) assert.equal((await r.fetch(call())).status, 503);
  assert.equal((await r.fetch(call())).status, 429);
});

test("nothing is stored or logged: no storage, KV, cache or log line anywhere in the relay", async () => {
  const src = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const code = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.ok(!/\.storage\b|caches\.|\.put\(|KV|D1|R2/.test(code), "no storage of any kind");
  assert.ok(!/console\./.test(code), "never logs a call, a key or an address");
  const toml = await readFile(new URL("../wrangler.toml", import.meta.url), "utf8");
  const lines = toml.split("\n").filter((l) => !l.trim().startsWith("#"));
  assert.ok(!lines.some((l) => /kv_namespaces|d1_databases|r2_buckets|queues|\[vars\]/.test(l)), "no storage binding, no vars with secrets");
  assert.ok(!/psw_[A-Za-z0-9_-]{43}/.test(src), "no key in the source");
});
