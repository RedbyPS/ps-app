// The Claude widget connector's contract (core/widgetconn.ts, Master 1.91 local build): the ONE tool schema, the settings
// and their defaults, scopes, the read only default, the two opt ins, revocation, account boundaries, locked or offline
// failing closed, duplicates and ambiguity, the answer and write boundaries, and the whole path from a stand-in for Claude's
// MCP client through the relay Worker (workers/widget-relay, in process, never deployed) to a stand-in Mac running these
// rules. Fictional tasks and keys only; no network, no socket, no Keychain, no real account.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  DEFAULT_WIDGET_CONF, WIDGET_TOOLS, WIDGET_FIELDS, MCP_VERSIONS, checkArgs, cleanWidgetConf, cleanLedger, connectorUrl, choosableLists,
  handleWidget, offeredTools, revOf, type LedgerRow, type WidgetConf, type WidgetEnv, type Via,
} from "../src/core/widgetconn.ts";
import type { ApiStore, ApiTask } from "../src/core/taskapi.ts";
import { cleanRemind, type RemindRec } from "../src/core/remind.ts";
import { handle as relayHandle, Room, sha256hex } from "../workers/widget-relay/src/index.js";

let n = 0;
const tests: [string, () => Promise<void> | void][] = [];
const ok = (name: string, fn: () => Promise<void> | void) => tests.push([name, fn]);
const T = "2026-12-17";
type Data = Record<string, unknown>;
type Doc = { id: string; ws: null; kind: "todo"; author: null; updatedAt: null; data: Data };
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const asyncSha = async (s: string) => sha(s);

// Fictional connector keys (psw_ and 43 characters), built from plain parts.
const KEY_RELAY = `psw_${"R".repeat(40)}abc`, KEY_LOCAL = `psw_${"L".repeat(40)}abc`, KEY_OTHER = `psw_${"O".repeat(40)}abc`;
const ACC_A = "acct-a-0000", ACC_B = "acct-b-1111";

function fakeStore(init: { todos?: Doc[]; settings?: Data } = {}) {
  const docs = new Map<string, Doc>((init.todos ?? []).map((d) => [d.id, d]));
  let settings: Data = { ...(init.settings ?? {}) };
  let rem: RemindRec | null = null;
  let seq = 0;
  const log: string[] = [];
  let locked = false;
  const store: ApiStore & { docs: Map<string, Doc>; log: string[]; lock: (v: boolean) => void; dupes: Doc[] } = {
    docs, log, dupes: [], lock: (v) => { locked = v; },
    state: () => (locked ? "locked" : "ok"),
    todos: () => [...[...docs.values()], ...store.dupes].filter((d) => !d.data.clearedAt).sort((a, b) => ((a.data.order as number) ?? 0) - ((b.data.order as number) ?? 0)) as never,
    settings: () => settings as never,
    remind: () => rem,
    today: () => T, now: () => Date.parse(`${T}T10:00:00Z`), deviceTz: () => "UTC", red: () => false, version: () => "1.91",
    async add(t) { const id = `new${++seq}`; docs.set(id, { id, ws: null, kind: "todo", author: null, updatedAt: null, data: { type: "once", done: false, order: 100 + seq, ...t } }); log.push(`add ${id}`); return id; },
    async update(id, patch) { log.push(`update ${id}`); const d = docs.get(id); if (d) d.data = { ...d.data, ...patch }; },
    async setDone(id, done) { const d = docs.get(id); if (d) d.data = { ...d.data, done }; log.push(`done ${id} ${done}`); },
    async remove(id) { docs.delete(id); log.push(`remove ${id}`); },
    async saveSettings(p) { settings = { ...settings, ...p }; log.push("settings"); },
    async saveRemind(change) { const next = change(rem); if (next) rem = cleanRemind(next); },
    newGroupId: () => "grpx",
    async startSentry() { log.push("sentry"); return { result: "engaged", phase: "covered" }; },
    async setFocus() { log.push("focus"); },
  };
  return store;
}
const d = (id: string, order: number, x: Data = {}): Doc => ({ id, ws: null, kind: "todo", author: null, updatedAt: null, data: { title: `Task ${id}`, type: "once", done: false, order, ...x } });
const SETTINGS = {
  tmGroups: [{ id: "errand1", name: "Errands" }],
  tmPages: [{ id: "work01", name: "Work", secs: ["g:errand1"] }],
  tmPageOrder: ["main", "work01"],
};
const cred = (via: Via, key: string, account = ACC_A, id = via === "relay" ? "0000aaaa" : "0000bbbb") => ({ id, via, hash: sha(key), account, made: 1, tail: key.slice(-4) });
const CONF = (x: Partial<WidgetConf> = {}): WidgetConf => cleanWidgetConf({
  on: true, relay: true, local: true, lists: ["main"], fields: ["title"], room: "0123456789abcdef0123456789abcdef",
  creds: [cred("relay", KEY_RELAY), cred("local", KEY_LOCAL)], ...x,
});

/** A Mac with a vault: the store, who is open, the connector's settings and ledger. Mutable, like the real vault. */
function mac(o: { conf?: WidgetConf; todos?: Doc[]; account?: string | null } = {}) {
  const store = fakeStore({ settings: SETTINGS, todos: o.todos ?? [d("a1", 0, { p1: true, notes: "Secret note", due: "2026-12-20" }), d("a2", 1), d("e1", 0, { group: "errand1", title: "Buy milk" }), d("ai1", 5, { ai: true, aiInbox: true, title: "Inbox one" }), d("wait1", 2, { title: "Later", type: "daily", repeat: { every: 1, unit: "month", from: "2027-01-05" }, due: "2027-01-05" })] });
  const s = { store, account: (o.account === undefined ? ACC_A : o.account) as string | null, conf: o.conf ?? CONF(), ledger: [] as LedgerRow[], ledgerFails: false, queue: Promise.resolve() as Promise<unknown>, writes: [] as string[], hook: null as null | ((s: string) => void) };
  const env: WidgetEnv = {
    store,
    account: () => (store.state() === "ok" ? s.account : null),
    conf: () => s.conf,
    ledger: () => cleanLedger(s.ledger, store.now()),
    saveLedger: async (change, account) => { if (s.ledgerFails) throw new Error("save failed"); if (account !== s.account) throw new Error("Vault changed."); s.ledger = change(cleanLedger(s.ledger, store.now())); },
    // Like core/actions.ts: the write waits its turn in a queue, then the account and the guard are checked right before it.
    bound: (account, guard) => ({
      ...store,
      add: async (t) => { await s.queue; if (s.account !== account) throw new Error("Vault changed."); const why = guard(); if (why) throw new Error(why); s.writes.push(`add@${account}`); return store.add(t); },
      setDone: async (id, done) => { await s.queue; if (s.account !== account) throw new Error("Vault changed."); const why = guard(); if (why) throw new Error(why); s.writes.push(`done@${account}`); return store.setDone(id, done); },
      update: () => Promise.reject(new Error("never")), remove: () => Promise.reject(new Error("never")),
      saveSettings: () => Promise.reject(new Error("never")), saveRemind: () => Promise.reject(new Error("never")),
      setFocus: () => Promise.reject(new Error("never")), startSentry: () => Promise.reject(new Error("never")),
    }),
    sha256: async (x) => { const h = sha(x); s.hook?.(x); return h; },
  };
  return { store, env, s };
}
let rid = 0;
const rpc = (method: string, params?: unknown) => JSON.stringify({ jsonrpc: "2.0", id: ++rid, method, ...(params === undefined ? {} : { params }) });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function send(m: ReturnType<typeof mac>, method: string, params?: unknown, via: Via = "relay", key = via === "relay" ? KEY_RELAY : KEY_LOCAL): Promise<{ status: number; body: any }> {
  return handleWidget({ via, auth: sha(key), body: rpc(method, params) }, m.env) as never;
}
const tool = async (m: ReturnType<typeof mac>, name: string, args: unknown, via: Via = "relay") => {
  const r = await send(m, "tools/call", { name, arguments: args }, via);
  return { status: r.status, error: r.body.error, result: r.body.result, data: r.body.result?.structuredContent, isError: r.body.result?.isError };
};
const toolNames = async (m: ReturnType<typeof mac>) => (await send(m, "tools/list")).body.result.tools.map((t: { name: string }) => t.name);

// ---------- the ONE schema ----------
ok("schema: three tools, each with a title, an object input schema that takes nothing unknown, and honest hints", () => {
  assert.deepEqual(WIDGET_TOOLS.map((t) => t.name), ["list_tasks", "add_to_inbox", "mark_done"]);
  for (const t of WIDGET_TOOLS) {
    assert.ok(/^[a-z_]{3,40}$/.test(t.name) && t.title && t.description.length < 300, t.name);
    assert.equal(t.inputSchema.type, "object"); assert.equal(t.inputSchema.additionalProperties, false);
    assert.equal(t.outputSchema.type, "object");
    for (const k of t.inputSchema.required ?? []) assert.ok(k in (t.inputSchema.properties ?? {}), `${t.name}.${k}`);
    assert.equal(t.annotations.destructiveHint, false, "nothing destroys");
    assert.equal(t.annotations.openWorldHint, false);
    assert.equal(t.annotations.idempotentHint, true, "every tool is safe to repeat");
  }
  assert.equal(WIDGET_TOOLS[0].annotations.readOnlyHint, true);
  assert.deepEqual(WIDGET_TOOLS.filter((t) => !t.annotations.readOnlyHint).map((t) => t.needs), ["addInbox", "markDone"], "every write needs its own opt in");
  assert.ok(!WIDGET_TOOLS.some((t) => /delete|remove|edit|update|move|rename|settings|sentry|crm|goal|remind/.test(t.name)), "no delete and nothing else");
  // The schema is valid JSON as MCP sends it, and is the same object both ways in use (the relay and the stdio shim only pass bytes).
  assert.deepEqual(JSON.parse(JSON.stringify(WIDGET_TOOLS)), WIDGET_TOOLS);
  const relaySrc = readFileSync(new URL("../workers/widget-relay/src/index.js", import.meta.url), "utf8");
  assert.ok(!/list_tasks|add_to_inbox|mark_done|inputSchema/.test(relaySrc), "the relay has no tool schema of its own");
});
ok("schema: checkArgs takes exactly what each schema says", () => {
  const [list, add, done] = WIDGET_TOOLS;
  assert.equal(checkArgs(list.inputSchema, undefined), null);
  assert.equal(checkArgs(list.inputSchema, { limit: 5 }), null);
  assert.ok(checkArgs(list.inputSchema, { limit: 51 }));
  assert.ok(checkArgs(list.inputSchema, { limit: 2.5 }));
  assert.ok(checkArgs(list.inputSchema, { list: "*" }));
  assert.ok(checkArgs(list.inputSchema, { all: true }), "no unknown argument");
  assert.equal(checkArgs(add.inputSchema, { title: "Call the bank", request_id: "abcd1234" }), null);
  assert.ok(checkArgs(add.inputSchema, { title: "Call the bank" }), "request_id is required");
  assert.ok(checkArgs(add.inputSchema, { title: "x".repeat(201), request_id: "abcd1234" }));
  assert.ok(checkArgs(add.inputSchema, { title: "Call", request_id: "short" }));
  assert.ok(checkArgs(add.inputSchema, { title: "Call", request_id: "abcd1234", list: "main" }), "never another list");
  assert.equal(checkArgs(done.inputSchema, { id: "a1", rev: "0123456789abcdef" }), null);
  assert.ok(checkArgs(done.inputSchema, { id: "a1" }), "rev is required");
  assert.ok(checkArgs(done.inputSchema, { id: "Buy milk", rev: "0123456789abcdef" }), "a title is never an id");
  assert.ok(checkArgs(done.inputSchema, { title: "Buy milk", rev: "0123456789abcdef" }));
  assert.ok(checkArgs(done.inputSchema, []));
});

// ---------- settings ----------
ok("settings: every switch off and nothing chosen by default (no list, no field, no opt in, no way in, no key); odd values fall back", () => {
  assert.deepEqual(cleanWidgetConf(undefined), DEFAULT_WIDGET_CONF);
  assert.deepEqual(DEFAULT_WIDGET_CONF, { on: false, relay: false, local: false, lists: [], fields: [], addInbox: false, markDone: false, room: null, creds: [], revoked: [], floor: 0 });
  assert.deepEqual(cleanWidgetConf({}), DEFAULT_WIDGET_CONF);
  const c = cleanWidgetConf({ on: "yes", lists: ["main", "main", "all", "ALL", "any", "bad id!", 3, "work01", "a", "b", "c", "d"], fields: ["title", "notes", "password"], room: "nothex", creds: [{ id: "x" }, cred("relay", KEY_RELAY)] });
  assert.equal(c.on, false);
  assert.deepEqual(c.lists, ["main", "work01", "a", "b", "c"], "never a wildcard, at most 5");
  assert.deepEqual(c.fields, ["title", "notes"]);
  assert.equal(c.room, null);
  assert.deepEqual(c.creds.map((x) => x.id), ["0000aaaa"]);
  assert.deepEqual(WIDGET_FIELDS.map((f) => f.id), ["title", "due", "priority", "section", "notes"]);
});
ok("settings: choosable lists are the AI Inbox and the person's lists; the relay address makes the connector address", () => {
  const m = mac();
  assert.deepEqual(choosableLists(m.store).map((l) => l.id), ["inbox", "main", "work01"]);
  assert.equal(connectorUrl("https://ps-widget-relay.example.workers.dev", "0123456789abcdef0123456789abcdef"), "https://ps-widget-relay.example.workers.dev/mcp/0123456789abcdef0123456789abcdef");
  assert.equal(connectorUrl("http://ps-widget-relay.example.workers.dev", "0123456789abcdef0123456789abcdef"), null, "HTTPS only");
  assert.equal(connectorUrl("https://example.com:8443", "0123456789abcdef0123456789abcdef"), null, "port 443 only");
  assert.equal(connectorUrl("https://example.com", null), null);
});

ok("before any setup (the settings as a fresh install has them): every call on both ways in is 503, nothing read or written", async () => {
  const m = mac({ conf: cleanWidgetConf(undefined) });
  for (const via of ["relay", "local"] as Via[]) for (const method of ["initialize", "tools/list", "ping"]) {
    assert.deepEqual(await send(m, method, {}, via), { status: 503, body: { error: "unavailable" } }, `${via} ${method}`);
  }
  // Even a key that somehow matched would not help while the connector is off.
  m.s.conf = cleanWidgetConf({ creds: [cred("relay", KEY_RELAY)] });
  assert.equal((await send(m, "tools/list")).status, 503);
  assert.deepEqual(m.store.log, []);
});

// ---------- the read only default and scopes ----------
ok("read only by default: only list_tasks is offered, and the write tools cannot be called", async () => {
  const m = mac();
  assert.deepEqual(await toolNames(m), ["list_tasks"]);
  for (const name of ["add_to_inbox", "mark_done", "delete_task"]) {
    const r = await tool(m, name, { title: "x", request_id: "abcd1234" });
    assert.equal(r.error.code, -32602, name);
  }
  assert.deepEqual(m.store.log, [], "nothing written");
});
ok("scopes: only the chosen lists' open tasks, only the chosen fields, with id, list and rev", async () => {
  const m = mac();
  const r = await tool(m, "list_tasks", {});
  assert.equal(r.isError, false);
  assert.deepEqual(r.data.lists, [{ id: "main", name: "Main list" }].map((l) => ({ ...l, name: r.data.lists[0].name })));
  assert.deepEqual(r.data.tasks.map((t: { id: string }) => t.id), ["a1", "a2"], "not the Work list, not the AI Inbox, not a task waiting for its day");
  assert.deepEqual(Object.keys(r.data.tasks[0]).sort(), ["id", "list", "rev", "title"]);
  assert.ok(!JSON.stringify(r.result).includes("Secret note"), "notes not chosen: never sent");
  assert.ok(!JSON.stringify(r.result).includes("2026-12-20"), "due not chosen: never sent");
  m.s.conf = CONF({ lists: ["work01", "inbox"], fields: ["title", "notes", "due", "priority", "section"] });
  const w = await tool(m, "list_tasks", {});
  assert.deepEqual(w.data.tasks.map((t: { id: string }) => t.id), ["e1", "ai1"]);
  assert.deepEqual(w.data.lists.map((l: { id: string }) => l.id), ["work01", "inbox"]);
  assert.equal(w.data.tasks[0].section, "Errands");
  m.s.conf = CONF({ lists: ["main"], fields: ["title", "notes", "due"] });
  const a = (await tool(m, "list_tasks", {})).data.tasks[0];
  assert.deepEqual([a.notes, a.due], ["Secret note", "2026-12-20"]);
  // A list not chosen: "No such list", whether or not it exists.
  assert.equal((await tool(m, "list_tasks", { list: "work01" })).data.error.code, "not_found");
  assert.equal((await tool(m, "list_tasks", { list: "nolist" })).data.error.code, "not_found");
  // Nothing chosen: nothing to read.
  m.s.conf = CONF({ lists: [] });
  assert.equal((await tool(m, "list_tasks", {})).data.error.code, "no_lists");
  // A limit.
  m.s.conf = CONF({ lists: ["main"] });
  const one = await tool(m, "list_tasks", { limit: 1 });
  assert.deepEqual([one.data.tasks.length, one.data.more], [1, true]);
  assert.deepEqual(m.store.log, []);
});
ok("rev: built from the chosen fields only (a field not chosen never changes it or leaks through it)", async () => {
  const t = { id: "a1", list: "main", section: "p1", kind: "once", title: "One", notes: "n", due: null, p1: true, sectionName: "Priority 1" } as unknown as ApiTask;
  const r1 = await revOf(t, ["title"], asyncSha);
  assert.equal(r1, await revOf({ ...t, notes: "changed" }, ["title"], asyncSha));
  assert.notEqual(r1, await revOf({ ...t, title: "Two" }, ["title"], asyncSha));
  assert.notEqual(r1, await revOf({ ...t, list: "work01" }, ["title"], asyncSha), "a move changes it");
  assert.equal((await revOf(t, [], asyncSha)), await revOf({ ...t, title: "Two" }, [], asyncSha));
  assert.match(r1, /^[0-9a-f]{16}$/);
});

// ---------- opt ins, separately ----------
ok("opt ins: Add to AI Inbox and Mark done each switch on alone", async () => {
  const m = mac({ conf: CONF({ addInbox: true }) });
  assert.deepEqual(await toolNames(m), ["list_tasks", "add_to_inbox"]);
  assert.equal((await tool(m, "mark_done", { id: "a1", rev: "0123456789abcdef" })).error.code, -32602);
  m.s.conf = CONF({ markDone: true });
  assert.deepEqual(await toolNames(m), ["list_tasks", "mark_done"]);
  assert.equal((await tool(m, "add_to_inbox", { title: "x", request_id: "abcd1234" })).error.code, -32602);
  m.s.conf = CONF({ addInbox: true, markDone: true });
  assert.deepEqual(await toolNames(m), ["list_tasks", "add_to_inbox", "mark_done"]);
  assert.deepEqual(offeredTools(CONF({ addInbox: true, markDone: true })).map((t) => t.name), await toolNames(m));
});
ok("add to AI Inbox: lands in the AI Inbox only, marked as added by an AI, with the request marker on the task", async () => {
  const m = mac({ conf: CONF({ addInbox: true }) });
  const r = await tool(m, "add_to_inbox", { title: "  Call the\nbank  ", request_id: "req-0001" });
  assert.deepEqual(r.data, { id: "new1", list: "inbox", duplicate: false });
  const doc = m.store.docs.get("new1")!.data;
  assert.deepEqual([doc.title, doc.aiInbox, doc.ai, typeof doc.widgetReq], ["Call the bank", true, true, "string"]);
  assert.ok((doc.widgetReq as string).startsWith("req-0001:"));
  assert.deepEqual(m.s.writes, [`add@${ACC_A}`]);
  assert.equal(m.s.ledger.length, 1);
});

// ---------- duplicates and ambiguity ----------
ok("duplicates: the same request_id again answers the first task; with another title it is refused", async () => {
  const m = mac({ conf: CONF({ addInbox: true }) });
  const a = await tool(m, "add_to_inbox", { title: "Call the bank", request_id: "req-0001" });
  const b = await tool(m, "add_to_inbox", { title: "Call the bank", request_id: "req-0001" });
  assert.deepEqual(b.data, { id: a.data.id, list: "inbox", duplicate: true });
  const c = await tool(m, "add_to_inbox", { title: "Something else", request_id: "req-0001" });
  assert.equal(c.data.error.code, "conflict");
  assert.equal(m.store.log.filter((x) => x.startsWith("add")).length, 1, "one task only");
});
ok("review 1: the ledger save fails after the task is saved: a retry finds the marker on the task, no second task", async () => {
  const m = mac({ conf: CONF({ addInbox: true }) });
  m.s.ledgerFails = true;
  const a = await tool(m, "add_to_inbox", { title: "Pay rent", request_id: "req-0002" });
  assert.equal(a.data.duplicate, false, "the add itself succeeded and says so");
  assert.equal(m.s.ledger.length, 0, "the ledger did not save");
  const b = await tool(m, "add_to_inbox", { title: "Pay rent", request_id: "req-0002" });
  assert.deepEqual(b.data, { id: a.data.id, list: "inbox", duplicate: true });
  assert.equal(m.store.log.filter((x) => x.startsWith("add")).length, 1);
});
ok("review 1: the answer is lost after the task is saved (Claude never sees it): the retry gets the same task", async () => {
  const m = mac({ conf: CONF({ addInbox: true }) });
  void (await tool(m, "add_to_inbox", { title: "Book dentist", request_id: "req-0003" }));   // the answer goes nowhere
  m.s.ledger = [];   // and even with the ledger gone too
  const again = await tool(m, "add_to_inbox", { title: "Book dentist", request_id: "req-0003" });
  assert.deepEqual([again.data.id, again.data.duplicate], ["new1", true]);
  assert.equal(m.store.log.filter((x) => x.startsWith("add")).length, 1);
  // The task was deleted since: the ledger still remembers it, so a late retry never adds it back.
  const m2 = mac({ conf: CONF({ addInbox: true }) });
  const first = await tool(m2, "add_to_inbox", { title: "Book dentist", request_id: "req-0004" });
  m2.store.docs.delete(first.data.id);
  assert.equal((await tool(m2, "add_to_inbox", { title: "Book dentist", request_id: "req-0004" })).data.duplicate, true);
});
ok("mark done: by stable id and rev; a repeat is fine; a stale rev, a task off the chosen lists and a duplicate id are refused", async () => {
  const m = mac({ conf: CONF({ markDone: true, lists: ["main"] }) });
  const list = (await tool(m, "list_tasks", {})).data.tasks;
  const a1 = list.find((t: { id: string }) => t.id === "a1");
  const r = await tool(m, "mark_done", { id: "a1", rev: a1.rev });
  assert.deepEqual(r.data, { id: "a1", done: true, already: false });
  const again = await tool(m, "mark_done", { id: "a1", rev: a1.rev });
  assert.deepEqual(again.data, { id: "a1", done: true, already: true }, "a repeat changes nothing");
  assert.equal(m.store.log.filter((x) => x === "done a1 true").length, 1);
  // Stale: the title changed after the widget read it.
  const a2 = list.find((t: { id: string }) => t.id === "a2");
  m.store.docs.get("a2")!.data.title = "Renamed";
  assert.equal((await tool(m, "mark_done", { id: "a2", rev: a2.rev })).data.error.code, "stale");
  // On a list not chosen (Work), in the AI Inbox, or not there at all: the same "not found".
  for (const id of ["e1", "ai1", "zzz"]) assert.equal((await tool(m, "mark_done", { id, rev: "0123456789abcdef" })).data.error.code, "not_found", id);
  // Two tasks with one id: refused, nothing changed.
  m.store.dupes.push(d("a2", 9, { title: "Copy" }));
  assert.equal((await tool(m, "mark_done", { id: "a2", rev: a2.rev })).data.error.code, "ambiguous");
  // A title instead of an id never matches anything.
  assert.equal((await tool(m, "mark_done", { id: "Task a2", rev: a2.rev })).data.error.code, "bad_arguments");
  assert.deepEqual(m.store.log, ["done a1 true"]);
});
ok("review 3: moved off the chosen list between the check and the write: not ticked", async () => {
  const m = mac({ conf: CONF({ markDone: true }) });
  const a2 = (await tool(m, "list_tasks", {})).data.tasks.find((t: { id: string }) => t.id === "a2");
  let n = 0;
  m.s.hook = () => { if (++n === 1) m.store.docs.get("a2")!.data.group = "errand1"; };   // right after the first check's stamp
  const r = await tool(m, "mark_done", { id: "a2", rev: a2.rev });
  assert.equal(r.data.error.code, "not_found");
  assert.ok(!m.store.log.includes("done a2 true"), "never ticked");
  assert.equal(m.store.docs.get("a2")!.data.done, false);
});
ok("review 3: changed between the check and the write: stale, not ticked", async () => {
  const m = mac({ conf: CONF({ markDone: true }) });
  const a2 = (await tool(m, "list_tasks", {})).data.tasks.find((t: { id: string }) => t.id === "a2");
  let n = 0;
  m.s.hook = () => { if (++n === 1) m.store.docs.get("a2")!.data.title = "Changed in between"; };
  const r = await tool(m, "mark_done", { id: "a2", rev: a2.rev });
  assert.equal(r.data.error.code, "stale");
  assert.ok(!m.store.log.includes("done a2 true"));
  // The list choice changed in between (the person took the list off): not ticked, and the answer fails closed.
  const m2 = mac({ conf: CONF({ markDone: true }) });
  const b = (await tool(m2, "list_tasks", {})).data.tasks.find((t: { id: string }) => t.id === "a2");
  let k = 0;
  m2.s.hook = () => { if (++k === 1) m2.s.conf = CONF({ markDone: true, lists: ["work01"] }); };
  const r2 = await send(m2, "tools/call", { name: "mark_done", arguments: { id: "a2", rev: b.rev } });
  assert.equal(r2.status, 503);
  assert.ok(!m2.store.log.includes("done a2 true"));
});

ok("review 1.91 (2): a key revoked or a list taken off while the tick waits in the queue: not ticked, refused", async () => {
  for (const change of ["revoke", "scope", "move", "optout"] as const) {
    const m = mac({ conf: CONF({ markDone: true }) });
    const a2 = (await tool(m, "list_tasks", {})).data.tasks.find((t: { id: string }) => t.id === "a2");
    let release!: () => void;
    m.s.queue = new Promise<void>((r) => { release = r; });   // an earlier action still in the queue
    const p = send(m, "tools/call", { name: "mark_done", arguments: { id: "a2", rev: a2.rev } });
    await new Promise((r) => setTimeout(r, 5));
    if (change === "revoke") m.s.conf = CONF({ markDone: true, creds: [] });
    else if (change === "scope") m.s.conf = CONF({ markDone: true, lists: ["work01"] });
    else if (change === "optout") m.s.conf = CONF({ markDone: false });
    else m.store.docs.get("a2")!.data.group = "errand1";
    release();
    const r = await p;
    assert.ok(!m.store.log.includes("done a2 true"), `${change}: never ticked`);
    if (change === "revoke") assert.equal(r.status, 401);
    else if (change === "move") assert.equal(r.body.result.structuredContent.error.code, "not_found");
    else assert.equal(r.status, 503);
  }
});
ok("review 1.91 (1): a key revoked or Add to AI Inbox switched off while the add waits in the queue: nothing added", async () => {
  for (const change of ["revoke", "optout", "account"] as const) {
    const m = mac({ conf: CONF({ addInbox: true }) });
    let release!: () => void;
    m.s.queue = new Promise<void>((r) => { release = r; });
    const p = send(m, "tools/call", { name: "add_to_inbox", arguments: { title: "Queued", request_id: "req-q-001" } });
    await new Promise((r) => setTimeout(r, 5));
    if (change === "revoke") m.s.conf = CONF({ addInbox: true, creds: [] });
    else if (change === "optout") m.s.conf = CONF({ addInbox: false });
    else m.s.account = ACC_B;
    release();
    const r = await p;
    assert.deepEqual(m.store.log.filter((x) => x.startsWith("add")), [], `${change}: nothing added`);
    assert.equal(r.status, change === "revoke" ? 401 : 503);
  }
});

// ---------- revocation, account boundaries, fail closed ----------
ok("revocation: a removed key is refused at once; a key for one way in never works on the other", async () => {
  const m = mac();
  assert.equal((await send(m, "ping")).status, 200);
  m.s.conf = CONF({ creds: [cred("local", KEY_LOCAL)] });
  const r = await send(m, "ping");
  assert.deepEqual([r.status, r.body], [401, { error: "unauthorized" }]);
  assert.equal((await send(m, "ping", undefined, "local")).status, 200, "the other key still works");
  assert.equal((await send(m, "ping", undefined, "relay", KEY_LOCAL)).status, 401, "the desktop key on the relay");
  assert.equal((await send(m, "ping", undefined, "local", KEY_OTHER)).status, 401);
  assert.equal((await handleWidget({ via: "relay", auth: null, body: rpc("ping") }, m.env)).status, 401);
  assert.equal((await handleWidget({ via: "relay", auth: KEY_RELAY, body: rpc("ping") }, m.env)).status, 401, "a raw key is not a hash");
});
ok("account boundary: a key made in account A never works while account B is open, even with A's settings copied", async () => {
  const m = mac({ account: ACC_B });
  assert.equal((await send(m, "ping")).status, 401);
  assert.equal((await tool(m, "list_tasks", {})).status, 401);
  // B's own key works for B; A's key is refused.
  m.s.conf = CONF({ creds: [cred("relay", KEY_RELAY, ACC_A), cred("relay", KEY_OTHER, ACC_B, "0000cccc")] });
  assert.equal((await send(m, "ping", undefined, "relay", KEY_OTHER)).status, 200);
  assert.equal((await send(m, "ping", undefined, "relay", KEY_RELAY)).status, 401);
});
ok("fail closed: locked, signed out, switched off or this way in off all answer the same 503", async () => {
  const m = mac();
  m.store.lock(true);
  for (const via of ["relay", "local"] as Via[]) assert.deepEqual(await send(m, "tools/list", undefined, via), { status: 503, body: { error: "unavailable" } });
  m.store.lock(false);
  m.s.account = null;
  assert.equal((await send(m, "ping")).status, 503);
  m.s.account = ACC_A;
  m.s.conf = CONF({ on: false });
  assert.equal((await send(m, "ping")).status, 503);
  m.s.conf = CONF({ relay: false });
  assert.equal((await send(m, "ping")).status, 503);
  assert.equal((await send(m, "ping", undefined, "local")).status, 200);
  assert.deepEqual(m.store.log, []);
});
ok("review 2: the account switches while list_tasks is reading: nothing is handed out", async () => {
  const m = mac();
  m.s.hook = () => { m.s.account = ACC_B; };
  const r = await send(m, "tools/call", { name: "list_tasks", arguments: {} });
  assert.deepEqual(r, { status: 503, body: { error: "unavailable" } });
});
ok("review 2: Master locks while list_tasks is reading: nothing is handed out", async () => {
  const m = mac();
  m.s.hook = () => m.store.lock(true);
  assert.deepEqual(await send(m, "tools/call", { name: "list_tasks", arguments: {} }), { status: 503, body: { error: "unavailable" } });
});
ok("review 2: the key is revoked while list_tasks is reading: refused", async () => {
  const m = mac();
  m.s.hook = () => { m.s.conf = CONF({ creds: [cred("local", KEY_LOCAL)] }); };
  assert.deepEqual(await send(m, "tools/call", { name: "list_tasks", arguments: {} }), { status: 401, body: { error: "unauthorized" } });
});
ok("review 2: the chosen lists or fields change while list_tasks is reading: nothing is handed out", async () => {
  for (const next of [CONF({ lists: ["work01"] }), CONF({ fields: [] }), CONF({ on: false })]) {
    const m = mac();
    m.s.hook = () => { m.s.conf = next; };
    assert.equal((await send(m, "tools/call", { name: "list_tasks", arguments: {} })).status, 503);
  }
});
ok("account boundary at the write: the account switches before add_to_inbox writes: nothing is added", async () => {
  const m = mac({ conf: CONF({ addInbox: true }) });
  m.s.hook = () => { m.s.account = ACC_B; };   // the title's stamp is the last await before the add
  const r = await send(m, "tools/call", { name: "add_to_inbox", arguments: { title: "Not for B", request_id: "req-0009" } });
  assert.equal(r.status, 503);
  assert.deepEqual(m.store.log.filter((x) => x.startsWith("add")), [], "the bound store refused the write");
});

// ---------- MCP itself ----------
ok("MCP: initialize, ping, notifications, batches, bad JSON, unknown methods", async () => {
  const m = mac();
  const init = await send(m, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
  assert.equal(init.status, 200);
  assert.equal(init.body.result.protocolVersion, "2025-06-18");
  assert.deepEqual(init.body.result.capabilities, { tools: { listChanged: false } });
  assert.equal(init.body.result.serverInfo.name, "ps-tasks");
  assert.equal((await send(m, "initialize", { protocolVersion: "1999-01-01" })).body.result.protocolVersion, MCP_VERSIONS[0]);
  assert.deepEqual((await send(m, "ping")).body.result, {});
  const note = await handleWidget({ via: "relay", auth: sha(KEY_RELAY), body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) }, m.env);
  assert.deepEqual(note, { status: 202, body: null });
  const batch = await handleWidget({ via: "relay", auth: sha(KEY_RELAY), body: JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "ping" }]) }, m.env);
  assert.equal(batch.status, 400);
  const bad = await handleWidget({ via: "relay", auth: sha(KEY_RELAY), body: "{nope" }, m.env) as { status: number; body: { error: { code: number } } };
  assert.deepEqual([bad.status, bad.body.error.code], [400, -32700]);
  assert.equal((await send(m, "resources/list")).body.error.code, -32601);
  const big = await handleWidget({ via: "relay", auth: sha(KEY_RELAY), body: "x".repeat(16 * 1024 + 1) }, m.env);
  assert.equal(big.status, 413);
  // Before the key is checked nothing is parsed: a bad key with bad JSON is still just 401.
  assert.equal((await handleWidget({ via: "relay", auth: sha(KEY_OTHER), body: "{nope" }, m.env)).status, 401);
});

// ---------- the whole path: a stand-in for Claude's MCP client -> the relay Worker -> a stand-in Mac running these rules ----------
class FakeWS {
  sent: string[] = []; closed: [number, string] | null = null; tags: string[] = [];
  onSend: (t: string, ws: FakeWS) => void;
  constructor(onSend: (t: string, ws: FakeWS) => void) { this.onSend = onSend; }
  send(t: string) { this.sent.push(t); this.onSend(t, this); }
  close(c: number, r: string) { this.closed = [c, r]; }
}
class FakeCtx {
  sockets: FakeWS[] = [];
  acceptWebSocket(ws: FakeWS, tags: string[]) { ws.tags = tags; this.sockets.push(ws); }
  getWebSockets(tag: string) { return this.sockets.filter((w) => w.tags.includes(tag) && !w.closed); }
  setWebSocketAutoResponse() {}
  get storage(): never { throw new Error("the relay must never touch storage"); }
}
const BRIDGE_KEY = `test-widget-bridge-key-${"0123456789"}${"abcdefghijklmnop"}`;
const ROOM = "0123456789abcdef0123456789abcdef";
/** The relay with one room, and a Mac that answers each frame through handleWidget (as WidgetConn.swift and the page do). */
function relayWorld(m: ReturnType<typeof mac>) {
  const ctx = new FakeCtx();
  const room = new Room(ctx, {});
  const seenByMac: string[] = [];
  room.pair = () => [{}, new FakeWS((text, ws) => {
    seenByMac.push(text);
    const f = JSON.parse(text);
    void handleWidget({ via: "relay", auth: f.auth, body: f.body }, m.env).then((res) => room.webSocketMessage(ws, JSON.stringify({ t: "res", id: f.id, status: res.status, body: res.body })));
  })];
  room.upgrade = () => new Response("upgraded", { status: 200 });
  const env = { PS_WIDGET_BRIDGE_KEY: BRIDGE_KEY, ROOMS: { idFromName: (x: string) => x, get: () => ({ fetch: (r: Request) => room.fetch(r) }) } };
  const claude = async (body: string, key = KEY_RELAY) => {
    const r = await relayHandle(new Request(`https://ps-widget-relay.example.workers.dev/mcp/${ROOM}`, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body }), env);
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null, headers: r.headers };
  };
  const connectMac = () => room.fetch(new Request(`https://room/${ROOM}/bridge`));
  return { ctx, room, claude, connectMac, seenByMac };
}
ok("end to end through the relay: initialize, tools/list, list_tasks, mark_done; the Mac sees only the key's hash", async () => {
  const m = mac({ conf: CONF({ markDone: true }) });
  const w = relayWorld(m);
  assert.equal((await w.claude(rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "stand-in", version: "0" } }))).status, 503, "no Mac yet: fails closed");
  await w.connectMac();
  const init = await w.claude(rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "stand-in", version: "0" } }));
  assert.equal(init.body.result.serverInfo.name, "ps-tasks");
  assert.equal((await w.claude(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }))).status, 202);
  const tools = await w.claude(rpc("tools/list"));
  assert.deepEqual(tools.body.result.tools.map((t: { name: string }) => t.name), ["list_tasks", "mark_done"]);
  assert.deepEqual(tools.body.result.tools[0].inputSchema, WIDGET_TOOLS[0].inputSchema, "the same schema both ways");
  const list = await w.claude(rpc("tools/call", { name: "list_tasks", arguments: {} }));
  const a2 = list.body.result.structuredContent.tasks.find((t: { id: string }) => t.id === "a2");
  const done = await w.claude(rpc("tools/call", { name: "mark_done", arguments: { id: "a2", rev: a2.rev } }));
  assert.deepEqual(done.body.result.structuredContent, { id: "a2", done: true, already: false });
  assert.equal(m.store.docs.get("a2")!.data.done, true);
  assert.ok(w.seenByMac.every((f) => !f.includes(KEY_RELAY)), "the Mac never gets the key");
  assert.ok(w.seenByMac.every((f) => JSON.parse(f).auth === sha(KEY_RELAY)));
  assert.equal(await sha256hex(KEY_RELAY), sha(KEY_RELAY), "the relay's hash is the Mac's hash");
});
ok("end to end through the relay: revoked, wrong account, locked and Mac gone all fail closed; nothing is stored", async () => {
  const m = mac();
  const w = relayWorld(m);
  await w.connectMac();
  assert.equal((await w.claude(rpc("ping"))).status, 200);
  assert.equal((await w.claude(rpc("ping"), KEY_OTHER)).status, 401);
  const r = await w.claude(rpc("ping"), KEY_LOCAL);
  assert.deepEqual([r.status, r.headers.get("WWW-Authenticate")], [401, "Bearer"]);
  m.store.lock(true);
  assert.deepEqual((await w.claude(rpc("tools/list"))).body, { error: "unavailable" });
  m.store.lock(false);
  m.s.account = ACC_B;
  assert.equal((await w.claude(rpc("tools/list"))).status, 401, "another account open: A's key is refused");
  m.s.account = ACC_A;
  m.s.conf = CONF({ creds: [] });
  assert.equal((await w.claude(rpc("tools/list"))).status, 401, "revoked");
  m.s.conf = CONF();
  w.room.webSocketClose(w.ctx.sockets[0], 1006);
  w.ctx.sockets[0].closed = [1006, "gone"];
  assert.deepEqual((await w.claude(rpc("tools/list"))).body, { error: "unavailable" }, "Master closed or offline: the same 503");
  // The fake room's storage throws on any touch: reaching here means the relay never stored anything.
});

// WIDGET_ONLY=<words>: run only the tests whose name has them (used to check that each review test fails without its fix).
const pick = process.env.WIDGET_ONLY;
for (const [name, fn] of tests) { if (pick && !name.includes(pick)) continue; await fn(); n++; console.log("ok -", name); }
console.log(`${n} passed`);
