// Master Claude widget relay Worker (Master 1.91). NOT deployed and NOT registered in Claude: the developer deploys it himself, on his yes
// (~/Projects/ps-handover-notes/v191/widget-report.md lists the steps).
//
// Why it exists: a Claude Home Screen widget reads a custom connector, and Claude calls a custom connector (a remote MCP
// server) from Anthropic's cloud over public HTTPS on port 443 (support.claude.com 11175166). Master's task API is 127.0.0.1
// only and stays that way. So Master on the Mac keeps ONE outbound WebSocket here, and this Worker passes each MCP call down
// it and the Mac's answer back. The Mac (ps-mac WidgetConn.swift and web core/widgetconn.ts) checks everything:
// the key, the account, the chosen lists and fields, the opt ins. This only passes things on.
//
//  1. POST /mcp/<room 32 hex>: Claude's MCP client (Streamable HTTP, JSON answers, no SSE). Authorization: Bearer psw_...
//     The key never goes further than here: the Mac gets its SHA-256 only. No Mac connected: 503, the same as locked.
//  2. GET /bridge/<room>: the Mac's WebSocket, signed with the bridge key (HMAC-SHA256 of the time, method and path),
//     the same way the 1.77 relay signs (workers/turn-creds), with its own label so a signature never works on the other.
//
// Nothing is stored: no storage, no KV, no cache, no log line with a body, a key or an address. A call's text exists only
// in memory while it passes through (TLS ends here, as at any HTTPS host). Secrets (never in a file): PS_WIDGET_BRIDGE_KEY.

export const SKEW_SECONDS = 120;
export const MAX_BODY = 16 * 1024;
export const MAX_ANSWER = 256 * 1024;
export const MAX_PER_MINUTE = 60;
export const ANSWER_WAIT_MS = 12_000;
const ROOM = /^[0-9a-f]{32}$/;
const TOKEN = /^psw_[A-Za-z0-9_-]{43}$/;
const enc = new TextEncoder();

function b64url(buf) {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
export async function sha256hex(data) {
  const h = await crypto.subtle.digest("SHA-256", typeof data === "string" ? enc.encode(data) : data);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The signature Master makes (ps-mac WidgetConnCore.swift bridgeSignature: the same test vectors). */
export async function sign(key, time, method, path) {
  const msg = `ps-widget-v1\n${time}\n${method.toUpperCase()}\n${path}\n${await sha256hex(new Uint8Array())}`;
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
}
function same(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
/** True when the Mac signed this request with the bridge key, within two minutes of now. */
export async function verify(request, key, nowSeconds) {
  if (typeof key !== "string" || key.length < 32) return false;
  const t = request.headers.get("X-PS-Time"), s = request.headers.get("X-PS-Sign");
  if (!t || !s || !/^\d{9,11}$/.test(t)) return false;
  if (Math.abs(nowSeconds - Number(t)) > SKEW_SECONDS) return false;
  const u = new URL(request.url);
  return same(await sign(key, Number(t), request.method, u.pathname + u.search), s);
}

const HEAD = { "Cache-Control": "no-store", "Content-Type": "application/json", "X-Content-Type-Options": "nosniff" };
const json = (status, body, extra = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { ...HEAD, ...extra } });
const UNAUTHORIZED = () => json(401, { error: "unauthorized" }, { "WWW-Authenticate": "Bearer" });
const UNAVAILABLE = () => json(503, { error: "unavailable" });

/** The Worker's front door. `nowSeconds` is for the tests. */
export async function handle(request, env, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (typeof env.PS_WIDGET_BRIDGE_KEY !== "string" || env.PS_WIDGET_BRIDGE_KEY.length < 32) return json(503, { error: "not set up" });
  const u = new URL(request.url);
  const mcp = /^\/mcp\/([0-9a-f]{32})$/.exec(u.pathname);
  if (mcp) {
    if (request.method !== "POST") return json(405, { error: "method not allowed" }, { Allow: "POST" });   // no SSE stream, no sessions
    if (u.search) return json(400, { error: "no query" });   // a key in the address is never taken
    const a = request.headers.get("Authorization") ?? "";
    const token = a.startsWith("Bearer ") ? a.slice(7).trim() : "";
    if (!TOKEN.test(token)) return UNAUTHORIZED();
    const n = Number(request.headers.get("Content-Length") ?? "0");
    if (!Number.isFinite(n) || n > MAX_BODY) return json(413, { error: "too large" });
    const body = await request.text();
    if (enc.encode(body).length > MAX_BODY) return json(413, { error: "too large" });
    const auth = await sha256hex(token);   // the only form of the key that goes on to the Mac
    const stub = env.ROOMS.get(env.ROOMS.idFromName(mcp[1]));
    return stub.fetch(new Request(`https://room/${mcp[1]}/call`, { method: "POST", body: JSON.stringify({ auth, body }) }));
  }
  const bridge = /^\/bridge\/([0-9a-f]{32})$/.exec(u.pathname);
  if (bridge && request.method === "GET") {
    if (u.search) return json(400, { error: "no query" });
    if (!(await verify(request, env.PS_WIDGET_BRIDGE_KEY, nowSeconds))) return new Response(null, { status: 401 });   // nothing more, to anyone
    if ((request.headers.get("Upgrade") ?? "").toLowerCase() !== "websocket") return new Response(null, { status: 426 });
    const stub = env.ROOMS.get(env.ROOMS.idFromName(bridge[1]));
    return stub.fetch(new Request(`https://room/${bridge[1]}/bridge`, request));
  }
  return new Response(null, { status: 404 });
}

/** The Mac's answer frame, checked: {t:"res", id, status, body}. Anything else: null (dropped). */
export function answerOf(text) {
  if (typeof text !== "string" || text.length > MAX_ANSWER) return null;
  let o;
  try { o = JSON.parse(text); } catch { return null; }
  if (!o || typeof o !== "object" || Array.isArray(o) || o.t !== "res") return null;
  if (typeof o.id !== "string" || !/^[0-9a-f]{24}$/.test(o.id)) return null;
  if (!Number.isInteger(o.status) || o.status < 200 || o.status > 599) return null;
  return { id: o.id, status: o.status, body: o.body ?? null };
}

/** At most MAX_PER_MINUTE calls a minute per room. Returns the new count state, or null when over. */
export function rate(state, nowMs) {
  const s = state && nowMs - state.start < 60_000 ? state : { start: nowMs, n: 0 };
  if (s.n >= MAX_PER_MINUTE) return null;
  return { start: s.start, n: s.n + 1 };
}

/** One room per Master account that switched the relay on (a Durable Object). Its Mac's socket, the calls waiting for the
 *  Mac's answer, a rate count: all in memory only. Nothing is ever stored. */
export class Room {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.waiting = new Map();
    this.count = null;
    // "ping" is answered by Cloudflare itself, without waking the room (the Mac's keepalive).
    if (globalThis.WebSocketRequestResponsePair) ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  pair() { const p = new WebSocketPair(); return [p[0], p[1]]; }
  upgrade(client) { return new Response(null, { status: 101, webSocket: client }); }
  newId() { const b = new Uint8Array(12); crypto.getRandomValues(b); return [...b].map((x) => x.toString(16).padStart(2, "0")).join(""); }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path.endsWith("/bridge")) {
      // One Mac per room: a Mac that reconnects replaces its old socket, and what waited on the old one fails closed.
      for (const old of this.ctx.getWebSockets("mac")) { this.failAll(old); try { old.close(4000, "replaced"); } catch {} }
      const [client, server] = this.pair();
      this.ctx.acceptWebSocket(server, ["mac"]);
      return this.upgrade(client);
    }
    if (path.endsWith("/call") && request.method === "POST") {
      const next = rate(this.count, Date.now());
      if (!next) return json(429, { error: "rate limited" }, { "Retry-After": "60" });
      this.count = next;
      const call = await request.json().catch(() => null);
      if (!call || typeof call.auth !== "string" || typeof call.body !== "string") return json(400, { error: "bad call" });
      const mac = this.ctx.getWebSockets("mac")[0];
      if (!mac) return UNAVAILABLE();   // Master closed, asleep, offline, locked or the relay off: all the same
      const id = this.newId();
      const answer = new Promise((resolve) => {
        const timer = setTimeout(() => { this.waiting.delete(id); resolve(null); }, ANSWER_WAIT_MS);
        this.waiting.set(id, { ws: mac, done: (a) => { clearTimeout(timer); this.waiting.delete(id); resolve(a); } });
      });
      try { mac.send(JSON.stringify({ t: "req", id, auth: call.auth, body: call.body })); } catch { this.waiting.get(id)?.done(null); }
      const a = await answer;
      if (!a) return UNAVAILABLE();
      return json(a.status, a.status === 202 ? null : a.body, a.status === 401 ? { "WWW-Authenticate": "Bearer" } : {});
    }
    return new Response(null, { status: 404 });
  }
  /** Every call waiting on this socket fails closed (503). */
  failAll(ws) { for (const w of [...this.waiting.values()]) if (w.ws === ws) w.done(null); }

  webSocketMessage(ws, message) {
    const a = answerOf(typeof message === "string" ? message : "");
    if (!a) return;
    const w = this.waiting.get(a.id);
    if (w && w.ws === ws) w.done(a);   // only the socket the call went down may answer it
  }
  webSocketClose(ws, code) { this.failAll(ws); try { ws.close(code === 1005 ? 1000 : code, "bye"); } catch {} }
  webSocketError(ws) { this.failAll(ws); try { ws.close(1011, "error"); } catch {} }
}

export default { fetch: (request, env) => handle(request, env) };
