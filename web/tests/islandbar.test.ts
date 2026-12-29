// Run: node --experimental-strip-types tests/islandbar.test.ts
// Master 1.80 the island's grey bar (core/islandbar.ts): the synced choice, what the page tells the Mac, and the settings patch
// for each answer from the Mac's menus (Turn on, Turn off, Turn off and hide the bar, the choice in Settings). The bar's
// window, its menu, where it sits and its animation are ps-mac tests/island-ghostbar-test.swift. Fictional settings only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const B = await import("../src/core/islandbar.ts");
const { settingsWrite } = await import("../src/core/cardsync.ts");
const { patchIslandPrefs, islandPrefs } = await import("../src/core/island.ts");

let n = 0;
const ok = (name: string, fn: () => unknown) => { fn(); n++; console.log("ok -", name); };
type S = Parameters<typeof B.barAnswerPatch>[1];
const st = (mode: "notch" | "pill" | "off", bar?: unknown): S => ({ island: { mode, idle: "next" }, ...(bar === undefined ? {} : { islandBar: bar }) }) as S;
/** What saveSettings would store: the island patch merged as core/actions.ts does, the rest spread over the record. */
const apply = (s: S, p: ReturnType<typeof B.barAnswerPatch>) => {
  if (!p) return s;
  const next = { ...p, ...(p.island ? { island: patchIslandPrefs(s?.island, p.island) } : {}) };
  return settingsWrite(s as never, next as never, {} as never).data as S;
};

ok("the choice: in the Tab list by default, anything odd is the default", () => {
  assert.equal(B.islandBarPrefs(undefined).show, "tab");
  assert.equal(B.islandBarPrefs({ show: "loud" }).show, "tab");
  assert.equal(B.islandBarPrefs([]).show, "tab");
  assert.equal(B.islandBarPrefs({ show: "always" }).show, "always");
  assert.equal(B.islandBarPrefs({ show: "never" }).show, "never");
  assert.equal(B.barState(undefined), "tab");
});

ok("Turn off: the island goes off, the bar stays (shown in the Tab list)", () => {
  const p = B.barAnswerPatch({ action: "islandMode", id: "off" }, st("notch"));
  assert.deepEqual(p, { island: { mode: "off" } });
  const after = apply(st("notch"), p);
  assert.equal(islandPrefs(after?.island).mode, "off");
  assert.equal(B.barState(after), "tab");
});

ok("Turn off and hide the bar: off, and the bar disappears", () => {
  const p = B.barAnswerPatch({ action: "islandMode", id: "offHide" }, st("pill"));
  const after = apply(st("pill"), p);
  assert.equal(islandPrefs(after?.island).mode, "off");
  assert.equal(B.barState(after), "never");
});

ok("Turn off after the bar was hidden: the plain Turn off brings the bar back; Always stays Always", () => {
  assert.equal(B.barState(apply(st("notch", { show: "never" }), B.barAnswerPatch({ action: "islandMode", id: "off" }, st("notch", { show: "never" })))), "tab");
  assert.equal(B.barState(apply(st("notch", { show: "always" }), B.barAnswerPatch({ action: "islandMode", id: "off" }, st("notch", { show: "always" })))), "always");
});

ok("Turn on: back to the mode this Mac last had on; around the notch when it says none", () => {
  assert.deepEqual(B.barAnswerPatch({ action: "islandMode", id: "on|pill" }, st("off")), { island: { mode: "pill" } });
  assert.deepEqual(B.barAnswerPatch({ action: "islandMode", id: "on|notch" }, st("off")), { island: { mode: "notch" } });
  assert.deepEqual(B.barAnswerPatch({ action: "islandMode", id: "on" }, st("off")), { island: { mode: "notch" } });
  assert.deepEqual(B.barAnswerPatch({ action: "islandMode", id: "on|off" }, st("off")), { island: { mode: "notch" } }, "never on to off");
  const after = apply(st("off", { show: "never" }), B.barAnswerPatch({ action: "islandMode", id: "on|pill" }, st("off", { show: "never" })));
  assert.equal(islandPrefs(after?.island).mode, "pill");
  assert.equal(B.barState(after), "never", "turning on leaves the bar choice alone");
});

ok("a second click, or an answer that is not one, changes nothing", () => {
  assert.equal(B.barAnswerPatch({ action: "islandMode", id: "on|pill" }, st("notch")), null, "already on");
  assert.equal(B.barAnswerPatch({ action: "islandMode", id: "off" }, st("off")), null, "already off, bar already shown");
  assert.equal(B.barAnswerPatch({ action: "islandMode", id: "offHide" }, st("off", { show: "never" })), null);
  assert.equal(B.barAnswerPatch({ action: "islandMode", id: "sideways" }, st("notch")), null);
  assert.equal(B.barAnswerPatch({ action: "islandBar", id: "tab" }, st("notch")), null, "the same choice");
  assert.equal(B.barAnswerPatch({ action: "islandBar", id: "loud" }, st("notch")), null);
  assert.equal(B.barAnswerPatch({ action: "tick", id: "x" }, st("notch")), null);
  assert.equal(B.barAnswerPatch({ action: "islandMode", id: 5 }, st("notch")), null);
});

ok("already off, Turn off and hide the bar still hides it", () => {
  assert.deepEqual(B.barAnswerPatch({ action: "islandMode", id: "offHide" }, st("off")), { islandBar: { show: "never" } });
});

ok("the choice in Settings and Hide the bar", () => {
  for (const c of ["tab", "always", "never"] as const) {
    const from = st("off", { show: c === "tab" ? "never" : "tab" });
    assert.equal(B.barState(apply(from, B.barAnswerPatch({ action: "islandBar", id: c }, from))), c);
  }
});

ok("keep unknown: a newer build's fields inside islandBar survive every answer, and every other island choice too", () => {
  const from = { ...st("notch", { show: "tab", glow: "soft", spot: [0.4, 0.9] }), island: { mode: "pill", idle: "none", hide: 300 } } as S;
  let s = apply(from, B.barAnswerPatch({ action: "islandMode", id: "offHide" }, from));
  assert.deepEqual(s?.islandBar, { show: "never", glow: "soft", spot: [0.4, 0.9] });
  s = apply(s, B.barAnswerPatch({ action: "islandBar", id: "always" }, s));
  assert.deepEqual(s?.islandBar, { show: "always", glow: "soft", spot: [0.4, 0.9] });
  s = apply(s, B.barAnswerPatch({ action: "islandMode", id: "on|pill" }, s));
  assert.equal(islandPrefs(s?.island).mode, "pill");
  assert.equal(islandPrefs(s?.island).idle, "none");
  assert.equal(islandPrefs(s?.island).hide, 300);
  assert.deepEqual(s?.islandBar, { show: "always", glow: "soft", spot: [0.4, 0.9] });
});

ok("an older build saving the island keeps the bar choice: it is its own top level setting", () => {
  // An older build writes settings.island through islandPrefs (known fields only) and spreads the rest of the record.
  const from = st("off", { show: "never", future: 1 });
  const older = settingsWrite(from as never, { island: patchIslandPrefs(from?.island, { mode: "notch" }) } as never, {} as never).data as S;
  assert.deepEqual(older?.islandBar, { show: "never", future: 1 });
});

ok("the page only tells the Mac about the bar with the vault open, and handles the menus' answers", () => {
  const src = readFileSync(new URL("../src/island.ts", import.meta.url), "utf8");
  const locked = src.slice(src.indexOf("function sync("), src.indexOf("const now = Date.now();", src.indexOf("function sync(")));
  assert.ok(!locked.includes("bar"), "the signed out or locked state has no bar");
  assert.match(src, /bar: barState\(st\)/);
  assert.match(src, /m\.action === "islandMode" \|\| m\.action === "islandBar"/);
  assert.match(src, /current\.userId !== s\.userId\) return null;\s*return barAnswerPatch/);
});

ok("Settings: the rows ask the Mac, never save straight from the Tab list", () => {
  const src = readFileSync(new URL("../src/views/IslandBar.tsx", import.meta.url), "utf8");
  assert.match(src, /masterPost\(\{ type: "island:turnOn" \}\)/);
  assert.match(src, /masterPost\(\{ type: "island:bar", show: c \}\)/);
  assert.ok(!/saveSettings/.test(src));
  assert.ok(!/[\u2013\u2014]/.test(src + readFileSync(new URL("../src/core/islandbar.ts", import.meta.url), "utf8")), "no dashes");
  const settings = readFileSync(new URL("../src/views/IslandSettings.tsx", import.meta.url), "utf8");
  assert.match(settings, /<IslandBarRow \/>/);
  assert.equal(settings.match(/<IslandOffRow /g)?.length, 2, "in the island settings window and in Settings");
});

console.log(`\n${n} passed`);
