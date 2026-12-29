// Master 1.89 link tests: a LOCAL stand in for the Supabase project, in this process. No real server, no socket on any
// network interface, no data of anyone: the two vault clients of tests/link-two-devices.test.ts get its `fetch` and its
// `WebSocket` class instead of the real ones. It answers as PostgREST, GoTrue and Realtime (Phoenix protocol 2.0.0,
// the wire format of @supabase/realtime-js) answer for the calls core/vault.ts makes, with a small delay on every hop
// so measured times are not flattered.
//
// What it can do wrong on purpose (the failure cases): be unreachable, end every login (an expired or revoked
// session), drop every socket, leave a socket open and silent, and refuse a login for good.
// Presence (the "Master is open" topic of src/master.ts) is kept as the server keeps it: per tracked key, dropped with its socket.

export interface FakeNet { onLine: boolean; frozen: boolean; thaw: Promise<void> | null }
export interface FakeOpts { user: string; keys: unknown; now: () => number; restMs?: number; wsMs?: number; role?: string }
const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Row = { id: string; workspace_id: string | null; author_id: string; ct: string; deleted: boolean; updated_at: string };
type Sub = { topic: string; joinRef: string | null; ack: boolean; self: boolean; presence: string };

export function fakeSupabase(o: FakeOpts) {
  const restMs = o.restMs ?? 40, wsMs = o.wsMs ?? 25;
  const s = {
    up: true,                       // the server answers at all
    realtimeUp: true,               // new sockets may open
    refuseLive: false,              // the owner's own topic may not be joined (a project without its Realtime rule)
    noAck: false,                   // broadcasts are delivered but never acknowledged
    opened: {} as Record<string, number>,   // sockets opened, per device
    password: "",
    signIns: 0, refreshes: 0,
    access: new Map<string, number>(),      // token -> expiry (s)
    refresh: new Set<string>(),
    records: new Map<string, Row>(),
    stamp: 0,                       // keeps updated_at strictly rising
    sockets: new Set<FakeSocketCore>(),
    /** Presence on the "Master is open" topics (src/master.ts): topic -> key -> what that socket tracked. */
    presence: new Map<string, Map<string, { core: FakeSocketCore; meta: Record<string, unknown> }>>(),
    log: [] as { path: string; method: string; withLogin: boolean; status: number; bytes: number; who: string }[],
    wsLog: [] as { dir: "in" | "out"; who: string; event: string; topic: string; bytes: number; user?: string; t?: string }[],
  };
  const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const tokenOk = (t: string) => { const exp = s.access.get(t); return exp !== undefined && exp * 1000 > o.now(); };
  const session = (email: string) => {
    const exp = Math.floor(o.now() / 1000) + 3600;
    const n = ++s.signIns + s.refreshes;
    const access = `${b64u({ alg: "HS256", typ: "JWT" })}.${b64u({ sub: o.user, role: "authenticated", aud: "authenticated", exp, iat: exp - 3600, n })}.c2ln`;
    const refresh = `fixture-refresh-${n}-${Math.random().toString(36).slice(2, 8)}`;
    s.access.set(access, exp); s.refresh.add(refresh);
    return { access_token: access, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: refresh,
      user: { id: o.user, aud: "authenticated", role: "authenticated", email, app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00.000Z" } };
  };
  const probe = () => {
    let max = ""; const parts: string[] = [];
    for (const r of [...s.records.values()].sort((a, b) => a.id.localeCompare(b.id))) { if (r.updated_at > max) max = r.updated_at; parts.push(`${r.id}|${r.updated_at}|${r.deleted}`); }
    let h = 0; for (const ch of parts.join(",")) h = (h * 31 + ch.charCodeAt(0)) | 0;
    return { r: max || null, rfp: String(h), i: "0", k: "0" };
  };

  /** One client's fetch. `net` is that device's own network and sleep state. */
  function fetchFor(who: string, net: FakeNet) {
    return async function fetch(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
      if (net.frozen && net.thaw) await net.thaw;           // an asleep laptop sends nothing
      const url = new URL(typeof input === "string" || input instanceof URL ? String(input) : input.url);
      const method = (init.method || "GET").toUpperCase(), path = url.pathname;
      await wait(restMs / 2);
      if (!s.up || !net.onLine) throw new TypeError("Load failed");
      if (init.signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
      const h = new Headers(init.headers);
      const bearer = (h.get("Authorization") || "").replace(/^Bearer /, "");
      const withLogin = tokenOk(bearer), sentLogin = bearer.split(".").length === 3;
      const done = async (r: Response) => {
        const text = r.status === 204 ? "" : await r.clone().text();
        s.log.push({ path, method, withLogin, status: r.status, bytes: text.length + 220, who });   // + headers, roughly
        await wait(restMs / 2);
        if (!net.onLine) throw new TypeError("Load failed");
        return r;
      };
      if (path === "/auth/v1/token") {
        const b = JSON.parse(String(init.body || "{}")) as { password?: string; email?: string; refresh_token?: string };
        if (url.searchParams.get("grant_type") === "refresh_token") {
          if (!b.refresh_token || !s.refresh.has(b.refresh_token)) return done(json(400, { code: "refresh_token_not_found", error_code: "refresh_token_not_found", msg: "Invalid Refresh Token: Refresh Token Not Found" }));
          s.refresh.delete(b.refresh_token); s.refreshes++; s.signIns--;
          return done(json(200, session("fixture@example.invalid")));
        }
        if (b.password !== s.password) { s.signIns++; return done(json(400, { code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials" })); }
        return done(json(200, session(String(b.email || ""))));
      }
      if (path.startsWith("/auth/v1/")) return done(json(204, null));
      if (path.startsWith("/functions/v1/")) return done(withLogin ? json(200, { ok: true }) : json(401, { msg: "unauthorized" }));
      if (path.startsWith("/realtime/v1/api/broadcast")) return done(json(withLogin ? 202 : 401, {}));
      if (!path.startsWith("/rest/v1/")) return done(json(404, {}));
      const table = path.slice("/rest/v1/".length);
      // A login the server no longer takes (expired, revoked) answers as PostgREST does; the key alone gets 42501.
      if (!withLogin) return done(sentLogin ? json(401, { code: "PGRST303", details: null, hint: null, message: "JWT expired" })
        : json(401, { code: "42501", details: null, hint: null, message: `permission denied for ${table.startsWith("rpc/") ? "function " + table.slice(4) : "table " + table}` }));
      const single = (h.get("Accept") || "").includes("vnd.pgrst.object");
      const out = (rows: unknown[]) => done(single ? (rows.length ? json(200, rows[0]) : json(406, { code: "PGRST116", message: "no rows" })) : json(200, rows));
      if (table === "rpc/vault_probe") return done(json(200, probe()));
      if (table === "rpc/vault_role") return done(json(200, o.role ?? "owner"));
      if (table.startsWith("rpc/")) return done(json(200, null));
      if (table === "user_keys") return out(method === "GET" ? [o.keys] : []);
      if (table === "records") {
        const cols = (url.searchParams.get("select") || "*").split(",").map((c) => c.trim());
        const pick = (r: Row) => (cols[0] === "*" ? r : Object.fromEntries(cols.map((c) => [c, (r as unknown as Record<string, unknown>)[c]])));
        if (method === "POST") {
          const body = JSON.parse(String(init.body)) as Partial<Row>[];
          const ignore = /ignore-duplicates/.test(h.get("Prefer") || "");
          const back: Row[] = [];
          for (const r of body) {
            if (ignore && s.records.has(String(r.id))) continue;
            // updated_at is the server's own clock, strictly rising (the trigger in migration 001).
            const at = new Date(Math.max(o.now(), s.stamp + 1)); s.stamp = at.getTime();
            const row: Row = { id: String(r.id), workspace_id: r.workspace_id ?? null, author_id: o.user, ct: String(r.ct), deleted: r.deleted === true, updated_at: at.toISOString() };
            s.records.set(row.id, row); back.push(row);
          }
          return out(back.map(pick));
        }
        if (method !== "GET") return out([]);
        let rows = [...s.records.values()];
        const idf = url.searchParams.get("id");
        if (idf) { const want = new Set(idf.replace(/^in\.\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, "")).filter(Boolean)); rows = rows.filter((r) => want.has(r.id)); }
        const gt = url.searchParams.get("updated_at");
        if (gt?.startsWith("gt.")) rows = rows.filter((r) => r.updated_at > gt.slice(3));
        rows.sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id));
        const off = Number(url.searchParams.get("offset") || 0), lim = Number(url.searchParams.get("limit") || 1000);
        return out(rows.slice(off, off + lim).map(pick));
      }
      return out([]);   // workspace_keys, inbox, ps_devices, push_queue and the rest: nothing there
    };
  }

  // ---------- Realtime ----------
  const frame = (joinRef: string | null, ref: string | null, topic: string, event: string, payload: unknown) => JSON.stringify([joinRef, ref, topic, event, payload]);
  const authorised = (topic: string, token: unknown) => typeof token === "string" && tokenOk(token)
    && ((/^realtime:(second|inbox|ps-presence):/.test(topic) && topic.endsWith(":" + o.user)) || topic === "realtime:ps-presence");
  let presRef = 0;
  /** Presence as the server keeps it: one entry per tracked key, gone when its socket or channel goes. */
  const presenceSend = (topic: string, event: "presence_state" | "presence_diff", payload: unknown, only?: FakeSocketCore) => {
    for (const c of s.sockets) if ((!only || c === only) && c.subs.get(topic)?.presence) c.toClient(frame(null, null, topic, event, payload), event, topic);
  };
  const presenceView = (topic: string) => Object.fromEntries([...(s.presence.get(topic) ?? new Map()).entries()].map(([k, v]) => [k, { metas: [v.meta] }]));
  function presenceLeave(core: FakeSocketCore, topic?: string) {
    for (const [t, m] of s.presence) {
      if (topic && t !== topic) continue;
      for (const [k, v] of [...m]) if (v.core === core) { m.delete(k); presenceSend(t, "presence_diff", { joins: {}, leaves: { [k]: { metas: [v.meta] } } }); }
    }
  }
  /** The user's part of a broadcast, for the log (never asserted on beyond its type). */
  const kindOf = (p: unknown) => { const x = p as { t?: unknown; k?: unknown } | null; return typeof x?.t === "string" ? x.t : typeof x?.k === "string" ? `poke:${x.k}` : ""; };

  class FakeSocketCore {
    who = ""; net: FakeNet = { onLine: true, frozen: false, thaw: null };
    subs = new Map<string, Sub>();
    silent = false;                 // open, and the server neither hears nor says anything
    closed = false;
    deliver: (data: string) => void = () => {};
    drop: (code: number) => void = () => {};
    toClient(data: string, event: string, topic: string, extra: { user?: string; t?: string } = {}) {
      if (this.silent || this.closed) return;
      s.wsLog.push({ dir: "out", who: this.who, event, topic, bytes: data.length + 6, ...extra });
      setTimeout(() => { if (!this.silent && !this.closed && this.net.onLine) this.deliver(data); }, wsMs);
    }
    fromClient(data: string | ArrayBuffer) {
      if (this.silent || this.closed || !s.up || !this.net.onLine) return;
      let joinRef: string | null = null, ref: string | null = null, topic = "", event = "", payload: unknown = null, bytes = 0;
      if (typeof data === "string") { [joinRef, ref, topic, event, payload] = JSON.parse(data) as [string | null, string | null, string, string, unknown]; bytes = data.length + 6; }
      else {
        // Kind 3, a user broadcast push: lengths of join ref, ref, topic, user event, metadata; then the encoding; then them.
        const v = new Uint8Array(data), td = new TextDecoder(); bytes = v.length + 6;
        if (v[0] !== 3) return;
        let at = 7;
        const take = (n: number) => { const x = td.decode(v.slice(at, at + n)); at += n; return x; };
        joinRef = take(v[1]); ref = take(v[2]); topic = take(v[3]); const userEvent = take(v[4]); take(v[5]);
        const body = v.slice(at);
        event = "broadcast"; payload = { type: "broadcast", event: userEvent, payload: v[6] === 1 ? JSON.parse(td.decode(body)) : null };
      }
      const user = event === "broadcast" ? String((payload as { event?: unknown })?.event ?? "") : undefined;
      s.wsLog.push({ dir: "in", who: this.who, event, topic, bytes, user, t: user ? kindOf((payload as { payload?: unknown }).payload) : undefined });
      setTimeout(() => this.handle(joinRef, ref, topic, event, payload), wsMs);
    }
    handle(joinRef: string | null, ref: string | null, topic: string, event: string, payload: unknown) {
      if (this.silent || this.closed) return;
      const p = (payload || {}) as { config?: { broadcast?: { ack?: boolean; self?: boolean } }; access_token?: unknown };
      if (topic === "phoenix" && event === "heartbeat") { this.toClient(frame(null, ref, "phoenix", "phx_reply", { status: "ok", response: {} }), "phx_reply", topic); return; }
      if (event === "phx_join") {
        if (!authorised(topic, p.access_token) || (s.refuseLive && /^realtime:second:/.test(topic))) { this.toClient(frame(joinRef, ref, topic, "phx_reply", { status: "error", response: { reason: "Unauthorized: You do not have permissions to read from this Channel topic" } }), "phx_reply", topic); return; }
        const pc = (p.config as { presence?: { key?: string; enabled?: boolean } } | undefined)?.presence;
        this.subs.set(topic, { topic, joinRef, ack: p.config?.broadcast?.ack === true, self: p.config?.broadcast?.self === true, presence: pc?.enabled ? String(pc.key || "") || "anon" : "" });
        this.toClient(frame(joinRef, ref, topic, "phx_reply", { status: "ok", response: { postgres_changes: [] } }), "phx_reply", topic);
        if (pc?.enabled) presenceSend(topic, "presence_state", presenceView(topic), this);
        return;
      }
      if (event === "phx_leave") { presenceLeave(this, topic); this.subs.delete(topic); this.toClient(frame(joinRef, ref, topic, "phx_reply", { status: "ok", response: {} }), "phx_reply", topic); return; }
      if (event === "presence") {
        const mine = this.subs.get(topic);
        if (!mine || !mine.presence) { this.toClient(frame(joinRef, ref, topic, "phx_reply", { status: "error", response: { reason: "unmatched topic" } }), "phx_reply", topic); return; }
        const b = payload as { event?: string; payload?: Record<string, unknown> };
        if (!s.presence.has(topic)) s.presence.set(topic, new Map());
        const m = s.presence.get(topic)!, old = m.get(mine.presence);
        if (b.event === "track") {
          const meta = { ...(b.payload || {}), phx_ref: `fixture${++presRef}` };
          m.set(mine.presence, { core: this, meta });
          presenceSend(topic, "presence_diff", { joins: { [mine.presence]: { metas: [meta] } }, leaves: old ? { [mine.presence]: { metas: [old.meta] } } : {} });
        } else if (b.event === "untrack" && old) { m.delete(mine.presence); presenceSend(topic, "presence_diff", { joins: {}, leaves: { [mine.presence]: { metas: [old.meta] } } }); }
        this.toClient(frame(joinRef, ref, topic, "phx_reply", { status: "ok", response: {} }), "phx_reply", topic);
        return;
      }
      if (event === "access_token") {
        // A login that has ended closes the channel, as the server does when a token runs out.
        if (this.subs.has(topic) && !authorised(topic, p.access_token)) { this.subs.delete(topic); this.toClient(frame(joinRef, null, topic, "phx_error", {}), "phx_error", topic); }
        return;
      }
      if (event === "broadcast") {
        const mine = this.subs.get(topic);
        if (!mine) { this.toClient(frame(joinRef, ref, topic, "phx_reply", { status: "error", response: { reason: "unmatched topic" } }), "phx_reply", topic); return; }
        const b = payload as { event?: string; payload?: unknown };
        const out = frame(null, null, topic, "broadcast", { type: "broadcast", event: b.event, payload: b.payload });
        for (const other of s.sockets) if ((other !== this || mine.self) && other.subs.has(topic)) other.toClient(out, "broadcast", topic, { user: String(b.event ?? ""), t: kindOf(b.payload) });
        if (mine.ack && !s.noAck) this.toClient(frame(mine.joinRef, ref, topic, "phx_reply", { status: "ok", response: {} }), "phx_reply", topic);
      }
    }
  }

  /** The WebSocket class for one client. */
  function socketFor(who: string, net: FakeNet) {
    return class FakeWebSocket {
      static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
      CONNECTING = 0; OPEN = 1; CLOSING = 2; CLOSED = 3;
      readyState = 0; binaryType = "arraybuffer"; bufferedAmount = 0; url: string;
      onopen: ((e: unknown) => void) | null = null; onclose: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null; onmessage: ((e: { data: string }) => void) | null = null;
      core = new FakeSocketCore();
      constructor(url: string) {
        this.url = String(url);
        this.core.who = who; this.core.net = net;
        this.core.deliver = (data) => { if (this.readyState === 1 && !net.frozen) this.onmessage?.({ data }); };
        this.core.drop = (code) => this.end(code, "dropped");
        setTimeout(() => {
          if (this.readyState !== 0) return;
          if (!s.up || !s.realtimeUp || !net.onLine) { this.onerror?.({ type: "error", message: "connection refused" }); this.end(1006, "no server"); return; }
          this.readyState = 1; s.sockets.add(this.core); s.opened[who] = (s.opened[who] || 0) + 1;
          this.onopen?.({ type: "open" });
        }, wsMs);
      }
      send(data: string | ArrayBuffer) { if (this.readyState === 1 && !net.frozen) this.core.fromClient(data); }
      close(code = 1000, reason = "") {
        if (this.readyState >= 2) return;
        // A silent socket never finishes the closing handshake (the other end is gone): it stays "closing", as a browser's does.
        if (this.core.silent) { this.readyState = 2; presenceLeave(this.core); s.sockets.delete(this.core); this.core.closed = true; return; }
        this.readyState = 2;
        setTimeout(() => this.end(code, reason), 1);
      }
      end(code: number, reason: string) {
        if (this.readyState === 3) return;
        this.readyState = 3; presenceLeave(this.core); this.core.closed = true; s.sockets.delete(this.core);
        this.onclose?.({ type: "close", code, reason, wasClean: code === 1000 });
      }
      addEventListener() {} removeEventListener() {}
    };
  }

  return { s, fetchFor, socketFor,
    /** Every login ends now (an expired or revoked session): tokens in hand are refused and none can be renewed. */
    endLogins() { s.access.clear(); s.refresh.clear(); },
    /** Every socket of `who` (or of everyone) is cut: the client sees it close. */
    dropSockets(who?: string) { for (const c of [...s.sockets]) if (!who || c.who === who) c.drop(1006); },
    /** Every socket of `who` stays open and goes silent: nothing is heard, nothing is said, no close is seen. */
    silenceSockets(who?: string) { let n = 0; for (const c of s.sockets) if (!who || c.who === who) { c.silent = true; n++; } return n; },
    socketsOf: (who: string) => [...s.sockets].filter((c) => c.who === who && !c.silent && !c.closed),
    /** The wire bytes the server sent out on its sockets since `from` (an index into wsLog), per device. */
    wsOut(from = 0) { const out: Record<string, number> = {}; for (const m of s.wsLog.slice(from)) if (m.dir === "out") out[m.who] = (out[m.who] || 0) + m.bytes; return out; },
  };
}
