// Run: node --experimental-strip-types tests/repeatp1.test.ts
// Repeating tasks in Priority 1 (Master 1.83, core/repeatp1.ts, feature "repeat-p1"): a monthly (weekly, yearly) task can be Priority 1,
// shows there from its day, leaves it when ticked, comes back on its next day after the Reset; its P1 clock counts from its day;
// every day tasks can be Priority 1 as of 1.86; the switch off keeps the earlier behavior. FICTIONAL data only.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { REPEAT_P1_FEATURE, apiRepeat, canBeP1, isRepeatP1, moveKind, repeatP1Start, setRepeatP1Gate, titleWarning } from "../src/core/repeatp1.ts";
import { accepts, planMove, tabLists } from "../src/core/groups.ts";
import { readDailyPriority, resetPatch, tickPatch, writeDailyPriority, type Repeat } from "../src/core/repeat.ts";
import { isCompleted, completedList, resurrectList, listPrefs } from "../src/core/completed.ts";
import { dueTasks, p1OwnStamps } from "../src/core/duealerts.ts";
import { p1Deadline } from "../src/core/daycount.ts";
import { p1Clockable } from "../src/core/squadp1.ts";
import { isOverdue } from "../src/core/overdue.ts";
import { planReset } from "../src/core/resetplan.ts";
import { setSchedWall } from "../src/core/scheduled.ts";
import { addShape, quickDefaults } from "../src/core/quickadd.ts";
import { listMoveTarget } from "../src/core/lists.ts";
import { islandState } from "../src/core/island.ts";
import type { Doc, Todo } from "../src/core/model.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
const doc = (id: string, data: Partial<Todo>): Doc<Todo> => ({ id, ws: null, kind: "todo", author: null, updatedAt: null,
  data: { title: id, type: "once", done: false, order: 0, createdAt: "2026-10-01T08:00:00.000Z", ...data } as Todo });
const MONTH6: Repeat = { every: 1, unit: "month", from: "2026-12-06" };
const inv = (x: Partial<Todo> = {}) => doc("inv", { type: "daily", repeat: MONTH6, due: "2026-12-06", p1: true, order: 3, ...x });
const on = (fn: () => void) => { setRepeatP1Gate(() => true); try { fn(); } finally { setRepeatP1Gate(null); } };
const off = (fn: () => void) => { setRepeatP1Gate(() => false); try { fn(); } finally { setRepeatP1Gate(null); } };
const ids = (l: Doc<Todo>[]) => l.map((d) => d.id);
const TZ = "Asia/Dubai";

ok("1.85 title edits preserve daily Priority 1 and 1.86 can still switch it off", () => {
  const made = writeDailyPriority(doc("daily", { type: "daily", p1: true }).data);
  assert.equal(made.dailyP1, true);
  // 1.85 merges the edited title and p1=false into the existing record.
  const oldEdit = { ...made, title: "New title", p1: false };
  const loaded = readDailyPriority(oldEdit);
  assert.equal(loaded.title, "New title");
  assert.equal(loaded.p1, true);
  on(() => assert.deepEqual(ids(tabLists([{ ...doc("daily", {}), data: loaded }], [], "2026-12-09").p1), ["daily"]));
  const unchecked = writeDailyPriority({ ...loaded, p1: false });
  assert.equal(unchecked.dailyP1, undefined);
  assert.equal(readDailyPriority(unchecked).p1, false);
  assert.equal(writeDailyPriority({ ...loaded, type: "once" }).dailyP1, undefined);
});

// ---------- what can be Priority 1 ----------
ok("One-offs and (switch on) all repeats can be Priority 1", () => {
  on(() => {
    assert.equal(canBeP1({ type: "once" }), true);
    assert.equal(canBeP1({ type: "daily", repeat: null }), true, "every day");
    assert.equal(canBeP1({ type: "daily", repeat: { every: 1, unit: "day", from: "2026-12-01" } }), true, "explicit every 1 day");
    for (const unit of ["week", "month", "year"] as const) assert.equal(canBeP1({ type: "daily", repeat: { every: 1, unit, from: "2026-12-01" } }), true, unit);
    assert.equal(canBeP1({ type: "daily", repeat: { every: 2, unit: "day", from: "2026-12-01" } }), true, "every other day");
    assert.equal(moveKind({ type: "daily", repeat: MONTH6 }), "repeat");
    assert.equal(moveKind({ type: "daily", repeat: null }), "repeat");
  });
  off(() => { assert.equal(canBeP1({ type: "daily", repeat: MONTH6 }), false); assert.equal(moveKind({ type: "daily", repeat: MONTH6 }), "daily"); });
});

// ---------- the list ----------
ok("A monthly P1 task is out of sight before its day, in Priority 1 on and after it, out of it once ticked", () => {
  on(() => {
    const before = tabLists([inv()], [], "2026-12-05");
    assert.deepEqual([ids(before.p1), ids(before.daily), ids(before.ranked)], [[], [], []], "before the 6th: nowhere");
    const day = tabLists([inv(), doc("a", { p1: true, order: 1 }), doc("b", { order: 2 })], [], "2026-12-06");
    assert.deepEqual(ids(day.p1), ["a", "inv"], "on the 6th: in Priority 1 by its order");
    assert.deepEqual(ids(day.daily), [], "never in Every day while P1");
    const late = tabLists([inv()], [], "2026-12-07");
    assert.deepEqual(ids(late.p1), ["inv"], "a day late: still there");
    const ticked = tabLists([inv({ done: true, doneAt: "2026-12-06T09:00:00.000Z" })], [], "2026-12-06");
    assert.deepEqual([ids(ticked.p1), ids(ticked.daily)], [[], []], "ticked: leaves Priority 1 at once");
  });
});
ok("Switch off: as in 1.82, it shows in Every day (ticked or not) and never in Priority 1", () => {
  off(() => {
    const l = tabLists([inv()], [], "2026-12-06");
    assert.deepEqual([ids(l.p1), ids(l.daily)], [[], ["inv"]]);
    assert.deepEqual(ids(tabLists([inv({ done: true })], [], "2026-12-06").daily), ["inv"]);
  });
});
ok("An Every day P1 task returns to Priority 1 after its daily reset", () => {
  on(() => {
    const today = "2026-12-06";
    const gym = doc("gym", { type: "daily", repeat: null, p1: true });
    const list = tabLists([gym], [], today);
    assert.deepEqual([ids(list.p1), ids(list.daily)], [["gym"], []]);
    const completed = { ...gym.data, done: true, doneAt: "2026-12-06T08:00:00Z" };
    assert.deepEqual(ids(tabLists([{ ...gym, data: completed }], [], today).p1), []);
    const reset = planReset([{ ...gym, data: completed }], { at: "2026-12-07T02:00:00Z", tz: TZ, atMin: 300, auto: true });
    assert.equal(reset.puts[0]?.data.p1, true);
    assert.deepEqual(ids(tabLists([{ ...gym, data: reset.puts[0]!.data }], [], "2026-12-07").p1), ["gym"]);
  });
});
ok("A noon day end: never kept out on its own calendar date (the land day lags behind)", () => {
  on(() => {
    setSchedWall(() => "2026-12-06");
    try { assert.deepEqual(ids(tabLists([inv()], [], "2026-12-05", undefined, "2026-12-05").p1), ["inv"]); }
    finally { setSchedWall(null); }
    assert.deepEqual(ids(tabLists([inv()], [], "2026-12-05", undefined, "2026-12-05").p1), [], "without the calendar day: the land day");
  });
});
ok("48 hours late it is on the Overdue card, not in Priority 1", () => {
  on(() => {
    const now = Date.parse("2026-12-08T20:01:00Z");   // 00:01 on the 9th in Dubai (UTC+4): 48 hours after the 6th ended
    assert.equal(isOverdue(inv().data, now, TZ), true);
    assert.equal(isOverdue(inv().data, Date.parse("2026-12-08T19:59:00Z"), TZ), false);
    assert.deepEqual(ids(tabLists([inv()], [], "2026-12-09", { now, tz: TZ }).p1), []);
  });
});
ok("The island's next task can be the repeating P1 task on its day, never before", () => {
  on(() => {
    const base = { settings: { islandIdle: "next" } as never, workingIds: [], mail: 0, leads: 0, event: null };
    const st = (today: string) => islandState({ ...base, todos: [inv()], today, now: Date.parse(`${today}T08:00:00Z`) } as never);
    assert.equal(st("2026-12-06").task?.id, "inv");
    assert.equal(st("2026-12-05").task, null);
  });
});

// ---------- tick, Reset, untick ----------
ok("Tick, then the Reset: unticked, its next month, back in Priority 1 on that day; the streak counts", () => {
  on(() => {
    const t = inv().data;
    const ticked = { ...t, ...tickPatch(t, "2026-12-06T10:00:00.000Z") } as Todo;
    assert.equal(ticked.streak, 1);
    const reset = { ...ticked, ...resetPatch(ticked, "2026-12-07") } as Todo;
    assert.deepEqual([reset.done, reset.due, reset.p1], [false, "2027-01-06", true]);
    assert.deepEqual(ids(tabLists([{ ...inv(), data: reset }], [], "2027-01-05").p1), []);
    assert.deepEqual(ids(tabLists([{ ...inv(), data: reset }], [], "2027-01-06").p1), ["inv"]);
  });
});
ok("Undo the tick before the Reset: back in Priority 1, streak taken back", () => {
  on(() => {
    const t = inv().data;
    const ticked = { ...t, ...tickPatch(t, "2026-12-06T10:00:00.000Z") } as Todo;
    const back = { ...ticked, ...tickPatch(ticked, "2026-12-06T10:01:00.000Z") } as Todo;
    assert.deepEqual([back.done, back.streak], [false, 0]);
    assert.deepEqual(ids(tabLists([{ ...inv(), data: back }], [], "2026-12-06").p1), ["inv"]);
  });
});
ok("A late tick (or a missed month) catches up: the next day after the Reset, never a pile of old ones", () => {
  const late = resetPatch({ ...inv().data, done: true }, "2026-12-11");
  assert.equal(late!.due, "2027-01-06", "ticked on the 10th for the 6th: next is January");
  const missed = resetPatch({ ...inv().data, done: true }, "2027-01-21");
  assert.equal(missed!.due, "2027-02-06", "ticked on 20 Jan for the December one: January's is skipped, next is February");
  assert.equal(resetPatch(inv().data, "2026-12-20"), null, "not ticked: it stays on the 6th (and Overdue) until ticked");
});
ok("Month ends: the 31st stays the 31st (30th, 28th in shorter months), the 1st stays the 1st", () => {
  const r: Repeat = { every: 1, unit: "month", from: "2027-01-31" };
  let t = { type: "daily", repeat: r, due: "2027-01-31", done: true } as Todo;
  const seen: string[] = [];
  for (const today of ["2027-02-01", "2027-03-01", "2027-04-01", "2027-05-01"]) { t = { ...t, ...resetPatch(t, today), done: true } as Todo; seen.push(t.due!); }
  assert.deepEqual(seen, ["2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
  const first = resetPatch({ type: "daily", repeat: { every: 1, unit: "month", from: "2026-12-01" }, due: "2026-12-01", done: true } as Todo, "2026-12-02");
  assert.equal(first!.due, "2027-01-01");
});
ok("The automatic Reset at 05:00 rolls it (not a client task, so not skipped), a tick since 05:00 waits for the next one", () => {
  on(() => {
    const at = "2026-12-07T01:00:00.000Z";   // 05:00 Dubai
    const p = planReset([inv({ done: true, doneAt: "2026-12-06T10:00:00.000Z" })], { at, tz: TZ, atMin: 300, auto: true });
    assert.equal(p.puts[0]?.data.due, "2027-01-06");
    const fresh = planReset([inv({ done: true, doneAt: "2026-12-07T01:30:00.000Z" })], { at: "2026-12-07T02:00:00.000Z", tz: TZ, atMin: 300, auto: true });
    assert.equal(fresh.puts.length, 0);
  });
});
ok("Completed shows it once ticked (Resurrect unticks it); an every day task never", () => {
  on(() => {
    const since = Date.parse("2026-12-06T00:00:00Z");
    assert.equal(isCompleted(inv({ done: true, doneAt: "2026-12-06T10:00:00.000Z" }).data, since), true);
    assert.equal(isCompleted(doc("gym", { type: "daily", done: true, doneAt: "2026-12-06T10:00:00.000Z" }).data, since), false);
    const list = [inv({ done: true, doneAt: "2026-12-06T10:00:00.000Z" })];
    assert.deepEqual(ids(completedList(list, "today", Date.parse("2026-12-06T12:00:00Z"), "UTC")), ["inv"]);
    assert.deepEqual(ids(resurrectList(list, listPrefs({ tmShowDone: false }), Date.parse("2026-12-06T12:00:00Z"), "UTC")), ["inv"]);
  });
  off(() => assert.equal(isCompleted(inv({ done: true, doneAt: "2026-12-06T10:00:00.000Z" }).data, 0), false, "off: as in 1.82"));
});

// ---------- moving it ----------
ok("Drag any repeating task between Priority 1 and Every day", () => {
  on(() => {
    assert.equal(accepts("p1", ["repeat"]), true);
    assert.equal(accepts("daily", ["repeat"]), true);
    assert.equal(accepts("prio", ["repeat"]), false);
    assert.equal(accepts("p1", ["daily"]), false);
    const plain = inv({ p1: false });
    const l = tabLists([plain, doc("a", { p1: true, order: 0 }), doc("b", { order: 1 })], [], "2026-12-06");
    assert.deepEqual(ids(l.daily), ["inv"]);
    const into = planMove(l, { ids: ["inv"], to: "p1", index: 1 });
    assert.deepEqual(into.find((x) => x.id === "inv")?.patch, { order: 1, p1: true });
    const l2 = tabLists([inv(), doc("a", { p1: true, order: 0 })], [], "2026-12-06");
    const out = planMove(l2, { ids: ["inv"], to: "daily", index: 0 });
    assert.equal(out.find((x) => x.id === "inv")?.patch.p1, false);
    assert.deepEqual(planMove(l2, { ids: ["inv"], to: "prio", index: 0 }), [], "not into Priorities");
    const gym = tabLists([doc("gym", { type: "daily" })], [], "2026-12-06");
    assert.equal(planMove(gym, { ids: ["gym"], to: "p1", index: 0 }).find((x) => x.id === "gym")?.patch.p1, true);
  });
  off(() => assert.deepEqual(planMove(tabLists([inv({ p1: false })], [], "2026-12-06"), { ids: ["inv"], to: "p1", index: 0 }), []));
});
ok("Move to another list never makes it Priority 1", () => {
  on(() => assert.deepEqual(listMoveTarget(tabLists([], [], "2026-12-06"), ["p1", "daily"], ["repeat"]), { to: "daily", index: 0 }));
});
ok("The Add task window keeps Priority 1 on a repeat only with the feature", () => {
  const o = { ...quickDefaults("2026-12-06"), kind: "repeat" as const, p1: true };
  assert.equal(addShape(o, true).p1, true);
  assert.equal(addShape(o, false).p1, false);
  assert.equal(addShape({ ...o, kind: "daily" }, true).p1, true, "every day preserves Priority 1");
});

// ---------- the Priority 1 clock ----------
ok("Its 24 hours start at 00:00 on its day in the Tab list's zone, never when it was made weeks ago", () => {
  on(() => {
    const start = Date.parse("2026-12-05T20:00:00Z");   // 00:00 on the 6th, Dubai
    assert.equal(repeatP1Start(inv().data, TZ, start + 3600_000), start);
    assert.equal(repeatP1Start(inv().data, TZ, start - 1), null, "before its day: no clock");
    assert.equal(repeatP1Start(inv({ done: true }).data, TZ, start + 1), null);
    assert.equal(repeatP1Start(inv({ clientId: "c1" }).data, TZ, start + 1), null, "a client's repeat keeps its own rule");
    assert.equal(p1Deadline(inv().data, start + 1, TZ), start + 24 * 3600_000);
    assert.equal(p1Deadline(inv().data, start + 1), null, "no zone: no clock (as before)");
    const ctx = { now: start + 2 * 3600_000, tz: TZ, listTz: TZ, dayEndAfter: (t: number) => Math.ceil((t - start) / 864e5) * 864e5 + start };
    const due = dueTasks([inv()], ctx);
    assert.deepEqual(due.map((x) => [x.id, x.kind, x.start]), [["inv", "p1", start]]);
    assert.equal(due[0].dueAt, start + 864e5, "the end of its day (the sooner of that and its 24 hours)");
    assert.deepEqual(dueTasks([inv({ due: "2027-01-06" })], ctx), [], "next month's: nothing yet");
  });
  off(() => assert.deepEqual(dueTasks([inv()], { now: Date.parse("2026-12-06T08:00:00Z"), tz: TZ, dayEndAfter: () => null }), []));
});
ok("No stamp is ever written on it (a 1.82 device takes stamps off repeating tasks: no write loop), not shared with the squad", () => {
  on(() => {
    assert.deepEqual(p1OwnStamps([{ id: "inv", data: inv().data }], Date.parse("2026-12-06T08:00:00Z")), []);
    assert.deepEqual(p1OwnStamps([{ id: "inv", data: inv({ p1Since: "2026-12-01T00:00:00.000Z" }).data }], Date.parse("2026-12-06T08:00:00Z")), [{ id: "inv", p1Since: null }]);
    assert.equal(p1Clockable(inv().data), false);
  });
});

// ---------- API helpers ----------
ok("The API's repeat and the short title warning", () => {
  assert.deepEqual(apiRepeat(inv().data), { every: 1, unit: "month", from: "2026-12-06" });
  assert.equal(apiRepeat({ type: "daily", repeat: null }), null);
  assert.equal(apiRepeat({ type: "once", repeat: null }), null);
  assert.deepEqual(apiRepeat({ type: "daily", repeat: { every: 1, unit: "week", from: "2026-12-07", days: [1, 3] } }), { every: 1, unit: "week", from: "2026-12-07", days: [1, 3] });
  assert.equal(titleWarning("Send Acme invoice"), null);
  assert.equal(titleWarning("  Pay the rent invoice  "), null);
  assert.match(titleWarning("Send the Acme invoice for December to Sam")!, /8 words/);
  assert.equal(isRepeatP1(inv().data, true), true);
  assert.equal(isRepeatP1(inv().data, false), false);
});

// ---------- the switch ----------
ok("Registry, Settings row, FEATURES.md line and the literal feature() asks", () => {
  const root = (p: string) => {
    const publicPath = new URL(`../../${p}`, import.meta.url);
    const privatePath = new URL(p === "features.json" ? "../core-root/features.json" : "../scripts/open-source/FEATURES.md", import.meta.url);
    return readFileSync(existsSync(publicPath) ? publicPath : privatePath, "utf8");
  };
  const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
  const reg = JSON.parse(root("features.json")).features.find((f: { id: string }) => f.id === REPEAT_P1_FEATURE);
  assert.deepEqual([reg.owner, reg.scope, reg.since, reg.default], ["jan", "shared", "1.83", "on"]);
  for (const f of ["core/repeatp1.ts", "views/SettingsGroups.tsx"]) assert.ok(src(f).includes('feature("repeat-p1")'), f);
  assert.ok(src("core/settingsindex.ts").includes('id: "repeat-p1"'));
  assert.ok(root("FEATURES.md").includes("feature id repeat-p1"));
  assert.ok(!/[–—]/.test(src("core/repeatp1.ts")), "no dashes");
});

console.log(`${n} passed`);

// A monthly or yearly rule years old must give the very next round (it once jumped months ahead).
{
  const { nextAfter } = await import("../src/core/repeat.ts");
  assert.equal(nextAfter({ every: 1, unit: "month", from: "2027-01-06" }, "2030-01-06"), "2030-02-06");
  assert.equal(nextAfter({ every: 1, unit: "month", from: "2020-01-31" }, "2027-01-31"), "2027-02-28");
  assert.equal(nextAfter({ every: 1, unit: "year", from: "2024-02-29" }, "2040-01-01"), "2040-02-29");
}
