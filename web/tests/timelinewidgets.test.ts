// Run: node --experimental-strip-types tests/timelinewidgets.test.ts
// Master 1.90 Timeline widgets and Island reminders (core/timelinewidgets.ts, core/timelines.ts remainOf and remainWords): the one rule
// for time left (calendar days, full months and years, clock changes), the records (cleaning, one per timeline, carried fields),
// the changes the Tab list sends (place, move, remove, Undo, reminders, desktop, a built in taken over by its copy), cleanup when
// a page or a timeline is gone, older builds and two devices, placement on the map, the reminder schedule (due, next, catch up,
// one off and yearly, the time edit rule, Daily and Weekly), the bridge (only the card's words go to the Mac, sessions, "shown"
// before seen) and the sounds. Runs in Europe/London so the clock change cases mean something.
process.env.TZ = "Europe/London";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DAY, allLines, countOf, fullDays, pillText, remainOf, remainWords, type Line } from "../src/core/timelines.ts";
import {
  MAX_WIDGETS, TLW_TONES, ackOf, applyWidgetOp, cleanSeen, cleanWidget, cleanWidgetOp, cleanWidgets, clampXY, deskCards, deskMessage,
  fromFrac, mergeSeen, nextMessage, occKey, periodOf, pruneWidgets, reminderFor, reminderItems, remLine, seenAfter, seenBlocks, sessionFor,
  slotAfter, slotAtOrBefore, toFrac, widgetOpPatch, type TimelineWidget, type Widgets, mergeWidgets, storedWidgets,
} from "../src/core/timelinewidgets.ts";
import { mergeSettings, settingsWrite } from "../src/core/cardsync.ts";
import { carrySettings } from "../src/core/keepunknown.ts";
import { DEFAULT_SETTINGS, type Settings, type TimelineItem } from "../src/core/model.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
const at = (y: number, m: number, d: number, h = 0, mi = 0) => new Date(y, m - 1, d, h, mi).getTime();
const iso = (t: number) => new Date(t).toISOString();
const ITEMS: TimelineItem[] = [
  { id: "wed", title: "Sam and Alex", date: "2027-04-14", createdAt: "2026-06-01T00:00:00.000Z", kind: "wedding" },
  { id: "mia", title: "Mia", date: "1997-02-02", createdAt: "2026-01-01T00:00:00.000Z", kind: "birthday" },
];
const lineAt = (id: string, t: number): Line | null => allLines(ITEMS, t, null, []).find((l) => l.id === id) ?? null;
const W = (p: Partial<TimelineWidget> = {}): TimelineWidget => ({ tl: "wed", page: "main", x: 0.5, y: 0.5, every: "daily", time: "09:00", main: "days", remSince: iso(at(2026, 12, 1)), changed: iso(at(2026, 12, 1)), ...p });
const ID = "tw7k2m9q4x1a", ID2 = "twabcdefghij";
const WIDRE = /^tw[a-z0-9]{10}$/;

// ---------- time left: one rule ----------
ok("the wedding from 13 Dec 09:00: 121 days, 17 weeks, 4 months, 0 years, all totals; the panel says the same 121", () => {
  const now = at(2026, 12, 13, 9), wed = at(2027, 4, 14);
  assert.deepEqual(remainOf(wed, now), { days: 121, weeks: 17, months: 4, years: 0 });
  assert.equal(countOf(wed, now).big, "121");
  assert.equal(Math.floor((wed - now) / DAY), 121, "the old 24 hour count agrees on a normal day");
});
ok("over the spring clock change (27 to 29 Mar 2027, London): 2 days; 24 hour days said 1", () => {
  const a = at(2027, 3, 27), b = at(2027, 3, 29);
  assert.equal(fullDays(b, a), 2);
  assert.equal(Math.floor((b - a) / DAY), 1);
  assert.equal(countOf(b, a).big + " " + countOf(b, a).unit, "2 days");
  assert.equal(pillText({ ...lineAt("wed", a)!, at: b, short: "X" }, a), "X in 2d");
});
ok("over the autumn clock change: a 25 hour day is one day; 24.5 hours short of a day reads in hours", () => {
  assert.equal(fullDays(at(2027, 11, 1), at(2027, 10, 31)), 1);
  assert.equal(fullDays(at(2027, 11, 1), at(2027, 10, 30)), 2);
  const c = countOf(at(2027, 11, 1), at(2027, 10, 31, 0, 30));
  assert.equal(c.big + " " + c.unit, "24 hours");
});
ok("full months and years: month ends, not yet a full month, a leap day", () => {
  assert.equal(remainOf(at(2027, 3, 31), at(2027, 1, 31)).months, 2);
  assert.equal(remainOf(at(2027, 3, 30), at(2027, 1, 31)).months, 1);
  assert.equal(remainOf(at(2027, 2, 28), at(2027, 1, 31)).months, 1, "31 Jan + 1 month is 28 Feb");
  assert.equal(remainOf(at(2027, 4, 13), at(2026, 12, 13, 9)).months, 3, "13 Dec 09:00 to 13 Apr 00:00 is not yet 4 months");
  assert.deepEqual(remainOf(at(2028, 2, 29), at(2027, 2, 28)), { days: 366, weeks: 52, months: 12, years: 1 });
  assert.deepEqual(remainOf(at(2026, 1, 1), at(2026, 1, 2)), { days: 0, weeks: 0, months: 0, years: 0 });
});
ok("the words: main unit big, the others below; 0 falls back to days; the last day in hours; on the day; after", () => {
  const now = at(2026, 12, 13, 9);
  const w = remainWords(lineAt("wed", now)!, { main: "months", more: ["days", "weeks"] }, now);
  assert.deepEqual([w.big, w.unit, w.line, w.more, w.say], ["4", "months", "until Sam and Alex's wedding", "121 days, 17 weeks", "4 months until Sam and Alex's wedding"]);
  assert.deepEqual(w.values, [["months", 4], ["days", 121], ["weeks", 17]]);
  const ny = { at: at(2027, 1, 1), title: "New Year 2027", short: "New Year 2027" };
  assert.equal(remainWords(ny, { main: "months", more: ["years"] }, now).say, "18 days until New Year 2027");
  assert.equal(remainWords(ny, { main: "days" }, at(2026, 12, 31, 9)).say, "15 hours until New Year 2027");
  assert.equal(remainWords(ny, { main: "days" }, at(2026, 12, 31, 23, 58)).say, "2 min until New Year 2027");
  assert.equal(remainWords(lineAt("mia", now)!, { main: "weeks", more: ["days"] }, now).say, "7 weeks until Mia turns 30");
  const day = at(2027, 4, 14, 9);
  assert.equal(remainWords(lineAt("wed", day)!, { main: "days" }, day).say, "Sam and Alex's wedding today");
  const after = at(2027, 4, 16, 9);
  assert.equal(remainWords(lineAt("wed", after)!, { main: "days" }, after).say, "Sam and Alex's wedding, 2 days ago");
  assert.equal(remainWords(ny, { main: "days" }, at(2026, 12, 30, 9)).say, "1 day until New Year 2027");
});

// ---------- records ----------
ok("cleaning: bad entries left out, units tidied, weekly gets a day, a newer build's field carried, one per timeline", () => {
  const ws = cleanWidgets({
    [ID]: { ...W({ every: "weekly", main: "months", more: ["months", "years", "days", "days", "hours"] as never }), future: { a: 1 } },
    twbadbadbad: W(), "x": W(), twaaaaaaaaaa: { ...W(), x: "left" },
    twbbbbbbbbbb: W({ tl: "wed", changed: iso(at(2026, 11, 1)) }),
    twcccccccccc: W({ tl: "mia", page: "Not A Page" }),
  });
  assert.deepEqual(Object.keys(ws), [ID]);
  assert.deepEqual([ws[ID].main, ws[ID].more], ["months", ["days", "years"]]);
  assert.equal(ws[ID].day, 2, "remSince 1 Dec 2026 is a Tuesday");
  assert.deepEqual(ws[ID].future, { a: 1 });
  assert.equal(cleanWidget({ ...W(), every: "hourly", time: "9am" })!.every, "off");
  assert.equal(cleanWidget({ ...W(), every: "hourly", time: "9am" })!.time, "09:00");
  const many: Record<string, TimelineWidget> = {};
  for (let i = 0; i < 40; i++) many[`tw${String(i).padStart(10, "0")}`] = W({ tl: `t${i}` });
  assert.equal(Object.keys(cleanWidgets(many)).length, MAX_WIDGETS);
});
ok("changes: place, place again moves (one per timeline), move across pages, remove and Undo puts back the exact record", () => {
  const t = iso(at(2026, 12, 13, 9));
  let ws = applyWidgetOp({}, { op: "place", id: ID, tl: "wed", page: "main", x: 0.1, y: 0.2 }, t)!;
  assert.deepEqual(ws[ID], { tl: "wed", page: "main", x: 0.1, y: 0.2, every: "off", time: "09:00", main: "days", remSince: t, changed: t });
  ws = applyWidgetOp(ws, { op: "place", id: ID2, tl: "wed", page: "abcd1234", x: 0.9, y: 0.9 }, t)!;
  assert.deepEqual(Object.keys(ws), [ID]);
  assert.deepEqual([ws[ID].page, ws[ID].x], ["abcd1234", 0.9]);
  ws = applyWidgetOp(ws, { op: "move", id: ID, page: "main", x: 0.3, y: 0.4 }, t)!;
  const saved = ws[ID];
  const gone = applyWidgetOp(ws, { op: "remove", id: ID }, t)!;
  assert.deepEqual(gone, {});
  const back = applyWidgetOp(gone, { op: "restore", id: ID, w: saved }, t)!;
  assert.deepEqual(back[ID], saved);
  assert.equal(applyWidgetOp(back, { op: "restore", id: ID, w: saved }, t), null, "Undo twice changes nothing");
  assert.equal(applyWidgetOp(back, { op: "move", id: ID2, page: "main", x: 0, y: 0 }, t), null);
});
ok("reminders: Save sets cadence, time, units and asked; a new schedule restarts remSince, units alone do not; Not now only asks once", () => {
  const t0 = iso(at(2026, 12, 13, 9)), t1 = iso(at(2026, 12, 13, 12));
  let ws: Widgets = { [ID]: W({ every: "off", remSince: t0, changed: t0 }) };
  ws = applyWidgetOp(ws, { op: "reminders", id: ID, every: "daily", time: "09:00", main: "months", more: ["days"] }, t1)!;
  assert.deepEqual([ws[ID].every, ws[ID].main, ws[ID].more, ws[ID].asked, ws[ID].remSince], ["daily", "months", ["days"], true, t1]);
  const t2 = iso(at(2026, 12, 14, 8));
  ws = applyWidgetOp(ws, { op: "reminders", id: ID, every: "daily", time: "09:00", main: "weeks", more: [] }, t2)!;
  assert.equal(ws[ID].remSince, t1, "units only: the schedule is the same");
  assert.equal(ws[ID].more, undefined);
  ws = applyWidgetOp(ws, { op: "reminders", id: ID, every: "weekly", time: "18:30", day: 5, main: "weeks", more: [] }, t2)!;
  assert.deepEqual([ws[ID].day, ws[ID].remSince], [5, t2]);
  const fresh: Widgets = { [ID2]: W({ every: "off" }) };
  const asked = applyWidgetOp(fresh, { op: "asked", id: ID2 }, t2)!;
  assert.equal(asked[ID2].asked, true);
  assert.equal(asked[ID2].every, "off", "Not now leaves reminders off");
  assert.equal(applyWidgetOp(asked, { op: "asked", id: ID2 }, t2), null);
});
ok("Keep on desktop on and off; a built in edited into a copy takes the widget with it", () => {
  const t = iso(at(2026, 12, 13, 9));
  let ws: Widgets = { [ID]: W({ tl: "year" }) };
  ws = applyWidgetOp(ws, { op: "desk", id: ID, on: true }, t)!;
  assert.equal(ws[ID].desk, true);
  assert.equal(applyWidgetOp(ws, { op: "desk", id: ID, on: true }, t), null);
  ws = applyWidgetOp(ws, { op: "desk", id: ID, on: false }, t)!;
  assert.equal("desk" in ws[ID], false);
  ws = applyWidgetOp(ws, { op: "retarget", from: "year", to: "my-ny-copy" }, t)!;
  assert.equal(ws[ID].tl, "my-ny-copy");
});
ok("ops from the Tab list are checked whole", () => {
  assert.equal(cleanWidgetOp({ op: "place", id: ID, tl: "wed", page: "main", x: 2, y: -1 })!.op, "place");
  assert.deepEqual(cleanWidgetOp({ op: "place", id: ID, tl: "wed", page: "main", x: 2, y: -1 }), { op: "place", id: ID, tl: "wed", page: "main", x: 1, y: 0 });
  assert.equal(cleanWidgetOp({ op: "place", id: "nope", tl: "wed", page: "main", x: 0, y: 0 }), null);
  assert.equal(cleanWidgetOp({ op: "reminders", id: ID, every: "hourly", time: "09:00" }), null);
  assert.equal(cleanWidgetOp({ op: "drop tables" }), null);
  assert.deepEqual(cleanWidgetOp({ op: "reminders", id: ID, every: "daily", time: "07:15", main: "years", more: ["years", "days"] }), { op: "reminders", id: ID, every: "daily", time: "07:15", main: "years", more: ["days"] });
});
ok("cleanup: a page deleted for good or a timeline gone drops its widget on the next write; seen marks follow; unreadable entries kept", () => {
  const st = { timelineWidgets: { [ID]: W({ page: "pg0001" }), [ID2]: W({ tl: "gone" }), twkkkkkkkkkk: W({ tl: "mia" }), twzzzzzzzzzz: { weird: true } } as never,
    timelineWidgetSeen: { [ID]: `${ID}@2026-12-12T09:00`, twkkkkkkkkkk: "twkkkkkkkkkk@2026-12-12T09:00" }, tmPagesGone: ["pg0001"] };
  const p = widgetOpPatch({ op: "desk", id: "twkkkkkkkkkk", on: true }, st, new Set(["wed", "mia"]), at(2026, 12, 13, 9))!;
  assert.deepEqual(Object.keys(p.timelineWidgets!).sort(), ["twkkkkkkkkkk", "twzzzzzzzzzz"]);
  assert.deepEqual(p.timelineWidgetSeen, { twkkkkkkkkkk: "twkkkkkkkkkk@2026-12-12T09:00" });
  assert.deepEqual(pruneWidgets({ [ID]: W() }, { timelines: new Set(["wed"]), pagesGone: [] }), { [ID]: W() }, "a page only removed (not gone for good) keeps it");
  assert.equal(widgetOpPatch({ op: "remove", id: "twnotthere00" }, st, new Set(["wed"]), 0), null);
});
ok("older builds: a 1.89 settings write never touches the widget keys; two devices changing different widgets keep both", () => {
  const base = { ...DEFAULT_SETTINGS, timelines: ITEMS, timelineWidgets: { [ID]: W() }, timelineWidgetSeen: { [ID]: `${ID}@2026-12-12T09:00` } } as Settings;
  const old = settingsWrite(base, carrySettings(base, { timelines: [ITEMS[0]] }), DEFAULT_SETTINGS, true);
  assert.deepEqual(old.data.timelineWidgets, base.timelineWidgets);
  assert.deepEqual(old.data.timelineWidgetSeen, base.timelineWidgetSeen);
  assert.deepEqual(old.changed, ["timelines"]);
  const local = { ...base, timelineWidgets: { [ID]: W({ x: 0.9 }) } } as Settings;
  const remote = { ...base, timelineWidgets: { [ID]: W(), [ID2]: W({ tl: "mia" }) } } as Settings;
  const merged = mergeSettings(local, remote, new Set(["timelineWidgets"]), base as unknown as Record<string, unknown>);
  assert.deepEqual(Object.keys(merged.timelineWidgets!).sort(), [ID, ID2].sort());
  assert.equal(merged.timelineWidgets![ID].x, 0.9);
  const seenL = { ...base, timelineWidgetSeen: { [ID]: `${ID}@2026-12-13T09:00` } } as Settings;
  const seenR = { ...base, timelineWidgetSeen: { [ID]: `${ID}@2026-12-14T09:00`, [ID2]: `${ID2}@2026-12-14T09:00` } } as Settings;
  assert.deepEqual(mergeSettings(seenL, seenR, new Set(["timelineWidgetSeen"]), base as unknown as Record<string, unknown>).timelineWidgetSeen, { [ID]: `${ID}@2026-12-14T09:00`, [ID2]: `${ID2}@2026-12-14T09:00` });
  assert.deepEqual(mergeSeen({ [ID]: `${ID}@2026-12-15T09:00` }, { [ID]: `${ID}@2026-12-14T09:00` }), { [ID]: `${ID}@2026-12-15T09:00` });
  assert.deepEqual(cleanSeen({ [ID]: `${ID2}@2026-12-14T09:00`, [ID2]: "yesterday" }), {}, "a key for another widget or not a key is dropped");
});

// Gate 2 review finding 3: two Macs edit one widget offline, then each uploads in turn (both orders). The settings merger
// (core/cardsync.ts mergeSettings) is what runs on the device that uploads second: its unsent copy against the server's.
{
  const live = new Set(["wed", "mia"]);
  const S0 = { ...DEFAULT_SETTINGS, timelines: ITEMS, timelineWidgets: { [ID]: W({ every: "off", x: 0.2, y: 0.3 }) } } as Settings;
  const opOn = (st: Settings, op: unknown, t: number) => ({ ...st, ...widgetOpPatch(op, st, live, t)! }) as Settings;
  const B0 = S0 as unknown as Record<string, unknown>;
  const ws = new Set(["timelineWidgets"]);
  /** Both orders: A uploads first and B merges onto it, or B first and A merges onto it. */
  const both = (a: Settings, b: Settings) => [mergeSettings(b, a, ws, B0).timelineWidgets, mergeSettings(a, b, ws, B0).timelineWidgets];
  ok("finding 3: a move on one Mac and a weekly reminder on the other both survive, in both upload orders", () => {
    const moved = opOn(S0, { op: "move", id: ID, page: "main", x: 0.8, y: 0.9 }, at(2026, 12, 14, 10));
    const weekly = opOn(S0, { op: "reminders", id: ID, every: "weekly", time: "18:30", day: 3, main: "weeks", more: ["days"] }, at(2026, 12, 14, 9));
    const [ab, ba] = both(moved, weekly);
    assert.deepEqual(ab, ba, "the same widget whichever uploads first");
    const w = ab![ID];
    assert.deepEqual([w.page, w.x, w.y], ["main", 0.8, 0.9], "the move survives");
    assert.deepEqual([w.every, w.time, w.day, w.main, w.more, w.asked], ["weekly", "18:30", 3, "weeks", ["days"], true], "the reminder survives");
    assert.equal(w.remSince, iso(at(2026, 12, 14, 9)), "the reminder's own start, not the move's time");
    assert.equal(w.changed, iso(at(2026, 12, 14, 10)), "the later change time");
  });
  ok("finding 3: both Macs moved the same widget: the later move wins in both upload orders", () => {
    const early = opOn(S0, { op: "move", id: ID, page: "main", x: 0.1, y: 0.1 }, at(2026, 12, 14, 9));
    const late = opOn(S0, { op: "move", id: ID, page: "main", x: 0.7, y: 0.6 }, at(2026, 12, 14, 11));
    const [ab, ba] = both(early, late);
    assert.deepEqual(ab, ba);
    assert.deepEqual([ab![ID].x, ab![ID].y], [0.7, 0.6]);
  });
  ok("finding 3: taken off the screen on one Mac while the other moved it, set a reminder or kept it on desktop: it stays off, both orders", () => {
    const off = opOn(S0, { op: "remove", id: ID }, at(2026, 12, 14, 9));
    for (const other of [
      opOn(S0, { op: "move", id: ID, page: "main", x: 0.9, y: 0.9 }, at(2026, 12, 14, 12)),
      opOn(S0, { op: "reminders", id: ID, every: "daily", time: "08:00", main: "days", more: [] }, at(2026, 12, 14, 12)),
      opOn(S0, { op: "desk", id: ID, on: true }, at(2026, 12, 14, 12)),
    ]) {
      const [ab, ba] = both(off, other);
      assert.deepEqual(ab, {}, "a pending edit merged after the removal never brings it back");
      assert.deepEqual(ba, {}, "the removal uploaded after the edit: still off");
    }
    // Its Undo (restore) after the merge adds it back as a new change, and the next merge keeps it.
    const merged = { ...S0, timelineWidgets: {} } as Settings;
    const undone = opOn(merged, { op: "restore", id: ID, w: S0.timelineWidgets![ID] }, at(2026, 12, 14, 13));
    assert.deepEqual(Object.keys(mergeSettings(undone, merged, ws, merged as unknown as Record<string, unknown>).timelineWidgets!), [ID]);
  });
  ok("finding 3: a widget added on each Mac is kept, and a newer build's field on a widget survives a part merge", () => {
    const a = { ...S0, timelineWidgets: { ...S0.timelineWidgets, [ID]: { ...S0.timelineWidgets![ID], later: { v: 2 } } } } as Settings;
    const b = opOn(S0, { op: "place", id: ID2, tl: "mia", page: "main", x: 0.4, y: 0.4 }, at(2026, 12, 14, 9));
    const [ab, ba] = both(a, b);
    assert.deepEqual(ab, ba);
    assert.deepEqual(Object.keys(ab!).sort(), [ID, ID2].sort());
    assert.deepEqual(ab![ID].later, { v: 2 });
    assert.deepEqual(mergeWidgets(undefined, { [ID]: W() }, { "odd": 1 }), { odd: 1, [ID]: W() }, "no base: both sides' entries kept");
    // A stored widget not in its cleaned form (a day kept while Off): a move here rewrites it cleaned, which is no reminder change.
    const raw = { ...S0, timelineWidgets: { [ID]: { ...W({ every: "off", x: 0.2, y: 0.3 }), day: 3 } } } as Settings;
    const mv = opOn(raw, { op: "move", id: ID, page: "main", x: 0.6, y: 0.6 }, at(2026, 12, 14, 12));
    const rem = opOn(raw, { op: "reminders", id: ID, every: "weekly", time: "18:30", day: 3, main: "days", more: [] }, at(2026, 12, 14, 9));
    for (const m of [mergeSettings(mv, rem, ws, raw as unknown as Record<string, unknown>), mergeSettings(rem, mv, ws, raw as unknown as Record<string, unknown>)])
      assert.deepEqual([m.timelineWidgets![ID].x, m.timelineWidgets![ID].every], [0.6, "weekly"]);
  });
}

// Gate 2 review finding 4: the cap of 30 is for drawing only. Two Macs with 29 widgets each place a different 30th; the
// merge keeps both (31 stored); the next move of a visible widget must keep the 31st, its place, reminder and seen mark.
ok("finding 4: 29 widgets plus a 30th placed on each Mac at once: an unrelated move keeps all 31 until one is taken off", () => {
  const tls = Array.from({ length: 31 }, (_, i) => `t${String(i).padStart(2, "0")}`);
  const wid = (i: number) => `tw${String(i).padStart(10, "0")}`;
  const live = new Set(tls);
  const ws29: Widgets = {};
  for (let i = 0; i < 29; i++) ws29[wid(i)] = W({ tl: tls[i], every: "off", x: i / 40 });
  const S0 = { ...DEFAULT_SETTINGS, timelineWidgets: ws29 } as Settings;
  const opOn = (st: Settings, op: unknown, t: number) => ({ ...st, ...widgetOpPatch(op, st, live, t)! }) as Settings;
  const macA = opOn(S0, { op: "place", id: wid(29), tl: tls[29], page: "main", x: 0.1, y: 0.2 }, at(2026, 12, 14, 9));
  const macB0 = opOn(S0, { op: "place", id: wid(30), tl: tls[30], page: "main", x: 0.7, y: 0.8 }, at(2026, 12, 14, 9, 1));
  const macB = opOn(macB0, { op: "reminders", id: wid(30), every: "weekly", time: "07:15", day: 5, main: "days", more: [] }, at(2026, 12, 14, 9, 2));
  // B uploads first; A merges onto it (the reviewer's order), and the other order too.
  for (const merged of [mergeSettings(macA, macB, new Set(["timelineWidgets"]), S0 as unknown as Record<string, unknown>),
                        mergeSettings(macB, macA, new Set(["timelineWidgets"]), S0 as unknown as Record<string, unknown>)]) {
    assert.equal(Object.keys(merged.timelineWidgets!).length, 31, "the merge keeps both 30th widgets");
    const drawn = cleanWidgets(merged.timelineWidgets);
    assert.equal(Object.keys(drawn).length, MAX_WIDGETS, "only 30 are drawn and reminded");
    const hidden = Object.keys(merged.timelineWidgets!).find((id) => !drawn[id])!;
    assert.ok([wid(29), wid(30)].includes(hidden));
    const server = { ...merged, timelineWidgetSeen: { [hidden]: `${hidden}@2026-12-11T07:15`, [wid(1)]: `${wid(1)}@2026-12-14T09:00` } } as Settings;
    const keep = server.timelineWidgets![hidden];
    const visible = Object.keys(drawn)[0];
    const after = opOn(server, { op: "move", id: visible, page: "main", x: 0.33, y: 0.44 }, at(2026, 12, 14, 12));
    assert.equal(Object.keys(after.timelineWidgets!).length, 31, "the move writes every stored widget");
    assert.deepEqual(after.timelineWidgets![hidden], keep, "the hidden one keeps its place and reminder exactly");
    assert.equal(after.timelineWidgets![visible].x, 0.33);
    assert.deepEqual(after.timelineWidgetSeen, server.timelineWidgetSeen, "its seen mark too");
    assert.equal(opOn(after, { op: "place", id: "twnewnewnew0", tl: "wed", page: "main", x: 0, y: 0 }, at(2026, 12, 14, 13)).timelineWidgets!.twnewnewnew0, undefined, "no new widget over the limit");
    // The seen write after "shown" (src/tlwatch.ts) prunes against every stored widget, not the 30 drawn.
    assert.equal(seenAfter(server.timelineWidgetSeen, `${visible}@2026-12-14T09:00`, storedWidgets(server.timelineWidgets))![hidden], `${hidden}@2026-12-11T07:15`);
    // Only an explicit removal takes one away; then the hidden one is drawn.
    const off = opOn(after, { op: "remove", id: visible }, at(2026, 12, 14, 14));
    assert.equal(Object.keys(off.timelineWidgets!).length, 30);
    assert.ok(cleanWidgets(off.timelineWidgets)[hidden], "the 31st is drawn once there is room");
  }
  assert.match(readFileSync(new URL("../src/tlwatch.ts", import.meta.url), "utf8"), /seenAfter\(cur\?\.timelineWidgetSeen, ack\.key, storedWidgets\(cur\?\.timelineWidgets\)\)/);
});

// Gate 2 round 2 finding 3: each part is judged by its own edit time. Two offline Macs start with reminders off; A sets 09:00,
// B later sets 10:00, then A moves the card (or makes another unrelated edit). B's newer reminder must win in both orders.
{
  const live = new Set(["wed", "mia"]);
  const S0 = { ...DEFAULT_SETTINGS, timelines: ITEMS, timelineWidgets: { [ID]: W({ every: "off", x: 0.2, y: 0.3 }) } } as Settings;
  const B0 = S0 as unknown as Record<string, unknown>;
  const ws = new Set(["timelineWidgets"]);
  const opOn = (st: Settings, op: unknown, t: number) => ({ ...st, ...widgetOpPatch(op, st, live, t)! }) as Settings;
  const both = (a: Settings, b: Settings) => [mergeSettings(b, a, ws, B0).timelineWidgets!, mergeSettings(a, b, ws, B0).timelineWidgets!];
  const rem = (time: string) => ({ op: "reminders", id: ID, every: "daily", time, main: "days", more: [] });
  ok("round 2 finding 3: an older reminder then a later move on A never beats B's newer reminder, both orders", () => {
    const a1 = opOn(S0, rem("09:00"), at(2026, 12, 14, 9));
    const b = opOn(S0, rem("10:00"), at(2026, 12, 14, 10));
    for (const [name, a] of [["move", opOn(a1, { op: "move", id: ID, page: "main", x: 0.8, y: 0.9 }, at(2026, 12, 14, 11))],
                             ["desk", opOn(a1, { op: "desk", id: ID, on: true }, at(2026, 12, 14, 11))],
                             ["units", opOn(a1, { op: "reminders", id: ID, every: "daily", time: "09:00", main: "weeks", more: [] }, at(2026, 12, 14, 11))]] as const) {
      const [ab, ba] = both(a, b);
      assert.deepEqual(ab, ba, name + ": the same widget whichever uploads first");
      assert.equal(ab[ID].time, "10:00", name + ": B's newer reminder");
      assert.equal(ab[ID].remSince, iso(at(2026, 12, 14, 10)));
      if (name === "move") assert.deepEqual([ab[ID].x, ab[ID].y], [0.8, 0.9], "A's move kept");
      if (name === "desk") assert.equal(ab[ID].desk, true, "A's desk kept");
      if (name === "units") assert.equal(ab[ID].main, "weeks", "A's units kept");
    }
  });
  ok("round 2 finding 3: the other way round, A's newer reminder wins over B's older one even after B moves later", () => {
    const b = opOn(opOn(S0, rem("10:00"), at(2026, 12, 14, 9)), { op: "move", id: ID, page: "main", x: 0.6, y: 0.6 }, at(2026, 12, 14, 12));
    const a = opOn(S0, rem("08:15"), at(2026, 12, 14, 10));
    const [ab, ba] = both(a, b);
    assert.deepEqual(ab, ba);
    assert.equal(ab[ID].time, "08:15");
    assert.deepEqual([ab[ID].x, ab[ID].y], [0.6, 0.6]);
  });
  ok("round 2 finding 3: two moves still go to the later move, by the move's own time (not a later desk change)", () => {
    const a = opOn(opOn(S0, { op: "move", id: ID, page: "main", x: 0.1, y: 0.1 }, at(2026, 12, 14, 9)), { op: "desk", id: ID, on: true }, at(2026, 12, 14, 12));
    const b = opOn(S0, { op: "move", id: ID, page: "main", x: 0.7, y: 0.7 }, at(2026, 12, 14, 10));
    const [ab, ba] = both(a, b);
    assert.deepEqual(ab, ba);
    assert.deepEqual([ab[ID].x, ab[ID].desk], [0.7, true]);
  });
}

// Gate 2 round 3 finding 1: an explicit edit that returned a part to the base value is still an edit (its partAt advanced).
{
  const live = new Set(["wed", "mia"]);
  const S0 = { ...DEFAULT_SETTINGS, timelines: ITEMS, timelineWidgets: { [ID]: W({ every: "off", x: 0.2, y: 0.3 }) } } as Settings;
  const B0 = S0 as unknown as Record<string, unknown>;
  const ws = new Set(["timelineWidgets"]);
  const opOn = (st: Settings, op: unknown, t: number) => ({ ...st, ...widgetOpPatch(op, st, live, t)! }) as Settings;
  const both = (a: Settings, b: Settings) => [mergeSettings(b, a, ws, B0).timelineWidgets!, mergeSettings(a, b, ws, B0).timelineWidgets!];
  const desk = (on: boolean) => ({ op: "desk", id: ID, on });
  const rem = (every: string, time: string) => ({ op: "reminders", id: ID, every, time, main: "days", more: [] });
  const move = (x: number, y: number) => ({ op: "move", id: ID, page: "main", x, y });
  ok("round 3 finding 1: A turns Keep on desktop on; B turns it on, then off later: off wins in both orders", () => {
    const a = opOn(S0, desk(true), at(2026, 12, 14, 9));
    const b = opOn(opOn(S0, desk(true), at(2026, 12, 14, 10)), desk(false), at(2026, 12, 14, 11));
    const [ab, ba] = both(a, b);
    assert.deepEqual(ab, ba, "the same widget whichever uploads first");
    assert.equal(ab[ID].desk, undefined, "B's newer Off stays off");
    const b2 = opOn(opOn(S0, desk(true), at(2026, 12, 14, 8)), desk(false), at(2026, 12, 14, 8, 30));
    const [ab2, ba2] = both(a, b2);
    assert.deepEqual(ab2, ba2);
    assert.equal(ab2[ID].desk, true, "B's Off older than A's On: A's On");
  });
  ok("round 3 finding 1: reminders: B sets 10:00 then back to Off after A's 09:00: Off wins in both orders", () => {
    const a = opOn(S0, rem("daily", "09:00"), at(2026, 12, 14, 9));
    const b = opOn(opOn(S0, rem("daily", "10:00"), at(2026, 12, 14, 10)), rem("off", "09:00"), at(2026, 12, 14, 11));
    const [ab, ba] = both(a, b);
    assert.deepEqual(ab, ba);
    assert.equal(ab[ID].every, "off");
  });
  ok("round 3 finding 1: placement: B moves away and back to where it started after A's move: B's spot wins in both orders", () => {
    const a = opOn(S0, move(0.8, 0.9), at(2026, 12, 14, 9));
    const b = opOn(opOn(S0, move(0.5, 0.5), at(2026, 12, 14, 10)), move(0.2, 0.3), at(2026, 12, 14, 11));
    const [ab, ba] = both(a, b);
    assert.deepEqual(ab, ba);
    assert.deepEqual([ab[ID].x, ab[ID].y], [0.2, 0.3]);
    const a2 = opOn(S0, move(0.8, 0.9), at(2026, 12, 14, 12));
    const [ab2, ba2] = both(a2, b);
    assert.deepEqual(ab2, ba2);
    assert.deepEqual([ab2[ID].x, ab2[ID].y], [0.8, 0.9], "A's move newer than B's return: A's spot");
  });
}

// Gate 2 round 2 finding 4: the same timeline placed on two Macs (two ids). A sets a weekly reminder, B's later placement has
// reminders off. The merge keeps both; an unrelated write must keep both, with A's reminder and seen mark.
ok("round 2 finding 4: two placements of one timeline, then an unrelated move: both widgets, A's reminder and seen mark kept", () => {
  const live = new Set(["wed", "mia"]);
  const ZID = "twzzzzzzzzzz";
  const S0 = { ...DEFAULT_SETTINGS, timelines: ITEMS, timelineWidgets: { [ZID]: W({ tl: "mia", every: "off" }) } } as Settings;
  const opOn = (st: Settings, op: unknown, t: number) => ({ ...st, ...widgetOpPatch(op, st, live, t)! }) as Settings;
  const a0 = opOn(S0, { op: "place", id: ID, tl: "wed", page: "main", x: 0.1, y: 0.1 }, at(2026, 12, 14, 9));
  const a = opOn(a0, { op: "reminders", id: ID, every: "weekly", time: "18:30", day: 3, main: "days", more: [] }, at(2026, 12, 14, 9, 5));
  const b = opOn(S0, { op: "place", id: ID2, tl: "wed", page: "main", x: 0.9, y: 0.9 }, at(2026, 12, 14, 10));
  for (const merged of [mergeSettings(a, b, new Set(["timelineWidgets"]), S0 as unknown as Record<string, unknown>),
                        mergeSettings(b, a, new Set(["timelineWidgets"]), S0 as unknown as Record<string, unknown>)]) {
    assert.deepEqual(Object.keys(merged.timelineWidgets!).sort(), [ID, ID2, ZID].sort(), "the merge keeps both placements");
    const server = { ...merged, timelineWidgetSeen: { [ID]: `${ID}@2026-12-16T18:30` } } as Settings;
    assert.equal(Object.keys(cleanWidgets(server.timelineWidgets)).filter((k) => k !== ZID).length, 1, "one card per timeline is drawn");
    const after = opOn(server, { op: "move", id: ZID, page: "main", x: 0.5, y: 0.4 }, at(2026, 12, 14, 12));
    assert.deepEqual(Object.keys(after.timelineWidgets!).sort(), [ID, ID2, ZID].sort(), "the unrelated write keeps both");
    assert.deepEqual([after.timelineWidgets![ID].every, after.timelineWidgets![ID].time, after.timelineWidgets![ID].day], ["weekly", "18:30", 3], "A's reminder kept");
    assert.deepEqual(after.timelineWidgetSeen ?? server.timelineWidgetSeen, server.timelineWidgetSeen, "A's seen mark kept");
    assert.equal(after.timelineWidgets![ZID].x, 0.5);
    // Dragging the timeline again moves the card that is drawn (the newer one), never makes a third.
    const again = opOn(after, { op: "place", id: "twthirdthird", tl: "wed", page: "main", x: 0.3, y: 0.3 }, at(2026, 12, 14, 13));
    assert.equal(again.timelineWidgets!.twthirdthird, undefined);
    assert.deepEqual([again.timelineWidgets![ID2].x, again.timelineWidgets![ID].x], [0.3, 0.1], "the drawn (newer) one moved");
  }
});

// ---------- placement ----------
ok("placement: kept fully on screen, fractions round trip, a small screen and a card bigger than the room", () => {
  const box = { w: 1440, h: 900, top: 58, bottom: 66 };
  assert.deepEqual(clampXY(box, 272, 150, -300, 2000), { x: 12, y: 900 - 66 - 150 });
  const f = toFrac(box, 272, 150, 420, 290);
  const r = fromFrac(box, 272, 150, f.x, f.y);
  assert.ok(Math.abs(r.x - 420) < 0.2 && Math.abs(r.y - 290) < 0.2, JSON.stringify(r));
  const small = { w: 900, h: 560, top: 58, bottom: 66 };
  const s = fromFrac(small, 272, 150, 1, 1);
  assert.deepEqual(s, { x: 900 - 12 - 272, y: 560 - 66 - 150 });
  assert.deepEqual(clampXY({ w: 200, h: 120, top: 58, bottom: 66 }, 272, 150, 50, 50), { x: 12, y: 58 }, "no room: top left, never off the top");
});

// ---------- the schedule ----------
const show = (it: ReturnType<typeof reminderFor>) => (it ? `${it.key} ${new Date(it.show).toString().slice(0, 21)}` : "none");
ok("daily: the next slot ahead, due once its time comes, its window ends at midnight, the newest slot only after a long sleep", () => {
  const w = W({ remSince: iso(at(2026, 12, 13, 8)) });
  const next = reminderFor(ID, w, (t) => lineAt("wed", t), undefined, at(2026, 12, 13, 8, 30))!;
  assert.equal(next.key, `${ID}@2026-12-13T09:00`);
  assert.equal(next.show, at(2026, 12, 13, 9));
  assert.equal(next.until, at(2026, 12, 14));
  const due = reminderFor(ID, w, (t) => lineAt("wed", t), undefined, at(2026, 12, 13, 10))!;
  assert.equal(due.key, `${ID}@2026-12-13T09:00`, "an hour late it is still due today");
  const late = reminderFor(ID, w, (t) => lineAt("wed", t), undefined, at(2026, 12, 14, 8));
  assert.equal(late!.key, `${ID}@2026-12-14T09:00`, "yesterday's window is over: the next one");
  const woke = reminderFor(ID, w, (t) => lineAt("wed", t), `${ID}@2026-12-13T09:00`, at(2026, 12, 17, 11));
  assert.equal(woke!.key, `${ID}@2026-12-17T09:00`, "asleep for three days: one card, today's");
  assert.equal(slotAtOrBefore({ every: "off", time: "09:00" }, at(2026, 12, 13, 10)), null);
});
ok("seen: today's shown, so the next is tomorrow; turned on after today's time, the first is tomorrow", () => {
  const w = W({ remSince: iso(at(2026, 12, 13, 8)) });
  assert.equal(reminderFor(ID, w, (t) => lineAt("wed", t), `${ID}@2026-12-13T09:00`, at(2026, 12, 13, 9, 30))!.key, `${ID}@2026-12-14T09:00`);
  const later = W({ remSince: iso(at(2026, 12, 13, 10)) });
  assert.equal(reminderFor(ID, later, (t) => lineAt("wed", t), undefined, at(2026, 12, 13, 10, 5))!.key, `${ID}@2026-12-14T09:00`);
});
ok("the time edit rule: shown at 09:00, moved to 15:00 the same day, nothing more today (Daily) or this week (Weekly)", () => {
  const seen = `${ID}@2026-12-14T09:00`;   // Monday 14 Dec
  const moved = W({ time: "15:00", remSince: iso(at(2026, 12, 14, 12)) });
  assert.equal(reminderFor(ID, moved, (t) => lineAt("wed", t), seen, at(2026, 12, 14, 15, 30))!.key, `${ID}@2026-12-15T15:00`);
  assert.equal(reminderFor(ID, moved, (t) => lineAt("wed", t), seen, at(2026, 12, 14, 12, 1))!.key, `${ID}@2026-12-15T15:00`);
  const weekly = W({ every: "weekly", day: 5, time: "18:00", remSince: iso(at(2026, 12, 14, 12)) });
  assert.equal(reminderFor(ID, weekly, (t) => lineAt("wed", t), seen, at(2026, 12, 14, 12, 1))!.key, `${ID}@2026-12-25T18:00`, "not this Friday (18 Dec), next week's");
  assert.equal(seenBlocks("weekly", seen, at(2026, 12, 20, 18)), true, "Sunday is the same week");
  assert.equal(seenBlocks("weekly", seen, at(2026, 12, 21, 9)), false, "Monday starts a new week");
  assert.equal(periodOf("daily", at(2026, 12, 14, 23, 59)), "2026-12-14");
  assert.equal(periodOf("weekly", at(2026, 12, 20)), "2026-12-14");
});
ok("weekly: the chosen weekday at the chosen time", () => {
  const w = W({ every: "weekly", day: 3, time: "07:30", remSince: iso(at(2026, 12, 1)) });   // Wednesdays
  assert.equal(slotAfter(w, at(2026, 12, 13, 9)), at(2026, 12, 16, 7, 30));
  assert.equal(slotAtOrBefore(w, at(2026, 12, 13, 9)), at(2026, 12, 9, 7, 30));
  assert.equal(remLine(w), "Wednesdays at 07:30");
  assert.equal(remLine(W()), "Daily at 09:00");
  assert.equal(remLine(W({ every: "off" })), null);
});
ok("a one off: the day itself says today, then reminders stop; a yearly one rolls on to next year", () => {
  const w = W();
  const day = reminderFor(ID, w, (t) => lineAt("wed", t), `${ID}@2027-04-13T09:00`, at(2027, 4, 14, 9, 5))!;
  assert.deepEqual([day.state, day.words.say], ["today", "Sam and Alex's wedding today"]);
  assert.equal(reminderFor(ID, w, (t) => lineAt("wed", t), `${ID}@2027-04-14T09:00`, at(2027, 4, 14, 10)), null);
  assert.equal(reminderFor(ID, w, (t) => lineAt("wed", t), undefined, at(2027, 4, 15, 10)), null);
  const mia = W({ tl: "mia", main: "days" });
  const after = reminderFor(ID, mia, (t) => lineAt("mia", t), `${ID}@2027-02-02T09:00`, at(2027, 2, 2, 9, 30))!;
  assert.equal(after.key, `${ID}@2027-02-03T09:00`);
  assert.equal(after.words.say, "363 days until Mia turns 31");
});
ok("clock change days: the 09:00 slot is 09:00 local on both sides of it", () => {
  const w = W({ remSince: iso(at(2027, 3, 27)) });
  const sat = reminderFor(ID, w, (t) => lineAt("wed", t), undefined, at(2027, 3, 27, 10))!;
  const sun = reminderFor(ID, w, (t) => lineAt("wed", t), sat.key, at(2027, 3, 27, 10))!;
  assert.equal(new Date(sat.show).getHours(), 9);
  assert.equal(new Date(sun.show).getHours(), 9);
  assert.equal(sun.show - sat.show, 23 * 3600_000, "the night the clocks go forward is 23 hours");
  assert.equal(occKey(ID, sun.show), `${ID}@2027-03-28T09:00`);
});
ok("the list for the Mac: soonest first, Off and gone timelines send nothing", () => {
  const ws: Widgets = { [ID]: W({ remSince: iso(at(2026, 12, 13, 8)) }), [ID2]: W({ tl: "mia", time: "08:45", remSince: iso(at(2026, 12, 13, 8)) }),
    twoffoffoff0: W({ tl: "wed2", every: "off" }), twgonegone00: W({ tl: "gone" }) };
  const items = reminderItems(ws, lineAt, {}, at(2026, 12, 13, 8, 30));
  assert.deepEqual(items.map((i) => i.key), [`${ID2}@2026-12-13T08:45`, `${ID}@2026-12-13T09:00`]);
  assert.ok(show(items[0] as never).length > 0);
});

// ---------- the bridge ----------
ok("privacy: an item holds only the card's words and numbers: no timeline id, date, kind or note", () => {
  const it = reminderFor(ID, W({ remSince: iso(at(2026, 12, 13, 8)), main: "months", more: ["days", "weeks"] }), (t) => lineAt("wed", t), undefined, at(2026, 12, 13, 8, 30))!;
  assert.deepEqual(Object.keys(it).sort(), ["colour", "key", "progress", "show", "state", "title", "until", "values", "words"]);
  assert.deepEqual(Object.keys(it.words).sort(), ["big", "line", "more", "say", "unit"]);
  const json = JSON.stringify(it);
  for (const bad of ["2027-04-14", "\"wed\"", "\"wedding\"", "\"kind\"", "createdAt", "\"Sam and Alex\""]) assert.equal(json.includes(bad), false, bad);
  assert.equal(it.words.say, "4 months until Sam and Alex's wedding");
  assert.deepEqual(it.values, [["months", 4], ["days", 121], ["weeks", 17]]);
  assert.equal(it.colour, "#E8C468");
});
ok("sessions: no owner sends drop; a new owner gets a new session; the Mac's answers count only for this session", () => {
  let i = 0;
  const mint = () => `sid${++i}`;
  assert.deepEqual(nextMessage(sessionFor(null, null, mint), []), { type: "tlw:next", sid: null, items: [], drop: true });
  const a = sessionFor(null, "owner-a", mint)!;
  assert.equal(sessionFor(a, "owner-a", mint), a);
  const b = sessionFor(a, "owner-b", mint)!;
  assert.notEqual(b.sid, a.sid);
  const key = `${ID}@2026-12-13T09:00`;
  assert.deepEqual(ackOf(`shown|${key}|${b.sid}`, b), { act: "shown", key, wid: ID });
  assert.equal(ackOf(`shown|${key}|${a.sid}`, b), null, "an answer from the old session");
  assert.equal(ackOf(`shown|${key}|${b.sid}`, null), null);
  assert.deepEqual(ackOf(`deskOff|${ID}|${b.sid}`, b), { act: "deskOff", wid: ID });
  assert.equal(ackOf(`shown|tw@bad|${b.sid}`, b), null);
  assert.deepEqual(deskMessage(null, [{} as never]), { type: "tlw:desk", sid: null, cards: [] });
});
ok("seen only after shown: closed and dropped write nothing; a later key wins; an older or unknown one is ignored", () => {
  const ws: Widgets = { [ID]: W() };
  const s1 = seenAfter({}, `${ID}@2026-12-13T09:00`, ws)!;
  assert.deepEqual(s1, { [ID]: `${ID}@2026-12-13T09:00` });
  assert.equal(seenAfter(s1, `${ID}@2026-12-13T09:00`, ws), null, "the same twice changes nothing");
  assert.equal(seenAfter(s1, `${ID}@2026-12-12T09:00`, ws), null, "an older one");
  assert.equal(seenAfter(s1, `${ID2}@2026-12-13T09:00`, ws), null, "no such widget");
  const ses = { who: "o", sid: "s" };
  assert.equal(ackOf(`closed|${ID}@2026-12-13T09:00|s`, ses)!.act, "closed");
  assert.equal(ackOf(`dropped|${ID}@2026-12-13T09:00|s`, ses)!.act, "dropped");
});
ok("desktop cards: only Keep on desktop widgets whose timeline is there, with the card's own words", () => {
  const ws: Widgets = { [ID]: W({ desk: true, main: "months", more: ["days"] }), [ID2]: W({ tl: "mia" }), twgonegone00: W({ tl: "gone", desk: true }) };
  const cards = deskCards(ws, lineAt, at(2026, 12, 13, 9));
  assert.equal(cards.length, 1);
  assert.deepEqual([cards[0].wid, cards[0].big, cards[0].unit, cards[0].more, cards[0].rem, cards[0].kind, cards[0].title], [ID, "4", "months", "121 days", "Daily at 09:00", "Wedding", "Sam and Alex's wedding"]);
});

ok("the Mac's limits (interface.md 5.1 and 11): long titles and many widgets still give payloads the Mac accepts whole", () => {
  const long = "A".repeat(60) + " and " + "B".repeat(150);
  const items: TimelineItem[] = Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, title: `${long} ${i}`, date: "2027-04-14", createdAt: "2026-06-01T00:00:00.000Z", kind: i % 2 ? "wedding" : "birthday" }));
  const find = (id: string, t: number) => allLines(items, t, null, []).find((l) => l.id === id) ?? null;
  const raw: Record<string, TimelineWidget> = {};
  items.forEach((it, i) => { raw[`tw${String(i).padStart(10, "0")}`] = W({ tl: it.id, desk: true, main: "months", more: ["days", "weeks", "years"], remSince: iso(at(2026, 12, 13, 8)) }); });
  const ws = cleanWidgets(raw);
  const now = at(2026, 12, 13, 8, 30);
  const ses = sessionFor(null, "owner", () => "0123456789abcdef01")!;
  const next = JSON.parse(JSON.stringify(nextMessage(ses, reminderItems(ws, find, {}, now))));
  const desk = JSON.parse(JSON.stringify(deskMessage(ses, deskCards(ws, find, now))));
  const KEYRE = /^tw[a-z0-9]{10}@\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, COLOUR = /^#[0-9A-Fa-f]{6}$/, SID = /^[0-9A-Za-z]{8,64}$/;
  assert.match(next.sid, SID);
  assert.ok(next.items.length > 0 && next.items.length <= 30, String(next.items.length));
  for (const it of next.items) {
    assert.match(it.key, KEYRE); assert.ok(it.key.length <= 40);
    assert.ok(it.until > it.show && it.until - it.show <= 7 * 86400000);
    assert.ok(it.state === "upcoming" || it.state === "today");
    assert.ok(it.title.length > 0 && it.title.length <= 80); assert.match(it.colour, COLOUR);
    assert.ok(it.words.big.length > 0 && it.words.big.length <= 16 && it.words.unit.length <= 24);
    assert.ok(it.words.line.length <= 120 && it.words.more.length <= 80 && it.words.say.length > 0 && it.words.say.length <= 160);
    assert.ok(Array.isArray(it.values) && it.values.length <= 6 && it.values.every(([u, v]: [string, number]) => /^[a-z]{1,12}$/.test(u) && v >= 0));
    assert.ok(it.progress === null || (it.progress >= 0 && it.progress <= 1));
    assert.deepEqual(Object.keys(it).sort(), ["colour", "key", "progress", "show", "state", "title", "until", "values", "words"]);
  }
  assert.equal(next.items.some((it: { vol?: unknown }) => "vol" in it), false, "no volume field (section 11)");
  assert.match(desk.sid, SID);
  assert.ok(desk.cards.length > 0 && desk.cards.length <= 30, String(desk.cards.length));
  for (const c of desk.cards) {
    assert.ok(WIDRE.test(c.wid)); assert.match(c.colour, COLOUR);
    assert.ok(c.title.length > 0 && c.title.length <= 80 && c.big.length > 0 && c.big.length <= 16);
    assert.ok(c.kind.length <= 24 && c.unit.length <= 24 && c.more.length <= 80 && c.date.length <= 40 && (c.rem === null || c.rem.length <= 40));
  }
});

// ---------- sounds ----------
ok("sounds: three named intents, gentle (quiet, short), the chime is two notes and nothing repeats", () => {
  assert.deepEqual(Object.keys(TLW_TONES), ["tlw-lift", "tlw-place", "tlw-chime"]);
  for (const tones of Object.values(TLW_TONES)) for (const t of tones) { assert.ok(t.peak <= 0.1); assert.ok(t.dur <= 1.5); assert.ok(t.at < 0.5); }
  assert.deepEqual([...new Set(TLW_TONES["tlw-chime"].map((t) => t.at))], [0, 0.17]);
});
ok("no em or en dashes in the new files", () => {
  for (const f of ["core/timelinewidgets.ts", "core/timelines.ts"]) assert.equal(/[–—]/.test(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8")), false, f);
});

console.log(`\n${n} checks passed`);
