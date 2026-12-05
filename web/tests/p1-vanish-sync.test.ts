// Run: node --experimental-strip-types tests/p1-vanish-sync.test.ts
// P1 vanish (4 Dec 2026, the developer and Jan: "my priority one tasks seem to be disappearing ... they kind of just disappear").
// FICTIONAL tasks only, no network, no real vault, no browser.
//
// The cause: core/vault.ts flush() asked the server first only through
//   if (mergeable() && Date.now() - lastPull > 3000 && ...) await pull();
// and pull() returned at once while another pull ran, with lastPull set when a pull STARTS. So while the first download after a
// device opens or wakes was still running, a change made on the old copy it opened with (local first) went up unmerged and the
// server kept that device's whole old copy. The changes that fire right then: the Reset of End day (in 1.80 the countdown's Yes
// from the phone's notification is a real Reset), the automatic Reset, and the P1 clock stamps. A task made Priority 1 on the
// Mac went back to a plain one for tomorrow on every device, and a P1 unticked on the Mac came back ticked and cleared.
//
// The model copies put(), mergeInto(), pullRecords(), pull() and flush() of core/vault.ts with the real helpers from
// core/keepedits.ts (askServerFirst and copyStale are the fix) and the real Reset planner. Every case runs on the 1.80 gate
// first (the loss reproduced), then on the fixed one. The last cases check that core/vault.ts and the writers have the fix.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const K = await import("../src/core/keepedits.ts");
const R = await import("../src/core/resetplan.ts");

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Row = { id: string; ct: string; deleted: boolean; updated_at: string | null; sent?: string[]; past?: string[] };
type Doc = { id: string; ws: null; kind: string; data: any; author: string; updatedAt: string | null; pending?: boolean };

// ---------- the server (Postgres now() on every write, upsert with no version check) ----------
function server() {
  let clock = 1, n = 0;
  const rows = new Map<string, Row>();
  const stamp = () => `2026-12-04T09:00:${String(clock++).padStart(2, "0")}.000000+00:00`;
  const seal = (kind: string, data: unknown) => JSON.stringify({ n: n++, kind, data });
  const commit = (r: Row): Row => { const s = { id: r.id, ct: r.ct, deleted: r.deleted, updated_at: stamp() }; rows.set(r.id, s); return s; };
  const open = (id: string) => { const s = rows.get(id)!; return s.deleted ? null : JSON.parse(s.ct).data; };
  return { rows, seal, commit, open, write: (id: string, kind: string, data: unknown) => commit({ id, ct: seal(kind, data), deleted: false, updated_at: null }) };
}
type Server = ReturnType<typeof server>;

// ---------- one device (the phone): core/vault.ts, the lines named on each step ----------
function device(sv: Server, fixed: boolean, lat = { stamps: 40, fetch: 10, upsert: 5 }) {
  let readyAt: number | null = null, pullRun: Promise<void> = Promise.resolve();
  let rows = new Map<string, Row>(), outbox = new Map<string, Row>(), docs = new Map<string, Doc>();
  const lane = new K.IdLane(), writes = new K.WriteWatch();
  let pulling = false, lastPull = 0, flushing = false;
  const decryptRow = async (r: Row): Promise<Doc | null> => {
    await wait(0);
    if (r.deleted) return null;
    const p = JSON.parse(r.ct);
    return { id: r.id, ws: null, kind: p.kind, data: p.data, author: "me", updatedAt: r.updated_at };
  };
  const encrypt = async (kind: string, data: unknown) => { await wait(1); return sv.seal(kind, data); };
  // core/vault.ts 86-92 mergeable(): a todo with a server copy always checks first
  const mergeable = () => [...outbox.entries()].some(([id, r]) => { const k = docs.get(id)?.kind; return !!k && !r.deleted && r.updated_at !== null && K.checksFirst(k); });

  /** The copy on this device (IndexedDB) as it was when it last synced: what local first shows at open. */
  function load() { rows = new Map([...sv.rows].map(([k, r]) => [k, { ...r }])); rebuildNow(); }
  function rebuildNow() {
    const out = new Map<string, Doc>();
    for (const r of rows.values()) { const p = outbox.get(r.id) ?? r; if (!p.deleted) { const x = JSON.parse(p.ct); out.set(r.id, { id: r.id, ws: null, kind: x.kind, data: x.data, author: "me", updatedAt: p.updated_at, pending: outbox.has(r.id) }); } }
    docs = out;
  }

  // core/vault.ts putRecord 1364-1401
  async function put(kind: string, id: string, data: any) {
    const existing = docs.get(id), base = existing?.updatedAt ?? null;
    docs = new Map(docs);
    const shown: Doc = { id, ws: null, kind, data, author: "me", updatedAt: base, pending: true };
    docs.set(id, shown);
    writes.begin(id);
    try {
      await lane.run(id, async () => {
        let out: unknown = data, made = base;
        const prev = outbox.get(id), row = rows.get(id);
        const newer = (r: Row | undefined) => !!r && !r.deleted && r.updated_at !== null && (base === null || r.updated_at > base);
        const other = prev ? (newer(prev) ? prev : undefined) : newer(row) ? row : undefined;
        if (existing && other && K.checksFirst(kind)) {
          const o = await decryptRow(other);
          if (o && o.kind === kind) { out = K.mergeStale(existing.data, data, o.data); made = other.updated_at; }
        }
        const ct = await encrypt(kind, out);
        outbox.set(id, { id, ct, deleted: false, updated_at: made, ...K.carrySent(outbox.get(id)) });
      });
    } finally { writes.end(id); }
    void flushSoon();
  }
  let flushes: Promise<void>[] = [];
  function flushSoon() { const p = flush(); flushes.push(p); return p; }   // scheduleFlush (400 ms in the app; at once here)

  // core/vault.ts mergeInto 1781-1826 (kinds with no merger: todo)
  async function mergeInto(remote: Row, base?: Row) {
    await lane.run(remote.id, async () => {
      const mine = outbox.get(remote.id);
      if (!mine || mine.deleted || mine.ct === remote.ct) return;
      const inDoubt = [...(mine.sent ?? [])];
      const own = inDoubt.includes(remote.ct) || !!mine.past?.includes(remote.ct);
      const a = await decryptRow(mine);
      if (!a) return;
      if (own) { if (outbox.get(remote.id) === mine) outbox.set(a.id, { ...mine, updated_at: remote.updated_at, ...K.sentAfterOwn(mine, remote.ct) }); return; }
      const b = await decryptRow(remote);
      if (!b || a.kind !== b.kind) return;
      if (!K.checksFirst(a.kind) || !base || base.deleted) return;
      const o = await decryptRow(base);
      if (!o || o.kind !== a.kind) return;
      const sent: unknown[] = [], seen: string[] = [];
      for (const ct of inDoubt) { const x = await decryptRow({ ...mine, ct }); if (x && x.kind === a.kind) { sent.push(x.data); if (K.landedIn(o.data, x.data, b.data)) seen.push(ct); } }
      const data = K.mergeStale(sent.length ? K.inDoubtBase(o.data, sent, b.data) : o.data, a.data, b.data);
      const ct = await encrypt(a.kind, data);
      if (outbox.get(remote.id) !== mine) return;
      outbox.set(a.id, { ...mine, ct, updated_at: remote.updated_at, ...K.sentAfterMerge(mine, seen) });
    });
  }

  // core/vault.ts pullRecords 1737-1770 (full: the first pull after unlock, lastResync = 0)
  async function pullRecords() {
    await wait(lat.stamps);   // listStamps(null): every id and time, 1000 a page
    const stamps = [...sv.rows.values()].map((s) => ({ id: s.id, updated_at: s.updated_at, deleted: s.deleted }));
    const want = stamps.filter((s) => { const o = rows.get(s.id); return !o || o.updated_at !== s.updated_at || o.deleted !== s.deleted; }).map((s) => s.id);
    if (!want.length) return false;
    await wait(lat.fetch);    // select ... in(want): the rows as the server has them NOW
    const data = want.map((id) => ({ ...sv.rows.get(id)! }));
    for (const r of data) {
      const old = rows.get(r.id);
      rows.set(r.id, r);
      const mine = outbox.get(r.id), kind = docs.get(r.id)?.kind;
      if (mine && K.staleEditGone(kind, false, { deleted: mine.deleted, base: mine.updated_at }, r)) outbox.delete(r.id);
      if ((outbox.has(r.id) || !lane.idle(r.id)) && !r.deleted && (!old || old.ct !== r.ct)) await mergeInto(r, old);
    }
    return true;
  }
  // core/vault.ts pull: 1.80 returned at once while one ran; fixed, it hands back the running one and marks when records came in
  async function pullOnce() {
    pulling = true; readyAt = null;
    lastPull = Date.now();      // set when the pull STARTS
    try { const ch = await pullRecords(); readyAt = Date.now(); if (ch) rebuildNow(); } finally { pulling = false; }
  }
  function pull(): Promise<void> {
    if (pulling) return fixed ? pullRun : Promise.resolve();
    pullRun = pullOnce();
    return pullRun;
  }
  const stale = () => K.copyStale({ readyAt });
  // core/vault.ts flush 1473-1530
  async function flush() {
    if (!outbox.size || flushing) return;
    if (!fixed) { if (mergeable() && Date.now() - lastPull > 3000) await pull(); }   // 1.80: the gap
    else if (mergeable()) {
      if (K.askServerFirst({ running: pulling, readyAt }, Date.now())) await pull();
      if (stale()) { await wait(5); return flushSoon(); }   // flushWhenFresh: tried again, never sent blind
    }
    if (!outbox.size) return;
    flushing = true;
    try {
      const batch = [...outbox.values()];
      for (const r of batch) if (outbox.get(r.id) === r) K.markSent(r);
      await wait(lat.upsert);
      const answers = batch.map((r) => ({ ...sv.commit(r), ct: r.ct }));   // upsert onConflict id: whole copy, no version check
      for (const r of answers) {
        const sent = outbox.get(r.id);
        if (sent && sent.ct === r.ct) outbox.delete(r.id);
        else if (sent) K.settleSent(sent, r.ct);
        rows.set(r.id, { id: r.id, ct: r.ct, deleted: r.deleted, updated_at: r.updated_at });
      }
    } finally { flushing = false; }
    if (outbox.size) await flushSoon();
  }
  /** runSync at open or wake (vault.ts 2190-2195): flush, then pull. Not awaited by the page. */
  function wake() { const p = (async () => { await flush(); await pull(); })(); return p; }
  async function settle() { for (let i = 0; i < 5; i++) { await Promise.all(flushes); flushes = []; await wait(lat.stamps + lat.fetch + 20); } await pull(); await Promise.all(flushes); }
  /** core/vault.ts freshCopy before a Reset (fixed only), and syncStale for the automatic writers. */
  const fresh = async () => { if (fixed && (readyAt === null || Date.now() - readyAt > 30_000)) await pull(); };
  return { load, put, wake, pull, settle, fresh, stale: () => fixed && stale(), doc: (id: string) => docs.get(id), setOld: () => { lastPull = 0; readyAt = Date.now() - 60_000; } };
}

// ---------- the fictional list ----------
const DAY = "2026-12-04", TOMORROW = "2026-12-05";
const fern = () => ({ title: "Repot the fictional ferns", type: "once", done: false, p1: false, due: TOMORROW, order: 4, createdAt: "2026-12-01T08:00:00.000Z",
  subtasks: [{ id: "f1", title: "Buy soil", done: true, doneAt: "2026-12-03T15:00:00.000Z" }, { id: "f2", title: "Find the pots", done: false }] });
const kettle = () => ({ title: "Descale the imaginary kettle", type: "once", done: true, doneAt: "2026-12-03T11:00:00.000Z", p1: true, due: DAY, order: 1, createdAt: "2026-12-01T08:00:00.000Z" });
const lamp = () => ({ title: "Fix the pretend desk lamp", type: "once", done: false, p1: true, due: DAY, order: 1, createdAt: "2026-12-01T08:00:00.000Z" });
/** The Reset (core/actions.ts resetTodosNow): the real plan, each put on the copy on screen now (core/resetsave.ts). */
async function resetOn(ph: ReturnType<typeof device>, ids: string[]) {
  await ph.fresh();   // core/actions.ts resetTodos: await freshCopy() (fixed)
  const list = ids.map((id) => ph.doc(id)!).filter(Boolean) as any[];
  const plan = R.planReset(list, { at: `${DAY}T20:00:00.000Z`, tz: "UTC", atMin: 0 });
  for (const p of plan.puts) await ph.put("todo", p.id, p.data);
  return plan.puts.map((p) => p.id);
}

const tests: [string, () => Promise<void>][] = [];
const ok = (name: string, fn: () => Promise<void>) => tests.push([name, fn]);

/** 1. The Mac made a task Priority 1 for today; the phone's Reset (End day Yes) runs on its old copy while its pull runs. */
async function caseP1(fixed: boolean) {
  const sv = server();
  sv.write("t", "todo", fern());
  const ph = device(sv, fixed); ph.load();                  // phone last synced here, then slept
  sv.write("t", "todo", { ...fern(), p1: true, due: DAY, order: 0 });   // Mac: the developer makes it Priority 1, due today
  const syncing = ph.wake();                                // phone opens (or the End day notification's Yes wakes it)
  await wait(2);                                            // the full pull is still listing ids
  await resetOn(ph, ["t"]);
  await syncing; await ph.settle();
  return { server: sv.open("t"), phone: ph.doc("t")!.data };
}
/** 2. The Mac unticked a P1 (ticked by mistake); the phone's Reset clears its old ticked copy. */
async function caseUntick(fixed: boolean) {
  const sv = server();
  sv.write("k", "todo", kettle());
  const ph = device(sv, fixed); ph.load();
  sv.write("k", "todo", { ...kettle(), done: false, doneAt: null });
  const syncing = ph.wake();
  await wait(2);
  await resetOn(ph, ["k"]);
  await syncing; await ph.settle();
  return sv.open("k");
}
/** 3. An automatic P1 clock stamp (squad/p1engine.ts reconcile) on the phone's old copy right after it opens. */
async function caseStamp(fixed: boolean) {
  const sv = server();
  sv.write("l", "todo", lamp());
  const ph = device(sv, fixed); ph.load();
  sv.write("l", "todo", { ...lamp(), done: true, doneAt: `${DAY}T10:00:00.000Z`, p1At: `${DAY}T07:00:00.000Z` });   // Mac: done
  const syncing = ph.wake();
  await wait(2);
  if (!ph.stale()) { const d = ph.doc("l")!; await ph.put("todo", "l", { ...d.data, p1At: `${DAY}T10:30:00.000Z` }); }   // syncStale() guard (fixed)
  await syncing; await ph.settle();
  return sv.open("l");
}

ok("1.80 reproduced: a Reset on the phone's old copy during its first pull puts the Mac's Priority 1 back to a plain task for tomorrow", async () => {
  const r = await caseP1(false);
  assert.equal(r.server.p1, false); assert.equal(r.server.due, TOMORROW); assert.equal(r.phone.p1, false);
});
ok("fixed: the same Reset waits for the server's copy; the task stays Priority 1, due today, and the Reset's own change lands", async () => {
  const r = await caseP1(true);
  assert.equal(r.server.p1, true); assert.equal(r.server.due, DAY); assert.equal(r.server.order, 0);
  assert.deepEqual(r.server.subtasks.map((x: any) => x.id), ["f2"], "the done mini task is still cleared by the Reset");
  assert.equal(r.phone.p1, true, "the phone shows it at Priority 1 too");
});
ok("1.80 reproduced: a P1 the Mac unticked comes back ticked and cleared (gone from every list) after the phone's Reset", async () => {
  const s = await caseUntick(false);
  assert.equal(s.done, true); assert.ok(s.clearedAt);
});
ok("fixed: the unticked P1 stays open and on the list", async () => {
  const s = await caseUntick(true);
  assert.equal(s.done, false); assert.ok(!s.clearedAt); assert.equal(s.p1, true);
});
ok("1.80 reproduced: a P1 clock stamp on the old copy at open reopens a P1 the Mac finished", async () => {
  assert.equal((await caseStamp(false)).done, false);
});
ok("fixed: the finished P1 stays finished", async () => {
  assert.equal((await caseStamp(true)).done, true);
});
ok("control: with no download running and an old one done, a change asks the server first on both gates", async () => {
  for (const fixed of [false, true]) {
    const sv = server();
    sv.write("t", "todo", fern());
    const ph = device(sv, fixed); ph.load(); ph.setOld();
    sv.write("t", "todo", { ...fern(), p1: true, due: DAY, order: 0 });
    await resetOn(ph, ["t"]); await ph.settle();
    assert.equal(sv.open("t").p1, true, `fixed=${fixed}`);
  }
});

// ---------- the gate rules (core/keepedits.ts) ----------
ok("askServerFirst and copyStale: wait for a download that has not brought the records in; send once it has, or within 3 s of one", async () => {
  const t = 1_000_000;
  const pending = { running: true, readyAt: null };
  const failed = { running: false, readyAt: null };
  assert.equal(K.askServerFirst(null, t), true, "nothing since the vault opened");
  assert.equal(K.askServerFirst(pending, t + 10), true, "the latest download is still checking records");
  assert.equal(K.askServerFirst(failed, t + 10), true, "the latest download failed to check records");
  assert.equal(K.askServerFirst({ running: true, readyAt: t + 5 }, t + 10), false, "its records are in (its own inbox step may send)");
  assert.equal(K.askServerFirst({ running: false, readyAt: t }, t + 2000), false, "fresh");
  assert.equal(K.askServerFirst({ running: false, readyAt: t }, t + 4000), true, "older than 3 s");
  assert.equal(K.copyStale(null), true);
  assert.equal(K.copyStale(pending), true);
  assert.equal(K.copyStale(failed), true);
  assert.equal(K.copyStale({ readyAt: t }), false);
});

// ---------- the app has the fix ----------
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
ok("core/vault.ts: the flush gate asks through askServerFirst, holds a stale copy, and pull hands back the running download", async () => {
  const v = read("src/core/vault.ts");
  assert.ok(!v.includes("Date.now() - lastPull > 3000"), "the old gate is gone");
  const flush = v.slice(v.indexOf("async function flush()"), v.indexOf("// Local first: what the server would do"));
  assert.match(flush, /inDoubt \|\| \(mergeFirst && askServerFirst\(accountPull\(\), now\)\)[^]*await requested\.beforeInbox;/);
  assert.match(flush, /needsPull && copyStale\(requested\)[^]*flushWhenFresh\(\);\s*return;/);
  assert.ok(flush.indexOf("flushAccount = owner") < flush.indexOf("const requested = needsPull ? pull()"), "claim the flush before waiting for the pull");
  assert.ok(v.includes("if (!refresh && active?.running && !pullStuck(active)) return active;"), "ordinary requests join the running download");
  const body = v.slice(v.indexOf("async function pullNow("), v.indexOf("// Sealed import packages"));
  assert.match(body, /await pullRecords\(full, account, current\)[^]*run\.readyAt = Date\.now\(\);[^]*await rebuildDocs\(current\);[^]*run\.snapshotReady = true;[^]*await pullInbox\(current\)/);
  assert.match(v, /export function lock\(\)[\s\S]{0,1200}latestPull = null;/, "lock starts the next vault stale");
});
ok("the writers wait: resetTodos asks freshCopy, maybeAutoReset, tidy, the P1 stamps skip a stale copy", async () => {
  const a = read("src/core/actions.ts");
  assert.match(a, /await beforeReset;[^]*const fresh = await freshCopy\(0\);\s*checkResetAccount\(account\);\s*if \(navigator\.onLine && \(!fresh \|\| syncStale\(\)\)\)[^]*return resetTodosNow\(opts, account\);/, "Reset checks a new snapshot before deciding on tasks");
  assert.ok(/autoResetting\) return;\s*if \(syncStale\(\)\) return;/.test(a), "automatic Reset");
  assert.ok(/async function tidyNow\(\) \{\s*if \(syncStale\(\)\) return;/.test(a), "Dimension X tidy");
  assert.ok(read("src/squad/p1engine.ts").includes("if (!owner() || syncStale()) return;"), "squad P1 clock");
  assert.ok(read("src/duewatch.ts").includes("if (syncStale()) return;"), "own P1 clock");
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${(e as Error).message}`); }
}
console.log(failed ? `${failed} failed` : `all ${tests.length} passed`);
process.exit(failed ? 1 : 0);
