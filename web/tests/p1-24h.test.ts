// Run: node --experimental-strip-types tests/p1-24h.test.ts
// Master 1.90 (src/core/duealerts.ts p1TimingOf, p1LeadOf; src/duewatch.ts): a Priority 1 task has one automatic alert, its
// Priority 1 alarm, and in the "24 hour timer" timing that alarm rings once, 50 minutes (editable) before the task's own 24
// hours run out. The 14 Dec 2026 sequence replayed with FICTIONAL tasks only: four Priority 1 tasks set before sleep (one
// whose 3 hour nag window would have opened at 20:42, three at 21:00), a Lullaby wake about 21:10, the developer's day end at 12:00
// Dubai. No names, no real data.
import assert from "node:assert/strict";
const R = await import("../src/core/remind.ts");
const D = await import("../src/core/duealerts.ts");
const C = await import("../src/core/daycount.ts");
const { setRepeatP1Gate } = await import("../src/core/repeatp1.ts");
const { setScheduledGate, withoutWaiting } = await import("../src/core/scheduled.ts");
const { carrySettings } = await import("../src/core/keepunknown.ts");
const { mergeSettings, settingsWrite } = await import("../src/core/cardsync.ts");

let n = 0;
const ok = (name: string, fn: () => unknown) => { fn(); n++; console.log("ok -", name); };
const TB = "Asia/Dubai";
const tb = (day: string, hm: string) => Date.parse(`${day}T${hm}:00+04:00`);
const iso = (t: number) => new Date(t).toISOString();
const M = 60_000, H = 60 * M;
const noon = C.cleanCd({ mode: "daily", at: "12:00" });
const midnight = C.cleanCd({ mode: "daily", at: "00:00" });
type Timing = import("../src/core/duealerts.ts").P1Timing | undefined;
const ctxAt = (now: number, p1Timing: Timing, p = noon) => ({
  now, tz: TB, listTz: TB, p1Timing, dayEndAfter: (t: number) => C.nextEnd(p, TB, t), dayEndAtOrBefore: (t: number) => C.prevEnd(p, TB, t),
});
const todo = (id: string, d: Record<string, unknown>) => ({ id, data: { title: `Task ${id}`, type: "once", done: false, ...d } });

// ---------- the four Priority 1 tasks, set before sleep (fictional) ----------
// 24 hours from 23:42 on 13 Dec ends 23:42 on 14 Dec: its old nag window was 20:42 to 23:42. The other three became Priority 1
// at 00:00 on 14 Dec: windows 21:00 to 00:00.
const P1S = [
  todo("pa", { p1: true, p1Since: iso(tb("2026-12-13", "23:42")) }),
  todo("pb", { p1: true, p1Since: iso(tb("2026-12-14", "00:00")) }),
  todo("pc", { p1: true, p1Since: iso(tb("2026-12-14", "00:00")) }),
  todo("pd", { p1: true, p1Since: iso(tb("2026-12-14", "00:00")) }),
];
const ORDINARY = todo("od", { due: "2026-12-15" });   // an ordinary task dated tomorrow: its window 09:00 to 12:00 on 15 Dec
const LATE = todo("ol", { due: "2026-12-14" });       // an ordinary task due at 12:00 today, not done: overdue at 21:10
const WAKE = tb("2026-12-14", "21:10");

/** Everything the planner (src/duewatch.ts duePlan) hands the shells at `now`, for the developer's account or another one. */
function plan(now: number, o: { red?: boolean; st?: Record<string, unknown>; rec?: import("../src/core/remind.ts").RemindRec | null; todos?: ReturnType<typeof todo>[]; p?: typeof noon; extra?: import("../src/core/duealerts.ts").DueTask[] } = {}) {
  const red = o.red ?? true, rec = o.rec ?? null, st = o.st ?? {};
  const ctx = ctxAt(now, D.p1TimingOf(st, red), o.p ?? noon);
  const tasks = D.dueTasks(o.todos ?? [...P1S, ORDINARY, LATE], ctx, o.extra ?? []);
  const own = new Set((rec?.list ?? []).filter((r) => r.task && r.on).map((r) => r.task!));
  const nags = D.dueNagItems(tasks, rec, red, ctx, { ownTaskReminders: own });
  const p1 = D.dueP1Items(tasks, rec, red, ctx, { lead: D.p1LeadOf(st, rec, red) });
  return { tasks, nags, ...p1 };
}
const hm = (t: number) => new Date(t).toLocaleTimeString("en-GB", { timeZone: TB, hour: "2-digit", minute: "2-digit" });

// ---------- the 14 Dec sequence, 24 hour timer (the developer's default) ----------
ok("wake at 21:10: no due nag for any Priority 1 task, one Priority 1 alarm each at its 24 hours minus 50 minutes", () => {
  const x = plan(WAKE);
  assert.deepEqual(x.nags.map((i) => i.task).filter((t) => t!.startsWith("p")), [], "no nag for a Priority 1 task");
  assert.deepEqual(x.items.map((i) => [i.task, i.at, i.until]), [
    ["pa", "22:52", "23:42"], ["pb", "23:10", "00:00"], ["pc", "23:10", "00:00"], ["pd", "23:10", "00:00"],
  ]);
  assert.deepEqual(x.rings.map((r) => [hm(r.at), r.text]), [
    ["22:52", "50 mins left: Task pa"], ["23:10", "50 mins left: Task pb"], ["23:10", "50 mins left: Task pc"], ["23:10", "50 mins left: Task pd"],
  ]);
  assert.equal(new Set(x.items.map((i) => i.id)).size, 4, "four different alarms");
});
ok("the ordinary tasks keep their nag: the overdue one at once, tomorrow's in its 3 hour window, words and snooze as before", () => {
  const x = plan(WAKE);
  assert.deepEqual(x.nags.map((i) => [i.task, i.pill, i.at, i.snooze]), [["od", "Due today", "09:00", 15], ["ol", "Overdue", "12:00", 15]], "tomorrow's planned for 09:00, the overdue one open since 12:00 (so it shows now)");
  const y = plan(tb("2026-12-15", "09:30"), { todos: [ORDINARY] });
  assert.deepEqual(y.nags.map((i) => [i.task, i.at, i.until, i.pill, i.snooze, i.text]), [["od", "09:00", "12:00", "Due today", 15, "Task od"]]);
});
ok("the 50 minute lead is not the 15 minute snooze: the alarm keeps its own 5 minute Later, the nag its 15", () => {
  const x = plan(WAKE);
  for (const i of x.items) { assert.equal(i.snooze, 5); assert.equal(i.one, true); assert.equal(i.ring, true); assert.equal(i.click, false); }
  assert.equal(D.dueCfgOf(null, true).nag.snooze, 15);
  assert.equal(D.p1LeadOf({}, null, true), 50);
});
ok("minute by minute from the wake to 13:00 next day (past midnight and the noon day end): each task rings once, nothing comes back", () => {
  const seen = new Map<string, Set<string>>();   // task -> alarm ids
  const ringAt = new Map<string, number>();
  for (let t = WAKE; t <= tb("2026-12-15", "13:00"); t += M) {
    const x = plan(t);
    assert.equal(new Set(x.items.map((i) => i.id)).size, x.items.length, `no id twice at ${hm(t)}`);
    assert.equal(new Set(x.items.map((i) => i.task)).size, x.items.length, `one alarm per task at ${hm(t)}`);
    assert.ok(!x.nags.some((i) => i.task!.startsWith("p")), `no Priority 1 nag at ${hm(t)}`);
    for (const r of x.rings) {
      const task = x.items.find((i) => i.id === r.id)!.task!;
      if (!seen.has(task)) seen.set(task, new Set());
      seen.get(task)!.add(r.id);
      if (ringAt.has(r.id)) assert.equal(ringAt.get(r.id), r.at, "the ring time never moves"); else ringAt.set(r.id, r.at);
    }
    if (t >= tb("2026-12-15", "00:00")) assert.deepEqual(x.items, [], `after every 24 hours ran out nothing at ${hm(t)}`);
  }
  assert.deepEqual([...seen.keys()].sort(), ["pa", "pb", "pc", "pd"]);
  for (const ids of seen.values()) assert.equal(ids.size, 1, "one alarm id per task, the whole night");
});
ok("a missed Priority 1 never returns: not at midnight, not as new daily windows, not at the next day end", () => {
  for (const t of [tb("2026-12-14", "23:43"), tb("2026-12-15", "00:00"), tb("2026-12-15", "00:01"), tb("2026-12-15", "09:00"), tb("2026-12-15", "11:30"), tb("2026-12-15", "12:01")]) {
    const x = plan(t, { todos: P1S });
    const live = t < tb("2026-12-15", "00:00") ? ["pb", "pc", "pd"] : [];
    assert.deepEqual([x.tasks.map((k) => k.id), x.nags, x.items.map((i) => i.task), x.rings.length], [live, [], live, live.length], hm(t));
  }
  // The same with a midnight day end (someone else's day): still nothing after the 24 hours.
  const y = plan(tb("2026-12-15", "00:01"), { todos: P1S, p: midnight });
  assert.deepEqual([y.nags, y.items], [[], []]);
});
ok("an alarm acknowledged at 22:53 stays quiet past midnight; the others still ring", () => {
  const x = plan(tb("2026-12-14", "22:53"));
  const a = x.rings.find((r) => hm(r.at) === "22:52")!;
  const rec = R.applyAct(R.emptyRemind(), { id: a.id, act: "done", day: a.day, at: tb("2026-12-14", "22:53"), by: "mac" })!;
  for (const t of [tb("2026-12-14", "22:54"), tb("2026-12-14", "23:30"), tb("2026-12-14", "23:59")]) {
    const y = plan(t, { rec });
    assert.ok(!y.rings.some((r) => r.id === a.id), "acknowledged: no ring");
    assert.equal(y.items.find((i) => i.id === a.id)?.done ?? "", t < tb("2026-12-14", "23:42") ? a.day : "");
  }
});

// ---------- the day end rule (kept for everyone who uses it) ----------
ok("day end timing: the 1.73 times exactly (24 hours, next day end or date, the soonest; the saved or 60 minute lead)", () => {
  const st = { dueP1Timing: "dayend" };
  const x = plan(WAKE, { st });
  assert.deepEqual(x.items.map((i) => [i.task, i.at, i.until]), [["pa", "22:42", "23:42"], ["pb", "23:00", "00:00"], ["pc", "23:00", "00:00"], ["pd", "23:00", "00:00"]]);
  // Unset timing is the old dueTasks: the same tasks, the same moments.
  const all = [...P1S, ORDINARY, LATE];
  for (const t of [WAKE, tb("2026-12-15", "00:30"), tb("2026-12-15", "10:00")]) {
    assert.deepEqual(D.dueTasks(all, ctxAt(t, "dayend")), D.dueTasks(all, ctxAt(t, undefined)));
  }
});
ok("day end timing: a missed Priority 1 comes back before the next day end, as it always did", () => {
  const x = plan(tb("2026-12-15", "00:30"), { st: { dueP1Timing: "dayend" }, todos: P1S });
  assert.deepEqual(x.items.map((i) => [i.task, i.at, i.until]), [["pa", "11:00", "12:00"], ["pb", "11:00", "12:00"], ["pc", "11:00", "12:00"], ["pd", "11:00", "12:00"]]);
});
ok("day end timing still has one alert per Priority 1 task: the alarm, no nag (the double prompt fix)", () => {
  const x = plan(WAKE, { st: { dueP1Timing: "dayend" } });
  assert.deepEqual(x.nags.map((i) => i.task), ["od", "ol"]);
});
ok("with the Priority 1 alarm switched off a Priority 1 task keeps its nag (never left with no alert)", () => {
  const rec = D.patchDue(R.emptyRemind(), true, { p1: { on: false } }, 1);
  const x = plan(WAKE, { rec, st: { dueP1Timing: "dayend" } });
  assert.deepEqual(x.items, []);
  assert.deepEqual(x.nags.map((i) => i.task).sort(), ["od", "ol", "pa", "pb", "pc", "pd"]);
  const y = plan(WAKE, { rec });   // 24 hour timer: the nag runs to the end of its 24 hours only
  assert.deepEqual(y.nags.filter((i) => i.task!.startsWith("p")).map((i) => [i.task, i.at, i.until]), [["pa", "20:42", "23:42"], ["pb", "21:00", "00:00"], ["pc", "21:00", "00:00"], ["pd", "21:00", "00:00"]]);
});

// ---------- the setting and the lead ----------
ok("defaults: the 24 hour timer for the developer's account, the day end rule for everyone else; a saved choice always wins", () => {
  assert.equal(D.p1TimingOf(null, true), "24h");
  assert.equal(D.p1TimingOf({}, false), "dayend");
  assert.equal(D.p1TimingOf({ dueP1Timing: "dayend" }, true), "dayend");
  assert.equal(D.p1TimingOf({ dueP1Timing: "24h" }, false), "24h");
  for (const bad of [5, "", "24H", null, {}, "day end"]) { assert.equal(D.p1TimingOf({ dueP1Timing: bad }, true), "24h"); assert.equal(D.p1TimingOf({ dueP1Timing: bad }, false), "dayend"); }
  // Another account with nothing switched on still gets nothing (its defaults are off, as before).
  const x = plan(WAKE, { red: false });
  assert.deepEqual([x.nags, x.items, x.rings], [[], [], []]);
});
ok("the lead: a saved 1.90 lead wins, else any saved 1.73 lead (60 included), else 50; nothing saved is rewritten", () => {
  assert.equal(D.p1LeadOf({ dueP1Lead: 30 }, null, true), 30);
  assert.equal(D.p1LeadOf({ dueP1Lead: 2 }, null, true), 5, "clamped like the old lead");
  assert.equal(D.p1LeadOf({ dueP1Lead: "x" }, null, true), 50);
  const picked = D.patchDue(R.emptyRemind(), true, { lead: 120 }, 1);
  const before = JSON.stringify(picked);
  assert.equal(D.p1LeadOf({}, picked, true), 120, "picked before 1.90 (not the old default)");
  assert.equal(D.p1LeadOf({ dueP1Lead: 50 }, picked, true), 50);
  const copied = D.patchDue(R.emptyRemind(), true, { hours: 2 }, 1);   // a 1.73 save copies the 60 minute default in
  assert.equal(copied.due!.lead, 60);
  assert.equal(D.p1LeadOf({}, copied, true), 60, "a saved legacy 60 carries over (manager decision)");
  assert.equal(D.p1LeadOf({}, R.emptyRemind(), true), 50, "a record with no due settings: no lead saved, 50");
  assert.equal(D.p1LeadOf({ dueP1Lead: 50 }, copied, true), 50, "a saved 1.90 lead wins over the legacy 60");
  assert.equal(D.p1LeadOf({ dueP1Timing: "dayend" }, picked, true), 120, "day end timing: its own saved lead");
  assert.equal(D.p1LeadOf({ dueP1Timing: "dayend", dueP1Lead: 50 }, copied, true), 60, "day end timing ignores the 24 hour lead");
  assert.equal(JSON.stringify(picked), before, "the record is never changed");
  const x = plan(WAKE, { st: { dueP1Lead: 30 } });
  assert.deepEqual(x.items.map((i) => i.at), ["23:12", "23:30", "23:30", "23:30"]);
});

ok("paired: a persisted legacy lead of 60 rings 60 before in 24 hour mode, an unset lead 50 before", () => {
  const legacy60 = R.cleanRemind(JSON.parse('{"v":1,"list":[],"state":{},"gone":{},"at":5,"due":{"nag":{"id":"duenag","on":true},"p1":{"id":"duep1","alarm":true,"on":true},"hours":3,"lead":60,"edited":4}}'));
  const before = JSON.stringify(legacy60);
  const withSaved = plan(WAKE, { rec: legacy60 });
  assert.deepEqual(withSaved.items.map((i) => [i.task, i.at]), [["pa", "22:42"], ["pb", "23:00"], ["pc", "23:00"], ["pd", "23:00"]]);
  assert.equal(withSaved.rings[0].text, "1 hour left: Task pa");
  const unset = plan(WAKE, { rec: null });
  assert.deepEqual(unset.items.map((i) => [i.task, i.at]), [["pa", "22:52"], ["pb", "23:10"], ["pc", "23:10"], ["pd", "23:10"]]);
  const noDue = plan(WAKE, { rec: R.emptyRemind() });
  assert.deepEqual(noDue.items.map((i) => i.at), ["22:52", "23:10", "23:10", "23:10"]);
  assert.equal(JSON.stringify(legacy60), before, "the legacy record is not rewritten");
});
ok("paired: a persisted non-60 legacy lead carries over; a saved dueP1Lead takes precedence over it", () => {
  const legacy90 = D.patchDue(R.emptyRemind(), true, { lead: 90 }, 1);
  assert.deepEqual(plan(WAKE, { rec: legacy90 }).items.map((i) => i.at), ["22:12", "22:30", "22:30", "22:30"]);
  assert.deepEqual(plan(WAKE, { rec: legacy90, st: { dueP1Lead: 50 } }).items.map((i) => i.at), ["22:52", "23:10", "23:10", "23:10"]);
  assert.deepEqual(plan(WAKE, { rec: legacy90, st: { dueP1Lead: 15 } }).items.map((i) => i.at), ["23:27", "23:45", "23:45", "23:45"]);
  assert.equal(legacy90.due!.lead, 90, "untouched");
});

// ---------- scheduled, Clients and repeating Priority 1 ----------
ok("a scheduled Priority 1 task waits for its day, then rings 50 minutes before its 24 hours from that day's start", () => {
  setScheduledGate(() => true);
  try {
    const later = todo("ps", { p1: true, due: "2026-12-16" });
    assert.deepEqual(withoutWaiting([later], "2026-12-14").map((d) => d.id), [], "waits on the 14th");
    const landed = todo("ps", { p1: true, due: "2026-12-16", p1Since: iso(tb("2026-12-16", "00:00")) });
    const x = plan(tb("2026-12-16", "08:00"), { todos: [landed] });
    assert.deepEqual([x.nags, x.items.map((i) => [i.task, i.at, i.until])], [[], [["ps", "23:10", "00:00"]]]);
  } finally { setScheduledGate(null); }
});
ok("Clients: a client's Priority 1 task has only its alarm; a client's ordinary task keeps its nag", () => {
  const cp1 = todo("cp", { p1: true, clientId: "client01", p1Since: iso(tb("2026-12-14", "00:00")) });
  const extra = [{ id: "cx", title: "Task cx", kind: "client" as const, dueAt: tb("2026-12-15", "12:00") }];
  const x = plan(tb("2026-12-15", "09:30"), { todos: [cp1], extra });
  assert.deepEqual(x.nags.map((i) => i.task), ["cx"]);
  const y = plan(WAKE, { todos: [cp1] });
  assert.deepEqual([y.nags, y.items.map((i) => [i.task, i.at])], [[], [["cp", "23:10"]]]);
});
ok("a repeating Priority 1 task: its 24 hours from 00:00 on its day, one alarm, no nag, nothing after its day", () => {
  setRepeatP1Gate(() => true);
  try {
    const rep = todo("pr", { type: "daily", p1: true, repeat: { every: 1, unit: "month", from: "2026-12-14" }, due: "2026-12-14" });
    const x = plan(WAKE, { todos: [rep] });
    assert.deepEqual([x.nags, x.items.map((i) => [i.task, i.at, i.until])], [[], [["pr", "23:10", "00:00"]]]);
    const y = plan(tb("2026-12-15", "00:30"), { todos: [rep] });
    assert.deepEqual([y.nags, y.items], [[], []]);
    const z = plan(tb("2026-12-15", "00:30"), { todos: [rep], st: { dueP1Timing: "dayend" } });
    assert.deepEqual(z.items.map((i) => [i.task, i.at]), [["pr", "11:00"]], "the day end rule as before");
  } finally { setRepeatP1Gate(null); }
});
ok("a reminder someone put on a Priority 1 task themselves is untouched and still planned", () => {
  const r = { ...R.newReminder("own00001", 1), task: "pa", date: "2026-12-14", at: "21:00", until: "23:00", on: true };
  const rec = R.addTaskReminder(R.emptyRemind(), r, 1);
  assert.equal(rec.list.length, 1);
  assert.ok(R.remPlan(rec, true).items.some((i) => i.id === "own00001" && i.task === "pa"));
  const x = plan(WAKE, { rec });
  assert.equal(x.items.filter((i) => i.task === "pa").length, 1, "and its Priority 1 alarm as before");
});

// ---------- compatibility ----------
ok("what older Macs and phones get has the same shape as before (no new fields)", () => {
  const x = plan(WAKE);
  assert.deepEqual(Object.keys(x.items[0]).sort(), ["accent", "at", "bg", "click", "date", "days", "done", "id", "ink", "later", "on", "one", "open", "pill", "ring", "snooze", "snoozeUntil", "sound", "stateAt", "task", "text", "tz", "until", "vol", "word", "yes"].sort());
  assert.deepEqual(Object.keys(x.rings[0]).sort(), ["accent", "at", "bg", "day", "id", "ink", "later", "one", "text", "title", "word", "yes"].sort());
  assert.match(x.items[0].id, R.AUTO_ID);
});
ok("a reminders record from 1.89 reads the same and is not rewritten", () => {
  const old = { v: 1, list: [], state: {}, gone: {}, at: 5, due: { nag: { id: "duenag", on: true }, p1: { id: "duep1", alarm: true, on: true }, hours: 3, lead: 60, edited: 4 }, auto: { pabcdefghijk: { done: "2026-12-13", at: 3 } } };
  const a = R.cleanRemind(JSON.parse(JSON.stringify(old)));
  const b = R.cleanRemind(JSON.parse(JSON.stringify(a)));
  assert.deepEqual(a, b);
  assert.equal(a.due!.lead, 60);
  assert.ok(!("dueP1Timing" in (a.due as object)) && !("dueP1Lead" in (a.due as object)));
});
ok("old synced settings still parse; a 1.89 device saving its settings keeps the 1.90 choice", () => {
  const DEFAULTS = { ownerName: "Owner", autoLockMin: 15, autoReset: "off", theme: "system" } as any;
  const v189 = JSON.parse('{"ownerName":"Sam","theme":"dark","tmHomeTz":"Asia/Dubai"}');
  assert.equal(D.p1TimingOf(v189, true), "24h");
  assert.equal(D.p1TimingOf(v189, false), "dayend");
  assert.equal(D.p1LeadOf(v189, null, true), 50);
  const server = { ...v189, dueP1Timing: "dayend", dueP1Lead: 30 };
  const w = settingsWrite(v189, carrySettings(v189, { theme: "light" }), DEFAULTS, true);
  const sent = JSON.parse(JSON.stringify(mergeSettings(w.data, server, new Set(w.changed), {})));
  assert.equal(sent.theme, "light");
  assert.equal(sent.dueP1Timing, "dayend");
  assert.equal(sent.dueP1Lead, 30);
});

console.log(`p1-24h: ${n} passed`);
