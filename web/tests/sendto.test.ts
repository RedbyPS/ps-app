// Run: node --experimental-strip-types tests/sendto.test.ts
// Master 1.90 Send to (core/sendto.ts, core/scheduled.ts sentMarked and tidySent, src/duewatch.ts fix A, views/TaskMenu.tsx): the days
// offered, the patch per kind of task, the marker that makes a sent task wait even with "Hide tasks until their day" off, its
// clearing, Undo, merges with another device and an older build, the Priority 1 clock and alarm, and the menu's wiring. FICTIONAL.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SEND_DAYS, SEND_WORDS, sendDays, sendKind, sendLabel, sendPatch, sendUndo } from "../src/core/sendto.ts";
import { doTodayPatch, mayWait, schedCut, scheduledList, sentMarked, setSchedWall, setScheduledGate, tidySent, waitsForDay, withoutWaiting } from "../src/core/scheduled.ts";
import { landDayAt, waitsToLand, type DayRule } from "../src/core/clientwork.ts";
import { tabLists } from "../src/core/groups.ts";
import { islandState } from "../src/core/island.ts";
import { dueP1Items, dueTasks, p1OwnStamps } from "../src/core/duealerts.ts";
import { mergeStale } from "../src/core/keepedits.ts";
import type { Doc, Todo } from "../src/core/model.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
const doc = (id: string, data: Partial<Todo>): Doc<Todo> => ({ id, ws: null, kind: "todo", author: null, updatedAt: null,
  data: { title: `Fictional ${id}`, type: "once", done: false, order: 0, createdAt: "2026-12-10T08:00:00.000Z", ...data } as Todo });
const gate = (v: boolean, fn: () => void) => { setScheduledGate(() => v); try { fn(); } finally { setScheduledGate(null); } };
const both = (fn: (on: boolean) => void) => { gate(true, () => fn(true)); gate(false, () => fn(false)); };
/** updateTodo's write (core/actions.ts): onlyIf keys kept only while they hold, then the patch, then tidySent. */
const save = (t: Todo, patch: Partial<Todo>, onlyIf?: Partial<Todo>): Todo => {
  let p = patch;
  if (onlyIf) { p = {}; for (const k of Object.keys(patch) as (keyof Todo)[]) if (k in onlyIf && JSON.stringify(t[k] ?? null) === JSON.stringify(onlyIf[k] ?? null)) (p as Record<string, unknown>)[k] = patch[k]; }
  return Object.keys(p).length ? tidySent({ ...t, ...p }) : t;
};
const TUE = "2026-12-15";   // a Tuesday
const sent = (t: Todo, day: string, today = TUE) => save(t, (sendPatch(t, day, today) as { patch: Partial<Todo> }).patch);

// ---------- the days ----------
ok("tomorrow and the next six days, then one week: seven days, each once, in order", () => {
  const d = sendDays(TUE);
  assert.equal(d.length, SEND_DAYS);
  assert.deepEqual(d, ["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22"]);
  assert.equal(new Set(d).size, 7);
});
ok("Tuesday to Friday: the line shows Friday's real date before anything is saved", () => {
  const fri = sendDays(TUE)[2];
  assert.equal(fri, "2026-12-18");
  assert.deepEqual(sendLabel(fri, TUE), { name: "Fri", date: "18 Dec", full: "Fri 18 Dec" });
  assert.deepEqual(sendLabel(sendDays(TUE)[0], TUE), { name: SEND_WORDS.tomorrow, date: "16 Dec", full: "Wed 16 Dec" });
  assert.deepEqual(sendLabel(sendDays(TUE)[6], TUE), { name: SEND_WORDS.week, date: "22 Dec", full: "Tue 22 Dec" });
});
ok("one week across a month end, a year end and a leap day", () => {
  assert.equal(sendDays("2026-11-27")[6], "2026-12-04");
  assert.deepEqual(sendDays("2026-12-28").slice(3), ["2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04"]);
  assert.equal(sendLabel("2027-01-04", "2026-12-28").date, "4 Jan 2027", "the year shows when it is not this year's");
  assert.equal(sendLabel("2027-01-04", "2026-12-28").name, SEND_WORDS.week);
  assert.equal(sendDays("2028-02-26")[2], "2028-02-29");
});
ok("across the clock change: days are dates, and the task lands at the day start in the person's zone", () => {
  const prague: DayRule = { on: true, prefs: { mode: "daily", at: "00:00", days: [] }, tz: "Europe/Prague", dayEndsHour: 0 };
  const today = landDayAt(Date.parse("2026-10-22T10:00:00+02:00"), prague);
  assert.equal(today, "2026-10-22");
  const wk = sendDays(today);
  assert.deepEqual(wk.slice(2, 4), ["2026-10-25", "2026-10-26"], "25 Oct (clocks back) once, then 26 Oct");
  const t = sent({ title: "x", type: "once", done: false, order: 0 }, "2026-10-25", today);
  gate(false, () => {
    assert.equal(waitsForDay(t, landDayAt(Date.parse("2026-10-24T23:59:00+02:00"), prague)), true);
    assert.equal(waitsForDay(t, landDayAt(Date.parse("2026-10-25T00:00:00+02:00"), prague)), false);
  });
  const spring = sendDays("2026-03-27");
  assert.equal(spring[1], "2026-03-29", "29 Mar (clocks forward) once");
});
ok("near midnight and a noon day end: today is the person's day, never before the calendar date", () => {
  const noon: DayRule = { on: true, prefs: { mode: "daily", at: "12:00", days: [] }, tz: "Asia/Dubai", dayEndsHour: 0 };
  // 23:59 Tuesday: still Tuesday for both, so tomorrow is Wednesday.
  const t1 = Date.parse("2026-12-15T23:59:00+04:00");
  assert.equal(sendDays(schedCut(landDayAt(t1, noon), "2026-12-15"))[0], "2026-12-16");
  // 08:00 Wednesday with a noon day end: the developer's day is still Tuesday, the calendar says Wednesday. A task is never kept out on its
  // own calendar date (core/scheduled.ts schedCut), so Wednesday cannot be the day: tomorrow is Thursday, and the line says so.
  const t2 = Date.parse("2026-12-16T08:00:00+04:00");
  assert.equal(landDayAt(t2, noon), "2026-12-15");
  const today = schedCut(landDayAt(t2, noon), "2026-12-16");
  assert.equal(sendDays(today)[0], "2026-12-17");
  assert.equal(sendLabel(sendDays(today)[0], today).full, "Thu 17 Dec");
  // 12:00 Wednesday, the day end: Wednesday is the developer's day, tomorrow Thursday.
  assert.equal(sendDays(schedCut(landDayAt(Date.parse("2026-12-16T12:00:00+04:00"), noon), "2026-12-16"))[0], "2026-12-17");
});

// ---------- which tasks, and how ----------
const ord: Todo = { title: "x", type: "once", done: false, order: 3, prioGroup: "fixed-2", notes: "kept", est: 30 } as Todo;
ok("an ordinary one-off: due and the marker, the same day, in one patch", () => {
  assert.equal(sendKind(ord), "once");
  assert.deepEqual(sendPatch(ord, "2026-12-18", TUE), { patch: { due: "2026-12-18", sentTo: "2026-12-18" } });
});
ok("not today or before, nor a broken day", () => {
  assert.equal(sendPatch(ord, TUE, TUE), null);
  assert.equal(sendPatch(ord, "2026-12-14", TUE), null);
  assert.equal(sendPatch(ord, "18 Dec", TUE), null);
});
ok("an own Priority 1 task: its clock is taken off to start again on its day; p1, order and level stay", () => {
  const p1 = { ...ord, p1: true, p1Since: "2026-12-15T07:00:00.000Z" };
  assert.deepEqual(sendPatch(p1, "2026-12-16", TUE), { patch: { due: "2026-12-16", sentTo: "2026-12-16", p1Since: null } });
  const after = save(p1, (sendPatch(p1, "2026-12-16", TUE) as { patch: Partial<Todo> }).patch);
  assert.equal(after.p1, true); assert.equal(after.order, 3); assert.equal(after.prioGroup, "fixed-2"); assert.equal(after.notes, "kept"); assert.equal(after.est, 30);
});
ok("a Priority 1 task shared with a G Squad is not offered (the squad's clock keeps running)", () => {
  assert.equal(sendKind({ ...ord, p1: true, p1At: "2026-12-15T07:00:00.000Z" }), null);
  assert.equal(sendPatch({ ...ord, p1: true, p1At: "2026-12-15T07:00:00.000Z" }, "2026-12-16", TUE), null);
  assert.equal(sendKind({ ...ord, p1: false, p1At: "2026-12-15T07:00:00.000Z" }), "once", "a stale start on a non P1 does not block it");
});
ok("a Clients one day task: its do date, never due, never past its deadline", () => {
  const c = { ...ord, clientId: "cl1", doOn: "2026-12-15", deadline: { date: "2026-12-18", time: null, eventId: null, title: null, gone: false } } as Todo;
  assert.equal(sendKind(c), "client");
  assert.deepEqual(sendPatch(c, "2026-12-17", TUE), { patch: { doOn: "2026-12-17" } });
  assert.deepEqual(sendPatch(c, "2026-12-18", TUE), { patch: { doOn: "2026-12-18" } }, "the deadline day itself");
  assert.deepEqual(sendPatch(c, "2026-12-19", TUE), { why: "deadline" });
  assert.deepEqual(sendPatch({ ...c, p1: true }, "2026-12-17", TUE), { patch: { doOn: "2026-12-17", p1Since: null } });
});
ok("a longer repeat: this occurrence only, never on or after its next one; the rule stays", () => {
  const wk = { title: "x", type: "daily", done: false, order: 0, due: TUE, repeat: { every: 1, unit: "week", from: "2026-12-01" } } as Todo;
  assert.equal(sendKind(wk), "repeat");
  assert.deepEqual(sendPatch(wk, "2026-12-18", TUE), { patch: { due: "2026-12-18" } });
  assert.deepEqual(sendPatch(wk, "2026-12-21", TUE), { patch: { due: "2026-12-21" } });
  assert.deepEqual(sendPatch(wk, "2026-12-22", TUE), { why: "repeat" }, "next Tuesday is its next occurrence");
  const weekdays = { ...wk, repeat: { every: 1, unit: "week", from: "2026-12-01", days: [1, 2, 3, 4, 5] } } as Todo;
  assert.deepEqual(sendPatch(weekdays, "2026-12-16", TUE), { why: "repeat" }, "Mon to Fri: Wednesday is already its next one");
  assert.equal(sendKind({ ...wk, repeat: { every: 1, unit: "day", from: "2026-12-01" } } as Todo), null, "every day: not offered");
  assert.equal(sendKind({ ...wk, repeat: null } as Todo), null, "every day (no rule): not offered");
  assert.equal(sendKind({ ...wk, clientId: "cl1" } as Todo), null, "a Clients repeat: not offered");
});
ok("done, cleared, AI Inbox, examples and squad workspace tasks are not offered", () => {
  for (const t of [{ ...ord, done: true }, { ...ord, clearedAt: "2026-12-15T00:00:00Z" }, { ...ord, aiInbox: true }, { ...ord, example: true }]) assert.equal(sendKind(t as Todo), null);
  assert.equal(sendKind(ord, "ws1"), null);
});

// ---------- the marker ----------
ok("switch on or off: a sent task waits out of the list until its day, then comes back once", () => both((on) => {
  const t = sent(ord, "2026-12-18");
  assert.equal(sentMarked(t), true);
  assert.equal(mayWait(t, on), true);
  for (const day of ["2026-12-15", "2026-12-16", "2026-12-17"]) assert.equal(waitsForDay(t, day, on, day), true, `${on} ${day}`);
  assert.equal(waitsForDay(t, "2026-12-18", on, "2026-12-18"), false, "on its day it is in the list");
  assert.equal(waitsForDay(t, "2026-12-19", on, "2026-12-19"), false, "after it, never hidden again");
  const list = [doc("a", t), doc("b", ord)];
  assert.deepEqual(tabLists(list, [], TUE, undefined, TUE).ranked.map((d) => d.id), ["b"], "out of today's list");
  assert.deepEqual(tabLists(list, [], "2026-12-18", undefined, "2026-12-18").ranked.map((d) => d.id).sort(), ["a", "b"], "back on its day");
}));
ok("switch off: a sent task is in the Scheduled row; nothing else joins it", () => gate(false, () => {
  setSchedWall(() => TUE);
  try {
    const list = [doc("a", sent(ord, "2026-12-18")), doc("b", { due: "2026-12-19" }), doc("c", ord)];
    assert.deepEqual(scheduledList(list, TUE).map((d) => d.id), ["a"]);
    assert.deepEqual(withoutWaiting(list, TUE).map((d) => d.id), ["b", "c"], "the dated task without the marker shows, as 1.74");
  } finally { setSchedWall(null); }
}));
ok("switch off: the global switch is never changed; an unmarked later task shows as before", () => gate(false, () => {
  assert.equal(waitsForDay({ type: "once", done: false, due: "2026-12-18" }, TUE, false), false);
  const src = readFileSync(new URL("../src/core/sendto.ts", import.meta.url), "utf8") + readFileSync(new URL("../src/views/TaskMenu.tsx", import.meta.url), "utf8");
  assert.ok(!/scheduled-tasks|saveFeature|setFeature|features\s*:/.test(src.replace(/"Hide tasks until their day"/g, "")), "no feature write");
}));
ok("New date, the editor or a merged date makes the marker inert at once and the next save clears it", () => gate(false, () => {
  const t = sent(ord, "2026-12-18");
  const moved = { ...t, due: "2026-12-20" };   // another date, before any save
  assert.equal(sentMarked(moved), false);
  assert.equal(waitsForDay(moved, TUE, false, TUE), false, "never hides under a different date");
  assert.equal(save(t, { due: "2026-12-20" }).sentTo, null, "cleared by the date edit");
  assert.equal(save(t, { due: null }).sentTo, null, "No date clears it");
  assert.equal(save(t, { title: "renamed" }).sentTo, "2026-12-18", "an edit that keeps the date keeps it");
}));
ok("Do today clears it", () => {
  const t = sent(ord, "2026-12-18");
  const back = save(t, doTodayPatch(TUE));
  assert.equal(back.due, TUE); assert.equal(back.sentTo, null);
  gate(false, () => assert.equal(waitsForDay(back, TUE, false, TUE), false));
});
ok("a second Send to replaces day and marker", () => {
  const t = sent(sent(ord, "2026-12-18"), "2026-12-21");
  assert.equal(t.due, "2026-12-21"); assert.equal(t.sentTo, "2026-12-21");
});
ok("done or a repeat never waits by the marker", () => {
  assert.equal(sentMarked({ ...sent(ord, "2026-12-18"), done: true }), false);
  assert.equal(sentMarked({ type: "daily", done: false, due: "2026-12-18", sentTo: "2026-12-18" }), false);
});

// ---------- Undo ----------
ok("Undo puts back the day and the marker (and a Priority 1 clock) only where they still hold the sent values", () => {
  const p1 = { ...ord, p1: true, due: "2026-12-14", p1Since: "2026-12-15T07:00:00.000Z" } as Todo;
  const { patch } = sendPatch(p1, "2026-12-18", TUE) as { patch: Partial<Todo> };
  const back = sendUndo(p1, patch);
  assert.deepEqual(back, { due: "2026-12-14", sentTo: null, p1Since: "2026-12-15T07:00:00.000Z" });
  const after = save(p1, patch);
  assert.deepEqual(save(after, back, patch), { ...p1, sentTo: null }, "Undo restores everything");
  // Undo of a second Send to brings back the first.
  const first = sent(ord, "2026-12-18"), p2 = (sendPatch(first, "2026-12-21", TUE) as { patch: Partial<Todo> }).patch;
  const u = save(save(first, p2), sendUndo(first, p2), p2);
  assert.equal(u.due, "2026-12-18"); assert.equal(u.sentTo, "2026-12-18");
  // Changed meanwhile: the date someone set later is kept, and the marker cannot hide it.
  const later = save(after, { due: "2026-12-20" });
  const u2 = save(later, back, patch);
  assert.equal(u2.due, "2026-12-20"); assert.equal(sentMarked(u2), false);
});
ok("a client task's Undo puts its do date back", () => {
  const c = { ...ord, clientId: "cl1", doOn: TUE } as Todo;
  const { patch } = sendPatch(c, "2026-12-17", TUE) as { patch: Partial<Todo> };
  assert.equal(save(save(c, patch), sendUndo(c, patch), patch).doOn, TUE);
});

// ---------- retry, merges, old records and older builds ----------
ok("a retry writes the same values: no new task, nothing else touched", () => {
  const once = sent(ord, "2026-12-18");
  assert.deepEqual(sent(once, "2026-12-18"), once);
});
ok("a concurrent edit on another device: unrelated fields merge, a stale date edit can never be hidden by the marker", () => gate(false, () => {
  const base = { ...ord, due: TUE } as Todo;
  const mine = sent(base, "2026-12-18");
  const theirsTitle = { ...base, title: "renamed elsewhere" };
  const m1 = mergeStale(base, mine, theirsTitle) as Todo;
  assert.equal(m1.title, "renamed elsewhere"); assert.equal(m1.due, "2026-12-18"); assert.equal(m1.sentTo, "2026-12-18");
  const theirsDate = { ...base, due: "2026-12-20" };   // they set a date while this device sent it (theirs reached the server first)
  const m2 = mergeStale(base, mine, theirsDate) as Todo;
  const m3 = mergeStale(base, theirsDate, mine) as Todo;   // and the other order
  // This device's send reached the server last: day and marker are both its own, a coherent send.
  assert.equal(m2.due, "2026-12-18"); assert.equal(m2.sentTo, "2026-12-18"); assert.equal(sentMarked(m2), true);
  // The other device's date reached the server last: its date wins, the marker names another day and is inert, so the task shows.
  assert.equal(m3.due, "2026-12-20"); assert.equal(m3.sentTo, "2026-12-18"); assert.equal(sentMarked(m3), false);
  assert.equal(waitsForDay(m3, TUE, false, TUE), false);
  assert.equal(tidySent(m3).sentTo, null, "and the next save clears it");
}));
ok("old records (no marker) read as before; an older build keeps the marker it does not know", () => gate(false, () => {
  const old = { ...ord, due: "2026-12-18" } as Todo;
  assert.equal(sentMarked(old), false);
  assert.equal(waitsForDay(old, TUE, false, TUE), false);
  const t = sent(ord, "2026-12-18");
  // An older build edits the title: it writes {...stored, title} (no cleaner drops fields on a task), and the merge keeps sentTo.
  const olderSave = { ...t, title: "older build edit" };
  const merged = mergeStale(t, olderSave, t) as Todo;
  assert.equal(merged.sentTo, "2026-12-18"); assert.equal(merged.title, "older build edit"); assert.equal(sentMarked(merged), true);
  // An older build moves the date: the marker no longer names it, so the task shows under its new date here too.
  assert.equal(sentMarked({ ...t, due: "2026-12-19" }), false);
}));
ok("the sync and reload path: the marker lives in the task itself, so a reload reads the same answer", () => gate(false, () => {
  const t = sent(ord, "2026-12-18");
  const reread = JSON.parse(JSON.stringify(t)) as Todo;
  assert.equal(waitsForDay(reread, TUE, false, TUE), true);
  assert.equal(waitsForDay(reread, "2026-12-18", false, "2026-12-18"), false, "a reload on its day never hides it again");
}));

// ---------- the Priority 1 alarm ----------
const ctxAt = (now: number) => ({ now, tz: "Asia/Dubai", listTz: "Asia/Dubai", p1Timing: "24h" as const, dayEndAfter: () => null, dayEndAtOrBefore: () => null });
ok("a sent P1 leaves the alarm plan and its clock waits, switch on or off; on its day it gets a fresh 24 hours", () => both((on) => {
  const now = Date.parse("2026-12-15T10:00:00+04:00");
  const p1 = { ...ord, p1: true, p1Since: "2026-12-15T05:00:00.000Z" } as Todo;
  const t = doc("p", sent(p1, "2026-12-16"));
  assert.deepEqual(withoutWaiting([t], TUE, on), [], "out of the nags and the alarm plan");
  assert.deepEqual(p1OwnStamps([t], now, { waits: (x) => waitsToLand(x as never, TUE) }), [], "no clock while it waits");
  // Its day: it is in the plan, the stamp gives it a clock from now, and its alarm is 24 hours from there.
  const land = Date.parse("2026-12-16T09:00:00+04:00");
  const stamps = p1OwnStamps([t], land, { waits: (x) => waitsToLand(x as never, "2026-12-16") });
  assert.deepEqual(stamps, [{ id: "p", p1Since: new Date(land).toISOString() }]);
  const landed = doc("p", { ...t.data, p1Since: stamps[0].p1Since });
  assert.equal(withoutWaiting([landed], "2026-12-16", on, "2026-12-16").length, 1);
  const due = dueTasks([landed], ctxAt(land + 60_000));
  assert.equal(due.length, 1); assert.equal(due[0].dueAt, land + 24 * 3_600_000);
  assert.equal(dueP1Items(due, null, true, { now: land + 60_000, tz: "Asia/Dubai" }, { lead: 50 }).items.length, 1);
}));
ok("fix A: a Priority 1 task waiting for its client do date gets no clock and no alarm (it used to)", () => both((on) => {
  const now = Date.parse("2026-12-15T10:00:00+04:00");
  const c = doc("c", { title: "Fictional client", type: "once", done: false, order: 0, p1: true, clientId: "cl1", doOn: "2026-12-17" } as Todo);
  assert.equal(waitsToLand(c.data, TUE), true);
  assert.deepEqual(p1OwnStamps([c], now, { waits: (x) => waitsToLand(x as never, TUE) }), [], "no stamp while it waits");
  // The old wait rule (due only) stamped it: the gap fix A closes.
  assert.equal(p1OwnStamps([c], now, { waits: (x) => waitsForDay(x as never, TUE, true) }).length, 1);
  const kept = withoutWaiting([c], TUE, on).filter((d) => !waitsToLand(d.data, TUE));
  assert.deepEqual(kept, []);
  const src = readFileSync(new URL("../src/duewatch.ts", import.meta.url), "utf8");
  assert.ok(src.includes(".filter((d) => !waitsToLand(d.data as Todo, land))"), "duePlan leaves do date waits out");
  assert.ok(src.includes("waits: (t) => waitsToLand(t as Parameters<typeof waitsToLand>[0], day), ...(on ? landedAt(s, now, day) : {})"), "the stamp waits for them");
}));
ok("the island's working task and the phone's count honour the marker with the switch off", () => gate(false, () => {
  const t = doc("w", sent(ord, "2026-12-18"));
  const island = (d: Doc<Todo>) => islandState({ todos: [d], settings: { workingIds: ["w"], island: { mode: "on" } } as never, today: TUE, land: TUE, mail: 0, leads: 0, event: null, now: Date.parse("2026-12-15T10:00:00Z") } as never);
  assert.ok(island(doc("w", ord)).task, "control: the same task unsent is the island's task");
  const st = islandState({ todos: [t], settings: { workingIds: ["w"], island: { mode: "on" } } as never, today: TUE, land: TUE, mail: 0, leads: 0, event: null, now: Date.parse("2026-12-15T10:00:00Z") } as never);
  assert.equal(st.task, null);
  const bridge = readFileSync(new URL("../src/gos/bridge.ts", import.meta.url), "utf8");
  assert.ok(bridge.includes("!(mayWait(d.data, on) && waitsToLand(d.data, day))"));
}));

// ---------- the write path and the menu (source checks) ----------
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
ok("updateTodo clears a stale marker on every per task save", () => {
  // Master 1.90 bundle: the same write also carries a phone tap's time (Lockstep taps189 madeAt), so the cleared marker counts from the tap too.
  assert.ok(read("../src/core/actions.ts").includes(`await put<Todo>("todo", tidySent({ ...d.data, ...patch }), { id, ws: null, expectedAccount, ...(madeAt !== undefined ? { madeAt } : {}) });`));
  assert.equal((read("../src/core/actions.ts").match(/await put<Todo>\("todo", \{ \.\.\.d\.data, \.\.\.patch \}/g) || []).length, 0, "no per task save skips tidySent");
});
ok("the Tab overlay's update carries doOn, sentTo and p1Since (no native change: the Mac relays it as it is)", () => {
  const ps = read("../src/master.ts");
  assert.ok(ps.includes(`for (const k of ["doOn", "sentTo"] as const)`) && ps.includes("o.p1Since ="));
  assert.ok(read("../src/views/TaskMap.tsx").includes(`| "doOn" | "sentTo" | "p1Since">>;`));
  assert.ok(read("../src/core/completed.ts").includes("out.sentTo = day(t.sentTo)"), "a deleted task's Undo keeps it");
});
const menu = read("../src/views/TaskMenu.tsx");
ok("the menu: a click, Enter or O sends to tomorrow at once with Undo", () => {
  assert.ok(menu.includes(`{ key: "o", label: SEND_WORDS.main, hint: "O", run: () => sendTo(sendChoices[0].day) }`));
  assert.ok(menu.includes("pushUndoAction(`send:${at.id}`, t.title, () => void taskMapActions.update(at.id, back, r.patch));"));
  assert.ok(menu.includes("void taskMapActions.update(at.id, r.patch);"));
  assert.ok(menu.includes("const sendToday = schedCut(landDayNow(vaultStore.get()));"));
});
ok("the menu: a right click on the line or the arrow opens the days and saves nothing", () => {
  const ctx = menu.match(/onContextMenu=\{\(e\) => \{ e\.preventDefault\(\); e\.stopPropagation\(\); openSend\(\); \}\}/g) ?? [];
  assert.equal(ctx.length, 2, "both the line and the arrow");
  assert.ok(!/openSend = \(\) => \{[^}]*update/.test(menu), "opening never writes");
  assert.ok(menu.includes(`aria-label={SEND_WORDS.more} aria-haspopup="true" aria-expanded={sendOpen}`));
});
ok("the menu: keys inside the days (arrows, Home, End, Enter, Left and Esc back to the line, Tab closes) and ArrowRight opens", () => {
  assert.ok(menu.includes(`if (e.key === "ArrowRight" && act?.dataset?.k === "o") { own(); openSend(); return; }`));
  assert.ok(menu.includes(`else if (e.key === "ArrowLeft") { own(); setSendOpen(false); sendRow(); }`));
  assert.ok(menu.includes(`if (sendOpen) { setSendOpen(false); sendRow(); }`));
  assert.ok(menu.includes(`.tm-send-day:not(:disabled)")?.focus({ preventScroll: true }); }, [sendOpen]);`));
  assert.ok(!menu.includes(`className="tm-send-day" role="menuitem"`), "the days are not menu lines (the lines' numbering stays right)");
});
ok("the menu: the days are inline in the menu (inside small windows), each with its name and date, unusable ones disabled with why", () => {
  assert.ok(menu.includes(`<div className="tm-ctx-date tm-send-list" role="group" aria-label={SEND_WORDS.list}>`));
  assert.ok(menu.includes("<b>{label.name}</b><span>{label.date}</span>"));
  assert.ok(menu.includes("disabled={!sendOk(r)} title={why}"));
  assert.ok(menu.includes("}, [at, dateOpen, handOpen, listOpen, estOpen, levelOpen, sendOpen]);"), "placed again when the days open");
  const css = read("../src/views/taskmenu.css");
  assert.ok(css.includes(".tm-ctx-send-more {") && css.includes("min-width: 32px; min-height: 32px;"), "a touch sized arrow");
});

console.log(`\n${n} passed`);
