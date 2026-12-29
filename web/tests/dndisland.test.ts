// Run: node --experimental-strip-types tests/dndisland.test.ts
// Master 1.80 the Do Not Disturb moon (src/core/dndisland.ts): Do Not Disturb on gives the moon (the Tab list's and the island's),
// the first time question shows once, Yes, No and closing are remembered, the switch is respected, what the Mac is told, the
// sounds, and the synced choice surviving older and newer builds (core/keepunknown.ts rule). The island's drawing, its card
// and its window are ps-mac tests/island-dnd-moon-test.swift. FICTIONAL settings only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const M = await import("../src/core/dndisland.ts");
const D = await import("../src/core/dnd.ts");
const { settingsWrite } = await import("../src/core/cardsync.ts");
const { carrySettings } = await import("../src/core/keepunknown.ts");

let n = 0;
const ok = (name: string, fn: () => unknown) => { fn(); n++; console.log("ok -", name); };
const T0 = Date.parse("2026-12-01T21:00:00.000Z");
const H = 3600_000;
const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
const DEFAULTS = { ownerName: "Owner", autoLockMin: 15, autoReset: "off", theme: "system" } as any;
const ON = D.dndApply(undefined, { op: "on" }, T0);
const OFF = D.dndApply(ON, { op: "off" }, T0 + H);
type S = Parameters<typeof M.dndIslandPatch>[1];
/** What saveSettings stores: the carry, then the patch spread over the record (core/actions.ts, core/cardsync.ts). */
const apply = (s: any, p: ReturnType<typeof M.dndIslandPatch>) => (p ? settingsWrite(s, carrySettings(s, p as any), DEFAULTS, true).data as any : s);
/** One answer from the Mac, saved on the newest settings. */
const answer = (s: any, a: string) => apply(s, M.dndIslandPatch(a, s as S));

ok("Do Not Disturb on gives the moon, off takes it away (Tab list and island)", () => {
  assert.equal(M.tabMoonShows(ON, T0), true);
  assert.equal(M.tabMoonShows(OFF, T0 + 2 * H), false);
  assert.equal(M.tabMoonShows(undefined, T0), false);
  assert.equal(M.islandMoonShows(ON, undefined, T0), true, "on by default");
  assert.equal(M.islandMoonShows(OFF, undefined, T0 + 2 * H), false);
});

ok("a Do Not Disturb that ends by its own clock takes the moon with it", () => {
  const timed = D.dndApply(undefined, { op: "on", until: new Date(T0 + H).toISOString() }, T0);
  assert.equal(M.tabMoonShows(timed, T0 + H - 1000), true);
  assert.equal(M.tabMoonShows(timed, T0 + H + 1000), false);
  assert.equal(M.islandMoonShows(timed, undefined, T0 + H + 1000), false);
});

ok("the choice: shown and never asked by default, anything odd is the default", () => {
  for (const v of [undefined, null, [], "x", { show: "no" }, { answer: "maybe" }]) {
    assert.deepEqual(M.dndIslandPrefs(v), { show: true, asked: false, answer: null }, JSON.stringify(v));
  }
  assert.deepEqual(M.dndIslandPrefs({ show: false, answer: "no" }), { show: false, asked: true, answer: "no" });
});

ok("the first time question is due only with Do Not Disturb on and never asked", () => {
  assert.equal(M.dndIslandAskDue(ON, undefined, T0), true);
  assert.equal(M.dndIslandAskDue(OFF, undefined, T0 + 2 * H), false, "not while it is off");
  assert.equal(M.dndIslandAskDue(ON, { show: true, answer: "seen" }, T0), false);
  assert.equal(M.dndIslandAskDue(ON, { show: false, answer: "settings" }, T0), false, "switched off before ever asked: no question");
});

ok("the question shows once: the card showing marks it asked, a second showing changes nothing", () => {
  let s: any = { ...DEFAULTS, dnd: ON };
  s = answer(s, "seen");
  assert.deepEqual(s.dndIsland, { show: true, answer: "seen" });
  assert.equal(M.dndIslandAskDue(s.dnd, s.dndIsland, T0), false);
  assert.equal(M.dndIslandPatch("seen", s), null, "never marked twice");
  assert.equal(M.dndMoonNative(s.dndIsland).ask, false);
  assert.equal(M.dndMoonNative(s.dndIsland).words, null);
});

ok("Yes is remembered: the moon stays, no more questions", () => {
  let s: any = { ...DEFAULTS, dnd: ON };
  s = answer(answer(s, "seen"), "yes");
  assert.deepEqual(M.dndIslandPrefs(s.dndIsland), { show: true, asked: true, answer: "yes" });
  assert.equal(M.islandMoonShows(s.dnd, s.dndIsland, T0), true);
  assert.equal(M.dndIslandPatch("yes", s), null, "a second Yes changes nothing");
});

ok("No is remembered: the island's moon is hidden, the Tab list's moon still shows", () => {
  let s: any = { ...DEFAULTS, dnd: ON };
  s = answer(answer(s, "seen"), "no");
  assert.deepEqual(M.dndIslandPrefs(s.dndIsland), { show: false, asked: true, answer: "no" });
  assert.equal(M.islandMoonShows(s.dnd, s.dndIsland, T0), false);
  assert.equal(M.tabMoonShows(s.dnd, T0), true);
  assert.deepEqual(M.dndMoonNative(s.dndIsland), { show: false, ask: false, words: null });
});

ok("closing the card without an answer counts as Yes, and is remembered", () => {
  let s: any = { ...DEFAULTS, dnd: ON };
  s = answer(answer(s, "seen"), "closed");
  assert.deepEqual(M.dndIslandPrefs(s.dndIsland), { show: true, asked: true, answer: "closed" });
  assert.equal(M.islandMoonShows(s.dnd, s.dndIsland, T0), true);
  // A close that arrives after a Yes or No (another Mac, or a late timer) never undoes it.
  const no = answer({ ...DEFAULTS, dnd: ON }, "no");
  assert.equal(M.dndIslandPatch("closed", no), null);
  const yes = answer({ ...DEFAULTS, dnd: ON }, "yes");
  assert.equal(M.dndIslandPatch("closed", yes), null);
  // A late "seen" never undoes an answer either.
  assert.equal(M.dndIslandPatch("seen", no), null);
});

ok("the switch in the Do Not Disturb settings is respected and keeps how it was answered", () => {
  let s: any = answer({ ...DEFAULTS, dnd: ON }, "no");
  s = answer(s, "on");
  assert.deepEqual(s.dndIsland, { show: true, answer: "no" }, "switched back on: shows, the question stays answered");
  assert.equal(M.islandMoonShows(s.dnd, s.dndIsland, T0), true);
  s = answer(s, "off");
  assert.equal(M.islandMoonShows(s.dnd, s.dndIsland, T0), false);
  assert.equal(M.dndIslandPatch("off", s), null, "no change, no save");
  // Used before the question ever came: the question never comes.
  const fresh: any = answer({ ...DEFAULTS, dnd: ON }, "off");
  assert.deepEqual(fresh.dndIsland, { show: false, answer: "settings" });
  assert.equal(M.dndIslandAskDue(fresh.dnd, fresh.dndIsland, T0), false);
  const fresh2: any = answer({ ...DEFAULTS, dnd: ON }, "on");
  assert.deepEqual(fresh2.dndIsland, { show: true, answer: "settings" });
  assert.equal(M.dndMoonNative(fresh2.dndIsland).ask, false);
});

ok("nothing that is not an answer changes anything", () => {
  for (const a of [undefined, null, "", "maybe", 1, { a: 1 }]) assert.equal(M.dndIslandPatch(a, { dnd: ON } as S), null);
});

ok("what the Mac is told: the choice and the words while the question is due", () => {
  assert.deepEqual(M.dndMoonNative(undefined), { show: true, ask: true, words: M.DND_ISLAND_WORDS });
  assert.equal(M.DND_ISLAND_WORDS.title, "Show Do Not Disturb on your island?");
  assert.equal(M.DND_ISLAND_WORDS.yes, "Yes");
  assert.equal(M.DND_ISLAND_WORDS.no, "No");
  // The Do Not Disturb state the Mac gets carries it (src/dnd.ts); only the Mac's, never the phone's.
  assert.match(src("dnd.ts"), /device === "mac" \? \{ \.\.\.dndNative\(d, now, device\), moon: dndMoonNative\(settingsData\(s\)\.dndIsland\) \}/);
  // The Mac's answers are saved for the account that was open (src/dndisland.ts via src/island.ts).
  assert.match(src("island.ts"), /m\.action === "dndIsland"\) \{ dndIslandAnswer\(m\.id, s\.userId\)/);
  assert.match(src("dndisland.ts"), /now\.userId !== userId\) return null/);
  // The switch saves through the main window, only "on" and "off" (master.ts cleanLooks).
  assert.match(src("master.ts"), /p\.dndIslandOp === "on" \|\| p\.dndIslandOp === "off" \? dndIslandPatch/);
});

ok("the toggle sound: none the first time it draws, one on each change", () => {
  assert.equal(M.moonCue(null, true), null);
  assert.equal(M.moonCue(null, false), null);
  assert.equal(M.moonCue(false, true), "dnd-on");
  assert.equal(M.moonCue(true, false), "dnd-off");
  assert.equal(M.moonCue(true, true), null);
  for (const k of ["dnd-on", "dnd-off"] as const) {
    const t = M.DND_TONES[k];
    assert.ok(t.length >= 2 && t.every((x) => x.peak <= 0.06), "soft");
    assert.ok(Math.max(...t.map((x) => x.at + x.dur)) < 0.9, "short");
  }
});

ok("keep unknown: a newer build's fields inside settings.dndIsland survive every answer", () => {
  let s: any = { ...DEFAULTS, dnd: ON, dndIsland: { show: true, answer: "seen", glow: "soft", futureList: [1, 2] } };
  s = answer(s, "no");
  assert.deepEqual(s.dndIsland, { show: false, answer: "no", glow: "soft", futureList: [1, 2] });
  s = answer(s, "on");
  assert.equal(s.dndIsland.glow, "soft");
  assert.deepEqual(s.dndIsland.futureList, [1, 2]);
});

ok("keep unknown: an older build's save (it never knew dndIsland) carries the choice untouched", () => {
  const stored: any = { ...DEFAULTS, dnd: ON, dndIsland: { show: false, answer: "no", extra: 7 } };
  // An older build saves something else: settingsWrite spreads the stored record, so the key stays as it was.
  const after = settingsWrite(stored, carrySettings(stored, { theme: "dark" } as any), DEFAULTS, true).data as any;
  assert.deepEqual(after.dndIsland, { show: false, answer: "no", extra: 7 });
  // And turning Do Not Disturb on or off (core/dnd.ts) never touches it.
  const next = settingsWrite(after, { dnd: D.dndApply(after.dnd, { op: "off" }, T0 + H) } as any, DEFAULTS, true).data as any;
  assert.deepEqual(next.dndIsland, { show: false, answer: "no", extra: 7 });
});

ok("the words: plain, no dashes", () => {
  const all = [...Object.values(M.DND_ISLAND_WORDS), ...Object.values(M.DND_ISLAND_SWITCH)].join(" ");
  assert.doesNotMatch(all, /[–—]/);
  assert.doesNotMatch(src("core/dndisland.ts") + src("views/DndMoon.tsx") + src("views/dndmoon.css") + src("dndisland.ts"), /[–—]/);
});

ok("the Tab list: the moon sits just left of Screen time and opens the Do Not Disturb settings", () => {
  const tm = src("views/TaskMap.tsx");
  const i = tm.indexOf("<DndFloatMoon"), j = tm.indexOf('<Slot id="screentime">');
  assert.ok(i > 0 && j > i && j - i < 400, "drawn right before Screen time in the top right row");
  assert.match(src("views/dndmoon.css"), /\.tm-tr > \.dndm-wrap > \.dndm \{ order: -3; \}/);
  assert.match(src("views/topmenu.css"), /\[data-slot="screentime"\] > \* \{ order: -2; \}/);
  assert.match(src("views/DndMoon.tsx"), /<DndSettings st=\{st\} s=\{s\} act=\{act\} homeTz=\{homeTz\} anchor=\{btn\}/);
  assert.match(src("views/dndmoon.css"), /prefers-reduced-motion: reduce[\s\S]*\.dndm-float, \.dndm-halo, \.dndm-shadow \{ animation: none; \}/);
  assert.match(src("views/DndSettings.tsx"), /MASTER_MAC && !PHONE && <DndIslandSwitch st=\{st\} \/>/);
});

console.log(`\n${n} passed`);
