// Offline checks of both values of the shared registry switch.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { ACTIVITY_FEATURE, feature, featureAnswers, registry, setFeatureContext, squadList, switchOn } from "../src/core/features.ts";
import { setBuildForTests } from "../src/core/profile.ts";
import { addPanel, cleanLayout, emptyLayout, gallery, MAIN_PAGE, MENU_SLOT_IDS, onPage } from "../src/core/tablayout.ts";
import { topMenuItems } from "../src/core/topmenu.ts";
import { rowsOf, searchSettings } from "../src/core/settingsindex.ts";
import { createLowPower } from "../src/core/lowpower.ts";
import { emptyState, eligible, INTROS, retireFolded } from "../src/core/featureintro.ts";
import { tourSteps } from "../src/core/tour.ts";

const local = new URL("../core-root/features.json", import.meta.url);
const manifest = JSON.parse(readFileSync(existsSync(local) ? local : new URL("../../features.json", import.meta.url), "utf8"));
const row = manifest.features.find((f: { id: string }) => f.id === ACTIVITY_FEATURE);
assert.equal(row.suspended, false);
assert.equal(row.default, "on");

const mine = { [ACTIVITY_FEATURE]: true };
const other = { name: "red", othersShared: "on" as const, overrides: mine };
const own = { ...other, name: "jan" };
const profile = { ...own, schema: 1, channel: { kind: "local" }, features: mine };
const ctx = { where: "mac" as const, red: true };
const tour = { ...ctx, owner: true, mail: true, on: () => true };
const intro = INTROS.find((d) => d.id === "activity-monitor-165")!;
const date = "2026-12-05T00:00:00.000Z";
const fixture = cleanLayout({ ...emptyLayout(), extra: ["activity.abc1"], pos: { "activity.abc1": { x: 0.1, y: 0.2, w: 100, h: 30 } } });
assert.deepEqual(fixture.extra, ["activity.abc1"]);

setBuildForTests({ features: manifest.features, profile });
assert.equal(feature(ACTIVITY_FEATURE), true);
for (const who of [other, own]) assert.equal(featureAnswers(registry(), who, mine)[ACTIVITY_FEATURE], true);
assert.ok(topMenuItems(() => true).some((entry) => entry.id === "activity"));
assert.ok(onPage(fixture, MAIN_PAGE, true).includes("activity.abc1"));

setBuildForTests({ features: manifest.features.map((entry: { id: string }) =>
  entry.id === ACTIVITY_FEATURE ? { ...entry, suspended: true } : entry), profile });
setFeatureContext("red", mine);
assert.equal(feature(ACTIVITY_FEATURE), false);
assert.equal(switchOn(ACTIVITY_FEATURE, mine, "red"), false);
for (const who of [other, own]) assert.equal(featureAnswers(registry(), who, mine)[ACTIVITY_FEATURE], false);
assert.ok(!squadList(registry(), other).some((entry) => entry.id === ACTIVITY_FEATURE));
assert.ok(!topMenuItems(() => true).some((entry) => entry.id === "activity"));
assert.ok(!MENU_SLOT_IDS.includes("activity"));
assert.ok(!gallery(fixture, MAIN_PAGE, true, true).some((entry) => entry.kind === "activity"));
assert.ok(!onPage(fixture, MAIN_PAGE, true).includes("activity.abc1"));
assert.equal(addPanel(fixture, "activity", MAIN_PAGE, date).id, null);
assert.ok(!rowsOf("mac", ctx).main.some((entry) => entry.id === "activity"));
assert.ok(!searchSettings("Activity monitor", ctx).some((hit) => hit.entry.id === "activity"));
assert.ok(!createLowPower().feeds().some((feed) => feed.id === "activity"));
assert.ok(!tourSteps(tour).some((step) => step.ids.includes(ACTIVITY_FEATURE)));
assert.equal(eligible(intro, emptyState(), { notForThem: [] }, 0), false);
assert.equal(retireFolded(emptyState(), 0).recs[intro.id], undefined);

assert.ok(topMenuItems(() => true).some((entry) => entry.id === "net"));
assert.ok(onPage(fixture, MAIN_PAGE, true).includes("screentime"));
assert.ok(createLowPower().feeds().some((entry) => entry.id === "fitness"));

for (const suspended of [undefined, "false", false]) {
  setBuildForTests({ features: [{ ...row, suspended }], profile });
  assert.equal(feature(ACTIVITY_FEATURE), suspended === false);
}
assert.ok(squadList(registry(), other).some((entry) => entry.id === ACTIVITY_FEATURE));
assert.ok(topMenuItems(() => true).some((entry) => entry.id === "activity"));
assert.ok(onPage(fixture, MAIN_PAGE, true).includes("activity.abc1"));
assert.deepEqual(fixture.pos["activity.abc1"], { x: 0.1, y: 0.2, w: 100, h: 30 });
assert.ok(createLowPower().feeds().some((feed) => feed.id === "activity"));
assert.ok(tourSteps(tour).some((step) => step.ids.includes(ACTIVITY_FEATURE)));
assert.equal(eligible(intro, emptyState(), { notForThem: [] }, 0), true);
console.log("Activity Monitor suspension and restoration passed");
