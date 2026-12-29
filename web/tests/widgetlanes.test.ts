// Run: node --experimental-strip-types tests/widgetlanes.test.ts
// The Claude widget connector (Master 1.91) at the real write boundaries: core/widgetenv.ts over the REAL core/actions.ts queues
// (addTodo's add queue, setTodoDone's task queue, saveSettings' settings queue), bundled with only the vault's storage swapped
// for the in memory stand in (tests/fakevault-bundle.ts). Each case puts an earlier action in the queue and holds its save,
// changes something while the connector's write waits behind it (a revoked key, a list taken off, an opt in switched off, a
// moved task, another account), then lets the queue drain: the connector's write never happens, and the answer says so.
// Then overlapping key, revoke, settings and ledger writes: a revoked key never comes back. FICTIONAL data and keys only.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { bundle, fakeBrowser } from "./fakevault-bundle.ts";

fakeBrowser();
const M = await bundle([
  "export { widgetEnv, setWidgetConfNow, addKeyNow, revokeKeyNow, widgetConfNow, connectorAccount, acceptMinted, mintRequest, widgetDoorState } from ROOT/src/core/widgetenv.ts;",
  "export { handleWidget, cleanWidgetConf, inboxTaskId } from ROOT/src/core/widgetconn.ts;",
  "export { addTodo, setTodoDone, saveSettings, updateTodo } from ROOT/src/core/actions.ts;",
  "export { todos, settingsData, remindRec } from ROOT/src/core/select.ts;",
]);
const V = M.V;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const KEY1 = `psw_${"A".repeat(40)}one`, KEY2 = `psw_${"B".repeat(40)}two`;
const ACC_A = "acct-a-0000", ACC_B = "acct-b-1111";
const ROOM = "0123456789abcdef0123456789abcdef";
const cred = (key: string, id: string) => ({ id, via: "relay", hash: sha(key), account: ACC_A, made: 1, tail: key.slice(-4) });
const SETTINGS = { tmGroups: [{ id: "errand1", name: "Errands" }], tmPages: [{ id: "work01", name: "Work", secs: ["g:errand1"] }], tmPageOrder: ["main", "work01"] };
const todo = (id: string, order: number, x: Record<string, unknown> = {}) => ({ id, kind: "todo", ws: null, author: null, updatedAt: null, data: { title: `Task ${id}`, type: "once", done: false, order, createdAt: "2026-12-01T00:00:00Z", ...x } });
function world(conf: Record<string, unknown> = {}) {
  V.F.hold = null; V.F.beforePut = null; V.F.failPuts = false; V.F.opts = [];
  V.load([
    { id: "set1", kind: "settings", ws: null, author: null, updatedAt: null, data: { ...SETTINGS, widgetConn: { on: true, relay: true, local: false, lists: ["main"], fields: ["title"], addInbox: true, markDone: true, room: ROOM, creds: [cred(KEY1, "0000aaaa")], ...conf } } },
    todo("a1", 0), todo("a2", 1), todo("e1", 0, { group: "errand1" }),
  ], LIVE);
  env.account();   // round 1 review (8): the connector sees the vault open, then a sync confirms the account
  synced();
}
let clock = Date.parse("2026-12-17T09:00:00Z");
/** An open vault the server has confirmed (core/vault.ts Snapshot.confirmed), as after its downloads. */
const LIVE = { userId: ACC_A, red: false, online: true, confirmed: "2026-12-17T08:59:00.000Z" };
/** A sync that ended well (core/vault.ts pullNow: a new lastSync, no error). */
function synced() { const at = new Date(clock += 1000).toISOString(); V.F.snap = { ...V.F.snap, lastSync: at, syncError: null, confirmed: at }; V.F.subs.forEach((f: () => void) => f()); }
/** A download or login that failed (core/vault.ts pullNow, flush): the vault's link state, while the system still says online. */
function failed(words = "Offline. Showing your saved copy.") { V.F.snap = { ...V.F.snap, syncError: words, confirmed: null }; V.F.subs.forEach((f: () => void) => f()); }
/** This device's network goes (core/vault.ts onOffline) or comes back (onOnline: the sync has not ended yet). */
function net(online: boolean) { V.F.snap = { ...V.F.snap, online }; V.F.subs.forEach((f: () => void) => f()); }
// The task API's store as src/taskapi.ts builds it (the parts the connector reads), over the same real selectors.
const no = () => Promise.reject(new Error("not used"));
const base = {
  state: () => (V.F.snap.status === "unlocked" && V.F.snap.role === "owner" ? "ok" : "locked"),
  todos: () => M.todos(V.F.snap), settings: () => M.settingsData(V.F.snap), remind: () => M.remindRec(V.F.snap),
  today: () => "2026-12-17", now: () => Date.now(), deviceTz: () => "UTC", red: () => false, version: () => "1.91",
  add: (t: never) => M.addTodo(t), setDone: (id: string, d: boolean) => M.setTodoDone(id, d),
  update: no, remove: no, saveSettings: no, saveRemind: no, newGroupId: () => "g1", setFocus: no, startSentry: no,
};
let onRead: (() => void) | null = null;   // runs once when the connector next reads the tasks
const env = M.widgetEnv({ ...base, todos: () => { const f = onRead; onRead = null; f?.(); return base.todos(); } });
let rid = 0;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (name: string, args: unknown, key = KEY1): Promise<{ status: number; body: any }> =>
  M.handleWidget({ via: "relay", auth: sha(key), body: JSON.stringify({ jsonrpc: "2.0", id: ++rid, method: "tools/call", params: { name, arguments: args } }) }, env);
const doc = (id: string) => V.F.snap.docs.get(id);
const tick = () => new Promise((r) => setTimeout(r, 20));
/** Holds the next save of this kind until released: an earlier action still in the queue. */
function holdNext(kind: string) {
  let release!: () => void, held = false;
  const gate = new Promise<void>((r) => { release = r; });
  V.F.hold = async (k: string) => { if (k === kind && !held) { held = true; await gate; } };
  return () => release();
}

let n = 0;
const tests: [string, () => Promise<void>][] = [];
const ok = (name: string, fn: () => Promise<void>) => tests.push([name, fn]);

ok("the real queues, nothing changed: mark done ticks and add to AI Inbox adds, with the marker in the same write", async () => {
  world();
  const list = await call("list_tasks", {});
  const a2 = list.body.result.structuredContent.tasks.find((t: { id: string }) => t.id === "a2");
  const done = await call("mark_done", { id: "a2", rev: a2.rev });
  assert.deepEqual(done.body.result.structuredContent, { id: "a2", done: true, already: false });
  assert.equal(doc("a2").data.done, true);
  const add = await call("add_to_inbox", { title: "Buy stamps", request_id: "req-lane-01" });
  const id = add.body.result.structuredContent.id;
  assert.equal(doc(id).data.aiInbox, true);
  assert.ok(String(doc(id).data.widgetReq).startsWith("req-lane-01:"), "the marker is in the task's own record");
  assert.equal((await call("add_to_inbox", { title: "Buy stamps", request_id: "req-lane-01" })).body.result.structuredContent.duplicate, true);
  assert.equal(M.todos(V.F.snap).filter((d: { data: { title: string } }) => d.data.title === "Buy stamps").length, 1);
});

for (const change of ["revoke", "scope", "optout", "move", "account"] as const) {
  ok(`mark done waits behind an earlier tick; ${change} meanwhile: never ticked, refused`, async () => {
    world();
    const a2 = (await call("list_tasks", {})).body.result.structuredContent.tasks.find((t: { id: string }) => t.id === "a2");
    const release = holdNext("todo");
    const earlier = M.setTodoDone("a1", true);   // the person's own tick, its save held
    await tick();
    const p = call("mark_done", { id: "a2", rev: a2.rev });   // queued behind it in the task queue
    await tick();
    if (change === "revoke") await M.revokeKeyNow("0000aaaa");
    else if (change === "scope") await M.setWidgetConfNow({ lists: ["work01"] });
    else if (change === "optout") await M.setWidgetConfNow({ markDone: false });
    else if (change === "move") await M.updateTodo("a2", { group: "errand1" });
    else V.F.snap = { ...V.F.snap, userId: ACC_B };   // another account open (its vault would not have this key at all)
    release();
    await earlier;
    const r = await p;
    assert.equal(doc("a2").data.done, false, "never ticked");
    assert.equal(doc("a1").data.done, true, "the earlier tick went through");
    if (change === "revoke") assert.equal(r.status, 401);
    else if (change === "move") assert.equal(r.body.result.structuredContent.error.code, "not_found");
    else assert.equal(r.status, 503);
  });
}
ok("mark done waits behind an earlier tick; the task renamed meanwhile (its rev changed): stale, never ticked", async () => {
  world();
  const a2 = (await call("list_tasks", {})).body.result.structuredContent.tasks.find((t: { id: string }) => t.id === "a2");
  const release = holdNext("todo");
  const earlier = M.setTodoDone("a1", true);
  await tick();
  const p = call("mark_done", { id: "a2", rev: a2.rev });
  await tick();
  await M.updateTodo("a2", { title: "Renamed on the phone" });
  release();
  await earlier;
  assert.equal((await p).body.result.structuredContent.error.code, "stale");
  assert.equal(doc("a2").data.done, false);
});

for (const change of ["revoke", "optout", "account", "duplicate"] as const) {
  ok(`add to AI Inbox waits behind an earlier add; ${change} meanwhile: no second write`, async () => {
    world();
    const release = holdNext("todo");
    const earlier = M.addTodo({ title: "The person's own task" });
    await tick();
    const p = call("add_to_inbox", { title: "From the widget", request_id: "req-lane-02" });
    await tick();
    if (change === "revoke") await M.revokeKeyNow("0000aaaa");
    else if (change === "optout") await M.setWidgetConfNow({ addInbox: false });
    else if (change === "account") V.F.snap = { ...V.F.snap, userId: ACC_B };
    // The same request id arrives meanwhile (an earlier try's task, synced in from the other Mac after its answer was lost):
    // the queued add must not make a second.
    else V.F.snap = { ...V.F.snap, docs: new Map(V.F.snap.docs).set("dup1", todo("dup1", 9, { title: "From the widget", aiInbox: true, ai: true, widgetReq: `req-lane-02:${sha("From the widget").slice(0, 16)}` })) };
    release();
    await earlier;
    const r = await p;
    const fromWidget = M.todos(V.F.snap).filter((d: { data: { title: string } }) => d.data.title === "From the widget");
    if (change === "duplicate") {
      assert.equal(fromWidget.length, 1, "one task, not two");
      assert.equal(r.body.result.structuredContent.duplicate, true);
    } else {
      assert.equal(fromWidget.length, 0, "nothing added");
      assert.equal(r.status, change === "revoke" ? 401 : 503);
    }
  });
}

ok("overlapping key, revoke, settings and ledger writes: each reads the settings as they are; a revoked key never comes back", async () => {
  world();
  const release = holdNext("settings");
  const writes = [
    M.addKeyNow("relay", sha(KEY2), KEY2.slice(-4), "0000bbbb"),   // held on its way
    M.revokeKeyNow("0000aaaa"),
    env.saveLedger((rows: unknown[]) => [...rows, { r: "req-lane-03", id: "x1", h: "0123456789abcdef", at: Date.now() }], ACC_A),
    M.setWidgetConfNow({ lists: ["main", "work01"], fields: ["title", "due"] }),
    env.saveLedger((rows: unknown[]) => [...rows, { r: "req-lane-04", id: "x2", h: "0123456789abcdef", at: Date.now() }], ACC_A),
  ];
  await tick();
  release();
  await Promise.all(writes);
  const c = M.widgetConfNow();
  assert.deepEqual(c.creds.map((k: { id: string }) => k.id), ["0000bbbb"], "the new key kept, the revoked one gone");
  assert.deepEqual(c.lists, ["main", "work01"]);
  assert.deepEqual(c.fields, ["title", "due"]);
  assert.deepEqual(env.ledger().map((x: { r: string }) => x.r), ["req-lane-03", "req-lane-04"], "both ledger rows, neither lost");
  assert.equal((await call("list_tasks", {}, KEY1)).status, 401, "the revoked key is refused");
  assert.equal((await call("list_tasks", {}, KEY2)).status, 200, "the new key works");
  // A later switch change (a copy of the settings from before the revoke would have carried KEY1 back): still gone.
  await M.setWidgetConfNow({ addInbox: false });
  assert.deepEqual(M.widgetConfNow().creds.map((k: { id: string }) => k.id), ["0000bbbb"]);
});

// ---------- round 1 review (8): offline fails closed, and back online needs the account confirmed again ----------
ok("round 1 (8): offline at admission: every call is the same 503 as locked, nothing read", async () => {
  world();
  net(false);
  let reads = 0; onRead = () => { reads++; };
  for (const [name, args] of [["list_tasks", {}], ["mark_done", { id: "a2", rev: "0123456789abcdef" }], ["add_to_inbox", { title: "Offline add", request_id: "req-off-01" }]] as const) {
    assert.deepEqual(await call(name, args), { status: 503, body: { error: "unavailable" } }, name);
  }
  assert.equal(reads, 0, "nothing was read");
  assert.equal(M.todos(V.F.snap).length, 3, "nothing was added");
  assert.equal(M.connectorAccount(), null);
});
for (const what of ["mark_done", "add_to_inbox"] as const) {
  ok(`round 1 (8): offline while ${what} waits in the queue: nothing written, 503`, async () => {
    world();
    const a2 = (await call("list_tasks", {})).body.result.structuredContent.tasks.find((t: { id: string }) => t.id === "a2");
    const release = holdNext("todo");
    const earlier = what === "mark_done" ? M.setTodoDone("a1", true) : M.addTodo({ title: "The person's own task" });   // held
    await tick();
    const p = what === "mark_done" ? call("mark_done", { id: "a2", rev: a2.rev }) : call("add_to_inbox", { title: "Queued offline", request_id: "req-off-02" });
    await tick();
    net(false);
    release();
    await earlier;
    assert.equal((await p).status, 503);
    assert.equal(doc("a2").data.done, false, "never ticked");
    assert.equal(M.todos(V.F.snap).filter((d: { data: { title: string } }) => d.data.title === "Queued offline").length, 0, "never added");
  });
}
ok("round 1 (8): offline while list_tasks reads: nothing handed out", async () => {
  world();
  onRead = () => net(false);
  assert.deepEqual(await call("list_tasks", {}), { status: 503, body: { error: "unavailable" } });
});
ok("round 1 (8): back online, the connector stays closed until a sync confirms the account; a failed sync keeps it closed", async () => {
  world();
  net(false); net(true);
  assert.equal((await call("list_tasks", {})).status, 503, "online again, not confirmed yet");
  failed();
  assert.equal((await call("list_tasks", {})).status, 503, "the sync failed");
  synced();
  assert.equal((await call("list_tasks", {})).status, 200, "confirmed: open again");
  // Locked and opened again (or another account): the same, a fresh confirmation first.
  V.F.snap = { ...V.F.snap, status: "locked", confirmed: null }; V.F.subs.forEach((f: () => void) => f());   // core/vault.ts lock() and unlock clear it
  V.F.snap = { ...V.F.snap, status: "unlocked", confirmed: null }; V.F.subs.forEach((f: () => void) => f());
  assert.equal((await call("list_tasks", {})).status, 503);
  synced();
  assert.equal((await call("list_tasks", {})).status, 200);
});

// ---------- round 2 review (8): the vault's own link state, not the system's network flag ----------
ok("round 2 (8): a failed download or sign in closes admission and the answer while the system says online; a confirming download reopens", async () => {
  world();
  assert.equal((await call("list_tasks", {})).status, 200);
  for (const words of ["Offline. Showing your saved copy.", "Signed out on the server. Lock and unlock to reconnect."]) {
    failed(words);
    assert.equal(V.F.snap.online, true, "the system still says online");
    assert.deepEqual(await call("list_tasks", {}), { status: 503, body: { error: "unavailable" } }, `admission: ${words}`);
    assert.deepEqual(M.widgetDoorState(), { type: "widget:state", relay: false, local: false, room: null }, "both ways in closed");
    V.F.snap = { ...V.F.snap, syncError: null }; V.F.subs.forEach((f: () => void) => f());   // the error line goes, no download yet
    assert.equal((await call("list_tasks", {})).status, 503, "still closed until a download confirms the account");
    synced();
    assert.equal((await call("list_tasks", {})).status, 200, "confirmed again");
  }
  // The failure lands while list_tasks reads: nothing handed out.
  onRead = () => failed();
  assert.deepEqual(await call("list_tasks", {}), { status: 503, body: { error: "unavailable" } }, "the answer boundary");
  synced();
  // ... and while a tick waits in the queue: never written.
  const a2 = (await call("list_tasks", {})).body.result.structuredContent.tasks.find((t: { id: string }) => t.id === "a2");
  const release = holdNext("todo");
  const earlier = M.setTodoDone("a1", true);
  await tick();
  const p = call("mark_done", { id: "a2", rev: a2.rev });
  await tick();
  failed();
  release(); await earlier;
  assert.equal((await p).status, 503); assert.equal(doc("a2").data.done, false);
});
ok("round 2 (8): an account kept only on this device has no server to confirm it: online and unlocked open it", async () => {
  world();
  V.F.snap = { ...V.F.snap, local: { since: "2026-12-01T00:00:00Z" }, confirmed: null, syncError: null }; V.F.subs.forEach((f: () => void) => f());
  assert.equal((await call("list_tasks", {})).status, 200);
  net(false);
  assert.equal((await call("list_tasks", {})).status, 503, "offline: closed");
  net(true);
  V.F.snap = { ...V.F.snap, local: null }; V.F.subs.forEach((f: () => void) => f());
});

// ---------- round 1 review (9): two devices' settings merged through the real settings merger, both orders ----------
const merger = (local: unknown, remote: unknown, base: unknown) => V.F.mergers.get("settings")(local, remote, base);
const conf = (x: Record<string, unknown>) => ({ ...SETTINGS, widgetConn: { on: true, relay: true, local: false, lists: ["main", "work01"], fields: ["title", "notes"], addInbox: true, markDone: true, room: ROOM, creds: [cred(KEY1, "0000aaaa"), cred(KEY2, "0000bbbb")], ...x } });
ok("round 1 (9): A revokes a key while B changes a field on its stale copy: merged either way, the key stays revoked", async () => {
  const base = conf({});
  // A's revoke, made through the real writer
  V.load([{ id: "set1", kind: "settings", ws: null, author: null, updatedAt: null, data: base }], LIVE);
  await M.revokeKeyNow("0000aaaa");
  const a = M.settingsData(V.F.snap);
  // B's change of fields on the copy from before the revoke, made through the real writer
  V.load([{ id: "set1", kind: "settings", ws: null, author: null, updatedAt: null, data: base }], LIVE);
  await M.setWidgetConfNow({ fields: ["title"] });
  const b = M.settingsData(V.F.snap);
  for (const [name, out] of [["B's copy merged onto A's", merger(b, a, base)], ["A's copy merged onto B's", merger(a, b, base)]] as const) {
    const c = M.cleanWidgetConf(out.widgetConn);
    assert.deepEqual(c.creds.map((k: { id: string }) => k.id), ["0000bbbb"], `${name}: the revoked key is gone`);
    assert.deepEqual(c.fields, ["title"], `${name}: B's field change kept`);
    assert.deepEqual(c.lists, ["main", "work01"]);
  }
});
ok("round 1 (9): a list or field taken off on one device is not brought back by the other's unrelated change", async () => {
  const base = conf({});
  const a = conf({ lists: ["main"], markDone: false });            // A: a list taken off, Mark done off
  const b = conf({ fields: ["title", "notes", "due"] });          // B: a field added on its stale copy
  for (const out of [merger(b, a, base), merger(a, b, base)]) {
    const c = M.cleanWidgetConf(out.widgetConn);
    assert.deepEqual(c.lists, ["main"], "the list stays off");
    assert.equal(c.markDone, false, "Mark done stays off");
    assert.deepEqual([...c.fields].sort(), ["due", "notes", "title"], "B's field added");
  }
});
ok("round 1 (9): a stale device reconnecting with the revoked key in its copy and no base: the tombstone holds", async () => {
  V.load([{ id: "set1", kind: "settings", ws: null, author: null, updatedAt: null, data: conf({}) }], LIVE);
  await M.revokeKeyNow("0000aaaa");
  const a = M.settingsData(V.F.snap);
  const stale = conf({ fields: ["title", "notes", "priority"] });   // weeks old, both keys in it
  for (const out of [merger(stale, a, undefined), merger(a, stale, undefined)]) {
    const c = M.cleanWidgetConf(out.widgetConn);
    assert.ok(!c.creds.some((k: { id: string }) => k.id === "0000aaaa"), "never back");
    assert.ok(c.revoked.some((x: { hash: string }) => x.hash === sha(KEY1)));
    assert.ok(!c.fields.includes("priority"), "no base: the narrower choice");
  }
  // And a later write from the stale copy itself (it adds the same key again): refused.
  V.load([{ id: "set1", kind: "settings", ws: null, author: null, updatedAt: null, data: a }], LIVE);
  await M.addKeyNow("relay", sha(KEY1), KEY1.slice(-4), "0000cccc");
  assert.ok(!M.widgetConfNow().creds.some((k: { hash: string }) => k.hash === sha(KEY1)));
});

ok("round 1 (9): revocations past the remembered limit: the oldest revoked key held by a stale device stays refused, both orders", async () => {
  // A's real history: the oldest key (made long ago) revoked first, then 70 more keys made and revoked, all through the real writers.
  const OLD = { id: "0000a0a0", via: "relay", hash: sha(KEY1), account: ACC_A, made: Date.parse("2026-12-01T00:00:00Z"), tail: KEY1.slice(-4) };
  const start = conf({ creds: [OLD] });
  V.load([{ id: "set1", kind: "settings", ws: null, author: null, updatedAt: null, data: start }], LIVE);
  env.account(); synced();
  await M.revokeKeyNow("0000a0a0");
  for (let i = 0; i < 70; i++) {
    const id = (0x10000000 + i).toString(16);
    await M.addKeyNow("relay", sha(`psw_fixture_history_${i}`), "hist", id);
    await M.revokeKeyNow(id);
  }
  const a = M.settingsData(V.F.snap), ac = M.cleanWidgetConf(a.widgetConn);
  assert.equal(ac.revoked.length, 64, "only the newest are remembered one by one");
  assert.ok(!ac.revoked.some((x: { hash: string }) => x.hash === sha(KEY1)), "the oldest one fell out of the list ...");
  assert.ok(ac.floor >= OLD.made, "... into the floor");
  // A device that made the old key itself (its base is the copy from before the key) and slept through all of it.
  const before = conf({ creds: [] }), stale = conf({ creds: [OLD], fields: ["title"] });
  for (const [name, out] of [["stale onto A", merger(stale, a, before)], ["A onto stale", merger(a, stale, before)],
    ["stale onto A, no base", merger(stale, a, undefined)], ["A onto stale, no base", merger(a, stale, undefined)]] as const) {
    const c = M.cleanWidgetConf(out.widgetConn);
    assert.ok(!c.creds.some((k: { hash: string }) => k.hash === sha(KEY1)), `${name}: never back`);
    assert.ok(c.floor >= OLD.made, `${name}: the floor holds`);
    V.load([{ id: "set1", kind: "settings", ws: null, author: null, updatedAt: null, data: out }], LIVE);
    assert.equal((await call("list_tasks", {}, KEY1)).status, 401, `${name}: the old key is refused`);
  }
  // Even the stale copy alone (before any merge) is refused once it carries the floor: a key made later still works.
  V.load([{ id: "set1", kind: "settings", ws: null, author: null, updatedAt: null, data: a }], LIVE);
  await M.addKeyNow("relay", sha(KEY2), KEY2.slice(-4), "0000beef");
  assert.equal((await call("list_tasks", {}, KEY2)).status, 200, "a key made after the floor works");
});

// ---------- round 2 review (9): revocations and floors joined on every path before any copy is chosen or removed ----------
const settingsRec = (id: string, data: Record<string, unknown>, at: string) => ({ id, kind: "settings", ws: null, author: null, updatedAt: at, data });
const revokedConf = () => conf({ creds: [cred(KEY2, "0000bbbb")], revoked: [{ hash: sha(KEY1), made: 1 }] });   // KEY1 revoked here
const staleConf = () => conf({ creds: [cred(KEY1, "0000aaaa"), cred(KEY2, "0000bbbb")], fields: ["title", "due"] });   // an older device's copy
ok("round 2 (9): two settings records (made apart): the newer whole copy never brings back a key the other revoked", async () => {
  for (const [older, newer] of [[revokedConf(), staleConf()], [staleConf(), revokedConf()]]) {
    V.load([settingsRec("set1", older, "2026-12-17T08:00:00Z"), settingsRec("set2", newer, "2026-12-17T08:30:00Z"), todo("a1", 0), todo("a2", 1)], LIVE);
    const c = M.widgetConfNow();
    assert.ok(!c.creds.some((k: { hash: string }) => k.hash === sha(KEY1)), "the revoked key stays out");
    assert.equal((await call("list_tasks", {}, KEY1)).status, 401);
    assert.equal((await call("list_tasks", {}, KEY2)).status, 200, "the key both keep works");
  }
  // Only the floor carries the revocation (history beyond the remembered list): the same.
  V.load([settingsRec("set1", conf({ creds: [cred(KEY2, "0000bbbb")], floor: 5 }), "2026-12-17T08:00:00Z"), settingsRec("set2", conf({ creds: [{ ...cred(KEY1, "0000aaaa"), made: 3 }, cred(KEY2, "0000bbbb")] }), "2026-12-17T08:30:00Z")], LIVE);
  assert.ok(!M.widgetConfNow().creds.some((k: { hash: string }) => k.hash === sha(KEY1)), "below the floor: out");
});
ok("round 2 (9): a settings save folds the other record's revocations in before removing it, and never removes one it has not folded", async () => {
  // set1 (kept: the lower id) is the stale copy; set2 carries the revocation.
  V.load([settingsRec("set1", staleConf(), "2026-12-17T08:30:00Z"), settingsRec("set2", revokedConf(), "2026-12-17T08:00:00Z"), todo("a1", 0), todo("a2", 1)], LIVE);
  await M.setWidgetConfNow({ addInbox: false });
  assert.equal(V.F.snap.docs.has("set2"), false, "folded, then removed");
  const kept = M.cleanWidgetConf(V.F.snap.docs.get("set1").data.widgetConn);
  assert.ok(kept.revoked.some((r: { hash: string }) => r.hash === sha(KEY1)), "the kept record carries the revocation");
  assert.ok(!kept.creds.some((k: { hash: string }) => k.hash === sha(KEY1)));
  assert.equal((await call("list_tasks", {}, KEY1)).status, 401);
  // A revocation lands on the other record while the save is on its way: that record is not removed.
  V.load([settingsRec("set1", staleConf(), "2026-12-17T08:30:00Z"), settingsRec("set2", conf({ creds: [cred(KEY1, "0000aaaa"), cred(KEY2, "0000bbbb")] }), "2026-12-17T08:00:00Z")], LIVE);
  const release = holdNext("settings");
  const p = M.setWidgetConfNow({ addInbox: false });
  await tick();
  V.F.snap = { ...V.F.snap, docs: new Map(V.F.snap.docs).set("set2", settingsRec("set2", conf({ creds: [cred(KEY1, "0000aaaa")], revoked: [{ hash: sha(KEY2), made: 1 }] }), "2026-12-17T08:45:00Z")) };
  release(); await p;
  // Round 3: not removed as it was checked; folded again in the same save, then removed only once the kept record carries it.
  const keptNow = M.cleanWidgetConf(V.F.snap.docs.get("set1").data.widgetConn);
  assert.ok(keptNow.revoked.some((r: { hash: string }) => r.hash === sha(KEY2)), "the kept record carries the late revocation");
  assert.equal(V.F.snap.docs.has("set2"), false, "removed only after that");
  assert.equal((await call("list_tasks", {}, KEY2)).status, 401, "and the key it revoked is refused");
});
ok("round 2 (9): the same record merged with no base and no list of changed settings: revocations joined, the narrower choices", async () => {
  // A page that just started (no list of its changes on this device) merging with no copy it was made on.
  (globalThis as { localStorage: Storage }).localStorage.removeItem("ps.settingsDirty");
  (globalThis as { localStorage: Storage }).localStorage.removeItem("ps.settingsBase");
  const F2 = await bundle(["export { settingsData } from ROOT/src/core/select.ts;", "export { cleanWidgetConf } from ROOT/src/core/widgetconn.ts;", "import ROOT/src/core/actions.ts;"]);
  const fresh = (local: unknown, remote: unknown) => F2.V.F.mergers.get("settings")(local, remote, undefined);
  const a = revokedConf(), b = staleConf();
  for (const out of [fresh(b, a), fresh(a, b)]) {
    const c = F2.cleanWidgetConf(out.widgetConn);
    assert.ok(!c.creds.some((k: { hash: string }) => k.hash === sha(KEY1)), "the revoked key stays out");
    assert.ok(c.revoked.some((r: { hash: string }) => r.hash === sha(KEY1)));
    assert.deepEqual(c.fields, ["title"], "the narrower fields");
  }
  // The newer record's put path (core/vault.ts putRecord) merges with the record's own copy as base: the same rule.
  const { mergeSettings } = await import("../src/core/cardsync.ts");
  const out = mergeSettings(b as never, a as never, new Set(["theme"]), b as never, true) as { widgetConn: unknown };
  assert.ok(!F2.cleanWidgetConf(out.widgetConn).creds.some((k: { hash: string }) => k.hash === sha(KEY1)), "this device did not change it: the server's copy, revocations joined");
});

// ---------- round 1 review (10): a key is registered only for the unlock that asked ----------
const SID_A = "11111111-1111-4111-8111-111111111111", SID_B = "22222222-2222-4222-8222-222222222222";
ok("round 1 (10): the mint request carries a nonce and the unlock; the answer is registered once, for that unlock only", async () => {
  world({ creds: [] });
  let sid: string | null = SID_A;
  const req = M.mintRequest("relay", sid);
  assert.match(req.nonce, /^[0-9a-f]{32}$/); assert.equal(req.sid, SID_A);
  assert.equal(M.mintRequest("relay", null), null, "locked: no request");
  const minted = { type: "widget:minted", via: "relay", hash: sha(KEY2), tail: KEY2.slice(-4), nonce: req.nonce, sid: req.sid };
  await M.acceptMinted({ ...minted, nonce: undefined }, () => sid);
  await M.acceptMinted({ ...minted, sid: SID_B }, () => sid);
  assert.equal(M.widgetConfNow().creds.length, 0, "no nonce, or another unlock's: refused");
  await M.acceptMinted(minted, () => sid);
  await M.acceptMinted({ ...minted, hash: sha(KEY1) }, () => sid);   // the same nonce again
  assert.deepEqual(M.widgetConfNow().creds.map((k: { hash: string; account: string }) => [k.hash, k.account]), [[sha(KEY2), ACC_A]], "once");
  sid = null;
  const late = M.mintRequest("local", SID_A);
  await M.acceptMinted({ ...minted, via: "local", nonce: late.nonce }, () => sid);
  assert.equal(M.widgetConfNow().creds.length, 1, "locked by the time the answer came: refused");
});
ok("round 1 (10): the account switches mid mint (the save waiting in the queue): the key goes to neither account", async () => {
  world({ creds: [] });
  let sid: string | null = SID_A;
  const req = M.mintRequest("relay", sid);
  const release = holdNext("settings");
  const earlier = M.setWidgetConfNow({ fields: ["title", "due"] });   // an earlier settings save, held
  await tick();
  const p = M.acceptMinted({ type: "widget:minted", via: "relay", hash: sha(KEY2), tail: "abcd", nonce: req.nonce, sid: req.sid }, () => sid);
  await tick();
  sid = SID_B; V.F.snap = { ...V.F.snap, userId: ACC_B };   // B is open now (a new unlock)
  release();
  await earlier.catch(() => {}); await p.catch(() => {});
  assert.ok(!M.widgetConfNow().creds.some((k: { hash: string }) => k.hash === sha(KEY2)), "not B's");
  V.F.snap = { ...V.F.snap, userId: ACC_A };
  assert.ok(!M.widgetConfNow().creds.some((k: { hash: string }) => k.hash === sha(KEY2)), "not A's either");
});

ok("round 2 (MEDIUM): a nonce answers once for the whole unlock, however many keys are made after it", async () => {
  world({ creds: [] });
  const sid = "33333333-3333-4333-8333-333333333333";
  const first = { type: "widget:minted", via: "relay", hash: sha("psw_fixture_first"), tail: "frst", nonce: M.mintRequest("relay", sid).nonce, sid };
  await M.acceptMinted(first, () => sid);
  for (let i = 0; i < 70; i++) {   // more answers than any short memory holds (older keys simply drop off the list of 6)
    await M.acceptMinted({ type: "widget:minted", via: "relay", hash: sha(`psw_fixture_more_${i}`), tail: "more", nonce: M.mintRequest("relay", sid).nonce, sid }, () => sid);
  }
  assert.ok(M.widgetConfNow().creds.some((k: { hash: string }) => k.hash === sha("psw_fixture_more_69")), "the answers were taken");
  await M.acceptMinted({ ...first, hash: sha("psw_fixture_replayed") }, () => sid);   // the first nonce again
  assert.ok(!M.widgetConfNow().creds.some((k: { hash: string }) => k.hash === sha("psw_fixture_replayed")), "refused");
});

// ---------- round 1 review (11): one request id gives the same task id on every Mac ----------
ok("round 1 (11): a retry on a second Mac before the first task synced writes the same task id; sync keeps one", async () => {
  world();
  const first = await call("add_to_inbox", { title: "Book the dentist", request_id: "req-two-macs" });
  const id = first.body.result.structuredContent.id;
  assert.equal(id, await M.inboxTaskId(ACC_A, "req-two-macs", async (x: string) => sha(x)), "the id comes from the account and the request id");
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  // The second Mac: the same account, neither the task nor the ledger synced yet.
  world();
  const again = await call("add_to_inbox", { title: "Book the dentist", request_id: "req-two-macs" });
  assert.equal(again.body.result.structuredContent.id, id, "the same record, so sync merges it into one task");
  assert.equal(V.F.opts.filter((o: { kind: string; id: string | null }) => o.kind === "todo" && o.id === id).length, 1);
  // Another account's same request id is another task.
  assert.notEqual(await M.inboxTaskId(ACC_B, "req-two-macs", async (x: string) => sha(x)), id);
  // The same request id with another title is still refused on the Mac that has it.
  const other = await call("add_to_inbox", { title: "Something else", request_id: "req-two-macs" });
  assert.equal(other.body.result.structuredContent.error.code, "conflict");
});

for (const [name, fn] of tests) { await fn(); n++; console.log("ok -", name); }
console.log(`widgetlanes: ${n} passed`);
process.exit(0);
