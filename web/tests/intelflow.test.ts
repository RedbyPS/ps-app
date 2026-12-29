// Master Intelligence, from the vault to a card and back (core/intelflow.ts and the page glue src/intel.ts, Master 1.91): the tasks it may
// name, the page gates (locked, off, Time spent off, private, Do Not Disturb), a stale Yes refused (another prompt, the task done or
// moved, another account, a lock, the setting off, new history), Yes through Working on and the exact Pomodoro break, gym never
// inferred, and the triggers: only clicks here, never a sync, the Task API, a routine, an undo or a Yes. Synthetic data only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as F from "../src/core/intelflow.ts";
import * as R from "../src/core/intelrec.ts";
import type { Settings, Todo } from "../src/core/model.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
const MIN = 60_000, H = 60 * MIN, DAY = 24 * H;
const D0 = Date.parse("2026-11-02T00:00:00Z"), NOW = Date.parse("2026-12-10T12:00:00Z"), TZ = "UTC";
const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");

let seq = 0;
function run(title: string, id: string, day: number, h: number, m: number): R.TRun {
  const s = D0 + day * DAY + h * H, f = s + m * MIN, d = new Date(D0 + day * DAY);
  return { id, n: title, s, f, m, sp: [[s, f]], by: "t", tk: "t", d: d.toISOString().slice(0, 10), wd: d.getUTCDay(), pg: "main", ...(seq++ < 0 ? {} : {}) };
}
/** Emails (id ta) then Outreach (id tb) right after on 5 days (25 min), Outreach alone on 5 days (45 min). */
function history(): R.TRuns {
  const m = R.emptyRuns("2026-11");
  for (let i = 0; i < 5; i++) { const a = run("Emails", "ta", i, 9, 30), b = run("Outreach", "tb", i, 9.5 + 5 / 60, 25); m.r[R.runKey("ta", a.f)] = a; m.r[R.runKey("tb", b.f)] = b; }
  for (let i = 5; i < 10; i++) { const b = run("Outreach", "tb", i, 14, 45); m.r[R.runKey("tb", b.f)] = b; }
  return m;
}
const todo = (title: string, o: Partial<Todo> = {}): Todo => ({ title, type: "daily", done: false, order: 0, ...o });
function vault(o: { todos?: Record<string, Partial<Todo>>; st?: Partial<Settings>; runs?: R.TRuns[]; fwork?: unknown[]; status?: string; userId?: string } = {}): F.FlowView {
  const docs = new Map<string, { id: string; kind: string; data: unknown }>();
  const todos = o.todos ?? { ta: { title: "Emails" }, tb: { title: "Outreach" }, tc: { title: "Invoices" } };
  for (const [id, t] of Object.entries(todos)) docs.set(id, { id, kind: "todo", data: todo(t.title ?? id, t) });
  (o.runs ?? [history()]).forEach((r, i) => docs.set(`runs${i}`, { id: `runs${i}`, kind: "ttime", data: r }));
  (o.fwork ?? []).forEach((w, i) => docs.set(`fw${i}`, { id: `fw${i}`, kind: "fwork", data: w }));
  return { status: o.status ?? "unlocked", role: "owner", userId: o.userId ?? "acct-A", docs, st: o.st ?? {} };
}

ok("a click choosing Outreach: Emails first is suggested, from the same page's open tasks only", () => {
  const p = F.suggestFor(vault(), { kind: "work", id: "tb" }, NOW, TZ)!;
  assert.equal(p.found.kind, "before"); assert.equal(p.found.target.id, "ta"); assert.equal(p.page, "main"); assert.equal(p.account, "acct-A");
  // Emails done, scheduled, an example, in the AI Inbox, cleared, or on another page: never named.
  for (const t of [{ done: true }, { due: "2026-12-10T15:00" }, { deadline: { date: "2026-12-11" } }, { doOn: "2026-12-11" }, { sentTo: "2026-12-11" }, { example: true }, { aiInbox: true }, { clearedAt: "x" }, { type: "once" as const, group: "grpone" }] as Partial<Todo>[]) {
    const v = vault({ todos: { ta: { title: "Emails", ...t }, tb: { title: "Outreach" } }, st: { tmGroups: [{ id: "grpone", name: "G" }], tmPages: [{ id: "pagetwo", name: "Two", secs: ["g:grpone"] }] } as Partial<Settings> });
    assert.equal(F.suggestFor(v, { kind: "work", id: "tb" }, NOW, TZ), null, JSON.stringify(t));
  }
});

ok("a click ticking Emails: Outreach next; not while Outreach is being worked on, not for a task not ticked", () => {
  const v = vault({ todos: { ta: { title: "Emails", done: true }, tb: { title: "Outreach" } } });
  const p = F.suggestFor(v, { kind: "tick", id: "ta" }, NOW, TZ)!;
  assert.equal(p.found.kind, "next"); assert.equal(p.found.target.id, "tb");
  assert.equal(F.suggestFor(vault({ todos: { ta: { title: "Emails", done: true }, tb: { title: "Outreach" } }, st: { workingIds: ["tb"] } }), { kind: "tick", id: "ta" }, NOW, TZ), null);
  assert.equal(F.suggestFor(vault(), { kind: "tick", id: "ta" }, NOW, TZ), null);
});

ok("sparse history: no prompt", () => {
  const m = history();
  const few = { ...m, r: Object.fromEntries(Object.entries(m.r).slice(0, 8)) };
  assert.equal(F.suggestFor(vault({ runs: [few] }), { kind: "work", id: "tb" }, NOW, TZ), null);
  assert.equal(F.suggestFor(vault({ runs: [] }), { kind: "work", id: "tb" }, NOW, TZ), null);
});

ok("the page gates: locked, a client, off, Time spent off, private mode, Do Not Disturb on the island", () => {
  assert.equal(F.pageGate(vault(), true, false), true);
  assert.equal(F.pageGate(vault({ status: "locked" }), true, false), false);
  assert.equal(F.pageGate({ ...vault(), role: "client" }, true, false), false);
  assert.equal(F.pageGate(vault(), false, false), false);   // the setting off, or Time spent off (core/timesave.ts intelOn)
  assert.equal(F.pageGate(vault({ st: { privateMode: true } as Partial<Settings> }), true, false), false);
  assert.equal(F.pageGate(vault(), true, true), false);
  // The page's own gate is what src/intel.ts uses before a card and again at a Yes.
  // The page's own gate is what core/intelpage.ts uses at the look, before history, and inside a Yes write (tests/intelpage.test.ts).
  const core = src("core/intelpage.ts");
  assert.match(core, /const gates = \(v: F\.FlowView, now: number\) => F\.pageGate\(v, d\.enabled\(\), d\.dnd\(now\)\);/);
  assert.equal((core.match(/gates\(v, /g) || []).length, 3);
  const glue = src("intel.ts");
  assert.match(glue, /enabled: \(\) => \{ const s = vaultStore\.get\(\); return s\.status === "unlocked" && intelOn\(s\); \},/);
  assert.match(glue, /dnd: \(now\) => dndMutes\(st\(\)\.dnd, "island", now\),/);
});

ok("a Yes checked again: the same prompt on the same vault focuses the task; anything stale is refused", () => {
  const v = vault();
  const p = F.suggestFor(v, { kind: "work", id: "tb" }, NOW, TZ)!;
  assert.deepEqual(F.verdictYes(p, p.pid, vault({ st: { workingIds: ["tb"] } }), true, NOW, TZ), { ok: true, act: "focus", task: "ta", off: "tb" });
  assert.deepEqual(F.verdictYes(p, p.pid, v, true, NOW, TZ), { ok: true, act: "focus", task: "ta", off: null });
  const no = (why: string, x: F.Verdict) => assert.deepEqual(x, { ok: false, why });
  no("stale", F.verdictYes(p, "another-prompt", v, true, NOW, TZ));
  no("vault", F.verdictYes(p, p.pid, vault({ userId: "acct-B" }), true, NOW, TZ));
  no("vault", F.verdictYes(p, p.pid, vault({ status: "locked" }), true, NOW, TZ));
  no("off", F.verdictYes(p, p.pid, v, false, NOW, TZ));
  no("private", F.verdictYes(p, p.pid, vault({ st: { privateMode: true } as Partial<Settings> }), true, NOW, TZ));
  no("task", F.verdictYes(p, p.pid, vault({ todos: { ta: { title: "Emails", done: true }, tb: { title: "Outreach" } } }), true, NOW, TZ));
  no("task", F.verdictYes(p, p.pid, vault({ todos: { ta: { title: "Emails (renamed)" }, tb: { title: "Outreach" } } }), true, NOW, TZ));
  no("task", F.verdictYes(p, p.pid, vault({ todos: { tb: { title: "Outreach" } } }), true, NOW, TZ));
  no("page", F.verdictYes(p, p.pid, vault({ todos: { ta: { title: "Emails", type: "once", group: "grpone" }, tb: { title: "Outreach" } }, st: { tmGroups: [{ id: "grpone", name: "G" }], tmPages: [{ id: "pagetwo", name: "Two", secs: ["g:grpone"] }] } as Partial<Settings> }), true, NOW, TZ));
  // New history since the card: another run of Outreach makes it a different prompt.
  const more = history(); const x = run("Outreach", "tb", 20, 14, 44); more.r[R.runKey("tb", x.f)] = x;
  no("stale", F.verdictYes(p, p.pid, vault({ runs: [more] }), true, NOW, TZ));
});

ok("break Yes: only when a Pomodoro break of exactly the offered length is there to start; else refused", () => {
  const m = history();
  // Make it a break claim instead: 5 runs of Outreach right after a 20 minute break, 5 straight after Emails.
  const b = R.emptyRuns("2026-11");
  for (let i = 0; i < 5; i++) { b.b[`s${i}`] = { s: D0 + i * DAY + 9 * H, e: D0 + i * DAY + 9 * H + 20 * MIN, len: 20, ph: "short" }; const r = run("Outreach", "tb", i, 9 + 25 / 60, 25); b.r[R.runKey("tb", r.f)] = r; }
  for (let i = 5; i < 10; i++) { const a = run("Emails", "ta", i, 9, 30), r = run("Outreach", "tb", i, 9.5 + 5 / 60, 45); b.r[R.runKey("ta", a.f)] = a; b.r[R.runKey("tb", r.f)] = r; }
  void m;
  const v = (st: Partial<Settings>) => vault({ runs: [b], todos: { tc: { title: "Invoices", done: true }, tb: { title: "Outreach" } }, st });
  const p = F.suggestFor(v({}), { kind: "tick", id: "tc" }, NOW, TZ)!;
  assert.equal(p.found.kind, "break"); assert.equal(p.found.len, 20);
  const work = (len: number, extra: object = {}) => ({ pomodoro: { on: true, work: 25, short: len, long: 30, rounds: 4, auto: true, sound: true, clock: false }, pomoRun: { id: "w" + (NOW - 5 * MIN).toString(36), phase: "work", done: 0, endsAt: NOW + 20 * MIN, left: null, wait: false, back: null, ...extra } }) as unknown as Partial<Settings>;
  assert.deepEqual(F.verdictYes(p, p.pid, v(work(20)), true, NOW, TZ), { ok: true, act: "break", op: "skip", len: 20 });
  assert.deepEqual(F.verdictYes(p, p.pid, v(work(5)), true, NOW, TZ), { ok: false, why: "nobreak" });
  assert.deepEqual(F.verdictYes(p, p.pid, v({}), true, NOW, TZ), { ok: false, why: "nobreak" });   // no Pomodoro running
  const waiting = { pomodoro: { on: true, work: 25, short: 20, long: 30, rounds: 4, auto: false, sound: true, clock: false }, pomoRun: { id: "s" + NOW.toString(36), phase: "short", done: 1, endsAt: 0, left: 20 * MIN, wait: true, back: null } } as unknown as Partial<Settings>;
  assert.deepEqual(F.verdictYes(p, p.pid, v(waiting), true, NOW, TZ), { ok: true, act: "break", op: "begin", len: 20 });
  assert.deepEqual(F.breakNow({ pomodoro: { on: false } } as unknown as Partial<Settings>, NOW), null);
});

ok("gym: only finished workouts from Fitness; with none on record there is never a gym suggestion; Yes opens Gym only", () => {
  const m = R.emptyRuns("2026-11"), fwork: unknown[] = [];
  for (let i = 0; i < 5; i++) { const r = run("Outreach", "tb", i, 9, 25); m.r[R.runKey("tb", r.f)] = r; fwork.push({ startedAt: new Date(D0 + i * DAY + 6 * H).toISOString(), endedAt: new Date(D0 + i * DAY + 7 * H).toISOString() }); }
  for (let i = 5; i < 10; i++) { const r = run("Outreach", "tb", i, 9, 45); m.r[R.runKey("tb", r.f)] = r; }
  const p = F.suggestFor(vault({ runs: [m], fwork }), { kind: "work", id: "tb" }, NOW, TZ)!;
  assert.equal(p.found.kind, "gym");
  assert.deepEqual(F.verdictYes(p, p.pid, vault({ runs: [m], fwork }), true, NOW, TZ), { ok: true, act: "gym" });
  assert.equal(F.suggestFor(vault({ runs: [m] }), { kind: "work", id: "tb" }, NOW, TZ), null);
  // Workouts started and never finished are not workouts.
  assert.equal(F.suggestFor(vault({ runs: [m], fwork: fwork.map((w) => ({ startedAt: (w as { startedAt: string }).startedAt })) }), { kind: "work", id: "tb" }, NOW, TZ), null);
  // The Mac opens Gym in the Tab list: the page only asks; nothing is logged or started.
  assert.match(src("core/intelpage.ts"), /if \(v\.act === "gym"\) \{ d\.post\(B\.gymMessage\(pid\)\); return; \}/);
  assert.match(src("fitness/fitask.ts"), /__psOpenGym = \(\) => askFitness\("gym"\)/);
});

ok("triggers: only a click here; never a sync, the Task API, a widget, a routine, an undo, an import, a page load or a Yes", () => {
  const actions = src("core/actions.ts");
  // The only two places that report, each behind its own click marker.
  assert.equal((actions.match(/humanTick\(/g) || []).length, 1);
  assert.equal((actions.match(/humanWork\(/g) || []).length, 1);
  assert.match(actions, /if \(p\.done && o\?\.tap\) humanTick\(id\);/);
  assert.match(actions, /if \(by === "t" && !quiet\) humanWork\(id\);/);
  // A tap is set only by the click paths.
  const tapped = ["master.ts", "island.ts", "views/Todo.tsx", "views/Today.tsx", "views/TaskMap.tsx"];
  for (const f of tapped) assert.match(src(f), /toggleTodo\([^)]*, true\)|tap: true/, f);
  for (const f of ["taskapi.ts", "core/widgetenv.ts", "remwatch.ts", "mailcards.ts", "core/crmstore.ts", "core/clientsact.ts", "core/importer.ts", "core/vault.ts"]) {
    assert.doesNotMatch(src(f), /tap: true|toggleTodo\([^)]*, true\)|humanTick|humanWork/, f);
  }
  // The island's Undo re-ticks without a tap; a routine starts Working on as "r"; the Task API never goes through setWorkingOn.
  assert.match(src("island.ts"), /void toggleTodo\(d\.id\)\.then\(/);
  assert.match(src("routinewatch.ts"), /\} \}, "r"\);/);
  assert.doesNotMatch(src("taskapi.ts"), /setWorkingOn\(/);
  // A Yes is quiet; the page only looks after a hook, and a vault change only ever cancels.
  const glue = src("intel.ts"), core = src("core/intelpage.ts");
  // A Yes writes through swapWorkingOn (one write, no Working on hook) or the checked break start; never setWorkingOn.
  assert.doesNotMatch(glue + core, /setWorkingOn\(/);
  assert.match(glue, /setIntelHooks\(\{ tick: p\.tick, work: p\.work \}\);/);
  assert.equal((core.match(/look\(/g) || []).length, 3);   // its definition and the two hooks
  assert.match(glue, /vaultStore\.subscribe\(\(\) => p\.changed\(\)\);/);
});

ok("off, lock, sign out, another account or private mode: any card or evidence view is cancelled at once", () => {
  const glue = src("core/intelpage.ts");
  assert.match(glue, /const sessionKey = \(v: F\.FlowView\) => `\$\{v\.status\}\|\$\{v\.role\}\|\$\{v\.userId\}\|\$\{v\.status === "unlocked" && d\.enabled\(\)\}\|\$\{!!v\.st\.privateMode\}`;/);
  assert.match(glue, /if \(pending\) \{ pending = null; d\.post\(B\.cancelMessage\(null\)\); \}/);
  // A stale click (no prompt out, or another one) is refused with nothing changed.
  assert.match(glue, /if \(!p \|\| p\.pid !== a\.pid \|\| d\.acctHash\(p\.account\) !== a\.acct\) \{ if \(a\.act === "yes"\) d\.post\(B\.doneMessage\(a\.pid, false\)\); return true; \}/);
});

console.log(`\n${n} passed`);
