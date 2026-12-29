// Run: node --import ./tests/silent-preload.mjs --experimental-strip-types tests/designs.test.ts
// One place for all his devices (src/core/designs.ts, src/designsync.ts): the newer word wins per kind, a device starts with its own choice,
// an old copy never turns a design back, two devices always end the same, and 1.93 keeps the field. Made up devices, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chooseDesign, cleanDesignOp, cleanWord, designStep, mergeDesigns, wordOf, type DesignKind, type DesignWord } from "../src/core/designs.ts";
import { mergeSettings, settingsWrite } from "../src/core/cardsync.ts";
import type { Settings } from "../src/core/model.ts";
const src = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");

/** A device as designsync.ts runs it: its own switch, its note, and its copy of the settings. */
class Dev {
  on = true; own: DesignWord | null = null; copy: Settings = {} as Settings; base: Settings = {} as Settings; turns = 0; tried = 0; keeps = true; k: DesignKind;
  constructor(k: DesignKind) { this.k = k; }
  step(now: number) {
    const r = designStep({ on: this.on, own: this.own, word: wordOf(this.copy.designs, this.k), now });
    if (r.note) this.own = r.note;
    if (r.follow && this.tried !== r.follow.t) { this.tried = r.follow.t; if (this.keeps) { this.on = r.follow.v === "new"; this.own = r.follow; this.turns++; } }
    if (r.write) this.copy = { ...this.copy, designs: { ...mergeDesigns(this.copy.designs, null), [this.k]: r.write } };
  }
  press(on: boolean, now: number) { this.on = on; this.step(now); }
  place(k: DesignKind, v: "new" | "old", now: number) { this.copy = { ...this.copy, designs: chooseDesign(this.copy.designs, k, v, now) }; }
}
class Account {
  server = {} as Settings;
  sync(d: Dev, now: number) { const m = mergeSettings(d.copy, this.server, new Set(Object.keys(d.copy).filter((k) => JSON.stringify((d.copy as never)[k]) !== JSON.stringify((d.base as never)[k]))), d.base); d.copy = m; d.base = m; this.server = m; d.step(now); const n = d.copy; if (n !== m) { this.server = mergeSettings(n, this.server, new Set(["designs"]), m); d.copy = d.base = this.server; } }
}
const see = (a: Account) => Object.fromEntries(Object.entries(a.server.designs ?? {}).map(([k, w]) => [k, w.v]));

test("the word: checked, merged per kind, the newer one, the same on every device; what a later version adds is kept", () => {
  for (const bad of [null, {}, "old", { v: "old" }, { v: "x", t: 1 }, { v: "old", t: "1" }, { v: "old", t: 0 }, { v: "old", t: NaN }]) assert.equal(cleanWord(bad), null);
  const a = { mac: { v: "old", t: 5 }, gos: { v: "new", t: 9 } }, b = { mac: { v: "new", t: 6 }, ios: { v: "old", t: 1 }, tv: { v: "old", t: 3 }, junk: 4 };
  assert.deepEqual(mergeDesigns(a, b), { mac: { v: "new", t: 6 }, gos: { v: "new", t: 9 }, ios: { v: "old", t: 1 }, tv: { v: "old", t: 3 } });
  const s = { mac: { v: "old", t: 5 } }, t = { mac: { v: "new", t: 5 } }; assert.deepEqual(mergeDesigns(s, t), mergeDesigns(t, s)); assert.equal(mergeDesigns({}, undefined), null);
  assert.deepEqual(chooseDesign({ mac: { v: "old", t: 900 } }, "mac", "new", 100).mac, { v: "new", t: 901 }, "newer than the word it replaces, whatever the clock says");
  assert.deepEqual(cleanDesignOp({ k: "gos", v: "old", x: 1 }), { k: "gos", v: "old" }); for (const bad of [{ k: "web", v: "old" }, { k: "mac", v: "off" }, null]) assert.equal(cleanDesignOp(bad), null);
});
test("set on one device, the other follows; and back, twenty times", () => {
  const acc = new Account(), mac = new Dev("mac"), phone = new Dev("gos"); let t = 1000; for (const d of [mac, phone, mac]) acc.sync(d, ++t); assert.deepEqual(see(acc), { mac: "new", gos: "new" }, "each says so once");
  for (let i = 0; i < 20; i++) { const v = i % 2 ? "new" : "old"; mac.place("gos", v, ++t); acc.sync(mac, ++t); acc.sync(phone, ++t); assert.equal(phone.on, v === "new"); assert.equal(mac.on, true); acc.sync(mac, ++t); assert.equal(phone.turns, i + 1); }
  phone.place("mac", "old", ++t); acc.sync(phone, ++t); acc.sync(mac, ++t); assert.deepEqual([mac.on, phone.on], [false, true]); assert.deepEqual(see(acc), { mac: "old", gos: "new" });
});
test("its own choice counts at its start and without a network; the newer of the two then holds everywhere", () => {
  const acc = new Account(), mac = new Dev("mac"), phone = new Dev("gos"); acc.sync(mac, 1); acc.sync(phone, 2); acc.sync(mac, 3);
  phone.press(false, 100); assert.equal(phone.on, false); mac.place("gos", "new", 50); acc.sync(mac, 51); acc.sync(phone, 120); assert.equal(phone.on, false, "chosen later on the phone"); assert.equal(phone.turns, 0); acc.sync(mac, 121); assert.equal(see(acc).gos, "old");
  mac.place("gos", "new", 200); acc.sync(mac, 201); acc.sync(phone, 202); assert.equal(phone.on, true);
});
test("an old answer never turns a design back: an old copy, a backup, 1.93 writing its older settings", () => {
  const acc = new Account(), mac = new Dev("mac"), phone = new Dev("gos"); acc.sync(phone, 1); acc.sync(mac, 2); const old = structuredClone(acc.server); mac.place("gos", "old", 10); acc.sync(mac, 11); acc.sync(phone, 12); assert.equal(phone.on, false);
  acc.server = structuredClone(old); phone.copy = phone.base = structuredClone(old); acc.sync(phone, 13); assert.equal(phone.on, false); assert.equal(see(acc).gos, "old", "and the account hears it again"); assert.equal(phone.turns, 1);
  acc.server = {} as Settings; phone.copy = phone.base = {} as Settings; acc.sync(phone, 14); assert.equal(phone.on, false); assert.equal(see(acc).gos, "old");
});
test("a phone that cannot keep it is asked once for each word, and its own switch still works", () => {
  const p = new Dev("gos"); p.step(1); p.keeps = false; p.place("gos", "old", 5); for (let i = 0; i < 9; i++) p.step(6 + i); assert.equal(p.turns, 0); assert.equal(p.on, true); assert.equal(wordOf(p.copy.designs, "gos")!.v, "old"); p.press(false, 30); assert.equal(p.on, false);
});
test("a design chosen before the account knew: that choice, said now", () => { const m = new Dev("mac"); m.on = false; m.step(70); assert.deepEqual(m.copy.designs, { mac: { v: "old", t: 70 } }); assert.deepEqual(m.own, { v: "old", t: 70 }); });
test("two Macs share one word: chosen differently offline, they settle once and never swing", () => {
  for (const [a, b] of [[100, 200], [200, 100], [150, 150]]) { const acc = new Account(), one = new Dev("mac"), two = new Dev("mac"); acc.sync(one, 1); acc.sync(two, 2); one.press(false, 50); one.press(true, a); two.press(false, b); let t = 300;
    for (let i = 0; i < 10; i++) { acc.sync(one, ++t); acc.sync(two, ++t); } assert.equal(one.on, two.on, `${a} ${b}`); assert.equal(one.on, a > b, "the later choice; at the same moment the old one, on both"); assert.ok(one.turns + two.turns <= 1, "one of them turned, once"); }
});
test("weeks offline with an older choice of its own: it starts with that, and follows what was said since once it is back", () => {
  const acc = new Account(), mac = new Dev("mac"), phone = new Dev("gos"), day = 864e5; acc.sync(mac, 1); acc.sync(phone, 2); phone.press(false, day); mac.place("gos", "new", 5 * day); acc.sync(mac, 5 * day + 1);
  for (let i = 0; i < 20; i++) phone.step((6 + i) * day); assert.equal(phone.on, false, "every start without a network: its own"); acc.sync(phone, 40 * day); assert.equal(phone.on, true); assert.equal(phone.turns, 1);
  phone.press(false, 41 * day); mac.place("gos", "new", 39 * day); acc.sync(mac, 60 * day); acc.sync(phone, 61 * day); acc.sync(mac, 62 * day); assert.equal(phone.on, mac.copy.designs!.gos.v === "new"); assert.equal(phone.on, false, "its own was the later one");
});
test("the Mac waits: not while he edits, moves a page, drags, presses or types", () => {
  const s = src("master/mac/follow.ts"), calm = new Function("o", `return ${/macCalm = \(o: [^)]*\): boolean => ([^;]+);/.exec(s)![1]}`) as (o: object) => boolean, none = { editing: false, moving: false, held: false, dragging: false, typing: false };
  assert.equal(calm(none), true); for (const k of Object.keys(none)) assert.equal(calm({ ...none, [k]: true }), false, k);
  assert.match(s, /editingNow\(\), moving: pageMoving\(\)/); assert.match(s, /onOverlayShown\(look\)/); assert.match(src("designsync.ts"), /r\.follow && COMMON_PLACE && !MAC_SWITCH/, "never from the page that cannot see him");
});
test("clocks that are wrong: a word from the future is still beaten by the next choice", () => { const p = new Dev("gos"); p.step(1); p.place("gos", "old", 9e15); p.step(5); assert.equal(p.on, false); p.press(true, 6); assert.equal(wordOf(p.copy.designs, "gos")!.v, "new"); p.step(7); assert.equal(p.on, true); assert.equal(p.turns, 1); });
test("any order of syncs ends with everyone in the word that is there, and it is quiet then", () => {
  let seed = 7; const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let run = 0; run < 200; run++) {
    const acc = new Account(), ds = [new Dev("mac"), new Dev("mac"), new Dev("gos"), new Dev("ios")]; let t = 10;
    for (let i = 0; i < 25; i++) { const d = ds[rnd(4)]; t += 1 + rnd(50); const w = rnd(4); if (w === 0) d.press(!d.on, t); else if (w === 1) d.place((["mac", "gos", "ios"] as const)[rnd(3)], rnd(2) ? "new" : "old", t); else acc.sync(d, t); }
    for (let i = 0; i < 4; i++) for (const d of ds) acc.sync(d, ++t);
    const end = JSON.stringify(acc.server.designs); for (const d of ds) { assert.equal(d.on ? "new" : "old", acc.server.designs![d.k].v, `run ${run} ${d.k}`); acc.sync(d, ++t); } assert.equal(JSON.stringify(acc.server.designs), end, "nothing is written for nothing");
  }
});
test("another setting saved at the same time loses nothing, and a save of its own keeps the field", () => {
  const base = { tmBg: "none", designs: { mac: { v: "new", t: 1 }, gos: { v: "new", t: 1 } } } as unknown as Settings;
  const l = { ...base, designs: { ...base.designs, gos: { v: "old", t: 9 } } } as Settings, r = { ...base, tmBg: "spotlight", designs: { ...base.designs, mac: { v: "old", t: 8 } } } as Settings;
  const m = mergeSettings(l, r, new Set(["designs"]), base); assert.equal(m.tmBg, "spotlight"); assert.deepEqual(m.designs, { mac: { v: "old", t: 8 }, gos: { v: "old", t: 9 } });
  assert.deepEqual(settingsWrite(l, { tmBg: "x" } as Partial<Settings>, {} as Settings).data.designs, l.designs);
});
test("one word takes the common place out: every use of it asks", () => { for (const [f, w] of [["designsync.ts", /r\.follow && COMMON_PLACE/], ["master/mac/follow.ts", /\|\| !COMMON_PLACE\) return;/], ["views/DesignDevices.tsx", /if \(!COMMON_PLACE \|\|/]] as const) assert.match(src(f), w, f); });
test("its place: the start reads the device's own switch only, the Tab list hands a choice on, no dashes", () => {
  for (const f of ["gos/master/on.ts", "master/mac/on.ts"]) assert.ok(!/^import .*(designs|designsync|vault)/m.test(src(f)), f);
  assert.match(src("master.ts"), /cleanDesignOp\(p\.designOp\)/); assert.match(src("App.tsx"), /^startDesignSync\(\);/m);
  for (const f of ["core/designs.ts", "designsync.ts", "views/DesignDevices.tsx", "views/designdevices.css"]) assert.ok(!/[\u2013\u2014]/.test(src(f)), f);
});
