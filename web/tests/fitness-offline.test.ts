// Real vault, Fitness mutations and phone bridge. IndexedDB, the native port and Supabase are fictional.
// Run: node --experimental-strip-types tests/fitness-offline.test.ts
import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import * as C from "../src/core/crypto.ts";
import type { FitProgram, FitWorkout } from "../src/core/fitness.ts";
import { localDbName } from "../src/core/project.ts";

const root = new URL("..", import.meta.url).pathname;
const user = "fictional-gym-owner", pass = "fixture only does not open any account";
const project = { url: "https://abcdefghijklmnopqrst.supabase.co", key: "sb_publishable_fictional_gym_fixture", schema: "public" };
const at = "2026-01-01T00:00:00.000Z";
type Row = { id: string; ct: string; deleted: boolean; author_id: string | null; workspace_id: string | null; updated_at: string | null };
type InboxRow = { id: string; source: string; sealed: string; created_at: string };

async function bundle(mode: "gos" | "production") {
  const { outputFiles } = await build({ absWorkingDir: root, stdin: { resolveDir: root, contents: `
    export * as vault from "./src/core/vault";
    export { tabListsNow } from "./src/core/actions";
    export { closeDay, undoEndDay } from "./src/endday";
    export * as fit from "./src/fitness/store";
    export { fitSyncInfo } from "./src/fitness/sync";
    export { rest } from "./src/fitness/rest";
    export { fitPop } from "./src/fitness/pop";
    export { askFitness, takeFitTab } from "./src/fitness/fitask";
    export { startGos } from "./src/gos/bridge";
    export { gymScan } from "./src/gos/gymscan";
    export { savePhoneKeys } from "./src/core/phonekeys";
  ` }, bundle: true, format: "cjs", platform: "node", write: false, logLevel: "silent", jsx: "automatic",
    loader: { ".css": "empty", ".png": "empty", ".svg": "empty", ".webp": "empty", ".mp3": "empty", ".wav": "empty" },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({ MODE: mode, DEV: false, BASE_URL: "/client/", VITE_SUPABASE_URL: project.url, VITE_SUPABASE_KEY: project.key }),
      __MASTER_VERSION__: JSON.stringify({ name: "V1.80", build: "fixture" }),
      __MASTER_BUILD__: JSON.stringify({ flavour: null, core: null, profile: null, features: JSON.parse(readFileSync(new URL("../core-root/features.json", import.meta.url), "utf8")).features, own: null }),
      __MASTER_WHATSNEW__: '""', __WEB_SRC__: '""', __WEB_BUILT__: '""' },
    plugins: [{ name: "supabase-fixture", setup(b) {
      b.onResolve({ filter: /^@supabase\/supabase-js$/ }, () => ({ path: "supabase", namespace: "fixture" }));
      b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: "export const createClient = () => globalThis.fixtureServer;" }));
    } }],
  });
  return new vm.Script(outputFiles[0].text, { filename: `offline-fitness-${mode}.cjs` });
}

function database() {
  const stores = new Map<string, Map<string, unknown>>();
  const map = (name: string) => { if (!stores.has(name)) stores.set(name, new Map()); return stores.get(name)!; };
  return { map, open(name: string) {
    const m = map(name);
    const request = { onsuccess: () => {}, result: { close() {}, transaction() {
      const tx = { oncomplete: () => {}, objectStore: () => ({
        get(key: string) {
          const q = { onsuccess: () => {}, result: structuredClone(m.get(key)) };
          queueMicrotask(() => q.onsuccess());
          return q;
        },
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
async function until(check: () => boolean) {
  for (let i = 0; !check() && i < 100; i++) await wait(5);
  assert.ok(check(), "the fixture did not reach the expected state");
}
function gate() {
  let release!: () => void;
  const pending = new Promise<void>((done) => { release = done; });
  return { pending, release };
}

function fakeServer(net: { onLine: boolean }) {
  const rows = new Map<string, Row>();
  const inbox = new Map<string, InboxRow>();
  const writes: Row[][] = [];
  const calls: string[] = [];
  let probe: Promise<void> | undefined, write: Promise<void> | undefined, fetchRows: Promise<void> | undefined, inboxRead: Promise<void> | undefined;
  let loseAck = false, failSend = false, failRecords = false, externalWrites = 0, account = user, accountRows = rows;
  const call = (name: string) => { calls.push(name); assert.ok(net.onLine, `${name} while offline`); };
  const ok = (data: unknown) => ({ data, error: null });
  const read = (data: unknown, fail: boolean) => fail ? { data: null, error: new Error("Failed to fetch") } : ok(data);
  const sb = {
    auth: { onAuthStateChange() {}, async getSession() { return ok({ session: { user: { id: account } } }); }, async signOut() {} },
    channel() { return { on() { return this; }, subscribe() { return this; }, send() {} }; }, removeChannel() {},
    async rpc(name: string) {
      call(name);
      if (name === "vault_role") return ok("owner");
      assert.equal(name, "vault_probe");
      const revision = `${account}:${writes.length}:${externalWrites}`;
      await probe;
      return ok({ r: revision, rfp: revision, i: [...inbox.keys()].join(","), k: "empty" });
    },
    from(name: string) {
      if (name === "ps_devices") return { select: () => ({ eq: async (_field: string, id: string) => ok([{ id }]) }) };
      if (name === "user_keys") return { select: () => ({ eq: () => ({ maybeSingle: async () => ok(null) }) }) };
      if (name === "workspace_keys") return { select: () => ({ eq: async () => { call("workspace_keys"); return ok([]); } }) };
      if (name === "inbox") return {
        select: () => ({
          order: async () => { call("inbox list"); await inboxRead; return ok([...inbox.values()]); },
          in: async (_field: string, ids: string[]) => ok(ids.map((id) => inbox.get(id))),
        }),
        delete: () => ({ eq: async (_field: string, id: string) => { inbox.delete(id); return ok(null); } }),
      };
      assert.equal(name, "records");
      return {
        select() {
          return { order() { return this; }, range() { return this; }, gt() { return this; },
            in: async (_field: string, ids: string[]) => {
              call("records fetch");
              const result = read(ids.map((id) => accountRows.get(id)), failRecords);
              await fetchRows;
              return result;
            },
            then(done: (o: unknown) => void) {
              call("records stamps");
              done(read([...accountRows.values()], failRecords));
            },
          };
        },
        // Master 1.89 review 2 High 1 (core/vault.ts flush): a record the server has is replaced by a conditional update, only
        // while it still holds the copy the change was made on. The same write log, pauses and failures as the upsert.
        update(patch: { ct: string; deleted: boolean }) {
          const f: Record<string, string> = {};
          const q = { eq(k: string, v: string) { f[k] = v; return q; }, async select() {
            call("records upsert");
            if (failSend) { failSend = false; return { data: null, error: new Error("Failed to fetch") }; }
            const old = accountRows.get(f.id);
            if (!old || old.updated_at !== f.updated_at) return ok([]);
            const sent = [{ ...old, ...patch, updated_at: new Date(Math.max(Date.now(), Date.parse(old.updated_at ?? at) + 1)).toISOString() }];
            writes.push(sent);
            await write;
            for (const r of sent) accountRows.set(r.id, r);
            if (loseAck) { loseAck = false; net.onLine = false; return { data: null, error: new Error("Failed to fetch") }; }
            return ok(sent);
          } };
          return q;
        },
        upsert(body: Row[], opts: { onConflict: string }) {
          assert.equal(opts.onConflict, "id");
          return { async select() {
            call("records upsert");
            if (failSend) { failSend = false; return { data: null, error: new Error("Failed to fetch") }; }
            const target = accountRows;
            const sent = body.map((r) => ({ ...r, author_id: account,
              updated_at: new Date(Math.max(Date.now(), Date.parse(target.get(r.id)?.updated_at ?? at) + 1)).toISOString() }));
            writes.push(sent);
            await write;
            for (const r of sent) target.set(r.id, r);
            if (loseAck) { loseAck = false; net.onLine = false; return { data: null, error: new Error("Failed to fetch") }; }
            return ok(sent);
          } };
        },
      };
    },
  };
  return {
    sb, rows, inbox, writes, calls,
    pauseProbe: (p?: Promise<void>) => { probe = p; }, pauseWrite: (p: Promise<void>) => { write = p; },
    pauseFetch: (p?: Promise<void>) => { fetchRows = p; },
    pauseInbox: (p?: Promise<void>) => { inboxRead = p; },
    loseReply: () => { loseAck = true; }, failNextSend: () => { failSend = true; }, failReads: (v: boolean) => { failRecords = v; },
    remote: (r: Row) => { accountRows.set(r.id, r); externalWrites++; },
    switchAccount: (id: string, records: Map<string, Row>) => { account = id; accountRows = records; },
  };
}

function device(mode: "gos" | "production", code: vm.Script) {
  const idb = database();
  const values = new Map<string, string>();
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k) };
  const net = { onLine: false, userAgent: mode === "gos" ? "Android" : "iPhone", standalone: mode !== "gos" };
  const server = fakeServer(net);
  let stop = () => {};
  let clockOffset = 0;
  class FixtureDate extends Date { static now() { return Date.now() + clockOffset; } }
  let shellRest: Record<string, unknown> | null = null;
  function launch() {
    stop();
    const ev = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible", querySelector: () => null, querySelectorAll: () => [], documentElement: { classList: { add() {}, contains: () => false, toggle() {} }, dataset: {} } });
    const sent: Record<string, unknown>[] = [];
    const port = { onmessage: null as ((e: { data: string }) => void) | null, postMessage(data: string) {
      const m = JSON.parse(data);
      sent.push(m);
      if (m.type === "fitness:start") shellRest = { ...m, id: m.id, endsAt: Date.now() + m.sec * 1000, over: false, overAt: 0 };
      if (m.type === "fitness:add" && shellRest) shellRest.endsAt = Number(shellRest.endsAt) + m.sec * 1000;
      if (m.type === "fitness:skip" && shellRest) shellRest = { ...shellRest, over: true, overAt: Date.now() };
      if (m.type === "fitness:cancel") shellRest = null;
      if (["fitness:start", "fitness:add", "fitness:skip", "fitness:cancel", "fitness:get"].includes(m.type)) send({ type: "fitness", event: "state", rest: shellRest });
      if (m.type === "gymscan:read") send({ type: "gymscan", id: m.id, text: "Lat Pulldown", title: "Lat Pulldown", conf: 95 });
    } };
    const send = (m: object) => port.onmessage?.({ data: JSON.stringify(m) });
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const timeout = (f: () => void, ms: number) => { const t = setTimeout(f, ms); timers.add(t); return t.unref(); };
    const base = mode === "gos" ? "https://appassets.androidplatform.net/client/" : "https://example.test/todolist-mobile/";
    const module = { exports: {} };
    const context = vm.createContext({ module, exports: module.exports, require: createRequire(import.meta.url), console,
      URL, URLSearchParams, TextEncoder, TextDecoder, ArrayBuffer, Uint8Array, Event, EventTarget, structuredClone, crypto, atob, btoa, performance, Date: FixtureDate,
      navigator: net, indexedDB: idb, localStorage: storage, sessionStorage: storage, location: new URL(base), document: doc,
      ...(mode === "gos" ? { gosNative: port } : { __psMobile: true, __psProject: project }), fixtureServer: server.sb,
      setTimeout: timeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
      addEventListener: ev.addEventListener.bind(ev), removeEventListener: ev.removeEventListener.bind(ev), dispatchEvent: ev.dispatchEvent.bind(ev),
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      fetch: (url: unknown) => { throw new Error(`No external fetch: ${url}`); },
    });
    context.window = context;
    stop = () => timers.forEach(clearTimeout);
    code.runInContext(context);
    return { ...module.exports, ev, sent, send } as Record<string, any>;
  }
  return { idb, server, net, storage, launch, stop: () => stop(), jump: (ms: number) => { clockOffset += ms; } };
}

const plan: FitProgram = { name: "Fictional plan", createdAt: at, updatedAt: at, days: [{ id: "a", name: "Day 1", exercises: [
  { id: "pull", exId: null, name: "Fixture pulldown", sets: [{ kg: 25, reps: 8 }, { kg: 25, reps: 8 }], rest: 60 },
] }] };

for (const mode of ["gos", "production"] as const) {
  const device0 = device(mode, await bundle(mode));
  const { net, server, storage } = device0;
  const mobile = mode === "production";
  let page = device0.launch();
  assert.equal(await page.vault.restoreSession(), false);
  assert.equal(page.fit.fitnessNow().ready, false);
  await assert.rejects(page.vault.unlock(user, pass), /no saved copy yet/);

  const login = await C.loginEmail(user);
  const { authPassword, kek } = await C.deriveFromPassphrase(pass, user, undefined, true);
  const raw = C.b64url(new Uint8Array(await crypto.subtle.exportKey("raw", kek)));
  const vk = await C.newAesKey();
  const kp = await C.newInboxKeypair();
  const keys = { wrapped_vk: await C.wrapKey(kek, vk, C.aad.vk), public_key: kp.publicKey, wrapped_private_key: await C.encryptBytes(vk, kp.privatePkcs8, C.aad.priv) };
  const cachedProgram = { id: "plan", ct: await C.encryptJson(vk, { kind: "fprog", data: plan }, C.aad.record("plan", null)), workspace_id: null, author_id: user, deleted: false, updated_at: at };
  const disk = device0.idb.map(localDbName(page.vault.PROJECT));
  disk.set(`${login}:meta`, { login, userId: user, role: "owner", primary: true, red: false, keys, wsKeys: [], cursor: at, lastSync: at });
  disk.set(`${login}:rows`, { plan: cachedProgram });
  server.rows.set("plan", cachedProgram);
  const remember = { type: "remember", username: user, auth: authPassword, kek: raw };
  if (mobile) await page.savePhoneKeys(project.url, { u: user, a: authPassword, k: raw, d: "fixture-phone" });

  async function reopen() {
    page = device0.launch();
    if (mobile) assert.equal(await page.vault.restoreSession(), true);
    else { assert.equal(await page.vault.restoreSession(), false); page.startGos(); page.send(remember); }
    await until(() => page.vault.vaultStore.get().status === "unlocked");
  }
  await reopen();
  assert.equal(page.fit.fitnessNow().program.data.name, plan.name);
  page.fitPop.open();
  const id = await page.fit.startDay();
  const exercise = page.fit.fitnessNow().open.data.exercises[0];
  const first = exercise.sets[0].id;
  await page.fit.setPatch(id, exercise.id, first, { kg: 25, reps: 8, done: true });
  page.rest.start({ sec: 60, exercise: exercise.name, set: 1, of: 2, exId: exercise.id, setId: first });
  const firstDeadline = page.rest.now().endsAt;
  page.rest.add(15);
  assert.equal(page.rest.now().endsAt, firstDeadline + 15_000);
  await page.fit.setNote(id, exercise.id, first, "fixture note");
  await page.fit.setPatch(id, exercise.id, first, { kg: 27.5, reps: 9, rir: 2 });
  page.fitPop.min();
  if (mobile) {
    const expired = { ...page.rest.now(), endsAt: Date.now() - 1 };
    storage.setItem("fit.rest", JSON.stringify(expired));
  }
  await reopen();
  assert.equal(page.fitPop.get(), "min");
  page.fitPop.open();
  assert.equal(page.fit.fitnessNow().open.id, id);
  const restoredSet = page.fit.fitnessNow().open.data.exercises[0].sets[0];
  assert.deepEqual([restoredSet.done, restoredSet.kg, restoredSet.reps, restoredSet.rir, restoredSet.comment], [true, 27.5, 9, 2, "fixture note"]);
  page.rest.resume();
  if (mobile) await until(() => page.rest.now()?.over === true);
  else {
    assert.ok(page.sent.some((m: { type?: string }) => m.type === "fitness:get"));
    assert.equal(page.rest.now().setId, first);
    const scanned = await page.gymScan.read("data:image/png;base64,ZmljdGlvbmFs");
    assert.equal(scanned.title, "Lat Pulldown");
  }
  page.rest.skip();
  assert.equal(page.rest.now().over, true);
  page.rest.cancel();
  assert.equal(page.rest.now(), null);
  await page.fit.finishWorkout(id);
  assert.equal(page.fit.fitnessNow().open, null);
  assert.equal(await page.fit.continueWorkout(id), true);
  assert.equal(page.fit.fitnessNow().open.id, id);
  await page.fit.finishWorkout(id);
  assert.ok(page.fit.fitnessNow().workouts[0].data.endedAt);
  assert.deepEqual(server.calls, [], "airplane mode made no vault API calls");
  const pending = disk.get(`${login}:outbox`) as Record<string, Row>;
  assert.equal(page.fit.fitnessNow().workouts.length, 1);
  assert.ok(pending[id]);
  assert.doesNotMatch(JSON.stringify(pending), /fixture note|Fixture pulldown/);
  const saved = await C.decryptJson<{ kind: string; data: FitWorkout }>(vk, pending[id].ct, C.aad.record(id, null));
  assert.ok(saved.data.endedAt);
  await reopen();
  assert.equal(page.fit.fitnessNow().workouts[0].id, id);
  assert.equal(page.vault.vaultStore.get().docs.get(id).pending, true);

  // Reconnect, with another sync racing the preflight pull. No duplicate writes from either trigger.
  const pull = gate(), write = gate();
  server.pauseProbe(pull.pending); server.pauseWrite(write.pending);
  net.onLine = true;
  page.ev.dispatchEvent(new Event("online"));
  await until(() => server.calls.includes("vault_probe"));
  const other = page.vault.sync();
  await wait(5);
  pull.release();
  await until(() => server.writes.length > 0);
  await wait(5);
  write.release();
  await other;
  await until(() => page.vault.vaultStore.get().pendingCount === 0);
  assert.equal(server.writes.flat().filter((r) => r.id === id).length, 1);
  assert.equal(server.rows.get(id)?.ct, pending[id].ct);
  assert.deepEqual(Object.keys(disk.get(`${login}:outbox`) as object), []);

  // The server received a history edit but its reply was lost. A fresh launch reconciles the exact copy.
  net.onLine = false;
  page.ev.dispatchEvent(new Event("offline"));
  page.fitPop.close();
  page.askFitness("settings", { phone: true });
  assert.equal(page.fitPop.get(), "open");
  assert.equal(page.takeFitTab(), "settings");
  assert.equal(page.fitSyncInfo().online, false);
  await page.fit.setPatch(id, exercise.id, first, { kg: 30 });
  server.loseReply();
  net.onLine = true;
  await page.vault.sync();
  assert.equal(server.writes.length, 2);
  assert.equal(net.onLine, false);
  assert.ok((disk.get(`${login}:outbox`) as Record<string, Row>)[id], "the edit is still queued at shutdown");
  await reopen();
  assert.equal(page.vault.vaultStore.get().docs.get(id).pending, true);
  net.onLine = true;
  page.ev.dispatchEvent(new Event("online"));
  await until(() => page.vault.vaultStore.get().pendingCount === 0);
  assert.equal(server.writes.length, 2, "a committed edit is not resent because its response was lost");
  assert.equal(page.fit.fitnessNow().workouts[0].data.exercises[0].sets[0].kg, 30);

  net.onLine = false;
  await page.fit.discardWorkout(id);
  assert.equal(page.fit.fitnessNow().workouts.length, 0);
  server.loseReply();
  net.onLine = true;
  await page.vault.sync();
  assert.equal(server.rows.get(id)?.deleted, true);
  await reopen();
  assert.equal(page.fit.fitnessNow().workouts.length, 0);
  assert.equal(page.vault.vaultStore.get().pendingCount, 1);
  net.onLine = true;
  page.ev.dispatchEvent(new Event("online"));
  await until(() => page.vault.vaultStore.get().pendingCount === 0);
  assert.equal(server.writes.flat().filter((r) => r.id === id && r.deleted).length, 1);

  // The last sync succeeded. A wake that fails to list records must keep a stale edit queued.
  const todoId = "fictional-wake-task";
  const task = { title: "Fixture task", order: 1, type: "once", done: false, p1: false };
  const remoteTask = async (body: unknown, revision: number, id = todoId): Promise<Row> => ({
    id, author_id: user, workspace_id: null, deleted: false, updated_at: new Date(Date.now() + revision).toISOString(),
    ct: await C.encryptJson(vk, { kind: "todo", data: body }, C.aad.record(id, null)),
  });
  server.remote(await remoteTask(task, 100));
  await page.vault.sync();
  server.remote(await remoteTask({ ...task, p1: true }, 200));
  const wakeProbe = gate();
  server.failReads(true);
  server.pauseProbe(wakeProbe.pending);
  const startProbe = server.calls.filter((name) => name === "vault_probe").length;
  const wake = page.vault.sync();
  await until(() => server.calls.filter((name) => name === "vault_probe").length > startProbe);
  const writesBeforeWake = server.writes.length;
  await page.vault.put("todo", { ...task, title: "Edited on wake" }, { id: todoId, ws: null });
  const waitingFlush = page.vault.sync();
  wakeProbe.release();
  await Promise.all([wake, waitingFlush]);
  await page.vault.sync();
  assert.equal(server.writes.length, writesBeforeWake, "a prior success does not clear a failed wake or retry");
  assert.equal(page.vault.vaultStore.get().docs.get(todoId).pending, true);
  server.failReads(false);
  await page.vault.sync();
  assert.equal(server.writes.length, writesBeforeWake + 1);
  const landed = await C.decryptJson<{ data: unknown }>(vk, server.rows.get(todoId)!.ct, C.aad.record(todoId, null));
  // Master 1.89 syncmerge (core/fieldtimes.ts): a stored task also carries when its fields changed, its device and a check value.
  const { _t, _d, _h, ...fields } = landed.data as Record<string, unknown>;
  assert.deepEqual(fields, { ...task, title: "Edited on wake", p1: true });
  assert.deepEqual([Object.keys(_t as object), typeof _d, typeof _h], [["title"], "string", "string"]);

  // Reconciliation is also a prerequisite for replaying a write whose reply is missing.
  await page.vault.put("todo", { ...task, title: "ACK lost", p1: true }, { id: todoId, ws: null });
  server.loseReply();
  await page.vault.sync();
  const writesAfterLostReply = server.writes.length;
  assert.equal(net.onLine, false);
  server.failReads(true);
  net.onLine = true;
  await page.vault.sync();
  assert.equal(server.writes.length, writesAfterLostReply);
  assert.equal(page.vault.vaultStore.get().docs.get(todoId).pending, true);
  server.failReads(false);
  await page.vault.sync();
  assert.equal(server.writes.length, writesAfterLostReply, "a successful pull recognizes the exact ciphertext, without replay");
  assert.equal(page.vault.vaultStore.get().docs.get(todoId).pending, false);

  // A transient upsert loss keeps the first row in doubt. Its own sync then imports a sealed call summary.
  // The import must flush without waiting for the inbox phase it is running inside.
  const callId = "fixture-call-package";
  server.inbox.set(callId, { id: callId, source: "fireflies", created_at: at,
    sealed: await C.sealTo(kp.publicKey, { id: "fixture-call", title: "Fictional call", date: at }) });
  const note = await page.vault.put("note", { title: "Queued before the wake", body: "" }, { ws: null });
  server.failNextSend();
  let finished = false;
  const inboxSync = page.vault.sync().then(() => { finished = true; });
  await until(() => finished);
  await inboxSync;
  assert.ok(server.rows.has(note));
  assert.equal(page.vault.docs("meeting").length, 1);
  assert.equal(server.inbox.size, 0);

  const callsOf = (label: string) => server.calls.filter((call) => call === label).length;

  // End day must see a remotely unticked Priority 1 task even while an unrelated inbox request is blocked.
  const p1Id = "fictional-p1-reset-task";
  const openP1 = { ...task, p1: true, due: null };
  server.remote(await remoteTask({ ...openP1, done: true, doneAt: at }, 210, p1Id));
  await page.vault.sync();
  assert.equal(page.vault.doc(p1Id).data.done, true);
  server.remote(await remoteTask(openP1, 220, p1Id));
  server.inbox.set(callId, { id: callId, source: "fireflies", created_at: at,
    sealed: await C.sealTo(kp.publicKey, { id: "fixture-second-call", title: "Second fictional call", date: at }) });
  const recordsGate = gate(), inboxGate = gate();
  server.pauseFetch(recordsGate.pending);
  server.pauseInbox(inboxGate.pending);
  const recordsCount = callsOf("records fetch");
  const inboxCount = callsOf("inbox list");
  const waking = page.vault.sync();
  let visibleWhenFresh: boolean | undefined, closedWhileInboxHeld = false;
  try {
    await until(() => callsOf("records fetch") > recordsCount);
    assert.equal(page.vault.syncStale(), true);
    let waitingFresh: boolean | undefined;
    void page.vault.freshCopy().then((fresh: boolean) => { waitingFresh = fresh; });
    recordsGate.release();
    await until(() => callsOf("inbox list") > inboxCount);
    await until(() => waitingFresh !== undefined);
    assert.equal(waitingFresh, true, "a reader waiting during the record fetch is released before the inbox finishes");
    assert.equal(await page.vault.freshCopy(30_000, 100), true, "task readiness does not depend on an inbox reply");
    visibleWhenFresh = page.vault.doc(p1Id).data.done;
    const closing = page.closeDay({ via: "button" }).then((result: { ok: boolean }) => { closedWhileInboxHeld = result.ok; });
    await until(() => closedWhileInboxHeld);
    await closing;
    assert.equal(server.inbox.has(callId), true, "the inbox is still held when End day finishes");
  } finally {
    recordsGate.release();
    server.pauseFetch();
    inboxGate.release();
    await waking;
  }
  await page.vault.sync();
  const afterReset = await C.decryptJson<{ data: { done: boolean; p1: boolean; clearedAt?: string } }>(vk, server.rows.get(p1Id)!.ct, C.aad.record(p1Id, null));
  assert.equal(afterReset.data.clearedAt, undefined, "End day must never clear the remotely unticked P1");
  assert.equal(visibleWhenFresh, false, "freshCopy is true only after the unticked task is published");
  assert.equal(afterReset.data.done, false);
  assert.equal(afterReset.data.p1, true);
  assert.ok(page.tabListsNow().p1.some((doc: { id: string }) => doc.id === p1Id), "the task stays visible in Priority 1");

  // Master 1.89 syncmerge (core/fieldtimes.ts): the task's own fields, without the change times a stored task also carries.
  const serverTask = async (id: string) => { const { _t, _d, _h, ...fields } = (await C.decryptJson<{ data: { done: boolean; p1: boolean; clearedAt?: string | null; notes?: string; _t?: unknown; _d?: unknown; _h?: unknown } }>(
    vk, server.rows.get(id)!.ct, C.aad.record(id, null))).data; return fields; };
  const doneP1 = { ...openP1, done: true, doneAt: at };
  server.remote(await remoteTask(doneP1, 230, p1Id));
  await page.vault.sync();
  assert.equal(page.vault.doc(p1Id).data.done, true);
  server.remote(await remoteTask(openP1, 240, p1Id));
  const probesBeforeClose = callsOf("vault_probe");
  const closeAfterRecentSync = await page.closeDay({ key: null, via: "button" });
  assert.equal(closeAfterRecentSync.ok, true);
  assert.ok(callsOf("vault_probe") > probesBeforeClose, "End day asks the server even inside the freshness grace period");
  await page.vault.sync();
  assert.equal((await serverTask(p1Id)).clearedAt, undefined);

  // Use the real 15-second source timeout in one mode. The VM timers are unrefed, so the outer deadline keeps Node alive.
  if (!mobile) {
    server.remote(await remoteTask(doneP1, 250, p1Id));
    await page.vault.sync();
    server.remote(await remoteTask(openP1, 260, p1Id));
    const slowFetch = gate();
    server.pauseFetch(slowFetch.pending);
    const settingsBefore = page.vault.docs("settings").map((d: { data: unknown }) => d.data);
    const writesBefore = server.writes.length;
    let outer!: ReturnType<typeof setTimeout>;
    const deadline = new Promise<never>((_, reject) => { outer = setTimeout(() => reject(new Error("End day did not return after its source timeout")), 19_000); });
    try {
      const r = await Promise.race([page.closeDay({ id: "timed-out-close", key: null, via: "button" }), deadline]);
      assert.equal(r.ok, false);
      assert.match(r.msg, /still syncing/);
      assert.equal(page.vault.doc(p1Id).data.done, true, "the previous snapshot is still on screen");
      assert.equal(page.vault.doc(p1Id).data.clearedAt, undefined);
      await page.undoEndDay(r.id);
      assert.deepEqual(page.vault.docs("settings").map((d: { data: unknown }) => d.data), settingsBefore);
      assert.equal(server.writes.length, writesBefore, "the failed close has no task, day log, stamp or Undo write");
    } finally {
      clearTimeout(outer);
      slowFetch.release();
      server.pauseFetch();
    }
    await page.vault.sync();
    const retry = await page.closeDay({ id: "retry-close", key: null, via: "button" });
    assert.equal(retry.ok, true, retry.msg);
    assert.notEqual(retry.skipped, true, "a timed-out close leaves the same close retryable");
    await page.vault.sync();
    assert.equal((await serverTask(p1Id)).clearedAt, undefined);
    assert.ok(page.tabListsNow().p1.some((d: { id: string }) => d.id === p1Id));
  }

  const completedId = "fixture-legitimate-clear";
  server.remote(await remoteTask(doneP1, 270, p1Id));
  server.remote(await remoteTask(doneP1, 270, completedId));
  await page.vault.sync();
  net.onLine = false;
  server.remote(await remoteTask(openP1, 280, p1Id));
  server.remote(await remoteTask({ ...doneP1, notes: "Concurrent note" }, 280, completedId));
  const callsBeforeOffline = server.calls.length;
  const offlineClose = await page.closeDay({ id: "offline-close", key: null, via: "button" });
  assert.equal(offlineClose.ok, true);
  assert.ok(page.vault.doc(p1Id).data.clearedAt, "End day works immediately with the saved offline copy");
  assert.ok(page.vault.doc(completedId).data.clearedAt);
  assert.equal(server.calls.length, callsBeforeOffline);
  net.onLine = true;
  await page.vault.sync();
  assert.deepEqual(await serverTask(p1Id), openP1, "the stale offline clear cannot hide a remote reopen");
  assert.ok(page.tabListsNow().p1.some((d: { id: string }) => d.id === p1Id));
  assert.ok((await serverTask(completedId)).clearedAt, "the same completion can still be cleared");
  assert.equal((await serverTask(completedId)).notes, "Concurrent note");
  await page.undoEndDay(offlineClose.id);
  await page.vault.sync();
  assert.equal((await serverTask(completedId)).clearedAt, undefined, "the legitimate clear is undoable after sync");
  assert.equal((await serverTask(completedId)).notes, "Concurrent note");
  assert.deepEqual(await serverTask(p1Id), openP1);

  const oldFetch = gate(), newFetch = gate();
  server.remote(await remoteTask({ ...task, title: "Stuck reply" }, 300));
  server.pauseFetch(oldFetch.pending);
  let fetchCount = callsOf("records fetch");
  const oldPull = page.vault.sync();
  await until(() => callsOf("records fetch") > fetchCount);
  device0.jump(90_001);
  server.remote(await remoteTask({ ...task, title: "Replacement reply" }, 400));
  server.pauseFetch(newFetch.pending);
  fetchCount = callsOf("records fetch");
  const newPull = page.vault.sync();
  await until(() => callsOf("records fetch") > fetchCount);
  oldFetch.release();
  await oldPull;
  assert.equal(page.vault.syncStale(), true, "a stale pull cannot confirm records for its replacement");
  assert.equal(page.vault.vaultStore.get().syncing, true, "the replacement owns the running sync indicator");
  assert.notEqual(page.vault.doc(todoId).data.title, "Stuck reply");
  const probeCount = callsOf("vault_probe");
  const joined = page.vault.sync();
  await wait(5);
  assert.equal(callsOf("vault_probe"), probeCount, "the next sync still joins the active replacement");
  newFetch.release();
  await Promise.all([newPull, joined]);
  assert.equal(page.vault.doc(todoId).data.title, "Replacement reply");
  assert.equal(page.vault.syncStale(), false);
  server.pauseFetch();

  // Switch accounts while A has a record response in flight, then let A respond while B is pulling.
  const oldAccountFetch = gate(), newAccountFetch = gate();
  device0.jump(6 * 3_600_000 + 1);   // A's stale full scan would also try to prune B's cached rows
  server.remote(await remoteTask({ ...task, title: "Late A reply" }, 500));
  server.pauseFetch(oldAccountFetch.pending);
  fetchCount = callsOf("records fetch");
  const accountAPull = page.vault.sync();
  await until(() => callsOf("records fetch") > fetchCount);
  const accountB = "other-fictional-owner";
  const loginB = await C.loginEmail(accountB);
  const bDerive = await C.deriveFromPassphrase(pass, accountB);
  const bKey = await C.newAesKey();
  const bTask = { ...task, title: "Account B task" };
  const bRow: Row = { id: "b-task", author_id: accountB, updated_at: at, workspace_id: null, deleted: false,
    ct: await C.encryptJson(bKey, { kind: "todo", data: bTask }, C.aad.record("b-task", null)) };
  const bRemote: Row = { ...bRow, updated_at: "2026-01-02T00:00:00.000Z",
    ct: await C.encryptJson(bKey, { kind: "todo", data: { ...bTask, p1: true } }, C.aad.record("b-task", null)) };
  const cachedB = { login: loginB, userId: accountB, role: "owner", red: false, primary: false, keys: { wrapped_vk: await C.wrapKey(bDerive.kek, bKey, C.aad.vk) }, wsKeys: [], cursor: at, lastSync: at };
  disk.set(`${loginB}:meta`, cachedB);
  disk.set(`${loginB}:rows`, { "b-task": bRow });
  server.switchAccount(accountB, new Map([[bRemote.id, bRemote]]));
  net.onLine = false;
  await page.vault.unlock(accountB, "", bDerive);
  server.pauseFetch(newAccountFetch.pending);
  net.onLine = true;
  fetchCount = callsOf("records fetch");
  const accountBPull = page.vault.sync();
  await until(() => callsOf("records fetch") > fetchCount);
  oldAccountFetch.release();
  await accountAPull;
  assert.equal(page.vault.vaultStore.get().userId, accountB);
  assert.equal(page.vault.vaultStore.get().syncing, true);
  assert.equal(page.vault.doc(todoId), undefined);
  assert.equal(page.vault.doc("b-task").data.title, bTask.title);
  assert.deepEqual(disk.get(`${loginB}:rows`), { "b-task": bRow });
  assert.deepEqual(disk.get(`${loginB}:meta`), cachedB);
  newAccountFetch.release();
  await accountBPull;
  assert.equal(page.vault.doc("b-task").data.p1, true);
  assert.deepEqual(disk.get(`${loginB}:rows`), { "b-task": bRemote });
  assert.equal((disk.get(`${loginB}:meta`) as { cursor: string }).cursor, bRemote.updated_at);
  assert.equal(page.vault.syncStale(), false);

  net.onLine = false;
  // Forget the original fixture account using its own cached credentials.
  await page.vault.unlock(user, "", { authPassword, kek });
  await page.vault.signOutAndForget();
  page = device0.launch();
  assert.equal(await page.vault.restoreSession(), false);
  assert.equal(page.fit.fitnessNow().ready, false);
  await assert.rejects(page.vault.unlock(user, pass), /no saved copy yet/);
  device0.stop();
  console.log(`ok - ${mobile ? "iPhone Home Screen" : "Master GOS bridge"}: offline Fitness, End day freshness and offline merge, stale pull and account switch`);
}
