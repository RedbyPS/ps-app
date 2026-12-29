// Run: node --experimental-strip-types tests/islandclock.test.ts
// Master 1.80 island timers (core/islandclock.ts): the 10 timer and 10 stopwatch designs, what shows on which task, the menu's
// changes, the spot off the island, keeping fields a newer Master wrote, and the numbers the designs draw. ps-mac
// tests/island-clock-test.swift checks the Mac's copy of the same rules.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const C = await import("../src/core/islandclock.ts");

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log("ok - " + name); };
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

ok("10 distinct timer designs (the four 1.77 looks kept) and 10 distinct stopwatch designs", () => {
  const t = C.TIMERS.map((x) => x.k), w = C.WATCHES.map((x) => x.k);
  assert.equal(new Set(t).size, 10); assert.equal(new Set(w).size, 10);
  for (const k of ["ring", "sand", "text", "line", "cw", "bar", "dot", "pie"]) assert.ok(t.includes(k as never), k);
  assert.equal(new Set([...t, ...w]).size, 20, "no id in both");
  assert.equal(new Set([...C.TIMERS, ...C.WATCHES].map((x) => x.label)).size, 20, "every name different");
});
ok("defaults: as 1.77 (a ring on a task with an expected time), the 1.77 look carried over until one is picked here", () => {
  assert.deepEqual(C.clockPrefs(undefined), C.CLOCK_DEFAULT);
  assert.equal(C.clockPrefs(undefined, "sand").timer, "sand");
  assert.equal(C.clockPrefs({ timer: "pie" }, "sand").timer, "pie");
  assert.equal(C.clockPrefs({ timer: "spiral", watch: "x", kind: "both", on: "yes" }).timer, "ring");
  assert.deepEqual(C.clockPrefs({ on: "yes", kind: "both" }), C.CLOCK_DEFAULT);
});
ok("what shows: never a timer without an expected time; the stopwatch on any task once on; nothing when off", () => {
  const d = C.clockPrefs(undefined);
  assert.deepEqual(C.clockShows(d, 30), { kind: "timer", design: "ring" });
  assert.equal(C.clockShows(d, 0), null, "default, no expected time: Turn on timer");
  const on = C.clockPrefs({ on: true });
  assert.deepEqual(C.clockShows(on, 0), { kind: "watch", design: "digits" }, "a timer picked, no expected time: the stopwatch, never an estimate");
  assert.deepEqual(C.clockShows(C.clockPrefs({ on: true, kind: "watch", watch: "comet" }), 30), { kind: "watch", design: "comet" });
  assert.equal(C.clockShows(C.clockPrefs({ on: false }), 30), null);
});
ok("picking a design turns that family on; anything else is refused", () => {
  assert.deepEqual(C.pickDesign("candle"), { on: true, kind: "timer", timer: "candle" });
  assert.deepEqual(C.pickDesign("orbit"), { on: true, kind: "watch", watch: "orbit" });
  assert.equal(C.pickDesign("hologram"), null);
});
ok("the Mac's changes: JSON or an object, only known fields with good values", () => {
  assert.deepEqual(C.clockChange('{"on":false}'), { on: false });
  assert.deepEqual(C.clockChange({ dock: { x: 0.9, y: 0.05 } }), { dock: { x: 0.9, y: 0.05 } });
  assert.deepEqual(C.clockChange({ dock: null }), { dock: null }, "Reset to default");
  assert.deepEqual(C.clockChange({ dock: { x: 4, y: -1 } }), { dock: { x: 1, y: 0 } }, "kept on the screen");
  assert.deepEqual(C.clockChange({ dndHold: true }), { dndHold: true });
  assert.equal(C.clockChange({ dock: { x: "a" } }), null);
  assert.equal(C.clockChange("not json"), null);
  assert.equal(C.clockChange("x".repeat(500)), null);
  assert.equal(C.clockChange({ evil: 1 }), null);
  assert.equal(C.clockChange([1]), null);
});
ok("keep unknown: a newer Master's fields in the stored object survive every write here", () => {
  const stored = { on: true, timer: "pie", glow: "neon", future: { a: 1 } };
  const out = C.clockWrite(stored, { timer: "dot", dock: { x: 0.5, y: 0.5 } });
  assert.deepEqual(out, { on: true, timer: "dot", glow: "neon", future: { a: 1 }, dock: { x: 0.5, y: 0.5 } });
  assert.deepEqual(C.clockWrite(null, { on: true }), { on: true });
  assert.deepEqual(C.clockWrite(out, { dock: null }).dock, null);
  // Its own key: older builds never read it, and a whole settings save keeps keys it does not know (core/cardsync.ts).
  assert.match(read("../src/core/cardsync.ts"), /\{ \.\.\.defaults, \.\.\.base, \.\.\.patch \}/);
  assert.match(read("../src/core/model.ts"), /islandClock\?: Record<string, unknown>/);
  assert.match(read("../src/master.ts"), /o\.islandClock = clockWrite\(settings\(vaultStore\.get\(\)\)\?\.data\.islandClock, c\)/);
});
ok("the island state's clock part", () => {
  const c = C.clockIsland(C.clockPrefs({ on: true, kind: "watch" }), { id: "t1", since: 1000.4, est: 0 })!;
  assert.equal(c.show, "watch"); assert.equal(c.since, 1000); assert.deepEqual(c.words, C.CLOCK_WORDS);
  assert.equal(C.clockIsland(C.CLOCK_DEFAULT, null), null);
});
ok("the numbers: digits and plain words count up; a 5 second sample runs a timer from full to empty", () => {
  assert.equal(C.digits(0), "0:00"); assert.equal(C.digits(754_000), "12:34"); assert.equal(C.digits(3_723_000), "1:02:03");
  assert.equal(C.spentShort(59_000), "0m"); assert.equal(C.spentShort(12 * 60_000), "12m"); assert.equal(C.spentShort(65 * 60_000), "1h 5m");
  assert.equal(C.sampleFrac(0), 1); assert.equal(C.sampleFrac(2500), 0.5); assert.equal(C.sampleFrac(9000), 0);
});
ok("the words: plain, short, no em or en dashes", () => {
  assert.equal(C.CLOCK_WORDS.turnOn, "Turn on timer"); assert.equal(C.CLOCK_WORDS.off, "Turn off");
  assert.equal(C.CLOCK_WORDS.show, "Show animations"); assert.equal(C.CLOCK_WORDS.reset, "Reset to default");
  assert.ok(!/[\u2013\u2014]/.test(JSON.stringify([C.CLOCK_WORDS, C.TIMERS, C.WATCHES])));
});
console.log(`\n${n} passed`);
