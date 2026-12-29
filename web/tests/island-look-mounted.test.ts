// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/island-look-mounted.test.ts
// The island look editor keeps a newer setting that came down while it was open, and saves only what was really picked. Plain rules
// only: the part that opened the real editor used Playwright's WebKit, which cannot be muted and is not Brave, so it was taken out on
// 23 Dec 2026. No test may start such a browser (tests/silent-preload.mjs).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { islandLookEdit, islandPrefs, patchIslandPrefs } from "../src/core/island.ts";
import { CAL_IDLE, calLine } from "../src/core/calstatus.ts";
import { calendarNewerFirst, feedCalendar, mainCalendar } from "../src/core/calfeeds.ts";
import type { CalendarSnap } from "../src/core/model.ts";

const original = islandPrefs({ mode: "notch", notch: { fill: "#000000" } });
const remote = patchIslandPrefs(original, { mode: "pill", notch: { fill: "#ffffff" } });
const edit = islandLookEdit("notch", { color: "#3d7bff" });
assert.deepEqual(edit, { notch: { color: "#3d7bff" } });
const result = patchIslandPrefs(remote, edit);
assert.equal(result.notch.fill, "#ffffff");
assert.equal(result.mode, "pill", "editing around the notch does not overwrite a separately chosen island mode");
const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
assert.match(src("views/IslandSettings.tsx"), /onSave=\{\(\.\.\.edit\) => save\(islandLookEdit\(\.\.\.edit\)\)\}/);
assert.match(src("views/IslandLook.tsx"), /onSave\("notch", x as Partial<NotchLook>\)/);
assert.match(src("views/IslandLook.tsx"), /if \(!typedEdit\.current\) return;/);

const snap = (at: string, account = "mac"): { data: CalendarSnap } => ({ data: { account, at, from: at, to: at, events: [] } });
const old = snap("2026-11-29T10:00:00Z"), latest = snap("2026-11-29T10:00:00.800Z"), arrival = snap("2026-11-29T10:00:00.400Z");
assert.equal(mainCalendar([old, latest, arrival]), latest);
assert.equal(mainCalendar([arrival, old, latest]), latest);
assert.deepEqual([old, latest, arrival].sort(calendarNewerFirst), [latest, arrival, old]);
assert.ok(calendarNewerFirst(latest, arrival) < 0, "the in-between arrival cannot replace the latest snapshot");
assert.deepEqual([snap("invalid"), old, latest].sort(calendarNewerFirst).slice(0, 2), [latest, old]);
const oldFeed = snap(old.data.at, "feed:xyz1"), lateFeed = snap(latest.data.at, "feed:xyz1");
assert.equal(feedCalendar([oldFeed, lateFeed, latest], "xyz1"), lateFeed);
assert.equal(calLine({ ...CAL_IDLE, checkedAt: old.data.at }, latest.data.at, Date.parse(latest.data.at) + 10 * 60_000).tone, "ok", "the status line uses the latest check numerically");
assert.match(src("core/vault.ts"), /filter\(\(d\) => feedOfAccount\(d\.data\.account\) === mine\)\.sort\(calendarNewerFirst\)/);
assert.match(src("core/vault.ts"), /calendarNewerFirst\(ex, \{ data: p \}\) < 0/);
console.log("ok - saved editor patch and mixed precision calendar snapshots");
