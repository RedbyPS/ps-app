// Run: node --experimental-strip-types tests/phonetaps.test.ts
// Master 1.89 taps189: a tap on a phone notification action is never lost and never lands in the wrong account. The page side:
// the REAL tap engine (src/core/phonetaps.ts), the REAL kinds (src/phonetaps.ts: gymwatch, daycount, remwatch, mailcards,
// squad/chatengine) and the REAL task and settings writers (core/actions.ts), bundled with esbuild in the phone's mode;
// only the vault's storage is an in memory stand in (tests/fakevault-bundle.ts: no keys, no network). The shell side (on
// disk first, the durable write, process death on both sides of the acknowledgement, the owner in each action) is ps-gos
// TapBoxTest and TapTraceTest. 1.88 built this and took it back (Gate 2, Astra r5 findings 3, 4, 5); these fail on the
// 1.89 base (64a3007f), which has no kept taps at all: a phone tap there is applied in whichever vault is open, and a
// failed or partial save is never told apart from a saved one. FICTIONAL data only. Silent: no audio, no browser.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bundle, fakeBrowser, root } from "./fakevault-bundle.ts";

let n = 0;
// PHONETAPS_ONLY=<words>: only the checks whose name has them (to show a single check failing on an older tree).
const only = process.env.PHONETAPS_ONLY;
const ok = async (name: string, fn: () => void | Promise<void>) => { if (only && !name.includes(only)) return; await fn(); n++; console.log("ok -", name); };
const src = (p: string) => readFileSync(root + p, "utf8");
const A = "aaaaaaaa-0000-4000-8000-000000000001", B = "bbbbbbbb-0000-4000-8000-000000000002";

// ---------- a controlled clock (before anything is loaded) ----------
const RealDate = Date;
let NOW = RealDate.parse("2026-12-11T08:00:00Z");
class FakeDate extends RealDate {
  constructor(...a: unknown[]) { if (a.length === 0) super(NOW); else super(...(a as [string])); }
  static now() { return NOW; }
}
(globalThis as { Date: DateConstructor }).Date = FakeDate as unknown as DateConstructor;
const MIN = 60_000;

fakeBrowser(new Map([["ps-cd-since", String(RealDate.parse("2026-01-01T00:00:00Z"))]]));   // the countdown asks about ends after this
const env = JSON.stringify({ MODE: "gos", DEV: false, BASE_URL: "/client/", VITE_SB_URL: "https://fixture.invalid", VITE_SB_KEY: "fixture" });
const M = await bundle([
  "export { phoneTaps, tapMayTick, retryWait } from ROOT/src/core/phonetaps.ts;",
  "export { applyPhoneTap } from ROOT/src/phonetaps.ts;",
  "export { refreshMailCards } from ROOT/src/mailcards.ts;",
  "export { dayView } from ROOT/src/daycount.ts;",
  "export { setTimes } from ROOT/src/core/fieldtimes.ts;",
  "export { setFeatureContext } from ROOT/src/core/features.ts;",
  "export { setActiveProject, RED_PROJECT_URL } from ROOT/src/core/project.ts;",
], { define: { "import.meta.env": env } });
M.setActiveProject({ url: M.RED_PROJECT_URL, key: "fixture", custom: false, red: true, ref: "fixture", setupCode: null, schema: "public" });
M.setFeatureContext("red", {});
const V = M.V, F = V.F;

// ---------- fictional fixtures ----------
const TASK = "task-fixture-1", REM = "rem1", MSG = "m1", CARD = "c:msg-m1";
const todo = (done = false) => ({ id: TASK, kind: "todo", ws: null, author: null, updatedAt: null, data: { title: "Water the fictional plants", type: "once", done, order: 0, createdAt: "2026-12-01T00:00:00Z" } });
const remind = (state: Record<string, unknown> = {}) => ({ id: "remind-1", kind: "remind", ws: null, author: null, updatedAt: null,
  data: { v: 1, at: 1, gone: {}, state, list: [{ id: REM, on: true, label: "", text: "", at: "09:00", until: "21:00", days: [0, 1, 2, 3, 4, 5, 6], tz: "", snooze: 15, click: true, task: TASK, edited: 1 }] } });
const settingsDoc = (extra: Record<string, unknown> = {}) => ({ id: "settings-1", kind: "settings", ws: null, author: null, updatedAt: null, data: {
  tmHomeTz: "Asia/Dubai", mailCardsSince: "2026-12-01T00:00:00Z", leadCards: { since: "2026-12-01T00:00:00Z" }, wa: { since: "2026-12-01T00:00:00Z" },
  aiMsgs: [{ id: MSG, from: "Fictional AI", text: "The plants are done", task: TASK, at: "2026-12-11T07:00:00Z" }], ...extra } });
const open = (userId: string | null, list: unknown[] = [settingsDoc(), todo(), remind()], extra: Record<string, unknown> = {}) => {
  if (!userId) { V.load([], { status: "locked", role: null, userId: null, ...extra }); return; }
  V.load(list, { userId, ...extra });
};
const data = (id: string) => V.doc(id)?.data as Record<string, unknown> | undefined;
const flush = async (k = 6) => { for (let i = 0; i < k; i++) await new Promise((r) => setTimeout(r, 2)); };

/** The engine as gos/bridge.ts wires it, with the shell's answers and the page's logs caught, and retries run by hand. */
function rig() {
  const acks: [string, string][] = [], logs: string[] = [], timers: (() => void)[] = [];
  const t = M.phoneTaps({
    owner: () => { const s = V.vaultStore.get(); return { status: s.status, role: s.role, userId: s.userId, ready: !!s.docs.size }; },
    apply: M.applyPhoneTap, ack: (pid: string, account: string) => acks.push([pid, account]), log: (x: string) => logs.push(x),
    now: () => Date.now(), later: (f: () => void) => { timers.push(f); }, normalize: V.serverTime,
  });
  return { t, acks, logs, retry: () => { NOW += 31 * MIN; t.run(); } };
}
const reset = () => { F.failPuts = false; F.failKind = null; F.hold = null; F.opts.length = 0; F.puts = 0; F.skew = 0; };
const tap = (pid: string, account: string, msg: Record<string, unknown>, at = NOW - 2 * MIN) => ({ ...msg, pid, account, tapAt: at });

// ---------- the source trace (fails on 64a3007f) ----------
await ok("the page tells the shell whose vault is open, and every card names the account that made it", () => {
  const br = src("src/gos/bridge.ts");
  assert.ok(/type: "status", unlocked: [^\n]*account: s\.status === "unlocked" && s\.role === "owner" \? s\.userId/.test(br), "status names the account");
  assert.ok(br.includes("${s.status}|${s.role}|${s.userId}"), "another owner opening is a new status");
  assert.ok(/t === "meetCard"\) \{[^\n]*account: /.test(br), "a card carries its owner");
  assert.ok(br.includes("if (taps.receive(m)) return;") && br.includes('gosPost({ type: "tap:ack", pid, account })'));
  assert.ok(br.includes("await taps.idle(10_000);"), "a background check waits for a tap being saved before it locks");
});
await ok("every plan the phone notifies from names the account whose vault made it (the owner its notifications capture)", () => {
  assert.ok(src("src/gymwatch.ts").includes("const plan = { ...gymPlan(p, now, tz, acked), alarms, account: s.userId };"), "the gym plan");
  assert.ok(src("src/remwatch.ts").includes("const plan = PHONE ? { ...shown, account: s.userId } : shown;"), "the reminders' plan");
  assert.ok(src("src/daycount.ts").includes('const plan = { ...planOf(v, now), account: s.status === "unlocked" && s.role === "owner" ? s.userId : null };'), "the day countdown's plan");
});

// ---------- each acknowledgement path ----------
await ok("the gym's Yes: acknowledged only after its save resolves, timed and bound to its account", async () => {
  reset(); open(A); const r = rig();
  let release!: () => void;
  F.hold = () => new Promise<void>((res) => { release = res; });
  r.t.receive(tap("p-gym", A, { type: "gymAck", day: "2026-12-11" }));
  await flush();
  assert.deepEqual(r.acks, [], "posted and being saved is not saved");
  release(); F.hold = null; await flush();
  assert.deepEqual(r.acks, [["p-gym", A]]);
  assert.deepEqual(data("settings-1")!.gymAck, ["2026-12-11"]);
  assert.equal(F.opts.at(-1).expectedAccount, A, "bound to the tap's own account");
  // Sent again (the phone died before the acknowledgement reached it): the same answer, nothing written again.
  const puts = F.puts;
  r.t.receive(tap("p-gym", A, { type: "gymAck", day: "2026-12-11" })); await flush();
  assert.equal(F.puts, puts, "a replay of a saved Yes uploads nothing again");
  assert.deepEqual(r.acks.at(-1), ["p-gym", A]);
});

await ok("a reminder's Done: acknowledged only once the answer AND the task's tick are saved", async () => {
  reset(); open(A); const r = rig();
  r.t.receive(tap("p-rem", A, { type: "remAct", id: REM, act: "done", day: "2026-12-11", at: NOW - 2 * MIN, by: "phone" }));
  await flush(12);
  assert.equal((data("remind-1")!.state as Record<string, { done?: string }>)[REM]?.done, "2026-12-11");
  assert.equal(data(TASK)!.done, true);
  assert.deepEqual(r.acks, [["p-rem", A]]);
  const tick = F.opts.find((o: { kind: string }) => o.kind === "todo");
  assert.equal(tick.expectedAccount, A);
  assert.equal(tick.madeAt, NOW - 2 * MIN, "the tick counts as a change made when it was tapped, not when it was saved");
});

await ok("a rejected task save is never acknowledged; tried again, it completes the missing tick", async () => {
  reset(); open(A); const r = rig();
  F.failPuts = true; F.failKind = "todo";
  r.t.receive(tap("p-rem2", A, { type: "remAct", id: REM, act: "done", day: "2026-12-11", at: NOW - 2 * MIN, by: "phone" }));
  await flush(12);
  assert.equal((data("remind-1")!.state as Record<string, { done?: string }>)[REM]?.done, "2026-12-11", "the answer is saved");
  assert.equal(data(TASK)!.done, false, "the tick was refused");
  assert.deepEqual(r.acks, [], "a part not saved: no acknowledgement (1.88 turned this into success)");
  F.failPuts = false; F.failKind = null;
  r.retry(); await flush(12);
  assert.equal(data(TASK)!.done, true, "the replay ticks the task the first try left");
  assert.deepEqual(r.acks, [["p-rem2", A]]);
});

await ok("replay after a partial write (the page died after the answer, before the tick) completes the tick", async () => {
  reset();
  open(A, [settingsDoc(), todo(false), remind({ [REM]: { done: "2026-12-11", at: NOW - 2 * MIN, by: "phone" } })]);   // the disk after the death
  const r = rig();
  r.t.receive(tap("p-rem3", A, { type: "remAct", id: REM, act: "done", day: "2026-12-11", at: NOW - 2 * MIN, by: "phone" }));
  await flush(12);
  assert.equal(data(TASK)!.done, true, "1.88 saw the saved answer and skipped the tick");
  assert.deepEqual(r.acks, [["p-rem3", A]]);
});

await ok("a task unticked after the tap stays unticked: the newer change wins (per field change times)", async () => {
  reset();
  const t = todo(false);
  open(A, [settingsDoc(), t, remind({ [REM]: { done: "2026-12-11", at: NOW - 2 * MIN, by: "phone" } })]);
  M.setTimes(V.doc(TASK).data, { t: { done: NOW - MIN }, ok: true });   // unticked on the Mac a minute after the tap
  const r = rig();
  r.t.receive(tap("p-rem4", A, { type: "remAct", id: REM, act: "done", day: "2026-12-11", at: NOW - 2 * MIN, by: "phone" }));
  await flush(12);
  assert.equal(data(TASK)!.done, false);
  assert.deepEqual(r.acks, [["p-rem4", A]], "nothing left to do: acknowledged");
  assert.equal(M.tapMayTick({ data: { done: false }, updatedAt: null }, NOW, false), true);
});

await ok("Mark done waits for a copy fetched after the tap; a wait that runs out is retried, never a success with no write", async () => {
  reset(); open(A, undefined, { lastSync: "2026-12-11T07:58:00Z" }); const r = rig();
  r.t.receive(tap("p-done", A, { type: "cardAction", id: CARD, action: "done" }));
  await flush();
  assert.deepEqual(r.acks, []); assert.equal(F.puts, 0, "nothing applied on the stored copy");
  NOW += 11 * MIN; M.refreshMailCards(); await flush();
  assert.deepEqual(r.acks, [], "the wait ran out: kept, not acknowledged (1.88 acknowledged it with zero writes)");
  assert.equal(F.puts, 0);
  assert.equal(data(TASK)!.done, false);
  // Tried again later, with a new wait: two fetches after it, then both parts.
  r.retry(); await flush();
  for (const at of ["2026-12-11T08:42:00Z", "2026-12-11T08:42:05Z"]) { V.F.snap = { ...V.F.snap, lastSync: at }; M.refreshMailCards(); await flush(); }
  await flush(12);
  assert.equal(data(TASK)!.done, true);
  assert.equal((data("settings-1")!.aiMsgs as { seen?: boolean }[])[0].seen, true, "the message is dismissed too");
  assert.deepEqual(r.acks, [["p-done", A]]);
});

await ok("Mark done replayed after its tick was saved dismisses the message that was left", async () => {
  reset(); open(A, [settingsDoc(), todo(true), remind()], { local: { since: "2026-12-01" } }); const r = rig();   // a local vault: no fetch to wait for
  r.t.receive(tap("p-done2", A, { type: "cardAction", id: CARD, action: "done" }));
  await flush(12);
  assert.equal((data("settings-1")!.aiMsgs as { seen?: boolean }[])[0].seen, true);
  assert.deepEqual(r.acks, [["p-done2", A]]);
});

await ok("a refused message save after the tick: not acknowledged, and the retry saves the dismiss", async () => {
  reset(); open(A, undefined, { local: { since: "2026-12-01" } }); const r = rig();
  F.failPuts = true; F.failKind = "settings";
  r.t.receive(tap("p-done3", A, { type: "cardAction", id: CARD, action: "done" }));
  await flush(12);
  assert.equal(data(TASK)!.done, true); assert.deepEqual(r.acks, []);
  F.failPuts = false; F.failKind = null;
  r.retry(); await flush(12);
  assert.equal((data("settings-1")!.aiMsgs as { seen?: boolean }[])[0].seen, true);
  assert.deepEqual(r.acks, [["p-done3", A]]);
});

await ok("the day countdown's answers: Acknowledged and 15 more mins, saved as made at the tap and acknowledged", async () => {
  reset();
  const cd = { countdown: { on: true, mode: "daily", at: "12:00", tz: "Asia/Dubai", remind: true, every: 3 } };
  open(A, [settingsDoc(cd), todo(), remind()]); const r = rig();
  r.t.receive(tap("p-day", A, { type: "dayAct", act: "ack", key: "2026-12-11T05:00:00.000Z" }));
  await flush(12);
  assert.equal((data("settings-1")!.cdAns as { rem?: string } | undefined)?.rem, "2026-12-11T05:00:00.000Z");
  assert.deepEqual(r.acks, [["p-day", A]]);
  // 15 more mins on "End day now?": saved as made when it was tapped (its snooze ends 15 minutes after the tap).
  const end = M.dayView(V.vaultStore.get(), Date.now()).st.endKey as string;
  assert.ok(end, "the end of the day is being asked about");
  const at = NOW - 3 * MIN;
  r.t.receive(tap("p-day2", A, { type: "dayAct", act: "snooze", key: end }, at));
  await flush(12);
  const ans = data("settings-1")!.cdAns as { end?: string; snooze?: string };
  assert.equal(ans.end, end); assert.equal(ans.snooze, new Date(at + 15 * MIN).toISOString());
  assert.deepEqual(r.acks.at(-1), ["p-day2", A]);
  const puts = F.puts;
  r.t.receive(tap("p-day2", A, { type: "dayAct", act: "snooze", key: end }, at)); await flush(12);
  assert.equal(F.puts, puts, "a replay writes nothing again");
});

await ok("a G Squad Dismiss replayed after the page restarted still marks what the card showed", async () => {
  reset(); open(A); const r = rig();
  r.t.receive(tap("p-note", A, { type: "cardAction", id: "g:fixture-msg", action: "dismiss", cardAt: "2026-12-11T07:30:00.000000Z" }));
  await flush(12);
  assert.equal(data("settings-1")!.squadNoteSeen, "2026-12-11T07:30:00.000000Z");
  assert.deepEqual(r.acks, [["p-note", A]]);
});

// ---------- two owners ----------
await ok("A's notification, B signs in: A's tap never lands in B's vault, and lands in A's when A opens", async () => {
  reset(); open(B); const r = rig();
  const before = JSON.stringify(data("settings-1"));
  r.t.receive(tap("p-a", A, { type: "gymAck", day: "2026-12-11" }));
  r.t.receive(tap("p-a2", A, { type: "remAct", id: REM, act: "done", day: "2026-12-11", at: NOW - MIN, by: "phone" }));
  await flush(12);
  assert.equal(F.puts, 0, "nothing written in B's vault");
  assert.equal(JSON.stringify(data("settings-1")), before);
  assert.equal(data(TASK)!.done, false);
  assert.deepEqual(r.acks, []);
  assert.ok(r.logs.length && r.logs.every((x) => !x.includes(A) && !x.includes("2026-12-11") && !x.includes(REM)), "logged quietly, without content");
  // The shell offers them again when A's own vault opens.
  open(A);
  r.t.receive(tap("p-a", A, { type: "gymAck", day: "2026-12-11" }));
  r.t.receive(tap("p-a2", A, { type: "remAct", id: REM, act: "done", day: "2026-12-11", at: NOW - MIN, by: "phone" }));
  await flush(12);
  assert.deepEqual(r.acks.map((a) => a[1]), [A, A]);
  assert.ok(F.opts.every((o: { expectedAccount: string | null }) => o.expectedAccount === A));
});

await ok("a switch to B while A's tap is being saved: refused there, never acknowledged, kept for A", async () => {
  reset(); open(A); const r = rig();
  let release!: () => void;
  F.hold = () => new Promise<void>((res) => { release = res; });
  r.t.receive(tap("p-sw", A, { type: "gymAck", day: "2026-12-12" }));
  await flush();
  open(B); release(); F.hold = null; await flush(12);
  assert.deepEqual(r.acks, [], "B's open vault never acknowledges A's tap");
  assert.equal((data("settings-1")!.gymAck as string[] | undefined)?.includes("2026-12-12") ?? false, false, "not in B's settings");
});

// ---------- the engine ----------
await ok("never evicted on the page: many waiting taps all stay until their vault opens", async () => {
  reset(); open(null); const r = rig();
  for (let i = 0; i < 300; i++) r.t.receive(tap(`p${i}`, A, { type: "gymAck", day: "2026-12-11" }));
  assert.equal(r.t.waiting(), 300);
  assert.equal(M.retryWait(1), MIN); assert.equal(M.retryWait(9), 30 * MIN, "retries slow down to at most half an hour");
});

// ---------- review fixes 2 (Astra early review M5, M6) ----------
const HOUR = 60 * MIN;
for (const [name, skew] of [["five hours behind", 5 * HOUR], ["five hours ahead", -5 * HOUR]] as const) {
  await ok(`M6: a phone ${name}: the tap and the change it is judged against are on one clock`, async () => {
    reset(); F.skew = skew;
    open(A, [settingsDoc(), todo(false), remind({ [REM]: { done: "2026-12-11", at: NOW, by: "phone" } })]);
    const serverNow = NOW + skew;
    // Unticked on the Mac at server noon; Done tapped on the phone five minutes later in server time (07:05 or 17:05 on the phone).
    M.setTimes(V.doc(TASK).data, { t: { done: serverNow - 5 * MIN }, ok: true });
    const r = rig();
    r.t.receive(tap("p-m6" + skew, A, { type: "remAct", id: REM, act: "done", day: "2026-12-11", at: NOW, by: "phone" }, NOW));
    await flush(12);
    assert.equal(data(TASK)!.done, true, "the tap is the newer change: the task is ticked");
    const tick = F.opts.find((o: { kind: string }) => o.kind === "todo");
    assert.equal(tick.madeAt, serverNow, "written with the same time it was judged by");
    assert.deepEqual(r.acks, [["p-m6" + skew, A]]);
  });
}
await ok("M6: and a change made after the tap (on the server's clock) still wins over it", async () => {
  reset(); F.skew = 5 * HOUR;
  open(A, [settingsDoc(), todo(false), remind({ [REM]: { done: "2026-12-11", at: NOW, by: "phone" } })]);
  M.setTimes(V.doc(TASK).data, { t: { done: NOW + 5 * HOUR + MIN }, ok: true });
  const r = rig();
  r.t.receive(tap("p-m6b", A, { type: "remAct", id: REM, act: "done", day: "2026-12-11", at: NOW, by: "phone" }, NOW));
  await flush(12);
  assert.equal(data(TASK)!.done, false);
  assert.deepEqual(r.acks, [["p-m6b", A]]);
});
const reply = (lastKey: string, extra: Record<string, unknown> = {}) => ({ id: "reply-1", kind: "reply", ws: null, author: null, updatedAt: null, data: {
  id: "g1", threadId: "t1", account: "fixture@example.invalid", from: "client@example.invalid", subject: "Fictional draft", snippet: "Looks good",
  date: "2026-12-11T07:50:00Z", lastKey, ...extra } });
await ok("M5: a delayed Dismiss of the first email never dismisses the next one in the thread", async () => {
  reset(); open(A, [settingsDoc({ squadFeatures: { "client-emails": true } }), todo(), remind(), reply("<second@fixture>")]); const r = rig();
  r.t.receive(tap("p-m5", A, { type: "cardAction", id: "m:reply-1", action: "dismiss", rev: "<first@fixture>|" }));
  await flush(12);
  assert.equal(data("reply-1")!.seenAt, undefined, "the second email is still unseen");
  assert.deepEqual(r.acks, [["p-m5", A]], "nothing left for that tap: the email it showed is no longer the card");
  r.t.receive(tap("p-m5b", A, { type: "cardAction", id: "m:reply-1", action: "dismiss", rev: "<second@fixture>|" }));
  await flush(12);
  assert.equal(data("reply-1")!.seenAt, "2026-12-11T07:50:00Z", "a Dismiss of the email shown now is saved");
  assert.deepEqual(r.acks.at(-1), ["p-m5b", A]);
});
await ok("M5: Remind me in on an older email does not put off the newer one", async () => {
  reset(); open(A, [settingsDoc({ squadFeatures: { "client-emails": true } }), todo(), remind(), reply("<second@fixture>")]); const r = rig();
  r.t.receive(tap("p-m5c", A, { type: "cardAction", id: "m:reply-1", action: `remindUntil:${NOW + 15 * MIN}`, rev: "<first@fixture>|" }));
  await flush(12);
  assert.equal(data("reply-1")!.remindAt, undefined);
  assert.deepEqual(r.acks, [["p-m5c", A]]);
});

console.log(`phonetaps: ${n} passed`);
process.exit(0);
