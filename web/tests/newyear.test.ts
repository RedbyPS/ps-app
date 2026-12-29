// The New Year lock (src/core/newyear.ts): the list shared with the Mac and Android, many random clocks and zones, the kept marks, and
// that it says the same as the Rewind's own lock. No page, no network, no sound. NY_MAC and NY_GOS: check the list is the same file there.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { NY, nyAdd, nyDay, nyDrop, nyMoment, nyOpen, nyRead, nyScene } from "../src/core/newyear.ts";
import { recapOpen } from "../src/core/rewind.ts";
let n = 0; const ok = (name: string, f: () => void) => { f(); n++; console.log("ok - " + name); };
const file = new URL("./newyear-cases.tsv", import.meta.url), text = readFileSync(file, "utf8");
const rows = text.split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split("\t")), years = (s: string) => nyRead(s === "-" ? "" : s);

ok(`the shared list, ${rows.length} lines`, () => {
  assert.ok(rows.length >= 60);
  for (const r of rows) if (r[0] === "scene") { const d = nyDay(Date.parse(r[2]), r[3]); assert.equal(nyScene(d, years(r[4])), r[5], r[1]); assert.equal(nyOpen(2027, d), r[6] === "yes", r[1] + ", open"); }
  else assert.equal(nyMoment(Date.parse(r[2]), Date.parse(r[3]), r[4], years(r[5]), r[6] === "busy"), r[7] === "yes", r[1]);
});
for (const [k, f] of [["NY_MAC", "tests/newyear-cases.tsv"], ["NY_GOS", "app/src/test/newyear-cases.tsv"]] as const) if (process.env[k]) ok(`${k}: the same list, byte for byte`, () => { const p = `${process.env[k]}/${f}`; assert.ok(existsSync(p)); assert.equal(readFileSync(p, "utf8"), text); });
ok("8,000 random clocks in every zone: never before midnight, never outside January, never twice in full", () => {
  let s = 20270101; const rnd = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const zones = Intl.supportedValuesOf("timeZone"), from = Date.parse("2026-12-30T00:00:00Z"), fmt = new Map(zones.map((z) => [z, new Intl.DateTimeFormat("sv-SE", { timeZone: z, dateStyle: "short" })]));
  for (let i = 0; i < 8000; i++) {
    const z = zones[Math.floor(rnd() * zones.length)], at = from + Math.floor(rnd() * (i % 3 ? 12 : 800) * 86_400_000), day = fmt.get(z)!.format(at), y = Number(day.slice(0, 4)), md = day.slice(5);
    assert.equal(nyScene(nyDay(at, z), []), y >= 2027 && md <= "01-31" ? "full" : "none", `${day} ${z}`); assert.equal(nyScene(nyDay(at, z), [y]), y >= 2027 && md <= "01-07" ? "short" : "none", `${day} ${z}`);
    assert.equal(nyOpen(2027, nyDay(at, z)), recapOpen(2026, at, z), `the Rewind opens at the same moment: ${day} ${z}`);
  }
});
ok("a year of starts on a clock that jumps about: at most one whole scene for each year", () => {
  let s = 7; const rnd = () => ((s = Math.imul(s, 48271) % 2147483647) >>> 0) / 4294967296;
  for (let run = 0; run < 300; run++) { let raw = "", full: Record<number, number> = {}; for (let i = 0; i < 60; i++) { const d = nyDay(Date.parse("2026-12-20T00:00:00Z") + Math.floor(rnd() * 900) * 86_400_000, "Asia/Dubai")!, k = nyScene(d, nyRead(raw)); if (k === "full") { full[d.y] = (full[d.y] ?? 0) + 1; raw = nyAdd(raw, d.y); } } assert.ok(Object.values(full).every((x) => x === 1)); }
});
ok("the kept marks", () => {
  assert.equal(nyAdd(null, 2027), "2027"); assert.equal(nyAdd("2027", 2027), "2027"); assert.equal(nyAdd("x,2027", 2028), "2027,2028"); assert.equal(nyDrop("2027,2028", 2028), "2027"); assert.equal(nyDrop(undefined, 2027), "");
  assert.equal(nyRead(Array.from({ length: 40 }, (_, i) => 2027 + i).join(",")).length, 12); for (const x of [2027, {}, [], true, null]) assert.deepEqual(nyRead(x), []);
});
ok("a clock that cannot be read: nothing", () => { assert.equal(nyDay(NaN), null); assert.equal(nyDay(1e20), null); assert.equal(nyDay(0, "Not/AZone"), null); assert.equal(nyScene(null, []), "none"); assert.equal(nyOpen(2027, null), false); });
ok("the device's own zone when none is named", () => { const t = Date.parse("2027-01-01T12:00:00Z"), d = new Date(t); assert.deepEqual(nyDay(t), { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() }); assert.equal(NY.from, 2027); });
console.log(`${n} passed`);
