// Master Intelligence, the recorder's writes (core/intelsave.ts, Master 1.91; the manager's pre-merge review of 02de0b0b): bound to one
// vault session, re-checked after every wait (an account switch, a lock, a relock or the setting turned off at EACH wait writes
// nothing more, for a finish, an untick, a break and pruning), every put and remove carries expectedAccount and the current check,
// each month folded from one snapshot and put with no wait in between, Time Spent never blocked or lost by a recorder failure, and
// two devices' copies of the same month merging run by run. Synthetic data only.
import assert from "node:assert/strict";
import * as IS from "../src/core/intelsave.ts";
import * as R from "../src/core/intelrec.ts";
import { emptyLive, startClock, stopClock, mergeLive, cleanTMonth, addDone, type TLive } from "../src/core/timeest.ts";

let n = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => { await fn(); n++; console.log("ok -", name); };
const MIN = 60_000, DAY = 86_400_000;
const NOW = Date.parse("2026-12-10T12:00:00Z");
const at = (m: number) => NOW - 120 * MIN + m * MIN;

type Flip = "account" | "off" | "lock" | "relock";
/** A fake vault: put and remove each take one wait; `flipAt` changes the vault at that wait (1 = the first). Every write the
 *  recorder makes after the flip is a violation (it must have checked first). */
function fake(o: { flipAt?: number; flip?: Flip; docs?: [string, unknown][] } = {}) {
  const st = { status: "unlocked", role: "owner" as string | null, userId: "acct-A" as string | null, on: true, session: 1 };
  const docs = new Map<string, { id: string; kind: string; data: unknown }>((o.docs ?? []).map(([id, data]) => [id, { id, kind: "ttime", data }]));
  let waits = 0, flipped = false;
  const calls: { op: string; id: string; account: string; hadCurrent: boolean; afterFlip: boolean }[] = [];
  const flip = () => {
    flipped = true;
    if (o.flip === "account") { st.userId = "acct-B"; st.session++; }
    if (o.flip === "off") { st.on = false; st.session++; }
    if (o.flip === "lock") { st.status = "locked"; st.session++; }
    if (o.flip === "relock") { st.session += 2; }   // locked and unlocked again, same account
  };
  const wait = async () => { await Promise.resolve(); waits++; if (o.flipAt === waits) flip(); };
  const d: IS.SaveDeps = {
    get: () => ({ status: st.status, role: st.role, userId: st.userId, docs }),
    enabled: () => st.on,
    session: () => st.session,
    async put(kind, data, opt) {
      calls.push({ op: "put", id: opt.id, account: opt.expectedAccount, hadCurrent: typeof opt.current === "function", afterFlip: flipped });
      docs.set(opt.id, { id: opt.id, kind, data });
      await wait();
    },
    async remove(id, account, current) {
      calls.push({ op: "remove", id, account, hadCurrent: typeof current === "function", afterFlip: flipped });
      docs.delete(id);
      await wait();
    },
    recId: (account, what) => `${account}:${what}`,
    now: () => NOW,
  };
  return { d, st, docs, calls };
}
const timed = (id: string, from: number, to: number, l: TLive = emptyLive()) => stopClock(startClock(l, id, `Task ${id}`, from, "t")!, id, to)!;
const runIn = (id: string, from: number, to: number) => ({ id, title: `Task ${id}`, live: timed(id, from, to), f: to, minutes: (to - from) / MIN, tap: true, catchup: false, scheduled: false, page: "main", tz: "UTC", mo: "2026-12" });
/** A month record with an extra copy under another id and a month past the window: so a finish makes 3 writes (put, 2 removes). */
function busyDocs(d0: string): [string, unknown][] {
  const old = R.emptyRuns("2026-12"); old.r[R.runKey("z9", at(1))] = { id: "z9", n: "Old", s: at(0), f: at(1), m: 1, sp: [[at(0), at(1)]], by: "t", tk: "t", d: "2026-12-10", wd: 4 };
  return [[`${d0}:runs-2026-12`, R.emptyRuns("2026-12")], ["copy-2", old], ["gone-1", { ...R.emptyRuns("2026-01"), r: { [R.runKey("g1", Date.parse("2026-01-05T00:00:00Z"))]: { id: "g1", n: "G", s: Date.parse("2026-01-05T00:00:00Z") - MIN, f: Date.parse("2026-01-05T00:00:00Z"), m: 1, sp: [[Date.parse("2026-01-05T00:00:00Z") - MIN, Date.parse("2026-01-05T00:00:00Z")]], by: "t", tk: "t", d: "2026-01-05", wd: 1 } } }]];
}

await ok("a finish with nothing changing: one put on the fixed id, then the other copy and the month past the window removed, all bound", async () => {
  const f = fake({ docs: busyDocs("acct-A") });
  const c = IS.capture(f.d)!;
  assert.equal(await IS.recordRun(f.d, c, runIn("a1", at(10), at(40))), true);
  assert.deepEqual(f.calls.map((x) => x.op), ["put", "remove", "remove"]);
  assert.ok(f.calls.every((x) => x.account === "acct-A" && x.hadCurrent));
  const m = R.cleanRuns(f.docs.get("acct-A:runs-2026-12")!.data)!;
  assert.deepEqual(Object.values(m.r).map((r) => r.id).sort(), ["a1", "z9"]);   // the other copy's run was folded in, not lost
});

for (const flip of ["account", "off", "lock", "relock"] as Flip[]) {
  for (const flipAt of [1, 2, 3]) {
    await ok(`finish: ${flip} at wait ${flipAt} writes nothing more`, async () => {
      const f = fake({ docs: busyDocs("acct-A"), flip, flipAt });
      const c = IS.capture(f.d)!;
      const done = await IS.recordRun(f.d, c, runIn("a1", at(10), at(40)));
      assert.equal(done, false);
      assert.equal(f.calls.filter((x) => x.afterFlip).length, 0);
      assert.equal(f.calls.length, flipAt);
    });
  }
  await ok(`untick: ${flip} at wait 1 writes nothing more`, async () => {
    const f = fake({ docs: busyDocs("acct-A"), flip, flipAt: 1 });
    const c = IS.capture(f.d)!;
    await IS.recordRun(fake({ docs: [] }).d, c, runIn("a1", at(10), at(40)));   // (a run in another vault: never seen here)
    // Put a run of a1 in this vault first, then untick it.
    f.docs.set("acct-A:runs-2026-12", { id: "acct-A:runs-2026-12", kind: "ttime", data: R.addRun(null, "2026-12", R.buildRun({ ...runIn("a1", at(10), at(40)), recorded: [] })!, NOW) });
    assert.equal(await IS.undoRunSaved(f.d, c, { mo: "2026-12", key: R.runKey("a1", at(40)) }), false);
    assert.equal(f.calls.filter((x) => x.afterFlip).length, 0);
    assert.equal(f.calls[0].op, "put");
    assert.equal(Object.values(R.cleanRuns(f.docs.get("acct-A:runs-2026-12")!.data)!.r).find((r) => r.id === "a1")!.x, 1);
  });
  await ok(`untick: ${flip} before it starts writes nothing`, async () => {
    const f = fake({ docs: [] });
    f.docs.set("acct-A:runs-2026-12", { id: "acct-A:runs-2026-12", kind: "ttime", data: R.addRun(null, "2026-12", R.buildRun({ ...runIn("a1", at(10), at(40)), recorded: [] })!, NOW) });
    const c = IS.capture(f.d)!;
    if (flip === "account") { f.st.userId = "acct-B"; f.st.session++; } else if (flip === "off") { f.st.on = false; f.st.session++; } else if (flip === "lock") { f.st.status = "locked"; f.st.session++; } else f.st.session += 2;
    assert.equal(await IS.undoRunSaved(f.d, c, { mo: "2026-12", key: R.runKey("a1", at(40)) }), false);
    assert.equal(f.calls.length, 0);
  });
  await ok(`break: ${flip} at wait 1 and 2 writes nothing more`, async () => {
    for (const flipAt of [1, 2]) {
      const f = fake({ docs: busyDocs("acct-A"), flip, flipAt });
      const c = IS.capture(f.d)!;
      assert.equal(await IS.recordBreak(f.d, c, "2026-12", ["s" + at(0).toString(36), { s: at(0), e: at(20), len: 20, ph: "short" }]), false);
      assert.equal(f.calls.filter((x) => x.afterFlip).length, 0);
      assert.equal(f.calls.length, flipAt);
    }
  });
  await ok(`pruning: ${flip} at wait 1 stops the removal of old months`, async () => {
    // Everything in the month is past the window: the change empties it, so only removes are made.
    const old = R.emptyRuns("2026-07"); old.b.s1 = { s: Date.parse("2026-07-02T00:00:00Z"), e: Date.parse("2026-07-02T00:20:00Z"), len: 20, ph: "short" };
    const f = fake({ docs: [["acct-A:runs-2026-07", old], ["gone-1", R.emptyRuns("2026-06")], ["gone-2", { ...R.emptyRuns("2026-05"), at: 1 }]], flip, flipAt: 1 });
    const c = IS.capture(f.d)!;
    assert.equal(await IS.changeMonth(f.d, c, "2026-07", (rec) => rec), false);
    assert.equal(f.calls.filter((x) => x.afterFlip).length, 0);
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].op, "remove");
  });
}

await ok("no capture while off, locked, a client, or the Tab list's mirror", () => {
  const f = fake();
  f.st.on = false; assert.equal(IS.capture(f.d), null);
  f.st.on = true; f.st.status = "locked"; assert.equal(IS.capture(f.d), null);
  f.st.status = "unlocked"; f.st.role = "client"; assert.equal(IS.capture(f.d), null);
  f.st.role = "owner"; f.st.userId = "ps-overlay"; assert.equal(IS.capture(f.d), null);
});

await ok("one snapshot: the month is folded and put with no wait in between (the put carries what was there at that moment)", async () => {
  const f = fake({ docs: busyDocs("acct-A") });
  const c = IS.capture(f.d)!;
  let seenAtChange = -1;
  const p = IS.changeMonth(f.d, c, "2026-12", (rec) => { seenAtChange = f.calls.length; return rec; });
  // The change ran and the put was issued before the first wait.
  assert.equal(seenAtChange, 0);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].op, "put");
  await p;
});

await ok("Time Spent first and on its own: a recorder that throws or rejects never blocks or loses the Time Spent write", async () => {
  const order: string[] = [];
  await IS.afterTimeSpent(async () => { order.push("time spent"); }, () => { order.push("recorder"); throw new Error("boom"); });
  await IS.afterTimeSpent(async () => { order.push("time spent 2"); }, async () => { order.push("recorder 2"); throw new Error("boom"); });
  await IS.afterTimeSpent(async () => { order.push("time spent 3"); }, null);
  assert.deepEqual(order, ["time spent", "recorder", "time spent 2", "recorder 2", "time spent 3"]);
  // A Time Spent failure is still the caller's (unchanged behaviour), and the recorder does not run after it.
  let ran = false;
  await assert.rejects(IS.afterTimeSpent(async () => { throw new Error("ts"); }, async () => { ran = true; }));
  assert.equal(ran, false);
});

await ok("two devices, the same month, the same fixed id: the vault's merger keeps both devices' runs, an untick on either wins", () => {
  const ra = R.buildRun({ ...runIn("a1", at(0), at(30)), recorded: [] })!;
  const rb = R.buildRun({ ...runIn("b2", at(40), at(70)), recorded: [] })!;
  const devA = R.addRun(null, "2026-12", ra, NOW), devB = R.addRun(null, "2026-12", rb, NOW);
  const m1 = R.cleanRuns(IS.mergeTtime(devA, devB))!, m2 = R.cleanRuns(IS.mergeTtime(devB, devA))!;
  assert.deepEqual(Object.keys(m1.r).sort(), Object.keys(m2.r).sort());
  assert.deepEqual(Object.values(m1.r).map((r) => r.id).sort(), ["a1", "b2"]);
  const undone = R.undoRun([devA], R.runKey("a1", ra.f), NOW)!.rec;
  assert.equal(R.cleanRuns(IS.mergeTtime(undone, R.mergeRuns(devA, devB)))!.r[R.runKey("a1", ra.f)].x, 1);
  assert.equal(R.cleanRuns(IS.mergeTtime(R.mergeRuns(devA, devB), undone))!.r[R.runKey("a1", ra.f)].x, 1);
  // Breaks too.
  const ba = R.addBreak(null, "2026-12", ["s1", { s: at(0), e: at(20), len: 20, ph: "short" }], NOW), bb = R.addBreak(null, "2026-12", ["s2", { s: at(30), e: at(35), len: 5, ph: "short" }], NOW);
  assert.deepEqual(Object.keys(R.cleanRuns(IS.mergeTtime(ba, bb))!.b).sort(), ["s1", "s2"]);
});

await ok("the merger is unchanged for Time Spent's own records", () => {
  const l1 = startClock(emptyLive(), "a1", "A", at(0))!, l2 = startClock(emptyLive(), "b2", "B", at(1))!;
  assert.deepEqual(IS.mergeTtime(l1, l2), mergeLive(l1, l2));
  const m1 = addDone(null, "2026-12", "a1", { n: "A", m: 10, e: 0, at: at(10) }), m2 = addDone(null, "2026-12", "b2", { n: "B", m: 20, e: 0, at: at(20) });
  assert.equal(Object.keys(cleanTMonth(IS.mergeTtime(m1, m2))!.r).length, 2);
});

console.log(`\n${n} passed`);
