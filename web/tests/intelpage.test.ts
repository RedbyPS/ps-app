// Master Intelligence, the main page's logic (core/intelpage.ts, Master 1.91; the manager's review of 6e4fdf62): nothing stored on the
// device (the real localStorage shape after a prompt), cooldowns cleared on a lock or another account, the 600 ms look cancelled by
// a cross-account switch, Off, a relock or private mode DURING the delay and checked again before history is read, a candidate
// task moved or deleted while queued, a Yes checked again inside the write (an account switch, Off, a relock DURING the Yes write
// change nothing), "do this first" as one write that keeps the original focus when stale, and a break Yes refused when the break
// length changed between the card and the Yes or during it. Synthetic data only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as R from "../src/core/intelrec.ts";
import * as F from "../src/core/intelflow.ts";
import { workingIdsOf, type Settings, type Todo } from "../src/core/model.ts";

// A real-shaped localStorage on this test's global, so what the page writes there (nothing) is what is read back.
class MemStorage { m = new Map<string, string>(); get length() { return this.m.size; } key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { this.m.set(k, String(v)); } removeItem(k: string) { this.m.delete(k); } clear() { this.m.clear(); } }
(globalThis as unknown as { localStorage: MemStorage }).localStorage = new MemStorage();
const { createIntelPage, LOOK_MS } = await import("../src/core/intelpage.ts");

let n = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => { await fn(); n++; console.log("ok -", name); };
const MIN = 60_000, H = 60 * MIN, DAY = 24 * H;
const D0 = Date.parse("2026-11-02T00:00:00Z"), NOW = Date.parse("2026-12-10T12:00:00Z");
const run = (title: string, id: string, day: number, h: number, m: number): R.TRun => { const s = D0 + day * DAY + h * H, f = s + m * MIN, d = new Date(D0 + day * DAY); return { id, n: title, s, f, m, sp: [[s, f]], by: "t", tk: "t", d: d.toISOString().slice(0, 10), wd: d.getUTCDay(), pg: "main" }; };
function orderHistory(): R.TRuns {
  const m = R.emptyRuns("2026-11");
  for (let i = 0; i < 5; i++) { const a = run("Emails", "ta", i, 9, 30), b = run("Outreach", "tb", i, 9.5 + 5 / 60, 25); m.r[R.runKey("ta", a.f)] = a; m.r[R.runKey("tb", b.f)] = b; }
  for (let i = 5; i < 10; i++) { const b = run("Outreach", "tb", i, 14, 45); m.r[R.runKey("tb", b.f)] = b; }
  return m;
}
function breakHistory(): R.TRuns {
  const m = R.emptyRuns("2026-11");
  for (let i = 0; i < 5; i++) { m.b[`s${i}`] = { s: D0 + i * DAY + 9 * H, e: D0 + i * DAY + 9 * H + 20 * MIN, len: 20, ph: "short" }; const r = run("Outreach", "tb", i, 9 + 25 / 60, 25); m.r[R.runKey("tb", r.f)] = r; }
  for (let i = 5; i < 10; i++) { const a = run("Emails", "ta", i, 9, 30), r = run("Outreach", "tb", i, 9.5 + 5 / 60, 45); m.r[R.runKey("ta", a.f)] = a; m.r[R.runKey("tb", r.f)] = r; }
  return m;
}
const pomo = (short: number, extra: object = {}) => ({ pomodoro: { on: true, work: 25, short, long: 30, rounds: 4, auto: true, sound: true, clock: false },
  pomoRun: { id: "w" + (NOW - 5 * MIN).toString(36), phase: "work", done: 0, endsAt: NOW + 20 * MIN, left: null, wait: false, back: null, ...extra } });

/** A fake vault and page around createIntelPage. */
function world(o: { runs?: R.TRuns; todos?: Record<string, Partial<Todo>>; st?: Partial<Settings> } = {}) {
  const v = { status: "unlocked", role: "owner" as string | null, userId: "acct-A" as string | null, docs: new Map<string, { id: string; kind: string; data: unknown }>(), st: { workingIds: ["tb"], ...(o.st ?? {}) } as Partial<Settings> };
  const todos = o.todos ?? { ta: { title: "Emails" }, tb: { title: "Outreach" }, tc: { title: "Invoices", done: true } };
  for (const [id, t] of Object.entries(todos)) v.docs.set(id, { id, kind: "todo", data: { type: "daily", done: false, order: 0, ...t } });
  v.docs.set("runs0", { id: "runs0", kind: "ttime", data: o.runs ?? orderHistory() });
  const flags = { on: true, dnd: false };
  const posts: any[] = [], timers: { f: () => void; ms: number; live: boolean }[] = [];
  /** A hook run inside the next write, just before its check (DURING the Yes). */
  let duringWrite: (() => void) | null = null;
  const writes: string[] = [];
  const page = createIntelPage({
    view: () => v, enabled: () => v.status === "unlocked" && flags.on, dnd: () => flags.dnd, tz: () => "UTC", now: () => NOW, today: () => "2026-12-10",
    acctHash: (a) => `h${a.length}${a.slice(-1)}`, post: (m) => posts.push(m),
    later: (f, ms) => { const t = { f, ms, live: true }; timers.push(t); return t; },
    cancelLater: (h) => { (h as { live: boolean }).live = false; },
    async focus(off, on, check) {
      await Promise.resolve();
      duringWrite?.(); duringWrite = null;
      check();   // throws: nothing written
      v.st = { ...v.st, workingIds: F.swapWorking(workingIdsOf(v.st), off, on) };
      writes.push(`focus ${off ?? "-"} ${on}`);
      return true;
    },
    async startBreak(op, len, check) {
      await Promise.resolve();
      duringWrite?.(); duringWrite = null;
      check();
      const b = F.breakNow(v.st, NOW);
      if (!b || b.op !== op || b.len !== len) throw new Error("Break changed.");
      writes.push(`break ${op} ${len}`);
      return true;
    },
  });
  const fire = () => { for (const t of timers.splice(0)) if (t.live) t.f(); };
  const card = () => posts.filter((m) => m.type === "intelCard").at(-1);
  const answer = (act: string, pid = card()?.card.pid, acct = card()?.card.acct) => page.message({ type: "intelAnswer", v: 1, pid, acct, act } as { type: string });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { v, flags, posts, timers, page, fire, card, answer, settle, writes, during: (f: () => void) => { duringWrite = f; } };
}
const changed = (w: ReturnType<typeof world>) => w.page.changed();
const lock = (w: ReturnType<typeof world>) => { w.v.status = "locked"; changed(w); };
const unlock = (w: ReturnType<typeof world>) => { w.v.status = "unlocked"; changed(w); };
const switchAccount = (w: ReturnType<typeof world>) => { w.v.userId = "acct-B"; changed(w); };
const off = (w: ReturnType<typeof world>) => { w.flags.on = false; changed(w); };

await ok("a click, 600 ms, a card: the real localStorage holds nothing at all afterwards (no title, no task id, no hash of them)", async () => {
  const w = world();
  w.page.work("tb");
  assert.equal(w.timers[0].ms, LOOK_MS);
  w.fire();
  const c = w.card();
  assert.equal(c.card.kind, "before");
  w.answer("shown"); w.answer("no");
  const ls = (globalThis as unknown as { localStorage: MemStorage }).localStorage;
  assert.equal(ls.length, 0);
  const all = JSON.stringify([...ls.m]);
  for (const bad of ["Emails", "Outreach", "emails", "outreach", "ta", "tb"]) assert.ok(!all.includes(bad), bad);
  // The cooldown works in memory: the same pair is not shown again today.
  w.page.work("tb"); w.fire();
  assert.equal(w.posts.filter((m) => m.type === "intelCard").length, 1);
  // The page module never touches storage; the wiring only removes 6e4fdf62's old keys.
  assert.doesNotMatch(readFileSync(new URL("../src/core/intelpage.ts", import.meta.url), "utf8"), /localStorage\.|sessionStorage|indexedDB/);
  const glue = readFileSync(new URL("../src/intel.ts", import.meta.url), "utf8");
  assert.doesNotMatch(glue, /localStorage\.setItem/);
  assert.match(glue, /if \(k\?\.startsWith\("ps\.intel\.seen\."\)\) localStorage\.removeItem\(k\);/);
});

await ok("cooldowns are cleared on a lock and on another account (and only live in memory)", () => {
  const w = world();
  w.page.work("tb"); w.fire(); w.answer("shown"); w.answer("no");
  assert.equal(Object.keys(w.page.peek().seen.pair).length > 0, true);
  lock(w); unlock(w);
  assert.deepEqual(w.page.peek().seen.pair, {});
  w.page.work("tb"); w.fire(); w.answer("shown"); w.answer("no");
  switchAccount(w);
  assert.deepEqual(w.page.peek().seen.pair, {});
});

for (const [name, flip] of [["a cross-account switch", switchAccount], ["Off", off], ["a relock", (w: ReturnType<typeof world>) => { lock(w); unlock(w); }],
  ["private mode", (w: ReturnType<typeof world>) => { w.v.st = { ...w.v.st, privateMode: true }; changed(w); }]] as const) {
  await ok(`${name} DURING the 600 ms delay: the look is cancelled at once and never reads history`, () => {
    const w = world();
    w.page.work("tb");
    assert.equal(w.page.peek().timer, true);
    flip(w);
    assert.equal(w.page.peek().timer, false);
    w.fire();
    assert.equal(w.card(), undefined);
    // Even if a timer fired regardless (no vault event yet), the capture is checked again before history is read.
    const x = world();
    x.page.work("tb");
    if (name === "a cross-account switch") x.v.userId = "acct-B"; else if (name === "Off") x.flags.on = false; else if (name === "private mode") x.v.st = { ...x.v.st, privateMode: true }; else { x.v.status = "locked"; x.page.changed(); x.v.status = "unlocked"; }
    for (const t of x.timers) t.f();   // fire even a cancelled one
    assert.equal(x.card(), undefined);
  });
}

await ok("Do Not Disturb on the island at the moment of the look: nothing", () => {
  const w = world();
  w.page.work("tb"); w.flags.dnd = true; w.fire();
  assert.equal(w.card(), undefined);
});

await ok("a candidate task moved to another list or deleted while the look is queued: not suggested", () => {
  for (const change of ["deleted", "moved", "done"]) {
    const w = world();
    w.page.work("tb");
    if (change === "deleted") w.v.docs.delete("ta");
    else if (change === "done") w.v.docs.set("ta", { id: "ta", kind: "todo", data: { title: "Emails", type: "daily", done: true, order: 0 } });
    else { w.v.st = { ...w.v.st, tmGroups: [{ id: "grpone", name: "G" }], tmPages: [{ id: "pagetwo", name: "Two", secs: ["g:grpone"] }] } as Partial<Settings>; w.v.docs.set("ta", { id: "ta", kind: "todo", data: { title: "Emails", type: "once", group: "grpone", done: false, order: 0 } }); }
    w.fire();
    assert.equal(w.card(), undefined, change);
  }
});

await ok("Yes on 'do this first': one write takes the chosen task off and puts the suggested one first", async () => {
  const w = world();
  w.page.work("tb"); w.fire(); w.answer("shown"); w.answer("yes"); await w.settle();
  assert.deepEqual(w.writes, ["focus tb ta"]);
  assert.deepEqual(w.v.st.workingIds, ["ta"]);
  assert.deepEqual(w.posts.at(-1), { type: "intelDone", v: 1, pid: w.card().card.pid, ok: true });
});

for (const [name, flip] of [["a cross-account switch", switchAccount], ["Off", off], ["a relock", (w: ReturnType<typeof world>) => { lock(w); unlock(w); }],
  ["private mode", (w: ReturnType<typeof world>) => { w.v.st = { ...w.v.st, privateMode: true }; changed(w); }],
  ["Do Not Disturb", (w: ReturnType<typeof world>) => { w.flags.dnd = true; }],
  ["the suggested task deleted", (w: ReturnType<typeof world>) => { w.v.docs.delete("ta"); }],
  ["the suggested task ticked", (w: ReturnType<typeof world>) => { w.v.docs.set("ta", { id: "ta", kind: "todo", data: { title: "Emails", type: "daily", done: true, order: 0 } }); }]] as const) {
  await ok(`${name} DURING the Yes write: nothing is written and the original focus stays`, async () => {
    const w = world();
    w.page.work("tb"); w.fire(); w.answer("shown");
    w.during(() => flip(w));
    w.answer("yes"); await w.settle();
    assert.deepEqual(w.writes, []);
    assert.deepEqual(w.v.st.workingIds, ["tb"]);   // never left with nothing in focus
    assert.equal(w.posts.at(-1).type === "intelDone" ? w.posts.at(-1).ok : false, false);
  });
}

await ok("a stale click: another prompt id or another account's hash is refused and nothing changes", async () => {
  const w = world();
  w.page.work("tb"); w.fire(); w.answer("shown");
  w.answer("yes", "zzz999"); w.answer("yes", w.card().card.pid, "other");
  await w.settle();
  assert.deepEqual(w.writes, []);
  assert.deepEqual(w.posts.filter((m) => m.type === "intelDone").map((m) => m.ok), [false, false]);
});

await ok("break Yes: started when the Pomodoro break is still exactly the offered length", async () => {
  const w = world({ runs: breakHistory(), st: { ...pomo(20), workingIds: [] } as unknown as Partial<Settings> });
  w.page.tick("tc"); w.fire();
  const c = w.card();
  assert.equal(c.card.kind, "break"); assert.equal(c.card.len, 20); assert.equal(c.card.buttons.yes, "Yes");
  w.answer("shown"); w.answer("yes"); await w.settle();
  assert.deepEqual(w.writes, ["break skip 20"]);
});

await ok("break Yes: the length changed between the card and the Yes, or during the Yes: refused, nothing started", async () => {
  const before = world({ runs: breakHistory(), st: { ...pomo(20), workingIds: [] } as unknown as Partial<Settings> });
  before.page.tick("tc"); before.fire(); before.answer("shown");
  before.v.st = { ...before.v.st, ...pomo(25) } as unknown as Partial<Settings>;
  before.answer("yes"); await before.settle();
  assert.deepEqual(before.writes, []);
  assert.equal(before.posts.at(-1).ok, false);
  const during = world({ runs: breakHistory(), st: { ...pomo(20), workingIds: [] } as unknown as Partial<Settings> });
  during.page.tick("tc"); during.fire(); during.answer("shown");
  during.during(() => { during.v.st = { ...during.v.st, ...pomo(5) } as unknown as Partial<Settings>; });
  during.answer("yes"); await during.settle();
  assert.deepEqual(during.writes, []);
  assert.equal(during.posts.at(-1).ok, false);
  // The phase changed (the break already running): refused too.
  const phase = world({ runs: breakHistory(), st: { ...pomo(20), workingIds: [] } as unknown as Partial<Settings> });
  phase.page.tick("tc"); phase.fire(); phase.answer("shown");
  phase.during(() => { phase.v.st = { ...phase.v.st, ...pomo(20, { phase: "short", id: "s" + NOW.toString(36) }) } as unknown as Partial<Settings>; });
  phase.answer("yes"); await phase.settle();
  assert.deepEqual(phase.writes, []);
});

await ok("gym Yes: only asks the Mac to open Gym; nothing is written", async () => {
  const m = R.emptyRuns("2026-11"), docs: [string, unknown][] = [];
  for (let i = 0; i < 5; i++) { const r = run("Outreach", "tb", i, 9, 25); m.r[R.runKey("tb", r.f)] = r; docs.push([`fw${i}`, { startedAt: new Date(D0 + i * DAY + 6 * H).toISOString(), endedAt: new Date(D0 + i * DAY + 7 * H).toISOString() }]); }
  for (let i = 5; i < 10; i++) { const r = run("Outreach", "tb", i, 9, 45); m.r[R.runKey("tb", r.f)] = r; }
  const w = world({ runs: m });
  for (const [id, data] of docs) w.v.docs.set(id, { id, kind: "fwork", data });
  w.page.work("tb"); w.fire();
  assert.equal(w.card().card.kind, "gym");
  w.answer("shown"); w.answer("yes"); await w.settle();
  assert.deepEqual(w.writes, []);
  assert.deepEqual(w.posts.at(-1), { type: "intelGym", v: 1, pid: w.card().card.pid });
});

await ok("the real write paths run the check inside the write and write the working set once", () => {
  const actions = readFileSync(new URL("../src/core/actions.ts", import.meta.url), "utf8");
  const swap = actions.slice(actions.indexOf("export async function swapWorkingOn"), actions.indexOf("// ---------- example tasks"));
  assert.match(swap, /await saveSettings\(\(current\) => \{\n    check\(\);/);
  assert.equal((swap.match(/saveSettings\(/g) || []).length, 1);
  assert.match(swap, /const next = swapWorking\(ids, off, on\);/);
  const pomodoro = readFileSync(new URL("../src/pomodoro.ts", import.meta.url), "utf8");
  const brk = pomodoro.slice(pomodoro.indexOf("export async function startBreakChecked"), pomodoro.indexOf("/** Saves the run when a phase ends"));
  assert.match(brk, /await saveSettings\(\(cur\) => \{\n    check\(\);/);
  assert.match(brk, /if \(!b \|\| b\.op !== op \|\| b\.len !== len\) throw new Error\("Break changed\."\);/);
  assert.deepEqual(F.swapWorking(["tb", "tx"], "tb", "ta"), ["ta", "tx"]);
  assert.deepEqual(F.swapWorking(["tx"], null, "ta"), ["ta", "tx"]);
  assert.deepEqual(F.swapWorking(["ta", "tx"], null, "ta"), ["ta", "tx"]);
});

console.log(`\n${n} passed`);
