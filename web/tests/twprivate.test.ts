// Run: node --experimental-strip-types tests/twprivate.test.ts
// Gate 2 review finding 7 (Master 1.90): a timeline widget edit left a plaintext copy of the widgets (reminder weekday and time,
// timeline and page ids, places, Keep on desktop) in browser localStorage under ps.settingsBase, outside the vault. The real
// core/actions.ts saveSettings and settings merger run here (bundled with esbuild, only the vault's storage swapped for an in
// memory stand in, tests/fakevault-bundle.ts). Checks: an old cache entry is cleaned on load, moves and reminder saves never
// put the widgets or their seen marks in it, and the merger still merges widgets part by part from the vault's own copy.
// FICTIONAL data only.
import assert from "node:assert/strict";
import { bundle, fakeBrowser } from "./fakevault-bundle.ts";

const mem = new Map<string, string>();
const ID = "tw7k2m9q4x1a", ID2 = "twabcdefghij";
const W = (p: Record<string, unknown> = {}) => ({ tl: "wed", page: "main", x: 0.2, y: 0.3, every: "weekly", time: "18:30", day: 3, main: "days",
  asked: true, remSince: "2026-12-10T09:00:00.000Z", changed: "2026-12-10T09:00:00.000Z", ...p });
const PAGES = [{ id: "work2026a", name: "Work", secs: [] }];
// What a build before this fix left behind: the widgets and seen marks in the browser's merge cache.
mem.set("ps.settingsBase", JSON.stringify({ tmPages: PAGES, timelineWidgets: { [ID]: W() }, timelineWidgetSeen: { [ID]: `${ID}@2026-12-10T18:30` } }));
fakeBrowser(mem);

const M = await bundle([
  "export { saveSettings, pendingSettings } from ROOT/src/core/actions.ts;",
  "export { widgetOpPatch } from ROOT/src/core/timelinewidgets.ts;",
]);
const { V, saveSettings, widgetOpPatch } = M;

let n = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => { await fn(); n++; console.log("ok -", name); };
const cache = () => JSON.parse(mem.get("ps.settingsBase") || "null") as Record<string, unknown> | null;
const plain = () => [...mem.values()].join("\n");
const live = new Set(["wed", "mia"]);
const T = Date.parse("2026-12-14T10:00:00.000Z");
const stored = () => V.F.snap.docs.get("set1").data;

await ok("an existing cache entry with the widgets is cleaned on load; the other merge bases stay", () => {
  const c = cache()!;
  assert.equal("timelineWidgets" in c, false);
  assert.equal("timelineWidgetSeen" in c, false);
  assert.deepEqual(c.tmPages, PAGES, "only the private keys go");
});

await ok("a move of a widget with a weekly reminder never puts the widgets in ps.settingsBase (sent and unsent copies)", async () => {
  for (const pending of [false, true]) {
    V.load([{ id: "set1", kind: "settings", ws: null, author: null, updatedAt: "2026-12-14T09:00:00.000Z", pending,
      data: { tmPages: PAGES, timelines: [], timelineWidgets: { [ID]: W() }, timelineWidgetSeen: { [ID]: `${ID}@2026-12-10T18:30` } } }]);
    const clean = (step: string) => {
      const c = cache() ?? {};
      assert.equal("timelineWidgets" in c, false, `${step}, pending ${pending}`);
      assert.equal("timelineWidgetSeen" in c, false, `${step}, pending ${pending}`);
      for (const s of [ID, "18:30", "07:45", "weekly"]) assert.equal(plain().includes(s), false, `${step}: no ${s} anywhere in localStorage`);
    };
    await saveSettings((cur: unknown) => widgetOpPatch({ op: "move", id: ID, page: "main", x: 0.8, y: 0.9 }, cur, live, T));
    clean("after the move");
    await saveSettings((cur: unknown) => widgetOpPatch({ op: "reminders", id: ID, every: "daily", time: "07:45", main: "weeks", more: [] }, cur, live, T + 1000));
    clean("after a reminder save");
    await saveSettings({ tmPages: [...PAGES, { id: "gym2026bb", name: "Gym", secs: [] }] } as never);   // a base the cache does keep
    clean("after another setting");
    assert.ok("tmPages" in (cache() ?? {}), "the cache still holds the other merge bases");
    const w = stored().timelineWidgets[ID];
    assert.deepEqual([w.x, w.y, w.every, w.time], [0.8, 0.9, "daily", "07:45"], "the edits were saved in the (sealed) record");
  }
});

await ok("the merger takes the widgets' base from the vault's decrypted copy: a move here and a reminder there both survive", async () => {
  const merge = V.F.mergers.get("settings");
  assert.equal(typeof merge, "function");
  const original = { tmPages: PAGES, timelines: [], timelineWidgets: { [ID]: W({ every: "off" }) } };
  V.load([{ id: "set1", kind: "settings", ws: null, author: null, updatedAt: "2026-12-14T09:00:00.000Z", data: JSON.parse(JSON.stringify(original)) }]);
  await saveSettings((cur: unknown) => widgetOpPatch({ op: "move", id: ID, page: "main", x: 0.8, y: 0.9 }, cur, live, T));   // the unsent move here
  const local = stored();
  const remote = { ...original, timelineWidgets: { [ID]: W({ every: "weekly", time: "18:30", day: 3, remSince: "2026-12-14T09:00:00.000Z", changed: "2026-12-14T09:00:00.000Z" }),
    [ID2]: W({ tl: "mia" }) } };
  const out = merge(local, remote, original);
  assert.deepEqual([out.timelineWidgets[ID].x, out.timelineWidgets[ID].every, out.timelineWidgets[ID].time], [0.8, "weekly", "18:30"]);
  assert.ok(out.timelineWidgets[ID2], "the other Mac's new widget stays");
  // Taken off the screen on the other Mac while this one moved it: it stays off.
  const off = merge(local, { ...original, timelineWidgets: {} }, original);
  assert.deepEqual(off.timelineWidgets, {});
  assert.equal("timelineWidgets" in (cache() ?? {}), false, "and the merge's rebase writes none either");
});

console.log(`\n${n} checks passed`);
