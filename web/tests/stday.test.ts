// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/stday.test.ts
// The numbers of the new Screen time (core/stday.ts): the parts add up to the total, the same app has one number everywhere, today starts when
// the person's day starts, and more or less is only said of the same length of day. Then: nothing the old screen had is missing in the new one.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { awayToday, clockDay, compareNow, compareWhole, fewOf, lineApps, openBreak, reasonsBefore, rowsOf, secsOf, todayView, usualDay, weekOf, type Days } from "../src/core/stday.ts";
import { HOUR, joinLines, planLines, toHours, type Timeline } from "../src/core/stline.ts";
import type { Doc, ScreenTimeApp, ScreenTimeDevice, StLine } from "../src/core/model.ts";

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };
const M = 60_000, tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime();   // November: no clock change in Europe or Georgia
const A = [{ id: "ex.a", name: "Alder" }, { id: "ex.b", name: "Birch" }, { id: "ex.c", name: "Cedar" }];
const G = A.map((a) => ({ ...a, id: "gos:" + a.id }));
/** A made up counter: the line of what ran, as the Mac or the phone keeps it. */
const line = (now: number, hours: number, segs: [number, number, number][], apps = A): Timeline => {
  const from = now - hours * HOUR, s = segs.map(([a, x, y]) => [a, Math.max(x, from), Math.min(y, now)] as [number, number, number]).filter(([, x, y]) => y > x).sort((p, q) => p[1] - q[1]);
  const away: [number, number][] = []; let t = from;
  for (const [, x, y] of s) { if (x - t > M) away.push([t, x]); t = Math.max(t, y); }
  return { now, from, apps, segs: s, away };
};
const days = (o: Record<string, ScreenTimeApp[]>, device: ScreenTimeDevice = "mac"): Days => new Map(Object.entries(o).map(([day, apps]) => [day, { data: { day, device, apps, updatedAt: "" } }]));
const record = (segs: [number, number, number][], day: number, apps = A) => lineApps({ now: 0, from: 0, apps, segs, away: [] }, apps === A ? "mac" : "gos", at(day, 0), at(day + 1, 0));

ok("the rows add up to the total, whatever the seconds", () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 400; k++) {
    const apps = Array.from({ length: 1 + Math.floor(rnd() * 45) }, (_, i) => ({ id: `x${i}`, name: `App ${i}`, secs: Math.floor(rnd() ** 3 * 9000) + 1 }));
    const { rows, min } = rowsOf(apps), { top, rest } = fewOf(rows);
    assert.equal(min, Math.floor(secsOf(apps) / 60));
    assert.equal(rows.reduce((x, r) => x + r.min, 0), min);
    assert.equal(top.reduce((x, r) => x + r.min, 0) + (rest?.min ?? 0), min, "the few and the rest");
    assert.equal(top.length + (rest?.n ?? 0), apps.length, "no app is lost");
    for (const r of rows) assert.ok(Math.abs(r.min - r.secs / 60) < 1);
    assert.ok(Math.abs(rows.reduce((x, r) => x + r.part, 0) - 1) < 1e-9, "the bars are parts of the whole");
  }
});
ok("nothing, one, five and forty apps", () => {
  assert.deepEqual(rowsOf([]), { rows: [], min: 0 });
  const of = (k: number) => fewOf(rowsOf(Array.from({ length: k }, (_, i) => ({ id: `x${i}`, name: `x${i}`, secs: 600 - i }))).rows);
  assert.equal(of(1).top.length, 1); assert.equal(of(5).top.length, 5); assert.equal(of(5).rest, null);
  assert.equal(of(6).top.length, 4); assert.equal(of(6).rest!.n, 2); assert.equal(of(40).rest!.n, 36);
});
ok("the day starts at midnight: the record is the number, and the line of today is about today only", () => {
  const now = at(12, 3, 2), segs: [number, number, number][] = [[0, at(11, 21), at(11, 23, 30)], [1, at(12, 0, 30), at(12, 1, 20)], [0, at(12, 2, 50), now]];
  const rec = days({ "2026-11-12": record(segs, 12), "2026-11-11": record(segs, 11) }), v = todayView({ device: "mac", days: rec, tl: line(now, 24, segs), now, tz, atMin: 0 });
  assert.equal(v.from, "record"); assert.equal(v.secs, 62 * 60); assert.equal(v.start, at(12, 0));
  // The developer's picture: the same app with two numbers, one of today and one of the last 24 hours. Here both come from one stretch.
  const drawn = lineApps(line(now, 24, segs), "mac", v.start, now);
  assert.deepEqual(drawn.map((a) => [a.id, a.secs]), v.apps.map((a) => [a.id, a.secs]));
  assert.notEqual(lineApps(line(now, 24, segs), "mac", now - 24 * HOUR, now).find((a) => a.id === "ex.a")!.secs, v.apps.find((a) => a.id === "ex.a")!.secs);
});
ok("a day that starts at 4:00: at 3 in the morning the evening still counts, at 5 a new day has begun", () => {
  const segs: [number, number, number][] = [[0, at(11, 2), at(11, 3)], [0, at(11, 21), at(11, 23)], [1, at(12, 1), at(12, 2)], [2, at(12, 4, 10), at(12, 4, 40)]];
  const rec = days({ "2026-11-11": record(segs, 11), "2026-11-12": record(segs, 12) });
  const night = todayView({ device: "mac", days: rec, tl: line(at(12, 3), 24, segs), now: at(12, 3), tz, atMin: 240 });
  assert.equal(night.day, "2026-11-11"); assert.equal(night.start, at(11, 4)); assert.equal(night.secs, 3 * 3600); assert.equal(night.from, "line");
  const morning = todayView({ device: "mac", days: rec, tl: line(at(12, 5), 24, segs), now: at(12, 5), tz, atMin: 240 });
  assert.equal(morning.day, "2026-11-12"); assert.equal(morning.secs, 30 * 60);
  const none = todayView({ device: "mac", days: days({ "2026-11-12": record(segs.slice(0, 3), 12) }), tl: null, now: at(12, 3), tz, atMin: 240 });
  assert.equal(none.midnight, true); assert.equal(none.start, at(12, 0)); assert.equal(none.secs, 3600);
});
ok("just after midnight", () => {
  const now = at(12, 0, 4), v = todayView({ device: "mac", days: days({ "2026-11-11": [{ ...A[0], secs: 9000 }] }), tl: line(now, 48, [[0, at(11, 9), at(11, 11, 30)]]), now, tz, atMin: 0 });
  assert.equal(v.secs, 0); assert.deepEqual(v.apps, []);
  assert.equal(compareNow({ device: "mac", view: v, days: days({}), tl: line(now, 24, []), past: line(now, 48, [[0, at(11, 9), at(11, 11, 30)]]), now, tz, atMin: 0 }), null, "too short to say anything");
});

const two: [number, number, number][] = [[0, at(11, 0, 10), at(11, 1)], [1, at(11, 14), at(11, 19)], [2, at(12, 0, 5), at(12, 2, 35)]];
ok("at 3 in the morning: held against yesterday until 3, never against the whole day", () => {
  const now = at(12, 3), rec = days({ "2026-11-11": record(two, 11), "2026-11-12": record(two, 12) }), tl = line(now, 24, two), view = todayView({ device: "mac", days: rec, tl, now, tz, atMin: 0 });
  assert.equal(view.secs, 150 * 60);
  assert.deepEqual(compareNow({ device: "mac", view, days: rec, tl, past: line(now, 48, two), now, tz, atMin: 0 }), { dir: "more", secs: 100 * 60 });
  assert.ok(view.secs < secsOf(record(two, 11)), "the old screen said: less than yesterday");
});
ok("without 48 hours: the phone's own line gives the same answer from yesterday's record", () => {
  const now = at(12, 3), rec = days({ "2026-11-11": record(two, 11, G), "2026-11-12": record(two, 12, G) }, "gos"), tl = line(now, 24, two, G), view = todayView({ device: "gos", days: rec, tl, now, tz, atMin: 0 });
  assert.deepEqual(compareNow({ device: "gos", view, days: rec, tl, now, tz, atMin: 0 }), { dir: "more", secs: 100 * 60 });
});
ok("from the vault, cut into hours: right, or about, or about the same, never plainly wrong", () => {
  const all: [number, number, number][] = [[0, at(11, 9), at(11, 12, 30)], [1, at(11, 14), at(11, 17)], [0, at(12, 8), at(12, 14, 10)]];
  for (const [h, m] of [[14, 20], [14, 0], [14, 59], [10, 30], [16, 45], [23, 30]]) {
    const now = at(12, h, m), rec = days({ "2026-11-11": record(all, 11), "2026-11-12": record(all.map(([a, s, e]) => [a, s, Math.min(e, now)]), 12) });
    let docs: Doc<StLine>[] = [];   // saved every ten minutes for two days, as the app does
    for (let t = at(11, 0, 10); t <= now; t += 10 * M) { const w = planLines(docs, toHours(line(t, 24, all.filter(([, s]) => s < t).map(([a, s, e]) => [a, s, Math.min(e, t)])), "mac", "")); for (const x of w) { const d = { id: x.id ?? `h${x.data.slot}`, ws: null, kind: "stline", data: x.data, author: null, updatedAt: "" } as Doc<StLine>; docs = [...docs.filter((y) => y.id !== d.id), d]; } }
    const tl = joinLines(docs, "mac", now - 24 * HOUR, now)!, view = todayView({ device: "mac", days: rec, tl, now, tz, atMin: 0 });
    const c = compareNow({ device: "mac", view, days: rec, tl, saved: true, now, tz, atMin: 0 })!, real = secsOf(lineApps(line(now, 24, all), "mac", at(12, 0), now)) - secsOf(lineApps(line(now, 48, all), "mac", at(11, 0), now - 24 * HOUR));
    if (c.dir !== "same") assert.equal(c.dir, real > 0 ? "more" : "less", `${h}:${m}`);
    if (c.dir !== "same" && !c.about) assert.ok(Math.abs(c.secs - Math.abs(real)) <= 120);
    if (c.about) assert.ok(Math.abs(c.secs - Math.abs(real)) <= 45 * 60, `${h}:${m}: said ${c.secs}, is ${real}`);
  }
});
ok("too little to compare: nothing is said", () => {
  const now = at(12, 15), tl = line(now, 24, [[0, at(12, 9), at(12, 12)]], G), rec = days({ "2026-11-12": [{ ...G[0], secs: 10800 }] }, "gos"), view = todayView({ device: "gos", days: rec, tl, now, tz, atMin: 0 });
  assert.equal(compareNow({ device: "gos", view, days: rec, tl, now, tz, atMin: 0 }), null, "nothing yesterday");
  assert.equal(compareNow({ device: "gos", view, days: rec, tl: null, now, tz, atMin: 0 }), null, "no line");
  assert.equal(compareNow({ device: "mac", view: { ...view }, days: days({}), tl, past: line(now, 48, [[0, at(12, 9), at(12, 12)]]), now, tz, atMin: 0 }), null, "the first day of all");
  assert.equal(usualDay(days({ "2026-11-10": [{ ...A[0], secs: 9999 }], "2026-11-11": [{ ...A[0], secs: 9999 }] }), "2026-11-12"), null, "two days are not usual");
});
ok("a usual whole day: the middle one, without today, and only whole days are held against it", () => {
  const d = days({ "2026-11-08": [{ ...A[0], secs: 3600 }], "2026-11-09": [{ ...A[0], secs: 7200 }], "2026-11-10": [{ ...A[0], secs: 90000 }], "2026-11-11": [{ ...A[0], secs: 20 }], "2026-11-12": [{ ...A[0], secs: 60 }] });
  assert.equal(usualDay(d, "2026-11-12"), 7200);
  assert.deepEqual(compareWhole(3600, 7200), { dir: "less", secs: 3600 }); assert.equal(compareWhole(7300, 7200)!.dir, "same"); assert.equal(compareWhole(1, null), null);
});
ok("the week ends with today as it is shown", () => {
  const v = { day: "2026-11-12", start: 0, apps: [], secs: 777, from: "line" as const }, w = weekOf(days({ "2026-11-11": [{ ...A[0], secs: 5 }], "2026-11-12": [{ ...A[0], secs: 6 }] }), v);
  assert.deepEqual(w.map((x) => x.secs), [0, 0, 0, 0, 0, 5, 777]); assert.equal(w[0].day, "2026-11-06");
});
ok("the question about being away is open only when it is", () => {
  const start = at(12, 0), gap: [number, number] = [at(12, 1, 25), at(12, 3, 1)], entry = (s: number, reason: string, mins = 10) => ({ s: s / 1000, e: s / 1000 + mins * 60, reason });
  assert.deepEqual(openBreak(gap, [], start), gap);
  assert.equal(openBreak(gap, [entry(gap[0] + 40_000, "Walk")], start), null, "answered");
  assert.equal(openBreak(gap, [entry(gap[0], "AFK")], start), null, "the AFK timer wrote on it");
  assert.equal(openBreak([at(11, 20), at(11, 21)], [], start), null, "yesterday's"); assert.equal(openBreak(null, [], start), null);
  assert.deepEqual(reasonsBefore([entry(1e6, "Lunch"), entry(2e6, "walk"), entry(3e6, "Walk"), entry(4e6, "AFK")], ["Nap", "Lunch"]), ["walk", "Lunch", "Nap"]);
  // A break over midnight counts from midnight on. The old line "Away today" left it out.
  assert.deepEqual(awayToday([{ s: at(11, 23) / 1000, e: at(12, 1) / 1000, reason: "Sleep" }, entry(at(12, 2), "Walk")], start, at(12, 3)), [["Sleep", 3600], ["Walk", 600]]);
});
ok("1Password and Signal never show, also from an old line", () => {
  const now = at(12, 9), tl = line(now, 24, [[0, at(12, 8), at(12, 8, 30)], [1, at(12, 8, 30), now]], [{ id: "org.whispersystems.signal-desktop", name: "Signal" }, A[0]]);
  assert.deepEqual(lineApps(tl, "mac", at(12, 0), now).map((a) => a.name), ["Alder"]);
});

// ---------- nothing the old screen had is missing ----------
// Each row: what the old Screen time has (its own code, so a row cannot go stale), and the code of the new one that does it.
const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
const OLD = src("views/TaskMap.tsx") + src("views/StTimeline.tsx") + src("views/ScreenTime.tsx"), NEW = src("master/screentime/MasterScreenTime.tsx"), WORDS = src("master/screentime/words.ts"), LINE = src("views/StTimeline.tsx");
const TABLE: [string, RegExp, RegExp, string?][] = [
  ["Mac or Phone", /StDeviceSwitch value=\{dev\}/, /"mac", "gos"\] as const\)\.map/],
  ["today's total", /tm-st-total/, /<Total min=\{min\}/],
  ["against yesterday", /than yesterday/, /compareNow\(/],
  ["a usual day", /a day this week/, /usualDay\(/],
  ["the last break: from, to, how long", /Last on \$/, /TW\.awayFrom\(/],
  ["why were you away", /Why were you away/, /openBreak\(/],
  ["reasons used before", /tm-why-list/, /reasonsBefore\(/],
  ["take a reason off the list", /onDrop\(r\)/, /R\.drop\(r\)/],
  ["type a reason, for this break", /tm-why-in/, /use\(false\)/],
  ["and keep it", /Save to list/, /use\(true\)/],
  ["another break, picked on the line", /onPickAway=/, /onPickAway=\{isMac \? setPicked/],
  ["change a reason", /current=\{reasonOf/, /now=\{reason\}/],
  ["away today, by reason", /Away today/, /awayToday\(/],
  ["the day as a line", /<StTimeline/, /<StTimeline/],
  ["the last hours, as many as set in Settings", /tmStHours \?\? 24/, /tmStHours \?\? 24/],
  ["which app when", /stl-legend/, /plain=\{\{ hit: hit\?\.id/],
  ["zoom, drag, show all, what is under the mouse", /stl-zoom/, /stl-zoom[\s\S]*/, "line"],
  ["how far the other device sent", /Sent from your/, /TW\.sent\(/],
  ["not sent yet, on the line", /not sent yet/, /not sent yet/, "line"],
  ["all apps with their time", /ScreenTimeBars apps=\{apps\}/, /list = all \|\| !rest \? rows : top/],
  ["app icons", /useAppIcons\(/, /useAppIcons\(/],
  ["the last seven days", /tm-st-week/, /<Week /],
  ["save as a file", /downloadScreenTime\(dev/, /downloadScreenTime\(dev/],
  ["off, and Turn on", /macStOffText/, /psSettings:screenTime", on: true/],
  ["why there is nothing", /macStEmptyText/, /macStEmptyText/],
  ["why there is no line", /No timeline from your Mac yet/, /TW\.noLineMac/],
  ["who counts, and that it is encrypted", /encrypted in your vault/, /TW\.counted\(/],
  ["the total on its button", /tm-st-v num/, /tm-st-v num/],
];
ok(`all ${TABLE.length} things the old screen has are in the new one`, () => {
  for (const [what, was, is, where] of TABLE) { assert.match(OLD, was, `the old screen changed: ${what}`); assert.match(where === "line" ? LINE : NEW, is, `missing in the new one: ${what}`); }
});
ok("one place for a day's numbers, and it saves nothing", () => {
  assert.doesNotMatch(NEW, /fmtDur|totalSecs|saveScreenTime|saveScreenLine/);
  assert.doesNotMatch(src("core/stday.ts"), /localStorage|saveS|put\(/);
  assert.doesNotMatch(NEW + WORDS + src("master/screentime/screentime.css") + src("core/stday.ts"), /[\u2013\u2014]/, "no long dashes");
});
void clockDay;
console.log(`${n} passed`);
